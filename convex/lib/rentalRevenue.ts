import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
import { activeExchangePaymentEvidence } from "./rentalPaymentSources";
import { hasCompletePriceAdjustmentLedger } from "./priceAdjustmentSettlement";
import { confirmedDeliverySettlementReceipt } from "./deliverySettlementReceipt";

type RefundPart = { paymentIntentId: string; stripeRefundId?: string; attemptKey?: string; status: string; amountPence: number };
type RefundAllocation = { paymentIntentId: string; amountPence: number };
type RefundReceipt = { paymentIntentId?: string; stripeRefundId?: string; attemptKey?: string; amountPence?: number; status: string };
type RentalRefundRecord = {
  amountPence: number;
  status: string;
  stripeRefundId?: string;
  allocations?: RefundAllocation[];
  parts?: RefundPart[];
  refundReceipts?: RefundReceipt[];
  refundAmbiguity?: unknown;
  refundStatusConflict?: boolean;
};

export function rentalAmountAfterRefundableSecurityPence(total: number, refundableSecurity: number, alreadyFundedCredit = 0): number | null {
  if (![total, refundableSecurity, alreadyFundedCredit].every(Number.isFinite) || total < 0 || refundableSecurity < 0 || alreadyFundedCredit < 0) return null;
  const totalPence = Math.round(total * 100), securityPence = Math.round(refundableSecurity * 100), creditPence = Math.round(alreadyFundedCredit * 100);
  if (![totalPence, securityPence, creditPence].every(Number.isSafeInteger) || securityPence + creditPence > totalPence) return null;
  return totalPence - securityPence - creditPence;
}

export function bookingRentalCollectedPence(booking: {
  total: number;
  depositAmount: number;
  creditApplied?: number;
  checkoutPaymentAmountPence?: number;
  checkoutPaymentCurrency?: string;
  checkoutPaymentStatus?: string;
  membershipCheckoutId?: unknown;
  rentalPaidPence?: number;
  stripePaymentIntentId?: string;
  checkoutExpectedAmountPence?: number;
}): number | null {
  if (booking.checkoutPaymentStatus === "no_payment_required") {
    if (booking.checkoutPaymentCurrency?.toUpperCase() !== "GBP" || booking.stripePaymentIntentId ||
        !Number.isFinite(booking.depositAmount) || booking.depositAmount !== 0 ||
        booking.checkoutPaymentAmountPence !== 0 ||
        booking.checkoutExpectedAmountPence !== undefined && booking.checkoutExpectedAmountPence !== 0) return null;
    return 0;
  }
  if (booking.checkoutPaymentStatus !== "paid" || booking.checkoutPaymentCurrency?.toUpperCase() !== "GBP" || !Number.isSafeInteger(booking.checkoutPaymentAmountPence) || (booking.checkoutPaymentAmountPence as number) < 0) return null;
  if (booking.membershipCheckoutId) {
    if (!Number.isSafeInteger(booking.rentalPaidPence) || (booking.rentalPaidPence as number) < 0) return null;
    if ((booking.rentalPaidPence as number) > (booking.checkoutPaymentAmountPence as number)) return null;
    const securityPence = safePence(booking.depositAmount);
    if (securityPence === null || securityPence > (booking.rentalPaidPence as number)) return null;
    return (booking.rentalPaidPence as number) - securityPence;
  }
  const securityPence = safePence(booking.depositAmount);
  if (securityPence === null || securityPence > (booking.checkoutPaymentAmountPence as number)) return null;
  return (booking.checkoutPaymentAmountPence as number) - securityPence;
}

type RentalRevenueBreakdown = { complete: true; cashPence: number; creditPence: number } | { complete: false };
export type RentalCashEvent = {
  kind: "payment" | "refund";
  paymentIntentId: string;
  stripeRefundId?: string;
  /** Signed rental portion, after excluding already-funded credit and refundable security. */
  amountPence: number;
  occurredAt: number | null;
};
type CashAllocation = Omit<RentalCashEvent, "occurredAt"> & {
  providerAmountPence?: number;
  verifiedPaymentAt?: number;
  verifiedLivemode?: boolean;
  exchangeSessionId?: string;
  operation?: { kind: "addition" | "delivery" | "extension"; id: string; sessionId: string };
};
type RentalCashLedger =
  | { complete: false }
  | { complete: true; cashPence: number; creditPence: number; events: RentalCashEvent[];
      undated: { count: number; netPence: number; receivedPence: number; refundedPence: number } };

function safePence(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)) && value >= 0 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-7
    ? Math.round(value * 100)
    : null;
}

function safeMinor(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function addCardSource(sources: Map<string, number>, paymentIntentId: unknown, capturedPence: unknown, refundableSecurityPence = 0): boolean {
  const captured = safeMinor(capturedPence), security = safeMinor(refundableSecurityPence);
  if (typeof paymentIntentId !== "string" || !paymentIntentId || captured === null || security === null || security > captured || sources.has(paymentIntentId)) return false;
  sources.set(paymentIntentId, captured - security);
  return true;
}

async function boundedBookingRows(ctx: any, table: string, bookingId: unknown): Promise<any[] | null> {
  const rows = await ctx.db.query(table).withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).take(101);
  return rows.length <= 100 ? rows : null;
}

/** Read only finalized indexed ledger rows. Missing capture/credit evidence makes the booking unavailable. */
export async function bookingRentalRevenueBreakdown(ctx: any, booking: any): Promise<RentalRevenueBreakdown> {
  return readRentalRevenue(ctx, booking);
}

async function readRentalRevenue(ctx: any, booking: any, cashAllocations?: CashAllocation[]): Promise<RentalRevenueBreakdown> {
  if (booking.status === "cancelled" && !["credit", "refund", "no_refund"].includes(booking.cancellationDecision?.quote?.mode)) return { complete: false };
  const [additions, extensions, priceChanges, deliveryQuotes, swaps, creditRows, refunds, securityCharges, refundObservations] = await Promise.all([
    boundedBookingRows(ctx, "rental_additions", booking._id),
    boundedBookingRows(ctx, "booking_change_requests", booking._id),
    boundedBookingRows(ctx, "rental_price_adjustments", booking._id),
    boundedBookingRows(ctx, "rental_delivery_quotes", booking._id),
    boundedBookingRows(ctx, "rental_item_swaps", booking._id),
    boundedBookingRows(ctx, "rental_credit_reservations", booking._id),
    boundedBookingRows(ctx, "rental_refunds", booking._id),
    boundedBookingRows(ctx, "rental_security_charges", booking._id),
    boundedBookingRows(ctx, "cancellation_refund_observations", booking._id),
  ]);
  if (!additions || !extensions || !priceChanges || !deliveryQuotes || !swaps || !creditRows || !refunds || !securityCharges || !refundObservations) return { complete: false };
  const refundProofs = refundObservations.length ? await boundedBookingRows(ctx, "rental_refund_success_receipts", booking._id) : [];
  if (!refundProofs) return { complete: false };
  const totalSecurity = safePence(booking.depositAmount);
  let addedSecurity = 0;
  for (const addition of additions) {
    if (addition.status !== "applied" && (addition.paymentIntentId || (addition.cardPaidPence ?? 0) > 0 || addition.creditReviewReceipt?.paymentStatus === "paid" || addition.draftPaymentReceipt?.paymentStatus === "paid")) return { complete: false };
    if (addition.status !== "applied") continue;
    const amount = safePence(addition.securityCharge);
    if (amount === null || !Number.isSafeInteger(addedSecurity + amount)) return { complete: false };
    addedSecurity += amount;
  }
  if (totalSecurity === null || addedSecurity > totalSecurity) return { complete: false };
  const refundableSecurityPence = totalSecurity - addedSecurity;
  const baseCash = bookingRentalCollectedPence({ ...booking, depositAmount: refundableSecurityPence / 100 });
  if (baseCash === null) return { complete: false };
  const cashSources = new Map<string, number>();
  const securitySources = new Map<string, number>();
  if (booking.checkoutPaymentStatus === "paid" &&
      !addCardSource(cashSources, booking.stripePaymentIntentId, baseCash + refundableSecurityPence, refundableSecurityPence)) return { complete: false };
  if (booking.checkoutPaymentStatus === "paid") securitySources.set(booking.stripePaymentIntentId, refundableSecurityPence);

  const operationCredits = new Map<string, number>();
  const creditOperations = new Map<string, any>();
  const priceAdjustmentRefunds: RentalRefundRecord[] = [];
  const creditOperation = (type: string, row: any, cardPaymentTable = false): boolean => {
    const paymentIntentId = row.paymentIntentId;
    const cardPaid = row.cardPaidPence;
    const cardDue = row.cardDuePence;
    const security = cardPaymentTable ? safePence(row.securityCharge) : 0;
    const membership = cardPaymentTable ? safePence(row.membershipFee ?? 0) : 0;
    const creditApplied = safeMinor(row.creditAppliedPence ?? 0);
    if (creditApplied === null || security === null || membership === null || !Number.isSafeInteger(security + membership)) return false;
    const key = `${type}:${String(row._id)}`;
    operationCredits.set(key, creditApplied);
    creditOperations.set(key, row);
    if (paymentIntentId) {
      if (cardDue !== undefined && safeMinor(cardDue) !== safeMinor(cardPaid)) return false;
      if (!addCardSource(cashSources, paymentIntentId, cardPaid, security + membership)) return false;
      securitySources.set(paymentIntentId, security);
      return true;
    }
    if (cardPaid !== undefined && cardPaid !== 0 || cardDue !== undefined && cardDue !== 0) return false;
    return true;
  };

  for (const row of additions) {
    if (row.status !== "applied") continue;
    const rental = safePence(row.lineTotal), security = safePence(row.securityCharge);
    const membership = safePence(row.membershipFee ?? 0);
    const credit = safeMinor(row.creditAppliedPence ?? 0), paid = safeMinor(row.cardPaidPence ?? 0);
    if (rental === null || security === null || membership === null || credit === null || paid === null ||
        !Number.isSafeInteger(rental + security + membership) ||
        (row.complimentary && !row.paymentIntentId && credit === 0 && paid === 0
          ? security !== 0 || membership !== 0
          : rental + security + membership !== credit + paid)) return { complete: false };
    if (!creditOperation("addition", row, true)) return { complete: false };
    if (!row.paymentIntentId && row.cardDuePence === undefined && !row.complimentary && !(row.creditAppliedPence > 0)) return { complete: false };
  }
  const compensatedExtensions: {paymentIntentId:string;refundId:string}[] = [];
  for (const row of extensions) {
    if (row.type !== "extend") continue;
    if (row.status !== "applied") {
      if (row.paidSettlementReviewAt || row.paymentIntentId || row.refundCreatePaymentIntentId || row.refundCreateAttemptAt || row.refundId || (row.cardPaidPence ?? 0) > 0) {
        const receipt = row.refundEvidence, expected = row.refundExpectedPence ?? row.cardDuePence ?? safePence(row.priceDelta);
        if (row.status !== "refunded" || !receipt || typeof row.paymentIntentId !== "string" || !row.paymentIntentId ||
            row.refundCreatePaymentIntentId && row.refundCreatePaymentIntentId !== row.paymentIntentId ||
            receipt.paymentIntentId !== row.paymentIntentId || receipt.refundId !== row.refundId ||
            typeof receipt.refundId !== "string" || !/^re_[A-Za-z0-9_]+$/.test(receipt.refundId) ||
            receipt.currency !== "gbp" || receipt.status !== "succeeded" || safeMinor(expected) === null || expected <= 0 || receipt.amountPence !== expected) return { complete: false };
        compensatedExtensions.push({paymentIntentId:row.paymentIntentId,refundId:receipt.refundId});
      }
      continue;
    }
    const quoted = safePence(row.priceDelta);
    const credit = safeMinor(row.creditAppliedPence ?? 0);
    const paid = safeMinor(row.cardPaidPence ?? 0);
    if (quoted === null || credit === null || paid === null || quoted !== credit + paid) return { complete: false };
    if (!creditOperation("extension", row)) return { complete: false };
    if (!row.paymentIntentId && row.settlementKind === "stripe") return { complete: false };
    if (!row.paymentIntentId && row.settlementKind === undefined && (safePence(row.priceDelta) ?? 0) > 0 && !(row.creditAppliedPence > 0)) return { complete: false };
  }
  if (!hasCompletePriceAdjustmentLedger(booking, priceChanges)) return { complete: false };
  for (const row of priceChanges) {
    if (row.status === "applied") {
      const amountPence = safePence(row.delta);
      if (amountPence === null || amountPence === 0 || row.refundReceipt ||
          !addCardSource(cashSources, row.paymentIntentId, amountPence)) return { complete: false };
      continue;
    }
    if (["refunded", "refund_pending", "refund_review"].includes(row.status)) {
      const amountPence = safePence(row.delta);
      const receipt = row.refundReceipt;
      if (amountPence === null || amountPence === 0 || !receipt ||
          receipt.paymentIntentId !== row.paymentIntentId || safeMinor(receipt.amountPence) !== amountPence ||
          !addCardSource(cashSources, receipt.paymentIntentId, amountPence)) return { complete: false };
      priceAdjustmentRefunds.push({ amountPence, status: receipt.status, stripeRefundId: receipt.stripeRefundId,
        allocations: [{ paymentIntentId: receipt.paymentIntentId, amountPence }] });
      continue;
    }
    if (row.paymentIntentId || row.refundReceipt) return { complete: false };
  }
  for (const row of deliveryQuotes) {
    if (row.status !== "paid") continue;
    const receipt = await confirmedDeliverySettlementReceipt(ctx, row);
    if (!receipt || (booking.accountId && booking.accountId !== receipt.accountId)) return { complete: false };
    const quoted = safeMinor(row.amountPence);
    const credit = safeMinor(row.creditAppliedPence ?? 0);
    const paid = safeMinor(row.cardPaidPence ?? 0);
    if (quoted === null || credit === null || paid === null || quoted !== credit + paid) return { complete: false };
    if (!creditOperation("delivery", row)) return { complete: false };
    if (!row.paymentIntentId && row.cardDuePence === undefined && (safeMinor(row.amountPence) ?? 0) > 0 && !(row.creditAppliedPence > 0)) return { complete: false };
  }
  for (const row of swaps) {
    if (row.status !== "applied" && row.status !== "refunded" && (row.paymentConfirmedAt || row.compensationStartedAt || row.reconcileError === "Payment received; equipment availability needs review.")) return { complete: false };
    if (row.status === "refunded" && (row.paymentConfirmedAt || row.compensationStartedAt) && (row.compensationReceipt?.status !== "succeeded" || !row.compensationReceipt?.stripeRefundId || row.compensationReceipt.paymentIntentId !== row.paymentIntentId || row.compensationReceipt.amountPence !== (row.quote?.deltaPence ?? 0) - (row.creditAppliedPence ?? 0))) return { complete: false };
    if (row.status !== "applied" || !(row.quote?.deltaPence > 0)) continue;
    const amountPence = safeMinor(row.quote.deltaPence);
    const creditPence = safeMinor(row.creditAppliedPence ?? 0);
    if (amountPence === null || creditPence === null || creditPence > amountPence) return { complete: false };
    operationCredits.set(`swap:${String(row._id)}`, creditPence);
    creditOperations.set(`swap:${String(row._id)}`, row);
    const cardPence = amountPence - creditPence;
    if (cardPence > 0 ? !addCardSource(cashSources, row.paymentIntentId, cardPence) : !!row.paymentIntentId) return { complete: false };
  }

  let operationCreditPence = 0;
  const seenOperationKeys = new Set<string>();
  for (const row of creditRows) {
    if (row.state === "released") continue;
    const amount = safeMinor(row.amountPence), restored = safeMinor(row.restoredPence ?? 0);
    if (amount === null || restored === null || restored > amount) return { complete: false };
    const key = `${row.operationType}:${row.operationId}`;
    const expected = operationCredits.get(key);
    if (expected === undefined || seenOperationKeys.has(key) || expected !== amount) return { complete: false };
    if (row.bindingProtocol !== undefined && row.bindingProtocol !== 1) return { complete: false };
    if (row.bindingProtocol === 1) {
      const operation = creditOperations.get(key);
      const accountId = row.operationType === "addition" ? operation?.customerAccountId : operation?.accountId;
      const optedIn = row.operationType === "extension" ? operation?.useAccountCredit : operation?.creditOptIn;
      if (!operation || !optedIn || operation.creditReservationId !== row._id || operation.bookingId !== row.bookingId ||
          !row.accountId || accountId !== row.accountId || booking.accountId && booking.accountId !== row.accountId) return { complete: false };
      try { assertRentalCreditReservationIntegrity(row); } catch { return { complete: false }; }
    }
    seenOperationKeys.add(key);
    if (row.state === "reserved") return { complete: false };
    if (row.state === "consumed") operationCreditPence += amount - restored;
    else if (row.state === "restored" && restored !== amount) return { complete: false };
  }
  for (const [key, amount] of operationCredits) {
    if (amount > 0 && !seenOperationKeys.has(key)) return { complete: false };
  }

  const appliedSwaps = swaps.filter(row => row.status === "applied");
  const swapReceipts = await Promise.all(appliedSwaps.map(async row => {
    const receipts = await ctx.db.query("rental_swap_adjustment_receipts").withIndex("by_swap", (q: any) => q.eq("swapId", row._id)).take(2);
    if (receipts.length > 1) return null;
    return receipts[0] ?? null;
  }));
  for (let index = 0; index < swapReceipts.length; index++) {
    const receipt = swapReceipts[index], swap = appliedSwaps[index];
    let quotedRestore = 0;
    if (Array.isArray(swap.quote?.restore)) {
      for (const row of swap.quote.restore) {
        const amount = safeMinor(row.amountPence);
        if (amount === null) return { complete: false };
        quotedRestore += amount;
        if (!Number.isSafeInteger(quotedRestore)) return { complete: false };
      }
    }
    if (!receipt) return { complete: false };
    if (receipt) {
      const amount = safeMinor(receipt.accountCreditRestoredPence);
      const deltaPence = swap.quote?.deltaPence;
      if (typeof deltaPence !== "number" || !Number.isSafeInteger(deltaPence)) return { complete: false };
      const appliedCredit = safeMinor(swap.creditAppliedPence ?? 0);
      const receiptCredit = safeMinor(receipt.accountCreditAppliedPence ?? 0);
      if (appliedCredit === null || receiptCredit !== appliedCredit || appliedCredit > Math.max(deltaPence, 0)) return { complete: false };
      const expectedCharge = Math.max(deltaPence, 0) - appliedCredit;
      const expectedRefund = Math.max(-deltaPence, 0);
      const charge = safeMinor(receipt.cardChargePence), refund = safeMinor(receipt.cardRefundPence);
      if (receipt.bookingId !== booking._id || receipt.currency !== "GBP" || amount === null || amount !== quotedRestore ||
          charge === null || refund === null || charge !== expectedCharge || refund !== expectedRefund) return { complete: false };
      if (expectedRefund > 0 && !refunds.some(row => row._id === swap.refundJobId && row.status === "succeeded" && row.amountPence === expectedRefund)) return { complete: false };
    }
  }

  const exchange = await activeExchangePaymentEvidence(ctx, booking, true).catch(() => null);
  if (!exchange || exchange.sources.some(source => !addCardSource(cashSources, source.paymentIntentId, source.maxPaidPence)))
    return { complete: false };
  const refundAccounting = rentalRefundAccounting([...refunds, ...priceAdjustmentRefunds]);
  const capturedCashPence = [...cashSources.values()].reduce((sum, amount) => sum + amount, 0);
  if (!refundAccounting.complete || !Number.isSafeInteger(capturedCashPence) || refundAccounting.refundedPence > capturedCashPence) return { complete: false };
  const refundedBySource = new Map<string, number>();
  const recordRefundAllocation = (paymentIntentId: string, stripeRefundId: string | undefined, rentalPence: number, providerAmountPence: number) => {
    if (rentalPence > 0) cashAllocations?.push({ kind: "refund", paymentIntentId, stripeRefundId, amountPence: -rentalPence, providerAmountPence });
  };
  const recordSourceRefund = (paymentIntentId: string, stripeRefundId: string | undefined, refundPence: number) => {
    const captured = cashSources.get(paymentIntentId);
    const amount = (refundedBySource.get(paymentIntentId) ?? 0) + refundPence;
    if (captured === undefined || !Number.isSafeInteger(refundPence) || refundPence < 0 || !Number.isSafeInteger(amount) || amount > captured) return false;
    refundedBySource.set(paymentIntentId, amount);
    recordRefundAllocation(paymentIntentId, stripeRefundId, refundPence, refundPence);
    return true;
  };
  for (const refund of [...refunds, ...priceAdjustmentRefunds]) {
    if (refund.parts) {
      for (const part of refund.parts) {
        if (part.status === "succeeded" && !recordSourceRefund(part.paymentIntentId, part.stripeRefundId, part.amountPence)) return { complete: false };
      }
    } else if (refund.status === "succeeded") {
      const allocation = refund.allocations?.length === 1 && refund.allocations[0].amountPence === refund.amountPence ? refund.allocations[0] : null;
      const source = allocation?.paymentIntentId;
      if (!source || !recordSourceRefund(source, refund.stripeRefundId, refund.amountPence)) return { complete: false };
    }
  }
  let securityChargeNetPence = 0;
  const cancellationPaymentSources = new Set(cashSources.keys());
  const seenRefundIds = new Set<string>();
  const knownRefundStatuses = new Map<string, string>();
  for (const refund of [...refunds, ...priceAdjustmentRefunds]) {
    if (refund.stripeRefundId) { seenRefundIds.add(refund.stripeRefundId); knownRefundStatuses.set(refund.stripeRefundId, refund.status); }
    for (const part of refund.parts ?? []) if (part.stripeRefundId) { seenRefundIds.add(part.stripeRefundId); knownRefundStatuses.set(part.stripeRefundId, part.status); }
  }
  const compensatedPaymentIds = new Set<string>();
  for (const extension of [...compensatedExtensions, ...exchange.compensations]) {
    if (cashSources.has(extension.paymentIntentId) || compensatedPaymentIds.has(extension.paymentIntentId) || seenRefundIds.has(extension.refundId)) return { complete: false };
    compensatedPaymentIds.add(extension.paymentIntentId);
    seenRefundIds.add(extension.refundId);
    knownRefundStatuses.set(extension.refundId, "succeeded");
  }
  for (const swap of swaps) {
    if (swap.status !== "refunded" || !(swap.paymentConfirmedAt || swap.compensationStartedAt)) continue;
    const paymentId = swap.paymentIntentId;
    const refundId = swap.compensationReceipt?.stripeRefundId;
    if (typeof paymentId !== "string" || !paymentId || cashSources.has(paymentId) || compensatedPaymentIds.has(paymentId) ||
        typeof refundId !== "string" || !refundId || seenRefundIds.has(refundId)) return { complete: false };
    compensatedPaymentIds.add(paymentId);
    seenRefundIds.add(refundId);
    knownRefundStatuses.set(refundId, "succeeded");
  }
  const claimPaymentIds = new Set<string>();
  for (const charge of securityCharges) {
    if (charge.excessInvoiceStatus === "paid") {
      const expected = safeMinor(charge.excessInvoicePence), payments = charge.excessInvoicePayments;
      const cardAmount = safeMinor(charge.cardAmountPence ?? charge.amountPence), assessed = safeMinor(charge.amountPence);
      if (!expected || cardAmount === null || assessed === null || cardAmount + expected !== assessed ||
          cardAmount > 0 && (charge.state !== "paid" || charge.paidPence !== cardAmount) ||
          !/^in_[A-Za-z0-9_]+$/.test(charge.excessInvoiceId ?? "") || !Array.isArray(payments) || !payments.length || payments.length > 100) return { complete: false };
      let total = 0;
      const ids = new Set<string>();
      for (const payment of payments) {
        const amount = safeMinor(payment.amountPence);
        if (!amount || !/^inpay_[A-Za-z0-9_]+$/.test(payment.paymentId) || !/^pi_[A-Za-z0-9_]+$/.test(payment.paymentIntentId) ||
            ids.has(payment.paymentId) || claimPaymentIds.has(payment.paymentIntentId) || cashSources.has(payment.paymentIntentId) || compensatedPaymentIds.has(payment.paymentIntentId) ||
            !Number.isSafeInteger(payment.paidAt) || payment.paidAt <= 0 || payment.paidAt % 1000 !== 0 || payment.paidAt > Date.now() + 60000 || typeof payment.livemode !== "boolean") return { complete: false };
        ids.add(payment.paymentId); claimPaymentIds.add(payment.paymentIntentId); total += amount;
        cashAllocations?.push({ kind: "payment", paymentIntentId: payment.paymentIntentId, amountPence: amount, providerAmountPence: amount, verifiedPaymentAt: payment.paidAt, verifiedLivemode: payment.livemode });
      }
      if (!Number.isSafeInteger(total) || total !== expected) return { complete: false };
      securityChargeNetPence += total;
    }
    if (charge.state !== "paid") {
      if ((charge.paidPence ?? 0) !== 0 || charge.attemptedAt && !["failed", "voided"].includes(charge.state)) return { complete: false };
      continue;
    }
    const paid = safeMinor(charge.paidPence), assessed = safeMinor(charge.amountPence), refunded = safeMinor(charge.refundedPence ?? 0);
    if (paid === null || paid === 0 || assessed === null || paid > assessed || refunded === null || refunded > paid ||
        typeof charge.intentId !== "string" || !charge.intentId || cashSources.has(charge.intentId) || claimPaymentIds.has(charge.intentId) || compensatedPaymentIds.has(charge.intentId) ||
        charge.refundReceipt && !["succeeded", "failed"].includes(charge.refundReceipt.status)) return { complete: false };
    let evidencedRefundPence = 0;
    for (const receipt of [...(charge.refundHistory ?? []), ...(charge.refundReceipt ? [charge.refundReceipt] : [])]) {
      if (!["succeeded", "failed"].includes(receipt.status)) return { complete: false };
      if (receipt.status !== "succeeded") continue;
      const amount = safeMinor(receipt.amountPence);
      if (receipt.paymentIntentId !== charge.intentId || typeof receipt.stripeRefundId !== "string" || !receipt.stripeRefundId ||
          seenRefundIds.has(receipt.stripeRefundId) || amount === null || amount === 0) return { complete: false };
      seenRefundIds.add(receipt.stripeRefundId);
      knownRefundStatuses.set(receipt.stripeRefundId, "succeeded");
      recordRefundAllocation(charge.intentId, receipt.stripeRefundId, amount, amount);
      evidencedRefundPence += amount;
      if (!Number.isSafeInteger(evidencedRefundPence)) return { complete: false };
    }
    if (evidencedRefundPence !== refunded) return { complete: false };
    cashSources.set(charge.intentId, paid);
    securityChargeNetPence += paid - refunded;
    if (!Number.isSafeInteger(securityChargeNetPence)) return { complete: false };
  }
  let cashPence = capturedCashPence - refundAccounting.refundedPence + securityChargeNetPence;
  const appliedCreditPence = safePence(booking.creditApplied ?? 0);
  if (appliedCreditPence === null || (appliedCreditPence > 0 && booking.checkoutCreditState !== "spent")) return { complete: false };
  const initialCreditPence = appliedCreditPence;
  let creditPence = initialCreditPence + operationCreditPence;
  if (booking.status === "cancelled" && !(booking.cancellationDecision.quote.mode === "no_refund" &&
      booking.cancellationDecision.quote.refundAmount === 0 && booking.cancellationDecision.quote.creditAmount === 0)) {
    const quote = booking.cancellationDecision.quote;
    const issued = safePence(quote.creditAmount);
    const cancellationRefund = safePence(quote.refundAmount);
    if (issued === null || cancellationRefund === null || quote.mode === "no_refund" && issued !== 0 || quote.mode === "refund" && issued < creditPence ||
        issued > 0 && (!booking.accountId || issued < creditPence)) return { complete: false };
    const [jobs, issues, adminSettlement] = await Promise.all([
      ctx.db.query("rental_cancellations").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(2),
      ctx.db.query("credit_issues").withIndex("by_request", (q: any) => q.eq("requestId", `rental-cancellation-${booking._id}`)).take(2),
      booking.cancellationDecision.adminSettlementId ? ctx.db.get(booking.cancellationDecision.adminSettlementId) : null,
    ]);
    if (jobs.length !== 1 || jobs[0].status !== "succeeded" || jobs[0].accountId !== booking.accountId || !Array.isArray(jobs[0].receipts)) return { complete: false };
    if (booking.cancellationDecision.adminSettlementId && (!adminSettlement || adminSettlement.bookingId !== booking._id ||
        adminSettlement.accountId !== booking.accountId || adminSettlement.currency !== "GBP" || adminSettlement.state !== "settled" ||
        adminSettlement.holdStatus !== "released" || !["succeeded", "not_started"].includes(adminSettlement.providerStatus) ||
        cancellationRefund > 0 && adminSettlement.providerStatus !== "succeeded" ||
        adminSettlement.creditStatus !== (issued > 0 ? "issued" : "not_required") ||
        adminSettlement.creditPence !== issued)) return { complete: false };
    const allocations = quote.allocations ?? [];
    if (cancellationRefund > 0 && quote.sourceVersion !== 2 || !Array.isArray(allocations) || allocations.length !== jobs[0].receipts.length) return { complete: false };
    const cancellationSources = new Set<string>();
    let receiptTotal = 0;
    let rentalRefundTotal = 0;
    for (const receipt of jobs[0].receipts) {
      const amount = safeMinor(receipt.amountPence), security = securitySources.get(receipt.paymentIntentId) ?? 0;
      const allocation = allocations.find((item: any) => item.paymentIntentId === receipt.paymentIntentId);
      if (amount === null || amount === 0 || receipt.status !== "succeeded" || typeof receipt.stripeRefundId !== "string" || !receipt.stripeRefundId ||
          seenRefundIds.has(receipt.stripeRefundId) || cancellationSources.has(receipt.paymentIntentId) || !allocation || allocation.amountPence !== amount ||
          !cancellationPaymentSources.has(receipt.paymentIntentId) || amount > (cashSources.get(receipt.paymentIntentId) ?? 0) - (refundedBySource.get(receipt.paymentIntentId) ?? 0) + security ||
          quote.mode !== "refund" && amount > security) return { complete: false };
      cancellationSources.add(receipt.paymentIntentId);
      seenRefundIds.add(receipt.stripeRefundId);
      knownRefundStatuses.set(receipt.stripeRefundId, "succeeded");
      receiptTotal += amount;
      const rentalPence = Math.max(0, amount - security);
      rentalRefundTotal += rentalPence;
      cashPence -= rentalPence;
      recordRefundAllocation(receipt.paymentIntentId, receipt.stripeRefundId, rentalPence, amount);
    }
    if (!Number.isSafeInteger(receiptTotal) || receiptTotal !== cancellationRefund) return { complete: false };
    if (adminSettlement) {
      const rentalAvailable = capturedCashPence - refundAccounting.refundedPence;
      const convertedCash = issued - creditPence;
      if (adminSettlement.rentalRefundPence !== rentalRefundTotal || adminSettlement.securityRefundPence !== receiptTotal - rentalRefundTotal ||
        convertedCash < 0 || rentalRefundTotal + convertedCash > rentalAvailable ||
        adminSettlement.requestedRefundPence !== undefined && adminSettlement.requestedRefundPence !== rentalRefundTotal ||
        adminSettlement.requestedCreditPence !== undefined && adminSettlement.requestedCreditPence !== convertedCash ||
        (adminSettlement.choice === "split" && (rentalRefundTotal <= 0 || convertedCash <= 0 ||
          adminSettlement.requestedRefundPence === undefined || adminSettlement.requestedCreditPence === undefined)) ||
        (adminSettlement.choice === "refund" && (convertedCash !== 0 || rentalRefundTotal !== (adminSettlement.requestedRefundPence ?? rentalAvailable))) ||
        (adminSettlement.choice === "credit" && (rentalRefundTotal !== 0 || convertedCash !== (adminSettlement.requestedCreditPence ?? rentalAvailable))) ||
        (adminSettlement.choice === "no_refund" && (rentalRefundTotal !== 0 || convertedCash !== 0))) return { complete: false };
      for (const paymentIntentId of cancellationPaymentSources) {
        const security = securitySources.get(paymentIntentId) ?? 0;
        const receipt = jobs[0].receipts.find((item: any) => item.paymentIntentId === paymentIntentId);
        if (security > (receipt?.amountPence ?? 0)) return { complete: false };
      }
    } else if (quote.mode === "refund") {
      for (const paymentIntentId of cancellationPaymentSources) {
        const available = (cashSources.get(paymentIntentId) ?? 0) - (refundedBySource.get(paymentIntentId) ?? 0) + (securitySources.get(paymentIntentId) ?? 0);
        const receipt = jobs[0].receipts.find((item: any) => item.paymentIntentId === paymentIntentId);
        if (available !== (receipt?.amountPence ?? 0)) return { complete: false };
      }
    }
    if (quote.mode === "credit" && !adminSettlement) {
      const bonus = safePence(quote.bonusCreditAmount ?? 0);
      if (bonus === null || issued - bonus < capturedCashPence - refundAccounting.refundedPence + creditPence) return { complete: false };
      for (const paymentIntentId of cancellationPaymentSources) {
        const security = securitySources.get(paymentIntentId) ?? 0;
        const receipt = jobs[0].receipts.find((item: any) => item.paymentIntentId === paymentIntentId);
        if (security !== (receipt?.amountPence ?? 0)) return { complete: false };
      }
    }
    if (issued === 0 ? issues.length !== 0 :
      issues.length !== 1 || issues[0].bookingId !== booking._id || issues[0].accountId !== booking.accountId || issues[0].amountPence !== issued ||
      adminSettlement && (!booking.creditIssuedId || issues[0].creditId !== booking.creditIssuedId || issues[0].requestId !== adminSettlement.creditIssueRequestId)) return { complete: false };
    if (issued > 0) creditPence = 0;
  }
  // Refunds initiated directly in Stripe may not have a rental refund job.
  // Signed provider receipts still identify their payment and amount. Count
  // only an unambiguous original rental-only payment; mixed security,
  // membership and credit refunds remain unavailable until allocated.
  const observationIds = new Set<string>();
  const observedSecurityRefunds = new Map<string, number>();
  for (const observed of refundObservations) {
    if (typeof observed.refundId !== "string" || observationIds.has(observed.refundId)) return { complete: false };
    observationIds.add(observed.refundId);
    if (seenRefundIds.has(observed.refundId)) {
      const knownStatus = knownRefundStatuses.get(observed.refundId);
      if (knownStatus !== observed.status && !(knownStatus === "failed" && observed.status === "canceled")) return { complete: false };
      continue;
    }
    const proofs = refundProofs.filter(row => row.refundId === observed.refundId);
    const proof = proofs.length === 1 ? proofs[0] : null;
    if (["failed", "canceled"].includes(observed.status)) {
      if (proofs.length) return { complete: false };
      continue;
    }
    const deposit = (booking.depositReturnReceipts ?? []).filter((row: any) => row.stripeRefundId === observed.refundId &&
      row.paymentIntentId === observed.paymentIntentId && row.status === "succeeded");
    if (deposit.length === 1 && proof && proof.paymentIntentId === observed.paymentIntentId &&
        proof.amountPence === deposit[0].amountPence && observed.status === "succeeded") {
      const total = (observedSecurityRefunds.get(observed.paymentIntentId) ?? 0) + proof.amountPence;
      if (!Number.isSafeInteger(total) || total > (securitySources.get(observed.paymentIntentId) ?? 0)) return { complete: false };
      observedSecurityRefunds.set(observed.paymentIntentId, total);
      continue;
    }
    if (!["confirmed", "active", "returned", "pending_verification", "cancelled"].includes(booking.status) ||
        booking.status === "cancelled" && !(booking.cancellationDecision?.quote?.mode === "no_refund" &&
          booking.cancellationDecision.quote.refundAmount === 0 && booking.cancellationDecision.quote.creditAmount === 0) ||
        observed.status !== "succeeded" ||
        observed.paymentIntentId !== booking.stripePaymentIntentId || refundableSecurityPence !== 0 || booking.membershipCheckoutId ||
        appliedCreditPence !== 0 || !proof || proof.bookingId !== booking._id || proof.paymentIntentId !== observed.paymentIntentId ||
        proof.currency !== "GBP" || typeof proof.livemode !== "boolean" || !/^evt_[A-Za-z0-9_]+$/.test(proof.eventId ?? "") ||
        !Number.isSafeInteger(proof.succeededAt) || proof.succeededAt % 1000 !== 0 ||
        proof.succeededAt < Math.floor(booking._creationTime / 1000) * 1000 || proof.succeededAt > Date.now() + 60_000 ||
        !Number.isSafeInteger(proof.amountPence) || proof.amountPence <= 0 ||
        !recordSourceRefund(observed.paymentIntentId, observed.refundId, proof.amountPence)) return { complete: false };
    seenRefundIds.add(observed.refundId);
    cashPence -= proof.amountPence;
  }
  if (!Number.isSafeInteger(creditPence)) return { complete: false };
  if (cashAllocations) {
    const grossForDatedPayments = new Map<string, Pick<CashAllocation, "providerAmountPence" | "operation" | "exchangeSessionId">>();
    if (booking.checkoutPaymentStatus === "paid")
      grossForDatedPayments.set(booking.stripePaymentIntentId, { providerAmountPence: booking.checkoutPaymentAmountPence });
    for (const addition of additions) {
      if (addition.status === "applied" && addition.paymentIntentId && addition.sessionId)
        grossForDatedPayments.set(addition.paymentIntentId, {
          providerAmountPence: addition.cardPaidPence, operation: { kind: "addition", id: addition._id, sessionId: addition.sessionId },
        });
    }
    for (const delivery of deliveryQuotes) {
      if (delivery.status === "paid" && delivery.paymentIntentId && delivery.checkoutSessionId)
        grossForDatedPayments.set(delivery.paymentIntentId, {
          providerAmountPence: delivery.cardPaidPence,
          operation: { kind: "delivery", id: delivery._id, sessionId: delivery.checkoutSessionId },
        });
    }
    for (const extension of extensions) {
      if (extension.type === "extend" && extension.status === "applied" && extension.paymentIntentId && extension.stripePaymentLinkId)
        grossForDatedPayments.set(extension.paymentIntentId, {
          providerAmountPence: extension.cardPaidPence,
          operation: { kind: "extension", id: extension._id, sessionId: extension.stripePaymentLinkId },
        });
    }
    for (const source of exchange.sources) {
      const attempt = await ctx.db.get(source.activeExchangePayment.attemptId);
      if (attempt?.sessionId && attempt.paymentIntentId === source.paymentIntentId)
        grossForDatedPayments.set(source.paymentIntentId, {
          providerAmountPence: source.maxPaidPence, exchangeSessionId: attempt.sessionId,
        });
    }
    for (const [paymentIntentId, amountPence] of cashSources) {
      const charge = securityCharges.find(row => row.intentId === paymentIntentId && row.state === "paid");
      const proof = charge?.paymentEvidence;
      const balance = charge?.paymentBalanceEvidence;
      const verified = charge && proof && Number.isSafeInteger(charge.createdAt) && /^evt_[A-Za-z0-9_]+$/.test(proof.eventId) &&
        proof.amountPence === amountPence && typeof proof.livemode === "boolean" &&
        Number.isSafeInteger(proof.succeededAt) && proof.succeededAt > 0 && proof.succeededAt % 1000 === 0 &&
        proof.succeededAt >= Math.floor(charge.createdAt / 1000) * 1000 && proof.succeededAt <= Date.now() + 60_000;
      const verifiedBalance = charge && balance && Number.isSafeInteger(charge.createdAt) &&
        /^ch_[A-Za-z0-9_]+$/.test(balance.chargeId) && /^txn_[A-Za-z0-9_]+$/.test(balance.transactionId) &&
        balance.amountPence === amountPence && typeof balance.livemode === "boolean" &&
        Number.isSafeInteger(balance.occurredAt) && balance.occurredAt % 1000 === 0 &&
        balance.occurredAt >= Math.floor(charge.createdAt / 1000) * 1000 && balance.occurredAt <= Date.now() + 60_000 &&
        (!proof || proof.livemode === balance.livemode);
      if (amountPence > 0) cashAllocations.push({ kind: "payment", paymentIntentId, amountPence,
        ...grossForDatedPayments.get(paymentIntentId),
        ...(verified ? { providerAmountPence: amountPence, verifiedPaymentAt: proof.succeededAt, verifiedLivemode: proof.livemode } :
          verifiedBalance ? { providerAmountPence: amountPence, verifiedPaymentAt: balance.occurredAt, verifiedLivemode: balance.livemode } : {}) });
    }
  }
  return Number.isSafeInteger(cashPence) && Number.isSafeInteger(creditPence)
    ? { complete: true, cashPence, creditPence }
    : { complete: false };
}

/** Private reporting ledger. Missing signed dates leave the proven cash allocation undated. */
export async function bookingRentalCashLedger(ctx: any, booking: any): Promise<RentalCashLedger> {
  const allocations: CashAllocation[] = [];
  const totals = await readRentalRevenue(ctx, booking, allocations);
  if (!totals.complete) return totals;

  const received = allocations.reduce((sum, event) => sum + Math.max(0, event.amountPence), 0);
  const refunded = allocations.reduce((sum, event) => sum + Math.max(0, -event.amountPence), 0);
  if (!Number.isSafeInteger(received) || !Number.isSafeInteger(refunded) || received - refunded !== totals.cashPence)
    return { complete: false };

  const identity = (event: Pick<RentalCashEvent, "kind" | "paymentIntentId" | "stripeRefundId">) =>
    event.kind === "payment" ? `payment:${event.paymentIntentId}` : `refund:${event.stripeRefundId}`;
  if (new Set(allocations.map(identity)).size !== allocations.length) return { complete: false };

  const hasCheckoutPayment = !!booking.stripeCheckoutSessionId &&
    allocations.some(event => event.kind === "payment" && event.paymentIntentId === booking.stripePaymentIntentId);
  const operationReads = [];
  for (const { operation, paymentIntentId } of allocations) {
    if (!operation) continue;
    const query = operation.kind === "addition"
      ? ctx.db.query("rental_addition_payment_receipts").withIndex("by_addition", (q: any) => q.eq("additionId", operation.id))
      : ctx.db.query("rental_operation_payment_receipts").withIndex("by_operation", (q: any) => q.eq("operation", operation.kind).eq("operationId", operation.id));
    operationReads.push(query.take(2).then((rows: any[]) => {
      if (rows.length !== 1) return null;
      const [row] = rows;
      const matchesSource = operation.kind === "addition"
        ? row.additionId === operation.id : row.operation === operation.kind && row.operationId === operation.id;
      return matchesSource && row.sessionId === operation.sessionId && row.paymentIntentId === paymentIntentId ? row : null;
    }));
  }
  const hasRefund = allocations.some(event => event.kind === "refund");
  const [checkoutReceipts, operationReceipts, refundReceipts, balanceReceipts] = await Promise.all([
    hasCheckoutPayment ? ctx.db.query("rental_checkout_payment_receipts")
      .withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(2) : [],
    Promise.all(operationReads),
    hasRefund ? boundedBookingRows(ctx, "rental_refund_success_receipts", booking._id) : [],
    boundedBookingRows(ctx, "rental_provider_balance_receipts", booking._id),
  ]);
  if (!balanceReceipts) return { complete: false };
  const receipts = new Map<string, any | null>();
  const eventIds = new Map<string, string>();
  const recordReceipt = (key: string, row: any) => {
    if (row.bookingId !== booking._id || row.currency !== "GBP" || typeof row.livemode !== "boolean" ||
        typeof row.eventId !== "string" || !/^evt_[A-Za-z0-9_]+$/.test(row.eventId) ||
        !Number.isSafeInteger(row.succeededAt) || row.succeededAt <= 0 ||
        row.succeededAt % 1_000 !== 0 || row.succeededAt > Date.now() + 60_000) return;
    const previousKey = eventIds.get(row.eventId);
    if (previousKey !== undefined) receipts.set(previousKey, null);
    eventIds.set(row.eventId, key);
    receipts.set(key, previousKey !== undefined || receipts.has(key) ? null : row);
  };
  if (checkoutReceipts.length === 1) {
    const [row] = checkoutReceipts;
    if (row.paymentIntentId === booking.stripePaymentIntentId && row.sessionId === booking.stripeCheckoutSessionId)
      recordReceipt(identity({ kind: "payment", paymentIntentId: row.paymentIntentId }), row);
  }
  for (const row of operationReceipts) {
    if (row)
      recordReceipt(identity({ kind: "payment", paymentIntentId: row.paymentIntentId }), row);
  }
  for (const row of refundReceipts ?? [])
    recordReceipt(identity({ kind: "refund", paymentIntentId: row.paymentIntentId, stripeRefundId: row.refundId }), row);

  // Stripe retains balance transactions longer than webhook events. A
  // provider-verified transaction can date the exact checkout/refund when
  // the signed event is no longer available, without guessing from a booking
  // update or a payout date. Conflicting or duplicate proofs stay undated.
  const balances = new Map<string, any | null>();
  const exchangeSessions = new Map(allocations.filter(a => a.kind === "payment" && a.exchangeSessionId)
    .map(a => [a.paymentIntentId, a.exchangeSessionId]));
  const transactionKeys = new Map<string, string>();
  for (const row of balanceReceipts) {
    if (row.bookingId !== booking._id || row.currency !== "GBP" || typeof row.livemode !== "boolean" ||
        typeof row.transactionId !== "string" || !/^txn_[A-Za-z0-9_]+$/.test(row.transactionId) ||
        !Number.isSafeInteger(row.occurredAt) || row.occurredAt <= 0 || row.occurredAt % 1_000 !== 0 || row.occurredAt > Date.now() + 60_000 ||
        !Number.isSafeInteger(row.amountPence) || row.amountPence <= 0 || typeof row.paymentIntentId !== "string") continue;
    const checkout = row.kind === "payment" && /^ch_[A-Za-z0-9_]+$/.test(row.sourceId) &&
      ((row.paymentIntentId === booking.stripePaymentIntentId && row.sessionId === booking.stripeCheckoutSessionId) ||
        (!!exchangeSessions.get(row.paymentIntentId) && row.sessionId === exchangeSessions.get(row.paymentIntentId)));
    const refund = row.kind === "refund" && /^re_[A-Za-z0-9_]+$/.test(row.sourceId) && row.sessionId === undefined;
    if (!checkout && !refund) continue;
    const key = identity({ kind: row.kind, paymentIntentId: row.paymentIntentId, ...(refund ? { stripeRefundId: row.sourceId } : {}) });
    const previousKey = transactionKeys.get(row.transactionId);
    if (previousKey !== undefined) balances.set(previousKey, null);
    transactionKeys.set(row.transactionId, key);
    balances.set(key, previousKey !== undefined || balances.has(key) ? null : row);
  }

  const undated = { count: 0, netPence: 0, receivedPence: 0, refundedPence: 0 };
  const dates = new Map<string, { occurredAt: number; livemode: boolean }>();
  for (const allocation of allocations) {
    const key = identity(allocation);
    const evidence = receipts.get(key), balance = balances.get(key);
    const matchingEvent = evidence && evidence.paymentIntentId === allocation.paymentIntentId &&
      evidence.amountPence === allocation.providerAmountPence && allocation.providerAmountPence !== undefined ? evidence : null;
    const matchingBalance = balance && balance.paymentIntentId === allocation.paymentIntentId &&
      balance.amountPence === allocation.providerAmountPence && allocation.providerAmountPence !== undefined ? balance : null;
    if (receipts.has(key) && evidence === null || balances.has(key) && balance === null ||
        matchingEvent && matchingBalance && matchingEvent.livemode !== matchingBalance.livemode) continue;
    if (matchingEvent) dates.set(key, { occurredAt: matchingEvent.succeededAt, livemode: matchingEvent.livemode });
    else if (matchingBalance) dates.set(key, { occurredAt: matchingBalance.occurredAt, livemode: matchingBalance.livemode });
  }
  const events = allocations.map(({ providerAmountPence: _gross, operation: _operation, exchangeSessionId: _session, verifiedPaymentAt, verifiedLivemode, ...event }) => {
    const date = dates.get(identity(event));
    const sourceDate = event.kind === "refund" ? dates.get(`payment:${event.paymentIntentId}`) : undefined;
    const effectiveDate = verifiedPaymentAt !== undefined ? {occurredAt:verifiedPaymentAt,livemode:verifiedLivemode!} : date;
    const occurredAt = effectiveDate && (!sourceDate || (effectiveDate.livemode === sourceDate.livemode && effectiveDate.occurredAt >= sourceDate.occurredAt))
      ? effectiveDate.occurredAt : null;
    if (occurredAt === null) {
      undated.count++;
      undated.netPence += event.amountPence;
      undated.receivedPence += Math.max(0, event.amountPence);
      undated.refundedPence += Math.max(0, -event.amountPence);
    }
    return { ...event, occurredAt };
  });
  return { ...totals, events, undated };
}

export function rentalRefundAccounting(refunds: RentalRefundRecord[]): { complete: boolean; refundedPence: number } {
  let refundedPence = 0;
  const providerRefundIds = new Set<string>();
  for (const refund of refunds) {
    if (!Number.isSafeInteger(refund.amountPence) || refund.amountPence < 0 || refund.refundAmbiguity || refund.refundStatusConflict) return { complete: false, refundedPence: 0 };
    if (refund.refundReceipts?.some(receipt => receipt.status === "unknown" || receipt.status === "pending" || receipt.status === "awaiting_approval" || receipt.status === "succeeded" && !receipt.stripeRefundId))
      return { complete: false, refundedPence: 0 };

    const parts = refund.parts;
    if (parts) {
      if (!refund.allocations?.length) return { complete: false, refundedPence: 0 };
      const successfulReceipts = refund.refundReceipts?.filter(receipt => receipt.status === "succeeded") ?? [];
      if (successfulReceipts.some(receipt => !parts.some(part =>
        part.paymentIntentId === receipt.paymentIntentId && part.stripeRefundId === receipt.stripeRefundId &&
        part.amountPence === receipt.amountPence && part.status === "succeeded" && (part.attemptKey ?? undefined) === (receipt.attemptKey ?? undefined))))
        return { complete: false, refundedPence: 0 };
      const allocations = new Map(refund.allocations.map(row => [row.paymentIntentId, row.amountPence]));
      if (allocations.size !== refund.allocations.length || refund.allocations.some(row => !Number.isSafeInteger(row.amountPence) || row.amountPence <= 0))
        return { complete: false, refundedPence: 0 };
      const seenPayments = new Set<string>();
      for (const part of parts) {
        const allocated = allocations.get(part.paymentIntentId);
        if (allocated === undefined || seenPayments.has(part.paymentIntentId) || allocated !== part.amountPence ||
            !part.stripeRefundId || !["succeeded", "failed", "pending"].includes(part.status) || providerRefundIds.has(part.stripeRefundId))
          return { complete: false, refundedPence: 0 };
        if (part.status === "pending") return { complete: false, refundedPence: 0 };
        seenPayments.add(part.paymentIntentId);
        providerRefundIds.add(part.stripeRefundId);
        if (part.status === "succeeded") refundedPence += part.amountPence;
      }
      if (!Number.isSafeInteger(refund.allocations.reduce((sum, row) => sum + row.amountPence, 0)) ||
          refund.allocations.reduce((sum, row) => sum + row.amountPence, 0) !== refund.amountPence)
        return { complete: false, refundedPence: 0 };
      if (parts.length !== refund.allocations.length)
        return { complete: false, refundedPence: 0 };
      if (refund.status === "succeeded" && parts.some(part => part.status !== "succeeded")) return { complete: false, refundedPence: 0 };
      if (refund.status === "pending" && !parts.some(part => part.status === "pending")) return { complete: false, refundedPence: 0 };
      if (!["prepared", "pending", "succeeded", "failed"].includes(refund.status)) return { complete: false, refundedPence: 0 };
      continue;
    }

    if (refund.refundReceipts?.length) return { complete: false, refundedPence: 0 };
    if (refund.status === "pending") return { complete: false, refundedPence: 0 };
    if (["succeeded", "failed"].includes(refund.status)) {
      if (!refund.stripeRefundId || providerRefundIds.has(refund.stripeRefundId)) return { complete: false, refundedPence: 0 };
      providerRefundIds.add(refund.stripeRefundId);
      if (refund.status === "succeeded") refundedPence += refund.amountPence;
    } else if (refund.status !== "prepared") return { complete: false, refundedPence: 0 };
  }
  return Number.isSafeInteger(refundedPence) ? { complete: true, refundedPence } : { complete: false, refundedPence: 0 };
}

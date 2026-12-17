import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { queueRevenueEvidenceSync } from "./lib/rentalRevenueSync";

const providerTransaction = v.object({
  transactionId: v.string(), sourceId: v.string(), amountPence: v.number(), occurredAt: v.number(),
});
const providerRefund = v.object({
  refundId: v.string(), amountPence: v.number(), transactionId: v.string(), occurredAt: v.number(),
});

// Only fields that determine the original settlement are included. A separate
// stock-transfer fence and bounded operation reads protect concurrent changes.
function snapshot(b: any) {
  return JSON.stringify([b._id, b.status, b.total, b.currency, b.depositAmount, b.creditApplied,
    b.refundCreditApplied, b.earnedCreditApplied, b.membershipCreditApplied, b.creditAllocations,
    b.membershipCheckoutId, b.membershipCreditGrantId, b.accountId, b.rentalPaidPence,
    b.stripeCheckoutSessionId, b.stripePaymentIntentId, b.checkoutExpectedAmountPence,
    b.checkoutPaymentAmountPence, b.checkoutPaymentCurrency, b.checkoutPaymentStatus,
    b.checkoutPaidAt, b.checkoutCreditState, b.cancellationDecision, b.depositReturnReceipts,
    b.activeDateStockTransferId]);
}

export const candidate = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking) throw Error("Rental not found");
    return { booking, snapshot: snapshot(booking) };
  },
});

const safePence = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 &&
  Number.isSafeInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-7 ? Math.round(n * 100) : null;

export const apply = internalMutation({
  args: {
    bookingId: v.id("bookings"), snapshot: v.string(), sessionId: v.string(), paymentIntentId: v.string(),
    amountPence: v.number(), rentalPaidPence: v.number(), livemode: v.boolean(),
    invoiceId: v.optional(v.string()), subscriptionId: v.optional(v.string()),
    payment: providerTransaction, refunds: v.array(providerRefund),
  },
  handler: async (ctx, args) => {
    const b = await ctx.db.get(args.bookingId);
    if (!b || snapshot(b) !== args.snapshot) throw Error("The rental changed while Stripe was checked; retry reconciliation.");
    const refundedAfterNoRefundDecision = b.status === "cancelled" && b.cancellationDecision?.quote?.mode === "no_refund" &&
      b.cancellationDecision.quote.refundAmount === 0 && b.cancellationDecision.quote.creditAmount === 0 && args.refunds.length > 0;
    if (!["confirmed", "active", "returned", "pending_verification"].includes(b.status) && !refundedAfterNoRefundDecision ||
        b.cancellationDecision && !refundedAfterNoRefundDecision || b.activeDateStockTransferId ||
        b.status === "pending_verification" && (!Number.isSafeInteger(b.checkoutPaidAt) || (b.checkoutPaidAt ?? 0) <= 0) ||
        b.stripeCheckoutSessionId !== args.sessionId || b.stripePaymentIntentId !== args.paymentIntentId ||
        (b.currency ?? "GBP").toUpperCase() !== "GBP") throw Error("The original paid rental needs review.");
    const owners = await ctx.db.query("bookings").withIndex("by_stripePaymentIntentId", q => q.eq("stripePaymentIntentId", args.paymentIntentId)).take(2);
    if (owners.length !== 1 || owners[0]._id !== b._id) throw Error("The provider payment is not uniquely linked to this rental.");
    const signed = await ctx.db.query("rental_checkout_payment_receipts").withIndex("by_payment_intent", q => q.eq("paymentIntentId", args.paymentIntentId)).take(2);
    if (signed.length > 1 || signed.length === 1 && (signed[0].bookingId !== b._id || signed[0].sessionId !== args.sessionId ||
        signed[0].amountPence !== args.amountPence || signed[0].currency !== "GBP" || signed[0].livemode !== args.livemode))
      throw Error("The existing signed payment receipt conflicts with Stripe.");
    const total = safePence(b.total), deposit = safePence(b.depositAmount), credit = safePence(b.creditApplied ?? 0);
    if (total === null || deposit === null || credit === null || deposit > total || total !== args.rentalPaidPence ||
        !Number.isSafeInteger(args.amountPence) || args.amountPence <= 0 || args.rentalPaidPence > args.amountPence ||
        b.rentalPaidPence !== undefined && b.rentalPaidPence !== args.rentalPaidPence ||
        b.checkoutExpectedAmountPence !== undefined && b.checkoutExpectedAmountPence !== args.amountPence ||
        b.checkoutPaymentAmountPence !== undefined && b.checkoutPaymentAmountPence !== args.amountPence ||
        b.checkoutPaymentCurrency !== undefined && b.checkoutPaymentCurrency.toUpperCase() !== "GBP" ||
        b.checkoutPaymentStatus !== undefined && b.checkoutPaymentStatus !== "paid") throw Error("The stored rental and provider payment differ.");
    if (refundedAfterNoRefundDecision && (deposit !== 0 || credit !== 0 || b.membershipCheckoutId))
      throw Error("The cancelled rental's mixed refund needs separate reconciliation.");
    if (!/^cs_[A-Za-z0-9_]+$/.test(args.sessionId) || !/^pi_[A-Za-z0-9_]+$/.test(args.paymentIntentId) ||
        !/^ch_[A-Za-z0-9_]+$/.test(args.payment.sourceId) || !/^txn_[A-Za-z0-9_]+$/.test(args.payment.transactionId) ||
        args.payment.amountPence !== args.amountPence || !Number.isSafeInteger(args.payment.occurredAt) ||
        args.payment.occurredAt < Math.floor(b._creationTime / 1000) * 1000 || args.payment.occurredAt > Date.now() + 60_000 ||
        args.payment.occurredAt % 1000 !== 0 || args.refunds.length > 100) throw Error("The provider transaction evidence is invalid.");
    const creditAllocations = b.creditAllocations ?? [];
    if (credit > 0) {
      const grant = b.membershipCreditGrantId ? await ctx.db.get(b.membershipCreditGrantId) : null;
      const membership = b.membershipCheckoutId ? await ctx.db.get(b.membershipCheckoutId) : null;
      if (!grant || !membership || !args.invoiceId || !args.subscriptionId || creditAllocations.length ||
          safePence(b.membershipCreditApplied ?? 0) !== credit || safePence(b.refundCreditApplied ?? 0) !== 0 ||
          safePence(b.earnedCreditApplied ?? 0) !== 0 || grant.accountId !== b.accountId || grant.invoiceId !== args.invoiceId ||
          grant.subscriptionId !== args.subscriptionId || grant.initialCreditAppliedPence !== credit ||
          (grant.revokedPence ?? 0) !== 0 || membership.initialCreditAppliedPence !== credit ||
          membership.initialCreditInvoiceId !== args.invoiceId || membership.subscriptionId !== args.subscriptionId ||
          membership.sessionId !== args.sessionId || membership.state !== "complete" ||
          b.checkoutCreditState !== undefined && b.checkoutCreditState !== "spent")
        throw Error("The membership credit needs separate reconciliation.");
    } else if (creditAllocations.length || b.membershipCheckoutId && (!args.invoiceId || !args.subscriptionId)) {
      throw Error("The rental credit or membership needs separate reconciliation.");
    }
    // Do not infer the original checkout amount in a rental with later paid
    // changes. Those operations have separate ledgers and need their own proof.
    for (const table of ["rental_additions", "booking_change_requests", "rental_price_adjustments", "rental_delivery_quotes", "rental_item_swaps", "rental_credit_reservations", "rental_security_charges", "rental_cancellations"] as const) {
      const rows = await ctx.db.query(table).withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).take(2);
      if (rows.length && !(table === "rental_cancellations" && refundedAfterNoRefundDecision && rows.length === 1 && (rows[0] as any).status === "succeeded"))
        throw Error("Rental changes require separate financial reconciliation.");
    }
    const existing = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", b._id)).take(101);
    if (existing.length > 100) throw Error("Refund history exceeds the reconciliation limit.");
    const observed = new Set<string>();
    const transactions = new Set<string>([args.payment.transactionId]);
    const deposits = b.depositReturnReceipts ?? [];
    let changed = false;
    let returnedDeposit = 0;
    for (const r of args.refunds) {
      if (!/^re_[A-Za-z0-9_]+$/.test(r.refundId) || !/^txn_[A-Za-z0-9_]+$/.test(r.transactionId) ||
          observed.has(r.refundId) || transactions.has(r.transactionId) || !Number.isSafeInteger(r.amountPence) || r.amountPence <= 0 ||
          !Number.isSafeInteger(r.occurredAt) || r.occurredAt % 1000 !== 0 || r.occurredAt < args.payment.occurredAt || r.occurredAt > Date.now() + 60_000)
        throw Error("The provider refund evidence is invalid.");
      observed.add(r.refundId); transactions.add(r.transactionId);
      const security = deposits.filter(x => x.stripeRefundId === r.refundId && x.paymentIntentId === args.paymentIntentId &&
        x.status === "succeeded" && x.amountPence === r.amountPence);
      const known = existing.filter(x => x.stripeRefundId === r.refundId || x.parts?.some(part => part.stripeRefundId === r.refundId) ||
        x.refundReceipts?.some(receipt => receipt.stripeRefundId === r.refundId));
      if (security.length > 1 || known.length > 1 || security.length && known.length) throw Error("The refund is recorded more than once.");
      const signedRefunds = await ctx.db.query("rental_refund_success_receipts").withIndex("by_refund", q => q.eq("refundId", r.refundId)).take(2);
      if (signedRefunds.length > 1 || signedRefunds.length === 1 && (signedRefunds[0].bookingId !== b._id ||
          signedRefunds[0].paymentIntentId !== args.paymentIntentId || signedRefunds[0].amountPence !== r.amountPence ||
          signedRefunds[0].currency !== "GBP" || signedRefunds[0].livemode !== args.livemode))
        throw Error("The signed refund receipt conflicts with Stripe.");
      if (refundedAfterNoRefundDecision && signedRefunds.length !== 1)
        throw Error("A refund after cancellation needs its signed provider receipt.");
      if (security.length) {
        returnedDeposit += r.amountPence;
        if (!Number.isSafeInteger(returnedDeposit) || returnedDeposit > deposit) throw Error("The deposit refunds exceed refundable security.");
        continue;
      }
      if (known.length) {
        const job = known[0];
        if (job.status !== "succeeded" || job.amountPence !== r.amountPence)
          throw Error("The recorded refund differs from Stripe.");
        if (!job.allocations && !job.parts && !job.stripeRefundId && job.refundReceipts?.length === 1 &&
            job.refundReceipts[0].status === "succeeded" && job.refundReceipts[0].paymentIntentId === args.paymentIntentId &&
            job.refundReceipts[0].stripeRefundId === r.refundId && job.refundReceipts[0].amountPence === r.amountPence) {
          await ctx.db.patch(job._id, { allocations: [{ paymentIntentId: args.paymentIntentId, amountPence: r.amountPence }],
            parts: [{ paymentIntentId: args.paymentIntentId, amountPence: r.amountPence, stripeRefundId: r.refundId, status: "succeeded",
              ...(job.refundReceipts[0].attemptKey ? { attemptKey: job.refundReceipts[0].attemptKey } : {}) }],
            allocationPolicy: "rental_only_v1", updatedAt: Date.now() });
          changed = true;
        } else if (job.allocations?.length !== 1 || job.allocations[0].paymentIntentId !== args.paymentIntentId ||
            job.allocations[0].amountPence !== r.amountPence) throw Error("The recorded refund allocation differs from Stripe.");
      } else {
        // A mixed security, membership or credit payment does not reveal what
        // an unlabelled refund returned. Keep it for review instead of guessing.
        if (deposit || credit || b.membershipCheckoutId) throw Error("The refund allocation needs separate review.");
        const requestId = `provider-reconciliation:${r.refundId}`;
        const duplicate = await ctx.db.query("rental_refunds").withIndex("by_request", q => q.eq("requestId", requestId)).take(1);
        if (duplicate.length) throw Error("The provider refund is already linked to another rental.");
        await ctx.db.insert("rental_refunds", { bookingId: b._id, requestId,
          amountPence: r.amountPence, reason: "Reconciled existing Stripe refund", status: "succeeded",
          stripeRefundId: r.refundId, allocations: [{ paymentIntentId: args.paymentIntentId, amountPence: r.amountPence }],
          allocationPolicy: "rental_only_v1", createdAt: r.occurredAt, updatedAt: Date.now() });
        changed = true;
      }
    }
    if (existing.some(x => x.status !== "failed" && ![x.stripeRefundId, ...(x.parts ?? []).map(part => part.stripeRefundId),
      ...(x.refundReceipts ?? []).map(receipt => receipt.stripeRefundId)].some(id => !!id && observed.has(id))))
      throw Error("A rental refund is missing from the provider evidence.");
    if (deposits.some(x => x.status === "succeeded" && x.paymentIntentId === args.paymentIntentId &&
        (!x.stripeRefundId || !observed.has(x.stripeRefundId)))) throw Error("A deposit refund is missing from the provider evidence.");

    const patch: any = {};
    if (b.checkoutPaymentStatus === undefined) { patch.checkoutPaymentStatus = "paid"; changed = true; }
    if (b.checkoutPaymentAmountPence === undefined) { patch.checkoutPaymentAmountPence = args.amountPence; changed = true; }
    if (b.checkoutPaymentCurrency === undefined) { patch.checkoutPaymentCurrency = "GBP"; changed = true; }
    if (b.checkoutPaidAt === undefined) { patch.checkoutPaidAt = args.payment.occurredAt; changed = true; }
    if (credit > 0 && b.checkoutCreditState === undefined) { patch.checkoutCreditState = "spent"; changed = true; }
    if (Object.keys(patch).length) await ctx.db.patch(b._id, patch);
    const save = async (kind: "payment" | "refund", sourceId: string, transactionId: string, amountPence: number, occurredAt: number) => {
      const rows = await ctx.db.query("rental_provider_balance_receipts").withIndex("by_transaction", q => q.eq("transactionId", transactionId)).take(2);
      const receipt = { bookingId: b._id, kind, ...(kind === "payment" ? { sessionId: args.sessionId } : {}),
        paymentIntentId: args.paymentIntentId, sourceId, transactionId, amountPence, occurredAt, currency: "GBP" as const, livemode: args.livemode };
      if (rows.length > 1 || rows.length === 1 && JSON.stringify(Object.fromEntries(Object.keys(receipt).map(key => [key, (rows[0] as any)[key]]))) !== JSON.stringify(receipt))
        throw Error("The provider transaction is already linked to different evidence.");
      if (!rows.length) { await ctx.db.insert("rental_provider_balance_receipts", receipt); changed = true; }
    };
    await save("payment", args.payment.sourceId, args.payment.transactionId, args.payment.amountPence, args.payment.occurredAt);
    for (const r of args.refunds) if (!deposits.some(x => x.stripeRefundId === r.refundId))
      await save("refund", r.refundId, r.transactionId, r.amountPence, r.occurredAt);
    if (changed) await queueRevenueEvidenceSync(ctx, b._id);
    return { changed, refunds: args.refunds.length };
  },
});

import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./lib/cleanCompletedRental";
import { assertRentalCreditReservationIntegrity } from "./lib/rentalCreditReservationIntegrity";
import { hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { bookingRentalRevenueBreakdown } from "./lib/rentalRevenue";
import { savedDeliveryPaymentStatus } from "./rentalDeliveryState";
import { savedExtensionPaymentStatus } from "./rentalExtensions";
import { savedAdditionPaymentStatus } from "./rentalAdditionState";
import { confirmedPriceAdjustmentInvoice } from "./priceAdjustmentInvoice";
import { stripeApprovalLink } from "../shared/stripeApprovalLink";
import { confirmedPriceAdjustmentCharge } from "./lib/priceAdjustmentSettlement";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { rentalPaymentSources } from "./lib/rentalPaymentSources";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import { rentalRefundSummary } from "../shared/rentalRefundSummary";

export const selectedPriceAdjustmentInvoices = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const issued = (booking.priceAdjustmentCharges ?? []).filter(({ invoice }) => invoice);
    const documents = await Promise.all(issued.slice(-25).map(async ({ id }) => {
      const invoice = await confirmedPriceAdjustmentInvoice(ctx, booking, id, account);
      return invoice ? { adjustmentId: id, number: invoice.number, issuedAt: invoice.issuedAt } : null;
    }));
    const verified = documents.filter(document => document !== null).sort((a, b) => b.issuedAt - a.issuedAt);
    return {
      documents: verified.slice(0, 5).map(({ adjustmentId, number }) => ({ adjustmentId, number })),
      incomplete: issued.length > documents.length || verified.length !== documents.length || verified.length > 5,
    };
  },
});

export const selectedRentalCash = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return bookingRentalRevenueBreakdown(ctx, booking);
  },
});

export const selectedRentalRefundCapacity = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    if (!["confirmed", "active"].includes(booking.status)) return { state: "rental_closed" as const };
    const [refunds, credits] = await Promise.all([
      ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101),
      ctx.db.query("credit_issues").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101),
    ]);
    if (refunds.length > 100 || credits.length > 100) return { state: "review" as const };
    if (refunds.some(rentalRefundBlocksNewOperation)) return { state: "refund_open" as const };
    if (hasBlockingRentalOperation(booking)) return { state: "rental_change_open" as const };
    try {
      await assertSwapStockReconciled(ctx, bookingId);
      if (!(await rentalPaymentSources(ctx, booking)).length) return { state: "no_card_payment" as const };
    } catch { return { state: "review" as const }; }
    const creditPence = credits.reduce((total, credit) => total + credit.amountPence, 0);
    if (!Number.isSafeInteger(creditPence) || creditPence < 0 ||
        ![booking.total, booking.depositAmount ?? 0].every(amount => Number.isSafeInteger(Math.round(amount * 100)) && amount >= 0) ||
        (booking.depositAmount ?? 0) > booking.total) return { state: "review" as const };
    const limitPence = rentalRefundSummary(booking.total, booking.depositAmount ?? 0, refunds, creditPence).remainingRefundCapPence;
    return { state: "recorded" as const, limitPence };
  },
});

export const selectedPriceProposal = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    if (!booking.activePriceAdjustmentId) {
      const [latest] = await ctx.db.query("rental_price_adjustments")
        .withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(1);
      if (!latest || latest.accountId !== accountId || latest.status !== "applied") return { state: "none" as const };
      return confirmedPriceAdjustmentCharge(booking, latest)
        ? { state: "settled" as const, delta: Math.round(latest.delta * 100) }
        : { state: "settlement_review" as const };
    }
    const proposal = await ctx.db.get(booking.activePriceAdjustmentId);
    if (!proposal || proposal.bookingId !== bookingId || proposal.accountId !== accountId)
      return { state: "review" as const };
    const [current, total, delta] = [proposal.currentTotal, proposal.newTotal, proposal.delta].map(amount => {
      const pence = Math.round(amount * 100);
      return Number.isFinite(amount) && Math.abs(pence / 100 - amount) < 1e-8 ? pence : NaN;
    });
    if (![current, total, delta].every(Number.isSafeInteger) || current < 0 || delta <= 0 ||
        total - current !== delta || !Number.isSafeInteger(proposal.expiresAt) ||
        !["awaiting_acceptance", "accepted", "awaiting_payment", "payment_review", "refund_pending", "refund_review"].includes(proposal.status))
      return { state: "review" as const };
    const status = proposal.status;
    const acceptanceOrPaymentPending = status === "awaiting_acceptance" || status === "accepted" || status === "awaiting_payment";
    return {
      state: "recorded" as const, delta, status,
      deadlinePassed: acceptanceOrPaymentPending && proposal.expiresAt <= Date.now(),
    };
  },
});

export const selectedEquipmentProposal = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const exchange = booking.activeExchangeProposalId;
    if (exchange && booking.activeItemSwapId) return { state: "review" as const };
    const proposal = exchange ? await ctx.db.get(exchange)
      : booking.activeItemSwapId ? await ctx.db.get(booking.activeItemSwapId) : null;
    if (!exchange && !booking.activeItemSwapId) return { state: "none" as const };
    if (!proposal || proposal.bookingId !== bookingId || proposal.accountId !== accountId)
      return { state: "review" as const };
    const title = (line: unknown) => {
      const value = (line as { title?: unknown } | null)?.title;
      return typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, 100) : null;
    };
    const changes = "changes" in proposal && proposal.changes?.length ? proposal.changes
      : [{ oldLine: proposal.oldLine, newLine: proposal.newLine, action: "replace" }];
    const delta = proposal.quote?.deltaPence;
    if (!Number.isSafeInteger(delta)) return { state: "review" as const };
    const items = changes.slice(0, 6).map(change => ({
      outgoing: title(change.oldLine),
      incoming: change.action === "remove" ? null : title(change.newLine),
      removed: change.action === "remove",
    }));
    return {
      state: "recorded" as const, items, itemCount: changes.length, delta, status: proposal.status,
      exchange: !!exchange,
      deadlinePassed: "expiresAt" in proposal && typeof proposal.expiresAt === "number" &&
        ["awaiting_acceptance", "accepted", "awaiting_payment"].includes(proposal.status) && proposal.expiresAt <= Date.now(),
    };
  },
});

export const selectedDeliveryPayment = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return savedDeliveryPaymentStatus(ctx, booking, accountId);
  },
});

export const selectedExtensionPayment = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), lateOnly: v.optional(v.boolean()) },
  handler: async (ctx, { token, accountId, bookingId, lateOnly }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return savedExtensionPaymentStatus(ctx, booking, accountId, lateOnly);
  },
});

export const selectedAdditionPayment = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return savedAdditionPaymentStatus(ctx, booking, accountId);
  },
});

export const checkoutEvidence = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), includeRefundApprovalLinks: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled" || process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
      await assertAdminScopeSession(ctx, args.token, "payments:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx,booking, account)) throw Error("Conversation unavailable.");
    const expected = expectedCheckoutPaymentPence(booking);
    const proof = Number.isSafeInteger(expected) && expected >= 0 && hasCheckoutPaymentProof(booking, expected);
    const [refunds, claims, creditReservations] = await Promise.all([
      ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
      ctx.db.query("rental_security_charges").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
      ctx.db.query("rental_credit_reservations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
    ]);
    const selectedCredits = creditReservations.slice(0, 25).filter(reservation => reservation.accountId === args.accountId).map(reservation => {
      let valid = true;
      try { assertRentalCreditReservationIntegrity(reservation); } catch { valid = false; }
      return { reservation, valid };
    });
    const scopedRefunds = refunds.slice(0, 25).filter(refund => refund.expectedAccountId === undefined || refund.expectedAccountId === args.accountId);
    return {
      state: proof ? "recorded_checkout_evidence" : "not_established",
      recordedAt: proof ? booking!.checkoutPaidAt ?? null : null,
      recordedCardAmountPence: proof && Number.isSafeInteger(booking!.checkoutPaymentAmountPence) ? booking!.checkoutPaymentAmountPence : null,
      currency: proof ? "GBP" : null,
      source: "saved_booking_record",
      currentProviderStatusChecked: false,
      refundHistory: {
        incomplete: refunds.length > scopedRefunds.length,
        records: scopedRefunds.map(refund => ({
          recordedStatus: refund.status, amountPence: refund.amountPence,
          updatedAt: refund.updatedAt, needsReconciliation: refund.refundStatusConflict === true || (!!refund.refundAmbiguity && !refund.refundAmbiguityResolution),
          ...((refund.status === "prepared" || refund.status === "pending") &&
            refund.refundReceipts?.some(receipt => receipt.status === "awaiting_approval") ? {
              awaitingStripeApproval: true as const,
              ...(args.includeRefundApprovalLinks ? {
                approvalLinks: (refund.refundReceipts ?? []).flatMap(receipt => {
                  if (receipt.status !== "awaiting_approval") return [];
                  const link = stripeApprovalLink(receipt.approvalUrl, receipt.approvalRequestId);
                  return link ? [link] : [];
                }),
              } : {}),
            } : {}),
          providerSettlementVerified: false,
        })),
      },
      securityClaims: {
        source: "saved_claim_records",
        incomplete: claims.length > 25 || claims.slice(0, 25).some(claim => claim.accountId !== args.accountId),
        records: claims.slice(0, 25).filter(claim => claim.accountId === args.accountId).map(claim => ({
          kind: claim.kind, recordedState: claim.state, amountPence: claim.amountPence,
          paidPence: claim.paidPence ?? null, refundedPence: claim.refundedPence ?? null,
          noticeAt: claim.noticeAt ?? null, attemptedAt: claim.attemptedAt ?? null,
          disputedAt: claim.disputedAt ?? null, disputeResolvedAt: claim.disputeResolvedAt ?? null,
          updatedAt: claim.updatedAt, currentProviderStatusChecked: false,
        })),
      },
      creditReservations: {
        source: "saved_credit_reservations",
        incomplete: creditReservations.length > 25 || creditReservations.slice(0, 25).some(reservation => reservation.accountId !== args.accountId) || selectedCredits.some(({ valid }) => !valid),
        records: selectedCredits.map(({ reservation, valid }) => ({
          operationType: reservation.operationType, state: reservation.state, amountPence: valid ? reservation.amountPence : null,
          restoredPence: valid ? reservation.restoredPence ?? null : null, expiresAt: reservation.expiresAt ?? null, updatedAt: reservation.updatedAt,
          needsReconciliation: !valid,
        })),
      },
    };
  },
});

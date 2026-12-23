import { queueRmv2Sync } from "./rmv2SyncQueue";
import { internal } from "../_generated/api";
import { managerFinancialStockReview } from "../../shared/renterRentalActionGate";

export async function scheduleStockReviewFinancial(ctx: any, bookingId: any) {
  await ctx.scheduler.runAfter(0, (internal as any).rmv2_webhook.pushStockReviewFinancial, { bookingId, attempt: 1 });
}

/** Deliver new payment/refund proof without changing or releasing stock. */
export async function queueRevenueEvidenceSync(ctx: any, bookingId: any) {
  const booking = await ctx.db.get(bookingId);
  if (!booking) throw Error("Cannot sync evidence for a missing rental");
  // The normal paid-checkout transition will queue the first mirror; there
  // is no paid projection to refresh while the booking is still unpaid.
  if (booking.status === "pending_payment") return;
  // An in-flight date transfer freezes its exact mirror revision. Defer the
  // money-only refresh until the same transfer commits or safely aborts.
  if (booking.activeDateStockTransferId) {
    if (!booking.rmv2RevenueEvidencePending) await ctx.db.patch(bookingId, { rmv2RevenueEvidencePending: true });
    return;
  }
  await queueRmv2Sync(ctx, bookingId, false);
  if (managerFinancialStockReview(booking))
    await scheduleStockReviewFinancial(ctx, bookingId);
}

export async function flushRevenueEvidenceSync(ctx: any, bookingId: any) {
  const booking = await ctx.db.get(bookingId);
  if (!booking?.rmv2RevenueEvidencePending) return;
  if (booking.activeDateStockTransferId) throw Error("The rental date transfer is still active");
  await ctx.db.patch(bookingId, { rmv2RevenueEvidencePending: undefined });
  await queueRevenueEvidenceSync(ctx, bookingId);
}

export async function rentalRevenueSnapshot(ctx: any, recordId: any) {
  try {
    const record = await ctx.db.get(recordId);
    if (!record) return null;
    const { status, state, amountPence, paidPence, refundedPence, attemptedAt, intentId, paymentIntentId,
      stripeRefundId, allocations, parts, refundReceipts, refundReceipt, refundHistory, refundAmbiguity, refundStatusConflict, delta,
      excessInvoiceStatus, excessInvoicePayments } = record;
    return JSON.stringify({ status, state, amountPence, paidPence, refundedPence, attemptedAt, intentId, paymentIntentId,
      stripeRefundId, allocations, parts, refundReceipts, refundReceipt, refundHistory, refundAmbiguity, refundStatusConflict, delta,
      excessInvoiceStatus, excessInvoicePayments });
  } catch {
    return undefined;
  }
}

export async function queueChangedRentalRevenue(ctx: any, bookingId: any, recordId: any, before: Awaited<ReturnType<typeof rentalRevenueSnapshot>>) {
  const after = await rentalRevenueSnapshot(ctx, recordId);
  if (before === undefined || after === undefined || before !== after)
    await queueRevenueEvidenceSync(ctx, bookingId);
}

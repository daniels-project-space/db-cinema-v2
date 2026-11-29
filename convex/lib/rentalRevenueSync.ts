import { queueRmv2Sync } from "./rmv2SyncQueue";

export async function rentalRevenueSnapshot(ctx: any, recordId: any) {
  try {
    const record = await ctx.db.get(recordId);
    if (!record) return null;
    const { status, state, amountPence, paidPence, refundedPence, attemptedAt, intentId, paymentIntentId,
      stripeRefundId, allocations, parts, refundReceipts, refundReceipt, refundHistory, refundAmbiguity, refundStatusConflict, delta } = record;
    return JSON.stringify({ status, state, amountPence, paidPence, refundedPence, attemptedAt, intentId, paymentIntentId,
      stripeRefundId, allocations, parts, refundReceipts, refundReceipt, refundHistory, refundAmbiguity, refundStatusConflict, delta });
  } catch {
    return undefined;
  }
}

export async function queueChangedRentalRevenue(ctx: any, bookingId: any, recordId: any, before: Awaited<ReturnType<typeof rentalRevenueSnapshot>>) {
  const after = await rentalRevenueSnapshot(ctx, recordId);
  if (before === undefined || after === undefined || before !== after)
    await queueRmv2Sync(ctx, bookingId, false);
}

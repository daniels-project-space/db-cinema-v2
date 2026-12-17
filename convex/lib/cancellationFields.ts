import { v } from "convex/values";
export const cancellationReceipt = v.object({
  paymentIntentId: v.string(), amountPence: v.number(), attemptedAt: v.number(),
  stripeRefundId: v.optional(v.string()), approvalRequestId: v.optional(v.string()), approvalUrl: v.optional(v.string()),
  status: v.union(v.literal("unknown"), v.literal("awaiting_approval"), v.literal("pending"), v.literal("succeeded"), v.literal("failed")),
});

export function cancellationReceiptAllocations(quote: {
  allocations?: { paymentIntentId: string; amountPence: number }[];
  paymentIntentId?: string;
  refundAmount: number;
}, receipts?: { paymentIntentId: string; amountPence: number }[]) {
  const allocations = quote.allocations ?? (quote.paymentIntentId && quote.refundAmount > 0
    ? [{ paymentIntentId: quote.paymentIntentId, amountPence: Math.round(quote.refundAmount * 100) }] : []);
  const expected = new Map(allocations.map(row => [row.paymentIntentId, row.amountPence]));
  if (expected.size !== allocations.length ||
      allocations.some(row => !row.paymentIntentId || !Number.isSafeInteger(row.amountPence) || row.amountPence <= 0) ||
      allocations.reduce((sum, row) => sum + row.amountPence, 0) !== Math.round(quote.refundAmount * 100)) return null;
  if (receipts && (receipts.length !== allocations.length ||
      new Set(receipts.map(row => row.paymentIntentId)).size !== receipts.length ||
      receipts.some(row => expected.get(row.paymentIntentId) !== row.amountPence))) return null;
  return allocations;
}

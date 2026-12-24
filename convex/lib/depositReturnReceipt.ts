import { v } from "convex/values";
export const depositReturnReceipt = v.object({
  paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),
  attemptKey:v.optional(v.string()),
  stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),
  failureBalanceTransactionId:v.optional(v.string()),failureBalanceVerifiedAt:v.optional(v.number()),
  status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed")),
});

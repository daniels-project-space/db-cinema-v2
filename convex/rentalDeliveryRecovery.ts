import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";
import { confirmedDeliverySettlementReceipt } from "./lib/deliverySettlementReceipt";

export const flagDuplicatePaid = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string(), paymentIntentId: v.string(), amountPence: v.number() },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.id);
    if (!quote || !quote.acceptedAt || !quote.checkoutSessionId || quote.checkoutSessionId === args.sessionId ||
        !args.sessionId.startsWith("cs_") || !args.paymentIntentId || !Number.isSafeInteger(args.amountPence) || args.amountPence <= 0 ||
        args.amountPence !== (quote.cardDuePence ?? quote.amountPence)) return false;
    await queueOwnerNotification(ctx, {
      eventKey: `delivery-payment-duplicate:${args.id}:${args.sessionId}`,
      kind: "checkout_failure", bookingId: quote.bookingId, accountId: quote.accountId,
      title: "Extra delivery payment needs review",
      body: `Stripe confirmed another £${(args.amountPence / 100).toFixed(2)} payment for this delivery. Check the payment before resolving.`,
    });
    return true;
  },
});

export const flagPaidUnapplied = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string(), paymentIntentId: v.string(), amountPence: v.number() },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.id);
    if (!quote || !quote.acceptedAt || quote.checkoutSessionId !== args.sessionId ||
        !args.paymentIntentId || !Number.isSafeInteger(args.amountPence) || args.amountPence <= 0 ||
        args.amountPence !== (quote.cardDuePence ?? quote.amountPence)) return false;
    if (quote.status === "paid" && (quote.paymentIntentId !== args.paymentIntentId ||
        await confirmedDeliverySettlementReceipt(ctx, quote))) return false;
    await ctx.db.patch(args.id, { paymentReviewRequired: true, updatedAt: Date.now() });
    await queueOwnerNotification(ctx, {
      eventKey: `delivery-payment-unapplied:${args.id}:${args.sessionId}`,
      kind: "checkout_failure", bookingId: quote.bookingId, accountId: quote.accountId,
      title: "Delivery payment needs review",
      body: `Stripe confirmed £${(args.amountPence / 100).toFixed(2)}, but delivery could not be applied. Check the rental and payment before resolving.`,
    });
    return true;
  },
});

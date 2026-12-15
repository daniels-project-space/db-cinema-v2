import { v } from "convex/values";
import { queueRevenueEvidenceSync } from "./lib/rentalRevenueSync";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";

const signedPayment = {
  bookingId: v.string(), paymentIntentId: v.string(), amountPence: v.number(), creditPence: v.number(),
  succeededAt: v.number(), eventId: v.string(), livemode: v.boolean(),
};

function matchesDeliveryPayment(quote: Doc<"rental_delivery_quotes"> | null, evidence: {
  bookingId: string; paymentIntentId: string; amountPence: number; creditPence: number;
  succeededAt: number; eventId: string;
}): quote is Doc<"rental_delivery_quotes"> {
  return !!quote && String(quote.bookingId) === evidence.bookingId &&
    ["creating_checkout", "checkout_open", "paid"].includes(quote.status) && !!quote.acceptedAt &&
    /^pi_[A-Za-z0-9_]+$/.test(evidence.paymentIntentId) && /^evt_[A-Za-z0-9_]+$/.test(evidence.eventId) &&
    Number.isSafeInteger(evidence.amountPence) && evidence.amountPence > 0 &&
    Number.isSafeInteger(evidence.creditPence) && evidence.creditPence >= 0 &&
    evidence.creditPence === (quote.creditAppliedPence ?? 0) &&
    evidence.amountPence === quote.cardDuePence && evidence.amountPence + evidence.creditPence === quote.amountPence &&
    (!quote.paymentIntentId || quote.paymentIntentId === evidence.paymentIntentId) &&
    (quote.cardPaidPence === undefined || quote.cardPaidPence === evidence.amountPence) &&
    Number.isSafeInteger(evidence.succeededAt) && evidence.succeededAt % 1_000 === 0 &&
    evidence.succeededAt >= Math.floor(quote.acceptedAt / 1_000) * 1_000 &&
    evidence.succeededAt <= Date.now() + 60_000;
}

/** Private reporting lookup for the signed event; never changes the delivery state. */
export const deliveryTarget = internalQuery({
  args: { quoteId: v.string(), ...signedPayment },
  handler: async (ctx, evidence) => {
    const id = ctx.db.normalizeId("rental_delivery_quotes", evidence.quoteId);
    const quote = id ? await ctx.db.get(id) : null;
    if (!matchesDeliveryPayment(quote, evidence)) return null;
    const recorded = await ctx.db.query("rental_operation_payment_receipts")
      .withIndex("by_operation", q => q.eq("operation", "delivery").eq("operationId", quote._id)).first();
    return { quoteId: quote._id, sessionId: quote.checkoutSessionId, recorded: !!recorded };
  },
});

export const recordDeliverySuccess = internalMutation({
  args: { quoteId: v.id("rental_delivery_quotes"), sessionId: v.string(), ...signedPayment },
  handler: async (ctx, evidence) => {
    const quote = await ctx.db.get(evidence.quoteId);
    if (!matchesDeliveryPayment(quote, evidence) || quote.checkoutSessionId !== evidence.sessionId) return;
    const [alreadyRecorded, knownIntent] = await Promise.all([
      ctx.db.query("rental_operation_payment_receipts")
        .withIndex("by_operation", q => q.eq("operation", "delivery").eq("operationId", quote._id)).first(),
      ctx.db.query("rental_operation_payment_receipts")
        .withIndex("by_payment_intent", q => q.eq("paymentIntentId", evidence.paymentIntentId)).first(),
    ]);
    if (alreadyRecorded || knownIntent) return;
    await ctx.db.insert("rental_operation_payment_receipts", {
      operation: "delivery", operationId: quote._id, bookingId: quote.bookingId,
      sessionId: evidence.sessionId, paymentIntentId: evidence.paymentIntentId, eventId: evidence.eventId,
      succeededAt: evidence.succeededAt, amountPence: evidence.amountPence, currency: "GBP", livemode: evidence.livemode,
    });
    if (quote.status === "paid") await queueRevenueEvidenceSync(ctx, quote.bookingId);
  },
});

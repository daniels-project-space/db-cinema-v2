import { v } from "convex/values";
import { internalMutation } from "./fencedMutations";
import { internalQuery } from "./_generated/server";
import { bookingClaimItems, hasStockCheckoutPaymentEvidence } from "./lib/bookingStockClaim";
import { checkoutStockAuthorityAvailable } from "./lib/rentalSwapAuthority";

export function pairedCheckoutEnabled() {
  return process.env.SHARED_STOCK_PAIRED_CHECKOUT_ENABLED === "true" && checkoutStockAuthorityAvailable();
}
const find = (ctx: any, id: any) => ctx.db.query("replacement_stock_reservations")
  .withIndex("by_booking", (q: any) => q.eq("bookingId", id)).unique();

export const context = internalQuery({
  args: { bookingId:v.id("bookings") },
  handler: async (ctx, {bookingId}) => {
    const row = await find(ctx, bookingId);
    if (!row) return null;
    const booking = await ctx.db.get(bookingId);
    return { ...row, bookingSessionId:booking?.stripeCheckoutSessionId, bookingStatus:booking?.status };
  },
});

// Only an already-bound, paid checkout can promote a pre-payment claim.
export const paidPromotionForClaim = internalQuery({
  args: { id:v.id("booking_stock_claims") },
  handler: async (ctx, {id}) => {
    const claim = await ctx.db.get(id);
    if (!claim) throw Error("The booking stock claim is missing.");
    const {bookingId,sessionId,paymentIntentId} = claim;
    const row = await find(ctx, bookingId);
    if (!row) return null;
    const booking = await ctx.db.get(bookingId);
    if (!booking || row.state !== "bound" || !row.fingerprint || row.sessionId !== sessionId ||
        booking.stripeCheckoutSessionId !== sessionId || !hasStockCheckoutPaymentEvidence(booking,paymentIntentId) ||
        JSON.stringify(row.items) !== JSON.stringify(claim.items))
      throw Error("The paid replacement reservation needs reconciliation.");
    const evidence = booking.stripePaymentIntentId
      ? {status:"succeeded" as const,paymentIntentId:booking.stripePaymentIntentId,paidAt:booking.checkoutPaidAt!}
      : {status:"no_payment_required" as const,checkoutSessionId:sessionId,paidAt:booking.checkoutPaidAt!};
    return {items:row.items, fingerprint:row.fingerprint, sessionId, evidence, bookingRevision:booking.rmv2Revision ?? 0};
  },
});

export const prepare = internalMutation({
  args: { bookingId:v.id("bookings") },
  handler: async (ctx, {bookingId}) => {
    if (!pairedCheckoutEnabled()) throw Error("Shared checkout stock coordination is unavailable.");
    const booking = await ctx.db.get(bookingId);
    if (!booking?.replacementManagerStockFingerprint || booking.status !== "pending_payment" || booking.stripeCheckoutSessionId || booking.checkoutPaidAt)
      throw Error("This replacement checkout cannot reserve stock.");
    const items = await bookingClaimItems(ctx, booking);
    const old = await find(ctx, bookingId);
    if (old) {
      if (old.state === "released" || old.state === "releasing" || JSON.stringify(old.items) !== JSON.stringify(items))
        throw Error("The replacement reservation needs reconciliation.");
      return old;
    }
    const now = Date.now();
    const id = await ctx.db.insert("replacement_stock_reservations", {
      bookingId, bookingRevision:booking.rmv2Revision ?? 0, items, state:"reserving", createdAt:now, updatedAt:now,
    });
    return (await ctx.db.get(id))!;
  },
});

export const advance = internalMutation({
  args: { bookingId:v.id("bookings"), step:v.union(v.literal("reserved"),v.literal("binding"),v.literal("bound"),v.literal("releasing"),v.literal("released")),
    fingerprint:v.optional(v.string()), sessionId:v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await find(ctx, args.bookingId);
    if (!row) throw Error("Replacement reservation is missing.");
    if (args.fingerprint && row.fingerprint && args.fingerprint !== row.fingerprint ||
        args.sessionId && row.sessionId && args.sessionId !== row.sessionId) throw Error("Replacement reservation identity changed.");
    const allowed: Record<string,string[]> = {
      reserving:["reserved"], reserved:["reserved","binding"], binding:["binding","bound"],
      bound:["bound","releasing"], releasing:["releasing","released"], released:["released"],
    };
    if (!allowed[row.state]?.includes(args.step)) throw Error("Replacement reservation transition needs reconciliation.");
    if (args.step === "reserved" && !args.fingerprint && !row.fingerprint) throw Error("Missing Manager stock receipt.");
    if (args.step === "binding" || args.step === "bound") {
      const booking = await ctx.db.get(args.bookingId);
      if (!args.sessionId || booking?.stripeCheckoutSessionId !== args.sessionId || !row.fingerprint)
        throw Error("The checkout session does not match the reserved booking.");
    }
    if ((args.step === "releasing" || args.step === "released") && (!row.sessionId || !row.fingerprint))
      throw Error("Missing bound checkout evidence.");
    await ctx.db.patch(row._id, { state:args.step, ...(args.fingerprint ? {fingerprint:args.fingerprint} : {}),
      ...(args.sessionId ? {sessionId:args.sessionId} : {}), ...(args.step === "released" ? {releasedAt:Date.now()} : {}), updatedAt:Date.now() });
    return {ok:true};
  },
});

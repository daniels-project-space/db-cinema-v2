import { query, internalQuery, internalMutation } from "./_generated/server";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { v } from "convex/values";
import { accountForToken, ownedBooking, postRentalMessage, rentalThread } from "./lib/rentalChat";
import { assertCreditOffer, creditOfferFingerprint } from "./lib/rentalCreditPolicy";
import { isSetupIntentSecurityPolicy } from "../shared/rentalSecurity";

export const byId = internalQuery({ args: { offerId: v.id("rental_credit_offers") }, handler: async (ctx, { offerId }) => ctx.db.get(offerId) });
export const context = internalQuery({
  args: { bookingId: v.id("bookings") }, handler: async (ctx, { bookingId }) => ctx.db.get(bookingId),
});
export const get = query({
  args: { token: v.string(), offerId: v.id("rental_credit_offers"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, offerId }) => {
    const account = await accountForToken(ctx, token, true), offer = await ctx.db.get(offerId);
    if (!account || !offer || offer.accountId !== account._id) return null;
    const booking = await ownedBooking(ctx, account, offer.bookingId);
    const processing = booking.status === "confirmed" && booking.cancellationDecision?.fullCreditOfferId === offerId;
    let eligible = processing;
    try { assertCreditOffer(offer, booking); eligible = processing || (offer.status === "offered" && !booking.cancellationDecision); } catch {}
    if (eligible && !processing) {
      const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(101);
      if (refunds.length > 100 || refunds.some(rentalRefundBlocksNewOperation)) eligible = false;
    }
    return { amountPence: offer.amountPence, status: offer.status, eligible, processing, expiresAt: offer.expiresAt, serverNow: Date.now(), enabled: process.env.CUSTOMER_BOOKING_ACTIONS === "true", bookingId: String(offer.bookingId), securityPolicyVersion: booking.securityPolicyVersion ?? null };
  },
});
export const create = internalMutation({
  args: { accountId: v.id("accounts"), bookingId: v.id("bookings"), amountPence: v.number(), fingerprint: v.string(), sourceMessageId: v.id("messages"), expectedGeneration: v.number() },
  handler: async (ctx, args) => {
    if (process.env.CUSTOMER_BOOKING_ACTIONS !== "true") return null;
    const account = await ctx.db.get(args.accountId), booking = await ownedBooking(ctx, account, args.bookingId);
    assertCreditOffer({ ...args, expiresAt: Date.now() + 1000 }, booking);
    const thread = await rentalThread(ctx, args.accountId, args.bookingId);
    if (!thread || thread.gafferReplyTo !== args.sourceMessageId || (thread.gafferGeneration ?? 0) !== args.expectedGeneration) return null;
    const recent = await ctx.db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", args.bookingId).eq("accountId", args.accountId)).order("desc").take(20);
    const source = recent.find(message => message._id === args.sourceMessageId && message.sender === "renter");
    if (!source || recent.some(message => (message.sender === "renter" || message.sender === "owner") &&
      (message.at > source.at || message.at === source.at && message._creationTime > source._creationTime))) return null;
    if (booking.cancellationDecision || !Number.isSafeInteger(args.amountPence) || args.amountPence <= 0) return null;
    const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).collect();
    if (refunds.some(rentalRefundBlocksNewOperation)) return null;
    const offers = await ctx.db.query("rental_credit_offers").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).collect();
    const existing = offers.find(o => o.status === "offered" && o.expiresAt > Date.now() && o.fingerprint === args.fingerprint && o.amountPence === args.amountPence);
    if (existing) return existing._id;
    const id = await ctx.db.insert("rental_credit_offers", { accountId: args.accountId, bookingId: args.bookingId, amountPence: args.amountPence, fingerprint: args.fingerprint, createdAt: Date.now(), expiresAt: Date.now() + 30 * 60000, status: "offered" });
    await postRentalMessage(ctx, { accountId: args.accountId, bookingId: args.bookingId, sender: "bot",
      text: `The team can review a proposed £${(args.amountPence / 100).toFixed(2)} account-credit option for this cancellation. ${isSetupIntentSecurityPolicy(booking.securityPolicyVersion) ? "It does not include a deposit refund or card-hold release; any future security claim remains governed by the saved-card agreement." : "Any security payment or card hold is checked separately during cancellation."} Requesting a review does not cancel your rental or issue credit. The team must approve the request before anything changes.`,
      meta: { kind: "full_credit_offer", offerId: id } });
    return id;
  },
});
export const accepted = internalMutation({
  args: { offerId: v.id("rental_credit_offers") }, handler: async (ctx, { offerId }) => {
    const offer = await ctx.db.get(offerId); if (!offer) return;
    const b = await ctx.db.get(offer.bookingId);
    const issue = await ctx.db.query("credit_issues").withIndex("by_request", q => q.eq("requestId", `rental-cancellation-${offer.bookingId}`)).unique();
    const quote = b?.cancellationDecision?.quote;
    if (b?.status !== "cancelled" || b.cancellationDecision?.fullCreditOfferId !== offerId || !b.creditIssuedId ||
      quote?.mode !== "credit" || quote.refundAmount !== 0 || Math.round(quote.creditAmount * 100) !== offer.amountPence ||
      !issue || issue.bookingId !== offer.bookingId || issue.accountId !== offer.accountId || issue.creditId !== b.creditIssuedId || issue.amountPence !== offer.amountPence ||
      !["offered", "accepted"].includes(offer.status)) throw Error("Credit settlement is not complete.");
    if (offer.status === "accepted") return;
    await ctx.db.patch(offerId, { status: "accepted", acceptedAt: Date.now() });
  },
});

import { queueRentalEmail } from "./lib/rentalEmailQueue";
import { accountForRental } from "./lib/rentalAccount";
import { encoreGate } from "./lib/loyalty";
import { reviewContext } from "./lib/reviewContext";
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { reviewFingerprint, reviewFollowUpClaimed, reviewFollowUpDueAt, reviewGate, reviewSettlementFingerprint, reviewSuppressed } from "./lib/reviewEligibility";
import { reconcileReviewInvitationEmail, reconcileReviewInvitationMessage } from "./lib/reviewInvitationState";

export const candidates = internalQuery({
  args: {},
  handler: async (ctx) => {const rows=await ctx.db.query("bookings")
    .withIndex("by_review_check", q => q.eq("status", "returned"))
    .order("asc")
    .filter(q => q.and(q.neq(q.field("remindedReview"), true),
      q.eq(q.field("reviewInvitationMessageId"), undefined),
      q.neq(q.field("reviewFollowUpStatus"), "sent"),q.neq(q.field("reviewFollowUpReason"), "admin_disabled"),
      q.neq(q.field("reviewFollowUpStatus"), "sending"),q.neq(q.field("reviewFollowUpStatus"), "failed")))
    .take(50);return Promise.all(rows.map(async b => {
      try {
        return await reviewContext(ctx,b);
      } catch {
        return {_id:b._id,reviewFollowUpCheckedAt:b.reviewFollowUpCheckedAt,contextUnavailable:true as const};
      }
    }));},
});
/** Rotate an interrupted check without changing eligibility or a send state. */
export const deferInterruptedCheck = internalMutation({
  args:{bookingId:v.id("bookings"),checkedAt:v.optional(v.number())},
  handler:async(ctx,{bookingId,checkedAt})=>{
    const b=await ctx.db.get(bookingId);
    if(b?.status!=="returned"||b.reviewFollowUpCheckedAt!==checkedAt||reviewFollowUpClaimed(b)||b.reviewInvitationMessageId)return false;
    await ctx.db.patch(bookingId,{reviewFollowUpCheckedAt:Date.now()});
    return true;
  },
});
export const context = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: (ctx, { bookingId }) => ctx.db.get(bookingId),
});
/** Recheck inside the transaction so a stale provider read cannot authorize mail. */
export const recordCheck = internalMutation({
  args: { bookingId: v.id("bookings"), fingerprint: v.string(), settlementFingerprint: v.string(), reason: v.optional(v.string()), claim: v.boolean(), expectedGuestRecipient: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { bookingId, fingerprint, settlementFingerprint, reason, claim, expectedGuestRecipient }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || reviewFingerprint(b) !== fingerprint) return false;
    const context = await reviewContext(ctx, b);
    if (reviewSettlementFingerprint(context) !== settlementFingerprint) return false;
    if (reviewFollowUpClaimed(b)) return false;
    if (await reconcileReviewInvitationMessage(ctx, b) || await reconcileReviewInvitationEmail(ctx, b)) return false;
    const blocked = reviewGate(context) ?? reason;
    if (blocked) {
      if (blocked !== "already_sent") await ctx.db.patch(bookingId, {
        reviewFollowUpStatus: reviewSuppressed(blocked) ? "suppressed" : "waiting",
        reviewFollowUpReason: blocked, reviewFollowUpCheckedAt: Date.now(),
      });
      return false;
    }
    const existingReview = await ctx.db.query("reviews")
      .withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
    if (existingReview) {
      await ctx.db.patch(bookingId, {
        reviewFollowUpStatus: "suppressed", reviewFollowUpReason: "review_already_exists",
        reviewFollowUpCheckedAt: Date.now(), remindedReview: true,
      });
      return false;
    }
    const now = Date.now();
    const due = reviewFollowUpDueAt(b, now);
    // Account holders receive the interactive invitation in their rental chat.
    // Email is reserved for guests who do not have a chat-capable account.
    if (context.reviewRecipient.accountId || b.reviewInvitationMessageId) return false;
    const recipient = context.reviewRecipient.email;
    if (expectedGuestRecipient !== undefined && expectedGuestRecipient !== recipient) return false;
    const validRecipient = recipient && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient) ? recipient : null;
    const ready = claim && validRecipient !== null && now >= due;
    await ctx.db.patch(bookingId, {
      reviewFollowUpStatus: ready ? "sending" : "waiting",
      reviewFollowUpReason: ready ? undefined : !validRecipient ? "recipient_unavailable" : "post_refund_wait",
      reviewFollowUpCheckedAt: now, reviewRefundConfirmedAt: b.reviewRefundConfirmedAt ?? now,
      reviewFollowUpDueAt: due,
    });
    if (ready) await queueRentalEmail(ctx, bookingId, "review", { recipientEmail: validRecipient });
    return ready;
  },
});
export const recordSent = internalMutation({
  args: { bookingId: v.id("bookings"), sent: v.boolean() },
  handler: async (ctx, { bookingId, sent }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.reviewFollowUpStatus !== "sending") return;
    await ctx.db.patch(bookingId, {
      reviewFollowUpStatus: sent ? "sent" : "waiting",
      reviewFollowUpReason: sent ? undefined : "email_failed",
      remindedReview: sent, reviewFollowUpSentAt: sent ? Date.now() : undefined,
    });
  },
});

/** Private current recipient and offer permissions for the durable mail renderer. */
export const emailContext=internalQuery({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
 const b=await ctx.db.get(bookingId);if(!b)return null;
 const account=await accountForRental(ctx,b);
 return {...b,customerEmail:(account?.email??(b.accountId?undefined:b.guestEmail))?.trim().toLowerCase(),
  encoreOffersAllowed:!!account?.marketingEmails&&!encoreGate(b),prizeOffersAllowed:!!account?.marketingEmails&&!encoreGate(b)};
}});

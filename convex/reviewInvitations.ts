import { encoreGate } from "./lib/loyalty";
import { accountForRental } from "./lib/rentalAccount";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { accountForToken, ownedBooking, postRentalMessage } from "./lib/rentalChat";
import { reviewContext } from "./lib/reviewContext";
import { customerReviewGate, reviewFollowUpClaimed, reviewFollowUpDueAt, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { findReviewInvitationMessage, reconcileReviewInvitationEmail, reconcileReviewInvitationMessage, reviewInvitationEmailState } from "./lib/reviewInvitationState";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { queueRentalEmail } from "./lib/rentalEmailQueue";
import { assertAdminGafferRentalScope } from "./adminGafferScope";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { consentedReviewAvatar, uploadedReviewAvatar } from "./lib/reviewAvatar";

async function invitationState(ctx: any, booking: any) {
  if (!booking) return { state: "not_found" as const };
  if (booking.returnDecision?.sendReviewRequest === false) return { state: "not_settled" as const };
  const reviewed = await ctx.db.query("reviews").withIndex("by_booking", (q: any) => q.eq("verifiedBookingId", booking._id)).first();
  if (reviewed) return { state: "reviewed" as const };
  if (booking.reviewFollowUpStatus === "failed") return { state: "delivery_uncertain" as const };
  const suppressedDelivery = booking.reviewFollowUpStatus === "suppressed" && booking.reviewFollowUpReason === "notice_no_longer_applicable";
  if ((!suppressedDelivery && booking.remindedReview) || booking.reviewFollowUpStatus === "sent" || booking.reviewInvitationMessageId) return { state: "sent" as const };
  if (await findReviewInvitationMessage(ctx, booking)) return { state: "sent" as const };
  const email = await reviewInvitationEmailState(ctx, booking);
  if (email && email.state !== "sending") return { state: email.state };
  if (suppressedDelivery && !email) return { state: "closed" as const };
  const context = await reviewContext(ctx, booking);
  const gate = customerReviewGate(context);
  if (gate === "review_not_due") return { state: "not_due" as const };
  if (gate) return { state: "not_settled" as const };
  // Report a send in progress only while the rental remains eligible. The
  // email worker rechecks this same source gate before dispatch, and the admin
  // action remains non-duplicating when the eligible state is "sending".
  if (booking.reviewFollowUpStatus === "sending" || email?.state === "sending") return { state: "sending" as const };
  if (Date.now() < reviewFollowUpDueAt(booking)) return { state: "not_due" as const };
  if (booking.reviewEligibilityFingerprint !== reviewSettlementFingerprint(context)) return { state: "check_required" as const };
  const account = await accountForRental(ctx, booking);
  return account ? { state: "ready" as const, account } : { state: "no_account" as const };
}

async function postInvitation(ctx: any, booking: any, account: any) {
  const existing = await reconcileReviewInvitationMessage(ctx, booking);
  if (existing) return existing._id;
  const reviewUrl = `https://dbcinemarentals.com/account?rental=${encodeURIComponent(booking._id)}&review=1#rental-review-${booking._id}`;
  const encoreInfo = !!account.marketingEmails && !encoreGate(booking);
  const messageId = await postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system",
    text: `${encoreInfo ? "Your rental is complete. Leave an honest review to count this rental toward Encore; every rating counts, and reviews remain optional. " : "Your rental is complete. "}Leave an honest review, whatever your experience. [Leave your rental review](${reviewUrl})`,
    meta: { kind: "review_invitation" } });
  const recipientEmail = account.email?.trim().toLowerCase();
  if (recipientEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipientEmail)) {
    await queueRentalEmail(ctx, booking._id, "review", { reviewChatCompanion: true, recipientEmail });
  }
  await ctx.db.patch(booking._id, {
    reviewInvitationMessageId: messageId,
    reviewFollowUpStatus: "sent",
    reviewFollowUpReason: undefined,
    reviewFollowUpSentAt: Date.now(),
    remindedReview: true,
  });
}

export const adminStatus = query({
  args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    if (!checkAdminToken(token)) return null;
    return { state: (await invitationState(ctx, await ctx.db.get(bookingId))).state };
  },
});

export const selectedAdminStatus = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    return { state: (await invitationState(ctx, booking)).state, explicitlyDisabled: booking.returnDecision?.sendReviewRequest === false };
  },
});

export const sendByAdmin = mutation({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    await assertAdmin(ctx, token, "reviewInvitations.sendByAdmin");
    const booking = await ctx.db.get(bookingId);
    const result = await invitationState(ctx, booking);
    if (result.state === "sent" || result.state === "sending" || result.state === "delivery_uncertain" || result.state === "reviewed" || result.state === "closed") return { state: result.state };
    if (result.state !== "ready" || !booking) throw Error("The review request cannot be sent until the rental and its security settlement have been checked and are eligible.");
    await postInvitation(ctx, booking, result.account);
    return { state: "sent" as const };
  },
});

/** Confirmed Gaffer action. Recheck ownership, permissions and eligibility at send time. */
export const sendFromGaffer = mutation({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const scoped = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_VERIFICATION_V2"].some(key => process.env[key] === "enabled");
    if (scoped) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, args.token, "rentals:write");
      await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: "reviewInvitations.sendFromGaffer", entityId: String(args.bookingId) });
    } else await assertAdmin(ctx, args.token, "reviewInvitations.sendFromGaffer", { entityId: String(args.bookingId) });
    const result = await invitationState(ctx, booking);
    if (result.state === "sent" || result.state === "sending" || result.state === "delivery_uncertain" || result.state === "reviewed" || result.state === "closed") return { state: result.state };
    if (result.state !== "ready") throw Error("This rental is not currently eligible for a review invitation.");
    await postInvitation(ctx, booking, result.account);
    return { state: "sent" as const };
  },
});

export const eligibility = query({
  args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    const account = await accountForToken(ctx, token);
    const b = await ownedBooking(ctx, account, bookingId);
    const storedReview = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
    // Rental ownership can change. A review draft and its photo consent belong
    // to the author even when the booking now belongs to another account.
    const review = account && storedReview?.authorAccountId === account._id ? storedReview : null;
    const reviewStatus = review?.moderationStatus ?? (review?.published ? "approved" : review ? "pending" : null);
    const reviewed = !!review && reviewStatus !== "rejected";
    const canReview = !storedReview || (review !== null && reviewStatus === "rejected");
    const context = await reviewContext(ctx, b);
    const reason = customerReviewGate(context);
    const eligible = canReview && !reason && b.reviewEligibilityFingerprint === reviewSettlementFingerprint(context);
    const canManagePhoto = !!review && reviewStatus !== "rejected" && review.source === "native";
    const profilePhotoUrl = eligible || canManagePhoto ? await uploadedReviewAvatar(ctx, account) : null;
    const profilePhotoId = profilePhotoUrl ? account?.avatarOwnedStorageId ?? null : null;
    const rejectedReview = review && reviewStatus === "rejected" ? {
      submissionDate: review.date,
      rating: review.rating,
      text: review.text ?? "",
      showProfilePhoto: review.authorImagePublic === true && !!profilePhotoId && review.authorImageStorageId === profilePhotoId,
      feedback: review.moderationNoteShared ? review.moderationNote ?? null : null,
    } : null;
    return { reviewed, reviewStatus,
      reviewPhotoConsent: canManagePhoto && review ? { reviewDate: review.date, photoRevision: review.authorImageRevision ?? 0 } : null,
      photoPublic: !!(review && await consentedReviewAvatar(ctx, account, review)), profilePhotoAvailable: !!profilePhotoId, profilePhotoId, profilePhotoUrl, rejectedReview,
      encoreEligible:!encoreGate(b), eligible,
      canCheck: canReview && !reason, suppressed: ["deposit_retained", "partial_refund"].includes(reason ?? "") };
  },
});
export const ownedContext = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => reviewContext(ctx, await ownedBooking(ctx, await accountForToken(ctx, token), bookingId)),
});
export const recordEligibility = internalMutation({
  args: {
    bookingId: v.id("bookings"), fingerprint: v.string(), eligible: v.boolean(), token: v.optional(v.string()),
    expectedRecipient: v.optional(v.object({ accountId: v.union(v.id("accounts"), v.null()), email: v.union(v.string(), v.null()) })),
  },
  handler: async (ctx, { bookingId, fingerprint, eligible, token, expectedRecipient }) => {
    const b = token === undefined ? await ctx.db.get(bookingId)
      : await ownedBooking(ctx, await accountForToken(ctx, token), bookingId);
    if (!b) return false;
    const context = await reviewContext(ctx, b);
    if (expectedRecipient && (expectedRecipient.accountId !== context.reviewRecipient.accountId ||
      expectedRecipient.email !== context.reviewRecipient.email)) return false;
    if (fingerprint !== reviewSettlementFingerprint(context)) return false;
    const allowed = eligible && !customerReviewGate(context);
    const now = Date.now();
    await ctx.db.patch(bookingId, { reviewEligibilityFingerprint: allowed ? fingerprint : undefined, reviewEligibilityCheckedAt: now, reviewFollowUpCheckedAt: now,
      ...(allowed ? { reviewFollowUpDueAt: reviewFollowUpDueAt(b, now) } : {}) });
    if (!reviewFollowUpClaimed(b) && (await reconcileReviewInvitationMessage(ctx, b) || await reconcileReviewInvitationEmail(ctx, b))) return allowed;
    if (allowed && b.returnDecision?.sendReviewRequest !== false && now >= reviewFollowUpDueAt(b, now) && !reviewFollowUpClaimed(b)) {
      const reviewed = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
      const account = await accountForRental(ctx,b);
      if (account && !reviewed) {
        await postInvitation(ctx, b, account);
      }
    }
    return allowed;
  },
});

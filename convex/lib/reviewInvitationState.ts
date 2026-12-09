import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export async function reviewInvitationEmailState(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings">) {
  const email = await ctx.db.query("rental_email_deliveries")
    .withIndex("by_booking_kind", q => q.eq("bookingId", booking._id).eq("kind", "review"))
    .order("desc").first();
  if (!email || email.state === "skipped") return null;
  const state = email.state === "sent" ? "sent"
    : email.state === "pending" || email.state === "sending" ? "sending"
    : "delivery_uncertain";
  return { state, sentAt: email.sentAt, reason: email.state === "failed" ? "email_failed" : "delivery_uncertain" } as const;
}

export async function reconcileReviewInvitationEmail(ctx: MutationCtx, booking: Doc<"bookings">) {
  const email = await reviewInvitationEmailState(ctx, booking);
  if (!email) return false;
  await ctx.db.patch(booking._id, {
    reviewFollowUpStatus: email.state === "delivery_uncertain" ? "failed" : email.state,
    reviewFollowUpReason: email.state === "delivery_uncertain" ? email.reason : undefined,
    ...(email.state === "sent" ? { remindedReview: true, reviewFollowUpSentAt: email.sentAt } : {}),
  });
  return true;
}

export async function findReviewInvitationMessage(ctx: any, booking: any) {
  if (!booking) return null;
  if (booking.reviewInvitationMessageId) {
    const marked = await ctx.db.get(booking.reviewInvitationMessageId);
    if (marked?.bookingId === booking._id && marked.meta?.kind === "review_invitation") return marked;
  }
  const messages = await ctx.db.query("messages")
    .withIndex("by_booking_at", (q: any) => q.eq("bookingId", booking._id))
    .order("asc")
    .collect();
  return messages.find((message: any) => message.meta?.kind === "review_invitation") ?? null;
}

export async function reconcileReviewInvitationMessage(ctx: any, booking: any) {
  const message = await findReviewInvitationMessage(ctx, booking);
  if (!message) return null;
  if (booking.reviewInvitationMessageId !== message._id || booking.reviewFollowUpStatus !== "sent" || !booking.remindedReview) {
    await ctx.db.patch(booking._id, {
      reviewInvitationMessageId: message._id,
      reviewFollowUpStatus: "sent",
      reviewFollowUpReason: undefined,
      reviewFollowUpSentAt: Number.isFinite(message.at) ? message.at : Date.now(),
      remindedReview: true,
    });
  }
  return message;
}

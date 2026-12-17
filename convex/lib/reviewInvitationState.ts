import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

/** Review outboxes are per booking, not per attempt. Bound the legacy scan and
 * fail closed if old duplicate rows exceed the limit. */
export async function reviewInvitationEmailRows(ctx: QueryCtx | MutationCtx, booking: Pick<Doc<"bookings">, "_id">) {
  const rows = await ctx.db.query("rental_email_deliveries")
    .withIndex("by_booking_kind", q => q.eq("bookingId", booking._id).eq("kind", "review"))
    .order("desc").take(501);
  return rows.length > 500 ? null : rows;
}

export async function reviewInvitationEmailState(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings">) {
  const rows = await reviewInvitationEmailRows(ctx, booking);
  if (!rows) return { state: "delivery_uncertain" as const, reason: "delivery_history_overflow" as const };
  // A later skipped legacy row must never hide an earlier successful send.
  const sent = rows.find(row => row.state === "sent");
  if (sent) return { state: "sent" as const, sentAt: sent.sentAt };
  const uncertain = rows.find(row => row.state === "uncertain" || row.state === "failed");
  if (uncertain) return { state: "delivery_uncertain" as const, reason: uncertain.state === "failed" ? "email_failed" as const : "delivery_uncertain" as const };
  const active = rows.find(row => row.state === "pending" || row.state === "sending");
  if (!active) return null;
  return { state: "sending" as const, sentAt: active.sentAt };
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

export async function findReviewInvitationMessage(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings"> | null) {
  if (!booking) return null;
  if (booking.reviewInvitationMessageId) {
    const marked = await ctx.db.get(booking.reviewInvitationMessageId);
    if (marked?.bookingId === booking._id && marked.sender === "system" && marked.meta?.kind === "review_invitation") return marked;
  }
  return ctx.db.query("messages")
    .withIndex("by_booking_sender_kind_at", q =>
      q.eq("bookingId", booking._id).eq("sender", "system").eq("meta.kind", "review_invitation"))
    .order("asc")
    .first();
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

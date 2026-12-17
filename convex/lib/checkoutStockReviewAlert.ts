import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export function checkoutStockReviewEventKey(bookingId: Id<"bookings">) {
  return `checkout-local-stock-review:${bookingId}`;
}

export function verificationStockReviewEventKey(bookingId: Id<"bookings">) {
  return `verification-stock-review:${bookingId}`;
}

async function resolveStockReviewAlert(ctx: MutationCtx, bookingId: Id<"bookings">, eventKey: string, kind: string) {
  const notification = await ctx.db.query("admin_notifications")
    .withIndex("by_event", q => q.eq("eventKey", eventKey)).first();
  if (notification?.bookingId === bookingId && notification.kind === kind && !notification.read)
    await ctx.db.patch(notification._id, { read: true });
}

export async function resolveCheckoutStockReviewAlert(ctx: MutationCtx, bookingId: Id<"bookings">) {
  await resolveStockReviewAlert(ctx, bookingId, checkoutStockReviewEventKey(bookingId), "checkout_failure");
}

export async function resolveVerificationStockReviewAlert(ctx: MutationCtx, bookingId: Id<"bookings">) {
  await resolveStockReviewAlert(ctx, bookingId, verificationStockReviewEventKey(bookingId), "verification_failure");
}

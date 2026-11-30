import { retentionRentalClosedAt, retentionCaseClosedAt } from "../verificationRetentionReview";

const RETENTION = 90 * 24 * 60 * 60_000;

export async function checkoutPhotoRetentionDeadline(ctx: any, photo: any, booking: any, now = Date.now()): Promise<number | undefined> {
  const terminalAt = booking?.checkoutExpiredAt ?? (booking?.stripeCheckoutSessionId == null ? booking?.checkoutCreationRejectedAt : undefined);
  const terminalUnpaid = booking?.status === "cancelled" && typeof terminalAt === "number" && Number.isSafeInteger(terminalAt) && terminalAt > 0 && terminalAt <= now && booking.checkoutPaidAt == null && booking.checkoutPaymentStatus == null && booking.stripePaymentIntentId == null;
  const closed = terminalUnpaid ? terminalAt : booking ? await retentionRentalClosedAt(ctx, booking) : undefined;
  const cases = booking ? await ctx.db.query("rental_damage_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(101) : [];
  const disputes = booking ? await ctx.db.query("stripe_dispute_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(101) : [];
  if (!booking || booking.guestEmail?.trim().toLowerCase() !== photo.email || (!terminalUnpaid && !["paid", "no_payment_required"].includes(booking.checkoutPaymentStatus ?? "")) || !closed || cases.length > 100 || disputes.length > 100) return undefined;
  let latest = closed;
  for (const rentalCase of cases) {
    const caseClosed = await retentionCaseClosedAt(ctx, rentalCase, booking.accountId);
    if (!caseClosed) return undefined;
    latest = Math.max(latest, caseClosed);
  }
  for (const dispute of disputes) {
    if (!["won", "lost", "charge_refunded", "prevented", "warning_closed"].includes(dispute.status ?? "") || !Number.isSafeInteger(dispute.updatedAt) || dispute.updatedAt <= 0 || dispute.updatedAt > now) return undefined;
    latest = Math.max(latest, dispute.updatedAt);
  }
  return latest + RETENTION;
}

export function hasCheckoutPaymentEvidence(booking: any): boolean {
  const status = String(booking.checkoutPaymentStatus ?? "").toLowerCase();
  return !!(booking.checkoutPaidAt || booking.paidConfirmedAt || booking.rentalPaidPence > 0 ||
    booking.paymentSources?.length || ["paid", "no_payment_required", "processing", "succeeded", "requires_capture", "authorized"].includes(status));
}

export async function unpaidCheckoutCancellationAvailable(ctx: any, booking: any): Promise<boolean> {
  if (booking.status !== "pending_payment" || booking.cancelledAt || booking.cancellationDecision ||
      booking.stripePaymentIntentId || hasCheckoutPaymentEvidence(booking)) return false;
  const rows = await ctx.db.query("reservations")
    .withIndex("by_booking", (query: any) => query.eq("bookingId", booking._id)).take(501);
  return rows.length <= 500 && rows.every((row: any) =>
    row.source === "site" && row.status !== "confirmed" && row.status !== "active");
}

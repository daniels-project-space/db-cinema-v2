import type { Doc } from "../_generated/dataModel";

export function confirmedPriceAdjustmentCharge(
  booking: Doc<"bookings"> | null,
  adjustment: Doc<"rental_price_adjustments">,
) {
  const amountPence = Math.round(adjustment.delta * 100);
  const { acceptedAt, paidAt } = adjustment;
  if (!booking || booking._id !== adjustment.bookingId || adjustment.status !== "applied" ||
      (booking.accountId !== undefined && booking.accountId !== adjustment.accountId) ||
      typeof acceptedAt !== "number" || !Number.isSafeInteger(acceptedAt) || acceptedAt <= 0 ||
      !adjustment.acceptanceText?.trim() || adjustment.refundReceipt ||
      !/^cs_[A-Za-z0-9_]+$/.test(adjustment.sessionId ?? "") || !/^pi_[A-Za-z0-9_]+$/.test(adjustment.paymentIntentId ?? "") ||
      typeof paidAt !== "number" || !Number.isSafeInteger(paidAt) || paidAt < acceptedAt || paidAt > Date.now() ||
      !Number.isSafeInteger(amountPence) || amountPence <= 0 || amountPence / 100 !== adjustment.delta) return null;
  const charges = booking.priceAdjustmentCharges?.filter(charge => charge.id === adjustment._id) ?? [];
  return charges.length === 1 && Math.round(charges[0].lineTotal * 100) === amountPence ? charges[0] : null;
}

export function hasCompletePriceAdjustmentLedger(
  booking: Doc<"bookings">,
  adjustments: Doc<"rental_price_adjustments">[],
) {
  const applied = adjustments.filter(adjustment => adjustment.status === "applied");
  return applied.length === (booking.priceAdjustmentCharges?.length ?? 0) &&
    applied.every(adjustment => !!confirmedPriceAdjustmentCharge(booking, adjustment));
}

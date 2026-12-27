import type { Doc } from "../_generated/dataModel";

export function matchesCheckoutSuccess(
  booking: Doc<"bookings"> | null,
  evidence: {paymentIntentId: string; amountPence: number; succeededAt: number},
): booking is Doc<"bookings"> {
  return !!booking && Number.isSafeInteger(evidence.amountPence) && evidence.amountPence > 0 &&
    (booking.currency ?? "GBP").toLowerCase() === "gbp" &&
    booking.checkoutExpectedAmountPence === evidence.amountPence &&
    (!booking.stripePaymentIntentId || booking.stripePaymentIntentId === evidence.paymentIntentId) &&
    (booking.checkoutPaymentStatus === undefined || booking.checkoutPaymentStatus === "paid") &&
    (booking.checkoutPaymentAmountPence === undefined || booking.checkoutPaymentAmountPence === evidence.amountPence) &&
    Number.isSafeInteger(evidence.succeededAt) && evidence.succeededAt % 1000 === 0 &&
    evidence.succeededAt >= Math.floor(booking._creationTime / 1000) * 1000 && evidence.succeededAt <= Date.now() + 60_000;
}

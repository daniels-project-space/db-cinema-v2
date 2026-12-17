import { rentalWindow, bookingStockLines } from "../../shared/rentalWindow";
import { legacyStockWindow } from "./stockWindows";
import { reservationPaymentUnresolved } from "./reservationPayment";
import { attributableLegacyLine } from "./legacyReservationAttribution";

export class ReservationEvidenceError extends Error {
  constructor(message = "Inventory reservation needs reconciliation before availability can be checked.") {
    super(message);
  }
}

/** Availability follows booked dates; custody/settlement remain separate state. */
export async function reservationOccupancy(ctx: any, row: any, now = Date.now()) {
  if (!["confirmed", "active", "hold"].includes(row.status)) return null;
  let booking: any = null;
  let paidVerificationHold = false;
  const amendment = row.extensionRequestId !== undefined || row.externalRef !== undefined;
  if (row.status !== "hold" && row.source === "site" && row.bookingId && !amendment) {
    booking = await ctx.db.get(row.bookingId);
    // A completed direct return is authoritative for the base allocation.
    // A return timestamp alone may belong to a financial settlement in progress.
    if (booking?.status === "returned" && Number.isSafeInteger(booking.returnedAt) &&
        booking.returnedAt > 0 && booking.returnedAt <= now) return null;
    // Older cancellations may have left a confirmed base reservation behind.
    // A recorded cancellation before its start proves this reservation ended.
    if (row.status === "confirmed" && booking?.status === "cancelled" && Number.isSafeInteger(booking.cancelledAt) &&
        booking.cancelledAt > 0 && booking.cancelledAt <= now &&
        Number.isSafeInteger(row.start) && booking.cancelledAt < row.start) return null;
  }
  if (row.status === "hold" && row.bookingId) {
    booking = await ctx.db.get(row.bookingId);
    const checkoutPaid = booking?.checkoutPaidAt != null;
    const pending = ["pending_payment", "pending_verification"].includes(booking?.status);
    const baseRental = !amendment;
    if (pending && booking?.checkoutLocalStockStatus === "capacity_conflict" && baseRental) return null;
    paidVerificationHold = !!(pending && checkoutPaid && baseRental);
    // Unpaid baskets and unverified checkout holds remain advisory. A payment
    // receipt turns this allocation into a durable stock hold; a Didit result
    // alone (including rejection) cannot release it before explicit resolution.
    if (pending && !checkoutPaid && baseRental) {
      const addition = booking?.activeAdditionId ? await ctx.db.get(booking.activeAdditionId) : null;
      const receipt = addition?.creditReviewReceipt ?? addition?.draftPaymentReceipt;
      const boundReview = !!(addition?.draftReplacement && addition.bookingId === booking?._id &&
        addition.sessionId === booking.stripeCheckoutSessionId && receipt?.sessionId === addition.sessionId &&
        !["applied", "applied_draft", "refunded", "expired"].includes(addition.status) &&
        (receipt.paymentStatus === "paid" && receipt.paymentIntentId && receipt.paymentIntentId === addition.paymentIntentId && receipt.amountTotalPence === addition.cardPaidPence && receipt.amountTotalPence > 0 ||
         receipt.paymentStatus === "no_payment_required" && !receipt.paymentIntentId && receipt.amountTotalPence === 0 && addition.membershipCheckoutId));
      if (!boundReview) return null;
      paidVerificationHold = true;
    }
    if (booking?.status === "cancelled" && baseRental) return null;
  }
  // An attested amendment closure ends occupancy as soon as it is recorded.
  if (row.status === "hold" && (amendment || (row.holdExpiresAt ?? Infinity) <= now)) {
    if (!paidVerificationHold && !await reservationPaymentUnresolved(ctx, row)) return null;
  }
  if (!Number.isSafeInteger(row.qty) || row.qty < 1 || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end < row.start || row.endExclusive && row.end === row.start)
    throw new ReservationEvidenceError();
  // A missed return-status update must not extend the rental's forecast
  // indefinitely. This neither marks the rental returned nor settles money.
  if (row.endExclusive && (row.source !== "hygglo" || row.stockWindowVersion === 2)) return {start:row.start,end:row.end+(row.turnaroundBufferMinutes===60?0:3600000),qty:row.qty,endExclusive:true};
  if (row.source === "hygglo") return legacyStockWindow(row);
  booking ??= row.bookingId ? await ctx.db.get(row.bookingId) : null;
  const lines=booking?.lineItems?bookingStockLines(booking).filter((li:any)=>li.listingId===row.listingId&&li.start===row.start&&li.end===row.end):[];
  const attributable = lines.length > 1 ? await attributableLegacyLine(ctx, booking, row, lines) : null;
  const windows=attributable?[rentalWindow(attributable)]:lines.length?lines.map((line:any)=>rentalWindow(line)): [rentalWindow({start:row.start,end:row.end})];
  return {start:Math.min(...windows.map((window:any)=>window.start)),end:Math.max(...windows.map((window:any)=>window.end))+3600000,qty:row.qty,endExclusive:true};
}

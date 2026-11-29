import { rentalWindow, bookingStockLines } from "../../shared/rentalWindow";
import { legacyStockWindow } from "./stockWindows";
import { reservationPaymentUnresolved } from "./reservationPayment";
import { attributableLegacyLine } from "./legacyReservationAttribution";
/** Availability follows booked dates; custody/settlement remain separate state. */
export async function reservationOccupancy(ctx: any, row: any, now = Date.now()) {
  if (!["confirmed", "active", "hold"].includes(row.status)) return null;
  let booking: any = null;
  let paidVerificationHold = false;
  if (row.status === "hold" && row.bookingId) {
    booking = await ctx.db.get(row.bookingId);
    const checkoutPaid = booking?.checkoutPaidAt != null;
    const pending = ["pending_payment", "pending_verification"].includes(booking?.status);
    const baseRental = !row.extensionRequestId && row.externalRef === undefined;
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
    if (booking?.status === "cancelled" &&
        (!(row.extensionRequestId || row.externalRef !== undefined) || !await reservationPaymentUnresolved(ctx, row))) return null;
  }
  if (row.status === "hold" && (row.holdExpiresAt ?? Infinity) <= now) {
    if (!paidVerificationHold && !await reservationPaymentUnresolved(ctx, row)) return null;
  }
  if (!Number.isSafeInteger(row.qty) || row.qty < 1 || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end < row.start || row.endExclusive && row.end === row.start)
    throw Error("Inventory reservation needs reconciliation before availability can be checked.");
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

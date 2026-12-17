import type { Doc } from "../_generated/dataModel";
import { hasBookingDiditApproval, hasBookingManualApproval } from "../../shared/renterRentalActionGate";

export function invoicePaymentEligible(booking: Doc<"bookings">, confirmed: boolean) {
  const verificationApproved = booking.verificationProvider !== "didit" || hasBookingDiditApproval(booking) || hasBookingManualApproval(booking);
  if (!verificationApproved || (!confirmed && booking.status !== "cancelled")) return false;
  return Number.isSafeInteger(booking.paidConfirmedAt) && booking.paidConfirmedAt! > 0 ||
    confirmed && typeof booking.stripePaymentIntentId === "string" && booking.stripePaymentIntentId.length > 0;
}

export async function renterInvoicePaymentEligible(ctx: any, booking: Doc<"bookings">) {
  const confirmed = ["confirmed", "active", "returned"].includes(booking.status);
  if (booking.checkoutSubstitutionStockPending || !invoicePaymentEligible(booking, confirmed)) return false;
  if (confirmed) return true;
  const operatorEvidence = booking.cancellationDecision?.operatorOfferId
    ? await ctx.db.get(booking.cancellationDecision.operatorOfferId) : null;
  return booking.status === "cancelled" && !!(booking.paidConfirmedAt || booking.creditIssuedId ||
    operatorEvidence?.bookingId === booking._id && operatorEvidence.accountId === booking.accountId);
}

export async function originalRentalInvoiceAvailable(ctx: any, booking: Doc<"bookings">, admin: boolean) {
  const paymentEligible = admin
    ? invoicePaymentEligible(booking, ["confirmed", "active", "returned"].includes(booking.status))
    : await renterInvoicePaymentEligible(ctx, booking);
  return paymentEligible && await legacyInvoiceCanUseCurrentBooking(ctx, booking);
}

export async function legacyInvoiceCanUseCurrentBooking(ctx: any, booking: any) {
  if (booking.invoiceSnapshot) return true;
  if (booking.deliveryQuoteId || booking.extensionCharges?.length || booking.priceAdjustmentCharges?.length || booking.removedItems?.length) return false;
  const tables = ["rental_additions", "rental_item_swaps", "rental_delivery_quotes", "booking_change_requests"];
  for (const table of tables) {
    const rows = await ctx.db.query(table).withIndex("by_booking", (index: any) => index.eq("bookingId", booking._id)).take(101);
    if (rows.length > 100) return false;
    if (rows.some((row: any) => table === "rental_additions" ? ["applied", "applied_draft"].includes(row.status) : table === "rental_item_swaps" ? row.status === "applied" || !!row.stockAppliedAt : table === "rental_delivery_quotes" ? row.status === "paid" : ["approved", "applied"].includes(row.status))) return false;
  }
  return true;
}

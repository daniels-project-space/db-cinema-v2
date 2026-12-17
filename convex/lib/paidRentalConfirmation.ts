import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { queueOwnerNotification } from "./adminPush";
import { accountForRental } from "./rentalAccount";
import { queueRentalEmail } from "./rentalEmailQueue";
import { bookingRentalCollectedPence, rentalRefundAccounting } from "./rentalRevenue";

export async function queuePaidRentalConfirmation(ctx: MutationCtx, bookingId: Id<"bookings">, provenance: "didit" | "manual" | null) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.checkoutSubstitutionStockPending) return;
  const account = await accountForRental(ctx, booking);
  if (account && booking.stripePaymentIntentId && booking.currency === "GBP" && booking.checkoutPaymentStatus !== "no_payment_required") {
    const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
    const grossPence = bookingRentalCollectedPence(booking);
    const accounting = refunds.length <= 100 ? rentalRefundAccounting(refunds) : { complete: false, refundedPence: 0 };
    const income = grossPence !== null && accounting.complete && accounting.refundedPence <= grossPence
      ? { gross: grossPence / 100, net: (grossPence - accounting.refundedPence) / 100, currency: "GBP" as const }
      : undefined;
    await queueOwnerNotification(ctx, { eventKey: `paid:${bookingId}`, kind: "booking_paid", accountId: account._id, bookingId,
      title: "Booking payment received", body: "Payment was recorded. Open the rental for current booking and handover details.", ...(income ? { income } : {}) });
  }
  if (provenance === "manual" || booking.idVerifyStatus === "verified")
    await queueRentalEmail(ctx, bookingId, "verification", { verificationStatus: provenance === "manual" ? "manual_approved" : "verified" });
  await ctx.scheduler.runAfter(0, internal.chat.postBookingMessages, { bookingId });
}

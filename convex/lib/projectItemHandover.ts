import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { handoverReceiptTotals } from "../../shared/handoverReceipts";

export async function projectItemHandover(ctx: QueryCtx, booking: Doc<"bookings">, includeReturned = false) {
  const hasCustodyHistory = booking.status === "active" || (includeReturned && booking.status === "returned");
  if (!hasCustodyHistory || !booking.pickedUpAt || !booking.lineItems.length || booking.lineItems.length > 100)
    return undefined;
  const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(501);
  if (!receipts.length || receipts.length > 500) return undefined;
  try {
    const totals = handoverReceiptTotals(booking.lineItems, receipts, booking);
    return booking.lineItems.map(line => ({ lineInstanceId: line.lineInstanceId!, handedOver: totals[line.lineInstanceId!] ?? 0 }));
  } catch {
    return undefined;
  }
}

/** Freeze the exact custody only when it narrows a new return's booked kit. */
export async function projectPartialReturnCustody(ctx: QueryCtx, booking: Doc<"bookings">) {
  if (booking.returnDecision) return booking.returnDecision.lateClaimCustody;
  const custody = await projectItemHandover(ctx, booking, true);
  return custody?.some((item, index) => item.handedOver !== booking.lineItems[index].qty) ? custody : undefined;
}

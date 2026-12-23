import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { listingRentalImages } from "./catalogImages";
import { rentalItemDateFingerprint } from "./rentalEmailQueue";
import { bookingStockLines } from "../../shared/rentalWindow";
import { returnHandoverDescription } from "../../shared/rentalHandover";

export function renterDateMessageMeta(meta: any) {
  if (!meta || meta.kind !== "rental_dates_updated") return meta;
  const { dateFingerprint: _dateFingerprint, ...publicMeta } = meta;
  return publicMeta;
}

export async function rentalDateMessageIsCurrent(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings"> | null, message: Doc<"messages">) {
  if (message.sender !== "system" || message.meta?.kind !== "rental_dates_updated") return false;
  if (!booking || message.bookingId !== booking._id || !["pending_verification", "confirmed", "active"].includes(booking.status) ||
      booking.cancellationDecision || booking.returnDecision || booking.returnedAt || booking.activeDateStockTransferId ||
      !booking.lineItems.length || message.meta.dateFingerprint !== rentalItemDateFingerprint(booking)) return false;
  const [latest] = await ctx.db.query("messages").withIndex("by_booking_sender_kind_at", q =>
    q.eq("bookingId", booking._id).eq("sender", "system").eq("meta.kind", "rental_dates_updated")).order("desc").take(1);
  return latest?._id === message._id;
}

export async function currentRentalDateMessage(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings"> | null, message: Doc<"messages">, _handoverReady = false) {
  if (message.sender !== "system" || message.meta?.kind !== "rental_dates_updated") return null;
  if (!booking || !await rentalDateMessageIsCurrent(ctx, booking, message)) return { current: false as const };
  const items = await Promise.all(bookingStockLines(booking).slice(0, 6).map(async line => {
    const listing = await ctx.db.get(line.listingId);
    return { title: listing?.title ?? line.title ?? "Rental item", qty: line.qty, start: line.start, end: line.end,
      pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null,
      imageSources: listingRentalImages(listing).slice(0, 3) };
  }));
  return { current: true as const, pending: booking.status === "pending_verification", count: booking.lineItems.length, items,
    delivery: booking.fulfilment === "delivery", courierCollection: returnHandoverDescription(booking.fulfilment, booking.deliveryLegs) === "courier collection" };
}

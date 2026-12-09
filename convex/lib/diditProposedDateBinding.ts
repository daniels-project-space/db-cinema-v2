import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { bookingStockLines, rentalWindow } from "../../shared/rentalWindow";
import { rentalControlsSnapshot } from "./rentalControlsSnapshot";

/** Evidence for one whole-rental shift. This does not allocate stock or grant approval. */
export async function diditProposedDateBinding(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, start?: number) {
  if (start === undefined || !Number.isSafeInteger(start) || !booking.lineItems.length || booking.lineItems.length > 100)
    return null;
  const source = booking.verificationReusedFrom ? await ctx.db.get(booking.verificationReusedFrom) : booking;
  if (!source?.diditSessionId || source.idVerificationSource !== "didit" || source.idVerifiedAt !== booking.idVerifiedAt ||
      source.accountId !== booking.accountId || (booking.verificationReusedSourceSessionId &&
      booking.verificationReusedSourceSessionId !== source.diditSessionId)) return null;
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", query => query.eq("bookingId", booking._id)).take(101);
  if (refunds.length > 100) return null;

  const shift = start - Math.min(...booking.lineItems.map(line => line.start));
  let target;
  try {
    target = bookingStockLines(booking).map(line => {
      const start = line.start + shift, end = line.end + shift;
      const window = rentalWindow({ ...line, start, end });
      return [line.lineInstanceId ?? null, line.listingId, line.qty, start, end, window.start, window.end];
    });
  } catch {
    return null;
  }
  const evidence = JSON.stringify([
    rentalControlsSnapshot(booking, refunds),
    booking.currency ?? null,
    booking.checkoutPaymentAmountPence ?? null,
    booking.checkoutPaymentCurrency ?? null,
    booking.checkoutLineFunding ?? null,
    booking.itemPaymentLedger ?? null,
    booking.paidConfirmedAt ?? null,
    booking.verificationEvidenceRevision ?? 0,
    [source._id, source.diditSessionId, source.idVerifiedAt, source.verificationEvidenceRevision ?? 0,
      source.diditEventId ?? null, source.diditEventAt ?? null],
    target,
  ]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(evidence)));
  return `v1:${Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

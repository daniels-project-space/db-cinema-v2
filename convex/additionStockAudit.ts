import { internalMutation, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

/** null means the bounded audit could not establish whether the condition cleared. */
export async function checkMixedAdditionStock(ctx: QueryCtx, booking: Doc<"bookings">, limit = 100) {
  if (!booking.lineItems?.length) return false;
  if (booking.lineItems.length > limit) return null;
  const rows = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(limit + 1);
  if (rows.length > limit) return null;
  const current = rows.filter(row => row.source === "site" && !row.extensionRequestId && !row.externalRef &&
    (row.status === "confirmed" || row.status === "active"));
  const dated = current.filter(row => !row.endExclusive && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) &&
    row.end >= row.start && row.start % 86400000 === 0 && row.end % 86400000 === 0);
  if (!dated.length || !current.some(row => row.endExclusive)) return false;
  const additions = await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(limit + 1);
  if (additions.length > limit) return null;
  if (!additions.some(addition =>
    addition.status === "applied" && !addition.draftReplacement &&
    booking.lineItems.some(line => line.listingId === addition.listingId && line.start === addition.start &&
      line.end === addition.end && line.qty === addition.qty) &&
    dated.some(row => row.listingId === addition.listingId && row.start === addition.start && row.end === addition.end))) return false;
  try { await assertRentalAllocation(ctx, booking, current); }
  catch { return true; }
  return false;
}

export const audit = internalMutation({
  args: { cursor: v.optional(v.string()), status: v.optional(v.union(v.literal("confirmed"), v.literal("active"))) },
  handler: async (ctx, { cursor, status = "confirmed" }) => {
    if (!backgroundJobsEnabled()) return;
    const page = await ctx.db.query("reservations").withIndex("by_source_status", q => q.eq("source", "site").eq("status", status))
      .paginate({ numItems: 50, cursor: cursor ?? null });
    let flagged = 0;
    const checkedBookings = new Set<string>();
    for (const reservation of page.page) {
      if (!reservation.bookingId) continue;
      if (reservation.listingId && !reservation.endExclusive && !reservation.externalRef && !reservation.extensionRequestId &&
          !checkedBookings.has(reservation.bookingId)) {
        checkedBookings.add(reservation.bookingId);
        const booking = await ctx.db.get(reservation.bookingId);
        if (booking && ["confirmed", "active"].includes(booking.status) && await checkMixedAdditionStock(ctx, booking)) {
          await queueOwnerNotification(ctx, {
            eventKey: `addition-stock-window:${booking._id}`, kind: "checkout_failure", bookingId: booking._id,
            title: "Check stock for an earlier equipment addition",
            body: "This rental has a mix of date-only and timed stock records. Compare the added equipment and booked handover times with Rental Manager before changing the rental.",
          });
          flagged++;
        }
      }
      if (!reservation.externalRef?.startsWith("addition:")) continue;
      const id = ctx.db.normalizeId("rental_additions", reservation.externalRef.slice("addition:".length));
      const addition = id ? await ctx.db.get(id) : null;
      if (!addition || addition.status !== "applied" || addition.bookingId !== reservation.bookingId) continue;
      const booking = await ctx.db.get(reservation.bookingId);
      if (!booking || !["confirmed", "active"].includes(booking.status)) continue;
      await queueOwnerNotification(ctx, {
        eventKey: `addition-stock-marker:${addition._id}`,
        kind: "checkout_failure",
        bookingId: booking._id,
        title: "Rental stock needs checking",
        body: "An earlier equipment addition has a stock reference that may prevent changes to this rental. Open the rental and check its stock history; no stock was changed.",
      });
      flagged++;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, (internal as any).additionStockAudit.audit, { status, cursor: page.continueCursor });
    else if (status === "confirmed") await ctx.scheduler.runAfter(0, (internal as any).additionStockAudit.audit, { status: "active" });
    return { checked: page.page.length, flagged };
  },
});

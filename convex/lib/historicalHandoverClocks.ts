import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

// These limits make history projection predictable even for a long-lived rental.
// The result is partial evidence, not proof that no other historical time exists.
// Audit documents can be large. Two documents bound the added row count while
// covering recent changes; this does not prove a particular byte-size bound.
const MAX_AUDITS = 2;
const MAX_CLOCKS = 128;
const HANDOVER = /\b(?:pick[ -]?up|collect(?:ion)?|return|drop[ -]?off|deliver(?:y)?|handover)\b/i;
const NUMERIC_CLOCK = /\b(?:(?:[01]?\d|2[0-3]):[0-5]\d|(?:1[0-2]|0?[1-9])\s*(?:am|pm))\b/i;

/** A conservative directory preview, which cannot afford per-rental audit reads. */
export function hasBotHandoverClock(message: { sender?: unknown; text?: unknown } | null | undefined): boolean {
  return message?.sender === "bot" && typeof message.text === "string" && HANDOVER.test(message.text) && NUMERIC_CLOCK.test(message.text);
}

/**
 * Read only clocks recorded in recent, indexed schedule audits. Callers must
 * first establish that this booking belongs to the renter. Never return the
 * audit rows themselves to the client or use an absent match as clearance.
 */
export async function historicalHandoverClocks(
  ctx: Pick<QueryCtx, "db">,
  bookingId: Id<"bookings"> | null | undefined,
  messages: readonly { sender?: unknown; text?: unknown }[],
): Promise<string[]> {
  if (!bookingId || !messages.some(hasBotHandoverClock)) return [];
  const audits = await ctx.db.query("rental_schedule_audits")
    .withIndex("by_booking_created", q => q.eq("bookingId", bookingId))
    .order("desc").take(MAX_AUDITS);
  const clocks = new Set<string>();
  for (const audit of audits) {
    for (const line of [...audit.previous, ...audit.next]) {
      for (const value of [line.pickupTime, line.returnTime]) {
        if (typeof value !== "string") continue;
        const clock = value.trim();
        if (!/^(?:[01]?\d|2[0-3]):[0-5]\d$|^(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*(?:am|pm)$/i.test(clock)) continue;
        clocks.add(clock);
        if (clocks.size >= MAX_CLOCKS) return [...clocks];
      }
    }
  }
  return [...clocks];
}

"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@cvx/_generated/api";
import { useCart } from "@/components/cart/CartProvider";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useHolidayHours } from "@/lib/useHolidayHours";
import { londonDateIso } from "@/lib/dates";
import { displayListingTitle } from "../../../shared/verifiedRentalCopy";
import { addDaysToDayKey, buildRebookLines, lastRebookableBooking, rebookSpanDays, rebookSummary, rebookWindow, type RebookBooking, type RebookCard } from "../../../shared/rebookLastKit";

/** Next open London day, or the basket's own start so new lines share its dates. */
function rebookStart(basketStart: string | undefined, closedDates: readonly string[]) {
  if (basketStart) return basketStart;
  let start = addDaysToDayKey(londonDateIso(), 1);
  for (let i = 0; i < 14 && closedDates.includes(start); i++) start = addDaysToDayKey(start, 1);
  return start;
}

/** Subtle 1-tap banner: put the renter's last confirmed kit back in the basket. */
export function RebookLastKit({ bookings }: { bookings: readonly RebookBooking[] | undefined }) {
  const cart = useCart();
  const router = useRouter();
  const { closedDates } = useHolidayHours();
  const last = useMemo(() => lastRebookableBooking(bookings), [bookings]);
  const ids = useMemo(() => [...new Set((last?.lineItems ?? []).flatMap(line => line.listingId ? [line.listingId] : []))], [last]);
  const { data: cards, failed } = useOptionalConvexQuery(api.catalog.listingsByIds, ids.length ? { ids } : "skip");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const pending = useRef(false);
  if (!last || !ids.length) return null;
  const names = (last.lineItems ?? []).map(line => displayListingTitle(line.title)).filter(Boolean);

  async function rebook() {
    if (pending.current || !last || !cards) return;
    pending.current = true; setBusy(true); setNote(null);
    try {
      const first = cart.items[0];
      const window = first ? { start: first.start, end: first.end, days: first.days } : rebookWindow(rebookStart(undefined, closedDates), rebookSpanDays(last));
      const result = buildRebookLines(last, cards as unknown as RebookCard[], window, new Set(cart.items.map(item => item.listingId)));
      if (result.lines.length && !await cart.addManyAsync(result.lines)) throw new Error("Couldn’t add your last kit. Check your basket and try again.");
      setNote(rebookSummary(result));
      if (result.lines.length) router.push("/cart");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Couldn’t add your last kit. Try again.");
    } finally {
      pending.current = false; setBusy(false);
    }
  }

  return (
    <section data-testid="rebook-last-kit" aria-label="Re-book your last kit" className="mt-4 flex flex-col gap-3 rounded-2xl border border-accent-300/15 bg-gradient-to-r from-accent-300/[0.06] to-white/[0.02] p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="hud-label text-accent-300">Shooting again?</p>
        <p className="mt-1 truncate text-sm text-white/80" title={names.join(", ")}>
          {names.slice(0, 3).join(" · ")}{names.length > 3 ? ` +${names.length - 3} more` : ""}
        </p>
        {note && <p role="status" className="mt-1.5 text-xs text-white/60">{note}</p>}
        {failed && <p role="status" className="mt-1.5 text-xs text-white/60">Couldn’t check today’s catalogue. Try again shortly.</p>}
      </div>
      <button type="button" onClick={rebook} disabled={busy || !cards}
        className="btn-primary inline-flex min-h-11 shrink-0 items-center justify-center gap-2 px-5 text-sm disabled:opacity-60">
        {busy ? "Adding…" : "Re-book last kit"}
      </button>
    </section>
  );
}

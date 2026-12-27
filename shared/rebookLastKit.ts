/** 1-tap "Re-book last kit": the renter's latest confirmed, live or returned
 * rental, re-priced on today's catalogue for a fresh window of the same length.
 * Retired, hidden or display-only listings are skipped with a short reason. */
import { quote, type Pricing } from "./rentalPricing";
import { rentalPricingDays } from "./rentalDuration";
import { DAY_MS } from "./londonTime";

export const REBOOKABLE_STATUSES: readonly string[] = ["confirmed", "active", "returned"];

type RebookLine = { listingId?: string | null; title: string; start: number; end: number };
export type RebookBooking = { _id: string; status: string; at?: number | null; lineItems?: readonly RebookLine[] | null };
export type RebookCard = {
  _id: string; slug: string; title: string; heroImage: string | null; imageSources?: string[];
  pricing: Pricing; depositAmount: number; minimumRentalDays?: number | null;
  marketingOnly?: boolean | null; bookable?: boolean | null; displayOnly?: boolean | null;
};
export type RebookCartLine = {
  listingId: string; slug: string; title: string; heroImage: string | null; imageSources?: string[];
  minimumRentalDays: number; marketingOnly: false;
  start: string; end: string; days: number; perDay: number; total: number; deposit: number;
};
export type RebookWindow = { start: string; end: string; days: number };
export type RebookSkip = { title: string; reason: string };

const hasListing = (line: RebookLine) => typeof line.listingId === "string" && !!line.listingId;

/** Most recent rental worth repeating, or null. */
export function lastRebookableBooking<B extends RebookBooking>(bookings: readonly B[] | null | undefined): B | null {
  let best: B | null = null;
  for (const booking of bookings ?? []) {
    if (!REBOOKABLE_STATUSES.includes(booking.status) || !(booking.lineItems ?? []).some(hasListing)) continue;
    if (!best || (booking.at ?? 0) > (best.at ?? 0)) best = booking;
  }
  return best;
}

/** Inclusive London days the original rental covered (date-only, DST-safe labels). */
export function rebookSpanDays(booking: RebookBooking): number {
  const lines = (booking.lineItems ?? []).filter(line => Number.isFinite(line.start) && Number.isFinite(line.end));
  if (!lines.length) return 1;
  try {
    return rentalPricingDays(Math.min(...lines.map(l => l.start)), Math.max(...lines.map(l => l.end)));
  } catch {
    return 1;
  }
}

export const addDaysToDayKey = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);

export function rebookWindow(start: string, days: number): RebookWindow {
  const span = Math.max(1, Math.floor(days || 1));
  return { start, end: addDaysToDayKey(start, span - 1), days: span };
}

export function buildRebookLines(
  booking: RebookBooking,
  cards: readonly RebookCard[],
  window: RebookWindow,
  inBasket: ReadonlySet<string> = new Set(),
): { lines: RebookCartLine[]; skipped: RebookSkip[]; already: string[] } {
  const byId = new Map(cards.map(card => [card._id, card]));
  const seen = new Set<string>();
  const lines: RebookCartLine[] = [], skipped: RebookSkip[] = [], already: string[] = [];
  for (const line of booking.lineItems ?? []) {
    if (!hasListing(line)) { skipped.push({ title: line.title, reason: "no longer listed" }); continue; }
    const id = line.listingId as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const card = byId.get(id);
    if (!card) { skipped.push({ title: line.title, reason: "no longer listed" }); continue; }
    if (card.displayOnly || card.marketingOnly || card.bookable === false) { skipped.push({ title: card.title, reason: "not bookable online right now" }); continue; }
    const minimum = Math.max(1, card.minimumRentalDays ?? 1);
    if (minimum > window.days) { skipped.push({ title: card.title, reason: `needs ${minimum}+ days` }); continue; }
    if (inBasket.has(id)) { already.push(card.title); continue; }
    const total = quote(card.pricing, window.days).total;
    lines.push({
      listingId: card._id, slug: card.slug, title: card.title, heroImage: card.heroImage ?? null, imageSources: card.imageSources,
      minimumRentalDays: minimum, marketingOnly: false,
      start: window.start, end: window.end, days: window.days,
      perDay: Math.round(total / window.days * 100) / 100, total, deposit: card.depositAmount ?? 0,
    });
  }
  return { lines, skipped, already };
}

/** One short line for the button's status, e.g. "Added 3 items. Skipped: Old Lens (no longer listed)." */
export function rebookSummary(result: { lines: unknown[]; skipped: RebookSkip[]; already: string[] }): string {
  const parts: string[] = [];
  if (result.lines.length) parts.push(`Added ${result.lines.length} ${result.lines.length === 1 ? "item" : "items"} to your basket.`);
  if (result.already.length) parts.push(`${result.already.length} already in your basket.`);
  if (result.skipped.length) parts.push(`Skipped: ${result.skipped.map(s => `${s.title} (${s.reason})`).join(", ")}.`);
  return parts.join(" ") || "Nothing from this rental can be booked online right now.";
}

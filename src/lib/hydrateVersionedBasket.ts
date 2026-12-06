import { rentalDayMs } from "@/lib/dates";
import { rentalPricingDays } from "../../shared/rentalDuration";
import { normalizeRentalDateTimestamp } from "../../shared/rentalLineTimes";
import type { CartItem } from "@/components/cart/CartProvider";

type BasketLine = { key: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string; offerType?: string };
type PublicListing = { _id: string; slug: string; title: string; heroImage: string | null; imageSources?: string[]; depositAmount?: number; marketingOnly?: boolean; minimumRentalDays?: number };
type QuotedLine = { listingId: string; start: number; end: number; pickupTime?: string; returnTime?: string; offerType?: string; total: number };

function identity(line: { listingId: string; start: number; end: number; pickupTime?: string; returnTime?: string; offerType?: string }) {
  return JSON.stringify([String(line.listingId), line.start, line.end, line.pickupTime ?? null, line.returnTime ?? null, line.offerType ?? null]);
}

export function hydrateVersionedBasket(lines: BasketLine[], listings: PublicListing[], quote: QuotedLine[]): CartItem[] {
  if (lines.length !== quote.length || new Set(lines.map(line => line.key)).size !== lines.length) throw Error("Your basket needs a fresh price check.");
  const catalogue = new Map(listings.map(listing => [String(listing._id), listing]));
  if (catalogue.size !== listings.length) throw Error("Your basket needs a fresh listing check.");
  const priced = new Map<string, QuotedLine[]>();
  for (const row of quote) {
    if (!Number.isFinite(row.total) || row.total < 0 || !Number.isSafeInteger(Math.round(row.total * 100))) throw Error("Your basket needs a fresh price check.");
    const start = normalizeRentalDateTimestamp(row.start), end = normalizeRentalDateTimestamp(row.end);
    const key = identity({ ...row, start, end });
    priced.set(key, [...(priced.get(key) ?? []), row]);
  }
  const items = lines.map(line => {
    const listing = catalogue.get(line.listingId);
    const start = rentalDayMs(line.start), end = rentalDayMs(line.end);
    const key = identity({ ...line, start, end });
    const candidates = priced.get(key);
    if (!listing || !listing.slug || !listing.title || !start || !end || !candidates?.length || candidates.some(candidate => candidate.total !== candidates[0].total)) throw Error("Your basket needs a fresh listing and price check.");
    const price = candidates.pop()!;
    if (!candidates.length) priced.delete(key);
    const days = rentalPricingDays(start, end, line.pickupTime, line.returnTime);
    const deposit = listing.depositAmount;
    if (typeof deposit !== "number" || !Number.isFinite(deposit) || deposit < 0 || !Number.isSafeInteger(Math.round(deposit * 100))) throw Error("Your basket needs a fresh value check.");
    return { ...line, start: new Date(start).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10), slug: listing.slug, title: listing.title, heroImage: listing.heroImage, imageSources: listing.imageSources, marketingOnly: listing.marketingOnly, minimumRentalDays: listing.minimumRentalDays, days, total: price.total, perDay: Math.round(price.total / days * 100) / 100, deposit };
  });
  if (priced.size) throw Error("Your basket needs a fresh price check.");
  return items;
}

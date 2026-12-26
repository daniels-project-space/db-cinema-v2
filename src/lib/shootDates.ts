import { quote, type Pricing } from "../../shared/rentalPricing";
import { rentalPricingDays } from "../../shared/rentalDuration";
import { validNewRentalDateRange } from "../../shared/newRentalDates";
import { dayMs } from "./dates";

/** One shoot window chosen on /gear and reused by listings. Dates are London calendar days. */
export type ShootDates = { start: string; end: string };
export type ShootDateStock = "checking" | "available" | "unavailable" | "unknown" | "min-days" | "request-only";
export type ShootDateStockResult = { available: number; stockStatus?: string } | Error | null | undefined;
type StockListing = { _id: string; marketingOnly?: boolean | null; bookable?: boolean; displayOnly?: boolean | null; minimumRentalDays?: number };

export const SHOOT_DATES_STORAGE_KEY = "dbc.shootDates.v1";

export const SHOOT_DATE_STOCK_LABEL: Record<ShootDateStock, string> = {
  checking: "Checking dates…",
  available: "Available",
  unavailable: "Booked these dates",
  unknown: "Confirm availability",
  "min-days": "Longer hire needed",
  "request-only": "On request",
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Accept only a complete, future, bookable-length window. Anything else is dropped. */
export function normalizeShootDates(value: unknown, today: string): ShootDates | null {
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as Record<string, unknown>;
  if (typeof start !== "string" || typeof end !== "string" || !ISO_DAY.test(start) || !ISO_DAY.test(end)) return null;
  if (start < today || end < start) return null;
  return validNewRentalDateRange(dayMs(start), dayMs(end)) ? { start, end } : null;
}

export function parseShootDates(raw: string | null, today: string): ShootDates | null {
  if (!raw) return null;
  try {
    return normalizeShootDates(JSON.parse(raw), today);
  } catch {
    return null;
  }
}

/** Same date-only day count the listing booking panel prices with. */
export function shootDatesDays(dates: ShootDates): number {
  return rentalPricingDays(dayMs(dates.start), dayMs(dates.end));
}

/** The listing's own price ladder for the chosen window; no separate formula. */
export function shootDatesQuote(pricing: Pricing | null | undefined, dates: ShootDates, minimumRentalDays = 1) {
  if (!pricing || !Number.isFinite(pricing.daily) || pricing.daily <= 0) return null;
  const days = shootDatesDays(dates);
  const minimum = Math.max(1, minimumRentalDays || 1);
  if (days < minimum) return { days, belowMinimum: true as const, minimumRentalDays: minimum };
  const priced = quote(pricing, days);
  return { days, belowMinimum: false as const, total: priced.total, perDay: priced.perDay };
}

export function needsShootDateStock(listing: StockListing, dates: ShootDates): boolean {
  return !listing.marketingOnly && listing.bookable !== false && !listing.displayOnly
    && shootDatesDays(dates) >= Math.max(1, listing.minimumRentalDays || 1);
}

/** Maps the live forListing stock result to a card state. Never assumes stock. */
export function shootDateStock(listing: StockListing, dates: ShootDates, result: ShootDateStockResult): ShootDateStock {
  if (listing.marketingOnly || listing.bookable === false || listing.displayOnly) return "request-only";
  if (shootDatesDays(dates) < Math.max(1, listing.minimumRentalDays || 1)) return "min-days";
  if (result === undefined) return "checking";
  if (result === null || result instanceof Error || result.stockStatus === "refresh_required") return "unknown";
  return result.available >= 1 ? "available" : "unavailable";
}

/** "Available only" hides gear that cannot be booked for the window; unresolved checks stay visible. */
export function filterAvailableOnly<T extends { _id: string }>(listings: T[], stock: Record<string, ShootDateStock>, enabled: boolean): T[] {
  if (!enabled) return listings;
  return listings.filter((listing) => {
    const state = stock[listing._id];
    return state !== "unavailable" && state !== "min-days" && state !== "request-only";
  });
}

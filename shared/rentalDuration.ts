import { dateLabel, londonRentalInstant, STOCK_DAY } from "./rentalWindow";
import { diffLabelDays } from "./londonTime";

export function billableRentalDays(elapsedMs: number): number {
  if (!Number.isSafeInteger(elapsedMs) || elapsedMs <= 0) throw new Error("Return must be after pickup");
  return Math.ceil(elapsedMs / STOCK_DAY);
}

/** Bill at least one day, then one more for each started 24-hour period. */
export function rentalPricingDays(start: number, end: number, pickupTime?: string | null, returnTime?: string | null): number {
  const first = dateLabel(start);
  const last = dateLabel(end);
  if (last < first) throw new Error("Return must be after pickup");
  const pickup = pickupTime ? londonRentalInstant(first, pickupTime) : null;
  const returned = returnTime ? londonRentalInstant(last, returnTime) : null;
  if (pickup !== null && returned !== null) return billableRentalDays(returned - pickup);
  // Date-only previews and legacy baskets keep their prior inclusive-day price.
  return Math.max(1, diffLabelDays(first, last) + 1);
}

export function isRentalDayCount(days: number): boolean {
  return Number.isSafeInteger(days) && days > 0;
}

export class MinimumRentalDaysError extends Error {
  constructor(title: string, required: number) {
    super(`${title} requires at least ${required} rental days.`);
    this.name = "MinimumRentalDaysError";
  }
}

export function assertMinimumRentalDays(days: number, minimum: number | null | undefined, title: string): void {
  const required = minimum ?? 1;
  if (!isRentalDayCount(required) || !isRentalDayCount(days))
    throw new Error("This item's minimum rental period needs a fresh check.");
  if (days < required) throw new MinimumRentalDaysError(title, required);
}

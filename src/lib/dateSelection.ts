import { dayMs } from "./dates";
import { validNewRentalDateRange } from "../../shared/newRentalDates";

export function withinRentalDateSpan(first: string, last: string): boolean {
  const start = dayMs(first);
  const end = dayMs(last);
  return validNewRentalDateRange(Math.min(start, end), Math.max(start, end));
}

/** First click is a complete one-day hire; the next extends it in either direction. */
export function pickRentalDates(start: string | null, end: string | null, picked: string) {
  if (!start || (end && start !== end) || !withinRentalDateSpan(start, picked)) return { start: picked, end: picked };
  return { start: picked < start ? picked : start, end: picked < start ? start : picked };
}

export function crossesUnavailableDate(start: string | null, end: string | null, picked: string, unavailable: Set<string>) {
  if (!start || (end && start !== end) || !withinRentalDateSpan(start, picked)) return false;
  const first = picked < start ? picked : start;
  const last = picked < start ? start : picked;
  return [...unavailable].some(day => day >= first && day <= last);
}

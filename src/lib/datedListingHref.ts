import { dayMs } from "./dates";

export function datedListingHref(slug: string, start: string | null, end: string | null) {
  const first = start?.slice(0, 10) ?? "";
  const last = end?.slice(0, 10) ?? "";
  const firstDay = dayMs(first);
  const dates = firstDay > 0 && dayMs(last) >= firstDay
    ? new URLSearchParams({ start: first, end: last })
    : null;
  return `/gear/${encodeURIComponent(slug)}${dates ? `?${dates}` : ""}#rental-booking-panel`;
}

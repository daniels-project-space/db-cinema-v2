/** One Europe/London clock for the site, server and Rental Manager sync.
 *
 * Rental dates are UTC-midnight "labels" of a London calendar date; clocks are
 * London civil time. Count days on labels or day keys, never by dividing a
 * wall-clock gap by 24h: UK days are 23h (spring forward) or 25h (fall back). */
export const LONDON_TIME_ZONE = "Europe/London";
export const DAY_MS = 86_400_000;

/** Default pickup/return/delivery windows (holiday overrides live in holidayHours). */
export const DEFAULT_OPENING_HOURS: readonly { opens: string; closes: string }[] = [
  { opens: "09:00", closes: "22:00" },
];
export const DEFAULT_PICKUP_TIME = DEFAULT_OPENING_HOURS[0].opens;
export const DEFAULT_RETURN_TIME = DEFAULT_OPENING_HOURS[DEFAULT_OPENING_HOURS.length - 1].closes;
export const OPENING_HOURS_RANGE = DEFAULT_OPENING_HOURS.map(w => `${w.opens}–${w.closes}`).join(", ");

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Cached London formatter; Intl construction is the expensive part. */
export function londonFormatter(locale: string, options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: LONDON_TIME_ZONE });
    formatters.set(key, formatter);
  }
  return formatter;
}

/** YYYY-MM-DD of the London calendar date containing `at`. */
export function toLondonDayKey(at: number | Date): string {
  const parts = londonFormatter("en-GB", { year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at instanceof Date ? at : new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export const dayKeyToLabel = (key: string): number => Date.parse(`${key}T00:00:00.000Z`);
export const labelToDayKey = (label: number): string => new Date(label).toISOString().slice(0, 10);
/** UTC-midnight label of the London calendar date containing `at`. */
export const londonDayLabel = (at: number | Date): number => dayKeyToLabel(toLondonDayKey(at));

/** Whole days between two labels (exact: UTC has no DST). */
export const diffLabelDays = (fromLabel: number, toLabel: number): number => Math.round((toLabel - fromLabel) / DAY_MS);
/** London calendar days from `from` to `to`; instants or labels. */
export const diffLondonCalendarDays = (from: number | Date, to: number | Date): number =>
  diffLabelDays(londonDayLabel(from), londonDayLabel(to));
/** Inclusive London calendar days (Hygglo convention), at least 1. */
export const countLondonDaysInclusive = (from: number | Date, to: number | Date): number =>
  Math.max(1, diffLondonCalendarDays(from, to) + 1);

/** Every UTC day key from the label containing `from` through `to`, inclusive. */
export function labelDayKeys(from: number, to: number): string[] {
  const out: string[] = [];
  const last = Math.floor(to / DAY_MS) * DAY_MS;
  for (let day = Math.floor(from / DAY_MS) * DAY_MS; day <= last; day += DAY_MS) out.push(labelToDayKey(day));
  return out;
}

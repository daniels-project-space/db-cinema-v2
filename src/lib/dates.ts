/** Shared date helpers — UTC day math on YYYY-MM-DD strings. */

const pad = (n: number) => String(n).padStart(2, "0");

export const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function londonDateIso(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function londonCalendarMonth(at: Date = new Date()): Date {
  const [year, month] = londonDateIso(at).split("-").map(Number);
  return new Date(year, month - 1, 1);
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

/** Parse a YYYY-MM-DD (or full ISO datetime) to ms; 0 if invalid. */
export const dayMs = (d: string) => {
  if (typeof d !== "string" || !isCalendarDate(d.slice(0, 10)) || (d.length > 10 && d[10] !== "T")) return 0;
  const t = Date.parse(/T/.test(d) ? d : d + "T00:00:00Z");
  return Number.isNaN(t) ? 0 : t;
};

/** Parse a rental's calendar date to UTC midnight, ignoring any stored time component. */
export function rentalDayMs(value: string): number {
  if (typeof value !== "string" || !isCalendarDate(value.slice(0, 10)) || (value.length > 10 && value[10] !== "T")) return 0;
  if (value.length > 10 && Number.isNaN(Date.parse(value))) return 0;
  return Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
}

export function addDaysIso(start: string, n: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return iso(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

export function daysInclusive(start: string, end: string): number {
  return Math.max(1, Math.round((dayMs(end) - dayMs(start)) / 86400000) + 1);
}

/**
 * Holiday hours. The built-in Christmas and New Year 2026/27 values are only the
 * fallback: when the /admin Holiday Hours control saves a value in Convex
 * `settings`, that value wins everywhere (banner, notes, closed-day notices,
 * Shoot Kits default dates, Gaffer).
 */
import { addDaysIso, isCalendarDate } from "./dates";

export const HOLIDAY_HOURS_TEXT =
  "Holiday hours: collect by 22 Dec. Closed 23–27 Dec, back from 28 Dec. Closed 1 Jan.";

/** London dates the shop is closed, matching HOLIDAY_HOURS_TEXT. Used to avoid suggesting them as defaults. */
export const HOLIDAY_CLOSED_DATES: readonly string[] = ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"];
/** Hidden from this London wall-clock moment onwards: 00:00 on 2 January 2027. */
export const HOLIDAY_HOURS_HIDDEN_FROM = "2027-01-02T00:00:00";

/** Raw admin-saved values. `undefined`/`null` means "not set" and falls back to the built-in value. */
export type HolidayHoursStored = {
  bannerEnabled?: boolean | null;
  bannerText?: string | null;
  closedDates?: string[] | null;
  autoHideAfter?: string | null;
  checkoutNotice?: string | null;
};

export type HolidayHoursConfig = {
  bannerEnabled: boolean;
  bannerText: string;
  closedDates: string[];
  /** London wall clock `YYYY-MM-DDTHH:mm:ss`; empty string means never auto-hide. */
  autoHideAfter: string;
  checkoutNotice: string;
  visible: boolean;
};

const LONDON = "Europe/London";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** YYYY-MM-DDTHH:mm:ss in Europe/London, for a live Date rather than a build stamp. */
export function londonWallClock(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  let year = Number(read("year"));
  let month = Number(read("month"));
  let day = Number(read("day"));
  let hour = Number(read("hour"));
  if (hour === 24) {
    hour = 0;
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    year = next.getUTCFullYear();
    month = next.getUTCMonth() + 1;
    day = next.getUTCDate();
  }
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${read("minute")}:${read("second")}`;
}

/** Normalise an admin auto-hide value (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm[:ss]`) to a wall clock. */
export function normaliseAutoHide(value: string): string | null {
  const text = value.trim();
  if (text === "") return "";
  if (isCalendarDate(text)) return `${text}T00:00:00`;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match || !isCalendarDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59) return null;
  return `${match[1]}T${match[2]}:${match[3]}:${match[4] ?? "00"}`;
}

export function cleanClosedDates(dates: readonly unknown[]): string[] {
  return [...new Set(dates.filter((d): d is string => typeof d === "string" && isCalendarDate(d)))].sort();
}

/** Resolve the effective holiday config from the saved settings row (or nothing). */
export function resolveHolidayHours(stored: HolidayHoursStored | null | undefined, now: Date = new Date()): HolidayHoursConfig {
  const bannerEnabled = typeof stored?.bannerEnabled === "boolean" ? stored.bannerEnabled : true;
  const bannerText = typeof stored?.bannerText === "string" && stored.bannerText.trim() ? stored.bannerText.trim() : HOLIDAY_HOURS_TEXT;
  const closedDates = Array.isArray(stored?.closedDates) ? cleanClosedDates(stored.closedDates) : [...HOLIDAY_CLOSED_DATES];
  const savedHide = typeof stored?.autoHideAfter === "string" ? normaliseAutoHide(stored.autoHideAfter) : null;
  // Without a saved auto-hide, keep the built-in end date only while the banner was never configured.
  const autoHideAfter = savedHide !== null ? savedHide : typeof stored?.bannerEnabled === "boolean" ? "" : HOLIDAY_HOURS_HIDDEN_FROM;
  const checkoutNotice = typeof stored?.checkoutNotice === "string" ? stored.checkoutNotice.trim() : "";
  const visible = bannerEnabled && (autoHideAfter === "" || londonWallClock(now) < autoHideAfter);
  return { bannerEnabled, bannerText, closedDates, autoHideAfter, checkoutNotice, visible };
}

/** True from deploy through the end of 1 January 2027, Europe/London (built-in fallback only). */
export function isHolidayHoursNoticeVisible(now: Date): boolean {
  return resolveHolidayHours(null, now).visible;
}

/** Closed shop days inside an inclusive rental range. */
export function closedDaysInRange(start: string | null | undefined, end: string | null | undefined, closedDates: readonly string[]): string[] {
  if (!start || !end || !isCalendarDate(start) || !isCalendarDate(end) || end < start || !closedDates.length) return [];
  const closed = new Set(closedDates);
  const hits: string[] = [];
  for (let day = start, i = 0; day <= end && i < 400; day = addDaysIso(day, 1), i++) if (closed.has(day)) hits.push(day);
  return hits;
}

const dayLabel = (isoDate: string) =>
  new Date(isoDate + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Friendly, non-blocking notice. Never used to disable checkout. */
export function closedDayNoticeText(days: readonly string[], override = ""): string {
  if (!days.length) return "";
  const list = days.map(dayLabel);
  const joined = list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  const lead = `We're closed on ${joined}.`;
  return `${lead} ${override || "You can still book these dates, but collection and return won't happen on a closed day. The team will confirm handover times with you."}`;
}

/** Pickup or return that lands on a configured closed day, as a friendly notice ("" when both days are open). */
export function handoverClosedNotice(start: string | null | undefined, end: string | null | undefined, stored: HolidayHoursStored | null | undefined, now: Date = new Date()): string {
  const config = resolveHolidayHours(stored, now);
  const days = [...new Set([start, end].filter((day): day is string => !!day && config.closedDates.includes(day)))].sort();
  return closedDayNoticeText(days, config.checkoutNotice);
}

/** Upcoming closed days for an AI prompt fact, or null when none are configured. */
export function upcomingClosedDatesFact(stored: HolidayHoursStored | null | undefined, today: string, now: Date = new Date()): string | null {
  const days = resolveHolidayHours(stored, now).closedDates.filter((day) => day >= today).slice(0, 31);
  return days.length ? `CLOSED DAYS (live holiday hours): no pickups or returns on ${days.map(dayLabel).join(", ")}. Booking across these dates is allowed, but never offer or confirm a pickup or return on a closed day.` : null;
}

/** Gaffer/voice hours facts: the configured banner text while it is visible, otherwise null. */
export function gafferHolidayHours(stored: HolidayHoursStored | null | undefined, now: Date = new Date()): string | null {
  const config = resolveHolidayHours(stored, now);
  return config.visible ? config.bannerText : null;
}

/** Map a Convex settings document to the stored holiday shape. */
export function holidayStoredFromRow(row: Record<string, unknown> | null | undefined): HolidayHoursStored {
  return {
    bannerEnabled: typeof row?.holidayBannerEnabled === "boolean" ? row.holidayBannerEnabled : null,
    bannerText: typeof row?.holidayBannerText === "string" ? row.holidayBannerText : null,
    closedDates: Array.isArray(row?.holidayClosedDates) ? (row.holidayClosedDates as string[]) : null,
    autoHideAfter: typeof row?.holidayAutoHideAfter === "string" ? row.holidayAutoHideAfter : null,
    checkoutNotice: typeof row?.holidayCheckoutNotice === "string" ? row.holidayCheckoutNotice : null,
  };
}

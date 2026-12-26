/** Christmas and New Year 2026/27 hours. One config for the banner and the notes. */

export const HOLIDAY_HOURS_TEXT =
  "Holiday hours: collect by 22 Dec. Closed 23–27 Dec, back from 28 Dec. Closed 1 Jan.";

/** Hidden from this London wall-clock moment onwards: 00:00 on 2 January 2027. */
/** London dates the shop is closed, matching HOLIDAY_HOURS_TEXT. Used to avoid suggesting them as defaults. */
export const HOLIDAY_CLOSED_DATES: readonly string[] = ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"];
export const HOLIDAY_HOURS_HIDDEN_FROM = "2027-01-02T00:00:00";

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

/** True from deploy through the end of 1 January 2027, Europe/London. */
export function isHolidayHoursNoticeVisible(now: Date): boolean {
  return londonWallClock(now) < HOLIDAY_HOURS_HIDDEN_FROM;
}

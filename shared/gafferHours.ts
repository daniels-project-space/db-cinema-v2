import { HOLIDAY_HOURS_TEXT } from "../src/lib/holidayHours";

/** Versioned witness for deterministic answers that never used hours facts. */
export const NO_HOURS_USED = "no-hours-used-v1";

/** Only display a saved, narrowly formatted range and the known holiday notice. */
export function safeOpeningHours(facts: { hours?: unknown; hoursVerified?: unknown; holidayHours?: unknown; expectedHolidayHours?: unknown }): string {
  const raw = typeof facts.hours === "string" ? facts.hours.trim() : "";
  const match = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\s*(?:[–-]|to)\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?:,\s*(daily|every day))?$/i.exec(raw);
  const clock = (hourText: string, minuteText: string | undefined, period: string | undefined): string | null => {
    let hour = Number(hourText);
    if (period) {
      if (hour < 1 || hour > 12) return null;
      hour = hour % 12 + (period.toLowerCase() === "pm" ? 12 : 0);
    } else if (hour > 23 || minuteText === undefined) return null;
    return `${String(hour).padStart(2, "0")}:${minuteText ?? "00"}`;
  };
  const start = match ? clock(match[1], match[2], match[3]) : null;
  const end = match ? clock(match[4], match[5], match[6]) : null;
  const hours = start && end ? `${start}–${end}${match?.[7] ? ", daily" : ""}` : null;
  // The holiday text must match the configured notice (built-in text when the caller has no configured value).
  const expected = typeof facts.expectedHolidayHours === "string" ? facts.expectedHolidayHours : HOLIDAY_HOURS_TEXT;
  if (facts.hoursVerified !== true || !hours || (facts.holidayHours !== null && facts.holidayHours !== expected)) return "I can’t confirm the opening hours right now. Please ask the team to check the date and time.";
  return `Usual hours: ${hours}.${facts.holidayHours === expected ? ` ${expected}` : ""} Ask the team to confirm a specific date or time.`;
}

const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");

const { isHolidayHoursNoticeVisible, HOLIDAY_HOURS_HIDDEN_FROM } = load("src/lib/holidayHours.ts");

/** UTC instant whose Europe/London wall clock is `wall` (`YYYY-MM-DDTHH:mm:ss`). */
function atLondon(wall) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(wall);
  assert(match, `bad London wall clock: ${wall}`);
  const [, year, month, day, hour, minute, second] = match.map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  let utc = target;
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = Object.fromEntries(format.formatToParts(new Date(utc)).map((part) => [part.type, part.value]));
    const shownHour = parts.hour === "24" ? 0 : Number(parts.hour);
    let shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), shownHour, Number(parts.minute), Number(parts.second));
    if (parts.hour === "24") shown += 86_400_000;
    const next = target - (shown - utc);
    if (next === utc) return new Date(utc);
    utc = next;
  }
  return new Date(utc);
}

assert.equal(HOLIDAY_HOURS_HIDDEN_FROM, "2027-01-02T00:00:00");
assert.equal(isHolidayHoursNoticeVisible(atLondon("2026-12-16T12:00:00")), true, "shown on 16 Dec 2026");
assert.equal(isHolidayHoursNoticeVisible(atLondon("2027-01-01T23:00:00")), true, "shown on 1 Jan 2027 23:00 London");
assert.equal(isHolidayHoursNoticeVisible(atLondon("2027-01-02T00:00:00")), false, "hidden from 2 Jan 2027 00:00 London");
assert.equal(isHolidayHoursNoticeVisible(atLondon("2027-01-02T00:01:00")), false, "hidden on 2 Jan 2027 00:01 London");

console.log("holiday hours date gate ok");

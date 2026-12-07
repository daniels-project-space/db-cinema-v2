const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { dayMs, rentalDayMs } = load("src/lib/dates.ts");
const { validNewRentalDateRange } = load("shared/newRentalDates.ts");
const { normalizeRentalLineTimes } = load("shared/rentalLineTimes.ts");

assert.equal(dayMs("2032-02-29"), Date.UTC(2032, 1, 29));
assert.equal(dayMs("2030-11-06T12:30:00Z"), Date.UTC(2030, 10, 6, 12, 30));
assert.equal(dayMs("2030-11-06T00:30:00+01:00"), Date.UTC(2030, 10, 5, 23, 30), "ISO offsets may cross UTC calendar boundaries");
assert.equal(dayMs("2030-11-06T23:30:00-02:00"), Date.UTC(2030, 10, 7, 1, 30), "ISO offsets may advance the UTC date");
assert.equal(rentalDayMs("2032-02-29"), Date.UTC(2032, 1, 29));
assert.equal(rentalDayMs("2030-11-06T12:30:00Z"), Date.UTC(2030, 10, 6), "rental date labels ignore stored clock times");
assert.equal(rentalDayMs("2030-11-06T00:30:00+01:00"), Date.UTC(2030, 10, 6), "rental date labels preserve their original calendar date across offsets");
assert.equal(rentalDayMs("2030-11-06T23:30:00-02:00"), Date.UTC(2030, 10, 6), "rental date labels do not advance to the next UTC date");
assert.equal(rentalDayMs("2030-11-06T12:30:00Z") % 86_400_000, 0, "quote dates satisfy the server's UTC-midnight contract");
const staleStart = "2030-11-06T12:30:00Z";
const staleEnd = "2030-11-07T10:00:00Z";
assert.equal(validNewRentalDateRange(dayMs(staleStart), dayMs(staleEnd)), false, "the former client serialization reproduces the server date-contract rejection");
assert.equal(validNewRentalDateRange(rentalDayMs(staleStart), rentalDayMs(staleEnd)), true, "normalized quote dates pass the shared server contract");
const noonStart = Date.UTC(2030, 10, 6, 12, 30);
const noonEnd = Date.UTC(2030, 10, 7, 10);
const normalizedLine = normalizeRentalLineTimes([{ start: noonStart, end: noonEnd, pickupTime: "10:00", returnTime: "18:00" }], { pickupTime: "09:00", returnTime: "17:00" })[0];
assert.equal(normalizedLine.start, Date.UTC(2030, 10, 6), "the shared checkout boundary canonicalizes legacy start timestamps");
assert.equal(normalizedLine.end, Date.UTC(2030, 10, 7), "the shared checkout boundary canonicalizes legacy end timestamps");
assert.equal(normalizedLine.pickupTime, "10:00", "explicit pickup time remains independent of date normalization");
assert.equal(normalizedLine.returnTime, "18:00", "explicit return time remains independent of date normalization");
assert.equal(normalizeRentalLineTimes([{ start: noonStart, end: noonEnd }], { pickupTime: "09:00", returnTime: "17:00" })[0].pickupTime, "09:00", "global checkout times still fill missing line times");
const sameDay = Date.UTC(2030, 10, 6);
assert.throws(() => normalizeRentalLineTimes([{ start: sameDay, end: sameDay, pickupTime: "10:00", returnTime: "10:00" }], {}), /return time must be later than collection time/i, "same-day equal times are rejected");
assert.throws(() => normalizeRentalLineTimes([{ start: sameDay, end: sameDay, pickupTime: "10:00", returnTime: "09:00" }], {}), /return time must be later than collection time/i, "same-day earlier returns are rejected");
assert.doesNotThrow(() => normalizeRentalLineTimes([{ start: sameDay, end: sameDay + 86_400_000, pickupTime: "21:00", returnTime: "09:00" }], {}), "multi-day overnight clock times remain valid");
for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 8.64e15 + 1]) {
  const invalid = normalizeRentalLineTimes([{ start: value, end: value }], {})[0];
  assert.equal(validNewRentalDateRange(invalid.start, invalid.end), false, `Invalid normalized date must remain rejected: ${value}`);
}
assert.equal(validNewRentalDateRange(normalizedLine.start, normalizedLine.end), true, "normalized timestamps pass the same authoritative range validator");
for (const value of ["", "not-a-date", "2030-02-29", "2030-02-30T12:00:00Z", "2030-13-01", "2030-1-01"]) {
  assert.equal(dayMs(value), 0, `Invalid calendar date must fail closed: ${value}`);
  assert.equal(rentalDayMs(value), 0, `Invalid rental calendar date must fail closed: ${value}`);
}
assert.equal(dayMs("2030-11-06T12:30:00Z"), Date.UTC(2030, 10, 6, 12, 30), "generic ISO parsing remains timestamp-preserving");
console.log("PASS generic ISO parser and rental calendar-date normalization.");

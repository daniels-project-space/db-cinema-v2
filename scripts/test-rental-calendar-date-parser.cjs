const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { dayMs } = load("src/lib/dates.ts");

assert.equal(dayMs("2032-02-29"), Date.UTC(2032, 1, 29));
assert.equal(dayMs("2030-11-06T12:30:00Z"), Date.UTC(2030, 10, 6, 12, 30));
assert.equal(dayMs("2030-11-06T00:30:00+01:00"), Date.UTC(2030, 10, 5, 23, 30), "ISO offsets may cross UTC calendar boundaries");
assert.equal(dayMs("2030-11-06T23:30:00-02:00"), Date.UTC(2030, 10, 7, 1, 30), "ISO offsets may advance the UTC date");
for (const value of ["", "not-a-date", "2030-02-29", "2030-02-30T12:00:00Z", "2030-13-01", "2030-1-01"]) {
  assert.equal(dayMs(value), 0, `Invalid calendar date must fail closed: ${value}`);
}
console.log("PASS shared calendar parser: valid leap dates and ISO times, invalid dates fail closed.");

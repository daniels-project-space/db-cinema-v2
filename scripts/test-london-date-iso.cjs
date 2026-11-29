const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");
const { londonDateIso, isCalendarDate } = load("src/lib/dates.ts");

const original = Date.prototype.toLocaleDateString;
Date.prototype.toLocaleDateString = () => "27/11/2026";
try {
  for (const [instant, expected] of [
    ["2026-11-27T12:00:00Z", "2026-11-27"],
    ["2026-07-01T23:30:00Z", "2026-07-02"],
    ["2026-01-01T00:30:00Z", "2026-01-01"],
    ["2026-10-25T00:30:00Z", "2026-10-25"],
  ]) {
    const actual = londonDateIso(new Date(instant));
    assert.equal(actual, expected);
    assert.equal(isCalendarDate(actual), true, "date inputs require YYYY-MM-DD regardless of browser locale");
  }
} finally {
  Date.prototype.toLocaleDateString = original;
}

const root = path.resolve(__dirname, "..");
for (const file of ["src/components/rentals/RenterRentalTools.tsx", "src/lib/gaffer.ts"]) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  assert.match(source, /londonDateIso\(\)/, `${file} uses the shared London calendar date`);
  assert.doesNotMatch(source, /toLocaleDateString\("en-CA"/, `${file} does not rely on locale-specific date ordering`);
}
console.log("London calendar dates remain valid for rental controls and Gaffer");

const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { rentalEnquiryWindow } = load("src/lib/rentalEnquiryWindow.ts");

const initial = { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." };
const today = "2026-11-01";
for (const correction of ["Actually, change pickup and return to 4 November 2026, 10am to 6pm.", "Make collection and return on 4 November 2026."]) {
  const result = rentalEnquiryWindow([initial, { role: "user", content: correction }], today);
  assert.equal(result.start, "2026-11-04");
  assert.equal(result.end, "2026-11-04");
  assert.equal(result.ambiguous, false);
}
assert.equal(rentalEnquiryWindow([initial, { role: "user", content: "Not pickup and return on 4 November 2026." }], today).ambiguous, true);
assert.equal(rentalEnquiryWindow([initial, { role: "user", content: "Actually 4 November 2026." }], today).ambiguous, true);
const changedTimes = rentalEnquiryWindow([initial, { role: "user", content: "Change pickup and return to 4 November 2026, 9am to 5pm." }], today);
assert.equal(changedTimes.pickupTime, "09:00");
assert.equal(changedTimes.returnTime, "17:00");
assert.equal(changedTimes.returnTimeWindow, undefined);
for (const [content, field, expected] of [
  ["FX3 20–21 November, pick it up at 09:30", "pickupTime", "09:30"],
  ["FX3 20–21 November, drop it off at 17:30", "returnTime", "17:30"],
  ["FX3 20–21 November, bring them back at 18:30", "returnTime", "18:30"],
]) {
  const result = rentalEnquiryWindow([{ role: "user", content }], today);
  assert.equal(result[field], expected);
  assert.equal(result[field === "pickupTime" ? "returnTime" : "pickupTime"], undefined);
}
console.log("Joint pickup and return date corrections passed.");

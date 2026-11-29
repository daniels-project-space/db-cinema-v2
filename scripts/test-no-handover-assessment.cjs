const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const { inspect } = load("convex/noHandoverAssessment.ts");
process.env.ADMIN_TOKEN = "owner-assessment-fixture";
const token = process.env.ADMIN_TOKEN;
const booking = put("bookings", {
  status: "pending_verification", checkoutPaidAt: Date.UTC(2020, 0, 1),
  lineItems: [{ start: Date.UTC(2020, 0, 2), end: Date.UTC(2020, 0, 3), pickupTime: "10:00", returnTime: "10:00" }],
});
(async () => {
  const args = { token, bookingId: booking._id };
  assert.equal(await inspect.handler({ db }, { ...args, token: "not-owner" }), null);
  const original = structuredClone(booking);
  const result = await inspect.handler({ db }, args);
  assert.deepEqual(result, { paymentRecorded: true, deadline: "passed", rentalEnd: "passed", lateOverride: false, handoverHistory: "none_recorded", changeOrSettlementOpen: false, caseHistory: "none_recorded", diditStatus: "unknown" });
  assert.deepEqual(booking, original);
  assert.equal(tables.get("rental_handover_receipts"), undefined);
  booking.pickedUpAt = Date.UTC(2020, 0, 2);
  assert.equal((await inspect.handler({ db }, args)).handoverHistory, "recorded");
  delete booking.pickedUpAt;
  put("rental_handover_receipts", { bookingId: booking._id, items: [] });
  booking.lineItems[0].returnTime = undefined;
  booking.verificationLateOverrideAt = Date.UTC(2020, 0, 2);
  booking.activeExtensionId = "fixture-extension";
  const uncertain = await inspect.handler({ db }, args);
  assert.equal(uncertain.handoverHistory, "recorded");
  assert.equal(uncertain.rentalEnd, "unknown");
  assert.equal(uncertain.lateOverride, true);
  assert.equal(uncertain.changeOrSettlementOpen, true);
  const caseRow = put("rental_damage_cases", { bookingId: booking._id, status: "open" });
  booking.verificationProvider = "didit"; booking.idVerifyStatus = "verified";
  assert.equal((await inspect.handler({ db }, args)).caseHistory, "open");
  assert.equal((await inspect.handler({ db }, args)).diditStatus, "verified_recorded");
  booking.diditProviderPendingRevision = 2;
  assert.equal((await inspect.handler({ db }, args)).diditStatus, "needs_review");
  caseRow.status = "closed";
  assert.equal((await inspect.handler({ db }, args)).caseHistory, "closed");
  booking.status = "confirmed";
  assert.equal(await inspect.handler({ db }, args), null);
  process.env.ADMIN_SESSION_VERIFICATION_V2 = "enabled";
  await assert.rejects(inspect.handler({ db }, args), /migration is not ready/);
  delete process.env.ADMIN_SESSION_VERIFICATION_V2;
  console.log("no-handover assessment: authorization, read-only and uncertainty checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

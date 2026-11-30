const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const additions = harness.load("convex/rentalAdditionState.ts");
const cancellations = harness.load("convex/cancellationRecovery.ts");
process.env.ADMIN_TOKEN = "fixture-legacy";
process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
const args = { token: process.env.ADMIN_TOKEN, bookingId: "booking-fixture" };
(async () => {
  await assert.rejects(additions.list.handler({ db: harness.db }, args), /migration is not ready/);
  await assert.rejects(cancellations.ownerStatus.handler({ db: harness.db }, args), /migration is not ready/);
  console.log("PASS addition and cancellation reads fail closed while migration is not ready");
})().catch(error => { console.error(error); process.exitCode = 1; });

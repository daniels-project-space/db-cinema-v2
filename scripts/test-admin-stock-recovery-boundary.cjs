const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const inspection = load("convex/noHandoverAssessment.ts");

(async () => {
  process.env.ADMIN_TOKEN = "stock-recovery-admin-fixture";
  let reads = 0;
  const ctx = { db: { get: async () => { reads += 1; return null; } } };
  for (const token of ["", "wrong", "stock-recovery-admin-fixture "]) {
    assert.equal(await inspection.inspect.handler(ctx, { token, bookingId: "bookings-fixture" }), null);
  }
  assert.equal(reads, 0, "Unauthenticated assessment must not read a booking");
  assert.equal(await inspection.inspect.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: "bookings-fixture" }), null);
  assert.equal(reads, 1, "The authorized assessment reads the requested booking");

  for (const [file, endpoints] of [
    ["convex/stockRecoveryEvidence.ts", { inspect: "internalQuery", recordReservationReceipt: "internalMutation", recordReleasePreparation: "internalMutation" }],
    ["convex/stockRecoveryPreflight.ts", { listOpen: "internalQuery", inspectBothSystems: "internalAction", reserveFirstImport: "internalAction", prepareFinalRelease: "internalAction" }],
    ["convex/bookings.ts", { pendingCheckoutAtPickup: "internalQuery" }],
    ["convex/checkout.ts", { expireCheckoutAtPickup: "internalAction" }],
    ["convex/changes.ts", { createExtensionReview: "internalMutation", checkExtensionAlert: "internalMutation", checkExtensionRequestAlert: "internalMutation", bindExtensionReview: "internalMutation", extensionReview: "internalQuery", resolveExtensionReview: "internalAction" }],
  ]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    for (const [name, kind] of Object.entries(endpoints)) {
      assert.match(source, new RegExp(`export const ${name}\\s*=\\s*${kind}\\s*\\(`), `${file}:${name} must not become a public endpoint`);
    }
  }
  console.log("PASS no-handover assessment rejects unauthorized reads; stock recovery and extension-review operations remain internal-only.");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { listActiveExchangeDrafts } = load("convex/rentalSwapState.ts");
process.env.ADMIN_TOKEN = "synthetic-admin-token";
const booking = put("bookings", {});
const draft = put("active_exchange_proposals", {
  bookingId: booking._id, status: "accepted", quote: { deltaPence: -1000 },
  oldLine: { title: "Camera", qty: 1 }, newLine: { title: "Lens" }, createdAt: 1,
});
const read = async (token = process.env.ADMIN_TOKEN) =>
  listActiveExchangeDrafts.handler({ db }, { token, bookingId: booking._id });
(async () => {
  assert.equal(await read("wrong"), null);
  assert.match((await read())[0].settlementStatus, /not staged/);
  const operation = put("active_exchange_downgrade_operations", {
    proposalId: draft._id, refundSources: [
      { paymentIntentId: "pi_one", amountPence: 500 },
      { paymentIntentId: "pi_two", amountPence: 500 },
    ],
  });
  assert.match((await read())[0].settlementStatus, /staged/);
  operation.handoverReceipt = "synthetic";
  operation.managerDecision = "synthetic";
  assert.match((await read())[0].settlementStatus, /refund not started/);
  const attempt = (index, status) => ({ ...operation.refundSources[index], status });
  operation.refundIntent = {};
  operation.refundAttempts = [attempt(0, "succeeded")];
  assert.match((await read())[0].settlementStatus, /not fully confirmed/);
  for (const [status, message] of [
    ["unknown", /unconfirmed/], ["awaiting_approval", /awaiting Stripe approval/],
    ["pending", /pending at Stripe/], ["failed", /failed/],
  ]) {
    operation.refundAttempts = [attempt(0, status), attempt(1, "succeeded")];
    assert.match((await read())[0].settlementStatus, message);
  }
  operation.refundAttempts = [attempt(0, "succeeded"), attempt(1, "succeeded")];
  assert.match((await read())[0].settlementStatus, /succeeded.*still needs reconciliation/);
  operation.refundAttempts[1].amountPence = 501;
  assert.match((await read())[0].settlementStatus, /does not match.*review/);
  operation.refundAttempts[1].amountPence = 500;
  put("active_exchange_downgrade_conflicts", { operationId: operation._id });
  assert.match((await read())[0].settlementStatus, /conflict.*review/);
  console.log("PASS admin exchange status: scoped access, staged, handover, partial, Stripe states, success and conflict.");
})().catch(error => { console.error(error); process.exitCode = 1; });

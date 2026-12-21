const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { isCanonicalRmv2SyncIncidentNotification: canonical } = load("convex/lib/rmv2SyncQueue.ts");

(async () => {
  const booking = put("bookings", { status: "confirmed", rmv2Revision: 7, rmv2SyncStatus: "pending", rmv2SyncAttempts: 3 });
  const notice = (generation, stage) => put("admin_notifications", {
    eventKey: `rental-manager-sync:${booking._id}:${generation}:${stage}`,
    kind: "checkout_failure", bookingId: booking._id, createdAt: Date.now(), read: false,
  });
  const stale = notice(6, "retrying");
  const current = notice(7, "retrying");
  assert.equal(await canonical({ db }, stale), false, "legacy alert from another revision is stale");
  assert.equal(await canonical({ db }, current), true, "open legacy incident remains eligible");
  await db.patch(booking._id, { rmv2SyncAttempts: 2 });
  assert.equal(await canonical({ db }, current), false, "progress cannot precede its threshold");
  await db.patch(booking._id, { rmv2SyncIncidentGeneration: 7, rmv2SyncStatus: undefined, rmv2SyncAttempts: 12 });
  const attention = notice(7, "attention");
  assert.equal(await canonical({ db }, attention), false, "unknown status cannot justify delivery");
  await db.patch(booking._id, { rmv2SyncStatus: "attention" });
  assert.equal(await canonical({ db }, attention), true, "current exhausted incident remains actionable");
  assert.equal(await canonical({ db }, current), false, "escalation supersedes progress");
  await db.patch(booking._id, { rmv2SyncStatus: "delivered", rmv2DeliveredRevision: 7 });
  assert.equal(await canonical({ db }, attention), false, "delivered revision cannot alert");
  console.log("PASS stale, unknown, current and delivered Rental Manager alert eligibility");
})().catch(error => { console.error(error); process.exitCode = 1; });

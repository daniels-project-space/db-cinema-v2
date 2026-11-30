const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = "true";
const delivery = load("convex/rmv2Delivery.ts");

(async () => {
  const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const booking = put("bookings", { status: "confirmed", rmv2Revision: 1, rmv2SyncStatus: "pending", rmv2SyncLeaseGeneration: 1, rmv2SyncLeaseUntil: Date.now() + 60000 });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const result = { bookingId: booking._id, revision: 1, generation: 1, ok: false, reason: "stock_reconciliation_needs_review", stockReviewFingerprint: "a".repeat(64) };
  await assert.rejects(delivery.record.handler(ctx, result), /recovery is in progress/);
  assert.equal(booking.rmv2SyncAttempts, undefined);
  assert.equal((tables.get("shared_stock_quarantine") ?? []).length, 0);
  fence.state = "open";
  await delivery.record.handler(ctx, result);
  assert.equal(booking.rmv2SyncAttempts, 1);
  assert.equal((tables.get("shared_stock_quarantine") ?? []).length, 1);
  console.log("PASS manager-delivery stock warnings respect the experimental release write fence.");
})().catch(error => { console.error(error); process.exitCode = 1; });

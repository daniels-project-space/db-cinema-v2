const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");

setMock("./lib/rentalSwapAuthority", { swapAuthorityAvailable: () => true, checkoutStockAuthorityAvailable: () => true });
process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const claims = load("convex/bookingStockClaims.ts");

(async () => {
  const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const createClaim = bookingId => put("booking_stock_claims", { bookingId, state: "acquiring", attempts: 0, retryAt: 1 });
  const direct = createClaim("missing-direct-booking");
  const lease = createClaim("missing-lease-booking");
  const recovery = createClaim("missing-recovery-booking");
  const recoveryArgs = { id: recovery._id, expectedState: "acquiring", expectedRetryAt: 1, expectedAttempts: 0 };
  for (const invoke of [
    () => claims.reviewOutstandingBookingClaim(ctx, direct.bookingId),
    () => claims.lease.handler(ctx, { id: lease._id, token: "token" }),
    () => claims.finishRecoveryAttempt.handler(ctx, recoveryArgs),
  ]) await assert.rejects(invoke, /recovery is in progress/);
  assert.deepEqual([direct.state, lease.state, recovery.state], ["acquiring", "acquiring", "acquiring"]);
  fence.state = "open";
  await claims.finishRecoveryAttempt.handler(ctx, recoveryArgs);
  assert.equal(recovery.state, "review");
  await claims.finishRecoveryAttempt.handler(ctx, recoveryArgs);
  assert.equal(recovery.state, "review", "stale retry is harmless");
  await claims.reviewOutstandingBookingClaim(ctx, direct.bookingId);
  assert.equal(direct.state, "review");
  assert.equal((await claims.lease.handler(ctx, { id: lease._id, token: "token" })).status, "review");
  console.log("PASS claim review fencing for direct helper, lease and recovery handler paths.");
})().catch(error => { console.error(error); process.exitCode = 1; });

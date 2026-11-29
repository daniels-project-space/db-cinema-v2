const assert = require("node:assert/strict");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

setMock("./lib/rentalSwapAuthority", { swapAuthorityAvailable: () => true });
process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const claims = load("convex/bookingStockClaims.ts");

(async () => {
  const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const claim = put("booking_stock_claims", { bookingId: "booking-test", state: "acquiring", leaseToken: "token", attempts: 0 });
  const context = { db, scheduler: { runAfter: async () => {} } };
  await assert.rejects(claims.releaseLease.handler(context, { id: claim._id, token: "token" }), /recovery is in progress/);
  assert.equal(claim.leaseToken, "token");
  fence.state = "open";
  await claims.releaseLease.handler(context, { id: claim._id, token: "stale" });
  assert.equal(claim.leaseToken, "token", "stale retry cannot release another lease");
  claim.attempts = 7;
  await claims.releaseLease.handler(context, { id: claim._id, token: "token" });
  assert.equal(claim.state, "review");
  assert.equal((tables.get("admin_notifications") ?? []).length, 1, "the helper receives the wrapped context");

  const nested = put("booking_stock_claims", { bookingId: "booking-nested", state: "acquiring", attempts: 0 });
  fence.state = "locked";
  const actionContext = {
    ...context,
    runMutation: async (ref, args) => {
      if (ref === "bookingStockClaims.lease") {
        nested.leaseToken = args.token;
        return { status: "leased", request: {} };
      }
      assert.equal(ref, "bookingStockClaims.releaseLease");
      return claims.releaseLease.handler(context, args);
    },
    runAction: async () => ({ status: "unknown" }),
  };
  await assert.rejects(claims.advance.handler(actionContext, { id: nested._id }), /recovery is in progress/);
  assert.ok(nested.leaseToken, "a separately invoked internal mutation rechecks the fence");
  console.log("PASS releaseLease actual handler: lock, stale retry, helper and action-invoked internal mutation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

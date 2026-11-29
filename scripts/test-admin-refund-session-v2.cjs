const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let migrationReady = false;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => migrationReady });
const operations = harness.load("convex/rentalOperations.ts");
const checkout = harness.load("convex/checkout.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|refund-fixture";
const otherIdentity = "https://identity.example|other-fixture";
const readToken = "a".repeat(64), writeToken = "b".repeat(64);
const booking = harness.put("bookings", {});
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const request = { bookingId: booking._id, requestId: "refund-fixture-0123456789", reason: "Requested", expectedSnapshot: "fixture" };
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read", "payments:write"] });
  for (const [token, scope] of [[readToken, "payments:read"], [writeToken, "payments:write"]]) {
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [scope], expiresAt: Date.now() + 60_000 });
  }
  for (const flag of flags) {
    process.env[flag] = "enabled";
    await assert.rejects(operations.refundAttemptStatus.handler(ctx, { ...request, token: "legacy-fixture" }), /migration is not ready/);
    await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token: "legacy-fixture" }), /migration is not ready/);
    await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: "legacy-fixture" }), /migration is not ready/);
    migrationReady = true;
    await assert.rejects(operations.refundAttemptStatus.handler(ctx, { ...request, token: "legacy-fixture" }), /unauthorized/);
    await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token: "legacy-fixture" }), /unauthorized/);
    await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: "legacy-fixture" }), /unauthorized/);
    migrationReady = false;
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = "enabled";
  migrationReady = true;
  assert.deepEqual(await operations.refundAttemptStatus.handler(ctx, { ...request, token: readToken }), { state: "unknown" });
  await assert.rejects(operations.refundAttemptStatus.handler(ctx, { ...request, token: writeToken }), /unauthorized/);
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token: readToken }), /unauthorized/);
  await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: readToken }), /unauthorized/);
  for (const token of ["legacy-fixture", "c".repeat(64)]) {
    await assert.rejects(operations.refundAttemptStatus.handler(ctx, { ...request, token }), /unauthorized/);
    await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token }), /unauthorized/);
    await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token }), /unauthorized/);
  }
  const foreign = { ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: otherIdentity }) } };
  await assert.rejects(operations.refundAttemptStatus.handler(foreign, { ...request, token: readToken }), /unauthorized/);
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(foreign, { ...request, token: writeToken }), /unauthorized/);
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read"] });
  await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: writeToken }), /unauthorized/);
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read", "payments:write"] });
  const actionCtx = { ...ctx, runMutation: async (_ref, args) => operations.prepareRefund.handler(ctx, args) };
  for (const action of [checkout.registerRentalRefund, checkout.refundRental]) {
    await assert.rejects(action.handler(actionCtx, { ...request, token: readToken }), /unauthorized/);
    await assert.rejects(action.handler(actionCtx, { ...request, token: writeToken, requestId: "bad" }), /Invalid refund request/);
  }
  assert.deepEqual(await operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token: writeToken }), { state: "abandoned" });
  await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: writeToken }), /closed before registration/);
  await sessions.revoke.handler(ctx, { tokenDigest: hash(readToken) });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(writeToken) });
  await assert.rejects(operations.refundAttemptStatus.handler(ctx, { ...request, token: readToken }), /unauthorized/);
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler(ctx, { ...request, token: writeToken }), /unauthorized/);
  await assert.rejects(operations.prepareRefund.handler(ctx, { ...request, token: writeToken }), /unauthorized/);
  console.log("PASS refund session V2: scoped reads and writes, closed migration, action parity, identity and revocation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

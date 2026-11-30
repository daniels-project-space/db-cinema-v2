const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
let providerCalls = 0;
harness.setMock("stripe", { default: class { constructor() { providerCalls++; throw Error("Unexpected provider call"); } } });
const operations = harness.load("convex/rentalOperations.ts"), checkout = harness.load("convex/checkout.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|resume-refund-fixture", writeToken = "a".repeat(64), readToken = "b".repeat(64);
const booking = harness.put("bookings", {});
const refund = harness.put("rental_refunds", { bookingId: booking._id, requestId: "refund-resume-0123456789", status: "succeeded", amountPence: 1500, reason: "Requested refund" });
const principal = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
let refundReads = 0, refundActions = 0, revokeBeforeAction = false;
const ctx = { ...principal,
  runMutation: async (ref, args) => {
    if (ref === "rentalOperations.authorizeRefundRecovery") return operations.authorizeRefundRecovery.handler(principal, args);
    if (ref === "rentalOperations.prepareRefund") return operations.prepareRefund.handler(principal, args);
    throw Error(`Unexpected mutation ${ref}`);
  },
  runQuery: async (ref, args) => {
    assert.equal(ref, "rentalOperations.refundJob"); refundReads++;
    if (revokeBeforeAction) await sessions.revoke.handler(principal, { tokenDigest: hash(writeToken) });
    return operations.refundJob.handler(principal, args);
  },
  runAction: async (ref, args) => {
    assert.equal(ref, "checkout.refundRental"); refundActions++;
    return checkout.refundRental.handler(ctx, args);
  },
};
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2"];
const args = { refundId: refund._id, confirmed: true };

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read", "payments:write"] });
  for (const [token, scope] of [[readToken, "payments:read"], [writeToken, "payments:write"]])
    await sessions.createSession.handler(principal, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [scope], expiresAt: Date.now() + 60_000 });
  assert.deepEqual(await checkout.resumeRentalRefund.handler(ctx, { ...args, token: "legacy-fixture" }), { status: "succeeded", amount: 15 });
  refundReads = refundActions = 0;
  for (const flag of flags) {
    process.env[flag] = "enabled";
    await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: "legacy-fixture" }), /migration is not ready/);
    ready = true;
    await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: "legacy-fixture" }), /unauthorized/);
    ready = false; delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled"; ready = true;
  await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: readToken }), /unauthorized/);
  const other = { ...principal, auth: { getUserIdentity: async () => ({ tokenIdentifier: "different" }) } };
  await assert.rejects(operations.authorizeRefundRecovery.handler(other, { token: writeToken }), /unauthorized/);
  await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: writeToken, confirmed: false }), /Confirm resuming/);
  assert.equal(refundReads, 0); assert.equal(refundActions, 0); assert.equal(providerCalls, 0);
  assert.deepEqual(await checkout.resumeRentalRefund.handler(ctx, { ...args, token: writeToken }), { status: "succeeded", amount: 15 });
  assert.equal(refundReads, 1); assert.equal(refundActions, 1); assert.equal(providerCalls, 0);
  revokeBeforeAction = true;
  await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: writeToken }), /unauthorized/);
  assert.equal(refundReads, 2); assert.equal(refundActions, 2); assert.equal(providerCalls, 0);
  await assert.rejects(checkout.resumeRentalRefund.handler(ctx, { ...args, token: writeToken }), /unauthorized/);
  assert.equal(refundReads, 2); assert.equal(refundActions, 2); assert.equal(providerCalls, 0);
  console.log("PASS refund recovery V2: mixed flags, session scope, identity, revocation and no unauthorized provider calls.");
})().catch(error => { console.error(error); process.exitCode = 1; });

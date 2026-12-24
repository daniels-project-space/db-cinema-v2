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
const { REFUNDABLE_DEPOSIT_POLICY_VERSION } = harness.load("shared/rentalSecurity.ts");
const depositBooking = harness.put("bookings", {
  securityPolicyVersion: REFUNDABLE_DEPOSIT_POLICY_VERSION,
  depositRefunded: true,
  returnDecision: { depositKept: 0 },
  depositReturnReceipts: [{ attemptKey: "fixture-saved-attempt-01" }],
});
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
const resumeDepositArgs = { bookingId: depositBooking._id, confirmed: true };
const retryDepositArgs = { ...resumeDepositArgs, refundId: "re_fixture_original", requestId: "fixture-saved-attempt-01", expectedSnapshot: "fixture" };

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read", "payments:write"] });
  for (const [token, scope] of [[readToken, "payments:read"], [writeToken, "payments:write"]])
    await sessions.createSession.handler(principal, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [scope], expiresAt: Date.now() + 60_000 });
  const secondWriterToken = "c".repeat(64);
  await sessions.createSession.handler(principal, { tokenDigest: hash(secondWriterToken), principalId: `admin:${hash(identity)}`, scopes: ["payments:write"], expiresAt: Date.now() + 60_000 });
  let depositReads = 0, depositRetries = 0, revokeDepositBeforeRetry = false;
  const depositCtx = { ...ctx,
    runQuery: async (ref, params) => {
      assert.equal(ref, "bookings.getForRefund");
      assert.equal(params.bookingId, depositBooking._id);
      depositReads++;
      if (revokeDepositBeforeRetry) await sessions.revoke.handler(principal, { tokenDigest: hash(secondWriterToken) });
      return depositBooking;
    },
    runMutation: async (ref, params) => {
      if (ref === "bookings.beginDepositRefundRetry") {
        assert.equal(params.requestId, retryDepositArgs.requestId);
        depositRetries++;
        return;
      }
      return ctx.runMutation(ref, params);
    },
  };
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  const atomicBookings=harness.load("convex/bookings.ts");
  await assert.rejects(atomicBookings.beginDepositRefundRetry.handler(principal,{token:writeToken,bookingId:depositBooking._id,refundId:'re_fixture',requestId:'retry-fixture-123456',expectedSnapshot:'fixture'}),/migration is not ready/i,'The internal reservation preserves the incomplete finance-session gate');
  for (const [action, input] of [[checkout.resumeDepositRefund, resumeDepositArgs], [checkout.retryDepositRefund, retryDepositArgs]]) {
    await assert.rejects(action.handler(depositCtx, { ...input, token: "legacy-fixture" }), /migration is not ready/);
    ready = true;
    for (const token of ["legacy-fixture", readToken]) await assert.rejects(action.handler(depositCtx, { ...input, token }), /unauthorized/);
    await assert.rejects(action.handler(depositCtx, { ...input, token: writeToken, confirmed: false }), /confirm/i);
    ready = false;
  }
  assert.equal(depositReads, 0);
  assert.equal(depositRetries, 0);
  assert.equal(providerCalls, 0);
  ready = true;
  assert.deepEqual(await checkout.resumeDepositRefund.handler(depositCtx, { ...resumeDepositArgs, token: writeToken }), { ok: true, alreadyReleased: true });
  assert.deepEqual(await checkout.retryDepositRefund.handler(depositCtx, { ...retryDepositArgs, token: writeToken }), { ok: true, alreadyReleased: true });
  assert.equal(depositReads, 3);
  assert.equal(depositRetries, 1);
  revokeDepositBeforeRetry = true;
  await assert.rejects(checkout.retryDepositRefund.handler(depositCtx, { ...retryDepositArgs, token: secondWriterToken }), /unauthorized/);
  assert.equal(depositRetries, 1, "A session revoked during lookup cannot start the failed-refund retry");
  assert.equal(providerCalls, 0);
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  ready = false;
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

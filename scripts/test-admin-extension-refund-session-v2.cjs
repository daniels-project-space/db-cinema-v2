const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
let providerCalls = 0;
harness.setMock("stripe", { default: class { constructor() { providerCalls++; throw Error("Unexpected provider call"); } } });
const extensions = harness.load("convex/rentalExtensions.ts"), payments = harness.load("convex/rentalExtensionPayments.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|extension-refund-fixture", readToken = "a".repeat(64), writeToken = "b".repeat(64);
const principal = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", { status: "active", lineItems: [] });
const request = { requestId: "booking_change_requests-fixture", sessionId: "cs_fixture", fundingSnapshot: "fixture", refundEvidence: { refundId: "re_fixture", paymentIntentId: "pi_fixture", amountPence: 100, currency: "gbp", status: "succeeded" } };
let reads = 0;
const ctx = { ...principal,
  runMutation: async (ref, args) => { assert.equal(ref, "rentalExtensions.authorizeHistoricalRefundReview"); return extensions.authorizeHistoricalRefundReview.handler(principal, args); },
  runQuery: async ref => { assert.equal(ref, "rentalExtensions.context"); reads++; return null; },
};
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2"];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  const scopes = ["customers:read", "rentals:read", "payments:read", "payments:write"];
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  for (const [token, assigned] of [[readToken, scopes.slice(0, 3)], [writeToken, ["payments:write"]]])
    await sessions.createSession.handler(principal, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: assigned, expiresAt: Date.now() + 60_000 });
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: "legacy-fixture" }), /manual review/);
  assert.equal(reads, 1); reads = 0;
  for (const flag of flags) {
    process.env[flag] = "enabled";
    await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: "legacy-fixture" }), /migration is not ready/);
    await assert.rejects(extensions.recordHistoricalRefundEvidence.handler(principal, { ...request, token: "legacy-fixture" }), /migration is not ready/);
    ready = true;
    await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: "legacy-fixture" }), /unauthorized/);
    await assert.rejects(extensions.recordHistoricalRefundEvidence.handler(principal, { ...request, token: "legacy-fixture" }), /unauthorized/);
    ready = false; delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled"; ready = true;
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: readToken }), /unauthorized/);
  await assert.rejects(extensions.recordHistoricalRefundEvidence.handler(principal, { ...request, token: readToken }), /unauthorized/);
  await assert.rejects(extensions.state.handler(principal, { bookingId: booking._id, token: writeToken, admin: true }), /unauthorized/);
  assert.equal((await extensions.state.handler(principal, { bookingId: booking._id, token: readToken, admin: true })).status, "active");
  assert.equal(reads, 0); assert.equal(providerCalls, 0);
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: writeToken }), /manual review/);
  await assert.rejects(extensions.recordHistoricalRefundEvidence.handler(principal, { ...request, token: writeToken }), /refund changed/);
  const foreign = { ...principal, auth: { getUserIdentity: async () => ({ tokenIdentifier: "different" }) } };
  await assert.rejects(extensions.authorizeHistoricalRefundReview.handler(foreign, { token: writeToken }), /unauthorized/);
  await sessions.revoke.handler(principal, { tokenDigest: hash(writeToken) });
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, { ...request, token: writeToken }), /unauthorized/);
  await assert.rejects(extensions.recordHistoricalRefundEvidence.handler(principal, { ...request, token: writeToken }), /unauthorized/);
  assert.equal(reads, 1); assert.equal(providerCalls, 0);
  console.log("PASS extension historical refund V2: mixed flags, scoped read/write, identity and revocation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false, providerReads = 0, providerWrites = 0, afterReplacementRead = async () => {};
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
harness.setMock("./lib/rentalChat", { ...harness.load("convex/lib/rentalChat.ts"), postRentalMessage: async () => {} });
harness.setMock("stripe", { default: class { constructor() { this.refunds = {
  retrieve: async id => { providerReads++; if (id === "re_replacement") await afterReplacementRead(); return { id, status: id === "re_original" ? "failed" : "succeeded", currency: "gbp", amount: 1500, payment_intent: "pi_fixture" }; },
  create: async () => { providerWrites++; throw Error("Unexpected refund creation"); },
}; } } });
const extensions = harness.load("convex/rentalExtensions.ts"), payments = harness.load("convex/rentalExtensionPayments.ts"), sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|extension-replacement-fixture", token = "a".repeat(64), readToken = "b".repeat(64);
const scheduled = [];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) }, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
const booking = harness.put("bookings", { status: "active" });
const request = harness.put("booking_change_requests", { bookingId: booking._id, accountId: "accounts-fixture", type: "extend", status: "refund_pending", refundId: "re_original", paymentIntentId: "pi_fixture", priceDelta: 15, cardDuePence: 1500, creditAppliedPence: 0 });
booking.activeExtensionId = request._id;
ctx.runQuery = async (ref, args) => { assert.equal(ref, "rentalExtensions.context"); return structuredClone(await extensions.context.handler(ctx, args)); };
ctx.runMutation = async (ref, args) => { const name = ref.split(".")[1]; assert(["authorizeReplacementRefundReview", "close"].includes(name)); return extensions[name].handler(ctx, args); };
const args = { token, requestId: request._id, refundId: "re_replacement" };

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read", "payments:write"] });
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  for (const [sessionToken, scope] of [[token, "payments:write"], [readToken, "payments:read"]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(sessionToken), principalId: `admin:${hash(identity)}`, scopes: [scope], expiresAt: Date.now() + 60_000 });
  const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2"];
  for (const flag of flags) {
    process.env[flag] = "enabled";
    await assert.rejects(payments.confirmReplacementRefund.handler(ctx, { ...args, token: "legacy-fixture" }), /migration is not ready/);
    ready = true;
    await assert.rejects(payments.confirmReplacementRefund.handler(ctx, { ...args, token: "legacy-fixture" }), /unauthorized/);
    ready = false; delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled"; ready = true;
  await assert.rejects(payments.confirmReplacementRefund.handler(ctx, { ...args, token: readToken }), /unauthorized/);
  await assert.rejects(extensions.authorizeReplacementRefundReview.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "different" }) } }, { token }), /unauthorized/);
  assert.equal(providerReads, 0);
  afterReplacementRead = async () => { await sessions.revoke.handler(ctx, { tokenDigest: hash(token) }); };
  await assert.rejects(payments.confirmReplacementRefund.handler(ctx, args), /unauthorized/);
  assert.equal(request.status, "refund_pending"); assert.equal(booking.activeExtensionId, request._id); assert.equal(scheduled.length, 0);
  const replacementToken = "c".repeat(64);
  await sessions.createSession.handler(ctx, { tokenDigest: hash(replacementToken), principalId: `admin:${hash(identity)}`, scopes: ["payments:write"], expiresAt: Date.now() + 60_000 });
  afterReplacementRead = async () => {};
  assert.deepEqual(await payments.confirmReplacementRefund.handler(ctx, { ...args, token: replacementToken }), { ok: true });
  assert.equal(request.status, "refunded"); assert.equal(booking.activeExtensionId, undefined);
  assert.equal(request.refundEvidence.refundId, "re_replacement"); assert.equal(scheduled.length, 1); assert.equal(providerWrites, 0);
  console.log("PASS extension replacement-refund V2: pre-provider scope and transactional reauthorization with service close preserved.");
})().catch(error => { console.error(error); process.exitCode = 1; });

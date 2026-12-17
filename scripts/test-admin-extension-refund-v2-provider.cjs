const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
let afterRefundRead = async () => {}, providerReads = 0, providerWrites = 0;
const id = "booking_change_requests-fixture";
const providerSession = { id: "cs_fixture", mode: "payment", status: "complete", payment_status: "paid", currency: "gbp", amount_total: 1500, payment_intent: "pi_fixture", metadata: { changeRequestId: id, cardDuePence: "1500", creditAppliedPence: "0" } };
const providerIntent = { id: "pi_fixture", status: "succeeded", currency: "gbp", amount_received: 1500, metadata: { ...providerSession.metadata } };
const providerRefund = { id: "re_fixture", status: "succeeded", currency: "gbp", amount: 1500, payment_intent: "pi_fixture" };
harness.setMock("stripe", { default: class {
  constructor() {
    this.checkout = { sessions: { retrieve: async () => { providerReads++; return providerSession; } } };
    this.paymentIntents = { retrieve: async () => { providerReads++; return providerIntent; } };
    this.refunds = { retrieve: async () => { providerReads++; await afterRefundRead(); return providerRefund; }, create: async () => { providerWrites++; throw Error("Unexpected refund creation"); } };
  }
} });
const extensions = harness.load("convex/rentalExtensions.ts"), payments = harness.load("convex/rentalExtensionPayments.ts"), sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|extension-provider-fixture", token = "a".repeat(64);
const schedulerCalls = [];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) }, scheduler: { runAfter: async (...args) => schedulerCalls.push(args) } };
const booking = harness.put("bookings", { status: "active" });
const request = harness.put("booking_change_requests", { _id: id, bookingId: booking._id, type: "extend", status: "refunded", stripePaymentLinkId: "cs_fixture", paymentIntentId: "pi_fixture", refundId: "re_fixture", priceDelta: 15, cardDuePence: 1500, creditAppliedPence: 0 });
ctx.runQuery = async (ref, args) => {
  assert.equal(ref, "rentalExtensions.context");
  return structuredClone(await extensions.context.handler(ctx, args));
};
ctx.runMutation = async (ref, args) => {
  const name = ref.split(".")[1];
  assert(["authorizeHistoricalRefundReview", "recordHistoricalRefundEvidence"].includes(name));
  return extensions[name].handler(ctx, args);
};

(async () => {
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:write"] });
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: ["payments:write"], expiresAt: Date.now() + 60_000 });
  const args = { token, requestId: id };
  providerIntent.metadata.creditAppliedPence = "1";
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, args), /original extension payment needs manual review/i);
  assert.equal(request.refundEvidence, undefined);
  assert.equal(schedulerCalls.length, 0);
  providerIntent.metadata.creditAppliedPence = "0";
  assert.deepEqual(await payments.reconcileHistoricalRefund.handler(ctx, args), { ok: true });
  assert.deepEqual(request.refundEvidence, { refundId: "re_fixture", paymentIntentId: "pi_fixture", amountPence: 1500, currency: "gbp", status: "succeeded" });
  assert.equal(booking.rmv2Revision, 1); assert.equal(schedulerCalls.length, 1); assert.equal(providerWrites, 0);
  await payments.reconcileHistoricalRefund.handler(ctx, args);
  assert.equal(booking.rmv2Revision, 1); assert.equal(schedulerCalls.length, 1);
  delete request.refundEvidence;
  afterRefundRead = async () => { request.priceDelta = 16; request.creditAppliedPence = 100; };
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, args), /refund changed/i);
  assert.equal(request.refundEvidence, undefined); assert.equal(booking.rmv2Revision, 1);
  request.priceDelta = 15; request.creditAppliedPence = 0;
  afterRefundRead = async () => { await sessions.revoke.handler(ctx, { tokenDigest: hash(token) }); };
  await assert.rejects(payments.reconcileHistoricalRefund.handler(ctx, args), /unauthorized/);
  assert.equal(request.refundEvidence, undefined); assert.equal(booking.rmv2Revision, 1);
  assert.equal(providerWrites, 0); assert.equal(providerReads, 14);
  console.log("PASS extension refund V2 synthetic provider path: exact evidence, replay, stale funding and revoked session.");
})().catch(error => { console.error(error); process.exitCode = 1; });

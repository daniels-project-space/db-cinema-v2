const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const invoices = harness.load("convex/deliveryInvoice.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|delivery-invoice-fixture";
const read = "c".repeat(64), write = "d".repeat(64);
const scheduled = [];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) }, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2 = "enabled";
const scopes = ["customers:read", "customers:write", "rentals:read", "payments:read"];
process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
process.env.ADMIN_TOKEN = "legacy-delivery-fixture";
const account = harness.put("accounts", { email: "delivery@example.invalid", emailVerifiedAt: Date.now() });
const booking = harness.put("bookings", { accountId: account._id, guestEmail: account.email });
const quote = harness.put("rental_delivery_quotes", { bookingId: booking._id, accountId: account._id, status: "paid",
  amountPence: 1800, cardPaidPence: 1800, creditAppliedPence: 0, deliveryLegs: "round_trip",
  checkoutSessionId: "cs_test_staff_delivery_receipt", paymentIntentId: "pi_staff_delivery_receipt" });
const receipt = harness.put("rental_delivery_receipts", { quoteId: quote._id, bookingId: booking._id, accountId: account._id, recipientEmail: account.email, deliveryLegs: "round_trip", amountPence: 1800, cardPaidPence: 1800, creditAppliedPence: 0, emailState: "review", lastAttemptAt: 0, issuedAt: 123 });

(async () => {
  for (const [token, customerScope] of [[read, "customers:read"], [write, "customers:write"]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [customerScope, "rentals:read", "payments:read"], expiresAt: Date.now() + 60_000 });
  const review = { token: read, bookingId: booking._id };
  const retry = { token: write, receiptId: receipt._id };
  const scoped = { ...review, expectedAccountId: account._id };
  const document = { ...scoped, receiptId: receipt._id };
  const foreign = { ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "another-identity" }) } };
  for (const flag of ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"]) {
    delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
    delete process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2;
    process.env[flag] = "enabled";
    await assert.rejects(invoices.adminReceiptReview.handler(ctx, { ...review, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    await assert.rejects(invoices.retryReceiptEmail.handler(ctx, { ...retry, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    assert.equal((await invoices.adminReceiptReview.handler(ctx, review))[0].canRetry, true);
    assert.equal(scheduled.length, 0);
    assert.equal(receipt.emailState, "review");
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2 = "enabled";
  for (const token of [write, process.env.ADMIN_TOKEN, "invalid"]) await assert.rejects(invoices.adminReceiptReview.handler(ctx, { ...review, token }), /unauthorized/);
  for (const token of [read, process.env.ADMIN_TOKEN, "invalid"]) await assert.rejects(invoices.retryReceiptEmail.handler(ctx, { ...retry, token }), /unauthorized/);
  await assert.rejects(invoices.adminReceiptReview.handler(foreign, review), /unauthorized/);
  await assert.rejects(invoices.retryReceiptEmail.handler(foreign, retry), /unauthorized/);
  for (const missingScope of ["rentals:read", "payments:read"]) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missingScope) });
    await assert.rejects(invoices.adminReceiptReview.handler(ctx, review), /unauthorized/);
    await assert.rejects(invoices.retryReceiptEmail.handler(ctx, retry), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  for (const missingScope of ["rentals:read", "payments:read"]) {
    const restrictedToken = missingScope === "rentals:read" ? "e".repeat(64) : "f".repeat(64);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(restrictedToken), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missingScope), expiresAt: Date.now() + 60_000 });
    await assert.rejects(invoices.adminReceiptReview.handler(ctx, { ...review, token: restrictedToken }), /unauthorized/);
    await assert.rejects(invoices.retryReceiptEmail.handler(ctx, { ...retry, token: restrictedToken }), /unauthorized/);
  }
  const docs = await invoices.selectedDeliveryInvoices.handler(ctx, scoped);
  assert.deepEqual(docs, { documents: [{ receiptId: receipt._id, deliveryLegs: "round_trip", issuedAt: 123 }], incomplete: false });
  assert.equal((await invoices.staffDeliveryInvoiceData.handler(ctx, document)).amountPence, 1800);
  for (const token of [write, process.env.ADMIN_TOKEN, "invalid", "e".repeat(64), "f".repeat(64)])
    assert.equal(await invoices.staffDeliveryInvoiceData.handler(ctx, { ...document, token }), null);
  assert.equal(await invoices.staffDeliveryInvoiceData.handler(foreign, document), null);
  assert.equal(scheduled.length, 0);
  assert.equal(receipt.emailState, "review");
  assert.equal((await invoices.adminReceiptReview.handler(ctx, review))[0].canRetry, true);
  assert.deepEqual(await invoices.retryReceiptEmail.handler(ctx, retry), { queued: true });
  assert.equal(scheduled.length, 1);
  await sessions.revoke.handler(ctx, { tokenDigest: hash(read) });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(write) });
  assert.equal(await invoices.staffDeliveryInvoiceData.handler(ctx, document), null);
  await assert.rejects(invoices.adminReceiptReview.handler(ctx, review), /unauthorized/);
  await assert.rejects(invoices.retryReceiptEmail.handler(ctx, retry), /unauthorized/);
  assert.equal(scheduled.length, 1);
  console.log("PASS delivery invoice customer, rental and payment scopes, identity, legacy rejection, revocation and retry side effects; readiness mocked.");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const handlers = harness.load("convex/adminGafferScope.ts");
const directory = harness.load("convex/adminGafferDirectory.ts");
const payment = harness.load("convex/adminGafferPayment.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|gaffer-scoped-fixture";
const token = "a".repeat(64);
const scopes = ["customers:read", "rentals:read", "payments:read", "verification:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const account = harness.put("accounts", { email: "gaffer@example.invalid", name: "Gaffer fixture" });
const other = harness.put("accounts", { email: "other@example.invalid", name: "Other fixture" });
const booking = harness.put("bookings", { accountId: account._id });
const args = { token, accountId: account._id, bookingId: booking._id };
const calls = [
  ["recheck", { ...args, includeArchive: true }],
  ["encoreAction", args], ["starAction", args], ["customerContact", args],
  ["findCustomerByEmail", { ...args, email: other.email }], ["creditAction", args],
  ["findCustomerByBookingId", { ...args, targetId: booking._id }],
];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_VERIFICATION_V2 = "enabled";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  const directoryArgs = { token, search: other.email };
  await directory.lookup.handler(ctx, directoryArgs);
  await assert.rejects(directory.lookup.handler(ctx, { ...directoryArgs, token: process.env.ADMIN_TOKEN }), /unauthorized/);
  await assert.rejects(directory.lookup.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, directoryArgs), /unauthorized/);
  const paymentArgs = { token, accountId: account._id, bookingId: booking._id };
  // Rental-case scoped rollout must use the scoped session even when the
  // broader customer-read and billing-portal switches are not enabled.
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;
  process.env.ADMIN_SESSION_RENTAL_CASES_V2 = "enabled";
  assert.equal((await payment.checkoutEvidence.handler(ctx, paymentArgs)).state, "not_established");
  await assert.rejects(payment.checkoutEvidence.handler(ctx, { ...paymentArgs, token: process.env.ADMIN_TOKEN }), /unauthorized/);
  const noPaymentReadToken = hash("rental-cases without payment read");
  const rentalOnlyScopes = scopes.filter(scope => scope !== "payments:read");
  await sessions.createSession.handler(ctx, { tokenDigest: hash(noPaymentReadToken), principalId: `admin:${hash(identity)}`, scopes: rentalOnlyScopes, expiresAt: Date.now() + 60_000 });
  await assert.rejects(payment.checkoutEvidence.handler(ctx, { ...paymentArgs, token: noPaymentReadToken }), /unauthorized/);
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = "enabled";
  const pending = harness.put("bookings", { accountId: other._id, status: "pending_verification", idVerifyStatus: "requires_input" });
  harness.put("bookings", { accountId: other._id, status: "pending_verification", idVerifyStatus: "verified" });
  harness.put("bookings", { status: "pending_verification", idVerifyStatus: "processing" });
  const lookup = await handlers.awaitingVerification.handler(ctx, args);
  assert.deepEqual(await handlers.awaitingVerificationGlobal.handler(ctx, { token }), lookup, 'Global entry uses the same bounded directory');
  assert.deepEqual(lookup.items.map(item => [item.bookingId, item.status]), [[pending._id, "More information needed"]]);
  assert.equal(lookup.incomplete, true, "Unlinked rental is disclosed as incomplete");
  await assert.rejects(handlers.awaitingVerification.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
  await assert.rejects(handlers.awaitingVerification.handler(ctx, { ...args, accountId: other._id }), /Conversation unavailable/);
  const noVerificationToken = hash("no verification access");
  await sessions.createSession.handler(ctx, { tokenDigest: hash(noVerificationToken), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== "verification:read"), expiresAt: Date.now() + 60_000 });
  await assert.rejects(handlers.awaitingVerification.handler(ctx, { ...args, token: noVerificationToken }), /unauthorized/);
  await assert.rejects(handlers.awaitingVerificationGlobal.handler(ctx, { token: noVerificationToken }), /unauthorized/);
  await assert.rejects(handlers.awaitingVerificationGlobal.handler(ctx, { token: process.env.ADMIN_TOKEN }), /unauthorized/);
  await assert.rejects(handlers.awaitingVerificationGlobal.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, { token }), /unauthorized/);
  const rolloutFlags=["ADMIN_SESSION_CUSTOMER_READ_V2","ADMIN_SESSION_RENTAL_CASES_V2","ADMIN_SESSION_BILLING_PORTAL_V2","ADMIN_SESSION_VERIFICATION_V2"];
  for(const enabled of rolloutFlags) {
    for(const flag of rolloutFlags) delete process.env[flag];
    process.env[enabled]="enabled";
    await assert.rejects(handlers.awaitingVerification.handler(ctx,{...args,token:noVerificationToken}),/unauthorized/,`${enabled} still requires verification scope`);
    await assert.rejects(handlers.awaitingVerificationGlobal.handler(ctx,{token:noVerificationToken}),/unauthorized/,`${enabled} global lookup requires verification scope`);
    assert.deepEqual((await handlers.awaitingVerificationGlobal.handler(ctx,{token})).items,lookup.items);
    assert.deepEqual((await handlers.awaitingVerification.handler(ctx,args)).items,lookup.items);
  }
  for(const flag of rolloutFlags) process.env[flag]="enabled";
  for (const [name, request] of calls) {
    await handlers[name].handler(ctx, request);
    await assert.rejects(handlers[name].handler(ctx, { ...request, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    await assert.rejects(handlers[name].handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, request), /unauthorized/);
    await assert.rejects(handlers[name].handler(ctx, { ...request, accountId: other._id }), /Conversation unavailable/);
  }
  for (const missing of ["customers:read", "rentals:read", "payments:read", "verification:read"]) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    const relevant = missing === "verification:read" ? [calls[0]] : missing === "payments:read" ? [calls[0], calls[5]] : calls;
    for (const [name, request] of relevant) await assert.rejects(handlers[name].handler(ctx, request), /unauthorized/);
    if (missing === "customers:read" || missing === "rentals:read") await assert.rejects(directory.lookup.handler(ctx, directoryArgs), /unauthorized/);
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limitedToken = hash(`session missing ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limitedToken), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    for (const [name, request] of relevant) await assert.rejects(handlers[name].handler(ctx, { ...request, token: limitedToken }), /unauthorized/);
    if (missing === "customers:read" || missing === "rentals:read") await assert.rejects(directory.lookup.handler(ctx, { ...directoryArgs, token: limitedToken }), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  for (const [name, request] of calls) await assert.rejects(handlers[name].handler(ctx, request), /unauthorized/);
  await assert.rejects(directory.lookup.handler(ctx, directoryArgs), /unauthorized/);
  console.log("PASS Gaffer scope sessions: least privilege, identity, ownership, legacy rejection and revocation (migration readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

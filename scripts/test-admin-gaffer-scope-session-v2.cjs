const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const handlers = harness.load("convex/adminGafferScope.ts");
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
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limitedToken = hash(`session missing ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limitedToken), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    for (const [name, request] of relevant) await assert.rejects(handlers[name].handler(ctx, { ...request, token: limitedToken }), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  for (const [name, request] of calls) await assert.rejects(handlers[name].handler(ctx, request), /unauthorized/);
  console.log("PASS Gaffer scope sessions: least privilege, identity, ownership, legacy rejection and revocation (migration readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

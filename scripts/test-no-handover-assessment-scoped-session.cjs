const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const { inspect } = harness.load("convex/noHandoverAssessment.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|handover-fixture";
const token = "b".repeat(64);
const scopes = ["customers:read", "rentals:read", "payments:read", "verification:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", { status: "pending_verification", checkoutPaidAt: Date.UTC(2020, 0, 1), lineItems: [] });
const args = { token, bookingId: booking._id };

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  for (const flag of ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"]) {
    process.env[flag] = "enabled";
    assert.equal((await inspect.handler(ctx, args)).paymentRecorded, true);
    await assert.rejects(inspect.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    await assert.rejects(inspect.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, args), /unauthorized/);
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  for (const missing of scopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    await assert.rejects(inspect.handler(ctx, args), /unauthorized/);
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limited = hash(`missing ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limited), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    await assert.rejects(inspect.handler(ctx, { ...args, token: limited }), /unauthorized/);
  }
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  await assert.rejects(inspect.handler(ctx, args), /unauthorized/);
  console.log("PASS no-handover scoped sessions: migration flags, scopes, identity, legacy rejection and revocation (readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

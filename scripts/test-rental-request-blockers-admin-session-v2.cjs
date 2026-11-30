const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let migrationReady = true;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => migrationReady });
const requests = harness.load("convex/rentalRequests.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|request-blockers";
const token = "b".repeat(64);
const scopes = ["customers:read", "rentals:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", {});
const args = { token, bookingId: booking._id };

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  assert.equal((await requests.blockingActions.handler(ctx, args)).ready, true);
  await assert.rejects(requests.blockingActions.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
  await assert.rejects(requests.blockingActions.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, args), /unauthorized/);
  for (const missing of scopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    await assert.rejects(requests.blockingActions.handler(ctx, args), /unauthorized/);
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limitedToken = hash(`limited ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limitedToken), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    await assert.rejects(requests.blockingActions.handler(ctx, { ...args, token: limitedToken }), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  migrationReady = false;
  await assert.rejects(requests.blockingActions.handler(ctx, args), /migration is not ready/);
  await assert.rejects(requests.blockingActions.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /migration is not ready/);
  migrationReady = true;
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  await assert.rejects(requests.blockingActions.handler(ctx, args), /unauthorized/);
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "disabled";
  assert.equal((await requests.blockingActions.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN })).ready, true);
  console.log("PASS request blockers scoped read: identity, scopes, legacy rejection, revocation and legacy fallback (readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

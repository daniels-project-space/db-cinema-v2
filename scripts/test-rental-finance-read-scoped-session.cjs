const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const additions = harness.load("convex/rentalAdditionState.ts");
const cancellations = harness.load("convex/cancellationRecovery.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|rental-finance-fixture";
const token = "d".repeat(64);
const scopes = ["customers:read", "rentals:read", "payments:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", { status: "confirmed" });
harness.put("rental_additions", { bookingId: booking._id, title: "Lens", securityCreationParams: { secret: "private" } });
harness.put("rental_cancellations", { bookingId: booking._id, status: "processing", receipts: [{ amountPence: 1000, status: "pending" }] });
const args = { token, bookingId: booking._id };
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2"];
const handlers = [additions.list.handler, cancellations.ownerStatus.handler];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  assert.equal((await additions.list.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN })).length, 1);
  assert.deepEqual(await additions.list.handler(ctx, { ...args, token: "wrong" }), []);
  await assert.rejects(cancellations.ownerStatus.handler(ctx, { ...args, token: "wrong" }), /unauthorized/);
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  for (const flag of flags) {
    process.env[flag] = "enabled";
    const result = await additions.list.handler(ctx, args);
    assert.equal(result[0].title, "Lens");
    assert.equal(Object.hasOwn(result[0], "securityCreationParams"), false);
    assert.equal((await cancellations.ownerStatus.handler(ctx, args)).refunds[0].amount, 10);
    for (const handler of handlers) {
      await assert.rejects(handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
      await assert.rejects(handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, args), /unauthorized/);
    }
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  for (const missing of scopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    for (const handler of handlers) await assert.rejects(handler(ctx, args), /unauthorized/);
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limited = hash(`missing ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limited), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    for (const handler of handlers) await assert.rejects(handler(ctx, { ...args, token: limited }), /unauthorized/);
  }
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  for (const handler of handlers) await assert.rejects(handler(ctx, args), /unauthorized/);
  console.log("PASS addition and cancellation scoped reads: flags, legacy, scopes, identity and revocation (readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

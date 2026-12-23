const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const { details } = harness.load("convex/rentalOperations.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|rental-details-fixture";
const token = "c".repeat(64);
const scopes = ["customers:read", "rentals:read", "verification:read", "payments:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const listing = harness.put("listings", { title: "Fixture camera", components: [] });
const booking = harness.put("bookings", { status: "confirmed", guestEmail: "fixture@example.invalid", total: 100, depositAmount: 0, stripePaymentIntentId: "pi_fixture", lineItems: [{ listingId: listing._id, title: "Fixture camera", start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1, lineTotal: 100 }] });
const args = { token, bookingId: booking._id };
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2"];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  for (const flag of flags) {
    process.env[flag] = "enabled";
    const result = await details.handler(ctx, args);
    assert.equal(result._id, booking._id);
    assert.equal(result.stripePaymentIntentId, "pi_fixture");
    await assert.rejects(details.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    await assert.rejects(details.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, args), /unauthorized/);
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  for (const missing of scopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    await assert.rejects(details.handler(ctx, args), /unauthorized/);
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
    const limited = hash(`missing ${missing}`);
    await sessions.createSession.handler(ctx, { tokenDigest: hash(limited), principalId: `admin:${hash(identity)}`, scopes: scopes.filter(scope => scope !== missing), expiresAt: Date.now() + 60_000 });
    await assert.rejects(details.handler(ctx, { ...args, token: limited }), /unauthorized/);
  }
  assert.equal((await details.handler(ctx, args)).verificationReuseNeedsReview, false);
  booking.idVerificationSource = "reused_didit";
  booking.verificationReusedFrom = "bookings:missing-source";
  assert.equal((await details.handler(ctx, args)).verificationReuseNeedsReview, true, "unverifiable reused source needs review");
  await assert.rejects(details.handler(ctx, { ...args, token: "renter-token" }), /unauthorized/, "renter cannot read admin warning");
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  await assert.rejects(details.handler(ctx, args), /unauthorized/);
  console.log("PASS rental details scoped sessions: migration flags, scopes, identity, legacy rejection and revocation (readiness mocked)");
})().catch(error => { console.error(error); process.exitCode = 1; });

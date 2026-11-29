const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => true });
const evidence = harness.load("convex/noHandoverEvidence.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|no-handover-fixture", token = "d".repeat(64);
const scopes = ["customers:read", "rentals:read", "payments:read", "verification:read"];
const dbctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", { status: "pending_verification", rmv2Revision: 3 });
const args = { token, bookingId: booking._id, requestId: "no-handover-scoped-001" };
(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED = "enabled";
  await sessions.createSession.handler(dbctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  await assert.rejects(evidence.request.handler(dbctx, { ...args, token: "legacy-fixture" }), /unauthorized/);
  for (const missing of scopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
    await assert.rejects(evidence.request.handler(dbctx, args), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  const input = await evidence.request.handler(dbctx, args);
  const now = Date.now(), response = { ...input, observedAt: now - 1000, recordedAt: now - 500, reason: "Equipment was not handed over", stockReleased: false };
  await sessions.revoke.handler(dbctx, { tokenDigest: hash(token) });
  await assert.rejects(evidence.ingest.handler(dbctx, { ...args, bookingRevision: input.bookingRevision, response }), /unauthorized/);
  assert.equal((harness.tables.get("rental_no_handover_evidence") ?? []).length, 0);
  console.log("PASS scoped observation ingestion: required scopes and revocation between fetch and ingest");
})().catch(error => { console.error(error); process.exitCode = 1; });

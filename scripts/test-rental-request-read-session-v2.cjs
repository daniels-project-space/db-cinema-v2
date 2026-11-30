const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const requests = harness.load("convex/rentalRequests.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|rental-request-fixture";
const fullToken = "a".repeat(64), customerOnly = "b".repeat(64), rentalOnly = "c".repeat(64);
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const account = harness.put("accounts", { email: "request@example.invalid" });
const booking = harness.put("bookings", { accountId: account._id, lineItems: [], status: "confirmed" });
harness.put("rental_change_requests", { bookingId: booking._id, accountId: account._id, kind: "refund", detail: "Please review my refund", status: "pending", createdAt: Date.now() });
const list = token => requests.list.handler(ctx, { token, bookingId: booking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
const blockers = token => requests.blockingActions.handler(ctx, { token, bookingId: booking._id });

(async () => {
  process.env.ADMIN_TOKEN = "legacy-request-fixture";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["customers:read", "rentals:read"] });
  for (const [token, scopes] of [[fullToken, ["customers:read", "rentals:read"]], [customerOnly, ["customers:read"]], [rentalOnly, ["rentals:read"]]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  assert.equal((await list(process.env.ADMIN_TOKEN)).page.length, 1);
  assert.equal((await blockers(process.env.ADMIN_TOKEN)).any, true);
  const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"];
  for (const flag of flags) {
    process.env[flag] = "enabled";
    for (const read of [list, blockers]) await assert.rejects(read(process.env.ADMIN_TOKEN), /migration is not ready/);
    ready = true;
    for (const read of [list, blockers]) {
      await assert.rejects(read(process.env.ADMIN_TOKEN), /unauthorized/);
      await assert.rejects(read(customerOnly), /unauthorized/);
      await assert.rejects(read(rentalOnly), /unauthorized/);
    }
    assert.equal((await list(fullToken)).page.length, 1);
    assert.equal((await blockers(fullToken)).any, true);
    ready = false;
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_CREDIT_V2 = "enabled";
  ready = true;
  await sessions.revoke.handler(ctx, { tokenDigest: hash(fullToken) });
  for (const read of [list, blockers]) await assert.rejects(read(fullToken), /unauthorized/);
  console.log("PASS rental request history and blockers enforce scoped reads across mixed V2 flags and revocation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

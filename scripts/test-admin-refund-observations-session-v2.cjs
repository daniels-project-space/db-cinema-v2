const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|refund-review-fixture";
const token = "a".repeat(64);
const limitedToken = "b".repeat(64);
const legacy = "legacy-admin-fixture";
const flags = ["ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_CUSTOMER_READ_V2"];
let ready = true;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const sessions = harness.load("convex/adminSessionsV2.ts");
const { adminUnmatched } = harness.load("convex/cancellationRefundAlerts.ts");
const db = {
  ...harness.db,
  query: table => table === "cancellation_unmatched_refund_observations"
    ? { withIndex: () => ({ order: () => ({ paginate: async () => ({ page: [{ _id: "one", refundId: "re_test", status: "pending", firstObservedAt: 1, secret: "hidden" }], isDone: true, continueCursor: "" }) }) }) }
    : harness.db.query(table),
};
const ctx = { db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const args = { token, paginationOpts: { numItems: 10, cursor: null } };

(async () => {
  process.env.ADMIN_TOKEN = legacy;
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["payments:read"] });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: ["payments:read"], expiresAt: Date.now() + 60_000 });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(limitedToken), principalId: `admin:${hash(identity)}`, scopes: ["customers:read"], expiresAt: Date.now() + 60_000 });
  for (const flag of flags) {
    process.env[flag] = "enabled";
    const page = await adminUnmatched.handler(ctx, args);
    assert.equal(page.page[0].refundId, "re_test");
    assert.equal(page.page[0].secret, undefined);
    await assert.rejects(adminUnmatched.handler(ctx, { ...args, token: legacy }), /unauthorized/);
    await assert.rejects(adminUnmatched.handler(ctx, { ...args, token: limitedToken }), /unauthorized/);
    await assert.rejects(adminUnmatched.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, args), /unauthorized/);
    ready = false;
    await assert.rejects(adminUnmatched.handler(ctx, args), /migration is not ready/);
    ready = true;
    delete process.env[flag];
  }
  await assert.rejects(adminUnmatched.handler(ctx, args), /unauthorized/);
  assert.equal((await adminUnmatched.handler(ctx, { ...args, token: legacy })).page.length, 1);
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = "enabled";
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  await assert.rejects(adminUnmatched.handler(ctx, args), /unauthorized/);
  console.log("PASS refund observations: scoped V2 reads, legacy parity, readiness, identity and revocation");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { webcrypto, createHash } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("../adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const state = harness.load("convex/rentalPriceState.ts");
const payments = harness.load("convex/rentalPricePayments.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|price-fixture", readToken = "a".repeat(64), writeToken = "b".repeat(64);
const readScopes = ["customers:read", "rentals:read", "payments:read"];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const booking = harness.put("bookings", { status: "active" });
const base = { bookingId: booking._id, requestId: "price-fixture-012345", newTotal: 10, expectedSnapshot: "fixture", confirmed: false };
const readers = [
  ["preview", base], ["list", { ...base, admin: true }],
  ["adminHistory", { ...base, paginationOpts: { numItems: 0, cursor: null } }],
  ["adminOrphanRefunds", { status: "refund_review", paginationOpts: { numItems: 0, cursor: null } }],
];
const actions = ["decrease", "withdraw", "resumeReview"];

(async () => {
  process.env.ADMIN_TOKEN = "legacy-fixture";
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: [...readScopes, "payments:write"] });
  for (const [token, scopes] of [[readToken, readScopes], [writeToken, ["payments:write"]]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  const actionCtx = { ...ctx, runMutation: async (ref, args) => {
    assert.equal(ref, "rentalPriceState.authorizeAdminWrite");
    return state.authorizeAdminWrite.handler(ctx, args);
  } };
  for (const [name, args] of readers) await assert.rejects(state[name].handler(ctx, { ...args, token: "legacy-fixture" }), /migration is not ready/);
  await assert.rejects(state.propose.handler(ctx, { ...base, token: "legacy-fixture" }), /migration is not ready/);
  for (const name of actions) await assert.rejects(payments[name].handler(actionCtx, { ...base, id: "fixture", token: "legacy-fixture" }), /migration is not ready/);
  ready = true;
  for (const [name, args] of readers) {
    await assert.rejects(state[name].handler(ctx, { ...args, token: "legacy-fixture" }), /unauthorized/);
    await assert.rejects(state[name].handler(ctx, { ...args, token: writeToken }), /unauthorized/);
  }
  await assert.rejects(state.adminHistory.handler(ctx, { ...base, token: readToken, paginationOpts: { numItems: 0, cursor: null } }), /page size/);
  await assert.rejects(state.propose.handler(ctx, { ...base, token: readToken }), /unauthorized/);
  await assert.rejects(state.propose.handler(ctx, { ...base, token: writeToken }), /Review and confirm/);
  for (const name of actions) {
    await assert.rejects(payments[name].handler(actionCtx, { ...base, id: "fixture", token: readToken }), /unauthorized/);
    await assert.rejects(payments[name].handler(actionCtx, { ...base, id: "fixture", token: "legacy-fixture" }), /unauthorized/);
  }
  await assert.rejects(payments.decrease.handler(actionCtx, { ...base, token: writeToken }), /Review and confirm/);
  await assert.rejects(payments.resumeReview.handler(actionCtx, { ...base, id: "fixture", token: writeToken }), /Confirm resuming/);
  const foreign = { ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "different" }) } };
  await assert.rejects(state.propose.handler(foreign, { ...base, token: writeToken }), /unauthorized/);
  await sessions.revoke.handler(ctx, { tokenDigest: hash(readToken) });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(writeToken) });
  await assert.rejects(state.adminHistory.handler(ctx, { ...base, token: readToken, paginationOpts: { numItems: 0, cursor: null } }), /unauthorized/);
  await assert.rejects(state.propose.handler(ctx, { ...base, token: writeToken }), /unauthorized/);
  console.log("PASS price finance V2: read/write scopes, mixed migration, identity, revocation and action parity.");
})().catch(error => { console.error(error); process.exitCode = 1; });

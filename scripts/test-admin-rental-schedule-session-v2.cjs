const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const hash = value => createHash("sha256").update(value).digest("hex");
const identity = "https://identity.example|schedule-fixture";
const readToken = "a".repeat(64), writeToken = "b".repeat(64), financeToken = "c".repeat(64), legacy = "schedule-legacy-fixture";
const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"];
let ready = true;
const access = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const operations = harness.load("convex/rentalOperations.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const readCases = [
  ["previewReschedule", { bookingId: "missing", start: 0, reason: "fixture" }, /Rental|not found|undefined/i],
  ["previewHandoverTimes", { bookingId: "missing", lineIndexes: [0], kind: "pickup", time: "10:00", reason: "fixture" }, null],
  ["equipmentCatalog", { search: "x" }, null],
];
const writeCases = [
  ["changePickupTime", { requestId: "bad", bookingId: "missing", expectedSnapshot: "x", reason: "fixture" }, /Invalid change request/],
  ["changeHandoverTimes", { requestId: "bad", bookingId: "missing", expectedSnapshot: "x", reason: "fixture" }, /Invalid change request/],
  ["reschedule", { bookingId: "missing", start: 0, reason: "fixture" }, /Review the current rental/],
  ["removeItem", { bookingId: "missing" }, /Standalone item removal is disabled/],
];

(async () => {
  process.env.ADMIN_TOKEN = legacy;
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["rentals:read", "rentals:write", "payments:read"] });
  for (const [token, scopes] of [[readToken, ["rentals:read"]], [writeToken, ["rentals:write"]], [financeToken, ["rentals:read", "payments:read"]]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60000 });
  for (const flag of flags) {
    process.env[flag] = "enabled";
    ready = false;
    for (const [name, args] of [...readCases, ...writeCases])
      await assert.rejects(operations[name].handler(ctx, { ...args, token: legacy }), /migration is not ready/);
    ready = true;
    for (const [name, args] of readCases) {
      for (const token of [legacy, writeToken]) await assert.rejects(operations[name].handler(ctx, { ...args, token }), /unauthorized/i);
      if (name === "previewReschedule") {
        await assert.rejects(operations[name].handler(ctx, { ...args, token: readToken }), /unauthorized/i);
        assert.equal((await operations[name].handler(ctx, { ...args, token: financeToken })).ok, false);
      }
      else await operations[name].handler(ctx, { ...args, token: readToken });
    }
    for (const [name, args, expected] of writeCases) {
      for (const token of [legacy, readToken]) await assert.rejects(operations[name].handler(ctx, { ...args, token }), /unauthorized/i);
      await assert.rejects(operations[name].handler(ctx, { ...args, token: writeToken }), expected);
    }
    await assert.rejects(operations.previewHandoverTimes.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, { ...readCases[1][1], token: readToken }), /unauthorized/i);
    delete process.env[flag];
  }
  assert.equal((await operations.previewHandoverTimes.handler(ctx, { ...readCases[1][1], token: legacy })).ok, false);
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  await sessions.revoke.handler(ctx, { tokenDigest: hash(readToken) });
  await sessions.revoke.handler(ctx, { tokenDigest: hash(writeToken) });
  await assert.rejects(operations.previewHandoverTimes.handler(ctx, { ...readCases[1][1], token: readToken }), /unauthorized/i);
  await assert.rejects(operations.reschedule.handler(ctx, { ...writeCases[2][1], token: writeToken }), /unauthorized/i);
  console.log("PASS rental schedule: mixed-mode scope, identity, revocation and legacy parity");
})().catch(error => { console.error(error); process.exitCode = 1; });

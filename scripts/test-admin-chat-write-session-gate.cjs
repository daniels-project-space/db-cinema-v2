const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let ready = false;
setMock("./adminAccountSessionV2", {
  adminSessionMigrationReady: () => ready,
  assertCustomerReadSession: async (_ctx, token) => {
    if (token !== "read-session" && token !== "write-session") throw Error("unauthorized session");
  },
  assertCustomerWriteSession: async (_ctx, token) => {
    if (token !== "write-session") throw Error("unauthorized session");
  },
});
const chat = load("convex/rentalChat.ts");
const saved = Object.fromEntries(["ADMIN_TOKEN", "ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2"].map(key => [key, process.env[key]]));
process.env.ADMIN_TOKEN = "legacy-admin-fixture";
const ctx = { db: {
  insert: async table => { if (table !== "admin_audit_log") throw Error("unexpected write"); },
  get: async () => { throw Error("authorized operation reached"); },
} };
const scope = { admin: true, accountId: "account-fixture" };
const operations = [
  ["beginSendAttempt", { ...scope, textDigest: "a".repeat(64), proposedRequestId: "request-id-12345678" }],
  ["reconcileScopeSendAttempt", { ...scope, requestId: "request-id-12345678" }],
  ["ackSendAttempt", { ...scope, requestId: "request-id-12345678" }],
  ["reconcileSendAttempt", { ...scope, requestId: "request-id-12345678" }],
  ["sendOwner", { accountId: scope.accountId, text: "Hello" }],
  ["markRead", { ...scope, through: "message-fixture" }],
  ["setHandler", { accountId: scope.accountId, gaffer: false }],
];

(async () => {
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  delete process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2;
  for (const [name, args] of operations) {
    await assert.rejects(chat[name].handler(ctx, { ...args, token: "renter" }), /unauthorized/, name);
    await assert.rejects(chat[name].handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /authorized operation reached/, name);
  }
  for (const flag of ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2"]) {
    process.env[flag] = "enabled";
    ready = false;
    for (const [name, args] of operations) {
      await assert.rejects(chat[name].handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /migration is not ready/, name);
    }
    ready = true;
    for (const [name, args] of operations) {
      for (const token of [process.env.ADMIN_TOKEN, "read-session", "renter"]) {
        await assert.rejects(chat[name].handler(ctx, { ...args, token }), /unauthorized session/, name);
      }
      await assert.rejects(chat[name].handler(ctx, { ...args, token: "write-session" }), /authorized operation reached/, name);
    }
    delete process.env[flag];
  }
  console.log("Admin chat writes: all send and recovery paths enforce scoped sessions during migration.");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

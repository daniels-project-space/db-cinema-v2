const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");
let ready = false;
let sessionCalls = 0;
setMock("./adminAccountSessionV2", {
  adminSessionMigrationReady: () => ready,
  assertCustomerReadSession: async (_ctx, token) => {
    sessionCalls++;
    if (token !== "scoped-session-fixture") throw Error("unauthorized session");
  },
});
const chat = load("convex/rentalChat.ts");
const previousToken = process.env.ADMIN_TOKEN;
const previousFlag = process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
process.env.ADMIN_TOKEN = "legacy-admin-fixture";
const ctx = { db: { normalizeId(table, id) { return table === "bookings" && id === "booking-fixture" ? id : null; }, query() { throw Error("authorized read reached"); }, get() { throw Error("authorized read reached"); } } };
const paginationOpts = { numItems: 10, cursor: null };
const cases = [
  ["adminInbox", {}],
  ["messages", { admin: true, accountId: "account-fixture", paginationOpts }],
  ["adminPage", { paginationOpts }],
  ["unreadTotals", { admin: true }],
  ["getGeneralConversation", { accountId: "account-fixture" }],
  ["generalOwnerPage", { paginationOpts }],
  ["getConversation", { admin: true, bookingId: "booking-fixture" }],
  ["unreadBreakdown", { admin: true }],
];

(async () => {
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  for (const [name, args] of cases) {
    await chat[name].handler(ctx, { ...args, token: "renter-fixture" });
    await assert.rejects(chat[name].handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /authorized read reached/, `${name}: legacy admin reaches its read`);
  }
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  for (const [name, args] of cases) {
    for (const token of [process.env.ADMIN_TOKEN, "renter-fixture"]) {
      await assert.rejects(chat[name].handler(ctx, { ...args, token }), /migration is not ready/, `${name}: session migration fails closed`);
    }
  }
  ready = true;
  for (const [name, args] of cases) {
    await assert.rejects(chat[name].handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized session/, `${name}: legacy token is not a scoped session`);
    await assert.rejects(chat[name].handler(ctx, { ...args, token: "scoped-session-fixture" }), /authorized read reached/, `${name}: scoped session reaches its read`);
  }
  assert.equal(sessionCalls, cases.length * 2);
  console.log("Admin chat reads: legacy authorization and staged migration fail-closed parity passed.");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (previousToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = previousToken;
  if (previousFlag === undefined) delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2; else process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = previousFlag;
});

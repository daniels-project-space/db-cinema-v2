/** Lost credit responses must not create duplicate credits after reload. */
const assert = require("node:assert/strict");
const { load, db, put, docs, setMock } = require("./lib/rentalTestHarness.cjs");
setMock("./adminAuth", {
  assertAdmin: async (_ctx, token) => { if (token !== "admin") throw Error("unauthorized"); },
  checkAdminToken: token => token === "admin",
});
const credits = load("convex/accountCredits.ts");
const account = put("accounts", { email: "renter@example.invalid" });
const ctx = { db, scheduler: { runAfter: async () => {} } };
const base = { token: "admin", accountId: account._id, requestId: "credit-attempt-12345678", expectedRevision: 0 };
(async () => {
  await assert.rejects(() => credits.resolveItemCreditAttempt.handler(ctx, { ...base, token: "bad" }), /unauthorized/);
  assert.deepEqual(await credits.resolveItemCreditAttempt.handler(ctx, base), { state: "closed" });
  await assert.rejects(() => credits.grantAdmin.handler(ctx, {
    token: "admin", accountId: account._id, requestId: base.requestId, expectedRevision: 0, amount: 10, reason: "Test credit",
  }), /Credits changed/, "A delayed grant cannot execute after recovery closes it");
  assert.deepEqual(await credits.resolveItemCreditAttempt.handler(ctx, base), { state: "closed" }, "Closing is idempotent");
  const receipt = put("credit_issues", { accountId: account._id, requestId: "credit-issued-12345678",
    bookingId: "bookings-test", lineAllocation: { lineIndex: 0 }, amountPence: 1200, creditId: "credits-test" });
  assert.deepEqual(await credits.resolveItemCreditAttempt.handler(ctx, { ...base, requestId: receipt.requestId }),
    { state: "issued", amount: 12 }, "Recorded credit is reported without a second grant");
  const other = put("accounts", { email: "other@example.invalid" });
  await assert.rejects(() => credits.resolveItemCreditAttempt.handler(ctx, { ...base, accountId: other._id, requestId: receipt.requestId }), /another operation/);
  assert.equal(docs.get(receipt._id).amountPence, 1200);
  const storage = new Map();
  global.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  const marker = load("src/lib/itemCreditAttemptMarker.ts");
  const entry = { requestId: base.requestId, accountId: account._id, revision: 0 };
  marker.writeItemCreditMarker("booking", entry);
  assert.deepEqual(marker.readItemCreditMarker("booking"), entry);
  assert.throws(() => marker.writeItemCreditMarker("booking", entry), /already needs checking/);
  assert.throws(() => marker.clearItemCreditMarker("booking", "different"), /changed/);
  marker.clearItemCreditMarker("booking", entry.requestId);
  assert.equal(marker.readItemCreditMarker("booking"), null);
  console.log("Item credit recovery fencing and durable markers passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });

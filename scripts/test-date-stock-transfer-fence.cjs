const assert = require("node:assert/strict");
const { load, put, db, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "date-move-fixture";
const { hasBlockingRentalOperation } = load("convex/lib/rentalOperationFence.ts");
const bookings = load("convex/bookings.ts");
const activeDateStockTransferId = "date-move-1";
assert.equal(hasBlockingRentalOperation({ activeDateStockTransferId }), true);
assert.equal(hasBlockingRentalOperation({ activeDateStockTransferId }, { ownDateStockTransferId: "another-move" }), true);
assert.equal(hasBlockingRentalOperation({ activeDateStockTransferId }, { ownDateStockTransferId: activeDateStockTransferId }), false);
assert.equal(hasBlockingRentalOperation({ activeDateStockTransferId, activePriceAdjustmentId: "price" }, { ownDateStockTransferId: activeDateStockTransferId }), true);
assert.equal(hasBlockingRentalOperation({ status: "confirmed" }), false);

(async () => {
  const booking = put("bookings", { status: "confirmed", lineItems: [], activeDateStockTransferId });
  const bookingId = booking._id;
  const stock = put("reservations", { bookingId, status: "confirmed", source: "site", start: 10, end: 15, qty: 1 });
  const ctx = { db, scheduler: { runAfter: async () => assert.fail("A blocked operation scheduled a side effect") } };
  const prior = JSON.stringify({ booking, stock });
  const blocked = /date change is still syncing stock/;
  await assert.rejects(bookings.adminSetStatus.handler(ctx, { token: "date-move-fixture", bookingId, status: "active" }), blocked);
  await assert.rejects(bookings.beginReturnDecision.handler(ctx, { bookingId, actualReturnedAt: Date.now(), damageKept: 0, chargeLate: false }), blocked);
  await assert.rejects(bookings.markReturnedStatus.handler(ctx, { bookingId }), blocked);
  await assert.rejects(bookings.prepareCancellation.handler(ctx, { bookingId, expectedAccountId: null }), blocked);
  await assert.rejects(bookings._finalizeCancellation.handler(ctx, { bookingId, mode: "none", refundAmount: 0, creditAmount: 0, currency: "GBP" }), blocked);
  assert.equal(JSON.stringify({ booking, stock }), prior);
  assert.equal((tables.get("messages") ?? []).length, 0);
  console.log("PASS phased date stock handoff blocks conflicting pickup, return and cancellation writers.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

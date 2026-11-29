const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const state = load("convex/rentalSwapState.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const account = put("accounts", { email: "fence@example.invalid" });
put("sessions", { accountId: account._id, token: "fence-renter", expiresAt: Date.now() + 60_000 });
const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1 });

function fixture(properties) {
  const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed" });
  const swap = put("rental_item_swaps", { bookingId: booking._id, accountId: account._id, quote: { deltaPence: 1000 }, ...properties });
  booking.activeItemSwapId = swap._id;
  const reservation = put("reservations", { bookingId: booking._id, status: "hold", externalRef: `swap:${swap._id}` });
  return { booking, swap, reservation };
}

(async () => {
  const now = Date.now();
  const cases = [
    { name: "close", row: fixture({ status: "awaiting_acceptance" }), args: row => ({ id: row.swap._id, status: "withdrawn" }) },
    { name: "customerDecline", row: fixture({ status: "awaiting_acceptance", expiresAt: now + 60_000 }), args: row => ({ token: "fence-renter", id: row.swap._id }) },
    { name: "closeAcceptedWithoutPayment", row: fixture({ status: "review", acceptedAt: now, paymentSessionState: "not_started" }), args: row => ({ id: row.swap._id }) },
    { name: "finalizeAsyncPaymentFailure", row: fixture({ status: "review", asyncPaymentFailureAt: now, sessionId: "cs_fixture" }), args: row => ({ id: row.swap._id, evidence: { sessionId: "cs_fixture", sessionStatus: "complete", paymentStatus: "unpaid", paymentIntentId: "pi_fixture", paymentIntentStatus: "canceled", amountPence: 1000, amountReceivedPence: 0, currency: "gbp", checkedAt: now } }) },
  ];
  for (const entry of cases) {
    await assert.rejects(state[entry.name].handler(ctx, entry.args(entry.row)), /recovery is in progress/, `${entry.name} respects the locked stock fence`);
    assert.equal(entry.row.reservation.status, "hold", `${entry.name} cannot release held stock while locked`);
    assert.equal(entry.row.booking.activeItemSwapId, entry.row.swap._id, `${entry.name} preserves the original rental fence`);
  }
  fence.state = "open";
  for (const entry of cases) {
    await state[entry.name].handler(ctx, entry.args(entry.row));
    assert.equal(entry.row.reservation.status, "cancelled", `${entry.name} releases its hold when open`);
    assert.equal(entry.row.booking.activeItemSwapId, undefined, `${entry.name} releases the rental fence when open`);
  }
  console.log("PASS all equipment-swap close paths preserve holds while the stock fence is locked and resume when open.");
})().catch(error => { console.error(error); process.exitCode = 1; });

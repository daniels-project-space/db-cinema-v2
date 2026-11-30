const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const draftCredit = load("convex/lib/rentalDraftCredit.ts");
setMock("./lib/rentalDraftCredit", { ...draftCredit, draftReplacementNeedsCreditReview: () => true });
const state = load("convex/rentalAdditionState.ts");
const { reservationOccupancy } = load("convex/lib/reservationOccupancy.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1 });
const now = Date.now();

function fixture(sessionId, fields = {}) {
  const booking = put("bookings", { status: "pending_payment", stripeCheckoutSessionId: sessionId, lineItems: [], subtotal: 0, total: 0, creditApplied: 10 });
  const addition = put("rental_additions", { bookingId: booking._id, draftReplacement: true, sessionId, status: "awaiting_payment", lineTotal: 10, securityCharge: 0, ...fields });
  booking.activeAdditionId = addition._id;
  const hold = put("reservations", { bookingId: booking._id, source: "site", status: "hold", start: now, end: now + 3_600_000, endExclusive: true, qty: 1 });
  return { booking, addition, hold };
}

(async () => {
  const paid = fixture("cs_paid");
  const zero = fixture("cs_zero", { membershipCheckoutId: "membership-fixture", cardDuePence: 0 });
  const review = fixture("cs_review", { cardDuePence: 1000, paymentIntentId: "pi_review", cardPaidPence: 1000 });
  const cases = [
    { row: paid, fn: state.markPaid, args: { id: paid.addition._id, paymentIntentId: "pi_paid", amountPence: 1000, receiptSessionId: "cs_paid" } },
    { row: zero, fn: state.markZeroDraftReceipt, args: { id: zero.addition._id, sessionId: "cs_zero" } },
    { row: review, fn: state.markPaidDraftCreditReview, args: { id: review.addition._id, sessionId: "cs_review", paymentIntentId: "pi_review", amountTotalPence: 1000, paymentStatus: "paid" } },
  ];
  for (const entry of cases) {
    assert.equal(await reservationOccupancy(ctx, entry.row.hold), null);
    await assert.rejects(entry.fn.handler(ctx, entry.args), /recovery is in progress/);
    assert.equal(await reservationOccupancy(ctx, entry.row.hold), null, "Locked payment receipt cannot change physical occupancy");
  }
  fence.state = "open";
  for (const entry of cases) {
    await entry.fn.handler(ctx, entry.args);
    assert.ok(await reservationOccupancy(ctx, entry.row.hold), "The verified draft receipt reserves the original stock once unlocked");
  }
  console.log("PASS paid, zero-due and credit-review draft receipts respect the stock fence and occupancy.");
})().catch(error => { console.error(error); process.exitCode = 1; });

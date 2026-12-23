const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { bookingRentalRevenueBreakdown, bookingRentalCashLedger } = load("convex/lib/rentalRevenue.ts");

const account = put("accounts", { email: "membership-ledger@example.invalid" });
const paidAt = Date.UTC(2025, 10, 12, 12);
const makeBooking = (overrides) => put("bookings", {
  accountId: account._id, status: "confirmed", currency: "GBP", depositAmount: 0,
  membershipCheckoutId: "membership-checkout-fixture", checkoutPaymentStatus: "paid",
  checkoutPaymentCurrency: "GBP", ...overrides,
});
const mixed = makeBooking({
  total: 70, creditApplied: 30, checkoutCreditState: "spent",
  rentalPaidPence: 7000, checkoutPaymentAmountPence: 9000,
  stripePaymentIntentId: "pi_mixed_membership", stripeCheckoutSessionId: "cs_mixed_membership",
});
put("rental_checkout_payment_receipts", {
  bookingId: mixed._id, paymentIntentId: mixed.stripePaymentIntentId, sessionId: mixed.stripeCheckoutSessionId,
  amountPence: 9000, currency: "GBP", livemode: false, eventId: "evt_mixed_membership", succeededAt: paidAt,
});
const creditOnly = makeBooking({
  total: 0, creditApplied: 100, checkoutCreditState: "spent",
  rentalPaidPence: 0, checkoutPaymentAmountPence: 1900,
  stripePaymentIntentId: "pi_membership_only", stripeCheckoutSessionId: "cs_membership_only",
});
(async () => {
  assert.deepEqual(await bookingRentalRevenueBreakdown({ db }, mixed), { complete: true, cashPence: 7000, creditPence: 3000 });
  const ledger = await bookingRentalCashLedger({ db }, mixed);
  assert.equal(ledger.complete, true);
  assert.deepEqual(ledger.events.map(({ amountPence, occurredAt }) => [amountPence, occurredAt]), [[7000, paidAt]],
    "The provider receipt dates only the rental share of a combined checkout");
  assert.deepEqual(await bookingRentalRevenueBreakdown({ db }, creditOnly), { complete: true, cashPence: 0, creditPence: 10000 });
  const creditLedger = await bookingRentalCashLedger({ db }, creditOnly);
  assert.equal(creditLedger.complete, true);
  assert.deepEqual(creditLedger.events, [], "A membership-only card payment is not rental revenue");
  mixed.rentalPaidPence = 9001;
  assert.deepEqual(await bookingRentalRevenueBreakdown({ db }, mixed), { complete: false });
  delete mixed.rentalPaidPence;
  assert.deepEqual(await bookingRentalRevenueBreakdown({ db }, mixed), { complete: false });
  console.log("PASS combined membership checkout separates rental cash, credit and membership fees");
})().catch(error => { console.error(error); process.exitCode = 1; });

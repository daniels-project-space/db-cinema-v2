const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');

process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const now = Date.UTC(2031, 4, 15, 12);
const paidAt = now - 86_400_000;
const account = put('accounts', { email: 'partial-credit@example.invalid' });
const cancelled = put('bookings', {
  _creationTime: paidAt - 1,
  checkoutPaidAt: paidAt,
  accountId: account._id,
  status: 'cancelled',
  currency: 'GBP',
  total: 100,
  depositAmount: 0,
  stripePaymentIntentId: 'pi_original_cancellation',
  checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP',
  checkoutPaymentAmountPence: 10_000,
  cancellationDecision: { quote: { mode: 'credit', refundAmount: 0, creditAmount: 130, bonusCreditAmount: 30 } },
});
const credit = put('credits', {
  accountId: account._id,
  kind: 'refund',
  amount: 130,
  remaining: 0,
  currency: 'GBP',
});
put('rental_cancellations', {
  bookingId: cancelled._id,
  accountId: account._id,
  status: 'succeeded',
  receipts: [],
});
put('credit_issues', {
  requestId: `rental-cancellation-${cancelled._id}`,
  bookingId: cancelled._id,
  accountId: account._id,
  creditId: credit._id,
  amountPence: 13_000,
});

const partialSpend = put('bookings', {
  _creationTime: paidAt,
  checkoutPaidAt: paidAt + 1,
  accountId: account._id,
  status: 'returned',
  currency: 'GBP',
  total: 100,
  depositAmount: 0,
  stripePaymentIntentId: 'pi_partial_redemption',
  checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP',
  checkoutPaymentAmountPence: 6_000,
  checkoutCreditState: 'spent',
  creditApplied: 40,
  creditAllocations: [{ creditId: credit._id, amount: 40, kind: 'refund' }],
});
put('bookings', {
  _creationTime: paidAt,
  checkoutPaidAt: paidAt + 2,
  accountId: account._id,
  status: 'returned',
  currency: 'GBP',
  total: 90,
  depositAmount: 0,
  checkoutPaymentStatus: 'no_payment_required',
  checkoutPaymentCurrency: 'GBP',
  checkoutPaymentAmountPence: 0,
  checkoutCreditState: 'spent',
  creditApplied: 90,
  creditAllocations: [{ creditId: credit._id, amount: 90, kind: 'refund' }],
});

const ctx = { db };
async function panels() { return analytics.dashboardPanels.handler(ctx, { token: 'fixture-owner', now }); }

(async () => {
  const result = await panels();
  assert.equal(result.receiptsAvailable, true);
  assert.equal(result.totalPence, 16_000,
    'Original £100 remains cash revenue; only the £60 card top-up adds cash after partial credit spend');
  assert.equal(result.cashTotalPence, 16_000,
    'Redeeming £40 then £90 account credit does not count the original payment again');
  assert.equal(result.creditTotalPence, 13_000,
    'Actual partial and full credit redemption is reported separately from cash');
  assert.equal(partialSpend.checkoutPaymentAmountPence, 6_000);
  console.log('PASS cancellation credit partial/full redemption stays separate from card cash revenue');
})().catch(error => { console.error(error); process.exitCode = 1; });

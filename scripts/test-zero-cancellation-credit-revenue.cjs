const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');

const account = put('accounts', { email: 'zero-credit@example.invalid' });
const booking = put('bookings', {
  accountId: account._id, status: 'cancelled', currency: 'GBP', total: 100, depositAmount: 0,
  stripePaymentIntentId: 'pi_zero_credit', checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000,
  cancellationDecision: { quote: { mode: 'credit', refundAmount: 0, creditAmount: 0 } },
});
const job = put('rental_cancellations', { bookingId: booking._id, accountId: account._id, status: 'succeeded', receipts: [] });
const context = { db };

(async () => {
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: false }, 'A zero-credit quote cannot account for an unrefunded £100 payment');
  put('rental_refunds', { bookingId: booking._id, status: 'succeeded', amountPence: 10000, stripeRefundId: 're_prior_full', allocations: [{ paymentIntentId: 'pi_zero_credit', amountPence: 10000 }] });
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: true, cashPence: 0, creditPence: 0 }, 'Previously refunded cash leaves no amount to convert into credit');
  job.status = 'processing';
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: false });
  job.status = 'succeeded';
  job.accountId = 'accounts:other';
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: false });
  job.accountId = account._id;
  job.receipts = [{ status: 'succeeded', amountPence: 100 }];
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: false });
  job.receipts = [];
  put('credit_issues', { requestId: `rental-cancellation-${booking._id}`, bookingId: booking._id, accountId: account._id, amountPence: 1 });
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, booking), { complete: false });
  console.log('PASS zero-value cancellation credit revenue evidence');
})().catch(error => { console.error(error); process.exitCode = 1; });

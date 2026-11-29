const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');
const account = put('accounts', { email: 'revenue@example.invalid' });
const booking = put('bookings', {
  accountId: account._id, status: 'cancelled', total: 150, depositAmount: 50,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 15000,
  stripePaymentIntentId: 'pi_revenue',
  cancellationDecision: { quote: { mode: 'credit', refundAmount: 50, creditAmount: 100, sourceVersion: 2,
    allocations: [{ paymentIntentId: 'pi_revenue', amountPence: 5000 }] } },
});
const job = put('rental_cancellations', { bookingId: booking._id, accountId: account._id, status: 'succeeded',
  receipts: [{ paymentIntentId: 'pi_revenue', amountPence: 5000, status: 'succeeded', stripeRefundId: 're_security' }] });
const issue = put('credit_issues', { requestId: `rental-cancellation-${booking._id}`, bookingId: booking._id,
  accountId: account._id, amountPence: 10000 });
const revenue = () => bookingRentalRevenueBreakdown({ db }, booking);
(async () => {
  assert.deepEqual(await revenue(), { complete: true, cashPence: 10000, creditPence: 0 }, 'Security return does not reduce retained rental cash');
  issue.amountPence = 9900;
  booking.cancellationDecision.quote.creditAmount = 99;
  assert.deepEqual(await revenue(), { complete: false }, 'Credit issuance cannot hide missing provider cash');
  issue.amountPence = 10000;
  booking.cancellationDecision.quote.creditAmount = 100;
  job.receipts[0].status = 'pending';
  assert.deepEqual(await revenue(), { complete: false }, 'Unsettled security returns are not reported as final');
  job.receipts[0].status = 'succeeded';
  job.receipts[0].stripeRefundId = '';
  assert.deepEqual(await revenue(), { complete: false }, 'Provider refund evidence is required');
  job.receipts[0].stripeRefundId = 're_security';
  job.receipts[0].amountPence = 5100;
  assert.deepEqual(await revenue(), { complete: false }, 'Cancellation receipt must match its frozen allocation');
  job.receipts[0].amountPence = 5000;
  const prior = put('rental_refunds', { bookingId: booking._id, status: 'succeeded', amountPence: 2000,
    allocations: [{ paymentIntentId: 'pi_revenue', amountPence: 2000 }],
    parts: [{ paymentIntentId: 'pi_revenue', amountPence: 2000, status: 'succeeded', stripeRefundId: 're_prior' }] });
  issue.amountPence = 8000;
  booking.cancellationDecision.quote.creditAmount = 80;
  assert.deepEqual(await revenue(), { complete: true, cashPence: 8000, creditPence: 0 }, 'Prior rental refund reduces cash independently of the security return');
  job.receipts[0].stripeRefundId = 're_prior';
  assert.deepEqual(await revenue(), { complete: false }, 'A provider refund cannot be counted twice');
  job.receipts[0].stripeRefundId = 're_security';
  booking.cancellationDecision.quote = { mode: 'refund', refundAmount: 150, creditAmount: 0, sourceVersion: 2,
    allocations: [{ paymentIntentId: 'pi_revenue', amountPence: 15000 }] };
  job.receipts[0].amountPence = 15000;
  issue.amountPence = 0;
  issue.requestId = 'not-this-booking';
  assert.deepEqual(await revenue(), { complete: false }, 'Cancellation cannot refund rental cash already refunded');
  booking.cancellationDecision.quote.refundAmount = 130;
  booking.cancellationDecision.quote.allocations[0].amountPence = 13000;
  job.receipts[0].amountPence = 13000;
  assert.deepEqual(await revenue(), { complete: true, cashPence: 0, creditPence: 0 }, 'Full cash refund removes rental cash but not security twice');
  booking.cancellationDecision.quote.sourceVersion = 1;
  assert.deepEqual(await revenue(), { complete: false }, 'Legacy refund allocation is not assumed to include all sources');
  console.log('PASS cancellation cash and refundable-security revenue');
})().catch(error => { console.error(error); process.exitCode = 1; });

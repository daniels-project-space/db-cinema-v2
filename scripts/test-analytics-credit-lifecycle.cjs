const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const cancellationRecovery = load('convex/cancellationRecovery.ts');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');
const now = Date.UTC(2030, 5, 15, 12);
const account = put('accounts', { email: 'fixture@example.invalid' });
const paidAt = now - 86400000;
const booking = put('bookings', {
  _creationTime: paidAt - 1, checkoutPaidAt: paidAt, accountId: account._id,
  status: 'cancelled', currency: 'GBP', total: 100, depositAmount: 0,
  stripePaymentIntentId: 'pi_original', checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000,
  cancellationDecision: { kind: 'store_credit', quote: { mode: 'credit', refundAmount: 0, creditAmount: 100 } },
});
const credit = put('credits', { accountId: account._id, kind: 'refund', amount: 100, remaining: 0, currency: 'GBP' });
const job = put('rental_cancellations', { bookingId: booking._id, accountId: account._id, status: 'processing', generation: 1, receipts: [] });
const issue = put('credit_issues', { requestId: `rental-cancellation-${booking._id}`, bookingId: booking._id, accountId: account._id, creditId: credit._id, amountPence: 10000 });
put('bookings', {
  _creationTime: paidAt, checkoutPaidAt: paidAt + 1, accountId: account._id,
  status: 'returned', currency: 'GBP', total: 100, depositAmount: 0,
  checkoutPaymentStatus: 'no_payment_required', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 0,
  checkoutCreditState: 'spent', creditApplied: 100, creditAllocations: [{ creditId: credit._id, amount: 100, kind: 'refund' }],
});
const bonus = put('credits', { accountId: account._id, kind: 'earned', amount: 30, remaining: 0, currency: 'GBP' });
put('bookings', {
  _creationTime: paidAt, checkoutPaidAt: paidAt + 2, accountId: account._id,
  status: 'returned', currency: 'GBP', total: 30, depositAmount: 0,
  checkoutPaymentStatus: 'no_payment_required', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 0,
  checkoutCreditState: 'spent', creditApplied: 30, creditAllocations: [{ creditId: bonus._id, amount: 30, kind: 'earned' }],
});
const scheduled = [];
const context = { db: { ...db, get: async id => { const row = await db.get(id); return row ? structuredClone(row) : null; } }, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
async function panels() { return analytics.dashboardPanels.handler(context, { token: 'fixture-owner', now }); }
(async () => {
  let result = await panels();
  assert.equal(result.receiptsAvailable, false, 'A cancellation remains incomplete until its settlement job succeeds');
  await cancellationRecovery.finishAttempt.handler(context, { id: job._id, generation: 1, complete: true });
  assert.equal(job.status, 'succeeded');
  assert.equal(booking.rmv2SyncStatus, 'pending');
  assert.equal(booking.rmv2Revision, 1);
  assert(scheduled.some(([, target, args]) => target === 'rmv2_webhook.push' && args.bookingId === booking._id), 'Successful cancellation schedules the updated Manager projection');
  assert(!scheduled.some(([, target]) => target === 'rentalChatReminders.recover'), 'Settlement-only updates do not reset reminder plans');
  await cancellationRecovery.finishAttempt.handler(context, { id: job._id, generation: 1, complete: true });
  assert.equal(booking.rmv2Revision, 1, 'A replay does not enqueue a duplicate Manager revision');
  await cancellationRecovery.finishAttempt.handler(context, { id: job._id, generation: 1, complete: false });
  assert.equal(booking.rmv2Revision, 2, 'A reopened settlement invalidates the previously complete projection');
  assert.equal((await panels()).receiptsAvailable, false);
  await cancellationRecovery.finishAttempt.handler(context, { id: job._id, generation: 1, complete: true });
  assert.equal(booking.rmv2Revision, 3, 'A later success publishes the complete projection again');
  result = await panels();
  assert.equal(result.receiptsAvailable, true);
  assert.equal(result.totalPence, 10000, 'Converted and later redeemed cash is counted once, while bonus credit adds no cash');
  assert.equal(result.creditTotalPence, 13000, 'Credit usage remains available separately');
  issue.amountPence = 9999;
  result = await panels();
  assert.equal(result.receiptsAvailable, false, 'A cancellation with incomplete issuance evidence cannot report a guessed total');
  issue.amountPence = 10000;
  const other = put('bookings', {
    _creationTime: paidAt, checkoutPaidAt: paidAt + 3, accountId: account._id,
    status: 'returned', currency: 'GBP', total: 20, depositAmount: 0,
    stripePaymentIntentId: 'pi_other', checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 2000,
  });
  const refund = put('rental_refunds', { bookingId: other._id, status: 'succeeded', amountPence: 500 });
  result = await panels();
  assert.equal(result.receiptsAvailable, false, 'A refund without source evidence is not deducted as fact');
  refund.allocations = [{ paymentIntentId: 'pi_other', amountPence: 500 }];
  refund.parts = [{ paymentIntentId: 'pi_other', stripeRefundId: 're_fixture', status: 'succeeded', amountPence: 500 }];
  result = await panels();
  assert.equal(result.totalPence, 11500, 'A verified refund reduces only captured cash');
  assert.equal(result.creditTotalPence, 13000);
  const securityBooking = put('bookings', {
    accountId: account._id, status: 'cancelled', currency: 'GBP', total: 150, depositAmount: 50,
    stripePaymentIntentId: 'pi_security', checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 15000,
    cancellationDecision: { quote: { mode: 'credit', refundAmount: 50, creditAmount: 100, sourceVersion: 2, allocations: [{ paymentIntentId: 'pi_security', amountPence: 5000 }] } },
  });
  const securityReceipt = { paymentIntentId: 'pi_security', amountPence: 5000, attemptedAt: 123, status: 'succeeded', stripeRefundId: 're_security' };
  const securityJob = put('rental_cancellations', { bookingId: securityBooking._id, accountId: account._id, status: 'succeeded', generation: 1, receipts: [securityReceipt] });
  put('credit_issues', { requestId: `rental-cancellation-${securityBooking._id}`, bookingId: securityBooking._id, accountId: account._id, creditId: credit._id, amountPence: 10000 });
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, securityBooking), { complete: true, cashPence: 10000, creditPence: 0 });
  await cancellationRecovery.receipt.handler(context, { id: securityJob._id, generation: 1, receipt: { ...securityReceipt, status: 'pending' } });
  assert.equal(securityBooking.rmv2Revision, 1, 'Changed settled receipt invalidates the Manager projection');
  assert.equal((await bookingRentalRevenueBreakdown(context, securityBooking)).complete, false);
  await cancellationRecovery.receipt.handler(context, { id: securityJob._id, generation: 1, receipt: { ...securityReceipt, status: 'pending' } });
  assert.equal(securityBooking.rmv2Revision, 1, 'Receipt replay does not enqueue a duplicate revision');
  await cancellationRecovery.receipt.handler(context, { id: securityJob._id, generation: 1, receipt: securityReceipt });
  assert.equal(securityBooking.rmv2Revision, 2);
  assert.deepEqual(await bookingRentalRevenueBreakdown(context, securityBooking), { complete: true, cashPence: 10000, creditPence: 0 });
  console.log('PASS dashboard cash revenue and credit-conversion lifecycle');
})().catch(error => { console.error(error); process.exitCode = 1; });

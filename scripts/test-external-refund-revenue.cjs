const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalRevenueBreakdown, bookingRentalCashLedger } = load('convex/lib/rentalRevenue.ts');
const now = Math.floor(Date.now() / 1000) * 1000 - 10000;
const booking = put('bookings', { status: 'confirmed', total: 72.87, depositAmount: 0, creditApplied: 0,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 7287,
  stripePaymentIntentId: 'pi_direct_refund', stripeCheckoutSessionId: 'cs_direct_refund' });
const observation = put('cancellation_refund_observations', { bookingId: booking._id, paymentIntentId: booking.stripePaymentIntentId,
  refundId: 're_direct_refund', status: 'pending', createdAt: now, updatedAt: now });
const read = () => bookingRentalRevenueBreakdown({ db }, booking);

(async () => {
  assert.deepEqual(await read(), { complete: false }, 'A pending unallocated provider refund cannot leave full revenue marked complete');
  observation.status = 'failed';
  assert.equal((await read()).cashPence, 7287, 'A failed refund does not reduce revenue');
  observation.status = 'succeeded';
  assert.deepEqual(await read(), { complete: false }, 'An unverified success is held for review');
  const proof = put('rental_refund_success_receipts', { bookingId: booking._id, paymentIntentId: booking.stripePaymentIntentId,
    refundId: observation.refundId, eventId: 'evt_direct_refund', succeededAt: now, amountPence: 5101, currency: 'GBP', livemode: true });
  assert.deepEqual(await read(), { complete: true, cashPence: 2186, creditPence: 0 });
  observation.status = 'failed';
  assert.deepEqual(await read(), { complete: false }, 'A failed status conflicting with an earlier success needs reconciliation');
  observation.status = 'succeeded';
  let ledger = await bookingRentalCashLedger({ db }, booking);
  assert.equal(ledger.events.find(row => row.kind === 'refund').occurredAt, now);
  assert.equal(ledger.cashPence, 2186);
  const job = put('rental_refunds', { bookingId: booking._id, status: 'succeeded', amountPence: 5101,
    stripeRefundId: observation.refundId, allocations: [{ paymentIntentId: booking.stripePaymentIntentId, amountPence: 5101 }] });
  assert.equal((await read()).cashPence, 2186, 'The same refund arriving through the rental job is not subtracted twice');
  job.status = 'failed';
  assert.deepEqual(await read(), { complete: false }, 'A succeeded Stripe refund cannot be hidden by a failed local job');
  job.status = 'succeeded';
  await db.delete(job._id);
  booking.status = 'pending_verification';
  assert.equal((await read()).cashPence, 2186, 'A verified refund also reduces the paid-pending rental');
  booking.status = 'cancelled'; booking.cancellationDecision = { quote: { mode: 'no_refund', refundAmount: 0, creditAmount: 0 } };
  assert.equal((await read()).cashPence, 2186, 'An actual external refund supersedes an earlier no-refund cancellation decision');
  booking.status = 'confirmed'; booking.cancellationDecision = undefined;
  booking.membershipCheckoutId = 'membership';
  assert.deepEqual(await read(), { complete: false }, 'An unallocated mixed membership refund is never guessed');
  booking.membershipCheckoutId = undefined;
  booking.depositAmount = 20;
  assert.deepEqual(await read(), { complete: false }, 'An unallocated deposit refund is never guessed');
  proof.amountPence = 2000;
  booking.depositReturnReceipts = [{ paymentIntentId: booking.stripePaymentIntentId, stripeRefundId: observation.refundId,
    amountPence: 2000, status: 'succeeded' }];
  assert.equal((await read()).cashPence, 5287, 'An explicitly matched deposit return is not deducted from rental cash');
  proof.amountPence = 2001; booking.depositReturnReceipts[0].amountPence = 2001;
  assert.deepEqual(await read(), { complete: false }, 'A refund larger than the refundable deposit cannot be treated wholly as security');
  booking.depositAmount = 0; booking.depositReturnReceipts = [];
  proof.amountPence = 8000;
  assert.deepEqual(await read(), { complete: false }, 'A refund cannot exceed its original rental capture');
  console.log('PASS provider-observed rental refunds, duplicate handling, pending evidence and mixed-allocation review');
})().catch(error => { console.error(error); process.exitCode = 1; });

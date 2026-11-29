const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const bookings = load('convex/bookings.ts');

(async () => {
  const booking = put('bookings', { status: 'active', lineItems: [{ listingId: 'listing-fixture', title: 'Fixture camera', qty: 1 }], depositAmount: 0 });
  const refund = put('rental_refunds', { bookingId: booking._id, requestId: 'swap-fixture', status: 'succeeded', amountPence: 1000, reason: 'Equipment change', createdAt: Date.now(), updatedAt: Date.now(), refundAmbiguity: { paymentIntentId: 'pi_fixture', successfulRefundId: 're_first', retryAttemptKey: 'retry', detectedAt: Date.now() } });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  await assert.rejects(bookings.beginReturnDecision.handler(ctx, { bookingId: booking._id, actualReturnedAt: Date.now(), damageKept: 0, chargeLate: false }), /refund.*review|refund.*reconcil/i);
  assert.equal(booking.returnDecision, undefined);
  await assert.rejects(bookings.markReturnedStatus.handler(ctx, { bookingId: booking._id }), /refund.*review|refund.*reconcil/i);
  assert.equal(booking.status, 'active');
  assert(refund.refundAmbiguity);
  await db.patch(refund._id, { refundAmbiguity: undefined });
  for (const status of ['prepared', 'pending']) {
    await db.patch(refund._id, { status });
    await assert.rejects(bookings.beginReturnDecision.handler(ctx, { bookingId: booking._id, actualReturnedAt: Date.now(), damageKept: 0, chargeLate: false }), /refund.*settle/i);
    await assert.rejects(bookings.markReturnedStatus.handler(ctx, { bookingId: booking._id }), /refund.*settle/i);
  }
  await db.patch(refund._id, { status: 'succeeded' });
  await bookings.beginReturnDecision.handler(ctx, { bookingId: booking._id, actualReturnedAt: Date.now(), damageKept: 0, chargeLate: false, inspection: [{key:'legacy:0:0',condition:'good',details:'',openCase:false}] });
  assert(booking.returnDecision, 'A resolved refund does not block a clean return');
  console.log('Return refund ambiguity fence regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

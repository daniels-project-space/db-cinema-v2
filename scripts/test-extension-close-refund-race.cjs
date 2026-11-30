const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const extensions = load('convex/rentalExtensions.ts');

(async () => {
  for (const state of [
    { status: 'refund_pending', refundId: 're_pending', paymentIntentId: 'pi_paid' },
    { status: 'awaiting_payment', refundCreateAttemptAt: Date.now(), refundCreatePaymentIntentId: 'pi_paid' },
  ]) {
    const booking = put('bookings', { activeExtensionId: 'pending' });
    const request = put('booking_change_requests', { type: 'extend', bookingId: booking._id, accountId: 'account', ...state });
    await db.patch(booking._id, { activeExtensionId: request._id });
    for (const args of [{}, { withdrawn: true }]) {
      await assert.rejects(extensions.close.handler({ db }, { requestId: request._id, ...args }), /refund.*review|refund.*processing/i);
      assert.equal(request.status, state.status);
      assert.equal(booking.activeExtensionId, request._id);
    }
  }
  console.log('Extension refund close race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

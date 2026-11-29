const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const state = load('convex/securityChargeState.ts');

(async () => {
  const saved = { paymentIntentId: 'pi_fixture', amountPence: 1000, attemptedAt: 1234, stripeRefundId: 're_correct', approvalRequestId: 'apreq_correct', status: 'pending' };
  const booking = put('bookings', { status: 'returned' });
  const charge = put('rental_security_charges', { bookingId: booking._id, accountId: 'fixture-account', state: 'paid', intentId: saved.paymentIntentId, paidPence: 1000, refundReceipt: saved });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  for (const receipt of [
    { ...saved, stripeRefundId: 're_other' },
    { ...saved, stripeRefundId: undefined },
    { ...saved, approvalRequestId: 'apreq_other' },
    { ...saved, approvalRequestId: undefined },
  ]) {
    await assert.rejects(state.recordRefund.handler(ctx, { id: charge._id, receipt, refundedPence: 0 }), /refund.*(identity|reference)/i);
    assert.deepEqual(charge.refundReceipt, saved);
  }
  console.log('Security refund receipt identity regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

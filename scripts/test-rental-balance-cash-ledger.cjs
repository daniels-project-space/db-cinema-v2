const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalCashLedger } = load('convex/lib/rentalRevenue.ts');

const date = Date.UTC(2026, 10, 4, 12);
const booking = put('bookings', {
  status: 'confirmed', total: 70, depositAmount: 50,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 7000,
  stripeCheckoutSessionId: 'cs_balance', stripePaymentIntentId: 'pi_balance',
});
const ctx = { db };
const read = () => bookingRentalCashLedger(ctx, booking);

(async () => {
  assert.equal((await read()).events[0].occurredAt, null);
  const payment = put('rental_provider_balance_receipts', {
    bookingId: booking._id, kind: 'payment', sessionId: 'cs_balance', paymentIntentId: 'pi_balance',
    transactionId: 'txn_payment', sourceId: 'ch_payment', occurredAt: date, amountPence: 7000,
    currency: 'GBP', livemode: true,
  });
  let ledger = await read();
  assert.equal(ledger.cashPence, 2000, 'Refundable security is not rental revenue');
  assert.equal(ledger.events[0].occurredAt, date, 'The independently matched provider transaction dates the capture');
  payment.amountPence = 6999;
  assert.equal((await read()).events[0].occurredAt, null, 'A gross amount mismatch cannot date rental cash');
  payment.amountPence = 7000;
  payment.sessionId = 'cs_other';
  assert.equal((await read()).events[0].occurredAt, null, 'A different checkout cannot date this rental');
  payment.sessionId = 'cs_balance';
  const refund = put('rental_refunds', { bookingId: booking._id, status: 'succeeded', amountPence: 500,
    allocations: [{ paymentIntentId: 'pi_balance', amountPence: 500 }], stripeRefundId: 're_balance', createdAt: date });
  const refundProof = put('rental_provider_balance_receipts', { bookingId: booking._id, kind: 'refund',
    paymentIntentId: 'pi_balance', sourceId: 're_balance', transactionId: 'txn_refund', occurredAt: date + 86400000,
    amountPence: 500, currency: 'GBP', livemode: true });
  ledger = await read();
  assert.equal(ledger.cashPence, 1500);
  assert.equal(ledger.events.find(e => e.kind === 'refund').occurredAt, refundProof.occurredAt);
  refundProof.livemode = false;
  assert.equal((await read()).events.find(e => e.kind === 'refund').occurredAt, null, 'A refund from another mode cannot date a live payment');
  refundProof.livemode = true;
  refundProof.occurredAt = date - 1000;
  assert.equal((await read()).events.find(e => e.kind === 'refund').occurredAt, null, 'A refund cannot precede its capture');
  refundProof.occurredAt = date + 86400000;
  const duplicate = put('rental_provider_balance_receipts', { ...payment, _id: 'duplicate-balance-proof', transactionId: 'txn_second' });
  assert.equal((await read()).events.find(e => e.kind === 'payment').occurredAt, null, 'Multiple balance proofs for one cash event fail closed');
  await db.delete(duplicate._id);
  const signed = put('rental_checkout_payment_receipts', { bookingId: booking._id, sessionId: 'cs_balance', paymentIntentId: 'pi_balance',
    eventId: 'evt_signed', succeededAt: date + 1000, amountPence: 7000, currency: 'GBP', livemode: true });
  assert.equal((await read()).events.find(e => e.kind === 'payment').occurredAt, date + 1000, 'A signed success event is preferred to a balance timestamp');
  signed.livemode = false;
  assert.equal((await read()).events.find(e => e.kind === 'payment').occurredAt, null, 'Conflicting event and balance modes are not accepted');
  assert.equal(refund.status, 'succeeded');
  console.log('PASS provider balance receipts date reconciled checkout and refund cash without counting deposits');
})().catch(error => { console.error(error); process.exitCode = 1; });

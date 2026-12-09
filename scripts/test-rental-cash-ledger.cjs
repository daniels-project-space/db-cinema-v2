const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalCashLedger, bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');

const november = Date.UTC(2025, 10, 30, 23, 55);
const december = Date.UTC(2025, 11, 1, 0, 5);
const receipt = (eventId, succeededAt, amountPence) => ({
  eventId, succeededAt, amountPence, currency: 'GBP', livemode: false,
});
const account = put('accounts', { email: 'ledger@example.invalid' });
const booking = put('bookings', {
  accountId: account._id, status: 'confirmed', total: 157, depositAmount: 52,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 15000,
  stripeCheckoutSessionId: 'cs_ledger_base', stripePaymentIntentId: 'pi_ledger_base',
  checkoutPaidAt: december + 300_000,
});
const addition = put('rental_additions', {
  _id: 'rental_additions-1', bookingId: booking._id, status: 'applied', lineTotal: 5, securityCharge: 2,
  sessionId: 'cs_ledger_addition', paymentIntentId: 'pi_ledger_addition',
  cardDuePence: 700, cardPaidPence: 700, updatedAt: december + 1_000,
});
const originalProof = put('rental_checkout_payment_receipts', {
  ...receipt('evt_ledger_base', november, 15000), bookingId: booking._id,
  sessionId: booking.stripeCheckoutSessionId, paymentIntentId: booking.stripePaymentIntentId,
});
const additionProof = put('rental_addition_payment_receipts', {
  ...receipt('evt_ledger_addition', december, 700), bookingId: booking._id, additionId: addition._id,
  sessionId: addition.sessionId, paymentIntentId: addition.paymentIntentId,
});
const read = () => bookingRentalCashLedger({ db }, booking);
const compact = ({ events }) => events.map(({ kind, amountPence, occurredAt }) => [kind, amountPence, occurredAt]);
const emptyUndated = { count: 0, netPence: 0, receivedPence: 0, refundedPence: 0 };

(async () => {
  const first = await read();
  assert.deepEqual(compact(first), [['payment', 10000, november], ['payment', 500, december]],
    'Late application timestamps do not move November cash and refundable security does not enter rental revenue');
  assert.deepEqual(first.undated, emptyUndated);
  assert.deepEqual(await bookingRentalRevenueBreakdown({ db }, booking), { complete: true, cashPence: 10500, creditPence: 0 });

  additionProof.sessionId = 'cs_foreign';
  assert.deepEqual((await read()).undated, { count: 1, netPence: 500, receivedPence: 500, refundedPence: 0 });
  additionProof.sessionId = addition.sessionId;
  additionProof.amountPence = 500;
  assert.equal((await read()).events[1].occurredAt, null, 'Signed gross must match the capture, including refundable security');
  additionProof.amountPence = 700;
  additionProof.eventId = originalProof.eventId;
  assert.deepEqual((await read()).undated, { count: 2, netPence: 10500, receivedPence: 10500, refundedPence: 0 });
  additionProof.eventId = 'evt_ledger_addition';
  originalProof.bookingId = 'bookings-foreign';
  assert.deepEqual((await read()).undated, { count: 1, netPence: 10000, receivedPence: 10000, refundedPence: 0 });
  originalProof.bookingId = booking._id;

  const partial = { paymentIntentId: booking.stripePaymentIntentId, amountPence: 2000, status: 'succeeded', stripeRefundId: 're_ledger_partial' };
  put('rental_refunds', {
    bookingId: booking._id, status: 'succeeded', amountPence: 2000, allocations: [partial], parts: [partial],
    createdAt: november,
  });
  const undatedRefund = await read();
  assert.equal(undatedRefund.cashPence, 8500);
  assert.deepEqual(undatedRefund.undated, { count: 1, netPence: -2000, receivedPence: 0, refundedPence: 2000 });
  const partialProof = put('rental_refund_success_receipts', {
    ...receipt('evt_ledger_partial', december, 2000), bookingId: booking._id,
    refundId: partial.stripeRefundId, paymentIntentId: partial.paymentIntentId,
  });
  partialProof.livemode = true;
  assert.equal((await read()).events[0].occurredAt, null, 'A refund from another mode cannot date a known test payment');
  partialProof.livemode = false;
  partialProof.succeededAt = november - 1000;
  assert.equal((await read()).events[0].occurredAt, null, 'A refund cannot precede the signed success of its payment');
  partialProof.succeededAt = december;
  assert.deepEqual(compact(await read()), [['refund', -2000, december], ['payment', 10000, november], ['payment', 500, december]]);

  booking.status = 'cancelled';
  const originalSecurity = { ...partial, amountPence: 5000, stripeRefundId: 're_ledger_base_security' };
  const additionSecurity = { ...partial, paymentIntentId: addition.paymentIntentId, amountPence: 200, stripeRefundId: 're_ledger_addition_security' };
  booking.cancellationDecision = { quote: {
    mode: 'credit', refundAmount: 52, creditAmount: 85, sourceVersion: 2,
    allocations: [originalSecurity, additionSecurity],
  } };
  const job = put('rental_cancellations', {
    bookingId: booking._id, accountId: account._id, status: 'succeeded', receipts: [originalSecurity, additionSecurity],
  });
  const creditIssue = put('credit_issues', {
    requestId: `rental-cancellation-${booking._id}`, bookingId: booking._id, accountId: account._id, amountPence: 8500,
  });
  assert.deepEqual(await read(), await read(), 'Repeated reports do not mutate the ledger or replicate cash events');
  assert.equal((await read()).cashPence, 8500);
  assert.equal((await read()).events.length, 3, 'Credit converted from received cash and the two security returns add no cash entries');

  creditIssue.requestId = 'replaced';
  originalSecurity.amountPence = 13000;
  additionSecurity.amountPence = 700;
  booking.cancellationDecision.quote = {
    ...booking.cancellationDecision.quote, mode: 'refund', creditAmount: 0, refundAmount: 137,
  };
  put('rental_refund_success_receipts', {
    ...receipt('evt_ledger_full_checkout', december, 13000), bookingId: booking._id,
    refundId: originalSecurity.stripeRefundId, paymentIntentId: originalSecurity.paymentIntentId,
  });
  put('rental_refund_success_receipts', {
    ...receipt('evt_ledger_full_addition', december, 700), bookingId: booking._id,
    refundId: additionSecurity.stripeRefundId, paymentIntentId: additionSecurity.paymentIntentId,
  });
  assert.deepEqual(compact(await read()), [
    ['refund', -2000, december], ['refund', -8000, december], ['refund', -500, december],
    ['payment', 10000, november], ['payment', 500, december],
  ]);
  assert.deepEqual((await read()).undated, emptyUndated);
  assert.equal((await read()).cashPence, 0);
  job.receipts[0].status = 'pending';
  assert.deepEqual(await read(), { complete: false });
  console.log('PASS dated rental cash ledger across November and December, undated cash, security exclusions, cancellation credit and split refunds');
})().catch(error => { console.error(error); process.exitCode = 1; });

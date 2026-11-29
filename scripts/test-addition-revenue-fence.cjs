const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');
const { markPaid } = load('convex/rentalAdditionState.ts');

const booking = put('bookings', { status: 'confirmed', total: 100, depositAmount: 0, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, stripePaymentIntentId: 'pi_original' });
const addition = put('rental_additions', { bookingId: booking._id, status: 'awaiting_payment', lineTotal: 5, securityCharge: 0, cardDuePence: 500, sessionId: 'cs_addition' });
const events = [];
const ctx = { db, scheduler: { runAfter: async (...args) => events.push(args) } };
const revenue = () => bookingRentalRevenueBreakdown(ctx, booking);

(async () => {
  assert.deepEqual(await revenue(), { complete: true, cashPence: 10000, creditPence: 0 });
  await markPaid.handler(ctx, { id: addition._id, paymentIntentId: 'pi_addition', amountPence: 500, receiptSessionId: 'cs_addition' });
  assert.deepEqual(await revenue(), { complete: false }, 'Captured but unapplied additions must not disappear from a complete projection');
  assert.equal(booking.rmv2Revision, 1);
  await markPaid.handler(ctx, { id: addition._id, paymentIntentId: 'pi_addition', amountPence: 500, receiptSessionId: 'cs_addition' });
  assert.equal(booking.rmv2Revision, 1, 'Payment replay does not queue another revision');
  addition.status = 'applied';
  assert.deepEqual(await revenue(), { complete: true, cashPence: 10500, creditPence: 0 });
  addition.status = 'refunded';
  assert.deepEqual(await revenue(), { complete: false }, 'Unverified refund evidence cannot erase a captured payment');
  assert(events.some(([, target]) => target === 'rmv2_webhook.push'));
  console.log('PASS addition captured-payment revenue fence and revision replay');
})().catch(error => { console.error(error); process.exitCode = 1; });

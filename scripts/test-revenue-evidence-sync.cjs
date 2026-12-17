const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const bookings = h.load('convex/bookings.ts');
const additions = h.load('convex/rentalAdditionState.ts');
const delivery = h.load('convex/rentalOperationPaymentReceipts.ts');
const refunds = h.load('convex/cancellationRefundAlerts.ts');
const { bookingRentalRevenueBreakdown } = h.load('convex/lib/rentalRevenue.ts');
const { db, put } = h;
const jobs = [], ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
const now = Math.floor(Date.now() / 1000) * 1000 - 1000;
const booking = put('bookings', { status: 'confirmed', total: 100, depositAmount: 0, checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, checkoutExpectedAmountPence: 10000,
  stripePaymentIntentId: 'pi_original', stripeCheckoutSessionId: 'cs_original' });
const rev = () => booking.rmv2Revision ?? 0;
const evidence = { bookingId: booking._id, paymentIntentId: 'pi_original', sessionId: 'cs_original',
  amountPence: 10000, succeededAt: now, eventId: 'evt_original', livemode: false };

(async () => {
  await bookings.recordStripeCheckoutSuccessReceipt.handler(ctx, evidence);
  assert.equal(rev(), 1, 'A late signed checkout date queues a mirror refresh');
  await bookings.recordStripeCheckoutSuccessReceipt.handler(ctx, evidence);
  assert.equal(rev(), 1, 'Checkout receipt replay is a no-op');
  const addition = put('rental_additions', { bookingId: booking._id, status: 'applied', cardDuePence: 500,
    cardPaidPence: 500, creditAppliedPence: 0, paymentIntentId: 'pi_addition', sessionId: 'cs_addition', createdAt: now - 1000 });
  const addEvent = { additionId: addition._id, bookingId: booking._id, paymentIntentId: 'pi_addition', sessionId: 'cs_addition',
    amountPence: 500, creditPence: 0, succeededAt: now, eventId: 'evt_addition', livemode: false };
  await additions.recordStripeSuccessReceipt.handler(ctx, addEvent);
  assert.equal(rev(), 2, 'An already-applied addition receives its missing date');
  await additions.recordStripeSuccessReceipt.handler(ctx, addEvent);
  assert.equal(rev(), 2);
  const quote = put('rental_delivery_quotes', { bookingId: booking._id, status: 'paid', acceptedAt: now - 1000,
    amountPence: 300, cardDuePence: 300, cardPaidPence: 300, creditAppliedPence: 0,
    paymentIntentId: 'pi_delivery', checkoutSessionId: 'cs_delivery' });
  const deliveryEvent = { quoteId: quote._id, bookingId: booking._id, paymentIntentId: 'pi_delivery', sessionId: 'cs_delivery',
    amountPence: 300, creditPence: 0, succeededAt: now, eventId: 'evt_delivery', livemode: false };
  await delivery.recordDeliverySuccess.handler(ctx, deliveryEvent);
  assert.equal(rev(), 3, 'A finalized delivery receives its missing date');
  await delivery.recordDeliverySuccess.handler(ctx, deliveryEvent);
  assert.equal(rev(), 3);
  const observed = { paymentIntentId: 'pi_original', refundId: 're_direct', status: 'pending', createdAt: now };
  await refunds.observe.handler(ctx, observed);
  assert.equal(rev(), 4, 'A new pending refund invalidates the previously reported revenue');
  await refunds.observe.handler(ctx, observed);
  assert.equal(rev(), 4, 'A replayed provider observation does not schedule another sync');
  const success = { ...observed, status: 'succeeded', stripeSuccess: { eventId: 'evt_refund', succeededAt: now, amountPence: 2000, livemode: false } };
  await refunds.observe.handler(ctx, success);
  assert.equal(rev(), 5, 'The signed refund settlement queues its corrected value');
  await refunds.observe.handler(ctx, success);
  assert.equal(rev(), 5);
  assert.equal(jobs.filter(([, ref]) => ref === 'rmv2_webhook.push').length, 5);
  const stockLocked = put('bookings', { status: 'confirmed', activeDateStockTransferId: 'stock-transfer' });
  const { queueChangedRentalRevenue } = h.load('convex/lib/rentalRevenueSync.ts');
  const outstandingRefund = put('rental_refunds', { bookingId: stockLocked._id, status: 'succeeded', amountPence: 2000 });
  await queueChangedRentalRevenue(ctx, stockLocked._id, outstandingRefund._id, undefined);
  assert.equal(stockLocked.rmv2Revision, undefined);
  assert.equal(stockLocked.rmv2RevenueEvidencePending, true, 'An active stock transfer remains immutable');
  console.log('PASS payment and refund evidence updates queue one replay-safe sync across checkout, addition, delivery and refund paths');
})().catch(error => { console.error(error); process.exitCode = 1; });

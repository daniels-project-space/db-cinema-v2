const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const feed = load('convex/rmv2_sync.ts');
const webhook = load('convex/rmv2_webhook.ts');
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) },
  runQuery: async (ref, args) => { assert.equal(ref, 'rmv2_sync.forRmv2StockReviewFinance'); return feed.forRmv2StockReviewFinance.handler(ctx, args); } };
const booking = put('bookings', { status: 'pending_verification', checkoutLocalStockStatus: 'unknown', rmv2Revision: 9,
  total: 70, depositAmount: 0, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 7000,
  stripePaymentIntentId: 'pi_stock', stripeCheckoutSessionId: 'cs_stock', guestEmail: 'private@example.invalid', lineItems: [] });
Object.assign(process.env, { RMV2_OUTBOUND_ENABLED: 'true', RMV2_WEBHOOK_URL: 'https://manager.example.invalid/booking-sync', RMV2_WEBHOOK_SECRET: 'fixture-secret' });
let responseStatus = 200, responseBody, calls = 0;
global.fetch = async (url, init) => {
  calls++; assert.equal(url, process.env.RMV2_WEBHOOK_URL); assert.equal(init.headers['x-dbcinema-sync-token'], 'fixture-secret');
  const body = JSON.parse(init.body); assert.deepEqual(Object.keys(body), ['financialReview']);
  assert.equal(body.financialReview.id, booking._id); assert.equal(body.financialReview.revision, 9);
  assert(!JSON.stringify(body).includes('private@example.invalid')); assert.equal(body.financialReview.physicalReservations, undefined);
  return Response.json(responseBody ?? { ok: true, version: 1, kind: 'stock_review_financial', bookingId: booking._id, revision: 9 }, { status: responseStatus });
};
(async () => {
  assert.deepEqual(await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 1 }), { ok: true });
  assert.equal(jobs.length, 0); assert.equal(booking.checkoutLocalStockStatus, 'unknown');
  responseStatus = 503;
  await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 1 });
  await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 2 });
  await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 3 });
  assert.deepEqual(jobs.map(([delay, ref, args]) => [delay, ref, args.attempt]), [[5000, 'rmv2_webhook.pushStockReviewFinancial', 2], [30000, 'rmv2_webhook.pushStockReviewFinancial', 3]]);
  responseStatus = 401; await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 1 });
  assert.equal(jobs.length, 2, 'Permanent rejections are not retried');
  responseStatus = 200; responseBody = { ok: true, version: 1, kind: 'stock_review_financial', bookingId: 'wrong', revision: 9 };
  assert.equal((await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 1 })).reason, 'invalid_receipt');
  booking.checkoutLocalStockStatus = 'allocated_local'; booking.rmv2SyncStatus = 'pending'; booking.rmv2SyncError = 'paid_pending_stock_claim_unconfirmed';
  assert(await feed.forRmv2StockReviewFinance.handler(ctx, { bookingId: booking._id }), 'A retrying unresolved shared-stock claim still exports money separately');
  booking.rmv2SyncError = undefined; const prior = calls;
  assert.equal((await webhook.pushStockReviewFinancial.handler(ctx, { bookingId: booking._id, attempt: 1 })).reason, 'review_closed');
  assert.equal(calls, prior, 'A recovered stock allocation uses the ordinary mirror path');
  console.log('PASS stock-review financial push: authenticated minimal payload, exact acknowledgement and bounded retries');
})().catch(error => { console.error(error); process.exitCode = 1; });

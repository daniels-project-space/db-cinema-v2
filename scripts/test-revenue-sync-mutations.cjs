const assert = require('node:assert/strict');
process.env.ADMIN_TOKEN='revenue-sync-fixture';
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const ops = load('convex/rentalOperations.ts');
const price = load('convex/rentalPriceState.ts');
const security = load('convex/securityChargeState.ts');
const swaps = load('convex/rentalSwapState.ts');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');
const refundReservation = r => ({token:process.env.ADMIN_TOKEN,expectedBookingId:r.bookingId,expectedAccountId:r.accountId,expectedIntentId:r.intentId,expectedAttemptedAt:r.refundReceipt?.attemptedAt,expectedNonce:r.refundNonce??0});
const calls = [];
const ctx = { db, scheduler: { runAfter: async (...args) => calls.push(args) } };
const booking = put('bookings', { status: 'active', total: 100, depositAmount: 0, guestEmail: 'sync@example.invalid',
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, stripePaymentIntentId: 'pi_sync' });
const refund = put('rental_refunds', { bookingId: booking._id, requestId: 'sync-refund-fixture', amountPence: 2000, status: 'prepared', createdAt: 100,
  allocations: [{ paymentIntentId: 'pi_sync', amountPence: 2000 }] });
const base = { paymentIntentId: 'pi_sync', amountPence: 2000, attemptedAt: 100 };
const rev = () => booking.rmv2Revision ?? 0;
const breakdown = () => bookingRentalRevenueBreakdown(ctx, booking);
(async () => {
  assert.equal((await breakdown()).cashPence, 10000);
  await ops.recordRefundReceipt.handler(ctx, { id: refund._id, receipt: { ...base, status: 'unknown' } });
  assert.equal(rev(), 1, 'An unknown provider refund invalidates the exported total');
  await ops.recordRefundReceipt.handler(ctx, { id: refund._id, receipt: { ...base, status: 'unknown' } });
  assert.equal(rev(), 1, 'Receipt replay does not enqueue another revision');
  const succeeded = { ...base, status: 'succeeded', stripeRefundId: 're_sync' };
  await ops.recordRefundReceipt.handler(ctx, { id: refund._id, receipt: succeeded });
  assert.equal(rev(), 2, 'A changed provider receipt conservatively queues reconciliation');
  await ops.recordRefundPart.handler(ctx, { id: refund._id, paymentIntentId: 'pi_sync', stripeRefundId: 're_sync', status: 'succeeded' });
  assert.equal(rev(), 3);
  assert.equal((await breakdown()).cashPence, 8000);
  await ops.recordRefundPart.handler(ctx, { id: refund._id, paymentIntentId: 'pi_sync', stripeRefundId: 're_sync', status: 'succeeded' });
  assert.equal(rev(), 3, 'A repeated webhook cannot enqueue another revenue revision');

  const adjustment = put('rental_price_adjustments', { bookingId: booking._id, status: 'withdrawn', delta: 20 });
  const extra = { paymentIntentId: 'pi_extra', amountPence: 2000, attemptedAt: 200 };
  await price.recordRefund.handler(ctx, { id: adjustment._id, receipt: { ...extra, status: 'pending', stripeRefundId: 're_extra' } });
  assert.equal(rev(), 4, 'Pending closed-price refund invalidates the exported total');
  await price.recordRefund.handler(ctx, { id: adjustment._id, receipt: { ...extra, status: 'succeeded', stripeRefundId: 're_extra' } });
  assert.equal(rev(), 5);
  assert.equal((await breakdown()).cashPence, 8000);
  await price.recordRefund.handler(ctx, { id: adjustment._id, receipt: { ...extra, status: 'succeeded', stripeRefundId: 're_extra' } });
  assert.equal(rev(), 5, 'Price refund replay is a revenue no-op');

  const paidAt = Date.now() - 1000;
  const collected = put('rental_price_adjustments', { bookingId: booking._id, status: 'applied', delta: 20,
    sessionId: 'cs_test_revenue_price', paymentIntentId: 'pi_revenue_price', paidAt, acceptedAt: paidAt - 1000, acceptanceText: 'Accepted price' });
  assert.deepEqual(await breakdown(), { complete: false }, 'An applied extra payment with no posted charge is not a settled revenue total');
  await db.patch(booking._id, { priceAdjustmentCharges: [{ id: collected._id, lineTotal: 20 }] });
  assert.equal((await breakdown()).cashPence, 10000, 'A matching posted charge is counted once');
  await db.patch(booking._id, { priceAdjustmentCharges: undefined });
  await db.delete(collected._id);

  const charge = put('rental_security_charges', { bookingId: booking._id, accountId: 'missing-account', state: 'paid', kind: 'damage',
    amountPence: 1000, paidPence: 1000, refundedPence: 0, intentId: 'pi_damage' });
  assert.equal((await breakdown()).cashPence, 9000);
  booking.accountId = charge.accountId;
  const begun = await security.beginRefund.handler(ctx, { id: charge._id, ...refundReservation(charge), reason: 'Refund assessment', amountPence: 400 });
  delete booking.accountId;
  assert.equal(rev(), 6, 'An unsettled claim refund invalidates the exported total');
  const receipt = { ...begun.receipt, status: 'succeeded', stripeRefundId: 're_damage' };
  await security.recordRefund.handler(ctx, { id: charge._id, receipt, refundedPence: 400 });
  assert.equal(rev(), 7);
  assert.equal((await breakdown()).cashPence, 8600);
  await security.recordRefund.handler(ctx, { id: charge._id, receipt, refundedPence: 400 });
  assert.equal(rev(), 7, 'Claim refund replay does not enqueue another revision');
  await security.externalRefund.handler(ctx, { id: charge._id, refundedPence: 600 });
  assert.equal(rev(), 8, 'Unattributed external refund invalidates the exported total');
  assert.deepEqual(await breakdown(), { complete: false });
  await security.externalRefund.handler(ctx, { id: charge._id, refundedPence: 600 });
  assert.equal(rev(), 8, 'External refund replay is a no-op');

  const other = put('bookings', { status: 'active', total: 50, depositAmount: 0, checkoutPaymentStatus: 'paid',
    checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 5000, stripePaymentIntentId: 'pi_swap_sync' });
  const swap = put('rental_item_swaps', { bookingId: other._id, accountId: 'swap-account', status: 'review', quote: { deltaPence: -1000 } });
  const failed = put('rental_refunds', { bookingId: other._id, expectedAccountId: 'swap-account', requestId: `swap-${swap._id}`, amountPence: 1000,
    status: 'failed', createdAt: 300, allocations: [{ paymentIntentId: 'pi_swap_sync', amountPence: 1000 }],
    parts: [{ paymentIntentId: 'pi_swap_sync', amountPence: 1000, status: 'failed', stripeRefundId: 're_failed' }],
    refundReceipts: [{ paymentIntentId: 'pi_swap_sync', amountPence: 1000, attemptedAt: 300, status: 'failed', stripeRefundId: 're_failed' }] });
  swap.refundJobId = failed._id;
  const retry = { token:process.env.ADMIN_TOKEN, id: swap._id, requestId: 'retry-sync-123456789', reason: 'Retry failed refund',providerBookingId:other._id,providerAccountId:swap.accountId,providerRefundJobId:failed._id, failedParts: [{ paymentIntentId: 'pi_swap_sync', stripeRefundId: 're_failed',failureBalanceTransactionId:'txn_fixture',failureBalanceVerifiedAt:Date.now() }] };
  await swaps.beginRefundRetry.handler(ctx, retry);
  assert.equal(other.rmv2Revision, 1, 'A new swap refund attempt invalidates a formerly settled total');
  await swaps.beginRefundRetry.handler(ctx, retry);
  assert.equal(other.rmv2Revision, 1, 'Replaying the retry does not create another revision');

  const resolved = put('bookings', { ...other, _id: 'resolve-revenue', rmv2Revision: 0, stripePaymentIntentId: 'pi_resolve' });
  const ambiguous = put('rental_refunds', { bookingId: resolved._id, requestId: 'swap-resolution', amountPence: 1000, status: 'pending',
    allocations: [{ paymentIntentId: 'pi_resolve', amountPence: 1000 }],
    parts: [{ paymentIntentId: 'pi_resolve', amountPence: 1000, status: 'pending', stripeRefundId: 're_retry', attemptKey: 'retry-1' }],
    refundAmbiguity: { paymentIntentId: 'pi_resolve', successfulRefundId: 're_original', retryAttemptKey: 'retry-1', detectedAt: 10 },
    refundReceipts: [{ paymentIntentId: 'pi_resolve', amountPence: 1000, attemptedAt: 100, status: 'succeeded', stripeRefundId: 're_original' },
      { paymentIntentId: 'pi_resolve', amountPence: 1000, attemptedAt: 200, status: 'failed', stripeRefundId: 're_retry', attemptKey: 'retry-1' }] });
  await ops.resolveSwapRefundAmbiguity.handler(ctx, { id: ambiguous._id, paymentIntentId: 'pi_resolve', reason: 'Reviewed receipts',
    attempts: [{ stripeRefundId: 're_original', status: 'succeeded' }, { stripeRefundId: 're_retry', status: 'failed', attemptKey: 'retry-1' }] });
  assert.equal(resolved.rmv2Revision, 1, 'Resolving conflicting refund attempts queues the corrected total');
  assert.equal((await bookingRentalRevenueBreakdown(ctx, resolved)).cashPence, 4000);

  const claimed = put('bookings', { ...other, _id: 'claim-revenue', rmv2Revision: 0, stripePaymentIntentId: 'pi_claim_base', savedCardChargeReservedPence: 1000 });
  const claim = put('rental_security_charges', { bookingId: claimed._id, accountId: 'missing-account', state: 'collecting', kind: 'damage',
    amountPence: 1000, paidPence: 0, attemptedAt: 100 });
  await security.record.handler(ctx, { id: claim._id, state: 'paid', intentId: 'pi_claim', paidPence: 1000 });
  assert.equal(claimed.rmv2Revision, 1, 'A successful saved-card claim queues updated revenue');
  assert.equal((await bookingRentalRevenueBreakdown(ctx, claimed)).cashPence, 6000);
  await security.record.handler(ctx, { id: claim._id, state: 'paid', intentId: 'pi_claim', paidPence: 1000 });
  assert.equal(claimed.rmv2Revision, 1, 'Replayed claim receipt does not queue again');

  const legacy = put('bookings', { status: 'active', total: 40, depositAmount: 0, checkoutPaymentStatus: 'paid',
    checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 4000, stripePaymentIntentId: 'pi_legacy_sync' });
  const legacyRefund = put('rental_refunds', { bookingId: legacy._id, status: 'pending', amountPence: 500,
    stripeRefundId: 're_legacy_sync', allocations: [{ paymentIntentId: 'pi_legacy_sync', amountPence: 500 }] });
  await ops.recordRefund.handler(ctx, { id: legacyRefund._id, stripeRefundId: 're_legacy_sync', status: 'succeeded' });
  assert.equal(legacy.rmv2Revision, 1, 'Legacy single-refund settlement invalidates the saved total');
  await ops.recordRefund.handler(ctx, { id: legacyRefund._id, stripeRefundId: 're_legacy_sync', status: 'succeeded' });
  assert.equal(legacy.rmv2Revision, 1, 'Legacy settlement replay is a no-op');
  const faulty = put('bookings', { ...legacy, _id: 'unreadable-revenue', rmv2Revision: 0, stripePaymentIntentId: 'pi_faulty' });
  const faultyRefund = put('rental_refunds', { bookingId: faulty._id, status: 'pending', amountPence: 500, stripeRefundId: 're_faulty',
    allocations: [{ paymentIntentId: 'pi_faulty', amountPence: 500 }] });
  let reads = 0;
  const failingContext = { ...ctx, db: { ...db, get: async id => {
    if (id === faultyRefund._id && ++reads === 2) throw Error('Temporary comparison-read failure');
    return db.get(id);
  } } };
  await ops.recordRefund.handler(failingContext, { id: faultyRefund._id, stripeRefundId: 're_faulty', status: 'succeeded' });
  assert.equal(faultyRefund.status, 'succeeded', 'An analytics ledger read error never blocks a financial settlement');
  assert.equal(faulty.rmv2Revision, 1, 'A failed comparison conservatively queues reconciliation');
  assert(calls.some(([, name]) => name === 'rmv2_webhook.push'));
  console.log('PASS transactional refund revenue sync and replay');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const {load, db, put, setMock} = require('./lib/rentalTestHarness.cjs');

process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = 'true';
setMock('./lib/rentalSwapAuthority', {swapAuthorityAvailable: () => true, assertSwapAuthorityAvailable: () => {}});
const messages = [];
setMock('./lib/rentalChat', {postRentalMessage: async (_ctx, args) => messages.push(args)});
const state = load('convex/rentalSwapState.ts');
const ctx = {db, scheduler: {runAfter: async () => {}}};
const now = Date.now();
const pickup = Math.floor(now / 86400000) * 86400000 + 3 * 86400000;

async function run(label, changes, expectedReady) {
  const account = put('accounts', {email: `${label}@example.invalid`});
  const booking = put('bookings', {accountId: account._id, guestEmail: account.email, status: 'confirmed', paidConfirmedAt: now - 1000,
    verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: now - 1000,
    verificationChecks: {identity: 'approved', selfie: 'approved', address: 'approved'}, lineItems: [{start: pickup, pickupTime: '10:00'}], ...changes});
  const refund = put('rental_refunds', {status: 'succeeded', amountPence: 1000});
  const swap = put('rental_item_swaps', {bookingId: booking._id, accountId: account._id, status: 'refund_pending', stockAppliedAt: now - 500,
    creditsRestoredAt: now - 500, refundJobId: refund._id, lineIndex: 0, oldLine: {title: 'Camera', qty: 1, lineTotal: 20},
    newLine: {title: 'Lens', qty: 1, lineTotal: 10}, quote: {deltaPence: -1000, restore: label === 'valid-at-pickup' ? [{amountPence: 300}] : []}});
  Object.assign(refund, {bookingId: booking._id, expectedAccountId: account._id, requestId: `swap-${swap._id}`, allocations: [{paymentIntentId: 'pi-fixture', amountPence: 1000}], parts: [{paymentIntentId: 'pi-fixture', amountPence: 1000, status: 'succeeded', stripeRefundId: 're-fixture'}]});
  booking.activeItemSwapId = swap._id;
  const receipt = put('swap_stock_applied_receipts', {swapId: swap._id, bookingId: booking._id, deliveryState: 'acknowledged', stockRisk: false});
  put('swap_stock_operations', {swapId: swap._id, operation: 'acquire', state: 'confirmed', receipt: {requestId: 'claim', fingerprint: 'fingerprint'}});
  put('swap_stock_operations', {swapId: swap._id, operation: 'beginExecution', state: 'confirmed', receipt: {state: 'execution_started'},
    request: {args: {id: 'claim', fingerprint: 'fingerprint', executionKey: `swap_execution_${swap._id}`}}});
  const before = messages.length;
  if (label.startsWith('mismatched-refund')) {
    if (label === 'mismatched-refund-account') refund.expectedAccountId = 'another-account';
    if (label === 'mismatched-refund-booking') refund.bookingId = 'another-booking';
    if (label === 'mismatched-refund-request') refund.requestId = 'another-request';
    if (label === 'mismatched-refund-part') refund.parts[0].amountPence = 500;
    if (label === 'mismatched-refund-ambiguity') refund.refundAmbiguity = true;
    if (label === 'mismatched-refund-duplicate') {
      refund.allocations = [{paymentIntentId: 'pi-fixture', amountPence: 500}, {paymentIntentId: 'pi-fixture', amountPence: 500}];
      refund.parts = [{paymentIntentId: 'pi-fixture', amountPence: 500, status: 'succeeded', stripeRefundId: 're-fixture'}, {paymentIntentId: 'pi-fixture', amountPence: 500, status: 'succeeded', stripeRefundId: 're-fixture'}];
    }
    if (label === 'mismatched-refund-reused-receipt') {
      refund.allocations = [{paymentIntentId: 'pi-first', amountPence: 500}, {paymentIntentId: 'pi-second', amountPence: 500}];
      refund.parts = [{paymentIntentId: 'pi-first', amountPence: 500, status: 'succeeded', stripeRefundId: 're-fixture'}, {paymentIntentId: 'pi-second', amountPence: 500, status: 'succeeded', stripeRefundId: 're-fixture'}];
    }
    await assert.rejects(state.apply.handler(ctx, {id: swap._id}), /exact equipment refund/i, 'A staged refund must belong to this rental and account');
    assert.equal(messages.length, before, 'No renter notice is sent for another account’s refund');
    return;
  }
  if (label === 'stale-adjustment-receipt') {
    put('rental_swap_adjustment_receipts', {swapId: swap._id, bookingId: booking._id, accountId: account._id, accountCreditRestoredPence: 9900, cardRefundPence: 1000});
    await assert.rejects(state.apply.handler(ctx, {id: swap._id}), /credit receipt needs review/i, 'A stale receipt must not produce a false credit notice');
    assert.equal(messages.length, before, 'No renter message is sent for a mismatched receipt');
    return;
  }
  assert.deepEqual(await state.apply.handler(ctx, {id: swap._id}), {applied: true});
  assert.equal(swap.status, 'applied', 'Settled refunds remain recorded without another charge');
  assert.equal(booking.activeItemSwapId, expectedReady ? undefined : swap._id, `${label}: stock fence follows pickup readiness`);
  assert.match(messages[before].text, expectedReady ? /equipment change is complete/i : /equipment change is still being checked/i);
  if (label === 'valid-at-pickup') {
    assert.match(messages[before].text, /£10\.00 refund.*original payment method/i);
    assert.match(messages[before].text, /£3\.00.*account credit.*restored/i);
  }
  const adjustment = await db.query('rental_swap_adjustment_receipts').withIndex('by_swap', q => q.eq('swapId', swap._id)).unique();
  assert.equal(adjustment.requiresStockAck, !expectedReady, `${label}: invoice waits for reconciliation when fenced`);
  if (!expectedReady) assert.ok(receipt.auditDueAt, `${label}: stock reconciliation is scheduled`);
}

(async () => {
  await run('expiry-before-pickup', {idVerifiedAt: now - 89 * 86400000}, false);
  await run('expired-now', {idVerifiedAt: now - 91 * 86400000}, false);
  await run('pending-provider-revision', {diditProviderPendingRevision: 2}, false);
  await run('valid-at-pickup', {}, true);
  await run('stale-adjustment-receipt', {}, true);
  for (const label of ['mismatched-refund-account', 'mismatched-refund-booking', 'mismatched-refund-request', 'mismatched-refund-part', 'mismatched-refund-ambiguity', 'mismatched-refund-duplicate', 'mismatched-refund-reused-receipt']) await run(label, {}, true);
  console.log('PASS staged swap refund: pickup expiry, provider pending and valid approval govern the stock fence.');
})().catch(error => {console.error(error); process.exitCode = 1;});

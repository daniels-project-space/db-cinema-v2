const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { historyPage } = load('convex/rmv2RevenueHistory.ts');

(async () => {
  const token = 'a-distinct-manager-revenue-secret-12345';
  const args = { token, paginationOpts: { cursor: null, numItems: 2 } };
  delete process.env.RMV2_REVENUE_READ_SECRET;
  await assert.rejects(() => historyPage.handler({ db }, args), /unauthorized/);
  process.env.RMV2_REVENUE_READ_SECRET = token;
  process.env.ADMIN_TOKEN = 'ordinary-admin-token';
  for (const invalid of ['', 'ordinary-admin-token', token + 'x', 'x'.repeat(5000)])
    await assert.rejects(() => historyPage.handler({ db }, { ...args, token: invalid }), /unauthorized/);
  for (const numItems of [0, 11, 1.5])
    await assert.rejects(() => historyPage.handler({ db }, { ...args, paginationOpts: { cursor: null, numItems } }), /limited/);
  await assert.rejects(() => historyPage.handler({ db }, { ...args, paginationOpts: { cursor: '1', numItems: 2 } }), /watermark/);
  await assert.rejects(() => historyPage.handler({ db }, { ...args, createdThrough: Date.now() + 10000 }), /watermark/);

  const paid = put('bookings', { status: 'pending_verification', checkoutLocalStockStatus: 'unknown', rmv2Revision: 4,
    checkoutPaymentStatus: 'paid', checkoutPaymentAmountPence: 10000, checkoutPaymentCurrency: 'GBP',
    stripePaymentIntentId: 'pi_private', depositAmount: 0, total: 100, guestEmail: 'private@example.test' });
  const cancelled = put('bookings', { status: 'cancelled', rmv2Revision: 7, depositAmount: 0, total: 50 });
  const legacy = put('bookings', { status: 'returned', depositAmount: 0, total: 80 });
  const first = await historyPage.handler({ db }, args);
  assert.equal(first.rows.length, 2);
  assert.equal(first.isDone, false);
  assert.equal(first.canonicalCoverageEstablished, false);
  assert.deepEqual(first.rows[0], { bookingId: paid._id, revision: 0, observedRevision: 4,
    candidateFact: { version: 1, currency: 'GBP', complete: true, cashPence: 10000, creditPence: 0 } });
  assert.deepEqual(first.rows[1], { bookingId: cancelled._id, revision: 0, observedRevision: 7,
    candidateFact: { version: 1, currency: 'GBP', complete: false } });
  assert(!JSON.stringify(first).includes('private@example.test'));
  assert(!JSON.stringify(first).includes('pi_private'));
  put('bookings', { status: 'confirmed', _creationTime: first.createdThrough + 1, depositAmount: 0, total: 1 });
  const second = await historyPage.handler({ db }, { ...args, createdThrough: first.createdThrough,
    paginationOpts: { cursor: first.continueCursor, numItems: 2 } });
  assert.equal(second.isDone, true);
  assert.deepEqual(second.rows, [{ bookingId: legacy._id, revision: 0, observedRevision: 0,
    candidateFact: { version: 1, currency: 'GBP', complete: false } }]);
  console.log('Rental Manager revenue history feed checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

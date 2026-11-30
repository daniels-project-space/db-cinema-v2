const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');

const retrieved = [];
class Stripe {
  checkout = { sessions: { retrieve: async id => {
    retrieved.push(id);
    if (id === 'cs-extension-0') throw Error('temporary provider failure');
    return { id, status: 'open', payment_status: 'unpaid' };
  } } };
}
setMock('stripe', { __esModule: true, default: Stripe });
const extensions = load('convex/rentalExtensions.ts');
const payments = load('convex/rentalExtensionPayments.ts');
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';

const queue = [];
const ctx = {
  db,
  scheduler: { runAfter: async (delay, ref, args) => queue.push({ ref, args }) },
  runMutation: async (ref, args) => {
    assert.equal(ref, 'rentalExtensions.expirePendingCreditRequests');
    return extensions.expirePendingCreditRequests.handler(ctx, args);
  },
  runQuery: async (ref, args) => {
    assert.equal(ref, 'rentalExtensions.pendingPayments');
    return extensions.pendingPayments.handler(ctx, args);
  },
};

(async () => {
  for (let index = 0; index < 120; index++) put('booking_change_requests', { type: 'reschedule', status: 'approved' });
  for (let index = 0; index < 101; index++) put('booking_change_requests', { type: 'extend', status: 'approved', stripePaymentLinkId: `cs-extension-${index}`, expiresAt: Date.now() + 3600000 });
  const first = await extensions.pendingPayments.handler(ctx, { status: 'approved', cursor: null });
  assert.equal(first.page.length, 100, 'other change types cannot consume the extension page');
  assert.equal(first.isDone, false);
  await db.patch(first.page[0]._id, { status: 'applied' });
  const next = await extensions.pendingPayments.handler(ctx, { status: 'approved', cursor: first.continueCursor });
  assert.equal(next.page[0].stripePaymentLinkId, 'cs-extension-100', 'a row leaving the indexed status does not skip the next page');
  const repeated = await extensions.pendingPayments.handler(ctx, { status: 'approved', cursor: first.continueCursor });
  assert.deepEqual(repeated.page.map(row => row._id), next.page.map(row => row._id), 'replayed continuation returns the same remaining work');
  await db.patch(first.page[0]._id, { status: 'approved' });
  await payments.reconcile.handler(ctx, {});
  const previousError = console.error;
  console.error = () => {};
  try {
    while (queue.length) {
      const task = queue.shift();
      if (task.ref === 'rentalExtensions.auditMissingCreditExpiry') { await extensions.auditMissingCreditExpiry.handler(ctx, task.args); continue; }
      assert.equal(task.ref, 'rentalExtensionPayments.reconcile');
      await payments.reconcile.handler(ctx, task.args);
    }
  } finally { console.error = previousError; }
  assert.equal(retrieved.length, 101, 'a provider failure in the first page cannot starve later payments');
  assert(retrieved.includes('cs-extension-100'));
  console.log('Extension reconciliation pagination regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

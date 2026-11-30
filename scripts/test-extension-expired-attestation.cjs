const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');

let session;
class Stripe {
  checkout = { sessions: { retrieve: async () => ({ ...session }), expire: async () => ({ ...session, status: 'expired' }) } };
}
setMock('stripe', { __esModule: true, default: Stripe });
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
const payments = load('convex/rentalExtensionPayments.ts');

(async () => {
  const request = { _id: 'request-fixture', type: 'extend', status: 'awaiting_payment', priceDelta: 10, stripePaymentLinkId: 'cs_test_fixture', approvalReason: 'Approved', expiresAt: 1 };
  session = { id: request.stripePaymentLinkId, mode: 'payment', currency: 'gbp', amount_total: 1000, status: 'expired', metadata: { changeRequestId: request._id } };
  const mutations = [];
  const ctx = {
    runQuery: async ref => ref === 'rentalExtensions.context' ? { request } : { page: [request], isDone: true },
    runMutation: async (ref, args) => { mutations.push(ref); if (ref === 'rentalExtensions.prepare') return request; },
    scheduler: { runAfter: async () => {} },
  };
  await assert.rejects(payments.withdraw.handler(ctx, { token: 'admin', requestId: request._id }), /processing|review/i);
  assert(!mutations.includes('rentalExtensions.close'), 'withdrawal cannot release an ambiguously paid session');
  const log = console.error; console.error = () => {};
  try { await payments.reconcile.handler(ctx, { status: 'awaiting_payment' }); } finally { console.error = log; }
  assert(!mutations.includes('rentalExtensions.close'), 'reconciliation cannot release an ambiguously paid session');
  request.ownershipInvalidatedAt = 1;
  console.error = () => {};
  try { await payments.reconcile.handler(ctx, { status: 'awaiting_payment' }); } finally { console.error = log; }
  assert(!mutations.includes('rentalExtensions.close'), 'ownership-invalidated recovery also retains ambiguous sessions');
  delete request.ownershipInvalidatedAt;
  session.payment_status = 'unpaid';
  session.id = 'cs_test_other';
  console.error = () => {};
  try { await payments.reconcile.handler(ctx, { status: 'awaiting_payment' }); } finally { console.error = log; }
  assert(!mutations.includes('rentalExtensions.close'), 'reconciliation cannot release a mismatched session');
  session.id = request.stripePaymentLinkId;
  await payments.reconcile.handler(ctx, { status: 'awaiting_payment' });
  assert(mutations.includes('rentalExtensions.close'), 'a matching explicitly unpaid expired session can close');
  console.log('PASS extension expired-session provider attestation');
})().catch(error => { console.error(error); process.exitCode = 1; });

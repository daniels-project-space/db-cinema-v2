const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');

let session;
class Stripe {
  checkout = { sessions: {
    retrieve: async () => ({ ...session }),
    expire: async () => ({ ...session, status: 'expired' }),
  } };
}
setMock('stripe', { __esModule: true, default: Stripe });
const extensions = load('convex/rentalExtensions.ts');
const payments = load('convex/rentalExtensionPayments.ts');
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';

(async () => {
  const request = put('booking_change_requests', { type: 'extend', status: 'awaiting_payment', priceDelta: 10, stripePaymentLinkId: 'cs_test_race', approvalReason: 'Approved' });
  session = { id: request.stripePaymentLinkId, mode: 'payment', currency: 'gbp', amount_total: 1000, status: 'open', payment_status: 'unpaid', url: 'https://checkout.stripe.com/c/pay/cs_test_race', metadata: { changeRequestId: request._id } };
  const snapshot = { ...request };
  const ctx = {
    db,
    runQuery: async () => ({ request: snapshot }),
    runMutation: async (ref, args) => {
      if (ref === 'adminAuth.assertAdminInternal') return;
      if (ref === 'rentalExtensions.prepare') return snapshot;
      if (ref === 'rentalExtensions.close') {
        await db.patch(request._id, { status: 'applied' });
        return extensions.close.handler({ db }, args);
      }
      throw Error(`Unexpected mutation: ${ref}`);
    },
  };
  await assert.rejects(payments.withdraw.handler(ctx, { token: 'admin', requestId: request._id }), /already applied|payment|refresh/i);
  assert.equal(request.status, 'applied');
  console.log('Extension withdrawal settlement race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

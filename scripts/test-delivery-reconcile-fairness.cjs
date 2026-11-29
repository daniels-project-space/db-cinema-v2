const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');

setMock('stripe', { default: class Stripe {
  constructor() { this.checkout = { sessions: { create: async () => { throw Error('temporary provider error'); } } }; }
} });
process.env.STRIPE_SECRET_KEY = 'test-only';
const delivery = load('convex/rentalDelivery.ts');
const state = load('convex/rentalDeliveryState.ts');

(async () => {
  const now = Date.now();
  const quotes = Array.from({ length: 100 }, (_, index) => ({ _id: `quote-${index}`, status: 'creating_checkout', checkoutParams: '{}', checkoutExpiresAt: now + 60000, updatedAt: now - 600000 }));
  const rotated = [];
  const originalError = console.error;
  console.error = () => {};
  try {
    await delivery.reconcile.handler({
      runQuery: async () => quotes,
      runMutation: async (ref, args) => { if (String(ref) === 'rentalDeliveryState.rotateCreatingReconcile') rotated.push(args); },
    }, {});
  } finally { console.error = originalError; }
  assert.equal(rotated.length, 100, 'failed creation recovery in a full batch yields to later quotes');
  assert.deepEqual(rotated[0], { id: 'quote-0', updatedAt: quotes[0].updatedAt, checkoutParams: '{}' });
  const quote = { ...quotes[0] };
  const ctx = { db: { get: async () => quote, patch: async (_id, changes) => Object.assign(quote, changes) } };
  assert.equal(await state.rotateCreatingReconcile.handler(ctx, rotated[0]), true);
  assert(quote.updatedAt > rotated[0].updatedAt);
  assert.equal(await state.rotateCreatingReconcile.handler(ctx, rotated[0]), false, 'stale rotations cannot overwrite a concurrent change');
  quote.updatedAt = rotated[0].updatedAt; quote.checkoutSessionId = 'cs_existing';
  assert.equal(await state.rotateCreatingReconcile.handler(ctx, rotated[0]), false, 'a bound payment session is never rotated as an unbound creation');
  console.log('PASS delivery creation recovery queue fairness');
})().catch(error => { console.error(error); process.exitCode = 1; });

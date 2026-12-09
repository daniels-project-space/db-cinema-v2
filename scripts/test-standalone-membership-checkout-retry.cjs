const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');

const now = Date.now();
let clock = now;
let provider;
let webhookEvent;
const attempts = [];
let priceReads = 0;
let loseFirstCreate = true;
const knownSessions = new Map();
const sessionByKey = new Map();
const retrieve = async (id) => {
  assert(knownSessions.has(id), 'Only exact provider session IDs can be retrieved');
  return structuredClone(knownSessions.get(id));
};
h.setMock('stripe', { default: class Stripe {
  webhooks = { constructEvent: () => webhookEvent };
  customers = { retrieve: async (id) => ({ id, metadata: {} }) };
  prices = { list: async () => ({ data: [{ id: `price_fixture_${++priceReads}`, currency: 'gbp', unit_amount: 1900, recurring: { interval: 'month' } }] }) };
  checkout = { sessions: {
    create: async (params, { idempotencyKey }) => {
      attempts.push({ params: structuredClone(params), idempotencyKey });
      if (!sessionByKey.has(idempotencyKey)) {
        provider = { id: `cs_fixture_${knownSessions.size + 1}`, mode: params.mode, customer: params.customer, metadata: params.metadata, url: `https://checkout.stripe.test/member/${knownSessions.size + 1}`, status: 'open', payment_status: 'unpaid', currency: 'gbp', amount_total: 0 };
        knownSessions.set(provider.id, provider);
        sessionByKey.set(idempotencyKey, provider);
      } else {
        provider = sessionByKey.get(idempotencyKey);
      }
      if (loseFirstCreate) {
        loseFirstCreate = false;
        throw Error('Synthetic loss of the response after Stripe created the session');
      }
      return { ...provider, status: 'open', payment_status: 'unpaid' };
    },
    retrieve,
    list: async ({ customer }) => ({ data: [...knownSessions.values()].filter((session) => session.customer === customer), has_more: false }),
  } };
} });

const { startMembership, finalize, stripeWebhook } = h.load('convex/checkout.ts');
const { MEMBERSHIP_TERMS_VERSION } = h.load('shared/membership.ts');
const mutations = h.load('convex/membershipBenefits.ts');
const account = h.put('accounts', { email: 'member@example.invalid', stripeCustomerId: 'cus_fixture' });
let signedInAccount = account;
const ctx = {
  db: h.db,
  runQuery: async (ref) => { assert.equal(ref, 'accounts._byToken'); return signedInAccount; },
  runMutation: async (ref, args) => mutations[ref.split('.')[1]].handler(ctx, args),
};
const args = { token: 'fixture-token', tier: 'plus', intro: 'trial', origin: 'https://fixture.invalid', requestId: 'fixture-membership-first-000001', termsVersion: MEMBERSHIP_TERMS_VERSION };
const checkout = (overrides = {}) => startMembership.handler(ctx, { ...args, ...overrides });

async function main() {
  Object.assign(process.env, { RENTAL_CHECKOUT_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'fixture-webhook-secret', APP_URL: args.origin });
  const realClock = Date.now;
  Date.now = () => clock;
  try {
    await assert.rejects(checkout(), /Synthetic loss/);
    const saved = h.tables.get('membership_checkouts')[0];
    assert.deepEqual(JSON.parse(saved.sessionParams), attempts[0].params, 'Exact Stripe parameters are committed before creation');
    account.email = 'changed@example.invalid';
    assert.equal((await checkout()).url, provider.url);
    assert.equal(priceReads, 1, 'Retry cannot replace the original recurring price or customer metadata');
    assert.deepEqual(attempts[1], attempts[0]);
    assert.equal(saved.sessionId, provider.id);
    assert.equal((await checkout({ requestId: 'fixture-membership-refresh-0001' })).url, provider.url, 'Reloading the membership page reuses the previously opened session');
    await assert.rejects(checkout({ requestId: 'fixture-membership-other-plan-01', tier: 'pro' }), /already have a membership checkout open/);
    provider.customer = 'cus_different';
    await assert.rejects(checkout(), /does not match/);
    provider.customer = account.stripeCustomerId;
    provider.metadata = { ...provider.metadata, membershipCheckoutId: 'membership_checkouts-foreign' };
    await assert.rejects(checkout(), /does not match/);
    provider.metadata = attempts[0].params.metadata;
    provider.status = 'complete';
    provider.payment_status = 'unpaid';
    await assert.rejects(checkout(), /still resolving/);
    assert.deepEqual(await finalize.handler(ctx, { sessionId: provider.id }), { bookingId: null, paid: false }, 'A completed but unpaid standalone checkout cannot activate the membership from the success page');
    webhookEvent = { type: 'checkout.session.completed', data: { object: { ...provider, payment_status: 'paid' } } };
    assert.equal(await stripeWebhook.handler(ctx, { body: '{}', sig: 'fixture-signature' }), true, 'An old event payload cannot activate a standalone membership if the current Stripe Session shows unpaid');
    provider.payment_status = 'no_payment_required';
    provider.subscription = 'sub_fixture';
    assert.equal((await checkout()).url, `${args.origin}/checkout/success?session_id=${provider.id}`);
    saved.sessionId = undefined;
    clock += 24 * 60 * 60_000;
    assert.equal((await checkout()).url, `${args.origin}/checkout/success?session_id=${provider.id}`);
    assert.equal(attempts.length, 2, 'An aged saved attempt is only looked up at Stripe');
    assert.equal(h.tables.get('membership_checkouts').length, 1);
    const newRequest = { requestId: 'fixture-membership-second-00001' };
    assert.equal((await checkout(newRequest)).url, `${args.origin}/checkout/success?session_id=${provider.id}`, 'A fresh request cannot create another subscription while the previous payment awaits the webhook');
    await assert.rejects(checkout({ ...newRequest, tier: 'pro' }), /previous plan is still linked/);
    provider.status = 'expired';
    provider.payment_status = 'unpaid';
    provider.subscription = null;
    await assert.rejects(checkout(), (error) => error.data?.code === 'MEMBERSHIP_CHECKOUT_EXPIRED');
    assert.equal(saved.state, 'expired');
    assert.equal(attempts.length, 2, 'An expired request ID cannot create a new charge');
    assert.equal((await checkout(newRequest)).url, 'https://checkout.stripe.test/member/2');
    assert.equal(new Set(attempts.map(({ idempotencyKey }) => idempotencyKey)).size, 2, 'Only the explicitly new request opens another Checkout Session');

    signedInAccount = h.put('accounts', { email: 'never-created@example.invalid', stripeCustomerId: 'cus_prepared' });
    const prepared = h.put('membership_checkouts', {
      accountId: signedInAccount._id, tier: args.tier, intro: args.intro, requestId: args.requestId, termsVersion: args.termsVersion,
      createdAt: clock - 8 * 60_000, expiresAt: clock + 27 * 60_000, state: 'creating', standaloneCheckout: true,
    });
    prepared.sessionParams = JSON.stringify({
      mode: 'subscription', customer: signedInAccount.stripeCustomerId, expires_at: Math.floor(prepared.expiresAt / 1000),
      metadata: { membershipCheckoutId: prepared._id, membershipTier: prepared.tier, membershipTerms: prepared.termsVersion },
    });
    await assert.rejects(checkout(), (error) => error.data?.code === 'MEMBERSHIP_CHECKOUT_PENDING');
    assert.equal(attempts.length, 3, 'A saved POST that never reached Stripe is not replayed with fewer than 30 minutes remaining');
    clock = prepared.expiresAt + 1000;
    await assert.rejects(checkout(), (error) => error.data?.code === 'MEMBERSHIP_CHECKOUT_EXPIRED');
    assert.equal(prepared.state, 'expired');
    assert.equal(attempts.length, 3);

    signedInAccount = h.put('accounts', { email: 'legacy@example.invalid', stripeCustomerId: 'cus_legacy' });
    const legacy = h.put('membership_checkouts', {
      accountId: signedInAccount._id, tier: args.tier, intro: args.intro, requestId: args.requestId, termsVersion: args.termsVersion,
      createdAt: clock - 2 * 60_000, expiresAt: clock + 29 * 60_000, state: 'creating',
    });
    const legacySession = {
      id: 'cs_legacy', mode: 'subscription', customer: signedInAccount.stripeCustomerId, status: 'open', payment_status: 'unpaid',
      url: 'https://checkout.stripe.test/member/legacy', metadata: { membershipCheckoutId: legacy._id, membershipTier: legacy.tier, membershipTerms: legacy.termsVersion },
    };
    knownSessions.set(legacySession.id, legacySession);
    assert.equal((await checkout()).url, legacySession.url, 'Legacy rows with no saved parameters recover the exact provider Session');
    assert.equal(legacy.sessionId, legacySession.id);
    assert.equal((await checkout(newRequest)).url, legacySession.url, 'The same legacy plan survives a page reload after binding');
    await assert.rejects(checkout({ ...newRequest, tier: 'pro' }), /already have a membership checkout open/);
    assert.equal(attempts.length, 3, 'Neither legacy lookup created a new Stripe Session');

    clock = legacy.expiresAt + 1000;
    legacySession.status = 'complete';
    legacySession.payment_status = 'no_payment_required';
    legacySession.amount_total = 0;
    legacySession.subscription = 'sub_legacy_paid';
    for (const wasBound of [true, false]) {
      if (!wasBound) legacy.sessionId = undefined;
      const combined = await mutations.reserveCheckout.handler(ctx, {
        accountId: signedInAccount._id, tier: 'pro', intro: 'none',
        termsVersion: args.termsVersion, requestId: 'fixture-combined-with-old-membership-0001',
      });
      assert.equal(combined._id, legacy._id, 'A rental with membership must recover the prior standalone attempt first');
      assert.equal(combined.reconcileStandaloneBeforeContinuing, true);
      assert.equal((await checkout(newRequest)).url, `${args.origin}/checkout/success?session_id=${legacySession.id}`);
      assert.equal(legacy.sessionId, legacySession.id);
      assert.equal(attempts.length, 3, 'A completed legacy Session cannot open another subscription');
    }

    signedInAccount = h.put('accounts', { email: 'legacy-orphans@example.invalid', stripeCustomerId: 'cus_legacy_orphans' });
    const orphans = [3, 2].map((days) => h.put('membership_checkouts', {
      accountId: signedInAccount._id, tier: args.tier, intro: args.intro, requestId: `fixture-orphan-${days}`,
      termsVersion: args.termsVersion, createdAt: clock - days * 86_400_000, expiresAt: clock - days * 86_400_000 + 35 * 60_000, state: 'creating',
    }));
    assert.equal((await checkout(newRequest)).url, 'https://checkout.stripe.test/member/4');
    assert.deepEqual(orphans.map(row => row.state), ['expired', 'expired'], 'Only confirmed nonexistent legacy attempts are cleared');
    assert.equal(attempts.length, 4, 'Proving prior legacy attempts never reached Stripe permits exactly one new Session');
  } finally {
    Date.now = realClock;
  }
}
main().then(() => console.log('PASS standalone membership checkout replay and provider reconciliation')).catch((error) => { console.error(error); process.exitCode = 1; });

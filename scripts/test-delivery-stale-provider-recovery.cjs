const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');

let providerSession, expireCalls = 0, expiresAsPaid = false, expireUnknown = false, intentId = 'pi_test';
setMock('stripe', { default: class Stripe {
  constructor() {
    this.checkout = { sessions: {
      retrieve: async () => ({ ...providerSession }),
      create: async () => ({ ...providerSession }),
      expire: async () => { expireCalls++; if (expireUnknown) throw Error('provider timeout'); providerSession = { ...providerSession, status: expiresAsPaid ? 'complete' : 'expired', payment_status: expiresAsPaid ? 'paid' : 'unpaid' }; },
    } };
    this.paymentIntents = { retrieve: async () => ({ id: intentId, status: 'succeeded', amount_received: 1800, currency: 'gbp', metadata: providerSession.metadata }) };
  }
} });
process.env.STRIPE_SECRET_KEY = 'test-only';
const delivery = load('convex/rentalDelivery.ts');
const { rentalDeliveryBookingFingerprint } = load('shared/rentalDeliveryQuote.ts');
const { renterHandoverDetailsReady } = load('shared/renterRentalActionGate.ts');
const { hasBlockingRentalOperation } = load('convex/lib/rentalOperationFence.ts');
const booking = { _id: 'booking-1', status: 'confirmed', fulfilment: 'pickup', activeDeliveryQuoteId: 'quote-1', pickupTime: '12:00', lineItems: [] };
const quote = { _id: 'quote-1', bookingId: booking._id, accountId: 'account-1', status: 'checkout_open', checkoutSessionId: 'cs_test_1', acceptedAt: 1, amountPence: 1800, bookingFingerprint: rentalDeliveryBookingFingerprint(booking) };
const base = { id: quote.checkoutSessionId, mode: 'payment', status: 'open', payment_status: 'unpaid', currency: 'gbp', amount_total: 1800, metadata: { purpose: 'rental_delivery', rentalDeliveryQuoteId: quote._id, bookingId: booking._id, cardDuePence: '1800', creditAppliedPence: '0' } };
let mutations, actions;
const ctx = {
  runQuery: async ref => String(ref) === 'rentalDeliveryState.pendingReconcile' ? [quote] : { quote, booking, sourceAllowed: true, current: renterHandoverDetailsReady(booking) && booking.status === 'confirmed' && booking.fulfilment === 'pickup' && !booking.deliveryLegs && !hasBlockingRentalOperation(booking, { ownDeliveryId: quote._id }) && booking.activeDeliveryQuoteId === quote._id && rentalDeliveryBookingFingerprint(booking) === quote.bookingFingerprint },
  runMutation: async (ref, args) => { mutations.push({ ref: String(ref), args }); return true; },
  runAction: async (ref, args) => { actions.push({ ref: String(ref), args }); return {}; },
};

(async () => {
  booking.pickupTime = '13:00'; providerSession = { ...base }; mutations = []; actions = [];
  await delivery.reconcile.handler(ctx, {});
  assert.equal(expireCalls, 1, 'a stale open Stripe session is actively expired');
  assert.equal(mutations[0].ref, 'rentalDeliveryState.expire', 'credit can only be released after Stripe confirms expiry');
  providerSession = { ...base }; mutations = []; actions = []; expiresAsPaid = true;
  await delivery.reconcile.handler(ctx, {});
  assert.equal(actions[0].ref, 'rentalDelivery.finalizePaid', 'a payment racing expiry goes through verified payment finalization');
  assert.equal(mutations.length, 0, 'a paid race never releases account credit');
  providerSession = { ...base }; mutations = []; actions = []; expireUnknown = true;
  await delivery.reconcile.handler(ctx, {});
  assert.equal(mutations.length, 0, 'an uncertain expiry with an open session leaves credit and booking untouched');
  assert.equal(actions.length, 0);
  expireUnknown = false;
  providerSession = { ...base, metadata: { ...base.metadata, bookingId: 'different' } }; mutations = []; actions = []; const before = expireCalls;
  await delivery.reconcile.handler(ctx, {});
  assert.equal(expireCalls, before, 'a mismatched Stripe session is never expired');
  assert.equal(mutations.length, 0);
  quote.creditOptIn = true; quote.cardDuePence = 1800; quote.creditAppliedPence = 200;
  providerSession = { ...base, metadata: { ...base.metadata, creditAppliedPence: '0' } }; mutations = []; actions = [];
  await delivery.reconcile.handler(ctx, {});
  assert.equal(expireCalls, before, 'a mismatched credit allocation is never expired at the provider');
  assert.equal(mutations.length, 0);
  delete quote.creditOptIn; delete quote.cardDuePence; delete quote.creditAppliedPence;
  providerSession = { ...base, status: 'expired', payment_status: 'paid' }; mutations = []; actions = [];
  await delivery.reconcile.handler(ctx, {});
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'an inconsistent expired provider response cannot release credit');
  providerSession = { ...base, status: 'expired', payment_status: 'unpaid', amount_total: 1 }; mutations = [];
  await delivery.reconcile.handler(ctx, {});
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'a mismatched expired provider response cannot release credit');
  providerSession = { ...base }; mutations = []; actions = []; expiresAsPaid = false;
  await delivery.cancelQuote.handler(ctx, { token: 'admin', id: quote._id });
  assert(mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'admin cancellation closes only after confirmed unpaid expiry');
  providerSession = { ...base }; mutations = []; actions = []; expiresAsPaid = true;
  await assert.rejects(delivery.cancelQuote.handler(ctx, { token: 'admin', id: quote._id }), /processing or needs review/);
  assert(actions.some(call => call.ref === 'rentalDelivery.finalizePaid'), 'an admin cancellation race finalizes the paid session');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  providerSession = { ...base }; mutations = []; actions = []; expireUnknown = true;
  await assert.rejects(delivery.cancelQuote.handler(ctx, { token: 'admin', id: quote._id }), /processing or needs review/);
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'a timed-out cancellation cannot release credit');
  expireUnknown = false; expiresAsPaid = false;
  quote.checkoutParams = '{}'; quote.checkoutExpiresAt = Date.now() - 1000;
  providerSession = { ...base }; mutations = []; actions = [];
  assert.equal((await delivery.recoverQuotePayment.handler(ctx, { token: 'admin', id: quote._id })).status, 'expired');
  assert(mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'recovery re-reads verified unpaid expiry');
  providerSession = { ...base }; mutations = []; actions = []; expiresAsPaid = true;
  assert.equal((await delivery.recoverQuotePayment.handler(ctx, { token: 'admin', id: quote._id })).status, 'processing');
  assert(actions.some(call => call.ref === 'rentalDelivery.finalizePaid'), 'recovery handles payment racing expiry');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  providerSession = { ...base }; mutations = []; actions = [];
  const finalizedCtx = { ...ctx, runAction: async (ref, args) => { actions.push({ ref: String(ref), args }); quote.status = 'paid'; return {}; } };
  assert.equal((await delivery.recoverQuotePayment.handler(finalizedCtx, { token: 'admin', id: quote._id })).status, 'paid', 'recovery reports the persisted finalized payment after an expiry race');
  quote.status = 'checkout_open'; providerSession = { ...base }; mutations = []; actions = [];
  const unappliedCtx = { ...ctx, runAction: async () => { throw Error('payment could not be applied'); } };
  await assert.rejects(delivery.recoverQuotePayment.handler(unappliedCtx, { token: 'admin', id: quote._id }), /could not be applied/, 'an unapplied paid race is not reported as paid or processing');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  providerSession = { ...base, status: 'complete', payment_status: 'paid' };
  const duplicateCtx = { ...ctx, runAction: async () => ({ paid: true, review: true }) };
  assert.equal((await delivery.recoverQuotePayment.handler(duplicateCtx, { token: 'admin', id: quote._id })).status, 'needs_review', 'a paid provider result alone does not prove delivery was applied');
  await assert.rejects(delivery.cancelQuote.handler(duplicateCtx, { token: 'admin', id: quote._id }), /needs review/, 'cancellation does not claim that unapplied delivery was recorded');
  const changedSessionCtx = { ...ctx, runAction: async () => { quote.status = 'paid'; quote.checkoutSessionId = 'cs_other'; return { paid: true }; } };
  assert.equal((await delivery.recoverQuotePayment.handler(changedSessionCtx, { token: 'admin', id: quote._id })).status, 'needs_review', 'a different applied session is not proof that this payment was applied');
  quote.status = 'checkout_open'; quote.checkoutSessionId = base.id;
  expiresAsPaid = false;
  quote.status = 'creating_checkout'; quote.checkoutSessionId = undefined; quote.checkoutExpiresAt = Date.now() + 60000;
  providerSession = { ...base, status: 'complete', payment_status: 'paid' }; mutations = []; actions = [];
  const bindingCtx = { ...ctx, runMutation: async (ref, args) => { mutations.push({ ref: String(ref), args }); if (String(ref) === 'rentalDeliveryState.bindRecoveredSession') quote.checkoutSessionId = args.sessionId; return true; } };
  await delivery.reconcile.handler(bindingCtx, {});
  assert(mutations.some(call => call.ref === 'rentalDeliveryState.bindRecoveredSession'), 'a paid session recovered before binding is durably linked');
  assert(actions.some(call => call.ref === 'rentalDelivery.finalizePaid'), 'the recovered paid session enters normal verified finalization');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  quote.checkoutSessionId = undefined; quote.status = 'creating_checkout';
  providerSession = { ...base, url: 'https://checkout.stripe.com/c/pay/fixture' }; mutations = []; actions = [];
  const staleBindingCtx = { ...bindingCtx, runMutation: async (ref, args) => {
    mutations.push({ ref: String(ref), args });
    if (String(ref) === 'rentalDeliveryState.bindRecoveredSession') { quote.checkoutSessionId = args.sessionId; quote.status = 'checkout_open'; }
    if (String(ref) === 'rentalDeliveryState.bindSession') throw Error('rental changed');
    return true;
  } };
  const originalError = console.error; console.error = () => {};
  try { await delivery.reconcile.handler(staleBindingCtx, {}); } finally { console.error = originalError; }
  assert.equal(quote.checkoutSessionId, base.id, 'a stale recovered session remains bound to its quote');
  assert(mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'a stale recovered session is closed in the same reconciliation pass after provider confirmation');
  quote.status = 'creating_checkout'; quote.checkoutSessionId = undefined; providerSession = { ...base, url: 'https://checkout.stripe.com/c/pay/fixture' }; mutations = []; actions = []; expiresAsPaid = true;
  console.error = () => {};
  try { await delivery.reconcile.handler(staleBindingCtx, {}); } finally { console.error = originalError; }
  assert(actions.some(call => call.ref === 'rentalDelivery.finalizePaid'), 'payment racing stale bind recovery is finalized, not released');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  expiresAsPaid = false;
  const pickupDay = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
  Object.assign(booking, { paidConfirmedAt: Date.now(), verificationProvider: 'didit', idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: Date.now(), verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' }, lineItems: [{ listingId: 'listing-1', start: pickupDay, end: pickupDay + 86400000, qty: 1 }] });
  quote.bookingFingerprint = rentalDeliveryBookingFingerprint(booking);
  quote.status = 'creating_checkout'; quote.checkoutSessionId = undefined; providerSession = { ...base, url: 'https://checkout.stripe.com/c/pay/fixture' }; mutations = []; actions = [];
  const beforeFresh = expireCalls;
  console.error = () => {};
  try { await delivery.reconcile.handler(staleBindingCtx, {}); } finally { console.error = originalError; }
  assert.equal(expireCalls, beforeFresh, 'a transient bind error does not expire a current quote');
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
  for (const [field, value] of Object.entries({ paidConfirmedAt: undefined, cancellationDecision: {}, returnDecision: {}, activeAdditionId: 'other', activeDeliveryQuoteId: 'other', activeExtensionId: 'other', activePriceAdjustmentId: 'other', activeItemSwapId: 'other' })) {
    const prior = booking[field]; booking[field] = value;
    quote.status = 'checkout_open'; quote.checkoutSessionId = base.id; providerSession = { ...base }; mutations = []; actions = [];
    const before = expireCalls;
    await delivery.reconcile.handler(ctx, {});
    assert.equal(expireCalls, before + 1, `reconciliation closes a session when ${field} makes the quote stale`);
    assert(mutations.some(call => call.ref === 'rentalDeliveryState.expire'));
    booking[field] = prior;
  }
  booking.pickupTime = '14:00';
  quote.status = 'creating_checkout'; quote.checkoutSessionId = undefined; providerSession = { ...base, url: 'https://checkout.stripe.com/c/pay/fixture' }; mutations = []; actions = []; expireUnknown = true;
  console.error = () => {};
  try { await delivery.reconcile.handler(staleBindingCtx, {}); } finally { console.error = originalError; }
  assert(!mutations.some(call => call.ref === 'rentalDeliveryState.expire'), 'a timeout closing a stale recovered session preserves the booking and credit');
  expireUnknown = false;
  quote.status = 'checkout_open'; quote.checkoutSessionId = base.id;
  providerSession = { ...base, status: 'complete', payment_status: 'paid', payment_intent: 'pi_test' }; mutations = [];
  intentId = 'pi_different';
  await assert.rejects(delivery.finalizePaid.handler(ctx, { id: quote._id, sessionId: quote.checkoutSessionId }), /does not match/);
  assert.equal(mutations.length, 0, 'a different payment intent cannot settle or change the quote');
  intentId = 'pi_test';
  const failCtx = { ...ctx, runMutation: async (ref, args) => { mutations.push({ ref: String(ref), args }); if (String(ref) === 'rentalDeliveryState.markPaid') throw Error('rental changed'); return true; } };
  for (const invalid of [{ mode: 'setup' }, { currency: 'usd' }, { metadata: { ...base.metadata, purpose: 'other' } }, { id: 'cs_other' }]) {
    providerSession = { ...base, status: 'complete', payment_status: 'paid', payment_intent: 'pi_test', ...invalid }; mutations = [];
    await assert.rejects(delivery.finalizePaid.handler(failCtx, { id: quote._id, sessionId: quote.checkoutSessionId }), /not confirmed/);
    assert.equal(mutations.length, 0, 'a mismatched provider session cannot mark a delivery paid');
  }
  providerSession = { ...base, status: 'complete', payment_status: 'paid', payment_intent: 'pi_test' }; mutations = [];
  await assert.rejects(delivery.finalizePaid.handler(failCtx, { id: quote._id, sessionId: quote.checkoutSessionId }), /rental changed/);
  assert.equal(mutations[1].ref, 'rentalDeliveryRecovery.flagPaidUnapplied', 'verified capture that cannot apply creates an admin recovery alert');
  quote.status = 'creating_checkout'; quote.checkoutSessionId = undefined; quote.checkoutParams = '{}'; mutations = [];
  await delivery.finalizePaid.handler(ctx, { id: quote._id, sessionId: base.id });
  assert.deepEqual(mutations.map(call => call.ref), ['rentalDeliveryState.bindRecoveredSession', 'rentalDeliveryState.markPaid'], 'a verified paid webhook binds the lost session before settlement');
  mutations = [];
  const raceCtx = { ...ctx, runMutation: async (ref, args) => {
    mutations.push({ ref: String(ref), args });
    if (String(ref) === 'rentalDeliveryState.bindRecoveredSession') { quote.checkoutSessionId = 'cs_winner'; throw Error('A different delivery payment is already attached.'); }
    return true;
  } };
  assert.equal((await delivery.finalizePaid.handler(raceCtx, { id: quote._id, sessionId: base.id })).review, true);
  assert.deepEqual(mutations.map(call => call.ref), ['rentalDeliveryState.bindRecoveredSession', 'rentalDeliveryRecovery.flagDuplicatePaid'], 'a concurrent winning bind cannot cause a second application');
  quote.status = 'paid'; quote.checkoutSessionId = base.id; mutations = [];
  providerSession = { ...base, id: 'cs_duplicate', status: 'complete', payment_status: 'paid', payment_intent: 'pi_test' };
  assert.equal((await delivery.finalizePaid.handler(ctx, { id: quote._id, sessionId: 'cs_duplicate' })).review, true);
  assert.deepEqual(mutations.map(call => call.ref), ['rentalDeliveryRecovery.flagDuplicatePaid'], 'an extra paid session alerts without applying delivery twice');
  providerSession = { ...providerSession, amount_total: 1 }; mutations = [];
  await assert.rejects(delivery.finalizePaid.handler(ctx, { id: quote._id, sessionId: 'cs_duplicate' }), /not confirmed/);
  assert.equal(mutations.length, 0, 'unattested duplicate evidence never alerts or changes the rental');
  quote.status = 'checkout_open'; quote.checkoutSessionId = base.id;
  const notices = [];
  setMock('./lib/adminPush', { queueOwnerNotification: async (_ctx, payload) => { notices.push(payload); } });
  const recovery = load('convex/rentalDeliveryRecovery.ts');
  const receiptQuery = { withIndex: () => receiptQuery, take: async () => [{bookingId:quote.bookingId,accountId:quote.accountId,deliveryLegs:quote.deliveryLegs,amountPence:1800,cardPaidPence:1800,creditAppliedPence:0,issuedAt:Date.now()}] };
  const recoveryCtx = { db: { get: async () => quote, patch: async (_id, changes) => Object.assign(quote, changes), query: () => receiptQuery } };
  const paidEvidence = { id: quote._id, sessionId: quote.checkoutSessionId, paymentIntentId: 'pi_test', amountPence: 1800 };
  assert.equal(await recovery.flagPaidUnapplied.handler(recoveryCtx, paidEvidence), true);
  assert.equal(quote.paymentReviewRequired, true, 'unapplied captured payments suppress renter retry');
  assert.equal(notices.length, 1);
  assert.equal(await recovery.flagDuplicatePaid.handler(recoveryCtx, { ...paidEvidence, sessionId: 'cs_duplicate' }), true);
  assert.match(notices[1].eventKey, /^delivery-payment-duplicate:/);
  assert.equal(await recovery.flagDuplicatePaid.handler(recoveryCtx, paidEvidence), false);
  assert.match(notices[0].eventKey, /^delivery-payment-unapplied:/);
  assert.equal(await recovery.flagPaidUnapplied.handler(recoveryCtx, { ...paidEvidence, sessionId: 'cs_wrong' }), false);
  assert.equal(await recovery.flagPaidUnapplied.handler(recoveryCtx, { ...paidEvidence, amountPence: 1 }), false);
  quote.status = 'paid'; quote.paymentIntentId = paidEvidence.paymentIntentId;
  assert.equal(await recovery.flagPaidUnapplied.handler(recoveryCtx, paidEvidence), false, 'an already applied payment cannot create a false alert');
  assert.equal(notices.length, 2);
  console.log('PASS stale delivery Stripe expiry and paid-race reconciliation');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const now = Date.UTC(2030, 6, 1, 9), day = Date.UTC(2030, 6, 1);
const originalNow = Date.now; Date.now = () => now;
const booking = { _id: 'booking', status: 'pending_payment', lineItems: [{ start: day, pickupTime: '10:00' }] };
let provider = { id: 'session', status: 'open', payment_status: 'unpaid', metadata: { bookingId: 'booking' } }, race = false, outage = false, expireFailure = false, queryFailure = false;
const trace = [];
harness.setMock('stripe', { default: class StripeFixture {
  checkout = { sessions: { retrieve: async () => { trace.push('retrieve'); if (outage) throw Error('Synthetic outage'); return provider; }, expire: async () => { trace.push('expire'); if (expireFailure) throw Error('Synthetic expire failure'); return race ? { ...provider, status: 'complete', payment_status: 'paid', payment_intent: 'pi_test', amount_total: 10000, currency: 'gbp' } : { ...provider, status: 'expired' }; } } };
  paymentIntents = { retrieve: async () => ({ id: 'pi_test', status: 'succeeded', amount_received: 10000, currency: 'gbp' }) };
} });
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
const bookings = harness.load('convex/bookings.ts'), checkout = harness.load('convex/checkout.ts');
const scheduled = [], mutations = [];
const ctx = {
  db: { get: async () => booking, patch: async (_, value) => Object.assign(booking, value) },
  scheduler: { runAfter: async (...args) => scheduled.push(args) },
  runQuery: async (ref, args) => { if (queryFailure) throw Error('Synthetic query outage'); if (ref === 'bookings.pendingCheckoutAtPickup') return bookings.pendingCheckoutAtPickup.handler(ctx, args); throw Error('Unexpected query ' + ref); },
  runMutation: async (ref, args) => { mutations.push([ref,args]); if (ref === 'bookings.expireUnpaidPending') return true; if (ref === 'bookings.recordPaidCheckoutReceipt') return { closed: true }; throw Error('Unexpected mutation ' + ref); },
};
(async () => { try {
  await bookings.bindCheckoutSession.handler(ctx, { bookingId: 'booking', sessionId: 'session' });
  assert.deepEqual(scheduled[0], [0, 'checkout.expireCheckoutAtPickup', { bookingId: 'booking', sessionId: 'session', attempt: 0 }], 'The binding transaction schedules expiry at the earliest pickup');
  await bookings.bindCheckoutSession.handler(ctx, { bookingId: 'booking', sessionId: 'session' });
  assert.equal(scheduled.length, 1, 'Idempotent rebinding does not schedule duplicates');
  Date.now = () => now - 1000;
  await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert.deepEqual(scheduled.at(-1), [1000, 'checkout.expireCheckoutAtPickup', { bookingId: 'booking', sessionId: 'session', attempt: 0 }], 'Early execution reschedules rather than expiring the link');
  assert.equal(trace.length, 0);
  Date.now = () => now;
  await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert.deepEqual(trace, ['retrieve','expire']);
  assert.equal(mutations[0][0], 'bookings.expireUnpaidPending');
  assert.equal(mutations[0][1].paymentStatus, 'unpaid');
  trace.length = 0; mutations.length = 0; race = true;
  await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert(trace.includes('expire')); assert(mutations.some(row => row[0] === 'bookings.recordPaidCheckoutReceipt'));
  assert(!mutations.some(row => row[0] === 'bookings.expireUnpaidPending'), 'A racing payment is recorded, never expired locally');
  mutations.length = 0;
  const additionCalls=[];
  provider = { ...provider, metadata:{bookingId:'booking',pendingAdditionId:'addition-fixture'} };
  await checkout.expireCheckoutAtPickup.handler({...ctx,runAction:async(ref,args)=>{
    additionCalls.push([ref,args]);
    return {closed:false,status:'needs_review'};
  }}, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert.deepEqual(additionCalls,[['rentalAdditions.finalizePaid',{id:'addition-fixture',sessionId:'session'}]]);
  assert.equal(mutations.length,0,'The paid replacement is left intact while its addition needs review');
  provider = { ...provider, metadata:{bookingId:'booking'} };
  race = false; trace.length = 0; mutations.length = 0; provider = { ...provider, status: 'complete' };
  await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert.deepEqual(trace, ['retrieve']); assert.equal(mutations.length, 0, 'Processing payments are left intact');
  outage = true; trace.length = 0;
  const originalError = console.error; console.error = () => {};
  try { await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 }); } finally { console.error = originalError; }
  assert.deepEqual(scheduled.at(-1), [60000, 'checkout.expireCheckoutAtPickup', { bookingId: 'booking', sessionId: 'session', attempt: 1 }], 'Provider outages schedule a bounded retry without closing the booking');
  assert.equal(mutations.length, 0); outage = false;
  provider = { ...provider, status: 'open' }; expireFailure = true; trace.length = 0;
  console.error = () => {};
  try { await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 1 }); } finally { console.error = originalError; }
  assert.deepEqual(trace, ['retrieve','expire','retrieve'], 'A failed expiry is checked again with Stripe');
  assert.deepEqual(scheduled.at(-1), [120000, 'checkout.expireCheckoutAtPickup', { bookingId: 'booking', sessionId: 'session', attempt: 2 }], 'A still-open session receives a bounded retry');
  assert.equal(mutations.length, 0); expireFailure = false; queryFailure = true;
  console.error = () => {};
  try { await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 2 }); } finally { console.error = originalError; }
  assert.deepEqual(scheduled.at(-1), [180000, 'checkout.expireCheckoutAtPickup', { bookingId: 'booking', sessionId: 'session', attempt: 3 }], 'A temporary booking lookup failure is also retried');
  queryFailure = false;
  booking.status = 'confirmed'; trace.length = 0;
  await checkout.expireCheckoutAtPickup.handler(ctx, { bookingId: 'booking', sessionId: 'session', attempt: 0 });
  assert.equal(trace.length, 0, 'A booked rental is not touched');
  console.log('PASS checkout pickup expiry: atomic scheduling, open unpaid closure, payment race, processing and confirmed-booking safety.');
} finally { Date.now = originalNow; } })().catch(error => { console.error(error); process.exitCode = 1; });

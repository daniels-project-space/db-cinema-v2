const assert = require('node:assert/strict');
const {load, setMock} = require('./lib/rentalTestHarness.cjs');
let calls = 0;
setMock('stripe', {default: class {
  checkout = {sessions: {retrieve: async () => { calls++; throw Error('provider unavailable'); }}};
}});
const {bookingSession, retryRejected} = load('convex/didit.ts');
const booking = {stripeCheckoutSessionId:'cs_bound',verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'rejected',status:'pending_verification'};
const ctx = {runQuery: async ref => ref === 'bookings.verificationAccess' ? booking : false,
  runMutation: async () => {throw Error('unauthorized request mutated state');}};
(async () => {
  const originalKey = process.env.STRIPE_SECRET_KEY;
  try {
    for (const key of [undefined, 'fixture']) {
      if (key) process.env.STRIPE_SECRET_KEY = key;
      else delete process.env.STRIPE_SECRET_KEY;
      for (const action of [bookingSession, retryRejected]) {
        for (const checkoutSessionId of ['cs_bound', 'cs_other']) {
          await assert.rejects(action.handler(ctx,{bookingId:'booking-1',checkoutSessionId}), /sign in/i);
        }
      }
    }
    assert.equal(calls,2,'only bound capabilities reach Stripe; failed lookups disclose no booking state');
    console.log('PASS Didit session privacy: missing configuration, provider failures and unbound checkout IDs return generic authorization errors.');
  } finally {
    if (originalKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalKey;
  }
})().catch(error => {console.error(error);process.exitCode = 1;});

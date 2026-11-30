const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const accounts = h.load('convex/accounts.ts');
const holds = h.load('convex/holdRenewal.ts');
const late = h.load('convex/lateFees.ts');
const charges = h.load('convex/securityCharges.ts');
const owner = h.put('accounts', { email: 'owner@example.invalid', normalizedEmail: 'owner@example.invalid', emailVerifiedAt: Date.now() });
const foreign = h.put('accounts', { email: 'foreign@example.invalid', emailVerifiedAt: Date.now() });
h.put('normalized_account_email_migrations', { key: 'accounts-v1', cursor: null, complete: true, updatedAt: Date.now() });
h.put('sessions', { token: 'owner', accountId: owner._id, expiresAt: Date.now() + 60000 });
h.put('sessions', { token: 'foreign', accountId: foreign._id, expiresAt: Date.now() + 60000 });
const booking = h.put('bookings', { guestEmail: owner.email, status: 'confirmed', previousIntentIds: [], securityHoldPolicyVersion: '2026-10-pickup-hold-v1', depositHoldAmount: 50, depositHoldStatus: 'held' });
const charge = { _id: 'charge-fixture', bookingId: booking._id, accountId: owner._id, state: 'paid' };
const ctx = {
  runQuery: async (ref, args) => {
    if (ref === 'accounts._ownsRental') return accounts._ownsRental.handler({ db: h.db }, args);
    if (ref === 'accounts._byToken') return accounts._byToken.handler({ db: h.db }, args);
    if (ref === 'bookings.renewalContext' || ref === 'pickupSecurity.context' || ref === 'bookings.lateFeeContext') return h.db.get(args.bookingId);
    if (ref === 'securityChargeState.context') return { charge, booking };
    throw Error(`Unexpected query ${ref}`);
  },
  runMutation: async () => { throw Error('Unexpected mutation'); },
  runAction: async () => { throw Error('Unexpected action'); },
};
const args = token => ({ token, bookingId: booking._id });
async function checkHoldAccess(token, allowed) {
  for (const method of ['resume', 'sync', 'resumePickup', 'syncPickup', 'updatePickupCard']) {
    if (!allowed) await assert.rejects(holds[method].handler(ctx, args(token)), /access denied/i, method);
    else if (method === 'updatePickupCard') await assert.rejects(holds[method].handler(ctx, args(token)), /does not need/i);
    else await holds[method].handler(ctx, args(token));
  }
}
(async () => {
  await checkHoldAccess('owner', true);
  await checkHoldAccess('foreign', false);
  booking.status = 'returned';
  process.env.LATE_FEE_AUTOCOLLECT_ENABLED = 'false';
  assert.equal((await late.resume.handler(ctx, args('owner'))).status, 'paused');
  h.put('accounts', { email: owner.email, normalizedEmail: owner.email, emailVerifiedAt: Date.now() });
  await assert.rejects(late.resume.handler(ctx, args('owner')), /access denied/i);
  await assert.rejects(late.sync.handler(ctx, args('owner')), /access denied/i);
  booking.status = 'confirmed';
  await checkHoldAccess('owner', false);
  booking.accountId = owner._id;
  await checkHoldAccess('owner', true);
  await checkHoldAccess('foreign', false);
  booking.status = 'returned';
  assert.equal((await late.resume.handler(ctx, args('owner'))).status, 'paused');
  assert.equal((await charges.refresh.handler(ctx, { token: 'owner', id: charge._id })).status, 'paid');
  await assert.rejects(charges.refresh.handler(ctx, { token: 'foreign', id: charge._id }), /access denied/i);
  console.log('PASS: financial recovery handlers enforce unique legacy ownership and preserve explicit account ownership.');
})().catch(error => { console.error(error); process.exitCode = 1; });

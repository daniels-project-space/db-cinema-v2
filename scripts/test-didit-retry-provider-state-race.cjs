const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const claims = load('convex/diditReviewClaims.ts');

(async () => {
  const marker = 'a'.repeat(32);
  const booking = put('bookings', { diditSessionId: 'session-fixture', idVerifyStatus: 'requires_input', diditProviderStatus: 'Kyc Expired', diditReviewClaim: { requestId: 'retry-fixture', sessionId: 'session-fixture', decision: 'renter-resubmit', startedAt: Date.now(), outcomeUnknown: true, auditMarker: marker } });
  const args = { bookingId: booking._id, sessionId: 'session-fixture', providerStatus: 'Resubmitted', expectedMarker: marker };
  assert.equal(await claims.reconcileConfirmed.handler({ db }, args), false, 'A stale resubmission result cannot clear the lock after a different provider status replaced it');
  assert(booking.diditReviewClaim?.outcomeUnknown);
  await db.patch(booking._id, { diditProviderStatus: 'Resubmitted' });
  assert.equal(await claims.reconcileConfirmed.handler({ db }, args), true, 'Matching provider and website statuses resolve the lock');
  assert.equal(booking.diditReviewClaim, undefined);
  console.log('Didit retry provider status race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

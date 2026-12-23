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
  for (const [decision, localStatus, providerStatus] of [
    ['resubmit', 'manual_review', 'In Review'],
    ['renter-resubmit', 'rejected', 'Declined'],
    ['renter-resubmit', 'requires_input', 'Kyc Expired'],
  ]) {
    const candidate = put('bookings', {
      verificationProvider: 'didit', diditSessionId: 'session-rejected',
      guestEmail: 'renter@example.invalid', idVerifyStatus: localStatus,
      diditEventId: 'event-original', diditEventAt: 123,
      diditReviewClaim: { requestId: 'request-original', sessionId: 'session-rejected', decision,
        startedAt: Date.now(), outcomeUnknown: true, auditMarker: marker },
    });
    const release = { bookingId: candidate._id, sessionId: 'session-rejected', requestId: 'request-original' };
    const rejectedWrite = { marker, accountId: null, email: candidate.guestEmail, eventId: 'event-original',
      eventAt: 123, manualDecisionAt: null, localStatus, providerStatus };
    assert.equal(await claims.release.handler({ db }, release), false, 'An unknown result stays fenced');
    for (const change of [{ marker: 'b'.repeat(32) }, { email: 'other@example.invalid' },
      { eventId: 'new-event' }, { manualDecisionAt: 456 }, { localStatus: 'verified' }, { providerStatus: 'Approved' }]) {
      assert.equal(await claims.release.handler({ db }, { ...release, rejectedWrite: { ...rejectedWrite, ...change } }), false);
      assert(candidate.diditReviewClaim?.outcomeUnknown);
    }
    assert.equal(await claims.release.handler({ db }, { ...release, rejectedWrite }), true);
    assert.equal(candidate.diditReviewClaim, undefined);
  }
  console.log('Didit retry provider status race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

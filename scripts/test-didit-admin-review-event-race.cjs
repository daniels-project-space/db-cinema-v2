const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const claims = load('convex/diditReviewClaims.ts');

(async () => {
  const start = Math.ceil((Date.now() + 86400000) / 86400000) * 86400000;
  const closure = { decisionId: 'closed-without-handover', decidedAt: Date.now() };
  const booking = put('bookings', { status: 'confirmed', verificationProvider: 'didit', idVerifyStatus: 'manual_review', diditSessionId: 'session-fixture', guestEmail: 'renter@example.invalid', lineItems: [{ start, end: start + 86400000, pickupTime: '12:00' }], pickupTime: '12:00', diditEventId: 'event-old', diditEventAt: 100 });
  const args = { bookingId: booking._id, sessionId: 'session-fixture', requestId: 'review-fixture-0123456789', decision: 'resubmit' };
  await claims.claim.handler({ db }, args);
  await db.patch(booking._id, { diditEventId: 'event-new', diditEventAt: 200 });
  const decision = { ...args, expectedAccountId: null, expectedEmail: booking.guestEmail, expectedEventId: 'event-old', expectedEventAt: 100, expectedManualDecisionAt: null, auditMarker: 'a'.repeat(32) };
  await assert.rejects(claims.markUnknown.handler({ db }, decision), /changed/i, 'A newer provider review must prevent sending a stale admin decision');
  assert.equal(booking.diditReviewClaim.outcomeUnknown, undefined);
  await db.patch(booking._id, { diditEventId: 'event-old', diditEventAt: 100, diditManualDecisionAt: 300 });
  await assert.rejects(claims.markUnknown.handler({ db }, decision), /changed/i, 'A newer manual decision must also prevent the stale write');
  await db.patch(booking._id, { diditManualDecisionAt: undefined });
  await claims.markUnknown.handler({ db }, decision);
  assert.equal(booking.diditReviewClaim.outcomeUnknown, true, 'The unchanged reviewed event permits the same operation');
  for (const reviewDecision of ['approve', 'resubmit', 'decline']) {
    const candidate = put('bookings', { status: 'confirmed', verificationProvider: 'didit', idVerifyStatus: 'manual_review', diditSessionId: `session-${reviewDecision}`, guestEmail: 'renter@example.invalid', lineItems: [{ start, end: start + 86400000, pickupTime: '12:00' }], pickupTime: '12:00', diditEventId: 'original', diditEventAt: 100 });
    const request = { bookingId: candidate._id, sessionId: candidate.diditSessionId, requestId: `review-${reviewDecision}-0123456789`, decision: reviewDecision };
    await claims.claim.handler({ db }, request);
    const marker = { ...request, expectedAccountId: null, expectedEmail: candidate.guestEmail, expectedEventId: 'original', expectedEventAt: 100, expectedManualDecisionAt: null, auditMarker: 'b'.repeat(32) };
    await db.patch(candidate._id, { guestEmail: 'other@example.invalid' });
    await assert.rejects(claims.markUnknown.handler({ db }, marker), /changed/i, `${reviewDecision} cannot be sent after the renter changes`);
    await db.patch(candidate._id, { guestEmail: marker.expectedEmail, cancellationDecision: { kind: 'full_refund' } });
    await assert.rejects(claims.markUnknown.handler({ db }, marker), /changed/i, `${reviewDecision} cannot be sent after cancellation starts`);
    await db.patch(candidate._id, { cancellationDecision: undefined, noHandoverClosureFence: closure });
    await assert.rejects(claims.markUnknown.handler({ db }, marker), /changed/i, `${reviewDecision} cannot be sent after no-handover closure starts`);
    await claims.release.handler({ db }, request);
    await assert.rejects(claims.claim.handler({ db }, request), /no longer waiting/i);
    assert.equal(candidate.diditReviewClaim, undefined);
  }
  for (const idVerifyStatus of ['rejected', 'requires_input']) {
    const candidate = put('bookings', {
      status: 'pending_verification', checkoutPaidAt: Date.now(), verificationProvider: 'didit',
      idVerifyStatus, diditSessionId: `session-${idVerifyStatus}`, guestEmail: 'renter@example.invalid',
      lineItems: [{ start, end: start + 86400000, pickupTime: '12:00' }], pickupTime: '12:00',
      diditEventId: 'original', diditEventAt: 100, noHandoverClosureFence: closure,
    });
    const request = {
      bookingId: candidate._id, sessionId: candidate.diditSessionId, requestId: `renter-${idVerifyStatus}-0123456789`,
      expectedAccountId: null, expectedEmail: candidate.guestEmail, expectedEventId: 'original', expectedEventAt: 100,
      expectedIdVerifyStatus: idVerifyStatus,
    };
    await assert.rejects(claims.claimRenterRetry.handler({ db }, request), /changed/i);
    assert.equal(candidate.diditRetryAttempts, undefined);
    await db.patch(candidate._id, { noHandoverClosureFence: undefined });
    await claims.claimRenterRetry.handler({ db }, request);
    await db.patch(candidate._id, { noHandoverClosureFence: closure });
    await assert.rejects(claims.markRenterRetryUnknown.handler({ db }, { ...request, auditMarker: 'c'.repeat(32) }), /changed/i);
    assert.equal(candidate.diditReviewClaim.outcomeUnknown, undefined, `${idVerifyStatus} has not acquired a provider-write marker`);
  }
  console.log('Didit admin review event race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

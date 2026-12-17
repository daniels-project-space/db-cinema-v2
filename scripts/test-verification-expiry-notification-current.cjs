const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { currentAdminNotification } = load('convex/adminNotifications.ts');

const ctx = { db };
const now = Date.now();
const expiredVerifiedAt = now - 91 * 86400000;

function expiryAlert(booking, sessionId) {
  return put('admin_notifications', {
    eventKey: `verification-expired-source:${booking._id}:${sessionId}`,
    kind: 'verification_failure',
    bookingId: booking._id,
    title: 'Verification renewal needs attention',
    body: 'An expired verification still protects linked rentals. Preserve its documents and help the renter arrange their next check.',
    createdAt: now,
    read: false,
  });
}

(async () => {
  const source = put('bookings', {
    status: 'pending_verification',
    verificationProvider: 'didit',
    diditSessionId: 'expired-source-session',
    idVerifyStatus: 'verified',
    idVerifiedAt: expiredVerifiedAt,
  });
  put('bookings', {
    status: 'active',
    verificationReusedFrom: source._id,
    verificationReusedSourceSessionId: 'expired-source-session',
  });
  const currentAlert = expiryAlert(source, 'expired-source-session');
  assert.equal((await currentAdminNotification(ctx, currentAlert))?._id, currentAlert._id,
    'an expired source alert remains visible while an active rental depends on that exact session');

  source.diditSessionId = 'renewed-source-session';
  source.idVerifiedAt = now;
  assert.equal(await currentAdminNotification(ctx, currentAlert), null,
    'the old expiry alert disappears after the source session is renewed');

  const noDependent = put('bookings', {
    status: 'pending_verification',
    verificationProvider: 'didit',
    diditSessionId: 'expired-without-dependent',
    idVerifyStatus: 'verified',
    idVerifiedAt: expiredVerifiedAt,
  });
  const staleDependencyAlert = expiryAlert(noDependent, 'expired-without-dependent');
  assert.equal(await currentAdminNotification(ctx, staleDependencyAlert), null,
    'the linked-rental alert disappears after all matching dependencies are removed');

  const unresolvedSource = put('bookings', {
    status: 'pending_verification',
    verificationProvider: 'didit',
    diditSessionId: 'expired-unresolved-link',
    idVerifyStatus: 'verified',
    idVerifiedAt: expiredVerifiedAt,
  });
  put('verification_archive_links', {
    sourceBookingId: unresolvedSource._id,
    bookingId: 'missing-linked-rental',
    sourceSessionId: 'expired-unresolved-link',
    createdAt: now,
  });
  const unresolvedAlert = expiryAlert(unresolvedSource, 'expired-unresolved-link');
  assert.equal((await currentAdminNotification(ctx, unresolvedAlert))?._id, unresolvedAlert._id,
    'an unresolved linked-rental record stays visible for investigation');

  const unrelatedSource = put('bookings', {
    status: 'pending_verification',
    verificationProvider: 'didit',
    diditSessionId: 'expired-other-session',
    idVerifyStatus: 'verified',
    idVerifiedAt: expiredVerifiedAt,
  });
  put('bookings', {
    status: 'active',
    verificationReusedFrom: unrelatedSource._id,
    verificationReusedSourceSessionId: 'older-session',
  });
  const unrelatedSessionAlert = expiryAlert(unrelatedSource, 'expired-other-session');
  assert.equal(await currentAdminNotification(ctx, unrelatedSessionAlert), null,
    'a dependency on a different source session does not keep an old-session alert current');

  console.log('PASS expired verification alert current-state filtering.');
})().catch(error => { console.error(error); process.exitCode = 1; });

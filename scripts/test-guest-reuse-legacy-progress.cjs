const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const bookings = harness.load('convex/bookings.ts');
const { verificationDetail } = harness.load('convex/lib/verificationReuse.ts');
const now = Date.now();
const start = Math.floor(now / 86400000) * 86400000 + 2 * 86400000;
const checks = { identity: 'approved', selfie: 'approved', address: 'approved' };
const account = harness.put('accounts', { email: 'guest-reuse@example.invalid', name: 'Alex Example', emailVerifiedAt: now - 1000 });
const source = harness.put('bookings', { accountId: account._id, accountAccessRequired: false, guestEmail: account.email, status: 'returned', verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: now - 1000, diditSessionId: 'source-session', agreementName: account.name, billingAddress: '1 Test Street', verificationChecks: checks });
account.rentalVerification = { sourceBookingId: source._id, name: verificationDetail(account.name), address: verificationDetail(source.billingAddress), verifiedAt: source.idVerifiedAt, expiresAt: source.idVerifiedAt + 90 * 86400000 };
const archive = harness.put('verification_archives', { accountId: account._id, bookingId: source._id, sessionId: source.diditSessionId, status: 'complete' });
require('./lib/verificationFiles.cjs').seedVerificationFiles(harness.put, archive);
const ctx = { db: harness.db, scheduler: { runAfter: async () => {} } };
const make = (name, overrides = {}) => harness.put('bookings', { accountId: account._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now - 500, guestEmail: account.email, status: 'pending_verification', checkoutPaidAt: now - 500, stripeCheckoutSessionId: 'cs_fixture', verificationProvider: 'didit', idVerificationSource: 'reused_didit', idVerifyStatus: 'processing', idVerifiedAt: source.idVerifiedAt, verificationReusedFrom: source._id, verificationChecks: checks, diditSessionId: name, agreementName: account.name, billingAddress: source.billingAddress, lineItems: [{ listingId: 'camera', qty: 1, start, end: start + 86400000, pickupTime: '12:00' }], ...overrides });
const refresh = booking => bookings.setDiditResult.handler(ctx, { bookingId: booking._id, sessionId: booking.diditSessionId, eventId: `refresh-${booking.diditSessionId}`, eventAt: now, status: 'processing', providerStatus: 'In Progress', poaPostcodes: [], checks });
(async () => {
  process.env.GUEST_VERIFICATION_REUSE_ENABLED = 'true';
  const eligible = make('eligible');
  await refresh(eligible);
  assert.equal(eligible.idVerifyStatus, 'verified', 'an attested guest can recover an intact prior approval after harmless legacy-session progress');
  assert.equal(eligible.idVerifiedAt, source.idVerifiedAt, 'recovery does not extend the approval clock');
  await harness.db.delete(eligible._id);
  const competing = make('competing', { diditCreationUnknown: true });
  const conflict = make('conflict');
  await refresh(conflict);
  assert.equal(conflict.idVerifyStatus, 'processing', 'an unresolved guest session blocks restoring another guest approval');
  await harness.db.delete(competing._id);
  await harness.db.delete(conflict._id);
  for (const [name, overrides] of [
    ['unknown-creation', { diditCreationUnknown: true }],
    ['live-claim', { diditSessionClaim: { claimId: 'pending-claim', leaseUntil: now + 60000 } }],
    ['unknown-review', { diditReviewClaim: { decision: 'renter-resubmit', outcomeUnknown: true } }],
    ['cancelled', { status: 'cancelled' }],
    ['returned', { status: 'returned' }],
    ['cancellation-in-progress', { cancellationDecision: { state: 'pending' } }],
    ['return-in-progress', { returnDecision: { state: 'pending' } }],
    ['late-window', { lineItems: [{ listingId: 'camera', qty: 1, start: start - 4 * 86400000, end: start - 3 * 86400000, pickupTime: '12:00' }] }],
  ]) {
    for (const accountAccessRequired of [true, false]) {
      const candidate = make(`${name}-${accountAccessRequired}`, { ...overrides, accountAccessRequired });
      await refresh(candidate);
      assert.equal(candidate.idVerifyStatus, 'processing', `${name} blocks recovery for guest and signed-in rentals`);
      await harness.db.delete(candidate._id);
    }
  }
  for (const accountAccessRequired of [true, false]) for (const idVerifyStatus of ['verified', 'processing']) for (const unknown of [true, false]) {
    const marked = make(`late-${accountAccessRequired}-${idVerifyStatus}-${unknown}`, { accountAccessRequired, idVerifyStatus, diditCreationUnknown: unknown, lineItems: [{ listingId: 'camera', qty: 1, start: start - 4 * 86400000, end: start - 3 * 86400000, pickupTime: '12:00' }], verificationLateBlockedAt: now - 1000, verificationLateBlockedEventAt: now - 1000, verificationLateBlockedEventId: 'late', verificationLateBlockedProviderStatus: 'Approved' });
    await refresh(marked);
    assert.equal(marked.verificationLateBlockedProviderStatus, 'Approved', 'progress cannot erase the late-approval gate during an uncertain provider attempt');
    assert.equal(marked.verificationLateBlockedEventAt, now - 1000, 'progress retains the late-event audit watermark');
    assert.equal(harness.load('shared/renterRentalActionGate.ts').renterRentalActionReady(marked), false, 'late approval continues to block handover');
    await harness.db.delete(marked._id);
  }
  const activeClaim = make('active-claim');
  account.activeDiditVerification = { bookingId: 'another-booking', claimId: 'in-flight', leaseUntil: now + 60000 };
  await refresh(activeClaim);
  assert.equal(activeClaim.idVerifyStatus, 'processing', 'an unresolved account-level verification blocks restoring an older guest approval');
  delete account.activeDiditVerification;
  await harness.db.delete(activeClaim._id);
  source.verificationReuseBlockedSessionId = source.diditSessionId;
  const revoked = make('revoked');
  await refresh(revoked);
  assert.equal(revoked.idVerifyStatus, 'processing', 'a revoked source cannot restore approval');
  delete source.verificationReuseBlockedSessionId;
  await harness.db.delete(revoked._id);
  account.blockedAt = now;
  const blocked = make('blocked');
  await refresh(blocked);
  assert.equal(blocked.idVerifyStatus, 'processing', 'a restricted account cannot restore approval');
  delete account.blockedAt;
  await harness.db.delete(blocked._id);
  const changedEmail = make('changed-email', { guestEmail: 'other@example.invalid' });
  await refresh(changedEmail);
  assert.equal(changedEmail.idVerifyStatus, 'processing', 'a different booking email cannot restore approval');
  await harness.db.delete(changedEmail._id);
  for (const [name, overrides] of [['unattested', { accountAccessEmailVerifiedAt: undefined }], ['unpaid', { checkoutPaidAt: undefined }], ['fresh', { verificationFreshRequired: true }]]) {
    const candidate = make(name, overrides);
    await refresh(candidate);
    assert.equal(candidate.idVerifyStatus, 'processing', `${name} cannot revive an older verification`);
    await harness.db.delete(candidate._id);
  }
  archive.status = 'attention';
  const unreadable = make('unreadable');
  await refresh(unreadable);
  assert.equal(unreadable.idVerifyStatus, 'processing', 'an unreadable source archive cannot restore approval');
  archive.status = 'complete';
  await harness.db.delete(unreadable._id);
  const wrongName = make('wrong-name', { agreementName: 'Another Person' });
  await refresh(wrongName);
  assert.equal(wrongName.idVerifyStatus, 'processing', 'a different signed name cannot reuse the approval');
  await harness.db.delete(wrongName._id);
  const expiredAtPickup = make('expired-at-pickup', { lineItems: [{ listingId: 'camera', qty: 1, start: source.idVerifiedAt + 91 * 86400000, end: source.idVerifiedAt + 92 * 86400000, pickupTime: '12:00' }] });
  await refresh(expiredAtPickup);
  assert.equal(expiredAtPickup.idVerifyStatus, 'processing', 'approval must cover pickup');
  await harness.db.delete(expiredAtPickup._id);
  const concern = make('concern');
  await bookings.setDiditResult.handler(ctx, { bookingId: concern._id, sessionId: concern.diditSessionId, eventId: 'concern', eventAt: now, status: 'processing', providerStatus: 'In Progress', poaPostcodes: [], checks: { ...checks, address: 'review' } });
  assert.equal(concern.idVerifyStatus, 'processing', 'a real provider concern is never hidden by reuse');
  await harness.db.delete(concern._id);
  process.env.GUEST_VERIFICATION_REUSE_ENABLED = 'false';
  const disabled = make('disabled');
  await refresh(disabled);
  assert.equal(disabled.idVerifyStatus, 'processing', 'an explicit false rollout setting pauses guest approval reuse');
  console.log('PASS guest legacy progress recovery: attestation, paid, fresh-check, provider concern and opt-out gate');
})().catch(error => { console.error(error); process.exitCode = 1; });

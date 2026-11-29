const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const validity = harness.load('shared/verificationPickupValidity.ts');
harness.setMock('../shared/verificationSourceRollout', { SOURCE_LEVEL_FENCE_READY: true });
harness.setMock('../../shared/verificationSourceRollout', { SOURCE_LEVEL_FENCE_READY: true });
harness.setMock('../shared/verificationPickupValidity', {
  ...validity,
  PROPOSED_DATE_REVERIFICATION_READY: true,
  verificationProposalStillValid: (booking, now) => !!booking.verificationRenewalProposal && booking.verificationRenewalProposal.snapshot === validity.verificationProposalSnapshot(booking) && validity.proposedVerificationRenewalAllowed(booking, booking.verificationRenewalProposal.start, now),
});
const shadow = harness.load('convex/diditShadow.ts');
const now = Date.now(), day = 86400000, today = Math.floor(now / day) * day;
const account = harness.put('accounts', { email: 'source-fence@example.invalid' });
const source = harness.put('bookings', { accountId: account._id, verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: now - 30 * day, diditSessionId: 'source-session', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } });
const booking = harness.put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed', paidConfirmedAt: now - 1000, checkoutPaidAt: now - 1000, accountAccessRequired: true, accountAccessEmailVerifiedAt: now - 1000, verificationProvider: 'didit', idVerificationSource: 'reused_didit', verificationReusedFrom: source._id, idVerifyStatus: 'verified', idVerifiedAt: source.idVerifiedAt, verificationChecks: source.verificationChecks, lineItems: [{ listingId: 'lens', start: today + 30 * day, end: today + 31 * day, pickupTime: '10:00', qty: 1 }] });
booking.verificationRenewalProposal = { start: today + 70 * day, snapshot: validity.verificationProposalSnapshot(booking), createdAt: now };
const scheduled = [], ctx = { db: harness.db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
const args = { bookingId: booking._id, accountId: account._id, attemptId: '12345678-1234-4123-8123-123456789abc' };
(async () => {
  account.activeDiditLaterHandover='reserved-later-handover';
  assert.equal((await shadow.claimCreation.handler(ctx,args)).kind,'busy','a later-handover session fences shadow creation');
  assert.equal(account.activeDiditShadow,undefined);assert.equal(scheduled.length,0,'a conflicting shadow claim does not dispatch provider work');
  delete account.activeDiditLaterHandover;
  source.diditProviderPendingRevision = 1;
  assert.equal((await shadow.claimCreation.handler(ctx, args)).kind, 'unavailable', 'pending source blocks a renewal claim');
  assert.equal(account.activeDiditShadow, undefined);
  assert.equal(scheduled.length, 0);
  source.diditProviderPendingRevision = undefined;
  source.idVerifyStatus = 'rejected';
  assert.equal((await shadow.claimCreation.handler(ctx, args)).kind, 'unavailable', 'a rejected source cannot seed a renewal claim');
  source.idVerifyStatus = 'verified';
  const claim = await shadow.claimCreation.handler(ctx, args);
  assert.equal(claim.kind, 'owner', 'a valid source permits the same claim');
  source.diditProviderPendingRevision = 2;
  assert.equal((await shadow.claimCreation.handler(ctx, args)).kind, 'unavailable', 'even a replay cannot proceed while the source is suspended');
  assert.equal(await shadow.markCreationDispatched.handler(ctx, { shadowId: claim.shadowId, attemptId: args.attemptId }), false, 'source changes between claim and provider dispatch are fenced');
  source.diditProviderPendingRevision = undefined;
  assert.equal(await shadow.markCreationDispatched.handler(ctx, { shadowId: claim.shadowId, attemptId: args.attemptId }), true);
  source.diditProviderPendingRevision = 3;
  assert.equal(await shadow.bindCreatedSession.handler(ctx, { shadowId: claim.shadowId, attemptId: args.attemptId, sessionId: 'new-shadow-session' }), false, 'a provider session created during suspension is not offered to the renter');
  assert.equal((await harness.db.get(claim.shadowId)).state, 'stale', 'the provider session remains recorded for recovery');
  console.log('PASS renewal creation honours the source verification fence. Synthetic data only.');
})().catch(error => { console.error(error); process.exitCode = 1; });

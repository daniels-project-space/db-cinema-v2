const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');
const { seedVerificationFiles } = require('./lib/verificationFiles.cjs');

setMock('./verificationRetentionReview', {
  retentionReviewSnapshot: async () => null,
  retentionRentalClosedAt: async () => null,
  retentionCaseClosedAt: async () => null,
  retentionReviewStatus: async () => null,
});

const archiveApi = load('convex/verificationArchive.ts');
const { verificationReadSnapshot } = load('convex/lib/verificationReadProof.ts');
const now = Date.now();
const account = put('accounts', {
  email: 'archive-wakeup@example.invalid',
  normalizedEmail: 'archive-wakeup@example.invalid',
  name: 'Archive Wakeup Renter',
  emailVerifiedAt: now,
});
const booking = put('bookings', {
  accountId: account._id,
  guestEmail: account.email,
  agreementName: account.name,
  billingAddress: '1 Example Street, London SW1A 1AA',
  status: 'pending_verification',
  checkoutPaidAt: now - 60_000,
  checkoutPaymentStatus: 'paid',
  checkoutPaymentCurrency: 'GBP',
  checkoutPaymentAmountPence: 10_000,
  stripePaymentIntentId: 'pi_archive_wakeup',
  verificationProvider: 'didit',
  idVerificationSource: 'didit',
  idVerifyStatus: 'verified',
  idVerifiedAt: now - 30_000,
  diditDecisionAt: now - 30_000,
  diditSessionId: 'archive-wakeup-session',
  verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  verificationExpiresAt: now + 89 * 86_400_000,
});
const savedArchive = put('verification_archives', {
  source: 'didit',
  bookingId: booking._id,
  accountId: account._id,
  email: account.email,
  sessionId: booking.diditSessionId,
  status: 'complete',
  attempts: 1,
  generation: 1,
  readProofVersion: 2,
  readProofGeneration: 1,
  readProofActiveGeneration: 1,
  readProofDueAt: now + 60_000,
  supplementalStatus: 'complete',
});
seedVerificationFiles(put, savedArchive);
savedArchive.readVerifiedAt = undefined;

const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => scheduled.push({ delay, ref, args }) } };

(async () => {
  const candidate = await archiveApi.reuseReadCandidate.handler(ctx, { bookingId: booking._id });
  assert(candidate, 'the completed archive has the required identity and address files');
  const snapshot = verificationReadSnapshot(candidate.documents);
  assert.equal(await archiveApi.recordReadProof.handler(ctx, {
    archiveId: savedArchive._id,
    generation: savedArchive.generation,
    proofGeneration: savedArchive.readProofGeneration,
    snapshot,
  }), true);
  const wake = scheduled.find(task => task.ref === 'checkout.confirmAfterVerification');
  assert.deepEqual(wake, {
    delay: 0,
    ref: 'checkout.confirmAfterVerification',
    args: { bookingId: booking._id },
  }, 'a paid rental already approved by Didit is retried once its private document archive passes its read proof');
  assert.equal(booking.status, 'pending_verification', 'the wake-up queues the ordinary guarded confirmation; it does not mark the booking confirmed itself');
  const dependentFields = {
    ...booking, idVerificationSource: 'reused_didit', diditSessionId: undefined, verificationReusedFrom: booking._id,
    verificationReusedSourceSessionId: booking.diditSessionId,
  };
  const matchingDependent = put('bookings', { ...dependentFields, _id: 'archive-matching-dependent' });
  const oldDependent = put('bookings', { ...dependentFields, _id: 'archive-older-dependent', verificationReusedSourceSessionId: 'earlier-session' });
  const closingDependent = put('bookings', { ...dependentFields, _id: 'archive-closing-dependent', noHandoverClosureFence: { decisionId: 'closure' } });
  const legacyDependent = put('bookings', { ...dependentFields, _id: 'archive-legacy-dependent', verificationReusedSourceSessionId: undefined });
  const fanout = scheduled.find(task => task.ref === 'verificationArchive.syncReusedRentals');
  await archiveApi.syncReusedRentals.handler(ctx, fanout.args);
  assert.deepEqual(scheduled.filter(task=>task.ref==='checkout.confirmAfterVerification').map(task=>task.args.bookingId).sort(),
    [booking._id, matchingDependent._id, legacyDependent._id].sort(), 'only an open rental with the exact current approval may wake confirmation');
  assert(oldDependent.rmv2ArchiveSyncMarker && closingDependent.rmv2ArchiveSyncMarker,
    'unsupported or closed confirmation still receives an archive readiness sync');
  const oldArchive = put('verification_archives', {
    ...savedArchive, _id: 'archive-older-session', sessionId: 'earlier-session',
  });
  const count = scheduled.filter(task=>task.ref==='checkout.confirmAfterVerification').length;
  await archiveApi.syncReusedRentals.handler(ctx, { archiveId: oldArchive._id, revision: oldArchive.rmv2ReadinessRevision, cursor: null });
  assert.equal(scheduled.filter(task=>task.ref==='checkout.confirmAfterVerification').length, count,
    'an archive for a superseded provider session cannot wake confirmation');
  await db.patch(booking._id, { noHandoverClosureFence: { decisionId: 'source-closure' } });
  await db.patch(savedArchive._id, {
    readVerifiedAt: undefined, readProofGeneration: 2, readProofActiveGeneration: 2, readProofDueAt: Date.now() + 60000,
  });
  assert.equal(await archiveApi.recordReadProof.handler(ctx, { archiveId: savedArchive._id, generation: savedArchive.generation, proofGeneration: 2, snapshot }),true);
  assert.equal(scheduled.filter(task=>task.ref==='checkout.confirmAfterVerification').length, count,
    'retaining the source proof during closure does not wake its own confirmation');
  console.log('PASS paid Didit confirmation wakes after the required verification archive becomes readable');
})().catch(error => { console.error(error); process.exitCode = 1; });

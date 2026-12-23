const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
h.setMock('../shared/verificationSourceRollout', { SOURCE_LEVEL_FENCE_READY: true });
h.setMock('../../shared/verificationSourceRollout', { SOURCE_LEVEL_FENCE_READY: true });
process.env.ADMIN_TOKEN = 'reuse-revocation-fixture';
const bookings = h.load('convex/bookings.ts');
const worker = h.load('convex/verificationReuseRevocation.ts');
const { verificationSourceReady } = h.load('convex/lib/verificationSourceFence.ts');
const { verificationRecordMatchesSource } = h.load('convex/lib/verificationReuse.ts');
const { renterRentalActionReadyWithSource } = h.load('convex/lib/renterRentalActionGate.ts');
const { currentAdminNotification } = h.load('convex/adminNotifications.ts');
const jobs = [], ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
const now = Date.now(), account = h.put('accounts', { email: 'renter@example.invalid', normalizedEmail: 'renter@example.invalid', emailVerifiedAt: now - 1000 });
h.put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
const source = h.put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed',
  verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: now - 1000,
  diditSessionId: 'approved-session', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } });
const record = { sourceBookingId: source._id, sourceSessionId: source.diditSessionId, verifiedAt: source.idVerifiedAt };
account.rentalVerification = record;
const day = Math.floor(now / 86400000) * 86400000 + 2 * 86400000;
const rentals = Array.from({ length: 61 }, () => h.put('bookings', { accountId: account._id, guestEmail: account.email,
  status: 'confirmed', paidConfirmedAt: now - 100, verificationProvider: 'didit', idVerificationSource: 'reused_didit', idVerifyStatus: 'verified',
  idVerifiedAt: source.idVerifiedAt, verificationReusedFrom: source._id, verificationReusedSourceSessionId: source.diditSessionId,
  verificationChecks: source.verificationChecks, lineItems: [{ listingId: 'listing-fixture', title: 'Camera', qty: 1,
    start: day, end: day + 86400000, pickupTime: '10:00', returnTime: '17:00' }] }));

(async () => {
  assert.equal(await verificationSourceReady(ctx, rentals[0]), true);
  assert.equal(await renterRentalActionReadyWithSource(ctx, rentals[0]), true, 'the source permits a previously approved handover');
  await bookings.adminSuspendVerificationReuse.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: source._id, reason: 'Provider decision needs review' });
  const first = { sourceId: source._id, generation: source.verificationReuseRevocation.generation, cursor: null };
  assert.equal(rentals.filter(row => row.idVerifyStatus === 'verified').length, 61, 'admission does not fan out in the source transaction');
  assert.equal(await verificationSourceReady(ctx, rentals[0]), false, 'source is fenced before a page runs');
  assert.equal(await renterRentalActionReadyWithSource(ctx, rentals[0]), false, 'handover is denied in the source transaction');
  assert.equal(account.rentalVerification, undefined, 'account reuse grant is removed atomically');
  await bookings.adminSuspendVerificationReuse.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: source._id, reason: 'Provider decision needs review' });
  assert.equal(source.verificationReuseRevocation.generation, first.generation, 'replay does not restart a pending page');
  // A later approval must not reopen old rentals or admit new reuse while the
  // revocation pages are still outstanding.
  source.verificationReuseBlockedSessionId = undefined;
  source.idVerifyStatus = 'verified';
  account.rentalVerification = record;
  assert.equal(await verificationSourceReady(ctx, rentals[0]), false, 'reapproval cannot reopen an unswept dependent');
  assert.equal(await renterRentalActionReadyWithSource(ctx, rentals[0]), false, 'reapproval cannot reopen handover');
  assert.equal(verificationRecordMatchesSource(record, source), false, 'reapproval cannot grant new reuse during the sweep');
  assert.equal(await worker.processPage.handler(ctx, first), true);
  assert.equal(rentals.filter(row => row.idVerifyStatus === 'requires_input').length, 25);
  assert.equal(await renterRentalActionReadyWithSource(ctx, rentals[50]), false, 'unswept later pages remain fenced');
  assert.equal(await worker.processPage.handler(ctx, first), false, 'committed pages cannot replay');
  const reassigned = rentals[30]; reassigned.verificationReusedFrom = 'bookings-other';
  let pages = 1;
  while (source.verificationReuseRevocation) {
    const cursor = source.verificationReuseRevocation.cursor;
    assert.equal(await worker.processPage.handler(ctx, { ...first, cursor }), true);
    assert(++pages <= 4, 'bounded pages complete');
  }
  assert.equal(rentals.filter(row => row.idVerifyStatus === 'requires_input').length, 60);
  assert.equal(reassigned.idVerifyStatus, 'verified', 'a reassigned rental is not modified');
  assert.equal(verificationRecordMatchesSource(record, source), true, 'a later valid approval can be used after reconciliation');
  assert(jobs.some(job => job[1] === 'verificationArchive.resumeReuses' && job[2].sourceBookingId === source._id), 'reapproval retries eligible linked rentals through the guarded reuse flow');
  const jobsBeforeResume = jobs.length;
  await h.load('convex/verificationArchive.ts').resumeReuses.handler(ctx, { accountId: account._id, sourceBookingId: source._id, cursor: null });
  assert(jobs.slice(jobsBeforeResume).some(job => job[1] === 'didit.reuseVerification'), 'the existing resume worker actually rechecks eligible rentals');
  assert.equal(await worker.processPage.handler(ctx, first), false, 'finished jobs cannot replay');
  assert(jobs.some(job => job[1] === 'verificationReuseRevocation.processPage'));

  const overdue = h.put('bookings', { ...rentals[60], _id: undefined, verificationReusedFrom: source._id, idVerifyStatus: 'verified' });
  assert.equal(await worker.queueReuseRevocation(ctx, source), true);
  const pending = source.verificationReuseRevocation, realNow = Date.now;
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const current = source.verificationReuseRevocation;
      Date.now = () => current.dueAt;
      assert.equal(await worker.recoverPage.handler(ctx, { sourceId: source._id, generation: current.generation, cursor: current.cursor, dueAt: current.dueAt }), true);
    }
  } finally { Date.now = realNow; }
  assert.equal(source.verificationReuseRevocation.dueAt, undefined, 'failed retries keep the fence in place');
  assert.equal(await verificationSourceReady(ctx, overdue), false);
  const alert = (h.tables.get('admin_notifications') ?? []).find(row => row.eventKey === `didit-reuse-revocation:${source._id}:${pending.generation}`);
  assert(await currentAdminNotification(ctx, alert), 'exhaustion alerts the team');
  assert.equal(await worker.queueReuseRevocation(ctx, source), true, 'a later revocation can restart an exhausted page');
  assert(source.verificationReuseRevocation.generation > pending.generation);
  assert.equal(await currentAdminNotification(ctx, alert), null, 'the obsolete alert is hidden after retry');
  const retry = source.verificationReuseRevocation;
  assert.equal(await worker.processPage.handler(ctx, { sourceId: source._id, generation: retry.generation, cursor: retry.cursor }), true);
  assert.equal(overdue.idVerifyStatus, 'requires_input');
  assert.equal(source.verificationReuseRevocation, undefined);
  const providerAccount = h.put('accounts', { email: 'provider@example.invalid', normalizedEmail: 'provider@example.invalid', emailVerifiedAt: now - 1000 });
  const providerSource = h.put('bookings', { accountId: providerAccount._id, accountAccessRequired: false, guestEmail: providerAccount.email,
    status: 'returned', verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: now - 1000,
    diditSessionId: 'provider-source-session', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } });
  providerAccount.rentalVerification = { sourceBookingId: providerSource._id, sourceSessionId: providerSource.diditSessionId, verifiedAt: providerSource.idVerifiedAt };
  const providerRental = h.put('bookings', { accountId: providerAccount._id, guestEmail: providerAccount.email, status: 'confirmed',
    verificationProvider: 'didit', idVerificationSource: 'reused_didit', idVerifyStatus: 'verified', idVerifiedAt: providerSource.idVerifiedAt,
    verificationReusedFrom: providerSource._id, verificationReusedSourceSessionId: providerSource.diditSessionId, verificationChecks: providerSource.verificationChecks });
  const decline = { bookingId: providerSource._id, sessionId: providerSource.diditSessionId, eventId: 'declined-provider-event', eventAt: now,
    status: 'rejected', providerStatus: 'Declined', checks: { identity: 'rejected', selfie: 'approved', address: 'approved' }, poaPostcodes: [] };
  assert.equal(await bookings.setDiditResult.handler(ctx, decline), true, 'the real provider mutation admits the decline');
  assert(providerSource.verificationReuseRevocation, 'the provider mutation atomically starts the source fence');
  assert.equal(await verificationSourceReady(ctx, providerRental), false);
  const providerGeneration = providerSource.verificationReuseRevocation.generation;
  await bookings.setDiditResult.handler(ctx, decline);
  assert.equal(providerSource.verificationReuseRevocation.generation, providerGeneration, 'replayed provider event does not replace the job');
  assert.equal(await bookings.setDiditResult.handler(ctx, { ...decline, eventId: 'approved-provider-event', eventAt: now + 1,
    status: 'verified', providerStatus: 'Approved', decisionAt: now - 1000,
    checks: { identity: 'approved', selfie: 'approved', address: 'approved' } }), true, 'the real provider mutation can record a later approval');
  assert.equal(providerSource.idVerifyStatus, 'verified');
  assert.equal(await verificationSourceReady(ctx, providerRental), false, 'a real provider reapproval cannot overtake pending revocation');
  assert.equal(await worker.processPage.handler(ctx, { sourceId: providerSource._id, generation: providerGeneration, cursor: null }), true);
  assert.equal(providerRental.idVerifyStatus, 'requires_input');
  console.log('PASS bounded ordinary reuse revocation: atomic fence, reapproval, replay, 25-row pages, reassignment, retries and recovery.');
})().catch(error => { console.error(error); process.exitCode = 1; });

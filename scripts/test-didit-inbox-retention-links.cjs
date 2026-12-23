const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const { purgeArchiveLinks } = h.load('convex/verificationArchive.ts');
const ctx = { db: h.db, scheduler: { runAfter: async () => { throw Error('unexpected continuation'); } } };

(async () => {
  const booking = h.put('bookings', {});
  const archive = h.put('verification_archives', { bookingId: booking._id, source: 'didit', sessionId: 'session-held', status: 'deleted' });
  const link = h.put('verification_archive_links', { sourceBookingId: booking._id });
  h.put('didit_webhook_inbox', { sessionId: 'session-held', eventAt: 1, status: 'failed' });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: booking._id });
  assert(await h.db.get(link._id), 'unresolved replay evidence retains its rental history');

  const unknownBooking = h.put('bookings', {});
  h.put('verification_archives', { bookingId: unknownBooking._id, source: 'didit', status: 'deleted' });
  const unknownLink = h.put('verification_archive_links', { sourceBookingId: unknownBooking._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: unknownBooking._id });
  assert(await h.db.get(unknownLink._id), 'missing session binding cannot prove history is safe to remove');

  archive.sessionId = 'session-without-events';
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: booking._id });
  assert.equal(await h.db.get(link._id), null, 'ordinary expired history remains eligible for cleanup');

  for (const status of ['pending', 'done']) {
    const source = h.put('bookings', {});
    h.put('verification_archives', { bookingId: source._id, source: 'didit', sessionId: `later-${status}`, status: 'deleted' });
    const reused = h.put('verification_archive_links', { sourceBookingId: source._id, bookingId: `reused-${status}` });
    h.put('didit_webhook_inbox', { sessionId: `earlier-${status}`, eventAt: 1, vendorData: `dbc-booking-${source._id}`, status });
    await purgeArchiveLinks.handler(ctx, { sourceBookingId: source._id });
    assert(await h.db.get(reused._id), `${status} inbox event from an earlier unarchived session retains the shared booking history`);
  }

  const proposalBooking = h.put('bookings', {});
  h.put('verification_archives', { bookingId: proposalBooking._id, source: 'didit', sessionId: 'original', status: 'deleted' });
  const shadow = h.put('didit_shadow_verifications', { bookingId: proposalBooking._id, sessionId: 'proposal' });
  const proposalLink = h.put('verification_archive_links', { sourceBookingId: proposalBooking._id });
  h.put('didit_webhook_inbox', { sessionId: 'proposal', eventAt: 1, vendorData: `dbc-proposal-${shadow._id}`, status: 'done' });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: proposalBooking._id });
  assert(await h.db.get(proposalLink._id), 'a proposal event without its own archive retains the source booking history');

  const removedShadowBooking = h.put('bookings', {});
  h.put('verification_archives', { bookingId: removedShadowBooking._id, source: 'didit', sessionId: 'original-removed-shadow', status: 'deleted' });
  const removedShadowLink = h.put('verification_archive_links', { sourceBookingId: removedShadowBooking._id });
  h.put('didit_webhook_inbox', { sessionId: 'removed-shadow', eventAt: 1, vendorData: 'dbc-proposal-removed', sourceBookingId: removedShadowBooking._id, status: 'pending' });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: removedShadowBooking._id });
  assert(await h.db.get(removedShadowLink._id), 'the durable booking binding retains history even after a proposal record disappears');

  const noArchive = h.put('bookings', {});
  const noArchiveLink = h.put('verification_archive_links', { sourceBookingId: noArchive._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: noArchive._id });
  assert(await h.db.get(noArchiveLink._id), 'missing archive evidence fails closed');
  const liveArchive = h.put('bookings', {});
  h.put('verification_archives', { bookingId: liveArchive._id, source: 'didit', sessionId: 'active', status: 'ready' });
  const liveLink = h.put('verification_archive_links', { sourceBookingId: liveArchive._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: liveArchive._id });
  assert(await h.db.get(liveLink._id), 'a non-deleted archive retains links');

  const unrelated = h.put('bookings', {});
  h.put('verification_archives', { bookingId: unrelated._id, source: 'didit', sessionId: 'unrelated', status: 'deleted' });
  const unrelatedLink = h.put('verification_archive_links', { sourceBookingId: unrelated._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: unrelated._id });
  assert.equal(await h.db.get(unrelatedLink._id), null, 'other bookings’ inbox events do not retain unrelated history');

  const manyShadows = h.put('bookings', {});
  h.put('verification_archives', { bookingId: manyShadows._id, source: 'didit', sessionId: 'many-shadows', status: 'deleted' });
  const boundedLink = h.put('verification_archive_links', { sourceBookingId: manyShadows._id });
  for (let i = 0; i < 31; i++) h.put('didit_shadow_verifications', { bookingId: manyShadows._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: manyShadows._id });
  assert(await h.db.get(boundedLink._id), 'a history larger than the bounded scan fails closed');
  console.log('PASS Didit replay history retention safeguard');
})().catch(error => { console.error(error); process.exitCode = 1; });

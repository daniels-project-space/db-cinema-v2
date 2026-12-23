const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const { purgeArchiveLinks } = h.load('convex/verificationArchive.ts');
const scheduled = [];
const ctx = { db: h.db, scheduler: { runAfter: async (...args) => { scheduled.push(args); } } };

function source(session) {
  const booking = h.put('bookings', {});
  h.put('verification_archives', { bookingId: booking._id, source: 'didit', sessionId: session, status: 'deleted' });
  const link = h.put('verification_archive_links', { sourceBookingId: booking._id });
  return { booking, link };
}
function legacy(booking, suffix) {
  const sessionId = `proposal-${suffix}`;
  const shadow = h.put('didit_shadow_verifications', { bookingId: booking._id, sessionId });
  return h.put('didit_webhook_inbox', { sessionId, vendorData: `dbc-proposal-${shadow._id}`, status: 'done', eventAt: 1 });
}

(async () => {
  const a = source('a');
  const orphan = h.put('didit_webhook_inbox', { sessionId: 'missing', vendorData: 'dbc-proposal-didit_shadow_verifications-missing', status: 'pending', eventAt: 1 });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: a.booking._id });
  assert(await h.db.get(a.link._id), 'unknown ownership must retain even an otherwise unrelated booking');
  assert.equal(scheduled.length, 0, 'an orphan must not create an endless retry loop');
  assert(await h.db.get(orphan._id), 'guard never deletes the inbox event');
  await h.db.delete(orphan._id);

  const owner = h.put('bookings', {});
  const event = legacy(owner, 'owned');
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: a.booking._id });
  assert.equal((await h.db.get(event._id)).sourceBookingId, owner._id, 'verified legacy associations are backfilled');
  assert.equal(await h.db.get(a.link._id), null, 'a resolved event does not retain an unrelated booking');
  const ownerArchive = h.put('verification_archives', { bookingId: owner._id, source: 'didit', sessionId: 'owner-original', status: 'deleted' });
  const ownerLink = h.put('verification_archive_links', { sourceBookingId: owner._id });
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: owner._id });
  assert(await h.db.get(ownerLink._id), 'backfilled proposal event retains its own history');
  assert(await h.db.get(ownerArchive._id));

  const mismatchOwner = h.put('bookings', {});
  const mismatch = legacy(mismatchOwner, 'mismatch');
  await h.db.patch(mismatch._id, { sessionId: 'wrong-session' });
  const b = source('b');
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: b.booking._id });
  assert(await h.db.get(b.link._id), 'a mismatched session must not be attributed');
  assert.equal((await h.db.get(mismatch._id)).sourceBookingId, undefined);
  await h.db.delete(mismatch._id);

  const c = source('c');
  const events = [];
  for (let i = 0; i < 31; i++) events.push(legacy(h.put('bookings', {}), `batch-${i}`));
  const previous = scheduled.length;
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: c.booking._id });
  assert(await h.db.get(c.link._id), 'a full batch does not delete history before the global scan completes');
  assert.equal(scheduled.length, previous + 1, 'a full resolved batch schedules a bounded continuation');
  assert.equal(events.filter(row => row.sourceBookingId !== undefined).length, 30, 'only a bounded batch is backfilled');
  await purgeArchiveLinks.handler(ctx, { sourceBookingId: c.booking._id });
  assert.equal(await h.db.get(c.link._id), null, 'cleanup resumes after unrelated legacy rows are attributed');
  assert(events.every(row => row.sourceBookingId !== undefined));
  console.log('PASS legacy Didit proposal orphan guard and bounded attribution');
})().catch(error => { console.error(error); process.exitCode = 1; });

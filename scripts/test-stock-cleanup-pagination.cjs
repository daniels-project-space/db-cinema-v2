const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { releaseExpiredHolds, pendingCheckoutSessions } = load('convex/bookings.ts');
const now = Date.now();
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (_delay, ref, args) => scheduled.push({ ref, args }) } };

(async () => {
  const unresolved = Array.from({ length: 60 }, () => {
    const booking = put('bookings', { status: 'pending_payment' });
    return put('reservations', { bookingId: booking._id, status: 'hold', holdExpiresAt: now - 1000 });
  });
  const paid = put('bookings', { status: 'pending_verification', verificationProvider: 'didit', checkoutPaidAt: now - 5000 });
  const paidHold = put('reservations', { bookingId: paid._id, status: 'hold', holdExpiresAt: now - 1000 });
  const permanent = put('reservations', { bookingId: paid._id, status: 'hold' });
  const terminal = Array.from({ length: 20 }, () => {
    const swap = put('rental_item_swaps', { bookingId: paid._id, status: 'expired' });
    return put('reservations', { bookingId: paid._id, status: 'hold', externalRef: `swap:${swap._id}`, holdExpiresAt: now - 1000 });
  });
  const cancelled = put('bookings', { status: 'cancelled' });
  const boundaryHold = put('reservations', { bookingId: cancelled._id, source: 'site', status: 'hold', holdExpiresAt: now });
  const nextHold = put('reservations', { bookingId: cancelled._id, source: 'site', status: 'hold', holdExpiresAt: now + 1 });
  await Promise.all([releaseExpiredHolds.handler(ctx, { cutoff: now }), releaseExpiredHolds.handler(ctx, { cutoff: now })]);
  while (scheduled.length) {
    const task = scheduled.shift();
    assert.equal(task.ref, 'bookings.releaseExpiredHolds');
    await releaseExpiredHolds.handler(ctx, task.args);
  }
  for (const row of unresolved) assert(await db.get(row._id), 'unresolved provider holds must remain');
  assert(await db.get(paidHold._id), 'paid pending verification holds must remain');
  assert(await db.get(permanent._id), 'rows without expiry must remain');
  for (const row of terminal) assert.equal(await db.get(row._id), null, 'later terminal amendment holds cannot starve');
  assert.equal(await db.get(boundaryHold._id), null, 'a hold is expired at the sweep cutoff');
  assert(await db.get(nextHold._id), 'pagination keeps the original cutoff and preserves later expiries');
  await releaseExpiredHolds.handler(ctx, { cutoff: now + 1 });
  while (scheduled.length) await releaseExpiredHolds.handler(ctx, scheduled.shift().args);
  assert.equal(await db.get(nextHold._id), null);

  const first = await pendingCheckoutSessions.handler(ctx, {});
  assert.equal(first.page.length, 50);
  assert.equal(first.isDone, false);
  const next = await pendingCheckoutSessions.handler(ctx, { cursor: first.continueCursor });
  assert.equal(next.page.length, 10);
  assert.equal(next.isDone, true);
  assert.equal(new Set([...first.page, ...next.page].map(row => row.bookingId)).size, 60);
  console.log('Stock cleanup pagination: unresolved and paid holds survive concurrent sweeps; later terminal rows and pending checkout pages progress.');
})().catch(error => { console.error(error); process.exitCode = 1; });

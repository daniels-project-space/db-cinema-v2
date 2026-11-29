const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const archive = load('convex/verificationArchive.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
const now = Date.now();

(async () => {
  for (let index = 0; index < 10; index++) {
    const booking = put('bookings', { status:'returned', returnedAt:now-91*86400000, diditSessionId:`expired-${index}` });
    put('verification_archives', { bookingId:booking._id, sessionId:booking.diditSessionId, status:'pending', attempts:1, dueAt:now-1000, createdAt:now-1000 });
  }
  const liveBooking = put('bookings', { status:'active', diditSessionId:'live-session' });
  const live = put('verification_archives', { bookingId:liveBooking._id, sessionId:liveBooking.diditSessionId, status:'pending', attempts:0, dueAt:now-1000, createdAt:now-1000 });
  const firstPage = await archive.due.handler(ctx, {});
  assert.equal(firstPage.length, 10);
  assert(!firstPage.some(row => row._id === live._id));
  for (const row of firstPage) {
    assert.equal(await archive.claim.handler(ctx, { archiveId:row._id }), null);
    assert(row.dueAt > Date.now(), 'an ineligible job is moved out of the active retry queue');
    assert.equal(row.status, 'pending', 'defer without deleting evidence or marking it complete');
    assert.equal(row.attempts, 1, 'retention gating does not consume capture attempts');
  }
  assert((await archive.due.handler(ctx, {})).some(row => row._id === live._id), 'an eligible archive behind expired jobs becomes reachable');
  assert(await archive.claim.handler(ctx, { archiveId:live._id }), 'the eligible archive can start normally');
  const drone = put('verification_archives', { bookingId:liveBooking._id, sessionId:'drone', source:'drone', status:'pending', attempts:0, dueAt:now-1000, createdAt:now-1000 });
  assert.equal(await archive.claim.handler(ctx, { archiveId:drone._id }), null);
  assert(drone.dueAt > Date.now(), 'unsupported drone work cannot repeatedly occupy a Didit retry slot');
  const scheduled = [];
  const recoveryContext = { db, scheduler: { runAfter: async (delay, action, args) => scheduled.push({ delay, action, args }) } };
  const damaged = put('verification_archives', { bookingId:liveBooking._id, sessionId:liveBooking.diditSessionId, status:'attention', attempts:3, generation:2, dueAt:now-1000, createdAt:now-1000, error:'An administrator could not open a saved document. Review document access and retry the archive.' });
  await archive.scheduleReadProofs.handler(recoveryContext, {});
  assert.equal(damaged.status, 'pending', 'a missing saved copy is queued for recapture');
  assert.equal(damaged.attempts, 0);
  assert.equal(damaged.generation, 3, 'the recovery invalidates stale workers');
  assert.equal(scheduled.filter(job => job.args.archiveId === damaged._id).length, 1, 'recapture is scheduled once');
  await archive.scheduleReadProofs.handler(recoveryContext, {});
  assert.equal(scheduled.filter(job => job.args.archiveId === damaged._id).length, 1, 'repeated sweeps do not duplicate recapture');
  console.log('PASS archive retry queue advances past retention-blocked jobs without deleting evidence');
})().catch(error => { console.error(error); process.exitCode = 1; });

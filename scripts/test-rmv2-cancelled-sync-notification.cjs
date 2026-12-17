const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');

const delivery = load('convex/rmv2Delivery.ts');
const manager = load('convex/managerNotifications.ts');
const syncQueue = load('convex/lib/rmv2SyncQueue.ts');

(async () => {
  const booking = put('bookings', {
    status: 'cancelled',
    rmv2SyncStatus: 'pending',
    rmv2Revision: 17,
    rmv2DeliveredRevision: 16,
    rmv2SyncAttempts: 1,
    rmv2SyncIncidentGeneration: 17,
    rmv2SyncLeaseGeneration: 4,
    rmv2SyncLeaseUntil: Date.now() + 60_000,
  });
  const alert = put('admin_notifications', {
    eventKey: `rental-stock-reconciliation:${booking._id}:17`,
    kind: 'checkout_failure',
    bookingId: booking._id,
    title: 'Rental stock needs review',
    body: 'The cancellation update is not confirmed in Rental Manager.',
    createdAt: Date.now(),
    read: false,
    managerStatus: 'queued',
    managerAttempts: 0,
    managerDueAt: 0,
  });
  const ctx = { db };

  assert.equal(await syncQueue.isCanonicalRmv2SyncIncidentNotification(ctx, alert), true,
    'A cancelled rental still needs its outstanding cancellation revision mirrored');
  const claimed = await manager.claim.handler(ctx, { notificationId: alert._id });
  assert(claimed, 'The unresolved cancelled-rental incident remains eligible for Aria delivery');

  await delivery.record.handler(ctx, {
    bookingId: booking._id,
    revision: booking.rmv2Revision,
    generation: booking.rmv2SyncLeaseGeneration,
    ok: true,
  });
  assert.equal(alert.read, true, 'Acknowledging the cancellation revision resolves its incident alert');
  assert.equal(await manager.beforeDelivery.handler(ctx, { notificationId: alert._id, generation: claimed.generation }), null,
    'Aria preflight stops a queued send after the cancellation revision is confirmed');
  assert.equal(await manager.finish.handler(ctx, { notificationId: alert._id, generation: claimed.generation, result: 'skipped' }), true);
  assert.equal(alert.managerStatus, 'skipped');
  assert.equal(await syncQueue.isCanonicalRmv2SyncIncidentNotification(ctx, alert), false,
    'A resolved canceled-rental incident cannot be sent again');

  console.log('PASS cancelled rental sync notifications remain actionable until the cancellation is mirrored, then stop before Aria delivery.');
})().catch(error => { console.error(error); process.exitCode = 1; });

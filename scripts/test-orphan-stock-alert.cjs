const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const { releaseExpiredHolds, auditOrphanHolds } = load('convex/bookings.ts');
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (_delay, ref, args) => scheduled.push({ ref, args }) } };
const now = Date.now(), unit = put('inventory_units', { name: 'Camera', quantityOwned: 1 });
const hold = fields => put('reservations', { inventoryUnitId: unit._id, start: now, end: now + 86400000, qty: 1, source: 'site', status: 'hold', holdExpiresAt: now - 1, ...fields });

(async () => {
  assert.match(fs.readFileSync(path.join(__dirname, '../convex/bookings.ts'), 'utf8'), /export const auditOrphanHolds = internalMutation\(/, 'only the internal scheduler can run the audit');
  const missing = hold({ bookingId: 'bookings-missing' }), unbound = hold({});
  const pending = put('bookings', { status: 'pending_payment' });
  const pendingHold = hold({ bookingId: pending._id });
  const paid = put('bookings', { status: 'pending_verification', verificationProvider: 'didit', checkoutPaidAt: now - 100 });
  const paidHold = hold({ bookingId: paid._id });
  const booking = put('bookings', { status: 'confirmed' });
  const unresolved = hold({ bookingId: booking._id, externalRef: 'swap:missing' });
  await releaseExpiredHolds.handler(ctx, {});
  await releaseExpiredHolds.handler(ctx, {});
  const alerts = (tables.get('admin_notifications') ?? []).filter(row => row.eventKey?.startsWith('orphan-inventory-hold:'));
  assert.deepEqual(alerts.map(row => row.eventKey).sort(), [`orphan-inventory-hold:${missing._id}`, `orphan-inventory-hold:${unbound._id}`].sort());
  assert(alerts.every(row => row.kind === 'checkout_failure' && row.title === 'Inventory hold needs review' && row.body.includes('payment before releasing')));
  for (const row of [missing, unbound, pendingHold, paidHold, unresolved]) assert(await db.get(row._id), 'alerting must not release uncertain stock');
  await db.patch(missing._id, { bookingId: booking._id });
  await releaseExpiredHolds.handler(ctx, {});
  assert.equal(await db.get(missing._id), null, 'a restored booking relationship follows the existing terminal hold rules');
  assert.equal((tables.get('admin_notifications') ?? []).filter(row => row.eventKey === `orphan-inventory-hold:${missing._id}`).length, 1);
  for (let index = 0; index < 51; index++) hold({ bookingId: paid._id, holdExpiresAt: undefined });
  const noExpiry = hold({ holdExpiresAt: undefined });
  const noExpiryMissing = hold({ bookingId: 'bookings-deleted', holdExpiresAt: undefined });
  const runAudit = async () => {
    await auditOrphanHolds.handler(ctx, {});
    while (scheduled.length) {
      const task = scheduled.shift();
      if (task.ref === 'bookings.auditOrphanHolds') await auditOrphanHolds.handler(ctx, task.args);
    }
  };
  await runAudit(); await runAudit();
  const laterAlerts = (tables.get('admin_notifications') ?? []).filter(row => row.eventKey?.startsWith('orphan-inventory-hold:'));
  assert.deepEqual(laterAlerts.map(row => row.eventKey).sort(), [missing, unbound, noExpiry, noExpiryMissing].map(row => `orphan-inventory-hold:${row._id}`).sort(), 'no-expiry orphans beyond the first page alert exactly once');
  assert(await db.get(noExpiry._id));assert(await db.get(noExpiryMissing._id));
  await db.patch(noExpiry._id, { bookingId: paid._id });
  await runAudit();
  await db.patch(noExpiry._id, { bookingId: 'bookings-missing-again' });
  await runAudit(); await runAudit();
  assert.equal((tables.get('admin_notifications') ?? []).filter(row => row.eventKey === `orphan-inventory-hold:${noExpiry._id}:1`).length, 1, 'an observed restored relationship that goes missing again alerts once');
  assert(await db.get(noExpiry._id), 're-alerting never releases the hold');
  await db.patch(unbound._id, { bookingId: paid._id });
  await releaseExpiredHolds.handler(ctx, {});
  await db.patch(unbound._id, { bookingId: 'bookings-missing-again' });
  await releaseExpiredHolds.handler(ctx, {}); await releaseExpiredHolds.handler(ctx, {});
  assert.equal((tables.get('admin_notifications') ?? []).filter(row => row.eventKey === `orphan-inventory-hold:${unbound._id}:1`).length, 1, 'the expiry sweep also re-alerts once after observed recovery');
  assert(await db.get(unbound._id));
  console.log('Orphan inventory alerts: one per unknown booking, replay-safe and no automatic release of uncertain holds.');
})().catch(error => { console.error(error); process.exitCode = 1; });

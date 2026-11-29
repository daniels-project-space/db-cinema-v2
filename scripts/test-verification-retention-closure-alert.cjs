const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const archiveApi = h.load('convex/verificationArchive.ts');
const now = Date.now();
const account = h.put('accounts', { email: 'closure-alert@example.invalid' });
const booking = h.put('bookings', { accountId: account._id, status: 'returned', actualReturnedAt: now - 200 * 86400000 });
const archive = h.put('verification_archives', { accountId: account._id, bookingId: booking._id, status: 'complete' });
const ctx = { db: h.db, scheduler: { runAfter: async () => {} }, storage: { delete: async () => { throw Error('must retain documents'); } } };

(async () => {
  assert.equal(await archiveApi.purgeExpired.handler(ctx, {}), 0);
  assert.equal(await archiveApi.purgeExpired.handler(ctx, {}), 0);
  const alerts = h.tables.get('admin_notifications') ?? [];
  assert.equal(alerts.length, 1, 'repeated sweeps do not duplicate the repair notification');
  assert.equal(alerts[0].accountId, account._id);
  assert.equal(alerts[0].bookingId, booking._id);
  assert.equal(archive.status, 'complete');
  assert.equal((await archiveApi.archiveRetention(ctx, archive)).expiresAt, null);
  console.log('PASS missing closure retains documents and sends one actionable owner alert');
})().catch(error => { console.error(error); process.exitCode = 1; });

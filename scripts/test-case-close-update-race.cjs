const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'fixture-case-admin';
const cases = load('convex/returnInspections.ts');

(async () => {
  const booking = put('bookings', { status: 'active' });
  const record = put('rental_damage_cases', { bookingId: booking._id, status: 'open', openedAt: Date.now(), details: 'Damaged item', itemKey: 'item' });
  put('rental_case_updates', { caseId: record._id, bookingId: booking._id, details: 'New evidence was received', addedAt: Date.now() });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, caseId: record._id, resolution: 'Evidence reviewed and resolved', confirmed: true, expectedVersion: 0, expectedUpdateCount: 0 };
  await assert.rejects(cases.closeCase.handler(ctx, args), /updates changed/i);
  assert.equal(record.status, 'open');
  console.log('Case closure update race regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

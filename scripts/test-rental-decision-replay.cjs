const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const requests = load('convex/rentalRequests.ts');

process.env.ADMIN_TOKEN = 'fixture-decision-replay';

(async () => {
  const account = put('accounts', { email: 'decision-replay@example.invalid' });
  const booking = put('bookings', { accountId: account._id, status: 'confirmed', lineItems: [], total: 20 });
  const request = put('rental_change_requests', {
    accountId: account._id, bookingId: booking._id, kind: 'delivery', status: 'approved',
    detail: 'Please arrange delivery.', decisionNote: 'Approved for a separate quote.', decisionMessageId: 'existing-message',
  });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, id: request._id,
    decision: 'approved', note: request.decisionNote };
  const count = (tables.get('messages') ?? []).length;
  assert.deepEqual(await requests.review.handler(ctx, args), { ok: true, status: 'approved', messageId: 'existing-message' });
  assert.equal((tables.get('messages') ?? []).length, count, 'An exact retry never posts another decision');
  await assert.rejects(requests.review.handler(ctx, { ...args, note: 'A different decision note.' }), /already been reviewed/);
  request.status = 'pending';
  await assert.rejects(requests.review.handler(ctx, args), /payment and Didit verification/,
    'A fresh decision still requires the current payment and verification gates');
  assert.equal(request.status, 'pending');
  console.log('Rental decision replay passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const { enqueue, claim, record } = load('convex/activeExchangeRevenueEvidence.ts');

(async () => {
  const jobs = [];
  const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => jobs.push({ delay, ref, args }) } };
  const attempt = put('active_exchange_checkout_attempts', { state: 'paid', bookingId: 'booking', sessionId: 'cs_test_exchange', paymentIntentId: 'pi_exchange', amountPence: 2000 });
  assert.equal(await enqueue.handler(ctx, { id: attempt._id }), true);
  assert.equal(await enqueue.handler(ctx, { id: attempt._id }), false);
  assert.equal(jobs.length, 1);
  for (let n = 0; n < 4; n++) {
    assert.ok(await claim.handler(ctx, { id: attempt._id, expectedAttempts: n }));
    assert.equal(await claim.handler(ctx, { id: attempt._id, expectedAttempts: n }), null, 'duplicate task cannot claim twice');
  }
  assert.deepEqual(jobs.map(j => j.delay), [0, 60000, 300000, 1800000]);
  assert.equal(attempt.revenueEvidenceRetry.state, 'exhausted');
  assert.equal(await claim.handler(ctx, { id: attempt._id, expectedAttempts: 4 }), null);
  const proof = { attemptId: attempt._id, sessionId: attempt.sessionId, paymentIntentId: attempt.paymentIntentId,
    sourceId: 'ch_exchange', transactionId: 'txn_exchange', amountPence: 2000,
    occurredAt: Math.floor(Date.now()/1000)*1000, livemode: false };
  await record.handler(ctx, proof);
  await record.handler(ctx, proof);
  assert.equal(attempt.revenueEvidenceRetry.state, 'complete');
  assert.equal(tables.get('rental_provider_balance_receipts').length, 1, 'replays do not duplicate proof');
  assert.equal(await enqueue.handler(ctx, { id: attempt._id }), false);
  console.log('PASS bounded exchange evidence recovery, duplicate claims and receipt replay');
})().catch(error => { console.error(error); process.exitCode = 1; });

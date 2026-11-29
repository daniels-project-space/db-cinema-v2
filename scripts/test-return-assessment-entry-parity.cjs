const assert = require('node:assert/strict');
const { load, db, tables } = require('./lib/rentalTestHarness.cjs');
const state = load('convex/securityChargeState.ts');

(async () => {
  const ctx = { db };
  const forged = { bookingId: 'fixture-booking', requestId: 'forged-return-claim-00001', kind: 'late', amount: 10, reason: 'Claim without frozen authorization.', returnAssessment: { damageAmountPence: 0, damageOffsetPence: 0, damageReason: '', lateAmountPence: 1000, lateReason: 'Claim without frozen authorization.' } };
  for (const entry of ['prepare', 'prepareFromReturnDecision', 'prepareFromAdminAction']) {
    await assert.rejects(state[entry].handler(ctx, forged), /must match the frozen owner-authorized return decision/, `${entry} cannot bypass the frozen return path`);
  }
  await assert.rejects(state.prepareFromFrozenReturnDecision.handler(ctx, forged), /frozen owner-authorized returned decision/, 'The frozen path requires an actual authorized decision');
  assert.equal((tables.get('rental_security_charges') ?? []).length, 0, 'Rejected claims create no payment attempt');
  console.log('PASS return assessment entry-path parity; no claims created.');
})().catch(error => { console.error(error); process.exitCode = 1; });

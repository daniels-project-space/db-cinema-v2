const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const source = fs.readFileSync(path.join(__dirname, '../convex/filmFundEntries.ts'), 'utf8');
for (const name of ['paid', 'terminal', 'dispatchPendingRefunds', 'backfillPendingRefunds']) {
 assert.match(source, new RegExp(`export const ${name}\\s*=\\s*internalMutation\\s*\\(`), `${name} must not be a public mutation`);
}
const paymentsSource = fs.readFileSync(path.join(__dirname, '../convex/filmFundPayments.ts'), 'utf8');
for (const name of ['fulfill', 'reconcileRefund']) {
 assert.match(paymentsSource, new RegExp(`export const ${name}\\s*=\\s*internalAction\\s*\\(`), `${name} must not be a public action`);
}
const { dispatchPendingRefunds, backfillPendingRefunds } = load('convex/filmFundEntries.ts');
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => scheduled.push({ delay, ref, args }) } };
const now = Date.now();
const pending = put('film_fund_entries', { state: 'refund_pending', sessionId: 'cs_pending', paymentIntentId: 'pi_pending', refundAttemptAt: now - 60000, refundNextCheckAt: now - 1, refundCheckAttempts: 0 });
const later = put('film_fund_entries', { state: 'refund_pending', sessionId: 'cs_later', paymentIntentId: 'pi_later', refundAttemptAt: now - 60000, refundNextCheckAt: now + 600000 });
const exhausted = put('film_fund_entries', { state: 'refund_pending', sessionId: 'cs_exhausted', paymentIntentId: 'pi_exhausted', refundAttemptAt: now - 60000, refundNextCheckAt: now - 1, refundCheckAttempts: 12 });
const futureEvidence = put('film_fund_entries', { state: 'refund_pending', sessionId: 'cs_future', paymentIntentId: 'pi_future', refundAttemptAt: now + 3600000, refundNextCheckAt: now - 1, refundCheckAttempts: 0 });
const corruptAttempts = put('film_fund_entries', { state: 'refund_pending', sessionId: 'cs_corrupt', paymentIntentId: 'pi_corrupt', refundAttemptAt: now - 60000, refundNextCheckAt: now - 1, refundCheckAttempts: -1 });
(async () => {
 await dispatchPendingRefunds.handler(ctx);
 assert.deepEqual(scheduled.filter(job => job.ref === 'filmFundPayments.fulfill').map(job => job.args.sessionId), ['cs_pending']);
 assert.equal(pending.refundCheckAttempts, 1); assert(pending.refundNextCheckAt > now);
 assert.equal(later.refundCheckAttempts, undefined);
 assert.equal(exhausted.refundNextCheckAt, undefined);
 assert((tables.get('admin_notifications') ?? []).some(row => row.eventKey === `film-fund-refund-review:${exhausted._id}`));
 for (const row of [futureEvidence, corruptAttempts]) {
  assert.equal(row.refundNextCheckAt, undefined, 'invalid recovery evidence is not retried');
  assert((tables.get('admin_notifications') ?? []).some(notification => notification.eventKey === `film-fund-refund-review:${row._id}`), 'invalid evidence alerts the team');
 }
 await dispatchPendingRefunds.handler(ctx);
 assert.equal(scheduled.filter(job => job.ref === 'filmFundPayments.fulfill').length, 1, 'replay does not dispatch another attempt before the lease expires');
 assert.equal(pending.state, 'refund_pending', 'dispatch alone never declares a refund complete');
 const legacy=Array.from({length:55},(_,index)=>put('film_fund_entries',{state:'refund_pending',createdAt:now+index,sessionId:`cs_legacy_${index}`,paymentIntentId:`pi_legacy_${index}`,refundAttemptAt:now-60000}));
 const missingEvidence=put('film_fund_entries',{state:'refund_pending',createdAt:now+100});
 await backfillPendingRefunds.handler(ctx);
 while(scheduled.some(job=>job.ref==='filmFundEntries.backfillPendingRefunds')){const index=scheduled.findIndex(job=>job.ref==='filmFundEntries.backfillPendingRefunds');scheduled.splice(index,1);await backfillPendingRefunds.handler(ctx);}
 assert(legacy.every(row=>Number.isSafeInteger(row.refundNextCheckAt)),'every legacy page gets scheduled once');
 assert.equal(exhausted.refundNextCheckAt,undefined,'exhausted records are never silently rearmed');
 assert(Number.isSafeInteger(missingEvidence.refundNextCheckAt),'missing evidence enters review rather than being silently skipped');
 await backfillPendingRefunds.handler(ctx);
 assert.equal((tables.get('film_fund_refund_migrations')??[])[0].complete,true,'the bounded migration is replay-safe');
 await dispatchPendingRefunds.handler(ctx);await dispatchPendingRefunds.handler(ctx);await dispatchPendingRefunds.handler(ctx);
 assert((tables.get('admin_notifications')??[]).some(row=>row.eventKey===`film-fund-refund-review:${missingEvidence._id}`),'legacy entries without payment evidence alert rather than contacting Stripe');
 assert(!scheduled.some(job=>job.ref==='filmFundPayments.fulfill'&&!job.args.sessionId),'missing payment evidence never schedules a provider attempt');
 console.log('PASS Film Fund pending refund recovery: bounded dispatch, replay and review alert; no provider calls.');
})().catch(error => { console.error(error); process.exitCode = 1; });

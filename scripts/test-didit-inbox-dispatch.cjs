const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { dispatchDue } = load('convex/diditWebhookInbox.ts');

const now = Date.now();
let rows = [
  { _id: 'ready', status: 'pending', dueAt: now - 1000 },
  { _id: 'future', status: 'pending', dueAt: now + 60000 },
  { _id: 'leased', status: 'processing', dueAt: now - 1000, leaseUntil: now + 60000 },
  { _id: 'expired', status: 'processing', dueAt: now - 1000, leaseUntil: now - 1000 },
  { _id: 'failed', status: 'failed', dueAt: now - 1000 },
];
const scheduled = [];
const ctx = {
  db: { query: () => ({ withIndex: (_name, build) => {
    let status, due;
    const q = { eq: (_key, value) => (status = value, q), lte: (_key, value) => (due = value, q) };
    build(q);
    return { take: async limit => rows.filter(row => row.status === status && row.dueAt <= due).slice(0, limit) };
  } }) },
  scheduler: { runAfter: async (_delay, _action, args) => scheduled.push(args.inboxId) },
};
(async () => {
  delete process.env.DIDIT_WEBHOOK_REPLAY_ENABLED;
  assert.equal(await dispatchDue.handler(ctx, {}), 0);
  assert.deepEqual(scheduled, []);
  process.env.DIDIT_WEBHOOK_REPLAY_ENABLED = 'enabled';
  assert.equal(await dispatchDue.handler(ctx, {}), 2);
  assert.deepEqual(scheduled, ['ready', 'expired']);
  scheduled.length = 0;
  rows = Array.from({ length: 129 }, (_, i) => ({ _id: String(i), status: i < 65 ? 'pending' : 'processing', dueAt: now - 1000 }));
  await assert.rejects(dispatchDue.handler(ctx, {}), /backlog exceeds/);
  assert.deepEqual(scheduled, [], 'oversized backlogs schedule no partial batch');
  delete process.env.DIDIT_WEBHOOK_REPLAY_ENABLED;
  console.log('PASS Didit replay dispatcher feature gate, leases and bounded scheduling');
})().catch(error => { console.error(error); process.exitCode = 1; });

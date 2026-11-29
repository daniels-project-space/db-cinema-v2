const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { load } = require('./lib/rentalTestHarness.cjs');
const { webhook } = load('convex/didit.ts');
const { openDiditInboxChunks } = load('convex/lib/diditInboxCrypto.ts');

Object.assign(process.env, {
  DIDIT_API_KEY: 'test-only', DIDIT_WORKFLOW_ID: 'workflow-1', DIDIT_WEBHOOK_SECRET: 'test-secret',
  DIDIT_APPLICATION_ID: 'application-1', DIDIT_ENVIRONMENT: 'sandbox',
  DIDIT_WEBHOOK_INBOX_KEY: Buffer.alloc(32, 7).toString('base64'),
});
const timestamp = Math.floor(Date.now() / 1000);
const event = { timestamp, created_at: timestamp, webhook_type: 'status.updated', environment: 'sandbox',
  application_id: 'application-1', workflow_id: 'workflow-1', event_id: 'event-1',
  session_id: 'session-1', vendor_data: 'dbc-proposal-shadow-1', status: 'Approved', private_fixture: 'private data' };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const body = JSON.stringify(event);
const args = { body, timestamp: String(timestamp), signature: createHmac('sha256', 'test-secret').update(JSON.stringify(canonical(event))).digest('hex') };
let captured = [];
let fail = true;
const ctx = { runMutation: async (ref, input) => {
  if (ref === 'diditShadow.recordProviderEvent') { if (fail) throw Error('fixture failure'); return true; }
  if (ref === 'diditWebhookInbox.capture') { captured.push(input); return 'stored'; }
  return true;
} };

(async () => {
  delete process.env.DIDIT_WEBHOOK_FAILURE_ARCHIVE;
  assert.equal(await webhook.handler(ctx, args), 'processing_error');
  assert.equal(captured.length, 0, 'archive is off by default');
  process.env.DIDIT_WEBHOOK_FAILURE_ARCHIVE = 'enabled';
  assert.equal(await webhook.handler(ctx, {...args, signature: 'wrong'}), false);
  assert.equal(captured.length, 0, 'unauthenticated payloads never enter the archive');
  assert.equal(await webhook.handler(ctx, args), 'processing_error', 'capture must not acknowledge processing');
  assert.equal(captured.length, 1);
  const { chunks, ...binding } = captured[0];
  assert(!chunks.join('').includes('private data'));
  assert.equal(openDiditInboxChunks(chunks, binding, process.env.DIDIT_WEBHOOK_INBOX_KEY), body);
  fail = false;
  assert.equal(await webhook.handler(ctx, args), true);
  assert.equal(captured.length, 1, 'successful events are not archived');
  fail = true;
  process.env.DIDIT_WEBHOOK_INBOX_KEY = '';
  assert.equal(await webhook.handler(ctx, args), 'processing_error', 'archive failure never acknowledges the event');
  assert.equal(captured.length, 1);
  console.log('Didit authenticated failure capture is disabled by default and never acknowledges failure');
})().catch(error => { console.error(error); process.exitCode = 1; });

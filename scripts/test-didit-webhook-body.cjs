const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');
const { readDiditWebhookBody, DIDIT_WEBHOOK_MAX_BYTES } = load('convex/lib/diditWebhookBody.ts');
const routes = [];
setMock('convex/server', { ...require('convex/server'), httpRouter: () => ({ route: route => routes.push(route) }) });
load('convex/http.ts');
const webhook = routes.find(route => route.path === '/didit-webhook').handler;

(async () => {
  const makeRequest = (chunks, headers = {}) => new Request('https://example.invalid/didit-webhook', {
    method: 'POST', headers, duplex: 'half', body: new ReadableStream({
      start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); },
    }),
  });
  const encode = new TextEncoder();
  assert.equal(await readDiditWebhookBody(makeRequest([encode.encode('{"ok":true}')])), '{"ok":true}');
  assert.equal(await readDiditWebhookBody(makeRequest([encode.encode('é'.repeat(500_000))])), 'é'.repeat(500_000));
  assert.equal(await readDiditWebhookBody(makeRequest([encode.encode('é'.repeat(500_001))])), null);
  assert.equal(await readDiditWebhookBody(makeRequest([new Uint8Array([0xc3]), new Uint8Array([0xa9])])), 'é');
  assert.equal(await readDiditWebhookBody(makeRequest([new Uint8Array([0xff])])), null);
  assert.equal(await readDiditWebhookBody(makeRequest([encode.encode('a')], { 'content-length': '1000001' })), null);
  assert.equal(await readDiditWebhookBody(makeRequest([new Uint8Array(800_000), new Uint8Array(200_001)], { 'content-length': '1' })), null);
  const calls = [];
  const context = { runAction: async (ref, args) => { calls.push({ ref, args }); return true; } };
  const oversized = await webhook(context, makeRequest([new Uint8Array(DIDIT_WEBHOOK_MAX_BYTES + 1)]));
  assert.equal(oversized.status, 400);
  assert.equal(calls.length, 0, 'oversized HTTP bodies never reach the authenticated action');
  const accepted = await webhook(context, makeRequest([encode.encode('{}')], { 'x-signature-v2': 'signed', 'x-timestamp': '123' }));
  assert.equal(accepted.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.body, '{}');
  assert.equal(calls[0].args.signature, 'signed');
  assert.equal(calls[0].args.timestamp, '123');
  console.log('Didit webhook byte limits and UTF-8 validation pass');
})().catch(error => { console.error(error); process.exitCode = 1; });

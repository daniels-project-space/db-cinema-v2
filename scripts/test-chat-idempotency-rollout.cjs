const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const chat = load('convex/chat.ts');
const rentalChat = load('convex/rentalChat.ts');
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...args) => { scheduled.push(args); } } };
process.env.ADMIN_TOKEN = 'rollout-admin';

(async () => {
  delete process.env.CHAT_REQUIRE_IDEMPOTENCY_KEY;
  const account = put('accounts', { email: 'rollout@example.invalid' });
  put('sessions', { token: 'rollout-renter', accountId: account._id, expiresAt: Date.now() + 60000 });
  const renter = { token: 'rollout-renter', text: 'Please help.' };
  const owner = { token: 'rollout-admin', accountId: account._id, text: 'I can help.' };
  const logs = [];
  const warn = console.warn;
  console.warn = line => logs.push(JSON.parse(line));
  try {
    await chat.send.handler(ctx, renter);
    await chat.send.handler(ctx, renter);
    await rentalChat.sendOwner.handler(ctx, owner);
    await rentalChat.sendOwner.handler(ctx, owner);
    assert.equal(tables.get('messages').filter(row => row.sender === 'renter' && row.text === renter.text).length, 2);
    assert.equal(tables.get('messages').filter(row => row.sender === 'owner' && row.text === owner.text).length, 2);
    assert.deepEqual(logs, ['renter', 'renter', 'owner', 'owner'].map(sender => ({ event: 'chat_legacy_unkeyed_send', sender, enforced: false })));
    process.env.CHAT_REQUIRE_IDEMPOTENCY_KEY = 'true';
    const before = tables.get('messages').length;
    const beforeSchedules = scheduled.length;
    await assert.rejects(chat.send.handler(ctx, renter), /refresh/i);
    await assert.rejects(rentalChat.sendOwner.handler(ctx, owner), /refresh/i);
    assert.equal(tables.get('messages').length, before);
    assert.equal(scheduled.length, beforeSchedules);
    assert.deepEqual(logs.slice(-2), ['renter', 'owner'].map(sender => ({ event: 'chat_legacy_unkeyed_send', sender, enforced: true })));
    for (const [handler, args] of [[chat.send.handler, { ...renter, requestId: 'renter-rollout-key-0001' }], [rentalChat.sendOwner.handler, { ...owner, requestId: 'owner-rollout-key-000001' }]]) {
      await handler(ctx, args);
      const sentCount = tables.get('messages').length;
      const sendSchedules = scheduled.length;
      await handler(ctx, args);
      assert.equal(tables.get('messages').length, sentCount);
      assert.equal(scheduled.length, sendSchedules);
      await assert.rejects(handler(ctx, { ...args, text: 'Different content' }), /retry/);
    }
  } finally {
    console.warn = warn;
    delete process.env.CHAT_REQUIRE_IDEMPOTENCY_KEY;
  }
  console.log('PASS staged chat idempotency rollout, legacy compatibility and keyed retry parity.');
})().catch(error => { console.error(error); process.exitCode = 1; });

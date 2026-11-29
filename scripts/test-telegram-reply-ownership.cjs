const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const chat = load('convex/chat.ts');
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) } };

async function main() {
  let updateId = 500;
  for (const text of ['Please bring the kit back.', '/gaffer']) {
    for (const state of ['transferred', 'deleted', 'blocked']) {
      const account = put('accounts', { email: `${state}-${updateId}@example.invalid` });
      const other = put('accounts', { email: `other-${updateId}@example.invalid` });
      const booking = put('bookings', { accountId: account._id });
      const thread = put('chat_threads', { accountId: account._id, bookingId: booking._id, escalated: true, gafferGeneration: 4, tgMessageId: updateId, tgChatId:'-100123', updatedAt: Date.now() });
      if (state === 'transferred') await db.patch(booking._id, { accountId: other._id });
      if (state === 'deleted') await db.delete(account._id);
      if (state === 'blocked') await db.patch(account._id, { blockedAt: Date.now() });
      const before = (tables.get('messages') ?? []).length;
      assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: updateId, tgChatId:'-100123', text, telegramUpdateId: updateId, telegramBotId: '123' }), { ok: false, stale: true });
      assert.equal((tables.get('messages') ?? []).length, before, `${state} ${text} cannot write to chat`);
      assert.equal(thread.escalated, true, `${state} ${text} cannot change the handoff`);
      assert.equal(thread.gafferGeneration, 4);
      assert.equal(thread.tgMessageId, undefined, 'The stale reply route is removed');
      assert(!(tables.get('telegram_reply_receipts') ?? []).some(row => row.updateId === updateId), 'Rejected stale requests do not create successful receipts');
      updateId++;
    }
  }
  const valid = put('accounts', { email: 'valid@example.invalid' });
  const thread = put('chat_threads', { accountId: valid._id, escalated: true, gafferGeneration: 1, tgMessageId: 900, tgChatId:'-100123', updatedAt: Date.now(), unreadOwner: 0, unreadRenter: 0 });
  assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 900, tgChatId:'-100123', text: 'We can help.', telegramUpdateId: 900, telegramBotId: '123' }), { ok: true });
  assert((tables.get('messages') ?? []).some(row => row.accountId === valid._id && row.text === 'We can help.'));
  assert.equal(thread.escalated, true);
  console.log('PASS Telegram reply ownership: transferred, deleted, blocked, both command and text, valid support');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

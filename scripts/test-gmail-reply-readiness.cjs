const assert = require('node:assert/strict');
const { load, put, db } = require('./lib/rentalTestHarness.cjs');
const inbox = load('convex/emailInbox.ts');

Object.assign(process.env, {
  ADMIN_TOKEN: 'fixture-admin', INBOUND_EMAIL_SECRET: 'fixture-secret', INBOUND_REPLY_ADDRESS: 'support@resend-inbox.example.invalid',
  GMAIL_CHAT_REPLY_ENABLED: 'true', GMAIL_TRANSACTIONAL_ENABLED: 'true', GMAIL_OUTBOUND_ENABLED: 'true', GOOGLE_OAUTH_CLIENT_ID: 'fixture', GOOGLE_OAUTH_CLIENT_SECRET: 'fixture',
  GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), GMAIL_DELIVERY_FINGERPRINT_KEY: Buffer.alloc(32, 2).toString('base64'),
});
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM;
const mailbox = { email: 'info@dbcinemarentals.com', encryptedRefreshToken: 'encrypted-fixture', senderAliasEmail: 'info@dbcinemarentals.com', senderAliasVerifiedAt: 1 };

(async () => {
  assert.equal(inbox.businessEmailReadiness(null), 'missing_business_sender');
  assert.equal(inbox.businessEmailReadiness({ ...mailbox, email: 'someone@example.invalid' }), 'missing_business_sender');
  assert.equal(inbox.businessEmailReadiness({ ...mailbox, disconnectGeneration: 1 }), 'missing_business_sender');
  assert.equal(inbox.businessEmailReadiness(mailbox), 'ready');
  for (const key of ['GMAIL_TRANSACTIONAL_ENABLED', 'GMAIL_OUTBOUND_ENABLED', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GMAIL_TOKEN_ENCRYPTION_KEY', 'GMAIL_DELIVERY_FINGERPRINT_KEY']) {
    const saved = process.env[key]; delete process.env[key];
    assert.equal(inbox.businessEmailReadiness(mailbox), 'missing_business_sender', `${key} is required for Gmail replies`);
    process.env[key] = saved;
  }
  delete process.env.INBOUND_REPLY_ADDRESS;
  assert.equal(inbox.businessEmailReadiness(mailbox), 'missing_reply_route');
  process.env.INBOUND_REPLY_ADDRESS = 'support@resend-inbox.example.invalid';
  let writes = 0;
  const absent = { runQuery: async () => null, runMutation: async () => { writes++; }, runAction: async () => { writes++; } };
  await assert.rejects(inbox.sendAssistantReply.handler(absent, { secret: 'fixture-secret', threadId: 'thread', inboundId: 'inbound', text: 'test', humanRequested: false }), /not configured/);
  await assert.rejects(inbox.sendChatOwnerReply.handler(absent, { token: 'fixture-admin', threadId: 'thread', emailMessageId: 'inbound', chatMessageId: 'chat', replyId: 'fixture-123456', text: 'test' }), /not configured/);
  await assert.rejects(inbox.sendCheckoutCartEmail.handler(absent, { email: 'renter@example.invalid', shareKey: 'a'.repeat(43) }), /not configured/);
  assert.equal(writes, 0, 'unconnected Gmail cannot reserve or dispatch replies');
  const thread = put('email_threads', { email: 'renter@example.invalid', subject: 'Fixture', replyKey: 'a'.repeat(24), updatedAt: Date.now() });
  let view = await inbox.adminThread.handler({ db }, { token: 'fixture-admin', threadId: thread._id });
  assert.equal(view.replyConfigured, false);
  const storedMailbox = put('gmail_connections', mailbox);
  view = await inbox.adminThread.handler({ db }, { token: 'fixture-admin', threadId: thread._id });
  assert.equal(view.replyConfigured, true);
  assert.equal(view.outboundSenderAddress, mailbox.email);
  const gmailInbox = await inbox.adminInbox.handler({ db }, { token: 'fixture-admin' });
  assert.equal(gmailInbox.outboundTransport, 'gmail');
  assert.equal(gmailInbox.outboundSenderAddress, mailbox.email);
  await db.patch(storedMailbox._id, { senderAliasVerifiedAt: undefined });
  process.env.RESEND_API_KEY = 'fixture-resend-key';
  process.env.RESEND_FROM = 'DB Cinema Rentals <bookings@dbcinemarentals.com>';
  view = await inbox.adminThread.handler({ db }, { token: 'fixture-admin', threadId: thread._id });
  assert.equal(view.replyConfigured, true, 'the configured Resend sender remains a valid safe fallback when Gmail is not ready');
  assert.equal(view.outboundSenderAddress, 'info@dbcinemarentals.com', 'thread UI reports the sender that the fallback transport will use');
  const inboxView = await inbox.adminInbox.handler({ db }, { token: 'fixture-admin' });
  assert.equal(inboxView.replyConfigured, true);
  assert.equal(inboxView.outboundTransport, 'resend');
  assert.equal(inboxView.outboundSenderAddress, 'info@dbcinemarentals.com', 'inbox summary reports the same fallback sender as the thread');
  console.log('PASS Gmail and Resend reply readiness, sender visibility, missing-credential fences and admin view.');
})().catch(error => { console.error(error); process.exitCode = 1; });

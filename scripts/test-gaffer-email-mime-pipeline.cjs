const assert = require('node:assert/strict');
const { load, put, db } = require('./lib/rentalTestHarness.cjs');

process.env.INBOUND_EMAIL_SECRET = 'fixture-secret';
process.env.INBOUND_REPLY_ADDRESS = 'support@resend-inbox.example.invalid';
process.env.RESEND_API_KEY = 'fixture-only';
process.env.RESEND_FROM = 'DB Cinema Rentals <info@dbcinemarentals.com>';
process.env.GMAIL_CHAT_REPLY_ENABLED = 'true';
process.env.GMAIL_OUTBOUND_ENABLED = 'true';
process.env.GOOGLE_OAUTH_CLIENT_ID = 'fixture';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'fixture';
process.env.GMAIL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.GMAIL_DELIVERY_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');

const { formatGafferEmailReply } = load('src/lib/inboundEmail.ts');
const inbox = load('convex/emailInbox.ts');
const mailer = load('convex/emailMailer.ts');
const gmail = load('convex/gmailTransport.ts');
const ledger = load('convex/gmailSendAttempts.ts');
const { encryptGmailRefreshToken } = load('shared/gmailOAuth.ts');
const { LIVE_FX3_BODY_KIT } = require('./lib/gafferLiveCatalogueFixtures.cjs');
const connection = { email: 'info@dbcinemarentals.com', encryptedRefreshToken: encryptGmailRefreshToken('fixture-token', process.env.GMAIL_TOKEN_ENCRYPTION_KEY) };
put('gmail_connections', connection);
let dispatched = 0, mime = '';
global.fetch = async (url, options) => {
  if (url === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'fixture', token_type: 'Bearer' }));
  assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  const payload = JSON.parse(options.body);
  assert.equal(payload.threadId, 'fixture-thread');
  mime = Buffer.from(payload.raw, 'base64url').toString('utf8');
  dispatched++;
  return new Response(JSON.stringify({ id: 'fixture-id', threadId: 'fixture-thread' }));
};
const ctx = {
  runQuery: async (ref, args) => String(ref) === 'gmailConnection.getForWorker' ? connection : inbox[String(ref).split('.').at(-1)].handler({ db }, args),
  runMutation: async (ref, args) => {
    const [module, name] = String(ref).split('.');
    return (module === 'gmailSendAttempts' ? ledger : inbox)[name].handler({ db }, args);
  },
  runAction: async (ref, args) => {
    if (String(ref) === 'emailMailer.sendBusinessReply') return mailer.sendBusinessReply.handler(ctx, args);
    if (String(ref) === 'gmailTransport.send') return gmail.send.handler(ctx, args);
    throw Error(`Unexpected action ${ref}`);
  },
};

(async () => {
  const thread = put('email_threads', { email: 'renter@example.invalid', subject: 'FX3 hire', replyKey: 'fedcba9876543210fedcba98', status: 'open' });
  const inbound = put('email_messages', { threadId: thread._id, direction: 'in', sender: thread.email, subject: thread.subject, text: 'One FX3 please', at: Date.now(), providerId: 'pipeline-fixture', providerThreadId: 'fixture-thread', messageId: '<original@example.invalid>', references: [], state: 'processing' });
  thread.latestInboundMessageId = inbound._id;
  const quote = { start: '2026-12-03', end: '2026-12-03', pickupTime: '10:00', returnTime: '18:00', days: 1, timed: true, estimated: false, stockVerified: true, requirementsComplete: true, complete: true, total: 47,
    requests: [{ subject: 'Sony FX3', displaySubject: 'Sony FX3', quantity: 1, fulfilled: 1, lines: [{ listingId: 'fixture-fx3', title: LIVE_FX3_BODY_KIT.title, slug: LIVE_FX3_BODY_KIT.slug, quantity: 1, total: 47, alternative: false }] }] };
  const text = formatGafferEmailReply('Your quote', [], quote, 'https://dbcinemarentals.com/cart/quote/fixture', undefined, 'Daniel', 'One Sony FX3 please');
  const args = { secret: process.env.INBOUND_EMAIL_SECRET, threadId: thread._id, inboundId: inbound._id, text, humanRequested: false };
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_FROM;
  assert.equal((await inbox.sendAssistantReply.handler(ctx, args)).ok, true, 'a connected Gmail sender does not depend on Resend credentials');
  assert.equal((await inbox.sendAssistantReply.handler(ctx, args)).duplicate, true);
  assert.equal(dispatched, 1, 'replaying a sent reply must not send a second message');
  assert.match(mime, /In-Reply-To:\s*<original@example\.invalid>/i);
  const decoded = mime.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  assert.ok(decoded.includes(`href="https://dbcinemarentals.com/gear/${LIVE_FX3_BODY_KIT.slug}"`), 'the verified catalogue slug becomes a real email link');
  assert.match(decoded, /<a href="https:\/\/dbcinemarentals\.com\/cart\/quote\/fixture">/i, 'basket link remains clickable in actual MIME');
  assert.doesNotMatch(decoded, /data-dbc-email-footer|The DB Cinema Rentals Team/i, 'Gmail reply does not append the duplicate website footer');
  console.log('PASS synthetic Gaffer reply through inbox, Gmail adapter and MIME: clickable gear and basket links, threading, no duplicate footer or replayed send.');
})().catch(error => { console.error(error); process.exitCode = 1; });

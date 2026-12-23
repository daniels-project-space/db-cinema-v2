const assert = require('node:assert/strict');
const { load, put, db } = require('./lib/rentalTestHarness.cjs');
const decodeQuotedPrintableUtf8 = value => Buffer.from(
  value.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))),
  'binary',
).toString('utf8');

process.env.INBOUND_EMAIL_SECRET = 'fixture-secret';
process.env.INBOUND_REPLY_ADDRESS = 'support@resend-inbox.example.invalid';
process.env.RESEND_API_KEY = 'fixture-only';
process.env.RESEND_FROM = 'DB Cinema Rentals <info@dbcinemarentals.com>';
process.env.GMAIL_CHAT_REPLY_ENABLED = 'true';
process.env.GMAIL_TRANSACTIONAL_ENABLED = 'true';
process.env.GMAIL_OUTBOUND_ENABLED = 'true';
process.env.GOOGLE_OAUTH_CLIENT_ID = 'fixture';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'fixture';
process.env.GMAIL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.GMAIL_DELIVERY_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');

const { ensureEmailRentalConversationLink, formatGafferEmailReply } = load('src/lib/inboundEmail.ts');
const inbox = load('convex/emailInbox.ts');
const mailer = load('convex/emailMailer.ts');
const gmail = load('convex/gmailTransport.ts');
const ledger = load('convex/gmailSendAttempts.ts');
const { encryptGmailRefreshToken } = load('shared/gmailOAuth.ts');
const { LIVE_FX3_BODY_KIT } = require('./lib/gafferLiveCatalogueFixtures.cjs');
const connection = { email: 'dbcinemarentals@gmail.com', encryptedRefreshToken: encryptGmailRefreshToken('fixture-token', process.env.GMAIL_TOKEN_ENCRYPTION_KEY), senderAliasEmail:'info@dbcinemarentals.com', senderAliasVerifiedAt:Date.now() };
put('gmail_connections', connection);
const gmailConnection=load('convex/gmailConnection.ts');
let dispatched = 0, mime = '';
global.fetch = async (url, options) => {
  if (url === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'fixture', token_type: 'Bearer' }));
  if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs') return new Response(JSON.stringify({sendAs:[{sendAsEmail:'info@dbcinemarentals.com',verificationStatus:'accepted'}]}));
  assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  const payload = JSON.parse(options.body);
  assert.equal(payload.threadId, 'fixture-thread');
  mime = Buffer.from(payload.raw, 'base64url').toString('utf8');
  dispatched++;
  return new Response(JSON.stringify({ id: 'fixture-id', threadId: 'fixture-thread' }));
};
const ctx = {
  runQuery: async (ref, args) => String(ref) === 'gmailConnection.getForWorker' ? connection : String(ref)==='gmailConnection.canSendTransactional' ? gmailConnection.canUseGmailTransactional(connection) : inbox[String(ref).split('.').at(-1)].handler({ db }, args),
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
  const formatted = formatGafferEmailReply('Your quote', [], quote, 'https://dbcinemarentals.com/cart/quote/fixture', undefined, 'Daniel', 'One Sony FX3 please');
  const mixedDiagnosticsReply = formatGafferEmailReply(
    'I can help with that.\nCustomer-provided path: Link unavailable\nCustomer-provided endpoint: Link unavailable\nAdmin route - unavailable\nAPI route: Link unavailable\nOther site · unavailable\nLink unavailable',
    [], undefined, undefined, undefined, undefined, '', undefined, undefined, false,
  );
  assert.match(mixedDiagnosticsReply, /^I can help with that\./);
  assert.doesNotMatch(mixedDiagnosticsReply, /Customer-provided|Admin route|API route|Other site|Link unavailable/,
    'the renter email formatter removes route diagnostics and unavailable-link placeholders');
  const diagnosticsOnlyReply = formatGafferEmailReply(
    'Customer-provided path: Link unavailable\nCustomer-provided endpoint: Link unavailable\nAdmin route - unavailable\nAPI route: Link unavailable\nOther site · unavailable\nLink unavailable',
    [], undefined, undefined, undefined, undefined, '', undefined, undefined, false,
  );
  assert.equal(diagnosticsOnlyReply, 'I couldn’t open one of the links. Tell me what you need and I’ll help.',
    'a diagnostics-only email receives a short recovery instead of an empty reply');
  const linked = ensureEmailRentalConversationLink(formatted, 'fixture-booking');
  assert.equal(ensureEmailRentalConversationLink(linked, 'fixture-booking'), linked, 'a retried formatter does not duplicate its trusted conversation link');
  const modelChatLinks = ensureEmailRentalConversationLink('Reply with [the chat](/account#chat) or https://dbcinemarentals.com/account#chat.', 'fixture-booking');
  assert.equal((modelChatLinks.match(/https:\/\/dbcinemarentals\.com\/account[^\s)]*#chat/g) ?? []).length, 1,
    'model-provided bare and relative chat links are replaced by one trusted rental conversation link');
  assert.match(modelChatLinks, /rental=fixture-booking#chat/);
  const forgedRentalLink = ensureEmailRentalConversationLink('[Wrong rental](https://dbcinemarentals.com/account?rental=another-renter#chat)', 'fixture-booking');
  assert.match(forgedRentalLink, /rental=fixture-booking#chat/);
  assert.doesNotMatch(forgedRentalLink, /another-renter/, 'model-provided rental chat links are replaced by the trusted claim destination');
  assert.match(ensureEmailRentalConversationLink('Reply', undefined), /\[Continue in your website chat\]\(https:\/\/dbcinemarentals\.com\/account\?conversation=general#chat\)/, 'an unlinked support email gets the fixed general-chat destination');
  const text = `${linked}\n\n[External support](https://attacker.example/phish)\n[Fake sign-in](javascript:alert(1))\n[Admin route](https://dbcinemarentals.com/admin/accounts)\n\nhttps://attacker.example/redirect`;
  const args = { secret: process.env.INBOUND_EMAIL_SECRET, threadId: thread._id, inboundId: inbound._id, text, humanRequested: false };
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_FROM;
  assert.equal((await inbox.sendAssistantReply.handler(ctx, args)).ok, true, 'a connected Gmail sender does not depend on Resend credentials');
  assert.equal((await inbox.sendAssistantReply.handler(ctx, args)).duplicate, true);
  assert.equal(dispatched, 1, 'replaying a sent reply must not send a second message');
  assert.match(mime, /In-Reply-To:\s*<original@example\.invalid>/i);
  const decoded = decodeQuotedPrintableUtf8(mime);
  assert.ok(decoded.includes(`href="https://dbcinemarentals.com/gear/${LIVE_FX3_BODY_KIT.slug}"`), 'the verified catalogue slug becomes a real email link');
  assert.match(decoded, /<a href="https:\/\/dbcinemarentals\.com\/cart\/quote\/fixture"(?:\s+[^>]*)?>/i, 'basket link remains clickable in actual MIME');
  assert.match(decoded, /<a href="https:\/\/dbcinemarentals\.com\/account\?rental=fixture-booking#chat"(?:\s+[^>]*)?>Continue in your rental chat<\/a>/i,
    'the trusted rental-scoped chat action is clickable in the actual email MIME');
  assert.equal((decoded.match(/href="https:\/\/dbcinemarentals\.com\/account\?rental=fixture-booking#chat"/g) ?? []).length, 1, 'the trusted rental chat link appears once in the sent MIME');
  assert.doesNotMatch(decoded, /<a[^>]+href="https:\/\/attacker\.example|<a[^>]+href="javascript:/i,
    'untrusted model links must never become clickable email actions');
  assert.match(decoded, /External support \(link unavailable\)/i, 'untrusted Markdown destinations are explained without exposing a clickable target');
  assert.match(decoded, /link unavailable/i, 'untrusted bare URLs are removed before email clients can auto-link them');
  assert.doesNotMatch(decoded, /href="https:\/\/dbcinemarentals\.com\/admin/i, 'renter email cannot expose staff-only admin routes');
  assert.doesNotMatch(decoded, /data-dbc-email-footer|The DB Cinema Rentals Team/i, 'Gmail reply does not append the duplicate website footer');

  const diagnosticThread = put('email_threads', { email: 'diagnostic-renter@example.invalid', subject: 'Link help', replyKey: 'abcdef9876543210abcdef98', status: 'open' });
  const diagnosticInbound = put('email_messages', { threadId: diagnosticThread._id, direction: 'in', sender: diagnosticThread.email, subject: diagnosticThread.subject, text: 'I cannot open the link', at: Date.now(), providerId: 'diagnostic-pipeline-fixture', providerThreadId: 'fixture-thread', messageId: '<diagnostic-original@example.invalid>', references: [], state: 'processing' });
  diagnosticThread.latestInboundMessageId = diagnosticInbound._id;
  const safeDiagnosticMail = ensureEmailRentalConversationLink(diagnosticsOnlyReply, 'fixture-booking');
  const diagnosticArgs = { secret: process.env.INBOUND_EMAIL_SECRET, threadId: diagnosticThread._id, inboundId: diagnosticInbound._id, text: safeDiagnosticMail, humanRequested: false };
  const diagnosticResult = await inbox.sendAssistantReply.handler(ctx, diagnosticArgs);
  assert.equal(diagnosticResult.ok, true, `the sanitized recovery is delivered through the mocked Gmail MIME pipeline: ${JSON.stringify(diagnosticResult)}`);
  const recoveryMime = decodeQuotedPrintableUtf8(mime);
  assert.match(recoveryMime, /I couldn’t open one of the links\. Tell me what you need and I’ll help\./);
  assert.doesNotMatch(recoveryMime, /Customer-provided|Admin route|API route|Other site|Link unavailable/,
    'the delivered MIME contains no internal routing diagnostics');
  assert.match(recoveryMime, /Continue in your rental chat/,
    'the sanitized recovery still carries the trusted rental chat continuation link');
  const rentalChatUrl = 'https://dbcinemarentals.com/account?rental=fixture-booking#chat';
  const plainReply = `Here are the updated details.\n\nOpen rental conversation: ${rentalChatUrl}`;
  const result = await mailer.sendBusinessReply.handler(ctx, {
    deliveryKey: 'fixture-owner-rental-reply', to: thread.email, subject: 'Re: FX3 hire',
    html: `<p>Here are the updated details.</p><a href="${rentalChatUrl}">Open rental conversation</a>`,
    text: plainReply, replyTo: 'gaffer+fedcba9876543210fedcba98@resend-inbox.example.invalid', inReplyTo: '<original@example.invalid>',
    references: ['<original@example.invalid>'], providerThreadId: 'fixture-thread',
  });
  assert.equal(result.sent, true);
  const plainPart = decodeQuotedPrintableUtf8(mime).split(/\r?\n--/).find(part => /Content-Type:\s*text\/plain/i.test(part));
  assert(plainPart?.includes(plainReply.replace(/\n/g, '\r\n')) || plainPart?.includes(plainReply),
    'the Gmail plain-text MIME part includes the same booking-specific link as the HTML');
  console.log('PASS synthetic Gaffer reply through inbox, Gmail adapter and MIME: clickable gear, basket, and rental chat links; threading, no duplicate footer or replayed send.');
})().catch(error => { console.error(error); process.exitCode = 1; });

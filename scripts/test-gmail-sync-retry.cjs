const assert = require("node:assert/strict");
require("node:child_process").execFileSync(process.execPath, [require("node:path").join(__dirname, "test-gmail-sent-staging.cjs")], { stdio: "inherit" });
require("node:child_process").execFileSync(process.execPath, [require("node:path").join(__dirname, "test-gmail-inbound-lease.cjs")], { stdio: "inherit" });
require("node:child_process").execFileSync(process.execPath, [require("node:path").join(__dirname, "test-gmail-dispatch-lease.cjs")], { stdio: "inherit" });
const { load, db } = require("./lib/rentalTestHarness.cjs");
const connection = load("convex/gmailConnection.ts");
const { sync } = load("convex/gmailSync.ts");
const { encryptGmailRefreshToken } = load("shared/gmailOAuth.ts");
const key = Buffer.alloc(32, 8).toString("base64");
Object.assign(process.env, { GMAIL_INBOUND_ENABLED: "true", GOOGLE_OAUTH_CLIENT_ID: "client", GOOGLE_OAUTH_CLIENT_SECRET: "secret", GMAIL_TOKEN_ENCRYPTION_KEY: key, INBOUND_EMAIL_SECRET: "secret", APP_URL: "https://example.invalid" });
const ctx = {
  runMutation: async (ref, args) => connection[ref.split(".")[1]].handler({ db, scheduler: { runAfter: async () => {} } }, args),
  runQuery: async (ref, args) => connection[ref.split(".")[1]].handler({ db }, args),
};
let deliveries = 0, historyExpired = false, historyCalls = 0, attachmentOnly = false, inlineAttachment = false, htmlOnly = false, messageStatus = 200, externalText = false, externalStatus = 200;
let senderHeader = '=?UTF-8?Q?Jos=C3=A9?= <renter@example.invalid>';
let expectedSender = 'renter@example.invalid';
let oversizedMultipart = false;
let manyExternalParts = false, externalPartFetches = 0;
let mixedAttachment = false, inlineImage = false, unnamedAttachment = false;
global.fetch = async (url, options) => {
  const target = String(url);
  if (target === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "token", token_type: "Bearer" });
  if (target.includes("/history?")) { historyCalls++; return historyExpired ? new Response("", { status: 404 }) : Response.json({ history: [{ messagesAdded: [{ message: { id: "mail-1" } }] }], historyId: "200" }); }
  if (target.includes('/messages/mail-1/attachments/external-part')) return externalStatus !== 200 ? new Response('', { status: externalStatus }) : Response.json({ data: Buffer.from('External email body').toString('base64url'), size: 19 });
  if (target.includes('/messages/mail-1/attachments/part-')) { externalPartFetches++; return Response.json({ data: Buffer.from('hello '.repeat(10000)).toString('base64url') }); }
  if (target.includes('/messages/mail-1?') && (mixedAttachment || inlineImage || unnamedAttachment)) return Response.json({ id: 'mail-1', threadId: 'gmail-thread-1', labelIds: ['INBOX'], payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: senderHeader }, { name: 'Delivered-To', value: 'info@dbcinemarentals.com' }, { name: 'To', value: 'gaffer+aaaaaaaaaaaaaaaaaaaaaaaa@inbox.example.invalid' }, { name: 'Subject', value: '=?UTF-8?Q?Cam=C3=A9ra?= =?UTF-8?Q?_hire?=' }], parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('Please help — £50').toString('base64url') } }, { mimeType: inlineImage ? 'image/png' : 'application/pdf', filename: unnamedAttachment ? '' : inlineImage ? 'signature.png' : 'document.pdf', headers: [{ name: 'Content-Disposition', value: unnamedAttachment ? 'inline' : inlineImage ? 'inline; filename=signature.png' : 'attachment; filename=document.pdf' }, ...(inlineImage ? [{ name: 'Content-ID', value: '<signature>' }] : [])] }] } });
  if (target.includes('/messages/mail-1?') && manyExternalParts) return Response.json({ id: 'mail-1', threadId: 'gmail-thread-1', labelIds: ['INBOX'], payload: { mimeType: 'multipart/mixed', headers: [{name: 'From', value: senderHeader}, {name: 'To', value: 'gaffer+aaaaaaaaaaaaaaaaaaaaaaaa@inbox.example.invalid'}, {name: 'Delivered-To', value: 'info@dbcinemarentals.com'}, {name: 'Subject', value: '=?UTF-8?Q?Cam=C3=A9ra?= =?UTF-8?Q?_hire?='}], parts: Array.from({length: 50}, (_, index) => ({mimeType: 'text/plain', body: {attachmentId: `part-${index}`, size: 60000}})) } });
  if (target.includes("/messages/mail-1?")) return messageStatus !== 200 ? new Response("", { status: messageStatus }) : Response.json({ id: "mail-1", threadId: "gmail-thread-1", labelIds: ["INBOX"], payload: { mimeType: inlineAttachment || oversizedMultipart ? "multipart/mixed" : htmlOnly ? "text/html" : "text/plain", headers: [{ name: "From", value: senderHeader }, { name: "Subject", value: "=?UTF-8?Q?Cam=C3=A9ra?= =?UTF-8?Q?_hire?=" }, { name: "Content-Type", value: "text/plain; charset=windows-1252" }, { name: "Delivered-To", value: "info@dbcinemarentals.com" }, { name: "To", value: "gaffer+aaaaaaaaaaaaaaaaaaaaaaaa@inbox.example.invalid" }], ...(oversizedMultipart ? { parts: Array.from({length: 3}, () => ({ mimeType: "text/plain", body: { data: Buffer.from("hello ".repeat(66666)).toString("base64url") } })) } : inlineAttachment ? { parts: [{ mimeType: "text/plain", filename: "private.txt", body: { data: Buffer.from("Private attachment").toString("base64url") } }] } : { body: attachmentOnly ? { attachmentId: "external-part" } : { data: (htmlOnly ? Buffer.from('<p>Can you quote <a href="https://example.invalid/kit?camera=fx3&amp;days=3">this kit</a>?</p>') : Buffer.from([80, 108, 101, 97, 115, 101, 32, 104, 101, 108, 112, 32, 151, 32, 163, 53, 48])).toString("base64url") } }) } });
  assert.equal(target, "https://example.invalid/api/email/inbound");
  assert.equal(options.headers.authorization, "Bearer secret");
  if (options.body.length > 1_000_000) return new Response("payload too large", {status: 413});
  const message = JSON.parse(options.body).message;
  assert.equal(message.providerId, "gmail:mail-1");
  assert.equal(message.providerThreadId, "gmail-thread-1");
  assert.equal(message.from, expectedSender, "The actual mailbox, not an email in the display name, owns the conversation");
  if (expectedSender === "renter@example.invalid") assert.equal(message.name, "José");
  assert.equal(message.subject, "Caméra hire");
  if (!attachmentOnly && !inlineAttachment && !htmlOnly && !oversizedMultipart && !manyExternalParts && !mixedAttachment && !unnamedAttachment) assert.equal(message.text, "Please help — £50");
  if (oversizedMultipart || manyExternalParts) {
    assert.ok(message.text.length < 100_100, "oversized mail is bounded before the inbound API");
    assert.match(message.text, /Open Gmail.*full message/);
    assert.equal(message.noAutoReply, true, "Gaffer must not reply to a partial message");
  }
  if (externalText) assert.equal(message.text, 'External email body', 'External text MIME parts are read before Gaffer handles the message');
  if (mixedAttachment || unnamedAttachment) {
    assert.match(message.text, /Open Gmail.*attachments/);
    assert.equal(message.noAutoReply, true, 'Gaffer must not answer as though an unread attachment was examined');
  }
  if (inlineImage) assert.equal(message.noAutoReply, undefined, 'an inline signature image does not suppress an otherwise complete message');
  if (htmlOnly) assert.equal(message.text, "Can you quote this kit (https://example.invalid/kit?camera=fx3&days=3)?", "HTML-only Gmail keeps the customer's link for Gaffer");
  assert.deepEqual([...message.recipients].sort(), ["gaffer+aaaaaaaaaaaaaaaaaaaaaaaa@inbox.example.invalid", "info@dbcinemarentals.com"], "forwarded messages preserve original and delivery recipients");
  if ((attachmentOnly && !externalText) || inlineAttachment) {
    assert.match(message.text, /No readable message text.*Open Gmail/);
    assert.equal(message.noAutoReply, true, "Gaffer must not respond to an unreadable email");
  }
  deliveries++;
  return new Response("", { status: deliveries === 1 ? 503 : 200 });
};
(async () => {
  process.env.GMAIL_INBOUND_ENABLED = "false";
  assert.deepEqual(await sync.handler(ctx), { synced: 0, busy: true });
  assert.equal(deliveries, 0);
  process.env.GMAIL_INBOUND_ENABLED = "true";
  await connection.completeOAuth.handler({ db }, { secret: "secret", email: "info@dbcinemarentals.com", encryptedRefreshToken: encryptGmailRefreshToken("test-refresh-token-123456789", key), historyId: "100" });
  await assert.rejects(() => sync.handler(ctx), /Gaffer did not complete/);
  const row = await connection.getForWorker.handler({ db });
  assert.equal(row.historyId, "100");
  assert.deepEqual(row.syncPendingMessageIds, ["mail-1"]);
  await db.patch(row._id, { syncRetryAt: 0 });
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(row.historyId, "200");
  assert.equal(deliveries, 2);
  externalText = true;
  attachmentOnly = true;
  externalStatus = 503;
  await assert.rejects(() => sync.handler(ctx), /Gmail API request failed \(503\)/, 'Transient body fetch failures must retain the message for retry');
  assert.deepEqual(row.syncPendingMessageIds, ['mail-1']);
  await db.patch(row._id, { syncRetryAt: 0 });
  externalStatus = 200;
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(deliveries, 3);
  externalText = false;
  attachmentOnly = false;
  inlineAttachment = true;
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(deliveries, 4, "Inline text attachments must not be treated as customer messages");
  inlineAttachment = false;
  mixedAttachment = true;
  assert.equal((await sync.handler(ctx)).synced, 1);
  mixedAttachment = false;
  unnamedAttachment = true;
  assert.equal((await sync.handler(ctx)).synced, 1, 'An unnamed inline PDF must be treated as unread content');
  unnamedAttachment = false;
  inlineImage = true;
  assert.equal((await sync.handler(ctx)).synced, 1);
  inlineImage = false;
  deliveries -= 3;
  htmlOnly = true;
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(deliveries, 5, "HTML-only Gmail reaches Gaffer with its links intact");
  htmlOnly = false;
  oversizedMultipart = true;
  assert.equal((await sync.handler(ctx)).synced, 1, "a large multipart email must not block the inbox checkpoint");
  oversizedMultipart = false;
  deliveries--;
  manyExternalParts = true;
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(externalPartFetches, 2, 'text beyond the aggregate limit is not fetched');
  manyExternalParts = false;
  deliveries--;
  senderHeader = '"<renter@example.invalid>" <actual@example.invalid>';
  expectedSender = 'actual@example.invalid';
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(deliveries, 6, "A deceptive display name cannot select another renter's email");
  for (const invalidSender of ['Alice <alice@example.invalid>, Bob <bob@example.invalid>', 'not-a-mailbox']) {
    senderHeader = invalidSender;
    assert.equal((await sync.handler(ctx)).synced, 1, "Invalid or ambiguous sender must be quarantined without blocking the inbox");
    assert.equal(deliveries, 6);
    assert.equal(row.historyId, "200");
    assert.equal((await db.query("gmail_inbound_quarantine").collect()).length, 1, "replays do not create duplicate quarantine entries");
    assert.equal((await db.query("admin_notifications").collect()).length, 1, "replays do not create duplicate alerts");
  }
  await db.patch(row._id, { syncGeneration: 99, syncLeaseUntil: Date.now() + 60_000, syncPendingMessageIds: ["other-mail"] });
  assert.equal(await connection.quarantineInboundMessage.handler({ db }, { generation: 98, messageId: "other-mail", historical: false, reason: "invalid_sender" }), false, "stale leases cannot quarantine messages");
  assert.equal(await connection.quarantineInboundMessage.handler({ db }, { generation: 99, messageId: "wrong-mail", historical: false, reason: "invalid_sender" }), false, "only the pending message can be quarantined");
  assert.equal((await db.query("gmail_inbound_quarantine").collect()).length, 1);
  process.env.ADMIN_TOKEN = "test-admin-token";
  assert.deepEqual((await connection.inboundTriage.handler({ db }, { token: "bad" })).items, [], "unauthorized users cannot read quarantined email identifiers");
  const reviewList = await connection.inboundTriage.handler({ db }, { token: "test-admin-token" });
  assert.equal(reviewList.items.length, 1);
  assert.equal(reviewList.items[0].threadId, "gmail-thread-1");
  assert.equal("text" in reviewList.items[0], false);
  await assert.rejects(() => connection.markInboundReviewed.handler({ db }, { token: "bad", messageId: "mail-1" }), /unauthorized/);
  assert.equal(await connection.markInboundReviewed.handler({ db }, { token: "test-admin-token", messageId: "mail-1" }), true);
  assert.equal((await connection.inboundTriage.handler({ db }, { token: "test-admin-token" })).items.length, 0);
  assert.equal((await db.query("gmail_inbound_quarantine").collect()).length, 1, "review preserves the durable record");
  await db.patch(row._id, { syncLeaseUntil: 0, syncPendingMessageIds: undefined, syncTargetHistoryId: undefined, syncStartHistoryId: undefined });
  messageStatus = 404;
  assert.equal((await sync.handler(ctx)).synced, 1, "A deleted message must not stall the history checkpoint");
  assert.equal(deliveries, 6);
  messageStatus = 403;
  await assert.rejects(() => sync.handler(ctx), /Gmail API request failed \(403\)/, "Permission errors must not be skipped");
  assert.deepEqual(row.syncPendingMessageIds, ["mail-1"]);
  await db.patch(row._id, { syncRetryAt: 0 });
  messageStatus = 404;
  assert.equal((await sync.handler(ctx)).synced, 1);
  historyExpired = true;
  await assert.rejects(() => sync.handler(ctx), /History checkpoint expired/);
  assert.equal(row.historyId, "200");
  const callsAtFailure = historyCalls;
  await db.patch(row._id, { syncRetryAt: 0 });
  assert.deepEqual(await sync.handler(ctx), { synced: 0, busy: true });
  assert.equal(historyCalls, callsAtFailure);
  console.log("Gmail sync checkpoint retry tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

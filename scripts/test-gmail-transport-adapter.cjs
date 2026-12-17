const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const ledger = load("convex/gmailSendAttempts.ts");
const { encryptGmailRefreshToken } = load("shared/gmailOAuth.ts");
const { send, sendGmail } = load("convex/gmailTransport.ts");
const { sendBusinessReply } = load("convex/emailMailer.ts");
const gmailConnection = load("convex/gmailConnection.ts");

const encryptionKey = Buffer.alloc(32, 7).toString("base64");
process.env.GMAIL_OUTBOUND_ENABLED = "true";
process.env.GMAIL_TRANSACTIONAL_ENABLED = "true";
process.env.GOOGLE_OAUTH_CLIENT_ID = "client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
process.env.GMAIL_TOKEN_ENCRYPTION_KEY = encryptionKey;
process.env.GMAIL_DELIVERY_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";
const connection = { email: "info@dbcinemarentals.com", encryptedRefreshToken: encryptGmailRefreshToken("refresh", encryptionKey), senderAliasEmail: "info@dbcinemarentals.com", senderAliasVerifiedAt: Date.now() };
put("gmail_connections", connection);
const ctx = {
  runQuery: async (ref, args) => ref === "gmailConnection.canSendTransactional"
    ? gmailConnection.canSendTransactional.handler({ db }, args)
    : connection,
  runMutation: async (ref, args) => ledger[ref.split(".")[1]].handler({ db }, args),
  runAction: async (ref, args) => { assert.equal(ref, "gmailTransport.send"); return send.handler(ctx, args); },
};
let sends = 0, loseResponse = false;
global.fetch = async (url, options) => {
  if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "token", token_type: "Bearer" }), { status: 200 });
  if (url === "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs") {
    assert.equal(options.headers.authorization, "Bearer token");
    return new Response(JSON.stringify({ sendAs: [{ sendAsEmail: "info@dbcinemarentals.com", verificationStatus: "accepted" }] }), { status: 200 });
  }
  assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  assert.equal(options.headers.authorization, "Bearer token");
  const request = JSON.parse(options.body);
  const mime=Buffer.from(request.raw,"base64url").toString();
  if(/Subject: PDF fixture/i.test(mime)){
    const attachment=mime.match(/Content-Type:\s*application\/pdf[^\r\n]*\r?\nContent-Transfer-Encoding:\s*base64\r?\nContent-Disposition:\s*attachment;\s*filename=invoice\.pdf\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/i);
    assert(attachment,"Invoice must be a real MIME attachment");
    assert.deepEqual(Buffer.from(attachment[1].replace(/\s/g,""),"base64"),Buffer.from("%PDF-1.7\nfixture bytes\n%%EOF"));
  }
  assert.match(Buffer.from(request.raw, "base64url").toString(), /Message-ID:\s*<rental-/i);
  assert.doesNotMatch(Buffer.from(request.raw, "base64url").toString(), /data-dbc-email-footer|The DB Cinema Rentals Team/i, "Gmail transport must not append the duplicate website footer");
  if (request.threadId) {
    assert.equal(request.threadId, "gmail-thread-1");
    assert.match(Buffer.from(request.raw, "base64url").toString(), /In-Reply-To:\s*<original@example\.invalid>/i);
    assert.match(Buffer.from(request.raw, "base64url").toString(), /Reply-To:\s*gaffer\+a{24}@resend-inbox\.example\.invalid/i);
  }
  sends++;
  if (loseResponse) throw new Error("response lost after acceptance");
  return new Response(JSON.stringify({ id: "message", threadId: "thread" }), { status: 200 });
};

(async () => {
  const mail = { deliveryKey: "booking-confirmation:1", to: "renter@example.invalid", subject: "Booking", html: "Hello" };
  const accepted = await send.handler(ctx, { mail });
  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.providerThreadId, "thread");
  assert.equal((await send.handler(ctx, { mail })).status, "accepted");
  assert.equal((await sendGmail(ctx, mail)).status, "accepted", "in-process helper and action share the same ledger identity");
  assert.equal(sends, 1);
  const attempts = await db.query("gmail_send_attempts").collect();
  assert.doesNotMatch(JSON.stringify(attempts), /renter@example\.invalid|booking-confirmation:1|Hello|token/);
  await assert.rejects(() => send.handler(ctx, { mail: { ...mail, html: "changed" } }), /payload mismatch/);
  loseResponse = true;
  const lost = { ...mail, deliveryKey: "booking-confirmation:2" };
  assert.equal((await send.handler(ctx, { mail: lost })).status, "uncertain");
  assert.equal((await send.handler(ctx, { mail: lost })).status, "uncertain");
  assert.equal(sends, 2);
  process.env.GMAIL_CHAT_REPLY_ENABLED = "true";
  loseResponse = false;
  const reply = { deliveryKey: "reply:123", to: "renter@example.invalid", subject: "Re: Rental", html: "Reply", replyTo: `gaffer+${"a".repeat(24)}@resend-inbox.example.invalid`, inReplyTo: "<original@example.invalid>", providerThreadId: "gmail-thread-1", references: ["<original@example.invalid>"] };
  const sentReply = await sendBusinessReply.handler(ctx, reply);
  assert.equal(sentReply.sent, true);
  assert.equal(sentReply.transport, "gmail");
  assert.equal(sentReply.gmailThreadId, "thread", "Gmail's authoritative thread receipt must reach the inbox finalizer");
  assert.match(sentReply.messageId, /^<rental-/);
  assert.equal((await sendBusinessReply.handler(ctx, reply)).messageId, sentReply.messageId);
  assert.equal(sends, 3);
  assert.equal((await sendBusinessReply.handler(ctx, { ...reply, deliveryKey: "bad-route", replyTo: `gaffer+${"a".repeat(24)}@attacker.example.invalid` })).sent, false);
  assert.equal((await sendBusinessReply.handler(ctx, { ...reply, deliveryKey: "multiple-routes", replyTo: [reply.replyTo, "attacker@example.invalid"] })).sent, false);
  assert.equal(sends, 3);
  loseResponse = true;
  const lostReply = { ...reply, deliveryKey: "reply:456" };
  assert.deepEqual(await sendBusinessReply.handler(ctx, lostReply), { sent: false, ambiguous: true });
  assert.deepEqual(await sendBusinessReply.handler(ctx, lostReply), { sent: false, ambiguous: true });
  assert.equal(sends, 4);
  loseResponse=false;
  const pdf=Buffer.from("%PDF-1.7\nfixture bytes\n%%EOF");
  assert.equal((await send.handler(ctx,{mail:{...mail,deliveryKey:"invoice-pdf",subject:"PDF fixture",attachments:[{filename:"invoice.pdf",content:pdf.toString("base64")}]}})).status,"accepted");
  assert.equal(sends,5);
  delete process.env.GMAIL_DELIVERY_FINGERPRINT_KEY;
  assert.equal((await send.handler(ctx, { mail: { ...mail, deliveryKey: "missing-key" } })).status, "failed_before_dispatch");
  assert.equal(sends, 5);
  process.env.GMAIL_OUTBOUND_ENABLED = "false";
  assert.equal((await send.handler(ctx, { mail: { ...mail, deliveryKey: "disabled" } })).status, "failed_before_dispatch");
  assert.equal(sends, 5);
  console.log("Gmail transport adapter tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });

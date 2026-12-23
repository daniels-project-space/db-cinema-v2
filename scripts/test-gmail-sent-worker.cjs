const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const connection = load("convex/gmailConnection.ts");
const inbox = load("convex/emailInbox.ts");
const { sync } = load("convex/gmailSync.ts");
const { encryptGmailRefreshToken } = load("shared/gmailOAuth.ts");
const key = Buffer.alloc(32, 8).toString("base64");
Object.assign(process.env, { GMAIL_INBOUND_ENABLED: "true", GMAIL_SENT_RECONCILIATION_ENABLED: "true", GOOGLE_OAUTH_CLIENT_ID: "client", GOOGLE_OAUTH_CLIENT_SECRET: "secret", GMAIL_TOKEN_ENCRYPTION_KEY: key, INBOUND_EMAIL_SECRET: "fixture", APP_URL: "https://fixture.invalid" });
let historyWithInbound = false, inboundCalls = 0, historyWithDeliveryReports = false;
const ctx = {
  runMutation: async (ref, args) => ({ gmailConnection: connection, emailInbox: inbox })[ref.split(".")[0]][ref.split(".")[1]].handler({ db }, args),
  runQuery: async (ref, args) => connection[ref.split(".")[1]].handler({ db }, args),
};
global.fetch = async url => {
  const path = String(url);
  if (path === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "test", token_type: "Bearer" });
  if (path.includes("/messages/sent1/attachments/body")) return Response.json({ data: Buffer.from([163, 53, 48]).toString("base64url"), size: 3 });
  if (path.includes("/messages/sent1?")) return Response.json({ id: "sent1", threadId: "thread1", labelIds: ["SENT"], internalDate: "123456", payload: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", headers: [{ name: "Content-Type", value: 'text/plain; charset="windows-1252"' }], body: { attachmentId: "body", size: 3 } }], headers: [{ name: "From", value: "info@dbcinemarentals.com" }, { name: "To", value: "renter@example.com" }, { name: "Message-ID", value: "<sent@example.com>" }, { name: "In-Reply-To", value: "<parent@example.com>" }] } });
  if (path.includes("/messages/unnamed-sent?")) return Response.json({ id: "unnamed-sent", labelIds: ["SENT"], internalDate: String(Date.now()), payload: { mimeType: "multipart/mixed", parts: [{mimeType: 'text/plain', body: {data: Buffer.from('See attached').toString('base64url')}}, {mimeType: 'application/pdf', headers: [{name: 'Content-Disposition', value: 'inline'}]}], headers: [{name: 'From', value: 'info@dbcinemarentals.com'}, {name: 'To', value: 'renter@example.com'}, {name: 'Message-ID', value: '<unnamed@example.com>'}, {name: 'In-Reply-To', value: '<parent@example.com>'}] } });
  for (const id of ["confirmed-pdf", "uncertain-pdf"]) {
    if (path.includes(`/messages/${id}?`)) return Response.json({ id, labelIds: ["SENT"], internalDate: String(Date.now()), payload: { mimeType: "multipart/mixed", parts: [
      { mimeType: "text/plain", body: { data: Buffer.from("Your return statement").toString("base64url") } },
      { mimeType: "application/pdf", filename: "return.pdf", body: { attachmentId: "do-not-fetch", size: 100 } },
    ], headers: [{ name: "From", value: "info@dbcinemarentals.com" }, { name: "To", value: "renter@example.com" }, { name: "Message-ID", value: `<${id}@example.com>` }] } });
  }
  if (path.includes("/messages/wrong?")) return Response.json({ id: "different-id", labelIds: ["SENT"] });
  if (path.includes("/messages/large-sent?")) return Response.json({ id: "large-sent", labelIds: ["SENT"], internalDate: String(Date.now()), payload: { mimeType: "multipart/mixed", parts: Array.from({length: 3}, () => ({mimeType: 'text/plain', body: {data: Buffer.from('hello '.repeat(10000)).toString('base64url')}})), headers: [{name: 'From', value: 'info@dbcinemarentals.com'}, {name: 'To', value: 'renter@example.com'}, {name: 'Message-ID', value: '<large@example.com>'}, {name: 'In-Reply-To', value: '<parent@example.com>'}] } });
  if (path.includes("/messages/unlabelled?")) return Response.json({ id: "unlabelled" });
  if (path.includes("/messages/not-sent?")) return Response.json({ id: "not-sent", labelIds: ["INBOX"] });
  for (const [id, senders] of [
    ["multiple-from", ["info@dbcinemarentals.com, another@example.com"]],
    ["duplicate-from", ["info@dbcinemarentals.com", "another@example.com"]],
  ]) {
    if (path.includes(`/messages/${id}?`)) return Response.json({
      id, labelIds: ["SENT"], internalDate: String(Date.now()), payload: {
        mimeType: "text/plain", body: { data: Buffer.from("Ambiguous sender").toString("base64url") },
        headers: [...senders.map(value => ({ name: "From", value })), { name: "To", value: "renter@example.com" }, { name: "Message-ID", value: `<${id}@example.com>` }, { name: "In-Reply-To", value: "<parent@example.com>" }],
      },
    });
  }
  if (path.includes("/messages/inbound1?")) return Response.json({ id: "inbound1", labelIds: ["INBOX"], payload: { mimeType: "text/plain", body: { data: Buffer.from("Please help").toString("base64url") }, headers: [{ name: "From", value: "renter@example.com" }, { name: "To", value: "info@dbcinemarentals.com" }] } });
  if (path.includes("/messages/mail-report?")) return Response.json({
    id: "mail-report", threadId: "mail-report-thread", labelIds: ["INBOX"], payload: {
      mimeType: "multipart/report", headers: [
        { name: "From", value: "Mail Delivery Subsystem <mailer-daemon@example.com>" },
        { name: "To", value: "info@dbcinemarentals.com" }, { name: "Auto-Submitted", value: "auto-replied" },
        { name: "Content-Type", value: "multipart/report; report-type=delivery-status; boundary=report" },
      ], parts: [{ mimeType: "message/delivery-status", body: { attachmentId: "report-must-not-be-loaded" } }],
    },
  });
  if (path.includes("/messages/out-of-office?")) return Response.json({
    id: "out-of-office", labelIds: ["INBOX"], payload: { mimeType: "text/plain", headers: [{ name: "Auto-Submitted", value: "auto-replied" }] },
  });
  if (path === "https://fixture.invalid/api/email/inbound") { inboundCalls++; return Response.json({ ok: true }); }
  if (path.includes("/history?")) {
    const ids = historyWithDeliveryReports ? ["mail-report", "out-of-office", "inbound1"] : historyWithInbound ? ["inbound1"] : [];
    return Response.json({ history: ids.length ? [{ messagesAdded: ids.map(id => ({ message: { id } })) }] : [], historyId: historyWithDeliveryReports ? "300" : "200" });
  }
  throw Error(`Unexpected request: ${path}`);
};
(async () => {
  const mailbox = "info@dbcinemarentals.com";
  put("gmail_connections", { email: mailbox, encryptedRefreshToken: encryptGmailRefreshToken("test-refresh-token-123456789", key), historyId: "100", syncGeneration: 0 });
  put("gmail_sent_staging", { mailbox, messageId: "sent1", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  const counter = put("gmail_sent_staging_counts", { mailbox, count: 1 });
  const thread = put("email_threads", { email: "renter@example.com", subject: "Rental", status: "open", lastAt: 10, lastDirection: "in", lastText: "Hello", createdAt: 10, updatedAt: 10, unreadOwner: 0 });
  put("email_messages", { threadId: thread._id, direction: "in", sender: thread.email, recipient: mailbox, messageId: "<parent@example.com>", state: "received", at: 10 });
  await sync.handler(ctx);
  const imported = await db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", "gmail:sent1")).unique();
  assert.equal(imported.text, "£50");
  assert.equal(imported.threadId, thread._id);
  assert.equal(counter.count, 0);
  assert.equal((await db.query("renter_notifications").collect()).length, 0);
  const unnamed = put("gmail_sent_staging", { mailbox, messageId: "unnamed-sent", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  counter.count++;
  await sync.handler(ctx);
  assert.equal(unnamed.triageReason, "Message needs manual matching", "unread unnamed attachments must not be imported as complete sent replies");
  assert.equal(await db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", "gmail:unnamed-sent")).unique(), null);
  const confirmed = put("email_messages", { threadId: thread._id, direction: "out", sender: mailbox, recipient: thread.email, subject: "Return statement", text: "Your return statement", state: "sent", providerId: "return-statement:confirmed", transport: "gmail", gmailMessageId: "confirmed-pdf", messageId: "<confirmed-pdf@example.com>", at: 11 });
  const confirmedStage = put("gmail_sent_staging", { mailbox, messageId: "confirmed-pdf", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  counter.count++;
  await sync.handler(ctx);
  assert.equal(await db.get(confirmedStage._id), null, "an already-confirmed Gmail PDF receipt is removed from replay without downloading its attachment");
  assert.equal(confirmed.state, "sent");
  const uncertain = put("email_messages", { threadId: thread._id, direction: "out", sender: mailbox, recipient: thread.email, subject: "Return statement", text: "Your return statement", state: "uncertain", providerId: "return-statement:uncertain", transport: "gmail", gmailMessageId: "uncertain-pdf", messageId: "<uncertain-pdf@example.com>", at: 11 });
  const uncertainStage = put("gmail_sent_staging", { mailbox, messageId: "uncertain-pdf", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  counter.count++;
  await sync.handler(ctx);
  assert.equal(uncertainStage.triageReason, "Message needs manual matching", "an unread PDF cannot prove an uncertain statement was delivered");
  assert.equal(uncertain.state, "uncertain");
  const large = put("gmail_sent_staging", { mailbox, messageId: "large-sent", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  counter.count++;
  await sync.handler(ctx);
  assert.equal(large.triageReason, "Message needs manual matching", "a partial SENT email must not be imported as complete");
  assert.equal(await db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", "gmail:large-sent")).unique(), null);
  for (const id of ["multiple-from", "duplicate-from"]) {
    const staged = put("gmail_sent_staging", { mailbox, messageId: id, stagedAt: Date.now(), dueAt: Date.now() - 1 });
    counter.count++;
    await sync.handler(ctx);
    assert.equal(staged.triageReason, "Message needs manual matching", "an ambiguous sender must stay in triage");
    assert.equal(await db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", `gmail:${id}`)).unique(), null);
  }
  for (const id of ["wrong", "unlabelled", "not-sent"]) {
    const staged = put("gmail_sent_staging", { mailbox, messageId: id, stagedAt: Date.now(), dueAt: Date.now() - 1 });
    counter.count++;
    historyWithInbound = id === "wrong";
    const result = await sync.handler(ctx);
    assert.equal(result.synced, id === "wrong" ? 1 : 0);
    assert.equal(staged.triageReason, "Gmail message identity or labels need review");
    assert.equal((await db.query("gmail_connections").first()).syncLeaseUntil, undefined, "bad staged mail does not starve history processing");
  }
  assert.equal(inboundCalls, 1, "a malformed staged SENT message must not prevent a real inbound message from reaching the worker");
  assert.equal((await db.query("email_messages").collect()).length, 4, "untrusted mismatched bodies are never imported");
  historyWithDeliveryReports = true;
  await sync.handler(ctx);
  await sync.handler(ctx);
  await sync.handler(ctx);
  const report = await db.query("gmail_inbound_quarantine").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", "mail-report")).unique();
  assert.equal(report?.reason, "delivery_status_report", "an automated Gmail delivery-status report must be reviewable");
  assert.equal(report?.threadId, "mail-report-thread");
  assert.equal((await db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `gmail-inbound-review:${mailbox}:mail-report`)).unique())?.title, "Email delivery report needs review");
  assert.equal(await db.query("gmail_inbound_quarantine").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", "out-of-office")).unique(), null);
  assert.equal(inboundCalls, 2, "only the ordinary message is sent to the inbound reply handler");
  const finalConnection = await db.query("gmail_connections").first();
  assert.equal(finalConnection.historyId, "300", "delivery and automatic reply notices do not stall the checkpoint");
  assert.equal((await db.query("email_messages").collect()).length, 4, "reply bodies and delivery reports remain isolated");
  console.log("Gmail SENT worker fetch and atomic reconciliation passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

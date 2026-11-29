const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const connection = load("convex/gmailConnection.ts");
const inbox = load("convex/emailInbox.ts");
const { sync } = load("convex/gmailSync.ts");
const { encryptGmailRefreshToken } = load("shared/gmailOAuth.ts");
const key = Buffer.alloc(32, 9).toString("base64");
Object.assign(process.env, { GMAIL_INBOUND_ENABLED: "true", GOOGLE_OAUTH_CLIENT_ID: "client", GOOGLE_OAUTH_CLIENT_SECRET: "secret", GMAIL_TOKEN_ENCRYPTION_KEY: key, INBOUND_EMAIL_SECRET: "fixture", APP_URL: "https://fixture.invalid" });
delete process.env.GMAIL_SENT_RECONCILIATION_ENABLED;
const ctx = {
  runMutation: async (ref, args) => ({ gmailConnection: connection, emailInbox: inbox })[ref.split(".")[0]][ref.split(".")[1]].handler({ db }, args),
  runQuery: async (ref, args) => connection[ref.split(".")[1]].handler({ db }, args),
};
let inbound = 0, replay = false, missing = false, expired = false;
global.fetch = async url => {
  const target = String(url);
  if (target === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "token", token_type: "Bearer" });
  if (target.includes("/history?")) {
    if (expired && target.includes("startHistoryId=100")) return new Response(null, { status: 404 });
    return Response.json({ history: [{ messagesAdded: (replay ? ["sent-overflow", "sent-trash", "inbound"] : ["sent-overflow", "inbound"]).map(id => ({ message: { id } })) }], historyId: "200" });
  }
  if (target.includes("/messages/sent-overflow?")) return missing ? new Response(null, { status: 404 }) : Response.json({ id: "sent-overflow", labelIds: ["SENT"], payload: {} });
  if (target.includes("/messages/sent-trash?")) return Response.json({ id: "sent-trash", labelIds: ["SENT", "TRASH"], payload: {} });
  if (target.includes("/messages/inbound?")) return Response.json({ id: "inbound", labelIds: ["INBOX"], payload: { headers: [{ name: "From", value: "renter@example.com" }, { name: "To", value: "info@dbcinemarentals.com" }] } });
  if (target === "https://fixture.invalid/api/email/inbound") { inbound++; return Response.json({ ok: true }); }
  throw new Error(`Unexpected URL ${target}`);
};
(async () => {
  const mailbox = "info@dbcinemarentals.com";
  const row = put("gmail_connections", { email: mailbox, encryptedRefreshToken: encryptGmailRefreshToken("refresh-token-fixture", key), historyId: "100", syncGeneration: 0 });
  const counter = put("gmail_sent_staging_counts", { mailbox, count: 10_000 });
  await sync.handler(ctx);
  assert.equal(row.sentDeferredStart, "100");
  await sync.handler(ctx);
  assert.equal(inbound, 1, "disabled reconciliation does not block later inbound mail");
  assert.equal(row.historyId, "200");
  await db.patch(counter._id, { count: 0 });
  replay = true;
  process.env.GMAIL_SENT_RECONCILIATION_ENABLED = "true";
  await sync.handler(ctx);
  assert.equal(row.sentDeferredStart, "100", "partial replay retains the obligation");
  await sync.handler(ctx);
  const trash = await db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", "sent-trash")).unique();
  assert.equal(trash.triageReason, "Gmail message is in spam or trash");
  assert.equal(trash.dueAt, Number.MAX_SAFE_INTEGER);
  await sync.handler(ctx);
  assert.equal(row.sentDeferredStart, undefined, "replay clears only after the page is fully checked");
  const lease = { syncGeneration: 20, syncLeaseUntil: Date.now() + 60_000, sentDeferredStart: "100", sentReplayActive: true, sentReplayLoaded: true, sentReplayPendingIds: [], sentReplayDirty: true };
  await db.patch(row._id, lease);
  assert.equal(await connection.finishSentReplayPage.handler({ db }, { generation: 19, start: "100" }), false);
  assert.equal(await connection.finishSentReplayPage.handler({ db }, { generation: 20, start: "100" }), true);
  assert.equal(row.sentDeferredStart, "100", "overflow during replay forces a fresh pass");
  await db.patch(row._id, { syncLeaseUntil: undefined });
  missing = true;
  await sync.handler(ctx);
  assert.match(row.sentReplayGap, /message sent-overflow unavailable/);
  assert.equal(row.sentDeferredStart, "100");
  assert.deepEqual(row.sentReplayPendingIds, ["sent-overflow", "sent-trash", "inbound"]);
  await db.patch(row._id, { syncRetryAt: 0, sentReplayLoaded: undefined, sentReplayPendingIds: undefined, sentReplayGap: undefined });
  expired = true;
  await sync.handler(ctx);
  assert.match(row.sentReplayGap, /SENT replay gap.*expired/);
  assert.equal(row.sentDeferredStart, "100", "an expired history cursor is never treated as recovered");
  console.log("Gmail overflow history replay, quarantine, leases and unresolved gaps passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

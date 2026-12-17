const assert = require("node:assert/strict");
const { load, db } = require("./lib/rentalTestHarness.cjs");
const connection = load("convex/gmailConnection.ts");
const { sync } = load("convex/gmailSync.ts");
const { encryptGmailRefreshToken } = load("shared/gmailOAuth.ts");
const key = Buffer.alloc(32, 8).toString("base64");
Object.assign(process.env, { GMAIL_INBOUND_ENABLED: "true", GMAIL_HISTORY_RECOVERY_ENABLED: "true", GOOGLE_OAUTH_CLIENT_ID: "client", GOOGLE_OAUTH_CLIENT_SECRET: "secret", GMAIL_TOKEN_ENCRYPTION_KEY: key, INBOUND_EMAIL_SECRET: "secret", APP_URL: "https://example.invalid" });
const ctx = { runMutation: async (ref, args) => connection[ref.split(".")[1]].handler({ db, scheduler: { runAfter: async () => {} } }, args), runQuery: async (ref, args) => connection[ref.split(".")[1]].handler({ db }, args) };
let deliveries = [], failFirst = true, historyExpired = false, deletedDuringBackfill = false, headerCase = false;
global.fetch = async (url, options = {}) => {
  const target = String(url);
  if (target === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "token", token_type: "Bearer" });
  if (target.endsWith("/profile")) return Response.json({ historyId: "500" });
  if (target.includes("/history?")) return historyExpired ? new Response("", { status: 404 }) : Response.json(headerCase ? {
    historyId: "501",
    history: [{ messagesAdded: [{ message: { id: "invalid" } }, { message: { id: "next" } }] }],
  } : { historyId: "501" });
  if (target.includes("/messages?")) return target.includes("pageToken=next") ? Response.json({ messages: [{ id: "two" }] }) : Response.json({ messages: [{ id: "one" }], nextPageToken: "next" });
  if (target.includes("/messages/")) {
    if (headerCase) {
      const id = target.includes("/invalid?") ? "invalid" : "next";
      return Response.json({ id, threadId: `thread-${id}`, labelIds: ["INBOX"], payload: {
        mimeType: "text/plain", headers: [{ name: "From", value: "renter@example.invalid" }, { name: "To", value: "info@dbcinemarentals.com" },
          ...(id === "invalid" ? [{ name: "In-Reply-To", value: "<" + "t".repeat(512) + "@example.invalid>" }] : [])],
        body: { data: Buffer.from("New enquiry").toString("base64url") },
      } });
    }
    const id = target.includes("/one?") ? "one" : "two";
    if (deletedDuringBackfill && id === "two") return new Response("", { status: 404 });
    return Response.json({ id, threadId: `thread-${id}`, labelIds: ["INBOX"], payload: { mimeType: "text/plain", headers: [{ name: "From", value: "renter@example.invalid" }, { name: "To", value: "info@dbcinemarentals.com" }], body: { data: Buffer.from("A past enquiry").toString("base64url") } } });
  }
  assert.equal(target, "https://example.invalid/api/email/inbound");
  const message = JSON.parse(options.body).message;
  if (!headerCase) assert.equal(message.noAutoReply, true, "historical messages must never trigger Gaffer replies");
  if (message.providerId === "gmail:invalid" && message.inReplyTo.length > 512) return new Response("", { status: 400 });
  deliveries.push(message.providerId);
  if (failFirst) { failFirst = false; return new Response("", { status: 503 }); }
  return new Response("", { status: 200 });
};
(async () => {
  await connection.completeOAuth.handler({ db }, { secret: "secret", email: "info@dbcinemarentals.com", encryptedRefreshToken: encryptGmailRefreshToken("test-refresh-token-123456789", key), historyId: "100", senderAliasEmail: "info@dbcinemarentals.com", senderAliasVerifiedAt: Date.now() });
  await assert.rejects(() => sync.handler(ctx), /Gaffer did not complete/);
  const row = await connection.getForWorker.handler({ db });
  assert.equal(row.historyId, "100");
  assert.deepEqual(row.backfillPendingMessageIds, ["one"]);
  await db.patch(row._id, { syncRetryAt: 0 });
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(row.historyId, "100");
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(row.historyId, "500", "history starts at the checkpoint from before the scan");
  assert.ok(row.lastCompletedInboundSyncAt > 0, "Only finishing the complete backfill establishes the last completed sync");
  assert.equal(row.backfillRequired, undefined);
  assert.deepEqual(deliveries, ["gmail:one", "gmail:one", "gmail:two"]);
  historyExpired = true;
  await assert.rejects(() => sync.handler(ctx), /History checkpoint expired/);
  await db.patch(row._id, { syncRetryAt: 0 });
  await sync.handler(ctx);
  assert.equal(row.backfillRequired, true);
  deletedDuringBackfill = true;
  await sync.handler(ctx);
  assert.equal(row.historyId, "500", "expired checkpoints recover from a fresh pre-scan checkpoint");
  assert.equal(deliveries.at(-1), "gmail:one", "Deleted messages are skipped during backfill");
  historyExpired = false;
  headerCase = true;
  assert.equal((await sync.handler(ctx)).synced, 1, "An invalid reply header is set aside without stalling the inbox");
  assert.equal(deliveries.includes("gmail:invalid"), false, "Never route a malformed reply as a new conversation");
  const review = await db.query("gmail_inbound_quarantine").withIndex("by_mailbox_message", q => q.eq("mailbox", "info@dbcinemarentals.com").eq("messageId", "invalid")).unique();
  assert.equal(review?.reason, "invalid_thread_headers");
  assert.equal((await sync.handler(ctx)).synced, 1);
  assert.equal(deliveries.at(-1), "gmail:next");
  assert.equal(row.historyId, "501", "The next valid message and checkpoint still complete");
  console.log("Gmail backfill paging and retry tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

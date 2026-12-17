const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const ledger = load("convex/gmailSendAttempts.ts");
const { dispatchGmailOnce } = load("convex/lib/gmailDispatch.ts");
const ctx = { db };
const connection = put("gmail_connections", { email: "info@dbcinemarentals.com" });
const connections = load("convex/gmailConnection.ts");
const payloadDigest = "b".repeat(64), owner = "c".repeat(64);
const wrap = (keyDigest, overrides = {}) => ({
  keyDigest, payloadDigest, owner,
  claim: args => ledger.claim.handler(ctx, args),
  prepare: async messageId => ({ messageId }),
  beginDispatch: args => ledger.beginDispatch.handler(ctx, args),
  failBeforeDispatch: args => ledger.failBeforeDispatch.handler(ctx, args),
  send: async () => ({ providerMessageId: "receipt", providerThreadId: "thread" }),
  finish: args => ledger.finish.handler(ctx, args),
  ...overrides,
});

(async () => {
  let calls = 0;
  const accepted = wrap("a".repeat(64), { send: async () => { calls++; return { providerMessageId: "receipt", providerThreadId: "thread" }; } });
  assert.equal((await dispatchGmailOnce(accepted)).status, "accepted");
  assert.equal((await dispatchGmailOnce(accepted)).providerThreadId, "thread");
  assert.equal(calls, 1);
  await assert.rejects(() => dispatchGmailOnce({ ...accepted, payloadDigest: "f".repeat(64) }), /payload mismatch/);
  const lost = wrap("d".repeat(64), { send: async () => { calls++; throw new Error("response lost"); } });
  assert.equal((await dispatchGmailOnce(lost)).status, "uncertain");
  assert.equal((await dispatchGmailOnce(lost)).status, "uncertain");
  assert.equal(calls, 2);
  const noReceipt = wrap("e".repeat(64), { send: async () => ({ providerMessageId: "" }) });
  assert.equal((await dispatchGmailOnce(noReceipt)).status, "uncertain");
  assert.equal((await dispatchGmailOnce(noReceipt)).status, "uncertain");
  const writeFailure = wrap("f".repeat(64), { finish: async () => { throw new Error("lost state write"); } });
  assert.equal((await dispatchGmailOnce(writeFailure)).status, "uncertain");
  assert.equal((await dispatchGmailOnce(writeFailure)).status, "busy");
  const preparation = wrap("1".repeat(64), { prepare: async () => { throw new Error("offline"); } });
  assert.equal((await dispatchGmailOnce(preparation)).status, "failed_before_dispatch");
  assert.equal((await dispatchGmailOnce(wrap("1".repeat(64)))).status, "accepted");
  const stale = wrap("2".repeat(64), { beginDispatch: async () => false, send: async () => { throw new Error("must not send"); } });
  assert.equal((await dispatchGmailOnce(stale)).status, "uncertain");
  const interrupted = wrap("3".repeat(64), { prepare: async () => { await connections.beginDisconnect.handler(ctx, {}); return {}; }, send: async () => { throw new Error("disconnected mailbox must not send"); } });
  assert.equal((await dispatchGmailOnce(interrupted)).status, "uncertain", "disconnect during preparation fences the dispatch");
  await db.patch(connection._id, { disconnectGeneration: undefined });
  const cancelledDisconnect = wrap("6".repeat(64), { prepare: async () => { const generation = await connections.beginDisconnect.handler(ctx, {}); await connections.clearDisconnect.handler(ctx, { generation }); return {}; }, send: async () => { throw new Error("pre-disconnect credentials must not send"); } });
  assert.equal((await dispatchGmailOnce(cancelledDisconnect)).status, "uncertain", "a failed disconnect still invalidates an earlier preparation");
  process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
  const replaced = wrap("4".repeat(64), { prepare: async () => { await connections.completeOAuth.handler(ctx, { secret: "fixture-secret", email: connection.email, encryptedRefreshToken: `v1.${"a".repeat(16)}.${"a".repeat(22)}.${"a".repeat(20)}`, historyId: "100", senderAliasEmail: "info@dbcinemarentals.com", senderAliasVerifiedAt: Date.now() }); return {}; }, send: async () => { throw new Error("old credentials must not send"); } });
  assert.equal((await dispatchGmailOnce(replaced)).status, "uncertain", "replaced credentials fence the old preparation");
  const removed = wrap("5".repeat(64), { prepare: async () => { await db.delete(connection._id); put("gmail_connections", { email: connection.email }); return {}; }, send: async () => { throw new Error("reconnected mailbox must not send old preparation"); } });
  assert.equal((await dispatchGmailOnce(removed)).status, "uncertain", "reconnect cannot reuse the previous connection identity");
  assert.equal((await dispatchGmailOnce(lost)).status, "uncertain", "disconnect and reconnect never replay an ambiguous provider send");
  let inflightCalls = 0;
  const inflight = wrap("7".repeat(64), { send: async () => { inflightCalls++; await connections.beginDisconnect.handler(ctx, {}); throw new Error("provider outcome lost during disconnect"); } });
  assert.equal((await dispatchGmailOnce(inflight)).status, "uncertain");
  const currentConnection = await db.query("gmail_connections").first();
  await db.delete(currentConnection._id);
  put("gmail_connections", { email: connection.email });
  assert.equal((await dispatchGmailOnce(inflight)).status, "uncertain");
  assert.equal(inflightCalls, 1, "an in-flight unknown result is not replayed after reconnect");
  console.log("Gmail dispatch safety synthetic tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

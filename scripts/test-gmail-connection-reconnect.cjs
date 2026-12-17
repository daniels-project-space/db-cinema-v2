const assert = require("node:assert/strict");
const { load, db } = require("./lib/rentalTestHarness.cjs");
const { completeOAuth, getForWorker, claimSync, acknowledgeSyncMessage, finishSync, status } = load("convex/gmailConnection.ts");
const sendAttempts = load("convex/gmailSendAttempts.ts");
const { isBusinessGmailAccountEmail } = load("shared/businessGmailAddress.ts");
process.env.INBOUND_EMAIL_SECRET = "test-secret";
const ctx = { db };
const encrypted = `v1.${"a".repeat(16)}.${"b".repeat(22)}.${"c".repeat(24)}`;

(async () => {
  const input = { secret: "test-secret", email: "info@dbcinemarentals.com", encryptedRefreshToken: encrypted, historyId: "101", senderAliasEmail: "info@dbcinemarentals.com", senderAliasVerifiedAt: Date.now() };
  assert.equal(isBusinessGmailAccountEmail(input.email), true, "the business Gmail login is recognized separately from its public From alias");
  assert.equal(isBusinessGmailAccountEmail("dbcinemarentals@gmail.com"), true, "the business Gmail login is accepted");
  assert.equal(isBusinessGmailAccountEmail("info@dbcinemarentals.com"), true, "the existing dedicated mailbox remains accepted during migration");
  assert.equal(isBusinessGmailAccountEmail("daniel@example.invalid"), false, "personal Gmail accounts are not accepted as the business mailbox");
  await assert.rejects(() => completeOAuth.handler(ctx, { ...input, secret: "wrong" }), /unauthorized/);
  await assert.rejects(() => completeOAuth.handler(ctx, { ...input, email: "other@example.invalid" }), /Only the DB Cinema/);
  await assert.rejects(() => completeOAuth.handler(ctx, { ...input, senderAliasEmail: "wrong@example.invalid" }), /Verify the info@dbcinemarentals\.com/);
  await completeOAuth.handler(ctx, input);
  const row = await getForWorker.handler(ctx, {});
  const outboundEnv = {
    ADMIN_TOKEN: "mailbox-status-admin",
    GOOGLE_OAUTH_CLIENT_ID: "fixture-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "fixture-secret",
    GMAIL_OUTBOUND_ENABLED: "true",
    GMAIL_TRANSACTIONAL_ENABLED: "true",
    GMAIL_INBOUND_ENABLED: "true",
    GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    GMAIL_DELIVERY_FINGERPRINT_KEY: Buffer.alloc(32, 2).toString("base64"),
  };
  const before = Object.fromEntries(Object.keys(outboundEnv).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, outboundEnv);
    const readStatus = token => status.handler(ctx, { token });
    const ready = await readStatus(outboundEnv.ADMIN_TOKEN);
    assert.equal(ready.gmailSendReady, true);
    assert.equal(ready.outboundConfigured, true);
    assert.equal(ready.inboundSyncConfigured, true);
    assert(!JSON.stringify(ready).includes(encrypted), "The mailbox status never exposes the stored credential.");
    delete process.env.GMAIL_DELIVERY_FINGERPRINT_KEY;
    const incomplete = await readStatus(outboundEnv.ADMIN_TOKEN);
    assert.equal(incomplete.senderAliasVerified, true);
    assert.equal(incomplete.outboundConfigured, true);
    assert.equal(incomplete.gmailSendReady, false);
    process.env.GMAIL_OUTBOUND_ENABLED = "false";
    const off = await readStatus(outboundEnv.ADMIN_TOKEN);
    assert.equal(off.outboundConfigured, false);
    assert.equal(off.gmailSendReady, false);
    assert.equal(off.inboundSyncConfigured, true);
    Object.assign(process.env, outboundEnv);
    const unauthorized = await readStatus("wrong-token");
    assert.equal(unauthorized.authorized, false);
    assert.equal(unauthorized.gmailSendReady, false);
    assert.equal(unauthorized.outboundConfigured, false);
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  await db.patch(row._id, {
    credentialGeneration: 3, syncGeneration: 7, syncLeaseUntil: Date.now() + 60_000,
    syncPendingMessageIds: ["pending"], syncStartHistoryId: "101", syncPageToken: "sync-page",
    syncTargetHistoryId: "110", lastSyncAt: 123, lastCompletedInboundSyncAt: 123, lastSyncError: "History checkpoint expired",
    syncFailures: 4, syncRetryAt: Date.now() + 60 * 60_000, backfillRequired: true, backfillHistoryId: "102",
    backfillPageToken: "backfill-page", backfillPendingMessageIds: ["historic-pending"],
    sentDeferredStart: "90", sentReplayActive: true, sentReplayDirty: true, sentReplayLoaded: true,
    sentReplayPageToken: "sent-page", sentReplayPendingIds: ["sent-pending"], sentReplayGap: "old gap", inboundHistoryGap: true,
  });
  // Reauthorizing the same mailbox rotates credentials but keeps that
  // mailbox's checkpoint and incomplete page intact.
  await completeOAuth.handler(ctx, { ...input, historyId: "999" });
  const reconnected = await getForWorker.handler(ctx, {});
  assert.equal(reconnected.historyId, "101");
  assert.equal(reconnected.senderAliasEmail, "info@dbcinemarentals.com");
  assert.equal(reconnected.senderAliasVerifiedAt, input.senderAliasVerifiedAt);
  assert.deepEqual(reconnected.syncPendingMessageIds, ["pending"]);
  assert.equal(reconnected.lastSyncError, "History checkpoint expired");
  assert.equal(reconnected.lastCompletedInboundSyncAt, 123);
  assert.equal(reconnected.syncGeneration, 8);
  assert.equal(reconnected.credentialGeneration, 4);
  assert.equal(reconnected.syncLeaseUntil, undefined, "same-account reconnect fences an in-flight sync lease");
  assert.equal(reconnected.syncRetryAt, undefined, "Fresh consent lets the new worker retry immediately");
  assert.equal(reconnected.syncFailures, undefined, "New credentials start a fresh retry counter");

  const attempt = await sendAttempts.claim.handler(ctx, { keyDigest: "a".repeat(64), payloadDigest: "b".repeat(64), owner: "c".repeat(64) });
  assert.equal(attempt.status, "claimed");
  assert.equal(await sendAttempts.beginDispatch.handler(ctx, { id: attempt.id, generation: attempt.generation, owner: "c".repeat(64) }), true);

  // The stale-history error is preserved on same-account reconnect, but clear
  // it here so we can hold a live worker lease across the account switch.
  await db.patch(row._id, { lastSyncError: undefined, syncRetryAt: undefined });
  const oldSync = await claimSync.handler(ctx, {});
  assert.ok(oldSync, "The old mailbox worker can claim before the switch");
  const switched = await completeOAuth.handler(ctx, { ...input, email: "dbcinemarentals@gmail.com", historyId: "1000" });
  assert.equal(switched.ok, true);
  const business = await getForWorker.handler(ctx, {});
  assert.equal(business.lastCompletedInboundSyncAt, undefined, "The completion time belongs to the mailbox that synced");
  assert.equal(business.email, "dbcinemarentals@gmail.com");
  assert.equal(business.historyId, "1000", "A mailbox switch starts from the OAuth callback checkpoint");
  assert.equal(business.backfillRequired, true, "The new mailbox starts a clean backfill");
  assert.equal(business.syncGeneration, oldSync.generation + 1, "A mailbox switch fences the prior active sync worker");
  assert.equal(business.credentialGeneration, 5);
  for (const field of ["lastSyncAt", "lastSyncError", "syncLeaseUntil", "syncStartHistoryId", "syncPageToken", "syncPendingMessageIds", "syncTargetHistoryId", "syncFailures", "syncRetryAt", "backfillHistoryId", "backfillPageToken", "backfillPendingMessageIds", "sentDeferredStart", "sentReplayActive", "sentReplayDirty", "sentReplayLoaded", "sentReplayPageToken", "sentReplayPendingIds", "sentReplayGap", "inboundHistoryGap", "disconnectLeaseUntil"]) {
    assert.equal(business[field], undefined, `Switching mailboxes clears old ${field}`);
  }
  const debt = await db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", "info@dbcinemarentals.com")).unique();
  assert.equal(debt.historyId, "101", "The former mailbox checkpoint is parked under its own normalized address");
  assert.deepEqual(debt.syncPendingMessageIds, ["pending"]);
  assert.equal(debt.syncPageToken, "sync-page");
  assert.deepEqual(debt.pendingIds, ["sent-pending"]);
  assert.equal(debt.inboundHistoryGap, true);

  assert.equal(await acknowledgeSyncMessage.handler(ctx, { generation: oldSync.generation, messageId: "pending" }), false);
  assert.equal(await finishSync.handler(ctx, { generation: oldSync.generation, historyId: "999" }), false);
  assert.equal(await sendAttempts.finish.handler(ctx, { id: attempt.id, generation: attempt.generation, owner: "c".repeat(64), outcome: "accepted", providerMessageId: "message-old-mailbox" }), false, "A Gmail send lease from the old credential generation cannot finish against the newly connected account");
  const durableAttempt = await db.get(attempt.id);
  assert.equal(durableAttempt.state, "dispatching", "The old provider outcome stays unresolved instead of being falsely attached to the new account");

  // Reauthorizing the active new mailbox preserves its own callback cursor.
  await completeOAuth.handler(ctx, { ...input, email: "dbcinemarentals@gmail.com", historyId: "2000" });
  const sameBusiness = await getForWorker.handler(ctx, {});
  assert.equal(sameBusiness.historyId, "1000");
  assert.equal(sameBusiness.backfillRequired, true);
  const second = await claimSync.handler(ctx, {});
  assert.equal(await acknowledgeSyncMessage.handler(ctx, { generation: second.generation, messageId: "fresh-message" }), true);

  // Switching away and back restores each mailbox's own unfinished work.
  await db.patch(row._id, { historyId: "1001", sentDeferredStart: "950", sentReplayActive: true, sentReplayPageToken: "gmail-sent-page", sentReplayPendingIds: ["gmail-pending"] });
  await completeOAuth.handler(ctx, { ...input, email: "info@dbcinemarentals.com", historyId: "3000" });
  const restoredOld = await getForWorker.handler(ctx, {});
  assert.equal(restoredOld.email, "info@dbcinemarentals.com");
  assert.equal(restoredOld.historyId, "101", "Reconnecting a mailbox with saved debt resumes its own checkpoint");
  assert.deepEqual(restoredOld.syncPendingMessageIds, ["pending"]);
  assert.equal(restoredOld.syncPageToken, "sync-page");
  assert.equal(restoredOld.sentDeferredStart, "90");
  assert.deepEqual(restoredOld.sentReplayPendingIds, ["sent-pending"]);
  assert.equal(await db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", "info@dbcinemarentals.com")).unique(), null, "Restored debt is consumed exactly once");
  const newDebt = await db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", "dbcinemarentals@gmail.com")).unique();
  assert.equal(newDebt.historyId, "1001");
  assert.equal(newDebt.start, "950");
  assert.deepEqual(newDebt.pendingIds, ["gmail-pending"]);

  await completeOAuth.handler(ctx, { ...input, email: "dbcinemarentals@gmail.com", historyId: "4000" });
  const restoredBusiness = await getForWorker.handler(ctx, {});
  assert.equal(restoredBusiness.email, "dbcinemarentals@gmail.com");
  assert.equal(restoredBusiness.historyId, "1001");
  assert.equal(restoredBusiness.sentDeferredStart, "950");
  assert.equal(restoredBusiness.sentReplayPageToken, "gmail-sent-page");
  assert.deepEqual(restoredBusiness.sentReplayPendingIds, ["gmail-pending"]);
  assert.equal(await db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", "dbcinemarentals@gmail.com")).unique(), null, "The second mailbox debt is also restored exactly once");
  console.log("Gmail reconnect checkpoint and authorization tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

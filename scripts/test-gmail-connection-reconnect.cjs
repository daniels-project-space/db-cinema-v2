const assert = require("node:assert/strict");
const { load, db } = require("./lib/rentalTestHarness.cjs");
const { completeOAuth, getForWorker, claimSync, acknowledgeSyncMessage, finishSync } = load("convex/gmailConnection.ts");
process.env.INBOUND_EMAIL_SECRET = "test-secret";
const ctx = { db };
const encrypted = `v1.${"a".repeat(16)}.${"b".repeat(22)}.${"c".repeat(24)}`;

(async () => {
  const input = { secret: "test-secret", email: "info@dbcinemarentals.com", encryptedRefreshToken: encrypted, historyId: "101" };
  await assert.rejects(() => completeOAuth.handler(ctx, { ...input, secret: "wrong" }), /unauthorized/);
  await assert.rejects(() => completeOAuth.handler(ctx, { ...input, email: "other@example.invalid" }), /Only the DB Cinema/);
  await completeOAuth.handler(ctx, input);
  const row = await getForWorker.handler(ctx, {});
  await db.patch(row._id, { syncPendingMessageIds: ["pending"], syncStartHistoryId: "101", lastSyncError: "History checkpoint expired" });
  await completeOAuth.handler(ctx, { ...input, historyId: "999" });
  const reconnected = await getForWorker.handler(ctx, {});
  assert.equal(reconnected.historyId, "101");
  assert.deepEqual(reconnected.syncPendingMessageIds, ["pending"]);
  assert.equal(reconnected.lastSyncError, "History checkpoint expired");
  await db.patch(row._id, { lastSyncError: undefined });
  const first = await claimSync.handler(ctx, {});
  await db.patch(row._id, { syncLeaseUntil: 0 });
  const second = await claimSync.handler(ctx, {});
  assert.equal(await acknowledgeSyncMessage.handler(ctx, { generation: first.generation, messageId: "pending" }), false);
  assert.equal(await finishSync.handler(ctx, { generation: first.generation, historyId: "999" }), false);
  assert.equal(await acknowledgeSyncMessage.handler(ctx, { generation: second.generation, messageId: "pending" }), true);
  console.log("Gmail reconnect checkpoint and authorization tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

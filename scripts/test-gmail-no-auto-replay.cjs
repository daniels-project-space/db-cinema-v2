const assert = require("node:assert/strict");
const { load, db, put, docs, setMock } = require("./lib/rentalTestHarness.cjs");
setMock("./lib/rentalChat", { accountForToken: async () => null, rentalThread: async () => null, postRentalMessage: async () => "message:fixture" });
process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
const inbox = load("convex/emailInbox.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const row = put("gmail_connections", { email: "info@dbcinemarentals.com", syncGeneration: 3, syncLeaseUntil: Date.now() + 60_000 });
const base = { secret: "fixture-secret", references: [], from: "renter@example.invalid", to: row.email, subject: "Rental", text: "Please help" };

(async () => {
  for (const scenario of [{ id: "historical", historical: true }, { id: "incomplete", historical: false, noAutoReply: true }]) {
    await db.patch(row._id, { syncPendingMessageIds: scenario.historical ? [] : [scenario.id], backfillPendingMessageIds: scenario.historical ? [scenario.id] : [] });
    const initial = await inbox.ingest.handler(ctx, { ...base, providerId: `gmail:${scenario.id}`, gmailLease: { generation: 3, historical: scenario.historical }, ...(scenario.noAutoReply ? { noAutoReply: true } : {}) });
    assert.equal(docs.get(initial.inboundId).noAutoReply, true, "suppression is persisted when the message first enters the inbox");
    await db.patch(row._id, { syncPendingMessageIds: [scenario.id], backfillPendingMessageIds: [] });
    const replay = await inbox.ingest.handler(ctx, { ...base, providerId: `gmail:${scenario.id}`, gmailLease: { generation: 3, historical: false } });
    assert.equal(replay.duplicate, true);
    assert.equal((await inbox.claimInbound.handler(ctx, { secret: base.secret, inboundId: replay.inboundId, humanRequested: false, gmailLease: { generation: 3, historical: false } })).state, "done", "live replay cannot claim a suppressed message for auto reply");
  }
  await db.patch(row._id, { syncPendingMessageIds: ["new-live"] });
  const live = await inbox.ingest.handler(ctx, { ...base, providerId: "gmail:new-live", gmailLease: { generation: 3, historical: false } });
  assert.equal(docs.get(live.inboundId).noAutoReply, false, "new live messages record provenance atomically");
  await inbox.ingest.handler(ctx, { ...base, providerId: "gmail:new-live", gmailLease: { generation: 3, historical: false } });
  assert.equal((await inbox.claimInbound.handler(ctx, { secret: base.secret, inboundId: live.inboundId, humanRequested: false, gmailLease: { generation: 3, historical: false } })).state, "claimed", "an interrupted new live ingest remains retryable");
  for (const state of ["received", "failed", "processing", "replied", "uncertain"]) {
    const id = `legacy-${state}`;
    const thread = put("email_threads", { email: base.from, subject: base.subject, status: "open", createdAt: 1, updatedAt: 1, lastAt: 1, lastDirection: "in", lastText: base.text, unreadOwner: 1 });
    const old = put("email_messages", { threadId: thread._id, direction: "in", sender: base.from, recipient: base.to, subject: base.subject, text: base.text, at: 1, providerId: `gmail:${id}`, state, humanRequested: false, ...(state === "processing" ? { leaseUntil: 1 } : {}) });
    await db.patch(row._id, { syncPendingMessageIds: [id] });
    const replay = await inbox.ingest.handler(ctx, { ...base, providerId: `gmail:${id}`, gmailLease: { generation: 3, historical: false } });
    assert.equal(replay.duplicate, true);
    if (["received", "failed", "processing"].includes(state)) {
      assert.equal(old.state, "handoff", "legacy messages of uncertain provenance require review");
      assert.equal(old.noAutoReply, true);
      const notifications = await db.query("admin_notifications").collect();
      assert(notifications.some(notification => notification.emailThreadId === thread._id && notification.eventKey === `gmail-legacy-review:${old._id}`), "the owner can navigate to the review");
      assert.equal(thread.status, "open", "reviewing one legacy message does not block future thread replies");
    } else {
      assert.equal(old.state, state, "completed and uncertain deliveries are unchanged");
      assert.equal(old.noAutoReply, undefined);
    }
  }
  const activeThread = put("email_threads", { email: base.from, subject: base.subject, status: "open", createdAt: 1, updatedAt: 1, lastAt: 1, lastDirection: "in", lastText: base.text, unreadOwner: 1 });
  const active = put("email_messages", { threadId: activeThread._id, direction: "in", sender: base.from, recipient: base.to, subject: base.subject, text: base.text, at: 1, providerId: "gmail:legacy-active", state: "processing", leaseUntil: Date.now() + 30_000, humanRequested: false });
  await db.patch(row._id, { syncPendingMessageIds: ["legacy-active"] });
  await inbox.ingest.handler(ctx, { ...base, providerId: "gmail:legacy-active", gmailLease: { generation: 3, historical: false } });
  assert.equal(active.state, "processing", "an active legacy claim is never interrupted");
  assert.equal((await inbox.claimInbound.handler(ctx, { secret: base.secret, inboundId: active._id, humanRequested: false, gmailLease: { generation: 3, historical: false } })).state, "busy");
  console.log("PASS Gmail historical and incomplete replay suppression");
})().catch(error => { console.error(error); process.exitCode = 1; });

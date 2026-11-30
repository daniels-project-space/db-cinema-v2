const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
setMock("./lib/rentalChat", { accountForToken: async () => null, rentalThread: async () => null, postRentalMessage: async () => "message:fixture" });
Object.assign(process.env, { INBOUND_EMAIL_SECRET: "lease-secret", INBOUND_REPLY_ADDRESS: "support@inbound.example.invalid", RESEND_API_KEY: "test-key", RESEND_FROM: "DB Cinema <bookings@dbcinemarentals.com>" });
const inbox = load("convex/emailInbox.ts");
const connection = put("gmail_connections", { email: "info@dbcinemarentals.com", syncGeneration: 1, syncLeaseUntil: Date.now() + 600_000, syncPendingMessageIds: ["mail-1"] });
const thread = put("email_threads", { email: "renter@example.invalid", subject: "Rental", replyKey: "a".repeat(24), status: "open" });
const inbound = put("email_messages", { threadId: thread._id, direction: "in", sender: thread.email, recipient: connection.email, subject: "Rental", text: "Hello", at: Date.now(), providerId: "gmail:mail-1", state: "processing", leaseUntil: Date.now() + 120_000, humanRequested: false });
const lease = generation => ({ generation, historical: false });
let phase = "before", sends = 0;
const context = {
  runQuery: async (_ref, args) => {
    if (phase === "before") await db.patch(connection._id, { syncGeneration: 2 });
    return inbox.automaticReplyDispatchSafe.handler({ db }, args);
  },
  runMutation: async (ref, args) => inbox[String(ref).split(".").at(-1)].handler({ db }, args),
  runAction: async () => {
    sends++;
    if (phase === "during") await db.patch(connection._id, { syncGeneration: 3 });
    if (phase === "ambiguous") return { sent: false, ambiguous: true };
    return { sent: true, messageId: "<sent@example.invalid>" };
  },
};
const send = generation => inbox.sendAssistantReply.handler(context, { secret: "lease-secret", threadId: thread._id, inboundId: inbound._id, text: "Hello there", humanRequested: false, gmailLease: lease(generation) });

(async () => {
  await assert.rejects(() => send(1), /handover access changed/);
  assert.equal(sends, 0);
  const outbox = await db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", "out:email-auto:gmail:mail-1")).first();
  assert.equal(outbox.state, "failed", "a definitely-unsent reply is retryable");
  assert.match(outbox.error, /^Safe retry before provider handoff:/);
  const oldToken = "a".repeat(24);
  await db.patch(outbox._id, { state: "processing", automaticReplyClaimToken: "b".repeat(24) });
  assert.equal(await inbox.cancelGmailReplyBeforeDispatch.handler({ db }, { threadId: thread._id, inboundId: inbound._id, outboundId: outbox._id, claimToken: oldToken }), false);
  assert.equal(outbox.state, "processing", "a stale worker cannot cancel a newer claim");
  assert.equal(await inbox.automaticReplyDispatchSafe.handler({ db }, { threadId: thread._id, inboundId: inbound._id, outboundId: outbox._id, text: outbox.text, gmailLease: lease(2), claimToken: oldToken }), false);
  assert.equal((await inbox.markAutomaticReplyUncertain.handler({ db }, { threadId: thread._id, inboundId: inbound._id, outboundId: outbox._id, error: "old send", claimToken: oldToken })).state, "stale");
  await assert.rejects(() => inbox.finishAutomaticReply.handler({ db }, { threadId: thread._id, inboundId: inbound._id, outboundId: outbox._id, text: outbox.text, humanRequested: false, claimToken: oldToken }), /claim changed/);
  assert.equal(outbox.state, "processing", "stale provider outcomes cannot overwrite a newer claim");
  await db.patch(outbox._id, { state: "failed", automaticReplyClaimToken: undefined });
  phase = "during";
  assert.equal((await send(2)).ok, true, "a provider-accepted send is finalized even after the sync lease changes");
  assert.equal(sends, 1);
  assert.equal(outbox.state, "sent");
  assert.equal((await send(3)).duplicate, true);
  assert.equal(sends, 1, "replay after provider acceptance cannot send twice");
  const uncertainThread = put("email_threads", { email: "another@example.invalid", subject: "Rental", replyKey: "b".repeat(24), status: "open" });
  const uncertainInbound = put("email_messages", { threadId: uncertainThread._id, direction: "in", sender: uncertainThread.email, recipient: connection.email, subject: "Rental", text: "Hello", at: Date.now(), providerId: "gmail:mail-2", state: "processing", leaseUntil: Date.now() + 120_000, humanRequested: false });
  await db.patch(connection._id, { syncPendingMessageIds: ["mail-2"] });
  phase = "ambiguous";
  const uncertainArgs = { secret: "lease-secret", threadId: uncertainThread._id, inboundId: uncertainInbound._id, text: "Hello", humanRequested: false, gmailLease: lease(3) };
  assert.equal((await inbox.sendAssistantReply.handler(context, uncertainArgs)).uncertain, true);
  assert.equal((await inbox.sendAssistantReply.handler(context, uncertainArgs)).uncertain, true);
  assert.equal(sends, 2, "an ambiguous provider result remains uncertain and is never resent automatically");
  console.log("Gmail dispatch lease race and replay tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

/** Admin support email uses the same verified-recipient and outbox fences as rental email. */
const assert = require("node:assert/strict");
const { db, docs, load, put, setMock } = require("./lib/rentalTestHarness.cjs");
setMock("./adminAuth", {
  assertAdmin: async (_ctx, token) => { if (token !== "admin") throw Error("unauthorized"); },
  checkAdminToken: token => token === "admin",
});
setMock("./lib/rentalChat", {
  postRentalMessage: async (_ctx, message) => put("messages", { ...message, at: Date.now() })._id,
});
process.env.RESEND_API_KEY = "fixture-only";
process.env.RESEND_FROM = "DB Cinema Rentals <bookings@dbcinemarentals.com>";
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";
process.env.INBOUND_EMAIL_SECRET = "fixture-only-secret";
delete process.env.GMAIL_CHAT_REPLY_ENABLED;
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
const account = put("accounts", {
  email: "renter@example.invalid", normalizedEmail: "renter@example.invalid",
  emailVerifiedAt: Date.now() - 1000, name: "Renter",
});
const inbox = load("convex/emailInbox.ts");
const sent = [];
let changeBeforeDispatch = false;
let failProvider = false;
const ctx = {
  db, scheduler: { runAfter: async () => {} },
  runQuery: async (ref, args) => {
    const name = String(ref).split(".").at(-1);
    if (name === "generalOwnerEmailRecipientCurrent") return inbox[name].handler(ctx, args);
    throw Error("Unexpected query " + ref);
  },
  runMutation: async (ref, args) => {
    const name = String(ref).split(".").at(-1);
    const result = await inbox[name].handler(ctx, args);
    if (name === "reserveOwnerReply" && result.state === "claimed" && changeBeforeDispatch) {
      account.email = "changed@example.invalid";
    }
    return result;
  },
  runAction: async (ref, args) => {
    assert.match(String(ref), /emailMailer\.sendBusinessReply$/);
    assert.equal(await inbox.generalOwnerEmailRecipientCurrent.handler(ctx, {
      ...args.linkedOwnerReply, expectedEmail: args.to, outboundId: args.ownerReplyId,
    }), true, "Recipient must still be verified immediately before transport");
    sent.push(args);
    return failProvider ? { sent: false } : { sent: true, messageId: "<fixture@example.invalid>" };
  },
};
const base = { token: "admin", accountId: account._id, expectedEmail: account.email, text: "How can we help?", replyId: "support-reply-12345678" };
(async () => {
  assert.deepEqual(await inbox.rentalOwnerEmailTarget.handler(ctx, { token: "admin", accountId: account._id }), { email: account.email });
  await assert.rejects(() => inbox.sendSupportOwnerEmail.handler(ctx, { ...base, token: "bad" }), /unauthorized/);
  const first = await inbox.sendSupportOwnerEmail.handler(ctx, base);
  assert.equal(first.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, account.email);
  assert.match(sent[0].text, /Open your conversation: https:\/\/dbcinemarentals\.com\/account\?conversation=general#chat/);
  assert.equal(docs.get(sent[0].ownerReplyId).state, "sent");
  assert.ok(docs.get(sent[0].ownerReplyId).profileMessageId, "Email is mirrored into the support chat");
  assert.equal((await inbox.sendSupportOwnerEmail.handler(ctx, base)).ok, true);
  assert.equal(sent.length, 1, "Retrying the same request cannot send twice");
  assert.equal((await inbox.rentalOwnerEmailReceipt.handler(ctx, { token: "admin", accountId: account._id, replyId: base.replyId })).state, "sent");
  await assert.rejects(() => inbox.sendSupportOwnerEmail.handler(ctx, { ...base, text: "Changed text" }), /same email reply text/);
  changeBeforeDispatch = true;
  const changed = await inbox.sendSupportOwnerEmail.handler(ctx, { ...base, replyId: "support-reply-87654321", text: "Another message" });
  assert.equal(changed.recipientChanged, true);
  assert.equal(sent.length, 1, "Changed address must not be sent to");
  assert.equal(await inbox.rentalOwnerEmailTarget.handler(ctx, { token: "admin", accountId: account._id }), null);
  account.email = base.expectedEmail;
  changeBeforeDispatch = false;
  failProvider = true;
  const failed = await inbox.sendSupportOwnerEmail.handler(ctx, { ...base, replyId: "support-reply-11111111", text: "Retry safely" });
  assert.equal(failed.retryable, true);
  failProvider = false;
  assert.equal((await inbox.sendSupportOwnerEmail.handler(ctx, { ...base, replyId: "support-reply-11111111", text: "Retry safely" })).ok, true);
  assert.equal(sent.length, 3, "A definite rejection can be retried");
  account.blockedAt = Date.now();
  assert.equal(await inbox.rentalOwnerEmailTarget.handler(ctx, { token: "admin", accountId: account._id }), null);
  assert.equal((await inbox.sendSupportOwnerEmail.handler(ctx, { ...base, replyId: "support-reply-22222222" })).recipientChanged, true);
  console.log("Admin support email routing, authorization, deduplication and recovery passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });

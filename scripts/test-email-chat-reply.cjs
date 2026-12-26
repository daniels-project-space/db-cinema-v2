const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { db, docs, load, put: putFixture, setMock } = require("./lib/rentalTestHarness.cjs");
function put(table, data) {
  return putFixture(table, table === "accounts" && typeof data.email === "string" ? { normalizedEmail: data.email.trim().toLowerCase(), ...data } : data);
}
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });

const chatMessages = [];
let adminAllowed = true;
setMock("./adminAuth", {
  assertAdmin: async () => {},
  checkAdminToken: () => adminAllowed,
});
setMock("./lib/rentalChat", {
  postRentalMessage: async (_ctx, message) => {
    const inserted = put("messages", { ...message, at: Date.now(), threadCounted: true });
    chatMessages.push(inserted);
    return inserted._id;
  },
  rentalThread: async () => null,
});
process.env.RESEND_API_KEY = "fixture-resend-key";
process.env.RESEND_FROM = "DB Cinema Rentals <bookings@dbcinemarentals.com>";
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";
process.env.INBOUND_EMAIL_SECRET = "fixture-email-webhook-secret";

const inbox = load("convex/emailInbox.ts");

(async () => {
  let oversizedReplyReachedMutation = false;
  await assert.rejects(() => inbox.sendOwnerReply.handler({
    runMutation: async () => { oversizedReplyReachedMutation = true; },
  }, { token: "admin", threadId: "thread", replyId: "owner-reply-12345678", text: "x".repeat(12_001) }), /12,000 characters or fewer/);
  assert.equal(oversizedReplyReachedMutation, false, "an oversized reply must not be silently truncated or sent");
  const email = "tom@example.com";
  const account = put("accounts", {
    email,
    emailVerifiedAt: Date.now(),
    name: "Tom Wheeler",
  });
  const thread = put("email_threads", {
    email,
    subject: "Rental question",
    replyKey: "abcdef0123456789abcdef01",
    accountId: account._id,
    verifiedRenterEmail: email,
    status: "open",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastAt: Date.now(),
    lastDirection: "in",
    lastText: "Can you confirm the rental?",
    unreadOwner: 1,
  });
  const inbound = put("email_messages", {
    threadId: thread._id,
    direction: "in",
    sender: email,
    recipient: "bookings@dbcinemarentals.com",
    subject: thread.subject,
    text: "Can you confirm the rental?",
    at: Date.now(),
    messageId: "<tom-inbound@example.invalid>",
    references: [],
    state: "received",
    humanRequested: false,
  });
  thread.latestInboundMessageId = inbound._id;
  const sourceChatMessage = put("messages", {
    accountId: account._id,
    sender: "renter",
    text: inbound.text,
    at: inbound.at,
    meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(inbound._id) },
  });
  inbound.profileMessageId = sourceChatMessage._id;

  const sentPayloads = [];
  const providerResponses = [];
  let failFinishOnce = false;
  let afterChatReservation = null;
  const call = async (token, args = {}) => inbox.sendChatOwnerReply.handler({
    runQuery: async (ref, queryArgs) => {
      const name = String(ref).split(".").at(-1);
      if (name === "getForWorker") return null;
      if (name === "chatReplyEmailRouting") return { paused: false, includeChatLink: true };
      if (name === "chatOwnerReplyRecipientCurrent") {
        return inbox[name].handler({ db }, queryArgs);
      }
      throw new Error(`Unexpected query: ${String(ref)}`);
    },
    runMutation: async (ref, mutationArgs) => {
      const name = String(ref).split(".").at(-1);
      if (name === "reserveChatOwnerReply") {
        const claim = await inbox.reserveChatOwnerReply.handler({ db }, mutationArgs);
        if (afterChatReservation && claim.state === "claimed") await afterChatReservation();
        return claim;
      }
      if (name === "finishOwnerReply") {
        if (failFinishOnce) {
          failFinishOnce = false;
          throw new Error("synthetic persistence failure after provider acceptance");
        }
        return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, mutationArgs);
      }
      if (name === "markChatOwnerReplyUncertain") return inbox.markChatOwnerReplyUncertain.handler({ db }, mutationArgs);
      if (name === "markEmailReplyRetryable") return inbox.markEmailReplyRetryable.handler({ db }, mutationArgs);
      if (name === "markSendFailed") return inbox.markSendFailed.handler({ db }, mutationArgs);
      throw new Error(`Unexpected mutation: ${String(ref)}`);
    },
    runAction: async (ref, actionArgs) => {
      assert.match(String(ref), /emailMailer\.sendBusinessReply$/);
      sentPayloads.push(actionArgs);
      return providerResponses.shift() ?? { sent: true, messageId: `<${actionArgs.deliveryKey}@example.invalid>`, resendEmailId: `resend-${sentPayloads.length}` };
    },
  }, {
    token,
    threadId: args.threadId ?? thread._id,
    emailMessageId: args.emailMessageId ?? inbound._id,
    chatMessageId: args.chatMessageId ?? sourceChatMessage._id,
    replyId: args.replyId ?? "12345678-1234-1234-1234-123456789abc",
    text: args.text ?? "Yes, your rental is confirmed.",
    ...(args.forceRepeat ? { forceRepeat: true } : {}),
  });

  const result = await call("admin-token", {});
  assert.deepEqual(result, { ok: true });
  assert.equal(sentPayloads.length, 1, "the combined-chat reply reaches the email provider once");
  assert.deepEqual(await call("admin-token", { replyId: "22345678-1234-1234-1234-123456789abc" }), { ok: false, alreadySent: true }, "a reload with a new request ID must flag the accepted reply rather than silently send or succeed");
  assert.equal(sentPayloads.length, 1, "reloaded chat retry does not call the provider again");
  let inboxProviderCalls = 0;
  const crossSurface = await inbox.sendOwnerReply.handler({
    runMutation: async (ref, args) => {
      const name = String(ref).split('.').at(-1);
      if (name === 'reserveOwnerReply') return inbox.reserveOwnerReply.handler({ db }, args);
      throw Error(`Unexpected mutation ${name}`);
    },
    runAction: async () => { inboxProviderCalls++; throw Error('duplicate must not reach provider'); },
  }, { token: 'admin-token', threadId: thread._id, replyId: 'owner-cross-surface-request-123', text: 'Yes, your rental is confirmed.' });
  assert.deepEqual(crossSurface, { ok: false, alreadySent: true }, "an inbox retry after a chat reply must flag the accepted reply");
  assert.equal(inboxProviderCalls, 0);
  assert.equal(sentPayloads[0].to, email);
  assert.equal(sentPayloads[0].subject, "Re: Rental question");
  assert.equal(sentPayloads[0].inReplyTo, inbound.messageId);
  assert.deepEqual(sentPayloads[0].references, [inbound.messageId], "email replies retain the inbound References chain");
  assert.equal(sentPayloads[0].replyTo, `gaffer+${thread.replyKey}@resend-inbox.example.invalid`, "chat-originated email replies preserve the same private inbox thread");
  assert.match(sentPayloads[0].deliveryKey, /^email-chat:/, "email retries use a stable provider idempotency key");
  assert.doesNotMatch(sentPayloads[0].html, /Open rental conversation/, "general support replies do not guess a rental destination");

  const outbound = [...docs.values()].find(row => row.direction === "out" && row.threadId === thread._id);
  assert.equal(outbound.state, "sent");
  assert.equal(outbound.resendEmailId, "resend-1", "provider receipt IDs are retained for delivery-event reconciliation");
  assert.equal(outbound.chatSender, "owner", "team-originated email outbox rows preserve the correct chat author");
  assert.equal(outbound.bookingId, undefined, "a general-support email reply never acquires a rental association");
  assert.equal(outbound.profileMessageId, chatMessages[0]._id, "the sent reply stores its single mirrored chat message ID");
  assert.equal(chatMessages.length, 1);
  assert.equal(chatMessages[0].sender, "owner");
  assert.equal(chatMessages[0].bookingId, undefined, "the general-support copy remains in general support");
  assert.equal(chatMessages[0].meta.channel, "email");
  assert.equal(chatMessages[0].meta.emailMessageId, String(outbound._id));

  const webhookResult = await inbox.recordResendDeliveryEvent.handler({ db, scheduler: { runAfter: async () => {} } }, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    webhookEventId: "email-chat-reply-delivered-event",
    resendEmailId: outbound.resendEmailId,
    eventType: "delivered",
    recipients: [email],
    from: "bookings@dbcinemarentals.com",
    occurredAt: Date.now(),
  });
  assert.equal(webhookResult.matched, true, "a provider delivery webhook reconciles against the stored receipt ID");
  assert.equal(outbound.recipientDeliveryStatuses[0].status, "delivered");

  const beforeBackfill = [...docs.values()].filter(row => row.accountId === account._id && row.sender).length;
  await inbox.copyVerifiedHistory.handler({ db, scheduler: { runAfter: async () => {} } }, { accountId: account._id, threadId: thread._id, cursor: null });
  const afterBackfill = [...docs.values()].filter(row => row.accountId === account._id && row.sender).length;
  assert.equal(afterBackfill, beforeBackfill, "history backfill does not duplicate the owner reply");

  const duplicate = await call("admin-token", {});
  assert.deepEqual(duplicate, { ok: true, duplicate: true });
  assert.equal(sentPayloads.length, 1, "retries reuse the provider idempotency key");

  const rentalEmail = "rental-owner@example.com";
  const rentalAccount = put("accounts", { email: rentalEmail, emailVerifiedAt: Date.now(), name: "Rental owner" });
  const booking = put("bookings", { _id: "bookings-EMAIL001", accountId: rentalAccount._id, guestEmail: rentalEmail, at: Date.now() });
  const rentalThread = put("email_threads", {
    email: rentalEmail,
    subject: "Rental booking question",
    replyKey: "bcdef0123456789abcdef012",
    accountId: rentalAccount._id,
    bookingId: booking._id,
    verifiedRenterEmail: rentalEmail,
    status: "open",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastAt: Date.now(),
    lastDirection: "in",
    lastText: "Can I collect the camera at 9?",
    unreadOwner: 1,
  });
  const rentalInbound = put("email_messages", {
    threadId: rentalThread._id,
    bookingId: booking._id,
    direction: "in",
    sender: rentalEmail,
    recipient: "bookings@dbcinemarentals.com",
    subject: rentalThread.subject,
    text: "Can I collect the camera at 9?",
    at: Date.now(),
    messageId: "<rental-owner-inbound@example.invalid>",
    references: [],
    state: "received",
    humanRequested: false,
  });
  rentalThread.latestInboundMessageId = rentalInbound._id;
  const rentalChatMessage = put("messages", {
    accountId: rentalAccount._id,
    bookingId: booking._id,
    sender: "renter",
    text: rentalInbound.text,
    at: Date.now() + 10_000,
    meta: { channel: "email", emailThreadId: String(rentalThread._id), emailMessageId: String(rentalInbound._id) },
  });
  rentalInbound.profileMessageId = rentalChatMessage._id;
  const rentalReply = await call("admin-token", {
    threadId: rentalThread._id,
    emailMessageId: rentalInbound._id,
    chatMessageId: rentalChatMessage._id,
    replyId: "32345678-1234-1234-1234-123456789abc",
    text: "Yes, collection at 9 is arranged for this rental.",
  });
  assert.deepEqual(rentalReply, { ok: true });
  assert.equal(sentPayloads.length, 2, "a reply typed in a rental email conversation reaches the provider");
  assert.equal(sentPayloads[1].to, rentalEmail);
  assert.equal(sentPayloads[1].inReplyTo, rentalInbound.messageId);
  assert(sentPayloads[1].html.includes(`href="https://dbcinemarentals.com/account?rental=${booking._id}#chat"`), "a rental email reply contains a working link to that exact rental conversation");
  const rentalOutbound = [...docs.values()].find(row => row.threadId === rentalThread._id && row.direction === "out");
  assert.equal(rentalOutbound.state, "sent");
  assert.equal(rentalOutbound.bookingId, booking._id, "the sent email retains its validated rental association");
  assert.equal(rentalOutbound.chatSender, "owner");
  assert.equal(rentalOutbound.profileMessageId, chatMessages[1]._id, "the renter chat receives exactly one mirror of the sent email");
  assert.equal(chatMessages[1].bookingId, booking._id, "the mirrored owner reply remains in that rental chat");
  assert.equal(chatMessages[1].sender, "owner");

  const changedChatArgs = {
    threadId: rentalThread._id, emailMessageId: rentalInbound._id, chatMessageId: rentalChatMessage._id,
    replyId: "32345678-2234-1234-1234-123456789abc", text: "A second update about collection.",
  };
  const beforeChangedRecipient = sentPayloads.length;
  afterChatReservation = () => db.patch(rentalAccount._id, { email: "replacement@example.invalid" });
  try {
    await assert.rejects(() => call("admin-token", changedChatArgs), error => error.data?.code === "OWNER_EMAIL_RECIPIENT_CHANGED");
  } finally {
    afterChatReservation = null;
    await db.patch(rentalAccount._id, { email: rentalEmail });
  }
  assert.equal(sentPayloads.length, beforeChangedRecipient, "A changed chat email recipient never reaches the provider");
  const changedChatOutbox = [...docs.values()].find(row => row.providerId === `out:email-chat:${rentalThread._id}:${rentalInbound._id}:${changedChatArgs.replyId}`);
  assert.equal(await inbox.chatOwnerReplyRecipientCurrent.handler({ db }, {
    threadId: rentalThread._id, outboundId: changedChatOutbox._id, accountId: rentalAccount._id,
    bookingId: booking._id, expectedEmail: rentalEmail,
    emailMessageId: rentalInbound._id, chatMessageId: rentalChatMessage._id,
  }), false, "A failed outbox cannot pass the current-recipient gate once the address is restored");
  assert.equal(changedChatOutbox.state, "failed");
  assert.equal(changedChatOutbox.leaseUntil, undefined, "A definite preflight failure releases the email claim");

  for (const [channel, replyId] of [["email","32345678-3234-1234-1234-123456789abc"],["chat","32345678-4234-1234-1234-123456789abc"]]) {
    let newerId;
    afterChatReservation = async () => {
      if (channel === "email") {
        const newer = put("email_messages", { threadId:rentalThread._id,bookingId:booking._id,direction:"in",sender:rentalEmail,state:"received",at:Date.now()+1 });
        newerId = newer._id;
        await db.patch(rentalThread._id,{latestInboundMessageId:newerId});
      } else {
        const newer = put("messages", { bookingId:booking._id,accountId:rentalAccount._id,sender:"renter",text:"Please use a later collection time.",at:rentalChatMessage.at+1 });
        newerId = newer._id;
      }
    };
    try {
      await assert.rejects(() => call("admin-token", {...changedChatArgs,replyId,text:`Reply sent before a newer ${channel}`}), error => error.data?.code === "OWNER_EMAIL_RECIPIENT_CHANGED", `A newer ${channel} message invalidates the reply`);
      const stale = [...docs.values()].find(row => row.providerId === `out:email-chat:${rentalThread._id}:${rentalInbound._id}:${replyId}`);
      assert.equal(stale.state,"failed");
      assert.equal(stale.leaseUntil,undefined);
      assert.equal(sentPayloads.length,beforeChangedRecipient,`New ${channel} between claim and dispatch stops the stale provider call`);
    } finally {
      afterChatReservation = null;
      await db.patch(rentalThread._id,{latestInboundMessageId:rentalInbound._id});
      if (newerId) await db.delete(newerId);
    }
  }

  const directEmailReplyId = "42345678-1234-1234-1234-123456789abc";
  const directEmail = await inbox.sendRentalOwnerEmail.handler({
    runQuery: async (ref) => {
      const name = String(ref).split(".").at(-1);
      if (name === "getForWorker") return null;
      if (name === "chatReplyEmailRouting") return { paused: false, includeChatLink: true };
      if (name === "rentalOwnerEmailRecipientCurrent") return true;
      throw new Error(`Unexpected query: ${String(ref)}`);
    },
    runMutation: async (ref, args) => {
      const name = String(ref).split(".").at(-1);
      if (name === "reserveOwnerReply") return inbox.reserveOwnerReply.handler({ db }, args);
      if (name === "finishOwnerReply") return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, args);
      if (name === "markEmailReplyRetryable") return inbox.markEmailReplyRetryable.handler({ db }, args);
      if (name === "markChatOwnerReplyUncertain") return inbox.markChatOwnerReplyUncertain.handler({ db }, args);
      throw new Error(`Unexpected mutation: ${String(ref)}`);
    },
    runAction: async (ref, payload) => {
      assert.match(String(ref), /emailMailer\.sendBusinessReply$/);
      sentPayloads.push(payload);
      return { sent: true, messageId: `<${payload.deliveryKey}@example.invalid>`, resendEmailId: `resend-${sentPayloads.length}` };
    },
  }, {
    token: "admin-token",
    bookingId: booking._id,
    accountId: rentalAccount._id,
    expectedEmail: rentalEmail,
    replyId: directEmailReplyId,
    text: "Your pickup is confirmed for 9am.",
  });
  assert.deepEqual(directEmail, { ok: true, emailThreadId: rentalThread._id }, "the direct email returns its exact stored thread");
  assert.equal(sentPayloads.length, 3, "the direct-email action sends exactly one provider message");
  assert.equal(sentPayloads[2].to, rentalEmail, "the direct-email action targets the renter's verified address");
  assert.equal((sentPayloads[2].html.match(/Open rental conversation/g) ?? []).length, 1, "the direct email includes one conversation CTA");
  assert(sentPayloads[2].html.indexOf("Your pickup is confirmed for 9am.") >= 0 && sentPayloads[2].html.indexOf("Your pickup is confirmed for 9am.") < sentPayloads[2].html.indexOf("Open rental conversation"), "the email preserves the admin's message before appending the rental-chat link");
  assert(sentPayloads[2].html.includes(`href="https://dbcinemarentals.com/account?rental=${booking._id}#chat"`), "the direct email links back to the exact rental conversation");
  assert.equal(sentPayloads[2].text, `Your pickup is confirmed for 9am.\n\nOpen rental conversation: https://dbcinemarentals.com/account?rental=${booking._id}#chat`);
  assert.equal(chatMessages.length, 3, "the direct email is mirrored into the rental chat exactly once");
  assert.equal(chatMessages[2].bookingId, booking._id, "the mirrored message remains attached to its rental");
  assert.equal(chatMessages[2].text, "Your pickup is confirmed for 9am.");
  const directRetry = await inbox.sendRentalOwnerEmail.handler({
    runQuery: async () => true,
    runMutation: async (ref, args) => {
      const name = String(ref).split(".").at(-1);
      if (name === "reserveOwnerReply") return inbox.reserveOwnerReply.handler({ db }, args);
      throw new Error(`Unexpected retry mutation: ${String(ref)}`);
    },
    runAction: async () => { throw new Error("a successful direct email retry must not call the provider again"); },
  }, {
    token: "admin-token", bookingId: booking._id, accountId: rentalAccount._id, expectedEmail: rentalEmail,
    replyId: directEmailReplyId, text: "Your pickup is confirmed for 9am.",
  });
  assert.deepEqual(directRetry, { ok: true, duplicate: true, emailThreadId: rentalThread._id }, "retrying a direct email identifies its accepted delivery and thread without resending");
  assert.equal(sentPayloads.length, 3, "a direct-email retry never sends a second copy");
  const ambiguousRentalArgs = { token: "admin-token", bookingId: booking._id, accountId: rentalAccount._id,
    expectedEmail: rentalEmail, replyId: "42345678-2234-1234-1234-123456789abc", text: "A new direct email with an ambiguous provider result." };
  const ambiguousRentalContext = {
    runQuery: async () => true,
    runMutation: async (ref, args) => {
      const name = String(ref).split(".").at(-1);
      return inbox[name].handler({ db, scheduler: { runAfter: async () => {} } }, args);
    },
    runAction: async () => ({ sent: false, ambiguous: true }),
  };
  const rejectedRental = await inbox.sendRentalOwnerEmail.handler({ ...ambiguousRentalContext,
    runAction: async () => ({ sent: false, ambiguous: false }),
  }, ambiguousRentalArgs);
  assert.deepEqual(rejectedRental, { ok: false, retryable: true, emailThreadId: rentalThread._id }, "A confirmed provider rejection can be retried directly");
  assert.equal([...docs.values()].find(row => row.providerId === `out:email-owner:rental:${booking._id}:${ambiguousRentalArgs.replyId}`).state,"failed");
  const providerKey = process.env.RESEND_API_KEY;
  const gmailEnabled = process.env.GMAIL_CHAT_REPLY_ENABLED;
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.GMAIL_CHAT_REPLY_ENABLED;
    const unavailable = await inbox.sendRentalOwnerEmail.handler({
      runMutation: async () => assert.fail("An unavailable provider must not reserve an email"),
      runAction: async () => assert.fail("An unavailable provider must not send an email"),
    }, ambiguousRentalArgs);
    assert.deepEqual(unavailable,{ok:false,unavailable:true});
  } finally {
    process.env.RESEND_API_KEY = providerKey;
    if (gmailEnabled === undefined) delete process.env.GMAIL_CHAT_REPLY_ENABLED;
    else process.env.GMAIL_CHAT_REPLY_ENABLED = gmailEnabled;
  }
  const changedAtDispatch = await inbox.sendRentalOwnerEmail.handler({ ...ambiguousRentalContext,
    runQuery: async ref => String(ref).endsWith("rentalOwnerEmailRecipientCurrent") ? false : true,
    runAction: async () => { throw Error("Provider must not see an outdated recipient"); },
  }, ambiguousRentalArgs);
  assert.deepEqual(changedAtDispatch, { ok: false, recipientChanged: true }, "A changed recipient blocks the email before dispatch and has a distinct outcome");
  const changedBeforeReserve = await inbox.sendRentalOwnerEmail.handler({
    ...ambiguousRentalContext,
    runAction: async () => { throw Error("Provider must not see an outdated recipient"); },
  }, { ...ambiguousRentalArgs, expectedEmail: "old-address@example.invalid" });
  assert.deepEqual(changedBeforeReserve, changedAtDispatch);
  const pendingDirectChat = put("chat_send_attempts", { accountId: rentalAccount._id, bookingId: booking._id, sender: "owner", requestId: "pending-chat-rental-fixture", state: "pending" });
  let separateProviderCalls=0;
  const separateEmailContext = {...ambiguousRentalContext, runAction: async () => {
    separateProviderCalls++;
    return { sent: false, ambiguous: true };
  }};
  await assert.rejects(inbox.sendRentalOwnerEmail.handler(separateEmailContext, { ...ambiguousRentalArgs,
    separateFromChatRequestId: "wrong-chat-fixture-request",
  }), error => error.data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && error.data.requestId === pendingDirectChat.requestId);
  assert.equal(separateProviderCalls,0,"The wrong chat ID cannot release the provider guard");
  const ambiguousRental = await inbox.sendRentalOwnerEmail.handler(separateEmailContext, {
    ...ambiguousRentalArgs, separateFromChatRequestId: pendingDirectChat.requestId,
  });
  assert.equal(separateProviderCalls,1,"Explicit confirmation permits only the matching separate send");
  await db.delete(pendingDirectChat._id);
  assert.deepEqual(ambiguousRental, { ok: false, uncertain: true, emailThreadId: rentalThread._id }, "An uncertain send can open its recorded thread");
  assert.deepEqual(await inbox.sendRentalOwnerEmail.handler({ ...ambiguousRentalContext, runAction: async () => {
    throw Error("An ambiguous delivery must not be sent again");
  } }, ambiguousRentalArgs), ambiguousRental, "An uncertain retry still identifies the original thread");
  const ambiguousRentalOutbox = [...docs.values()].find(row => row.providerId === `out:email-owner:rental:${booking._id}:${ambiguousRentalArgs.replyId}`);
  assert.equal(ambiguousRentalOutbox.state, "uncertain");
  await db.delete(ambiguousRentalOutbox._id);

  const archivedEmail = "case-backfill@example.com";
  const archivedAccount = put("accounts", { email: archivedEmail, emailVerifiedAt: Date.now(), name: "Case archive renter" });
  const archivedBooking = put("bookings", { _id: "bookings-CASE001", accountId: archivedAccount._id, guestEmail: archivedEmail, at: Date.now() });
  const firstCase = put("rental_damage_cases", { bookingId: archivedBooking._id, accountId: archivedAccount._id, itemKey: "camera-1", title: "Case one", details: "Evidence one", status: "closed", openedAt: Date.now() - 5_000, closedAt: Date.now() - 1_000 });
  const secondCase = put("rental_damage_cases", { bookingId: archivedBooking._id, accountId: archivedAccount._id, itemKey: "lens-1", title: "Case two", details: "Evidence two", status: "open", openedAt: Date.now() - 3_000 });
  const { archiveCaseConversation } = load("convex/lib/chatCaseArchive.ts");
  await archiveCaseConversation({ db }, firstCase);
  await archiveCaseConversation({ db }, secondCase);
  const archivedEmailThread = put("email_threads", {
    email: archivedEmail,
    subject: "Rental case follow-up",
    replyKey: "cdef0123456789abcdef0123",
    accountId: archivedAccount._id,
    bookingId: archivedBooking._id,
    verifiedRenterEmail: archivedEmail,
    status: "open",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastAt: Date.now(),
    lastDirection: "in",
    lastText: "Here is the case follow-up.",
    unreadOwner: 1,
  });
  const archivedInbound = put("email_messages", {
    threadId: archivedEmailThread._id,
    bookingId: archivedBooking._id,
    direction: "in",
    sender: archivedEmail,
    recipient: "bookings@dbcinemarentals.com",
    subject: archivedEmailThread.subject,
    text: "Here is the case follow-up.",
    at: Date.now(),
    messageId: "<case-backfill@example.invalid>",
    state: "received",
    humanRequested: false,
  });
  const archivedProfileMessage = put("messages", {
    accountId: archivedAccount._id,
    sender: "renter",
    text: archivedInbound.text,
    at: archivedInbound.at,
    meta: { channel: "email", emailThreadId: String(archivedEmailThread._id), emailMessageId: String(archivedInbound._id) },
  });
  archivedInbound.profileMessageId = archivedProfileMessage._id;
  await inbox.copyVerifiedHistory.handler({ db, scheduler: { runAfter: async () => {} } }, { accountId: archivedAccount._id, threadId: archivedEmailThread._id, cursor: null });
  const archivedChatThread = await db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", archivedAccount._id).eq("bookingId", archivedBooking._id)).first();
  assert(archivedChatThread, "verified email history can create the rental chat thread");
  assert.equal(archivedChatThread.caseArchivedAt, firstCase.openedAt, "a backfilled case rental chat receives the earliest case archive date");
  const caseArchives = await db.query("chat_case_archives").withIndex("by_booking", q => q.eq("bookingId", archivedBooking._id)).collect();
  assert.equal(caseArchives.length, 2, "each case remains represented in the permanent archive");
  assert(caseArchives.every(archive => archive.threadId === archivedChatThread._id), "all cases link to the newly created rental conversation");

  const newerInbound = put("email_messages", {
    threadId: thread._id,
    direction: "in",
    sender: email,
    recipient: "bookings@dbcinemarentals.com",
    subject: thread.subject,
    text: "One more detail.",
    at: Date.now() + 1,
    messageId: "<tom-newer@example.invalid>",
    state: "received",
    humanRequested: false,
  });
  thread.latestInboundMessageId = newerInbound._id;
  await assert.rejects(() => inbox.reserveChatOwnerReply.handler({ db }, {
    threadId: thread._id,
    emailMessageId: inbound._id,
    chatMessageId: sourceChatMessage._id,
    replyId: "22345678-1234-1234-1234-123456789abc",
    text: "Replying to the stale message.",
  }), /newer email arrived/);
  assert.equal(sentPayloads.length, 3, "stale email context cannot send to the renter");

  const raceThread = put("email_threads", {
    email: "race@example.invalid", subject: "New message during send", replyKey: "abcdef0123456789abcdef02",
    status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "in", unreadOwner: 1,
  });
  const raceInbound = put("email_messages", {
    threadId: raceThread._id, direction: "in", sender: raceThread.email, recipient: "bookings@dbcinemarentals.com",
    subject: raceThread.subject, text: "First question", at: Date.now(), providerId: "race-first", references: [], state: "received", humanRequested: false,
  });
  raceThread.latestInboundMessageId = raceInbound._id;
  const reserved = await inbox.reserveOwnerReply.handler({ db }, {
    threadId: raceThread._id, replyId: "race-owner-reply-123456", text: "First answer", references: [],
  });
  assert.equal(reserved.state, "claimed");
  const raceNewer = put("email_messages", {
    threadId: raceThread._id, direction: "in", sender: raceThread.email, recipient: "bookings@dbcinemarentals.com",
    subject: raceThread.subject, text: "Please get a person", at: Date.now() + 1, providerId: "race-newer", references: [], state: "handoff", humanRequested: true,
  });
  raceThread.latestInboundMessageId = raceNewer._id;
  raceThread.unreadOwner = 2;
  raceThread.status = "human_requested";
  await assert.rejects(() => inbox.finishOwnerReply.handler({ db }, {
    threadId: thread._id, outboundId: reserved.outboundId, text: "First answer", references: [],
  }), /context does not match/);
  await assert.rejects(() => inbox.finishOwnerReply.handler({ db }, {
    threadId: raceThread._id, outboundId: reserved.outboundId, text: "Different answer", references: [],
  }), /context does not match/);
  assert.equal((await db.get(reserved.outboundId)).state, "processing", "mismatched finalization must not mark a reply sent");
  await inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, {
    threadId: raceThread._id, outboundId: reserved.outboundId, text: "First answer", references: [], gmailThreadId: "gmail-owner-thread", transport: "gmail",
  });
  assert.equal((await db.get(reserved.outboundId)).providerThreadId, "gmail-owner-thread");
  assert.equal((await db.get(reserved.outboundId)).transport, "gmail");
  assert.equal(raceThread.unreadOwner, 2, "finishing an older admin email must not clear a newer unread renter message");
  assert.equal(raceThread.status, "human_requested", "finishing an older admin email must not clear a newer escalation");

  const automaticOutbound = put("email_messages", {
    threadId: raceThread._id, direction: "out", sender: "bookings@dbcinemarentals.com", recipient: raceThread.email,
    subject: raceThread.subject, text: "Earlier answer", at: Date.now(), providerId: `out:email-auto:${raceInbound.providerId}`, state: "processing", humanRequested: false,
  });
  await assert.rejects(() => inbox.finishAutomaticReply.handler({ db }, {
    threadId: raceThread._id, inboundId: inbound._id, outboundId: automaticOutbound._id, text: "Earlier answer", humanRequested: false,
  }), /context does not match/);
  await assert.rejects(() => inbox.finishAutomaticReply.handler({ db }, {
    threadId: raceThread._id, inboundId: raceInbound._id, outboundId: automaticOutbound._id, text: "Different answer", humanRequested: false,
  }), /context does not match/);
  await assert.rejects(() => inbox.finishAutomaticReply.handler({ db }, {
    threadId: raceThread._id, inboundId: raceNewer._id, outboundId: automaticOutbound._id, text: "Earlier answer", humanRequested: false,
  }), /context does not match/, "another inbound in the same thread cannot be finalized as answered");
  await assert.rejects(() => inbox.finishAutomaticReply.handler({ db }, {
    threadId: raceThread._id, inboundId: raceInbound._id, outboundId: automaticOutbound._id, text: "Earlier answer", humanRequested: true,
  }), /context does not match/, "a finalizer cannot change the reserved handoff decision");
  await assert.rejects(() => inbox.finishOwnerReply.handler({ db }, {
    threadId: raceThread._id, outboundId: automaticOutbound._id, text: "Earlier answer", references: [],
  }), /context does not match/, "an automatic reply cannot be finalized as an owner reply");
  assert.equal(automaticOutbound.state, "processing", "mismatched automatic finalization must not mark a reply sent");
  await inbox.finishAutomaticReply.handler({ db }, {
    threadId: raceThread._id, inboundId: raceInbound._id, outboundId: automaticOutbound._id, text: "Earlier answer", humanRequested: false, gmailThreadId: "gmail-auto-thread", transport: "gmail",
  });
  assert.equal((await db.get(automaticOutbound._id)).providerThreadId, "gmail-auto-thread");
  assert.equal((await db.get(automaticOutbound._id)).transport, "gmail");
  assert.equal(raceThread.status, "human_requested", "finishing an older Gaffer answer must not clear a newer escalation");

  const sameInboundThread = put("email_threads", { email: "handoff-race@example.invalid", subject: "Help", status: "human_requested", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now() });
  const sameInbound = put("email_messages", { threadId: sameInboundThread._id, direction: "in", sender: sameInboundThread.email, text: "I need help", at: Date.now(), providerId: "handoff-same-inbound", state: "handoff", humanRequested: true });
  sameInboundThread.latestInboundMessageId = sameInbound._id;
  const pendingAutomatic = put("email_messages", { threadId: sameInboundThread._id, direction: "out", recipient: sameInboundThread.email, text: "Earlier automatic answer", at: Date.now(), providerId: `out:email-auto:${sameInbound.providerId}`, state: "processing", humanRequested: false });
  await inbox.finishAutomaticReply.handler({ db }, { threadId: sameInboundThread._id, inboundId: sameInbound._id, outboundId: pendingAutomatic._id, text: pendingAutomatic.text, humanRequested: false });
  assert.equal(pendingAutomatic.state, "sent", "provider acceptance is still recorded");
  assert.equal(sameInboundThread.status, "human_requested", "an in-flight automatic reply must not undo a same-message handoff");
  assert.equal(sameInbound.state, "handoff", "the same renter message remains waiting for the team");
  assert.equal(sameInbound.humanRequested, true, "the recorded human request survives automatic finalization");

  const currentRecipientThread = put("email_threads", {
    email: "current-recipient@example.invalid", subject: "Current recipient", replyKey: "abcdef0123456789abcdef03",
    status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "in", unreadOwner: 1,
  });
  const currentRecipientInbound = put("email_messages", {
    threadId: currentRecipientThread._id, direction: "in", sender: currentRecipientThread.email,
    subject: "Current recipient", text: "Question", at: Date.now(), providerId: "current-recipient-inbound",
    messageId: "<current-recipient@example.invalid>", references: [], state: "received", humanRequested: false,
  });
  currentRecipientThread.latestInboundMessageId = currentRecipientInbound._id;
  let recipientPayload;
  const currentRecipientResult = await inbox.sendOwnerReply.handler({
    runQuery: async () => { throw new Error("Recipient must come from the reservation, not an earlier query"); },
    runMutation: async (reference, args) => {
      const name = String(reference).split(".").at(-1);
      if (name === "reserveOwnerReply") return inbox.reserveOwnerReply.handler({ db }, args);
      if (name === "finishOwnerReply") return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, args);
      throw new Error(`Unexpected mutation ${name}`);
    },
    runAction: async (_reference, args) => { recipientPayload = args; return { sent: true, transport: "gmail" }; },
  }, { token: "admin-fixture", threadId: currentRecipientThread._id, replyId: "current-recipient-test-123", text: "Answer" });
  assert.equal(currentRecipientResult.ok, true);
  assert.equal(recipientPayload.to, currentRecipientThread.email, "the provider receives the recipient stored in the reservation");
  assert.equal(recipientPayload.inReplyTo, currentRecipientInbound.messageId, "the reply headers come from that same reservation");
  const reloadedThread = await inbox.adminThread.handler({ db }, { token: "admin-fixture", threadId: currentRecipientThread._id });
  assert.equal(reloadedThread.messages.find(message => message.direction === "out")?.transport, "gmail", "The accepted transport survives a reload even without a Gmail thread receipt");
  const legacyGmail = put("email_messages", { threadId: currentRecipientThread._id, direction: "out", state: "sent", providerId: "gmail:legacy", text: "Imported before transport was recorded", at: Date.now() });
  const inheritedThread = put("email_messages", { threadId: currentRecipientThread._id, direction: "out", state: "sent", providerThreadId: "inherited", text: "No outbound receipt", at: Date.now() });
  const legacyView = await inbox.adminThread.handler({ db }, { token: "admin-fixture", threadId: currentRecipientThread._id });
  assert.equal(legacyView.messages.find(message => message._id === legacyGmail._id)?.transport, "gmail");
  assert.equal(legacyView.messages.find(message => message._id === inheritedThread._id)?.transport, undefined, "A reserved or inherited Gmail thread ID is not a provider receipt");

  for (const outgoingHasThread of [false, true]) {
    const gmailThread = put("email_threads", {
      email: `gmail-${outgoingHasThread}@example.invalid`, subject: "Original enquiry", replyKey: "abcdef0123456789abcdef09",
      status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "out", unreadOwner: 0,
    });
    const gmailInbound = put("email_messages", {
      threadId: gmailThread._id, direction: "in", sender: gmailThread.email, subject: "Actual Gmail subject",
      text: "Question", at: Date.now() - 1000, providerId: `gmail:in-${outgoingHasThread}`,
      providerThreadId: "gmail-thread-fixture", messageId: "<inbound@example.invalid>", references: [], state: "received",
    });
    gmailThread.latestInboundMessageId = gmailInbound._id;
    put("email_messages", {
      threadId: gmailThread._id, direction: "out", sender: "bookings@dbcinemarentals.com", recipient: gmailThread.email,
      subject: "Re: Actual Gmail subject", text: "Previous answer", at: Date.now() - 500, state: "sent",
      messageId: "<outbound@example.invalid>", references: [gmailInbound.messageId],
      ...(outgoingHasThread ? { providerThreadId: "gmail-thread-fixture" } : {}),
    });
    const reservation = await inbox.reserveOwnerReply.handler({ db }, {
      threadId: gmailThread._id, replyId: `gmail-followup-${outgoingHasThread}-123456`, text: "Follow-up answer",
    });
    assert.equal(reservation.providerThreadId, "gmail-thread-fixture", "a follow-up stays in the Gmail conversation after an outbound message");
    assert.equal(reservation.subject, "Re: Actual Gmail subject");
    assert.equal(reservation.inReplyTo, outgoingHasThread ? "<outbound@example.invalid>" : gmailInbound.messageId);
  }

  const retrySnapshotThread = put("email_threads", {
    email: "snapshot@example.invalid", subject: "Original subject", replyKey: "abcdef0123456789abcdef04",
    status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "in", unreadOwner: 1,
  });
  const snapshotInbound = put("email_messages", {
    threadId: retrySnapshotThread._id, direction: "in", sender: retrySnapshotThread.email, subject: "Original subject",
    text: "First", at: Date.now(), providerId: "snapshot-first", messageId: "<snapshot-first@example.invalid>", references: [], state: "received",
  });
  retrySnapshotThread.latestInboundMessageId = snapshotInbound._id;
  const snapshotArgs = { threadId: retrySnapshotThread._id, replyId: "snapshot-retry-test-123", text: "Original answer" };
  const firstSnapshot = await inbox.reserveOwnerReply.handler({ db }, snapshotArgs);
  await inbox.markEmailReplyRetryable.handler({ db }, { threadId: retrySnapshotThread._id, outboundId: firstSnapshot.outboundId, kind: "provider_rejected", error: "Rejected" });
  const newerSnapshotInbound = put("email_messages", {
    threadId: retrySnapshotThread._id, direction: "in", sender: retrySnapshotThread.email, subject: "New subject",
    text: "Second", at: Date.now() + 100, providerId: "snapshot-second", messageId: "<snapshot-second@example.invalid>", references: [], state: "received",
  });
  retrySnapshotThread.latestInboundMessageId = newerSnapshotInbound._id;
  const retrySnapshot = await inbox.reserveOwnerReply.handler({ db }, snapshotArgs);
  assert.equal(retrySnapshot.state, "claimed");
  assert.equal(retrySnapshot.inReplyTo, firstSnapshot.inReplyTo, "a retry preserves the original provider threading payload");
  assert.deepEqual(retrySnapshot.references, firstSnapshot.references);
  assert.equal(retrySnapshot.subject, firstSnapshot.subject);
  retrySnapshotThread.unreadOwner = 2;
  retrySnapshotThread.status = "human_requested";
  await inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, {
    threadId: retrySnapshotThread._id, outboundId: retrySnapshot.outboundId, text: snapshotArgs.text,
    inReplyTo: retrySnapshot.inReplyTo, references: retrySnapshot.references,
  });
  assert.equal(retrySnapshotThread.unreadOwner, 2, "finishing a retry cannot clear the newer inbound message");
  assert.equal(retrySnapshotThread.status, "human_requested");

  adminAllowed = false;
  await assert.rejects(() => call("invalid-token", {}), /unauthorized/);
  assert.equal(sentPayloads.length, 3, "unauthorized chat callers cannot send email");

  const uncertainEmail = "uncertain@example.com";
  const uncertainAccount = put("accounts", { email: uncertainEmail, emailVerifiedAt: Date.now(), name: "Uncertain renter" });
  const uncertainThread = put("email_threads", {
    email: uncertainEmail, subject: "Uncertain reply", replyKey: "def0123456789abcdef01234", accountId: uncertainAccount._id,
    verifiedRenterEmail: uncertainEmail, status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(),
    lastDirection: "in", lastText: "Can you help?", unreadOwner: 1,
  });
  const uncertainInbound = put("email_messages", {
    threadId: uncertainThread._id, direction: "in", sender: uncertainEmail, recipient: "bookings@dbcinemarentals.com",
    subject: uncertainThread.subject, text: "Can you help?", at: Date.now(), messageId: "<uncertain-inbound@example.invalid>",
    references: [], state: "received", humanRequested: false,
  });
  uncertainThread.latestInboundMessageId = uncertainInbound._id;
  const uncertainChatMessage = put("messages", {
    accountId: uncertainAccount._id, sender: "renter", text: uncertainInbound.text, at: uncertainInbound.at,
    meta: { channel: "email", emailThreadId: String(uncertainThread._id), emailMessageId: String(uncertainInbound._id) },
  });
  uncertainInbound.profileMessageId = uncertainChatMessage._id;
  const uncertainArgs = {
    threadId: uncertainThread._id, emailMessageId: uncertainInbound._id, chatMessageId: uncertainChatMessage._id,
    replyId: "42345678-1234-1234-1234-123456789abc", text: "I am checking that for you.",
  };
  adminAllowed = true;
  providerResponses.push({ sent: false, ambiguous: true });
  const beforeUncertain = sentPayloads.length;
  assert.deepEqual(await call("admin-token", uncertainArgs), { ok: false, uncertain: true }, "timeouts and 5xx outcomes remain explicitly uncertain");
  const uncertainOutbox = [...docs.values()].find(row => row.threadId === uncertainThread._id && row.direction === "out");
  assert.equal(uncertainOutbox.state, "uncertain", "an ambiguous provider outcome cannot be made retryable");
  const unmatchedWebhook = await inbox.recordResendDeliveryEvent.handler({ db, scheduler: { runAfter: async () => {} } }, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    webhookEventId: "ambiguous-reply-unmatched-delivery-event",
    resendEmailId: "resend-id-not-known-to-outbox",
    eventType: "delivered",
    recipients: [uncertainEmail],
    from: "bookings@dbcinemarentals.com",
    occurredAt: Date.now(),
  });
  assert.equal(unmatchedWebhook.pending, true, "delivery events without a stored provider ID are buffered rather than guessed by recipient");
  assert.equal(uncertainOutbox.state, "uncertain", "an unmatched delivery event cannot falsely reconcile an ambiguous send");
  const beforeAlternateRetry = sentPayloads.length;
  assert.deepEqual(await call("admin-token", { ...uncertainArgs, replyId: "72345678-1234-1234-1234-123456789abc", text: "Just checking again." }), { ok: false, uncertain: true }, "a different reply ID and edited text cannot bypass an unresolved send for the same inbound");
  assert.deepEqual(await call("admin-token", { ...uncertainArgs, replyId: "73345678-1234-1234-1234-123456789abc", forceRepeat: true }), { ok: false, uncertain: true }, "explicit repeat never bypasses an unresolved provider outcome");
  assert.equal(sentPayloads.length, beforeAlternateRetry, "the server blocks cross-ID retries before reaching Resend");
  const uncertainAdminThread = await inbox.adminThread.handler({ db }, { token: "admin-token", threadId: uncertainThread._id });
  assert.equal(uncertainAdminThread.replyDeliveryStatus, "uncertain", "the admin inbox exposes unresolved delivery as a first-class warning state");
  const originalNow = Date.now;
  Date.now = () => originalNow() + 26 * 60 * 60 * 1000;
  try {
    assert.deepEqual(await call("admin-token", uncertainArgs), { ok: false, uncertain: true }, "a retry after provider idempotency retention remains blocked");
  } finally {
    Date.now = originalNow;
  }
  assert.equal(sentPayloads.length, beforeUncertain + 1, "unknown delivery never resends after the provider's 24-hour key window");
  assert.equal(uncertainOutbox.state, "uncertain");
  const recoveredInbound = put("email_messages", {
    threadId: uncertainThread._id, direction: "in", sender: uncertainEmail, recipient: "bookings@dbcinemarentals.com",
    subject: uncertainThread.subject, text: "An earlier reply imported by Gmail recovery.", at: uncertainOutbox.at + 500,
    providerReceivedAt: uncertainOutbox.at - 500, noAutoReply: true,
    messageId: "<uncertain-recovered@example.invalid>", state: "received", humanRequested: false,
  });
  uncertainThread.latestInboundMessageId = recoveredInbound._id;
  assert.equal((await inbox.adminThread.handler({ db }, { token: "admin-token", threadId: uncertainThread._id })).replyDeliveryStatus,
    "uncertain", "An older email recovered after dispatch does not reopen the uncertain reply cycle");
  assert.deepEqual(await inbox.sendOwnerReply.handler({
    runQuery: async (ref, args) => inbox[String(ref).split(".").at(-1)].handler({ db }, args),
    runMutation: async (ref, args) => inbox[String(ref).split(".").at(-1)].handler({ db }, args),
    runAction: async () => assert.fail("Recovery must not dispatch another email"),
  }, {
    token: "admin-token", threadId: uncertainThread._id, replyId: "74345678-1234-1234-1234-123456789abc", text: "Trying again after recovery.",
  }), { ok: false, uncertain: true }, "The reply action shares the recovery ordering guard");
  assert.equal(sentPayloads.length, beforeUncertain + 1, "Historical recovery does not trigger a repeat send");
  const freshInbound = put("email_messages", {
    threadId: uncertainThread._id, direction: "in", sender: uncertainEmail, recipient: "bookings@dbcinemarentals.com",
    subject: uncertainThread.subject, text: "I saw your message — thanks.", at: uncertainOutbox.at + 1000,
    messageId: "<uncertain-new-cycle@example.invalid>", references: [uncertainOutbox.messageId].filter(Boolean), state: "received", humanRequested: false,
  });
  uncertainThread.latestInboundMessageId = freshInbound._id;
  const freshChatMessage = put("messages", {
    accountId: uncertainAccount._id, sender: "renter", text: freshInbound.text, at: freshInbound.at,
    meta: { channel: "email", emailThreadId: String(uncertainThread._id), emailMessageId: String(freshInbound._id) },
  });
  freshInbound.profileMessageId = freshChatMessage._id;
  const freshCycleStatus = await inbox.adminThread.handler({ db }, { token: "admin-token", threadId: uncertainThread._id });
  assert.equal(freshCycleStatus.replyDeliveryStatus, null, "a genuinely newer inbound email opens a fresh reply cycle");
  const beforeFreshCycle = sentPayloads.length;
  assert.deepEqual(await call("admin-token", {
    threadId: uncertainThread._id, emailMessageId: freshInbound._id, chatMessageId: freshChatMessage._id,
    replyId: "82345678-1234-1234-1234-123456789abc", text: "Thanks for confirming.",
  }), { ok: true });
  assert.equal(sentPayloads.length, beforeFreshCycle + 1, "a new linked renter email can be answered without resending the earlier uncertain reply");

  const noProviderMessageIdEmail = "no-provider-id@example.com";
  const noProviderMessageIdAccount = put("accounts", { email: noProviderMessageIdEmail, emailVerifiedAt: Date.now(), name: "Receipt renter" });
  const noProviderMessageIdThread = put("email_threads", {
    email: noProviderMessageIdEmail, subject: "Provider receipt", replyKey: "0123456789abcdef01234567",
    accountId: noProviderMessageIdAccount._id, verifiedRenterEmail: noProviderMessageIdEmail, status: "open",
    createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "in", unreadOwner: 1,
  });
  const noProviderMessageIdInbound = put("email_messages", {
    threadId: noProviderMessageIdThread._id, direction: "in", sender: noProviderMessageIdEmail,
    recipient: "bookings@dbcinemarentals.com", subject: noProviderMessageIdThread.subject, text: "Can you advise?",
    at: Date.now(), messageId: "<receipt-renter-inbound@example.invalid>", references: [], state: "received", humanRequested: false,
  });
  noProviderMessageIdThread.latestInboundMessageId = noProviderMessageIdInbound._id;
  const noProviderMessageIdChat = put("messages", {
    accountId: noProviderMessageIdAccount._id, sender: "renter", text: noProviderMessageIdInbound.text,
    at: noProviderMessageIdInbound.at,
    meta: { channel: "email", emailThreadId: String(noProviderMessageIdThread._id), emailMessageId: String(noProviderMessageIdInbound._id) },
  });
  noProviderMessageIdInbound.profileMessageId = noProviderMessageIdChat._id;
  providerResponses.push({ sent: true, resendEmailId: "resend-with-later-rfc-receipt" });
  const beforeNoProviderMessageId = sentPayloads.length;
  assert.deepEqual(await call("admin-token", {
    threadId: noProviderMessageIdThread._id,
    emailMessageId: noProviderMessageIdInbound._id,
    chatMessageId: noProviderMessageIdChat._id,
    replyId: "92345678-1234-1234-1234-123456789abc",
    text: "I can help with that.",
  }), { ok: true }, "an accepted email does not become uncertain just because Resend has not returned its RFC Message-ID yet");
  assert.equal(sentPayloads.length, beforeNoProviderMessageId + 1);
  const noProviderMessageIdOutbox = [...docs.values()].find(row => row.threadId === noProviderMessageIdThread._id && row.direction === "out");
  assert.equal(noProviderMessageIdOutbox.state, "sent");
  assert.equal(noProviderMessageIdOutbox.messageId, undefined, "the app never substitutes a fabricated Message-ID");
  const providerMessageIdEvent = await inbox.recordResendDeliveryEvent.handler({ db, scheduler: { runAfter: async () => {} } }, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    webhookEventId: "actual-rfc-message-id-event",
    resendEmailId: "resend-with-later-rfc-receipt",
    eventType: "sent",
    recipients: [noProviderMessageIdEmail],
    from: "DB Cinema Rentals <bookings@dbcinemarentals.com>",
    messageId: "<resend-real-message-id@example.invalid>",
    occurredAt: Date.now(),
  });
  assert.deepEqual(providerMessageIdEvent, { ok: true, matched: true, updated: true });
  assert.equal(noProviderMessageIdOutbox.messageId, "<resend-real-message-id@example.invalid>", "a signed provider receipt later fills the actual email Message-ID");

  const ownerEmail = "owner-reply@example.com";
  const ownerThread = put("email_threads", {
    email: ownerEmail, subject: "Owner reply uncertainty", status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(),
  });
  const ownerInbound = put("email_messages", {
    threadId: ownerThread._id, direction: "in", sender: ownerEmail, recipient: "bookings@dbcinemarentals.com",
    subject: ownerThread.subject, text: "Can you advise?", at: Date.now(), messageId: "<owner-inbound@example.invalid>",
    references: [], state: "received", humanRequested: false,
  });
  ownerThread.latestInboundMessageId = ownerInbound._id;
  const ownerResponses = [{ sent: false, ambiguous: true }];
  const ownerPayloads = [];
  const ownerReply = (replyId, text) => inbox.sendOwnerReply.handler({
    runQuery: async (ref, queryArgs) => {
      assert.match(String(ref), /emailInbox\.replyContext$/);
      return inbox.replyContext.handler({ db }, queryArgs);
    },
    runMutation: async (ref, mutationArgs) => {
      const name = String(ref).split(".").at(-1);
      if (name === "reserveOwnerReply") return inbox.reserveOwnerReply.handler({ db }, mutationArgs);
      if (name === "markChatOwnerReplyUncertain") return inbox.markChatOwnerReplyUncertain.handler({ db }, mutationArgs);
      if (name === "markEmailReplyRetryable") return inbox.markEmailReplyRetryable.handler({ db }, mutationArgs);
      if (name === "markSendFailed") return inbox.markSendFailed.handler({ db }, mutationArgs);
      if (name === "finishOwnerReply") return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, mutationArgs);
      throw new Error(`Unexpected owner reply mutation: ${String(ref)}`);
    },
    runAction: async (_ref, actionArgs) => {
      ownerPayloads.push(actionArgs);
      return ownerResponses.shift() ?? { sent: true, messageId: `<${actionArgs.deliveryKey}@example.invalid>` };
    },
  }, { token: "admin-token", threadId: ownerThread._id, replyId, text });
  assert.deepEqual(await ownerReply("owner-reply-attempt-0001", "We are checking."), { ok: false, uncertain: true }, "the standalone email inbox also persists ambiguous delivery as uncertain");
  const ownerOutbox = [...docs.values()].find(row => row.threadId === ownerThread._id && row.direction === "out");
  assert.equal(ownerOutbox.state, "uncertain");
  assert.deepEqual(await ownerReply("owner-reply-attempt-0002", "Following up."), { ok: false, uncertain: true }, "a new inbox reply ID cannot bypass unresolved delivery for the same inbound");
  assert.equal(ownerPayloads.length, 1, "the email inbox sends no alternate reply while the prior outcome is unclear");

  const definiteEmail = "definite@example.com";
  const definiteAccount = put("accounts", { email: definiteEmail, emailVerifiedAt: Date.now(), name: "Definite renter" });
  const definiteThread = put("email_threads", {
    email: definiteEmail, subject: "Definite failure", replyKey: "ef0123456789abcdef012345", accountId: definiteAccount._id,
    verifiedRenterEmail: definiteEmail, status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(),
    lastDirection: "in", lastText: "Can you help?", unreadOwner: 1,
  });
  const definiteInbound = put("email_messages", {
    threadId: definiteThread._id, direction: "in", sender: definiteEmail, recipient: "bookings@dbcinemarentals.com",
    subject: definiteThread.subject, text: "Can you help?", at: Date.now(), messageId: "<definite-inbound@example.invalid>",
    references: [], state: "received", humanRequested: false,
  });
  definiteThread.latestInboundMessageId = definiteInbound._id;
  const definiteChatMessage = put("messages", {
    accountId: definiteAccount._id, sender: "renter", text: definiteInbound.text, at: definiteInbound.at,
    meta: { channel: "email", emailThreadId: String(definiteThread._id), emailMessageId: String(definiteInbound._id) },
  });
  definiteInbound.profileMessageId = definiteChatMessage._id;
  const definiteArgs = {
    threadId: definiteThread._id, emailMessageId: definiteInbound._id, chatMessageId: definiteChatMessage._id,
    replyId: "52345678-1234-1234-1234-123456789abc", text: "I am checking that for you.",
  };
  providerResponses.push({ sent: false, ambiguous: false });
  const beforeDefinite = sentPayloads.length;
  await assert.rejects(() => call("admin-token", definiteArgs), /could not be sent/);
  const definiteOutbox = [...docs.values()].find(row => row.threadId === definiteThread._id && row.direction === "out");
  assert.equal(definiteOutbox.state, "failed", "a definite provider rejection remains safely retryable");
  assert.ok(sentPayloads[beforeDefinite].text.startsWith(definiteArgs.text) && sentPayloads[beforeDefinite].text.endsWith("Open your conversation: https://dbcinemarentals.com/account?conversation=general#chat"), "new owner replies include a plain-text alternative with the general chat link");
  // Model an older failed delivery that was first sent without a text part.
  delete definiteOutbox.ownerPlainTextVersion;
  assert.deepEqual(await call("admin-token", definiteArgs), { ok: true });
  assert.equal(sentPayloads.length, beforeDefinite + 2, "a definite rejection can be retried with the same delivery key");
  assert.equal(sentPayloads[beforeDefinite + 1].text, undefined, "a legacy retry preserves its original MIME format and delivery fingerprint");
  assert.equal(definiteOutbox.state, "sent");

  const persistEmail = "persist@example.com";
  const persistAccount = put("accounts", { email: persistEmail, emailVerifiedAt: Date.now(), name: "Persistence renter" });
  const persistThread = put("email_threads", {
    email: persistEmail, subject: "Persistence failure", replyKey: "f0123456789abcdef0123456", accountId: persistAccount._id,
    verifiedRenterEmail: persistEmail, status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(),
    lastDirection: "in", lastText: "Can you help?", unreadOwner: 1,
  });
  const persistInbound = put("email_messages", {
    threadId: persistThread._id, direction: "in", sender: persistEmail, recipient: "bookings@dbcinemarentals.com",
    subject: persistThread.subject, text: "Can you help?", at: Date.now(), messageId: "<persist-inbound@example.invalid>",
    references: [], state: "received", humanRequested: false,
  });
  persistThread.latestInboundMessageId = persistInbound._id;
  const persistChatMessage = put("messages", {
    accountId: persistAccount._id, sender: "renter", text: persistInbound.text, at: persistInbound.at,
    meta: { channel: "email", emailThreadId: String(persistThread._id), emailMessageId: String(persistInbound._id) },
  });
  persistInbound.profileMessageId = persistChatMessage._id;
  const persistArgs = {
    threadId: persistThread._id, emailMessageId: persistInbound._id, chatMessageId: persistChatMessage._id,
    replyId: "62345678-1234-1234-1234-123456789abc", text: "I am checking that for you.",
  };
  failFinishOnce = true;
  const beforePersistFailure = sentPayloads.length;
  assert.deepEqual(await call("admin-token", persistArgs), { ok: false, uncertain: true }, "a confirmed provider send that cannot be persisted is not resent");
  const persistOutbox = [...docs.values()].find(row => row.threadId === persistThread._id && row.direction === "out");
  assert.equal(persistOutbox.state, "uncertain");
  assert.deepEqual(await call("admin-token", persistArgs), { ok: false, uncertain: true });
  assert.equal(sentPayloads.length, beforePersistFailure + 1, "a post-provider persistence failure cannot trigger a duplicate email");

  const replayNewerInbound = put("email_messages", {
    threadId: thread._id, direction: "in", sender: email, recipient: "bookings@dbcinemarentals.com",
    subject: thread.subject, text: "Another question", at: Date.now() + 60_000,
    messageId: "<newer-question@example.invalid>", state: "received", humanRequested: false,
  });
  thread.latestInboundMessageId = replayNewerInbound._id;
  put("messages", { accountId: account._id, sender: "renter", text: replayNewerInbound.text, at: replayNewerInbound.at,
    meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(replayNewerInbound._id) } });
  const sentBeforeReplay = sentPayloads.length;
  assert.deepEqual(await call("admin-token", {}), { ok: true, duplicate: true }, "a delivered reply remains successful when a newer message arrives before retry");
  assert.equal(sentPayloads.length, sentBeforeReplay, "replaying a delivered reply never sends it again");
  await assert.rejects(() => call("admin-token", { text: "Different reply" }), /Retry the same email reply text/);
  await assert.rejects(() => call("admin-token", { replyId: "82345678-1234-1234-1234-123456789abc" }), /newer email arrived/);
  account.emailVerificationRequired = true;
  await assert.rejects(() => call("admin-token", {}), /not linked to the renter's verified conversation/);
  account.emailVerificationRequired = false;
  const persistNewerInbound = put("email_messages", {
    threadId: persistThread._id, direction: "in", sender: persistEmail, recipient: "bookings@dbcinemarentals.com",
    subject: persistThread.subject, text: "Following up", at: Date.now() + 60_000, state: "received", humanRequested: false,
  });
  persistThread.latestInboundMessageId = persistNewerInbound._id;
  put("messages", { accountId: persistAccount._id, sender: "renter", text: persistNewerInbound.text, at: persistNewerInbound.at,
    meta: { channel: "email", emailThreadId: String(persistThread._id), emailMessageId: String(persistNewerInbound._id) } });
  assert.deepEqual(await call("admin-token", persistArgs), { ok: false, uncertain: true }, "a newer message does not hide an uncertain prior delivery");
  assert.equal(sentPayloads.length, sentBeforeReplay, "neither stale nor unauthorized replay dispatches email");

  const recoveryThread = put("email_threads", { email: "recovery@example.invalid", subject: "Recovery", replyKey: "0123456789abcdef01234567", status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "in", lastText: "Question", unreadOwner: 1 });
  const recoveryInbound = put("email_messages", { threadId: recoveryThread._id, direction: "in", sender: recoveryThread.email, recipient: "bookings@dbcinemarentals.com", subject: recoveryThread.subject, text: "Question", at: Date.now(), messageId: "<recovery-one@example.invalid>", state: "received" });
  recoveryThread.latestInboundMessageId = recoveryInbound._id;
  const recoveryDispatches = [];
  const recoverySend = (replyId, forceRepeat = false) => inbox.sendOwnerReply.handler({
    runMutation: async (ref, args) => {
      const name = String(ref).split('.').at(-1);
      if (name === 'reserveOwnerReply') return inbox.reserveOwnerReply.handler({ db }, args);
      if (name === 'finishOwnerReply') return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, args);
      throw Error(`Unexpected recovery mutation ${name}`);
    },
    runAction: async (_ref, args) => { recoveryDispatches.push(args); return { sent: true, messageId: `<recovery-${recoveryDispatches.length}@example.invalid>` }; },
  }, { token: 'admin-token', threadId: recoveryThread._id, replyId, text: 'We are checking this.', ...(forceRepeat ? { forceRepeat: true } : {}) });
  assert.deepEqual(await recoverySend('recovery-owner-first-0001'), { ok: true });
  assert.deepEqual(await recoverySend('recovery-owner-reload-001'), { ok: false, alreadySent: true });
  assert.equal(recoveryDispatches.length, 1, 'a different request ID after reload cannot repeat an accepted reply');
  assert.deepEqual(await recoverySend('recovery-owner-reload-001', true), { ok: true }, 'an explicitly confirmed repeat is sent');
  assert.deepEqual(await recoverySend('recovery-owner-reload-001', true), { ok: true, duplicate: true }, 'a confirmed repeat remains idempotent on retry');
  const recoveryNext = put("email_messages", { threadId: recoveryThread._id, direction: "in", sender: recoveryThread.email, recipient: "bookings@dbcinemarentals.com", subject: recoveryThread.subject, text: "Any update?", at: Date.now() + 1000, messageId: "<recovery-two@example.invalid>", state: "received" });
  recoveryThread.latestInboundMessageId = recoveryNext._id;
  await assert.rejects(() => recoverySend('recovery-owner-new-force', true), /original reply changed/i, 'confirmation cannot be reused for a new inbound');
  assert.deepEqual(await recoverySend('recovery-owner-new-00002'), { ok: true }, 'a new inbound permits the same words as a new reply');
  assert.equal(recoveryDispatches.length, 3);
  assert.equal(recoveryDispatches[2].to, recoveryThread.email);
  assert.equal(recoveryDispatches[2].inReplyTo, recoveryNext.messageId);

  const inboxRentalThread = put("email_threads", {
    email: rentalEmail, subject: "Rental inbox question", replyKey: "123456789abcdef012345678",
    accountId: rentalAccount._id, bookingId: booking._id, verifiedRenterEmail: rentalEmail,
    status: "open", createdAt: Date.now(), updatedAt: Date.now(), lastAt: Date.now(),
    lastDirection: "in", lastText: "Can we discuss this rental?", unreadOwner: 1,
  });
  const inboxRentalInbound = put("email_messages", {
    threadId: inboxRentalThread._id, bookingId: booking._id, direction: "in", sender: rentalEmail,
    recipient: "bookings@dbcinemarentals.com", subject: inboxRentalThread.subject,
    text: "Can we discuss this rental?", at: Date.now(), messageId: "<admin-inbox-rental@example.invalid>",
    references: [], state: "received", humanRequested: false,
  });
  inboxRentalThread.latestInboundMessageId = inboxRentalInbound._id;
  const inboxRentalChat = put("messages", {
    accountId: rentalAccount._id, bookingId: booking._id, sender: "renter", text: inboxRentalInbound.text,
    at: inboxRentalInbound.at,
    meta: { channel: "email", emailThreadId: String(inboxRentalThread._id), emailMessageId: String(inboxRentalInbound._id) },
  });
  inboxRentalInbound.profileMessageId = inboxRentalChat._id;
  const recipientChecks = [];
  let changeThreadAtDispatch = () => {};
  let mailerRecipientChanged = false;
  const inboxReplyStart = sentPayloads.length;
  const sendInboxRentalReply = (replyId, text) => inbox.sendOwnerReply.handler({
    runMutation: async (ref, args) => {
      const name = String(ref).split(".").at(-1);
      if (name === "reserveOwnerReply") return inbox.reserveOwnerReply.handler({ db }, args);
      if (name === "finishOwnerReply") return inbox.finishOwnerReply.handler({ db, scheduler: { runAfter: async () => {} } }, args);
      if (name === "markChatOwnerReplyUncertain") return inbox.markChatOwnerReplyUncertain.handler({ db }, args);
      if (name === "markEmailReplyRetryable") return inbox.markEmailReplyRetryable.handler({ db }, args);
      throw Error(`Unexpected inbox reply mutation ${name}`);
    },
    runQuery: async (ref, args) => {
      const name = String(ref).split(".").at(-1);
      if (name === "rentalOwnerEmailRecipientCurrent") {
        recipientChecks.push(args);
        changeThreadAtDispatch();
        return inbox.rentalOwnerEmailRecipientCurrent.handler({ db }, args);
      }
      throw Error(`Unexpected inbox reply query ${name}`);
    },
    runAction: async (ref, args) => {
      assert.match(String(ref), /emailMailer\.sendBusinessReply$/);
      sentPayloads.push(args);
      if (mailerRecipientChanged) return { sent: false, recipientChanged: true };
      return { sent: true, messageId: `<admin-inbox-${sentPayloads.length}@example.invalid>` };
    },
  }, { token: "admin-token", threadId: inboxRentalThread._id, replyId, text });
  const inboxRentalReply = await sendInboxRentalReply("admin-inbox-rental-reply-0001", "I can help with that rental.");
  assert.deepEqual(inboxRentalReply, { ok: true }, "an admin inbox reply to a linked rental sends normally");
  const inboxRentalPayload = sentPayloads[inboxReplyStart];
  assert.equal(inboxRentalPayload.to, rentalEmail);
  assert.deepEqual(recipientChecks.at(-1), {
    bookingId: booking._id, accountId: rentalAccount._id, expectedEmail: rentalEmail,
    threadId: inboxRentalThread._id, outboundId: inboxRentalPayload.ownerReplyId, replyKey: inboxRentalThread.replyKey,
  }, "dispatch verifies the exact thread, outbox claim and current rental recipient");
  assert.equal((inboxRentalPayload.html.match(/Open rental conversation/g) ?? []).length, 1, "a linked inbox reply includes one conversation CTA");
  const conversationHref = inboxRentalPayload.html.match(/href="([^"]+)"/)?.[1];
  assert(conversationHref, "the renter email contains a conversation link");
  const conversationUrl = new URL(conversationHref);
  assert.equal(conversationUrl.origin, "https://dbcinemarentals.com");
  assert.equal(conversationUrl.pathname, "/account");
  assert.equal(conversationUrl.searchParams.get("rental"), String(booking._id));
  assert.equal(conversationUrl.hash, "#chat");
  assert.equal(inboxRentalPayload.text, `I can help with that rental.\n\nOpen rental conversation: ${conversationUrl.href}`);
  assert.doesNotMatch(conversationUrl.href, /\/(?:admin|management)(?:\/|[?#]|$)/i, "customer emails never expose an internal admin URL");

  delete inboxRentalInbound.profileMessageId;
  const unmirrored = await sendInboxRentalReply("admin-inbox-rental-reply-0002", "A follow-up for this rental.");
  assert.deepEqual(unmirrored, { ok: true });
  assert.match(sentPayloads.at(-1).html, /Open rental conversation/, "Verified legacy threads still include the exact rental link without a mirrored inbound");
  const countBeforeRecipientChange = sentPayloads.length;
  const currentEmail = rentalAccount.email;
  try {
    rentalAccount.email = "changed-inbox-recipient@example.com";
    assert.deepEqual(await sendInboxRentalReply("admin-inbox-rental-reply-0003", "Private rental update."), { ok: false, recipientChanged: true });
    assert.equal(sentPayloads.length, countBeforeRecipientChange, "A previously linked thread cannot downgrade to an unverified send");
  } finally { rentalAccount.email = currentEmail; }
  changeThreadAtDispatch = () => { inboxRentalThread.quarantineReason = "Thread was placed on hold"; };
  assert.deepEqual(await sendInboxRentalReply("admin-inbox-rental-reply-0004", "Private rental update."), { ok: false, recipientChanged: true });
  assert.equal(sentPayloads.length, countBeforeRecipientChange, "A thread quarantined after its reply is reserved must not reach the email provider");
  delete inboxRentalThread.quarantineReason;
  changeThreadAtDispatch = () => { inboxRentalThread.replyKey = "0123456789abcdef01234567"; };
  assert.deepEqual(await sendInboxRentalReply("admin-inbox-rental-reply-0005", "Follow up after the reply address changes."), { ok: false, recipientChanged: true });
  assert.equal(sentPayloads.length, countBeforeRecipientChange, "A replaced reply route cannot be sent");
  changeThreadAtDispatch = () => {};
  mailerRecipientChanged = true;
  assert.deepEqual(await sendInboxRentalReply("admin-inbox-rental-reply-0006", "Check the latest rental arrangements."), { ok: false, recipientChanged: true });
  const stoppedMail = sentPayloads.at(-1);
  assert.deepEqual(stoppedMail.linkedOwnerReply, {
    threadId: inboxRentalThread._id, accountId: rentalAccount._id, bookingId: booking._id, replyKey: inboxRentalThread.replyKey,
  });
  assert.equal(docs.get(stoppedMail.ownerReplyId).state, "failed", "A mailer-side preflight stop remains a definite unsent outcome");

  const ui = fs.readFileSync(path.join(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
  const inboxUi = fs.readFileSync(path.join(__dirname, "../src/components/admin/RentalInbox.tsx"), "utf8");
  assert.match(ui, /api\.emailInbox\.sendChatOwnerReply/, "the combined admin chat uses the tracked email outbox for email-origin replies");
  assert.match(ui, /email-chat-reply-routing/, "admins are told when the chat composer will send by email");
  assert.match(ui, /emailReplyContext/, "ordinary renter-chat replies continue to use the chat path unless the latest renter message is email-origin");
  assert.match(ui, /email-delivery-unclear/, "the combined admin chat explicitly warns on unclear email delivery");
  assert.match(ui, /emailReplyStatusLoading \|\| emailReplyDeliveryStatus/, "the risky email send is disabled until its delivery state is known");
  assert.match(inboxUi, /Delivery unclear — check before sending again/, "the standalone email inbox uses concise delivery-unclear wording");
  assert.match(inboxUi, /!!replyDeliveryStatus/, "the standalone email send action is paused while a reply outcome is unresolved");

  process.stdout.write("PASS email replies: threading/auth, uncertain delivery visible, alternate-ID retries blocked across inbox/chat, fresh inbound cycle allowed, definite retry, 24h+ idempotency protection, delivery reconciliation, and post-send persistence failure.\n");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

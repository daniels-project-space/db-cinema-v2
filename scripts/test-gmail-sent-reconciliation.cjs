const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const { reconcileGmailSent, linkVerifiedHistory, copyVerifiedHistory, reserveOwnerReply, markChatOwnerReplyUncertain, claimAutomaticReply, markAutomaticReplyUncertain } = load("convex/emailInbox.ts");
const gmailAttempts = load("convex/gmailSendAttempts.ts");
const { dispatchGmailOnce } = load("convex/lib/gmailDispatch.ts");
const { gmailReplyContentDigest } = load("shared/gmailReplyContent.ts");
const { nextStagedSent, sentTriage, retrySentTriage, retrySentReplay, dismissSentTriage, stageSentMessage, finishSync } = load("convex/gmailConnection.ts");

(async () => {
  const mailbox = "info@dbcinemarentals.com";
  put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const connection = put("gmail_connections", { email: mailbox, senderAliasEmail: mailbox, senderAliasVerifiedAt: Date.now(), syncGeneration: 7, syncLeaseUntil: Date.now() + 60_000 });
  const count = put("gmail_sent_staging_counts", { mailbox, count: 1 });
  const staged = put("gmail_sent_staging", { mailbox, messageId: "sent1", stagedAt: Date.now(), dueAt: Date.now() - 1 });
  const thread = put("email_threads", { email: "renter@example.com", subject: "Rental", status: "open", lastAt: 10, lastDirection: "in", lastText: "Hello", createdAt: 10, updatedAt: 10, unreadOwner: 0 });
  const args = { generation: 7, mailbox, gmailId: "sent1", rfcId: "<sent@example.com>", sender: mailbox, recipients: [thread.email], subject: "Re: Rental", text: "Your reply", at: 100, references: ["<parent@example.com>"] };
  assert.equal((await nextStagedSent.handler({ db }, { generation: 7 }))._id, staged._id);
  assert.equal((await reconcileGmailSent.handler({ db }, args)).state, "retry", "out-of-order parent stays queued");
  assert.ok(staged.dueAt > Date.now());
  put("email_messages", { threadId: thread._id, direction: "in", sender: thread.email, recipient: mailbox, messageId: "<parent@example.com>", state: "received", at: 10 });
  await assert.rejects(() => reconcileGmailSent.handler({ db }, { ...args, generation: 6 }), /lease lost/);
  assert.equal((await reconcileGmailSent.handler({ db }, args)).state, "imported");
  assert.equal((tables.get("email_messages") ?? []).find(message => message.providerId === "gmail:sent1")?.transport, "gmail", "Sent imports persist the accepting provider");
  assert.equal(count.count, 0);
  count.count=1;put("gmail_sent_staging",{mailbox,messageId:"sent-private-link",stagedAt:Date.now()});
  const privateLinkArgs={...args,gmailId:"sent-private-link",rfcId:"<sent-private-link@example.com>",text:"Here is the link https://dbcinemarentals.com/account/access?next=verification#PRIVATE_SECRET and https://dbcinemarentals.com/gear"};
  assert.equal((await reconcileGmailSent.handler({db},privateLinkArgs)).state,"imported");
  const sanitized=(tables.get("email_messages")??[]).find(message=>message.providerId==="gmail:sent-private-link");assert.doesNotMatch(sanitized.text,/PRIVATE_SECRET/);assert.match(sanitized.text,/https:\/\/dbcinemarentals\.com\/gear/);
  count.count=1;put("gmail_sent_staging",{mailbox,messageId:"sent-private-link",stagedAt:Date.now()});assert.equal((await reconcileGmailSent.handler({db},privateLinkArgs)).state,"duplicate","sanitized SENT replay remains idempotent");
  assert.equal((await reconcileGmailSent.handler({ db }, args)).state, "stale");
  count.count = 1;
  put("gmail_sent_staging", { mailbox, messageId: "sent1", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, args)).state, "duplicate");
  assert.equal(count.count, 0);
  count.count = 1;
  const mismatch = put("gmail_sent_staging", { mailbox, messageId: "sent2", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent2", rfcId: "<different@example.com>", recipients: ["other@example.com"] })).state, "triage");
  assert.equal(mismatch.triageReason, "Recipient does not match conversation");
  count.count = 2;
  put("gmail_sent_staging", { mailbox, messageId: "sent3", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent3", rfcId: "<different2@example.com>", recipients: [thread.email, "other@example.com"] })).state, "triage");
  count.count = 3;
  const digest = "a".repeat(64);
  put("gmail_send_attempts", { keyDigest: digest, state: "uncertain", messageId: `<rental-${digest}@dbcinemarentals.com>` });
  const reserved = put("gmail_sent_staging", { mailbox, messageId: "sent4", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent4", rfcId: `<rental-${digest}@dbcinemarentals.com>` })).state, "triage");
  assert.equal(reserved.triageReason, "A website send needs reconciliation");
  const securityDigest = "b".repeat(64);
  put("gmail_send_attempts", { keyDigest: securityDigest, state: "accepted", privacyClass: "account_security", messageId: `<rental-${securityDigest}@dbcinemarentals.com>` });
  const securityStage = put("gmail_sent_staging", { mailbox, messageId: "security-code", stagedAt: Date.now() });
  const messageCount = (tables.get("email_messages") ?? []).length;
  count.count++;
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "security-code", rfcId: `<rental-${securityDigest}@dbcinemarentals.com>`, text: "Your one-time code is 135790. https://example.invalid/account/setup#fixture-secret" })).state, "ignored");
  assert.equal((tables.get("email_messages") ?? []).length, messageCount, "security-code emails are never mirrored into customer chat");
  assert.equal(await db.get(securityStage._id), null, "security mail is removed from staging without triage");
  const recoveryDigest = "c".repeat(64);
  const recoveryAttempt = put("gmail_send_attempts", { keyDigest: recoveryDigest, state: "uncertain", privacyClass: "account_security", messageId: `<rental-${recoveryDigest}@dbcinemarentals.com>`, credentialConnectionId: connection._id, credentialGeneration: 0, createdAt: Date.now(), generation: 2, owner: "d".repeat(64) });
  const recoveryCode = put("account_codes", { email: thread.email, gmailAttemptKey: recoveryDigest, deliveryTransport: "gmail", deliveryState: "uncertain" });
  const recoveryArgs = { ...args, gmailId: "security-recovery", rfcId: recoveryAttempt.messageId, at: Date.now(), text: "Your one-time code is 135790. https://example.invalid/#fixture-secret" };
  count.count++; put("gmail_sent_staging", { mailbox, messageId: recoveryArgs.gmailId, stagedAt: Date.now() });
  await reconcileGmailSent.handler({ db }, { ...recoveryArgs, recipients: ["wrong@example.com"] });
  assert.equal(recoveryAttempt.state, "uncertain", "a SENT message for another recipient cannot resolve a challenge");
  count.count++; put("gmail_sent_staging", { mailbox, messageId: recoveryArgs.gmailId, stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, recoveryArgs)).state, "ignored");
  assert.equal(recoveryAttempt.state, "accepted", "a matching authenticated SENT receipt resolves the exact attempt");
  assert.equal(recoveryAttempt.providerMessageId, recoveryArgs.gmailId);
  assert.equal(recoveryAttempt.generation, 2); assert.equal(recoveryAttempt.owner, "d".repeat(64), "reconciliation preserves dispatch fencing");
  assert.equal(recoveryCode.deliveryState, "uncertain", "challenge state is recovered only on the next authoritative prepare");
  assert.equal((tables.get("email_messages") ?? []).length, messageCount);
  assert.doesNotMatch(JSON.stringify(recoveryAttempt), /135790|fixture-secret/);
  const recovered = await load("convex/accountCodeClaims.ts").prepare.handler({ db }, { email: thread.email, purpose: "setup", challengeHash: "fresh-challenge", codeHash: "fresh-code" });
  assert.equal(recovered.email, thread.email, "matched SENT evidence permits a new challenge");
  assert.equal(recoveryCode.deliveryState, "sent");
  count.count = 4;
  put("email_messages", { threadId: thread._id, direction: "out", sender: mailbox, recipient: thread.email, text: args.text, messageId: "<failed@example.com>", state: "failed", at: 50 });
  put("gmail_sent_staging", { mailbox, messageId: "sent5", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent5", rfcId: "<failed@example.com>" })).state, "triage");
  process.env.ADMIN_TOKEN = "admin-secret";
  connection.sentDeferredStart = "100";
  connection.sentReplayGap = "Gmail SENT replay gap: missing";
  const deniedTriage = await sentTriage.handler({ db }, { token: "bad" });
  assert.equal(deniedTriage.authorized, false); assert.equal(deniedTriage.mailbox, undefined, "unauthorized requests must not expose the connected mailbox");
  await assert.rejects(() => retrySentReplay.handler({ db }, { token: "bad", mailbox: mailbox }), /unauthorized/);
  const adminTriage = await sentTriage.handler({ db }, { token: "admin-secret" });
  assert.equal(adminTriage.replayGap, true); assert.equal(adminTriage.mailbox, mailbox, "the authorized triage link uses the connected mailbox");
  const replacementMailbox = "dbcinemarentals@gmail.com";
  const replacementStaged = put("gmail_sent_staging", {
    mailbox: replacementMailbox, messageId: "sent4", stagedAt: Date.now(), dueAt: Number.MAX_SAFE_INTEGER, triageReason: "No matched parent",
  });
  const replacementCount = put("gmail_sent_staging_counts", { mailbox: replacementMailbox, count: 1 });
  connection.email = replacementMailbox;
  assert.equal(await retrySentReplay.handler({ db }, { token: "admin-secret", mailbox }), false);
  assert.equal(connection.sentReplayGap, "Gmail SENT replay gap: missing");
  assert.equal(await retrySentTriage.handler({ db }, { token: "admin-secret", mailbox, messageId: "sent4" }), false);
  assert.equal(await dismissSentTriage.handler({ db }, { token: "admin-secret", mailbox, messageId: "sent4" }), false);
  assert.equal(replacementStaged.triageReason, "No matched parent");
  assert.equal(replacementCount.count, 1);
  await db.delete(replacementStaged._id);
  await db.delete(replacementCount._id);
  connection.email = mailbox;
  assert.equal(await retrySentReplay.handler({ db }, { token: "admin-secret", mailbox: mailbox }), true);
  assert.equal(connection.sentDeferredStart, "100", "retry never discards the recovery cursor");
  await assert.rejects(() => retrySentTriage.handler({ db }, { token: "bad", mailbox: mailbox, messageId: "sent4" }), /unauthorized/);
  assert.ok((await sentTriage.handler({ db }, { token: "admin-secret" })).items.some(item => item.messageId === "sent4"));
  assert.equal(await retrySentTriage.handler({ db }, { token: "admin-secret", mailbox: mailbox, messageId: "sent4" }), true);
  assert.equal(reserved.triageReason, undefined);
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent4", rfcId: `<rental-${digest}@dbcinemarentals.com>` })).state, "triage", "retry must not bypass uncertainty");
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent-rfc-collision", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent-rfc-collision" })).state, "triage", "different Gmail messages sharing an RFC ID must not be dropped");
  count.count++;
  const aged = put("gmail_sent_staging", { mailbox, messageId: "sent-aged", stagedAt: Date.now() - 8 * 86_400_000, dueAt: Number.MAX_SAFE_INTEGER, triageReason: "Reply has no matched parent" });
  assert.equal(await retrySentTriage.handler({ db }, { token: "admin-secret", mailbox: mailbox, messageId: "sent-aged" }), true);
  assert.equal((await reconcileGmailSent.handler({ db }, { ...args, gmailId: "sent-aged", rfcId: "<aged@example.com>", references: ["<not-yet@example.com>"] })).state, "retry", "manual retry gets a fresh dependency window");
  assert.ok(aged.stagedAt < aged.retryStartedAt, "preserve original staged timestamp for audit");
  const account = put("accounts", { email: "other-renter@example.com", normalizedEmail: "other-renter@example.com", emailVerifiedAt: 1 });
  const booking = put("bookings", { accountId: "accounts-other" });
  const privateThread = put("email_threads", { email: account.email, verifiedRenterEmail: account.email, accountId: account._id, bookingId: booking._id, lastAt: 10 });
  put("email_messages", { threadId: privateThread._id, direction: "in", sender: account.email, recipient: mailbox, messageId: "<private-parent@example.com>", state: "received", at: 10 });
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent6", stagedAt: Date.now() });
  const privateArgs = { ...args, gmailId: "sent6", rfcId: "<private-sent@example.com>", recipients: [account.email], references: ["<private-parent@example.com>"] };
  assert.equal((await reconcileGmailSent.handler({ db }, privateArgs)).state, "triage", "foreign booking must not import");
  booking.accountId = account._id;
  const transactionalRfc="<rental-transactional@example.com>";
  put("email_messages",{threadId:privateThread._id,bookingId:booking._id,direction:"out",sender:mailbox,recipient:account.email,subject:"Invoice",text:"Your invoice",state:"sent",providerId:"rental-email:delivery-1",transport:"gmail",gmailMessageId:"gmail-transactional",messageId:transactionalRfc,at:11});
  count.count++;put("gmail_sent_staging",{mailbox,messageId:"gmail-transactional",stagedAt:Date.now()});
  const transactional={...args,gmailId:"gmail-transactional",rfcId:transactionalRfc,recipients:[account.email],subject:"Invoice",text:"Your invoice",references:[]};
  assert.equal((await reconcileGmailSent.handler({db},transactional)).state,"duplicate","late Gmail SENT replay matches the recorded transactional RFC identity");
  count.count++;put("gmail_sent_staging",{mailbox,messageId:"gmail-transactional",stagedAt:Date.now()});
  assert.equal((await reconcileGmailSent.handler({db},{...transactional,skippedAttachments:true})).state,"duplicate","an exact already-confirmed receipt can discard an unread attachment replay");
  count.count++;put("gmail_sent_staging",{mailbox,messageId:"gmail-rfc-collision",stagedAt:Date.now()});
  assert.equal((await reconcileGmailSent.handler({db},{...transactional,gmailId:"gmail-rfc-collision",skippedAttachments:true})).state,"triage","a different Gmail ID cannot reuse a transactional RFC identity with an unread attachment");
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent7", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...privateArgs, gmailId: "sent7", rfcId: "<private-sent-2@example.com>" })).state, "imported");
  const mirrored = await db.query("messages").collect();
  assert.equal(mirrored.length, 1, "a verified rental email appears in the same chat");
  assert.equal(mirrored[0].accountId, account._id);
  assert.equal(mirrored[0].bookingId, booking._id);
  assert.equal(mirrored[0].sender, "owner");
  assert.equal(mirrored[0].at, privateArgs.at, "preserve the sent time for chronological history");
  const chat = await db.query("chat_threads").first();
  assert.equal(chat.unreadRenter, 0, "historical imports do not create notification counts");
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent7", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...privateArgs, gmailId: "sent7", rfcId: "<private-sent-2@example.com>" })).state, "duplicate");
  assert.equal((await db.query("messages").collect()).length, 1, "replays never duplicate a chat message");
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent-live", stagedAt: Date.now() - 3600_000, historical: false });
  const liveArgs = { ...privateArgs, gmailId: "sent-live", rfcId: "<private-live@example.com>", at: Date.now() - 3600_000 };
  chat.escalated = true;
  chat.escalatedAt = liveArgs.at - 60_000;
  const jobsForLiveReply = [];
  const liveContext = { db, scheduler: { runAfter: async (...values) => jobsForLiveReply.push(values) } };
  assert.equal((await reconcileGmailSent.handler(liveContext, liveArgs)).state, "imported");
  assert.equal(chat.unreadRenter, 1, "new Gmail replies increment renter unread even after delayed reconciliation");
  assert.equal(booking.chatUnreadRenter, 1);
  assert.equal(chat.lastHumanActivityAt, liveArgs.at, "Gmail owner replies move the human activity anchor");
  assert.ok(jobsForLiveReply.some(job => String(job[1]).endsWith("autoResumeGaffer")), "Gaffer return is rescheduled from the human reply");
  assert.equal((await db.query("renter_notifications").collect()).length, 1);
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent-live", stagedAt: Date.now(), historical: false });
  assert.equal((await reconcileGmailSent.handler(liveContext, liveArgs)).state, "duplicate");
  assert.equal(chat.unreadRenter, 1, "replay cannot increase unread twice");
  assert.equal((await db.query("renter_notifications").collect()).length, 1, "replay cannot notify twice");
  chat.renterReadAt = liveArgs.at;
  chat.renterReadCreationTime = Number.MAX_SAFE_INTEGER;
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent-stale", stagedAt: Date.now() - 7200_000, historical: false });
  assert.equal((await reconcileGmailSent.handler(liveContext, { ...liveArgs, gmailId: "sent-stale", rfcId: "<private-stale@example.com>", at: Date.now() - 7200_000 })).state, "imported");
  assert.equal(chat.unreadRenter, 1, "mail before the read marker is visible silently without a stale notification");
  assert.equal(chat.lastHumanActivityAt, liveArgs.at, "old recovered mail cannot restart Gaffer's human timer");
  const quarantined = put("email_messages", { threadId: privateThread._id, direction: "in", sender: account.email, recipient: mailbox, messageId: "<quarantined@example.com>", quarantineReason: "Untrusted reply", state: "received", at: 10 });
  count.count++;
  put("gmail_sent_staging", { mailbox, messageId: "sent-quarantined", stagedAt: Date.now() });
  assert.equal((await reconcileGmailSent.handler({ db }, { ...privateArgs, gmailId: "sent-quarantined", rfcId: "<sent-quarantined@example.com>", references: [quarantined.messageId] })).state, "triage");
  assert.equal((await db.query("messages").collect()).length, 3, "quarantined parent content must not be linked");
  const quarantinedThread = put("email_threads", { email: account.email, quarantineReason: "Untrusted conversation", lastAt: 10, updatedAt: 10 });
  const quarantinedThreadMessage = put("email_messages", { threadId: quarantinedThread._id, direction: "in", sender: account.email, recipient: mailbox, text: "Private quarantined content", state: "received", at: 10 });
  const jobs = [];
  const scheduler = { runAfter: async (...values) => jobs.push(values) };
  await linkVerifiedHistory.handler({ db, scheduler }, { accountId: account._id, cursor: null });
  assert.equal(quarantinedThread.accountId, undefined, "quarantined conversations are never claimed by email match");
  quarantinedThread.accountId = account._id;
  quarantinedThread.verifiedRenterEmail = account.email;
  const foreignBooking = put("bookings", { accountId: "accounts-foreign" });
  const foreignMessage = put("email_messages", { threadId: privateThread._id, bookingId: foreignBooking._id, direction: "in", sender: account.email, recipient: mailbox, text: "Foreign booking content", state: "received", at: 10 });
  const foreignThread = put("email_threads", { email: account.email, accountId: account._id, verifiedRenterEmail: account.email, bookingId: foreignBooking._id, lastAt: 10, updatedAt: 10 });
  const foreignThreadMessage = put("email_messages", { threadId: foreignThread._id, direction: "in", sender: account.email, recipient: mailbox, text: "Foreign rental conversation", state: "received", at: 10 });
  await copyVerifiedHistory.handler({ db, scheduler }, { accountId: account._id, threadId: quarantinedThread._id, cursor: null });
  await copyVerifiedHistory.handler({ db, scheduler }, { accountId: account._id, threadId: privateThread._id, cursor: null });
  await copyVerifiedHistory.handler({ db, scheduler }, { accountId: account._id, threadId: foreignThread._id, cursor: null });
  assert.equal(quarantinedThreadMessage.profileMessageId, undefined, "quarantined threads are never copied even if already linked");
  assert.equal(quarantined.profileMessageId, undefined, "quarantined messages within a verified thread are never copied");
  assert.equal(foreignMessage.profileMessageId, undefined, "foreign-booking messages never fall back to general chat");
  assert.equal(foreignThreadMessage.profileMessageId, undefined, "foreign-booking thread history is never copied");

  const outboundRecipient = put("accounts", {
    email: "website-reply@example.com", normalizedEmail: "website-reply@example.com", emailVerifiedAt: 1,
  });
  const replyBooking = put("bookings", { accountId: outboundRecipient._id });
  const replyThread = put("email_threads", {
    email: outboundRecipient.email, verifiedRenterEmail: outboundRecipient.email,
    accountId: outboundRecipient._id, bookingId: replyBooking._id, subject: "Pickup arrangements",
    status: "open", unreadOwner: 1, lastAt: 10, updatedAt: 10,
  });
  const parent = put("email_messages", {
    threadId: replyThread._id, direction: "in", sender: outboundRecipient.email,
    recipient: mailbox, state: "received", messageId: "<website-parent@example.com>",
    providerId: "gmail:website-parent", providerThreadId: "website-thread", at: 10,
  });
  const draft = { threadId: replyThread._id, replyId: "website-reply-fixture-1", text: "Thanks, I can help with that." };
  const reservedReply = await reserveOwnerReply.handler(liveContext, draft);
  assert.equal(reservedReply.state, "claimed");
  assert.equal(reservedReply.providerThreadId, parent.providerThreadId);
  const identity = { keyDigest: "e".repeat(64), payloadDigest: "f".repeat(64), owner: "a".repeat(64) };
  const emailBody = draft.text + "\n\nOpen rental conversation";
  const ownerReplyContentDigest = await gmailReplyContentDigest(emailBody);
  let dispatches = 0;
  const runDelivery = () => dispatchGmailOnce({
    ...identity,
    claim: fields => gmailAttempts.claim.handler(liveContext, { ...fields, ownerReplyId: reservedReply.outboundId, ownerReplyKey: reservedReply.deliveryKey, ownerReplyContentDigest }),
    beginDispatch: fields => gmailAttempts.beginDispatch.handler(liveContext, fields),
    failBeforeDispatch: fields => gmailAttempts.failBeforeDispatch.handler(liveContext, fields),
    finish: fields => gmailAttempts.finish.handler(liveContext, fields),
    prepare: async messageId => messageId,
    send: async () => { dispatches++; throw new Error("Gmail accepted the message but the response was lost"); },
  });
  assert.deepEqual(await runDelivery(), { status: "uncertain" });
  const inboxBeforeUncertain = { lastAt: replyThread.lastAt, updatedAt: replyThread.updatedAt, unreadOwner: replyThread.unreadOwner };
  await markChatOwnerReplyUncertain.handler(liveContext, { threadId: replyThread._id, outboundId: reservedReply.outboundId });
  assert.deepEqual({ lastAt: replyThread.lastAt, updatedAt: replyThread.updatedAt, unreadOwner: replyThread.unreadOwner }, inboxBeforeUncertain,
    "An uncertain provider receipt does not move the conversation or invalidate its current unread snapshot");
  await markChatOwnerReplyUncertain.handler(liveContext, { threadId: replyThread._id, outboundId: reservedReply.outboundId });
  assert.deepEqual({ lastAt: replyThread.lastAt, updatedAt: replyThread.updatedAt, unreadOwner: replyThread.unreadOwner }, inboxBeforeUncertain,
    "An exact receipt retry does not reorder the inbox");
  const reply = await db.get(reservedReply.outboundId);
  const boundAttempt = await db.get(reply.gmailOwnerReplyAttempt);
  assert.equal(reply.state, "uncertain");
  assert.equal(boundAttempt.state, "uncertain");
  assert.equal((await reserveOwnerReply.handler(liveContext, draft)).state, "uncertain");
  const anotherOutboxRow = put("email_messages", {
    ...draft, direction: "out", chatSender: "owner", state: "processing", leaseUntil: Date.now() + 60_000,
    providerId: `out:${reservedReply.deliveryKey}`,
  });
  assert.equal((await gmailAttempts.claim.handler(liveContext, { ...identity, ownerReplyId: anotherOutboxRow._id, ownerReplyKey: reservedReply.deliveryKey, ownerReplyContentDigest })).status, "uncertain");
  assert.equal(anotherOutboxRow.gmailOwnerReplyAttempt, undefined, "another reply cannot adopt this attempt or trigger fallback");
  await db.delete(anotherOutboxRow._id);

  const websiteReceipt = {
    ...args, gmailId: "website-sent", rfcId: boundAttempt.messageId, recipients: [outboundRecipient.email],
    subject: reservedReply.subject, text: emailBody,
    contentDigest: await gmailReplyContentDigest(emailBody.replaceAll("\n", "\r\n") + "\r\n"),
    at: Date.now(), references: [parent.messageId], providerThreadId: parent.providerThreadId,
  };
  function stageWebsiteReceipt() {
    count.count++;
    return put("gmail_sent_staging", { mailbox, messageId: websiteReceipt.gmailId, stagedAt: Date.now(), historical: false });
  }
  async function expectWebsiteReceiptHeld(receipt, label) {
    const stagedReceipt = stageWebsiteReceipt();
    assert.equal((await reconcileGmailSent.handler(liveContext, receipt)).state, "triage", label);
    assert.equal(reply.state, "uncertain");
    assert.equal(boundAttempt.state, "uncertain");
    assert.equal(reply.profileMessageId, undefined);
    await db.delete(stagedReceipt._id);
    count.count--;
  }
  await expectWebsiteReceiptHeld({ ...websiteReceipt, recipients: [account.email] }, "a different recipient cannot settle a bound reply");
  await expectWebsiteReceiptHeld({ ...websiteReceipt, references: [] }, "a missing RFC reply reference cannot settle a bound reply");
  await expectWebsiteReceiptHeld({ ...websiteReceipt, contentDigest: await gmailReplyContentDigest("Different body") }, "a different body cannot settle a bound reply");
  await expectWebsiteReceiptHeld({ ...websiteReceipt, providerThreadId: "different-thread" }, "a different Gmail thread cannot settle a bound reply");
  const collidingOutbound = put("email_messages", {
    threadId: privateThread._id, direction: "out", state: "sent", gmailMessageId: websiteReceipt.gmailId,
  });
  await expectWebsiteReceiptHeld(websiteReceipt, "a conflicting provider ID cannot settle a bound reply");
  await db.delete(collidingOutbound._id);
  connection.credentialGeneration = 2;
  await expectWebsiteReceiptHeld(websiteReceipt, "a different credential generation cannot settle a bound reply");
  connection.credentialGeneration = boundAttempt.credentialGeneration;
  connection.disconnectGeneration = 8;
  const disconnectedReceipt = stageWebsiteReceipt();
  await assert.rejects(() => reconcileGmailSent.handler(liveContext, websiteReceipt), /lease lost/);
  await db.delete(disconnectedReceipt._id);
  count.count--;
  connection.disconnectGeneration = undefined;

  const laterQuestion = put("email_messages", { threadId: replyThread._id, bookingId: replyBooking._id,
    direction: "in", sender: outboundRecipient.email, recipient: mailbox, state: "received", text: "Could you confirm another pickup time?",
    providerId: "gmail:website-new-question", messageId: "<website-new-question@example.com>", providerThreadId: parent.providerThreadId, at: websiteReceipt.at + 1 });
  await db.patch(replyThread._id, { lastAt: laterQuestion.at, lastText: laterQuestion.text, lastDirection: "in", latestInboundMessageId: laterQuestion._id, unreadOwner: 2, status: "human_requested" });
  const beforeWebsiteRecovery = (await db.query("renter_notifications").collect()).length;
  const acceptedReceipt = stageWebsiteReceipt();
  assert.equal((await reconcileGmailSent.handler(liveContext, websiteReceipt)).state, "duplicate");
  assert.equal(await db.get(acceptedReceipt._id), null);
  assert.equal(boundAttempt.state, "accepted");
  assert.equal(boundAttempt.providerMessageId, websiteReceipt.gmailId);
  const returnReceipt = { id: boundAttempt._id, generation: boundAttempt.generation, owner: identity.owner, outcome: "accepted", providerMessageId: websiteReceipt.gmailId, providerThreadId: websiteReceipt.providerThreadId };
  assert.equal(await gmailAttempts.finish.handler(liveContext, returnReceipt), true, "the matching HTTP receipt can still complete after SENT reconciliation");
  assert.equal(await gmailAttempts.finish.handler(liveContext, { ...returnReceipt, providerMessageId: "different-receipt" }), false);
  assert.equal(reply.state, "sent");
  assert.equal(reply.error, undefined);
  assert.equal(reply.gmailMessageId, websiteReceipt.gmailId);
  assert.equal(replyThread.lastText, laterQuestion.text, "Resolving the prior send keeps the newer renter question visible in the inbox");
  assert.equal(replyThread.lastAt, laterQuestion.at);
  assert.equal(replyThread.lastDirection, "in");
  assert.equal(replyThread.unreadOwner, 2);
  assert.equal(replyThread.status, "human_requested");
  const recoveredChat = await db.get(reply.profileMessageId);
  assert.equal(recoveredChat.text, draft.text, "the chat uses the stored reply, not the provider body or email footer");
  assert.equal(recoveredChat.bookingId, replyBooking._id);
  assert.equal(recoveredChat.accountId, outboundRecipient._id);
  assert.equal((await reserveOwnerReply.handler(liveContext, draft)).state, "sent", "refreshing the exact request sees the settled reply");
  stageWebsiteReceipt();
  assert.equal((await reconcileGmailSent.handler(liveContext, websiteReceipt)).state, "duplicate");
  assert.equal((await db.query("messages").collect()).filter(message => message.bookingId === replyBooking._id).length, 1);
  assert.equal((await db.query("renter_notifications").collect()).length, beforeWebsiteRecovery + 1);
  assert.equal(dispatches, 1, "read-only recovery never sends another email");

  const botRecipient = put("accounts", {
    email: "gaffer-reply@example.com", normalizedEmail: "gaffer-reply@example.com", emailVerifiedAt: 1,
  });
  const botThread = put("email_threads", {
    email: botRecipient.email, accountId: botRecipient._id, verifiedRenterEmail: botRecipient.email,
    subject: "Delivery information", status: "open", unreadOwner: 1, lastAt: Date.now(),
  });
  const botInbound = put("email_messages", {
    threadId: botThread._id, direction: "in", sender: botRecipient.email, recipient: mailbox, state: "processing",
    providerId: "gmail:gaffer-parent", messageId: "<gaffer-parent@example.com>", providerThreadId: "gaffer-thread", at: Date.now(),
  });
  botThread.latestInboundMessageId = botInbound._id;
  const botText = "We can quote delivery using your postcode.";
  connection.syncPendingMessageIds = ["gaffer-parent"];
  const botClaim = await claimAutomaticReply.handler(liveContext, {
    threadId: botThread._id, inboundId: botInbound._id, text: botText, humanRequested: false, resolvedInquiry: true,
    gmailLease: { generation: 7, historical: false },
  });
  assert.equal(botClaim.state, "claimed");
  const botAttemptIdentity = { keyDigest: "9".repeat(64), payloadDigest: "8".repeat(64), owner: "7".repeat(64) };
  const botContentDigest = await gmailReplyContentDigest(botText);
  const sentBotAttempt = await gmailAttempts.claim.handler(liveContext, {
    ...botAttemptIdentity, ownerReplyId: botClaim.outboundId, ownerReplyKey: botClaim.deliveryKey, ownerReplyContentDigest: botContentDigest,
  });
  assert.equal(sentBotAttempt.status, "claimed", "the Gmail attempt should bind to the exact reserved Gaffer reply");
  assert.equal(await gmailAttempts.beginDispatch.handler(liveContext, { ...sentBotAttempt, owner: botAttemptIdentity.owner }), true);
  connection.syncPendingMessageIds = [];
  await gmailAttempts.finish.handler(liveContext, { ...sentBotAttempt, owner: botAttemptIdentity.owner, outcome: "uncertain" });
  await markAutomaticReplyUncertain.handler(liveContext, {
    threadId: botThread._id, inboundId: botInbound._id, outboundId: botClaim.outboundId, error: "Synthetic SMTP response lost",
    claimToken: botClaim.automaticReplyClaimToken,
  });
  const botReceipt = {
    ...args, gmailId: "gaffer-sent", rfcId: sentBotAttempt.messageId, recipients: [botRecipient.email], text: botText,
    contentDigest: botContentDigest, at: Date.now(), references: [botInbound.messageId], providerThreadId: botInbound.providerThreadId,
  };
  const stageBotReceipt = () => {
    count.count++;
    return put("gmail_sent_staging", { mailbox, messageId: botReceipt.gmailId, stagedAt: Date.now(), historical: false });
  };
  const unsafeBotReceipt = stageBotReceipt();
  assert.equal((await reconcileGmailSent.handler(liveContext, { ...botReceipt, references: [] })).state, "triage");
  const botReply = await db.get(botClaim.outboundId);
  assert.equal(botReply.state, "uncertain");
  assert.equal(botInbound.state, "uncertain");
  await db.delete(unsafeBotReceipt._id);
  count.count--;
  stageBotReceipt();
  assert.equal((await reconcileGmailSent.handler(liveContext, botReceipt)).state, "duplicate");
  assert.equal(botReply.state, "sent");
  assert.equal(botInbound.state, "replied");
  assert.equal(botThread.status, "closed");
  assert.equal((await db.get(botReply.profileMessageId))?.sender, "bot");
  stageBotReceipt();
  assert.equal((await reconcileGmailSent.handler(liveContext, botReceipt)).state, "duplicate");
  assert.equal((await db.query("messages").collect()).filter(message => message.accountId === botRecipient._id).length, 1);
  assert.equal(jobsForLiveReply.filter(job => String(job[1]).endsWith("emailResolvedSummary") && job[2]?.outboundId === botReply._id).length, 1);

  const oldCount = count.count;
  await assert.rejects(() => dismissSentTriage.handler({ db }, { token: "bad", mailbox: mailbox, messageId: "sent5" }), /unauthorized/);
  assert.equal(await dismissSentTriage.handler({ db }, { token: "admin-secret", mailbox: mailbox, messageId: "sent5" }), true);
  assert.equal(count.count, oldCount - 1);
  const disposition = await db.query("gmail_sent_dispositions").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", "sent5")).unique();
  assert.equal(disposition.reason, "Conflicting outbound message identity");
  assert.equal(await dismissSentTriage.handler({ db }, { token: "admin-secret", mailbox: mailbox, messageId: "sent5" }), false);
  connection.syncPendingMessageIds = ["sent5"];
  assert.equal(await stageSentMessage.handler({ db }, { generation: 7, messageId: "sent5", historical: false }), true);
  assert.equal(count.count, oldCount - 1, "replay must honor explicit dismissal without filling the queue again");
  for (let index = 0; index < 55; index++) put("gmail_sent_staging", { mailbox, messageId: `page-${index}`, stagedAt: Date.now() + index, dueAt: Number.MAX_SAFE_INTEGER, triageReason: "manual" });
  const firstPage = await sentTriage.handler({ db }, { token: "admin-secret" });
  const secondPage = await sentTriage.handler({ db }, { token: "admin-secret", cursor: firstPage.nextCursor });
  assert.equal(firstPage.items.length, 50);
  assert.ok(secondPage.items.length > 0 && !secondPage.items.some(item => firstPage.items.some(other => other.messageId === item.messageId)), "triage pages expose distinct rows beyond the first 50");
  await finishSync.handler({ db }, { generation: 7, error: "History checkpoint expired; historical recovery is required." });
  assert.equal((await sentTriage.handler({ db }, { token: "admin-secret" })).inboundHistoryGap, true, "expired inbound history is explicitly flagged even after a later rescan");
  connection.syncLeaseUntil = 0;
  await assert.rejects(() => nextStagedSent.handler({ db }, { generation: 7 }), /lease lost/);
  console.log("Gmail SENT parent retry, ownership, duplicate and lease tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

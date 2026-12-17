const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

const chat = load("convex/chat.ts");
const renterChat = load("convex/rentalChat.ts");
const rentalChat = load("convex/rentalChat.ts");
const { GAFFER_AUTO_RESUME_MS } = load("convex/lib/rentalChat.ts");
const rentalRequests = load("convex/rentalRequests.ts");
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;
process.env.ADMIN_TOKEN = "fixture-admin";
assert.equal(GAFFER_AUTO_RESUME_MS, 4 * 60 * 60 * 1000, "Gaffer returns after four idle hours");

const account = put("accounts", { email: "chat-idle@test.invalid" });
const otherAccount = put("accounts", { email: "other-chat-idle@test.invalid" });
const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed", paidConfirmedAt:now, stripePaymentIntentId:"pi_chat_idle_fixture", verificationProvider:"didit", idVerifyStatus:"verified", idVerificationSource:"didit", idVerifiedAt:now, verificationChecks:{identity:"approved",selfie:"approved",address:"approved"}, lineItems:[{title:"Camera kit",qty:1,start:now,end:now+86400000}] });
put("sessions", { token: "renter", accountId: account._id, expiresAt: now + 24 * 60 * 60 * 1000 });
put("sessions", { token: "other-renter", accountId: otherAccount._id, expiresAt: now + 24 * 60 * 60 * 1000 });

function latestTimer() {
  const item = [...scheduled].reverse().find((entry) => entry[2]?.expectedUpdatedAt);
  assert(item, "human handoff schedules an idle return");
  return item;
}

async function recoverWatchdog() {
  const start = scheduled.length;
  await chat.recoverGafferAutoResume.handler(ctx, {});
  const jobs = scheduled.slice(start).filter(entry => entry[1] === "chat.recoverGafferAutoResumeThread");
  for (const job of jobs) await chat.recoverGafferAutoResumeThread.handler(ctx, job[2]);
}

function gafferReplyForLatestRenter() {
  const latest = [...(tables.get("messages") ?? [])].reverse().find((message) => message.sender === "renter");
  assert(latest, "the renter message is persisted");
  assert(scheduled.some((entry) => entry[2]?.messageId === latest._id), "Gaffer replies only after a new renter message");
}

async function offerHumanForLatestRenter(bookingId) {
  const renter = [...(tables.get("messages") ?? [])].reverse().find((message) => message.sender === "renter" && message.bookingId === bookingId);
  const thread = tables.get("chat_threads").find((item) => item.accountId === account._id && item.bookingId === bookingId);
  await db.patch(renter._id, { text: "Please connect me with a person." });
  await chat._postBot.handler(ctx, { accountId: account._id, bookingId, replyTo: renter._id, generation: thread.gafferGeneration ?? 0, text: "Would you like me to connect you with a human from our team?" });
  const botMessage = [...(tables.get("messages") ?? [])].reverse().find((message) => message.sender === "bot" && message.bookingId === bookingId);
  if (renter._id === thread.firstRenterMessageId) {
    const updatedThread = tables.get("chat_threads").find((item) => item.accountId === account._id && item.bookingId === bookingId);
    assert.equal(String(updatedThread.notificationPromptMessageId), String(botMessage._id), "the first answer in each thread anchors the notification prompt");
    const renterView = await renterChat.messages.handler(ctx, { token: "renter", bookingId, admin: false, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(String(renterView.notificationPromptMessageId), String(botMessage._id), "the renter's matching conversation receives that prompt anchor");
    assert(renterView.page.some((message) => String(message._id) === String(botMessage._id)), "the answer is present in the conversation before its anchored prompt can render");
  }
  return botMessage._id;
}

(async () => {
  try {
    await chat.send.handler(ctx, { token: "renter", text: "Account question" });
    await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "Rental question" });
    const threads = tables.get("chat_threads").filter((thread) => thread.accountId === account._id);
    assert.equal(threads.length, 2, "account enquiries share one thread while each rental remains separate");
    assert.equal(threads.filter((thread) => thread.bookingId == null).length, 1);
    assert.equal(threads.filter((thread) => thread.bookingId === booking._id).length, 1);

    await chat.requestHuman.handler(ctx, { token: "renter", offerMessageId: await offerHumanForLatestRenter(undefined) });
    assert.deepEqual(await chat.myTeamSupportStatus.handler(ctx, { token: "renter" }), { teamHandling: true });
    assert.deepEqual(await chat.myTeamSupportStatus.handler(ctx, { token: "renter", bookingId: booking._id }), { teamHandling: false });
    assert.equal(await chat.myTeamSupportStatus.handler(ctx, { token: "missing-session", bookingId: booking._id }), null);
    await assert.rejects(chat.myTeamSupportStatus.handler(ctx, { token: "other-renter", bookingId: booking._id }), /not available|unauthorized/i);
    const cancellingRental = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed", cancellationDecision: { customerChoice: "refund" } });
    assert.deepEqual(await chat.myTeamSupportStatus.handler(ctx, { token: "renter", bookingId: cancellingRental._id }), { teamHandling: false, hasCancellationStatus: true });
    await assert.rejects(chat.myTeamSupportStatus.handler(ctx, { token: "other-renter", bookingId: cancellingRental._id }), /not available|unauthorized/i);
    const accountTimer = latestTimer()[2];
    assert.equal(latestTimer()[0], 4 * 60 * 60 * 1000, "account support uses a four-hour idle handoff");
    const accountMessagesAtHandoff = tables.get("messages").length;
    now = accountTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, accountTimer), { resumed: true });
    assert.equal(tables.get("messages").length, accountMessagesAtHandoff, "account support timer never sends an unsolicited message");
    assert.equal(threads.find((thread) => thread.bookingId == null).escalated, false);
    await chat.send.handler(ctx, { token: "renter", text: "I still need account help." });
    gafferReplyForLatestRenter();
    const supportThread = threads.find((thread) => thread.bookingId == null);
    const firstPromptAnchor = String(supportThread.notificationPromptMessageId);
    const latestSupportQuestion = [...tables.get("messages")].reverse().find((message) => message.sender === "renter" && message.bookingId == null);
    await chat._postBot.handler(ctx, { accountId: account._id, replyTo: latestSupportQuestion._id, generation: supportThread.gafferGeneration ?? 0, text: "The answer is in your account settings." });
    assert.equal(String(supportThread.notificationPromptMessageId), firstPromptAnchor, "later support answers do not duplicate or move the one-time invitation");

    await chat.requestHuman.handler(ctx, { token: "renter", bookingId: booking._id, offerMessageId: await offerHumanForLatestRenter(booking._id) });
    assert.deepEqual(await chat.myTeamSupportStatus.handler(ctx, { token: "renter", bookingId: booking._id }), { teamHandling: true });
    const initialTimer = latestTimer()[2];
    assert.equal(latestTimer()[0], GAFFER_AUTO_RESUME_MS);
    const messageCountAtHandoff = tables.get("messages").length;

    now = initialTimer.expectedActivityAt + 3 * 60 * 60 * 1000;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, initialTimer), { resumed: false, rescheduled: true }, "a previously scheduled three-hour timer waits for the new four-hour deadline");
    assert.equal(latestTimer()[0], 60 * 60 * 1000);
    now = initialTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS - 1;
    const early = await chat.autoResumeGaffer.handler(ctx, initialTimer);
    assert.deepEqual(early, { resumed: false, rescheduled: true });

    const thread = tables.get("chat_threads").find((item) => item.bookingId === booking._id);
    now = initialTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    await db.patch(thread._id, { tgMessageId: 41 });
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, initialTimer), { resumed: true });
    assert.equal(thread.escalated, false);
    const resumedGeneration = thread.gafferGeneration;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, initialTimer), { resumed: false }, "a replay of the completed timer cannot change state again");
    assert.equal(thread.gafferGeneration, resumedGeneration, "a replay cannot advance the Gaffer generation twice");
    assert.equal(thread.tgMessageId, undefined, "the automatic resume retires its old Telegram reply target");
    const messageCountAfterAutoResume = tables.get("messages").length;
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 41, text: "A delayed reply to the old alert." }), { ok: false });
    assert.equal(thread.escalated, false, "a stale Telegram reply cannot reopen a completed human handoff");
    assert.equal(tables.get("messages").length, messageCountAfterAutoResume, "a stale reply cannot append another owner message");
    await db.patch(thread._id, { tgMessageId: 49 });
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 49, text: "A stale legacy alert reply." }), { ok: false, stale: true }, "legacy Telegram pointers cannot revive a handoff after Gaffer resumes");
    assert.equal(thread.tgMessageId, undefined, "a stale legacy pointer is retired when observed");
    await db.patch(thread._id, { tgMessageId: 48 });
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 48, text: "/gaffer" }), { ok: true, duplicate: true });
    assert.equal(thread.tgMessageId, undefined, "a stale hand-back command also retires legacy pointers");
    assert.equal(tables.get("messages").length, messageCountAtHandoff, "the timer never sends an unsolicited message");

    await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "I still need help" });
    gafferReplyForLatestRenter();

    await chat.requestHuman.handler(ctx, { token: "renter", bookingId: booking._id, offerMessageId: await offerHumanForLatestRenter(booking._id) });
    const staleTimer = latestTimer()[2];
    await db.patch(thread._id, { tgMessageId: 42 });
    now += 60 * 60 * 1000;
    await chat._adminReply.handler(ctx, { tgMessageId: 42, text: "We are checking this for you." });
    const refreshedTimer = latestTimer()[2];
    assert.notEqual(refreshedTimer.expectedActivityAt, staleTimer.expectedActivityAt, "a real human reply restarts the four-hour idle window");

    now = staleTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, staleTimer), { resumed: false }, "older timer cannot end an active human handoff");
    now = refreshedTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, refreshedTimer), { resumed: true });
    assert.equal(thread.escalated, false);

    await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "I have another complicated question." });
    await chat.requestHuman.handler(ctx, { token: "renter", bookingId: booking._id, offerMessageId: await offerHumanForLatestRenter(booking._id) });
    const beforeSystemMessage = latestTimer()[2];
    now = beforeSystemMessage.expectedActivityAt + 60 * 60 * 1000;
    await chat.postSystem.handler(ctx, { accountId: account._id, bookingId: booking._id, text: "The pickup time was updated." });
    const afterSystemMessage = latestTimer()[2];
    assert.equal(afterSystemMessage.expectedActivityAt, beforeSystemMessage.expectedActivityAt, "system messages do not extend the human idle window");
    now = beforeSystemMessage.expectedActivityAt + 2 * 60 * 60 * 1000;
    await db.patch(thread._id, { closedAt: now - 1 });
    await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "I still need help." });
    assert.equal(thread.closedAt, undefined, "a renter reply reopens the same handoff thread");
    assert.equal(latestTimer()[2].expectedActivityAt, beforeSystemMessage.expectedActivityAt, "renter messages do not extend the human idle window");
    now = beforeSystemMessage.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    const pendingQuestion = [...tables.get("messages")].reverse().find((message) => message.sender === "renter" && message.bookingId === booking._id);
    const pendingAnswers = () => scheduled.filter((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === pendingQuestion._id).length;
    assert.equal(pendingAnswers(), 0, "messages during human ownership are not sent to Gaffer early");
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, beforeSystemMessage), { resumed: true }, "Gaffer resumes four hours after the last human activity despite renter or system messages");
    assert.equal(thread.escalated, false);
    assert.equal(pendingAnswers(), 2, "an unanswered question is queued immediately and once for recovery after Gaffer returns");
    const pendingJobs = scheduled.filter((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === pendingQuestion._id);
    assert.deepEqual(pendingJobs.map((entry) => entry[0]).sort((left, right) => left - right), [0, 45_000], "recovery is delayed, not a duplicate immediate answer");
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, beforeSystemMessage), { resumed: false });
    assert.equal(pendingAnswers(), 2, "replaying the timer cannot queue either answer again");
    const pendingGeneration = thread.gafferGeneration;
    const newerQuestion = await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "Please check my latest dates." });
    assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: pendingQuestion._id, generation: pendingGeneration, text: "An outdated answer" }), false, "a newer renter question fences off the queued answer");
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", bookingId: booking._id, gaffer: false });
    assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: newerQuestion.messageId, generation: pendingGeneration, text: "An answer after takeover" }), false, "a new human takeover fences off the queued answer");
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", bookingId: booking._id, gaffer: true });

    await rentalRequests.submit.handler(ctx, {
      token: "renter", bookingId: booking._id, requestId: "rental-change-request-0001", kind: "refund",
      detail: "Please review my refund request.",
    });
    const requestTimer = latestTimer()[2];
    assert.equal(thread.escalated, true, "refund review requests hand off to the team");
    await db.patch(thread._id, { tgMessageId: 42 });
    const resumeMessagesBefore = tables.get("messages").filter((message) => message.text === "Gaffer is back to help with this rental.").length;
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 42, text: "/gaffer" }), { ok: true });
    assert.equal(thread.escalated, false, "the explicit /gaffer command reactivates the assistant");
    assert.equal(thread.tgMessageId, undefined, "a completed handoff no longer accepts replies against its stale Telegram pointer");
    assert.equal(tables.get("messages").filter((message) => message.text === "Gaffer is back to help with this rental.").length, resumeMessagesBefore + 1);
    const afterFirstResume = tables.get("messages").length;
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 42, text: "/gaffer" }), { ok: false }, "a replayed Telegram command cannot append another resume message");
    assert.equal(tables.get("messages").length, afterFirstResume);
    now = requestTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, requestTimer), { resumed: false }, "the scheduled timer cannot reprocess a handoff already resumed explicitly");
    assert.equal(thread.escalated, false);

    await chat.send.handler(ctx, { token: "renter", bookingId: booking._id, text: "Please connect me to the team again." });
    await chat.requestHuman.handler(ctx, { token: "renter", bookingId: booking._id, offerMessageId: await offerHumanForLatestRenter(booking._id) });
    const renterResumeTimer = latestTimer()[2];
    await db.patch(thread._id, { tgMessageId: 43 });
    const messageCountBeforeRenterResume = tables.get("messages").length;
    assert.deepEqual(await chat.resumeGaffer.handler(ctx, { token: "renter", bookingId: booking._id }), { ok: true });
    assert.deepEqual(await chat.myTeamSupportStatus.handler(ctx, { token: "renter", bookingId: booking._id }), { teamHandling: false });
    assert.equal(thread.escalated, false, "the renter can resume Gaffer during a human handoff");
    assert.equal(thread.tgMessageId, undefined, "renter resume invalidates the prior Telegram reply target");
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 43, text: "A delayed reply after renter resume." }), { ok: false });
    assert.equal(thread.escalated, false, "a delayed team reply cannot undo a renter's resume choice");
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, renterResumeTimer), { resumed: false }, "the stale four-hour timer cannot act after renter resume");
    assert.equal(tables.get("messages").length, messageCountBeforeRenterResume + 1, "resume writes one status message and stale work writes none");

    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: account._id, gaffer: false });
    const handoffMessages = tables.get("messages").length;
    const handoffThread = tables.get("chat_threads").find((item) => item.accountId === account._id && item.bookingId == null);
    const handoffGeneration = handoffThread.gafferGeneration;
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: account._id, gaffer: false });
    assert.equal(tables.get("messages").length, handoffMessages, "retrying an unchanged handoff does not duplicate the chat announcement");
    assert.equal(handoffThread.gafferGeneration, handoffGeneration, "retrying an unchanged handoff preserves the active timer generation");
    assert.equal(supportThread.escalated, true, "manual human takeover starts the same four-hour lifecycle");
    const firstManualTimer = latestTimer()[2];
    now += 60 * 1000;
    const renterDuringHandoff = await chat.send.handler(ctx, {
      token: "renter",
      text: "Could someone update me?",
      requestId: "human-owned-renter-message-0001",
    });
    assert.equal(renterDuringHandoff.handledByHuman, true, "a new renter message stays with the team while the handoff is active");
    assert.equal(supportThread.escalated, true, "a renter message cannot reactivate Gaffer before the hand-back deadline");
    assert.equal(latestTimer()[2].expectedActivityAt, firstManualTimer.expectedActivityAt, "a renter message does not move the human-activity deadline");
    const messagesBeforeRetry = tables.get("messages").length;
    const scheduledBeforeRetry = scheduled.length;
    const renterRetry = await chat.send.handler(ctx, {
      token: "renter",
      text: "Could someone update me?",
      requestId: "human-owned-renter-message-0001",
    });
    assert.equal(renterRetry.duplicate, true, "retrying a renter message during handoff does not create new activity");
    assert.equal(tables.get("messages").length, messagesBeforeRetry, "the renter retry does not duplicate the message");
    assert.equal(scheduled.length, scheduledBeforeRetry, "the renter retry does not create a second handoff or timer");
    await db.patch(supportThread._id, { tgMessageId: 44 });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: account._id, gaffer: true });
    assert.equal(supportThread.escalated, false, "admin hand-back restores Gaffer");
    const handbackMessages = tables.get("messages").length;
    const handbackGeneration = supportThread.gafferGeneration;
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: account._id, gaffer: true });
    assert.equal(tables.get("messages").length, handbackMessages, "retrying hand-back does not duplicate its announcement");
    assert.equal(supportThread.gafferGeneration, handbackGeneration, "retrying hand-back leaves Gaffer's generation unchanged");
    assert.equal(supportThread.tgMessageId, undefined, "admin hand-back invalidates the previous Telegram reply target");
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, firstManualTimer), { resumed: false }, "a manual hand-back invalidates the old scheduled timer");
    assert.deepEqual(await chat._adminReply.handler(ctx, { tgMessageId: 44, text: "A delayed reply after admin hand-back." }), { ok: false });
    assert.equal(supportThread.escalated, false, "a stale Telegram reply cannot undo admin hand-back");

    const humanFirstAccount = put("accounts", { email: "human-first-chat@test.invalid" });
    put("sessions", { token: "human-first-renter", accountId: humanFirstAccount._id, expiresAt: now + 24 * 60 * 60 * 1000 });
    await chat.send.handler(ctx, { token: "human-first-renter", text: "Please have someone check this for me.", requestId: "human-first-chat-question-0001" });
    const humanFirstThread = tables.get("chat_threads").find((item) => item.accountId === humanFirstAccount._id && item.bookingId == null);
    const humanFirstQuestion = tables.get("messages").find((item) => item.accountId === humanFirstAccount._id && item.sender === "renter");
    assert.equal(String(humanFirstThread.firstRenterMessageId), String(humanFirstQuestion._id), "the new support thread records the first renter message before a human reply");
    assert.equal(humanFirstThread.notificationPromptMessageId, undefined, "no invitation is anchored before the first response");
    await db.patch(humanFirstThread._id, { escalated: true, tgMessageId: 901 });
    await chat._adminReply.handler(ctx, { tgMessageId: 901, text: "A team member has picked this up." });
    const firstHumanAnswer = tables.get("messages").find((item) => item.accountId === humanFirstAccount._id && item.sender === "owner");
    assert.equal(String(humanFirstThread.notificationPromptMessageId), String(firstHumanAnswer._id), "a human-first support response anchors the invitation to the actual answer");
    const initialHumanConversation = await renterChat.messages.handler(ctx, { token: "human-first-renter", admin: false, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(String(initialHumanConversation.notificationPromptMessageId), String(firstHumanAnswer._id), "the renter UI receives the first human-answer anchor");
    assert(initialHumanConversation.page.some((message) => String(message._id) === String(firstHumanAnswer._id)), "the first human answer is loaded before the prompt can render beside it");

    await db.patch(humanFirstThread._id, { closedAt: now - 1 });
    const followUp = await chat.send.handler(ctx, { token: "human-first-renter", text: "I have one more question.", requestId: "human-first-chat-question-0002" });
    assert.equal(followUp.handledByHuman, true, "reopening the support chat keeps the conversation with the team");
    assert.equal(humanFirstThread.closedAt, undefined, "reopening the chat does not create a duplicate thread");
    await db.patch(humanFirstThread._id, { tgMessageId: 902 });
    await chat._adminReply.handler(ctx, { tgMessageId: 902, text: "We have checked that for you." });
    assert.equal(String(humanFirstThread.notificationPromptMessageId), String(firstHumanAnswer._id), "repeat human replies and reopened chats do not move or duplicate the invitation anchor");
    const reopenedHumanConversation = await renterChat.messages.handler(ctx, { token: "human-first-renter", admin: false, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(String(reopenedHumanConversation.notificationPromptMessageId), String(firstHumanAnswer._id), "reopening the same thread preserves its one-time invitation");

    const supportRecovery = put("accounts", { email: "support-recovery@test.invalid" });
    put("sessions", { token: "support-recovery", accountId: supportRecovery._id, expiresAt: now + 24 * 60 * 60 * 1000 });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: supportRecovery._id, gaffer: false });
    const supportRecoveryTimer = latestTimer()[2];
    now += 1000;
    const supportQuestion = await chat.recordGafferUserMessage.handler(ctx, { token: "support-recovery", text: "Can you help with my account?", requestId: "support-recovery-question-0001" });
    now = supportRecoveryTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, supportRecoveryTimer), { resumed: true });
    assert.deepEqual(scheduled.filter((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === supportQuestion.messageId).map(entry => entry[0]).sort((left, right) => left - right), [0, 45_000], "account-support questions receive the same immediate and delayed recovery as rental questions");

    const humanOnly = put("accounts", { email: "human-only@test.invalid" });
    put("sessions", { token: "human-only", accountId: humanOnly._id, expiresAt: now + 24 * 60 * 60 * 1000 });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: humanOnly._id, gaffer: false });
    const humanOnlyTimer = latestTimer()[2];
    now += 1000;
    const humanRequest = await chat.send.handler(ctx, { token: "human-only", text: "Please connect me to a person." });
    now = humanOnlyTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, humanOnlyTimer), { resumed: true });
    assert.equal(scheduled.filter((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === humanRequest.messageId).length, 0, "human requests are never automatically rerouted to Gaffer after handoff");

    const watchdogAccount = put("accounts", { email: "resume-watchdog@test.invalid" });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: watchdogAccount._id, gaffer: false });
    const watchdogThread = tables.get("chat_threads").find(row => row.accountId === watchdogAccount._id);
    const abandonedTimer = latestTimer()[2];
    now = abandonedTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS + 60_000;
    const beforeRecovery = scheduled.length;
    await recoverWatchdog();
    const recovery = scheduled.slice(beforeRecovery).find(entry => entry[1] === "chat.autoResumeGaffer" && entry[2]?.accountId === watchdogAccount._id);
    assert(recovery, "the watchdog retries a failed or missing four-hour scheduled job");
    const afterRecovery = scheduled.length;
    await recoverWatchdog();
    assert.equal(scheduled.slice(afterRecovery).filter(entry => entry[2]?.accountId === watchdogAccount._id).length, 0, "repeated watchdog runs do not immediately duplicate the retry");
    now += 1000;
    await load("convex/lib/rentalChat.ts").postRentalMessage(ctx, { accountId: watchdogAccount._id, sender: "owner", text: "I am helping now." });
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, recovery[2]), { resumed: false }, "a recovered stale timer cannot override new human activity");
    const currentTimer = latestTimer()[2];
    now = currentTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS + 60_000;
    const beforeRetry = scheduled.length;
    await recoverWatchdog();
    const currentRecovery = scheduled.slice(beforeRetry).find(entry => entry[1] === "chat.autoResumeGaffer" && entry[2]?.accountId === watchdogAccount._id);
    assert(currentRecovery);
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, currentRecovery[2]), { resumed: true });
    assert.equal(watchdogThread.gafferResumeRecoveryAt, undefined);
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, currentRecovery[2]), { resumed: false }, "replayed recovered jobs do not resume twice");
    const legacyAccount = put("accounts", { email: "legacy-resume@test.invalid" });
    const legacyThread = put("chat_threads", { accountId: legacyAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS - 5000 });
    const legacyAnchor = legacyThread.updatedAt;
    const beforeLegacyDispatch = scheduled.length;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    const legacyWorker = scheduled.slice(beforeLegacyDispatch).find(entry => entry[1] === "chat.recoverGafferAutoResumeThread" && entry[2]?.threadId === legacyThread._id);
    assert(legacyWorker);
    assert.equal(legacyThread.escalatedAt, legacyAnchor, "the dispatcher freezes the legacy handoff anchor before asynchronous recovery");
    await load("convex/lib/rentalChat.ts").postRentalMessage(ctx, { accountId: legacyAccount._id, sender: "renter", text: "An update while I wait." });
    await chat.recoverGafferAutoResumeThread.handler(ctx, legacyWorker[2]);
    assert(Number.isSafeInteger(legacyThread.gafferResumeRecoveryAt), "legacy handoffs acquire a bounded recovery deadline");
    const legacyTimer = [...scheduled].reverse().find(entry => entry[1] === "chat.autoResumeGaffer" && entry[2]?.accountId === legacyAccount._id);
    assert(legacyTimer);
    assert.equal(legacyTimer[2].expectedActivityAt, legacyAnchor, "renter messages between dispatch and worker do not restart the human idle clock");
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, legacyTimer[2]), { resumed: true }, "an overdue legacy handoff can resume");
    const failedAccount = put("accounts", { email: "resume-failure@test.invalid" });
    const failedThread = put("chat_threads", { accountId: failedAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now, gafferResumeRecoveryAttempts: 3 });
    await recoverWatchdog();
    assert.equal(failedThread.gafferResumeRecoveryAt, Number.MAX_SAFE_INTEGER, "repeated scheduler failures stop retrying");
    assert((tables.get("admin_notifications") ?? []).some(row => row.eventKey === `gaffer-resume-failure:${failedThread._id}:0` && row.kind === "gaffer_resume_failure" && !row.accountId && !row.bookingId), "the team receives an accurately categorized, unlinked alert when recovery is exhausted");
    const orphan = put("chat_threads", { accountId: "accounts_missing", escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now });
    const validAfterOrphan = put("accounts", { email: "after-orphan@test.invalid" });
    const validThread = put("chat_threads", { accountId: validAfterOrphan._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now });
    await recoverWatchdog();
    assert.equal(orphan.gafferResumeRecoveryAt, Number.MAX_SAFE_INTEGER, "missing ownership is quarantined instead of blocking the batch");
    assert.equal(validThread.gafferResumeRecoveryAttempts, 1, "another valid handoff in the same batch is still scheduled");
    const orphanNotice = (tables.get("admin_notifications") ?? []).find(row => row.eventKey === `gaffer-resume-failure:${orphan._id}:0`);
    assert.equal(orphanNotice, undefined, "an orphaned handoff does not create an unactionable alert");
    const restrictedAccount = put("accounts", { email: "restricted-handoff@test.invalid", blockedAt: now });
    const restrictedThread = put("chat_threads", { accountId: restrictedAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now, gafferResumeRecoveryAttempts: 3 });
    await recoverWatchdog();
    assert.equal(restrictedThread.gafferResumeRecoveryAt, Number.MAX_SAFE_INTEGER);
    assert(!(tables.get("admin_notifications") ?? []).some(row => row.eventKey === `gaffer-resume-failure:${restrictedThread._id}:0`), "exhaustion for a restricted account also stays silent");
    const restoredRental = put("bookings", { accountId: restrictedAccount._id, guestEmail: restrictedAccount.email, status: "confirmed" });
    const suspendedAnchor = now - GAFFER_AUTO_RESUME_MS - 1000;
    const restoredSupport = put("accounts", { email: "support-unblocked@test.invalid", blockedAt: now });
    const supportAfterRestriction = put("chat_threads", { accountId: restoredSupport._id, escalated: true, escalatedAt: suspendedAnchor, updatedAt: suspendedAnchor, gafferGeneration: 7 });
    await chat.autoResumeGaffer.handler(ctx, { accountId: restoredSupport._id, expectedUpdatedAt: suspendedAnchor, expectedActivityAt: suspendedAnchor, expectedGeneration: 7 });
    assert.equal(supportAfterRestriction.gafferResumeSuspendedGeneration, 7);
    const restoredThread = put("chat_threads", { accountId: restrictedAccount._id, bookingId: restoredRental._id, escalated: true, escalatedAt: suspendedAnchor, updatedAt: suspendedAnchor, gafferGeneration: 5 });
    const restoredTimer = { accountId: restrictedAccount._id, bookingId: restoredRental._id, expectedUpdatedAt: suspendedAnchor, expectedActivityAt: suspendedAnchor, expectedGeneration: 5 };
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, restoredTimer), { resumed: false });
    assert.equal(restoredThread.gafferResumeSuspendedGeneration, 5, "only the temporarily restricted generation is marked for reopening");
    put("sessions", { token: "test-restricted-renter", accountId: restrictedAccount._id, expiresAt: now + 60_000 });
    await assert.rejects(chat.send.handler(ctx, { token: "test-restricted-renter", bookingId: restoredRental._id, text: "Can you check this rental?" }), /unauthorized/);
    assert.equal(restoredThread.escalated, true, "a still restricted renter cannot resume a handoff");
    await db.patch(restrictedAccount._id, { blockedAt: undefined });
    put("sessions", { token: "foreign-restored-renter", accountId: otherAccount._id, expiresAt: now + 60_000 });
    await assert.rejects(chat.send.handler(ctx, { token: "foreign-restored-renter", bookingId: restoredRental._id, text: "Can you check this rental?" }), /not available/);
    assert.equal(restoredThread.escalated, true, "an unrelated renter cannot resume the suspended rental");
    put("sessions", { token: "restored-renter", accountId: restrictedAccount._id, expiresAt: now + 60_000 });
    const restoredAnswer = await chat.send.handler(ctx, { token: "restored-renter", bookingId: restoredRental._id, requestId: "restored-renter-question-0001", text: "Can you check this rental?" });
    assert.equal(restoredAnswer.handledByHuman, false);
    assert.equal(restoredThread.escalated, false);
    assert.equal(restoredThread.gafferGeneration, 6);
    assert.equal(restoredThread.gafferResumeSuspendedGeneration, undefined);
    const restoredReplies = () => scheduled.filter(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === restoredAnswer.messageId);
    assert.deepEqual(restoredReplies().map(entry => entry[0]), [0, 45_000]);
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, restoredTimer), { resumed: false }, "a stale timer cannot change the resumed generation");
    await chat.send.handler(ctx, { token: "restored-renter", bookingId: restoredRental._id, requestId: "restored-renter-question-0001", text: "Can you check this rental?" });
    assert.equal(restoredReplies().length, 2, "retrying the restored renter message cannot add another reply pair");
    await db.patch(restoredSupport._id, { blockedAt: undefined });
    put("sessions", { token: "support-unblocked", accountId: restoredSupport._id, expiresAt: now + 60_000 });
    const storefrontRecovery = await chat.recordGafferUserMessage.handler(ctx, { token: "support-unblocked", requestId: "restored-storefront-question-0001", text: "Can you help me choose equipment?" });
    assert.equal(storefrontRecovery.handledByHuman, false, "storefront chat can return from restriction too");
    assert.equal(supportAfterRestriction.escalated, false);
    assert.equal(restrictedThread.gafferResumeSuspendedGeneration, undefined, "scheduler exhaustion during a restriction is not reclassified as a suspension");
    const exhaustedAccount = await db.get(failedThread.accountId);
    put("sessions", { token: "exhausted-renter", accountId: exhaustedAccount._id, expiresAt: now + 60_000 });
    const exhaustedQuestion = await chat.recordGafferUserMessage.handler(ctx, { token: "exhausted-renter", requestId: "exhausted-storefront-question-001", text: "Could you help me?" });
    assert.equal(exhaustedQuestion.handledByHuman, true, "a separately exhausted handoff remains in team review");
    const faultAccount = put("accounts", { email: "watchdog-fault@test.invalid" });
    const faultThread = put("chat_threads", { accountId: faultAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now });
    const independentAccount = put("accounts", { email: "watchdog-independent@test.invalid" });
    const independentThread = put("chat_threads", { accountId: independentAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now });
    const beforeIsolatedDispatch = scheduled.length;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    const isolatedJobs = scheduled.slice(beforeIsolatedDispatch).filter(entry => entry[1] === "chat.recoverGafferAutoResumeThread");
    const faultyJob = isolatedJobs.find(entry => entry[2].threadId === faultThread._id);
    const independentJob = isolatedJobs.find(entry => entry[2].threadId === independentThread._id);
    assert(faultyJob && independentJob, "the bounded dispatcher creates independently executed per-thread jobs");
    const failingCtx = { ...ctx, db: { ...db, get: async id => { if (id === faultAccount._id) throw Error("synthetic row read failure"); return db.get(id); } } };
    await assert.rejects(() => chat.recoverGafferAutoResumeThread.handler(failingCtx, faultyJob[2]), /synthetic row read failure/);
    const beforeIndependent = scheduled.length;
    await chat.recoverGafferAutoResumeThread.handler(ctx, independentJob[2]);
    assert(scheduled.slice(beforeIndependent).some(entry => entry[1] === "chat.autoResumeGaffer" && entry[2].accountId === independentAccount._id), "a failing row does not block another thread's recovery");
    const beforeReplay = scheduled.length;
    await chat.recoverGafferAutoResumeThread.handler(ctx, independentJob[2]);
    assert.equal(scheduled.length, beforeReplay, "replaying the same dispatched worker cannot enqueue another timer");
    now = faultThread.gafferResumeRecoveryAt;
    const beforeFaultRetry = scheduled.length;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    let retriedFault = scheduled.slice(beforeFaultRetry).find(entry => entry[1] === "chat.recoverGafferAutoResumeThread" && entry[2].threadId === faultThread._id);
    assert(retriedFault, "a failed worker remains eligible for a bounded retry");
    await assert.rejects(() => chat.recoverGafferAutoResumeThread.handler(failingCtx, retriedFault[2]), /synthetic row read failure/);
    now = faultThread.gafferResumeRecoveryAt;
    const beforeThirdFault = scheduled.length;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    retriedFault = scheduled.slice(beforeThirdFault).find(entry => entry[1] === "chat.recoverGafferAutoResumeThread" && entry[2].threadId === faultThread._id);
    assert(retriedFault);
    await assert.rejects(() => chat.recoverGafferAutoResumeThread.handler(failingCtx, retriedFault[2]), /synthetic row read failure/);
    now = faultThread.gafferResumeRecoveryAt;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    assert.equal(faultThread.gafferResumeRecoveryAt, Number.MAX_SAFE_INTEGER, "a consistently crashing child is quarantined by the coordinator after three attempts");
    const faultNotice = (tables.get("admin_notifications") ?? []).find(row => row.eventKey === `gaffer-resume-failure:${faultThread._id}:0`);
    assert(faultNotice && faultNotice.kind === "gaffer_resume_failure" && !faultNotice.accountId, "a verified current owner still receives one unlinked alert if the worker repeatedly fails");
    const freshAccount = put("accounts", { email: "watchdog-fresh-human@test.invalid" });
    const freshThread = put("chat_threads", { accountId: freshAccount._id, escalated: true, updatedAt: now - GAFFER_AUTO_RESUME_MS, gafferResumeRecoveryAt: now });
    const beforeFreshDispatch = scheduled.length;
    await chat.recoverGafferAutoResume.handler(ctx, {});
    const staleWorker = scheduled.slice(beforeFreshDispatch).find(entry => entry[1] === "chat.recoverGafferAutoResumeThread" && entry[2].threadId === freshThread._id);
    assert(staleWorker);
    await load("convex/lib/rentalChat.ts").postRentalMessage(ctx, { accountId: freshAccount._id, sender: "owner", text: "I am helping." });
    const afterHumanReply = scheduled.length;
    await chat.recoverGafferAutoResumeThread.handler(ctx, staleWorker[2]);
    assert.equal(scheduled.length, afterHumanReply, "a worker dispatched before fresh human activity cannot enqueue a stale resume");
    const changedOwner = put("accounts", { email: "changed-owner@test.invalid" });
    const changedBooking = put("bookings", { accountId: changedOwner._id, status: "confirmed" });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: changedOwner._id, bookingId: changedBooking._id, gaffer: false });
    const changedThread = tables.get("chat_threads").find(row => row.accountId === changedOwner._id && row.bookingId === changedBooking._id);
    const changedTimer = latestTimer()[2];
    const differentOwner = put("accounts", { email: "different-owner@test.invalid" });
    await db.patch(changedBooking._id, { accountId: differentOwner._id });
    now = changedTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, changedTimer), { resumed: false }, "an original timer cannot resume a transferred rental");
    assert.equal(changedThread.escalated, true);
    assert.equal(changedThread.gafferResumeRecoveryAt, Number.MAX_SAFE_INTEGER);
    const transferNotice = (tables.get("admin_notifications") ?? []).find(row => row.eventKey === `gaffer-resume-failure:${changedThread._id}:${changedThread.gafferGeneration ?? 0}`);
    assert.equal(transferNotice, undefined, "a transferred rental does not alert the old handoff");
    await chat.autoResumeGaffer.handler(ctx, changedTimer);
    assert(!(tables.get("admin_notifications") ?? []).some(row => row.eventKey.startsWith(`gaffer-resume-failure:${changedThread._id}:`)), "replaying an invalidated timer stays silent");
    const blockedAccount = put("accounts", { email: "blocked-resume@test.invalid" });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: blockedAccount._id, gaffer: false });
    const blockedTimer = latestTimer()[2];
    const blockedThread = tables.get("chat_threads").find(row => row.accountId === blockedAccount._id);
    await db.patch(blockedAccount._id, { blockedAt: now });
    now = blockedTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, blockedTimer), { resumed: false }, "a blocked account cannot be resumed by a stale timer");
    assert.equal(blockedThread.escalated, true);
    const deletedAccount = put("accounts", { email: "deleted-resume@test.invalid" });
    await rentalChat.setHandler.handler(ctx, { token: "fixture-admin", accountId: deletedAccount._id, gaffer: false });
    const deletedTimer = latestTimer()[2];
    await db.delete(deletedAccount._id);
    now = deletedTimer.expectedActivityAt + GAFFER_AUTO_RESUME_MS;
    assert.deepEqual(await chat.autoResumeGaffer.handler(ctx, deletedTimer), { resumed: false }, "a deleted account cannot be resumed");
    console.log("PASS account-wide support, rental threads, four-hour handoff, watchdog recovery, human requests, and stale/replayed work.");
  } finally {
    Date.now = originalNow;
    delete process.env.ADMIN_TOKEN;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

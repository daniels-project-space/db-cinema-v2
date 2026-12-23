const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const { isHumanHandoffRequested, isGmailForwardingConfirmation } = load("src/lib/inboundEmail.ts");
const { BUSINESS_CONTACT_EMAIL, canonicalBusinessFrom, isBusinessSender } = load("shared/businessEmail.ts");

const cases = [
  [true, "Can someone call me?", ""],
  [true, "", "Please contact the owner for me."],
  [true, "", "Could someone from your team call me?"],
  [true, "", "Would your team please contact me directly?"],
  [true, "", "Could you arrange a callback from a real person?"],
  [true, "", "I'd like to speak with a real person about this rental."],
  [true, "", "I need a human, please."],
  [true, "", "I need a human to help me with this booking."],
  [true, "", "I need a human and what happens if I change my dates?"],
  [true, "", "I would like a real person to check my booking."],
  [true, "", "Can a human help me with this?"],
  [true, "", "Could someone from your team review my booking?"],
  [true, "", "Could you have someone from your team get back to me?"],
  [true, "", "Can I speak to Daniel about my booking?"],
  [true, "", "Could Leo please help me?"],
  [true, "Please connect me with Dan", "Do you have an update?"],
  [true, "", "Please put me in touch with a human."],
  [true, "", "Can you get a human to contact me?"],
  [true, "", "Could you get a member of the team to email me?"],
  [true, "Please connect me with the owner", "Do you have an update?"],
  [true, "", "Please don't call me but have someone from your team email me."],
  [true, "", "Please don't call me and I'd like to speak with a human by email."],
  [true, "", "I don't need a callback and I would like to speak to a real person."],
  [true, "Re: Please connect me with the owner", "No need for a human about the camera, but please arrange a callback."],
  [false, "", "I'm filming a human interview; can you recommend a mic kit?"],
  [false, "", "I need a human readable invoice."],
  [false, "", "Could you explain what happens if I need a human?"],
  [false, "", "Please tell me what happens if I want a person."],
  [false, "", "Can you explain whether I need a human?"],
  [false, "", "I don't need a human to help me."],
  [false, "", "Please do not put me in touch with a human."],
  [false, "", "Please do not get a human to contact me."],
  [false, "", "A human can help me if needed."],
  [false, "", "The owner of this camera is listed in the product description."],
  [false, "", "I received an email from a person yesterday."],
  [false, "", "You can talk to a human if you need to."],
  [false, "", "Please do not call me; just send the pricing."],
  [false, "", "Please don't call me and I don't need a human."],
  [false, "", "I received an email from a person yesterday."],
  [false, "", "You can talk to a human if you need to."],
  [false, "", "Please do not call me; just send the pricing."],
  [false, "", "No need for a human, your answer solved it."],
  [false, "", "I do not need a human."],
  [false, "", "I don't want to talk to a person; please send the pricing."],
  [false, "Re: Please connect me with the owner", "No need for a human, your answer solved it."],
  [false, "Re: Can someone call me?", "Please don't call me; email is fine."],
  [false, "Re: Can someone call me?", "Thank you, that worked."],
  [false, "Re: Please connect me with the owner", "Thanks for your help."],
  [true, "Re: Can someone call me?", "Thanks, but can someone call me about the new issue?"],
  [false, "Re: Please connect me with Dan", "No need to speak to Dan anymore."],
  [false, "", "I don't need Leo to help; please send the pricing."],
  [false, "", "Can you recommend Leo lights for my shoot?"],
];

for (const [expected, subject, body] of cases) {
  assert.equal(isHumanHandoffRequested(subject, body), expected, `${subject} ${body}`.trim());
}
assert.equal(isGmailForwardingConfirmation("forwarding-noreply@google.com", "Gmail Forwarding Confirmation - Receive Mail from you@example.com"), true);
assert.equal(isGmailForwardingConfirmation("someone@google.com", "Gmail Forwarding Confirmation"), false, "Only Google's forwarding sender is treated as a setup challenge");
assert.equal(isGmailForwardingConfirmation("forwarding-noreply@google.com", "A different Gmail message"), false);
const inboundRoute = readFileSync(path.join(__dirname, "../src/app/api/email/inbound/route.ts"), "utf8");
const emailInbox = readFileSync(path.join(__dirname, "../convex/emailInbox.ts"), "utf8");
const emailMailer = readFileSync(path.join(__dirname, "../convex/emailMailer.ts"), "utf8");
const contactPage = readFileSync(path.join(__dirname, "../src/app/contact/page.tsx"), "utf8");
const notify = readFileSync(path.join(__dirname, "../convex/notify.ts"), "utf8");
assert.match(inboundRoute, /claim\.state === "busy"[\s\S]{0,240}status: 503/);
assert.match(inboundRoute, /!delivered\?\.ok[\s\S]{0,240}status: 503/);
assert.doesNotMatch(inboundRoute, /status: 202/);
assert.match(inboundRoute, /const forwardingConfirmation = isGmailForwardingConfirmation\(message\.from, safeSubject\)/, "Gmail's setup challenge is identified by its authenticated sender and subject");
assert.match(inboundRoute, /message\.noAutoReply \|\| forwardingConfirmation \? \{ noAutoReply: true \}/, "forwarding confirmations are stored but excluded from automatic replies");
assert.match(inboundRoute, /if \(message\.noAutoReply \|\| forwardingConfirmation \|\| stored\.quarantined\)[\s\S]{0,180}requiresAdminAction/);
assert.match(inboundRoute, /api\.emailInbox\.resolveReplyKey/);
assert.match(inboundRoute, /api\.followUp\.resolveInbound/);
assert.match(inboundRoute, /priorMessage:[\s\S]{0,180}gaffer-follow-up/);
const automaticReply = emailInbox.split("export const sendAssistantReply = action({")[1]?.split("export const sendOwnerReply = action({")[0] ?? "";
assert.match(automaticReply, /const replyTo = gafferReplyAddress\(thread\.replyKey\)/, "Gaffer replies use the private thread-bound return address");
assert.match(automaticReply, /\n\s+replyTo,\n/);
assert.match(automaticReply, /const humanRequested = claim\.humanRequested;/, "retries use the persisted handoff state");
assert.match(automaticReply, /\.\.\.\(humanRequested && thread\.email !== OWNER_EMAIL \? \{ cc: \[OWNER_EMAIL\] \} : \{\}\)/, "only human handoffs CC the owner on Gaffer's customer reply");
assert.match(emailMailer, /sendBusinessMailTracked\(/);
assert.match(emailMailer, /sendBusinessMailTracked\(\{[\s\S]{0,140}to: args\.to/, "Gaffer replies use the tracked Resend sender so provider outcomes reach the central inbox");
const mailer = readFileSync(path.join(__dirname, "../convex/lib/mailer.ts"), "utf8");
assert.equal(isBusinessSender("DB Cinema Rentals <team@dbcinemarentals.com>"), true);
assert.equal(isBusinessSender("team@mail.dbcinemarentals.com"), false, "Subdomains are not implicitly trusted");
assert.equal(isBusinessSender("team@gmail.com"), false, "Personal mailboxes cannot send customer mail");
assert.equal(canonicalBusinessFrom("DB Cinema Rentals <team@dbcinemarentals.com>"), `DB Cinema Rentals <${BUSINESS_CONTACT_EMAIL}>`);
assert.equal(canonicalBusinessFrom("team@gmail.com"), null, "Unverified sender domains fail closed");
assert.match(mailer, /function configuredBusinessSender\(\)[\s\S]{0,120}canonicalBusinessFrom\(process\.env\.RESEND_FROM\)/, "Tracked replies canonicalize the configured sender through the verified DB Cinema domain");
assert.doesNotMatch(mailer, /GMAIL_APP_PASSWORD|nodemailer|smtp\.gmail\.com/i, "The retired Gmail SMTP route stays removed");
assert.match(inboundRoute, /assistant\.humanRequested\s*===\s*true/);
assert.match(inboundRoute, /resolvedInquiry/);
assert.match(emailInbox, /status: humanPending \? "human_requested" : resolved \? "closed" : "open"/);
assert.match(emailInbox, /internal\.notify\.emailResolvedSummary/);
const followUpEmail = notify.split("export const followUpEmail = internalAction({")[1]?.split("/**")[0] ?? "";
assert.match(followUpEmail, /internal\.emailInbox\.sendGafferFollowUp/, "legacy follow-up callers use the centralized, tracked Gaffer email route");
assert.match(followUpEmail, /replyKey: a\.replyKey/);
assert.doesNotMatch(followUpEmail, /sendMail\(|sendBusinessMailTracked\(/, "legacy callers cannot bypass centralized reply threading");
assert.match(notify, /export const emailResolvedSummary/);
assert.match(notify, /gaffer-resolved:/);
assert.match(notify, /ctx\.runMutation\(internal\.emailInbox\.alertResolvedSummaryFailure/);
assert.match(contactPage, /const requestId = attempt\.requestId;/, "both contact paths use the same stored retry key");
assert.match(contactPage, /await submit\(\{ name, email, message, hp, requestId \}\)/, "anonymous contact requests enter the tracked support inbox with an idempotency key");
assert.match(contactPage, /await sendToAccountChat\(\{ token, text: message, requestId \}\)/, "signed-in contact requests stay in the account support chat");
assert.match(inboundRoute, /api\.emailInbox\.markHumanRequested/);
const emailProcessor = inboundRoute.split("async function processGafferInboundEmail(")[1] ?? "";
const gafferAt = emailProcessor.indexOf("await handleChat(");
const urgentAlertAt = emailProcessor.indexOf("api.emailInbox.markHumanRequested");
assert.ok(gafferAt >= 0 && urgentAlertAt > gafferAt, "Gaffer processes the email before an owner alert is scheduled");
const inboundClaim = emailInbox.split("export const claimInbound = mutation({")[1]?.split("async function markEmailHumanRequested")[0] ?? "";
assert.doesNotMatch(inboundClaim, /emailHumanRequestAlert/, "the initial claim does not bypass Gaffer with an owner-only alert");
process.stdout.write("Inbound email human escalation intent checks passed.\n");

async function checkOwnerAlertLifecycle() {
  const inbox = load("convex/emailInbox.ts");
  const adminNotices = load("convex/adminNotifications.ts");
  const managerNotices = load("convex/managerNotifications.ts");
  const { ownerConversationUrl } = load("shared/ownerConversationRoute.ts");
  const secret = "scoped-inbound-notification-fixture";
  process.env.INBOUND_EMAIL_SECRET = secret;
  const now = Date.now();
  const jobs = [];
  const ctx = { db, scheduler: { runAfter: async (delay, reference, args) => jobs.push({ delay, reference, args }) } };
  put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const ordinaryDevice = put("admin_push_subscriptions", { enabled: true, updatedAt: now });
  const handoffOnlyDevice = put("admin_push_subscriptions", { enabled: true, updatedAt: now, renterMessages: false });
  const alertsFor = thread => (tables.get("admin_notifications") ?? []).filter(row => row.emailThreadId === thread._id);
  const deliveriesFor = alert => (tables.get("admin_push_deliveries") ?? []).filter(row => row.notificationId === alert._id);
  const scheduledFor = (reference, id) => jobs.filter(job => job.reference === reference && job.args.inboundId === id);
  let number = 0;

  async function linkedEmail(text) {
    number++;
    const email = `linked-${number}@example.invalid`;
    const account = put("accounts", { email, normalizedEmail: email, emailVerifiedAt: now - 1000 });
    const thread = put("email_threads", { accountId: account._id, email: account.email, verifiedRenterEmail: account.email, replyKey: number.toString(16).padStart(24, "0"), subject: "Rental support", status: "open", unreadOwner: 0 });
    const args = { secret, providerId: `fixture-email-${number}`, references: [], from: account.email, to: "support@example.invalid", subject: "Rental support", text, replyThreadId: thread._id, replyCapabilityKey: thread.replyKey };
    const inbound = await inbox.ingest.handler(ctx, args);
    assert.equal(inbound.accountId, account._id);
    const duplicate = await inbox.ingest.handler(ctx, args);
    assert.equal(duplicate.inboundId, inbound.inboundId);
    assert.equal(duplicate.duplicate, true);
    const message = await db.get(inbound.inboundId);
    const mirror = await db.get(message.profileMessageId);
    assert.equal(mirror.text, text);
    assert.equal(mirror.readByOwner, false);
    assert.equal(thread.unreadOwner, 1);
    const chat = tables.get("chat_threads").find(row => row.accountId === account._id);
    assert.equal(chat.unreadOwner, 1);
    assert.equal(alertsFor(thread).length, 1);
    const [alert] = alertsFor(thread);
    assert.equal(alert.eventKey, `email-inbound:${inbound.inboundId}`);
    assert.equal(alert.kind, "renter_message");
    assert.equal(ownerConversationUrl(alert), `/admin?emailThread=${thread._id}#messages`);
    assert.equal(deliveriesFor(alert).length, 1);
    assert.equal(deliveriesFor(alert)[0].subscriptionId, ordinaryDevice._id);
    return { thread, alert, inboundId: inbound.inboundId };
  }

  const claim = (inboundId, humanRequested = false) => inbox.claimInbound.handler(ctx, { secret, inboundId, humanRequested });
  const requestHuman = inboundId => inbox.markHumanRequested.handler(ctx, { secret, inboundId });
  const explicit = await linkedEmail("Please ask a person to contact me.");
  const [delivered] = deliveriesFor(explicit.alert);
  await db.patch(delivered._id, { status: "sent", attempts: 1 });
  await db.patch(explicit.alert._id, { read: true });
  assert.equal((await claim(explicit.inboundId, true)).state, "claimed");
  assert.equal((await requestHuman(explicit.inboundId)).duplicate, false);
  assert.equal((await requestHuman(explicit.inboundId)).duplicate, true);
  assert.equal(alertsFor(explicit.thread).length, 1, "One email has one owner alert through handoff");
  assert.equal(explicit.alert.kind, "human_request");
  assert.equal(explicit.alert.read, false, "A genuine escalation returns to the unread bell");
  assert.equal(delivered.status, "sent", "The device that got the original alert is never queued again");
  assert.deepEqual(deliveriesFor(explicit.alert).map(row => row.subscriptionId), [ordinaryDevice._id, handoffOnlyDevice._id]);
  assert.equal(scheduledFor("notify.emailHumanRequestAlert", explicit.inboundId).length, 1);
  assert.ok(await adminNotices.currentAdminNotification(ctx, explicit.alert), "A current handoff stays in the inbox");
  const legacyAlert = { ...explicit.alert, eventKey: `email-human-request:${explicit.inboundId}` };
  assert.ok(await adminNotices.currentAdminNotification(ctx, legacyAlert), "Older exact handoff keys still surface");
  const waitingDevice = deliveriesFor(explicit.alert).at(-1);
  assert.ok(await adminNotices.claim.handler(ctx, { deliveryId: waitingDevice._id, claimId: "pending-handoff-push" }));
  await db.patch(explicit.alert._id, { managerStatus: "queued", managerAttempts: 0, managerDueAt: 0 });
  const waitingManager = await managerNotices.claim.handler(ctx, { notificationId: explicit.alert._id });
  assert.ok(waitingManager);
  const renterMessage = await db.get(explicit.inboundId);
  const ownerReply = put("email_messages", {
    threadId: explicit.thread._id, direction: "out", chatSender: "owner", state: "processing",
    providerId: `out:email-owner:${explicit.thread._id}:handoff-fixture`, recipient: explicit.thread.email,
    text: "The team can help with that.", replyToProviderId: renterMessage.providerId,
  });
  await inbox.finishOwnerReply.handler(ctx, { threadId: explicit.thread._id, outboundId: ownerReply._id, text: ownerReply.text, references: [] });
  assert.equal(await inbox.currentHumanRequestAlert.handler(ctx, { inboundId: explicit.inboundId }), null, "The original owner-mail route also sees the accepted reply");
  assert.equal(await adminNotices.currentAdminNotification(ctx, explicit.alert), null, "A staffed thread stops asking for a human reply");
  assert.equal(await adminNotices.currentAdminNotification(ctx, legacyAlert), null, "Legacy handoff alerts follow the original thread too");
  assert.equal(await adminNotices.beforeDelivery.handler(ctx, { deliveryId: waitingDevice._id, claimId: "pending-handoff-push" }), null, "A staff reply after push claim prevents an obsolete dispatch");
  assert.equal(await managerNotices.beforeDelivery.handler(ctx, { notificationId: explicit.alert._id, generation: waitingManager.generation }), null, "A staff reply after Manager claim prevents an obsolete dispatch");
  assert.equal(alertsFor(explicit.thread).length, 1, "The earlier handoff remains in the audit");

  const ordinary = await linkedEmail("How do I return my kit?");
  const text = "Please return the kit in its case.";
  const claimReply = ({ thread, inboundId }) => inbox.claimAutomaticReply.handler(ctx, { threadId: thread._id, inboundId, text, humanRequested: false });
  const finish = ({ thread, inboundId }, outboundId) => inbox.finishAutomaticReply.handler(ctx, { threadId: thread._id, inboundId, outboundId, text, humanRequested: false, resolvedInquiry: true });
  const plannerFailure = await linkedEmail("Please check my invoice.");
  await claim(plannerFailure.inboundId);
  await inbox.failInbound.handler(ctx, { secret, inboundId: plannerFailure.inboundId, error: "Synthetic planner timeout" });
  assert.equal(plannerFailure.alert.kind, "email_failure");
  assert.equal((await claim(plannerFailure.inboundId)).state, "claimed", "Planner failure preserves the route's retry eligibility");
  await requestHuman(plannerFailure.inboundId);
  assert.equal(alertsFor(plannerFailure.thread).length, 1);
  assert.equal(plannerFailure.alert.kind, "human_request");

  const delayed = await linkedEmail("Can Gaffer confirm my original collection time?");
  await claim(delayed.inboundId);
  const delayedReply = await claimReply(delayed);
  const second = await inbox.ingest.handler(ctx, {
    secret, providerId: "fixture-newer-inbound-during-provider-rejection", references: [],
    from: delayed.thread.email, to: "support@example.invalid", subject: "Rental support",
    text: "I also need to ask about returning the kit.", replyThreadId: delayed.thread._id, replyCapabilityKey: delayed.thread.replyKey,
  });
  const secondQuestion = await db.get(second.inboundId);
  const oldOutbox = await db.get(delayedReply.outboundId);
  const snapshot={ lastAt:delayed.thread.lastAt, updatedAt:delayed.thread.updatedAt, lastText:delayed.thread.lastText, unreadOwner:delayed.thread.unreadOwner };
  const receipt={ threadId:delayed.thread._id, outboundId:oldOutbox._id, kind:"provider_rejected", error:"Synthetic delayed rejection" };
  await assert.rejects(() => inbox.markEmailReplyRetryable.handler(ctx, { ...receipt, inboundId:secondQuestion._id }), /no longer matches its inbound message/);
  assert.equal(oldOutbox.state,"processing","A mismatched receipt cannot alter outbox or inbound state");
  assert.equal(secondQuestion.state,"received");
  await inbox.markEmailReplyRetryable.handler(ctx, { ...receipt, inboundId:delayed.inboundId });
  assert.equal(oldOutbox.state,"failed");
  assert.equal(secondQuestion.state,"received");
  assert.deepEqual({ lastAt:delayed.thread.lastAt, updatedAt:delayed.thread.updatedAt, lastText:delayed.thread.lastText, unreadOwner:delayed.thread.unreadOwner }, snapshot,
    "A rejected older reply leaves the newer renter question, unread snapshot and inbox position intact");
  assert.ok(await adminNotices.currentAdminNotification(ctx, delayed.alert), "The exact failed first answer still needs attention");
  assert.equal(alertsFor(delayed.thread).length, 2, "The delayed rejection updates its alert without creating a third one");

  await claim(ordinary.inboundId);
  const firstReply = await claimReply(ordinary);
  assert.equal(firstReply.state, "claimed");
  await inbox.markEmailReplyRetryable.handler(ctx, { threadId: ordinary.thread._id, inboundId: ordinary.inboundId, outboundId: firstReply.outboundId, kind: "provider_rejected", error: "Synthetic rejection" });
  assert.equal(ordinary.alert.kind, "email_failure");
  assert.equal((await claim(ordinary.inboundId)).state, "claimed", "Definite transport rejection remains retryable");
  const retryReply = await claimReply(ordinary);
  assert.equal(retryReply.outboundId, firstReply.outboundId);
  await finish(ordinary, retryReply.outboundId);
  assert.equal((await finish(ordinary, retryReply.outboundId)).duplicate, true);
  assert.equal(ordinary.alert.kind, "email_sent");
  assert.equal(ordinary.alert.title, "Gaffer resolved a customer email");
  assert.equal((await adminNotices.currentAdminNotification(ctx, ordinary.alert))?.title, "Gaffer resolved a customer email");
  assert.equal(alertsFor(ordinary.thread).length, 1, "The resolved summary updates the same bell alert");
  const summaryJobs = scheduledFor("notify.emailResolvedSummary", ordinary.inboundId);
  assert.equal(summaryJobs.length, 1);
  assert.equal(summaryJobs[0].delay, 10 * 60_000, "Team email digest waits for the requested 10-minute quiet period");
  const summaryArgs = { threadId: ordinary.thread._id, inboundId: ordinary.inboundId, outboundId: retryReply.outboundId };
  assert.ok(await inbox.resolvedSummaryContext.handler(ctx, summaryArgs), "The still-current resolved conversation can be summarized");
  const followup = await inbox.ingest.handler(ctx, {
    secret,
    providerId: "fixture-email-followup-after-resolution",
    references: [],
    from: ordinary.thread.email,
    to: "support@example.invalid",
    subject: "Rental support",
    text: "One more question, please.",
    replyThreadId: ordinary.thread._id,
    replyCapabilityKey: ordinary.thread.replyKey,
  });
  assert.equal(followup.duplicate, false);
  assert.equal((await adminNotices.currentAdminNotification(ctx, ordinary.alert))?.title, "Gaffer replied to a customer", "A reopened conversation keeps the factual reply history without claiming resolution");
  assert.equal(await inbox.resolvedSummaryContext.handler(ctx, summaryArgs), null, "A renter follow-up cancels the stale summary job");
  assert.equal(await inbox.alertResolvedSummaryFailure.handler(ctx, summaryArgs), false, "Do not flag a summary failure after a renter reopens the thread");

  const uncertain = await linkedEmail("Can you confirm the return time?");
  await claim(uncertain.inboundId);
  const uncertainReply = await claimReply(uncertain);
  await inbox.markAutomaticReplyUncertain.handler(ctx, { threadId: uncertain.thread._id, inboundId: uncertain.inboundId, outboundId: uncertainReply.outboundId, error: "Synthetic lost receipt" });
  assert.equal(uncertain.alert.title, "Check Gaffer’s email reply");
  assert.equal(alertsFor(uncertain.thread).length, 1);
  assert.equal((await claim(uncertain.inboundId)).state, "done", "An uncertain send is held for review");

  const manualRecovery = await linkedEmail("Could you explain my booking?");
  await claim(manualRecovery.inboundId);
  const rejected = await claimReply(manualRecovery);
  await inbox.markEmailReplyRetryable.handler(ctx, { threadId: manualRecovery.thread._id, inboundId: manualRecovery.inboundId, outboundId: rejected.outboundId, kind: "provider_rejected", error: "Synthetic rejection" });
  const recoveryAlert = manualRecovery.alert;
  assert.ok(await adminNotices.currentAdminNotification(ctx, recoveryAlert), "A definite Gaffer failure needs staff attention");
  const [recoveryDevice] = deliveriesFor(recoveryAlert);
  assert.ok(await adminNotices.claim.handler(ctx, { deliveryId: recoveryDevice._id, claimId: "pending-automatic-reply-failure" }));
  await db.patch(recoveryAlert._id, { managerStatus: "queued", managerAttempts: 0, managerDueAt: 0 });
  const recoveryManager = await managerNotices.claim.handler(ctx, { notificationId: recoveryAlert._id });
  assert.ok(recoveryManager);
  const manual = await inbox.reserveOwnerReply.handler(ctx, {
    threadId: manualRecovery.thread._id, replyId: "manual_recovery_fixture", text: "I can explain your booking.",
  });
  assert.equal(manual.state, "claimed");
  assert.ok(await adminNotices.currentAdminNotification(ctx, recoveryAlert), "A queued reply does not clear staff attention");
  await inbox.finishOwnerReply.handler(ctx, {
    threadId: manualRecovery.thread._id, outboundId: manual.outboundId, text: "I can explain your booking.", references: [],
  });
  assert.equal(await adminNotices.currentAdminNotification(ctx, recoveryAlert), null, "A sent staff reply clears the obsolete Gaffer failure");
  assert.equal(await adminNotices.beforeDelivery.handler(ctx, { deliveryId: recoveryDevice._id, claimId: "pending-automatic-reply-failure" }), null);
  assert.equal(await managerNotices.beforeDelivery.handler(ctx, { notificationId: recoveryAlert._id, generation: recoveryManager.generation }), null);
  await db.patch(manual.outboundId, {
    recipientDeliveryStatuses: [{ recipient: manualRecovery.thread.email, status: "bounced", at: now, eventId: "fixture-bounce" }],
  });
  assert.equal(await adminNotices.currentAdminNotification(ctx, recoveryAlert), null, "A later bounce belongs to the tracked staff delivery alert");
  const staffBounceNotice = { ...recoveryAlert, eventKey: `owner-email-delivery-failed:${manual.outboundId}` };
  assert.equal((await adminNotices.currentAdminNotification(ctx, staffBounceNotice))?.title, "Email reply bounced");

  const undeliveredSummary = await linkedEmail("How do I collect my kit?");
  await claim(undeliveredSummary.inboundId);
  const summaryReply = await claimReply(undeliveredSummary);
  const outboundReply = await db.get(summaryReply.outboundId);
  const deliveryEvent = {
    secret, resendEmailId: "resend-gaffer-automatic-reply-fixture", from: outboundReply.sender,
    recipients: [outboundReply.recipient], occurredAt: now + 1000,
  };
  await inbox.finishAutomaticReply.handler(ctx, {
    threadId: undeliveredSummary.thread._id, inboundId: undeliveredSummary.inboundId,
    outboundId: summaryReply.outboundId, text, humanRequested: false, resolvedInquiry: true,
    resendEmailId: deliveryEvent.resendEmailId,
  });
  const undeliveredArgs = { threadId: undeliveredSummary.thread._id, inboundId: undeliveredSummary.inboundId, outboundId: summaryReply.outboundId };
  assert.equal(await inbox.alertResolvedSummaryFailure.handler(ctx, undeliveredArgs), true, "A still-current summary failure reaches the admin inbox");
  assert.equal(await inbox.alertResolvedSummaryFailure.handler(ctx, undeliveredArgs), true, "Repeated failure handling is safe");
  const summaryFailureAlerts = alertsFor(undeliveredSummary.thread).filter(row => row.eventKey === `gaffer-resolved-email-failure:${undeliveredSummary.thread._id}:${undeliveredSummary.inboundId}`);
  assert.equal(summaryFailureAlerts.length, 1, "Summary failure notifications are idempotent");
  await inbox.recordResendDeliveryEvent.handler(ctx, { ...deliveryEvent, eventType: "bounced", webhookEventId: "auto-reply-bounced" });
  assert.equal(await adminNotices.currentAdminNotification(ctx, undeliveredSummary.alert), null, "A bounced answer no longer displays a competing success notice");
  const replyFailure = alertsFor(undeliveredSummary.thread).find(row => row.eventKey === `gaffer-email-delivery-failed:${summaryReply.outboundId}`);
  assert.equal((await adminNotices.currentAdminNotification(ctx, replyFailure))?.title, "Gaffer’s email reply bounced");
  assert.equal(await inbox.resolvedSummaryContext.handler(ctx, undeliveredArgs), null, "A bounced renter reply cannot be summarized as resolved");
  assert.equal(await inbox.alertResolvedSummaryFailure.handler(ctx, undeliveredArgs), false, "A concurrent failed summary send cannot replace the actionable reply alert");
  assert.equal(await adminNotices.currentAdminNotification(ctx, summaryFailureAlerts[0]), null, "Staff see the reply failure instead of the obsolete resolved-summary failure");
  const [deliveryFailureDevice] = deliveriesFor(replyFailure);
  const pushArgs = { deliveryId: deliveryFailureDevice._id, claimId: "gaffer-bounce" };
  assert.ok(await adminNotices.claim.handler(ctx, pushArgs));
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    ...deliveryEvent, eventType: "delivered", webhookEventId: "auto-reply-delivery-recovered", occurredAt: deliveryEvent.occurredAt + 1,
  });
  assert.equal(await adminNotices.beforeDelivery.handler(ctx, pushArgs), null, "A later confirmed delivery cancels a stale bounce push");
  assert.ok(await inbox.resolvedSummaryContext.handler(ctx, undeliveredArgs));
  assert.equal((await adminNotices.currentAdminNotification(ctx, undeliveredSummary.alert))?.title, "Gaffer resolved a customer email");
  assert.equal((tables.get("admin_notifications") ?? []).length, 11);

  const unread = await linkedEmail("Is the kit still available?");
  const [unreadDevice] = deliveriesFor(unread.alert);
  const unreadPush = { deliveryId: unreadDevice._id, claimId: "older-inbound" };
  assert.ok(await adminNotices.claim.handler(ctx, unreadPush));
  const observedAt = unread.thread.updatedAt;
  const newer = await inbox.ingest.handler(ctx, {
    secret, providerId: "incoming-thread-newer-unread", references: [],
    from: unread.thread.email, to: "support@example.invalid", subject: "Rental support",
    text: "I can pick up today.", replyThreadId: unread.thread._id, replyCapabilityKey: unread.thread.replyKey,
  });
  const latestAlert = alertsFor(unread.thread).find(row => row.eventKey === `email-inbound:${newer.inboundId}`);
  assert.equal(await adminNotices.currentAdminNotification(ctx, unread.alert), null, "The latest unread email replaces the old generic alert");
  assert.equal(await adminNotices.beforeDelivery.handler(ctx, unreadPush), null, "A new email stops the previously claimed generic push");
  assert.ok(await adminNotices.currentAdminNotification(ctx, latestAlert));
  process.env.ADMIN_TOKEN = "inbound-notification-fixture-admin";
  await inbox.markRead.handler(ctx, { token: process.env.ADMIN_TOKEN, threadId: unread.thread._id, observedAt, inboundMessageId: unread.inboundId });
  assert.ok(await adminNotices.currentAdminNotification(ctx, latestAlert), "Viewing an older snapshot cannot suppress the latest unread alert");
  await inbox.markRead.handler(ctx, {
    token: process.env.ADMIN_TOKEN, threadId: unread.thread._id, observedAt: unread.thread.updatedAt, inboundMessageId: newer.inboundId,
  });
  assert.equal(await adminNotices.currentAdminNotification(ctx, latestAlert), null, "Opening the current inbox thread clears the unread alert");
  console.log("PASS one owner alert for linked email, handoff, processing retry, uncertain delivery, and resolution. No email or push was sent.");
}

checkOwnerAlertLifecycle().catch(error => { console.error(error); process.exitCode = 1; });

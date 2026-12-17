const assert = require("node:assert/strict");
const { db, docs, load, put, setMock } = require("./lib/rentalTestHarness.cjs");

const sent = [];
const results = [];
const telegramAlerts = [];
let finishMail;
setMock("./lib/mailer", {
  OWNER_EMAIL: () => "info@dbcinemarentals.com",
  sendMail: async (_ctx, message) => {
    sent.push(message);
    const result = results.shift() ?? false;
    return typeof result === "boolean" ? result : result.sent;
  },
  sendMailWithOutcome: async (_ctx, message) => {
    sent.push(message);
    if (finishMail) { await finishMail(); finishMail = undefined; }
    const result = results.shift() ?? false;
    if (typeof result !== "boolean") return result;
    return result
      ? { sent: true, provider: "resend" }
      : { sent: false, failure: { provider: "resend", code: "resend_http_rejected", httpStatus: 503, ambiguous: true } };
  },
  formatMailFailure: (failure) => failure.code === "resend_http_rejected"
    ? `Resend rejected the message (HTTP ${failure.httpStatus})`
    : failure.code === "gmail_outcome_uncertain"
      ? "Gmail did not confirm whether it sent the message. No fallback was sent to avoid a duplicate."
      : "Mail sender failed",
  sendBusinessMail: async () => false,
  deliveryMessageId: (key) => `<${key}@test.invalid>`,
});
setMock("./lib/rentalChat", { postRentalMessage: async () => {} });
process.env.TELEGRAM_BOT_TOKEN = "fixture-telegram-token";
process.env.TELEGRAM_ADMIN_CHAT_ID = "fixture-admin-chat";
global.fetch = async (_url, options) => {
  telegramAlerts.push(JSON.parse(options.body));
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};
process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";

const { emailHumanRequestAlert, emailResolvedSummary, followUpReplyAlert } = load("convex/notify.ts");
const { currentAdminNotification } = load("convex/adminNotifications.ts");
const { claimInbound, markHumanRequested, scheduleHumanRequestAlertRetry, currentHumanRequestAlert, resolvedSummaryContext, alertResolvedSummaryFailure } = load("convex/emailInbox.ts");
const scheduled = [];
const ctx = {
  db,
  scheduler: { runAfter: async (...args) => scheduled.push(args) },
  runQuery: async (reference, args) => {
    assert.equal(reference, "emailInbox.currentHumanRequestAlert");
    return currentHumanRequestAlert.handler(ctx, args);
  },
  runMutation: async (reference, args) => {
    assert.equal(reference, "emailInbox.scheduleHumanRequestAlertRetry");
    return scheduleHumanRequestAlertRetry.handler(ctx, args);
  },
};
const base = {
  email: "customer@example.test",
  subject: "Mic rental request",
  body: "Could someone call me about availability?",
  inboundId: "email_messages-human-1",
};
function handoff(inboundId) {
  const thread = put("email_threads", { email:base.email,subject:base.subject,status:"human_requested",humanNotifiedMessageId:inboundId });
  put("email_messages", { _id:inboundId,threadId:thread._id,sender:base.email,direction:"in",state:"handoff",humanRequested:true,text:base.body });
  return thread;
}

(async () => {
  const firstThread = handoff(base.inboundId);
  results.push(false, true);
  await emailHumanRequestAlert.handler(ctx, { ...base, attempt: 1 });
  assert.equal(scheduled.length, 1, "a failed mail send must schedule a retry");
  assert.equal(telegramAlerts.length, 0, "A repairable transport failure does not notify Telegram during an automatic retry");
  assert.equal(scheduled[0][0], 15_000, "the first retry is prompt");
  assert.equal(scheduled[0][1], "notify.emailHumanRequestAlert");
  assert.equal(scheduled[0][2].attempt, 2);
  await emailHumanRequestAlert.handler(ctx, scheduled[0][2]);
  assert.equal(sent[0].to, "info@dbcinemarentals.com");
  assert.equal(sent[1].to, "info@dbcinemarentals.com");
  assert.ok(sent[1].html.includes(`/admin?emailThread=${firstThread._id}#messages`));
  assert.ok(telegramAlerts.at(-1).text.includes(`/admin?emailThread=${firstThread._id}#messages`));
  assert.doesNotMatch(telegramAlerts.at(-1).text, /customer@example\.test|Could someone call me/, "Telegram directs staff into the authenticated inbox without copying the customer message");
  assert.equal(sent[0].deliveryKey, sent[1].deliveryKey, "retries retain one delivery identity");
  assert.equal(scheduled.length, 1, "successful delivery must stop retries");
  assert.equal(telegramAlerts.length, 1, "Successful recovery produces one Telegram notification");

  const next = { ...base, inboundId: "email_messages-human-2" };
  handoff(next.inboundId);
  results.push(false, false, false);
  await emailHumanRequestAlert.handler(ctx, { ...next, attempt: 1 });
  await emailHumanRequestAlert.handler(ctx, scheduled[1][2]);
  assert.equal(telegramAlerts.length, 1, "Telegram stays quiet while both automatic retries run");
  await emailHumanRequestAlert.handler(ctx, scheduled[2][2]);
  assert.equal(telegramAlerts.length, 2, "Exhaustion produces one actionable Telegram notification");
  assert.equal(scheduled[1][0], 15_000);
  assert.equal(scheduled[2][0], 60_000);
  assert.equal(scheduled.length, 3, "three failed deliveries end without an unbounded retry loop");
  const failedAlert = telegramAlerts.at(-1).text;
  assert.match(failedAlert, /Failed after 3 attempts/);
  assert.match(failedAlert, /Resend rejected the message \(HTTP 503\)/, "admin alert includes a safe provider failure class");
  assert.match(failedAlert, /request remains in the admin inbox/);
  assert.doesNotMatch(failedAlert, /Could someone call me/, "failure alert does not echo the renter's message body");

  const uncertain = {
    sent: false,
    failure: { provider: "gmail", code: "gmail_outcome_uncertain", ambiguous: true },
  };
  results.push(uncertain);
  const beforeUncertain = scheduled.length;
  handoff("email_messages-human-3");
  await emailHumanRequestAlert.handler(ctx, { ...base, inboundId: "email_messages-human-3", attempt: 1 });
  assert.equal(scheduled.length, beforeUncertain, "ambiguous Gmail outcomes stop pointless retries");
  const uncertainAlert = telegramAlerts.at(-1).text;
  assert.match(uncertainAlert, /email status unclear/);
  assert.match(uncertainAlert, /No fallback was sent to avoid a duplicate/);
  assert.match(uncertainAlert, /Check the outbound Gmail folder/);
  assert.doesNotMatch(uncertainAlert, /Could someone call me/);

  const closed = { ...base, inboundId: "email_messages-already-answered" };
  const closedThread = handoff(closed.inboundId);
  await db.patch(closedThread._id, { status: "open" });
  const beforeClosed = { sent: sent.length, telegram: telegramAlerts.length, scheduled: scheduled.length };
  await emailHumanRequestAlert.handler(ctx, { ...closed, attempt: 2 });
  assert.deepEqual({ sent: sent.length, telegram: telegramAlerts.length, scheduled: scheduled.length }, beforeClosed,
    "A queued retry cannot send email, post to Telegram or enqueue a retry after the conversation was answered");
  const resolvedDuringSend = { ...base, inboundId: "email_messages-resolved-during-send" };
  const resolvingThread = handoff(resolvedDuringSend.inboundId);
  finishMail = () => db.patch(resolvingThread._id, { status: "open" });
  results.push(false);
  await emailHumanRequestAlert.handler(ctx, { ...resolvedDuringSend, attempt: 1 });
  assert.deepEqual({ sent: sent.length, telegram: telegramAlerts.length, scheduled: scheduled.length },
    { ...beforeClosed, sent: beforeClosed.sent + 1 },
    "An already in-flight email cannot trigger further alerts or retries after an answer arrives");

  const thread = put("email_threads", {
    email: "customer@example.test",
    subject: "Mic rental request",
    status: "open",
  });
  const inbound = put("email_messages", {
    threadId: thread._id,
    direction: "in",
    state: "received",
    text: "Would your team please contact me directly?",
    humanRequested: false,
  });
  const inboundId = inbound._id;
  const beforeHandoff = scheduled.length;
  await claimInbound.handler(ctx, { secret: "fixture-inbound-secret", inboundId, humanRequested: true });
  assert.equal(scheduled.length, beforeHandoff, "Gaffer claims and processes the email before any owner alert is scheduled");
  assert.equal(docs.get(thread._id).status, "open");
  const firstHandoff = await markHumanRequested.handler(ctx, { secret: "fixture-inbound-secret", inboundId });
  assert.equal(firstHandoff.duplicate, false);
  assert.equal(docs.get(thread._id).status, "human_requested");
  assert.equal(docs.get(inboundId).humanRequested, true);
  assert.equal(scheduled.length, beforeHandoff + 1, "Gaffer's semantic handoff schedules the urgent owner email");
  assert.equal(scheduled.at(-1)[1], "notify.emailHumanRequestAlert");
  const secondHandoff = await markHumanRequested.handler(ctx, { secret: "fixture-inbound-secret", inboundId });
  assert.equal(secondHandoff.duplicate, true);
  assert.equal(scheduled.length, beforeHandoff + 1, "retries do not duplicate an urgent human alert");
  const beforeLegacyReply = sent.length;
  const legacyReply = await followUpReplyAlert.handler(ctx, { email: "customer@example.test", body: "Can you help me?" });
  assert.equal(legacyReply.ignored, "legacy owner-only routing disabled");
  assert.equal(sent.length, beforeLegacyReply, "legacy Gaffer replies are never forwarded directly to the owner");
  const resolvedThread = put("email_threads", { email:base.email,subject:base.subject,status:"closed",lastDirection:"out" });
  const resolvedInbound = put("email_messages", { threadId:resolvedThread._id,direction:"in",state:"replied",text:base.body });
  const resolvedOutbound = put("email_messages", { threadId:resolvedThread._id,direction:"out",state:"sent",recipient:resolvedThread.email,text:"Your hire is available." });
  await db.patch(resolvedThread._id, { latestInboundMessageId: resolvedInbound._id });
  const summaryArgs = { threadId:resolvedThread._id,inboundId:resolvedInbound._id,outboundId:resolvedOutbound._id };
  const summaryCtx = { ...ctx,
    runQuery: (_ref,args) => resolvedSummaryContext.handler(ctx,args),
    runMutation: (_ref,args) => alertResolvedSummaryFailure.handler(ctx,args),
  };
  const summaryScheduleCount = scheduled.length;
  results.push(uncertain);
  const summaryResult = await emailResolvedSummary.handler(summaryCtx, summaryArgs);
  assert.equal(summaryResult.retrying, undefined, "A provider-ambiguous Gaffer summary must not enqueue another send");
  assert.equal(scheduled.length, summaryScheduleCount);
  const summaryAlert = [...docs.values()].find(row => row.eventKey?.startsWith("gaffer-resolved-email-failure:") && row.title === "Gaffer summary delivery unclear");
  assert(summaryAlert && await currentAdminNotification(ctx, summaryAlert), "A current ambiguous delivery leaves a truthful staff alert");
  const summaryRecipients = sent.filter(message => message.deliveryKey?.startsWith("gaffer-resolved:"));
  assert.equal(summaryRecipients.length, 1);
  assert.match(summaryRecipients[0].html, new RegExp(`/admin\\?emailThread=${resolvedThread._id}#messages`));
  const definite = { sent:false,failure:{provider:"resend",code:"resend_http_rejected",httpStatus:429,ambiguous:false} };
  results.push(definite);
  assert.equal((await emailResolvedSummary.handler(summaryCtx, summaryArgs)).retrying, true, "A definite provider rejection retains bounded retry");
  assert.equal(scheduled.length, summaryScheduleCount + 1);
  assert.equal(scheduled.at(-1)[2].attempt, 1);
  assert.equal(sent.at(-1).deliveryKey, summaryRecipients[0].deliveryKey, "Retries reuse the exact summary delivery identity");
  finishMail = () => db.patch(resolvedThread._id, { status: "open", lastDirection: "in" });
  results.push(definite);
  assert.equal((await emailResolvedSummary.handler(summaryCtx, scheduled.at(-1)[2])).skipped, true, "A renter response while delivery is in flight supersedes retry");
  assert.equal(scheduled.length, summaryScheduleCount + 1);
  assert.equal(await currentAdminNotification(ctx, summaryAlert), null, "Reopening an email conversation also retires its old summary alert");
  const nextSummaryInbound = put("email_messages", { threadId: resolvedThread._id, direction: "in", state: "replied", text: "One more question" });
  await db.patch(resolvedThread._id, { status: "closed", lastDirection: "out", latestInboundMessageId: nextSummaryInbound._id });
  assert.equal(await currentAdminNotification(ctx, summaryAlert), null, "Resolving a later message cannot revive the superseded summary alert");
  assert.equal(await db.get(summaryAlert._id), summaryAlert, "The original alert remains recorded for history");
  process.stdout.write("Human-request email delivery retries and bounded failure checks passed.\n");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

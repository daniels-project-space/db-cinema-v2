const assert = require("node:assert/strict");
const { db, docs, load, put, setMock } = require("./lib/rentalTestHarness.cjs");

const gmailAttempts = [];
const backupAttempts = [];
const gmailResults = [];
const backupResults = [];
setMock("./lib/mailer", {
  OWNER_EMAIL: () => "info@dbcinemarentals.com",
  sendMail: async () => false,
  sendBusinessMailTracked: async (message) => {
    backupAttempts.push(message);
    return backupResults.shift() ?? { sent: false, ambiguous: false };
  },
  deliveryMessageId: (key) => `<${key}@test.invalid>`,
});
setMock("./lib/rentalChat", { postRentalMessage: async () => {} });
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_ADMIN_CHAT_ID;
process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";

const { emailHumanRequestAlert, followUpReplyAlert } = load("convex/notify.ts");
const { claimInbound, markHumanRequested, scheduleHumanRequestAlertRetry } = load("convex/emailInbox.ts");
const scheduled = [];
const ctx = {
  db,
  scheduler: { runAfter: async (...args) => scheduled.push(args) },
  runAction: async (reference, args) => {
    assert.equal(reference, "gmailTransport.send");
    gmailAttempts.push(args.mail);
    return gmailResults.shift() ?? { status: "uncertain" };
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

(async () => {
  gmailResults.push({ status: "failed_before_dispatch" });
  backupResults.push({ sent: true, ambiguous: false, resendEmailId: "backup-accepted" });
  await emailHumanRequestAlert.handler(ctx, { ...base, attempt: 1 });
  assert.equal(scheduled.length, 0, "accepted backup delivery must stop retries");
  assert.equal(gmailAttempts[0].to, "info@dbcinemarentals.com");
  assert.equal(gmailAttempts[0].deliveryKey, `human-request:${base.inboundId}`);
  assert.equal(backupAttempts[0].to, "info@dbcinemarentals.com");
  assert.equal(backupAttempts[0].deliveryKey, `human-request-fallback:${base.inboundId}`);

  const accepted = { ...base, inboundId: "email_messages-human-accepted" };
  gmailResults.push({ status: "accepted", providerMessageId: "gmail-accepted" });
  await emailHumanRequestAlert.handler(ctx, { ...accepted, attempt: 1 });
  assert.equal(backupAttempts.length, 1, "an accepted Gmail message must not trigger provider fallback");

  const uncertain = { ...base, inboundId: "email_messages-human-uncertain" };
  gmailResults.push({ status: "uncertain" }, { status: "busy" }, { status: "uncertain" });
  await emailHumanRequestAlert.handler(ctx, { ...uncertain, attempt: 1 });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0][0], 15_000, "the first retry is prompt");
  assert.equal(scheduled[0][1], "notify.emailHumanRequestAlert");
  assert.equal(scheduled[0][2].attempt, 2);
  await emailHumanRequestAlert.handler(ctx, scheduled[0][2]);
  assert.equal(scheduled[1][0], 60_000, "the second retry backs off");
  await emailHumanRequestAlert.handler(ctx, scheduled[1][2]);
  assert.equal(scheduled.length, 2, "three uncertain results stop without an unbounded retry loop");
  assert.equal(backupAttempts.length, 1, "uncertain Gmail outcomes must never cross-send through Resend");
  assert.equal(gmailAttempts[2].deliveryKey, gmailAttempts[3].deliveryKey, "Gmail retries retain one idempotent delivery identity");

  const rejected = { ...base, inboundId: "email_messages-human-rejected" };
  gmailResults.push({ status: "failed_before_dispatch" }, { status: "failed_before_dispatch" }, { status: "failed_before_dispatch" });
  backupResults.push({ sent: false, ambiguous: false }, { sent: false, ambiguous: false }, { sent: false, ambiguous: false });
  await emailHumanRequestAlert.handler(ctx, { ...rejected, attempt: 1 });
  await emailHumanRequestAlert.handler(ctx, scheduled[2][2]);
  await emailHumanRequestAlert.handler(ctx, scheduled[3][2]);
  assert.equal(scheduled[2][0], 15_000);
  assert.equal(scheduled[3][0], 60_000);
  assert.equal(scheduled.length, 4, "three definite failures stop after the final alert");
  assert.equal(backupAttempts[1].deliveryKey, backupAttempts[2].deliveryKey);
  assert.equal(backupAttempts[2].deliveryKey, backupAttempts[3].deliveryKey, "fallback retries preserve one idempotent identity");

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
  const beforeLegacyReply = gmailAttempts.length;
  const legacyReply = await followUpReplyAlert.handler(ctx, { email: "customer@example.test", body: "Can you help me?" });
  assert.equal(legacyReply.ignored, "legacy owner-only routing disabled");
  assert.equal(gmailAttempts.length, beforeLegacyReply, "legacy Gaffer replies are never forwarded directly to the owner");
  process.stdout.write("Human-request email delivery retries and bounded failure checks passed.\n");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

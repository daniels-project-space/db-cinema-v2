const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

const saved = { key: process.env.RESEND_API_KEY, secret: process.env.INBOUND_EMAIL_SECRET, token: process.env.ADMIN_TOKEN, fetch: global.fetch };
process.env.RESEND_API_KEY = "resend-test-key";
process.env.INBOUND_EMAIL_SECRET = "delivery-status-fixture-secret";
process.env.ADMIN_TOKEN = "generic-email-admin-token";

function makeContext() {
  const inbox = load("convex/emailInbox.ts");
  const scheduled = [];
  const ctx = {
    db: Object.create(db),
    scheduler: { runAfter: async (...args) => scheduled.push(args) },
  };
  return { inbox, ctx, scheduled };
}

function outboundEmail({ id, sender = "DB Cinema Rentals <bookings@dbcinemarentals.com>", providerId = "out:email-owner:fixture", dueAt = Date.now() - 1 }) {
  const thread = put("email_threads", {
    email: "renter@example.invalid", subject: "Rental update", status: "open", createdAt: Date.now(),
    updatedAt: Date.now(), lastAt: Date.now(), lastDirection: "out", unreadOwner: 0,
  });
  return put("email_messages", {
    threadId: thread._id, direction: "out", sender, recipient: thread.email,
    subject: thread.subject, text: "Update", at: Date.now(), providerId,
    resendEmailId: id, transport: "resend", state: "sent", humanRequested: false,
    providerDeliveryCheckDueAt: dueAt, providerDeliveryCheckStartedAt: Date.now() - 1,
  });
}

async function testPollAndTerminalReceipts() {
  const { inbox, ctx, scheduled } = makeContext();
  const message = outboundEmail({ id: "resend-generic-delivered-fixture" });
  const count = await inbox.checkResendDeliveryDue.handler(ctx, {});
  assert.equal(count, 1, "due generic message is queued for status check");
  const leased = await db.get(message._id);
  assert.equal(leased.providerDeliveryCheckGeneration, 1);
  assert.equal(scheduled.length, 1);
  const context = await inbox.resendDeliveryCheckContext.handler(ctx, { emailMessageId: message._id, generation: 1 });
  assert.equal(context.recipient, "renter@example.invalid");

  const previousFetch = global.fetch;
  global.fetch = async (url, options) => {
    assert.equal(String(url), "https://api.resend.com/emails/resend-generic-delivered-fixture");
    assert.equal(options.headers.authorization, "Bearer resend-test-key");
    return new Response(JSON.stringify({
      id: "resend-generic-delivered-fixture", last_event: "delivered", from: "DB Cinema Rentals <bookings@dbcinemarentals.com>",
      to: ["renter@example.invalid"], message_id: "<delivered@example.invalid>",
    }), { status: 200 });
  };
  try {
    await inbox.checkResendDelivery.handler({
      runQuery: async (_reference, args) => inbox.resendDeliveryCheckContext.handler(ctx, args),
      runMutation: async (_reference, args) => inbox.recordResendProviderLookup.handler(ctx, args),
    }, { emailMessageId: message._id, generation: 1 });
  } finally { global.fetch = previousFetch; }
  const delivered = await db.get(message._id);
  assert.equal(delivered.recipientDeliveryStatuses[0].status, "delivered");
  assert.match(delivered.recipientDeliveryStatuses[0].eventId, /^resend-poll:/);
  assert.equal(delivered.messageId, "<delivered@example.invalid>");
  assert.equal(delivered.providerDeliveryCheckDueAt, undefined, "terminal provider result ends polling");

  const oldWebhook = await inbox.recordResendDeliveryEvent.handler(ctx, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    webhookEventId: "late-old-delay-webhook", resendEmailId: message.resendEmailId,
    eventType: "delivery_delayed", recipients: ["renter@example.invalid"],
    from: message.sender, occurredAt: Date.now() - 30_000,
  });
  assert.equal(oldWebhook.updated, false, "older webhook cannot regress a polled delivered result");
  assert.equal((await db.get(message._id)).recipientDeliveryStatuses[0].status, "delivered");

  const bounced = outboundEmail({ id: "resend-generic-bounced-fixture" });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  const bounceFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({
    id: "resend-generic-bounced-fixture", last_event: "bounced", from: "DB Cinema Rentals <bookings@dbcinemarentals.com>",
    to: ["renter@example.invalid"],
  }), { status: 200 });
  try {
    await inbox.checkResendDelivery.handler({
      runQuery: async (_reference, args) => inbox.resendDeliveryCheckContext.handler(ctx, args),
      runMutation: async (_reference, args) => inbox.recordResendProviderLookup.handler(ctx, args),
    }, { emailMessageId: bounced._id, generation: 1 });
  } finally { global.fetch = bounceFetch; }
  const bounceResult = await db.get(bounced._id);
  assert.equal(bounceResult.recipientDeliveryStatuses[0].status, "bounced", "provider failure status is shown in the inbox");
  assert.equal(bounceResult.providerDeliveryCheckDueAt, undefined, "permanent failure stops polling");
  const alertKey = `owner-email-delivery-failed:${bounced._id}`;
  const alerts = () => (tables.get("admin_notifications") ?? []).filter(row => row.eventKey === alertKey);
  assert.equal(alerts().length, 1, "A bounced staff reply triggers an actionable admin alert");
  assert.equal(alerts()[0].emailThreadId, bounced.threadId);
  assert.match(alerts()[0].title, /reply bounced/i);
  const replay = {
    secret: process.env.INBOUND_EMAIL_SECRET, webhookEventId: "same-bounce-from-webhook",
    resendEmailId: bounced.resendEmailId, from: bounced.sender, eventType: "bounced",
    recipients: [bounced.recipient], occurredAt: Date.now() + 1,
  };
  await inbox.recordResendDeliveryEvent.handler(ctx, replay);
  assert.equal(alerts().length, 1, "Polling and webhook reports create one alert for the same failed send");
  const notifications = load("convex/adminNotifications.ts");
  const telegram = load("convex/ownerTelegram.ts");
  const alert = alerts()[0];
  const subscription = put("admin_push_subscriptions", { enabled: true, updatedAt: Date.now() });
  const push = put("admin_push_deliveries", {
    notificationId: alert._id, subscriptionId: subscription._id,
    subscriptionUpdatedAt: subscription.updatedAt, status: "delivering", claimId: "test-claim",
  });
  const pushArgs = { deliveryId: push._id, claimId: push.claimId };
  await db.patch(alert._id, { telegramStatus: "sending", telegramGeneration: 1 });
  const telegramArgs = { notificationId: alert._id, generation: 1 };
  assert.match((await notifications.currentAdminNotification(ctx, alert)).title, /bounced/i);
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    ...replay, webhookEventId: "bounce-follows-with-suppression", eventType: "suppressed", occurredAt: replay.occurredAt + 1,
  });
  assert.equal(alerts().length, 1, "The latest recipient result updates the existing alert instead of raising a duplicate");
  assert.equal((await notifications.beforeDelivery.handler(ctx, pushArgs)).notification.title, "Email reply blocked");
  assert.equal((await telegram.beforeDelivery.handler(ctx, telegramArgs)).title, "Email reply blocked");
  await db.patch(bounced._id, { replyToProviderId: "original-renter-inbound" });
  const replacement = put("email_messages", {
    threadId: bounced.threadId, direction: "out", sender: bounced.sender, recipient: bounced.recipient,
    subject: bounced.subject, text: bounced.text, at: bounced.at + 1,
    providerId: "out:email-owner:exact-replacement", resendEmailId: "resend-exact-replacement",
    replyToProviderId: bounced.replyToProviderId, transport: "resend", state: "sent", humanRequested: false,
  });
  assert.ok(await notifications.currentAdminNotification(ctx, alert), "Sending a second reply does not clear staff attention before the provider confirms delivery");
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    ...replay, resendEmailId: replacement.resendEmailId, webhookEventId: "replacement-delivered",
    eventType: "delivered", occurredAt: replay.occurredAt + 2,
  });
  await db.patch(replacement._id, { text: "A different reply" });
  assert.ok(await notifications.currentAdminNotification(ctx, alert), "Unrelated content does not clear the original failure");
  await db.patch(replacement._id, { text: bounced.text, replyToProviderId: "different-renter-inbound" });
  assert.ok(await notifications.currentAdminNotification(ctx, alert), "A reply to a different customer message does not clear the original failure");
  await db.patch(replacement._id, { replyToProviderId: bounced.replyToProviderId });
  assert.equal(await notifications.currentAdminNotification(ctx, alert), null, "Confirmed delivery of the exact replacement clears the original failure");
  assert.equal(await notifications.beforeDelivery.handler(ctx, pushArgs), null);
  assert.equal(await telegram.beforeDelivery.handler(ctx, telegramArgs), null);
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    ...replay, webhookEventId: "later-delivery", eventType: "delivered", occurredAt: replay.occurredAt + 2,
  });
  assert.equal((await db.get(bounced._id)).recipientDeliveryStatuses[0].status, "delivered");
  assert.equal(await notifications.currentAdminNotification(ctx, alert), null);
  assert.equal(await notifications.beforeDelivery.handler(ctx, pushArgs), null);
  assert.equal(await telegram.beforeDelivery.handler(ctx, telegramArgs), null);
  assert.equal(alerts().length, 1, "The original alert remains available to audit storage");
}

async function testDelayedAndScopeGuards() {
  const { inbox, ctx, scheduled } = makeContext();
  const delayed = outboundEmail({ id: "resend-generic-delayed-fixture" });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  const dueAfterLease = (await db.get(delayed._id)).providerDeliveryCheckDueAt;
  const at = Date.now();
  await inbox.recordResendProviderLookup.handler(ctx, {
    emailMessageId: delayed._id, generation: 1, checkedAt: at, eventType: "delivery_delayed",
  });
  const delayedRow = await db.get(delayed._id);
  assert.equal(delayedRow.recipientDeliveryStatuses[0].status, "delivery_delayed");
  assert(delayedRow.providerDeliveryCheckDueAt > dueAfterLease, "delayed messages receive a later bounded poll");

  const transactional = outboundEmail({ id: "resend-rental-transactional-fixture", providerId: "rental-email:fixture" });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  assert.equal((await db.get(transactional._id)).providerDeliveryCheckDueAt, undefined,
    "rental transactional email is left to its dedicated poller");

  const untrusted = outboundEmail({ id: "resend-untrusted-sender-fixture", sender: "attacker@example.invalid" });
  const scheduledBefore = scheduled.length;
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  assert.equal((await db.get(untrusted._id)).providerDeliveryCheckDueAt, undefined,
    "non-business senders are discarded from the poll queue");
  assert.equal(scheduled.length, scheduledBefore, "untrusted sender never causes an external provider fetch");

  const mismatchedProvider = outboundEmail({ id: "resend-provider-crosswire-fixture" });
  const accepted = await inbox.recordResendProviderLookup.handler(ctx, {
    emailMessageId: mismatchedProvider._id, generation: 0, checkedAt: Date.now(), eventType: "bounced",
  });
  assert.equal(accepted, false, "stale or unleased polling results cannot mutate delivery status");

  const expired = outboundEmail({ id: "resend-provider-expired-fixture", providerId: "out:email-chat:expired-fixture" });
  await db.patch(expired._id, { providerDeliveryCheckStartedAt: Date.now() - 24 * 60 * 60_000, providerDeliveryCheckGeneration: 8 });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  await inbox.recordResendProviderLookup.handler(ctx, {
    emailMessageId: expired._id, generation: 8, checkedAt: Date.now(), eventType: "delivery_delayed",
  });
  assert.equal((await db.get(expired._id)).providerDeliveryCheckDueAt, undefined, "Expired email checks stop polling");
  const readThread = message => inbox.adminThread.handler(ctx, { token: process.env.ADMIN_TOKEN, threadId: message.threadId });
  const expiredThread = await readThread(expired);
  assert.equal(expiredThread.messages[0]?.deliveryCheckStatus, "unconfirmed", "The admin inbox reports the monitoring timeout");
  const alertKey = `owner-email-delivery-failed:${expired._id}`;
  const alerts = () => (tables.get("admin_notifications") ?? []).filter(row => row.eventKey === alertKey);
  assert.equal(alerts().length, 1, "Expired send-as-email monitoring creates an actionable alert for the team");
  const notifications = load("convex/adminNotifications.ts");
  const unconfirmed = await notifications.currentAdminNotification(ctx, alerts()[0]);
  assert.equal(unconfirmed.title, "Email reply delivery unconfirmed");
  assert.match(unconfirmed.body, /before sending again/);
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  assert.equal(alerts().length, 1, "Repeated polling never duplicates the same notification");
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    secret: process.env.INBOUND_EMAIL_SECRET, webhookEventId: "late-delivery-after-monitoring-expired",
    resendEmailId: expired.resendEmailId, from: expired.sender, eventType: "delivered",
    recipients: [expired.recipient], occurredAt: Date.now(),
  });
  assert.equal(await notifications.currentAdminNotification(ctx, alerts()[0]), null,
    "A later receipt clears the alert without requiring another send");
  assert.equal((await readThread(expired)).messages[0]?.deliveryCheckStatus, undefined);
  assert.equal((await readThread(delayed)).messages[0]?.deliveryCheckStatus, undefined, "A continuing delivery check is not marked unconfirmed");

  const racing = outboundEmail({ id: "resend-provider-webhook-race-fixture" });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  const active = await db.get(racing._id);
  await inbox.recordResendDeliveryEvent.handler(ctx, {
    secret: process.env.INBOUND_EMAIL_SECRET, webhookEventId: "race-terminal-bounce",
    resendEmailId: racing.resendEmailId, from: racing.sender, eventType: "bounced",
    recipients: [racing.recipient], occurredAt: Date.now() - 1000,
  });
  assert.equal(await inbox.recordResendProviderLookup.handler(ctx, {
    emailMessageId: racing._id, generation: active.providerDeliveryCheckGeneration, checkedAt: Date.now(), eventType: "delivered",
  }), false, "A late poll cannot overwrite a terminal signed event");
  assert.equal((await db.get(racing._id)).recipientDeliveryStatuses[0].status, "bounced");
}

async function testCompletedRowsDoNotStarveDueChecks() {
  const { inbox, ctx, scheduled } = makeContext();
  for (let index = 0; index < 21; index++) {
    const finished = outboundEmail({ id: `resend-completed-${index}` });
    await db.patch(finished._id, { providerDeliveryCheckDueAt: undefined, at: 1 });
  }
  const due = outboundEmail({ id: "resend-active-after-completed-rows" });
  await inbox.checkResendDeliveryDue.handler(ctx, {});
  assert(scheduled.some(([, , args]) => args.emailMessageId === due._id),
    "Already completed sends cannot take the entire batch from pending delivery checks");
}

(async () => {
  try {
    await testPollAndTerminalReceipts();
    await testDelayedAndScopeGuards();
    await testCompletedRowsDoNotStarveDueChecks();
    console.log("PASS generic email status recovery: due leases, Resend lookup, terminal and delayed status, stale-event ordering, and business-sender/rental-poller isolation.");
  } finally {
    if (saved.key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved.key;
    if (saved.secret === undefined) delete process.env.INBOUND_EMAIL_SECRET;
    else process.env.INBOUND_EMAIL_SECRET = saved.secret;
    if (saved.token === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = saved.token;
    global.fetch = saved.fetch;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

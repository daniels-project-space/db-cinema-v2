const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { db, docs, load, setMock, tables } = require("./lib/rentalTestHarness.cjs");

const sentMail = [];
const sentDeliveryKeys = new Set();
let failOwnerAlertEmail = false;
let convexClientCreations = 0;
let gafferCalls = 0;
setMock("./lib/mailer", {
  OWNER_EMAIL: () => "info@dbcinemarentals.com",
  sendMail: async (_ctx, payload) => { if (failOwnerAlertEmail) throw new Error("simulated owner email transport failure"); if (payload.deliveryKey && sentDeliveryKeys.has(payload.deliveryKey)) return true; if (payload.deliveryKey) sentDeliveryKeys.add(payload.deliveryKey); sentMail.push(payload); return true; },
});
setMock("convex/browser", { ConvexHttpClient: class { constructor() { convexClientCreations += 1; } } });
setMock("@/lib/gaffer", { handleChat: async () => { gafferCalls += 1; return { reply: "private reply" }; } });

const contact = load("convex/contact.ts");
const notify = load("convex/notify.ts");
const inbox = load("convex/emailInbox.ts");
const inboundHandler = load("src/app/api/email/inbound/route.ts");
const scheduled = [];
const fallbackCalls = [];
const fallbackOutbox = new Map();
let fallbackMode = "sent";
let fallbackProviderSendCount = 0;
const ctx = {
  db,
  scheduler: { runAfter: async (delay, reference, args) => scheduled.push({ delay, reference, args }) },
  runQuery: async (reference, args) => {
    assert.equal(String(reference), "contact.autoReplyCurrent");
    return contact.autoReplyCurrent.handler({ db }, args);
  },
  runAction: async (_reference, args) => {
    assert.match(String(_reference), /emailInbox\.sendAssistantReply$/);
    fallbackCalls.push(args);
    const key = `${args.threadId}:${args.inboundId}`;
    const prior = fallbackOutbox.get(key);
    if (prior === "sent") return { ok: true, duplicate: true };
    if (prior === "uncertain") return { ok: false, uncertain: true };
    if (prior === "superseded") return { ok: true, superseded: true };
    if (fallbackMode === "human") throw new Error("The team has already replied or is replying to this email.");
    if (fallbackMode === "busy") return { ok: false, busy: true };
    if (fallbackMode === "superseded") { fallbackOutbox.set(key, "superseded"); return { ok: true, superseded: true }; }
    if (fallbackMode === "uncertain") { fallbackOutbox.set(key, "uncertain"); return { ok: false, uncertain: true }; }
    fallbackOutbox.set(key, "sent");
    fallbackProviderSendCount += 1;
    return { ok: true };
  },
  runMutation: async (reference, args) => {
    if (/contact\.markAutoHandled$/.test(String(reference))) return contact.markAutoHandled.handler({ db }, args);
    if (/contact\.alertGafferReplyFailure$/.test(String(reference))) return contact.alertGafferReplyFailure.handler({ db, scheduler: ctx.scheduler }, args);
    throw new Error(`Unexpected mutation ${String(reference)}`);
  },
};

const originalFetch = global.fetch;
const originalSecret = process.env.INBOUND_EMAIL_SECRET;
const originalAppUrl = process.env.APP_URL;
const originalTelegramToken = process.env.TELEGRAM_BOT_TOKEN;
const originalTelegramChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
const originalConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const originalResendWebhookSecret = process.env.RESEND_WEBHOOK_SECRET;
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

(async () => {
  try {
    process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
    process.env.APP_URL = "https://support.example.invalid";
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://convex.example.invalid";
    delete process.env.RESEND_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;

    const request = {
      name: "Kevin Johnson",
      email: "kevin@example.invalid",
      message: "I cannot contact support from my rental chat.",
      requestId: "contact-support-request-001",
    };
    const submitted = await contact.submit.handler(ctx, request);
    assert.equal(submitted.duplicate, false);
    assert.equal(tables.get("contact_messages").length, 1);
    assert.equal(tables.get("email_threads").length, 1);
    assert.equal(tables.get("email_messages").length, 1);
    assert.equal(scheduled.length, 1, "a durable enquiry queues exactly one Gaffer attempt");
    const contactJob = scheduled[0].args;
    assert.ok(contactJob.threadId && contactJob.inboundId, "the worker receives the exact central inbox thread and inbound message IDs");

    const privatePayload = JSON.stringify({
      source: "contact-form",
      contactId: submitted.id,
      name: "Kevin Johnson",
      email: "kevin@example.invalid",
      message: "PRIVATE-UNAUTHORIZED-CUSTOMER-MESSAGE",
    });
    for (const authorization of [undefined, "Bearer wrong-secret"]) {
      const denied = await inboundHandler.POST({
        headers: new Headers(authorization ? { authorization } : {}),
        nextUrl: new URL("https://dbcinemarentals.com/api/email/inbound"),
        text: async () => privatePayload,
      });
      assert.equal(denied.status, 401, "the private contact worker rejects absent or incorrect bearer credentials");
      assert.doesNotMatch(await denied.text(), /PRIVATE-UNAUTHORIZED-CUSTOMER-MESSAGE|kevin@example\.invalid/);
    }
    assert.equal(convexClientCreations, 0, "unauthorized inbound requests never open the private Convex client");
    assert.equal(gafferCalls, 0, "unauthorized inbound requests never invoke Gaffer");

    let calls = 0;
    const requestBodies = [];
    global.fetch = async (url, options) => {
      assert.equal(url, "https://support.example.invalid/api/email/inbound");
      assert.equal(options.headers.authorization, "Bearer fixture-secret");
      requestBodies.push(JSON.parse(options.body));
      calls += 1;
      // The first response is ambiguous: Gaffer may have completed before the 503.
      return calls === 1 ? response(503, { error: "temporary" }) : response(200, { duplicate: true });
    };

    const firstAttempt = await notify.contactAutoReply.handler(ctx, scheduled[0].args);
    assert.deepEqual(firstAttempt, { ok: false, retrying: true });
    assert.equal(scheduled[1].delay, 120_000);
    assert.equal(tables.get("contact_messages")[0].handled, false);
    assert.equal(fallbackCalls.length, 0, "a retryable Gaffer failure does not send a fallback acknowledgement");
    assert.equal(tables.get("email_messages").length, 1, "a failed Gaffer request never removes the original message");

    const retryAttempt = await notify.contactAutoReply.handler(ctx, scheduled[1].args);
    assert.deepEqual(retryAttempt, { ok: true, replied: false });
    assert.deepEqual(requestBodies[1], requestBodies[0], "an ambiguous retry reuses the same contact identity and payload");
    assert.equal(requestBodies[1].contactId, submitted.id);
    assert.equal(tables.get("email_messages").length, 1, "duplicate webhook acknowledgement does not duplicate the customer enquiry");
    assert.equal(docs.get(submitted.id).handled, true);
    assert.equal(fallbackCalls.length, 0, "normal and duplicate Gaffer success never send a fallback acknowledgement");

    // Expired retries alert the team, but do not include renter message or address in the alert.
    sentMail.length = 0;
    scheduled.length = 0;
    await db.patch(submitted.id, { handled: false });
    global.fetch = async () => response(503, { error: "internal details" });
    const expired = await notify.contactAutoReply.handler(ctx, {
      ...contactJob,
      contactId: submitted.id,
      name: "Kevin Johnson",
      email: "kevin@example.invalid",
      message: "SECRET-RENTER-DETAILS-DO-NOT-LEAK",
      attempt: 3,
    });
    assert.deepEqual(expired, { ok: false, escalated: true });
    assert.equal(sentMail.length, 1, "exhaustion creates one owner alert");
    assert.equal(sentMail[0].to, "info@dbcinemarentals.com");
    assert.match(sentMail[0].html, new RegExp(submitted.id));
    assert.match(sentMail[0].html, new RegExp(`/admin\\?emailThread=${contactJob.threadId}#messages`));
    assert.doesNotMatch(sentMail[0].html, /SECRET-RENTER-DETAILS-DO-NOT-LEAK|kevin@example\.invalid|Kevin Johnson/);
    const escalationKey = `contact-auto-reply-failed:${submitted.id}`;
    assert.equal(tables.get("admin_notifications").filter(row => row.eventKey === escalationKey).length, 1, "a failed Gaffer reply creates one durable, deduplicated owner alert");
    assert.equal(tables.get("admin_notifications").find(row => row.eventKey === escalationKey).emailThreadId, contactJob.threadId);
    assert.equal(fallbackCalls.length, 1, "retry exhaustion sends one central fallback acknowledgement");
    assert.equal(fallbackCalls[0].threadId, contactJob.threadId);
    assert.equal(fallbackCalls[0].inboundId, contactJob.inboundId);
    assert.equal(fallbackCalls[0].secret, "fixture-secret");
    assert.equal(fallbackCalls[0].humanRequested, false);
    assert.equal(fallbackCalls[0].resolvedInquiry, false);
    assert.match(fallbackCalls[0].text, /team has been alerted and will follow up by email/i);
    assert.doesNotMatch(fallbackCalls[0].text, /Kevin Johnson|kevin@example\.invalid|SECRET-RENTER-DETAILS/);
    assert.equal(fallbackProviderSendCount, 1, "the central email outbox sends the renter acknowledgement once");
    assert.equal(docs.get(submitted.id).handled, true, "a sent acknowledgement resolves the Gaffer retry state while leaving the central conversation open");
    await notify.contactAutoReply.handler(ctx, { ...contactJob, attempt: 3 });
    assert.equal(tables.get("admin_notifications").filter(row => row.eventKey === escalationKey).length, 1, "replayed terminal failures do not repeat owner notifications");
    assert.equal(sentMail.length, 1, "the stable delivery key prevents a duplicate failure email");
    assert.equal(fallbackCalls.length, 1, "a replay stops after the acknowledgement finished");
    assert.equal(fallbackProviderSendCount, 1, "a replay of the sent acknowledgement cannot send a second renter email");

    async function terminalFallbackRace(suffix, mode) {
      const requestId = `contact-support-${suffix}`;
      const item = await contact.submit.handler(ctx, {
        name: `Renter ${suffix}`,
        email: `${suffix}@example.invalid`,
        message: "Please help with a booking question.",
        requestId,
      });
      const job = scheduled.at(-1).args;
      fallbackMode = mode;
      global.fetch = async () => response(503, { error: "temporary" });
      const beforeSends = fallbackProviderSendCount;
      await notify.contactAutoReply.handler(ctx, { ...job, attempt: 3 });
      assert.equal(docs.get(item.id).handled, false, `${suffix}: uncertain, superseded or human-owned replies cannot mark Gaffer as handled`);
      assert.equal(fallbackProviderSendCount, beforeSends, `${suffix}: no acknowledgement is counted as sent`);
      assert.ok(tables.get("admin_notifications").some(row => row.eventKey === `contact-auto-reply-failed:${item.id}`), `${suffix}: the owner alert is retained`);
      return { item, job };
    }

    await terminalFallbackRace("newer", "superseded");
    await terminalFallbackRace("human", "human");
    await terminalFallbackRace("uncertain", "uncertain");
    await terminalFallbackRace("busy", "busy");
    fallbackMode = "sent";

    const ownerEmailFailureContact = await contact.submit.handler(ctx, {
      name: "Renter owner-email-failure",
      email: "owner-email-failure@example.invalid",
      message: "Please help with a booking question.",
      requestId: "contact-support-owner-email-failure",
    });
    const ownerEmailFailureJob = scheduled.at(-1).args;
    failOwnerAlertEmail = true;
    global.fetch = async () => response(503, { error: "temporary" });
    const sendsBeforeOwnerEmailFailure = fallbackProviderSendCount;
    await notify.contactAutoReply.handler(ctx, { ...ownerEmailFailureJob, attempt: 3 });
    failOwnerAlertEmail = false;
    assert.equal(docs.get(ownerEmailFailureContact.id).handled, true, "a mailer exception cannot prevent the central renter acknowledgement");
    assert.equal(fallbackProviderSendCount, sendsBeforeOwnerEmailFailure + 1);
    assert.ok(tables.get("admin_notifications").some(row => row.eventKey === `contact-auto-reply-failed:${ownerEmailFailureContact.id}`), "the durable owner alert survives an email transport failure");

    // A missing worker secret is a configuration failure, not a false Gaffer success.
    sentMail.length = 0;
    const inboxMessagesBeforeMissingSecret = tables.get("email_messages").length;
    delete process.env.INBOUND_EMAIL_SECRET;
    calls = 0;
    global.fetch = async () => { calls += 1; throw new Error("must not call the worker without auth"); };
    const alreadyHandled = await notify.contactAutoReply.handler(ctx, {
      ...contactJob,
      attempt: 3,
    });
    assert.deepEqual(alreadyHandled, { ok: true, skipped: true });
    assert.equal(calls, 0, "the app does not call the inbound worker again for a completed enquiry");
    assert.equal(tables.get("email_messages").length, inboxMessagesBeforeMissingSecret, "configuration failures preserve all central inbox messages");
    assert.equal(sentMail.length, 0, "no repeat alert for a completed enquiry");
    assert.equal(fallbackCalls.length, 1 + 4 + 1, "a missing Gaffer secret does not start the fallback without authenticated inbox access");

    const unconfigured = await contact.submit.handler(ctx, {
      name: "Renter without automated email",
      email: "worker-unconfigured@example.invalid",
      message: "Can I hire a tripod?",
      requestId: "contact-support-worker-not-configured",
    });
    const unconfiguredJob = scheduled.at(-1).args;
    assert.deepEqual(await notify.contactAutoReply.handler(ctx, unconfiguredJob), { ok: false, escalated: true });
    assert.equal(calls, 0, "the app does not call the inbound worker without its bearer secret");
    assert.equal(fallbackCalls.length, 1 + 4 + 1);
    assert.equal(docs.get(unconfigured.id).handled, false);
    assert.ok(tables.get("admin_notifications").some(row => row.eventKey === `contact-auto-reply-failed:${unconfigured.id}` && row.emailThreadId === unconfiguredJob.threadId));

    process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
    process.env.INBOUND_REPLY_ADDRESS = "support@example.invalid";
    process.env.ADMIN_TOKEN = "contact-fixture-admin";
    const formRequest = await contact.submit.handler(ctx, {
      name: "Renter manually answered",
      email: "staff-answered@example.invalid",
      message: "Can I collect later?",
      requestId: "contact-support-staff-answer",
    });
    const delayedJob = scheduled.at(-1).args;
    const syntheticProviderCalls = [];
    const adminCtx = {
      ...ctx,
      runMutation: (ref, args) => inbox[String(ref).split(".").at(-1)].handler(ctx, args),
      runAction: async (ref, args) => {
        assert.equal(String(ref), "emailMailer.sendBusinessReply");
        syntheticProviderCalls.push(args);
        return { sent: true, transport: "gmail", gmailMessageId: "staff-accepted", messageId: "<manual-contact@example.invalid>" };
      },
    };
    const formInbox = await inbox.adminThread.handler(ctx, { token: "contact-fixture-admin", threadId: delayedJob.threadId });
    assert.equal(formInbox.messages.find(message => message._id === delayedJob.inboundId)?.text, "Can I collect later?");
    const formStaffReply = () => inbox.sendOwnerReply.handler(adminCtx, {
      token: "contact-fixture-admin", threadId: delayedJob.threadId, replyId: "contact-manual-reply-001", text: "Yes, that’s fine.",
    });
    const existingAlert = await contact.alertGafferReplyFailure.handler(ctx, { id: formRequest.id });
    assert.equal(docs.get(existingAlert).emailThreadId, delayedJob.threadId);
    await db.patch(existingAlert, { managerStatus: "queued", managerGeneration: 1 });
    const beforeRacingFallback = fallbackCalls.length;
    const beforeRacingMail = sentMail.length;
    global.fetch = async () => {
      assert.deepEqual(await formStaffReply(), { ok: true });
      return response(503, { error: "temporary" });
    };
    const manualReply = await notify.contactAutoReply.handler(ctx, { ...delayedJob, attempt: 3 });
    assert.deepEqual(manualReply, { ok: true, skipped: true }, "staff replying during Gaffer's request also stops terminal escalation");
    assert.equal(docs.get(existingAlert).read, true, "confirming the staff reply clears the exact existing unread alert");
    assert.equal(docs.get(existingAlert).managerStatus, "skipped", "an undispatched Manager alert is stopped");
    assert.equal(fallbackCalls.length, beforeRacingFallback);
    assert.equal(sentMail.length, beforeRacingMail);
    const duplicateManual = await formStaffReply();
    assert.deepEqual(duplicateManual, { ok: true, duplicate: true });
    assert.equal(syntheticProviderCalls.length, 1);
    assert.equal(syntheticProviderCalls[0].to, "staff-answered@example.invalid");
    const beforeLateNotifications = tables.get("admin_notifications").length;
    const beforeLateMail = sentMail.length;
    const beforeLateFallback = fallbackCalls.length;
    let lateWorkerCalls = 0;
    global.fetch = async () => { lateWorkerCalls++; return response(503, { error: "temporary" }); };
    await notify.contactAutoReply.handler(ctx, { ...delayedJob, attempt: 3 });
    assert.equal(lateWorkerCalls, 0, "the delayed Gaffer job does not run after an accepted staff reply");
    assert.equal(fallbackCalls.length, beforeLateFallback, "the delayed job does not send an acknowledgement after staff already replied");
    assert.equal(tables.get("admin_notifications").length, beforeLateNotifications, "the delayed job does not raise an obsolete alert");
    assert.equal(sentMail.length, beforeLateMail, "the delayed job does not email an obsolete alert");
    assert.equal(docs.get(formRequest.id).handled, true);

    const contactSource = fs.readFileSync(path.join(__dirname, "../convex/contact.ts"), "utf8");
    const contactPage = fs.readFileSync(path.join(__dirname, "../src/app/contact/page.tsx"), "utf8");
    const inboundSource = fs.readFileSync(path.join(__dirname, "../src/app/api/email/inbound/route.ts"), "utf8");
    const notifySource = fs.readFileSync(path.join(__dirname, "../convex/notify.ts"), "utf8");
    const chatBubble = fs.readFileSync(path.join(__dirname, "../src/components/chat/ChatKit.tsx"), "utf8");
    assert.match(contactSource, /return \{ id: null, suppressed: true as const \}/, "honeypot suppression is distinguishable from successful delivery");
    assert.match(contactPage, /if \(!result\?\.id\) throw new Error/, "a suppressed or missing submission cannot show a false success");
    assert.match(contactPage, /renterFacingError\(e,/, "technical transport details are reduced to safe renter-facing guidance");
    assert.match(contactPage, /Gaffer will try to answer/, "the confirmation accurately describes Gaffer's first response");
    assert.doesNotMatch(contactPage, /The Grand Building|WC2N\s*5EJ|Waterstones/i, "public contact copy must not reveal the private pickup address or meeting landmark");
    assert.match(contactPage, /exact meeting point after payment, verification and booking confirmation/i, "contact page tells renters when exact pickup details are disclosed");
    assert.match(inboundSource, /providerId: `contact-form:\$\{contactId\}`/, "contact retries share a stable provider id for durable dedupe");
    assert.match(inboundSource, /claim\.state === "done"[\s\S]*?duplicate: true/, "an ambiguous retry safely acknowledges already-completed Gaffer work");
    assert.match(notifySource, /api\.emailInbox\.sendAssistantReply/, "the exhausted contact flow uses the central email outbox for its safe fallback");
    assert.match(chatBubble, /Open contact form/, "Gaffer's contact route is presented as a named action, not a pasted URL");
    console.log("PASS contact support reliability: ambiguous retry, exhausted/configuration failures, durable inbox retention, privacy-safe escalation, and false-success prevention.");
  } finally {
    global.fetch = originalFetch;
    if (originalSecret === undefined) delete process.env.INBOUND_EMAIL_SECRET; else process.env.INBOUND_EMAIL_SECRET = originalSecret;
    if (originalAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = originalAppUrl;
    if (originalTelegramToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = originalTelegramToken;
    if (originalTelegramChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID; else process.env.TELEGRAM_ADMIN_CHAT_ID = originalTelegramChat;
    if (originalConvexUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL; else process.env.NEXT_PUBLIC_CONVEX_URL = originalConvexUrl;
    if (originalResendWebhookSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET; else process.env.RESEND_WEBHOOK_SECRET = originalResendWebhookSecret;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

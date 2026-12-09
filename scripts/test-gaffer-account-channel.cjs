const assert = require("node:assert/strict");
const fs = require("node:fs");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");

const chat = load("convex/chat.ts");
const rentalChat = load("convex/rentalChat.ts");
const rentalChatHelpers = load("convex/lib/rentalChat.ts");
const { TRAFALGAR_PICKUP_ADDRESS } = load("shared/pickupLocation.ts");
const { signGafferCompletion } = load("shared/gafferCompletionProof.ts");
const { isGafferHumanHandoffOffer } = load("shared/gafferHumanHandoff.ts");
const { GAFFER_AUTO_RESUME_MS } = load("convex/lib/rentalChat.ts");
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
let requestSequence = 0;
const recordQuestion = (token, text, requestId = `account-support-request-${String(++requestSequence).padStart(4, "0")}`) =>
  chat.recordGafferUserMessage.handler(ctx, { token, text, requestId });
const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;
process.env.ADMIN_TOKEN = "fixture-admin";

const account = put("accounts", { email: "account-channel@test.invalid" });
const otherAccount = put("accounts", { email: "other-channel@test.invalid" });
put("sessions", { token: "renter", accountId: account._id, expiresAt: now + 60_000 });
put("sessions", { token: "other", accountId: otherAccount._id, expiresAt: now + 60_000 });
const proofSecret = "synthetic-only-account-channel-proof-secret";
process.env.GAFFER_COMPLETION_PROOF_SECRET = proofSecret;
const saveReply = async (question, text, resolved = false) => {
  const completionProof = await signGafferCompletion(proofSecret, { messageId: question.messageId, answer: text.trim(), resolved, expiresAt: Date.now() + 120_000 });
  return chat.recordGafferReply.handler(ctx, { token: "renter", renterMessageId: question.messageId, text, completionProof });
};

(async () => {
  try {
    assert.equal(isGafferHumanHandoffOffer("Would you like me to connect you with a team member?"), false, "team-offer wording alone cannot expose a human button");
    assert.equal(isGafferHumanHandoffOffer("Would you like me to connect you with a team member?", true), true, "a human offer is allowed only in response to explicit renter intent");
    assert.equal(isGafferHumanHandoffOffer("Would you like me to recommend a lens?"), false);
    assert.equal(isGafferHumanHandoffOffer("Our human team is available on weekdays."), false);
    const messageCountBeforeUnauthorized = (tables.get("messages") ?? []).length;
    const queuedBeforeUnauthorized = scheduled.length;
    await assert.rejects(() => recordQuestion("missing-session", "Can you help me?", "account-support-unauthenticated-0001"), /unauthorized/);
    assert.equal((tables.get("messages") ?? []).length, messageCountBeforeUnauthorized, "unauthenticated requests cannot persist a renter question");
    assert.equal(scheduled.length, queuedBeforeUnauthorized, "unauthenticated requests cannot enqueue Gaffer work");
    setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
    let fixtureSuccessfulReply = false;
    setMock("ai", { generateObject: async () => {
      if (!fixtureSuccessfulReply) throw new Error("No provider call expected in fallback test.");
      return { object: { reply: "Open My account to check your profile settings.", handoff: false, offerCredit: false, resolved: false, suggestedAction: "none" } };
    } });
    const { gafferReply } = load("convex/gaffer.ts");
    const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const fallbackPosted = [];
    const gafferContext = {
      escalated: false,
      gafferGeneration: 1,
      latestRenterId: "renter-message-1",
      messages: [{ sender: "renter", text: "Can you help me choose a microphone?" }],
    };
    const gafferCtx = {
      runQuery: async (reference) => {
        assert.equal(reference, "chat._gafferContext");
        return gafferContext;
      },
      runMutation: async (reference, args) => {
        assert.equal(reference, "chat._postBot");
        fallbackPosted.push(args);
        return true;
      },
    };
    await gafferReply.handler(gafferCtx, { accountId: account._id, messageId: "renter-message-1" });
    assert.match(fallbackPosted.at(-1).text, /ask me again.*keep helping here/i);
    assert.equal(fallbackPosted.at(-1).offerHuman, undefined, "a temporary model failure must not immediately offer a human");
    assert.equal(fallbackPosted.at(-1).handoff, undefined, "a routine model failure must not escalate the chat");
    gafferContext.booking = { stage: "confirmed", verification: { status: "verified" }, cancellation: { termsVersion: "2026-11-v26", termsText: "Signed test terms", policy: "store_credit", timingBasis: "More than 48 hours before pickup" } };
    gafferContext.messages = [{ sender: "renter", text: "Is my rental confirmed?" }, { sender: "bot", text: "Your rental is confirmed." }, { sender: "renter", text: "What happens if I cancel?" }];
    await gafferReply.handler(gafferCtx, { accountId: account._id, bookingId: "fixture-booking", messageId: "renter-message-1" });
    assert.match(fallbackPosted.at(-1).text, /account-credit-only window/i, "a hypothetical cancellation follow-up uses this booking's signed terms and current window");
    assert.match(fallbackPosted.at(-1).text, /nothing has been cancelled or credited/i, "asking a question never claims an action was taken");
    assert.equal(fallbackPosted.at(-1).handoff, undefined, "an eligibility question does not require a person");
    gafferContext.messages = [{ sender: "renter", text: "What happens if I cancel tomorrow?" }];
    await gafferReply.handler(gafferCtx, { accountId: account._id, bookingId: "fixture-booking", messageId: "renter-message-1" });
    assert.match(fallbackPosted.at(-1).text, /can't confirm a future cancellation outcome/i, "a future cancellation never reuses the current window");
    delete gafferContext.booking;
    gafferContext.messages = [{ sender: "renter", text: "Can you help me choose a microphone?" }];
    gafferContext.messages[0].text = "Please connect me to a person.";
    await gafferReply.handler(gafferCtx, { accountId: account._id, messageId: "renter-message-1" });
    assert.equal(fallbackPosted.at(-1).handoff, true, "explicit human requests still escalate immediately");
    if (originalOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalOpenRouterKey;

    const firstRequestId = "account-support-request-first-0001";
    const first = await recordQuestion("renter", "Where can I see my account settings?", firstRequestId);
    assert.equal(first.handledByHuman, false);
    assert.equal(first.duplicate, false);
    const firstGafferSchedule = scheduled.find((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === first.messageId);
    assert(firstGafferSchedule, "saving an account-support question durably schedules Gaffer on the server");
    const initialRetry = scheduled.find(entry => entry[0] === 45000 && entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === first.messageId);
    const initialFallback = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === first.messageId);
    assert(initialRetry && initialFallback, "initial response failure has both a retry and a separate fallback");
    assert.equal(initialRetry[2].expectedGeneration, initialFallback[2].generation, "both recovery paths retain the original handoff generation");
    const recoveredAccount = put("accounts", { email: "initial-recovery@test.invalid" });
    put("sessions", { token: "initial-recovery", accountId: recoveredAccount._id, expiresAt: now + 60000 });
    const missed = await recordQuestion("initial-recovery", "Can you help with a camera?");
    const watchdog = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === missed.messageId);
    assert.equal(await chat._postBot.handler(ctx, watchdog[2]), true, "an initial crash yields a neutral fallback");
    assert.equal(await chat._postBot.handler(ctx, watchdog[2]), false, "replayed fallback never duplicates the answer");
    const recoveredContext = await chat._gafferContext.handler(ctx, { accountId: recoveredAccount._id });
    let staleWrites = 0;
    await gafferReply.handler({ runQuery: async () => recoveredContext, runMutation: async () => { staleWrites++; } }, { accountId: recoveredAccount._id, messageId: missed.messageId, expectedGeneration: recoveredContext.gafferGeneration });
    assert.equal(staleWrites, 0, "a delayed retry must not replace a fallback already delivered");
    await gafferReply.handler({ runQuery: async () => ({ ...recoveredContext, gafferReplyTo: null, gafferGeneration: recoveredContext.gafferGeneration + 1 }), runMutation: async () => { staleWrites++; } }, { accountId: recoveredAccount._id, messageId: missed.messageId, expectedGeneration: recoveredContext.gafferGeneration });
    assert.equal(staleWrites, 0, "a retry cannot cross a human handoff generation");
    const ownerQuestion = await recordQuestion("initial-recovery", "Can you check a lens?");
    const ownerWatchdog = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === ownerQuestion.messageId);
    put("messages", { accountId: recoveredAccount._id, sender: "owner", text: "I’ll help with that.", at: now + 1000, readByOwner: true });
    assert.equal(await chat._postBot.handler(ctx, ownerWatchdog[2]), false, "a human answer suppresses the watchdog even without a handoff flag");
    const messageCountBeforeReplay = tables.get("messages").length;
    const scheduleCountBeforeReplay = scheduled.length;
    const firstReplay = await recordQuestion("renter", "Where can I see my account settings?", firstRequestId);
    assert.equal(String(firstReplay.messageId), String(first.messageId), "a request replay returns the original account-support message");
    assert.equal(firstReplay.duplicate, true);
    assert.equal(tables.get("messages").length, messageCountBeforeReplay, "replaying a question does not insert it twice");
    assert.equal(scheduled.length, scheduleCountBeforeReplay, "replaying a question does not enqueue a second Gaffer answer");
    const supportThread = tables.get("chat_threads").find((thread) => thread.accountId === account._id && thread.bookingId == null);
    assert.equal(String(supportThread.firstRenterMessageId), String(first.messageId), "new support threads persist their true first renter message");
    const accountGafferContext = {
      escalated: false,
      gafferGeneration: supportThread.gafferGeneration ?? 0,
      latestRenterId: first.messageId,
      messages: [{ sender: "renter", text: "Where can I see my account settings?" }],
    };
    let loseCommittedReply = true;
    const durableGafferCtx = {
      runQuery: async (reference) => {
        assert.equal(reference, "chat._gafferContext");
        return accountGafferContext;
      },
      runMutation: async (reference, args) => {
        assert.equal(reference, "chat._postBot");
        const committed = await chat._postBot.handler(ctx, args);
        if (loseCommittedReply) {
          loseCommittedReply = false;
          throw new Error("Synthetic worker response lost after its reply committed.");
        }
        return committed;
      },
    };
    fixtureSuccessfulReply = true;
    const savedProviderKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "synthetic-provider-only";
    try {
      await assert.rejects(gafferReply.handler(durableGafferCtx, { accountId: account._id, messageId: first.messageId }), /response lost/);
      assert.match(tables.get("messages").find(message => message._id === supportThread.notificationPromptMessageId)?.text ?? "", /check your profile settings/, "the fixture lost the acknowledgement of a successful answer, not an outage notice");
      await gafferReply.handler(durableGafferCtx, { accountId: account._id, messageId: first.messageId });
    } finally {
      fixtureSuccessfulReply = false;
      if (savedProviderKey === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = savedProviderKey;
    }
    const firstReplies = () => tables.get("messages").filter((message) => message.accountId === account._id && message.bookingId == null && message.sender === "bot" && message._id === supportThread.notificationPromptMessageId);
    assert.equal(firstReplies().length, 1, "a persisted question still gets its answer when the worker loses its acknowledgement");
    assert.equal(firstReplies().length, 1, "replaying after a committed reply does not duplicate it");
    const answer = { saved: true, messageId: firstReplies()[0]._id, offerHuman: firstReplies()[0].meta?.offerHuman === true };
    assert.equal(String(supportThread.gafferReplyTo), String(first.messageId), "the persisted answer is fenced to the question it answers");
    assert((await chat.myThread.handler(ctx, { token: "renter" })).every(message => String(message.gafferAnsweredRenterId) === String(first.messageId)), "the storefront receives the authoritative answered-question identity for this owned thread");
    assert.equal(String(supportThread.notificationPromptMessageId), String(answer.messageId), "notification prompt anchors to the first server Gaffer answer");
    const initialConversation = await rentalChat.messages.handler(ctx, { token: "renter", admin: false, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(String(initialConversation.notificationPromptMessageId), String(answer.messageId), "the renter query returns the persisted notification anchor");
    const adminConversation = await rentalChat.messages.handler(ctx, { token: "fixture-admin", admin: true, accountId: account._id, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(adminConversation.notificationPromptMessageId, null, "the notification anchor is not exposed as renter-only UI metadata to admins");
    await assert.rejects(() => chat.requestHuman.handler(ctx, { token: "renter", offerMessageId: answer.messageId }), /Gaffer must offer a team handoff/);
    const offerQuestion = await recordQuestion("renter", "I have a complicated booking question.");
    const offer = await saveReply(offerQuestion, "Would you like me to connect you with a team member?");
    assert.equal(offer.offerHuman, false, "a generic team offer is not made available to the chat UI");
    assert.equal((await db.get(offer.messageId)).meta?.offerHuman, undefined, "generic team-offer wording is not persisted as permission");
    assert.equal((await db.get(offer.messageId)).text, "I can keep helping here. What should I check next?", "an unsolicited handoff sentence is removed from the renter-visible reply");
    await assert.rejects(() => chat.requestHuman.handler(ctx, { token: "renter", offerMessageId: offer.messageId }), /Gaffer must offer a team handoff/);
    const directRequest = await recordQuestion("other", "Please connect me with a person.");
    assert.equal(directRequest.handledByHuman, true, "direct human requests bypass Gaffer and escalate immediately");
    assert(tables.get("chat_threads").some((thread) => thread.accountId === otherAccount._id && thread.escalated), "direct requests reach the team's escalation queue");
    const gafferPrompt = fs.readFileSync("convex/gaffer.ts", "utf8");
    assert.match(gafferPrompt, /After a resolved answer with ten minutes of renter silence, the system sends an INTERNAL team notification only; it does not send the renter a follow-up or reveal a handoff control/);
    assert.doesNotMatch(gafferPrompt, /system asks whether the renter wants the team after 10 minutes|server offers it after an answered issue has been quiet for ten minutes/, "Gaffer's model instructions must not confuse the internal alert with a customer-facing follow-up");
    const widget = fs.readFileSync("src/components/BotBubble.tsx", "utf8");
    assert(widget.includes("m.meta?.offerHuman") && widget.includes("<HumanHandoffOffer"), "the storefront widget only shows handoff after Gaffer offers it");
    assert(widget.includes("offerMessageId: m.id"), "the storefront handoff action proves it follows Gaffer's live offer");
    assert(widget.indexOf('aria-label="Chat notifications"') < widget.indexOf("<HumanHandoffOffer"), "the notification prompt follows Gaffer's first answer before later controls");
    assert(widget.includes("requestId: accountRequestId!") && widget.includes("createClientRequestId"), "the account widget retries the same saved question idempotently");
    assert(!widget.includes("recordAccountReply"), "authenticated account questions no longer depend on browser reply completion");

    const originalProviderKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "synthetic-provider-key";
    setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
    setMock("ai", { generateObject: async () => { throw new Error("Synthetic provider outage."); } });
    const providerAccount = put("accounts", { email: "provider-failure@test.invalid" });
    put("sessions", { token: "provider-failure", accountId: providerAccount._id, expiresAt: now + 60_000 });
    const providerQuestion = await recordQuestion("provider-failure", "Can you help with my account?", "account-support-provider-failure-0001");
    const providerThread = tables.get("chat_threads").find((thread) => thread.accountId === providerAccount._id && thread.bookingId == null);
    const providerContext = {
      escalated: false,
      gafferGeneration: providerThread.gafferGeneration ?? 0,
      latestRenterId: providerQuestion.messageId,
      messages: [{ sender: "renter", text: "Can you help with my account?" }],
      booking: null,
      catalogueWindow: null,
      hours: "10:00–18:00",
      location: null,
      accountRentals: [],
      accountCredit: { available: 0, currency: "GBP" },
      checkoutUi: { accountCredit: "Available account credit is shown at checkout." },
    };
    const providerFailureContext = {
      runQuery: async () => providerContext,
      runMutation: async (reference, args) => {
        assert.equal(reference, "chat._postBot");
        return chat._postBot.handler(ctx, args);
      },
    };
    await gafferReply.handler(providerFailureContext, { accountId: providerAccount._id, messageId: providerQuestion.messageId });
    const providerFallback = tables.get("messages").find((message) => message.accountId === providerAccount._id && message.sender === "bot");
    assert.match(providerFallback.text, /ask me again.*keep helping here/i, "a provider failure is converted to a saved fallback instead of losing the account question");
    if (originalProviderKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalProviderKey;

    const takeoverAccount = put("accounts", { email: "human-takeover@test.invalid" });
    put("sessions", { token: "human-takeover", accountId: takeoverAccount._id, expiresAt: now + 60_000 });
    const takeoverQuestion = await recordQuestion("human-takeover", "Can someone help me with a change?", "account-support-human-takeover-0001");
    const takeoverThread = tables.get("chat_threads").find((thread) => thread.accountId === takeoverAccount._id && thread.bookingId == null);
    await db.patch(takeoverThread._id, { escalated: true, escalatedAt: now, gafferGeneration: (takeoverThread.gafferGeneration ?? 0) + 1 });
    const takeoverContext = {
      runQuery: async () => ({ escalated: true, gafferGeneration: takeoverThread.gafferGeneration, latestRenterId: takeoverQuestion.messageId, messages: [{ sender: "renter", text: "Can someone help me with a change?" }] }),
      runMutation: async () => { throw new Error("Gaffer must not post after human takeover."); },
    };
    await gafferReply.handler(takeoverContext, { accountId: takeoverAccount._id, messageId: takeoverQuestion.messageId });
    assert.equal(tables.get("messages").filter((message) => message.accountId === takeoverAccount._id && message.sender === "bot").length, 0, "a previously queued answer stays quiet after human takeover");

    const stale = await recordQuestion("renter", "One more question.");
    const latest = await recordQuestion("renter", "Actually, one last question.");
    assert.equal((await chat.recordGafferReply.handler(ctx, {
      token: "renter",
      renterMessageId: stale.messageId,
      text: "This stale response must not be saved.",
    })).saved, false);
    await db.patch(latest.messageId, { text: "I would like to speak to a person about this." });
    const latestAnswer = await saveReply(latest, "Would you like me to connect you with a team member?");
    assert.equal(latestAnswer.saved, true);
    assert.equal(latestAnswer.offerHuman, true);
    const savedLatestAnswer = await db.get(latestAnswer.messageId);
    assert.equal(savedLatestAnswer?.meta?.offerHuman, true);
    assert.equal(String(supportThread.notificationPromptMessageId), String(answer.messageId), "reopened and longer chats do not move the notification prompt to a recent exchange");
    const latestSupportMessage = (await db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", undefined).eq("accountId", account._id)).order("desc").take(1))[0];
    assert.equal(latestSupportMessage?._id, latestAnswer.messageId);

    await assert.rejects(() => chat.requestHuman.handler(ctx, { token: "renter", offerMessageId: offer.messageId }), /Gaffer must offer a team handoff/);
    await chat.requestHuman.handler(ctx, { token: "renter", offerMessageId: latestAnswer.messageId });
    const handoffQuestion = await recordQuestion("renter", "I still need to speak with a person.");
    assert.equal(handoffQuestion.handledByHuman, true);
    const suppressedReply = await chat.recordGafferReply.handler(ctx, {
      token: "renter",
      renterMessageId: handoffQuestion.messageId,
      text: "Gaffer must not answer during human handoff.",
    });
    assert.deepEqual(suppressedReply, { saved: false, handledByHuman: true });

    const supportThreads = tables.get("chat_threads").filter((thread) => thread.accountId === account._id && thread.bookingId == null);
    assert.equal(supportThreads.length, 1, "all account enquiries use one general support thread");
    const supportMessages = tables.get("messages").filter((message) => message.accountId === account._id && message.bookingId == null);
    assert.equal(supportMessages.length, 9);
    assert.equal(supportMessages.at(-1).text, "I still need to speak with a person.");

    for (let index = 0; index < 55; index++) put("messages", { accountId: account._id, sender: "bot", text: `Older prompt paging fixture ${index}`, at: now + index + 1 });
    const longConversation = await rentalChat.messages.handler(ctx, { token: "renter", admin: false, paginationOpts: { numItems: 50, cursor: null } });
    assert.equal(String(longConversation.notificationPromptMessageId), String(answer.messageId), "a long/reopened support history retains the true prompt anchor");
    assert.equal(longConversation.page.some((message) => String(message._id) === String(answer.messageId)), false, "the regression proves the anchor survives after its message leaves the latest page");
    for (let index = 55; index < 120; index++) put("messages", { accountId: account._id, sender: "bot", text: `Older prompt paging fixture ${index}`, at: now + index + 1 });
    const longWidget = await chat.myThread.handler(ctx, { token: "renter" });
    assert.equal(longWidget.length,100);
    assert(longWidget.every(message => message.notificationPromptAnchorOutsidePage && !message.notificationPromptAnchor), "the storefront knows the verified anchor exists outside its bounded page");

    const legacyAccount = put("accounts", { email: "legacy-channel@test.invalid" });
    put("sessions", { token: "legacy", accountId: legacyAccount._id, expiresAt: now + 60_000 });
    const legacyMessageId = put("messages", { accountId: legacyAccount._id, sender: "renter", text: "A legacy message", at: now - 10 });
    put("chat_threads", { accountId: legacyAccount._id, escalated: false, updatedAt: now - 10 });
    const legacyReply = await recordQuestion("legacy", "A later message in the old thread");
    const legacyThread = tables.get("chat_threads").find((thread) => thread.accountId === legacyAccount._id && thread.bookingId == null);
    assert.equal(String(legacyThread.firstRenterMessageId), String(legacyMessageId._id), "legacy threads recover the real first renter message rather than anchoring to the newer message");
    assert.notEqual(String(legacyMessageId._id), String(legacyReply.messageId));
    const legacyAnswer = await chat.recordGafferReply.handler(ctx, {
      token: "legacy", renterMessageId: legacyReply.messageId, text: "Here is the answer.",
      completionProof: await signGafferCompletion(proofSecret, { messageId: legacyReply.messageId, answer: "Here is the answer.", resolved: false, expiresAt: now + 60_000 }),
    });
    assert.equal(legacyAnswer.saved, true);
    assert.equal(String(legacyThread.notificationPromptMessageId), String(legacyAnswer.messageId), "the next real answer gives legacy conversations a notification invitation");

    const systemFirstAccount = put("accounts", { email: "system-first-channel@test.invalid" });
    put("sessions", { token: "system-first", accountId: systemFirstAccount._id, expiresAt: now + 60_000 });
    await rentalChatHelpers.postRentalMessage(ctx, { accountId: systemFirstAccount._id, sender: "system", text: "Welcome to support." });
    const firstRenterAfterSystem = await recordQuestion("system-first", "Can I get a quote?");
    const systemFirstThread = tables.get("chat_threads").find((thread) => thread.accountId === systemFirstAccount._id && thread.bookingId == null);
    assert.equal(String(systemFirstThread.firstRenterMessageId), String(firstRenterAfterSystem.messageId), "prior system notices do not suppress the first-renter anchor");
    assert(scheduled.some((entry) => entry[0] === GAFFER_AUTO_RESUME_MS && entry[2]?.expectedUpdatedAt), "human handoff retains its four-hour return timer");
    await assert.rejects(() => chat.recordGafferReply.handler(ctx, {
      token: "other",
      renterMessageId: first.messageId,
      text: "Cross-account reply",
    }), /not part of your account-support thread/);

    const widgetAccount = put("accounts", { email: "widget-rental@test.invalid" });
    put("sessions", { token: "widget-rental", accountId: widgetAccount._id, expiresAt: now + 60_000 });
    const widgetBooking = put("bookings", { accountId: widgetAccount._id, status: "active", lineItems: [] });
    const widgetRequest = { token: "widget-rental", bookingId: widgetBooking._id, text: "Can I extend the camera?", requestId: "widget-rental-request-00000001" };
    const rentalMessage = await chat.send.handler(ctx, widgetRequest);
    const replay = await chat.send.handler(ctx, widgetRequest);
    assert.equal(replay.messageId, rentalMessage.messageId, "widget rental retries do not duplicate messages");
    const widgetThread = tables.get("chat_threads").find((thread) => thread.accountId === widgetAccount._id && thread.bookingId === widgetBooking._id);
    await db.patch(widgetThread._id, { escalated: true });
    assert.equal((await chat.send.handler(ctx, widgetRequest)).handledByHuman, true, "replaying a message after human takeover does not wait for Gaffer");
    assert(scheduled.some((entry) => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === rentalMessage.messageId && entry[2]?.bookingId === widgetBooking._id), "widget rental question schedules the rental-scoped Gaffer handler");
    const rentalMessages = await chat.myThread.handler(ctx, { token: "widget-rental", bookingId: widgetBooking._id });
    assert.deepEqual(rentalMessages.map((entry) => entry.text), [widgetRequest.text]);
    const legacySecret = "https://dbcinemarentals.com/account/access#" + "z".repeat(43);
    const legacyEmail = put("messages", { accountId: widgetAccount._id, bookingId: widgetBooking._id, sender: "renter", text: `Forwarded: ${legacySecret}`, at: now + 1, meta: { channel: "email" }, readByOwner: true });
    const nativeMessage = put("messages", { accountId: widgetAccount._id, bookingId: widgetBooking._id, sender: "renter", text: `My native message: ${legacySecret}`, at: now + 2, readByOwner: true });
    const historicalProjection = await chat.myThread.handler(ctx, { token: "widget-rental", bookingId: widgetBooking._id });
    assert(!historicalProjection.find(message => message._id === legacyEmail._id).text.includes("z".repeat(43)), "already mirrored email messages are redacted on read");
    assert(historicalProjection.find(message => message._id === nativeMessage._id).text.includes("z".repeat(43)), "native chat messages are not altered by email protection");
    assert(legacyEmail.text.includes("z".repeat(43)), "read-time redaction preserves historical storage");
    await db.patch(widgetBooking._id, { idVerifyStatus: 'requires_input', verificationEvidenceRevision: 4 });
    const oldVerification = put('messages', { accountId: widgetAccount._id, bookingId: widgetBooking._id, sender: 'system', text: 'Didit approved your documents.', meta: { kind: 'verification_update', status: 'verified', verificationRevision: 2 }, at: now + 3 });
    const oldSameStatus = put('messages', { accountId: widgetAccount._id, bookingId: widgetBooking._id, sender: 'system', text: 'Please replace your photo ID.', meta: { kind: 'verification_update', status: 'requires_input', verificationRevision: 3 }, at: now + 4 });
    const currentVerification = put('messages', { accountId: widgetAccount._id, bookingId: widgetBooking._id, sender: 'system', text: 'Please replace your proof of address.', meta: { kind: 'verification_update', status: 'requires_input', verificationRevision: 4 }, at: now + 5 });
    const verificationWidget = await chat.myThread.handler(ctx, { token: 'widget-rental', bookingId: widgetBooking._id });
    const verificationRental = await rentalChat.messages.handler(ctx, { token: 'widget-rental', bookingId: widgetBooking._id, admin: false, paginationOpts: { cursor: null, numItems: 50 } });
    const verificationContext = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    for (const old of [oldVerification, oldSameStatus]) {
      const widget = verificationWidget.find(message => message._id === old._id);
      const rental = verificationRental.page.find(message => message._id === old._id);
      const context = verificationContext.messages.find(message => message._id === old._id);
      assert.equal(widget.verificationSuperseded, true, 'widget marks previous decisions historical');
      assert.equal(rental.verificationSuperseded, true, 'rental chat applies the same evidence fence');
      assert.match(widget.text, /Past verification update/);
      assert.equal(widget.meta, null, 'stale metadata cannot render interactive controls');
      assert.equal(context.text, widget.text, 'Gaffer receives the same safe history summary, not the old provider decision');
    }
    assert.equal(verificationWidget.find(message => message._id === currentVerification._id).text, currentVerification.text, 'current verification guidance stays available');
    assert.equal(verificationContext.messages.find(message => message._id === currentVerification._id).text, currentVerification.text, 'Gaffer receives current guidance');
    for (const message of [oldVerification, oldSameStatus, currentVerification]) await db.delete(message._id);
    const historyContext = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    const widgetStart = Math.floor((now + 86400000) / 86400000) * 86400000;
    await db.patch(widgetBooking._id, { status: "confirmed", lineItems: [{ title: "Fixture camera", qty: 1, start: widgetStart, end: widgetStart + 86400000, pickupTime: "12:00", returnTime: "12:00" }], idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit", idVerifiedAt: now - 1000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
    const unpaidConfirmation = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.match(unpaidConfirmation.booking.status, /not.*confirmed|cannot.*confirm/i, "Gaffer cannot confirm a rental without a valid payment confirmation");
    assert.equal(unpaidConfirmation.booking.handoverReady, false);
    const statusAnswers = [];
    await gafferReply.handler({
      runQuery: async () => ({ ...unpaidConfirmation, escalated: false, latestRenterId: "status-question", messages: [{ sender: "renter", text: "Is my booking confirmed?" }] }),
      runMutation: async (_reference, args) => { statusAnswers.push(args.text); },
    }, { accountId: widgetAccount._id, bookingId: widgetBooking._id, messageId: "status-question" });
    assert.match(statusAnswers[0], /can't confirm.*ready for handover/i, "the actual Gaffer handler must not tell the renter that an unpaid booking is ready");
    await db.patch(widgetBooking._id, { idVerifyStatus: 'manual_review' });
    const unpaidReview = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.equal(unpaidReview.booking.paymentConfirmationRecorded, false);
    const unpaidReviewAnswers = [];
    await gafferReply.handler({
      runQuery: async () => ({ ...unpaidReview, escalated: false, latestRenterId: 'status-followup', messages: [{ sender: 'renter', text: 'Is my verification under review?' }, { sender: 'bot', text: 'The verification is under review.' }, { sender: 'renter', text: 'Is my booking confirmed?' }] }),
      runMutation: async (_reference, args) => { unpaidReviewAnswers.push(args.text); },
    }, { accountId: widgetAccount._id, bookingId: widgetBooking._id, messageId: 'status-followup' });
    assert.match(unpaidReviewAnswers[0], /can't confirm payment.*don't pay again/i, 'the actual multi-turn handler does not claim an unproven payment for manual review');
    await db.patch(widgetBooking._id, { idVerifyStatus: 'verified' });
    await db.patch(widgetBooking._id, { paidConfirmedAt: now - 500, verificationChecks: { identity: "approved", selfie: "approved", address: "waiting" } });
    const incompleteConfirmation = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.match(incompleteConfirmation.booking.status, /not.*approved|not.*confirmed|cannot.*confirm/i);
    await db.patch(widgetBooking._id, { verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
    const readyConfirmation = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.equal(readyConfirmation.booking.status, "confirmed");
    assert.equal(readyConfirmation.booking.handoverReady, true);
    assert.equal(readyConfirmation.booking.verification.approvalProven, true);
    const raceAccount = put("accounts", { email: "verification-race@test.invalid" });
    put("sessions", { token: "verification-race", accountId: raceAccount._id, expiresAt: now + 60000 });
    const raceBooking = put("bookings", { accountId: raceAccount._id, status: "confirmed", paidConfirmedAt: now - 1000, idVerifyStatus: "verified", verificationProvider: "didit", idVerificationSource: "didit", idVerifiedAt: now - 2000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" }, lineItems: [] });
    const raceQuestion = await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "Is my verification approved?", requestId: "verification-race-request-00001" });
    const raceContext = await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id });
    const ownershipRaceArgs = { accountId: raceAccount._id, bookingId: raceBooking._id, replyTo: raceQuestion.messageId, generation: raceContext.gafferGeneration, text: "I'll connect you with the team here.", handoff: true };
    const beforeOwnershipRace = (tables.get("messages") ?? []).length;
    const beforeOwnershipSchedule = scheduled.length;
    await db.patch(raceBooking._id, { accountId: otherAccount._id });
    assert.equal(await chat._postBot.handler(ctx, ownershipRaceArgs), false, "a queued handoff cannot post after a rental changes owner");
    assert.equal(await chat._postBot.handler(ctx, { ...ownershipRaceArgs, handoff: false, replyEvidence: raceContext.replyEvidence }), false, "a stale evidence retry cannot post or reschedule after ownership changes");
    assert.equal(scheduled.length, beforeOwnershipSchedule);
    await db.patch(raceBooking._id, { accountId: raceAccount._id });
    await db.patch(raceAccount._id, { blockedAt: now });
    assert.equal(await chat._postBot.handler(ctx, ownershipRaceArgs), false, "a restricted account cannot receive a queued reply");
    assert.equal(await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id }), null);
    await db.patch(raceAccount._id, { blockedAt: undefined, emailVerificationRequired: true });
    assert.equal(await chat._postBot.handler(ctx, ownershipRaceArgs), false, "a revoked email verification fences queued replies");
    assert.equal(await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id }), null);
    assert.equal((tables.get("messages") ?? []).length, beforeOwnershipRace);
    await db.patch(raceAccount._id, { emailVerificationRequired: undefined });
    await db.patch(raceBooking._id, { idVerifyStatus: "manual_review" });
    const raceArgs = { accountId: raceAccount._id, bookingId: raceBooking._id, replyTo: raceQuestion.messageId, generation: raceContext.gafferGeneration, replyEvidence: raceContext.replyEvidence, text: "Your verification is recorded as approved." };
    const beforeRace = (tables.get("messages") ?? []).length;
    assert.equal(await chat._postBot.handler(ctx, raceArgs), false, "a revoked approval fences a stale answer at commit time");
    assert.equal((tables.get("messages") ?? []).length, beforeRace, "the stale answer is never posted");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === raceQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the original unanswered question is retried with fresh evidence");
    const firstWatchdog = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === raceQuestion.messageId);
    assert(firstWatchdog, "an action failure cannot silently strand the renter");
    const refreshed = await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id });
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyEvidence: refreshed.replyEvidence, evidenceAttempt: 1, text: "Your verification is recorded as needing review." }), true, "the fresh result can answer the original question");
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyEvidence: refreshed.replyEvidence, evidenceAttempt: 1, text: "Duplicate" }), false, "replayed retries cannot duplicate the answer");
    assert.equal(await chat._postBot.handler(ctx, firstWatchdog[2]), false, "the watchdog cannot duplicate a successful retry");
    const raceQuestion2 = await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "Is my verification approved now?", requestId: "verification-race-request-00002" });
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyTo: raceQuestion2.messageId }), false);
    const failedRetryWatchdog = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === raceQuestion2.messageId);
    assert(failedRetryWatchdog);
    assert.equal(await chat._postBot.handler(ctx, failedRetryWatchdog[2]), true, "a failed retry eventually gives a neutral answer");
    assert.equal(await chat._postBot.handler(ctx, failedRetryWatchdog[2]), false, "a replayed watchdog is idempotent");
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyTo: raceQuestion2.messageId, replyEvidence: refreshed.replyEvidence }), false, "a late retry cannot overwrite the fallback");
    const raceQuestion3 = await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "What about now?", requestId: "verification-race-request-00003" });
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyTo: raceQuestion3.messageId, evidenceAttempt: 2 }), true, "repeatedly changing evidence ends in a safe answer rather than an infinite retry");
    const raceThreadMessages = await chat.myThread.handler(ctx, { token: "verification-race", bookingId: raceBooking._id });
    assert.match(raceThreadMessages.at(-1).text, /details changed while I was checking/i);
    assert.doesNotMatch(raceThreadMessages.at(-1).text, /recorded as approved/i);
    const pendingQuestion=await chat.send.handler(ctx,{token:'verification-race',bookingId:raceBooking._id,text:'What is happening with my verification?',requestId:'verification-pending-race-00001'});
    const beforeProviderUpdate=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});await db.patch(raceBooking._id,{diditProviderPendingRevision:7});
    const afterProviderUpdate=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});assert.notEqual(beforeProviderUpdate.replyEvidence,afterProviderUpdate.replyEvidence,'a new pending provider revision changes evidence even when the old status was already unapproved');
    assert.equal(await chat._postBot.handler(ctx,{accountId:raceAccount._id,bookingId:raceBooking._id,replyTo:pendingQuestion.messageId,generation:beforeProviderUpdate.gafferGeneration,replyEvidence:beforeProviderUpdate.replyEvidence,text:'The earlier review is still the latest result.'}),false,'an answer based on a superseded provider state cannot post');await db.patch(raceBooking._id,{diditProviderPendingRevision:undefined});await db.delete(pendingQuestion.messageId);
    for (const [index, stage, meta, withEvidence] of [
      [0, 'confirmed', { extensionOffer: { quoteStatus: 'available' } }, false],
      [1, 'active', { renterAction: { kind: 'handover', handoverKind: 'return' } }, false],
      [2, 'confirmed', { renterAction: { kind: 'delivery' } }, true],
      [3, 'active', { extensionOffer: { quoteStatus: 'available' } }, true],
      [4, 'confirmed', { renterAction: { kind: 'delivery' } }, true],
    ]) {
      const cardAccount = put('accounts', { email: `card-fence-${index}@example.invalid` });
      const cardToken = `card-fence-${index}`;
      put('sessions', { token: cardToken, accountId: cardAccount._id, expiresAt: now + 60000 });
      const pickup = Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000;
      const cardBooking = put('bookings', { accountId: cardAccount._id, status: stage, lineItems: [], ...(index === 2 || index === 3 ? {
        fulfilment: "pickup", pickupTime: "10:00", returnTime: "18:00", paidConfirmedAt: now - 1000,
        idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit", idVerifiedAt: now - 1000,
        verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
        lineItems: [{ listingId: "camera", title: "Camera", qty: 1, start: pickup, end: pickup + 86_400_000 }],
      } : {}) });
      const cardQuestion = await chat.send.handler(ctx, { token: cardToken, bookingId: cardBooking._id, text: 'Can you help with my rental?', requestId: `card-fence-request-${index}-00001` });
      const cardContext = await chat._gafferContext.handler(ctx, { accountId: cardAccount._id, focusBookingId: cardBooking._id });
      assert.equal(await chat._postBot.handler(ctx, { accountId: cardAccount._id, bookingId: cardBooking._id, replyTo: cardQuestion.messageId, generation: cardContext.gafferGeneration, ...(withEvidence ? { replyEvidence: cardContext.replyEvidence } : {}), text: 'Here is your rental option.', meta }), true);
      const cardReply = (await chat.myThread.handler(ctx, { token: cardToken, bookingId: cardBooking._id })).at(-1);
      if (index === 4) {
        assert.equal(cardReply.meta, null, "current evidence alone does not qualify a delivery request");
        assert.match(cardReply.text, /request.*unavailable/i);
      } else if (withEvidence) assert.deepEqual(cardReply.meta, meta, `${stage} qualified cards with current evidence remain available`);
      else { assert.equal(cardReply.meta, null, `${stage} cards without evidence are withheld`); assert.match(cardReply.text, /couldn’t safely check/i); }
    }
    await db.patch(raceBooking._id, { lineItems: [{ listingId: "camera", title: "Camera", qty: 1, start: now, end: now + 86400000, lineTotal: 50, returnTime: "18:00" }] });
    const dateQuestion = await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "Can I extend the camera?", requestId: "verification-date-race-000001" });
    const dateContext = await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id });
    await db.patch(raceBooking._id, { lineItems: [{ ...raceBooking.lineItems[0], end: now + 172800000, returnTime: "20:00" }] });
    const staleExtension = { accountId: raceAccount._id, bookingId: raceBooking._id, replyTo: dateQuestion.messageId, generation: dateContext.gafferGeneration, replyEvidence: dateContext.replyEvidence, text: "The original return is tomorrow at 18:00.", meta: { extensionOffer: { quoteStatus: "available" } } };
    assert.equal(await chat._postBot.handler(ctx, staleExtension), false, "a changed item return date fences an obsolete extension card");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === dateQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the extension question is retried against current dates");
    const requestContext = await chat._gafferContext.handler(ctx, { accountId: raceAccount._id, focusBookingId: raceBooking._id });
    await db.patch(raceBooking._id,{lineItems:[{...raceBooking.lineItems[0],qty:2}]});assert.equal(await chat._postBot.handler(ctx,{...staleExtension,replyEvidence:requestContext.replyEvidence,text:'Your rental contains one camera.'}),false,'an item quantity changed while Gaffer was replying must fence the old answer');await db.patch(raceBooking._id,{lineItems:[{...raceBooking.lineItems[0],qty:1}]});
    const pendingExtension=put("booking_change_requests", { bookingId: raceBooking._id, accountId: raceAccount._id, type: "extend", status: "pending", extraDays: 1, at: now + 1000 });
    for (let index = 0; index < 25; index++) put("booking_change_requests", { bookingId: raceBooking._id, accountId: raceAccount._id, type: "extend", status: "declined" });
    assert.equal(await chat._postBot.handler(ctx, { ...staleExtension, replyEvidence: requestContext.replyEvidence }), false, "a newly pending extension prevents an obsolete offer");
    await db.patch(pendingExtension._id,{adminLateTerms:{lateDays:2,targetEnd:now+3*86400000},extraDays:2,expiresAt:Date.now()+60000});
    const lateOfferContext=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});
    assert.equal(lateOfferContext.booking.pendingExtension.extraDays,null,"late-fee days must not be described as extension days");
    assert.equal(lateOfferContext.booking.pendingExtension.lateOffer.lateDays,2);
    assert.equal(lateOfferContext.booking.pendingExtension.lateOffer.awaitingRenterAcceptance,true);
    const conflictingExtension=put("booking_change_requests", { bookingId:raceBooking._id, accountId:raceAccount._id, type:"extend", status:"awaiting_payment" });
    const ambiguousContext=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});
    assert.equal(ambiguousContext.booking.pendingExtension.ambiguous,true,"conflicting requests are not presented as a single offer");
    assert.notEqual(ambiguousContext.replyEvidence,lateOfferContext.replyEvidence,"conflicts fence the earlier response");
    await db.delete(conflictingExtension._id);
    const realNow=Date.now;try{Date.now=()=>pendingExtension.expiresAt+1;const elapsedContext=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});assert.equal(elapsedContext.booking.pendingExtension.lateOffer.awaitingRenterAcceptance,false);assert.notEqual(elapsedContext.replyEvidence,lateOfferContext.replyEvidence,"time-only expiry invalidates an in-flight Gaffer reply");}finally{Date.now=realNow;}
    await db.patch(pendingExtension._id,{adminLateAcceptedAt:Date.now()});
    const acceptedLateContext=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});
    assert.equal(acceptedLateContext.booking.pendingExtension.lateOffer.awaitingRenterAcceptance,false);
    assert.notEqual(acceptedLateContext.replyEvidence,lateOfferContext.replyEvidence,"accepting the offer invalidates an in-flight Gaffer reply");
    await db.patch(pendingExtension._id,{adminLateAcceptedAt:undefined,expiresAt:Date.now()-1});
    const expiredLateContext=await chat._gafferContext.handler(ctx,{accountId:raceAccount._id,focusBookingId:raceBooking._id});
    assert.equal(expiredLateContext.booking.pendingExtension.lateOffer.awaitingRenterAcceptance,false);
    assert.notEqual(expiredLateContext.replyEvidence,lateOfferContext.replyEvidence,"offer expiry invalidates an in-flight Gaffer reply");
    const hoursAccount = put("accounts", { email: "hours-race@test.invalid" });
    put("sessions", { token: "hours-race", accountId: hoursAccount._id, expiresAt: now + 60000 });
    const siteSettings = put("settings", { openingHours: "09:00–18:00", businessAddress: "Private pickup address" });
    const hoursQuestion = await chat.send.handler(ctx, { token: "hours-race", text: "When are you open?", requestId: "hours-race-question-000001" });
    const hoursContext = await chat._gafferContext.handler(ctx, { accountId: hoursAccount._id });
    assert.equal(hoursContext.hours, "09:00–18:00");
    assert.equal(hoursContext.location, null, "general account chat never receives the private pickup address");
    await db.patch(siteSettings._id, { openingHours: "10:00–19:00" });
    const changedHoursContext = await chat._gafferContext.handler(ctx, { accountId: hoursAccount._id });
    assert.notEqual(changedHoursContext.replyEvidence, hoursContext.replyEvidence, "changed opening hours invalidate a pending answer");
    const hoursReply = { accountId: hoursAccount._id, replyTo: hoursQuestion.messageId, generation: hoursContext.gafferGeneration, text: "We are open until 18:00." };
    assert.equal(await chat._postBot.handler(ctx, { ...hoursReply, replyEvidence: hoursContext.replyEvidence }), false, "an answer using old opening hours cannot post");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === hoursQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the hours question is retried with current settings");
    assert.equal(await chat._postBot.handler(ctx, { ...hoursReply, replyEvidence: changedHoursContext.replyEvidence, evidenceAttempt: 1, text: "We are open until 19:00." }), true, "fresh site facts can answer");
    const locationBooking = put("bookings", { accountId: hoursAccount._id, status: "confirmed", fulfilment: "pickup", paidConfirmedAt: now - 500, idVerifyStatus: "verified", verificationProvider: "didit", idVerificationSource: "didit", idVerifiedAt: now - 1000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" }, lineItems: [{ title: "Camera", qty: 1, start: widgetStart, end: widgetStart + 86400000, pickupTime: "12:00" }] });
    const locationQuestion = await chat.send.handler(ctx, { token: "hours-race", bookingId: locationBooking._id, text: "Where do I collect?", requestId: "location-race-question-0001" });
    const locationContext = await chat._gafferContext.handler(ctx, { accountId: hoursAccount._id, focusBookingId: locationBooking._id });
    assert.equal(locationContext.location, TRAFALGAR_PICKUP_ADDRESS, "A paid, verified, confirmed pickup can receive the Waterstones meeting point");
    await db.patch(siteSettings._id, { businessAddress: "Updated business address" });
    const updatedSettingsContext = await chat._gafferContext.handler(ctx, { accountId: hoursAccount._id, focusBookingId: locationBooking._id });
    assert.equal(updatedSettingsContext.location, TRAFALGAR_PICKUP_ADDRESS, "Changing the business address does not redirect rentals");
    assert.equal(updatedSettingsContext.replyEvidence, locationContext.replyEvidence, "Unrelated business-address changes leave current pickup evidence intact");
    await db.patch(locationBooking._id, { paidConfirmedAt: undefined });
    const gatedLocationContext = await chat._gafferContext.handler(ctx, { accountId: hoursAccount._id, focusBookingId: locationBooking._id });
    assert.equal(gatedLocationContext.location, null, "Removing payment proof hides the exact meeting point");
    assert.notEqual(gatedLocationContext.replyEvidence, locationContext.replyEvidence, "A handover eligibility change invalidates a pending answer");
    const locationReply = { accountId: hoursAccount._id, bookingId: locationBooking._id, replyTo: locationQuestion.messageId, generation: locationContext.gafferGeneration, text: `Collect at ${TRAFALGAR_PICKUP_ADDRESS}.` };
    assert.equal(await chat._postBot.handler(ctx, { ...locationReply, replyEvidence: locationContext.replyEvidence }), false, "An answer with former pickup eligibility cannot post");
    assert.equal(await chat._postBot.handler(ctx, { ...locationReply, replyEvidence: gatedLocationContext.replyEvidence, evidenceAttempt: 1 }), true, "The fresh answer passes through the stricter redaction gate");
    const postedLocationReply = tables.get("messages").find(row => row.bookingId === locationBooking._id && row.sender === "bot");
    assert(postedLocationReply, "The scoped Gaffer answer was recorded");
    assert(!postedLocationReply.text.includes(TRAFALGAR_PICKUP_ADDRESS), "Persisted answers cannot disclose the Waterstones address after losing eligibility");
    const kitAccount = put("accounts", { email: "kit-race@test.invalid" });
    put("sessions", { token: "kit-race", accountId: kitAccount._id, expiresAt: now + 60000 });
    const kitListing = put("listings", { title: "Camera kit", slug: "camera-kit", verifiedComponentContents: ["Battery"], r2Images: ["https://example.test/old.jpg"] });
    const kitBooking = put("bookings", { accountId: kitAccount._id, status: "confirmed", lineItems: [{ listingId: kitListing._id, title: "Camera kit", qty: 1, start: now, end: now + 86400000 }] });
    const kitQuestion = await chat.send.handler(ctx, { token: "kit-race", bookingId: kitBooking._id, text: "What is in my kit?", requestId: "kit-race-question-00000001" });
    const kitContext = await chat._gafferContext.handler(ctx, { accountId: kitAccount._id, focusBookingId: kitBooking._id });
    assert.match(kitContext.booking.rentalContents[0], /Battery/);
    await db.patch(kitListing._id, { verifiedComponentContents: ["Charger"], r2Images: ["https://example.test/new.jpg"] });
    const changedKitContext = await chat._gafferContext.handler(ctx, { accountId: kitAccount._id, focusBookingId: kitBooking._id });
    assert.match(changedKitContext.booking.rentalContents[0], /Charger/);
    assert.notEqual(changedKitContext.replyEvidence, kitContext.replyEvidence, "changes to listing contents or images invalidate generated replies");
    const kitReply = { accountId: kitAccount._id, bookingId: kitBooking._id, replyTo: kitQuestion.messageId, generation: kitContext.gafferGeneration, text: "Your kit includes a battery." };
    assert.equal(await chat._postBot.handler(ctx, { ...kitReply, replyEvidence: kitContext.replyEvidence }), false, "an answer based on old kit facts cannot be posted");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === kitQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the kit question is retried with current listing facts");
    assert.equal(await chat._postBot.handler(ctx, { ...kitReply, replyEvidence: changedKitContext.replyEvidence, evidenceAttempt: 1, text: "The recorded kit includes a charger." }), true, "fresh kit facts can answer the question");
    const summaryAccount = put("accounts", { email: "summary-race@test.invalid" });
    put("sessions", { token: "summary-race", accountId: summaryAccount._id, expiresAt: now + 60000 });
    const summaryBooking = put("bookings", { accountId: summaryAccount._id, status: "confirmed", fulfilment: "pickup", lineItems: [{ title: "Camera", qty: 1, start: now, end: now + 86400000 }] });
    const summaryQuestion = await chat.send.handler(ctx, { token: "summary-race", text: "Which rental do I have?", requestId: "summary-race-question-000001" });
    const summaryContext = await chat._gafferContext.handler(ctx, { accountId: summaryAccount._id });
    assert.equal(summaryContext.accountRentals[0].deliveryLegs, null, "pickup never invents a delivery leg");
    await db.patch(summaryBooking._id, { fulfilment: "delivery", deliveryLegs: "one_way" });
    assert.equal((await chat._gafferContext.handler(ctx, { accountId: summaryAccount._id })).accountRentals[0].deliveryLegs, "one_way", "recorded delivery legs are preserved");
    await db.patch(summaryBooking._id, { deliveryLegs: undefined });
    assert.equal((await chat._gafferContext.handler(ctx, { accountId: summaryAccount._id })).accountRentals[0].deliveryLegs, null, "missing delivery legs are not guessed");
    await db.patch(summaryBooking._id, { status: "returned" });
    const changedSummaryContext = await chat._gafferContext.handler(ctx, { accountId: summaryAccount._id });
    assert.notEqual(changedSummaryContext.replyEvidence, summaryContext.replyEvidence, "account-only rental summary changes invalidate generated replies");
    const summaryReply = { accountId: summaryAccount._id, replyTo: summaryQuestion.messageId, generation: summaryContext.gafferGeneration, text: "Your camera rental is confirmed." };
    assert.equal(await chat._postBot.handler(ctx, { ...summaryReply, replyEvidence: summaryContext.replyEvidence }), false, "a stale account-only rental summary cannot be posted");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === summaryQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the account question is retried with current rentals");
    assert.equal(await chat._postBot.handler(ctx, { ...summaryReply, replyEvidence: changedSummaryContext.replyEvidence, evidenceAttempt: 1, text: "Your camera rental is recorded as returned." }), true, "fresh account-rental evidence can answer");
    const additionAccount = put("accounts", { email: "addition-race@test.invalid" });
    put("sessions", { token: "addition-race", accountId: additionAccount._id, expiresAt: now + 60000 });
    const additionBooking = put("bookings", { accountId: additionAccount._id, status: "confirmed", lineItems: [] });
    const pendingAddition = put("rental_additions", { bookingId: additionBooking._id, title: "Lens", qty: 1, status: "awaiting_payment", lineTotal: 20, securityCharge: 0, holdTotal: 0 });
    await db.patch(additionBooking._id, { activeAdditionId: pendingAddition._id });
    const additionQuestion = await chat.send.handler(ctx, { token: "addition-race", bookingId: additionBooking._id, text: "Is my extra lens paid?", requestId: "addition-race-question-000001" });
    const additionContext = await chat._gafferContext.handler(ctx, { accountId: additionAccount._id, focusBookingId: additionBooking._id });
    assert.equal(additionContext.booking.pendingItemAddition.status, "awaiting_payment");
    await db.patch(pendingAddition._id, { status: "paid" });
    const changedAdditionContext = await chat._gafferContext.handler(ctx, { accountId: additionAccount._id, focusBookingId: additionBooking._id });
    assert.notEqual(changedAdditionContext.replyEvidence, additionContext.replyEvidence, "a changed addition status changes the reply evidence even when the booking lock is unchanged");
    const additionReply = { accountId: additionAccount._id, bookingId: additionBooking._id, replyTo: additionQuestion.messageId, generation: additionContext.gafferGeneration, text: "The extra lens is awaiting payment." };
    assert.equal(await chat._postBot.handler(ctx, { ...additionReply, replyEvidence: additionContext.replyEvidence }), false, "a stale addition status cannot be sent");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === additionQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the addition question is retried with fresh evidence");
    assert.equal(await chat._postBot.handler(ctx, { ...additionReply, replyEvidence: changedAdditionContext.replyEvidence, evidenceAttempt: 1, text: "The addition payment is recorded." }), true, "fresh addition evidence can answer the question");
    const unrelatedAddition = put("rental_additions", { bookingId: raceBooking._id, title: "Private other renter item", qty: 1, status: "pending", lineTotal: 10, securityCharge: 0, holdTotal: 0 });
    await db.patch(additionBooking._id, { activeAdditionId: unrelatedAddition._id });
    const unrelatedAdditionContext = await chat._gafferContext.handler(ctx, { accountId: additionAccount._id, focusBookingId: additionBooking._id });
    assert.equal(unrelatedAdditionContext.booking.pendingItemAddition, null, "an invalid cross-booking addition pointer never exposes another renter's item");
    const refundAccount = put("accounts", { email: "refund-race@test.invalid" });
    put("sessions", { token: "refund-race", accountId: refundAccount._id, expiresAt: now + 60000 });
    const refundBooking = put("bookings", { accountId: refundAccount._id, status: "returned", lineItems: [], securityPolicyVersion: "2026-10-refundable-assessment-v2", depositAmount: 50, depositRefundAmount: 50, depositKept: 0, depositRefunded: true, depositReturnReceipts: [{ amountPence: 5000, paymentIntentId: "pi_fixture", stripeRefundId: "re_fixture", status: "pending" }] });
    const refundQuestion = await chat.send.handler(ctx, { token: "refund-race", bookingId: refundBooking._id, text: "Has my deposit been refunded?", requestId: "deposit-refund-race-0000001" });
    const pendingRefundContext = await chat._gafferContext.handler(ctx, { accountId: refundAccount._id, focusBookingId: refundBooking._id });
    assert.equal(pendingRefundContext.booking.payment.securityRefundAmountRecorded, 50);
    assert.equal(pendingRefundContext.booking.payment.securityRefundConfirmed, false, "a pending receipt must not become a confirmed refund in Gaffer's facts");
    assert.equal("securityRefunded" in pendingRefundContext.booking.payment, false, "an ambiguous refunded field must not reach Gaffer");
    await db.patch(refundBooking._id, { depositReturnReceipts: [{ amountPence: 5000, paymentIntentId: "pi_fixture", stripeRefundId: "re_fixture", status: "succeeded" }] });
    const confirmedRefundContext = await chat._gafferContext.handler(ctx, { accountId: refundAccount._id, focusBookingId: refundBooking._id });
    assert.equal(confirmedRefundContext.booking.payment.securityRefundConfirmed, true);
    assert.notEqual(confirmedRefundContext.replyEvidence, pendingRefundContext.replyEvidence, "the evidence fence covers a changed refund outcome");
    assert.equal(await chat._postBot.handler(ctx, { accountId: refundAccount._id, bookingId: refundBooking._id, replyTo: refundQuestion.messageId, generation: pendingRefundContext.gafferGeneration, replyEvidence: pendingRefundContext.replyEvidence, text: "Your refund has not yet been confirmed." }), false, "a reply based on a stale refund outcome cannot post");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === refundQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the refund question is retried with current evidence");
    const creditAccount = put("accounts", { email: "credit-race@test.invalid" });
    put("sessions", { token: "credit-race", accountId: creditAccount._id, expiresAt: now + 60000 });
    const credit = put("credits", { accountId: creditAccount._id, kind: "refund", amount: 20, remaining: 20, status: "active", createdAt: now - 1000, expiresAt: now + 86400000 });
    const creditQuestion = await chat.send.handler(ctx, { token: "credit-race", text: "How much account credit do I have?", requestId: "gaffer-credit-race-00000001" });
    const creditContext = await chat._gafferContext.handler(ctx, { accountId: creditAccount._id });
    assert.equal(creditContext.accountCredit.available, 20);
    await db.patch(credit._id, { remaining: 5 });
    const changedCreditContext = await chat._gafferContext.handler(ctx, { accountId: creditAccount._id });
    assert.equal(changedCreditContext.accountCredit.available, 5);
    assert.equal(await chat._postBot.handler(ctx, { accountId: creditAccount._id, replyTo: creditQuestion.messageId, generation: creditContext.gafferGeneration, replyEvidence: creditContext.replyEvidence, text: "You have £20 available." }), false, "account-only chat cannot post an outdated credit balance");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === creditQuestion.messageId && entry[2]?.evidenceAttempt === 1), "a changed account balance retries the original question");
    assert.equal(await chat._postBot.handler(ctx, { accountId: creditAccount._id, replyTo: creditQuestion.messageId, generation: changedCreditContext.gafferGeneration, replyEvidence: changedCreditContext.replyEvidence, evidenceAttempt: 1, text: "You have £5 available." }), true, "fresh account evidence can answer the original question");
    const membershipQuestion = await chat.send.handler(ctx, { token: "credit-race", text: "Are my membership rental benefits active?", requestId: "gaffer-member-race-0000001" });
    const memberContext = await chat._gafferContext.handler(ctx, { accountId: creditAccount._id });
    await db.patch(creditAccount._id, { membershipActive: true, membershipTier: "pro", membershipStatus: "trialing", stripeSubscriptionId: "sub_fixture", membershipTrialEnd: now + 86400000 });
    const trialContext = await chat._gafferContext.handler(ctx, { accountId: creditAccount._id });
    assert.equal(trialContext.membership.active, true, "an active trial is accurately reported as an active plan");
    assert.equal(trialContext.membership.rentalBenefitsActive, false, "an active trial alone does not grant rental benefits");
    await db.patch(creditAccount._id, { adminMembershipTier: "pro", firstCleanRentalCompletedAt: now - 1000 });
    const changedMemberContext = await chat._gafferContext.handler(ctx, { accountId: creditAccount._id });
    assert.equal(changedMemberContext.membership.rentalBenefitsActive, true);
    assert.equal(await chat._postBot.handler(ctx, { accountId: creditAccount._id, replyTo: membershipQuestion.messageId, generation: memberContext.gafferGeneration, replyEvidence: memberContext.replyEvidence, text: "Your membership benefits are not active." }), false, "a changed membership fences stale replies");
    const previousNow = now;
    now = Date.UTC(2030, 0, 8, 11, 59);
    const cancellationAccount = put("accounts", { email: "cutoff-race@test.invalid" });
    put("sessions", { token: "cutoff-race", accountId: cancellationAccount._id, expiresAt: now + 3600000 });
    const cancellationBooking = put("bookings", { accountId: cancellationAccount._id, status: "confirmed", pickupTime: "12:00", agreementDocs: [{ kind: "cancellation", version: "2026-11-v34" }], lineItems: [{ title: "Camera", qty: 1, start: Date.UTC(2030, 0, 10), end: Date.UTC(2030, 0, 11) }] });
    const cancellationQuestion = await chat.send.handler(ctx, { token: "cutoff-race", bookingId: cancellationBooking._id, text: "Can I cancel my booking?", requestId: "gaffer-cancel-race-0000001" });
    const beforeCutoff = await chat._gafferContext.handler(ctx, { accountId: cancellationAccount._id, focusBookingId: cancellationBooking._id });
    assert.equal(beforeCutoff.booking.cancellation.policy, "store_credit");
    now += 1000;
    const sameWindow = await chat._gafferContext.handler(ctx, { accountId: cancellationAccount._id, focusBookingId: cancellationBooking._id });
    assert.equal(sameWindow.replyEvidence, beforeCutoff.replyEvidence, "ordinary clock movement within a cancellation window does not trigger retries");
    now += 119000;
    const afterCutoff = await chat._gafferContext.handler(ctx, { accountId: cancellationAccount._id, focusBookingId: cancellationBooking._id });
    assert.equal(afterCutoff.booking.cancellation.policy, "no_refund");
    assert.notEqual(beforeCutoff.replyEvidence, afterCutoff.replyEvidence, "crossing the signed policy cutoff changes reply evidence without a database write");
    assert.equal(await chat._postBot.handler(ctx, { accountId: cancellationAccount._id, bookingId: cancellationBooking._id, replyTo: cancellationQuestion.messageId, generation: beforeCutoff.gafferGeneration, replyEvidence: beforeCutoff.replyEvidence, text: "You can choose account credit." }), false, "a stale pre-cutoff cancellation answer is not posted after the cutoff");
    assert(scheduled.some(entry => entry[1] === "gaffer.gafferReply" && entry[2]?.messageId === cancellationQuestion.messageId && entry[2]?.evidenceAttempt === 1), "the cancellation question is retried under the current signed policy");
    const refundReceipt = put("rental_refunds", { bookingId: cancellationBooking._id, amountPence: 2500, status: "pending" });
    const receiptQuestion = await chat.send.handler(ctx, { token: "cutoff-race", bookingId: cancellationBooking._id, text: "Has my refund been processed?", requestId: "gaffer-receipt-race-000001" });
    const pendingReceiptContext = await chat._gafferContext.handler(ctx, { accountId: cancellationAccount._id, focusBookingId: cancellationBooking._id });
    assert.equal(pendingReceiptContext.booking.cancellation.rentalRefunds[0].status, "pending");
    await db.patch(refundReceipt._id, { status: "succeeded" });
    const settledReceiptContext = await chat._gafferContext.handler(ctx, { accountId: cancellationAccount._id, focusBookingId: cancellationBooking._id });
    assert.equal(settledReceiptContext.booking.cancellation.rentalRefunds[0].status, "succeeded");
    assert.notEqual(settledReceiptContext.replyEvidence, pendingReceiptContext.replyEvidence, "refund receipt changes are part of the evidence fence");
    assert.equal(await chat._postBot.handler(ctx, { accountId: cancellationAccount._id, bookingId: cancellationBooking._id, replyTo: receiptQuestion.messageId, generation: pendingReceiptContext.gafferGeneration, replyEvidence: pendingReceiptContext.replyEvidence, text: "Your refund is still pending." }), false, "a stale refund answer cannot post after the receipt changes");
    now = previousNow;
    const raceQuestion4 = await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "Please check again", requestId: "verification-race-request-00004" });
    assert.equal(await chat._postBot.handler(ctx, { ...raceArgs, replyTo: raceQuestion4.messageId }), false);
    const supersededWatchdog = scheduled.find(entry => entry[0] === 120000 && entry[1] === "chat._postBot" && entry[2]?.replyTo === raceQuestion4.messageId);
    await chat.send.handler(ctx, { token: "verification-race", bookingId: raceBooking._id, text: "Please connect me to a person", requestId: "verification-race-request-00005" });
    assert.equal(await chat._postBot.handler(ctx, supersededWatchdog[2]), false, "a newer message and human handoff suppress the watchdog");
    await db.patch(widgetBooking._id, { idVerifiedAt: Date.now() + 86400000 });
    const futureApproval = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.equal(futureApproval.booking.verification.approvalProven, false, "a future approval cannot be treated as proven");
    const verificationAnswers = [];
    await gafferReply.handler({
      runQuery: async () => ({ ...futureApproval, escalated: false, latestRenterId: "verify-question", messages: [{ sender: "renter", text: "My Didit upload is stuck" }] }),
      runMutation: async (_reference, args) => { verificationAnswers.push(args.text); },
    }, { accountId: widgetAccount._id, bookingId: widgetBooking._id, messageId: "verify-question" });
    assert.match(verificationAnswers[0], /can't confirm the approval evidence/i);
    assert.doesNotMatch(verificationAnswers[0], /recorded as approved|don't need to repeat/i);
    await db.patch(widgetBooking._id, { idVerifiedAt: now - 1000 });
    await db.patch(widgetBooking._id, { status: "pending_verification", checkoutPaidAt: now, checkoutLocalStockStatus: "capacity_conflict" });
    const stockReviewContext = await chat._gafferContext.handler(ctx, { accountId: widgetAccount._id, focusBookingId: widgetBooking._id });
    assert.equal(stockReviewContext.booking.stockReviewPending, true, "rental Gaffer receives the paid stock-review state from the actual booking");
    await db.patch(widgetBooking._id, { status: "active", checkoutPaidAt: undefined, checkoutLocalStockStatus: undefined });
    assert(!historyContext.messages.find(message => message._id === legacyEmail._id).text.includes("z".repeat(43)), "already mirrored email is redacted before account Gaffer receives it");
    assert(historyContext.messages.find(message => message._id === nativeMessage._id).text.includes("z".repeat(43)), "email redaction does not rewrite native Gaffer context messages");
    const disclosure = load("convex/lib/emailHistoryDisclosure.ts");
    widgetThread.lastMessage = legacyEmail.text.slice(0, 160);
    await db.patch(nativeMessage._id, { at: now });
    assert(!(await disclosure.emailSafeThreadPreview(ctx, widgetThread)).includes("z".repeat(43)), "historic email preview is redacted");
    widgetThread.lastMessage = nativeMessage.text.slice(0, 160);
    await db.patch(nativeMessage._id, { at: now + 2 });
    assert((await disclosure.emailSafeThreadPreview(ctx, widgetThread)).includes("z".repeat(43)), "non-email thread previews remain unchanged");
    assert.equal((await chat.myThread.handler(ctx, { token: "widget-rental" })).length, 0, "rental messages do not leak into the account-support thread");
    await assert.rejects(() => chat.myThread.handler(ctx, { token: "other", bookingId: widgetBooking._id }), /not available to your account/);
    await assert.rejects(() => chat.send.handler(ctx, { ...widgetRequest, token: "other", requestId: "widget-rental-other-00000001" }), /not available to your account/);

    console.log("PASS authenticated widget support and rental threads, ownership, retry fencing and human handoff.");
  } finally {
    Date.now = originalNow;
    delete process.env.ADMIN_TOKEN;
    delete process.env.GAFFER_COMPLETION_PROOF_SECRET;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

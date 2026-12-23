const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { db, load, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

let modelResult = { reply: "I can help with that.", handoff: false, offerCredit: false, resolved: false, suggestedAction: "none" };
let modelUnavailable = false;
let lastModelSystem = "";
setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
setMock("ai", { generateObject: async (args) => {
  lastModelSystem = String(args.system ?? "");
  if (modelUnavailable) throw new Error("Synthetic Gaffer model outage");
  return { object: modelResult };
} });

const { gafferReply } = load("convex/gaffer.ts");
const chat = load("convex/chat.ts");
const rentalChat = load("convex/rentalChat.ts");
const rentalRequests = load("convex/rentalRequests.ts");
const rentalExtensions = load("convex/rentalExtensions.ts");
const { availableRenterRequestActions, renterRequestActionAvailable } = load("shared/renterChatAction.ts");
const { oneWayCollectionRequestEligible } = load("shared/collectionQuoteEligibility.ts");
const { renterSafeMessage } = load("convex/lib/renterMessageDisclosure.ts");
const conversationSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
const verificationCardSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/RentalVerificationMessageCard.tsx"), "utf8");
const renterToolsSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/RenterRentalTools.tsx"), "utf8");
const catalogueSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/GafferCatalogueCards.tsx"), "utf8");
const extensionOffer = {
  quoteStatus: "available",
  extraDays: 2,
  total: 48,
  availableIndexes: [0],
  unavailableIndexes: [],
  approvalRequired: true,
  datesChanged: false,
  items: [{ lineIndex: 0, title: "Sony FX3 camera", qty: 1, proposedEnd: Date.UTC(2030, 0, 4), available: true }],
};

process.env.OPENROUTER_API_KEY = "test-key";

let facts;
let calls;
const ctx = {
  runQuery: async (ref, args) => {
    if (ref !== "rentalExtensions.gafferPreview") return facts;
    calls.push({ ref, args });
    return extensionOffer;
  },
  runAction: async () => ({ status: "updated" }),
  runMutation: async (ref, args) => {
    calls.push({ ref, args });
    return true;
  },
  scheduler: { runAfter: async () => null },
};

const bookingFor = (stage = "confirmed", fulfilment = "pickup") => ({
  _id: "booking",
  stage,
  status: stage,
  fulfilment,
  // Match the real chat context projection for a cleared rental: dates are
  // ISO calendar strings and the handover gate is explicitly established.
  handoverReady: stage === "confirmed" || stage === "active",
  items: [{ index: 0, listingId: "sony-fx3", slug: "sony-fx3", title: "Sony FX3 camera", qty: 1, start: "2030-01-02", end: "2030-01-03", pickupTime: "09:00", returnTime: "18:00", dailyRate: 48 }],
  lineItemsComplete: true,
  verification: { status: "verified", source: "didit" },
});

async function answer(text, { stage = "confirmed", fulfilment = "pickup", bookingId = "booking", evidence = "fixture-evidence", suggestion = "none", modelReply = "I can help with that.", messages, deliveryLegs = "one_way", collectionEligible = false, changeLocked = false, providerFailure = false, returnStatementIssued = false, refundSettlement, hoursVerified = false, hours = "09:00–22:00", holidayHours = null } = {}) {
  const booking = { ...bookingFor(stage, fulfilment), returnCollectionEligible: collectionEligible, changeLocked, returnStatementIssued, ...(fulfilment === "delivery" ? { delivery: { legs: deliveryLegs } } : {}), ...(refundSettlement ? { cancellation: { refundSettlement } } : {}) };
  facts = {
    escalated: false,
    latestRenterId: "message",
    gafferGeneration: 0,
    replyEvidence: evidence,
    messages: messages ?? [{ _id: "message", sender: "renter", text }],
    booking: bookingId ? booking : null,
    accountCredit: {},
    checkoutUi: {},
    hours,
    hoursVerified,
    holidayHours,
    location: null,
  };
  modelResult = { reply: modelReply, handoff: false, offerCredit: false, resolved: false, suggestedAction: suggestion };
  modelUnavailable = providerFailure;
  calls = [];
  try {
    await gafferReply.handler(ctx, { accountId: "account", ...(bookingId ? { bookingId } : {}), messageId: "message" });
  } finally {
    modelUnavailable = false;
  }
  const posted = calls.find((call) => call.ref === "chat._postBot")?.args;
  assert(posted, `Gaffer posts a response for: ${text}`);
  return { posted, booking };
}

async function checkPublishedCard({ text, action, stage = "confirmed", locked = false, lockAtPublication = false, legacy = false, loseVerification = false, handoff = false, expectedAnswer, reminderKind, reminderChange }) {
  const account = put("accounts", { email: `${tables.get("accounts")?.length ?? 0}@example.invalid` });
  const now = Date.now();
  const start = Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000;
  const booking = put("bookings", {
    accountId: account._id, status: stage, fulfilment: "pickup", pickupTime: "10:00", returnTime: "18:00",
    paidConfirmedAt: now - 1000, stripePaymentIntentId: "pi_tile_fixture", idVerifiedAt: now - 1000,
    idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ lineInstanceId: "camera-handover-instance", listingId: "fixture-listing", title: "Camera", qty: 1, start, end: start + 86_400_000 }],
    ...(locked ? { activeDateStockTransferId: "fixture-date-transfer" } : {}),
  });
  if (action.kind === "replacement") {
    booking.pickedUpAt = now - 1000;
    put("rental_handover_receipts", { bookingId: booking._id, items: [{ lineInstanceId: "camera-handover-instance", quantity: 1 }] });
  }
  const scope = { accountId: account._id, bookingId: booking._id };
  const renterToken = `gaffer-tile-renter-${account._id}`;
  put("sessions", { token: renterToken, accountId: account._id, expiresAt: now + 60_000 });
  if (reminderKind) {
    const { rentalChatReminderPlan, rentalChatReminderKey } = load("shared/rentalChatReminders.ts");
    const event = rentalChatReminderPlan(booking).find(candidate => candidate.kind === reminderKind);
    put("messages", { ...scope, at: now - 200, sender: "system", text: "Scheduled pickup: 10:00 London time.", meta: {
      kind: "rental_chat_reminder", reminderKind, reminderHandover: "pickup", reminderDueAt: event.dueAt,
      reminderKey: await rentalChatReminderKey(event.key),
    } });
    if (reminderChange) await db.patch(booking._id, reminderChange);
  }
  const message = put("messages", { ...scope, at: now - 100, sender: "renter", text });
  const dispatch = [];
  const local = {
    db,
    scheduler: { runAfter: async (...entry) => { dispatch.push(entry); return "fixture-task"; } },
    runQuery: async (ref, args) => {
      assert.equal(ref, "chat._gafferContext");
      const context = await chat._gafferContext.handler(local, args);
      if (reminderChange) {
        const notice = context.messages.find(entry => entry.sender === "system");
        assert.equal(notice.historicalReminder, true);
        assert.equal(notice.reminderKind, undefined);
        assert.doesNotMatch(notice.text, /10:00/);
      }
      return context;
    },
    runMutation: async (ref, args) => {
      assert.equal(ref, "chat._postBot");
      if (lockAtPublication) {
        assert.deepEqual(args.meta?.renterAction, action, "Gaffer selected the action before the operation began");
        await db.patch(booking._id, { activeDateStockTransferId: "fixture-date-transfer" });
      }
      return await chat._postBot.handler(local, args);
    },
  };
  const renter = await rentalRequests.context.handler(local, { token: renterToken, bookingId: booking._id });
  if (text === "Can I move my rental to 2030-01-08?") {
    const stranger = put("accounts", { email: "unrelated-renter@example.invalid" });
    const strangerToken = "unrelated-renter-action-token";
    put("sessions", { token: strangerToken, accountId: stranger._id, expiresAt: now + 60_000 });
    for (const query of [rentalRequests.context, rentalExtensions.state]) {
      await assert.rejects(() => query.handler(local, { token: strangerToken, bookingId: booking._id }), /rental|unauthorized/i,
        "A signed-in unrelated renter cannot read storefront action capabilities");
    }
  }
  const ownerActions = await rentalChat.ownerRenterActions.handler(local, { ...scope, token: process.env.ADMIN_TOKEN });
  assert.equal(renterRequestActionAvailable(availableRenterRequestActions(renter), action), !locked);
  assert.equal(renterRequestActionAvailable(ownerActions, action), !locked);
  if (legacy) {
    const context = await chat._gafferContext.handler(local, { accountId: account._id, focusBookingId: booking._id });
    if (loseVerification) await db.patch(booking._id, { idVerifyStatus: "required" });
    const posted = await chat._postBot.handler(local, {
      ...scope, generation: context.gafferGeneration, replyTo: message._id, replyEvidence: context.replyEvidence,
      text: "You can review the request below.", meta: { renterAction: action },
    });
    if (loseVerification) {
      assert.equal(posted, false, "stale evidence still reschedules the reply before publication");
      assert(dispatch.some(([, ref]) => ref === "gaffer.gafferReply"));
      return;
    }
  } else {
    modelResult = { reply: "I can help with that.", handoff: false, offerCredit: false, resolved: false, suggestedAction: "dates" };
    await gafferReply.handler(local, { ...scope, messageId: message._id });
  }
  const replies = (tables.get("messages") ?? []).filter(row => row.bookingId === booking._id && row.sender === "bot");
  assert.equal(replies.length, 1, text);
  const blocked = locked || lockAtPublication;
  assert.deepEqual(replies[0].meta?.renterAction, blocked || reminderChange ? undefined : action,
    `${text}: published Gaffer card agrees with real renter and staff capabilities`);
  if (blocked && !handoff) assert.match(replies[0].text, /request.*unavailable/i);
  if (expectedAnswer) assert.match(replies[0].text, expectedAnswer, "the substantive answer survives card gating");
  if (handoff) {
    assert.match(replies[0].text, /nothing has been cancelled, charged, refunded or credited/i);
    assert((tables.get("chat_threads") ?? []).some(row => row.bookingId === booking._id && row.escalated), "withholding a card keeps the team handoff");
  }
  assert.equal((tables.get("rental_change_requests") ?? []).some(row => row.bookingId === booking._id), false);
}

async function checkPublishedExtension(quoteStatus, locked) {
  const account = put("accounts", { email: `${tables.get("accounts")?.length ?? 0}@example.invalid` });
  const now = Date.now();
  const start = Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000;
  const booking = put("bookings", {
    accountId: account._id, status: "confirmed", fulfilment: "pickup", pickupTime: "10:00", returnTime: "18:00",
    paidConfirmedAt: now - 1000, stripePaymentIntentId: "pi_tile_fixture", idVerifiedAt: now - 1000,
    idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ listingId: "fixture-listing", title: "Camera", qty: 1, start, end: start + 86_400_000 }],
  });
  const scope = { accountId: account._id, bookingId: booking._id };
  const message = put("messages", { ...scope, at: now - 100, sender: "renter", text: "Can I extend the camera?" });
  const local = { db, scheduler: { runAfter: async () => "fixture-task" } };
  const context = await chat._gafferContext.handler(local, { accountId: account._id, focusBookingId: booking._id });
  if (locked) put("rental_change_requests", { ...scope, kind: "handover", status: "pending", createdAt: now });
  const offer = { ...extensionOffer, quoteStatus };
  const posted = await chat._postBot.handler(local, {
    ...scope, generation: context.gafferGeneration, replyTo: message._id, replyEvidence: context.replyEvidence,
    text: "Open the extension request below.", meta: { extensionOffer: offer },
  });
  assert.equal(posted, true);
  const reply = (tables.get("messages") ?? []).find(row => row.bookingId === booking._id && row.sender === "bot");
  assert.deepEqual(reply?.meta?.extensionOffer, locked ? undefined : offer, "An unrelated open request appearing before publication blocks historical extension metadata at the source");
  if (locked) assert.match(reply?.text ?? "", /extension.*unavailable.*message the team/i);
}

(async () => {
  process.env.ADMIN_TOKEN = "gaffer-tile-parity-admin";
  for (const quoteStatus of ["available", "partial", "duration_required"]) {
    await checkPublishedExtension(quoteStatus, false);
    await checkPublishedExtension(quoteStatus, true);
  }
  for (const locked of [true, false]) {
    await checkPublishedCard({
    text: "Can I replace my camera?", stage: "active", action: { kind: "replacement" },
    expectedAnswer: /team will review your request/,
  });
  await checkPublishedCard({ text: "Can I change my rental dates?", action: { kind: "dates" }, locked });
    await checkPublishedCard({ text: "My shoot dates changed and I need to move my booking.", action: { kind: "dates" }, locked });
    await checkPublishedCard({ text: "Can I change my return time?", stage: "active", action: { kind: "handover", handoverKind: "return" }, locked });
    await checkPublishedCard({ text: "What's my rental status, and can I change my return time?", stage: "active", action: { kind: "handover", handoverKind: "return" }, locked, expectedAnswer: /records this rental as active/i });
    await checkPublishedCard({ text: "Please refund my rental charge.", action: { kind: "refund" }, locked, handoff: true });
    await checkPublishedCard({ text: "Can I request a delivery quote?", action: { kind: "delivery" }, locked, legacy: true });
  }
  await checkPublishedCard({ text: "Can I change my rental dates?", action: { kind: "dates" }, legacy: true, loseVerification: true });
  await checkPublishedCard({ text: "Can I get a one-way delivery quote?", action: { kind: "delivery", suggestedDeliveryLegs: "one_way" } });
  await checkPublishedCard({ text: "How much would delivery cost for my rental?", action: { kind: "delivery" }, expectedAnswer: /postcode/i });
  await checkPublishedCard({ text: "Show me my cancellation options.", action: { kind: "cancel" }, expectedAnswer: /nothing has been cancelled/i });
  await checkPublishedCard({ text: "Can I move my rental to 2030-01-08?", action: { kind: "dates", suggestedStartDate: "2030-01-08" } });
  await checkPublishedCard({ text: "Could you move my rental to 8 January 2030 please?", action: { kind: "dates", suggestedStartDate: "2030-01-08" } });
  await checkPublishedCard({ text: "Can I move my booking to 08/01/2030?", action: { kind: "dates", suggestedStartDate: "2030-01-08" } });
  await checkPublishedCard({ text: "Can I move my booking so it starts on 8 January 2030?", action: { kind: "dates", suggestedStartDate: "2030-01-08" } });
  await checkPublishedCard({ text: "Can I move it to 2pm?", action: { kind: "handover", handoverKind: "pickup", suggestedTime: "14:00" }, reminderKind: "pickup" });
  for (const reminderChange of [{ pickupTime: "11:00" }, { fulfilment: "delivery", deliveryLegs: "one_way" }]) {
    await checkPublishedCard({ text: "Can I move it to 2pm?", action: { kind: "handover", handoverKind: "pickup", suggestedTime: "14:00" }, reminderKind: "pickup", reminderChange, expectedAnswer: /reminder may be out of date.*which handover/i });
  }
  await checkPublishedCard({ text: "My shoot dates changed and I need to move my booking.", action: { kind: "dates" }, lockAtPublication: true });

  const actionCases = [
    ["Can I change my pickup time?", { kind: "handover", handoverKind: "pickup" }],
    ["Can I change my return time?", { kind: "handover", handoverKind: "return" }],
    ["Can I move my return to 7pm?", { kind: "handover", handoverKind: "return", suggestedTime: "19:00" }],
    ["Can I move my return to 7pm tomorrow?", { kind: "handover", handoverKind: "return" }],
    ["Can I change my rental dates?", { kind: "dates" }],
    ["Can I move my rental to 2030-01-08?", { kind: "dates", suggestedStartDate: "2030-01-08" }],
    ["Can I move my rental to 2030-02-31?", { kind: "dates" }],
    ["Can I move my rental to 2020-01-08?", { kind: "dates" }],
    ["Can I change my booked items?", { kind: "items" }],
    ["Can I request a delivery quote?", { kind: "delivery" }],
    ["Can I get a delivery quote?", { kind: "delivery" }],
    ["Can I get a one-way delivery quote?", { kind: "delivery", suggestedDeliveryLegs: "one_way" }],
    ["Can you arrange delivery and collection?", { kind: "delivery", suggestedDeliveryLegs: "round_trip" }],
    ["How much would one-way delivery cost for this booking?", { kind: "delivery", suggestedDeliveryLegs: "one_way" }],
    ["What would delivery and collection cost for my booking?", { kind: "delivery", suggestedDeliveryLegs: "round_trip" }],
    ["Can I request a refund?", { kind: "refund" }],
    ["Can I cancel my booking?", { kind: "cancel" }],
    ["What are my cancellation options?", { kind: "cancel" }],
    ["Can I see the cancellation options for this rental?", { kind: "cancel" }],
  ];

  for (const [text, expected] of actionCases) {
    const { posted, booking } = await answer(text);
    assert.deepEqual(posted.meta?.renterAction, expected, `${text} emits the matching rental action tile payload`);
    assert.equal(posted.replyEvidence, "fixture-evidence", `${text} remains bound to the booking evidence`);
    const renterMessage = renterSafeMessage({ sender: "bot", text: posted.text, meta: posted.meta }, booking, true);
    assert.deepEqual(renterMessage.meta?.renterAction, expected, `${text} survives the renter-safe chat projection`);
  }
  for (const [text, suggestedStartDate] of [
    ["I'd like my rental to start on 8 January 2030.", "2030-01-08"],
    ["Can we shift the start of this booking to 09/01/2030?", "2030-01-09"],
  ]) {
    const { posted } = await answer(text, { providerFailure: true });
    assert.deepEqual(posted.meta?.renterAction, { kind: "dates", suggestedStartDate });
    assert.equal(posted.replyEvidence, "fixture-evidence");
  }
  for (const options of [{ bookingId: null }, { evidence: null }, { stage: "active" }, { changeLocked: true }]) {
    const { posted } = await answer("Can we shift the start of this booking to 09/01/2030?", { ...options, providerFailure: true });
    assert.equal(posted.meta?.renterAction, undefined);
  }

  for (const [text, expected] of [
    ["Please refund my rental charge.", "refund"],
    ["I want a refund because the camera didn't arrive.", "refund"],
    ["Please cancel my booking because the shoot is off.", "cancel"],
  ]) {
    const { posted } = await answer(text);
    assert.deepEqual(posted.meta?.renterAction, { kind: expected }, text);
    assert.equal(posted.handoff, true, "The review tile does not replace escalation");
    assert.equal(posted.replyEvidence, "fixture-evidence");
    assert.match(posted.text, /nothing has been cancelled, charged, refunded or credited/i);
  }
  for (const [text, options] of [
    ["How much would delivery cost for my rental?", { stage: "returned" }],
    ["How much would delivery cost for my rental?", { evidence: null }],
    ["How much would delivery cost for my rental?", { bookingId: null }],
    ["How much would delivery cost for my rental?", { changeLocked: true }],
    ["How much would delivery cost for my rental?", { fulfilment: "delivery" }],
    ["What was my delivery cost?", {}],
  ]) {
    const { posted } = await answer(text, options);
    assert.equal(posted.meta?.renterAction, undefined, "A new quote cannot replace an existing charge, fulfilment or unrelated rental state");
  }
  for (const text of [
    "Don't refund my rental.",
    "What if I cancel my rental?",
    "Please refund my rental, the battery is smoking.",
  ]) {
    const { posted } = await answer(text);
    assert.equal(posted.meta?.renterAction, undefined, "Negated, hypothetical and emergency messages expose no financial action");
    if (text.includes("smoking")) assert.match(posted.text, /999/, "Safety handoff is never displaced");
  }
  const unscopedRefund = await answer("Please refund my rental charge.", { bookingId: null });
  const setupFollowUp = await answer("Can you set it up?", { messages: [{ sender: "renter", text: "Can you deliver my camera?" }, { sender: "bot", text: "We can deliver the equipment." }, { _id: "message", sender: "renter", text: "Can you set it up?" }] });
  assert.match(setupFollowUp.posted.text, /does not set it up/i, "A delivery follow-up receives the actual no-setup policy without the model");
  for (const question of ["Does delivery include setting up the lights?", "Can the courier put my camera together?", "Could you deliver and mount the camera?"]) {
    const result = await answer(question);
    assert.match(result.posted.text, /does not set it up/i, `The rental handler answers ${question} without promising setup`);
  }
  const mixedAccountEquipment = await answer("Can you install the camera on site and set up my account?");
  assert.match(mixedAccountEquipment.posted.text, /does not set it up/i, "An account request does not mask a separate on-site equipment service");
  for (const question of ["Can you install the camera and set up my account?", "Could the courier mount my lens and install the app?", "Can you set the tripod up and set up my account?"]) {
    const result = await answer(question);
    assert.match(result.posted.text, /does not set it up/i, `A physical installation with an account/app question remains covered: ${question}`);
  }
  const mixedSetup = await answer("Does delivery include setting up the lights, and is the FX3 available?");
  assert.match(mixedSetup.posted.text, /does not set it up.*check current gear and rental dates.*\[catalogue\]\(\/gear\)/i, "Both setup scope and a usable availability path are answered without asserting stock");
  assert.doesNotMatch(mixedSetup.posted.text, /FX3 is available|stock is confirmed/i);
  const mixedHours = await answer("Do you set up the lights and what time do you open?", { hoursVerified: true, holidayHours: "Holiday hours: collect by 22 Dec. Closed 23–27 Dec, back from 28 Dec. Closed 1 Jan." });
  assert.match(mixedHours.posted.text, /does not set it up.*Usual hours: 09:00–22:00.*closed 23–27 Dec.*confirm a specific date or time/i, "Setup and the verified hours plus holiday exception are both answered");
  assert.equal(mixedHours.posted.replyEvidence, "fixture-evidence", "Opening-hour answers use the current evidence fence");
  const unknownHours = await answer("Do you set up the lights and what time do you open?");
  assert.match(unknownHours.posted.text, /does not set it up.*can’t confirm the opening hours.*ask the team/i);
  assert.doesNotMatch(unknownHours.posted.text, /09:00|22:00/, "Fallback defaults are not misrepresented as verified hours");
  const normalHours = await answer("When are you open?", { hoursVerified: true, holidayHours: "Holiday hours: collect by 22 Dec. Closed 23–27 Dec, back from 28 Dec. Closed 1 Jan." });
  assert.match(normalHours.posted.text, /Usual hours: 09:00–22:00.*Closed 23–27 Dec.*confirm a specific date/i);
  assert.equal(normalHours.posted.replyEvidence, "fixture-evidence");
  const ordinaryUnsafe = await answer("When are you open?", { hoursVerified: true, hours: "09:00–22:00. We set up equipment for free." });
  assert.match(ordinaryUnsafe.posted.text, /can’t confirm the opening hours.*ask the team/i);
  assert.doesNotMatch(ordinaryUnsafe.posted.text, /for free|09:00/);
  await answer("Tell me about your services.", { hoursVerified: true, hours: "09:00–22:00. PRIVATE FAKE SERVICE PROMISE" });
  assert.doesNotMatch(lastModelSystem, /PRIVATE FAKE SERVICE PROMISE/, "Unvalidated settings do not reach the model even for unrelated questions");
  assert.match(lastModelSystem, /can’t confirm the opening hours/i);
  for (const unsafe of [{ hours: "09:00–22:00. We set up equipment for free." }, { hours: "09:00–22:00 https://example.invalid/private" }, { holidayHours: "Call 07700 900000 for private hours." }]) {
    const result = await answer("Do you set up the lights and what time do you open?", { hoursVerified: true, ...unsafe });
    assert.match(result.posted.text, /can’t confirm the opening hours.*ask the team/i);
    assert.doesNotMatch(result.posted.text, /07700|example\.invalid|for free|09:00/, "Unvalidated settings cannot become customer-visible facts");
  }
  const humanSetup = await answer("Can a human help and do you set up the lights?");
  assert.equal(humanSetup.posted.handoff, true, "A human request is not swallowed by setup guidance");
  for (const question of ["Can you set up my account?", "Can you install my software?", "How do I set up the camera myself?", "Can you set up the payment for the camera rental?", "Can you install the camera app on my phone?"]) {
    const result = await answer(question);
    assert.doesNotMatch(result.posted.text, /transports the equipment|does not set it up/i, `Self-help or account question remains distinct: ${question}`);
  }
  const accountSetup = await answer("Can you set it up?", { messages: [{ sender: "renter", text: "I need help with my account." }, { sender: "bot", text: "I can help with account setup." }, { _id: "message", sender: "renter", text: "Can you set it up?" }] });
  assert.doesNotMatch(accountSetup.posted.text, /transports the equipment|does not set it up/i, "Account setup is not mistaken for equipment setup");
  const handoffSetup = await answer("Can you set it up?", { messages: [{ sender: "renter", text: "Can you deliver my camera?" }, { sender: "owner", text: "I am handling the delivery." }, { _id: "message", sender: "renter", text: "Can you set it up?" }] });
  assert.doesNotMatch(handoffSetup.posted.text, /transports the equipment|does not set it up/i, "Equipment context cannot cross an owner response");
  for (const options of [{ bookingId: null }, { evidence: null }, { stage: "returned" }, { stage: "cancelled" }, { changeLocked: true }]) {
    const { posted } = await answer("Show me my cancellation options.", options);
    assert.equal(posted.meta?.renterAction, undefined, "Reviewing options requires an eligible exact rental");
    assert.notEqual(posted.handoff, true, "Reviewing options is not a request to execute cancellation");
  }
  assert.equal(unscopedRefund.posted.meta?.renterAction, undefined);
  assert.equal(unscopedRefund.posted.handoff, true);
  const closedRefund = await answer("Please refund my rental charge.", { stage: "cancelled" });
  assert.equal(closedRefund.posted.meta?.renterAction, undefined);
  assert.equal(closedRefund.posted.handoff, true);
  for (const text of ["Where's my refund?", "Is my refund still pending?", "Can I track my rental refund?", "How much has been refunded for this rental?", "When will my refund arrive?", "My refund has not arrived yet."]) {
    const options = { stage: "cancelled", providerFailure: true, refundSettlement: { confirmedPence: 1200, pendingPence: 500 } };
    const { posted } = await answer(text, { ...options, messages: [{ sender: "renter", text: "Has my rental been cancelled?" }, { sender: "bot", text: "Your rental is marked cancelled." }, { _id: "message", sender: "renter", text }] });
    assert.match(posted.text, /£12\.00.*confirmed.*£5\.00.*pending/i, text);
    assert.equal(posted.replyEvidence, "fixture-evidence");
    assert.equal(posted.handoff, undefined);
    assert.equal(posted.meta?.renterAction, undefined);
    if (/arriv/i.test(text)) {
      assert.match(posted.text, /can't see when your bank posts it|can’t see when your bank posts it/i);
      assert.doesNotMatch(posted.text, /will arrive|within \d+|arrived in your bank/i);
    }
    for (const unavailable of [{ bookingId: null }, { evidence: null }]) {
      const { posted } = await answer(text, { ...options, ...unavailable });
      assert.doesNotMatch(posted.text, /£12\.00|£5\.00/);
    }
  }
  const failedRefund = await answer("Where's my refund?", {
    stage: "cancelled", providerFailure: true, refundSettlement: { confirmedPence: 0, pendingPence: 0, failedAttemptRecorded: true },
  });
  assert.match(failedRefund.posted.text, /refund attempt failed/i);
  assert.equal(failedRefund.posted.handoff, undefined);
  assert.equal(failedRefund.posted.meta?.renterAction, undefined);

  const futureOneWay = {
    status: "active", fulfilment: "delivery", deliveryLegs: "one_way",
    returnTime: "18:00", lineItems: [{ end: Date.UTC(2030, 0, 3) }],
  };
  const beforeReturn = Date.UTC(2030, 0, 3, 17);
  assert.equal(oneWayCollectionRequestEligible(futureOneWay, true, beforeReturn), true);
  assert.equal(oneWayCollectionRequestEligible(futureOneWay, false, beforeReturn), false, "Feature flag fences the renter, admin and Gaffer routes");
  assert.equal(oneWayCollectionRequestEligible(futureOneWay, true, Date.UTC(2030, 0, 3, 18)), false, "The return deadline closes the collection request");
  assert.equal(oneWayCollectionRequestEligible({ ...futureOneWay, deliveryLegs: "round_trip" }, true, beforeReturn), false);
  assert.equal(oneWayCollectionRequestEligible({ ...futureOneWay, status: "returned" }, true, beforeReturn), false);

  for (const text of [
    "Can you collect the kit at the end of my rental?",
    "I'd like to add courier collection to my one-way booking.",
    "Please add courier collection.",
    "How much would return collection cost?",
    "What would courier collection cost for my rental?",
  ]) {
    const { posted, booking } = await answer(text, { stage: "active", fulfilment: "delivery", collectionEligible: true, providerFailure: true });
    assert.deepEqual(posted.meta?.renterAction, { kind: "delivery" }, text);
    assert.match(posted.text, /return collection quote.*postcode/i);
    assert.equal(posted.replyEvidence, "fixture-evidence");
    const renterMessage = renterSafeMessage({ sender: "bot", text: posted.text, meta: posted.meta }, booking, true);
    assert.deepEqual(renterMessage.meta?.renterAction, { kind: "delivery" });
  }
  for (const options of [
    { fulfilment: "delivery" },                     // Disabled, expired or round-trip.
    { fulfilment: "delivery", collectionEligible: true, bookingId: null },
    { fulfilment: "delivery", collectionEligible: true, evidence: null },
    { fulfilment: "delivery", collectionEligible: true, changeLocked: true },
    { fulfilment: "delivery", collectionEligible: true, stage: "returned" },
  ]) {
    for (const text of ["Please add courier collection.", "How much would return collection cost?"]) {
      const { posted } = await answer(text, options);
      assert.equal(posted.meta?.renterAction, undefined, "Ineligible collection stays closed");
    }
  }
  for (const text of ["What did return collection cost?", "What if I book return collection?", "How much would it cost not to have return collection?"]) {
    const { posted } = await answer(text, { stage: "active", fulfilment: "delivery", collectionEligible: true });
    assert.equal(posted.meta?.renterAction, undefined);
  }
  for (const [options, expected] of [
    [{fulfilment:"delivery",providerFailure:true}, /one-way delivery.*return.*Trafalgar Square/i],
    [{fulfilment:"pickup",providerFailure:true}, /recorded as customer pickup/i],
    [{fulfilment:"delivery",stage:"cancelled",providerFailure:true}, /recorded as cancelled.*no upcoming delivery/i],
  ]) {
    const {posted}=await answer("What delivery did I select?",options);
    assert.match(posted.text,expected);
    assert.equal(posted.meta?.renterAction,undefined);
    assert.equal(posted.replyEvidence,"fixture-evidence");
  }
  const collectionFollowup = await answer("Could you add it?", {
    stage: "active", fulfilment: "delivery", collectionEligible: true,
    messages: [
      { sender: "renter", text: "Is return collection included?" },
      { sender: "bot", text: "Return collection is not included in the recorded delivery option." },
      { _id: "message", sender: "renter", text: "Could you add it?" },
    ],
  });
  assert.deepEqual(collectionFollowup.posted.meta?.renterAction, { kind: "delivery" }, "A clear answer to Gaffer's collection explanation opens the same form");
  const collectionQuestion = await answer("Is return collection included?", { fulfilment: "delivery", collectionEligible: true });
  assert.equal(collectionQuestion.posted.meta?.renterAction, undefined, "An inclusion question does not open a request");

  const courierQuestion = "When will you collect the kit?";
  const deliveryContext = { fulfilment: "delivery", deliveryLegs: "round_trip", providerFailure: true };
  const collectionTime = (await answer(courierQuestion, deliveryContext)).posted;
  assert.match(collectionTime.text, /scheduled return deadlines.*18:00/s);
  const collectionWithoutWitness = (await answer(courierQuestion, { ...deliveryContext, evidence: null })).posted;
  assert.doesNotMatch(collectionWithoutWitness.text, /18:00/, "A delivery schedule clock is withheld without its reply witness");
  for (const text of ["And delivery?", "What about the delivery time?", "How about my delivery?"]) {
    const { posted } = await answer(text, {
      ...deliveryContext,
      messages: [
        { sender: "renter", text: courierQuestion },
        { sender: "bot", text: collectionTime.text },
        { sender: "system", text: "Scheduled rental update" },
        { _id: "message", sender: "renter", text },
      ],
    });
    assert.match(posted.text, /recorded rental start details.*not a confirmed courier arrival window.*09:00/s);
    assert.doesNotMatch(posted.text, /18:00/);
    assert.equal(posted.replyEvidence, "fixture-evidence");
    assert.equal(posted.meta?.renterAction, undefined);
  }
  const { posted: resetCourierFollowUp } = await answer("And delivery?", {
    ...deliveryContext,
    messages: [
      { sender: "renter", text: courierQuestion },
      { sender: "bot", text: collectionTime.text },
      { sender: "owner", text: "We can help with your lights instead." },
      { _id: "message", sender: "renter", text: "And delivery?" },
    ],
  });
  assert.doesNotMatch(resetCourierFollowUp.text, /09:00/, "A human turn clears the scheduled collection follow-up context");
  const { posted: unboundCourierFollowUp } = await answer("And delivery?", {
    ...deliveryContext,
    evidence: null,
    messages: [
      { sender: "renter", text: courierQuestion },
      { sender: "bot", text: collectionTime.text },
      { _id: "message", sender: "renter", text: "And delivery?" },
    ],
  });
  assert.doesNotMatch(unboundCourierFollowUp.text, /09:00/, "The short follow-up requires current evidence for the rental");

  const ukDate = await answer("Could I change my booking to 12 December?", { suggestion: "none" });
  assert.deepEqual(ukDate.posted.meta?.renterAction, { kind: "dates" }, "UK day-first wording does not require an ordinal");
  const compound = await answer("Can you move my rental to Friday and arrange delivery?", { suggestion: "dates" });
  assert.equal(compound.posted.meta?.renterAction, undefined);
  assert.match(compound.posted.text, /which .* first/i, "Multi-action requests ask which change to handle first");
  const compoundRequest = "Can you move my rental to Friday and arrange delivery?";
  const chooseFrom = (original, question, text) => [
    { sender: "renter", text: original },
    { sender: "bot", text: question },
    { _id: "message", sender: "renter", text },
  ];
  for (const [choice, kind] of [["Delivery first please.", "delivery"], ["The dates first.", "dates"]]) {
    const picked = await answer(choice, { providerFailure: true, messages: chooseFrom(compoundRequest, compound.posted.text, choice) });
    assert.deepEqual(picked.posted.meta?.renterAction, { kind });
    assert.match(picked.posted.text, /team must approve/);
  }
  const lockedChoice = await answer("Delivery first", { changeLocked: true, messages: chooseFrom(compoundRequest, compound.posted.text, "Delivery first") });
  assert.equal(lockedChoice.posted.meta?.renterAction, undefined);
  assert.match(lockedChoice.posted.text, /unavailable/);
  for (const question of ["Can I request a delivery quote?", "Can I move my booking to Friday?", "Can I swap my camera?", "Can I change my return time?"]) {
    const locked = await answer(question, { changeLocked: true, providerFailure: true });
    assert.equal(locked.posted.meta?.renterAction, undefined, question);
    assert.match(locked.posted.text, /another rental change or review is in progress/i, question);
    assert.equal(locked.posted.replyEvidence, "fixture-evidence");
  }
  const unrelatedChoice = await answer("Equipment first", { messages: chooseFrom(compoundRequest, compound.posted.text, "Equipment first") });
  assert.equal(unrelatedChoice.posted.meta?.renterAction, undefined);
  const extensionAndDelivery = "Can I extend my rental by two days and arrange delivery?";
  const selectionReply = await answer("Extension first", { messages: chooseFrom(extensionAndDelivery, compound.posted.text, "Extension first") });
  assert.deepEqual(selectionReply.posted.meta?.extensionOffer, extensionOffer);
  const selectedPreview = calls.find(call => call.ref === "rentalExtensions.gafferPreview");
  assert.equal(selectedPreview?.args.extraDays, 2);
  assert.equal(selectedPreview?.args.requestText, "Can I extend my rental by two days");
  assert.doesNotMatch(calls.map(call => call.ref).join(" "), /rentalRequests\.submit|rentalOperations\.|payment|refund/i);

  const activeReturn = await answer("Can I change my return time?", { stage: "active" });
  assert.deepEqual(activeReturn.posted.meta?.renterAction, { kind: "handover", handoverKind: "return" }, "an active rental can open its return-time request tile");
  const activePickup = await answer("Can I change my pickup time?", { stage: "active" });
  assert.equal(activePickup.posted.meta?.renterAction, undefined, "an active rental cannot open a pickup-time change tile");
  const collectAtElevenFixture = await answer("Can I collect the kit at 11am?");
  assert.deepEqual(collectAtElevenFixture.posted.meta?.renterAction, { kind: "handover", handoverKind: "pickup", suggestedTime: "11:00" },
    "collection wording opens the pickup-time request");
  const dropOffAtFiveFixture = await answer("Can I drop the kit off at 5pm?", { stage: "active" });
  assert.deepEqual(dropOffAtFiveFixture.posted.meta?.renterAction, { kind: "handover", handoverKind: "return", suggestedTime: "17:00" },
    "separable drop-off wording opens the return-time request");
  const ambiguousCollectFixture = await answer("Can I collect and return the kit at 5pm?");
  assert.equal(ambiguousCollectFixture.posted.meta?.renterAction, undefined, "two handovers must be clarified");
  const blockedCollectFixture = await answer("Can I collect the kit at 11am?", { stage: "active" });
  assert.equal(blockedCollectFixture.posted.meta?.renterAction, undefined, "active rentals cannot change pickup time");

  const modelSuggested = await answer("My shoot dates changed and I need to move my booking.", { suggestion: "dates" });
  assert.deepEqual(modelSuggested.posted.meta?.renterAction, { kind: "dates" }, "a clear date-change request opens the date-change tile");

  for (const [question, suggestion, modelReply] of [
    ["How should I clean the case?", "pickup_time", "Please return the kit in its case."],
    ["What are your insurance terms?", "return_time", "You can review insurance in your rental terms."],
    ["Can I move my pickup or return time?", "pickup_time", "Which time would you like to change, pickup or return?"],
  ]) {
    const result = await answer(question, { suggestion, modelReply });
    assert.equal(result.posted.meta?.renterAction, undefined, "An unsupported model suggestion may not publish a booking action");
    assert.equal(result.posted.text, modelReply, "An unsupported suggestion may not replace the renter’s answer or clarification");
  }

  const clarified = await answer("Return time please", {
    suggestion: "pickup_time",
    messages: [
      { sender: "renter", text: "Can I change my time?" },
      { sender: "bot", text: "Do you mean the pickup time or the return time? Nothing has changed yet." },
      { _id: "message", sender: "renter", text: "Return time please" },
    ],
  });
  assert.deepEqual(clarified.posted.meta?.renterAction, { kind: "handover", handoverKind: "return" }, "A short follow-up uses the verified booking conversation to select the right handover action");

  const extension = await answer("Can I extend my rental by two days?", { stage: "active" });
  assert.deepEqual(extension.posted.meta?.extensionOffer, extensionOffer, "the live extension preview is forwarded as a chat card payload");
  assert.equal(extension.posted.bookingId, "booking");

  const deliveryWithModelDown = await answer("Can I get a delivery quote?", { providerFailure: true });
  assert.deepEqual(deliveryWithModelDown.posted.meta?.renterAction, { kind: "delivery" }, "a clear delivery quote request still opens its form when the Gaffer model is unavailable");
  assert.equal(deliveryWithModelDown.posted.replyEvidence, "fixture-evidence", "the offline delivery form remains tied to current booking evidence");

  const verification = await answer("Can I open my verification page?");
  assert.deepEqual(verification.posted.meta?.renterAction, { kind: "verification" }, "verification questions offer the scoped verification tile");

  const noEvidence = await answer("Can I change my pickup time?", { evidence: null });
  assert.equal(noEvidence.posted.meta?.renterAction, undefined, "a booking action is not exposed without current booking evidence");
  const noBooking = await answer("Can I request a delivery quote?", { bookingId: null });
  assert.equal(noBooking.posted.meta?.renterAction, undefined, "a general support conversation cannot receive a rental action tile");
  const generalRentalHelp = await answer("How can I manage my rental?");
  assert.equal(generalRentalHelp.posted.meta?.renterAction, undefined, "a broad rental-help question must not open a generic action menu");

  const photoHelp = await answer("My checkout profile picture won’t upload. What can I do?", { bookingId: null, providerFailure: true });
  assert.match(photoHelp.posted.text, /Details.*Profile photo.*25 MB/s);
  assert(photoHelp.posted.text.includes("[Open checkout](/checkout)"));
  assert.notEqual(photoHelp.posted.handoff, true);
  assert.equal(photoHelp.posted.meta?.renterAction, undefined);
  const phoneHelp = await answer("Why is my phone number invalid at checkout?", { bookingId: null, providerFailure: true });
  assert.match(phoneHelp.posted.text, /7–15 digits/);
  assert(phoneHelp.posted.text.includes("[Open checkout](/checkout)"));
  const unavailableHelp = await answer("Checkout says an item in my basket is unavailable. How can I keep the rest?", { bookingId: null, providerFailure: true });
  assert.match(unavailableHelp.posted.text, /See alternatives.*only that item/s);
  assert(unavailableHelp.posted.text.includes("[Open basket](/cart)"));
  assert.equal(unavailableHelp.posted.meta?.renterAction, undefined);
  const chargedBasket = await answer("Checkout shows an unavailable item but my card was charged. What should I do?", { bookingId: null, providerFailure: true });
  assert.doesNotMatch(chargedBasket.posted.text, /Open basket|See alternatives/);
  const bookedPhoto = await answer("Why won't the checkout profile photo upload?");
  assert.doesNotMatch(bookedPhoto.posted.text, /Open checkout/, "An existing rental does not route the renter through a new payment");
  const chargedPhoto = await answer("Why won't the checkout profile photo upload? My card was charged.", { bookingId: null });
  assert.doesNotMatch(chargedPhoto.posted.text, /Open checkout/, "A reported bank charge takes precedence over form advice");
  const humanPhoto = await answer("My checkout profile photo won't upload. Can I speak to a human?", { bookingId: null });
  assert.equal(humanPhoto.posted.handoff, true, "Explicit team requests still take precedence over form advice");
  for (const [question, context, expected] of [
    ["Where can I get my rental invoice?", { bookingId: null, providerFailure: true }, /find documents for your rentals/],
    ["Can I download my invoice?", { stage: "pending_verification", providerFailure: true }, /available after payment and booking confirmation/],
    ["Can I get my return statement?", { stage: "active", providerFailure: true }, /isn’t available for this rental yet/],
    ["Can I get my return statement?", { stage: "returned", returnStatementIssued: true, providerFailure: true }, /return statement is ready in Invoices/],
  ]) {
    const result = await answer(question, context);
    assert.match(result.posted.text, expected);
    assert(result.posted.text.includes("[Open invoices](/account#invoices)"));
    assert.doesNotMatch(result.posted.text, /\/api\/invoice|token=/);
    assert.equal(result.posted.offerReturnDownload, context.returnStatementIssued === true);
  }
  const adjustInvoice = await answer("Can I change my invoice?", { modelReply: "Which details need correcting?" });
  assert.doesNotMatch(adjustInvoice.posted.text, /Open invoices/, "Invoice changes are not treated as a download request");
  for (const [question, context, expected] of [
    ["I can't find my invoice", { stage:"pending_verification",providerFailure:true }, /available after payment and booking confirmation/i],
    ["My invoice isn't showing in my account", { stage:"confirmed",providerFailure:true }, /if this rental’s invoice is missing.*tell me what you see/i],
    ["I haven't received my invoice", { stage:"confirmed",providerFailure:true }, /if this rental’s invoice is missing.*tell me what you see/i],
  ]) {
    const result = await answer(question, context);
    assert.match(result.posted.text, expected);
    assert(result.posted.text.includes("[Open invoices](/account#invoices)"));
    assert.doesNotMatch(result.posted.text, /email (?:was sent|arrived)|invoice (?:is ready|has been issued)|token=/i);
  }

  const returnCare = await answer("Do I need to clean the equipment before returning it?", { stage: "active", providerFailure: true });
  assert.equal(returnCare.posted.meta?.kind, "return_care_guidance", "a booked renter's return-care question opens the supported guidance card without depending on the model");
  assert.match(returnCare.posted.text, /^No routine cleaning is needed before return\./i, "Gaffer directly answers the cleaning question in the persisted message");
  assert.match(returnCare.posted.text, /securely in its supplied case.*routine dirt and minor removable marks are excluded from damage claims.*reply here/i);
  assert.doesNotMatch(returnCare.posted.text, /professionally clean|inspect all gear|set up the gear/i, "return guidance makes no unsupported staff-cleaning or setup promise");
  const returnCareWithoutBooking = await answer("Do I need to clean the equipment before returning it?", { bookingId: null });
  assert.notEqual(returnCareWithoutBooking.posted.meta?.kind, "return_care_guidance", "the rental-specific card is not issued in a general support chat");
  const returnCareWithDamage = await answer("Do I need to clean this equipment before returning it? It is cracked and missing a part.", { stage: "active" });
  assert.notEqual(returnCareWithDamage.posted.meta?.kind, "return_care_guidance", "a damage report stays on the urgent issue-review path");

  const roleMeta = { catalogueItems: [{ listingId: "requested", optionType: "requested" }, { listingId: "alternate", optionType: "alternative" }] };
  const roleProjection = renterSafeMessage({ sender: "bot", text: "Options", meta: roleMeta }, bookingFor(), true);
  assert.deepEqual(roleProjection.meta.catalogueItems.map((item) => item.optionType), ["requested", "alternative"], "requested/alternative roles survive the renter-safe persisted-message projection");

  assert(verificationCardSource.includes('data-testid="gaffer-verification-action"'), "the verification tile remains a separate flow");
  assert(catalogueSource.includes('data-testid="gaffer-catalogue-option-type"'), "catalogue cards show a distinct requested-item/alternative role badge");
  assert.match(catalogueSource, /item\.optionType !== "requested" && \(onRequestChange\s*\? <button[^>]*data-testid="gaffer-catalogue-request-change"/, "requested items never show the alternative/swap form button");
  assert.match(conversationSource, /const renterAction = bookingId && \(m\.sender === "bot" \|\| m\.sender === "owner"\)/,
    "only persisted Gaffer or DB Cinema owner messages can surface renter action cards in a booking chat");
  assert.match(conversationSource, /data-testid=\{admin \? "admin-renter-action-receipt" : renterAction\.kind === "items" && m\.sender === "bot" \? "gaffer-items-action" : m\.sender === "bot" \? "gaffer-renter-action" : "owner-renter-action"\}/,
    "Gaffer and admin action cards use distinct test identities");
  assert.match(conversationSource, /data-testid=\{renterAction\.kind === "items" && m\.sender === "bot" \? "gaffer-items-open" : m\.sender === "bot" \? "gaffer-renter-action-open" : "owner-renter-action-open"\}/,
    "both Gaffer and owner cards have a working scoped request CTA");
  assert.match(conversationSource, /m\.meta\?\.extensionOffer[\s\S]*GafferExtensionOfferCard/, "extension previews have a dedicated renter chat card");
  assert.match(conversationSource, /m\.meta\?\.kind === "return_care_guidance"[\s\S]*ReturnCareGuidanceCard/, "return-care guidance is rendered as a structured renter card");
  assert.match(conversationSource, /normalizeRenterChatAction\(m\.meta\?\.renterAction\)/, "the persisted action payload is normalized against the shared allowlist before rendering");
  assert.match(conversationSource, /const showRenterActionCard = renterAction && \(admin \|\| !!tools\)/,
    "renter action cards are rendered only for a specific persisted Gaffer/team message");
  assert.match(conversationSource, /tools && !admin && bookingId && requestPortalRoot && createPortal\(<div\b[^>]*\bhidden=\{!renterRequestOpen\}/,
    "the renter request form stays hidden until a renter opens an action card");
  assert.match(conversationSource, /const directAdminRentalChat = admin && threadReady && !!bookingId && !!accountId && !emailReplyContext/,
    "the direct admin rental composer requires a loaded, linked rental outside the email composer");
  assert.match(conversationSource, /directAdminRentalChat && availableOwnerChoices\.length > 0 && <details data-testid="admin-renter-action-composer"/,
    "only an admin in a linked rental chat can intentionally send a request card");
  assert.match(renterToolsSource, /const \[mode, setMode\] = useState<RequestMode>\(null\)/,
    "renter request forms start closed rather than displaying a permanent menu");
  assert.match(renterToolsSource, /renterRequestActionAvailable\(actions, chatChoice\)/,
    "a surfaced request card is checked against the rental’s current available actions before opening");
  assert.doesNotMatch(`${conversationSource}\n${renterToolsSource}`, /Change dates or kit\s*[·-]\s*delivery, refunds & cancellation/i,
    "the obsolete generic all-actions card must not return");

  console.log(JSON.stringify({ result: "PASS", testedActionTiles: actionCases.length + 2, genericActionMenuHidden: true, adminActionCardIntentional: true, unsupportedModelActionBlocked: true, contextualTimeChange: true, collectionRequest: true, refundAndCancelHandoffTiles: true, ukDatePhrasing: true, ambiguousActionClarification: true, extensionOffer: true, verificationTile: true, missingEvidenceBlocked: true, unscopedActionBlocked: true, renterProjectionPreservesMetadata: true }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

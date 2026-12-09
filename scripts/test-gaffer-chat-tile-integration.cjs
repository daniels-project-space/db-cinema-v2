const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { db, load, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

let modelResult = { reply: "I can help with that.", handoff: false, offerCredit: false, resolved: false, suggestedAction: "none" };
setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
setMock("ai", { generateObject: async () => ({ object: modelResult }) });

const { gafferReply } = load("convex/gaffer.ts");
const chat = load("convex/chat.ts");
const rentalChat = load("convex/rentalChat.ts");
const rentalRequests = load("convex/rentalRequests.ts");
const { availableRenterRequestActions, renterRequestActionAvailable } = load("shared/renterChatAction.ts");
const { oneWayCollectionRequestEligible } = load("shared/collectionQuoteEligibility.ts");
const { renterSafeMessage } = load("convex/lib/renterMessageDisclosure.ts");
const conversationSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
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
  runQuery: async (ref) => ref === "rentalExtensions.gafferPreview" ? extensionOffer : facts,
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
  items: [{ index: 0, listingId: "sony-fx3", slug: "sony-fx3", title: "Sony FX3 camera", qty: 1, start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 3), pickupTime: "09:00", returnTime: "18:00", dailyRate: 48 }],
  lineItemsComplete: true,
  verification: { status: "verified", source: "didit" },
});

async function answer(text, { stage = "confirmed", fulfilment = "pickup", bookingId = "booking", evidence = "fixture-evidence", suggestion = "none", modelReply = "I can help with that.", messages, collectionEligible = false, changeLocked = false } = {}) {
  const booking = { ...bookingFor(stage, fulfilment), returnCollectionEligible: collectionEligible, changeLocked, ...(fulfilment === "delivery" ? { delivery: { legs: "one_way" } } : {}) };
  facts = {
    escalated: false,
    latestRenterId: "message",
    gafferGeneration: 0,
    replyEvidence: evidence,
    messages: messages ?? [{ _id: "message", sender: "renter", text }],
    booking: bookingId ? booking : null,
    accountCredit: {},
    checkoutUi: {},
    hours: "09:00–22:00",
    location: null,
  };
  modelResult = { reply: modelReply, handoff: false, offerCredit: false, resolved: false, suggestedAction: suggestion };
  calls = [];
  await gafferReply.handler(ctx, { accountId: "account", ...(bookingId ? { bookingId } : {}), messageId: "message" });
  const posted = calls.find((call) => call.ref === "chat._postBot")?.args;
  assert(posted, `Gaffer posts a response for: ${text}`);
  return { posted, booking };
}

async function checkPublishedCard({ text, action, stage = "confirmed", locked = false, lockAtPublication = false, legacy = false, loseVerification = false, handoff = false, expectedAnswer }) {
  const account = put("accounts", { email: `${tables.get("accounts")?.length ?? 0}@example.invalid` });
  const now = Date.now();
  const start = Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000;
  const booking = put("bookings", {
    accountId: account._id, status: stage, fulfilment: "pickup", pickupTime: "10:00", returnTime: "18:00",
    paidConfirmedAt: now - 1000, stripePaymentIntentId: "pi_tile_fixture", idVerifiedAt: now - 1000,
    idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ listingId: "fixture-listing", title: "Camera", qty: 1, start, end: start + 86_400_000 }],
    ...(locked ? { activeDateStockTransferId: "fixture-date-transfer" } : {}),
  });
  const scope = { accountId: account._id, bookingId: booking._id };
  const renterToken = `gaffer-tile-renter-${account._id}`;
  put("sessions", { token: renterToken, accountId: account._id, expiresAt: now + 60_000 });
  const message = put("messages", { ...scope, at: now - 100, sender: "renter", text });
  const dispatch = [];
  const local = {
    db,
    scheduler: { runAfter: async (...entry) => { dispatch.push(entry); return "fixture-task"; } },
    runQuery: async (ref, args) => {
      assert.equal(ref, "chat._gafferContext");
      return await chat._gafferContext.handler(local, args);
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
  assert.deepEqual(replies[0].meta?.renterAction, blocked ? undefined : action,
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
    await checkPublishedCard({ text: "Can I change my rental dates?", action: { kind: "dates" }, locked });
    await checkPublishedCard({ text: "My shoot dates changed and I need to move my booking.", action: { kind: "dates" }, locked });
    await checkPublishedCard({ text: "Can I change my return time?", stage: "active", action: { kind: "handover", handoverKind: "return" }, locked });
    await checkPublishedCard({ text: "What's my rental status, and can I change my return time?", stage: "active", action: { kind: "handover", handoverKind: "return" }, locked, expectedAnswer: /records this rental as active/i });
    await checkPublishedCard({ text: "Please refund my rental charge.", action: { kind: "refund" }, locked, handoff: true });
    await checkPublishedCard({ text: "Can I request a delivery quote?", action: { kind: "delivery" }, locked, legacy: true });
  }
  await checkPublishedCard({ text: "Can I change my rental dates?", action: { kind: "dates" }, legacy: true, loseVerification: true });
  await checkPublishedCard({ text: "My shoot dates changed and I need to move my booking.", action: { kind: "dates" }, lockAtPublication: true });

  const actionCases = [
    ["Can I change my pickup time?", { kind: "handover", handoverKind: "pickup" }],
    ["Can I change my return time?", { kind: "handover", handoverKind: "return" }],
    ["Can I change my rental dates?", { kind: "dates" }],
    ["Can I change my booked items?", { kind: "items" }],
    ["Can I request a delivery quote?", { kind: "delivery" }],
    ["Can I request a refund?", { kind: "refund" }],
    ["Can I cancel my booking?", { kind: "cancel" }],
  ];

  for (const [text, expected] of actionCases) {
    const { posted, booking } = await answer(text);
    assert.deepEqual(posted.meta?.renterAction, expected, `${text} emits the matching rental action tile payload`);
    assert.equal(posted.replyEvidence, "fixture-evidence", `${text} remains bound to the booking evidence`);
    const renterMessage = renterSafeMessage({ sender: "bot", text: posted.text, meta: posted.meta }, booking, true);
    assert.deepEqual(renterMessage.meta?.renterAction, expected, `${text} survives the renter-safe chat projection`);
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
  assert.equal(unscopedRefund.posted.meta?.renterAction, undefined);
  assert.equal(unscopedRefund.posted.handoff, true);
  const closedRefund = await answer("Please refund my rental charge.", { stage: "cancelled" });
  assert.equal(closedRefund.posted.meta?.renterAction, undefined);
  assert.equal(closedRefund.posted.handoff, true);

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
  ]) {
    const { posted } = await answer(text, { stage: "active", fulfilment: "delivery", collectionEligible: true });
    assert.deepEqual(posted.meta?.renterAction, { kind: "delivery" }, text);
    assert.match(posted.text, /return collection quote/i);
    assert.equal(posted.replyEvidence, "fixture-evidence");
  }
  for (const options of [
    { fulfilment: "delivery" },                     // Disabled, expired or round-trip.
    { fulfilment: "delivery", collectionEligible: true, bookingId: null },
    { fulfilment: "delivery", collectionEligible: true, evidence: null },
    { fulfilment: "delivery", collectionEligible: true, changeLocked: true },
    { fulfilment: "delivery", collectionEligible: true, stage: "returned" },
  ]) {
    const { posted } = await answer("Please add courier collection.", options);
    assert.equal(posted.meta?.renterAction, undefined, "Ineligible collection stays closed");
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

  const ukDate = await answer("Could I change my booking to 12 December?", { suggestion: "none" });
  assert.deepEqual(ukDate.posted.meta?.renterAction, { kind: "dates" }, "UK day-first wording does not require an ordinal");
  const compound = await answer("Can you move my rental to Friday and arrange delivery?", { suggestion: "dates" });
  assert.equal(compound.posted.meta?.renterAction, undefined);
  assert.match(compound.posted.text, /which .* first/i, "Multi-action requests ask which change to handle first");
  assert.doesNotMatch(calls.map(call => call.ref).join(" "), /rentalRequests\.submit|rentalOperations\.|payment|refund/i);

  const activeReturn = await answer("Can I change my return time?", { stage: "active" });
  assert.deepEqual(activeReturn.posted.meta?.renterAction, { kind: "handover", handoverKind: "return" }, "an active rental can open its return-time request tile");
  const activePickup = await answer("Can I change my pickup time?", { stage: "active" });
  assert.equal(activePickup.posted.meta?.renterAction, undefined, "an active rental cannot open a pickup-time change tile");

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

  const verification = await answer("Can I open my verification page?");
  assert.deepEqual(verification.posted.meta?.renterAction, { kind: "verification" }, "verification questions offer the scoped verification tile");

  const noEvidence = await answer("Can I change my pickup time?", { evidence: null });
  assert.equal(noEvidence.posted.meta?.renterAction, undefined, "a booking action is not exposed without current booking evidence");
  const noBooking = await answer("Can I request a delivery quote?", { bookingId: null });
  assert.equal(noBooking.posted.meta?.renterAction, undefined, "a general support conversation cannot receive a rental action tile");

  const roleMeta = { catalogueItems: [{ listingId: "requested", optionType: "requested" }, { listingId: "alternate", optionType: "alternative" }] };
  const roleProjection = renterSafeMessage({ sender: "bot", text: "Options", meta: roleMeta }, bookingFor(), true);
  assert.deepEqual(roleProjection.meta.catalogueItems.map((item) => item.optionType), ["requested", "alternative"], "requested/alternative roles survive the renter-safe persisted-message projection");

  assert(conversationSource.includes('data-testid="gaffer-verification-action"'), "the verification tile remains a separate flow");
  assert(catalogueSource.includes('data-testid="gaffer-catalogue-option-type"'), "catalogue cards show a distinct requested-item/alternative role badge");
  assert.match(catalogueSource, /item\.optionType !== "requested" && <button[^>]*data-testid="gaffer-catalogue-request-change"/, "requested items never show the alternative/swap form button");
  assert.match(conversationSource, /const renterAction = bookingId && \(m\.sender === "bot" \|\| m\.sender === "owner"\)/,
    "only persisted Gaffer or DB Cinema owner messages can surface renter action cards in a booking chat");
  assert.match(conversationSource, /data-testid=\{admin \? "admin-renter-action-receipt" : renterAction\.kind === "items" && m\.sender === "bot" \? "gaffer-items-action" : m\.sender === "bot" \? "gaffer-renter-action" : "owner-renter-action"\}/,
    "Gaffer and admin action cards use distinct test identities");
  assert.match(conversationSource, /data-testid=\{renterAction\.kind === "items" && m\.sender === "bot" \? "gaffer-items-open" : m\.sender === "bot" \? "gaffer-renter-action-open" : "owner-renter-action-open"\}/,
    "both Gaffer and owner cards have a working scoped request CTA");
  assert.match(conversationSource, /m\.meta\?\.extensionOffer[\s\S]*GafferExtensionOfferCard/, "extension previews have a dedicated renter chat card");
  assert.match(conversationSource, /normalizeRenterChatAction\(m\.meta\?\.renterAction\)/, "the persisted action payload is normalized against the shared allowlist before rendering");

  console.log(JSON.stringify({ result: "PASS", testedActionTiles: actionCases.length + 2, unsupportedModelActionBlocked: true, contextualTimeChange: true, collectionRequest: true, refundAndCancelHandoffTiles: true, ukDatePhrasing: true, ambiguousActionClarification: true, extensionOffer: true, verificationTile: true, missingEvidenceBlocked: true, unscopedActionBlocked: true, renterProjectionPreservesMetadata: true }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

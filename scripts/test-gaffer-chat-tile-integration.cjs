const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let modelResult = { reply: "I can help with that.", handoff: false, offerCredit: false, resolved: false, suggestedAction: "none" };
setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
setMock("ai", { generateObject: async () => ({ object: modelResult }) });

const { gafferReply } = load("convex/gaffer.ts");
const { renterSafeMessage } = load("convex/lib/renterMessageDisclosure.ts");
const conversationSource = fs.readFileSync(path.resolve(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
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

async function answer(text, { stage = "confirmed", fulfilment = "pickup", bookingId = "booking", evidence = "fixture-evidence", suggestion = "none", messages } = {}) {
  const booking = bookingFor(stage, fulfilment);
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
  modelResult = { reply: "I can help with that.", handoff: false, offerCredit: false, resolved: false, suggestedAction: suggestion };
  calls = [];
  await gafferReply.handler(ctx, { accountId: "account", ...(bookingId ? { bookingId } : {}), messageId: "message" });
  const posted = calls.find((call) => call.ref === "chat._postBot")?.args;
  assert(posted, `Gaffer posts a response for: ${text}`);
  return { posted, booking };
}

(async () => {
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

  const activeReturn = await answer("Can I change my return time?", { stage: "active" });
  assert.deepEqual(activeReturn.posted.meta?.renterAction, { kind: "handover", handoverKind: "return" }, "an active rental can open its return-time request tile");
  const activePickup = await answer("Can I change my pickup time?", { stage: "active" });
  assert.equal(activePickup.posted.meta?.renterAction, undefined, "an active rental cannot open a pickup-time change tile");

  const modelSuggested = await answer("My shoot dates changed and I need to move my booking.", { suggestion: "dates" });
  assert.deepEqual(modelSuggested.posted.meta?.renterAction, { kind: "dates" }, "the model-selected action schema is forwarded to the chat tile");

  const extension = await answer("Can I extend my rental by two days?", { stage: "active" });
  assert.deepEqual(extension.posted.meta?.extensionOffer, extensionOffer, "the live extension preview is forwarded as a chat card payload");
  assert.equal(extension.posted.bookingId, "booking");

  const verification = await answer("Can I open my verification page?");
  assert.deepEqual(verification.posted.meta?.renterAction, { kind: "verification" }, "verification questions offer the scoped verification tile");

  const noEvidence = await answer("Can I change my pickup time?", { evidence: null });
  assert.equal(noEvidence.posted.meta?.renterAction, undefined, "a booking action is not exposed without current booking evidence");
  const noBooking = await answer("Can I request a delivery quote?", { bookingId: null });
  assert.equal(noBooking.posted.meta?.renterAction, undefined, "a general support conversation cannot receive a rental action tile");

  for (const testId of ["gaffer-verification-action", "gaffer-items-action", "gaffer-renter-action"]) {
    assert(conversationSource.includes(`data-testid="${testId}"`), `the renter conversation renders ${testId}`);
  }
  assert.match(conversationSource, /m\.meta\?\.extensionOffer[\s\S]*GafferExtensionOfferCard/, "extension previews have a dedicated renter chat card");
  assert.match(conversationSource, /\["handover", "dates", "delivery", "cancel", "refund", "extension"\]\.includes\(m\.meta\?\.renterAction\?\.kind\)/, "the renter action card renders the supported action kinds");

  console.log(JSON.stringify({ result: "PASS", testedActionTiles: actionCases.length + 1, modelSuggestedAction: true, extensionOffer: true, verificationTile: true, missingEvidenceBlocked: true, unscopedActionBlocked: true, renterProjectionPreservesMetadata: true }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

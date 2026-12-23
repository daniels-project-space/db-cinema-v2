const assert = require("node:assert/strict");
const { load, setMock, db, put, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");
const { LIVE_FX3_BODY_KIT } = require("./lib/gafferLiveCatalogueFixtures.cjs");

for (const [alias, file] of Object.entries({
  "@/lib/pricing": "src/lib/pricing.ts",
  "@/lib/membership": "src/lib/membership.ts",
  "@/lib/dates": "src/lib/dates.ts",
  "@/lib/mount": "src/lib/mount.ts",
  "@/lib/compat": "src/lib/compat.ts",
  "@/lib/kitRank": "src/lib/kitRank.ts",
  "@/lib/site": "src/lib/site.ts",
})) setMock(alias, load(file));

putFreshSharedStock();
const fx3Pool = put("inventory_units", { name: "FX3 pool", quantityOwned: 0, active: true });
const alternativePool = put("inventory_units", { name: "alternative body pool", quantityOwned: 1, active: true });
const fx3 = put("listings", {
  ...LIVE_FX3_BODY_KIT,
  _id: "listing-fx3-context",
  title: "Sony FX3 Camera Body",
  active: true,
  components: [{ inventoryUnitId: fx3Pool._id, qty: 1 }],
  inventoryFacts: { owned: true, reviewRequired: false, contents: ["1 × Sony FX3 camera body"] },
  specs: { mount: "Sony E", coverage: "full-frame" },
});
const alternative = put("listings", {
  _id: "listing-a7-context",
  slug: "sony-a7-iii-body-context",
  title: "Sony a7 III Camera Body",
  itemType: "camera-body",
  category: "Cameras",
  active: true,
  pricing: { daily: 39, day3: 36, day7: 30 },
  components: [{ inventoryUnitId: alternativePool._id, qty: 1 }],
  inventoryFacts: { owned: true, reviewRequired: false, contents: ["1 × Sony a7 III camera body"] },
  specs: { mount: "Sony E", coverage: "full-frame" },
});
const bundlePool = put("inventory_units", { name: "bundle alternative pool", quantityOwned: 0, active: true });
const bundleAlternative = put("listings", {
  _id: "listing-a7-gimbal-context",
  slug: "sony-a7-iii-body-with-gimbal-context",
  title: "Sony a7 III Camera Body with DJI RS3 Pro Gimbal",
  itemType: "camera-body",
  category: "Cameras",
  active: true,
  pricing: { daily: 29, day3: 26, day7: 22 },
  components: [{ inventoryUnitId: bundlePool._id, qty: 1 }],
  inventoryFacts: { owned: true, reviewRequired: false, contents: ["1 × Sony a7 III camera body", "1 × DJI RS3 Pro Gimbal"] },
  specs: { mount: "Sony E", coverage: "full-frame" },
});

const availability = load("convex/availability.ts");
const ownedContextRentals = [
  { _id: "owner-fx3", status: "confirmed", fulfilment: "pickup", idVerifyStatus: "verified", verificationApprovalProven: true, verificationExpiresAt: Date.UTC(2032, 0, 1), cancellation: { policy: "full_refund", termsVersion: "2026-11-v34", termsText: "Accepted cancellation terms", timingBasis: "fixture pickup time" }, lineItems: [{ title: "Sony FX3 Camera Body", qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 21) }] },
  { _id: "owner-other", status: "confirmed", verificationStatus: "approved", lineItems: [{ title: "Canon RF 24-70mm lens", qty: 1, start: Date.UTC(2030, 10, 22), end: Date.UTC(2030, 10, 23) }] },
];
const privateContextQueries = [];
const stateChanges = [];
let lastNarrationPrompt = "";
let mutateDuringNarration = null;
setMock("convex/browser", {
  ConvexHttpClient: class {
    async action(name, args) { stateChanges.push({ kind: "action", name, args }); return { checkedAt: Date.now(), cached: true }; }
    async mutation(name, args) { stateChanges.push({ kind: "mutation", name, args }); return null; }
    async query(name, args) {
      if (name === "accounts.me") { privateContextQueries.push({ name, token: args.token }); return args.token === "owner-session" ? { name: "Fixture Renter", membershipActive: false, favorites: [] } : null; }
      if (name === "accounts.myBookings") { privateContextQueries.push({ name, token: args.token }); return args.token === "owner-session" ? ownedContextRentals : []; }
      if (name === "catalog.getListingBySlug") return [fx3, alternative, bundleAlternative].find(item => item.slug === args.slug) ?? null;
      if (name === "catalog.listListings") return [fx3, alternative, bundleAlternative];
      if (name === "catalog.byItemType") return [fx3, alternative, bundleAlternative].filter(item => args.types.includes(item.itemType));
      if (name === "catalog.listingsByIds") return [fx3, alternative, bundleAlternative].filter(item => args.ids.includes(item._id));
      if (name.startsWith("availability.")) return availability[name.slice("availability.".length)].handler({ db }, args);
      return [];
    }
  },
});

const parserIntent = {
  intent: "availability",
  subject: "",
  itemTypes: [],
  cameraModel: "",
  pricePref: "any",
  requests: [],
};
setMock("@/lib/ai", {
  generateBotObject: async ({ prompt }) => {
    if (prompt.startsWith("You parse")) return structuredClone(parserIntent);
    lastNarrationPrompt = prompt;
    if (mutateDuringNarration) { const change = mutateDuringNarration; mutateDuringNarration = null; change(); }
    return { reply: prompt.includes("pickup 10:30") ? "Your pickup is 10:30 and return is 17:00." : "I found a possible option for your dates.", suggestions: [], humanRequested: false };
  },
});
process.env.OPENROUTER_API_KEY = "synthetic-context-test";

const { handleChat } = load("src/lib/gaffer.ts");
const { minimumRentalBasketLines } = load("shared/gafferEmailQuote.ts");

(async () => {
  parserIntent.intent = "support";
  const selectedLine = ownedContextRentals[0].lineItems[0];
  selectedLine.pickupTime = "10:30";
  selectedLine.returnTime = "17:00";
  const scheduleQuestion = [{ role: "user", content: "Has verification passed for my Sony FX3 rental?" }, { role: "assistant", content: "Your verification is pending." }, { role: "user", content: "Can I use a different ID?" }];
  const schedule = await handleChat({ channel: "chat", token: "owner-session", messages: scheduleQuestion });
  assert.match(schedule.reply, /10:30.*17:00/, "The owner can receive their own selected clocks");
  mutateDuringNarration = () => { selectedLine.returnTime = "18:00"; };
  const staleSchedule = await handleChat({ channel: "chat", token: "owner-session", messages: scheduleQuestion });
  assert.doesNotMatch(staleSchedule.reply, /10:30|17:00/, "A time changed during generation cannot escape in narrative");
  assert.match(staleSchedule.reply, /may have changed/);
  selectedLine.returnTime = "17:00";
  mutateDuringNarration = () => { ownedContextRentals[0]._id = "no-longer-owned"; };
  const lostOwnership = await handleChat({ channel: "chat", token: "owner-session", messages: scheduleQuestion });
  assert.doesNotMatch(lostOwnership.reply, /10:30|17:00/, "A booking absent from the refreshed owned projection cannot escape in narrative");
  ownedContextRentals[0]._id = "owner-fx3";
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "not-owner", messages: scheduleQuestion });
  assert.doesNotMatch(lastNarrationPrompt, /10:30|17:00/, "Another account cannot obtain the selected clocks");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", messages: scheduleQuestion });
  assert.doesNotMatch(lastNarrationPrompt, /10:30|17:00/, "Anonymous chat cannot obtain the selected clocks");
  delete selectedLine.pickupTime;
  delete selectedLine.returnTime;
  parserIntent.intent = "availability";
  const documentFollowUp = [
    { role: "user", content: "Has verification passed for my Sony FX3 rental?" },
    { role: "assistant", content: "Your verification is pending." },
    { role: "user", content: "Can I use a different ID?" },
  ];
  await handleChat({ channel: "chat", token: "owner-session", messages: documentFollowUp });
  assert(privateContextQueries.some(call => call.name === "accounts.myBookings" && call.token === "owner-session"), "The authenticated account token scopes the rental lookup");
  assert.match(lastNarrationPrompt, /Signed-in renter's rental record 1:[^\n]*Sony FX3 Camera Body/i, "The named owned rental reaches Gaffer's response context after a document follow-up");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record[^\n]*Canon RF 24-70mm lens/i, "Another owned rental is not substituted or disclosed");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "owner-session", messages: [
    { role: "user", content: "Has verification passed for my rental?" }, documentFollowUp[1], documentFollowUp[2],
  ] });
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "An ambiguous follow-up with two rentals does not choose either record");
  assert.match(lastNarrationPrompt, /does not identify a saved rental uniquely/i, "Gaffer is instructed to clarify the rental");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "owner-session", messages: [
    documentFollowUp[0], { role: "assistant", content: "I recommend a Canon lens instead." }, documentFollowUp[2],
  ] });
  assert(lastNarrationPrompt, "The topic-switch case reaches the response generator");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "A changed subject cannot revive a previous rental record");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "not-owner", messages: documentFollowUp });
  assert(lastNarrationPrompt, "The unresolved-session case reaches the response generator");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "A session that cannot resolve an account gets no rental facts");
  const cancellationFollowUp = [
    { role: "user", content: "What is the status of my Sony FX3 rental?" },
    { role: "assistant", content: "Your rental is confirmed." },
    { role: "user", content: "What are my options if I cancel?" },
  ];
  const changeCount = stateChanges.length;
  const cancellationAnswer = await handleChat({ channel: "chat", token: "owner-session", messages: cancellationFollowUp });
  assert.match(cancellationAnswer.reply, /full-refund window applies under the terms you accepted/i, "The selected owned rental supplies its recorded cancellation eligibility");
  assert.match(cancellationAnswer.reply, /nothing has been cancelled or refunded/i, "An eligibility question does not represent a settlement");
  assert.equal(stateChanges.length, changeCount, "Asking about cancellation options causes no action or mutation");
  const ambiguousAnswer = await handleChat({ channel: "chat", token: "owner-session", messages: [
    { role: "user", content: "What is the status of my rental?" }, cancellationFollowUp[1], cancellationFollowUp[2],
  ] });
  assert.match(ambiguousAnswer.reply, /which rental|booking reference/i, "Two matching rentals require clarification");
  const noAccountAnswer = await handleChat({ channel: "chat", token: "not-owner", messages: cancellationFollowUp });
  assert.doesNotMatch(noAccountAnswer.reply, /full-refund window applies|fixture pickup time/i, "An unresolved session receives no other account's cancellation facts");
  const topicSwitchAnswer = await handleChat({ channel: "chat", token: "owner-session", messages: [
    cancellationFollowUp[0], { role: "assistant", content: "I recommend a Canon lens instead." }, cancellationFollowUp[2],
  ] });
  assert.doesNotMatch(topicSwitchAnswer.reply, /full-refund window applies|fixture pickup time/i, "A subject change does not revive prior rental eligibility");
  assert.equal(stateChanges.length, changeCount, "None of these questions triggers a cancellation or refund operation");
  const deliveryFollowUp = [
    { role: "user", content: "What is the status of my Sony FX3 rental?" },
    { role: "assistant", content: "Your rental is confirmed." },
    { role: "user", content: "I would like delivery instead." },
  ];
  lastNarrationPrompt = "";
  const deliveryChangeCount = stateChanges.length;
  await handleChat({ channel: "chat", token: "owner-session", messages: deliveryFollowUp });
  assert.match(lastNarrationPrompt, /Signed-in renter's rental record 1:[^\n]*Sony FX3 Camera Body/i, "The delivery preference is linked only to the owner's named rental");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record[^\n]*Canon RF 24-70mm lens/i);
  assert.match(lastNarrationPrompt, /Never promise a reschedule, extension, refund, or payment action until the website records it/i, "The response is instructed not to treat an unrecorded change as confirmed");
  assert.equal(stateChanges.length, deliveryChangeCount, "Mentioning a delivery preference does not perform an operation or charge");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "owner-session", messages: [{ role: "user", content: "What is the status of my rental?" }, deliveryFollowUp[1], deliveryFollowUp[2]] });
  assert(lastNarrationPrompt, "The ambiguous request reaches response generation");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "Two unnamed rentals cannot be silently selected");
  assert.match(lastNarrationPrompt, /does not identify a saved rental uniquely/i);
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "owner-session", messages: [deliveryFollowUp[0], { role: "assistant", content: "I recommend a Canon lens instead." }, deliveryFollowUp[2]] });
  assert(lastNarrationPrompt, "The topic-switch case reaches response generation");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "A changed subject cannot revive an earlier rental");
  lastNarrationPrompt = "";
  await handleChat({ channel: "chat", token: "not-owner", messages: deliveryFollowUp });
  assert(lastNarrationPrompt, "The unresolved-session case reaches response generation");
  assert.doesNotMatch(lastNarrationPrompt, /Signed-in renter's rental record/i, "An unresolved session receives no rental facts");
  assert.equal(privateContextQueries.some(call => call.name === "accounts.myBookings" && call.token === "not-owner"), false, "A session that fails the account check never requests personal bookings");
  assert.equal(stateChanges.length, deliveryChangeCount, "No delivery request, payment or booking mutation occurs for these messages");
  const messages = [
    { role: "user", content: "Please quote one Sony FX3 camera for 20 November 2030. Don't suggest accessories, but alternatives are welcome." },
    { role: "assistant", content: "What pickup and return times would you like?" },
    ...Array.from({ length: 13 }, () => ({ role: "assistant", content: "I can help with that." })),
    { role: "user", content: "Pickup at 10am and return at 6pm." },
  ];
  const result = await handleChat({ channel: "chat", messages });
  const request = result.enquiry?.requests?.[0];
  assert(request, "a short date/time follow-up retains the renter's earlier named gear request");
  assert.match(request.subject, /fx\s*3/i);
  assert.equal(request.lines.length, 1, "an available, consented alternative is offered when the named FX3 is unavailable");
  assert.equal(request.lines[0].listingId, alternative._id);
  assert.equal(request.lines[0].alternative, true, "the substitute remains clearly marked for renter confirmation");
  assert.equal(result.enquiry.start, "2030-11-20");
  assert.equal(result.enquiry.end, "2030-11-20");
  assert.equal(result.enquiry.stockVerified, true, "the alternative is checked against the exact selected pickup/return times");
  assert.equal(result.enquiry.total, 39, "the alternative uses its own live listing price");
  assert.equal(result.enquiry.recommendedAddOn, undefined, "the earlier no-accessories preference survives the date/time follow-up");
  assert.equal(minimumRentalBasketLines(result.enquiry), null, "an unaccepted substitution cannot produce a ready-to-add basket link");
  assert.equal(fx3.active, true);

  const storefrontResult = await handleChat({ messages, cart: [] });
  const storefrontRequest = storefrontResult.enquiry?.requests?.[0];
  assert.match(storefrontRequest?.subject ?? "", /fx\s*3/i, "The storefront widget's request body retains the original named gear");
  assert.equal(storefrontRequest.lines[0]?.listingId, alternative._id);
  assert.equal(storefrontResult.enquiry.stockVerified, true);
  assert.equal(storefrontResult.enquiry.total, 39);
  assert.equal(storefrontResult.enquiry.recommendedAddOn, undefined);
  assert.equal(minimumRentalBasketLines(storefrontResult.enquiry), null, "The storefront cannot add the substitute without consent");

  const emailResult = await handleChat({ channel: "email", messages: [
    { role: "user", content: "Hi, can you help me with a shoot?" },
    ...messages,
  ] });
  const emailRequest = emailResult.enquiry?.requests?.[0];
  assert(emailRequest, "a long email thread retains a specific gear request that followed the opening message");
  assert.match(emailRequest.subject, /fx\s*3/i);
  assert.equal(emailRequest.lines[0]?.listingId, alternative._id);
  assert.equal(emailResult.enquiry.recommendedAddOn, undefined);
  assert.equal(minimumRentalBasketLines(emailResult.enquiry), null, "email alternatives still require confirmation");
  const emailTopicChange = await handleChat({ channel: "email", messages: [
    { role: "user", content: "Hi, can you help me with a shoot?" },
    messages[0],
    { role: "user", content: "I need help with my account verification." },
    ...messages.slice(1),
  ] });
  assert(!emailTopicChange.enquiry?.requests?.some(entry => /fx\s*3/i.test(entry.subject)), "a verification topic change does not revive an older gear quote in email");

  alternativePool.quantityOwned = 0;
  bundlePool.quantityOwned = 1;
  const excludedBundle = await handleChat({ channel: "chat", messages });
  assert(!excludedBundle.enquiry?.requests?.[0]?.lines.some(line => line.listingId === bundleAlternative._id), "the older no-accessories instruction excludes a gimbal bundle even when it is the only available substitute");
  assert(!excludedBundle.cards.some(card => /gimbal/i.test(card.item.title)), "the excluded bundle does not surface as a renter-facing card");

  const unrelatedTopic = await handleChat({ channel: "chat", messages: [
    { role: "user", content: "Please quote one Sony FX3 camera for 20 November 2030." },
    { role: "user", content: "I need help with my account verification." },
    ...Array.from({ length: 13 }, () => ({ role: "assistant", content: "I can help with that." })),
    { role: "user", content: "Pickup at 10am and return at 6pm." },
  ] });
  assert(!unrelatedTopic.enquiry?.requests?.some(entry => /fx\s*3/i.test(entry.subject)), "a later account topic prevents an old FX3 request from leaking into a new date/time follow-up");
  const storefrontAfterTopicChange = await handleChat({ messages: [messages[0], { role: "user", content: "I need help with account verification." }, ...messages.slice(1)], cart: [] });
  assert(!storefrontAfterTopicChange.enquiry?.requests?.some(entry => /fx\s*3/i.test(entry.subject)), "The storefront also stops carrying gear after a topic change");
  const replacedRequest = await handleChat({ channel: "chat", messages: [
    { role: "user", content: "Please quote one Sony FX3 camera for 20 November 2030." },
    { role: "user", content: "Replace that with one Sony a7 III camera body instead." },
    ...Array.from({ length: 13 }, () => ({ role: "assistant", content: "I can help with that." })),
    { role: "user", content: "Pickup at 10am and return at 6pm." },
  ] });
  assert(!replacedRequest.enquiry?.requests?.some(entry => /fx\s*3/i.test(entry.subject)), "an old item is not restored after an explicit replacement request falls outside the recent window");
  console.log("PASS Gaffer chat context retention: old item and no-accessories preference survive a short date/time follow-up; unavailable exact listing yields a priced, stock-checked alternative that cannot enter the basket before confirmation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

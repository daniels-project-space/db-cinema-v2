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
setMock("convex/browser", {
  ConvexHttpClient: class {
    async action() { return { checkedAt: Date.now(), cached: true }; }
    async query(name, args) {
      if (name === "accounts.me") return null;
      if (name === "accounts.myBookings") return [];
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
  generateBotObject: async ({ prompt }) => prompt.startsWith("You parse")
    ? structuredClone(parserIntent)
    : { reply: "I found a possible option for your dates.", suggestions: [], humanRequested: false },
});
process.env.OPENROUTER_API_KEY = "synthetic-context-test";

const { handleChat } = load("src/lib/gaffer.ts");
const { minimumRentalBasketLines } = load("shared/gafferEmailQuote.ts");

(async () => {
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

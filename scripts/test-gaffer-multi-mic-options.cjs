const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

for (const [alias, file] of Object.entries({
  "@/lib/pricing": "src/lib/pricing.ts",
  "@/lib/membership": "src/lib/membership.ts",
  "@/lib/dates": "src/lib/dates.ts",
  "@/lib/mount": "src/lib/mount.ts",
  "@/lib/compat": "src/lib/compat.ts",
  "@/lib/kitRank": "src/lib/kitRank.ts",
  "@/lib/site": "src/lib/site.ts",
})) setMock(alias, load(file));

const listings = [
  { _id: "rode-pro", slug: "rode-mic-pro", title: "Rode Mic Pro Kit", itemType: "wireless-mic", pricing: { daily: 24 }, components: [{ inventoryUnitId: "rode-pro", qty: 1 }], inventoryFacts: { owned: true, contents: ["Rode Mic Pro Kit"] } },
  { _id: "dji-mic-2", slug: "dji-mic-2", title: "DJI Mic 2 Set", itemType: "wireless-mic", pricing: { daily: 18 }, components: [{ inventoryUnitId: "dji-mic-2", qty: 1 }], inventoryFacts: { owned: true, contents: ["DJI Mic 2 Set"] } },
  { _id: "dji-mic-1", slug: "dji-mic-1", title: "DJI Mic Wireless Kit with 2x Lavalier Microphones", itemType: "wireless-mic", pricing: { daily: 12 }, components: [{ inventoryUnitId: "dji-mic-1", qty: 1 }], inventoryFacts: { owned: true, reviewRequired: false, contents: ["1 × DJI Wireless Mics", "2x transmitter", "1x receiver", "1x charging case", "2x DJI Lavalier microphones"] } },
];
const requestedStart = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
const requestedDate = requestedStart.toISOString().slice(0, 10);
const requestedDateUtc = Date.parse(`${requestedDate}T00:00:00.000Z`);
const requestDateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(requestedStart);
let intent;
let availability = new Map(listings.map((item) => [item._id, 1]));
let availabilityChecks = [];
let refreshChecks = [];
let refreshFails = false;
let narration = "";

setMock("convex/browser", {
  ConvexHttpClient: class {
    async action(name, args = {}) {
      if (name !== "sync.refreshCartStock") throw new Error(`Unexpected Gaffer action: ${name}`);
      assert(args.items?.length, "stock refresh needs concrete items");
      refreshChecks.push(args);
      if (refreshFails) throw new Error("Stock refresh unavailable");
      return {};
    }
    async query(name, args = {}) {
      if (name === "catalog.getListingBySlug") return listings.find((item) => item.slug === args.slug) ?? null;
      if (name === "catalog.listListings") return listings;
      if (name === "catalog.byItemType") return listings.filter((item) => args.types.includes(item.itemType));
      if (name === "catalog.listingsByIds") return listings.filter((item) => args.ids.includes(item._id));
      if (name === "availability.forListing" || name === "availability.forTimeSlots") {
        assert.equal(args.start, requestedDateUtc, "availability must use the requested date");
        assert.equal(args.end, requestedDateUtc, "availability must use the requested date");
        assert.equal(args.pickupTime, "10:00");
        assert.equal(args.returnTime, "17:00");
        availabilityChecks.push(args.listingId);
        const value = availability.get(String(args.listingId));
        if (value instanceof Error) throw value;
        return { available: value === undefined ? 0 : value };
      }
      throw new Error(`Unexpected Gaffer query: ${name}`);
    }
  },
});
setMock("@/lib/ai", {
  generateBotObject: async ({ prompt }) => {
    if (prompt.startsWith("You parse")) return intent;
    narration = prompt;
    return { reply: "Grounded response", suggestions: [] };
  },
});
process.env.OPENROUTER_API_KEY = "isolated-fixture-no-provider-call";

const { handleChat, requestedMicKitCount, shouldOfferMoreMicOptions } = load("src/lib/gaffer.ts");
const { formatGafferEmailReply } = load("src/lib/inboundEmail.ts");
assert(shouldOfferMoreMicOptions("4x mic kits for a weekend shoot", "wireless microphones", []), "the exact four-kit phrasing must enable the full mic-options path");
assert.equal(requestedMicKitCount("4x mic kits for a weekend shoot"), 4);
assert.equal(requestedMicKitCount("four DJI Mic 1 sets"), 4);
assert.equal(requestedMicKitCount("4 mics total"), null, "microphone count must not be mistaken for a rental-kit count");
assert.equal(requestedMicKitCount("2 x Rode Mic Pro kits plus 1 x DJI Mic 2 set"), null, "separate product quantities must not be misreported as one model's requested quantity");
const request = `2 x Rode Mic Pro kits (4 mics total) plus 1 x DJI Mic 2 set for ${requestDateLabel}, pickup 10:00 and return 17:00`;
async function run(availabilityById = new Map(listings.map((item) => [item._id, 1])), requestText = request, channel = "chat", intentType = "availability") {
  availability = availabilityById;
  availabilityChecks = [];
  refreshChecks = [];
  narration = "";
  intent = {
    intent: intentType,
    subject: "Rode Mic Pro",
    itemTypes: ["wireless-mic"],
    cameraModel: "",
    pricePref: "any",
    start: requestedDate,
    end: requestedDate,
    pickupTime: "10:00",
    returnTime: "17:00",
  };
  return handleChat({ messages: [{ role: "user", content: requestText }], channel });
}

(async () => {
  let result = await run();
  const shown = result.cards.map((card) => card.item.listingId);
  assert.deepEqual([...shown].sort(), ["dji-mic-1", "dji-mic-2", "rode-pro"]);
  assert(refreshChecks.length > 0, "microphone options refresh shared stock before claiming availability");
  assert.equal(new Set(shown).size, shown.length, "named and recommended options must not create duplicate cards");
  assert(availabilityChecks.includes("dji-mic-2"), "the second named product must be checked against the same date and times");
  assert(availabilityChecks.includes("dji-mic-1"), "the additional DJI Mic 1 option must be checked against the same date and times");
  assert(narration.includes("REQUESTED MICROPHONE MODELS AVAILABLE"));
  assert(narration.includes("MICROPHONE OPTIONS VERIFIED AVAILABLE"));
  assert(narration.includes("DJI Mic Wireless Kit with 2x Lavalier Microphones"));
  assert(narration.includes("available for selected dates/times"));

  refreshFails = true;
  result = await run();
  assert(refreshChecks.length > 0, "the failed refresh is exercised");
  assert(!result.cards.some((card) => card.item.available === true), "a failed stock refresh cannot label any microphone available");
  refreshFails = false;

  const unavailable = new Map([["rode-pro", 1], ["dji-mic-2", 0], ["dji-mic-1", 1]]);
  result = await run(unavailable);
  assert(!result.cards.some((card) => card.item.listingId === "dji-mic-2"), "a named set with no available units must not be presented as an available choice");
  assert(result.cards.some((card) => card.item.listingId === "dji-mic-1"), "another available mic option remains visible");
  assert(narration.includes("REQUESTED MICROPHONE MODELS NOT FREE"));

  for (const uncertain of [null, new Error("Stock service temporarily unavailable")]) {
    for (const channel of ["chat", "email"]) {
      result = await run(new Map([["rode-pro", 1], ["dji-mic-2", uncertain], ["dji-mic-1", 1]]), request, channel);
      assert(narration.includes("REQUESTED MICROPHONE MODELS WITH UNCONFIRMED STOCK"), "failed or incomplete stock reads remain explicitly unconfirmed");
      assert(!narration.includes("REQUESTED MICROPHONE MODELS NOT FREE"), "unknown stock is not an unavailable result");
      assert(!result.cards.some((card) => card.item.listingId === "dji-mic-2" && card.item.available === true));
    }
    await run(new Map([["rode-pro", 1], ["dji-mic-2", uncertain], ["dji-mic-1", 0]]), `Find an alternative to Rode Mic Pro for ${requestDateLabel}, pickup 10:00 and return 17:00`, "chat", "alternative");
    assert(narration.includes("Availability for alternatives to"), "an uncertain alternative search must not say no stock exists");
    assert(!narration.includes("We have no in-stock alternative"));
  }

  const fourKitAvailability = new Map([["rode-pro", 0], ["dji-mic-2", 0], ["dji-mic-1", 2]]);
  result = await run(fourKitAvailability, `4x mic kits for ${requestDateLabel}, pickup 10:00 and return 17:00`, "email");
  const djiOne = result.cards.find((card) => card.item.listingId === "dji-mic-1");
  assert(djiOne, "an available compatible kit must remain visible when the requested quantity exceeds one listing's stock");
  assert.equal(djiOne.item.availableUnits, 2, "the card must preserve the exact listing-unit availability count");
  assert.equal(djiOne.item.requestedMicKitCount, 4);
  assert(narration.includes("EXPLICIT MIC-KIT REQUEST: 4 complete microphone kits"));
  assert(narration.includes("short by 2"));
  const emailReply = formatGafferEmailReply("I found a possible option.", result.cards);
  assert(emailReply.includes("DJI Mic Wireless Kit with 2x Lavalier Microphones"), "email must include product options that otherwise exist only as Gaffer cards");
  assert(emailReply.includes("2 of 4 complete mic kits available; short by 2"));
  assert(narration.includes("EMAIL RESPONSE:"), "email narration must account for the deterministic inventory section");
  assert.equal(availabilityChecks.filter((id) => id === "dji-mic-1").length, 1, "rank and card rendering must reuse the same availability read");

  result = await run(new Map([["rode-pro", 1], ["dji-mic-2", 1], ["dji-mic-1", 1]]), `Please quote one DJI Mic 1 set for ${requestDateLabel}, pickup 10:00 and return 17:00`);
  assert(result.cards.some((card) => card.item.listingId === "dji-mic-1"), "the owner-verified first-generation offer must match an explicit DJI Mic 1 request even though its public title has no generation number");
  assert(narration.includes(`REQUESTED MICROPHONE MODELS AVAILABLE ${requestedDate}→${requestedDate}: ${listings[2].title}`), "the first-generation listing must appear in the named, date-checked option set");

  process.stdout.write("Gaffer multi-mic request, named model, and date/time availability checks passed.\n");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

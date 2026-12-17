const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");
const {
  deliveryBasketFingerprint,
  deliveryBasketMatchesFingerprint,
  gafferDeliveryCheckoutHref,
  gafferDeliveryCheckoutPrefill,
  isGafferDeliveryQuoteRequest,
  parseGafferDeliveryPostcode,
  requestedGafferDeliveryLeg,
  requestedGafferDeliveryLegFromHistory,
} = load("shared/gafferDeliveryQuote.ts");

assert.deepEqual(parseGafferDeliveryPostcode("Can you quote delivery to SW1A 1AA?"), { status: "valid", postcode: "SW1A 1AA" });
assert.deepEqual(parseGafferDeliveryPostcode("SW1A 1AA and W1A 1AA"), { status: "ambiguous" });
assert.equal(parseGafferDeliveryPostcode("deliver to postcode SW1A").status, "invalid");
assert.equal(parseGafferDeliveryPostcode("Can you deliver?").status, "missing");
assert.equal(requestedGafferDeliveryLeg("Please quote one-way delivery"), "one_way");
assert.equal(requestedGafferDeliveryLeg("Please quote delivery and collection"), "round_trip");
assert.equal(requestedGafferDeliveryLeg("Compare one-way delivery and delivery + collection"), undefined);
assert.equal(requestedGafferDeliveryLegFromHistory([
  { role: "user", content: "Can you quote one-way delivery?" },
  { role: "assistant", content: "Please send the full UK postcode." },
  { role: "user", content: "SW1A 1AA" },
]), "one_way", "postcode follow-up retains the renter's explicit delivery leg preference");
assert.equal(isGafferDeliveryQuoteRequest([{ role: "user", content: "Can you deliver the kit?" }]), true);
assert.equal(isGafferDeliveryQuoteRequest([{ role: "user", content: "How does delivery work?" }]), false);
assert.equal(isGafferDeliveryQuoteRequest([
  { role: "user", content: "Can you quote delivery?" },
  { role: "assistant", content: "I can quote delivery for the items in your basket. What’s the full UK postcode?" },
  { role: "user", content: "SW1A 1AA" },
]), true);
assert.equal(isGafferDeliveryQuoteRequest([{ role: "user", content: "SW1A 1AA" }]), false);
const prompt = { role: "assistant", content: "I can quote delivery for the items in your basket. What’s the full UK postcode?" };
const choiceChanged = [
  { role: "user", content: "Could you quote delivery and collection?" }, prompt,
  { role: "user", content: "Delivery only please" }, prompt,
  { role: "user", content: "My postcode is SW1A 1AA." },
];
assert.equal(isGafferDeliveryQuoteRequest(choiceChanged.slice(0, 3)), true, "A shorter delivery choice can continue the open quote");
assert.equal(isGafferDeliveryQuoteRequest(choiceChanged), true);
assert.equal(requestedGafferDeliveryLegFromHistory(choiceChanged), "one_way", "The postcode response uses the latest explicit delivery-only choice");
assert.equal(requestedGafferDeliveryLegFromHistory([...choiceChanged, {role:"user",content:"Can you quote delivery to W1A 1AA?"}]), undefined, "A new independent ask does not inherit the previous route");
assert.equal(requestedGafferDeliveryLegFromHistory([...choiceChanged, {role:"user",content:"Compare one-way delivery and delivery + collection"}]), undefined, "A comparison does not revive an older selection");
assert.equal(isGafferDeliveryQuoteRequest([...choiceChanged, {role:"assistant",content:"Here’s the quote"}, {role:"user",content:"W1A 1AA"}]), false, "A fulfilled postcode prompt does not capture an unrelated later postcode");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"I can go to the studio in W1A 1AA tomorrow"}]), false, "An address mentioned in another topic cannot become a delivery quote");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"SW1A"}]), true, "An incomplete postcode still receives recovery guidance");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"My postcode is SW1A 1A"}]), true, "A labelled mistyped postcode still receives recovery guidance");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"12 Berkeley Street, London W1J 8DT"}]), true, "A plain UK street address can answer an open postcode prompt");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"Flat 3, 12 Berkeley Street, London W1J 8DT"}]), true, "A residential address can include a flat");
assert.equal(isGafferDeliveryQuoteRequest([prompt, {role:"user",content:"The invoice says 12 Berkeley Street, London W1J 8DT"}]), false, "Unrelated discussion of an address does not continue the quote");
assert.equal(isGafferDeliveryQuoteRequest([{role:"user",content:"Flat 3, 12 Berkeley Street, London W1J 8DT"}]), false, "A street address alone does not start a delivery quote");
const basketLines = [{ listingId: "camera", start: "2035-11-20", end: "2035-11-21", pickupTime: "10:00", returnTime: "17:00" }];
const fingerprint = deliveryBasketFingerprint(basketLines);
assert.equal(deliveryBasketMatchesFingerprint(fingerprint, [...basketLines]), true);
assert.equal(deliveryBasketMatchesFingerprint(fingerprint, [...basketLines, { ...basketLines[0], listingId: "lens" }]), false);
assert.equal(gafferDeliveryCheckoutHref("one_way", "SW1A 1AA"), "/checkout?deliveryLegs=one_way&deliveryPostcode=SW1A1AA");
assert.deepEqual(gafferDeliveryCheckoutPrefill("?deliveryLegs=one_way&deliveryPostcode=SW1A1AA"), { legs: "one_way", postcode: "SW1A1AA" });
assert.deepEqual(gafferDeliveryCheckoutPrefill("?deliveryLegs=round_trip&deliveryPostcode=SW1A1AA"), { legs: "round_trip", postcode: "SW1A1AA" });
assert.equal(gafferDeliveryCheckoutPrefill("?deliveryLegs=one_way&deliveryLegs=round_trip&deliveryPostcode=SW1A1AA"), null);
assert.equal(gafferDeliveryCheckoutPrefill("?deliveryLegs=one_way&deliveryPostcode=not-a-postcode"), null);

for (const [alias, file] of Object.entries({
  "@/lib/pricing": "src/lib/pricing.ts",
  "@/lib/membership": "src/lib/membership.ts",
  "@/lib/dates": "src/lib/dates.ts",
  "@/lib/mount": "src/lib/mount.ts",
  "@/lib/compat": "src/lib/compat.ts",
  "@/lib/kitRank": "src/lib/kitRank.ts",
  "@/lib/site": "src/lib/site.ts",
})) setMock(alias, load(file));

const camera = {
  _id: "listing-camera", title: "Sony FX3 camera", slug: "sony-fx3-camera",
  image: "/photos/sony-fx3.webp", itemType: "camera-body", inventoryFacts: { owned: true },
};
let actionCalls = [];
let queryCalls = [];
let catalogRows = [camera];
let actionResult;
setMock("convex/browser", { ConvexHttpClient: class {
  async query(name, args) {
    queryCalls.push({ name, args });
    if (name === "settings.get") return { openingHours: "09:00–18:00", deliveryMaxKm: 30, deliveryTimedTripPricing: true };
    if (name === "catalog.listingsByIds") return catalogRows.filter(item => args.ids.includes(item._id));
    throw new Error(`Unexpected delivery quote query ${name}`);
  }
  async action(name, args) {
    actionCalls.push({ name, args });
    if (name !== "delivery.quote") throw new Error(`Unexpected action ${name}`);
    const timed = args.groups.every(group => Array.isArray(group.itemClocks) && group.itemClocks.length === group.listingIds.length && group.itemClocks.every(clock => clock.pickupTime && clock.returnTime));
    return actionResult ?? {
      ok: true,
      fee: 22,
      deliveryLegs: args.deliveryLegs,
      ...(timed ? { pricingVersion: "timed-trips-v1" } : {}),
      vehicleLabel: "Small car courier",
      groups: args.groups.map(group => ({ start: group.start, end: group.end, fee: 22, oneWayFee: 11, roundTripFee: 22 })),
    };
  }
} });
setMock("@/lib/ai", { generateBotObject: async () => { throw new Error("Delivery quotes must not depend on AI generation"); } });
delete process.env.OPENROUTER_API_KEY;
const { handleChat } = load("src/lib/gaffer.ts");

const futureCart = [{
  listingId: camera._id, title: camera.title, slug: camera.slug,
  start: "2035-11-20", end: "2035-11-21", pickupTime: "10:00", returnTime: "17:00",
}];
const directAsk = (content, cart = futureCart) => handleChat({ messages: [{ role: "user", content }], cart });

(async () => {
  actionCalls = []; queryCalls = [];
  const photoHelp = await directAsk("Which profile photo file can I upload at checkout?", []);
  assert.match(photoHelp.reply, /JPG, PNG, WebP.*25 MB/);
  assert(photoHelp.reply.includes("[Open checkout](/checkout)"));
  const phoneHelp = await directAsk("Why won’t checkout accept my phone number?", []);
  assert.match(phoneHelp.reply, /7–15 digits/);
  assert(phoneHelp.reply.includes("[Open checkout](/checkout)"));
  const unavailableHelp = await directAsk("Checkout says my Sony FX3 cannot be included in this booking. What can I do?", []);
  assert.match(unavailableHelp.reply, /See alternatives.*only that item/s);
  assert(unavailableHelp.reply.includes("[Open basket](/cart)"));
  assert.deepEqual(unavailableHelp.cards, []);
  const invoiceHelp = await directAsk("Where can I download my rental invoice?", []);
  assert(invoiceHelp.reply.includes("[Open invoices](/account#invoices)"));
  assert.match(invoiceHelp.reply, /Sign in with the email you used to book/);
  const missingInvoice = await directAsk("I haven't received my invoice", []);
  assert(missingInvoice.reply.includes("[Open invoices](/account#invoices)"));
  assert.doesNotMatch(missingInvoice.reply, /invoice (?:is ready|has been issued)|email was sent/i);
  assert.deepEqual(actionCalls, []);
  assert.deepEqual(queryCalls, []);
  let result = await directAsk("Can you quote delivery for this kit?");
  assert.match(result.reply, /full UK postcode/i, "missing postcode gets one concise next step");
  assert.equal(actionCalls.length, 0, "no quote action runs without a postcode");
  assert.equal(queryCalls.length, 0, "missing inputs do not query private or catalogue context");

  result = await directAsk("Can you quote delivery?", []);
  assert.match(result.reply, /Add the equipment and rental dates/);
  assert.equal(actionCalls.length, 0, "an empty basket never reaches the quote calculator");

  result = await directAsk("Can you quote delivery to postcode SW1A?");
  assert.match(result.reply, /full UK postcode/i);
  assert.equal(actionCalls.length, 0, "malformed postcode never reaches the quote calculator");

  result = await directAsk("Can you quote delivery to SW1A 1AA and W1A 1AA?");
  assert.match(result.reply, /one delivery postcode/i);
  assert.equal(actionCalls.length, 0, "ambiguous postcode never reaches the quote calculator");
  for (const [invalid, correction] of [
    ["Can you quote one-way delivery to postcode SW1A?", "Sorry, SW1A 1AA"],
    ["Can you quote one-way delivery to SW1A 1AA and W1A 1AA?", "Use SW1A 1AA please."],
  ]) {
    const invalidReply = await directAsk(invalid);
    result = await handleChat({ messages: [
      { role: "user", content: invalid }, { role: "assistant", content: invalidReply.reply },
      { role: "user", content: correction },
    ], cart: futureCart });
    assert.equal(result.deliveryQuote?.postcode, "SW1A 1AA", "A corrected postcode resumes the delivery quote");
    assert.equal(actionCalls.at(-1)?.args.deliveryLegs, "one_way");
    const recovery = [{ role: "user", content: invalid }, { role: "assistant", content: invalidReply.reply }];
    assert.equal(isGafferDeliveryQuoteRequest([...recovery, { role: "user", content: "SW1A 1AA is printed on the invoice" }]), false);
    assert.equal(isGafferDeliveryQuoteRequest([...recovery, { role: "owner", content: "The team can help with other questions." }, { role: "user", content: correction }]), false);
  }
  actionCalls = [];

  result = await directAsk("Can you quote delivery to SW1A 1AA?", [{ ...futureCart[0], start: "2035-02-31" }]);
  assert.match(result.reply, /basket dates need a fresh check/i);
  assert.equal(actionCalls.length, 0, "invalid dates never reach the quote calculator");

  catalogRows = [];
  result = await directAsk("Can you quote delivery to SW1A 1AA?");
  assert.match(result.reply, /listings? has changed/i);
  assert.equal(actionCalls.length, 0, "stale listing IDs never reach the quote calculator");

  catalogRows = [camera];
  actionCalls = []; queryCalls = [];
  result = await handleChat({ messages: [
    { role: "user", content: "Can you quote one-way delivery?" },
    { role: "assistant", content: "I can quote delivery for the items in your basket. What’s the full UK postcode? I’ll show one-way and delivery + collection prices." },
    { role: "user", content: "SW1A 1AA" },
  ], cart: futureCart });
  assert.equal(actionCalls.length, 1, "valid postcode follow-up invokes checkout’s authoritative quote exactly once");
  const sent = actionCalls[0].args;
  assert.equal(sent.postcode, "SW1A 1AA");
  assert.equal(sent.deliveryLegs, "one_way", "clear one-way preference is carried into the read-only preview");
  assert.deepEqual(sent.groups, [{ start: Date.parse("2035-11-20T00:00:00Z"), end: Date.parse("2035-11-21T00:00:00Z"), listingIds: [camera._id], itemClocks: [{ pickupTime: "10:00", returnTime: "17:00" }] }]);
  assert.equal(result.deliveryQuote.oneWayTotal, 11);
  assert.equal(result.deliveryQuote.roundTripTotal, 22);
  assert.equal(result.deliveryQuote.postcode, "SW1A 1AA");
  assert.equal(result.deliveryQuote.timedPricing, true);
  assert.equal(result.deliveryQuote.items[0].title, camera.title);
  assert.equal(result.deliveryQuote.items[0].image, camera.image);
  assert.equal(result.deliveryQuote.items[0].pickupTime, "10:00");
  assert.equal(result.deliveryQuote.items[0].returnTime, "17:00");
  assert.match(result.reply, /Nothing has been reserved/);
  assert.equal(result.cards.length, 0);

  actionCalls = [];
  result = await handleChat({ messages: choiceChanged, cart: futureCart });
  assert.equal(actionCalls.length, 1, "The changed preference uses the existing checkout pricing action once");
  assert.equal(actionCalls[0].args.deliveryLegs, "one_way");
  assert.equal(result.deliveryQuote.preferredLeg, "one_way");

  actionCalls = [];
  result = await handleChat({ messages: [
    { role: "user", content: "Could you quote one-way delivery?" }, prompt,
    { role: "user", content: "Flat 3, 12 Berkeley Street, London W1J 8DT" },
  ], cart: futureCart });
  assert.equal(actionCalls.length, 1, "An address response invokes the authoritative calculator once");
  assert.equal(actionCalls[0].args.postcode, "W1J 8DT");
  assert.equal(actionCalls[0].args.deliveryLegs, "one_way");
  assert.equal(result.deliveryQuote.postcode, "W1J 8DT");
  assert.doesNotMatch(JSON.stringify(result), /Berkeley Street|Flat 3/, "The quoted card carries only the required postcode");

  const completedQuote = [
    { role: "user", content: "Could you quote one-way delivery to W1J 8DT?" },
    { role: "assistant", content: result.reply },
  ];
  assert.equal(isGafferDeliveryQuoteRequest([...completedQuote, {role:"user",content:"EC1A 1BB"}]), false, "A bare postcode after a delivery quote is not enough to start a new one");
  assert.equal(isGafferDeliveryQuoteRequest([...completedQuote, {role:"user",content:"I paid the invoice from EC1A 1BB."}]), false, "Unrelated postcode discussion cannot revise an estimate");
  actionCalls = [];
  result = await handleChat({ messages: [...completedQuote, {role:"user",content:"Actually, use EC1A 1BB."}], cart:futureCart });
  assert.equal(actionCalls.length, 1, "An explicit correction after an estimate requests a fresh quote exactly once");
  assert.equal(actionCalls[0].args.postcode, "EC1A 1BB");
  assert.equal(actionCalls[0].args.deliveryLegs, "one_way");
  assert.equal(result.deliveryQuote.postcode, "EC1A 1BB");
  actionCalls = [];
  result = await handleChat({ messages: [...completedQuote, {role:"user",content:"Delivery and collection instead please."}], cart:futureCart });
  assert.equal(actionCalls.length, 1, "A clear delivery option change uses the preceding quote’s postcode");
  assert.equal(actionCalls[0].args.postcode, "W1J 8DT");
  assert.equal(actionCalls[0].args.deliveryLegs, "round_trip");
  assert.equal(result.deliveryQuote.preferredLeg, "round_trip");
  actionCalls = [];
  result = await handleChat({ messages: [
    completedQuote[0], {role:"assistant",content:"Here’s a delivery price preview for your basket. Choose one option to continue to checkout, where we’ll recheck the full address, stock and exact times. Nothing has been reserved."},
    {role:"user",content:"Delivery and collection instead please."},
  ], cart:futureCart });
  assert.equal(actionCalls.length, 1, "A still-open legacy quote can use the postcode from the preceding user message");
  assert.equal(actionCalls[0].args.postcode, "W1J 8DT");
  assert.equal(actionCalls[0].args.deliveryLegs, "round_trip");

  actionCalls = [];
  actionResult = { ok: false, reason: "That postcode is outside our 30km delivery range. Please choose pickup." };
  result = await directAsk("Can you quote delivery to NW1 2DB?");
  assert.match(result.reply, /outside our 30km delivery range/i);
  assert.equal(result.deliveryQuote, undefined, "unavailable postcodes cannot produce a priced card");
  assert.equal(actionCalls.length, 1);

  actionCalls = [];
  actionResult = undefined;
  const timedLine = { ...futureCart[0] };
  result = await directAsk("Can you quote delivery and collection to SW1A 1AA?", [{ ...timedLine, pickupTime: undefined, returnTime: undefined }]);
  assert.equal(actionCalls.length, 1);
  assert.equal(actionCalls[0].args.groups[0].itemClocks.length, 1, "checkout-style timed pricing passes the per-line clock placeholder array");
  assert.deepEqual(actionCalls[0].args.groups[0].itemClocks[0], {}, "missing exact times remain absent, never guessed");
  assert.equal(result.deliveryQuote.timedPricing, false, "date-only quote is labelled as a preview, not exact-time pricing");

  const firstGroup = sent.groups[0];
  actionResult = {
    ok: true,
    groups: [{ start: firstGroup.start, end: firstGroup.end + 86_400_000, oneWayFee: 11, roundTripFee: 22 }],
  };
  result = await directAsk("Can you quote delivery to SW1A 1AA?");
  assert.equal(result.deliveryQuote, undefined, "a quote for a different rental period cannot produce a priced card");
  assert.match(result.reply, /get a fresh price in checkout/i);

  const nextCartLine = { ...futureCart[0], start: "2035-11-22", end: "2035-11-23" };
  actionResult = {
    ok: true,
    groups: [futureCart[0], nextCartLine].map(line => ({
      start: Date.parse(line.start), end: Date.parse(line.end), oneWayFee: 11, roundTripFee: Number.MAX_SAFE_INTEGER,
    })),
  };
  result = await directAsk("Can you quote delivery to SW1A 1AA?", [...futureCart, nextCartLine]);
  assert.equal(result.deliveryQuote, undefined, "an unrepresentable total cannot produce a priced card");
  assert.match(result.reply, /get a fresh price in checkout/i);

  console.log("PASS Gaffer delivery quote: missing inputs, invalid/ambiguous postcodes, stale items, exact checkout calculator args, route choice, real listing image, and preview-only boundary");
})().catch(error => { console.error(error); process.exitCode = 1; });

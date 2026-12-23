const assert = require("node:assert/strict");
const { load, put, tables, setMock, db: rentalDb } = require("./lib/rentalTestHarness.cjs");
const { gafferCatalogIntent } = load("convex/lib/gafferCatalogIntent.ts");
const { lookup } = load("convex/gafferCatalogue.ts");
for(const text of ['How much did I pay for my Sony FX3?', 'How much did the camera in my booking cost?', 'What did my lens rental cost?'])assert.equal(gafferCatalogIntent(text),null,`A historical personal price is not a catalogue quote: ${text}`);
assert.deepEqual(gafferCatalogIntent('How much is a Sony FX3 to rent?'),{search:'fx3'},'A new quote still looks up current catalogue prices');
assert.deepEqual(gafferCatalogIntent("Please replace the Sony FX3 with the Sony FX6"), { search: "fx6" }, "replacements must look up the requested new model, never the removed model");
assert.deepEqual(gafferCatalogIntent("Swap FX3 for FX6 please"), { search: "fx6" });
assert.deepEqual(gafferCatalogIntent("Can I rent the FX6 instead of the FX3?"), { search: "fx6" }, "the model before instead-of remains the requested one");
assert.deepEqual(gafferCatalogIntent("FX6 instead of FX3"), { search: "fx6" }, "a concise replacement follow-up needs no extra question verb");
assert.deepEqual(gafferCatalogIntent("Is the FX3 available? I am comparing it with the FX6"), { search: "fx3" }, "comparisons must not become replacement requests");
assert.equal(gafferCatalogIntent("Replace the Sony FX3 with a camera"), null, "an unspecified replacement must not resurrect the removed model or infer a brand");
assert.equal(gafferCatalogIntent("Replace the Sony FX3 with a camera; I own an FX6"), null, "a later unrelated model is not a specified replacement");
let modelOptions;
let modelReply = "The Sony FX3 is in our catalogue; please check dates on the gear page.";
setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
setMock("ai", { generateObject: async options => { modelOptions = options; return { object: { reply: modelReply, handoff: false, offerCredit: false, offerHuman: false, resolved: false } }; } });
const { gafferReply } = load("convex/gaffer.ts");

(async () => {
  const db = { query(table) { let rows = [...(tables.get(table) ?? [])]; const range = { search(key, value) { rows = rows.filter(row => String(key === "copyReview.sourceTitle" ? row.copyReview?.sourceTitle ?? "" : row[key] ?? "").toLowerCase().includes(value.toLowerCase())); return range; }, eq(key, value) { rows = rows.filter(row => row[key] === value); return range; } }; const query = { withSearchIndex(name, fn) { assert(["search_title", "search_source_title"].includes(name), "Candidates are read using title indexes"); fn(range); return query; }, withIndex(_name, fn) { fn(range); return query; }, order() { return query; }, async take(limit) { assert.equal(limit, 40, "Candidate reads stay bounded"); return rows.slice(0, limit); } }; return query; } };
  assert.deepEqual(gafferCatalogIntent("Do you have an FX3 camera to hire?"), { category: "Cameras", search: "fx3" });
  assert.deepEqual(gafferCatalogIntent("Do you have a Sony FX3 camera to hire?"), { category: "Cameras", search: "fx3" }, "Specific model beats the preceding brand");
  assert.deepEqual(gafferCatalogIntent("How much is the Sony FX3?"), { search: "fx3" }, "Natural price questions trigger a live catalogue lookup");
  assert.deepEqual(gafferCatalogIntent("What RED cameras do you have?"), { category: "Cameras", search: "red" }, "RED camera queries must not return the entire camera category");
  assert.deepEqual(gafferCatalogIntent("What red lights do you have?"), { category: "Lighting" }, "A colour must not become a camera-brand search");
  assert.deepEqual(gafferCatalogIntent("What lights do you rent?"), { category: "Lighting" });
  assert.deepEqual(gafferCatalogIntent("Can you recommend lenses for my Sony FX3 camera?"), { category: "Lenses" }, "the existing camera is compatibility context, not the requested category or lens brand");
  assert.deepEqual(gafferCatalogIntent("What camera lenses do you recommend?"), { category: "Lenses" }, "camera modifies lenses rather than changing the requested category");
  assert.deepEqual(gafferCatalogIntent("What Sony lenses do you recommend for my camera?"), { category: "Lenses", search: "sony" }, "a brand on the requested product still narrows the catalogue");
  assert.deepEqual(gafferCatalogIntent("What lenses fit my RED Komodo?"), { category: "Lenses" }, "a camera model used as compatibility context must not filter out lens listings");
  assert.deepEqual(gafferCatalogIntent("What RED lenses fit my Sony FX3?"), { category: "Lenses", search: "red" }, "the requested lens brand is retained while the camera model is compatibility context");
  assert.deepEqual(gafferCatalogIntent("What Sony lenses do you recommend for my FX3?"), { category: "Lenses", search: "sony" }, "a camera model in the compatibility context must not discard the requested lens brand");
  assert.deepEqual(gafferCatalogIntent("Can you suggest a gimbal compatible with the Sony FX3?"), { category: "Stabilizers" }, "the camera model must not filter out stabilizers");
  assert.deepEqual(gafferCatalogIntent("And the FX6?"), { search: "fx6" }, "a concise alternative question must trigger a fresh catalogue lookup");
  assert.deepEqual(gafferCatalogIntent("And the Sony FX6 please"), { search: "fx6" }, "ordinary unpunctuated follow-ups must trigger a fresh lookup");
  assert.deepEqual(gafferCatalogIntent("And some lenses please"), { category: "Lenses" }, "an unpunctuated category follow-up needs a fresh lookup too");
  assert.deepEqual(gafferCatalogIntent("or lighting"), { category: "Lighting" });
  assert.equal(gafferCatalogIntent("And the lenses are damaged"), null, "equipment faults must not become catalogue enquiries");
  assert.equal(gafferCatalogIntent("And the FX6 isn't working"), null, "a model-specific fault is not a catalogue enquiry");
  assert.deepEqual(gafferCatalogIntent("Sony FX3 instead?"), { search: "fx3" });
  assert.equal(gafferCatalogIntent("And the camera isn't working"), null, "a fault is not a catalogue question");
  assert.equal(gafferCatalogIntent("My camera isn't working"), null, "A fault report does not trigger a catalogue lookup");
  assert.equal(gafferCatalogIntent("What is my refund status?"), null);
  put("listings", { _id: "listing", active: true, title: "Sony FX3 camera", category: "Cameras", slug: "sony-fx3", components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 48 }, gallery: ["https://images.example/sony-fx3.jpg"] });
  put("listings", { active: true, title: "Sony FX3 missing stock mapping", category: "Cameras", slug: "fx3-unmapped", stockMappingStatus: "pending", components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 1 } });
  put("listings", { active: true, title: "Sony FX3 unowned", category: "Cameras", slug: "fx3-unowned", inventoryFacts: { owned: false }, components: [{ inventoryUnitId: "unit", qty: 1 }] });
  put("listings", { active: true, title: "Sony FX3 display", category: "Cameras", slug: "fx3-display", suppressed: true, components: [{ inventoryUnitId: "unit", qty: 1 }] });
  put("listings", { active: false, title: "Sony FX3 inactive", category: "Cameras", slug: "fx3-inactive", components: [{ inventoryUnitId: "unit", qty: 1 }] });
  put("listings", { active: true, title: "Sony FX3 without components", category: "Cameras", slug: "fx3-unmapped-components", components: [] });
  const result = await lookup.handler({ db }, { category: "Cameras", search: "fx3" });
  assert.deepEqual(result, { listings: [{ listingId: "listing", title: "Sony FX3 camera", slug: "sony-fx3", category: "Cameras", daily: 48, pricing: { daily: 48 }, heroImage: "https://images.example/sony-fx3.jpg", imageSources: ["https://images.example/sony-fx3.jpg"] }], availability: "unchecked" });
  const categoryResult = await lookup.handler({ db }, { category: "Cameras" });
  assert.equal(categoryResult.listings.length, 1, "Category browsing excludes non-rentable rows");
  put("listings", { _id: "fx30", active: true, title: "Sony FX30 camera", category: "Cameras", slug: "sony-fx30", marketingOnlySource: "admin", marketingOnly: false, components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 40 } });
  put("listings", { _id: "fx6-comparison", active: true, title: "Sony FX6 camera (similar to FX3)", category: "Cameras", slug: "sony-fx6", marketingOnlySource: "admin", marketingOnly: false, components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 70 } });
  assert.deepEqual((await lookup.handler({ db }, { search: "fx3" })).listings.map(item => item.listingId), ["listing"], "specific searches must not offer a different model or a comparison as the requested item");
  assert.deepEqual((await lookup.handler({ db }, { search: "fx30" })).listings.map(item => item.listingId), ["fx30"], "a separately requested alternative remains discoverable under its own identity");
  assert.deepEqual((await lookup.handler({ db }, { category: "Cameras" })).listings.map(item => item.listingId), ["listing", "fx30", "fx6-comparison"], "browsing alternatives by category is unchanged");
  assert.equal((await lookup.handler({ db }, { search: "nonexistent" })).listings.length, 0);
  const aliasListing = put("listings", { _id: "fx6-reviewed", active: true, title: "Sony FX-6 Cinema Camera", copyReview: { sourceTitle: "Sony FX6 Studio Package | Search tags: canon venice classicfixture" }, category: "Cameras", slug: "sony-fx6-reviewed", marketingOnlySource: "admin", marketingOnly: false, components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 70 } });
  put("listings", { _id: "fx6-keyword-only", active: true, title: "Sony FX3 Camera | Search tags: FX6 Venice Canon", category: "Cameras", slug: "sony-fx3-keywords", marketingOnlySource: "admin", marketingOnly: false, components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 48 } });
  put("listings", { _id: "fx6-open-comparison", active: true, title: "Sony A7 III Camera like the FX6", category: "Cameras", slug: "sony-a7-fx6-comparison", marketingOnlySource: "admin", marketingOnly: false, components: [{ inventoryUnitId: "unit", qty: 1 }], pricing: { daily: 48 } });
  const aliasResult = await lookup.handler({ db }, { category: "Cameras", search: "fx6" });
  assert.deepEqual(aliasResult.listings.map(item => item.listingId), ["fx6-comparison", aliasListing._id], "FX-6 is found from an alias index candidate whose canonical model also verifies FX6");
  assert.equal(aliasResult.listings[1].title, aliasListing.title, "The offer shows the reviewed title rather than the matched alias");
  for (const search of ["canon", "venice", "classicfixture"]) {
    assert.deepEqual((await lookup.handler({ db }, { search })).listings, [], "Only the current title can prove a requested brand or model");
  }
  const verifiedListing = tables.get("listings").find(row => row._id === "listing");
  verifiedListing.inventoryFacts = { version: 1, owned: true, reviewRequired: false, contents: ["FX3 body", "Battery"], optionalContents: [] };
  const verifiedResult = await lookup.handler({ db }, { category: "Cameras", search: "fx3" });
  assert.deepEqual(verifiedResult.listings[0].verifiedContents, ["FX3 body", "Battery"]);
  verifiedListing.inventoryFacts.reviewRequired = true;
  assert.equal((await lookup.handler({ db }, { category: "Cameras", search: "fx3" })).listings[0].verifiedContents, undefined, "unreviewed packing details must never be presented as verified");
  verifiedListing.pricing.daily = 57.67;
  assert.equal((await lookup.handler({ db }, { category: "Cameras", search: "fx3" })).listings[0].daily, 58, "the displayed one-day rate uses the same whole-pound price as checkout");
  verifiedListing.pricing.daily = 1e308;
  assert.equal((await lookup.handler({ db }, { category: "Cameras", search: "fx3" })).listings[0].daily, null, "a rate that cannot be represented in pence must not become a public price");
  verifiedListing.pricing.daily = 48;
  verifiedListing.minimumRentalDays = 3;
  assert.equal((await lookup.handler({ db }, { search: "fx3" })).listings[0].minimumRentalDays, 3, "the real catalogue lookup passes the listing minimum to Gaffer");
  verifiedListing.minimumRentalDays = 0;
  assert.equal((await lookup.handler({ db }, { search: "fx3" })).listings[0].minimumRentalDays, 0, "invalid configured minima must reach the quote guard");
  delete verifiedListing.minimumRentalDays;
  const start = Date.UTC(2030, 0, 1);
  const facts = { escalated: false, latestRenterId: "message", gafferGeneration: 0, messages: [{ sender: "renter", text: "Do you have an FX3 camera to hire for my booking?" }], booking: { summary: "Sony FX3", dates: "2030-01-01 → 2030-01-01", status: "confirmed", fulfilment: "pickup", pickupTime: "09:00", returnTime: "17:00", verification: { status: "verified" } }, catalogueWindow: { start, end: start, pickupTime: "09:00", returnTime: "17:00" }, accountRentals: [], accountCredit: {}, checkoutUi: {}, hours: "09:00–22:00", hoursVerified: true, holidayHours: null, location: null };
  const calls = [];
  let memberAccount = null;
  let stockResult = { available: 1, owned: 1 };
  let alternativeResult = { listings: [], availability: "unchecked" };
  let plannerContext = null;
  let catalogueLookupUnavailable = false;
  const ctx = { runQuery: async (ref, args) => { calls.push({ ref, args }); if (ref === "chat._gafferContext") return facts; if (ref === "chat._gafferRentalPlannerContext") return plannerContext; if (ref === "chat._gafferRentalBenefitAccount") return memberAccount; if (ref === "gafferCatalogue.lookup") { if (catalogueLookupUnavailable) throw Error("Temporary catalogue failure"); return args.search === "fx6" ? alternativeResult : result; } if (args?.listingId === "listing" || args?.listingId === "alternative") return stockResult; throw Error("Unexpected query"); }, runMutation: async (ref, args) => { calls.push({ ref, args }); return true; }, scheduler: { runAfter: async () => {} } };
  const savedActionBooking = facts.booking, savedActionMessages = facts.messages, savedReplyEvidence = facts.replyEvidence;
  facts.booking = { ...facts.booking, stage: "confirmed" };
  facts.replyEvidence = "fixture-booking-evidence";
  facts.messages = [{ sender: "renter", text: "Can I swap the battery in my rental?" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const itemChangePost = calls.find(call => call.ref === "chat._postBot");
  assert.deepEqual(itemChangePost?.args.meta?.renterAction, { kind: "items" }, "a clear accessory swap opens the secure item-change request UI");
  assert.equal(itemChangePost?.args.replyEvidence, "fixture-booking-evidence", "the item-change action stays bound to the selected rental snapshot");
  assert.match(itemChangePost?.args.text ?? "", /team will review it\. Nothing has changed yet/i, "item changes are offered as a review request, not claimed as applied");
  assert(!calls.some(call => call.ref === "rentalExtensions.gafferPreview"), "an accessory swap is not misclassified as a rental extension");
  const bookingBeforeAdditionClarification = JSON.stringify(facts.booking);
  facts.messages = [{ sender: "renter", text: "Can I add a battery for a day?" }];
  calls.length = 0;
  const modelOptionsBeforeAdditionClarification = modelOptions;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const additionClarification = calls.find(call => call.ref === "chat._postBot");
  assert.match(additionClarification?.args.text ?? "", /which battery model and which rental day/i, "an addition without a listing or exact day asks for the missing details");
  assert.match(additionClarification?.args.text ?? "", /can.t confirm availability or price/i, "the chat does not invent an addition quote or stock result");
  assert.match(additionClarification?.args.text ?? "", /team must review and confirm/i, "any equipment addition remains subject to team review");
  assert.equal(additionClarification?.args.meta?.renterAction, undefined, "an addition does not open the replacement-only booked-item form");
  assert.equal(additionClarification?.args.replyEvidence, "fixture-booking-evidence", "the clarification remains scoped to the selected booking snapshot");
  assert.deepEqual(calls.map(call => call.ref), ["chat._gafferContext", "chat._postBot"], "the clarification performs no stock, extension, payment or booking mutation operation");
  assert.equal(JSON.stringify(facts.booking), bookingBeforeAdditionClarification, "asking for addition details leaves the booking unchanged");
  assert.equal(modelOptions, modelOptionsBeforeAdditionClarification, "the request is handled without a free-form model answer");
  facts.booking = { ...facts.booking, lineItemsComplete: true, items: [{ start: "2030-01-01", end: "2030-01-01" }] };
  for (const messages of [
    [{ sender: "renter", text: "Can I add a Sony FX3 camera for 2030-01-01?" }],
    [{ sender: "renter", text: "Can I add a camera?" }, { sender: "bot", text: "Which item and which rental day do you mean?" }, { sender: "renter", text: "Sony FX3 camera for 2030-01-01 please" }],
    [{ sender: "renter", text: "Can I add a Sony FX3 camera?" }, { sender: "bot", text: "Which rental date do you need it for?" }, { sender: "renter", text: "2030-01-01" }],
    [{ sender: "renter", text: "Can I add a Sony FX3 camera for 2030-01-02?" }, { sender: "bot", text: "I couldn’t match that date to your current rental." }, { sender: "renter", text: "On 2030-01-01 please" }],
  ]) {
    facts.messages = messages;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    const post = calls.find(call => call.ref === "chat._postBot")?.args;
    assert.deepEqual(calls.map(call => call.ref), ["chat._gafferContext", "gafferCatalogue.lookup", "chat._postBot"]);
    assert.deepEqual(calls[1].args, { search: "fx3", category: "Cameras" }, "the requested product category stays on the strict catalogue lookup");
    assert.deepEqual(post?.meta?.catalogueItems, [{ listingId: "listing", title: "Sony FX3 camera", slug: "sony-fx3", category: "Cameras", imageSources: ["https://images.example/sony-fx3.jpg"], availability: "unchecked", additionEnquiryDate: start }]);
    assert.equal(post?.replyEvidence, "fixture-booking-evidence");
    assert.match(post.text, /team will check stock and price before confirming/i);
    assert.equal(post.meta.renterAction, undefined, "an equipment addition never opens the replacement form");
  }
  facts.messages = [{ sender:"renter", text:"Can I add a Sony FX3 camera for 2030-01-01?" }];
  catalogueLookupUnavailable = true;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId:"account", bookingId:"booking", messageId:"message" });
  const failedLookup = calls.at(-1).args;
  assert.match(failedLookup.text,/couldn’t check the catalogue.*try again/i);
  assert.doesNotMatch(failedLookup.text,/couldn’t find an exact listing/i);
  assert.equal(failedLookup.meta?.catalogueItems,undefined);
  catalogueLookupUnavailable = false;
  facts.messages.push({sender:"bot",text:failedLookup.text},{sender:"renter",text:"Try again please"});
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId:"account", bookingId:"booking", messageId:"message" });
  assert.deepEqual(calls.map(call=>call.ref),["chat._gafferContext","gafferCatalogue.lookup","chat._postBot"]);
  assert.equal(calls.at(-1).args.meta?.catalogueItems?.[0]?.additionEnquiryDate,start);
  facts.messages.splice(2,0,{sender:"owner",text:"I’ll look at your rental now."});
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId:"account", bookingId:"booking", messageId:"message" });
  assert(!calls.some(call=>call.ref === "gafferCatalogue.lookup"),"staff interruption ends catalogue retry context");
  for (const [question, answer] of [
    ["Can I add a Sony FX3 camera?", /^Which rental date do you need it for/i],
    ["Can I add a Sony FX3 camera for 2030-01-02?", /date to your current rental/i],
    ["Can I add two Sony FX3 cameras for 2030-01-01?", /which item and which rental day/i],
    ["Can I add a Sony FX3 camera for 2030-02-30?", /which rental date/i],
  ]) {
    facts.messages = [{ sender: "renter", text: question }];
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert.deepEqual(calls.map(call => call.ref), ["chat._gafferContext", "chat._postBot"]);
    assert.match(calls.at(-1).args.text, answer);
    assert.equal(calls.at(-1).args.meta, undefined);
  }
  for (const [prior, followUp, interrupt] of [
    ["Can I add two Sony FX3 cameras?", "2030-01-01", false],
    ["Can I add a Sony FX3 camera?", "2030-01-01", true],
    ["Can I add a Sony FX3 camera?", "For 2030-01-01 or 2030-01-02", false],
  ]) {
    facts.messages = [{ sender: "renter", text: prior }, { sender: "bot", text: "Which rental date do you need it for?" },
      ...(interrupt ? [{ sender: "owner", text: "I’m helping with this rental now." }] : []), { sender: "renter", text: followUp }];
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "interrupted context, quantities and multiple dates must not create an equipment enquiry");
    assert.equal(calls.find(call => call.ref === "chat._postBot")?.args.meta?.catalogueItems, undefined);
  }
  facts.booking = savedActionBooking; facts.messages = savedActionMessages;
  if (savedReplyEvidence === undefined) delete facts.replyEvidence; else facts.replyEvidence = savedReplyEvidence;
  calls.length = 0;
  const oldKey = process.env.OPENROUTER_API_KEY;
  facts.accountCredit = { status: "unavailable", currency: "GBP" };
  facts.messages = [{ sender: "renter", text: "What is my account credit balance?" }];
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /can.t confirm.*credit balance/i, "Gaffer must not invent an unavailable credit balance");
  facts.accountCredit = { available: 12.5, refundAvailable: 5, earnedAvailable: 7.5, currency: "GBP" };
  facts.replyEvidence = "fixture-account-credit-proof";
  process.env.OPENROUTER_API_KEY = "synthetic";
  modelReply = "You have £99.00 in account credit.";
  const priorCreditModelOptions = modelOptions;
  for (const [question, bookingId] of [["What is my account credit balance?", undefined], ["How much account credit do we have left?", "booking"], ["Could you check my credit please?", "booking"]]) {
    calls.length = 0;
    facts.messages = [{ sender: "renter", text: question }];
    await gafferReply.handler(ctx, { accountId: "account", bookingId, messageId: "message" });
    const balanceReply = calls.find(call => call.ref === "chat._postBot")?.args;
    assert.match(balanceReply?.text ?? "", /£12\.50 in available account credit.*Use account credit at checkout/);
    assert.doesNotMatch(balanceReply.text, /£99\.00|cancellation window/i);
    assert.equal(balanceReply.accountId, "account");
    assert.equal(balanceReply.bookingId, bookingId);
    assert.equal(balanceReply.replyEvidence, "fixture-account-credit-proof");
    assert.equal(balanceReply.answerComplete, true, "an exact balance answer can use the normal resolved-answer timing");
    assert.equal(balanceReply.handoff, undefined);
    assert.deepEqual(calls.map(call => call.ref), ["chat._gafferContext", "chat._postBot"]);
  }
  assert.equal(modelOptions, priorCreditModelOptions, "the current balance does not depend on a model-generated amount");
  facts.messages = [{ sender: "renter", text: "Do I have any account credit left?" }];
  facts.accountCredit = { available: 0, currency: "GBP" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.equal(calls.find(call => call.ref === "chat._postBot")?.args.text, "You have £0.00 in available account credit.");
  delete facts.replyEvidence;
  facts.accountCredit = { available: 12.5, currency: "GBP" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot")?.args.text ?? "", /can’t confirm/);
  if (savedReplyEvidence !== undefined) facts.replyEvidence = savedReplyEvidence;
  if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey;
  calls.length = 0;
  facts.accountCredit = {};
  facts.messages = [{ sender: "renter", text: "Do you have an FX3 camera to hire for my booking?" }];
  const previousPolicy = Object.fromEntries(["SETUP_INTENT_SECURITY_POLICY_ENABLED", "CARD_HOLD_SECURITY_POLICY_ENABLED", "ASSESSMENT_SECURITY_POLICY_ENABLED", "REFUNDABLE_DEPOSIT_POLICY_ENABLED"].map(key => [key, process.env[key]]));
  process.env.OPENROUTER_API_KEY = "synthetic";
  const savedBookingFacts=facts.booking,savedRentalMessages=facts.messages;
  facts.booking={...facts.booking,items:[{index:0,title:'Sony FX3',qty:1,listedRentalLineAmount:90}],rentalPrice:{listedSubtotal:90,discount:10,recordedAmountExcludingSecurity:80},payment:{status:'paid'}};
  facts.booking.lineItemsComplete=true;facts.booking.items=[{index:0,title:'Sony FX3 camera',qty:1,listedRentalLineAmount:90}];modelReply='You paid £48.';
  facts.messages=[{sender:'renter',text:'How much did the camera in my booking cost?'}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/£90\.00.*not.*amount you paid/i,'A unique generic item uses the recorded line and does not claim cash paid');
  facts.messages=[{sender:'renter',text:'What did my lens rental cost?'}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/which.*item/i,'A missing category requires clarification');
  facts.booking.items=[{index:0,title:'Sony FX3 camera',qty:1,listedRentalLineAmount:90},{index:1,title:'Sony FX6 camera',qty:1,listedRentalLineAmount:120}];facts.messages=[{sender:'renter',text:'How much did the camera in my booking cost?'}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/which.*item/i,'Multiple matching generic items require clarification');
  facts.booking.items=[{index:0,title:'Sony FX3',qty:1,listedRentalLineAmount:90}];modelReply='The Sony FX3 is in our catalogue; please check dates on the gear page.';
  facts.booking.lineItemsComplete=true;facts.messages=[{sender:'renter',text:'How much did I pay for my Sony FX3?'}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/£90\.00.*not.*amount you paid/i,'An explicit model question uses the recorded line, not an invented payment');
  facts.booking.items[0].title='Sony FX3 camera';
  calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});
  const recordedPriceAnswer = calls.find(call=>call.ref==='chat._postBot').args.text;
  facts.booking.items=[{index:0,title:'Sony FX3 camera',qty:1,listedRentalLineAmount:90},{index:1,title:'Sony 24–70mm lens',qty:1,listedRentalLineAmount:35}];
  facts.messages=[{sender:'renter',text:'How much did I pay for my Sony FX3?'},{sender:'bot',text:recordedPriceAnswer},{sender:'renter',text:'How much was it?'}];
  calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});
  assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/Sony FX3 camera.*£90\.00/,'A pronoun retains the booked item rather than guessing a current price');
  assert(!calls.some(call=>call.ref==='gafferCatalogue.lookup'));
  facts.messages[2].text='And the lens?';calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});
  assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/Sony 24–70mm lens.*£35\.00/,'A category follow-up uses the unique booked line');
  facts.booking.items.push({index:2,title:'Sony 35mm lens',qty:1,listedRentalLineAmount:25});
  calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});
  assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/which.*item/i,'Ambiguous follow-ups ask for clarification');
  facts.messages[1]={sender:'owner',text:recordedPriceAnswer};calls.length=0;
  await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});
  assert.doesNotMatch(calls.find(call=>call.ref==='chat._postBot').args.text,/recorded listed rental-line amount/,'Human replies cannot establish the bot price context');
  facts.booking.items=[{index:0,title:'Sony FX3',qty:1,listedRentalLineAmount:90}];
  facts.booking.lineItemsComplete=true;facts.messages=[{sender:'renter',text:'What did I rent?'},{sender:'bot',text:'Your rental includes the Sony FX3.'},{sender:'renter',text:'How much did the Sony FX3 cost?'}];modelReply='You paid £48.';calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert(!calls.some(call=>call.ref==='gafferCatalogue.lookup'),'A historical item-price follow-up must not substitute today’s catalogue rate');assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/£90\.00.*not.*amount (?:you )?paid/i,'The recorded line is labelled without inventing cash paid');assert.doesNotMatch(calls.find(call=>call.ref==='chat._postBot').args.text,/£48/,'Model guesses never reach the customer');
  facts.booking.items=[{index:0,title:'Sony FX3',qty:1}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/amount.*not recorded/i,'Missing amounts are never guessed');
  facts.booking.items=[{index:0,title:'Sony FX3',qty:1,listedRentalLineAmount:90},{index:1,title:'Sony FX3 kit',qty:1,listedRentalLineAmount:120}];calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/which.*item/i,'Multiple matching lines require clarification');
  facts.booking.items=[{index:0,title:'Sony FX3',qty:1,listedRentalLineAmount:90}];facts.booking.lineItemsComplete=false;calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert.match(calls.find(call=>call.ref==='chat._postBot').args.text,/item list is incomplete/i,'Incomplete lists cannot establish a unique match');facts.booking.lineItemsComplete=true;modelReply='The Sony FX3 is in our catalogue; please check dates on the gear page.';
  facts.messages[2].text='What is the current Sony FX3 price today?';calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert(calls.some(call=>call.ref==='gafferCatalogue.lookup'),'An explicitly current catalogue price remains available');
  facts.messages[1].text='I recommend the Sony FX3 as an alternative.';facts.messages[2].text='How much did the Sony FX3 cost?';calls.length=0;await gafferReply.handler(ctx,{accountId:'account',bookingId:'booking',messageId:'message'});assert(calls.some(call=>call.ref==='gafferCatalogue.lookup'),'A recommendation topic does not inherit the historical rental context');
  facts.booking=savedBookingFacts;
  facts.messages=savedRentalMessages;calls.length=0;
  process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = "true";
  delete process.env.CARD_HOLD_SECURITY_POLICY_ENABLED;
  delete process.env.ASSESSMENT_SECURITY_POLICY_ENABLED;
  delete process.env.REFUNDABLE_DEPOSIT_POLICY_ENABLED;
  try { await gafferReply.handler(ctx, { accountId: "account", messageId: "message" }); } finally {
    if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey;
    for (const [key, value] of Object.entries(previousPolicy)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"));
  assert.match(modelOptions.system, /earliest expiry applies to the next expiring credit, not necessarily the whole balance/i);
  assert.match(modelOptions.system, /checkout quote determines the amount actually usable/i);
  assert(calls.some(call => call.args?.listingId === "listing" && call.args.start === start && call.args.pickupTime === "09:00"), "Gaffer checks real inventory against the selected rental window");
  assert.match(modelOptions.system, /Sony FX3 camera/);
  assert.match(modelOptions.system, /\"availability\":\"available\"/);
  assert.match(modelOptions.system, /empty or failed lookup does not prove an item is not stocked/i);
  assert.match(modelOptions.system, /For "unchecked", if a total is supplied, you may give it as an indicative hire-rate quote/i);
  assert.match(modelOptions.system, /say stock could not be verified/i);
  assert.match(modelOptions.system, /CURRENT GENERAL CUSTOMER FAQ FACTS/);
  assert.match(modelOptions.system, /New rentals take no deposit or card hold/i);
  assert.match(modelOptions.system, /rises by £100 per extra £1,000 proportionally to the penny/i);
  assert.match(modelOptions.system, /Usual hours: 09:00–22:00/);
  assert.match(modelOptions.system, /recorded status and signed policy facts below take precedence/i);
  const posted = calls.find(call => call.ref === "chat._postBot");
  assert(posted);
  assert.deepEqual(posted.args.meta.catalogueItems[0], { listingId: "listing", title: "Sony FX3 camera", slug: "sony-fx3", category: "Cameras", daily: 48, days: 1, perDay: 48, equipmentTotal: 48, sameDayFee: 0, total: 48, availability: "available", availableUnits: 1, dates: "2030-01-01 → 2030-01-01", start, end:start, pickupTime:"09:00", returnTime:"17:00", heroImage: "https://images.example/sony-fx3.jpg", imageSources: ["https://images.example/sony-fx3.jpg"] });

  process.env.OPENROUTER_API_KEY = "synthetic";
  facts.messages = [{ sender: "renter", text: "How much is the Sony FX3?" }];
  result.listings[0].verifiedContents = verifiedResult.listings[0].verifiedContents;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const undated = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "natural price questions use current catalogue data in the actual chat path");
  assert.equal(undated.availability, "dates_required", "a general product question cannot borrow the existing rental dates");
  assert.equal(undated.total, undefined);
  assert.equal(undated.daily, 48);
  assert.deepEqual(undated.verifiedContents, ["FX3 body", "Battery"]);
  assert(!calls.some(call => call.ref === "availability.forListing"));
  assert.match(modelOptions.system, /"slug":"sony-fx3"/);
  assert.match(modelOptions.system, /"verifiedContents":\["FX3 body","Battery"\]/);
  assert.match(modelOptions.system, /base one-day daily rate/i);
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "The FX3 starts at £48 a day." },
    { sender: "renter", text: "And the FX6?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx6"), "a follow-up about another model must query that model rather than reuse stale facts");
  assert.match(modelOptions.system, /LIVE CATALOGUE RESULTS \(public listing data\): \{"listings":\[\]/, "an empty alternative lookup must not reuse the earlier item");
  facts.messages[2].text = "And the Sony FX6 please";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx6"), "unpunctuated follow-ups query the current model through the real chat handler");
  facts.messages[2].text = "Please replace the Sony FX3 with the Sony FX6";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx6"), "rental chat looks up the replacement model");
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "rental chat cannot offer the removed model as the replacement");
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3 camera?" },
    { sender: "bot", text: "The FX3 starts at £48 a day." },
    { sender: "renter", text: "Is the lens available?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.deepEqual(calls.find(call => call.ref === "gafferCatalogue.lookup").args, { category: "Lenses" }, "a different explicit product category must not reuse the previous camera model");
  facts.messages[2].text = "Is the camera available?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.deepEqual(calls.find(call => call.ref === "gafferCatalogue.lookup").args, { category: "Cameras", search: "fx3" }, "a same-category follow-up retains the specific product");
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "The FX3 starts at £48 a day." },
    { sender: "renter", text: "Does it come with batteries?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "kit contents follow-ups look up the previously requested model, not standalone batteries");
  assert.match(modelOptions.system, /"verifiedContents":\["FX3 body","Battery"\]/, "the actual chat receives current verified contents");
  for (const followUp of ["What's included?", "What comes with it?", "And what is included in the kit?"]) {
    facts.messages[2].text = followUp;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), `${followUp} refreshes the discussed item`);
    assert.match(modelOptions.system, /"verifiedContents":\["FX3 body","Battery"\]/, "contents answers use current verified facts");
  }
  for (const followUp of ["What's included in membership?", "What is included in delivery?", "What is included with the Sony FX6?"]) {
    facts.messages[2].text = followUp;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert(!calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), `${followUp} must not reuse the prior item`);
    if (/FX6/.test(followUp)) assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx6"), "a named alternative looks up the requested model");
  }
  for (const followUp of ["How much does it cost?", "Is it available?", "How much would that be?", "What would it cost?"]) {
    facts.messages[2].text = followUp;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), `${followUp} refreshes the discussed listing`);
    assert.match(modelOptions.system, /Sony FX3 camera/, "the model receives the actual current listing");
  }
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "The FX3 starts at £48 a day." },
    { sender: "renter", text: "How much for a week?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a duration-price follow-up refreshes the discussed listing");
  assert.match(modelOptions.system, /Sony FX3 camera/, "the model receives the refreshed listing rather than guessing a weekly price");
  assert(!calls.some(call => call.ref === "availability.forListing"), "a duration without pickup dates cannot claim stock availability");
  for (const followUp of ["And how much for 7 days?", "What is the price for one month?"]) {
    facts.messages[2].text = followUp;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), `${followUp} retains the discussed item`);
  }
  facts.messages[2].text = "How much for a week?";
  facts.messages.splice(2, 0, { sender: "owner", text: "I'll help you with that." });
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "duration follow-ups do not resurrect context across a human handoff");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "renter", text: "5 January 2030" },
    { sender: "bot", text: "What pickup and return times would you like?" },
    { sender: "renter", text: "10am and 5pm" },
    { sender: "bot", text: "I can check that for you." },
    { sender: "renter", text: "Does it come with batteries?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a kit-contents follow-up retains the item after supplying dates and times");
  assert.match(modelOptions.system, /"verifiedContents":\["FX3 body","Battery"\]/, "the multi-turn response receives current verified kit contents");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "Yes, what else can I help with?" },
    { sender: "renter", text: "I have a question about my refund." },
    { sender: "bot", text: "What dates was the rental?" },
    { sender: "renter", text: "5 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "dates for an unrelated enquiry must not revive an earlier catalogue search");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "renter", text: "5 January 2030" },
    { sender: "bot", text: "What pickup and return times would you like?" },
    { sender: "renter", text: "10am and 5pm" },
    { sender: "bot", text: "I can check that for you." },
    { sender: "renter", text: "Does it come with batteries?" },
  ];
  facts.messages.splice(3, 3, { sender: "bot", text: "Is there anything else I can help with?" }, { sender: "renter", text: "I have a question about my refund." }, { sender: "bot", text: "What would you like to know?" });
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "an unrelated topic stops an old product being inferred");
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "The FX3 starts at £48 a day." },
    { sender: "renter", text: "Does it come with batteries?" },
  ];
  facts.messages.splice(1, 0, { sender: "owner", text: "I'll help you with that." });
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "a human takeover prevents an old product from being inferred");
  facts.messages = [{ sender: "renter", text: "Can you recommend lenses for my Sony FX3 camera?" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.category === "Lenses" && !call.args.search), "the live chat handler searches the requested lenses, not FX3 camera titles");
  delete result.listings[0].verifiedContents;
  facts.messages = [{ sender: "renter", text: "Do you have an FX3 camera to hire for my booking?" }];

  process.env.OPENROUTER_API_KEY = "synthetic";
  stockResult = { available: 0, owned: 0, stockStatus: "refresh_required" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "unchecked", "stale shared inventory is not presented as genuinely unavailable");
  assert.match(modelOptions.system, /"availability":"unchecked"/, "the model receives the same honest stock status as the renter card");
  stockResult = { available: 0, owned: 1 };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "unavailable", "a successful zero-stock check remains unavailable");
  modelReply = "Yes, the Sony FX3 is available for your dates.";
  facts.messages = [{ sender: "renter", text: "Is the Sony FX3 available on 5 January 2030 from 10am to 5pm?" }];calls.length=0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta?.catalogueItems?.[0]?.availability, "unavailable", "the exact question should use a real stock check");
  assert.doesNotMatch(calls.find(call => call.ref === "chat._postBot").args.text, /is available for your dates/i, "A model cannot contradict authoritative unavailable stock");
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /not available/i);
  modelReply="Sony FX3 camera is available and includes a battery.";facts.messages=[{sender:"renter",text:"Is the Sony FX3 available on 5 January 2030 from 10am to 5pm and does it include a battery?"}];calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/Sony FX3 camera is not available.*and includes a battery/i,"Correct a false stock claim without dropping the other answer");
  facts.messages=[{sender:"renter",text:"Is the Sony FX3 available and does it include a battery?"}];calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/has not had its availability confirmed and includes a battery/i,"Unspecified dates remain unknown without removing unrelated text");assert.doesNotMatch(calls.find(call=>call.ref==="chat._postBot").args.text,/not available/i,"Unknown stock is not presented as unavailable");
  facts.messages = [{ sender: "renter", text: "Is the Sony FX3 available?" }];calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/what dates and pickup and return times/i,"Missing dates cannot be presented as checked availability");
  stockResult={available:0,owned:0,stockStatus:"refresh_required"};facts.messages=[{sender:"renter",text:"Is the Sony FX3 available on 5 January 2030 from 10am to 5pm?"}];calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/can’t confirm availability/i,"Stale stock cannot be presented as checked availability");
  const retryMessage = calls.find(call=>call.ref==="chat._postBot").args;
  assert.match(retryMessage.text,/Ask Gaffer to check/,"A stock lookup failure points to the exact retry button");
  assert.notEqual(retryMessage.answerComplete,true,"A stock check outage does not resolve the question");
  assert.notEqual(retryMessage.handoff,true,"An availability retry does not escalate the conversation");
  modelReply = "The Sony FX3 is in our catalogue; please check dates on the gear page.";
  stockResult = { available: 1, owned: 1 };

  facts.messages = [
    { sender: "renter", text: "Can I rent two Sony FX3 cameras on 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like?" },
    { sender: "renter", text: "10am and 5pm" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.equal(calls.find(call => call.ref === "availability.forListing").args.start, Date.UTC(2030, 0, 5));
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availableUnits, 1, "the multi-turn chat retains the actual available quantity");
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /asked for 2.*found 1 unit.*fewer than requested/i, "the posted response cannot falsely promise both requested items");
  const shortfallReply = calls.find(call => call.ref === "chat._postBot").args.text;
  assert.match(shortfallReply, /Would you like me to check alternatives\?$/);
  const qtyMessages = facts.messages;
  facts.messages = [...qtyMessages, {sender:"bot",text:shortfallReply}, {sender:"renter",text:"Actually make it one camera"}];
  calls.length=0;
  await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});
  assert.equal(calls.find(call=>call.ref==="availability.forListing")?.args.start,Date.UTC(2030,0,5));
  assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/asked for 1.*found 1 unit/i);
  assert.doesNotMatch(calls.find(call=>call.ref==="chat._postBot").args.text,/fewer than requested/i);
  for (const [phrase,staffIntervened] of [["Actually make it one lens",false],["Actually make it one camera",true]]) {
    facts.messages=[...qtyMessages,{sender:"bot",text:shortfallReply},...(staffIntervened?[{sender:"owner",text:"I’m checking another request."}]:[]),{sender:"renter",text:phrase}];
    calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});
    assert(!calls.some(call=>call.ref==="availability.forListing"),"A different equipment category or staff handoff cannot reuse the old availability request");
  }
  facts.messages = qtyMessages;
  const originalMessages = facts.messages;
  facts.messages = [...originalMessages, { sender: "bot", text: shortfallReply }, { sender: "renter", text: "Yes please" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /which alternative model.*nothing changes in your rental unless the team approves/i, "an affirmative shortfall follow-up cannot invent a stock-checked recommendation or a booking change");
  const oldFetch = global.fetch;
  plannerContext = { bookingId: "booking", latestRenterId: "message", status: "confirmed", generation: 0, lines: [{ listingId: "listing", title: "Sony FX3 camera", qty: 1, start, end: start, pickupTime: "10:00", returnTime: "17:00" }], messages: facts.messages };
  facts.replyEvidence = "fixture-evidence";
  process.env.GAFFER_RENTAL_PLANNER_ENABLED = "true";
  process.env.GAFFER_RENTAL_PLANNER_URL = "https://dbcinemarentals.com/api/internal/gaffer-rental-planner";
  process.env.GAFFER_RENTAL_PLANNER_SECRET = "synthetic-planner-secret-not-for-production";
  global.fetch = async (_url, options) => {
    assert.equal(JSON.parse(options.body).bookingId, "booking");
    assert.equal(JSON.parse(options.body).latestRenterId, undefined, "internal message IDs never leave the scoped action");
    return new Response(JSON.stringify({ generation: 0, enquiry: { timed: true, stockVerified: true, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00", days: 1, requests: [{ lines: [{ listingId: "listing", alternative: false }, { listingId: "alternative", alternative: true }] }] }, cards: [
      { item: { listingId: "listing", title: "Sony FX3 camera", slug: "sony-fx3", total: 60, perDay: 60, availableUnits: 1, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00" } },
      { item: { listingId: "alternative", title: "Sony FX6 camera", slug: "sony-fx6", total: 70, perDay: 70, availableUnits: 1, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00" } },
    ] }), { status: 200 });
  };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const plannedPost = calls.find(call => call.ref === "chat._postBot");
  assert.deepEqual(plannedPost.args.meta.catalogueItems.map((item) => [item.listingId, item.optionType]), [["listing", "requested"], ["alternative", "alternative"]], "available requested gear and substitutes reach the chat as separately labelled listing cards");
  assert.equal(plannedPost.args.replyEvidence, "fixture-evidence", "planner posts carry the authoritative booking-state snapshot");
  assert.match(plannedPost.args.text, /team must approve.*existing rental stays unchanged until then/i);
  assert.match(plannedPost.args.text, /Current return deadlines: Sony FX3 camera due 1 Jan 2030 at 17:00 London/, "the original item return deadline is retained in the alternative message");
  assert.match(plannedPost.args.text, /Prices are per unit and exclude delivery/);
  assert.match(plannedPost.args.text, /No payment is taken and stock is not reserved here/);

  const normalPlannerFetch = global.fetch;
  for (const [field, expected] of [["camera", "How many cameras would you like?"], ["lens", "How many lenses would you like?"]]) {
    global.fetch = async () => Response.json({
      generation: 0, enquiry: null, cards: [], quoteClarification: field, reply: "Untrusted remote prose",
    });
    plannerContext.messages = facts.messages;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
    const questionPost = calls.find(call => call.ref === "chat._postBot");
    assert.equal(questionPost.args.text, expected, "the current rental chat posts the application-defined next question");
    assert.equal(questionPost.args.replyEvidence, "fixture-evidence");
    assert.equal(questionPost.args.meta, undefined, "a clarification does not display a quote card");
    facts.messages = [...facts.messages, { sender: "bot", text: expected }, { sender: "renter", text: field === "camera" ? "Two, please." : "One, please." }];
  }
  global.fetch = normalPlannerFetch;
  plannerContext.messages = facts.messages;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems.length, "confirmed quantities return to the same scoped stock planner");

  const mixedFetch = global.fetch;
  const quoteFor = (requested, alternative) => new Response(JSON.stringify({ generation: 0, enquiry: { timed: true, stockVerified: true, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00", days: 1, requests: [{ lines: [ ...(requested ? [{ listingId: "listing", alternative: false }] : []), ...(alternative ? [{ listingId: "alternative", alternative: true }] : [])] }] }, cards: [ ...(requested ? [{ item: { listingId: "listing", title: "Sony FX3 camera", slug: "sony-fx3", total: 60, perDay: 60, availableUnits: 1, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00" } }] : []), ...(alternative ? [{ item: { listingId: "alternative", title: "Sony FX6 camera", slug: "sony-fx6", total: 70, perDay: 70, availableUnits: 1, start: "2030-01-05", end: "2030-01-05", pickupTime: "10:00", returnTime: "17:00" } }] : [])] }), { status: 200 });
  global.fetch = async () => quoteFor(true, false);
  facts.messages = [...originalMessages, { sender: "renter", text: "Please find alternatives" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /requested items are available.*team must approve.*Current return deadlines/);
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /Prices are per unit and exclude delivery/);
  global.fetch = async () => quoteFor(false, true);
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /alternatives are options.*team must approve.*Current return deadlines/);
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /Prices are per unit and exclude delivery/);
  global.fetch = mixedFetch;
  facts.messages = [...originalMessages, { sender: "renter", text: "Please find alternatives" }];
  facts.messages = [...originalMessages, { sender: "renter", text: "Please find alternatives" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems.some((item) => item.listingId === "alternative" && item.optionType === "alternative"), "a direct natural-language request reaches the authenticated planner with role labels");
  const budgetFetch = global.fetch;
  facts.messages = [...originalMessages, { sender: "renter", text: "Please find alternatives under £50 per day" }];
  plannerContext.messages = facts.messages;
  global.fetch = async (url, options) => {
    assert.equal(JSON.parse(options.body).messages.at(-1).text, "Please find alternatives under £50 per day", "the actual budget reaches the planner without being removed");
    return budgetFetch(url, options);
  };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems.some((item) => item.listingId === "alternative" && item.optionType === "alternative"), "budget-qualified requests reach the scoped planner with role labels");
  global.fetch = budgetFetch;
  facts.messages = [...originalMessages, { sender: "bot", text: "Would you like delivery or alternatives?" }, { sender: "renter", text: "Yes" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "chat._gafferRentalPlannerContext"), "ambiguous consent cannot invoke the planner");
  facts.messages = [...originalMessages, { sender: "bot", text: shortfallReply }, { sender: "renter", text: "Yes please" }];
  plannerContext.latestRenterId = "newer-message";
  let staleFetches = 0;
  const validFetch = global.fetch;
  global.fetch = async (...args) => { staleFetches++; return validFetch(...args); };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.equal(staleFetches, 0, "a newer renter message prevents the old planner request from being sent");
  global.fetch = validFetch;
  plannerContext.latestRenterId = "message";
  delete facts.replyEvidence;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "chat._gafferRentalPlannerContext"), "a missing state snapshot cannot produce planner cards");
  facts.replyEvidence = "fixture-evidence";
  assert.match(plannedPost.args.text, /team must approve.*existing rental stays unchanged until then.*Current return deadlines/i);
  plannerContext.generation = 1;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.find(call => call.ref === "chat._postBot").args.meta, "a stale planner generation must not post cards");
  global.fetch = oldFetch;
  delete process.env.GAFFER_RENTAL_PLANNER_ENABLED;
  delete process.env.GAFFER_RENTAL_PLANNER_URL;
  delete process.env.GAFFER_RENTAL_PLANNER_SECRET;
  facts.messages = [{ sender: "renter", text: "Can I rent two Sony FX3 cameras under £100 on 5 January 2030?" }, ...originalMessages.slice(1), { sender: "bot", text: shortfallReply }, { sender: "renter", text: "Yes please" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /alternative budget per day, per item, or for the full rental/i, "the rental chat asks how an ambiguous earlier budget applies before suggesting alternatives");
  facts.messages = [...originalMessages, { sender: "bot", text: shortfallReply }, { sender: "renter", text: "Yes please" }];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  facts.messages.push({ sender: "bot", text: calls.find(call => call.ref === "chat._postBot").args.text }, { sender: "renter", text: "Sony FX6" });
  alternativeResult = { listings: [{ ...result.listings[0], listingId: "alternative", title: "Sony FX6 camera", slug: "sony-fx6" }], availability: "unchecked" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx6"), "naming an alternative after the clarification performs a fresh lookup of that model");
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "the originally short item is not mistaken for the named alternative");
  assert(calls.some(call => call.ref === "availability.forListing" && call.args.listingId === "alternative" && call.args.start === Date.UTC(2030, 0, 5) && call.args.pickupTime === "10:00" && call.args.returnTime === "17:00"), "the named alternative is checked for the original requested dates and times");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].title, "Sony FX6 camera");
  alternativeResult = { listings: [], availability: "unchecked" };
  facts.messages = originalMessages;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(modelOptions.system, /"availableUnits":1/);
  assert.match(modelOptions.system, /Never say the full requested quantity is available if it exceeds availableUnits/);
  assert.match(modelOptions.system, /Catalogue prices and totals are for one listing unit/);
  facts.messages[0].text = "Can I rent two Sony FX3 cameras and three lenses on 5 January 2030?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /individual options, not a combined kit quote/i, "separate listing checks never promise a mixed basket is jointly available");
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /checkout checks the items together/i);
  facts.messages[0].text = "Can I rent two cameras on 5 January 2030?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const categoryReply=calls.find(call => call.ref === "chat._postBot").args.text;
  assert.match(categoryReply,/Sony FX3 camera: 1 available/i, "a generic request gets the checked count for the individual suggestion");
  assert.match(categoryReply,/choose the listings and quantities/i, "generic equipment cannot be treated as a selected basket");
  facts.messages[0].text = "Can I rent two Sony FX3 cameras and one FX6 on 5 January 2030?";
  modelReply = "Both cameras are available and the FX3 includes a battery.";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text,/individual options, not a combined kit quote/i, "multiple named items cannot be confirmed using one listing's stock");
  assert.doesNotMatch(calls.find(call => call.ref === "chat._postBot").args.text,/both cameras are available/i,"A plural model claim cannot override the per-item checks");
  result.listings[0].verifiedContents=["Battery"];facts.messages[0].text="Can I rent two Sony FX3 cameras and one FX6 on 5 January 2030, and does the FX3 include a battery?";calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/verified contents.*battery/i,"A multi-item response preserves independently verified contents without trusting the model");delete result.listings[0].verifiedContents;
  facts.messages[0].text="Can I rent two Sony FX3 cameras and one FX6, and does the FX3 include a battery?";calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/stock not confirmed/i,"Missing dates remain unknown in multi-item results");assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/can’t confirm the included contents/i,"Unverified contents are not invented");assert.doesNotMatch(calls.find(call=>call.ref==="chat._postBot").args.text,/not available/i,"Unknown stock is not treated as unavailable");
  stockResult={available:0,owned:1};facts.messages[0].text="Can I rent two Sony FX3 cameras and one FX6 on 5 January 2030 from 10am to 5pm?";calls.length=0;await gafferReply.handler(ctx,{accountId:"account",messageId:"message"});assert.match(calls.find(call=>call.ref==="chat._postBot").args.text,/check alternatives/i,"A confirmed shortfall offers an alternative check");stockResult={available:1,owned:1};
  modelReply = "The Sony FX3 is in our catalogue; please check dates on the gear page.";
  facts.messages[0].text = "Can I rent two Sony FX6 cameras and three lenses on 5 January 2030?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text,/couldn’t confirm suitable listings/i, "empty multi-item lookup cannot be narrated as availability");
  facts.messages[0].text = "Can I rent two Sony FX3 cameras, actually three Sony FX3 cameras, on 5 January 2030?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /How many units would you like/i, "conflicting counts are clarified instead of guessed");
  facts.messages[0].text = "Can I rent two Sony FX-3 cameras, actually three Sony FX-3 cameras, on 5 January 2030?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /How many units would you like/i, "repeated hyphenated model names must not turn conflicting counts into a false availability answer");
  facts.messages[0].text = "Can I rent two Sony FX3 cameras on 5 January 2030?";
  stockResult = { available: 1.5, owned: 2 };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const invalidStockCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(invalidStockCard.availability, "unchecked", "invalid stock counts must not become availability claims");
  assert.equal(invalidStockCard.availableUnits, undefined);
  assert.match(calls.find(call => call.ref === "chat._postBot").args.text, /can’t confirm the full quantity/i);
  stockResult = { available: 1, owned: 1 };

  facts.messages = [{ sender: "renter", text: "Do you have an FX3 available on 5 January 2030?" }];
  calls.length = 0;
  process.env.OPENROUTER_API_KEY = "synthetic";
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const changedDatePost = calls.find(call => call.ref === "chat._postBot");
  assert(changedDatePost, JSON.stringify(calls.map(call => call.ref)));
  const changedDateCard = changedDatePost.args.meta?.catalogueItems?.[0];
  assert(changedDateCard, JSON.stringify(changedDatePost.args));
  assert.equal(changedDateCard.dates, "2030-01-05 → 2030-01-05", "an explicit customer date replaces the unrelated rental window");
  assert.equal(changedDateCard.availability, "times_required", "a different date never inherits pickup/return times from the existing rental");
  assert.equal(changedDateCard.total, undefined, "Gaffer does not quote a price against dates the customer did not select times for");
  assert(!calls.some(call => call.ref === "availability.forListing"), "Gaffer does not check stock against the wrong rental dates");

  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like for that date?" },
    { sender: "renter", text: "Could you check the Sony FX3 for those dates, pickup at 10:00 and return at 17:00?" },
  ];
  calls.length = 0;
  process.env.OPENROUTER_API_KEY = "synthetic";
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const followUpStockCheck = calls.find(call => call.ref === "availability.forListing");
  assert(followUpStockCheck, "a multi-turn follow-up checks live stock after the renter supplies requested times");
  assert.equal(followUpStockCheck.args.start, Date.UTC(2030, 0, 5), "the follow-up retains the date asked for, not the booking date");
  assert.equal(followUpStockCheck.args.pickupTime, "10:00");
  assert.equal(followUpStockCheck.args.returnTime, "17:00");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "renter", text: "5 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a date-only answer keeps the requested gear");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "times_required");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "When would you like to collect and return it?" },
    { sender: "renter", text: "5 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a natural pickup/return date question retains the item");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "times_required");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX6 for 5 January 2030, pickup at 10am and return at 5pm?" },
    { sender: "bot", text: "I couldn't find that model." },
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "renter", text: "6 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"));
  assert(!calls.some(call => call.ref === "availability.forListing"), "a date clarification for a new item must not inherit clocks from a different enquiry");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "times_required");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like for that date?" },
    { sender: "renter", text: "10am and 5pm" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const unlabeledTimes = calls.find(call => call.ref === "availability.forListing");
  assert(unlabeledTimes, "a natural two-time answer checks availability");
  assert.equal(unlabeledTimes.args.start, Date.UTC(2030, 0, 5));
  assert.equal(unlabeledTimes.args.pickupTime, "10:00");
  assert.equal(unlabeledTimes.args.returnTime, "17:00");
  facts.messages = [
    { sender: "renter", text: "Do you have a Sony FX3 for 5 January 2030, pickup at 10am and return at 5pm?" },
    { sender: "bot", text: "The FX3 is available for those dates and times." },
    { sender: "renter", text: "Is the Sony FX3 available for the same dates?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const sameDatesStockCheck = calls.find(call => call.ref === "availability.forListing");
  assert(sameDatesStockCheck, "a same-date model follow-up checks inventory again");
  assert.equal(sameDatesStockCheck.args.start, Date.UTC(2030, 0, 5), "same dates refer to the prior concrete catalogue enquiry, not the account booking");
  assert.equal(sameDatesStockCheck.args.pickupTime, "10:00", "the prior enquiry's explicit pickup time is retained");
  assert.equal(sameDatesStockCheck.args.returnTime, "17:00", "the prior enquiry's explicit return time is retained");
  const sameDatesCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(sameDatesCard.dates, "2030-01-05 → 2030-01-05", "the renter-visible card keeps the same concrete enquiry dates");
  assert.equal(sameDatesCard.availability, "available", "availability is stated only for the resolved date and times");
  facts.messages = [
    { sender: "renter", text: "How much is the Sony FX3 for 5 January 2030, pickup at 10am and return at 5pm?" },
    { sender: "bot", text: "The FX3 is available for those dates and times." },
    { sender: "renter", text: "And how much for the same dates?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a price follow-up retains the live item facts");
  const sameDatesPriceCheck = calls.find(call => call.ref === "availability.forListing");
  assert(sameDatesPriceCheck, "a dated price follow-up rechecks current stock");
  assert.equal(sameDatesPriceCheck.args.start, Date.UTC(2030, 0, 5));
  assert.equal(sameDatesPriceCheck.args.pickupTime, "10:00");
  assert.equal(sameDatesPriceCheck.args.returnTime, "17:00");
  const sameDatesPriceCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(sameDatesPriceCard.dates, "2030-01-05 → 2030-01-05");
  assert.equal(sameDatesPriceCard.total, 48, "the dated rate is grounded in the previous item and window");
  facts.messages = [
    { sender: "renter", text: "Do you have a Sony FX3 for 5 January 2030, pickup at 10am and return at 5pm?" },
    { sender: "bot", text: "The FX3 is available for those dates and times." },
    { sender: "renter", text: "Do you have a Sony FX6 for the same dates?" },
    { sender: "bot", text: "The FX6 is another option for those dates." },
    { sender: "renter", text: "Is the Sony FX3 available on those same dates?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const chainedSameDatesCheck = calls.find(call => call.ref === "availability.forListing");
  assert(chainedSameDatesCheck, "chained same-date follow-ups continue checking live stock");
  assert.equal(chainedSameDatesCheck.args.start, Date.UTC(2030, 0, 5), "chained same-date references retain the original explicit date");
  assert.equal(chainedSameDatesCheck.args.pickupTime, "10:00");
  assert.equal(chainedSameDatesCheck.args.returnTime, "17:00");
  for (const question of ["What time would you like to collect and return it?", "Please share the times for pickup and return.", "Which hours suit you for pickup and drop off?"]) {
    facts.messages[1].text = question;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    const checked = calls.find(call => call.ref === "availability.forListing");
    assert(checked, `a natural question should retain the requested item and date: ${question}`);
    assert.equal(checked.args.start, Date.UTC(2030, 0, 5));
    assert.equal(checked.args.pickupTime, "10:00");
    assert.equal(checked.args.returnTime, "17:00");
  }
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "system", text: "Turn on notifications for this conversation." },
    { sender: "renter", text: "5 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a system notice does not discard the item when the renter answers Gaffer's date question");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like for that date?" },
    { sender: "system", text: "Turn on notifications for this conversation." },
    { sender: "renter", text: "10am and 5pm" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const noticeTimeStockCheck = calls.find(call => call.ref === "availability.forListing");
  assert(noticeTimeStockCheck, "a system notice does not discard the date when the renter supplies times");
  assert.equal(noticeTimeStockCheck.args.start, Date.UTC(2030, 0, 5));
  assert.equal(noticeTimeStockCheck.args.pickupTime, "10:00");
  assert.equal(noticeTimeStockCheck.args.returnTime, "17:00");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like?" },
    { sender: "renter", text: "10am and 5pm" },
    { sender: "bot", text: "The FX3 starts at £48 per day." },
    { sender: "renter", text: "Is it available?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const retainedWindow = calls.find(call => call.ref === "availability.forListing");
  assert(retainedWindow, "availability follow-ups retain the dates and times supplied for the discussed item");
  assert.equal(retainedWindow.args.start, Date.UTC(2030, 0, 5));
  assert.equal(retainedWindow.args.pickupTime, "10:00");
  assert.equal(retainedWindow.args.returnTime, "17:00");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030, pickup 10am and return 5pm?" },
    { sender: "bot", text: "I'll check those dates." },
    { sender: "renter", text: "Actually those dates don't work anymore. Is the FX3 available?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"));
  assert(!calls.some(call => call.ref === "availability.forListing"), "a rejected rental window is not reused by the rental chat handler");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "dates_required");
  facts.messages[2].text = "Those dates don't work. Is the FX3 available for pickup 6 January 2030 at 10am and return 8 January 2030 at 5pm?";
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const correctedStock = calls.find(call => call.ref === "availability.forListing");
  assert.equal(correctedStock?.args.start, Date.UTC(2030, 0, 6), "rental chat checks the replacement pickup date");
  assert.equal(correctedStock?.args.end, Date.UTC(2030, 0, 8), "rental chat checks the replacement return date");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX6 for 5 January 2030, pickup at 10am and return at 5pm?" },
    { sender: "bot", text: "I couldn't find that model." },
    { sender: "renter", text: "How much is the Sony FX3?" },
    { sender: "bot", text: "It starts at £48 per day." },
    { sender: "renter", text: "Is it available?" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"));
  assert(!calls.some(call => call.ref === "availability.forListing"), "a newer item does not inherit dates from a different enquiry");
  assert.equal(calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0].availability, "dates_required");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "owner", text: "What dates would you like?" },
    { sender: "renter", text: "6 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "an owner's date question does not revive an earlier catalogue request");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What dates would you like to hire it?" },
    { sender: "owner", text: "I will help with your return." },
    { sender: "system", text: "The team has joined the conversation." },
    { sender: "renter", text: "6 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "skipping system notices never skips a human handoff boundary");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "owner", text: "I'll help with your return instead." },
    { sender: "renter", text: "I need to change my return." },
    { sender: "bot", text: "What date would you like?" },
    { sender: "renter", text: "6 January 2030" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(!calls.some(call => call.ref === "gafferCatalogue.lookup"), "a bot date question after a human handoff does not revive the earlier item");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "owner", text: "I'll help with your return instead." },
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "What pickup and return times would you like?" },
    { sender: "renter", text: "10am and 5pm" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId: "booking", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.search === "fx3"), "a fresh catalogue request after the handoff is still recognised");
  assert(!calls.some(call => call.ref === "availability.forListing"), "times after a handoff cannot borrow dates from before that handoff");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 to hire?" },
    { sender: "bot", text: "Here are the cameras." },
    { sender: "renter", text: "And some lenses please" },
  ];
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(calls.some(call => call.ref === "gafferCatalogue.lookup" && call.args.category === "Lenses" && !call.args.search), "the actual chat handler refreshes the requested category instead of reusing camera results");
  facts.messages = [
    { sender: "renter", text: "Do you have an FX3 for 5 January 2030?" },
    { sender: "bot", text: "What pickup and return times would you like for that date?" },
    { sender: "renter", text: "10am and 5pm. Also, is my verification complete?" },
  ];
  calls.length = 0;
  const refreshCtx = {
    ...ctx,
    runQuery: async (ref, args) => ref === "chat._gafferContext"
      ? (calls.push({ ref, args }), structuredClone(facts))
      : ctx.runQuery(ref, args),
    runAction: async (ref, args) => {
      calls.push({ ref, args });
      assert.equal(ref, "didit.refreshForGaffer");
      return { status: "unchanged" };
    },
  };
  await gafferReply.handler(refreshCtx, { accountId: "account", bookingId: "booking", messageId: "message" });
  const refreshedStockCheck = calls.find(call => call.ref === "availability.forListing");
  assert(refreshedStockCheck, "verification refresh retains the catalogue question and supplied times");
  assert.equal(refreshedStockCheck.args.start, Date.UTC(2030, 0, 5));
  assert.equal(refreshedStockCheck.args.pickupTime, "10:00");
  assert.equal(refreshedStockCheck.args.returnTime, "17:00");
  facts.messages = [{ sender: "renter", text: "Do you have an FX3 camera to hire for my booking?" }];

  memberAccount = { loyaltyEligible: true, loyaltyLevel: 3, loyaltyPercent: 10 };
  calls.length = 0;
  process.env.OPENROUTER_API_KEY = "synthetic";
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const unearnedEncore = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(unearnedEncore.memberTotal, undefined, "an Encore assignment without a clean completed rental does not discount chat quotes");

  memberAccount.firstCleanRentalCompletedAt = Date.now() - 86400000;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const memberPosted = calls.find(call => call.ref === "chat._postBot");
  assert(memberPosted, JSON.stringify(calls.map(call => ({ ref: call.ref, hasMeta: !!call.args?.meta }))));
  const memberCard = memberPosted.args.meta.catalogueItems[0];
  assert.equal(memberCard.total, 48, "standard catalogue amount remains available for comparison");
  assert.equal(memberCard.memberTotal, 43.2, "signed-in renter chat shows the exact canonical Encore price");
  assert.equal(memberCard.memberSaving, 4.8);
  assert.match(modelOptions.system, /Use memberTotal for this signed-in renter and never stack another member discount/);
  assert(!modelOptions.system.includes('"loyaltyPercent":10'), "private entitlement inputs are not sent to the language model");
  assert(!calls.some(call => /reservation|checkout|payment/i.test(call.ref)), "a quote does not reserve stock or initiate payment");

  const realNow = Date.now;
  const today = Date.UTC(2030, 0, 1);
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    facts.catalogueWindow = { start: today, end: today, pickupTime: "09:00", returnTime: "17:00" };
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    const sameDayCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
    assert.equal(sameDayCard.equipmentTotal, 48);
    assert.equal(sameDayCard.sameDayFee, 4.8, "Gaffer quotes the exact 10% same-day fee");
    assert.equal(sameDayCard.total, 52.8, "Gaffer includes the exact same-day fee");
    assert.equal(sameDayCard.memberEquipmentTotal, 43.2);
    assert.equal(sameDayCard.memberSameDayFee, 4.32, "the same-day fee is calculated after Encore");
    assert.equal(sameDayCard.memberTotal, 47.52);
    assert.equal(sameDayCard.memberSaving, 5.28, "member savings include the lower fee and never stack another member benefit");
    assert.match(modelOptions.system, /Explicitly disclose the same-day booking fee whenever sameDayFee is greater than zero/);

    facts.catalogueWindow = { start: today + 86400000, end: today + 86400000, pickupTime: "09:00", returnTime: "17:00" };
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    const nextDayCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
    assert.equal(nextDayCard.sameDayFee, 0, "tomorrow's pickup does not receive the same-day fee");
    assert.equal(nextDayCard.total, 48);
    assert.equal(nextDayCard.memberSameDayFee, 0);
    assert.equal(nextDayCard.memberTotal, 43.2);
  } finally {
    Date.now = realNow;
  }

  memberAccount = {
    membershipActive: true,
    membershipStatus: "active",
    membershipPaidThrough: Date.now() + 86400000,
    stripeSubscriptionId: "sub_eligible_fixture",
    membershipTier: "pro",
    firstCleanRentalCompletedAt: Date.now() - 86400000,
    loyaltyEligible: true,
    loyaltyLevel: 3,
    loyaltyPercent: 10,
  };
  facts.catalogueWindow = { start: Date.UTC(2030, 0, 4), end: Date.UTC(2030, 0, 6), pickupTime: "09:00", returnTime: "17:00" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const bestMemberCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(bestMemberCard.total, 130);
  assert.equal(bestMemberCard.memberSaving, 34, "the larger eligible Pro weekend benefit wins over Encore III against the corrected rental subtotal");
  assert.equal(bestMemberCard.memberTotal, 96, "chat applies one benefit, never stacks Pro weekend and Encore III");
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", bookingId:"existing-rental", messageId: "message" });
  const existingRentalCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(existingRentalCard.total, 130, "the standard catalogue estimate remains visible for comparison");
  assert.equal(existingRentalCard.memberTotal, 117, "an eligible Encore discount applies to a catalogue quote in an existing rental chat");
  assert.equal(existingRentalCard.memberSaving, 13, "the existing-rental quote uses the renter's 10% Encore level");
  assert.equal(existingRentalCard.memberBenefitLabel, "Encore · 10% rental saving", "the quote explains which member benefit was applied");
  assert.match(modelOptions.system, /Never promise a new weekend allowance/);
  assert.match(modelOptions.system, /standalone estimates, not an addition or extension quote/);
  assert.match(modelOptions.system, /Never promise a new weekend allowance/);

  memberAccount = null;
  facts.catalogueWindow = { start, end: start, pickupTime: "09:00", returnTime: "17:00" };
  calls.length = 0;
  process.env.OPENROUTER_API_KEY = "synthetic";
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const standardCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(standardCard.total, 48);
  assert.equal(standardCard.memberTotal, undefined, "a missing/failed entitlement lookup never invents member pricing");

  result.listings[0].minimumRentalDays = 3;
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const minimumCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(minimumCard.availability, "minimum_required");
  assert.equal(minimumCard.minimumRentalDays, 3);
  assert.equal(minimumCard.total, undefined, "Gaffer must not quote a period checkout rejects");
  assert(!calls.some(call => call.ref === "availability.forListing"), "stock alone cannot make a too-short rental available");
  assert.match(modelOptions.system, /"minimumRentalDays":3/);
  assert.match(modelOptions.system, /minimum_required/);
  facts.catalogueWindow = { start, end: start + 2 * 86400000, pickupTime: "09:00", returnTime: "17:00" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  const sufficientCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(sufficientCard.availability, "available");
  assert.equal(sufficientCard.days, 3);
  assert(calls.some(call => call.ref === "availability.forListing"), "a rental meeting the minimum is checked normally");
  facts.catalogueWindow = { start, end: start, pickupTime: "09:00", returnTime: "17:00" };
  for (const invalid of [0, -1, 1.5]) {
    result.listings[0].minimumRentalDays = invalid;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    const invalidCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
    assert.equal(invalidCard.availability, "minimum_check_required");
    assert.equal(invalidCard.total, undefined);
    assert(!calls.some(call => call.ref === "availability.forListing"));
    assert.match(modelOptions.system, /minimum_check_required/);
  }
  delete result.listings[0].minimumRentalDays;

  for (const invalidRate of [-5, 0, NaN, Infinity, 1e308]) {
    result.listings[0].pricing.daily = invalidRate;
    result.listings[0].daily = null;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    const invalidPriceCard = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
    assert.equal(invalidPriceCard.availability, "available", "stock remains separately checkable when the catalogue rate is invalid");
    assert.equal(invalidPriceCard.total, undefined, "an invalid catalogue rate must never become a dated quote");
    assert.equal(invalidPriceCard.perDay, undefined);
    assert.equal(invalidPriceCard.memberTotal, undefined);
  }
  result.listings[0].pricing.daily = 48;
  result.listings[0].daily = 48;

  process.env.OPENROUTER_API_KEY = "synthetic";
  for (const window of [
    { start, end: start, pickupTime: null, returnTime: null },
    { start, end: start, pickupTime: "not-a-time", returnTime: "17:00" },
  ]) {
    facts.catalogueWindow = window;
    calls.length = 0;
    await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
    assert(!calls.some(call => call.ref === "availability.forListing"), "availability is not queried without two valid exact clock times");
    const item = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
    assert.equal(item.availability, "times_required");
    assert.equal(item.daily, 48, "the published day rate may still be shown without a quote window");
    assert(!Object.hasOwn(item, "days") && !Object.hasOwn(item, "perDay") && !Object.hasOwn(item, "total"), "no rental total is emitted until the exact time window is valid");
  }

  facts.catalogueWindow = { start, end: start, pickupTime: "23:00", returnTime: "17:00" };
  calls.length = 0;
  await gafferReply.handler(ctx, { accountId: "account", messageId: "message" });
  assert(!calls.some(call => call.ref === "availability.forListing"), "a syntactically valid but impossible pickup/return order does not reach stock lookup");
  const invalidOrderItem = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(invalidOrderItem.availability, "times_required");
  assert(!Object.hasOwn(invalidOrderItem, "total"), "an invalid rental window cannot produce a quoted total");

  facts.catalogueWindow = { start, end: start, pickupTime: "09:00", returnTime: "17:00" };
  calls.length = 0;
  process.env.OPENROUTER_API_KEY = "synthetic";
  try { await gafferReply.handler({ ...ctx, runQuery: async ref => { if (ref === "chat._gafferContext") return facts; throw Error("Synthetic index failure"); } }, { accountId: "account", messageId: "message" }); }
  finally { if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  assert.match(modelOptions.system, /"lookupUnavailable":true/);
  assert.match(modelOptions.system, /empty or failed lookup does not prove an item is not stocked/i);
  facts.catalogueWindow = { start, end: start, pickupTime: "09:00", returnTime: "17:00" };
  calls.length = 0;
  const stockFailureCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      calls.push({ ref, args });
      if (ref === "chat._gafferContext") return facts;
      if (ref === "gafferCatalogue.lookup") return result;
      if (args?.listingId === "listing") throw Error("Synthetic availability index failure");
      throw Error("Unexpected query");
    },
  };
  process.env.OPENROUTER_API_KEY = "synthetic";
  try { await gafferReply.handler(stockFailureCtx, { accountId: "account", messageId: "message" }); }
  finally { if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  const stockFailureItem = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert.equal(stockFailureItem.availability, "unchecked");
  assert.equal(stockFailureItem.total, 48, "Published rate can still produce a date-specific quote when only the stock check fails");
  assert.match(modelOptions.system, /"availability":"unchecked"/);
  assert.match(modelOptions.system, /\"total\":48/);
  assert.match(modelOptions.system, /stock could not be verified/i);

  const rentalChat = load("convex/chat.ts");
  const contextAccount = put("accounts", { _id: "gaffer-window-account", email: "window@example.invalid" });
  const contextBooking = put("bookings", {
    _id: "gaffer-window-booking",
    accountId: contextAccount._id,
    status: "pending_payment",
    fulfilment: "pickup",
    pickupTime: "09:00",
    returnTime: "17:00",
    lineItems: [
      { listingId: "listing", title: "Sony FX3 camera", qty: 1, start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), pickupTime: "10:00", returnTime: "17:00" },
      { listingId: "listing", title: "Lens", qty: 1, start: Date.UTC(2030, 0, 3), end: Date.UTC(2030, 0, 4), pickupTime: "13:00", returnTime: "18:00" },
    ],
  });
  put("messages", { accountId: contextAccount._id, bookingId: contextBooking._id, sender: "renter", text: "Do you have a Sony FX3 for the same dates?", at: Date.now() });
  const projectedContext = await rentalChat._gafferContext.handler({ db: rentalDb, scheduler: { runAfter: async () => {} } }, { accountId: contextAccount._id, focusBookingId: contextBooking._id });
  assert.equal(projectedContext.catalogueWindow, null, "different rental line dates and times cannot be collapsed into a synthetic catalogue window");
  calls.length = 0;
  const projectedChatCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      calls.push({ ref, args });
      if (ref === "chat._gafferContext") return projectedContext;
      if (ref === "chat._gafferRentalBenefitAccount") return memberAccount;
      if (ref === "gafferCatalogue.lookup") return result;
      if (args?.listingId === "listing") return stockResult;
      throw Error("Unexpected query");
    },
  };
  process.env.OPENROUTER_API_KEY = "synthetic";
  try { await gafferReply.handler(projectedChatCtx, { accountId: contextAccount._id, bookingId: contextBooking._id, messageId: projectedContext.latestRenterId }); }
  finally { if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  const mismatchedWindowItem = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert(!calls.some(call => call.ref === "availability.forListing"), "Gaffer must not check stock against an aggregate span no rental line uses");
  assert.equal(mismatchedWindowItem.availability, "dates_required");
  assert.equal(mismatchedWindowItem.total, undefined, "a mixed-period booking cannot produce a misleading price quote");

  contextBooking.lineItems[1] = {
    ...contextBooking.lineItems[1],
    start: contextBooking.lineItems[0].start,
    end: contextBooking.lineItems[0].end,
    pickupTime: contextBooking.lineItems[0].pickupTime,
    returnTime: contextBooking.lineItems[0].returnTime,
  };
  const alignedProjection = await rentalChat._gafferContext.handler({ db: rentalDb, scheduler: { runAfter: async () => {} } }, { accountId: contextAccount._id, focusBookingId: contextBooking._id });
  assert.deepEqual(alignedProjection.catalogueWindow, { start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), pickupTime: "10:00", returnTime: "17:00" }, "one consistent line window uses line-level times instead of unrelated booking defaults");
  calls.length = 0;
  const alignedChatCtx = { ...projectedChatCtx, runQuery: async (ref, args) => {
    calls.push({ ref, args });
    if (ref === "chat._gafferContext") return alignedProjection;
    if (ref === "chat._gafferRentalBenefitAccount") return memberAccount;
    if (ref === "gafferCatalogue.lookup") return result;
    if (args?.listingId === "listing") return stockResult;
    throw Error("Unexpected query");
  } };
  process.env.OPENROUTER_API_KEY = "synthetic";
  try { await gafferReply.handler(alignedChatCtx, { accountId: contextAccount._id, bookingId: contextBooking._id, messageId: alignedProjection.latestRenterId }); }
  finally { if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  const alignedStockCheck = calls.find(call => call.ref === "availability.forListing");
  assert(alignedStockCheck, "a booking whose lines share one verified period still gets a live check");
  assert.equal(alignedStockCheck.args.start, Date.UTC(2030, 0, 1));
  assert.equal(alignedStockCheck.args.end, Date.UTC(2030, 0, 2));
  assert.equal(alignedStockCheck.args.pickupTime, "10:00");
  assert.equal(alignedStockCheck.args.returnTime, "17:00");

  contextBooking.lineItems = contextBooking.lineItems.map(line => ({ ...line, pickupTime: null, returnTime: null }));
  const explicitNullProjection = await rentalChat._gafferContext.handler({ db: rentalDb, scheduler: { runAfter: async () => {} } }, { accountId: contextAccount._id, focusBookingId: contextBooking._id });
  assert.deepEqual(explicitNullProjection.catalogueWindow, { start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), pickupTime: null, returnTime: null }, "explicitly unknown line clocks are not replaced with booking-level defaults");
  calls.length = 0;
  const explicitNullChatCtx = { ...alignedChatCtx, runQuery: async (ref, args) => {
    calls.push({ ref, args });
    if (ref === "chat._gafferContext") return explicitNullProjection;
    if (ref === "chat._gafferRentalBenefitAccount") return memberAccount;
    if (ref === "gafferCatalogue.lookup") return result;
    if (args?.listingId === "listing") return stockResult;
    throw Error("Unexpected query");
  } };
  process.env.OPENROUTER_API_KEY = "synthetic";
  try { await gafferReply.handler(explicitNullChatCtx, { accountId: contextAccount._id, bookingId: contextBooking._id, messageId: explicitNullProjection.latestRenterId }); }
  finally { if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  const explicitNullItem = calls.find(call => call.ref === "chat._postBot").args.meta.catalogueItems[0];
  assert(!calls.some(call => call.ref === "availability.forListing"), "unknown line clocks cannot produce a stock result");
  assert.equal(explicitNullItem.availability, "times_required");
  assert.equal(explicitNullItem.total, undefined);
  console.log("PASS rental Gaffer catalogue: indexed bounded examples, non-rentable exclusion, honest unknown availability and action wiring; synthetic data only.");
})().catch(error => { console.error(error); process.exitCode = 1; });

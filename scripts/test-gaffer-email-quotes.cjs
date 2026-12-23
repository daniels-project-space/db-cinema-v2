const assert = require("node:assert/strict");
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : ["2026-11-01T12:00:00Z"])); }
  static now() { return new RealDate("2026-11-01T12:00:00Z").getTime(); }
};
const { load, setMock, db, put, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");
const { LIVE_FX3_BODY_KIT, LIVE_REMUS_45 } = require("./lib/gafferLiveCatalogueFixtures.cjs");
const { alternativeBudgetCapsInConversation, alternativeQuoteWithinBudget, alternativesAllowedInConversation, alternativesAllowedForSubject, clarifiedCategoryQuantities, explicitlyAllowsAlternatives, explicitlyRequestsOptionalAddOns, optionalAddOnsAllowedInConversation, shouldSuggestOptionalAddOns, minimumRentalBasketLines } = load("shared/gafferEmailQuote.ts");
const budgetQuestion = {role:"assistant",content:"Is your alternative budget per day, per item, or for the full rental?"};
assert.deepEqual(alternativeBudgetCapsInConversation([{role:"user",content:"Nothing over £30 please."},budgetQuestion,{role:"user",content:"Per day."},{role:"user",content:"Alternatives are welcome."}]), [{amountPence:3000,basis:"per_day",inclusive:true}], "a clarified cap remains binding after later consent");
assert.deepEqual(alternativeBudgetCapsInConversation([{role:"user",content:"Under £25."},budgetQuestion,{role:"user",content:"Per item."}]), [{amountPence:2500,basis:"per_item",inclusive:false}], "punctuation does not lose a clarified per-item cap");
const perItemFixture = {timed:true,stockVerified:true,complete:true,total:40,days:1,requests:[{lines:[{alternative:true,quantity:2,total:40}]}]};
assert.equal(alternativeQuoteWithinBudget(perItemFixture,{amountPence:2000,basis:"per_item",inclusive:true}),true,"per-item caps account for requested quantity");
assert.equal(alternativeQuoteWithinBudget({...perItemFixture,sameDayFee:4},{amountPence:2000,basis:"per_item",inclusive:true}),false,"same-day surcharge cannot silently exceed the per-item cap");
assert.equal(alternativeQuoteWithinBudget(perItemFixture,{amountPence:2000,basis:"per_item",inclusive:false}),false,"under excludes an exact per-item match");
assert.deepEqual(alternativeBudgetCapsInConversation([{role:"user",content:"Under £20 per day."},{role:"user",content:"Actually, up to £40 per day."}]), [{amountPence:4000,basis:"per_day",inclusive:true}], "an explicit revised budget replaces the earlier amount");
assert.deepEqual(alternativeBudgetCapsInConversation([{role:"user",content:"Under £20 per day."},{role:"user",content:"Under £50 for the whole rental."}]).length, 2, "different bounds without a clear correction must both hold");
assert.deepEqual(alternativeBudgetCapsInConversation([{role:"user",content:"Under £50 for the whole rental."},{role:"user",content:"Under £20 per day."},{role:"user",content:"Actually up to £40 per day."}]), [{amountPence:5000,basis:"rental_total",inclusive:false},{amountPence:4000,basis:"per_day",inclusive:true}], "revising the daily cap does not remove a separate total limit");
const { brandedEmailHtml } = load("shared/emailBrand.ts");
const { normalizeEquipmentQuantityAnswers, unresolvedEquipmentQuoteFields } = load("shared/equipmentIdentity.ts");
const hasUnresolvedAmbiguousQuantityAnswer = messages => unresolvedEquipmentQuoteFields(normalizeEquipmentQuantityAnswers(messages)).size > 0;
assert.equal(normalizeEquipmentQuantityAnswers([{role:"assistant",content:"How many cameras would you like, and for how many days?"},{role:"user",content:"Two, please."}])[1].content,"Two, please.","An answer to multiple questions is never silently assigned to camera quantity");
assert.equal(hasUnresolvedAmbiguousQuantityAnswer([{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two."},{role:"user",content:"Make it two cameras."},{role:"user",content:"Make it one lens."}]),false,"explicitly clarified counts resolve the ambiguity");
assert.equal(hasUnresolvedAmbiguousQuantityAnswer([{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two."},{role:"user",content:"Two cameras and one lens."}]),false,"a combined answer resolves both counts");
const ambiguousDurationHistory = [{role:"user",content:"Quote an FX3 from 3 November 2026 to 5 November 2026."},{role:"assistant",content:"How many cameras would you like, and for how many days?"},{role:"user",content:"Two."},{role:"user",content:"Two cameras."}];
assert.equal(hasUnresolvedAmbiguousQuantityAnswer(ambiguousDurationHistory),true,"clarifying only the number of cameras must not silently preserve an earlier duration");
assert.equal(hasUnresolvedAmbiguousQuantityAnswer([...ambiguousDurationHistory,{role:"user",content:"Pickup 4 November 2026."}]),true,"a pickup date alone cannot restore an earlier return");
assert.equal(hasUnresolvedAmbiguousQuantityAnswer([...ambiguousDurationHistory,{role:"user",content:"Not three days."}]),true,"a rejected duration cannot resolve the ambiguity");
assert.equal(hasUnresolvedAmbiguousQuantityAnswer([...ambiguousDurationHistory,{role:"user",content:"For three days."}]),false,"a separate explicit duration resolves the ambiguity");
assert.equal(clarifiedCategoryQuantities([{role:"user",content:"Two cameras and one lens."}], [{subject:"FX3",itemType:"camera-body"},{subject:"35mm lens",itemType:"lens"},{subject:"50mm lens",itemType:"lens"}]),null,"an unnamed category count cannot select between two lenses");
assert.deepEqual(clarifiedCategoryQuantities([{role:"user",content:"Two cameras."},{role:"user",content:"Please remove the lens."}], [{subject:"FX3",itemType:"camera-body"}]),[{index:0,quantity:2}],"removing a lens leaves the camera count intact");
assert.deepEqual(clarifiedCategoryQuantities([{role:"user",content:"Two cameras."},{role:"user",content:"Please add a camera."}], [{subject:"FX3",itemType:"camera-body"}]),[],"adding a camera invalidates the prior camera count");
assert.deepEqual(clarifiedCategoryQuantities([{role:"user",content:"Two cameras."},{role:"user",content:"Please replace the lens with a camera."}], [{subject:"FX3",itemType:"camera-body"}]),[],"mixed-category changes do not preserve potentially stale counts");
const { spokenRentalItem, spokenPackingReview } = load("src/lib/voiceQuoteFormatting.ts");
assert.equal(spokenRentalItem("wireless microphone kits", "4x RØDE Wireless PRO Transmitters with Two Receivers", 1, 2),
  "two wireless microphone kits from the RØDE Wireless PRO bundle", "spoken counts should describe the requested kits, not repeat the listing's transmitter count");
assert.equal(spokenPackingReview("DJI Mic 2 Wireless Kit with Two Transmitters", ["1 × DJI Mic 2 wireless", "2x transmitter", "1x receiver", "1x charging case"]),
  "DJI Mic 2 Wireless Kit with Two Transmitters includes two transmitters, one receiver, and one charging case. I can't yet confirm the other listed accessories.");
assert.equal(explicitlyAllowsAlternatives("I'm open to a body-only alternative."), true);
assert.equal(explicitlyAllowsAlternatives("I'm not open to alternatives."), false);
assert.equal(explicitlyAllowsAlternatives("Don't suggest alternatives."), false);
assert.equal(explicitlyAllowsAlternatives("Don't suggest accessories, but alternatives are welcome."), true, "a refusal of extras is not a refusal of alternative equipment");
assert.equal(explicitlyAllowsAlternatives("I'm not willing to pay for delivery, but alternatives are welcome."), true, "a refusal of delivery must not suppress a separately requested alternative");
assert.equal(explicitlyAllowsAlternatives("I'm not willing to accept an alternative."), false);
assert.equal(explicitlyAllowsAlternatives("Alternatives are fine if they cost under £30."), false, "a price condition cannot grant unconditional substitution consent");
for (const restriction of ["Alternatives are welcome, maximum £30.", "Alternatives are fine under £30.", "Alternatives are welcome, but only cheaper ones."]) {
  assert.equal(explicitlyAllowsAlternatives(restriction), false, `a price limit must not authorize unrestricted alternatives: ${restriction}`);
  assert.equal(alternativesAllowedInConversation([{ role: "user", content: restriction }, { role: "user", content: "3 November please." }]), false, "a date follow-up must preserve the price restriction");
}
for (const restriction of ["except the FX30", "except for the FX30", "excluding the FX30", "other than the FX30", "but not the FX30"]) {
  const message = `Alternatives are welcome ${restriction}.`;
  assert.equal(explicitlyAllowsAlternatives(message), false, `a model exclusion cannot authorize an unrestricted substitute: ${restriction}`);
  assert.equal(alternativesAllowedForSubject([{ role: "user", content: message }], "Sony FX3"), false, "the original request must not silently authorize a prohibited substitute");
}
assert.equal(explicitlyAllowsAlternatives("Alternatives are welcome if the requested camera is unavailable."), true, "a stock-only condition remains compatible with substitution");
for (const condition of ["Alternatives are welcome, but they must be Canon.", "Alternatives are welcome, only full-frame.", "Alternatives are fine, but they must have autofocus."]) {
  assert.equal(explicitlyAllowsAlternatives(condition), false, `unverified brand and feature conditions cannot grant unrestricted substitution: ${condition}`);
}
for (const condition of ["They must be Canon.", "They must have autofocus.", "Only Canon please."]) {
  assert.equal(alternativesAllowedInConversation([{role:"user",content:"Alternatives are welcome."},{role:"user",content:condition},{role:"user",content:"3 November please."}]), false, `later brand or feature constraints persist through a date follow-up: ${condition}`);
}
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: "Alternatives are fine only if they cost under £30." }]), false, "a later condition narrows earlier consent");
for (const restriction of ["Only if cheaper, please.", "Only if under £30.", "But not the FX30.", "No more than £30 please."]) {
  assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: restriction }, { role: "user", content: "3 November please." }]), false, `a follow-up restriction must not allow an unrestricted substitute: ${restriction}`);
  assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: restriction }, { role: "user", content: "Actually, alternatives are welcome." }]), true, "later explicit permission may supersede an earlier restriction");
}
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: "Don't suggest accessories." }]), true, "an unrelated follow-up does not revoke alternative permission");
const scopedAlternatives = [{ role: "user", content: "Please quote the FX3 and the a7 III. Alternatives are welcome only for the FX3." }, { role: "user", content: "3 November 2026 please." }];
assert.equal(alternativesAllowedForSubject(scopedAlternatives, "Sony FX3 camera body"), true, "an explicitly scoped alternative remains available for the named item");
assert.equal(alternativesAllowedForSubject(scopedAlternatives, "Sony a7 III camera body"), false, "consent for one item must not authorize substitution of another");
assert.equal(alternativesAllowedForSubject([{ role: "user", content: "Alternatives are welcome for the FX3." }], "Sony a7 III"), false, "a named scope stays local even without the word only");
const prefixedScope = [{ role: "user", content: "Only FX3 alternatives are welcome." }, { role: "user", content: "3 November 2026, pickup 10am and return 6pm." }];
assert.equal(alternativesAllowedForSubject(prefixedScope, "Sony FX3"), true, "a prefixed item scope allows alternatives for its named model");
assert.equal(alternativesAllowedForSubject(prefixedScope, "Sony a7 III"), false, "a prefixed item scope must not authorize substituting other models");
assert.equal(alternativesAllowedForSubject([{ role: "user", content: "Alternatives are welcome for the camera." }], "Sony FX3"), false, "an unnamed scope is clarified rather than guessed");
for (const scope of [
  [{ role: "user", content: "Alternatives are welcome only for the Sony 24–70mm lens." }, { role: "user", content: "3 November please." }],
  [{ role: "assistant", content: "Would you like alternatives for the Sony 24–70mm lens?" }, { role: "user", content: "Yes please." }, { role: "user", content: "3 November please." }],
]) {
  assert.equal(alternativesAllowedForSubject(scope, "Sony 24-70mm lens"), true, "lens-scoped consent survives later date clarification");
  assert.equal(alternativesAllowedForSubject(scope, "Sony 70-200mm lens"), false, "consent for one focal length does not cover another");
  assert.equal(alternativesAllowedForSubject(scope, "Canon 24-70mm lens"), false, "a named brand remains part of the scope");
  assert.equal(alternativesAllowedForSubject(scope, "Sony FX3 camera"), false, "lens consent never covers the camera");
  assert.equal(alternativesAllowedForSubject(scope, "Sony FX3 camera with 24-70mm lens"), false, "lens consent never covers a camera package mentioning that lens");
}
assert.equal(alternativesAllowedForSubject([...scopedAlternatives, { role: "user", content: "Actually, alternatives are welcome." }], "Sony a7 III"), true, "a later unqualified permission supersedes the old scope");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "What dates?" }, { role: "user", content: "20 November at 10am." }]), true, "a date follow-up must retain the renter's preference");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: "Actually, no alternatives." }]), false, "a later refusal supersedes consent");
for (const preference of ["Actually, only the original please.", "Actually, I only want the FX3.", "Only the FX3 please.", "Only the 35mm lens please.", "I only want the 24–70mm lens."]) {
 assert.equal(alternativesAllowedInConversation([{role:"user",content:"Alternatives are welcome."},{role:"user",content:preference},{role:"user",content:"Friday at 10am."}]),false,`an exact-item correction revokes earlier consent: ${preference}`);
}
assert.equal(alternativesAllowedInConversation([{role:"user",content:"Only 35mm alternatives are welcome."}]),true,'a scoped request for alternatives is not mistaken for exact-only refusal');
assert.equal(alternativesAllowedInConversation([{role:"user",content:"Alternatives are welcome, but actually only the original please."}]),false,'a conflicting exact-item qualification cannot authorize a substitution');
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: "Actually, I don't want any alternatives." }, { role: "user", content: "Friday at 10am." }]), false, "a natural-language refusal must revoke earlier consent across follow-ups");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "user", content: "I don't want delivery, but alternatives are welcome." }]), true, "a refusal of delivery must not revoke alternative consent");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "No alternatives." }, { role: "user", content: "Actually, alternatives are welcome." }]), true, "a later explicit change supersedes an earlier refusal");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "Alternatives are welcome." }, { role: "user", content: "20 November." }]), false, "Gaffer cannot give itself permission");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "The FX3 is unavailable. Would you like me to suggest alternatives?" }, { role: "user", content: "Yes please!" }, { role: "assistant", content: "What dates?" }, { role: "user", content: "3 November." }]), true, "an answer to the actual alternatives question remains effective through date follow-ups");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "Would you like to see alternatives?" }, { role: "user", content: "No thanks." }]), false, "a direct refusal supersedes earlier permission");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "Would you like to see alternatives?" }, { role: "user", content: "No, thank you." }, { role: "user", content: "Friday at 10am." }]), false, "punctuated refusal must revoke earlier alternative permission");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "Would you like delivery or alternatives?" }, { role: "user", content: "Yes" }]), false, "an ambiguous answer cannot authorize a substitution");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "Would you like delivery? Would you like to see alternatives?" }, { role: "user", content: "Yes" }]), false, "yes to multiple questions cannot authorize substitutions");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "Would you like me to suggest alternatives?" }, { role: "user", content: "Yes please, for 3 November at 10am." }]), true, "an affirmative answer with dates should allow alternatives");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "Would you like to see alternatives?" }, { role: "user", content: "No thanks, for 3 November at 10am." }]), false, "a refusal with dates should override earlier consent");
assert.equal(alternativesAllowedInConversation([{ role: "assistant", content: "Would you like me to suggest alternatives?" }, { role: "user", content: "Yes, but only the original on Friday." }]), false, "qualified agreement must not permit substitutions");
const confirmedScopedQuestion = [{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "Would you like alternatives for the FX3?" }, { role: "user", content: "Yes please." }, { role: "user", content: "3 November." }];
assert.equal(alternativesAllowedForSubject(confirmedScopedQuestion, "Sony FX3"), true);
assert.equal(alternativesAllowedForSubject(confirmedScopedQuestion, "Sony a7 III"), false, "a later scoped confirmation narrows earlier general permission");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are welcome." }, { role: "assistant", content: "Would you like alternatives for the FX3?" }, { role: "user", content: "No thanks." }]), false, "a refusal of a scoped offer must not fall back to prior consent");
assert.equal(explicitlyRequestsOptionalAddOns("What else should I add to my camera kit?"), true);
assert.equal(explicitlyRequestsOptionalAddOns("Could you recommend an ND filter for this lens?"), true);
assert.equal(explicitlyRequestsOptionalAddOns("Please quote the FX3 camera body for Friday."), false);
assert.equal(explicitlyRequestsOptionalAddOns("Please quote the FX3 camera body only, no lens or accessories."), false);
assert.equal(shouldSuggestOptionalAddOns("Please quote an FX3 for a low-light interview."), true);
assert.equal(shouldSuggestOptionalAddOns("Please quote an FX3 body only for a low-light interview."), false);
assert.equal(shouldSuggestOptionalAddOns("Is the FX3 available on Friday?"), false);
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview, please." }, { role: "user", content: "No extras." }, { role: "user", content: "10am until 6pm." }]), false, "a later date must not undo the renter's no-extras preference");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview." }, { role: "user", content: "I don't need any accessories." }, { role: "user", content: "10am until 6pm." }]), false, "a natural refusal of extras survives later date details");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "I don't need delivery, but please suggest accessories." }]), true, "refusing delivery does not refuse accessories");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "Camera only." }, { role: "user", content: "It's for an interview." }]), false, "context alone does not revoke an explicit refusal");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "Camera only." }, { role: "user", content: "Actually, recommend a lens." }]), true, "a later explicit request can change their preference");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "Camera only." }, { role: "assistant", content: "I recommend a lens." }, { role: "user", content: "Friday at 10am." }]), false, "the assistant cannot revoke the customer's preference");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "Camera only." }, { role: "assistant", content: "Would you like me to recommend accessories?" }, { role: "user", content: "Yes please!" }, { role: "user", content: "Friday at 10am." }]), true, "a direct yes to an add-on question changes the customer's preference");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "assistant", content: "Would you like a lens or delivery?" }, { role: "user", content: "Yes please" }]), false, "an ambiguous answer cannot authorize an add-on");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "assistant", content: "Would you like delivery? Would you like some accessories?" }, { role: "user", content: "Yes please" }]), false, "yes to multiple questions cannot authorize accessories");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "assistant", content: "Would you like a gimbal?" }, { role: "user", content: "Yes please" }]), false, "a specific request must not receive a different accessory");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview." }, { role: "assistant", content: "Would you like some accessories?" }, { role: "user", content: "No thanks." }, { role: "user", content: "Friday at 10am." }]), false, "a direct refusal overrides shoot context after a date follow-up");
for (const answer of ["Yes, but only if they're free.", "Yes, if they cost nothing.", "No, not now."]) {
  assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview." }, { role: "assistant", content: "Would you like some accessories?" }, { role: "user", content: answer }, { role: "user", content: "Friday at 10am." }]), false, `an unverified condition or refusal must not become blanket add-on consent: ${answer}`);
}
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview." }, { role: "assistant", content: "Would you like some accessories?" }, { role: "user", content: "No, thanks." }, { role: "user", content: "Friday at 10am." }]), false, "punctuated refusal overrides contextual upselling");
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "An FX3 for an interview. Please don't recommend any accessories." }]), false, "a refusal phrased as an instruction must override a shoot context");
assert.equal(explicitlyRequestsOptionalAddOns("Please don't recommend any accessories."), false, "a negated recommendation is not a request for extras");
assert.equal(shouldSuggestOptionalAddOns("For an interview, do not suggest any lenses."), false);
assert.equal(optionalAddOnsAllowedInConversation([{ role: "user", content: "Don't recommend any accessories." }, { role: "user", content: "Actually, recommend a lens." }]), true, "a later explicit request can reverse the refusal");
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Don't recommend any accessories, but alternatives are welcome." }]), true, "refusing accessories does not refuse substitutions");
for (const [alias, file] of Object.entries({
  "@/lib/pricing": "src/lib/pricing.ts", "@/lib/membership": "src/lib/membership.ts",
  "@/lib/dates": "src/lib/dates.ts", "@/lib/mount": "src/lib/mount.ts",
  "@/lib/compat": "src/lib/compat.ts", "@/lib/kitRank": "src/lib/kitRank.ts", "@/lib/site": "src/lib/site.ts",
})) setMock(alias, load(file));
const availability = load("convex/availability.ts"), ctx = { db };
putFreshSharedStock();
const unit = (name, quantityOwned) => put("inventory_units", { name, quantityOwned, active: true });
const rode = unit("Rode pool", 2), djiOne = unit("DJI 1 pool", 1), djiTwo = unit("DJI 2 pool", 1), camera = unit("Camera pool", 2);
function listing(title, pool, daily, day3, itemType = "wireless-mic") {
  return put("listings", { title, slug: title.toLowerCase().replace(/\W+/g, "-"), itemType, active: true, pricing: { daily, day3 }, components: [{ inventoryUnitId: pool._id, qty: 1 }], inventoryFacts: { owned: true, contents: [title] } });
}
const a = listing("Rode Mic Pro Kit", rode, 24, 20);
const duplicate = listing("Rode Mic Pro Kit alternative account", rode, 24, 20);
const b = listing("DJI Mic Wireless Kit with 2x Lavalier Microphones", djiOne, 12, 10), c = listing("DJI Mic 2 Wireless Kit with Two Transmitters", djiTwo, 18, 15);
b.inventoryFacts.contents = [
  "1 × DJI Wireless Mics", "2x transmitter", "1x receiver", "1x charging case",
  "2x DJI Mic transmitters", "1x DJI Mic receiver", "1x DJI audio cable",
  "1x DJI Mic charging case", "1x DJI Mic carrying case", "2x DJI Lavalier microphones",
];
b.inventoryFacts.reviewRequired = false;
const cameraListing = listing("Sony FX3 Body", camera, 60, 50, "camera-body");
cameraListing.specs = { mount: "Sony E", coverage: "ff" };
const lens = listing("Sony FE 24-70mm GM Lens", unit("Sony E lens pool", 1), 18, 14, "lens");
lens.specs = { mount: "Sony E", coverage: "ff", focalLength: "24-70mm", filterThreadMm: 82 };
const filter = listing("82mm Variable ND Filter", unit("82mm filter pool", 1), 12, 9, "nd-filter");
filter.specs = { filterThreadMm: 82 };
const listings = [a, duplicate, b, c, cameraListing, lens, filter];
const remusLens = listing("Blazar Remus 45mm T2 1.5× PL Anamorphic Lens", unit("Remus 45mm pool", 1), 37, 32, "lens");
remusLens.specs = { mount: "PL", lensClass: "cine" };
const twoRodeSetOffer = listing("4x RØDE Wireless PRO Transmitters with Two Receivers", rode, 42, 36, "recorder");
twoRodeSetOffer.components[0].qty = 2;
twoRodeSetOffer.inventoryFacts = { owned: true, reviewRequired: false, contents: [
  "2 × Rode Wireless Mic Pro set", "4x transmitter", "2x receiver", "4x lavalier mic", "2x smart charge case",
] };
let intent, finalRace = false, stockFailure = false, finalReadFailures = 0, stockReads = 0, sharedRefreshes = 0, facts, additionalAnswerForTest = "", suggestionsForTest = [];
let minimumStockMode = "available", minimumCombinedConflict = false, stockQueries = [], stockRefreshItems = [], understandingPrompt = "";
let recommendationAvailable = true, recommendationEligible = true, lensRecommendationUnavailable = false, legacyCatalogMode = false;
let accountBookingsForTest = null;
let addonRaceBookings = undefined;
let addonRaceReads = 0;
let stockRefreshUnavailable = false;
const recommendationCalls = [];
setMock("convex/browser", { ConvexHttpClient: class {
  constructor() { if (stockRefreshUnavailable) this.action = undefined; }
  async action(_name, args) { sharedRefreshes++; stockRefreshItems.push(args.items); return { checkedAt: Date.now(), cached: true }; }
  async query(name, args) {
    if (name === "accounts.me" && args.token === "synthetic-other") return {email:"other@example.invalid",name:"Other",favorites:[]};
    if (name === "accounts.myBookings" && args.token === "synthetic-other") return [];
    if (name === "accounts.me" && accountBookingsForTest) return {email:"renter@example.invalid",name:"Renter",favorites:[]};
    if (name === "accounts.myBookings" && accountBookingsForTest) {
      if (addonRaceBookings !== undefined && ++addonRaceReads > 1) return addonRaceBookings;
      return accountBookingsForTest;
    }
    if (name === "catalog.getListingBySlug") return listings.find(x => x.slug === args.slug) ?? null;
    if (name === "catalog.listListings") return listings.slice(0, args.limit ?? 500);
    if (name === "catalog.byItemType") {
      if (legacyCatalogMode) throw Error("BadConvexFunctionIdentifier");
      return listings.filter(x => args.types.includes(x.itemType));
    }
    if (name === "catalog.listingsByIds") return listings.filter(x => args.ids.includes(x._id));
    if (name === "liveRecommendations.options") {
      recommendationCalls.push(args);
      const group = args.groups[0];
      const recommended = group.types.includes("lens") && !lensRecommendationUnavailable ? lens : group.types.includes("nd-filter") ? filter : group.types.includes("battery") ? { ...lens, _id: 'battery-fixture', slug: 'battery-fixture', title: 'Compatible camera battery', itemType: 'battery' } : group.types.includes("camera-body") ? cameraListing : null;
      const options = recommendationAvailable && recommended ? [{
        _id: recommended._id, listingId: recommended._id, slug: recommended.slug, title: recommended.title, itemType: recommended.itemType,
        pricing: recommended.pricing, specs: recommended.specs, inventoryFacts: recommended.inventoryFacts,
        image: null, imageSources: [], available: true, automaticEligible: recommendationEligible,
      }] : [];
      return { groups: { [group.key]: { options, ready: true } } };
    }
    if (name.startsWith("availability.")) {
      stockReads++;
      stockQueries.push({ name, args });
      if (stockFailure) throw Error("Transient stock outage");
      if (["availability.forListing", "availability.forTimeSlots"].includes(name) && args.listingId === b._id && args.end > args.start) {
        if (minimumStockMode === "failure") throw Error("Minimum-period stock outage");
        if (minimumStockMode === "unavailable") return { available: 0 };
      }
      if (["availability.forCart", "availability.forCartLines", "availability.forCheckoutTimeSlots"].includes(name) && finalReadFailures > 0) {
        finalReadFailures--;
        throw Error("Transient final stock outage");
      }
      if (["availability.forCart", "availability.forCartLines", "availability.forCheckoutTimeSlots"].includes(name) && finalRace) rode.quantityOwned = 0;
      const result = await availability[name.slice("availability.".length)].handler(ctx, args);
      if (minimumCombinedConflict && name === "availability.forCart" && args.items.some(item => item.listingId === b._id && item.end > item.start)) {
        const other = args.items.find(item => item.listingId !== b._id) ?? args.items[0];
        result[other.listingId] = { ...result[other.listingId], ok: false };
      }
      return result;
    }
    throw Error(`Unexpected query ${name}`);
  }
} });
setMock("@/lib/ai", { generateBotObject: async ({ prompt }) => {
  if (prompt.startsWith("You parse")) { understandingPrompt = prompt; return intent; }
  facts = prompt;
  return { reply: "Here is the checked proposal.", suggestions: suggestionsForTest, humanRequested: false, additionalAnswer: additionalAnswerForTest };
} });
process.env.OPENROUTER_API_KEY = "isolated-no-provider-calls";
const { handleChat, unitsPerEnquiryOffer } = load("src/lib/gaffer.ts"), { formatGafferEmailReply, hasSpecificModelQuoteMismatch } = load("src/lib/inboundEmail.ts"), { gafferEmailQuoteIntro } = load("shared/gafferEmailQuote.ts"), { buildGafferAddonRequestDraft } = load("shared/gafferAddonRequestDraft.ts");
const validAddonDraft = buildGafferAddonRequestDraft({addonBookingId:'booking-123',title:'Sony 24-70mm lens',addonStart:'2030-11-10',addonEnd:'2030-11-13',addonPickupTime:'09:00',addonReturnTime:'18:00'});
assert.match(validAddonDraft.text,/Sony 24-70mm lens.*2030-11-10 to 2030-11-13.*pickup at 09:00.*return at 18:00/);
assert.doesNotMatch(validAddonDraft.text,/booking-123/,'the draft does not expose an internal booking id');
assert.equal(buildGafferAddonRequestDraft({addonBookingId:'booking-123',title:'Sony 24-70mm lens',addonStart:'2030-11-10',addonEnd:'2030-11-10',addonPickupTime:'18:00',addonReturnTime:'09:00'}),null,'the handoff refuses reversed same-day rental clocks');
assert.equal(buildGafferAddonRequestDraft({addonBookingId:'booking-123',title:'Sony 24-70mm lens',addonStart:'2030-03-31',addonEnd:'2030-03-31',addonPickupTime:'01:30',addonReturnTime:'04:00'}),null,'the handoff refuses nonexistent London daylight-saving times');
assert.equal(buildGafferAddonRequestDraft({addonBookingId:'booking-123',title:'Sony 24-70mm lens',addonStart:'2030-11-10',addonEnd:'2030-11-13',addonPickupTime:null,addonReturnTime:'18:00'}),null,'the handoff never invents a missing pickup time');
assert.equal(unitsPerEnquiryOffer({ title: "5x mics", itemType: "wireless-mic", inventoryFacts: { contents: ["1 × DJI Wireless Mics", "2x transmitter", "1x receiver"] } }, "wireless mic kits"), 1, "reviewed contents override inflated marketing-title counts");
assert.equal(unitsPerEnquiryOffer(b, "wireless microphone kits"), 1, "transmitters, receivers, cables and carrying cases must not inflate a complete-kit count");
assert.equal(unitsPerEnquiryOffer({ itemType: "wireless-mic", inventoryFacts: { contents: ["2 × Rode Wireless Mic Pro set", "2x transmitter", "1x receiver", "2x lavalier mic", "1x smart charge case"] } }, "wireless microphone kits"), 2, "an explicitly reviewed pack of two complete sets still supplies two kits");
const mixedLenses = { itemType: "lens", inventoryFacts: { contents: ["1 × Sony 24-70mm lens", "1 × Sony 70-200mm lens", "1 × Sony 35mm lens"] } };
assert.equal(unitsPerEnquiryOffer(mixedLenses, "lenses"), 3);
assert.equal(unitsPerEnquiryOffer(mixedLenses, "Sony 24-70mm"), 1, "different focal lengths cannot count as multiple copies of the requested lens");
assert.equal(unitsPerEnquiryOffer({ itemType: "lens", inventoryFacts: { contents: ["2 × Sony 24-70mm f/2.8 lens"] } }, "Sony 24-70mm f2.8"), 2, "model boundaries must preserve equivalent aperture notation");
const { equipmentOfferLabel, equipmentRequestLabel, equipmentModelsMatch } = load("shared/equipmentIdentity.ts");
assert.equal(equipmentModelsMatch("FX 3", "Sony FX3 camera body"), true, "the shared identity matcher accepts spaced FX3 spelling");
assert.equal(equipmentModelsMatch("FX 3", "Sony FX6 camera body"), false, "the shared identity matcher rejects a different camera model");
assert.equal(equipmentModelsMatch("Sony a7 III", "Sony a7 IV camera body"), false, "the shared identity matcher rejects adjacent A7 generations");
assert.equal(equipmentOfferLabel("Sony FX 3 Cinema Camera Full Frame Mirrorless 4k Sony fx3 (same sensor as a7siii"), "Sony FX3 camera body");
assert.equal(equipmentRequestLabel("Sony FX3 camera body", "camera-body"), "Sony FX3 camera body", "a plain body listing may use a concise label");
assert.equal(equipmentRequestLabel("Sony FX3 Body Kit with Cage and 320GB Card", "camera-body"), "Sony FX3 Body Kit with Cage and 320GB Card", "offer labels must disclose the actual kit contents");
assert.equal(equipmentRequestLabel("Sony a7 III with 24-70mm Lens and Gimbal", "camera-body"), "Sony a7 III with 24-70mm Lens and Gimbal", "a quoted bundle must keep its lens and gimbal visible");
assert.equal(equipmentOfferLabel("Sony FX3 with 24–70mm GM Lens and DJI RS3 Pro Gimbal"), "Sony FX3 with 24–70mm GM Lens and DJI RS3 Pro Gimbal", "shortening a label must retain actual package contents");
assert.equal(equipmentOfferLabel("Two Sony FX3 Bodies · Cards and Batteries"), "Two Sony FX3 Bodies · Cards and Batteries", "do not hide the advertised pack quantity");
const { rentalEnquiryWindow } = load("src/lib/rentalEnquiryWindow.ts");
const windowFor = (...texts) => rentalEnquiryWindow(texts.map(content => ({ role: "user", content })), "2026-10-28");
for (const withdrawn of ["Actually cancel that request", "I no longer need the rental", "Please disregard my request", "Ignore the previous dates", "I changed my mind"]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", withdrawn).ambiguous, true, `withdrawn enquiries cannot retain quoteable dates: ${withdrawn}`);
}
const replacementWindow = windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", "Ignore the previous dates", "Pickup 7 November 2026 at 11am and return 8 November 2026 at 5pm");
assert.equal(replacementWindow.ambiguous, false);assert.equal(replacementWindow.start, "2026-11-07");assert.equal(replacementWindow.end, "2026-11-08");
for (const uncertain of ["Those times may change", "The pickup time is flexible", "Return time to be confirmed", "We may need different dates", "I will confirm dates later", "My return time might be different", "Actually the dates might change"]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", uncertain).ambiguous, true, `uncertain dates or times cannot remain quoteable: ${uncertain}`);
}
for (const tentative of ["Pickup at 10am is tentative", "Return at 6pm is tentative", "The pickup might be at 11am instead", "Perhaps return at 5pm instead", "I can maybe collect at 11am"]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", tentative).ambiguous, true, `tentative handover times require confirmation: ${tentative}`);
}
for (const tentative of ["The return might change", "Pickup is provisional", "I have yet to confirm pickup", "The return needs to be confirmed", "My pickup might change"]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", tentative).ambiguous, true, `an unconfirmed handover cannot retain its old window: ${tentative}`);
}
assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", "Pickup is provisional", "Pickup 3 November 2026 at 10am.").ambiguous, false, "an explicit pickup date and time resolves the provisional handover");
for (const rejected of ["Please ignore the return date", "Forget the pickup time", "I cannot make the 3rd", "I no longer need it on the 3rd"]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", rejected).ambiguous, true, `a rejected endpoint or date cannot remain quoteable: ${rejected}`);
}
for (const rejection of ["Those dates don't work anymore", "I can't do those dates", "The dates are wrong", "Those days no longer work", "Those dates are not right", "Those dates are no good", "Those dates cannot work", "Those dates aren't possible anymore", "I am no longer available on those dates", "Please cancel those dates"]) {
  assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", rejection).ambiguous, true, `rejected dates must not remain quoteable: ${rejection}`);
}
assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", "I can't pick it up on the 3rd anymore.").ambiguous, true, "a rejected pick-it-up date must never remain quoteable");
for (const rejected of ["I can't bring it back on the 5th anymore.", "I can't drop it off on the 5th anymore.", "I won't be able to collect it on the 3rd.", "I am unable to pick it up on the 3rd.", "The return on the 5th won't be possible."]) {
  assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", rejected).ambiguous, true, `a rejected handover endpoint must not remain quoteable: ${rejected}`);
}
const resolvedReturnRejection = windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm", "I can't bring it back on the 5th anymore.", "Return on 6 November 2026 at 6pm.");
assert.equal(resolvedReturnRejection.start, "2026-11-03", "correcting a rejected return preserves pickup");
assert.equal(resolvedReturnRejection.end, "2026-11-06", "an explicit corrected return resolves the rejection");
assert.equal(resolvedReturnRejection.ambiguous, false);
assert.deepEqual(windowFor("Pickup 3 November 2026 and return 5 November 2026", "Those dates don't work anymore", "Pickup 6 November 2026 and return 8 November 2026"), { start: "2026-11-06", end: "2026-11-08", ambiguous: false }, "new explicit dates resolve the rejection");
for (const separator of [". ", "; ", ", but "]) {
  assert.deepEqual(windowFor("Pickup 3 November 2026 and return 5 November 2026", `Those dates don't work${separator}pickup 6 November 2026 and return 8 November 2026`), { start: "2026-11-06", end: "2026-11-08", ambiguous: false }, "a complete later correction resolves a rejection in the same message");
  assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", `Those dates don't work${separator}pickup 6 November 2026`).ambiguous, true, "a one-endpoint correction does not recover a rejected window");
}
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "I can make those dates, no problem").ambiguous, false, "an affirmative is not treated as a date rejection");
for (const text of ["between 1 and 3 November 2026", "between 1st and 3rd November 2026"]) {
  const result = windowFor(`Please quote an FX3 ${text}`);
  assert.equal(result.start, "2026-11-01", "both endpoints of a between-and date range must be used");
  assert.equal(result.end, "2026-11-03");
  assert.equal(result.ambiguous, false);
}
assert.equal(windowFor("I need the lens between 1 and 3 November 2026, maybe the 4th").ambiguous, true, "an additional tentative date requires clarification");
assert.equal(windowFor("Can I rent an FX3 on 3 or 5 November 2026?").ambiguous, true, "alternative calendar dates must not become a definite quote");
for (const alternative of ["3 November or 5 November 2026", "3/11/2026 or 5/11/2026", "November 3 or November 5 2026"]) {
  assert.equal(windowFor(`Can I rent an FX3 on ${alternative}?`).ambiguous, true, "separately written alternative dates must not become a range");
}
assert.equal(windowFor("Can I rent an FX3 on Monday or Tuesday?").ambiguous, true, "alternative weekdays must not become a definite quote");
assert.equal(windowFor("FX3 or FX6 for 3 to 5 November 2026").ambiguous, false, "alternative equipment must not invalidate a definite date range");
const actualEmail = "4 complete kits for 20 November 2026, pickup at 10am, returning 23 November 2026 at 10am";
const overnightEmail = "Please quote 1 Sony FX3 camera body, pickup 20 November 2026 at 5pm and return 21 November 2026 at 9am. Please use a single-camera offer if available and show the day rate and multi-day rate thresholds.";
const originalClocks = "FX3, pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm.";
for (const change of ["Perhaps I need to return it 6 November.","I might return it 6 November.","I may need it until 7 November.","I am not sure of the dates anymore.","The times are still undecided.","I cannot confirm the dates yet.","Maybe pickup on 4 November instead.","It might be until 7 November instead."]) {
  assert.equal(windowFor(originalClocks,change).ambiguous,true,`a tentative or unconfirmed rental window is not a confirmed quote: ${change}`);
}
const confirmedTentativePickup=windowFor(originalClocks,"Maybe pickup on 4 November instead.","Pickup 4 November 2026.");
assert.equal(confirmedTentativePickup.start,"2026-11-04");assert.equal(confirmedTentativePickup.end,"2026-11-05");assert.equal(confirmedTentativePickup.ambiguous,false,"a later explicit date resolves a tentative pickup");
for (const change of ["Make pickup the day before.", "We need an extra day.", "Actually one less day please.", "We need two additional days.", "Could we use the following day for pickup?", "Pickup on the previous day please.", "I need to postpone it.", "Push everything back 24 hours.", "Move the whole booking forward two days."]) {
  assert.equal(windowFor(originalClocks,change).ambiguous,true,`relative date changes must not invent or retain stale dates: ${change}`);
}
assert.equal(windowFor(originalClocks,"Push everything back 24 hours.","Pickup 4 November 2026.").ambiguous,true,"both shifted endpoints must be clarified");
assert.equal(windowFor(originalClocks,"Push everything back 24 hours.","Pickup 4 November 2026 and return 6 November 2026.").ambiguous,false,"explicit replacement endpoints resolve the shift");
const resolvedRelativeDate=windowFor(originalClocks,"Make pickup the day before.","Pickup 2 November 2026.");
assert.equal(resolvedRelativeDate.start,"2026-11-02");assert.equal(resolvedRelativeDate.end,"2026-11-05");assert.equal(resolvedRelativeDate.ambiguous,false,"a new explicit pickup resolves the relative change without altering return");
const resolvedPreviousDay=windowFor(originalClocks,"Pickup on the previous day please.","Pickup 2 November 2026.");
assert.equal(resolvedPreviousDay.start,"2026-11-02");assert.equal(resolvedPreviousDay.end,"2026-11-05");assert.equal(resolvedPreviousDay.ambiguous,false,"an explicit pickup resolves a previous-day clarification");
for (const change of ["Pickup half an hour later.", "Can I move pickup an hour later?", "Actually pickup two hours earlier.", "I need pickup to be later.", "Return earlier please.", "Can we change the times?", "Can I move pickup back by an hour?", "Change pickup to around lunchtime.", "Pickup after lunch please.", "Return in the morning instead.", "Can I return that in the evening?", "Make it later please.", "Those times no longer work."]) {
  assert.equal(windowFor(originalClocks, change).ambiguous, true, `a relative or unspecified time change must not invent a new date or retain the old clock: ${change}`);
}
const resolvedRelativePickup = windowFor(originalClocks, "Pickup half an hour later.", "Pickup at 10:30am.");
assert.equal(resolvedRelativePickup.ambiguous, false, "an explicit pickup clock resolves a relative pickup change");
assert.equal(resolvedRelativePickup.start, "2026-11-03");
assert.equal(resolvedRelativePickup.pickupTime, "10:30");
assert.equal(resolvedRelativePickup.returnTime, "18:00");
assert.equal(windowFor(originalClocks, "Actually, 11am please.").ambiguous, true, "an unlabelled changed clock must not silently retain the old time");
const correctedClock = windowFor(originalClocks, "No, 11am not 10am.");
assert.equal(correctedClock.pickupTime, "11:00", "the positive clock replaces the uniquely rejected old pickup");
assert.equal(correctedClock.returnTime, "18:00", "a rejected clock is never assigned to return");
assert.equal(windowFor("Pickup 3 November 2026 at 10am and return 5 November 2026 at 10am.", "No, 11am not 10am.").ambiguous, true, "the same old time on both endpoints requires clarification");
const labelledClock = windowFor(originalClocks, "Change pickup to 11am.");
assert.equal(labelledClock.pickupTime, "11:00");assert.equal(labelledClock.returnTime, "18:00");
const labelledReturnClock = windowFor(originalClocks, "Change return to 11am.");
assert.equal(labelledReturnClock.pickupTime, "10:00");assert.equal(labelledReturnClock.returnTime, "11:00");
const recoveredClock = windowFor(originalClocks, "Actually, 11am please.", "Pickup at 11am.");
assert.equal(recoveredClock.pickupTime, "11:00");assert.equal(recoveredClock.returnTime, "18:00");
assert.equal(windowFor(originalClocks, "Actually, 11am please.", "Return at 6pm.").ambiguous, true, "confirming the other endpoint must not resolve an unlabeled correction");
const equalClockOriginal = "FX3 pickup 3 November 2026 at 10am and return 5 November 2026 at 10am.";
assert.equal(windowFor(equalClockOriginal, "No, 11am not 10am.", "Return at 6pm.").ambiguous, true, "a later return clarification cannot silently restore the rejected pickup time");
const equalClockResolved = windowFor(equalClockOriginal, "No, 11am not 10am.", "Return at 6pm.", "Pickup at 11am.");
assert.equal(equalClockResolved.pickupTime, "11:00");assert.equal(equalClockResolved.returnTime, "18:00");
const resetBothClocks = windowFor(originalClocks, "Actually, 11am please.", "Return at 7pm.", "Pickup at 12pm.");
assert.equal(resetBothClocks.pickupTime, "12:00");assert.equal(resetBothClocks.returnTime, "19:00", "explicitly replacing both endpoints resolves the earlier ambiguous correction");
for (const otherEndpoint of ["Return at 6pm or 7pm.", "Return between 6pm and 7pm."]) assert.equal(windowFor(originalClocks, "Actually, 11am please.", otherEndpoint).ambiguous, true, "two times for one endpoint cannot resolve the other endpoint or become its clock");
assert.equal(windowFor(originalClocks, "Actually, 11am please.", "Return at 6pm or 7pm.", "Pickup at 11am.").ambiguous, true, "clarifying pickup does not silently choose one of two return options");
const bothClarified = windowFor(originalClocks, "Actually, 11am please.", "Return at 6pm or 7pm.", "Pickup at 11am.", "Return at 7pm.");
assert.equal(bothClarified.pickupTime, "11:00");assert.equal(bothClarified.returnTime, "19:00");
assert.equal(windowFor(originalClocks, "Pickup at 11am or 12pm.").ambiguous, true, "two alternatives for pickup cannot become pickup and return");
const laterReturnRange = windowFor(originalClocks, "Return from 6pm to 7pm.");
assert.equal(laterReturnRange.pickupTime, "10:00", "a return-only interval does not overwrite pickup");
assert.equal(laterReturnRange.returnTime, "19:00");
assert.deepEqual(laterReturnRange.returnTimeWindow, { from: "18:00", to: "19:00" });
for (const connector of ["until", "to", "through", "till"]) {
  const explicit = windowFor(`Please quote one Sony FX3 camera from 9 November 2026 at 10:00 ${connector} 10 November 2026 at 09:00. Gear hire only, exclude deposits and refundable money. Where do I collect?`);
  assert.equal(explicit.start, "2026-11-09"); assert.equal(explicit.end, "2026-11-10");
  assert.equal(explicit.pickupTime, "10:00"); assert.equal(explicit.returnTime, "09:00", `${connector} must preserve both explicitly dated clocks`);
}
const actualWindow = windowFor(actualEmail);
assert.equal(actualWindow.start, "2026-11-20"); assert.equal(actualWindow.end, "2026-11-23");
assert.equal(actualWindow.pickupTime, "10:00"); assert.equal(actualWindow.returnTime, "10:00");
const confirmedDateWindow = rentalEnquiryWindow([
  { role: "assistant", content: "Just to confirm, do you mean collection on Saturday 14 November and return on Wednesday 18 November 2026? What morning times would you like?" },
  { role: "user", content: "Yes, collection on SAT 14th AM - Say 10-12 noon and return the kit Weds 18th AM - say 10-12 noon." },
], "2026-10-29");
const unrelatedConfirmation = rentalEnquiryWindow([
  { role: "user", content: "Can I rent an FX3 on 14 or 18 November 2026?" },
  { role: "assistant", content: "Pickup 14 November 2026 and return 18 November 2026. Would you like delivery?" },
  { role: "user", content: "Yes." },
], "2026-10-29");
assert.equal(unrelatedConfirmation.ambiguous, true, "agreeing to delivery must not silently confirm a date range");
const deliveryTimeConfirmation = rentalEnquiryWindow([
  { role: "user", content: "Can I rent an FX3 on 14 or 18 November 2026?" },
  { role: "assistant", content: "Pickup 14 November 2026 and return 18 November 2026. Does that delivery time work?" },
  { role: "user", content: "Yes." },
], "2026-10-29");
assert.equal(deliveryTimeConfirmation.ambiguous, true, "a delivery-time answer does not confirm the rental dates");
assert.equal(rentalEnquiryWindow([
  { role: "user", content: "Can I rent an FX3?" },
  { role: "assistant", content: "Pickup 14 November 2026 and return 18 November 2026. Would you like delivery?" },
  { role: "user", content: "Yes." },
], "2026-10-29").ambiguous, true, "an unrelated yes cannot turn model-proposed dates into confirmed dates");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Return on 4 November 2026"}],"2026-11-01").ambiguous,true,"a return date alone must not invent a pickup date");
const returnThenPickup=rentalEnquiryWindow([{role:"user",content:"Return on 4 November 2026"},{role:"user",content:"Pickup on 3 November 2026"}],"2026-11-01");
assert.equal(returnThenPickup.start,"2026-11-03");assert.equal(returnThenPickup.end,"2026-11-04");assert.equal(returnThenPickup.ambiguous,false,"a later pickup answer completes the customer's window");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026"},{role:"user",content:"Return 2 November 2026"}],"2026-11-01").ambiguous,true,"a return before pickup requires clarification");
const correctedReturn=rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 for 3 days"},{role:"user",content:"Actually return 4 November 2026"}],"2026-11-01");
assert.equal(correctedReturn.end,"2026-11-04","an explicit return correction supersedes an earlier duration");
const correctedPickup=rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 and return 5 November 2026"},{role:"user",content:"Change pickup to 4 November 2026"}],"2026-11-01");
assert.equal(correctedPickup.start,"2026-11-04");assert.equal(correctedPickup.end,"2026-11-05","a pickup correction preserves the existing return date");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 5 November 2026 and return 3 November 2026"}],"2026-11-01").ambiguous,true,"a reversed two-date range requires clarification");
const returnFirst=rentalEnquiryWindow([{role:"user",content:"Return 5 November 2026, pickup 3 November 2026"}],"2026-11-01");
assert.equal(returnFirst.start,"2026-11-03");assert.equal(returnFirst.end,"2026-11-05");assert.equal(returnFirst.ambiguous,false,"clearly labeled return-first dates retain their roles");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Not return 5 November 2026, pickup 3 November 2026"}],"2026-11-01").ambiguous,true,"negated return wording cannot silently authorize a quote");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Not return 3 November 2026, pickup 5 November 2026"}],"2026-11-01").ambiguous,true,"negated return-first wording cannot fall back to date ordering");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Return 3 November 2026, pickup 5 November 2026"}],"2026-11-01").ambiguous,true,"return-first wording still rejects an inverted rental");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 and return 5 November 2026"},{role:"user",content:"Change pickup to 4 November 2026 for 3 days"}],"2026-11-01").ambiguous,true,"a revised duration conflicting with the previous return requires clarification");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 and return 5 November 2026 for 7 days"}],"2026-11-01").ambiguous,true,"a duration conflicting with an explicit return must not be ignored");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 and return 5 November 2026"},{role:"user",content:"Actually for 7 days"}],"2026-11-01").ambiguous,true,"a later duration conflicting with the return must be clarified");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 for 3 days"},{role:"user",content:"Actually pickup 4 November 2026"}],"2026-11-01").ambiguous,true,"a pickup change after a duration-derived return must not silently shorten the rental");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 for 3 days"},{role:"user",content:"Actually 7 November 2026"}],"2026-11-01").ambiguous,true,"an unlabeled correction must not guess which endpoint changed");
assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 for 3 days"},{role:"user",content:"7 November 2026 please"}],"2026-11-01").ambiguous,true,"an unlabeled follow-up date also needs endpoint clarification");
for(const text of ["Not pickup 3 November 2026, return 5 November 2026","Pickup 3 November 2026, not return 5 November 2026"]){assert.equal(rentalEnquiryWindow([{role:"user",content:text}],"2026-11-01").ambiguous,true,"an explicitly rejected date cannot become a quote");}
for(const text of ["Not 3 November 2026 but 5 November 2026","I cannot collect 3 November 2026, return 5 November 2026","I can't pick up 3 November 2026, return 5 November 2026"]){assert.equal(rentalEnquiryWindow([{role:"user",content:text}],"2026-11-01").ambiguous,true,"a rejected date or endpoint must be clarified");}
for(const correction of ["Not pickup 4 November 2026","Cancel the return on 4 November 2026"]){assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 3 November 2026 and return 5 November 2026"},{role:"user",content:correction}],"2026-11-01").ambiguous,true,"a negated endpoint requires clarification");}
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "Not return 5 November 2026", "Pickup 4 November 2026").ambiguous,true,"changing pickup cannot revive a rejected return date");
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "Not the return", "Pickup 4 November 2026").ambiguous,true,"rejecting the return without repeating its date still needs clarification");
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "Not pickup 3 November 2026", "Return 6 November 2026").ambiguous,true,"changing return cannot revive a rejected pickup date");
const recoveredNegatedReturn=windowFor("Pickup 3 November 2026 and return 5 November 2026", "Not return 5 November 2026", "Pickup 4 November 2026", "Return 6 November 2026");
assert.equal(recoveredNegatedReturn.start,"2026-11-04");assert.equal(recoveredNegatedReturn.end,"2026-11-06");assert.equal(recoveredNegatedReturn.ambiguous,false,"explicit replacement endpoints restore a usable window");
assert.equal(rentalEnquiryWindow([{role:"user",content:"3 November 2026"},{role:"user",content:"5 November 2026 please"}],"2026-11-01").ambiguous,true,"an unlabeled follow-up could change either end even after a one-day request");
assert.equal(rentalEnquiryWindow([{role:"user",content:"3 November 2026"},{role:"user",content:"3 November 2026 please"}],"2026-11-01").ambiguous,false,"repeating the same single day is not a conflicting correction");
assert.equal(confirmedDateWindow.start, "2026-11-14", "a clear confirmation inherits the single date range proposed in the previous assistant turn");
assert.equal(confirmedDateWindow.end, "2026-11-18", "repeated weekday/day pairs must not roll to the next weekday in the current month");
assert.equal(rentalEnquiryWindow([{role:"assistant",content:"Do you mean pickup 14 November 2026 and return 18 November 2026?"},{role:"user",content:"Yes, but not the return date."}],"2026-10-29").ambiguous,true,"a qualified yes must not confirm an explicitly rejected return");
assert.equal(rentalEnquiryWindow([{role:"assistant",content:"Do you mean pickup 14 November 2026 and return 18 November 2026?"},{role:"user",content:"Yes, but the return date is not right."}],"2026-10-29").ambiguous,true,"a rejection after the endpoint must not confirm it");
assert.equal(rentalEnquiryWindow([{role:"assistant",content:"Do you mean pickup 14 November 2026 and return 18 November 2026?"},{role:"user",content:"Yes, but the return date is wrong."}],"2026-10-29").ambiguous,true,"a wrong return date must not be confirmed");
for (const answer of ["Yes, but pickup should be later.", "Yes, but I need to return a day later.", "Yes, unless the pickup date changes.", "Yes, but only if I can change the dates."]) {
  const conversation = [{role:"assistant",content:"Do you mean pickup 14 November 2026 and return 18 November 2026?"},{role:"user",content:answer}];
  assert.equal(rentalEnquiryWindow(conversation,"2026-11-01").ambiguous,true,"a qualified date confirmation cannot create a definite quote");
  assert.equal(rentalEnquiryWindow([{role:"user",content:"Pickup 14 November 2026 and return 18 November 2026"},...conversation],"2026-11-01").ambiguous,true,"a qualified correction must also invalidate earlier customer-provided dates");
}
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "The return date is wrong", "Pickup 4 November 2026").ambiguous,true,"an unrelated pickup correction cannot restore a rejected return");
assert.equal(windowFor("Pickup 3 November 2026 and return 5 November 2026", "The return date is incorrect", "Return 6 November 2026").ambiguous,false,"an explicit new return can resolve a rejected date");
assert.equal(confirmedDateWindow.pickupTime, "10:00", "a stated pickup interval checks from its earliest time");
assert.equal(confirmedDateWindow.returnTime, "12:00", "a stated return interval checks through its latest time");
assert.deepEqual(confirmedDateWindow.pickupTimeWindow, { from: "10:00", to: "12:00" });
assert.deepEqual(confirmedDateWindow.returnTimeWindow, { from: "10:00", to: "12:00" });
const correctedDateWindow = rentalEnquiryWindow([
  { role: "assistant", content: "Do you mean collection Saturday 14 November and return Wednesday 18 November 2026?" },
  { role: "user", content: "Yes, actually 21 to 23 November 2026, pickup at 10am and return at noon." },
], "2026-10-29");
assert.equal(correctedDateWindow.start, "2026-11-21", "explicit new dates in a confirmation take precedence over the earlier proposal");
assert.equal(correctedDateWindow.end, "2026-11-23");
const exactTimesAfterWindow = rentalEnquiryWindow([
  { role: "user", content: "Collection 14 November 2026 at 10-12 noon and return 18 November 2026 at 10-12 noon." },
  { role: "user", content: "Actually, pickup at 11am and return at 11am." },
], "2026-10-29");
assert.equal(exactTimesAfterWindow.pickupTime, "11:00");
assert.equal(exactTimesAfterWindow.returnTime, "11:00");
assert.equal(exactTimesAfterWindow.pickupTimeWindow, undefined, "a later exact pickup time clears the older range");
assert.equal(exactTimesAfterWindow.returnTimeWindow, undefined, "a later exact return time clears the older range");
assert.equal(windowFor("20–23 November 2026, pickup 10am and return 6pm").returnTime, "18:00");
assert.equal(windowFor("20/11/2026 to 23/11/2026, pickup 10:00 and return 17:00").end, "2026-11-23");
assert.equal(windowFor("Tomorrow, pickup at 9pm").start, "2026-10-29");
assert.equal(windowFor("Tomorrow, pickup at 9pm").pickupTime, "21:00");
assert.equal(windowFor("Tomorrow, pickup at 9").pickupTime, undefined, "ambiguous bare clock cannot become 9am");
assert.equal(windowFor(actualEmail, "Actually return at 9pm").returnTime, "21:00");
assert.equal(windowFor("20-23 November, return at 6pm and pickup at 10am").pickupTime, "10:00");
assert.equal(windowFor("20-23 November, return at 6pm and pickup at 10am").returnTime, "18:00");
assert.equal(windowFor("for 3 days from 20 November 2026, pickup 10am and return 10am").end, "2026-11-23");
assert.equal(windowFor("4x DJI Mic 2 kits").start, undefined, "product generation and quantity cannot become dates");
assert.equal(windowFor(overnightEmail).start, "2026-11-20");
assert.equal(windowFor(overnightEmail).end, "2026-11-21", "day-rate wording cannot become an extra date");
assert.equal(windowFor(overnightEmail).pickupTime, "17:00");
assert.equal(windowFor(overnightEmail).returnTime, "09:00");
assert.equal(windowFor("20-21 November 2026 or 24-26 November 2026").ambiguous, true);
const timeWindowQuote = {
  start: "2026-11-14", end: "2026-11-18", pickupTime: "10:00", returnTime: "12:00",
  pickupTimeWindow: { from: "10:00", to: "12:00" }, returnTimeWindow: { from: "10:00", to: "12:00" },
  timeWindowPricingConservative: true, days: 5, estimated: false, timed: true, stockVerified: true,
  requirementsComplete: true, complete: true, total: 100,
  requests: [{ subject: "Sony FX3 camera body", quantity: 1, fulfilled: 1, lines: [{ listingId: "fx3", title: "Sony FX3 camera body", slug: "sony-fx3", quantity: 1, perDay: 20, total: 100, alternative: false }] }],
};
const timeWindowIntro = gafferEmailQuoteIntro(timeWindowQuote);
assert.match(timeWindowIntro, /across your requested time windows/);
assert.match(timeWindowIntro, /maximum gear hire cost across those time windows/);
const timeWindowEmail = formatGafferEmailReply("", [], timeWindowQuote);
assert.match(timeWindowEmail, /pickup between 10:00 and 12:00/);
assert.match(timeWindowEmail, /maximum hire cost/i);
const partialTimeWindowQuote = {
  ...timeWindowQuote,
  complete: false,
  requests: [{ ...timeWindowQuote.requests[0], quantity: 3 }],
};
const partialTimeWindowEmail = formatGafferEmailReply("", [], partialTimeWindowQuote);
assert.match(partialTimeWindowEmail, /1 of the 3 requested Sony FX3 camera bod/i);
assert.doesNotMatch(partialTimeWindowEmail, /I have 3 × .* available/i);
assert.match(partialTimeWindowEmail, /Maximum hire for the listed gear: £100\.00/i);
assert.doesNotMatch(gafferEmailQuoteIntro(partialTimeWindowQuote), /maximum gear hire cost across those time windows/i,
  "Shared quote copy bounds the time-window maximum to the listed equipment");
const substituteTimeWindowQuote = {
  ...timeWindowQuote,
  requests: [{ ...timeWindowQuote.requests[0], lines: [{ ...timeWindowQuote.requests[0].lines[0], title: "Sony FX6 camera body", slug: "sony-fx6", alternative: true }] }],
};
const substituteTimeWindowEmail = formatGafferEmailReply("", [], substituteTimeWindowQuote);
assert.match(substituteTimeWindowEmail, /available alternative/i);
assert.doesNotMatch(substituteTimeWindowEmail, /I have 1 × Sony FX3 camera body available/i);
const unavailableTimeWindowQuote = {
  ...partialTimeWindowQuote,
  total: null,
  requests: [{ ...partialTimeWindowQuote.requests[0], fulfilled: 0, lines: [] }],
};
const unavailableTimeWindowEmail = formatGafferEmailReply("", [], unavailableTimeWindowQuote);
assert.match(unavailableTimeWindowEmail, /couldn't find .* available/i);
assert.doesNotMatch(unavailableTimeWindowEmail, /maximum hire|I've priced/i);
const configurationConflictEmail = formatGafferEmailReply("", [], {
  start: "2026-11-03", end: "2026-11-03", days: 1, estimated: false, timed: false,
  stockVerified: true, requirementsComplete: true, complete: false, total: null,
  requests: [{
    subject: "FX3 camera body only", displaySubject: "Sony FX3 camera body", quantity: 1,
    fulfilled: 0, availabilityIssue: "configuration_conflict", lines: [],
    configurationConflict: {
      title: "Sony FX3 Body with DJI RS3 Pro Gimbal", slug: "fx3-with-rs3",
      perDay: 55, total: 55, availableUnits: 1,
      verifiedContents: ["Sony FX3 camera body", "DJI RS3 Pro Gimbal"],
    },
  }],
});
assert.match(configurationConflictEmail, /different package configuration/i);
assert.match(configurationConflictEmail, /DJI RS3 Pro Gimbal/);
assert.match(configurationConflictEmail, /£55\.00/);
assert.match(configurationConflictEmail, /Would you accept this package\?/);
assert(!/couldn't find .*available/i.test(configurationConflictEmail), "a package conflict must not be reported as a stock denial");
async function run(quantity = 4, extra = {}, explicitText, channel = "email") {
  rode.quantityOwned = 2; djiOne.quantityOwned = 1; djiTwo.quantityOwned = 1; stockReads = 0; stockQueries = []; stockRefreshItems = []; sharedRefreshes = 0;
  intent = { intent: "availability", subject: "Rode Mic Pro", itemTypes: ["wireless-mic"], cameraModel: "", pricePref: "any", start: "2030-11-20", end: "2030-11-23", pickupTime: "10:00", returnTime: "10:00", requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity }], ...extra };
  const period = intent.start ? `From ${intent.start}${intent.end ? ` to ${intent.end}` : ""}.` : "";
  const clocks = `${intent.pickupTime ? ` Pickup at ${intent.pickupTime}.` : ""}${intent.returnTime ? ` Return at ${intent.returnTime}.` : ""}`;
  const customerText = explicitText ?? `${quantity} mic kits please, alternatives welcome. ${period}${clocks}`;
  const result = await handleChat({ messages: [{ role: "user", content: customerText }], channel });
  return { ...result, sharedRefreshes, email: formatGafferEmailReply(result.reply, result.cards, result.enquiry, undefined, result.additionalAnswer, undefined, customerText) };
}
(async () => {
  const partialWindowRequest = "Please quote three Sony FX3 camera bodies. Collection 14 November 2026 at 10-12 noon and return 18 November 2026 at 10-12 noon.";
  const partialWindow = await run(3, {
    subject: "Sony FX3 camera body",
    itemTypes: ["camera"],
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 3, allowAlternatives: false }],
  }, partialWindowRequest);
  assert.equal(partialWindow.enquiry.timeWindowPricingConservative, true, "the email checks the actual written pickup and return windows");
  assert.equal(partialWindow.enquiry.requests[0].fulfilled, 2, "the real availability handler checks both owned FX3 bodies");
  assert.equal(partialWindow.enquiry.complete, false, "two available bodies cannot fulfil an enquiry for three");
  assert.match(partialWindow.email, /2 of the 3 requested Sony FX3 camera bod/i);
  assert.doesNotMatch(partialWindow.email, /I have 3 × .* available/i);
  assert.match(partialWindow.email, /Maximum hire for the listed gear:/i);
  for (const channel of ["chat", "email"]) {
    intent = { intent: "availability", subject: "Sony FX3", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", start: "2030-11-25", end: "2030-11-25", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    facts = "";
    await handleChat({ channel, messages: [
      { role: "user", content: "I'm filming a documentary; silent operation is essential." },
      { role: "assistant", content: "Understood. What camera are you looking for?" },
      { role: "user", content: "Please quote one Sony FX3." },
      { role: "assistant", content: "What date do you need it?" },
      { role: "user", content: "20 November 2030, pickup at 10am and return at 6pm." },
      { role: "assistant", content: "Got it. Anything else?" },
      { role: "user", content: "No, just the camera." },
      { role: "assistant", content: "I'll check the quote." },
      { role: "user", content: "Please confirm the quote details." },
    ] });
    assert.match(facts, /CUSTOMER: I'm filming a documentary; silent operation is essential\./, `${channel} narrator retains a customer fact older than six messages`);
    const longConversation = [
      { role: "user", content: "Pickup 20 November 2030 and return 21 November 2030, 10am to 6pm." },
      ...Array.from({ length: 13 }, () => ({ role: "assistant", content: "How else can I help?" })),
      { role: "user", content: "Please quote the Sony FX3 for those dates." },
    ];
    const result = await handleChat({ channel, messages: longConversation });
    assert.equal(result.enquiry?.start, "2030-11-20", `${channel} retains customer dates beyond the model context window`);
    assert.equal(result.enquiry?.end, "2030-11-21", `${channel} must not quote a model-guessed replacement date`);
    const corrected = await handleChat({ channel, messages: [...longConversation, { role: "user", content: "Change pickup to 22 November 2030 and return to 23 November 2030." }] });
    assert.equal(corrected.enquiry?.start, "2030-11-22", `${channel} applies a later explicit pickup correction`);
    assert.equal(corrected.enquiry?.end, "2030-11-23", `${channel} applies a later explicit return correction`);
  }
  const substituteLens = listing("Sony FE 28-70mm Lens", unit("Sony 28-70 lens pool", 1), 20, 16, "lens");
  substituteLens.specs = { mount: "Sony E", coverage: "ff", focalLength: "28-70mm" };
  listings.push(substituteLens);
  const unknownMountLens = listing("Mystery 28-70mm lens", unit("mystery lens pool", 1), 1, 1, "lens");
  const wrongMountLens = listing("Canon RF 28-70mm lens", unit("wrong mount lens pool", 1), 1, 1, "lens");
  wrongMountLens.specs = { mount: "RF", coverage: "ff" };
  listings.push(unknownMountLens, wrongMountLens);
  const originalLensPool = await db.get(lens.components[0].inventoryUnitId);
  const originalLensQuantity = originalLensPool.quantityOwned;
  originalLensPool.quantityOwned = 0;
  for (const channel of ["chat", "email"]) {
    intent = { intent: "availability", subject: "Sony 24-70mm lens", itemTypes: ["lens"], cameraModel: "", pricePref: "any", start: "2026-11-03", end: "2026-11-03", pickupTime: "10:00", returnTime: "18:00", requests: [{ subject: "Sony 24-70mm lens", itemType: "lens", quantity: 1, allowAlternatives: true }] };
    const scopedLens = await handleChat({ channel, messages: [{ role: "user", content: "Please quote the Sony 24-70mm lens. Alternatives are welcome only for the Sony 24-70mm lens." }, { role: "assistant", content: "What dates and times?" }, { role: "user", content: "3 November 2026, 10am to 6pm." }] });
    assert(scopedLens.enquiry.requests[0].lines.some(line => line.alternative && line.listingId === substituteLens._id), `${channel} should offer a separately labelled lens alternative after scoped consent: ${JSON.stringify(scopedLens.enquiry)}`);
    assert(!scopedLens.enquiry.requests[0].lines.some(line => [unknownMountLens._id, wrongMountLens._id].includes(line.listingId)), `${channel} must not propose unknown or incompatible mounts for a known E-mount request`);
  }
  const mixedCamera = listing("Canon R5 Body", unit("mixed-camera RF pool", 1), 30, 25, "camera-body");
  mixedCamera.specs = { mount: "RF", coverage: "ff" };
  mixedCamera.marketingOnlySource = "admin";
  mixedCamera.marketingOnly = false;
  wrongMountLens.marketingOnlySource = "admin";
  wrongMountLens.marketingOnly = false;
  listings.push(mixedCamera);
  intent = { intent: "availability", subject: "Sony 24-70mm lens", itemTypes: ["lens"], cameraModel: "", pricePref: "any", start: "2030-11-20", end: "2030-11-23", pickupTime: "10:00", returnTime: "10:00", requests: [{ subject: "Sony 24-70mm lens", itemType: "lens", quantity: 1, allowAlternatives: true }] };
  const mixedKit = await handleChat({ channel: "rental-planner", messages: [{ role: "user", content: "Can I get a Sony 24-70mm lens from 20 to 23 November 2030, 10am to 10am?" }, { role: "assistant", content: "Would you like me to check alternatives?" }, { role: "user", content: "Yes please" }] }, { booking: { _id: "mixed-rental", status: "confirmed", lineItems: [cameraListing, mixedCamera].map(item => ({ listingId: item._id, title: item.title, qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 23), pickupTime: "10:00", returnTime: "10:00" })) } });
  assert(!mixedKit.enquiry?.requests?.some(request => request.lines.some(line => line.alternative)), "mixed E and RF bodies must not get an unqualified lens alternative that fits only one camera");
  listings.pop();
  const savedCameraSpecs = cameraListing.specs;
  cameraListing.specs = {};
  for (const channel of ["chat", "email"]) {
    intent = { intent: "availability", subject: "Sony FX3 and Sony 24-70mm lens", itemTypes: ["camera-body", "lens"], cameraModel: "", pricePref: "any", start: "2026-11-03", end: "2026-11-03", pickupTime: "10:00", returnTime: "18:00", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }, { subject: "Sony 24-70mm lens", itemType: "lens", quantity: 1, allowAlternatives: true }] };
    const unknownCamera = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and a Sony 24-70mm lens, with alternatives for the lens, 3 November 2026, 10am to 6pm." }] });
    const lensRequest = unknownCamera.enquiry.requests.find(request => /lens/i.test(request.subject));
    assert(lensRequest, `${channel} keeps the lens request`);
    assert(!lensRequest.lines.some(line => line.alternative), `${channel} must not propose compatible lens alternatives when a selected camera has no verified mount`);
  }
  cameraListing.specs = savedCameraSpecs;
  const alternateCamera = listing("Sony FX6 Body", unit("FX6 planner pool", 2), 70, 60, "camera-body");
  alternateCamera.marketingOnlySource = "admin";
  alternateCamera.marketingOnly = false;
  alternateCamera.specs = { mount: "Sony E", coverage: "ff" };
  listings.push(alternateCamera);
  intent = { intent: "availability", subject: "Sony FX3", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", start: "2030-11-20", end: "2030-11-23", pickupTime: "10:00", returnTime: "10:00", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 3, allowAlternatives: true }] };
  const rentalPlanner = await handleChat({ channel: "rental-planner", messages: [{ role: "user", content: "Can I rent three Sony FX3 cameras from 20 to 23 November 2030, 10am to 10am?" }, { role: "assistant", content: "Would you like me to check alternatives?" }, { role: "user", content: "Yes please" }] }, { booking: { _id: "owned-rental", status: "confirmed", lineItems: [{ listingId: cameraListing._id, title: "Sony FX3 Body", qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 23), pickupTime: "10:00", returnTime: "10:00" }] } });
  assert(rentalPlanner.enquiry?.requests?.some(request => request.lines.some(line => line.alternative && line.listingId === alternateCamera._id)), `scoped rental planner should offer a stock-checked alternative after consent: ${JSON.stringify(rentalPlanner)}`);
  assert.equal(rentalPlanner.enquiry.stockVerified, true, "rental planner checks the complete proposed alternative selection");
  const plannerBooking = { booking: { _id: "owned-rental", status: "confirmed", lineItems: [{ listingId: cameraListing._id, title: "Sony FX3 Body", qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 23), pickupTime: "10:00", returnTime: "10:00" }] } };
  const plannerHistory = [{ role: "user", content: "Can I rent three Sony FX3 cameras from 20 to 23 November 2030, 10am to 10am?" }, { role: "assistant", content: "Would you like me to check alternatives?" }];
  const affordablePlanner = await handleChat({ channel: "rental-planner", messages: [...plannerHistory, { role: "user", content: "Please find alternatives under £1000 for the whole rental" }] }, plannerBooking);
  assert(affordablePlanner.enquiry?.requests?.some(request => request.lines.some(line => line.alternative && line.listingId === alternateCamera._id)), "a sufficiently high explicit budget permits a checked alternative");
  const cappedPlanner = await handleChat({ channel: "rental-planner", messages: [...plannerHistory, { role: "user", content: "Please find alternatives under £1 for the whole rental" }] }, plannerBooking);
  assert(!cappedPlanner.enquiry?.requests?.some(request => request.lines.some(line => line.alternative)), "an unaffordable substitute is never offered under a tight budget");
  const wrongBody = listing("Canon R5 Body", unit("RF planner pool", 3), 5, 5, "camera-body");
  wrongBody.specs = { mount: "RF", coverage: "ff" };
  wrongBody.marketingOnlySource = "admin";
  wrongBody.marketingOnly = false;
  listings.push(wrongBody);
  (await db.get(alternateCamera.components[0].inventoryUnitId)).quantityOwned = 1;
  intent.requests[0].quantity = 4;
  const cameraWithLens = await handleChat({ channel: "rental-planner", messages: [{ role: "user", content: "Can I rent four Sony FX3 cameras from 20 to 23 November 2030, 10am to 10am?" }, { role: "assistant", content: "Would you like me to check alternatives?" }, { role: "user", content: "Yes please" }] }, { booking: { _id: "owned-rental", status: "confirmed", lineItems: [{ listingId: cameraListing._id, title: cameraListing.title, qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 23), pickupTime: "10:00", returnTime: "10:00" }, { listingId: lens._id, title: lens.title, qty: 1, start: Date.UTC(2030, 10, 20), end: Date.UTC(2030, 10, 23), pickupTime: "10:00", returnTime: "10:00" }] } });
  assert(cameraWithLens.enquiry?.requests?.some(request => request.lines.some(line => line.alternative && line.listingId === alternateCamera._id)), `a compatible available alternative should be offered: ${JSON.stringify(cameraWithLens.enquiry)}`);
  assert(!cameraWithLens.enquiry?.requests?.some(request => request.lines.some(line => line.alternative && line.listingId === wrongBody._id)), "a camera alternative incompatible with the booked lens must never be offered as a suitable option");
  listings.pop();
  listings.pop();
  originalLensPool.quantityOwned = originalLensQuantity;
  listings.splice(-3);
  cameraListing.inventoryFacts = { version: 1, owned: true, reviewRequired: false, contents: ["Sony FX3 camera body", "battery"], optionalContents: [] };
  const noDate = await run(1, { intent: "price", subject: "Sony FX3", itemTypes: ["camera"], start: undefined, end: undefined, pickupTime: undefined, returnTime: undefined, requests: [{ subject: "Sony FX3", itemType: "camera", quantity: 1 }] }, "I'm considering a Sony FX3 for a small shoot. What does the FX3 hire include, what is the current one-day price, and can you link me to the exact listing? Please don't claim availability without checking dates and times.");
  assert.equal(noDate.enquiry.estimated, true);
  assert.equal(noDate.sharedRefreshes, 0, "no date must not trigger a fictitious stock check");
  assert.match(noDate.email, /Sony FX3 camera body/i);
  assert.match(noDate.email, /Owner-confirmed contents:.*battery/i);
  assert.match(noDate.email, /standard one-day equipment rate is £60\.00/i);
  assert.match(noDate.email, /https:\/\/dbcinemarentals\.com\/gear\/sony-fx3-body/);
  assert.match(noDate.email, /Availability has not been checked/i);
  assert(!/for 3 days|for the day on|is available/i.test(noDate.email), "placeholder dates must not become a promised quote or stock claim");
  const originalQuestion = "What is the standard one-day rate for a single FX3 body kit, what verified items are included, and what is the exact product link? Don't claim stock availability.";
  const followUp = "I haven't selected dates yet. Please answer the original question: what is the standard one-day rate for a single FX3 body kit, what verified items are included, and what is the exact product link? Don't claim stock availability.";
  intent = { intent: "price", subject: "", itemTypes: ["camera"], cameraModel: "", pricePref: "any", requests: [] };
  const followUpResult = await handleChat({ channel: "email", messages: [{role:"user",content:originalQuestion},{role:"assistant",content:"What dates and times are you looking for?"},{role:"user",content:followUp}] });
  const followUpEmail = formatGafferEmailReply(followUpResult.reply, followUpResult.cards, followUpResult.enquiry, undefined, followUpResult.additionalAnswer, undefined, followUp);
  assert.match(followUpEmail, /standard one-day equipment rate is £60\.00/i);
  assert.match(followUpEmail, /Owner-confirmed contents:.*battery/i);
  assert.match(followUpEmail, /https:\/\/dbcinemarentals\.com\/gear\/sony-fx3-body/);
  assert.match(followUpEmail, /Availability has not been checked/i);
  assert.deepEqual(load("shared/equipmentIdentity.ts").equipmentModelTokens("For delivery to WC1X 9NB please quote Sony FX3, not FX30"), ["fx3", "fx30"], "postcodes cannot disguise real model constraints");
  assert.deepEqual(load("shared/equipmentIdentity.ts").equipmentModelTokens("Sony FX3, Sony FX30 and WC1X camera at SW1A 1AA"), ["fx3", "fx30", "wc1x"], "a standalone WC-like model remains a model while a complete postcode does not");
  assert.deepEqual(load("shared/equipmentIdentity.ts").equipmentModelTokens("Delivery to EC1A1BB and SW1A 1AA"), [], "both spaced and compact complete postcodes are excluded");
  assert.deepEqual(load("shared/equipmentIdentity.ts").equipmentModelTokens("a Sony FX3 and a 24-70mm lens or a 35mm lens"), ["fx3"], "lens focal lengths are not mistaken for camera models");
  const weddingText = "This is a live Gaffer email-loop test. For a wedding shoot on 3 December 2026, please suggest a starter camera, one compatible lens, and an audio option only. Include clickable product links and a provisional gear-only estimate. Do not add lighting or a gimbal. Ask only for the missing pickup and return times. Can you deliver to WC1X 9NB?";
  const incompatibleLens = listing("Canon RF 24-70mm lens", unit("RF lens pool", 1), 1, 1, "lens");
  incompatibleLens.specs = { mount: "RF", coverage: "ff" };
  listings.push(incompatibleLens);
  const wedding = await run(1, { intent: "recommend", subject: "starter camera", itemTypes: ["camera", "lens", "audio"], start: "2026-12-03", end: "2026-12-03", pickupTime: undefined, returnTime: undefined, requests: [{subject:"starter camera",itemType:"camera",quantity:1},{subject:"compatible lens",itemType:"lens",quantity:1},{subject:"audio option",itemType:"audio",quantity:1}] }, weddingText);
  listings.pop();
  assert.deepEqual(wedding.enquiry.requests.map(request => request.lines.length > 0), [true, true, true], "generic wedding categories must resolve to real camera, lens, and audio listings");
  assert.equal(wedding.enquiry.requests[1].lines[0].listingId, lens._id, "suggested lens must fit the selected camera");
  assert(!wedding.email.includes(incompatibleLens.title), "a cheaper incompatible lens must not leak into the suggestion");
  assert.equal(wedding.enquiry.timed, false, "a delivery postcode is not a pickup or return time");
  for (const slug of [cameraListing.slug, lens.slug, b.slug]) assert(wedding.email.includes(`/gear/${slug}`), `email must link ${slug}`);
  const savedWeddingListings = listings.splice(0);
  const liveWeddingKit = listing("Sony FX3, 24–70mm GM Lens and RØDE VideoMic Pro+", unit("live wedding kit pool", 1), 73.62, 73.62, "camera-body");
  liveWeddingKit.slug = "sony-fx-3-fx3-full-frame-24-70mm-f2-8-zoom-lens-gmaster-gm-g-1048275";
  liveWeddingKit.specs = { mount: "E", coverage: "ff", includesLens: true, lensFocal: "24-70" };
  liveWeddingKit.inventoryFacts = { owned: true, reviewRequired: false, contents: ["Sony FX3", "Sony 24–70mm GM lens", "Rode Video Mic Pro Plus", "Lexar 320GB card", "NP-FZ100 batteries"] };
  const liveWeddingAudio = listing("DJI Mic 2 wireless microphone", unit("live wedding audio pool", 1), 26.99, 26.99, "wireless-mic");
  liveWeddingAudio.slug = "dji-mic-2-audio-microphone-recorder-wireless-receiver-transm-1044310";
  liveWeddingAudio.inventoryFacts = { owned: true, reviewRequired: true, contents: ["2 transmitters", "receiver", "two Rode lavalier microphones", "charging case"] };
  listings.push(liveWeddingKit, liveWeddingAudio);
  const bundledIntent = { intent: "recommend", subject: "starter camera", itemTypes: ["camera", "lens", "audio"], start: "2026-12-03", end: "2026-12-03", pickupTime: undefined, returnTime: undefined, requests: [{subject:"starter camera",itemType:"camera",quantity:1},{subject:"compatible lens",itemType:"lens",quantity:1},{subject:"audio option",itemType:"audio",quantity:1}] };
  const bundledWedding = await run(1, bundledIntent, weddingText);
  stockFailure = true;
  const failedBundleCheck = await run(1, bundledIntent, weddingText);
  stockFailure = false;
  assert.equal(failedBundleCheck.enquiry.complete, false, "included kit contents cannot make a failed stock check appear complete");
  assert.equal(failedBundleCheck.enquiry.total, null, "failed stock cannot become a ready-to-book total");
  liveWeddingKit.inventoryFacts.reviewRequired = true;
  const unreviewedBundle = await run(1, bundledIntent, weddingText);
  assert(!unreviewedBundle.enquiry.requests.some(request => request.includedInListingId === liveWeddingKit._id), "unreviewed package contents cannot satisfy other requested items");
  listings.splice(0, listings.length, ...savedWeddingListings);
  assert(bundledWedding.email.includes(`/gear/${liveWeddingKit.slug}`), "the real wedding package must remain linked");
  assert.match(bundledWedding.email, /£74\.00/, "the raw £73.62 rate follows the customer-facing whole-pound pricing rule");
  assert.equal(bundledWedding.enquiry.total, 74, "bundle contents are not charged twice");
  assert.equal(bundledWedding.enquiry.timed, false);
  assert.match(bundledWedding.email, /confirm availability once you confirm those times/i);
  assert(!/gimbal|lighting/i.test(bundledWedding.email), "excluded gear must not be offered");
  assert(!/cable (?:is )?(?:included|compatible)|directly connects/i.test(bundledWedding.email), "a microphone cable is not asserted without evidence");
  cameraListing.inventoryFacts.reviewRequired = true;
  const uncertainContents = await run(1, { intent: "price", subject: "Sony FX3", itemTypes: ["camera"], start: undefined, end: undefined, pickupTime: undefined, returnTime: undefined, requests: [{ subject: "Sony FX3", itemType: "camera", quantity: 1 }] }, "What does the FX3 include and cost per day?");
  assert.match(uncertainContents.email, /don't have confirmed included-item details/i);
  assert(!/Owner-confirmed contents:.*battery/i.test(uncertainContents.email), "unreviewed packing lists must not be promised");
  cameraListing.inventoryFacts = { owned: true, contents: [cameraListing.title] };
  intent = { intent: "availability", subject: "FX3", itemTypes: ["camera"], requests: [{ subject: "FX3", itemType: "camera", quantity: 1 }] };
  for (const channel of ["chat", "email"]) {
    intent = { intent: "availability", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
    stockQueries.length = 0;
    const rejectedDates = await handleChat({ channel, messages: [
      { role: "user", content: "Is the FX3 available for pickup 3 November 2030 at 10am and return 5 November 2030 at 6pm?" },
      { role: "assistant", content: "I'll check those dates." },
      { role: "user", content: "Actually those dates don't work anymore. Is the FX3 available?" },
    ] });
    assert(!stockQueries.some(query => ["availability.forCart", "availability.forCartLines", "availability.forListing"].includes(query.name)), `${channel} must not check a rejected window`);
    assert(!rejectedDates.enquiry?.complete, `${channel} must not offer a complete quote for rejected dates`);
    for (const rejection of ["Those dates aren't possible anymore.", "I am no longer available on those dates.", "Please cancel those dates."]) {
      stockQueries.length = 0;
      const naturalRejection = await handleChat({ channel, messages: [
        { role: "user", content: "Is the FX3 available for pickup 3 November 2030 at 10am and return 5 November 2030 at 6pm?" },
        { role: "assistant", content: "I'll check those dates." },
        { role: "user", content: rejection },
      ] });
      assert(!stockQueries.some(query => ["availability.forCart", "availability.forCartLines", "availability.forListing"].includes(query.name)), `${channel} must not check dates the renter rejected: ${rejection}`);
      assert(!naturalRejection.enquiry?.complete, `${channel} must not offer a complete quote for rejected dates: ${rejection}`);
    }
    stockQueries.length = 0;
    const rejectedPickup = await handleChat({ channel, messages: [
      { role: "user", content: "Is the FX3 available for pickup 3 November 2030 at 10am and return 5 November 2030 at 6pm?" },
      { role: "assistant", content: "I'll check those dates." },
      { role: "user", content: "I can't pick it up on the 3rd anymore." },
    ] });
    assert(!stockQueries.some(query => ["availability.forCart", "availability.forCartLines", "availability.forListing"].includes(query.name)), `${channel} must not check a rejected pickup`);
    assert(!rejectedPickup.enquiry?.complete, `${channel} must not offer a quote for a rejected pickup`);
    for (const rejected of ["I can't bring it back on the 5th anymore.", "I can't drop it off on the 5th anymore.", "I won't be able to collect it on the 3rd.", "I am unable to pick it up on the 3rd.", "The return on the 5th won't be possible."]) {
      stockQueries.length = 0;
      const rejectedWindow = await handleChat({ channel, messages: [
        { role: "user", content: "Is the FX3 available for pickup 3 November 2030 at 10am and return 5 November 2030 at 6pm?" },
        { role: "assistant", content: "I'll check those dates." },
        { role: "user", content: rejected },
      ] });
      assert(!stockQueries.some(query => ["availability.forCart", "availability.forCartLines", "availability.forListing"].includes(query.name)), `${channel} must not check a rejected handover: ${rejected}`);
      assert(!rejectedWindow.enquiry?.complete, `${channel} must not offer a quote for a rejected handover: ${rejected}`);
    }
    stockQueries.length = 0;
    const correctedDates = await handleChat({ channel, messages: [
      { role: "user", content: "Is the FX3 available for pickup 3 November 2030 at 10am and return 5 November 2030 at 6pm?" },
      { role: "assistant", content: "I'll check those dates." },
      { role: "user", content: "Those dates don't work. Pickup 6 November 2030 at 10am and return 8 November 2030 at 6pm please." },
    ] });
    assert.equal(correctedDates.enquiry?.start, "2030-11-06", `${channel} uses the explicitly corrected pickup date`);
    assert.equal(correctedDates.enquiry?.end, "2030-11-08", `${channel} uses the explicitly corrected return date`);
    assert(stockQueries.some(query => ["availability.forCart", "availability.forCartLines"].includes(query.name) && query.args.items.some(item => item.start === Date.UTC(2030, 10, 6) && item.end === Date.UTC(2030, 10, 8))), `${channel} checks the new dates, not the rejected dates`);
    const unresolvedClock = await handleChat({ channel, messages: [{ role: "user", content: originalClocks }, { role: "user", content: "Actually, 11am please." }] });
    assert.equal(unresolvedClock.enquiry.complete, false, `${channel} cannot offer a bookable quote for an unlabeled time change`);
    assert.equal(unresolvedClock.enquiry.estimated, true);
    for (const change of ["Perhaps I need to return it 6 November.","I might return it 6 November.","I may need it until 7 November.","I am not sure of the dates anymore.","The times are still undecided.","I cannot confirm the dates yet.","Maybe pickup on 4 November instead.","It might be until 7 November instead."]) {
      stockQueries.length=0;
      const tentative=await handleChat({channel,messages:[{role:'user',content:originalClocks},{role:'user',content:change}]});
      assert(!tentative.enquiry?.complete,`${channel} must not quote an uncertain rental window: ${change}`);
      assert(!stockQueries.some(query=>['availability.forCart','availability.forCartLines','availability.forListing'].includes(query.name)),`${channel} must not check an uncertain date as confirmed: ${change}`);
    }
    for (const change of ["Make pickup the day before.", "We need an extra day.", "Actually one less day please.", "We need two additional days.", "Could we use the following day for pickup?", "Pickup on the previous day please.", "I need to postpone it.", "Can I collect a day earlier?", "Can we shift the whole booking by one day?", "Push everything back 24 hours."]) {
      stockQueries.length=0;
      const relativeDate=await handleChat({channel,messages:[{role:'user',content:originalClocks},{role:'user',content:change}]});
      assert(!relativeDate.enquiry?.complete,`${channel} must not quote an unresolved relative date change: ${change}`);
      assert(!stockQueries.some(query=>['availability.forCart','availability.forCartLines','availability.forListing'].includes(query.name)),`${channel} must not check an invented or stale date: ${change}`);
    }
    for (const change of ["Pickup half an hour later.", "Can I move pickup an hour later?", "Actually pickup two hours earlier.", "I need pickup to be later.", "Return earlier please.", "Can we change the times?", "Can I move pickup back by an hour?", "Change pickup to around lunchtime.", "Pickup after lunch please.", "Return in the morning instead.", "Can I return that in the evening?", "Make it later please.", "Those times no longer work."]) {
      stockQueries.length = 0;
      const relativeClock = await handleChat({channel,messages:[{role:'user',content:originalClocks},{role:'user',content:change}]});
      assert(!relativeClock.enquiry?.complete, `${channel} must not quote an unclarified time change: ${change}`);
      assert(!stockQueries.some(query => query.name === 'availability.forCart' || query.name === 'availability.forListing'), `${channel} must not check an invented or stale window: ${change}`);
    }
    stockQueries.length = 0;
    const resolvedClock = await handleChat({ channel, messages: [{ role: "user", content: originalClocks }, { role: "user", content: "No, 11am not 10am." }] });
    assert.equal(resolvedClock.enquiry.pickupTime, "11:00", `${channel} checks the corrected pickup`);
    assert.equal(resolvedClock.enquiry.returnTime, "18:00", `${channel} retains the agreed return, not the rejected pickup`);
    assert(stockQueries.some(query => ["availability.forCart", "availability.forCartLines"].includes(query.name) && query.args.items.some(item => item.pickupTime === "11:00" && item.returnTime === "18:00")), `${channel} must check stock for the corrected window`);
    const pendingClockThread = [{ role: "user", content: equalClockOriginal }, { role: "user", content: "No, 11am not 10am." }, { role: "user", content: "Return at 6pm." }];
    const unresolvedEndpoint = await handleChat({ channel, messages: pendingClockThread });
    assert.equal(unresolvedEndpoint.enquiry.complete, false, `${channel} cannot book after only the other endpoint was clarified`);
    assert.equal(unresolvedEndpoint.enquiry.estimated, true);
    const multipleReturnOptions = await handleChat({ channel, messages: [{ role: "user", content: originalClocks }, { role: "user", content: "Actually, 11am please." }, { role: "user", content: "Return at 6pm or 7pm." }] });
    assert.equal(multipleReturnOptions.enquiry.complete, false, `${channel} cannot quote two return alternatives as pickup and return`);
    assert.equal(multipleReturnOptions.enquiry.estimated, true);
    stockQueries.length = 0;
    const resolvedEndpoint = await handleChat({ channel, messages: [...pendingClockThread, { role: "user", content: "Pickup at 11am." }] });
    assert.equal(resolvedEndpoint.enquiry.pickupTime, "11:00");
    assert.equal(resolvedEndpoint.enquiry.returnTime, "18:00");
    assert(stockQueries.some(query => ["availability.forCart", "availability.forCartLines"].includes(query.name) && query.args.items.some(item => item.pickupTime === "11:00" && item.returnTime === "18:00")), `${channel} stock check uses both clarified endpoints`);
    const rejectedModel = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote an FX3 for 3 November 2026." },
      { role: "assistant", content: "What times would you like?" },
      { role: "user", content: "Actually I don't want the FX3." },
      { role: "user", content: "10am to 6pm please." },
    ] });
    assert.match(rejectedModel.reply, /won't quote that model/);
    assert.equal(rejectedModel.enquiry, undefined, `${channel} must not quote a model the renter rejected`);
    for (const rejection of ["I no longer need the FX3.", "I don't need the FX3 anymore.", "I no longer want the FX3.", "I don't want the FX3 anymore."]) {
      const noLongerNeeded = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote an FX3 for 3 November 2026." },
        { role: "assistant", content: "What times would you like?" },
        { role: "user", content: rejection },
        { role: "user", content: "10am to 6pm please." },
      ] });
      assert.match(noLongerNeeded.reply, /won't quote that model/i, `${channel} must recognise ${rejection}`);
      assert.equal(noLongerNeeded.enquiry, undefined, `${channel} must not re-quote a model no longer needed`);
    }
  }
  const configuredApiKey=process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const unavailableChat=await handleChat({messages:[{role:"user",content:"Can you help me?"}]});
  assert.match(unavailableChat.reply,/\[open the contact form\]\(\/contact\)/,"chat still offers an actionable support path if the assistant is unconfigured");
  assert.equal(unavailableChat.resolvedInquiry,false);
  const unavailableEmail=await handleChat({messages:[{role:"user",content:"Can you help me?"}],channel:"email"});
  assert.equal(unavailableEmail.reply,"The assistant isn't configured yet.","email and voice callers retain the sentinel that prevents sending an unhelpful automated response");
  if(configuredApiKey!==undefined)process.env.OPENROUTER_API_KEY=configuredApiKey;
  const invalidRange=await run(2,{start:"2026-10-30",end:"2026-11-04"},"Two microphone kits from 30 October to 4 November 2026 please", "chat");
  assert.equal(invalidRange.enquiry.estimated,true,"a past start must not silently become a single-day future quote");
  assert.equal(invalidRange.enquiry.complete,false,"an invalid range must not generate a ready-to-book quote");
  const invalidEmailRange=await run(2,{start:"2026-10-30",end:"2026-11-04"},"Two microphone kits from 30 October to 4 November 2026 please", "email");
  assert.equal(invalidEmailRange.enquiry.estimated,true,"email must also ask for a valid range rather than shorten it");
  assert.equal(invalidEmailRange.enquiry.complete,false);
  for(const channel of ["chat","email"]){
    const returnOnly=await run(1,{start:"2026-11-04",end:"2026-11-04"},"One microphone kit, return on 4 November 2026",channel);
    assert.equal(returnOnly.enquiry.estimated,true,`${channel} must ask for pickup rather than assume the return day`);
    assert.equal(returnOnly.enquiry.complete,false);
    const conflictingDuration=await run(1,{start:"2026-11-03",end:"2026-11-05"},"One microphone kit, pickup 3 November 2026 and return 5 November 2026 for 7 days",channel);
    assert.equal(conflictingDuration.enquiry.estimated,true,`${channel} must clarify conflicting duration and return date`);
    assert.equal(conflictingDuration.enquiry.complete,false);
    intent = { intent: "availability", subject: "Rode Mic Pro", itemTypes: ["wireless-mic"], cameraModel: "", pricePref: "any", start: "2030-11-04", end: "2030-11-05", requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity: 1 }] };
    const rejectedReturn=await handleChat({channel,messages:[
      {role:"user",content:"One Rode Mic Pro, pickup 3 November 2030 and return 5 November 2030"},
      {role:"user",content:"Not return 5 November 2030"},
      {role:"user",content:"Pickup 4 November 2030"},
    ]});
    assert.equal(rejectedReturn.enquiry.estimated,true,`${channel} must clarify the rejected return after a pickup correction`);
    assert.equal(rejectedReturn.enquiry.complete,false,`${channel} cannot offer a bookable quote with the rejected return`);
  }
  const endOnly=await run(1,{start:"",end:"2030-11-20"},"One microphone kit please", "chat");
  assert.equal(endOnly.enquiry.estimated,false,"an omitted start does not invalidate a single explicit end date");
  assert.equal(endOnly.enquiry.start,"2030-11-20");assert.equal(endOnly.enquiry.end,"2030-11-20");
  const trustedReview = { customerName: "Renter", booking: {
    _id: "booking-test", status: "pending_verification", idVerifyStatus: "manual_review",
    idVerificationSource: "didit", verificationExpiresAt: Date.now() + 86400000,
    verificationChecks: { identity: "approved", selfie: "approved", address: "review" },
    lineItems: [{ title: "Sony FX3 camera", start: Date.now() + 86400000, end: Date.now() + 172800000 }],
  } };
  const stockReview = { customerName: "Renter", booking: {
    ...trustedReview.booking, stockReviewPending: true, idVerifyStatus: "required",
  } };
  for (const question of ["Why can't I upload my proof of address?", "Is my booking confirmed?", "Should I pay again?"]) {
    const response = await handleChat({ channel: "email", messages: [{ role: "user", content: question }] }, stockReview);
    assert.match(response.reply, /payment is recorded.*check the equipment/is, "a paid stock-review email must explain the actual blocker");
    assert.match(response.reply, /don't pay again/i);
    assert.doesNotMatch(response.reply, /try (?:again|verification)|upload.*documents/i);
  }
  for (const channel of ["chat", "email"]) {
    for (const question of ["How does verification work?", "What documents are accepted for verification?", "What documents do I need for verification?"]) {
      const response = await handleChat({ channel, messages: [
        { role: "user", content: "Why is my booking pending?" },
        { role: "assistant", content: "The equipment is being checked." },
        { role: "user", content: question },
      ] }, stockReview);
      assert.doesNotMatch(response.reply, /payment is recorded.*check the equipment/is,
        `${channel} should answer a general verification question rather than repeat an unrelated stock blocker`);
    }
  }
  const differentReference = await handleChat({ channel: "email", messages: [{ role: "user", content: "Is booking DBC-DIFFERENT confirmed?" }] }, stockReview);
  assert.doesNotMatch(differentReference.reply, /payment is recorded.*check the equipment/is, "a different explicit booking reference must not inherit this email thread's stock state");
  const differentItem = await handleChat({ channel: "email", messages: [{ role: "user", content: "Why can't I upload verification for my FX6 rental?" }] }, stockReview);
  assert.doesNotMatch(differentItem.reply, /payment is recorded.*check the equipment/is, "an unmatched named rental must not inherit this email thread's stock state");
  for (const channel of ["chat", "email"]) {
    for (const question of ["Am I eligible for membership?", "Can I qualify for an extension?", "Am I entitled to delivery?"]) {
      const response = await handleChat({ channel, messages: [{ role: "user", content: question }] }, trustedReview);
      assert.doesNotMatch(response.reply, /cancellation window|signed cancellation terms|nothing has been cancelled or refunded/i,
        `${channel} must not treat an unrelated eligibility question as a cancellation request: ${question}`);
    }
  }
  intent = { intent: "general", subject: "", itemTypes: [], cameraModel: "", pricePref: "any", start: "", end: "", requests: [] };
  const rentalPriceThread = [
    { role: "user", content: "Can you check my Sony FX3 rental?" },
    { role: "assistant", content: "I found that rental." },
    { role: "user", content: "What about the total?" },
  ];
  await handleChat({ channel: "email", messages: rentalPriceThread }, trustedReview);
  assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, "the email handler provides the selected rental for a natural price follow-up");
  accountBookingsForTest = [trustedReview.booking];
  for (const channel of ["chat", "email"]) {
    for (const question of ["What will I get back?", "What would I get back if I cancel?", "Would I get any credit?", "When will I be refunded?", "How long until the money is back?", "When can I expect my money back?", "How much do I still owe?"]) {
      facts='';
      const financialAnswer=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[rentalPriceThread[0],{role:'assistant',content:'I found that rental.'},{role:'user',content:question}]},trustedReview);
      if (!facts) assert.match(financialAnswer.reply,/can't verify the signed cancellation terms/i,`${channel} refuses to guess without the rental's signed terms`);
      else {
        assert.match(facts,/Signed-in renter's rental record 1:.*Sony FX3 camera/,`${channel} retains the owned rental for ${question}`);
        assert.match(facts,/Do not infer payment settlement/,`${channel} cannot infer refund or payment settlement from booking values`);
      }
    }
    for (const question of ["Am I verified?", "Did I pass?", "Am I approved?", "Is everything approved?", "When will I be verified?", "Why am I being asked to verify again?", "Why is this not confirmed yet?", "Can I collect before verifying?", "Can I pick up before verification?", "Can I collect without completing verification?"]) {
      facts = '';
      const response = await handleChat({channel, token:channel === 'chat' ? 'synthetic-renter' : undefined, messages:[rentalPriceThread[0], {role:'assistant',content:'Your rental is awaiting verification.'}, {role:'user',content:question}]}, trustedReview);
      if (channel === "email" && question === "Am I verified?") {
        assert.equal(facts, "", `${channel} answers this direct status question from the rental record`);
        assert.match(response.reply, /verification is recorded as needing review/i);
        assert.match(response.reply, /Photo ID: passed.*Proof of address: under review/i);
      } else {
        assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} uses the selected rental for the verification follow-up: ${question}`);
        assert.match(facts, /Photo ID: passed.*Proof of address: under review/i, `${channel} receives the recorded check states and must not invent approval`);
      }
    }
    for (const question of ["What do I owe?", "How much is left to pay?", "Have I been charged?", "How much was I charged?"]) {
      facts = '';
      await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages: [rentalPriceThread[0], {role:'assistant',content:'I found that rental.'}, {role:'user',content:question}]}, trustedReview);
      assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} keeps the selected rental for a payment follow-up: ${question}`);
      assert.match(facts, /Do not infer payment settlement/, `${channel} must not infer paid or outstanding amounts from a rental total`);
    }
    for (const [question, check] of [["Has my passport passed?", /photo id check is passed/i], ["Has my driving licence been approved?", /photo id check is passed/i], ["Was my utility bill approved?", /proof of address check is under review/i], ["Has my address been verified?", /proof of address check is under review/i], ["Have you received my ID?", /photo id check is passed/i]]) {
      const answer = await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "Your rental is awaiting verification." }, { role: "user", content: question }] }, trustedReview);
      assert.match(answer.reply, check, `${channel} reports the recorded aggregate check: ${question}`);
      assert.match(answer.reply, /can't confirm whether that particular file was received or approved/i, `${channel} never invents a specific document decision`);
    }
    const missingChecks = { ...trustedReview, booking: { ...trustedReview.booking, verificationChecks: null } };
    accountBookingsForTest = channel === "chat" ? [missingChecks.booking] : null;
    const unknownDocument = await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "I found the rental." }, { role: "user", content: "Has my passport passed?" }] }, missingChecks);
    assert.match(unknownDocument.reply, /can't confirm the current check result/i, `${channel} does not invent missing provider checks`);
    accountBookingsForTest = [trustedReview.booking];
    facts = '';
    await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [
      rentalPriceThread[0],
      { role: "assistant", content: "Your FX3 rental is pending. Your other rental is confirmed." },
      { role: "user", content: "When does it start?" },
    ] }, trustedReview);
    assert.doesNotMatch(facts, /Signed-in renter's rental record 1:/, `${channel} must not assume a pronoun refers to the earlier rental after another was mentioned`);
    assert.match(facts, /which rental|identify.*rental|multiple rentals/i, `${channel} asks which rental rather than relying on an assistant-authored claim`);
    for (const question of ["Has my proof of address been approved?", "Did my proof of address pass?", "Has my selfie passed?"]) {
      facts = '';
      await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "Your rental is awaiting verification." }, { role: "user", content: question }] }, trustedReview);
      assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} must supply the selected rental's verification facts: ${question}`);
    }
    for (const question of ["How much was the rental?", "How much is the booking?"]) {
      await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "I found that rental." }, { role: "user", content: question }] }, trustedReview);
      assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} must retain the rental when asked its price: ${question}`);
    }
    await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "I found that rental." }, { role: "user", content: "What is the status?" }] }, trustedReview);
    assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} must retain the selected rental for a status follow-up`);
    assert.doesNotMatch(facts, /Previously rented: Sony FX3 camera/i, `${channel} must not claim a pending rental has already been hired`);
    await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "I found that rental." }, { role: "user", content: "Which items are included?" }] }, trustedReview);
    assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} must retain the rental for an included-items follow-up`);
    facts = '';
    await handleChat({ channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages: [rentalPriceThread[0], {role:'assistant',content:'I found that rental.'}, {role:'user',content:'How many items are there?'}] }, trustedReview);
    assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, `${channel} must provide the selected rental for an item-count follow-up`);
    await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "For your rental, I recommend the FX30 as an alternative." }, { role: "user", content: "Which items are included?" }] }, trustedReview);
    assert.doesNotMatch(facts, /Signed-in renter's rental record 1:/, `${channel} must not reuse the rental when the included-items question concerns an alternative`);
    await handleChat({ channel, token: channel === "chat" ? "synthetic-renter" : undefined, messages: [rentalPriceThread[0], { role: "assistant", content: "For your rental, I recommend the FX30 as an alternative." }, { role: "user", content: "What is the status?" }] }, trustedReview);
    assert.doesNotMatch(facts, /Signed-in renter's rental record 1:/, `${channel} must not attach rental status after the subject changes to an alternative`);
  }
  accountBookingsForTest = null;
  for (const status of ["confirmed", "cancelled", "returned"]) {
    const booking = { ...trustedReview.booking, status };
    await handleChat({ channel: "email", messages: rentalPriceThread }, { ...trustedReview, booking });
    assert.doesNotMatch(facts, /Previously rented: Sony FX3 camera/i, `${status} alone must not prove the customer collected the equipment`);
  }
  const cancelFollowUp = await handleChat({ channel: "email", messages: [
    rentalPriceThread[0],
    { role: "assistant", content: "I found that rental." },
    { role: "user", content: "Can I cancel?" },
  ] }, trustedReview);
  assert.doesNotMatch(cancelFollowUp.reply, /need the rental selected/i, "the handler keeps the rental selected for a short cancellation follow-up");
  assert.match(cancelFollowUp.reply, /signed cancellation terms|eligibility|cancellation window/i, "the handler uses the selected rental's cancellation evidence");
  await handleChat({ channel: "email", messages: [
    rentalPriceThread[0],
    { role: "assistant", content: "Your rental is confirmed. Pickup is at 10am." },
    { role: "user", content: "Where is it?" },
  ] }, trustedReview);
  assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, "the email handler retains the rental after a multi-sentence handover answer");
  await handleChat({ channel: "email", messages: [
    rentalPriceThread[0],
    { role: "assistant", content: "I found that rental." },
    { role: "user", content: "Can I extend it until the 12th November 2030?" },
  ] }, trustedReview);
  assert.match(facts, /Signed-in renter's rental record 1:.*Sony FX3 camera/, "an extension destination preserves the email thread's rental facts");
  assert.doesNotMatch(facts, /does not identify a saved rental uniquely/, "the extension destination is not mistaken for the existing rental date");
  await handleChat({ channel: "email", messages: [
    rentalPriceThread[0],
    { role: "assistant", content: "Your rental is active. I can recommend a Sony FX6 instead." },
    { role: "user", content: "What about the price?" },
  ] }, trustedReview);
  assert.doesNotMatch(facts, /Signed-in renter's rental record 1:/, "an equipment recommendation cannot turn its price question into a stale rental quote");
  await handleChat({ channel: "email", messages: [{ role: "user", content: "What is the status of DBC-ABCDEFGH?" }] }, {
    customerName: "Renter", booking: { _id: "owned-abcdefgh", status: "pending_verification", idVerifyStatus: "pending", lineItems: [{ title: "Reference fixture camera", start: "2030-11-03", end: "2030-11-04" }] },
  });
  assert.match(facts, /Signed-in renter's rental record 1:.*Reference fixture camera/, "a verified email thread naming its reference supplies its own booking facts to the response handler");
  const verificationMessage = "My Didit upload is stuck";
  const emailReview = await handleChat({ channel: "email", messages: [
    { role: "user", content: "Can you check my Sony FX3 rental?" },
    { role: "assistant", content: "I found it." },
    { role: "user", content: verificationMessage },
  ] }, trustedReview);
  const { verificationRecovery } = load("shared/gafferVerificationGuidance.ts");
  assert.equal(emailReview.reply, verificationRecovery(verificationMessage, { status: "manual_review", source: "didit", checks: trustedReview.booking.verificationChecks, expired: false }),
    "trusted rental email and rental chat share the same provider-safe review guidance");
  const rejectedVerification = { ...trustedReview, booking: { ...trustedReview.booking, idVerifyStatus:"rejected",
    verificationRetryAvailable:false, verificationFailureReason:"Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help." } };
  const rejectedEmail = await handleChat({ channel:"email",messages:[{role:"user",content:"Why did Didit decline my verification?"}] }, rejectedVerification);
  assert.match(rejectedEmail.reply,/cannot offer another attempt.*message the team/i);
  assert.doesNotMatch(rejectedEmail.reply,/open verification|see the current options|try again/i);
  assert(rejectedEmail.reply.includes(`[Message the team about this rental](https://dbcinemarentals.com/account?rental=${rejectedVerification.booking._id}#chat)`));
  const retriableVerification = { ...rejectedVerification, booking:{...rejectedVerification.booking,verificationRetryAvailable:true,verificationFailureReason:"Use a current photo ID."} };
  const retriableEmail = await handleChat({ channel:"email",messages:[{role:"user",content:"Why did Didit decline my verification?"}] }, retriableVerification);
  assert(retriableEmail.reply.includes(`[Open this rental's verification page](https://dbcinemarentals.com/account/verification/${retriableVerification.booking._id})`));
  const expiredCutoffEmail = await handleChat({ channel:"email", messages:[{role:"user",content:"My Didit link expired, can I restart?"}] }, {
    ...trustedReview, booking:{...trustedReview.booking, idVerifyStatus:"required", verificationWindowClosed:true}
  });
  assert.match(expiredCutoffEmail.reply, /online verification.*closed.*message the team/i);
  assert.doesNotMatch(expiredCutoffEmail.reply, /restart|verify again|\/account\/verification\//i);
  assert(expiredCutoffEmail.reply.includes(`[Message the team about this rental](https://dbcinemarentals.com/account?rental=${trustedReview.booking._id}#chat)`));
  const followUpReview = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }, { role: "assistant", content: "Please open verification and uploads." }, { role: "user", content: "The button is still missing." }] }, trustedReview);
  assert.match(followUpReview.reply, /recorded as needing review/i, "a follow-up to the verified email's own rental keeps provider-safe guidance");
  const incidentalTeamMessage = "The team asked me to retry, but my Didit upload is stuck";
  const emailIncidentalTeam = await handleChat({ channel: "email", messages: [{ role: "user", content: incidentalTeamMessage }] }, trustedReview);
  assert.match(emailIncidentalTeam.reply, /recorded as needing review/i, "an incidental team mention does not suppress the same verification guidance in email");
  trustedReview.booking.idVerifyStatus = "processing";
  trustedReview.booking.verificationChecks = { identity: "approved", selfie: "approved", address: "approved" };
  const emailProcessing = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailProcessing.reply, /individual document checks are recorded as passed.*final verification decision is still processing/i, "email distinguishes passed checks from final approval");
  trustedReview.booking.verificationChecks = { identity: "approved", selfie: "approved", address: "waiting" };
  trustedReview.booking.idVerifyStatus = "verified";
  const emailConflict = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailConflict.reply, /team needs to check the conflicting results/i);
  assert.doesNotMatch(emailConflict.reply, /please open verification and uploads|upload again/i);
  trustedReview.booking.verificationChecks = { identity: "approved", selfie: "approved", address: "approved" };
  trustedReview.booking.verificationApprovalProven = false;
  const emailUnproven = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailUnproven.reply, /can't confirm the approval evidence/i, "email must not claim an unproven verification is approved");
  trustedReview.booking.verificationApprovalProven = true;
  const emailProven = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailProven.reply, /verification is recorded as approved/i, "proven provider approval remains usable");
  trustedReview.booking.verificationPickupIssue = "expires";
  const emailPickupExpiry = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailPickupExpiry.reply, /expires before pickup.*verify again/i, "email must explain renewal needed before pickup");
  assert.match(emailPickupExpiry.reply, /Open this rental's verification page/, "a scoped expiry reply provides the authenticated recovery link");
  trustedReview.booking.idVerifyStatus = "required";
  trustedReview.booking.verificationPickupIssue = null;
  const invalidLinkEmail = await handleChat({ channel:"email", messages:[{role:"user",content:"My Didit link says it is invalid"}] },trustedReview);
  assert.match(invalidLinkEmail.reply,/restart there if prompted/i);
  assert.match(invalidLinkEmail.reply,/Open this rental's verification page/);
  trustedReview.booking.idVerifyStatus = "verified";
  trustedReview.booking.verificationPickupIssue = "unknown";
  const emailPickupUnknown = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailPickupUnknown.reply, /can't confirm the pickup time/i, "email must not assume an unknown pickup is covered");
  trustedReview.booking.verificationPickupIssue = null;
  trustedReview.booking.verificationExpiresAt = Date.now() - 1000;
  trustedReview.booking.verificationExpiredForRental = false;
  const emailActive = await handleChat({ channel: "email", messages: [{ role: "user", content: verificationMessage }] }, trustedReview);
  assert.match(emailActive.reply, /verification is recorded as approved/i, "the expired reusable badge cannot revoke the approval of an existing active rental");
  assert.equal(verificationRecovery(`${verificationMessage}, please connect me with the team`, { status: "manual_review" }), null,
    "explicit human requests remain on the escalation path");
  let result = await run();
  assert(result.sharedRefreshes > 0, "Gaffer refreshes Rental Manager stock before quote reads");
  const candidateReads = stockQueries.filter(read => read.args?.listingId);
  assert(candidateReads.length > 1, "the regression exercises multiple candidate stock reads");
  for (const read of candidateReads) {
    assert(stockRefreshItems.some(items => items.some(item => String(item.listingId) === String(read.args.listingId))), `Gaffer refreshes each checked candidate, including ${read.args.listingId}`);
  }
  stockRefreshUnavailable = true;
  const noRefresh = await run();
  stockRefreshUnavailable = false;
  assert.notEqual(noRefresh.enquiry.stockVerified, true, "missing refresh capability must not verify stock");
  assert.notEqual(noRefresh.enquiry.complete, true, "missing refresh capability must not produce a complete quote");
  assert.equal(result.enquiry.days, 3, "72 hours is three days, not four inclusive calendar dates");
  assert.equal(result.enquiry.complete, true);
  assert.equal(result.enquiry.total, 212, "each 3-day total discount is applied before the final whole-pound ceiling and quantity allocation");
  const lines = result.enquiry.requests[0].lines;
  assert.equal(lines.find(x => x.listingId === a._id).quantity, 2);
  assert(!lines.some(x => x.listingId === duplicate._id), "another account's advert cannot duplicate the physical Rode pool");
  assert.equal(lines.filter(x => x.alternative).reduce((sum, x) => sum + x.quantity, 0), 2);
  assert(result.email.includes("(alternative; please confirm)"));
  assert(result.email.includes("Total for this option: £212.00"));
  assert.equal((result.email.match(/Rode Mic Pro Kit/g) || []).length, 1, "the proposed item must appear once, not repeat as an equipment-options section");
  assert(!result.email.includes("Multi-day rates per unit"), "do not append an irrelevant full rate ladder to every quote");
  assert(result.email.startsWith("Hi there,\n\n"), "email replies should start like a concise personal note");
  assert(!result.email.endsWith("DB Cinema Rentals Team"), "the quote formatter leaves the shared sign-off to the mail sender");
  const sameDayEmail = await run(1, {
    start: "2026-11-01", end: "2026-11-01", pickupTime: "14:00", returnTime: "18:00",
    requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity: 1 }],
  }, "Please quote one Rode Mic Pro kit for 1 November 2026, pickup at 2pm and return at 6pm.");
  assert.equal(sameDayEmail.enquiry.sameDayFee, 2.4, "the email planner applies the exact 10% same-day fee");
  assert.match(sameDayEmail.email, /£24\.00 equipment \+ £2\.40 same-day fee = £26\.40/, "the customer email itemizes the exact fee and total");
  const deliveredHtml = brandedEmailHtml(`<html><body>${result.email}</body></html>`);
  assert.equal(deliveredHtml, `<html><body>${result.email}</body></html>`, "business email branding preserves the prepared body without appending a duplicate footer");
  assert.doesNotMatch(deliveredHtml, /data-dbc-email-footer|The DB Cinema Rentals Team/i, "the application does not append another signature/footer");
  assert(!result.email.includes("deposit"), "the rental quote must stay focused on gear hire");
  assert(result.email.includes("[Rode Mic Pro Kit](https://dbcinemarentals.com/gear/"), "equipment links should have readable labels");
  assert(facts.includes("RENTAL ENQUIRY EVIDENCE:"));
  legacyCatalogMode = true;
  result = await run(1, {
    subject: "Sony FX3", itemTypes: ["camera-body"],
    requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1, allowAlternatives: false }],
  }, "Please quote the Sony FX3 camera body for 20-23 November 2030, pickup at 10am and return at 10am.");
  assert.equal(result.enquiry.complete, true, "the exact quote still works when production is on the older catalogue API");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "legacy fallback must keep the requested FX3 listing exact");
  listings.push(remusLens);
  result = await run(1, {
    subject: "Blazar Remus 45mm T2 1.5x PL anamorphic lens", itemTypes: ["lens"],
    start: "2026-11-20", end: "2026-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Blazar Remus 45mm T2 1.5x PL anamorphic lens", itemType: "lens", quantity: 1, allowAlternatives: false }],
  }, "Please quote the Blazar Remus 45mm T2 1.5x PL anamorphic lens for 20 November 2026, pickup at 10am and return at 6pm.");
  assert.equal(result.enquiry.complete, true, "the catalogue multiplication sign must match the typed 1.5x model notation");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, remusLens._id, "the exact Remus focal length must not be replaced by another lens");
  listings.splice(listings.indexOf(remusLens), 1);
  intent = {
    intent: "availability",
    subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal",
    itemTypes: ["camera-body", "lens", "gimbal"],
    cameraModel: "Sony a7 III",
    pricePref: "any",
    requests: [{
      subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal",
      itemType: "camera-body",
      quantity: 1,
      quantityIsListingUnits: true,
      allowAlternatives: true,
    }],
    requirementsComplete: true,
  };
  const fx3Email = await handleChat({
    messages: [{ role: "user", content: "Please quote one FX 3 camera body only for 3 November 2026." }],
    channel: "email",
    emailSubject: "Sony FX3 on 3 November",
  });
  assert.match(understandingPrompt, /CUSTOMER: Email subject \(customer text\): Sony FX3 on 3 November\nCUSTOMER: Please quote one FX 3 camera body only/,
    "an email subject must appear before the customer's message rather than being prepended to their latest instruction");
  assert.match(fx3Email.reply, /^I can quote Sony FX3 camera body for 3 November 2026\./i, "date-only chat quotes the exact requested model without claiming unselected times are available");
  assert(fx3Email.reply.includes("A possible window is pickup at 09:00 and return at 22:00."));
  assert(!/available on 3 November|times are available/i.test(fx3Email.reply));
  assert(!/1 of 1 requested|confirmed.*confirmed/i.test(fx3Email.reply), "the chat quote does not repeat robotic quantity confirmations");
  const fx3EmailBody = formatGafferEmailReply(fx3Email.reply, fx3Email.cards, fx3Email.enquiry, undefined, fx3Email.additionalAnswer, undefined, "Please quote one FX 3 camera body only for 3 November 2026.");
  assert.equal(fx3Email.enquiry.requests[0].lines[0].listingId, cameraListing._id, "a mistaken A7/gimbal parse must be corrected to the exact FX3 request");
  assert.equal(fx3Email.enquiry.requests[0].lines[0].alternative, false, "substitutions are suppressed unless the email explicitly welcomes them");
  assert.equal(fx3Email.enquiry.requests[0].lines[0].perDay, 60);
  assert.equal(fx3Email.enquiry.total, 60);
  assert.equal(fx3Email.enquiry.requests[0].lines[0].displayTitle, "Sony FX3 camera body", "body-only requests get a short body label even when the real listing contains standard kit extras");
  assert(!/a7 iii|gimbal/i.test(fx3EmailBody), "a camera-only FX3 email must not upsell a different body or an unrequested gimbal");
  assert(fx3EmailBody.includes("[Sony FX3 camera body](https://dbcinemarentals.com/gear/"), "the final email must link the exact requested body label rather than the full bundle title");
  assert(!fx3EmailBody.includes("Sony FX3 Body Kit"), "the email must not reframe a body-only quote as a bundle upsell");
  assert.equal(fx3Email.enquiry.timed, false, "a date-only request must remain untimed until the customer chooses a window");
  assert.match(fx3EmailBody, /possible window is pickup at .* and return at .*; I’ll confirm availability once you tell me those times suit/i);
  assert(!/is available on 3 November/i.test(fx3EmailBody), "a system-suggested window must not be presented as the customer's confirmed availability");
  assert(fx3EmailBody.startsWith("Hi there,\n\n"), "the email reply stays personal; the common sender adds the team sign-off");
  assert(!fx3EmailBody.includes("Multi-day rates per unit"), "the email stays focused instead of appending a rate ladder");
  const fx3Chat = await handleChat({
    messages: [{ role: "user", content: "Please quote one FX3 camera body only for 3 November 2026." }],
    channel: "chat",
  });
  assert.equal(fx3Chat.enquiry.requests[0].lines[0].listingId, cameraListing._id, "chat retains the exact requested FX3 listing");
  assert.match(fx3Chat.reply, /possible window for Sony FX3 camera body on 3 November 2026/i, "chat offers the same suggested date-only window as email");
  assert(!/available on 3 November|a7 iii|gimbal/i.test(fx3Chat.reply), "chat does not claim stock at unselected times or substitute a bundle");
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1}] };
    const longer = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm."},{role:"assistant",content:"I can check those dates."},{role:"user",content:"I need it for two extra days."}]});
    assert.equal(longer.enquiry?.end, "2026-11-07", `${channel} checks the extended return date after two extra days`);
    assert.equal(longer.enquiry?.start, "2026-11-03", `${channel} keeps the agreed pickup date`);
    assert.equal(longer.enquiry?.returnTime, "18:00", `${channel} preserves the existing return time`);
    const unclearLonger = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm."},{role:"user",content:"Could I keep it two extra days?"}]});
    assert(!unclearLonger.enquiry || unclearLonger.enquiry.end === "2026-11-07", `${channel} must not silently use the old dates for another extension phrasing: ${JSON.stringify(unclearLonger.enquiry)}`);
    const clarifiedLonger = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, pickup 3 November 2026 at 10am and return 5 November 2026 at 6pm."},{role:"user",content:"Could I keep it two extra days?"},{role:"assistant",content:"Please confirm the new return date and time so I can check the revised quote."},{role:"user",content:"Return 7 November 2026 at 6pm."}]});
    assert.equal(clarifiedLonger.enquiry?.end,"2026-11-07",`${channel} resumes the quote when the new return date is specified`);
  }
  const savedIntentBeforeBookingClarification=intent;
  accountBookingsForTest=[{_id:'camera-booking',status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:'2026-11-07',end:'2026-11-08',pickupTime:'09:00',returnTime:'18:00'}]},{_id:'lens-booking',status:'confirmed',lineItems:[{title:'Canon RF 24-70mm lens',start:'2026-11-12',end:'2026-11-13',pickupTime:'09:00',returnTime:'18:00'}]}];
  intent={intent:'recommend',subject:'lens',itemTypes:['lens'],cameraModel:'',pricePref:'any',requests:[]};
  const namedBookingCard=await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Please check my Canon RF 24-70mm lens rental.'},{role:'assistant',content:'I found your rental.'},{role:'user',content:'Can you suggest a lens for this rental?'}]});
  assert(namedBookingCard.cards.length,'fixture should return a real recommendation card');
  assert(namedBookingCard.cards.every(card=>!card.item?.addonBookingId || card.item.addonBookingId==='lens-booking'),'an add-on must never point to the other rental');
  assert(namedBookingCard.cards.some(card=>card.item?.addonBookingId==='lens-booking'),'an identified rental remains available for its add-on');
  const unclearBookingCard=await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Please suggest a lens for my rental.'}]});
  assert(unclearBookingCard.cards.length && unclearBookingCard.cards.every(card=>!card.item?.addonBookingId),'an ambiguous rental must not attach an arbitrary add-on target');
  const mismatchedEmailCard=await handleChat({channel:'email',messages:[{role:'user',content:'Please suggest a lens for my Canon RF 24-70mm lens rental.'}]},trustedReview);
  assert(mismatchedEmailCard.cards.length && mismatchedEmailCard.cards.every(card=>!card.item?.addonBookingId),'an email about a different rental must not target the thread rental');
  const mismatchedScopedCard=await handleChat({channel:'chat',token:'synthetic-renter',rentalBookingId:'camera-booking',messages:[{role:'user',content:'Please suggest a lens for my Canon RF 24-70mm lens rental.'}]});
  assert(mismatchedScopedCard.cards.length && mismatchedScopedCard.cards.every(card=>!card.item?.addonBookingId),'a scoped chat must not target its open rental when the customer names a different rental');
  const matchingScopedCard=await handleChat({channel:'chat',token:'synthetic-renter',rentalBookingId:'lens-booking',messages:[{role:'user',content:'Please suggest a lens for my Canon RF 24-70mm lens rental.'}]});
  assert(matchingScopedCard.cards.some(card=>card.item?.addonBookingId==='lens-booking'),'a matching scoped rental remains a valid add-on target');
  for (const channel of ['chat','email']) for (const status of ['pending_verification','pending','reserved','paid','awaiting_review']) {
    const unconfirmedBooking={_id:`unconfirmed-${status}`,status,lineItems:[{title:'Sony FX3 camera body',start:'2026-11-07',end:'2026-11-08'}]};
    accountBookingsForTest=channel==='chat'?[unconfirmedBooking]:null;
    const unconfirmedCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,rentalBookingId:channel==='chat'?unconfirmedBooking._id:undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:unconfirmedBooking}:undefined);
    assert(unconfirmedCard.cards.length,`${channel} fixture should return a real recommendation for ${status}`);
    assert(unconfirmedCard.cards.every(card=>!card.item?.addonBookingId),`${channel} must not attach an add-on to a ${status} rental that is not confirmed`);
  }
  for (const channel of ['chat','email']) for (const status of ['confirmed','active']) {
    const eligibleBooking={_id:`eligible-${status}`,status,lineItems:[{title:'Sony FX3 camera body',start:'2030-11-07',end:'2030-11-08',pickupTime:'09:00',returnTime:'18:00'}]};
    accountBookingsForTest=channel==='chat'?[eligibleBooking]:null;
    const eligibleCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,rentalBookingId:channel==='chat'?eligibleBooking._id:undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:eligibleBooking}:undefined);
    assert(eligibleCard.cards.some(card=>card.item?.addonBookingId===eligibleBooking._id),`${channel} preserves add-on linking for ${status} rentals`);
  }
  for (const channel of ['chat','email']) {
    const embeddedClockBooking={_id:`embedded-clock-${channel}`,status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:Date.parse('2030-11-10T09:17:00Z'),end:Date.parse('2030-11-13T18:43:00Z'),pickupTime:'09:00',returnTime:'18:00'}]};
    accountBookingsForTest=channel==='chat'?[embeddedClockBooking]:null;
    const embeddedClockCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:embeddedClockBooking}:undefined);
    const embeddedItem=embeddedClockCard.cards.find(card=>card.item?.addonBookingId===embeddedClockBooking._id)?.item;
    assert(embeddedItem,`${channel} retains the add-on action for the matched rental`);
    assert.equal(embeddedItem.addonStart,'2030-11-10');
    assert.equal(embeddedItem.addonEnd,'2030-11-13');
    if (channel === 'chat') {
      assert.equal(embeddedItem.addonPickupTime, '09:00');
      assert.equal(embeddedItem.addonReturnTime, '18:00');
      for (const [label, replacement] of [
        ['ownership revoked', []],
        ['foreign booking', [{...embeddedClockBooking, _id:'other-booking'}]],
        ['changed time', [{...embeddedClockBooking, lineItems:[{...embeddedClockBooking.lineItems[0], pickupTime:'10:00'}]}]],
        ['pending rental', [{...embeddedClockBooking, status:'pending_verification'}]],
      ]) {
        addonRaceReads = 0; addonRaceBookings = replacement;
        const raced = await handleChat({channel,token:'synthetic-renter',messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]});
        assert.deepEqual(raced.cards, [], `${label} must not retain cards based on a stale rental snapshot`);
        assert.match(raced.reply, /rental details may have changed/i, `${label} asks the renter to recheck`);
        assert.doesNotMatch(JSON.stringify(raced), /PRIVATE ADDRESS|PRIVATE PHONE/);
      }
      addonRaceBookings = undefined;
    }
    assert.doesNotMatch(JSON.stringify(embeddedClockCard),new RegExp(`${embeddedClockBooking.lineItems[0].start}|${embeddedClockBooking.lineItems[0].end}`),`${channel} never returns timestamp-encoded handover clocks`);
    const splitPeriodBooking={_id:`split-period-${channel}`,status:'confirmed',lineItems:[
      {title:'Canon RF 24-70mm lens',start:'2030-11-07',end:'2030-11-08',pickupTime:'09:00',returnTime:'18:00'},
      {title:'Sony FX3 camera body',start:'2030-11-10',end:'2030-11-13',pickupTime:'09:00',returnTime:'18:00'},
    ]};
    accountBookingsForTest=channel==='chat'?[splitPeriodBooking]:null;
    facts='';
    const splitPeriodCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my rental.'}]},channel==='email'?{customerName:'Renter',booking:splitPeriodBooking}:undefined);
    assert(splitPeriodCard.cards.length,`${channel} fixture should return a real recommendation for the selected rental`);
    assert(splitPeriodCard.cards.every(card=>!card.item?.addonBookingId),`${channel} must not use the first line's dates to link an add-on when the selected rental has mixed item periods`);
    assert.match(facts,/different or unverified date windows.*ask which item dates should apply/i,`${channel} explains why it needs an add-on period instead of inventing one`);
    const selectedModelPeriodCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a Canon RF 24-70mm lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:splitPeriodBooking}:undefined);
    assert(selectedModelPeriodCard.cards.some(card=>card.item?.addonBookingId===splitPeriodBooking._id&&card.item?.addonStart==='2030-11-10'&&card.item?.addonEnd==='2030-11-13'),`${channel} uses the uniquely named rental line period rather than the first line`);
    const selectedDatePeriodCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my rental from 10 November 2030 to 13 November 2030.'}]},channel==='email'?{customerName:'Renter',booking:splitPeriodBooking}:undefined);
    assert(selectedDatePeriodCard.cards.some(card=>card.item?.addonBookingId===splitPeriodBooking._id&&card.item?.addonStart==='2030-11-10'&&card.item?.addonEnd==='2030-11-13'),`${channel} uses an exact renter-selected date window to resolve the add-on period`);
    const conflictingSelectionCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental from 7 November 2030 to 8 November 2030.'}]},channel==='email'?{customerName:'Renter',booking:splitPeriodBooking}:undefined);
    assert(conflictingSelectionCard.cards.every(card=>!card.item?.addonBookingId),`${channel} does not link an add-on when the named line and requested dates conflict`);
    const splitTimeBooking={_id:`split-time-${channel}`,status:'confirmed',lineItems:[
      {title:'Canon RF 24-70mm lens',start:'2030-11-10',end:'2030-11-13',pickupTime:'11:00',returnTime:'17:00'},
      {title:'Sony FX3 camera body',start:'2030-11-10',end:'2030-11-13',pickupTime:'09:00',returnTime:'18:00'},
    ]};
    accountBookingsForTest=channel==='chat'?[splitTimeBooking]:null;
    const dateOnlyTimeChoice=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my rental from 10 November 2030 to 13 November 2030.'}]},channel==='email'?{customerName:'Renter',booking:splitTimeBooking}:undefined);
    assert(dateOnlyTimeChoice.cards.every(card=>!card.item?.addonBookingId),`${channel} does not treat a date-only match as selecting between same-date lines with different times`);
    const selectedTimeLine=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a Canon RF 24-70mm lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:splitTimeBooking}:undefined);
    assert(selectedTimeLine.cards.some(card=>card.item?.addonBookingId===splitTimeBooking._id&&card.item?.addonPickupTime===(channel==='chat'?'09:00':undefined)&&card.item?.addonReturnTime===(channel==='chat'?'18:00':undefined)),`${channel} selects the line without exposing its handover times`);
    const exactTimeChoice=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my rental from 10 November 2030 to 13 November 2030, pickup at 09:00 and return at 18:00.'}]},channel==='email'?{customerName:'Renter',booking:splitTimeBooking}:undefined);
    assert(exactTimeChoice.cards.some(card=>card.item?.addonBookingId===splitTimeBooking._id&&card.item?.addonPickupTime===(channel==='chat'?'09:00':undefined)&&card.item?.addonReturnTime===(channel==='chat'?'18:00':undefined)),`${channel} resolves the requested period without returning saved handover times`);
    const conflictingTimeChoice=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental from 10 November 2030 to 13 November 2030, pickup at 11:00 and return at 17:00.'}]},channel==='email'?{customerName:'Renter',booking:splitTimeBooking}:undefined);
    assert(conflictingTimeChoice.cards.every(card=>!card.item?.addonBookingId),`${channel} does not attach the selected FX3 line to a different item's time window`);
    const inheritedTimeBooking={_id:`inherited-time-${channel}`,status:'confirmed',pickupTime:'10:00',returnTime:'17:00',lineItems:[
      {title:'Sony FX3 camera body',start:'2030-11-10',end:'2030-11-13'},
      {title:'Canon RF 24-70mm lens',start:'2030-11-10',end:'2030-11-13'},
    ]};
    accountBookingsForTest=channel==='chat'?[inheritedTimeBooking]:null;
    const inheritedTimeCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:inheritedTimeBooking}:undefined);
    assert(inheritedTimeCard.cards.some(card=>card.item?.addonBookingId===inheritedTimeBooking._id&&card.item?.addonPickupTime===(channel==='chat'?'10:00':undefined)&&card.item?.addonReturnTime===(channel==='chat'?'17:00':undefined)),`${channel} can select inherited clocks without exposing them`);
    for (const [label, start, pickupTime, returnTime] of [
      ['reversed same-day clocks', '2030-11-10', '18:00', '09:00'],
      ['nonexistent London DST clock', '2030-03-31', '01:30', '04:00'],
    ]) {
      const invalidWindowBooking={_id:`invalid-window-${channel}-${label}`,status:'confirmed',lineItems:[
        {title:'Sony FX3 camera body',start,end:start,pickupTime,returnTime},
      ]};
      accountBookingsForTest=channel==='chat'?[invalidWindowBooking]:null;
      const invalidWindowCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:invalidWindowBooking}:undefined);
      assert(invalidWindowCard.cards.length,`${channel} still returns the grounded recommendation when a booking period is invalid`);
      assert(invalidWindowCard.cards.every(card=>!card.item?.addonBookingId),`${channel} does not link or quote an add-on against ${label}`);
    }
    const explicitNullClockBooking={_id:`null-time-${channel}`,status:'confirmed',pickupTime:'10:00',returnTime:'17:00',lineItems:[
      {title:'Sony FX3 camera body',start:'2030-11-10',end:'2030-11-13',pickupTime:null,returnTime:null},
      {title:'Canon RF 24-70mm lens',start:'2030-11-10',end:'2030-11-13'},
    ]};
    accountBookingsForTest=channel==='chat'?[explicitNullClockBooking]:null;
    const explicitNullClockCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:explicitNullClockBooking}:undefined);
    assert(explicitNullClockCard.cards.every(card=>!card.item?.addonBookingId),`${channel} preserves explicit null line clocks instead of inheriting booking-level times`);
    const ambiguousSelectionMessage='Please suggest a lens for my Sony FX3 rental; pickup 7 November 2030, return 8 November 2030, for 7 days.';
    assert.equal(rentalEnquiryWindow([{role:'user',content:ambiguousSelectionMessage}],'2026-11-01').ambiguous,true,'fixture includes conflicting date evidence');
    const ambiguousSelectionCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:ambiguousSelectionMessage}]},channel==='email'?{customerName:'Renter',booking:splitPeriodBooking}:undefined);
    assert(ambiguousSelectionCard.cards.every(card=>!card.item?.addonBookingId),`${channel} does not link from a model when the same renter turn has ambiguous dates`);
    const malformedLineBooking={...splitPeriodBooking,_id:`malformed-period-${channel}`,lineItems:[...splitPeriodBooking.lineItems,null]};
    accountBookingsForTest=channel==='chat'?[malformedLineBooking]:null;
    const malformedLineCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:malformedLineBooking}:undefined);
    assert(malformedLineCard.cards.every(card=>!card.item?.addonBookingId),`${channel} does not treat remaining valid rows as a complete booking when a malformed item row exists`);
    const unknownSameModelBooking={...splitPeriodBooking,_id:`unknown-same-model-${channel}`,lineItems:[...splitPeriodBooking.lineItems,{title:'Sony FX3 camera body',start:null,end:null}]};
    accountBookingsForTest=channel==='chat'?[unknownSameModelBooking]:null;
    const unknownSameModelCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:unknownSameModelBooking}:undefined);
    assert(unknownSameModelCard.cards.every(card=>!card.item?.addonBookingId),`${channel} cannot choose one period when another matching item has unknown dates`);
    const uniformPeriodBooking={_id:`uniform-period-${channel}`,status:'confirmed',lineItems:[
      {title:'Sony FX3 camera body',start:'2030-11-10',end:'2030-11-13',pickupTime:'09:00',returnTime:'18:00'},
      {title:'Canon RF 24-70mm lens',start:'2030-11-10',end:'2030-11-13',pickupTime:'09:00',returnTime:'18:00'},
    ]};
    accountBookingsForTest=channel==='chat'?[uniformPeriodBooking]:null;
    const uniformPeriodCard=await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]},channel==='email'?{customerName:'Renter',booking:uniformPeriodBooking}:undefined);
    assert(uniformPeriodCard.cards.some(card=>card.item?.addonBookingId===uniformPeriodBooking._id),`${channel} can still link add-ons when every rental line has the same verified period`);
    const uniformAddonItem=uniformPeriodCard.cards.find(card=>card.item?.addonBookingId===uniformPeriodBooking._id)?.item;
    const uniformAddonDraft=buildGafferAddonRequestDraft(uniformAddonItem);
    assert(uniformAddonDraft?.text.includes(uniformAddonItem.title)&&uniformAddonDraft.text.includes('2030-11-10 to 2030-11-13')&&(channel==='chat'||uniformAddonDraft.text.includes('confirm the current rental times')),`${channel} carries the exact selected item and dates into an editable request without exposing saved handover times`);
    assert(channel==='chat'||(!uniformAddonDraft.text.includes('09:00')&&!uniformAddonDraft.text.includes('18:00')),`${channel} does not expose saved handover times in the draft`);
    assert(!uniformAddonDraft.text.includes(uniformPeriodBooking._id),`${channel} does not expose an internal booking id in the renter draft`);
  }
  accountBookingsForTest=[{_id:'booking-12345678',status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:'2026-11-07',end:'2026-11-08',pickupTime:'09:00',returnTime:'18:00'}]},{_id:'booking-87654321',status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:'2026-11-12',end:'2026-11-13',pickupTime:'09:00',returnTime:'18:00'}]}];
  facts='';
  const ambiguousIdAnswer = await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Has my ID been approved?'}]});
  assert.match(ambiguousIdAnswer.reply,/which rental/i,'an ambiguous verification question must ask which rental');
  assert.doesNotMatch(facts,/2026-11-07|2026-11-12/,'the answer model must not receive multiple rentals with potentially conflicting verification states');
  const duplicatedModelCard=await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]});
  assert(duplicatedModelCard.cards.length && duplicatedModelCard.cards.every(card=>!card.item?.addonBookingId),'duplicate-model bookings must not select an arbitrary rental');
  const referenceCard=await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Please check my rental DBC-87654321.'},{role:'assistant',content:'I found your rental.'},{role:'user',content:'Can you suggest a lens for this rental?'}]});
  assert(referenceCard.cards.some(card=>card.item?.addonBookingId==='booking-87654321'),'an exact booking reference identifies the intended duplicate-model rental');
  const conflictingReferenceCard=await handleChat({channel:'chat',token:'synthetic-renter',rentalBookingId:'booking-12345678',messages:[{role:'user',content:'Please suggest a lens for my rental DBC-87654321.'}]});
  assert(conflictingReferenceCard.cards.length && conflictingReferenceCard.cards.every(card=>!card.item?.addonBookingId),'an explicit reference to a different booking must not target the scoped rental');
  const scopedDuplicateCard=await handleChat({channel:'chat',token:'synthetic-renter',rentalBookingId:'booking-12345678',messages:[{role:'user',content:'Please suggest a lens for my Sony FX3 rental.'}]});
  assert(scopedDuplicateCard.cards.some(card=>card.item?.addonBookingId==='booking-12345678'),'a matching authenticated rental scope distinguishes identical bookings');
  const referencedEmailCard=await handleChat({channel:'email',messages:[{role:'user',content:'Please suggest a lens for my rental DBC-87654321.'}]},{customerName:'Renter',booking:accountBookingsForTest[0]});
  assert(referencedEmailCard.cards.length && referencedEmailCard.cards.every(card=>!card.item?.addonBookingId),'an email reference to another booking must not target the thread rental');
  accountBookingsForTest=[{_id:'camera-booking',status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:'2026-11-07',end:'2026-11-08'}]},{_id:'lens-booking',status:'confirmed',lineItems:[{title:'Canon RF 24-70mm lens',start:'2026-11-12',end:'2026-11-13'}]}];
  for (const channel of ['chat','email']) {
    facts='';
    await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:'Has my card been charged?'}]},channel==='email'?trustedReview:undefined);
    assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera/,`${channel} grounds a card-charge follow-up in the selected rental`);
    assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,`${channel} excludes the other rental from a card-charge follow-up`);
    assert.match(facts,/not.*proof of payment|do not infer payment settlement/i,`${channel} must not treat the recorded amount as proof of a charge`);
  }
  for (const request of [
    {channel:'chat',token:'synthetic-other'},
    {channel:'chat'},
    {channel:'email'},
  ]) {
    facts='';
    await handleChat({...request,messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:'Has my card been charged?'}]});
    assert.doesNotMatch(facts,/Signed-in renter.s rental record 1:|Sony FX3 camera body.*2026-11-07|Canon RF 24-70mm lens.*2026-11-12/,`${request.channel} without the owner's capability cannot load the owner's rentals`);
  }
  intent={intent:'support',subject:'',itemTypes:[],cameraModel:'',pricePref:'any',requests:[]};
  for (const channel of ['chat','email']) for (const question of ['When is my other pickup?','When is my other return?','What about the second pickup?','When is my latest booking?','What about my first rental?']) {
    facts='';
    await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:question}]},channel==='email'?trustedReview:undefined);
    assert.match(facts,/does not identify a saved rental uniquely/i,`${channel} asks which rental for ${question}`);
    assert.doesNotMatch(facts,/Signed-in renter's rental record 1:/,`${channel} must not reuse the first or guess another rental for ${question}`);
  }
  const documentAmbiguity = await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Is my booking confirmed?'},{role:'assistant',content:'Which rental do you mean?'},{role:'user',content:'Has my passport passed?'}]});
  assert.match(documentAmbiguity.reply,/which rental/i,'multiple rentals require clarification before checking a document');
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Is my booking confirmed?'},{role:'assistant',content:'Which rental do you mean?'},{role:'user',content:'Has my proof of address been approved?'}]});
  assert.match(facts,/multiple rentals|which rental|identify.*rental/i,'ambiguous verification questions must request the correct rental');
  assert.doesNotMatch(facts,/Signed-in renter's rental record 1:/,'ambiguous verification questions cannot leak or guess a booking');
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Is my Sony FX3 rental confirmed?'},{role:'assistant',content:'Your rental is awaiting verification.'},{role:'user',content:'Has my proof of address been approved?'}]});
  assert.match(facts,/Signed-in renter's rental record 1:.*Sony FX3 camera body/,'verification follow-up retains the explicitly selected rental');
  assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,'verification follow-up excludes the other rental');
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'When is my rental due back?'},{role:'assistant',content:'Which rental do you mean?'},{role:'user',content:'The camera.'}]});
  assert.match(facts,/Sony FX3 camera body/,'actual handler grounds the clarified camera rental');
  assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,'actual handler excludes the other rental after clarification');
  accountBookingsForTest=Array.from({length:7},(_,index)=>({_id:`history-booking-${index+1}`,status:'returned',lineItems:[{title:`History camera ${index+1}`,start:`2026-10-${String(index+1).padStart(2,'0')}`,end:`2026-10-${String(index+2).padStart(2,'0')}`}]}));
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'Show my rental history.'}]});
  assert.match(facts,/RENTAL HISTORY LIMIT: Only up to five rental records are included.*partial sample/i,'actual handler marks its truncated rental-history context as incomplete');
  assert.match(facts,/Do not call it a complete history, state a total rental count, or imply there are no other rentals/,'actual handler forbids claiming the five-record sample is exhaustive');
  assert.match(facts,/History camera 5/);assert.doesNotMatch(facts,/History camera 6|History camera 7/,'the handler test reproduces the five-record fact cap against seven account bookings');
  accountBookingsForTest=[{_id:'camera-booking',status:'confirmed',lineItems:[{title:'Sony FX3 camera body',start:'2026-11-07',end:'2026-11-08'}]},{_id:'lens-booking',status:'confirmed',lineItems:[{title:'Canon RF 24-70mm lens',start:'2026-11-12',end:'2026-11-13'}]}];
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:'Can we change the time?'}]});
  assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera body/,'chat retains the selected rental when asked to change its time');
  assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,'chat does not expose a different booking');
  facts='';
  await handleChat({channel:'email',messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:'Can we change the time?'}]},trustedReview);
  assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera/,'email retains its scoped rental for a time-change follow-up');
  const savedBookingsForDateIntegrity = accountBookingsForTest;
  const partialDatesBooking = {_id:'partial-dates-fixture',status:'confirmed',lineItems:[{title:'Sony FX3 camera',qty:1,end:'2026-11-08'},{title:'Canon lens',qty:1,start:'2026-11-09'},{title:'Nanlite light',qty:1,start:'2026-11-12',end:'2026-11-10'}]};
  for (const channel of ['chat', 'email']) {
    accountBookingsForTest = channel === 'chat' ? [partialDatesBooking] : null;
    facts = '';
    await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages:[{role:'user',content:'What are the dates of my rental?'}]}, channel === 'email' ? {customerName:'Renter',booking:partialDatesBooking} : undefined);
    assert.match(facts,/pickup date not recorded; return date 2026-11-08/,`${channel} preserves a known return date`);
    assert.match(facts,/pickup date 2026-11-09; return date not recorded/,`${channel} does not invent a one-day rental`);
    assert.match(facts,/rental dates inconsistent; do not guess/,`${channel} flags reversed dates`);
  }
  accountBookingsForTest = savedBookingsForDateIntegrity;
  for (const channel of ['chat', 'email']) {
    facts = '';
    await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages:[{role:'user',content:'What is the status of my Sony FX3 rental?'},{role:'assistant',content:'Your rental is confirmed. Let me know if you need anything else.'},{role:'user',content:'And the return time?'}]}, channel === 'email' ? trustedReview : undefined);
    assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera/,`${channel} retains the rental after a generic support closing`);
    assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,`${channel} excludes the unrelated rental`);
  }
  for (const channel of ['chat', 'email']) {
    facts = '';
    await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages:[{role:'user',content:'What is the price of my Sony FX3 rental?'},{role:'assistant',content:'Your rental costs £25.50.'},{role:'user',content:'And the return time?'}]}, channel === 'email' ? trustedReview : undefined);
    assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera/,`${channel} retains the rental after a price containing decimal pence`);
    assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,`${channel} excludes the unrelated rental`);
  }
  for (const channel of ['chat', 'email']) {
    facts = '';
    const moneyBackAnswer = await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages:[{role:'user',content:'What is the status of my Sony FX3 rental?'},{role:'assistant',content:'Your rental is confirmed.'},{role:'user',content:'When do I get my money back?'}]}, channel === 'email' ? trustedReview : undefined);
    assert.match(moneyBackAnswer.reply,/can't verify the signed cancellation terms saved for this rental/i,`${channel} checks the selected rental rather than asking which rental`);
    assert.doesNotMatch(moneyBackAnswer.reply,/which rental do you mean/i,`${channel} keeps the rental selected`);
  }
  for (const channel of ['chat', 'email']) {
    facts = '';
    await handleChat({channel, token: channel === 'chat' ? 'synthetic-renter' : undefined, messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'Your rental is due back on 8 November.'},{role:'user',content:'Can I extend for two days?'}]}, channel === 'email' ? trustedReview : undefined);
    assert.match(facts,/Signed-in renter.s rental record 1:.*Sony FX3 camera/,`${channel} keeps the selected rental for an extension duration follow-up`);
    assert.doesNotMatch(facts,/Canon RF 24-70mm lens/,`${channel} must not select another rental`);
  }
  facts='';
  await handleChat({channel:'email',messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'I recommend an FX6 for your next shoot.'},{role:'user',content:'Can we change the time?'}]},trustedReview);
  assert.doesNotMatch(facts,/Signed-in renter.s rental record 1:/,'a changed topic cannot silently reuse a previous rental in email');
  facts='';
  await handleChat({channel:'chat',token:'synthetic-renter',messages:[{role:'user',content:'When is my Sony FX3 rental due back?'},{role:'assistant',content:'I recommend an FX6 for your next shoot.'},{role:'user',content:'Can we change the time?'}]});
  assert.doesNotMatch(facts,/Signed-in renter.s rental record 1:/,'a changed topic cannot silently reuse a previous rental in chat');
  const handoverReadyBooking = {
    _id: "handover-followup-booking", status: "confirmed", paidConfirmedAt: Date.now(),
    idVerifyStatus: "verified", idVerifiedAt: Date.now(), verificationProvider: "didit", idVerificationSource: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ title: "Sony FX3 camera", start: Date.now() + 86400000, end: Date.now() + 2 * 86400000, pickupTime: "12:00" }],
    handoverDetails: { pickupAddress: "PRIVATE HANDOVER FOLLOWUP ADDRESS", phone: "+44 7000 555123" },
  };
  const staleHandoverThread = [
    { role: "user", content: "What is the status of my Sony FX3 rental?" },
    { role: "assistant", content: "For your rental, I recommend the FX30 as an alternative." },
  ];
  for (const channel of ["chat", "email"]) {
    accountBookingsForTest = channel === "chat" ? [handoverReadyBooking] : null;
    for (const followup of ["And the address?", "phone?"]) {
      facts = "";
      const answer = await handleChat({
        channel,
        token: channel === "chat" ? "synthetic-renter" : undefined,
        messages: [...staleHandoverThread, { role: "user", content: followup }],
      }, channel === "email" ? { customerName: "Renter", booking: handoverReadyBooking } : undefined);
      assert.doesNotMatch(facts, /Signed-in renter's rental record 1:|PRIVATE HANDOVER FOLLOWUP ADDRESS|\+44 7000 555123/,
        `${channel} must not attach an old authorized rental to a handover question after an alternative changed the subject: ${followup}`);
      assert.doesNotMatch(answer.reply, /PRIVATE HANDOVER FOLLOWUP ADDRESS|\+44 7000 555123/,
        `${channel} must not disclose stale address or phone details after a subject change: ${followup}`);
    }
    facts = "";
    await handleChat({
      channel,
      token: channel === "chat" ? "synthetic-renter" : undefined,
      messages: [
        { role: "user", content: "What is the status of my Sony FX3 rental?" },
        { role: "assistant", content: "Your rental is confirmed. Pickup is at 10am." },
        { role: "user", content: "And the address?" },
      ],
    }, channel === "email" ? { customerName: "Renter", booking: handoverReadyBooking } : undefined);
    assert.match(facts, /Approved handover details: pickup PRIVATE HANDOVER FOLLOWUP ADDRESS/,
      `${channel} still provides authorized handover facts for a relevant address follow-up`);
    assert.match(facts, /contact Leo \+44 7000 555123/,
      `${channel} still provides authorized contact facts for a relevant phone follow-up`);
  }
  const unknownDeliveryBooking = {
    ...handoverReadyBooking,
    _id: "handover-unknown-delivery-leg",
    fulfilment: "delivery",
    deliveryLegs: undefined,
    deliveryFee: 28,
    handoverDetails: { pickupAddress: "PRIVATE DELIVERY ADDRESS", returnAddress: "PRIVATE DELIVERY ADDRESS", phone: "+44 7000 555123" },
  };
  for (const channel of ['chat','email']) {
    const oneWay = {...unknownDeliveryBooking, deliveryLegs:'one_way',handoverDetails:{...unknownDeliveryBooking.handoverDetails,returnAddress:'Confirmed depot'}};
    accountBookingsForTest = channel === 'chat' ? [oneWay] : null;
    facts='';
    await handleChat({channel,token:channel==='chat'?'synthetic-renter':undefined,messages:[{role:'user',content:'What delivery did I choose for my Sony FX3 rental?'},{role:'assistant',content:'I found your rental.'},{role:'user',content:'Will you collect it afterwards?'}]},channel==='email'?{customerName:'Renter',booking:oneWay}:undefined);
    assert.match(facts,/recorded option is delivery to the renter; return is in person in Trafalgar Square\. Return collection is not included/i,`${channel} gives the recorded one-way direction on a delivery follow-up`);
    assert.doesNotMatch(facts,/PRIVATE DELIVERY ADDRESS/,`${channel} never exposes the private delivery address`);
  }
  for (const channel of ["chat", "email"]) {
    accountBookingsForTest = channel === "chat" ? [unknownDeliveryBooking] : null;
    facts = "";
    await handleChat({
      channel,
      token: channel === "chat" ? "synthetic-renter" : undefined,
      messages: [
        { role: "user", content: "What delivery did I choose for my Sony FX3 rental?" },
        { role: "assistant", content: "I found your rental." },
        { role: "user", content: "Where do I return it?" },
      ],
    }, channel === "email" ? { customerName: "Renter", booking: unknownDeliveryBooking } : undefined);
    assert.match(facts, /Fulfilment: delivery \(leg not recorded\)/,
      `${channel} preserves the unknown delivery leg from the selected booking`);
    assert.match(facts, /return leg\/address not recorded/,
      `${channel} does not infer collection for an unknown delivery leg`);
    assert.doesNotMatch(facts, /return collection address on file|delivery and collection|PRIVATE DELIVERY ADDRESS/,
      `${channel} does not narrate an unverified collection destination`);
  }
  accountBookingsForTest = null;
  const lateBlockedPickup = Date.now() + 2 * 86400000;
  const lateBlockedBooking = {
    ...trustedReview.booking,
    _id: "late-blocked-confirmed-booking",
    status: "confirmed",
    paidConfirmedAt: Date.now(),
    idVerifyStatus: "verified",
    idVerifiedAt: Date.now(),
    verificationExpiresAt: Date.now() + 90 * 86400000,
    verificationProvider: "didit",
    idVerificationSource: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    verificationLateApprovalBlocked: true,
    handoverDetails: { pickupAddress: "PRIVATE LATE-APPROVAL PICKUP ADDRESS", phone: "+44 7000 123456" },
    lineItems: [{ title: "Sony FX3 camera body", start: lateBlockedPickup, end: lateBlockedPickup + 86400000, pickupTime: "12:00" }],
  };
  const lateBlockedEmailReview = { ...trustedReview, booking: lateBlockedBooking };
  for (const channel of ["chat", "email"]) {
    accountBookingsForTest = channel === "chat" ? [lateBlockedBooking] : null;
    for (const question of ["And the address?", "And the phone?"]) {
      const answer = await handleChat({
        channel,
        token: channel === "chat" ? "synthetic-renter" : undefined,
        messages: [
          { role: "user", content: "What is the status of my Sony FX3 rental?" },
          { role: "assistant", content: "Your rental is confirmed." },
          { role: "user", content: question },
        ],
      }, channel === "email" ? lateBlockedEmailReview : undefined);
      assert.match(facts, /status not confirmed because Didit approved after this rental's verification cutoff/i,
        `${channel} must correct stale confirmed status after a late Didit approval`);
      assert.match(facts, /not cleared for handover/i,
        `${channel} must not treat a late approval as handover authorization`);
      assert.doesNotMatch(facts, /PRIVATE LATE-APPROVAL PICKUP ADDRESS|\+44 7000 123456/,
        `${channel} must exclude saved handover address and phone from model facts`);
      assert.doesNotMatch(answer.reply, /PRIVATE LATE-APPROVAL PICKUP ADDRESS|\+44 7000 123456/,
        `${channel} must not disclose saved handover address and phone in its answer`);
    }
  }
  accountBookingsForTest=null;
  intent=savedIntentBeforeBookingClarification;
  intent = { ...intent, subject: "Sony a7 III camera body", requests: [{ subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }] };
  const followupQuantity = await handleChat({ channel: "email", messages: [
    { role: "user", content: "I need two Sony FX3 camera bodies." },
    { role: "assistant", content: "Which dates and times do you need?" },
    { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
  ] });
  assert.equal(followupQuantity.enquiry.requests.length, 1, "a mistaken model must not survive a date-only follow-up");
  assert.equal(followupQuantity.enquiry.requests[0].quantity, 2, "a date-only follow-up keeps the customer's requested quantity");
  assert.match(followupQuantity.enquiry.requests[0].subject, /fx\s*3/i);
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const budgetQuestion = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"What is your budget?"},{role:"user",content:"Under £50 for the FX3."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(budgetQuestion.enquiry?.requests[0].quantity, 1, `${channel} must not treat a budget as the number of cameras`);
    const corrected = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many?"},{role:"user",content:"Actually, make it two."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(corrected.enquiry.requests[0].quantity, 2, `${channel} applies the unambiguous relative quantity correction`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const shortAnswer = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(shortAnswer.enquiry?.requests[0].quantity, 2, `${channel} carries the customer's answer to the quantity question`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const naturalQuestion = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras would you like?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(naturalQuestion.enquiry?.requests[0].quantity, 2, `${channel} carries the answer to a naturally phrased quantity question`);
    const bodyQuestion = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many camera bodies do you need?"},{role:"user",content:"Three, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(bodyQuestion.enquiry?.requests[0].quantity, 3, `${channel} carries the quantity answer when asked about camera bodies`);
    const friendlyQuestion = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"Sure, how many cameras would you like?"},{role:"user",content:"Three, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    const contextualQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras do you need for the shoot?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(contextualQuantity.enquiry.requests[0].quantity, 2, `${channel}: a contextual quantity question retains the renter's answer`);
    assert.equal(friendlyQuestion.enquiry?.requests[0].quantity, 3, `${channel} understands a quantity question with a conversational lead-in`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const multiQuestion = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras would you like, and for how many days?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(!multiQuestion.enquiry && /clarif|how many|confirm/i.test(multiQuestion.reply), `${channel} clarifies a short answer to multiple questions instead of guessing a camera count`);
    const durationMessages = [{role:"user",content:"Please quote a Sony FX3 from 3 November 2026 to 5 November 2026."},{role:"assistant",content:"How many cameras would you like, and for how many days?"},{role:"user",content:"Two."},{role:"user",content:"Two cameras."}];
    const partialDuration = await handleChat({ channel, messages: durationMessages });
    assert(!partialDuration.enquiry, `${channel} must not quote the old duration when the bare answer might have changed it`);
    assert.equal(partialDuration.reply, "What pickup and return dates should I check?", `${channel} asks about the unresolved duration without repeating the camera-count question`);
    const changedDuration = await handleChat({ channel, messages: [
      ...durationMessages,
      { role: "assistant", content: partialDuration.reply },
      { role: "user", content: "04/11/2026 to 06/11/2026, pickup 10am and return 6pm." },
    ] });
    assert.equal(changedDuration.enquiry?.start, "2026-11-04");
    assert.equal(changedDuration.enquiry?.end, "2026-11-06");
    assert.equal(changedDuration.enquiry?.requests[0].quantity, 2, `${channel} preserves the confirmed count when the customer gives new dates`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }, { subject: "35mm lens", itemType: "lens", quantity: 1 }] };
    const mixedQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(!mixedQuantity.enquiry && /clarif|how many|confirm/i.test(mixedQuantity.reply), `${channel} clarifies whether a bare count applies to cameras, lenses, or both`);
    const clarifyKit = [
      { role: "user", content: "Please quote a Sony FX3 and a 35mm lens." },
      { role: "assistant", content: "How many cameras and lenses do you need?" },
      { role: "user", content: "Two, please." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ];
    assert.equal(mixedQuantity.reply, "How many cameras would you like?", `${channel} asks one precise quantity question and does not ask for existing dates`);
    if (channel === "email") {
      const { POST } = load("src/app/api/internal/gaffer-rental-planner/route.ts");
      process.env.GAFFER_RENTAL_PLANNER_SECRET = "fixture-only-rental-planner-secret";
      try {
        const response = await POST(new Request("https://dbcinemarentals.com/api/internal/gaffer-rental-planner", {
          method: "POST",
          headers: { authorization: `Bearer ${process.env.GAFFER_RENTAL_PLANNER_SECRET}`, "content-type": "application/json" },
          body: JSON.stringify({
            bookingId: "fixture-rental", status: "confirmed", generation: 4,
            lines: [{ listingId: cameraListing._id, title: cameraListing.title, qty: 1, start: Date.UTC(2026,10,3), end: Date.UTC(2026,10,3), pickupTime: "10:00", returnTime: "18:00" }],
            messages: clarifyKit.map(message => ({ sender: message.role === "user" ? "renter" : "bot", text: message.content })),
          }),
        }));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { enquiry: null, cards: [], generation: 4, quoteClarification: "camera" }, "the actual rental planner API returns the scoped question key without narrative text");
      } finally { delete process.env.GAFFER_RENTAL_PLANNER_SECRET; }
    }
    clarifyKit.push({ role: "assistant", content: mixedQuantity.reply }, { role: "user", content: "Two, please." });
    const clarifyLens = await handleChat({ channel, messages: clarifyKit });
    assert.equal(clarifyLens.reply, "How many lenses would you like?", `${channel} keeps the camera answer and asks only for the remaining count`);
    clarifyKit.push({ role: "assistant", content: clarifyLens.reply }, { role: "user", content: "One, please." });
    const clarifiedKit = await handleChat({ channel, messages: clarifyKit });
    assert.equal(clarifiedKit.enquiry?.start, "2026-11-03", `${channel} keeps the confirmed rental date`);
    assert.deepEqual(clarifiedKit.enquiry?.requests.map(request => request.quantity), [2, 1], `${channel} quotes the individually confirmed quantities`);
    const mixedBodyQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many camera bodies and lenses do you need?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(!mixedBodyQuantity.enquiry && /clarif|how many|confirm/i.test(mixedBodyQuantity.reply), `${channel} clarifies an ambiguous camera-body and lens count`);
    const commaMixedQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras, lenses?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(!commaMixedQuantity.enquiry && /clarif|how many|confirm/i.test(commaMixedQuantity.reply), `${channel} must clarify a bare answer to a comma-separated multi-item question`);
    const partialMixedQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two, please."},{role:"assistant",content:"Please clarify the quantities."},{role:"user",content:"Make it two cameras."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(!partialMixedQuantity.enquiry && /clarif|how many|confirm/i.test(partialMixedQuantity.reply), `${channel} must not guess the lens count after only the camera count is clarified`);
    const combinedMixedQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two, please."},{role:"assistant",content:"Please clarify the quantities."},{role:"user",content:"Two cameras and one lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(combinedMixedQuantity.enquiry?.requests.find(request => /fx3/i.test(request.subject))?.quantity, 2, `${channel} preserves the clarified camera count`);
    assert.equal(combinedMixedQuantity.enquiry?.requests.find(request => /lens/i.test(request.subject))?.quantity, 1, `${channel} preserves the clarified lens count`);
    const combinedHistory = [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two, please."},{role:"user",content:"Two cameras and one lens."}];
    assert.equal(hasSpecificModelQuoteMismatch("Sony FX3 and 35mm lens", combinedMixedQuantity.enquiry, false, combinedHistory), false, `${channel} email guard accepts the matching counts`);
    const wrongCombined = structuredClone(combinedMixedQuantity.enquiry);
    wrongCombined.requests.find(request => /fx3/i.test(request.subject)).quantity = 1;
    assert.equal(hasSpecificModelQuoteMismatch("Sony FX3 and 35mm lens", wrongCombined, false, combinedHistory), true, `${channel} email guard rejects an incorrect clarified count`);
    const separateMixedQuantity = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 35mm lens."},{role:"assistant",content:"How many cameras and lenses do you need?"},{role:"user",content:"Two, please."},{role:"user",content:"Make it two cameras."},{role:"user",content:"Make it one lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(separateMixedQuantity.enquiry?.requests.find(request => /fx3/i.test(request.subject))?.quantity, 2, `${channel} preserves the earlier camera clarification`);
    assert.equal(separateMixedQuantity.enquiry?.requests.find(request => /lens/i.test(request.subject))?.quantity, 1, `${channel} preserves the later lens clarification`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const resolvedMulti = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras would you like, and for how many days?"},{role:"user",content:"Two, please."},{role:"assistant",content:"How many cameras would you like?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(resolvedMulti.enquiry?.requests[0].quantity,2,`${channel} proceeds once the camera quantity is explicitly clarified`);
    const naturalMessages=[{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras would you like?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}];
    assert.equal(hasSpecificModelQuoteMismatch(load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("Gear",naturalMessages,naturalMessages.at(-1).content),naturalQuestion.enquiry,false,naturalMessages),false,`${channel} email guard accepts the natural answer`);
    const shortMessages=[{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many cameras?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}];
    assert.equal(hasSpecificModelQuoteMismatch(load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("Gear",shortMessages,shortMessages.at(-1).content),shortAnswer.enquiry,false,shortMessages),false,`${channel} email safety accepts the explicit quantity answer`);
    intent = { ...intent, subject: "Sony FX3", requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }] };
    const daysAnswer = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3."},{role:"assistant",content:"How many days?"},{role:"user",content:"Two, please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert.equal(daysAnswer.enquiry?.requests[0].quantity, 1, `${channel} does not mistake a rental duration for equipment quantity`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const namedQuantity = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"assistant",content:"How many?"},{role:"user",content:"Make it two lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert.equal(namedQuantity.enquiry?.requests.find(request=>/lens/i.test(request.subject))?.quantity, 2, `${channel} directly applies the unambiguous lens quantity`);
    assert.equal(namedQuantity.enquiry?.requests.find(request=>/fx3/i.test(request.subject))?.quantity, 1, `${channel} leaves the camera quantity unchanged`);
    const namedMessages=[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"assistant",content:"How many?"},{role:"user",content:"Make it two lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}];
    const namedContext=load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("Gear",namedMessages,namedMessages.at(-1).content);
    assert.equal(hasSpecificModelQuoteMismatch(namedContext,namedQuantity.enquiry,false,namedMessages),false,`${channel} email guard accepts the exact revised quote`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const cameraQuantity = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"user",content:"Make it two cameras."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert.equal(cameraQuantity.enquiry?.requests.find(request=>/fx3/i.test(request.subject))?.quantity, 2, `${channel} applies the unambiguous camera quantity`);
    assert.equal(cameraQuantity.enquiry?.requests.find(request=>/lens/i.test(request.subject))?.quantity, 1, `${channel} keeps the lens quantity`);
    const cameraMessages=[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"user",content:"Make it two cameras."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}];
    assert.equal(hasSpecificModelQuoteMismatch(load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("Gear",cameraMessages,cameraMessages.at(-1).content),cameraQuantity.enquiry,false,cameraMessages),false,`${channel} email guard accepts the camera correction: ${JSON.stringify(cameraQuantity.enquiry?.requests)}`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"Sony a7 III",itemType:"camera-body",quantity:1}] };
    const ambiguousCameras = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and Sony a7 III."},{role:"user",content:"Make it two cameras."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(!ambiguousCameras.enquiry && /which|clarif/i.test(ambiguousCameras.reply),`${channel} asks which camera when the kit has two camera models`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const namedResolved = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"user",content:"Make it two lenses."},{role:"assistant",content:"Which item should the new quantity apply to? Tell me the item and quantity, and I’ll check the quote."},{role:"user",content:"The lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert.equal(namedResolved.enquiry?.requests.find(request=>/lens/i.test(request.subject))?.quantity,2,`${channel} can resolve a lens quantity clarification`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1}] };
    const wrongType = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3."},{role:"user",content:"Make it two lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(!wrongType.enquiry, `${channel} must clarify a new lens request rather than change the camera quantity`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1},{subject:"35mm lens",itemType:"lens",quantity:1}] };
    const multipleLenses = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, a 24-70mm lens and a 35mm lens."},{role:"user",content:"Make it two lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(!multipleLenses.enquiry && /which|clarif/i.test(multipleLenses.reply), `${channel} asks which lens when multiple lens lines exist`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const ambiguous = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"assistant",content:"How many?"},{role:"user",content:"Make it two."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(!ambiguous.enquiry && /which|clarif/i.test(ambiguous.reply), `${channel} must clarify which item gets the relative quantity`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const messages=[{role:"user",content:"Please quote a Sony FX3 and a lens."},{role:"assistant",content:"How many?"},{role:"user",content:"Make it two."},{role:"assistant",content:"Which item should the new quantity apply to? Tell me the item and quantity, and I’ll check the quote."},{role:"user",content:"The lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}];
    const resolved=await handleChat({channel,messages});
    assert.equal(resolved.enquiry?.requests.find(request=>/lens/i.test(request.subject))?.quantity,2,`${channel} applies the clarified lens quantity`);
    assert.equal(resolved.enquiry?.requests.find(request=>/fx3/i.test(request.subject))?.quantity,1,`${channel} leaves the camera quantity unchanged`);
    const resolvedContext=load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("Gear",messages,messages.at(-1).content);
    assert.equal(hasSpecificModelQuoteMismatch(resolvedContext,resolved.enquiry,false,messages),false,'email safety accepts the correctly clarified quote');
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"lens",itemType:"lens",quantity:1}] };
    const unclear=await handleChat({channel,messages:messages.map(message=>message.content==='The lens.'?{...message,content:'Both.'}:message)});
    assert(!unclear.enquiry && /which|clarif/i.test(unclear.reply),`${channel} still asks when the answer remains ambiguous`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject: "Sony FX3", itemTypes:["camera","lens"], requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }, {subject:"24-70mm lens",itemType:"lens",quantity:1}] };
    const corrected = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 24-70mm lens."},{role:"user",content:"Remove the lens please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(corrected.enquiry && !corrected.enquiry.requests.some(request => /lens|\b24\s*[-–—]\s*70\s*mm\b/i.test(request.subject) || request.lines.some(line => /lens|\b24\s*[-–—]\s*70\s*mm\b/i.test(line.title))), `${channel} must not quote a removed lens`);
    intent = { ...intent, subject: "Sony FX3", itemTypes:["camera","lens"], requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }, {subject:"24-70mm lens",itemType:"lens",quantity:1}] };
    const readded = await handleChat({ channel, messages: [{role:"user",content:"Please quote a Sony FX3 and a 24-70mm lens."},{role:"user",content:"Remove the lens please."},{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}] });
    assert(readded.enquiry?.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} permits a later explicit lens re-addition`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1}] };
    const withLens = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3."},{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(withLens.enquiry?.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} must retain the explicit added lens when the model drops it`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1}] };
    const removedAgain = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3."},{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"Please also remove the lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(removedAgain.enquiry && !removedAgain.enquiry.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} does not reinstate a lens after the renter also removes it`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1}] };
    const cameraOnly = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3."},{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"Actually, only the FX3 please."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(cameraOnly.enquiry && !cameraOnly.enquiry.requests.some(request => /lens|\b24\s*[-–—]\s*70\s*mm\b/i.test(request.subject)), `${channel} must respect a later exact-camera-only correction`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1}] };
    const corrected = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a 24-70mm lens."},{role:"user",content:"Please remove the 24-70mm lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(corrected.enquiry && !corrected.enquiry.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} must respect specific lens removal`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1}] };
    const restored = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a 24-70mm lens."},{role:"user",content:"Please remove the 24-70mm lens."},{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(restored.enquiry?.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} must respect re-adding a specifically removed lens`);
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1},{subject:"16-35mm lens",itemType:"lens",quantity:1}] };
    const allRemoved = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, a 24-70mm lens and a 16-35mm lens."},{role:"user",content:"Please remove all lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(allRemoved.enquiry && !allRemoved.enquiry.requests.some(request => request.itemType === "lens"), `${channel} respects the request to remove all lenses: ${JSON.stringify(allRemoved)}`);
    const alsoRemoved = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3 and a 24-70mm lens."},{role:"user",content:"Please also remove the lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(alsoRemoved.enquiry && !alsoRemoved.enquiry.requests.some(request => request.itemType === "lens"), `${channel} respects an explicit request to also remove the lens`);
    const corrected = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, a 24-70mm lens and a 16-35mm lens."},{role:"user",content:"Please remove the 24-70mm and 16-35mm lenses."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(corrected.enquiry && !corrected.enquiry.requests.some(request => /24\s*[-–—]\s*70\s*mm|16\s*[-–—]\s*35\s*mm/i.test(request.subject)), `${channel} removes both specified lenses from the quote: ${JSON.stringify(corrected)}`);
    intent = { ...intent, subject:"Sony FX3", itemTypes:["camera","lens"], requests:[{subject:"Sony FX3",itemType:"camera-body",quantity:1},{subject:"24-70mm lens",itemType:"lens",quantity:1},{subject:"16-35mm lens",itemType:"lens",quantity:1}] };
    const restored = await handleChat({channel,messages:[{role:"user",content:"Please quote a Sony FX3, a 24-70mm lens and a 16-35mm lens."},{role:"user",content:"Please remove the 24-70mm and 16-35mm lenses."},{role:"user",content:"Please add the 16-35mm lens."},{role:"user",content:"3 November 2026, pickup 10am and return 6pm."}]});
    assert(restored.enquiry?.requests.some(request => /16\s*[-–—]\s*35\s*mm/i.test(request.subject)) && !restored.enquiry.requests.some(request => /24\s*[-–—]\s*70\s*mm/i.test(request.subject)), `${channel} restores only the lens explicitly added back`);
  }
  const {explicitAddedLensInConversation}=load("shared/gafferEmailQuote.ts");
  const {lensRemovedInConversation}=load("shared/gafferEmailQuote.ts");
  assert.equal(lensRemovedInConversation([{role:"user",content:"Please also remove the lens."}]),true,'also removing the lens must suppress a stale model-generated lens request');
  assert.equal(explicitAddedLensInConversation([{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"Remove the 24-70mm lens."}]),undefined,'a later specific removal cancels an earlier addition');
  assert.equal(explicitAddedLensInConversation([{role:"user",content:"Please add a 24-70mm lens."},{role:"user",content:"Camera only please."}]),undefined,'a later camera-only correction cancels an earlier lens addition');
  intent = { ...intent, subject: "Sony FX3", itemTypes: ["camera"], requests: [{ subject: "Sony FX3", itemType: "camera", quantity: 1 }] };
  for (const channel of ["email", "chat"]) {
    for (const suffix of [[], [{ role: "user", content: "3 November 2026, please." }]]) {
      intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
      const messages = [{ role: "user", content: "Please quote one Sony FX3 camera body for 3 November 2026." }, { role: "user", content: "Please replace the Sony FX3 with the Sony a7 III." }, ...suffix];
      const response = await handleChat({ channel, messages });
      assert.equal(response.enquiry.requests.length, 1);
      assert.match(response.enquiry.requests[0].subject, /a7/i, `${channel} must use the replacement, not the replaced model`);
      const context = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", messages, messages.at(-1).content);
      assert.equal(hasSpecificModelQuoteMismatch(context, response.enquiry), false, "the explicit replacement is not treated as an unauthorized substitute");
      assert(response.enquiry.requests[0].lines.every(line => !line.alternative && line.slug && line.perDay > 0));
    }
    recommendationCalls.length = 0;
    const response = await handleChat({ channel, messages: [
      { role: "user", content: "I need an FX3 for a low-light interview." },
      { role: "assistant", content: "Would you like a lens?" },
      { role: "user", content: "No extras, please." },
      { role: "assistant", content: "What dates and times?" },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    assert.equal(response.enquiry?.recommendedAddOn, undefined, `${channel} respects the refusal after the date follow-up`);
    assert.equal(recommendationCalls.length, 0, `${channel} does not check extras after the renter declined them`);
  }
  for (const channel of ["email", "chat"]) {
    recommendationCalls.length = 0;
    const response = await handleChat({ channel, messages: [
      { role: "user", content: "I need an FX3 for a low-light interview. Please don't recommend any accessories." },
      { role: "assistant", content: "What dates and times?" },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    assert.equal(response.enquiry?.recommendedAddOn, undefined, `${channel} honours an instruction not to recommend accessories`);
    assert.equal(recommendationCalls.length, 0, `${channel} does not query extras after that instruction`);
  }
  legacyCatalogMode = false;
  listings.push(twoRodeSetOffer);
  result = await run(4, {
    subject: "wireless microphone kits", itemTypes: ["wireless-mic"], start: "2026-11-20", end: "2026-11-20",
    pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4, quantityIsListingUnits: true }],
  }, "Please quote 4 complete wireless microphone kits for 20 November 2026, pickup at 10am and return at 6pm.");
  const twoSetLine = result.enquiry.requests[0].lines.find(line => line.listingId === twoRodeSetOffer._id);
  assert(twoSetLine, "a verified two-kit Rode pack typed as a recorder still answers a wireless-mic request");
  assert.equal(twoSetLine.quantity, 1, "the customer rents one two-kit offer");
  assert.equal(twoSetLine.providedUnits, 2, "only its owner-reviewed complete-set count fulfills microphone demand");
  assert.equal(result.enquiry.requests[0].fulfilled, 4);
  assert(result.email.includes("supplies 2 × wireless microphone kits"), "the email makes a multi-kit pack's fulfilled count explicit");
  listings.splice(listings.indexOf(twoRodeSetOffer), 1);
  a.title = "RØDE Mic Pro Kit"; duplicate.inventoryFacts.owned = false;
  result = await run(1, { requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity: 1, allowAlternatives: false }] });
  assert.equal(result.enquiry.requests[0].lines[0].listingId, a._id, "RØDE and Rode must resolve to the same exact model");
  a.title = "Rode Mic Pro Kit"; duplicate.inventoryFacts.owned = true;
  result = await run(1, { start: "2026-11-20", end: "2026-11-20", pickupTime: undefined, returnTime: undefined }, actualEmail);
  assert.equal(result.enquiry.end, "2026-11-23", "explicit email dates survive a model that drops the end date");
  assert.equal(result.enquiry.days, 3);
  assert.equal(result.enquiry.timed, true, "explicit times survive model omission");
  result = await run(5);
  assert.equal(result.enquiry.complete, false);
  assert.equal(result.enquiry.requests[0].fulfilled, 4);
  assert.equal(result.enquiry.total, 212);
  assert(result.email.includes("4 of the 5 requested Rode Mic Pro"));
  assert(result.email.includes("Total for this option: £212.00"));
  result = await run(1, { start: "2030-11-20", end: "2030-11-21", pickupTime: "17:00", returnTime: "09:00" });
  assert.equal(result.enquiry.days, 1, "overnight rentals under 24h use one daily charge");
  assert.equal(result.enquiry.total, 24);
  result = await run(2, { pickupTime: undefined, returnTime: undefined }, "Please quote 2 mic kits from 20 November 2030 to 23 November 2030.");
  assert.equal(result.enquiry.timed, false);
  assert.equal(result.enquiry.requests[0].fulfilled, 2);
  assert.equal(result.enquiry.stockVerified, true, "a date-only request checks for one common available pickup/return window");
  assert.equal(result.enquiry.complete, true);
  assert(result.enquiry.availabilityWindow?.suggested);
  assert(stockReads > 0, "a real date must trigger live availability checks even when times are omitted");
  assert(result.email.includes("The date-only check covers 2 ×"));
  assert(result.email.includes("A possible window is pickup at"));
  assert(result.email.includes("Would that suit?"), "a suggested pickup window must be offered for the renter to accept, not described as a confirmed booking");
  assert(result.reply.includes(`A possible window is pickup at ${result.enquiry.availabilityWindow.pickupTime} and return at ${result.enquiry.availabilityWindow.returnTime}`), "the chat and phone quote intro states the date-only window without promising availability");
  result = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: undefined, returnTime: undefined,
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, "Please quote one Sony FX3 camera body only for 20 November 2030.");
  assert.equal(result.enquiry.requests[0].fulfilled, 1, "a date-only FX3 request checks the full body quantity");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "date-only quotes keep a body-only request on the exact FX3 body");
  assert.equal(result.enquiry.complete, true);
  assert(result.email.includes("[Sony FX3 camera body](https://dbcinemarentals.com/gear/"));
  additionalAnswerForTest = "We're based in Trafalgar Square, and collection is available from our London studio.";
  const locationQuestion = "Please quote one Sony FX3 camera body for 20 November 2030. Where are you based? Also, can you recommend a compatible lens?";
  result = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, locationQuestion, "email");
  assert(result.email.includes("In-person collection is in Trafalgar Square"), "the verified location answer must reach the final formatted quote");
  assert.equal((result.email.match(/In-person collection is in Trafalgar Square/g) || []).length, 1, "the extra answer should not be duplicated from the generated prose");
  assert(!result.email.endsWith("DB Cinema Rentals Team"), "the common mail sender adds the team sign-off after formatting");
  const locationQuoteResult = result;
  for (const channel of ["email", "chat"]) {
    additionalAnswerForTest="Both cameras are available, and collection is in Trafalgar Square.";
    const locationStockClaim=await run(1,{start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]},"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. Where are you based?",channel);
    const locationStockText=channel==="email"?locationStockClaim.email:locationStockClaim.reply;
    assert.doesNotMatch(locationStockText,/both cameras are available/i,`${channel} must not leak a stock claim through a location answer`);
    assert.match(locationStockText,/Trafalgar Square/i,`${channel} retains the public pickup area`);
    additionalAnswerForTest = "Both cameras are available, and delivery is offered.";
    const mixedStockAnswer = await run(1, {start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]}, "Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. Do you offer delivery?",channel);
    assert.doesNotMatch(channel === "email" ? mixedStockAnswer.email : mixedStockAnswer.reply,/both cameras are available/i,`${channel} must not leak a stock claim through a delivery answer`);
    assert.match(channel === "email" ? mixedStockAnswer.email : mixedStockAnswer.reply,/Delivery is quoted at checkout/i,`${channel} preserves independently grounded delivery guidance`);
    const locationAndDelivery = await run(1, {start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]}, "Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. Where are you based and do you offer delivery?",channel);
    const locationAndDeliveryText = channel === "email" ? locationAndDelivery.email : locationAndDelivery.reply;
    assert.match(locationAndDeliveryText,/Trafalgar Square/i,`${channel} retains the independently verified general pickup area`);
    assert.match(locationAndDeliveryText,/Delivery is quoted at checkout/i,`${channel} also retains delivery guidance`);
    assert.doesNotMatch(locationAndDeliveryText,/both cameras are available|Waterstones|7933/i,`${channel} neither trusts the model stock claim nor exposes gated handover details`);
    additionalAnswerForTest="Yes, both cameras are available and we will set them up for £18.";
    const setupAndCost=await run(1,{start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]},"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. Can you set up the equipment, and how much is delivery?",channel);
    const setupAndCostText=channel==="email"?setupAndCost.email:setupAndCost.reply;
    assert.match(setupAndCostText,/do not set up equipment/i,`${channel} correctly says setup is not offered`);
    assert.match(setupAndCostText,/Delivery is quoted at checkout/i,`${channel} also answers the separate delivery-cost question`);
    assert.doesNotMatch(setupAndCostText,/both cameras are available|set them up for £18/i,`${channel} does not trust the model's unsupported stock and setup claims`);
    additionalAnswerForTest="We can set up the camera for you on arrival.";
    const selfSetup=await run(1,{start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]},"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. How do I set up the camera myself?",channel);
    const selfSetupText=channel==='email'?selfSetup.email:selfSetup.reply;
    assert.match(selfSetupText,/set up the equipment yourself.*manufacturer.s guide.*specific step/i,`${channel} retains a safe self-setup next step alongside the quote`);
    assert.doesNotMatch(selfSetupText,/we can set up the camera for you/i,`${channel} cannot promise an on-site service`);
    stockFailure=true;
    const mixedUnknown = await run(1, {start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]}, "Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. Do you offer delivery?",channel);
    stockFailure=false;
    assert.doesNotMatch(channel === "email" ? mixedUnknown.email : mixedUnknown.reply,/both cameras are available/i,`${channel} cannot claim stock during a failed check`);
    assert.notEqual(mixedUnknown.enquiry.stockVerified,true,`${channel} preserves unknown stock`);
    additionalAnswerForTest = "Delivery costs £18.50.";
    const deliveryQuestion = "Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm. What is the delivery cost?";
    const deliveryResult = await run(1, {start:"2030-11-20",end:"2030-11-20",pickupTime:"10:00",returnTime:"18:00",requests:[{subject:"Sony FX3 camera body",itemType:"camera",quantity:1}]},deliveryQuestion,channel);
    assert(!deliveryResult.reply.includes("£18.50") && !deliveryResult.email.includes("£18.50"),`${channel} must not present an unverified delivery price`);
    assert.match(deliveryResult.reply,/Delivery is quoted at checkout using your postcode/i,`${channel} explains how to obtain the delivery quote`);
    const followup = await handleChat({channel,messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"assistant",content:"I can check that kit."},{role:"user",content:"What is the delivery cost?"}]});
    assert(!followup.reply.includes("£18.50"),`${channel} cannot invent a delivery fee in a follow-up`);
    assert.match(followup.reply,/Delivery is quoted at checkout using your postcode/i);
    additionalAnswerForTest = "";
    const missingAnswer = await handleChat({channel,messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"assistant",content:"I can check that kit."},{role:"user",content:"What is the delivery cost?"}]});
    assert.match(missingAnswer.reply,/Delivery is quoted at checkout using your postcode/i,`${channel} answers a delivery-cost follow-up even if the model omitted the supplemental answer`);
    const courierAnswer = await handleChat({channel,messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"assistant",content:"I can check that kit."},{role:"user",content:"How much is the courier?"}]});
    assert.match(courierAnswer.reply,/Delivery is quoted at checkout using your postcode/i,`${channel} recognizes a courier-price follow-up without inventing a fee`);
  }
  const {sanitizeQuoteSupplementalAnswer}=load("shared/gafferEmailQuote.ts");
  for (const claim of ["We deliver and set up the equipment at your location.", "We will install the lights for you.", "The gear is assembled on arrival.", "Yes, we can set it up for you."]) {
    const answer = sanitizeQuoteSupplementalAnswer(claim, "Can you deliver and set up the equipment?");
    assert.equal(answer, "We do not set up equipment at your location; delivery and collection cover transport only.", "quote narration must not promise an unprovided setup service");
    assert.equal(sanitizeQuoteSupplementalAnswer(answer, "Can you deliver and set up the equipment?"), answer, "repeated chat and email formatting must preserve the corrected answer");
  }
  assert.equal(sanitizeQuoteSupplementalAnswer("Yes, we can set it up for you.", "Can you set it up on delivery?"), "We do not set up equipment at your location; delivery and collection cover transport only.", "pronoun-based delivery setup questions receive the same policy");
  for (const claimedPrice of ["Delivery costs 18.","Delivery costs eighteen pounds.","Delivery costs 18 quid."]) assert.doesNotMatch(sanitizeQuoteSupplementalAnswer(claimedPrice,"What is the delivery cost?"),/18|eighteen/i,'unsupported numerical delivery costs must be removed');
  for (const claimedPrice of ["Courier costs 18.","The courier is free.","Free courier is included."]) assert.match(sanitizeQuoteSupplementalAnswer(claimedPrice,"How much is the courier?"),/quoted at checkout/i,'unsupported courier prices and free claims use verified checkout guidance');
  for (const claim of ["Free delivery is available.","Delivery is included at no cost.","There is no delivery charge."]) assert.match(sanitizeQuoteSupplementalAnswer(claim,"What is the delivery cost?"),/quoted at checkout/i,'unsupported free-delivery claims are replaced by quote guidance');
  for (const channel of ["email", "chat"]) {
    additionalAnswerForTest = "Delivery is free.";
    const followup=await handleChat({channel,messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"What is the delivery cost?"}]});
    assert.doesNotMatch(followup.reply,/delivery is free/i,`${channel} must not claim free delivery without an authoritative quote`);
    assert.match(followup.reply,/Delivery is quoted at checkout using your postcode/i);
  }
  additionalAnswerForTest = "We're based in Trafalgar Square, and collection is available from our London studio.";
  const locationRecommendationCall = recommendationCalls.at(-1);
  lens.pricing.day7 = 10;
  result = await run(1, {
    subject: lens.title, itemTypes: ["lens"], start: "2030-11-20", end: "2030-11-27", pickupTime: "10:00", returnTime: "10:00",
    requests: [{ subject: lens.title, itemType: "lens", quantity: 1 }],
  }, "Please quote the Sony FE 24-70mm GM Lens from 20 November 2030 at 10am to 27 November 2030 at 10am.");
  assert.equal(result.enquiry.days, 7, "Gaffer bills an exact seven-day timed rental");
  assert.equal(result.enquiry.requests[0].lines[0].perDay, 12.71, "Gaffer derives its average per-day quote from the final whole-pound total");
  assert.equal(result.enquiry.total, 89, "Gaffer applies the same 30% total rental discount and final pound ceiling as checkout");
  additionalAnswerForTest = "";
  const noisySupplement = [
    "Equipment options and stock checked by Gaffer",
    "Your rental enquiry",
    "Indicative proposal: 1 × Sony FX3 Body Kit for 20 November 2030",
    "Multi-day rates per unit: £47 for one day, £44 for three days, £32 for seven days",
    "The full quantity is not yet confirmed.",
    "What pickup and return times would work?",
    "Review your basket and continue to checkout.",
  ].join("\n");
  additionalAnswerForTest = noisySupplement;
  const plainFx3Question = "Please quote one Sony FX3 camera body only for 20 November 2030, pickup at 10am and return at 6pm.";
  result = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, plainFx3Question, "email");
  assert(!result.reply.includes("Indicative proposal"), "quote narration drops generated duplicate proposal sections when no separate question was asked");
  assert(!result.email.includes("Equipment options and stock checked"));
  assert(!result.email.includes("Multi-day rates per unit"));
  assert(!result.email.includes("full quantity is not yet confirmed"));
  assert(!result.email.includes("continue to checkout."), "quote boilerplate only comes from the grounded formatter");
  const noisyChatReply = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, plainFx3Question, "chat");
  assert(!noisyChatReply.reply.includes("Indicative proposal"), "chat and email share the same supplemental quote filter");
  assert(!noisyChatReply.reply.includes("Multi-day rates per unit"));
  const boundaryFilteredEmail = formatGafferEmailReply(result.reply, result.cards, result.enquiry, undefined, `${noisySupplement}\nWe're based in Trafalgar Square.`, undefined, "Where are you based?");
  assert(boundaryFilteredEmail.includes("In-person collection is in Trafalgar Square."), "the final email boundary preserves the verified location answer");
  assert(!boundaryFilteredEmail.includes("Indicative proposal"), "the final email boundary filters quote-shaped model text even when a separate answer is allowed");
  assert(!boundaryFilteredEmail.includes("Multi-day rates per unit"));
  additionalAnswerForTest = "";
  assert.equal(locationQuoteResult.enquiry.recommendedAddOn?.listingId, lens._id, "a native-mount lens is suggested only after the requested body is stock-checked");
  assert.equal(locationQuoteResult.enquiry.recommendedAddOn?.total, 18, "the suggested lens uses the same 24-hour rental period price");
  assert.equal(locationQuoteResult.enquiry.recommendedAddOn?.includedInTotal, false);
  assert.equal(locationQuoteResult.enquiry.total, 60, "the optional lens is not folded into the requested gear total");
  assert(locationQuoteResult.email.includes("If useful"));
  assert(locationQuoteResult.email.includes("fits the camera's mount"), "a suggested lens explains its verified fit in one brief sentence");
  assert(locationQuoteResult.email.includes("isn't included above"));
  assert(locationQuoteResult.cards.some(card => card.item?.listingId === lens._id), "chat receives a clickable listing card for the optional lens");
  const lensCheck = locationRecommendationCall;
  assert.deepEqual(lensCheck.groups[0].types, ["lens"], "an explicit lens request must not add unrelated accessory types");
  assert.equal(lensCheck.groups[0].pickupTime, locationQuoteResult.enquiry.availabilityWindow.pickupTime);
  assert.equal(lensCheck.groups[0].returnTime, locationQuoteResult.enquiry.availabilityWindow.returnTime);
  assert(lensCheck.basket.some(item => String(item.listingId) === String(cameraListing._id)), "recommendation stock is checked together with the exact camera basket");
  assert(lensCheck.basket.every(item => item.pickupTime === lensCheck.groups[0].pickupTime && item.returnTime === lensCheck.groups[0].returnTime), "date-only suggestions carry their verified times into the combined stock check");
  assert(!locationQuoteResult.email.includes("Other listed options"), "a successful exact quote should not be buried under unrelated catalogue choices");
  assert(!locationQuoteResult.email.includes("Sony FX3 with lens and DJI RS3 Pro Gimbal"));
  recommendationCalls.length = 0;
  result = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, "Please quote one Sony FX3 camera body for a low-light interview on 20 November 2030, pickup at 10:00 and return at 18:00.", "email");
  assert.equal(result.enquiry.recommendedAddOn?.listingId, lens._id, "a clear interview context can receive one live-checked, compatible extra");
  assert.equal(result.enquiry.total, 60, "contextual upsells stay outside the requested gear total");
  assert(result.email.includes("If useful") && result.email.includes("isn't included above"), "the email labels the extra optional and prices it separately");
  assert.equal(recommendationCalls.length, 1, "a contextual quote checks only one relevant add-on group");
  const realClockForSameDayAddOn = Date.now;
  try {
    Date.now = () => Date.parse("2030-11-20T08:00:00Z");
    putFreshSharedStock();
    const sameDayIntent = {
      start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
      requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
    };
    const sameDayAddOn = await run(1, sameDayIntent,
      "Please quote one Sony FX3 camera body for an interview on 20 November 2030, pickup at 10:00 and return at 18:00. Recommend a lens up to £20 total.", "email");
    assert.equal(sameDayAddOn.enquiry.recommendedAddOn?.listingId, lens._id, `the add-on can fit the budget with its same-day fee: ${JSON.stringify(sameDayAddOn.enquiry)}`);
    assert.equal(sameDayAddOn.enquiry.recommendedAddOn.sameDayFeeApplies, true);
    assert.match(sameDayAddOn.email, /before the same-day fee and any eligible savings/i, "email does not present the equipment-only price as the final additional cost");
    assert(sameDayAddOn.cards.some(card => card.item?.listingId === lens._id && /same-day fee applies/i.test(card.reason)));
    const tooTight = await run(1, sameDayIntent,
      "Please quote one Sony FX3 camera body for an interview on 20 November 2030, pickup at 10:00 and return at 18:00. Recommend a lens up to £19 total.", "email");
    assert.equal(tooTight.enquiry.recommendedAddOn, undefined, "an £18 add-on cannot be offered as within £19 when its same-day charge may reach £1.80");
  } finally { Date.now = realClockForSameDayAddOn; putFreshSharedStock(); }
  recommendationCalls.length = 0;
  const revisedSubjectPreference = await handleChat({
    channel: "email",
    emailSubject: "Camera only, no extras",
    messages: [{ role: "user", content: "Please quote one Sony FX3 camera for 20 November 2030, pickup at 10:00 and return at 18:00. Actually, recommend a lens." }],
  });
  assert.equal(revisedSubjectPreference.enquiry.recommendedAddOn?.listingId, lens._id,
    "a later request in the email body supersedes the old no-extras subject");
  assert.equal(recommendationCalls.length, 1, "the updated preference reaches the real recommendation path");
  for (const channel of ["email", "chat"]) {
    recommendationCalls.length = 0;
    const batteryOnly = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a battery?" },
      { role: "assistant", content: "I will check the battery." },
      { role: "user", content: "Please confirm the price." },
    ] });
    assert.equal(batteryOnly.enquiry?.recommendedAddOn?.itemType, 'battery', `${channel} recommends the requested battery rather than a lens`);
    assert(recommendationCalls.every(call => !call.groups[0].types.includes('lens')), `${channel} keeps the requested add-on type through follow-ups`);
    recommendationCalls.length = 0;
    const changedExtra = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for 20 November 2030, pickup at 10:00 and return at 18:00." },
      { role: "assistant", content: "Would you like an extra?" },
      { role: "user", content: "No lenses; can you recommend a battery instead?" },
      { role: "assistant", content: "I will check." }, { role: "user", content: "Please confirm the price." },
    ] });
    assert.equal(changedExtra.enquiry?.recommendedAddOn?.itemType, 'battery', `${channel} honors the changed preference and checks a battery instead of a lens`);
    assert.deepEqual(recommendationCalls.at(-1)?.groups[0].types, ['battery'], `${channel} excludes the refused lens`);
    recommendationCalls.length = 0;
    lensRecommendationUnavailable = true;
    const eitherExtra = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a lens or a battery?" },
      { role: "assistant", content: "I can check those options." }, { role: "user", content: "Please confirm the price." },
    ] });
    lensRecommendationUnavailable = false;
    assert.equal(eitherExtra.enquiry?.recommendedAddOn?.itemType, 'battery', `${channel} offers the requested live-available alternative when the lens is unavailable`);
    assert.deepEqual(recommendationCalls.at(-1)?.groups[0].types, ['lens', 'battery'], `${channel} checks only both requested accessory types`);
    recommendationCalls.length = 0;
    const noLongerNeeded = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
      { role: "user", content: "I don't need any accessories." },
      { role: "assistant", content: "Understood." },
      { role: "user", content: "Please confirm the price." },
    ] });
    assert.equal(noLongerNeeded.enquiry?.recommendedAddOn, undefined, `${channel} honours a natural-language refusal after a follow-up`);
    assert.equal(recommendationCalls.length, 0, `${channel} does not query accessories after the renter says they do not need them`);
    const declinedExtra = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
      { role: "assistant", content: "Would you like me to recommend accessories?" },
      { role: "user", content: "No, thanks." },
    ] });
    assert.equal(declinedExtra.enquiry?.recommendedAddOn, undefined, `${channel} respects a punctuated refusal`);
    assert.equal(recommendationCalls.length, 0, `${channel} does not query optional gear after refusal`);
    const conditionalExtra = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
      { role: "assistant", content: "Would you like me to recommend accessories?" },
      { role: "user", content: "Yes, but only if they're free." },
      { role: "assistant", content: "Understood." },
      { role: "user", content: "Please confirm the price." },
    ] });
    assert.equal(conditionalExtra.enquiry?.recommendedAddOn, undefined, `${channel} does not offer a paid extra against an unverified free-only condition`);
    assert.equal(recommendationCalls.length, 0, `${channel} retains the conditional restriction through a later follow-up`);
    for (const restriction of ["Please, no paid accessories.", "I don't want to pay for accessories.", "Nothing that costs extra, please."]) {
      recommendationCalls.length = 0;
      const noPaidExtras = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
        { role: "user", content: restriction },
        { role: "assistant", content: "Understood." },
        { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(noPaidExtras.enquiry?.recommendedAddOn, undefined, `${channel} respects ${restriction}`);
      assert.equal(recommendationCalls.length, 0, `${channel} does not propose paid accessories after ${restriction}`);
    }
    for (const request of ["Can you recommend a lens under £10?", "Recommend a lens only if it costs less than £10."]) {
      recommendationCalls.length = 0;
      const budgetedExtra = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
        { role: "user", content: request },
        { role: "assistant", content: "I'll check." },
        { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(budgetedExtra.enquiry?.recommendedAddOn, undefined, `${channel} must not suggest an £18 lens for ${request}`);
      assert.equal(recommendationCalls.length, 0, `${channel} does not offer an unchecked budget-constrained recommendation`);
      assert.match(facts, /Ask whether the limit is per day or for the whole rental/i, `${channel} asks for the missing budget basis`);
    }
    for (const [request, qualifies] of [["Recommend a lens under £19 per day.", true], ["Recommend a lens under £18 per day.", false], ["Recommend a lens up to £18 total.", true], ["Recommend a lens under £10 total.", false]]) {
      recommendationCalls.length = 0;
      const budgetedExtra = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00." },
        { role: "user", content: request }, { role: "assistant", content: "I'll check." },
        { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(budgetedExtra.enquiry?.recommendedAddOn?.listingId === lens._id, qualifies, `${channel} checks the live dated price for ${request}`);
      assert.equal(recommendationCalls.length, 1, `${channel} checks eligible stock for explicit budget basis`);
    }
    for (const [restriction, qualifies] of [["It must cost less than £10 per day.", false], ["It must cost less than £20 per day.", true]]) {
      recommendationCalls.length = 0;
      const budgetFollowup = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a lens?" },
        { role: "assistant", content: "I can check a compatible lens." },
        { role: "user", content: restriction },
        { role: "assistant", content: "I'll check." },
        { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(budgetFollowup.enquiry?.recommendedAddOn?.listingId === lens._id, qualifies, `${channel} respects a later add-on limit: ${restriction}`);
    }
    for (const [first, revised, qualifies] of [["It must cost less than £20 per day.", "It must cost less than £10 per day.", false], ["It must cost less than £10 per day.", "It must cost less than £20 per day.", true]]) {
      const revisedBudget = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 for an interview on 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a lens?" },
        { role: "assistant", content: "I can check a compatible lens." }, { role: "user", content: first },
        { role: "assistant", content: "I will check." }, { role: "user", content: revised },
        { role: "assistant", content: "Understood." }, { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(revisedBudget.enquiry?.recommendedAddOn?.listingId === lens._id, qualifies, `${channel} applies the revised budget ${revised}`);
    }
    for (const [limit, qualifies] of [[20, true], [10, false]]) {
      const clarifiedBudget = await handleChat({ channel, messages: [
        { role: "user", content: `Please quote one Sony FX3 for 20 November 2030, pickup at 10:00 and return at 18:00. Recommend a lens under £${limit}.` },
        { role: "assistant", content: "Is that per day or for the whole rental?" },
        { role: "user", content: "For the whole rental." },
        { role: "assistant", content: "I'll check." }, { role: "user", content: "Please confirm the price." },
      ] });
      assert.equal(clarifiedBudget.enquiry?.recommendedAddOn?.listingId === lens._id, qualifies, `${channel} uses the clarified whole-rental budget £${limit}`);
      if (qualifies) assert.doesNotMatch(facts, /did not give an unambiguous price basis/i, `${channel} does not ask for the same clarification again`);
    }
    recommendationCalls.length = 0;
    const acceptedExtra = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 for 20 November 2030, pickup at 10:00 and return at 18:00. No extras." },
      { role: "assistant", content: "Would you like me to recommend accessories?" },
      { role: "user", content: "Yes please!" },
    ] });
    assert.equal(acceptedExtra.enquiry?.recommendedAddOn?.listingId, lens._id, `${channel} honours a direct later acceptance of optional recommendations`);
    assert.equal(acceptedExtra.enquiry?.total, 60, `${channel} keeps the optional lens out of the quote total`);
    assert.equal(recommendationCalls.length, 1, `${channel} checks the compatible lens against live stock`);
  }
  recommendationCalls.length = 0;
  result = await run(1, {
    requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }],
  }, "Please quote one Sony FX3 camera body only, no lens or accessories, for 20 November 2030.");
  assert.equal(result.enquiry.recommendedAddOn, undefined, "an explicit body-only request suppresses optional add-ons");
  assert.equal(recommendationCalls.length, 0, "a body-only request should not run the add-on recommendation query");
  result = await run(1, {
    subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal",
    itemTypes: ["camera"],
    requests: [{ subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal", itemType: "camera", quantity: 1 }],
  }, "Please quote an FX 3 camera body only, no lens or gimbal, for 3 November 2026.");
  assert.equal(result.enquiry.start, "2026-11-03", "an exact FX3 request keeps the actual November 3 date");
  assert.equal(result.enquiry.end, "2026-11-03");
  assert.equal(result.enquiry.requests[0].lines.length, 1, "a parser's bundled a7 III substitution must be replaced by the customer's exact FX3 request");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id);
  assert.equal(result.enquiry.requests[0].lines[0].alternative, false);
  assert.equal(result.enquiry.recommendedAddOn, undefined);
  assert(!result.email.includes("a7 III"));
  assert(!result.email.includes("24-70"));
  assert(!result.email.includes("Gimbal"));
  assert(result.email.includes("Sony FX3 camera body"), "an abbreviated model request should be answered using the exact catalogue name");
  assert(!result.email.includes("× fx3"), "email text should not expose the parser's raw lowercase model token");
  assert(!result.email.endsWith("DB Cinema Rentals Team"), "the common mail sender adds the team sign-off after formatting");
  result = await run(1, {
    subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal",
    itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal", itemType: "camera", quantity: 1 }],
  }, "Please quote an FX 3 camera body only, no lens or gimbal, for 3 November 2026, pickup at 10am and return at 6pm.", "chat");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "chat must use the same exact-model fallback as email");
  assert.equal(result.enquiry.complete, true);
  assert.equal(result.enquiry.recommendedAddOn, undefined);
  assert(!result.cards.some(card => /a7 III|Gimbal|24-70/.test(card.item.title)));
  recommendationAvailable = false;
  result = await run(1, { requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }] },
    "Please quote one Sony FX3 camera body for 20 November 2030.");
  assert.equal(result.enquiry.recommendedAddOn, undefined, "an unavailable lens cannot be offered as an available add-on");
  recommendationAvailable = true;
  recommendationEligible = false;
  result = await run(1, { requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }] },
    "Please quote one Sony FX3 camera body for 20 November 2030.");
  assert.equal(result.enquiry.recommendedAddOn, undefined, "a lens that fails the automatic compatibility policy is not offered");
  recommendationEligible = true;
  result = await run(1, {
    subject: lens.title, itemTypes: ["lens"],
    requests: [{ subject: lens.title, itemType: "lens", quantity: 1 }],
  }, `Please quote one ${lens.title} for 20 November 2030. Can you recommend an ND filter?`);
  assert.equal(result.enquiry.requests[0].lines[0].listingId, lens._id);
  assert.equal(result.enquiry.recommendedAddOn?.listingId, filter._id, "a lens can receive an optional filter only when its thread size fits");
  assert.equal(result.enquiry.recommendedAddOn?.label, "compatible ND filter");
  assert.equal(result.enquiry.recommendedAddOn?.fitNote, "matches the lens's filter thread");
  assert(!result.email.includes("82mm Variable ND Filter: £"), "the filter is not folded into the requested lens quote");
  for (const channel of ['chat', 'email']) {
    recommendationCalls.length = 0;
    const cameraForLens = await run(1, { subject: lens.title, itemTypes: ['lens'], start: '2030-11-20', end: '2030-11-20', pickupTime: '10:00', returnTime: '18:00', requests: [{ subject: lens.title, itemType: 'lens', quantity: 1 }] }, `Please quote one ${lens.title} for 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a compatible camera?`, channel);
    assert.equal(cameraForLens.enquiry?.recommendedAddOn?.listingId, cameraListing._id, `${channel} offers the requested compatible live-checked camera for a lens`);
    assert.deepEqual(recommendationCalls.at(-1)?.groups[0].types, ['camera-body'], `${channel} does not substitute an unrequested filter`);
    recommendationEligible = false;
    const unverifiedCamera = await run(1, { subject: lens.title, itemTypes: ['lens'], start: '2030-11-20', end: '2030-11-20', pickupTime: '10:00', returnTime: '18:00', requests: [{ subject: lens.title, itemType: 'lens', quantity: 1 }] }, `Please quote one ${lens.title} for 20 November 2030, pickup at 10:00 and return at 18:00. Can you recommend a compatible camera?`, channel);
    recommendationEligible = true;
    assert.equal(unverifiedCamera.enquiry?.recommendedAddOn, undefined, `${channel} does not offer a camera whose compatibility has not been verified`);
  }
  result = await run(2, { requests: [{ subject: "Sony FX3", itemType: "camera", quantity: 2 }, { subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 2 }] });
  assert.equal(result.enquiry.requests.length, 2, "all distinct requirements survive into the proposal");
  assert.equal(result.enquiry.complete, true);
  assert.equal(result.enquiry.requests[0].fulfilled, 2, "quantities work for camera bodies too");
  const micRequest = result.enquiry.requests[1];
  assert.equal(micRequest.lines.find(x => !x.alternative).listingId, b._id, "DJI Mic 1 must not be silently replaced by another generation");
  assert(micRequest.lines.filter(x => x.listingId !== b._id).every(x => x.alternative));
  result = await run(4, { requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity: 4, allowAlternatives: false }] });
  assert.equal(result.enquiry.requests[0].fulfilled, 2, "exact-model-only requests cannot be silently substituted");
  assert(result.enquiry.requests[0].lines.every(x => !x.alternative));
  result = await run(4, { requests: [{ subject: "Rode Mic Pro", itemType: "wireless-mic", quantity: 4, quantityIsListingUnits: false }] });
  assert.equal(result.enquiry.requests[0].fulfilled, null, "individual microphones must not become complete-kit quantities");
  assert.equal(result.enquiry.complete, false);
  assert.equal(result.enquiry.total, null);
  assert(result.email.includes("individual components"));
  result = await run(4, { requirementsComplete: false });
  assert.equal(result.enquiry.complete, false, "an incomplete parse cannot claim the whole enquiry is covered");
  result = await run(1, { start: undefined, end: undefined });
  assert.equal(result.enquiry.days, result.cards[0].item.days, "example-window and item prices must use the same duration basis");
  const a7GimbalBundle = listing("Sony a7 III, 24-70mm GM Lens and DJI RS3 Pro Gimbal", camera, 10, 8, "camera-body");
  listings.push(a7GimbalBundle);
  const a7BodyPool = unit("a7 III body pool", 1);
  const a7BodyAlternative = listing("Sony a7 III Camera Body", a7BodyPool, 30, 24, "camera-body");
  listings.push(a7BodyAlternative);
  const fx6Body = listing("Sony FX6 Camera Body", unit("FX6 body pool", 1), 80, 70, "camera-body");
  const fx30Body = listing("Sony FX30 Camera Body", unit("FX30 body pool", 1), 45, 40, "camera-body");
  Object.assign(fx6Body, { marketingOnlySource: "admin", marketingOnly: false });
  Object.assign(fx30Body, { marketingOnlySource: "admin", marketingOnly: false });
  listings.push(fx6Body, fx30Body);
  for (const channel of ["email", "chat"]) {
    intent = { intent: "price", subject: "Sony FX6 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX6 camera body", itemType: "camera-body", quantity: 1 }] };
    const additionMessages = [
      { role: "user", content: "Please quote one Sony FX3 camera body." },
      { role: "user", content: "Please also add one Sony a7 III camera body." },
      { role: "user", content: "Please also add one Sony FX6 camera body." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ];
    const threeItems = await handleChat({ channel, messages: additionMessages });
    assert.equal(threeItems.enquiry.requests.length, 3, `${channel} must preserve three successive named additions`);
    assert.deepEqual(new Set(threeItems.enquiry.requests.flatMap(request => request.lines.map(line => line.listingId))), new Set([cameraListing._id, a7BodyAlternative._id, fx6Body._id]));
    const additionContext = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", additionMessages, additionMessages.at(-1).content);
    const additionEmail = formatGafferEmailReply(threeItems.reply, threeItems.cards, threeItems.enquiry, undefined, threeItems.additionalAnswer, undefined, additionContext);
    for (const listing of [cameraListing, a7BodyAlternative, fx6Body]) assert(additionEmail.includes(`/gear/${listing.slug}`), `three-item email must include ${listing.slug}`);
    const scopedAfterAdditions = [...additionMessages.slice(0, -1),
      { role: "user", content: "Alternatives are welcome only for the FX3." },
      additionMessages.at(-1),
    ];
    const scopedThreeItems = await handleChat({ channel, messages: scopedAfterAdditions });
    assert.equal(scopedThreeItems.enquiry.requests.length, 3, `${channel} retains all three named items after a scoped preference and date reply`);
    const scopedChainContext = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", scopedAfterAdditions, scopedAfterAdditions.at(-1).content);
    assert.equal(hasSpecificModelQuoteMismatch(scopedChainContext, scopedThreeItems.enquiry, true, scopedAfterAdditions), false, "a valid three-item quote must not be rejected after the preference reply");
    assert.equal(scopedThreeItems.enquiry.complete, true);
    assert.equal(scopedThreeItems.enquiry.stockVerified, true);
    const scopedChainEmail = formatGafferEmailReply(scopedThreeItems.reply, scopedThreeItems.cards, scopedThreeItems.enquiry, "https://dbcinemarentals.com/cart/quote/test", scopedThreeItems.additionalAnswer, undefined, scopedChainContext, true, scopedAfterAdditions);
    assert(scopedChainEmail.includes("/cart/quote/test"), "the checked three-item quote can include its prepared basket");
    for (const listing of [cameraListing, a7BodyAlternative, fx6Body]) assert(scopedChainEmail.includes(`/gear/${listing.slug}`));
    const badScopedChain = { ...scopedThreeItems.enquiry, requests: scopedThreeItems.enquiry.requests.map(request => /a7/i.test(request.subject) ? { ...request, lines: [{ listingId: fx30Body._id, title: fx30Body.title, slug: fx30Body.slug, quantity: 1, perDay: 45, total: 45, alternative: true }] } : request) };
    assert.equal(hasSpecificModelQuoteMismatch(scopedChainContext, badScopedChain, true, scopedAfterAdditions), true, "a scoped preference must not authorize a substitute for another item");
    const badScopedEmail = formatGafferEmailReply("", [], badScopedChain, "https://dbcinemarentals.com/cart/quote/test", undefined, undefined, scopedChainContext, true, scopedAfterAdditions);
    assert.doesNotMatch(badScopedEmail, /\/cart\/quote\/test|sony-fx30-camera-body/, "the email must not expose a basket with an unauthorized substitute");
    const fx6Stock = fx6Body.components[0].inventoryUnitId;
    const fx6Unit = await db.get(fx6Stock);
    fx6Unit.quantityOwned = 0;
    const oneUnavailable = await handleChat({ channel, messages: additionMessages });
    assert.equal(oneUnavailable.enquiry.complete, false, `${channel} must not treat a missing added model as available`);
    assert.equal(oneUnavailable.enquiry.requests.find(request => /fx\s*6/i.test(request.subject)).fulfilled, 0);
    fx6Unit.quantityOwned = 1;
    stockFailure = true;
    const chainOutage = await handleChat({ channel, messages: additionMessages });
    stockFailure = false;
    assert.equal(chainOutage.enquiry.complete, false);
    assert.equal(chainOutage.enquiry.stockVerified, false, `${channel} cannot assert stock for a three-item chain during an outage`);
    const chainRemoval = await handleChat({ channel, messages: [...additionMessages, { role: "user", content: "Please remove the Sony FX3." }, { role: "user", content: "What is the price?" }] });
    assert.equal(chainRemoval.enquiry, undefined, `${channel} must not reintroduce a removed model after a three-item chain`);
    const uncertainAddition = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote an FX3 with a lens." },
      { role: "user", content: "Please also add an a7 III." },
      { role: "user", content: "Please also add an FX6." },
      { role: "user", content: "3 November 2026, please." },
    ] });
    assert.equal(uncertainAddition.enquiry, undefined, `${channel} must clarify rather than silently drop an unspecified lens from a multi-item request`);
    const previousCameraStock = camera.quantityOwned, previousA7Stock = a7BodyPool.quantityOwned;
    camera.quantityOwned = 0; a7BodyPool.quantityOwned = 0;
    intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1, allowAlternatives: true }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1, allowAlternatives: true }] };
    const scopedQuote = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote the FX3 and the a7 III. Alternatives are welcome only for the FX3." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    const firstRequest = scopedQuote.enquiry.requests.find(request => /fx\s*3(?!0)/i.test(request.subject));
    const secondRequest = scopedQuote.enquiry.requests.find(request => /a7/i.test(request.subject));
    assert(firstRequest && secondRequest, `${channel} must retain both requested items`);
    assert(firstRequest.lines.some(line => line.alternative), `${channel} may propose a checked alternative only for the authorized model`);
    assert(secondRequest.lines.every(line => !line.alternative), `${channel} must not propose substitutes for the other model`);
    const prefixedQuote = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote the FX3 and the a7 III. Only FX3 alternatives are welcome." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    assert(prefixedQuote.enquiry.requests.find(request => /fx\s*3(?!0)/i.test(request.subject)).lines.some(line => line.alternative), `${channel} checks a permitted alternative for the FX3`);
    assert(prefixedQuote.enquiry.requests.find(request => /a7/i.test(request.subject)).lines.every(line => !line.alternative), `${channel} cannot substitute the unapproved a7`);
    const questionScopedQuote = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote the FX3 and the a7 III. Alternatives are welcome." },
      { role: "assistant", content: "Would you like alternatives for the FX3?" },
      { role: "user", content: "Yes please." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    assert(questionScopedQuote.enquiry.requests.find(request => /fx\s*3(?!0)/i.test(request.subject)).lines.some(line => line.alternative), `${channel} checks the confirmed scoped substitute`);
    assert(questionScopedQuote.enquiry.requests.find(request => /a7/i.test(request.subject)).lines.every(line => !line.alternative), `${channel} must not broaden a scoped confirmation`);
    const separatePreferenceMessages = [
      { role: "user", content: "Please quote the FX3 and the a7 III." },
      { role: "assistant", content: "Are alternatives acceptable?" },
      { role: "user", content: "Alternatives are welcome only for the FX3." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ];
    const separateQuote = await handleChat({ channel, messages: separatePreferenceMessages });
    const separateContext = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", separatePreferenceMessages, separatePreferenceMessages.at(-1).content);
    assert.equal(hasSpecificModelQuoteMismatch(separateContext, separateQuote.enquiry, true), false, `${channel} retains all original requested models when preference is supplied in a later message`);
    assert(separateQuote.enquiry.requests.some(request => /a7/i.test(request.subject)), "the original a7 request must remain present");
    const omittedItemQuote = { ...separateQuote.enquiry, requests: separateQuote.enquiry.requests.filter(request => !/a7/i.test(request.subject)) };
    assert.equal(hasSpecificModelQuoteMismatch(separateContext, omittedItemQuote, true, separatePreferenceMessages), true, "the email guard must detect a requested camera dropped after planning");
    const omittedItemReply = formatGafferEmailReply("", [], omittedItemQuote, "https://dbcinemarentals.com/cart/quote/test", undefined, undefined, separateContext, true, separatePreferenceMessages);
    assert.doesNotMatch(omittedItemReply, /\/cart\/quote\/test/, "a partial basket must not be sent as the full request");
    const injectedAlternative = { ...separateQuote.enquiry, requests: separateQuote.enquiry.requests.map(request => /a7/i.test(request.subject) ? { ...request, lines: [{ listingId: fx30Body._id, title: fx30Body.title, slug: fx30Body.slug, quantity: 1, perDay: 45, total: 45, alternative: true }] } : request) };
    assert.equal(hasSpecificModelQuoteMismatch(separateContext, injectedAlternative, true, separatePreferenceMessages), true, "the final email guard must independently reject a substitute outside its item-specific permission");
    const refusedEmail = formatGafferEmailReply("", [], injectedAlternative, "https://dbcinemarentals.com/cart/quote/test", undefined, undefined, separateContext, true, separatePreferenceMessages);
    assert.doesNotMatch(refusedEmail, /\/cart\/quote\/test|sony-fx30-camera-body/, "a rejected substitute cannot leak into the email or its basket link");
    stockFailure = true;
    const failedStock = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote the FX3 and the a7 III. Alternatives are welcome only for the FX3." },
      { role: "user", content: "3 November 2026, pickup 10am and return 6pm." },
    ] });
    stockFailure = false;
    assert.equal(failedStock.enquiry.complete, false, `${channel} cannot report a complete quote when stock checks fail`);
    assert.equal(failedStock.enquiry.stockVerified, false);
    assert(failedStock.enquiry.requests.every(request => request.lines.every(line => !line.alternative)), "an unavailable stock service cannot create an available substitute");
    camera.quantityOwned = previousCameraStock; a7BodyPool.quantityOwned = previousA7Stock;
    for (const suffix of [[], [{ role: "user", content: "3 November 2026, please." }]]) {
      intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
      const messages = [
        { role: "user", content: "Please quote a Sony FX3, a Sony FX6 and an a7 III." },
        { role: "user", content: "Please replace the Sony FX3 with the Sony FX30." },
        ...suffix,
      ];
      const response = await handleChat({ channel, messages });
      assert.equal(response.enquiry.requests.length, 3, `${channel} must preserve unaffected models after a replacement`);
      const lines = response.enquiry.requests.flatMap(request => request.lines);
      assert.deepEqual(new Set(lines.map(line => line.listingId)), new Set([fx6Body._id, fx30Body._id, a7BodyAlternative._id]), JSON.stringify(response.enquiry.requests));
      assert(lines.every(line => !line.alternative && line.slug && line.perDay > 0));
      const context = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", messages, messages.at(-1).content);
      assert.equal(hasSpecificModelQuoteMismatch(context, response.enquiry), false);
      const formatted = formatGafferEmailReply(response.reply, response.cards, response.enquiry, undefined, response.additionalAnswer, undefined, context);
      for (const line of lines) assert(formatted.includes(`/gear/${line.slug}`), `${channel} must link each retained and replacement listing`);
    }
    intent = { intent: "price", subject: "Sony FX3 and Sony FX6", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 and Sony FX6", itemType: "camera-body", quantity: 1 }] };
    const combinedStale = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3, a Sony FX6 and an a7 III." },
      { role: "user", content: "Please replace the Sony FX3 with the Sony FX30." },
      { role: "user", content: "3 November 2026, please." },
    ] });
    assert.equal(combinedStale.enquiry.requests.length, 3, `${channel} must rebuild an aggregated stale classifier line`);
    assert(combinedStale.enquiry.requests.every(request => !/fx\s*3(?!0)/i.test(request.subject)), "a combined line cannot reintroduce the replaced FX3");
    intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }] };
    const ambiguousDates = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and Sony a7 III, pickup 3 November 2026 and return 5 November 2026." },
      { role: "user", content: "Actually 7 November 2026." },
    ] });
    assert.equal(ambiguousDates.enquiry.estimated, true, `${channel} must not turn ambiguous corrected dates into a live-stock booking quote`);
    assert.equal(ambiguousDates.enquiry.complete, false);
    intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
    const tentativeQuantity = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two cameras instead."}]});
    assert(!tentativeQuantity.enquiry?.complete, `${channel} must not give a firm quote for a tentative changed quantity`);
    const tentativeTripods = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two tripods too."}]});
    assert(!tentativeTripods.enquiry?.complete, `${channel} must not ignore an uncertain accessory quantity`);
    const tentativeModels = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two FX3s instead."}]});
    assert(!tentativeModels.enquiry?.complete, `${channel} must not quote a model-specific tentative quantity as firm`);
    const tentativeUnspecified = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two instead."}]});
    assert(!tentativeUnspecified.enquiry?.complete, `${channel} must not quote an unspecified tentative quantity as firm`);
    const confirmedUnspecified = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two instead."},{role:"user",content:"Confirm two cameras instead."}]});
    assert(confirmedUnspecified.enquiry, `${channel} can proceed when the item and quantity are explicitly confirmed`);
    const stillTentative = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two cameras instead."},{role:"user",content:"What is the price?"}]});
    assert(!stillTentative.enquiry?.complete, `${channel} cannot restore a firm quantity after an unrelated follow-up`);
    const otherQuantity = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 for 20 November 2030, pickup 10am and return 6pm."},{role:"user",content:"I might need two cameras instead."},{role:"user",content:"I need one lens."}]});
    assert(!otherQuantity.enquiry?.complete, `${channel} cannot resolve camera uncertainty with a lens quantity`);
    const removedLensAfterCount = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and a Sony 24-70mm lens." },
      { role: "assistant", content: "How many cameras would you like?" },
      { role: "user", content: "Two." },
      { role: "user", content: "Please remove the lens." },
    ] });
    assert.equal(removedLensAfterCount.enquiry?.requests[0]?.quantity, 2, `${channel} retains the camera count after removing the lens: ${JSON.stringify(removedLensAfterCount)}`);
    const laterLensRemoval = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and a Sony 24-70mm lens." },
      { role: "assistant", content: "How many cameras would you like?" },
      { role: "user", content: "Two." },
      { role: "user", content: "Please remove the lens." },
      { role: "user", content: "3 November 2026, please." },
    ] });
    assert.equal(laterLensRemoval.enquiry?.requests[0]?.quantity, 2, `${channel} retains the count after a date follow-up`);
    const unrelatedYes = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and Sony a7 III on 14 or 18 November 2026." },
      { role: "assistant", content: "Pickup 14 November 2026 and return 18 November 2026. Would you like delivery?" },
      { role: "user", content: "Yes." },
    ] });
    assert.equal(unrelatedYes.enquiry.estimated, true, `${channel} must not treat an affirmative answer to delivery as confirmation of dates`);
    assert.equal(unrelatedYes.enquiry.complete, false);
    const tentativeTime = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 for pickup 14 November 2026 at 10am and return 18 November 2026 at 6pm." },
      { role: "user", content: "The pickup might be at 11am instead." },
    ] });
    assert.equal(tentativeTime.enquiry.complete, false, `${channel} cannot present a tentative pickup time as a complete quote`);
    const tentativeEndpoint = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 for pickup 14 November 2026 at 10am and return 18 November 2026 at 6pm." },
      { role: "user", content: "Pickup is provisional." },
    ] });
    assert.equal(tentativeEndpoint.enquiry.complete, false, `${channel} cannot quote an unconfirmed pickup as firm`);
    const rejectedProposal = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and Sony a7 III." },
      { role: "assistant", content: "Do you mean pickup 14 November 2026 and return 18 November 2026?" },
      { role: "user", content: "Yes, but not the return date." },
    ] });
    assert.equal(rejectedProposal.enquiry.estimated, true, `${channel} must not quote the rejected proposed return as confirmed`);
    assert.equal(rejectedProposal.enquiry.complete, false);
    const rejectedAfterEndpoint = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and Sony a7 III." },
      { role: "assistant", content: "Do you mean pickup 14 November 2026 and return 18 November 2026?" },
      { role: "user", content: "Yes, but the return date is not right." },
    ] });
    assert.equal(rejectedAfterEndpoint.enquiry.estimated, true, `${channel} must not confirm a return rejected after its name`);
    assert.equal(rejectedAfterEndpoint.enquiry.complete, false);
    const wrongReturn = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote a Sony FX3 and Sony a7 III." },
      { role: "assistant", content: "Do you mean pickup 14 November 2026 and return 18 November 2026?" },
      { role: "user", content: "Yes, but the return date is wrong." },
    ] });
    assert.equal(wrongReturn.enquiry.estimated, true, `${channel} must not treat a wrong return date as confirmed`);
    assert.equal(wrongReturn.enquiry.complete, false);
    for (const suffix of [[], [{ role: "user", content: "3 November 2026, please." }]]) {
      intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony FX6 camera body", itemType: "camera-body", quantity: 1 }] };
      const ambiguous = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote a Sony FX3, a Sony FX6 and an a7 III." },
        { role: "user", content: "Please replace the Sony FX3 with the Sony a7 III." },
        ...suffix,
      ] });
      assert.equal(ambiguous.enquiry, undefined, `${channel} must clarify a multi-model replacement rather than send a stale or incomplete quote`);
      assert.match(ambiguous.reply, /confirm|clarif/i);
    }
    intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
    const none = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and an a7 III." }, { role: "user", content: "Please remove both." }] });
    assert.equal(none.enquiry, undefined, `${channel} cannot quote gear after removal of both items`);
    const withdrawnRequest = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and an a7 III." }, { role: "user", content: "Please cancel that request." }, { role: "user", content: "What is the price?" }] });
    assert.equal(withdrawnRequest.enquiry, undefined, `${channel} cannot restore a withdrawn quote request during a later price question`);
    const withdrawnNoLongerNeeded = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and an a7 III." }, { role: "user", content: "I don't need that quote anymore." }, { role: "user", content: "What is the price?" }] });
    assert.equal(withdrawnNoLongerNeeded.enquiry, undefined, `${channel} cannot resurrect a quote that is no longer wanted`);
    const renewedRequest = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and an a7 III." }, { role: "user", content: "Please cancel that request." }, { role: "user", content: "Please quote a Sony FX3 instead." }] });
    assert(renewedRequest.enquiry?.requests.length, `${channel} can quote explicitly requested equipment after a withdrawal`);
    const stillNone = await handleChat({ channel, messages: [{ role: "user", content: "Please quote an FX3 and an a7 III." }, { role: "user", content: "Please remove both." }, { role: "user", content: "How much is it?" }] });
    assert.equal(stillNone.enquiry, undefined, `${channel} cannot restore removed gear during a later price question`);
    for (const refusal of ["I don't need any of the equipment anymore.", "I no longer need any of it.", "I don't want any of the items anymore."]) {
      const noneNeeded = await handleChat({channel, messages:[{role:'user',content:'Please quote an FX3 and an a7 III.'},{role:'user',content:refusal},{role:'user',content:'How much is it?'}]});
      assert.equal(noneNeeded.enquiry, undefined, `${channel} must not quote a withdrawn gear request: ${refusal}`);
      assert.match(noneNeeded.reply,/won't quote those items/i, `${channel} acknowledges the withdrawn quote without claiming to cancel a booking`);
    }
    const newRequest = await handleChat({channel, messages:[{role:'user',content:'Please quote an FX3 and an a7 III.'},{role:'user',content:"I don't need any of the equipment anymore."},{role:'user',content:'Please quote a Sony FX3 instead.'}]});
    assert(newRequest.enquiry?.requests.length, `${channel} can quote an explicit new request after all earlier items were withdrawn`);
    const restoredMessages = [{ role: "user", content: "Please quote an FX3 and an a7 III for 3 November 2026." }, { role: "user", content: "Please remove the Sony FX3." }, { role: "user", content: "Please add back the Sony FX3." }];
    const restored = await handleChat({ channel, messages: restoredMessages });
    assert.equal(restored.enquiry.requests.length, 2, `${channel} re-adds the removed model without losing the retained model`);
    assert(restored.enquiry.requests.every(request => request.lines.length && request.lines.every(line => !line.alternative)));
    const restoredContext = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", restoredMessages, restoredMessages.at(-1).content);
    assert.equal(hasSpecificModelQuoteMismatch(restoredContext, restored.enquiry), false, "re-added model is not incorrectly rejected by email safety guard");
    const laterRestored = await handleChat({ channel, messages: [...restoredMessages, { role: "user", content: "What is the price?" }] });
    assert.equal(laterRestored.enquiry.requests.length, 2, `${channel} preserves the re-addition in a later price follow-up`);
    intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }] };
    const unresolvedRemoval = await handleChat({ channel, messages: [{ role: "user", content: "Please remove the Sony FX3." }] });
    assert.equal(unresolvedRemoval.enquiry, undefined, `${channel} must not re-quote a removed item when the remaining request is unknown`);
    assert.match(unresolvedRemoval.reply, /won't quote that model/i);
    for (const removal of ["I no longer need the Sony FX3.", "I don't need the Sony FX3 anymore.", "I don't want the Sony FX3 anymore.", "I no longer want the Sony FX3."]) {
      intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }] };
      const response = await handleChat({channel, messages:[{role:"user",content:"Please quote one Sony FX3 and one Sony a7 III camera body for 3 November 2026."},{role:"assistant",content:"I can check that."},{role:"user",content:removal},{role:"user",content:"What is the price?"}]});
      assert.equal(response.enquiry?.requests.length, 1, `${channel} removes the no-longer-needed model`);
      assert.match(response.enquiry.requests[0].subject, /a7/i, `${channel} retains the other requested model`);
    }
    for (const suffix of [[], [{ role: "assistant", content: "Understood." }, { role: "user", content: "What is the price on 3 November 2026?" }]]) {
      intent = { intent: "price", subject: "Sony FX3 camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }] };
      const messages = [
        { role: "user", content: "Please quote one Sony FX3 and one Sony a7 III camera body for 3 November 2026." },
        { role: "assistant", content: "I can check that." },
        { role: "user", content: "Please remove the Sony FX3." },
        ...suffix,
      ];
      const response = await handleChat({ channel, messages });
      assert.equal(response.enquiry.requests.length, 1, `${channel} must remove the excluded camera, including on price follow-up`);
      assert.match(response.enquiry.requests[0].subject, /a7/i);
      assert(response.enquiry.requests[0].lines.every(line => !line.alternative && line.slug && line.perDay > 0));
      const context = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", messages, messages.at(-1).content);
      const formatted = formatGafferEmailReply(response.reply, response.cards, response.enquiry, undefined, response.additionalAnswer, undefined, context);
      assert(formatted.includes(`/gear/${response.enquiry.requests[0].lines[0].slug}`), `${channel} links the retained camera`);
      assert.doesNotMatch(formatted, /\]\(https:\/\/dbcinemarentals\.com\/gear\/sony-fx3-body\)/i, "removed camera must not reappear in a quote");
      const contaminated = { ...response.enquiry, requests: [...response.enquiry.requests, { subject: "Sony FX3", quantity: 1, fulfilled: 1, lines: [{ listingId: cameraListing._id, title: cameraListing.title, slug: cameraListing.slug, quantity: 1, perDay: 60, total: 60, alternative: false }] }] };
      assert.equal(hasSpecificModelQuoteMismatch(context, contaminated), true, `email safety guard blocks a removed item even if a later stage reintroduces it: ${context}`);
    }
    for (const subject of ["Sony FX3 camera body", "Sony a7 III camera body"]) {
      intent = { intent: "price", subject, itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject, itemType: "camera-body", quantity: 1 }] };
      const response = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 camera body." },
        { role: "assistant", content: "Anything else?" },
        { role: "user", content: "Please also add one Sony a7 III camera body." },
        { role: "assistant", content: "What dates?" },
        { role: "user", content: "3 November 2026, please." },
      ] });
      assert.equal(response.enquiry.requests.length, 2, `${channel} retains both models after a date follow-up even if the classifier omits either`);
      assert(response.enquiry.requests.every(request => request.lines.length && request.lines.every(line => !line.alternative && line.slug && line.perDay > 0)));
    }
    for (const requests of [
      [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }],
      [{ subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }],
    ]) {
      intent = { intent: "price", subject: "Sony a7 III camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests };
      const response = await handleChat({ channel, messages: [
        { role: "user", content: "Please quote one Sony FX3 camera body for 3 November 2026." },
        { role: "assistant", content: "What else do you need?" },
        { role: "user", content: "Please also add one Sony a7 III camera body." },
      ] });
      assert.equal(response.enquiry.requests.length, 2, `${channel} must retain the earlier model when another is added`);
      assert(response.enquiry.requests.some(request => /fx\s*3/i.test(request.subject)));
      assert(response.enquiry.requests.some(request => /a7/i.test(request.subject)));
      assert(response.enquiry.requests.flatMap(request => request.lines).every(line => !line.alternative), "adding a model does not authorize substitutions");
      assert(response.enquiry.requests.every(request => request.lines.length > 0 && request.lines.every(line => line.slug && line.perDay > 0)), `${channel} prices and links both requested catalogue listings`);
      const context = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", [
        { role: "user", content: "Please quote one Sony FX3 camera body for 3 November 2026." },
        { role: "assistant", content: "What else do you need?" },
        { role: "user", content: "Please also add one Sony a7 III camera body." },
      ], "Please also add one Sony a7 III camera body.");
      const dateFollowUpContext = load("src/lib/inboundEmail.ts").emailQuoteCustomerContext("", [
        { role: "user", content: "Please quote one Sony FX3 camera body." },
        { role: "user", content: "Please also add one Sony a7 III camera body." },
        { role: "user", content: "3 November 2026, please." },
      ], "3 November 2026, please.");
      assert.match(dateFollowUpContext, /FX3/i, "a later date retains the original equipment context");
      assert.match(dateFollowUpContext, /a7/i, "a later date retains the added equipment context");
      const formatted = formatGafferEmailReply(response.reply, response.cards, response.enquiry, undefined, response.additionalAnswer, undefined, context);
      for (const line of response.enquiry.requests.flatMap(request => request.lines)) assert(formatted.includes(`/gear/${line.slug}`), `the email links ${line.slug}: ${formatted}`);
    }
    intent = { intent: "price", subject: "Sony a7 III camera body", itemTypes: ["camera-body"], cameraModel: "", pricePref: "any", requests: [{ subject: "Sony FX3 camera body", itemType: "camera-body", quantity: 1 }, { subject: "Sony a7 III camera body", itemType: "camera-body", quantity: 1 }] };
    const correction = await handleChat({ channel, messages: [
      { role: "user", content: "Please quote one Sony FX3 camera body for 3 November 2026." },
      { role: "assistant", content: "I can check that." },
      { role: "user", content: "Actually, replace that with a Sony a7 III camera body." },
    ] });
    assert.equal(correction.enquiry.requests.length, 1, `${channel} replaces rather than adds when asked`);
    assert.match(correction.enquiry.requests[0].subject, /a7/i);
  }
  const fx3AccessoryKitPool = unit("FX3 body kit with cage and media card", 1);
  const liveBodyQuote = listing(LIVE_FX3_BODY_KIT.title, fx3AccessoryKitPool, LIVE_FX3_BODY_KIT.pricing.daily, LIVE_FX3_BODY_KIT.pricing.day3, "camera-body");
  liveBodyQuote.slug = LIVE_FX3_BODY_KIT.slug;
  liveBodyQuote.pricing = { ...LIVE_FX3_BODY_KIT.pricing };
  liveBodyQuote.specs = { mount: "Sony E", coverage: "full-frame" };
  liveBodyQuote.inventoryFacts = {
    ...LIVE_FX3_BODY_KIT.inventoryFacts,
    contents: [...LIVE_FX3_BODY_KIT.inventoryFacts.contents],
    optionalContents: [...LIVE_FX3_BODY_KIT.inventoryFacts.optionalContents],
  };
  listings.push(liveBodyQuote);
  result = await run(1, {
    subject: "FX 3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    pickupTime: undefined, returnTime: undefined,
    requests: [{ subject: a7GimbalBundle.title, itemType: "camera", quantity: 1, quantityIsListingUnits: true, allowAlternatives: true }],
  }, "Please quote one FX 3 camera body for 3 November 2026, camera only and no gimbal.");
  assert.equal(result.enquiry.requests.length, 1, "a parser's substituted model must not replace the customer's single named camera");
  assert.equal(result.enquiry.requests[0].subject, "FX 3");
  assert.equal(result.enquiry.requests[0].fulfilled, 1);
  assert.equal(result.enquiry.requests[0].lines[0].listingId, liveBodyQuote._id, "a body-only request may use the exact owned FX3 body kit when the renter has not excluded its documented cage and recording card");
  assert.equal(result.enquiry.requests[0].lines[0].alternative, false);
  assert(result.email.includes(`[${liveBodyQuote.title}](https://dbcinemarentals.com/gear/`), "a quote links using the actual FX3 listing title");
  assert(result.email.includes("Cage") && result.email.includes("320GB"), "the camera offer discloses its included cage and recording card");
  assert.equal(result.enquiry.complete, true, "a date-only FX3 request should confirm when a shared pickup/return window is available");
  assert.equal(result.enquiry.availabilityWindow?.suggested, true, "the reply should offer a real available pickup/return window");
  assert(result.email.includes(`A possible window is pickup at ${result.enquiry.availabilityWindow.pickupTime} and return at ${result.enquiry.availabilityWindow.returnTime}; I’ll confirm availability once you tell me those times suit.`));
  assert(!/is available on 3 November/i.test(result.email), "date-only emails must not say the customer's availability is confirmed before their times are chosen");
  assert(result.email.startsWith("Hi there,\n\n"), "the email reply opens like a short human business reply");
  assert(!result.email.includes("Sony a7 III") && !result.email.includes("DJI RS3 Pro Gimbal"), "a named FX3 request cannot be replaced with the classifier's cheaper camera/gimbal bundle");
  assert(!/provisional|quantity not yet confirmed|proposed alternative|multi-day rates per unit|security payments/i.test(result.email), "the customer-facing quote leaves out internal status clutter and irrelevant rate ladders");
  assert(!result.email.endsWith("DB Cinema Rentals Team"), "the common mail sender adds the team sign-off after formatting");
  result = await run(1, {
    subject: a7GimbalBundle.title, itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    requests: [{ subject: a7GimbalBundle.title, itemType: "camera", quantity: 1, allowAlternatives: true }],
  }, "Please quote one FX 3 camera body for 3 November 2026, camera only and no gimbal.", "chat");
  assert.equal(result.enquiry.start, "2026-11-03", "chat uses the customer's written rental date instead of the classifier's stale date");
  assert.equal(result.enquiry.end, "2026-11-03");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, liveBodyQuote._id, "chat uses the customer's named FX3 even when the parser proposes an a7/gimbal bundle");
  assert.equal(result.enquiry.requests[0].lines[0].alternative, false, "a parser-suggested substitute cannot become an alternative without customer consent");
  assert(!result.reply.includes("Sony a7 III") && !result.reply.includes("gimbal"), "chat does not repeat the rejected substitute in its prose");
  assert.equal(result.enquiry.recommendedAddOn, undefined, "camera-only chat does not add unsolicited optional gear");
  assert.equal(result.enquiry.total, 47, "the exact FX3 body kit uses its own catalogue rate");
  assert(result.email.includes("£47.00 for the day"));
  assert(result.email.includes(`https://dbcinemarentals.com/gear/${liveBodyQuote.slug}`), "the quote links to the exact listed FX3 configuration used to fulfill it");
  assert.equal(result.email, [
    "Hi there,",
    "",
    `The [${liveBodyQuote.title}](https://dbcinemarentals.com/gear/${liveBodyQuote.slug}) would be £47.00 for the day on 3 November 2026. A possible window is pickup at ${result.enquiry.availabilityWindow.pickupTime} and return at ${result.enquiry.availabilityWindow.returnTime}; I’ll confirm availability once you tell me those times suit.`,
  ].join("\n"), "the real-catalogue quote stays short, readable, and correctly linked");
  assert(!result.email.includes("Sony a7 III"));
  assert(!result.email.includes("DJI RS3 Pro Gimbal"));
  assert(!result.email.includes("Optional compatible lens"), "a camera-only request should not trigger an unsolicited lens upsell");
  assert(!result.email.includes("Multi-day rates per unit"));
  assert(!result.email.endsWith("DB Cinema Rentals Team"), "the common mail sender adds the team sign-off after formatting");
  const bodyQuantity = camera.quantityOwned, alternateBodyQuantity = a7BodyPool.quantityOwned;
  camera.quantityOwned = 1;
  for (const channel of ["chat", "email"]) {
    result = await run(2, {
      subject: "FX3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
      requests: [{ subject: "FX3 camera body", itemType: "camera", quantity: 2 }],
    }, "Please quote two Sony FX3 camera bodies only, no accessories, for 3 November 2026. Pickup at 10:00 and return at 18:00.", channel);
    assert.equal(result.enquiry.requests[0].fulfilled, 1, `${channel} must retain the exact body already found when it examines a different package for the second`);
    assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id);
    assert.equal(result.enquiry.requests[0].configurationConflict?.slug, liveBodyQuote.slug, `${channel} identifies the distinct package for the remaining body`);
    assert.match(channel === "chat" ? result.reply : result.email, /1 of (?:the )?2 requested/i, `${channel} must explain the partial supply before asking about the different package`);
    assert.equal(result.enquiry.complete, false);
  }
  camera.quantityOwned = 0; a7BodyPool.quantityOwned = 0;
  result = await run(1, {
    subject: "FX3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    requests: [{ subject: "FX3 camera body", itemType: "camera", quantity: 1 }],
  }, "Please quote one FX3 camera body only, no accessories, for 3 November 2026.");
  assert.equal(result.enquiry.requests[0].lines.length, 0, "a bundled body kit cannot be presented as a body-only match when the bare body is out of stock");
  assert.equal(result.enquiry.complete, false);
  assert.equal(result.enquiry.total, null);
  assert(result.email.includes("FX3 Body Kit") && result.email.includes("different package configuration"));
  assert(/couldn't find this package in stock|need your pickup and return times/i.test(result.email), "a package conflict must either report known date stock or ask for times before confirming it");
  assert(result.email.includes("£47.00") && result.email.includes("Would you accept this package?"), "a differently configured FX3 listing is priced clearly and requires the customer's consent");
  assert(!/is available on 3 November/i.test(result.email), "a package configuration must not be presented as the exact body-only request");
  assert(result.email.includes("Sony FX3 camera body"), "the unavailable exact configuration should retain a clear model name");
  camera.quantityOwned = bodyQuantity; a7BodyPool.quantityOwned = alternateBodyQuantity;
  suggestionsForTest = ["Add XLR handle unit", "Confirm 09:00 pickup and 22:00 return", "Proceed to online checkout"];
  result = await run(1, {
    subject: "FX 3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    pickupTime: undefined, returnTime: undefined,
    requests: [{ subject: "FX 3 camera body", itemType: "camera", quantity: 1 }],
  }, "Please quote one FX 3 camera body for 3 November 2026, camera only and no gimbal.", "chat");
  assert(!result.suggestions.some(value => /XLR|handle/i.test(value)), "a camera-only request must suppress accessory upsell chips");
  assert(result.suggestions.includes("Confirm 09:00 pickup and 22:00 return"), "useful pickup and return suggestions should remain");
  suggestionsForTest = [];
  const cameraPoolQuantity = camera.quantityOwned;
  camera.quantityOwned = 0;
  fx3AccessoryKitPool.quantityOwned = 0;
  result = await run(1, {
    subject: "FX 3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    requests: [{ subject: a7GimbalBundle.title, itemType: "camera", quantity: 1, quantityIsListingUnits: true, allowAlternatives: true }],
  }, "Please quote one FX 3 camera body for 3 November 2026, camera only and no gimbal. If that exact body is unavailable, body-only alternatives are welcome.");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, a7BodyAlternative._id, "when the exact body is unavailable, a body-only alternative may be offered with consent");
  assert.equal(result.enquiry.requests[0].lines[0].alternative, true);
  assert(!result.email.includes("DJI RS3 Pro Gimbal"), "camera-only requests must not silently regain a gimbal in the alternative");
  for (const channel of ["email", "chat"]) {
    const messages = [
      { role: "user", content: "Please quote one FX3 body. Body-only alternatives are welcome." },
      { role: "assistant", content: "What dates and times would you like?" },
      { role: "user", content: "3 November 2026, 10am to 6pm. Don't suggest accessories." },
    ];
    const followup = await handleChat({ messages, channel });
    assert.equal(followup.enquiry.requests[0].lines[0]?.listingId, a7BodyAlternative._id, `${channel} must retain alternative permission when the renter supplies dates and refuses accessories`);
    assert.equal(followup.enquiry.requests[0].lines[0]?.alternative, true, "the substitution must remain clearly marked");
    assert.equal(hasSpecificModelQuoteMismatch("FX3 enquiry\n3 November 2026, 10am to 6pm", followup.enquiry, alternativesAllowedInConversation(messages)), false, "the email safety check must use the same conversation preference as the planner");
    const answerMessages = [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
      { role: "assistant", content: "The FX3 is unavailable. Would you like me to suggest alternatives?" },
      { role: "user", content: "Yes please." },
    ];
    const answer = await handleChat({ messages: answerMessages, channel });
    assert.equal(answer.enquiry.requests[0].lines[0]?.listingId, a7BodyAlternative._id, `${channel} must respect the renter's affirmative answer to the alternatives question`);
    assert.equal(answer.enquiry.requests[0].lines[0]?.alternative, true, "the substitute remains labelled and requires confirmation");
    const datedAnswer = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body." },
      { role: "assistant", content: "Would you like me to suggest alternatives?" },
      { role: "user", content: "Yes please, for 3 November 2026 at 10am to 6pm." },
    ], channel });
    assert.equal(datedAnswer.enquiry.requests[0].lines[0]?.listingId, a7BodyAlternative._id, `${channel} must retain consent when dates accompany the answer`);
    assert.equal(datedAnswer.enquiry.requests[0].lines[0]?.alternative, true, "dated consent must not remove the substitution label");
    const savedIntent = structuredClone(intent);
    const ambiguousAnswer = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
      { role: "assistant", content: "Would you like delivery? Would you like to see alternatives?" },
      { role: "user", content: "Yes please." },
    ], channel });
    assert(!ambiguousAnswer.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not interpret an ambiguous yes as substitution consent`);
    intent = savedIntent;
  }
  for (const channel of ["email", "chat"]) {
    intent = { ...intent, requests: intent.requests.map(request => ({ ...request, allowAlternatives: true })) };
    const affordablePool = unit(`affordable body ${channel}`, 1);
    const affordableAlternative = listing(`Sony a7 II Camera Body ${channel}`, affordablePool, 18, 15, "camera-body");
    affordableAlternative.specs = { mount: "Sony E", coverage: "ff" };
    listings.push(affordableAlternative);
    const affordableResult = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25 per day." },
    ], channel });
    assert.equal(affordableResult.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} should find an available option within the stated budget, not stop at the first expensive alternative`);
    assert.equal(affordableResult.enquiry.stockVerified, true);
    assert(affordableResult.enquiry.total < 25);
    const budgetBundlePool = unit(`budget bundle ${channel}`, 1);
    const budgetBundle = listing(`Sony a7S III Camera with Gimbal ${channel}`, budgetBundlePool, 10, 9, "camera-body");
    budgetBundle.marketingOnlySource = "admin"; budgetBundle.marketingOnly = false;
    budgetBundle.specs = { mount: "Sony E", coverage: "ff" };
    listings.push(budgetBundle);
    const bundleResult = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £15 per day." },
    ], channel });
    assert.equal(bundleResult.enquiry?.requests[0].lines[0]?.listingId, budgetBundle._id, `${channel} finds an affordable available alternative even when its package has extra configuration: ${JSON.stringify(bundleResult)}`);
    assert.equal(bundleResult.enquiry.stockVerified, true);
    assert.equal(bundleResult.enquiry.requests[0].lines[0].alternative, true);
    assert(bundleResult.enquiry.total < 15);
    const expensiveExactBundle = listing(`Sony FX3 Camera with Gimbal ${channel}`, unit(`expensive exact ${channel}`, 1), 40, 35, "camera-body");
    expensiveExactBundle.specs = { mount: "Sony E", coverage: "ff" };
    listings.push(expensiveExactBundle);
    const bundleBehindExact = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £15 per day." },
    ], channel });
    assert.equal(bundleBehindExact.enquiry?.requests[0].lines[0]?.listingId, budgetBundle._id, `${channel} should not stop at an over-budget exact-model bundle before checking other alternatives`);
    listings.splice(listings.indexOf(expensiveExactBundle), 1);
    const excludedBundle = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm, no gimbal. Alternatives are welcome under £15 per day." },
    ], channel });
    assert(!excludedBundle.enquiry?.requests.some(request => request.lines.some(line => line.listingId === budgetBundle._id)), `${channel} never offers an explicitly excluded gimbal to meet a budget`);
    budgetBundlePool.quantityOwned = 0;
    const unavailableBundle = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £15 per day." },
    ], channel });
    assert(!unavailableBundle.enquiry?.requests.some(request => request.lines.some(line => line.listingId === budgetBundle._id)), `${channel} never offers an unavailable budget alternative`);
    assert.equal(unavailableBundle.cards.length, 0);
    listings.splice(listings.indexOf(budgetBundle), 1);
    const cappedSearch = Array.from({ length: 25 }, (_, index) => {
      const item = listing(`Sony a7 V camera body stock test ${channel} ${index}`, unit(`stock limit ${channel} ${index}`, 0), 1, 1, "camera-body");
      item.specs = { mount: "Sony E", coverage: "ff" };
      listings.push(item);
      return item;
    });
    const unscanned = listing(`Sony a7 V camera body stock test ${channel} available`, unit(`stock limit ${channel} available`, 1), 2, 2, "camera-body");
    unscanned.specs = { mount: "Sony E", coverage: "ff" };
    listings.push(unscanned);
    const limitedSearch = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
    ], channel });
    assert.equal(limitedSearch.enquiry?.requests[0]?.availabilityIssue, "stock_check_failed", `${channel} does not claim the market is exhausted after its bounded alternative search`);
    assert(!limitedSearch.enquiry.requests.some(request => request.lines.some(line => line.listingId === unscanned._id)), `${channel} never offers an unscanned item as available`);
    for (const item of [...cappedSearch, unscanned]) listings.splice(listings.indexOf(item), 1);
    const intentBeforeOlderContext = structuredClone(intent);
    const olderConsent = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
      { role: "user", content: "Alternatives are welcome." },
      ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
      { role: "user", content: "Please quote the FX3 for 3 November 2026, 10am to 6pm." },
    ], channel });
    assert(olderConsent.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must retain alternative consent beyond the recent model context`);
    intent = structuredClone(intentBeforeOlderContext);
    const olderRestriction = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
      { role: "user", content: "Only Canon please." },
      ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
      { role: "assistant", content: "Would you like me to suggest alternatives?" },
      { role: "user", content: "Yes please, for 3 November 2026 at 10am to 6pm." },
    ], channel });
    assert(!olderRestriction.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must retain an older unverified brand restriction when the renter accepts alternatives`);
    intent = structuredClone(intentBeforeOlderContext);
    const noOlderRestriction = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
      ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
      { role: "assistant", content: "Would you like me to suggest alternatives?" },
      { role: "user", content: "Yes please, for 3 November 2026 at 10am to 6pm." },
    ], channel });
    assert(noOlderRestriction.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} can still suggest alternatives when the same confirmation has no earlier restriction`);
    intent = intentBeforeOlderContext;
    if (channel === "email") {
      const budgetText = "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25 per day.";
      const budgetHistory = [{ role: "user", content: budgetText }];
      const { emailAlternativeConsent } = load("src/lib/inboundEmail.ts");
      const consent = emailAlternativeConsent("FX3 quote", budgetHistory, affordableResult.enquiry);
      assert.equal(consent.allowed, true, "the outbound email guard accepts a stock-verified alternative under the customer's limit");
      assert.equal(hasSpecificModelQuoteMismatch(budgetText, affordableResult.enquiry, consent.allowed, consent.history), false);
      assert.match(formatGafferEmailReply(affordableResult.reply, affordableResult.cards, affordableResult.enquiry, undefined, undefined, undefined, budgetText, consent.allowed, consent.history), /a7 II/i);
      assert.equal(emailAlternativeConsent("Under £1 per day", budgetHistory, affordableResult.enquiry).allowed, false, "a stricter subject budget is enforced too");
      assert.equal(emailAlternativeConsent("FX3 quote", budgetHistory, { ...affordableResult.enquiry, stockVerified: false }).allowed, false, "an unverified alternative cannot pass the outbound email guard");
    }
    const wholeRentalResult = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body from 3 November 2026 at 10am to 5 November 2026 at 6pm. Alternatives are welcome under £50 for the whole rental." },
    ], channel });
    assert.equal(wholeRentalResult.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} should check discounted multi-day prices against a whole-rental budget: ${JSON.stringify(wholeRentalResult)}`);
    assert(wholeRentalResult.enquiry.stockVerified && wholeRentalResult.enquiry.total < 50);
    const perItemResult = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25 per item." },
    ], channel });
    assert.equal(perItemResult.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} checks per-item alternative budgets`);
    const perItemClarified = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per item." },
    ], channel });
    assert.equal(perItemClarified.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} retains a clarified per-item budget`);
    const clarifiedNothingOver = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £25 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per day." },
    ], channel });
    assert.equal(clarifiedNothingOver.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} can offer an available alternative within a clarified nothing-over budget`);
    assert(clarifiedNothingOver.enquiry.stockVerified && clarifiedNothingOver.enquiry.total <= 25, `${channel} must verify stock and the final price before presenting the alternative`);
    const clarifiedTooLow = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £1 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per day." },
    ], channel });
    assert.equal(clarifiedTooLow.cards.length, 0, `${channel} must not present an alternative above a clarified cap`);
    assert.match(clarifiedTooLow.reply, /can’t confirm an alternative within that budget/i);
    const notMoreThanBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Not more than £25 per day please." },
    ], channel });
    assert.equal(notMoreThanBudget.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} recognises a clear not-more-than daily budget`);
    assert(notMoreThanBudget.enquiry.stockVerified && notMoreThanBudget.enquiry.total <= 25, `${channel} verifies the offer against stock and the stated cap`);
    const notMoreThanTooLow = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Not more than £1 per day please." },
    ], channel });
    assert.equal(notMoreThanTooLow.cards.length, 0, `${channel} must not expose an alternative above a not-more-than cap`);
    assert.match(notMoreThanTooLow.reply, /can’t confirm an alternative within that budget/i);
    const politeClarification = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per day please." },
    ], channel });
    assert.equal(politeClarification.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} understands a polite answer to the budget question`);
    assert(politeClarification.enquiry.stockVerified && politeClarification.enquiry.total <= 25, `${channel} still checks stock and the clarified price cap`);
    const statedBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "assistant", content: "What is your budget?" },
      { role: "user", content: "My budget is £1 per day." },
    ], channel });
    assert.equal(statedBudget.cards.length, 0, `${channel} must never offer an alternative above a stated budget`);
    assert.match(statedBudget.reply, /can’t confirm an alternative within that budget/i);
    const affordableStatedBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "assistant", content: "What is your budget?" },
      { role: "user", content: "My budget is £25 per day." },
    ], channel });
    assert.equal(affordableStatedBudget.enquiry?.requests[0].lines[0]?.listingId, affordableAlternative._id, `${channel} can offer a stock-verified option within a stated budget`);
    assert(affordableStatedBudget.enquiry.stockVerified && affordableStatedBudget.enquiry.total <= 25);
    const savedIntentBeforeUnsupportedBudget = structuredClone(intent);
    const unsupportedStatedBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "My maximum budget is roughly £1 per day." },
    ], channel });
    assert(!unsupportedStatedBudget.enquiry?.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not ignore a price limit it cannot interpret exactly`);
    intent = savedIntentBeforeUnsupportedBudget;
    const perItemOverBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £18 per item." },
    ], channel });
    assert.equal(perItemOverBudget.cards.length, 0, `${channel} must respect an exclusive per-item cap`);
    const otherBodyMinimums = [affordableAlternative, a7BodyAlternative].map(item => [item, item.minimumRentalDays]);
    for (const [item] of otherBodyMinimums) item.minimumRentalDays = 2;
    const longerUnrestricted = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
    ], channel });
    stockQueries = [];
    const longerAlternative = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £40 for the whole rental." },
    ], channel });
    assert.equal(longerAlternative.enquiry?.requests[0].minimumRentalOffer?.listingId, affordableAlternative._id, `${channel} checks the longer alternative against full-period pricing and stock: ${JSON.stringify({ longerAlternative, longerUnrestricted })}`);
    assert.equal(longerAlternative.enquiry.requests[0].minimumRentalOffer.availability, "available");
    assert.equal(longerAlternative.enquiry.requests[0].minimumRentalOffer.total, 36);
    assert(stockQueries.some(({name,args}) => name === "availability.forCart" && args.items.some(item =>
      item.listingId === affordableAlternative._id && item.end > item.start
    )), `${channel} checks the extended alternative against combined stock before offering it`);
    assert.match(longerAlternative.reply, /2-day minimum/);
    const minimumBudgetText = "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £40 for the whole rental.";
    const minimumEmail = formatGafferEmailReply(longerAlternative.reply, longerAlternative.cards, longerAlternative.enquiry, undefined, undefined, undefined, minimumBudgetText, true, [{ role: "user", content: minimumBudgetText }]);
    assert.match(minimumEmail, /2-day minimum/);
    assert.match(minimumEmail, /£36\.00/);
    const tooExpensiveLongerAlternative = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £36 for the whole rental." },
    ], channel });
    assert.equal(tooExpensiveLongerAlternative.cards.length, 0, `${channel} rejects a longer option at an exclusive cap`);
    assert.match(tooExpensiveLongerAlternative.reply, /can’t confirm an alternative within that budget/i);
    for (const [item, previousMinimum] of otherBodyMinimums) if (previousMinimum === undefined) delete item.minimumRentalDays; else item.minimumRentalDays = previousMinimum;
    const savedBudgetIntent = structuredClone(intent);
    affordablePool.quantityOwned = 2;
    intent = { ...intent, itemTypes: ["camera", "lens"], requests: [
      { subject: "FX3 camera body", itemType: "camera", quantity: 2, quantityIsListingUnits: true, allowAlternatives: true },
      { subject: lens.title, itemType: "lens", quantity: 1, quantityIsListingUnits: true, allowAlternatives: false },
    ] };
    const mixedBudget = await handleChat({ messages: [
      { role: "user", content: `Please quote two FX3 camera bodies and one ${lens.title} for 3 November 2026, 10am to 6pm. Alternatives are welcome under £60 for the whole rental.` },
    ], channel });
    assert.equal(mixedBudget.enquiry?.requests.find(request => request.subject.includes("FX3"))?.lines[0]?.quantity, 2, `${channel} prices the requested alternative quantity: ${JSON.stringify(mixedBudget)}`);
    assert.equal(mixedBudget.enquiry?.requests.find(request => /lens/i.test(request.subject))?.fulfilled, 1, `${channel} retains the exact lens in the same quote: ${JSON.stringify(mixedBudget.enquiry)}`);
    assert(mixedBudget.enquiry.stockVerified && mixedBudget.enquiry.total < 60, `${channel} compares the whole multi-item basket to the cap`);
    const mixedOverBudget = await handleChat({ messages: [
      { role: "user", content: `Please quote two FX3 camera bodies and one ${lens.title} for 3 November 2026, 10am to 6pm. Alternatives are welcome under £50 for the whole rental.` },
    ], channel });
    assert.equal(mixedOverBudget.cards.length, 0, `${channel} cannot check the alternative in isolation and omit the other requested item's price`);
    intent = savedBudgetIntent;
    if (channel === "email") {
      const subjectBudget = await handleChat({ channel, emailSubject: "Under £1 per day", messages: [
        { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      ] });
      assert.equal(subjectBudget.cards.length, 0, "email subject budget is checked consistently by search and the final quote guard");
    }
    affordablePool.quantityOwned = 0;
    const unavailableAffordable = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome under £25 per day." },
    ], channel });
    assert(!unavailableAffordable.enquiry?.requests.some(request => request.lines.some(line => line.listingId === affordableAlternative._id)), `${channel} must not suggest the cheaper item when it is out of stock`);
    listings.splice(listings.indexOf(affordableAlternative), 1);
    const revokedAnswer = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "assistant", content: "I'll check the options." },
      { role: "user", content: "Actually, I don't want any alternatives." },
    ], channel });
    assert(!revokedAnswer.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not suggest substitutions after explicit consent was revoked`);
    const conditionalAnswer = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are fine if they cost under £30." },
    ], channel });
    assert(!conditionalAnswer.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not bypass the renter's unverified price condition`);
    const overBudgetAfterReaffirmation = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are fine under £20 for the whole rental." },
      { role: "user", content: "Actually, alternatives are welcome." },
    ], channel });
    assert.equal(overBudgetAfterReaffirmation.cards.length, 0, `${channel} must not expose an alternative above a recorded budget: ${JSON.stringify(overBudgetAfterReaffirmation.enquiry)}`);
    assert.match(overBudgetAfterReaffirmation.reply, /can’t confirm an alternative within that budget/i);
    assert.doesNotMatch(overBudgetAfterReaffirmation.reply, /confirm your dates|confirm your budget/i);
    const earlierBudget = await handleChat({ messages: [
      { role: "user", content: "Alternatives are fine under £1 per day." },
      ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
    ], channel });
    assert.equal(earlierBudget.cards.length, 0, `${channel} must still enforce a budget supplied before the model's recent-message window`);
    assert.match(earlierBudget.reply, /can’t confirm an alternative within that budget/i);
    const earlierAmbiguousBudget = await handleChat({ messages: [
      { role: "user", content: "Alternatives are fine but nothing over £1." },
      ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
    ], channel });
    assert(!earlierAmbiguousBudget.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not bypass an earlier unclarified limit`);
    assert.match(earlierAmbiguousBudget.reply, /per day.*per item.*full rental/i);
    if (channel === "email") {
      const earlierDates = await handleChat({ messages: [
        { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
        ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
        { role: "user", content: "Please quote the FX3 body. Alternatives are welcome." },
      ], channel });
      assert.equal(earlierDates.enquiry?.start, "2026-11-03", "email dates survive beyond the model's recent-message window");
      assert.equal(earlierDates.enquiry?.pickupTime, "10:00");
      assert.equal(earlierDates.enquiry?.returnTime, "18:00");
      const changedEarlierDates = await handleChat({ messages: [
        { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm." },
        { role: "user", content: "Actually, change pickup and return to 4 November 2026, 10am to 6pm." },
        ...Array.from({ length: 12 }, () => ({ role: "assistant", content: "Let me check." })),
        { role: "user", content: "Please quote the FX3 body. Alternatives are welcome." },
      ], channel });
      assert.equal(changedEarlierDates.enquiry?.start, "2026-11-04", "an earlier date correction overrides the original request");
    }
    const conflictingBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are fine under £30 per day for the whole rental." },
    ], channel });
    assert(!conflictingBudget.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not recommend an alternative against a conflicting budget basis`);
    assert.match(conflictingBudget.reply, /per day.*per item.*full rental/i, `${channel} must clarify conflicting budget bases`);
    for (const restriction of ["Only if cheaper, please.", "But not the a7 III.", "Nothing over £30 please.", "They must have autofocus."]) {
      const sameMessageRestriction = await handleChat({ messages: [
        { role: "user", content: `Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome. ${restriction}` },
      ], channel });
      assert(!sameMessageRestriction.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not ignore a separate restriction sentence in the same message: ${restriction}`);
    }
    for (const restriction of ["Only if cheaper, please.", "But not the a7 III.", "They need to be cheaper.", "No a7 III please.", "Nothing over £30 please.", "No alternative above 30 pounds.", "Not more than £30."]) {
      const restrictedFollowup = await handleChat({ messages: [
        { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
        { role: "assistant", content: "I'll check the options." },
        { role: "user", content: restriction },
        { role: "user", content: "Those dates are correct." },
      ], channel });
      assert(!restrictedFollowup.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not bypass the follow-up restriction: ${restriction}`);
      if (/£|pounds/.test(restriction)) {
        assert.match(restrictedFollowup.reply, /per day.*per item.*full rental/i, `${channel} asks how the alternative budget applies`);
        const formatted = formatGafferEmailReply(restrictedFollowup.reply, restrictedFollowup.cards, restrictedFollowup.enquiry, undefined, restrictedFollowup.additionalAnswer, undefined, "FX3 quote", false);
        assert.match(formatted, /per day.*per item.*full rental/i, `${channel} preserves the budget question in the formatted email`);
      }
    }
    for (const restriction of ["They must be Canon.", "They must have autofocus.", "Only Canon please."]) {
      const restrictedFollowup = await handleChat({ messages: [
        { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
        { role: "assistant", content: "I'll check the options." },
        { role: "user", content: restriction },
        { role: "user", content: "Those dates are correct." },
      ], channel });
      assert(!restrictedFollowup.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must not offer alternatives that have not been checked against ${restriction}`);
    }
    for (const restriction of ["Nothing over £30 please.", "Only Canon please.", "Only if cheaper, please."]) {
      const restrictionBeforeConsent = await handleChat({ messages: [
        { role: "user", content: `Please quote one FX3 body for 3 November 2026, 10am to 6pm. ${restriction}` },
        { role: "assistant", content: "Would you like me to suggest alternatives?" },
        { role: "user", content: "Yes please." },
      ], channel });
      assert(!restrictionBeforeConsent.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must retain an earlier restriction when the renter agrees to alternatives: ${restriction}`);
      if (restriction.includes("£")) {
        assert(restrictionBeforeConsent.enquiry.alternativeBudgetNeedsBasis, `${channel} must ask what the earlier budget applies to`);
        assert.match(restrictionBeforeConsent.reply, /per day.*per item.*full rental/i);
      }
    }
    const reaffirmedConditionalBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are fine if they cost under £30." },
      { role: "assistant", content: "Would you like me to suggest alternatives?" },
      { role: "user", content: "Yes please." },
    ], channel });
    assert(!reaffirmedConditionalBudget.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must preserve a condition attached to the earlier consent when the renter says yes again`);
    const ambiguousBudgetReaffirmed = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £1 please." },
      { role: "user", content: "Alternatives are welcome." },
    ], channel });
    assert(!ambiguousBudgetReaffirmed.enquiry.requests.some(request => request.lines.some(line => line.alternative)), `${channel} must clarify an ambiguous limit even after later consent`);
    assert.match(ambiguousBudgetReaffirmed.reply, /per day.*per item.*full rental/i);
    const clarifiedBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £30 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per day." },
    ], channel });
    assert(!clarifiedBudget.enquiry?.requests.some(request => request.lines.some(line => line.alternative)), `${channel} still cannot offer an unverified budget match after clarification`);
    assert(!clarifiedBudget.enquiry?.alternativeBudgetNeedsBasis, `${channel} does not ask for a budget basis twice`);
    const clarifiedThenReaffirmed = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £1 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per day." },
      { role: "user", content: "Alternatives are welcome." },
    ], channel });
    assert.equal(clarifiedThenReaffirmed.cards.length, 0, `${channel} must not forget a clarified limit after later alternative consent`);
    assert.match(clarifiedThenReaffirmed.reply, /can’t confirm an alternative within that budget/i);
    const perItemBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £1 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Per item." },
      { role: "user", content: "Alternatives are welcome." },
    ], channel });
    assert.equal(perItemBudget.cards.length, 0, `${channel} must not bypass a clarified per-item limit`);
    const unrelatedRentalMention = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £30 please." },
      { role: "assistant", content: "Is your alternative budget per day, per item, or for the full rental?" },
      { role: "user", content: "Can you also arrange delivery for the rental?" },
    ], channel });
    assert(unrelatedRentalMention.enquiry.alternativeBudgetNeedsBasis, `${channel} must not treat an unrelated rental mention as a budget clarification`);
    assert.match(unrelatedRentalMention.reply, /per day.*per item.*full rental/i, `${channel} retains the unresolved budget question`);
    const revokedBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £30 please." },
      { role: "user", content: "Actually, no alternatives." },
    ], channel });
    assert(!revokedBudget.enquiry.alternativeBudgetNeedsBasis, `${channel} does not ask about alternatives after the renter declines them`);
    camera.quantityOwned = 1;
    const exactBudget = await handleChat({ messages: [
      { role: "user", content: "Please quote one FX3 body for 3 November 2026, 10am to 6pm. Alternatives are welcome." },
      { role: "user", content: "Nothing over £30 please." },
    ], channel });
    assert.equal(exactBudget.enquiry.requests[0].lines[0]?.listingId, cameraListing._id, `${channel} preserves the available exact-item quote`);
    assert(!exactBudget.enquiry.alternativeBudgetNeedsBasis, `${channel} does not ask about alternatives when the exact item is available`);
    camera.quantityOwned = 0;
  }
  a7BodyPool.quantityOwned = 0;
  result = await run(1, {
    subject: "FX 3", itemTypes: ["camera"], start: "2026-11-03", end: "2026-11-03",
    requests: [{ subject: a7GimbalBundle.title, itemType: "camera", quantity: 1, quantityIsListingUnits: true, allowAlternatives: true }],
  }, "Please quote one FX 3 camera body for 3 November 2026, camera only and no gimbal.");
  assert.equal(result.enquiry.requests[0].lines.length, 0, "if no body-only option is in stock, do not substitute an accessory bundle");
  assert(!result.email.includes("DJI RS3 Pro Gimbal"));
  camera.quantityOwned = cameraPoolQuantity;
  a7BodyPool.quantityOwned = 1;
  listings.splice(listings.indexOf(a7BodyAlternative), 1);
  const liveRemus = listing(LIVE_REMUS_45.title, unit("Remus 45mm pool", 1), LIVE_REMUS_45.pricing.daily, LIVE_REMUS_45.pricing.day3, "lens");
  liveRemus.slug = LIVE_REMUS_45.slug;
  liveRemus.pricing = { ...LIVE_REMUS_45.pricing };
  liveRemus.inventoryFacts = {
    ...LIVE_REMUS_45.inventoryFacts,
    contents: [...LIVE_REMUS_45.inventoryFacts.contents],
    optionalContents: [...LIVE_REMUS_45.inventoryFacts.optionalContents],
  };
  listings.push(liveRemus);
  result = await run(1, {
    subject: "Blazar Remus 45mm", itemTypes: ["lens"], start: "2026-11-03", end: "2026-11-03",
    pickupTime: undefined, returnTime: undefined, requests: [],
  }, "Please quote one Blazar Remus 45mm lens for 3 November 2026.");
  assert.equal(result.enquiry.requests[0].subject, "Blazar Remus 45mm", "a specific Remus lens must survive when the model omits structured requests");
  assert.equal(result.enquiry.requests[0].fulfilled, 1);
  assert.equal(result.enquiry.requests[0].lines[0].listingId, liveRemus._id);
  assert.equal(result.enquiry.total, 37);
  assert(result.email.includes("Blazar Remus 45mm"));
  listings.splice(listings.indexOf(liveRemus), 1);
  listings.splice(listings.indexOf(liveBodyQuote), 1);
  result = await run(1, { requests: [{ subject: "Sony FX3 camera body", itemType: "camera", quantity: 1 }] },
    "Please quote one Sony FX3 camera body for 20 November 2030, pickup at 10am and return at 6pm.");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "an available requested FX3 must beat a cheaper a7 III kit");
  assert(!result.email.includes("Sony a7 III"));
  assert(!result.email.includes("DJI RS3 Pro Gimbal"));
  listings.splice(listings.indexOf(a7GimbalBundle), 1);
  const unwantedBundle = listing("Sony FX3 with lens and DJI RS3 Pro Gimbal", camera, 10, 8, "camera-body");
  unwantedBundle.specs = { includesLens: true };
  listings.push(unwantedBundle);
  result = await run(1, { requests: [{ subject: "FX 3", itemType: "camera", quantity: 1 }] });
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "an exact camera-only request must prefer the body even if a lens/gimbal package is cheaper");
  listings.splice(listings.indexOf(unwantedBundle), 1);
  const pair = listing("Two Sony FX3 Bodies", camera, 90, 75, "camera-body");
  pair.components[0].qty = 2; pair.inventoryFacts.contents = ["2 × Sony FX3", "2 × Lexar CFexpress cards"];
  listings.push(pair);
  result = await run(1, { requests: [{ subject: "Sony FX 3 camera body", itemType: "camera", quantity: 1 }] });
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "one body should prefer a single-body offer over a two-camera package");
  result = await run(2, { requests: [{ subject: "Sony FX3 camera bodies", itemType: "camera", quantity: 2 }] });
  assert.equal(result.enquiry.complete, true);
  assert.equal(result.enquiry.requests[0].lines[0].listingId, pair._id);
  assert.equal(result.enquiry.requests[0].lines[0].quantity, 1, "one advertised package contains two verified camera bodies");
  assert.equal(result.enquiry.requests[0].lines[0].providedUnits, 2);
  assert.equal(result.enquiry.total, 243, "the quote prices one whole package using the current rounded three-day rate, not two packages");
  const fx30 = listing("Sony FX30 Body", unit("FX30 pool", 2), 20, 15, "camera-body");
  listings.push(fx30);
  result = await run(1, { requests: [{ subject: "Sony FX 3 camera body", itemType: "camera", quantity: 1 }] }, overnightEmail);
  assert.equal(result.enquiry.days, 1, "the exact production overnight enquiry must bill one day");
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "FX3 cannot exactly match FX30 even when FX30 is cheaper");
  assert.equal(result.enquiry.total, 60);
  result = await run(1, { requests: [{ subject: "Sony fx 3 camera body", itemType: "camera", quantity: 1 }] }, overnightEmail);
  assert.equal(result.enquiry.requests[0].lines[0].listingId, cameraListing._id, "spaced FX 3 names preserve the same model boundary");
  for (const itemType of ["lens", "light", "tripod", "gimbal", "monitor", "nd-filter", "battery", "slider", "drone", "accessory", "recorder", "speaker", "dj-deck", "mixer", "headphones", "projector", "boom-mic"]) {
    const equipment = listing(`Zephyr ${itemType}`, unit(`Pool ${itemType}`, 2), 25, 20, itemType);
    listings.push(equipment);
    result = await run(2, { requests: [{ subject: equipment.title, itemType, quantity: 2 }] });
    assert.equal(result.enquiry.complete, true, `${itemType} quantities must use the same physical-stock checks`);
    assert.equal(result.enquiry.total, 136, `${itemType} must apply the exact 10% total discount before the final pound ceiling`);
  }
  result = await run(4, { requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }] });
  assert.equal(result.enquiry.complete, true, "all four distinct owned microphone kits must satisfy a generic four-kit request");
  assert.equal(result.enquiry.requests[0].fulfilled, 4);
  assert.equal(result.enquiry.total, 212, "the complete mixed-brand basket applies each listing's total discount before final whole-pound rounding");
  assert(result.email.includes("Total gear hire: £212.00 for 3 days"), "the concise email shows the exact mixed-kit total once");
  assert(result.enquiry.requests[0].lines.some(line => line.title === b.title), "the exact owner-listed DJI Mic Wireless offer counts as one complete kit despite its two lavaliers");
  assert(result.enquiry.requests[0].lines.some(line => line.title === c.title && !line.alternative), "a generic four-kit request should include Mic 2 as another matching kit, not a substitution");
  assert.equal(result.enquiry.requests[0].lines.reduce((sum, line) => sum + (line.providedUnits ?? line.quantity), 0), 4, "the confirmed total must sum owner-reviewed complete kit units, not microphone components");
  const liveMicOffers = [a, duplicate, b, c];
  const savedDailyPrices = liveMicOffers.map(item => item.pricing.daily);
  a.pricing.daily = 26; duplicate.pricing.daily = 26; b.pricing.daily = 15; c.pricing.daily = 22;
  result = await run(4, {
    start: "2026-11-20", end: "2026-11-20", pickupTime: "10:00", returnTime: "18:00",
    requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }],
  }, "Please quote four complete wireless microphone kits for 20 November 2026, pickup at 10am and return at 6pm.");
  assert.equal(result.enquiry.days, 1, "the live four-kit example is an eight-hour rental day");
  assert.equal(result.enquiry.stockVerified, true);
  assert.equal(result.enquiry.complete, true);
  assert.equal(result.enquiry.total, 89, "one first-gen DJI (£15), one Mic 2 (£22) and two Rode PRO kits (£26 each) quote at £89 gear hire");
  assert.equal(result.enquiry.requests[0].lines.reduce((sum, line) => sum + (line.providedUnits ?? line.quantity), 0), 4);
  liveMicOffers.forEach((item, index) => { item.pricing.daily = savedDailyPrices[index]; });
  result = await run(4, { pickupTime: undefined, returnTime: undefined, requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }] }, "Please quote four wireless microphone kits for 20 November 2030.", "chat");
  assert.equal(result.enquiry.complete, true, "Gaffer chat quotes must also verify date-only quantities against one shared time window");
  assert.equal(result.enquiry.availabilityWindow.suggested, true);
  assert(result.reply.includes(`A possible window is pickup at ${result.enquiry.availabilityWindow.pickupTime} and return at ${result.enquiry.availabilityWindow.returnTime}`));
  assert(!/available on 20 November|times are available/i.test(result.reply));
  finalReadFailures = 1;
  result = await run(4, { pickupTime: undefined, returnTime: undefined, requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }] }, "Please quote four wireless microphone kits for 20 November 2030.", "chat");
  assert.equal(finalReadFailures, 0, "one transient failure in the authoritative shared-window check is retried");
  assert.equal(result.enquiry.complete, true, "a successful retry confirms the exact mixed-brand quantity");
  assert.equal(result.enquiry.requests[0].fulfilled, 4);
  intent = {intent:"availability",subject:"Rode Mic Pro",itemTypes:["wireless-mic"],cameraModel:"",pricePref:"any",start:"2030-11-20",end:"2030-11-23",pickupTime:"10:00",returnTime:"10:00",requests:[{subject:"Rode Mic Pro",itemType:"wireless-mic",quantity:1}]};
  const oldSameListing = {listingId:a._id,title:a.title,start:"2030-11-17",end:"2030-11-18",pickupTime:"10:00",returnTime:"18:00",qty:3};
  const distinctPeriod = await handleChat({channel:"chat",cart:[oldSameListing],messages:[{role:"user",content:"Quote one Rode Mic Pro, 20 November 2030 at 10am to 23 November 2030 at 10am."}]});
  assert.equal(distinctPeriod.enquiry?.requests[0].fulfilled,1,"A different unavailable period of the same listing cannot erase a checked proposal");
  assert(distinctPeriod.enquiry?.requests[0].lines.some(line=>line.listingId===a._id));
  finalRace = true;
  result = await run();
  assert.equal(result.enquiry.stockVerified, false, "the final combined snapshot catches a booking arriving during planning");
  assert.equal(result.enquiry.total, null);
  assert.equal(result.enquiry.requests[0].fulfilled, 2, "the final check keeps the two alternative kits that still pass");
  assert(result.enquiry.requests[0].lines.every(x => x.listingId !== a._id), "the raced-out Rode set is removed from the confirmed proposal");
  assert(result.cards.some(x => x.item.listingId === a._id && x.item.available === false && x.item.availableUnits === 0),
    "An explicit conflict in the final stock snapshot is different from an unavailable stock service");
  assert(result.email.includes("final stock check"));
  assert(result.email.includes("2 of the 4 requested Rode Mic Pro"), "the final check's exact surviving quantity must be stated");
  assert(!result.email.includes("Full requested quantity covered"));
  finalRace = false; stockFailure = true;
  for (const channel of ["chat", "email"]) {
    const undatedOutage = await run(1, { start: undefined, end: undefined, pickupTime: undefined, returnTime: undefined }, "Can I rent a Rode Mic Pro?", channel);
    assert(!/\b(?:is|are) available\b/i.test(channel === "chat" ? undatedOutage.reply : undatedOutage.email), `${channel} must not promise stock without dates`);
    assert.match(channel === "chat" ? undatedOutage.reply : undatedOutage.email, /dates?/i, `${channel} should ask for dates before checking stock`);
    const timedOutage = await run(1, {}, "Can I rent a Rode Mic Pro from 20 to 23 November 2030, pickup 10am and return 10am?", channel);
    const answer = channel === "chat" ? timedOutage.reply : timedOutage.email;
    assert(!/\b(?:is|are) (?:not )?available\b/i.test(answer), `${channel} must not claim availability or unavailability during a stock outage: ${answer}`);
    assert.match(answer, /couldn.t verify|could not verify|can.t confirm|cannot confirm/i, `${channel} should explain stock is unknown: ${answer}`);
  }
  result = await run(1);
  assert.equal(result.enquiry.complete, false, "stock outages must still produce an honest email reply");
  assert.equal(result.enquiry.total, null);
  assert(result.cards.every(x => x.item.available === null));
  assert(result.email.includes("couldn't verify stock"));
  const mixedReply = formatGafferEmailReply("", [], {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", estimated: false, timed: true,
    days: 1, stockVerified: true, requirementsComplete: true, complete: false, total: 47,
    requests: [
      { subject: "FX3", quantity: 1, fulfilled: 1, lines: [{ listingId: "camera", title: "Sony FX3 Body", slug: "sony-fx3-body", quantity: 1, total: 47 }] },
      { subject: "Rode Wireless Mic Pro set", quantity: 1, fulfilled: null, availabilityIssue: "stock_check_failed", lines: [] },
    ],
  });
  assert(mixedReply.includes("I can supply 1 × FX3."), "email must preserve the verified camera quantity");
  assert(mixedReply.includes("couldn't verify stock for 1 × Rode Wireless Mic Pro"), "email must name the item whose stock check failed");
  assert(mixedReply.includes("Confirmed gear hire: £47"), "partial verified quotes must price only confirmed gear");
  assert.match(mixedReply, /recheck the same rental times/i, "a stock lookup failure must preserve the customer's requested dates and times");
  assert.match(mixedReply, /20 November 2030, with pickup at 10:00 and return at 18:00/i, "the email repeats the existing window so the renter can confirm it without re-entering it");
  assert.doesNotMatch(mixedReply, /try a different time/i, "a stock lookup failure does not establish a timing conflict");
  stockFailure = false;
  const retrySameTimes = await handleChat({ channel: "email", messages: [
    { role: "user", content: "Can I rent a Rode Mic Pro from 20 to 23 November 2030, pickup 10am and return 10am?" },
    { role: "assistant", content: "I couldn't verify stock for the Rode Mic Pro. Reply if you'd like me to recheck the same rental times." },
    { role: "user", content: "Yes, please recheck the same rental times." },
  ] });
  assert(retrySameTimes.enquiry?.stockVerified, "a reply asking to recheck must invoke the restored live-stock path");
  assert.deepEqual(
    [retrySameTimes.enquiry.start, retrySameTimes.enquiry.end, retrySameTimes.enquiry.pickupTime, retrySameTimes.enquiry.returnTime],
    ["2030-11-20", "2030-11-23", "10:00", "10:00"],
    "a stock retry preserves the earlier dates and times",
  );
  const reviewNote = formatGafferEmailReply("", [], {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", estimated: false, timed: true,
    days: 1, stockVerified: true, requirementsComplete: true, complete: true, total: 22,
    requests: [{ subject: "DJI Mic 2", quantity: 1, fulfilled: 1, lines: [{
      listingId: "mic2", title: "DJI Mic 2 Wireless Kit", slug: "dji-mic-2", quantity: 1, total: 22,
      inventoryReviewRequired: true, verifiedContents: ["1 × DJI Mic 2 wireless", "2x transmitter", "1x receiver", "1x charging case"],
    }] }],
  });
  assert(reviewNote.includes("DJI Mic 2 Wireless Kit includes two transmitters, one receiver, and one charging case"), "quotes must list the exact verified kit contents");
  assert(reviewNote.includes("I can't yet confirm the other listed accessories"), "quotes must not imply unreviewed seller extras are included");
  const unresolved = gafferEmailQuoteIntro({
    start: "2030-11-20", end: "2030-11-20", estimated: false, timed: true, stockVerified: false,
    requirementsComplete: true, complete: false, total: null, availabilityIssue: "stock_check_failed",
    requests: [
      { subject: "DJI Mic 1 set", quantity: 1, fulfilled: null, lines: [] },
      { subject: "Rode Wireless Mic Pro kits", quantity: 2, fulfilled: null, lines: [] },
    ],
  });
  assert(unresolved.includes("1 × DJI Mic 1 set"), "failed stock responses must name the exact DJI quantity requested");
  assert(unresolved.includes("2 × Rode Wireless Mic Pro kits"), "failed stock responses must name every requested item and quantity");
  assert(/no quantity is confirmed/i.test(unresolved), "a failed read must not claim the item is unavailable");
  assert(!unresolved.includes("full quantity"), "the broad full-quantity fallback must be removed");
  const conciseChatQuote = gafferEmailQuoteIntro({
    start: "2026-11-03", end: "2026-11-03", pickupTime: "10:00", returnTime: "18:00", estimated: false, timed: false,
    stockVerified: true, availabilityWindow: { pickupTime: "10:00", returnTime: "18:00", suggested: true },
    requirementsComplete: true, complete: true, total: 47, days: 1,
    requests: [{ subject: "fx3", displaySubject: "Sony FX3 camera body", quantity: 1, fulfilled: 1, lines: [] }],
  });
  assert(conciseChatQuote.includes("I can quote Sony FX3 camera body for 3 November 2026."));
  assert(conciseChatQuote.includes("Indicative gear hire is £47.00 for 1 rental day."));
  assert(conciseChatQuote.includes("A possible window is pickup at 10:00 and return at 18:00."));
  assert(conciseChatQuote.includes("I'll confirm availability once you confirm those times."));
  assert(!conciseChatQuote.includes("available on"), "date-only chat must not present suggested times as confirmed availability");
  assert(!conciseChatQuote.includes("1 of 1"), "the chat summary should avoid repeating the same quantity in two formats");
  const conciseDateOnlyEmail = formatGafferEmailReply("", [], {
    start: "2026-11-03", end: "2026-11-03", estimated: false, timed: false, stockVerified: true,
    availabilityWindow: { pickupTime: "09:00", returnTime: "22:00", suggested: true },
    requirementsComplete: true, complete: true, total: 47, days: 1,
    requests: [{ subject: "FX 3", displaySubject: "Sony FX3 camera body", quantity: 1, fulfilled: 1,
      lines: [{ listingId: "fx3", title: "Sony FX3 Body Kit with Cage and 320GB CFexpress Card",
        displayTitle: "Sony FX3 Body Kit with Cage and 320GB CFexpress Card", slug: "sony-fx3", quantity: 1,
        perDay: 47, total: 47, alternative: false }] }],
  }, undefined, undefined, "Alex", "FX3 rental, 3 November 2026. Camera body only, no lens or gimbal.");
  assert(conciseDateOnlyEmail.includes("would be £47.00 for the day on 3 November 2026"));
  assert(conciseDateOnlyEmail.includes("A possible window is pickup at 09:00 and return at 22:00"));
  assert(conciseDateOnlyEmail.includes("I’ll confirm availability once you tell me those times suit."));
  assert(!conciseDateOnlyEmail.endsWith("DB Cinema Rentals Team"), "date-only quote formatting leaves the sign-off to the shared sender");
  assert(!/Sony a7 III|gimbal|Multi-day rates per unit|\b(?:3|7|14|30)\+ days\b|deposit|What dates/.test(conciseDateOnlyEmail), "a body-only date quote must stay focused and not repeat questions or upsell");
  const emailWithExtraAnswer = formatGafferEmailReply("This generated quote intro is replaced by the grounded email summary.", [], {
    start: "2026-11-03", end: "2026-11-03", pickupTime: "10:00", returnTime: "18:00", estimated: false, timed: true,
    stockVerified: true, requirementsComplete: true, complete: true, total: 47, days: 1,
    requests: [{ subject: "FX3", displaySubject: "Sony FX3 camera body", quantity: 1, fulfilled: 1,
      lines: [{ listingId: "camera", title: "Sony FX3 Body", slug: "sony-fx3-body", quantity: 1, total: 47, alternative: false }] }],
  }, undefined, "We're based in Trafalgar Square, and collection is available from our London studio.", undefined, "Where are you based?");
  assert(emailWithExtraAnswer.includes("In-person collection is in Trafalgar Square"), "the verified answer to the customer's extra question must survive quote formatting");
  assert(!emailWithExtraAnswer.includes("This generated quote intro"), "the generated quote prose must not duplicate the grounded quote");
  assert(emailWithExtraAnswer.includes("£47.00 for the day"));
  assert(!emailWithExtraAnswer.endsWith("DB Cinema Rentals Team"), "additional answers leave the sign-off to the shared sender");
  const personalizedReply = formatGafferEmailReply("", [], undefined, undefined, undefined, "Amira Patel");
  assert(personalizedReply.startsWith("Hi Amira,"), "the email should use a verified sender display name without repeating their full address");
  const voiceReply = formatGafferEmailReply("Here is your quote.", [], undefined, undefined, undefined, "Amira Patel", undefined, undefined, undefined, false);
  assert(!/^Hi\b/i.test(voiceReply), "the voice sender supplies its own greeting, so the formatted answer must not repeat it");
  assert(!personalizedReply.endsWith("DB Cinema Rentals Team"), "personalized replies leave the sign-off to the shared sender");
  const ungroundedFx3Email = formatGafferEmailReply(
    "I’ve listed a provisional gear quote for your dates. What are your pickup and return times? Those determine the billed duration and let me check the required quantities.\nYour rental enquiry: 2026-11-03 to 2026-11-03.\nIndicative proposal — combined availability unconfirmed.\nRequested: 1 × fx 3. Quantity not yet confirmed.\n1 × Sony a7 III, 24–70mm GM Lens and DJI RS3 Pro Gimbal [PROPOSED ALTERNATIVE — please confirm]: £45.00 for the period.\nMulti-day rates per unit: 1+ days £45.00/day · 3+ days £36.67/day.",
    [{ item: { listingId: "wrong-bundle", slug: "sony-a7iii-bundle", title: "Sony a7 III, 24–70mm GM Lens and DJI RS3 Pro Gimbal", perDay: 45, availableUnits: 1 } }],
    undefined,
    undefined,
    undefined,
    "Daniel",
    "Please quote one FX 3 camera only for 3 November 2026.",
  );
  assert(ungroundedFx3Email.includes("Hi Daniel,"));
  assert(ungroundedFx3Email.includes("request for the FX3"));
  assert(ungroundedFx3Email.includes("What pickup and return times should I check for that date?"));
  assert(!ungroundedFx3Email.includes("Sony a7 III") && !ungroundedFx3Email.includes("DJI RS3 Pro Gimbal"), "an unstructured quote cannot substitute another camera or package");
  assert(!ungroundedFx3Email.includes("£45") && !ungroundedFx3Email.includes("Multi-day rates per unit"), "an unstructured email cannot send unverified pricing or a rate ladder");
  assert(!ungroundedFx3Email.endsWith("DB Cinema Rentals Team"), "unverified quotes also use the shared sender footer");
  const mismatchedStructuredFx3Quote = {
    start: "2026-11-03", end: "2026-11-03", days: 1, timed: false, estimated: false,
    stockVerified: false, requirementsComplete: true, complete: false, total: 45,
    requests: [{ subject: "FX3 camera body only", displaySubject: "Sony FX3 camera body", quantity: 1, fulfilled: 0,
      lines: [{ listingId: "wrong-bundle", title: "Sony a7 III, 24–70mm GM Lens and DJI RS3 Pro Gimbal", slug: "sony-a7iii-bundle", quantity: 1, total: 45, alternative: true }] }],
  };
  const fx3EmailContext = "FX3 rental, 3 November 2026\nCamera only, no lens or gimbal.";
  assert.equal(hasSpecificModelQuoteMismatch(fx3EmailContext, mismatchedStructuredFx3Quote), true);
  const cameraAndLensQuote = { ...mismatchedStructuredFx3Quote, requests: [
    { subject: "Sony FX3 camera", displaySubject: "Sony FX3 camera", quantity: 1, fulfilled: 1, lines: [{ listingId: "fx3", title: "Sony FX3 camera body", slug: "fx3", quantity: 1, total: 90, alternative: false }] },
    { subject: "Sony 24-70mm lens", displaySubject: "Sony 24-70mm lens", quantity: 1, fulfilled: 1, lines: [{ listingId: "lens", title: "Sony 24-70mm f/2.8 lens", slug: "lens", quantity: 1, total: 40, alternative: false }] },
  ] };
  assert.equal(hasSpecificModelQuoteMismatch("Please quote one FX3 and a 24-70mm lens", cameraAndLensQuote), false, "a separately requested lens must not be required to contain the camera model");
  const mixedQuoteReply = formatGafferEmailReply("", [], { ...cameraAndLensQuote, complete: true, stockVerified: true, timed: true, total: 130 }, "https://dbcinemarentals.com/cart/quote/test", undefined, "Daniel", "Please quote one FX3 and a 24-70mm lens");
  assert.match(mixedQuoteReply, /Sony FX3/);
  assert.match(mixedQuoteReply, /24-70mm/);
  assert.match(mixedQuoteReply, /cart\/quote\/test/);
  assert.doesNotMatch(mixedQuoteReply, /couldn't verify an exact match/);
  const alteredQuote = (lensSubject, lensTitle) => ({ ...cameraAndLensQuote, requests: [cameraAndLensQuote.requests[0], { ...cameraAndLensQuote.requests[1], subject: lensSubject, displaySubject: lensSubject, lines: [{ ...cameraAndLensQuote.requests[1].lines[0], title: lensTitle }] }] });
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm lens", alteredQuote("24–70mm lens", "Sony 24-70mm lens")), false, "dash variants describe the same focal range");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm", alteredQuote("24–70mm", "Sony 24-70mm lens")), false, "the named focal length is sufficient when the planner omits the word lens");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm lens", alteredQuote("24–70mm lens", "Sony 70-200mm lens")), true, "a different focal range must not pass as the requested lens");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm E-mount lens", alteredQuote("24–70mm E-mount lens", "24–70mm RF-mount lens")), true, "a different explicit mount must not pass");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and Sony 24–70mm lens", alteredQuote("Sony 24–70mm lens", "Canon 24–70mm lens")), true, "a different explicitly requested lens brand must not pass");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm f/2.8 lens", alteredQuote("24–70mm f/2.8 lens", "24–70mm f4 lens")), true, "a different explicitly requested aperture must not pass");
  assert.equal(hasSpecificModelQuoteMismatch("Please quote the Sony 24–70mm f/2.8 lens", { ...cameraAndLensQuote, requests: [alteredQuote("Sony 24–70mm f/2.8 lens", "Sony 24–70mm f4 lens").requests[1]] }), true, "a lens-only request must not silently switch aperture just because no camera model was named");
  const lensOnly = (requested, offered) => ({ ...cameraAndLensQuote, requests: [alteredQuote(requested, offered).requests[1]] });
  const scopedLensHistory = [{ role: "user", content: "Please quote the Sony 24-70mm lens. Alternatives are welcome only for the Sony 24-70mm lens." }, { role: "user", content: "3 November please." }];
  const lensSubstitution = lensOnly("Sony 24-70mm lens", "Sony 28-70mm lens");
  lensSubstitution.requests[0].lines[0].alternative = true;
  assert.equal(hasSpecificModelQuoteMismatch(scopedLensHistory.map(message => message.content).join("\n"), lensSubstitution, true, scopedLensHistory), false, "email allows a clearly labelled lens substitute when the original lens was explicitly scoped");
  const wrongScopeHistory = [{ role: "user", content: "Please quote the Sony 24-70mm lens. Alternatives are welcome only for the Sony 70-200mm lens." }];
  assert.equal(hasSpecificModelQuoteMismatch(wrongScopeHistory[0].content, lensSubstitution, true, wrongScopeHistory), true, "email still blocks a lens substitute authorised for a different focal length");
  assert.equal(hasSpecificModelQuoteMismatch("Sony 24–70mm f/2.8 lens", lensOnly("Sony 24–70mm f/2.8 lens", "Sony 24–70mm f/2.8 lens")), false, "a matching lens-only quote remains deliverable");
  assert.equal(hasSpecificModelQuoteMismatch("Sony 24–70mm E-mount lens", lensOnly("Sony 24–70mm E-mount lens", "Canon 24–70mm RF-mount lens")), true, "a lens-only quote cannot silently change mount or brand");
  assert.equal(hasSpecificModelQuoteMismatch("Sony 24–70mm lens", lensOnly("Sony 24–70mm lens", "Sony 70–200mm lens")), true, "a lens-only quote cannot silently change focal range");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm f/2.8 lens", alteredQuote("24–70mm f/2.8 lens", "24–70mm f2.8 lens")), false, "equivalent aperture notation must match");
  assert.equal(hasSpecificModelQuoteMismatch("FX3 and 24–70mm lens", { ...cameraAndLensQuote, requests: [{ ...cameraAndLensQuote.requests[0], lines: [{ ...cameraAndLensQuote.requests[0].lines[0], title: "Sony FX6 camera" }] }, cameraAndLensQuote.requests[1]] }), true, "a second lens line must not weaken exact camera matching");
  for (const timed of [false, true]) {
    const renterText = `Please quote one Sony FX3 and 24–70mm lens from 29 November to 2 December 2026${timed ? ", pickup at 10am and return at 10am" : ""}.`;
    const actualQuote = await run(1, { subject: "Sony FX3 and 24–70mm lens", itemTypes: ["camera-body", "lens"], start: "2026-11-29", end: "2026-12-02", pickupTime: timed ? "10:00" : undefined, returnTime: timed ? "10:00" : undefined, requests: [{ subject: "Sony FX3", itemType: "camera-body", quantity: 1 }, { subject: "24–70mm lens", itemType: "lens", quantity: 1 }] }, renterText);
    assert.equal(hasSpecificModelQuoteMismatch(renterText, actualQuote.enquiry), false, `the real mixed-item planner should not reject a correct ${timed ? "timed" : "date-only"} quote`);
    assert.doesNotMatch(actualQuote.email, /couldn't verify an exact match/);
    assert.match(actualQuote.email, /24.70mm/i);
  }
  assert.equal(hasSpecificModelQuoteMismatch(fx3EmailContext, { ...mismatchedStructuredFx3Quote, requests: [{ ...mismatchedStructuredFx3Quote.requests[0], subject: "Sony a7 III camera body", displaySubject: "Sony a7 III camera body", lines: [] }] }), true,
    "a wrong-model request must also be stopped when the planner returned no item lines");
  const mismatchedStructuredFx3Email = formatGafferEmailReply("A different camera may work.", [], mismatchedStructuredFx3Quote,
    undefined, undefined, "Daniel", fx3EmailContext);
  assert(mismatchedStructuredFx3Email.includes("request for the FX3"));
  assert(mismatchedStructuredFx3Email.includes("I won't send a different camera or bundle."));
  assert(!mismatchedStructuredFx3Email.includes("Sony a7 III") && !mismatchedStructuredFx3Email.includes("£45"), "a structured but mismatched quote must be stopped at the outbound email boundary");
  stockFailure = false;
  b.minimumRentalDays = 2;
  const partialMinimumPeriod = await run(4, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    itemTypes: ["wireless-mic"],
    requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }],
  }, "Please quote four wireless microphone kits for 20 November 2030, pickup at 10am and return at 6pm.", "email");
  assert.equal(partialMinimumPeriod.enquiry.requests[0].fulfilled, 3, "a one-day minimum mismatch must not inflate the confirmed mic-kit quantity");
  assert.equal(partialMinimumPeriod.enquiry.requests[0].minimumRentalOffer?.title, b.title, "the one remaining owner-listed DJI kit should be surfaced as a two-day option");
  assert.equal(partialMinimumPeriod.enquiry.complete, false);
  assert(partialMinimumPeriod.email.includes("3 of 4 wireless microphone kits"), "email must make the confirmed quantity and shortfall explicit");
  assert(partialMinimumPeriod.email.includes("2-day minimum"));
  assert.equal(partialMinimumPeriod.enquiry.requests[0].minimumRentalOffer.availability, "available");
  assert.equal(partialMinimumPeriod.enquiry.requests[0].minimumRentalOffer.end, "2030-11-21");
  assert.equal(partialMinimumPeriod.enquiry.requests[0].minimumRentalOffer.providedUnits, 1);
  assert.equal(partialMinimumPeriod.enquiry.requests[0].minimumRentalOffer.total, 24);
  assert(partialMinimumPeriod.email.includes("available with return at 18:00 on 21 November 2030"));
  assert(partialMinimumPeriod.email.includes(`Together, gear hire would be £${(partialMinimumPeriod.enquiry.total + 24).toFixed(2)}`));
  const memberMinimum = structuredClone(partialMinimumPeriod.enquiry);
  memberMinimum.memberBenefit = {label:'Encore II',saving:1,total:memberMinimum.total-1};
  assert.match(gafferEmailQuoteIntro(memberMinimum),/Together, gear hire before membership savings would be.*Checkout confirms any eligible saving/i,'The full combined amount is not presented as a discounted member quote');
  assert(stockQueries.some(call => call.name === "availability.forCart" && call.args.items.some(item => item.listingId === b._id && item.end > item.start) && call.args.items.some(item => item.listingId !== b._id)), "the longer option must be checked alongside the original basket");
  const minimumBasket = minimumRentalBasketLines(partialMinimumPeriod.enquiry);
  assert.equal(minimumBasket.length, partialMinimumPeriod.enquiry.requests[0].lines.reduce((sum, line) => sum + line.quantity, 0) + 1);
  assert.equal(minimumBasket.find(line => line.listingId === b._id).end, Date.parse("2030-11-21T00:00:00Z"));
  assert.equal(minimumBasket.find(line => line.listingId === b._id).returnTime, "18:00");
  assert(minimumBasket.filter(line => line.listingId !== b._id).every(line => line.end === Date.parse("2030-11-20T00:00:00Z")), "the original items retain the customer's requested return");
  const linkEmail = formatGafferEmailReply(partialMinimumPeriod.reply, partialMinimumPeriod.cards, partialMinimumPeriod.enquiry, "https://dbcinemarentals.com/cart/quote/example", undefined, "Daniel", "Four wireless microphone kits on 20 November 2030, 10am to 6pm");
  assert(linkEmail.includes("Review this option and its later return"));
  const unconfirmedBasket = structuredClone(partialMinimumPeriod.enquiry);
  unconfirmedBasket.requests[0].minimumRentalOffer.availability = "unverified";
  assert.equal(minimumRentalBasketLines(unconfirmedBasket), null, "unverified suggestions must never create a full proposed basket");
  const alternativeBasket = structuredClone(partialMinimumPeriod.enquiry);
  alternativeBasket.requests[0].minimumRentalOffer.alternative = true;
  assert.equal(minimumRentalBasketLines(alternativeBasket), null, "unaccepted substitutions must not be added to a proposed full basket");
  assert(partialMinimumPeriod.email.includes("Would that later return work for you?"));
  assert(partialMinimumPeriod.email.includes("Gear hire for the confirmed items is"), "the one-day total must cover only confirmed kits");
  const partialMinimumChat = await run(4, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    itemTypes: ["wireless-mic"],
    requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }],
  }, "Please quote four wireless microphone kits for 20 November 2030, pickup at 10am and return at 6pm.", "chat");
  assert(partialMinimumChat.reply.includes("3 of 4 wireless microphone kits"), "chat must explain the partial confirmed count");
  assert(partialMinimumChat.reply.includes("2-day minimum"), "chat must surface the checked minimum-period option");
  assert(partialMinimumChat.reply.includes("available with return at 18:00 on 21 November 2030"));
  const priorMic2Facts = structuredClone(c.inventoryFacts);
  c.inventoryFacts = { owned: true, reviewRequired: true, contents: ["1 × DJI Mic 2 wireless", "2x transmitter", "1x receiver", "1x charging case"] };
  const reviewedMicReply = await run(4, { start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", itemTypes: ["wireless-mic"], requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }] }, "Four wireless microphone kits, 20 November 2030 10am to 6pm", "email");
  assert(reviewedMicReply.email.includes("two transmitters, one receiver, and one charging case"));
  assert(reviewedMicReply.email.includes("I can't yet confirm the other listed accessories"));
  assert(!reviewedMicReply.email.includes("included contents of DJI Mic 2 Wireless Kit with Two Transmitters still need a manual check"));
  assert(!reviewedMicReply.email.includes("Owner-confirmed contents:"), "do not repeat the same packing details below the checked minimum-period option");
  assert(!reviewedMicReply.email.includes("Confirmed gear hire:"), "the confirmed total is already stated in the opening quote");
  c.inventoryFacts = priorMic2Facts;
  const minimumPeriod = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    itemTypes: ["wireless-mic"],
    requests: [{ subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 1 }],
  }, "Please quote one DJI Mic 1 set for 20 November 2030, pickup at 10am and return at 6pm.", "email");
  assert.equal(minimumPeriod.enquiry.requests[0].fulfilled, 0);
  assert.equal(minimumPeriod.enquiry.requests[0].minimumRentalOffer?.minimumDays, 2);
  assert.equal(minimumPeriod.enquiry.stockVerified, false, "a one-day stock check cannot confirm a listing with a two-day minimum");
  assert.equal(minimumPeriod.enquiry.total, null, "the minimum-period estimate is not counted as a quote for the requested one-day period");
  assert(minimumPeriod.email.includes("2-day minimum"));
  assert.equal(minimumPeriod.enquiry.requests[0].minimumRentalOffer.availability, "available");
  assert(minimumPeriod.email.includes("available with return at 18:00 on 21 November 2030"));
  assert(minimumPeriod.email.includes("Would that later return work for you?"));
  assert(stockQueries.some(call => call.name === "availability.forListing" && call.args.listingId === b._id && call.args.end > call.args.start), "only a valid longer window is checked for the minimum-period item");
  const minimumChat = await run(1, {
    start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00",
    itemTypes: ["wireless-mic"], requests: [{ subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 1 }],
  }, "Please quote one DJI Mic 1 set for 20 November 2030, pickup at 10am and return at 6pm.", "chat");
  assert(minimumChat.reply.includes("2-day minimum"), "chat and email must explain the same minimum period");
  assert(!minimumChat.reply.includes("couldn't find"), "a minimum-period mismatch is not a stock denial");
  const dateOnlyMinimum = await run(1, { start: "2030-11-20", end: "2030-11-20", pickupTime: undefined, returnTime: undefined, itemTypes: ["wireless-mic"], requests: [{ subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 1 }] }, "DJI Mic 1 on 20 November 2030", "email");
  assert.equal(dateOnlyMinimum.enquiry.requests[0].minimumRentalOffer.availability, "unverified");
  assert(!dateOnlyMinimum.email.includes("It's available with return"));
  assert(dateOnlyMinimum.email.includes("pickup and return times"));
  minimumStockMode = "unavailable";
  const unavailableMinimum = await run(1, { start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", itemTypes: ["wireless-mic"], requests: [{ subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 1 }] }, "DJI Mic 1, 20 November 2030 10am to 6pm", "email");
  assert.equal(unavailableMinimum.enquiry.requests[0].minimumRentalOffer.availability, "unavailable");
  assert(unavailableMinimum.email.includes("isn't available"));
  assert(!unavailableMinimum.email.includes("It's available with return"));
  minimumStockMode = "failure";
  const failedMinimum = await run(1, { start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", itemTypes: ["wireless-mic"], requests: [{ subject: "DJI Mic 1", itemType: "wireless-mic", quantity: 1 }] }, "DJI Mic 1, 20 November 2030 10am to 6pm", "email");
  assert.equal(failedMinimum.enquiry.requests[0].minimumRentalOffer.availability, "unverified");
  assert(failedMinimum.email.includes("couldn't confirm stock"));
  assert(!failedMinimum.email.includes("isn't available"));
  minimumStockMode = "available";
  minimumCombinedConflict = true;
  const conflictingMinimum = await run(4, { start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", itemTypes: ["wireless-mic"], requests: [{ subject: "wireless microphone kits", itemType: "wireless-mic", quantity: 4 }] }, "Four wireless microphone kits, 20 November 2030 10am to 6pm", "email");
  assert.equal(conflictingMinimum.enquiry.requests[0].minimumRentalOffer.availability, "unavailable", "a candidate must fit alongside every other proposed item");
  assert(!conflictingMinimum.email.includes("Together, gear hire would be"));
  minimumCombinedConflict = false;
  console.log("PASS Gaffer quotes: exact per-item confirmation and shortfalls, mixed-model fulfillment, transient final-read retry, 24-hour pricing and rate ladders, minimum-period handling, stock failures, final stock race. No live messages or reservations.");
})().catch(error => { console.error(error); process.exitCode = 1; });

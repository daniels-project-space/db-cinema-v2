const assert = require("node:assert/strict");
const { load, db, put, tables, setMock, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");
putFreshSharedStock();

const intent = load("shared/rentalExtensionConversation.ts");
for (const text of ["Can I keep the kit a few more days?", "Could we hold the camera for a couple of extra days?", "Can I keep it several weeks?"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: true, extraDays: null }, `An imprecise rental extension asks for an exact duration: ${text}`);
}
for (const text of ["Can I keep your phone a few more days?", "I don't want to keep the kit a few more days"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: false, extraDays: null }, `Do not start a rental extension for unrelated or negated wording: ${text}`);
}
for (const [question, days] of [["Can I add a day?", 1], ["Could we add another day?", 1], ["Please add two days.", 2]]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(question), { requested: true, extraDays: days }, `An additional day starts the extension workflow: ${question}`);
}
assert.deepEqual(intent.parseRentalExtensionIntent("Please don't add a day"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I add a battery for a day?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I extend the kit by two days?"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent('One','How many extra days or weeks do you need?'),{requested:true,extraDays:null},'a bare number after mixed units must be clarified, not interpreted as days');
for (const text of ["Can I extend by 1.5 days?", "Keep the lens for 1/2 day", "Extend by 1.5 days and another 2 days"]) {
  assert.equal(intent.parseRentalExtensionIntent(text).extraDays, null, `Fractional durations require clarification, not a whole-day quote: ${text}`);
}
for (const text of ["Please extend the camera for a day and a half", "Extend the camera for 2 days and a half", "Extend the camera for a week and a quarter", "Extend the camera for half a day"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: true, extraDays: null }, `Spoken fractional durations require clarification: ${text}`);
}
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 and add half a day", [Date.UTC(2030, 1, 1)]), null, "A date cannot override a fractional duration");
for (const text of ["Can I extend the camera by two days 3 hours?", "Extend the camera two days 30 minutes"]) {
  assert.equal(intent.parseRentalExtensionIntent(text).extraDays, null, `Sub-day time must not be silently dropped: ${text}`);
}
for (const text of ["Extend the camera by -2 days", "Extend the camera by minus two days", "Extend the camera by 3 days and -1 day"]) {
  assert.equal(intent.parseRentalExtensionIntent(text).extraDays, null, `Negative durations must not be interpreted as positive extensions: ${text}`);
}
for (const text of ["Extend the camera by 2 to 3 days", "Extend the camera for two or three days", "Extend the camera for about 2 days", "Extend the camera for at least 2 days", "Extend the camera for 2 days or more"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: true, extraDays: null }, `Uncertain durations require clarification: ${text}`);
}
for (const text of ["Can I extend the camera for about another day?", "Can I extend the camera for at least another week?"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: true, extraDays: null }, `An approximate singular extension requires clarification: ${text}`);
}
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 plus 2 to 3 days", [Date.UTC(2030, 1, 1)]), null);
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 minus two days", [Date.UTC(2030, 1, 1)]), null);
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 and add 1.5 days", [Date.UTC(2030, 1, 1)]), null, "A date plus a fractional duration is ambiguous");
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 and add one day and another day", [Date.UTC(2030, 1, 1)]), null, "A date cannot override an ambiguous additive duration");
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03 and add one day or two days", [Date.UTC(2030, 1, 1)]), null, "A date cannot override conflicting duration alternatives");
assert.deepEqual(intent.parseRentalExtensionIntent("I need one more night for the rental"), { requested: true, extraDays: 1 });
assert.deepEqual(intent.parseRentalExtensionIntent("I need another day"), { requested: true, extraDays: 1 });
assert.deepEqual(intent.parseRentalExtensionIntent("I need another week"), { requested: true, extraDays: 7 });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I keep the lens for an extra week?"), { requested: true, extraDays: 7 });
assert.deepEqual(intent.parseRentalExtensionIntent("I need another two days"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent("I need extra twenty-one days"), { requested: true, extraDays: 21 });
assert.deepEqual(intent.parseRentalExtensionIntent("Please extend it another day and the lens three days"), { requested: true, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Please extend the camera for one day and another day"), { requested: true, extraDays: null }, "additive durations must not be quoted as one day");
for (const text of ["Extend the camera for two days plus two days", "Extend the camera by 2 days + 2 days", "Extend the camera for a week and a week"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: true, extraDays: null }, `Repeated durations must be clarified rather than quoted once: ${text}`);
}
assert.deepEqual(intent.parseRentalExtensionIntent("I need an extra battery for two days"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("I don't need a gimbal, can I extend the camera by two days?"), { requested: true, extraDays: 2 }, "an unrelated refusal must not suppress an extension request");
for (const text of ["See you another day", "Delivery arrived another day", "I need another day to decide", "I don't need another day", "Do not extend my rental", "I can’t keep the lens for another day", "I shouldn't return later", "No more extensions please"]) {
  assert.deepEqual(intent.parseRentalExtensionIntent(text), { requested: false, extraDays: null }, `no preview for unrelated or negated wording: ${text}`);
}
assert.deepEqual(intent.parseRentalExtensionIntent("Can I keep the camera until Friday?"), { requested: true, extraDays: null });
for(const text of ['Can I keep it till Monday?', 'Can I keep the lens til Friday?'])assert.deepEqual(intent.parseRentalExtensionIntent(text),{requested:true,extraDays:null},`Informal date wording requests an extension without guessing a weekday: ${text}`);
for(const text of ['Can I keep this booking over the weekend?', 'Can I keep the camera for the weekend?'])assert.deepEqual(intent.parseRentalExtensionIntent(text),{requested:true,extraDays:null},`A weekend extension asks for exact dates or duration: ${text}`);
assert.deepEqual(intent.parseRentalExtensionIntent("I don't want to keep the camera over the weekend"),{requested:false,extraDays:null},'A negated weekend request does not start an extension');
assert.deepEqual(intent.parseRentalExtensionIntent('Can I keep your phone for the weekend?'),{requested:false,extraDays:null},'An unrelated object does not start a rental extension');
assert.deepEqual(intent.parseRentalExtensionIntent("I don't want to keep it till Monday"),{requested:false,extraDays:null},'A negated request must not start a quote');
assert.equal(intent.requestedExtensionDateDays('Extend till 2030-02-03',[Date.UTC(2030,1,1)]),2,'An explicit ISO date after till uses the same bounded date calculation');
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03", [Date.UTC(2030, 1, 1)]), 2);
assert.equal(intent.requestedExtensionDateDays("Extend until 3 February 2030", [Date.UTC(2030, 1, 1)]), 2);
assert.equal(intent.requestedExtensionDateDays("Extend through 3rd Feb", [Date.UTC(2030, 1, 1)]), 2);
assert.equal(intent.requestedExtensionDateDays("Extend to 2 Jan", [Date.UTC(2030, 11, 31)]), 2, "yearless dates use the line's recorded end across New Year");
for (const date of ["3 or 4 February", "3 February or 4", "3 February and 4 February", "3 February 30", "February 3", "31 February 2030", "3 February at 6pm", "3 February for 3 days", "4 March"]) {
  assert.equal(intent.requestedExtensionDateDays("Extend until " + date, [Date.UTC(2030, 1, 1)]), null, "unsafe named date cannot produce a quote: " + date);
}
for (const text of ["Extend until 2030-02-30", "Extend until 2030-02-03 at 6pm", "Extend until 2030-02-03 at 18:30", "Extend until 2030-02-03 or 2030-02-04", "Extend until 2030-02-03 for three days", "Extend until Friday"]) {
  assert.equal(intent.requestedExtensionDateDays(text, [Date.UTC(2030, 1, 1)]), null, `ambiguous or invalid date must not produce a quote: ${text}`);
}
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03", [Date.UTC(2030, 1, 1), Date.UTC(2030, 1, 2)]), null, "different item return dates require clarification");
assert.equal(intent.requestedExtensionDateDays("Extend until 2030-02-03", [Date.UTC(2030, 1, 1) + 3600000]), null, "noncanonical timestamps cannot be interpreted as calendar days");
for (const [clock, london] of [["6pm", "18:00"], ["6:30 pm London time", "18:30"], ["18:30", "18:30"], ["noon", "12:00"]]) {
  assert.deepEqual(intent.extensionReturnClock(`Extend until 2030-02-03 at ${clock}?`), { kind: "exact", time: london, dateText: "Extend until 2030-02-03" });
}
for (const clock of ["6", "6am", "23:00", "6pm or 7pm", "18:60", "6pm EST"]) {
  assert.equal(intent.extensionReturnClock(`Extend until 2030-02-03 at ${clock}?`).kind, "clarify", `No guess for ${clock}`);
}
assert.equal(intent.extensionReturnClock("Could I extend the camera by 2 days?").kind, "none");
assert.equal(intent.clarifyExtensionReturnClock("Extend until 2030-02-03 at 6pm or 7pm?", "Actually, 18:30 instead."), "Extend until 2030-02-03 at 18:30");
assert.deepEqual(intent.parseRentalExtensionIntent("Can I keep the camera 3 more days?"), { requested: true, extraDays: 3 });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I hold the lens for two more nights?"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I keep my rental for one week?"), { requested: true, extraDays: 7 });
assert.deepEqual(intent.parseRentalExtensionIntent("2 days", "How many extra days would you like?"), { requested: true, extraDays: 2 }, "a short duration answer is interpreted from Gaffer's immediately preceding clarification");
assert.deepEqual(intent.parseRentalExtensionIntent("2", "How many extra days would you like?"), { requested: true, extraDays: 2 }, "a bare number is accepted only after Gaffer explicitly asks for the duration");
assert.deepEqual(intent.parseRentalExtensionIntent("2", "How many extra weeks would you like?"), { requested: true, extraDays: 14 }, "a bare answer to a weeks prompt is converted to days");
assert.deepEqual(intent.parseRentalExtensionIntent("two days", "How many extra weeks would you like?"), { requested: true, extraDays: 2 }, "an explicit unit in the answer overrides the prompt unit");
assert.deepEqual(intent.parseRentalExtensionIntent("2 more days please", "How many extra days would you like?"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent("Two days, please!", "How many extra days would you like?"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent("Could we do two days?", "How many extra days would you like?"), { requested: true, extraDays: 2 });
assert.deepEqual(intent.parseRentalExtensionIntent("Make it three days, please", "How many extra days would you like?"), { requested: true, extraDays: 3 });
assert.deepEqual(intent.parseRentalExtensionIntent("Could we do three days instead?", "How many extra days would you like?"), { requested: true, extraDays: 3 });
assert.deepEqual(intent.parseRentalExtensionIntent("Could we do three days instead of two weeks?", "How many extra days would you like?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Make it three days to upload my ID", "How many extra days would you like?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Could we do two days?"), { requested: false, extraDays: null }, "a conversational duration without a prompt is not a rental change");
assert.deepEqual(intent.parseRentalExtensionIntent("Could we do two days to upload my ID?", "How many extra days would you like?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("I need 2 days to upload my ID", "How many extra days would you like?"), { requested: false, extraDays: null }, "a new document question is not an answer to an earlier extension prompt");
assert.deepEqual(intent.parseRentalExtensionIntent("I need 2 more days to upload my ID", "How many extra days would you like?"), { requested: false, extraDays: null }, "extra time for verification is not a rental extension");
assert.deepEqual(intent.parseRentalExtensionIntent("2 days"), { requested: false, extraDays: null }, "a duration alone does not accidentally change a rental without extension context");
assert.deepEqual(intent.parseRentalExtensionIntent("2", "Which camera would you like to extend?"), { requested: false, extraDays: null }, "a bare number is not treated as a rental change after a different question");
assert.deepEqual(intent.parseRentalExtensionIntent("Do you rent extension cords?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("I need to extend my subscription"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Can I extend my verification deadline?"), { requested: false, extraDays: null });
assert.deepEqual(intent.parseRentalExtensionIntent("Please extend the camera two days and the lens three days"), { requested: true, extraDays: null }, "different durations require clarification rather than an invented common quote");
assert.deepEqual(intent.parseRentalExtensionIntent("Can I keep the camera two days and the lens three days?"), { requested: true, extraDays: null }, "different durations in keep-item wording still open clarification");
assert.deepEqual(intent.rentalExtensionItemSelection("Can I extend the lens for two days?", [
  { index: 0, title: "Sony FX3 camera" }, { index: 1, title: "Sony 24-70mm lens" },
]), { kind: "selected", lineIndexes: [1] }, "a specific item name resolves only to its booking line");
assert.equal(intent.rentalExtensionItemSelection("Can I extend the Sony for two days?", [
  { index: 0, title: "Sony FX3 camera" }, { index: 1, title: "Sony 24-70mm lens" },
]).kind, "clarify", "a shared product term asks which matching item instead of quoting both silently");
assert.equal(intent.rentalExtensionItemSelection("Can I extend both camera items for two days?", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Canon camera" }, { index: 2, title: "Nikon camera" },
]).kind, "clarify", "both cannot silently select three matching lines");
assert.equal(intent.rentalExtensionItemSelection("Can I extend the camera items for two days?", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Canon camera" },
]).kind, "clarify", "the word items alone does not select every matching line");
assert.equal(intent.rentalExtensionItemSelection("Extend both items for two days", [
  { index: 0, title: "Camera", qty: 1 }, { index: 1, title: "Lens", qty: 1 }, { index: 2, title: "Tripod", qty: 1 },
]).kind, "clarify", "both items cannot silently select three booking lines");
assert.equal(intent.rentalExtensionItemSelection("Extend both items for two days", [
  { index: 0, title: "Camera", qty: 1 }, { index: 1, title: "Lens", qty: 1 },
]).kind, "all", "both items selects the two booked units");
assert.deepEqual(intent.rentalExtensionItemSelection("Can I extend the Sony FX3 camera and the lens for two days?", [
  { index: 0, title: "Sony FX3 camera" }, { index: 1, title: "Sony 24-70mm lens" },
]), { kind: "selected", lineIndexes: [0, 1] }, "each explicitly named item remains selected even if one has more matching words");
const explicitExclusionItems = [{ index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" }];
 for(const text of ['Extend the Sony FX30 camera for two days','Extend the Sony FX3 camera and FX30 camera for two days']) assert.equal(intent.rentalExtensionItemSelection(text,[{index:0,title:'Sony FX3 camera'}]).kind,'clarify',`An unbooked model cannot resolve to a similar booked line: ${text}`);
 assert.deepEqual(intent.rentalExtensionItemSelection('Extend Sony FX3 camera for two days',[{index:0,title:'Sony FX-3 camera'},{index:1,title:'Sony FX30 camera'}]),{kind:'selected',lineIndexes:[0]},'Hyphenated stored model names remain distinct from similar models');
 const lensIdentityLines=[{index:0,title:'Sony G Master 24-70mm lens'},{index:1,title:'Canon 24-105mm lens'}];
 assert.equal(intent.rentalExtensionItemSelection('Extend the Sony G Master 24-105mm lens for one day',lensIdentityLines).kind,'clarify','A focal length from a different brand cannot select the Sony line');
 assert.deepEqual(intent.rentalExtensionItemSelection('Extend the Sony 24–70mm lens and the Canon 24–105mm lens for one day',lensIdentityLines),{kind:'selected',lineIndexes:[0,1]},'Each named lens is resolved against its own clause');
 assert.equal(intent.rentalExtensionItemSelection('Extend the Sony 24–70mm lens and the Canon 24–200mm lens for one day',lensIdentityLines).kind,'clarify','An unknown second lens is not silently omitted');
assert.deepEqual(intent.rentalExtensionItemSelection("Extend the camera but not the lens for two days", explicitExclusionItems),
  { kind: "selected", lineIndexes: [0] }, "an explicitly excluded item is not added to the extension");
for (const question of ["Extend the camera but not the camera for two days", "Extend the camera but not the tripod for two days"]) {
  assert.equal(intent.rentalExtensionItemSelection(question, explicitExclusionItems).kind, "clarify", `Contradictory or unknown exclusions must not be guessed: ${question}`);
}
assert.equal(intent.rentalExtensionItemSelection("Can I extend the camera and the lens for two days?", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Canon camera" }, { index: 2, title: "Sony lens" },
]).kind, "clarify", "a conjunction never silently selects multiple items when one named type is ambiguous");
assert.equal(intent.rentalExtensionItemSelection("Can I extend the camera and the tripod for two days?", [
  { index: 0, title: "Camera body" }, { index: 1, title: "Booked lens" },
]).kind, "clarify", "an unrecognised conjunct must not be silently omitted from a quote");
assert.equal(intent.rentalExtensionItemSelection("Extend the camera and not lens for two days", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" },
]).kind, "clarify", "a negated item without an article must not be quoted");
assert.equal(intent.rentalExtensionItemSelection("Can I extend the camera body or the lens for two days?", [
  { index: 0, title: "Camera body" }, { index: 1, title: "Booked lens" },
]).kind, "clarify", "alternative items cannot silently become a single-item quote");
assert.equal(intent.rentalExtensionItemSelection("Can I extend the camera or the tripod for two days?", [
  { index: 0, title: "Camera body" }, { index: 1, title: "Booked lens" },
]).kind, "clarify", "an unrecognised alternative must not be discarded from a choice");
assert.equal(intent.rentalExtensionItemSelection("Extend one camera for two days", [
  { index: 0, title: "Camera body", qty: 2 }, { index: 1, title: "Booked lens", qty: 1 },
]).kind, "clarify", "a partial quantity cannot silently quote the full booking line");
assert.deepEqual(intent.rentalExtensionItemSelection("Extend everything except the lens for two days", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" },
]), { kind: "selected", lineIndexes: [0] }, "an unambiguous exclusion selects the remaining rental lines");
assert.equal(intent.rentalExtensionItemSelection("Extend everything except the lens for two days", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" }, { index: 2, title: "Canon lens" },
]).kind, "clarify", "an ambiguous exclusion cannot silently exclude both lenses");
assert.equal(intent.rentalExtensionItemSelection("Extend everything except the unknown tripod for two days", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" },
]).kind, "clarify", "an unknown exclusion never quotes the entire rental");
assert.equal(intent.rentalExtensionItemSelection("Extend everything except one camera for two days", [
  { index: 0, title: "Sony camera" }, { index: 1, title: "Sony lens" },
]).kind, "clarify", "a partial-quantity exclusion cannot silently exclude a whole booking line");

setMock("@openrouter/ai-sdk-provider", { createOpenRouter: () => () => ({}) });
setMock("ai", { generateObject: async () => { throw new Error("The extension intent path must not call a model."); } });
setMock("zod", require("zod"));
let stripeCreates = 0;
let stripeSession;
class StripeFixture {
  checkout = { sessions: {
    create: async (params) => { stripeCreates++; stripeSession = { id: "cs_test_earned_extension", url: "https://checkout.stripe.com/c/pay/cs_test_earned_extension", status: "open", payment_status: "unpaid", mode: params.mode, currency: params.line_items[0].price_data.currency, amount_total: params.line_items[0].price_data.unit_amount, metadata: params.metadata }; return stripeSession; },
    retrieve: async () => { throw new Error("A zero-balance extension must not retrieve Stripe."); },
    list: async function* () {},
  } };
}
setMock("stripe", { __esModule: true, default: StripeFixture });

const extensions = load("convex/rentalExtensions.ts");
const extensionPayments = load("convex/rentalExtensionPayments.ts");
const { gafferReply } = load("convex/gaffer.ts");
const account = put("accounts", {
  email: "gaffer-extension@example.invalid",
  membershipActive: true,
  membershipStatus: "active",
  membershipPaidThrough: Date.now() + 30 * 86400000,
  membershipTier: "pro",
  stripeSubscriptionId: "sub_gaffer_extension_fixture",
});
put("sessions", { accountId: account._id, token: "gaffer-extension-renter", expiresAt: Date.now() + 86400000 });
const priorCleanReturnAt = Date.now() - 2 * 86400000;
put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "returned",
  paidConfirmedAt: priorCleanReturnAt - 86400000,
  pickedUpAt: priorCleanReturnAt - 86400000,
  returnedAt: priorCleanReturnAt,
  actualReturnedAt: priorCleanReturnAt,
  lineItems: [{ title: "Earlier clean rental", start: priorCleanReturnAt - 86400000, end: priorCleanReturnAt, qty: 1, lineTotal: 10 }],
  returnDecision: {
    actualReturnedAt: priorCleanReturnAt,
    damageKept: 0,
    depositKept: 0,
    chargeLate: false,
    inspection: [{ key: "earlier-camera", title: "Camera", condition: "good", details: "", openCase: false }],
  },
});
const cameraUnit = put("inventory_units", { name: "Camera", quantityOwned: 4 });
const lensUnit = put("inventory_units", { name: "Lens", quantityOwned: 1 });
const alternateUnit = put("inventory_units", { name: "Alternative lens", quantityOwned: 3 });
const camera = put("listings", {
  active: true, category: "camera", title: "Camera body", slug: "camera-body", itemType: "camera-body", depositAmount: 200,
  specs: { mount: "E", coverage: "ff" },
  pricing: { daily: 10 }, components: [{ inventoryUnitId: cameraUnit._id, qty: 1 }],
  reviewedImageUrls: ["https://cdn.example.invalid/camera-reviewed.jpg"],
});
const lens = put("listings", {
  active: true, category: "lens", title: "Booked lens", slug: "booked-lens", itemType: "lens", depositAmount: 100,
  specs: { mount: "E", coverage: "ff" },
  pricing: { daily: 8 }, components: [{ inventoryUnitId: lensUnit._id, qty: 1 }],
  reviewedImageUrls: ["https://cdn.example.invalid/booked-lens.jpg"],
});
const alternate = put("listings", {
  active: true, category: "lens", title: "Available alternative lens", slug: "alternative-lens", itemType: "lens", depositAmount: 150,
  specs: { mount: "E", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
  pricing: { daily: 12 }, components: [{ inventoryUnitId: alternateUnit._id, qty: 1 }],
  reviewedImageUrls: ["https://cdn.example.invalid/alternative-lens.jpg"],
});
const incompatibleAlternateUnit = put("inventory_units", { name: "Incompatible alternative lens", quantityOwned: 3 });
const incompatibleAlternate = put("listings", {
  active: true, category: "lens", title: "Wrong-mount RF alternative", slug: "wrong-mount-rf-lens", itemType: "lens", depositAmount: 150,
  specs: { mount: "RF", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
  pricing: { daily: 12 }, components: [{ inventoryUnitId: incompatibleAlternateUnit._id, qty: 1 }], demandScore: 999,
  reviewedImageUrls: ["https://cdn.example.invalid/wrong-mount-rf-lens.jpg"],
});
const currentDate = new Date();
const daysUntilFriday = ((5 - currentDate.getUTCDay() + 7) % 7) || 7;
const end = Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), currentDate.getUTCDate() + daysUntilFriday);
const start = end - 86400000; // Friday end; the two extension days are Saturday and Sunday.
const approval = {
  paidConfirmedAt: Date.now() - 1000,
  verificationProvider: "didit",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  idVerifiedAt: Date.now() - 1000,
  verificationExpiresAt: Date.now() + 90 * 86400000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
};
const lines = [
  { listingId: camera._id, title: camera.title, qty: 2, start, end, returnTime: "17:00", lineTotal: 40 },
  { listingId: lens._id, title: lens.title, qty: 1, start, end, returnTime: "16:00", lineTotal: 16 },
];
const booking = put("bookings", {
  ...approval, accountId: account._id, guestEmail: account.email, status: "active",
  lineItems: lines, pickupTime: "10:00", returnTime: "17:00", subtotal: 56, total: 156,
  depositAmount: 100, weekendCapUsedPence: 0,
});
put("reservations", { bookingId: booking._id, listingId: camera._id, inventoryUnitId: cameraUnit._id, qty: 2, start, end, status: "active", source: "site" });
put("reservations", { bookingId: booking._id, listingId: lens._id, inventoryUnitId: lensUnit._id, qty: 1, start, end, status: "active", source: "site" });
put("reservations", {
  bookingId: "other-confirmed-rental", listingId: lens._id, inventoryUnitId: lensUnit._id,
  qty: 1, start: end + 2 * 86400000, end: end + 3 * 86400000, status: "confirmed", source: "site",
});

let previewCalls = 0;
let previewFails = false;
const context = {
  escalated: false,
  gafferGeneration: 4,
  latestRenterId: "message-extension-1",
  replyEvidence: "fixture-booking-evidence",
  messages: [],
  booking: {
    stage: "active",
    items: lines.map((line, index) => ({ index, title: line.title, qty: line.qty, end: "2026-11-13", returnTime: line.returnTime })),
    pendingExtension: null,
    changeLocked: false,
  },
};
const posts = [];
const actionContext = {
  runQuery: async (reference, args) => {
    if (reference === "chat._gafferContext") return { ...context, messages: [
      ...(context.earlierMessages ?? []),
      ...(context.priorRenterText ? [{ _id: "message-extension-original", sender: "renter", text: context.priorRenterText }] : []),
      ...(context.priorGafferText ? [{ _id: "message-extension-prior", sender: "bot", text: context.priorGafferText }] : []),
      { _id: "message-extension-1", sender: "renter", text: context.renterText },
    ], latestRenterId: "message-extension-1" };
    if (reference === "rentalExtensions.gafferPreview") {
      previewCalls++;
      if (previewFails) throw new Error("stock service unavailable");
      return extensions.gafferPreview.handler(dbContext, args);
    }
    throw new Error("Unexpected query: " + reference);
  },
  runMutation: async (reference, args) => {
    assert.equal(reference, "chat._postBot");
    posts.push(args);
    return true;
  },
};
const dbContext = { db, scheduler: { runAfter: async () => {} } };

async function ask(text) {
  context.renterText = text;
  const beforePosts = posts.length;
  await gafferReply.handler(actionContext, { accountId: account._id, bookingId: booking._id, messageId: "message-extension-1" });
  return posts.slice(beforePosts);
}

(async () => {
  for (const text of ["I am injured. Can I extend the camera by two days?", "I broke the camera; can I extend the rental by two days?", "Please cancel my rental, and can I extend the camera by two days?"]) {
    const beforePreview = previewCalls;
    const urgentReply = await ask(text);
    assert.equal(urgentReply.length, 1);
    assert.equal(urgentReply[0].handoff, true, 'An urgent mixed request reaches the team');
    assert.equal(urgentReply[0].meta?.extensionOffer, undefined, 'An urgent mixed request cannot receive an extension quote');
    if (text.startsWith("Please cancel")) assert.deepEqual(urgentReply[0].meta?.renterAction, { kind: "cancel" }, 'A genuine cancellation review can accompany the handoff');
    else assert.equal(urgentReply[0].meta?.renterAction, undefined, 'Safety and damage escalation do not suggest a rental change');
    assert.equal(previewCalls, beforePreview, 'Urgent handoff runs before any stock or pricing preview');
  }
  const dangerReply = await ask("I am in danger and need a human. Can I extend the camera by two days?");
  assert.equal(dangerReply[0].handoff, true);
  assert.match(dangerReply[0].text, /call 999/i, 'An explicit human request cannot hide immediate-safety guidance');
  const injuredReply = await ask("I am injured. Can I extend the camera by two days?");
  assert.match(injuredReply[0].text, /call 999/i);
  const smartApostropheReply = await ask("I’m injured. Can I extend the camera by two days?");
  assert.equal(smartApostropheReply[0].handoff, true);
  assert.match(smartApostropheReply[0].text, /call 999/i);
  assert.equal(smartApostropheReply[0].meta, undefined);
  const mixedPolicyReply = await ask("What happens if the camera is damaged but I’m injured right now and need an extension?");
  assert.equal(mixedPolicyReply[0].handoff, true);
  assert.match(mixedPolicyReply[0].text, /call 999/i);
  assert.equal(mixedPolicyReply[0].meta, undefined);
  const bleedingReply = await ask("I’m bleeding and need to extend the camera rental.");
  assert.equal(bleedingReply[0].handoff, true);
  assert.match(bleedingReply[0].text, /call 999/i);
  assert.equal(bleedingReply[0].meta, undefined);
  const damageReply = await ask("I broke the camera. Can I extend the rental by two days?");
  assert.doesNotMatch(damageReply[0].text, /call 999/i, 'Equipment damage alone does not imply an emergency');
  const hypotheticalSafety = await ask("What if I’m injured? I broke the camera and need an extension.");
  assert.equal(hypotheticalSafety[0].handoff, true);
  assert.doesNotMatch(hypotheticalSafety[0].text, /call 999/i, 'A hypothetical injury does not turn a damage report into an emergency');
  const negativeDurationReply = await ask("Please extend the camera by -2 days");
  assert.equal(negativeDurationReply[0].meta?.extensionOffer?.quoteStatus, "duration_required", "the real handler requests a valid duration instead of quoting a positive extension");
  assert.equal(negativeDurationReply[0].meta?.extensionOffer?.total, undefined);
  const repeatedDurationReply = await ask("Please extend the camera for two days plus two days");
  assert.match(repeatedDurationReply[0].text, /how many extra days/i, "the real chat handler asks for the total rather than quoting two days");
  assert.equal(repeatedDurationReply[0].meta?.extensionOffer?.quoteStatus, "duration_required", "the ambiguous duration must not produce a priced extension offer");
  context.earlierMessages = [
    { sender: "renter", text: "Can I extend the camera?" },
    { sender: "bot", text: "How many extra days would you like?" },
    { sender: "renter", text: "Actually never mind." },
  ];
  const callsBeforeInterruptedAnswer = previewCalls;
  await ask("2 days");
  assert.equal(previewCalls, callsBeforeInterruptedAnswer,
    "a new renter message cannot answer an older extension prompt across an intervening renter message");
  context.earlierMessages = [];
  context.booking.pendingExtension={status:"pending",lateOffer:{awaitingRenterAcceptance:true}};
  const beforeLateOfferPreview=previewCalls;
  const lateOfferReply=await ask("Can I extend the camera for two days?");
  assert.match(lateOfferReply[0].text,/team has sent a late-return offer.*review it/i,"Gaffer directs the renter to an offer awaiting their response");
  assert.doesNotMatch(lateOfferReply[0].text,/request is already with the team/i,"an unsent acceptance is not misrepresented as an awaiting-team request");
  assert.equal(previewCalls,beforeLateOfferPreview,"an existing offer is not replaced with another quote");
  context.booking.pendingExtension={status:"pending",lateOffer:{awaitingRenterAcceptance:false}};
  const unavailableLateReply=await ask("Can I extend the camera for two days?");
  assert.match(unavailableLateReply[0].text,/earlier late-return offer.*confirm its current status/i,"an expired or accepted offer is not presented as actionable");
  context.booking.pendingExtension=null;
  const originalContextItems = context.booking.items;
  context.booking.lineItemsComplete = false;
  context.booking.items = [{ index: 1, title: "Sony 24–70mm lens", qty: 1, end: "2026-11-13", returnTime: "17:00" }];
  const priorPreviewCalls = previewCalls;
  const incompleteReply = await ask("Can I extend the Sony lens for two days?");
  assert.match(incompleteReply[0].text, /item list is missing|full item list/i,
    "Gaffer explains that it cannot safely offer an extension from a partial list");
  assert.equal(previewCalls, priorPreviewCalls,
    "Gaffer does not invoke the preview from a partial list even when the visible item has a source index");
  context.booking.lineItemsComplete = undefined;
  context.booking.items = originalContextItems;

  const threeLineBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active",
    pickupTime: "10:00", returnTime: "17:00", lineItems: [
      { listingId: camera._id, title: "Sony camera", qty: 1, start, end },
      { listingId: camera._id, title: "Canon camera", qty: 1, start, end },
      { listingId: camera._id, title: "Nikon camera", qty: 1, start, end },
    ],
  });
  const ambiguousBothPreview = await extensions.gafferPreview.handler(dbContext, {
    accountId: account._id, bookingId: threeLineBooking._id, extraDays: 2,
    requestText: "Extend both camera items for two days",
  });
  assert.equal(ambiguousBothPreview.quoteStatus, "clarify", "the real preview asks which two items rather than quoting three");
  assert.deepEqual(ambiguousBothPreview.availableIndexes, []);
  assert.deepEqual(ambiguousBothPreview.items, []);

  const malformedBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active",
    pickupTime: "10:00", returnTime: "17:00", lineItems: [null, { title: "Known line after unreadable row", start, end, qty: 1 }],
  });
  const incompleteGafferPreview = await extensions.gafferPreview.handler(dbContext, {
    accountId: account._id, bookingId: malformedBooking._id, extraDays: 2,
  });
  assert.equal(incompleteGafferPreview.quoteStatus, "unavailable",
    "the internal Gaffer preview independently fails closed on malformed source lines");
  assert.deepEqual(incompleteGafferPreview.availableIndexes, []);
  assert.deepEqual(incompleteGafferPreview.items, []);
  assert.match(incompleteGafferPreview.reason, /item list is incomplete/i);
  await assert.rejects(extensions.request.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: malformedBooking._id,
    requestKey: "incomplete-extension-request-001", extraDays: 2, lineItemIndexes: [1],
    expectedAmount: 8, expectedBase: "ignored", requestedReturnTime: "17:00",
  }), /item list is incomplete/i,
  "the public extension request boundary rejects an explicit line index on incomplete source data");
  const malformedState = await extensions.state.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: malformedBooking._id,
  });
  assert.equal(malformedState.lineItemsComplete, false);
  assert.equal(malformedState.actionReady, false);
  assert.deepEqual(malformedState.items, [], "extension UI state hides partial indexed lines rather than renumbering them");
  const overlappingMalformedPreview = await extensions.gafferPreview.handler(dbContext, {
    accountId: account._id, bookingId: booking._id, extraDays: 2, lineItemIndexes: [0],
  });
  assert.equal(overlappingMalformedPreview.quoteStatus, "unavailable", "a separate corrupt active rental cannot be ignored when calculating exposure");
  assert.match(overlappingMalformedPreview.reason, /equipment details need a team check/i);
  malformedBooking.status = "returned";

  const reversedWindowBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active",
    pickupTime: "10:00", returnTime: "17:00",
    lineItems: [{ listingId: camera._id, title: camera.title, qty: 1, start: end, end: start, returnTime: "17:00", lineTotal: 10 }],
  });
  const reversedWindowQuote = await extensions.quote.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: reversedWindowBooking._id,
    extraDays: 2, lineItemIndexes: [0], requestedReturnTime: "17:00",
  });
  assert.equal(reversedWindowQuote.available, false,
    "the direct extension quote refuses a persisted booking with reversed item dates");
  assert.match(reversedWindowQuote.reason, /invalid date range/i);
  await assert.rejects(extensions.request.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: reversedWindowBooking._id,
    requestKey: "reversed-window-request-001", extraDays: 2, lineItemIndexes: [0],
    expectedAmount: 20, expectedBase: "ignored", requestedReturnTime: "17:00",
  }), /invalid date range/i,
  "the public extension request boundary rejects a reversed persisted item period before writing a request");
  assert.equal((tables.get("booking_change_requests") ?? []).some(request => request.bookingId === reversedWindowBooking._id), false,
    "invalid source dates never create an extension request");
  // This deliberately corrupt active booking is only a negative-test fixture.
  // Leave it out of later exposure scans so the next valid extension can be quoted.
  reversedWindowBooking.status = "returned";

  const invalidQuantityBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active",
    pickupTime: "10:00", returnTime: "17:00",
    lineItems: [{ listingId: camera._id, title: camera.title, qty: 0, start, end, returnTime: "17:00", lineTotal: 0 }],
  });
  const invalidQuantityState = await extensions.state.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: invalidQuantityBooking._id,
  });
  assert.equal(invalidQuantityState.actionReady, false,
    "a malformed zero-quantity source line must not expose extension actions as ready");
  const invalidQuantityPreview = await extensions.gafferPreview.handler(dbContext, {
    accountId: account._id, bookingId: invalidQuantityBooking._id, extraDays: 2,
  });
  assert.equal(invalidQuantityPreview.quoteStatus, "unavailable",
    "Gaffer's actual extension preview refuses to quote a zero-quantity booking line");
  assert.match(invalidQuantityPreview.reason, /quantity needs a team check/i);
  assert.deepEqual(invalidQuantityPreview.availableIndexes, []);
  const invalidQuantityQuote = await extensions.quote.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: invalidQuantityBooking._id,
    extraDays: 2, lineItemIndexes: [0], requestedReturnTime: "17:00",
  });
  assert.equal(invalidQuantityQuote.available, false,
    "the direct public quote cannot bypass Gaffer's quantity check");
  assert.match(invalidQuantityQuote.reason, /quantity needs a team check/i);
  await assert.rejects(extensions.request.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: invalidQuantityBooking._id,
    requestKey: "invalid-quantity-001", extraDays: 2, lineItemIndexes: [0],
    expectedAmount: 0, expectedBase: "ignored", requestedReturnTime: "17:00",
  }), /quantity needs a team check/i,
  "the public request boundary rejects invalid quantities before writing a request");
  assert.equal((tables.get("booking_change_requests") ?? []).some(request => request.bookingId === invalidQuantityBooking._id), false,
    "an invalid quantity never creates an extension request");
  // Like the reversed-date fixture above, this malformed booking must not
  // contaminate unrelated renter exposure calculations later in the test.
  invalidQuantityBooking.status = "returned";

  const otherUnit = put("inventory_units", { name: "Other rental microphone", quantityOwned: 1 });
  const otherListing = put("listings", {
    active: true, category: "audio", title: "Other rental microphone", slug: "other-rental-microphone", depositAmount: 100,
    pricing: { daily: 75 }, components: [{ inventoryUnitId: otherUnit._id, qty: 1 }],
  });
  const otherBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active",
    lineItems: [{ listingId: otherListing._id, title: otherListing.title, qty: 1, start, end, returnTime: "17:00", lineTotal: 150 }],
    pickupTime: "10:00", returnTime: "17:00", subtotal: 150, total: 150, weekendCapUsedPence: 0,
  });
  put("reservations", { bookingId: otherBooking._id, listingId: otherListing._id, inventoryUnitId: otherUnit._id, qty: 1, start, end, status: "active", source: "site" });
  const priorModelLines=booking.lineItems,priorModelItems=context.booking.items;
  await db.patch(booking._id,{lineItems:[{...priorModelLines[0],title:'Sony FX3 camera'},priorModelLines[1]]});
  context.booking.items=[{...priorModelItems[0],title:'Sony FX3 camera'},priorModelItems[1]];
  const wrongModelOffer=await ask('Can I extend the Sony FX30 camera for two days?');
  assert.notEqual(wrongModelOffer[0].meta?.extensionOffer?.quoteStatus,'available','An unbooked FX30 cannot be silently matched to a booked FX3');
  assert.match(wrongModelOffer[0].text,/which item|couldn.t match/i,'An unbooked model requires clarification');
  const knownHyphenOffer=await ask('Can I extend the Sony FX-3 camera for two days?');assert.equal(knownHyphenOffer[0].meta?.extensionOffer?.quoteStatus,'available','The real handler recognises the booked hyphenated model');assert.deepEqual(knownHyphenOffer[0].meta.extensionOffer.availableIndexes,[0]);
  for(const text of ['Can I extend the Sony FX-30 camera for two days?','Can I extend the Sony FX-3 and FX-30 cameras for two days?']){const reply=await ask(text);assert.notEqual(reply[0].meta?.extensionOffer?.quoteStatus,'available',`Unknown models cannot resolve to booked ones: ${text}`);}
  const partialHyphenOffer=await ask('Can I extend one Sony FX-3 camera for two days?');assert.match(partialHyphenOffer[0].text,/partial quantity/i,'A hyphenated model must not bypass partial-quantity validation');
  await db.patch(booking._id,{lineItems:[{...priorModelLines[0],title:'Sony A7S III camera'},priorModelLines[1]]});
  context.booking.items=[{...priorModelItems[0],title:'Sony A7S III camera'},priorModelItems[1]];
  const compactModelOffer=await ask('Can I extend A7SIII for two days?');
  assert.deepEqual(compactModelOffer[0].meta?.extensionOffer?.availableIndexes,[0], 'The compact model identifies the same booked line as the spaced catalogue title');
  const differentGeneration=await ask('Can I extend A7SII for two days?');
  assert.notEqual(differentGeneration[0].meta?.extensionOffer?.quoteStatus,'available','A different camera generation does not match');
  await db.patch(booking._id,{lineItems:priorModelLines});context.booking.items=priorModelItems;
  const priorLensLines=booking.lineItems,priorLensItems=context.booking.items;
  await db.patch(booking._id,{lineItems:[priorLensLines[0],{...priorLensLines[1],title:'Sony 24-70mm lens'}]});context.booking.items=[priorLensItems[0],{...priorLensItems[1],title:'Sony 24-70mm lens'}];
  const wrongLensOffer=await ask('Can I extend the Sony 24-105mm lens for one day?');assert.notEqual(wrongLensOffer[0].meta?.extensionOffer?.quoteStatus,'available','An unbooked 24–105mm lens cannot silently match a booked 24–70mm lens');assert.match(wrongLensOffer[0].text,/which item|couldn.t match/i);
  const knownLensOffer=await ask('Can I extend the Sony 24–70mm lens for one day?');assert.equal(knownLensOffer[0].meta?.extensionOffer?.quoteStatus,'available','The actual booked focal length remains selectable');assert.deepEqual(knownLensOffer[0].meta.extensionOffer.availableIndexes,[1]);
  const mixedLensOffer=await ask('Can I extend the 24–70mm and 24–105mm lenses for one day?');assert.notEqual(mixedLensOffer[0].meta?.extensionOffer?.quoteStatus,'available','A mixed booked and unbooked focal request must not drop the unknown lens');
  const partialLensOffer=await ask('Can I extend one Sony 24–70mm lens for one day?');assert.match(partialLensOffer[0].text,/partial quantity/i,'Focal matching does not bypass partial quantity validation');
  await db.patch(booking._id,{lineItems:[priorLensLines[0],{...priorLensLines[1],title:'Sony G Master 24-70mm lens'},{...priorLensLines[1],listingId:alternate._id,title:'Canon 24-105mm lens'}]});context.booking.items=[priorLensItems[0],{...priorLensItems[1],title:'Sony G Master 24-70mm lens'},{...priorLensItems[1],index:2,title:'Canon 24-105mm lens'}];
  const alternateReservation = put('reservations', { bookingId: booking._id, listingId: alternate._id, inventoryUnitId: alternateUnit._id, qty: 1, start, end, status: 'active', source: 'site' });
  const crossBrandFocal=await ask('Can I extend the Sony G Master 24-105mm lens for one day?');assert.notEqual(crossBrandFocal[0].meta?.extensionOffer?.quoteStatus,'available','A focal length on another brand must not select the wrong lens');assert.match(crossBrandFocal[0].text,/which item|couldn.t match/i);
  const bothFocals=await ask('Can I extend the Sony 24-70mm lens and the Canon 24-105mm lens for one day?');
  const bothOffer = bothFocals[0].meta.extensionOffer;
  assert.equal(bothOffer.quoteStatus, 'available', JSON.stringify(bothOffer));
  assert.deepEqual(bothOffer.availableIndexes, [1, 2]);
  assert.deepEqual(bothOffer.items.map(item => item.listingId), [lens._id, alternate._id]);
  assert.deepEqual(bothOffer.unavailableItems, []);
  assert.equal(bothOffer.total, 20, 'The quote uses both actual lens prices');
  const unknownMixed = await ask('Can I extend the Sony 24-70mm lens and the Canon 24-200mm lens for one day?');
  assert.notEqual(unknownMixed[0].meta?.extensionOffer?.quoteStatus, 'available', 'An unknown lens must not be silently omitted');
  await db.patch(booking._id,{lineItems:[priorLensLines[0],{...priorLensLines[1],title:'Sony 24-70mm lens'},{...priorLensLines[1],listingId:alternate._id,title:'Canon 24-70mm lens'}]});
  context.booking.items=[priorLensItems[0],{...priorLensItems[1],title:'Sony 24-70mm lens'},{...priorLensItems[1],index:2,title:'Canon 24-70mm lens'}];
  const ambiguousFocal = await ask('Can I extend the 24-70mm lens for one day?');
  assert.notEqual(ambiguousFocal[0].meta?.extensionOffer?.quoteStatus, 'available', 'An ambiguous focal length requires clarification');
  assert.match(ambiguousFocal[0].text, /which item|couldn.t match/i);
  await db.delete(alternateReservation._id);
  await db.patch(booking._id,{lineItems:priorLensLines});context.booking.items=priorLensItems;
  const originalRequest = "Can I extend the camera until " + new Date(end + 2 * 86400000).toISOString().slice(0, 10) + "?";
  let scopedReplies = await ask(originalRequest);
  const dateOffer = scopedReplies[0].meta.extensionOffer;
  const tillDateOffer = await ask(originalRequest.replace('until','till'));
  assert.equal(tillDateOffer[0].meta.extensionOffer.quoteStatus,'available','The real handler quotes the same unambiguous date written with till');
  assert.equal(tillDateOffer[0].meta.extensionOffer.extraDays,2);
  assert.equal(dateOffer.quoteStatus, "available", `an unambiguous ISO date is quoted against the selected booking: ${dateOffer.reason ?? "no reason"}`);
  assert.equal(scopedReplies[0].answerComplete, true, "a successful availability answer can receive a resolved summary");
  const originalBookingStatus = booking.status;
  const originalContextStage = context.booking.stage;
  for (const status of ["pending_verification", "returned", "cancelled"]) {
    await db.patch(booking._id, { status });
    context.booking.stage = status;
    const closedOrUnverifiedReply = await ask(originalRequest);
    assert.notEqual(closedOrUnverifiedReply[0].meta?.extensionOffer?.quoteStatus, "available",
      `Gaffer cannot offer an extension for a ${status} rental`);
    assert.notEqual(closedOrUnverifiedReply[0].answerComplete, true,
      `a ${status} rental is not described as an actionable extension answer`);
  }
  await db.patch(booking._id, { status: originalBookingStatus });
  context.booking.stage = originalContextStage;
  previewFails = true;
  const failedPreview = await ask(originalRequest);
  assert.match(failedPreview[0].text, /couldn.t check live availability/i);
  assert.notEqual(failedPreview[0].answerComplete, true, "a stock service failure is not a resolved inquiry");
  previewFails = false;
  assert.equal(dateOffer.bookingId, booking._id);
  assert.equal(dateOffer.items[0].listingId, camera._id);
  assert.equal(dateOffer.items[0].proposedEnd, end + 2 * 86400000);
  const timeSpecified = await ask(originalRequest.replace("?", " at 6pm?"));
  assert.equal(timeSpecified[0].meta?.extensionOffer?.quoteStatus, "available", "an exact requested return clock reaches the real stock check");
  assert.equal(timeSpecified[0].meta.extensionOffer.items[0].returnTime, "18:00");
  assert.equal(timeSpecified[0].meta.extensionOffer.items[0].chargeDays, 3, "the additional hour crosses the original 24-hour price boundary");
  assert.match(timeSpecified[0].text, /18:00 London/);
  context.priorRenterText = originalRequest.replace("?", " at 6pm?");
  context.priorGafferText = timeSpecified[0].text;
  const replacementDate = new Date(end + 3 * 86400000).toISOString().slice(0, 10);
  const revisedDate = await ask(`Actually, until ${replacementDate} instead?`);
  assert.equal(revisedDate[0].meta?.extensionOffer?.quoteStatus, "available", "A corrected date opens a recomputed extension card");
  assert.deepEqual(revisedDate[0].meta.extensionOffer.availableIndexes, [0], "A date correction retains the selected camera");
  assert.equal(revisedDate[0].meta.extensionOffer.items[0].proposedEnd, end + 3 * 86400000);
  assert.equal(revisedDate[0].meta.extensionOffer.items[0].returnTime, "18:00", "A date-only correction retains the prior exact clock");
  if (process.env.DBC_REVISED_EXTENSION_FIXTURE) require("node:fs").writeFileSync(process.env.DBC_REVISED_EXTENSION_FIXTURE, JSON.stringify(revisedDate[0].meta.extensionOffer));
  const revisedDateAndClock = await ask(`Until ${replacementDate} at 16:00 instead?`);
  assert.equal(revisedDateAndClock[0].meta?.extensionOffer?.items[0].returnTime, "16:00", "The new exact clock takes precedence");
  const ambiguousDateChange = await ask(`Until ${replacementDate} or ${new Date(end + 4 * 86400000).toISOString().slice(0, 10)}?`);
  assert.notEqual(ambiguousDateChange[0].meta?.extensionOffer?.quoteStatus, "available", "A date choice must remain unresolved");
  assert.equal((await ask(`I need until ${replacementDate} to verify my ID.`))[0].meta?.extensionOffer, undefined);
  const earlierClock = await ask("Actually, 16:00 instead.");
  assert.equal(earlierClock[0].meta?.extensionOffer?.items[0].returnTime, "16:00");
  assert.equal(earlierClock[0].meta.extensionOffer.items[0].chargeDays, 2, "a corrected time is priced again");
  const revisedTimedDuration = await ask("Actually, make it three days please");
  assert.equal(revisedTimedDuration[0].meta?.extensionOffer?.extraDays, 3,
    "a new duration replaces the original date without changing the item selection");
  assert.equal(revisedTimedDuration[0].meta.extensionOffer.items[0].returnTime, "18:00",
    "a duration revision preserves the renter's earlier exact clock");
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;
  context.booking.pendingExtension = { status: "applied", requestedReturnTime: "21:37", approvedReturnTime: "22:43" };
  const durationWithTime = await ask("Can I extend the camera by two days and return at 18:30?");
  assert.equal(durationWithTime[0].meta?.extensionOffer?.items[0].returnTime, "18:30", "the real extension preview uses the renter's current proposed time rather than saved prior-request clocks");
  assert.doesNotMatch(JSON.stringify(durationWithTime), /21:37|22:43/, "saved previous extension clocks do not leak into the new offer");
  context.booking.pendingExtension = null;
  const unclearClock = await ask(originalRequest.replace("?", " at 6?"));
  assert.match(unclearClock[0].text, /exact return time/i);
  assert.equal(unclearClock[0].meta, undefined);
  const alternativeClock = await ask(originalRequest.replace("?", " at 6pm or 7pm?"));
  assert.match(alternativeClock[0].text, /exact return time/i);
  assert.equal(alternativeClock[0].meta, undefined);
  context.priorRenterText = originalRequest.replace("?", " at 6pm or 7pm?");
  context.priorGafferText = alternativeClock[0].text;
  const clarifiedClock = await ask("19:00, please.");
  assert.equal(clarifiedClock[0].meta?.extensionOffer?.items[0].returnTime, "19:00",
    "answering the clock clarification preserves the date and item selection");
  assert.deepEqual(clarifiedClock[0].meta.extensionOffer.availableIndexes, [0]);
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;
  const conflictingDuration = await ask(originalRequest.replace("?", " for three extra days?"));
  assert.notEqual(conflictingDuration[0].meta?.extensionOffer?.quoteStatus, "available", "a contradictory date and duration cannot produce a quote");
  scopedReplies = await ask("Can I extend the camera until Friday?");
  assert.equal(scopedReplies[0].meta.extensionOffer.quoteStatus, "duration_required", "a weekday without a unique date needs clarification");
  assert.notEqual(scopedReplies[0].answerComplete, true, "a request for missing dates is not a resolved inquiry");
  context.priorRenterText = "Can I extend the camera until Friday?";
  context.priorGafferText = scopedReplies[0].text;
  const priceFollowUp = await ask("How much for two days?");
  assert.equal(priceFollowUp[0].meta?.extensionOffer?.quoteStatus, "available", "A price follow-up checks live stock and calculates the selected rental's actual extension price");
  assert.deepEqual(priceFollowUp[0].meta.extensionOffer.availableIndexes, [0], "A price follow-up retains the original item scope");
  assert.equal(priceFollowUp[0].meta.extensionOffer.extraDays, 2);
  context.priorRenterText = "Can I extend the lens until Friday?";
  const unavailablePriceFollowUp = await ask("How much for two days?");
  assert.notEqual(unavailablePriceFollowUp[0].meta?.extensionOffer?.quoteStatus, "available", "A price follow-up never quotes an unavailable item as available");
  context.priorRenterText = "Can I extend the lens for two days?";
  context.priorGafferText = unavailablePriceFollowUp[0].text;
  const shorterOffer = await ask("Just one day?");
  assert.equal(shorterOffer[0].meta?.extensionOffer?.quoteStatus, "available", "A shorter follow-up checks the unavailable item's actual stock again");
  assert.equal(shorterOffer[0].meta.extensionOffer.extraDays, 1);
  assert.deepEqual(shorterOffer[0].meta.extensionOffer.availableIndexes, [1], "Only the requested lens is checked");
  context.priorGafferText = "How many extra days would you like? I’ve shown your actual rental items and original return deadlines below. Nothing changes until the team approves your request.";
  context.priorRenterText = "Can I extend the camera until Friday?";
  scopedReplies = await ask("Two days");
  const scopedOffer = scopedReplies[0].meta.extensionOffer;
  account.emailVerificationRequired = true;
  const unverifiedAccountOffer = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2, requestText: originalRequest });
  assert.equal(unverifiedAccountOffer.quoteStatus, 'unavailable', 'the internal extension preview must honor account email verification');
  assert.deepEqual(unverifiedAccountOffer.items, [], 'unverified accounts receive no booking item or price data');
  delete account.emailVerificationRequired;
  const expectedOffer = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2, requestText: originalRequest });
  assert.equal(scopedOffer.quoteStatus, "available");
  assert.deepEqual(scopedOffer.availableIndexes, [0], "the follow-up retains the camera selection despite another overlapping rental");
  assert.equal(scopedOffer.items[0].listingId, camera._id);
  assert.equal(scopedOffer.items[0].qty, 2);
  assert.equal(scopedOffer.items[0].proposedEnd, end + 2 * 86400000);
  assert.equal(scopedOffer.total, expectedOffer.total, "the chat quote uses the selected booking's real pricing");
  assert.equal(dateOffer.total, expectedOffer.total);
  assert(!scopedOffer.items.some(item => item.listingId === otherListing._id), "the overlapping rental's equipment is never substituted");
  assert.equal(otherBooking.lineItems[0].end, end, "a preview cannot change the other rental");
  assert.equal(stripeCreates, 0, "the conversation never dispatches a payment");
  const outsider = put("accounts", { email: "unrelated-gaffer-renter@example.invalid" });
  put("sessions", { accountId: outsider._id, token: "unrelated-gaffer-renter", expiresAt: Date.now() + 86400000 });
  const foreignPreview = await extensions.gafferPreview.handler(dbContext, { accountId: outsider._id, bookingId: booking._id, extraDays: 2, requestText: originalRequest });
  assert.equal(foreignPreview.quoteStatus, "unavailable", "Gaffer cannot quote another renter's booking");
  assert.deepEqual(foreignPreview.items, [], "another renter's item data is not disclosed");
  const priorRequests = (tables.get("booking_change_requests") ?? []).length;
  await assert.rejects(extensions.request.handler(dbContext, { token: "unrelated-gaffer-renter", bookingId: booking._id, requestKey: "foreign-request-12345", extraDays: 2, lineItemIndexes: [0], expectedAmount: expectedOffer.total, expectedBase: "foreign", requestedReturnTime: "17:00" }));
  assert.equal((tables.get("booking_change_requests") ?? []).length, priorRequests, "an unrelated renter cannot create a request");
  assert.equal(stripeCreates, 0, "an unrelated renter cannot start payment");
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  let replies = await ask("Can I extend the kit by two days?");
  assert.equal(replies[0].replyEvidence, "fixture-booking-evidence", "extension cards carry booking evidence to the commit boundary");
  assert.equal(replies.length, 1);
  const offer = replies[0].meta.extensionOffer;
  assert.equal(offer.quoteStatus, "partial");
  assert.match(replies[0].text, /estimate; the return time can change the price/i, "the untimed Gaffer quote cannot be mistaken for a final price");
  const originalBookingLines = booking.lineItems;
  await db.patch(booking._id, { lineItems: [{ ...lines[0], qty: 0 }] });
  context.booking.items = [{ index: 0, title: lines[0].title, qty: 0, end: "2026-11-13", returnTime: lines[0].returnTime }];
  context.priorRenterText = "Can I extend the kit until Friday?";
  context.priorGafferText = "How many extra days would you like? I’ve shown your actual rental items and original return deadlines below. Nothing changes until the team approves your request.";
  const invalidQuantityReply = await ask("Two days");
  assert.equal(invalidQuantityReply[0].meta.extensionOffer.quoteStatus, "unavailable",
    "the real Gaffer reply handler does not turn malformed source quantity into an extension offer");
  assert.match(invalidQuantityReply[0].meta.extensionOffer.reason, /quantity needs a team check/i);
  assert.notEqual(invalidQuantityReply[0].answerComplete, true,
    "an unquotable malformed booking is not marked as a resolved availability answer");
  await db.patch(booking._id, { lineItems: originalBookingLines });
  context.booking.items = originalContextItems;
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;
  await db.patch(booking._id, { weekendCapUsedPence: undefined });
  const unknownCap = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2 });
  assert.equal(unknownCap.quoteStatus, "unavailable", "a missing historical weekend allowance remains fail-closed");
  await db.patch(booking._id, { weekendCapUsedPence: 0 });
  assert.deepEqual(offer.availableIndexes, [0]);
  assert.equal(offer.total, 20, "the displayed total applies the Pro weekend saving");
  assert.equal(offer.benefit.saving, 20);
  assert.equal(offer.items.length, 1);
  assert.equal(offer.items[0].listingId, camera._id);
  assert.equal(offer.items[0].imageSources[0], "https://cdn.example.invalid/camera-reviewed.jpg");
  assert.equal(offer.items[0].originalEnd, end);
  assert.equal(offer.items[0].originalReturnTime, "17:00");
  assert.equal(offer.items[0].proposedEnd, end + 2 * 86400000);
  assert.equal(offer.unavailableItems.length, 1);
  assert.equal(offer.unavailableItems[0].title, lens.title);
  assert.equal(offer.unavailableItems[0].originalEnd, end);
  assert.equal(offer.unavailableItems[0].originalReturnTime, "16:00");
  assert.equal(offer.unavailableItems[0].imageSources[0], "https://cdn.example.invalid/booked-lens.jpg");
  assert.equal(offer.unavailableItems[0].alternatives[0].listingId, alternate._id);
  assert.equal(offer.unavailableItems[0].alternatives[0].imageSources[0], "https://cdn.example.invalid/alternative-lens.jpg");
  assert.equal(offer.unavailableItems[0].alternatives[0].availability, "available");
  assert.equal(offer.unavailableItems[0].alternatives[0].informationalOnly, true);
  assert.equal(offer.unavailableItems[0].alternatives[0].total, 12, "alternative price uses the same active member benefit");
  await db.patch(booking._id, { weekendCapUsedPence: 8500 });
  const constrainedOffer = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2 });
  const constrainedAlternative = constrainedOffer.unavailableItems[0].alternatives.find(item => item.listingId === alternate._id);
  assert.equal(constrainedAlternative.total, 24, "The substitute price uses only the weekend allowance left after the existing quote");
  await db.patch(booking._id, { weekendCapUsedPence: 0 });

  assert(!offer.unavailableItems[0].alternatives.some(item => item.listingId === incompatibleAlternate._id), "an available but wrong-mount alternative is never offered for this Sony camera kit");
  await db.patch(lens._id, { itemType: undefined, specs: undefined });
  const unknownLens = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2 });
  assert.deepEqual(unknownLens.unavailableItems[0].alternatives, [], "missing original lens type and mount never imply a compatible alternative");
  await db.patch(lens._id, { itemType: "lens", specs: { mount: "E", coverage: "ff" } });
  await db.patch(lensUnit._id, { quantityOwned: undefined });
  const unknownCapacity = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: booking._id, extraDays: 2 });
  assert.equal(unknownCapacity.quoteStatus, "unavailable");
  assert(unknownCapacity.unavailableItems.every(item => item.alternatives.length === 0), "missing stock capacity is a team check, not evidence that an alternative is needed");
  await db.patch(lensUnit._id, { quantityOwned: 1 });
  assert.equal(offer.approvalRequired, true);
  assert.equal(offer.paymentLinkAfterApprovalOnly, true);
  assert.equal(offer.datesChanged, false);
  assert.match(replies[0].text, /original deadline/i);
  assert.equal((tables.get("booking_change_requests") ?? []).length, 0, "a Gaffer preview never submits a request");
  assert.equal(booking.lineItems[0].end, end, "a preview never changes the booking");
  assert.equal(booking.lineItems[1].end, end, "an unavailable item keeps its original deadline");
  assert.equal(Object.hasOwn(offer, "url"), false, "a preview never includes a payment link");

  replies = await ask("I don't need a gimbal, can I extend the camera by two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "an unrelated refusal does not hide the requested extension in chat");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);

  replies = await ask("Can I extend everything except the lens for two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "the actual chat previews only the retained equipment");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);
  assert.match(replies[0].text, /items not included remain due at their original return times/i);
  assert.equal(booking.lineItems[1].end, end, "the excluded lens keeps its original return date");
  assert.equal((tables.get("booking_change_requests") ?? []).length, 0, "an exclusion preview does not submit a request");

  context.priorRenterText = "Can I extend only the camera for two days?";
  context.priorGafferText = replies[0].text;
  let revised = await ask("Actually, make it three days please");
  assert.equal(revised[0].meta?.extensionOffer?.extraDays, 3, "a changed duration after an offer is checked again");
  assert.deepEqual(revised[0].meta?.extensionOffer?.availableIndexes, [0], "the revised duration keeps the original item scope");
  revised = await ask("Could we do three days instead?");
  assert.equal(revised[0].meta?.extensionOffer?.extraDays, 3, "an instead request rechecks the duration");
  assert.deepEqual(revised[0].meta?.extensionOffer?.availableIndexes, [0], "an instead request retains the original item scope");
  revised = await ask("What about three days?");
  assert.equal(revised[0].meta?.extensionOffer?.extraDays, 3, "A duration question after an offer rechecks live availability and price");
  assert.deepEqual(revised[0].meta?.extensionOffer?.availableIndexes, [0], "The revised duration preserves the selected item");
  revised = await ask("Actually, one day for the lens instead");
  assert.equal(revised[0].meta?.extensionOffer?.extraDays, 1, "A revised duration and item are checked together");
  assert.deepEqual(revised[0].meta?.extensionOffer?.availableIndexes, [1], "A changed item does not retain the previous camera scope");
  assert.equal(revised[0].meta?.extensionOffer?.total, 8, "The revised quote uses the lens price");
  const revisedBoth = await ask("Actually, one day for both items instead");
  assert.equal(revisedBoth[0].meta?.extensionOffer?.extraDays, 1, "A revision may select both complete booking lines");
  assert.deepEqual(revisedBoth[0].meta?.extensionOffer?.availableIndexes, [0, 1]);
  assert.equal(revisedBoth[0].meta?.extensionOffer?.total, 28, "A both-items revision uses both actual line quantities and prices");
  const revisedQuantity = await ask("Actually, only one camera instead");
  assert.match(revisedQuantity[0].text, /partial quantity/i, "A quantity revision is explicitly handled rather than reusing the full-line quote");
  assert.notEqual(revisedQuantity[0].meta?.extensionOffer?.quoteStatus, "available");
  const revisedQuantityAndDays = await ask("Actually, one day for one camera instead");
  assert.match(revisedQuantityAndDays[0].text, /partial quantity/i, "A revised duration cannot bypass the quantity guard");
  assert.notEqual(revisedQuantityAndDays[0].meta?.extensionOffer?.quoteStatus, "available");
  const beforeUnsafeScopedRevision = previewCalls;
  await ask("Actually, one or two days for the lens instead");
  await ask("Actually, one day for the unknown tripod instead");
  assert.equal(previewCalls, beforeUnsafeScopedRevision, "Ambiguous durations and unknown items are never silently quoted");
  const beforeAmbiguousRevision = previewCalls;
  await ask("What about three days or five days?");
  assert.equal(previewCalls, beforeAmbiguousRevision, "A choice of durations must not silently select a price or availability window");
  context.earlierMessages = [
    { sender: "renter", text: "Can I extend only the camera?" },
    { sender: "bot", text: "How many extra days would you like?" },
  ];
  context.priorRenterText = "Two days, please!";
  revised = await ask("Could we do three days instead?");
  assert.equal(revised[0].meta?.extensionOffer?.extraDays, 3, "a later revision after a duration answer is checked again");
  assert.deepEqual(revised[0].meta?.extensionOffer?.availableIndexes, [0], "a later revision retains the original camera scope");
  context.earlierMessages[1].text = "How long do you need to upload your ID?";
  const beforeTopicSwitch = previewCalls;
  await ask("Could we do three days instead?");
  assert.equal(previewCalls, beforeTopicSwitch, "a different intervening topic cannot restore stale rental scope");
  context.earlierMessages[1].text = "How many extra days would you like?";
  context.priorRenterText = "2 days for the lens";
  const beforeChangedScope = previewCalls;
  await ask("Could we do three days instead?");
  assert.equal(previewCalls, beforeChangedScope, "a duration answer that changed item scope cannot restore an older selection");
  context.earlierMessages = [];
  context.priorRenterText = "Can I extend only the camera for two days?";
  const previewsBeforeUnrelatedRevision = previewCalls;
  await ask("I need three days to upload my ID");
  assert.equal(previewCalls, previewsBeforeUnrelatedRevision, "a verification deadline is not mistaken for a revised extension");
  replies = await ask("Actually, just the lens please.");
  assert.equal(replies[0].meta?.extensionOffer?.quoteStatus, "unavailable", "a revised selection after an offer must recheck the requested lens");
  assert.deepEqual(replies[0].meta?.extensionOffer?.unavailableItems.map(item => item.title), [lens.title], "the original camera selection cannot survive the renter's correction");
  const previewsBeforeDamageReport = previewCalls;
  await ask("Actually, the lens is broken.");
  assert.equal(previewCalls, previewsBeforeDamageReport, "a damage report is never treated as an extension selection");
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  const spokenReturnDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(end + 2 * 86400000));
  const spokenDateQuote = await ask(`Can I extend only the camera until ${spokenReturnDate}?`);
  assert.equal(spokenDateQuote[0].meta?.extensionOffer?.quoteStatus, "available", "a named return date reaches the existing item-scoped quote");
  assert.equal(spokenDateQuote[0].meta?.extensionOffer?.extraDays, 2);
  assert.deepEqual(spokenDateQuote[0].meta?.extensionOffer?.availableIndexes, [0]);
  const conflictingPreview = await extensions.gafferPreview.handler(dbContext, {
    accountId: account._id, bookingId: booking._id, extraDays: 3, requestText: "Only the camera",
    dateRequestText: "Can I extend until " + spokenReturnDate + "?",
  });
  assert.equal(conflictingPreview.quoteStatus, "duration_required", "a direct natural-date preview cannot override the renter's date with a conflicting duration");
  context.priorRenterText = `Can I extend until ${spokenReturnDate}?`;
  context.priorGafferText = "Which item would you like to extend? Nothing has changed.";
  const afterDateClarification = await ask("Only the camera please");
  assert.equal(afterDateClarification[0].meta?.extensionOffer?.extraDays, 2, "choosing a line retains the previously named return date");
  assert.deepEqual(afterDateClarification[0].meta?.extensionOffer?.availableIndexes, [0]);
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  replies = await ask("I need another two days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "partial", "natural duration wording reaches the live booking preview");
  assert.equal(replies[0].meta.extensionOffer.items[0].proposedEnd, end + 2 * 86400000);
  assert.equal(replies[0].meta.extensionOffer.approvalRequired, true);
  assert.equal(replies[0].meta.extensionOffer.datesChanged, false);

  replies = await ask("Extend the camera and not the lens for two days");
  assert.match(replies[0].text, /which item/i, "an excluded item triggers clarification in the actual chat handler");
  assert.notEqual(replies[0].answerComplete, true, "an item clarification is not a resolved inquiry");
  assert.equal(replies[0].meta, undefined, "no extension offer is generated for an ambiguous exclusion");
  const itemClarification = replies[0].text;

  replies = await ask("Can I extend the camera and the tripod for two days?");
  assert.match(replies[0].text, /which item/i, "the real chat clarifies an item absent from the booking");
  assert.equal(replies[0].meta, undefined, "the chat does not quote only the recognised item");

  replies = await ask("Can I extend the camera body or the lens for two days?");
  assert.match(replies[0].text, /which item/i, "the real chat asks which alternative the renter wants");
  assert.equal(replies[0].meta, undefined, "an either-or request must not offer an arbitrary item");
  const unknownAlternative = await ask("Can I extend the camera or the tripod for two days?");
  assert.match(unknownAlternative[0].text, /which item/i, "the real chat asks about an alternative that is not in the booking");
  assert.equal(unknownAlternative[0].meta, undefined, "an unrecognised alternative cannot become a camera-only quote");
  context.priorRenterText = "Can I extend the camera body or the lens for two days?";
  context.priorGafferText = replies[0].text;
  replies = await ask("The camera, please");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "a follow-up selects only the chosen alternative");
  assert.equal(replies[0].meta.extensionOffer.items[0].proposedEnd, end + 2 * 86400000, "the requested duration survives clarification");
  const requestedDate = new Date(end + 2 * 86400000).toISOString().slice(0, 10);
  context.priorRenterText = `Can I extend the camera or the lens until ${requestedDate}?`;
  context.priorGafferText = "Which item would you like to extend? Nothing has changed.";
  replies = await ask("The camera, please");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "date clarification selects only the requested item");
  assert.equal(replies[0].meta.extensionOffer.items[0].proposedEnd, end + 2 * 86400000, "the requested date survives item clarification");
  context.priorRenterText = `Can I extend the camera until ${requestedDate}?`;
  context.priorGafferText = replies[0].text;
  replies = await ask("Actually, just the lens please.");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "unavailable", "a corrected item after a dated offer is checked again");
  assert.deepEqual(replies[0].meta.extensionOffer.unavailableItems.map(item => item.title), [lens.title]);
  context.priorGafferText = "Which item would you like to extend? Nothing has changed.";
  context.priorRenterText = `Can I extend the camera or the lens until ${requestedDate} at 6pm?`;
  replies = await ask("The camera, please");
  assert.equal(replies[0].meta?.extensionOffer?.quoteStatus, "available");
  assert.equal(replies[0].meta.extensionOffer.items[0].returnTime, "18:00", "item clarification keeps the exact clock specified in the earlier turn");
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  replies = await ask("Extend one camera for two days");
  assert.match(replies[0].text, /partial quantity/i, "the real chat explains why it cannot quote one of two camera units");
  assert.notEqual(replies[0].answerComplete, true, "an unsupported partial quantity is not a resolved inquiry");
  assert.equal(replies[0].meta, undefined, "a partial-quantity request never receives a full-line quote");

  context.priorRenterText = "Extend the camera but not the lens for two days";
  context.priorGafferText = itemClarification;
  replies = await ask("The camera, please");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "a short item clarification continues the original extension workflow");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);
  assert.equal(replies[0].meta.extensionOffer.items[0].proposedEnd, end + 2 * 86400000, "the original requested duration is retained");
  const callsBeforeUnrelatedAnswer = previewCalls;
  await ask("The camera is broken");
  assert.equal(previewCalls, callsBeforeUnrelatedAnswer, "an unrelated problem is not treated as an extension selection");
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  context.earlierMessages = [
    { sender: "renter", text: "Extend the camera but not the lens" },
    { sender: "bot", text: "Which item would you like to extend? Nothing has changed." },
  ];
  context.priorRenterText = "The camera, please";
  context.priorGafferText = "How many extra days would you like? I’ve shown your actual rental items and original return deadlines below. Nothing changes until the team approves your request.";
  const beforeDocumentQuestion = previewCalls;
  await ask("I need 2 days to upload my ID");
  assert.equal(previewCalls, beforeDocumentQuestion, "the real chat handler must not quote an extension when the renter changes to a document question");
  await ask("I need two more days to upload my ID");
  assert.equal(previewCalls, beforeDocumentQuestion, "a verification deadline question must not trigger a live extension preview");
  await ask("Can I extend my verification deadline?");
  assert.equal(previewCalls, beforeDocumentQuestion, "a request about the verification deadline is not an equipment extension");
  replies = await ask("Two days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "duration clarification retains the item chosen in the immediately preceding clarification");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "the unselected lens must not silently enter the quote");
  context.earlierMessages = [
    { sender: "renter", text: "Extend the camera but not the lens" },
    { sender: "system", text: "Your notification preferences were updated." },
    { sender: "bot", text: "Which item would you like to extend? Nothing has changed." },
    { sender: "system", text: "The conversation is ready." },
  ];
  replies = await ask("Two days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "system updates do not interrupt the item-selection conversation");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "system updates must not expand the selected rental items");
  context.earlierMessages.push({ sender: "owner", text: "Let's discuss another option." });
  replies = await ask("Two days");
  assert.match(replies[0].text, /which item/i, "a team reply ends the earlier selection context");
  assert.equal(replies[0].meta, undefined, "a team reply cannot carry an old item selection into a new quote");
  context.earlierMessages.pop();
  context.earlierMessages = [
    { sender: "renter", text: "Extend the camera for two days" },
    { sender: "owner", text: "Let's discuss another option." },
  ];
  context.priorRenterText = undefined;
  replies = await ask("Two days");
  assert.match(replies[0].text, /which item/i, "a team reply prevents an older request from supplying the item scope");
  assert.equal(replies[0].meta, undefined, "a duration answer cannot revive a request from before a team reply");
  context.earlierMessages = [
    { sender: "renter", text: "Extend the camera but not the lens" },
    { sender: "bot", text: "Which item would you like to extend? Nothing has changed." },
  ];
  context.priorRenterText = "The camera, please";
  context.priorRenterText = "I'd like just the camera, please, if that's possible for this shoot.";
  replies = await ask("Two days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "natural punctuation and a longer answer retain the selected camera");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);
  context.priorRenterText = "I'm not sure";
  replies = await ask("Two days");
  assert.match(replies[0].text, /which item/i, "an unrecognised earlier choice cannot become an all-item quote");
  assert.equal(replies[0].meta, undefined);
  context.priorRenterText = "Both items, please";
  replies = await ask("Two days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "partial", "an explicit all-item choice remains supported");
  context.earlierMessages = undefined;
  context.priorRenterText = "The camera, please";
  replies = await ask("Two days");
  assert.match(replies[0].text, /which item/i, "missing clarification history never silently expands a selected item to the entire rental");
  assert.equal(replies[0].meta, undefined);
  context.priorRenterText = undefined;
  context.priorGafferText = undefined;

  replies = await ask("Can I extend the camera body and the lens by two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "partial", "an explicit multi-item request includes both the available camera and unavailable lens");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);
  assert.deepEqual(replies[0].meta.extensionOffer.unavailableItems.map(item => item.title), [lens.title], "the unavailable named item keeps its original return deadline in the offer");
  replies = await ask("Can I extend the camera but not the lens by two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "the real handler prices only the positively selected line");
  assert.deepEqual(replies[0].meta.extensionOffer.items.map(item => item.title), [camera.title]);
  replies = await ask("Please extend the camera two days and the lens three days");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "duration_required", "different durations are clarified before any price or availability claim");
  assert.equal(Object.hasOwn(replies[0].meta.extensionOffer, "total"), false);

  const paidPendingBooking = put("bookings", {
    status: "pending_verification",
    checkoutPaidAt: Date.now(),
    verificationProvider: "didit",
    lineItems: [{ listingId: camera._id, title: camera.title, qty: 3, start: end + 86400000, end: end + 2 * 86400000 }],
  });
  const paidPendingReservation = put("reservations", {
    bookingId: paidPendingBooking._id,
    listingId: camera._id,
    inventoryUnitId: cameraUnit._id,
    qty: 3,
    start: end + 86400000,
    end: end + 2 * 86400000,
    status: "hold",
    source: "site",
    holdExpiresAt: Date.now() + 60000,
  });
  replies = await ask("Can I extend only the camera by two days?");
  const paidHoldOffer = replies[0].meta.extensionOffer;
  assert.equal(paidHoldOffer.quoteStatus, "unavailable", "A paid pending-verification booking reserves extension stock");
  assert.equal(paidHoldOffer.unavailableItems[0].title, camera.title);
  assert.equal(paidHoldOffer.unavailableItems[0].originalEnd, end, "The unavailable item retains its original return date");
  assert.equal(paidHoldOffer.unavailableItems[0].originalReturnTime, "17:00", "The unavailable item retains its original return time");
  assert.match(replies[0].text, /original deadline/i);
  assert.equal(booking.lineItems[0].end, end, "A stock-checked extension suggestion never changes the current booking");
  delete paidPendingBooking.checkoutPaidAt;
  replies = await ask("Can I extend only the camera by two days?");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "An unpaid pending basket does not consume extension stock");
  paidPendingReservation.status = "cancelled";

  replies = await ask("Can I keep the camera 3 more days?");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 3, "natural keep-item duration wording reaches the live extension quote");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "an item-specific request prices only the named camera");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);

  replies = await ask("Can I extend the booked lens by two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "unavailable", "a specifically requested unavailable item is not replaced by another available basket item");
  assert.deepEqual(replies[0].meta.extensionOffer.unavailableItems.map(item => item.title), [lens.title]);
  assert.equal(replies[0].meta.extensionOffer.items.length, 0, "the available camera is not quoted when only the lens was requested");
  assert.match(replies[0].text, /original deadline/i);

  replies = await ask("Can I extend only the camera by two days?");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "available", "the exact selected line gets its own quote");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0]);
  assert.deepEqual(replies[0].meta.extensionOffer.items.map(item => item.title), [camera.title]);

  replies = await ask("Can I extend the camera by two days 3 hours?");
  assert.notEqual(replies[0].meta?.extensionOffer?.quoteStatus, "available", "the real handler does not quote only the days when the renter also requests hours");
  assert.equal(replies[0].meta?.extensionOffer?.total, undefined, "an incomplete duration cannot produce a price");
  assert.match(replies[0].text, /nothing has changed|nothing changes/i);

  replies = await ask("Can I extend the camera by 2 to 3 days?");
  assert.notEqual(replies[0].meta?.extensionOffer?.quoteStatus, "available", "an uncertain range must not produce a firm extension quote");
  assert.equal(replies[0].meta?.extensionOffer?.total, undefined);

  replies = await ask("Can I extend the camera for about another day?");
  assert.notEqual(replies[0].meta?.extensionOffer?.quoteStatus, "available", "an approximate singular duration must not produce a firm extension quote");
  assert.equal(replies[0].meta?.extensionOffer?.total, undefined);

  replies = await ask("Can I extend the camera for one day and another day?");
  assert.notEqual(replies[0].meta?.extensionOffer?.quoteStatus, "available", "the handler must not underquote an additive duration");
  assert.equal(replies[0].meta?.extensionOffer?.total, undefined);

  replies = await ask("Can I extend the projector by two days?");
  assert.equal(replies[0].meta?.extensionOffer, undefined, "an item not in the current rental never falls back to quoting the full basket");
  assert.match(replies[0].text, /couldn’t match that item/i);
  assert.match(replies[0].text, /Nothing has changed/i);

  replies = await ask("Can I keep this booking until Friday?");
  const durationOffer = replies[0].meta.extensionOffer;
  assert.equal(durationOffer.quoteStatus, "duration_required");
  assert.equal(durationOffer.items.length, 2);
  assert(durationOffer.items.every(item => item.availability === "unchecked"));
  assert.equal(Object.hasOwn(durationOffer, "total"), false, "no duration means no invented quote");
  assert.equal((tables.get("booking_change_requests") ?? []).length, 0);
  const tillWeekdayReplies=await ask('Can I keep this booking till Friday?');
  assert.equal(tillWeekdayReplies[0].meta.extensionOffer.quoteStatus,'duration_required','The real handler asks for a duration instead of guessing a weekday date');
  const weekendReplies=await ask('Can I keep this booking over the weekend?');
  assert.equal(weekendReplies[0].meta.extensionOffer.quoteStatus,'duration_required','Weekend requests reach the extension workflow without guessing their dates');
  assert.equal(Object.hasOwn(weekendReplies[0].meta.extensionOffer,'total'),false,'An ambiguous weekend does not produce a price');
  const weekendCamera=await ask('Can I keep the camera over the weekend?');
  assert.equal(weekendCamera[0].meta.extensionOffer.quoteStatus,'duration_required');
  assert.deepEqual(weekendCamera[0].meta.extensionOffer.items.map(item=>item.listingId),[camera._id],'An item-specific weekend request does not select the whole basket');

  context.priorGafferText = replies[0].text;
  assert.match(context.priorGafferText, /How many extra days would you like/i);
  context.priorRenterText = "Can I keep this booking until Friday?";
  context.priorGafferText='How many extra days or weeks do you need?';const mixedPreviewCount=previewCalls;const mixedUnitReply=await ask('One');assert.equal(previewCalls,mixedPreviewCount,'an ambiguous number does not trigger a stock or price quote');assert.match(mixedUnitReply[0].text,/days or weeks/i);context.priorGafferText='How many extra days would you like?';
  context.priorGafferText='How many extra days or weeks do you need?';const beforeLargeAmbiguity=previewCalls;const largeMixedReply=await ask('Twenty-one');assert.equal(previewCalls,beforeLargeAmbiguity);assert.match(largeMixedReply[0].text,/days or weeks/i,'larger spelled-out durations also request their unit');
  context.earlierMessages=[{sender:'renter',text:'Can I extend only the camera?'},{sender:'bot',text:'How many extra days or weeks do you need?'}];context.priorRenterText='One';context.priorGafferText=mixedUnitReply[0].text;const clarifiedWeek=await ask('One week');assert.equal(clarifiedWeek[0].meta.extensionOffer.extraDays,7,'a clarified week becomes seven days');assert.deepEqual(clarifiedWeek[0].meta.extensionOffer.availableIndexes,[0],'the clarified duration retains the original item scope');context.earlierMessages=undefined;context.priorRenterText='Can I keep this booking until Friday?';context.priorGafferText='How many extra days would you like?';
  const previewsBeforeDurationAnswer = previewCalls;
  replies = await ask("2 days");
  assert.equal(previewCalls, previewsBeforeDurationAnswer + 1, "a duration follow-up runs the same live stock-and-price preview");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 2);
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "partial", "the duration follow-up preserves the partial-stock boundary");
  context.priorRenterText = "Can I extend only the camera?";
  replies = await ask("2 days");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "a duration answer retains the previously requested item rather than quoting the entire booking");
  assert.equal(replies[0].meta.extensionOffer.unavailableItems.length, 0);
  replies = await ask("Two days, please!");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 2, "a polite duration answer reaches the real extension preview");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "punctuation must not lose the previous item scope");
  replies = await ask("Could we do two days?");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 2, "a conversational duration answer reaches the real extension preview");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "the conversational answer retains the previously selected item");
  replies = await ask("Make it three days, please");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 3, "a natural change-of-duration answer reaches the booking preview");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "a revised duration retains only the selected rental item");
  replies = await ask("2 days for both items");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "partial", "an explicit all-items follow-up overrides the earlier item scope");
  context.priorRenterText = "Can I extend only the camera?";
  replies = await ask("2 days for the booked lens");
  assert.equal(replies[0].meta.extensionOffer.quoteStatus, "unavailable", "a newly specified item overrides the earlier scope");
  assert.deepEqual(replies[0].meta.extensionOffer.unavailableItems.map(item => item.title), [lens.title]);
  replies = await ask("2 days for camera body");
  assert.deepEqual(replies[0].meta.extensionOffer.availableIndexes, [0], "a duration answer naming the actual listing gets an item-specific quote");
  assert.equal(replies[0].meta.extensionOffer.extraDays, 2);
  context.priorRenterText = "";
  context.priorGafferText = "";

  const beforePreviewCalls = previewCalls;
  replies = await ask("Do you rent extension cords?");
  assert.equal(previewCalls, beforePreviewCalls, "extension cords must not trigger rental extension quoting");
  assert.equal(replies[0].meta?.extensionOffer, undefined);

  const conflictPool = put("inventory_units", { name: "Shared extension pool", quantityOwned: 4 });
  const conflictCamera = put("listings", {
    active: true, category: "camera", title: "Conflict test camera", slug: "conflict-test-camera", itemType: "camera-body",
    depositAmount: 200, specs: { mount: "E", coverage: "ff" }, pricing: { daily: 10 }, components: [{ inventoryUnitId: conflictPool._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/conflict-camera.jpg"],
  });
  const conflictLens = put("listings", {
    active: true, category: "lens", title: "Conflict test lens", slug: "conflict-test-lens", itemType: "lens",
    depositAmount: 100, specs: { mount: "E", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
    pricing: { daily: 8 }, components: [{ inventoryUnitId: conflictPool._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/conflict-lens.jpg"],
  });
  const unbookableAlternative = put("listings", {
    active: true, category: "lens", title: "Unbookable shared-pool lens", slug: "unbookable-shared-pool-lens", itemType: "lens", demandScore: 1000,
    depositAmount: 100, specs: { mount: "E", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
    pricing: { daily: 9 }, components: [{ inventoryUnitId: conflictPool._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/unbookable-alternative.jpg"],
  });
  const conflictAlternativePool = put("inventory_units", { name: "Bookable alternative lens pool", quantityOwned: 1 });
  const conflictAlternative = put("listings", {
    active: true, category: "lens", title: "Bookable conflict alternative", slug: "bookable-conflict-alternative", itemType: "lens",
    depositAmount: 100, specs: { mount: "E", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
    pricing: { daily: 8 }, components: [{ inventoryUnitId: conflictAlternativePool._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/bookable-conflict-alternative.jpg"],
  });
  const minimumAlternativePool = put("inventory_units", { name: "Long minimum alternative lens pool", quantityOwned: 1 });
  const minimumAlternative = put("listings", {
    active: true, category: "lens", title: "Three-day minimum alternative lens", itemType: "lens", minimumRentalDays: 3, demandScore: 2000,
    depositAmount: 100, specs: { mount: "E", coverage: "ff", tier: "premium", lensClass: "af", lensFocal: "24-70" },
    pricing: { daily: 8 }, components: [{ inventoryUnitId: minimumAlternativePool._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/minimum-alternative.jpg"],
  });
  const conflictEnd = end + 10 * 86400000;
  const conflictStart = conflictEnd - 86400000;
  const conflictBooking = put("bookings", {
    ...approval, accountId: account._id, guestEmail: account.email, status: "active", pickupTime: "10:00", returnTime: "17:00",
    lineItems: [
      { listingId: conflictCamera._id, title: conflictCamera.title, qty: 1, start: conflictStart, end: conflictEnd, returnTime: "17:00" },
      { listingId: conflictLens._id, title: conflictLens.title, qty: 1, start: conflictStart, end: conflictEnd, returnTime: "16:00" },
    ], subtotal: 18, total: 18, depositAmount: 0,
  });
  put("reservations", { bookingId: conflictBooking._id, listingId: conflictCamera._id, inventoryUnitId: conflictPool._id, qty: 1, start: conflictStart, end: conflictEnd, status: "active", source: "site" });
  put("reservations", { bookingId: conflictBooking._id, listingId: conflictLens._id, inventoryUnitId: conflictPool._id, qty: 1, start: conflictStart, end: conflictEnd, status: "active", source: "site" });
  put("reservations", { bookingId: "external-shared-pool-rental", inventoryUnitId: conflictPool._id, qty: 3, start: conflictEnd + 86400000, end: conflictEnd + 3 * 86400000, status: "confirmed", source: "site" });
  const conflictOffer = await extensions.gafferPreview.handler(dbContext, { accountId: account._id, bookingId: conflictBooking._id, extraDays: 2 });
  assert.equal(conflictOffer.quoteStatus, "partial", "live capacity allows one item but blocks the combined extension");
  assert.deepEqual(conflictOffer.availableIndexes, [0], "the individually bookable camera remains in the available set");
  assert.equal(conflictOffer.items.some(item => item.index === 1), false, "the conflicting original lens is not mislabeled as extendable");
  assert.equal(conflictOffer.unavailableItems[0].index, 1);
  assert.equal(conflictOffer.unavailableItems[0].originalEnd, conflictEnd, "the conflicting original retains its agreed return date");
  assert.equal(conflictOffer.unavailableItems[0].originalReturnTime, "16:00", "the conflicting original retains its agreed return time");
  assert.match(conflictOffer.unavailableItems[0].reason, /conflicts with another selected item/i);
  const suggestedIds = conflictOffer.unavailableItems[0].alternatives.map(item => String(item.listingId));
  assert(suggestedIds.length > 0, "a combination-capacity conflict offers checked alternatives");
  assert.equal(suggestedIds.includes(String(minimumAlternative._id)), false, "A substitute with a longer minimum is not quoted for a shorter extension");
  assert.equal(suggestedIds.includes(String(unbookableAlternative._id)), false, "an alternative that fails the combined live stock check is never suggested");
  assert(suggestedIds.includes(String(conflictAlternative._id)), "a compatible alternative that passes the combined live stock check is suggested");
  assert(conflictOffer.unavailableItems[0].alternatives.every(item => item.availability === "available" && item.informationalOnly === true), "alternatives remain informational and stock-checked");
  const laterReturnOffer = await extensions.renterAlternatives.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: conflictBooking._id, extraDays: 2, lineItemIndexes: [0,1], requestedReturnTime: "18:00",
  });
  const laterSubstitute = laterReturnOffer.unavailableItems.find(item => item.index === 1).alternatives.find(item => item.listingId === conflictAlternative._id);
  assert.equal(laterSubstitute.days, 2, "substitute duration uses its own pickup");
  const originalConflictLines = conflictBooking.lineItems;
  const { _id: _candidateId, ...retainedListingDefaults } = conflictAlternative;
  const retainedListing = put("listings", {
    ...retainedListingDefaults, title: "Retained maintenance kit", itemType: "accessory", demandScore: 0,
    components: [...conflictAlternative.components],
  });

  await db.patch(conflictBooking._id, { lineItems: [...originalConflictLines, {
    listingId: retainedListing._id, title: retainedListing.title, qty: 1,
    start: conflictEnd + 86400000, end: conflictEnd + 3 * 86400000, pickupTime: "10:00", returnTime: "19:00",
  }] });
  const retainedReservation = put("reservations", { bookingId: conflictBooking._id, listingId: retainedListing._id,
    inventoryUnitId: conflictAlternativePool._id, qty: 1, start: conflictEnd + 86400000, end: conflictEnd + 3 * 86400000,
    status: "confirmed", source: "site" });
  const retainedStockCheck = await extensions.renterAlternatives.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: conflictBooking._id, extraDays: 2, lineItemIndexes: [0,1], requestedReturnTime: "18:00",
  });
  assert.equal(retainedStockCheck.notSelectedItems.length, 1, "The retained rental is outside the extension selection");
  assert(!retainedStockCheck.unavailableItems.find(item => item.index === 1).alternatives.some(item => item.listingId === conflictAlternative._id),
    "An extension substitute cannot use stock already committed to another unchanged line of the same booking");
  const retainedBeforeExtension = {
    ...conflictBooking.lineItems[2], start: conflictStart, end: conflictEnd - 86400000,
  };
  await db.patch(conflictBooking._id, { lineItems: [...originalConflictLines, retainedBeforeExtension] });
  await db.patch(retainedReservation._id, { start: retainedBeforeExtension.start, end: retainedBeforeExtension.end });
  const retainedStockAvailable = await extensions.renterAlternatives.handler(dbContext, {
    token: "gaffer-extension-renter", bookingId: conflictBooking._id, extraDays: 2, lineItemIndexes: [0,1], requestedReturnTime: "18:00",
  });
  assert(retainedStockAvailable.unavailableItems.find(item => item.index === 1).alternatives.some(item => item.listingId === conflictAlternative._id),
    "A retained item using the same stock on earlier dates does not hide a later substitute");
  await db.patch(conflictBooking._id, { lineItems: originalConflictLines });
  await db.delete(retainedReservation._id);

  assert.equal(laterSubstitute.dailyRate, 8, "a 32-hour substitute uses the two-day rate even when the incumbent extension spans 50 hours");

  assert.equal(conflictBooking.lineItems[0].end, conflictEnd, "an alternative preview leaves the available item's return date unchanged");
  assert.equal(conflictBooking.lineItems[1].end, conflictEnd, "an alternative preview leaves the conflicting item's original due date unchanged");

  // A stale cached discount cannot make an otherwise payable extension free.
  delete process.env.STRIPE_SECRET_KEY;
  process.env.RENTAL_CHECKOUT_ENABLED = "false";
  process.env.ADMIN_TOKEN = "fixture-zero-extension-admin";
  const encore = put("accounts", { email: "encore-zero@example.invalid", loyaltyEligible: true, loyaltyPercent: 100 });
  put("sessions", { accountId: encore._id, token: "encore-zero", expiresAt: Date.now() + 86400000 });
  const zeroUnit = put("inventory_units", { name: "Zero-price extension unit", quantityOwned: 2 });
  const zeroListing = put("listings", {
    active: true, category: "camera", title: "Zero-price extension camera", slug: "zero-price-camera",
    depositAmount: 100, pricing: { daily: 5 }, components: [{ inventoryUnitId: zeroUnit._id, qty: 1 }],
    reviewedImageUrls: ["https://cdn.example.invalid/zero-price-camera.jpg"],
  });
  const zeroStart = start, zeroEnd = end;
  const zeroBooking = put("bookings", {
    ...approval, accountId: encore._id, guestEmail: encore.email, status: "active",
    lineItems: [{ listingId: zeroListing._id, title: zeroListing.title, qty: 1, start: zeroStart, end: zeroEnd, returnTime: "17:00" }],
    pickupTime: "10:00", returnTime: "17:00", subtotal: 10, total: 110, depositAmount: 100,
  });
  put("reservations", { bookingId: zeroBooking._id, listingId: zeroListing._id, inventoryUnitId: zeroUnit._id, qty: 1, start: zeroStart, end: zeroEnd, status: "active", source: "site" });
  const zeroQuote = await extensions.quote.handler(dbContext, { token: "encore-zero", bookingId: zeroBooking._id, extraDays: 2 });
  assert.equal(zeroQuote.available, true, zeroQuote.reason);
  assert.equal(zeroQuote.priceDelta, 10, "a stale 100% cached Encore field is not trusted without the server's clean completed-rental history");
  const extensionThread=put("chat_threads",{accountId:encore._id,bookingId:zeroBooking._id,escalated:false,gafferGeneration:7,updatedAt:Date.now()-1000});
  const zeroArgs={
    token: "encore-zero", bookingId: zeroBooking._id, requestKey: "fixture-zero-extension-0001",
    extraDays: 2, expectedAmount: 10, expectedBase: zeroQuote.baseLines, requestedReturnTime: "17:00",
  };
  const zeroRequest = await extensions.request.handler(dbContext, zeroArgs);
  assert.equal(extensionThread.gafferGeneration,8,"A priced extension starts a new human handoff generation");
  assert.equal(await load("convex/chat.ts")._setEscalated.handler(dbContext,{accountId:encore._id,bookingId:zeroBooking._id,escalated:true,expectedGeneration:7,tgMessageId:1234}),false,"An old Telegram receipt cannot be attached to the extension handoff");
  assert.equal(extensionThread.tgMessageId,undefined);
  assert.equal((await extensions.request.handler(dbContext,zeroArgs)).requestId,zeroRequest.requestId,"The request retry returns the same extension");
  assert.equal(extensionThread.gafferGeneration,8,"An idempotent retry does not create another handoff");
  const zeroPending = await db.get(zeroRequest.requestId);
  assert.equal(zeroPending.status, "pending");
  assert.equal(zeroPending.stripePaymentLinkId, undefined);
  const zeroRequestMessage = (tables.get("messages") ?? []).find(message => message.bookingId === zeroBooking._id && message.meta?.kind === "extension_request");
  assert.match(zeroRequestMessage.text, /awaiting team approval.*until the extension is confirmed\./i, "the request keeps the original deadline until the extension is confirmed");
  assert.equal(zeroBooking.lineItems[0].end, zeroEnd, "the renter request does not change the due date");
  const extensionModules = { rentalExtensions: extensions, rentalExtensionPayments: extensionPayments };
  const ownerContext = {
    db,
    scheduler: { runAfter: async () => {} },
    runQuery: async (reference, args) => {
      const [moduleName, functionName] = reference.split(".");
      return extensionModules[moduleName][functionName].handler(ownerContext, args);
    },
    runMutation: async (reference, args) => {
      if (reference === "adminAuth.assertAdminInternal") {
        assert.equal(args.token, process.env.ADMIN_TOKEN);
        return true;
      }
      const [moduleName, functionName] = reference.split(".");
      return extensionModules[moduleName][functionName].handler(ownerContext, args);
    },
    runAction: async (reference, args) => {
      const [moduleName, functionName] = reference.split(".");
      return extensionModules[moduleName][functionName].handler(ownerContext, args);
    },
  };
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  const reviewedState = await extensions.state.handler(dbContext, { token: process.env.ADMIN_TOKEN, bookingId: zeroBooking._id, admin: true });
  const reviewedRequest = reviewedState.requests.find(request => request.id === zeroRequest.requestId);
  assert.ok(reviewedRequest?.decisionSnapshot, "the admin must review the current extension before approving it");
  const approved = await extensionPayments.approve.handler(ownerContext, {
    token: process.env.ADMIN_TOKEN, requestId: zeroRequest.requestId, reason: "Approved priced extension", expectedDecisionSnapshot: reviewedRequest.decisionSnapshot,
  });
  assert.equal(approved.ok, true);
  const approvedPrice = await db.get(zeroRequest.requestId);
  assert.equal(approvedPrice.status, "awaiting_payment");
  assert.equal(approvedPrice.priceDelta, 10);
  assert.equal(approvedPrice.paymentLinkUrl, "https://checkout.stripe.com/c/pay/cs_test_earned_extension");
  assert.equal(stripeSession.amount_total, 1000, "Stripe payment link uses the same server-computed price as the renter quote");
  assert.equal(zeroBooking.lineItems[0].end, zeroEnd, "approval and payment-link creation do not change rental dates");
  assert.equal(zeroBooking.total, 110);
  assert.equal(stripeCreates, 1);
  const paymentMessage = (tables.get("messages") ?? []).find(message => message.bookingId === zeroBooking._id && message.meta?.kind === "extension_payment");
  assert.equal(paymentMessage.meta.amount, 10, "the chat payment offer and Stripe amount match the quote");

  console.log("Gaffer extensions: active-rental status gates, explicit and ambiguous duration intent, mixed live stock, original deadlines, canonical images, alternatives, active membership prices, stale Encore rejection, and quote/chat/Stripe payment parity.");

})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { originalReturnDeadlineNote, plannerAlternativeCards, plannerClarificationQuestion, plannerServiceUrl, shouldRunRentalPlanner } = load("convex/lib/gafferRentalPlanner.ts");
const renter = text => ({ sender: "renter", text });
const bot = text => ({ sender: "bot", text });
assert(shouldRunRentalPlanner([renter("Please find alternatives")]));
assert(shouldRunRentalPlanner([renter("Please find alternatives"), { sender: "system", text: "Booking update" }, bot("Proactive card")]));
assert(!shouldRunRentalPlanner([renter("Please find alternatives"), { sender: "owner", text: "I am checking." }, { sender: "system", text: "Booking update" }]));
assert(shouldRunRentalPlanner([bot("Would you like me to suggest alternatives?"), renter("Yes please, for 3 November at 10am.")]));
assert(shouldRunRentalPlanner([renter("Please suggest alternatives"), bot("What dates would you like?"), renter("3 November at 10am")]));
assert(shouldRunRentalPlanner([renter("Please suggest alternatives"), { sender: "system", text: "Booking updated" }, bot("What dates would you like?"), { sender: "system", text: "Reminder sent" }, renter("3 November at 10am")]), "automatic booking messages cannot interrupt the renter's alternatives request");
assert(shouldRunRentalPlanner([bot("Would you like me to suggest alternatives?"), { sender: "system", text: "Reminder sent" }, renter("Yes please, for 3 November at 10am.")]));
assert(!shouldRunRentalPlanner([renter("Please suggest alternatives"), bot("What dates would you like?"), { sender: "owner", text: "I'll take over" }, { sender: "system", text: "Reminder sent" }, renter("3 November at 10am")]), "system messages cannot carry permission across a human takeover");
assert(!shouldRunRentalPlanner([renter("Please suggest alternatives"), bot("What dates would you like?"), renter("No, cancel that for 3 November")]));
assert(!shouldRunRentalPlanner([bot("Would you like delivery or alternatives?"), renter("Yes")]));
assert(!shouldRunRentalPlanner([renter("No alternatives"), bot("Would you like me to check alternatives?"), renter("No thanks")]));
assert(!shouldRunRentalPlanner([bot("Would you like me to check alternatives?"), renter("Yes, but only the original on Friday.")]));
assert(!shouldRunRentalPlanner([renter("No alternatives"), { sender: "owner", text: "I will help." }, renter("Yes")]), "permission cannot cross an owner handoff");
assert(shouldRunRentalPlanner([renter("Please find alternatives under £50 per day")]), "an explicit daily budget reaches the budget-aware planner");
assert(shouldRunRentalPlanner([renter("Please suggest alternatives up to £200 for the whole rental")]), "an explicit total budget reaches the budget-aware planner");
assert(!shouldRunRentalPlanner([renter("Please find alternatives under £50")]), "an unspecified budget basis must not become an unrestricted quote");
assert(!shouldRunRentalPlanner([renter("Please find alternatives under £50 per day but only Sony")]), "an unverified brand restriction remains binding");
assert(!shouldRunRentalPlanner([renter("Do not find alternatives under £50 per day")]), "negated search must not authorize a substitute");
assert(!shouldRunRentalPlanner([renter("My camera is damaged")]));
const cameraQuestion = bot("How many cameras would you like?");
assert(shouldRunRentalPlanner([renter("Please find alternatives"), cameraQuestion, renter("Two, please.")]), "the app's quantity follow-up resumes the scoped planner");
assert(shouldRunRentalPlanner([renter("Please find alternatives"), cameraQuestion, renter("Two cameras and one lens.")]));
assert(!shouldRunRentalPlanner([renter("Please find alternatives"), cameraQuestion, renter("One lens.")]), "an unrelated category cannot count as confirmation of camera quantity");
assert(!shouldRunRentalPlanner([renter("No alternatives"), cameraQuestion, renter("Two, please.")]));
assert(!shouldRunRentalPlanner([renter("Please find alternatives"), cameraQuestion, { sender: "owner", text: "I will help" }, renter("Two, please.")]));
assert(shouldRunRentalPlanner([renter("Please find alternatives"), bot("What pickup and return dates should I check?"), renter("20/11/2030 to 22/11/2030")]));
const clarification = { generation: 3, enquiry: null, cards: [], quoteClarification: "camera", reply: "This remote text must never be posted." };
assert.equal(plannerClarificationQuestion(clarification, 3), cameraQuestion.text);
assert.equal(plannerClarificationQuestion(clarification, 4), null, "stale quote clarification cannot be posted");
assert.equal(plannerClarificationQuestion({ ...clarification, quoteClarification: "constructor" }, 3), null);
assert.equal(plannerClarificationQuestion({ ...clarification, enquiry: {} }, 3), null, "a question is not mixed with a separate quote");
const item = { listingId: "lens", title: "Sony lens", slug: "sony-lens", total: 50, perDay: 50, availableUnits: 1, start: "2030-01-02", end: "2030-01-03", pickupTime: "10:00", returnTime: "18:00" };
const result = { generation: 3, cards: [{ item }], enquiry: { timed: true, stockVerified: true, start: item.start, end: item.end, pickupTime: item.pickupTime, returnTime: item.returnTime, days: 2, requests: [{ lines: [{ listingId: "lens", alternative: true }] }] } };
assert.equal(plannerAlternativeCards(result, 3, Date.UTC(2029, 0, 1)).length, 1);
const requestedItem = { ...item, listingId: "requested-camera", title: "Sony FX3 camera", slug: "sony-fx3" };
const alternativeItem = { ...item, listingId: "alternative-lens", title: "Sony FX6 camera", slug: "sony-fx6" };
const mixedOptions = plannerAlternativeCards({
  generation: 3,
  cards: [{ item: requestedItem }, { item: alternativeItem }],
  enquiry: {
    ...result.enquiry,
    requests: [{ lines: [
      { listingId: "requested-camera", alternative: false },
      { listingId: "alternative-lens", alternative: true },
    ] }],
  },
}, 3, Date.UTC(2029, 0, 1));
assert.deepEqual(mixedOptions.map(option => [option.listingId, option.optionType]), [
  ["requested-camera", "requested"],
  ["alternative-lens", "alternative"],
], "a verified mixed result keeps available requested items separate from substitutes");
assert.match(originalReturnDeadlineNote([{ title: "Sony FX3 camera", end: Date.UTC(2030, 0, 5), returnTime: "17:00" }]), /Current return deadlines: Sony FX3 camera due 5 Jan 2030 at 17:00 London/);
assert.match(originalReturnDeadlineNote([]), /Current return deadlines are shown in your booking/);
const requestedOptions = Array.from({ length: 4 }, (_, index) => ({
  listingId: `requested-${index}`,
  title: `Requested camera ${index}`,
  slug: `requested-camera-${index}`,
  total: 40 + index,
  perDay: 40 + index,
  availableUnits: 1,
  start: item.start,
  end: item.end,
  pickupTime: item.pickupTime,
  returnTime: item.returnTime,
}));
const substitute = { ...alternativeItem, listingId: "substitute", title: "Substitute camera", slug: "substitute-camera" };
const cappedMixed = plannerAlternativeCards({ generation: 3, cards: [...requestedOptions, substitute].map(item => ({ item })), enquiry: { ...result.enquiry, requests: [{ lines: [...requestedOptions.map(item => ({ listingId: item.listingId, alternative: false })), { listingId: "substitute", alternative: true }] }] } }, 3, Date.UTC(2029, 0, 1));
assert.equal(cappedMixed.length, 4, "the existing four-card ceiling remains bounded");
assert(cappedMixed.some(option => option.optionType === "requested") && cappedMixed.some(option => option.optionType === "alternative"), "a four-request mixed result reserves a card for its substitute");
const repeatedListing = plannerAlternativeCards({ generation: 3, cards: [{ item: requestedItem }, { item: alternativeItem }], enquiry: { ...result.enquiry, requests: [{ lines: [{ listingId: "requested-camera", alternative: true }, { listingId: "requested-camera", alternative: false }, { listingId: "alternative-lens", alternative: true }] }] } }, 3, Date.UTC(2029, 0, 1));
assert.equal(repeatedListing.filter(option => option.listingId === "requested-camera").length, 1, "repeated listing references render once");
assert.equal(repeatedListing.find(option => option.listingId === "requested-camera").optionType, "requested", "an explicitly requested line wins over a duplicate alternative reference");
assert.equal(plannerAlternativeCards(result, 4).length, 0, "stale generations cannot produce cards");
assert.equal(plannerAlternativeCards({ ...result, enquiry: { ...result.enquiry, stockVerified: false } }, 3).length, 0, "combined stock must pass");
assert.equal(plannerAlternativeCards({ ...result, cards: [{ item: { ...item, availableUnits: 0 } }] }, 3).length, 0);
const withWindow = (start, end, pickupTime, returnTime, days) => ({ ...result, cards: [{ item: { ...item, start, end, pickupTime, returnTime } }], enquiry: { ...result.enquiry, start, end, pickupTime, returnTime, days } });
assert.equal(plannerAlternativeCards(withWindow("2030-02-31", "2030-03-04", "10:00", "18:00", 2), 3).length, 0, "normalized invalid calendar dates are rejected");
assert.equal(plannerAlternativeCards(withWindow("2030-01-02", "2030-01-02", "18:00", "10:00", 1), 3).length, 0, "return must follow pickup");
assert.equal(plannerAlternativeCards(withWindow(item.start, item.end, item.pickupTime, item.returnTime, 1), 3).length, 0, "quoted duration must match the time window");
assert.equal(plannerAlternativeCards({ ...result, cards: [{ item: { ...item, slug: "../admin" } }] }, 3).length, 0, "invalid listing paths are rejected");
const safeMedia = plannerAlternativeCards({ ...result, cards: [{ item: { ...item, image: "javascript:alert(1)", imageSources: ["//evil.invalid/img", "https://user:pass@example.invalid/photo", "/gear/photo.webp", "https://example.invalid/photo"] } }] }, 3, Date.UTC(2029, 0, 1))[0];
assert.equal(safeMedia.heroImage, undefined);
assert.deepEqual(safeMedia.imageSources, ["/gear/photo.webp", "https://example.invalid/photo"]);
assert.equal(plannerServiceUrl("https://dbcinemarentals.com/api/internal/gaffer-rental-planner"), "https://dbcinemarentals.com/api/internal/gaffer-rental-planner");
for (const url of ["http://dbcinemarentals.com/api/internal/gaffer-rental-planner", "https://dbcinemarentals.com.evil.invalid/api/internal/gaffer-rental-planner", "https://dbcinemarentals.com/other"]) assert.equal(plannerServiceUrl(url), null);
console.log("PASS planner alternatives: stock, generation and service origin guards");

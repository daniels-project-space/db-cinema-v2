const assert = require("node:assert/strict");
const fs = require("node:fs");
const { load } = require("./lib/rentalTestHarness.cjs");

const { applySharedTimePair, assertCheckoutTimeMode, checkoutSameDayPickupBoundary, selectSharedTimePair, shouldStartSharedCheckoutTimes, uniqueCheckoutTimeKey } = load("shared/checkoutTimeSelection.ts");
const { checkoutDurationUpsellDays } = load("shared/checkoutDurationOffers.ts");
const { rentalPricingDays } = load("shared/rentalDuration.ts");
const { cartReplacementSnapshot, assertReplacementSnapshot } = load("shared/cartReplacementSet.ts");
const pairs = [
  { pickupTime: "09:00", returnTime: "12:00" },
  { pickupTime: "10:00", returnTime: "14:00" },
  { pickupTime: "11:00", returnTime: "13:00" },
];

assert.deepEqual(selectSharedTimePair(pairs, "10:00", "14:00"), pairs[1], "Keeps an exact valid shared pair");
assert.deepEqual(selectSharedTimePair(pairs, "10:00", "13:00", "pickup"), pairs[1], "Changing pickup keeps it and chooses a compatible return");
assert.deepEqual(selectSharedTimePair(pairs, "10:00", "13:00", "return"), pairs[2], "Changing return keeps it and chooses a compatible pickup");
assert.equal(selectSharedTimePair(pairs, "12:00", "13:00", "pickup"), null, "Never silently replace the pickup time the renter selected with another pickup");
assert.equal(selectSharedTimePair(pairs, "10:00", "15:00", "return"), null, "Never silently replace the return time the renter selected with another return");
assert.equal(selectSharedTimePair([], "10:00", "14:00"), null, "No shared availability fails closed");
const alternativePairs = [
  { pickupTime: "10:00", returnTime: "20:00" },
  { pickupTime: "10:00", returnTime: "14:00" },
  { pickupTime: "10:00", returnTime: "16:00" },
];
assert.deepEqual(selectSharedTimePair(alternativePairs, "10:00", "17:00", "pickup"), alternativePairs[2], "Changing pickup keeps the closest available return, not the first server result");
assert.deepEqual(selectSharedTimePair([...alternativePairs].reverse(), "10:00", "15:00", "pickup"), alternativePairs[1], "Equally close returns choose the earlier time regardless of server order");
const alternativePickups = [
  { pickupTime: "09:00", returnTime: "17:00" },
  { pickupTime: "15:00", returnTime: "17:00" },
  { pickupTime: "13:00", returnTime: "17:00" },
];
assert.deepEqual(selectSharedTimePair(alternativePickups, "14:00", "17:00", "return"), alternativePickups[2], "Changing return keeps the closest available pickup, with earlier time breaking ties");
assert.doesNotThrow(() => assertCheckoutTimeMode(0, 0), "An unchanged schedule mode accepts its quote");
assert.throws(() => assertCheckoutTimeMode(0, 1), /Schedule setting changed/, "A quote from the previous schedule mode cannot overwrite the new mode");
assert.throws(() => assertCheckoutTimeMode(0, 2), /Schedule setting changed/, "Switching away and back cannot revive a stale quote");
assert.equal(shouldStartSharedCheckoutTimes([{ pickupTime: "10:00", returnTime: "11:00" }, {}]), true, "A partially saved basket keeps shared defaults active for the remaining items");
assert.equal(shouldStartSharedCheckoutTimes([{ pickupTime: "10:00", returnTime: "11:00" }, { pickupTime: "10:00", returnTime: "11:00" }]), false, "A fully timed basket opens individual overrides by default");
assert.equal(shouldStartSharedCheckoutTimes([{ pickupTime: "10:00", returnTime: "11:00" }, { pickupTime: "12:00", returnTime: "13:00" }]), false, "Existing independent times remain independent after reload");

const start = "2030-11-06", end = "2030-11-08";
const items = [
  { key: "one", listingId: "same-listing", start, end, days: 3, perDay: 100, total: 300 },
  { key: "two", listingId: "same-listing", start, end, days: 3, perDay: 100, total: 300 },
];
const mixedDates = [items[0], { ...items[1], end: start, pickupTime: "21:00" }];
assert.equal(checkoutSameDayPickupBoundary(mixedDates, "20:00"), "20:00", "A mixed kit uses the displayed shared pickup even on its multi-day row");
assert.equal(checkoutSameDayPickupBoundary(mixedDates, ""), "21:00", "An empty shared row cannot backdate a return past an existing pickup");
assert.equal(checkoutSameDayPickupBoundary(items, "21:00"), "", "An entirely multi-day kit can return the following morning");
const updated = applySharedTimePair(items, [270, 270], "10:00", "11:00");
assert(updated.every(item => item.pickupTime === "10:00" && item.returnTime === "11:00"), "Every kit line receives the selected clocks");
assert(updated.every(item => item.days === 3 && item.total === 270 && item.perDay === 90), "Each line receives its server-quoted total and exact duration days");
assert.equal(new Set(updated.map(item => item.key)).size, 2, "Duplicate product lines retain unique cart keys after shared-time updates");
assert.equal(uniqueCheckoutTimeKey("same", ["same", "same|1"]), "same|2", "An individual update can rejoin a duplicate quantity without colliding keys");
assert.equal(uniqueCheckoutTimeKey("same", ["other"]), "same", "An unused key stays stable");
assert.equal(checkoutDurationUpsellDays(2, 3), 3, "Checkout surfaces the three-day duration offer at two billable days");
assert.equal(checkoutDurationUpsellDays(6, 7), 7, "Checkout surfaces the seven-day duration offer at six billable days");
assert.equal(checkoutDurationUpsellDays(1, 2), null, "Checkout does not suggest a duration offer outside an eligible boundary");
assert.equal(checkoutDurationUpsellDays(3, 4), null, "Checkout does not repeat the three-day offer after it is reached");
assert.equal(checkoutDurationUpsellDays(2, null), null, "An invalid extension does not advertise an offer");
for (const { startDate, endDate, nextDate, returnTime, expectedDays, expectedNextDays } of [
  { startDate: "2027-03-26", endDate: "2027-03-27", nextDate: "2027-03-28", returnTime: "11:00", expectedDays: 2, expectedNextDays: 2 },
  { startDate: "2027-10-28", endDate: "2027-10-30", nextDate: "2027-10-31", returnTime: "10:00", expectedDays: 2, expectedNextDays: 4 },
  { startDate: "2027-03-22", endDate: "2027-03-27", nextDate: "2027-03-28", returnTime: "11:00", expectedDays: 6, expectedNextDays: 6 },
  { startDate: "2027-10-24", endDate: "2027-10-30", nextDate: "2027-10-31", returnTime: "10:00", expectedDays: 6, expectedNextDays: 8 },
]) {
  const day = date => Date.parse(`${date}T00:00:00Z`);
  const before = rentalPricingDays(day(startDate), day(endDate), "10:00", returnTime);
  const after = rentalPricingDays(day(startDate), day(nextDate), "10:00", returnTime);
  assert.equal(before, expectedDays);
  assert.equal(after, expectedNextDays);
  assert.equal(checkoutDurationUpsellDays(before, after), null, "A London clock change cannot advertise the wrong billable duration");
}
assert.throws(() => applySharedTimePair(items, [270], "10:00", "11:00"), /kit changed/i, "A stale partial quote cannot update only part of the kit");
const snapshot = cartReplacementSnapshot(items);
assert.throws(() => assertReplacementSnapshot([{ ...items[0], listingId: "different" }, items[1]], snapshot), /basket changed/i, "A same-size replacement invalidates the pending quote");
assert.throws(() => assertReplacementSnapshot([items[1], items[0]], snapshot), /basket changed/i, "Reordering cannot apply totals to the wrong lines");
assert.doesNotThrow(() => assertReplacementSnapshot(items.map(item => ({ ...item, heroImage: "updated.jpg" })), snapshot), "A catalogue image refresh does not invalidate the quote");
assert.throws(() => applySharedTimePair(items, [270, -1], "10:00", "11:00"), /price could not be verified/i, "Invalid prices fail before any state is applied");
assert.throws(() => applySharedTimePair(items.map(item => ({ ...item, end: start })), [270, 270], "22:00", "09:00"), /Return must be after pickup/i, "Invalid same-date order fails closed");
for (const invalid of ["not-a-date", "2030-02-30", ""]) {
  assert.throws(() => applySharedTimePair(items.map(item => ({ ...item, start: invalid })), [270, 270], "10:00", "11:00"), /valid rental dates/i, "Invalid dates must never become January 1970 or a different calendar day");
}
const checkout = fs.readFileSync("src/app/checkout/page.tsx", "utf8");
assert.match(checkout, /const \[defaultSharedMode,\s*setDefaultSharedMode\] = useState\(true\)/, "checkout defaults to one shared time pair for the whole kit");
assert.match(checkout, /Same times for all items[\s\S]*checked=\{sharedRentalTimes\}/, "the basket-wide time option is visibly enabled by default");
assert.match(checkout, /useSharedTimes=\{sharedRentalTimes\}/, "the default shared choice reaches each item's availability-checked selector");
const timeControl = fs.readFileSync("src/components/cart/CartItemTimes.tsx", "utf8");
const cartProvider = fs.readFileSync("src/components/cart/CartProvider.tsx", "utf8");
assert.match(timeControl, /cartReplacementSnapshot\(cart\.items\)[\s\S]*await quoteWhileRentalCheckoutEnabled\(quoteEnabledRef\.current,\s*\(\) => (?:withCheckoutReadDeadline\()?priceQuote/, "Snapshot is captured before the checkout-gated asynchronous quote");
assert.match(timeControl, /await cart\.updateAllTimesAsync\([^;]*expectedBasket\)/, "The quoted snapshot accompanies the shared time update");
assert.match(timeControl, /await cart\.updateAllTimesAsync\([^;]*expectedBasket\);\s*onSharedTimeSelected\?\.\(prefer,/, "Only a successfully applied shared quote reports the explicitly selected clock");
assert.match(checkout, /const sharedTimeSelected = \(_field:[\s\S]*?if \(currentSchedulePreference \|\| !automaticSharedTimes\.current\) return;\s*automaticSharedTimes\.current = false;\s*setDefaultSharedMode\(false\)/, "A successfully applied automatic shared pair immediately unlocks independent per-item overrides");
assert.match(checkout, /const shouldShareTimes = shouldStartSharedCheckoutTimes\(items\);\s*automaticSharedTimes\.current = shouldShareTimes;\s*setDefaultSharedMode\(shouldShareTimes\)/, "Partially saved schedules retain shared defaults while complete schedules fall back to independent editing");
assert.match(timeControl, /await cart\.updateDatesAsync\([^;]*\{ expectedBasket \}/, "The quoted snapshot also accompanies individual time updates");
assert.match(timeControl, /const modeVersion = timeMode\.current\.version;[\s\S]*await quoteWhileRentalCheckoutEnabled\(quoteEnabledRef\.current,\s*\(\) => (?:withCheckoutReadDeadline\()?priceQuote\([\s\S]*assertCheckoutTimeMode\(modeVersion, timeMode\.current\.version\);[\s\S]*cart\.updateDates/, "Default times reject a quote if the schedule mode changed");
assert.match(timeControl, /const modeVersion = timeMode\.current\.version;[\s\S]*await quoteWhileRentalCheckoutEnabled\(quoteEnabledRef\.current,\s*\(\) => (?:withCheckoutReadDeadline\()?priceQuote\([\s\S]*assertCheckoutTimeMode\(modeVersion, timeMode\.current\.version\);[\s\S]*if \(useSharedTimes\)/, "The current schedule mode is checked after the quote and before either update");
assert.match(cartProvider, /assertReplacementSnapshot\(current, expectedBasket,/, "The provider rejects a changed basket before applying all totals");
const durationControl = fs.readFileSync("src/components/cart/CartThirdDayOffer.tsx", "utf8");
assert.match(durationControl, /const extendedDays = adjustedRentalDays\(item, addDaysIso\(item\.end, 1\)\);[\s\S]*checkoutDurationUpsellDays\(item\.days, extendedDays\)/, "Checkout offers use the billable duration of the extended return date");
assert.match(durationControl, /const expectedBasket = cartReplacementSnapshot\(cart\.items\)[\s\S]*await withCheckoutReadDeadline\(refreshStock/, "Duration quotes capture the basket before refreshing availability");
assert.match(durationControl, /preserveMembership: true, expectedBasket/, "Applying a duration quote rejects a basket changed before React rerenders");
assert.match(cartProvider, /uniqueCheckoutTimeKey\(baseKey, current\.filter\(i => i\.key !== key\)/, "Individual updates retain separate keys for duplicate quantities");
console.log("PASS checkout shared times: preferred available pairs, all-line synchronization, exact-duration pricing, duplicate-key safety, and stale/invalid quote guards.");

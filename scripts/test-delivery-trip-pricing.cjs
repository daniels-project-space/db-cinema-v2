const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");

const { priceScheduledDeliveryGroups } = load("shared/deliveryTripPricing.ts");
const first = Date.UTC(2031, 0, 3);
const next = Date.UTC(2031, 0, 4);
const last = Date.UTC(2031, 0, 5);
const clock = (pickupTime = "10:00", returnTime = "18:00") => ({ pickupTime, returnTime });
const period = (start, end, ...itemClocks) => ({ start, end, listingIds: itemClocks.map(() => "same-listing"), itemClocks });

function quote(periods) {
  const trips = [];
  const results = priceScheduledDeliveryGroups(periods, cargo => {
    trips.push(cargo.map(({ groupIndex, itemIndex }) => `${groupIndex}:${itemIndex}`));
    return cargo.length === 1
      ? { oneWayFee: 17, roundTripFee: 33, vehicle: "motorcycle", load: 1 }
      : { oneWayFee: 23, roundTripFee: 46, vehicle: "car", load: cargo.length };
  });
  return { trips, results };
}

assert.deepEqual(quote([{ start: first, end: next, listingIds: ["camera"] }]), { trips: [], results: null });
assert.deepEqual(quote([period(first, next, clock()), period(first, last, { pickupTime: "10:00" })]), { trips: [], results: null });
assert.throws(() => quote([{ start: first, end: next, listingIds: ["camera"], itemClocks: [] }]), /fresh check/);
assert.throws(() => quote([period(first, first, clock("12:00", "11:00"))]), /return must be after pickup/i);
assert.throws(() => quote([period(first, next, clock("9:00"))]), /invalid rental time/i);

const single = quote([period(first, next, clock())]);
assert.deepEqual(single.trips, [["0:0"]], "Identical outbound and return cargo use the same tariff once");
assert.deepEqual(single.results, [{ oneWayFee: 17, roundTripFee: 33, vehicle: "motorcycle", load: 1 }], "A single rental retains the legacy £33 round trip, including odd-currency rounding");

const commonOutbound = quote([period(first, next, clock()), period(first, last, clock())]);
assert.deepEqual(commonOutbound.trips, [["0:0", "1:0"], ["0:0"], ["1:0"]]);
assert.deepEqual(commonOutbound.results, [
  { oneWayFee: 12, roundTripFee: 29, vehicle: "car", load: 2 },
  { oneWayFee: 11, roundTripFee: 28, vehicle: "car", load: 2 },
], "A common departure is charged once, split by period, and each scheduled collection still has its own cost");

const commonReturn = quote([period(first, last, clock()), period(next, last, clock())]);
assert.deepEqual(commonReturn.trips, [["0:0"], ["1:0"], ["0:0", "1:0"]]);
assert.deepEqual(commonReturn.results, [
  { oneWayFee: 17, roundTripFee: 29, vehicle: "motorcycle", load: 1 },
  { oneWayFee: 17, roundTripFee: 28, vehicle: "motorcycle", load: 1 },
], "Two separately delivered rental periods can share a collection, with metadata describing the outbound trip");

const separateClocks = quote([period(first, next, clock("10:00", "17:00"), clock("11:00", "18:00"))]);
assert.deepEqual(separateClocks.trips, [["0:0"], ["0:1"]]);
assert.deepEqual(separateClocks.results, [{ oneWayFee: 34, roundTripFee: 66, vehicle: "motorcycle", load: 1 }], "Identical dates with different clocks are independent courier runs");

const crossingCargo = quote([period(first, next, clock("10:00", "17:00"), clock("10:00", "18:00"), clock("11:00", "17:00"), clock("11:00", "18:00"))]);
assert.deepEqual(crossingCargo.trips, [["0:0", "0:1"], ["0:2", "0:3"], ["0:0", "0:2"], ["0:1", "0:3"]], "Matching listing names and cargo counts cannot pair different physical items");
assert.deepEqual(crossingCargo.results, [{ oneWayFee: 46, roundTripFee: 92, vehicle: "car", load: 2 }]);

const reversed = quote([period(first, last, clock()), period(first, next, clock())]);
assert.deepEqual(reversed.results.map(({ oneWayFee }) => oneWayFee), [11, 12], "The earlier reporting period gets a tied pound regardless of input order");
const proportional = quote([period(first, next, clock(), clock()), period(first, last, clock())]);
assert.deepEqual(proportional.results.map(({ oneWayFee }) => oneWayFee), [15, 8], "Shared fares allocate by actual item count without losing any pounds");

const dstDate = Date.UTC(2031, 9, 26);
assert.throws(() => quote([period(dstDate, dstDate, clock("01:30", "18:00"))]), /ambiguous or does not exist/i, "London clock ambiguity cannot silently combine trips");
assert.throws(() => priceScheduledDeliveryGroups([period(first, next, clock())], () => ({ oneWayFee: 20, roundTripFee: 19 })), /invalid charge/i);
assert.deepEqual(priceScheduledDeliveryGroups([period(first, next, clock())], () => ({ oneWayFee: 0, roundTripFee: 0 })), [{ oneWayFee: 0, roundTripFee: 0 }]);

console.log("PASS physical courier trips: exact London clocks, duplicate cargo, paired rounding, split fares, provisional estimates and legacy reporting periods.");

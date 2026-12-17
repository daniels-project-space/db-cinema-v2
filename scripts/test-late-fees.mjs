import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
const { load } = createRequire(import.meta.url)("./lib/rentalTestHarness.cjs");
const { hasAmbiguousBookingLateRate, hasAmbiguousLateRate, lateDailyRate, lateFeeQuote, returnCustodyPricing } = load("convex/lib/lateFee.ts");

const camera = { title: "Camera", start: Date.UTC(2026, 8, 29), end: Date.UTC(2026, 8, 30), dailyRate: 100 };

test("return custody charges the collected quantity and preserves legacy decisions", () => {
  const returned = Date.parse("2026-09-30T09:01:00Z");
  const lens = {...camera, title:"Uncollected lens", lineInstanceId:"lens", qty:1, dailyRate:90,lateRateBasis:"unit-v1"};
  const custody = [{lineInstanceId:"camera",handedOver:1},{lineInstanceId:"lens",handedOver:0}];
  const perUnit = {...camera,lineInstanceId:"camera", qty:3, dailyRate:12.50,lateRateBasis:"unit-v1"};
  const booking = {lineItems:[perUnit,lens],returnTime:"10:00"};
  const price = rate => returnCustodyPricing({...booking,lineItems:[rate,lens]},custody);
  assert.equal(lateFeeQuote(returnCustodyPricing(booking).lineItems,"10:00",returned).amount,127.50);
  assert.equal(lateFeeQuote(price(perUnit).lineItems,"10:00",returned).amount,12.50);
  assert.equal(lateFeeQuote(price({...perUnit,lateRateBasis:"line-v1",dailyRate:37.50}).lineItems,"10:00",returned).amount,12.50);
  assert.equal(hasAmbiguousBookingLateRate(price({...perUnit,lateRateBasis:"line-v1",dailyRate:37.51}),returned),true);
  assert.equal(hasAmbiguousBookingLateRate(price({...perUnit,lateRateBasis:undefined}),returned),true);
});

test("no late fee at the agreed London return time", () => {
  assert.equal(lateFeeQuote([camera], "10:00", Date.parse("2026-09-30T09:00:00Z")).amount, 0);
});

test("one commenced day immediately after the return time, two after the next due time", () => {
  assert.equal(lateFeeQuote([camera], "10:00", Date.parse("2026-09-30T09:01:00Z")).amount, 100);
  assert.equal(lateFeeQuote([camera], "10:00", Date.parse("2026-10-01T08:59:00Z")).amount, 100);
  assert.equal(lateFeeQuote([camera], "10:00", Date.parse("2026-10-01T09:01:00Z")).amount, 200);
});

test("the return deadline has an exact boundary even within its clock minute", () => {
  const due = Date.parse("2026-09-30T09:00:00Z");
  assert.equal(lateFeeQuote([camera], "10:00", due - 1, "exact").amount, 0);
  assert.equal(lateFeeQuote([camera], "10:00", due, "exact").amount, 0);
  assert.equal(lateFeeQuote([camera], "10:00", due + 1, "exact").amount, 100);
  assert.equal(lateFeeQuote([camera], "10:00", due + 86400000, "exact").amount, 100);
  assert.equal(lateFeeQuote([camera], "10:00", due + 86400001, "exact").amount, 200);
  assert.equal(lateFeeQuote([camera], "10:00", due + 1).amount, 0, "saved return decisions retain minute precision");
});

test("rates are item-specific and absent legacy rates are never charged automatically", () => {
  const old = { title: "Legacy light", start: camera.start, end: camera.end };
  const quote = lateFeeQuote([camera, old], "10:00", Date.parse("2026-10-01T09:01:00Z"));
  assert.equal(quote.amount, 200);
  assert.deepEqual(quote.breakdown.map((line) => line.amount), [200, 0]);
});

test("legacy bookings without an agreed return time cannot be charged automatically", () => {
  assert.equal(lateFeeQuote([camera], null, Date.parse("2026-10-02T12:00:00Z")).amount, 0);
});

test("London daylight-saving change uses the local return slot", () => {
  const line = { ...camera, end: Date.UTC(2026, 9, 25) };
  assert.equal(lateFeeQuote([line], "10:00", Date.parse("2026-10-25T10:00:00Z")).amount, 0);
  assert.equal(lateFeeQuote([line], "10:00", Date.parse("2026-10-25T10:01:00Z")).amount, 100);
});

test("new line provenance distinguishes per-unit and total rates without guessing legacy quantities", () => {
  const returned = Date.parse("2026-10-01T09:01:00Z");
  const unit = { ...camera, qty: 3, dailyRate: 12.50, lateRateBasis: "unit-v1" };
  const line = { ...unit, dailyRate: 37.50, lateRateBasis: "line-v1" };
  const legacy = { ...camera, qty: 3, dailyRate: 12.50 };
  assert.equal(lateDailyRate(unit), 37.50);
  assert.equal(lateDailyRate(line), 37.50);
  assert.equal(lateFeeQuote([unit, line], "10:00", returned).amount, 150);
  assert.equal(hasAmbiguousLateRate([unit, line], "10:00", returned), false);
  assert.equal(hasAmbiguousLateRate([legacy], "10:00", returned), true);
  assert.equal(lateFeeQuote([legacy], "10:00", returned).amount, 25, "historical saved decisions retain their original quote");
  assert.equal(lateDailyRate({ ...unit, qty: 0 }), null);
  assert.equal(lateDailyRate({ ...unit, dailyRate: NaN }), null);
  assert.equal(lateDailyRate({ ...unit, qty: 1, physicalAllocation: { version: "component-allocation-v1" } }), null, "component replacement pricing needs separate reconciliation");
  const complimentary = { ...unit, dailyRate: 0, lateRateBasis: "line-v1" };
  assert.equal(lateDailyRate(complimentary), 0);
  assert.equal(hasAmbiguousLateRate([complimentary, unit], "10:00", returned), false);
  assert.equal(lateFeeQuote([complimentary, unit], "10:00", returned).amount, 75);
  const single = { ...camera, qty: 1, lateRateBasis: "unit-v1" };
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [single], returnTime: "10:00", discount: 10 }, returned), true, "basket discounts do not prove a contractual daily late rate");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, checkoutAccessoryOffer: true }], returnTime: "10:00", discount: 0 }, returned), true, "accessory promotions need rate review");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [single], returnTime: "10:00", discount: 0 }, returned), false);
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, start: single.end - 6 * 86400000 }], returnTime: "10:00", discount: 0 }, returned), true, "duration-tier pricing needs contractual daily-rate review");
  const nonMidnight = { ...single, start: Date.parse("2026-11-01T23:00:00Z"), end: Date.parse("2026-11-03T00:00:00Z") };
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [nonMidnight], returnTime: "10:00" }, Date.parse("2026-11-04T12:00:00Z")), true, "three UTC date labels cannot bypass the duration guard with a 25-hour timestamp span");
  const dst = { ...single, start: Date.parse("2026-10-24T23:00:00Z"), end: Date.parse("2026-10-26T00:00:00Z") };
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [dst], returnTime: "10:00" }, Date.parse("2026-10-27T12:00:00Z")), true, "the London DST change cannot bypass UTC date-label review");
  const dstClocks = { ...single, start: Date.UTC(2026,9,24), end: Date.UTC(2026,9,25), pickupTime: "00:00", returnTime: "23:59" };
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [dstClocks], returnTime: "10:00" }, Date.parse("2026-10-27T12:00:00Z")), true, "fallback DST creates a third priced day despite crossing only one date boundary");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, start: Number.MAX_SAFE_INTEGER }], returnTime: "10:00" }, returned), true, "invalid timestamps fail closed");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, pickupTime: "bad", returnTime: "bad" }] }, returned), true, "invalid rental clocks fail closed");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [single], returnTime: null }, returned), true, "a missing agreed return time must not silently omit an overdue line");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, returnTime: null }], returnTime: "10:00" }, returned), true, "an explicitly missing per-item deadline must not inherit the booking time");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [{ ...single, end: Date.UTC(2026, 9, 2) }], returnTime: null }, returned), false, "an item returned before its due date cannot be late even without a clock time");
  assert.equal(hasAmbiguousBookingLateRate({ lineItems: [single], returnTime: null }, Date.parse("2026-09-30T12:00:00Z")), true, "on the due day a missing return time prevents determining lateness");
});

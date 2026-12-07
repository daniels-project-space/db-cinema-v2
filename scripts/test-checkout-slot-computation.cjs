const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { db, load, put } = require("./lib/rentalTestHarness.cjs");

const { forCheckoutTimeSlots } = load("convex/availability.ts");
const { RENTAL_TIME_SLOTS, STOCK_DAY } = load("shared/rentalWindow.ts");
const checkedAt = Date.UTC(2030, 0, 1);
const start = Date.UTC(2030, 5, 8);
const unit = put("inventory_units", { name: "One unit", active: true, quantityOwned: 1 });
const listing = put("listings", {
  title: "Shared camera",
  active: true,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const state = put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: checkedAt });
const line = (index) => ({
  listingId: listing._id, start: start + index * STOCK_DAY, end: start + index * STOCK_DAY, qty: 1,
});

(async () => {
  const format = Intl.DateTimeFormat.prototype.formatToParts;
  const now = Date.now;
  let clockConversions = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function (...args) {
    clockConversions++;
    return format.apply(this, args);
  };
  Date.now = () => checkedAt;
  try {
    const items = Array.from({ length: 8 }, (_, index) => line(index));
    const validPairs = RENTAL_TIME_SLOTS.flatMap((pickupTime, index) =>
      RENTAL_TIME_SLOTS.slice(index + 1).map((returnTime) => ({ pickupTime, returnTime })));
    const pickupsBeforeNoon = validPairs.filter(pair => pair.returnTime === "12:00").map(pair => pair.pickupTime);
    for (const precision of [true, false]) {
      unit.quantityOwned = precision ? 1 : 2; // The legacy full-day buffer overlaps the next day.
      state.cursor = JSON.stringify({ version: precision ? 2 : 1, turnaroundBufferMinutes: 60, checkedAt });
      for (const [mode, request] of [
        ["shared", { items, returnTime: "12:00" }],
        ["mixed", { items: items.map((item, index) => index % 2 ? { ...item, pickupTime: "10:00", returnTime: "12:00" } : item), returnTime: "12:00" }],
        ["fixed", { items: items.map(item => ({ ...item, pickupTime: "10:00", returnTime: "12:00" })) }],
      ]) {
        clockConversions = 0;
        const startedAt = performance.now();
        const slots = await forCheckoutTimeSlots.handler({ db }, request);
        const elapsedMs = Math.round(performance.now() - startedAt);
        assert.equal(slots.stockStatus, "fresh");
        assert.deepEqual(slots.unavailableLineIndices, []);
        assert.deepEqual(slots.pickupBoundarySlots, RENTAL_TIME_SLOTS);
        assert.deepEqual(slots.returnBoundarySlots, RENTAL_TIME_SLOTS);
        if (mode === "fixed") assert.equal(slots.validPairs.length, RENTAL_TIME_SLOTS.length ** 2);
        else {
          assert.deepEqual(slots.validPairs, validPairs);
          assert.deepEqual(slots.pickupSlots, pickupsBeforeNoon);
        }
        const result = createHash("sha256").update(JSON.stringify(slots)).digest("hex").slice(0, 12);
        console.log({ precision, mode, result, clockConversions, elapsedMs });
        const maxConversions = mode === "fixed" ? 160 : 1_475;
        assert(clockConversions < maxConversions, `London conversions for ${mode} checkout exceeded ${maxConversions}: ${clockConversions}`);
      }
    }
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = format;
    Date.now = now;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

// Stage 14: one availability rule for date-only and timed requests, and
// physical-stock-based handling of Hygglo RENTED listing markers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");
const availability = load("convex/availability.ts");
const { assertRentalInventory } = load("convex/lib/rentalInventory.ts");
const { londonRentalInstant } = load("shared/rentalWindow.ts");
const { isHyggloRentedMarker, explicitUnavailableDates } = load("shared/listingDateBlocks.ts");

const day = 86400000;
const ctx = { db };
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const rented = (ms, productId = 1) => JSON.stringify({ date: iso(ms), productId, type: "RENTED" });
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); passed++; };

putFreshSharedStock();
const unit = (name, quantityOwned) => put("inventory_units", { name, quantityOwned, active: true });
const listing = (title, components, extra = {}) => put("listings", { title, slug: title, active: true, components, unavailableDates: [], ...extra });
const exact = (unitId, startDay, startTime, endDay, endTime, qty = 1) => put("reservations", {
  source: "hygglo", stockWindowVersion: 2, turnaroundBufferMinutes: 60, inventoryUnitId: unitId,
  start: londonRentalInstant(startDay, startTime), end: londonRentalInstant(endDay, endTime) + 3600000, qty, status: "confirmed", endExclusive: true,
});
// Hygglo rows without exact clocks occupy whole London days plus the buffer past midnight.
const legacyDay = (unitId, startDay, endDay, qty = 1) => put("reservations", {
  source: "hygglo", inventoryUnitId: unitId, start: startDay, end: endDay, qty, status: "confirmed",
});

const listingCheck = (l, start, end, times = {}) => availability.forListing.handler(ctx, { listingId: l._id, start, end, ...times });
const cartCheck = async (l, start, end, times = {}, items = []) => (await availability.forCartLines.handler(ctx, { items: [...items, { listingId: l._id, start, end, ...times }] })).lines.at(-1);
const slots = (l, start, end, items = []) => availability.forTimeSlots.handler(ctx, { listingId: l._id, start, end, items });
const calendar = (l, monthStart, rangeStart) => availability.forCalendar.handler(ctx, { listingId: l._id, monthStart, items: [], ...(rangeStart !== undefined ? { rangeStart } : {}) });

async function parity(label, l, start, end, expectAvailable) {
  const [li, cart, ts, cal] = await Promise.all([
    listingCheck(l, start, end),
    cartCheck(l, start, end),
    slots(l, start, end),
    calendar(l, Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), 1), start === end ? undefined : start),
  ]);
  const slotOk = (ts.validPairs ?? []).length > 0;
  const day = cal[iso(end)];
  eq(li.available > 0, expectAvailable, label + ": listing date-only");
  eq(cart.ok, expectAvailable, label + ": cart date-only");
  eq(slotOk, expectAvailable, label + ": time slots");
  eq(day.ok, expectAvailable, label + ": calendar");
  return { li, cart, ts, day };
}

(async () => {
  // ---- RC1: A7 III style, previous Hygglo rental ends the day before (7 listings share one body) ----
  const dec27 = Date.UTC(2030, 11, 27), dec28 = dec27 + day;
  const a7iii = unit("Sony A7 III", 1);
  legacyDay(a7iii._id, Date.UTC(2030, 11, 24), dec27);
  const a7iiiListings = ["28-70", "16-35", "Body Kit", "DJI RS2", "RS2", "body", "70-200 kit"].map(name =>
    listing("A7 III " + name, [{ inventoryUnitId: a7iii._id, qty: 1 }], name === "Body Kit" ? { minimumRentalDays: 2 } : {}));
  for (const l of a7iiiListings) {
    const end = l.minimumRentalDays === 2 ? dec28 + day : dec28;
    const r = await parity(l.title + " 28 Dec", l, dec28, end, true);
    eq(r.li.partial ?? false, false, l.title + ": full handover day after previous return is not partial");
    const before = await listingCheck(l, dec27, dec27 + ((l.minimumRentalDays ?? 1) - 1) * day);
    eq(before.available, 0, l.title + ": 27 Dec stays unavailable while the body is out");
  }
  // Multi-day ranges starting on the boundary day.
  const body = a7iiiListings[5];
  await parity("A7 III body 28-29 Dec", body, dec28, dec28 + day, true);
  await parity("A7 III body 28-30 Dec", body, dec28, dec28 + 2 * day, true);

  // ---- RC1: A7 V style, paid website booking 22 Jan 18:00 -> 25 Jan 09:00 ----
  const jan22 = Date.UTC(2031, 0, 22), jan23 = jan22 + day, jan24 = jan22 + 2 * day, jan25 = jan22 + 3 * day;
  const a7v = unit("Sony A7 V", 1);
  exact(a7v._id, jan22, "18:00", jan25, "09:00");
  const a7vListings = ["24-70 a", "16-35", "24-70 b", "body + card"].map(name => listing("A7 V " + name, [{ inventoryUnitId: a7v._id, qty: 1 }]));
  for (const l of a7vListings) {
    const a = await parity(l.title + " 22 Jan", l, jan22, jan22, true);
    ok(a.li.partial === true && a.cart.partial === true && a.day.partial === true, l.title + ": 22 Jan is partial (morning only)");
    ok(a.ts.validPairs.every(p => p.returnTime <= "17:00"), l.title + ": 22 Jan returns end before the 18:00 pickup buffer");
    ok(a.day.returnSlots.every(t => t <= "17:00"), l.title + ": calendar exposes the latest return constraint");
    await parity(l.title + " 23 Jan", l, jan23, jan23, false);
    await parity(l.title + " 24 Jan", l, jan24, jan24, false);
    const b = await parity(l.title + " 25 Jan", l, jan25, jan25, true);
    ok(b.li.partial === true && b.day.partial === true, l.title + ": 25 Jan is partial (from 10:00)");
    ok(b.ts.validPairs.every(p => p.pickupTime >= "10:00"), l.title + ": 25 Jan pickups start after the 09:00 return buffer");
    ok(b.day.pickupSlots.every(t => t >= "10:00"), l.title + ": calendar exposes the earliest pickup constraint");
    await parity(l.title + " 22-25 Jan", l, jan22, jan25, false);
  }

  // ---- RC1: multi-unit listings, booking 12 Jan 09:00-19:00 uses one unit; evening free ----
  const jan12 = Date.UTC(2031, 0, 12);
  const lens = unit("Sony 24-70 GM", 4), tripod = unit("SmallRig tripod", 3), fx3 = unit("Sony FX3", 3);
  for (const u of [lens, tripod, fx3]) exact(u._id, jan12, "09:00", jan12, "19:00", 2);
  const multi = [
    listing("3x Sony 24-70 GM", [{ inventoryUnitId: lens._id, qty: 3 }]),
    listing("2x SmallRig tripod", [{ inventoryUnitId: tripod._id, qty: 2 }]),
    listing("2x Sony FX3 a", [{ inventoryUnitId: fx3._id, qty: 2 }]),
    listing("2x Sony FX3 b", [{ inventoryUnitId: fx3._id, qty: 2 }]),
    listing("2x Sony FX3 kit", [{ inventoryUnitId: fx3._id, qty: 2 }]),
  ];
  for (const l of multi) {
    const r = await parity(l.title + " 12 Jan", l, jan12, jan12, true);
    ok(r.li.partial === true && r.day.partial === true, l.title + ": 12 Jan is partial (evening only)");
    ok(r.ts.validPairs.every(p => p.pickupTime >= "20:00"), l.title + ": only evening pickups fit");
    // A rental ending on 12 Jan must be back inside 09:00-22:00 that day, so it spans the occupied daytime: genuinely unavailable.
    await parity(l.title + " 11-12 Jan", l, jan12 - day, jan12, false);
  }
  // Next-available agrees the requested day is currently available.
  const next = await availability.nextAvailableForCart.handler(ctx, { items: [{ listingId: multi[0]._id, start: jan12, end: jan12 }], lineIndices: [0] });
  eq(next[0].currentlyAvailable, true, "next-available: evening-only day counts as currently available");

  // ---- True overlaps stay blocked ----
  const full = unit("Single camera", 1);
  const feb3 = Date.UTC(2031, 1, 3);
  exact(full._id, feb3, "09:00", feb3, "22:00");
  const fullListing = listing("Single camera", [{ inventoryUnitId: full._id, qty: 1 }]);
  await parity("fully booked day", fullListing, feb3, feb3, false);
  eq((await listingCheck(fullListing, feb3, feb3, { pickupTime: "10:00", returnTime: "18:00" })).available, 0, "explicit times inside a full booking stay unavailable");

  const turn = unit("Turnaround camera", 1);
  const mar4 = Date.UTC(2031, 2, 4);
  exact(turn._id, mar4, "09:00", mar4, "14:00");
  const turnListing = listing("Turnaround camera", [{ inventoryUnitId: turn._id, qty: 1 }]);
  await parity("turnaround day has later slots", turnListing, mar4, mar4, true);
  eq((await listingCheck(turnListing, mar4, mar4, { pickupTime: "14:00", returnTime: "18:00" })).available, 0, "explicit pickup inside the 60-minute buffer stays unavailable");
  eq((await cartCheck(turnListing, mar4, mar4, { pickupTime: "14:00", returnTime: "18:00" })).ok, false, "cart: explicit pickup at 14:00 is inside the buffer");
  eq((await listingCheck(turnListing, mar4, mar4, { pickupTime: "15:00", returnTime: "18:00" })).available, 1, "explicit pickup exactly 60 minutes after return is allowed");
  eq((await cartCheck(turnListing, mar4, mar4, { pickupTime: "15:00", returnTime: "18:00" })).ok, true, "cart agrees on the exact buffer boundary");

  // Basket: a timed line that overlaps the only free evening slots blocks a date-only line.
  const basketEvening = await cartCheck(multi[0], jan12, jan12, {}, [{ listingId: multi[2]._id, start: jan12, end: jan12, pickupTime: "20:00", returnTime: "22:00" }]);
  // 3x lens does not share FX3 units, so use the same lens pool instead.
  const lensSingle = listing("Sony 24-70 GM", [{ inventoryUnitId: lens._id, qty: 1 }]);
  const clash = await cartCheck(multi[0], jan12, jan12, {}, [{ listingId: lensSingle._id, start: jan12, end: jan12, pickupTime: "20:00", returnTime: "22:00", qty: 2 }]);
  eq(clash.ok, false, "cart: basket line in the evening leaves no lens for the 3x set");
  ok(basketEvening.ok === true, "cart: unrelated basket line does not block");
  // Two copies of a single-unit listing in one basket cannot both be booked.
  const dbl = await availability.forCartLines.handler(ctx, { items: [
    { listingId: a7vListings[0]._id, start: jan25, end: jan25 },
    { listingId: a7vListings[1]._id, start: jan25, end: jan25 },
  ] });
  ok(dbl.lines.every(line => line.ok === false), "cart: two date-only lines needing the one A7 V cannot both fit");

  // Checkout guard: explicit overlapping times are still rejected by the inventory assertion.
  await assert.rejects(assertRentalInventory(ctx, [{ listingId: turnListing._id, qty: 1, start: mar4, end: mar4, pickupTime: "14:30", returnTime: "18:00" }]), /reserved|unavailable/);
  passed++;
  await assertRentalInventory(ctx, [{ listingId: turnListing._id, qty: 1, start: mar4, end: mar4, pickupTime: "15:00", returnTime: "18:00" }]);
  passed++;

  // ---- RC2: Hygglo RENTED marker vs physical stock ----
  const gm = unit("Sony 24-70 GM pool", 4), vnd = unit("VND filter", 3);
  const dec26 = Date.UTC(2030, 11, 26);
  exact(gm._id, dec26, "09:00", dec26 + day, "22:00");
  exact(vnd._id, dec26, "09:00", dec26 + day, "22:00");
  const kit = listing("Sony 24-70mm GM + VND", [{ inventoryUnitId: gm._id, qty: 1 }, { inventoryUnitId: vnd._id, qty: 1 }], { unavailableDates: [rented(dec26, 1048233), rented(dec26 + day, 1048233)] });
  const free = await parity("VND kit with free units", kit, dec26, dec26, true);
  ok(!free.li.blocked, "RENTED marker does not hard-block when units are free");
  eq(free.li.available, 2, "VND kit reports the limiting free component count");
  await assertRentalInventory(ctx, [{ listingId: kit._id, qty: 1, start: dec26, end: dec26, pickupTime: "10:00", returnTime: "18:00" }]);
  passed++;
  // Exhaust the lens pool: marker or not, physical stock decides.
  exact(gm._id, dec26, "09:00", dec26 + day, "22:00", 3);
  const exhausted = await parity("VND kit with exhausted lens pool", kit, dec26, dec26, false);
  eq(exhausted.li.available, 0, "exhausted physical stock stays unavailable");
  await assert.rejects(assertRentalInventory(ctx, [{ listingId: kit._id, qty: 1, start: dec26, end: dec26, pickupTime: "10:00", returnTime: "18:00" }]), /reserved/);
  passed++;

  // Explicit (non-RENTED) blocks remain authoritative even with free stock.
  const manual = listing("Manual block lens", [{ inventoryUnitId: vnd._id, qty: 1 }], { unavailableDates: [iso(dec26 + 5 * day)] });
  const manualDay = dec26 + 5 * day;
  eq((await listingCheck(manual, manualDay, manualDay)).blocked, true, "explicit date block still blocks listing");
  eq((await cartCheck(manual, manualDay, manualDay)).ok, false, "explicit date block still blocks cart");
  eq((await slots(manual, manualDay, manualDay)).validPairs.length, 0, "explicit date block still blocks slots");
  await assert.rejects(assertRentalInventory(ctx, [{ listingId: manual._id, qty: 1, start: manualDay, end: manualDay, pickupTime: "10:00", returnTime: "18:00" }]), /unavailable/);
  passed++;

  ok(isHyggloRentedMarker(rented(dec26)), "RENTED marker recognised");
  ok(!isHyggloRentedMarker(iso(dec26)) && !isHyggloRentedMarker(JSON.stringify({ date: iso(dec26), type: "BLOCKED" })), "plain and non-RENTED entries stay explicit blocks");
  assert.deepEqual(explicitUnavailableDates([rented(dec26), iso(dec26)]), [iso(dec26)]); passed++;

  // Client calendar must not grey out Hygglo RENTED markers.
  const gear = fs.readFileSync(path.resolve(__dirname, "../src/app/gear/[slug]/GearDetailClient.tsx"), "utf8");
  ok(gear.includes("isHyggloRentedMarker"), "listing page calendar ignores Hygglo RENTED markers");
  const kitCheck = fs.readFileSync(path.resolve(__dirname, "../src/app/api/kit-check/route.ts"), "utf8");
  ok(!kitCheck.includes("pickupTime, returnTime, qty: 1"), "kit check uses the date-only slot rule");

  console.log("stage14 availability unification: " + passed + " assertions passed");
})().catch(error => { console.error(error); process.exit(1); });

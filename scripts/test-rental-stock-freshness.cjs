const assert = require("node:assert/strict");
const { load, db, put, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");

const availability = load("convex/availability.ts");
const replacements = load("convex/cartReplacements.ts");
const liveRecommendations = load("convex/liveRecommendations.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const unit = put("inventory_units", { name: "Freshness-test camera", active: true, quantityOwned: 1 });
const listing = put("listings", {
  active: true,
  category: "Lenses",
  itemType: "lens",
  title: "Freshness-test lens",
  slug: "freshness-test-lens",
  pricing: { daily: 20 },
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const start = Date.UTC(2030, 0, 1);
const end = start + 86400000;
const line = { listingId: listing._id, start, end, pickupTime: "10:00", returnTime: "17:00", qty: 1 };
const stockWindow = load("convex/lib/stockWindows.ts").stockWindow;
const group = { key: "lens", types: ["lens"], listingId: listing._id, start, end, pickupTime: "10:00", returnTime: "17:00" };

(async () => {
  const { refreshCartStock: refresh, refreshCartDurationStock: refreshDuration } = load("convex/sync.ts");
  let sourceReads = 0;
  const refreshContext = { runAction: async () => { sourceReads++; return {checkedAt:1}; }, runQuery: async (_ref,args) => ({grouped:{[listing._id]:{available:1,demanded:1,ok:true}},lines:args.items.map(()=>({available:1,demanded:1,ok:true}))}) };
  const direct = [availability.forCart,availability.forCartLines];
  const year = {...line,end:start+365*86400000};
  for (const query of direct) await query.handler(ctx,{items:[year]});
  await refresh.handler(refreshContext,{items:[year]});
  assert.equal(sourceReads,1,'A 365-day span remains valid through the refresh action');
  for (const invalid of [{...line,end:start+366*86400000},{...line,start:NaN},{...line,start:end,end:start},{...line,start:start+3600000}]) {
    for (const query of direct) await assert.rejects(query.handler(ctx,{items:[invalid]}));
    await assert.rejects(refresh.handler(refreshContext,{items:[invalid]}),/Invalid basket/);
  }
  assert.equal(sourceReads,1,'Invalid direct and refresh requests never dispatch a provider read');
  for (const read of [
    () => availability.listingAvailability(ctx, { ...line, pickupTime: '25:00' }),
    () => availability.forListing.handler(ctx, { ...line, pickupTime: '25:00' }),
  ]) await assert.rejects(read(), /Invalid rental time/, 'Invalid clocks must not be hidden by stale stock');
  const invalidDate = { ...line, start: start + 3600000 };
  for (const read of [
    () => availability.listingAvailability(ctx, invalidDate),
    () => availability.forListing.handler(ctx, invalidDate),
    () => availability.forCart.handler(ctx, { items: [invalidDate] }),
    () => availability.forCartLines.handler(ctx, { items: [invalidDate] }),
    () => availability.forTimeSlots.handler(ctx, { ...line, items: [invalidDate] }),
    () => availability.forCheckoutTimeSlots.handler(ctx, { items: [invalidDate] }),
    () => availability.nextAvailableForCart.handler(ctx, { items: [invalidDate], lineIndices: [0] }),
    () => replacements.forCart.handler(ctx, { items: [{ ...invalidDate, key: 'invalid' }] }),
    () => replacements.sets.handler(ctx, { items: [{ ...invalidDate, key: 'invalid' }], sourceKey: 'invalid' }),
    () => liveRecommendations.options.handler(ctx, { groups: [group], basket: [invalidDate] }),
  ]) await assert.rejects(read(), /UTC-midnight/, 'Invalid dates must be rejected even when stock is stale');
  const reversedDate = { ...line, start: end, end: start };
  for (const read of [
    () => availability.listingAvailability(ctx, reversedDate),
    () => availability.forListing.handler(ctx, reversedDate),
    () => availability.forCart.handler(ctx, { items: [reversedDate] }),
    () => availability.forTimeSlots.handler(ctx, { ...line, items: [reversedDate] }),
    () => availability.forCheckoutTimeSlots.handler(ctx, { items: [reversedDate] }),
    () => availability.nextAvailableForCart.handler(ctx, { items: [reversedDate], lineIndices: [0] }),
    () => replacements.forCart.handler(ctx, { items: [{ ...reversedDate, key: 'invalid' }] }),
    () => replacements.sets.handler(ctx, { items: [{ ...reversedDate, key: 'invalid' }], sourceKey: 'invalid' }),
    () => liveRecommendations.options.handler(ctx, { groups: [group], basket: [reversedDate] }),
  ]) await assert.rejects(read(), /Invalid rental date range/, 'Reversed dates must be rejected before stale stock handling');
  const absentCart = await availability.forCart.handler(ctx, { items: [line] });
  assert.equal(absentCart[listing._id].ok, null, "missing RM snapshot stays unknown rather than falsely available");
  assert.equal(absentCart[listing._id].stockStatus, "refresh_required");
  assert.equal((await availability.forListing.handler(ctx, line)).stockStatus, "refresh_required");
  assert.equal((await availability.forTimeSlots.handler(ctx, { ...line, items: [] })).stockStatus, "refresh_required");
  assert.equal((await availability.forCheckoutTimeSlots.handler(ctx, { items: [line] })).stockStatus, "refresh_required");
  const calendar = await availability.forCalendar.handler(ctx, { listingId: listing._id, monthStart: Date.UTC(2030, 0, 1), items: [] });
  assert.equal(calendar["2030-01-01"].stockStatus, "refresh_required");
  assert.equal((await availability.nextAvailableForCart.handler(ctx, { items: [line], lineIndices: [0] }))[0].stockStatus, "refresh_required");
  assert.equal((await replacements.forCart.handler(ctx, { items: [{ ...line, key: "freshness" }] })).status, "refresh_required");
  assert.equal((await replacements.sets.handler(ctx, { items: [{ ...line, key: "freshness" }], sourceKey: "freshness" })).status, "refresh_required");
  const staleRecommendation = await liveRecommendations.options.handler(ctx, { groups: [group], basket: [] });
  assert.equal(staleRecommendation.stockStatus, "refresh_required");
  assert.equal(staleRecommendation.groups.lens.options[0].available, null, "Gaffer recommendations do not claim availability from a stale catalog mirror");

  const state = putFreshSharedStock();
  const otherUnit = put('inventory_units', { name: 'Unrelated unit', active: true, quantityOwned: 1 });
  const otherListing = put('listings', { active: true, title: 'Unrelated item', components: [{ inventoryUnitId: otherUnit._id, qty: 1 }] });
  const capacityMissing = put('inventory_units', { name: 'Missing capacity', active: true });
  const uncheckedKit = put('listings', { active: true, title: 'Unchecked kit', components: [{ inventoryUnitId: capacityMissing._id, qty: 1 }] });
  const uncheckedLine = { ...line, listingId: uncheckedKit._id };
  const unaffectedLine = { ...line, listingId: otherListing._id };
  const missingCapacity = await availability.forCartLines.handler(ctx, { items: [uncheckedLine, unaffectedLine] });
  assert.deepEqual(missingCapacity.lines.map(stock => stock.ok), [null,true], 'Missing owned stock is unknown and does not erase unrelated stock results');
  assert.equal(missingCapacity.grouped[uncheckedKit._id].stockStatus, 'refresh_required');
  assert.equal((await availability.forListing.handler(ctx, uncheckedLine)).stockStatus, 'refresh_required', 'A missing ownership record cannot report the listing as sold out');
  assert.equal((await availability.listingAvailability(ctx, uncheckedLine, availability.createAvailabilityReadCache())).stockStatus, 'refresh_required', 'Cached availability uses the same ownership boundary');
  const listingCalendar = () => availability.forCalendar.handler(ctx, {listingId:uncheckedKit._id,monthStart:start,items:[]});
  assert(Object.values(await listingCalendar()).every(day=>day.stockStatus==='refresh_required' && !day.ok),'The public calendar distinguishes unchecked stock from blocked dates');
  const individualTimes = () => availability.forTimeSlots.handler(ctx, { ...uncheckedLine, items: [unaffectedLine] });
  const commonTimes = () => availability.forCheckoutTimeSlots.handler(ctx, { items: [uncheckedLine, unaffectedLine] });
  const nextTime = async () => (await availability.nextAvailableForCart.handler(ctx, { items: [uncheckedLine], lineIndices: [0] }))[0];
  for (const read of [individualTimes, commonTimes, nextTime]) {
    assert.equal((await read()).stockStatus, 'refresh_required', 'Missing ownership requires refreshing stock instead of claiming no pickup is possible');
  }
  assert((await availability.forTimeSlots.handler(ctx, { ...unaffectedLine, items: [uncheckedLine] })).validPairs.length, 'Independent pools keep their individual time choices');
  await db.patch(capacityMissing._id, { quantityOwned: -1 });
  assert.equal((await availability.forCart.handler(ctx, { items: [uncheckedLine] }))[uncheckedKit._id].ok, null, 'Malformed ownership cannot report a definite shortage');
  await db.patch(capacityMissing._id, { quantityOwned: 0 });
  assert.equal((await availability.forCart.handler(ctx, { items: [uncheckedLine] }))[uncheckedKit._id].ok, false, 'A verified zero remains a definite shortage');
  await db.patch(capacityMissing._id, { active: false, quantityOwned: 0 });
  const retired = await availability.forCartLines.handler(ctx, { items: [uncheckedLine, unaffectedLine] });
  assert.deepEqual(retired.lines.map(stock => stock.ok), [false,true], 'A properly recorded retired pool is unavailable');
  assert.deepEqual(await availability.forListing.handler(ctx, uncheckedLine), {available:0,owned:0});
  assert(Object.values(await listingCalendar()).every(day=>!day.ok && day.stockStatus===undefined),'Verified retirement remains ordinary unavailability in the calendar');
  for (const read of [individualTimes, commonTimes]) {
    const times = await read();
    assert.equal(times.stockStatus, 'fresh');
    assert.deepEqual(times.validPairs, [], 'A verified retired pool has no bookable times');
  }
  const ambiguousReservation = put('reservations', { inventoryUnitId: unit._id, start, end, status: 'confirmed', qty: 0 });
  const malformedOccupancy = await availability.forCartLines.handler(ctx, { items: [line, unaffectedLine] });
  assert.deepEqual(malformedOccupancy.lines.map(stock => stock.ok), [null,true], 'An invalid reservation fails closed for its own pool and keeps other results visible');
  assert.equal((await availability.forTimeSlots.handler(ctx, { ...line, items: [] })).stockStatus, 'refresh_required');
  assert.equal((await availability.forCheckoutTimeSlots.handler(ctx, { items: [line, unaffectedLine] })).stockStatus, 'refresh_required');
  const nextResults = await availability.nextAvailableForCart.handler(ctx, { items: [line, unaffectedLine], lineIndices: [0,1] });
  assert.equal(nextResults[0].stockStatus, 'refresh_required');
  assert.equal(nextResults[1].currentlyAvailable, true, 'A reservation on a separate physical pool does not hide a valid next-date result');
  await db.patch(ambiguousReservation._id, { status: 'cancelled' });
  await assert.rejects(availability.forTimeSlots.handler(ctx, { ...line, items: [{ ...invalidDate, listingId: otherListing._id }] }), /UTC-midnight/, 'Every basket line is validated even without a shared physical unit');
  const invalidOther = { ...invalidDate, listingId: otherListing._id };
  await assert.rejects(replacements.sets.handler(ctx, { items: [{ ...line, key: 'valid' }, { ...invalidOther, key: 'other' }], sourceKey: 'valid' }), /UTC-midnight/, 'Replacement sets validate unrelated basket dates');
  await assert.rejects(liveRecommendations.options.handler(ctx, { groups: [group], basket: [invalidOther] }), /UTC-midnight/, 'Recommendations validate unrelated basket dates');
  const unconfirmed = put("listings", { active: true, title: "Unmapped item", components: [] });
  const unmappedLine = { ...line, listingId: unconfirmed._id };
  const nextWeek = start + 7 * 86400000;
  const durationSelection = { ...line, end: end + 86400000 };
  const disjointBasket = [
    { ...unmappedLine, start: nextWeek, end: nextWeek },
    durationSelection,
    { ...line, listingId: otherListing._id, start: nextWeek, end: nextWeek },
  ];
  const actualRefreshContext = {
    runAction: async () => ({ checkedAt: state.lastSyncedAt }),
    runQuery: async (ref, args) => {
      assert.equal(ref, "availability.forCartLines");
      return availability.forCartLines.handler(ctx, args);
    },
  };
  const unknownStock = error => error.data?.code === "STOCK_CHECK_UNAVAILABLE";
  const projection = await availability.forCartLines.handler(ctx, { items: disjointBasket });
  assert.deepEqual(projection.lines.map(stock => stock.ok), [false, true, null]);
  assert.deepEqual(await refreshDuration.handler(actualRefreshContext, { items: disjointBasket, lineIndex: 1 }), {
    checkedAt: state.lastSyncedAt, available: true, otherUnconfirmedIndices: [0, 2],
  }, "an unrelated unknown period does not invalidate the selected item's stock");
  await assert.rejects(refresh.handler(actualRefreshContext, { items: disjointBasket }), unknownStock,
    "full-basket checkout stock remains blocked by the same unresolved lines");
  const overlappingBasket = [unmappedLine, durationSelection, disjointBasket[2]];
  await assert.rejects(refreshDuration.handler(actualRefreshContext, { items: overlappingBasket, lineIndex: 1 }), unknownStock,
    "unknown overlapping demand prevents the duration offer from claiming stock");
  await assert.rejects(refreshDuration.handler(actualRefreshContext, { items: disjointBasket, lineIndex: 3 }), /Invalid basket stock line/);
  assert.equal((await availability.nextAvailableForCart.handler(ctx, { items: [unmappedLine], lineIndices: [0] }))[0].stockStatus, "listing_unconfirmed", "an unsearchable listing does not claim a date search found no availability");
  assert.equal((await availability.nextAvailableForCart.handler(ctx, { items: [line, unmappedLine], lineIndices: [0, 1] }))[1].stockStatus, "listing_unconfirmed", "mixed results preserve the unconfirmed listing state");
  assert.equal((await availability.forCart.handler(ctx, { items: [line] }))[listing._id].ok, true);
  assert.equal((await availability.forListing.handler(ctx, line)).available, 1);
  const freshRecommendation = await liveRecommendations.options.handler(ctx, { groups: [group], basket: [] });
  assert.equal(freshRecommendation.stockStatus, "fresh");
  assert.equal(freshRecommendation.groups.lens.options[0].available, true);
  assert.equal((await replacements.forCart.handler(ctx, { items: [{ ...line, key: "freshness" }] })).status, "ready");

  const conflictWindow = stockWindow(line, true);
  put("reservations", {
    bookingId: "rental-manager-imported-conflict",
    listingId: listing._id,
    inventoryUnitId: unit._id,
    ...conflictWindow,
    qty: 1,
    source: "shared-stock-v1",
    status: "confirmed",
  });
  assert.equal((await availability.forCart.handler(ctx, { items: [line] }))[listing._id].ok, false, "a fresh RM-imported conflict is reported as unavailable");
  assert.equal((await refreshDuration.handler(actualRefreshContext, { items: disjointBasket, lineIndex: 1 })).available, false,
    "rechecking the same offer detects stock that became unavailable before applying");
  assert.equal((await availability.forListing.handler(ctx, line)).available, 0);
  const conflictedRecommendation = await liveRecommendations.options.handler(ctx, { groups: [group], basket: [] });
  assert.equal(conflictedRecommendation.groups.lens.options[0].available, false);

  const staleAt = Date.now() - 6 * 60000;
  await db.patch(state._id, { lastSyncedAt: staleAt, cursor: JSON.stringify({ version: 2, turnaroundBufferMinutes: 60, checkedAt: staleAt }) });
  const staleAfterConflict = await availability.forCart.handler(ctx, { items: [line] });
  assert.equal(staleAfterConflict[listing._id].ok, null, "a stale RM view is retriable, not presented as a confirmed stock conflict");
  assert.equal(staleAfterConflict[listing._id].stockStatus, "refresh_required");
  await assert.rejects(refreshDuration.handler(actualRefreshContext, { items: disjointBasket, lineIndex: 1 }), unknownStock,
    "a stale shared snapshot never yields a scoped stock confirmation");
  console.log("Rental stock freshness: every public availability surface fails closed on missing/stale RM snapshots, while fresh availability and imported conflicts remain distinct.");
})().catch(error => { console.error(error); process.exitCode = 1; });

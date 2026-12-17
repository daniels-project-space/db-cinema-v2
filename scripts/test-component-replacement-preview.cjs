const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "component-preview-admin";
const preview = load("convex/componentReplacementPreview.ts");
const replacements = load("convex/cartReplacements.ts");
const unit = (rmv2ItemId, replacementCost) => put("inventory_units", { rmv2ItemId, name: rmv2ItemId, active: true, quantityOwned: 2, replacementCost });
const body = unit("body", 3000), old = unit("old", 1000), replacement = unit("new", 2000);
const rule = { originalMasterItemId: "old", replacementMasterItemId: "new", quantityPerKit: 1, priceAdjustmentPence: 500, replacementSizeScore: 2, reviewedAt: 1,
  weights: [{ masterItemId: "body", weightGrams: 1000 }, { masterItemId: "old", weightGrams: 600 }, { masterItemId: "new", weightGrams: 800 }],
  replacementInventory: { masterItemId: "new", active: true, quantityOwned: 2, replacementCost: 2000 } };
const listing = put("listings", { title: "Camera kit", active: true, stockMappingStatus: "complete", components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: old._id, qty: 1 }], pricing: { daily: 100 },
  componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [rule] } });
const now = Date.now();
const state = put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: now, cursor: JSON.stringify({ checkedAt: now }) });
const args = { token: "component-preview-admin", listingId: listing._id, originalMasterItemId: "old", replacementMasterItemId: "new", start: Date.UTC(2031, 0, 1), end: Date.UTC(2031, 0, 1), quantity: 2 };
(async () => {
  await assert.rejects(preview.preview.handler({ db }, { ...args, token: "guest" }), /unauthorized/i);
  await assert.rejects(preview.preview.handler({ db }, { ...args, end: args.start + 366 * 86400000 }), /invalid rental dates/i);
  for (const dates of [
    { start: args.start + 1, end: args.end + 1 },
    { start: 0, end: 0 },
    { start: args.start, end: args.end - 86400000 },
  ]) {
    for (const entry of [preview.preview, preview.resolveForPricing]) {
      await assert.rejects(entry.handler({ db }, { ...args, ...dates }), /invalid rental dates/i,
        "Admin previews and pricing must reject the same malformed date labels as checkout");
    }
  }
  const result = await preview.preview.handler({ db }, args);
  assert.equal(result.checkoutAvailable, false);
  assert.equal(result.stockAvailabilityChecked, false);
  assert.equal(result.kitStockAvailable, true);
  const futureReservation = put("reservations", {
    inventoryUnitId: replacement._id, source: "hygglo", status: "confirmed",
    start: args.end + 10 * 86400000, qty: 1,
  });
  assert.equal((await preview.resolveForPricing.handler({db}, args)).kitStockAvailable,true,
    "An unrelated future reservation with an unknown return cannot break pricing the earlier physical component substitution");
  await db.patch(futureReservation._id,{start:args.start});
  await assert.rejects(preview.resolveForPricing.handler({db}, args),/reconciliation/i,
    "A reservation with an unknown return still blocks a potentially overlapping substitution");
  await db.delete(futureReservation._id);
  assert.deepEqual(result.componentNames,{original:'old',replacement:'new'});
  assert.equal(result.allocation.priceAdjustmentPence, 1000);
  assert.equal(result.allocation.replacementValuePence, 1000000);
  assert.equal(result.allocation.weightGrams, 3600);
  const basketLine={key:'kit',listingId:listing._id,start:args.start,end:args.end};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'ready',options:[]},'a kit that is already available does not prompt a component change');
  const occupied=put('reservations',{inventoryUnitId:old._id,start:args.start,end:args.end,qty:2,status:'confirmed'});
  const publicPreview=await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'});
  const optionId=await preview.replacementOptionId(String(listing._id),'old','new');
  assert.deepEqual(publicPreview,{status:'ready',options:[{optionId,original:'old',replacement:'new',equipmentPricePence:10500,priceAdjustmentPence:500,quantity:1}]},'public preview exposes an opaque selection and checked estimate');
  const actualNow = Date.now;
  const { londonRentalInstant } = load("shared/rentalWindow.ts");
  const timedLine = { ...basketLine, pickupTime:"10:00", returnTime:"17:00" };
  try {
    Date.now = () => londonRentalInstant(args.start, "12:00");
    await db.patch(state._id,{lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
    assert.deepEqual(await preview.basketPreview.handler({db},{items:[timedLine],sourceKey:'kit'}),{status:'ready',options:[]},
      'An elapsed pickup must not present a component offer that checkout cannot accept');
    assert.equal((await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'})).options.length,1,
      'A date-only request still has time to choose a pickup later today');
    assert.equal((await preview.basketPreview.handler({db},{items:[{...timedLine,pickupTime:'12:30'}],sourceKey:'kit'})).options.length,1,
      'Supported legacy minute-based clocks still have their exact pickup enforced');
    await assert.rejects(preview.resolveForPricing.handler({db},{...args,pickupTime:'10:00',returnTime:'17:00'}),/pickup time has passed/i);
    Date.now = () => londonRentalInstant(args.start, "21:00");
    await db.patch(state._id,{lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
    assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'ready',options:[]},
      'The last same-day slot is elapsed, so a date-only substitution cannot continue either');
  } finally {
    Date.now = actualNow;
    await db.patch(state._id,{lastSyncedAt:now,cursor:JSON.stringify({checkedAt:now})});
  }
  const otherUnit=unit('unrelated',1000);
  const otherListing=put('listings',{title:'Separate light',active:true,components:[{inventoryUnitId:otherUnit._id,qty:1}],pricing:{daily:20},unavailableDates:[new Date(args.start).toISOString().slice(0,10)]});
  const independentLine={key:'light',listingId:otherListing._id,start:args.start,end:args.end};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,independentLine],sourceKey:'kit'}),publicPreview,'an unrelated unavailable item does not hide this checked alternative');
  const sharedCandidate=put('listings',{title:'Shared replacement',active:true,components:[{inventoryUnitId:replacement._id,qty:2}],pricing:{daily:20}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,{...independentLine,listingId:sharedCandidate._id}],sourceKey:'kit'}),{status:'ready',options:[]},'retained items sharing replacement stock still prevent overselling');
  const impossibleRetained={...independentLine,listingId:sharedCandidate._id,qty:2};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,impossibleRetained],sourceKey:'kit'}),publicPreview,'An impossible retained quantity cannot hide a valid reviewed substitute from the same pool');
  const actualBasket=await preview.resolveForPricing.handler({db},{...args,quantity:1,otherItems:[{...impossibleRetained,key:undefined}]});
  assert.equal(actualBasket.providedBasketStockAvailable,false,'The full replacement payment quote still checks the impossible retained line');
  const knownOpenDates=listing.unavailableDates;
  await db.patch(listing._id,{unavailableDates:['invalid source date']});
  await assert.rejects(preview.resolveForPricing.handler({db},args),/availability is unconfirmed/i,'A corrupt source date block cannot certify a replacement quote');
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'refresh_required',options:[]});
  await db.patch(listing._id,{unavailableDates:[new Date(args.start).toISOString().slice(0,10)]});
  assert.equal((await preview.resolveForPricing.handler({db},args)).kitStockAvailable,false,'A valid block proves the substitution is unavailable for those dates');
  await db.patch(listing._id,{unavailableDates:knownOpenDates});
  await db.patch(sharedCandidate._id,{unavailableDates:['invalid retained date']});
  const samePool = {...independentLine,listingId:sharedCandidate._id};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,samePool],sourceKey:'kit'}),{status:'refresh_required',options:[]},'A related item with unknown dates cannot be omitted from a verified substitute preview');
  const laterPool = {...samePool,start:samePool.start+7*86400000,end:samePool.end+7*86400000};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,laterPool],sourceKey:'kit'}),publicPreview,'An uncertain retained date block in a disjoint window does not suppress the substitute');
  await db.patch(otherListing._id,{unavailableDates:['invalid independent date']});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,independentLine],sourceKey:'kit'}),publicPreview,'An unrelated physical pool cannot invalidate the checked substitute');
  await db.patch(sharedCandidate._id,{unavailableDates:[new Date(args.start).toISOString().slice(0,10)]});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,{...independentLine,listingId:sharedCandidate._id}],sourceKey:'kit'}),publicPreview,'A date-blocked alias does not hide a checked component substitution');
  const secondLine={...basketLine,key:'kit-2'};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,secondLine],sourceKey:'kit'}),{status:'ready',options:[{optionId,original:'old',replacement:'new',equipmentPricePence:21000,priceAdjustmentPence:1000,quantity:2}]},'identical rows share one checked replacement and correctly scaled price');
  const legacySecondLine={...secondLine,pickupTime:null,returnTime:''};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,legacySecondLine],sourceKey:'kit'}),{status:'ready',options:[{optionId,original:'old',replacement:'new',equipmentPricePence:21000,priceAdjustmentPence:1000,quantity:2}]},'Date-only legacy rows must quote every matching copy');
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,legacySecondLine],sourceKey:'kit',scope:'single'}),{status:'ready',options:[]},'A single-line quote still counts the other required original copy');
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,secondLine],sourceKey:'kit',scope:'single'}),{status:'ready',options:[]},'a single replacement cannot omit the other copy when its original component is unavailable');
  await db.patch(occupied._id,{qty:1});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,secondLine],sourceKey:'kit',scope:'single'}),publicPreview,'one changed copy and one original copy are priced and checked separately');
  for (const items of [[basketLine, secondLine], [secondLine, basketLine]]) {
    for (const sourceKey of ['kit', 'kit-2']) {
      assert.deepEqual(await preview.basketPreview.handler({db},{items,sourceKey,scope:'single'}),publicPreview,'physical stock must be independent of duplicate line order and which copy is changed');
    }
  }
  const otherDate = {...secondLine,start:args.start + 86400000,end:args.end + 86400000};
  for (const items of [[basketLine,otherDate],[otherDate,basketLine]]) {
    assert.deepEqual(await preview.basketPreview.handler({db},{items,sourceKey:'kit',scope:'single'}),publicPreview,'another rental day must not be counted against this replacement window');
  }
  await assert.rejects(preview.basketPreview.handler({db},{items:[{...basketLine,qty:2}],sourceKey:'kit',scope:'single'}),/fresh check/i,'single-line previews cannot silently change an entire grouped quantity');
  await db.patch(occupied._id,{qty:2});
  const thirdLine={...basketLine,key:'kit-3'};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,secondLine,thirdLine],sourceKey:'kit'}),{status:'ready',options:[]},'a grouped replacement cannot exceed physical stock');
  assert.deepEqual(await preview.resolveOption.handler({db},{listingId:listing._id,optionId}),{originalMasterItemId:'old',replacementMasterItemId:'new'});
  await assert.rejects(preview.resolveOption.handler({db},{listingId:listing._id,optionId:'0'.repeat(64)}),/option changed/i);
  await assert.rejects(preview.resolveOption.handler({db},{listingId:listing._id,optionId:'old'}),/invalid/i);
  assert.notEqual(optionId,await preview.replacementOptionId('different-listing','old','new'),'an option belongs to one listing');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[rule,rule]}});
  await assert.rejects(preview.resolveOption.handler({db},{listingId:listing._id,optionId}),/option changed/i,'duplicate reviewed rules cannot resolve ambiguously');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[]}});
  await assert.rejects(preview.resolveOption.handler({db},{listingId:listing._id,optionId}),/option changed/i,'a removed rule cannot be reused');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[rule]}});
  const extraRules=[1,2,3].map(index=>{const item=unit(`extra-${index}`,2000);return {...rule,replacementMasterItemId:item.rmv2ItemId,weights:[...rule.weights.filter(weight=>weight.masterItemId!=='new'),{masterItemId:item.rmv2ItemId,weightGrams:800}],replacementInventory:{...rule.replacementInventory,masterItemId:item.rmv2ItemId}}});
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[rule,...extraRules]}});
  assert.equal((await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'})).options.length,3,'public query shows at most three available reviewed alternatives');
  const staleRule = {...rule,replacementInventory:{...rule.replacementInventory,replacementCost:1}};
  const staleExtra = extraRules.slice(0,2).map(candidate => ({...candidate,replacementInventory:{...candidate.replacementInventory,replacementCost:1}}));
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[staleRule,...staleExtra,extraRules[2]]}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'ready',options:[{optionId:await preview.replacementOptionId(String(listing._id),'old','extra-3'),original:'old',replacement:'extra-3',equipmentPricePence:10500,priceAdjustmentPence:500,quantity:1}]},'later reviewed stock is checked when the first three alternatives are stale');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[staleRule,extraRules[0]]}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'ready',options:[{optionId:await preview.replacementOptionId(String(listing._id),'old','extra-1'),original:'old',replacement:'extra-1',equipmentPricePence:10500,priceAdjustmentPence:500,quantity:1}]},'a stale replacement must not hide another independently verified option');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[staleRule]}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'refresh_required',options:[]},'a failed check never makes an unverified replacement available');
  await db.patch(listing._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[rule]}});
  await assert.rejects(preview.basketPreview.handler({db},{items:[basketLine,basketLine],sourceKey:'kit'}),/fresh check/i,'ambiguous basket ownership cannot omit retained demand');
  await assert.rejects(preview.basketPreview.handler({db},{items:Array.from({length:101},(_,index)=>({...basketLine,key:`line-${index}`})),sourceKey:'line-0'}),/fresh check/i,'public queries have a hard basket size bound');
  await db.patch(listing._id,{suppressed:true});
  await assert.rejects(preview.resolveOption.handler({db},{listingId:listing._id,optionId}),/unavailable/i,'suppressed listings cannot resolve an old option');
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'ready',options:[]},'private or suppressed listing evidence is never exposed');
  await db.patch(listing._id,{suppressed:false});
  const retained=put('listings',{title:'Retained camera',active:true,components:[{inventoryUnitId:body._id,qty:2}],pricing:{daily:50}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,{key:'other',listingId:retained._id,start:args.start,end:args.end}],sourceKey:'kit'}),{status:'ready',options:[]},'preview does not offer a change that conflicts with retained kit');
  await db.patch(state._id,{lastSyncedAt:0,cursor:JSON.stringify({checkedAt:0})});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine],sourceKey:'kit'}),{status:'refresh_required',options:[]},'stale shared stock cannot be displayed as available');
  await db.patch(state._id,{lastSyncedAt:now,cursor:JSON.stringify({checkedAt:now})});
  await db.delete(occupied._id);
  await db.patch(listing._id, { minimumRentalDays: 3 });
  await assert.rejects(preview.preview.handler({ db }, args), /requires at least 3 rental days/i, "Admin previews cannot suggest a replacement for a rental shorter than the kit minimum");
  await assert.rejects(preview.resolveForPricing.handler({ db }, args), /requires at least 3 rental days/i, "Pricing and checkout must apply the same kit minimum");
  await db.patch(listing._id, { minimumRentalDays: 1 });
  assert.deepEqual(result.allocation.components, [{ unitId: "body", quantity: 2 }, { unitId: "new", quantity: 2 }]);
  assert.deepEqual(result.physicalDemands, [{ inventoryUnitId: body._id, start: args.start, end: args.end, qty: 2 }, { inventoryUnitId: replacement._id, start: args.start, end: args.end, qty: 2 }], "The effective stock claims use local inventory IDs, never the removed original");
  await db.patch(body._id, { replacementCost: 0.001 });
  await assert.rejects(preview.preview.handler({ db }, args), /component replacement data/i, 'Sub-penny replacement value cannot silently become zero security exposure');
  await db.patch(body._id, { replacementCost: 3000 });
  await db.patch(old._id, { active: false, quantityOwned: 0 });
  assert.equal((await preview.preview.handler({ db }, args)).kitStockAvailable, true, "A fully replaced original need not be in active stock");
  await db.patch(old._id, { replacementCost: 0 });
  assert.equal((await preview.resolveForPricing.handler({ db }, args)).allocation.replacementValuePence, 1000000, "A fully removed original needs no value; only supplied equipment contributes to security exposure");
  await db.patch(listing._id, { components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: old._id, qty: 2 }] });
  await assert.rejects(preview.resolveForPricing.handler({ db }, args), /component value and weight/i, "Any original equipment still supplied must have a verified value");
  await db.patch(old._id, { replacementCost: 1000 });
  await assert.rejects(preview.preview.handler({ db }, args), /physical inventory mapping/i, "An original still required after substitution must be active and owned");
  await db.patch(old._id, { active: true, quantityOwned: 2 });
  await db.patch(listing._id, { components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: old._id, qty: 1 }] });
  const missing = { ...rule, originalMasterItemId: "declared:lens-f4", declaredMissingOriginal: { descriptorId: "declared:lens-f4", label: "16–35mm f/4 lens", quantityPerKit: 1, sourceUrl: "https://example.invalid/listing", sourceExcerpt: "Includes 16–35mm f/4 lens" },
    weights: rule.weights.filter(weight => weight.masterItemId !== "old") };
  await db.patch(listing._id, { stockMappingStatus: "incomplete", components: [{ inventoryUnitId: body._id, qty: 1 }], componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [missing] } });
  const declared = await preview.preview.handler({ db }, { ...args, originalMasterItemId: "declared:lens-f4" });
  assert.equal(declared.componentNames.original,'16–35mm f/4 lens');
  assert.deepEqual(declared.allocation.components, [{ unitId: "body", quantity: 2 }, { unitId: "new", quantity: 2 }]);
  assert.equal(declared.checkoutAvailable, false);
  assert.equal(declared.stockAvailabilityChecked, false);
  const declaredPublic = await preview.basketPreview.handler({db}, {items:[basketLine],sourceKey:'kit'});
  assert.equal(declaredPublic.status, 'ready', 'a reviewed missing component must permit an alternative to be presented');
  assert.equal(declaredPublic.options[0]?.original, '16–35mm f/4 lens', 'the missing component is identified in the customer offer');
  await db.patch(listing._id, { marketingOnly: true, marketingOnlySource: "admin" });
  await assert.rejects(preview.preview.handler({ db }, { ...args, originalMasterItemId: "declared:lens-f4" }), /substitution evidence is unavailable/i, "Marketing-only kits cannot be booked through a declared replacement");
  await db.patch(listing._id, { marketingOnly: false, marketingOnlySource: "admin" });
  await db.patch(listing._id, { title: "RED Komodo camera", itemType: "camera-body", marketingOnlySource: "auto" });
  await assert.rejects(preview.resolveForPricing.handler({ db }, { ...args, originalMasterItemId: "declared:lens-f4" }), /substitution evidence is unavailable/i, "Derived marketing-only classifications also apply at pricing");
  await db.patch(listing._id, { title: "Camera kit", itemType: "camera-body", marketingOnlySource: "admin" });
  const other = put("listings", { active: true, components: [{ inventoryUnitId: body._id, qty: 1 }], title: "Another camera" });
  const combined = await preview.preview.handler({ db }, { ...args, quantity: 1, originalMasterItemId: "declared:lens-f4", otherItems: [{ listingId: other._id, start: args.start, end: args.end, qty: 2 }] });
  assert.equal(combined.kitStockAvailable, true);
  assert.equal(combined.providedBasketStockAvailable, false, "Overlapping lines must share the same physical stock pool");
  assert.equal(combined.stockAvailabilityChecked, false, "A caller-supplied basket cannot certify the customer's entire basket");
  const otherItem = { listingId: other._id, start: args.start, end: args.end, qty: 1 };
  const futureSource = { ...args, quantity: 1, originalMasterItemId: "declared:lens-f4" };
  const pastItem = { ...otherItem, start: Date.UTC(2020, 0, 1), end: Date.UTC(2020, 0, 1) };
  for (const [invalidItem, description] of [
    [pastItem, "a past retained pickup"],
    [{ ...otherItem, start: otherItem.start + 1 }, "a malformed retained date label"],
    [{ ...otherItem, pickupTime: "11:00", returnTime: "10:00" }, "a reversed retained clock"],
  ]) {
    const invalidBasket = await preview.resolveForPricing.handler({ db }, { ...futureSource, otherItems: [invalidItem] });
    assert.equal(invalidBasket.kitStockAvailable, true, `The substitute still fits independently of ${description}`);
    assert.equal(invalidBasket.providedBasketStockAvailable, false, `Replacement pricing cannot certify a basket with ${description}`);
  }
  await db.patch(other._id, { unavailableDates: [new Date(args.start).toISOString().slice(0, 10)] });
  const blockedBasket = await preview.preview.handler({ db }, { ...args, quantity: 1, originalMasterItemId: "declared:lens-f4", otherItems: [otherItem] });
  assert.equal(blockedBasket.kitStockAvailable, true);
  assert.equal(blockedBasket.providedBasketStockAvailable, false, "A separate item's explicit date block makes the basket unavailable");
  await db.patch(other._id, { unavailableDates: [], marketingOnly: true, marketingOnlySource: "admin" });
  const marketingBasket = await preview.resolveForPricing.handler({ db }, { ...args, quantity: 1, originalMasterItemId: "declared:lens-f4", otherItems: [otherItem] });
  assert.equal(marketingBasket.providedBasketStockAvailable, false, "Pricing must not certify a basket containing a marketing-only listing");
  await db.patch(other._id, { marketingOnly: false });
  const reservation = put("reservations", { inventoryUnitId: replacement._id, start: args.start, end: args.end, qty: 1, status: "confirmed", source: "site" });
  assert.equal((await preview.preview.handler({ db }, { ...args, originalMasterItemId: "declared:lens-f4" })).kitStockAvailable, false, "Real overlapping reservations block the replacement component");
  await db.patch(reservation._id, { status: "cancelled" });
  await db.patch(listing._id, { stockMappingStatus: "complete", components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: old._id, qty: 1 }], componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [rule] } });
  await db.patch(replacement._id, { replacementCost: 2100 });
  await assert.rejects(preview.preview.handler({ db }, args), /inventory has changed/i);
  await db.patch(replacement._id, { replacementCost: 2000 });
  await db.patch(state._id, { lastSyncedAt: now - 3600000 });
  await assert.rejects(preview.preview.handler({ db }, args), /fresh check/i);

  await db.patch(state._id, { lastSyncedAt: now, cursor: JSON.stringify({ version: 2, checkedAt: now, turnaroundBufferMinutes: 60 }) });
  const sonyBodies = unit("FX3 bodies", 3000);
  const gmLenses = unit("24–70mm GM lenses", 1500);
  const tripods = unit("tripods", 400);
  const substituteTripods = unit("reviewed replacement tripods", 500);
  const tripodRule = {
    ...rule, originalMasterItemId: tripods.rmv2ItemId, replacementMasterItemId: substituteTripods.rmv2ItemId, quantityPerKit: 2,
    weights: [sonyBodies, gmLenses, tripods, substituteTripods].map(item => ({ masterItemId: item.rmv2ItemId, weightGrams: 1000 })),
    replacementInventory: { masterItemId: substituteTripods.rmv2ItemId, active: true, quantityOwned: 2, replacementCost: 500 },
  };
  const fx3Kit = put("listings", {
    title: "2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods", hyggloProductId: 1048266, active: true, stockMappingStatus: "complete",
    category: "FX3 kits", components: [sonyBodies, gmLenses, tripods].map(item => ({ inventoryUnitId: item._id, qty: 2 })), pricing: { daily: 129 },
    componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [tripodRule] },
  });
  const retiredTripodLine = { key: "retired-tripods", listingId: fx3Kit._id, start: args.start, end: args.end };
  await db.patch(tripods._id, { active: false, quantityOwned: 0 });
  const retiredPreview = await preview.basketPreview.handler({ db }, { items: [retiredTripodLine], sourceKey: retiredTripodLine.key });
  assert.equal(retiredPreview.status, "ready", "An explicitly retired original component can trigger a reviewed substitution");
  assert.equal(retiredPreview.options[0]?.replacement, substituteTripods.name);
  assert.equal(retiredPreview.options[0]?.priceAdjustmentPence, 500);
  await db.patch(tripods._id, { active: false, quantityOwned: undefined });
  assert.deepEqual(await preview.basketPreview.handler({ db }, { items: [retiredTripodLine], sourceKey: retiredTripodLine.key }),
    { status: "refresh_required", options: [] }, "Malformed capacity still requires a stock check");
  await db.patch(tripods._id, { active: true, quantityOwned: 2 });
  const alternateFx3 = put("listings", {
    title: "2x Sony FX3 cinema package", active: true, stockMappingStatus: "complete", category: "FX3 kits", components: fx3Kit.components, pricing: { daily: 132 },
  });
  put("reservations", { inventoryUnitId: tripods._id, start: args.start, end: args.end, qty: 2, status: "confirmed" });
  const unknownKit = put("listings", {
    title: "Kit with incomplete inventory", active: true, stockMappingStatus: "incomplete", category: "FX3 kits",
    components: [{ inventoryUnitId: otherUnit._id, qty: 1 }], pricing: { daily: 45 },
  });
  const source = { key: "fx3-kit", listingId: fx3Kit._id, start: args.start, end: args.end, pickupTime: "09:00", returnTime: "12:00" };
  const unknownLine = { key: "unknown-kit", listingId: unknownKit._id, start: source.start, end: source.end, pickupTime: "12:00", returnTime: "15:00" };
  const baseline = await preview.basketPreview.handler({ db }, { items: [source], sourceKey: source.key });
  assert.equal(baseline.options[0]?.replacement, substituteTripods.name);
  for (const [retainedLine, expectedStatus] of [
    [unknownLine, "refresh_required"],
    [{ ...unknownLine, pickupTime: "12:59" }, "refresh_required"],
    [{ ...unknownLine, pickupTime: "13:00" }, "ready"],
    [{ ...unknownLine, pickupTime: undefined }, "refresh_required"],
    [{ ...unknownLine, start: source.start + 2 * 86400000, end: source.end + 2 * 86400000 }, "ready"],
  ]) {
    const basket = { items: [source, retainedLine], sourceKey: source.key };
    const sets = await replacements.sets.handler({ db }, basket);
    assert.equal(sets.status, expectedStatus, "set preview and click-time recheck use the buffered stock window");
    assert.equal(sets.reason, expectedStatus === "ready" ? undefined : "retained_mapping", "only unresolved overlapping demand needs a team check");
    const singles = await replacements.forCart.handler({ db }, { items: basket.items });
    assert.equal(singles.lineStatusByKey?.[source.key], expectedStatus === "ready" ? "unavailable" : "unconfirmed", "single-listing replacement uses the same stock window");
    for (const scope of ["single", "group"]) {
      const actual = await preview.basketPreview.handler({ db }, { ...basket, scope });
      assert.deepEqual(actual, expectedStatus === "ready" ? baseline : { status: "refresh_required", reason: "retained_mapping", options: [] },
        "component replacement must withhold only an option whose stock cannot be verified against retained demand");
    }
  }
  const laterFx3 = { ...source, key: "later-fx3", start: source.start + 4 * 86400000, end: source.end + 4 * 86400000 };
  await db.patch(fx3Kit._id, { unavailableDates: [new Date(laterFx3.start).toISOString().slice(0, 10)] });
  for (const items of [[source, unknownLine, laterFx3], [laterFx3, unknownLine, source]]) {
    const singles = await replacements.forCart.handler({ db }, { items });
    assert.equal(singles.status, "ready");
    assert.equal(singles.lineStatusByKey[source.key], "unconfirmed");
    assert.deepEqual(singles.results[source.key], []);
    assert.equal(singles.lineStatusByKey[laterFx3.key], "unavailable");
    assert.deepEqual(singles.results[laterFx3.key].map(choice => choice.listingId), [alternateFx3._id],
      "retained unknown demand cannot erase a checked offer for a provably disjoint basket line");
  }
  const { key: _key, ...retainedItem } = unknownLine;
  const pricing = await preview.resolveForPricing.handler({ db }, {
    listingId: fx3Kit._id, start: source.start, end: source.end, pickupTime: source.pickupTime, returnTime: source.returnTime, quantity: 1,
    originalMasterItemId: tripods.rmv2ItemId, replacementMasterItemId: substituteTripods.rmv2ItemId, otherItems: [retainedItem],
  });
  assert.equal(pricing.providedBasketStockAvailable, false, "full pricing must keep rejecting an unresolved retained line");
  await db.patch(state._id, { lastSyncedAt: 0 });
  const staleBasket = { items: [source, unknownLine], sourceKey: source.key };
  assert.deepEqual(await replacements.sets.handler({ db }, staleBasket), { status: "refresh_required" }, "sync staleness has retry guidance even if a mapping check is pending");
  assert.deepEqual(await preview.basketPreview.handler({ db }, staleBasket), { status: "refresh_required", options: [] });
  console.log("PASS owner-only replacement preview: actual mapped units and price, stale stock/value rejected; checkout and availability remain disabled");
})().catch(error => { console.error(error); process.exitCode = 1; });

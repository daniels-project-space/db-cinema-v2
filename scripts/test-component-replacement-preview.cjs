const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "component-preview-admin";
const preview = load("convex/componentReplacementPreview.ts");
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
  const otherUnit=unit('unrelated',1000);
  const otherListing=put('listings',{title:'Separate light',active:true,components:[{inventoryUnitId:otherUnit._id,qty:1}],pricing:{daily:20},unavailableDates:[new Date(args.start).toISOString().slice(0,10)]});
  const independentLine={key:'light',listingId:otherListing._id,start:args.start,end:args.end};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,independentLine],sourceKey:'kit'}),publicPreview,'an unrelated unavailable item does not hide this checked alternative');
  const sharedCandidate=put('listings',{title:'Shared replacement',active:true,components:[{inventoryUnitId:replacement._id,qty:2}],pricing:{daily:20}});
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,{...independentLine,listingId:sharedCandidate._id}],sourceKey:'kit'}),{status:'ready',options:[]},'retained items sharing replacement stock still prevent overselling');
  const secondLine={...basketLine,key:'kit-2'};
  assert.deepEqual(await preview.basketPreview.handler({db},{items:[basketLine,secondLine],sourceKey:'kit'}),{status:'ready',options:[{optionId,original:'old',replacement:'new',equipmentPricePence:21000,priceAdjustmentPence:1000,quantity:2}]},'identical rows share one checked replacement and correctly scaled price');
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
  console.log("PASS owner-only replacement preview: actual mapped units and price, stale stock/value rejected; checkout and availability remain disabled");
})().catch(error => { console.error(error); process.exitCode = 1; });

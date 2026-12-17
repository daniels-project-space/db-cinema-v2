const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const sync = load("convex/sync.ts");
const preview = load("convex/componentReplacementPreview.ts");
const masterItemId = "gm-standalone";
const body = { masterItemId: "body", name: "Cinema body", qty: 1, quantityOwned: 3, active: true, replacementCost: 3000 };
const rule = {
  originalMasterItemId: "declared:lens-f4", replacementMasterItemId: masterItemId,
  declaredMissingOriginal: {
    descriptorId: "declared:lens-f4", label: "16–35mm f/4 lens", quantityPerKit: 1,
    sourceUrl: "https://example.invalid/manager-listing", sourceExcerpt: "Includes a 16–35mm f/4 lens.",
  },
  quantityPerKit: 1, priceAdjustmentPence: 500, replacementSizeScore: 2, reviewedAt: Date.now() - 10_000,
  weights: [{ masterItemId: "body", weightGrams: 1000 }, { masterItemId, weightGrams: 800 }],
  replacementInventory: { masterItemId, active: true, quantityOwned: 2, replacementCost: 2000, name: "Sony 16–35mm f/2.8 GM" },
};
const unnamedRule = { ...rule, replacementInventory: { ...rule.replacementInventory } };
delete unnamedRule.replacementInventory.name;
const evidence = reviewedSubstitution => ({ version: 1, checkoutAvailable: false, reviewedSubstitutions: [reviewedSubstitution] });
const product = {
  hyggloProductId: 7111, copySourceFingerprint: `v1:${"a".repeat(64)}`,
  stockMappingStatus: "not_owned", stockComponents: [body], marketingOnly: false,
  marketingOnlyMode: "manual", marketingOnlyUpdatedAt: 1, slug: "camera-kit-7111",
  title: "Camera kit", category: "Cameras", itemType: "camera-body", sizeScore: 1, weightKg: 2,
  sourceImages: [], pricing: { daily: 100 }, depositAmount: 3000, minimumRentalDays: 1, unavailableDates: [],
};
const loadListing = (slug = product.slug) => db.query("listings").withIndex("by_slug", q => q.eq("slug", slug)).first();
const loadUnits = () => db.query("inventory_units").withIndex("by_rmv2ItemId", q => q.eq("rmv2ItemId", masterItemId)).take(2);
const apply = (review, patch = {}) => sync.applyCatalog.handler({ db }, { items: [{ ...product, ...patch, componentReplacementEvidence: evidence(review) }] });
const stockNow = Date.now();
const day = Date.UTC(2031, 0, 1);
let sequence = 0;
const sharedStock = (qty, windows = []) => sync.applySharedStock.handler({ db }, {
  snapshot: { checkedAt: stockNow + sequence++, version: 2, turnaroundBufferMinutes: 60, units: [
    { masterItemId: "body", active: true, quantityOwned: 3, windows: [] },
    { masterItemId, active: qty > 0, quantityOwned: qty, windows },
  ] },
});
const selection = listingId => ({
  listingId, originalMasterItemId: rule.originalMasterItemId, replacementMasterItemId: masterItemId,
  start: day, end: day, quantity: 1, pickupTime: "10:00", returnTime: "18:00",
});
const basket = listingId => preview.basketPreview.handler({ db }, {
  items: [{ key: "kit", listingId, start: day, end: day, pickupTime: "10:00", returnTime: "18:00" }], sourceKey: "kit",
});

(async () => {
  await apply(unnamedRule);
  assert.deepEqual(await loadUnits(), [], "historical unnamed evidence alone cannot create a physical pool");
  await apply(rule, { copySourceFingerprint: undefined });
  assert.deepEqual(await loadUnits(), [], "missing provenance cannot create a pool");
  assert.equal((await loadListing()).componentReplacementEvidence, undefined);
  await apply({ ...rule, reviewedAt: Date.now() + 60_000 });
  assert.deepEqual(await loadUnits(), [], "future-dated evidence cannot create a pool");
  await apply({ ...rule, replacementInventory: { ...rule.replacementInventory, name: " \n " } });
  assert.deepEqual(await loadUnits(), [], "invalid replacement metadata cannot create a pool");

  process.env.RMV2_WEBHOOK_URL = "https://manager-fixture.convex.site/dbcinema/booking-sync";
  process.env.RMV2_WEBHOOK_SECRET = "test-manager-service-token";
  const fetchBefore = global.fetch;
  try {
    global.fetch = async (_url, init) => {
      assert.equal(init.headers["x-dbcinema-sync-token"], "test-manager-service-token");
      return { ok: true, json: async () => ({ protocolVersion: 1, status: "success",
        path: "hygglo_products:catalogueForStorefront", value: [{
          productId: product.hyggloProductId, name: "Camera kit", prices: [{ days: 1, pricePerDay: 100 }],
          valuation: 3000, minimumRentalDays: 1,
          isMarketingOnly: false, marketingOnlyMode: "manual", marketingOnlyUpdatedAt: 1,
          copySourceFingerprint: product.copySourceFingerprint,
          stockMapping: { version: 1, complete: false, owned: false, components: [body] },
          componentReplacementEvidence: evidence(rule),
        }],
      }) };
    };
    await sync.syncFromRmv2.handler({
      runQuery: async () => null,
      runMutation: async (_reference, args) => sync.applyCatalog.handler({ db }, args),
    }, {});
  } finally { global.fetch = fetchBefore; }

  const [pool] = await loadUnits();
  const listing = await loadListing();
  assert(pool);
  assert.equal(pool.sku, `mi-${masterItemId}`);
  assert.equal(pool.name, rule.replacementInventory.name);
  assert.equal(pool.quantityOwned, 0, "positive review evidence is not a stock receipt");
  assert.equal(pool.active, false);
  assert.equal(pool.reviewedSubstituteOnly, true);
  assert.equal(listing.stockMappingStatus, "not_owned");
  assert.equal(listing.components.length, 1, "the baseline unavailable kit retains only its genuine mappings");
  assert.notEqual(listing.components[0].inventoryUnitId, pool._id);
  assert.equal(listing.componentReplacementEvidence.checkoutAvailable, false);
  assert.deepEqual(await basket(listing._id), { status: "refresh_required", options: [] });

  await sharedStock(2);
  assert.equal((await loadUnits())[0]._id, pool._id, "shared stock activates the identical physical pool");
  const options = await basket(listing._id);
  assert.equal(options.status, "ready");
  assert.equal(options.options.length, 1);
  assert.equal(options.options[0].replacement, rule.replacementInventory.name);
  const candidate = await preview.resolveForPricing.handler({ db }, selection(listing._id));
  assert.equal(candidate.kitStockAvailable, true);
  assert(candidate.physicalDemands.some(demand => demand.inventoryUnitId === pool._id));

  await sharedStock(2, [{ start: day, end: day + 86_400_000, qty: 2 }]);
  assert.deepEqual(await basket(listing._id), { status: "ready", options: [] }, "another channel uses that same stock pool");
  await sharedStock(1);
  await apply(rule);
  assert.equal((await loadUnits())[0].quantityOwned, 1, "catalogue import cannot restore old shared quantities");
  await assert.rejects(preview.resolveForPricing.handler({ db }, selection(listing._id)), /inventory has changed/i);

  await sharedStock(2);
  await apply(unnamedRule);
  await assert.rejects(preview.resolveForPricing.handler({ db }, selection(listing._id)), /inventory has changed/i,
    "an unnamed historical receipt cannot reuse a standalone-only pool after expiry or removal of provenance");
  await apply(rule);
  assert.equal((await basket(listing._id)).options.length, 1);
  await sync.applyCatalog.handler({ db }, { items: [product] });
  assert.deepEqual(await basket(listing._id), { status: "ready", options: [] }, "withdrawn review cannot be used even while the physical pool exists");

  const otherProduct = { ...product, hyggloProductId: 7112, slug: "another-camera-kit-7112",
    componentReplacementEvidence: evidence({ ...rule, replacementInventory: { ...rule.replacementInventory, replacementCost: 2100 } }),
  };
  await sync.applyCatalog.handler({ db }, { items: [{ ...product, componentReplacementEvidence: evidence(rule) }, otherProduct] });
  assert.equal((await loadListing()).componentReplacementEvidence, undefined);
  assert.equal((await loadListing(otherProduct.slug)).componentReplacementEvidence, undefined, "conflicting reviews of the same pool do not produce selectable variants");

  const directListing = {
    ...product, hyggloProductId: 7113, slug: "regular-lens-7113", title: "Regular lens",
    stockMappingStatus: "complete", stockComponents: [{ masterItemId, name: "Primary catalogue name", qty: 1, quantityOwned: 3, active: true, replacementCost: 2400 }],
  };
  await sync.applyCatalog.handler({ db }, { items: [{ ...product, componentReplacementEvidence: evidence(rule) }, directListing] });
  const [primary] = await loadUnits();
  assert.equal(primary._id, pool._id);
  assert.equal(primary.name, "Primary catalogue name", "actual catalogue mapping takes priority over substitution metadata");
  assert.equal(primary.replacementCost, 2400);
  assert.equal(primary.quantityOwned, 2, "shared receipt still owns the count after it becomes ordinary stock");
  assert.equal(primary.reviewedSubstituteOnly, undefined);

  const wrongUnit = put("inventory_units", { sku: "mi-other-candidate", rmv2ItemId: "different-master", active: true, quantityOwned: 1, replacementCost: 2000, name: "Different master" });
  const collisionRule = { ...rule, replacementMasterItemId: "other-candidate",
    weights: [rule.weights[0], { masterItemId: "other-candidate", weightGrams: 800 }],
    replacementInventory: { ...rule.replacementInventory, masterItemId: "other-candidate" },
  };
  await apply(collisionRule);
  assert.equal((await db.get(wrongUnit._id)).rmv2ItemId, "different-master", "a SKU collision never relinks another physical pool");
  assert.deepEqual(await basket(listing._id), { status: "refresh_required", options: [] });
  console.log("PASS authenticated standalone replacement import, exact pool activation, shared occupancy, stale/legacy evidence rejection and primary catalogue priority");
})().catch(error => { console.error(error); process.exitCode = 1; });

// Synthetic source mappings only. Production physical identities come from
// Rental Manager; this test never creates or updates real inventory.
const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const sync = load("convex/sync.ts");
const availability = load("convex/availability.ts");
const { assertRentalInventory } = load("convex/lib/rentalInventory.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const start = Date.UTC(2031, 0, 1), end = start + 86400000;
const pool = (fixtureId, name, qty = 1, quantityOwned = 1) => ({
  masterItemId: fixtureId, name, qty, quantityOwned, active: true, replacementCost: 1000,
});
const fx3 = pool("fixture-fx3", "Sony FX3", 1, 3);
const focalLengths = [16, 25, 50, 75, 125];
const lenses = focalLengths.map(mm => pool(`fixture-vespid-${mm}`, `DZO Vespid ${mm}mm`));
const listing = (id, title, components, extra = {}) => ({
  hyggloProductId: id, slug: `fixture-${id}`, title, category: "Equipment",
  itemType: "lens", stockMappingStatus: "complete", stockComponents: components,
  sizeScore: 1, weightKg: 1, sourceImages: [], pricing: { daily: 100 },
  depositAmount: 1000, minimumRentalDays: 1, unavailableDates: [], ...extra,
});
const find = id => db.query("listings").withIndex("by_slug", q => q.eq("slug", `fixture-${id}`)).first();
const cart = rows => availability.forCart.handler(ctx, { items: rows.map(row => ({ listingId: row._id, start, end })) });

(async () => {
  const rows = [
    listing(1, "Sony FX3", [fx3]),
    listing(2, "3x Sony FX3", [{ ...fx3, qty: 3 }]),
    ...lenses.map((lens, i) => listing(10 + i, lens.name, [lens])),
    listing(20, "DZO Vespid five-lens set", lenses),
    listing(21, "DZO Vespid 25/50/75 set", lenses.slice(1, 4)),
    listing(22, "DZO Vespid 100mm", [], { stockMappingStatus: "not_owned", marketingOnly: true }),
  ];
  await sync.applyCatalog.handler(ctx, { items: rows });
  const units = await db.query("inventory_units").collect();
  await sync.applySharedStock.handler(ctx, { snapshot: {
    version: 2, turnaroundBufferMinutes: 60, checkedAt: Date.now(),
    units: units.filter(u => u.rmv2ItemId).map(u => ({
      masterItemId: u.rmv2ItemId, active: true, quantityOwned: u.quantityOwned, windows: [],
    })),
  } });
  const single = await find(1), triple = await find(2), set = await find(20);
  const individual = await Promise.all(lenses.map((_, i) => find(10 + i)));
  const trio = await find(21), excluded = await find(22);
  assert.equal((await availability.forListing.handler(ctx, { listingId: single._id, start, end })).owned, 3);
  assert.equal((await cart([single, single, single]))[single._id].ok, true);
  assert.equal((await cart([triple, single]))[triple._id].ok, false);
  assert.equal((await cart([triple]))[triple._id].ok, true);
  assert.equal((await cart(individual))[individual[0]._id].ok, true);
  assert.equal((await cart([set, individual[0]]))[set._id].ok, false);
  assert.equal((await cart([trio, individual[0]]))[trio._id].ok, true);
  assert.equal((await cart([trio, individual[1]]))[trio._id].ok, false);
  assert.equal((await cart([excluded]))[excluded._id].ok, false);
  const reserved = put("reservations", { inventoryUnitId: individual[1].components[0].inventoryUnitId,
    source: "site", status: "confirmed", start, end, qty: 1 });
  assert.equal((await cart([set]))[set._id].ok, false);
  assert.equal((await cart([individual[1]]))[individual[1]._id].ok, false);
  await assert.rejects(assertRentalInventory(ctx, [{ listingId: set._id, start, end, qty: 1 }]), /already reserved/i);
  await db.patch(reserved._id, { status: "cancelled" });
  assert.equal((await cart([set]))[set._id].ok, true);
  console.log("PASS synthetic FX3 and Vespid shared physical inventory, sets and exclusions");
})().catch(error => { console.error(error); process.exitCode = 1; });

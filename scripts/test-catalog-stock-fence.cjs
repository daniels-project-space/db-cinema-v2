const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "catalog-fence-owner";
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const sync = load("convex/sync.ts"), admin = load("convex/marketingAdmin.ts");
const ctx = { db };
const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1 });
const listing = (title, properties = {}) => put("listings", { title, slug: title.toLowerCase().replaceAll(" ", "-"), active: true, itemType: "accessory", components: [], pricing: { daily: 20 }, ...properties });

(async () => {
  const manager = listing("Manager camera", { hyggloProductId: 101, marketingOnlySource: "rental_manager", marketingOnly: false, marketingOnlyUpdatedAt: 1 });
  const suppressed = listing("Suppressed camera");
  const suppressedId = listing("Suppressed ID camera");
  const classified = listing("Classification lens");
  const multi = listing("Classification camera");
  const automatic = listing("Sony FX6 camera body", { itemType: "camera-body" });
  const reclassified = listing("Sony FX3 camera body");
  const manual = listing("Manual camera", { marketingOnlySource: "admin", marketingOnly: false });
  const finished = listing("Finished camera", { marketingOnlySource: "admin", marketingOnly: false });
  const operation = put("marketing_save_operations", { requestId: "catalog-fence-finish", state: "pending", changes: [{ listingId: finished._id, marketingOnly: true, expectedUpdatedAt: 0 }] });
  const cases = [
    { name: "manager tag", fn: sync.applyManagerMarketingTags, args: { changes: [{ productId: 101, marketingOnly: true, mode: "manual", updatedAt: 2 }] }, check: () => manager.marketingOnly === true },
    { name: "suppression by name", fn: sync.setSuppressed, args: { match: "^Suppressed camera$", suppressed: true }, check: () => suppressed.suppressed === true },
    { name: "suppression by ID", fn: sync.suppressByIds, args: { ids: [suppressedId._id], suppressed: true }, check: () => suppressedId.suppressed === true },
    { name: "item type", fn: sync.setItemTypes, args: { token: process.env.ADMIN_TOKEN, updates: [{ id: classified._id, itemType: "lens" }] }, check: () => classified.itemType === "lens" },
    { name: "classification", fn: sync.applyClassification, args: { token: process.env.ADMIN_TOKEN, items: [{ id: multi._id, itemType: "camera-body", category: "Cameras", isPackage: false, specs: {} }] }, check: () => multi.itemType === "camera-body" },
    { name: "manual marketing", fn: admin.save, args: { token: process.env.ADMIN_TOKEN, changes: [{ listingId: manual._id, marketingOnly: true }] }, check: () => manual.marketingOnly === true },
    { name: "manager save receipt", fn: admin.finishSave, args: { requestId: operation.requestId, results: [] }, check: () => operation.state === "complete" && finished.marketingOnly === true },
    { name: "automatic marketing", fn: admin.seedIdentified, args: {}, check: () => automatic.marketingOnly === true },
    { name: "automatic classification", fn: sync.reclassify, args: { token: process.env.ADMIN_TOKEN }, check: () => reclassified.itemType === "camera-body" },
  ];
  for (const entry of cases) {
    await assert.rejects(entry.fn.handler(ctx, entry.args), /recovery is in progress/, `${entry.name} must not write while stock is locked`);
    assert.equal(entry.check(), false, `${entry.name} leaves its listing unchanged while locked`);
  }
  fence.state = "open";
  for (const entry of cases) {
    await entry.fn.handler(ctx, entry.args);
    assert.equal(entry.check(), true, `${entry.name} completes when the fence reopens`);
  }
  console.log("PASS catalogue availability mutations respect the experimental stock fence.");
})().catch(error => { console.error(error); process.exitCode = 1; });

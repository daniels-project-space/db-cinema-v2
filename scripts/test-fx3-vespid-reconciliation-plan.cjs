const assert = require("node:assert/strict");
const { plan } = require("./plan-fx3-vespid-reconciliation.cjs");
const item = (id, name, qty = 1) => ({ _id: id, name_canonical: name, qty, status: "active", is_marketing_only: false });
const ids = { fx3: "fixture-camera", 16: "fixture-16", 25: "fixture-25", 50: "fixture-50", 75: "fixture-75", 125: "fixture-125" };
const products = [958202,958201,958200,958197,958206,958208,958242,958224,1011771,1011774,1048266,1093216];
const titles = ["DZO Vespid 16mm", "DZO Vespid 25mm", "DZO Vespid 50mm", "DZO Vespid 75mm",
  "DZO Vespid 125mm", "DZO Vespid 100mm", "DZO Vespid 25/50/75mm set", "DZO Vespid six-lens set",
  "2x Sony FX3 kit", "2x Sony FX3 kit", "2x Sony FX3 kit", "3x Sony FX3 kit"];
const snapshot = {
  ownerSelectedIds: ids,
  items: [item(ids.fx3, "Sony FX3", 3), ...[16,25,50,75,125].map(mm => item(ids[mm], `DZO Vespid ${mm}mm`))],
  listings: products.map((product_id, index) => ({ account_slug: "dbcinema", product_id, title: titles[index], revision: "null", verifiedComponentsRevision: "null", verifiedComponentsComplete: true, bookable: product_id !== 958208, otherVerifiedComponents: [] })),
};
const result = plan(snapshot);
assert.equal(result.applyAllowed, false);
assert.equal(result.payloads.length, 10);
assert(result.payloads.every(p => p.args.dry_run && p.args.expected_revision === "null"));
assert.deepEqual(result.payloads.find(p => p.args.product_id === 958242).args.components.map(c => c.item_id), [ids[25],ids[50],ids[75]]);
assert.equal(result.payloads.find(p => p.args.product_id === 1093216).args.components[0].qty, 3);
assert(!result.payloads.some(p => [958208,958224].includes(p.args.product_id)));
assert(result.issues.some(i => i.includes("confirm actual set contents")));
const missing = plan({ ...snapshot, ownerSelectedIds: { ...ids, 50: undefined } });
assert(!missing.payloads.some(p => [958200,958242].includes(p.args.product_id)));
const wrong = plan({ ...snapshot, ownerSelectedIds: { ...ids, 50: ids[25] } });
assert(wrong.issues.some(i => i.includes("Master identity needs review: 50")));
const wrongCameraCount = plan({ ...snapshot, items: snapshot.items.map(i => i._id === ids.fx3 ? { ...i, qty: 4 } : i) });
assert(!wrongCameraCount.payloads.some(p => [1011771,1011774,1048266,1093216].includes(p.args.product_id)),
  "Do not propose camera mappings while the master still reports four units");
const duplicateAccessories = { ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1011771
  ? { ...row, otherVerifiedComponents: [{ item_id: ids[16], qty: 1 }, { item_id: ids[16], qty: 1 }] } : row) };
assert(!plan(duplicateAccessories).payloads.some(p => p.args.product_id === 1011771),
  "Combined duplicate accessories cannot exceed owned stock");
const sufficientAccessories = { ...duplicateAccessories, items: snapshot.items.map(i => i._id === ids[16] ? { ...i, qty: 2 } : i) };
const components = plan(sufficientAccessories).payloads.find(p => p.args.product_id === 1011771).args.components;
assert.deepEqual(components.find(c => c.item_id === ids[16]), { item_id: ids[16], qty: 2 });
assert.equal(components.filter(c => c.item_id === ids[16]).length, 1);
const ambiguousAccessory = { ...sufficientAccessories, items: [...sufficientAccessories.items, item(ids[16], "Duplicate physical identity", 2)] };
assert(!plan(ambiguousAccessory).payloads.some(p => p.args.product_id === 1011771),
  "An accessory ID must resolve to one physical master");
const invalidAccessory = { ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1011771
  ? { ...row, otherVerifiedComponents: [null] } : row) };
assert(!plan(invalidAccessory).payloads.some(p => p.args.product_id === 1011771),
  "Malformed accessory evidence cannot produce a mapping");
const changedTitles = { ...snapshot, listings: snapshot.listings.map(row =>
  row.product_id === 958242 ? { ...row, title: "DZO Vespid 25/50/100mm set" } :
  row.product_id === 1093216 ? { ...row, title: "2x Sony FX3 kit" } :
  row.product_id === 958200 ? { ...row, title: "DZO Vespid 50mm and 100mm" } : row) };
const changedPlan = plan(changedTitles);
for (const id of [958242, 1093216, 958200]) {
  assert(!changedPlan.payloads.some(p => p.args.product_id === id), "Changed listing content must not inherit a stale mapping");
  assert(changedPlan.issues.some(issue => issue.includes(`Listing ${id}: current title`)));
}
const expandedSet = { ...snapshot, listings: snapshot.listings.map(row => row.product_id === 958242
  ? { ...row, title: "DZO Vespid 25mm / 50mm / 75mm set" } : row) };
assert(plan(expandedSet).payloads.some(p => p.args.product_id === 958242), "Explicit focal lengths are accepted");
const bundledMaster = { ...snapshot, items: snapshot.items.map(i => i._id === ids[25]
  ? { ...i, name_canonical: "DZO Vespid 16/25mm set" } : i) };
assert(!plan(bundledMaster).payloads.some(p => [958201,958242].includes(p.args.product_id)),
  "A bundled physical master cannot be mistaken for an individual focal length");
const exposed100 = plan({ ...snapshot, listings: snapshot.listings.map(row => row.product_id === 958208
  ? { ...row, title: undefined, bookable: true } : row) });
assert(exposed100.issues.some(issue => issue.includes("100mm listing 958208")),
  "An exposed excluded lens must be reported even if its title is missing");
const singleBundle = plan({ ...snapshot, listings: snapshot.listings.map(row => row.product_id === 958202
  ? { ...row, title: "DZO Vespid 16mm lens kit" } : row) });
assert(!singleBundle.payloads.some(p => p.args.product_id === 958202),
  "A bundle title cannot establish the single-lens physical mapping");
const bundledCamera = plan({ ...snapshot, items: snapshot.items.map(i => i._id === ids.fx3
  ? { ...i, name_canonical: "3x Sony FX3 camera kit" } : i) });
assert(!bundledCamera.payloads.some(p => [1011771,1011774,1048266,1093216].includes(p.args.product_id)),
  "A kit or multi-camera master cannot establish a single physical camera");
const implicitCameraBundle = plan({ ...snapshot, items: snapshot.items.map(i => i._id === ids.fx3
  ? { ...i, name_canonical: "Sony FX3 24–70mm" } : i) });
assert(!implicitCameraBundle.payloads.some(p => [1011771,1011774,1048266,1093216].includes(p.args.product_id)),
  "A camera master naming a lens range cannot be assumed to be a body-only stock pool");
const cameraAsAccessory = plan({ ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1011771
  ? { ...row, otherVerifiedComponents: [{ item_id: ids.fx3, qty: 1 }] } : row) });
assert(!cameraAsAccessory.payloads.some(p => p.args.product_id === 1011771),
  "An accessory cannot duplicate the camera master in the same kit");
const staleManifest = plan({ ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1048266
  ? { ...row, revision: "new-revision" } : row) });
assert(!staleManifest.payloads.some(p => p.args.product_id === 1048266),
  "An accessory manifest verified for another listing revision cannot produce a proposal");
const partialManifest = plan({ ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1048266
  ? { ...row, verifiedComponentsComplete: false } : row) });
assert(!partialManifest.payloads.some(p => p.args.product_id === 1048266),
  "A manifest not confirmed complete cannot produce a proposal");
const advertisedKit = { ...snapshot, listings: snapshot.listings.map(row => row.product_id === 1048266
  ? { ...row, title: "2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods" } : row) };
assert(!plan(advertisedKit).payloads.some(p => p.args.product_id === 1048266),
  "An empty manifest cannot silently remove advertised lenses and tripods");
const wrongLensKit = { ...advertisedKit, items: [...advertisedKit.items, item("fixture-tripod", "Smallrig tripod", 2)],
  listings: advertisedKit.listings.map(row => row.product_id === 1048266
    ? { ...row, otherVerifiedComponents: [{ item_id: ids[16], qty: 1 }, { item_id: "fixture-tripod", qty: 2 }] } : row) };
assert(!plan(wrongLensKit).payloads.some(p => p.args.product_id === 1048266),
  "A different focal length cannot stand in for the advertised 24–70mm lens");
const completeKit = { ...wrongLensKit, items: [...wrongLensKit.items, item("fixture-24-70", "Sony 24–70mm GM lens", 2)],
  listings: wrongLensKit.listings.map(row => row.product_id === 1048266
    ? { ...row, otherVerifiedComponents: [{ item_id: "fixture-24-70", qty: 2 }, { item_id: "fixture-tripod", qty: 2 }] } : row) };
assert(plan(completeKit).payloads.some(p => p.args.product_id === 1048266),
  "A revision-bound manifest covering both advertised accessory categories remains reviewable");
console.log("PASS offline inventory reconciliation plan and missing-evidence guards");

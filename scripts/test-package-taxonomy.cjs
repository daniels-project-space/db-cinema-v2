const assert = require('node:assert/strict');
const fs = require('node:fs');
const h = require('./lib/rentalTestHarness.cjs');

const { bundleIncludes, categoryFor, deriveItemType, deriveSpecs, isGenuineBundle } = h.load('convex/lib/taxonomy.ts');
const cases = [
  ['Sony FX3 + Sony G Master 24-70mm + DJI RS 3 Pro Gimbal', true, 'Packages'],
  ['DJI RS 3 Pro Gimbal + Sony FX3 + Sony G Master 24-70mm', true, 'Packages'],
  ['Sony FX3 + Sony G Master 24-70mm + Atomos Ninja V Monitor', true, 'Packages'],
  ['Sony FX3 + Nanlite Forza 300 + Rode Wireless GO', true, 'Packages'],
  ['Nanlite Forza 300 Light + Sennheiser Wireless Mic + Atomos Ninja Monitor', true, 'Packages'],
  ['Sony FX3 + Sony G Master 24-70mm', false, 'Cameras'],
  ['Sony FX3 + DJI RS 3 Pro Gimbal', false, 'Cameras'],
  ['Sony FX3 + G Master 24-70mm + 4x NP-FZ100 Batteries', false, 'Cameras'],
  ['Sony FX3 + 2x NP-FZ100 Batteries + CFexpress Card', false, 'Cameras'],
  ['2x Nanlite PavoTube 30X II Lights', false, 'Lighting'],
  ['Sony FX3 Set with G Master Lens', false, 'Cameras'],
  ['Sony FX3 Production Kit with G Master Lens', true, 'Packages'],
];

for (const [title, expectedPackage, expectedCategory] of cases) {
  assert.equal(isGenuineBundle(title), expectedPackage, title);
  assert.equal(categoryFor(title), expectedCategory, title);
}

const reverseOrder = bundleIncludes('DJI RS 3 Pro Gimbal + Sony FX3 + 24-70mm');
assert(reverseOrder.includes('lens'));
assert(reverseOrder.includes('gimbal'));

const lens = 'Sony 24-70mm f2.8 GM Zoom Lens | E Mount Mirrorless Lens Aputure Nanlite Camera';
const orion = 'Atlas Orion 40mm 65mm 100mm 2x Anamorphic Cine Cinema Prime Lens Set PL Camera';
const reviewedListings = [
  ['Nanlite FC500B FC 500B Bi Color LED Video Light | Stand Studio Light Monitor', 'light', 'Lighting', []],
  ['2x Nanlite 500B + 300 Bi Color LED Video Light | Stands Studio Light Monitor', 'light', 'Lighting', []],
  [lens, 'lens', 'Lenses', []],
  [orion, 'lens', 'Lenses', []],
  ['Atomos Ninja V NinjaV 5 Ninja5 4K Monitor Recorder 1TB SSD Video Camera', 'monitor', 'Monitors', ['accessory']],
  ['Atomos Ninja V 5-inch 4K Monitor Recorder with 1TB SSD', 'monitor', 'Monitors', ['accessory']],
];
for (const [title, type, category, inclusions] of reviewedListings) {
  assert.equal(deriveItemType(title), type, title);
  assert.equal(categoryFor(title), category, title);
  assert.deepEqual(bundleIncludes(title), inclusions, title);
  assert.equal(categoryFor(`  ${title.toLowerCase().replaceAll(' ', '  ')}  `), category, title);
}
assert.equal(deriveSpecs(lens, 'lens').mount, 'E');
assert.equal(deriveSpecs(lens, 'lens').lensFocal, '24-70');
assert.equal(categoryFor('Sony FX3 + Atomos Ninja V + Nanlite FC500B LED Light'), 'Packages');
assert.equal(deriveItemType('Zoom H6 Field Recorder + Atomos Ninja V Monitor'), 'recorder');
assert.equal(categoryFor('Nanlite FC500B LED Light | Atomos Ninja V Monitor + Rode Wireless GO'), 'Packages');

const prompt = fs.readFileSync('scripts/classify.mjs', 'utf8');
assert.match(prompt, /at least THREE DISTINCT major rental gear types/);
assert.match(prompt, /camera \+ gimbal \+ lens qualifies/);
assert.match(prompt, /A camera with a lens alone is not a package/);

async function verifyExistingListingSync() {
  const { syncFromRmv2, applyCatalog } = h.load('convex/sync.ts');
  const component = { masterItemId: 'fixture-lens', name: 'Sony FE 24–70mm GM', qty: 1, quantityOwned: 2, active: true, replacementCost: 1500 };
  const source = {
    productId: 1, name: lens, copySourceFingerprint: `v1:${'a'.repeat(64)}`,
    isMarketingOnly: false, marketingOnlyMode: 'automatic', marketingOnlyUpdatedAt: 1,
    prices: [{ days: 1, pricePerDay: 30 }],
    stockMapping: { version: 1, complete: true, owned: true, components: [component] },
  };
  const orionSource = {
    ...source, productId: 1029181, name: orion, isMarketingOnly: true,
    images: [{ fullSizeUrl: 'https://example.com/fixture.jpg' }],
    stockMapping: { version: 1, complete: false, owned: false, components: [] },
  };
  const spotlight = [
    { ...orionSource, productId: 947433, name: 'Sony Venice 6K Full Frame Digital Cinema Camera' },
    { ...orionSource, productId: 1029213, name: 'RED Komodo X 6K Digital Cinema Camera' },
    orionSource,
  ];
  process.env.RMV2_WEBHOOK_URL = 'https://fixture-manager.convex.site/dbcinema/booking-sync';
  process.env.RMV2_WEBHOOK_SECRET = 'fixture-token';
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://fixture-manager.convex.site/dbcinema/storefront-read');
    const { path } = JSON.parse(options.body);
    return { ok: true, json: async () => ({ protocolVersion: 1, status: 'success', path, value: [source, ...spotlight] }) };
  };
  try {
    const ctx = { db: h.db };
    await syncFromRmv2.handler({ runQuery: async () => null, runMutation: async (_, { items }) => applyCatalog.handler(ctx, {
      fingerprint: 'fixture-before-taxonomy-fix',
      items: items.map((item) => ({ ...item, category: 'Packages', itemType: 'camera-body', specs: {} })),
    }) }, {});
    const { bestSellers } = h.load('convex/catalog.ts');
    const beforeShowcase = await bestSellers.handler(ctx, { homeShowcase: true, limit: 3 });
    assert.deepEqual(beforeShowcase.map(listing => listing.title), ["Sony VENICE 6K", "Atlas Orion Anamorphic Set", "RED KOMODO-X 6K"],
      'The homepage uses the known Orion set identity before the synced taxonomy is repaired');
    assert.equal(beforeShowcase[1].bookable, false);
    const before = h.tables.get('listings').find((listing) => listing.hyggloProductId === source.productId);
    assert.equal(before.category, 'Packages');
    const identity = structuredClone({ id: before._id, slug: before.slug, title: before.title, components: before.components, pricing: before.pricing });
    await syncFromRmv2.handler({ runQuery: async () => null, runMutation: async (_, args) => applyCatalog.handler(ctx, args) }, {});
    const after = await h.db.get(identity.id);
    const afterShowcase = await bestSellers.handler(ctx, { homeShowcase: true, limit: 3 });
    assert.deepEqual(afterShowcase.map(listing => listing.title), ["Sony VENICE 6K", "Atlas Orion Anamorphic Set", "RED KOMODO-X 6K"]);
    assert.equal(afterShowcase[1].category, 'Lenses');
    assert.equal(afterShowcase[1].bookable, false, 'Featuring a lens does not enable rental');
    assert.equal(afterShowcase[1].marketingOnly, true);
    assert.equal(after.category, 'Lenses');
    assert.equal(after.itemType, 'lens');
    assert.deepEqual({ id: after._id, slug: after.slug, title: after.title, components: after.components, pricing: after.pricing }, identity);
  } finally {
    global.fetch = originalFetch;
  }
}

verifyExistingListingSync().then(() => console.log('Package taxonomy and authenticated catalogue sync tests passed')).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

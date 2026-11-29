const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const { applyCatalog } = harness.load('convex/sync.ts');
const ctx = { db: harness.db };
const source = { hyggloProductId: 1048266, slug: 'renamed-kit-1048266', title: 'Renamed kit', category: 'Cameras', itemType: 'camera-body', sizeScore: 1, weightKg: 1, sourceImages: [], pricing: { daily: 50 }, depositAmount: 200, minimumRentalDays: 1, unavailableDates: [], stockMappingStatus: 'complete', stockComponents: [{ masterItemId: 'fx3', name: 'Sony FX3', qty: 2, quantityOwned: 4, replacementCost: 1000, active: true }] };

(async () => {
  const original = harness.put('listings', { slug: 'original-kit-1048266', title: 'Original kit', hyggloProductId: 1048266, active: true, components: [], pricing: { daily: 50 }, depositAmount: 200, category: 'Cameras' });
  const historical = harness.put('listings', { slug: source.slug, title: 'Archived kit', hyggloProductId: 1048266, active: false, components: [], pricing: { daily: 50 }, depositAmount: 200, category: 'Cameras' });
  await applyCatalog.handler(ctx, { items: [source] });
  assert.equal(original.active, true);
  assert.equal(original.slug, 'original-kit-1048266', 'Existing links and booking references remain stable');
  assert.equal(original.title, 'Renamed kit');
  assert.equal(original.stockMappingStatus, 'complete');
  assert.equal(historical.active, false, 'An old slug does not replace the active listing');
  await applyCatalog.handler(ctx, { items: [source] });
  assert.equal((await ctx.db.query('listings').withIndex('by_hyggloProductId', q => q.eq('hyggloProductId', 1048266)).collect()).length, 2, 'Repeated sync creates no new listing');
  await assert.rejects(applyCatalog.handler(ctx, { items: [source, source] }), /Duplicate source listing identity/);
  harness.put('listings', { slug: 'foreign-kit', title: 'Different product', hyggloProductId: 999, active: false, components: [], pricing: { daily: 50 }, depositAmount: 200, category: 'Cameras' });
  await assert.rejects(applyCatalog.handler(ctx, { items: [{ ...source, slug: 'foreign-kit' }] }), /slug belongs to another product/);
  harness.put('listings', { slug: 'unidentified-kit', title: 'Unidentified product', active: true, components: [], pricing: { daily: 50 }, depositAmount: 200, category: 'Cameras' });
  await assert.rejects(applyCatalog.handler(ctx, { items: [{ ...source, slug: 'unidentified-kit' }] }), /slug belongs to another product/, 'A matching slug alone must not claim an unidentified listing');
  harness.put('listings', { slug: 'second-active', title: 'Duplicate', hyggloProductId: 1048266, active: true, components: [], pricing: { daily: 50 }, depositAmount: 200, category: 'Cameras' });
  await assert.rejects(applyCatalog.handler(ctx, { items: [source] }), /Ambiguous source listing identity/);
  console.log('Catalog stable listing identity tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

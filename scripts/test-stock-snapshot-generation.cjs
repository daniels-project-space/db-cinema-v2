const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const sync = load('convex/sync.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
put('inventory_units', { name: 'Camera', rmv2ItemId: 'camera', active: true, quantityOwned: 1 });
const now = Date.now();
const makeSnapshot = (extra = {}) => ({ version: 1, checkedAt: now, units: [{ masterItemId: 'camera', active: true, quantityOwned: 1, windows: [] }], ...extra });
const apply = snapshot => sync.applySharedStock.handler(ctx, { snapshot });
const cursor = async () => JSON.parse((await db.query('rmv2_sync_state').withIndex('by_key', q => q.eq('key', 'shared-stock-v1')).first()).cursor);
(async () => {
  delete process.env.SHARED_STOCK_SNAPSHOT_GENERATION_EXPERIMENTAL;
  await apply(makeSnapshot());
  assert.equal((await cursor()).stockGeneration, undefined);
  process.env.SHARED_STOCK_SNAPSHOT_GENERATION_EXPERIMENTAL = 'true';
  await assert.rejects(apply(makeSnapshot({ checkedAt: now + 1 })), /Invalid shared stock generation/);
  for (const stockGeneration of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(apply(makeSnapshot({ checkedAt: now + 1, stockGeneration })), /Invalid shared stock generation/);
  await apply(makeSnapshot({ checkedAt: now + 1, stockGeneration: 3 }));
  assert.equal((await cursor()).stockGeneration, 3);
  await assert.rejects(apply(makeSnapshot({ checkedAt: now + 2, stockGeneration: 2 })), /Stale shared stock generation/);
  await assert.rejects(apply(makeSnapshot({ checkedAt: now + 2, stockGeneration: 3, units: [] })), /Conflicting shared stock generation/);
  await apply(makeSnapshot({ checkedAt: now + 2, stockGeneration: 3 }));
  await apply(makeSnapshot({ checkedAt: now + 3, stockGeneration: 4 }));
  assert.equal((await cursor()).stockGeneration, 4);
  console.log('PASS experimental stock generation import: off path, required/invalid, rollback, conflict, replay and advance (synthetic database).');
})().catch(error => { console.error(error); process.exitCode = 1; });

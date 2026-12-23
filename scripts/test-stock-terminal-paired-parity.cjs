const assert = require('node:assert/strict');
const { load, db, put, putFreshSharedStock, setMock } = require('./lib/rentalTestHarness.cjs');
let mirrorRows;
setMock('./pairedStockProjection', {
  boundPairedClaim: async (_ctx, bookingId) => bookingId === 'paired' ? { projection: {}, claim: {} } : null,
  pairedResidualForUnit: (_projection, _claim, _masterId, rows) => { mirrorRows = rows; return null; },
});
const { assertPhysicalRentalInventory } = load('convex/lib/rentalInventory.ts');
const { RESERVATION_SCAN_LIMIT, boundedReservationRows, boundedAllReservationRows } = load('convex/lib/boundedReservationRead.ts');
const { reservationNeedsInspection } = load('convex/availability.ts');
const start = Date.UTC(2031, 0, 2), day = 86400000, ctx = { db };
putFreshSharedStock();
const unit = put('inventory_units', { name:'Paired fixture', active:true, quantityOwned:1, rmv2ItemId:'master-camera' });
const demand = { inventoryUnitId:unit._id, start, end:start, pickupTime:'10:00', returnTime:'18:00', qty:1 };
const mirror = (status, qty=1) => put('reservations', {
  inventoryUnitId:unit._id, source:'hygglo', status, qty,
  start:start-day*10, end:start-day*9, externalRef:'shared:master-camera:old',
});

(async () => {
  const mixedUnit = put('inventory_units', { name:'Mixed states', active:true, quantityOwned:1 });
  for (const status of ['confirmed','active','hold']) put('reservations', {
    inventoryUnitId:mixedUnit._id, source:'hygglo', status, qty:1, start:start-day*10, end:start-day*9,
  });
  const exactBudget = { remaining:3 };
  assert.equal((await boundedReservationRows(ctx,mixedUnit._id,exactBudget)).length,3,'the exact budget covers all three occupied statuses');
  assert.equal(exactBudget.remaining,0);
  const shortBudget = { remaining:2 };
  await assert.rejects(() => boundedReservationRows(ctx,mixedUnit._id,shortBudget), /safe read budget/,
    'the shared limit covers all status-index streams, not each one independently');

  for (const status of ['confirmed','active','hold']) {
    put('reservations', { inventoryUnitId:mixedUnit._id, source:'hygglo', status, qty:1, start:start+day, end:start-day });
    put('reservations', { inventoryUnitId:mixedUnit._id, source:'hygglo', status, qty:0, start:start-day*10, end:start-day*9 });
  }
  // The actual Convex schema rejects unknown/missing statuses. These synthetic
  // legacy cases document parity with the previous inspection predicate.
  for (const status of ['unknown', undefined, 'returned', 'cancelled']) put('reservations', {
    inventoryUnitId:mixedUnit._id, source:'hygglo', status, qty:0, start:start+day, end:start-day,
  });
  const inspect = row => reservationNeedsInspection(row,start-day*2,start+day*2);
  const baseline = (await boundedAllReservationRows(ctx,mixedUnit._id,{remaining:100})).filter(inspect).map(row=>row._id).sort();
  const indexed = (await boundedReservationRows(ctx,mixedUnit._id,{remaining:100})).filter(inspect).map(row=>row._id).sort();
  assert.deepEqual(indexed,baseline,'status indexing preserves the former inspection result for malformed active, terminal, and unknown statuses');
  assert.equal(indexed.length,6,'malformed dates or quantities in all three occupied statuses remain visible for review');

  const cancelled = mirror('cancelled', 0);
  const returned = mirror('returned', 0);
  // Reusing a cache must not allow the earlier active-only result to stand in
  // for the complete mirror used by a later paired-stock integrity check.
  const cache = { records:new Map(), reservations:new Map() };
  await assertPhysicalRentalInventory(ctx, [demand], undefined, cache);
  await assertPhysicalRentalInventory(ctx, [demand], 'paired', cache);
  assert.deepEqual(mirrorRows.map(row=>row._id).sort(), [cancelled._id,returned._id].sort(),
    'paired mirror integrity sees terminal rows even after an active-only cache read');

  for (let i=0; i<RESERVATION_SCAN_LIMIT; i++) mirror(i%2?'returned':'cancelled', 0);
  mirrorRows = undefined;
  await assert.rejects(() => assertPhysicalRentalInventory(ctx, [demand], 'paired'), /safe read budget/,
    'paired mirror check fails closed if its complete history cannot be read');
  assert.equal(mirrorRows, undefined, 'a partial mirror never reaches residual calculation');
  console.log('PASS paired stock retains terminal mirror anomalies and fails closed on incomplete history.');
})().catch(error=>{ console.error(error); process.exitCode=1; });

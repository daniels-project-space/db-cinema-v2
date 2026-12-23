const assert = require('node:assert/strict');
const { load, db, put, tables, putFreshSharedStock } = require('./lib/rentalTestHarness.cjs');
const availability = load('convex/availability.ts');
const { assertPhysicalRentalInventory } = load('convex/lib/rentalInventory.ts');
const { RESERVATION_SCAN_LIMIT } = load('convex/lib/boundedReservationRead.ts');
const day = 86400000, start = Date.UTC(2031, 0, 2), ctx = { db };
putFreshSharedStock();
const unit = put('inventory_units', { name: 'History fixture', active: true, quantityOwned: 1 });
const listing = put('listings', { title: 'History fixture', active: true, components: [{ inventoryUnitId: unit._id, qty: 1 }], unavailableDates: [] });
const line = { listingId: listing._id, start, end: start, pickupTime: '10:00', returnTime: '18:00', qty: 1 };
const add = (overrides = {}) => put('reservations', { inventoryUnitId: unit._id, source: 'hygglo', status: 'confirmed', qty: 1, start: start - 60 * day, end: start - 59 * day, ...overrides });
const warnings = [], originalWarn = console.warn;
console.warn = (...args) => warnings.push(args);

(async () => {
  const terminalUnit = put('inventory_units', { name: 'Terminal history fixture', active: true, quantityOwned: 1 });
  const terminalListing = put('listings', { title: 'Terminal history fixture', active: true, components: [{ inventoryUnitId: terminalUnit._id, qty: 1 }], unavailableDates: [] });
  const terminalLine = { ...line, listingId: terminalListing._id };
  for (let i = 0; i < RESERVATION_SCAN_LIMIT + 10; i++) put('reservations', {
    inventoryUnitId: terminalUnit._id, source: 'hygglo', status: i % 2 ? 'returned' : 'cancelled',
    // Terminal rows are ignored even if their historical dates or quantities are malformed.
    start: start + day, end: start - day, qty: 0,
  });
  let terminalResult = await availability.forCartLines.handler(ctx, { items: [terminalLine] });
  assert.equal(terminalResult.lines[0].ok, true, 'more than 4,000 malformed terminal rows do not consume the active reservation budget');
  await assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: terminalUnit._id, ...terminalLine }]);
  const malformedActive = put('reservations', { inventoryUnitId: terminalUnit._id, source:'hygglo', status:'active', start:start + day, end:start - day, qty:0 });
  terminalResult = await availability.forCartLines.handler(ctx, { items: [terminalLine] });
  assert.equal(terminalResult.lines[0].ok, null, 'a malformed active row still makes availability uncertain');
  await assert.rejects(() => assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: terminalUnit._id, ...terminalLine }]));
  await db.delete(malformedActive._id);
  for (let i = 0; i < 1100; i++) add();
  let result = await availability.forCartLines.handler(ctx, { items: [line] });
  assert.equal(result.lines[0].ok, true, 'more than 1,000 old non-overlapping reservations must not mark the item unavailable');
  let calendar = await availability.forCalendar.handler(ctx, { listingId: listing._id, monthStart: Date.UTC(2031, 0, 1), items: [] });
  assert.equal(calendar['2031-01-02'].ok, true, 'calendar also ignores old reservations after a complete streamed scan');
  let next = await availability.nextAvailableForCart.handler(ctx, { items: [line], lineIndices: [0] });
  assert.equal(next[0].currentlyAvailable, true, 'next-availability keeps a fully inspected future date');
  await assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: unit._id, ...line }]);

  const collision = add({ start, end: start, status: 'active' });
  result = await availability.forCartLines.handler(ctx, { items: [line] });
  assert.equal(result.lines[0].ok, false, 'a real overlapping active reservation blocks stock');
  await assert.rejects(() => assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: unit._id, ...line }]), /already reserved/);
  await db.delete(collision._id);

  const relevant = [];
  for (let i = 0; i < 1001; i++) relevant.push(add({ start, end: start, status: 'confirmed' }));
  result = await availability.forCartLines.handler(ctx, { items: [line] });
  assert.equal(result.lines[0].ok, null, 'more than 1,000 relevant records must not produce an availability claim');
  assert.equal(result.lines[0].stockStatus, 'refresh_required');
  next = await availability.nextAvailableForCart.handler(ctx, { items: [line], lineIndices: [0] });
  assert.equal(next[0].stockStatus, 'refresh_required', 'next-availability does not guess after excessive relevant records');
  await assert.rejects(() => assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: unit._id, ...line }]), /safe read budget/);
  for (const row of relevant) await db.delete(row._id);

  const existing = tables.get('reservations').filter(row => row.inventoryUnitId === unit._id).length;
  for (let i = existing; i <= RESERVATION_SCAN_LIMIT; i++) add();
  add({ start, end: start, status: 'active' });
  result = await availability.forCartLines.handler(ctx, { items: [line] });
  assert.equal(result.lines[0].ok, null, 'a collision after the read limit cannot be mistaken for free stock');
  assert.equal(result.lines[0].stockStatus, 'refresh_required');
  const listingResult = await availability.listingAvailability(ctx, line);
  assert.equal(listingResult.stockStatus, 'refresh_required', 'listing availability reports an incomplete scan');
  const slots = await availability.forTimeSlots.handler(ctx, { ...line, items: [] });
  assert.equal(slots.stockStatus, 'refresh_required', 'time choices do not use partial allocation history');
  const checkoutSlots = await availability.forCheckoutTimeSlots.handler(ctx, { items: [line] });
  assert.equal(checkoutSlots.stockStatus, 'refresh_required', 'checkout time choices do not use partial allocation history');
  calendar = await availability.forCalendar.handler(ctx, { listingId: listing._id, monthStart: Date.UTC(2031, 0, 1), items: [] });
  assert.equal(calendar['2031-01-02'].stockStatus, 'refresh_required');
  next = await availability.nextAvailableForCart.handler(ctx, { items: [line], lineIndices: [0] });
  assert.equal(next[0].stockStatus, 'refresh_required', 'next-availability also fails closed on a truncated stream');
  await assert.rejects(() => assertPhysicalRentalInventory(ctx, [{ inventoryUnitId: unit._id, ...line }]), /safe read budget/);
  assert(warnings.some(([event, detail]) => event === 'stock_reservation_scan_limit' && detail.scope === 'history' && detail.inventoryUnitId === unit._id));
  assert(warnings.some(([event, detail]) => event === 'stock_reservation_scan_limit' && detail.scope === 'window' && detail.inventoryUnitId === unit._id));
  assert(warnings.every(([, detail]) => Object.keys(detail).sort().join(',') === 'inventoryUnitId,limit,scope'), 'operational warnings exclude renter and booking data');
  console.warn = originalWarn;
  console.log('PASS bounded reservation streaming: historical rows, real conflicts, relevant overflow and incomplete scans.');
})().catch(error => { console.warn = originalWarn; console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');

setMock('./lib/shared_stock_sync', {
  hasFreshSharedStock: async () => true,
  readSharedStockState: async () => null,
});

const recommendations = load('convex/liveRecommendations.ts');
const availability = load('convex/availability.ts');
const catalog = load('convex/catalog.ts');
const { calculateRentalPrice } = load('convex/lib/rentalPrice.ts');
const { CHECKOUT_ACCESSORY_OFFER } = load('shared/checkoutAccessoryOffer.ts');
const { checkoutAccessoryLineAllocation } = load('shared/checkoutAccessoryAllocation.ts');

const cameraUnit = put('inventory_units', { name: 'Camera', active: true, quantityOwned: 1 });
const accessoryUnit = put('inventory_units', { name: 'Accessory', active: true, quantityOwned: 3 });
const listing = (title, itemType, daily, components) => put('listings', {
  active: true, title, itemType, category: 'Equipment', pricing: { daily }, depositAmount: 0,
  components, stockMappingStatus: 'complete', inventoryFacts: { owned: true, reviewRequired: false },
  sourceImages: ['https://images.example.test/item.jpg'],
});
const completeKit = listing('Sony FX3 complete camera kit', 'camera-body', 200, [
  { inventoryUnitId: cameraUnit._id, qty: 1 }, { inventoryUnitId: accessoryUnit._id, qty: 2 },
]);
const partialKit = listing('Sony FX3 camera body', 'camera-body', 200, [
  { inventoryUnitId: cameraUnit._id, qty: 1 }, { inventoryUnitId: accessoryUnit._id, qty: 1 },
]);
const accessory = listing('Sony FX3 camera accessory', 'accessory', 40, [
  { inventoryUnitId: accessoryUnit._id, qty: 2 },
]);
const first = Date.UTC(2030, 0, 1);
const later = Date.UTC(2030, 0, 3);
const line = (listingId, date) => ({ listingId, start: date, end: date, pickupTime: '09:00', returnTime: '18:00', qty: 1 });
const base = [line(completeKit._id, first), line(partialKit._id, later)];
const ctx = { db, scheduler: { runAfter: async () => {} } };
ctx.runQuery = async (reference, args) => {
  if (reference === 'catalog.repriceLines') return catalog.repriceLines.handler(ctx, args);
  if (reference === 'catalog.compatibilityKits') return catalog.compatibilityKits.handler(ctx, args);
  if (reference === 'availability.forCart') return availability.forCart.handler(ctx, args);
  if (reference === 'accounts._byEmail' || reference === 'accounts._byToken') return null;
  if (reference === 'promo.validate') return { valid: true, discount: 20, code: 'PROMO' };
  if (reference === 'bookings.availableCheckoutCredit') return 0;
  throw Error(`Unexpected query ${reference}`);
};

(async () => {
  const result = await recommendations.checkoutAccessoryOffers.handler(ctx, { items: base });
  const offer = result.offers.find(item => item.listingId === accessory._id);
  assert.ok(offer, 'An earlier included accessory must not suppress a different hire period');
  assert.equal(offer.start, '2030-01-03');
  const offeredLine = { ...line(accessory._id, later), offerType: CHECKOUT_ACCESSORY_OFFER };
  const cart = [...base, offeredLine];
  const stock = await availability.forCart.handler(ctx, { items: cart });
  assert.ok(Object.values(stock).every(item => item.ok), 'The complete basket must fit real component capacity');
  const price = await calculateRentalPrice(ctx, {
    items: cart.map(item => ({ ...item, title: 'Client input', total: 0, deposit: 0 })),
    customer: { email: 'renter@example.invalid' }, fulfilment: 'pickup', promoCode: 'PROMO',
  });
  assert.equal(price.items[2].total, offer.total, 'Discovery and authoritative pricing must agree');
  const allocations = checkoutAccessoryLineAllocation(price.items.map(item => item.total), [2], [], price.totalReduction, 0, 0);
  assert.equal(allocations[2].discount, 0, 'Promo and membership discounts must not stack on the accessory');

  const reservation = put('reservations', { inventoryUnitId: accessoryUnit._id, status: 'confirmed', start: later, end: later, qty: 1 });
  const unavailable = await recommendations.checkoutAccessoryOffers.handler(ctx, { items: base });
  assert.ok(!unavailable.offers.some(item => item.listingId === accessory._id), 'An overlapping real reservation consumes the shared physical pool');
  const unavailableStock = await availability.forCart.handler(ctx, { items: cart });
  assert.equal(unavailableStock[accessory._id].ok, false, 'Checkout rejects the same overlapping shortage');
  await assert.rejects(calculateRentalPrice(ctx, {
    items: cart.map(item => ({ ...item, title: 'Client input', total: 0, deposit: 0 })),
    customer: { email: 'renter@example.invalid' }, fulfilment: 'pickup', promoCode: 'PROMO',
  }), /accessory offer is no longer available/, 'Authoritative checkout rejects an offer when stock changes');
  await db.patch(reservation._id, { start: later + 2 * 86400000, end: later + 2 * 86400000 });
  const recovered = await recommendations.checkoutAccessoryOffers.handler(ctx, { items: base });
  assert.ok(recovered.offers.some(item => item.listingId === accessory._id), 'A non-overlapping reservation does not suppress the offer');
  console.log('PASS accessory offers use real shared-stock and checkout pricing handlers across separate periods, overlapping reservations and discount allocation.');
})().catch(error => { console.error(error); process.exitCode = 1; });

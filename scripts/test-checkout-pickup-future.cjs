const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const { assertNewRentalPickups } = harness.load('shared/newRentalDates.ts');
const { checkoutQuoteError } = harness.load('shared/checkoutQuoteError.ts');
const checkout = harness.load('convex/checkout.ts');
const bookings = harness.load('convex/bookings.ts');

(async () => {
  const realNow = Date.now;
  try {
    Date.now = () => Date.UTC(2030, 6, 1, 9);
    const today = Date.UTC(2030, 6, 1), tomorrow = Date.UTC(2030, 6, 2), yesterday = Date.UTC(2030, 5, 30);
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: today }]));
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: today, pickupTime: '11:00' }]));
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: tomorrow, pickupTime: '09:00' }]));
    for (const line of [{ start: yesterday }, { start: today, pickupTime: '09:00' }, { start: today, pickupTime: '10:00' }])
      assert.throws(() => assertNewRentalPickups([line]), /pickup time has passed/i);
    const noSideEffects = { runQuery: async (ref) => { if (ref === 'settings.get') return { rentalCheckoutEnabled: true }; throw Error('Unexpected query'); }, db: { query: () => { throw Error('Unexpected write or query'); } } };
    const line = { listingId: 'fixture', title: 'Camera', qty: 1, start: today, end: today, pickupTime: '09:00', returnTime: '18:00', total: 100, deposit: 0 };
    await assert.rejects(checkout.priceQuote.handler(noSideEffects, { items: [line], customerEmail: 'renter@example.invalid', fulfilment: 'pickup' }), /pickup time has passed/i);
    await assert.rejects(checkout.priceQuote.handler(noSideEffects, { items: [line], customerEmail: 'renter@example.invalid', fulfilment: 'pickup' }), error => {
      assert.equal(error.data.code, 'PICKUP_TIME_PASSED');
      assert.equal(checkoutQuoteError(error, 'Could not calculate this rental total.'), 'The pickup time has passed. Choose a future date or time.');
      return true;
    });
    assert.equal(checkoutQuoteError(new Error('Other failure'), 'Fallback'), 'Other failure');
    await assert.rejects(checkout.priceQuote.handler(noSideEffects, { items: [{ ...line, pickupTime: undefined }], pickupTime: '09:00', customerEmail: 'renter@example.invalid', fulfilment: 'pickup' }), /pickup time has passed/i);
    await assert.rejects(bookings.createPending.handler(noSideEffects, { phone: '+447700900123', lineItems: [line] }), /pickup time has passed/i);
    await assert.rejects(bookings.createPending.handler(noSideEffects, { phone: '+447700900123', lineItems: [{ ...line, pickupTime: undefined }], pickupTime: '09:00' }), /pickup time has passed/i);
    await assert.rejects(checkout.priceQuote.handler(noSideEffects, { items: [{ ...line, pickupTime: undefined }], customerEmail: 'renter@example.invalid', fulfilment: 'pickup' }), /Unexpected query/, 'Today without times remains previewable');
    console.log('PASS checkout pickup: future date/time boundaries, London local time, global-time fallback and date-only preview across quote and pending booking.');
  } finally { Date.now = realNow; }
})().catch(error => { console.error(error); process.exitCode = 1; });

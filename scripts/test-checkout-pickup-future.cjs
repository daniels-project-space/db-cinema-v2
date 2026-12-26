const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const { assertNewRentalPickups } = harness.load('shared/newRentalDates.ts');
const { checkoutQuoteError } = harness.load('shared/checkoutQuoteError.ts');
const { londonRentalInstant } = harness.load('shared/rentalWindow.ts');
harness.setMock('../shared/rentalAgreementRelease', { RENTAL_DRAFT_RELEASE_READY: true });
harness.setMock('./lib/rentalSwapAuthority', { checkoutStockAuthorityAvailable: () => true });
harness.setMock('./lib/diditCapacity', { assertDiditCheckoutCapacity: async () => {} });
const checkout = harness.load('convex/checkout.ts');
const bookings = harness.load('convex/bookings.ts');
const availability = harness.load('convex/availability.ts');
const { agreementsForSecurityPolicy } = harness.load('src/lib/legal.ts');
const { currentRentalSecurityPolicy } = harness.load('shared/rentalSecurity.ts');

(async () => {
  const realNow = Date.now;
  try {
    let now = Date.UTC(2030, 6, 1, 9);
    Date.now = () => now;
    const today = Date.UTC(2030, 6, 1), tomorrow = Date.UTC(2030, 6, 2), yesterday = Date.UTC(2030, 5, 30);
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: today }]));
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: today, pickupTime: '11:00' }]));
    assert.doesNotThrow(() => assertNewRentalPickups([{ start: tomorrow, pickupTime: '09:00' }]));
    for (const line of [{ start: yesterday }, { start: today, pickupTime: '09:00' }, { start: today, pickupTime: '10:00' }])
      assert.throws(() => assertNewRentalPickups([line]), /pickup time has passed/i);
    const noSideEffects = { runQuery: async (ref) => { if (ref === 'settings.get') return { rentalCheckoutEnabled: true }; throw Error('Unexpected query'); }, db: { query: () => { throw Error('Unexpected write or query'); } } };
    const line = { listingId: 'fixture', title: 'Camera', qty: 1, start: today, end: today, pickupTime: '09:00', returnTime: '18:00', total: 100, deposit: 0 };
    const invalidSameDayLine = { ...line, start: tomorrow, end: tomorrow, pickupTime: '11:00', returnTime: '10:00' };
    const noCheckoutWork = { runQuery: async () => { throw Error('Unexpected checkout query'); }, runAction: async () => { throw Error('Unexpected checkout action'); } };
    await assert.rejects(checkout.priceQuote.handler(noCheckoutWork, { items: [invalidSameDayLine], customerEmail: 'renter@example.invalid', fulfilment: 'pickup' }), /return time must be later than collection time/i, 'quote rejects a same-day return before reaching checkout settings or pricing');
    const checkoutFixtureEnv = {
      RENTAL_CHECKOUT_ENABLED: 'true', DIDIT_API_KEY: 'fixture', DIDIT_WORKFLOW_ID: 'fixture',
      DIDIT_WEBHOOK_SECRET: 'fixture', DIDIT_APPLICATION_ID: 'fixture', DIDIT_ENVIRONMENT: 'sandbox',
      STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'fixture',
      STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: 'pmc_fixture', INVOICE_SECRET: 'fixture',
      APP_URL: 'https://fixture.invalid', BUSINESS_LEGAL_NAME: 'Fixture supplier', BUSINESS_INVOICE_ADDRESS: 'Fixture address',
      RESEND_API_KEY: 'fixture', RESEND_FROM: 'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS: "gaffer@example.invalid",
      PRIVATE_VERIFICATION_EMAIL_ENABLED: 'false',
    };
    const envKeys = [...Object.keys(checkoutFixtureEnv), 'GUEST_BASKET_CHECKOUT_ENABLED'];
    const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
    Object.assign(process.env, checkoutFixtureEnv);
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    try {
      const readRefs = [];
      const checkoutReadContext = { ...noCheckoutWork, runQuery: async ref => {
        readRefs.push(ref);
        if (ref === 'gmailConnection.canSendTransactional') return false;
        if (ref === 'settings.get') return { acceptingOrders: true };
        if (ref === 'bookings.checkoutAttempt') return null;
        throw Error('Unexpected checkout query');
      } };
      const quoteCustomer = { email: 'renter@example.invalid', name: 'Checkout Renter', phone: '+447700900123', billingAddress: '123 Fixture Street, London SW1A 1AA', billingPostcode: 'SW1A 1AA' };
      const agreement = { name: quoteCustomer.name, requestId: 'checkout-time-fixture-001', securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: agreementsForSecurityPolicy(currentRentalSecurityPolicy(process.env)) };
      const paymentInput = { items: [invalidSameDayLine], customer: quoteCustomer, fulfilment: 'pickup', pickupTime: '11:00', returnTime: '10:00', agreement };
      await assert.rejects(checkout.start.handler(checkoutReadContext, paymentInput), error => error.data?.code === 'RENTAL_TIME_ORDER_INVALID', 'a new checkout rejects invalid time order after checking for an existing payment and before stock or Stripe');
      assert.deepEqual(readRefs, ['settings.get', 'bookings.checkoutAttempt']);
      const validSameDayLine = { ...invalidSameDayLine, pickupTime: '10:00', returnTime: '18:00' };
      const newPayment = { ...paymentInput, items: [validSameDayLine], pickupTime: '10:00', returnTime: '18:00' };
      for (const invalidPayment of [
        { ...newPayment, pickupTime: '07:00' },
        { ...newPayment, items: [{ ...validSameDayLine, returnTime: '23:00' }] },
      ]) {
        readRefs.length = 0;
        await assert.rejects(checkout.start.handler(checkoutReadContext, invalidPayment), error =>
          error.data?.code === 'RENTAL_TIME_OUTSIDE_HOURS' && /09:00–22:00/.test(error.data.message),
        'a new payment rejects the same off-hours clocks as pricing');
        assert.deepEqual(readRefs, ['settings.get', 'bookings.checkoutAttempt']);
      }
    } finally {
      for (const key of envKeys) {
        if (previousEnv[key] === undefined) delete process.env[key];
        else process.env[key] = previousEnv[key];
      }
    }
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

    const unit = harness.put('inventory_units', { name: 'Checkout camera', quantityOwned: 2, active: true });
    const listing = harness.put('listings', { title: 'Checkout camera', active: true, components: [{ inventoryUnitId: unit._id, qty: 1 }] });
    const synced = harness.put('rmv2_sync_state', { key: 'shared-stock-v1', status: 'ok', lastSyncedAt: now });
    const advanceClock = (updatedNow) => {
      now = updatedNow;
      synced.lastSyncedAt = now;
      synced.cursor = JSON.stringify({ version: 2, turnaroundBufferMinutes: 60, checkedAt: now });
    };
    advanceClock(now);
    const slotCtx = { db: harness.db };
    const currentMonth = new Date(today);
    const monthStart = Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth());
    const todayLabel = currentMonth.toISOString().slice(0, 10);
    const calendar = async () => (await availability.forCalendar.handler(slotCtx, {
      listingId: listing._id,
      monthStart,
      items: [],
    }))[todayLabel];
    const currentCalendarDay = await calendar();
    assert(!currentCalendarDay.pickupSlots.includes('10:00'), 'A stock calendar must omit pickup slots at or before the current London time');
    assert(currentCalendarDay.pickupSlots.includes('11:00'), 'The stock calendar keeps future slots available today');
    const initialClock = now;
    advanceClock(londonRentalInstant(today, '21:00'));
    assert.equal((await calendar()).ok, false, 'A same-day rental is unavailable when no future pickup and return pair remains');
    const preciseCursor = synced.cursor;
    synced.cursor = undefined;
    assert.equal((await calendar()).ok, false, 'Date-only stock must not reopen an elapsed pickup window');
    synced.cursor = preciseCursor;
    advanceClock(initialClock);
    const demand = (start, end = start) => ({ listingId: listing._id, start, end, qty: 1 });
    const recovery = async (item) => (await availability.nextAvailableForCart.handler(slotCtx, {
      items: [item], lineIndices: [0],
    }))[0];
    const elapsedPickup = await recovery({ ...demand(today), pickupTime: '10:00', returnTime: '18:00' });
    assert.equal(elapsedPickup.currentlyAvailable, false, 'A saved pickup that has just elapsed cannot suppress next-time recovery');
    assert.equal(elapsedPickup.suggestion?.start, today, 'Recovery can keep the same date when later slots are available');
    assert.equal(elapsedPickup.suggestion?.pickupTime, '11:00');
    assert.equal(elapsedPickup.suggestion?.returnTime, '18:00', 'Recovery keeps a viable return time');
    assert.equal((await recovery({ ...demand(today), pickupTime: '11:00', returnTime: '18:00' })).currentlyAvailable, true);
    const single = (item, args = {}) => availability.forTimeSlots.handler(slotCtx, { ...item, items: [], ...args });
    const shared = (items, args = {}) => availability.forCheckoutTimeSlots.handler(slotCtx, { items, ...args });
    for (const fetchSlots of [(item, args) => single(item, args), (item, args) => shared([item], args)]) {
      const currentDay = await fetchSlots(demand(today), { pickupClockHour: 0 });
      assert(!currentDay.pickupBoundarySlots.includes('09:00'), 'A past London pickup cannot be selected');
      assert(!currentDay.pickupBoundarySlots.includes('10:00'), 'Pickup at the exact current London minute is elapsed');
      assert(currentDay.pickupBoundarySlots.includes('11:00'));
      assert(currentDay.validPairs.every(pair => pair.pickupTime > '10:00'));
      assert(!currentDay.returnBoundarySlots.includes('10:00'), 'Same-day return requires a future pickup first');
      const stale = await fetchSlots(demand(today), { pickupTime: '10:00' });
      assert.deepEqual(stale.returnBoundarySlots, [], 'A saved elapsed pickup cannot be used to change the return');
      assert(stale.pickupBoundarySlots.includes('11:00'), 'An elapsed selection can still be corrected to a future pickup');
      const overnight = await fetchSlots(demand(today, tomorrow), { pickupTime: '21:00', returnTime: '09:00' });
      assert(overnight.validPairs.some(pair => pair.pickupTime === '21:00' && pair.returnTime === '09:00'), 'Earlier return clock the next day remains valid');
      assert((await fetchSlots(demand(tomorrow))).pickupBoundarySlots.includes('09:00'), 'Tomorrow is not filtered by today’s wall clock');
      assert.deepEqual((await fetchSlots(demand(yesterday, tomorrow))).validPairs, [], 'Unpaid rental cannot begin yesterday even if it would end tomorrow');
    }
    const mixed = await shared([demand(today), demand(tomorrow)]);
    assert(mixed.validPairs.length && mixed.validPairs.every(pair => pair.pickupTime > '10:00'), 'Shared pickup fits both today and tomorrow');
    const fixedEarly = await shared([{ ...demand(today), pickupTime: '10:00' }, demand(tomorrow)]);
    assert.deepEqual(fixedEarly.validPairs, [], 'A fixed elapsed line cannot be masked by a later shared clock');
    advanceClock(Date.UTC(2030, 6, 1, 10));
    const updated = await shared([demand(today)], { pickupClockHour: now });
    assert(!updated.pickupBoundarySlots.includes('11:00') && updated.pickupBoundarySlots.includes('12:00'), 'A new hourly subscription drops the slot that just elapsed');
    advanceClock(Date.UTC(2030, 6, 1, 21));
    assert.deepEqual((await single(demand(today))).pickupBoundarySlots, [], 'No London pickups remain at closing time');
    console.log('PASS checkout pickup: future date/time boundaries, London local time, global-time fallback and date-only preview across quote and pending booking.');
    console.log('PASS elapsed pickup menus: single and shared London schedules, exact cutoff, mixed dates, overnight returns and hour rollover.');
  } finally { Date.now = realNow; }
})().catch(error => { console.error(error); process.exitCode = 1; });

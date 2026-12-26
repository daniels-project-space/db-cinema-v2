/** Exercise the real replacement quote, consent, repricing and delivery handlers locally. */
const assert = require('node:assert/strict');
const { db, load, put } = require('./lib/rentalTestHarness.cjs');
const preview = load('convex/componentReplacementPreview.ts');
const quotes = load('convex/componentReplacementQuote.ts');
const quoteState = load('convex/componentReplacementQuoteState.ts');
const catalog = load('convex/catalog.ts');
const delivery = load('convex/delivery.ts');
const bookings = load('convex/bookings.ts');
const { stagePhoto } = require('./lib/checkoutPhotoFixture.cjs');
const unit = (id, cost) => put('inventory_units', { rmv2ItemId: id, name: id, active: true, quantityOwned: 2, replacementCost: cost });
const body = unit('body', 3000), original = unit('old', 1000), replacement = unit('new', 6000);
const rule = { originalMasterItemId: 'old', replacementMasterItemId: 'new', quantityPerKit: 1,
  priceAdjustmentPence: 500, replacementSizeScore: 4, reviewedAt: 1,
  weights: [{ masterItemId: 'body', weightGrams: 1000 }, { masterItemId: 'old', weightGrams: 600 }, { masterItemId: 'new', weightGrams: 14000 }],
  replacementInventory: { masterItemId: 'new', active: true, quantityOwned: 2, replacementCost: 6000 } };
const listing = put('listings', { title: 'Camera kit', active: true, stockMappingStatus: 'complete',
  components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: original._id, qty: 1 }],
  pricing: { daily: 100 }, sizeScore: 2, weightKg: 1.6, itemType: 'camera-body',
  componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [rule] } });
const now = Date.now();
put('rmv2_sync_state', { key: 'shared-stock-v1', status: 'ok', lastSyncedAt: now, cursor: JSON.stringify({ checkedAt: now }) });
put('reservations', { inventoryUnitId: original._id, start: Math.floor(now / 86400000) * 86400000 + 30 * 86400000,
  end: Math.floor(now / 86400000) * 86400000 + 30 * 86400000, qty: 2, status: 'confirmed' });
const settings = put('settings', { deliveryMarginPct: 10, deliveryMaxKm: 30 });
const input = { items: [{ listingId: listing._id, title: 'Camera kit', start: Math.floor(now / 86400000) * 86400000 + 30 * 86400000,
  end: Math.floor(now / 86400000) * 86400000 + 30 * 86400000, qty: 1, total: 0, deposit: 0 }],
  customer: { email: 'renter@example.invalid', name: 'Example Renter', phone: '+44 7700 900123', billingAddress: '1 Test Street, London SW1A 1AA', billingPostcode: 'SW1A 1AA' },
  fulfilment: 'delivery', deliveryLegs: 'round_trip', address: '1 Test Street, London SW1A 1AA', deliveryPostcode: 'SW1A 1AA', pickupTime: '10:00', returnTime: '17:00' };
const originalFetch = global.fetch;
const savedEnv = Object.fromEntries(['SETUP_INTENT_SECURITY_POLICY_ENABLED','CARD_HOLD_SECURITY_POLICY_ENABLED','ASSESSMENT_SECURITY_POLICY_ENABLED','REFUNDABLE_DEPOSIT_POLICY_ENABLED'].map(k => [k,process.env[k]]));
for (const k of Object.keys(savedEnv)) delete process.env[k];
let deliveryArgs;
const ctx = { db,
  runQuery: async (ref, args) => {
    switch (ref) {
      case 'accounts._byEmail': return null;
      case 'componentReplacementPreview.resolveOption': return preview.resolveOption.handler(ctx, args);
      case 'componentReplacementPreview.resolveForPricing': return preview.resolveForPricing.handler(ctx, args);
      case 'catalog.repriceLines': return catalog.repriceLines.handler(ctx, args);
      case 'settings.get': return db.query('settings').first();
      case 'delivery.specsFor': return delivery.specsFor.handler(ctx, args);
      case 'componentReplacementQuoteState.checkoutPricingContext': return quoteState.checkoutPricingContext.handler(ctx, args);
      default: throw Error(`Unexpected query ${ref}`);
    }
  },
  runAction: async (ref, args) => {
    if (ref === 'delivery.quoteResolved') { deliveryArgs = structuredClone(args); return delivery.quoteResolved.handler(ctx, args); }
    throw Error(`Unexpected action ${ref}`);
  },
  runMutation: async (ref, args) => {
    if (ref === 'componentReplacementQuoteState.issue') return quoteState.issue.handler(ctx, args);
    if (ref === 'componentReplacementQuoteState.acceptOffer') return quoteState.acceptOffer.handler(ctx, args);
    throw Error(`Unexpected mutation ${ref}`);
  },
};
(async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281 } }) });
  const optionId = await preview.replacementOptionId(String(listing._id), 'old', 'new');
  const selected = structuredClone(input); selected.items[0].componentReplacementOptionId = optionId;
  const capability = 'ab'.repeat(32), requestId = 'integration-quote-0001';
  const issued = await quotes.issue.handler(ctx, { input: selected, requestId, guestCapability: capability });
  assert.deepEqual(deliveryArgs.overrides, [{ groupIndex: 0, itemIndex: 0, sizeScore: 4, weightKg: 15, itemType: 'camera-body' }], 'the actual substituted physical weight and size reach delivery pricing');
  const tariff = delivery.priceDeliveryLoad([{ sizeScore: 4, weightKg: 15, itemType: 'camera-body' }], 0, 10);
  assert.equal(issued.offer.deliveryPence, tariff.roundTripFee * 100);
  assert.equal(issued.offer.subtotalPence, 10500);
  assert.equal(issued.offer.replacementValuePence, 900000, 'physical value includes the replacement, not the original');
  assert.equal(issued.offer.totalDuePence, 10500 + tariff.roundTripFee * 100);
  assert.equal(issued.offer.priceAdjustmentPence, 500);
  await assert.rejects(quotes.acceptOffer.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability,
    presentedOffer: { ...issued.offer, deliveryPence: 0 }, accepted: true }), /offer changed/i,
    'a changed delivery price cannot be accepted as the presented offer');
  await assert.rejects(quotes.checkoutPricing.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability, requestId, input }), /accept the replacement offer/i);
  await quotes.acceptOffer.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability, presentedOffer: issued.offer, accepted: true });
  const checked = await quotes.checkoutPricing.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability, requestId, input });
  assert.equal(Math.round(checked.price.combinedTotalDue * 100), issued.offer.totalDuePence);
  assert.equal(checked.price.items[0].resolvedComponentAllocation.weightGrams, 15000);
  assert.deepEqual(checked.price.items[0].resolvedPhysicalDemands.map(d => d.inventoryUnitId).sort(), [body._id, replacement._id].sort());
  // Follow the same server-side projection used by checkout.start into the
  // actual booking mutation. No payment or provider request is made.
  const price = checked.price;
  const bookingArgs = {
    pricingVersion: price.pricingVersion, discountAllocationVersion: price.discountAllocationVersion,
    benefitKind: price.benefitKind, useAccountCredit: input.useAccountCredit,
    refundCreditApplied: price.refundCreditApplied, earnedCreditApplied: price.earnedCreditApplied,
    customerEmail: input.customer.email, customerName: input.customer.name, phone: input.customer.phone,
    billingAddress: input.customer.billingAddress, billingPostcode: input.customer.billingPostcode, fulfilment: input.fulfilment, deliveryLegs: input.deliveryLegs,
    address: input.address, deliveryFee: price.deliveryFee, sameDayFee: price.sameDayFee,
    lineItems: price.items.map(item => ({ listingId: item.listingId, title: item.title, start: item.start, end: item.end,
      qty: item.qty, lineTotal: item.total, dailyRate: item.dailyRate, lateRateBasis: 'unit-v1', checkoutAccessoryOffer: false,
      ...(item.pickupTime ? {pickupTime:item.pickupTime} : {}), ...(item.returnTime ? {returnTime:item.returnTime} : {}) })),
    subtotal: price.subtotal, depositAmount: price.depositAmount, depositHoldAmount: price.depositHoldAmount,
    securityPolicyVersion: price.securityPolicyVersion, savedCardLimit: price.savedCardLimit, discount: price.totalReduction,
    total: price.totalDue, expectedTotalDue: price.totalDue, expectedCheckoutAmountPence: Math.round(price.combinedTotalDue * 100),
    membershipCreditApplied: price.membershipCreditApplied, membershipSignupOfferSaving: price.membershipSignupOfferSaving,
    weekendSaving: price.weekendSaving, loyaltySaving: price.loyaltySaving, quotedDeliveryFee: price.quotedDeliveryFee,
    currency: 'GBP', agreementName: input.customer.name, agreementRequestId: requestId,
    checkoutPhotoCapabilityHash: stagePhoto({put}, input.customer.email).capabilityHash,
    securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, deliveryAccepted: true,
    agreementDocs: issued.offer.documents.map(({kind,version}) => ({kind,version})), protection: price.protection,
    pickupTime: input.pickupTime, returnTime: input.returnTime, replacementQuoteProof: checked.proof,
  };
  const savedGate = process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT;
  const savedBasketGate = process.env.GUEST_BASKET_CHECKOUT_ENABLED;
  try {
    process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT = 'true';
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    const pending = await bookings.createPending.handler({...ctx, scheduler:{runAfter:async()=>{}}}, bookingArgs);
    const stored = await db.get(pending.bookingId);
    assert.equal(stored.status, 'pending_payment');
    assert.equal(stored.replacementValues[0].unitPence, 900000);
    assert.deepEqual(stored.lineItems[0].physicalAllocation.components.map(x=>x.inventoryUnitId).sort(), [body._id, replacement._id].sort());
    const signed = load('shared/rentalAgreement.ts').readAgreementSnapshot(stored.agreementSnapshot);
    assert.deepEqual(signed.replacementAcceptance.offer, issued.offer, 'the persisted agreement includes the exact accepted delivery quote');
    assert.equal(stored.deliveryFee, price.deliveryFee);
    assert.equal(stored.checkoutExpectedAmountPence, issued.offer.totalDuePence);
  } finally {
    if (savedGate === undefined) delete process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT; else process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT = savedGate;
    if (savedBasketGate === undefined) delete process.env.GUEST_BASKET_CHECKOUT_ENABLED; else process.env.GUEST_BASKET_CHECKOUT_ENABLED = savedBasketGate;
  }
  await db.patch(settings._id, { deliveryMarginPct: 20 });
  await assert.rejects(quotes.checkoutPricing.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability, requestId, input }), /delivery pricing changed/i,
    'changed delivery settings require fresh consent');
  await db.patch(settings._id, { deliveryMarginPct: 10 });
  await db.patch(replacement._id, { replacementCost: 6100 });
  await assert.rejects(quotes.checkoutPricing.handler(ctx, { quoteId: issued.quoteId, guestCapability: capability, requestId, input }), /inventory|replacement|security|changed/i, 'changed physical value cannot silently reuse the consent');
  console.log('Replacement consent, physical value, delivery weight and final price integration passed.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.fetch = originalFetch;
  for (const [k,v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

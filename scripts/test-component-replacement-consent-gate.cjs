const assert = require("node:assert/strict");
const { load, db } = require("./lib/rentalTestHarness.cjs");
const { createPending } = load("convex/bookings.ts");
const { priceQuote, start } = load("convex/checkout.ts");
const { agreementRequestFingerprint } = load("shared/rentalAgreement.ts");
const original = { listingId: "kit", title: "Camera kit", qty: 1, start: Date.UTC(2040, 0, 1), end: Date.UTC(2040, 0, 2), lineTotal: 100 };
const selection = { original: "declared:lens-f4", replacement: "gm-lens", priceAdjustmentPence: 500, consent: true };
const proposed = { lineItems: [{ ...original, componentReplacement: selection }], agreementRequestId: "acceptance-fixture-0001", fulfilment: "pickup" };
(async () => {
  for (const handler of [priceQuote, start]) {
    assert.equal(handler.args.items.element.fields.componentReplacement, undefined, "Public checkout must not accept incomplete component substitutions");
    assert.equal(handler.args.items.element.fields.componentReplacementOptionId, undefined, "Public checkout must not accept opaque replacement options until the complete flow is connected");
    assert.equal(handler.args.items.element.fields.resolvedPhysicalDemands, undefined, "Public checkout must not accept physical stock claims");
  }
  const bookingArgs = createPending.args.fields ?? createPending.args;
  assert.equal(bookingArgs.lineItems.element.fields.componentReplacement, undefined, "Booking validation must remain closed until the allocation lifecycle is complete");
  assert.equal(bookingArgs.lineItems.element.fields.componentReplacementOptionId, undefined, "An opaque client option cannot be serialized into a booking line");
  assert.equal(bookingArgs.lineItems.element.fields.physicalAllocation, undefined, "A client-supplied allocation cannot be serialized into a booking line");
  for (const changed of [
    { ...selection, replacement: "other-lens" }, { ...selection, priceAdjustmentPence: 600 }, { ...selection, consent: false },
  ]) assert.notEqual(agreementRequestFingerprint(proposed), agreementRequestFingerprint({ ...proposed, lineItems: [{ ...original, componentReplacement: changed }] }));
  assert.equal(agreementRequestFingerprint(proposed), agreementRequestFingerprint({ fulfilment: "pickup", agreementRequestId: "acceptance-fixture-0001", lineItems: [{ ...original, componentReplacement: selection }] }));
  await assert.rejects(createPending.handler({ db }, { ...proposed, phone: "+44 7700 900123" }), /substitutions are not available/i);
  const checkoutArgs={items:[{listingId:'kit',title:'Kit',qty:1,start:Date.UTC(2040,0,1),end:Date.UTC(2040,0,2),total:100,deposit:0}],customer:{email:'guest@example.invalid',phone:'+44 7700 900123',billingAddress:'London'},fulfilment:'pickup',deliveryFee:0,expectedTotalDue:100,agreement:{requestId:'guest-agreement-attempt-01'},replacementQuote:{quoteId:'quote-1',guestCapability:'ab'.repeat(32)}};
  let seen;
  await assert.rejects(start.handler({runAction:async(ref,args)=>{seen={ref,args};return {quoteId:'quote-1'};}},checkoutArgs),/substitutions are not available/i);
  assert.equal(seen.ref,'componentReplacementQuote.checkoutPricing');
  assert.deepEqual(seen.args,{quoteId:'quote-1',guestCapability:'ab'.repeat(32),requestId:'guest-agreement-attempt-01',input:checkoutArgs});
  await assert.rejects(start.handler({runAction:async()=>{throw Error('quote expired');}},checkoutArgs),/quote expired/i);
  const savedEnv = { ...process.env };
  try {
    process.env.COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT = 'true';
    process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT = 'true';
    for (const key of ['sk_live_real', 'rk_live_real', '', 'sk_test_wrong']) {
      process.env.STRIPE_SECRET_KEY = key;
      if (key === 'sk_test_wrong') delete process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT;
      await assert.rejects(start.handler({runAction:async()=>({quoteId:'quote-1'})},checkoutArgs),/substitutions are not available/i);
    }
    process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT = 'true';
    process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
    process.env.RENTAL_CHECKOUT_ENABLED = 'false';
    await assert.rejects(start.handler({runAction:async()=>({quoteId:'quote-1'})},checkoutArgs),/CHECKOUT_PAUSED|temporarily paused/i);
  } finally {
    for (const key of ['COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT','COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT','STRIPE_SECRET_KEY','RENTAL_CHECKOUT_ENABLED']) {
      if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
    }
  }
  console.log("PASS component replacement consent gate: selection affects agreement fingerprint; unsupported booking fails closed");
})().catch(error => { console.error(error); process.exitCode = 1; });

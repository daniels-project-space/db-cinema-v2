const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { issueForCustomer, acceptForCustomer } = load('convex/componentReplacementQuote.ts');

(async () => {
  const previous = process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
  const calls = [];
  const offer = { version: 1, currency: 'GBP', customerEmail: 'renter@example.invalid', customerName: 'Renter Name', customerPhone: '+447700900123', billingAddress: '1 Example Road, London', items: [{ listingId: 'kit', title: 'Camera kit', start: 100, end: 200, pickupTime: '10:00', returnTime: '11:00', quantity: 1, totalPence: 10500 }], replacementIndex: 0, originalComponentId: 'old', replacementComponentId: 'new', originalComponentName: 'Old lens', replacementComponentName: 'New lens', priceAdjustmentPence: 500, subtotalPence: 10500, discountPence: 1000, deliveryPence: 1200, sameDayFeePence: 0, membershipFeePence: 0, creditPence: 200, totalDuePence: 10500, replacementValuePence: 500000, savedCardLimitPence: 30000, securityPaymentPence: 0, securityHoldPence: 0, securityPolicyVersion: 'test', protection: 'verify', cancellationProtectionEnabled: true, fulfilment: 'delivery', deliveryLegs: 'one_way', deliveryAddress: '1 Example Road, London SW1A 1AA', deliveryPostcode: 'SW1A 1AA', pickupTime: '10:00', returnTime: '11:00', documents: [{ kind: 'terms', version: 'v1', title: 'Rental terms' }] };
  const ctx = {
    runQuery: async (_ref, args) => args.token === 'valid' ? { _id: 'account-1' } : null,
    runMutation: async (_ref, args) => { calls.push(args); return true; },
    runAction: async (ref, args) => { calls.push({ ref, args }); return ref === 'componentReplacementQuote.issue' ? { quoteId: 'quote-1', expiresAt: 1234, offer } : { ok: true }; },
  };
  const guest = 'ab'.repeat(32);
  const request = { input: { items: [] }, requestId: 'request-123456789', guestCapability: guest };
  try {
    delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
    await assert.rejects(issueForCustomer.handler(ctx, request), error => error.data?.code === "COMPONENT_QUOTE_DISABLED");
    await assert.rejects(acceptForCustomer.handler(ctx, {quoteId:"quote-1",guestCapability:guest}), error => error.data?.code === "COMPONENT_QUOTE_DISABLED");
    assert.equal(calls.length, 0);
    process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = 'true';
    await assert.rejects(issueForCustomer.handler({...ctx,runMutation:async()=>false}, request), error => error.data?.code === "COMPONENT_QUOTE_RATE_LIMITED");
    assert.equal(calls.length, 0, "A rejected quote must not reach pricing");
    await assert.rejects(issueForCustomer.handler(ctx, { ...request, input: { token: 'valid' } }), /one quote ownership/i);
    await assert.rejects(issueForCustomer.handler(ctx, { ...request, guestCapability: 'invalid' }), /secure guest/i);
    await assert.rejects(issueForCustomer.handler(ctx, { ...request, guestCapability: undefined, input: { token: 'invalid' } }), /account is unavailable/i);
    const quote = await issueForCustomer.handler(ctx, request);
    assert.match(calls[0].ownerDigest, /^[a-f0-9]{64}$/);
    assert.equal(calls[1].ref, 'componentReplacementQuote.issue');
    assert.equal(quote.offer, offer, 'Acceptance must retain the complete authoritative offer');
    assert.deepEqual(quote.review.replacement, { item: 'Camera kit', original: 'Old lens', replacement: 'New lens', adjustmentPence: 500 });
    assert.equal(quote.review.amounts.totalDuePence, offer.totalDuePence);
    assert.equal(quote.review.security.equipmentValuePence, offer.replacementValuePence);
    assert.equal(quote.review.fulfilment.legs, 'one_way');
    assert.deepEqual(quote.review.documents, offer.documents);
    assert.deepEqual(JSON.parse(JSON.stringify(quote.review)), quote.review, 'The review contract must be serializable without missing undefined values');
    await assert.rejects(issueForCustomer.handler({ ...ctx, runAction: async () => ({ offer: { ...offer, replacementValuePence: undefined } }) }, request), /incomplete/i);
    calls.length = 0;
    await acceptForCustomer.handler(ctx, { quoteId: 'quote-1', token: 'valid', presentedOffer: {}, accepted: true });
    assert.match(calls[0].ownerDigest, /^[a-f0-9]{64}$/);
    assert.equal(calls[1].ref, 'componentReplacementQuote.acceptOffer');
  } finally {
    if (previous === undefined) delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
    else process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = previous;
  }
  console.log('component replacement customer quote gate passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { MEMBERSHIP_TERMS_VERSION } = require("./lib/rentalTestHarness.cjs").load("shared/membership.ts");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
const sandboxKey = process.env.DBC_COMPONENT_REPLACEMENT_STRIPE_SANDBOX === "1" ? process.env.STRIPE_TEST_SECRET_KEY : undefined;
if (process.env.DBC_COMPONENT_REPLACEMENT_STRIPE_SANDBOX === "1" && !/^(sk|rk)_test_/.test(sandboxKey ?? "")) {
  throw Error("Component replacement requires a Stripe sandbox key.");
}
process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = "true";
const { calculateRentalPrice } = load("convex/lib/rentalPrice.ts");
const catalog = load("convex/catalog.ts"), preview = load("convex/componentReplacementPreview.ts");
const delivery = load("convex/delivery.ts");
const quoteState = load("convex/componentReplacementQuoteState.ts"), quoteAction = load("convex/componentReplacementQuote.ts");
const unit = (rmv2ItemId, replacementCost) => put("inventory_units", { rmv2ItemId, name: rmv2ItemId, active: true, quantityOwned: 2, replacementCost });
const body = unit("body", 3000), lens = unit("new", 2000);
const rule = { originalMasterItemId: "declared:lens-f4", replacementMasterItemId: "new", quantityPerKit: 1, priceAdjustmentPence: 500, replacementSizeScore: 2, reviewedAt: 1,
  declaredMissingOriginal: { descriptorId: "declared:lens-f4", label: "16–35mm f/4", quantityPerKit: 1, sourceUrl: "https://example.invalid/listing", sourceExcerpt: "Includes 16–35mm f/4 lens" },
  weights: [{ masterItemId: "body", weightGrams: 1000 }, { masterItemId: "new", weightGrams: 800 }], replacementInventory: { masterItemId: "new", active: true, quantityOwned: 2, replacementCost: 2000 } };
const listing = put("listings", { title: "Camera kit", active: true, stockMappingStatus: "incomplete", components: [{ inventoryUnitId: body._id, qty: 1 }], pricing: { daily: 100 }, depositAmount: 9999, sizeScore: 2, weightKg: 50, itemType: "camera-body",
  componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [rule] } });
const now = Date.now();
put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: now, cursor: JSON.stringify({ checkedAt: now }) });
const account = put("accounts", { email: "preview@example.invalid", adminEncoreLevel: 3, loyaltyEligible: true });
const ctx = { runQuery: async (ref, args) => {
  if (ref === "accounts._byToken" || ref === "accounts._byEmail") return account;
  if (ref === "catalog.repriceLines") return catalog.repriceLines.handler({ db }, args);
  if (ref === "componentReplacementPreview.resolveForPricing") return preview.resolveForPricing.handler({ db }, args);
  if (ref === "componentReplacementPreview.resolveOption") return preview.resolveOption.handler({ db }, args);
  if (ref === "componentReplacementQuoteState.checkoutPricingContext") return quoteState.checkoutPricingContext.handler({ db }, args);
  if (ref === "bookings.availableCheckoutCredit") return 0;
  if (ref === "settings.get") return { deliveryMarginPct: 10 };
  if (ref === "delivery.specsFor") return delivery.specsFor.handler({ db }, args);
  throw Error(`Unexpected query ${ref}`);
}, runAction: async (ref, args) => {
  if (ref === "componentReplacementQuote.issue") return quoteAction.issue.handler(ctx, args);
  if (ref === "componentReplacementQuote.acceptOffer") return quoteAction.acceptOffer.handler(ctx, args);
  assert.equal(ref, "delivery.quoteResolved");
  return delivery.quoteResolved.handler(ctx, args);
}, runMutation: async (ref, args) => {
  if (ref === "componentReplacementClientLimit.check") return true;
  if (ref === "componentReplacementQuoteState.issue") return quoteState.issue.handler({ db }, args);
  if (ref === "componentReplacementQuoteState.acceptOffer") return quoteState.acceptOffer.handler({ db }, args);
  throw Error(`Unexpected mutation ${ref}`);
} };
const futureDay = Math.floor(Date.now() / 86400000) * 86400000 + 14 * 86400000;
const input = { token: "fixture", customer: { email: account.email, name: "Example Renter", phone: "+44 7700 900123", billingAddress: "123 Fixture Street, London, SW1A 1AA", billingPostcode: "SW1A 1AA" }, fulfilment: "pickup", pickupTime: "09:00", returnTime: "17:00", items: [{ listingId: listing._id, title: "untrusted", qty: 1, start: futureDay, end: futureDay, total: 1, deposit: 1,
  componentReplacement: { originalMasterItemId: "declared:lens-f4", replacementMasterItemId: "new" } }] };
(async () => {
  const optionId = await preview.replacementOptionId(String(listing._id), rule.originalMasterItemId, rule.replacementMasterItemId);
  const quoteInput = value => ({ ...value, items: value.items.map(({componentReplacement, ...item}) => componentReplacement ? { ...item, componentReplacementOptionId: optionId } : item) });
  await assert.rejects(quoteAction.issue.handler(ctx, { input: { ...input, customer: { ...input.customer, phone: "" } }, requestId: "replacement-missing-phone-01" }), /valid phone number/i);
  const priced = await calculateRentalPrice(ctx, input);
  const timestampInput = { ...input, items: input.items.map(item => ({ ...item, start: futureDay + 12 * 60 * 60 * 1000, end: futureDay + 14 * 60 * 60 * 1000 })) };
  const timestampPriced = await calculateRentalPrice(ctx, timestampInput);
  assert.equal(timestampPriced.items[0].start, futureDay, "the shared pricing boundary canonicalizes legacy start timestamps before repricing");
  assert.equal(timestampPriced.items[0].end, futureDay, "the shared pricing boundary canonicalizes legacy end timestamps before repricing");
  assert.equal(timestampPriced.items[0].pickupTime, input.pickupTime, "date normalization does not change pickup time");
  assert.equal(timestampPriced.items[0].returnTime, input.returnTime, "date normalization does not change return time");
  assert.equal(timestampPriced.totalDue, priced.totalDue, "legacy timestamp dates produce the same authoritative price as canonical dates");
  const membershipPreview = { ...input, selectedMembership: { tier: 'pro', intro: 'none', termsVersion: MEMBERSHIP_TERMS_VERSION } };
  const membershipCheckout = { ...input, selectedMembership: { tier: 'pro', intro: 'none', termsVersion: MEMBERSHIP_TERMS_VERSION, requestId: 'membership-checkout-request-0001', accountTermsPrivacyAcknowledged: true, accountTermsVersion: 'terms-version', privacyNoticeVersion: 'privacy-version' } };
  const membershipPreviewPrice = await calculateRentalPrice(ctx, membershipPreview);
  const membershipCheckoutPrice = await calculateRentalPrice(ctx, membershipCheckout);
  assert.equal(membershipPreviewPrice.componentReplacementPricingEvidence.fingerprint, membershipCheckoutPrice.componentReplacementPricingEvidence.fingerprint, 'Checkout-only membership consent metadata must not invalidate the same selected membership in a reviewed replacement quote');
  const differentMembershipPrice = await calculateRentalPrice(ctx, { ...membershipPreview, selectedMembership: { tier: 'studio', intro: 'none', termsVersion: MEMBERSHIP_TERMS_VERSION } });
  assert.notEqual(membershipPreviewPrice.componentReplacementPricingEvidence.fingerprint, differentMembershipPrice.componentReplacementPricingEvidence.fingerprint, 'Changing the selected tier still invalidates the replacement quote');
  const membershipQuote = await quoteAction.issue.handler(ctx, { input: quoteInput(membershipPreview), requestId: 'replacement-membership-quote-01' });
  await quoteAction.acceptOffer.handler(ctx, { quoteId: membershipQuote.quoteId, token: input.token, presentedOffer: membershipQuote.offer, accepted: true });
  const checkoutMembership = { ...membershipCheckout, items: membershipCheckout.items.map(({ componentReplacement, ...item }) => item) };
  const membershipRepriced = await quoteAction.checkoutPricing.handler(ctx, { quoteId: membershipQuote.quoteId, token: input.token, requestId: 'replacement-membership-booking-01', input: checkoutMembership });
  assert.equal(membershipRepriced.price.combinedTotalDue, membershipQuote.offer.totalDuePence / 100, 'Accepted membership replacement offer survives the real checkout pricing boundary');
  await assert.rejects(quoteAction.checkoutPricing.handler(ctx, { quoteId: membershipQuote.quoteId, token: input.token, requestId: 'replacement-membership-booking-01', input: { ...checkoutMembership, selectedMembership: { tier: 'studio', intro: 'none', termsVersion: MEMBERSHIP_TERMS_VERSION } } }), /membership terms changed|price changed/i, 'A different checkout membership cannot reuse the accepted offer');
  await assert.rejects(quoteAction.checkoutPricing.handler(ctx, { quoteId: membershipQuote.quoteId, token: input.token, requestId: 'replacement-membership-booking-01', input: { ...checkoutMembership, customer: { ...checkoutMembership.customer, phone: '+44 7700 900124' } } }), /booking details.*changed|price changed/i, 'An accepted replacement quote cannot be used with a different phone number');
  const globalTimes={...input,pickupTime:'09:00',returnTime:'17:00'};
  const explicitTimes={...globalTimes,items:globalTimes.items.map(item=>({...item,pickupTime:'09:00',returnTime:'17:00'}))};
  const globalPrice=await calculateRentalPrice(ctx,globalTimes),explicitPrice=await calculateRentalPrice(ctx,explicitTimes);
  assert.equal(globalPrice.componentReplacementPricingEvidence.fingerprint,explicitPrice.componentReplacementPricingEvidence.fingerprint,'global and per-item times produce identical price and stock evidence');
  assert.equal(globalPrice.items[0].pickupTime,'09:00');assert.equal(globalPrice.items[0].returnTime,'17:00');
  const globalQuote=await quoteAction.issue.handler(ctx,{input:quoteInput(globalTimes),requestId:'replacement-time-parity-global'});
  const explicitQuote=await quoteAction.issue.handler(ctx,{input:quoteInput(explicitTimes),requestId:'replacement-time-parity-explicit'});
  assert.equal(globalQuote.offer.priceAdjustmentPence, 500, 'the visible replacement difference matches the reviewed £5 upgrade');
  assert.equal(globalQuote.offer.customerPhone, input.customer.phone, 'the accepted offer includes the required contact number');
  const globalRecord=await db.get(globalQuote.quoteId),explicitRecord=await db.get(explicitQuote.quoteId);
  assert.equal(globalRecord.stockFingerprint,explicitRecord.stockFingerprint);assert.equal(globalRecord.catalogFingerprint,explicitRecord.catalogFingerprint);
  assert.deepEqual(globalQuote.offer,explicitQuote.offer,'the presented offer and its item times match the stock and price windows');
  const normalizedLines=load('shared/rentalLineTimes.ts').normalizeRentalLineTimes(globalTimes.items,globalTimes);
  const agreement=JSON.parse(load('shared/rentalAgreement.ts').snapshotAgreement({agreementName:'Example Renter',customerName:'Example Renter',customerEmail:account.email,billingAddress:'London',fulfilment:'pickup',pickupTime:globalTimes.pickupTime,returnTime:globalTimes.returnTime,lineItems:normalizedLines,subtotal:globalPrice.subtotal,discount:globalPrice.totalReduction,deliveryFee:globalPrice.deliveryFee,depositAmount:globalPrice.depositAmount,depositHoldAmount:globalPrice.depositHoldAmount,securityPolicyVersion:globalPrice.securityPolicyVersion,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementDocs:globalQuote.offer.documents.map(({kind,version})=>({kind,version})),currency:'GBP'},Date.now(),globalPrice.totalDue,globalPrice.creditApplied));
  assert.equal(agreement.particulars.lineItems[0].pickupTime,globalQuote.offer.items[0].pickupTime,'the signed agreement receives the same normalized pickup time as the offer');
  assert.equal(agreement.particulars.lineItems[0].returnTime,globalQuote.offer.items[0].returnTime,'the signed agreement receives the same normalized return time as the offer');
  assert.equal(priced.items[0].title, "Camera kit");
  assert.deepEqual(priced.items[0].resolvedComponentAllocation.components, [{ unitId: "body", quantity: 1 }, { unitId: "new", quantity: 1 }], "The price carries the authoritative allocation, not the unavailable original");
  assert.deepEqual(priced.items[0].resolvedPhysicalDemands.map(demand => demand.inventoryUnitId), [body._id, lens._id], "Stock demands are resolved to actual local inventory units");
  assert.equal(priced.subtotal, 105, "The reviewed £5 adjustment is applied to the real server price");
  assert.equal(priced.replacementSum, 5000, "Only the actual camera and substitute count in the security value");
  assert.equal(priced.totalReduction, 10.5, "Encore applies once to the adjusted subtotal");
  assert.equal(priced.totalDue, 94.5);
  assert.equal(priced.componentReplacementPricingEvidence.version, 1);
  const evidence = JSON.parse(priced.componentReplacementPricingEvidence.fingerprint);
  assert.equal(evidence.owner.accountId, account._id);
  assert.equal(evidence.amounts.totalDue, 94.5);
  assert.deepEqual(evidence.items[0].physicalDemands.map(demand => demand.inventoryUnitId), [body._id, lens._id]);
  assert.equal(priced.componentReplacementPricingEvidence.fingerprint.includes("fixture"), false, "The session token is never included in pricing evidence");
  const changedIdentity = await calculateRentalPrice(ctx, { ...input, customer: { ...input.customer, name: "Changed name" } });
  assert.notEqual(changedIdentity.componentReplacementPricingEvidence.fingerprint, priced.componentReplacementPricingEvidence.fingerprint);
  const changedPhone = await calculateRentalPrice(ctx, { ...input, customer: { ...input.customer, phone: "+44 7700 900124" } });
  assert.notEqual(changedPhone.componentReplacementPricingEvidence.fingerprint, priced.componentReplacementPricingEvidence.fingerprint, 'Changing the reviewed contact number must invalidate the replacement quote before checkout side effects');
  const paddedPhone = await calculateRentalPrice(ctx, { ...input, customer: { ...input.customer, phone: `  ${input.customer.phone}  ` } });
  assert.equal(paddedPhone.componentReplacementPricingEvidence.fingerprint, priced.componentReplacementPricingEvidence.fingerprint, 'Phone whitespace is normalized consistently with the presented offer');
  const quote = await quoteAction.issue.handler(ctx, { input:quoteInput(input), requestId: "actual-pricing-request-01" });
  process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = 'true';
  const publicInput = quoteInput(input);
  const publicRequest = 'public-real-stock-quote-0001';
  const publicQuote = await quoteAction.issueForCustomer.handler(ctx, { input: publicInput, requestId: publicRequest });
  assert.equal(publicQuote.offer.totalDuePence, priced.combinedTotalDue * 100, 'The public customer quote uses actual catalogue prices and physical inventory');
  assert.ok(publicQuote.review, 'Customer receives the review for the issued offer');
  await assert.rejects(quoteAction.acceptForCustomer.handler(ctx, { quoteId: publicQuote.quoteId, token: input.token, presentedOffer: { ...publicQuote.offer, totalDuePence: 1 }, accepted: true }), /changed|offer/i,
    'A customer cannot accept a tampered amount');
  await quoteAction.acceptForCustomer.handler(ctx, { quoteId: publicQuote.quoteId, token: input.token, presentedOffer: publicQuote.offer, accepted: true });
  const publicCheckoutInput = { ...input, items: input.items.map(({ componentReplacement, ...item }) => item) };
  const publicRepriced = await quoteAction.checkoutPricing.handler(ctx, { quoteId: publicQuote.quoteId, token: input.token, requestId: publicRequest, input: publicCheckoutInput });
  assert.equal(publicRepriced.price.combinedTotalDue, priced.combinedTotalDue, 'Accepted customer offer reprices through the real resolver before checkout');
  delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
  const quoteRetry = await quoteAction.issue.handler(ctx, { input:quoteInput(input), requestId: "actual-pricing-request-01" });
  assert.equal(quote.quoteId, quoteRetry.quoteId);
  await assert.rejects(quoteAction.issue.handler(ctx, { input: quoteInput({ ...input, customer: { ...input.customer, name: "Changed name" } }), requestId: "actual-pricing-request-01" }), /changed/i);
  const racingCtx = { ...ctx, runMutation: async (ref, args) => { await db.patch(listing._id, { pricing: { daily: 110 } }); return ctx.runMutation(ref, args); } };
  await assert.rejects(quoteAction.issue.handler(racingCtx, { input:quoteInput(input), requestId: "actual-pricing-request-02" }), /changed/i);
  await db.patch(listing._id, { pricing: { daily: 100 } });
  const storedQuote = await db.get(quote.quoteId);
  const pending = { phone: "+44 7700 900123", lineItems: [], accountId: account._id, replacementQuoteProof: { quoteId: quote.quoteId, pricingDigest: storedQuote.pricingDigest } };
  const { createPending } = load("convex/bookings.ts");
  await assert.rejects(createPending.handler({ db }, pending), /accept the replacement offer/i);
  await db.patch(quote.quoteId, { replacementValuePence: 500001 });
  await assert.rejects(createPending.handler({ db }, pending), /security value changed/i);
  await db.patch(quote.quoteId, { replacementValuePence: 500000 });
  await db.patch(account._id, { adminEncoreLevel: 2 });
  await assert.rejects(createPending.handler({ db }, pending), /membership benefits changed/i);
  await db.patch(account._id, { adminEncoreLevel: 3 });
  const newCredit = put("credits", { accountId: account._id, status: "active", kind: "refund", remaining: 5, createdAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 });
  assert.ok((await load("convex/lib/checkoutCredit.ts").availableCreditRows({ db }, account._id)).some(row => row._id === newCredit._id), "the changed balance is an issued, usable credit");
  await assert.rejects(createPending.handler({ db }, pending), /credit changed/i);
  await db.patch(newCredit._id, { status: "spent" });
  const conflicting = put("reservations", { inventoryUnitId: lens._id, start: input.items[0].start, end: input.items[0].end, qty: 2, status: "confirmed", source: "site" });
  await assert.rejects(createPending.handler({ db }, pending), /stock changed/i);
  await db.patch(conflicting._id, { status: "cancelled" });
  await db.patch(listing._id, { pricing: { daily: 110 } });
  await assert.rejects(createPending.handler({ db }, pending), /changed/i);
  await db.patch(listing._id, { pricing: { daily: 100 } });
  const originalFetch = global.fetch;
  const replacementQuotesFlag = process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
  process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = "true";
  global.fetch = async () => ({ ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: "London" } }) });
  try {
    const delivered = await calculateRentalPrice(ctx, { ...input, fulfilment: "delivery", address: "1 Test Street London SW1A 1AA", deliveryPostcode: "SW1A 1AA" });
    const expected = delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: 1.8, itemType: "camera-body" }], 0, 10);
    assert.notEqual(delivered.componentReplacementPricingEvidence.fingerprint, priced.componentReplacementPricingEvidence.fingerprint, "Changing fulfilment invalidates the pricing evidence");
    assert.equal(delivered.quotedDeliveryFee, expected.roundTripFee, "Delivery uses the actual camera and substitute weight once");
    assert.equal(delivered.deliveryGroups[0].vehicle, "motorcycle", "The retired kit weight is not counted in the substituted delivery");
    assert.equal(delivered.totalReduction, 10.5, "Encore is applied once to the adjusted equipment, not the delivery fee");
    const other = put("listings", { title: "Other camera", active: true, stockMappingStatus: "complete", components: [{ inventoryUnitId: body._id, qty: 1 }], pricing: { daily: 50 }, depositAmount: 3000, sizeScore: 2, weightKg: 10, itemType: "camera-body" });
    const mixedInput = { ...input, fulfilment: "delivery", address: "1 Test Street London SW1A 1AA", deliveryPostcode: "SW1A 1AA", items: [{ listingId: other._id, title: "Other", qty: 1, start: input.items[0].start, end: input.items[0].end, total: 0, deposit: 0, resolvedComponentAllocation: { components: [{ unitId: "forged", quantity: 1 }] }, resolvedPhysicalDemands: [{ inventoryUnitId: "forged" }] }, input.items[0]] };
    const mixed = await calculateRentalPrice(ctx, mixedInput);
    const mixedExpected = delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: 10, itemType: "camera-body" }, { sizeScore: 2, weightKg: 1.8, itemType: "camera-body" }], 0, 10);
    assert.equal(mixed.quotedDeliveryFee, mixedExpected.roundTripFee, "Only the selected line's weight is replaced in a mixed basket");
    assert.equal(mixed.replacementSum, 8000);
    assert.equal(mixed.items[0].resolvedComponentAllocation, undefined);
    assert.equal(mixed.items[0].resolvedPhysicalDemands, undefined);
    assert.deepEqual(mixed.items[1].resolvedComponentAllocation.components, priced.items[0].resolvedComponentAllocation.components);
    assert.equal(mixed.totalReduction, 15.5);
    const previewItems = [
      { listingId: other._id, start: futureDay + 4 * 3_600_000, end: futureDay + 8 * 3_600_000, pickupTime: "09:00", returnTime: "17:00" },
      { listingId: listing._id, start: futureDay + 12 * 3_600_000, end: futureDay + 14 * 3_600_000, pickupTime: "09:00", returnTime: "17:00", componentReplacementOptionId: optionId },
    ];
    for (const deliveryLegs of ["one_way", "round_trip"]) {
      const fare = await delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items: previewItems, deliveryLegs, deliveryPricingVersion: "timed-trips-v1" });
      const checkout = await calculateRentalPrice(ctx, { ...mixedInput, deliveryLegs });
      assert.equal(fare.ok, true, "The courier preview accepts legacy dates handled by the actual checkout");
      assert.equal(fare.groups.length, 1, "The two legacy timestamps normalize to the same courier group");
      assert.equal(fare.groups[0].start, futureDay);
      assert.equal(fare.fee, checkout.quotedDeliveryFee, "Both real price handlers use the same substituted stock, date group and fare");
      assert.equal(fare.load, checkout.deliveryGroups[0].load);
    }
    assert.notEqual(mixed.componentReplacementPricingEvidence.fingerprint, delivered.componentReplacementPricingEvidence.fingerprint, "Changing any basket line invalidates the pricing evidence");
    const otherWindow = { ...mixedInput.items[0], start: input.items[0].start - 86400000, end: input.items[0].end - 86400000 };
    const sortedGroups = await calculateRentalPrice(ctx, { ...mixedInput, items: [input.items[0], otherWindow] });
    const otherWindowPrice = delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: 10, itemType: "camera-body" }], 0, 10);
    assert.equal(sortedGroups.deliveryGroups.length, 2);
    assert.equal(sortedGroups.deliveryGroups[0].quotedFee, otherWindowPrice.roundTripFee, "Sorting delivery groups must not apply the substitute weight to a different window");
    assert.equal(sortedGroups.deliveryGroups[1].quotedFee, expected.roundTripFee, "The substitute's actual weight follows its own rental window after sorting");
    assert.equal(sortedGroups.quotedDeliveryFee, otherWindowPrice.roundTripFee + expected.roundTripFee);
    const mixedQuote = await quoteAction.issue.handler(ctx, { input: quoteInput(mixedInput), requestId: "mixed-basket-quote-0001" });
    const mixedSaved = await db.get(mixedQuote.quoteId);
    const deliverySettings = put("settings", { deliveryMarginPct: 11 });
    await assert.rejects(createPending.handler({ db }, { phone: "+44 7700 900123", lineItems: [], accountId: account._id, replacementQuoteProof: { quoteId: mixedQuote.quoteId, pricingDigest: mixedSaved.pricingDigest } }), /delivery pricing changed/i);
    await db.patch(deliverySettings._id, { deliveryMarginPct: 10 });
    await db.patch(other._id, { weightKg: 12 });
    await assert.rejects(createPending.handler({ db }, { phone: "+44 7700 900123", lineItems: [], accountId: account._id, replacementQuoteProof: { quoteId: mixedQuote.quoteId, pricingDigest: mixedSaved.pricingDigest } }), /basket pricing changed/i);
    await db.patch(other._id, { weightKg: 10 });
    await db.patch(listing._id, { sizeScore: 3 });
    await assert.rejects(createPending.handler({ db }, { phone: "+44 7700 900123", lineItems: [], accountId: account._id, replacementQuoteProof: { quoteId: mixedQuote.quoteId, pricingDigest: mixedSaved.pricingDigest } }), /changed/i);
    await db.patch(listing._id, { sizeScore: 2 });
    await db.patch(other._id, { pricing: { daily: 60 } });
    await assert.rejects(createPending.handler({ db }, { phone: "+44 7700 900123", lineItems: [], accountId: account._id, replacementQuoteProof: { quoteId: mixedQuote.quoteId, pricingDigest: mixedSaved.pricingDigest } }), /basket pricing changed/i);
  } finally {
    global.fetch = originalFetch;
    if (replacementQuotesFlag === undefined) delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
    else process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = replacementQuotesFlag;
  }
  const original = unit('old', 1000);
  const mappedRule = { ...rule, originalMasterItemId: 'old', declaredMissingOriginal: undefined,
    weights: [...rule.weights, { masterItemId: 'old', weightGrams: 600 }] };
  await db.patch(listing._id, { stockMappingStatus: 'complete', depositAmount: 4000,
    components: [{ inventoryUnitId: body._id, qty: 1 }, { inventoryUnitId: original._id, qty: 1 }],
    componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [mappedRule] } });
  const changed = { ...input.items[0], componentReplacement: { originalMasterItemId: 'old', replacementMasterItemId: 'new' } };
  const { componentReplacement: _selection, ...ordinary } = changed;
  const mappedOptionId = await preview.replacementOptionId(String(listing._id), 'old', 'new');
  process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = 'true';
  const stockState = (await db.query('rmv2_sync_state').withIndex('by_key', query => query.eq('key', 'shared-stock-v1')).unique());
  await db.patch(stockState._id, {cursor: JSON.stringify({version: 2, turnaroundBufferMinutes: 60, checkedAt: Date.now()})});
  Object.assign(process.env, { SHARED_STOCK_PAIRED_CHECKOUT_ENABLED:'true', COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT:'true', COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT:'true', RENTAL_CHECKOUT_ENABLED:'true', DIDIT_API_KEY:'fixture', DIDIT_WORKFLOW_ID:'fixture', DIDIT_WEBHOOK_SECRET:'fixture', DIDIT_APPLICATION_ID:'fixture', DIDIT_ENVIRONMENT:'sandbox', STRIPE_SECRET_KEY:'sk_test_fixture', STRIPE_WEBHOOK_SECRET:'fixture', STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID:'pmc_fixture', INVOICE_SECRET:'fixture', APP_URL:'https://fixture.invalid', BUSINESS_LEGAL_NAME:'Fixture', BUSINESS_INVOICE_ADDRESS:'London', RESEND_API_KEY:'fixture', RESEND_FROM:'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS:'rental-replies@dbcinemarentals.com' });
  let stripeSession, stripeParams, stripeCreates = 0, pendingArgs;
  class StripeFixture {
    static errors = { StripeInvalidRequestError: class extends Error {} };
    webhooks = {constructEvent: body => JSON.parse(body)};
    customers = {create: async () => ({id:'cus_fixture'}), update: async id => ({id}), retrieve: async id => ({id})};
    paymentIntents = {retrieve: async id => ({id,status:'succeeded',amount_received:stripeSession.amount_total,currency:'gbp',customer:'cus_fixture',setup_future_usage:'off_session',payment_method:'pm_fixture'})};
    paymentMethods = {retrieve: async id => ({id,type:'card',customer:'cus_fixture'})};
    paymentMethodConfigurations = {retrieve: async () => ({active:true,card:{display_preference:{value:'on'}},apple_pay:{display_preference:{value:'off'}},google_pay:{display_preference:{value:'off'}},link:{display_preference:{value:'off'}}})};
    checkout = {sessions:{create:async params => {stripeParams=params; stripeCreates++; return stripeSession={id:`cs_fixture_${stripeCreates}`,url:'https://fixture.invalid/pay',status:'open',payment_status:'unpaid',payment_method_types:['card'],metadata:params.metadata};},retrieve:async()=>stripeSession}};
  }
  const stripe = sandboxKey ? new (require("stripe"))(sandboxKey) : undefined;
  const fixtureRun = randomUUID();
  if (stripe) {
    const configurations = await stripe.paymentMethodConfigurations.list({limit:100});
    const configuration = configurations.data.find(config => !config.livemode && config.active &&
      config.card?.display_preference?.value === "on" &&
      [config.apple_pay, config.google_pay, config.link].every(method => method?.display_preference?.value === "off"));
    assert(configuration, "Sandbox must have an active card-only rental payment configuration");
    process.env.STRIPE_SECRET_KEY = sandboxKey;
    process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID = configuration.id;
    process.env.STRIPE_WEBHOOK_SECRET = `whsec_${fixtureRun}`;
  }
  class StripeSandboxFixture {
    constructor() {
      return {
        ...stripe,
        webhooks: stripe.webhooks,
        customers: {
          retrieve: (...args) => stripe.customers.retrieve(...args),
          update: (...args) => stripe.customers.update(...args),
          create: (params, options) => stripe.customers.create(params, {...options,idempotencyKey:`${options?.idempotencyKey}-${fixtureRun}`}),
        },
        checkout: {sessions: {
          retrieve: (...args) => stripe.checkout.sessions.retrieve(...args),
          create: async (params, options) => {
            stripeParams = params;
            stripeCreates++;
            stripeSession = await stripe.checkout.sessions.create(params, {...options,idempotencyKey:`${options?.idempotencyKey}-${fixtureRun}`});
            assert.equal(stripeSession.livemode, false);
            assert.deepEqual(stripeSession.payment_method_types, ["card"]);
            return stripeSession;
          },
        }},
      };
    }
  }
  setMock('stripe', {default: stripe ? StripeSandboxFixture : StripeFixture});
  setMock('../shared/rentalAgreementRelease', {RENTAL_DRAFT_RELEASE_READY:true});
  setMock('./lib/rentalSwapAuthority', {checkoutStockAuthorityAvailable:()=>true,swapAuthorityAvailable:()=>true});
  const checkout = load('convex/checkout.ts'), bookings = load('convex/bookings.ts');
  const pairedState = load('convex/replacementStockReservation.ts');
  const pairedActions = load('convex/replacementStockReservationActions.ts');
  const { paidPendingStockFingerprint } = load('convex/lib/paidPendingStockItems.ts');
  const pairedRequests = [];

  const fullCtx = {db, scheduler:{runAfter:async()=>{}}, runQuery:async(ref,args)=>{
    if (ref==='replacementStockReservation.context') return pairedState.context.handler(fullCtx,args);
    if (ref==='settings.get') return {acceptingOrders:true};
    if (ref==='bookings.checkoutAttempt') return bookings.checkoutAttempt.handler(fullCtx,args);
    if (ref==='bookings.assertCheckoutReservation') return bookings.assertCheckoutReservation.handler(fullCtx,args);
    if (ref==='savedCardState.context') return db.get(args.bookingId);
    return ctx.runQuery(ref,args);
  }, runAction:async(ref,args)=>{
    if (ref==='replacementStockReservationActions.reserve') return pairedActions.reserve.handler(fullCtx,args);
    if (ref==='replacementStockReservationActions.bindSession') return pairedActions.bindSession.handler(fullCtx,args);
    if (ref==='replacementStockReservationActions.releaseExpired') return pairedActions.releaseExpired.handler(fullCtx,args);
    if (ref==='sharedStockBridge.send') {
      const { operation, args: request } = args.request;
      pairedRequests.push(args.request);
      if (operation === 'reserveBooking') return {status:'confirmed', result:{fingerprint:paidPendingStockFingerprint(request.items),holdsStock:true}};
      if (operation === 'bindBookingReservation') return {status:'confirmed', result:{sessionId:request.sessionId}};
      throw Error('Unexpected shared stock operation '+operation);
    }
    if (ref==='sync.syncHyggloReservations') { const checkedAt=Date.now(); await db.patch(stockState._id,{cursor:JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt})}); return {checkedAt}; }
    if (ref==='componentReplacementQuote.checkoutPricing') return quoteAction.checkoutPricing.handler(fullCtx,args);
    if (ref==='bookingStockClaims.advance') return {status:'executed'};
    if (ref==='rmv2_webhook.push') return {ok:true};
    if (ref==='checkout.prepareSavedCard') return;
    return ctx.runAction(ref,args);
  }, runMutation:async(ref,args)=>{
    if (ref==='replacementStockReservation.prepare') return pairedState.prepare.handler(fullCtx,args);
    if (ref==='replacementStockReservation.advance') return pairedState.advance.handler(fullCtx,args);
    if (ref==='accounts._bindCheckoutCustomer') return load('convex/accounts.ts')._bindCheckoutCustomer.handler(fullCtx,args);
    if (ref==='bookings.createPending') { pendingArgs=structuredClone(args); return bookings.createPending.handler(fullCtx,args); }
    if (ref==='bookings.placeHolds') return bookings.placeHolds.handler(fullCtx,args);
    if (ref==='bookings.bindCheckoutSession') return bookings.bindCheckoutSession.handler(fullCtx,args);
    if (ref==='bookings.recordPaidCheckoutReceipt') return bookings.recordPaidCheckoutReceipt.handler(fullCtx,args);
    if (ref==='bookingStockClaims.prepare') return {id:'checkout-stock-claim-fixture',ready:true};
    if (ref==='bookings.confirm') return bookings.confirm.handler(fullCtx,args);
    if (ref==='savedCardState.save') return load('convex/savedCardState.ts').save.handler(fullCtx,args);
    if (ref==='savedCardState.failed') return load('convex/savedCardState.ts').failed.handler(fullCtx,args);
    return ctx.runMutation(ref,args);
  }};
  // The local path exercises one-way delivery with a deterministic postcode lookup.
  if (!stripe) global.fetch = async url => {
    assert.equal(new URL(url).hostname, 'api.postcodes.io');
    return { ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: 'London' } }) };
  };
  for (const replacementIndex of stripe ? [0] : [0, 1]) {
    const offset = replacementIndex * 2 * 86400000;
    const shiftedChanged = {...changed,start:changed.start+offset,end:changed.end+offset};
    const shiftedOrdinary = {...ordinary,start:ordinary.start+offset,end:ordinary.end+offset};
    const lines = replacementIndex === 0 ? [shiftedChanged, shiftedOrdinary] : [shiftedOrdinary, shiftedChanged];
    const fulfilment = replacementIndex === 0 ? { fulfilment: 'pickup' } : {
      fulfilment: 'delivery', deliveryLegs: 'one_way', address: '1 Test Street London SW1A 1AA', deliveryPostcode: 'SW1A 1AA',
      deliveryPricingVersion: load('shared/deliveryGroups.ts').TIMED_DELIVERY_PRICING_VERSION,
    };
    const pricedInput = { ...input, ...fulfilment, items: lines };
    const duplicatePrice = await calculateRentalPrice(ctx, pricedInput);
    assert.equal(duplicatePrice.replacementSum, 9000, 'The actual resolver values the changed and unchanged duplicate separately');
    assert.equal(duplicatePrice.items[replacementIndex].resolvedComponentAllocation.replacementValuePence, 500000);
    assert.equal(duplicatePrice.items[1 - replacementIndex].resolvedComponentAllocation, undefined);
    assert.equal(duplicatePrice.subtotal, 205, 'One £5 adjustment is applied regardless of duplicate line order');
    const customerLines = lines.map(({ componentReplacement, ...line }) => componentReplacement ? { ...line, componentReplacementOptionId: mappedOptionId } : line);
    const requestId = `duplicate-real-stock-quote-000${replacementIndex}`;
    const duplicateQuote = await quoteAction.issueForCustomer.handler(ctx, { input: { ...pricedInput, items: customerLines }, requestId });
    assert.equal(duplicateQuote.offer.replacementIndex, replacementIndex);
    assert.equal(duplicateQuote.offer.replacementValuePence, 900000);
    await quoteAction.acceptForCustomer.handler(ctx, { quoteId: duplicateQuote.quoteId, token: input.token, presentedOffer: duplicateQuote.offer, accepted: true });
    const checkoutLines = lines.map(({ componentReplacement, ...line }) => line);
    const repriced = await quoteAction.checkoutPricing.handler(ctx, { quoteId: duplicateQuote.quoteId, token: input.token, requestId, input: { ...pricedInput, items: checkoutLines } });
    assert.equal(repriced.price.replacementSum, 9000, 'Accepted duplicate offer is repriced without losing line-specific security value');
    assert.equal(repriced.price.items[replacementIndex].resolvedComponentAllocation.replacementValuePence, 500000);
    const checkoutInput = {items:checkoutLines,checkoutPhotoCapability:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},input.customer.email).capability,token:input.token,customer:input.customer,...fulfilment,deliveryFee:repriced.price.deliveryFee,expectedTotalDue:repriced.price.combinedTotalDue,expectedSavedCardLimit:repriced.price.savedCardLimit,pickupTime:'09:00',returnTime:'17:00',agreement:{name:input.customer.name,requestId,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:duplicateQuote.offer.documents},replacementQuote:{quoteId:duplicateQuote.quoteId,token:input.token}};
    if (fulfilment.fulfilment === 'delivery') {
      const expected = delivery.priceDeliveryLoad([
        {sizeScore:2,weightKg:50,itemType:'camera-body'}, {sizeScore:2,weightKg:1.8,itemType:'camera-body'},
      ], 0, 10);
      assert.equal(duplicateQuote.offer.deliveryPence, Math.round(expected.oneWayFee * 100));
      assert.equal(duplicateQuote.offer.totalDuePence, Math.round((205 - 20.5 + expected.oneWayFee) * 100));
      assert(duplicateQuote.offer.documents.some(doc => doc.kind === 'delivery-disclaimer'));
      await assert.rejects(checkout.start.handler(fullCtx, structuredClone(checkoutInput)), /CHECKOUT_TERMS_CHANGED|delivery.*(terms|arrangements)|accept.*delivery/i);
      assert.equal(stripeCreates, replacementIndex, 'Authorizing the replacement does not accept its delivery terms');
      checkoutInput.agreement.deliveryAccepted = true;
      await assert.rejects(checkout.start.handler(fullCtx, {...structuredClone(checkoutInput), deliveryLegs:'round_trip'}), /changed|terms|arrangements/i);
      assert.equal(stripeCreates, replacementIndex, 'The same quote cannot charge for a different delivery option');
    }
    const newConflict = put('reservations', {inventoryUnitId:original._id,start:shiftedChanged.start,end:shiftedChanged.end,qty:2,status:'confirmed',source:'site'});
    await assert.rejects(checkout.start.handler(fullCtx, structuredClone(checkoutInput)), /stock changed/i,
      'A conflicting original component added after offer acceptance blocks checkout');
    assert.equal(stripeCreates, replacementIndex, 'No payment session is created for stale stock');
    await db.patch(newConflict._id,{status:'cancelled'});
    const checkoutResult = await checkout.start.handler(fullCtx, structuredClone(checkoutInput));
    assert.equal(checkoutResult.sessionId, stripeSession.id);
    assert.deepEqual(pairedRequests.slice(-2).map(request=>request.operation), ['reserveBooking','bindBookingReservation'], 'The replacement allocation is reserved and bound before checkout is returned');

    const saved = await db.get(stripeParams.metadata.bookingId);
    assert.equal(saved.lineItems.length, 2);
    assert.ok(saved.lineItems[replacementIndex].physicalAllocation);
    assert.equal(saved.lineItems[1-replacementIndex].physicalAllocation, undefined);
    assert.notEqual(saved.lineItems[0].lineInstanceId, saved.lineItems[1].lineInstanceId);
    const holds = await db.query('reservations').withIndex('by_booking', query => query.eq('bookingId',saved._id)).collect();
    assert.deepEqual(holds.map(hold=>hold.inventoryUnitId).sort(),[body._id,body._id,lens._id,original._id].sort());
    const retry = await checkout.start.handler(fullCtx, structuredClone(checkoutInput));
    assert.equal(retry.sessionId, checkoutResult.sessionId, 'Checkout retry reuses its original session');
    assert.equal(stripeCreates, replacementIndex + 1, 'No second payment session is created on retry');
    const otherBooking = put('bookings', {accountId:account._id,guestEmail:account.email,status:'confirmed',lineItems:[{listingId:listing._id,start:shiftedChanged.start,end:shiftedChanged.end,qty:1}]});
    await assert.rejects(checkout.start.handler(fullCtx, structuredClone(checkoutInput)), /£12,000.*limit/i,
      'A retry excludes only its own pending booking, never a separate overlapping rental');
    await assert.rejects(bookings.createPending.handler(fullCtx, {...pendingArgs,expectedExistingBookingId:otherBooking._id}), /checkout changed/i,
      'A caller cannot choose a different booking to exclude from exposure');
    await db.patch(otherBooking._id,{status:'returned'});
    const amountTotal = stripeParams.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0);
    assert.equal(amountTotal, duplicateQuote.offer.totalDuePence, 'Stripe receives the exact approved basket price');
    assert.equal(Math.round(saved.deliveryFee * 100), duplicateQuote.offer.deliveryPence);
    if (stripe) {
      const {payTestCheckout} = require("./lib/stripeSandboxCheckout.cjs");
      stripeSession = await payTestCheckout(stripeSession.url, stripe, stripeSession.id);
      assert.equal(stripeSession.amount_total, amountTotal);
      assert.equal(stripeSession.livemode, false);
    } else {
      stripeSession={...stripeSession,status:'complete',payment_status:'paid',payment_intent:`pi_fixture_${replacementIndex}`,customer:'cus_fixture',amount_total:amountTotal,currency:'gbp'};
    }
    const event=JSON.stringify({id:`evt_fixture_${replacementIndex}`,type:'checkout.session.completed',data:{object:stripeSession}});
    const sig = stripe ? stripe.webhooks.generateTestHeaderString({payload:event,secret:process.env.STRIPE_WEBHOOK_SECRET}) : "fixture";
    assert.equal(await checkout.stripeWebhook.handler(fullCtx,{body:event,sig}),true);
    const paid=await db.get(saved._id);
    assert.equal(paid.status,'pending_verification');
    assert.equal(paid.checkoutLocalStockStatus,'allocated_local');
    const paidHolds=await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',saved._id)).collect();
    assert.equal(paidHolds.length,4);
    assert.ok(paidHolds.every(hold=>hold.holdExpiresAt===undefined), 'Paid pending verification retains all physical stock');
    const project=booking=>load('convex/rmv2_sync.ts').mapBookingForSync(booking,new Map([[String(listing._id),listing]]),new Map([body,original,lens].map(unit=>[String(unit._id),unit])),new Map(),paidHolds);
    const pendingProjection=project(paid);
    const expectedRows=paidHolds.map(row=>[String(row.lineInstanceId),String(row.inventoryUnitId),row.qty,row.start,row.end]).sort();
    const projectedRows=projection=>projection.physicalReservations.map(row=>[String(row.lineInstanceId),row.inventoryUnitId,row.qty,row.start,row.end]).sort();
    assert.deepEqual(projectedRows(pendingProjection),expectedRows,'The actual paid-pending Manager projection preserves each allocated physical unit, period and line identity');
    assert.deepEqual(projectedRows(await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler(fullCtx,{bookingId:saved._id})),expectedRows,'The push query reads the same paid-pending allocation from persisted booking and reservation records');
    const substitutedRow = paidHolds.find(row => row.inventoryUnitId === lens._id);
    const originalLineInstanceId = substitutedRow.lineInstanceId;
    await db.patch(substitutedRow._id, {lineInstanceId: paid.lineItems[1-replacementIndex].lineInstanceId});
    const attributionMismatch = await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler(fullCtx,{bookingId:saved._id});
    assert.equal(attributionMismatch.stockReconciliation, 'needs_review', 'Exact stock totals cannot hide a substitute attributed to the ordinary kit line');
    assert.match(attributionMismatch.stockReviewFingerprint, /^[a-f0-9]{64}$/);
    await db.patch(substitutedRow._id, {lineInstanceId: originalLineInstanceId});
    const repairedProjection = await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler(fullCtx,{bookingId:saved._id});
    assert.equal(repairedProjection.stockReconciliation, undefined, 'Repairing the physical row identity restores the normal feed');
    for(const row of pendingProjection.physicalReservations){
      const sourceLine=paid.lineItems.find(line=>line.lineInstanceId===row.lineInstanceId);
      assert(sourceLine,'Each projected physical unit belongs to its signed line');
      assert.equal(row.pickupTime,sourceLine.pickupTime??paid.pickupTime);
      assert.equal(row.returnTime,sourceLine.returnTime??paid.returnTime);
    }
    assert.equal(pendingProjection.physicalReservations.filter(row=>row.rmv2ItemId===lens.rmv2ItemId).length,1,'The substitute is projected once');
    assert.equal(pendingProjection.physicalReservations.filter(row=>row.rmv2ItemId===original.rmv2ItemId).length,1,'Only the unchanged duplicate retains the original component');
    assert.equal(await checkout.stripeWebhook.handler(fullCtx,{body:event,sig}),true);
    await db.patch(saved._id,{diditSessionId:`didit-fixture-${replacementIndex}`});
    const didit=load('convex/didit.ts'), timestamp=Math.floor(Date.now()/1000);
    const verificationEvent={event_id:`didit-replacement-fixture-${replacementIndex}`,webhook_type:'status.updated',timestamp,created_at:timestamp,application_id:'fixture',environment:'sandbox',workflow_id:'fixture',session_id:`didit-fixture-${replacementIndex}`,vendor_data:`dbc-booking-${saved._id}`,status:'Approved',decision:{status:'Approved',id_verifications:[{status:'Approved',full_name:'Example Renter',date_of_birth:'1990-01-01'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}],decision_trace:{decided_at:new Date(timestamp*1000).toISOString()}}};
    const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const signature=require('node:crypto').createHmac('sha256','fixture').update(JSON.stringify(canonical(verificationEvent))).digest('hex');
    const diditCtx={...fullCtx,runMutation:async(ref,args)=>ref==='bookings.setDiditResult'?bookings.setDiditResult.handler(fullCtx,args):fullCtx.runMutation(ref,args)};
    assert.equal(await didit.webhook.handler(diditCtx,{body:JSON.stringify(verificationEvent),signature,timestamp:String(timestamp)}),true);
    assert.equal((await db.get(saved._id)).idVerifyStatus,'verified');
    await assert.rejects(checkout.stripeWebhook.handler(fullCtx,{body:event,sig}), /original replacement stock claim needs reconciliation/i,
      'A card receipt and Didit approval cannot confirm a substitute without its executed Manager claim');
    const verified = await db.get(saved._id);
    assert.equal(verified.status,'pending_verification');
    assert.equal(verified.idVerifyStatus,'verified');
    const pending=await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',saved._id)).collect();
    assert.equal(pending.length,4);
    assert.ok(pending.every(hold=>hold.status==='hold' && hold.holdExpiresAt===undefined));
    assert.deepEqual(projectedRows(await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler(fullCtx,{bookingId:saved._id})),expectedRows,'The push query preserves the paid physical allocation while Manager reconciliation is needed');
    await assert.rejects(checkout.stripeWebhook.handler(fullCtx,{body:event,sig}), /original replacement stock claim needs reconciliation/i);
    assert.equal((await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',saved._id)).collect()).length,4,'Webhook replay never duplicates inventory');
    const conflict = put('reservations', { inventoryUnitId: original._id, start: shiftedChanged.start, end: shiftedChanged.end, qty: 2, status: 'confirmed', source: 'site' });
    await assert.rejects(calculateRentalPrice(ctx, pricedInput), /basket stock changed/i, 'The original copy cannot borrow the replacement allocation');
    await db.patch(conflict._id, { status: 'cancelled' });
  }
  global.fetch = originalFetch;
  delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
  await db.patch(listing._id, { stockMappingStatus: 'incomplete', depositAmount: 9999,
    components: [{ inventoryUnitId: body._id, qty: 1 }], componentReplacementEvidence: { version: 1, checkoutAvailable: false, reviewedSubstitutions: [rule] } });
  await db.patch(lens._id, { replacementCost: 2100 });
  await assert.rejects(calculateRentalPrice(ctx, input), /inventory has changed/i);
  console.log("PASS internal replacement pricing: server quote, effective security value, Encore and stale-stock gate");
  if (stripe) console.log("PASS actual hosted Stripe sandbox component replacement payment and local booking, verification and stock replay");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { db, load, put, setMock } = require("./lib/rentalTestHarness.cjs");
// This suite's initial fixture intentionally exercises the historical base
// policy. Later it explicitly switches to the current immediate-claim policy.
for (const key of ["REFUNDABLE_DEPOSIT_POLICY_ENABLED", "ASSESSMENT_SECURITY_POLICY_ENABLED", "CANCELLATION_PROTECTION_POLICY_ENABLED", "CARD_HOLD_SECURITY_POLICY_ENABLED", "SETUP_INTENT_SECURITY_POLICY_ENABLED"]) delete process.env[key];
process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = "false";
let stockAvailable = true;
let tokenAccount = null;
let resolvedNames = {original:'Original lens',replacement:'Replacement lens'};
const allocation = { version:'component-allocation-v1', priceAdjustmentPence: 0, replacementValuePence: 10000, weightGrams:800, originalUnitId:'old', replacementUnitId:'new', extensionAdjustmentPence:Array.from({length:30},(_,index)=>(index+1)*125) };
const demands = [{inventoryUnitId:'inventory_units-new',qty:1}];
put('inventory_units',{_id:'inventory_units-new',name:'Replacement lens',replacementCost:100,quantityOwned:1,active:true});
put('listings',{_id:'listings-kit',title:'Kit',depositAmount:5000,active:true});
setMock("./componentReplacementPreview", { resolveReplacementStock: async () => ({ kitStockAvailable: stockAvailable, providedBasketStockAvailable: stockAvailable, basePricePence: 1000, allocation, componentNames:resolvedNames, physicalDemands: demands, deliverySpec: null }) });
const catalogRow = { title: "Kit", total: 10, deposit: 100, dailyRate: 10, weekendSaving: 0 };
setMock("./lib/catalogPricing", { repriceRentalLines: async (_ctx, items) => items.map(() => catalogRow) });
const state = load("convex/componentReplacementQuoteState.ts");
let lastPricingInput, checkoutPriceFixture, lastIssueArgs;
setMock("./lib/rentalPrice", {
  ...load("convex/lib/rentalPrice.ts"),
  calculateRentalPrice: async (_ctx, input) => { lastPricingInput = input; return input.price ?? checkoutPriceFixture; },
  normalizeCheckoutRentalTimes: (input) => input,
});
const action = load("convex/componentReplacementQuote.ts");
const { createPending } = load("convex/bookings.ts");
const ctx = { runMutation: async (ref, args) => {
  if(ref==='componentReplacementQuoteState.issue'){lastIssueArgs=structuredClone(args);return state.issue.handler({ db }, args);}
  if(ref==='componentReplacementQuoteState.acceptOffer')return state.acceptOffer.handler({ db }, args);
  throw Error(`Unexpected mutation ${ref}`);
}, runQuery: async(ref,args)=>ref==='componentReplacementPreview.resolveOption' ? {originalMasterItemId:'old',replacementMasterItemId:'new'} : ref==='componentReplacementQuoteState.checkoutProof' ? state.checkoutProof.handler({db},args) : ref==='componentReplacementQuoteState.checkoutPricingContext' ? state.checkoutPricingContext.handler({db},args) : tokenAccount };
const requestId = "replacement-request-0001";
const guestCapability = "ab".repeat(32);
const security = load("shared/rentalSecurity.ts");
const futureDay = Math.floor(Date.now() / 86400000) * 86400000 + 30 * 86400000;
const input = { items: [{ listingId: "listings-kit", start: futureDay, end: futureDay, qty: 1, componentReplacementOptionId: 'a'.repeat(64) }], price: { items: [{ total: 10, resolvedComponentAllocation: allocation, resolvedPhysicalDemands: [] }], replacementSum: 100, savedCardLimit: security.cardLimitForPolicy(security.SECURITY_POLICY_VERSION, 100), securityPolicyVersion: security.SECURITY_POLICY_VERSION, componentReplacementPricingEvidence: { fingerprint: "canonical quote" }, componentReplacementCreditBalances: { refundPence: 0, earnedPence: 0 }, componentReplacementMembershipFingerprint: "null", acct: null } };
input.fulfilment='pickup';input.pickupTime='09:00';input.returnTime='17:00';input.customer={email:'renter@example.invalid',name:'Example Renter',billingAddress:'123 Fixture Street, London SW1A 1AA',billingPostcode:'SW1A 1AA',phone:'+44 7700 900123'};Object.assign(input.price,{customerEmail:'renter@example.invalid',subtotal:10,totalReduction:0,deliveryFee:0,sameDayFee:0,membershipFee:0,creditApplied:0,depositAmount:0,depositHoldAmount:0,protection:'verify',combinedTotalDue:10});Object.assign(input.price.items[0],{listingId:'listings-kit',title:'Kit',start:futureDay,end:futureDay,qty:1,resolvedPhysicalDemands:demands,resolvedComponentNames:{original:'Original lens',replacement:'Replacement lens'}});
Object.assign(input.price,{pricingVersion:'funding-v1',benefitKind:'none',refundCreditApplied:0,earnedCreditApplied:0,membershipCreditApplied:0,membershipSignupOfferSaving:0,weekendSaving:0,loyaltySaving:0,quotedDeliveryFee:0});
input.price.componentReplacementCatalogFingerprint = load("shared/componentReplacementStockFingerprint.ts").replacementCatalogFingerprint([{ listingId: "listings-kit", start: futureDay, end: futureDay }], [catalogRow]);
(async () => {
  for (const changes of [{qty: 2}, {qty: 0}, {start: 1.5}, {end: futureDay - 1}])
    await assert.rejects(action.issue.handler(ctx, {input: {...input, items: [{...input.items[0], ...changes}]}, requestId, guestCapability}), /one item with valid dates/i, 'A quote must not offer lines that checkout cannot accept');
  for(const phone of [undefined,'','123456','++44 7700 900123'])
    await assert.rejects(action.issue.handler(ctx,{input:{...input,customer:{...input.customer,phone}},requestId,guestCapability}),/valid phone/i,'Invalid phone is rejected before issuing an offer');
  for(const billingPostcode of [undefined,'','SW1A 2AA'])
    await assert.rejects(action.issue.handler(ctx,{input:{...input,customer:{...input.customer,billingPostcode}},requestId,guestCapability}),/billing postcode/i,'A mismatched or absent billing postcode cannot be accepted');
  await assert.rejects(action.issue.handler(ctx,{input:{...input,selectedMembership:{tier:'pro',intro:'trial',termsVersion:'old'}},requestId,guestCapability}),/membership terms/i);
  const first = await action.issue.handler(ctx, { input, requestId, guestCapability });
  const opaqueCtx={...ctx,runQuery:async(ref,args)=>{assert.equal(ref,'componentReplacementPreview.resolveOption');assert.deepEqual(args,{listingId:'listings-kit',optionId:'a'.repeat(64)});return {originalMasterItemId:'old',replacementMasterItemId:'new'};}};
  await assert.rejects(action.issue.handler(opaqueCtx,{input:{...input,items:[input.items[0],input.items[0]]},requestId:'multiple-replacements-0001',guestCapability}),/choose one replacement/i,'multiple replacement lines must not be represented as one accepted substitution');
  const opaqueInput={...input,items:[{...input.items[0]}]};
  const opaqueQuote=await action.issue.handler(opaqueCtx,{input:opaqueInput,requestId:'opaque-replacement-0001',guestCapability});
  assert.deepEqual(opaqueQuote.offer,first.offer,'opaque choices must produce the same authoritative reviewed offer');
  for (const rawReplacement of [{ originalMasterItemId:'old',replacementMasterItemId:'new' }, undefined, null]) {
    await assert.rejects(action.issue.handler(opaqueCtx,{input:{...opaqueInput,items:[{...opaqueInput.items[0],componentReplacement:rawReplacement}]},requestId:'opaque-conflict-0001',guestCapability}),/option is invalid/i);
    const {componentReplacementOptionId, ...rawLine} = opaqueInput.items[0];
    await assert.rejects(action.issue.handler(opaqueCtx,{input:{...opaqueInput,items:[{...rawLine,componentReplacement:rawReplacement}]},requestId:'raw-replacement-0001',guestCapability}),/option is invalid/i);
  }
  const repeat = await action.issue.handler(ctx, { input, requestId, guestCapability });
  assert.equal(first.quoteId, repeat.quoteId);
  assert.equal(first.expiresAt, repeat.expiresAt);
  assert.equal(repeat.reused, true);
  assert.equal(first.offer.totalDuePence,1000);assert.equal(first.offer.items[0].title,'Kit');assert(first.offer.documents.some(document=>document.kind==='rental-agreement'));
  assert.equal(first.offer.customerPhone,'+44 7700 900123','The reviewed offer includes the mandatory phone number');
  assert.equal(first.offer.replacementValuePence,10000,'The reviewed offer discloses the equipment value used to calculate the saved-card limit');
  assert.equal(first.offer.priceAdjustmentPence, 0, 'the renter can see the actual component price difference');
  input.price.discountAllocationVersion = 'pickup-order-v1';
  const versioned = await action.issue.handler(ctx, { input, requestId: 'replacement-versioned-0001', guestCapability });
  assert.equal(versioned.offer.funding.discountAllocationVersion, 'pickup-order-v1', 'the reviewed replacement offer binds the new allocation version');
  delete input.price.discountAllocationVersion;
  const saved = structuredClone(await db.get(first.quoteId));
  const consent={quoteId:first.quoteId,guestCapability,presentedOffer:first.offer,accepted:true};
  await db.patch(first.quoteId,{offer:{...first.offer,replacementValuePence:9999}});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...first.offer,replacementValuePence:9999}}),/equipment security value changed/i,'A mismatched equipment value cannot be accepted');
  const {replacementValuePence: _oldValue, ...oldOffer} = first.offer;
  await db.patch(first.quoteId,{offer:oldOffer});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:oldOffer}),/equipment security value changed/i,'Offers issued before value disclosure require a fresh quote');
  await db.patch(first.quoteId,{offer:first.offer});
  for (const inconsistent of [
    {...first.offer,totalDuePence:first.offer.totalDuePence-1},
    {...first.offer,creditPence:100,funding:{...first.offer.funding,refundCreditPence:100}},
    {...first.offer,deliveryPence:100},
    {...first.offer,discountPence:first.offer.subtotalPence+1},
    {...first.offer,securityPaymentPence:100},
    {...first.offer,membershipFeePence:100},
  ]) {
    await db.patch(first.quoteId,{offer:inconsistent});
    await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:inconsistent}),/replacement total needs review/i);
    assert.equal((await db.get(first.quoteId)).acceptedAt,undefined,'Inconsistent funding cannot be accepted');
  }
  await db.patch(first.quoteId,{offer:first.offer});
  for (const incomplete of [
    { ...first.offer, customerName: ' ' },
    { ...first.offer, customerPhone: undefined },
    { ...first.offer, customerPhone: '123' },
    { ...first.offer, billingAddress: '' },
    { ...first.offer, pickupTime: undefined },
    { ...first.offer, returnTime: undefined },
    { ...first.offer, fulfilment: 'delivery', deliveryAddress: '', deliveryPostcode: 'SW1A 1AA' },
    { ...first.offer, fulfilment: 'delivery', deliveryAddress: 'London', deliveryPostcode: '' },
  ]) {
    await db.patch(first.quoteId, { offer: incomplete });
    await assert.rejects(action.acceptOffer.handler(ctx, { ...consent, presentedOffer: incomplete }), /complete the booking details/i);
    assert.equal((await db.get(first.quoteId)).acceptedAt, undefined, 'Incomplete offers must never record customer acceptance');
  }
  await db.patch(first.quoteId, { offer: first.offer });
  for (const [address, postcode] of [
    ['The Grand Building, London WC2N 5EJ', 'SW1A 1AA'],
    ['The Grand Building, London WC2N 5EJ', 'invalid'],
    ['The Grand Building, London', 'WC2N 5EJ'],
    ['1 WC2N5EJ', 'WC2N 5EJ'],
    ['The Grand Building, London WC2N 5EJ', 'WC2N 5EJ extra'],
    ['London WC2N 5EJ or SW1A 1AA', 'WC2N 5EJ'],
  ]) {
    const mismatched = {...first.offer, fulfilment: 'delivery', deliveryAddress: address, deliveryPostcode: postcode};
    await db.patch(first.quoteId, { offer: mismatched });
    await assert.rejects(action.acceptOffer.handler(ctx, {...consent, presentedOffer: mismatched}), /postcode must match/i);
    assert.equal((await db.get(first.quoteId)).acceptedAt, undefined, 'A mismatched delivery postcode must never record acceptance');
  }
  await db.patch(first.quoteId, { offer: first.offer });
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,guestCapability:'cd'.repeat(32)}),/not available/i);
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...first.offer,totalDuePence:1}}),/changed/i);
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...first.offer,priceAdjustmentPence:500}}),/changed/i);
  await db.patch(first.quoteId,{offer:{...first.offer,priceAdjustmentPence:500}});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...first.offer,priceAdjustmentPence:500}}),/replacement price changed/i);
  await db.patch(first.quoteId,{offer:first.offer});
  for (const altered of [
    { ...first.offer, items: first.offer.items.map(item => ({ ...item, totalPence: item.totalPence - 1 })) },
    { ...first.offer, items: first.offer.items.map(item => ({ ...item, title: 'Different kit' })) },
    { ...first.offer, items: first.offer.items.map(item => ({ ...item, quantity: 2 })) },
    { ...first.offer, subtotalPence: first.offer.subtotalPence - 1 },
  ]) {
    await db.patch(first.quoteId, { offer: altered });
    await assert.rejects(action.acceptOffer.handler(ctx, { ...consent, presentedOffer: altered }), /does not match the basket|replacement total needs review/i);
    assert.equal((await db.get(first.quoteId)).acceptedAt, undefined);
  }
  await db.patch(first.quoteId,{offer:first.offer});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...first.offer,documents:[]}}),/changed/i);
  const checkoutRef={quoteId:first.quoteId,guestCapability,requestId:'guest-agreement-attempt-01'};
  await assert.rejects(action.checkoutProof.handler(ctx,checkoutRef),/accept the replacement/i);
  const accepted=await action.acceptOffer.handler(ctx,consent);assert.equal(accepted.reused,false);
  assert.equal((await action.checkoutProof.handler(ctx,checkoutRef)).quoteId,first.quoteId);
  const {componentReplacementOptionId, ...checkoutLine}=input.items[0];
  const checkoutInput={...input,items:[checkoutLine]};
  const repriced=await action.checkoutPricing.handler(ctx,{...checkoutRef,input:checkoutInput});
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,input:{...checkoutInput,customer:{...checkoutInput.customer,billingPostcode:'SW1A 2AA'}}}),/booking details|membership terms/i);
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,input:{...checkoutInput,selectedMembership:{tier:'pro',intro:'trial',termsVersion:load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION}}}),/booking details|membership terms/i);
  assert.equal(repriced.proof.quoteId,first.quoteId,'Checkout reprices the accepted, owner-bound quote');
  assert.deepEqual(lastPricingInput.items[0].componentReplacement,{originalMasterItemId:'old',replacementMasterItemId:'new'},'The replacement comes from the accepted server quote, not the caller');
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,input:{...checkoutInput,items:[{...checkoutLine,start:futureDay+86400000}]} }),/basket changed/i);
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,input:{...checkoutInput,price:{...input.price,componentReplacementPricingEvidence:{fingerprint:'changed'}}}}),/price changed/i);
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,guestCapability:'cd'.repeat(32),input:checkoutInput}),/not available/i);
  await assert.rejects(action.checkoutPricing.handler(ctx,{...checkoutRef,input:{...checkoutInput,items:[{...checkoutLine,componentReplacement:{originalMasterItemId:'other',replacementMasterItemId:'other'}}]}}),/basket is invalid/i);
  await assert.rejects(action.checkoutProof.handler(ctx,{...checkoutRef,guestCapability:'cd'.repeat(32)}),/not available/i);
  await assert.rejects(action.checkoutProof.handler(ctx,{...checkoutRef,token:'valid'}),/one quote ownership/i);
  await db.patch(first.quoteId,{bookingAgreementRequestId:'another-agreement-attempt-01'});
  await assert.rejects(action.checkoutProof.handler(ctx,checkoutRef),/another booking attempt/i);
  await db.patch(first.quoteId,{bookingAgreementRequestId:undefined});
  assert.deepEqual((await db.get(first.quoteId)).acceptedAllocation,{version:'component-allocation-v1',id:String(first.quoteId),replacementValuePence:10000,extensionAdjustmentPence:allocation.extensionAdjustmentPence,components:demands,substitution:{originalName:'Original lens',replacementName:'Replacement lens',priceAdjustmentPence:0,weightGrams:800}},'The accepted physical allocation retains the displayed substitution and verified weight after quote expiry');
  const acceptedAgain=await action.acceptOffer.handler(ctx,consent);assert.equal(acceptedAgain.acceptedAt,accepted.acceptedAt);assert.equal(acceptedAgain.reused,true);
  const acceptedSnapshot=(await db.get(first.quoteId)).acceptedAllocation;
  for(const change of [{originalName:'Other original'},{replacementName:'Other replacement'},{priceAdjustmentPence:1},{weightGrams:801}]){
    await db.patch(first.quoteId,{acceptedAllocation:{...acceptedSnapshot,substitution:{...acceptedSnapshot.substitution,...change}}});
    await assert.rejects(action.acceptOffer.handler(ctx,consent),/allocation changed|offer changed/i,'A replay cannot alter the accepted substitution evidence');
  }
  await db.patch(first.quoteId,{acceptedAllocation:acceptedSnapshot});
  await db.patch(first.quoteId,{acceptedAllocation:{...acceptedSnapshot,replacementValuePence:1}});
  await assert.rejects(action.acceptOffer.handler(ctx,consent),/offer changed/i);
  await db.patch(first.quoteId,{acceptedAllocation:acceptedSnapshot});
  await db.patch('inventory_units-new',{replacementCost:101});
  await assert.rejects(action.acceptOffer.handler(ctx,consent),/security value changed/i);
  await db.patch('inventory_units-new',{replacementCost:100});
  resolvedNames={original:'Original lens',replacement:'Changed lens'};
  await assert.rejects(action.acceptOffer.handler(ctx,consent),/changed/i);
  resolvedNames={original:'Original lens',replacement:'Replacement lens'};
  const proof = { quoteId: first.quoteId, pricingDigest: saved.pricingDigest, guestOwnerDigest: saved.ownerKey.slice("guest:".length) };
  const pending = { agreementRequestId:'guest-agreement-attempt-01', phone:'+44 7700 900123', lineItems:first.offer.items.map(item=>({listingId:item.listingId,title:item.title,start:item.start,end:item.end,qty:item.quantity,lineTotal:item.totalPence/100,dailyRate:catalogRow.dailyRate,lateRateBasis:'unit-v1'})), replacementQuoteProof: proof,pricingVersion:'funding-v1',benefitKind:'none',customerEmail:first.offer.customerEmail,customerName:first.offer.customerName,billingAddress:first.offer.billingAddress,billingPostcode:first.offer.billingPostcode,fulfilment:'pickup',pickupTime:input.pickupTime,returnTime:input.returnTime,securityPolicyVersion:input.price.securityPolicyVersion,protection:'verify',subtotal:10,discount:0,deliveryFee:0,depositAmount:0,depositHoldAmount:0,savedCardLimit:input.price.savedCardLimit,expectedTotalDue:10,expectedCheckoutAmountPence:1000,agreementName:'Example Renter',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementDocs:first.offer.documents.map(({kind,version})=>({kind,version})) };
  const legacyOffer={...first.offer,customerPhone:'0000000000'};
  const savedQuote=structuredClone(await db.get(first.quoteId)), savedFingerprint=savedQuote.acceptedOfferFingerprint;
  await db.patch(first.quoteId,{offer:legacyOffer,acceptedOfferFingerprint:load('shared/rentalAgreement.ts').agreementRequestFingerprint(legacyOffer)});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:{...legacyOffer,customerPhone:'00012345678'}}),/offer changed/i,'Changed legacy contact cannot reuse acceptance');
  await db.patch(first.quoteId,{acceptedOfferFingerprint:'invalid'});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:legacyOffer}),/booking details|offer changed/i,'Unproven legacy acceptance is not grandfathered');
  await db.patch(first.quoteId,{acceptedOfferFingerprint:load('shared/rentalAgreement.ts').agreementRequestFingerprint(legacyOffer),acceptedAt:undefined});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:legacyOffer}),/booking details/i,'A new acceptance cannot grandfather an invalid phone');
  await db.patch(first.quoteId,{acceptedAt:savedQuote.acceptedAt});
  const legacyChecks=[];
  for (const check of [()=>action.acceptOffer.handler(ctx,{...consent,presentedOffer:legacyOffer}),
    ()=>state.authorizeAcceptedReplacementForBooking({db},proof,{...pending,phone:legacyOffer.customerPhone})]) {
    try { legacyChecks.push({status:'fulfilled',value:await check()}); } catch (reason) { legacyChecks.push({status:'rejected',reason}); }
  }
  assert.deepEqual(legacyChecks.map(check=>check.status),['fulfilled','fulfilled'],'Both accepted-offer replay and booking authorization must preserve the identical legacy offer');
  assert.equal(legacyChecks[0].value.reused,true,'An unchanged previously accepted legacy offer remains replayable');
  await db.patch(first.quoteId,{offer:first.offer,acceptedOfferFingerprint:savedFingerprint});
  await assert.rejects(createPending.handler({db},{...pending,billingPostcode:'SW1A 2AA'}),/differs from the accepted replacement offer/i);
  const deliveryOffer={...first.offer,fulfilment:'delivery',deliveryAddress:'The Grand Building, London WC2N 5EJ',deliveryPostcode:'WC2N 5EJ',documents:[...first.offer.documents,{kind:'delivery-disclaimer',version:load('shared/rentalAgreement.ts').DELIVERY_TERMS_VERSION,title:'Delivery arrangements'}]};
  const {_id,_creationTime,createdAt,expiresAt,...issueArgs}=saved;
  await assert.rejects(state.issue.handler({db},{...issueArgs,requestId:'invalid-documents-issue-0001',pricedAt:createdAt,offer:{...first.offer,documents:[]}}),/rental agreements changed/i,'An offer with missing agreement documents must not be issued');
  const inconsistentTotal={...first.offer,totalDuePence:first.offer.totalDuePence+1};
  await assert.rejects(state.issue.handler({db},{...issueArgs,requestId:'invalid-total-issue-0001',pricedAt:createdAt,offer:inconsistentTotal}),/replacement total needs review/i,'Issuance rejects an inconsistent total');
  const fingerprintOffer=load('shared/rentalAgreement.ts').agreementRequestFingerprint;
  await db.patch(first.quoteId,{offer:inconsistentTotal,acceptedOfferFingerprint:fingerprintOffer(inconsistentTotal)});
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending),/replacement total needs review/i,'Booking authorization rejects an inconsistent total even if stored acceptance matches');
  await db.patch(first.quoteId,{offer:first.offer,acceptedOfferFingerprint:fingerprintOffer(first.offer)});
  for (const offer of [
    {...first.offer, customerName:''},
    {...deliveryOffer, deliveryPostcode:'SW1A 1AA'},
    {...deliveryOffer, deliveryAddress:'1 WC2N5EJ'},
    {...deliveryOffer, deliveryPostcode:'WC2N 5EJ extra'},
    {...deliveryOffer, deliveryAddress:'London WC2N 5EJ or SW1A 1AA'},
  ]) await assert.rejects(state.issue.handler({db},{...issueArgs,requestId:'invalid-delivery-issue-0001',pricedAt:createdAt,offer}), /complete the booking details|postcode must match/i);
  await assert.rejects(state.issue.handler({db},{...issueArgs,requestId:'delivery-missing-settings-0001',pricedAt:createdAt,offer:deliveryOffer}),/delivery pricing needs review/i,'A delivery offer cannot be issued without evidence of the delivery pricing settings');
  await db.patch(first.quoteId,{offer:deliveryOffer});
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:deliveryOffer}),/delivery pricing needs review/i,'A legacy delivery quote without pricing evidence cannot be accepted');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending),/delivery pricing needs review/i,'A legacy delivery quote without pricing evidence cannot authorize a booking');
  await db.patch(first.quoteId,{offer:first.offer});
  const originalPolicyFlag = process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
  await db.patch(first.quoteId, {securityPolicyVersion:security.ASSESSMENT_SECURITY_POLICY_VERSION, offer:{...first.offer, securityPolicyVersion:security.ASSESSMENT_SECURITY_POLICY_VERSION, cancellationProtectionEnabled:false}});
  process.env.CANCELLATION_PROTECTION_POLICY_ENABLED = 'true';
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending),/rental agreements changed/i);
  await assert.rejects(action.acceptOffer.handler(ctx,{...consent,presentedOffer:(await db.get(first.quoteId)).offer}),/rental agreements changed/i);
  if (originalPolicyFlag === undefined) delete process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
  else process.env.CANCELLATION_PROTECTION_POLICY_ENABLED = originalPolicyFlag;
  await db.patch(first.quoteId, {securityPolicyVersion:input.price.securityPolicyVersion, offer:first.offer});
  const originalSetupPolicyFlag = process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
  try {
    process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = 'true';
    await assert.rejects(action.acceptOffer.handler(ctx,consent),/security policy changed/i,'A previously presented offer cannot be accepted after the security policy changes');
    await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending),/security policy changed/i,'A previously accepted offer cannot authorise a booking after the security policy changes');
    await assert.rejects(state.issue.handler({db},{...issueArgs,requestId:'old-policy-issue-0001',pricedAt:createdAt}),/security policy changed/i,'An outdated price cannot issue a replacement offer');
  } finally {
    if (originalSetupPolicyFlag === undefined) delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
    else process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = originalSetupPolicyFlag;
  }
  await db.patch(first.quoteId, {offer:{...first.offer, documents:[]}});
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending),/rental agreements changed/i);
  await db.patch(first.quoteId, {offer:first.offer});
  const transaction={db}, exposure=load('convex/lib/rentalExposure.ts');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,phone:'+44 7700 900124'}),/differs from the accepted replacement offer/i,'A changed phone requires a fresh accepted offer');
  for (const changed of [
    {customerName:'Another Renter'}, {billingAddress:'Another billing address, London'},
    {pickupTime:'10:00'}, {returnTime:'18:00'},
    {lineItems:pending.lineItems.map(line=>({...line,title:'Another kit'}))},
  ]) await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,...changed}),/differs from the accepted replacement offer/i,'Changed renter, rental times or items require a fresh offer');
  for (const changed of [{securityHoldConsent:false}, {laterChargeConsent:false}, {agreementName:''}])
    await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,...changed}),/agreement|consent|sign/i,'A quote alone cannot replace current agreement consent');
  for(const invalidAcceptedAt of [createdAt-1,Date.now()+60_000,1.5,-1]) {
    await db.patch(first.quoteId,{acceptedAt:invalidAcceptedAt});
    await assert.rejects(action.acceptOffer.handler(ctx,consent),/acceptance.*review/i,'An inconsistent consent timestamp cannot be replayed');
    await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,pending),/acceptance.*review/i,'An inconsistent consent timestamp cannot authorize a booking');
  }
  await db.patch(first.quoteId,{acceptedAt:accepted.acceptedAt});
  for(const changed of [{subtotal:10.001},{expectedTotalDue:10.001},{lineItems:pending.lineItems.map(line=>({...line,lineTotal:line.lineTotal+0.001}))}])
    await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,...changed}),/differs from the accepted replacement offer/i,'A fractional-penny booking must not round into the accepted price');
  const capability=await state.authorizeAcceptedReplacementForBooking(transaction,proof,pending);
  await state.authorizeAcceptedReplacementForBooking(transaction,proof,pending);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,agreementRequestId:'another-agreement-attempt-01'}),/linked to another booking attempt/i,'A guest cannot reuse one accepted offer for multiple bookings');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking(transaction,proof,{...pending,agreementRequestId:undefined}),/booking attempt/i);
  const draft={customerEmail:pending.customerEmail,status:'pending_payment',lineItems:pending.lineItems};
  const allocations=load('convex/lib/bookingComponentAllocation.ts');
  const materialized=allocations.materializeTransactionComponentAllocation(transaction,capability,draft.lineItems);
  assert.deepEqual(materialized[0].physicalAllocation,acceptedSnapshot,'the validated physical allocation becomes the booking snapshot');
  const prepared=allocations.prepareReplacementBookingLines(transaction,capability,draft.lineItems);
  assert.match(prepared[0].lineInstanceId,/^[0-9a-f-]{36}$/,'the persistable replacement receives its own server-generated line identity');
  assert.deepEqual(prepared[0].physicalAllocation,acceptedSnapshot,'the identified booking line retains the accepted allocation');
  put('bookings',{_id:'bookings-prepared-allocation',lineItems:prepared});
  assert.deepEqual(await allocations.storedBookingComponents(transaction,prepared[0],'bookings-prepared-allocation'),demands,'the prepared snapshot is readable by stock operations');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...prepared[0],lineInstanceId:'00000000-0000-4000-8000-000000000000'},'bookings-prepared-allocation'),/needs review/i,'a different line cannot reuse the accepted allocation');
  assert.throws(()=>allocations.prepareReplacementBookingLines(transaction,capability,[{...draft.lineItems[0],qty:2}]),/booking line changed/i,'changed input cannot be prepared for persistence');
  const {assertSignedSubstitutionEvidence}=load('shared/rentalAgreement.ts');
  const signed={particulars:{lineItems:structuredClone(materialized)}};
  assert.doesNotThrow(()=>assertSignedSubstitutionEvidence(materialized,signed),'The signed snapshot retains the accepted physical substitution');
  assert.throws(()=>assertSignedSubstitutionEvidence(materialized,{particulars:{lineItems:draft.lineItems}}),/substitution.*agreement/i,'A signed agreement without the offered substitution cannot authorize release');
  const alteredSigned=structuredClone(signed);alteredSigned.particulars.lineItems[0].physicalAllocation.substitution.replacementName='Another lens';
  assert.throws(()=>assertSignedSubstitutionEvidence(materialized,alteredSigned),/substitution.*agreement/i,'A changed substitution cannot authorize release');
  const strippedMetadata=structuredClone(materialized);delete strippedMetadata[0].physicalAllocation.substitution;
  assert.throws(()=>assertSignedSubstitutionEvidence(strippedMetadata,signed),/substitution.*agreement/i,'Removing retained substitution details cannot bypass signed evidence');
  assert.throws(()=>assertSignedSubstitutionEvidence(draft.lineItems,signed),/substitution.*agreement/i,'Removing the allocation cannot turn a substituted line into a legacy item');
  const signedIdentified=structuredClone(signed);signedIdentified.particulars.lineItems[0].lineInstanceId='original-line';
  assert.doesNotThrow(()=>assertSignedSubstitutionEvidence([{...materialized[0],lineInstanceId:'original-line'}],signedIdentified),'The unchanged signed quantity remains releasable');
  assert.throws(()=>assertSignedSubstitutionEvidence(materialized,signedIdentified),/substitution.*agreement/i,'Removing the current line identity cannot impersonate the signed line');
  const forgedIdentity=structuredClone(draft.lineItems);forgedIdentity[0].lineInstanceId='different-line';
  assert.throws(()=>assertSignedSubstitutionEvidence(forgedIdentity,signedIdentified),/substitution.*agreement/i,'Changing line identity cannot hide the original substitution');
  assert.throws(()=>assertSignedSubstitutionEvidence([{...materialized[0],lineInstanceId:'original-line',qty:materialized[0].qty+1}],signedIdentified),/substitution.*agreement/i,'An increased kit quantity cannot reuse the original signed substitution');
  assert.throws(()=>assertSignedSubstitutionEvidence([],signedIdentified),/substitution.*agreement/i,'Disappearance alone is not proof of removal');
  assert.doesNotThrow(()=>assertSignedSubstitutionEvidence([],signedIdentified,['original-line']),'A server-retired line identity proves the original line was removed');
  assert.throws(()=>assertSignedSubstitutionEvidence([],signed),/substitution.*agreement/i,'Legacy signed substitutions without line identity cannot prove removal');
  assert.equal(draft.lineItems[0].physicalAllocation,undefined,'materialization must not mutate checkout input');
  materialized[0].physicalAllocation.components[0].qty=99;
  assert.equal(allocations.materializeTransactionComponentAllocation(transaction,capability,draft.lineItems)[0].physicalAllocation.components[0].qty,1,'persisted snapshots cannot mutate the transaction capability');
  allocations.transactionComponentAllocation(transaction,capability,0,draft.lineItems[0]).components[0].qty=99;
  assert.equal(allocations.transactionComponentAllocation(transaction,capability,0,draft.lineItems[0]).components[0].qty,1,'exposure calculations cannot mutate the accepted allocation');
  assert.throws(()=>allocations.materializeTransactionComponentAllocation({db},capability,draft.lineItems),/invalid transaction component allocation/i);
  assert.throws(()=>allocations.materializeTransactionComponentAllocation(transaction,capability,[{...draft.lineItems[0],qty:2}]),/booking line changed/i);
  assert.throws(()=>allocations.materializeTransactionComponentAllocation(transaction,capability,[{...draft.lineItems[0],physicalAllocation:acceptedSnapshot}]),/invalid transaction component allocation/i);
  assert.throws(()=>allocations.materializeTransactionComponentAllocation(transaction,capability,[draft.lineItems[0],{listingId:'listings-other',physicalAllocation:acceptedSnapshot}]),/invalid transaction component allocation/i,'other basket lines cannot inject physical allocations');
  const twoLines=[draft.lineItems[0],{listingId:'listings-other',qty:1,start:1,end:1,lineTotal:4}];
  for (const invalidAllocation of [
    null,
    {...acceptedSnapshot, replacementValuePence: 0},
    {...acceptedSnapshot, components: []},
    {...acceptedSnapshot, components: [null]},
    {...acceptedSnapshot, components: [{inventoryUnitId:{},qty:1}]},
    {...acceptedSnapshot, components: [{inventoryUnitId:'inventory_units-a',qty:0}]},
    {...acceptedSnapshot, components: [{inventoryUnitId:'inventory_units-a',qty:1},{inventoryUnitId:'inventory_units-a',qty:1}]},
    {...acceptedSnapshot, extensionAdjustmentPence: [1]},
    {...acceptedSnapshot, substitution:{...acceptedSnapshot.substitution,weightGrams:0}},
    {...acceptedSnapshot, substitution:{...acceptedSnapshot.substitution,originalName:''}},
  ]) assert.throws(()=>allocations.issueTransactionComponentAllocation(transaction,0,twoLines,invalidAllocation),/invalid transaction component allocation/i,'malformed allocation cannot authorize stock or security value');
  const {substitution,...legacyAllocation}=acceptedSnapshot;
  assert(allocations.issueTransactionComponentAllocation(transaction,0,twoLines,legacyAllocation),'Previously saved allocations remain readable without the new snapshot metadata');
  const basketCapability=allocations.issueTransactionComponentAllocation(transaction,0,twoLines,acceptedSnapshot);
  assert.equal(allocations.transactionComponentAllocation(transaction,basketCapability,1,twoLines[1]),null);
  const sameListingLines=[draft.lineItems[0],{...draft.lineItems[0]}];
  const sameListingCapability=allocations.issueTransactionComponentAllocation(transaction,0,sameListingLines,acceptedSnapshot);
  const sameListingDraft={status:'pending_payment',lineItems:sameListingLines};
  assert.equal(await exposure.totalReplacementValuePence(transaction,sameListingDraft,sameListingLines,sameListingCapability),510000,'security preflight values each identical listing line separately: the supplied substitute plus the original kit');
  await assert.rejects(exposure.totalReplacementValuePence(transaction,sameListingDraft,[sameListingLines[0],{...sameListingLines[1],qty:2}],sameListingCapability),/booking line changed/i,'a changed duplicate cannot borrow the original quote allocation');
  assert.throws(()=>allocations.transactionComponentAllocation(transaction,basketCapability,1,{...twoLines[1],lineTotal:1}),/booking line changed/i,'all basket lines are tied to the offer');
  assert.throws(()=>allocations.materializeTransactionComponentAllocation(transaction,basketCapability,[twoLines[0],{...twoLines[1],lineTotal:1}]),/booking line changed/i);
  assert.throws(()=>allocations.materializeTransactionComponentAllocation(transaction,basketCapability,[twoLines[0]]),/invalid transaction component allocation/i);
  const savedLines=allocations.materializeTransactionComponentAllocation(transaction,capability,draft.lineItems);
  put('bookings',{_id:'bookings-allocation-snapshot',lineItems:savedLines});
  assert.deepEqual(await allocations.storedBookingComponents(transaction,savedLines[0],'bookings-allocation-snapshot'),demands,'stock operations read the exact confirmed component allocation');
  const {physicalAllocation:omitted,...strippedLine}=savedLines[0];
  await assert.rejects(allocations.storedBookingComponents(transaction,strippedLine,'bookings-allocation-snapshot'),/needs review/i,'missing allocation cannot fall back to the original listing stock');
  const ordinarySameListing = {...strippedLine, start: strippedLine.start + 86400000, end: strippedLine.end + 86400000};
  put('bookings',{_id:'bookings-ambiguous-same-listing',lineItems:[savedLines[0],ordinarySameListing]});
  await assert.rejects(allocations.storedBookingComponents(transaction,ordinarySameListing,'bookings-ambiguous-same-listing'),/needs review/i,'without stable line identities even a different period must fail closed rather than misidentify substituted inventory');
  await assert.rejects(allocations.storedBookingComponents(transaction,savedLines[0],'bookings-ambiguous-same-listing'),/needs review/i,'legacy allocated lines also cannot be distinguished from a same-listing line');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...ordinarySameListing,physicalAllocation:acceptedSnapshot},'bookings-ambiguous-same-listing'),/needs review/i,'copying a legacy allocation cannot impersonate the saved line');
  await assert.rejects(exposure.valueIntervals(transaction,{_id:'bookings-ambiguous-same-listing',lineItems:[savedLines[0],ordinarySameListing]}),/needs review/i,'whole-booking exposure also fails closed for ambiguous legacy allocations');
  put('bookings',{_id:'bookings-ambiguous-quantity',lineItems:[savedLines[0],{...ordinarySameListing,qty:2}]});
  await assert.rejects(allocations.storedBookingComponents(transaction,savedLines[0],'bookings-ambiguous-quantity'),/needs review/i,'a legacy duplicate with another quantity is still ambiguous');
  const identified = load('convex/lib/bookingLineIdentity.ts').identifyNewBookingLines([savedLines[0], ordinarySameListing]);
  put('bookings',{_id:'bookings-mixed-line-identity',lineItems:[savedLines[0],identified[1]]});
  await assert.rejects(allocations.storedBookingComponents(transaction,savedLines[0],'bookings-mixed-line-identity'),/needs review/i,'an identified sibling does not establish provenance for a legacy allocation');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...identified[1],lineInstanceId:undefined,physicalAllocation:acceptedSnapshot},'bookings-mixed-line-identity'),/needs review/i,'removing a sibling identity cannot impersonate a legacy allocation');
  put('bookings',{_id:'bookings-identified-same-listing',lineItems:identified});
  const identifiedBooking = {_id:'bookings-identified-same-listing',lineItems:identified};
  const identifiedValues = await exposure.valueIntervals(transaction,identifiedBooking);
  assert.deepEqual(identifiedValues.map(row=>row.valuePence),[10000,500000], 'exposure values the substituted and ordinary kit separately');
  assert.deepEqual((await exposure.valueIntervals(transaction,identifiedBooking,[identified[1]])).map(row=>row.valuePence),[500000], 'date-scoped exposure accepts the proven ordinary line');
  await assert.rejects(exposure.valueIntervals(transaction,identifiedBooking,[{...identified[0],physicalAllocation:undefined}]),/needs review/i,'a scoped line cannot disguise the substitution');
  await assert.rejects(allocations.storedBookingComponents(transaction,identified[1],'bookings-identified-same-listing'),/needs review/i,'an identifier alone does not prove an ordinary line was not substituted');
  assert.deepEqual(await allocations.storedBookingComponents(transaction,identified[0],'bookings-identified-same-listing'),demands);
  await assert.rejects(allocations.storedBookingComponents(transaction,{...identified[0],physicalAllocation:undefined},'bookings-identified-same-listing'),/needs review/i,'stripping a replacement allocation cannot use the original stock');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...identified[1],physicalAllocation:identified[0].physicalAllocation},'bookings-identified-same-listing'),/needs review/i,'copying an allocation to another line cannot transfer its identity');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...identified[0],lineInstanceId:identified[1].lineInstanceId,physicalAllocation:undefined},'bookings-identified-same-listing'),/needs review/i,'copying the ordinary identity cannot hide an allocated line');
  put('bookings',{_id:'bookings-duplicate-line-identity',lineItems:[identified[0],{...identified[1],lineInstanceId:identified[0].lineInstanceId}]});
  await assert.rejects(allocations.storedBookingComponents(transaction,identified[1],'bookings-duplicate-line-identity'),/identities need review/i);
  const copiedOrdinary = {...identified[1], start: identified[1].start + 86400000, end: identified[1].end + 86400000};
  await assert.rejects(exposure.valueIntervals(transaction,{_id:'bookings-identified-same-listing',lineItems:identified},[identified[1],copiedOrdinary]),/identities need review/i,'candidate exposure cannot reuse one ordinary line identity');
  const candidateInventory = load('convex/lib/rentalInventory.ts');
  await assert.rejects(candidateInventory.rentalInventoryDemands(transaction,[identified[1],copiedOrdinary],undefined,'bookings-identified-same-listing'),/identities need review/i,'candidate inventory cannot reuse one ordinary line identity');
  const kitBeforeInventoryCheck = await db.get('listings-kit');
  await db.patch('listings-kit',{components:[{inventoryUnitId:'inventory_units-original',qty:2}]});
  const mixedDemands = await candidateInventory.rentalInventoryDemands(transaction,identified,undefined,'bookings-identified-same-listing');
  assert.deepEqual(mixedDemands.map(row=>[row.inventoryUnitId,row.qty]),[['inventory_units-new',1],['inventory_units-original',2]],'a complete identified booking checks each physical kit against its own stock');
  put('inventory_units',{_id:'inventory_units-original',name:'Original kit',quantityOwned:2,active:true});
  for (const replacementIndex of [0, 1]) {
    const lines = allocations.prepareReplacementBookingLines(transaction,
      allocations.issueTransactionComponentAllocation(transaction,replacementIndex,sameListingLines,acceptedSnapshot),sameListingLines);
    const bookingId = `bookings-overlap-duplicate-${replacementIndex}`;
    put('bookings',{_id:bookingId,status:'pending_payment',lineItems:lines});
    const actual = await candidateInventory.rentalInventoryDemands(transaction,lines,undefined,bookingId);
    assert.deepEqual(actual.map(row=>[row.inventoryUnitId,row.qty]),replacementIndex === 0
      ? [['inventory_units-new',1],['inventory_units-original',2]]
      : [['inventory_units-original',2],['inventory_units-new',1]],
    'same-day identical kit lines retain their own allocation in either order');
    await candidateInventory.assertPhysicalRentalInventory(transaction,actual,bookingId);
    await db.patch('inventory_units-original',{quantityOwned:1});
    await assert.rejects(candidateInventory.assertPhysicalRentalInventory(transaction,actual,bookingId),/reserved|capacity/i,
      'the original kit must have enough capacity even when the other line is substituted');
    await db.patch('inventory_units-original',{quantityOwned:2});
    await db.patch('inventory_units-new',{quantityOwned:0});
    await assert.rejects(candidateInventory.assertPhysicalRentalInventory(transaction,actual,bookingId),/reserved|capacity|unavailable/i,
      'the substitute must have its own capacity in either line order');
    await db.patch('inventory_units-new',{quantityOwned:1});
  }
  const mutableLines = structuredClone(identified);
  const completeReader = allocations.createBookingAllocationReader(transaction,'bookings-identified-same-listing');
  await allocations.authorizeCompleteAllocationLines(transaction,'bookings-identified-same-listing',completeReader,mutableLines);
  mutableLines[0].physicalAllocation.components[0].qty = 2;
  await assert.rejects(allocations.storedBookingComponents(transaction,mutableLines[1],'bookings-identified-same-listing',completeReader),/needs review/i,'changing another line after the complete-basket check invalidates the proof');
  for (const invalid of [
    [identified[1]],
    [{...identified[0],physicalAllocation:undefined},identified[1]],
    [{...identified[0],lineInstanceId:identified[1].lineInstanceId},identified[1]],
    [{...identified[0],physicalAllocation:{...identified[0].physicalAllocation,components:[{inventoryUnitId:'inventory_units-original',qty:1}]}},identified[1]],
  ]) await assert.rejects(candidateInventory.rentalInventoryDemands(transaction,invalid,undefined,'bookings-identified-same-listing'),/needs? review/i,'incomplete or forged mixed allocations cannot fall back to original stock');
  await db.patch('listings-kit',{components:kitBeforeInventoryCheck.components});
  await assert.rejects(allocations.storedBookingComponents(transaction,strippedLine,'bookings-missing'),/needs review/i,'a missing booking cannot authorize fallback to listing stock');
  put('bookings',{_id:'bookings-malformed-allocation'});
  await assert.rejects(allocations.storedBookingComponents(transaction,strippedLine,'bookings-malformed-allocation'),/needs review/i,'a malformed booking cannot authorize fallback to listing stock');
  await assert.rejects(exposure.valueIntervals(transaction,{_id:'bookings-allocation-snapshot',lineItems:[strippedLine]}),/needs review/i,'missing allocation cannot fall back to the original listing value');
  let bookingReads=0;
  const countedContext={db:{...db,get:async id=>{if(id==='bookings-allocation-snapshot')bookingReads++;return db.get(id);}}};
  const reader=allocations.createBookingAllocationReader(countedContext,'bookings-allocation-snapshot');
  await Promise.all(Array.from({length:8},()=>allocations.storedBookingComponents(countedContext,savedLines[0],'bookings-allocation-snapshot',reader)));
  assert.equal(bookingReads,1,'one stock check reads a booking once, even with concurrent lines');
  await assert.rejects(allocations.storedBookingComponents(countedContext,strippedLine,'bookings-allocation-snapshot',reader),/needs review/i,'the cached snapshot retains missing-allocation protection');
  await assert.rejects(allocations.storedBookingComponents(transaction,savedLines[0],'bookings-allocation-snapshot',reader),/invalid booking allocation reader/i);
  await allocations.storedBookingComponents(countedContext,savedLines[0],'bookings-allocation-snapshot',allocations.createBookingAllocationReader(countedContext,'bookings-allocation-snapshot'));
  assert.equal(bookingReads,2,'a later operation must read a fresh snapshot');
  await assert.rejects(exposure.valueIntervals(countedContext,{_id:'bookings-allocation-snapshot',lineItems:[savedLines[0],{...savedLines[0],start:savedLines[0].start+86400000,end:savedLines[0].end+86400000}]}),/needs review/i,'one allocation cannot be copied into a second exposure line');
  const inventory = load('convex/lib/rentalInventory.ts');
  await assert.rejects(inventory.rentalInventoryDemands(transaction,[savedLines[0],{...savedLines[0],start:savedLines[0].start+86400000,end:savedLines[0].end+86400000}],undefined,'bookings-allocation-snapshot'),/needs review/i,'one allocation cannot be copied into a second stock line');
  await assert.rejects(allocations.storedBookingComponents(transaction,{...savedLines[0],physicalAllocation:{...acceptedSnapshot,components:[{inventoryUnitId:'inventory_units-other',qty:1}]}},'bookings-allocation-snapshot'),/needs review/i,'later callers cannot forge stock components');
  assert.equal((await exposure.valueIntervals(transaction,draft))[0].valuePence,500000,'standard kit uses the original listing value');
  assert.equal((await exposure.valueIntervals(transaction,draft,draft.lineItems,capability))[0].valuePence,10000,'the same booking uses only the validated physical substitute value');
  assert.equal((await exposure.replacementValues(transaction,draft,draft.lineItems,capability))[0].unitPence,10000,'security replacement values use the same validated allocation');
  const duplicateListingLines = [draft.lineItems[0], {...draft.lineItems[0]}];
  const duplicateDraft = {...draft,lineItems:duplicateListingLines};
  for (const replacementIndex of [0, 1]) {
    const duplicateCapability = allocations.issueTransactionComponentAllocation(transaction,replacementIndex,duplicateListingLines,acceptedSnapshot);
    await assert.rejects(exposure.replacementValues(transaction,duplicateDraft,duplicateListingLines,duplicateCapability),/matching listings need a team check/i,'a listing-keyed value must not overwrite a different component allocation, regardless of line order');
    const prepared=allocations.prepareReplacementBookingValuation(transaction,duplicateCapability,duplicateListingLines);
    const values=await exposure.replacementValues(transaction,{lineItems:prepared.valuationLines},prepared.valuationLines,prepared.valuationCapability);
    const readValue=load('shared/replacementValueSnapshot.ts').replacementValueForLine;
    assert.equal(readValue(values,prepared.bookingLines[replacementIndex]),10000,'the signed substituted line retains its own security value');
    assert.equal(readValue(values,prepared.bookingLines[1-replacementIndex]),500000,'the ordinary copy retains its own security value');
    assert.equal(prepared.bookingLines[replacementIndex].lineInstanceId,prepared.valuationLines[replacementIndex].lineInstanceId);
    assert.notEqual(prepared.bookingLines[0].lineInstanceId,prepared.bookingLines[1].lineInstanceId);
    assert.deepEqual(prepared.bookingLines[replacementIndex].physicalAllocation,acceptedSnapshot);
    const legal=load('src/lib/legal.ts'), agreement=load('shared/rentalAgreement.ts');
    const signed=agreement.readAgreementSnapshot(agreement.snapshotAgreement({customerName:'Test Renter',customerEmail:'test@example.invalid',billingAddress:'London',agreementName:'Test Renter',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementDocs:legal.agreementsForSecurityPolicy(security.SECURITY_POLICY_VERSION,false).map(({kind,version})=>({kind,version})),securityPolicyVersion:security.SECURITY_POLICY_VERSION,fulfilment:'pickup',pickupTime:'10:00',returnTime:'17:00',lineItems:prepared.bookingLines,agreementReplacementValues:values,subtotal:20,depositAmount:0,deliveryFee:0,currency:'GBP'},100,20,0));
    assert.deepEqual(signed.particulars.replacementValues,values,'the agreement uses the same identities as valuation and the stored booking');
    assert.equal(load('shared/savedCardSecurity.ts').savedCardRentalValue(signed.particulars),5100);
    assert.doesNotThrow(()=>agreement.assertSignedSubstitutionEvidence(prepared.bookingLines,signed));
    await assert.rejects(exposure.replacementValues(transaction,{lineItems:prepared.valuationLines},[prepared.valuationLines[0],{...prepared.valuationLines[1],qty:2}],prepared.valuationCapability),/booking line changed/i,'the identity-aware capability remains bound to each exact line');
  }
  assert.equal((await exposure.replacementValues(transaction,duplicateDraft,duplicateListingLines)).length,1,'matching ordinary listing values remain supported');
  const identifiedDuplicates=load('convex/lib/bookingLineIdentity.ts').identifyNewBookingLines(duplicateListingLines);
  for (const replacementIndex of [0, 1]) {
    const identifiedCapability=allocations.issueTransactionComponentAllocation(transaction,replacementIndex,identifiedDuplicates,acceptedSnapshot);
    const values=await exposure.replacementValues(transaction,{status:'pending_payment',lineItems:identifiedDuplicates},identifiedDuplicates,identifiedCapability);
    assert.equal(values.length,2);
    assert(values.every(row=>row.version==='line-v1'));
    const readValue=load('shared/replacementValueSnapshot.ts').replacementValueForLine;
    assert.equal(readValue(values,identifiedDuplicates[replacementIndex]),10000);
    assert.equal(readValue(values,identifiedDuplicates[1-replacementIndex]),500000);
    assert.equal(load('shared/savedCardSecurity.ts').savedCardRentalValue({lineItems:identifiedDuplicates,replacementValues:values}),5100);
    for (const extra of [{...identifiedDuplicates[0],lineInstanceId:undefined},{...identifiedDuplicates[0],lineInstanceId:'11111111-1111-4111-8111-111111111111'}]) {
      assert.throws(()=>load('shared/savedCardSecurity.ts').savedCardRentalValue({lineItems:[...identifiedDuplicates,extra],replacementValues:values}),/needs review/i,'an addition cannot borrow a differently valued kit line');
    }
    assert.throws(()=>load('shared/savedCardSecurity.ts').savedCardRentalValue({lineItems:identifiedDuplicates,replacementValues:[]}),/needs review/i,'missing snapshots cannot understate the saved-card claim value');
    assert.throws(()=>readValue(values,{...identifiedDuplicates[0],lineInstanceId:undefined}),/needs review/i);
    assert.throws(()=>readValue([...values,values[0]],identifiedDuplicates[0]),/needs review/i);
    assert.throws(()=>readValue([...values,{listingId:'listings-kit',unitPence:100}],identifiedDuplicates[0]),/needs review/i);
    assert.throws(()=>readValue(values.map((row,index)=>index===1?{...row,lineInstanceId:undefined}:row),identifiedDuplicates[0]),/needs review/i);
    const legal=load('src/lib/legal.ts');
    const agreement=load('shared/rentalAgreement.ts');
    const signed=agreement.snapshotAgreement({customerName:'Test Renter',customerEmail:'test@example.invalid',billingAddress:'London',agreementName:'Test Renter',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementDocs:legal.agreementsForSecurityPolicy(security.SECURITY_POLICY_VERSION,false).map(({kind,version})=>({kind,version})),securityPolicyVersion:security.SECURITY_POLICY_VERSION,fulfilment:'pickup',pickupTime:'10:00',returnTime:'17:00',lineItems:identifiedDuplicates,agreementReplacementValues:values,subtotal:20,depositAmount:0,deliveryFee:0,currency:'GBP'},100,20,0);
    const particulars=agreement.readAgreementSnapshot(signed).particulars;
    assert.deepEqual(particulars.replacementValues,values,'the signed agreement retains both line identities and values');
    assert.equal(load('shared/savedCardSecurity.ts').savedCardRentalValue(particulars),5100,'claim validation reads the immutable per-line agreement values');
  }
  await assert.rejects(exposure.valueIntervals(transaction,draft,draft.lineItems,{}),/invalid transaction component allocation/i);
  await assert.rejects(exposure.valueIntervals({db},draft,draft.lineItems,capability),/invalid transaction component allocation/i);
  await assert.rejects(exposure.valueIntervals(transaction,draft,[{...draft.lineItems[0],qty:2}],capability),/booking line changed/i);
  const creditedOffer = { ...first.offer, creditPence: 500, totalDuePence: 500 };
  const offerFingerprint = load('shared/rentalAgreement.ts').agreementRequestFingerprint;
  await db.patch(first.quoteId, { offer: creditedOffer, acceptedOfferFingerprint: offerFingerprint(creditedOffer) });
  const shiftedCredit = { ...pending, expectedTotalDue: 5, expectedCheckoutAmountPence: 500, membershipCreditApplied: 5, benefitKind: 'referral_reward' };
  await assert.rejects(createPending.handler({ db }, shiftedCredit), /funding|credit|benefit/i, 'Changed funding and benefit metadata must be rejected before the release gate');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({ db }, proof, shiftedCredit), /funding|credit|benefit/i, 'An accepted offer must bind individual funding sources and benefits, not only total credit');
  await db.patch(first.quoteId, { offer: first.offer, acceptedOfferFingerprint: offerFingerprint(first.offer) });
  await assert.rejects(createPending.handler({ db }, pending), /substitutions are not available/i);
  for (const changed of [{dailyRate:0},{dailyRate:1000},{lateRateBasis:'legacy'},{checkoutAccessoryOffer:true},{checkoutAccessoryOfferPercent:50}]) {
    await assert.rejects(createPending.handler({db}, {...pending,lineItems:pending.lineItems.map(line=>({...line,...changed}))}), /rental rates changed/i);
    await assert.rejects(state.authorizeAcceptedReplacementForBooking({db}, proof, {...pending,lineItems:pending.lineItems.map(line=>({...line,...changed}))}), /rental rates changed/i);
  }
  await assert.rejects(createPending.handler({ db }, { ...pending, lineItems:pending.lineItems.map(line=>({...line,lineTotal:1})) }), /differs from the accepted replacement offer/i);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({ db }, proof, { ...pending, expectedTotalDue: 9 }), /differs from the accepted replacement offer/i);
  for (const changed of [
    { refundCreditApplied:1, earnedCreditApplied:-1 }, { refundCreditApplied:1, membershipCreditApplied:-1 },
    { promoCode:'OTHER' }, { benefitKind:'promo' }, { referralCode:'DBC-OTHER' }, { referralRewardId:'referral_rewards-other' },
    { creditAccountId:'accounts-other' }, { useAccountCredit:false }, { weekendSaving:1, loyaltySaving:-1 },
    { deliveryBenefitMonth:'2031-01' }, { quotedDeliveryFee:1 }, { pricingVersion:'other' }, { discountAllocationVersion:'pickup-order-v1' },
  ]) await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,{...pending,...changed}), /funding differs/i);
  await assert.rejects(createPending.handler({ db }, { ...pending, customerEmail:'attacker@example.invalid' }), /differs from the accepted replacement offer/i);
  await assert.rejects(createPending.handler({ db }, { ...pending, agreementDocs:[] }), /differs from the accepted replacement offer/i);
  await assert.rejects(createPending.handler({ db }, { ...pending, replacementQuoteProof: { ...proof, pricingDigest: "0".repeat(64) } }), /quote changed/i);
  await assert.rejects(createPending.handler({ db }, { ...pending, replacementQuoteProof: { ...proof, guestOwnerDigest: "1".repeat(64) } }), /not available for this checkout/i);
  await assert.rejects(createPending.handler({ db }, { ...pending, accountId: "accounts-123" }), /ownership|cannot be linked/i);
  const beforeMidnight = Date.UTC(2031, 5, 1, 22, 59, 59);
  const afterMidnight = Date.UTC(2031, 5, 1, 23, 0, 1);
  const originalNow = Date.now;
  await db.patch(first.quoteId, { createdAt: beforeMidnight, expiresAt: afterMidnight + 60000, catalogItems: [{ ...saved.catalogItems[0], start: Date.UTC(2031, 5, 2) }] });
  try {
    Date.now = () => afterMidnight;
    await assert.rejects(state.issue.handler({db}, { ...saved, pricedAt: beforeMidnight, catalogItems: [{ ...saved.catalogItems[0], start: Date.UTC(2031, 5, 2) }] }), /same-day rental price changed/i);
    await assert.rejects(action.acceptOffer.handler(ctx,consent), /same-day rental price changed/i);
    await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},proof,pending), /same-day rental price changed/i);
  } finally {
    Date.now = originalNow;
    await db.patch(first.quoteId, { createdAt: saved.createdAt, expiresAt: saved.expiresAt, catalogItems: saved.catalogItems });
  }
  stockAvailable = false;
  await assert.rejects(action.checkoutProof.handler(ctx,checkoutRef), /stock changed/i);
  await assert.rejects(createPending.handler({ db }, pending), /stock changed/i);
  await assert.rejects(action.acceptOffer.handler(ctx,consent), /stock changed/i);
  stockAvailable = true;
  assert.notEqual(saved.ownerKey, `guest:${guestCapability}`);
  assert.equal(JSON.stringify(saved).includes("canonical quote"), false);
  await assert.rejects(action.issue.handler(ctx, { input: { ...input, price: { ...input.price, componentReplacementPricingEvidence: { fingerprint: "changed" } } }, requestId, guestCapability }), /changed/i);
  await assert.rejects(action.issue.handler(ctx, { input, requestId }), /capability/i);
  const membershipTermsVersion=load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION;
  const guestSignup=await action.issue.handler(ctx,{input:{...input,selectedMembership:{tier:'pro',intro:'trial',termsVersion:membershipTermsVersion}},requestId:'replacement-guest-signup-01',guestCapability});
  await action.acceptOffer.handler(ctx,{quoteId:guestSignup.quoteId,guestCapability,presentedOffer:guestSignup.offer,accepted:true});
  const signupRecord=await db.get(guestSignup.quoteId), signupRequest='guest-membership-request-0123456789abcdef';
  const seedHash=require('node:crypto').createHash('sha256').update(signupRequest).digest('hex');
  put('accounts',{_id:'accounts-guest-stub',email:input.customer.email,checkoutSeedHash:seedHash,emailVerificationRequired:true});
  put('accounts',{_id:'accounts-foreign',email:'foreign@example.invalid',checkoutSeedHash:'0'.repeat(64),emailVerificationRequired:true});
  put('membership_checkouts',{_id:'membership_checkouts-guest',accountId:'accounts-guest-stub',tier:'pro',intro:'trial',termsVersion:membershipTermsVersion,requestId:signupRequest,state:'creating',expiresAt:Date.now()+60000});
  put('membership_checkouts',{_id:'membership_checkouts-other',accountId:'accounts-guest-stub',tier:'pro',intro:'trial',termsVersion:membershipTermsVersion,requestId:signupRequest,state:'creating',expiresAt:Date.now()+60000});
  const signupProof={quoteId:guestSignup.quoteId,pricingDigest:signupRecord.pricingDigest,guestOwnerDigest:signupRecord.ownerKey.slice(6)};
  const signupPending={...pending,replacementQuoteProof:signupProof,accountId:'accounts-guest-stub',creditAccountId:'accounts-guest-stub',membershipCheckoutId:'membership_checkouts-guest',agreementRequestId:'guest-acceptance-attempt-01'};
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},{...signupProof,guestOwnerDigest:'0'.repeat(64)},signupPending),/not available/i);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},signupProof,{...signupPending,accountId:'accounts-foreign',creditAccountId:'accounts-foreign'}),/membership|linked/i);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},signupProof,{...signupPending,agreementRequestId:undefined}),/cannot be linked/i);
  await state.authorizeAcceptedReplacementForBooking({db},signupProof,signupPending);
  await state.authorizeAcceptedReplacementForBooking({db},signupProof,signupPending);
  const bound=await db.get(guestSignup.quoteId);
  assert.equal(bound.guestBoundAccountId,'accounts-guest-stub');
  assert.equal(bound.guestBoundMembershipCheckoutId,'membership_checkouts-guest');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},signupProof,{...signupPending,agreementRequestId:'different-acceptance-0001'}),/cannot be linked/i);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},signupProof,{...signupPending,membershipCheckoutId:'membership_checkouts-other'}),/cannot be linked/i);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},signupProof,{...pending,replacementQuoteProof:signupProof}),/membership|linked/i);
  await assert.rejects(action.issue.handler(ctx, { input: { ...input, token: "invalid" }, requestId, guestCapability }), /unavailable/i);
  const other = await action.issue.handler(ctx, { input, requestId, guestCapability: "cd".repeat(32) });
  assert.notEqual(other.quoteId, first.quoteId);
  put("accounts", { _id: "accounts-123", email: "member@example.invalid" });
  for (const kind of ['refund','earned']) put('credits', {accountId:'accounts-123',status:'active',kind,remaining:5,createdAt:Date.now()-1000,expiresAt:Date.now()+86400000});
  assert.equal((await load('convex/lib/checkoutCredit.ts').availableCreditRows({db},'accounts-123')).length,2,'both quoted credit balances have been issued and remain usable');
  const memberPrice = { ...input.price, customerEmail:'member@example.invalid', acct: { _id: "accounts-123" }, refundCreditApplied:4, earnedCreditApplied:1, creditApplied:5, combinedTotalDue:5, componentReplacementCreditBalances:{refundPence:500,earnedPence:500}, componentReplacementMembershipFingerprint: load("shared/componentReplacementMembership.ts").replacementMembershipFingerprint({ _id: "accounts-123" }) };
  const member = await action.issue.handler(ctx, { input: { ...input, token: "valid", price: memberPrice }, requestId });
  assert.notEqual(member.quoteId, first.quoteId);
  tokenAccount=memberPrice.acct;
  await assert.rejects(action.acceptOffer.handler(ctx,{quoteId:member.quoteId,guestCapability,presentedOffer:member.offer,accepted:true}),/not available/i);
  assert.equal((await action.acceptOffer.handler(ctx,{quoteId:member.quoteId,token:'valid',presentedOffer:member.offer,accepted:true})).reused,false);
  const memberRecord=await db.get(member.quoteId),memberProof={quoteId:member.quoteId,pricingDigest:memberRecord.pricingDigest};
  const memberPending={...pending,replacementQuoteProof:memberProof,accountId:'accounts-123',creditAccountId:'accounts-123',customerEmail:'member@example.invalid',refundCreditApplied:4,earnedCreditApplied:1,expectedTotalDue:5,expectedCheckoutAmountPence:500};
  await state.authorizeAcceptedReplacementForBooking({db},memberProof,memberPending);
  await state.authorizeAcceptedReplacementForBooking({db},memberProof,memberPending);
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},memberProof,{...memberPending,agreementRequestId:'another-agreement-attempt-02'}),/linked to another booking attempt/i,'An account cannot reuse one accepted offer for multiple bookings');
  await assert.rejects(state.authorizeAcceptedReplacementForBooking({db},memberProof,{...memberPending,refundCreditApplied:1,earnedCreditApplied:4}),/funding differs/i,'Equal total credit must not allow switching refund credit to earned credit');
  tokenAccount=null;
  await assert.rejects(action.acceptOffer.handler(ctx,{quoteId:member.quoteId,token:'invalid',presentedOffer:member.offer,accepted:true}),/account is unavailable/i);
  await assert.rejects(action.issue.handler(ctx, { input: { ...input, token: "valid", price: memberPrice }, requestId, guestCapability }), /ownership/i);
  process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT = 'true';
  try {
    const realInput = {...input, price:{...input.price, pricingVersion:'credit-funding-v2'}};
    const realQuote = await action.issue.handler(ctx, {input:realInput, requestId:'replacement-booking-flow-0001', guestCapability});
    await action.acceptOffer.handler(ctx, {quoteId:realQuote.quoteId, guestCapability, presentedOffer:realQuote.offer, accepted:true});
    const quoteRecord = await db.get(realQuote.quoteId);
    const realProof = {quoteId:realQuote.quoteId, pricingDigest:quoteRecord.pricingDigest, guestOwnerDigest:quoteRecord.ownerKey.slice(6)};
    const pendingPhotoHash = require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},pending.customerEmail).capabilityHash;
    const booking = await createPending.handler({ db, scheduler: { runAfter: async () => {} } }, {...pending, checkoutPhotoCapabilityHash:pendingPhotoHash, pricingVersion:'credit-funding-v2', replacementQuoteProof:realProof, agreementRequestId:'replacement-booking-flow-0001', total:10, currency:'GBP'});
    const persisted = await db.get(booking.bookingId);
    assert.equal(persisted.status, 'pending_payment');
    assert.deepEqual(persisted.lineItems[0].physicalAllocation, quoteRecord.acceptedAllocation);
    const signedSnapshot = load('shared/rentalAgreement.ts').readAgreementSnapshot(persisted.agreementSnapshot);
    assert.deepEqual(signedSnapshot.replacementAcceptance, {quoteId:String(realQuote.quoteId),acceptedAt:quoteRecord.acceptedAt,offer:realQuote.offer}, 'the signed rental retains the exact accepted replacement offer, including amounts, security and terms');
    assert(signedSnapshot.acceptedAt >= signedSnapshot.replacementAcceptance.acceptedAt, 'the signed agreement cannot precede acceptance of the replacement offer');
    const assertSignedReplacement = load('shared/rentalAgreement.ts').assertSignedSubstitutionEvidence;
    assert.doesNotThrow(() => assertSignedReplacement(persisted.lineItems, signedSnapshot));
    for (const tamper of [snapshot => { snapshot.replacementAcceptance.offer.replacementComponentName = 'Another lens'; }, snapshot => { snapshot.replacementAcceptance.acceptedAt = snapshot.acceptedAt + 1; }, snapshot => { snapshot.replacementAcceptance.offer.items[0].totalPence++; }]) {
      const changed = structuredClone(signedSnapshot); tamper(changed);
      assert.throws(() => assertSignedReplacement(persisted.lineItems, changed), /substitution agreement needs review/i, 'altered acceptance evidence must not certify a substitution');
    }
    assert.equal(persisted.replacementValues[0].unitPence, 10000);
    assert.equal(persisted.total, 10);
    const {placeHolds} = load('convex/bookings.ts');
    await assert.rejects(placeHolds.handler({db, scheduler:{runAfter:async()=>{}}}, {bookingId:booking.bookingId, ttlMs:60000}), /timing is unavailable/i, 'stale stock timing cannot create an unconfirmable paid replacement');
    put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',cursor:JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt:Date.now()})});
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    await placeHolds.handler({db, scheduler:{runAfter:async()=>{}}}, {bookingId:booking.bookingId, ttlMs:60000});
    const holds = await db.query('reservations').withIndex('by_booking', query => query.eq('bookingId', booking.bookingId)).collect();
    assert.deepEqual(holds.map(hold => hold.inventoryUnitId), ['inventory_units-new']);
    const conflict = put('reservations', {inventoryUnitId:'inventory_units-new', listingId:'listings-other', bookingId:'bookings-conflict', start:futureDay, end:futureDay, qty:1, status:'confirmed', source:'site'});
    await assert.rejects(placeHolds.handler({db, scheduler:{runAfter:async()=>{}}}, {bookingId:booking.bookingId, ttlMs:60000}), /available|stock|capacity/i);
    const unchanged = await db.query('reservations').withIndex('by_booking', query => query.eq('bookingId', booking.bookingId)).collect();
    assert.deepEqual(unchanged, holds, 'a shared-component conflict must not change existing stock rows');
    await db.delete(conflict._id);
    await assert.rejects(createPending.handler({ db, scheduler: { runAfter: async () => {} } }, {...pending, checkoutPhotoCapabilityHash:pendingPhotoHash, pricingVersion:'credit-funding-v2', replacementQuoteProof:realProof, agreementRequestId:'replacement-booking-flow-0001', total:10, currency:'GBP'}), /pending reconciliation/i);
    assert.equal((await db.query('bookings').withIndex('by_agreement_request', query => query.eq('agreementRequestId', 'replacement-booking-flow-0001')).collect()).length, 1);
    await db.delete(holds[0]._id);
    const e2eRequestId = 'replacement-full-checkout-0001';
    const e2eInput={...realInput,items:realInput.items.map(item=>({...item,pickupTime:'09:00',returnTime:'17:00'})),price:{...realInput.price,items:realInput.price.items.map(item=>({...item,pickupTime:'09:00',returnTime:'17:00'}))},customer:{...realInput.customer,billingAddress:'123 Fixture Street, London SW1A 1AA',billingPostcode:'SW1A 1AA'}};
    e2eInput.price.componentReplacementCatalogFingerprint=load('shared/componentReplacementStockFingerprint.ts').replacementCatalogFingerprint(e2eInput.items.map(({listingId,start,end,pickupTime,returnTime})=>({listingId,start,end,pickupTime,returnTime})),[catalogRow]);
    const e2eQuote = await action.issue.handler(ctx, {input:e2eInput, requestId:e2eRequestId, guestCapability});
    await action.acceptOffer.handler(ctx, {quoteId:e2eQuote.quoteId, guestCapability, presentedOffer:e2eQuote.offer, accepted:true});
    let stripeParams, stripeCreates = 0, stripeSession;
    let beforePaymentIntentRetrieve;
    class StripeFixture {
      static errors = { StripeInvalidRequestError: class extends Error {} };
      webhooks = {constructEvent: body => JSON.parse(body)};
      paymentIntents = {retrieve: async id => {
        await beforePaymentIntentRetrieve?.();
        return {id,status:'succeeded',amount_received:stripeSession?.amount_total ?? 1000,currency:'gbp',customer:'cus_fixture',setup_future_usage:'off_session',payment_method:'pm_fixture'};
      }};
      paymentMethods = {retrieve: async id => ({id,type:'card',customer:'cus_fixture'})};
      paymentMethodConfigurations = {retrieve: async () => ({active:true,card:{display_preference:{value:'on'}},apple_pay:{display_preference:{value:'off'}},google_pay:{display_preference:{value:'off'}},link:{display_preference:{value:'off'}}})};
      checkout = {sessions:{create:async params => {stripeCreates++; stripeParams=params; return stripeSession={id:'cs_replacement_fixture',url:'https://fixture.invalid/pay',status:'open',payment_status:'unpaid',payment_method_types:['card'],metadata:params.metadata};},retrieve:async()=>stripeSession}};
    }
    setMock('stripe', {default:StripeFixture});
    setMock('../shared/rentalAgreementRelease', {RENTAL_DRAFT_RELEASE_READY:true});
    setMock('./lib/rentalSwapAuthority', {checkoutStockAuthorityAvailable:()=>true,swapAuthorityAvailable:()=>true});
    Object.assign(process.env, {SHARED_STOCK_PAIRED_CHECKOUT_ENABLED:'true',COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT:'true',RENTAL_CHECKOUT_ENABLED:'true',DIDIT_API_KEY:'fixture',DIDIT_WORKFLOW_ID:'fixture',DIDIT_WEBHOOK_SECRET:'fixture',DIDIT_APPLICATION_ID:'fixture',DIDIT_ENVIRONMENT:'sandbox',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'fixture',STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID:'pmc_fixture',INVOICE_SECRET:'fixture',APP_URL:'https://fixture.invalid',BUSINESS_LEGAL_NAME:'Fixture',BUSINESS_INVOICE_ADDRESS:'London',RESEND_API_KEY:'fixture',RESEND_FROM:'DB Cinema Rentals <bookings@dbcinemarentals.com>',INBOUND_REPLY_ADDRESS:'rental-replies@dbcinemarentals.com'});
    Object.assign(process.env,{SHARED_STOCK_CHECKOUT_AUTHORITY_READY:'enabled',SHARED_STOCK_AUTHORITY_READY:'enabled',SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true',RMV2_OUTBOUND_ENABLED:'true',RMV2_WEBHOOK_URL:'https://fixture-manager.convex.site/dbcinema/booking-sync',SHARED_STOCK_WEBSITE_SECRET:'fixture-shared-stock-secret-over-32'});
    const checkout=load('convex/checkout.ts'), bookings=load('convex/bookings.ts');
    const pairedState=load('convex/replacementStockReservation.ts'), pairedActions=load('convex/replacementStockReservationActions.ts');
    const {paidPendingStockFingerprint}=load('convex/lib/paidPendingStockItems.ts');
    const pairedRequests=[];

    const price={...e2eInput.price, deliveryGroups:[],totalDue:10,totalBeforeCredit:10,freedCount:0,month:'2040-01', items:e2eInput.price.items.map(item=>({...item,deposit:100,dailyRate:10}))};
    checkoutPriceFixture=price;
    const e2eAction=load('convex/componentReplacementQuote.ts');
    let stockRefreshedAfterReceipt = false;
    let stockOutage = false;
    let stockLegacyPrecision = false;
    let managerPaymentAcknowledgementUnavailable = false;
    const stockRecoveryJobs=[];
    const e2eCtx={db,scheduler:{runAfter:async(...job)=>stockRecoveryJobs.push(job)},runQuery:async(ref,args)=>{
      if(ref==='settings.get')return {acceptingOrders:true};
      if(ref==='replacementStockReservation.context')return pairedState.context.handler(e2eCtx,args);
      if(ref==='bookings.checkoutAttempt')return bookings.checkoutAttempt.handler(e2eCtx,args);
      if(ref==='bookings.assertCheckoutReservation')return bookings.assertCheckoutReservation.handler(e2eCtx,args);
      if(ref==='bookings.verificationAccess')return bookings.verificationAccess.handler(e2eCtx,args);
      if(ref==='savedCardState.context')return db.get(args.bookingId);
      return ctx.runQuery(ref,args);
    },runAction:async(ref,args)=>{
      if(ref==='replacementStockReservationActions.reserve')return pairedActions.reserve.handler(e2eCtx,args);
      if(ref==='replacementStockReservationActions.bindSession')return pairedActions.bindSession.handler(e2eCtx,args);
      if(ref==='replacementStockReservationActions.releaseExpired')return pairedActions.releaseExpired.handler(e2eCtx,args);
      if(ref==='sharedStockBridge.send'){
        const request=args.request;
        pairedRequests.push(request);
        if(request.operation==='reserveBooking')return {status:'confirmed',result:{fingerprint:paidPendingStockFingerprint(request.args.items),holdsStock:true}};
        if(request.operation==='bindBookingReservation')return {status:'confirmed',result:{sessionId:request.args.sessionId}};
        throw Error('Unexpected shared stock operation '+request.operation);
      }
      if(ref==='sync.syncHyggloReservations'){
        if (stripeSession?.payment_status === 'paid' && (await db.get(stripeSession.metadata.bookingId)).checkoutPaidAt)
          stockRefreshedAfterReceipt = true;
        if (stockOutage) throw Error('Fixture Manager stock refresh unavailable');
        const state=(await db.query('rmv2_sync_state').withIndex('by_key',query=>query.eq('key','shared-stock-v1')).collect())[0];
        const checkedAt=Date.now();
        await db.patch(state._id,{cursor:JSON.stringify({version:stockLegacyPrecision?1:2,turnaroundBufferMinutes:60,checkedAt})});
        return {checkedAt};
      }
      if(ref==='componentReplacementQuote.checkoutPricing')return e2eAction.checkoutPricing.handler(e2eCtx,args);
      if(ref==='bookingStockClaims.advance'){
        const row=await db.get(args.id), pending=await db.get(row.bookingId);
        return {status:'executed',executionCheck:{claimId:row._id,bookingRevision:pending.rmv2Revision??0,
          verificationRevision:pending.verificationEvidenceRevision??0,startedAt:Date.now()}};
      }
      if(ref==='rmv2_webhook.push')return {ok:!managerPaymentAcknowledgementUnavailable};
      if(ref==='checkout.prepareSavedCard')return;
      throw Error('Unexpected action '+ref);
    },runMutation:async(ref,args)=>{
      if(ref==='replacementStockReservation.prepare')return pairedState.prepare.handler(e2eCtx,args);
      if(ref==='replacementStockReservation.advance')return pairedState.advance.handler(e2eCtx,args);
      if(ref==='bookings.createPending')return bookings.createPending.handler(e2eCtx,args);
      if(ref==='bookings.placeHolds')return bookings.placeHolds.handler(e2eCtx,args);
      if(ref==='bookings.expireUnpaidPending')return bookings.expireUnpaidPending.handler(e2eCtx,args);
      if(ref==='bookings.bindCheckoutSession')return bookings.bindCheckoutSession.handler(e2eCtx,args);
      if(ref==='bookings.recordPaidCheckoutReceipt')return bookings.recordPaidCheckoutReceipt.handler(e2eCtx,args);
      if(ref==='bookings.retryReplacementStockTiming')return bookings.retryReplacementStockTiming.handler(e2eCtx,args);
      if(ref==='bookings.completeReplacementStockTiming')return bookings.completeReplacementStockTiming.handler(e2eCtx,args);
      if(ref==='bookingStockClaims.prepare'){
        const pending=await db.get(args.bookingId);
        if(pending.status!=='pending_verification'||pending.idVerifyStatus!=='verified')return {ready:false};
        const previous=await db.query('booking_stock_claims').withIndex('by_booking',q=>q.eq('bookingId',pending._id)).unique();
        const exact=load('convex/lib/paidPendingStockItems.ts');
        const items=JSON.parse(pending.replacementManagerStockFingerprint);
        const row=previous??put('booking_stock_claims',{bookingId:pending._id,sessionId:args.sessionId,paymentIntentId:args.paymentIntentId,
          items,state:'executed',managerRequestId:`booking_${pending._id}`,fingerprint:exact.paidPendingStockFingerprint(items)});
        return {id:row._id,ready:true};
      }
      if(ref==='bookings.confirm')return bookings.confirm.handler(e2eCtx,args);
      if(ref==='savedCardState.save')return load('convex/savedCardState.ts').save.handler(e2eCtx,args);
      if(ref==='savedCardState.failed')return load('convex/savedCardState.ts').failed.handler(e2eCtx,args);
      return ctx.runMutation(ref,args);
    }};
    const documents=e2eQuote.offer.documents;
    const checkoutInput={items:price.items.map(({listingId,title,start,end,qty,total,deposit,pickupTime,returnTime})=>({listingId,title,start,end,qty,total,deposit,pickupTime,returnTime})),checkoutPhotoCapability:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},e2eInput.customer.email).capability,customer:e2eInput.customer,fulfilment:'pickup',deliveryFee:0,expectedTotalDue:10,expectedSavedCardLimit:price.savedCardLimit,pickupTime:'09:00',returnTime:'17:00',agreement:{name:e2eInput.customer.name,requestId:e2eRequestId,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents},replacementQuote:{quoteId:e2eQuote.quoteId,guestCapability}};
    await assert.rejects(checkout.start.handler(e2eCtx,{...structuredClone(checkoutInput),agreement:{...checkoutInput.agreement,laterChargeConsent:false}}),/sign the rental agreement/i);
    await assert.rejects(checkout.start.handler(e2eCtx,{...structuredClone(checkoutInput),expectedTotalDue:11}),/total has changed/i);
    const unacceptedRequest='replacement-unaccepted-flow-0001';
    const unaccepted=await action.issue.handler(ctx,{input:e2eInput,requestId:unacceptedRequest,guestCapability});
    const unacceptedInput={...structuredClone(checkoutInput),agreement:{...checkoutInput.agreement,requestId:unacceptedRequest},replacementQuote:{quoteId:unaccepted.quoteId,guestCapability}};
    await assert.rejects(checkout.start.handler(e2eCtx,unacceptedInput),/accept/i);
    const expiredRequest='replacement-expired-flow-0001';
    const expired=await action.issue.handler(ctx,{input:e2eInput,requestId:expiredRequest,guestCapability});
    await action.acceptOffer.handler(ctx,{quoteId:expired.quoteId,guestCapability,presentedOffer:expired.offer,accepted:true});
    await db.patch(expired.quoteId,{expiresAt:Date.now()-1});
    await assert.rejects(checkout.start.handler(e2eCtx,{...structuredClone(checkoutInput),agreement:{...checkoutInput.agreement,requestId:expiredRequest},replacementQuote:{quoteId:expired.quoteId,guestCapability}}),/expired/i);
    assert.equal(stripeCreates,0,'Invalid consent, changed price, unaccepted or expired quotes cannot create a payment session');
    const unmappedRequestId = 'replacement-unmapped-stock-0001';
    const unmapped = await action.issue.handler(ctx,{input:e2eInput,requestId:unmappedRequestId,guestCapability});
    await action.acceptOffer.handler(ctx,{quoteId:unmapped.quoteId,guestCapability,presentedOffer:unmapped.offer,accepted:true});
    const unmappedInput={...structuredClone(checkoutInput),checkoutPhotoCapability:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},e2eInput.customer.email).capability,agreement:{...checkoutInput.agreement,requestId:unmappedRequestId},replacementQuote:{quoteId:unmapped.quoteId,guestCapability}};
    await db.patch('inventory_units-new',{rmv2ItemId:undefined});
    await assert.rejects(checkout.start.handler(e2eCtx,unmappedInput), /manager stock mapping|rental manager inventory/i, 'Local stock without a Manager mapping must stop before Stripe can accept payment');
    assert.equal(stripeCreates,0);
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    const checkoutResult=await checkout.start.handler(e2eCtx,structuredClone(checkoutInput));
    assert.equal(checkoutResult.sessionId,'cs_replacement_fixture');
    assert.deepEqual(pairedRequests.map(request=>request.operation),['reserveBooking','bindBookingReservation'],'Checkout reserves and binds its Manager stock before returning a payment link');

    assert.equal(stripeCreates,1);
    assert.equal(stripeParams.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0),1000);
    const e2eBooking=await db.get(stripeParams.metadata.bookingId);
    assert.deepEqual(e2eBooking.lineItems[0].physicalAllocation,(await db.get(e2eQuote.quoteId)).acceptedAllocation);
    assert.equal((await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect())[0].inventoryUnitId,'inventory_units-new');
    const duplicateManagerUnit=put('inventory_units',{rmv2ItemId:'mapped-replacement-lens'});
    await assert.rejects(bookings.assertCheckoutReservation.handler(e2eCtx,{bookingId:e2eBooking._id}),/no longer has available stock/i,'Ambiguous replacement mapping blocks returning to the existing payment session');
    await db.delete(duplicateManagerUnit._id);
    await db.patch('inventory_units-new',{rmv2ItemId:'other-valid-manager-item'});
    await assert.rejects(bookings.assertCheckoutReservation.handler(e2eCtx,{bookingId:e2eBooking._id}),/no longer has available stock/i,'A different unique Manager ID cannot reopen an existing replacement payment session');
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    const retried=await checkout.start.handler(e2eCtx,structuredClone(checkoutInput));
    assert.equal(retried.sessionId,checkoutResult.sessionId,'A retry returns the original checkout');
    assert.equal(stripeCreates,1,'A retry cannot create a second Stripe session');
    const preHolds=await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect();
    const allocationHelpers=load('convex/lib/rentalAllocation.ts');
    assert.equal(allocationHelpers.stockAllocationFingerprint(e2eBooking,preHolds),e2eBooking.stockHoldFingerprint);
    await allocationHelpers.assertRentalAllocation(e2eCtx,e2eBooking,preHolds.map(hold=>({...hold,status:'confirmed'})));
    await load('convex/lib/rentalInventory.ts').assertRentalInventory(e2eCtx,load('shared/rentalWindow.ts').bookingStockLines(e2eBooking),e2eBooking._id);
    stripeSession={...stripeSession,status:'complete',payment_status:'paid',payment_intent:'pi_fixture',customer:'cus_fixture',amount_total:1000,currency:'gbp'};
    const event=JSON.stringify({id:'evt_fixture',type:'checkout.session.completed',data:{object:stripeSession}});
    await db.patch('inventory_units-new',{rmv2ItemId:'other-valid-manager-item'});
    assert.equal(await checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),true);
    const remappedPaid=await db.get(e2eBooking._id);
    assert.equal(remappedPaid.checkoutPaymentAmountPence,1000,'The paid receipt is still recorded for reconciliation');
    assert.equal(remappedPaid.checkoutLocalStockStatus,'unknown','A late payment after remapping needs review before Manager sees it');
    assert.equal(remappedPaid.status,'pending_verification');
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    assert.equal(await checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),true);
    const paid=await db.get(e2eBooking._id);
    assert.equal(paid.status,'pending_verification','payment must not bypass verification');
    assert.equal(paid.checkoutPaymentAmountPence,1000);
    assert.equal(paid.checkoutLocalStockStatus,'allocated_local','the replacement allocation must pass the paid stock check');
    assert.equal(paid.savedCardStatus,'saved');
    assert.deepEqual(paid.lineItems[0].physicalAllocation,(await db.get(e2eQuote.quoteId)).acceptedAllocation);
    const paidHolds=await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect();
    assert.equal(paidHolds.length,1);
    assert.equal(paidHolds[0].inventoryUnitId,'inventory_units-new');
    assert.equal(paidHolds[0].holdExpiresAt,undefined,'paid pending verification reserves the replacement component');
    const managerProjection = load('convex/rmv2_sync.ts').forRmv2SyncOne;
    await db.patch('inventory_units-new',{rmv2ItemId:'other-valid-manager-item'});
    assert.equal((await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id})).stockReconciliation,'needs_review','A background Manager delivery cannot publish a remapped paid-pending rental');
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    const safeProjection=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.equal(safeProjection.physicalReservations[0].rmv2ItemId,'mapped-replacement-lens');
    const stockClock=(await db.query('rmv2_sync_state').withIndex('by_key',query=>query.eq('key','shared-stock-v1')).collect())[0];
    await db.patch(stockClock._id,{cursor:JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt:Date.now()-6*60000})});
    stockRefreshedAfterReceipt=false;
    stockOutage=true;
    await assert.rejects(checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),/availability could not be refreshed/);
    const awaitingStock = await db.get(e2eBooking._id);
    assert.equal(awaitingStock.checkoutPaidAt,paid.checkoutPaidAt,'The original payment evidence survives an availability outage');
    assert.equal(awaitingStock.stripePaymentIntentId,'pi_fixture');
    assert.equal(awaitingStock.checkoutLocalStockStatus,'unknown');
    assert.equal(awaitingStock.status,'pending_verification','A failed refresh cannot confirm the rental');
    const heldDuringOutage = await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect();
    assert.equal(heldDuringOutage.length,1);
    assert.equal(heldDuringOutage[0].holdExpiresAt,undefined,'An unresolved paid replacement keeps its durable provisional allocation');
    assert.equal(heldDuringOutage[0].inventoryUnitId,'inventory_units-new');
    assert(await load('convex/lib/reservationOccupancy.ts').reservationOccupancy(e2eCtx,heldDuringOutage[0]),'A paid exact-clock recovery holds the original physical component window');
    assert.equal(stripeCreates,1,'Recovery never creates a second payment session');
    assert.equal(stockRefreshedAfterReceipt,true,'The first retry is attempted only after the paid receipt exists');
    const stockJob=stockRecoveryJobs.find(([,ref])=>ref==='checkout.recoverReplacementStockTiming');
    assert(stockJob,'A durable replacement timing retry is scheduled before acknowledging provider delivery');
    stockOutage=false;
    stockLegacyPrecision=true;
    await assert.rejects(checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),/exact equipment timing could not be verified/i,'A successful refresh without exact clocks must leave the paid provider event retryable');
    assert.equal((await db.get(e2eBooking._id)).checkoutLocalStockStatus,'unknown');
    assert.equal(stockRecoveryJobs.filter(([,ref])=>ref==='checkout.recoverReplacementStockTiming').length,1,'Late webhook replays cannot start duplicate recovery chains');
    const storedSession=stripeSession;
    stripeSession={...storedSession,metadata:{...storedSession.metadata,bookingId:'different-booking'}};
    stockRefreshedAfterReceipt=false;
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal(stockRefreshedAfterReceipt,false,'A mismatched provider receipt cannot trigger a stock refresh');
    stripeSession=storedSession;
    let providerReadsDuringCancellation = 0;
    beforePaymentIntentRetrieve = () => { providerReadsDuringCancellation++; };
    await db.patch(e2eBooking._id,{cancellationDecision:{reason:'Fixture cancellation pending'}});
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal(providerReadsDuringCancellation,0,'A pending cancellation stops the recovery job before it consults Stripe');
    await db.patch(e2eBooking._id,{cancellationDecision:undefined,returnDecision:{reason:'Fixture return pending'}});
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal(providerReadsDuringCancellation,0,'A pending return stops the recovery job before it consults Stripe');
    await db.patch(e2eBooking._id,{returnDecision:undefined});
    beforePaymentIntentRetrieve = undefined;
    await db.patch(e2eBooking._id,{status:'cancelled'});
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal(stockRefreshedAfterReceipt,false,'A cancelled rental cannot be recovered by a pending stock job');
    assert.equal(await load('convex/lib/reservationOccupancy.ts').reservationOccupancy(e2eCtx,heldDuringOutage[0]),null,'A cancelled rental remains excluded even when its old stock row is present');
    await db.patch(e2eBooking._id,{status:'pending_verification'});
    const jobsBeforeCancellation = stockRecoveryJobs.length;
    const paidAtBeforeCancellation = awaitingStock.checkoutPaidAt;
    let cancelledDuringPaymentRead = false;
    beforePaymentIntentRetrieve = async () => {
      cancelledDuringPaymentRead = true;
      await db.patch(e2eBooking._id,{status:'cancelled'});
    };
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    beforePaymentIntentRetrieve = undefined;
    const cancelledDuringRecovery = await db.get(e2eBooking._id);
    assert.equal(cancelledDuringPaymentRead,true,'The booking closes after the worker reads it and while Stripe is responding');
    assert.equal(cancelledDuringRecovery.status,'cancelled');
    assert.equal(cancelledDuringRecovery.checkoutPaidAt,paidAtBeforeCancellation,'Closing the booking preserves its existing payment receipt');
    assert.equal(stockRefreshedAfterReceipt,false,'A booking that closes during the provider read never reaches stock refresh');
    assert.equal(await load('convex/lib/reservationOccupancy.ts').reservationOccupancy(e2eCtx,heldDuringOutage[0]),null,'Late recovery does not reserve stock for a rental that closed during the provider read');
    assert.equal(stockRecoveryJobs.length,jobsBeforeCancellation,'A closed booking does not queue another retry');
    await db.patch(e2eBooking._id,{status:'pending_verification'});
    beforePaymentIntentRetrieve = async () => {
      await db.patch(e2eBooking._id,{status:'cancelled'});
      throw Error('Fixture Stripe read failed after cancellation');
    };
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    beforePaymentIntentRetrieve = undefined;
    assert.equal(stockRecoveryJobs.length,jobsBeforeCancellation,'A failing provider read does not schedule another retry for a concurrently closed booking');
    await db.patch(e2eBooking._id,{status:'pending_verification'});
    beforePaymentIntentRetrieve = async () => {
      await db.patch(e2eBooking._id,{checkoutReplacementTimingRetrySince:stockJob[2].since+1});
      throw Error('Fixture Stripe read failed after a newer timing recovery began');
    };
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    beforePaymentIntentRetrieve = undefined;
    assert.equal(stockRecoveryJobs.length,jobsBeforeCancellation,'An older job cannot queue work for an incident replaced during the provider read');
    await db.patch(e2eBooking._id,{checkoutReplacementTimingRetrySince:stockJob[2].since});
    beforePaymentIntentRetrieve = () => { throw Error('Fixture Stripe read failed for an eligible rental'); };
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    beforePaymentIntentRetrieve = undefined;
    assert.deepEqual(stockRecoveryJobs[jobsBeforeCancellation],[120_000,'checkout.recoverReplacementStockTiming',{...stockJob[2],attempt:1}],'A provider failure on the current recovery generation keeps the bounded retry');
    const jobsBeforeExhaustedRetry = stockRecoveryJobs.length;
    assert.equal(await bookings.retryReplacementStockTiming.handler(e2eCtx,{...stockJob[2],attempt:3}),true,'The final eligible retry can report the unresolved incident');
    assert.equal(stockRecoveryJobs.length,jobsBeforeExhaustedRetry,'The final attempt cannot queue a fifth retry');
    stockLegacyPrecision=false;
    stockRefreshedAfterReceipt=false;
    managerPaymentAcknowledgementUnavailable=true;
    const jobsBeforeMissingManagerReceipt=stockRecoveryJobs.length;
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal((await db.get(e2eBooking._id)).checkoutReplacementTimingRetrySince,stockJob[2].since,'Exact stock allocation does not clear recovery until Manager acknowledges the paid pending reservation');
    const retryAfterMissingManagerReceipt=stockRecoveryJobs.slice(jobsBeforeMissingManagerReceipt).find(([,ref])=>ref==='checkout.recoverReplacementStockTiming');
    assert.deepEqual(retryAfterMissingManagerReceipt,[120_000,'checkout.recoverReplacementStockTiming',{...stockJob[2],attempt:1}]);
    managerPaymentAcknowledgementUnavailable=false;
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,retryAfterMissingManagerReceipt[2]);
    assert.equal(stockRefreshedAfterReceipt,true,'A paid replacement can refresh stale exact stock once its receipt is saved');
    assert.equal((await db.get(e2eBooking._id)).checkoutLocalStockStatus,'allocated_local','An expired stock clock alone cannot strand the paid rental in review');
    assert.equal((await db.get(e2eBooking._id)).checkoutReplacementTimingRetrySince,undefined);
    stockRefreshedAfterReceipt=false;
    await checkout.recoverReplacementStockTiming.handler(e2eCtx,stockJob[2]);
    assert.equal(stockRefreshedAfterReceipt,false,'A stale recovery job cannot refresh already reconciled stock');
    assert.equal((await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect()).length,1,'webhook replay must not duplicate stock');
    await db.patch(e2eBooking._id,{diditSessionId:'didit-fixture'});
    const didit=load('convex/didit.ts');
    const timestamp=Math.floor(Date.now()/1000);
    const verificationEvent={event_id:'didit-replacement-fixture',webhook_type:'status.updated',timestamp,created_at:timestamp,
      application_id:'fixture',environment:'sandbox',workflow_id:'fixture',session_id:'didit-fixture',vendor_data:`dbc-booking-${e2eBooking._id}`,status:'Approved',
      decision:{status:'Approved',id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}],decision_trace:{decided_at:new Date(timestamp*1000).toISOString()}}};
    const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const diditBody=JSON.stringify(verificationEvent);
    const diditSignature=require('node:crypto').createHmac('sha256','fixture').update(JSON.stringify(canonical(verificationEvent))).digest('hex');
    const diditCtx={...e2eCtx,runMutation:async(ref,args)=>{
      if(ref==='bookings.setDiditResult')return bookings.setDiditResult.handler(e2eCtx,args);
      return e2eCtx.runMutation(ref,args);
    }};
    assert.equal(await didit.webhook.handler(diditCtx,{body:diditBody,signature:'invalid',timestamp:String(timestamp)}),false,'an unsigned Didit event cannot approve the rental');
    assert.equal((await db.get(e2eBooking._id)).status,'pending_verification');
    assert.equal(await didit.webhook.handler(diditCtx,{body:diditBody,signature:diditSignature,timestamp:String(timestamp)}),true,'a signed Didit approval reaches the actual booking mutation');
    assert.equal((await db.get(e2eBooking._id)).idVerifyStatus,'verified');
    assert.equal(await checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),true);
    const locallyFinalized=await db.get(e2eBooking._id);
    assert.equal(locallyFinalized.status,'confirmed','the exact stock application is staged for Manager conversion after Didit approval');
    assert.equal(locallyFinalized.checkoutSubstitutionStockPending,true);
    assert(!stockRecoveryJobs.some(job=>job[1]==='chat.postBookingMessages'&&job[2].bookingId===e2eBooking._id),'The confirmation chat waits for Manager conversion');
    const confirmedHolds=await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect();
    assert.equal(confirmedHolds.length,1);
    assert.equal(confirmedHolds[0].status,'confirmed');
    assert.equal(confirmedHolds[0].inventoryUnitId,'inventory_units-new');
    await db.patch('inventory_units-new',{rmv2ItemId:'other-valid-manager-item'});
    const remappedConfirmed=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.equal(remappedConfirmed.stockReconciliation,'needs_review','A confirmed rental cannot silently migrate its reservation to another Manager item');
    assert.notEqual(remappedConfirmed.stockReviewFingerprint,undefined);
    await db.patch('inventory_units-new',{rmv2ItemId:'yet-another-manager-item'});
    const changedEvidence=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.notEqual(changedEvidence.stockReviewFingerprint,remappedConfirmed.stockReviewFingerprint,'A different Manager mapping invalidates previous review evidence');
    await db.patch('inventory_units-new',{rmv2ItemId:'mapped-replacement-lens'});
    const confirmedProjection=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.equal(confirmedProjection.stockReconciliation,undefined);
    assert.equal(confirmedProjection.physicalReservations[0].rmv2ItemId,'mapped-replacement-lens');
    const duplicateConfirmedUnit=put('inventory_units',{rmv2ItemId:'mapped-replacement-lens'});
    const duplicateWarning=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.equal(duplicateWarning.stockReconciliation,'needs_review','A duplicate mapping cannot publish a confirmed rental');
    await db.delete(duplicateConfirmedUnit._id);
    const changedDuplicate=put('inventory_units',{rmv2ItemId:'mapped-replacement-lens'});
    const changedDuplicateWarning=await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id});
    assert.notEqual(changedDuplicateWarning.stockReviewFingerprint,duplicateWarning.stockReviewFingerprint,'A different conflicting stock row invalidates review evidence even when the assigned item ID is unchanged');
    assert.equal((await managerProjection.handler(e2eCtx,{bookingId:e2eBooking._id})).stockReviewFingerprint,changedDuplicateWarning.stockReviewFingerprint,'Unchanged conflicting rows keep deterministic review evidence');
    await db.delete(changedDuplicate._id);
    assert.equal(await checkout.stripeWebhook.handler(e2eCtx,{body:event,sig:'fixture'}),true);
    assert.equal((await db.query('reservations').withIndex('by_booking',query=>query.eq('bookingId',e2eBooking._id)).collect()).length,1,'confirmed replay is idempotent');
  } finally {
    delete process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT;
  }
  await db.patch(first.quoteId, { expiresAt: Date.now() - 1 });
  await assert.rejects(action.issue.handler(ctx, { input, requestId, guestCapability }), /expired/i);
  await assert.rejects(action.acceptOffer.handler(ctx,consent), /expired/i);
  await assert.rejects(action.checkoutProof.handler(ctx,checkoutRef), /expired/i);
  await assert.rejects(createPending.handler({ db }, pending), /expired/i);
  await db.patch(first.quoteId, { expiresAt: Date.now() - 25 * 60 * 60 * 1000 });
  assert.equal((await state.purgeExpired.handler({ db })).deleted, 1);
  console.log("PASS replacement quote issuance: ownership, expiry, replay, conflicts and bounded purge");
})().catch(error => { console.error(error); process.exitCode = 1; });

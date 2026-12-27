const captured=[];
const {createHash}=require('node:crypto');const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');const {stagePhoto}=require('./lib/checkoutPhotoFixture.cjs');
const sessions=new Map(),trace=[];let creates=0,retrieves=0,sourceOk=true,sessionStatus='open',sessionMismatch=false,transportError=false;
let upstreamWindows = [];
const webhooks = new (require('stripe'))('sk_test_fixture').webhooks;
const receivedPayments = new Map();
class StripeFixture {
 webhooks = webhooks;
 static errors={StripeInvalidRequestError:class extends Error{}};
 paymentMethodConfigurations={retrieve:async()=>({active:true,card:{display_preference:{value:'on'}},apple_pay:{display_preference:{value:'off'}},google_pay:{display_preference:{value:'off'}},link:{display_preference:{value:'off'}}})};
 paymentIntents={retrieve:async id=>({id,status:'succeeded',customer:'cus_fixture',setup_future_usage:'off_session',payment_method:'pm_fixture',...receivedPayments.get(id)})};
 paymentMethods={retrieve:async id=>({id,type:'card',customer:'cus_fixture'})};
 checkout={sessions:{create:async params=>{creates++;captured.push(params);const s={id:'cs-fixture-'+creates,status:'open',url:'https://fixture.invalid/payment/'+creates,metadata:params.metadata,payment_method_types:['card']};sessions.set(s.id,s);return s},retrieve:async id=>{retrieves++;if(transportError)throw Error('Unknown provider outcome');const s=sessions.get(id);return {...s,status:sessionStatus,...(sessionMismatch?{metadata:{bookingId:'wrong-booking'}}:{})}}}};
}
h.setMock('stripe',{default:StripeFixture});
h.setMock('../shared/legalDocuments',{RENTAL_DRAFT_RELEASE_READY:true});
h.setMock('../shared/rentalAgreementRelease',{RENTAL_DRAFT_RELEASE_READY:true});
const checkout=h.load('convex/checkout.ts'),bookings=h.load('convex/bookings.ts'),catalog=h.load('convex/catalog.ts'),availability=h.load('convex/availability.ts'),sync=h.load('convex/sync.ts'),memberBenefits=h.load('convex/membershipBenefits.ts'),{agreementRequestFingerprint}=h.load('shared/rentalAgreement.ts'),{AGREEMENTS}=h.load('src/lib/legal.ts');
const {toPence}=h.load('convex/lib/pricing.ts'),{initialInvoiceSnapshot}=h.load('convex/lib/initialInvoiceSnapshot.ts');
Object.assign(process.env,{SHARED_STOCK_AUTHORITY_READY:'disabled',SHARED_STOCK_CHECKOUT_AUTHORITY_READY:'enabled',SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true',SHARED_STOCK_WEBSITE_SECRET:'fixture-stock-authority-secret-12345678901234567890',RMV2_WEBHOOK_URL:'https://fixture-manager.convex.site/dbcinema/booking-sync',RMV2_WEBHOOK_SECRET:'fixture-private-read',RENTAL_CHECKOUT_ENABLED:'true',DIDIT_API_KEY:'test',DIDIT_WORKFLOW_ID:'test',DIDIT_WEBHOOK_SECRET:'test',DIDIT_APPLICATION_ID:'test',DIDIT_ENVIRONMENT:'sandbox',STRIPE_WEBHOOK_SECRET:'test',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID:'pmc_fixture',INVOICE_SECRET:'test',APP_URL:'https://fixture.invalid',BUSINESS_LEGAL_NAME:'Fixture supplier',BUSINESS_INVOICE_ADDRESS:'Fixture address',RESEND_API_KEY:'test',RESEND_FROM:'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS: "gaffer@example.invalid"});
const unit=h.put('inventory_units',{name:'Source camera',sku:'mi-body',rmv2ItemId:'body',quantityOwned:1,active:true,replacementCost:1000}),listing=h.put('listings',{title:'Source camera',slug:'source-camera',category:'Cameras',itemType:'camera-body',active:true,stockMappingStatus:'complete',components:[{inventoryUnitId:unit._id,qty:1}],pricing:{daily:50},depositAmount:1000});
const start=Date.UTC(2030,0,1),end=start+86400000,realFetch=global.fetch;
global.fetch=async()=>{trace.push('source-http');if(!sourceOk)throw Error('Source unavailable');return {ok:true,status:200,json:async()=>({protocolVersion:1,status:'success',path:'items:sharedStockForStorefront',value:[{version:1,checkedAt:Date.now(),units:[{masterItemId:'body',active:true,quantityOwned:unit.quantityOwned,windows:upstreamWindows}]}]})}};
const ctx={db:h.db,scheduler:{runAfter:async()=>{}},runAction:async(ref,args)=>{trace.push(ref);assert.equal(ref,'sync.syncHyggloReservations');return sync.syncHyggloReservations.handler(ctx,args)},runQuery:async(ref,args)=>{trace.push(ref);if(ref==='membershipBenefits.byRequest')return memberBenefits.byRequest.handler(ctx,args);if(ref==='settings.get')return {acceptingOrders:true,rentalCheckoutEnabled:true};if(ref==='accounts._byEmail')return accounts._byEmail.handler(ctx,args);if(ref==='accounts._byToken')return accounts._byToken.handler(ctx,args);if(ref==='bookings.availableCheckoutCredit')return bookings.availableCheckoutCredit.handler(ctx,args);if(ref==='referrals.offers')return referrals.offers.handler(ctx,args);if(ref==='promo.validate')return args.code.toLowerCase()==='db10off'?promo.validate.handler(ctx,args):{valid:true,code:'QA',discount:20};if(ref==='bookings.assertCheckoutReservation')return bookings.assertCheckoutReservation.handler(ctx,args);if(ref==='bookings.checkoutAttempt')return bookings.checkoutAttempt.handler(ctx,args);if(ref==='catalog.repriceLines')return catalog.repriceLines.handler(ctx,args);if(ref==='availability.forListing')return availability.forListing.handler(ctx,args);if(ref==='availability.forCartLines')return availability.forCartLines.handler(ctx,args);if(ref==='availability.forCart')return availability.forCart.handler(ctx,args);throw Error('Unexpected query '+ref)},runMutation:async(ref,args)=>{trace.push(ref);if(ref.startsWith('accounts.'))return accounts[ref.split('.')[1]].handler(ctx,args);if(ref==='sync.applySharedStock')return sync.applySharedStock.handler(ctx,args);if(ref.startsWith('membershipBenefits.'))return memberBenefits[ref.split('.')[1]].handler(ctx,args);assert(ref.startsWith('bookings.'));return bookings[ref.split('.')[1]].handler(ctx,args)}};
const args={items:[{listingId:listing._id,title:listing.title,start,end,qty:1,total:100,deposit:1000}],customer:{email:'fixture@example.invalid',name:'Fixture Renter',phone:'+447700900123',billingAddress:'123 Fixture Street, London SW1A 1AA',billingPostcode:'SW1A 1AA'},fulfilment:'pickup',deliveryFee:0,expectedTotalDue:0,expectedSavedCardLimit:100,pickupTime:'10:00',returnTime:'18:00',agreement:{name:'Fixture Renter',requestId:'fixture-bound-payment-acceptance',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:AGREEMENTS}};

const promo=h.load('convex/promo.ts');
const {CHECKOUT_PROMO_UNAVAILABLE,CHECKOUT_PROMO_UNAVAILABLE_MESSAGE}=h.load('shared/checkoutQuoteError.ts');
const isUnavailableCheckoutCode = error => error.data?.code === CHECKOUT_PROMO_UNAVAILABLE && error.data?.message === CHECKOUT_PROMO_UNAVAILABLE_MESSAGE;
const accounts=h.load('convex/accounts.ts'),referrals=h.load('convex/referrals.ts'),policy=h.load('shared/rentalSecurity.ts'),legal=h.load('src/lib/legal.ts');
Object.assign(process.env,{REFUNDABLE_DEPOSIT_POLICY_ENABLED:'true'});
StripeFixture.prototype.customers={create:async()=>({id:'cus_fixture'}),retrieve:async id=>({id,deleted:false})};
(async()=>{try{
 const owner=h.put('accounts',{email:'referrer@example.invalid',emailVerifiedAt:Date.now(),referralCode:'DBC-ABCDEFGHIJKLMN'});
 h.put('promo_codes',{code:'db10off',type:'percent',value:10,active:true,usedCount:0,firstOrderOnly:true});
 for(const [index,kind] of ['plain','credit','member','referral','voucher'].entries()){
  const account=h.put('accounts',{email:kind+'@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture',...(kind==='member'?{membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:Date.now()+86400000}: {})});
  const token='token-'+kind;h.put('sessions',{token,accountId:account._id,expiresAt:Date.now()+86400000});
  if(kind==='credit')h.put('credits',{accountId:account._id,amount:1000,remaining:1000,kind:'refund',createdAt:0,expiresAt:Date.now()+86400000,status:'active'});
  const a=structuredClone(args);a.token=token;a.customer.email=account.email;a.checkoutPhotoCapability=stagePhoto(h,account.email).capability;a.items[0].start+=index*5*86400000;a.items[0].end+=index*5*86400000;
  a.agreement.documents=legal.agreementsForSecurityPolicy(policy.REFUNDABLE_DEPOSIT_POLICY_VERSION);a.agreement.requestId='fixture-deposit-full-'+kind;
  if(kind==='referral')a.promoCode=owner.referralCode;
  if(kind==='voucher')a.promoCode='DB10OFF';
  const quote=await checkout.priceQuote.handler(ctx,{items:a.items,token,customerEmail:account.email,fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime,promoCode:a.promoCode});
  assert.equal(quote.depositAmount,50);assert.equal(quote.savedCardLimit,100);assert.equal(quote.securityWaiverReason,undefined);
  a.expectedTotalDue=quote.combinedTotalDue;a.expectedSavedCardLimit=quote.savedCardLimit;a.expectedQuoteProof=quote.quoteProof;
  await checkout.start.handler(ctx,a);
  const params=captured.at(-1),b=h.tables.get('bookings').at(-1);
  assert.equal(params.mode,'payment');assert.equal(params.payment_intent_data.setup_future_usage,'off_session');
  const deposit=params.line_items.find(l=>l.price_data.product_data.name.startsWith('Refundable security deposit'));
  assert.equal(deposit.price_data.unit_amount,5000);
  assert.equal(params.line_items.reduce((sum,l)=>sum+l.price_data.unit_amount*l.quantity,0),Math.round(quote.totalDue*100));
  assert(params.custom_text.submit.message.includes('refundable £50.00 deposit'));assert(!params.custom_text.submit.message.includes('No security money'));assert(params.custom_text.submit.message.length<=500);
  assert.equal(b.depositAmount,50);assert.equal(JSON.parse(b.agreementSnapshot).version,'2026-10-v14');
  const paymentIntentId='pi-'+kind;
  const paymentReceipt=await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:b._id,sessionId:b.stripeCheckoutSessionId,paymentIntentId,
   amountTotalPence:Math.round(quote.combinedTotalDue*100),currency:'GBP',paymentStatus:'paid'});
  assert.equal(paymentReceipt.requiresSavedCard,true);
  const saved=await checkout.checkoutSavedCard({id:b.stripeCheckoutSessionId,customer:'cus_fixture',payment_intent:paymentIntentId},new StripeFixture());
  await h.load('convex/savedCardState.ts').save.handler(ctx,{bookingId:b._id,sessionId:b.stripeCheckoutSessionId,...saved});
  const confirmation=await bookings.confirm.handler(ctx,{bookingId:b._id,paymentIntentId:'pi-'+kind});
  assert.equal(confirmation.awaitingVerification,true);assert.equal(b.status,'pending_verification');assert(h.tables.get('reservations').some(r=>r.bookingId===b._id&&r.status==='hold'));
  if(kind==='credit')assert.equal(quote.totalDue,50,'Refund credit cannot pay cash security');
  if(kind==='referral')assert.equal(quote.benefitKind,'referral_friend');
  if(kind==='voucher'){
    assert.equal(quote.benefitKind,'promo');assert.equal(b.promoCode,'db10off');
    assert.equal(b.discount,10);assert.equal(quote.membershipSignupOfferSaving??0,0);
    assert.equal(quote.weekendSaving??0,0);assert.equal(quote.loyaltySaving??0,0);assert.equal(quote.earnedCreditApplied??0,0);
    assert.equal((await promo.validate.handler(ctx,{code:'db10off',token,eligibleSubtotal:100})).valid,false,'Paid first order permanently consumes eligibility');
    const staleQuote = {items:a.items,customerEmail:account.email,fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime,promoCode:'DB10OFF'};
    await assert.rejects(checkout.priceQuote.handler(ctx, staleQuote), isUnavailableCheckoutCode, 'Guessing any email without a session gives the same safe code error');
    await assert.rejects(checkout.priceQuote.handler(ctx, {...staleQuote,token}), isUnavailableCheckoutCode, 'A stale authenticated voucher is recoverable');
    await assert.rejects(h.load('convex/lib/firstOrderVoucher.ts').assertFirstOrderReservation(ctx,account,'db10off'),isUnavailableCheckoutCode,'The transaction gate returns the same recovery error if eligibility changes only after pricing');
    const repaired = await checkout.priceQuote.handler(ctx, {...staleQuote,token,promoCode:undefined});
    assert.equal(repaired.benefitKind,'none','Removing the invalid voucher produces a fresh normal quote');
    await h.db.patch(b._id,{status:'cancelled'});
    assert.equal((await promo.validate.handler(ctx,{code:'db10off',token,eligibleSubtotal:100})).valid,false,'Refund/cancellation cannot restore the first-order voucher');
  }
 }
 const staleStockAttempt = structuredClone(args);
 staleStockAttempt.items[0].start = start + 24 * 86400000;
 staleStockAttempt.items[0].end = staleStockAttempt.items[0].start + 86400000;
 staleStockAttempt.checkoutPhotoCapability = stagePhoto(h, staleStockAttempt.customer.email).capability;
 staleStockAttempt.agreement.documents = legal.agreementsForSecurityPolicy(policy.REFUNDABLE_DEPOSIT_POLICY_VERSION);
 staleStockAttempt.agreement.requestId = 'fixture-stock-changed-before-payment';
 const stockRequest = { items: staleStockAttempt.items, pickupTime: staleStockAttempt.pickupTime, returnTime: staleStockAttempt.returnTime };
 const initialStock = await availability.forCart.handler(ctx, stockRequest);
 assert.equal(initialStock[listing._id].ok, true, 'Stock is available while the renter reviews their quote');
 const staleStockQuote = await checkout.priceQuote.handler(ctx, { ...stockRequest, customerEmail: staleStockAttempt.customer.email, fulfilment: 'pickup' });
 staleStockAttempt.expectedTotalDue = staleStockQuote.combinedTotalDue;
 staleStockAttempt.expectedSavedCardLimit = staleStockQuote.savedCardLimit;
 staleStockAttempt.expectedQuoteProof = staleStockQuote.quoteProof;
 upstreamWindows = [{ start: staleStockAttempt.items[0].start, end: staleStockAttempt.items[0].end + 86400000, qty: unit.quantityOwned }];
 const attemptsBeforeStockLoss = creates;
 const bookingsBeforeStockLoss = h.tables.get('bookings').length;
 try {
  await assert.rejects(checkout.start.handler(ctx, staleStockAttempt), error =>
    error.data?.code === 'CHECKOUT_STOCK_REJECTED' && error.data.freshAcceptanceRequired === true && error.data.message.includes('Source camera'));
  const updatedStock = await availability.forCart.handler(ctx, stockRequest);
  assert.equal(updatedStock[listing._id].ok, false, 'Payment used the newly occupied upstream reservation');
  assert.equal(h.tables.get('bookings').length, bookingsBeforeStockLoss, 'No pending booking is created for lost stock');
  assert.equal(creates, attemptsBeforeStockLoss, 'No Stripe session is created for lost stock');
 } finally {
  upstreamWindows = [];
 }
 console.log('PASS payment-time upstream stock loss clears acceptance before creating any booking or Stripe session.');
 for (const [field, expectedMessage] of [
  ['expectedSavedCardLimit', /saved-card limit changed/i],
  ['expectedTotalDue', /rental total has changed/i],
 ]) {
  const staleTermsAttempt = { ...staleStockAttempt, [field]: staleStockAttempt[field] + 1 };
  await assert.rejects(checkout.start.handler(ctx, staleTermsAttempt), error =>
    error.data?.code === 'CHECKOUT_TERMS_CHANGED' && error.data.freshAcceptanceRequired === true && expectedMessage.test(error.data.message));
 }
 assert.equal(h.tables.get('bookings').length, bookingsBeforeStockLoss, 'Changed terms do not create a pending booking');
 assert.equal(creates, attemptsBeforeStockLoss, 'Changed terms do not open Stripe before fresh acceptance');
 console.log('PASS stale displayed card limit and total both require fresh acceptance before booking or Stripe creation.');

 listing.pricing={daily:22.22,day3:19.37,day7:16.09};
 const centsStart=start+30*86400000,centsEnd=centsStart,centsAccount=h.put('accounts',{email:'cents@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture'}),centsToken='token-cents';
 h.put('sessions',{token:centsToken,accountId:centsAccount._id,expiresAt:Date.now()+86400000});
 const centsArgs=structuredClone(args);centsArgs.token=centsToken;centsArgs.customer.email=centsAccount.email;centsArgs.checkoutPhotoCapability=stagePhoto(h,centsAccount.email).capability;centsArgs.items[0].start=centsStart;centsArgs.items[0].end=centsEnd;centsArgs.agreement.documents=legal.agreementsForSecurityPolicy(policy.REFUNDABLE_DEPOSIT_POLICY_VERSION);centsArgs.agreement.requestId='fixture-cent-checkout-001';
 const centsQuote=await checkout.priceQuote.handler(ctx,{items:centsArgs.items,token:centsToken,customerEmail:centsAccount.email,fulfilment:'pickup',pickupTime:centsArgs.pickupTime,returnTime:centsArgs.returnTime});
 assert.equal(centsQuote.items[0].total,23,'Authoritative daily quote rounds fractional-pound rates up');assert.equal(centsQuote.subtotal,23);assert.equal(centsQuote.totalDue,73);
 centsArgs.expectedTotalDue=centsQuote.combinedTotalDue;centsArgs.expectedSavedCardLimit=centsQuote.savedCardLimit;centsArgs.expectedQuoteProof=centsQuote.quoteProof;
 await checkout.start.handler(ctx,centsArgs);
 const centsParams=captured.at(-1),centsBooking=h.tables.get('bookings').at(-1),rentalLine=centsParams.line_items.find(line=>line.price_data.product_data.name==='Source camera');
 assert.equal(centsBooking.lineItems[0].lineTotal,23,'Stored rental line keeps the rounded-up pound total');assert.equal(centsBooking.subtotal,23);assert.equal(centsBooking.total,73);
 assert.equal(rentalLine.price_data.unit_amount,2300,'Stripe receives the rounded-up rental line in pence');
 assert.equal(centsParams.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0),7300,'Stripe line amounts reconcile to the paid quote in pence');
 assert.equal(centsParams.metadata.rentalPaidPence,'7300');
 const chargedPence=toPence(centsBooking.lineItems[0].lineTotal);
 assert.equal(toPence(chargedPence/100),chargedPence,'Pounds↔pence conversion is idempotent for a charged line');
 await h.db.patch(centsBooking._id,{status:'confirmed',paidConfirmedAt:Date.now(),stripePaymentIntentId:'pi-cent-invoice'});
 const snapshot=initialInvoiceSnapshot(centsBooking,centsBooking.guestName,centsBooking.guestEmail);
 await bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:centsBooking._id,snapshot});
 assert.equal(centsBooking.invoiceSnapshot.lineItems[0].lineTotal,23,'Issued invoice snapshot preserves the rounded-up rental price');
 assert.equal(centsBooking.invoiceSnapshot.total,73,'Issued invoice snapshot total reconciles exactly with Stripe');
 process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED = 'true';
 const highValueListing = h.put('listings', {
   ...listing, _id: undefined, title: 'High-value production camera package', slug: 'high-value-production-camera-package',
   depositAmount: 8000, pricing: { daily: 500 },
 });
 const highValueQuote = await checkout.priceQuote.handler(ctx, {
   items: [{ ...args.items[0], listingId: highValueListing._id, title: highValueListing.title }],
   customerEmail: 'stale-high-value-fixture@example.invalid', fulfilment: 'pickup', pickupTime: args.pickupTime, returnTime: args.returnTime,
 });
 assert.equal(highValueQuote.securityPolicyVersion, policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
 assert.equal(highValueQuote.replacementValue, 8000);
 assert.equal(highValueQuote.savedCardLimit, 600,
   'The signed checkout quote scales a £200 base limit by £100 for each £1,000 above £4,000');
 const staleHighValueOrder=structuredClone(args);
 staleHighValueOrder.items=[{...args.items[0],listingId:highValueListing._id,title:highValueListing.title}];
 staleHighValueOrder.customer.email='stale-high-value-fixture@example.invalid';
 staleHighValueOrder.checkoutPhotoCapability=stagePhoto(h,staleHighValueOrder.customer.email).capability;
 staleHighValueOrder.expectedTotalDue=highValueQuote.combinedTotalDue;
 staleHighValueOrder.expectedSavedCardLimit=200;
 staleHighValueOrder.expectedQuoteProof=highValueQuote.quoteProof;
 staleHighValueOrder.agreement={...staleHighValueOrder.agreement,name:'Fixture Renter',requestId:'fixture-stale-high-value-cap',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION)};
 const sessionsBeforeStaleCap=captured.length,bookingsBeforeStaleCap=h.tables.get('bookings').length;
 await assert.rejects(checkout.start.handler(ctx,staleHighValueOrder),error=>{
   const detail=error?.data?.message??error?.message??String(error);
   assert.match(detail,/saved-card limit changed/i,`Unexpected stale-cap rejection: ${detail}`);
   return true;
 },
   'A renter must re-accept the £600 limit instead of starting checkout with the old £200 limit');
 assert.equal(captured.length,sessionsBeforeStaleCap,'A stale lower high-value limit cannot create a Stripe payment session');
 assert.equal(h.tables.get('bookings').length,bookingsBeforeStaleCap,'A stale lower high-value limit cannot create a booking');
 console.log('PASS £8,000 equipment quote uses the £600 scaled allowance; stale £200 consent creates no booking or Stripe session.');
 const revisedHighValueOrder = structuredClone(staleHighValueOrder);
 revisedHighValueOrder.items = revisedHighValueOrder.items.map(item => ({...item,start:item.start + 40 * 86400000,end:item.end + 40 * 86400000}));
 const revisedHighValueQuote = await checkout.priceQuote.handler(ctx, {
   items:revisedHighValueOrder.items, customerEmail:revisedHighValueOrder.customer.email,
   fulfilment:'pickup', pickupTime:args.pickupTime, returnTime:args.returnTime,
 });
 revisedHighValueOrder.expectedSavedCardLimit = revisedHighValueQuote.savedCardLimit;
 revisedHighValueOrder.expectedTotalDue = revisedHighValueQuote.combinedTotalDue;
 revisedHighValueOrder.expectedQuoteProof = revisedHighValueQuote.quoteProof;
 revisedHighValueOrder.agreement.requestId = 'fixture-current-high-value-cap';
 const highValueSession = await checkout.start.handler(ctx,revisedHighValueOrder);
 const highValueParams = captured.at(-1);
 const highValueBooking = await h.db.get(highValueParams.metadata.bookingId);
 const highValueSnapshot = JSON.parse(highValueBooking.agreementSnapshot);
 const savedCardSecurity = h.load('shared/savedCardSecurity.ts');
 assert.equal(highValueBooking.stripeCheckoutSessionId,highValueSession.sessionId,'The verified allowance is bound to the exact checkout session');
 assert.equal(highValueSnapshot.particulars.savedCardLimit,600);
 assert.equal(highValueSnapshot.particulars.replacementValues[0].unitPence,800000);
 assert.equal(savedCardSecurity.assertSavedCardConsent(highValueBooking),600,'The actual return claim validator recognises the signed checkout allowance');
 assert.equal(highValueParams.metadata.savedCardLimitPence,'60000');
 assert.equal(highValueParams.payment_intent_data.setup_future_usage,'off_session');
 assert.match(highValueParams.custom_text.submit.message,/up to £600\.00 combined/);
 assert.deepEqual(highValueParams.line_items.map(line=>line.price_data.product_data.name),[highValueListing.title]);
 assert.equal(highValueParams.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0),Math.round(revisedHighValueQuote.combinedTotalDue*100),
   'The hosted charge contains only the rental amount without the £600 allowance');
 assert.equal(highValueSnapshot.particulars.securityPayment,0);
 assert.equal(highValueSnapshot.particulars.securityHold,0);
 const delivery = h.load('convex/delivery.ts');
 const { groupDeliveryItems, TIMED_DELIVERY_PRICING_VERSION } = h.load('shared/deliveryGroups.ts');
 const savedCardState = h.load('convex/savedCardState.ts');
 const bookingStockClaims = h.load('convex/bookingStockClaims.ts');
 const { DELIVERY_TERMS_VERSION } = h.load('shared/rentalAgreement.ts');
 const stockFetch = global.fetch;
 global.fetch = async (target, options) => target === 'https://api.postcodes.io/postcodes/SW1A1AA'
   ? { ok: true, json: async () => ({ result: { latitude: 51.5034, longitude: -0.1276, region: 'London' } }) }
   : stockFetch(target, options);
 const deliveryCtx = {
   ...ctx,
   runAction: async (ref, params) => {
     if (ref === 'delivery.quote') return delivery.quote.handler(deliveryCtx, params);
     if (ref === 'checkout.prepareSavedCard') return checkout.prepareSavedCard.handler(deliveryCtx, params);
     if (ref === 'rmv2_webhook.push') {
       const pending = await h.db.get(params.bookingId);
       assert.equal(pending.status, 'pending_verification');
       assert(h.tables.get('reservations').some(row => row.bookingId === params.bookingId && row.status === 'hold'));
       return { ok: true };
     }
     return ctx.runAction(ref, params);
   },
   runQuery: (ref, params) => ref === 'delivery.specsFor' ? delivery.specsFor.handler(deliveryCtx, params)
     : ref === 'savedCardState.context' ? savedCardState.context.handler(deliveryCtx, params)
     : ref === 'settings.get' ? { acceptingOrders: true, rentalCheckoutEnabled: true, deliveryMarginPct: 0 }
     : ctx.runQuery(ref, params),
   runMutation: (ref, params) => ref === 'bookingStockClaims.prepare' ? bookingStockClaims.prepare.handler(deliveryCtx, params)
     : ref.startsWith('savedCardState.') ? savedCardState[ref.split('.')[1]].handler(deliveryCtx, params)
     : ctx.runMutation(ref, params),
 };
 const deliveryPreviewListing = h.put('listings', {
   ...listing, _id: undefined, title: 'Membership comparison camera', slug: 'membership-comparison-camera',
   pricing: { daily: 400 },
 });
 const deliveryPreviewDay = centsStart + 70 * 86400000;
 const deliveryPreviewInput = {
   ...args,
   items: [{
     ...args.items[0], listingId: deliveryPreviewListing._id, title: deliveryPreviewListing.title,
     start: deliveryPreviewDay, end: deliveryPreviewDay, pickupTime: '10:00', returnTime: '18:00',
   }],
   customerEmail: 'delivery-comparison@example.invalid', fulfilment: 'delivery', deliveryLegs: 'one_way',
   deliveryPostcode: 'SW1A 1AA', address: '1 Test Delivery Street, London SW1A 1AA',
   deliveryPricingVersion: TIMED_DELIVERY_PRICING_VERSION, deliveryFee: undefined,
 };
 const normalDeliveryFetch = global.fetch;
 let postcodeLookupCount = 0;
 global.fetch = async (target, options) => {
   if (target !== 'https://api.postcodes.io/postcodes/SW1A1AA') return normalDeliveryFetch(target, options);
   if (++postcodeLookupCount > 1) return { ok: false, status: 503 };
   return normalDeliveryFetch(target, options);
 };
 try {
   for (const joining of [undefined, { tier: 'pro', intro: 'none' }]) {
     postcodeLookupCount = 0;
     const deliveryPreviewQuote = await checkout.priceQuote.handler(deliveryCtx, {
       ...deliveryPreviewInput, selectedMembership: joining,
     });
     assert.equal(postcodeLookupCount, 1, 'The same courier inputs use one live lookup across plan comparisons');
     assert.equal(typeof deliveryPreviewQuote.quoteProof, 'string', 'Optional comparisons do not lose the payable quote');
     assert.deepEqual(deliveryPreviewQuote.recommendations.map(plan => plan.tier).sort(), ['plus', 'pro', 'studio']);
     assert(deliveryPreviewQuote.recommendations.every(plan => plan.deliverySaving === 0), 'Every plan compares the same gross courier fare');
     assert.equal(deliveryPreviewQuote.membershipOffer?.state, joining ? 'selected' : 'join');
     await assert.rejects(checkout.priceQuote.handler(deliveryCtx, deliveryPreviewInput), error =>
       error.data?.code === 'DELIVERY_QUOTE_UNAVAILABLE' && error.data.retryable === true, 'A later request checks live courier data independently and exposes temporary lookup failure as retryable');
     assert.equal(postcodeLookupCount, 2);
   }
 } finally { global.fetch = normalDeliveryFetch; }
 console.log('PASS delivery membership comparisons share one live courier quote per request, and the next request fails closed when the provider is unavailable.');
 let oneWayFee;
 for (const [index, deliveryLegs] of ['one_way', 'round_trip'].entries()) {
   const day = centsStart + (index + 1) * 5 * 86400000;
   const order = structuredClone(args);
   order.items[0].start = day;
   order.items[0].end = day;
   order.fulfilment = 'delivery';
   order.deliveryLegs = deliveryLegs;
   order.deliveryPricingVersion = TIMED_DELIVERY_PRICING_VERSION;
   order.address = '1 Test Delivery Street, London SW1A  1AA';
   order.deliveryPostcode = 'SW1A 1AA';
   order.customer.email = index === 0 ? 'guest-courier@example.invalid' : centsAccount.email;
   if (index === 1) order.token = centsToken;
   order.checkoutPhotoCapability = stagePhoto(h, order.customer.email).capability;
   order.agreement.requestId = 'fixture-courier-checkout-' + deliveryLegs.replace('_', '-');
   order.agreement.deliveryAccepted = true;
   order.agreement.documents = [
     ...legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION),
     { kind: 'delivery-disclaimer', version: DELIVERY_TERMS_VERSION },
   ];
   const quoteInput = {
     items: order.items, token: order.token, customerEmail: order.customer.email, fulfilment: order.fulfilment,
     pickupTime: order.pickupTime, returnTime: order.returnTime, deliveryLegs, deliveryPostcode: order.deliveryPostcode,
     deliveryPricingVersion: order.deliveryPricingVersion,
   };
   const quote = await checkout.priceQuote.handler(deliveryCtx, { ...quoteInput, address: order.address });
   assert.equal(typeof quote.quoteProof, 'string', 'Matching delivery address authorizes a signed quote');
   assert.equal(quote.securityPolicyVersion, policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
   assert.equal(quote.depositAmount, 0);
   assert.equal(quote.depositHoldAmount, 0);
   assert(quote.deliveryFee > 0);
   if (index === 0) oneWayFee = quote.deliveryFee;
   else assert.equal(quote.deliveryFee, oneWayFee * 2, 'The same courier load and postcode cost twice as much for two legs');
   order.deliveryFee = quote.quotedDeliveryFee;
   order.expectedTotalDue = quote.combinedTotalDue;
   order.expectedSavedCardLimit = quote.savedCardLimit;
   order.expectedQuoteProof = quote.quoteProof;
   const previousCount = captured.length;
   const previousBookings = h.tables.get('bookings').length;
   const estimate = await checkout.priceQuote.handler(deliveryCtx, quoteInput);
   assert.equal(estimate.deliveryFee, quote.deliveryFee);
   assert.equal(estimate.quoteProof, undefined, 'Addressless estimate cannot authorize payment');
   await assert.rejects(checkout.start.handler(deliveryCtx, {
     ...order, items: order.items.map(item => ({ ...item, pickupTime: "18:00", returnTime: "17:00" })),
   }), error => error?.data?.code === "RENTAL_TIME_ORDER_INVALID");
   await assert.rejects(checkout.start.handler(deliveryCtx, { ...order, address: '1 Test Delivery Street, London WC2N 5DU' }), error => error?.data?.code === 'DELIVERY_ADDRESS_MISMATCH' && /same postcode/i.test(error.data.message));
   await assert.rejects(checkout.start.handler(deliveryCtx, { ...order, address: `A, ${order.deliveryPostcode}` }), error => error?.data?.code === 'DELIVERY_ADDRESS_MISMATCH', 'A matching postcode cannot make a delivery fragment payable');
   await assert.rejects(checkout.start.handler(deliveryCtx, { ...order, deliveryFee: order.deliveryFee + 1 }), error => error?.data?.code === 'DELIVERY_QUOTE_CHANGED');
   await assert.rejects(checkout.start.handler(deliveryCtx, { ...order, expectedQuoteProof: estimate.quoteProof }), error => error?.data?.code === 'CHECKOUT_TERMS_CHANGED');
   assert.equal(captured.length, previousCount, 'Rejected delivery requests never create a Stripe session');
   assert.equal(h.tables.get('bookings').length, previousBookings, 'Rejected delivery requests never create a booking');
   const workingFetch = global.fetch;
   try {
     global.fetch = async (target, options) => target === 'https://api.postcodes.io/postcodes/SW1A1AA'
       ? { ok: false, status: 503 }
       : workingFetch(target, options);
     await assert.rejects(checkout.start.handler(deliveryCtx, order), error =>
       error.data?.code === 'DELIVERY_QUOTE_UNAVAILABLE' && error.data.retryable === true,
     'A temporary courier failure at Pay can be retried without changing the order');
     assert.equal(captured.length, previousCount, 'A temporary courier failure creates no Stripe session');
     assert.equal(h.tables.get('bookings').length, previousBookings, 'A temporary courier failure creates no booking');
   } finally {
     global.fetch = workingFetch;
   }

   const result = await checkout.start.handler(deliveryCtx, order);
   assert(result.url);
   const payment = captured.at(-1);
   const booking = h.tables.get('bookings').find(row => row.stripeCheckoutSessionId === result.sessionId);
   assert(booking);
   assert.equal(booking.fulfilment, 'delivery');
   assert.equal(booking.deliveryLegs, deliveryLegs);
   assert.equal(booking.accountId, index === 0 ? undefined : centsAccount._id);
   assert.equal(booking.guestPhone, order.customer.phone, 'The required checkout phone is persisted on the paid booking');
   assert.equal(booking.billingAddress, order.customer.billingAddress, 'The billing contact address is persisted on the paid booking');
   assert.equal(booking.address, order.address, 'The separate delivery destination is persisted on the paid booking');
   assert.equal(booking.deliveryFee, quote.deliveryFee);
   const agreed = JSON.parse(booking.agreementSnapshot).particulars;
   assert.equal(agreed.deliveryTermsAccepted, true);
   assert.equal(agreed.deliveryLegs, deliveryLegs);
   assert.equal(agreed.address, order.address);
   assert.deepEqual(booking.lineItems.map(line => [line.start, line.end, line.pickupTime, line.returnTime]), [[day, day, order.pickupTime, order.returnTime]]);
   const deliveryLabel = index === 0 ? 'One-way delivery · ' : 'Delivery & collection · ';
   const courierLines = payment.line_items.filter(line => line.price_data.product_data.name.startsWith(deliveryLabel));
   assert.equal(courierLines.length, 1, 'Single rental period gets one correctly labelled courier line');
   assert.equal(courierLines[0].price_data.unit_amount, quote.deliveryFee * 100);
   const totalPence = Math.round(quote.combinedTotalDue * 100);
   assert.equal(payment.line_items.reduce((sum, line) => sum + line.price_data.unit_amount * line.quantity, 0), totalPence);
   const paymentIntentId = 'pi-delivery-' + deliveryLegs;
   receivedPayments.set(paymentIntentId, { amount_received: totalPence, currency: 'gbp' });
   const body = JSON.stringify({
     id: 'evt-delivery-' + deliveryLegs, type: 'checkout.session.completed',
     data: { object: {
       id: result.sessionId, metadata: payment.metadata, status: 'complete', mode: 'payment',
       payment_status: 'paid', amount_total: totalPence, currency: 'gbp',
       customer: 'cus_fixture', customer_details: { email: order.customer.email }, payment_intent: paymentIntentId,
     } },
   });
   const sig = webhooks.generateTestHeaderString({ payload: body, secret: process.env.STRIPE_WEBHOOK_SECRET });
   assert.equal(await checkout.stripeWebhook.handler(deliveryCtx, { body: body + ' ', sig }), false, 'Tampering invalidates the Stripe HMAC');
   assert.equal(booking.status, 'pending_payment');
   assert.equal(booking.checkoutPaidAt, undefined, 'An invalid webhook never records a receipt');
   assert.equal(await checkout.stripeWebhook.handler(deliveryCtx, { body, sig }), true);
   assert.equal(booking.status, 'pending_verification');
   assert.equal(booking.checkoutPaymentAmountPence, totalPence);
   assert.equal(booking.stripePaymentIntentId, paymentIntentId);
   assert.equal(booking.savedCardStatus, 'saved');
   const readHolds = () => h.tables.get('reservations').filter(row => row.bookingId === booking._id && row.status === 'hold');
   const readVerificationNotices = () => (h.tables.get('rental_email_deliveries') ?? [])
     .filter(row => row.bookingId === booking._id && ['paid_verification', 'verification_reminder'].includes(row.kind));
   const holds = structuredClone(readHolds());
   assert.equal(holds.length, 1, 'A paid delivery booking retains its stock hold');
   assert.equal(holds[0].holdExpiresAt, undefined, 'A paid stock hold no longer has the unpaid expiry');
   const notices = structuredClone(readVerificationNotices());
   assert.equal(notices.length, 2, 'Payment records one notice and one verification reminder');
   const checkoutPaidAt = booking.checkoutPaidAt;
   assert.equal(await checkout.stripeWebhook.handler(deliveryCtx, { body, sig }), true, 'Stripe redelivery is acknowledged');
   assert.equal(booking.status, 'pending_verification');
   assert.equal(booking.checkoutPaidAt, checkoutPaidAt);
   assert.equal(h.tables.get('bookings').length, previousBookings + 1);
   assert.equal(captured.length, previousCount + 1);
   assert.deepEqual(readHolds(), holds, 'A duplicate paid webhook cannot duplicate or shorten a stock hold');
   assert.deepEqual(readVerificationNotices(), notices, 'A duplicate paid webhook cannot create new verification notices');
 }
 const sharedPickup = centsStart + 20 * 86400000;
 await h.db.patch(unit._id, { quantityOwned: 2 });
 const timedOrder = structuredClone(args);
 timedOrder.customer.email = 'timed-courier@example.invalid';
 timedOrder.checkoutPhotoCapability = stagePhoto(h, timedOrder.customer.email).capability;
 timedOrder.fulfilment = 'delivery';
 timedOrder.deliveryLegs = 'one_way';
 timedOrder.deliveryPricingVersion = TIMED_DELIVERY_PRICING_VERSION;
 timedOrder.address = '1 Test Delivery Street, London SW1A 1AA';
 timedOrder.deliveryPostcode = 'SW1A 1AA';
 timedOrder.items = [sharedPickup, sharedPickup + 86400000].map(returnDate => ({
   ...args.items[0], start: sharedPickup, end: returnDate,
   pickupTime: timedOrder.pickupTime, returnTime: timedOrder.returnTime,
 }));
 timedOrder.agreement = {
   ...args.agreement,
   requestId: 'fixture-courier-checkout-timed',
   deliveryAccepted: true,
   documents: [
     ...legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION),
     { kind: 'delivery-disclaimer', version: DELIVERY_TERMS_VERSION },
   ],
 };
 const timedInput = {
   items: timedOrder.items, customerEmail: timedOrder.customer.email, fulfilment: timedOrder.fulfilment,
   deliveryLegs: timedOrder.deliveryLegs, deliveryPostcode: timedOrder.deliveryPostcode, address: timedOrder.address,
 };
 const periodQuote = await delivery.quote.handler(deliveryCtx, {
   postcode: timedInput.deliveryPostcode, deliveryLegs: timedInput.deliveryLegs,
   groups: groupDeliveryItems(timedInput.items),
 });
 const timedQuote = await checkout.priceQuote.handler(deliveryCtx, {
   ...timedInput, deliveryPricingVersion: timedOrder.deliveryPricingVersion,
 });
 const versionlessQuote = await checkout.priceQuote.handler(deliveryCtx, timedInput);
 assert.equal(periodQuote.fee, 32, 'Two independent date-only estimates would total £32');
 assert.equal(timedQuote.quotedDeliveryFee, 19, 'One motorcycle fare covers both items in the same trip');
 assert.equal(versionlessQuote.quotedDeliveryFee, timedQuote.quotedDeliveryFee, 'Omitting the version on a timed checkout cannot select older pricing');
 assert.equal(typeof timedQuote.quoteProof, 'string', 'An exact timed delivery quote can be accepted');
 timedOrder.deliveryFee = timedQuote.quotedDeliveryFee;
 timedOrder.expectedTotalDue = timedQuote.combinedTotalDue;
 timedOrder.expectedSavedCardLimit = timedQuote.savedCardLimit;
 timedOrder.expectedQuoteProof = timedQuote.quoteProof;
 const timedSessionCount = captured.length;
 const timedBookingCount = h.tables.get('bookings').length;
 const splitDelivery = {
   ...timedInput,
   items: [
     timedInput.items[0],
     { ...timedInput.items[1], end: sharedPickup, pickupTime: '11:00' },
   ],
 };
 const splitEstimate = await delivery.quote.handler(deliveryCtx, {
   postcode: splitDelivery.deliveryPostcode, deliveryLegs: splitDelivery.deliveryLegs,
   groups: groupDeliveryItems(splitDelivery.items),
 });
 const splitQuote = await checkout.priceQuote.handler(deliveryCtx, splitDelivery);
 assert.equal(splitEstimate.fee, 19, 'The estimate sees both items grouped by their common date range');
 assert.equal(splitQuote.quotedDeliveryFee, 32, 'Exact clocks require two motorcycle trips even with no client pricing version');
 for (const deliveryPricingVersion of [undefined, TIMED_DELIVERY_PRICING_VERSION]) {
   await assert.rejects(checkout.start.handler(deliveryCtx, {
     ...timedOrder, deliveryPricingVersion, items: splitDelivery.items, deliveryFee: splitEstimate.fee,
     expectedTotalDue: splitQuote.combinedTotalDue, expectedSavedCardLimit: splitQuote.savedCardLimit, expectedQuoteProof: splitQuote.quoteProof,
   }), error => error?.data?.code === 'DELIVERY_QUOTE_CHANGED');
 }
 assert.equal(captured.length, timedSessionCount, 'A smaller date-only estimate cannot create a Stripe session');
 assert.equal(h.tables.get('bookings').length, timedBookingCount, 'A smaller date-only estimate cannot create a booking');
 const timedResult = await checkout.start.handler(deliveryCtx, timedOrder);
 assert.equal(captured.length, timedSessionCount + 1);
 const timedSession = captured.at(-1);
 const timedBooking = h.tables.get('bookings').find(row => row.stripeCheckoutSessionId === timedResult.sessionId);
 assert.equal(timedBooking?.deliveryFee, timedQuote.deliveryFee);
 const penceFor = lines => lines.reduce((sum, line) => sum + line.quantity * line.price_data.unit_amount, 0);
 assert.equal(penceFor(timedSession.line_items.filter(line => line.price_data.product_data.name.startsWith('One-way delivery · '))), 1900);
 assert.equal(penceFor(timedSession.line_items), Math.round(timedQuote.combinedTotalDue * 100));
 console.log('PASS timed mixed-period delivery: one shared courier charge in the signed quote, booking and Stripe Checkout Session.');
 const legacyDeliveryCtx = {
   ...deliveryCtx,
   runAction: (ref, params) => ref === 'delivery.quote'
     ? delivery.quote.handler(deliveryCtx, {
       ...params, groups: params.groups.map(({ itemClocks, ...group }) => group),
     })
     : deliveryCtx.runAction(ref, params),
 };
 const legacyOrder = {
   ...structuredClone(timedOrder), deliveryPricingVersion: undefined,
   checkoutPhotoCapability: stagePhoto(h, timedOrder.customer.email).capability,
   items: splitDelivery.items.map(item => ({
     ...item, start: item.start + 10 * 86400000, end: item.end + 10 * 86400000,
   })),
   agreement: { ...timedOrder.agreement, requestId: 'fixture-courier-checkout-legacy-retry' },
 };
 const legacyInput = { ...splitDelivery, items: legacyOrder.items };
 const oldQuote = await checkout.priceQuote.handler(legacyDeliveryCtx, legacyInput);
 const newQuote = await checkout.priceQuote.handler(deliveryCtx, legacyInput);
 assert.equal(oldQuote.quotedDeliveryFee, 19);
 assert.equal(newQuote.quotedDeliveryFee, 32);
 legacyOrder.deliveryFee = oldQuote.quotedDeliveryFee;
 legacyOrder.expectedTotalDue = oldQuote.combinedTotalDue;
 legacyOrder.expectedSavedCardLimit = oldQuote.savedCardLimit;
 legacyOrder.expectedQuoteProof = oldQuote.quoteProof;
 const legacyResult = await checkout.start.handler(legacyDeliveryCtx, legacyOrder);
 sessions.get(legacyResult.sessionId).payment_status = 'unpaid';
 const legacyPayment = captured.at(-1);
 const replayCounts = { sessions: captured.length, bookings: h.tables.get('bookings').length };
 const replay = await checkout.start.handler(deliveryCtx, legacyOrder);
 assert.deepEqual(replay, legacyResult, 'The same acceptance reopens the existing pre-cutover Stripe session');
 assert.equal(captured.length, replayCounts.sessions);
 assert.equal(h.tables.get('bookings').length, replayCounts.bookings);
 assert.equal(penceFor(legacyPayment.line_items), Math.round(oldQuote.combinedTotalDue * 100), 'The previously accepted total is unchanged');
 console.log('PASS matching pre-cutover Stripe session recovery: existing accepted fare, no new booking or session.');
 console.log('PASS actual new-policy quote → checkout → paid pending-verification state: plain, refund credit, paid member and referral; exact v14 acceptance, £50 cash always protected, saved-card reuse, truthful Stripe text and physical allocation. Synthetic transport/data only.');
 console.log('PASS guest one-way and signed-in round-trip delivery: matching address proof, exact courier charge and label, signed terms and dates, paid pending-verification booking and held stock, with Stripe HMAC verification and safe duplicate webhook replay. Synthetic transport/data only.');
}finally{global.fetch=realFetch}})().catch(e=>{console.error(e);process.exitCode=1});

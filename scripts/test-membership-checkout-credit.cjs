const assert = require('node:assert/strict');
const harness=require('./lib/rentalTestHarness.cjs');
const {load,db,put,setMock}=harness;
const {stagePhoto}=require('./lib/checkoutPhotoFixture.cjs');
function createPending(args){return bookings.createPending.handler(ctx,{...args,checkoutPhotoCapabilityHash:stagePhoto(harness,args.customerEmail).capabilityHash});}
const realNow=Date.now,now=realNow();Date.now=()=>now;
const mail=[];setMock('./mailer',{sendBusinessMailTracked:async m=>{mail.push(m);return {sent:true,resendEmailId:'resend-fixture'}}});
const billing=load('convex/membershipBenefits.ts'),bookings=load('convex/bookings.ts'),checkout=load('convex/checkout.ts'),accounts=load('convex/accounts.ts');
const {calculateRentalPrice}=load('convex/lib/rentalPrice.ts'),catalog=load('convex/catalog.ts');
const {MEMBERSHIP_TERMS_VERSION,TIERS}=load('shared/membership.ts');
const {agreementsForSecurityPolicy}=load('src/lib/legal.ts');
const {currentRentalSecurityPolicy}=load('shared/rentalSecurity.ts');
const {shouldResetMembershipPreference}=load('shared/membershipSelection.ts');
const {checkoutMembershipCredit}=load('shared/checkoutMembershipCredit.ts');
for(const debt of [-1,0.5,NaN,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>checkoutMembershipCredit('plus','none',10000,debt),/needs reconciliation/i,'an invalid debt must not produce an immediate-credit quote');
assert.throws(()=>checkoutMembershipCredit('plus','none',0.5,0),/needs reconciliation/i);
// Render the actual card with a signed-in account and actual handler quotes.
// Only the account context and decorative leaves are isolated for this test.
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path');
let renderingAccount=null;
const uiModule={exports:{}};
const uiCode=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/components/CheckoutMembership.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
new Function('require','module','exports',uiCode)(name=>{
 if(name==='@/lib/membership')return load('shared/membership.ts');
 if(name==='./account/AccountProvider')return {useAccount:()=>({me:renderingAccount})};
 if(name==='./SubscriptionBenefitSymbol')return {SubscriptionBenefitSymbol:()=>null};
 if(name==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};
 return require(name);
},uiModule,uiModule.exports);
function renderQuotedHook(quote,member,variant='basket'){
 renderingAccount=member;
 return renderToStaticMarkup(React.createElement(uiModule.exports.CheckoutMembership,{variant,suggestions:quote?.recommendations,selected:null,onChange:()=>{},appliedSavings:quote}));
}
const visibleStudioSaving = /<strong[^>]*aria-label="Subscribe to save £39\.70"[^>]*><span data-money-part="currency">£<\/span><span data-money-part="integer">39<\/span><span data-money-part="decimal">\.<\/span><span data-money-part="fraction">70<\/span><\/strong>/;
const unit=put('inventory_units',{name:'Camera',quantityOwned:100,active:true});
const camera=put('listings',{active:true,title:'Camera',pricing:{daily:300},depositAmount:1000,components:[{inventoryUnitId:unit._id,qty:1}]});
let account;
const ctx={db,scheduler:{runAfter:async()=>{}},runQuery:async(ref,args)=>{
 if(ref==='settings.get')return {rentalCheckoutEnabled:true};
 if(ref==='accounts._byEmail')return load('convex/accounts.ts')._byEmail.handler({db},args);
 if(ref==='accounts._byToken'){
  const session=await db.query('sessions').withIndex('by_token',q=>q.eq('token',args.token)).first();
  if(session?.accountId===account?._id)return accounts._byToken.handler({db},args);
  return account;
 }
 if(ref==='catalog.repriceLines')return catalog.repriceLines.handler({db},args);
 if(ref==='bookings.availableCheckoutCredit')return bookings.availableCheckoutCredit.handler({db},args);
 throw Error('Unexpected query '+ref);
}};
const input=()=>({items:[{listingId:camera._id,title:'Camera',start:Date.UTC(2027,0,4),end:Date.UTC(2027,0,4),qty:1,total:1,deposit:1}],token:'fixture',customerEmail:account.email,fulfilment:'pickup',pickupTime:'10:00',protection:'verify'});
async function prepare(tier='plus') {
 const args=input(),price=await calculateRentalPrice(ctx,{...args,customer:{email:account.email},selectedMembership:{tier,intro:'none'}});
 const reservation=await billing.reserveCheckout.handler(ctx,{accountId:account._id,tier,intro:'none',requestId:'r-'+account._id,termsVersion:MEMBERSHIP_TERMS_VERSION});
 const securityPolicyVersion=currentRentalSecurityPolicy(process.env);
 assert.equal(price.securityPolicyVersion,securityPolicyVersion,'the membership checkout quote uses the active security policy');
 const pendingArgs={pricingVersion:price.pricingVersion,benefitKind:price.benefitKind,refundCreditApplied:price.refundCreditApplied,earnedCreditApplied:price.earnedCreditApplied,customerEmail:account.email,customerName:'Synthetic Membership Renter',billingAddress:'1 Synthetic Street, London SW1A 1AA',phone:'+447700900123',fulfilment:'pickup',pickupTime:args.pickupTime,returnTime:'18:00',deliveryFee:0,lineItems:price.items.map(i=>({listingId:i.listingId,title:i.title,start:i.start,end:i.end,qty:1,lineTotal:i.total})),subtotal:price.subtotal,depositAmount:price.depositAmount,securityPolicyVersion,savedCardLimit:price.savedCardLimit,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementName:'Synthetic Membership Renter',agreementRequestId:`membership-checkout-${account._id}`,agreementDocs:agreementsForSecurityPolicy(securityPolicyVersion,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true'),discount:price.totalReduction,total:price.totalBeforeCredit,expectedTotalDue:price.totalDue,accountId:account._id,accountAccessRequired:false,creditAccountId:account._id,membershipCheckoutId:reservation._id,membershipCreditApplied:price.membershipCreditApplied,membershipSignupOfferSaving:price.membershipSignupOfferSaving,currency:'GBP'};
 const pending=await createPending(pendingArgs);
 const retry=await createPending(pendingArgs);
 assert.equal(retry.bookingId,pending.bookingId,'a repeated accepted checkout request reuses the same pending booking');
 assert.equal(retry.reused,true,'the idempotent request does not reserve a second membership or rental checkout');
 await billing.bindCheckout.handler(ctx,{id:reservation._id,sessionId:'cs-'+account._id,bookingId:pending.bookingId});
 await billing.syncSubscription.handler(ctx,{accountId:account._id,subscriptionId:'sub-'+account._id,tier,status:'active',subscriptionCreatedAt:now,cancelAtPeriodEnd:false,checkoutId:reservation._id});
 return {price,reservation,booking:await db.get(pending.bookingId)};
}
async function pay(fixture,fee=1900,historical={}) {
 const args={accountId:account._id,subscriptionId:account.stripeSubscriptionId,invoiceId:'in-'+account._id,paidMembershipPence:fee,periodEnd:now+30*86400000,checkoutId:fixture.reservation._id,...historical};
 const id=await billing.grantPaidInvoice.handler(ctx,args);
 assert.equal(await billing.grantPaidInvoice.handler(ctx,args),id,'duplicate payment cannot mint credit twice');
 await assert.rejects(billing.grantPaidInvoice.handler(ctx,{...args,invoiceId:'second-'+account._id}),/already settled/);
 return {args,grant:await db.get(id),credit:await db.get((await db.get(id)).creditId)};
}
async function passDidit(fixture) {
 await db.patch(fixture.booking._id,{idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:now,diditDecisionAt:now,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
}
async function recordRentalPayment(fixture,paymentIntentId='pi-rental-fixture') {
 const sessionId='cs-rental-'+fixture.booking._id;
 await db.patch(fixture.booking._id,{savedCardStatus:'saved',savedCardCustomerId:'cus-membership-fixture',savedCardPaymentMethodId:'pm-membership-fixture'});
 fixture.booking._creationTime=now;
 await bookings.placeHolds.handler(ctx,{bookingId:fixture.booking._id,ttlMs:60000});
 await bookings.bindCheckoutSession.handler(ctx,{bookingId:fixture.booking._id,sessionId});
 await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:fixture.booking._id,sessionId,paymentIntentId,amountTotalPence:fixture.booking.checkoutExpectedAmountPence,currency:'GBP',paymentStatus:'paid'});
 return paymentIntentId;
}
(async()=>{
 assert(!renderQuotedHook(undefined,null).includes('membership-upsell'),'Initial loading must not show an empty savings card');
 assert.equal(renderQuotedHook(undefined,null),'','No fallback membership chooser before a savings quote');
 assert.equal(renderQuotedHook(undefined,null,'checkout'),'','Checkout offers nothing before a positive authoritative quote');
for(const tier of TIERS){
 const html=renderQuotedHook({membershipNetSaving:1,recommendations:[{tier:tier.key,netSaving:1}]},null,'checkout');
 const list=html.match(/<ul[^>]*data-testid="membership-pitch-benefits"[^>]*>[\s\S]*?<\/ul>/)?.[0];
 assert(list,`${tier.name} checkout recommendation presents its benefits`);
 assert.equal((list.match(/<li\b/g)||[]).length,4,`${tier.name} checkout presents four benefits`);
 const plainBenefits=list.replace(/<[^>]*>/g,'').replace(/<!--.*?-->/g,'');
 assert(plainBenefits.includes(tier.key==='studio'?'One London delivery included monthly':`${tier.deliveryPct}% off future delivery`));
 assert(plainBenefits.includes(tier.key==="plus" ? `£${tier.monthlyCredit.toFixed(2)} credit per paid month` : `£${tier.monthlyCredit.toFixed(2)} monthly rental credit`));
 if(tier.key==="plus") {
  assert(plainBenefits.includes("Use credit on gear"));
  assert(plainBenefits.includes("£15 Film Fund entry"));
 } else {
  assert(plainBenefits.includes("Weekend deals"));
  assert(plainBenefits.includes("Film Fund entry included when open"));
 }
}
 account=put('accounts',{email:'thresholds@example.invalid'});
 for(const [spend,tier] of [[99,null],[100,'plus'],[199,'plus'],[200,'pro'],[299,'pro'],[300,'studio']]) {
  camera.pricing.daily=spend;
  const quote=await checkout.priceQuote.handler(ctx,input());
  const checkoutHtml=renderQuotedHook(quote,account,'checkout');
  assert(!checkoutHtml.includes('membership-chooser'),'Checkout must never offer a manual plan chooser');
  assert(!checkoutHtml.includes('membership-plan-'),'Checkout must show one recommended plan, not plan choices');
  if (quote.recommendations.some(o=>o.netSaving>0)) {
   const offer=quote.recommendations.find(o=>o.netSaving>0);
   assert.deepEqual(quote.membershipOffer,{tier:offer.tier,netSaving:offer.netSaving,state:'join'});
   const staleUiAccount={...account,membershipActive:true,membershipTier:'studio'};
   const html=renderQuotedHook(quote,staleUiAccount);
   assert(!html.includes('membership-chooser'),'The entire booking flow uses one recommendation');
   assert(html.includes('Subscribe to save £'+offer.netSaving.toFixed(2)),'Finished server quote must keep its heading even when client account context differs');
   assert(html.includes('data-testid="add-membership"'),'Server join offer must remain selectable rather than becoming an existing-member card');
   assert(checkoutHtml.includes('Subscribe to save £'+offer.netSaving.toFixed(2)));
   assert.equal((checkoutHtml.match(/data-testid="add-membership"/g)||[]).length,1);
   assert(checkoutHtml.includes('I agree to the'),'One-click recurring-payment consent must be visible');
   assert(checkoutHtml.includes('membership-savings-amount'),'Checkout savings amount must be prominent');
   const checkoutBenefits=checkoutHtml.match(/<ul[^>]*data-testid="membership-pitch-benefits"[^>]*>[\s\S]*?<\/ul>/)?.[0];
   assert(checkoutBenefits,'The compact checkout subscription pitch visibly lists its benefits');
   assert.equal((checkoutBenefits.match(/<li\b/g)||[]).length,4,'The quoted offer retains all four benefits for its tier');
  } else {
   assert.equal(checkoutHtml,'','No actual net saving means no checkout offer or fallback button');
  }
  assert.equal(quote.recommendations[0]?.tier??null,tier,'threshold uses rental charges, not the much larger security/hold');
  if(tier)assert.equal(quote.recommendations[0].intro,'none','weekday offer starts paid membership to use credit now');
 }
 camera.pricing.daily=300;
 const manyItems={...input(),items:Array.from({length:21},()=>({...input().items[0]}))};
 const withoutMembership=await checkout.priceQuote.handler(ctx,manyItems);
 assert.equal(withoutMembership.items.length,21,'A representable payment-mode basket remains quotable');
 assert.equal(withoutMembership.recommendations.length,0,'A membership that would exceed Stripe’s one-time line cap is not advertised');
 await assert.rejects(checkout.priceQuote.handler(ctx,{...manyItems,selectedMembership:{tier:'plus',intro:'none'}}),/too many separate charges/i,'An unrepresentable subscription quote is rejected before payment');
 account=put('accounts',{email:'renewed-studio-headline@example.invalid',membershipTier:'studio',membershipActive:true});
 const renewedCredit=put('credits',{accountId:account._id,amount:128.7,remaining:128.7,kind:'earned',createdAt:now,expiresAt:now+86400000,status:'active'});
 const renewedQuote=await checkout.priceQuote.handler(ctx,input());
 assert.equal(renewedQuote.earnedCreditApplied,128.7);
 assert.equal(renewedQuote.membershipNetSaving,0,'Previously earned credit pays the bill and is not a new membership saving');
 assert(!renderQuotedHook(renewedQuote,account).includes('Subscribe to save £128.70'));
 assert.equal(renewedQuote.membershipFee,0,'Do not subtract or bill another membership month for an existing subscriber');
 await db.patch(renewedCredit._id,{remaining:10});
 const partialRenewedQuote=await checkout.priceQuote.handler(ctx,input());
 assert.equal(partialRenewedQuote.membershipNetSaving,0,'Partial account credit is funding rather than a saving');
 put('credits',{accountId:account._id,amount:280,remaining:280,kind:'refund',createdAt:now,expiresAt:now+86400000,status:'active'});
 const refundAndEarnedQuote=await checkout.priceQuote.handler(ctx,input());
 assert.equal(refundAndEarnedQuote.refundCreditApplied,280);
 assert.equal(refundAndEarnedQuote.membershipNetSaving,0,'Neither refund nor earned credit is a subscription saving');
 await db.patch(renewedCredit._id,{remaining:0});
 const noRenewedCredit=await checkout.priceQuote.handler(ctx,input());
 assert.equal(noRenewedCredit.membershipNetSaving,0,'No applied earned credit or price benefit means no invented saving');
 assert(!renderQuotedHook(noRenewedCredit,account).includes('membership-upsell'),'No blank active-member discount card after a zero-saving quote');
 assert(!renderQuotedHook(noRenewedCredit,account).includes('Subscribe to save £'),'No fabricated saving when only refund credit remains');
 // A restored Studio choice can lose money while Starter saves money after
 // refund credits. It must not blank the profitable offer or preserve consent.
 account=put('accounts',{email:'restored-refund@example.invalid'});
 camera.pricing.daily=100;
 put('credits',{accountId:account._id,amount:80,remaining:80,kind:'refund',createdAt:now,expiresAt:now+86400000,status:'active'});
 const restoredQuote=await checkout.priceQuote.handler(ctx,{...input(),selectedMembership:{tier:'studio',intro:'none'}});
 assert.equal(restoredQuote.membershipNetSaving,-79);
 assert.equal(restoredQuote.recommendations[0].tier,'plus');
 assert.equal(restoredQuote.recommendations[0].netSaving,1);
 assert.equal(shouldResetMembershipPreference({tier:'studio',intro:'none',termsAccepted:false},restoredQuote),true);
 assert.equal(shouldResetMembershipPreference({tier:'studio',intro:'none',termsAccepted:true},restoredQuote),false,'Never replace a plan explicitly confirmed in this checkout');
 assert.equal(shouldResetMembershipPreference({tier:'studio',intro:'none',termsAccepted:false},{...restoredQuote,membershipNetSaving:1}),false,'Profitable selected plans stay selected');
 assert.equal(shouldResetMembershipPreference({tier:'studio',intro:'none',termsAccepted:false},{...restoredQuote,recommendations:[]}),false,'No substitute offer means the old plan remains manageable');
 assert.equal(shouldResetMembershipPreference(null,restoredQuote),false);
 // The reported £375 rental must deduct both credits before adding the
 // first month and refundable deposit. Authorisation is never a charge.
 account=put('accounts',{email:'reported-checkout-total@example.invalid'});
 camera.pricing.daily=375;camera.depositAmount=1620;
 const reportedBase=await checkout.priceQuote.handler(ctx,input());
 const reportedSelected=await checkout.priceQuote.handler(ctx,{...input(),selectedMembership:{tier:'studio',intro:'none'}});
 assert.equal(reportedBase.combinedTotalDue,375);
 assert.equal(reportedSelected.membershipSignupOfferSaving,10);
 assert.equal(reportedSelected.membershipCreditApplied,128.7);
 assert.equal(reportedSelected.totalDue-reportedSelected.depositAmount,236.3);
 assert.equal(reportedSelected.membershipFee,99);
 assert.equal(reportedSelected.depositAmount,0);
 assert.equal(reportedSelected.depositHoldAmount,0);
 assert.equal(reportedSelected.combinedTotalDue,335.3);
 assert.equal(Math.round((reportedBase.combinedTotalDue-reportedSelected.combinedTotalDue)*100)/100,39.7);
 camera.depositAmount=1000;
 // Regression for the real five-line £1,905 basket: a retired £45 gear
 // offer must no longer suppress the actual £39.70 Studio net saving.
 account=put('accounts',{email:'retired-gear-offer@example.invalid'});
 camera.pricing.daily=1625;camera.itemType='camera-body';
 const extras=[['Tripod',90,'tripod'],['Filter',50,'nd-filter'],['Monitor',80,'monitor'],['Light',60,'light']]
   .map(([title,daily,itemType])=>put('listings',{active:true,title,pricing:{daily},itemType,depositAmount:1000,components:[]}));
 const restoredBasket={...input(),items:[...input().items,...extras.map(l=>({listingId:l._id,title:l.title,start:Date.UTC(2027,0,4),end:Date.UTC(2027,0,4),qty:1,total:l.itemType==='tripod'?45:l.pricing.daily,deposit:1,...(l.itemType==='tripod'?{offerType:'tripod50'}:{})}))]};
 assert.deepEqual(await load('convex/offers.ts').forCart.handler(ctx,{items:restoredBasket.items}),[],'No retired gear discounts may be advertised');
 const retiredBase=await checkout.priceQuote.handler(ctx,restoredBasket);
 assert.equal(retiredBase.subtotal,1905);
 assert.equal(retiredBase.items[1].total,90,'Saved discounted client prices and offer markers cannot revive a retired offer');
 assert.equal(retiredBase.benefitKind,'none');assert.equal(retiredBase.totalReduction,0);
 assert.deepEqual(retiredBase.membershipOffer,{tier:'studio',netSaving:39.7,state:'join'});
 for(const variant of ['basket','drawer','checkout'])assert.match(renderQuotedHook(retiredBase,account,variant),visibleStudioSaving);
 const retiredSelected=await checkout.priceQuote.handler(ctx,{...restoredBasket,selectedMembership:{tier:'studio',intro:'none'}});
 assert.equal(retiredSelected.membershipCreditApplied,128.7);assert.equal(retiredSelected.membershipSignupOfferSaving,10);
 assert.equal(retiredSelected.combinedTotalDue-retiredSelected.depositAmount,1865.3,'Savings includes the £99 subscription fee and excludes security');
 extras[0].quietDeal=50;
 const legacyDealIgnored=await checkout.priceQuote.handler(ctx,restoredBasket);
 assert.equal(legacyDealIgnored.benefitKind,'none');assert.equal(legacyDealIgnored.totalReduction,0);
 assert.deepEqual(legacyDealIgnored.membershipOffer,{tier:'studio',netSaving:39.7,state:'join'},'A stale Quiet Deal cannot suppress valid membership benefits');
 assert.equal(legacyDealIgnored.recommendations.find(r=>r.tier==='studio').netSaving,39.7);
 assert.match(renderQuotedHook(legacyDealIgnored,account),visibleStudioSaving,'A legacy deal field cannot replace a genuine membership saving');
 extras[0].quietDeal=undefined;
 account=put('accounts',{email:'large@example.invalid'});camera.pricing.daily=300;
 const large=await checkout.priceQuote.handler(ctx,input());assert.equal(large.recommendations[0].netSaving,39.7);
 camera.pricing.daily=100;account=put('accounts',{email:'starter-immediate@example.invalid'});
 const f=await prepare();assert.equal(f.price.membershipCreditApplied,20.9);assert.equal(f.price.membershipSignupOfferSaving,5);assert.equal(f.price.combinedTotalDue,f.price.depositAmount+93.1);
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),0,'unpaid credit is unavailable to other rentals');
 await passDidit(f);
 await assert.rejects(bookings.confirm.handler(ctx,{bookingId:f.booking._id}),/successful reusable-card setup/,'the current policy requires a completed SetupIntent before confirmation');
 await db.patch(f.booking._id,{savedCardStatus:'saved',savedCardCustomerId:'cus_membership_fixture',savedCardPaymentMethodId:'pm_membership_fixture'});
 await assert.rejects(bookings.confirm.handler(ctx,{bookingId:f.booking._id}),/has not settled/,'an accepted membership credit is not treated as settled before its verified invoice grant');
 assert.equal(f.price.depositAmount,0,"first checkout never takes security money");account.membershipTier='studio';const receipt=await pay(f,1900,{historicalBonusPercent:10,historicalPriceId:'price_fixture',historicalTermsVersion:'fixture'});account.membershipTier='plus';assert.equal(receipt.grant.earnedCreditPence,2090,'first-month checkout uses invoice terms even if the current tier changes');assert.equal(account.membershipPerksPendingBookingId,f.booking._id);assert.equal(load("shared/membership.ts").paidDepositExempt(account),false);assert.equal(load("shared/membership.ts").membershipRentalBenefitsActiveNow(account),false,'the attached membership checkout does not unlock recurring benefits while its first rental is pending');assert.equal(receipt.credit.remaining,0);assert.equal(!!account.membershipSignupOfferUsed,true);
 const rentalPaymentIntent=await recordRentalPayment(f);
 await bookings.confirm.handler(ctx,{bookingId:f.booking._id,paymentIntentId:rentalPaymentIntent});
 const firstRentalConfirmedAt=account.firstRentalPaidAt;
 await bookings.confirm.handler(ctx,{bookingId:f.booking._id,paymentIntentId:rentalPaymentIntent});
 assert.equal(receipt.credit.remaining,0,'confirm does not spend first-month credit twice');assert.equal(account.membershipPerksPendingBookingId,undefined);assert(Number.isSafeInteger(firstRentalConfirmedAt),'successful first-booking confirmation records the first paid-rental marker');assert.equal(load('shared/membership.ts').membershipRentalBenefitsActiveNow(account),false,'paid confirmation alone does not unlock recurring membership benefits before a clean return');
 assert.equal(account.firstRentalPaidAt,firstRentalConfirmedAt,'replaying the same booking confirmation does not reset the first-rental activation point');
 mail.length=0;
 const previousInvoiceSecret=process.env.INVOICE_SECRET;
 process.env.INVOICE_SECRET='fixture-only-invoice-secret';
 const invoiceSnapshot=await bookings.invoiceData.handler(ctx,{bookingId:f.booking._id,key:process.env.INVOICE_SECRET});
 assert(invoiceSnapshot,'a verified settled rental supplies the original invoice snapshot');
 await bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:f.booking._id,snapshot:invoiceSnapshot});
 delete process.env.INVOICE_SECRET;
 await load('convex/invoice.ts').invoiceEmail.handler({
  runQuery:async(ref,args)=>{assert.equal(ref,'bookings.receiptContext');return bookings.receiptContext.handler(ctx,args)},
  runMutation:async(ref,args)=>{
   if(ref==='bookings.saveInitialInvoiceSnapshot')return load('convex/bookings.ts').saveInitialInvoiceSnapshot.handler(ctx,args);
   if(ref==='emailInbox.prepareRentalContextEmail'){
    assert.equal(args.bookingId,f.booking._id);assert.equal(args.recipientEmail,account.email);
    return {ok:true,state:'claimed',providerId:`fixture-${args.deliveryKey}`,replyTo:'reply@example.invalid'};
   }
   if(ref==='emailInbox.finishRentalContextEmail'){
    assert.equal(args.bookingId,f.booking._id);assert.equal(args.result,'sent');return true;
   }
   throw Error('Unexpected invoice email mutation '+ref);
  },
 },{bookingId:f.booking._id});
 if(previousInvoiceSecret!==undefined)process.env.INVOICE_SECRET=previousInvoiceSecret;
 assert(mail[0].html.includes('Account credit above includes £20.90 from your first subscription month'),'receipt email reads the real internal credit breakdown');
 await billing.grantPaidInvoice.handler(ctx,{...receipt.args,checkoutId:undefined,invoiceId:'renewal-'+account._id});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),20.9,'renewal grants full monthly credit');
 account.membershipCreditDebtPence=-1;
 await assert.rejects(bookings._finalizeCancellation.handler(ctx,{bookingId:f.booking._id,accountId:account._id,mode:'refund',refundAmount:f.booking.total,creditAmount:f.booking.creditApplied,currency:'GBP'}),/debt needs reconciliation/i,'a corrupt debt cannot generate extra cancellation credit');
 delete account.membershipCreditDebtPence;
 await bookings._finalizeCancellation.handler(ctx,{bookingId:f.booking._id,accountId:account._id,mode:'refund',refundAmount:f.booking.total,creditAmount:f.booking.creditApplied,currency:'GBP'});
 await bookings._finalizeCancellation.handler(ctx,{bookingId:f.booking._id,accountId:account._id,mode:'refund',refundAmount:f.booking.total,creditAmount:f.booking.creditApplied,currency:'GBP'});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),41.8,'cancel restores used credit exactly once');
 await billing.revokeRefundedInvoice.handler(ctx,{invoiceId:receipt.args.invoiceId,membershipRefundedPence:1900});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),20.9,'membership refund revokes restored first-month credit but preserves renewal credit');
 account=put('accounts',{email:'reverse-before-cancel@example.invalid'});const second=await prepare();const paid=await pay(second);await passDidit(second);await bookings.confirm.handler(ctx,{bookingId:second.booking._id,paymentIntentId:await recordRentalPayment(second)});
 await billing.revokeRefundedInvoice.handler(ctx,{invoiceId:paid.args.invoiceId,membershipRefundedPence:1900});assert.equal(account.membershipCreditDebtPence,2090);
 await bookings._finalizeCancellation.handler(ctx,{bookingId:second.booking._id,accountId:account._id,mode:'refund',refundAmount:second.booking.total,creditAmount:second.booking.creditApplied,currency:'GBP'});
 assert.equal(account.membershipCreditDebtPence,0);assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),0,'restoration clears the reversal offset without gifting new credit');
 const finalizedOffsetBooking=await db.get(second.booking._id);
 assert.deepEqual(finalizedOffsetBooking.cancellationCreditSettlement,{issuedPence:0,offsetPence:2090});
 assert.equal((await db.query("messages").collect()).some(message=>message.bookingId===second.booking._id&&message.text?.includes("£20.90 was applied to a previous membership credit reversal")),true,"The automated cancellation chat records the offset without promising newly spendable credit");
 const cancellationEmail = await load('convex/notify.ts').cancellationEmail.handler({
  runQuery: async (_ref,args) => ({...await bookings.get.handler({db},args),guestEmail:account.email}),
 },{prepareOnly:true,bookingId:second.booking._id,mode:'refund',refundAmount:second.booking.total,creditAmount:second.booking.creditApplied});
 assert.match(cancellationEmail.html,/Applied to previous membership credit reversal/);
 assert.match(cancellationEmail.html,/£20\.90/);
 assert.doesNotMatch(cancellationEmail.html,/Account credit restored/);
 account.membershipActive=false;account.membershipStatus='canceled';const rejoin=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},selectedMembership:{tier:'plus',intro:'none'}});assert.equal(rejoin.membershipSignupOfferSaving,0,'Starter cannot repeat its £5 joining discount');
 camera.pricing.daily=300;const starterUpgrade=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},selectedMembership:{tier:'studio',intro:'none'}});assert.equal(starterUpgrade.membershipSignupOfferSaving,0,'Starter joining discount blocks another Studio joining discount');
 account=put('accounts',{email:'pro-welcome@example.invalid'});camera.pricing.daily=200;const welcome=await prepare('pro');assert.equal(welcome.price.membershipSignupOfferSaving,10);assert.equal(welcome.price.combinedTotalDue,welcome.price.depositAmount+180.2);await pay(welcome,4900);assert.equal(!!account.membershipSignupOfferUsed,true);account.membershipActive=false;account.membershipStatus='canceled';camera.pricing.daily=300;const upgrade=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},selectedMembership:{tier:'studio',intro:'none'}});assert.equal(upgrade.membershipSignupOfferSaving,0,'switching/rejoining Studio cannot repeat the Pro signup discount');
 account=put('accounts',{email:'weekend-signup@example.invalid'});camera.pricing.daily=300;const weekendInput=input();weekendInput.items[0].start=Date.UTC(2027,0,8);weekendInput.items[0].end=Date.UTC(2027,0,9);const weekend=await calculateRentalPrice(ctx,{...weekendInput,customer:{email:account.email},selectedMembership:{tier:'pro',intro:'none'}});assert.equal(weekend.weekendSaving,0,'checkout-added membership has no weekend perk on its first rental');assert.equal(weekend.membershipSignupOfferSaving,10);assert.equal(weekend.depositAmount,0);assert.equal(weekend.deliveryReduction,0);
 account=put('accounts',{email:'unused-credit@example.invalid'});camera.pricing.daily=50;const partial=await prepare('pro');const partialReceipt=await pay(partial,4900);assert.equal(partial.price.membershipCreditApplied,50);assert.equal(partialReceipt.credit.remaining,8.8,'unused first-month credit survives');
 await passDidit(partial);await bookings.confirm.handler(ctx,{bookingId:partial.booking._id,paymentIntentId:await recordRentalPayment(partial)});
 await billing.revokeRefundedInvoice.handler(ctx,{invoiceId:partialReceipt.args.invoiceId,membershipRefundedPence:2450});
 await bookings._finalizeCancellation.handler(ctx,{bookingId:partial.booking._id,accountId:account._id,mode:'refund',refundAmount:0,creditAmount:partial.booking.creditApplied,currency:'GBP'});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),29.4);
 await billing.revokeRefundedInvoice.handler(ctx,{invoiceId:partialReceipt.args.invoiceId,membershipRefundedPence:4900});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),0,'remaining restored credit stays linked after a partial membership reversal');assert.equal(account.membershipCreditDebtPence,0);
 account=put('accounts',{email:'existing-credit@example.invalid'});camera.pricing.daily=300;put('credits',{accountId:account._id,amount:300,remaining:300,createdAt:now-1000,expiresAt:now+86400000,status:'active'});
 const covered=await checkout.priceQuote.handler(ctx,input());assert(covered.recommendations.every(r=>r.netSaving<=0),'already-credit-covered order does not claim a new saving');
 const trial=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},selectedMembership:{tier:'plus',intro:'trial'}});assert.equal(trial.membershipCreditApplied,0);assert.equal(trial.membershipSignupOfferSaving,0);assert.equal(trial.depositAmount,0);
 account=put('accounts',{email:'debt-before-payment@example.invalid'});camera.pricing.daily=100;const reserved=await prepare();account.membershipCreditDebtPence=600;await pay(reserved);assert.equal(account.membershipCreditDebtPence,600,'a later reversal cannot steal credit promised to an open checkout');
 account=put('accounts',{email:'actual-welcome@example.invalid',membershipCreditDebtPence:2090});camera.pricing.daily=100;const joined=await prepare();assert.equal(joined.price.benefitKind,'joining');assert.equal(joined.price.membershipSignupOfferSaving,5);assert.equal(joined.price.membershipCreditApplied,0);await pay(joined);assert.equal(account.membershipSignupOfferUsed,true,'a chosen joining discount is recorded once');
 account=put('accounts',{email:'unpaid-cancel@example.invalid'});const abandoned=await prepare();await db.patch(abandoned.booking._id,{status:'cancelled'});const late=await pay(abandoned);assert.equal(late.credit.remaining,20.9,'a late paid invoice does not consume credit for an already-closed rental');
 account=put('accounts',{email:'credit-and-encore@example.invalid',adminEncoreLevel:3,loyaltyPercent:10,firstCleanRentalCompletedAt:now-86400000});camera.pricing.daily=100;
 put('sessions',{token:'fixture',accountId:account._id,expiresAt:now+86400000});
 const authoritativeEncoreAccount=await accounts._byToken.handler({db},{token:'fixture'});assert.equal(authoritativeEncoreAccount.loyaltyEligible,true);assert.equal(authoritativeEncoreAccount.loyaltyLevel,3);assert.equal(authoritativeEncoreAccount.loyaltyPercent,10);
 const earned=put('credits',{accountId:account._id,amount:20,remaining:20,kind:'earned',createdAt:now,expiresAt:now+86400000,status:'active'});
 const combined=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},useAccountCredit:true});
 assert.equal(combined.benefitKind,'loyalty');assert.equal(combined.loyaltySaving,10);assert.equal(combined.earnedCreditApplied,20);assert.equal(combined.totalDue,70);
 const combinedPolicy=currentRentalSecurityPolicy(process.env),combinedArgs={pricingVersion:combined.pricingVersion,benefitKind:combined.benefitKind,useAccountCredit:true,refundCreditApplied:combined.refundCreditApplied,earnedCreditApplied:combined.earnedCreditApplied,customerEmail:account.email,customerName:'Combined Benefit Renter',billingAddress:'1 Synthetic Street, London SW1A 1AA',phone:'+447700900123',accountId:account._id,creditAccountId:account._id,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',deliveryFee:0,lineItems:combined.items.map(i=>({listingId:i.listingId,title:i.title,start:i.start,end:i.end,qty:1,lineTotal:i.total})),subtotal:combined.subtotal,depositAmount:combined.depositAmount,securityPolicyVersion:combinedPolicy,savedCardLimit:combined.savedCardLimit,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementName:'Combined Benefit Renter',agreementRequestId:`combined-${account._id}-1`,agreementDocs:agreementsForSecurityPolicy(combinedPolicy,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true'),discount:combined.totalReduction,loyaltySaving:combined.loyaltySaving,total:combined.totalBeforeCredit,expectedTotalDue:combined.totalDue,currency:'GBP'};
 const combinedPending=await createPending(combinedArgs);
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),0,'pending rental reserves earned credit once');
 await assert.rejects(createPending({...combinedArgs,agreementRequestId:`combined-${account._id}-2`}),/credit|balance/i,'a separate concurrent checkout cannot spend reserved credit');
 await passDidit({booking:await db.get(combinedPending.bookingId)});
 const combinedFixture={booking:await db.get(combinedPending.bookingId)};
 const combinedPayment=await recordRentalPayment(combinedFixture);
 await bookings.confirm.handler(ctx,{bookingId:combinedPending.bookingId,paymentIntentId:combinedPayment});
 await bookings.confirm.handler(ctx,{bookingId:combinedPending.bookingId,paymentIntentId:combinedPayment});
 assert.equal(earned.remaining,0,'confirmation and replay debit credit exactly once');
 await bookings._finalizeCancellation.handler(ctx,{bookingId:combinedPending.bookingId,accountId:account._id,mode:'refund',refundAmount:combined.totalDue,creditAmount:combined.creditApplied,currency:'GBP'});
 await bookings._finalizeCancellation.handler(ctx,{bookingId:combinedPending.bookingId,accountId:account._id,mode:'refund',refundAmount:combined.totalDue,creditAmount:combined.creditApplied,currency:'GBP'});
 assert.equal(await bookings.availableCheckoutCredit.handler({db},{accountId:account._id}),20,'cancellation restores the used credit once, without reversing the original discount');
 account=put('accounts',{email:'penny-credit@example.invalid'});camera.pricing.daily=0.3;
 put('credits',{accountId:account._id,amount:0.1,remaining:0.1,kind:'refund',createdAt:now,expiresAt:now+86400000,status:'active'});
 put('credits',{accountId:account._id,amount:0.2,remaining:0.2,kind:'earned',createdAt:now,expiresAt:now+86400000,status:'active'});
 const pennies=await calculateRentalPrice(ctx,{...input(),customer:{email:account.email},useAccountCredit:true});
 assert.equal(pennies.refundCreditApplied,0.1);assert.equal(pennies.earnedCreditApplied,0.2);
 const pennyArgs={...combinedArgs,accountId:account._id,creditAccountId:account._id,customerEmail:account.email,agreementRequestId:`penny-${account._id}`,benefitKind:pennies.benefitKind,refundCreditApplied:pennies.refundCreditApplied,earnedCreditApplied:pennies.earnedCreditApplied,lineItems:pennies.items.map(i=>({listingId:i.listingId,title:i.title,start:i.start,end:i.end,qty:1,lineTotal:0.3})),subtotal:0.3,depositAmount:0,discount:0,loyaltySaving:0,total:0.3,expectedTotalDue:0};
 assert.equal((await createPending(pennyArgs)).creditApplied,0.3,'£0.10 plus £0.20 can exactly fund £0.30');
 account=put('accounts',{email:'credit-delivery-order@example.invalid'});camera.pricing.daily=10;
 put('sessions',{token:'fixture',accountId:account._id,expiresAt:now+86400000});
 put('credits',{accountId:account._id,amount:50,remaining:50,kind:'earned',createdAt:now,expiresAt:now+86400000,status:'active'});
 const deliveryCtx={...ctx,runAction:async()=>({ok:true,isLondon:true,fee:20,groups:[]})};
 const deliveryQuote=await calculateRentalPrice(deliveryCtx,{...input(),customer:{email:account.email},fulfilment:'delivery',deliveryPostcode:'SW1A 1AA',address:'1 Fixture Street SW1A 1AA',selectedMembership:{tier:'plus',intro:'none'},useAccountCredit:true});
 const originalRental=deliveryQuote.subtotal-deliveryQuote.totalReduction;
 assert.equal(deliveryQuote.membershipCreditApplied,originalRental,'first-month credit funds the original rental before flexible credit');
 assert.equal(deliveryQuote.earnedCreditApplied,deliveryQuote.deliveryFee,'flexible credit can then fund delivery');
 assert.equal(deliveryQuote.totalDue,deliveryQuote.depositAmount,'neither credit pays security');
 assert.equal(deliveryQuote.combinedTotalDue,deliveryQuote.membershipFee+deliveryQuote.depositAmount,'the subscription remains payable in full');
 const deliveryReservation=await billing.reserveCheckout.handler(ctx,{accountId:account._id,tier:'plus',intro:'none',requestId:'delivery-credit-'+account._id,termsVersion:MEMBERSHIP_TERMS_VERSION});
 const deliveryPolicy=currentRentalSecurityPolicy(process.env);
 const deliveryPending=await createPending({pricingVersion:deliveryQuote.pricingVersion,benefitKind:deliveryQuote.benefitKind,useAccountCredit:true,refundCreditApplied:deliveryQuote.refundCreditApplied,earnedCreditApplied:deliveryQuote.earnedCreditApplied,customerEmail:account.email,customerName:'Synthetic Delivery Renter',billingAddress:'1 Synthetic Street, London SW1A 1AA',phone:'+447700900123',accountId:account._id,creditAccountId:account._id,membershipCheckoutId:deliveryReservation._id,membershipCreditApplied:deliveryQuote.membershipCreditApplied,membershipSignupOfferSaving:deliveryQuote.membershipSignupOfferSaving,fulfilment:'delivery',deliveryAccepted:true,deliveryFee:deliveryQuote.deliveryFee,pickupTime:'10:00',returnTime:'18:00',lineItems:deliveryQuote.items.map(i=>({listingId:i.listingId,title:i.title,start:i.start,end:i.end,qty:1,lineTotal:i.total})),subtotal:deliveryQuote.subtotal,depositAmount:deliveryQuote.depositAmount,securityPolicyVersion:deliveryPolicy,savedCardLimit:deliveryQuote.savedCardLimit,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementName:'Synthetic Delivery Renter',agreementRequestId:'delivery-credit-'+account._id,agreementDocs:[...agreementsForSecurityPolicy(deliveryPolicy,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true'),{kind:'delivery-disclaimer',version:'2026-10-delivery-v2'}],discount:deliveryQuote.totalReduction,total:deliveryQuote.totalBeforeCredit,expectedTotalDue:deliveryQuote.totalDue,currency:'GBP'});
 const deliveryBooking=await db.get(deliveryPending.bookingId);
 assert.equal(deliveryBooking.membershipCreditApplied,deliveryQuote.membershipCreditApplied,'the pending delivery booking accepts the quoted first-month allocation');
 assert.equal(deliveryBooking.earnedCreditApplied,deliveryQuote.earnedCreditApplied,'the pending booking reserves only flexible credit used for delivery');
 console.log('PASS same-checkout membership credit: charge-only thresholds, net fees, one-time £5/£10 joining offers, no unpaid/double spending, capped/unused credit, renewals, restoration and refund ordering.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=realNow});

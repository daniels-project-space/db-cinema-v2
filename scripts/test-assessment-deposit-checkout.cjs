const captured=[];
const {createHash}=require('node:crypto');const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const {seedVerificationFiles}=require('./lib/verificationFiles.cjs');
// Checkout account-creation fixtures represent a database after the normalized
// email backfill. Keep every synthetic account row consistent with that
// completed index; production intentionally blocks account creation until the
// migration is complete.
const rawPut=h.put;
h.put=(table,row)=>rawPut(table,table==='accounts'&&typeof row.email==='string'?{...row,normalizedEmail:row.email.trim().toLowerCase()}:row);
h.put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
const sessions=new Map(),trace=[];let creates=0,retrieves=0,sourceOk=true,sessionStatus='open',sessionMismatch=false,transportError=false;
let stripeIgnoresExclusions=false;
class StripeFixture {
 static errors={StripeInvalidRequestError:class extends Error{}};
 paymentMethodConfigurations={retrieve:async()=>({
  active:true,
  card:{display_preference:{value:'on'}},
  cartes_bancaires:{display_preference:{value:'on'}},
  jcb:{display_preference:{value:'on'}},
  apple_pay:{display_preference:{value:'off'}},
  google_pay:{display_preference:{value:'off'}},
  link:{display_preference:{value:'off'}},
  revolut_pay:{display_preference:{value:'on'}},
  amazon_pay:{display_preference:{value:'on'}},
 })};
 checkout={sessions:{create:async params=>{
  creates++;captured.push(params);
  const paymentTypes = stripeIgnoresExclusions ? ['card','revolut_pay'] :
   ['card','revolut_pay','amazon_pay'].filter(method => !params.excluded_payment_method_types?.includes(method));
  const s={id:'cs-fixture-'+creates,mode:params.mode,customer:params.customer,status:'open',payment_status:'unpaid',url:'https://fixture.invalid/payment/'+creates,metadata:params.metadata,payment_method_types:paymentTypes};
  sessions.set(s.id,s);return s;
 },retrieve:async id=>{retrieves++;if(transportError)throw Error('Unknown provider outcome');const s=sessions.get(id);return {...s,status:id==='cs-older-standalone' ? s.status : sessionStatus,...(sessionMismatch?{metadata:{bookingId:'wrong-booking'}}:{})}},
 expire:async id=>{
  trace.push('stripe.sessions.expire');
  const session=sessions.get(id);
  assert.equal(session.status,'open');assert.equal(session.payment_status,'unpaid');
  const expired={...session,status:'expired'};
  sessions.set(id,expired);
  return expired;
 }}};
}
function assertCardOnly(params, mode) {
 assert.equal(params.mode, mode);
 assert.deepEqual([...params.excluded_payment_method_types ?? []].sort(), ['amazon_pay','revolut_pay'], `${mode} rental checkout excludes enabled non-card methods and preserves card networks`);
}
h.setMock('stripe',{default:StripeFixture});
h.setMock('../shared/legalDocuments',{RENTAL_DRAFT_RELEASE_READY:true});
h.setMock('../shared/rentalAgreementRelease',{RENTAL_DRAFT_RELEASE_READY:true});
const checkout=h.load('convex/checkout.ts'),bookings=h.load('convex/bookings.ts'),catalog=h.load('convex/catalog.ts'),availability=h.load('convex/availability.ts'),sync=h.load('convex/sync.ts'),memberBenefits=h.load('convex/membershipBenefits.ts'),{agreementRequestFingerprint}=h.load('shared/rentalAgreement.ts'),{AGREEMENTS}=h.load('src/lib/legal.ts');
Object.assign(process.env,{SHARED_STOCK_AUTHORITY_READY:'disabled',SHARED_STOCK_CHECKOUT_AUTHORITY_READY:'enabled',SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true',SHARED_STOCK_WEBSITE_SECRET:'fixture-stock-authority-secret-12345678901234567890',RMV2_WEBHOOK_URL:'https://fixture-manager.convex.site/dbcinema/booking-sync',RMV2_WEBHOOK_SECRET:'fixture-private-read',RENTAL_CHECKOUT_ENABLED:'true',DIDIT_API_KEY:'test',DIDIT_WORKFLOW_ID:'test',DIDIT_WEBHOOK_SECRET:'test',DIDIT_APPLICATION_ID:'test',DIDIT_ENVIRONMENT:'sandbox',STRIPE_WEBHOOK_SECRET:'test',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID:'pmc_fixture',INVOICE_SECRET:'test',APP_URL:'https://fixture.invalid',BUSINESS_LEGAL_NAME:'Fixture supplier',BUSINESS_INVOICE_ADDRESS:'Fixture address',RESEND_API_KEY:'test',RESEND_FROM:'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS: "gaffer@example.invalid"});
const unit=h.put('inventory_units',{name:'Source camera',sku:'mi-body',rmv2ItemId:'body',quantityOwned:1,active:true,replacementCost:160}),listing=h.put('listings',{title:'Source camera',slug:'source-camera',category:'Cameras',itemType:'camera-body',active:true,stockMappingStatus:'complete',components:[{inventoryUnitId:unit._id,qty:1}],pricing:{daily:50},depositAmount:160});
assert.equal(h.load('shared/rentalSecurity.ts').assessmentDepositFor(160),20);assert.equal(h.load('shared/rentalSecurity.ts').assessmentDepositFor(999),20);assert.equal(h.load('shared/rentalSecurity.ts').assessmentDepositFor(1000),50);assert.equal(h.load('shared/rentalSecurity.ts').assessmentDepositFor(4000),100);
const utcDayOffset=offset=>{const date=new Date(Date.now()+offset*86400000);return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())};
const start=utcDayOffset(30),end=start+86400000,realFetch=global.fetch;
global.fetch=async()=>{trace.push('source-http');if(!sourceOk)throw Error('Source unavailable');return {ok:true,status:200,json:async()=>({protocolVersion:1,status:'success',path:'items:sharedStockForStorefront',value:[{version:1,checkedAt:Date.now(),units:[{masterItemId:'body',active:true,quantityOwned:1,windows:[]}]}]})}};
const ctx={db:h.db,scheduler:{runAfter:async()=>{}},runAction:async(ref,args)=>{trace.push(ref);assert.equal(ref,'sync.syncHyggloReservations');return sync.syncHyggloReservations.handler(ctx,args)},runQuery:async(ref,args)=>{trace.push(ref);if(ref==='membershipBenefits.byRequest')return memberBenefits.byRequest.handler(ctx,args);if(ref==='settings.get')return {acceptingOrders:true,rentalCheckoutEnabled:true,assessmentSecurityEnabled:true};if(ref==='accounts._byEmail')return accounts._byEmail.handler(ctx,args);if(ref==='accounts._byToken')return accounts._byToken.handler(ctx,args);if(ref==='bookings.availableCheckoutCredit')return bookings.availableCheckoutCredit.handler(ctx,args);if(ref==='referrals.offers')return referrals.offers.handler(ctx,args);if(ref==='promo.validate')return args.code.toLowerCase()==='db10off'?promo.validate.handler(ctx,args):{valid:true,code:'QA',discount:20};if(ref==='bookings.assertCheckoutReservation')return bookings.assertCheckoutReservation.handler(ctx,args);if(ref==='bookings.depositWaiverEligibility')return bookings.depositWaiverEligibility.handler(ctx,args);if(ref==='bookings.checkoutAttempt')return bookings.checkoutAttempt.handler(ctx,args);if(ref==='catalog.repriceLines')return catalog.repriceLines.handler(ctx,args);if(ref==='availability.forListing')return availability.forListing.handler(ctx,args);if(ref==='availability.forCartLines')return availability.forCartLines.handler(ctx,args);if(ref==='availability.forCart')return availability.forCart.handler(ctx,args);throw Error('Unexpected query '+ref)},runMutation:async(ref,args)=>{trace.push(ref);if(ref.startsWith('accounts.'))return accounts[ref.split('.')[1]].handler(ctx,args);if(ref==='sync.applySharedStock')return sync.applySharedStock.handler(ctx,args);if(ref.startsWith('membershipBenefits.'))return memberBenefits[ref.split('.')[1]].handler(ctx,args);assert(ref.startsWith('bookings.'));return bookings[ref.split('.')[1]].handler(ctx,args)}};
const args={items:[{listingId:listing._id,title:listing.title,start,end,qty:1,total:100,deposit:160}],customer:{email:'fixture@example.invalid',name:'Fixture Renter',phone:'+447700900123',billingAddress:'123 Fixture Street, London SW1A 1AA',billingPostcode:'SW1A 1AA'},fulfilment:'pickup',deliveryFee:0,expectedTotalDue:0,expectedSavedCardLimit:100,pickupTime:'10:00',returnTime:'18:00',agreement:{name:'Fixture Renter',requestId:'fixture-bound-payment-acceptance',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:AGREEMENTS}};
const stagedPhotos = new Map();
async function startWithPhoto(context, input) {
 const key = `${input.customer.email}:${input.agreement.requestId}`;
 if (!stagedPhotos.has(key)) stagedPhotos.set(key, require('./lib/checkoutPhotoFixture.cjs').stagePhoto(h, input.customer.email).capability);
 return checkout.start.handler(context, { ...input, checkoutPhotoCapability: stagedPhotos.get(key) });
}
async function confirmPaymentPolicyFixture(bookingId,paymentIntentId){
 // This fixture covers checkout/payment policy, not the paired Rental Manager
 // claim receipt. Keep the authority gate enabled for checkout.start, then
 // exercise confirmation under the legacy local harness; cross-app claim
 // execution is covered by test-booking-stock-claims.cjs.
 const booking=await ctx.db.get(bookingId);
 await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId,sessionId:booking.stripeCheckoutSessionId,paymentIntentId,amountTotalPence:booking.checkoutExpectedAmountPence,currency:booking.currency??'GBP',paymentStatus:'paid'});
 await ctx.db.patch(bookingId,{savedCardStatus:'saved',savedCardCustomerId:'cus-policy-fixture',savedCardPaymentMethodId:'pm-policy-fixture',savedCardSessionId:booking.stripeCheckoutSessionId});
 const keys=['SHARED_STOCK_AUTHORITY_READY','SHARED_STOCK_BRIDGE_EXPERIMENTAL','SHARED_STOCK_WEBSITE_SECRET'];
 const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 for(const key of keys)delete process.env[key];
 try{return await bookings.confirm.handler(ctx,{bookingId,paymentIntentId});}
 finally{for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
}
function cleanPriorRental(account,index){
 const start=Date.UTC(2025,0,1+index*5),end=start+86400000,returnedAt=Date.now()-((index+1)*86400000),inspection=[{key:'legacy:0:0',title:listing.title,condition:'good',details:'',openCase:false}],line={listingId:listing._id,title:listing.title,qty:1,start,end,lineTotal:100};
 return h.put('bookings',{accountId:account._id,guestEmail:account.email,status:'returned',idVerifyStatus:'verified',stripeCheckoutSessionId:`cs-clean-${account._id}-${index}`,stripePaymentIntentId:`pi-clean-${account._id}-${index}`,depositAmount:0,depositHoldAmount:0,total:100,subtotal:100,rentalPaidPence:10000,checkoutExpectedAmountPence:10000,checkoutPaidAt:returnedAt-86400000,checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',currency:'GBP',paidConfirmedAt:returnedAt-86400000,pickedUpAt:start+9*60*60*1000,returnedAt,actualReturnedAt:returnedAt,lineItems:[line],returnDecision:{actualReturnedAt:returnedAt,damageKept:0,depositKept:0,chargeLate:false,lateClaimPolicyVersion:'owner-claim-v1',inspection},returnStatement:{number:`R-${index}`,issuedAt:returnedAt+1000,actualReturnedAt:returnedAt,supplierName:'Fixture supplier',customerEmail:account.email,lineItems:[line],subtotal:100,discount:0,deliveryFee:0,creditApplied:0,checkoutPaid:100,rentalRefunded:0,securityPaid:0,securityRefunded:0,holdStatus:'not_applicable',damageTotal:0,damageFromHold:0,inspection,lateAssessed:0,lateWaived:0,lateBreakdown:[]}});
}
function attachVerifiedDidit(account){
 const now=Date.now();account.name??='Fixture Renter';account.address??='123 Fixture Road, London';account.emailVerifiedAt??=now;
 const source=h.put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:account.name,billingAddress:account.address,lineItems:[],diditSessionId:`didit-${account._id}`,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:now,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},status:'confirmed'});
 account.rentalVerification={sourceBookingId:source._id,name:account.name.trim().toLowerCase(),address:account.address.trim().toLowerCase(),verifiedAt:now,expiresAt:now+90*86400000};
 const archive=h.put('verification_archives',{bookingId:source._id,accountId:account._id,sessionId:source.diditSessionId,email:account.email,source:'didit',status:'complete',attempts:1,dueAt:now,createdAt:now});seedVerificationFiles(h.put,archive);
 return account;
}
function paidMembership(account){
 h.put('membership_credit_grants',{accountId:account._id,subscriptionId:account.stripeSubscriptionId,invoiceId:`in-${account.stripeSubscriptionId}`,paidMembershipPence:1900,creditPence:1900,earnedCreditPence:1900,bonusPence:0,revokedPence:0,membershipRefundedPence:0,periodEnd:account.membershipPaidThrough,createdAt:Date.now()});
}

const promo=h.load('convex/promo.ts');
const accounts=h.load('convex/accounts.ts'),referrals=h.load('convex/referrals.ts'),policy=h.load('shared/rentalSecurity.ts'),legal=h.load('src/lib/legal.ts');
Object.assign(process.env,{REFUNDABLE_DEPOSIT_POLICY_ENABLED:'true',ASSESSMENT_SECURITY_POLICY_ENABLED:'true'});
StripeFixture.prototype.customers={create:async()=>({id:'cus_fixture'}),retrieve:async id=>({id,deleted:false}),update:async id=>({id})};
StripeFixture.prototype.prices={list:async()=>({data:[{id:'price_fixture',unit_amount:1900,currency:'gbp',recurring:{interval:'month'}}]})};
(async()=>{try{
 if (process.env.DBC_ASSERT_BROWSER_CHECKOUT_HANDOFF === '1') {
  const submitted=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED='true';
  const items=submitted.items.map(line=>({...line,listingId:listing._id}));
  const quote=await checkout.priceQuote.handler(ctx,{
   items,customerEmail:submitted.customer.email,fulfilment:submitted.fulfilment,useAccountCredit:submitted.useAccountCredit,
   pickupTime:submitted.pickupTime,returnTime:submitted.returnTime,
  });
  assert.equal(submitted.expectedTotalDue,quote.combinedTotalDue,'The browser and backend agree on the rental total');
  assert.equal(submitted.expectedSavedCardLimit,quote.savedCardLimit,'The browser and backend agree on the saved-card ceiling');
  const result=await startWithPhoto(ctx,{...submitted,items,expectedQuoteProof:quote.quoteProof});
  const booking=h.tables.get('bookings').at(-1), session=captured.at(-1);
  const snapshot=JSON.parse(booking.agreementSnapshot);
  assert.equal(snapshot.signer,submitted.agreement.name);
  assert.equal(snapshot.acceptedAt,booking.agreementSignedAt);
  assert.deepEqual(snapshot.documents.map(({kind,version})=>({kind,version})),submitted.agreement.documents);
  assert.equal(snapshot.particulars.billingAddress,submitted.customer.billingAddress);
  assert.equal(snapshot.particulars.savedCardLimit,submitted.expectedSavedCardLimit);
  assert.equal(h.load('shared/savedCardSecurity.ts').assertSavedCardConsent(booking),submitted.expectedSavedCardLimit);
  assert.equal(booking.stripeCheckoutSessionId,result.sessionId);
  assert.equal(session.payment_intent_data.setup_future_usage,'off_session');
  assert.equal(session.line_items.reduce((pence,line)=>pence+line.price_data.unit_amount*line.quantity,0),Math.round(quote.combinedTotalDue*100));
  assert.equal(session.success_url,`${process.env.APP_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`);
  assert.equal(result.url,sessions.get(result.sessionId).url);
  return console.log(JSON.stringify(result));
 }
 const owner=h.put('accounts',{email:'referrer@example.invalid',emailVerifiedAt:Date.now(),referralCode:'DBC-ABCDEFGHIJKLMN'});
 h.put('promo_codes',{code:'db10off',type:'percent',value:10,active:true,usedCount:0,firstOrderOnly:true});
 for(const version of ['2026-10-v15','2026-10-v16']){
  const text=h.load('shared/legalDocuments.ts').LEGAL_ARCHIVE[version]['deposit-agreement'].sections.map(section=>section.p).join(' ');
  assert.match(text,/Eligible active members\/subscribers and verified Encore renters/);
  assert.match(text,/accepted quotation records the exact amount and exemption/);
  assert.doesNotMatch(text,/selecting a (new )?subscription (automatically )?waives/i);
 }
 for(const version of [legal.ASSESSMENT_DEPOSIT_LEGAL_VERSION,legal.CANCELLATION_PROTECTION_LEGAL_VERSION]){
  const text=h.load('shared/legalDocuments.ts').LEGAL_ARCHIVE[version]['deposit-agreement'].sections.map(section=>section.p).join(' ');
  assert.match(text,/first rental never qualifies/i);
  assert.match(text,/at least one successful recurring payment/i);
  assert.match(text,/final Encore level recorded/i);
  assert.match(text,/every item recorded in a good-condition return inspection/i);
  assert.match(text,/No extra funds are blocked/i);
  assert.doesNotMatch(text,/Eligible active members\/subscribers and verified Encore renters have no cash deposit/);
 }
 const waiverChecker=h.load('convex/lib/strictDepositWaiver.ts');
 const claimAccount=attachVerifiedDidit(h.put('accounts',{email:'member-with-prior-claim@example.invalid',stripeCustomerId:'cus_claim',stripeSubscriptionId:'sub_claim',membershipActive:true,membershipStatus:'active',membershipPaidThrough:Date.now()+30*86400000}));
 paidMembership(claimAccount);
 const claimBooking=cleanPriorRental(claimAccount,99);
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,claimAccount,99900),'active_membership');
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,claimAccount,400000),undefined,'The waiver does not apply at the £4,000 equipment threshold.');
 h.put('rental_security_charges',{bookingId:claimBooking._id,accountId:claimAccount._id,requestId:'prior-claim-00000001',kind:'damage',amountPence:1000,reason:'Previously claimed item damage',customerId:'cus_claim',paymentMethodId:'pm_claim',consentSnapshot:'{}',state:'voided',createdAt:Date.now(),updatedAt:Date.now()});
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,claimAccount,99900),undefined,'A prior rental with any security claim is not issue-free, even if that claim was later voided.');
 const incompleteAccount=attachVerifiedDidit(h.put('accounts',{email:'member-incomplete-return@example.invalid',stripeCustomerId:'cus_incomplete',stripeSubscriptionId:'sub_incomplete',membershipActive:true,membershipStatus:'active',membershipPaidThrough:Date.now()+30*86400000}));
 paidMembership(incompleteAccount);
 const incompleteBooking=cleanPriorRental(incompleteAccount,98);
 incompleteBooking.returnStatement=undefined;
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,incompleteAccount,99900),undefined,'A returned booking without its completed return statement is not eligible.');
 const uncleanAccount=attachVerifiedDidit(h.put('accounts',{email:'member-unclean-return@example.invalid',stripeCustomerId:'cus_unclean',stripeSubscriptionId:'sub_unclean',membershipActive:true,membershipStatus:'active',membershipPaidThrough:Date.now()+30*86400000}));
 paidMembership(uncleanAccount);
 const uncleanBooking=cleanPriorRental(uncleanAccount,97);
 uncleanBooking.returnDecision.inspection[0].condition='fair';
 uncleanBooking.returnStatement.inspection[0].condition='fair';
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,uncleanAccount,99900),undefined,'A completed return with any item below good condition is not eligible.');
 const staleSubscriptionAccount=attachVerifiedDidit(h.put('accounts',{email:'member-stale-subscription@example.invalid',stripeCustomerId:'cus_stale',stripeSubscriptionId:'sub_current',membershipActive:true,membershipStatus:'active',membershipPaidThrough:Date.now()+30*86400000}));
 cleanPriorRental(staleSubscriptionAccount,96);
 h.put('membership_credit_grants',{accountId:staleSubscriptionAccount._id,subscriptionId:'sub_previous',invoiceId:'in-previous',paidMembershipPence:1900,creditPence:1900,earnedCreditPence:1900,bonusPence:0,revokedPence:0,membershipRefundedPence:0,periodEnd:staleSubscriptionAccount.membershipPaidThrough,createdAt:Date.now()});
 assert.equal(await waiverChecker.strictDepositWaiverReason(ctx,staleSubscriptionAccount,99900),undefined,'A successful payment from an old subscription cannot qualify a different current subscription.');
 const editedIdentityAccount = attachVerifiedDidit(h.put('accounts', {
  email: 'member-edited-booking-details@example.invalid', stripeCustomerId: 'cus_edited',
  stripeSubscriptionId: 'sub_edited', membershipActive: true, membershipStatus: 'active',
  membershipPaidThrough: Date.now() + 30 * 86400000,
 }));
 paidMembership(editedIdentityAccount);
 cleanPriorRental(editedIdentityAccount, 95);
 const editedIdentityToken = 'token-edited-booking-details';
 h.put('sessions', { token: editedIdentityToken, accountId: editedIdentityAccount._id, expiresAt: Date.now() + 86400000 });
 const editedIdentityOffsets = [-28, -24];
 for (const [index, securityPolicyVersion] of [policy.ASSESSMENT_SECURITY_POLICY_VERSION, policy.CARD_HOLD_SECURITY_POLICY_VERSION].entries()) {
  const isHold = index === 1;
  if (isHold) process.env.CARD_HOLD_SECURITY_POLICY_ENABLED = 'true';
  try {
   const order = structuredClone(args);
   order.token = editedIdentityToken;
   order.customer = { ...order.customer, email: editedIdentityAccount.email, name: 'Updated Renter', billingAddress: '30 Updated Street, London SW1A 1AA' };
   order.items[0].start = start + editedIdentityOffsets[index] * 86400000;
   order.items[0].end = order.items[0].start + 86400000;
   order.agreement = { ...order.agreement, name: order.customer.name, requestId: `fixture-edited-security-identity-${index}`, laterChargeConsent: !isHold, documents: legal.agreementsForSecurityPolicy(securityPolicyVersion) };
   const quoteInput = {
    items: order.items, token: order.token, customerEmail: order.customer.email, fulfilment: order.fulfilment,
    pickupTime: order.pickupTime, returnTime: order.returnTime,
   };
   const accountDetailsQuote = await checkout.priceQuote.handler(ctx, quoteInput);
   assert.equal(accountDetailsQuote.securityWaiverReason, 'active_membership');
   const quote = await checkout.priceQuote.handler(ctx, { ...quoteInput, securityCustomer: { name: order.customer.name, billingAddress: order.customer.billingAddress } });
   assert.equal(quote.securityWaiverReason, undefined, 'Use the edited checkout details when deciding the waiver');
   assert.equal(quote.depositAmount, isHold ? 0 : 20);
   assert.equal(quote.depositHoldAmount, isHold ? 50 : 0);
   order.expectedTotalDue = quote.combinedTotalDue;
   order.expectedSavedCardLimit = quote.savedCardLimit;
   order.expectedQuoteProof = quote.quoteProof;
   const stripeCount = captured.length;
   await assert.rejects(startWithPhoto(ctx, { ...order, expectedQuoteProof: accountDetailsQuote.quoteProof }), error => error.data?.code === 'CHECKOUT_TERMS_CHANGED');
   await assert.rejects(startWithPhoto(ctx, { ...order, agreement: { ...order.agreement, name: editedIdentityAccount.name } }), error => error.data?.code === 'CHECKOUT_SIGNER_MISMATCH');
   assert.equal(captured.length, stripeCount, 'Rejected identities cannot create a Stripe session');
   const accepted = await startWithPhoto(ctx, order);
   const booking = h.tables.get('bookings').find(row => row.stripeCheckoutSessionId === accepted.sessionId);
   assert.equal(booking?.depositAmount, quote.depositAmount);
   assert.equal(booking?.depositHoldAmount, quote.depositHoldAmount);
   assert.equal(booking?.securityWaiverReason, undefined);
  } finally {
   if (isHold) delete process.env.CARD_HOLD_SECURITY_POLICY_ENABLED;
  }
 }
 for(const [value,deposit] of [[999,20],[1000,50],[4000,100]]){
  listing.depositAmount=value;
  const quote=await checkout.priceQuote.handler(ctx,{items:args.items,customerEmail:'guest-threshold@example.invalid',fulfilment:'pickup',selectedMembership:{tier:'plus',intro:'none'}});
  assert.equal(quote.depositAmount,deposit,`Guest signup at £${value} equipment value`);
 }
 listing.depositAmount=160;
 for(const [index,signedIn] of [false,true].entries()){
  const email=(signedIn?'new-account':'guest')+'@example.invalid',token=signedIn?'new-account-token':undefined;
 const {legalVersionForPolicy,CURRENT_PRIVACY_NOTICE_VERSION}=h.load('shared/legalVersioning.ts');
 const assessmentAccountTermsVersion=legalVersionForPolicy({assessmentSecurityEnabled:true});
  if(signedIn){const account=h.put('accounts',{email,emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture',accountTermsPrivacyAcknowledged:true,accountTermsVersion:assessmentAccountTermsVersion,privacyNoticeVersion:CURRENT_PRIVACY_NOTICE_VERSION});h.put('sessions',{token,accountId:account._id,expiresAt:Date.now()+86400000});}
 const selectedMembership={tier:'plus',intro:'none',termsVersion:h.load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION,requestId:(signedIn?'s':'g').repeat(40),...(!signedIn?{accountTermsPrivacyAcknowledged:true,accountTermsVersion:assessmentAccountTermsVersion,privacyNoticeVersion:CURRENT_PRIVACY_NOTICE_VERSION}:{})};
  const signup=structuredClone(args);signup.token=token;signup.customer.email=email;signup.selectedMembership=selectedMembership;
  signup.items[0].start+=(70+index*5)*86400000;signup.items[0].end+=(70+index*5)*86400000;
  signup.agreement.documents=legal.agreementsForSecurityPolicy(policy.ASSESSMENT_SECURITY_POLICY_VERSION);signup.agreement.requestId='fixture-signup-no-waiver-'+index;
  const quote=await checkout.priceQuote.handler(ctx,{items:signup.items,token,customerEmail:email,fulfilment:'pickup',pickupTime:signup.pickupTime,returnTime:signup.returnTime,selectedMembership:{tier:'plus',intro:'none'}});
  assert.equal(quote.depositAmount,20);assert.equal(quote.securityWaiverReason,undefined);
  signup.expectedTotalDue=quote.combinedTotalDue;signup.expectedSavedCardLimit=quote.savedCardLimit;signup.expectedQuoteProof=quote.quoteProof;
  const stale={...signup,expectedTotalDue:signup.expectedTotalDue-20},bookingsBefore=(h.tables.get('bookings')??[]).length,accountsBefore=(h.tables.get('accounts')??[]).length,membershipsBefore=(h.tables.get('membership_checkouts')??[]).length,createsBefore=creates;
  await assert.rejects(startWithPhoto(ctx,stale),/rental total has changed/);
  assert.equal((h.tables.get('bookings')??[]).length,bookingsBefore);assert.equal((h.tables.get('accounts')??[]).length,accountsBefore);assert.equal((h.tables.get('membership_checkouts')??[]).length,membershipsBefore);assert.equal(creates,createsBefore);
  let olderCheckout;
  if (signedIn) {
   const account = h.tables.get('accounts').find(row => row.email === email);
   olderCheckout = h.put('membership_checkouts', {
    accountId: account._id, tier: 'pro', intro: 'trial', termsVersion: selectedMembership.termsVersion,
    requestId: 'earlier-standalone-membership-fixture', state: 'open', sessionId: 'cs-older-standalone',
    createdAt: Date.now() - 3_600_000, expiresAt: Date.now() - 600_000,
   });
   const olderSession = {
    id: olderCheckout.sessionId, mode: 'subscription', currency: 'gbp', customer: account.stripeCustomerId,
    status: 'open', payment_status: 'unpaid',
    metadata: { membershipCheckoutId: olderCheckout._id, membershipTier: olderCheckout.tier, membershipTerms: olderCheckout.termsVersion },
   };
   sessions.set(olderSession.id, olderSession);
   await assert.rejects(startWithPhoto(ctx, signup), error => error.data?.code === 'MEMBERSHIP_CHECKOUT_PENDING');
   assert.equal(creates, createsBefore, 'The same account cannot open a combined payment while an older membership Session is unresolved');
   assert.equal((h.tables.get('bookings') ?? []).length, bookingsBefore, 'Membership recovery runs before a rental is created');
   olderSession.status = 'expired';
  }
  const normalMutation=ctx.runMutation;let guardTested=false;
  ctx.runMutation=async(ref,input)=>{if(ref==='bookings.createPending'){guardTested=true;await assert.rejects(normalMutation(ref,{...input,securityWaiverReason:'membership_checkout'}),/deposit exemption/);}return normalMutation(ref,input)};
  try{await startWithPhoto(ctx,{...signup,idVerifyStatus:'verified',verificationProvider:'manual'});}finally{ctx.runMutation=normalMutation;}
  if (olderCheckout) assert.equal(olderCheckout.state, 'expired', 'Stripe-confirmed expiry frees combined checkout to continue');
  assert(guardTested);const params=captured.at(-1),booking=h.tables.get('bookings').at(-1);
  assertCardOnly(params,'subscription');
  assert.equal(booking.idVerifyStatus,'required','Every new checkout begins with Didit verification required');assert.equal(booking.verificationProvider,'didit','The pending booking cannot choose an alternate verification provider');
  assert.equal(booking.depositAmount,20);assert.equal(booking.securityWaiverReason,undefined);
  assert.equal(params.line_items.find(item=>item.price_data?.product_data?.name?.startsWith('Refundable security deposit')).price_data.unit_amount,2000);
 }
 const linkedAccountEmail='eligible-account-without-session@example.invalid',linkedAccount=attachVerifiedDidit(h.put('accounts',{email:linkedAccountEmail,stripeCustomerId:'cus-linked',stripeSubscriptionId:'sub-linked',membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:Date.now()+86400000}));
 paidMembership(linkedAccount);cleanPriorRental(linkedAccount,80);
 const unlinked=structuredClone(args);unlinked.customer.email=linkedAccountEmail;unlinked.items[0].start+=100*86400000;unlinked.items[0].end+=100*86400000;unlinked.agreement.documents=legal.agreementsForSecurityPolicy(policy.ASSESSMENT_SECURITY_POLICY_VERSION);unlinked.agreement.requestId='fixture-unlinked-account-0001';
 const unlinkedQuote=await checkout.priceQuote.handler(ctx,{items:unlinked.items,customerEmail:linkedAccountEmail,fulfilment:'pickup',pickupTime:unlinked.pickupTime,returnTime:unlinked.returnTime});
 assert.equal(unlinkedQuote.depositAmount,20);assert.equal(unlinkedQuote.securityWaiverReason,undefined,'An email match alone cannot expose an existing account waiver without its authenticated session.');
 unlinked.expectedTotalDue=unlinkedQuote.combinedTotalDue;unlinked.expectedSavedCardLimit=unlinkedQuote.savedCardLimit;unlinked.expectedQuoteProof=unlinkedQuote.quoteProof;
 await startWithPhoto(ctx,unlinked);const unlinkedBooking=h.tables.get('bookings').at(-1),unlinkedSession=captured.at(-1);
 assert.equal(unlinkedBooking.accountId,undefined);assert.equal(unlinkedBooking.securityWaiverReason,undefined);assert.equal(unlinkedBooking.depositAmount,20);
 assert.equal(unlinkedSession.line_items.find(item=>item.price_data?.product_data?.name?.startsWith('Refundable security deposit')).price_data.unit_amount,2000,'Checkout charges the ordinary security amount when the account is not authenticated.');
 for(const [index,kind] of ['plain','credit','member','member-no-history','trial','manual-encore-no-history','manual-encore','referral','voucher','encore','threshold'].entries()){
  const paid=['member','member-no-history','threshold'].includes(kind),trial=kind==='trial',periodEnd=Date.now()+86400000;
  const account=h.put('accounts',{email:kind+'@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture',...(paid?{stripeSubscriptionId:'sub-'+kind,membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:periodEnd}:{}),...(trial?{stripeSubscriptionId:'sub-trial',membershipActive:true,membershipTier:'pro',membershipStatus:'trialing',membershipPaidThrough:periodEnd}:{}),...(['manual-encore','manual-encore-no-history'].includes(kind)?{adminEncoreLevel:3,loyaltyLevel:3,loyaltyPolicyVersion:'review-earned-v1',loyaltyEligible:true,loyaltyCompleted:1}:{})});
  if(['member','member-no-history','trial','manual-encore-no-history','manual-encore','threshold','encore'].includes(kind))attachVerifiedDidit(account);
  if(paid)paidMembership(account);
  if(['member','trial','manual-encore','threshold'].includes(kind))cleanPriorRental(account,0);
  if(kind==='encore'){
   const {reviewContext}=h.load('convex/lib/reviewContext.ts'),{reviewSettlementFingerprint}=h.load('convex/lib/reviewEligibility.ts');
   account.loyaltyLevel=3;
   for(let i=0;i<3;i++){const past=cleanPriorRental(account,i);past.stripeCheckoutSessionId='cs-past-'+i;past.reviewEligibilityFingerprint=reviewSettlementFingerprint(await reviewContext(ctx,past));h.put('reviews',{verifiedBookingId:past._id,source:'native',authorAccountId:account._id,rating:1,text:'An honest review of my completed rental.',published:false});}
  }
  const token='token-'+kind;h.put('sessions',{token,accountId:account._id,expiresAt:Date.now()+86400000});
  if(kind==='credit')h.put('credits',{accountId:account._id,amount:1000,remaining:1000,kind:'refund',createdAt:0,expiresAt:Date.now()+86400000,status:'active'});
  const a=structuredClone(args);a.token=token;a.customer.email=account.email;a.items[0].start+=index*5*86400000;a.items[0].end+=index*5*86400000;
  if(kind==='member'){const reserved=[...editedIdentityOffsets,...Array.from({length:11},(_,other)=>other*5).filter(other=>other!==index*5),55,58,70,75,100].map(offset=>start+offset*86400000);const day=Array.from({length:80},(_,offset)=>start+(offset-25)*86400000).find(candidate=>new Date(candidate).getUTCDay()===5&&reserved.every(other=>Math.abs(candidate-other)>2*86400000));assert(day,'Fixture needs a Friday outside every rental and its conservative turnaround window');a.items[0].start=day;a.items[0].end=day+86400000;}
  a.agreement.documents=legal.agreementsForSecurityPolicy(policy.ASSESSMENT_SECURITY_POLICY_VERSION);a.agreement.requestId='fixture-deposit-full-'+kind;
  if(kind==='referral')a.promoCode=owner.referralCode;
  if(kind==='voucher')a.promoCode='DB10OFF';
  if(kind==='threshold'){unit.replacementCost=4000;listing.depositAmount=4000;}
  const quote=await checkout.priceQuote.handler(ctx,{items:a.items,token,customerEmail:account.email,fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime,promoCode:a.promoCode});
  const waiver=['member','encore'].includes(kind),cash=waiver?0:kind==='threshold'?100:20;assert.equal(quote.depositAmount,cash,kind);assert.equal(quote.savedCardLimit,0);assert.equal(quote.securityWaiverReason,kind==='member'?'active_membership':waiver?'encore':undefined,kind);
  a.expectedTotalDue=quote.combinedTotalDue;a.expectedSavedCardLimit=quote.savedCardLimit;a.expectedQuoteProof=quote.quoteProof;
  let guardTested=false;const runMutation=ctx.runMutation;
  if(['member-no-history','trial','manual-encore-no-history'].includes(kind))ctx.runMutation=async(ref,input)=>{if(ref==='bookings.createPending'){guardTested=true;await assert.rejects(runMutation(ref,{...input,securityWaiverReason:kind==='manual-encore-no-history'?'encore':'active_membership',depositAmount:0}),/deposit eligibility changed/);}return runMutation(ref,input)};
  try{await startWithPhoto(ctx,a);}catch(error){error.message=`${kind}: ${error.message}`;throw error;}finally{ctx.runMutation=runMutation;}
  if(['member-no-history','trial','manual-encore-no-history'].includes(kind))assert(guardTested);
  const params=captured.at(-1),b=h.tables.get('bookings').at(-1);
  if(kind==='member'){
   assert.equal(quote.benefitKind,'weekend');assert.equal(b.weekendSaving,quote.weekendSaving,'The booking persists the server-calculated weekend benefit');assert.equal(b.weekendCapUsedPence,Math.round(quote.weekendSaving*100),'The original booking initializes the shared weekend cap from the verified quote');
   const replacement=h.put('listings',{title:'Replacement camera',active:true,pricing:{daily:100}});
   const original=b.lineItems[0],next={...original,listingId:replacement._id,lineTotal:200};
   const swap=await h.load('convex/lib/rentalSwapFunding.ts').quoteSwapFunding(ctx,b,0,next);
   assert.equal(swap.nextFunding.discount,100,'An actual checkout booking can reprice the weekend benefit for a replacement');
   assert.equal(swap.deltaPence,5000);
   await assert.rejects(h.load('convex/lib/rentalSwapFunding.ts').quoteSwapFunding(ctx,{...b,weekendSaving:undefined},0,next),/weekend benefit cannot be safely repriced/,'Historical bookings with unknown weekend benefit remain review-only');
  }
  assert.equal(params.mode,'payment');assert.equal(params.payment_intent_data.setup_future_usage,'off_session');
  const deposit=params.line_items.find(l=>l.price_data.product_data.name.startsWith('Refundable security deposit'));
  if(cash)assert.equal(deposit.price_data.unit_amount,cash*100);else assert.equal(deposit,undefined);
  assert.equal(params.line_items.reduce((sum,l)=>sum+l.price_data.unit_amount*l.quantity,0),Math.round(quote.totalDue*100));
  assert(!params.custom_text.submit.message.includes('limit'));assert(!params.custom_text.submit.message.includes('10%'));if(cash)assert(!params.custom_text.submit.message.includes('No cash security deposit'));else assert(params.custom_text.submit.message.includes('No cash security deposit'));assert(params.custom_text.submit.message.length<=500);
  assert.equal(b.depositAmount,cash);assert.equal(JSON.parse(b.agreementSnapshot).version,legal.ASSESSMENT_DEPOSIT_LEGAL_VERSION);
  if(b.verificationProvider==='didit'){const approvalAt=Date.now();await h.db.patch(b._id,{idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:approvalAt,diditDecisionAt:approvalAt,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationExpiresAt:approvalAt+90*86400000,documentExpiresAt:approvalAt+90*86400000});}
  await confirmPaymentPolicyFixture(b._id,'pi-'+kind);
  assert(Number.isSafeInteger(b.paidConfirmedAt),'Actual confirmation records payment evidence even for later cancellation');
  assert.equal(b.status,'confirmed');assert(h.tables.get('reservations').some(r=>r.bookingId===b._id&&r.status==='confirmed'));
  if(kind==='credit')assert.equal(quote.totalDue,20,'Refund credit cannot pay cash security');
  if(kind==='referral')assert.equal(quote.benefitKind,'referral_friend');
  if(kind==='voucher'){
    assert.equal(quote.benefitKind,'promo');assert.equal(b.promoCode,'db10off');
    assert.equal(b.discount,10);assert.equal(quote.membershipSignupOfferSaving??0,0);
    assert.equal(quote.weekendSaving??0,0);assert.equal(quote.loyaltySaving??0,0);assert.equal(quote.earnedCreditApplied??0,0);
    assert.equal((await promo.validate.handler(ctx,{code:'db10off',token,eligibleSubtotal:100})).valid,false,'Paid first order permanently consumes eligibility');
    await h.db.patch(b._id,{status:'cancelled'});
    assert.equal((await promo.validate.handler(ctx,{code:'db10off',token,eligibleSubtotal:100})).valid,false,'Refund/cancellation cannot restore the first-order voucher');
  }
  if(kind==='threshold'){unit.replacementCost=160;listing.depositAmount=160;}
 }
 process.env.CANCELLATION_PROTECTION_POLICY_ENABLED='true';
 for(const [index,useAccountCredit]of [false,true].entries()){
  const account=h.put('accounts',{email:'credit-choice-'+index+'@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture'}),token='credit-choice-'+index;
  h.put('sessions',{token,accountId:account._id,expiresAt:Date.now()+86400000});
  h.put('credits',{accountId:account._id,amount:10,remaining:10,kind:'earned',currency:'GBP',createdAt:Date.now(),expiresAt:Date.now()+365*86400000,status:'active'});
  const a=structuredClone(args);a.token=token;a.customer.email=account.email;a.useAccountCredit=useAccountCredit;a.items[0].start+=(55+index*3)*86400000;a.items[0].end+=(55+index*3)*86400000;
  a.agreement.documents=legal.agreementsForSecurityPolicy(policy.ASSESSMENT_SECURITY_POLICY_VERSION,true);a.agreement.requestId='fixture-seven-day-choice-'+index;
  const quote=await checkout.priceQuote.handler(ctx,{items:a.items,token,customerEmail:account.email,fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime,useAccountCredit});
  assert.equal(quote.cancellationProtectionEnabled,true);assert.equal(quote.availableAccountCredit,10);assert.equal(quote.creditApplied,useAccountCredit?10:0);
  a.expectedTotalDue=quote.combinedTotalDue;a.expectedSavedCardLimit=0;a.expectedQuoteProof=quote.quoteProof;
  const stale={...a,agreement:{...a.agreement,documents:legal.agreementsForSecurityPolicy(policy.ASSESSMENT_SECURITY_POLICY_VERSION)}};
  await assert.rejects(startWithPhoto(ctx,stale),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED'&&error?.data?.freshAcceptanceRequired===true);
  await startWithPhoto(ctx,a);const params=captured.at(-1),b=h.tables.get('bookings').at(-1);
  b._creationTime=Date.now();
  assert.equal(b.useAccountCredit,useAccountCredit);assert.equal(b.cancellationProtectionEnabled,true);
  const snapshot=JSON.parse(b.agreementSnapshot);assert.equal(snapshot.version,legal.CANCELLATION_PROTECTION_LEGAL_VERSION);assert.equal(snapshot.particulars.useAccountCredit,useAccountCredit);
  const cancellation=snapshot.documents.find(d=>d.kind==='cancellation').text;assert.match(JSON.stringify(cancellation),/seven or fewer London calendar days/);assert.match(JSON.stringify(snapshot.documents.find(d=>d.kind==='terms').text),/before booking/);
  assert.equal(params.line_items.reduce((n,l)=>n+l.price_data.unit_amount*l.quantity,0),Math.round(quote.totalDue*100));assert.equal(quote.totalDue,useAccountCredit?110:120);assert.equal(b.depositAmount,20);
  if(b.verificationProvider==='didit'){const approvalAt=Date.now();await h.db.patch(b._id,{idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:approvalAt,diditDecisionAt:approvalAt,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationExpiresAt:approvalAt+90*86400000,documentExpiresAt:approvalAt+90*86400000});}
  const confirmation=await confirmPaymentPolicyFixture(b._id,'pi-choice-'+index);assert.equal(b.status,'confirmed',`Fixture confirmation: ${JSON.stringify(confirmation)}`);
  const invoice=await bookings.invoiceData.handler(ctx,{bookingId:b._id,token});assert.equal(invoice.creditApplied,useAccountCredit?10:0);assert.equal(invoice.total,quote.totalDue);
  assert.equal(h.tables.get('credits').find(c=>c.accountId===account._id).remaining,useAccountCredit?0:10);
  const paidNotice=h.tables.get('admin_notifications').find(n=>n.eventKey==='paid:'+b._id);assert.equal(paidNotice.income.net,useAccountCredit?90:100,'Money-made notifications exclude credit already funded or granted earlier');
 }
 delete process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
 process.env.CARD_HOLD_SECURITY_POLICY_ENABLED='true';
 for(const [index,value,hold] of [[0,999,50],[1,1000,100],[2,3999,100],[3,4000,200]]){
  unit.replacementCost=value;listing.depositAmount=value;
  const a=structuredClone(args);a.items[0].deposit=value;a.items[0].start+=(200+index*3)*86400000;a.items[0].end+=(200+index*3)*86400000;
  a.agreement.documents=legal.agreementsForSecurityPolicy(policy.CARD_HOLD_SECURITY_POLICY_VERSION);a.agreement.laterChargeConsent=false;a.agreement.requestId='fixture-card-hold-'+index;
  const quote=await checkout.priceQuote.handler(ctx,{items:a.items,customerEmail:'card-hold-'+index+'@example.invalid',fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime});
  assert.equal(quote.securityPolicyVersion,policy.CARD_HOLD_SECURITY_POLICY_VERSION);assert.equal(quote.depositAmount,0);assert.equal(quote.depositHoldAmount,hold);assert.equal(quote.savedCardLimit,0);assert.equal(quote.securityWaiverReason,undefined);
  a.customer.email='card-hold-'+index+'@example.invalid';a.expectedTotalDue=quote.combinedTotalDue;a.expectedSavedCardLimit=0;a.expectedQuoteProof=quote.quoteProof;
  await startWithPhoto(ctx,a);
  const params=captured.at(-1),booking=h.tables.get('bookings').at(-1);
  assert.equal(booking.securityPolicyVersion,policy.CARD_HOLD_SECURITY_POLICY_VERSION);assert.equal(booking.securityHoldPolicyVersion,'2026-11-checkout-card-hold-v1');
  assert.equal(booking.depositAmount,0);assert.equal(booking.depositHoldAmount,hold);assert.equal(booking.savedCardLimit,undefined);assert.equal(booking.laterChargeConsentAt,undefined);
  assert.equal(params.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0),Math.round(quote.totalDue*100),'Hold is not added to checkout payment');
  assert.match(params.custom_text.submit.message,/not a charge/i);assert.match(params.custom_text.submit.message,/recorded reason/i);assert(!params.custom_text.submit.message.includes('later card limit'));
  assert.equal(JSON.parse(booking.agreementSnapshot).version,legal.CARD_HOLD_LEGAL_VERSION);
 }
 unit.replacementCost=999;listing.depositAmount=999;
 for(const [index,hasCleanReturn,expectedHold,expectedReason] of [[0,false,50,undefined],[1,true,0,'active_membership']]){
  const periodEnd=Date.now()+86400000,email=`card-hold-member-${index}@example.invalid`,token=`card-hold-member-token-${index}`;
  const account=h.put('accounts',{email,emailVerifiedAt:Date.now(),stripeCustomerId:'cus_fixture',stripeSubscriptionId:`sub-card-hold-${index}`,membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:periodEnd});
  if(hasCleanReturn)attachVerifiedDidit(account);
  h.put('sessions',{token,accountId:account._id,expiresAt:Date.now()+86400000});paidMembership(account);
  if(hasCleanReturn)cleanPriorRental(account,index);
  const holdStart=utcDayOffset(30+index*5),items=[{...args.items[0],start:holdStart,end:holdStart+86400000,deposit:999}];
  const quote=await checkout.priceQuote.handler(ctx,{items,token,customerEmail:email,fulfilment:'pickup',pickupTime:args.pickupTime,returnTime:args.returnTime});
  assert.equal(quote.depositHoldAmount,expectedHold);assert.equal(quote.securityWaiverReason,expectedReason);
 }
 const holdAgreement=legal.agreementsForSecurityPolicy(policy.CARD_HOLD_SECURITY_POLICY_VERSION);
 assert.match(h.load('shared/legalDocuments.ts').LEGAL_ARCHIVE[legal.CARD_HOLD_LEGAL_VERSION]['deposit-agreement'].sections.map(section=>section.p).join(' '),/five hours before pickup/i);
 assert.match(h.load('shared/legalDocuments.ts').LEGAL_ARCHIVE[legal.CARD_HOLD_LEGAL_VERSION]['deposit-agreement'].sections.map(section=>section.p).join(' '),/without reported issues, we automatically cancel/i);
 const pickupPolicy=h.load('shared/pickupSecurity.ts');
 assert.equal(pickupPolicy.pickupHoldEligible({securityHoldPolicyVersion:'2026-11-checkout-card-hold-v1',status:'pending_verification',depositHoldAmount:50}),true);
 assert.equal(pickupPolicy.pickupHoldEligible({securityHoldPolicyVersion:'2026-11-checkout-hold-v1',status:'pending_verification',depositHoldAmount:50}),false,'Only the new version authorises during pending verification');
 assert(holdAgreement.some(doc=>doc.kind==='deposit-agreement'&&doc.version===legal.CARD_HOLD_LEGAL_VERSION));
 delete process.env.CARD_HOLD_SECURITY_POLICY_ENABLED;
 delete process.env.ASSESSMENT_SECURITY_POLICY_ENABLED;
 delete process.env.REFUNDABLE_DEPOSIT_POLICY_ENABLED;
 delete process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
 delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
 assert.equal(policy.currentRentalSecurityPolicy(process.env),policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,'the full saved-card checkout flow uses v3 with the rollout flag unset');
 for(const [index,value,limit] of [[0,999,50],[1,1000,100],[2,3999.99,100],[3,4000,200],[4,4000.05,200.01],[5,4500,250],[6,5000,300]]){
  unit.replacementCost=value;listing.depositAmount=value;
  const email=`setup-intent-${index}@example.invalid`,a=structuredClone(args);a.customer.email=email;a.items[0].deposit=value;a.items[0].start+=(260+index*3)*86400000;a.items[0].end+=(260+index*3)*86400000;
  a.agreement.documents=legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);a.agreement.requestId=`fixture-immediate-claim-${index}`;
  const quote=await checkout.priceQuote.handler(ctx,{items:a.items,customerEmail:email,fulfilment:'pickup',pickupTime:a.pickupTime,returnTime:a.returnTime});
  assert.equal(quote.securityPolicyVersion,policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);assert.equal(quote.savedCardLimit,limit);assert.equal(quote.depositAmount,0);assert.equal(quote.depositHoldAmount,0);assert.equal(quote.securityWaiverReason,undefined);
  a.expectedTotalDue=quote.combinedTotalDue;a.expectedSavedCardLimit=limit;a.expectedQuoteProof=quote.quoteProof;
  await startWithPhoto(ctx,a);
  const params=captured.at(-1),booking=h.tables.get('bookings').at(-1),snapshot=JSON.parse(booking.agreementSnapshot);
  assertCardOnly(params,'payment');
  assert.equal(params.mode,'payment');assert.equal(params.payment_intent_data.setup_future_usage,'off_session');assert.equal(params.payment_intent_data.amount,undefined,'the claim ceiling is not sent as an authorisation amount');assert.equal(params.line_items.reduce((sum,line)=>sum+line.price_data.unit_amount*line.quantity,0),Math.round(quote.totalDue*100),'Stripe receives only the rental payment, never the saved-card claim ceiling');assert.equal(booking.securityPolicyVersion,policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
  assert.equal(booking.depositAmount,0);assert.equal(booking.depositHoldAmount,0);assert.equal(booking.savedCardLimit,limit);assert.equal(booking.securityHoldPolicyVersion,undefined);assert.equal(h.load('shared/savedCardSecurity.ts').assertSavedCardConsent(booking),limit);
  assert(!params.line_items.some(line=>line.price_data.product_data.name.startsWith('Refundable security deposit')));assert.equal(snapshot.version,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
  assert.match(snapshot.particulars.savedCardConsent,/no money is reserved at checkout or pickup/i);assert(snapshot.particulars.savedCardConsent.includes(`£${limit.toFixed(2)}`));assert.match(snapshot.particulars.savedCardConsent,/send an itemised invoice/i);assert.match(snapshot.particulars.savedCardConsent,/up to three off-session saved-card attempts up to that allowance, with no required spacing between attempts/i);assert.doesNotMatch(snapshot.particulars.savedCardConsent,/no more than one saved-card attempt/i);assert.doesNotMatch(snapshot.particulars.savedCardConsent,/10% of the quoted/i);
  assert.match(params.custom_text.submit.message,/No deposit or funds are held/i);assert(params.custom_text.submit.message.length<=500);
 }
 unit.replacementCost=3999.99;listing.depositAmount=3999.99;
 const staleLimitArgs=structuredClone(args);staleLimitArgs.customer.email='setup-intent-stale-limit@example.invalid';staleLimitArgs.items[0].deposit=3999.99;staleLimitArgs.items[0].start+=290*86400000;staleLimitArgs.items[0].end+=290*86400000;staleLimitArgs.agreement.documents=legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);staleLimitArgs.agreement.requestId='fixture-immediate-stale-limit';
 const staleLimitQuote=await checkout.priceQuote.handler(ctx,{items:staleLimitArgs.items,customerEmail:staleLimitArgs.customer.email,fulfilment:'pickup',pickupTime:staleLimitArgs.pickupTime,returnTime:staleLimitArgs.returnTime});staleLimitArgs.expectedTotalDue=staleLimitQuote.combinedTotalDue;staleLimitArgs.expectedSavedCardLimit=200;staleLimitArgs.expectedQuoteProof=staleLimitQuote.quoteProof;
 const providerCallsBeforeStaleLimit=captured.length;await assert.rejects(startWithPhoto(ctx,staleLimitArgs),/equipment value or saved-card limit changed/i);assert.equal(captured.length,providerCallsBeforeStaleLimit,'a stale £200 claim ceiling cannot start a checkout below the £4,000 band');
 const unsafeArgs=structuredClone(staleLimitArgs);
 unsafeArgs.customer.email='unsafe-stripe-response@example.invalid';
 unsafeArgs.agreement.requestId='fixture-unsafe-stripe-response';
 const unsafeQuote=await checkout.priceQuote.handler(ctx,{
  items:unsafeArgs.items,customerEmail:unsafeArgs.customer.email,fulfilment:'pickup',
  pickupTime:unsafeArgs.pickupTime,returnTime:unsafeArgs.returnTime,
 });
 Object.assign(unsafeArgs,{expectedTotalDue:unsafeQuote.combinedTotalDue,expectedSavedCardLimit:unsafeQuote.savedCardLimit,expectedQuoteProof:unsafeQuote.quoteProof});
 const unsafeTraceStart=trace.length;
 stripeIgnoresExclusions=true;
 try{
  await assert.rejects(startWithPhoto(ctx,unsafeArgs),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED'&&
   error?.data?.freshAcceptanceRequired===true&&/previous payment link was closed/i.test(error.data.message));
 }finally{stripeIgnoresExclusions=false;}
 assertCardOnly(captured.at(-1),'payment');
 const unsafeBooking=h.tables.get('bookings').at(-1);
 assert.equal(unsafeBooking.guestEmail,unsafeArgs.customer.email);
 assert.equal(unsafeBooking.status,'cancelled');
 const unsafeSession=sessions.get(unsafeBooking.stripeCheckoutSessionId);
 assert.deepEqual(unsafeSession.payment_method_types,['card','revolut_pay']);
 assert.equal(unsafeSession.status,'expired');
 assert.equal(unsafeSession.payment_status,'unpaid');
 const unsafeTrace=trace.slice(unsafeTraceStart);
 const binding=unsafeTrace.indexOf('bookings.bindCheckoutSession'),expiration=unsafeTrace.indexOf('stripe.sessions.expire');
 assert(binding>=0&&binding<expiration&&expiration<unsafeTrace.indexOf('bookings.expireUnpaidPending'));
 assert(!h.tables.get('reservations').some(row=>row.bookingId===unsafeBooking._id),'Provider-confirmed expiry releases the unsafe checkout reservation');
 console.log('PASS Stripe returning Revolut Pay despite exclusions cannot expose a fresh checkout URL.');
 const setupIntentTerms=h.load('shared/legalDocuments.ts').LEGAL_ARCHIVE[legal.IMMEDIATE_CLAIM_LEGAL_VERSION]['deposit-agreement'].sections.map(section=>section.p).join(' ');
 assert.match(setupIntentTerms,/below £1,000/);assert.match(setupIntentTerms,/may make up to three off-session saved-card attempts up to that allowance, with no required spacing between attempts/);assert.match(setupIntentTerms,/Before any payment request, an authorised team member records the permitted reason, calculation, evidence and amount\. DB sends a final itemised claim invoice/);assert.doesNotMatch(setupIntentTerms,/within 30 days after the recorded return/);assert.doesNotMatch(setupIntentTerms,/at least seven days/);assert.doesNotMatch(setupIntentTerms,/may happen immediately after notice/);assert.match(setupIntentTerms,/Insurance claims and any policy excess are separate from this saved-card permission/);assert.match(setupIntentTerms,/No amount is charged for an on-time return without a reported issue/);
 const creditAccount=h.put('accounts',{email:'setup-intent-zero@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_zero'}),creditToken='setup-intent-zero-token';
 h.put('sessions',{token:creditToken,accountId:creditAccount._id,expiresAt:Date.now()+86400000});h.put('credits',{accountId:creditAccount._id,amount:1000,remaining:1000,kind:'refund',createdAt:Date.now(),expiresAt:Date.now()+365*86400000,status:'active'});
 const zeroArgs=structuredClone(args);zeroArgs.token=creditToken;zeroArgs.customer.email=creditAccount.email;zeroArgs.useAccountCredit=true;zeroArgs.items[0].start+=280*86400000;zeroArgs.items[0].end+=280*86400000;zeroArgs.agreement.documents=legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);zeroArgs.agreement.requestId='fixture-immediate-claim-zero-due';
 // Exercise the allowance on a basket above £4,000. The SetupIntent saves a
 // card and records the agreed limit; it does not reserve or charge that limit.
 await ctx.db.patch(listing._id,{depositAmount:8000});
 const zeroQuote=await checkout.priceQuote.handler(ctx,{items:zeroArgs.items,token:creditToken,customerEmail:creditAccount.email,fulfilment:'pickup',pickupTime:zeroArgs.pickupTime,returnTime:zeroArgs.returnTime,useAccountCredit:true});assert.equal(zeroQuote.replacementValue,8000);assert.equal(zeroQuote.savedCardLimit,600);assert.equal(zeroQuote.depositAmount,0);assert.equal(zeroQuote.depositHoldAmount,0);assert.equal(zeroQuote.totalDue,0);zeroArgs.expectedTotalDue=zeroQuote.combinedTotalDue;zeroArgs.expectedSavedCardLimit=zeroQuote.savedCardLimit;zeroArgs.expectedQuoteProof=zeroQuote.quoteProof;
 await startWithPhoto(ctx,zeroArgs);const zeroParams=captured.at(-1),zeroBooking=h.tables.get('bookings').at(-1);assert.equal(zeroParams.mode,'setup');assert(zeroParams.setup_intent_data?.metadata?.securityPolicyVersion===policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);assert.equal(zeroParams.setup_intent_data?.metadata?.savedCardLimitPence,'60000','£8,000 equipment value carries a £600 saved-card allowance');assert.equal(zeroParams.setup_intent_data?.amount,undefined,'SetupIntent has no amount and reserves no money');assert.equal(zeroBooking.depositAmount,0);assert.equal(zeroBooking.depositHoldAmount,0);assert.equal(zeroBooking.savedCardLimit,600);assert.equal(zeroParams.line_items,undefined);
 await ctx.db.patch(listing._id,{depositAmount:160});
 assertCardOnly(zeroParams,'setup');
 const trialAccount=h.put('accounts',{email:'setup-intent-trial@example.invalid',emailVerifiedAt:Date.now(),stripeCustomerId:'cus_trial'}),trialToken='setup-intent-trial-token';h.put('sessions',{token:trialToken,accountId:trialAccount._id,expiresAt:Date.now()+86400000});
 await checkout.startMembership.handler(ctx,{token:trialToken,tier:'plus',origin:'https://fixture.invalid',intro:'trial',termsVersion:h.load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION,requestId:'setup-intent-trial-checkout'});
 const trialParams=captured.at(-1);assert.equal(trialParams.mode,'subscription');assert.equal(trialParams.payment_method_collection,'always');assert.equal(trialParams.subscription_data.trial_period_days,7);assert.equal(trialParams.subscription_data.trial_settings.end_behavior.missing_payment_method,'cancel');
 const realClock=Date.now;
 try {
  Date.now=()=>Date.UTC(2030,0,1,8);
  const sameDay=structuredClone(args);sameDay.customer.email='same-day-fixture@example.invalid';sameDay.items[0].start=Date.UTC(2030,0,1);sameDay.items[0].end=sameDay.items[0].start;sameDay.agreement.requestId='fixture-same-day-fee-0001';sameDay.agreement.documents=legal.agreementsForSecurityPolicy(policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
  const sameDayQuote=await checkout.priceQuote.handler(ctx,{items:sameDay.items,customerEmail:sameDay.customer.email,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00'});
  sameDay.expectedTotalDue=sameDayQuote.combinedTotalDue;sameDay.expectedSavedCardLimit=sameDayQuote.savedCardLimit;sameDay.expectedQuoteProof=sameDayQuote.quoteProof;
  await startWithPhoto(ctx,sameDay);
  const stripeLines=captured.at(-1).line_items,feeLine=stripeLines.find(line=>line.price_data.product_data.name.startsWith('Same-day booking fee'));
  assert.equal(feeLine.price_data.product_data.name,'Same-day booking fee · 10% of today’s discounted gear','Stripe explains the same fee basis as checkout');
  assert.equal(feeLine.price_data.unit_amount,Math.round(sameDayQuote.sameDayFee*100),'Stripe receives the authoritative fee once');
  assert.equal(stripeLines.reduce((total,line)=>total+line.price_data.unit_amount*line.quantity,0),Math.round(sameDayQuote.totalDue*100),'Stripe and checkout totals match');
  Date.now=()=>Date.UTC(2030,0,3,8);
  const member=h.put('accounts',{email:'same-day-encore@example.invalid',adminEncoreLevel:3,firstCleanRentalCompletedAt:Date.now()-86400000}),token='same-day-encore-token';
  h.put('sessions',{token,accountId:member._id,expiresAt:Date.now()+86400000});
  const mixed=structuredClone(sameDay);mixed.token=token;mixed.customer.email=member.email;mixed.agreement.requestId='fixture-mixed-day-member-0001';
  const today=Date.UTC(2030,0,3);mixed.items=[{...mixed.items[0],start:today+86400000,end:today+86400000},{...mixed.items[0],start:today,end:today}];
  const mixedQuote=await checkout.priceQuote.handler(ctx,{items:mixed.items,token,customerEmail:member.email,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00'});
  assert.deepEqual(mixedQuote.items.map(item=>({listingId:item.listingId,start:item.start,end:item.end,pickupTime:item.pickupTime,returnTime:item.returnTime})),mixed.items.map(item=>({listingId:String(item.listingId),start:item.start,end:item.end,pickupTime:item.pickupTime??'10:00',returnTime:item.returnTime??'18:00'})),'quote rows preserve authoritative listing and normalized schedule identity even for repeated listings');
  assert.equal(mixedQuote.totalReduction,10);assert.equal(mixedQuote.sameDayFee,4,'the same-day line receives the £10 basket saving before the fee');
  mixed.expectedTotalDue=mixedQuote.combinedTotalDue;mixed.expectedSavedCardLimit=mixedQuote.savedCardLimit;mixed.expectedQuoteProof=mixedQuote.quoteProof;
  const originalQuantity=unit.quantityOwned,originalFetch=global.fetch;unit.quantityOwned=2;
  global.fetch=async()=>({ok:true,status:200,json:async()=>({protocolVersion:1,status:'success',path:'items:sharedStockForStorefront',value:[{version:1,checkedAt:Date.now(),units:[{masterItemId:'body',active:true,quantityOwned:2,windows:[]}]}]})});
  try { await startWithPhoto(ctx,mixed); } finally { unit.quantityOwned=originalQuantity;global.fetch=originalFetch; }
  const saved=h.tables.get('bookings').at(-1),mixedLines=captured.at(-1).line_items;
  assert.equal(saved.discountAllocationVersion,'pickup-order-v1');assert.deepEqual(saved.checkoutLineFunding.map(line=>line.discount),[0,10]);
  assert.equal(saved.fundingIdentityVersion,'line-id-v1');
  assert.deepEqual(saved.checkoutLineFunding.map(line=>line.lineInstanceId),saved.lineItems.map(line=>line.lineInstanceId),'checkout funding retains each immutable line identity');
  assert.equal(new Set(saved.checkoutLineFunding.map(line=>line.lineInstanceId)).size,2,'duplicate listings have distinct funding identities');
  assert.deepEqual(mixedLines.slice(0,2).map(line=>line.price_data.unit_amount),[5000,4000],'Stripe uses the same per-line discount as the persisted booking');
  assert.equal(mixedLines.find(line=>line.price_data.product_data.name.startsWith('Same-day booking fee')).price_data.unit_amount,400);
  assert.equal(mixedLines.reduce((total,line)=>total+line.price_data.unit_amount*line.quantity,0),Math.round(mixedQuote.totalDue*100));
  const selectionApi=h.load('convex/gafferSelection.ts'),selectionDate=today+90*86400000;
  h.put('chat_threads',{accountId:member._id,escalated:false,updatedAt:Date.now()});
  const suggestion={listingId:listing._id,start:selectionDate,end:selectionDate,pickupTime:'10:00',returnTime:'18:00'};
  const selectionMessage=h.put('messages',{accountId:member._id,sender:'bot',at:Date.now(),meta:{catalogueItems:[suggestion]}});
  const selectArgs={token,messageId:selectionMessage._id,listingId:listing._id,qty:2,expectedRevision:0};
  await assert.rejects(selectionApi.select.handler(ctx,selectArgs),error=>error?.data?.code==='KIT_SUGGESTION_LIMIT','An older suggestion without checked stock cannot authorize a quantity');
  await h.db.patch(selectionMessage._id,{meta:{catalogueItems:[{...suggestion,availability:'available',availableUnits:2}]}});
  await assert.rejects(selectionApi.select.handler(ctx,{...selectArgs,qty:3}),error=>error?.data?.code==='KIT_SUGGESTION_LIMIT','The requested quantity cannot exceed the stock shown on the suggestion');
  const selected=await selectionApi.select.handler(ctx,selectArgs);
  const queryBeforeSelection=ctx.runQuery,mutationBeforeSelection=ctx.runMutation,actionBeforeSelection=ctx.runAction;unit.quantityOwned=2;
  const liveKitChecks=[];
  global.fetch=async()=>({ok:true,status:200,json:async()=>({protocolVersion:1,status:'success',path:'items:sharedStockForStorefront',value:[{version:1,checkedAt:Date.now(),units:[{masterItemId:'body',active:true,quantityOwned:2,windows:[]}]}]})});
  ctx.runQuery=async(ref,input)=>{
   if(ref==='gafferSelection.snapshot')return selectionApi.snapshot.handler(ctx,input);
   if(ref==='availability.forCartLines'){liveKitChecks.push(input.items);return availability.forCartLines.handler(ctx,input);}
   if(ref==='sync.sharedStockSyncFreshness')return sync.sharedStockSyncFreshness.handler(ctx,input);
   if(ref==='availability.forCart')liveKitChecks.push(input.items);
   return queryBeforeSelection(ref,input);
  };
  ctx.runAction=async(ref,input)=>ref==='sync.refreshCartStock'?sync.refreshCartStock.handler(ctx,input):actionBeforeSelection(ref,input);
  ctx.runMutation=async(ref,input)=>ref==='gafferSelection.createCart'?selectionApi.createCart.handler(ctx,input):ref==='gafferSelection.beginQuote'?selectionApi.beginQuote.handler(ctx,input):mutationBeforeSelection(ref,input);
  try {
   const quote=await selectionApi.quote.handler(ctx,{token,expectedRevision:selected.revision});
   const exactKit=[{listingId:listing._id,qty:2,start:selectionDate,end:selectionDate,pickupTime:'10:00',returnTime:'18:00'}];
   assert.deepEqual(liveKitChecks,[exactKit,exactKit,exactKit],'The quote workflow checks the full selected quantity and rental clocks');
   const expected=await checkout.priceQuote.handler(ctx,{items:Array.from({length:2},()=>({listingId:listing._id,title:listing.title,start:selectionDate,end:selectionDate,pickupTime:'10:00',returnTime:'18:00',qty:1,total:0,deposit:0})),token,customerEmail:member.email,fulfilment:'pickup'});
   assert.equal(quote.total,expected.totalDue,'chat estimate uses the actual authenticated checkout price for the exact quantity');
   assert.equal(quote.discount,expected.totalReduction);
   const cart=await h.db.query('checkout_carts').withIndex('by_share',q=>q.eq('shareKey',quote.cartPath.split('/').at(-1))).unique();
   assert.equal(cart.lines[0].qty,2,'the live checkout link retains the selected quantity');
  } finally {ctx.runQuery=queryBeforeSelection;ctx.runMutation=mutationBeforeSelection;ctx.runAction=actionBeforeSelection;unit.quantityOwned=originalQuantity;global.fetch=originalFetch;}
  const midnight=Date.UTC(2030,0,4),crossing=structuredClone(sameDay);crossing.customer.email='midnight-fixture@example.invalid';crossing.items[0].start=midnight;crossing.items[0].end=midnight;crossing.agreement.requestId='fixture-midnight-requote-0001';
  Date.now=()=>midnight-1;
  const beforeMidnight=await checkout.priceQuote.handler(ctx,{items:crossing.items,customerEmail:crossing.customer.email,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00'});
  crossing.expectedTotalDue=beforeMidnight.combinedTotalDue;crossing.expectedSavedCardLimit=beforeMidnight.savedCardLimit;crossing.expectedQuoteProof=beforeMidnight.quoteProof;
  Date.now=()=>midnight;
  const stripeCallsBefore=captured.length;
  await assert.rejects(startWithPhoto(ctx,crossing),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED','crossing London midnight requires a new accepted quote instead of charging a new same-day fee');
  assert.equal(captured.length,stripeCallsBefore,'a stale pre-midnight total cannot create a Stripe session');
 } finally { Date.now=realClock; }
 delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
 console.log('PASS future saved-card policy: £50/£100/£200 no-hold caps, paid and zero-due Stripe setup, explicit v20 consent, no seven-day hold renewal, and card-required 7-day subscription trial. Synthetic transport/data only.');
}finally{global.fetch=realFetch}})().catch(e=>{console.error(e);process.exitCode=1});

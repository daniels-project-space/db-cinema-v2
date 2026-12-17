const assert=require('node:assert/strict');
const {load,db,put,tables,setMock}=require('./lib/rentalTestHarness.cjs');
// Keep offer fingerprints and exact expiry assertions on one deterministic clock.
// Convex mutations use a fixed clock; this handler harness runs in ordinary Node.
const realDateNow=Date.now,fixtureNow=realDateNow();
Date.now=()=>fixtureNow;
let refunds=0,releases=0;
class Stripe {
 constructor(){this.paymentIntents={retrieve:async id=>id==='hold'?{id,status:'requires_capture'}:{id,status:'succeeded',currency:'gbp',amount_received:12000},cancel:async()=>{releases++;return {status:'canceled'}}};this.refunds={list:()=>({async *[Symbol.asyncIterator](){}}),create:async()=>{refunds++;throw Error('Credit path must not refund cash')}}}
}
setMock('stripe',{default:Stripe});process.env.STRIPE_SECRET_KEY='sk_test_fixture';process.env.CUSTOMER_BOOKING_ACTIONS='true';process.env.ADMIN_TOKEN='owner-fixture';
const bookingFns=load('convex/bookings.ts'),offers=load('convex/rentalCreditOffers.ts'),checkout=load('convex/checkout.ts'),accounts=load('convex/accounts.ts'),accountCredits=load('convex/accountCredits.ts'),cancellationRecovery=load('convex/cancellationRecovery.ts');
const account=put('accounts',{email:'credit@rental-test.invalid',normalizedEmail:'credit@rental-test.invalid',emailVerifiedAt:fixtureNow}),foreign=put('accounts',{email:'foreign@rental-test.invalid'});
const spentCredit=put('credits',{accountId:account._id,currency:'GBP',kind:'refund',amount:30,remaining:0,status:'spent',reason:'rental_refund:fixture',createdAt:fixtureNow-86400000,expiresAt:fixtureNow+86400000});
put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
put('sessions',{token:'owned',accountId:account._id,expiresAt:Date.now()+600000});put('sessions',{token:'foreign',accountId:foreign._id,expiresAt:Date.now()+600000});
const b=put('bookings',{guestEmail:account.email,status:'confirmed',total:120,depositAmount:20,creditApplied:30,creditAllocations:[{creditId:spentCredit._id,amount:30,kind:'refund'}],currency:'GBP',stripePaymentIntentId:'paid',stripeDepositIntentId:'hold',lineItems:[{listingId:'camera',title:'Camera',qty:1,lineTotal:100,start:Date.now()+5*86400000,end:Date.now()+6*86400000}]});
put('reservations',{bookingId:b._id,source:'site',status:'confirmed'});
const cancellationQuestion=put('messages',{accountId:account._id,bookingId:b._id,sender:'renter',text:'Please cancel my rental',at:fixtureNow-2});
put('messages',{accountId:account._id,bookingId:b._id,sender:'bot',text:'The team can review this.',at:fixtureNow-1});
const thread=put('chat_threads',{accountId:account._id,bookingId:b._id,gafferReplyTo:cancellationQuestion._id,gafferGeneration:1,updatedAt:fixtureNow-1});
const source={sourceMessageId:cancellationQuestion._id,expectedGeneration:1};
const ctx={db,storage:{getUrl:async()=>null},scheduler:{runAfter:async()=>{}},runQuery:async(ref,args)=>{
 const [module,name]=ref.split('.');return ({bookings:bookingFns,rentalCreditOffers:offers,accounts,accountCredits})[module][name].handler(ctx,args);
},runMutation:async(ref,args)=>{
 const [module,name]=ref.split('.');
 return ({bookings:bookingFns,rentalCreditOffers:offers,cancellationRecovery})[module][name].handler(ctx,args);
}};
(async()=>{
 const protectedRental=put('bookings',{...b,_id:'protected-v16',agreementDocs:[{kind:'cancellation',version:'2026-10-v16'}]});
 const beforeMessages=(tables.get('messages')??[]).length;
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:protectedRental._id}),null);
 await assert.rejects(offers.create.handler(ctx,{accountId:account._id,bookingId:protectedRental._id,amountPence:12000,fingerprint:load('convex/lib/rentalCreditPolicy.ts').creditOfferFingerprint(protectedRental)}),/legacy deposit-to-credit offer/);
 assert.equal((tables.get('messages')??[]).length,beforeMessages,'v16 cannot send a legacy credit invitation');
 assert.equal((tables.get('rental_credit_offers')??[]).length,0,'v16 cannot create a deposit-to-credit quote');
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id}),null,'Captured security is never offered as account credit');
 b.depositAmount=0;
 const id=await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source});assert.ok(id);
 assert.equal((await db.get(id)).amountPence,15000,'full remaining payment plus previously redeemed credit');
 assert.equal((await offers.get.handler(ctx,{token:'owned',offerId:id})).bookingId,String(b._id),'the renter sees only their booking id for the review handoff');
 assert.equal((await offers.get.handler(ctx,{token:'owned',offerId:id})).expiresAt,(await db.get(id)).expiresAt,'the renter display receives the exact offer deadline');
 assert.equal((await offers.get.handler(ctx,{token:'owned',offerId:id})).serverNow,fixtureNow,'the countdown uses authoritative server time');
 b.cancellationDecision={fullCreditOfferId:id};assert.equal((await offers.get.handler(ctx,{token:'owned',offerId:id})).processing,true,'An initiated settlement is returned as processing rather than an invitation to submit again');delete b.cancellationDecision;
 assert.equal(await offers.get.handler(ctx,{token:'foreign',offerId:id}),null,'a different account cannot read or request review for the offer');
 assert.equal((tables.get('messages')??[]).filter(m=>m.meta?.kind==='full_credit_offer').length,1);
 const offerMessage=(tables.get('messages')??[]).find(m=>m.meta?.kind==='full_credit_offer');
 assert.match(offerMessage.text,/security payment or card hold is checked separately/i);
 assert.doesNotMatch(offerMessage.text,/includes the remaining paid security|holds will be released if the team approves/i,'the offer does not promise security settlement before provider confirmation');
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source}),id,'duplicate quote reuses invitation');
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source,expectedGeneration:0}),null,'a handoff generation change fences a delayed offer');
 const newer=put('messages',{accountId:account._id,bookingId:b._id,sender:'renter',text:'Please do not cancel',at:fixtureNow+1000});
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source}),null,'a newer renter message fences a delayed offer');
 await db.delete(newer._id);
 const human=put('messages',{accountId:account._id,bookingId:b._id,sender:'owner',text:'I will help here',at:fixtureNow+1000});
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source}),null,'a human answer fences a delayed offer');
 await db.delete(human._id);
 const tied=put('messages',{accountId:account._id,bookingId:b._id,sender:'renter',text:'Please stop',at:cancellationQuestion.at});
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source}),null,'creation time orders same-timestamp newer messages');
 await db.delete(tied._id);
 const foreignQuestion=put('messages',{accountId:foreign._id,bookingId:b._id,sender:'renter',text:'Cancel',at:fixtureNow});
 await db.patch(thread._id,{gafferReplyTo:foreignQuestion._id});
 assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id,...source,sourceMessageId:foreignQuestion._id}),null,'a source message from another account cannot authorize an offer');
 await db.patch(thread._id,{gafferReplyTo:cancellationQuestion._id});
 await assert.rejects(checkout.acceptFullCredit.handler(ctx,{token:'foreign',offerId:id,consent:true}),/unavailable/);
 await assert.rejects(checkout.acceptFullCredit.handler(ctx,{token:'owned',offerId:id,consent:false}),/review/);
 await assert.rejects(checkout.acceptFullCredit.handler(ctx,{token:'owned',offerId:id,consent:true}),/team approval/);
 assert.equal(b.status,'confirmed','renter acceptance cannot cancel the booking');
 assert.equal(b.cancellationDecision,undefined,'renter acceptance cannot persist a cancellation decision');
 assert.equal((tables.get('credits')??[]).length,1,'renter acceptance cannot issue account credit');
 assert.equal(refunds,0,'renter acceptance cannot refund payment');
 assert.equal(releases,0,'renter acceptance cannot release the card hold');
 assert.equal((await db.get(id)).status,'offered','the offer remains open for team review');
 const {assertCreditOffer,creditOfferFingerprint}=load('convex/lib/rentalCreditPolicy.ts');
 const {SEVEN_DAY_CANCELLATION_VERSIONS}=load('src/lib/cancellationPolicy.ts');
 const open={...b,status:'confirmed',cancellationDecision:undefined};
 const offer={bookingId:b._id,expiresAt:Date.now()+60000,fingerprint:creditOfferFingerprint(open)};
 for(const version of SEVEN_DAY_CANCELLATION_VERSIONS){
  const modern={...open,agreementDocs:[{kind:'cancellation',version}]};
  assert.throws(()=>assertCreditOffer(offer,modern),/legacy deposit-to-credit offer does not apply/,`${version} uses its recorded cancellation schedule, never the legacy offer`);
  b.agreementDocs=modern.agreementDocs;
  assert.equal(await checkout.offerFullCredit.handler(ctx,{accountId:account._id,bookingId:b._id}),null,`${version} cannot create or reuse a legacy offer`);
  assert.equal((await offers.get.handler(ctx,{token:'owned',offerId:id})).eligible,false,`${version} cannot make a stale legacy offer eligible`);
 }
 delete b.agreementDocs;
 assert.throws(()=>assertCreditOffer({...offer,expiresAt:0},open),/no longer/);
 assert.throws(()=>assertCreditOffer(offer,{...open,total:121}),/no longer/);
 for(const [field,value] of Object.entries({currency:'USD',depositAmount:21,securityPolicyVersion:'changed',paymentSources:[{paymentIntentId:'replacement',securityPence:2000}],spentCreditPence:1000,creditAllocations:[{creditId:'other',amount:30}]})){
  assert.throws(()=>assertCreditOffer(offer,{...open,[field]:value}),/no longer/,`A changed ${field} invalidates the quoted settlement`);
 }
 assert.throws(()=>assertCreditOffer({...offer,fingerprint:creditOfferFingerprint({...open,lineItems:[{...open.lineItems[0],start:Date.now()+86400000}]})},{...open,lineItems:[{...open.lineItems[0],start:Date.now()+86400000}]}),/no longer/);
 const oldBooking=put('bookings',{status:'cancelled',accountId:account._id,creditIssuedId:'legacy-credit',lineItems:[]});
 const oldOffer=put('rental_credit_offers',{bookingId:oldBooking._id,accountId:account._id,status:'offered',amountPence:12000});
 oldBooking.cancellationDecision={fullCreditOfferId:oldOffer._id,quote:{mode:'credit',refundAmount:0,creditAmount:120}};
 const oldJob=put('rental_cancellations',{bookingId:oldBooking._id,status:'processing',receipts:[],generation:1,retryAt:Date.now(),leaseUntil:0});
 const legacyCtx={...ctx,runAction:async()=>{},runQuery:async(ref,args)=>ref==='cancellationRecovery.due'?[oldJob]:ref==='bookings.getForCancel'?db.get(args.bookingId):Promise.reject(Error(ref)),runMutation:async(ref,args)=>ref==='rentalCreditOffers.accepted'?offers.accepted.handler(legacyCtx,args):ref==='cancellationRecovery.finishAttempt'?cancellationRecovery.finishAttempt.handler(legacyCtx,args):Promise.reject(Error(ref))};
 await checkout.reconcileCancellations.handler(legacyCtx,{});
 assert.equal(oldOffer.status,'offered');assert.equal(oldJob.status,'processing','missing credit evidence cannot be silently marked settled');
 const issue=put('credit_issues',{requestId:`rental-cancellation-${oldBooking._id}`,bookingId:oldBooking._id,accountId:account._id,creditId:'legacy-credit',amountPence:11000,reason:'legacy',createdAt:Date.now(),expiresAt:Date.now()+86400000});
 await checkout.reconcileCancellations.handler(legacyCtx,{});
 assert.equal(oldOffer.status,'offered');assert.equal(oldJob.status,'processing','a mismatched credit amount cannot be silently marked settled');
 issue.amountPence=12000;
 await checkout.reconcileCancellations.handler(legacyCtx,{});
 assert.equal(oldOffer.status,'accepted');assert.equal(oldJob.status,'succeeded','verified legacy settlement completes offer and job without issuing new credit');
 await offers.accepted.handler(ctx,{offerId:oldOffer._id});
 assert.equal(oldOffer.status,'accepted','legacy acceptance is replay-safe');
 console.log('PASS full credit: owner-bound offer, accurate quote, one invitation, direct acceptance blocked, no cancellation/refund/credit/hold mutation, stale/changed/late offers rejected.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=realDateNow});

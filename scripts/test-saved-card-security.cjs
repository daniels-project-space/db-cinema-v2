/** Actual application handlers with isolated fixtures; no real customers or money. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {load, db, put, setMock, tables} = require('./lib/rentalTestHarness.cjs');
for (const key of ['REFUNDABLE_DEPOSIT_POLICY_ENABLED','ASSESSMENT_SECURITY_POLICY_ENABLED','CANCELLATION_PROTECTION_POLICY_ENABLED','CARD_HOLD_SECURITY_POLICY_ENABLED','SETUP_INTENT_SECURITY_POLICY_ENABLED']) delete process.env[key];
const policy = load('shared/rentalSecurity.ts');
const consent = load('shared/savedCardSecurity.ts');
const agreement = load('shared/rentalAgreement.ts');
const {AGREEMENTS, IMMEDIATE_CLAIM_LEGAL_VERSION} = load('src/lib/legal.ts');
const scheduled = [];
const owner = 'saved-card-admin-fixture';
process.env.ADMIN_TOKEN = owner;
const refundReservation = r => ({token:process.env.ADMIN_TOKEN,expectedBookingId:r.bookingId,expectedAccountId:r.accountId,expectedIntentId:r.intentId,expectedAttemptedAt:r.refundReceipt?.attemptedAt,expectedNonce:r.refundNonce??0});
const ctx = {db, scheduler:{runAfter:async (...args)=>scheduled.push(args)}};
const account = put('accounts', {email:'card-owner@example.invalid'});
put('sessions', {token:'saved-card-renter', accountId:account._id, expiresAt:Date.now()+86400000});
const other = put('accounts', {email:'other-card@example.invalid'});
put('sessions', {token:'other-renter', accountId:other._id, expiresAt:Date.now()+86400000});
const line = {listingId:'listing-fixture', title:'Camera', qty:1, start:Date.now()-86400000, end:Date.now(), lineTotal:100};
function rental(overrides={}) {
  const signed=Date.now()-10*86400000;
  const a={customerName:'Card Owner',customerEmail:account.email,billingAddress:'London fixture',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',lineItems:[line],subtotal:100,deliveryFee:0,depositAmount:0,depositHoldAmount:0,currency:'GBP',securityPolicyVersion:policy.SECURITY_POLICY_VERSION,savedCardLimit:250,savedCardConsentText:consent.savedCardConsentText(250),agreementName:'Card Owner',agreementDocs:AGREEMENTS,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true};
  return put('bookings',{...a,accountId:account._id,status:'returned',agreementSignedAt:signed,laterChargeConsentAt:signed,agreementSnapshot:agreement.snapshotAgreement(a,signed,100,0),savedCardStatus:'saved',savedCardCustomerId:'cus_owned',savedCardPaymentMethodId:'pm_owned',pickedUpAt:Date.now()-2*86400000,actualReturnedAt:Date.now()-86400000,replacementValues:[{listingId:line.listingId,unitPence:250000}],returnDecision:{damageKept:200,inspection:[{listingId:line.listingId,condition:'issue',note:'Housing damaged'}]},lateFeeAmount:100,...overrides});
}
const state=load('convex/securityChargeState.ts');
const cards=load('convex/savedCardState.ts');
const evidenceForClaim=new Map();
async function makeEvidence(b,suffix){
 const cacheKey=`${b._id}:${suffix}`;if(evidenceForClaim.has(cacheKey))return evidenceForClaim.get(cacheKey);
 const file=await db.insert('chat_attachment_attempts',{accountId:b.accountId,bookingId:b._id,admin:true,requestKey:`request-${suffix}`,marker:`application/vnd.dbcinema.chat-${suffix.padEnd(32,'0').slice(0,32)}`,createdAt:Date.now(),status:'published',sha256:'a'.repeat(64),contentType:'image/jpeg',size:128,storageId:`storage-${suffix}`,name:`evidence-${suffix}.jpg`});
 const message=await db.insert('messages',{accountId:b.accountId,bookingId:b._id,sender:'owner',text:`Evidence ${suffix}`,meta:{kind:'attachment',attachmentId:file,name:`evidence-${suffix}.jpg`,contentType:'image/jpeg'}});
 await db.patch(file,{messageId:message});evidenceForClaim.set(cacheKey,file);return file;
}
async function prepare(b, kind, amount, suffix, claimBasis) {const evidenceId=await makeEvidence(b,suffix);return state.prepare.handler(ctx,{token:owner,bookingId:b._id,requestId:'assessment-request-'+suffix,kind,...(claimBasis?{claimBasis}:{}),evidenceIds:[evidenceId],amount,reason:'Documented inspected issue or late time; evidenced actual cost.'});}
async function notified(id) {await state.noticeResult.handler(ctx,{id,sent:true,recipient:account.email,subject:'Evidence',html:'Retained delivered evidence'});}
let createCalls=0, refundCalls=0, bankMode='paid';
const provider = new Map();
class Bank {
  paymentMethods={retrieve:async(id)=>({id,type:'card',customer:'cus_owned'})};
  paymentIntents={
    create:async(a,options)=>{createCalls++;assert.equal(a.capture_method,'automatic');assert.equal(a.off_session,true);assert.equal(a.customer,'cus_owned');assert.equal(a.payment_method,'pm_owned');assert.equal(options.idempotencyKey,'dbc-security-charge-'+a.metadata.securityChargeId);const id='pi_'+a.metadata.securityChargeId.replaceAll('-','_');if(provider.has(id))return provider.get(id);const pi={id,...a,status:bankMode==='auth'?'requires_action':bankMode==='decline'?'requires_payment_method':'succeeded',amount_received:['auth','decline'].includes(bankMode)?0:a.amount,payment_method:bankMode==='decline'?null:a.payment_method,last_payment_error:bankMode==='decline'?{payment_method:{id:a.payment_method}}:null,client_secret:'owned-fixture-client-secret',metadata:a.metadata};provider.set(id,pi);if(bankMode==='lost')throw Error('Lost response after provider creation');return pi;},
    retrieve:async(id)=>provider.get(id),
    list:async()=>({data:[...provider.values()],has_more:false}),
    cancel:async(id)=>{const pi={...provider.get(id),status:'canceled'};provider.set(id,pi);return pi;},
  };
  refunds={list:async()=>({data:[],has_more:false}),create:async()=>{refundCalls++;throw Error('Background must not create a refund');}};
}
setMock('stripe',{default:Bank});process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const actions=load('convex/securityCharges.ts');
const actionCtx={runQuery:async(ref,args)=>{
 if(ref==='securityChargeState.context')return state.context.handler(ctx,args);
 if(ref==='securityChargeState.byIntent')return state.byIntent.handler(ctx,args);
 if(ref==='accounts._byToken')return load('convex/accounts.ts')._byToken.handler(ctx,args);
 if(ref==='accounts._ownsRental')return load('convex/accounts.ts')._ownsRental.handler(ctx,args);
 throw Error('Unexpected query '+ref);
},runMutation:async(ref,args)=>{
 if(ref==='adminAuth.assertAdminInternal'){assert.equal(args.token,owner);return;}
 const name=ref.split('.')[1];if(ref.startsWith('securityChargeState.')&&state[name])return state[name].handler(ctx,args);
 throw Error('Unexpected mutation '+ref);
},runAction:async(ref,args)=>actions[ref.split('.')[1]].handler(actionCtx,args)};
(async()=>{
 for(const value of [0,150,999.99,1000,2500,10000])for(const protection of ['verify','deposit'])assert.deepEqual(policy.rentalSecurity(protection,value),{deposit:0,hold:0});
 assert.equal(policy.savedCardChargeLimit(2500),250);assert.equal(policy.savedCardChargeLimit(999.99),100);assert.equal(policy.savedCardChargeLimit(0),0);
 assert.deepEqual(policy.securityForPolicy(policy.LEGACY_TEN_PERCENT_HOLD_POLICY,'verify',2500),{deposit:62.5,hold:250});
 assert.deepEqual(policy.securityForPolicy(policy.LEGACY_TEN_PERCENT_HOLD_POLICY,'deposit',2500),{deposit:1250,hold:2500});
 assert.throws(()=>policy.savedCardChargeLimit(NaN));assert.throws(()=>policy.savedCardChargeLimit(-1));
 const b=rental();assert.equal(consent.assertSavedCardConsent(b),250);assert.equal(consent.savedCardRentalValue(b),2500);consent.assertSavedCardCollection(b);
 const forgedCombined={bookingId:b._id,requestId:'forged-return-claim-00001',kind:'late',amount:10,reason:'Claim submitted without frozen return.',returnAssessment:{damageAmountPence:0,damageOffsetPence:0,damageReason:'',lateAmountPence:1000,lateReason:'Claim submitted without frozen return.'}};
 for(const entry of ['prepare','prepareFromReturnDecision','prepareFromAdminAction'])
  await assert.rejects(state[entry].handler(ctx,forgedCombined),/must match the frozen owner-authorized return decision/,`${entry} cannot bypass the frozen return path`);
 assert.equal((tables.get('rental_security_charges')??[]).filter(row=>row.requestId===forgedCombined.requestId).length,0,'Rejected combined claims produce no charge');
 assert.deepEqual(policy.securityForPolicy(policy.SETUP_INTENT_SECURITY_POLICY_VERSION,'verify',4000),{deposit:0,hold:0});
 assert.deepEqual([999.99,1000,3999.99,4000].map(policy.setupIntentSecurityLimit),[50,100,100,200]);
 const scaledPolicy=policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
 assert.equal(policy.currentRentalSecurityPolicy({SETUP_INTENT_SECURITY_POLICY_ENABLED:'true'}),scaledPolicy,
   'New SetupIntent rentals use the scaled saved-card allowance policy');
 assert.deepEqual([999.99,1000,3999.99,4000,4500,8000].map(value=>policy.cardLimitForPolicy(scaledPolicy,value)),
   [50,100,100,200,250,600],
   'The allowance follows £50 below £1k, £100 below £4k, then £200 plus £100 per additional £1k continuously');
 const allowanceCopy=consent.immediateClaimConsentText(250);
 assert(allowanceCopy.includes('below £1,000 it is £50; from £1,000 to below £4,000 it is £100; at £4,000 it is £200'));
 assert(allowanceCopy.includes('£4,500 gives £250 and £8,000 gives £600'),'new-booking consent discloses the scaled replacement-value formula and examples');
 assert.equal(IMMEDIATE_CLAIM_LEGAL_VERSION,'2026-12-v39');
 assert.equal(consent.immediateClaimConsentText(250,'2026-12-v37'),consent.immediateClaimConsentText(250,'2026-12-v36'),'v37 does not change the agreed saved-card payment authority');
 assert.match(allowanceCopy,/Cosmetic damage may also be claimed under our judgement/);
 assert.doesNotMatch(consent.immediateClaimConsentText(250,'2026-12-v37'),/under our judgement/);
 const scaledUnit={...line,qty:2},scaledLimit=policy.cardLimitForPolicy(scaledPolicy,8000);
 const pennyBasket={lineItems:[{...line,qty:3},{...line,listingId:'other-listing',qty:1}],replacementValues:[{listingId:line.listingId,unitPence:1001},{listingId:'other-listing',unitPence:1002}]};
 assert.equal(consent.savedCardRentalValue(pennyBasket),40.05,'Replacement values accumulate in whole pennies before conversion');
 assert.throws(()=>consent.savedCardRentalValue({...pennyBasket,lineItems:[{...line,qty:Number.MAX_SAFE_INTEGER}]}),/replacement value needs review/,'An unsafe total cannot determine a card allowance');
 assert.throws(()=>consent.savedCardRentalValue({...pennyBasket,lineItems:[]}),/replacement value needs review/,'An empty basket cannot establish a card allowance');
 const scaledBase=rental({securityPolicyVersion:scaledPolicy,lineItems:[scaledUnit],savedCardLimit:scaledLimit,
   replacementValues:[{listingId:line.listingId,unitPence:400000}],
   savedCardConsentText:consent.immediateClaimConsentText(scaledLimit)});
 const scaledAgreement={...scaledBase,agreementDocs:load('src/lib/legal.ts').agreementsForSecurityPolicy(scaledPolicy),
   agreementReplacementValues:[{listingId:line.listingId,unitPence:400000}]};
 scaledBase.agreementSnapshot=agreement.snapshotAgreement(scaledAgreement,scaledBase.agreementSignedAt,100,0);
 assert.equal(consent.savedCardRentalValue(scaledBase),8000,'Two £4,000 replacement-value items contribute their full value');
 assert.equal(consent.assertSavedCardConsent(scaledBase),600,'The signed booking retains the £600 allowance for an £8,000 basket');
 const display=load('src/lib/adminSecurityDisplay.ts');
 const signedScaled={...scaledBase,agreementSnapshot:agreement.snapshotAgreement(scaledAgreement,scaledBase.agreementSignedAt,100,0)};
 const snapshot=JSON.parse(signedScaled.agreementSnapshot);
 snapshot.particulars.replacementValues=[{listingId:line.listingId,unitPence:400000}];
 signedScaled.agreementSnapshot=JSON.stringify(snapshot);
 assert.deepEqual(display.adminSavedCardAllowanceBasis(signedScaled),{replacementValue:8000},'Admin explains the signed total, including quantity');
 assert.equal(display.adminSavedCardAllowanceBasis({...signedScaled,savedCardLimit:200}),null,'An inconsistent limit cannot be presented as verified');
 assert.equal(display.adminSavedCardAllowanceBasis({...signedScaled,securityPolicyVersion:policy.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION}),null,'Historical flat limits are never relabelled as scaled');
 const missingBasis=JSON.parse(signedScaled.agreementSnapshot);delete missingBasis.particulars.replacementValues;
 assert.equal(display.adminSavedCardAllowanceBasis({...signedScaled,agreementSnapshot:JSON.stringify(missingBasis)}),null,'Missing signed values do not produce a guessed explanation');
 const staleFlatLimit={...scaledBase,savedCardLimit:200,savedCardConsentText:consent.immediateClaimConsentText(200)};
 staleFlatLimit.agreementSnapshot=agreement.snapshotAgreement({...scaledAgreement,savedCardLimit:200,
   savedCardConsentText:staleFlatLimit.savedCardConsentText},scaledBase.agreementSignedAt,100,0);
 assert.throws(()=>consent.assertSavedCardConsent(staleFlatLimit),/saved-card consent is missing or inconsistent/,
   'A high-value rental cannot proceed with a stale £200 flat allowance');
 const listing=put('listings',{title:'Canonical camera',active:true,depositAmount:2500,pricing:{daily:100}});
 const bookings=load('convex/bookings.ts');
 const futureStart=Math.floor(Date.now()/86400000)*86400000+7*86400000;
 const createArgs={customerEmail:account.email,customerName:'Card Owner',phone:'  +44 7700 900123  ',billingAddress:'London fixture',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',lineItems:[{...line,listingId:listing._id,start:futureStart,end:futureStart+86400000}],subtotal:100,deliveryFee:0,depositAmount:0,depositHoldAmount:0,total:100,expectedTotalDue:100,currency:'GBP',securityPolicyVersion:policy.SECURITY_POLICY_VERSION,savedCardLimit:250,agreementName:'Card Owner',agreementDocs:AGREEMENTS,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementRequestId:'canonical-saved-card-attempt-001'};
 createArgs.checkoutPhotoCapabilityHash=require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},account.email).capabilityHash;
 delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
 await assert.rejects(bookings.createPending.handler(ctx,createArgs),/security terms changed/,
   'a stale baseline policy cannot start a new rental when the default policy is v3');
 process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED='false';
 await assert.rejects(bookings.createPending.handler(ctx,{...createArgs,savedCardLimit:251}),/limit/);
 const created=await bookings.createPending.handler(ctx,createArgs),canonical=await db.get(created.bookingId);
 assert.equal(canonical.guestPhone,'+44 7700 900123');assert.equal(JSON.parse(canonical.agreementSnapshot).particulars.phone,'+44 7700 900123');
 assert.equal(canonical.depositAmount,0);assert.equal(canonical.depositHoldAmount,0);assert.equal(canonical.savedCardLimit,250);assert.equal(JSON.parse(canonical.agreementSnapshot).particulars.savedCardConsent,consent.savedCardConsentText(250));
 // The saved-card allowance scales from all booked equipment even when the
 // items are scheduled on separate dates. The peak overlap remains the value
 // used by the distinct card-hold policy.
 process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED='true';
 const staggeredItems=[
   put('listings',{title:'Staggered FX3',active:true,depositAmount:6400,pricing:{daily:100},components:[]}),
   put('listings',{title:'Staggered sound kit',active:true,depositAmount:700,pricing:{daily:100},components:[]}),
   put('listings',{title:'Staggered media',active:true,depositAmount:200,pricing:{daily:100},components:[]}),
 ];
 const staggeredPolicy=policy.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
 const staggeredStart=futureStart+30*86400000;
 const staggeredArgs={...createArgs,customerEmail:'staggered-card-owner@example.invalid',customerName:'Staggered Owner',agreementName:'Staggered Owner',
   agreementRequestId:'staggered-card-allowance-001',securityPolicyVersion:staggeredPolicy,savedCardLimit:530,
   agreementDocs:load('src/lib/legal.ts').agreementsForSecurityPolicy(staggeredPolicy),
   lineItems:staggeredItems.map((item,index)=>({...line,listingId:item._id,title:item.title,start:staggeredStart+index*86400000,end:staggeredStart+(index+1)*86400000})),
   subtotal:300,total:300,expectedTotalDue:300};
 staggeredArgs.checkoutPhotoCapabilityHash=require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},staggeredArgs.customerEmail).capabilityHash;
 const staggeredCreated=await bookings.createPending.handler(ctx,staggeredArgs),staggeredBooking=await db.get(staggeredCreated.bookingId);
 assert.equal(staggeredBooking.savedCardLimit,530,'createPending uses £7,300 total replacement value rather than £6,400 peak overlap');
 assert.equal(consent.savedCardRentalValue(staggeredBooking),7300,'the retained basket value includes all three dates');
 assert.equal(consent.assertSavedCardConsent(staggeredBooking),530,'the persisted consent validates for the full staggered basket');
 delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
 const setup=rental(),setupLegal=load('src/lib/legal.ts'),setupPolicy=policy.SETUP_INTENT_SECURITY_POLICY_VERSION,setupLimit=50,setupConsent=consent.setupIntentConsentText(setupLimit),setupDocs=setupLegal.agreementsForSecurityPolicy(setupPolicy),setupSigned=Date.now()-10*86400000;
 const setupAcceptance={...setup,securityPolicyVersion:setupPolicy,savedCardLimit:setupLimit,savedCardConsentText:setupConsent,agreementDocs:setupDocs,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true};
 await db.patch(setup._id,{securityPolicyVersion:setupPolicy,savedCardLimit:setupLimit,savedCardConsentText:setupConsent,agreementDocs:setupDocs,agreementSignedAt:setupSigned,laterChargeConsentAt:setupSigned,agreementSnapshot:agreement.snapshotAgreement(setupAcceptance,setupSigned,100,0),depositAmount:0,depositHoldAmount:0});
 assert.equal(consent.assertSavedCardConsent(setup),setupLimit);consent.assertSavedCardCollection(setup);
 const recoveryJobs=[];
 const cardState=load('convex/savedCardState.ts');
 const cardContext={...ctx,scheduler:{runAfter:async (...args)=>recoveryJobs.push(args)}};
 const recovered=rental();
 await db.patch(recovered._id,{securityPolicyVersion:setupPolicy,savedCardLimit:setupLimit,savedCardConsentText:setupConsent,agreementDocs:setupDocs,agreementSignedAt:setupSigned,laterChargeConsentAt:setupSigned,agreementSnapshot:agreement.snapshotAgreement(setupAcceptance,setupSigned,100,0),depositAmount:0,depositHoldAmount:0,status:'pending_verification',returnDecision:undefined,cancellationDecision:undefined,checkoutPaidAt:Date.now(),stripeCheckoutSessionId:'cs_recovered',savedCardStatus:'needs_setup',verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
 const cardArgs={bookingId:recovered._id,sessionId:'cs_recovered',customerId:'cus_recovered',paymentMethodId:'pm_recovered'};
 assert.equal(await cardState.save.handler(cardContext,{...cardArgs,sessionId:'cs_foreign'}),false);
 assert.equal(await cardState.save.handler(cardContext,cardArgs),true);
 assert.equal(await cardState.save.handler(cardContext,cardArgs),true);
 assert.deepEqual(recoveryJobs,[[0,'checkout.confirmAfterVerification',{bookingId:recovered._id,attempt:1}]],'The first exact card recovery wakes guarded confirmation once');
 assert.equal(recovered.status,'pending_verification','Card recovery itself never confirms a rental');
 await assert.rejects(state.prepare.handler(ctx,{token:owner,bookingId:setup._id,requestId:'setup-claim-no-basis-0001',kind:'damage',amount:20,reason:'Permanent damage with repair evidence.'}),/Choose the recorded loss or severe cosmetic-damage basis/);
 const setupDamage=await prepare(setup,'damage',20,'setup-damage-0001','severe_cosmetic_damage'),setupLate=await prepare(setup,'late',30,'setup-late-0001');
 assert.equal((await db.get(setupDamage)).claimBasis,'severe_cosmetic_damage');assert.equal(setup.savedCardChargeReservedPence,5000);
 await assert.rejects(prepare(setup,'late',0.01,'setup-late-over-cap'),/combined damage and late-fee card limit/);
 const setupList=await state.list.handler(ctx,{token:'saved-card-renter',bookingId:setup._id});assert.equal(setupList.securityPolicyVersion,setupPolicy);assert.equal(setupList.rows.find(row=>row.id===setupDamage).claimBasis,'severe_cosmetic_damage');
 for(const patch of [{savedCardLimit:251},{depositAmount:1},{savedCardConsentText:'forged'},{agreementSignedAt:1}])assert.throws(()=>consent.assertSavedCardConsent({...b,...patch}));
 for(const patch of [{status:'active'},{pickedUpAt:undefined},{actualReturnedAt:Date.now()-31*86400000},{cancellationDecision:{}},{savedCardStatus:'needs_setup'}])assert.throws(()=>consent.assertSavedCardCollection({...b,...patch}));
 for(const patch of [{pickedUpAt:Date.now()+60000,actualReturnedAt:Date.now()+120000},{actualReturnedAt:Date.now()+60000},{pickedUpAt:1.5},{actualReturnedAt:Infinity}])assert.throws(()=>consent.assertSavedCardCollection({...b,...patch}),/recorded return/,'invalid or future physical handover times cannot authorize a saved-card charge');
 const ready={...b,status:'confirmed',paidConfirmedAt:Date.now(),savedCardStatus:'needs_setup',idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationArchiveReady:true};
 assert.equal(load('shared/rentalReadiness.ts').rentalStageLabel(ready),'Awaiting saved-card setup');assert.equal(load('shared/verificationJourney.ts').verificationJourney(ready).ready,false);assert.equal(load('shared/verificationJourney.ts').verificationJourney({...ready,savedCardStatus:'saved'}).ready,true);
 await assert.rejects(prepare(b,'damage',200.001,'fraction'),/penny/);
 const beforeForeignAttempt=(tables.get('rental_security_charges')??[]).length;
 await assert.rejects(actions.prepareClaim.handler(actionCtx,{token:'foreign',ownerClaimToken:'synthetic-owner-claim',confirmed:true,bookingId:b._id,requestId:'foreign-request-0001',kind:'damage',amount:20,reason:'Documented fixture'}));
 assert.equal((tables.get('rental_security_charges')??[]).length,beforeForeignAttempt,'A foreign admin token cannot create an itemised assessment through the public action');
 const damage=await prepare(b,'damage',200,'damage-0001');assert.equal(b.savedCardChargeReservedPence,20000);
 assert.equal(await prepare(b,'damage',200,'damage-0001'),damage);assert.equal(b.savedCardChargeReservedPence,20000);
 await assert.rejects(prepare(b,'damage',201,'damage-0001'),/different/);
 await assert.rejects(prepare(b,'damage',1,'damage-0002'),/remaining recorded/);
 await assert.rejects(prepare(b,'late',51,'late-0001'),/combined/);
 const late=await prepare(b,'late',50,'late-0002');assert.equal(b.savedCardChargeReservedPence,25000);
 assert.equal(createCalls,0,'Preparing assessments and account messages cannot request bank payment');
 await state.noticeResult.handler(ctx,{id:damage,sent:false});await assert.rejects(state.claim.handler(ctx,{id:damage}),/notice/);
 await notified(damage);const d=await db.get(damage);assert.equal(d.collectAfter-d.noticeAt,7*86400000);assert.equal(d.noticeEmail,account.email);await assert.rejects(state.claim.handler(ctx,{id:damage}),/notice/);
 await assert.rejects(state.list.handler(ctx,{token:'other-renter',bookingId:b._id}),/not available/);
 const publicData=await state.list.handler(ctx,{token:'saved-card-renter',bookingId:b._id});assert(!JSON.stringify(publicData).includes('pm_owned'));assert(!JSON.stringify(publicData).includes('cus_owned'));
 await state.dispute.handler(ctx,{token:'saved-card-renter',id:late,reason:'Please review the actual return time'});
 await db.patch(damage,{collectAfter:Date.now()-1000});await assert.rejects(state.claim.handler(ctx,{id:damage}),/dispute/);
 await assert.rejects(state.acceptResolution.handler(ctx,{token:owner,id:late,expectedResolution:'review'}),/access/);
 await state.proposeResolution.handler(ctx,{token:owner,id:late,explanation:'Reviewed return evidence shows the accepted charge.'});
 await assert.rejects(state.acceptResolution.handler(ctx,{token:'saved-card-renter',id:late,expectedResolution:'stale'}),/changed/);
 await state.acceptResolution.handler(ctx,{token:'saved-card-renter',id:late,expectedResolution:(await db.get(late)).disputeResolution});
 await notified(late);await db.patch(late,{collectAfter:Date.now()-1000});
 assert.equal((await actions.collect.handler(actionCtx,{token:owner,id:damage})).status,'paid');assert.equal(createCalls,1);assert.equal(b.savedCardChargePaidPence,20000);assert.equal(b.savedCardChargeReservedPence,5000);
 await state.record.handler(ctx,{id:damage,intentId:d.intentId,state:'paid',paidPence:20000});assert.equal(b.savedCardChargePaidPence,20000,'Replayed receipts cannot double-count');
 assert.equal((await actions.collect.handler(actionCtx,{token:owner,id:late})).status,'paid');assert.equal(createCalls,2);assert.equal(b.savedCardChargePaidPence,25000);assert.equal(b.lateFeePaidFromCard,50);
 const frozen=await state.beginRefund.handler(ctx,{id:late,...refundReservation(await db.get(late)),amountPence:5000,reason:'Owner corrected return time'});
 await state.recordRefund.handler(ctx,{id:late,receipt:{...frozen.receipt,stripeRefundId:'re_fixture',status:'succeeded'},refundedPence:5000});
 const refundNotice=tables.get('rental_security_refund_notices').find(row=>row.chargeId===late);
 assert(refundNotice,'A bank-confirmed assessment refund creates a durable renter email job');assert.equal(refundNotice.amountPence,5000);assert.equal(refundNotice.cumulativePence,5000);assert.equal(refundNotice.reason,'Owner corrected return time');
 assert(scheduled.some(([,ref,args])=>ref==='securityCharges.sendRefundNotice'&&args.noticeId===refundNotice._id),'The refund email job is dispatched immediately');
 const claimedNotice=await state.claimRefundNotice.handler(ctx,{noticeId:refundNotice._id});assert.equal(claimedNotice.status,'sending');
 const noticeContext=await state.refundNoticeContext.handler(ctx,{noticeId:refundNotice._id});assert.equal(noticeContext.account._id,account._id);assert.equal(noticeContext.charge._id,late);
 await state.finishRefundNotice.handler(ctx,{noticeId:refundNotice._id,sent:true,recipient:account.email,subject:'Refund confirmed',html:'Updated assessment statement'});
 assert.equal((await db.get(refundNotice._id)).status,'sent');assert.equal((await db.get(late)).refundEmailStatus,'sent');assert.equal((await state.claimRefundNotice.handler(ctx,{noticeId:refundNotice._id})),null,'A sent refund email is not replayed');
 assert.equal(b.savedCardChargePaidPence,25000,'Refund does not restore automatic billing allowance');assert.equal(b.lateFeePaidFromCard,0);
 await state.recordRefund.handler(ctx,{id:late,receipt:{...frozen.receipt,stripeRefundId:'re_fixture',status:'failed'},refundedPence:0});assert.equal(b.lateFeePaidFromCard,50,'Refund reversals update net paid from the bank receipt');
 await assert.rejects(prepare(b,'late',1,'after-refund'),/combined/);
 const unknown=rental();const u=await prepare(unknown,'damage',10,'unknown-001');await notified(u);await db.patch(u,{state:'uncertain',collectAfter:Date.now()-1,attemptedAt:Date.now()-24*3600000});await assert.rejects(state.claim.handler(ctx,{id:u}),/second payment/);assert.equal(createCalls,2);
 const legacyNoEvidence=rental(),legacyNoEvidenceRow=put('rental_security_charges',{bookingId:legacyNoEvidence._id,accountId:legacyNoEvidence.accountId,requestId:'legacy-no-evidence-claim-0001',kind:'late',amountPence:10000,reason:'Recorded late-return assessment without attached evidence.',customerId:legacyNoEvidence.savedCardCustomerId,paymentMethodId:legacyNoEvidence.savedCardPaymentMethodId,consentSnapshot:legacyNoEvidence.agreementSnapshot,state:'notice_sent',createdAt:Date.now()-9*86400000,updatedAt:Date.now()-9*86400000,noticeAt:Date.now()-8*86400000,collectAfter:Date.now()-1}),legacyNoEvidenceId=legacyNoEvidenceRow._id;
 const beforeLegacyNoEvidenceCollection=createCalls;await assert.rejects(actions.collect.handler(actionCtx,{token:owner,id:legacyNoEvidenceId}),/Supporting evidence is required/,'a previously prepared notice without evidence is blocked before creating a bank request');assert.equal(createCalls,beforeLegacyNoEvidenceCollection,'evidence-less historic rows never reach Stripe collection');
 await db.patch(damage,{refundReceipt:{paymentIntentId:d.intentId,amountPence:20000,attemptedAt:Date.now(),status:'unknown'}});await actions.reconcileRefund.handler(actionCtx,{id:damage});assert.equal(refundCalls,0,'Read-only recovery never initiates financial execution');
 await assert.rejects(actions.reconcileReference.handler(actionCtx,{token:owner,id:u,paymentIntentId:d.intentId}),/does not match/);await assert.rejects(state.record.handler(ctx,{id:u,intentId:d.intentId,state:'paid',paidPence:1000}),/another assessment/);
 for(const mode of ['lost','auth','decline']){
  bankMode=mode;const rentalRow=rental(),id=await prepare(rentalRow,'damage',10,'bank-'+mode+'-0001');await notified(id);await db.patch(id,{collectAfter:Date.now()-1});const before=createCalls;
  const result=await actions.collect.handler(actionCtx,{token:owner,id});
  if(mode==='lost'){assert.equal(result.status,'uncertain');assert.equal(rentalRow.savedCardChargeReservedPence,1000);bankMode='paid';assert.equal((await actions.collect.handler(actionCtx,{token:owner,id})).status,'paid');assert.equal(createCalls,before+1,'A lost response is recovered by reading the original bank payment, without another creation');}
  if(mode==='auth'){assert.equal(result.status,'requires_action');assert.equal(rentalRow.savedCardChargePaidPence??0,0);assert.equal((await actions.refresh.handler(actionCtx,{token:owner,id,admin:true})).clientSecret,undefined);assert((await actions.refresh.handler(actionCtx,{token:'saved-card-renter',id})).clientSecret);await assert.rejects(actions.refresh.handler(actionCtx,{token:'other-renter',id}),/access/);await state.dispute.handler(ctx,{token:'saved-card-renter',id,reason:'Please review before bank approval'});const paused=await actions.refresh.handler(actionCtx,{token:'saved-card-renter',id});assert.equal(paused.status,'failed');assert.equal(paused.clientSecret,undefined);assert.equal(rentalRow.savedCardChargeReservedPence,0);}
  if(mode==='decline'){assert.equal(result.status,'failed');assert.equal(rentalRow.savedCardChargeReservedPence,0);assert.equal(rentalRow.savedCardChargePaidPence??0,0);}
 }
 const waiting=rental({status:'confirmed',returnDecision:undefined,actualReturnedAt:undefined,stripeCheckoutSessionId:'cs_owned',savedCardStatus:'awaiting_payment'});
 assert.equal(await cards.save.handler(ctx,{bookingId:waiting._id,sessionId:'cs_foreign',customerId:'cus_owned',paymentMethodId:'pm_owned'}),false);
 assert.equal(await cards.save.handler(ctx,{bookingId:waiting._id,sessionId:'cs_owned',customerId:'cus_owned',paymentMethodId:'pm_owned'}),true);
 await assert.rejects(cards.save.handler(ctx,{bookingId:waiting._id,sessionId:'cs_owned',customerId:'cus_other',paymentMethodId:'pm_other'}),/replay/);
 const firstRenter=rental({accountId:undefined,guestEmail:'first-rental@example.invalid',status:'pending_payment',checkoutPaidAt:Date.now(),returnDecision:undefined,actualReturnedAt:undefined,stripeCheckoutSessionId:'cs_first_rental',savedCardStatus:'awaiting_payment',savedCardCustomerId:undefined,savedCardPaymentMethodId:undefined});
 assert.equal(await cards.save.handler(ctx,{bookingId:firstRenter._id,sessionId:'cs_first_rental',customerId:'cus_first_rental',paymentMethodId:'pm_first_rental'}),true,'a paid first-time guest can save the card to the booking before email-verified account creation');
 assert.equal(firstRenter.accountId,undefined,'saving a card never creates or claims an account');
 const blockedGuest=put('accounts',{email:'blocked-first-rental@example.invalid',blockedAt:Date.now()}),blockedFirstRenter=rental({accountId:undefined,guestEmail:blockedGuest.email,status:'pending_payment',checkoutPaidAt:Date.now(),returnDecision:undefined,actualReturnedAt:undefined,stripeCheckoutSessionId:'cs_blocked_guest',savedCardStatus:'awaiting_payment',savedCardCustomerId:undefined,savedCardPaymentMethodId:undefined});
 await assert.rejects(cards.save.handler(ctx,{bookingId:blockedFirstRenter._id,sessionId:'cs_blocked_guest',customerId:'cus_blocked_guest',paymentMethodId:'pm_blocked_guest'}),/account is unavailable/,'a blocked matching account cannot pass the paid checkout card gate');
 const guest=rental({status:'pending_verification',accountId:undefined,guestEmail:'guest@example.invalid',returnDecision:undefined,actualReturnedAt:undefined,stripeCheckoutSessionId:'cs_guest',savedCardStatus:'awaiting_payment',savedCardCustomerId:undefined,savedCardPaymentMethodId:undefined});
 assert.equal(await cards.save.handler(ctx,{bookingId:guest._id,sessionId:'cs_guest',customerId:'cus_guest',paymentMethodId:'pm_guest'}),false,'unpaid pending rentals cannot save');
 guest.checkoutPaidAt=Date.now();
 assert.equal(await cards.save.handler(ctx,{bookingId:guest._id,sessionId:'cs_wrong',customerId:'cus_guest',paymentMethodId:'pm_guest'}),false);
 const originalConsent=guest.savedCardConsentText;guest.savedCardConsentText='tampered';
 await assert.rejects(cards.save.handler(ctx,{bookingId:guest._id,sessionId:'cs_guest',customerId:'cus_guest',paymentMethodId:'pm_guest'}),/consent/);
 guest.savedCardConsentText=originalConsent;
 assert.equal(await cards.save.handler(ctx,{bookingId:guest._id,sessionId:'cs_guest',customerId:'cus_guest',paymentMethodId:'pm_guest'}),true,'paid guest receipt is bound to this rental');
 assert.equal(guest.status,'pending_verification','saving a card never confirms verification or booking');
 const closed=rental();await db.patch(closed._id,{returnDecision:{...closed.returnDecision,actualReturnedAt:closed.actualReturnedAt}});await cards.markReturn.handler(ctx,{bookingId:closed._id});assert.equal(closed.returnedAt,closed.actualReturnedAt,'The physical return starts the account document-retention clock');assert.equal(closed.depositRefundAmount,0);assert.equal(closed.depositHoldCapturedForDamage,0);
 const awaitingQuote=rental({returnDecision:{damageKept:0,inspection:[{condition:'issue',details:'Repair quote pending'}]}});await prepare(awaitingQuote,'damage',20,'first-repair-quote');assert.equal(awaitingQuote.savedCardDamageAssessed,20);await assert.rejects(prepare(awaitingQuote,'damage',20,'duplicate-repair-quote'),/remaining recorded/);
 const returnAt=Date.now(),goodInspection={key:'canonical-1',title:'Canonical camera',condition:'good',details:'',openCase:false};
 await db.patch(canonical._id,{status:'returned',savedCardStatus:'saved',returnDecision:{actualReturnedAt:returnAt,damageKept:0,chargeLate:false,startedAt:returnAt,inspection:[goodInspection]}});
 await bookings.recordLateFee.handler(ctx,{bookingId:canonical._id,actualReturnedAt:returnAt,amount:0,breakdown:[]});assert.equal(canonical.savedCardStatus,'closed','A completed good inspection with no fees closes permission');
 await db.patch(canonical._id,{savedCardStatus:'saved',returnDecision:{...canonical.returnDecision,inspection:[{...goodInspection,condition:'issue',details:'Repair quote pending'}]}});
 await bookings.recordLateFee.handler(ctx,{bookingId:canonical._id,actualReturnedAt:returnAt,amount:0,breakdown:[]});assert.equal(canonical.savedCardStatus,'saved','An inspected issue with a quote pending does not close permission prematurely');
 const removed=put('accounts',{email:'removed-account@example.invalid'}),orphan=rental({accountId:removed._id});const orphanId=await prepare(orphan,'damage',10,'removed-account-case');await notified(orphanId);await db.patch(orphanId,{collectAfter:Date.now()-1});await db.delete(removed._id);await assert.rejects(state.claim.handler(ctx,{id:orphanId}),/account/);
 const ambiguousAt=Date.now()-86400000,ambiguousEnd=Date.UTC(new Date(ambiguousAt).getUTCFullYear(),new Date(ambiguousAt).getUTCMonth(),new Date(ambiguousAt).getUTCDate())-86400000;
 const ambiguous=rental({actualReturnedAt:ambiguousAt,lineItems:[{...line,qty:2,end:ambiguousEnd,dailyRate:100}]});
 const discounted=rental({actualReturnedAt:ambiguousAt,discount:10,lineItems:[{...line,qty:1,end:ambiguousEnd,dailyRate:100,lateRateBasis:'unit-v1'}]});
 await assert.rejects(prepare(discounted,'late',20,'discounted-late-rate'),/late rate needs reconciliation/i,'a discounted checkout does not prove the catalogue rate was agreed for late time');
 await assert.rejects(prepare(ambiguous,'late',20,'ambiguous-qty-rate'),/late rate needs reconciliation/i,'No fresh saved-card claim may be prepared from an ambiguous frozen rate');
 const pending=put('rental_security_charges',{bookingId:ambiguous._id,accountId:account._id,kind:'late',amountPence:2000,reason:'Previously frozen late charge',state:'notice_pending',createdAt:Date.now(),updatedAt:Date.now()});
 assert.equal(await state.claimNotice.handler(ctx,{id:pending._id}),false,'An ambiguous unsent assessment notice is not sent');
 await db.patch(pending._id,{state:'notice_sent',noticeAt:Date.now()-86400000,collectAfter:Date.now()-1});
 await assert.rejects(state.claim.handler(ctx,{id:pending._id}),/late rate needs reconciliation/i,'A previously prepared claim cannot start a new card attempt');
 await db.patch(pending._id,{state:'uncertain',attemptedAt:Date.now()-1000});
 await assert.rejects(state.claim.handler(ctx,{id:pending._id}),/late rate needs reconciliation/i,'An uncertain provider attempt cannot be replayed as a fresh collection');
 await db.patch(pending._id,{customerId:'cus_owned',paymentMethodId:'pm_owned'});
 const callsBeforeAmbiguous=createCalls;
 await assert.rejects(actions.collect.handler(actionCtx,{token:owner,id:pending._id}),/late rate needs reconciliation/i);
 assert.equal(createCalls,callsBeforeAmbiguous,'Retrying an ambiguous frozen claim must never create another bank payment');
 provider.set('pi_ambiguous_existing',{id:'pi_ambiguous_existing',status:'processing',amount:2000,amount_received:0,currency:'gbp',customer:'cus_owned',payment_method:'pm_owned',metadata:{securityChargeId:String(pending._id),bookingId:String(ambiguous._id),purpose:'rental_saved_card_charge'}});
 assert.equal((await actions.reconcileReference.handler(actionCtx,{token:owner,id:pending._id,paymentIntentId:'pi_ambiguous_existing'})).status,'processing');
 assert.equal(pending.intentId,'pi_ambiguous_existing','An existing provider attempt can still be reconciled and recorded');
 provider.get('pi_ambiguous_existing').status='succeeded';provider.get('pi_ambiguous_existing').amount_received=2000;
 assert.equal((await actions.reconcileReference.handler(actionCtx,{token:owner,id:pending._id,paymentIntentId:'pi_ambiguous_existing'})).status,'paid');
 assert.equal(createCalls,callsBeforeAmbiguous,'Provider reconciliation is read-only and never creates a replacement charge');
 assert.equal(pending.paidPence,2000);
 const paidAfterReconcile=ambiguous.savedCardChargePaidPence;
 await actions.reconcileReference.handler(actionCtx,{token:owner,id:pending._id,paymentIntentId:'pi_ambiguous_existing'});
 assert.equal(ambiguous.savedCardChargePaidPence,paidAfterReconcile,'reconciliation replay never counts a settled charge twice');
 await state.record.handler(ctx,{id:orphanId,intentId:'pi_removedaccount',state:'paid',paidPence:1000});const archivedRefund=await state.beginRefund.handler(ctx,{id:orphanId,...refundReservation(await db.get(orphanId)),amountPence:1000,reason:'Refund after account removal'});await state.recordRefund.handler(ctx,{id:orphanId,receipt:{...archivedRefund.receipt,stripeRefundId:'re_removedaccount',status:'succeeded'},refundedPence:1000});assert.equal((await db.get(orphanId)).refundedPence,1000,'Account removal cannot prevent recording an original-method refund');
 const legal=load('shared/legalDocuments.ts');assert.equal(legal.RENTAL_DRAFT_RELEASE_READY,true);const terms=JSON.stringify(legal.LEGAL_DOCS.terms);
 assert.match(terms,/£100 per rental/);assert.match(terms,/actually incurred and evidenced/);assert.match(terms,/age, condition and depreciation/);assert.match(terms,/separate payment approval/);
 const checkout=fs.readFileSync('src/app/checkout/page.tsx','utf8');
 assert(checkout.includes("I agree to all terms and conditions above. I have read them.") && checkout.includes("agree to use my uploaded photo on my profile and in chat after email verification"),'Checkout keeps the consolidated agreement checkbox and discloses profile photo consent');
 assert.doesNotMatch(checkout,/I authorise DB Cinema to save my card for one off-session payment attempt/,'The detailed saved-card authorization is not duplicated as long checkout copy');
 const currentCheckoutAgreements=load('shared/legal-history/2026-12-v35.ts').default;
 const futureClaimTerms=currentCheckoutAgreements['deposit-agreement'].sections.find(section=>section.h==='2. Future-claim ceiling and permitted reasons')?.p ?? '';
 const collectionTerms=currentCheckoutAgreements['deposit-agreement'].sections.find(section=>section.h==='3. Notice and one collection attempt')?.p ?? '';
 assert.match(futureClaimTerms,/£50 below £1,000[\s\S]*£100 from £1,000 to below £4,000[\s\S]*£200 at £4,000/,'The linked current agreement states the equipment-value ceiling');
 assert.match(futureClaimTerms,/increases continuously by £100 for each additional £1,000[\s\S]*calculated proportionally to the penny/,'The linked current agreement explains the scaled cap');
 assert.match(futureClaimTerms,/late-return charges and material, permanent cosmetic damage or loss/,'The linked current agreement defines permitted claim categories');
 assert.match(collectionTerms,/one off-session collection attempt[\s\S]*30 days after the recorded return/,'The linked current agreement describes the single collection attempt and timing');
 const historicSecurityTerms=JSON.stringify(legal.LEGAL_ARCHIVE['2026-11-v20']);
 assert.match(historicSecurityTerms,/allow at least seven days to query or dispute/,'Historic signed agreements retain their original query period');
 assert.doesNotMatch(JSON.stringify(legal.LEGAL_DOCS),/allow at least seven days to query or dispute/,'Current agreements use the latest approved collection wording');
 assert(checkout.includes("This checkbox does not authorise later off-session charges"),'Card Hold wording remains distinct');
 const holdDocs=setupLegal.agreementsForSecurityPolicy(policy.CARD_HOLD_SECURITY_POLICY_VERSION);
 assert.doesNotThrow(()=>agreement.assertCurrentAgreement({name:'Card Owner',securityHoldConsent:true,laterChargeConsent:false,documents:holdDocs,securityPolicyVersion:policy.CARD_HOLD_SECURITY_POLICY_VERSION},'pickup'));
 assert.throws(()=>agreement.assertCurrentAgreement({name:'Card Owner',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:holdDocs,securityPolicyVersion:policy.CARD_HOLD_SECURITY_POLICY_VERSION},'pickup'),/does not authorise later off-session charges/);
 bankMode='paid';await notified(setupDamage);await db.patch(setupDamage,{collectAfter:Date.now()-1});const beforeSetupCharge=createCalls;assert.equal((await actions.collect.handler(actionCtx,{token:owner,id:setupDamage})).status,'paid');assert.equal(createCalls,beforeSetupCharge+1);assert.equal(setup.savedCardChargePaidPence,2000,'The SetupIntent-policy consent can support the later off-session claim after the notice window.');
 assert(!consent.savedCardConsentText(250).includes('administration'));assert(!fs.readFileSync('src/app/checkout/page.tsx','utf8').includes('£100 damage'));
 assert.deepEqual(legal.LEGAL_ARCHIVE['2026-10-v12'],load('shared/legal-history/2026-10-v12.ts').default);
 console.log('PASS saved-card security: no upfront security, total-value allowance across staggered dates, peak-value holds, historic terms, exact consent, ownership, seven-day invoice due date, combined cap/replay, dispute acceptance, bank receipts, refund/reversal without allowance reuse, unknown outcome safety and no background refund.');
})().catch(error=>{console.error(error);process.exitCode=1;});

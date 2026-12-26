const assert=require('node:assert/strict');const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const policy=load('shared/rentalSecurity.ts'),consent=load('shared/savedCardSecurity.ts'),agreement=load('shared/rentalAgreement.ts'),{agreementsForSecurityPolicy}=load('src/lib/legal.ts');
process.env.ADMIN_TOKEN='dual-security-fixture-admin';const account=put('accounts',{email:'fixture@example.invalid'}),now=Date.now(),signed=now-4*86400000;
const base={customerName:'Fixture renter',customerEmail:account.email,billingAddress:'Fixture road, London',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',lineItems:[{listingId:'camera-fixture',title:'Camera',qty:1,start:now-2*86400000,end:now-86400000,lineTotal:100,dailyRate:100,lateRateBasis:'line-v1'}],subtotal:100,deliveryFee:0,depositAmount:50,depositHoldAmount:0,currency:'GBP',securityPolicyVersion:policy.REFUNDABLE_DEPOSIT_POLICY_VERSION,savedCardLimit:250,savedCardConsentText:consent.savedCardConsentText(250,50),agreementName:'Fixture renter',agreementDocs:agreementsForSecurityPolicy(policy.REFUNDABLE_DEPOSIT_POLICY_VERSION),securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true};
const b=put('bookings',{...base,total:150,accountId:account._id,status:'returned',agreementSignedAt:signed,laterChargeConsentAt:signed,agreementSnapshot:agreement.snapshotAgreement(base,signed,150,0),savedCardStatus:'saved',savedCardCustomerId:'cus_fixture',savedCardPaymentMethodId:'pm_fixture',pickedUpAt:now-3*86400000,actualReturnedAt:now-86400000,replacementValues:[{listingId:'camera-fixture',unitPence:250000}],depositRefunded:true,depositKept:50,depositRefundAmount:0,returnDecision:{damageKept:175,inspection:[{condition:'issue',note:'Fixture inspected housing damage'}]},lateFeeAmount:100});
const state=load('convex/securityChargeState.ts');const ctx={db,scheduler:{runAfter:async()=>{}}};let serial=0;
async function evidenceFor(suffix){const file=await db.insert('chat_attachment_attempts',{accountId:account._id,bookingId:b._id,admin:true,requestKey:`request-${suffix}`,marker:`application/vnd.dbcinema.chat-${suffix.padEnd(32,'0').slice(0,32)}`,createdAt:Date.now(),status:'published',sha256:'a'.repeat(64),contentType:'image/jpeg',size:128,storageId:`storage-${suffix}`,name:`evidence-${suffix}.jpg`});const message=await db.insert('messages',{accountId:account._id,bookingId:b._id,sender:'owner',text:`Evidence ${suffix}`,meta:{kind:'attachment',attachmentId:file,name:`evidence-${suffix}.jpg`,contentType:'image/jpeg'}});await db.patch(file,{messageId:message});return file;}
const prep=async(kind,amount)=>{const evidenceId=await evidenceFor(String(++serial));return state.prepare.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id,requestId:'dual-fixture-request-'+serial,kind,evidenceIds:[evidenceId],amount,reason:'Fixture evidenced condition assessment.'});};
(async()=>{
 assert.equal(consent.assertSavedCardConsent(b),250);assert.equal(consent.retainedDepositPence(b),5000);consent.assertSavedCardCollection(b);
 const partial={...b,depositKept:25,depositRefundAmount:25,depositReturnReceipts:[{paymentIntentId:'pi_cash',stripeRefundId:'re_cash',amountPence:2500,status:'pending'}]};
 assert.throws(()=>consent.assertSavedCardCollection(partial),/Finish the refundable deposit settlement/,'A pending refund cannot unlock another card collection.');
 partial.depositReturnReceipts[0].status='succeeded';assert.doesNotThrow(()=>consent.assertSavedCardCollection(partial));
 await assert.rejects(prep('damage',126),/remaining recorded assessment/);
 const damage=await prep('damage',125);
 await assert.rejects(prep('late',76),/combined damage and late-fee card limit/);
 const late=await prep('late',75);assert.equal(b.savedCardChargeReservedPence,20000);
 await assert.rejects(prep('damage',1),/remaining recorded assessment/);
 for(const bad of [-1,NaN,51,0.001])assert.throws(()=>consent.retainedDepositPence({...b,depositKept:bad}));
 assert.throws(()=>consent.assertSavedCardCollection({...b,depositRefunded:false}),/Finish the refundable deposit settlement/);
 assert.throws(()=>consent.assertSavedCardConsent({...b,depositAmount:100}),/missing or inconsistent/);
 const row=await db.get(damage);Object.assign(row,{state:'notice_sent',noticeAt:now-8*86400000,collectAfter:now-1});
 b.savedCardChargeReservedPence=20100;await assert.rejects(state.claim.handler(ctx,{id:damage}),/combined accepted limit/);assert.equal(row.state,'notice_sent','No collection lease granted over allowance');b.savedCardChargeReservedPence=20000;
 assert.equal((await state.claim.handler(ctx,{id:damage})).amountPence,12500);
 assert((await db.get(late)).state==='notice_pending');
 console.log('PASS actual dual-policy consent/prepare/claim: retained cash offsets same damage and combined cap, unfinished settlements blocked, malformed cash rejected, no provider calls.');
})().catch(e=>{console.error(e);process.exitCode=1});

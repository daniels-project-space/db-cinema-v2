const assert=require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
let intent;
class StripeFixture { paymentIntents={retrieve:async()=>intent}; }
setMock('stripe',{default:StripeFixture});
const state=load('convex/securityChargeState.ts');
const actions=load('convex/securityCharges.ts');
const {bookingRentalCashLedger}=load('convex/lib/rentalRevenue.ts');
const account=put('accounts',{email:'test@example.invalid'});
const booking=put('bookings',{accountId:account._id,status:'active',total:100,depositAmount:0,checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:10000,stripePaymentIntentId:'pi_original'});
const now=Math.floor(Date.now()/1000)*1000;
const charge=put('rental_security_charges',{bookingId:booking._id,accountId:account._id,state:'paid',kind:'damage',amountPence:2000,paidPence:2000,intentId:'pi_assess',createdAt:now-10000,attemptedAt:now-9000,customerId:'cus_test',paymentMethodId:'pm_test'});
intent={id:'pi_assess',status:'succeeded',livemode:false,amount:2000,amount_received:2000,currency:'gbp',customer:'cus_test',payment_method:'pm_test',metadata:{purpose:'rental_saved_card_charge',bookingId:booking._id,securityChargeId:charge._id},
 latest_charge:{id:'ch_test',object:'charge',paid:true,captured:true,disputed:false,livemode:false,payment_intent:'pi_assess',currency:'gbp',amount_captured:2000,balance_transaction:{id:'txn_test',object:'balance_transaction',type:'charge',currency:'gbp',amount:2000,source:'ch_test',created:now/1000}}};
const ctx={db,scheduler:{runAfter:async()=>{}},runQuery:async(ref,{id})=>{assert.equal(ref,'securityChargeState.context');return {charge,booking,account};},runMutation:async(ref,args)=>{
 if(ref==='securityChargeState.record')return state.record.handler(ctx,args);
 if(ref==='securityChargeState.capturePaymentBalanceEvidence')return state.capturePaymentBalanceEvidence.handler(ctx,args);
 throw Error(ref);
}};
(async()=>{
 const ledger=()=>bookingRentalCashLedger(ctx,booking);
 assert.deepEqual(await state.missingAssessmentBalanceEvidence.handler(ctx,{}),[charge._id]);
 assert.equal(await state.claimAssessmentBalanceCheck.handler(ctx,{id:charge._id}),true);
 assert.equal(await state.claimAssessmentBalanceCheck.handler(ctx,{id:charge._id}),false);
 assert.deepEqual(await state.missingAssessmentBalanceEvidence.handler(ctx,{}),[]);
 assert.equal((await ledger()).events.find(e=>e.paymentIntentId==='pi_assess').occurredAt,null);
 intent.latest_charge.balance_transaction.source='ch_wrong';
 await actions.reconcile.handler(ctx,{id:charge._id});
 assert.equal(charge.paymentBalanceEvidence,undefined,'mismatched transaction is never recorded');
 intent.latest_charge.balance_transaction.source='ch_test';
 await actions.reconcile.handler(ctx,{id:charge._id});
 assert.equal((await ledger()).events.find(e=>e.paymentIntentId==='pi_assess').occurredAt,now);
 assert.deepEqual(await state.missingAssessmentBalanceEvidence.handler(ctx,{}),[]);
 const rev=booking.rmv2Revision;
 await actions.reconcile.handler(ctx,{id:charge._id});
 assert.equal(booking.rmv2Revision,rev,'replay does not queue another revision');
 await assert.rejects(()=>state.capturePaymentBalanceEvidence.handler(ctx,{id:charge._id,bookingId:booking._id,intentId:'pi_assess',chargeId:'ch_test',transactionId:'txn_other',occurredAt:now,amountPence:2000,livemode:false}));
 console.log('PASS assessment balance recovery validates provider linkage and replay');
})().catch(e=>{console.error(e);process.exitCode=1;});

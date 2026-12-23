const assert = require('node:assert/strict');
const {load,db,put,setMock,tables}=require('./lib/rentalTestHarness.cjs');
const receipts=new Map();let creates=0;
class Bank {
 paymentIntents={retrieve:async id=>({id,status:'succeeded',currency:'gbp',amount_received:15000})};
 refunds={list:pi=>({async *[Symbol.asyncIterator](){for(const r of receipts.values())if(r.payment_intent===pi.payment_intent)yield r}}),
  retrieve:async id=>receipts.get(id),create:async (a,o)=>{creates++;const r={id:'re_'+creates,payment_intent:a.payment_intent,amount:a.amount,currency:'gbp',status:'succeeded',metadata:a.metadata};receipts.set(r.id,r);return r;}};
}
setMock('stripe',{default:Bank});process.env.STRIPE_SECRET_KEY='sk_test_fixture';process.env.ADMIN_TOKEN='owner-fixture';
const ops=load('convex/rentalOperations.ts'), checkout=load('convex/checkout.ts');
const ctx={db,scheduler:{runAfter:async()=>{}},runQuery:async(ref,a)=>ops[ref.split('.')[1]].handler(ctx,a),runMutation:async(ref,a)=>ops[ref.split('.')[1]].handler(ctx,a),runAction:async(ref,a)=>checkout[ref.split('.')[1]].handler(ctx,a)};
(async()=>{
 const booking=put('bookings',{status:'active',total:150,depositAmount:50,stripePaymentIntentId:'pi_original',guestEmail:'test@example.invalid',lineItems:[{listingId:'camera',qty:1,start:1,end:2}]});
 const now=Date.now(), job=put('rental_refunds',{bookingId:booking._id,requestId:'refund-original-00001',reason:'Operator adjustment',amountPence:3000,status:'failed',createdAt:now,updatedAt:now,allocations:[{paymentIntentId:'pi_original',amountPence:3000}],parts:[{paymentIntentId:'pi_original',amountPence:3000,stripeRefundId:'re_failed',status:'failed'}],refundReceipts:[{paymentIntentId:'pi_original',amountPence:3000,stripeRefundId:'re_failed',attemptedAt:now,status:'failed'}]});
 const old={id:'re_failed',payment_intent:'pi_original',amount:3000,currency:'gbp',status:'failed',metadata:{rentalRefundId:job._id,rentalPaymentIntent:'pi_original',bookingId:booking._id}};receipts.set(old.id,old);
 const args={token:process.env.ADMIN_TOKEN,refundId:job._id,requestId:'retry-attempt-000001',confirmed:true};
 for(const change of [{status:'pending'},{amount:2999},{currency:'usd'},{metadata:{}}]){receipts.set(old.id,{...old,...change});await assert.rejects(checkout.retryRentalRefund.handler(ctx,args),/Stripe no longer/);assert.equal(creates,0);}
 receipts.set(old.id,old);
 const result=await checkout.retryRentalRefund.handler(ctx,args);assert.equal(result.status,'succeeded');assert.equal(creates,1);
 assert.equal(job.retryHistory[0].failedParts[0].attemptKey,'retry-attempt-000001-1');assert.equal(job.parts[0].attemptKey,'retry-attempt-000001-1');
 assert.equal((await checkout.retryRentalRefund.handler(ctx,args)).status,'succeeded');assert.equal(creates,1,'replaying a retry never creates another refund');
 await ops.recordRefundReceipt.handler(ctx,{id:job._id,receipt:{...job.refundReceipts[0],status:'succeeded'}});
 assert(job.refundAmbiguity,'late success of the original attempt fences the refund');
 await assert.rejects(checkout.retryRentalRefund.handler(ctx,{...args,requestId:'retry-attempt-000002'}),/needs review/);
 assert.equal(creates,1,'an ambiguous refund cannot be retried');
 const snapshot=load('convex/lib/rentalControlsSnapshot.ts').rentalControlsSnapshot;
 const partial={_id:'refund-partial',status:'pending',amountPence:3000,parts:[{paymentIntentId:'pi_original',stripeRefundId:'re_partial',amountPence:1000,status:'succeeded'}]};
 const before=snapshot(booking,[partial]);
 assert.notEqual(snapshot(booking,[{...partial,parts:[{...partial.parts[0],status:'failed'}]}]),before,
   'a partial provider result changing must invalidate the reviewed refund snapshot even when aggregate status is unchanged');
 assert.notEqual(snapshot(booking,[{...partial,refundStatusConflict:true}]),before,'conflicting provider evidence invalidates the review');
 const booking2=put('bookings',{status:'active',total:150,depositAmount:50,stripePaymentIntentId:'pi_original_2',guestEmail:'test2@example.invalid',lineItems:[{listingId:'camera',qty:1,start:1,end:2}]});
 const time=Date.now(), split=put('rental_refunds',{bookingId:booking2._id,requestId:'refund-split-000001',reason:'Operator adjustment',amountPence:3000,status:'failed',createdAt:time,updatedAt:time,
   allocations:[{paymentIntentId:'pi_a',amountPence:1000},{paymentIntentId:'pi_b',amountPence:2000}],
   parts:[{paymentIntentId:'pi_a',amountPence:1000,stripeRefundId:'re_a',status:'succeeded'},{paymentIntentId:'pi_b',amountPence:2000,stripeRefundId:'re_b',status:'failed'}],
   refundReceipts:[{paymentIntentId:'pi_a',amountPence:1000,stripeRefundId:'re_a',attemptedAt:time,status:'succeeded'},{paymentIntentId:'pi_b',amountPence:2000,stripeRefundId:'re_b',attemptedAt:time,status:'failed'}]});
 for(const [id,pi,amount,status] of [['re_a','pi_a',1000,'succeeded'],['re_b','pi_b',2000,'failed']])
  receipts.set(id,{id,payment_intent:pi,amount,currency:'gbp',status,metadata:{rentalRefundId:split._id,rentalPaymentIntent:pi,bookingId:booking2._id}});
 receipts.get('re_a').status='pending';
 await assert.rejects(checkout.retryRentalRefund.handler(ctx,{...args,refundId:split._id,requestId:'retry-split-000001'}),/Stripe no longer/);
 assert.equal(creates,1,'an unconfirmed previously successful part blocks the whole retry');
 receipts.get('re_a').status='succeeded';
 assert.equal((await checkout.retryRentalRefund.handler(ctx,{...args,refundId:split._id,requestId:'retry-split-000001'})).status,'succeeded');
 assert.equal(creates,2,'only the failed part is refunded again');
 assert.equal(split.parts.find(p=>p.paymentIntentId==='pi_a').stripeRefundId,'re_a');
 assert.equal(creates,2);
 console.log('PASS failed rental refund retry: provider identity, one attempt, replay and late-success fence');
})().catch(e=>{console.error(e);process.exitCode=1});

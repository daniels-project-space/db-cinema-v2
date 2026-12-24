const assert = require('node:assert/strict');
const {load,db,put,setMock,tables}=require('./lib/rentalTestHarness.cjs');
const receipts=new Map(),balances=new Map();let creates=0;
class Bank {
 balanceTransactions={retrieve:async id=>balances.get(id)};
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
 await assert.rejects(checkout.retryRentalRefund.handler(ctx,args),/returned.*balance|returned.*funds/i,'A failed rental refund needs proof that its funds returned');
 assert.equal(creates,0);
 await assert.rejects(ops.beginRentalRefundRetry.handler(ctx,{token:args.token,id:job._id,requestId:args.requestId,confirmed:true,providerBookingId:booking._id,failedParts:[{paymentIntentId:'pi_original',stripeRefundId:'re_failed'}]}),/failed Stripe refund changed/i,'The internal transition requires the balance proof');
 for(const verifiedAt of [Date.now()-121000,Date.now()+60000])
  await assert.rejects(ops.beginRentalRefundRetry.handler(ctx,{token:args.token,id:job._id,requestId:args.requestId,confirmed:true,providerBookingId:booking._id,failedParts:[{paymentIntentId:'pi_original',stripeRefundId:'re_failed',failureBalanceTransactionId:'txn_rental',failureBalanceVerifiedAt:verifiedAt}]}),/failed Stripe refund changed/i,'Stale or future proof cannot reserve a rental retry');
 old.failure_balance_transaction='txn_rental';balances.set('txn_rental',{id:'txn_rental',source:old.id,type:'refund_failure',currency:'gbp',amount:3000,status:'available'});
 const validToken=process.env.ADMIN_TOKEN,mutationBeforeRevocation=ctx.runMutation;
 ctx.runMutation=async(ref,input)=>{if(ref==='rentalOperations.beginRentalRefundRetry')process.env.ADMIN_TOKEN='revoked-fixture';return mutationBeforeRevocation(ref,input)};
 try{await assert.rejects(checkout.retryRentalRefund.handler(ctx,args),/unauthorized/i,'Authority is rechecked in the atomic rental-refund reservation');}finally{ctx.runMutation=mutationBeforeRevocation;process.env.ADMIN_TOKEN=validToken;}
 assert.equal(creates,0);
 const otherBooking=put('bookings',{status:'active'}),originalMutation=ctx.runMutation;
 ctx.runMutation=async(ref,input)=>{if(ref==='rentalOperations.beginRentalRefundRetry')job.bookingId=otherBooking._id;return originalMutation(ref,input)};
 try{await assert.rejects(checkout.retryRentalRefund.handler(ctx,args),/refund booking or account changed/i,'A changed booking cannot use another booking’s provider proof');}finally{ctx.runMutation=originalMutation;job.bookingId=booking._id;}
 assert.equal(creates,0);
 const otherAccount=put('accounts',{email:'other@example.invalid'});
 ctx.runMutation=async(ref,input)=>{if(ref==='rentalOperations.beginRentalRefundRetry')job.expectedAccountId=otherAccount._id;return originalMutation(ref,input)};
 try{await assert.rejects(checkout.retryRentalRefund.handler(ctx,args),/refund booking or account changed/i,'A changed account cannot use the earlier provider proof');}finally{ctx.runMutation=originalMutation;delete job.expectedAccountId;}
 assert.equal(creates,0);
 const result=await checkout.retryRentalRefund.handler(ctx,args);assert.equal(result.status,'succeeded');assert.equal(creates,1);
 assert.equal(job.retryHistory[0].failedParts[0].attemptKey,'retry-attempt-000001-1');assert.equal(job.parts[0].attemptKey,'retry-attempt-000001-1');
 assert.equal(job.retryHistory[0].failedParts[0].failureBalanceTransactionId,'txn_rental');
 delete job.retryHistory[0].failedParts[0].failureBalanceTransactionId;delete job.retryHistory[0].failedParts[0].failureBalanceVerifiedAt;
 balances.clear();assert.equal((await checkout.retryRentalRefund.handler(ctx,args)).status,'succeeded');assert.equal(creates,1,'A pre-existing retry without new proof never creates another refund or needs a new balance read');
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
 receipts.get('re_b').failure_balance_transaction='txn_split';balances.set('txn_split',{id:'txn_split',source:'re_b',type:'refund_failure',currency:'gbp',amount:2000,status:'available'});
 receipts.get('re_a').status='pending';
 await assert.rejects(checkout.retryRentalRefund.handler(ctx,{...args,refundId:split._id,requestId:'retry-split-000001'}),/Stripe no longer/);
 assert.equal(creates,1,'an unconfirmed previously successful part blocks the whole retry');
 receipts.get('re_a').status='succeeded';
 split.parts[0].status='failed';split.refundReceipts[0].status='failed';receipts.get('re_a').status='failed';
 receipts.get('re_a').failure_balance_transaction='txn_first';balances.set('txn_first',{id:'txn_first',source:'re_a',type:'refund_failure',currency:'gbp',amount:1000,status:'available'});
 delete receipts.get('re_b').failure_balance_transaction;
 await assert.rejects(checkout.retryRentalRefund.handler(ctx,{...args,refundId:split._id,requestId:'retry-split-000001'}),/returned.*balance|returned.*funds/i,'Every failed allocation needs returned-funds proof');
 assert.equal(creates,1,'One missing proof cannot start any part of a split retry');assert.equal(split.retryHistory,undefined);
 await assert.rejects(ops.beginRentalRefundRetry.handler(ctx,{token:args.token,id:split._id,requestId:'retry-split-000001',confirmed:true,providerBookingId:booking2._id,failedParts:['pi_a','pi_b'].map((paymentIntentId,index)=>({paymentIntentId,stripeRefundId:index?'re_b':'re_a',failureBalanceTransactionId:'txn_first',failureBalanceVerifiedAt:Date.now()}))}),/own returned-funds proof/i,'Two refunds cannot share one balance transaction');
 split.parts[0].status='succeeded';split.refundReceipts[0].status='succeeded';receipts.get('re_a').status='succeeded';receipts.get('re_b').failure_balance_transaction='txn_split';
 assert.equal((await checkout.retryRentalRefund.handler(ctx,{...args,refundId:split._id,requestId:'retry-split-000001'})).status,'succeeded');
 assert.equal(creates,2,'only the failed part is refunded again');
 assert.equal(split.parts.find(p=>p.paymentIntentId==='pi_a').stripeRefundId,'re_a');
 assert.equal(creates,2);
 console.log('PASS failed rental refund retry: provider identity, one attempt, replay and late-success fence');
})().catch(e=>{console.error(e);process.exitCode=1});

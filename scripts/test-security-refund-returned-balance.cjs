const assert = require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='owner-fixture';process.env.STRIPE_SECRET_KEY='sk_test_fixture';
let creates=0, balance=null, approvalStatus='rejected';
const previous={id:'re_failed',payment_intent:'pi_security',amount:1000,currency:'gbp',status:'failed',metadata:{}};
class Bank {
 refunds={list:()=>Object.assign(Promise.resolve({data:[previous],has_more:false}),{async *[Symbol.asyncIterator](){yield previous;}}),retrieve:async()=>previous,create:async a=>{creates++;return {id:'re_new',payment_intent:a.payment_intent,amount:a.amount,currency:'gbp',status:'pending'};}};
 balanceTransactions={retrieve:async()=>balance};
 rawRequest=async()=>({id:'apreq_rejected',object:'v2.core.approval_request',action:'refund.create',status:approvalStatus});
}
setMock('stripe',{default:Bank});
const state=load('convex/securityChargeState.ts'),actions=load('convex/securityCharges.ts');
const ctx={db,scheduler:{runAfter:async()=>{}}};
const actionCtx={runQuery:async(ref,a)=>state[ref.split('.')[1]].handler(ctx,a),runMutation:async(ref,a)=>state[ref.split('.')[1]].handler(ctx,a)};
(async()=>{
 const account=put('accounts',{email:'synthetic@example.invalid'}),booking=put('bookings',{accountId:account._id});
 const receipt={paymentIntentId:'pi_security',amountPence:1000,attemptedAt:Date.now()-10000,stripeRefundId:'re_failed',status:'failed'};
 const charge=put('rental_security_charges',{bookingId:booking._id,accountId:account._id,state:'paid',intentId:'pi_security',paidPence:1000,refundReceipt:receipt});
 await assert.rejects(actions.refundPayment.handler(actionCtx,{token:process.env.ADMIN_TOKEN,id:charge._id,reason:'Correct assessment'}),/returned.*balance|returned.*funds/i);
 assert.equal(creates,0);assert.equal(charge.refundReceipt,receipt);assert.equal(charge.refundNonce,undefined);
 previous.failure_balance_transaction='txn_security';
 balance={id:'txn_security',source:previous.id,type:'refund_failure',currency:'gbp',amount:1000,status:'pending'};
 await assert.rejects(actions.refundPayment.handler(actionCtx,{token:process.env.ADMIN_TOKEN,id:charge._id,reason:'Correct assessment'}),/returned.*balance|returned.*funds/i);
 balance.status='available';
 charge.refundReceipt={...receipt,paymentIntentId:'pi_other'};
 await assert.rejects(actions.refundPayment.handler(actionCtx,{token:process.env.ADMIN_TOKEN,id:charge._id,reason:'Correct assessment'}),/refund payment changed/i);
 charge.refundReceipt=receipt;
 const args={token:process.env.ADMIN_TOKEN,id:charge._id,reason:'Correct assessment',amountPence:1000,expectedBookingId:booking._id,expectedAccountId:account._id,expectedIntentId:'pi_security',expectedAttemptedAt:receipt.attemptedAt,expectedReceiptAmount:receipt.amountPence,expectedReceiptPayment:receipt.paymentIntentId,expectedRefundId:receipt.stripeRefundId,expectedReceiptStatus:receipt.status,expectedNonce:0};
 charge.refundReceipt={...receipt,paymentIntentId:'pi_other'};
 await assert.rejects(state.beginRefund.handler(ctx,{...args,expectedReceiptPayment:'pi_other',failedProof:{refundId:previous.id,transactionId:'txn_security',verifiedAt:Date.now()}}),/refund payment changed/i,'The atomic reservation also rejects mismatched original payments');
 charge.refundReceipt=receipt;
 await assert.rejects(state.beginRefund.handler(ctx,args),/returned.*balance|returned.*funds/i,'Atomic reservation cannot bypass provider proof');
 await assert.rejects(state.beginRefund.handler(ctx,{...args,failedProof:{refundId:previous.id,transactionId:'txn_security',verifiedAt:Date.now()-121000}}),/returned.*balance|returned.*funds/i,'Stale proof cannot reserve');
 const originalMutation=actionCtx.runMutation;
 actionCtx.runMutation=async(ref,a)=>{if(ref==='securityChargeState.beginRefund')process.env.ADMIN_TOKEN='revoked';return originalMutation(ref,a)};
 try{await assert.rejects(actions.refundPayment.handler(actionCtx,{token:args.token,id:charge._id,reason:args.reason}),/unauthorized/i);}finally{process.env.ADMIN_TOKEN=args.token;actionCtx.runMutation=originalMutation;}
 assert.equal(creates,0);
 actionCtx.runMutation=async(ref,a)=>{if(ref==='securityChargeState.beginRefund')charge.refundReceipt={...charge.refundReceipt,amountPence:999};return originalMutation(ref,a)};
 try{await assert.rejects(actions.refundPayment.handler(actionCtx,{token:args.token,id:charge._id,reason:args.reason}),/refund changed/i);}finally{charge.refundReceipt=receipt;actionCtx.runMutation=originalMutation;}
 assert.equal(creates,0,'A changed saved receipt cannot reuse another receipt’s provider proof');
 await actions.refundPayment.handler(actionCtx,{token:args.token,id:charge._id,reason:args.reason});
 assert.equal(creates,1);assert.equal(charge.refundHistory[0].failureBalanceTransactionId,'txn_security');
 await assert.rejects(state.beginRefund.handler(ctx,{...args,failedProof:{refundId:previous.id,transactionId:'txn_security',verifiedAt:Date.now()}}),/changed|already being reconciled/i,'An old snapshot cannot reserve twice');
 const approval=put('rental_security_charges',{bookingId:booking._id,accountId:account._id,state:'paid',intentId:'pi_security',paidPence:1000,refundReceipt:{paymentIntentId:'pi_security',amountPence:1000,attemptedAt:Date.now()-10000,approvalRequestId:'apreq_rejected',status:'failed'}});
 approvalStatus='pending';await assert.rejects(actions.refundPayment.handler(actionCtx,{token:args.token,id:approval._id,reason:args.reason}),/approval changed/i);
 approvalStatus='rejected';await actions.refundPayment.handler(actionCtx,{token:args.token,id:approval._id,reason:args.reason});assert.equal(creates,2,'A confirmed rejected approval may be retried without nonexistent returned-funds proof');
 console.log('PASS security refund returned balance');
})().catch(error=>{console.error(error);process.exitCode=1});

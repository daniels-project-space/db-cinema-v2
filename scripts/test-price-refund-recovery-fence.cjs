const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
let session,providerReads=0;
h.setMock('stripe',{default:class{constructor(){this.checkout={sessions:{retrieve:async()=>{providerReads++;return session}}}}}});
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const state=h.load('convex/rentalPriceState.ts'),payments=h.load('convex/rentalPricePayments.ts');
const booking=h.put('bookings',{status:'active'});
const row=h.put('rental_price_adjustments',{bookingId:booking._id,status:'refund_review',delta:25,reconcileAttempts:0});
const ctx={db:h.db,scheduler:{runAfter:async()=>{}},runQuery:async(ref)=>{if(ref==='rentalPriceState.pending')return [row];throw Error(`unexpected query ${ref}`)},runMutation:async(ref,args)=>{if(ref==='rentalPriceState.reconciliationResult')return state.reconciliationResult.handler(ctx,args);throw Error(`unexpected mutation ${ref}`)}};
(async()=>{
 await assert.rejects(state.resumeReview.handler(ctx,{id:row._id}),/refund receipt needs review/);assert.equal(row.status,'refund_review');
 row.status='refund_pending';for(let count=0;count<3;count++)await payments.reconcile.handler(ctx,{});
 assert.equal(providerReads,0);assert.equal(row.status,'refund_review');assert.match(row.reconcileError,/refund receipt needs review/);
 Object.assign(row,{acceptedAt:Date.now()-10000,sessionId:'cs_test_example',paymentIntentId:'pi_example',refundReceipt:{paymentIntentId:'pi_other',amountPence:2500,status:'pending'}});
 await assert.rejects(state.resumeReview.handler(ctx,{id:row._id}),/refund receipt needs review/);assert.equal(row.status,'refund_review');
 row.refundReceipt.paymentIntentId='pi_example';await state.resumeReview.handler(ctx,{id:row._id});assert.equal(row.status,'refund_pending');
 session={id:'cs_test_example',status:'open',payment_status:'unpaid'};await payments.reconcile.handler(ctx,{});assert.equal(providerReads,1);assert.match(row.reconcileError,/paid price receipt needs review/);
 console.log('PASS price refund recovery rejects missing or inconsistent receipts and does not silently accept an unpaid session.');
})().catch(error=>{console.error(error);process.exitCode=1});

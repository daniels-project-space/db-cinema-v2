const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const state=load('convex/rentalPriceState.ts');
const bookings=load('convex/bookings.ts');
const ctx={db,scheduler:{runAfter:async()=>{}}};
const booking=put('bookings',{status:'active',lineItems:[],total:100,depositAmount:0});
const adjustment=put('rental_price_adjustments',{bookingId:booking._id,status:'awaiting_payment',delta:25});
booking.activePriceAdjustmentId=adjustment._id;
const receipt={paymentIntentId:'pi_synthetic',amountPence:2500,attemptedAt:Date.now()-1000,stripeRefundId:'re_synthetic',status:'pending'};
(async()=>{
 await assert.rejects(state.recordRefund.handler(ctx,{id:adjustment._id,receipt:{...receipt,status:'succeeded',stripeRefundId:undefined}}),/receipt mismatch/);
 assert.equal(adjustment.status,'awaiting_payment');assert.equal(booking.activePriceAdjustmentId,adjustment._id,'missing Stripe refund identity cannot unlock the rental');
 await state.recordRefund.handler(ctx,{id:adjustment._id,receipt});
 assert.equal(adjustment.status,'refund_pending');
 await assert.rejects(state.recordRefund.handler(ctx,{id:adjustment._id,receipt:{...receipt,paymentIntentId:'pi_other'}}),/receipt mismatch/);
 assert.equal(booking.activePriceAdjustmentId,adjustment._id,'A pending refund must keep the rental operation locked');
 await assert.rejects(bookings.beginReturnDecision.handler(ctx,{bookingId:booking._id,actualReturnedAt:Date.now(),damageKept:0,chargeLate:false}),/open rental change/i);
 await state.recordRefund.handler(ctx,{id:adjustment._id,receipt:{...receipt,status:'succeeded'}});
 assert.equal(adjustment.status,'refunded');assert.equal(booking.activePriceAdjustmentId,undefined);
 await state.recordRefund.handler(ctx,{id:adjustment._id,receipt});
 assert.equal(adjustment.status,'refunded','An older pending receipt cannot reverse a completed refund');
 for(const status of ['unknown','awaiting_approval','failed']){
  const other=put('bookings',{status:'active',lineItems:[],total:100,depositAmount:0});
  const item=put('rental_price_adjustments',{bookingId:other._id,status:'awaiting_payment',delta:25});other.activePriceAdjustmentId=item._id;
  await state.recordRefund.handler(ctx,{id:item._id,receipt:{...receipt,status}});
  assert.equal(item.status,'refund_review');assert.equal(other.activePriceAdjustmentId,item._id,`${status} must keep the rental operation locked`);
 }
 console.log('PASS price refund locks the rental until the original refund settles. Synthetic receipts only.');
})().catch(error=>{console.error(error);process.exitCode=1});

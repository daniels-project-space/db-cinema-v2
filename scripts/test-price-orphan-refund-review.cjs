const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='orphan-refund-owner';
const state=load('convex/rentalPriceState.ts');
const old=put('rental_price_adjustments',{bookingId:'missing',status:'refund_review',createdAt:1,sessionId:'cs_private',paymentIntentId:'pi_private',delta:25,refundReceipt:{status:'pending',stripeRefundId:'re_private'}});
for(let index=0;index<32;index++){const booking=put('bookings',{status:'active'});put('rental_price_adjustments',{bookingId:booking._id,status:'refund_review',createdAt:index+2,delta:10});}
const args={token:process.env.ADMIN_TOKEN,status:'refund_review',paginationOpts:{numItems:30,cursor:null}};
(async()=>{
 await assert.rejects(state.adminOrphanRefunds.handler({db},{...args,token:'renter'}),/unauthorized/);
 await assert.rejects(state.adminOrphanRefunds.handler({db},{...args,paginationOpts:{numItems:31,cursor:null}}),/page size/);
 const first=await state.adminOrphanRefunds.handler({db},args);assert.equal(first.page.length,0);assert.equal(first.isDone,false);
 const second=await state.adminOrphanRefunds.handler({db},{...args,paginationOpts:{numItems:30,cursor:first.continueCursor}});
 assert.deepEqual(second.page,[{id:old._id,status:'refund_review',createdAt:1}],'Only an opaque reference and review status leave the server');
 console.log('PASS orphan refund review: admin-only, paginated and no payment identifiers exposed.');
})().catch(error=>{console.error(error);process.exitCode=1});

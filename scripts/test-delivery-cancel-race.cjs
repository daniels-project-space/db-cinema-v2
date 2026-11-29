const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const delivery=load('convex/rentalDelivery.ts'),state=load('convex/rentalDeliveryState.ts');
(async()=>{
 const booking=put('bookings',{status:'confirmed'}),quote=put('rental_delivery_quotes',{bookingId:booking._id,status:'awaiting_acceptance',updatedAt:Date.now()});
 const ctx={db,runQuery:async(ref)=>{assert.equal(ref,'rentalDeliveryState.quoteContext');return {quote:{...quote}};},runMutation:async(ref,args)=>{if(ref==='adminAuth.assertAdminInternal')return;if(ref==='rentalDeliveryState.expire'){quote.status='paid';return state.expire.handler({db},args);}throw Error(`Unexpected mutation ${ref}`);}};
 await assert.rejects(delivery.cancelQuote.handler(ctx,{token:'admin-fixture',id:quote._id}),/changed|paid|review/i,'A quote paid between lookup and expiry must not be reported cancelled');
 assert.equal(quote.status,'paid','The concurrent paid state is preserved');
 console.log('PASS delivery cancellation race: paid quote cannot be reported closed. Synthetic data only.');
})().catch(error=>{console.error(error);process.exitCode=1});

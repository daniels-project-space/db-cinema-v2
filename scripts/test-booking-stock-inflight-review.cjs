const assert=require('node:assert/strict');
const {load,db,put,setMock,tables}=require('./lib/rentalTestHarness.cjs');
setMock('./lib/rentalSwapAuthority',{checkoutStockAuthorityAvailable:()=>true,swapAuthorityAvailable:()=>true});process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL='true';
const claims=load('convex/bookingStockClaims.ts'),ctx={db,scheduler:{runAfter:async()=>{}}};
const start=Date.UTC(2031,0,1),end=start+86400000;
const unit=put('inventory_units',{rmv2ItemId:'manager-item-1'}),listing=put('listings',{components:[{inventoryUnitId:unit._id,qty:1}]});
async function fixture(){
 const booking=put('bookings',{status:'pending_verification',stripeCheckoutSessionId:'cs_fixture',stripePaymentIntentId:'pi_fixture',checkoutPaidAt:Date.now(),checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,total:100,currency:'GBP',verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),diditDecisionAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},pickupTime:'10:00',lineItems:[{listingId:listing._id,start,end,qty:1}]});
 const prepared=await claims.prepare.handler(ctx,{bookingId:booking._id,sessionId:'cs_fixture',paymentIntentId:'pi_fixture'});assert(prepared.ready);return {booking,claim:await db.get(prepared.id)};
}
(async()=>{
 for(const cause of ['capacity_conflict','unknown','cancelled','item_changed','payment_revoked']){
  const {booking,claim}=await fixture(),token=`lease-${cause}`;assert.equal((await claims.lease.handler(ctx,{id:claim._id,token})).status,'leased');
  if(cause==='cancelled')booking.status='cancelled';else if(cause==='item_changed')booking.lineItems[0].qty=2;else if(cause==='payment_revoked')booking.checkoutPaymentStatus='unpaid';else booking.checkoutLocalStockStatus=cause;
  const requestId=`booking_${booking._id}`;
  assert.equal((await claims.record.handler(ctx,{id:claim._id,token,receipt:{requestId,fingerprint:`fingerprint-${cause}`,state:'prepared'}})).status,'review');
  assert.equal(claim.managerRequestId,requestId);assert.equal(claim.fingerprint,`fingerprint-${cause}`);assert.equal(claim.reviewRemoteState,'prepared');assert.equal(claim.state,'review');assert.equal(claim.retryAt,undefined);
  assert.equal((await claims.record.handler(ctx,{id:claim._id,token,receipt:{requestId:'forged',fingerprint:'forged',state:'prepared'}})).status,'stale');assert.equal(claim.managerRequestId,requestId);
  assert.equal((await claims.lease.handler(ctx,{id:claim._id,token:'resume'})).status,'review','Review cannot silently resume or release remote stock');
 }
 const expired=await fixture();await claims.lease.handler(ctx,{id:expired.claim._id,token:'late'});expired.booking.checkoutLocalStockStatus='unknown';expired.claim.leaseUntil=Date.now()-1;assert.equal((await claims.lease.handler(ctx,{id:expired.claim._id,token:'replacement'})).status,'review');
 assert.equal(expired.claim.reviewPendingPhase,'acquiring');assert.equal(expired.claim.leaseToken,'late');
 const expiredRequestId=`booking_${expired.booking._id}`;
 assert.equal((await claims.record.handler(ctx,{id:expired.claim._id,token:'wrong',receipt:{requestId:expiredRequestId,fingerprint:'fp-late',state:'prepared'}})).status,'stale');
 await assert.rejects(claims.record.handler(ctx,{id:expired.claim._id,token:'late',receipt:{requestId:expiredRequestId,fingerprint:'',state:'prepared'}}),/reconciliation/);assert.equal(expired.claim.leaseToken,'late');
 assert.equal((await claims.record.handler(ctx,{id:expired.claim._id,token:'late',receipt:{requestId:expiredRequestId,fingerprint:'fp-late',state:'execution_started'}})).status,'review');assert.equal(expired.claim.reviewRemoteState,'execution_started');assert.equal(expired.claim.managerRequestId,expiredRequestId);
 const execution=await fixture(),executionRequestId=`booking_${execution.booking._id}`,executionKey=`booking_execution_${execution.booking._id}`;await claims.lease.handler(ctx,{id:execution.claim._id,token:'acquire'});await claims.record.handler(ctx,{id:execution.claim._id,token:'acquire',receipt:{requestId:executionRequestId,fingerprint:'fp-execution',state:'prepared'}});await claims.lease.handler(ctx,{id:execution.claim._id,token:'execute'});execution.booking.checkoutLocalStockStatus='capacity_conflict';await claims.reviewOutstandingBookingClaim(ctx,execution.booking._id);
 await assert.rejects(claims.record.handler(ctx,{id:execution.claim._id,token:'execute',receipt:{requestId:'other',fingerprint:'fp-execution',executionKey,state:'execution_started'}}),/reconciliation/);assert.equal(execution.claim.managerRequestId,executionRequestId);
 assert.equal((await claims.record.handler(ctx,{id:execution.claim._id,token:'execute',receipt:{requestId:executionRequestId,fingerprint:'fp-execution',executionKey,state:'execution_started'}})).status,'review');assert.equal(execution.claim.reviewRemoteState,'execution_started');
 const ambiguous=await fixture();await claims.lease.handler(ctx,{id:ambiguous.claim._id,token:'ambiguous'});ambiguous.booking.checkoutLocalStockStatus='unknown';await claims.reviewOutstandingBookingClaim(ctx,ambiguous.booking._id);await claims.releaseLease.handler(ctx,{id:ambiguous.claim._id,token:'ambiguous'});assert.equal(ambiguous.claim.state,'review');assert.equal(ambiguous.claim.retryAt,undefined);assert.equal(ambiguous.claim.reviewPendingPhase,'acquiring','Unknown remote result retains its original phase for manual reconciliation');
 assert((tables.get('admin_notifications')??[]).some(row=>row.bookingId===execution.booking._id));
 console.log('PASS in-flight booking claim reviews retain remote identity and state across invalidation, expired leases, replay, mismatch and execution races. Synthetic handlers only.');
})().catch(error=>{console.error(error);process.exitCode=1});

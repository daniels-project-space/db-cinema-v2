const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
h.setMock('../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:false});
h.setMock('../../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:false});
const bookings=h.load('convex/bookings.ts'),worker=h.load('convex/diditShadowBatches.ts');
const jobs=[],ctx={db:h.db,scheduler:{runAfter:async(...args)=>jobs.push(args)}};
const now=Date.now(),start=Math.floor(now/86400000)*86400000+86400000;
const account=h.put('accounts',{email:'race@example.invalid'}),checks={identity:'approved',selfie:'approved',address:'approved'};
const source=h.put('bookings',{accountId:account._id,idVerifiedAt:now-3600000,idVerifyStatus:'verified',idVerificationSource:'didit',verificationProvider:'didit',diditSessionId:'source-session',verificationChecks:checks});
const booking=h.put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_verification',idVerifiedAt:source.idVerifiedAt,idVerifyStatus:'verified',idVerificationSource:'reused_didit',verificationProvider:'didit',verificationReusedFrom:source._id,verificationChecks:checks,checkoutPaidAt:now-1000,stripeCheckoutSessionId:'cs_race',stripePaymentIntentId:'pi_race',lineItems:[{listingId:'camera',qty:1,start,end:start+86400000,pickupTime:'12:00'}]});
const hold=h.put('reservations',{bookingId:booking._id,status:'hold',source:'site'});
(async()=>{
 assert.equal(await worker.resumeReusedVerificationConfirmation(ctx,booking),true,'an approved source schedules confirmation');
 assert(jobs.some(job=>job[1]==='checkout.confirmAfterVerification'));
 for(const change of [{idVerifyStatus:'rejected'},{diditProviderPendingRevision:2},{verificationReuseBlockedSessionId:'source-session'}]){
  Object.assign(source,{idVerifyStatus:'verified',diditProviderPendingRevision:undefined,verificationReuseBlockedSessionId:undefined},change);
  const result=await bookings.confirm.handler(ctx,{bookingId:booking._id,paymentIntentId:'pi_race'});
  assert.equal(result.awaitingVerification,true,'confirmation rechecks the source even with the rollout disabled');
  assert.equal(booking.status,'pending_verification');assert.equal(hold.status,'hold','the paid stock is retained');
 }
 Object.assign(source,{idVerifyStatus:'verified',diditProviderPendingRevision:undefined,verificationReuseBlockedSessionId:undefined});
 await assert.rejects(bookings.confirm.handler(ctx,{bookingId:booking._id,paymentIntentId:'pi_race'}),/verified Stripe checkout receipt/,'the retained local approval passes the source fence without consulting Didit');
 booking.verificationReusedFrom=undefined;
 assert.equal((await bookings.confirm.handler(ctx,{bookingId:booking._id,paymentIntentId:'pi_race'})).awaitingVerification,true,'missing source provenance cannot bypass the check');
 assert.equal(hold.status,'hold');
 console.log('PASS reused verification confirmation rechecks local source after scheduling with rollout disabled');
})().catch(error=>{console.error(error);process.exitCode=1});

const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const enabled=process.argv[2]==='enabled';
h.setMock('../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:enabled});
const worker=h.load('convex/diditShadowBatches.ts'),api=h.load('convex/diditShadow.ts');
const jobs=[],ctx={db:h.db,scheduler:{runAfter:async(...args)=>jobs.push(args)}};
const now=Date.now(),verifiedAt=now-3600000,start=Math.floor(now/86400000)*86400000+86400000;
const account=h.put('accounts',{}),checks={identity:'approved',selfie:'approved',address:'approved'};
const source=h.put('bookings',{accountId:account._id,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:verifiedAt,verificationChecks:checks,diditSessionId:'provider-session',diditProviderPendingRevision:1});
const shadow=h.put('didit_shadow_verifications',{bookingId:source._id,state:'promoted',sessionId:source.diditSessionId,providerEventRevision:1});source.diditShadowSourceId=shadow._id;
const make=overrides=>h.put('bookings',{accountId:account._id,status:'pending_verification',verificationProvider:'didit',idVerificationSource:'reused_didit',idVerifyStatus:'verified',idVerifiedAt:verifiedAt,verificationChecks:checks,verificationReusedFrom:source._id,checkoutPaidAt:now-1000,stripeCheckoutSessionId:'cs_fixture',lineItems:[{listingId:'listing',start,end:start+86400000,qty:1}],pickupTime:'12:00',...overrides});
const good=make({}),unpaid=make({checkoutPaidAt:undefined}),mismatch=make({accountId:'accounts-other'}),declined=make({idVerifyStatus:'rejected'}),expired=make({lineItems:[{listingId:'listing',start:start+100*86400000,end:start+101*86400000,qty:1}]}),closed=make({cancellationDecision:{kind:'cancel'}}),confirmed=make({status:'confirmed'});
if(!enabled)for(const rental of [good,unpaid,mismatch,declined,expired,closed,confirmed])rental.diditProviderPendingRevision=1;
const confirmations=()=>jobs.filter(job=>job[1]==='checkout.confirmAfterVerification');
(async()=>{
 if(enabled){
  await worker.queueShadowProjection(ctx,shadow._id,1);
  await worker.projectPage.handler(ctx,{shadowId:shadow._id,eventRevision:1,generation:shadow.projectionGeneration,cursor:null});
  assert.equal(confirmations().length,0,'a provider decision awaiting reconciliation cannot resume a booking');
 }
 assert.equal(await api.markPromotedReconciled.handler(ctx,{shadowId:shadow._id,sessionId:shadow.sessionId,eventRevision:1}),true);
 if(enabled){
  const args={shadowId:shadow._id,eventRevision:1,generation:shadow.projectionGeneration,cursor:null};
  assert.equal(await worker.projectPage.handler(ctx,args),true);
  assert.equal(await worker.projectPage.handler(ctx,args),false,'a projection replay cannot queue duplicate confirmations');
 }
 assert.deepEqual(confirmations().map(job=>job[2].bookingId),[good._id],'only the paid, current, matching and approved reused booking is resumed');
 assert.equal(await api.markPromotedReconciled.handler(ctx,{shadowId:shadow._id,sessionId:shadow.sessionId,eventRevision:1}),false,'reconciliation cannot replay');
 assert.equal(confirmations().length,1);
 account.blockedAt=now;
 assert.equal(await worker.resumeReusedVerificationConfirmation(ctx,good),false,'a restricted account cannot be resumed');
 assert.equal(confirmations().length,1);
 console.log(`PASS source reapproval resumes eligible paid rentals (${enabled?'paged':'legacy'} path)`);
})().catch(error=>{console.error(error);process.exitCode=1});

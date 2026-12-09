const assert = require('node:assert/strict');
const {load,db,put} = require('./lib/rentalTestHarness.cjs');
const {claimDiditSessionSlot} = load('convex/bookings.ts');
const {conflictingDiditAccountClaim} = load('convex/lib/diditAccountClaimBoundary.ts');
const now=Date.now(),account=put('accounts',{email:'later-claim@example.invalid',name:'Later Claim',emailVerifiedAt:now,activeDiditLaterHandover:'reserved-later-handover'});
const booking=put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:account.name,billingAddress:'1 Example Road SW1A 1AA',status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'required',checkoutPaidAt:now,lineItems:[{start:now+86400000,end:now+2*86400000,pickupTime:'10:00'}],depositHoldAmount:0});
const ctx={db,scheduler:{runAfter:async()=>{}}};
(async()=>{
 assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'other-session',protocolVersion:1})).kind,'busy');
 assert.equal(booking.diditSessionClaim,undefined,'a conflicting claim cannot allocate provider work');
 delete account.activeDiditLaterHandover;
 assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'after-clear',protocolVersion:1})).kind,'owner');
 const retryAccount=put('accounts',{email:'retry-lane@example.invalid',name:'Retry Lane',emailVerifiedAt:now});
 const retrySource=put('bookings',{accountId:retryAccount._id,accountAccessRequired:false,guestEmail:retryAccount.email,agreementName:retryAccount.name,
  billingAddress:'1 Example Road SW1A 1AA',status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'rejected',
  checkoutPaidAt:now,diditSessionId:'uncertain-resubmission-session',
  lineItems:[{start:now+86400000,end:now+2*86400000,pickupTime:'10:00'}],depositHoldAmount:0});
 const sibling=put('bookings',{accountId:retryAccount._id,accountAccessRequired:false,guestEmail:retryAccount.email,agreementName:retryAccount.name,
  billingAddress:'1 Example Road SW1A 1AA',status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'required',
  checkoutPaidAt:now,lineItems:[{start:now+86400000,end:now+2*86400000,pickupTime:'10:00'}],depositHoldAmount:0});
 assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:sibling._id,claimId:'ordinary-rejection-does-not-block',protocolVersion:1})).kind,'owner',
  'an ordinary resolved rejection does not block another paid rental');
 await load('convex/bookings.ts').releaseDiditSessionClaim.handler(ctx,{bookingId:sibling._id,claimId:'ordinary-rejection-does-not-block'});
 retryAccount.activeDiditVerification=undefined;
 retrySource.diditReviewClaim={requestId:'retry-write',sessionId:'uncertain-resubmission-session',decision:'renter-resubmit',startedAt:now,outcomeUnknown:true,auditMarker:'f'.repeat(32)};
 assert.deepEqual(await claimDiditSessionSlot.handler(ctx,{bookingId:sibling._id,claimId:'no-second-provider-session',protocolVersion:1}),
  {kind:'waiting',sourceBookingId:retrySource._id},'a paid rental waits on an uncertain resubmission instead of opening a parallel Didit session');
 assert.equal(sibling.diditSessionClaim,undefined,'the sibling is not granted a provider-creation lease');
 for(const field of ['activeDiditVerification','activeDiditShadow'])assert.equal(conflictingDiditAccountClaim({[field]:'present'},'later_handover'),true,`${field} fences later renewal`);
 console.log('PASS later-handover shared Didit account fence; no provider action.');
})().catch(error=>{console.error(error);process.exitCode=1});

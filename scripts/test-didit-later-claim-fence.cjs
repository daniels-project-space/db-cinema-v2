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
 for(const field of ['activeDiditVerification','activeDiditShadow'])assert.equal(conflictingDiditAccountClaim({[field]:'present'},'later_handover'),true,`${field} fences later renewal`);
 console.log('PASS later-handover shared Didit account fence; no provider action.');
})().catch(error=>{console.error(error);process.exitCode=1});

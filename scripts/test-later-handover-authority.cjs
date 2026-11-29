const assert = require('node:assert/strict');
const {load, db, put} = require('./lib/rentalTestHarness.cjs');
const {inspect} = load('convex/laterHandoverAuthority.ts');
const {londonRentalInstant} = load('shared/rentalWindow.ts');
const now = Date.now(), day = Math.floor(now / 86400000) * 86400000;
const nextDay = day + 86400000, pickup = londonRentalInstant(nextDay, '10:00');
const account = put('accounts', {email:'later@example.invalid', emailVerifiedAt:now-1000});
const booking = put('bookings', {accountId:account._id, guestEmail:account.email, status:'active', paidConfirmedAt:now-1000,pickedUpAt:now-1000,
  verificationProvider:'didit', idVerificationSource:'didit', idVerifyStatus:'verified', idVerifiedAt:pickup-90*86400000,
  verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}, lineItems:[
    {lineInstanceId:'first',listingId:'camera',qty:1,start:day-86400000,pickupTime:'10:00'},
    {lineInstanceId:'later',listingId:'lens',qty:2,start:nextDay,pickupTime:'10:00'}]});
const receipt = put('rental_handover_receipts', {bookingId:booking._id, items:[{lineInstanceId:'first',quantity:1}]});
const ctx = {db}, args = {bookingId:booking._id,accountId:account._id};
(async()=>{
 const initial=await inspect.handler(ctx,args);
 assert.deepEqual(initial.outstanding,[{lineInstanceId:'later',quantity:2,pickupAt:pickup}]);
 assert.equal(initial.deadline,pickup+2*3600000);
 assert.deepEqual(await inspect.handler(ctx,args),initial,'replay returns the same authority');
 const partial=put('rental_handover_receipts',{bookingId:booking._id,items:[{lineInstanceId:'later',quantity:1}]});
 const changed=await inspect.handler(ctx,args);assert.equal(changed.outstanding[0].quantity,1);assert.notEqual(changed.snapshot,initial.snapshot,'handover changes invalidate the authority snapshot');
 await db.delete(partial._id);
 booking.idVerifiedAt++;assert.equal(await inspect.handler(ctx,args),null,'a pass covering the remaining pickup needs no renewal');booking.idVerifiedAt--;
 const originalNow=Date.now;Date.now=()=>pickup+2*3600000;
 try{assert.equal(await inspect.handler(ctx,args),null,'the per-item two-hour cutoff is exclusive');}finally{Date.now=originalNow;}
 const foreign=put('accounts',{email:'foreign@example.invalid',emailVerifiedAt:now});
 assert.equal(await inspect.handler(ctx,{...args,accountId:foreign._id}),null,'another account cannot claim this handover');
 booking.pickedUpAt=undefined;assert.equal(await inspect.handler(ctx,args),null,'active status alone cannot prove the first handover');booking.pickedUpAt=now-1000;
 account.blockedAt=now;assert.equal(await inspect.handler(ctx,args),null,'a restricted account cannot start a renewal');delete account.blockedAt;
 receipt.items=[{lineInstanceId:'first',quantity:2}];assert.equal(await inspect.handler(ctx,args),null,'corrupt handover totals fail closed');
 assert.equal(booking.status,'active','inspection never changes the active rental or contacts the provider');
 console.log('PASS isolated later-handover authority: ownership, quantity, deadline and replay fences; no provider action.');
})().catch(error=>{console.error(error);process.exitCode=1});

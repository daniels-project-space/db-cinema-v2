const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const bookings=h.load('convex/bookings.ts'),jobs=[],ctx={db:h.db,scheduler:{runAfter:async(...args)=>jobs.push(args)}};
const now=Date.now(),account=h.put('accounts',{email:'restricted@example.invalid',blockedAt:now-1});
const make=(status,accountId)=>h.put('bookings',{status,accountId,guestEmail:account.email,checkoutPaidAt:now-1000,stripeCheckoutSessionId:'cs_restricted',stripePaymentIntentId:'pi_restricted',verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:now-2000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[]});
(async()=>{
 for(const [status,accountId] of [['pending_verification',account._id],['pending_payment',account._id],['pending_verification','accounts-missing']]){
  const booking=make(status,accountId),reservation=h.put('reservations',{bookingId:booking._id,status:'hold',source:'site'}),before=jobs.length;
  const result=await bookings.confirm.handler(ctx,{bookingId:booking._id,paymentIntentId:'pi_restricted'});
  assert.equal(result.awaitingAccountReview,true);
  assert.equal(result.awaitingVerification,true);
  assert.equal(booking.status,'pending_verification');
  assert.equal(booking.paidConfirmedAt,undefined);
  assert.equal(reservation.status,'hold','paid stock must not be released');
  assert(!jobs.slice(before).some(job=>/postBookingMessages|confirmation|refund/i.test(String(job[1]))),'no confirmation or refund is sent');
  await bookings.confirm.handler(ctx,{bookingId:booking._id,paymentIntentId:'pi_restricted'});
  assert.equal((h.tables.get('admin_notifications')??[]).filter(row=>row.bookingId===booking._id).length,1,'retries do not duplicate the review alert');
 }
 console.log('PASS restricted or missing account blocks paid confirmation without releasing stock or refunding');
})().catch(error=>{console.error(error);process.exitCode=1});

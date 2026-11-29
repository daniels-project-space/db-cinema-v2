const assert = require('node:assert/strict');
const {load, db, put} = require('./lib/rentalTestHarness.cjs');
const {londonRentalInstant} = load('shared/rentalWindow.ts');
const {confirm, claimDiditSessionSlot, markDiditSessionCreationUnknown} = load('convex/bookings.ts');
const now = Date.now();
const day = Math.floor(now / 86400000) * 86400000 + 60 * 86400000;
const pickup = londonRentalInstant(day, '10:00');
const approvedAt = pickup - 90 * 86400000;
const jobs = [];
const context = {db, scheduler:{runAfter:async (...args) => jobs.push(args)}};

(async () => {
  for (const lineItems of [[], [{start:day}], [{start:day,pickupTime:'10:00'}, {start:day,pickupTime:'invalid'}]]) {
    const unknownPickup = put('bookings', {status:'pending_verification', verificationProvider:'didit', idVerifyStatus:'verified', idVerificationSource:'didit', idVerifiedAt:now - 1000, verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}, lineItems, guestEmail:'unknown-pickup@example.invalid'});
    const unknownResult = await confirm.handler(context, {bookingId:unknownPickup._id});
    assert.equal(unknownResult.awaitingVerification, true, 'approval must not confirm a booking when any pickup cannot be established');
    assert.equal(unknownPickup.status, 'pending_verification');
    assert.equal(unknownPickup.paidConfirmedAt, undefined);
  }
  const missingDecision = put('bookings', {status:'pending_verification', verificationProvider:'didit', idVerifyStatus:'verified', idVerificationSource:'didit', idVerifiedAt:now - 1000, verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}, lineItems:[{start:day,pickupTime:'10:00'}], guestEmail:'timing-test@example.invalid', checkoutPaidAt:now - 1000, checkoutPaymentStatus:'paid', checkoutPaymentAmountPence:1000, checkoutPaymentCurrency:'GBP', currency:'GBP', total:10, stripeCheckoutSessionId:'cs_test_timing', stripePaymentIntentId:'pi_test_timing'});
  const timingResult = await confirm.handler(context, {bookingId:missingDecision._id,paymentIntentId:'pi_test_timing'});
  assert.equal(timingResult.awaitingVerificationReview, true, 'paid approval without a Didit decision timestamp reaches the timing review gate');
  assert.equal(missingDecision.verificationConfirmationIssue, 'provider_confirmation_failed');
  assert.equal(missingDecision.status, 'pending_verification');
  const rental = put('bookings', {status:'pending_verification', verificationProvider:'didit', idVerifyStatus:'verified', idVerificationSource:'didit', idVerifiedAt:approvedAt, verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}, lineItems:[{start:day,pickupTime:'10:00'}], guestEmail:'pickup-test@example.invalid'});
  const result = await confirm.handler(context, {bookingId:rental._id});
  assert.equal(result.awaitingVerification, true);
  assert.equal(rental.status, 'pending_verification');
  assert.equal(rental.paidConfirmedAt, undefined);
  assert.ok(approvedAt < now && approvedAt + 90 * 86400000 > now, 'the approval is valid now but expires exactly at pickup');
  assert.ok(!jobs.some(job => /postBookingMessages|verification.*email/i.test(String(job[1]))));
  process.env.GUEST_VERIFICATION_REUSE_ENABLED = 'true';
  rental.checkoutPaidAt = now - 1;
  rental.diditSessionId = 'original-approved-session';
  assert.equal((await claimDiditSessionSlot.handler(context,{bookingId:rental._id,claimId:'first-refresh',previousSessionId:rental.diditSessionId,protocolVersion:1})).kind,'owner');
  assert.equal((await claimDiditSessionSlot.handler(context,{bookingId:rental._id,claimId:'second-refresh',previousSessionId:rental.diditSessionId,protocolVersion:1})).kind,'busy','another refresh cannot claim the same booking');
  assert.equal(await markDiditSessionCreationUnknown.handler(context,{bookingId:rental._id,claimId:'first-refresh'}),true);
  assert.deepEqual(await claimDiditSessionSlot.handler(context,{bookingId:rental._id,claimId:'retry-after-unknown',previousSessionId:rental.diditSessionId,protocolVersion:1}),{kind:'uncertain',attemptId:'first-refresh'},'an uncertain provider creation is recovered, not duplicated');
  console.log('Pickup confirmation guard passed');
})().catch(error => {console.error(error); process.exitCode=1});

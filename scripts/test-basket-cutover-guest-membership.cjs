const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const bookings=load('convex/bookings.ts');

(async()=>{
  const savedFlag=process.env.GUEST_BASKET_CHECKOUT_ENABLED;
  try{
    process.env.GUEST_BASKET_CHECKOUT_ENABLED='true';
    const membershipRequest='fixture-guest-membership-request-00000001';
    const seedHash=crypto.createHash('sha256').update(membershipRequest).digest('hex');
    const account=put('accounts',{email:'guest@example.invalid',emailVerificationRequired:true,checkoutSeedHash:seedHash});
    const membership=put('membership_checkouts',{accountId:account._id,requestId:membershipRequest,state:'open'});
    const booking=put('bookings',{accountId:account._id,membershipCheckoutId:membership._id,status:'pending_payment',agreementRequestId:'guest-accepted-attempt-0001',checkoutInputFingerprint:'a'.repeat(64),stripeCheckoutSessionId:'cs_test_guest_existing'});
    const query={requestId:booking.agreementRequestId,checkoutInputFingerprint:booking.checkoutInputFingerprint,membershipRequestId:membershipRequest,recoveryAcrossCutover:true};
    assert.equal((await bookings.checkoutAttempt.handler({db},query)).sessionId,booking.stripeCheckoutSessionId,'the existing guest capability can recover its own session');
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},{...query,membershipRequestId:undefined}),/basket checkout is unavailable/i);
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},{...query,membershipRequestId:'wrong-membership-request-000000000001'}),/basket checkout is unavailable/i);
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},{...query,checkoutInputFingerprint:'b'.repeat(64)}),/basket checkout is unavailable/i);
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},{...query,accountToken:'invalid-token'}),/basket checkout is unavailable/i,'an invalid signed-in session cannot fall back to the guest path');
    account.checkoutSeedHash='b'.repeat(64);
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},query),/basket checkout is unavailable/i,'the request ID must match the seeded account');
    account.checkoutSeedHash=seedHash;
    account.blockedAt=Date.now();
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},query),/basket checkout is unavailable/i,'a blocked account cannot use the guest capability');
    delete account.blockedAt;account.hash='registered-account-password-hash';
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},query),/basket checkout is unavailable/i,'an upgraded account must authenticate');
    delete account.hash;membership.accountId='accounts-other';
    await assert.rejects(()=>bookings.checkoutAttempt.handler({db},query),/basket checkout is unavailable/i,'membership must belong to the booking account');
    membership.accountId=account._id;account.stripeSubscriptionId='sub_fixture';membership.state='complete';
    assert.equal((await bookings.checkoutAttempt.handler({db},query)).sessionId,booking.stripeCheckoutSessionId,'an already-activated guest subscription must not strand its exact checkout');
    account.emailVerificationRequired=false;
    assert.equal((await bookings.checkoutAttempt.handler({db},query)).sessionId,booking.stripeCheckoutSessionId,'verification alone must not strand a credentialless guest with its original capability');
    console.log('PASS cross-cutover guest membership: matching seeded capability, owner and booking required.');
  }finally{
    if(savedFlag===undefined)delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;else process.env.GUEST_BASKET_CHECKOUT_ENABLED=savedFlag;
  }
})().catch(error=>{console.error(error);process.exitCode=1});

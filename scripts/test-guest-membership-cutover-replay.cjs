// Actual checkout and lookup handlers, synthetic Convex records and fake Stripe.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'test-checkout-membership-session-retry.cjs');
let source=fs.readFileSync(filename,'utf8');
const context='  const ctx = {';
const lookup='      if (ref === "bookings.checkoutAttempt") {';
const scenario='  if (scenario.includes("accessory-")) {';
for(const marker of [context,lookup,scenario])if(source.split(marker).length!==2)throw Error('Fixture shape changed; refusing to run probe.');
source=source.replace(context,`  const guestHash=require('node:crypto').createHash('sha256').update(requestId).digest('hex');
  const guestAccount=harness.put('accounts',{email:args.customer.email,emailVerificationRequired:true,checkoutSeedHash:guestHash});
  harness.put('membership_checkouts',{...existing,accountId:guestAccount._id,requestId});
  const {billingPostcode,...fingerprintCustomer}=args.customer;
  const inputFingerprint=require('node:crypto').createHash('sha256').update(harness.load('shared/rentalAgreement.ts').agreementRequestFingerprint({...args,basketLease:undefined,customer:fingerprintCustomer,token:undefined,checkoutPhotoCapability:undefined,checkoutPhotoCapabilityHash:undefined})).digest('hex');
  harness.put('bookings',{_id:bookingId,accountId:guestAccount._id,membershipCheckoutId:membershipId,status:'pending_payment',agreementRequestId:args.agreement.requestId,checkoutInputFingerprint:inputFingerprint,stripeCheckoutSessionId:paymentSession.id});
  const realBookings=harness.load('convex/bookings.ts');
`+context+'\n    db:harness.db,');
source=source.replace(lookup,lookup+`\n        if(scenario==='prior-attempt-guest-cutover')return realBookings.checkoutAttempt.handler(ctx,queryArgs);`);
source=source.replace(scenario,`  if(scenario==='prior-attempt-guest-cutover'){
    process.env.GUEST_BASKET_CHECKOUT_ENABLED='true';
    const result=await checkout.start.handler(ctx,args);
    assert.deepEqual(result,{url:paymentSession.url,sessionId:paymentSession.id});
    assert.equal(createCount,0,'guest recovery cannot create another provider session');
    guestAccount.stripeSubscriptionId='sub_fixture';guestAccount.emailVerificationRequired=false;
    assert.deepEqual(await checkout.start.handler(ctx,args),{url:paymentSession.url,sessionId:paymentSession.id},'verification or an activated subscription does not strand a credentialless guest');
    paymentSession.status='complete';paymentSession.payment_status='paid';paymentSession.payment_intent='pi-membership-retry';
    assert.deepEqual(await checkout.start.handler(ctx,args),{bookingId,alreadyPaid:true,sessionId:paymentSession.id},'the saved paid guest session is reconciled without a new payment');
    assert.equal(createCount,0);
    const beforeRetrieve=retrieveCount;
    await assert.rejects(()=>checkout.start.handler(ctx,{...args,selectedMembership:{...args.selectedMembership,requestId:'another-membership-request-00000001'}}),/basket checkout is unavailable/i);
    guestAccount.hash='newly-registered-account';
    await assert.rejects(()=>checkout.start.handler(ctx,args),/basket checkout is unavailable/i,'an upgraded account must sign in');
    assert.equal(retrieveCount,beforeRetrieve,'rejected guests do not reach the provider');
    console.log('PASS guest membership exact saved session survives cutover with its original capability.');
    return;
  }
`+scenario);
process.env.DBC_CHECKOUT_MEMBERSHIP_RETRY_CASE='prior-attempt-guest-cutover';
delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
const m=new Module(filename,module);m.filename=filename;m.paths=Module._nodeModulePaths(path.dirname(filename));m._compile(source,filename);

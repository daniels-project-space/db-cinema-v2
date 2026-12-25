const assert=require('node:assert/strict');
const {load,db}=require('./lib/rentalTestHarness.cjs');
const checkout=load('convex/checkout.ts');
const bookings=load('convex/bookings.ts');
(async()=>{
  // Call handlers with a schema-valid basket so this exercises checkout
  // cutover ordering instead of failing before the cutover guard.
  const validInput={
    items:[{listingId:'listing-test',title:'Camera',start:1_800_000_000_000,end:1_800_003_600_000,qty:1,total:10,deposit:0}],
    customer:{email:'renter@example.com',name:'Test Renter',phone:'+447700900123',billingAddress:'10 Example Street, London',billingPostcode:'SW1A 1AA'},
    fulfilment:'pickup',deliveryFee:0,expectedTotalDue:10,
  };
  const prior=process.env.GUEST_BASKET_CHECKOUT_ENABLED;
  delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
  await assert.rejects(()=>checkout.start.handler({}, {...validInput,basketLease:{capability:'fake',leaseId:'fake',revision:0,fingerprint:'a'.repeat(64)}}),/Basket checkout is unavailable/);
  await assert.rejects(()=>bookings.createPending.handler({}, {basketLease:{capability:'fake',leaseId:'fake',generation:1}}),/Basket checkout is unavailable/,'the internal booking boundary must also reject gated leases while cutover is disabled');
  await assert.rejects(()=>bookings.checkoutAttempt.handler({db}, {requestId:'missing-attempt-0001',checkoutInputFingerprint:'a'.repeat(64),basketLease:{capability:'fake',leaseId:'fake'}}),/Basket checkout is unavailable/,'the replay lookup rejects a new gated attempt while cutover is disabled');
  process.env.GUEST_BASKET_CHECKOUT_ENABLED='true';
  await assert.rejects(()=>checkout.start.handler({}, validInput),/Basket checkout is unavailable/,'cutover never silently accepts an old client');
  await assert.rejects(()=>bookings.createPending.handler({}, {}),/Basket checkout is unavailable/,'the shared booking transaction also rejects callers without a lease');
  await assert.rejects(()=>bookings.checkoutAttempt.handler({db}, {requestId:'missing-attempt-0002',checkoutInputFingerprint:'a'.repeat(64)}),/Basket checkout is unavailable/,'replay lookup rejects new old-client attempts without a lease when cutover is enabled');
  await assert.rejects(()=>checkout.start.handler({}, {...validInput,selectedMembership:{tier:'pro',intro:'trial'},basketLease:{capability:'fake',leaseId:'fake',revision:0,fingerprint:'a'.repeat(64)}}),/Sign in and accept membership/, 'guest membership cannot bypass account-scoped consent');
  await assert.rejects(()=>checkout.start.handler({}, {...validInput,token:'account-token',basketLease:{capability:'fake',leaseId:'fake',revision:0,fingerprint:'a'.repeat(64)}}),/cannot use a guest basket/,'guest capabilities cannot replace account-scoped basket ownership');
  const queries=[];
  await assert.rejects(()=>checkout.start.handler({runQuery:async(reference,args)=>{queries.push({reference,args});return 'a'.repeat(64);}}, {...validInput,token:'account-token',basketLease:{capability:'',leaseId:'account-lease-0001',revision:0,fingerprint:'a'.repeat(64)}}),/temporarily paused/);
  assert.equal(queries.length,1,'account checkout resolves ownership server-side before pricing');
  assert.equal(queries[0].args.token,'account-token');
  await assert.rejects(()=>checkout.start.handler({runQuery:async()=>{throw Error('Account basket unavailable.');}}, {...validInput,token:'expired-token',basketLease:{capability:'',leaseId:'account-lease-0001',revision:0,fingerprint:'a'.repeat(64)}}),/Account basket unavailable/,'expired account sessions cannot start checkout');
  process.env.GUEST_BASKET_SIGNING_SECRET='s'.repeat(48);
  await assert.rejects(()=>checkout.start.handler({}, {...validInput,basketLease:{capability:'fake',leaseId:'fake',revision:0,fingerprint:'a'.repeat(64)}}),/capability unavailable/);
  if(prior===undefined)delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;else process.env.GUEST_BASKET_CHECKOUT_ENABLED=prior;
  console.log('PASS checkout cutover is disabled by default and rejects legacy or unsigned baskets when enabled; no live cutover.');
})().catch(error=>{console.error(error);process.exitCode=1});

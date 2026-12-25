// Augment the real fake-provider checkout fixture with a synthetic, bound
// account basket and exercise the real action after disabling cutover.
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const sourcePath=path.join(__dirname,'test-deposit-full-checkout.cjs');
const source=fs.readFileSync(sourcePath,'utf8');
const marker="  const params=captured.at(-1),b=h.tables.get('bookings').at(-1);";
if(source.split(marker).length!==2)throw Error('Fixture shape changed; refusing to run probe.');
const extra=`
  if(kind==='plain') {
    const baskets=h.load('convex/accountBasketSnapshot.ts'), snapshots=h.load('convex/guestBasketSnapshot.ts');
    process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED='true';process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET='x'.repeat(48);process.env.GUEST_BASKET_CHECKOUT_ENABLED='true';
    const initial=await baskets.read.handler(ctx,{token});
    const date=n=>new Date(n).toISOString().slice(0,10);
    const line={key:'fixture-account-camera',listingId:listing._id,start:date(a.items[0].start),end:date(a.items[0].end),pickupTime:a.pickupTime,returnTime:a.returnTime};
    const cart=await baskets.execute.handler(ctx,{token,expectedRevision:initial.revision,requestId:'fixture-account-cart-001',command:{type:'add',line}});
    const leaseId='fixture-cutover-account-lease';
    const checkoutItems=a.items.map(item=>({...item,pickupTime:a.pickupTime,returnTime:a.returnTime}));
    const reservation=await baskets.reserveCheckout.handler(ctx,{token,expectedRevision:cart.revision,fingerprint:cart.fingerprint,leaseId,checkout:{items:checkoutItems,expectedTotalDue:a.expectedTotalDue},authoritativeTotalPence:Math.round(a.expectedTotalDue*100)});
    const oldSession=b.stripeCheckoutSessionId,savedSession='cs_test_fixture_bound_1',fakeSession=sessions.get(oldSession);
    sessions.delete(oldSession);fakeSession.id=savedSession;sessions.set(savedSession,fakeSession);
    await h.db.patch(b._id,{stripeCheckoutSessionId:undefined});
    await snapshots.bindPendingBookingInTransaction(ctx,{capability:reservation.capability,leaseId,generation:reservation.generation,bookingId:b._id});
    await h.db.patch(b._id,{stripeCheckoutSessionId:savedSession});
    await snapshots.bindCheckoutForBookingInTransaction(ctx,await h.db.get(b._id),savedSession);
    sessions.get(savedSession).payment_status='unpaid';
    const originalQuery=ctx.runQuery,originalMutation=ctx.runMutation;
    ctx.runQuery=async(ref,args)=>ref==='accountBasketSnapshot.resolveOwner'?baskets.resolveOwner.handler(ctx,args):originalQuery(ref,args);
    ctx.runMutation=async(ref,args)=>ref==='accountBasketSnapshot.reserveCheckout'?baskets.reserveCheckout.handler(ctx,args):originalMutation(ref,args);
    const leased={...a,basketLease:{capability:'',leaseId,revision:cart.revision,fingerprint:cart.fingerprint}};
    const beforeCreates=creates,beforeBookings=h.tables.get('bookings').length;
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    const replay=await checkout.start.handler(ctx,leased);
    assert.equal(replay.sessionId,savedSession,'the existing leased session is returned');
    assert.equal(creates,beforeCreates,'no new payment session is created');
    assert.equal(h.tables.get('bookings').length,beforeBookings,'no new booking is created');
    const beforeRetrieve=retrieves;
    await assert.rejects(()=>checkout.start.handler(ctx,{...leased,expectedTotalDue:leased.expectedTotalDue+1}),/basket checkout is unavailable/i,'a changed request cannot use cross-cutover recovery');
    assert.equal(retrieves,beforeRetrieve,'a changed request is rejected before provider lookup');
    assert.equal(creates,beforeCreates);
    ctx.runQuery=originalQuery;ctx.runMutation=originalMutation;
    console.log('PROBE existing leased checkout survives rollback without a new booking or session');
  }
`;
const testModule=new Module(sourcePath,module);
testModule.filename=sourcePath;
testModule.paths=Module._nodeModulePaths(path.dirname(sourcePath));
testModule._compile(source.replace(marker,marker+extra),sourcePath);

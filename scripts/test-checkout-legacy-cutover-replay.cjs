// In-memory augmentation of the existing fake-provider checkout fixture.
// It executes the real action against synthetic records only.
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const sourcePath=path.join(__dirname,'test-deposit-full-checkout.cjs');
const source=fs.readFileSync(sourcePath,'utf8');
const marker="  const params=captured.at(-1),b=h.tables.get('bookings').at(-1);";
if(source.split(marker).length!==2)throw Error('Fixture shape changed; refusing to run probe.');
const extra=`
  if(kind==='plain') {
    const beforeCreates=creates, beforeBookings=h.tables.get('bookings').length;
    sessions.get(b.stripeCheckoutSessionId).payment_status='unpaid';
    process.env.GUEST_BASKET_CHECKOUT_ENABLED='true';
    const replay=await checkout.start.handler(ctx,a);
    assert.equal(replay.sessionId,b.stripeCheckoutSessionId,'the previously admitted payment session is reused');
    assert.equal(creates,beforeCreates,'no new payment session is created');
    assert.equal(h.tables.get('bookings').length,beforeBookings,'no new booking is created');
    const beforeRetrieve=retrieves;
    await assert.rejects(()=>checkout.start.handler(ctx,{...a,token:'invalid-token'}),/basket checkout is unavailable/i,'an invalid account cannot recover another account checkout');
    await assert.rejects(()=>checkout.start.handler(ctx,{...a,token:undefined}),/basket checkout is unavailable/i,'account recovery cannot proceed without its session');
    await assert.rejects(()=>checkout.start.handler(ctx,{...a,expectedTotalDue:a.expectedTotalDue+1}),/basket checkout is unavailable/i,'a changed request cannot use cross-cutover recovery');
    await assert.rejects(()=>checkout.start.handler(ctx,{...a,agreement:{...a.agreement,requestId:'fresh-cross-cutover-0001'}}),/basket checkout is unavailable/i,'a new attempt cannot use cross-cutover recovery');
    const originalQuery=ctx.runQuery;
    ctx.runQuery=async(ref,args)=>{
      if(ref!=='bookings.checkoutAttempt')return originalQuery(ref,args);
      delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
      try{return await originalQuery(ref,args)}finally{process.env.GUEST_BASKET_CHECKOUT_ENABLED='true'}
    };
    try { await assert.rejects(()=>checkout.start.handler(ctx,{...a,token:'invalid-token'}),/basket checkout is unavailable/i,'an account switch cannot bypass recovery ownership when the flag changes before lookup'); }
    finally { ctx.runQuery=originalQuery; }
    assert.equal(retrieves,beforeRetrieve,'rejected requests do not reach the provider');
    assert.equal(creates,beforeCreates);
    assert.equal(h.tables.get('bookings').length,beforeBookings);
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    console.log('PROBE existing legacy checkout survives basket cutover without a new booking or session');
  }
`;
const testModule=new Module(sourcePath,module);
testModule.filename=sourcePath;
testModule.paths=Module._nodeModulePaths(path.dirname(sourcePath));
testModule._compile(source.replace(marker,marker+extra),sourcePath);

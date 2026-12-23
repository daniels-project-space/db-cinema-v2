const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const {
  pairedItemsFingerprint, validPairedProjection, subtractPairedWindows,
  pairedResidualForUnit, boundPairedClaim,
} = load('convex/lib/pairedStockProjection.ts');

const now = Date.now(), hour = 3600000;
const window = (start, end, qty=1) => ({start, end, qty});
const items = [{itemId:'camera',start:1000,returnAt:2000,quantity:1}];
function claim(id) {
  return {requestId:'booking_'+id,bookingId:id,bookingRevision:2,items,
    fingerprint:pairedItemsFingerprint(items),
    sessionBinding:JSON.stringify(['booking_checkout_session_v1','cs_'+id]),
    windows:[{masterItemId:'camera',windows:[window(100,300)]}]};
}
const first=claim('a'), second=claim('b');
const projection={version:1,checkedAt:now,units:[{
  masterItemId:'camera',active:true,quantityOwned:4,windows:[window(200,400)]
}],claims:[first,second]};
const aggregate=[{masterItemId:'camera',active:true,quantityOwned:4,
  windows:[window(100,200,2),window(200,300,3),window(300,400)]}];
const mirror=aggregate[0].windows.map((w,i)=>({...w,source:'hygglo',externalRef:'shared:camera:'+i,
  status:'confirmed',endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60}));
const clone = value => JSON.parse(JSON.stringify(value));
assert(validPairedProjection(projection,aggregate,now));
assert.deepEqual(pairedResidualForUnit(projection,first,'camera',mirror),
  [window(100,200),window(200,300,2),window(300,400)]);
assert.deepEqual(pairedResidualForUnit(projection,second,'camera',mirror),
  [window(100,200),window(200,300,2),window(300,400)]);
assert.equal(pairedResidualForUnit(projection,first,'camera',mirror.slice(1)),null,'Missing mirror fails closed');
assert.equal(pairedResidualForUnit(projection,first,'camera',mirror.map(r=>({...r,endExclusive:false}))),null);
  assert.equal(pairedResidualForUnit(projection,first,'camera',[...mirror,{...mirror[0],status:'cancelled',qty:0}]),null,'A terminal malformed mirror remains an integrity failure');
  assert.equal(pairedResidualForUnit(projection,first,'camera',[...mirror,{...mirror[0],status:'unknown',qty:0}]),null,'A legacy mirror with an unknown status remains an integrity failure');
assert.equal(pairedResidualForUnit(projection,first,'missing',mirror),null);
assert.throws(()=>subtractPairedWindows([window(100,200)],[window(100,200,2)]),/Invalid/);
for (const corrupt of [
  p=>p.version=2,
  p=>p.checkedAt++,
  p=>p.units.push(clone(p.units[0])),
  p=>p.units[0].windows=[window(200,200)],
  p=>p.units[0].windows=[window(200,400,-1)],
  p=>p.claims[0].fingerprint='wrong',
  p=>p.claims[0].requestId='booking_b',
  p=>p.claims[0].bookingRevision=-1,
  p=>p.claims[0].items[0].quantity=0,
  p=>p.claims[0].windows=[],
  p=>p.claims[0].windows[0].windows=[window(100,300,2)],
  p=>p.claims.push(clone(p.claims[0])),
  p=>p.claims[0].sessionBinding={},
]) {
  const p=clone(projection);corrupt(p);
  assert.equal(validPairedProjection(p,aggregate,now),false,corrupt.toString());
}
assert.equal(validPairedProjection(null,aggregate,now),false);

(async()=>{
  const booking={status:'pending_payment',stripeCheckoutSessionId:'cs_a'};
  const reservation={state:'bound',sessionId:'cs_a',bookingRevision:2,items,
    fingerprint:pairedItemsFingerprint(items)};
  const sync={status:'ok',cursor:JSON.stringify({checkedAt:now,pairedProjection:projection})};
  function context(b=booking,rs=[reservation],s=sync) {
    return {db:{get:async()=>b,query:table=>({withIndex:()=>({take:async()=>
      table==='replacement_stock_reservations'?rs:s?[s]:[]})})}};
  }
  assert.equal((await boundPairedClaim(context(),'a')).claim.bookingId,'a');
  for(const ctx of [
    context({...booking,status:'confirmed'}),
    context({...booking,checkoutPaidAt:now}),
    context({...booking,stripeCheckoutSessionId:'different'}),
    context(booking,[]),context(booking,[reservation,reservation]),
    context(booking,[{...reservation,bookingRevision:3}]),
    context(booking,[{...reservation,items:[{...items[0],quantity:2}]}]),
    context(booking,[{...reservation,state:'unbound'}]),
    context(booking,[reservation],{...sync,status:'error'}),
    context(booking,[reservation],{...sync,cursor:'invalid'}),
    context(booking,[reservation],{...sync,cursor:JSON.stringify({checkedAt:1,pairedProjection:projection})}),
    context(booking,[reservation],{...sync,cursor:JSON.stringify({checkedAt:now,pairedProjection:{...projection,claims:[first,first]}})}),
  ]) assert.equal(await boundPairedClaim(ctx,'a'),null);
  assert.equal(await boundPairedClaim(context(),'other'),null);
  console.log('PASS paired stock validation, overlapping independent claims, mirror and bound identity.');
})().catch(error=>{console.error(error);process.exitCode=1;});

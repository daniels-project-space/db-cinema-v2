const assert = require('node:assert/strict');
const {load} = require('./lib/rentalTestHarness.cjs');
const {setDiditResult,flagDiditProcessingFailure} = load('convex/bookings.ts');
(async () => {
  const now=Date.now();
  const row={status:'processing',generation:3,leaseUntil:now+60000,sessionId:'session',vendorData:'dbc-booking-booking',eventId:'event',eventAt:now};
  const args={bookingId:'booking',sessionId:'session',eventId:'event',eventAt:now,status:'processing',poaPostcodes:[],replayFence:{inboxId:'inbox',generation:3,sourceEventId:'event',sourceEventAt:now}};
  let bookingReads=0;
  const ctx={db:{get:async id=>{if(id==='inbox')return row;if(id==='booking'){bookingReads++;return null}throw Error('unexpected read')}},scheduler:{runAfter:async()=>{}}};
  for(const patch of [{generation:2},{leaseUntil:now-1},{sessionId:'foreign'},{vendorData:'dbc-booking-other'},{eventId:'other'},{eventAt:now-1},{status:'done'}]){
    const original={...row}; Object.assign(row,patch); bookingReads=0;
    assert.equal(await setDiditResult.handler(ctx,args),false);
    assert.equal(bookingReads,0,'invalid claim must stop before booking access'); Object.assign(row,original);
    Object.assign(row,patch); bookingReads=0;
    await flagDiditProcessingFailure.handler(ctx,{bookingId:args.bookingId,sessionId:args.sessionId,replayFence:args.replayFence});
    assert.equal(bookingReads,0,'invalid claim must not create an alert'); Object.assign(row,original);
  }
  assert.equal(await setDiditResult.handler(ctx,args),false);
  assert.equal(bookingReads,1,'valid claim reaches booking validation');
  bookingReads=0;
  await flagDiditProcessingFailure.handler(ctx,{bookingId:args.bookingId,sessionId:args.sessionId,replayFence:args.replayFence});
  assert.equal(bookingReads,0,'valid replay claims leave alerting to the replay worker to avoid duplicate daily alerts');
  console.log('PASS Didit booking replay fence rejects stale, expired and mismatched claims inside the booking mutation.');
})().catch(error=>{console.error(error);process.exitCode=1});

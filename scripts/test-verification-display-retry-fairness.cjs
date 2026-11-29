const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { seedVerificationFiles } = require('./lib/verificationFiles.cjs');
const archive = load('convex/verificationArchive.ts');
const now = Date.now(), tasks = [];
const ctx = { db, scheduler:{runAfter:async(delay,ref,args)=>tasks.push({delay,ref,args})} };
const booking = put('bookings',{status:'active',diditSessionId:'display-session'});
const message = 'An administrator could not open a saved document. Review document access and retry the archive.';
const makeJob = error => put('verification_archives',{bookingId:booking._id,sessionId:booking.diditSessionId,status:'attention',error,dueAt:now-1000,attempts:0,createdAt:now-1000});

(async()=>{
  for(let index=0;index<10;index++) makeJob('A different archive error requires attention.');
  const blocked=[];
  for(let index=0;index<10;index++) blocked.push(makeJob(message));
  const healthy=makeJob(message);
  seedVerificationFiles(put,healthy);
  await archive.scheduleReadProofs.handler(ctx,{});
  assert(blocked.every(row=>row.status==='attention'&&row.dueAt>now),'missing copies are deferred without approving them');
  assert.equal(healthy.status,'attention');
  await archive.scheduleReadProofs.handler(ctx,{});
  assert.equal(healthy.status,'complete','unrelated and blocked attention rows cannot starve an eligible retry');
  assert.equal(healthy.readVerifiedAt,undefined,'scheduling a retry is not proof of readable bytes');
  assert(tasks.some(task=>task.ref==='verificationArchiveWorker.checkReadability'&&task.args.archiveId===healthy._id));
  console.log('PASS display-failure retries advance past unrelated and blocked attention rows');
})().catch(error=>{console.error(error);process.exitCode=1});

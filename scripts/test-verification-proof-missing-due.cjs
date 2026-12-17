const assert=require('node:assert/strict');
const {load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const archive=load('convex/verificationArchive.ts');
const {currentAdminNotification}=load('convex/adminNotifications.ts');
const {VERIFICATION_PROOF_BACKLOG_AGE_MS}=load('convex/lib/verificationReadProof.ts');
const now=Date.now(),tasks=[];
const ctx={db,scheduler:{runAfter:async(delay,ref,args)=>tasks.push({delay,ref,args})}};
const booking=put('bookings',{status:'active',diditSessionId:'missing-due-session'});
const make=fields=>put('verification_archives',{bookingId:booking._id,sessionId:booking.diditSessionId,status:'complete',attempts:0,dueAt:0,createdAt:now,...fields});
(async()=>{
 const legacy=Array.from({length:12},()=>make({}));
 const due=Array.from({length:12},()=>make({readProofVersion:2,readProofDueAt:now-1000}));
 const missingV1=Array.from({length:7},()=>make({readProofVersion:1}));
 const missingV2=Array.from({length:7},()=>make({readProofVersion:2}));
 await archive.scheduleReadProofs.handler(ctx,{});
 const scheduled=tasks.filter(task=>task.ref==='verificationArchiveWorker.checkReadability');
 assert.equal(scheduled.length,20,'read-proof repair remains bounded');
 const count=rows=>scheduled.filter(task=>rows.some(row=>row._id===task.args.archiveId)).length;
 assert.equal(count(missingV1),3);assert.equal(count(missingV2),2);
 assert(count(legacy)>0&&count(due)>0,'missing schedules cannot starve legacy and already-due proofs');
 for(const row of [...missingV1,...missingV2].filter(row=>scheduled.some(task=>task.args.archiveId===row._id))){
   assert(row.readProofDueAt>now,'a real proof worker is scheduled under a fresh lease');
   assert.equal(row.readVerifiedAt,undefined,'repair scheduling does not assert document integrity');
 }
 const systemNow=Date.now;
 let clock=Date.UTC(2030,0,1,23,59);
 for(const row of [...legacy,...due,...missingV1,...missingV2]){
   await db.patch(row._id,{readProofVersion:2,readProofDueAt:clock+86_400_000});
 }
 const backlog=Array.from({length:45},()=>make({readProofVersion:2,readProofDueAt:clock-VERIFICATION_PROOF_BACKLOG_AGE_MS-1}));
 try {
   Date.now=()=>clock;
   await archive.scheduleReadProofs.handler(ctx,{});
   const alerts=tables.get('admin_notifications');
   const first=alerts.find(row=>row.eventKey===`verification-proof-backlog:${Math.floor(clock/86400000)}`);
   assert(first);
   assert(await currentAdminNotification(ctx,first),'An overdue proof still waiting for a worker produces one current alert');
   clock+=2*60_000;
   assert(await currentAdminNotification(ctx,first),'The prior day stays visible briefly while the new day has no alert');
   await archive.scheduleReadProofs.handler(ctx,{});
   const second=alerts.find(row=>row.eventKey===`verification-proof-backlog:${Math.floor(clock/86400000)}`);
   assert(second);
   assert(await currentAdminNotification(ctx,second),'Continued backlog produces the next daily alert');
   assert.equal(await currentAdminNotification(ctx,first),null,'Only the newest daily alert remains actionable');
   for(const row of backlog){
     await db.patch(row._id,{readProofDueAt:clock+60_000});
   }
   await db.patch(backlog[0]._id,{readProofDueAt:clock-VERIFICATION_PROOF_BACKLOG_AGE_MS});
   assert.equal(await currentAdminNotification(ctx,second),null,'Returning inside the backlog threshold clears the current alert');
   assert(await db.get(second._id),'Clearing the alert preserves its audit record');
 } finally { Date.now=systemNow; }
 console.log('PASS verification read proof scheduling: bounded recovery, rollover deduplication and backlog clearing');
})().catch(error=>{console.error(error);process.exitCode=1});

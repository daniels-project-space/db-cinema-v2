const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const archive=load('convex/verificationArchive.ts');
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
 console.log('PASS versioned verification proofs with missing due times are bounded and recoverable');
})().catch(error=>{console.error(error);process.exitCode=1});

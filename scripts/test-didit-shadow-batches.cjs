const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
h.setMock('../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:true});
const worker=h.load('convex/diditShadowBatches.ts'),jobs=[],ctx={db:h.db,scheduler:{runAfter:async(...args)=>jobs.push(args)}};
const source=h.put('bookings',{diditSessionId:'provider-session'}),shadow=h.put('didit_shadow_verifications',{bookingId:source._id,state:'promoted',sessionId:source.diditSessionId,providerEventRevision:1});source.diditShadowSourceId=shadow._id;
const rentals=Array.from({length:61},()=>h.put('bookings',{verificationReusedFrom:source._id,status:'confirmed'}));
(async()=>{
 assert.equal(await worker.queueShadowProjection(ctx,shadow._id,1),true);
 const first={shadowId:shadow._id,eventRevision:1,generation:shadow.projectionGeneration,cursor:null};
 assert.equal(await worker.projectPage.handler(ctx,first),true);
 assert.equal(rentals.filter(row=>row.rmv2Revision===1).length,25,'a transaction processes at most 25 dependents');
 assert.equal(await worker.projectPage.handler(ctx,first),false,'replaying a committed cursor cannot duplicate a page');
 const oldCursor=shadow.projectionCursor,oldGeneration=shadow.projectionGeneration;
 shadow.providerEventRevision=2;
 assert.equal(await worker.projectPage.handler(ctx,{...first,cursor:oldCursor}),false,'new provider events invalidate old page jobs');
 await worker.queueShadowProjection(ctx,shadow._id,2);assert(shadow.projectionGeneration>oldGeneration);
 rentals[26].verificationReusedFrom='bookings-another';
 let pages=0;
 while(shadow.projectionCursor!==undefined){
   const cursor=shadow.projectionCursor;
   assert.equal(await worker.projectPage.handler(ctx,{shadowId:shadow._id,eventRevision:2,generation:shadow.projectionGeneration,cursor}),true);
   assert(++pages<=4,'bounded pages eventually finish');
 }
 assert.equal(pages,3);assert.equal(rentals[26].rmv2Revision,undefined,'a reassigned rental is never refreshed as a dependent');
 assert(rentals.filter((row,index)=>index!==26).every(row=>row.rmv2Revision>=1));
 assert.equal(await worker.projectPage.handler(ctx,{shadowId:shadow._id,eventRevision:2,generation:shadow.projectionGeneration,cursor:null}),false,'completed jobs cannot replay');
 assert(jobs.some(job=>job[1]==='diditShadowBatches.projectPage'),'continuations are durably scheduled');
 const account=h.put('accounts',{email:'batch@example.invalid'});Object.assign(source,{accountId:account._id,guestEmail:account.email});Object.assign(shadow,{accountId:account._id,contactEmail:account.email,attemptId:'fixture-attempt'});
 const before=rentals.map(row=>row.rmv2Revision??0),shadowApi=h.load('convex/diditShadow.ts');
 assert.equal(await shadowApi.recordProviderEvent.handler(ctx,{shadowId:shadow._id,sessionId:shadow.sessionId,eventId:'new-provider-event',eventAt:Date.now(),providerStatus:'Declined'}),true);
 assert.equal(source.diditProviderPendingRevision,3,'the source fence commits in the event transaction');
 assert.deepEqual(rentals.map(row=>row.rmv2Revision??0),before,'event admission never fans out to dependent bookings');
 assert.equal(await h.load('convex/lib/verificationSourceFence.ts').verificationSourceReady(ctx,rentals[0]),false,'a dependent immediately sees the source fence before any page runs');
 const pendingGeneration=shadow.projectionGeneration;
 const realNow=Date.now;let clock=shadow.projectionDueAt;Date.now=()=>clock;
 const firstDeadline=shadow.projectionDueAt;
 for(let retry=0;retry<6;retry++){
   const dueAt=shadow.projectionDueAt;clock=dueAt;
   assert.equal(await worker.recoverPage.handler(ctx,{shadowId:shadow._id,eventRevision:3,generation:pendingGeneration,cursor:null,dueAt}),true);
   if(retry===0)assert.equal(await worker.recoverPage.handler(ctx,{shadowId:shadow._id,eventRevision:3,generation:pendingGeneration,cursor:null,dueAt:firstDeadline}),false,'a duplicate watchdog cannot multiply retries');
 }
 assert.equal(shadow.projectionAttempts,6);assert.equal(shadow.projectionDueAt,undefined,'permanent failures stop retrying');
 const {currentAdminNotification}=h.load('convex/adminNotifications.ts');
 const projectionAlert=(h.tables.get('admin_notifications')??[]).find(row=>row.eventKey===`didit-shadow-projection:${shadow._id}:${pendingGeneration}`);
 assert(await currentAdminNotification(ctx,projectionAlert),'exhausted recovery alerts the team');
 assert.equal(source.diditProviderPendingRevision,3,'failed projection never clears authoritative suspension');Date.now=realNow;
 assert.equal(await shadowApi.markPromotedReconciled.handler(ctx,{shadowId:shadow._id,sessionId:shadow.sessionId,eventRevision:2}),false,'older provider read cannot clear the source fence');
 assert.equal(await shadowApi.markPromotedReconciled.handler(ctx,{shadowId:shadow._id,sessionId:shadow.sessionId,eventRevision:3}),true);
 assert.equal(source.diditProviderPendingRevision,undefined);assert(shadow.projectionGeneration>pendingGeneration,'reconciliation schedules a fresh projection generation');
 assert.equal(await currentAdminNotification(ctx,projectionAlert),null,'a fresh projection generation withdraws the obsolete alert');
 assert.equal(await worker.projectPage.handler(ctx,{shadowId:shadow._id,eventRevision:3,generation:pendingGeneration,cursor:null}),false,'old pending projections cannot replay after reconciliation');
 source.idVerifyStatus='rejected';for(const rental of rentals)if(rental.verificationReusedFrom===source._id)rental.idVerifyStatus='verified';
 assert.equal(await worker.queueShadowRevocation(ctx,shadow._id,3),true);
 const revokeFirst={shadowId:shadow._id,eventRevision:3,generation:shadow.revocationGeneration,cursor:null};
 const originalNow=Date.now,revocationDeadline=shadow.revocationDueAt;Date.now=()=>revocationDeadline;
 assert.equal(await worker.recoverRevocation.handler(ctx,{...revokeFirst,dueAt:revocationDeadline}),true,'a missed revocation page is retried');
 assert.equal(await worker.recoverRevocation.handler(ctx,{...revokeFirst,dueAt:revocationDeadline}),false,'a duplicate revocation watchdog cannot multiply retries');Date.now=originalNow;
 try {
   for(let retry=1;retry<6;retry++){
     const dueAt=shadow.revocationDueAt;
     Date.now=()=>dueAt;
     assert.equal(await worker.recoverRevocation.handler(ctx,{...revokeFirst,dueAt}),true);
   }
 } finally { Date.now=originalNow; }
 const revocationAlert=(h.tables.get('admin_notifications')??[]).find(row=>row.eventKey===`didit-shadow-revocation:${shadow._id}:${revokeFirst.generation}`);
 assert(await currentAdminNotification(ctx,revocationAlert),'exhausted revocation stays visible');
 assert.equal(await worker.revokePage.handler(ctx,revokeFirst),true);
 assert.equal(rentals.filter(row=>row.idVerifyStatus==='requires_input').length,25,'revocation updates no more than one page');
 assert.equal(await worker.revokePage.handler(ctx,revokeFirst),false,'committed revocation pages cannot replay');
 const nextCursor=shadow.revocationCursor;source.idVerifyStatus='verified';
 assert.equal(await worker.revokePage.handler(ctx,{...revokeFirst,cursor:nextCursor}),false,'an old decline job cannot revoke after reapproval');source.idVerifyStatus='rejected';
 let revocationPages=1;while(shadow.revocationCursor!==undefined){assert.equal(await worker.revokePage.handler(ctx,{...revokeFirst,cursor:shadow.revocationCursor}),true);assert(++revocationPages<=4);}
 assert.equal(await currentAdminNotification(ctx,revocationAlert),null,'finishing the old exhausted page clears its warning');
 assert.equal(rentals.filter(row=>row.idVerifyStatus==='requires_input').length,60);assert.equal(rentals[26].verificationReusedFrom,'bookings-another','reassigned rental is never revoked');
 assert.equal((h.tables.get('verification_archive_links')??[]).length,60,'each revoked rental retains its verification archive link');
 console.log('PASS bounded shadow projections: 25-item pages, replay, changed event, reassignment and completion.');
})().catch(error=>{console.error(error);process.exitCode=1});

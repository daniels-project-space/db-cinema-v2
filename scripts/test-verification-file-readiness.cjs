const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const {seedVerificationFiles}=require('./lib/verificationFiles.cjs');
const archive=load('convex/verificationArchive.ts');
process.env.ADMIN_TOKEN='file-readiness-test';
const account=put('accounts',{email:'files@example.invalid'});
const booking=put('bookings',{accountId:account._id,status:'confirmed',diditSessionId:'file-readiness'});
const job=put('verification_archives',{bookingId:booking._id,accountId:account._id,sessionId:booking.diditSessionId,status:'complete',attempts:1,generation:4});
const files=seedVerificationFiles(put,job),scheduled=[];
const ctx={db,scheduler:{runAfter:async(delay,ref,args)=>scheduled.push({ref,args})}};
const check=()=>archive.assertVerificationArchive(ctx,booking);
const list=()=>archive.accountDocuments.handler(ctx,{token:process.env.ADMIN_TOKEN,accountId:account._id});
(async()=>{
 await check();
 const first=await db.system.get(files[0].storageId);await db.patch(first._id,{sha256:Buffer.from(files[0].sha256,'hex').toString('base64')});await check();await db.patch(first._id,{sha256:files[0].sha256});
 const metadata=await db.system.get(files[0].storageId);
 await db.delete(files[0].storageId);
 await assert.rejects(check,/fully archived/,'A complete label cannot authorize handover without the actual identity copy');
 let result=(await list())[0];assert.equal(result.copiesReady,false);assert.equal(result.documents.find(d=>d.id===files[0]._id).available,false);assert.equal(result.documents.find(d=>d.id===files[1]._id).available,true,'Healthy sibling stays viewable');
 assert(!JSON.stringify(result).includes(files[0].storageId),'No storage identifier is exposed');
 await assert.rejects(()=>archive.downloadAccess.handler(ctx,{token:process.env.ADMIN_TOKEN,documentId:files[0]._id}),/missing or invalid/);
 await archive.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:job._id});assert.equal(job.status,'pending');assert.equal(job.generation,5);assert.equal(booking.rmv2Revision,1,'repairing a broken complete archive invalidates Manager readiness');assert(scheduled.some(task=>task.ref==='verificationArchive.syncReusedRentals'));assert.equal(scheduled.filter(task=>task.ref==='verificationArchiveWorker.capture').length,1);
 put('_storage',metadata);job.status='complete';await check();
 await archive.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:job._id});assert.equal(scheduled.filter(task=>task.ref==='verificationArchiveWorker.capture').length,1,'A healthy complete archive does not re-download');
 for(const patch of [{sha256:'0'.repeat(64)},{size:metadata.size+1},{contentType:'text/plain'}]){
  await db.patch(metadata._id,patch);await assert.rejects(check,/fully archived/,'Mismatched storage metadata blocks release');await db.patch(metadata._id,metadata);
 }
 for(const patch of [{accountId:'foreign-account'},{bookingId:'foreign-booking'},{sessionId:'foreign-session'}]){
  const original={accountId:files[0].accountId,bookingId:files[0].bookingId,sessionId:files[0].sessionId};await db.patch(files[0]._id,patch);await assert.rejects(check,/fully archived/);await assert.rejects(()=>archive.downloadAccess.handler(ctx,{token:process.env.ADMIN_TOKEN,documentId:files[0]._id}),/missing or invalid/);await db.patch(files[0]._id,original);
 }
 job.accountId='foreign-account';files.forEach(f=>f.accountId=job.accountId);await assert.rejects(check,/fully archived/,'An internally consistent archive cannot be assigned to another rental account');job.accountId=account._id;files.forEach(f=>f.accountId=account._id);await check();
 await db.delete(files[1]._id);await assert.rejects(check,/fully archived/,'Identity alone cannot replace required proof of address');put('verification_documents',files[1]);await check();
 await assert.rejects(()=>archive.reportDisplayFailure.handler(ctx,{token:'wrong',documentId:files[0]._id,generation:job.generation}),/unauthorized/);
 job.dueAt=Date.now()+86400000;
 const generation=job.generation;assert.equal(await archive.reportDisplayFailure.handler(ctx,{token:process.env.ADMIN_TOKEN,documentId:files[0]._id,generation}),true);
 assert(job.dueAt<=Date.now(),'an old future retry time cannot delay recovery of an unreadable document');
 assert.equal(job.status,'attention','a failed admin display suppresses approval until reviewed');await assert.rejects(check,/fully archived/);
 assert.equal(await archive.reportDisplayFailure.handler(ctx,{token:process.env.ADMIN_TOKEN,documentId:files[0]._id,generation}),false,'stale reports cannot repeatedly invalidate a newer archive');
 await archive.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:job._id});assert.equal(job.status,'complete');await assert.rejects(check,/fully archived/,'retry cannot reinstate approval before bytes are checked');
 const candidate=await archive.reuseReadCandidate.handler(ctx,{bookingId:booking._id});
 assert.equal(await archive.recordReadProof.handler(ctx,{archiveId:job._id,generation:candidate.generation,proofGeneration:job.readProofGeneration,snapshot:load('convex/lib/verificationReadProof.ts').verificationReadSnapshot(candidate.documents)}),true);await check();
 job.status='attention';job.error='Required verification copies could not be read or checked.';job.readVerifiedAt=undefined;
 const beforeRepair=scheduled.filter(task=>task.ref==='verificationArchiveWorker.capture').length;
 const priorStorageIds=files.map(file=>file.storageId);
 await archive.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:job._id});
 assert.equal(job.status,'pending','exhausted byte-proof failures must recopy instead of repeating the same failing proof');
 assert.equal(scheduled.filter(task=>task.ref==='verificationArchiveWorker.capture').length,beforeRepair+1);
 assert.deepEqual(files.map(file=>file.storageId),priorStorageIds,'retry preserves existing bytes until a replacement is checked');
 await assert.rejects(check,/fully archived/,'recopy scheduling is not proof of readable documents');
 booking.status='returned';booking.returnedAt=Date.now()-91*86400000;await assert.rejects(()=>archive.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:job._id}),/retention period/,'Expired healthy archives cannot be retried');
 await assert.rejects(()=>archive.retry.handler(ctx,{token:'wrong',archiveId:job._id}),/unauthorized/);
 console.log('PASS actual file readiness: missing storage, digest/size/MIME and owner/session binding, required address, private listing/download, complete archive repair, healthy no-op and expired/unauthorized denial. No provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});

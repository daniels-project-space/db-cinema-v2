/** Run the actual download/save worker with bounded provider and storage failures. */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const archive = load('convex/verificationArchive.ts');
const worker = load('convex/verificationArchiveWorker.ts');
process.env.DIDIT_API_KEY = 'fixture-only';
process.env.DIDIT_WORKFLOW_ID = 'fixture-workflow';
const originalFetch = global.fetch;
const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const address = Buffer.from('%PDF-1.7\nfixture evidence\n%%EOF');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let counter = 0;
async function run(options = {}) {
  const booking = put('bookings', { status: 'confirmed',diditSessionId:'fixture-session' });
  const job = put('verification_archives', {
    bookingId: booking._id, sessionId: 'fixture-session', email: 'fixture@example.invalid',
    status: 'pending', attempts: 0, dueAt: Date.now(), createdAt: Date.now(),
  });
  if (options.laterHandover) {
    const account = put('accounts', { email: job.email });
    booking.accountId = account._id;
    const claim = put('didit_later_handover_claims', { bookingId: booking._id, accountId: account._id, sessionId: job.sessionId, contactEmail: job.email, attemptId: 'attempt-fixture' });
    Object.assign(job, { accountId: account._id, source: 'didit', laterHandoverClaimId: claim._id, laterHandoverAttemptId: claim.attemptId, laterHandoverApprovedAt: Date.now() - 1000 });
  }
  const stored = new Map(), removed = [], requests = [];
  const report = {
    session_id: job.sessionId, vendor_data: `dbc-booking-${booking._id}`,
    contact_details: { email: job.email }, workflow_id: process.env.DIDIT_WORKFLOW_ID,
    session_kind: 'user', id_verifications: [{ front_image: 'https://media.didit.me/id' }],
    poa_verifications: [{ document_file: 'https://media.didit.me/address' }],
    ...options.report,
  };
  if (options.laterHandover) Object.assign(report, { vendor_data: `dbc-later-${job.laterHandoverClaimId}`, metadata: { dbc_creation_attempt: job.laterHandoverAttemptId } }, options.report);
  if (options.existing) {
    put('verification_documents', { archiveId: job._id, bookingId: booking._id,sessionId:job.sessionId,
      kind: 'identity-0-front_image', storageId: 'old-file', sha256: sha(image),
      size: options.existing === 'wrong-row-size' ? image.length + 1 : image.length, contentType: options.existing === 'wrong-row-type' ? 'application/octet-stream' : 'image/jpeg', savedAt: 123 });
    if (options.existing !== 'missing') stored.set('old-file', new Blob([options.existing === 'corrupt' ? Buffer.from('bad!') : image],{type:options.existing === 'wrong-type' ? 'application/octet-stream' : 'image/jpeg'}));
  }
  const storage = {
    store: async blob => { const id = `file-${++counter}`; stored.set(id, options.corruptStore ? new Blob(['broken']) : options.wrongStoredType ? new Blob([await blob.arrayBuffer()], {type:'application/octet-stream'}) : blob); return id; },
    get: async id => stored.get(id) ?? null,
    delete: async id => { removed.push(id); if(!stored.has(id))throw Error('Storage object not found');stored.delete(id); },
  };
  const scheduled = [];
  const mutationCtx = { db:{...db,system:{get:async id=>{const blob=stored.get(id);return blob?{_id:id,size:blob.size,contentType:blob.type,sha256:sha(Buffer.from(await blob.arrayBuffer()))}:null}}},storage,scheduler: { runAfter: async (delay, ref, args) => scheduled.push({delay,ref,args}) } };
  const ctx = { storage,
    runQuery: async (_, args) => archive.context.handler(mutationCtx, args),
    runMutation: async (ref, args) => archive[ref.split('.').at(-1)].handler(mutationCtx, args),
  };
  global.fetch = async (url, init) => {
    requests.push({ url, redirect: init.redirect });
    if (url.includes('/decision/')) return new Response(JSON.stringify(report), { status: options.providerError ? 503 : 200 });
    assert.equal(init.redirect, 'error', 'Provider document redirects cannot escape the host boundary');
    if (url.endsWith('/address') && options.addressError || url.endsWith('/selfie') && options.selfieError) return new Response('', { status: 403 });
    if(url.endsWith('/selfie')&&options.onSelfie)options.onSelfie();
    return new Response(/\/(id|selfie|source|target|portrait)$/.test(url) ? (url.endsWith('/selfie')&&options.selfieBytes?options.selfieBytes:url.endsWith('/id')&&options.identityBytes?options.identityBytes:image) : address,
      options.oversize ? { headers: { 'content-length': String(16 * 1024 * 1024) } } : {});
  };
  await worker.capture.handler(ctx, { archiveId: job._id });
  const documents = (tables.get('verification_documents') ?? []).filter(d => d.archiveId === job._id);
  if (job.status === "complete" && !options.laterHandover) { assert.equal(booking.rmv2SyncStatus, "pending"); assert(scheduled.some(call => call.ref === "rmv2_webhook.push" && call.args.bookingId === booking._id), "Archive completion must deliver fresh approval readiness"); }
  if (options.laterHandover) assert(!scheduled.some(call => call.ref === 'rmv2_webhook.push'), 'A disabled later-handover archive cannot synchronize approval');
  return { job,booking, documents, stored, removed, requests,ctx,mutationCtx,report };
}
(async () => {
  const later = await run({ laterHandover: true });
  assert.equal(later.job.status, 'complete', 'A correctly bound later-handover report archives through the real worker');
  const mismatch = await run({ laterHandover: true, report: { vendor_data: 'wrong' } });
  assert.notEqual(mismatch.job.status, 'complete', 'A mismatched later-handover provider report cannot be archived');
  assert.equal(mismatch.documents.length, 0);
  {
    const calls=[];
    const retryCtx={runQuery:async ref=>ref==='verificationArchive.due'?[{_id:'slow'},{_id:'healthy'}]:[{_id:'extra'}],scheduler:{runAfter:async(delay,ref,args)=>{calls.push({delay,ref,args});if(args.archiveId==='slow')throw Error('unavailable');}}};
    await worker.retryDue.handler(retryCtx,{});
    assert.deepEqual(calls.map(call=>call.args.archiveId),['slow','healthy','extra'],'one scheduling failure cannot starve later required or supplemental archives');
    assert.deepEqual(calls.map(call=>call.delay),[0,2000,4000],'retry dispatch is staggered rather than bursting all provider calls');
    assert.equal(calls[2].args.supplemental,true);
    calls.length=0;
    await worker.retryDue.handler({...retryCtx,runQuery:async ref=>{if(ref==='verificationArchive.due')throw Error('unavailable');return [{_id:'extra'}];}},{});
    assert.deepEqual(calls.map(call=>call.args.archiveId),['extra'],'a failed required-archive query does not starve supplemental retries');
  }
  const good = await run();
  assert.equal(good.job.status, 'complete'); assert.equal(good.documents.length, 2);
  assert.equal(good.job.supplementalStatus,'pending','missing extra images are retried without reopening the required archive');
  good.report.liveness_checks=[{reference_image:'https://media.didit.me/selfie',video_url:'https://media.didit.me/video'}];
  good.report.face_matches=[{source_image:'https://media.didit.me/source',target_image:'https://media.didit.me/target'}];
  await worker.capture.handler(good.ctx,{archiveId:good.job._id,supplemental:true});
  assert.equal(good.job.status,'complete');assert.equal(good.job.supplementalStatus,'complete');
  const extra=(tables.get('verification_documents')??[]).filter(d=>d.archiveId===good.job._id);
  assert.equal(extra.length,5);assert(extra.some(d=>d.kind.startsWith('selfie-')));assert.equal(extra.filter(d=>d.kind.startsWith('face-match-')).length,2);
  assert(!good.requests.some(request=>request.url.endsWith('/video')),'liveness video is never captured');
  const wrongType = await run({existing:'wrong-type'});
  assert.equal(wrongType.job.status, 'complete', 'matching bytes with the wrong stored content type are repaired');
  assert(wrongType.removed.includes('old-file'), 'the incorrect storage object is replaced');
  assert.equal(wrongType.stored.get(wrongType.documents.find(document => document.kind === 'identity-0-front_image').storageId).type, 'image/jpeg');
  const wrongRowType = await run({existing:'wrong-row-type'});
  assert.equal(wrongRowType.job.status, 'complete', 'incorrect document metadata is repaired even when stored bytes and type match');
  assert.equal(wrongRowType.documents.find(document => document.kind === 'identity-0-front_image').contentType, 'image/jpeg');
  const wrongRowSize = await run({existing:'wrong-row-size'});
  assert.equal(wrongRowSize.job.status, 'complete', 'incorrect document size metadata is repaired');
  assert.equal(wrongRowSize.documents.find(document => document.kind === 'identity-0-front_image').size, image.length);
  const wrongStoredType = await run({wrongStoredType:true});
  assert.equal(wrongStoredType.job.status, 'pending', 'a storage provider returning an incorrect type cannot complete the archive');
  assert.equal(wrongStoredType.documents.length, 0, 'incorrectly typed storage objects are not attached to the archive');
  const missingImages=await run();missingImages.job.readProofVersion=2;missingImages.job.readVerifiedAt=Date.now();
  await assert.rejects(()=>archive.assertVerificationArchive(missingImages.mutationCtx,missingImages.booking),/fully archived/,'legacy unknown supplemental state is not reused');
  await worker.capture.handler(missingImages.ctx,{archiveId:missingImages.job._id,supplemental:true});
  assert.equal(missingImages.job.status,'complete','an unavailable selfie does not invalidate existing ID and address copies');
  assert.equal(missingImages.job.supplementalStatus,'pending');assert.equal(missingImages.job.supplementalAttempts,1);assert(missingImages.job.supplementalDueAt>Date.now());
  assert.notEqual(missingImages.job.supplementalAssetsPending,true,'provider-omitted optional images do not blanket-block readiness');
  assert.equal(missingImages.job.supplementalCheckVersion,2,'a successful provider response proves optional media is absent');await archive.assertVerificationArchive(missingImages.mutationCtx,missingImages.booking);
  const malformed=await run();malformed.job.readProofVersion=2;malformed.job.readVerifiedAt=Date.now();
  for(const value of [{reference_image:'https://media.didit.me/selfie'},['invalid'],[{reference_image:{url:'bad'}}]]){
    malformed.report.liveness_checks=value;malformed.job.supplementalDueAt=0;
    await worker.capture.handler(malformed.ctx,{archiveId:malformed.job._id,supplemental:true});
    assert.notEqual(malformed.job.supplementalCheckVersion,2,'malformed provider media cannot confirm omission');
    await assert.rejects(()=>archive.assertVerificationArchive(malformed.mutationCtx,malformed.booking),/fully archived/);
  }
  const failedOptions={selfieError:true},failedImages=await run(failedOptions);
  failedImages.job.readProofVersion=2;failedImages.job.readVerifiedAt=Date.now();failedImages.report.liveness_checks=[{reference_image:'https://media.didit.me/selfie'}];
  await worker.capture.handler(failedImages.ctx,{archiveId:failedImages.job._id,supplemental:true});
  assert.equal(failedImages.job.supplementalAssetsPending,true,'a provider-supplied image missing from storage is tracked');
  await assert.rejects(()=>archive.assertVerificationArchive(failedImages.mutationCtx,failedImages.booking),/fully archived/,'known failed supplemental assets suppress reuse');
  failedImages.job.supplementalDueAt=0;failedOptions.selfieError=false;
  await worker.capture.handler(failedImages.ctx,{archiveId:failedImages.job._id,supplemental:true});
  assert.equal(failedImages.job.supplementalAssetsPending,false,'saving every supplied kind resolves the pending-assets gate');
  assert.equal(failedImages.job.readVerifiedAt,undefined,'saved supplemental files still require a new complete byte proof');
  failedImages.job.readProofVersion=2;failedImages.job.readVerifiedAt=Date.now();failedImages.job.supplementalDueAt=0;
  failedOptions.selfieBytes=Buffer.from([255,216,255,1,2,255,217]);let pendingDuringDownload=false;failedOptions.onSelfie=()=>{pendingDuringDownload=failedImages.job.supplementalAssetsPending===true};
  await worker.capture.handler(failedImages.ctx,{archiveId:failedImages.job._id,supplemental:true});
  assert.equal(pendingDuringDownload,true,'same-kind provider bytes cannot race an old proof');
  assert.equal(failedImages.job.readVerifiedAt,undefined,'changed bytes of the same kind require a fresh full-set proof');
  assert((tables.get('verification_documents')??[]).some(document=>document.archiveId===failedImages.job._id&&document.kind==='selfie-0-reference_image'&&document.sha256===sha(failedOptions.selfieBytes)));
  const overLimit=await run();overLimit.job.readProofVersion=2;overLimit.job.readVerifiedAt=Date.now();overLimit.job.supplementalCheckVersion=2;
  overLimit.report.liveness_checks=Array.from({length:31},(_,index)=>({reference_image:`https://media.didit.me/selfie?i=${index}`}));
  await worker.capture.handler(overLimit.ctx,{archiveId:overLimit.job._id,supplemental:true});
  assert.equal(overLimit.job.supplementalAssetsPending,true,'an over-limit provider report blocks rather than overlooking supplied assets');
  assert.equal(overLimit.job.readVerifiedAt,undefined);
  missingImages.job.supplementalDueAt=0;missingImages.report.vendor_data='dbc-booking-other';
  await worker.capture.handler(missingImages.ctx,{archiveId:missingImages.job._id,supplemental:true});
  assert.equal(missingImages.job.status,'complete');assert.equal(missingImages.job.supplementalAttempts,2,'case mismatch is retried without exposing or replacing saved evidence');
  const supplementalOwner=put('accounts',{email:'supplemental-alert@example.invalid'});await db.patch(missingImages.booking._id,{accountId:supplementalOwner._id});
  missingImages.job.supplementalAttempts=12;missingImages.job.supplementalDueAt=0;missingImages.job.supplementalLeaseUntil=0;
  assert.equal(await archive.claimSupplemental.handler(missingImages.mutationCtx,{archiveId:missingImages.job._id}),null);
  assert.equal(missingImages.job.supplementalStatus,'attention');assert.equal(missingImages.job.status,'complete');
  assert((tables.get('admin_notifications')??[]).some(n=>n.bookingId===missingImages.booking._id&&n.title==='Verification images need attention'),'crashed supplemental workers alert the owner after their final lease');
  for (const d of good.documents) assert.equal(sha(Buffer.from(await good.stored.get(d.storageId).arrayBuffer())), d.sha256);
  const partial=await run({report:{poa_verifications:[]}});
  assert.equal(partial.job.status,'pending');assert.equal(partial.documents.length,1,'Identity is saved while address is still missing');
  assert.equal(sha(Buffer.from(await partial.stored.get(partial.documents[0].storageId).arrayBuffer())),sha(image));
  await assert.rejects(()=>archive.assertVerificationArchive(partial.mutationCtx,partial.booking),/fully archived/,'A partial archive never permits handover');
  partial.report.poa_verifications=[{document_file:'https://media.didit.me/address'}];
  await archive.queueVerificationArchive(partial.mutationCtx,{...partial.booking,diditSessionId:partial.job.sessionId},true);
  await worker.capture.handler(partial.ctx,{archiveId:partial.job._id});
  assert.equal(partial.job.status,'complete','A later document event completes the same archive');
  const completed=(tables.get('verification_documents')??[]).filter(d=>d.archiveId===partial.job._id);
  assert.equal(completed.length,2);assert.equal(completed[0].storageId,partial.documents[0].storageId,'Already intact identity bytes are retained');
  const addressOnly=await run({report:{id_verifications:[]}});assert.equal(addressOnly.job.status,'pending');assert.equal(addressOnly.documents.length,1);assert.equal(addressOnly.documents[0].kind,'address-0');
  const siblingFailure=await run({report:{id_verifications:[{front_image:'https://evil.invalid/id'}]}});
  assert.equal(siblingFailure.documents.length,1,'A failed identity download cannot discard a healthy address copy');assert.equal(siblingFailure.job.status,'pending');
  for (const identityBytes of [Buffer.from([0xff,0xd8]), Buffer.from([0xff,0xd8,0xff,0x00])]) {
    const malformedIdentity = await run({identityBytes});
    assert.equal(malformedIdentity.job.status,'pending','truncated JPEGs cannot be marked complete before a read proof rejects them');
    assert.equal(malformedIdentity.documents.length,1,'a malformed identity copy does not discard a valid address document');
    assert.equal(malformedIdentity.documents[0].kind,'address-0');
  }
  for (const existing of ['valid', 'missing', 'corrupt']) {
    const result = await run({ existing });
    assert.equal(result.job.status, 'complete'); assert.equal(result.documents.length, 2);
    const identity = result.documents.find(d => d.kind.startsWith('identity'));
    assert.equal(identity.savedAt, 123, 'Repair preserves the original archive audit date');
    assert.equal(sha(Buffer.from(await result.stored.get(identity.storageId).arrayBuffer())), sha(image));
    if (existing === 'valid') assert.equal(identity.storageId, 'old-file');
    else { assert.notEqual(identity.storageId, 'old-file'); assert(result.removed.includes('old-file')); }
  }
  for (const options of [
    { providerError: true }, { report: { vendor_data: 'another-booking' } },
    { report: { contact_details: { email: 'other@example.invalid' } } },
    { report: { workflow_id: 'wrong-workflow' } }, { report: { poa_verifications: [] } },
    { report: { id_verifications: [{ front_image: 'https://evil.invalid/id' }] } },
    { addressError: true }, { oversize: true }, { corruptStore: true },
  ]) {
    const result = await run(options);
    assert.equal(result.job.status, 'pending', 'Incomplete or mismatched evidence must never satisfy the handover gate');
    assert.equal(result.job.attempts, 1); assert(result.job.dueAt > Date.now());
    assert(!JSON.stringify(result.job).includes('https://'), 'Provider links are not saved in failure messages');
    if (options.corruptStore) assert.equal(result.stored.size, 0, 'Readback failure removes the unusable copy');
  }
  // A stale repair must not replace a newer worker's verified storage object.
  const duplicate = good.documents[0], currentStorageId = duplicate.storageId;
  await archive.save.handler({ db, storage: { delete: async id => good.removed.push(id) } }, {
    archiveId: good.job._id,generation:good.job.generation, kind: duplicate.kind, sha256: duplicate.sha256,
    size: duplicate.size, contentType: duplicate.contentType, storageId: 'stale-copy', replaceStorageId: 'old-version',
  });
  assert.equal(duplicate.storageId, currentStorageId);
  assert(good.removed.includes('stale-copy'));
  const raced=await run({report:{poa_verifications:[]}});
  raced.job.dueAt=Date.now();const lease=await archive.claim.handler(raced.mutationCtx,{archiveId:raced.job._id});
  assert(lease);assert.equal(await archive.claim.handler(raced.mutationCtx,{archiveId:raced.job._id}),null,'Concurrent workers cannot share an active lease');
  await archive.queueVerificationArchive(raced.mutationCtx,{...raced.booking,diditSessionId:raced.job.sessionId},true);
  await archive.finish.handler(raced.mutationCtx,{archiveId:raced.job._id,generation:lease.generation,complete:true});
  assert.equal(raced.job.status,'pending','An older report cannot complete the newer document event');
  assert.equal(await archive.save.handler(raced.mutationCtx,{archiveId:raced.job._id,generation:lease.generation,kind:'address-0',storageId:'stale-revision',sha256:sha(address),size:address.length,contentType:'application/pdf'}),false);
  assert(raced.removed.includes('stale-revision'),'Stale revision bytes are discarded');
  const newer=await archive.claim.handler(raced.mutationCtx,{archiveId:raced.job._id});assert(newer.generation>lease.generation);
  raced.job.leaseUntil=Date.now()-1;raced.job.dueAt=Date.now();const recovered=await archive.claim.handler(raced.mutationCtx,{archiveId:raced.job._id});assert(recovered.generation>newer.generation,'Killed worker leases recover without trusting stale completion');
  await archive.finish.handler(raced.mutationCtx,{archiveId:raced.job._id,generation:newer.generation,complete:true});assert.equal(raced.job.status,'pending');
  const failedOwner=put('accounts',{email:'archive-failure@example.invalid'});await db.patch(raced.booking._id,{accountId:failedOwner._id});
  raced.job.attempts=12;raced.job.leaseUntil=Date.now()-1;raced.job.dueAt=Date.now();
  assert.equal(await archive.claim.handler(raced.mutationCtx,{archiveId:raced.job._id}),null,'Repeated killed workers cannot exceed the bounded attempt limit');
  assert.equal(raced.job.status,'attention');
  const alert=(tables.get('admin_notifications')??[]).find(n=>n.bookingId===raced.booking._id&&n.kind==='verification_archive');
  assert(alert&&alert.accountId===failedOwner._id,'Exhausted copying reaches the actual admin notification feed and rental');
  console.log('PASS actual archive worker: complete copies, intact dedupe, missing/corrupt repair, stale repair, binding and download/storage failures.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; });

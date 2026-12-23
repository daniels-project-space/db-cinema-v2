const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
let notices=[];
h.setMock('./lib/adminPush',{queueOwnerNotification:async(_ctx,args)=>{notices.push(args);}});
const worker=h.load('convex/activeExchangeDowngradeConversion.ts');
const {verifyDowngradeManagerHealth}=h.load('convex/lib/activeExchangeDowngradeHealth.ts');
const {createHmac}=require('node:crypto');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
async function checkHealth(){
 const secret='r'.repeat(32),now=Date.now(),binding={requestId:'exchange_1234567890',fingerprint:'fp',receipt:'immutable'};
 const payload={version:1,kind:'active_exchange_downgrade_status',requestId:binding.requestId,fingerprint:binding.fingerprint,
   conversionReceipt:binding.receipt,bookingState:'original',stockRevision:8,checkedAt:now,expiresAt:now+10000};
 const sign=p=>({payload:p,signature:createHmac('sha256',secret).update('dbc-active-exchange-downgrade-status-v1\0'+JSON.stringify(canonical(p))).digest('hex')});
 assert.equal((await verifyDowngradeManagerHealth(sign(payload),binding,secret,now)).bookingState,'original');
 await assert.rejects(verifyDowngradeManagerHealth(sign(payload),{...binding,receipt:'other'},secret,now));
 await assert.rejects(verifyDowngradeManagerHealth(sign(payload),binding,secret,now+10000));
 await assert.rejects(verifyDowngradeManagerHealth({...sign(payload),signature:'0'.repeat(64)},binding,secret,now));
 await assert.rejects(verifyDowngradeManagerHealth(sign({...payload,checkedAt:now+1,expiresAt:now+10001}),binding,secret,now));
}
const op=h.put('active_exchange_downgrade_operations',{state:'prepared',conversionQueuedAt:Date.now(),accountId:'account',bookingId:'booking'});
const id=op._id;
const flags=['ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_WORKER_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED',
 'ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_ATOMIC_APPLY_QUALIFIED',
 'ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED'];
const env={...process.env}, originalFetch=global.fetch;
let stage=null, managerReceipt=null, applied=false, calls=0, crash=true, scheduled=[], proofReads=0, healthCalls=0;
const frozen={requestId:'exchange_1234567890',fingerprint:'fp',operationId:String(id)};
const ctx={db:h.db,scheduler:{runAfter:async(delay,ref,args)=>scheduled.push({delay,ref,args})},
 runQuery:async(ref,args)=>{
   if(ref.endsWith('.progress'))return worker.progress.handler(ctx,args);
   if(ref.endsWith('Staging.read'))return {stockRevision:stage.revision,frozen,receipt:stage.receipt,signature:stage.receipt?'signed':null};
   throw Error('unexpected query '+ref);
 },runMutation:async(ref,args)=>{
   if(ref.endsWith('Conversion.claim'))return worker.claim.handler(ctx,args);
   if(ref.endsWith('Staging.stage')){stage??={revision:args.stockRevision};return {stockRevision:stage.revision};}
   if(ref.endsWith('Staging.recordReceipt')){assert.equal(args.proof.stockRevision,stage.revision);stage.receipt=args.response.receipt;return {};}
   if(ref.endsWith('Apply.apply')){assert.ok(stage.receipt);assert.ok(args.providerProof);if(applied)return {applied:true,replayed:true};applied=true;op.state='applied';return {applied:true,replayed:false};}
   throw Error('unexpected mutation '+ref);
 },runAction:async(ref,args)=>{
   if(ref.endsWith('Reconciliation.readManagerStatus'))return {needsReview:false,stockRevision:7};
   if(ref.endsWith('Proof.prepareProof')){proofReads++;return {payload:{...frozen,stockRevision:args.stockRevision,expiresAt:Date.now()+60000},signature:'test'};}
   throw Error('unexpected action '+ref);
 }};
(async()=>{
 await checkHealth();
 await assert.rejects(worker.run.handler(ctx,{id,attempt:0}),/unavailable/);
 flags.forEach(f=>process.env[f]='enabled');
 process.env.RMV2_WEBHOOK_URL='https://example.convex.site';
 process.env.ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_CAPABILITY='c'.repeat(32);
 process.env.ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_STATUS_CAPABILITY='s'.repeat(32);
 process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET='p'.repeat(32);
 process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET='r'.repeat(32);
 process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID='acct_123';
 global.fetch=async(_url,options)=>{
   if(_url.endsWith('downgrade-conversion-status')){
     healthCalls++;assert.equal(JSON.parse(options.body).receipt,'immutable');
     return new Response(JSON.stringify({payload:{bookingState:'original'},signature:'test'}),{status:200});
   }
   calls++;const body=JSON.parse(options.body);assert.equal(body.proof.payload.stockRevision,7);
   assert.ok(stage,'revision must be durable before contacting Manager');
   managerReceipt??={receipt:'immutable',signature:'signed',replayed:false};
   if(crash){crash=false;throw Error('response lost after Manager committed');}
   return new Response(JSON.stringify({...managerReceipt,replayed:true}),{status:200});
 };
 await assert.rejects(worker.run.handler(ctx,{id,attempt:0}),/response lost/);
 assert.equal(stage.revision,7);assert.equal(op.conversionGeneration,1);
 assert.deepEqual(await worker.run.handler(ctx,{id,attempt:0}),{applied:false},'overlap cannot claim the active lease');
 assert.deepEqual(await worker.expire.handler(ctx,{id,generation:1}),{recorded:false},'live attempt cannot be expired');
 op.conversionLeaseUntil=Date.now()-1;
 assert.deepEqual(await worker.expire.handler(ctx,{id,generation:1}),{recorded:true});
 assert.equal(scheduled.at(-1).args.attempt,1);
 assert.deepEqual(await worker.run.handler(ctx,{id,attempt:1}),{applied:true,replayed:false});
 assert.equal(calls,2);assert.equal(proofReads,3);
 assert.equal(healthCalls,1);
 assert.deepEqual(await worker.run.handler(ctx,{id,attempt:2}),{applied:false});
 assert.equal(calls,2,'already applied must not contact Manager');
 // A persisted receipt also survives a crash before the local apply.
 applied=false;op.state='prepared';op.conversionLeaseUntil=0;const before=calls;
 assert.deepEqual(await worker.run.handler(ctx,{id,attempt:2}),{applied:true,replayed:false});
 assert.equal(calls,before,'staged receipt avoids a second conversion');
 await assert.rejects(worker.run.handler(ctx,{id,attempt:8}),/Invalid/);
 op.state='prepared';op.conversionLeaseUntil=0;op.conversionGeneration=7;
 const lastClaim=await worker.claim.handler(ctx,{id,attempt:7});
 assert.equal(lastClaim.claimed,true);assert.equal(lastClaim.generation,8);
 op.conversionLeaseUntil=Date.now()-1;
 assert.deepEqual(await worker.expire.handler(ctx,{id,generation:7}),{recorded:false},'stale expiry cannot review a newer attempt');
 assert.deepEqual(await worker.expire.handler(ctx,{id,generation:8}),{recorded:true});
 assert.ok(op.conversionReviewAt);
 assert.match(notices[0].eventKey,/active-exchange-downgrade-conversion-review/);
 await assert.rejects(worker.progress.handler(ctx,{id}),/manual review/);
 assert.deepEqual(await worker.claim.handler(ctx,{id,attempt:7}),{claimed:false});
 console.log('PASS gated conversion worker, lost response, staged replay, and bounded retries');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;process.env=env;});

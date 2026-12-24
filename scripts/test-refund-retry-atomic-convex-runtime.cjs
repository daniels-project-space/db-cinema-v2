/** Isolated Convex transactions only; no Stripe or external service is contacted. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const {ConvexHttpClient}=require('convex/browser'),{makeFunctionReference}=require('convex/server');
const root=path.resolve(__dirname,'..'),workspace=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-refund-atomic-'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));let child;
async function unusedPort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});}
async function main(){
 for(const name of ['convex','shared','src/lib'])fs.cpSync(path.join(root,name),path.join(workspace,name),{recursive:true});
 fs.mkdirSync(path.join(workspace,'src/components/admin'),{recursive:true});
 fs.copyFileSync(path.join(root,'src/components/admin/accountControlSearch.ts'),path.join(workspace,'src/components/admin/accountControlSearch.ts'));
 for(const name of ['package.json','tsconfig.json'])fs.copyFileSync(path.join(root,name),path.join(workspace,name));
 fs.symlinkSync(path.join(root,'node_modules'),path.join(workspace,'node_modules'),'dir');
 fs.rmSync(path.join(workspace,'convex/crons.ts'),{force:true});
 fs.writeFileSync(path.join(workspace,'convex/siteHttp.ts'),'import { httpAction } from "./_generated/server";\nexport const siteRequest = httpAction(async () => new Response(null, { status: 404 }));\n');
 fs.writeFileSync(path.join(workspace,'convex/siteHttpNode.ts'),'"use node";\nimport { v } from "convex/values";\nimport { internalAction } from "./_generated/server";\nexport const handleSiteRequest = internalAction({ args: { method: v.string(), url: v.string(), headers: v.array(v.array(v.string())), bodyBase64: v.optional(v.string()) }, handler: async () => ({ status: 404, headers: [], bodyBase64: "" }) });\n');
 fs.copyFileSync(path.join(__dirname,'fixtures/refund-retry-atomic-runtime.ts.fixture'),path.join(workspace,'convex/refund_retry_atomic_qualify.ts'));
 // Disable only background side effects in this disposable local snapshot.
 const queue=path.join(workspace,'convex/lib/rmv2SyncQueue.ts'),queueSource=fs.readFileSync(queue,'utf8');
 assert(queueSource.includes('if (refreshReminders) await enqueueRentalReminderPlan(ctx,bookingId);'));
 assert(queueSource.includes('if (dueAt === now) await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });'));
 fs.writeFileSync(queue,queueSource.replace('if (refreshReminders) await enqueueRentalReminderPlan(ctx,bookingId);','void refreshReminders;').replace('if (dueAt === now) await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });','void dueAt;'));
 const cache=path.join(os.homedir(),'.cache','convex','binaries');
 const version=fs.existsSync(cache)&&fs.readdirSync(cache).sort().reverse().find(name=>/^precompiled-[\w.-]+$/.test(name)&&fs.existsSync(path.join(cache,name,'convex-local-backend')));
 assert(version,'A cached Convex backend is required for the local fixture');
 const guard=path.join(workspace,'offline-guard.cjs');
 fs.writeFileSync(guard,`const original=globalThis.fetch; globalThis.fetch=(input,...args)=>{const u=new URL(input instanceof Request?input.url:String(input));if(u.href==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(Response.json({version:${JSON.stringify(version)}}));if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')return Promise.reject(Error('External fetch blocked by fixture'));return original(input,...args)};`);
 const env={PATH:process.env.PATH,HOME:process.env.HOME,CONVEX_AGENT_MODE:'anonymous',XDG_CONFIG_HOME:path.join(workspace,'config'),NODE_OPTIONS:`--require=${guard}`};
 const cli=path.join(root,'node_modules/.bin/convex'),cloudPort=await unusedPort(),sitePort=await unusedPort();assert.notEqual(cloudPort,sitePort);
 child=spawn(cli,['dev','--typecheck','disable','--codegen','disable','--tail-logs','disable','--local-backend-version',version,'--local-cloud-port',String(cloudPort),'--local-site-port',String(sitePort)],{cwd:workspace,env,detached:true,stdio:['ignore','pipe','pipe']});
 let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output+=data});
 for(let attempt=0;attempt<180&&!output.includes('Convex functions ready!')&&!output.includes('✘ [ERROR]')&&child.exitCode===null&&child.signalCode===null;attempt++)await sleep(1000);
 const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
 if(!match||!output.includes('[Local]')||!output.includes('Convex functions ready!'))throw Error(`Isolated backend did not start or did not attest local mode: ${output.match(/Could not resolve "[^"\n]+"/)?.[0]??'no safe diagnostic'}`);
 const token='refund-atomic-fixture-token';execFileSync(cli,['env','set','ADMIN_TOKEN',token],{cwd:workspace,env,stdio:'pipe'});
 const client=new ConvexHttpClient(match[0]),ref=name=>makeFunctionReference(`refund_retry_atomic_qualify:${name}`),fixture=await client.mutation(ref('seed'),{});
 const legacyFixture=await client.mutation(ref('seed'),{});
 const rolloutLegacy={token,bookingId:legacyFixture.depositBooking,refundId:'re_deposit',requestId:'deposit-legacy-rollout-0001',expectedSnapshot:legacyFixture.depositSnapshot,failureBalanceTransactionId:'txn_fixture',failureBalanceVerifiedAt:Date.now()};
 await client.action(ref('deposit'),{input:rolloutLegacy});
 const beforeEnforcement=await client.query(ref('audit'),{bookingId:legacyFixture.depositBooking});
 assert.equal(beforeEnforcement.length,1);assert.equal(beforeEnforcement[0].reason,undefined,'The backend-first rollout accepts an old client without fabricating a reason');
 execFileSync(cli,['env','set','DEPOSIT_REFUND_RETRY_REASON_ENFORCED','enabled'],{cwd:workspace,env,stdio:'ignore'});
 await client.action(ref('deposit'),{input:rolloutLegacy});
 assert.equal((await client.query(ref('audit'),{bookingId:legacyFixture.depositBooking})).length,1,'An old in-flight retry survives enforcement without a duplicate');
 const casesFor=fixture=>{const proof={failureBalanceTransactionId:'txn_fixture',failureBalanceVerifiedAt:Date.now()};return [
  ['deposit',fixture.depositBooking,{token,bookingId:fixture.depositBooking,refundId:'re_deposit',expectedSnapshot:fixture.depositSnapshot,reason:'Synthetic funds returned by bank',...proof}],
  ['rental',fixture.rentalJob,{token,id:fixture.rentalJob,confirmed:true,providerBookingId:fixture.rentalBooking,providerAccountId:fixture.account,failedParts:[{paymentIntentId:'pi_rental',stripeRefundId:'re_rental',...proof}]}],
  ['swap',fixture.swapJob,{token,id:fixture.swap,reason:'Synthetic reviewed retry',providerBookingId:fixture.swapBooking,providerAccountId:fixture.account,providerRefundJobId:fixture.swapJob,failedParts:[{paymentIntentId:'pi_swap',stripeRefundId:'re_swap',...proof}]}],
 ];};
 for(const [kind,id,base] of casesFor(fixture)){
  const first={...base,requestId:`${kind}-retry-fixture-00001`},second={...base,requestId:`${kind}-retry-fixture-00002`};
  if(kind==='deposit'){const oldClient={...first};delete oldClient.reason;await assert.rejects(client.action(ref(kind),{input:oldClient}),/refresh.*reason/i,'A new old-client retry needs a reviewed reason');}
  const missing=structuredClone(first);
  if(kind==='deposit'){delete missing.failureBalanceTransactionId;delete missing.failureBalanceVerifiedAt;}
  else{delete missing.failedParts[0].failureBalanceTransactionId;delete missing.failedParts[0].failureBalanceVerifiedAt;}
  await assert.rejects(client.action(ref(kind),{input:missing}),/returned.*balance|returned.*funds|failed Stripe refund changed/i,`${kind}: missing proof cannot reserve a retry`);
  const stale=structuredClone(first);
  if(kind==='deposit')stale.failureBalanceVerifiedAt=Date.now()-121000;
  else stale.failedParts[0].failureBalanceVerifiedAt=Date.now()-121000;
  await assert.rejects(client.action(ref(kind),{input:stale}),/returned.*balance|returned.*funds|failed Stripe refund changed/i,`${kind}: stale proof cannot reserve a retry`);
  const results=await Promise.allSettled([client.action(ref(kind),{input:first}),client.action(ref(kind),{input:second})]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1,`${kind}: exactly one concurrent retry is reserved`);
  const winner=results[0].status==='fulfilled'?first:second;
  await client.action(ref(kind),{input:winner});
  const saved=await client.query(ref('inspect'),{id});
  if(kind==='deposit'){
   assert.equal(saved.depositReturnReceiptHistory.length,1);
   const audit=await client.query(ref('audit'),{bookingId:id});
   assert.equal(audit.length,1);
   assert.equal(audit[0].reason,'Synthetic funds returned by bank');
   assert.equal(audit[0].requestId,winner.requestId);
   await assert.rejects(client.action(ref(kind),{input:{...winner,reason:'Different reviewed retry reason'}}),/reason|match/i,'A replay cannot change the approved reason');
  } else assert.equal(saved.retryHistory.length,1);
 }
 const identicalFixture=await client.mutation(ref('seed'),{});
 for(const [kind,id,base] of casesFor(identicalFixture)){
  const input={...base,requestId:`${kind}-same-fixture-00001`};
  await Promise.all([client.action(ref(kind),{input}),client.action(ref(kind),{input})]);
  const saved=await client.query(ref('inspect'),{id});
  if(kind==='deposit'){
   assert.equal(saved.depositReturnReceiptHistory.length,1);assert.equal((await client.query(ref('audit'),{bookingId:id})).length,1);
   await client.mutation(ref('removeFixtureAudit'),{bookingId:id});
   const legacyReplay={...input};delete legacyReplay.reason;
   await client.action(ref(kind),{input:legacyReplay});
   await assert.rejects(client.action(ref(kind),{input}),/reason|earlier/i,'An old retry cannot receive a retroactive reason');
   assert.equal((await client.query(ref('audit'),{bookingId:id})).length,0,'A legacy replay does not fabricate audit history');
  } else assert.equal(saved.retryHistory.length,1);
 }
 const security={token,id:fixture.securityCharge,reason:'Synthetic assessment refund',amountPence:1000,expectedBookingId:fixture.securityBooking,expectedAccountId:fixture.account,expectedIntentId:'pi_security',expectedAttemptedAt:fixture.securityAttemptedAt,expectedReceiptAmount:1000,expectedReceiptPayment:'pi_security',expectedRefundId:'re_security',expectedReceiptStatus:'failed',expectedNonce:0};
 await assert.rejects(client.action(ref('security'),{input:security}),/returned.*balance|returned.*funds/i);
 const proof={refundId:'re_security',transactionId:'txn_security',verifiedAt:Date.now()};
 await assert.rejects(client.action(ref('security'),{input:{...security,failedProof:{...proof,verifiedAt:Date.now()-121000}}}),/returned.*balance|returned.*funds/i);
 const outcomes=await Promise.allSettled([1,2].map(()=>client.action(ref('security'),{input:{...security,failedProof:proof}})));
 assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1,'Security assessment reserves a single concurrent retry');
 const savedSecurity=await client.query(ref('inspect'),{id:fixture.securityCharge});
 assert.equal(savedSecurity.refundHistory.length,1);assert.equal(savedSecurity.refundHistory[0].failureBalanceTransactionId,'txn_security');
 console.log('PASS isolated Convex deposit, rental, swap and security retry races; background side effects stubbed.');
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{if(child?.pid){try{process.kill(-child.pid,'SIGTERM')}catch(error){if(error.code!=='ESRCH')throw error}for(let attempt=0;attempt<50&&child.exitCode===null&&child.signalCode===null;attempt++)await sleep(100);if(child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,'SIGKILL')}catch(error){if(error.code!=='ESRCH')throw error}}fs.rmSync(workspace,{recursive:true,force:true})});

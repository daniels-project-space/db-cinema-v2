/** Isolated Convex transactions only; no Stripe or external service is contacted. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const {ConvexHttpClient}=require('convex/browser'),{makeFunctionReference}=require('convex/server');
const root=path.resolve(__dirname,'..'),workspace=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-refund-atomic-'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));let child;
async function unusedPort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});}
async function main(){
 const links=execFileSync('ip',['-o','link','show'],{encoding:'utf8'}).trim().split('\n').map(line=>line.match(/^\d+:\s+([^:@]+)(?:@[^:]+)?:/)?.[1]);
 assert.deepEqual(links,['lo'],'This fixture must run in a network namespace with loopback only');
 for(const name of ['convex','shared','src/lib'])fs.cpSync(path.join(root,name),path.join(workspace,name),{recursive:true});
 fs.mkdirSync(path.join(workspace,'src/components/admin'),{recursive:true});
 fs.copyFileSync(path.join(root,'src/components/admin/accountControlSearch.ts'),path.join(workspace,'src/components/admin/accountControlSearch.ts'));
 for(const name of ['package.json','tsconfig.json'])fs.copyFileSync(path.join(root,name),path.join(workspace,name));
 fs.symlinkSync(path.join(root,'node_modules'),path.join(workspace,'node_modules'),'dir');
 fs.rmSync(path.join(workspace,'convex/crons.ts'),{force:true});
 fs.writeFileSync(path.join(workspace,'convex/siteHttp.ts'),'import { httpAction } from "./_generated/server";\nexport const siteRequest = httpAction(async () => new Response(null, { status: 404 }));\n');
 fs.writeFileSync(path.join(workspace,'convex/siteHttpNode.ts'),'"use node";\nimport { v } from "convex/values";\nimport { internalAction } from "./_generated/server";\nexport const handleSiteRequest = internalAction({ args: { method: v.string(), url: v.string(), headers: v.array(v.array(v.string())), bodyBase64: v.optional(v.string()) }, handler: async () => ({ status: 404, headers: [], bodyBase64: "" }) });\n');
 fs.copyFileSync(path.join(__dirname,'fixtures/issued-return-observation-runtime.ts.fixture'),path.join(workspace,'convex/issued_return_observation_qualify.ts'));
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
 const token='issued-return-fixture-token';
 execFileSync(cli,['env','set','ADMIN_TOKEN',token],{cwd:workspace,env,stdio:'pipe'});
 execFileSync(cli,['env','set','STRIPE_SECRET_KEY','sk_test_fixture'],{cwd:workspace,env,stdio:'pipe'});
 const client=new ConvexHttpClient(match[0]),ref=name=>makeFunctionReference(`issued_return_observation_qualify:${name}`);
 const fixture=await client.mutation(ref('seed'),{}),observe=makeFunctionReference('checkout:observeIssuedReturnRefunds');
 const before=await client.query(ref('inspect'),{id:fixture.issued});
 await assert.rejects(client.action(observe,{token:'incorrect',bookingId:fixture.issued}),/unauthorized/i);
 await assert.rejects(client.action(observe,{token,bookingId:fixture.unissued}),/issued return statement/i);
 const result=await client.action(observe,{token,bookingId:fixture.issued});
 assert.equal(result.cash.state,'not_due');assert.equal(result.capturedHold.state,'not_due');assert.equal(result.stale,false);
 assert.deepEqual(await client.query(ref('inspect'),{id:fixture.issued}),before,'Observing cannot mutate the booking or issued statement');
 const beforePaid=await client.query(ref('inspect'),{id:fixture.paid});
 const unconfirmed=await client.action(observe,{token,bookingId:fixture.paid});
 assert.equal(unconfirmed.cash.state,'unavailable','An unreachable provider never confirms a refund');assert.equal(unconfirmed.cash.expectedPence,1000);
 assert.deepEqual(await client.query(ref('inspect'),{id:fixture.paid}),beforePaid,'A failed provider read cannot change the saved return');
 console.log('PASS isolated Convex issued return observation: real scope boundary, issued-state check and unchanged booking');
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{if(child?.pid){try{process.kill(-child.pid,'SIGTERM')}catch(error){if(error.code!=='ESRCH')throw error}for(let attempt=0;attempt<50&&child.exitCode===null&&child.signalCode===null;attempt++)await sleep(100);if(child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,'SIGKILL')}catch(error){if(error.code!=='ESRCH')throw error}}fs.rmSync(workspace,{recursive:true,force:true})});

const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'),{ConvexHttpClient}=require('convex/browser'),{makeFunctionReference}=require('convex/server');
const root=path.resolve(__dirname,'..'),workspace=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-marketing-atomic-'));
let child,cleaned=false;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function cleanup(){if(cleaned)return;cleaned=true;if(child?.pid){try{process.kill(-child.pid,'SIGTERM')}catch(e){if(e.code!=='ESRCH')throw e}for(let i=0;i<50&&child.exitCode===null&&child.signalCode===null;i++)await sleep(100);if(child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}}fs.rmSync(workspace,{recursive:true,force:true})}
for(const [signal,code] of [['SIGINT',130],['SIGTERM',143]])process.once(signal,()=>cleanup().finally(()=>process.exit(code)));
async function main(){
 for(const name of ['convex','shared','src/lib','src/components/admin'])fs.cpSync(path.join(root,name),path.join(workspace,name),{recursive:true});
 for(const name of ['package.json','tsconfig.json'])fs.copyFileSync(path.join(root,name),path.join(workspace,name));
 fs.symlinkSync(path.join(root,'node_modules'),path.join(workspace,'node_modules'),'dir');fs.rmSync(path.join(workspace,'convex/crons.ts'),{force:true});
 fs.writeFileSync(path.join(workspace,'convex/siteHttp.ts'),'import { httpAction } from "./_generated/server"; export const siteRequest = httpAction(async () => new Response(null, { status: 404 }));\n');
 fs.writeFileSync(path.join(workspace,'convex/siteHttpNode.ts'),'"use node"; import { v } from "convex/values"; import { internalAction } from "./_generated/server"; export const handleSiteRequest = internalAction({ args: { method: v.string(), url: v.string(), headers: v.array(v.array(v.string())), bodyBase64: v.optional(v.string()) }, handler: async () => ({ status: 404, headers: [], bodyBase64: "" }) });\n');
 fs.copyFileSync(path.join(__dirname,'fixtures/marketing-conflict-runtime.ts.fixture'),path.join(workspace,'convex/marketing_conflict_fixture.ts'));
 const env={PATH:process.env.PATH,HOME:process.env.HOME,CONVEX_AGENT_MODE:'anonymous',XDG_CONFIG_HOME:path.join(workspace,'config')};
 child=spawn(path.join(root,'node_modules/.bin/convex'),['dev','--typecheck','disable','--codegen','disable','--tail-logs','disable'],{cwd:workspace,env,detached:true,stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 for(let i=0;i<180&&!output.includes('Convex functions ready!')&&child.exitCode===null&&child.signalCode===null;i++)await sleep(1000);
 const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(!match||!output.includes('[Local]')||!output.includes('Convex functions ready!'))throw Error(`Isolated backend did not start: ${output.slice(-1200)}`);
 const client=new ConvexHttpClient(match[0]),seed=makeFunctionReference('marketing_conflict_fixture:seed'),revision=makeFunctionReference('marketing_conflict_fixture:revision'),prepare=makeFunctionReference('marketing_conflict_fixture:prepare'),inspect=makeFunctionReference('marketing_conflict_fixture:inspect');
 const listingId=await client.mutation(seed,{}),requestId='bfe7d9a1-e207-4820-943b-ae1d38367a44',args={requestId,listingId,expected:11};
 const results=await Promise.all([client.action(prepare,args),client.action(prepare,args)]);assert(results.every(x=>x.state==='rejected'));assert.equal(results[0]._id,results[1]._id);assert.equal((await client.query(inspect,{requestId})).length,1);
 await client.mutation(revision,{listingId,value:11});assert.equal((await client.action(prepare,args)).state,'rejected','A later matching revision cannot revive the rejected request');
 const pendingId='8ce1eebe-3168-4ed1-86a3-dd36c122a7c7',pendingArgs={requestId:pendingId,listingId,expected:11};
 const pending=await Promise.all([client.action(prepare,pendingArgs),client.action(prepare,pendingArgs)]);assert(pending.every(x=>x.state==='pending'));assert.equal(pending[0]._id,pending[1]._id);assert.equal((await client.query(inspect,{requestId:pendingId})).length,1);
 await client.mutation(revision,{listingId,value:12});assert.equal((await client.action(prepare,pendingArgs)).state,'pending','A prepared operation remains uncertain after a later conflict');
 console.log('PASS isolated Convex: concurrent rejections and pending retries each converge on one durable request.');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(cleanup);

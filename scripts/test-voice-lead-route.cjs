const assert = require('node:assert/strict');
const {load,setMock,db} = require('./lib/rentalTestHarness.cjs');
const voice = load('convex/voice.ts');
const jobs = [];
class Response { constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; } static json(body, init) { return new Response(body, init); } }
setMock('next/server', {NextResponse: Response});
setMock('@cvx/_generated/api', {api:{voice:{lead:'voice.lead'}}});
setMock('convex/browser', {ConvexHttpClient: class { async mutation(ref,args) { assert.equal(ref,'voice.lead'); return voice.lead.handler({db,scheduler:{runAfter:async (...job)=>jobs.push(job)}},args); } }});
const route = load('src/app/api/voice/lead/route.ts');
const request = (address, body = {}) => new Request('https://fixture.invalid/api/voice/lead', {method:'POST',headers:{'x-vercel-forwarded-for':address,'x-forwarded-for':'198.51.100.33'},body:JSON.stringify({kind:'inquiry',name:'Renter',message:'Please help',...body})});
(async()=>{
 process.env.VOICE_WEBHOOK_SECRET='fixture'; process.env.NEXT_PUBLIC_CONVEX_URL='https://fixture.invalid'; process.env.VERCEL='1';
 for(let count=0;count<20;count++) assert.equal((await route.POST(request('192.0.2.1',{sourceKey:'different-'+count,secret:'wrong'}))).status,200);
 assert.equal((await route.POST(request('192.0.2.1',{sourceKey:'bypass'}))).status,503);
 assert.equal((await route.POST(request('192.0.2.2'))).status,200);
 assert.equal((await route.POST(request('bad-address'))).status,503);
 const oversized = new Request('https://fixture.invalid/api/voice/lead', {method:'POST',headers:{'x-vercel-forwarded-for':'192.0.2.3'},body:'x'.repeat(16385)});
 assert.equal((await route.POST(oversized)).status,413,'body limit applies even without content-length');
 const declared = new Request('https://fixture.invalid/api/voice/lead', {method:'POST',headers:{'x-vercel-forwarded-for':'192.0.2.3','content-length':'99999'},body:'{}'});
 assert.equal((await route.POST(declared)).status,413,'oversized declared bodies are rejected before reading');
 const malformed = new Request('https://fixture.invalid/api/voice/lead', {method:'POST',headers:{'x-vercel-forwarded-for':'192.0.2.3'},body:'{'});
 assert.equal((await route.POST(malformed)).status,400);
 delete process.env.VERCEL;
 assert.equal((await route.POST(request('192.0.2.3'))).status,503);
 assert.equal(jobs.length,21);
 console.log('PASS voice lead route: trusted source, per-source isolation, ignored caller credentials and fail-closed configuration. Synthetic only.');
})().catch(error=>{console.error(error);process.exitCode=1});

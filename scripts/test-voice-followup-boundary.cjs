const assert = require('node:assert/strict');
const fs = require('node:fs');
const {load} = require('./lib/rentalTestHarness.cjs');
const {sendVoice} = load('convex/followUp.ts');
const args = {secret:'voice-secret',email:'renter@example.invalid',name:'Renter',subject:'Call follow-up',summary:'Your quote',requestKey:'abcdef0123456789abcdef01'};
const oldSecret=process.env.VOICE_WEBHOOK_SECRET;

(async()=>{
 try {
  process.env.VOICE_WEBHOOK_SECRET='voice-secret';
  const calls=[];
  const ctx={runMutation:async(ref,value)=>{calls.push({ref,value});return {allowed:true};},runAction:async(ref,value)=>{calls.push({ref,value});return {ok:true};}};
  await assert.rejects(()=>sendVoice.handler(ctx,{...args,secret:'bad'}),/Unauthorized/);
  assert.equal(calls.length,0);
  for(const invalid of [{email:'bad'},{summary:''},{summary:'x'.repeat(12001)},{requestKey:'bad'}]) await assert.rejects(()=>sendVoice.handler(ctx,{...args,...invalid}),/Invalid/);
  assert.equal(calls.length,0);
  assert.deepEqual(await sendVoice.handler(ctx,args),{ok:true});
  assert.equal(calls[0].ref,'followUp._checkRate');
  assert.equal(calls[1].ref,'emailInbox.sendGafferFollowUp');
  assert.equal(calls[1].value.replyKey,args.requestKey);
  calls.length=0;
  ctx.runAction=async(ref,value)=>{calls.push({ref,value});return {ok:false,uncertain:true};};
  assert.deepEqual(await sendVoice.handler(ctx,args),{ok:false,uncertain:true});
  assert.equal(calls[1].value.replyKey,args.requestKey,'retries keep the same durable delivery key');
  ctx.runMutation=async()=>({allowed:false});ctx.runAction=async()=>{throw Error('rate limit bypass');};
  assert.deepEqual(await sendVoice.handler(ctx,args),{ok:false,rateLimited:true});
  delete process.env.VOICE_WEBHOOK_SECRET;
  await assert.rejects(()=>sendVoice.handler(ctx,args),/Unauthorized/);
  const route=fs.readFileSync('src/app/api/voice/route.ts','utf8');
  assert.match(route,/c\.action\(api\.followUp\.sendVoice/);
  assert.doesNotMatch(route,/\bsendMail\s*\(/,'the voice route cannot bypass the centralized outbox');
  console.log('PASS voice follow-up boundary: authentication, limits, centralized delivery and stable retry identity.');
 } finally { if(oldSecret===undefined) delete process.env.VOICE_WEBHOOK_SECRET;else process.env.VOICE_WEBHOOK_SECRET=oldSecret; }
})().catch(error=>{console.error(error);process.exitCode=1;});

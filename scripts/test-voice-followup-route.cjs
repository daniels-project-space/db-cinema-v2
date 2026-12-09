const assert=require('node:assert/strict');
const {db,load,put,setMock}=require('./lib/rentalTestHarness.cjs');
const sent=[];
let formatArgs;
let outcome={ok:true};
let answer={reply:'Here is your quote.',cards:[],enquiry:null};
const carts=[];
const leadPayloads=[];
let plannerCalls=0;
class Response { constructor(body,init={}){this.body=body;this.status=init.status??200;} static json(body,init){return new Response(body,init);} }
setMock('next/server',{NextResponse:Response});
setMock('convex/browser',{ConvexHttpClient:class {
 async mutation(ref,args){assert.equal(ref,'voice.lead');leadPayloads.push(args);return {ok:true,leadId:'contact_messages:1'};}
 async action(ref,args){if(ref==='voice.prepareQuotedCart'){carts.push(args);return {ok:true};}assert.equal(ref,'followUp.sendVoice');sent.push(args);return outcome;}
}});
setMock('@cvx/_generated/api',{api:{voice:{lead:'voice.lead',prepareQuotedCart:'voice.prepareQuotedCart'},followUp:{sendVoice:'followUp.sendVoice'}}});
setMock('@/lib/gaffer',{handleChat:async()=>{plannerCalls++;return answer;}});
setMock('@/lib/inboundEmail',{formatGafferEmailReply:(...args)=>{formatArgs=args;return args[0];},hasSpecificModelQuoteMismatch:()=>false});
setMock('@/lib/voiceQuoteFormatting',{});
setMock('@/lib/site',{PICKUP_SLOTS:[]});
setMock('@/lib/dates',{dayMs:86400000});
setMock('@/lib/ratelimit',{rateLimit:async()=>({allowed:true})});
setMock('@/lib/pricing',{formatRate:value=>String(value)});
setMock('@/lib/voiceDates',{londonToday:()=> '2026-11-23',resolveDate:()=>null,speak:value=>value});
const voice=load('src/app/api/voice/route.ts');
const voiceBackend=load('convex/voice.ts');
const request=(message='I need an FX3')=>({url:'https://fixture.invalid/api/voice',headers:new Headers({'x-voice-secret':'fixture-secret'}),json:async()=>({name:'capture_lead',args:{name:'Renter',email:'renter@example.invalid',message}})});
(async()=>{
 const previous={secret:process.env.VOICE_WEBHOOK_SECRET,url:process.env.NEXT_PUBLIC_CONVEX_URL};
 try {
  process.env.VOICE_WEBHOOK_SECRET='fixture-secret';process.env.NEXT_PUBLIC_CONVEX_URL='https://fixture.convex.cloud';
  const first=await voice.POST(request());
  assert.equal(first.body.customer_email_sent,true);
  assert.equal(sent[0].summary,'Here is your quote.');
  assert.equal(formatArgs[9],false,'the sender supplies the greeting for phone follow-up email');
  assert.equal(sent[0].secret,'fixture-secret');
  outcome={ok:false,uncertain:true};
  const retry=await voice.POST(request());
  assert.equal(retry.body.customer_email_sent,false,'uncertain delivery is never announced as confirmed');
  assert.equal(sent[1].requestKey,sent[0].requestKey,'repeated tool invocations use the same outbox identity');
  answer={reply:'A checked quote.',cards:[],enquiry:{start:'2030-01-10',end:'2030-01-11',timed:true,complete:true,stockVerified:true,pickupTime:'10:00',returnTime:'10:00',requests:[{quantity:2,lines:[{listingId:'listings:1',quantity:2}]}]}};
  await voice.POST(request());
  assert.equal(carts.length,1,'a fully checked quote creates a cart through the protected path');
  assert.equal(carts[0].leadId,'contact_messages:1');
  assert.equal(carts[0].lines.length,1);
  assert.equal(carts[0].lines[0].qty,2,'multiple checked units remain present in the shared cart');
  assert.match(formatArgs[3],/^https:\/\/dbcinemarentals\.com\/cart\/quote\/[\w-]{43}$/);
  answer.enquiry.stockVerified=false;
  await voice.POST(request());
  assert.equal(carts.length,1,'unverified stock must never create a quote cart');
  assert.equal(formatArgs[3],undefined);
  answer.enquiry.stockVerified=true;
  outcome={ok:true};
  const priorPlans=plannerCalls;
  const additionText='Please add one lens to my existing rental.';
  const addition=await voice.POST(request(additionText));
  assert.equal(addition.body.customer_email_sent,true);
  assert.match(addition.body.result,/emailed.*rental chat/i);
  assert.equal(leadPayloads.at(-1).message,additionText,'staff still receives the recorded equipment enquiry');
  assert.equal(carts.length,1,'voice cannot create a separate quote cart to change an existing rental');
  assert.equal(plannerCalls,priorPlans,'the standalone quote planner never treats the existing rental as a new hire');
  assert.match(sent.at(-1).summary,/\[Open rental chat\]\(https:\/\/dbcinemarentals\.com\/account\?conversation=general#chat\)/);
  assert.doesNotMatch(sent.at(-1).summary,/rental=|\/cart\/quote\/|£|exact pickup/i,'a voice-supplied email is not booking authorization');
  await voice.POST(request(additionText+' Actually I want a separate rental.'));
  assert.equal(carts.length,2,'a clear separate hire still receives its verified cart');
  assert.equal(plannerCalls,priorPlans+1);

  const existingLead=put('contact_messages',{message:`[VOICE · inquiry] Renter\n${additionText}`,email:'renter@example.invalid',routedTo:'voice-inquiry'});
  const newHireLead=put('contact_messages',{message:'[VOICE · inquiry] Renter\nPlease quote a new rental for one lens.',email:'renter@example.invalid',routedTo:'voice-inquiry'});
  const directWrites=[];
  const directCtx={runQuery:(_ref,args)=>voiceBackend.quoteLead.handler({db},args),runMutation:async (_ref,args)=>{directWrites.push(args);}};
  const directArgs={secret:'fixture-secret',email:'renter@example.invalid',shareKey:'b'.repeat(43),lines:carts.at(-1).lines};
  await assert.rejects(voiceBackend.prepareQuotedCart.handler(directCtx,{...directArgs,leadId:existingLead._id}),/Existing rental equipment requests/);
  assert.equal(directWrites.length,0,'direct action independently blocks a persisted existing-rental lead');
  assert.deepEqual(await voiceBackend.prepareQuotedCart.handler(directCtx,{...directArgs,leadId:newHireLead._id}),{ok:true});
  assert.equal(directWrites.length,1);
  console.log('PASS voice follow-up route: real POST delegates to the centralized sender and handles uncertain delivery.');
 } finally {
  if(previous.secret===undefined)delete process.env.VOICE_WEBHOOK_SECRET;else process.env.VOICE_WEBHOOK_SECRET=previous.secret;
  if(previous.url===undefined)delete process.env.NEXT_PUBLIC_CONVEX_URL;else process.env.NEXT_PUBLIC_CONVEX_URL=previous.url;
 }
})().catch(error=>{console.error(error);process.exitCode=1;});

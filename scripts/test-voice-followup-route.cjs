const assert=require('node:assert/strict');
const {load,setMock}=require('./lib/rentalTestHarness.cjs');
const sent=[];
let formatArgs;
let outcome={ok:true};
let answer={reply:'Here is your quote.',cards:[],enquiry:null};
const carts=[];
class Response { constructor(body,init={}){this.body=body;this.status=init.status??200;} static json(body,init){return new Response(body,init);} }
setMock('next/server',{NextResponse:Response});
setMock('convex/browser',{ConvexHttpClient:class {
 async mutation(ref,args){assert.equal(ref,'voice.lead');return {ok:true,leadId:'contact_messages:1'};}
 async action(ref,args){if(ref==='voice.prepareQuotedCart'){carts.push(args);return {ok:true};}assert.equal(ref,'followUp.sendVoice');sent.push(args);return outcome;}
}});
setMock('@cvx/_generated/api',{api:{voice:{lead:'voice.lead',prepareQuotedCart:'voice.prepareQuotedCart'},followUp:{sendVoice:'followUp.sendVoice'}}});
setMock('@/lib/gaffer',{handleChat:async()=>answer});
setMock('@/lib/inboundEmail',{formatGafferEmailReply:(...args)=>{formatArgs=args;return args[0];},hasSpecificModelQuoteMismatch:()=>false});
setMock('@/lib/voiceQuoteFormatting',{});
setMock('@/lib/site',{PICKUP_SLOTS:[]});
setMock('@/lib/dates',{dayMs:86400000});
setMock('@/lib/ratelimit',{rateLimit:async()=>({allowed:true})});
setMock('@/lib/pricing',{formatRate:value=>String(value)});
setMock('@/lib/voiceDates',{londonToday:()=> '2026-11-23',resolveDate:()=>null,speak:value=>value});
const voice=load('src/app/api/voice/route.ts');
const request=()=>({url:'https://fixture.invalid/api/voice',headers:new Headers({'x-voice-secret':'fixture-secret'}),json:async()=>({name:'capture_lead',args:{name:'Renter',email:'renter@example.invalid',message:'I need an FX3'}})});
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
  console.log('PASS voice follow-up route: real POST delegates to the centralized sender and handles uncertain delivery.');
 } finally {
  if(previous.secret===undefined)delete process.env.VOICE_WEBHOOK_SECRET;else process.env.VOICE_WEBHOOK_SECRET=previous.secret;
  if(previous.url===undefined)delete process.env.NEXT_PUBLIC_CONVEX_URL;else process.env.NEXT_PUBLIC_CONVEX_URL=previous.url;
 }
})().catch(error=>{console.error(error);process.exitCode=1;});

const assert=require('node:assert/strict');
const {db,load,put,setMock}=require('./lib/rentalTestHarness.cjs');
const sent=[];
let formatArgs;
let outcome={ok:true};
let answer={reply:'Here is your quote.',cards:[],enquiry:null};
const carts=[];
const leadPayloads=[];
let plannerCalls=0;
let voiceSettings={openingHours:'09:00–22:00',openingHoursConfigured:true};
class Response { constructor(body,init={}){this.body=body;this.status=init.status??200;} static json(body,init){return new Response(body,init);} }
setMock('next/server',{NextResponse:Response});
setMock('convex/browser',{ConvexHttpClient:class {
 async query(ref){if(ref==='settings.get')return voiceSettings;throw Error('Unexpected query '+ref);}
 async mutation(ref,args){assert.equal(ref,'voice.lead');leadPayloads.push(args);return {ok:true,leadId:'contact_messages:1'};}
 async action(ref,args){if(ref==='voice.prepareQuotedCart'){carts.push(args);return {ok:true};}assert.equal(ref,'followUp.sendVoice');sent.push(args);return outcome;}
}});
setMock('@cvx/_generated/api',{api:{settings:{get:'settings.get'},voice:{lead:'voice.lead',prepareQuotedCart:'voice.prepareQuotedCart'},followUp:{sendVoice:'followUp.sendVoice'}}});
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
const request=(message='I need an FX3',contact={email:'renter@example.invalid'})=>({url:'https://fixture.invalid/api/voice',headers:new Headers({'x-voice-secret':'fixture-secret'}),json:async()=>({name:'capture_lead',args:{name:'Renter',...contact,message}})});
(async()=>{
 const previous={secret:process.env.VOICE_WEBHOOK_SECRET,url:process.env.NEXT_PUBLIC_CONVEX_URL};
 try {
  process.env.VOICE_WEBHOOK_SECRET='fixture-secret';process.env.NEXT_PUBLIC_CONVEX_URL='https://fixture.convex.cloud';
  const setup=await voice.POST({...request(),json:async()=>({name:'business_info',args:{question:'Can your driver mount the camera?'}})});
  assert.match(setup.body.result,/do not set it up/i,'Voice never promises on-site setup');
  const info=await voice.POST({...request(),json:async()=>({name:'business_info',args:{}})});
  assert.match(info.body.result,/transport only.*setup is not included/i,'General voice delivery information states the scope');
  assert.match(info.body.result,/Usual hours: 09:00–22:00/i);
  for (const [input, expected] of [['9am–10pm','09:00–22:00'], ['09:00 to 22:00','09:00–22:00']]) {
    voiceSettings={openingHours:input,openingHoursConfigured:true};
    const variant=await voice.POST({...request(),json:async()=>({name:'business_info',args:{question:'When are you open?'}})});
    assert(variant.body.result.includes(expected),`Voice normalizes ${input}`);
  }
  for (const settings of [{openingHours:'09:00–22:00. We set up equipment for free.',openingHoursConfigured:true},{openingHours:'09:00–22:00',openingHoursConfigured:false}]) {
    voiceSettings=settings;
    const unavailable=await voice.POST({...request(),json:async()=>({name:'business_info',args:{question:'When are you open?'}})});
    assert.match(unavailable.body.result,/can’t confirm the opening hours.*ask the team/i);
    assert.doesNotMatch(unavailable.body.result,/for free|09:00/);
  }
  voiceSettings={openingHours:'09:00–22:00',openingHoursConfigured:true};
  const mixedHours=await voice.POST({...request(),json:async()=>({name:'business_info',args:{question:'Do you set up the lights and what time do you open?'}})});
  assert.match(mixedHours.body.result,/do not set it up.*Usual hours: 09:00–22:00/i);
  const shortSetup=await voice.POST({...request(),json:async()=>({name:'business_info',args:{question:'Can you set it up?'}})});
  assert.match(shortSetup.body.result,/transport only.*setup is not included/i,'A short voice business-info follow-up does not promise equipment setup');
  answer.hoursEvidence='fixture-hours-evidence';
  const first=await voice.POST(request());
  assert.equal(first.body.customer_email_sent,true);
  assert.equal(sent[0].summary,'Here is your quote.');
  assert.equal(sent[0].hoursEvidence,'fixture-hours-evidence','Voice passes the model hours evidence to the follow-up sender');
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
  const beforeContactRecovery=sent.length;
  const invalid=await voice.POST(request('Please call me',{email:'renter at example',phone:'maybe 12'}));
  assert.equal(invalid.body.needs,'contact','malformed phone and email prompt for corrected contact');
  assert.equal(leadPayloads.at(-1).email,undefined,'an unusable fragment is not stored as a reply address');
  assert.equal(leadPayloads.at(-1).phone,undefined,'an unusable fragment is not stored as a phone number');
  assert.equal(sent.length,beforeContactRecovery,'a malformed address does not trigger a send');
  const reachable=await voice.POST(request('Please call me',{email:'not an address',phone:' +44 (0)20 7946 0958 '}));
  assert.equal(reachable.body.needs,undefined,'a valid phone can be used when the email is unreadable');
  assert.equal(leadPayloads.at(-1).phone,'+44 (0)20 7946 0958');
  const longEmail=`${'contact'.repeat(7)}@production.notifications.example.co.uk`;
  await voice.POST(request('Please email me',{email:` ${longEmail} `}));
  assert.equal(sent.at(-1).email,longEmail,'a long multi-label email is preserved in the sender');
  assert.equal(leadPayloads.at(-1).email,longEmail,'the saved reply address matches the supplied address');
  const {isEmail,sendVoice}=load('convex/followUp.ts');
  assert.equal(isEmail(longEmail),true,'the centralized sender accepts the same valid address');
  assert.equal(isEmail('person@example..co.uk'),false);
  const routed=[];
  assert.deepEqual(await sendVoice.handler({runMutation:async()=>({allowed:true}),runAction:async(_reference,args)=>{routed.push(args);return {ok:true};}},sent.at(-1)),{ok:true});
  assert.equal(routed[0].email,longEmail,'the actual centralized sender passes the complete address to the mail outbox');
  console.log('PASS voice follow-up route: real POST delegates to the centralized sender and handles uncertain delivery.');
 } finally {
  if(previous.secret===undefined)delete process.env.VOICE_WEBHOOK_SECRET;else process.env.VOICE_WEBHOOK_SECRET=previous.secret;
  if(previous.url===undefined)delete process.env.NEXT_PUBLIC_CONVEX_URL;else process.env.NEXT_PUBLIC_CONVEX_URL=previous.url;
 }
})().catch(error=>{console.error(error);process.exitCode=1;});

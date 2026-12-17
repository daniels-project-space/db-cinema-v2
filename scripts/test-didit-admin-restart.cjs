const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
let messages=0;
let lastMessage;
h.setMock('./lib/rentalChat',{postRentalMessage:async(_ctx,message)=>{messages++;lastMessage=message}});
process.env.ADMIN_TOKEN='restart-admin-fixture';
const bookingHandlers=h.load('convex/bookings.ts');
const {adminRequestDiditRestart,claimDiditSessionSlot,setDiditSession,setDiditResult,markDiditSessionCreationUnknown,releaseDiditSessionClaim}=bookingHandlers;
const {bookingSession}=h.load('convex/didit.ts');
const {hasCurrentDiditRestartIntent,verificationSessionCanOpen}=h.load('shared/verificationProgress.ts');
const ctx={db:h.db,scheduler:{runAfter:async()=>{}}};
const now=Date.now(),day=86400000,start=Math.ceil((now+3*day)/day)*day;
const account=h.put('accounts',{email:'renter@example.invalid',normalizedEmail:'renter@example.invalid',emailVerifiedAt:now-1000,name:'Renter'});
const booking=h.put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:'Renter',status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',diditSessionId:'old-session',diditEventId:'old-event',diditEventAt:now-1000,diditProviderStatus:'In Review',idVerifyStatus:'manual_review',depositHoldAmount:0,lineItems:[{start,end:start+day,pickupTime:'10:00'}]});
const args={token:process.env.ADMIN_TOKEN,bookingId:booking._id,reason:'Request a fresh identity check',expectedSessionId:'old-session',expectedEventId:'old-event',expectedEventAt:now-1000};
(async()=>{
 await assert.rejects(adminRequestDiditRestart.handler(ctx,{...args,token:'wrong'}),/unauthorized/);
 assert.equal(booking.diditRestartIntent,undefined);
 await assert.rejects(adminRequestDiditRestart.handler(ctx,args),/Only an expired or abandoned Didit session can be restarted/);
 assert.equal(booking.diditRestartIntent,undefined,'An active Didit human review cannot be superseded by a new session');assert.equal(messages,0);
 booking.diditProviderStatus='Expired';
 const result=await adminRequestDiditRestart.handler(ctx,args);assert.equal(result.requested,true);assert.equal(messages,1);
 assert.ok(lastMessage.text.includes(`[Open verification](/account/verification/${booking._id})`),'The renter receives an authenticated link scoped to the booking');
 assert.equal(booking.diditSessionId,'old-session','The old provider session remains bound');
 assert.equal(booking.idVerifyStatus,'manual_review','Requesting does not approve or clear the existing state');
 assert.equal(hasCurrentDiditRestartIntent(booking),true);assert.equal(verificationSessionCanOpen(booking),true);
 const {renterSafeMessage}=h.load('convex/lib/renterMessageDisclosure.ts');
 const sentRestart={...lastMessage,at:booking.diditRestartIntent.requestedAt};
 assert.match(renterSafeMessage(sentRestart,booking,false).text,/Open verification/);
 const advanced={...booking,diditEventId:'newer-event'};
 assert.doesNotMatch(renterSafeMessage(sentRestart,advanced,false).text,/\[Open verification\]|requested a fresh verification/i,'A provider update retires the earlier staff restart instruction');
 assert.doesNotMatch(renterSafeMessage(sentRestart,{...booking,status:'cancelled'},false).text,/\[Open verification\]|requested a fresh verification/i,'A closed rental cannot continue an earlier restart');

 assert.equal((await adminRequestDiditRestart.handler(ctx,args)).alreadyRequested,true);assert.equal(messages,1,'Replay does not send another message');
 const restartEmails=()=>(h.tables.get('rental_email_deliveries')??[]).filter(row=>row.bookingId===booking._id);
 assert.equal(restartEmails().length,1,'Staff-requested restart reaches the renter by email once even if they are not watching chat');
 assert.equal(restartEmails()[0].verificationStatus,'restart_requested');

 assert.equal(hasCurrentDiditRestartIntent({...booking,diditEventId:'new-event'}),false,'A newer provider decision invalidates the intent');
 assert.equal(verificationSessionCanOpen({...booking,diditEventId:'new-event'}),false);
 assert.equal(verificationSessionCanOpen({...booking,diditCreationUnknown:true,cancellationDecision:{}}),false);
 const previous=booking.diditRestartIntent;booking.diditRestartIntent=undefined;
 const dependent=h.put('verification_archive_links',{sourceBookingId:booking._id});
 await assert.rejects(adminRequestDiditRestart.handler(ctx,args),/cannot safely be restarted/);
 await h.db.delete(dependent._id);booking.diditRestartIntent=previous;
 const slot=await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'fixture-attempt',previousSessionId:'old-session',protocolVersion:1});
 assert.equal(slot.kind,'owner');assert.equal(booking.diditSessionId,'old-session');
 booking.idVerifyStatus='processing';booking.diditEventId='later-event';
 assert.equal(await setDiditSession.handler(ctx,{bookingId:booking._id,sessionId:'new-session',previousSessionId:'old-session',claimId:'fixture-attempt'}),false,'A newer old-session result fences a replacement already being created');
 assert.equal(booking.diditSessionId,'old-session');
 assert.equal(await markDiditSessionCreationUnknown.handler(ctx,{bookingId:booking._id,claimId:'fixture-attempt'}),false,'Stale intent cannot initiate a provider creation');
 assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'later',previousSessionId:'old-session',protocolVersion:1})).kind,'unavailable');
 assert.equal(await releaseDiditSessionClaim.handler(ctx,{bookingId:booking._id,claimId:'fixture-attempt'}),true);
 assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'after-release',previousSessionId:'old-session',protocolVersion:1})).kind,'owner','A stale intent no longer blocks normal recovery after the old attempt is safely released');
 assert.equal(booking.diditRestartIntent,undefined);
 await releaseDiditSessionClaim.handler(ctx,{bookingId:booking._id,claimId:'after-release'});booking.diditRestartIntent=previous;
 booking.idVerifyStatus='manual_review';booking.diditEventId='old-event';
 await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'fixture-attempt',previousSessionId:'old-session',protocolVersion:1});
 booking.diditCreationUnknown=true;booking.diditCreationAttemptId='fixture-attempt';booking.diditSessionClaim=undefined;
 booking.idVerifyStatus='processing';booking.diditEventId='later-event';
 assert.equal(await setDiditSession.handler(ctx,{bookingId:booking._id,sessionId:'new-session',previousSessionId:'old-session',claimId:'fixture-attempt',recovered:true}),false,'Recovery cannot bind against a newer old-session decision');
 assert.equal(await releaseDiditSessionClaim.handler(ctx,{bookingId:booking._id,claimId:'fixture-attempt'}),false);
 assert.equal(booking.diditCreationUnknown,true,'A rejected recovery preserves uncertain provider creation evidence');
 booking.idVerifyStatus='manual_review';booking.diditEventId='old-event';
 const recovery=await claimDiditSessionSlot.handler(ctx,{bookingId:booking._id,claimId:'retry',previousSessionId:'old-session',protocolVersion:1});
 assert.equal(recovery.kind,'uncertain');assert.equal(recovery.attemptId,'fixture-attempt');
 assert.equal(await setDiditSession.handler(ctx,{bookingId:booking._id,sessionId:'new-session',previousSessionId:'old-session',claimId:'fixture-attempt',recovered:true}),true);
 assert.equal(booking.diditSessionId,'new-session');assert.equal(booking.idVerifyStatus,'processing');assert.equal(booking.diditRestartIntent,undefined);
 assert.equal(await setDiditResult.handler(ctx,{bookingId:booking._id,sessionId:'old-session',eventId:'stale',eventAt:now,status:'verified',providerStatus:'Approved'}),false,'A superseded session cannot approve this booking');
 const abandoned=h.put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:'Renter',status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',diditSessionId:'abandoned-session',diditEventId:'abandoned-event',diditEventAt:now-500,idVerifyStatus:'rejected',diditProviderStatus:'Abandoned',depositHoldAmount:0,lineItems:[{start,end:start+day,pickupTime:'10:00'}]});
 const abandonedArgs={...args,bookingId:abandoned._id,expectedSessionId:'abandoned-session',expectedEventId:'abandoned-event',expectedEventAt:now-500};
 assert.equal((await adminRequestDiditRestart.handler(ctx,abandonedArgs)).requested,true,'An abandoned terminal session can safely be restarted');
 for(const [index, providerStatus] of ['Expired','Abandoned'].entries()) {
  const owner=h.put('accounts',{email:`ended-${index}@example.invalid`,emailVerifiedAt:now-1000,name:'Renter'});
  const sessionId=`ended-session-${index}`, oldEvent=`provider-event-${index}`;
  const ended=h.put('bookings',{accountId:owner._id,accountAccessRequired:false,guestEmail:owner.email,agreementName:'Renter',status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',diditSessionId:sessionId,idVerifyStatus:'processing',depositHoldAmount:0,lineItems:[{start,end:start+day,pickupTime:'10:00'}]});
  assert.equal(await setDiditResult.handler(ctx,{bookingId:ended._id,sessionId,eventId:oldEvent,eventAt:now,status:'requires_input',providerStatus}),true);
  assert.equal(ended.idVerifyStatus,'requires_input');
  const request={...args,bookingId:ended._id,expectedSessionId:sessionId,expectedEventId:oldEvent,expectedEventAt:now};
  assert.equal((await adminRequestDiditRestart.handler(ctx,request)).requested,true,'An ended session stays restartable after normal provider synchronization');
  assert.equal(hasCurrentDiditRestartIntent(ended),true);
  if(index===1) {
   await h.db.patch(ended._id,{lineItems:[{start:start-10*day,end:start-9*day,pickupTime:'10:00'}]});
   await assert.rejects(adminRequestDiditRestart.handler(ctx,request),/cannot safely be restarted/);
   assert.equal((await claimDiditSessionSlot.handler(ctx,{bookingId:ended._id,claimId:'closed-window',previousSessionId:sessionId,protocolVersion:1})).kind,'unavailable','An existing restart request cannot reopen a closed rental');
   continue;
  }
  const fetchBefore=global.fetch;
  const fixtureConfig={DIDIT_API_KEY:'fixture-didit-api-key',DIDIT_WORKFLOW_ID:'fixture-workflow',DIDIT_WEBHOOK_SECRET:'fixture-signature',DIDIT_ENVIRONMENT:'sandbox',DIDIT_APPLICATION_ID:'fixture-app'};
  const envBefore=Object.keys(fixtureConfig).map(name=>[name,process.env[name]]);
  Object.assign(process.env,fixtureConfig);
  let newProviderStarts=0;
  global.fetch=async (_url,options={})=>{
   if(options.method==='POST') {newProviderStarts++;throw Error('must not create a replacement for a reopened review');}
   return new Response(JSON.stringify({session_id:sessionId,session_kind:'user',vendor_data:`dbc-booking-${ended._id}`,workflow_id:'fixture-workflow',contact_details:{email:owner.email},status:'In Review'}));
  };
  try {
   const actionCtx={...ctx,runQuery:(ref,parameters)=>{
    if(ref==='accounts._ownsRental')return true;
    if(ref==='bookings.verificationAccess')return bookingHandlers.verificationAccess.handler(ctx,parameters);
    throw Error(`Unexpected query: ${ref}`);
   },runMutation:(ref,parameters)=>{
    const handler=bookingHandlers[ref.split('.')[1]];
    if(!handler)throw Error(`Unexpected mutation: ${ref}`);
    return handler.handler(ctx,parameters);
   }};
   assert.deepEqual(await bookingSession.handler(actionCtx,{bookingId:ended._id,accountToken:'owned'}),{url:null,updated:true},'A provider transition back into human review is reconciled instead of replaced');
   assert.equal(newProviderStarts,0);
   assert.equal(ended.idVerifyStatus,'manual_review');
   assert.equal(hasCurrentDiditRestartIntent(ended),false);
  } finally {
   global.fetch=fetchBefore;
   for(const [name,value] of envBefore) {
    if(value===undefined)delete process.env[name];else process.env[name]=value;
   }
  }
 }
 for(const diditProviderStatus of ['Approved','Declined','In Progress','Not Started','Resubmitted','Awaiting User','Kyc Expired','unknown',undefined]){
  const blocked=h.put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:'Renter',status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',diditSessionId:`blocked-${String(diditProviderStatus)}`,diditEventId:'event',diditEventAt:now-400,idVerifyStatus:'manual_review',diditProviderStatus,depositHoldAmount:0,lineItems:[{start,end:start+day,pickupTime:'10:00'}]});
  await assert.rejects(adminRequestDiditRestart.handler(ctx,{...args,bookingId:blocked._id,expectedSessionId:blocked.diditSessionId,expectedEventId:blocked.diditEventId,expectedEventAt:blocked.diditEventAt}),/Only an expired or abandoned Didit session can be restarted/);
 }
 console.log('PASS admin restart intent: provider-state allowlist, ownership, replay, revision, dependent source, session preservation and uncertain-create fencing.');
})().catch(error=>{console.error(error);process.exitCode=1});

const assert=require('node:assert/strict');
const {load,put,db}=require('./lib/rentalTestHarness.cjs');
Object.assign(process.env,{DIDIT_API_KEY:'fixture',DIDIT_WORKFLOW_ID:'workflow-1',DIDIT_WEBHOOK_SECRET:'fixture',DIDIT_APPLICATION_ID:'app-1',DIDIT_ENVIRONMENT:'sandbox'});
const {retryRejected,adminResubmissionOptions}=load('convex/didit.ts');
const claims=load('convex/diditReviewClaims.ts');
const {DIDIT_DOCUMENT_EXPIRED,DIDIT_FAILURE_SUPPORT,DIDIT_RETRY_UNAVAILABLE,DIDIT_UNREADABLE_ID,customerDiditRetryAvailable,diditFailureReason}=load('shared/diditFailureReason.ts');
const {DIDIT_ADDRESS_DOCUMENT_EXPIRED,DIDIT_BOTH_DOCUMENTS_EXPIRED,diditExpiredDocumentNote,isDiditDocumentExpiredNote}=load('shared/diditFailureReason.ts');
(function testRenterRetryVisibility(){
 assert.equal(diditExpiredDocumentNote({poa_verifications:[{status:'Expired'}],id_verifications:[{status:'Approved'}]}),DIDIT_ADDRESS_DOCUMENT_EXPIRED);
 assert.equal(diditExpiredDocumentNote({poa_verifications:[{status:'Kyc Expired'}],id_verifications:[{status:'Expired'}]}),DIDIT_BOTH_DOCUMENTS_EXPIRED);
 assert.equal(diditExpiredDocumentNote({}),DIDIT_DOCUMENT_EXPIRED,'legacy or incomplete reports retain the existing fallback');
 assert(isDiditDocumentExpiredNote(DIDIT_DOCUMENT_EXPIRED) && isDiditDocumentExpiredNote(DIDIT_ADDRESS_DOCUMENT_EXPIRED) && isDiditDocumentExpiredNote(DIDIT_BOTH_DOCUMENTS_EXPIRED));
 assert(!isDiditDocumentExpiredNote(DIDIT_FAILURE_SUPPORT),'unrelated failure reasons cannot open the expiry retry');
 const {renterVerificationNote}=load('shared/verificationProgress.ts');
 assert.equal(renterVerificationNote(DIDIT_ADDRESS_DOCUMENT_EXPIRED,'requires_input'),DIDIT_ADDRESS_DOCUMENT_EXPIRED,'address expiry remains visible');
 assert.equal(renterVerificationNote(DIDIT_ADDRESS_DOCUMENT_EXPIRED,'verified'),null,'stale expiry is hidden after approval');
 assert.equal(diditFailureReason({decision_trace:{decided_by:'manual'}}),DIDIT_RETRY_UNAVAILABLE,'manual decisions explain that another attempt is unavailable');
 assert.equal(diditFailureReason({decision_trace:{decided_by:'unknown'}}),DIDIT_RETRY_UNAVAILABLE,'missing/unknown decision authority fails closed');
 assert.equal(customerDiditRetryAvailable('rejected',DIDIT_RETRY_UNAVAILABLE),false,'a non-automatic decline does not expose a retry button');
 assert.equal(customerDiditRetryAvailable('rejected',DIDIT_UNREADABLE_ID),true,'an automatic unreadable-ID result can be retried');
 assert.equal(customerDiditRetryAvailable('rejected',DIDIT_FAILURE_SUPPORT),true,'an automatic decline can be retried while retaining the support route');
 assert.equal(customerDiditRetryAvailable('rejected',null),false,'legacy declines without a provider-attested retry reason fail closed');
 assert.equal(customerDiditRetryAvailable('requires_input',DIDIT_DOCUMENT_EXPIRED),true,'an expired identity document gets a replacement path instead of a decline');
 const {verificationChecks}=load('shared/verificationProgress.ts');
 assert.equal(verificationChecks({id_verifications:[{status:'Kyc Expired'}]}).identity,'requires_input','Didit’s Kyc Expired status is shown as a document replacement need');
})();
(async()=>{
 const original=global.fetch;
 const account={_id:'account-1',email:'test@example.invalid'};
 const base={_id:'booking-1',accountId:account._id,guestEmail:account.email,status:'pending_verification',checkoutPaidAt:Date.now()-1000,verificationProvider:'didit',diditSessionId:'session-12345',idVerifyStatus:'rejected',diditEventId:'event-1',diditEventAt:123,securityPolicyVersion:'2026-11-setup-intent-v1',savedCardStatus:'saved',lineItems:[{start:Date.now()+7*86400000,pickupTime:'20:00'}]};
 let booking,report,preview,patches,calls,updateStatus,disconnectAfterApply,staleSetResult,reviewAudit;
 const reset=()=>{booking={...base};report={session_id:base.diditSessionId,session_kind:'user',vendor_data:'dbc-booking-booking-1',contact_details:{email:account.email},workflow_id:'workflow-1',status:'Declined',decision_trace:{decided_by:'automatic'},id_verifications:[{node_id:'ocr',status:'Declined'}],liveness_checks:[{node_id:'liveness',status:'Approved'}],face_matches:[{node_id:'face_match',status:'Declined'}],poa_verifications:[{node_id:'poa',status:'Approved'}],session_url:'https://verify.didit.me/session/session-12345'};preview={preview_token:'preview',recipient:account.email,requires_user_action:true,language:'en',will_be_sent:true,nodes_to_resubmit:[{node_id:'ocr',feature:'OCR'},{node_id:'face_match',feature:'FACE_MATCH'}]};patches=[];calls=[];updateStatus=200;disconnectAfterApply=false;staleSetResult=false;reviewAudit=undefined;};
 let lastMarker;
 const context={runQuery:async ref=>ref==='accounts._ownsRental'?true:booking,runMutation:async(ref,args)=>{calls.push({ref,args});if(ref==='diditReviewClaims.markRenterRetryUnknown'){lastMarker=args.auditMarker;booking.diditReviewClaim={...args,outcomeUnknown:true,decision:'renter-resubmit',startedAt:Date.now()};}if(ref==='diditReviewClaims.reconcileConfirmed')booking.diditReviewClaim=undefined;if(ref==='bookings.setDiditResult'){if(staleSetResult){booking.idVerifyStatus='requires_input';booking.diditEventId='newer-resubmission-event';return false;}booking.idVerifyStatus='requires_input';booking.diditEventId=args.eventId;}return true;}};
 const call=()=>retryRejected.handler(context,{bookingId:'booking-1',accountToken:'token'});
 let previewBody;global.fetch=async(url,opts={})=>{if(url.endsWith('/reviews/?limit=50'))return new Response(JSON.stringify({results:reviewAudit?.()??[]}));if(url.endsWith('/decision/'))return new Response(JSON.stringify(report));if(url.endsWith('/resubmission-preview/')){previewBody=JSON.parse(opts.body);return new Response(JSON.stringify(preview));}if(opts.method==='PATCH'){patches.push(JSON.parse(opts.body));if(updateStatus===200||disconnectAfterApply)report.status='Resubmitted';if(disconnectAfterApply)throw Error('connection reset after provider update');return new Response(JSON.stringify({session_id:report.session_id}),{status:updateStatus});}throw Error('Unexpected fetch')};
 try{
  reset();report.id_verifications=Array.from({length:21},(_,index)=>({node_id:`ocr-${index}`,status:'Declined'}));
  previewBody=undefined;await assert.rejects(call(),/no renter-actionable steps/i,'too many failed steps are rejected before provider preview');
  assert.equal(previewBody,undefined);assert.equal(patches.length,0,'a renter cannot dispatch an oversized resubmission');
  assert(!calls.some(item=>item.ref==='diditReviewClaims.markRenterRetryUnknown'),'no provider write fence is acquired when no update was sent');
  reset();let result=await call();assert.equal(result.url,report.session_url);assert.equal(patches.length,1);assert.equal(previewBody.new_status,undefined,'preview uses Didit’s documented request shape');assert.deepEqual(previewBody.nodes_to_resubmit,[{node_id:'ocr',feature:'OCR'},{node_id:'face_match',feature:'FACE_MATCH'}]);assert.deepEqual(patches[0].nodes_to_resubmit,preview.nodes_to_resubmit);assert.equal(patches[0].send_email,false,'Didit must not send a second resubmission email');assert.equal(patches[0].email_address,undefined);assert.equal(patches[0].email_preview_token,undefined);assert(!patches[0].nodes_to_resubmit.some(x=>x.node_id==='poa'),'approved address remains intact');assert(calls.some(x=>x.ref==='bookings.setDiditResult'),'the website reconciles the status and owns the renter email');assert(calls.some(x=>x.ref==='diditReviewClaims.release'));const marked=calls.find(x=>x.ref==='diditReviewClaims.markRenterRetryUnknown');assert(marked,'the provider update is durably fenced');assert(patches[0].comment.endsWith(`[DBC review ${marked.args.auditMarker}]`),'the provider audit binds the retry to its durable claim');assert.equal(calls.find(x=>x.ref==='diditReviewClaims.reconcileConfirmed').args.expectedMarker,marked.args.auditMarker,'only this acknowledged operation releases the claim');
  assert.deepEqual(calls.find(x=>x.ref==='bookings.setDiditResult').args.resubmissionFeatures,['identity','selfie'],'only the selected features become required');
  assert.deepEqual(calls.find(x=>x.ref==='bookings.setDiditResult').args.resubmissionApprovedFeatures,['address'],'an unrequested, provider-approved address stays approved');
  const normalProviderFetch=global.fetch;
  for(const providerNodes of [[{node_id:'poa',feature:'POA'}],[],[{node_id:'unknown',feature:'UNKNOWN'}]]) {
   reset();global.fetch=async (...args)=>{const response=await normalProviderFetch(...args);if(report.status==='Resubmitted'&&String(args[0]).endsWith('/decision/')){
    return new Response(JSON.stringify({...report,resubmit_info:{nodes_to_resubmit:providerNodes}}));}return response;};
   try {await assert.rejects(call(),error=>error.data?.code==='DIDIT_RETRY_RESULT_PENDING','a conflicting provider step list cannot be presented as the requested retry');
    assert(!calls.some(x=>x.ref==='bookings.setDiditResult'),'conflicting provider steps are not written as selected');
    assert.equal(patches.length,1,'an uncertain update is never repeated');
   } finally {global.fetch=normalProviderFetch;}
  }
  reset();global.fetch=async (...args)=>{const response=await normalProviderFetch(...args);if(report.status==='Resubmitted'&&String(args[0]).endsWith('/decision/')){
   return new Response(JSON.stringify({...report,resubmit_info:{nodes_to_resubmit:[{node_id:'ocr',feature:'OCR'},{node_id:'face_match',feature:'FACE_MATCH'}]}}));}return response;};
  try {assert.equal((await call()).url,report.session_url,'matching provider steps can be resumed');}finally{global.fetch=normalProviderFetch;}
  assert.deepEqual(calls.find(item=>item.ref==='bookings.setDiditResult').args.renterOwnerCheck,{accountId:account._id,email:account.email},'the actual status mutation rechecks the original rental owner after provider I/O');
  for(const change of ['manual_review','rejected','returned','closing']){
   reset();let ownerChecks=0;
   const raceContext={...context,runQuery:async ref=>{
    if(ref==='accounts._ownsRental'){
     if(++ownerChecks===2){
      if(change==='closing')booking.noHandoverClosurePending=true;
      else if(change==='returned')booking.status=change;
      else booking.idVerifyStatus=change;
     }
     return true;
    }
    return booking;
   }};
   await assert.rejects(retryRejected.handler(raceContext,{bookingId:'booking-1',accountToken:'token'}),change==='closing'?/closing without handover/i:/rental changed/i,`${change} during final ownership check withholds the retry link`);
   assert.equal(ownerChecks,2);
  }
  reset();report.id_verifications=[{node_id:'ocr',status:'Approved'}];report.face_matches=[{node_id:'face_match',status:'Approved'}];report.poa_verifications=[{node_id:'poa',status:'Declined'}];preview.nodes_to_resubmit=[{node_id:'poa',feature:'PROOF_OF_ADDRESS'}];result=await call();assert.equal(result.url,report.session_url,'an explicitly requested proof-of-address step can be retried by its renter');assert.deepEqual(patches.at(-1).nodes_to_resubmit,[{node_id:'poa',feature:'POA'}],'the write uses Didit’s documented POA feature alias');
  reset();booking.idVerifyStatus='manual_review';report.status='In Review';report.id_verifications=[{node_id:'ocr',status:'Approved'}];report.face_matches=[{node_id:'face_match',status:'Approved'}];report.poa_verifications=[{node_id:'poa',status:'In Review'}];const adminOptions=await adminResubmissionOptions.handler(context,{token:'admin-token',bookingId:'booking-1',expectedSessionId:report.session_id});assert.deepEqual(adminOptions,[{node_id:'poa',feature:'POA',label:'proof of address'}],'admin can offer the provider-requested address document retry');
  reset();preview.nodes_to_resubmit.push({node_id:'poa',feature:'PROOF_OF_ADDRESS'});await assert.rejects(call(),/renter-actionable/);assert.equal(patches.length,0,'a provider preview cannot reset an approved step');
  reset();preview.recipient='other@example.invalid';await assert.rejects(call(),/renter-actionable/);assert.equal(patches.length,0,'preview recipient must match the renter');
  reset();preview.requires_user_action=false;await assert.rejects(call(),/renter-actionable/);assert.equal(patches.length,0,'backend-only provider checks are never sent through the renter retry flow');
  reset();report.decision_trace.decided_by='manual';await assert.rejects(call(),/team.s review/);assert.equal(patches.length,0,'a manual decline is not automatically overturned');
  for(const risk of ['BLOCKLIST_MATCH','DOCUMENT_MANIPULATED','FRAUD_SUSPECTED']) {
   reset();previewBody=undefined;report.id_verifications[0].warnings=[{risk}];
   await assert.rejects(call(),/team.s review/,`${risk} cannot be bypassed by a direct retry call`);
   assert.equal(previewBody,undefined,'the flagged decision cannot reach provider retry preview');assert.equal(patches.length,0,'the flagged decision cannot trigger a provider update');
   assert(!calls.some(item=>item.ref==='diditReviewClaims.markRenterRetryUnknown'),'blocked retries do not acquire an uncertain provider-write fence');
  }
  reset();previewBody=undefined;report.decision_trace.status_warnings=[{risk:'DOCUMENT_MANIPULATED',log_type:'error'}];
  await assert.rejects(call(),/team.s review/,'A decision trace can carry the only provider restriction');
  assert.equal(previewBody,undefined,'The restricted result cannot reach a resubmission preview');
  assert.equal(patches.length,0,'The restricted result cannot trigger an update');
  reset();booking.idVerifyStatus='requires_input';booking.verificationNote=DIDIT_DOCUMENT_EXPIRED;report.status='Kyc Expired';report.id_verifications=[{node_id:'expired-ocr',status:'Kyc Expired'}];preview.nodes_to_resubmit=[{node_id:'expired-ocr',feature:'OCR'}];const expiredIdResult=await call();assert.equal(expiredIdResult.url,report.session_url,'an expired identity document can enter Didit’s explicit resubmission flow');assert.deepEqual(patches.at(-1).nodes_to_resubmit,preview.nodes_to_resubmit);assert(calls.some(x=>x.ref==='bookings.setDiditResult'),'the website reconciles the expired-document replacement request');
  reset();booking.idVerifyStatus='requires_input';booking.verificationNote=DIDIT_DOCUMENT_EXPIRED;report.status='Kyc Expired';report.id_verifications=[{node_id:'expired-ocr',status:'Expired'}];report.poa_verifications=[{node_id:'expired-poa',status:'Expired'}];preview.nodes_to_resubmit=[{node_id:'expired-ocr',feature:'OCR'},{node_id:'expired-poa',feature:'PROOF_OF_ADDRESS'}];const mixedExpiry=await call();assert.equal(mixedExpiry.url,report.session_url,'expired feature rows can be replaced when the session is Kyc Expired');assert.deepEqual(patches.at(-1).nodes_to_resubmit,[{node_id:'expired-ocr',feature:'OCR'},{node_id:'expired-poa',feature:'POA'}],'only the explicitly expired documents are reopened');
  reset();booking.idVerifyStatus='requires_input';booking.verificationNote=DIDIT_ADDRESS_DOCUMENT_EXPIRED;report.status='Kyc Expired';report.id_verifications=[{node_id:'ocr',status:'Approved'}];report.poa_verifications=[{node_id:'expired-poa',status:'Expired'}];preview.nodes_to_resubmit=[{node_id:'expired-poa',feature:'PROOF_OF_ADDRESS'}];const addressExpiry=await call();assert.equal(addressExpiry.url,report.session_url,'address-only expiry can continue without repeating ID');assert.deepEqual(patches.at(-1).nodes_to_resubmit,[{node_id:'expired-poa',feature:'POA'}]);
  reset();updateStatus=400;await assert.rejects(call(),/could not be reopened/);
  assert.equal(calls.find(x=>x.ref==='diditReviewClaims.release')?.args.rejectedWrite.providerStatus,'Declined','a definitive rejection releases only after an unchanged provider read');
  assert.equal(calls.find(x=>x.ref==='diditReviewClaims.release')?.args.rejectedWrite.marker,lastMarker);
  reset();updateStatus=409;await assert.rejects(call(),/changed/);assert(!calls.some(x=>x.ref==='bookings.setDiditResult'),'a provider compare-and-set conflict cannot sync a new result');
  assert(!calls.some(x=>x.ref==='diditReviewClaims.release'&&x.args.rejectedWrite),'a conflict cannot release the uncertain write fence');
  reset();staleSetResult=true;await assert.rejects(call(),/changed/,'a stale resubmission response cannot succeed merely because another event already left the booking in requires-input');assert.equal(calls.find(x=>x.ref==='bookings.setDiditResult').args.requireApplied,true,'retry reconciliation uses the shared event fence as a compare-and-set');assert.equal(booking.diditEventId,'newer-resubmission-event');assert(calls.some(x=>x.ref==='diditReviewClaims.release'),'a stale retry releases its lease');
  for(const change of ['account','email','blocked','session-revoked','newer-event']) {
   reset();let owns=true;
   const changedContext={...context,runQuery:async ref=>ref==='accounts._ownsRental'?owns:booking,runMutation:async(ref,args)=>{
    const value=await context.runMutation(ref,args);
    if(ref==='diditReviewClaims.reconcileConfirmed'){
     if(change==='account')booking.accountId='different-account';
     if(change==='email')booking.guestEmail='different@example.invalid';
     if(change==='blocked')booking.verificationOwnerAllowed=false;
     if(change==='session-revoked')owns=false;
     if(change==='newer-event')booking.diditEventId='newer-resubmission-event';
    }
    return value;
   }};
   await assert.rejects(retryRejected.handler(changedContext,{bookingId:'booking-1',accountToken:'token'}),/changed/,`${change} after provider confirmation must withhold the hosted link`);
   assert(calls.some(item=>item.ref==='diditReviewClaims.reconcileConfirmed'),'the acknowledged provider change is reconciled before withholding the URL');
  }
  reset();disconnectAfterApply=true;await assert.rejects(call(),error=>error.data?.code==='DIDIT_RETRY_RESULT_PENDING'&&/request itself is unconfirmed/.test(error.data.message),'a provider status alone cannot attribute an uncertain retry to this request');assert(calls.some(x=>x.ref==='bookings.setDiditResult'),'a confirmed provider resubmission is synchronized after the connection drops');assert(!calls.some(x=>x.ref==='diditReviewClaims.reconcileConfirmed'),'an uncertain retry stays locked until provider audit confirms this request');
  for(const auditMatches of [false,true]) {
   reset();disconnectAfterApply=true;
   reviewAudit=()=>[{activity_type:'STATUS_UPDATED',actor_type:'API_KEY',new_status:'Resubmitted',
    comment:auditMatches?patches[0].comment:'Wrong operation\n[DBC review '+ 'f'.repeat(32)+']',created_at:new Date().toISOString()}];
   if(auditMatches){
    assert.equal((await call()).url,report.session_url,'the exact Didit audit recovers the hosted link on the original retry');
    assert.equal(calls.find(x=>x.ref==='diditReviewClaims.reconcileConfirmed').args.expectedMarker,lastMarker);
   }else{
    await assert.rejects(call(),/request itself is unconfirmed/,'a different audit does not prove that the renter retry was applied');
    assert(!calls.some(x=>x.ref==='diditReviewClaims.reconcileConfirmed'));
   }
   assert.equal(patches.length,1,'a lost provider acknowledgement never repeats the PATCH');
  }
  reset();let noOwner={...context,runQuery:async ref=>ref==='accounts._ownsRental'?false:booking};await assert.rejects(retryRejected.handler(noOwner,{bookingId:'booking-1',accountToken:'bad'}),/Sign in/);assert.equal(calls.length,0,'foreign account cannot claim or contact the provider');
  put('accounts',account);
  const b=put('bookings',{...base,_id:'claim-test',diditRetryWindowAt:undefined,diditRetryAttempts:undefined});
  let args={bookingId:b._id,sessionId:b.diditSessionId,requestId:'request-1',expectedEventId:b.diditEventId,expectedEventAt:b.diditEventAt,expectedAccountId:b.accountId,expectedEmail:b.guestEmail,expectedIdVerifyStatus:'rejected'};
  for(let i=0;i<5;i++){
    const requestId='preparation-'+i;
    await claims.claimRenterRetry.handler({db},{...args,requestId});
    await claims.release.handler({db},{bookingId:b._id,sessionId:b.diditSessionId,requestId});
  }
  assert.equal(b.diditRetryAttempts,undefined,'Failed preparation does not consume retries');
  for(let i=0;i<3;i++){
    const requestId='request-'+i;
    await claims.claimRenterRetry.handler({db},{...args,requestId});
    await assert.rejects(claims.claimRenterRetry.handler({db},{...args,requestId:'competing'}),/already in progress/);
    await claims.markRenterRetryUnknown.handler({db},{...args,requestId,auditMarker:'a'.repeat(32)});
    assert.equal(b.diditRetryAttempts,i+1,'Only a dispatch fence consumes a retry');
    await claims.release.handler({db},{bookingId:b._id,sessionId:b.diditSessionId,requestId});
    assert(b.diditReviewClaim.outcomeUnknown,'An uncertain dispatch remains fenced');
    await db.patch(b._id,{diditReviewClaim:undefined});
  }
  await assert.rejects(claims.claimRenterRetry.handler({db},{...args,requestId:'request-4'}),error=>error.data?.code==='DIDIT_RETRY_LIMIT'&&/contact the team/i.test(error.data.message),'The retry limit is surfaced for a renter-specific recovery action');
  // Isolate the subsequent fixtures from the completed test rental.
  await db.patch(b._id,{status:'returned'}); await db.patch(account._id,{activeDiditVerification:undefined});
  const expiredClaim=put('bookings',{...base,_id:'expired-id-claim',idVerifyStatus:'requires_input',verificationNote:DIDIT_DOCUMENT_EXPIRED,diditRetryWindowAt:undefined,diditRetryAttempts:undefined});
  await claims.claimRenterRetry.handler({db},{...args,bookingId:expiredClaim._id,sessionId:expiredClaim.diditSessionId,expectedIdVerifyStatus:'requires_input'});
  await claims.release.handler({db},{bookingId:expiredClaim._id,sessionId:expiredClaim.diditSessionId,requestId:args.requestId});
  await assert.rejects(claims.claimRenterRetry.handler({db},{...args,bookingId:expiredClaim._id,sessionId:expiredClaim.diditSessionId,expectedIdVerifyStatus:'rejected'}),/changed/,'a stale retry claim cannot cross the verification-state boundary');
  const durable=put('bookings',{...base,_id:'durable-retry',diditRetryWindowAt:undefined,diditRetryAttempts:undefined});
  const durableArgs={...args,bookingId:durable._id,sessionId:durable.diditSessionId,requestId:'durable-request'};
  await claims.claimRenterRetry.handler({db},durableArgs);
  const marker='a'.repeat(32);
  await assert.rejects(claims.markRenterRetryUnknown.handler({db},{...durableArgs,expectedEventId:'stale',auditMarker:marker}),/changed/,'a newer event cannot be overwritten by a stale retry');
  durable.status='returned';
  await assert.rejects(claims.markRenterRetryUnknown.handler({db},{...durableArgs,auditMarker:marker}),/changed/,'a closed rental cannot send a retry after the lease was acquired');
  durable.status='pending_verification';const accountRow=await db.get(account._id);accountRow.blockedAt=Date.now();
  await assert.rejects(claims.markRenterRetryUnknown.handler({db},{...durableArgs,auditMarker:marker}),/account is unavailable/,'an account blocked while the provider preview runs cannot send a retry');
  accountRow.blockedAt=undefined;
  await claims.markRenterRetryUnknown.handler({db},{...durableArgs,auditMarker:marker});
  await claims.release.handler({db},durableArgs);
  assert.equal(durable.diditReviewClaim.outcomeUnknown,true,'cleanup cannot unlock a retry that may still arrive at Didit');
  await assert.rejects(claims.claimRenterRetry.handler({db},{...durableArgs,requestId:'another-request'}),/already in progress/);
  durable.idVerifyStatus='requires_input';durable.diditProviderStatus='Resubmitted';
  assert.equal(await claims.reconcileConfirmed.handler({db},{bookingId:durable._id,sessionId:durable.diditSessionId,providerStatus:'Resubmitted',expectedMarker:'b'.repeat(32)}),false,'a different request cannot release the durable retry');
  assert.equal(await claims.reconcileConfirmed.handler({db},{bookingId:durable._id,sessionId:durable.diditSessionId,providerStatus:'Resubmitted',expectedMarker:marker}),true,'matching acknowledged retry and synced website state release its lock');
  // Account-linked paid bookings without account access still share one Didit
  // verification lane. Legacy parallel sessions must block both the initial
  // claim and the later outbound-write fence if they appear after the claim.
  const parallelAccount=put('accounts',{_id:'parallel-account',email:'parallel@example.invalid'});
  const retryBase={...base,accountId:parallelAccount._id,guestEmail:parallelAccount.email,accountAccessRequired:false,
   status:'pending_verification',checkoutPaidAt:Date.now()-1000,idVerifyStatus:'rejected',diditReviewClaim:undefined,
   diditRetryWindowAt:undefined,diditRetryAttempts:undefined,cancellationDecision:undefined,returnDecision:undefined,
   idVerificationSource:undefined,diditManualDecisionAt:undefined,verificationReuseBlockedSessionId:undefined};
  const retryTarget=put('bookings',{...retryBase,_id:'parallel-retry-target',diditSessionId:'parallel-target-session'});
  put('bookings',{...retryBase,_id:'parallel-retry-sibling',diditSessionId:'parallel-sibling-session',idVerifyStatus:'rejected',
   diditReviewClaim:{requestId:'sibling-retry',sessionId:'parallel-sibling-session',decision:'renter-resubmit',startedAt:Date.now(),outcomeUnknown:true,auditMarker:'d'.repeat(32)}});
  const parallelArgs={bookingId:retryTarget._id,sessionId:retryTarget.diditSessionId,requestId:'parallel-blocked',
   expectedEventId:retryTarget.diditEventId??null,expectedEventAt:retryTarget.diditEventAt??null,
   expectedAccountId:parallelAccount._id,expectedEmail:parallelAccount.email,expectedIdVerifyStatus:'rejected'};
  await assert.rejects(claims.claimRenterRetry.handler({db},parallelArgs),/another rental.s verification is already in progress/i,
   'a member rental cannot claim a retry while another account-linked paid rental has an active Didit session');
  assert.equal(retryTarget.diditReviewClaim,undefined,'the blocked parallel claim writes no lease');

  const raceAccount=put('accounts',{_id:'retry-race-account',email:'retry-race@example.invalid'});
  const raceTarget=put('bookings',{...retryBase,_id:'retry-race-target',accountId:raceAccount._id,guestEmail:raceAccount.email,
   diditSessionId:'retry-race-target-session'});
  const raceArgs={bookingId:raceTarget._id,sessionId:raceTarget.diditSessionId,requestId:'retry-race-request',
   expectedEventId:raceTarget.diditEventId??null,expectedEventAt:raceTarget.diditEventAt??null,
   expectedAccountId:raceAccount._id,expectedEmail:raceAccount.email,expectedIdVerifyStatus:'rejected'};
  await claims.claimRenterRetry.handler({db},raceArgs);
  const raceMarker='c'.repeat(32);
  put('bookings',{...retryBase,_id:'retry-race-sibling',accountId:raceAccount._id,guestEmail:raceAccount.email,
   diditSessionId:'retry-race-sibling-session',idVerifyStatus:'rejected',
   diditReviewClaim:{requestId:'race-sibling-retry',sessionId:'retry-race-sibling-session',decision:'renter-resubmit',startedAt:Date.now(),outcomeUnknown:true,auditMarker:'e'.repeat(32)}});
  await assert.rejects(claims.markRenterRetryUnknown.handler({db},{...raceArgs,auditMarker:raceMarker}),
   /another rental.s verification is already in progress/i,
   'a parallel paid booking added after claim blocks the outbound provider-write fence');
  assert.equal(raceTarget.diditReviewClaim.outcomeUnknown,undefined,'the failed outbound fence stays safely retryable');
  assert.equal(raceAccount.activeDiditVerification,undefined,'the failed outbound fence does not steal the account verification pointer');
  console.log('PASS renter retry: ownership, provider receipt, selected-step preservation, race and attempt bounds. Synthetic fixtures; no customer messages.');
 }finally{global.fetch=original;}
})().catch(e=>{console.error(e);process.exitCode=1});

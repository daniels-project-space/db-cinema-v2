const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const {load,db,put,tables,setMock}=require('./lib/rentalTestHarness.cjs');
const { WebPushError }=require('web-push');
let failure=0,acceptThenLose=false,preflightFailure=false,beforeDispatch;const sent=[],attempts=[];
setMock('web-push',{default:{WebPushError,generateRequestDetails:()=>{if(preflightFailure)throw Error('private configuration must never appear in error');return{};},sendNotification:async(s,payload,options)=>{
 const accepted={endpoint:s.endpoint,payload:JSON.parse(payload),topic:options.topic};
 attempts.push({payload:accepted.payload,topic:accepted.topic});
 if(acceptThenLose){sent.push(accepted);throw Error('private accepted socket error must never appear in error');}
 if(failure)throw typeof failure==='number'?new WebPushError('private endpoint/body must never appear in error',failure,{},'provider body',s.endpoint):failure;
 sent.push(accepted);
}}});
const notifications=load('convex/renterNotifications.ts'),delivery=load('convex/renterPushDelivery.ts'),accounts=load('convex/accounts.ts');
const requests=load('convex/rentalRequests.ts');
const {postRentalMessage}=load('convex/lib/rentalChat.ts'),{queueRenterNotification,renterPushKeys,renterPushNotice,RENTER_PUSH_NOTICES}=load('convex/lib/renterPush.ts');
const prior=Object.fromEntries(['RENTER_PUSH_PUBLIC_KEY','RENTER_PUSH_PRIVATE_KEY','ADMIN_PUSH_PUBLIC_KEY','ADMIN_PUSH_PRIVATE_KEY'].map(k=>[k,process.env[k]]));
process.env.RENTER_PUSH_PUBLIC_KEY='fixture-public';process.env.RENTER_PUSH_PRIVATE_KEY='fixture-private';
const scheduled=[];let serial=Promise.resolve();const ctx={db,scheduler:{runAfter:async(...a)=>scheduled.push(a)},runMutation:(ref,a)=>{const operation=serial.then(async()=>{if(ref==='renterNotifications.beginDispatch'&&beforeDispatch){const run=beforeDispatch;beforeDispatch=undefined;await run();}return notifications[ref.split('.')[1]].handler(ctx,a);});serial=operation.catch(()=>{});return operation;},runQuery:(ref,a)=>notifications[ref.split('.')[1]].handler(ctx,a)};
const a=put('accounts',{email:'a@fixture.invalid'}),b=put('accounts',{email:'b@fixture.invalid'});
const session=put('sessions',{accountId:a._id,token:'a-token',expiresAt:Date.now()+3600000});const bSession=put('sessions',{accountId:b._id,token:'b-token',expiresAt:Date.now()+3600000});
const rental=put('bookings',{accountId:a._id,guestEmail:a.email,status:'confirmed',paidConfirmedAt:Date.now()-10000,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-10000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{start:Date.now()+86400000,end:Date.now()+2*86400000,pickupTime:'10:00',returnTime:'10:00'}]});
const subscription={deviceId:'fixture-device',endpoint:'https://fcm.googleapis.com/fcm/send/fixture',p256dh:crypto.randomBytes(65).toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')};
async function message(sender='owner',bookingId=rental._id,meta){if(meta?.kind==='rental_chat_reminder'&&['pickup','return'].includes(meta.reminderKind)&&!meta.legacyFixture)meta={reminderLines:[],...meta};if(meta?.kind==='verification_update'){const booking=await db.get(bookingId);if(!booking.verificationEvidenceRevision)await db.patch(bookingId,{verificationEvidenceRevision:1});meta={verificationRevision:booking.verificationEvidenceRevision,...meta};}await postRentalMessage(ctx,{accountId:a._id,bookingId,sender,text:'Private customer document and charge details',meta});return tables.get('renter_push_deliveries')?.at(-1);}
async function enable(){await notifications.subscribe.handler(ctx,{token:'a-token',...subscription});}
async function scheduledReminder(kind,id,setClock){
 const handlers=load('convex/rentalChatReminders.ts'),{rentalChatReminderPlan}=load('shared/rentalChatReminders.ts');
 const day=Date.UTC(2030,4,1),target=put('bookings',{...rental,_id:id,status:kind==='pickup'?'confirmed':'active',pickedUpAt:kind==='pickup'?undefined:day-86400000,lineItems:[{listingId:'fixture-camera',title:'Camera',qty:1,lineInstanceId:'camera-line',start:day,end:day+86400000,pickupTime:'10:00',returnTime:'18:00'}]});
 const event=rentalChatReminderPlan(target).find(value=>value.kind===kind);setClock(event.dueAt-1000);
 await db.patch(target._id,{paidConfirmedAt:Date.now()-10000,idVerifiedAt:Date.now()-10000});await db.patch(a._id,{emailVerifiedAt:Date.now()-10000});await db.patch(session._id,{expiresAt:event.dueAt+86400000});
 await handlers.scheduleRentalChatReminders(ctx,target);const row=(tables.get('rental_chat_reminders')??[]).find(value=>value.bookingId===target._id&&value.kind===kind);setClock(event.dueAt);await handlers.deliver.handler(ctx,{reminderId:row._id});assert.equal(row.state,'sent');
 const notice=(tables.get('renter_notifications')??[]).find(value=>value.messageId===row.messageId),push=(tables.get('renter_push_deliveries')??[]).find(value=>value.notificationId===notice._id);assert(push);return {target,event,row,notice,push};
}
(async()=>{
 const schemaNotices=load('convex/schema.ts').default.tables.renter_notifications.validator.json.value.notice.fieldType.value.map(entry=>entry.value);
 assert.deepEqual(schemaNotices,Array.from(RENTER_PUSH_NOTICES),'The deployed schema accepts every emitted renter notice, including declined verification');
 const manifest=JSON.parse(fs.readFileSync('public/account.webmanifest','utf8'));assert.equal(manifest.start_url,'/account#chat');assert.equal(manifest.scope,'/account');
 await assert.rejects(notifications.device.handler(ctx,{token:'bad',deviceId:subscription.deviceId}));
 await enable();
 assert.equal((await notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,endpoint:subscription.endpoint})).endpointMatches,true,'Only the current browser endpoint matches its saved device');
 const savedSubscription=tables.get('renter_push_subscriptions')[0];await db.patch(savedSubscription._id,{sessionId:bSession._id});
 assert.equal((await notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId})).enabled,false,'A subscription bound to another account session cannot appear enabled when delivery would skip it');
 const staleDevice={...subscription,deviceId:'mismatched-session-device',endpoint:'https://fcm.googleapis.com/fcm/send/mismatched-session'};
 const mismatched=put('renter_push_subscriptions',{...staleDevice,accountId:b._id,sessionId:session._id,enabled:true,updatedAt:1,createdAt:1});
 await notifications.subscribe.handler(ctx,{token:'a-token',...staleDevice});
 assert.equal(mismatched.accountId,a._id,'A session bound to the wrong account does not lock a device that could not receive its previous owner’s notifications');
 assert.equal(mismatched.sessionId,session._id,'The recovered device is bound to the current account session');
 await db.delete(mismatched._id);
 await db.patch(savedSubscription._id,{sessionId:session._id});
 assert.equal((await notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,endpoint:'https://fcm.googleapis.com/fcm/send/replaced'})).endpointMatches,false,'A replacement subscription is not reported as connected');
 assert.equal((await notifications.device.handler(ctx,{token:'b-token',deviceId:subscription.deviceId,endpoint:subscription.endpoint})).endpointMatches,false,'Another account cannot inspect or match the saved endpoint');
 await assert.rejects(notifications.subscribe.handler(ctx,{token:'a-token',...subscription,endpoint:'https://localhost/private'}));
 await enable();await enable();assert.equal(tables.get('renter_push_subscriptions').length,1);
 assert.equal((await notifications.device.handler(ctx,{token:'b-token',deviceId:subscription.deviceId})).enabled,false);
 await assert.rejects(notifications.subscribe.handler(ctx,{token:'b-token',...subscription}),/previous account/);
 await notifications.disable.handler(ctx,{token:'b-token',deviceId:subscription.deviceId});assert.equal(tables.get('renter_push_subscriptions')[0].enabled,true);
 await assert.rejects(notifications.preferences.handler(ctx,{token:'b-token',deviceId:subscription.deviceId,messagesEnabled:false,bookingEnabled:false}));
 const first=await message();await Promise.all([delivery.deliver.handler(ctx,{deliveryId:first._id}),delivery.deliver.handler(ctx,{deliveryId:first._id})]);assert.equal(sent.length,1);assert.equal(first.status,'sent');assert.equal(sent[0].payload.url,`/account?rental=${rental._id}#chat`);assert.match(sent[0].payload.tag,/^dbc-renter-[A-Za-z0-9_-]{32}$/);assert.ok(!sent[0].payload.tag.includes(String(rental._id)));assert.ok(!JSON.stringify(sent[0]).includes('Private customer'));
 const replayDelivery=await message(),versionBeforeReplay=savedSubscription.updatedAt;await enable();assert.equal(savedSubscription.updatedAt,versionBeforeReplay,'an identical account, session and browser registration is a no-op');const beforeReplay=sent.length;await delivery.deliver.handler(ctx,{deliveryId:replayDelivery._id});assert.equal(replayDelivery.status,'sent');assert.equal(sent.length,beforeReplay+1,'identical registration does not discard a queued renter notification');
 const previousSessionDelivery=await message();put('sessions',{accountId:a._id,token:'a-new-token',expiresAt:Date.now()+3600000});await notifications.subscribe.handler(ctx,{token:'a-new-token',...subscription});const beforeSessionChange=sent.length;await delivery.deliver.handler(ctx,{deliveryId:previousSessionDelivery._id});assert.equal(previousSessionDelivery.status,'skipped');assert.equal(sent.length,beforeSessionChange,'a changed session fences older queued notifications');await enable();
 assert.equal(renterPushNotice('owner',rental._id), 'chat_message');
 assert.equal(renterPushNotice('system',undefined), 'support_reply');
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'verified'}), 'verification_approved');
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'expires'}), 'verification_action');
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'unknown'}), 'verification_action');
 {
  const before={...rental};const future=Date.now()+100*86400000;
  await db.patch(rental._id,{status:'pending_verification',lineItems:[{start:future,pickupTime:'10:00'}]});
  const expiry=await message('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'expires'});
  assert.equal(tables.get('renter_notifications').at(-1).notice,'verification_action');
  await delivery.deliver.handler(ctx,{deliveryId:expiry._id});assert.equal(expiry.status,'sent','Pickup expiry sends an action notice, not an approval');
  const stale=await message('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'expires'});
  await db.patch(rental._id,{status:'confirmed'});await delivery.deliver.handler(ctx,{deliveryId:stale._id});assert.equal(stale.status,'skipped','A delayed pickup warning is suppressed after confirmation');
  await db.patch(rental._id,before);
  await db.patch(rental._id,{status:'pending_verification',idVerifiedAt:Date.now()-60*86400000,lineItems:[{start:Date.now()+86400000,pickupTime:'10:00'}]});
  const changedPickup=await message('system',rental._id,{kind:'verification_update',status:'verified'});
  await db.patch(rental._id,{lineItems:[{start:Date.now()+40*86400000,pickupTime:'10:00'}]});
  await delivery.deliver.handler(ctx,{deliveryId:changedPickup._id});assert.equal(changedPickup.status,'skipped','A pickup moved beyond verification expiry suppresses a previously queued approval');
  const resolvedWarning=await message('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'expires'});
  await db.patch(rental._id,{lineItems:[{start:Date.now()+86400000,pickupTime:'10:00'}]});
  await delivery.deliver.handler(ctx,{deliveryId:resolvedWarning._id});assert.equal(resolvedWarning.status,'skipped','A pickup moved back into coverage suppresses the obsolete warning');
  await db.patch(rental._id,before);
 }
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'manual_review'}), 'verification_review');
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'requires_input'}), 'verification_action');
 await db.patch(rental._id,{idVerifyStatus:'requires_input',verificationEvidenceRevision:10});
 const oldInput=await message('system',rental._id,{kind:'verification_update',status:'requires_input'});
 await db.patch(rental._id,{verificationEvidenceRevision:11});
 const currentInput=await message('system',rental._id,{kind:'verification_update',status:'requires_input'});
 await delivery.deliver.handler(ctx,{deliveryId:oldInput._id});assert.equal(oldInput.status,'skipped','a changed required document supersedes the earlier queued push even if the status is unchanged');
 await delivery.deliver.handler(ctx,{deliveryId:currentInput._id});assert.equal(currentInput.status,'sent','the current document request still delivers');
 await db.patch(rental._id,{verificationEvidenceRevision:12});
 const equivalentInput=await message('system',rental._id,{kind:'verification_update',status:'requires_input'});
 await db.patch(rental._id,{verificationEvidenceRevision:13});
 await load('convex/lib/verificationReuse.ts').verificationUpdateMessage(ctx,rental._id,'requires_input','requires_input',rental.verificationChecks,12);
 await delivery.deliver.handler(ctx,{deliveryId:equivalentInput._id});assert.equal(equivalentInput.status,'sent','an equivalent event carries the current request and does not suppress its pending push');
 const earlierCycle=await message('system',rental._id,{kind:'verification_update',status:'requires_input'});
 await db.patch(rental._id,{idVerifyStatus:'processing',verificationEvidenceRevision:14});
 await db.patch(rental._id,{idVerifyStatus:'requires_input',verificationEvidenceRevision:15});
 await delivery.deliver.handler(ctx,{deliveryId:earlierCycle._id});assert.equal(earlierCycle.status,'skipped','a later return to the same status cannot revive a prior request push');
 assert.equal(renterPushNotice('system',rental._id,{kind:'verification_update',status:'rejected'}), 'verification_declined','A declined check must not imply that verification can simply continue');
 await db.patch(rental._id,{idVerifyStatus:'rejected'});const rejected=await message('system',rental._id,{kind:'verification_update',status:'rejected'});assert.equal(tables.get('renter_notifications').at(-1).notice,'verification_declined');await delivery.deliver.handler(ctx,{deliveryId:rejected._id});assert.equal(sent.at(-1).payload.notice,'verification_declined');
 const staleRejected=await message('system',rental._id,{kind:'verification_update',status:'rejected'});await db.patch(rental._id,{idVerifyStatus:'verified'});const sentBeforeStale=sent.length;await delivery.deliver.handler(ctx,{deliveryId:staleRejected._id});assert.equal(staleRejected.status,'skipped','A delayed rejection cannot overwrite a newer approval');assert.equal(sent.length,sentBeforeStale);
 const staleApproval=await message('system',rental._id,{kind:'verification_update',status:'verified'});await db.patch(rental._id,{idVerifyStatus:'requires_input'});await delivery.deliver.handler(ctx,{deliveryId:staleApproval._id});assert.equal(staleApproval.status,'skipped','A delayed approval cannot hide a newer request for documents');await db.patch(rental._id,{idVerifyStatus:'verified'});
 assert.equal(renterPushNotice('system',rental._id,{kind:'delivery_quote'}), 'delivery_quote');
 assert.equal(renterPushNotice('system',rental._id,{kind:'extension_payment'}), 'extension_payment');
 assert.equal(renterPushNotice('system',rental._id,{kind:'rental_item_swap'}), 'kit_change');
 assert.equal(renterPushNotice('system',rental._id,{kind:'active_exchange_estimate'}), 'kit_change', 'An active-exchange estimate is identifiable without implying it is confirmed');
 assert.equal(renterPushNotice('system',rental._id,{type:'rental_item_swap'}), 'kit_change');
 assert.equal(renterPushNotice('system',rental._id,{kind:'rental_price_proposal'}), 'rental_price');
 assert.equal(renterPushNotice('system',rental._id,{type:'rental_price_proposal'}), 'rental_price');
 assert.equal(renterPushNotice('system',rental._id,{kind:'full_credit_offer'}), 'credit_offer');
 assert.equal(renterPushNotice('system',rental._id,{kind:'paylink'}), 'payment_link');
 assert.equal(renterPushNotice('system',rental._id,{type:'rental_change_decision'}), 'rental_update','Completed/declined request decisions do not falsely claim renter action is needed');
 {
  const requestBooking=put('bookings',{...rental,_id:'request-push-booking',lineItems:[{start:Date.now()+86400000,end:Date.now()+2*86400000,pickupTime:'10:00',returnTime:'10:00'}]});
  const requestedStart=Date.now()+2*86400000,requestedEnd=requestedStart+86400000;
  const reviewCtx={...ctx,runQuery:async()=>({ok:true,end:requestedEnd,controlsSnapshot:'fixture-request-stock'})};
  const adminToken='fixture-renter-push-request-owner',originalToken=process.env.ADMIN_TOKEN;
  process.env.ADMIN_TOKEN=adminToken;
  const createRequest=()=>put('rental_change_requests',{accountId:a._id,bookingId:requestBooking._id,kind:'dates',status:'pending',requestedSnapshot:'fixture-request-stock',requestedStart,requestedEnd});
  const details='Fixture note: £538 security amount, 123 Private Road.';
  async function review(request,decision,notice) {
   const result=await requests.review.handler(reviewCtx,{token:adminToken,bookingId:requestBooking._id,id:request._id,decision,note:details});
   const event=tables.get('renter_notifications').find(row=>row.messageId===result.messageId);
   assert.equal(event.notice,notice,'The actual review mutation queues the precise decision category');
   return {event,push:tables.get('renter_push_deliveries').find(row=>row.notificationId===event._id)};
  }
  async function deliverDecision({push},notice) {
   const before=sent.length;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'sent');
   assert.equal(sent.length,before+1);
   const payload=sent.at(-1).payload;
   assert.deepEqual(Object.keys(payload).sort(),['notice','tag','url']);
   assert.equal(payload.notice,notice);
   assert.equal(payload.url,`/account?rental=${requestBooking._id}#chat`);
   assert.doesNotMatch(JSON.stringify(payload),/£538|Private Road|Fixture note/);
   return payload.tag;
  }
  try {
   const request=createRequest();
   const approved=await review(request,'approved','rental_request_approved');
   await db.patch(approved.event._id,{notice:'rental_update'});
   const approvedTag=await deliverDecision(approved,'rental_request_approved');
   await review(request,'approved','rental_update');
   assert.equal(tables.get('renter_notifications').filter(row=>row.messageId===request.decisionMessageId).length,1);
   const closed=await review(request,'declined','rental_request_closed');
   assert.equal(await deliverDecision(closed,'rental_request_closed'),approvedTag,'Closure replaces an earlier alert for that exact request');
   const declined=await review(createRequest(),'declined','rental_request_declined');
   assert.notEqual(await deliverDecision(declined,'rental_request_declined'),approvedTag,'Other requests in the same rental keep separate alerts');
   const racingRequest=createRequest();
   const pendingApproval=await review(racingRequest,'approved','rental_request_approved');
   const before=attempts.length;
   let closure;
   beforeDispatch=async()=>{closure=await review(racingRequest,'declined','rental_request_closed');};
   await delivery.deliver.handler(ctx,{deliveryId:pendingApproval.push._id});
   assert.equal(pendingApproval.push.status,'skipped','A closure after claim fences the stale approval before dispatch');
   assert.equal(attempts.length,before);
   await deliverDecision(closure,'rental_request_closed');
   const retryingRequest=createRequest();
   const retrying=await review(retryingRequest,'approved','rental_request_approved');
   failure=503;
   await delivery.deliver.handler(ctx,{deliveryId:retrying.push._id});
   failure=0;
   assert.equal(retrying.push.status,'provider_retry');
   const retryTag=attempts.at(-1).payload.tag;
   const retryClosure=await review(retryingRequest,'declined','rental_request_closed');
   const attemptsBeforeRetry=attempts.length;
   await db.patch(retrying.push._id,{nextAttemptAt:0});
   await delivery.deliver.handler(ctx,{deliveryId:retrying.push._id});
   assert.equal(retrying.push.status,'skipped','A stale approval cannot retry after the request closes');
   assert.equal(attempts.length,attemptsBeforeRetry);
   assert.equal(await deliverDecision(retryClosure,'rental_request_closed'),retryTag);
  } finally {
   if(originalToken===undefined)delete process.env.ADMIN_TOKEN;
   else process.env.ADMIN_TOKEN=originalToken;
  }
 }
 assert.equal(renterPushNotice('system',rental._id,{kind:'delivery_paid'}), 'delivery_confirmed');
 assert.equal(renterPushNotice('system',rental._id,{kind:'delivery_quote_declined'}), 'delivery_quote_declined');
 assert.equal(renterPushNotice('system',rental._id,{kind:'rental_item_swap_unavailable'}), 'kit_change_unavailable');
 assert.equal(renterPushNotice('system',rental._id,{kind:'review_invitation'}), 'review_invitation');
 {
  const reviewFixture=()=>{const {_id,...fields}=rental;return {...fields,status:'returned',pickedUpAt:Date.now()-10000,returnedAt:Date.now()-5000,total:20,stripePaymentIntentId:'pi_review_fixture'};};
  const reviewedRental=put('bookings',reviewFixture());
  const pendingReview=await message('system',reviewedRental._id,{kind:'review_invitation'});
  put('reviews',{verifiedBookingId:reviewedRental._id,source:'native'});
  const before=sent.length;await delivery.deliver.handler(ctx,{deliveryId:pendingReview._id});
  assert.equal(pendingReview.status,'skipped','A review submitted before scheduled delivery suppresses its stale request');assert.equal(sent.length,before);
  const retryRental=put('bookings',reviewFixture()),retryReview=await message('system',retryRental._id,{kind:'review_invitation'});
  failure=503;await delivery.deliver.handler(ctx,{deliveryId:retryReview._id});assert.equal(retryReview.status,'provider_retry');
  put('reviews',{verifiedBookingId:retryRental._id,source:'native'});await db.patch(retryReview._id,{nextAttemptAt:0});failure=0;
  await delivery.deliver.handler(ctx,{deliveryId:retryReview._id});assert.equal(retryReview.status,'skipped','A review submitted between attempts suppresses retry');assert.equal(sent.length,before);
  const otherRental=put('bookings',reviewFixture()),otherReview=await message('system',otherRental._id,{kind:'review_invitation'});
  await delivery.deliver.handler(ctx,{deliveryId:otherReview._id});assert.equal(otherReview.status,'sent','A review for another booking does not suppress this request');
  for(const invalidation of [{status:'cancelled'},{pickedUpAt:undefined},{idVerifyStatus:'requires_input'},{returnDecision:{sendReviewRequest:false}}]){
   const changedRental=put('bookings',reviewFixture()),pending=await message('system',changedRental._id,{kind:'review_invitation'});
   await db.patch(changedRental._id,invalidation);const beforeChange=sent.length;
   await delivery.deliver.handler(ctx,{deliveryId:pending._id});assert.equal(pending.status,'skipped','a review push cannot outlive its rental eligibility');assert.equal(sent.length,beforeChange);
  }
  const changedRetryRental=put('bookings',reviewFixture()),changedRetry=await message('system',changedRetryRental._id,{kind:'review_invitation'});
  failure=503;await delivery.deliver.handler(ctx,{deliveryId:changedRetry._id});assert.equal(changedRetry.status,'provider_retry');
  await db.patch(changedRetryRental._id,{idVerifyStatus:'rejected'});await db.patch(changedRetry._id,{nextAttemptAt:0});failure=0;
  const beforeInvalidRetry=sent.length;await delivery.deliver.handler(ctx,{deliveryId:changedRetry._id});assert.equal(changedRetry.status,'skipped');assert.equal(sent.length,beforeInvalidRetry,'eligibility is rechecked after a failed push before retrying');
 }
 {const realNow=Date.now;let clock=realNow();Date.now=()=>clock;try {
 for(const [reminderKind,notice] of [['pickup','pickup_reminder'],['return','return_reminder'],['halfway','rental_checkin']]){
  const actual=await scheduledReminder(reminderKind,`push-tag-${reminderKind}`,value=>clock=value);
  assert.equal(actual.notice.notice,notice);await delivery.deliver.handler(ctx,{deliveryId:actual.push._id});
  assert.equal(actual.push.status,'sent');assert.equal(sent.at(-1).payload.notice,notice);
 }
 } finally {Date.now=realNow;await db.patch(session._id,{expiresAt:Date.now()+3600000});}}
 const reminders=sent.filter(row=>['pickup_reminder','return_reminder','rental_checkin'].includes(row.payload.notice));
 assert.equal(new Set(reminders.map(row=>row.payload.tag)).size,3,'Distinct reminders remain visible together');
 assert.equal(new Set(reminders.map(row=>row.topic)).size,3,'Push services do not collapse different reminders');
 assert(reminders.every(row=>!row.payload.tag.includes(String(rental._id))&&!row.topic.includes(String(a._id))),'Tags and topics do not reveal customer or rental identifiers');
 {
  const realNow=Date.now;let clock=realNow();Date.now=()=>clock;
  try {
   const fresh=await scheduledReminder('pickup','push-retry-pickup',value=>clock=value);clock+=299999;
   failure=503;await delivery.deliver.handler(ctx,{deliveryId:fresh.push._id});assert.equal(fresh.push.status,'provider_retry');const before=sent.length;clock+=2;await db.patch(fresh.push._id,{nextAttemptAt:0});failure=0;await delivery.deliver.handler(ctx,{deliveryId:fresh.push._id});assert.equal(fresh.push.status,'skipped','A reminder retry past the original due-time grace does not send');assert.equal(sent.length,before);
   const current=await scheduledReminder('return','push-current-return',value=>clock=value);await delivery.deliver.handler(ctx,{deliveryId:current.push._id});assert.equal(current.push.status,'sent','A timely return reminder can be pushed');
   const halfway=await scheduledReminder('halfway','push-retry-halfway',value=>clock=value);failure=503;await delivery.deliver.handler(ctx,{deliveryId:halfway.push._id});assert.equal(halfway.push.status,'provider_retry');const beforeHalfway=sent.length;clock+=300001;await db.patch(halfway.push._id,{nextAttemptAt:0});failure=0;await delivery.deliver.handler(ctx,{deliveryId:halfway.push._id});assert.equal(halfway.push.status,'skipped','A delayed mid-rental check-in must not be pushed outside its scheduled grace period');assert.equal(sent.length,beforeHalfway);
   for(const kind of ['pickup','return','halfway']){
    const missing=await scheduledReminder(kind,`push-missing-key-${kind}`,value=>clock=value),original=await db.get(missing.row.messageId);
    await db.patch(original._id,{meta:{...original.meta,reminderKey:undefined}});const count=attempts.length;
    await delivery.deliver.handler(ctx,{deliveryId:missing.push._id});assert.equal(missing.push.status,'skipped');assert.equal(attempts.length,count,'Missing schedule identity never reaches the push provider');
    const stale=await scheduledReminder(kind,`push-stale-key-${kind}`,value=>clock=value);await db.patch(stale.target._id,{lineItems:stale.target.lineItems.map(line=>({...line,returnTime:'19:00'}))});
    const beforeStale=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:stale.push._id});assert.equal(stale.push.status,'skipped');assert.equal(attempts.length,beforeStale,'A changed schedule invalidates a queued reminder');
    for(const [suffix,change] of [['missing-row',null],['wrong-message',{messageId:'other-message'}],['not-sent',{state:'scheduled'}]]){
     const unproven=await scheduledReminder(kind,`push-${suffix}-${kind}`,value=>clock=value);
     if(change)await db.patch(unproven.row._id,change);else await db.delete(unproven.row._id);
     const beforeUnproven=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:unproven.push._id});assert.equal(unproven.push.status,'skipped');assert.equal(attempts.length,beforeUnproven,'A push requires its exact sent reminder record');
    }
   }
   const corrected=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'halfway',reminderDueAt:clock});await db.patch(rental._id,{status:'confirmed',pickedUpAt:undefined});const beforeCorrected=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:corrected._id});assert.equal(corrected.status,'skipped','A corrected pickup invalidates a queued mid-rental push');assert.equal(attempts.length,beforeCorrected);
   const malformed=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock});const malformedNotice=tables.get('renter_notifications').at(-1);await db.patch(malformedNotice._id,{reminderDueAt:clock+1});const attempted=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:malformed._id});assert.equal(malformed.status,'skipped');assert.equal(attempts.length,attempted,'A mismatched deadline cannot authorize a provider send');
   const malformedHalfway=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'halfway',reminderDueAt:clock});const malformedHalfwayNotice=tables.get('renter_notifications').at(-1);await db.patch(malformedHalfwayNotice._id,{reminderDueAt:clock+1});const beforeMalformedHalfway=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:malformedHalfway._id});assert.equal(malformedHalfway.status,'skipped');assert.equal(attempts.length,beforeMalformedHalfway,'A mid-rental deadline must match its originating message');
   const legacy=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'pickup',legacyFixture:true});await delivery.deliver.handler(ctx,{deliveryId:legacy._id});assert.equal(legacy.status,'skipped','A legacy pickup reminder without a handover snapshot cannot send an unverifiable push');
   const legacyReturn=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'return',legacyFixture:true});await delivery.deliver.handler(ctx,{deliveryId:legacyReturn._id});assert.equal(legacyReturn.status,'skipped','A legacy return reminder without a handover snapshot cannot send an unverifiable push');
   const cancelled=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock});await db.patch(rental._id,{cancellationDecision:{kind:'cancel'}});const beforeCancelled=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:cancelled._id});assert.equal(cancelled.status,'skipped');assert.equal(attempts.length,beforeCancelled,'A cancellation after queuing suppresses the reminder push');await db.patch(rental._id,{cancellationDecision:undefined});
   const returned=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'halfway',reminderDueAt:clock});await db.patch(rental._id,{returnDecision:{}});await delivery.deliver.handler(ctx,{deliveryId:returned._id});assert.equal(returned.status,'skipped','A return after queuing suppresses the check-in push');await db.patch(rental._id,{returnDecision:undefined});
   const ordinary=await message('owner');const ordinaryNotice=tables.get('renter_notifications').at(-1);await db.patch(ordinaryNotice._id,{createdAt:clock-300001});await delivery.deliver.handler(ctx,{deliveryId:ordinary._id});assert.equal(ordinary.status,'sent','Ordinary chat notices retain their existing delivery window');
   const {rentalChatReminderPlan,rentalChatReminderKey}=load('shared/rentalChatReminders.ts');const day=Date.UTC(2030,4,1);await db.patch(rental._id,{lineItems:[{listingId:'fixture-camera',title:'Camera',qty:1,start:day,end:day+86400000,pickupTime:'10:00',returnTime:'18:00'}]});const plan=rentalChatReminderPlan(rental).find(event=>event.kind==='pickup');clock=plan.dueAt;await db.patch(rental._id,{idVerifiedAt:clock-10000});await db.patch(session._id,{expiresAt:clock+3600000});const key=await rentalChatReminderKey(plan.key);
   const rescheduled=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock,reminderKey:key});await db.patch(rental._id,{lineItems:[{...rental.lineItems[0],pickupTime:'11:00'}]});const beforeReschedule=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:rescheduled._id});assert.equal(rescheduled.status,'skipped');assert.equal(attempts.length,beforeReschedule,'A changed schedule invalidates a queued reminder push');
   await db.patch(rental._id,{lineItems:[{...rental.lineItems[0],pickupTime:'10:00'}]});const revoked=await message('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock,reminderKey:key});await db.patch(rental._id,{idVerifyStatus:'requires_input'});await delivery.deliver.handler(ctx,{deliveryId:revoked._id});assert.equal(revoked.status,'skipped','Verification changes invalidate a queued reminder');await db.patch(rental._id,{idVerifyStatus:'verified'});
   await db.patch(a._id,{emailVerifiedAt:clock-10000});await db.patch(rental._id,{lineItems:[{...rental.lineItems[0],lineInstanceId:'camera-line'}]});
   const currentPlan=rentalChatReminderPlan(rental).find(event=>event.kind==='pickup');const currentKey=await rentalChatReminderKey(currentPlan.key);
   put('rental_chat_reminders',{bookingId:rental._id,key:currentKey,kind:'pickup',dueAt:currentPlan.dueAt,state:'sent'});
   const meta={kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock,reminderKey:currentKey,reminderLines:currentPlan.lines};
   const unchanged=await message('system',rental._id,meta);const unchangedNotice=tables.get('renter_notifications').at(-1);const unchangedRow=(tables.get('rental_chat_reminders')??[]).find(row=>row.bookingId===rental._id&&row.key===currentKey);await db.patch(unchangedRow._id,{messageId:unchangedNotice.messageId});await delivery.deliver.handler(ctx,{deliveryId:unchanged._id});assert.equal(unchanged.status,'sent','A current handover reminder remains deliverable');
   const reminderRow=(tables.get('rental_chat_reminders')??[]).find(row=>row.bookingId===rental._id&&row.key===currentKey);clock=currentPlan.dueAt+30*60000;
   const lateMeta={...meta,reminderDueAt:currentPlan.dueAt};const latePush=await message('system',rental._id,lateMeta);const lateNotice=tables.get('renter_notifications').at(-1);
   await db.patch(reminderRow._id,{lateReadyAt:clock,messageId:lateNotice.messageId});await delivery.deliver.handler(ctx,{deliveryId:latePush._id});assert.equal(latePush.status,'sent','A newly approved pickup can send a fresh push inside its bounded late window');
   const afterPickup=await message('system',rental._id,lateMeta);const afterNotice=tables.get('renter_notifications').at(-1);await db.patch(reminderRow._id,{lateReadyAt:currentPlan.eventAt-1000,messageId:afterNotice.messageId});clock=currentPlan.eventAt;await db.patch(session._id,{expiresAt:clock+3600000});await delivery.deliver.handler(ctx,{deliveryId:afterPickup._id});assert.equal(afterPickup.status,'skipped','A late pickup reminder push cannot send at or after pickup');clock=currentPlan.dueAt;await db.patch(reminderRow._id,{lateReadyAt:undefined});
   const reminderHandlers=load('convex/rentalChatReminders.ts');
   async function actualLateReminder(id){
    clock=currentPlan.dueAt+30*60000;
    const target=put('bookings',{...rental,_id:id,paidConfirmedAt:clock-1000,idVerifiedAt:clock-1000,lineItems:[{...rental.lineItems[0]}]});
    await reminderHandlers.scheduleRentalChatReminders(ctx,target);const row=(tables.get('rental_chat_reminders')??[]).find(value=>value.bookingId===target._id&&value.kind==='pickup');
    await reminderHandlers.deliver.handler(ctx,{reminderId:row._id});assert.equal(row.state,'sent');
    const notice=(tables.get('renter_notifications')??[]).find(value=>value.messageId===row.messageId),push=(tables.get('renter_push_deliveries')??[]).find(value=>value.notificationId===notice._id);
    assert(push,'The real scheduler-to-message path queues the renter push');return{target,row,push};
   }
   const actual=await actualLateReminder('late-push-real-path');await delivery.deliver.handler(ctx,{deliveryId:actual.push._id});assert.equal(actual.push.status,'sent','The actual late reminder path reaches the push worker');
   const pending=await actualLateReminder('late-push-pending-source');await db.patch(pending.target._id,{diditProviderPendingRevision:1});await delivery.deliver.handler(ctx,{deliveryId:pending.push._id});assert.equal(pending.push.status,'skipped','Provider-pending state after chat insertion prevents a stale push');
   const cancelledActual=await actualLateReminder('late-push-cancelled');await db.patch(cancelledActual.target._id,{status:'cancelled'});await delivery.deliver.handler(ctx,{deliveryId:cancelledActual.push._id});assert.equal(cancelledActual.push.status,'skipped','Cancellation after chat insertion prevents a stale late push');
   const short=put('bookings',{...rental,_id:'short-late-return-push',status:'confirmed',pickedUpAt:undefined,lineItems:[{...rental.lineItems[0],end:rental.lineItems[0].start,returnTime:'10:30'}]});
   const shortPlan=rentalChatReminderPlan(short),shortPickup=shortPlan.find(event=>event.kind==='pickup'),shortReturn=shortPlan.find(event=>event.kind==='return');
   clock=shortPickup.dueAt-3600000;await db.patch(short._id,{paidConfirmedAt:clock-1000,idVerifiedAt:clock-1000});await db.patch(a._id,{emailVerifiedAt:clock-1000});await db.patch(session._id,{expiresAt:shortReturn.eventAt+3600000});await reminderHandlers.scheduleRentalChatReminders(ctx,short);
   const shortRow=(tables.get('rental_chat_reminders')??[]).find(row=>row.bookingId===short._id&&row.kind==='return');
   clock=shortReturn.dueAt;await reminderHandlers.deliver.handler(ctx,{reminderId:shortRow._id});assert.equal(shortRow.state,'suppressed','the return reminder waits until the short rental is picked up');
   clock=shortPickup.eventAt;await db.patch(short._id,{status:'active',pickedUpAt:clock});await reminderHandlers.scheduleRentalChatReminders(ctx,short);await reminderHandlers.deliver.handler(ctx,{reminderId:shortRow._id});
   assert.equal(shortRow.state,'sent');const shortNotice=(tables.get('renter_notifications')??[]).find(row=>row.messageId===shortRow.messageId),shortPush=(tables.get('renter_push_deliveries')??[]).find(row=>row.notificationId===shortNotice._id);
   await delivery.deliver.handler(ctx,{deliveryId:shortPush._id});assert.equal(shortPush.status,'sent','a real late-ready return reminder is pushed after pickup and before return');
   const expiredShortNotice=await message('system',short._id,{kind:'rental_chat_reminder',reminderKind:'return',reminderDueAt:shortReturn.dueAt,reminderKey:shortRow.key,reminderLines:shortReturn.lines});const expiredNotice=tables.get('renter_notifications').at(-1);await db.patch(shortRow._id,{messageId:expiredNotice.messageId,lateReadyAt:shortReturn.eventAt-1000});clock=shortReturn.eventAt;
   await delivery.deliver.handler(ctx,{deliveryId:expiredShortNotice._id});assert.equal(expiredShortNotice.status,'skipped','a late-ready return push never goes out at or after return');
   clock=currentPlan.dueAt;
   const pickedUp=await message('system',rental._id,meta);put('rental_handover_receipts',{bookingId:rental._id,items:[{lineInstanceId:'camera-line',quantity:1}]});await db.patch(rental._id,{status:'active',pickedUpAt:clock});const beforePickup=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:pickedUp._id});assert.equal(pickedUp.status,'skipped','Collection after the chat reminder suppresses the stale pickup push');assert.equal(attempts.length,beforePickup);
   const returnPlan=rentalChatReminderPlan(rental).find(event=>event.kind==='return');clock=returnPlan.dueAt;await db.patch(session._id,{expiresAt:clock+3600000});const returnKey=await rentalChatReminderKey(returnPlan.key);put('rental_chat_reminders',{bookingId:rental._id,key:returnKey,kind:'return',dueAt:clock,state:'sent'});const returnMeta={kind:'rental_chat_reminder',reminderKind:'return',reminderDueAt:clock,reminderKey:returnKey,reminderLines:returnPlan.lines};const returnPush=await message('system',rental._id,returnMeta);put('rental_handover_receipts',{bookingId:rental._id,items:[{lineInstanceId:'camera-line',quantity:-1}],correctionReason:'Corrected handover'});await delivery.deliver.handler(ctx,{deliveryId:returnPush._id});assert.equal(returnPush.status,'skipped','Corrected handover after the reminder suppresses a stale return push');
  } finally {Date.now=realNow;failure=0;}
 }
 assert.equal(renterPushNotice('system',rental._id,{kind:'rental_chat_reminder',reminderKind:'unknown'}),'rental_update');
 const catalogueItems=[{slug:'sony-fx3',title:'Sony FX3'}];
 const actionCardMetas=[
  {extensionOffer:{items:[{title:'Sony FX3'}]}},
  {kind:'checkout_cart',path:`/cart/quote/${'a'.repeat(43)}`,items:[{title:'Sony FX3'}]},
  {catalogueItems},
 ];
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[0]),'extension_options','Gaffer extension cards identify extension choices');
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[1]),'checkout_kit','Gaffer checkout cards identify the kit ready to review');
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[2]),'gear_recommendation','Gaffer catalogue cards identify gear suggestions');
 assert.equal(renterPushNotice('bot',rental._id,{extensionOffer:{items:[]}}),'chat_message','non-renderable card metadata keeps generic chat copy');
 const verified=await message('system',rental._id,{kind:'verification_update',status:'verified'});assert.equal(tables.get('renter_notifications').at(-1).notice,'verification_approved');await delivery.deliver.handler(ctx,{deliveryId:verified._id});assert.equal(sent.at(-1).payload.notice,'verification_approved');assert.notEqual(sent.at(-1).payload.tag,sent[0].payload.tag,'Verification cannot be hidden by a chat message');assert.equal(sent.at(-1).payload.tag,sent.find(row=>row.payload.notice==='verification_declined').payload.tag,'New verification status replaces an outdated one');assert.equal(sent.at(-1).topic,sent.find(row=>row.payload.notice==='verification_declined').topic,'Push-service topic also replaces outdated verification');
 const pendingApprovalPush=await message('system',rental._id,{kind:'verification_update',status:'verified'});await db.patch(rental._id,{diditProviderPendingRevision:1});await delivery.deliver.handler(ctx,{deliveryId:pendingApprovalPush._id});assert.equal(pendingApprovalPush.status,'skipped','a provider update after queuing suppresses an obsolete approval push');await db.patch(rental._id,{diditProviderPendingRevision:undefined});
 const n=tables.get('renter_notifications')[0],dedupCount=tables.get('renter_push_deliveries').length;await queueRenterNotification(ctx,{eventKey:n.eventKey,kind:n.kind,accountId:n.accountId,bookingId:n.bookingId,messageAt:n.messageAt});assert.equal(tables.get('renter_push_deliveries').length,dedupCount);
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:false});
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,bookingEnabled:false});
 let preferenceRow=tables.get('renter_push_subscriptions').find(row=>row.deviceId===subscription.deviceId);
 assert.equal(preferenceRow.messagesEnabled,false,'A booking preference change cannot overwrite a message setting from another tab');
 assert.equal(preferenceRow.bookingEnabled,false,'Both independent changes persist');
 await assert.rejects(notifications.preferences.handler(ctx,{token:'b-token',deviceId:subscription.deviceId,messagesEnabled:true}),'Another account cannot change even one preference');
 await assert.rejects(notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId}),'An empty preference update is rejected');
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,bookingEnabled:true});
 assert.equal(preferenceRow.messagesEnabled,false,'Re-enabling booking notifications preserves message preferences');
 const count=tables.get('renter_push_deliveries').length;await message();assert.equal(tables.get('renter_push_deliveries').length,count);
 const update=await message('system');assert.equal(tables.get('renter_notifications').at(-1).kind,'booking');assert.equal(tables.get('renter_notifications').at(-1).notice,'rental_update');await delivery.deliver.handler(ctx,{deliveryId:update._id});assert.equal(update.status,'sent');assert.equal(sent.at(-1).payload.notice,'rental_update');
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:true,bookingEnabled:true});
 const bot=await message('bot');assert.equal(tables.get('renter_notifications').at(-1).kind,'messages');assert.equal(tables.get('renter_notifications').at(-1).notice,'chat_message');await delivery.deliver.handler(ctx,{deliveryId:bot._id});assert.equal(bot.status,'sent');assert.equal(sent.at(-1).payload.notice,'chat_message');assert.ok(!JSON.stringify(sent.at(-1)).includes('Private customer'));
 assert.equal(sent.at(-1).payload.tag,sent[0].payload.tag,'Ordinary chat replies still collapse per conversation');assert.equal(sent.at(-1).topic,sent[0].topic);
 const botAction=await message('bot',rental._id,actionCardMetas[0]);assert.equal(tables.get('renter_notifications').at(-1).notice,'extension_options');await delivery.deliver.handler(ctx,{deliveryId:botAction._id});assert.equal(botAction.status,'sent');assert.equal(sent.at(-1).payload.notice,'extension_options');assert.notEqual(sent.at(-1).payload.tag,sent[0].payload.tag);assert.notEqual(sent.at(-1).topic,sent[0].topic);assert.ok(!JSON.stringify(sent.at(-1)).includes('Sony FX3'));
 const quote=put('rental_delivery_quotes',{accountId:a._id,bookingId:rental._id,status:'awaiting_acceptance',expiresAt:Date.now()+60000});
 const quoteNotice=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:quoteNotice._id});assert.equal(quoteNotice.status,'sent','An open delivery quote still notifies the renter');
 for(const [state,expiresAt] of [['declined',Date.now()+60000],['paid',Date.now()+60000],['awaiting_acceptance',Date.now()-1]]){await db.patch(quote._id,{status:'awaiting_acceptance',expiresAt:Date.now()+60000});const queued=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await db.patch(quote._id,{status:state,expiresAt});await delivery.deliver.handler(ctx,{deliveryId:queued._id});assert.equal(queued.status,'skipped',`A ${state} or expired quote is not advertised as ready`);}
 await db.patch(quote._id,{status:'awaiting_acceptance',expiresAt:Date.now()+60000,accountId:b._id});const foreignQuote=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:foreignQuote._id});assert.equal(foreignQuote.status,'skipped','Another account’s quote cannot authorize a notification');
 await db.patch(quote._id,{accountId:a._id,bookingId:'another-booking'});const wrongRentalQuote=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:wrongRentalQuote._id});assert.equal(wrongRentalQuote.status,'skipped','A quote for another rental cannot authorize a notification');
 const missingQuote=await message('system',rental._id,{kind:'delivery_quote'});await delivery.deliver.handler(ctx,{deliveryId:missingQuote._id});assert.equal(missingQuote.status,'skipped','A quote notification without a quote cannot be delivered');
 {
  const priorBooking={...rental}, deadline=Date.now()+60000;
  const checkoutUrl="https://checkout.stripe.com/c/pay/cs_test_delivery_fixture";
  const openQuote={accountId:a._id,bookingId:rental._id,status:"checkout_open",
    acceptedAt:Date.now(),checkoutSessionId:"cs_test_delivery_fixture",paymentUrl:checkoutUrl,
    expiresAt:Date.now()-1,checkoutExpiresAt:deadline,paymentReviewRequired:undefined};
  const paymentMeta={kind:"paylink",deliveryQuoteId:quote._id,url:checkoutUrl,title:"Delivery"};
  const quoteAlert=sent.findLast(row=>row.payload.notice==="delivery_quote");
  const postPayment=async(meta=paymentMeta)=>{
    const push=await message("system",rental._id,meta);
    await db.patch(quote._id,{paymentMessageId:tables.get("renter_notifications").at(-1).messageId});
    return push;
  };

  await db.patch(quote._id,openQuote);
  await db.patch(rental._id,{activeDeliveryQuoteId:quote._id});
  const ready=await postPayment();
  assert.equal(tables.get("renter_notifications").at(-1).notice,"delivery_payment");
  await delivery.deliver.handler(ctx,{deliveryId:ready._id});
  assert.equal(ready.status,"sent","A bound, live delivery payment session wins over the expired original quote deadline");
  assert.equal(sent.at(-1).payload.notice,"delivery_payment");
  assert.equal(sent.at(-1).payload.tag,quoteAlert.payload.tag,"Accepting the quote replaces its prior alert");
  assert.equal(sent.at(-1).topic,quoteAlert.topic);
  assert.ok(!JSON.stringify(sent.at(-1)).includes(checkoutUrl),"The push links to the conversation and keeps the payment link private");

  const legacy=await postPayment({kind:"paylink",url:checkoutUrl});
  assert.equal(tables.get("renter_notifications").at(-1).notice,"payment_link");
  await delivery.deliver.handler(ctx,{deliveryId:legacy._id});
  assert.equal(legacy.status,"sent","The indexed payment-message binding also recognizes older rows without quote metadata");
  assert.equal(sent.at(-1).payload.tag,quoteAlert.payload.tag);
  assert.equal(sent.at(-1).payload.notice,"delivery_payment");

  const mismatched=await message("system",rental._id,paymentMeta);
  await delivery.deliver.handler(ctx,{deliveryId:mismatched._id});
  assert.equal(mismatched.status,"skipped","Cloned payment metadata cannot stand in for the quote's recorded message");
  for (const change of [{status:"expired"},{checkoutExpiresAt:Date.now()-1},{status:"declined"},
    {paymentReviewRequired:true},{paymentUrl:"https://checkout.stripe.com/c/pay/cs_test_other"},{accountId:b._id}]) {
    const obsolete=await postPayment();
    await db.patch(quote._id,change);
    await delivery.deliver.handler(ctx,{deliveryId:obsolete._id});
    assert.equal(obsolete.status,"skipped",`Obsolete payment link is skipped after ${Object.keys(change)[0]} changed`);
    await db.patch(quote._id,openQuote);
  }
  const staleFence=await postPayment();
  await db.patch(rental._id,{activeDeliveryQuoteId:undefined});
  await delivery.deliver.handler(ctx,{deliveryId:staleFence._id});
  assert.equal(staleFence.status,"skipped","An obsolete quote cannot alert for payment after the booking releases its operation");
  await db.patch(rental._id,{activeDeliveryQuoteId:quote._id});

  const paidDuringDispatch=await postPayment();
  beforeDispatch=async()=>{
    await db.patch(quote._id,{status:"paid"});
    await db.patch(rental._id,{activeDeliveryQuoteId:undefined,deliveryQuoteId:quote._id,fulfilment:"delivery"});
  };
  const attemptsBeforePayment=attempts.length;
  await delivery.deliver.handler(ctx,{deliveryId:paidDuringDispatch._id});
  assert.equal(paidDuringDispatch.status,"skipped","Settlement before the outbound call suppresses the payment reminder");
  assert.equal(attempts.length,attemptsBeforePayment,"The paid rental never reaches the notification transport with a pay prompt");
  const completed=await message("system",rental._id,{kind:"delivery_paid",deliveryQuoteId:quote._id});
  await delivery.deliver.handler(ctx,{deliveryId:completed._id});
  assert.equal(completed.status,"sent");
  assert.equal(sent.at(-1).payload.notice,"delivery_confirmed");
  assert.equal(sent.at(-1).payload.tag,quoteAlert.payload.tag,"Confirmation replaces the quote and payment alerts");
  assert.equal(sent.at(-1).topic,quoteAlert.topic);

  const subsequent=put("rental_delivery_quotes",{...openQuote,status:"awaiting_acceptance",expiresAt:deadline});
  const subsequentAlert=await message("system",rental._id,{kind:"delivery_quote",quoteId:subsequent._id});
  await delivery.deliver.handler(ctx,{deliveryId:subsequentAlert._id});
  const nextQuoteTag=sent.at(-1).payload.tag;
  assert.notEqual(nextQuoteTag,quoteAlert.payload.tag,"Distinct quotes on the same rental are separate");
  await db.patch(subsequent._id,{status:"declined"});
  const declined=await message("system",rental._id,{kind:"delivery_quote_declined",deliveryQuoteId:subsequent._id});
  await delivery.deliver.handler(ctx,{deliveryId:declined._id});
  assert.equal(sent.at(-1).payload.notice,"delivery_quote_declined");
  assert.equal(sent.at(-1).payload.tag,nextQuoteTag,"A decline replaces only that quote");
  await db.patch(rental._id,{...priorBooking,activeDeliveryQuoteId:undefined,deliveryQuoteId:undefined,fulfilment:priorBooking.fulfilment});
 }
 const extension=put('booking_change_requests',{accountId:a._id,bookingId:rental._id,type:'extend',status:'awaiting_payment',paymentLinkUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture',expiresAt:Date.now()+60000});
 const extensionMeta={kind:'extension_payment',requestId:extension._id,url:extension.paymentLinkUrl};
 const extensionNotice=await message('system',rental._id,extensionMeta);await delivery.deliver.handler(ctx,{deliveryId:extensionNotice._id});assert.equal(extensionNotice.status,'sent','An unpaid current extension can notify the renter');
 for(const patch of [{status:'applied'},{ownershipInvalidatedAt:Date.now()},{expiresAt:Date.now()-1},{paymentLinkUrl:'https://checkout.stripe.com/c/pay/cs_test_replacement'},{accountId:b._id},{bookingId:'another-booking'}]){await db.patch(extension._id,{status:'awaiting_payment',ownershipInvalidatedAt:undefined,expiresAt:Date.now()+60000,paymentLinkUrl:extensionMeta.url,accountId:a._id,bookingId:rental._id});const queued=await message('system',rental._id,extensionMeta);await db.patch(extension._id,patch);await delivery.deliver.handler(ctx,{deliveryId:queued._id});assert.equal(queued.status,'skipped','A changed extension must not prompt the renter to pay');}
 const missingExtension=await message('system',rental._id,{kind:'extension_payment'});await delivery.deliver.handler(ctx,{deliveryId:missingExtension._id});assert.equal(missingExtension.status,'skipped','An extension notification needs its original request');
 const read=await message();const thread=tables.get('chat_threads').find(t=>t.bookingId===rental._id);await db.patch(thread._id,{renterReadAt:tables.get('renter_notifications').at(-1).messageAt});await delivery.deliver.handler(ctx,{deliveryId:read._id});assert.equal(read.status,'skipped');
 const sameTime=await message();const sameNotice=tables.get('renter_notifications').at(-1);const sameMessage=await db.get(sameNotice.messageId);
 await db.patch(thread._id,{renterReadAt:sameMessage.at,renterReadCreationTime:sameMessage._creationTime-1});
 await delivery.deliver.handler(ctx,{deliveryId:sameTime._id});assert.equal(sameTime.status,'sent','a later-created message at the same millisecond remains unread');
 const exactRead=await message();const exactNotice=tables.get('renter_notifications').at(-1);const exactMessage=await db.get(exactNotice.messageId);
 await db.patch(thread._id,{renterReadAt:exactMessage.at,renterReadCreationTime:exactMessage._creationTime});
 await delivery.deliver.handler(ctx,{deliveryId:exactRead._id});assert.equal(exactRead.status,'skipped','the exact read marker suppresses the notification');
 const foreign=await message();const foreignNotice=tables.get('renter_notifications').at(-1);const foreignMessage=put('messages',{accountId:b._id,bookingId:rental._id,sender:'owner',text:'foreign',at:foreignNotice.messageAt});
 await db.patch(foreignNotice._id,{messageId:foreignMessage._id});await delivery.deliver.handler(ctx,{deliveryId:foreign._id});assert.equal(foreign.status,'skipped','a foreign message cannot authorize delivery');
 const maybeSent=await message(),beforeMaybeSent=sent.length,beforeMaybeScheduled=scheduled.length;
 acceptThenLose=true;
 await delivery.deliver.handler(ctx,{deliveryId:maybeSent._id});
 acceptThenLose=false;
 assert.equal(maybeSent.status,'delivery_unknown','An accepted push with a lost socket response must never be automatically retried');
 assert.equal(scheduled.length,beforeMaybeScheduled,'An unknown provider outcome schedules no retry');
 assert.equal(sent.length,beforeMaybeSent+1);
 assert.doesNotMatch(maybeSent.lastError,/private|endpoint|socket/);
 await db.patch(maybeSent._id,{nextAttemptAt:0});
 await delivery.deliver.handler(ctx,{deliveryId:maybeSent._id});
 assert.equal(sent.length,beforeMaybeSent+1,'A repeat worker cannot send an already maybe-delivered notification again');
 const priorVersion=await message(),beforePriorSent=sent.length;
 await db.patch(priorVersion._id,{status:'delivering',claimId:'old-version',claimedAt:0,nextAttemptAt:0,attempts:1});
 await delivery.deliver.handler(ctx,{deliveryId:priorVersion._id});
 assert.equal(priorVersion.status,'delivery_unknown','Existing in-flight leases have no reliable proof that they did not send');
 assert.equal(sent.length,beforePriorSent);
 const legacyRetry=await message();await db.patch(legacyRetry._id,{status:'retry',nextAttemptAt:0,lastError:'Push delivery failed'});
 await delivery.deliver.handler(ctx,{deliveryId:legacyRetry._id});
 assert.equal(legacyRetry.status,'delivery_unknown','Before the new worker, a queued retry lacked proof of provider rejection');
 assert.equal(sent.length,beforePriorSent);
 const forgedStatus=await message();failure=Object.assign(Error('no verified provider response'),{statusCode:503});
 await delivery.deliver.handler(ctx,{deliveryId:forgedStatus._id});failure=0;
 assert.equal(forgedStatus.status,'delivery_unknown','A thrown object with a statusCode is not an authenticated SDK response');
 assert.equal(sent.length,beforePriorSent);
 const endedAfterDispatch=await message();
 assert(await notifications.claim.handler(ctx,{deliveryId:endedAfterDispatch._id,claimId:'lost-after-dispatch'}));
 assert.equal(await notifications.beginDispatch.handler(ctx,{deliveryId:endedAfterDispatch._id,claimId:'wrong-worker'}),false,'A worker with a foreign claim cannot start dispatch');
 assert.equal(await notifications.beginDispatch.handler(ctx,{deliveryId:endedAfterDispatch._id,claimId:'lost-after-dispatch'}),true);
 assert.equal(await notifications.beginDispatch.handler(ctx,{deliveryId:endedAfterDispatch._id,claimId:'lost-after-dispatch'}),false,'A worker cannot start one dispatch twice');
 await db.patch(endedAfterDispatch._id,{claimedAt:0,nextAttemptAt:0});
 assert((await notifications.due.handler(ctx,{})).includes(endedAfterDispatch._id));
 await delivery.deliver.handler(ctx,{deliveryId:endedAfterDispatch._id});
 assert.equal(endedAfterDispatch.status,'delivery_unknown','The durable dispatch marker prevents a crash recovery from sending again');
 assert(!(await notifications.due.handler(ctx,{})).includes(endedAfterDispatch._id));
 assert.equal(sent.length,beforePriorSent);
 const failedPreflight=await message();preflightFailure=true;
 const attemptsBeforePreflight=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:failedPreflight._id});preflightFailure=false;
 assert.equal(failedPreflight.status,'permanent_failure','A local request-generation failure is known to have sent nothing');
 assert.equal(attempts.length,attemptsBeforePreflight);
 assert.doesNotMatch(failedPreflight.lastError,/private configuration/);
 const raceAttempts=attempts.length;
 const currentRead = {renterReadAt:thread.renterReadAt,renterReadCreationTime:thread.renterReadCreationTime};
 for (const [label, change, restore] of [
   ['notification preference', () => notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:false}), () => notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:true})],
   ['rental ownership', () => db.patch(rental._id,{accountId:b._id}), () => db.patch(rental._id,{accountId:a._id})],
   ['subscription generation', () => notifications.subscribe.handler(ctx,{token:'a-token',...subscription,auth:crypto.randomBytes(16).toString('base64url')}), enable],
   ['renter read marker', async () => {
     const notice=tables.get('renter_notifications').at(-1);
     const readMessage=await db.get(notice.messageId);
     await db.patch(thread._id,{renterReadAt:readMessage.at,renterReadCreationTime:readMessage._creationTime});
   }, () => db.patch(thread._id,currentRead)],
 ]) {
   const race=await message();beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:race._id});
   assert.equal(race.status,'skipped',`A changed ${label} between claim and dispatch suppresses the event`);
   assert.equal(attempts.length,raceAttempts);
   await restore();
 }

 const retry=await message();failure=503;await delivery.deliver.handler(ctx,{deliveryId:retry._id});assert.equal(retry.status,'provider_retry');assert.equal(retry.lastError,'Push delivery failed (503)');const stale=retry.claimId;await db.patch(retry._id,{nextAttemptAt:0});failure=0;await delivery.deliver.handler(ctx,{deliveryId:retry._id});assert.equal(retry.status,'sent');await notifications.finish.handler(ctx,{deliveryId:retry._id,claimId:stale,sent:false,expired:true});assert.equal(retry.status,'sent');
 assert.equal(attempts.at(-1).payload.tag,attempts.at(-2).payload.tag,'A retried notification uses the same device tag');assert.equal(attempts.at(-1).topic,attempts.at(-2).topic,'A retry uses the same provider topic');
 const renewed=await message();await notifications.subscribe.handler(ctx,{token:'a-token',...subscription,auth:crypto.randomBytes(16).toString('base64url')});await delivery.deliver.handler(ctx,{deliveryId:renewed._id});assert.equal(renewed.status,'skipped','changed browser keys invalidate old queued work');await enable();
 const disabled=await message();await notifications.disable.handler(ctx,{token:'a-token',deviceId:subscription.deviceId});await delivery.deliver.handler(ctx,{deliveryId:disabled._id});assert.equal(disabled.status,'skipped');await enable();
 const expired=await message();failure=410;await delivery.deliver.handler(ctx,{deliveryId:expired._id});assert.equal(expired.status,'permanent_failure');assert.equal((await notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId})).enabled,false);failure=0;await enable();
 const recovered=await message();await notifications.claim.handler(ctx,{deliveryId:recovered._id,claimId:'lost-worker'});assert.equal(await notifications.claim.handler(ctx,{deliveryId:recovered._id,claimId:'too-soon'}),null);await db.patch(recovered._id,{claimedAt:0,nextAttemptAt:0});await delivery.deliver.handler(ctx,{deliveryId:recovered._id});assert.equal(recovered.status,'sent');
 const exhausted=await message();for(let index=0;index<5;index++){await db.patch(exhausted._id,{claimedAt:0,nextAttemptAt:0});assert.ok(await notifications.claim.handler(ctx,{deliveryId:exhausted._id,claimId:`crashed-${index}`}));}
 await db.patch(exhausted._id,{claimedAt:0,nextAttemptAt:0});const sentBeforeExhausted=sent.length;await delivery.deliver.handler(ctx,{deliveryId:exhausted._id});assert.equal(sent.length,sentBeforeExhausted,'Five lost workers cannot trigger a sixth send');assert.equal(exhausted.status,'permanent_failure');
 await notifications.finish.handler(ctx,{deliveryId:exhausted._id,claimId:'crashed-4',sent:true,expired:false});assert.equal(exhausted.status,'permanent_failure','A late completion cannot undo exhaustion');
 for(const status of [400,401,403,413,429]){const row=await message();failure=status;await delivery.deliver.handler(ctx,{deliveryId:row._id});assert.equal(row.status,status===429?'provider_retry':'permanent_failure',`Renter push HTTP ${status}`);assert.equal((await notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId})).enabled,true,'Provider rejection alone does not expire the device');}failure=0;
 const general=await message('owner',undefined); // default argument selects rental; invoke general explicitly below.
 await postRentalMessage(ctx,{accountId:a._id,sender:'owner',text:'General private support'});const generalDelivery=tables.get('renter_push_deliveries').at(-1);await delivery.deliver.handler(ctx,{deliveryId:generalDelivery._id});assert.equal(sent.at(-1).payload.url,'/account?conversation=general#chat');assert.equal(sent.at(-1).payload.notice,'support_reply');assert.notEqual(sent.at(-1).payload.tag,sent[0].payload.tag,'General support alerts use a separate replaceable notice from a rental');
 for(const [meta,notice] of [[actionCardMetas[1],'checkout_kit'],[actionCardMetas[2],'gear_recommendation']]){
  await postRentalMessage(ctx,{accountId:a._id,sender:'bot',text:'General support recommendations',meta});
  await delivery.deliver.handler(ctx,{deliveryId:tables.get('renter_push_deliveries').at(-1)._id});
  assert.equal(sent.at(-1).payload.url,'/account?conversation=general#chat','Recommendations in support open the general conversation');
  assert.equal(sent.at(-1).payload.notice,notice,'Support keeps its informative card-specific notice');
 }
 const blocked=await message();await db.patch(a._id,{blockedAt:Date.now()});await delivery.deliver.handler(ctx,{deliveryId:blocked._id});assert.equal(blocked.status,'skipped');await db.patch(a._id,{blockedAt:undefined});
 const staleVerification=await message();await db.patch(a._id,{emailVerificationRequired:true,emailVerifiedAt:Date.now()-10000});await delivery.deliver.handler(ctx,{deliveryId:staleVerification._id});assert.equal(staleVerification.status,'skipped','a pending email verification suppresses push even with an old verification timestamp');await db.patch(a._id,{emailVerificationRequired:false});
 const oldSession=await message();await db.patch(session._id,{expiresAt:0});await delivery.deliver.handler(ctx,{deliveryId:oldSession._id});assert.equal(oldSession.status,'skipped');await db.patch(session._id,{expiresAt:Date.now()+3600000});
 const missingExpiry=await message();await db.patch(session._id,{expiresAt:undefined});
 await assert.rejects(notifications.device.handler(ctx,{token:'a-token',deviceId:subscription.deviceId}),/Sign in again/,'A session with no expiry cannot manage notifications');
 const replacementSession=put('sessions',{accountId:a._id,token:'replacement-token',expiresAt:Date.now()+3600000});
 assert.equal((await notifications.device.handler(ctx,{token:'replacement-token',deviceId:subscription.deviceId})).enabled,false,'A subscription bound to a session with no expiry is not active');
 await delivery.deliver.handler(ctx,{deliveryId:missingExpiry._id});assert.equal(missingExpiry.status,'skipped','A queued push cannot use an unbounded session');
 await db.patch(session._id,{expiresAt:Date.now()+3600000});await db.delete(replacementSession._id);
 const logout=await message();await accounts.signOut.handler(ctx,{token:'a-token'});await delivery.deliver.handler(ctx,{deliveryId:logout._id});assert.equal(logout.status,'skipped');assert.equal(tables.get('renter_push_subscriptions')[0].enabled,false);
 await notifications.subscribe.handler(ctx,{token:'b-token',...subscription});assert.equal(tables.get('renter_push_subscriptions')[0].accountId,b._id);await delivery.deliver.handler(ctx,{deliveryId:general._id});assert.equal(general.status,'skipped');
 const duplicateEndpoint='https://fcm.googleapis.com/fcm/send/duplicate-fixture';
 const duplicateSession=put('sessions',{accountId:b._id,token:'duplicate-token',expiresAt:Date.now()+3600000});
 const differentAccount=put('accounts',{email:'duplicate@fixture.invalid'});
 const otherSession=put('sessions',{accountId:differentAccount._id,token:'other-token',expiresAt:Date.now()+3600000});
 const firstDuplicate=put('renter_push_subscriptions',{...subscription,endpoint:duplicateEndpoint,deviceId:'duplicate-one',accountId:b._id,sessionId:duplicateSession._id,enabled:true,updatedAt:1,createdAt:1});
 const secondDuplicate=put('renter_push_subscriptions',{...subscription,endpoint:duplicateEndpoint,deviceId:'duplicate-two',accountId:differentAccount._id,sessionId:otherSession._id,enabled:true,updatedAt:1,createdAt:1});
 await assert.rejects(notifications.subscribe.handler(ctx,{token:'duplicate-token',...subscription,deviceId:'duplicate-one',endpoint:duplicateEndpoint}),/previous account/,'All endpoint owners must be checked, not just the first');
 assert.equal(secondDuplicate.enabled,true,'A live foreign session is never silently disconnected');
 await db.patch(otherSession._id,{expiresAt:0});
 const thirdDuplicate=put('renter_push_subscriptions',{...subscription,endpoint:duplicateEndpoint,deviceId:'duplicate-three',accountId:b._id,sessionId:duplicateSession._id,enabled:true,updatedAt:1,createdAt:1});
 await notifications.subscribe.handler(ctx,{token:'duplicate-token',...subscription,deviceId:'duplicate-one',endpoint:duplicateEndpoint});
 assert.equal(firstDuplicate.enabled,true);assert.equal(secondDuplicate.enabled,false);assert.equal(thirdDuplicate.enabled,false,'All stale endpoint duplicates must be disabled');
 const crowdedEndpoint='https://fcm.googleapis.com/fcm/send/crowded-fixture';
 const crowded=Array.from({length:51},(_,index)=>put('renter_push_subscriptions',{...subscription,endpoint:crowdedEndpoint,deviceId:`crowded-${index}`,accountId:b._id,sessionId:duplicateSession._id,enabled:true,updatedAt:1,createdAt:1}));
 await assert.rejects(notifications.subscribe.handler(ctx,{token:'duplicate-token',...subscription,deviceId:'crowded-0',endpoint:crowdedEndpoint}),/needs support/,'Overflow fails closed rather than omitting possible foreign owners');
 assert.ok(crowded.every(row=>row.enabled&&row.updatedAt===1),'Overflow leaves every subscription unchanged');
 delete process.env.RENTER_PUSH_PRIVATE_KEY;process.env.ADMIN_PUSH_PRIVATE_KEY='different-pair';assert.equal(renterPushKeys().privateKey,undefined,'never mix one renter key with an unrelated admin key');
 const events={},shown=[],opened=[];let windows=[],openFails=false;const origin='https://dbcinemarentals.com';
 class FakeMessageChannel { constructor(){this.port1={onmessage:null,close(){}};this.port2={postMessage:data=>this.port1.onmessage?.({data})};} }
 vm.runInNewContext(fs.readFileSync('public/renter-notifications-sw.js','utf8'),{URL,MessageChannel:FakeMessageChannel,setTimeout,clearTimeout,self:{location:{origin},addEventListener:(name,fn)=>events[name]=fn,registration:{showNotification:async(title,options)=>shown.push({title,options})},clients:{matchAll:async()=>windows,openWindow:async url=>{if(openFails)throw Error('New windows unavailable');opened.push(url);return {url};}}}});
 async function click(url){let pending,closed=false;events.notificationclick({notification:{data:{url},close(){closed=true;}},waitUntil:p=>pending=p});if(pending)await pending;return closed;}
 const warmAccount={url:origin+'/account#chat',navigations:[],messages:[],focuses:0,postMessage:(message,ports)=>{warmAccount.messages.push(message);ports[0].postMessage({queued:true});},navigate:async target=>{warmAccount.navigations.push(target);return warmAccount;},focus:async()=>{warmAccount.focuses++;return warmAccount;}};
 warmAccount.draft='Unsaved renter reply';windows=[warmAccount];assert.equal(await click(`/account?rental=${rental._id}#chat`),true,'The notification closes after the account accepts the target');assert.deepEqual(warmAccount.navigations,[],'A different conversation never navigates away from an existing draft');assert.equal(warmAccount.draft,'Unsaved renter reply');assert.equal(warmAccount.messages.at(-1).url,origin+`/account?rental=${rental._id}#chat`,'The target is queued in the existing account');assert.equal(opened.length,0);
 await click('/account?conversation=general#chat');assert.deepEqual(warmAccount.navigations,[],'A support notification preserves an open draft');assert.equal(warmAccount.messages.at(-1).url,origin+'/account?conversation=general#chat');
 const exactAccount={url:origin+'/account?conversation=general#chat',focuses:0,navigations:[],messages:[],postMessage:(message,ports)=>{exactAccount.messages.push(message);ports[0].postMessage({queued:true});},navigate:async target=>{exactAccount.navigations.push(target);return exactAccount;},focus:async()=>{exactAccount.focuses++;return exactAccount;}};
 windows=[warmAccount,exactAccount];await click('/account?conversation=general#chat');assert.equal(exactAccount.focuses,1,'An already-open matching conversation is focused');assert.equal(exactAccount.navigations.length,0,'An exact conversation does not reload and discard a draft');
 assert.equal(exactAccount.messages.at(-1).type,'dbc:queue-renter-conversation');assert.equal(exactAccount.messages.at(-1).url,origin+'/account?conversation=general#chat','Even an exact URL queues rather than silently switching');
 const focusFails={url:origin+'/account#chat',postMessage:(message,ports)=>ports[0].postMessage({queued:true}),focus:async()=>{throw Error('Cannot focus');}};
 windows=[focusFails];const openedBeforeFocusFailure=opened.length;assert.equal(await click('/account?rental=abc#chat'),true,'A focus failure falls back to opening the requested conversation');assert.equal(opened.length,openedBeforeFocusFailure+1);assert.equal(opened.at(-1),origin+'/account?rental=abc#chat');
 openFails=true;assert.equal(await click('/account?rental=abc#chat'),false,'The notification stays available if both focusing and opening fail');openFails=false;
 const focusedAccount={url:origin+'/account#profile',focused:true,focuses:0,navigations:[],messages:[],postMessage:(message,ports)=>{focusedAccount.messages.push(message);ports[0].postMessage({queued:true});},navigate:async target=>{focusedAccount.navigations.push(target);return focusedAccount;},focus:async()=>{focusedAccount.focuses++;return focusedAccount;}};
 warmAccount.navigations.length=0;windows=[warmAccount,focusedAccount];await click('/account?rental=abc#chat');assert.equal(focusedAccount.messages.at(-1).url,origin+'/account?rental=abc#chat','A focused account receives the queued target');assert.equal(focusedAccount.navigations.length,0);assert.equal(warmAccount.navigations.length,0);
 focusedAccount.postMessage=()=>{throw Error('uncontrolled');};warmAccount.postMessage=()=>{throw Error('uncontrolled');};assert.equal(await click('/account?rental=abc#chat'),true,'When existing pages cannot accept the target, open the requested conversation in a new window');assert.equal(opened.at(-1),origin+'/account?rental=abc#chat');assert.equal(focusedAccount.navigations.length,0);assert.equal(warmAccount.draft,'Unsaved renter reply');openFails=true;assert.equal(await click('/account?rental=abc#chat'),false,'A target that was not queued or opened is not explicitly discarded');assert.equal(focusedAccount.focuses,2,'If opening also fails, focus an existing account without navigating it');assert.equal(focusedAccount.navigations.length,0);assert.equal(warmAccount.draft,'Unsaved renter reply');openFails=false;
 windows=[];
 assert.equal(await click('/account?conversation=general#chat'),true,'The notification closes after a new window opens');assert.equal(opened.at(-1),origin+'/account?conversation=general#chat');
 const shopper={url:origin+'/gear',navigate:()=>{throw Error('Shopper must never be navigated')}};windows=[shopper];await click('/account?rental=abc#chat');assert.equal(opened.at(-1),origin+'/account?rental=abc#chat');
 const before=opened.length;for(const url of ['/admin#chat','https://evil.example/account#chat','/account?rental=x&rental=y#chat','/account?rental=x&conversation=general#chat','/account?conversation=wrong#chat','/account?secret=1#chat'])await click(url);assert.equal(opened.length,before);
 let push;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice:'verification_approved',title:'Injected title',body:'Private sensitive body',tag:'booking-replacement-tag'})},waitUntil:p=>push=p});await push;assert.equal(shown[0].title,'Verification passed');assert.equal(shown[0].options.body,'Check your booking status.');assert.equal(shown[0].options.tag,'booking-replacement-tag');assert.ok(!JSON.stringify(shown[0].title+shown[0].options.body).match(/Private|Injected|confirmed|document|payment|pickup/i),'Verification success must not be presented as booking confirmation or expose private details.');assert.equal(events.fetch,undefined);
 for(const row of reminders){let pending;events.push({data:{json:()=>row.payload},waitUntil:p=>pending=p});await pending;assert.equal(shown.at(-1).options.tag,row.payload.tag,'Service worker preserves the supplied distinct reminder tag');}
 for(const [notice,title,body] of [
  ['chat_message','New rental reply','Open your rental chat.'],
  ['support_reply','Support replied','Open your support chat.'],
  ['verification_progress','Verification update','Check your account.'],
  ['verification_review','Team review','We’ll update your rental chat.'],
  ['verification_action','Verification action needed','Continue in your account.'],
  ['verification_declined','Verification update','Open your rental chat for next steps.'],
  ['rental_action','Rental action','Review your rental chat.'],
  ['rental_update','Rental update','Check your account.'],
  ['rental_request_approved','Rental request approved','Open rental chat for next steps.'],
  ['rental_request_declined','Rental request declined','Open rental chat to see why.'],
  ['rental_request_closed','Rental request closed','This request won’t go ahead. See why in rental chat.'],
  ['delivery_quote','Delivery quote ready','Review it in your rental chat.'],
  ['delivery_confirmed','Delivery confirmed','Your rental details are updated in chat.'],
  ['delivery_payment','Confirm your delivery','Pay from your rental chat.'],
  ['delivery_quote_declined','Quote declined','Your rental is unchanged. Open chat for options.'],
  ['extension_options','Extension options','Review available items in your rental chat.'],
  ['extension_payment','Extension approved','Pay in your rental chat to confirm.'],
  ['kit_change','Kit change update','Review the items in your rental chat.'],
  ['kit_change_unavailable','Kit change unavailable','Your original kit is unchanged. Open chat for options.'],
  ['rental_price','Rental price proposal','Review and accept in your rental chat.'],
  ['credit_offer','Credit offer ready','Review it in your rental chat.'],
  ['payment_link','Rental link ready','Open your rental chat to continue.'],
  ['gear_recommendation','Gear suggestions','See Gaffer’s picks in your chat.'],
  ['checkout_kit','Kit ready to review','Open the checkout link in your chat.'],
  ['review_invitation','Review your rental','Share feedback in your rental chat.'],
  ['pickup_reminder','Rental starting soon','See your handover details in chat.'],
  ['return_reminder','Return reminder','Check your return details in chat.'],
  ['rental_checkin','How is your rental going?','Let us know in your rental chat.'],
 ]){let pending;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice,title:'Injected title',body:'Private pickup and payment details'})},waitUntil:p=>pending=p});await pending;assert.equal(shown.at(-1).title,title,`${notice} title`);assert.equal(shown.at(-1).options.body,body,`${notice} body`);assert.ok(!JSON.stringify(shown.at(-1).title+shown.at(-1).options.body).match(/Injected|Private|pickup|payment|document/i),`${notice} exposes no private details`);}
 let fallback;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice:'unknown',body:'Private sensitive body'})},waitUntil:p=>fallback=p});await fallback;assert.equal(shown.at(-1).title,'Rental update');assert.equal(shown.at(-1).options.body,'Check your account.');
 console.log('PASS real renter notification handlers and worker: session/account/device ownership, endpoint restrictions, real owner/system chat queue, dedup, preferences, read suppression, retry/lease fencing, generation changes, expired subscriptions, blocked/expired/logout sessions, safe account links and private lock-screen text. Controlled database/transport; no real push delivery.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{for(const[k,value]of Object.entries(prior))if(value===undefined)delete process.env[k];else process.env[k]=value;});

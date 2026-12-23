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
async function scheduledReminder(kind,id,setClock,bookingOptions={}){
 const handlers=load('convex/rentalChatReminders.ts'),{rentalChatReminderPlan}=load('shared/rentalChatReminders.ts');
 const day=Date.UTC(2030,4,1),target=put('bookings',{...rental,_id:id,status:kind==='pickup'?'confirmed':'active',pickedUpAt:kind==='pickup'?undefined:day-86400000,lineItems:[{listingId:'fixture-camera',title:'Camera',qty:1,lineInstanceId:'camera-line',start:day,end:day+86400000,pickupTime:'10:00',returnTime:'18:00'}],...bookingOptions});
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
 const firstSubscription=tables.get('renter_push_subscriptions')[0];
 assert.equal(firstSubscription.bookingEnabled,true,'Booking push alerts are enabled by default on a newly enabled device');
 assert.equal(firstSubscription.messagesEnabled,true,'Chat push alerts are enabled by default on a newly enabled device');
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
 const first=await message();await Promise.all([delivery.deliver.handler(ctx,{deliveryId:first._id}),delivery.deliver.handler(ctx,{deliveryId:first._id})]);assert.equal(sent.length,1);assert.equal(first.status,'sent');assert.equal(sent[0].payload.url,`/account?rental=${rental._id}#chat`);assert.equal(sent[0].payload.notice,'team_reply','A real rental-chat notification distinguishes a team reply from Gaffer');assert.match(sent[0].payload.tag,/^dbc-renter-[A-Za-z0-9_-]{32}$/);assert.ok(!sent[0].payload.tag.includes(String(rental._id)));assert.ok(!JSON.stringify(sent[0]).includes('Private customer'));
 const replayDelivery=await message(),versionBeforeReplay=savedSubscription.updatedAt;await enable();assert.equal(savedSubscription.updatedAt,versionBeforeReplay,'an identical account, session and browser registration is a no-op');const beforeReplay=sent.length;await delivery.deliver.handler(ctx,{deliveryId:replayDelivery._id});assert.equal(replayDelivery.status,'sent');assert.equal(sent.length,beforeReplay+1,'identical registration does not discard a queued renter notification');
 const previousSessionDelivery=await message();put('sessions',{accountId:a._id,token:'a-new-token',expiresAt:Date.now()+3600000});await notifications.subscribe.handler(ctx,{token:'a-new-token',...subscription});const beforeSessionChange=sent.length;await delivery.deliver.handler(ctx,{deliveryId:previousSessionDelivery._id});assert.equal(previousSessionDelivery.status,'skipped');assert.equal(sent.length,beforeSessionChange,'a changed session fences older queued notifications');await enable();
 assert.equal(renterPushNotice('owner',rental._id), 'team_reply');
 assert.equal(renterPushNotice('bot',rental._id), 'gaffer_reply');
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
  await db.patch(rental._id,{status:'confirmed',lineItems:before.lineItems});await delivery.deliver.handler(ctx,{deliveryId:stale._id});assert.equal(stale.status,'skipped','A delayed pickup warning is suppressed when the confirmed pickup is covered');
  await db.patch(rental._id,before);
  const confirmedApproval=await message('system',rental._id,{kind:'verification_update',status:'verified'});
  await db.patch(rental._id,{lineItems:[{start:future,pickupTime:'10:00'}]});
  await delivery.deliver.handler(ctx,{deliveryId:confirmedApproval._id});
  assert.equal(confirmedApproval.status,'skipped','A confirmed rental moved beyond coverage must not send a stale successful verification push');
  const confirmedWarning=await message('system',rental._id,{kind:'verification_update',status:'verified',pickupIssue:'expires'});
  await delivery.deliver.handler(ctx,{deliveryId:confirmedWarning._id});
  assert.equal(confirmedWarning.status,'sent','A confirmed pickup warning relies on current coverage and structured status, regardless of message wording');
  assert.equal(sent.at(-1).payload.notice,'verification_action');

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
 {
  const priorRental={...rental};
  const requestedAt=Date.now();
  await db.patch(rental._id,{status:'pending_verification',idVerifyStatus:'requires_input',diditProviderStatus:'Expired',
    diditSessionId:'restart-session',diditEventId:'expired-event',diditEventAt:requestedAt-1000,
    diditRestartIntent:{sessionId:'restart-session',eventId:'expired-event',eventAt:requestedAt-1000,reason:'Restart requested',requestedAt}});
  const currentRestart=await message('system',rental._id,{kind:'verification_restart_requested',requestedAt});
  await delivery.deliver.handler(ctx,{deliveryId:currentRestart._id});
  assert.equal(currentRestart.status,'sent','The active staff restart notifies the renter');
  const staleRestart=await message('system',rental._id,{kind:'verification_restart_requested',requestedAt});
  await db.patch(rental._id,{diditEventId:'newer-event'});
  await delivery.deliver.handler(ctx,{deliveryId:staleRestart._id});
  assert.equal(staleRestart.status,'skipped','A stale staff restart alert is suppressed at dispatch');
  await db.patch(rental._id,{...priorRental,diditRestartIntent:undefined,diditSessionId:undefined,
    diditEventAt:undefined,diditEventId:undefined,diditProviderStatus:undefined});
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
 {
  const day=Math.floor(Date.now()/86400000)*86400000+10*86400000;
  const currentRental=put("bookings",{...rental,_id:"booking-verification-notice-closure",fulfilment:"pickup",
   idVerifiedAt:Date.now()-1000,lineItems:[{start:day,end:day+86400000,pickupTime:"10:00",returnTime:"18:00"}]});
  const confirmationDuringReturn=put("bookings",{...currentRental,_id:"booking-confirmation-after-return-decision",returnDecision:{}});
  await load('convex/chat.ts').postBookingMessages.handler(ctx,{bookingId:confirmationDuringReturn._id});
  assert.equal(confirmationDuringReturn.chatConfirmationMessageId,undefined,"A return decision blocks a late confirmation from being posted");
  const confirmation={kind:"booking_confirmation",bookingId:currentRental._id,stage:"confirmed",fulfilment:"pickup"};
  await load('convex/chat.ts').postBookingMessages.handler(ctx,{bookingId:currentRental._id});
  const current=tables.get('renter_push_deliveries').at(-1);
  await db.patch(tables.get('renter_notifications').at(-1)._id,{notice:'rental_update'});
  await delivery.deliver.handler(ctx,{deliveryId:current._id});
  assert.equal(current.status,"sent","A valid confirmation still prompts the renter");
  assert.equal(sent.at(-1).payload.notice,'booking_confirmed','A queued generic confirmation gets the specific renter wording');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/Grand Building|10:00|Leo/);
  const sourceConfirmation = await db.get(currentRental.chatConfirmationMessageId);
  assert(sourceConfirmation.meta.scheduleFingerprint,"Booking confirmation stores the exact issued schedule");
  const { renterSafeMessage } = load("convex/lib/renterMessageDisclosure.ts");
  assert.equal(renterSafeMessage(sourceConfirmation,currentRental,true).meta.scheduleFingerprint,undefined,"Internal receipt evidence is not returned in renter metadata");
  const copied=await message('system',currentRental._id,confirmation);
  await delivery.deliver.handler(ctx,{deliveryId:copied._id});
  assert.equal(copied.status,'skipped','A copied confirmation cannot alert even when the booking is current');
  for (const change of [{ pickupTime:"11:00" },{ end:day+2*86400000 },{ listingId:"rescheduled-other-camera" }]) {
   const currentLines=currentRental.lineItems;
   const push=await message("system",currentRental._id,sourceConfirmation.meta);
   const pushedMessage=await db.get(tables.get('renter_notifications').at(-1).messageId);
   await db.patch(currentRental._id,{chatConfirmationMessageId:pushedMessage._id});
   beforeDispatch=async()=>db.patch(currentRental._id,{lineItems:[{...currentLines[0],...change}]});
   const count=attempts.length;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,"skipped","Changed item, clock or date supersedes a queued confirmation");
   assert.equal(attempts.length,count);
   assert.equal(renterSafeMessage(pushedMessage,currentRental,true).confirmationSuperseded,true);
   await db.patch(currentRental._id,{lineItems:currentLines});
  }
  for(const [meta,change] of [
   [confirmation,{fulfilment:"delivery"}],
   [confirmation,{status:"active"}],
   [confirmation,{cancellationDecision:{}}],
   [confirmation,{chatConfirmationMessageId:undefined}],
   [confirmation,{verificationNoticeBlocked:true}],
   [{kind:"verification_update",status:"verified"},{status:"returned"}],
   [{kind:"verification_update",status:"verified"},{status:"cancelled"}],
   [{kind:"verification_update",status:"verified"},{cancellationDecision:{}}],
  ]){
   const push=await message("system",currentRental._id,meta);
   if(meta.kind==='booking_confirmation')await db.patch(currentRental._id,{chatConfirmationMessageId:tables.get('renter_notifications').at(-1).messageId});
   const original=Object.fromEntries(Object.keys(change).map(key=>[key,currentRental[key]]));
   beforeDispatch=async()=>db.patch(currentRental._id,change);
   const count=attempts.length;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,"skipped");
   assert.equal(attempts.length,count,"The obsolete verification or confirmation never reaches the provider");
   await db.patch(currentRental._id,original);
  }
  await db.patch(currentRental._id,{status:"pending_verification",idVerifyStatus:"requires_input"});
  const late=await message("system",currentRental._id,{kind:"verification_update",status:"requires_input"});
  beforeDispatch=async()=>db.patch(currentRental._id,{lineItems:[{start:day-20*86400000,pickupTime:"10:00"}]});
  await delivery.deliver.handler(ctx,{deliveryId:late._id});
  assert.equal(late.status,"skipped","A rental outside its verification window does not ask for documents again");
  const onHire=put('bookings',{...rental,_id:'booking-push-on-hire',status:'active',idVerifiedAt:Date.now()-1000,pickedUpAt:Date.now()-100,
   fulfilment:'pickup',lineItems:[{start:day,end:day+86400000,pickupTime:'10:00',returnTime:'18:00'}]});
  await load('convex/chat.ts').postBookingMessages.handler(ctx,{bookingId:onHire._id});
  const activePush=tables.get('renter_push_deliveries').at(-1);
  await delivery.deliver.handler(ctx,{deliveryId:activePush._id});
  assert.equal(activePush.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'rental_on_hire');
 }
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
  async function review(request,decision,notice,closeApproved) {
   const result=await requests.review.handler(reviewCtx,{token:adminToken,bookingId:requestBooking._id,id:request._id,decision,note:details,...(closeApproved?{closeApproved:true}:{})});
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
   await assert.rejects(requests.review.handler(reviewCtx,{token:adminToken,bookingId:requestBooking._id,id:request._id,decision:'declined',note:details}),/already been reviewed/);
   assert.equal(request.status,'approved','An earlier pending decline cannot silently close an approval or send a closure alert');
   const closed=await review(request,'declined','rental_request_closed',true);
   assert.equal(await deliverDecision(closed,'rental_request_closed'),approvedTag,'Closure replaces an earlier alert for that exact request');
   const declined=await review(createRequest(),'declined','rental_request_declined');
   assert.notEqual(await deliverDecision(declined,'rental_request_declined'),approvedTag,'Other requests in the same rental keep separate alerts');
   const racingRequest=createRequest();
   const pendingApproval=await review(racingRequest,'approved','rental_request_approved');
   const before=attempts.length;
   let closure;
   beforeDispatch=async()=>{closure=await review(racingRequest,'declined','rental_request_closed',true);};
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
   const retryClosure=await review(retryingRequest,'declined','rental_request_closed',true);
   const attemptsBeforeRetry=attempts.length;
   await db.patch(retrying.push._id,{nextAttemptAt:0});
   await delivery.deliver.handler(ctx,{deliveryId:retrying.push._id});
   assert.equal(retrying.push.status,'skipped','A stale approval cannot retry after the request closes');
   assert.equal(attempts.length,attemptsBeforeRetry);
   assert.equal(await deliverDecision(retryClosure,'rental_request_closed'),retryTag);

   const cancelRental=put('bookings',{...rental,_id:'booking-cancellation-push',status:'confirmed',cancellationDecision:undefined});
   const cancelRequest=put('rental_change_requests',{accountId:a._id,bookingId:cancelRental._id,kind:'cancel',status:'approved'});
   const approval=await message('system',cancelRental._id,{type:'rental_change_decision',outcome:'approved',changeRequestId:cancelRequest._id,requestKind:'cancel'});
   await db.patch(cancelRequest._id,{decisionMessageId:tables.get('renter_notifications').at(-1).messageId});
   await delivery.deliver.handler(ctx,{deliveryId:approval._id});
   assert.equal(approval.status,'sent');
   const approvalTopic=sent.at(-1).topic;
   const lateApproval=await message('system',cancelRental._id,{type:'rental_change_decision',outcome:'approved',changeRequestId:cancelRequest._id,requestKind:'cancel'});
   await db.patch(cancelRequest._id,{decisionMessageId:tables.get('renter_notifications').at(-1).messageId});
   const cancelledAt=Date.now();
   beforeDispatch=async()=>{
    await db.patch(cancelRental._id,{status:'cancelled',cancelledAt,cancellationDecision:{changeRequestId:cancelRequest._id}});
    await db.patch(cancelRequest._id,{execution:{status:'applied',operation:'cancellation',operationKey:`cancellation:${cancelRental._id}:${cancelRequest._id}`}});
   };
   await delivery.deliver.handler(ctx,{deliveryId:lateApproval._id});
   assert.equal(lateApproval.status,'skipped','The old approval cannot send after the rental has been cancelled');
   const cancelMeta={kind:'rental_cancellation_complete',cancelledAt,type:'rental_change_applied',changeRequestId:cancelRequest._id};
   const completion=await message('system',cancelRental._id,cancelMeta);
   await delivery.deliver.handler(ctx,{deliveryId:completion._id});
   assert.equal(completion.status,'sent');
   assert.equal(sent.at(-1).payload.notice,'rental_cancelled');
   assert.equal(sent.at(-1).topic,approvalTopic,'The cancellation confirmation replaces the preliminary approval');
   assert.equal(sent.at(-1).payload.url,`/account?rental=${cancelRental._id}#chat`);
   const superseded=await message('system',cancelRental._id,cancelMeta);
   beforeDispatch=()=>db.patch(cancelRental._id,{cancelledAt:cancelledAt-1000});
   await delivery.deliver.handler(ctx,{deliveryId:superseded._id});
   assert.equal(superseded.status,'skipped','The cancellation must still match the exact completed booking');

   const directCancel=put('bookings',{...rental,_id:'booking-direct-cancellation-push',status:'cancelled',cancelledAt,cancellationDecision:undefined});
   const direct=await message('system',directCancel._id,{kind:'rental_cancellation_complete',cancelledAt});
   await delivery.deliver.handler(ctx,{deliveryId:direct._id});
   assert.equal(direct.status,'sent','An admin cancellation without an earlier request also sends confirmation');
   assert.equal(sent.at(-1).payload.notice,'rental_cancelled');
   assert.notEqual(sent.at(-1).topic,approvalTopic);

   const {rentalItemDateFingerprint}=load('convex/lib/rentalEmailQueue.ts');
   const dateRental=put('bookings',{...rental,_id:'booking-reschedule-push',status:'pending_verification',cancellationDecision:undefined});
   const dateRequest=put('rental_change_requests',{accountId:a._id,bookingId:dateRental._id,kind:'dates',status:'approved'});
   const dateApproval=await message('system',dateRental._id,{type:'rental_change_decision',outcome:'approved',changeRequestId:dateRequest._id,requestKind:'dates'});
   await db.patch(dateRequest._id,{decisionMessageId:tables.get('renter_notifications').at(-1).messageId});
   await delivery.deliver.handler(ctx,{deliveryId:dateApproval._id});
   assert.equal(dateApproval.status,'sent');
   const dateApprovalTopic=sent.at(-1).topic;
   const dateMeta={kind:'rental_dates_updated',dateFingerprint:rentalItemDateFingerprint(dateRental),changeRequestId:dateRequest._id};
   const pendingMove=await message('system',dateRental._id,dateMeta);
   await delivery.deliver.handler(ctx,{deliveryId:pendingMove._id});
   assert.equal(pendingMove.status,'skipped','A request with no applied operation cannot advertise new dates');
   const staleDateApproval=await message('system',dateRental._id,{type:'rental_change_decision',outcome:'approved',changeRequestId:dateRequest._id,requestKind:'dates'});
   await db.patch(dateRequest._id,{decisionMessageId:tables.get('renter_notifications').at(-1).messageId});
   beforeDispatch=()=>db.patch(dateRequest._id,{execution:{status:'applied',operation:'reschedule'}});
   await delivery.deliver.handler(ctx,{deliveryId:staleDateApproval._id});
   assert.equal(staleDateApproval.status,'skipped','Applying the move prevents an older approval alert');
   const datesUpdated=await message('system',dateRental._id,dateMeta);
   await delivery.deliver.handler(ctx,{deliveryId:datesUpdated._id});
   assert.equal(datesUpdated.status,'sent','A finished date move can notify while identity checks remain pending');
   assert.equal(sent.at(-1).payload.notice,'rental_dates_updated');
   assert.equal(sent.at(-1).topic,dateApprovalTopic);
   const attemptsBeforeDateChanges=attempts.length;
   const oldLines=dateRental.lineItems;
   const firstMoveReplay=await message('system',dateRental._id,dateMeta);
   beforeDispatch=async()=>{
     await db.patch(dateRental._id,{lineItems:oldLines.map(line=>({...line,end:line.end+86400000}))});
     await message('system',dateRental._id,{...dateMeta,dateFingerprint:rentalItemDateFingerprint(dateRental)});
     await db.patch(dateRental._id,{lineItems:oldLines});
     await message('system',dateRental._id,dateMeta);
   };
   await delivery.deliver.handler(ctx,{deliveryId:firstMoveReplay._id});
   assert.equal(firstMoveReplay.status,'skipped','Returning to the same dates does not reactivate an older queued confirmation');
   for(const changed of [{activeDateStockTransferId:'operation-new-move'},{lineItems:oldLines.map(line=>({...line,end:line.end+86400000}))},{status:'cancelled'}]){
    const queued=await message('system',dateRental._id,dateMeta);
    const original=Object.fromEntries(Object.keys(changed).map(key=>[key,dateRental[key]]));
    beforeDispatch=()=>db.patch(dateRental._id,changed);
    await delivery.deliver.handler(ctx,{deliveryId:queued._id});
    assert.equal(queued.status,'skipped','A later change during dispatch suppresses a stale date update');
    await db.patch(dateRental._id,original);
   }
   assert.equal(attempts.length,attemptsBeforeDateChanges);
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
  const duplicateRental=put('bookings',reviewFixture()),olderInvite=await message('system',duplicateRental._id,{kind:'review_invitation'}),canonicalInvite=await message('system',duplicateRental._id,{kind:'review_invitation'});
  const canonicalNotice=await db.get(canonicalInvite.notificationId);
  assert.ok(canonicalNotice.messageId);
  await db.patch(duplicateRental._id,{reviewInvitationMessageId:canonicalNotice.messageId});
  await delivery.deliver.handler(ctx,{deliveryId:olderInvite._id});
  assert.equal(olderInvite.status,'skipped','A queued push for a duplicate historical invitation cannot notify the same renter again');
  await delivery.deliver.handler(ctx,{deliveryId:canonicalInvite._id});
  assert.equal(canonicalInvite.status,'sent','The current review invitation still sends');
  const unmarkedRental=put('bookings',reviewFixture()),firstLegacyInvite=await message('system',unmarkedRental._id,{kind:'review_invitation'}),secondLegacyInvite=await message('system',unmarkedRental._id,{kind:'review_invitation'});
  await delivery.deliver.handler(ctx,{deliveryId:secondLegacyInvite._id});
  await delivery.deliver.handler(ctx,{deliveryId:firstLegacyInvite._id});
  assert.equal(secondLegacyInvite.status,'skipped','Only the first legacy invitation can send without a booking marker');
  assert.equal(firstLegacyInvite.status,'sent');
  for(const invalidation of [{status:'cancelled'},{status:'no_handover_closed'},{pickedUpAt:undefined},{idVerifyStatus:'requires_input'},{returnDecision:{sendReviewRequest:false}}]){
   const changedRental=put('bookings',reviewFixture()),pending=await message('system',changedRental._id,{kind:'review_invitation'});
   await db.patch(changedRental._id,invalidation);const beforeChange=sent.length;
   await delivery.deliver.handler(ctx,{deliveryId:pending._id});assert.equal(pending.status,'skipped','a review push cannot outlive its rental eligibility');assert.equal(sent.length,beforeChange);
  }
  for (const [collection, facts, reason] of [
    ['rental_damage_cases', {status:'open'}, 'an open return case'],
    ['rental_refunds', {status:'pending'}, 'a pending rental refund'],
    ['booking_change_requests', {type:'extend',status:'awaiting_payment'}, 'an unresolved extension'],
  ]) {
   const changedRental=put('bookings',reviewFixture());
   const pending=await message('system',changedRental._id,{kind:'review_invitation'});
   put(collection,{bookingId:changedRental._id,...facts});
   const beforeChange=sent.length;
   await delivery.deliver.handler(ctx,{deliveryId:pending._id});
   assert.equal(pending.status,'skipped',`A queued review push cannot send after ${reason}`);
   assert.equal(sent.length,beforeChange);
  }
  const changedRetryRental=put('bookings',reviewFixture()),changedRetry=await message('system',changedRetryRental._id,{kind:'review_invitation'});
  failure=503;await delivery.deliver.handler(ctx,{deliveryId:changedRetry._id});assert.equal(changedRetry.status,'provider_retry');
  await db.patch(changedRetryRental._id,{idVerifyStatus:'rejected'});await db.patch(changedRetry._id,{nextAttemptAt:0});failure=0;
  const beforeInvalidRetry=sent.length;await delivery.deliver.handler(ctx,{deliveryId:changedRetry._id});assert.equal(changedRetry.status,'skipped');assert.equal(sent.length,beforeInvalidRetry,'eligibility is rechecked after a failed push before retrying');
  const caseDuringDispatchRental=put('bookings',reviewFixture());
  const caseDuringDispatch=await message('system',caseDuringDispatchRental._id,{kind:'review_invitation'});
  const beforeCaseDuringDispatch=sent.length;
  beforeDispatch=()=>put('rental_damage_cases',{bookingId:caseDuringDispatchRental._id,status:'open'});
  await delivery.deliver.handler(ctx,{deliveryId:caseDuringDispatch._id});
  assert.equal(caseDuringDispatch.status,'skipped','A return case opened after claim suppresses the push at dispatch');
  assert.equal(sent.length,beforeCaseDuringDispatch);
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
   const pickupToDelivery=await scheduledReminder('pickup','push-pickup-upgraded-to-delivery',value=>clock=value,{fulfilment:'pickup'});
   const returnToCollection=await scheduledReminder('return','push-return-upgraded-to-collection',value=>clock=value,{fulfilment:'delivery',deliveryLegs:'one_way'});
   for(const [fixture,chargeChange,expectedMode] of [[pickupToDelivery,{fulfilment:'delivery',deliveryLegs:'one_way'},'pickup'],[returnToCollection,{deliveryLegs:'round_trip'},'return']]){
    clock=fixture.event.dueAt;await db.patch(session._id,{expiresAt:clock+86400000});
    const reminder=await db.get(fixture.row.messageId);
    assert.equal(reminder.meta.reminderHandover,expectedMode);
    beforeDispatch=()=>db.patch(fixture.target._id,chargeChange);
    const beforeUpgrade=attempts.length;await delivery.deliver.handler(ctx,{deliveryId:fixture.push._id});
    assert.equal(fixture.push.status,'skipped','A paid handover-mode change after the push claim invalidates the old instructions');
    assert.equal(attempts.length,beforeUpgrade,'The push provider never receives the stale reminder');
   }
   const currentCollection=await scheduledReminder('return','push-current-collection',value=>clock=value,{fulfilment:'delivery',deliveryLegs:'round_trip'});
   await delivery.deliver.handler(ctx,{deliveryId:currentCollection.push._id});assert.equal(currentCollection.push.status,'sent','A current courier collection reminder is still delivered');
   const replacement=await scheduledReminder('return','push-replaced-return',value=>clock=value,{fulfilment:'delivery',deliveryLegs:'one_way'});
   await delivery.deliver.handler(ctx,{deliveryId:replacement.push._id});assert.equal(replacement.push.status,'sent');
   const firstPush=sent.at(-1);
   clock+=15*60000;await db.patch(replacement.target._id,{deliveryLegs:'round_trip'});
   const handlers=load('convex/rentalChatReminders.ts');
   await handlers.scheduleRentalChatReminders(ctx,replacement.target);
   await handlers.deliver.handler(ctx,{reminderId:replacement.row._id});
   const replacementNotice=(tables.get('renter_notifications')??[]).find(value=>value.messageId===replacement.row.messageId);
   const replacementPush=(tables.get('renter_push_deliveries')??[]).find(value=>value.notificationId===replacementNotice._id);
   assert.notEqual(replacementPush._id,replacement.push._id);
   await delivery.deliver.handler(ctx,{deliveryId:replacementPush._id});
   assert.equal(replacementPush.status,'sent');
   assert.equal(sent.at(-1).payload.tag,firstPush.payload.tag,'An updated handover replaces the earlier lock-screen reminder');
   assert.equal(sent.at(-1).topic,firstPush.topic,'A replacement handover uses the same provider topic');
   const legacyCollection=await scheduledReminder('return','push-legacy-collection-mode',value=>clock=value,{fulfilment:'delivery',deliveryLegs:'round_trip'});
   const legacyCollectionMessage=await db.get(legacyCollection.row.messageId);
   await db.patch(legacyCollectionMessage._id,{meta:{...legacyCollectionMessage.meta,reminderHandover:undefined}});
   await delivery.deliver.handler(ctx,{deliveryId:legacyCollection.push._id});assert.equal(legacyCollection.push.status,'sent','An older reminder with matching original courier wording remains deliverable');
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
   const meta={kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:clock,reminderKey:currentKey,reminderLines:currentPlan.lines,reminderHandover:'pickup'};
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
  {extensionOffer:{quoteStatus:'available',items:[{title:'Sony FX3'}]}},
  {kind:'checkout_cart',path:`/cart/quote/${'a'.repeat(43)}`,items:[{title:'Sony FX3'}]},
  {catalogueItems},
 ];
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[0]),'extension_options','Gaffer extension cards identify extension choices');
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[1]),'checkout_kit','Gaffer checkout cards identify the kit ready to review');
 assert.equal(renterPushNotice('owner',rental._id,actionCardMetas[1]),'checkout_kit','A staff-prepared kit also gets a dedicated notice');
 assert.equal(renterPushNotice('bot',rental._id,actionCardMetas[2]),'gear_recommendation','Gaffer catalogue cards identify gear suggestions');
 assert.equal(renterPushNotice('bot',rental._id,{extensionOffer:{items:[]}}),'gaffer_reply','non-renderable card metadata gets clear Gaffer reply copy');
 assert.equal(renterPushNotice('bot',rental._id,{extensionOffer:{quoteStatus:'unavailable',unavailableItems:[{title:'Sony FX3'}]}}),'gaffer_reply','An unavailable extension is a reply, not an available offer');
 const verified=await message('system',rental._id,{kind:'verification_update',status:'verified'});assert.equal(tables.get('renter_notifications').at(-1).notice,'verification_approved');await delivery.deliver.handler(ctx,{deliveryId:verified._id});assert.equal(sent.at(-1).payload.notice,'verification_approved');assert.notEqual(sent.at(-1).payload.tag,sent[0].payload.tag,'Verification cannot be hidden by a chat message');assert.equal(sent.at(-1).payload.tag,sent.find(row=>row.payload.notice==='verification_declined').payload.tag,'New verification status replaces an outdated one');assert.equal(sent.at(-1).topic,sent.find(row=>row.payload.notice==='verification_declined').topic,'Push-service topic also replaces outdated verification');
 const pendingApprovalPush=await message('system',rental._id,{kind:'verification_update',status:'verified'});await db.patch(rental._id,{diditProviderPendingRevision:1});await delivery.deliver.handler(ctx,{deliveryId:pendingApprovalPush._id});assert.equal(pendingApprovalPush.status,'skipped','a provider update after queuing suppresses an obsolete approval push');await db.patch(rental._id,{diditProviderPendingRevision:undefined});
 const n=tables.get('renter_notifications')[0],dedupCount=tables.get('renter_push_deliveries').length,dedupNotificationCount=tables.get('renter_notifications').length;await queueRenterNotification(ctx,{eventKey:n.eventKey,kind:n.kind,accountId:n.accountId,bookingId:n.bookingId,messageAt:n.messageAt});assert.equal(tables.get('renter_notifications').length,dedupNotificationCount,'An exact event key cannot create a duplicate renter notification');assert.equal(tables.get('renter_push_deliveries').length,dedupCount,'An exact event key cannot fan out duplicate renter device deliveries');
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:false});
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,bookingEnabled:false});
 let preferenceRow=tables.get('renter_push_subscriptions').find(row=>row.deviceId===subscription.deviceId);
 assert.equal(preferenceRow.messagesEnabled,false,'A booking preference change cannot overwrite a message setting from another tab');
 assert.equal(preferenceRow.bookingEnabled,false,'Both independent changes persist');
 const beforeOptedOutBooking=sent.length;
 const optedOutBooking=await message('system');
 await delivery.deliver.handler(ctx,{deliveryId:optedOutBooking._id});
 assert.equal(optedOutBooking.status,'skipped','A renter can opt out of booking push alerts on this device');
 assert.equal(sent.length,beforeOptedOutBooking,'Disabled booking alerts do not reach the device');
 await assert.rejects(notifications.preferences.handler(ctx,{token:'b-token',deviceId:subscription.deviceId,messagesEnabled:true}),'Another account cannot change even one preference');
 await assert.rejects(notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId}),'An empty preference update is rejected');
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,bookingEnabled:true});
 assert.equal(preferenceRow.messagesEnabled,false,'Re-enabling booking notifications preserves message preferences');
 const count=tables.get('renter_push_deliveries').length;await message();assert.equal(tables.get('renter_push_deliveries').length,count);
 const update=await message('system');assert.equal(tables.get('renter_notifications').at(-1).kind,'booking');assert.equal(tables.get('renter_notifications').at(-1).notice,'rental_update');await delivery.deliver.handler(ctx,{deliveryId:update._id});assert.equal(update.status,'sent');assert.equal(sent.at(-1).payload.notice,'rental_update');
 await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:true,bookingEnabled:true});
 {
  const previousChat=await message();
  const legacyChat=await message();
  const previousBooking=await message('system');
  await db.patch(legacyChat._id,{preferenceGeneration:undefined});
  await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:false});
  await notifications.preferences.handler(ctx,{token:'a-token',deviceId:subscription.deviceId,messagesEnabled:true});
  await delivery.deliver.handler(ctx,{deliveryId:previousChat._id});
  assert.equal(previousChat.status,'skipped','Turning chat push back on does not send an older queued alert');
  await delivery.deliver.handler(ctx,{deliveryId:legacyChat._id});
  assert.equal(legacyChat.status,'skipped','Legacy queued alerts also respect a later opt-out');
  await delivery.deliver.handler(ctx,{deliveryId:previousBooking._id});
  assert.equal(previousBooking.status,'sent','A chat preference change does not discard an unrelated booking alert');
 }
 const bot=await message('bot');assert.equal(tables.get('renter_notifications').at(-1).kind,'messages');assert.equal(tables.get('renter_notifications').at(-1).notice,'gaffer_reply');await delivery.deliver.handler(ctx,{deliveryId:bot._id});assert.equal(bot.status,'sent');assert.equal(sent.at(-1).payload.notice,'gaffer_reply');assert.ok(!JSON.stringify(sent.at(-1)).includes('Private customer'));
 assert.equal(sent.at(-1).payload.tag,sent[0].payload.tag,'Ordinary chat replies still collapse per conversation');assert.equal(sent.at(-1).topic,sent[0].topic);
 {
  const {handoverScheduleFingerprint}=load('convex/lib/rentalEmailQueue.ts');
  const {listingId,qty,start,end,pickupTime,returnTime}={...rental.lineItems[0],listingId:'listing-handover-push',qty:1};
  const line={listingId,qty,start,end,pickupTime,returnTime};
  const scheduleRental=put('bookings',{...rental,_id:'booking-handover-push',status:'confirmed',lineItems:[line],pickedUpAt:undefined});
  const meta=leg=>({kind:'rental_handover_applied',leg,schedule:handoverScheduleFingerprint(scheduleRental,leg),changeCount:1});
  const pickup=await message('system',scheduleRental._id,meta('pickup'));
  await delivery.deliver.handler(ctx,{deliveryId:pickup._id});
  assert.equal(pickup.status,'sent');
  const pickupTopic=sent.at(-1).topic;
  assert.equal(sent.at(-1).payload.notice,'pickup_time_updated');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/10:00|listing-handover-push/);
  const changedReturn=await message('system',scheduleRental._id,meta('return'));
  beforeDispatch=()=>db.patch(scheduleRental._id,{lineItems:[{...line,pickupTime:'11:00'}]});
  await delivery.deliver.handler(ctx,{deliveryId:changedReturn._id});
  assert.equal(changedReturn.status,'sent','An independent pickup change does not hide a valid return update');
  assert.equal(sent.at(-1).payload.notice,'return_time_updated');
  assert.notEqual(sent.at(-1).topic,pickupTopic);
  const stalePickup=await message('system',scheduleRental._id,meta('pickup'));
  beforeDispatch=()=>db.patch(scheduleRental._id,{lineItems:[{...line,pickupTime:'12:00'}]});
  const before=attempts.length;
  await delivery.deliver.handler(ctx,{deliveryId:stalePickup._id});
  assert.equal(stalePickup.status,'skipped','A newer pickup time invalidates the older alert');
  assert.equal(attempts.length,before);
  const currentPickup=await message('system',scheduleRental._id,meta('pickup'));
  await delivery.deliver.handler(ctx,{deliveryId:currentPickup._id});
  assert.equal(currentPickup.status,'sent');
  assert.equal(sent.at(-1).topic,pickupTopic,'New pickup alerts replace earlier pickup alerts');
  const firstSlotMessageTime=Date.now();
  const originalClock=Date.now;
  let firstSlot;
  try{
   Date.now=()=>firstSlotMessageTime;
   firstSlot=await message('system',scheduleRental._id,meta('pickup'));
  }finally{Date.now=originalClock;}
  let restoredSlot;
  const attemptsBeforeRestoring=attempts.length;
  beforeDispatch=async()=>{
   Date.now=()=>firstSlotMessageTime;
   try{
    await db.patch(scheduleRental._id,{lineItems:[{...line,pickupTime:'13:00'}]});
    await message('system',scheduleRental._id,meta('pickup'));
    await db.patch(scheduleRental._id,{lineItems:[{...line,pickupTime:'12:00'}]});
    restoredSlot=await message('system',scheduleRental._id,meta('pickup'));
    await message('system',scheduleRental._id,meta('return'));
   }finally{Date.now=originalClock;}
  };
  await delivery.deliver.handler(ctx,{deliveryId:firstSlot._id});
  assert.equal(firstSlot.status,'skipped','Restoring the same pickup slot never reactivates a previous occurrence');
  assert.equal(attempts.length,attemptsBeforeRestoring);
  await delivery.deliver.handler(ctx,{deliveryId:restoredSlot._id});
  assert.equal(restoredSlot.status,'sent','The newest pickup still sends even with a newer return notice');
  assert.equal(sent.at(-1).topic,pickupTopic);

  const request=put('rental_change_requests',{accountId:a._id,bookingId:scheduleRental._id,kind:'handover',status:'approved',requestedHandover:{kind:'pickup',time:'12:00',lineIndexes:[0]}});
  const approvalMeta={type:'rental_change_decision',outcome:'approved',changeRequestId:request._id,requestKind:'handover'};
  async function queueApproval(){
   const approval=await message('system',scheduleRental._id,approvalMeta);
   await db.patch(request._id,{decisionMessageId:tables.get('renter_notifications').at(-1).messageId});
   return approval;
  }
  const approval=await queueApproval();
  await delivery.deliver.handler(ctx,{deliveryId:approval._id});
  assert.equal(approval.status,'sent');
  const approvalTopic=sent.at(-1).topic;
  const completionMeta={...meta('pickup'),type:'rental_change_applied',changeRequestId:request._id};
  const prematureCompletion=await message('system',scheduleRental._id,completionMeta);
  await delivery.deliver.handler(ctx,{deliveryId:prematureCompletion._id});
  assert.equal(prematureCompletion.status,'skipped','A linked handover completion requires an applied request');
  const staleApproval=await queueApproval();
  beforeDispatch=()=>db.patch(request._id,{execution:{status:'applied',operation:'handover'}});
  await delivery.deliver.handler(ctx,{deliveryId:staleApproval._id});
  assert.equal(staleApproval.status,'skipped','The saved handover change suppresses a previously claimed approval');
  const completed=await message('system',scheduleRental._id,completionMeta);
  await delivery.deliver.handler(ctx,{deliveryId:completed._id});
  assert.equal(completed.status,'sent');
  assert.equal(sent.at(-1).topic,approvalTopic,'Completion replaces approval for the same request on the device');
  const wrongLeg=await message('system',scheduleRental._id,{...meta('return'),type:'rental_change_applied',changeRequestId:request._id});
  await delivery.deliver.handler(ctx,{deliveryId:wrongLeg._id});
  assert.equal(wrongLeg.status,'skipped','A pickup request cannot be reused to send a return completion');

  const beforeCollection=await message('system',scheduleRental._id,meta('pickup'));
  beforeDispatch=()=>db.patch(scheduleRental._id,{status:'active',pickedUpAt:Date.now()});
  await delivery.deliver.handler(ctx,{deliveryId:beforeCollection._id});
  assert.equal(beforeCollection.status,'skipped','A recent collection supersedes a pickup update');
  const beforeReturn=await message('system',scheduleRental._id,meta('return'));
  beforeDispatch=()=>db.patch(scheduleRental._id,{status:'returned'});
  await delivery.deliver.handler(ctx,{deliveryId:beforeReturn._id});
  assert.equal(beforeReturn.status,'skipped','A completed return supersedes a return-time alert');
 }
 {
  const startedAt=Date.now()-1000;
  const receipt={paymentIntentId:'pi_security_fixture',stripeRefundId:'re_security_fixture',amountPence:5000,status:'succeeded'};
  const holdReceipt={...receipt,paymentIntentId:'pi_hold_fixture',stripeRefundId:'re_hold_fixture',amountPence:2500};
  const settledStatement={issuedAt:startedAt,depositRefundState:'succeeded',securityRefundedConfirmed:50,holdRefundState:'succeeded',holdRefundAmount:25};
  const returned=put('bookings',{...rental,_id:'booking-security-refund-push',status:'returned',depositAmount:50,
   returnDecision:{startedAt,depositKept:0,capturedHoldRefunds:[{paymentIntentId:holdReceipt.paymentIntentId,amountPence:holdReceipt.amountPence}]},
   returnStatement:{issuedAt:startedAt,depositRefundState:'pending',securityRefundedConfirmed:0},
   depositReturnReceipts:[receipt],depositHoldReturnReceipts:[holdReceipt]});
  const statementMeta={kind:'return_statement_ready',issuedAt:startedAt};
  const statement=await message('system',returned._id,statementMeta);
  await delivery.deliver.handler(ctx,{deliveryId:statement._id});
  assert.equal(statement.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'return_statement_ready');
  const statementTopic=sent.at(-1).topic;
  const suppressed=await message('system',returned._id,statementMeta);
  beforeDispatch=()=>db.patch(returned._id,{returnStatementEmailStatus:'suppressed'});
  await delivery.deliver.handler(ctx,{deliveryId:suppressed._id});
  assert.equal(suppressed.status,'skipped','A stale return statement push respects the latest no-show suppression');
  await db.patch(returned._id,{returnStatementEmailStatus:undefined});
  const refundSuperseded=await message('system',returned._id,statementMeta);
  beforeDispatch=()=>db.patch(returned._id,{returnStatement:settledStatement});
  await delivery.deliver.handler(ctx,{deliveryId:refundSuperseded._id});
  assert.equal(refundSuperseded.status,'skipped','A queued plain statement alert cannot replace a subsequent refund confirmation');
  const meta={kind:'security_refund_confirmed',source:'deposit',amountPence:5000,returnStartedAt:startedAt};
  const settled=await message('system',returned._id,meta);
  await delivery.deliver.handler(ctx,{deliveryId:settled._id});
  assert.equal(settled.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'security_refund_confirmed');
  assert.equal(sent.at(-1).topic,statementTopic,'A subsequent security settlement replaces the statement alert');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/5000|pi_security_fixture|re_security_fixture/);
  const captured=await message('system',returned._id,{...meta,source:'captured_hold',amountPence:2500});
  await delivery.deliver.handler(ctx,{deliveryId:captured._id});
  assert.equal(captured.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'security_refund_confirmed');

  const count=attempts.length;
  for(const [label,change,restore] of [
   ['only pending',()=>db.patch(returned._id,{depositReturnReceipts:[{...receipt,status:'pending'}]}),()=>db.patch(returned._id,{depositReturnReceipts:[receipt]})],
   ['missing provider receipt',()=>db.patch(returned._id,{depositReturnReceipts:[{...receipt,stripeRefundId:undefined}]}),()=>db.patch(returned._id,{depositReturnReceipts:[receipt]})],
   ['statement changed',()=>db.patch(returned._id,{returnStatement:{depositRefundState:'failed',securityRefundedConfirmed:0}}),()=>db.patch(returned._id,{returnStatement:{depositRefundState:'succeeded',securityRefundedConfirmed:50}})],
  ]){
   const push=await message('system',returned._id,meta);
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped',`${label} cannot confirm a security refund`);
   await restore();
  }
  assert.equal(attempts.length,count);
  const failedMeta={...meta,kind:'security_refund_failed',amountPence:1700,refundReference:receipt.stripeRefundId};
  const fullSettlement=returned.returnStatement;
  await db.patch(returned._id,{returnStatement:{...fullSettlement,depositRefundState:'failed'},
    depositReturnReceipts:[{...receipt,status:'failed',amountPence:1700}]});
  const exactFailure=await message('system',returned._id,failedMeta);
  await delivery.deliver.handler(ctx,{deliveryId:exactFailure._id});
  assert.equal(exactFailure.status,'sent','An individual failed security refund can notify even if it is only part of the full return');
  assert.equal(sent.at(-1).payload.notice,'security_refund_failed','A failed security refund gets a specific notification');
  assert.equal(renterPushNotice('owner',returned._id,failedMeta),'team_reply','Untrusted sender metadata cannot impersonate a security alert');
  const legacyFailure=await message('system',returned._id,failedMeta);
  const legacyNotice=tables.get('renter_notifications').find(row=>row._id===legacyFailure.notificationId);
  await db.patch(legacyNotice._id,{notice:'rental_update'});
  await delivery.deliver.handler(ctx,{deliveryId:legacyFailure._id});
  assert.equal(sent.at(-1).payload.notice,'security_refund_failed','Legacy generic alerts use the validated failure copy');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/re_security_fixture/,'Refund provider references remain private');
  const wrongFailure=await message('system',returned._id,{...failedMeta,refundReference:'re_another_refund'});
  await delivery.deliver.handler(ctx,{deliveryId:wrongFailure._id});
  assert.equal(wrongFailure.status,'skipped','A different failed receipt with the same amount cannot authenticate the older message');
  const staleFailure=await message('system',returned._id,failedMeta);
  beforeDispatch=()=>db.patch(returned._id,{returnStatement:fullSettlement,depositReturnReceipts:[receipt]});
  await delivery.deliver.handler(ctx,{deliveryId:staleFailure._id});
  assert.equal(staleFailure.status,'skipped','A completed refund suppresses the previously claimed failure message');
 }
 {
  const refund=put('rental_refunds',{bookingId:rental._id,expectedAccountId:a._id,expectedRecipientEmail:a.email,amountPence:5000,status:'pending'});
  const meta={kind:'rental_refund_status',refundId:refund._id,amountPence:refund.amountPence};
  const processing=await message('system',rental._id,{...meta,status:'processing'});
  await db.patch(tables.get('renter_notifications').at(-1)._id,{notice:'rental_update'});
  await delivery.deliver.handler(ctx,{deliveryId:processing._id});
  assert.equal(processing.status,'sent');
  const first=sent.at(-1);
  assert.equal(first.payload.notice,'refund_processing','A previously queued generic alert gets specific refund wording');
  assert.ok(!JSON.stringify(first).includes(refund._id));
  assert.ok(!JSON.stringify(first).includes(String(refund.amountPence)));

  const attemptsBeforeRefundRace=attempts.length;
  const staleProcessing=await message('system',rental._id,{...meta,status:'processing'});
  beforeDispatch=()=>db.patch(refund._id,{status:'succeeded'});
  await delivery.deliver.handler(ctx,{deliveryId:staleProcessing._id});
  assert.equal(staleProcessing.status,'skipped','A completed refund cannot send a processing alert after claim');
  const mismatchedAmount=await message('system',rental._id,{...meta,status:'provider_confirmed',amountPence:4000});
  await delivery.deliver.handler(ctx,{deliveryId:mismatchedAmount._id});
  assert.equal(mismatchedAmount.status,'skipped');
  const wrongAccount=await message('system',rental._id,{...meta,status:'provider_confirmed'});
  beforeDispatch=()=>db.patch(refund._id,{expectedRecipientEmail:b.email});
  await delivery.deliver.handler(ctx,{deliveryId:wrongAccount._id});
  assert.equal(wrongAccount.status,'skipped','A changed contact suppresses the refund alert');
  await db.patch(refund._id,{expectedRecipientEmail:a.email});
  assert.equal(attempts.length,attemptsBeforeRefundRace);

  const confirmed=await message('system',rental._id,{...meta,status:'provider_confirmed'});
  await delivery.deliver.handler(ctx,{deliveryId:confirmed._id});
  assert.equal(confirmed.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'refund_confirmed');
  assert.equal(sent.at(-1).payload.tag,first.payload.tag,'The latest status replaces the previous alert for this refund');

  const staleSuccess=await message('system',rental._id,{...meta,status:'provider_confirmed'});
  beforeDispatch=()=>db.patch(refund._id,{refundStatusConflict:true});
  await delivery.deliver.handler(ctx,{deliveryId:staleSuccess._id});
  assert.equal(staleSuccess.status,'skipped');
  const review=await message('system',rental._id,{...meta,status:'needs_review'});
  await delivery.deliver.handler(ctx,{deliveryId:review._id});
  assert.equal(review.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'refund_needs_review');
  assert.equal(sent.at(-1).topic,first.topic);

  const partial=put('rental_refunds',{bookingId:rental._id,amountPence:5000,status:'pending',parts:[{status:'succeeded',amountPence:2000}]});
  const partialMeta={...meta,refundId:partial._id,status:'processing',settledAmountPence:2000};
  const stalePartial=await message('system',rental._id,partialMeta);
  beforeDispatch=()=>db.patch(partial._id,{parts:[{status:'succeeded',amountPence:3000}]});
  await delivery.deliver.handler(ctx,{deliveryId:stalePartial._id});
  assert.equal(stalePartial.status,'skipped','Older progress cannot replace the latest partial refund update');
  const currentPartial=await message('system',rental._id,{...partialMeta,settledAmountPence:3000});
  await delivery.deliver.handler(ctx,{deliveryId:currentPartial._id});
  assert.equal(currentPartial.status,'sent');
  assert.notEqual(sent.at(-1).topic,first.topic,'A separate refund has its own alert group');
  await db.delete(refund._id);
  await db.delete(partial._id);
 }
 {
  const start=Math.floor(Date.now()/86400000)*86400000+10*86400000;
  const listing=put('listings',{title:'Sony FX3'});
  const line={title:listing.title,listingId:listing._id,qty:1,start,end:start,pickupTime:'10:00',returnTime:'18:00'};
  const booked=put('bookings',{...rental,_id:'booking-gaffer-extension-push',status:'confirmed',idVerifiedAt:Date.now()-10000,
   pickedUpAt:undefined,returnDecision:undefined,cancellationDecision:undefined,lineItems:[line]});
  const item={index:0,listingId:line.listingId,qty:line.qty,originalEnd:line.end,originalReturnTime:line.returnTime,title:line.title};
  const meta={extensionOffer:{bookingId:booked._id,quoteStatus:'available',items:[item]}};
  const botAction=await message('bot',booked._id,meta);
  assert.equal(tables.get('renter_notifications').at(-1).notice,'extension_options');
  await delivery.deliver.handler(ctx,{deliveryId:botAction._id});
  assert.equal(botAction.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'extension_options');
  assert.notEqual(sent.at(-1).payload.tag,sent[0].payload.tag);
  assert.notEqual(sent.at(-1).topic,sent[0].topic);
  assert.ok(!JSON.stringify(sent.at(-1)).includes('Sony FX3'));

  const unavailable=await message('bot',booked._id,{extensionOffer:{bookingId:booked._id,quoteStatus:'unavailable',unavailableItems:[item]}});
  await db.patch(tables.get('renter_notifications').at(-1)._id,{notice:'extension_options'});
  await delivery.deliver.handler(ctx,{deliveryId:unavailable._id});
  assert.equal(unavailable.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'gaffer_reply','An old queued unavailable answer still reaches the renter with neutral copy');

  const before=attempts.length;
  const copied=await message('bot',booked._id,{extensionOffer:{...meta.extensionOffer,bookingId:rental._id}});
  await delivery.deliver.handler(ctx,{deliveryId:copied._id});
  assert.equal(copied.status,'skipped','A card from a different rental cannot trigger a push');
  for(const [label,change,restore] of [
   ['changed date',()=>db.patch(booked._id,{lineItems:[{...line,end:start+86400000}]}),()=>db.patch(booked._id,{lineItems:[line]})],
   ['changed time',()=>db.patch(booked._id,{lineItems:[{...line,returnTime:'17:00'}]}),()=>db.patch(booked._id,{lineItems:[line]})],
   ['changed quantity',()=>db.patch(booked._id,{lineItems:[{...line,qty:2}]}),()=>db.patch(booked._id,{lineItems:[line]})],
   ['open request',()=>db.patch(booked._id,{activeExtensionId:'new-extension'}),()=>db.patch(booked._id,{activeExtensionId:undefined})],
   ['closed rental',()=>db.patch(booked._id,{status:'returned'}),()=>db.patch(booked._id,{status:'confirmed'})],
  ]){
   const push=await message('bot',booked._id,meta);
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped',`A ${label} between claim and dispatch stops the extension notice`);
   await restore();
  }
  assert.equal(attempts.length,before);
 }
 {
  const offerStart=Math.floor(Date.now()/86400000)*86400000+10*86400000;
  const offerRental=put('bookings',{...rental,_id:'booking-action-offer-push',status:'confirmed',idVerifiedAt:Date.now()-10000,
   pickedUpAt:undefined,returnDecision:undefined,cancellationDecision:undefined,
   lineItems:[{start:offerStart,end:offerStart,pickupTime:'10:00',returnTime:'18:00'}]});
  const exchangeEnv={
   ADMIN_TOKEN:'exchange-fixture-admin', RENTAL_ITEM_SWAP_ENABLED:'true', SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true',
   SHARED_STOCK_AUTHORITY_READY:'enabled', RMV2_WEBHOOK_URL:'https://fixture.convex.site/dbcinema/booking-sync',
   SHARED_STOCK_WEBSITE_SECRET:'fixture-secret-with-no-network-access',
  };
  const previousExchangeEnv=Object.fromEntries(Object.keys(exchangeEnv).map(key=>[key,process.env[key]]));
  Object.assign(process.env,exchangeEnv);
  try{
   const swapState=load('convex/rentalSwapState.ts');
   const start=offerStart+24*86400000,end=start+86400000;
   const exchangeAccount=put('accounts',{email:'exchange-push@fixture.invalid'});
   const exchangeToken='exchange-renter-token';
   put('sessions',{accountId:exchangeAccount._id,token:exchangeToken,expiresAt:Date.now()+3600000});
   await notifications.subscribe.handler(ctx,{...subscription,token:exchangeToken,deviceId:'exchange-device',endpoint:'https://fcm.googleapis.com/fcm/send/exchange-fixture'});
   const currentUnit=put('inventory_units',{name:'Current kit',quantityOwned:1});
   const replacementUnit=put('inventory_units',{name:'Replacement kit',quantityOwned:1});
   const currentKit=put('listings',{title:'Current kit',active:true,depositAmount:100,pricing:{daily:10},components:[{inventoryUnitId:currentUnit._id,qty:1}]});
   const replacementKit=put('listings',{title:'Replacement kit',active:true,depositAmount:100,pricing:{daily:10},components:[{inventoryUnitId:replacementUnit._id,qty:1}]});
   const line={listingId:currentKit._id,title:currentKit.title,start,end,qty:1,lineTotal:20,lineInstanceId:'7c33a453-3a94-41e4-915b-90f0c3407232'};
   const exchangeRental=put('bookings',{
    ...offerRental,_id:'booking-exchange-push',status:'active',subtotal:20,total:20,depositAmount:0,
    accountId:exchangeAccount._id,guestEmail:exchangeAccount.email,
    pickupTime:'09:00',returnTime:'18:00',pricingVersion:'single-benefit-v1',benefitKind:'none',fundingIdentityVersion:'line-id-v1',
    creditAllocations:[],checkoutLineCreditSources:[],
    checkoutLineFunding:[{lineInstanceId:line.lineInstanceId,listingId:currentKit._id,start,end,qty:1,gross:20,discount:0,membershipCredit:0,accountCredit:0,card:20}],
    lineItems:[line],replacementValues:[{listingId:currentKit._id,unitPence:10000}],itemPaymentLedgerVersion:1,
    itemPaymentLedger:[{listingId:currentKit._id,qty:1,sources:[{paymentIntentId:'pi_original',amountPence:2000}]}],
   });
   put('reservations',{bookingId:exchangeRental._id,listingId:currentKit._id,inventoryUnitId:currentUnit._id,start,end,qty:1,source:'site',status:'active'});
   const sharedStock=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
   const args={token:exchangeEnv.ADMIN_TOKEN,bookingId:exchangeRental._id,lineIndex:0,newListingId:replacementKit._id,exchangeTime:{day:end,time:'17:00'}};
   await db.patch(exchangeRental._id,{status:'confirmed'});
   const previewSwap=await swapState.previewForAdmin.handler(ctx,args);
   assert.equal(previewSwap.ok,true,previewSwap.error);
   const {itemSelectionKey}=load('convex/lib/rentalRequestItems.ts');
   const linkedRequest=put('rental_change_requests',{requestId:'linked-item-push-fixture-01',bookingId:exchangeRental._id,accountId:exchangeAccount._id,
    kind:'items',status:'approved',requestedItems:{lineIndexes:[0],selections:[{originalIndex:0,...line,snapshotKey:itemSelectionKey(line)}]}});
   const swapId=await swapState.propose.handler(ctx,{...args,requestId:'push-swap-fixture-01',linkedChangeRequestId:linkedRequest.requestId,quoteSnapshot:previewSwap.quoteSnapshot,confirmed:true});
   const proposal=await db.get(swapId);
   async function kitMessage(meta){
    await postRentalMessage(ctx,{accountId:exchangeAccount._id,bookingId:exchangeRental._id,sender:'system',text:'Equipment change',meta});
    return tables.get('renter_push_deliveries').at(-1);
   }
   const swapMeta={kind:'rental_item_swap',swapId:proposal._id};
   const current=await kitMessage(swapMeta);
   await delivery.deliver.handler(ctx,{deliveryId:current._id});
   assert.equal(current.status,'sent','The exact current equipment proposal still reaches the renter');
   const proposalTopic=sent.at(-1).topic;
   const accepted=await kitMessage(swapMeta);
   beforeDispatch=async()=>db.patch(proposal._id,{status:'accepted'});
   const before=attempts.length;
   await delivery.deliver.handler(ctx,{deliveryId:accepted._id});
   assert.equal(accepted.status,'skipped','Acceptance between claim and dispatch suppresses an obsolete proposal alert');
   assert.equal(attempts.length,before);
   await db.patch(proposal._id,{status:'awaiting_acceptance'});
   for(const [label,change,restore] of [
    ['replacement price',()=>db.patch(replacementKit._id,{pricing:{daily:12}}),()=>db.patch(replacementKit._id,{pricing:{daily:10}})],
    ['replacement availability',()=>db.patch(replacementUnit._id,{quantityOwned:0}),()=>db.patch(replacementUnit._id,{quantityOwned:1})],
    ['stock authority',()=>{process.env.SHARED_STOCK_AUTHORITY_READY='disabled';},()=>{process.env.SHARED_STOCK_AUTHORITY_READY='enabled';}],
    ['linked request status',()=>db.patch(linkedRequest._id,{status:'declined'}),()=>db.patch(linkedRequest._id,{status:'approved'})],
   ]){
    const obsolete=await kitMessage(swapMeta);
    beforeDispatch=change;
    await delivery.deliver.handler(ctx,{deliveryId:obsolete._id});
    assert.equal(obsolete.status,'skipped','A changed '+label+' suppresses an already claimed equipment proposal');
    await restore();
   }
   assert.equal(attempts.length,before);
   await db.patch(exchangeRental._id,{activeItemSwapId:undefined});
   const {rentalItemDateFingerprint}=load('convex/lib/rentalEmailQueue.ts');
   const committedLines=exchangeRental.lineItems;
   const confirmationSentAt=Date.now();
   await db.patch(proposal._id,{status:'applied'});
   const receipt=put('swap_stock_applied_receipts',{bookingId:exchangeRental._id,swapId:proposal._id,deliveryState:'pending',confirmationSentAt});
   const swapConfirmation={kind:'rental_item_swap_confirmed',swapId:proposal._id,confirmationSentAt,kitFingerprint:rentalItemDateFingerprint(exchangeRental)};
   const pendingStock=await kitMessage(swapConfirmation);
   await delivery.deliver.handler(ctx,{deliveryId:pendingStock._id});
   assert.equal(pendingStock.status,'skipped','A completed proposal without Manager acknowledgement cannot send a confirmation');
   await db.patch(receipt._id,{deliveryState:'acknowledged'});
   const confirmed=await kitMessage(swapConfirmation);
   await delivery.deliver.handler(ctx,{deliveryId:confirmed._id});
   assert.equal(confirmed.status,'sent');
   assert.equal(sent.at(-1).payload.notice,'kit_change_confirmed');
   assert.equal(sent.at(-1).topic,proposalTopic,'Confirmed equipment replaces the proposal on the same thread topic');
   assert.doesNotMatch(JSON.stringify(sent.at(-1)),/10:00|18:00|rental_item_swaps/);
   const attemptsAfterSwap=attempts.length;
   for(const [change,restore] of [
    [()=>db.patch(receipt._id,{stockRisk:true}),()=>db.patch(receipt._id,{stockRisk:undefined})],
    [()=>db.patch(exchangeRental._id,{lineItems:[{...committedLines[0],end:end+86400000}]}),()=>db.patch(exchangeRental._id,{lineItems:committedLines})],
    [()=>db.patch(exchangeRental._id,{activeItemSwapId:proposal._id}),()=>db.patch(exchangeRental._id,{activeItemSwapId:undefined})],
   ]){
    const push=await kitMessage(swapConfirmation);
    beforeDispatch=change;
    await delivery.deliver.handler(ctx,{deliveryId:push._id});
    assert.equal(push.status,'skipped','A newly changed stock or kit state suppresses the confirmation');
    await restore();
   }
   assert.equal(attempts.length,attemptsAfterSwap);
   await db.delete(receipt._id);
   await db.patch(exchangeRental._id,{status:'active'});

   const preview=await swapState.previewActiveForAdmin.handler(ctx,args);
   assert.equal(preview.ok,true,'Active exchange fixture must pass the real admin quote checks');
   const exchangeId=await swapState.saveActiveExchangeDraft.handler(ctx,{...args,quoteSnapshot:preview.quoteSnapshot,requestId:'push-exchange-fixture-01'});
   await swapState.sendActiveExchangeDraft.handler(ctx,{token:args.token,id:exchangeId});
   const currentEstimate=tables.get('renter_push_deliveries').at(-1);
   await delivery.deliver.handler(ctx,{deliveryId:currentEstimate._id});
   assert.equal(currentEstimate.status,'sent','A fresh active exchange estimate reaches the renter');
   const exchangeMeta={kind:'active_exchange_estimate',exchangeId};
   const attemptsAfterEstimate=attempts.length;
   for(const [label,change,restore] of [
    ['changed return time',()=>db.patch(exchangeRental._id,{returnTime:'17:30'}),()=>db.patch(exchangeRental._id,{returnTime:'18:00'})],
    ['unavailable replacement',()=>db.patch(replacementKit._id,{active:false}),()=>db.patch(replacementKit._id,{active:true})],
    ['disabled swap feature',()=>{process.env.RENTAL_ITEM_SWAP_ENABLED='false';},()=>{process.env.RENTAL_ITEM_SWAP_ENABLED='true';}],
   ]){
    const pending=await kitMessage(exchangeMeta);
    beforeDispatch=change;
    await delivery.deliver.handler(ctx,{deliveryId:pending._id});
    assert.equal(pending.status,'skipped',`An active exchange with ${label} is suppressed before transport`);
    await restore();
   }
   const lostStock=await kitMessage(exchangeMeta);
   beforeDispatch=()=>db.patch(replacementUnit._id,{quantityOwned:0});
   await delivery.deliver.handler(ctx,{deliveryId:lostStock._id});
   assert.equal(lostStock.status,'skipped','A depleted replacement inventory unit stops an already claimed notification');
   const expired=await kitMessage(exchangeMeta);
   await db.patch(replacementUnit._id,{quantityOwned:1});
   await db.patch(exchangeId,{expiresAt:Date.now()-1});
   await delivery.deliver.handler(ctx,{deliveryId:expired._id});
   assert.equal(expired.status,'skipped','Expired exchange estimates cannot prompt follow-up');
   assert.equal(attempts.length,attemptsAfterEstimate);
   await db.delete(sharedStock._id);
  }finally{
   for(const [key,value] of Object.entries(previousExchangeEnv)){
    if(value===undefined)delete process.env[key];else process.env[key]=value;
   }
  }
  const lateEnv={ADMIN_TOKEN:'late-push-admin',STRIPE_SECRET_KEY:'sk_test_notification_fixture',RENTAL_LATE_EXTENSION_ENABLED:'true'};
  const previousLateEnv=Object.fromEntries(Object.keys(lateEnv).map(key=>[key,process.env[key]]));
  Object.assign(process.env,lateEnv);
  try{
   const extensions=load('convex/rentalExtensions.ts');
   const DAY=86400000,today=load('src/lib/cancellationPolicy.ts').londonStartOfDay(Date.now());
   const start=today-4*DAY,end=today-3*DAY;
   const account=put('accounts',{email:'late-push@fixture.invalid'});
   const token='late-push-token';
   put('sessions',{accountId:account._id,token,expiresAt:Date.now()+3600000});
   await notifications.subscribe.handler(ctx,{...subscription,token,deviceId:'late-push-device',endpoint:'https://fcm.googleapis.com/fcm/send/late-push'});
   const unit=put('inventory_units',{name:'Late kit',quantityOwned:1});
   const listing=put('listings',{title:'Late kit',active:true,depositAmount:100,pricing:{daily:10},components:[{inventoryUnitId:unit._id,qty:1}]});
   const line={listingId:listing._id,title:listing.title,start,end,qty:1,dailyRate:10,lineTotal:10};
   const lateRental=put('bookings',{...rental,_id:'bookings-late-offer-push',accountId:account._id,guestEmail:account.email,status:'active',
    paidConfirmedAt:start-DAY,idVerifiedAt:start-DAY,pickupTime:'09:00',returnTime:'17:00',lineItems:[line]});
   put('reservations',{bookingId:lateRental._id,listingId:listing._id,inventoryUnitId:unit._id,start,end,qty:1,source:'site',status:'active'});
   const sharedStock=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
   const args={token:lateEnv.ADMIN_TOKEN,bookingId:lateRental._id,lateDays:1,targetEnd:today+DAY,requestedReturnTime:'17:00'};
   const quote=await extensions.adminLateQuote.handler(ctx,args);
   assert.equal(quote.available,true,quote.reason);
   const {requestId}=await extensions.createAdminLateOffer.handler(ctx,{...args,requestKey:'late-notice-fixture-01',expectedFingerprint:quote.quoteFingerprint,approvalReason:'Documented overdue rental'});
   const lateMessage=tables.get('messages').find(row=>row.meta?.requestId===requestId);
   assert.match(lateMessage.meta.fingerprint,/^[a-f0-9]{64}$/);
   const currentLate=tables.get('renter_push_deliveries').at(-1);
   await delivery.deliver.handler(ctx,{deliveryId:currentLate._id});
   assert.equal(currentLate.status,'sent','A valid committed late offer reaches the renter');
   const issuedAttempts=attempts.length;
   async function repeatLateMessage(meta=lateMessage.meta){
    await postRentalMessage(ctx,{accountId:account._id,bookingId:lateRental._id,sender:'system',text:'Late return offer',meta});
    return tables.get('renter_push_deliveries').at(-1);
   }
   const superseded=await repeatLateMessage({...lateMessage.meta,fingerprint:'0'.repeat(64)});
   await delivery.deliver.handler(ctx,{deliveryId:superseded._id});
   assert.equal(superseded.status,'skipped','A late offer with a different message quote never asks for payment');
   for(const [label,change,restore] of [
    ['new listing price',()=>db.patch(listing._id,{pricing:{daily:12}}),()=>db.patch(listing._id,{pricing:{daily:10}})],
    ['loss of extension stock',()=>db.patch(unit._id,{quantityOwned:0}),()=>db.patch(unit._id,{quantityOwned:1})],
    ['changed return time',()=>db.patch(lateRental._id,{returnTime:'18:00'}),()=>db.patch(lateRental._id,{returnTime:'17:00'})],
   ]){
    const obsolete=await repeatLateMessage();
    beforeDispatch=change;
    await delivery.deliver.handler(ctx,{deliveryId:obsolete._id});
    assert.equal(obsolete.status,'skipped',`A ${label} blocks the already claimed notification`);
    await restore();
   }
   const accepted=await repeatLateMessage();
   beforeDispatch=()=>extensions.acceptAdminLateOffer.handler(ctx,{token,requestId,expectedFingerprint:lateMessage.meta.fingerprint,accepted:true});
   await delivery.deliver.handler(ctx,{deliveryId:accepted._id});
   assert.equal(accepted.status,'skipped','Acceptance stops the original alert even while the offer still awaits admin approval');
   assert.equal((await db.get(requestId)).status,'pending');
   assert.equal(attempts.length,issuedAttempts);
   await db.delete(sharedStock._id);
  }finally{
   for(const [key,value] of Object.entries(previousLateEnv)){
    if(value===undefined)delete process.env[key];else process.env[key]=value;
   }
  }
  const {creditOfferFingerprint}=load('convex/lib/rentalCreditPolicy.ts');
  const flag=process.env.CUSTOMER_BOOKING_ACTIONS;
  process.env.CUSTOMER_BOOKING_ACTIONS='true';
  try{
   const day=Math.floor(Date.now()/86400000)*86400000+10*86400000;
   await db.patch(offerRental._id,{lineItems:[{start:day,end:day,pickupTime:'10:00',returnTime:'18:00'}]});
   const credit=put('rental_credit_offers',{accountId:a._id,bookingId:offerRental._id,status:'offered',expiresAt:Date.now()+60000,fingerprint:creditOfferFingerprint(offerRental)});
   const creditMeta={kind:'full_credit_offer',offerId:credit._id};
   const currentCredit=await message('bot',offerRental._id,creditMeta);
   await delivery.deliver.handler(ctx,{deliveryId:currentCredit._id});
   assert.equal(currentCredit.status,'sent');
   const stale=await message('bot',offerRental._id,creditMeta);
   await db.patch(credit._id,{status:'accepted'});
   await delivery.deliver.handler(ctx,{deliveryId:stale._id});
   assert.equal(stale.status,'skipped','Previously selected cancellation credit cannot be offered again by delayed push');
  }finally{if(flag===undefined)delete process.env.CUSTOMER_BOOKING_ACTIONS;else process.env.CUSTOMER_BOOKING_ACTIONS=flag;}
 }
 {
  const previousTotal=rental.total;
  await db.patch(rental._id,{total:90,depositAmount:0});
  const proposal=put('rental_price_adjustments',{accountId:a._id,bookingId:rental._id,status:'awaiting_acceptance',expiresAt:Date.now()+60000,
   currentTotal:90,newTotal:110,delta:20});
  await db.patch(rental._id,{activePriceAdjustmentId:proposal._id});
  const meta={type:'rental_price_proposal',priceAdjustmentId:proposal._id};
  const current=await message('system',rental._id,meta);
  await delivery.deliver.handler(ctx,{deliveryId:current._id});
  assert.equal(current.status,'sent','The active price proposal notifies the renter');
  assert.equal(sent.at(-1).payload.notice,'rental_price');
  const racing=await message('system',rental._id,meta);
  beforeDispatch=()=>db.patch(proposal._id,{status:'accepted'});
  const attemptsBeforeAcceptance=attempts.length;
  await delivery.deliver.handler(ctx,{deliveryId:racing._id});
  assert.equal(racing.status,'skipped','Acceptance after claim skips the obsolete request to accept');
  assert.equal(attempts.length,attemptsBeforeAcceptance);
  await db.patch(proposal._id,{status:'awaiting_acceptance'});
  const legacy=await message('system',rental._id,meta);
  const legacyNotice=tables.get('renter_notifications').at(-1);
  await db.patch(legacyNotice._id,{notice:'rental_update'});
  await delivery.deliver.handler(ctx,{deliveryId:legacy._id});
  assert.equal(legacy.status,'sent','An open legacy price proposal still sends');
  assert.equal(sent.at(-1).payload.notice,'rental_price','A legacy generic notice uses the price proposal wording');
  const originalPriceChanged=await message('system',rental._id,meta);
  beforeDispatch=()=>db.patch(rental._id,{total:95});
  await delivery.deliver.handler(ctx,{deliveryId:originalPriceChanged._id});
  assert.equal(originalPriceChanged.status,'skipped','A stale additional-payment proposal cannot alert after the underlying rental amount changes');
  await db.patch(rental._id,{total:90});
  const refundInProgress=await message('system',rental._id,meta);
  let blockingRefund;
  beforeDispatch=()=>{blockingRefund=put('rental_refunds',{bookingId:rental._id,status:'pending',amountPence:300});};
  await delivery.deliver.handler(ctx,{deliveryId:refundInProgress._id});
  assert.equal(refundInProgress.status,'skipped','A refund in progress stops the previously claimed price proposal push');
  await db.delete(blockingRefund._id);
  const blocked=await message('system',rental._id,meta);
  await db.patch(rental._id,{cancellationDecision:{operationId:'fixture-cancellation'}});
  await delivery.deliver.handler(ctx,{deliveryId:blocked._id});
  assert.equal(blocked.status,'skipped','A cancellation in progress blocks the obsolete proposal alert');
  await db.patch(rental._id,{cancellationDecision:undefined});
  for(const changed of [{status:'withdrawn'},{expiresAt:Date.now()-1},{accountId:b._id},{bookingId:'other-booking'}]){
   await db.patch(proposal._id,{accountId:a._id,bookingId:rental._id,status:'awaiting_acceptance',expiresAt:Date.now()+60000});
   const obsolete=await message('system',rental._id,meta);
   await db.patch(proposal._id,changed);
   await delivery.deliver.handler(ctx,{deliveryId:obsolete._id});
   assert.equal(obsolete.status,'skipped','Only the exact unexpired proposal can request acceptance');
  }
  await db.patch(proposal._id,{bookingId:rental._id});
  const replaced=await message('system',rental._id,meta);
  await db.patch(rental._id,{activePriceAdjustmentId:undefined});
  await delivery.deliver.handler(ctx,{deliveryId:replaced._id});
  assert.equal(replaced.status,'skipped','A proposal displaced by another operation cannot alert');
  await db.patch(rental._id,{total:previousTotal});
 }
 {
  const day=Math.floor(Date.now()/86400000)*86400000+10*86400000;
  const additionBooking=put('bookings',{...rental,_id:'booking-addition-paylink',status:'confirmed',idVerifiedAt:Date.now()-10000,pickupTime:'10:00',
   pickedUpAt:undefined,returnDecision:undefined,cancellationDecision:undefined,lineItems:[{start:day,end:day,pickupTime:'10:00',returnTime:'18:00'}]});
  const sessionId='cs_test_addition_notification_fixture';
  const paymentUrl=`https://checkout.stripe.com/c/pay/${sessionId}`;
  const enquiry=put('messages',{bookingId:additionBooking._id,accountId:a._id,sender:'renter',meta:{kind:'equipment_addition_enquiry'}});
  const line=put('rental_additions',{bookingId:additionBooking._id,customerAccountId:a._id,enquiryMessageId:enquiry._id,status:'awaiting_acceptance',createdAt:Date.now(),start:day});
  await db.patch(additionBooking._id,{activeAdditionId:line._id});
  const quoteMeta={kind:'equipment_enquiry_quote',additionId:line._id};
  const quoteReady=await message('system',additionBooking._id,quoteMeta);
  await db.patch(tables.get('renter_notifications').at(-1)._id,{notice:'rental_update'});
  await delivery.deliver.handler(ctx,{deliveryId:quoteReady._id});
  assert.equal(quoteReady.status,'sent','The active quote for the original enquiry reaches the renter');
  assert.equal(sent.at(-1).payload.notice,'equipment_quote_ready');
  const quoteTopic=sent.at(-1).topic;
  const quoteAttempts=attempts.length;
  for(const [label,change,restore] of [
   ['foreign enquiry',()=>db.patch(enquiry._id,{accountId:b._id}),()=>db.patch(enquiry._id,{accountId:a._id})],
   ['withdrawal',()=>db.patch(line._id,{withdrawalRequestedAt:Date.now()}),()=>db.patch(line._id,{withdrawalRequestedAt:undefined})],
   ['accepted quote',()=>db.patch(line._id,{quoteAcceptance:{accountId:a._id}}),()=>db.patch(line._id,{quoteAcceptance:undefined})],
   ['expired acceptance',()=>db.patch(line._id,{createdAt:Date.now()-23*3600000}),()=>db.patch(line._id,{createdAt:Date.now()})],
  ]){
   const push=await message('system',additionBooking._id,quoteMeta);
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped',`An equipment quote with ${label} cannot send`);
   await restore();
  }
  assert.equal(attempts.length,quoteAttempts);
  await db.patch(line._id,{sessionId,paymentUrl,status:'awaiting_payment'});
  const meta={kind:'paylink',additionId:line._id,url:paymentUrl};
  const ready=await message('system',additionBooking._id,meta);
  await delivery.deliver.handler(ctx,{deliveryId:ready._id});
  assert.equal(ready.status,'sent','A live item-addition link still reaches the exact renter');
  assert.equal(sent.at(-1).payload.notice,'equipment_payment_ready');
  assert.equal(sent.at(-1).topic,quoteTopic,'Payment readiness replaces the original quote alert');
  assert(!JSON.stringify(sent.at(-1)).includes(paymentUrl),'The actual payment URL stays inside chat');
  for(const change of [{withdrawalRequestedAt:Date.now()},{status:'applied'},{customerAccountId:b._id},
   {sessionId:'cs_test_other'},{createdAt:Date.now()-86400000},{paymentIntentId:'pi_fixture'},{recoveryNeedsReview:true}]){
   const push=await message('system',additionBooking._id,meta);
   const original=Object.fromEntries(Object.keys(change).map(key=>[key,line[key]]));
   beforeDispatch=async()=>db.patch(line._id,change);
   const count=attempts.length;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped','A stale item-addition link never reaches the provider');
   assert.equal(attempts.length,count);
   await db.patch(line._id,original);
  }
  const addedLine={lineInstanceId:'line-fixture-added',listingId:'listing-addition',qty:1,start:day,end:day,pickupTime:'10:00',returnTime:'18:00'};
  const priorLines=additionBooking.lineItems;
  await db.patch(line._id,{status:'applied',listingId:addedLine.listingId,qty:addedLine.qty,end:addedLine.end});
  await db.patch(additionBooking._id,{activeAdditionId:undefined,lineItems:[...priorLines,addedLine]});
  const appliedMeta={kind:'equipment_addition_applied',additionId:line._id,lineInstanceId:addedLine.lineInstanceId};
  const applied=await message('system',additionBooking._id,appliedMeta);
  await delivery.deliver.handler(ctx,{deliveryId:applied._id});
  assert.equal(applied.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'equipment_added');
  assert.equal(sent.at(-1).topic,quoteTopic,'Completing an addition replaces the previous quote and payment prompt');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/line-fixture-added|listing-addition|10:00/);
  const count=attempts.length;
  for(const [label,change,restore] of [
   ['removed line',()=>db.patch(additionBooking._id,{lineItems:priorLines}),()=>db.patch(additionBooking._id,{lineItems:[...priorLines,addedLine]})],
   ['different line with the same listing',()=>db.patch(additionBooking._id,{lineItems:[...priorLines,{...addedLine,lineInstanceId:'replacement-line'}]}),()=>db.patch(additionBooking._id,{lineItems:[...priorLines,addedLine]})],
   ['refunded addition',()=>db.patch(line._id,{status:'refunded'}),()=>db.patch(line._id,{status:'applied'})],
  ]){
   const push=await message('system',additionBooking._id,appliedMeta);
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped',`A ${label} cannot deliver a stale equipment confirmation`);
   await restore();
  }
  assert.equal(attempts.length,count);
 }
 const priorPaymentRental={...rental},paymentDay=Math.floor(Date.now()/86400000)*86400000+10*86400000;
 await db.patch(rental._id,{status:'confirmed',idVerifiedAt:Date.now()-10000,pickedUpAt:undefined,fulfilment:'pickup',deliveryLegs:undefined,
  lineItems:[{start:paymentDay,end:paymentDay,pickupTime:'10:00',returnTime:'18:00'}]});
 const {rentalDeliveryBookingFingerprint}=load('shared/rentalDeliveryQuote.ts');
 const quote=put('rental_delivery_quotes',{accountId:a._id,bookingId:rental._id,status:'awaiting_acceptance',expiresAt:Date.now()+60000,
   deliveryLegs:'round_trip',bookingFingerprint:rentalDeliveryBookingFingerprint(rental),deliveryRequestSnapshot:null});
 const quoteNotice=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:quoteNotice._id});assert.equal(quoteNotice.status,'sent','An open delivery quote still notifies the renter');
 for(const [state,expiresAt] of [['declined',Date.now()+60000],['paid',Date.now()+60000],['awaiting_acceptance',Date.now()-1]]){await db.patch(quote._id,{status:'awaiting_acceptance',expiresAt:Date.now()+60000});const queued=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await db.patch(quote._id,{status:state,expiresAt});await delivery.deliver.handler(ctx,{deliveryId:queued._id});assert.equal(queued.status,'skipped',`A ${state} or expired quote is not advertised as ready`);}
 await db.patch(quote._id,{status:'awaiting_acceptance',expiresAt:Date.now()+60000,accountId:b._id});const foreignQuote=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:foreignQuote._id});assert.equal(foreignQuote.status,'skipped','Another account’s quote cannot authorize a notification');
 await db.patch(quote._id,{accountId:a._id,bookingId:'another-booking'});const wrongRentalQuote=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});await delivery.deliver.handler(ctx,{deliveryId:wrongRentalQuote._id});assert.equal(wrongRentalQuote.status,'skipped','A quote for another rental cannot authorize a notification');
 const missingQuote=await message('system',rental._id,{kind:'delivery_quote'});await delivery.deliver.handler(ctx,{deliveryId:missingQuote._id});assert.equal(missingQuote.status,'skipped','A quote notification without a quote cannot be delivered');
 await db.patch(quote._id,{bookingId:rental._id});
 for(const change of [{lineItems:[{...rental.lineItems[0],returnTime:'19:00'}]},{fulfilment:'delivery',deliveryLegs:'one_way'}]) {
   const queued=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});
   const previous=Object.fromEntries(Object.keys(change).map(key=>[key,rental[key]]));
   beforeDispatch=()=>db.patch(rental._id,change);
   await delivery.deliver.handler(ctx,{deliveryId:queued._id});
   assert.equal(queued.status,'skipped','Renter push never advertises an open quote that can no longer be accepted');
   await db.patch(rental._id,previous);
 }
 const queuedOldRequest=await message('system',rental._id,{kind:'delivery_quote',quoteId:quote._id});
 let revisedRequest;
 beforeDispatch=()=>{revisedRequest=put('rental_change_requests',{accountId:a._id,bookingId:rental._id,kind:'delivery',status:'pending',requestedDeliveryLegs:'one_way',createdAt:Date.now()});};
 await delivery.deliver.handler(ctx,{deliveryId:queuedOldRequest._id});
 assert.equal(queuedOldRequest.status,'skipped','A new renter delivery request makes the already-claimed old quote inapplicable');
 await db.delete(revisedRequest._id);
 {
  const priorBooking={...rental}, deadline=Date.now()+60000;
  const checkoutUrl="https://checkout.stripe.com/c/pay/cs_test_delivery_fixture";
  const openQuote={accountId:a._id,bookingId:rental._id,status:"checkout_open",
    acceptedAt:Date.now(),checkoutSessionId:"cs_test_delivery_fixture",paymentUrl:checkoutUrl,
    expiresAt:Date.now()-1,checkoutExpiresAt:deadline,paymentReviewRequired:undefined,deliveryLegs:"round_trip",
    bookingFingerprint:rentalDeliveryBookingFingerprint(rental)};
  const paymentMeta={kind:"paylink",deliveryQuoteId:quote._id,url:checkoutUrl,title:"Delivery"};
  const quoteAlert=sent.findLast(row=>row.payload.notice==="delivery_quote");
  const postPayment=async(meta=paymentMeta)=>{
    const push=await message("system",rental._id,meta);
    await db.patch(quote._id,{paymentMessageId:tables.get("renter_notifications").at(-1).messageId});
    return push;
  };

  await db.patch(quote._id,openQuote);
  await db.patch(rental._id,{activeDeliveryQuoteId:quote._id});
  for(const changedRental of [{status:"cancelled"},{returnDecision:{}},{diditProviderPendingRevision:1},{lineItems:[{...rental.lineItems[0],returnTime:"19:00"}]}]){
    const queued=await postPayment();
    const original=Object.fromEntries(Object.keys(changedRental).map(key=>[key,rental[key]]));
    beforeDispatch=async()=>db.patch(rental._id,changedRental);
    const count=attempts.length;
    await delivery.deliver.handler(ctx,{deliveryId:queued._id});
    assert.equal(queued.status,"skipped","Changed booking state stops a queued delivery payment");
    assert.equal(attempts.length,count);
    await db.patch(rental._id,original);
  }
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
    await db.patch(quote._id,{status:"paid",amountPence:1200,cardPaidPence:1200,paymentIntentId:"pi_delivery_push"});
    await db.patch(rental._id,{activeDeliveryQuoteId:undefined,deliveryQuoteId:quote._id,fulfilment:"delivery"});
  };
  const attemptsBeforePayment=attempts.length;
  await delivery.deliver.handler(ctx,{deliveryId:paidDuringDispatch._id});
  assert.equal(paidDuringDispatch.status,"skipped","Settlement before the outbound call suppresses the payment reminder");
  assert.equal(attempts.length,attemptsBeforePayment,"The paid rental never reaches the notification transport with a pay prompt");
  const receipt=put("rental_delivery_receipts",{quoteId:quote._id,bookingId:rental._id,accountId:a._id,
    deliveryLegs:"round_trip",amountPence:1200,cardPaidPence:1200,creditAppliedPence:0,issuedAt:Date.now()});
  const completed=await message("system",rental._id,{kind:"delivery_paid",deliveryQuoteId:quote._id});
  await delivery.deliver.handler(ctx,{deliveryId:completed._id});
  assert.equal(completed.status,"sent");
  assert.equal(sent.at(-1).payload.notice,"delivery_confirmed");
  assert.equal(sent.at(-1).payload.tag,quoteAlert.payload.tag,"Confirmation replaces the quote and payment alerts");
  assert.equal(sent.at(-1).topic,quoteAlert.topic);
  const obsoleteReceipt=await message("system",rental._id,{kind:"delivery_paid",deliveryQuoteId:quote._id});
  beforeDispatch=()=>db.patch(receipt._id,{cardPaidPence:1199});
  await delivery.deliver.handler(ctx,{deliveryId:obsoleteReceipt._id});
  assert.equal(obsoleteReceipt.status,"skipped","A delivery receipt conflict blocks confirmation even after claim");
  await db.patch(receipt._id,{cardPaidPence:1200});
  const returnedDelivery=await message("system",rental._id,{kind:"delivery_paid",deliveryQuoteId:quote._id});
  beforeDispatch=async()=>db.patch(rental._id,{status:"returned"});
  await delivery.deliver.handler(ctx,{deliveryId:returnedDelivery._id});
  assert.equal(returnedDelivery.status,"skipped","A closed rental cannot notify about completed delivery after return");
  await db.patch(rental._id,{status:"confirmed"});

  await db.patch(rental._id,{fulfilment:"pickup",deliveryQuoteId:undefined});
  const subsequent=put("rental_delivery_quotes",{...openQuote,status:"awaiting_acceptance",expiresAt:deadline,deliveryRequestSnapshot:null});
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
 const extension=put('booking_change_requests',{accountId:a._id,bookingId:rental._id,type:'extend',status:'awaiting_payment',paymentLinkUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture',stripePaymentLinkId:'cs_test_fixture',baseLines:JSON.stringify([rental.lineItems,rental.returnTime??null]),expiresAt:Date.now()+60000});
 await db.patch(rental._id,{activeExtensionId:extension._id});
 const extensionMeta={kind:'extension_payment',requestId:extension._id,url:extension.paymentLinkUrl};
 const extensionNotice=await message('system',rental._id,extensionMeta);await delivery.deliver.handler(ctx,{deliveryId:extensionNotice._id});assert.equal(extensionNotice.status,'sent','An unpaid current extension can notify the renter');
 const extensionTopic=sent.at(-1).topic;
 const history=()=>load('convex/chat.ts').myThread.handler(ctx,{token:'a-token',bookingId:rental._id});
 const livePayment=()=>history().then(messages=>messages.findLast(row=>row.meta?.kind==='extension_payment'));
 assert.equal((await livePayment()).meta.url,extensionMeta.url,'Current extension retains the exact link in renter history');
 for(const change of [{activeExtensionId:undefined},{status:'returned'},{cancellationDecision:{}},{diditProviderPendingRevision:1},{returnTime:'12:00'}]){
  const queued=await message('system',rental._id,extensionMeta);
  const original=Object.fromEntries(Object.keys(change).map(key=>[key,rental[key]]));
  beforeDispatch=async()=>db.patch(rental._id,change);
  const count=attempts.length;
  await delivery.deliver.handler(ctx,{deliveryId:queued._id});
  assert.equal(queued.status,'skipped','A stale extension no longer prompts payment when the booking changes');
  assert.equal(attempts.length,count);
  assert.equal((await livePayment()).meta.url,undefined,'The same invalidated payment link is hidden in registered renter history');
  await db.patch(rental._id,original);
 }
 for(const patch of [{status:'applied'},{paidSettlementReviewAt:Date.now()},{refundCreateAttemptAt:Date.now()},{ownershipInvalidatedAt:Date.now()},{expiresAt:Date.now()-1},{paymentLinkUrl:'https://checkout.stripe.com/c/pay/cs_test_replacement'},{accountId:b._id},{bookingId:'another-booking'}]){await db.patch(extension._id,{status:'awaiting_payment',paidSettlementReviewAt:undefined,refundCreateAttemptAt:undefined,ownershipInvalidatedAt:undefined,expiresAt:Date.now()+60000,paymentLinkUrl:extensionMeta.url,accountId:a._id,bookingId:rental._id});const queued=await message('system',rental._id,extensionMeta);await db.patch(extension._id,patch);await delivery.deliver.handler(ctx,{deliveryId:queued._id});assert.equal(queued.status,'skipped','An extension under review or no longer current must not prompt the renter to pay');}
 const missingExtension=await message('system',rental._id,{kind:'extension_payment'});await delivery.deliver.handler(ctx,{deliveryId:missingExtension._id});assert.equal(missingExtension.status,'skipped','An extension notification needs its original request');
 {
  const settledAt=Date.now();
  const line={...rental.lineItems[0],listingId:'listing-extension',qty:1,returnTime:'20:00'};
  const {rentalExtensionInvoiceNumber,rentalExtensionInvoiceLineTitle}=load('shared/rentalExtensionInvoice.ts');
  const invoiceLine={title:rentalExtensionInvoiceLineTitle('Camera'),qty:line.qty,start:line.start,end:line.end,amountPence:100};
  const invoice={bookingId:rental._id,extensionId:extension._id,number:rentalExtensionInvoiceNumber(extension._id),issuedAt:settledAt,
   currency:'GBP',lines:[invoiceLine],totalDuePence:100,cardPaidPence:100,accountCreditAppliedPence:0,
   securityAuthorizationPence:0,securityAuthorizationStatus:'Not applicable',paymentIntentId:'pi_extension_push',sessionId:'cs_extension_push'};
  await db.patch(rental._id,{lineItems:[line],activeExtensionId:undefined,extensionCharges:[{requestId:extension._id,title:'Camera',qty:line.qty,start:line.start,end:line.end,lineTotal:1}]});
  await db.patch(extension._id,{bookingId:rental._id,status:'applied',settledAt,paidAt:settledAt,settlementKind:'stripe',
   priceDelta:1,cardPaidPence:100,paymentIntentId:invoice.paymentIntentId,stripePaymentLinkId:invoice.sessionId,
   supplementalInvoice:invoice,approvedReturnTime:line.returnTime,quoteItems:[{lineIndex:0,...line}]});
  const confirmation={kind:'extension_confirmed',requestId:extension._id,settledAt};
  const completed=await message('system',rental._id,confirmation);
  await delivery.deliver.handler(ctx,{deliveryId:completed._id});
  assert.equal(completed.status,'sent');
  assert.equal(sent.at(-1).payload.notice,'extension_confirmed');
  assert.equal(sent.at(-1).topic,extensionTopic,'A paid extension replaces the original payment alert');
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/20:00|cs_test_fixture|listing-extension/);
  const before=attempts.length;
  const receiptChanged=await message('system',rental._id,confirmation);
  beforeDispatch=()=>db.patch(extension._id,{supplementalInvoice:undefined});
  await delivery.deliver.handler(ctx,{deliveryId:receiptChanged._id});
  assert.equal(receiptChanged.status,'skipped','A card extension that loses settlement evidence before dispatch cannot announce confirmation');
  await db.patch(extension._id,{supplementalInvoice:invoice});
  for(const [change,restore] of [
   [()=>db.patch(rental._id,{lineItems:[{...line,returnTime:'21:00'}]}),()=>db.patch(rental._id,{lineItems:[line]})],
   [()=>db.patch(extension._id,{status:'refunded'}),()=>db.patch(extension._id,{status:'applied'})],
   [()=>db.patch(rental._id,{returnDecision:{}}),()=>db.patch(rental._id,{returnDecision:undefined})],
  ]){
   const push=await message('system',rental._id,confirmation);
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped','An outdated extension confirmation never reaches the provider');
   await restore();
  }
  assert.equal(attempts.length,before);
 }
 await db.patch(rental._id,{...priorPaymentRental,activeExtensionId:undefined});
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
 const quoteListing=put('listings',{title:'Sony FX3',active:true,components:[{inventoryUnitId:'fixture-unit',qty:1}]});
 const kitExpiry=Date.now()+3600000;
 put('checkout_carts',{shareKey:'a'.repeat(43),accountId:a._id,email:a.email,expiresAt:kitExpiry,lines:[{listingId:quoteListing._id}]});
 for(const [meta,notice] of [[actionCardMetas[1],'checkout_kit'],[actionCardMetas[2],'gear_recommendation']]){
  await postRentalMessage(ctx,{accountId:a._id,sender:'bot',text:'General support recommendations',meta});
  await delivery.deliver.handler(ctx,{deliveryId:tables.get('renter_push_deliveries').at(-1)._id});
  assert.equal(sent.at(-1).payload.url,'/account?conversation=general#chat','Recommendations in support open the general conversation');
  assert.equal(sent.at(-1).payload.notice,notice,'Support keeps its informative card-specific notice');
 }
 {
  const shareKey='b'.repeat(43);
  const cartFields={shareKey,accountId:a._id,email:a.email,expiresAt:kitExpiry,lines:[{listingId:quoteListing._id}]};
  const cart=put('checkout_carts',cartFields);
  const savedAccountEmail=a.email;
  await db.patch(a._id,{email:savedAccountEmail.toUpperCase()});
  const meta={...actionCardMetas[1],path:`/cart/quote/${shareKey}`,expiresAt:kitExpiry};
  async function staffKit(bind=true){
   const messageId=await postRentalMessage(ctx,{accountId:a._id,sender:'owner',text:'Review your private rental kit',meta});
   if(bind)await db.patch(cart._id,{adminChatMessageId:messageId});
   return tables.get('renter_push_deliveries').at(-1);
  }
  const staffPush=await staffKit();
  const oldNotice=tables.get('renter_notifications').at(-1);
  await db.patch(oldNotice._id,{notice:'support_reply'});
  await delivery.deliver.handler(ctx,{deliveryId:staffPush._id});
  assert.equal(staffPush.status,'sent','A matching mixed-case account still receives the kit notification');
  assert.equal(sent.at(-1).payload.notice,'checkout_kit','An already queued staff kit gets the informative notice');
  assert.equal(sent.at(-1).payload.url,'/account?conversation=general#chat');
  assert.ok(!JSON.stringify(sent.at(-1)).includes(shareKey),'The lock screen never receives the quote share key');

  const attemptsBeforeStaleKit=attempts.length;
  const copied=await staffKit(false);
  await delivery.deliver.handler(ctx,{deliveryId:copied._id});
  assert.equal(copied.status,'skipped','A staff message must be the exact message that owns the cart');
  for(const [label,change,restore] of [
   ['expired cart',()=>db.patch(cart._id,{expiresAt:0}),()=>db.patch(cart._id,{expiresAt:kitExpiry})],
   ['wrong account',()=>db.patch(cart._id,{accountId:b._id}),()=>db.patch(cart._id,{accountId:a._id})],
   ['changed contact',()=>db.patch(cart._id,{email:b.email}),()=>db.patch(cart._id,{email:savedAccountEmail})],
   ['delisted gear',()=>db.patch(quoteListing._id,{active:false}),()=>db.patch(quoteListing._id,{active:true})],
   ['removed cart',()=>db.delete(cart._id),async()=>{}],
  ]){
   const push=await staffKit();
   beforeDispatch=change;
   await delivery.deliver.handler(ctx,{deliveryId:push._id});
   assert.equal(push.status,'skipped',`A ${label} between claim and dispatch stops the notice`);
   await restore();
  }
  assert.equal(attempts.length,attemptsBeforeStaleKit);
  await db.patch(a._id,{email:savedAccountEmail});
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
 const events={},shown=[],opened=[];let windows=[],openFails=false,listFails=false,portsClosed=0;const origin='https://dbcinemarentals.com';
 class FakeMessageChannel { constructor(){this.port1={onmessage:null,close(){portsClosed++;}};this.port2={postMessage:data=>this.port1.onmessage?.({data})};} }
 vm.runInNewContext(fs.readFileSync('public/renter-notifications-sw.js','utf8'),{URL,MessageChannel:FakeMessageChannel,setTimeout,clearTimeout,self:{location:{origin},addEventListener:(name,fn)=>events[name]=fn,registration:{showNotification:async(title,options)=>shown.push({title,options})},clients:{matchAll:async()=>{if(listFails)throw Error('Window list unavailable');return windows;},openWindow:async url=>{if(openFails)throw Error('New windows unavailable');opened.push(url);return {url};}}}});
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
 listFails=true;
 assert.equal(await click('/account?rental=tab-recovery#chat'),true,'An unavailable tab list still opens the exact rental chat');
 assert.equal(opened.at(-1),origin+'/account?rental=tab-recovery#chat');
 openFails=true;
 assert.equal(await click('/account?rental=tab-recovery#chat'),false,'If the tab list and opening fail, the notification stays available');
 listFails=false;openFails=false;
 const closedBefore=portsClosed;
 windows=[{url:origin+'/account#chat',postMessage(){throw Error('Tab closed during delivery');}}];
 assert.equal(await click('/account?rental=closed-tab#chat'),true);
 assert.equal(opened.at(-1),origin+'/account?rental=closed-tab#chat');
 assert.equal(portsClosed,closedBefore+1,'A failed client handoff releases the reply port');
 const shopper={url:origin+'/gear',navigate:()=>{throw Error('Shopper must never be navigated')}};windows=[shopper];await click('/account?rental=abc#chat');assert.equal(opened.at(-1),origin+'/account?rental=abc#chat');
 const before=opened.length;
 for(const url of [undefined,'','/account#chat','/account?#chat','/admin#chat','https://evil.example/account#chat','/account?rental=x&rental=y#chat','/account?rental=x&conversation=general#chat','/account?conversation=wrong#chat','/account?secret=1#chat'])await click(url);
 assert.equal(opened.length,before,'A missing or unscoped notification target cannot open an arbitrary conversation');
 for(const data of [undefined,{json:()=>null},{json:()=>({notice:'team_reply'})},{json:()=>({url:17})},{json:()=>({url:'  '})},{json:()=>({url:'/account#chat',notice:'team_reply'})},{json:()=>{throw Error('Invalid JSON');}}]){
  events.push({data,waitUntil:()=>assert.fail('Unusable payload has no exact chat to show')});
 }
 let push;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice:'verification_approved',title:'Injected title',body:'Private sensitive body',tag:'booking-replacement-tag'})},waitUntil:p=>push=p});await push;assert.equal(shown[0].title,'Verification passed');assert.equal(shown[0].options.body,'Check your booking status.');assert.equal(shown[0].options.tag,'booking-replacement-tag');assert.ok(!JSON.stringify(shown[0].title+shown[0].options.body).match(/Private|Injected|confirmed|document|payment|pickup/i),'Verification success must not be presented as booking confirmation or expose private details.');assert.equal(events.fetch,undefined);
 for(const row of reminders){let pending;events.push({data:{json:()=>row.payload},waitUntil:p=>pending=p});await pending;assert.equal(shown.at(-1).options.tag,row.payload.tag,'Service worker preserves the supplied distinct reminder tag');}
 for(const [notice,title,body] of [
  ['chat_message','New rental reply','Open your rental chat.'],
  ['team_reply','Your team replied','Open your rental chat to read the reply.'],
  ['gaffer_reply','Gaffer replied','Open your rental chat to read the answer.'],
  ['support_reply','Support replied','Open your support chat.'],
  ['verification_progress','Verification in progress','Check your account for updates.'],
  ['verification_review','Team review','We’ll update your rental chat.'],
  ['verification_action','Verification action needed','Continue in your account.'],
  ['verification_declined','Verification needs attention','Open your rental chat for next steps.'],
  ['rental_action','Rental action','Review your rental chat.'],
  ['rental_update','Rental details updated','Open your rental chat to see what changed.'],
  ['rental_request_approved','Rental request approved','Open rental chat for next steps.'],
  ['rental_request_declined','Rental request declined','Open rental chat to see why.'],
  ['rental_request_closed','Rental request closed','This request won’t go ahead. See why in rental chat.'],
  ['delivery_quote','Delivery quote ready','Review it in your rental chat.'],
  ['delivery_confirmed','Delivery confirmed','Your rental details are updated in chat.'],
  ['delivery_payment','Confirm your delivery','Pay from your rental chat.'],
  ['delivery_quote_declined','Quote declined','Your rental is unchanged. Open chat for options.'],
  ['extension_options','Extension options','Review dates and item availability in your rental chat.'],
  ['refund_processing','Refund processing','See the current refund status in your rental chat.'],
  ['rental_cancelled','Rental cancelled','See the cancellation details in your rental chat.'],
  ['pickup_time_updated','Pickup time updated','Open your rental chat for the new pickup time.'],
  ['return_time_updated','Return time updated','Open your rental chat for the new return time.'],
  ['rental_dates_updated','Rental dates updated','See the new dates and booking status in your rental chat.'],
  ['booking_confirmed','Rental confirmed','Open your rental chat for the handover details.'],
  ['rental_on_hire','Your rental is on hire','Open your rental chat for your current rental details.'],
  ['refund_confirmed','Refund confirmed','See the payment provider’s confirmation in your rental chat.'],
  ['refund_needs_review','Refund update','The team is checking your refund. See details in rental chat.'],
  ['security_refund_confirmed','Security refund confirmed','See your return statement and refund details in rental chat.'],
  ['return_statement_ready','Return statement ready','Download it from your rental chat.'],
  ['extension_payment','Extension payment needed','Pay in your rental chat to confirm the new dates.'],
  ['extension_confirmed','Extension confirmed','See your new return details in rental chat.'],
  ['kit_change','Kit change update','Review the items in your rental chat.'],
  ['kit_change_unavailable','Kit change unavailable','Your original kit is unchanged. Open chat for options.'],
  ['kit_change_confirmed','Equipment change confirmed','See the updated kit in your rental chat.'],
  ['rental_price','Rental price proposal','Review and accept in your rental chat.'],
  ['credit_offer','Credit offer ready','Review it in your rental chat.'],
  ['payment_link','Rental link ready','Open your rental chat to continue.'],
  ['gear_recommendation','Gear suggestions','See Gaffer’s picks in your chat.'],
  ['checkout_kit','Kit ready to review','Open the checkout link in your chat.'],
  ['equipment_quote_ready','Equipment quote ready','Review the quote in your rental chat.'],
  ['equipment_payment_ready','Equipment payment ready','Finish payment from your rental chat.'],
  ['equipment_added','Equipment added','See the updated kit in your rental chat.'],
  ['review_invitation','Review your rental','Share feedback in your rental chat.'],
  ['pickup_reminder','Rental starting soon','See your handover details in chat.'],
  ['return_reminder','Return reminder','Check your return details in chat.'],
  ['rental_checkin','How is your rental going?','Let us know in your rental chat.'],
 ]){let pending;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice,title:'Injected title',body:'Private pickup and payment details'})},waitUntil:p=>pending=p});await pending;assert.equal(shown.at(-1).title,title,`${notice} title`);assert.equal(shown.at(-1).options.body,body,`${notice} body`);assert.ok(!JSON.stringify(shown.at(-1).title+shown.at(-1).options.body).match(/Injected|Private|document|\d{2}:\d{2}/i),`${notice} exposes no private details`);}
 let fallback;events.push({data:{json:()=>({url:'/account?rental=abc#chat',notice:'unknown',title:'Injected title',body:'Private sensitive body'})},waitUntil:p=>fallback=p});await fallback;assert.equal(shown.at(-1).title,'New account update','An unrecognized future notice does not claim that rental details changed');assert.equal(shown.at(-1).options.body,'Open your account to read the latest update.');assert.ok(!JSON.stringify(shown.at(-1)).match(/Injected|Private/i),'Unknown lock-screen text stays generic and private.');
 console.log('PASS real renter notification handlers and worker: session/account/device ownership, endpoint restrictions, real owner/system chat queue, dedup, preferences, read suppression, retry/lease fencing, generation changes, expired subscriptions, blocked/expired/logout sessions, safe account links and private lock-screen text. Controlled database/transport; no real push delivery.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{for(const[k,value]of Object.entries(prior))if(value===undefined)delete process.env[k];else process.env[k]=value;});

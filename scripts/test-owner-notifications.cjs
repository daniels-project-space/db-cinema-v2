const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const{load,db,put,tables,setMock}=require('./lib/rentalTestHarness.cjs');
let sent=0,fail=0,timeoutAfterDispatch=false,preflightFailure=false;const payloads=[],pushOptions=[];
setMock('web-push',{default:{generateRequestDetails:()=>{if(preflightFailure)throw Error('request generation failed before dispatch');return{};},sendNotification:async(_subscription,payload,options)=>{payloads.push(JSON.parse(payload));pushOptions.push(options);sent++;if(timeoutAfterDispatch){timeoutAfterDispatch=false;throw Error('timeout after dispatch');}if(fail)throw Object.assign(Error('provider response'),{statusCode:fail});}}});
const notification=load('convex/adminNotifications.ts'),delivery=load('convex/adminPushDelivery.ts'),ownerTelegram=load('convex/ownerTelegram.ts'),managerNotifications=load('convex/managerNotifications.ts'),chat=load('convex/chat.ts'),bookings=load('convex/bookings.ts');
const {queueOwnerNotification,validatePushSubscription,acknowledgeOwnerNotifications}=load('convex/lib/adminPush.ts');
const {adminNotificationCategory,adminPushPresentation,renterMessageAlertGroupKey}=load('shared/adminNotificationPresentation.ts');
let mutationQueue=Promise.resolve();
const scheduled=[],ctx={db,scheduler:{runAfter:async(...args)=>scheduled.push(args)},runQuery:async(ref,args)=>ref==='adminNotifications.beforeDelivery'?notification.beforeDelivery.handler(ctx,args):ref==='ownerTelegram.beforeDelivery'?ownerTelegram.beforeDelivery.handler(ctx,args):notification.due.handler(ctx,args),runMutation:(ref,args)=>{const result=mutationQueue.then(()=>ref==='adminNotifications.claim'?notification.claim.handler(ctx,args):ref==='ownerTelegram.claim'?ownerTelegram.claim.handler(ctx,args):ref==='ownerTelegram.finish'?ownerTelegram.finish.handler(ctx,args):notification.finish.handler(ctx,args));mutationQueue=result.catch(()=>{});return result;}};
const prior={admin:process.env.ADMIN_TOKEN,pub:process.env.ADMIN_PUSH_PUBLIC_KEY,priv:process.env.ADMIN_PUSH_PRIVATE_KEY};process.env.ADMIN_TOKEN='admin';process.env.ADMIN_PUSH_PUBLIC_KEY='public';process.env.ADMIN_PUSH_PRIVATE_KEY='private';
const sub={deviceId:'device-test',endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:crypto.randomBytes(65).toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')};
const account=put('accounts',{email:'push@test.invalid',normalizedEmail:'push@test.invalid',emailVerifiedAt:Date.now()-1000});put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});put('sessions',{token:'renter',accountId:account._id,expiresAt:Date.now()+100000});const booking=put('bookings',{guestEmail:account.email,status:'pending_payment'});
(async()=>{
 const gafferFailure=put('admin_notifications',{eventKey:'gaffer-alert-failure:ack-fixture',kind:'gaffer_alert_failure',accountId:account._id,bookingId:booking._id,title:'Gaffer alert needs attention',body:'Open the chat.',createdAt:Date.now(),read:false});
 const unrelatedFailure=put('admin_notifications',{eventKey:'checkout-failure:ack-fixture',kind:'checkout_failure',accountId:account._id,bookingId:booking._id,title:'Checkout needs attention',body:'Open the rental.',createdAt:Date.now(),read:false});
 const pendingRequest=put('admin_notifications',{eventKey:'renter-message:request-fixture',kind:'renter_message',accountId:account._id,bookingId:booking._id,title:'Rental request · Time change',body:'Review the new time.',createdAt:Date.now(),read:false});
 const routineReply=put('admin_notifications',{eventKey:'renter-message:reply-fixture',kind:'renter_message',accountId:account._id,bookingId:booking._id,title:'New rental message',body:'New reply.',createdAt:Date.now(),read:false});
 await acknowledgeOwnerNotifications(ctx,account._id,booking._id,Date.now());
 assert.equal(gafferFailure.read,true,'Opening the chat acknowledges the Gaffer alert attached to that conversation');
 assert.equal(unrelatedFailure.read,false,'Opening a chat does not acknowledge unrelated rental action alerts');
 assert.equal(routineReply.read,true,'Opening the chat clears ordinary unread activity');
 assert.equal(pendingRequest.read,false,'Reading a chat does not clear a pending request from the review queue');
 for (const row of [gafferFailure,unrelatedFailure,pendingRequest,routineReply]) await db.delete(row._id);
 assert.equal(adminNotificationCategory('human_request'),'Messages');assert.equal(adminNotificationCategory('gaffer_provider_failure'),'Messages','A Gaffer failure belongs with the conversation requiring help');assert.deepEqual(adminPushPresentation({kind:'gaffer_provider_failure',title:'Private customer information'}),{notice:'conversation_attention'},'Failure push alerts give a useful privacy-safe category');assert.equal(adminNotificationCategory('verification_failure'),'Verification');assert.equal(adminNotificationCategory('booking_paid'),'Bookings & payments');assert.equal(adminNotificationCategory('membership_invoice_review'),'Bookings & payments');assert.equal(adminNotificationCategory('email_failure'),'Email');assert.equal(adminNotificationCategory('unknown'),'Other');
 assert.deepEqual(adminPushPresentation({kind:'renter_message',title:'Renter name · booking reference',body:'Pickup at a private address.',bookingId:'abc12345678'}),{notice:'message'});
 const requestNotices = [['Date change','request_dates','Rental date change requested','Review the new dates and check availability.'],['Kit change','request_items','Equipment change requested','Review the requested kit and check stock.'],['Extension','request_extension','Rental extension requested','Check availability through the new return date.'],['Cancellation','request_cancellation','Cancellation requested','Review the timing and available refund outcome.'],['Time change','request_time','Pickup or return time change requested','Review the requested pickup or return time.'],['Refund review','request_refund','Refund review requested','Check the request against the rental terms.'],['Delivery quote','request_delivery','Delivery quote requested','Price the requested route and dates.'],['Equipment estimate','request_equipment_estimate','Equipment estimate requested','Review the request and reply in chat.']];
 for (const [label,notice] of requestNotices) assert.deepEqual(adminPushPresentation({kind:'renter_message',title:`Rental request · ${label}`,body:'Private details'}),{notice});
 assert.deepEqual(adminPushPresentation({kind:'renter_message',title:'Rental request · Private details'}),{notice:'message'},'Only fixed known request types become lock-screen copy');
 for(const [kind,notice] of [['human_request','team_request'],['gaffer_resumed','conversation'],['verification_failure','verification_action'],['booking_paid','payment_received'],['booking_cancelled','cancellation_update'],['checkout_failure','rental_attention'],['deposit_refund_failure','refund_attention'],['stripe_dispute','dispute_update'],['email_failure','email_attention'],['email_sent','email_update'],['unknown','team_update']])
  assert.deepEqual(adminPushPresentation({kind,title:'Private title',body:'Payment, verification and pickup detail'}),{notice});
 const verificationNotices=[
  ['didit-feature-concern:booking:session:event','Didit check needs attention','verification_documents','Verification documents need attention','Open Verification to see which checks need action.'],
  ['didit-missing-email-v2:booking:session:1:revision','Verification needs a contact email','verification_contact_email','Verification needs a contact email','Check the rental’s contact details to resume verification.'],
  ['didit-late-approval:booking:session:approved-1','Didit approved after cutoff','verification_after_cutoff','Didit approved after cutoff','Review the rental before allowing late verification.'],
  ['verification-missing-approval-date:booking:session','Verification date needs attention','verification_approval_date','Verification approval date missing','Check the Didit decision before allowing handover.'],
 ];
 for(const [eventKey,title,notice] of verificationNotices)assert.deepEqual(adminPushPresentation({kind:'verification_failure',eventKey,title,body:'Sensitive provider details'}),{notice});
 const cancellationNotices=[
  ['Cancelled rental · refund awaits approval','cancellation_refund_approval','Cancellation refund awaits approval','Open the rental to review the refund in Stripe.'],
  ['Cancelled rental · refund needs review','cancellation_refund_attention','Cancellation refund needs review','Open the rental to check the original refund.'],
  ['Cancelled rental · card hold needs review','cancellation_hold_attention','Cancelled rental has a card hold to check','Open the rental to check whether the hold was released.'],
 ];
 for(const [title,notice] of cancellationNotices)assert.deepEqual(adminPushPresentation({kind:'booking_cancelled',title,body:'Private refund details'}),{notice});
 const paidNotices=[
  ['Paid rental confirmed','paid_rental_confirmed','Open the rental for pickup or delivery details.'],
  ['Paid rental needs a handover check','paid_rental_handover_check','Check verification and stock in the rental before handover.'],
  ['Paid rental is on hire','paid_rental_on_hire','Open the rental for the current return details.'],
 ];
 for(const [title,notice] of paidNotices)assert.deepEqual(adminPushPresentation({kind:'booking_paid',title,body:'Private payment details'}),{notice});
 assert.equal(adminNotificationCategory('checkout_failure'),'Bookings & payments','Checkout, rental and stock failures belong with booking/payment alerts');
 assert.equal(adminNotificationCategory('gaffer_alert_failure'),'Messages');
 assert.equal(adminNotificationCategory('gaffer_resume_failure'),'Messages');
 assert.equal(adminNotificationCategory('extension_alert_failure'),'Messages','An extension notification failure belongs with the rental conversation that needs review');
 assert.equal(adminNotificationCategory('email_failure','gaffer-alert-failure:legacy'),'Messages','Existing misclassified Gaffer recovery alerts remain recognizable');
 assert.equal(adminNotificationCategory('email_failure','actual-email-failure'),'Email');
 assert.equal(adminPushPresentation({kind:'gaffer_alert_failure'}).notice,'conversation_attention');
 assert.equal(adminPushPresentation({kind:'gaffer_resume_failure'}).notice,'conversation_attention');
 assert.equal(adminPushPresentation({kind:'extension_alert_failure'}).notice,'conversation_attention','An extension delivery failure gets a clear actionable lock-screen category');
 assert.equal(adminPushPresentation({kind:'email_failure',eventKey:'gaffer-alert-failure:legacy'}).notice,'conversation_attention');
 assert.deepEqual(adminPushPresentation({kind:'verification_failure',title:'Paid booking needs stock review',body:'Private provider detail',bookingId:'abc12345678'}),{notice:'rental_attention'},'A stock issue remains actionable without leaking booking or provider data');
 for(const title of ['Verification needs a contact email','Verification configuration needs attention','Verification needs review','Booking identity or allocation notice','Didit verification not approved','Didit resubmission reported','Didit verification incomplete','Verification could not open','Verification update needs attention','Didit webhook rejected'])
  assert.deepEqual(adminPushPresentation({kind:'verification_failure',title,body:'Sensitive provider details',bookingId:'abc12345678'}),{notice:'verification_action'},'Provider detail stays in the authenticated admin feed');
 assert.deepEqual(adminPushPresentation({kind:'identity_match',title:'Possible match to a restricted account',body:'Private identity details'}),{notice:'account_match'});
 for(const title of ['Identity check needs attention','Restricted identity check needs attention','Private title'])
  assert.deepEqual(adminPushPresentation({kind:'identity_match',title,body:'Private identity details'}),{notice:'verification_action'});
 const workerEvents={},shown=[],origin='https://dbcinemarentals.com';
 vm.runInNewContext(fs.readFileSync('public/admin-notifications-sw.js','utf8'),{URL,self:{location:{origin},addEventListener:(name,fn)=>workerEvents[name]=fn,registration:{showNotification:async(title,options)=>shown.push({title,options})},clients:{}}});
 for (const [,notice,title,body] of requestNotices) {
  let result; workerEvents.push({data:{json:()=>({notice,title:'Private customer',body:'Private address'})},waitUntil:promise=>result=promise}); await result;
  assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],[title,body]);
 }
 for(const [,,notice,title,body] of verificationNotices){
  let result;workerEvents.push({data:{json:()=>({notice,title:'Private customer',body:'Sensitive provider details'})},waitUntil:promise=>result=promise});await result;
  assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],[title,body]);
 }
 for(const [,notice,title,body] of cancellationNotices){
  let result;workerEvents.push({data:{json:()=>({notice,title:'Private customer',body:'Private refund details'})},waitUntil:promise=>result=promise});await result;
  assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],[title,body]);
 }
 for(const [title,notice,body] of paidNotices){
  let result;workerEvents.push({data:{json:()=>({notice,title:'Private customer',body:'Private payment details'})},waitUntil:promise=>result=promise});await result;
  assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],[title,body]);
 }
 shown.length=0;
 let workerPush;workerEvents.push({data:{json:()=>({notice:'payment_received',title:'Verification approved · Ada',body:'Pickup: Trafalgar Square · £200',url:'/admin?rental=abc#messages'})},waitUntil:p=>workerPush=p});await workerPush;
 assert.deepEqual([shown[0].title,shown[0].options.body],['Payment received','Check the rental’s confirmation status and payment record.']);
 assert(!JSON.stringify([shown[0].title,shown[0].options.body]).match(/Ada|Trafalgar|£200|verification approved/i),'Lock-screen copy must not expose renter, pickup, payment amount, or booking-confirmation details.');
 let unknownPush;workerEvents.push({data:{json:()=>({notice:'untrusted',title:'Private title',body:'Private body'})},waitUntil:p=>unknownPush=p});await unknownPush;
 assert.deepEqual([shown[1].title,shown[1].options.body],['Team update','Open Admin to view the latest status.']);
 let checkFailurePush;workerEvents.push({data:{json:()=>({notice:'verification_action',title:'Identity check needs attention',body:'Private identity details',url:'/admin?rental=abc#messages'})},waitUntil:p=>checkFailurePush=p});await checkFailurePush;
 assert.deepEqual([shown[2].title,shown[2].options.body],['Verification needs attention','Open Verification to see what needs review before pickup.']);
 let matchPush;workerEvents.push({data:{json:()=>({notice:'account_match',title:'Possible match to a restricted account',body:'Private identity details',url:'/admin?rental=abc#messages'})},waitUntil:p=>matchPush=p});await matchPush;
 assert.deepEqual([shown[3].title,shown[3].options.body],['Possible account match','Compare records manually; the match does not block the rental.']);
 assert(!JSON.stringify([shown[2],shown[3]]).includes('Private identity details'),'Identity details stay out of lock-screen notifications.');
 let rentalAttentionPush;workerEvents.push({data:{json:()=>({notice:'rental_attention',title:'Private equipment alert',body:'Renter name · item · date · amount'})},waitUntil:p=>rentalAttentionPush=p});await rentalAttentionPush;
 assert.deepEqual([shown[4].title,shown[4].options.body],['Rental needs attention','Open the rental to see the blocked step and next action.']);
 assert(!JSON.stringify(shown[4]).match(/Renter name|item|amount/i),'Rental alerts expose only a safe category on the lock screen.');
 let emailAttentionPush;workerEvents.push({data:{json:()=>({notice:'email_attention',title:'Private mail failure',body:'Private address and provider error'})},waitUntil:p=>emailAttentionPush=p});await emailAttentionPush;
 assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],['Email needs attention','Open Email to review the message or delivery issue.'],'Email failures include replies, handoffs and delivery issues, not only send failures');
 assert(!JSON.stringify(shown.at(-1)).match(/Private|provider|address/i),'Email lock-screen text stays private while directing admins to the right workspace');
 let emailUpdatePush;workerEvents.push({data:{json:()=>({notice:'email_update',title:'Private email result',body:'Private thread contents'})},waitUntil:p=>emailUpdatePush=p});await emailUpdatePush;
 assert.deepEqual([shown.at(-1).title,shown.at(-1).options.body],['Email update','Check delivery status and the chat link in Email.']);
 assert(!JSON.stringify(shown.at(-1)).match(/Private|thread contents/i),'Email update lock-screen copy does not expose message content');
 let chatAttentionPush;workerEvents.push({data:{json:()=>({notice:'conversation_attention',url:'/admin?rental=abc#messages'})},waitUntil:p=>chatAttentionPush=p});await chatAttentionPush;
 assert.equal(shown.at(-1).title,'Chat needs attention','The worker presents the chat recovery alert, not an email error');
 for(const url of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://evil.example/x','https://fcm.googleapis.com.evil.example/x','https://fcm.googleapis.com:8080/x'])assert.throws(()=>validatePushSubscription(url,sub.p256dh,sub.auth));
 await assert.rejects(notification.subscribe.handler(ctx,{token:'invalid',...sub}));
 await notification.subscribe.handler(ctx,{token:'admin',...sub});await notification.subscribe.handler(ctx,{token:'admin',...sub});assert.equal(tables.get('admin_push_subscriptions').length,1);
 await chat.send.handler(ctx,{token:'renter',bookingId:booking._id,text:'I have a complicated booking question'});const renterMessage=[...tables.get('messages')].reverse().find(message=>message.sender==='renter');await db.patch(renterMessage._id,{text:'I would like to speak with a person about my booking.'});await chat._postBot.handler(ctx,{accountId:account._id,bookingId:booking._id,replyTo:renterMessage._id,generation:0,text:'Would you like me to connect you with the team?',offerHuman:true});const offerMessage=[...tables.get('messages')].reverse().find(message=>message.sender==='bot');await chat.requestHuman.handler(ctx,{token:'renter',bookingId:booking._id,offerMessageId:offerMessage._id});await chat.requestHuman.handler(ctx,{token:'renter',bookingId:booking._id,offerMessageId:offerMessage._id});assert.equal(tables.get('admin_notifications').length,1);assert.equal(tables.get('admin_push_deliveries').length,1);
 const first=tables.get('admin_push_deliveries')[0];await Promise.all([delivery.deliver.handler(ctx,{deliveryId:first._id}),delivery.deliver.handler(ctx,{deliveryId:first._id})]);assert.equal(sent,1);assert.equal(first.status,'sent');assert.equal(payloads[0].url,`/admin?rental=${booking._id}#messages`);assert.equal(payloads[0].notice,'team_request');assert.deepEqual(Object.keys(payloads[0]).sort(),['notice','tag','url']);await delivery.deliver.handler(ctx,{deliveryId:first._id});assert.equal(sent,1);
 const liveHandoff = await db.get(first.notificationId);
 const threadWithHandoff = tables.get('chat_threads').find(row => row.bookingId === booking._id && row.accountId === account._id);
 assert(await notification.currentAdminNotification(ctx, liveHandoff), "The current human request remains actionable");
 const newGeneration = threadWithHandoff.gafferGeneration + 1;
 await db.patch(threadWithHandoff._id, {escalated:false,gafferGeneration:newGeneration});
 assert.equal(await notification.currentAdminNotification(ctx, liveHandoff), null, "A resumed Gaffer cannot leave a retired handoff actionable");
 const delayedHandoffPush = put('admin_push_deliveries',{notificationId:liveHandoff._id,subscriptionId:first.subscriptionId,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:first.subscriptionUpdatedAt});
 await delivery.deliver.handler(ctx,{deliveryId:delayedHandoffPush._id});
 assert.equal(delayedHandoffPush.status,'skipped','A queued owner device push does not dispatch after the handoff closed');
 assert.equal(sent,1);
 await db.delete(delayedHandoffPush._id);
 await db.patch(liveHandoff._id,{telegramStatus:'queued',telegramDueAt:0});
 assert.equal(await ownerTelegram.claim.handler(ctx,{notificationId:liveHandoff._id}),null,'Telegram also skips the retired request');
 assert.equal((await db.get(liveHandoff._id)).telegramStatus,'skipped');
 await db.patch(threadWithHandoff._id, {escalated:true,gafferGeneration:newGeneration+1});
 assert.equal(await notification.currentAdminNotification(ctx, liveHandoff), null, "A later handoff cannot revive the previous generation");
 assert(await notification.currentAdminNotification(ctx, {...liveHandoff,handoffGeneration:newGeneration+1}), "A new handoff remains actionable at its exact generation");
 assert(await notification.currentAdminNotification(ctx, {...liveHandoff,handoffGeneration:undefined,emailThreadId:"email_threads-legacy"}), "Email handoffs keep their existing independent path");
 const args={eventKey:'next',kind:'renter_message',accountId:account._id,bookingId:booking._id,title:'New message',body:'A renter replied'};await queueOwnerNotification(ctx,args);const beforeDuplicateOwnerEvent={notifications:tables.get('admin_notifications').length,deliveries:tables.get('admin_push_deliveries').length};await queueOwnerNotification(ctx,{...args,title:'Duplicate event title',body:'Duplicate event body'});assert.equal(tables.get('admin_notifications').length,beforeDuplicateOwnerEvent.notifications,'An exact event key cannot create a second admin-bell event');assert.equal(tables.get('admin_push_deliveries').length,beforeDuplicateOwnerEvent.deliveries,'An exact event key cannot fan out duplicate device deliveries');assert.equal(tables.get('admin_notifications').length,2);
 const persistedNext=tables.get('admin_notifications').find(row=>row.eventKey==='next');assert.equal(persistedNext.title,'New message');assert.equal(persistedNext.body,'A renter replied','Exact event-key retries retain the first authoritative notification content');
 const next=tables.get('admin_push_deliveries')[1];fail=503;const sentBefore5xx=sent;await delivery.deliver.handler(ctx,{deliveryId:next._id});assert.equal(sent,sentBefore5xx+1);assert.equal(next.status,'permanent_failure');assert.equal(next.outcomeUncertain,true,'A 5xx after dispatch may have been accepted and is held as uncertain');const uncertain5xx=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===next._id);assert.equal(uncertain5xx.status,'uncertain');assert.equal(uncertain5xx.canRetry,false);await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:next._id}),/does not need a retry/i);const after5xx=sent;await delivery.deliver.handler(ctx,{deliveryId:next._id});assert.equal(sent,after5xx,'An uncertain 5xx is not automatically resent');assert.equal(scheduled.filter(job=>job[2]?.deliveryId===next._id).length,1,'An uncertain 5xx does not enqueue a retry');fail=0;
 await queueOwnerNotification(ctx,{...args,eventKey:'retry-after-429'});const retryAfter429=tables.get('admin_push_deliveries').at(-1);fail=429;await delivery.deliver.handler(ctx,{deliveryId:retryAfter429._id});assert.equal(retryAfter429.status,'retry','A definite rate limit remains retryable');const stale=retryAfter429.claimId;await db.patch(retryAfter429._id,{nextAttemptAt:0});fail=0;await delivery.deliver.handler(ctx,{deliveryId:retryAfter429._id});assert.equal(retryAfter429.status,'sent');await notification.finish.handler(ctx,{deliveryId:retryAfter429._id,claimId:stale,sent:false,expired:true});assert.equal(retryAfter429.status,'sent');
 const expiredNotice=await queueOwnerNotification(ctx,{...args,eventKey:'expired'});const expired=tables.get('admin_push_deliveries').find(row=>row.notificationId===expiredNotice);fail=410;await delivery.deliver.handler(ctx,{deliveryId:expired._id});assert.equal(expired.status,'permanent_failure');assert.equal(tables.get('admin_push_subscriptions')[0].enabled,false);
 await notification.subscribe.handler(ctx,{token:'admin',...sub});const disabledNotice=await queueOwnerNotification(ctx,{...args,eventKey:'disabled'});const disabled=tables.get('admin_push_deliveries').find(row=>row.notificationId===disabledNotice);await notification.disable.handler(ctx,{token:'admin',deviceId:sub.deviceId});const before=sent;await delivery.deliver.handler(ctx,{deliveryId:disabled._id});assert.equal(sent,before);assert.equal(disabled.status,'skipped');
 await notification.subscribe.handler(ctx,{token:'admin',...sub});await queueOwnerNotification(ctx,{...args,eventKey:'crashed-push'});const crashed=tables.get('admin_push_deliveries').at(-1);assert.ok(await notification.claim.handler(ctx,{deliveryId:crashed._id,claimId:'crashed-first'}));await db.patch(crashed._id,{nextAttemptAt:0,claimedAt:Date.now()-130000});const beforeUncertain=sent;assert.equal(await notification.claim.handler(ctx,{deliveryId:crashed._id,claimId:'crashed-recovery'}),null,'An expired in-flight push is never retransmitted because provider delivery is ambiguous');assert.equal(sent,beforeUncertain);assert.equal(crashed.status,'permanent_failure');assert.equal(crashed.outcomeUncertain,true);await notification.finish.handler(ctx,{deliveryId:crashed._id,claimId:'crashed-first',sent:true,expired:false});assert.equal(crashed.status,'permanent_failure','A late success cannot turn an uncertain delivery into a confirmed one');const crashedView=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===crashed._id);assert.equal(crashedView.status,'uncertain');assert.equal(crashedView.canRetry,false);await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:crashed._id}),/does not need a retry/i);
 await queueOwnerNotification(ctx,{...args,eventKey:'bounded-retry-cap'});const bounded=tables.get('admin_push_deliveries').at(-1);for(let attempt=0;attempt<5;attempt++){fail=429;await delivery.deliver.handler(ctx,{deliveryId:bounded._id});if(attempt<4)await db.patch(bounded._id,{nextAttemptAt:0});}assert.equal(bounded.status,'permanent_failure','Transient provider failures stop after the bounded retry budget');const beforeBounded=sent;await delivery.deliver.handler(ctx,{deliveryId:bounded._id});assert.equal(sent,beforeBounded,'An exhausted delivery cannot create an unbounded sixth send');await notification.retry.handler(ctx,{token:'admin',deliveryId:bounded._id});assert.equal(bounded.attempts,0,'An explicit admin retry starts a fresh bounded budget');fail=0;
 for(const status of [400,401,403,413,429]){await queueOwnerNotification(ctx,{...args,eventKey:`push-http-${status}`});const row=tables.get('admin_push_deliveries').at(-1);fail=status;await delivery.deliver.handler(ctx,{deliveryId:row._id});assert.equal(row.status,status===429?'retry':'permanent_failure',`Admin push HTTP ${status}`);assert.equal(tables.get('admin_push_subscriptions')[0].enabled,true,'Provider rejection alone does not expire the device');}fail=0;
 const newOwner=put('accounts',{email:'push-new-owner@example.invalid'}),movedBooking=put('bookings',{accountId:account._id,status:'pending_payment'});await queueOwnerNotification(ctx,{...args,eventKey:'push-owner-transfer',bookingId:movedBooking._id});const movedDelivery=tables.get('admin_push_deliveries').at(-1);await db.patch(movedBooking._id,{accountId:newOwner._id});const beforeTransfer=sent;await delivery.deliver.handler(ctx,{deliveryId:movedDelivery._id});assert.equal(sent,beforeTransfer,'A transferred rental does not send the previous chat push');assert.equal(movedDelivery.status,'permanent_failure');assert.equal((await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===movedDelivery._id).canRetry,false);await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:movedDelivery._id}),/ownership changed/i);
 assert.equal((await notification.latest.handler(ctx,{token:'admin'})).find(row=>row.eventKey==='next').rentalStage,'pending_payment');await notification.acknowledge.handler(ctx,{token:'admin',id:tables.get('admin_notifications')[0]._id});assert.equal(tables.get('admin_notifications')[0].read,true);
 await queueOwnerNotification(ctx,{eventKey:'system-warning',kind:'verification_failure',title:'Didit webhook rejected',body:'Synthetic alert'});const systemAlert=(await notification.latest.handler(ctx,{token:'admin'})).find(alert=>alert.eventKey==='system-warning');assert.equal(systemAlert.renterName,'System alert');assert.equal(systemAlert.rentalStage,'general');assert.equal(systemAlert.read,false);
 const guestBooking=put('bookings',{guestName:'  Jordan Example ',status:'pending_verification'});
 await queueOwnerNotification(ctx,{eventKey:'guest-stock-warning',kind:'checkout_failure',bookingId:guestBooking._id,title:'Rental stock needs checking',body:'Check stock.'});
 const guestAlert=(await notification.latest.handler(ctx,{token:'admin'})).find(alert=>alert.eventKey==='guest-stock-warning');
 assert.equal(guestAlert.renterName,'Jordan','Booking-only alerts identify the renter from the actual booking rather than saying Renter');
 assert.equal(guestAlert.bookingId,guestBooking._id,'The booking-only alert still opens the correct rental');
 assert.deepEqual(await notification.latest.handler(ctx,{token:'not-admin'}),[],'Guest booking names remain admin-only');
 const resumeOwner=put('accounts',{email:'resume-owner@example.invalid',name:'Resume Owner'});
 const resumeBooking=put('bookings',{accountId:resumeOwner._id,status:'confirmed'});
 const resumeThread=put('chat_threads',{accountId:resumeOwner._id,bookingId:resumeBooking._id,escalated:true,gafferGeneration:4,gafferResumeRecoveryAt:Number.MAX_SAFE_INTEGER,updatedAt:Date.now()});
 const resumeKey=`gaffer-resume-failure:${resumeThread._id}:4`;
 await queueOwnerNotification(ctx,{eventKey:resumeKey,kind:'gaffer_resume_failure',title:'Gaffer handoff needs attention',body:'Open the conversation.'});
 const getResume=async()=>(await notification.latest.handler(ctx,{token:'admin'})).find(row=>row.eventKey===resumeKey);
 assert.deepEqual(await notification.latest.handler(ctx,{token:'not-admin'}),[],'the link resolver is inaccessible to renters');
 assert.equal((await getResume()).bookingId,resumeBooking._id,'a currently owned rental is linked only in the authenticated admin feed');
 assert.equal((await getResume()).accountId,resumeOwner._id);
 assert.equal((tables.get('admin_notifications')??[]).find(row=>row.eventKey===resumeKey).bookingId,undefined,'the stored push notification stays unlinked');
 const anotherOwner=put('accounts',{email:'another-owner@example.invalid'});resumeBooking.accountId=anotherOwner._id;
 assert.equal(await getResume(),undefined,'a transferred booking no longer needs a handoff alert for the prior owner');
 resumeBooking.accountId=resumeOwner._id;resumeOwner.blockedAt=Date.now();
 assert.equal(await getResume(),undefined,'a restricted account no longer needs a handoff alert');
 resumeOwner.blockedAt=undefined;resumeThread.gafferGeneration=5;
 assert.equal(await getResume(),undefined,'a stale handoff alert disappears when the handoff generation changes');
 resumeThread.gafferGeneration=4;await db.delete(resumeBooking._id);
 assert.equal(await getResume(),undefined,'a deleted booking no longer needs a handoff alert');
 fail=0;await notification.subscribe.handler(ctx,{token:'admin',...sub});await queueOwnerNotification(ctx,{...args,eventKey:'general-thread',bookingId:undefined});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});assert.equal(payloads.at(-1).url,`/admin?account=${account._id}#messages`);
 const beforeStaleResumePush=sent;
 await queueOwnerNotification(ctx,{...args,eventKey:'gaffer-resume-failure:chat_threads-legacy:1',kind:'gaffer_resume_failure'});
 await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});
 assert.equal(sent,beforeStaleResumePush,'an old handoff without a current thread cannot send push');
 await queueOwnerNotification(ctx,{...args,eventKey:'verification-private-detail',kind:'verification_failure',title:'Verification needs review',body:'Sensitive provider details'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});assert.deepEqual(payloads.at(-1).notice,'verification_action');assert(!JSON.stringify(payloads.at(-1)).includes('Sensitive provider details'));assert((await notification.latest.handler(ctx,{token:'admin'})).some(alert=>alert.eventKey==='verification-private-detail'&&alert.body==='Sensitive provider details'),'Full detail remains available in authenticated admin');
 await queueOwnerNotification(ctx,{...args,eventKey:'verification-opening-issue',kind:'verification_failure',title:'Verification could not open',body:'Sensitive provider details'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});assert.equal(payloads.at(-1).notice,'verification_action');assert(!JSON.stringify(payloads.at(-1)).includes('Sensitive provider details'));assert.equal(payloads.at(-1).url,`/admin?rental=${booking._id}#messages`);
 const refundBooking=put('bookings',{accountId:account._id,status:'returned',depositHoldReturnReceipts:[{stripeRefundId:'re_hidden',status:'failed',attemptedAt:100,amountPence:10000}]});
 const refundNotice=put('admin_notifications',{eventKey:`captured-hold-return-refund-failed:${refundBooking._id}:re_hidden`,kind:'deposit_refund_failure',title:'Captured card refund failed',body:'Private refund amount £100',bookingId:refundBooking._id,createdAt:Date.now(),read:false});
 const refundDevice=await db.get(first.subscriptionId);
 const refundPush=put('admin_push_deliveries',{notificationId:refundNotice._id,subscriptionId:refundDevice._id,subscriptionUpdatedAt:refundDevice.updatedAt,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
 await delivery.deliver.handler(ctx,{deliveryId:refundPush._id});
 assert.equal(payloads.at(-1).url,`/admin?rental=${refundBooking._id}&action=captured-refund-status`);
 assert.equal(payloads.at(-1).notice,'return_refund_failed');
 assert.doesNotMatch(JSON.stringify(payloads.at(-1)),/re_hidden|£100/,'Device push never contains refund or monetary references');
 await queueOwnerNotification(ctx,{...args,eventKey:'identity-check-failed',kind:'identity_match',title:'Identity check needs attention',body:'A restricted-identity check could not finish.'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});assert.equal(payloads.at(-1).notice,'verification_action','Identity check failures must not be labeled as a possible match');
 const matchPersonKey='a'.repeat(64),matchBooking=put('bookings',{accountId:account._id,status:'confirmed',idVerifyStatus:'verified',idVerificationSource:'didit',diditSessionId:'didit-session-valid-match',idVerifiedAt:Date.now()-1000,renterPersonKey:matchPersonKey,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}}),restrictedAccount=put('accounts',{email:'restricted@test.invalid',normalizedEmail:'restricted@test.invalid',renterPersonKey:matchPersonKey,restrictionClass:'identity_safety_blacklist',blockedAt:Date.now()-500});
 await queueOwnerNotification(ctx,{...args,eventKey:`restricted-identity-match:${matchBooking._id}:${restrictedAccount._id}:${restrictedAccount.blockedAt}`,kind:'identity_match',accountId:account._id,bookingId:matchBooking._id,title:'Possible match to a restricted account',body:'Compare records manually; this is not proof of identity.'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});assert.equal(payloads.at(-1).notice,'account_match','A current verified renter match to a restricted account gets the privacy-safe match notice');
 const checkoutEvent={eventKey:'equipment-check-failed',kind:'checkout_failure',accountId:account._id,bookingId:booking._id,title:'Equipment stock needs review',body:'The equipment swap could not be confirmed. Check availability before handover.'};
 await queueOwnerNotification(ctx,checkoutEvent);const checkoutPersisted=tables.get('admin_notifications').find(row=>row.eventKey===checkoutEvent.eventKey);assert.equal(checkoutPersisted.title,checkoutEvent.title);assert.equal(checkoutPersisted.body,checkoutEvent.body);
 const checkoutDelivery=tables.get('admin_push_deliveries').at(-1);await delivery.deliver.handler(ctx,{deliveryId:checkoutDelivery._id});assert.equal(payloads.at(-1).notice,'rental_attention','Checkout failures should have an actionable rental category, not the generic team update');
 assert(!JSON.stringify(payloads.at(-1)).includes(checkoutEvent.body),'Specific failure details stay in the authenticated notification feed, not push payloads.');
 const stockBooking=put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-1000,checkoutPaidAt:Date.now()-2000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationConfirmationIssue:'manager_capacity_conflict'});
 await bookings.markVerificationConfirmationFailure.handler(ctx,{bookingId:stockBooking._id});
 await bookings.markVerificationConfirmationFailure.handler(ctx,{bookingId:stockBooking._id});
 const stockAlerts=tables.get('admin_notifications').filter(row=>row.eventKey===`paid-confirmation-failed:${stockBooking._id}`);
 assert.equal(stockAlerts.length,1,'Retries of the same real booking failure create only one alert');
 assert.equal(stockAlerts[0].title,'Paid booking availability needs attention');
 assert.match(stockAlerts[0].body,/stock needs review.*remains unconfirmed/i);
 assert.equal(adminNotificationCategory(stockAlerts[0].kind,stockAlerts[0].eventKey,stockAlerts[0].title),'Bookings & payments','A Manager stock conflict is not a Didit document problem');
 const stockPush=tables.get('admin_push_deliveries').find(row=>row.notificationId===stockAlerts[0]._id);
 await delivery.deliver.handler(ctx,{deliveryId:stockPush._id});
 assert.equal(payloads.at(-1).notice,'rental_attention','The same real stock failure uses the rental-action push category');
 const savedCardBooking=put('bookings',{accountId:account._id,status:'pending_verification',checkoutPaidAt:Date.now()-2000,securityPolicyVersion:'2026-11-immediate-claim-v3',savedCardStatus:'needs_setup',stripeCheckoutSessionId:'cs-current-card-fixture'});
 const savedCard=load('convex/savedCardState.ts');
 await savedCard.alertRecoveryFailure.handler(ctx,{bookingId:savedCardBooking._id,sessionId:'cs-old-card-fixture'});
 assert(!tables.get('admin_notifications').some(row=>row.eventKey===`saved-card-recovery:${savedCardBooking._id}`),'An obsolete checkout cannot raise the current payment alert');
 await savedCard.alertRecoveryFailure.handler(ctx,{bookingId:savedCardBooking._id,sessionId:savedCardBooking.stripeCheckoutSessionId});
 const savedCardNotice=tables.get('admin_notifications').find(row=>row.eventKey===`saved-card-recovery:${savedCardBooking._id}`);
 assert(savedCardNotice,'Paid rental card setup creates a durable notification');
 const savedCardPush=tables.get('admin_push_deliveries').find(row=>row.notificationId===savedCardNotice._id);
 await delivery.deliver.handler(ctx,{deliveryId:savedCardPush._id});
 assert.equal(payloads.at(-1).notice,'saved_card_setup','Actual staff push identifies the next handover check');
 assert(!JSON.stringify(payloads.at(-1)).includes(savedCardNotice.body),'Provider and rental details are not pushed to the lock screen');
 const messageAlert={kind:'renter_message',accountId:account._id,bookingId:booking._id,title:'New rental message',body:'A renter replied'};
 for(const eventKey of ['group-one','group-two']){await queueOwnerNotification(ctx,{...messageAlert,eventKey});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});}
 assert.equal(payloads.at(-1).tag,payloads.at(-2).tag,'Messages in one conversation replace the previous device notification');
 assert.equal(pushOptions.at(-1).topic,pushOptions.at(-2).topic,'Undelivered messages in one conversation collapse at the push service');
 assert.equal(tables.get('admin_notifications').filter(row=>['group-one','group-two'].includes(row.eventKey)).length,2,'Grouping preserves the complete admin feed');
 assert(!payloads.at(-1).tag.includes(account._id),'Notification tags do not expose account IDs');
 await queueOwnerNotification(ctx,{...messageAlert,eventKey:'group-other',bookingId:undefined,title:'New support message'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});
 assert.notEqual(payloads.at(-1).tag,payloads.at(-2).tag,'Separate conversations stay separate');
 await queueOwnerNotification(ctx,{...messageAlert,eventKey:'distinct-attention',kind:'verification_failure',title:'Verification needs review'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});
 assert.match(payloads.at(-1).tag,/^alert-[a-f0-9]{32}$/,'Important non-message alerts use an opaque event-specific tag');
 assert.notEqual(payloads.at(-1).tag,payloads.at(-2).tag,'Important non-message alerts are never collapsed into chat notifications');
 const privateEventKey='email-failure:renter@example.invalid:provider-reference';
 await queueOwnerNotification(ctx,{...messageAlert,eventKey:privateEventKey,kind:'email_failure',title:'Email needs attention'});await delivery.deliver.handler(ctx,{deliveryId:tables.get('admin_push_deliveries').at(-1)._id});
 assert(!JSON.stringify(payloads.at(-1)).includes(privateEventKey),'Event identifiers and addresses stay out of device push payloads');
 assert.match(payloads.at(-1).tag,/^alert-[a-f0-9]{32}$/);
 assert.equal(renterMessageAlertGroupKey({...messageAlert,emailThreadId:'email-thread'}),null,'Email thread alerts are not collapsed into renter chat');
 assert.equal(renterMessageAlertGroupKey({...messageAlert,title:'A special message requires attention'}),null,'Unrecognised alert titles retain distinct notifications');
 for(let index=0;index<6;index++)put('admin_notifications',{eventKey:`manager-review-${index}`,kind:'checkout_failure',title:`Manager fixture ${index}`,body:'Private details',createdAt:Date.now(),read:false,managerStatus:'review',managerDueAt:Date.now(),managerLastError:'Manager bridge configuration needs review'});
 const managerView=await notification.settings.handler(ctx,{token:'admin'});assert.equal(managerView.managerNeedsReview.length,5);assert.equal(managerView.moreManagerNeedsReview,true);assert(!JSON.stringify(managerView.managerNeedsReview).includes('Private details'),'Manager status omits private message contents');await assert.rejects(notification.settings.handler(ctx,{token:'bad'}),/unauthorized/);
 const validManager=put('admin_notifications',{eventKey:'manager-valid-link',kind:'renter_message',title:'Message needs attention',body:'Private message',accountId:account._id,bookingId:booking._id,createdAt:Date.now(),read:false,managerStatus:'review',managerDueAt:Date.now()}),staleManager=put('admin_notifications',{eventKey:'manager-stale-link',kind:'renter_message',title:'Old conversation',body:'Private message',accountId:account._id,bookingId:movedBooking._id,createdAt:Date.now(),read:false,managerStatus:'review',managerDueAt:Date.now()});
 const linkedManager=(await notification.settings.handler(ctx,{token:'admin'})).managerNeedsReview;assert.equal(linkedManager.find(row=>row._id===validManager._id).href,`/admin?rental=${booking._id}#messages`);assert.equal(linkedManager.find(row=>row._id===staleManager._id).href,null,'A transferred rental never produces a stale chat link');
 const previousOutbound=process.env.RMV2_OUTBOUND_ENABLED;process.env.RMV2_OUTBOUND_ENABLED='false';try{const pausedBefore=await notification.settings.handler(ctx,{token:'admin'});assert.equal(pausedBefore.managerPaused,true);const pausedBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'attention',rmv2SyncAttempts:12,rmv2Revision:42,rmv2SyncIncidentGeneration:42});put('admin_notifications',{eventKey:`rental-manager-sync:${pausedBooking._id}:41:attention`,kind:'checkout_failure',bookingId:pausedBooking._id,title:'Old paused sync',body:'Old state',createdAt:Date.now(),read:false,managerStatus:'queued',managerDueAt:Date.now()});assert.equal((await notification.settings.handler(ctx,{token:'admin'})).managerWaiting,false,'A queued alert from a superseded Rental Manager generation does not keep the paused banner active');put('admin_notifications',{eventKey:'manager-paused-queued',kind:'checkout_failure',title:'Queued fixture',body:'Private',createdAt:Date.now(),read:false,managerStatus:'queued',managerDueAt:Date.now()});const paused=await notification.settings.handler(ctx,{token:'admin'});assert.equal(paused.managerWaiting,true,'Paused Manager delivery exposes current queued work without claiming delivery');}finally{previousOutbound===undefined?delete process.env.RMV2_OUTBOUND_ENABLED:process.env.RMV2_OUTBOUND_ENABLED=previousOutbound;}
 const deletedSupport=put('accounts',{email:'deleted-support@example.invalid'});await queueOwnerNotification(ctx,{eventKey:'push-deleted-support',kind:'renter_message',accountId:deletedSupport._id,title:'Support message',body:'Private'});const deletedPush=tables.get('admin_push_deliveries').at(-1);const deletedManager=put('admin_notifications',{eventKey:'manager-deleted-support',kind:'renter_message',accountId:deletedSupport._id,title:'Support alert',body:'Private',read:false,createdAt:Date.now(),managerStatus:'review',managerDueAt:Date.now()});await db.delete(deletedSupport._id);const beforeDeleted=sent;await delivery.deliver.handler(ctx,{deliveryId:deletedPush._id});assert.equal(sent,beforeDeleted,'Deleted support accounts cannot receive stale admin push links');assert.equal(deletedPush.status,'permanent_failure');const deletedView=await notification.settings.handler(ctx,{token:'admin'});assert.equal(deletedView.managerNeedsReview.find(row=>row._id===deletedManager._id).href,null);assert.equal(deletedView.deliveries.find(row=>row._id===deletedPush._id).canRetry,false);await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:deletedPush._id}),/ownership changed/i);
 const staleQuestion=put('messages',{accountId:account._id,bookingId:movedBooking._id,sender:'renter',at:Date.now()-2,text:'A private question'});
 const staleBot=put('messages',{accountId:account._id,bookingId:movedBooking._id,sender:'bot',at:Date.now()-1,text:'Answered'});put('chat_threads',{accountId:account._id,bookingId:movedBooking._id,escalated:false,gafferGeneration:0});put('gaffer_alert_jobs',{accountId:account._id,bookingId:movedBooking._id,renterMessageId:staleQuestion._id,botMessageId:staleBot._id,generation:0,state:'notified'});const staleFeed=put('admin_notifications',{eventKey:`gaffer-handled:${staleBot._id}`,kind:'gaffer_handled',accountId:account._id,bookingId:movedBooking._id,title:'Gaffer handled the enquiry',body:'Open the conversation',createdAt:Date.now(),read:false});
 assert.equal((await notification.latest.handler(ctx,{token:'admin'})).some(row=>row._id===staleFeed._id),false,'A transferred conversation no longer displays a resolved-summary alert');
 assert.ok(await db.get(staleFeed._id),'Removing an obsolete summary from the active inbox preserves its audit row');
 await db.delete(staleFeed._id);
 const handledBot=put('messages',{accountId:account._id,bookingId:booking._id,sender:'bot',at:Date.now(),text:'Answered'});
 const handledId=await queueOwnerNotification(ctx,{eventKey:`gaffer-handled:${handledBot._id}`,kind:'gaffer_handled',accountId:account._id,bookingId:booking._id,title:'Gaffer handled the enquiry',body:'Gaffer answered; the renter has not replied.'});
 const handledPush=tables.get('admin_push_deliveries').at(-1);put('messages',{accountId:account._id,bookingId:booking._id,sender:'renter',at:handledBot.at,_creationTime:handledBot._creationTime,text:'Another question'});
 const beforeHandled=sent;await delivery.deliver.handler(ctx,{deliveryId:handledPush._id});assert.equal(handledPush.status,'skipped');assert.equal(sent,beforeHandled,'A same-millisecond renter reply cancels a stale handled push');
 const handledFeed=(await notification.latest.handler(ctx,{token:'admin'})).find(row=>row._id===handledId);assert.equal(handledFeed,undefined,'A new renter reply removes the stale Gaffer-resolved alert from the authenticated feed');
 await notification.subscribe.handler(ctx,{token:'admin',...sub});
 await queueOwnerNotification(ctx,{...args,eventKey:'registration-replay-retains-alert'});
 const retainedDelivery=tables.get('admin_push_deliveries').at(-1),versionBeforeReplay=tables.get('admin_push_subscriptions').find(row=>row.deviceId===sub.deviceId).updatedAt;
 await notification.subscribe.handler(ctx,{token:'admin',...sub});
 assert.equal(tables.get('admin_push_subscriptions').find(row=>row.deviceId===sub.deviceId).updatedAt,versionBeforeReplay,'identical registration keeps pending delivery valid');
 const beforeReplay=sent;await delivery.deliver.handler(ctx,{deliveryId:retainedDelivery._id});assert.equal(sent,beforeReplay+1);assert.equal(retainedDelivery.status,'sent','a repeated identical registration does not drop a queued notification');
 await queueOwnerNotification(ctx,{...args,eventKey:'registration-key-change-invalidates'});
 const staleDelivery=tables.get('admin_push_deliveries').at(-1),changedSub={...sub,auth:crypto.randomBytes(16).toString('base64url')};
 await notification.subscribe.handler(ctx,{token:'admin',...changedSub});const beforeKeyChange=sent;await delivery.deliver.handler(ctx,{deliveryId:staleDelivery._id});
 assert.equal(sent,beforeKeyChange);assert.equal(staleDelivery.status,'skipped','a changed browser key invalidates old pending delivery');
 const timeoutNotice=await queueOwnerNotification(ctx,{eventKey:'push-timeout-after-dispatch',kind:'checkout_failure',bookingId:booking._id,title:'Rental sync needs attention',body:'Private details'}),timeoutDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===timeoutNotice);timeoutAfterDispatch=true;const beforeTimeoutSend=sent;await delivery.deliver.handler(ctx,{deliveryId:timeoutDelivery._id});assert.equal(sent,beforeTimeoutSend+1,'The simulated provider accepts dispatch before the client times out');assert.equal(timeoutDelivery.status,'permanent_failure');assert.equal(timeoutDelivery.outcomeUncertain,true);const timeoutView=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===timeoutDelivery._id);assert.equal(timeoutView.status,'uncertain');assert.equal(timeoutView.canRetry,false);assert.match(timeoutView.lastError,/may have reached the device/);const timeoutSendCount=sent;await delivery.deliver.handler(ctx,{deliveryId:timeoutDelivery._id});assert.equal(sent,timeoutSendCount,'An ambiguous post-dispatch timeout is not replayed');assert.equal(scheduled.filter(job=>job[2]?.deliveryId===timeoutDelivery._id).length,1,'An uncertain push does not schedule automatic retry');await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:timeoutDelivery._id}),/does not need a retry/i);
 const preflightNotice=await queueOwnerNotification(ctx,{eventKey:'push-preflight-missing-config',kind:'checkout_failure',bookingId:booking._id,title:'Rental sync needs attention',body:'Private details'}),preflightDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===preflightNotice),pushKeys={publicKey:process.env.ADMIN_PUSH_PUBLIC_KEY,privateKey:process.env.ADMIN_PUSH_PRIVATE_KEY},beforePreflightSend=sent;delete process.env.ADMIN_PUSH_PUBLIC_KEY;delete process.env.ADMIN_PUSH_PRIVATE_KEY;try{await delivery.deliver.handler(ctx,{deliveryId:preflightDelivery._id});assert.equal(sent,beforePreflightSend,'Missing VAPID keys fail before calling the push provider');assert.equal(preflightDelivery.status,'permanent_failure');assert.equal(preflightDelivery.outcomeUncertain,false,'A preflight failure is known not to have reached the device');const preflightView=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===preflightDelivery._id);assert.equal(preflightView.canRetry,true,'A known preflight failure can be manually retried after fixing configuration');assert.match(preflightView.lastError,/Push was not sent/i);}finally{process.env.ADMIN_PUSH_PUBLIC_KEY=pushKeys.publicKey;process.env.ADMIN_PUSH_PRIVATE_KEY=pushKeys.privateKey;}await notification.retry.handler(ctx,{token:'admin',deliveryId:preflightDelivery._id});await delivery.deliver.handler(ctx,{deliveryId:preflightDelivery._id});assert.equal(sent,beforePreflightSend+1,'After configuration is restored, the safely retried push is delivered once');assert.equal(preflightDelivery.status,'sent');
 const generationFailureNotice=await queueOwnerNotification(ctx,{eventKey:'push-preflight-generation-failure',kind:'checkout_failure',bookingId:booking._id,title:'Rental sync needs attention',body:'Private details'}),generationFailure=tables.get('admin_push_deliveries').find(row=>row.notificationId===generationFailureNotice),beforeGenerationFailure=sent;preflightFailure=true;await delivery.deliver.handler(ctx,{deliveryId:generationFailure._id});preflightFailure=false;assert.equal(sent,beforeGenerationFailure,'Request-generation errors are caught before the provider dispatch');assert.equal(generationFailure.status,'permanent_failure');assert.equal(generationFailure.outcomeUncertain,false,'A synchronous request-generation error is a proven non-send');const generationFailureView=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===generationFailure._id);assert.equal(generationFailureView.canRetry,true);await notification.retry.handler(ctx,{token:'admin',deliveryId:generationFailure._id});await delivery.deliver.handler(ctx,{deliveryId:generationFailure._id});assert.equal(sent,beforeGenerationFailure+1,'A pre-dispatch generation error can be safely retried after repair');
 const {postRentalMessage}=load('convex/lib/rentalChat.ts');
 const supportAccount=put('accounts',{email:'unread-support@example.invalid'});
 const firstSupport=await postRentalMessage(ctx,{accountId:supportAccount._id,sender:'renter',text:'Question about camera rentals'});
 const secondSupport=await postRentalMessage(ctx,{accountId:supportAccount._id,sender:'renter',text:'It is for next weekend'});
 const supportNotice=messageId=>tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${messageId}`);
 const secondSupportNotice=supportNotice(secondSupport);
 const secondSupportDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===secondSupportNotice._id);
 const supportPush={deliveryId:secondSupportDelivery._id,claimId:'support-notice-before-read'};
 assert.ok(await notification.claim.handler(ctx,supportPush));
 const supportThread=tables.get('chat_threads').find(row=>row.accountId===supportAccount._id);
 const olderSupport=await db.get(firstSupport), newerSupport=await db.get(secondSupport);
 await db.patch(firstSupport,{at:newerSupport.at});
 await db.patch(supportThread._id,{ownerReadAt:newerSupport.at,ownerReadCreationTime:olderSupport._creationTime});
 assert.equal(await notification.currentAdminNotification(ctx,supportNotice(firstSupport)),null,'An exact read marker retires its own generic alert even before acknowledgement finishes');
 assert.ok(await notification.beforeDelivery.handler(ctx,supportPush),'An unread message with the same timestamp stays eligible');
 const originalBotToken=process.env.BOT_TOKEN;
 process.env.BOT_TOKEN='support-read-fixture-token';
 try {
  await load('convex/chat.ts').botMarkRead.handler(ctx,{botToken:process.env.BOT_TOKEN,accountId:supportAccount._id});
 } finally {
  if(originalBotToken===undefined)delete process.env.BOT_TOKEN;else process.env.BOT_TOKEN=originalBotToken;
 }
 assert.equal(await notification.beforeDelivery.handler(ctx,supportPush),null,'A legacy staff read also cancels already leased delivery');
 const extensions=load('convex/rentalExtensions.ts');
 const extensionOwner=put('accounts',{email:'extension-notice@fixture.invalid',normalizedEmail:'extension-notice@fixture.invalid',emailVerifiedAt:Date.now()-1000});
 const extensionToken='extension-admin-notice-session';
 put('sessions',{accountId:extensionOwner._id,token:extensionToken,expiresAt:Date.now()+3600000});
 const extensionStart=Math.floor(Date.now()/86400000)*86400000+10*86400000;
 const extensionUnit=put('inventory_units',{name:'Camera',quantityOwned:1});
 const extensionListing=put('listings',{title:'Camera',active:true,depositAmount:100,pricing:{daily:25},components:[{inventoryUnitId:extensionUnit._id,qty:1}]});
 const extensionLine={listingId:extensionListing._id,title:extensionListing.title,qty:1,start:extensionStart,end:extensionStart+86400000,pickupTime:'10:00',returnTime:'18:00',lineTotal:50};
 const extensionBooking=put('bookings',{accountId:extensionOwner._id,guestEmail:extensionOwner.email,status:'confirmed',paidConfirmedAt:Date.now()-1000,
  verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-1000,
  verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[extensionLine]});
 put('reservations',{bookingId:extensionBooking._id,inventoryUnitId:extensionUnit._id,listingId:extensionListing._id,
  start:extensionLine.start,end:extensionLine.end,qty:1,source:'site',status:'confirmed'});
 const extensionStock=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
 const extensionArgs={token:extensionToken,bookingId:extensionBooking._id,extraDays:2,lineItemIndexes:[0],requestedReturnTime:'18:00'};
 const extensionQuote=await extensions.quote.handler(ctx,extensionArgs);
 assert.equal(extensionQuote.available,true,extensionQuote.reason);
 const extensionSubmission=await extensions.request.handler(ctx,{...extensionArgs,requestKey:'owner-extension-request-notice-01',expectedAmount:extensionQuote.priceDelta,expectedBase:extensionQuote.baseLines});
 const requestMessage=tables.get('messages').find(row=>row.meta?.kind==='extension_request'&&row.meta.requestId===extensionSubmission.requestId)._id;
 const requestAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${requestMessage}`);
 assert.equal(requestAlert.title,'Rental request · Extension');
 assert.equal((await notification.currentAdminNotification(ctx,requestAlert)).body,'2 extra days requested. Original return still applies.');
 const extensionReviewDevice=tables.get('admin_push_deliveries').find(row=>row.notificationId===requestAlert._id);
 await db.patch(extensionListing._id,{pricing:{daily:30}});
 assert.equal(await notification.currentAdminNotification(ctx,requestAlert),null,'A new listing rate makes an existing extension quote ineligible for an actionable alert');
 await db.patch(extensionListing._id,{pricing:{daily:25}});
 const extensionRaceDevice=put('admin_push_deliveries',{...extensionReviewDevice,_id:'admin_push_deliveries-extension-review-race'});
 const extensionReviewClaim={deliveryId:extensionRaceDevice._id,claimId:'extension-stock-changed-after-claim'};
 assert.ok(await notification.claim.handler(ctx,extensionReviewClaim));
 await db.patch(extensionUnit._id,{quantityOwned:0});
 assert.equal(await notification.beforeDelivery.handler(ctx,extensionReviewClaim),null,'A stock change suppresses a previously claimed extension review notification');
 await db.patch(extensionUnit._id,{quantityOwned:1});
 await db.delete(extensionStock._id);
 const day=Math.floor(Date.now()/86400000)*86400000+10*86400000;
 const paidBooking=put('bookings',{accountId:account._id,status:'confirmed',currency:'GBP',stripePaymentIntentId:'pi_owner_paid_fixture',
  checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:10000,depositAmount:0,
  paidConfirmedAt:Date.now()-1000,idVerifyStatus:'verified',idVerificationSource:'didit',verificationProvider:'didit',idVerifiedAt:Date.now()-1000,
  verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{start:day,end:day+86400000,pickupTime:'10:00',returnTime:'18:00'}]});
 await load('convex/lib/paidRentalConfirmation.ts').queuePaidRentalConfirmation(ctx,paidBooking._id,'didit');
 const paidAlert=tables.get('admin_notifications').find(row=>row.eventKey===`paid:${paidBooking._id}`);
 assert.equal((await notification.currentAdminNotification(ctx,paidAlert)).title,'Paid rental confirmed');
 const paidDevice=tables.get('admin_push_deliveries').find(row=>row.notificationId===paidAlert._id);
 assert.ok(await notification.claim.handler(ctx,{deliveryId:paidDevice._id,claimId:'paid-booking-readiness-race'}));
 await db.patch(paidBooking._id,{diditProviderPendingRevision:1});
 const suspendedPaid=await notification.beforeDelivery.handler(ctx,{deliveryId:paidDevice._id,claimId:'paid-booking-readiness-race'});
 assert.equal(suspendedPaid.notification.title,'Paid rental needs a handover check','Reconciliation changes the wording after the alert is claimed');
 await db.patch(paidBooking._id,{diditProviderPendingRevision:undefined,status:'active',pickedUpAt:Date.now()-1000});
 assert.equal((await notification.currentAdminNotification(ctx,paidAlert)).title,'Paid rental is on hire');
 await db.patch(paidBooking._id,{status:'returned'});
 assert.equal(await notification.beforeDelivery.handler(ctx,{deliveryId:paidDevice._id,claimId:'paid-booking-readiness-race'}),null,'A closed rental cannot reappear as an incoming payment alert');
 const activeRental=put('bookings',{accountId:account._id,status:'active',lineItems:[{start:day,end:day+86400000}]});
 const exchange=put('active_exchange_proposals',{bookingId:activeRental._id,accountId:account._id,status:'accepted'});
 const exchangeMessage=await postRentalMessage(ctx,{accountId:account._id,bookingId:activeRental._id,sender:'renter',text:'I am interested',meta:{kind:'active_exchange_interest',exchangeId:exchange._id}});
 const exchangeAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${exchangeMessage}`);
 assert.equal(exchangeAlert.title,'Rental request · Equipment estimate','An active-exchange response is identifiable in the owner notification');
 const exchangeDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===exchangeAlert._id);
 await delivery.deliver.handler(ctx,{deliveryId:exchangeDelivery._id});
 assert.equal(payloads.at(-1).notice,'request_equipment_estimate','A real equipment-estimate response receives its own privacy-safe push type');
 assert(!JSON.stringify(payloads.at(-1)).includes('I am interested'),'The renter message is not exposed on the lock screen');
 const requestDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===requestAlert._id);
 const deliveryStock=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
 await delivery.deliver.handler(ctx,{deliveryId:requestDelivery._id});
 await db.delete(deliveryStock._id);
 assert.equal(payloads.at(-1).notice,'request_extension','Real extension events reach push with the correct actionable category');
 assert.equal(payloads.at(-1).url,`/admin?rental=${extensionBooking._id}&message=${requestMessage}#messages`,'The device receives a link to the exact extension request without its private content');
 assert.match(payloads.at(-1).tag,/^alert-/,'Rental requests must not collapse into ordinary chat alerts');
 const timingHandlers=load('convex/rentalRequests.ts');
 const {publicItemSelectionKey}=load('convex/lib/rentalRequestItems.ts');
 const pendingTiming=async(handoverKind)=>{
  const timingOwner=put('accounts',{email:`timing-${handoverKind}@fixture.invalid`,normalizedEmail:`timing-${handoverKind}@fixture.invalid`,emailVerifiedAt:Date.now()-1000});
  const token=`timing-${handoverKind}-fixture`;
  put('sessions',{accountId:timingOwner._id,token,expiresAt:Date.now()+3600000});
  const line={listingId:'listings-timing-camera',title:'Camera',qty:1,start:day,end:day+86400000,pickupTime:'10:00'};
  const booking=put('bookings',{...paidBooking,_id:`bookings-timing-${handoverKind}`,accountId:timingOwner._id,status:'confirmed',pickedUpAt:undefined,returnTime:'17:00',lineItems:[line]});
  const previewKey=`handover-preview-${handoverKind}`;
  const previewCtx={...ctx,runQuery:async(ref,args)=>{
   assert.equal(ref,'rentalOperations.renterHandoverPreview');
   return {ok:true,controlsSnapshot:previewKey,lineIndexes:args.lineIndexes,kind:args.kind,time:args.time};
  }};
  const {messageId}=await timingHandlers.submit.handler(previewCtx,{token,bookingId:booking._id,requestId:`origin-timing-request-${handoverKind}`,
   kind:'handover',detail:'Please move the requested handover time.',handoverKind,handoverTime:'18:00',handoverLineIndexes:[0],
   displayedHandoverSnapshot:previewKey,expectedItemKeys:[await publicItemSelectionKey(line)]});
  return {booking,line,alert:tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${messageId}`)};
 };
 const pickupTiming=await pendingTiming('pickup'), returnTiming=await pendingTiming('return');
 assert.equal((await notification.currentAdminNotification(ctx,pickupTiming.alert)).body,'Pickup requested at 18:00 London time.');
 assert.equal((await notification.currentAdminNotification(ctx,returnTiming.alert)).body,'Return requested at 18:00 London time.');
 const pickupDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===pickupTiming.alert._id);
 const pickupDeliveryArgs={deliveryId:pickupDelivery._id,claimId:'pickup-request-before-handover'};
 assert.ok(await notification.claim.handler(ctx,pickupDeliveryArgs));
 await db.patch(pickupTiming.booking._id,{pickedUpAt:Date.now()});
 assert.equal(await notification.beforeDelivery.handler(ctx,pickupDeliveryArgs),null,'Pickup evidence suppresses an alert even before the booking status updates');
 const returnDevice=tables.get('admin_push_deliveries').find(row=>row.notificationId===returnTiming.alert._id);
 const returnClaim={deliveryId:returnDevice._id,claimId:'return-request-before-kit-change'};
 assert.ok(await notification.claim.handler(ctx,returnClaim));
 await db.patch(returnTiming.booking._id,{status:'active'});
 assert.ok(await notification.beforeDelivery.handler(ctx,returnClaim),'An active rental may still need a return-time change');
 await db.patch(returnTiming.booking._id,{lineItems:[{...returnTiming.line,qty:2}]});
 assert.equal(await notification.beforeDelivery.handler(ctx,returnClaim),null,'A changed item selection suppresses the previously claimed return alert');
 assert.equal(await notification.currentAdminNotification(ctx,returnTiming.alert),null,'The historical request no longer advertises an actionable time change');
 await db.patch(returnTiming.booking._id,{lineItems:[returnTiming.line],returnTime:'18:00'});
 assert.equal(await notification.beforeDelivery.handler(ctx,returnClaim),null,'An already adopted return time does not ask staff to change the schedule again');
 await db.patch(returnTiming.booking._id,{status:'returned',lineItems:[returnTiming.line]});
 assert.equal(await notification.currentAdminNotification(ctx,returnTiming.alert),null,'Returning the rental retires a pending timing change');
 const moveOwner=put('accounts',{email:'move-owner-notice@fixture.invalid',normalizedEmail:'move-owner-notice@fixture.invalid',emailVerifiedAt:Date.now()-1000});
 const moveToken='move-owner-notice-session';
 put('sessions',{accountId:moveOwner._id,token:moveToken,expiresAt:Date.now()+3600000});
 const moveUnit=put('inventory_units',{name:'Camera',quantityOwned:1});
 const moveListing=put('listings',{title:'Camera',active:true,depositAmount:10,components:[{inventoryUnitId:moveUnit._id,qty:1}]});
 const moveLine={listingId:moveListing._id,title:moveListing.title,start:day,end:day+86400000,qty:1,lineTotal:50};
 const moveBooking=put('bookings',{...paidBooking,_id:'bookings-request-move-notice',accountId:moveOwner._id,guestEmail:moveOwner.email,
  status:'confirmed',pickedUpAt:undefined,pickupTime:'10:00',returnTime:'18:00',subtotal:50,total:50,lineItems:[moveLine]});
 put('reservations',{bookingId:moveBooking._id,inventoryUnitId:moveUnit._id,listingId:moveListing._id,start:moveLine.start,end:moveLine.end,qty:1,source:'site',status:'confirmed'});
 const sharedMoveStock=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
 const moveOperations=load('convex/rentalOperations.ts');
 const proposedStart=day+3*86400000;
 const moveDetail='Please move my rental to the requested dates.';
 const movePreview=await moveOperations.renterReschedulePreview.handler(ctx,{token:moveToken,bookingId:moveBooking._id,start:proposedStart,reason:moveDetail});
 assert.equal(movePreview.ok,true,movePreview.reason);
 const moveCtx={...ctx,runQuery:(ref,args)=>{
  assert.equal(ref,'rentalOperations.renterReschedulePreview');
  return moveOperations.renterReschedulePreview.handler(ctx,args);
 }};
 const dateSubmission=await timingHandlers.submit.handler(moveCtx,{token:moveToken,bookingId:moveBooking._id,requestId:'owner-date-change-request-01',
  kind:'dates',detail:moveDetail,proposedStart,displayedDatePreview:{end:movePreview.end,snapshot:movePreview.controlsSnapshot}});
 const moveAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${dateSubmission.messageId}`);
 const moveDevice=tables.get('admin_push_deliveries').find(row=>row.notificationId===moveAlert._id);
 const moveClaim={deliveryId:moveDevice._id,claimId:'date-stock-changed-after-claim'};
 assert.match((await notification.currentAdminNotification(ctx,moveAlert)).body,/^Requested dates:/);
 assert.ok(await notification.claim.handler(ctx,moveClaim));
 const stockConflict=put('reservations',{inventoryUnitId:moveUnit._id,listingId:moveListing._id,start:proposedStart,end:movePreview.end,qty:1,source:'site',status:'confirmed'});
 assert.equal(await notification.beforeDelivery.handler(ctx,moveClaim),null,'A new stock conflict suppresses a previously claimed date relocation alert');
 await db.delete(stockConflict._id);
 assert.ok(await notification.beforeDelivery.handler(ctx,moveClaim),'The exact request is still valid when its original availability returns');
 await db.patch(moveBooking._id,{lineItems:[{...moveLine,end:moveLine.end+86400000}]});
 assert.equal(await notification.currentAdminNotification(ctx,moveAlert),null,'A changed rental duration invalidates the renter’s original date request');
 await db.delete(sharedMoveStock._id);
 const refundBookingForReview=put('bookings',{accountId:account._id,status:'confirmed',paidConfirmedAt:Date.now()-1000,
  stripePaymentIntentId:'pi_original_review_fixture',depositAmount:0});
 const refundRequestArgs={token:'renter',bookingId:refundBookingForReview._id,requestId:'owner-alert-refund-review-01',
  kind:'refund',detail:'Please review the original rental charge.'};
 const refundSubmission=await load('convex/rentalRequests.ts').submit.handler(ctx,refundRequestArgs);
 const refundReview=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${refundSubmission.messageId}`);
 const refundReviewDevice=tables.get('admin_push_deliveries').find(row=>row.notificationId===refundReview._id);
 const refundReviewClaim={deliveryId:refundReviewDevice._id,claimId:'refund-eligibility-after-claim'};
 assert.match((await notification.currentAdminNotification(ctx,refundReview)).body,/original payment/i);
 assert.ok(await notification.claim.handler(ctx,refundReviewClaim));
 assert.ok(await notification.beforeDelivery.handler(ctx,refundReviewClaim),'A paid confirmed rental can notify independently of verification');
 await db.patch(refundBookingForReview._id,{stripePaymentIntentId:undefined});
 assert.equal(await notification.beforeDelivery.handler(ctx,refundReviewClaim),null,'Losing the original payment suppresses a previously claimed review alert');
 const refundReturnAt=Date.now()-1000;
 await db.patch(refundBookingForReview._id,{status:'returned',stripePaymentIntentId:'pi_original_review_fixture',
  returnedAt:refundReturnAt,actualReturnedAt:refundReturnAt,lateFeeAmount:0,lateFeeStatus:'none',
  returnStatement:{issuedAt:refundReturnAt,actualReturnedAt:refundReturnAt,securityPaid:0,securityRefunded:0,damageTotal:0,damageFromHold:0,lateAssessed:0,rentalRefunded:0},
  returnDecision:{actualReturnedAt:refundReturnAt,damageKept:0,chargeLate:false}});
 assert.ok(await notification.beforeDelivery.handler(ctx,refundReviewClaim),'A genuine clean return can still notify staff');
 const refundReviewSecurityCharge=put('rental_security_charges',{bookingId:refundBookingForReview._id,state:'processing'});
 assert.equal(await notification.beforeDelivery.handler(ctx,refundReviewClaim),null,'A new security charge closes the clean-return exception before dispatch');
 assert.equal(await notification.currentAdminNotification(ctx,refundReview),null,'The review also leaves the actionable admin inbox');
 await db.delete(refundReviewSecurityCharge._id);
 const selected={listingId:'listings-selected-camera',title:'Camera',qty:1,start:day,end:day+86400000,lineTotal:50,lineInstanceId:'00000000-0000-4000-8000-000000000001'};
 const other={...selected,listingId:'listings-other-lens',title:'Lens',lineInstanceId:'00000000-0000-4000-8000-000000000002'};
 const kitBooking=put('bookings',{accountId:account._id,status:'confirmed',lineItems:[selected,other]});
 const {itemSelectionKey}=load('convex/lib/rentalRequestItems.ts');
 const itemRequestId=await postRentalMessage(ctx,{accountId:account._id,bookingId:kitBooking._id,sender:'renter',text:'Please review this equipment request',meta:{type:'rental_change_request',kind:'items'}});
 const kitRequest=put('rental_change_requests',{messageId:itemRequestId,accountId:account._id,bookingId:kitBooking._id,kind:'items',status:'pending',
  requestedItems:{lineIndexes:[0],selections:[{originalIndex:0,...selected,snapshotKey:itemSelectionKey(selected)}]}});
 const kitAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${itemRequestId}`);
 const kitPush=tables.get('admin_push_deliveries').find(row=>row.notificationId===kitAlert._id);
 const kitClaim={deliveryId:kitPush._id,claimId:'item-selection-changed-after-claim'};
 assert.equal((await notification.currentAdminNotification(ctx,kitAlert)).body,'Change requested for 1 listing.');
 assert.ok(await notification.claim.handler(ctx,kitClaim));
 await db.patch(kitBooking._id,{lineItems:[other,selected]});
 assert.ok(await notification.beforeDelivery.handler(ctx,kitClaim),'A harmless reorder retains the identified item request');
 await db.patch(kitBooking._id,{lineItems:[other,{...selected,qty:2}]});
 assert.equal(await notification.beforeDelivery.handler(ctx,kitClaim),null,'A quantity change stops a previously claimed kit request alert');
 assert.equal(await notification.currentAdminNotification(ctx,kitAlert),null,'The stale request no longer appears as an actionable inbox alert');
 assert.equal(kitRequest.status,'pending','The historical request stays available in the conversation');
 const cancellationBooking=put('bookings',{accountId:account._id,status:'confirmed',paidConfirmedAt:Date.now()-1000,
  verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-1000,
  verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},pickupTime:'10:00',returnTime:'18:00',
  agreementDocs:[{kind:'cancellation',version:'2026-11-v21'}],
  lineItems:[{...selected,pickupTime:'10:00',returnTime:'18:00'}]});
 const cancellationRequestArgs={token:'renter',bookingId:cancellationBooking._id,requestId:'owner-alert-cancel-choice-01',
  kind:'cancel',detail:'Please cancel this rental under the signed terms.',displayedCancellationKind:'full_refund',
  displayedCancellationVersion:'2026-11-v21',cancellationChoice:'refund'};
 await load('convex/rentalRequests.ts').submit.handler(ctx,cancellationRequestArgs);
 const cancellationRequest=tables.get('rental_change_requests').find(row=>row.requestId===cancellationRequestArgs.requestId);
 const cancellationAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${cancellationRequest.messageId}`);
 const cancellationPush=tables.get('admin_push_deliveries').find(row=>row.notificationId===cancellationAlert._id);
 const cancellationClaim={deliveryId:cancellationPush._id,claimId:'cancellation-terms-changed-after-claim'};
 assert.equal((await notification.currentAdminNotification(ctx,cancellationAlert)).body,'The renter requested a refund to their payment method.');
 assert.ok(await notification.claim.handler(ctx,cancellationClaim));
 const originalCancellationLines=cancellationBooking.lineItems;
 await db.patch(cancellationBooking._id,{lineItems:[{...originalCancellationLines[0],start:day-8*86400000,end:day-7*86400000}]});
 const changedCancellation=await notification.beforeDelivery.handler(ctx,cancellationClaim);
 assert.equal(changedCancellation.notification.body,'The original cancellation option no longer applies. Ask the renter to review their current options in chat.');
 assert.equal((await notification.latest.handler(ctx,{token:'admin'})).find(row=>row._id===cancellationAlert._id)?.body,changedCancellation.notification.body,'The inbox and final delivery use the same revised terms guidance');
 await db.patch(cancellationBooking._id,{lineItems:originalCancellationLines,status:'active'});
 assert.match((await notification.beforeDelivery.handler(ctx,cancellationClaim)).notification.body,/arrange an early return/i);
 await db.patch(cancellationBooking._id,{status:'cancelled'});
 assert.equal(await notification.beforeDelivery.handler(ctx,cancellationClaim),null,'A cancelled rental no longer asks staff to process the request');
 const deliveryRequestBase={accountId:account._id,status:'confirmed',paidConfirmedAt:Date.now()-1000,
  verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-1000,
  verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},pickupTime:'10:00',returnTime:'18:00',
  lineItems:[{...selected,pickupTime:'10:00',returnTime:'18:00'}]};
 const requestHandlers=load('convex/rentalRequests.ts');
 async function claimRouteAlert(booking,legs,requestId,token='renter'){
  const {messageId}=await requestHandlers.submit.handler(ctx,{token,bookingId:booking._id,requestId,kind:'delivery',deliveryLegs:legs,detail:'Please quote courier service for this rental.'});
  const alert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${messageId}`);
  const device=tables.get('admin_push_deliveries').find(row=>row.notificationId===alert._id);
  const claim={deliveryId:device._id,claimId:requestId};
  assert.ok(await notification.claim.handler(ctx,claim));
  return {alert,claim};
 }
 const pickupDeliveryBooking=put('bookings',{...deliveryRequestBase,fulfilment:'pickup'});
 const deliveryReview=await claimRouteAlert(pickupDeliveryBooking,'round_trip','owner-outbound-route-review-01');
 assert.match((await notification.beforeDelivery.handler(ctx,deliveryReview.claim)).notification.body,/Delivery and collection requested/);
 await db.patch(pickupDeliveryBooking._id,{fulfilment:'delivery',deliveryLegs:'round_trip'});
 assert.equal(await notification.beforeDelivery.handler(ctx,deliveryReview.claim),null,'An existing delivery arrangement supersedes a queued quote alert');
 assert.equal(await notification.currentAdminNotification(ctx,deliveryReview.alert),null,'Admin inbox also drops the superseded delivery quote request');
 const originalCollectionFlag=process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
 process.env.RENTAL_COLLECTION_REQUEST_ENABLED='true';
 try{
  const collectionOwner=put('accounts',{email:'collection-notice@fixture.invalid',normalizedEmail:'collection-notice@fixture.invalid',emailVerifiedAt:Date.now()-1000});
  const token='collection-notice-session';
  put('sessions',{accountId:collectionOwner._id,token,expiresAt:Date.now()+3600000});
  const oneWayRental=put('bookings',{...deliveryRequestBase,accountId:collectionOwner._id,status:'active',fulfilment:'delivery',deliveryLegs:'one_way'});
  const collectionReview=await claimRouteAlert(oneWayRental,'collection_only','owner-collection-route-review-01',token);
  assert.match((await notification.beforeDelivery.handler(ctx,collectionReview.claim)).notification.body,/Courier collection requested/);
  await db.patch(oneWayRental._id,{diditProviderPendingRevision:1});
  assert.equal(await notification.beforeDelivery.handler(ctx,collectionReview.claim),null,'A reopened verification check suppresses the previously claimed collection alert');
  await db.patch(oneWayRental._id,{diditProviderPendingRevision:undefined,lineItems:[{...deliveryRequestBase.lineItems[0],start:day-12*86400000,end:day-11*86400000}]});
  assert.equal(await notification.beforeDelivery.handler(ctx,collectionReview.claim),null,'An expired return window no longer asks staff to quote courier collection');
 }finally{
  if(originalCollectionFlag===undefined)delete process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
  else process.env.RENTAL_COLLECTION_REQUEST_ENABLED=originalCollectionFlag;
 }
 const lateExchangeMessage=await postRentalMessage(ctx,{accountId:account._id,bookingId:activeRental._id,sender:'renter',text:'Equipment exchange',meta:{kind:'active_exchange_interest',exchangeId:exchange._id}});
 const lateExchangeAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${lateExchangeMessage}`);
 const lateExchangeDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===lateExchangeAlert._id);
 const exchangeClaim=await notification.claim.handler(ctx,{deliveryId:lateExchangeDelivery._id,claimId:'exchange-settled-after-claim'});
 assert.ok(exchangeClaim);
 put('active_exchange_adjustment_receipts',{proposalId:exchange._id,bookingId:activeRental._id,accountId:account._id});
 assert.equal(await notification.beforeDelivery.handler(ctx,{deliveryId:lateExchangeDelivery._id,claimId:'exchange-settled-after-claim'}),null,'A settled equipment exchange cannot still ask the team to reply');
 assert.equal(await notification.currentAdminNotification(ctx,lateExchangeAlert),null);

 const listingOne=put('listings',{title:'Camera'}),listingTwo=put('listings',{title:'Lens'});
 const enquiryMessage=await postRentalMessage(ctx,{accountId:account._id,bookingId:activeRental._id,sender:'renter',text:'Could you quote this kit?',meta:{kind:'equipment_addition_enquiry',items:[[listingOne._id,day,day],[listingTwo._id,day,day]]}});
 const enquiryAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${enquiryMessage}`);
 assert.equal(adminPushPresentation(enquiryAlert).notice,'request_equipment_enquiry');
 const {equipmentEnquiryRequestId}=load('convex/lib/equipmentEnquiry.ts');
 const quote=async listing=>put('rental_additions',{bookingId:activeRental._id,enquiryMessageId:enquiryMessage,requestId:await equipmentEnquiryRequestId(enquiryMessage,{listingId:listing._id,qty:1,start:day,end:day})});
 await quote(listingOne);
 assert.ok(await notification.currentAdminNotification(ctx,enquiryAlert),'A partial reply leaves the unquoted item visible to staff');
 const pendingEnquiryDelivery=tables.get('admin_push_deliveries').find(row=>row.notificationId===enquiryAlert._id);
 assert.ok(await notification.claim.handler(ctx,{deliveryId:pendingEnquiryDelivery._id,claimId:'enquiry-finished-after-claim'}));
 await quote(listingTwo);
 assert.equal(await notification.beforeDelivery.handler(ctx,{deliveryId:pendingEnquiryDelivery._id,claimId:'enquiry-finished-after-claim'}),null,'A finished equipment enquiry no longer sends an alert');
 assert.equal(await notification.currentAdminNotification(ctx,enquiryAlert),null);
 const syncBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'pending',rmv2Revision:71,rmv2SyncIncidentGeneration:71}),syncGeneration=71,syncTime=Date.now();
 const syncInitialTag=delivery.rmv2SyncPushTag({eventKey:`stock-sync-risk:${syncBooking._id}:${syncGeneration}`,bookingId:syncBooking._id,kind:'checkout_failure'});assert.equal(syncInitialTag,delivery.rmv2SyncPushTag({eventKey:`rental-stock-reconciliation:${syncBooking._id}:${syncGeneration}`,bookingId:syncBooking._id,kind:'checkout_failure'}),'Initial-stage aliases use one stable browser replacement tag');const syncAttentionTag=delivery.rmv2SyncPushTag({eventKey:`rental-manager-sync:${syncBooking._id}:${syncGeneration}:attention`,bookingId:syncBooking._id,kind:'checkout_failure'});assert.equal(syncInitialTag,syncAttentionTag,'All stages of one incident replace the same push instead of alerting repeatedly');assert.equal(syncAttentionTag,delivery.rmv2SyncPushTag({eventKey:`rental-manager-sync:${syncBooking._id}:${syncGeneration}:attention`,bookingId:syncBooking._id,kind:'checkout_failure'}),'The incident tag remains stable across delivery retries');
 const syncCanonical=put('admin_notifications',{eventKey:`stock-sync-risk:${syncBooking._id}:${syncGeneration}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Canonical sync warning',body:'Specific stock issue',createdAt:syncTime-10,read:false,managerStatus:'sent',telegramStatus:'sent'});
 const pushSubscription=tables.get('admin_push_subscriptions').find(row=>row.deviceId===sub.deviceId);
 const rmv2StatusBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'attention',rmv2SyncAttempts:12,rmv2Revision:112,rmv2DeliveredRevision:110,rmv2SyncIncidentGeneration:112});
 const staleGenerationNotice=put('admin_notifications',{eventKey:`rental-manager-sync:${rmv2StatusBooking._id}:111:attention`,kind:'checkout_failure',bookingId:rmv2StatusBooking._id,title:'Rental Manager sync needs attention',body:'Old failure',createdAt:Date.now(),read:false,managerStatus:'review',managerDueAt:Date.now()+1,telegramStatus:'review'});
 const activeGenerationNotice=put('admin_notifications',{eventKey:`rental-manager-sync:${rmv2StatusBooking._id}:112:attention`,kind:'checkout_failure',bookingId:rmv2StatusBooking._id,title:'Rental Manager sync needs attention',body:'Current failure',createdAt:Date.now()+1,read:false,managerStatus:'review',managerDueAt:Date.now()+2,telegramStatus:'review'});
 const staleGenerationPush=put('admin_push_deliveries',{notificationId:staleGenerationNotice._id,subscriptionId:pushSubscription._id,status:'retry',attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt});
 const rmv2Settings=await notification.settings.handler(ctx,{token:'admin'});
 assert(!rmv2Settings.managerNeedsReview.some(row=>row._id===staleGenerationNotice._id),'Superseded RM sync incidents disappear from the ARIA review queue');
 const managerSyncUrl=`/admin?rental=${rmv2StatusBooking._id}&action=manager-sync`;
 assert.equal(rmv2Settings.managerNeedsReview.find(row=>row._id===activeGenerationNotice._id)?.href,managerSyncUrl,'ARIA delivery review opens the live Rental Manager sync status for this booking');
 const activeGenerationPush=put('admin_push_deliveries',{notificationId:activeGenerationNotice._id,subscriptionId:pushSubscription._id,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt});
 await delivery.deliver.handler(ctx,{deliveryId:activeGenerationPush._id});
 assert.equal(payloads.at(-1).url,managerSyncUrl,'The phone push opens the same live sync status panel');
 assert(!JSON.stringify(payloads.at(-1)).includes('Current failure'),'Lock-screen pushes do not expose sync diagnostics');
 assert(!rmv2Settings.telegramDeliveries.some(row=>row._id===staleGenerationNotice._id),'Superseded RM sync incidents disappear from Telegram status');
 assert(rmv2Settings.telegramDeliveries.some(row=>row._id===activeGenerationNotice._id),'The current RM sync incident remains in Telegram status');
 assert(!rmv2Settings.deliveries.some(row=>row._id===staleGenerationPush._id),'Superseded RM sync incidents disappear from phone delivery status');
 const exhaustedManagerNotice=put('admin_notifications',{eventKey:'manager-exhausted-fallback',kind:'checkout_failure',title:'Rental Manager sync needs attention',body:'Generic failure',createdAt:Date.now(),read:false,managerStatus:'queued',managerAttempts:3,managerDueAt:0});
 assert.equal(await managerNotifications.claim.handler(ctx,{notificationId:exhaustedManagerNotice._id}),null);
 assert.equal(exhaustedManagerNotice.managerStatus,'review');
 assert.match(exhaustedManagerNotice.managerLastError,/stopped after 3 attempts.*Check Aria and the Rental Manager bridge/i,'A retry-exhaustion review includes a concrete next step instead of a generic failure');
 const pushDuplicate=put('admin_notifications',{eventKey:`rental-stock-reconciliation:${syncBooking._id}:${syncGeneration}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Duplicate sync warning',body:'Duplicate details',createdAt:syncTime,read:false});
 const queuedPushDuplicate=put('admin_push_deliveries',{notificationId:pushDuplicate._id,subscriptionId:pushSubscription._id,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt});
 assert.equal(await notification.claim.handler(ctx,{deliveryId:queuedPushDuplicate._id,claimId:'queued-duplicate'}),null,'Queued browser push for a legacy duplicate is blocked at the claim boundary');assert.equal(queuedPushDuplicate.status,'skipped');
 const stalePushDuplicate=put('admin_push_deliveries',{notificationId:pushDuplicate._id,subscriptionId:pushSubscription._id,status:'delivering',attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt,claimId:'old-inflight',claimedAt:Date.now()-130000});
 assert.equal(await notification.claim.handler(ctx,{deliveryId:stalePushDuplicate._id,claimId:'recover-stale'}),null,'A stale in-flight duplicate browser push is not retransmitted');assert.equal(stalePushDuplicate.status,'skipped','A superseded incident no longer needs operational review');assert.equal(stalePushDuplicate.outcomeUncertain,true,'A prior in-flight push is explicitly recorded as uncertain');assert.match(stalePushDuplicate.lastError,/earlier push may have reached/i);assert.equal((await notification.settings.handler(ctx,{token:'admin'})).deliveries.some(row=>row._id===stalePushDuplicate._id),false,'The superseded incident is hidden from the admin delivery status instead of repeating an obsolete alert');await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:stalePushDuplicate._id}),/does not need a retry/i,'Uncertain push delivery cannot be manually resent');
 const staleCanonicalPush=put('admin_push_deliveries',{notificationId:syncCanonical._id,subscriptionId:pushSubscription._id,status:'delivering',attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt,claimId:'canonical-old-inflight',claimedAt:Date.now()-130000});assert.equal(await notification.claim.handler(ctx,{deliveryId:staleCanonicalPush._id,claimId:'canonical-recovery'}),null,'A stale canonical push is recorded as uncertain, not retransmitted');assert.equal(staleCanonicalPush.outcomeUncertain,true);const staleCanonicalView=(await notification.settings.handler(ctx,{token:'admin'})).deliveries.find(row=>row._id===staleCanonicalPush._id);assert.equal(staleCanonicalView.status,'uncertain');assert.equal(staleCanonicalView.canRetry,false,'Canonical uncertain pushes are visibly non-retryable in admin');await assert.rejects(notification.retry.handler(ctx,{token:'admin',deliveryId:staleCanonicalPush._id}),/does not need a retry/i);
 const pushRaceBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'pending',rmv2Revision:72,rmv2SyncIncidentGeneration:72}),pushRaceGeneration=72,pushRaceAlert=put('admin_notifications',{eventKey:`rental-stock-reconciliation:${pushRaceBooking._id}:${pushRaceGeneration}`,kind:'checkout_failure',bookingId:pushRaceBooking._id,title:'Claimed push',body:'Old detail',createdAt:Date.now(),read:false});
 const pushRaceDelivery=put('admin_push_deliveries',{notificationId:pushRaceAlert._id,subscriptionId:pushSubscription._id,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),subscriptionUpdatedAt:pushSubscription.updatedAt});let pushRaceInserted=false,pushRaceSends=sent;
 const pushRaceCtx={db,runMutation:async(ref,args)=>{if(ref==='adminNotifications.claim'){const claimed=await notification.claim.handler(ctx,args);if(claimed&&!pushRaceInserted){pushRaceInserted=true;put('admin_notifications',{eventKey:`paid-stock-unconfirmed:${pushRaceBooking._id}:${pushRaceGeneration}`,kind:'checkout_failure',bookingId:pushRaceBooking._id,title:'Earlier incident alert',body:'Canonical detail',createdAt:pushRaceAlert.createdAt-1,read:false});}return claimed;}return notification.finish.handler(ctx,args);},runQuery:(ref,args)=>ref==='adminNotifications.beforeDelivery'?notification.beforeDelivery.handler(ctx,args):notification.due.handler(ctx,args)};
 await delivery.deliver.handler(pushRaceCtx,{deliveryId:pushRaceDelivery._id});assert.equal(pushRaceInserted,true);assert.equal(sent,pushRaceSends,'A duplicate found after claim is stopped before browser push dispatch');assert.equal(pushRaceDelivery.status,'skipped');assert.equal(syncCanonical.managerStatus,'sent');
 const tgCanonical=put('admin_notifications',{eventKey:`paid-stock-capacity-conflict:${syncBooking._id}:${syncGeneration+1}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Canonical Telegram alert',body:'Actionable sync detail',createdAt:Date.now()-10,read:false,telegramStatus:'sent'});
 const tgDuplicate=put('admin_notifications',{eventKey:`rental-stock-reconciliation:${syncBooking._id}:${syncGeneration+1}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Duplicate Telegram alert',body:'Duplicate detail',createdAt:Date.now(),read:false,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:Date.now()});
 assert.equal(await ownerTelegram.claim.handler(ctx,{notificationId:tgDuplicate._id}),null,'Queued duplicate Telegram alert is suppressed at its claim boundary');assert.equal(tgDuplicate.telegramStatus,'skipped');
 const tgInflight=put('admin_notifications',{eventKey:`stock-sync-risk:${syncBooking._id}:${syncGeneration+2}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Canonical Telegram alert',body:'Current detail',createdAt:Date.now()-10,read:false,telegramStatus:'sent'});
 const tgSendingDuplicate=put('admin_notifications',{eventKey:`paid-stock-unconfirmed:${syncBooking._id}:${syncGeneration+2}`,kind:'checkout_failure',bookingId:syncBooking._id,title:'Stale Telegram alert',body:'May have reached Telegram',createdAt:Date.now(),read:false,telegramStatus:'sending',telegramAttempts:1,telegramGeneration:4,telegramDueAt:0});
 assert.equal(await ownerTelegram.claim.handler(ctx,{notificationId:tgSendingDuplicate._id}),null);assert.equal(tgSendingDuplicate.telegramStatus,'skipped','A superseded Telegram incident no longer needs operational review');assert.equal(tgSendingDuplicate.telegramOutcomeUncertain,true,'The earlier in-flight Telegram outcome remains uncertain');assert.match(tgSendingDuplicate.telegramLastError,/earlier.*may have reached/i);assert.equal((await notification.settings.handler(ctx,{token:'admin'})).telegramDeliveries.some(row=>row._id===tgSendingDuplicate._id),false,'A superseded Telegram incident is hidden from the operational status view');assert.equal(tgSendingDuplicate.telegramOutcomeUncertain,true);await assert.rejects(ownerTelegram.retry.handler(ctx,{token:'admin',notificationId:tgSendingDuplicate._id}),/cannot be retried/i);
 const tgRaceBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'pending',rmv2Revision:73,rmv2SyncIncidentGeneration:73}),tgRaceGeneration=73,tgRaceAlert=put('admin_notifications',{eventKey:`rental-stock-reconciliation:${tgRaceBooking._id}:${tgRaceGeneration}`,kind:'checkout_failure',bookingId:tgRaceBooking._id,title:'Claimed Telegram alert',body:'Old detail',createdAt:Date.now(),read:false,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:Date.now()});let tgRaceInserted=false,tgSends=0;const previousFetch=global.fetch,previousTelegram={token:process.env.TELEGRAM_BOT_TOKEN,chat:process.env.TELEGRAM_ADMIN_CHAT_ID};process.env.TELEGRAM_BOT_TOKEN='fixture-token';process.env.TELEGRAM_ADMIN_CHAT_ID='123456';
 const tgRaceCtx={runMutation:async(ref,args)=>{if(ref==='ownerTelegram.claim'){const claimed=await ownerTelegram.claim.handler(ctx,args);if(claimed&&!tgRaceInserted){tgRaceInserted=true;put('admin_notifications',{eventKey:`paid-stock-unconfirmed:${tgRaceBooking._id}:${tgRaceGeneration}`,kind:'checkout_failure',bookingId:tgRaceBooking._id,title:'Earlier Telegram canonical',body:'Canonical details',createdAt:tgRaceAlert.createdAt-1,read:false,telegramStatus:'sent'});}return claimed;}return ownerTelegram.finish.handler(ctx,args);},runQuery:(ref,args)=>ownerTelegram.beforeDelivery.handler(ctx,args)};
 try{global.fetch=async()=>{tgSends++;return {ok:true,json:async()=>({ok:true,result:{message_id:9001}})}};await ownerTelegram.deliver.handler(tgRaceCtx,{notificationId:tgRaceAlert._id});assert.equal(tgRaceInserted,true);assert.equal(tgSends,0,'A claimed Telegram alert that becomes a duplicate before dispatch is fenced');assert.equal(tgRaceAlert.telegramStatus,'skipped');}finally{global.fetch=previousFetch;previousTelegram.token===undefined?delete process.env.TELEGRAM_BOT_TOKEN:process.env.TELEGRAM_BOT_TOKEN=previousTelegram.token;previousTelegram.chat===undefined?delete process.env.TELEGRAM_ADMIN_CHAT_ID:process.env.TELEGRAM_ADMIN_CHAT_ID=previousTelegram.chat;}
 const tgStaleLease=put('admin_notifications',{eventKey:'telegram-stale-sending-lease',kind:'human_request',title:'Team request',body:'Private detail',createdAt:Date.now(),read:true,telegramStatus:'sending',telegramAttempts:1,telegramGeneration:9,telegramDueAt:0});assert.deepEqual((await ownerTelegram.due.handler(ctx,{})).includes(tgStaleLease._id),true);assert.equal(await ownerTelegram.claim.handler(ctx,{notificationId:tgStaleLease._id}),null,'An expired Telegram sending lease is held before read/eligibility filters');assert.equal(tgStaleLease.telegramStatus,'review');assert.equal(tgStaleLease.telegramOutcomeUncertain,true);assert.match(tgStaleLease.telegramLastError,/may have reached the team/);const staleLeaseSettings=(await notification.settings.handler(ctx,{token:'admin'})).telegramDeliveries.find(row=>row._id===tgStaleLease._id);assert.equal(staleLeaseSettings.status,'uncertain');assert.equal(staleLeaseSettings.canRetry,false);await assert.rejects(ownerTelegram.retry.handler(ctx,{token:'admin',notificationId:tgStaleLease._id}),/cannot be retried/i);
 const priorTgFetch=global.fetch,priorTgEnv={token:process.env.TELEGRAM_BOT_TOKEN,chat:process.env.TELEGRAM_ADMIN_CHAT_ID};process.env.TELEGRAM_BOT_TOKEN='fixture-token';process.env.TELEGRAM_ADMIN_CHAT_ID='123456';let tgRetryCalls=0;
 try{global.fetch=async()=>{tgRetryCalls++;if(tgRetryCalls===1)return{ok:false,status:429,json:async()=>({ok:false,error_code:429,parameters:{retry_after:1}})};return{ok:true,json:async()=>({ok:true,result:{message_id:9002}})}};const valid429=put('admin_notifications',{eventKey:'telegram-valid-429',kind:'checkout_failure',title:'Manager delivery delayed',body:'Check delivery',createdAt:Date.now(),read:false,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:0});await ownerTelegram.deliver.handler(ctx,{notificationId:valid429._id});assert.equal(valid429.telegramStatus,'queued');assert.equal(valid429.telegramOutcomeUncertain,false);assert.equal(valid429.telegramLastError,'Telegram rate limit; retry scheduled.');await assert.rejects(ownerTelegram.retry.handler(ctx,{token:'admin',notificationId:valid429._id}),/cannot be retried/i,'A queued known 429 follows its bounded scheduled retry rather than manual retry');await db.patch(valid429._id,{telegramDueAt:0});assert((await ownerTelegram.due.handler(ctx,{})).includes(valid429._id));await ownerTelegram.deliver.handler(ctx,{notificationId:valid429._id});assert.equal(valid429.telegramStatus,'sent');assert.equal(tgRetryCalls,2,'Only the validated 429 is automatically retried, then its confirmed receipt completes delivery');
  const malformed429=put('admin_notifications',{eventKey:'telegram-malformed-429',kind:'checkout_failure',title:'Malformed rate limit',body:'Private',createdAt:Date.now(),read:false,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:0});global.fetch=async()=>({ok:false,status:429,json:async()=>({ok:false,error_code:500})});await ownerTelegram.deliver.handler(ctx,{notificationId:malformed429._id});assert.equal(malformed429.telegramStatus,'review');assert.equal(malformed429.telegramOutcomeUncertain,true,'A 429 without its explicit matching rejection receipt is ambiguous');const malformedView=(await notification.settings.handler(ctx,{token:'admin'})).telegramDeliveries.find(row=>row._id===malformed429._id);assert.equal(malformedView.status,'uncertain');assert.equal(malformedView.canRetry,false);await assert.rejects(ownerTelegram.retry.handler(ctx,{token:'admin',notificationId:malformed429._id}),/cannot be retried/i);
 }finally{global.fetch=priorTgFetch;priorTgEnv.token===undefined?delete process.env.TELEGRAM_BOT_TOKEN:process.env.TELEGRAM_BOT_TOKEN=priorTgEnv.token;priorTgEnv.chat===undefined?delete process.env.TELEGRAM_ADMIN_CHAT_ID:process.env.TELEGRAM_ADMIN_CHAT_ID=priorTgEnv.chat;}
 console.log('PASS owner phone notifications: authenticated subscription/durable bell; endpoint restrictions; human request once; claim concurrency; retry/stale result; expired/disabled device suppression; stage-aware attention queue; Telegram stale lease and safe retry checks.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{for(const[n,key]of[['admin','ADMIN_TOKEN'],['pub','ADMIN_PUSH_PUBLIC_KEY'],['priv','ADMIN_PUSH_PRIVATE_KEY']])if(prior[n]===undefined)delete process.env[key];else process.env[key]=prior[n]});

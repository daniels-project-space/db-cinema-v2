const assert=require('node:assert/strict');
const {load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const chat=load('convex/chat.ts'),rentalChat=load('convex/lib/rentalChat.ts'),adminPush=load('convex/lib/adminPush.ts'),presentation=load('shared/adminNotificationPresentation.ts'),scheduled=[];
const {signGafferCompletion}=load('shared/gafferCompletionProof.ts');
const rentalInboxMessages=load('convex/rentalChat.ts').messages;
const {resolvedInquiryAlertBody}=load('convex/lib/gafferAlertTopics.ts');
const {renterNeedsFurtherHelp,removeGafferHumanHandoffOffers}=load('shared/gafferHumanHandoff.ts');
const {requiresUrgentHumanReview}=load('convex/lib/gafferHumanIntent.ts');
const proofSecret='synthetic-only-delayed-notification-proof-secret';process.env.GAFFER_COMPLETION_PROOF_SECRET=proofSecret;
const ctx={db,scheduler:{runAfter:async(...args)=>{scheduled.push(args);return put('_scheduled_functions',{state:{kind:'pending'}})._id;}}};
const realNow=Date.now;let now=realNow();Date.now=()=>now;
async function recoverAlerts() {
  const start = scheduled.length;
  await chat.recoverGafferAlerts.handler(ctx, {});
  for (const [, fn, args] of scheduled.slice(start)) {
    if (fn === "chat.recoverGafferAlertJob") await chat.recoverGafferAlertJob.handler(ctx, args);
  }
}
const notifications=()=>tables.get('admin_notifications')??[];
const messages=()=>tables.get('messages')??[];
const latest=(accountId,bookingId)=>[...messages()].reverse().find(row=>row.accountId===accountId&&row.bookingId===bookingId);
const latestRenter=(accountId,bookingId)=>[...messages()].reverse().find(row=>row.accountId===accountId&&row.bookingId===bookingId&&row.sender==='renter');
const timers=()=>scheduled.filter(row=>row[1]==='chat.delayedGafferInquiry');
const newRenter=(email,token)=>{const account=put('accounts',{email}),booking=put('bookings',{accountId:account._id,guestEmail:email});put('sessions',{token,accountId:account._id,expiresAt:now+86400000});return{account,booking,token};};
async function ask(renter,text,bookingId){if(arguments.length<3)bookingId=renter.booking._id;await chat.send.handler(ctx,{token:renter.token,bookingId,text});return latestRenter(renter.account._id,bookingId);}
async function answer(renter,question,extra={},bookingId=renter.booking._id){const thread=(tables.get('chat_threads')??[]).find(row=>row.accountId===renter.account._id&&row.bookingId===bookingId);return chat._postBot.handler(ctx,{accountId:renter.account._id,bookingId,replyTo:question._id,generation:thread?.gafferGeneration??0,text:'A helpful answer.',...extra});}
async function accountReply(renter,question,text,resolved=false){const completionProof=await signGafferCompletion(proofSecret,{messageId:question.messageId,answer:text.trim(),resolved,expiresAt:now+120000});return chat.recordGafferReply.handler(ctx,{token:renter.token,renterMessageId:question.messageId,text,completionProof});}
async function fireInquiry(job){return chat.delayedGafferInquiry.handler(ctx,{id:job._id});}
(async()=>{try{
 for(const [index,text] of ['The Sony FX3 is cracked','I dropped my Canon C300','My 24–70mm is damaged'].entries()) {
  assert.equal(requiresUrgentHumanReview(text,true),true,`Named equipment damage is escalated: ${text}`);
  const person=newRenter(`named-damage-${index}@example.invalid`,`named-damage-${index}`);
  const result=await chat.send.handler(ctx,{token:person.token,bookingId:person.booking._id,text,requestId:`named-damage-request-${index}-0001`});
  const fallback=scheduled.find(row=>row[1]==='chat._postBot'&&row[2].replyTo===result.messageId);
  assert.equal(fallback?.[2].handoff,true,'Actual named-equipment damage has a team fallback if Gaffer cannot answer');
 }
 for(const text of ['What if the Sony FX3 is cracked?','The Sony FX3 is not damaged','The Sony FX3 might be damaged','How much is a Sony FX3?'])
  assert.equal(requiresUrgentHumanReview(text,true),false,`Hypothetical or negated damage stays with Gaffer: ${text}`);
 for(const rentalScope of [true,false]){
  const person=newRenter(`prompt-${rentalScope}@example.invalid`,`prompt-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;
  await chat.send.handler(ctx,{token:person.token,bookingId,text:'First question'});
  const thread=tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId);
  await rentalChat.postRentalMessage(ctx,{accountId:person.account._id,bookingId,sender:'bot',text:'A proactive kit card',meta:{kind:'checkout_cart'}});
  assert.equal(thread.notificationPromptMessageId,undefined,'A proactive card cannot precede the actual answer with a notification invite');
  assert.equal((await chat.myThread.handler(ctx,{token:person.token,bookingId})).some(message=>message.notificationPromptAnchor),false,'The storefront projection cannot mistake the proactive card for an answer');
  const next=await chat.send.handler(ctx,{token:person.token,bookingId,text:'Actually, my next question'});
  assert.equal(await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,replyTo:next.messageId,generation:thread.gafferGeneration??0,text:'Here is the answer.'}),true);
  const bot=latest(person.account._id,bookingId);assert.equal(thread.notificationPromptMessageId,bot._id,'The first saved answer anchors the invite even if the initial question was superseded');
  assert.deepEqual((await chat.myThread.handler(ctx,{token:person.token,bookingId})).filter(message=>message.notificationPromptAnchor).map(message=>message._id),[bot._id],'Only the saved answer carries the storefront invitation');
  await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,text:'Another proactive card'});
  assert.equal(thread.notificationPromptMessageId,bot._id,'Later cards do not move or duplicate the invite');
 }
 for(const rentalScope of [true,false]){
  const person=newRenter(`legacy-prompt-${rentalScope}@example.invalid`,`legacy-prompt-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;
  const original=put('messages',{accountId:person.account._id,bookingId,sender:'renter',text:'An older question',at:now-1000});
  const thread=put('chat_threads',{accountId:person.account._id,bookingId,escalated:false,updatedAt:now-1000});
  const question=await ask(person,'A new question',bookingId);
  assert.equal(thread.firstRenterMessageId,original._id,'Legacy threads retain the true first question');
  assert.equal(thread.notificationPromptMessageId,undefined,'The invitation waits for an answer to the new question');
  assert.equal(await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,replyTo:question._id,generation:thread.gafferGeneration??0,text:'Here is the answer.'}),true);
  const response=latest(person.account._id,bookingId);
  assert.equal(thread.notificationPromptMessageId,response._id,'The first new answer anchors the invitation for legacy conversations');
 }
 const accountPrompt=newRenter('prompt-account@example.invalid','prompt-account');
 const firstAccountQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:accountPrompt.token,text:'Initial account question',requestId:'account-prompt-first-001'});
 await rentalChat.postRentalMessage(ctx,{accountId:accountPrompt.account._id,sender:'bot',text:'A proactive item card'});
 const promptAccountThread=tables.get('chat_threads').find(row=>row.accountId===accountPrompt.account._id&&!row.bookingId);assert.equal(promptAccountThread.notificationPromptMessageId,undefined);
 const proactiveAnswer=await accountReply(accountPrompt,firstAccountQuestion,'Here is the answer despite the card.');
 assert.equal(proactiveAnswer.saved,true,'A proactive card cannot silently discard an answer to the latest renter question');
 const secondAccountQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:accountPrompt.token,text:'Updated account question',requestId:'account-prompt-second-01'});
 assert.notEqual(firstAccountQuestion.messageId,secondAccountQuestion.messageId);const savedAccountAnswer=await accountReply(accountPrompt,secondAccountQuestion,'Here is the account answer.');
 assert.equal(promptAccountThread.notificationPromptMessageId,proactiveAnswer.messageId,'The first verified answer anchors the notification invite');
 const systemInterruption=await chat.recordGafferUserMessage.handler(ctx,{token:accountPrompt.token,text:'Question during update',requestId:'account-system-message-question-01'});
 await rentalChat.postRentalMessage(ctx,{accountId:accountPrompt.account._id,sender:'system',text:'A booking update.'});
 assert.equal((await accountReply(accountPrompt,systemInterruption,'Here is the answer after the update.')).saved,true,'System messages do not suppress a current answer');
 const ownerInterruption=await chat.recordGafferUserMessage.handler(ctx,{token:accountPrompt.token,text:'Question for team',requestId:'account-owner-message-question-01'});
 await rentalChat.postRentalMessage(ctx,{accountId:accountPrompt.account._id,sender:'owner',text:'I can help.'});
 assert.equal((await accountReply(accountPrompt,ownerInterruption,'An obsolete answer.')).saved,false,'An owner reply still fences stale Gaffer output');
 const formattedAnswer='Your options:\n\n- Camera: £12.50\n- Lens: £8.00\n\nWould you like me to connect you with the team?\n\nChoose your dates.';
 assert.equal(removeGafferHumanHandoffOffers(formattedAnswer),'Your options:\n\n- Camera: £12.50\n- Lens: £8.00\n\nChoose your dates.','Removing an unrequested handoff preserves paragraphs, lists and decimal prices');
 const expectedFormatted='Your options:\n\n- Camera: £12.50\n- Lens: £8.00\n\nChoose your dates.';
 const helpfulAnswer='I can help your team choose a camera for the shoot.';
 assert.equal(removeGafferHumanHandoffOffers(helpfulAnswer),helpfulAnswer,'Helping the customer’s team is not an offer to transfer the conversation');
 assert.equal(removeGafferHumanHandoffOffers('Would you like help from the team?'),'', 'An actual offer of help from our team is still removed');
 const formattingRental=newRenter('format-rental@example.invalid','format-rental');const formattingQuestion=await ask(formattingRental,'What are my options?');await answer(formattingRental,formattingQuestion,{text:formattedAnswer});assert.equal(latest(formattingRental.account._id,formattingRental.booking._id).text,expectedFormatted,'Rental chat keeps formatting after removing an unsolicited handoff');
 const formattingSupport=newRenter('format-support@example.invalid','format-support');const supportQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:formattingSupport.token,text:'What are my options?',requestId:'format-support-question-0001'});const supportAnswer=await accountReply(formattingSupport,supportQuestion,formattedAnswer);assert.equal((await db.get(supportAnswer.messageId)).text,expectedFormatted,'Account chat keeps formatting after removing an unsolicited handoff');
 const teamRental=newRenter('team-rental@example.invalid','team-rental');const teamRentalQuestion=await ask(teamRental,'Can you help our team choose gear?');await answer(teamRental,teamRentalQuestion,{text:helpfulAnswer});assert.equal(latest(teamRental.account._id,teamRental.booking._id).text,helpfulAnswer,'Rental answers about a customer’s team survive handoff filtering');
 const teamSupport=newRenter('team-support@example.invalid','team-support');const teamSupportQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:teamSupport.token,text:'Can you help our team choose gear?',requestId:'team-support-question-0001'});const teamSupportAnswer=await accountReply(teamSupport,teamSupportQuestion,helpfulAnswer);assert.equal((await db.get(teamSupportAnswer.messageId)).text,helpfulAnswer,'Account answers about a customer’s team survive handoff filtering');
 for(const message of ["I'm still having trouble uploading it",'I still have a problem',"It still isn’t fixed",'I still cannot upload',"That didn't work.",'This is not working!',"That didn't work for me",'It is not working on my phone'])assert.equal(renterNeedsFurtherHelp(message),true,`Continuing trouble is recognized: ${message}`);
 for(const message of ['The button is still missing','There is still no upload button',"I can't upload my ID"])assert.equal(renterNeedsFurtherHelp(message),true,`A reported blocked verification step is recognized: ${message}`);
 for(const message of ["It doesn't work on my iPhone",'It is not working on my iPad',"I still haven't received the email","It still hasn't arrived"])assert.equal(renterNeedsFurtherHelp(message),true,`Device or delivery trouble after help is recognized: ${message}`);
 for(const message of ["I don't need more help",'It works now','I no longer need more help','No problems now',"I still can't afford delivery","That doesn't work for my budget"])assert.equal(renterNeedsFurtherHelp(message),false,`Resolved, declined or unrelated help does not trigger an offer: ${message}`);
 const missingRental=newRenter('missing-button-rental@example.invalid','missing-button-rental');const firstRental=await ask(missingRental,'How do I verify?');await answer(missingRental,firstRental,{text:'Open verification.'});const missingRentalQuestion=await ask(missingRental,'The button is still missing');await answer(missingRental,missingRentalQuestion,{text:'Try refreshing the page.'});assert.equal(latest(missingRental.account._id,missingRental.booking._id).meta?.offerHuman,true,'A rental verification follow-up offers optional team help');
 const missingAccount=newRenter('missing-button-account@example.invalid','missing-button-account');const firstAccount=await chat.recordGafferUserMessage.handler(ctx,{token:missingAccount.token,text:'How do I verify?',requestId:'missing-button-first-0001'});await accountReply(missingAccount,firstAccount,'Open verification.',false);const missingAccountQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:missingAccount.token,text:'There is still no upload button',requestId:'missing-button-followup-001'});const missingAccountAnswer=await accountReply(missingAccount,missingAccountQuestion,'Try refreshing the page.',false);assert.equal((await db.get(missingAccountAnswer.messageId)).meta?.offerHuman,true,'Account/widget verification follow-ups offer the same help');
 const deviceQuestion=await ask(missingRental,"It doesn't work on my iPhone");await answer(missingRental,deviceQuestion,{text:'Try opening it in Safari.'});assert.equal(latest(missingRental.account._id,missingRental.booking._id).meta?.offerHuman,true,'Device-specific unresolved rental troubleshooting offers team help');
 const emailQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:missingAccount.token,text:"I still haven't received the email",requestId:'missing-email-followup-0001'});const emailAnswer=await accountReply(missingAccount,emailQuestion,'Please check your spam folder.',false);assert.equal((await db.get(emailAnswer.messageId)).meta?.offerHuman,true,'Missing email follow-ups offer team help in account/widget chat');
 const renter=newRenter('renter@example.invalid','renter');
 let question=await ask(renter,'A question');assert.equal(notifications().length,0,'An unanswered inquiry does not alert the team');
 assert.equal(await answer(renter,question,{offerHuman:true}),true,'Ordinary generated answers cannot trigger a team choice');
 assert.equal(timers().length,0,'An unconfirmed answer is not treated as resolved');assert.equal(latest(renter.account._id,renter.booking._id).meta,undefined,'Only the scheduled follow-up may carry the handoff control');
 question=await ask(renter,'Another question');await answer(renter,question,{answerComplete:true});const cancelled=tables.get('gaffer_alert_jobs').at(-1);assert.equal(cancelled.dueAt,now+600000);assert.equal(notifications().length,0);
 await ask(renter,'A follow-up');now=cancelled.dueAt;assert.deepEqual(await fireInquiry(cancelled),{notified:false},'A renter reply cancels the prior follow-up');assert.equal(cancelled.state,'skipped');
 question=await ask(renter,'Resolved question');await answer(renter,question,{answerComplete:true});const job=tables.get('gaffer_alert_jobs').at(-1);
 now=job.dueAt-1;assert.deepEqual(await fireInquiry(job),{notified:false,rescheduled:true},'The offer cannot appear before ten minutes');assert.equal(latest(renter.account._id,renter.booking._id).meta,undefined);
 now=job.dueAt;const messagesBeforeDue=messages().length;assert.equal((await fireInquiry(job)).notified,true);const answerMessage=latest(renter.account._id,renter.booking._id);assert.equal(answerMessage.sender,'bot');assert.equal(messages().length,messagesBeforeDue,'The silent follow-up does not interrupt the renter with another chat message');
 const handledAlert=notifications().find(row=>row.eventKey===`gaffer-handled:${answerMessage._id}`);assert(handledAlert,'A silent answer generates one internal team alert');assert.equal(handledAlert.kind,'gaffer_handled');assert.equal(handledAlert.accountId,renter.account._id);assert.equal(handledAlert.bookingId,renter.booking._id);assert.equal(handledAlert.title,'Gaffer replied to an enquiry','Silence alone must not claim the enquiry was resolved');assert.equal(presentation.adminNotificationCategory(handledAlert.kind),'Messages');assert.equal(notifications().filter(row=>row.eventKey===handledAlert.eventKey).length,1);
 const handledThread=tables.get('chat_threads').find(row=>row.accountId===renter.account._id&&row.bookingId===renter.booking._id);
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),true,'An unchanged handled alert remains deliverable');
 const subscription=put('admin_push_subscriptions',{enabled:true,updatedAt:now});
 const staleDelivery=put('admin_push_deliveries',{notificationId:handledAlert._id,subscriptionId:subscription._id,subscriptionUpdatedAt:now,status:'queued',attempts:0,nextAttemptAt:now,updatedAt:now});
 const pushNotifications=load('convex/adminNotifications.ts'),managerNotifications=load('convex/managerNotifications.ts');
 assert.ok(await pushNotifications.claim.handler(ctx,{deliveryId:staleDelivery._id,claimId:'initial-handled-claim'}),'The actual push claim accepts a current ten-minute summary');
 await pushNotifications.finish.handler(ctx,{deliveryId:staleDelivery._id,claimId:'initial-handled-claim',sent:false,expired:false,error:'Temporary fixture failure'});
 assert.equal(staleDelivery.status,'retry');staleDelivery.nextAttemptAt=now;
 Object.assign(handledAlert,{managerStatus:'queued',managerAttempts:0,managerDueAt:now});
 const initialManagerClaim=await managerNotifications.claim.handler(ctx,{notificationId:handledAlert._id});
 assert.ok(initialManagerClaim,'The actual Manager claim accepts a current ten-minute summary');
 await managerNotifications.finish.handler(ctx,{notificationId:handledAlert._id,generation:initialManagerClaim.generation,result:'retry'});
 handledAlert.managerDueAt=now;
 handledThread.escalated=true;
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),false,'A human handoff invalidates a queued handled alert even before another message');
 assert.equal(await pushNotifications.claim.handler(ctx,{deliveryId:staleDelivery._id,claimId:'stale-handled-claim'}),null);
 assert.equal(staleDelivery.status,'skipped','A retry cannot push an obsolete handled summary');
 assert.equal(await managerNotifications.claim.handler(ctx,{notificationId:handledAlert._id}),null);
 assert.equal(handledAlert.managerStatus,'skipped','Rental Manager cannot receive an obsolete handled summary');
 const handledGeneration=handledThread.gafferGeneration;handledThread.escalated=false;handledThread.gafferGeneration=(handledGeneration??0)+1;
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),false,'A newer conversation generation invalidates delivery and retry');
 handledThread.gafferGeneration=handledGeneration;
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),true,'The original unchanged generation remains eligible');
 await db.patch(handledThread._id,{closedAt:now});
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),false,'A closed conversation no longer produces a resolved-answer summary');
 await db.patch(handledThread._id,{closedAt:undefined});
 const originalQuestion=await db.get(job.renterMessageId);
 await db.patch(originalQuestion._id,{sender:'owner'});
 assert.equal(await adminPush.gafferHandledStillCurrent(ctx,handledAlert),false,'A queued summary needs its original renter message as well as the reply');
 await db.patch(originalQuestion._id,{sender:'renter'});
 assert.deepEqual(await fireInquiry(job),{notified:false},'A duplicate scheduler replay cannot notify twice');assert.equal(notifications().filter(row=>row.eventKey===handledAlert.eventKey).length,1);
 await db.patch(job._id,{state:'pending'});assert.deepEqual(await fireInquiry(job),{notified:true},'A replay after a pending-state recovery remains idempotent');assert.equal(notifications().filter(row=>row.eventKey===handledAlert.eventKey).length,1);
 await adminPush.acknowledgeOwnerNotifications(ctx,renter.account._id,renter.booking._id,now+1,{at:answerMessage.at,creationTime:answerMessage._creationTime});assert.equal(handledAlert.read,true,'Opening the related conversation acknowledges the handled-answer notification');
 const offerQuestion=await ask(renter,'Could you help me with this?');await answer(renter,offerQuestion,{text:'Would you like me to connect you with a human from our team?'});const offer=latest(renter.account._id,renter.booking._id);assert.equal(offer.meta?.offerHuman,undefined,'generic team wording does not expose a handoff button');
 await assert.rejects(()=>chat.requestHuman.handler(ctx,{token:renter.token,bookingId:renter.booking._id,offerMessageId:offer._id}),/Gaffer must offer a team handoff/,'a renter cannot accept a handoff that was never offered in response to their intent');
 assert.equal(scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===renter.account._id&&row[2].bookingId===renter.booking._id).length,0,'A generic team offer does not create a human handoff timer');
 const general=newRenter('general@example.invalid','general');
 const timersBeforeUnresolved=timers().length;const unresolved=await ask(general,'Account question',undefined);await accountReply(general,{messageId:unresolved._id},'Account answer',false);assert.equal(timers().length,timersBeforeUnresolved,'Unresolved account-support replies do not schedule a resolution follow-up');
 const resolved=await ask(general,'Resolved account question',undefined);const saved=await accountReply(general,{messageId:resolved._id},'Account answer',true);assert.equal(saved.saved,true);assert.equal((await db.get(saved.messageId)).meta,undefined,'Account replies do not offer a human immediately');const generalJob=tables.get('gaffer_alert_jobs').at(-1);now=generalJob.dueAt;assert.deepEqual(await fireInquiry(generalJob),{notified:true});const accountAnswer=latest(general.account._id,undefined);assert.equal(accountAnswer._id,saved.messageId,'The 10-minute timer leaves the customer chat unchanged');assert(notifications().some(row=>row.eventKey===`gaffer-handled:${saved.messageId}`&&row.kind==='gaffer_handled'),'General account-support answers use the same internal alert flow');
 const beforeExplicit=notifications().length;const explicit=await chat.recordGafferUserMessage.handler(ctx,{token:general.token,text:'Please connect me to a human',requestId:'account-human-request-0001'});assert.equal(explicit.handledByHuman,true);assert.equal(notifications().length,beforeExplicit+1);assert.equal(notifications().at(-1).kind,'human_request');
 const helpIntent=load('convex/lib/gafferHumanIntent.ts');for(const text of ['Can a human help me?','Could a real person assist me?','Can the team call me?'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);for(const text of ["I don't need a human",'Can you help me?','Can a camera help me?', 'I need a human-readable invoice'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 for(const text of ['I need support with my payment','I need customer support with my booking','I want customer service for a problem'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 for(const text of ['I need to speak to support','I want to talk to customer service','I need help from customer support'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const rentalScope of [false,true]){const person=newRenter(`support-question-${rentalScope}@example.invalid`,`support-question-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;const result=await chat.send.handler(ctx,{token:person.token,bookingId,text:'I need support with my payment'});assert.equal(result.handledByHuman,false,'A general support request must reach Gaffer first');assert(scheduled.some(row=>row[2]?.messageId===result.messageId),'Gaffer is scheduled in both support and rental chats');}
 for(const text of ['I do want to speak to a person',"I don't need a callback and I do want to talk to a human",'We do need to speak with the team', 'I need a human and what happens if I change my dates?'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const text of ["I do not want to speak to a human", "We do not need a person"])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 const emphaticAccount=newRenter('emphatic-account@example.invalid','emphatic-account');const emphaticAccountResult=await chat.recordGafferUserMessage.handler(ctx,{token:emphaticAccount.token,text:'I do want to speak to a person',requestId:'emphatic-account-human-0001'});assert.equal(emphaticAccountResult.handledByHuman,true,'An explicit emphatic account request immediately reaches the team');
 const emphaticRental=newRenter('emphatic-rental@example.invalid','emphatic-rental');const emphaticRentalResult=await chat.send.handler(ctx,{token:emphaticRental.token,bookingId:emphaticRental.booking._id,text:'I do want to speak to a person',requestId:'emphatic-rental-human-00001'});assert.equal(emphaticRentalResult.handledByHuman,true,'An explicit emphatic rental request immediately reaches the team');
 for(const [index,text] of ['Can a human take over?','Can someone from the team reply?'].entries()){
  const customer=newRenter(`takeover-${index}@example.invalid`,`takeover-${index}`);
  const result=await chat.send.handler(ctx,{token:customer.token,bookingId:customer.booking._id,text,requestId:`takeover-rental-request-000${index}`});assert.equal(result.handledByHuman,true,`Explicit handoff reaches the team: ${text}`);
  const other=newRenter(`takeover-account-${index}@example.invalid`,`takeover-account-${index}`);
  const accountResult=await chat.recordGafferUserMessage.handler(ctx,{token:other.token,text,requestId:`takeover-account-request-000${index}`});assert.equal(accountResult.handledByHuman,true,`Account chat also escalates: ${text}`);
 }
 for(const text of ['Can a human not take over?','What if a human takes over?','Can the team reply automatically?','Can someone from the team reply automatically?',"Can a human take over my friend's chat?",'Could someone from the team reply to my colleague?'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,`A declined, hypothetical, third-party or automatic handoff must not escalate: ${text}`);
 const thirdParty=newRenter('third-party-handoff@example.invalid','third-party-handoff');const thirdPartyResult=await chat.send.handler(ctx,{token:thirdParty.token,bookingId:thirdParty.booking._id,text:"Can a human take over my friend's chat?",requestId:'third-party-handoff-test-0001'});assert.equal(thirdPartyResult.handledByHuman,false,'A third-party handoff question does not escalate this renter’s chat');
 for(const [index,text] of ["What if I want to speak to a person?", "Suppose I need a human to contact me", "If I ask to speak to the team, what happens?", "Could you explain what happens if I need a human?", "Please tell me what happens if I want a person", "Can you explain whether I need a human?"].entries()) {
  const person=newRenter(`hypothetical-handoff-${index}@example.invalid`,`hypothetical-handoff-${index}`);
  const before=notifications().length;
  const result=await chat.send.handler(ctx,{token:person.token,bookingId:person.booking._id,text,requestId:`hypothetical-rental-request-000${index}`});
  assert.equal(result.handledByHuman,false,'An informational handoff question stays with Gaffer');
  const widgetResult=await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text,requestId:`hypothetical-widget-request-000${index}`});
  assert.equal(widgetResult.handledByHuman,false,'The storefront widget also treats a hypothetical question as informational');
  assert.equal(notifications().length,before,'A hypothetical question does not alert the team');
 }
 for(const text of ['Hi team, please check my booking', 'Thanks team please confirm the pickup time', 'Hey team, please tell me the price'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 for(const text of ['human please', 'a real person please', 'team now'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const [index,text] of ["I'd rather talk to an actual person", "I would prefer to speak with a real person"].entries()){
  const renter=newRenter(`handoff-preference-${index}@example.invalid`,`handoff-preference-${index}`);
  const before=notifications().length;
  const result=index===0
    ?await chat.recordGafferUserMessage.handler(ctx,{token:renter.token,text,requestId:'handoff-preference-support-0001'})
    :await chat.send.handler(ctx,{token:renter.token,bookingId:renter.booking._id,text,requestId:'handoff-preference-rental-0001'});
  assert.equal(result.handledByHuman,true,`A direct preference for human support is a handoff: ${text}`);
  assert.equal(notifications().length,before+1);
  assert.equal(notifications().at(-1).kind,'human_request');
 }
 for(const text of ["I'd rather not talk to an actual person","Imagine I would prefer to speak with a real person"])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 const greetedSupport=newRenter('greeted-support@example.invalid','greeted-support');const greetingBefore=notifications().length;const greeting=await chat.recordGafferUserMessage.handler(ctx,{token:greetedSupport.token,text:'Hi team, please check my booking',requestId:'greeted-support-request-0001'});assert.equal(greeting.handledByHuman,false,'A greeting and ordinary question stay with Gaffer');assert.equal(notifications().length,greetingBefore,'A greeting does not immediately alert the team');
 const greetedRental=newRenter('greeted-rental@example.invalid','greeted-rental');await ask(greetedRental,'Hey team, please tell me the price');assert.equal(notifications().length,greetingBefore,'The rental chat follows the same handoff rule');
 for(const [index,text] of ['My rented camera has been stolen', 'Someone stole my lens'].entries()){
  const renter=newRenter(`theft-${index}@example.invalid`,`theft-${index}`);
  const result=await chat.send.handler(ctx,{token:renter.token,bookingId:renter.booking._id,text});
  const fallback=scheduled.find(row=>row[1]==='chat._postBot'&&row[2].replyTo===result.messageId);
  assert.equal(fallback?.[2].handoff,true,`A theft report escalates if Gaffer fails: ${text}`);
 }
 for(const rentalScope of [false,true]){
  const renter=newRenter(`lost-${rentalScope}@example.invalid`,`lost-${rentalScope}`);
  const result=await chat.send.handler(ctx,{token:renter.token,bookingId:rentalScope?renter.booking._id:undefined,text:"I've lost the rented lens"});
  const fallback=scheduled.find(row=>row[1]==='chat._postBot'&&row[2].replyTo===result.messageId);
  assert.equal(fallback?.[2].handoff,true,'Loss reports require a team fallback in account and rental chats');
 }
 assert.equal(helpIntent.requiresUrgentHumanReview('What happens if my rented camera has been stolen?'),false,'Hypothetical policy questions stay with Gaffer');
 for(const text of ['Can I speak to Leo?', 'Please ask Leo to call me']) assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const text of ["I don't need Leo", "I don't want to speak to Leo", 'Please do not contact Leo', 'I need a Leo light','I want a Leo camera','I need the Leo lens']) assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 assert.equal(helpIntent.explicitlyRequestsHuman('I need Leo'),true,'A direct request for Leo still escalates');
 for(const text of ['You can talk to a human if needed', 'The guide says speak to a person if necessary']) assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't need a callback and I want to talk to a person"),true,'A declined callback does not suppress a separate request for a person');
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't need a callback, can I speak to a person?"),true,'A declined callback does not suppress a separate request after a comma');
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't need a callback, please connect me to the team"),true,'A comma-separated handoff request is honoured');
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't need a callback, please do not connect me to the team"),false,'Separating clauses does not turn a declined handoff into a request');
 const commaSupport=newRenter('comma-support@example.invalid','comma-support');const commaBefore=notifications().length;const commaRequest=await chat.recordGafferUserMessage.handler(ctx,{token:commaSupport.token,text:"I don't need a callback, can I speak to a person?",requestId:'comma-support-request-0001'});assert.equal(commaRequest.handledByHuman,true,'A comma-separated request hands account support to the team');assert.equal(notifications().length,commaBefore+1);
 const commaRental=newRenter('comma-rental@example.invalid','comma-rental');const commaRentalBefore=notifications().length;await ask(commaRental,"I don't need a callback, can I speak to a person?");assert.equal(notifications().length,commaRentalBefore+1,'A comma-separated request hands rental chat to the team');
 const leoSupport=newRenter('leo-support@example.invalid','leo-support');const leoSupportBefore=notifications().length;const leoRequest=await chat.recordGafferUserMessage.handler(ctx,{token:leoSupport.token,text:'Can I speak to Leo?',requestId:'leo-support-request-0001'});assert.equal(leoRequest.handledByHuman,true,'An explicit request for Leo hands account support to the team');assert.equal(notifications().length,leoSupportBefore+1);
 const leoRental=newRenter('leo-rental@example.invalid','leo-rental');const leoRentalBefore=notifications().length;await ask(leoRental,'Can I speak to Leo?');assert.equal(notifications().length,leoRentalBefore+1,'The same request in a rental chat immediately alerts the team');
 const equipmentQuestion='I need a camera for a person filming a wedding';
 assert.equal(helpIntent.explicitlyRequestsHuman(equipmentQuestion),false,'Equipment requests referring to a person must not trigger a human handoff');
 const equipmentSupport=newRenter('equipment-support@example.invalid','equipment-support');const equipmentBefore=notifications().length;const equipmentResult=await chat.recordGafferUserMessage.handler(ctx,{token:equipmentSupport.token,text:equipmentQuestion,requestId:'equipment-support-0001'});assert.equal(equipmentResult.handledByHuman,false);assert.equal(notifications().length,equipmentBefore,'The support handler leaves equipment questions with Gaffer');
 const equipmentRental=newRenter('equipment-rental@example.invalid','equipment-rental');await ask(equipmentRental,equipmentQuestion);assert.equal(notifications().length,equipmentBefore,'The rental handler leaves the same equipment question with Gaffer');
 const incidental='You can talk to a human if needed';const incidentalBefore=notifications().length;
 const incidentalSupport=newRenter('incidental-support@example.invalid','incidental-support');const incidentalResult=await chat.recordGafferUserMessage.handler(ctx,{token:incidentalSupport.token,text:incidental,requestId:'incidental-support-0001'});assert.equal(incidentalResult.handledByHuman,false);assert.equal(notifications().length,incidentalBefore,'An incidental mention does not escalate account support');
 const incidentalRental=newRenter('incidental-rental@example.invalid','incidental-rental');await ask(incidentalRental,incidental);assert.equal(notifications().length,incidentalBefore,'An incidental mention does not escalate rental chat');
 const contrast="I don't need a callback and I want to talk to a person";const contrastSupport=newRenter('contrast-support@example.invalid','contrast-support');const contrastResult=await chat.recordGafferUserMessage.handler(ctx,{token:contrastSupport.token,text:contrast,requestId:'contrast-support-0001'});assert.equal(contrastResult.handledByHuman,true);assert.equal(notifications().length,incidentalBefore+1,'A separate explicit request escalates account support');
 const contrastRental=newRenter('contrast-rental@example.invalid','contrast-rental');await ask(contrastRental,contrast);assert.equal(notifications().length,incidentalBefore+2,'A separate explicit request escalates rental chat');
 const plainSupport=newRenter('plain-help-support@example.invalid','plain-help-support');const supportBefore=notifications().length;const supportHandoff=await chat.recordGafferUserMessage.handler(ctx,{token:plainSupport.token,text:'Can a human help me?',requestId:'plain-human-help-support-0001'});assert.equal(supportHandoff.handledByHuman,true);assert.equal(notifications().length,supportBefore+1,'Account chat escalates an explicit human-help request');
 const plainRental=newRenter('plain-help-rental@example.invalid','plain-help-rental');const rentalBefore=notifications().length;await ask(plainRental,'Could a real person help me?');assert.equal(notifications().length,rentalBefore+1,'Rental chat escalates the same explicit request');assert.equal(notifications().at(-1).kind,'human_request');
 for(const text of ["Don't connect me to a human",'Please do not transfer me to the team',"Don't contact the team please",'Could you not connect me to a human?','Would you please not contact the team?'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 assert.equal(helpIntent.explicitlyRequestsHuman('Do not connect me to a person but please have the team call me'),true,'A later explicit request still wins after a negated clause');
 const declineSupport=newRenter('no-human-support@example.invalid','no-human-support');const noHumanBefore=notifications().length;const declineResult=await chat.recordGafferUserMessage.handler(ctx,{token:declineSupport.token,text:"Don't connect me to a human",requestId:'decline-human-support-0001'});assert.equal(declineResult.handledByHuman,false);assert.equal(notifications().length,noHumanBefore,'Account chat does not alert the team against an explicit refusal');
 const declineRental=newRenter('no-human-rental@example.invalid','no-human-rental');await ask(declineRental,'Could you not connect me to a human?');assert.equal(notifications().length,noHumanBefore,'Rental chat respects the same refusal');
 for(const text of ["I don't want you to connect me with a human", "I do not want you to transfer me to a person", "I don't need you to contact the team"])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't want you to connect me to a human, but please have the team call me"),true,'A separate later affirmative request still escalates');
 assert.equal(helpIntent.explicitlyRequestsHuman("Don't wait, connect me to a human"),true,'An unrelated negative must not suppress an affirmative handoff');
 for(const text of ["Don't connect me to a human, connect me to the team instead", "don't connect me to support and connect me to a manager"])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,'A separate imperative requests handoff: '+text);
 for(const rentalScope of [false,true]){const person=newRenter(`mixed-imperative-${rentalScope}@example.invalid`,`mixed-imperative-${rentalScope}`),before=notifications().length,bookingId=rentalScope?person.booking._id:undefined;const result=await chat.send.handler(ctx,{token:person.token,bookingId,text:"Don't connect me to a human, connect me to the team instead"});assert.equal(result.handledByHuman,true,'A later direct request hands off in either chat scope');assert.equal(notifications().length,before+1);}
 assert.equal(helpIntent.explicitlyRequestsHuman("I don't want you to connect me to a human and I need help from a real person"),true,'A later affirmative request remains effective');
 assert.equal(helpIntent.hasImmediateSafetyRisk("I don't want you to connect me with a human, I am in danger"),true,'Declining a handoff never removes urgent safety detection');
 for(const rentalScope of [false,true]){const person=newRenter(`decline-delegation-${rentalScope}@example.invalid`,`decline-delegation-${rentalScope}`),before=notifications().length,bookingId=rentalScope?person.booking._id:undefined;const result=await chat.send.handler(ctx,{token:person.token,bookingId,text:"I don't want you to connect me with a human"});assert.equal(result.handledByHuman,false,'A refused handoff stays with Gaffer');assert.equal(notifications().length,before,'A refused handoff does not alert the team');assert(scheduled.some(row=>row[2]?.messageId===result.messageId),'Gaffer still receives the message');}
 for(const rentalScope of [false,true]){const person=newRenter(`decline-safety-${rentalScope}@example.invalid`,`decline-safety-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;const result=await chat.send.handler(ctx,{token:person.token,bookingId,text:"I don't want you to connect me with a human, I am in danger"});assert(scheduled.some(row=>row[1]==='chat._postBot'&&row[2]?.replyTo===result.messageId&&row[2]?.handoff===true),'Urgent fallback remains armed in both chat scopes');}
 const declineWidget=newRenter('decline-delegation-widget@example.invalid','decline-delegation-widget'),declineWidgetBefore=notifications().length;const declineWidgetResult=await chat.recordGafferUserMessage.handler(ctx,{token:declineWidget.token,text:"I don't want you to connect me with a human",requestId:'decline-delegation-widget-001'});assert.equal(declineWidgetResult.handledByHuman,false);assert.equal(notifications().length,declineWidgetBefore,'The widget also respects the refusal');
 const safetyWidget=newRenter('decline-safety-widget@example.invalid','decline-safety-widget');const widgetSafety=await chat.recordGafferUserMessage.handler(ctx,{token:safetyWidget.token,text:"I don't want you to connect me with a human, I am in danger",requestId:'decline-safety-widget-001'});assert(scheduled.some(row=>row[1]==='chat._postBot'&&row[2]?.replyTo===widgetSafety.messageId&&row[2]?.handoff===true),'The widget also retains urgent fallback');
 for(const rentalScope of [false,true]){const person=newRenter(`fire-safety-${rentalScope}@example.invalid`,`fire-safety-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;const result=await chat.send.handler(ctx,{token:person.token,bookingId,text:'The battery is smoking'});assert(scheduled.some(row=>row[1]==='chat._postBot'&&row[2]?.replyTo===result.messageId&&row[2]?.handoff===true),'Equipment safety fallback is armed for account and rental chats');}
 const fireWidget=newRenter('fire-safety-widget@example.invalid','fire-safety-widget');const fireWidgetResult=await chat.recordGafferUserMessage.handler(ctx,{token:fireWidget.token,text:'The battery is smoking',requestId:'fire-safety-widget-0001'});assert(scheduled.some(row=>row[1]==='chat._postBot'&&row[2]?.replyTo===fireWidgetResult.messageId&&row[2]?.handoff===true),'Equipment safety fallback is armed for the storefront widget');
 const introduction= newRenter('introduce-support@example.invalid','introduce-support');const introduceBefore=notifications().length;const introduced=await chat.recordGafferUserMessage.handler(ctx,{token:introduction.token,text:'Could you put me in touch with an actual person?',requestId:'introduce-person-support-0001'});assert.equal(introduced.handledByHuman,true);assert.equal(notifications().length,introduceBefore+1,'A request to be put in touch with a person alerts the team');
 const introductionRental=newRenter('introduce-rental@example.invalid','introduce-rental');await ask(introductionRental,'Can you put me in contact with the team?');assert.equal(notifications().length,introduceBefore+2,'Rental chat recognizes the same request');assert.equal(helpIntent.explicitlyRequestsHuman('Can you put the camera near the team?'),false,'Equipment questions do not trigger a handoff');
 for(const text of ['Can you get a human to contact me?', 'Could you get a member of the team to email me?', 'Please put me in touch with a human.'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const text of ['Could I be put through to a person?', 'Can we be transferred to the team?', 'I would like to be connected with a human.'])assert.equal(helpIntent.explicitlyRequestsHuman(text),true,text);
 for(const text of ['Could I not be put through to a person?', 'What happens if I ask to be connected with a human?', "I don't want to be transferred to the team."])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 const passiveSupport=newRenter('passive-human-support@example.invalid','passive-human-support');const passiveBefore=notifications().length;const passiveResult=await chat.recordGafferUserMessage.handler(ctx,{token:passiveSupport.token,text:'Could I be put through to a person?',requestId:'passive-human-support-0001'});assert.equal(passiveResult.handledByHuman,true);assert.equal(notifications().length,passiveBefore+1,'Account chat escalates a passive handoff request');
 const passiveRental=newRenter('passive-human-rental@example.invalid','passive-human-rental');await ask(passiveRental,'Can we be transferred to the team?');assert.equal(notifications().length,passiveBefore+2,'Rental chat escalates a passive handoff request');
 for(const text of ['Please do not get a human to contact me.', 'Please do not put me in touch with a human.'])assert.equal(helpIntent.explicitlyRequestsHuman(text),false,text);
 for (const text of ['Can someone from your team call us back?', 'Could you get someone to give us a call?', 'Can a team member get back to us?']) {
  assert.equal(helpIntent.explicitlyRequestsHuman(text), true, text);
 }
 for (const text of ["Please don't get someone to give us a call", 'Could you not get someone to give us a call?', 'Can someone from your team check the lens compatibility for us?']) {
  assert.equal(helpIntent.explicitlyRequestsHuman(text), false, text);
 }
 const callbackSupport=newRenter('callback-support@example.invalid','callback-support');const callbackBefore=notifications().length;const callbackResult=await chat.recordGafferUserMessage.handler(ctx,{token:callbackSupport.token,text:'Could you get someone to give us a call?',requestId:'callback-support-request-0001'});assert.equal(callbackResult.handledByHuman,true);assert.equal(notifications().length,callbackBefore+1,'Account chat alerts the team for a request to get a person to contact the renter');
 const callbackRental=newRenter('callback-rental@example.invalid','callback-rental');await ask(callbackRental,'Can someone from your team call us back?');assert.equal(notifications().length,callbackBefore+2,'Rental chat alerts the team for the same request');
 for(const rentalScope of [false,true]){
  const person=newRenter(`direct-callback-${rentalScope}@example.invalid`,`direct-callback-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text:'Please call me',requestId:'direct-callback-rental-0001'}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text:'Please call me',requestId:'direct-callback-support-001'});
  assert.equal(result.handledByHuman,true,'An explicit callback reaches the team in either chat');
  assert.equal(notifications().length,before+1);assert.equal(notifications().at(-1).kind,'human_request');
 }
 for(const rentalScope of [false,true]){
  const person=newRenter(`number-question-${rentalScope}@example.invalid`,`number-question-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text:'What number can I call?',requestId:'number-question-rental-0001'}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text:'What number can I call?',requestId:'number-question-support-001'});
  assert.equal(result.handledByHuman,false,'Asking for a number is not a callback request');assert.equal(notifications().length,before);
 }
 for(const rentalScope of [false,true]){
  const person=newRenter(`preferred-name-${rentalScope}@example.invalid`,`preferred-name-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text:'Please call me Mark when you reply',requestId:'preferred-name-rental-0001'}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text:'Please call me Mark when you reply',requestId:'preferred-name-support-001'});
  assert.equal(result.handledByHuman,false,'A preferred-name request is not a telephone callback');assert.equal(notifications().length,before);
 }
 for(const [index,text] of ['Please call me a taxi','Please call me Daniel','Please call me by my name','If I say please call me, what happens?'].entries()) for(const rentalScope of [false,true]){
  const person=newRenter(`not-callback-${index}-${rentalScope}@example.invalid`,`not-callback-${index}-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text,requestId:`not-callback-rental-${index}-0001`}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text,requestId:`not-callback-support-${index}-0001`});
  assert.equal(result.handledByHuman,false,`No callback requested: ${text}`);assert.equal(notifications().length,before);
 }
 for(const rentalScope of [false,true]){
  const person=newRenter(`contrast-callback-${rentalScope}@example.invalid`,`contrast-callback-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length,text="Don't call me, I need a human";
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text,requestId:'contrast-callback-rental-0001'}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text,requestId:'contrast-callback-support-0001'});
  assert.equal(result.handledByHuman,true);assert.equal(notifications().length,before+1);
 }
 for(const [index,text] of ['Please call me Monday','Could you call me shortly','Please call me at 3'].entries()) for(const rentalScope of [false,true]){
  const person=newRenter(`scheduled-callback-${index}-${rentalScope}@example.invalid`,`scheduled-callback-${index}-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  const result=rentalScope?await chat.send.handler(ctx,{token:person.token,bookingId,text,requestId:`scheduled-callback-rental-${index}-0001`}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text,requestId:`scheduled-callback-support-${index}-0001`});
  assert.equal(result.handledByHuman,true,`Scheduled callback must reach the team: ${text}`);assert.equal(notifications().length,before+1);
 }
 for(const rentalScope of [false,true]){
  const person=newRenter(`handoff-copy-${rentalScope}@example.invalid`,`handoff-copy-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined,before=notifications().length;
  await chat._setEscalated.handler(ctx,{accountId:person.account._id,bookingId,escalated:true});
  assert.equal(notifications().length,before+1);assert.match(notifications().at(-1).body,rentalScope?/rental conversation/i:/support conversation/i);
  await chat._setEscalated.handler(ctx,{accountId:person.account._id,bookingId,escalated:true});
  assert.equal(notifications().length,before+1,'Handoff replay cannot duplicate the notification');
 }
 const accountThread=tables.get('chat_threads').find(row=>row.accountId===general.account._id&&row.bookingId===undefined);const explicitTimer=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===general.account._id&&row[2].bookingId===undefined).at(-1);assert(explicitTimer,'An explicit account-support request schedules Gaffer to resume');assert.equal(explicitTimer[0],rentalChat.GAFFER_AUTO_RESUME_MS);assert.equal(explicitTimer[2].expectedActivityAt,accountThread.escalatedAt);now=explicitTimer[2].expectedActivityAt+rentalChat.GAFFER_AUTO_RESUME_MS;assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,explicitTimer[2]),{resumed:true});assert.equal(accountThread.escalated,false);
 for(const [index,text] of ["I'd like to speak to a member of your team",'Can you get me a human?'].entries()){
  for(const rentalScope of [false,true]){
   const person=newRenter(`human-phrase-${index}-${rentalScope}@example.invalid`,`human-phrase-${index}-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;
   const result=await chat.send.handler(ctx,{token:person.token,bookingId,text});
   assert.equal(result.handledByHuman,true,`Explicit human request must reach the team: ${text}`);
   assert.equal(tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId).escalated,true);
  }
 }
 const directSupport=newRenter('direct-support@example.invalid','direct-support'),directText='Please connect me with a human',directRequestId='explicit-support-request-0001',beforeDirectMessages=messages().length,beforeDirectNotifications=notifications().length,beforeDirectGaffer=scheduled.filter(row=>row[2]?.messageId).length,beforeDirectTimers=timers().length;
 const directSupportResult=await chat.send.handler(ctx,{token:directSupport.token,text:directText,requestId:directRequestId});assert.equal(directSupportResult.handledByHuman,true,'general chat text explicitly asking for a person skips Gaffer and routes to the team');
 const directSupportThread=tables.get('chat_threads').find(row=>row.accountId===directSupport.account._id&&row.bookingId===undefined);assert.equal(directSupportThread.escalated,true);assert.equal(messages().length,beforeDirectMessages+2,'the direct handoff adds the renter message and one concise confirmation');assert.equal(notifications().length,beforeDirectNotifications+1);assert.equal(notifications().at(-1).kind,'human_request');assert.equal(scheduled.filter(row=>row[2]?.messageId).length,beforeDirectGaffer,'an explicit human request does not enqueue a Gaffer reply');assert.equal(timers().length,beforeDirectTimers,'an explicit human request does not enqueue a Gaffer follow-up offer');
 const directSupportAutoResume=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===directSupport.account._id&&row[2].bookingId===undefined).at(-1);assert(directSupportAutoResume);assert.equal(directSupportAutoResume[0],rentalChat.GAFFER_AUTO_RESUME_MS);
 const directSupportMessages=messages().length,directSupportAlertCount=notifications().filter(row=>row.accountId===directSupport.account._id&&row.kind==='human_request').length,directSupportScheduled=scheduled.length,directSupportRetry=await chat.send.handler(ctx,{token:directSupport.token,text:directText,requestId:directRequestId});assert.equal(directSupportRetry.duplicate,true);assert.equal(directSupportRetry.messageId,directSupportResult.messageId);assert.equal(messages().length,directSupportMessages,'retrying the explicit request does not duplicate its confirmation');assert.equal(notifications().filter(row=>row.accountId===directSupport.account._id&&row.kind==='human_request').length,directSupportAlertCount);assert.equal(scheduled.length,directSupportScheduled,'retrying the explicit request does not duplicate handoff timers or alerts');
 const blockedAnswer='A late Gaffer reply must not be shown';const blockedProof=await signGafferCompletion(proofSecret,{messageId:directSupportResult.messageId,answer:blockedAnswer,resolved:true,expiresAt:now+120000});assert.deepEqual(await chat.recordGafferReply.handler(ctx,{token:directSupport.token,renterMessageId:directSupportResult.messageId,text:blockedAnswer,completionProof:blockedProof}),{saved:false,handledByHuman:true},'Gaffer cannot reply while a human owns the account-support thread');
 now=directSupportAutoResume[2].expectedActivityAt+rentalChat.GAFFER_AUTO_RESUME_MS;assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,directSupportAutoResume[2]),{resumed:true});assert.equal(directSupportThread.escalated,false,'Gaffer returns automatically after four idle hours');
 const afterResume=await chat.send.handler(ctx,{token:directSupport.token,text:'I have one more question',requestId:'support-after-resume-0001'});assert.equal(afterResume.handledByHuman,false);assert(scheduled.some(row=>row[2]?.messageId===afterResume.messageId),'a new support message reaches Gaffer again after auto-resume');
 const directRental=newRenter('direct-rental@example.invalid','direct-rental'),rentalText='Can someone call me?',rentalRequestId='explicit-rental-request-0001',beforeRentalMessages=messages().length,beforeRentalNotifications=notifications().length,beforeRentalGaffer=scheduled.filter(row=>row[2]?.messageId).length,beforeRentalTimers=timers().length;
 const directRentalResult=await chat.send.handler(ctx,{token:directRental.token,bookingId:directRental.booking._id,text:rentalText,requestId:rentalRequestId});assert.equal(directRentalResult.handledByHuman,true,'an explicit human request in rental chat immediately hands off');
 const directRentalThread=tables.get('chat_threads').find(row=>row.accountId===directRental.account._id&&row.bookingId===directRental.booking._id);assert.equal(directRentalThread.escalated,true);assert.equal(messages().length,beforeRentalMessages+2);assert.equal(notifications().length,beforeRentalNotifications+1);assert.equal(notifications().at(-1).bookingId,directRental.booking._id);assert.equal(notifications().at(-1).kind,'human_request');assert.equal(scheduled.filter(row=>row[2]?.messageId).length,beforeRentalGaffer,'rental human requests bypass Gaffer');assert.equal(timers().length,beforeRentalTimers,'rental human requests do not wait for the ten-minute handled alert');
 const directRentalTimer=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===directRental.account._id&&row[2].bookingId===directRental.booking._id).at(-1);assert(directRentalTimer);assert.equal(directRentalTimer[0],rentalChat.GAFFER_AUTO_RESUME_MS);
 const originalEscalatedAt=directRentalThread.escalatedAt,originalGeneration=directRentalThread.gafferGeneration,scheduledBeforeTelegramReceipt=scheduled.length;now=originalEscalatedAt+2*60*60*1000;
 assert.equal(await chat._setEscalated.handler(ctx,{accountId:directRental.account._id,bookingId:directRental.booking._id,escalated:true,expectedGeneration:originalGeneration,tgMessageId:12345}),true);
 assert.equal(directRentalThread.tgMessageId,12345,'Telegram replies can still be routed to the conversation');assert.equal(directRentalThread.escalatedAt,originalEscalatedAt,'Telegram delivery cannot reset the handoff clock');assert.equal(directRentalThread.gafferGeneration,originalGeneration,'Telegram delivery cannot invalidate the existing return timer');assert.equal(scheduled.length,scheduledBeforeTelegramReceipt,'Telegram delivery cannot schedule a duplicate timer');
 now=originalEscalatedAt+rentalChat.GAFFER_AUTO_RESUME_MS;assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,directRentalTimer[2]),{resumed:true},'Gaffer returns four hours after handoff, not four hours after Telegram delivery');
 assert.equal(await chat._setEscalated.handler(ctx,{accountId:directRental.account._id,bookingId:directRental.booking._id,escalated:true,expectedGeneration:originalGeneration,tgMessageId:12345}),false,'A delayed Telegram receipt cannot reopen a resumed handoff');
 const humanActivity=newRenter('human-activity@example.invalid','human-activity');await chat.send.handler(ctx,{token:humanActivity.token,bookingId:humanActivity.booking._id,text:'Please connect me to a human'});const activityThread=tables.get('chat_threads').find(row=>row.accountId===humanActivity.account._id&&row.bookingId===humanActivity.booking._id);now+=60*60*1000;await rentalChat.postRentalMessage(ctx,{accountId:humanActivity.account._id,bookingId:humanActivity.booking._id,sender:'owner',text:'I am looking into this.'});const activityAt=activityThread.lastHumanActivityAt,activityGeneration=activityThread.gafferGeneration;const activityTimer=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===humanActivity.account._id).at(-1);now+=60*60*1000;
 await chat._setEscalated.handler(ctx,{accountId:humanActivity.account._id,bookingId:humanActivity.booking._id,escalated:true,expectedGeneration:activityGeneration,tgMessageId:23456});assert.equal(activityThread.lastHumanActivityAt,activityAt,'Telegram delivery preserves the last actual human reply');now=activityAt+rentalChat.GAFFER_AUTO_RESUME_MS;assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,activityTimer[2]),{resumed:true},'Gaffer returns four hours after the latest human reply');
 {
  const beforeSameTickClock=now;
  const sameTick=newRenter('handoff-same-tick@example.invalid','handoff-same-tick');
  await chat.send.handler(ctx,{token:sameTick.token,bookingId:sameTick.booking._id,text:'Please connect me to a human'});
  const timer=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===sameTick.account._id).at(-1);
  const question=await chat.send.handler(ctx,{token:sameTick.token,bookingId:sameTick.booking._id,text:'Does the camera include a battery?'});
  await db.patch(question.messageId,{at:timer[2].expectedActivityAt});
  now=timer[2].expectedActivityAt+rentalChat.GAFFER_AUTO_RESUME_MS;
  const before=scheduled.length;
  assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,timer[2]),{resumed:true});
  assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,timer[2]),{resumed:false});
  assert.equal(scheduled.slice(before).filter(row=>row[0]===0&&row[1]==='gaffer.gafferReply'&&row[2]?.messageId===question.messageId).length,1,
    'Gaffer catches the unanswered enquiry even when it shares the handoff timestamp');
  now=beforeSameTickClock;
 }
 const beforeCancellationClock=now;
 const cancellationResume=newRenter('resume-cancellation@example.invalid','resume-cancellation');
 await chat.send.handler(ctx,{token:cancellationResume.token,bookingId:cancellationResume.booking._id,text:'Please connect me to a human'});
 const cancellationTimer=scheduled.filter(row=>row[1]==='chat.autoResumeGaffer'&&row[2].accountId===cancellationResume.account._id).at(-1);
 now+=1000;
 const cancellationMessage=await chat.send.handler(ctx,{token:cancellationResume.token,bookingId:cancellationResume.booking._id,text:'Please cancel it'});
 now=cancellationTimer[2].expectedActivityAt+rentalChat.GAFFER_AUTO_RESUME_MS;
 const beforeCancellationResume=scheduled.length;
 assert.deepEqual(await chat.autoResumeGaffer.handler(ctx,cancellationTimer[2]),{resumed:true});
 assert.equal(scheduled.slice(beforeCancellationResume).some(row=>row[2]?.messageId===cancellationMessage.messageId),false,'A booking-scoped cancellation request received during handoff cannot be answered as a routine enquiry on auto-resume');
 now=beforeCancellationClock;
 const directRentalMessageCount=messages().length,directRentalAlertCount=notifications().filter(row=>row.accountId===directRental.account._id&&row.kind==='human_request').length,directRentalScheduled=scheduled.length;const directRentalRetry=await chat.send.handler(ctx,{token:directRental.token,bookingId:directRental.booking._id,text:rentalText,requestId:rentalRequestId});assert.equal(directRentalRetry.duplicate,true);assert.equal(directRentalRetry.messageId,directRentalResult.messageId);assert.equal(messages().length,directRentalMessageCount);assert.equal(notifications().filter(row=>row.accountId===directRental.account._id&&row.kind==='human_request').length,directRentalAlertCount);assert.equal(scheduled.length,directRentalScheduled,'an explicit rental handoff retry cannot duplicate its team alert or timer');
 const racing=newRenter('racing@example.invalid','racing');question=await ask(racing,'Can I get help?');await answer(racing,question,{answerComplete:true});const raceJob=tables.get('gaffer_alert_jobs').at(-1);now=raceJob.dueAt;await ask(racing,'I have one more question');assert.deepEqual(await fireInquiry(raceJob),{notified:false},'A renter reply committed at the due time wins over the stale team alert');assert.equal(raceJob.state,'skipped');assert.equal(notifications().some(row=>row.eventKey===`gaffer-handled:${raceJob.botMessageId}`),false,'The due-time reply race produces no stale alert');
 const sameTimestamp=newRenter('same-timestamp@example.invalid','same-timestamp');question=await ask(sameTimestamp,'Original question');await answer(sameTimestamp,question,{answerComplete:true});const sameTimestampJob=tables.get('gaffer_alert_jobs').at(-1);const sameTimestampReply=await ask(sameTimestamp,'A follow-up in the same millisecond');await db.patch(sameTimestampReply._id,{at:(await db.get(sameTimestampJob.botMessageId)).at});now=sameTimestampJob.dueAt;assert.deepEqual(await fireInquiry(sameTimestampJob),{notified:false},'A renter reply sharing the bot timestamp suppresses the stale resolved alert');assert.equal(sameTimestampJob.state,'skipped');
 const sameTimestampRecovery=newRenter('same-timestamp-recovery@example.invalid','same-timestamp-recovery');question=await ask(sameTimestampRecovery,'Original question');await answer(sameTimestampRecovery,question,{answerComplete:true});const sameTimestampRecoveryJob=tables.get('gaffer_alert_jobs').at(-1);const sameTimestampRecoveryReply=await ask(sameTimestampRecovery,'A same-millisecond follow-up before recovery');await db.patch(sameTimestampRecoveryReply._id,{at:(await db.get(sameTimestampRecoveryJob.botMessageId)).at});now=sameTimestampRecoveryJob.checkAt;await db.patch(sameTimestampRecoveryJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});await recoverAlerts();assert.equal(sameTimestampRecoveryJob.state,'skipped','Recovery also suppresses a stale resolved alert for the same-millisecond follow-up');
 for(const recover of [false,true]){
  const person=newRenter(`email-owner-${recover}@example.invalid`,`email-owner-${recover}`);question=await ask(person,'Original question');await answer(person,question,{answerComplete:true});const emailJob=tables.get('gaffer_alert_jobs').at(-1),bot=await db.get(emailJob.botMessageId);
  put('messages',{accountId:person.account._id,bookingId:person.booking._id,sender:'owner',text:'Following up by email.',at:bot.at,meta:{channel:'email'}});
  now=recover?emailJob.checkAt:emailJob.dueAt;
  if(recover){await db.patch(emailJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});await recoverAlerts();}else await fireInquiry(emailJob);
  assert.equal(emailJob.state,'skipped','An owner email after the answer cancels a stale resolved alert in both delivery paths');
  assert.equal(notifications().some(row=>row.eventKey===`gaffer-handled:${emailJob.botMessageId}`),false);
 }
 const activeHandoff=newRenter('handoff@example.invalid','handoff');question=await ask(activeHandoff,'Please answer this');await answer(activeHandoff,question,{answerComplete:true});const handoffJob=tables.get('gaffer_alert_jobs').at(-1);const handoffThread=tables.get('chat_threads').find(row=>row.accountId===activeHandoff.account._id&&row.bookingId===handoffJob.bookingId);await db.patch(handoffThread._id,{escalated:true,gafferGeneration:handoffJob.generation+1});now=handoffJob.dueAt;await fireInquiry(handoffJob);assert.equal(handoffJob.state,'skipped');assert.equal(notifications().some(row=>row.eventKey===`gaffer-handled:${handoffJob.botMessageId}`),false,'An active human handoff suppresses the delayed handled alert');
 const watchdog=newRenter('watchdog@example.invalid','watchdog');question=await ask(watchdog,'Resolved enquiry');await answer(watchdog,question,{answerComplete:true});const retryJob=tables.get('gaffer_alert_jobs').at(-1);
 for(let attempt=0;attempt<3;attempt++){now=retryJob.checkAt;await db.patch(retryJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});await recoverAlerts();if(attempt<2){assert.equal(retryJob.attempts,attempt+2);await db.patch(retryJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});}}
 now=Math.max(realNow(),retryJob.dueAt+120000);await db.patch(retryJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});await recoverAlerts();assert.equal(retryJob.state,'review');const failedAlert=notifications().find(row=>row.eventKey===`gaffer-alert-failure:${retryJob._id}`);assert(failedAlert,'Repeated scheduler failure alerts the team for recovery');assert.equal(failedAlert.kind,'gaffer_alert_failure','A failed chat summary must not be labelled as an email problem');
 const legacyFailure={...failedAlert,kind:'email_failure'};
 assert.ok(await pushNotifications.currentAdminNotification(ctx,failedAlert),'The failed summary still needs attention while the conversation is unchanged');
 assert.ok(await pushNotifications.currentAdminNotification(ctx,legacyFailure),'Legacy failure alerts follow the same conversation');
 await db.patch(failedAlert._id,{managerStatus:'queued',managerAttempts:0,managerDueAt:now});
 const failedSummaryClaim=await managerNotifications.claim.handler(ctx,{notificationId:failedAlert._id});
 assert.ok(failedSummaryClaim);
 await ask(watchdog,'Another resolved enquiry');await answer(watchdog,latestRenter(watchdog.account._id,watchdog.booking._id),{answerComplete:true});const staleJob=tables.get('gaffer_alert_jobs').at(-1);await ask(watchdog,'A newer question');now=staleJob.dueAt;await fireInquiry(staleJob);assert.equal(staleJob.state,'skipped');
 assert.equal(await pushNotifications.currentAdminNotification(ctx,failedAlert),null,'A new renter question retires the obsolete summary failure');
 assert.equal(await pushNotifications.currentAdminNotification(ctx,legacyFailure),null,'The historical email-labelled failure also leaves the inbox');
 assert.equal(await managerNotifications.beforeDelivery.handler(ctx,{notificationId:failedAlert._id,generation:failedSummaryClaim.generation}),null,'The older failure cannot dispatch after a newer renter enquiry');
 assert.equal((await db.get(retryJob._id)).state,'review','The failure evidence is retained');
 for(const reason of ['blocked','reassigned','missing-renter'])for(const recover of [false,true]){
  const person=newRenter(`invalid-${reason}-${recover}@example.invalid`,`invalid-${reason}-${recover}`);question=await ask(person,'Original question');await answer(person,question,{answerComplete:true});const invalidJob=tables.get('gaffer_alert_jobs').at(-1);
  if(reason==='blocked')await db.patch(person.account._id,{blockedAt:now});
  if(reason==='reassigned'){const other=put('accounts',{email:`other-${recover}@example.invalid`});await db.patch(person.booking._id,{accountId:other._id,guestEmail:other.email});}
  if(reason==='missing-renter')await db.delete(question._id);
  const before=notifications().length;now=invalidJob.checkAt;
  if(recover){await db.patch(invalidJob.scheduledId,{state:{kind:'failed',error:'synthetic'}});await recoverAlerts();}else await fireInquiry(invalidJob);
  assert.equal(invalidJob.state,'skipped',`${reason} skips ${recover?'recovery':'scheduled delivery'}`);
  assert.equal(notifications().slice(before).some(row=>row.eventKey===`gaffer-handled:${invalidJob.botMessageId}`||row.eventKey===`gaffer-alert-failure:${invalidJob._id}`),false,'An invalid conversation cannot emit a handled or failure alert');
 }
 const old=now-31*86400000;for(const state of ['notified','skipped'])for(let index=0;index<101;index++)put('gaffer_alert_jobs',{state,completedAt:old});const recent=put('gaffer_alert_jobs',{state:'notified',completedAt:now}),unresolvedJob=put('gaffer_alert_jobs',{state:'review',completedAt:old});await chat.purgeGafferAlerts.handler(ctx,{});assert.equal((tables.get('gaffer_alert_jobs')??[]).filter(row=>row.completedAt===old&&row.state!=='review').length,2,'Cleanup is bounded to 100 per state');assert(await db.get(recent._id));assert(await db.get(unresolvedJob._id));await chat.purgeGafferAlerts.handler(ctx,{});assert.equal((tables.get('gaffer_alert_jobs')??[]).filter(row=>row.completedAt===old&&row.state!=='review').length,0);assert(await db.get(unresolvedJob._id),'Unresolved recovery records are retained');
 const furtherHelp=newRenter('further-help@example.invalid','further-help');
 const firstIssue=await ask(furtherHelp,'It is still not working');await answer(furtherHelp,firstIssue);
 assert.equal(latest(furtherHelp.account._id,furtherHelp.booking._id).meta?.offerHuman,undefined,'The first question still receives Gaffer help without an early handoff offer');
 const followupIssue=await ask(furtherHelp,"That didn't work.");const alertsBeforeOffer=notifications().length;await answer(furtherHelp,followupIssue,{answerComplete:true});
 const helpOffer=latest(furtherHelp.account._id,furtherHelp.booking._id);assert.equal(helpOffer.meta?.offerHuman,true);assert.match(helpOffer.text,/Would you like me to connect you with the team/);assert.equal(notifications().length,alertsBeforeOffer,'Offering help does not escalate or notify the team');
 const typedRental=newRenter('typed-rental@example.invalid','typed-rental');const typedFirst=await ask(typedRental,'Question');await answer(typedRental,typedFirst);const typedNext=await ask(typedRental,'It still does not work');await answer(typedRental,typedNext);assert.equal(latest(typedRental.account._id,typedRental.booking._id).meta.offerHuman,true);const typedBefore=notifications().length;const typedResult=await chat.send.handler(ctx,{token:typedRental.token,bookingId:typedRental.booking._id,text:'Yes please',requestId:'typed-rental-accept-0001'});assert.equal(typedResult.handledByHuman,true,'Typing yes accepts the current rental handoff offer');assert.equal(notifications().length,typedBefore+1);await chat.send.handler(ctx,{token:typedRental.token,bookingId:typedRental.booking._id,text:'Yes please',requestId:'typed-rental-accept-0001'});assert.equal(notifications().length,typedBefore+1,'A typed acceptance retry does not alert twice');
 for(const useButton of [true,false]){
  const person=newRenter(`reminder-offer-${useButton}@example.invalid`,`reminder-offer-${useButton}`);const first=await ask(person,'Question');await answer(person,first);const followup=await ask(person,'That did not work');await answer(person,followup);const offer=latest(person.account._id,person.booking._id);assert.equal(offer.meta.offerHuman,true);
  for(let reminder=0;reminder<24;reminder++)await rentalChat.postRentalMessage(ctx,{accountId:person.account._id,bookingId:person.booking._id,sender:'system',text:'Your pickup is in one hour.',meta:{kind:'rental_chat_reminder'}});
  const before=notifications().length;
  if(useButton)await chat.requestHuman.handler(ctx,{token:person.token,bookingId:person.booking._id,offerMessageId:offer._id});
  else assert.equal((await chat.send.handler(ctx,{token:person.token,bookingId:person.booking._id,text:'Yes please',requestId:'reminder-human-accept-0001'})).handledByHuman,true);
  assert.equal(notifications().length,before+1,'Even a burst of reminders does not invalidate the offered human handoff');
 }
 const typedSupport=newRenter('typed-support@example.invalid','typed-support');const typedSupportFirst=await chat.recordGafferUserMessage.handler(ctx,{token:typedSupport.token,text:'Question',requestId:'typed-support-first-0001'});await accountReply(typedSupport,typedSupportFirst,'Try this.');const typedSupportNext=await chat.recordGafferUserMessage.handler(ctx,{token:typedSupport.token,text:'That did not help',requestId:'typed-support-next-00001'});await accountReply(typedSupport,typedSupportNext,'Let us check.');const typedSupportBefore=notifications().length;const typedSupportResult=await chat.recordGafferUserMessage.handler(ctx,{token:typedSupport.token,text:'Yes please',requestId:'typed-support-accept-001'});assert.equal(typedSupportResult.handledByHuman,true,'Typing yes accepts the current support handoff offer');assert.equal(notifications().length,typedSupportBefore+1);
 const ordinaryYes=newRenter('ordinary-yes@example.invalid','ordinary-yes');const ordinaryQuestion=await ask(ordinaryYes,'Question');await answer(ordinaryYes,ordinaryQuestion);const ordinaryBefore=notifications().length;const ordinaryResult=await chat.send.handler(ctx,{token:ordinaryYes.token,bookingId:ordinaryYes.booking._id,text:'Yes please'});assert.equal(ordinaryResult.handledByHuman,false,'A yes to another question never transfers the chat');assert.equal(notifications().length,ordinaryBefore);
 await assert.rejects(chat.requestHuman.handler(ctx,{token:renter.token,bookingId:furtherHelp.booking._id,offerMessageId:helpOffer._id}),/unauthorized|rental|booking/i,'A different account cannot accept a rental offer');
 const beforeButtonAcceptance=notifications().length;await chat.requestHuman.handler(ctx,{token:furtherHelp.token,bookingId:furtherHelp.booking._id,offerMessageId:helpOffer._id});assert.equal(notifications().length,beforeButtonAcceptance+1,'The renter can accept the offer and notify the team');assert.match(notifications().at(-1).body,/rental inbox/,'A rental handoff identifies the correct inbox');
 await chat.requestHuman.handler(ctx,{token:furtherHelp.token,bookingId:furtherHelp.booking._id,offerMessageId:helpOffer._id});assert.equal(notifications().length,beforeButtonAcceptance+1,'Accepting the same offer twice does not duplicate the team alert');
 const declinedHelp=newRenter('declined-help@example.invalid','declined-help');const initialHelp=await ask(declinedHelp,'Question');await answer(declinedHelp,initialHelp);const noHelp=await ask(declinedHelp,"I don't need more help");await answer(declinedHelp,noHelp);assert.equal(latest(declinedHelp.account._id,declinedHelp.booking._id).meta?.offerHuman,undefined,'A negative request never prompts a handoff');
 const supportHelp=newRenter('further-support@example.invalid','further-support');const supportFirst=await chat.recordGafferUserMessage.handler(ctx,{token:supportHelp.token,text:'How does this work?',requestId:'support-question-0001'});await accountReply(supportHelp,supportFirst,'Try this first.');const supportNext=await chat.recordGafferUserMessage.handler(ctx,{token:supportHelp.token,text:'This is not working!',requestId:'support-question-0002'});const supportResult=await accountReply(supportHelp,supportNext,'Let us try another way.',true);assert.equal(supportResult.offerHuman,true,'The authenticated widget offers further help after a prior answer');assert.equal((await db.get(supportResult.messageId)).meta.offerHuman,true);await chat.requestHuman.handler(ctx,{token:supportHelp.token,offerMessageId:supportResult.messageId});assert.match(notifications().at(-1).body,/support inbox/,'A general handoff does not point the team to the rental inbox');
 const staleHelp=newRenter('stale-help@example.invalid','stale-help');const staleFirst=await chat.recordGafferUserMessage.handler(ctx,{token:staleHelp.token,text:'How does it work?',requestId:'stale-help-first-0001'});await accountReply(staleHelp,staleFirst,'Try this.');const staleNext=await chat.recordGafferUserMessage.handler(ctx,{token:staleHelp.token,text:'That did not help',requestId:'stale-help-second-0002'});const staleOffer=await accountReply(staleHelp,staleNext,'Let us check.',true);await assert.rejects(chat.requestHuman.handler(ctx,{token:renter.token,offerMessageId:staleOffer.messageId}),/Gaffer must offer a team handoff/,'A support offer belongs only to its account');await chat.recordGafferUserMessage.handler(ctx,{token:staleHelp.token,text:'Never mind, it works',requestId:'stale-help-third-00003'});await assert.rejects(chat.requestHuman.handler(ctx,{token:staleHelp.token,offerMessageId:staleOffer.messageId}),/Gaffer must offer a team handoff/,'A new message makes the old support offer stale');
 const uploadHelp=newRenter('upload-help@example.invalid','upload-help');const uploadFirst=await ask(uploadHelp,'How can I upload my ID?');await answer(uploadHelp,uploadFirst);const uploadFollowup=await ask(uploadHelp,"I'm still having trouble uploading it");await answer(uploadHelp,uploadFollowup,{answerComplete:true});assert.equal(latest(uploadHelp.account._id,uploadHelp.booking._id).meta?.offerHuman,true,'After an attempted solution, continuing upload trouble offers a human without escalating automatically');
 const widgetHelp=newRenter('widget-help@example.invalid','widget-help');const widgetFirst=await chat.recordGafferUserMessage.handler(ctx,{token:widgetHelp.token,text:'How do I upload?',requestId:'widget-help-question-0001'});await accountReply(widgetHelp,widgetFirst,'Try again.');const widgetFollowup=await chat.recordGafferUserMessage.handler(ctx,{token:widgetHelp.token,text:"It still isn't fixed",requestId:'widget-help-question-0002'});const widgetResult=await accountReply(widgetHelp,widgetFollowup,'Let us check.',true);assert.equal(widgetResult.offerHuman,true,'The storefront widget offers a human after an unresolved fix');
 const transportKeys=['RMV2_WEBHOOK_URL','RMV2_WEBHOOK_SECRET','TELEGRAM_BOT_TOKEN','TELEGRAM_ADMIN_CHAT_ID'];const transportBefore=Object.fromEntries(transportKeys.map(key=>[key,process.env[key]]));delete process.env.RMV2_WEBHOOK_URL;delete process.env.RMV2_WEBHOOK_SECRET;process.env.TELEGRAM_BOT_TOKEN='fixture';process.env.TELEGRAM_ADMIN_CHAT_ID='fixture';
 for(const useRental of [false,true]){
  const person=newRenter(`single-route-${useRental}@example.invalid`,`single-route-${useRental}`);const bookingId=useRental?person.booking._id:undefined;
  await rentalChat.postRentalMessage(ctx,{accountId:person.account._id,bookingId,sender:'system',text:'Fixture'});const thread=tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId);await db.patch(thread._id,{escalated:true});
  const jobsBefore=scheduled.length;const result=useRental?await chat.send.handler(ctx,{token:person.token,bookingId,text:'A new question',requestId:'single-route-rental-0001'}):await chat.recordGafferUserMessage.handler(ctx,{token:person.token,text:'A new question',requestId:'single-route-support-0001'});
  const alert=notifications().find(row=>row.eventKey===`renter-message:${result.messageId}`);assert.equal(alert?.telegramStatus,'queued');assert.equal(scheduled.slice(jobsBefore).filter(([,ref,args])=>ref==='ownerTelegram.deliver'&&args.notificationId===alert._id).length,1);assert.equal(scheduled.slice(jobsBefore).filter(([,ref])=>ref==='notify.renterChat').length,0,'No duplicate legacy Telegram delivery');
 }
 for(const key of transportKeys)transportBefore[key]===undefined?delete process.env[key]:process.env[key]=transportBefore[key];
 const topicRenter=newRenter('topic@example.invalid','topic');
 const topicQuestion=await ask(topicRenter,'Can you help with delivery and verification? My private code is 123456789.');
 await answer(topicRenter,topicQuestion,{answerComplete:true});const topicJob=tables.get('gaffer_alert_jobs').at(-1);now=topicJob.dueAt;
 await fireInquiry(topicJob);const topicAlert=notifications().find(row=>row.eventKey===`gaffer-handled:${topicJob.botMessageId}`);
 assert.match(topicAlert.body,/delivery and verification/i,'The resolved alert identifies the topics without claiming an outcome');
 assert.doesNotMatch(topicAlert.body,/123456789|private code/i,'The summary does not copy private message contents');
 assert.match(resolvedInquiryAlertBody('How does this work?'),/answered an enquiry/i,'Unclassified questions stay neutral');
 assert.match(resolvedInquiryAlertBody('Delivery, verification, payment and membership?'),/answered an enquiry/i,'Broad enquiries are not reduced to a misleading two-topic summary');
 assert.doesNotMatch(resolvedInquiryAlertBody('Where is collection?'),/delivery/i,'Collection alone does not imply delivery');
 for(const rentalScope of [false,true]){
  const person=newRenter(`provider-failure-${rentalScope}@example.invalid`,`provider-failure-${rentalScope}`),bookingId=rentalScope?person.booking._id:undefined;
  const fail=async(text)=>{const question=await chat.send.handler(ctx,{token:person.token,bookingId,text});const thread=tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId);assert.equal(await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,replyTo:question.messageId,generation:thread.gafferGeneration??0,text:'I could not finish the answer.',providerFailure:true}),true);return question;};
  const alerts=()=>notifications().filter(row=>row.accountId===person.account._id&&row.kind==='gaffer_provider_failure');
  await fail('First question');
  const failureThread=tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId);
  assert.equal(failureThread.notificationPromptMessageId,undefined,'An outage notice is not the first answer and cannot anchor an invite');
  assert.equal((await chat.myThread.handler(ctx,{token:person.token,bookingId})).some(message=>message.notificationPromptAnchor),false,'The initial outage notice never displays an invitation');
  assert.equal(alerts().length,0,'One provider failure does not alert the team');
  const second=await fail('Please try again');assert.equal(alerts().length,1,'A repeated provider failure alerts the correct conversation');assert.equal(alerts()[0].bookingId,bookingId);assert.equal(tables.get('chat_threads').find(row=>row.accountId===person.account._id&&row.bookingId===bookingId).escalated,false,'Provider failure does not hand off without a renter request');
  assert.equal(await load('convex/lib/adminPush.ts').gafferHandledStillCurrent(ctx,alerts()[0]),true,'An unresolved failure alert remains deliverable');
  const activeOutage = alerts()[0];
  assert.ok(await pushNotifications.currentAdminNotification(ctx,activeOutage),'An unresolved failure is visible in the admin inbox');
  await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,replyTo:second.messageId,generation:0,text:'I could not finish the answer.',providerFailure:true});await fail('Still waiting');assert.equal(alerts().length,1,'Retries and further failures do not spam alerts');
  if(rentalScope){
   await db.patch(failureThread._id,{notificationPromptMessageId:failureThread.gafferProviderFailureFirstMessageId});
   assert.equal((await chat.myThread.handler(ctx,{token:person.token,bookingId})).some(message=>message.notificationPromptAnchor),false,'Legacy outage anchors are hidden from the widget');
   assert.equal((await rentalInboxMessages.handler(ctx,{token:person.token,bookingId,paginationOpts:{numItems:10,cursor:null}})).notificationPromptMessageId,null,'The renter conversation also hides legacy outage anchors');
  }
  const success=await chat.send.handler(ctx,{token:person.token,bookingId,text:'Another question'});
  await chat._postBot.handler(ctx,{accountId:person.account._id,bookingId,replyTo:success.messageId,generation:0,text:'Here is the answer.'});
  const successfulAnswer=latest(person.account._id,bookingId);
  assert.equal(failureThread.notificationPromptMessageId,successfulAnswer._id,'The first real answer sets or repairs the invitation anchor');
  assert.deepEqual((await chat.myThread.handler(ctx,{token:person.token,bookingId})).filter(message=>message.notificationPromptAnchor).map(message=>message._id),[successfulAnswer._id]);
  assert.equal(await load('convex/lib/adminPush.ts').gafferHandledStillCurrent(ctx,alerts()[0]),false,'A queued alert cannot send after the answer succeeds');assert.equal(alerts()[0].read,true,'A resolved provider alert leaves the priority inbox');await fail('A later problem');await fail('Please retry the later problem');assert.equal(alerts().length,2,'A successful answer ends the failure episode');
  if (!rentalScope) {
   const unresolvedOutage=alerts()[1];
   await db.patch(failureThread._id,{updatedAt:now-91*24*60*60*1000});
   await load('convex/chatAttachments.ts').closeInactiveSupportThreads.handler(ctx,{});
   assert.equal(await pushNotifications.currentAdminNotification(ctx,unresolvedOutage),null,'A closed support conversation drops the old provider alert');
   now+=61_000;
   await fail('New question after reopening');
   assert.equal(failureThread.closedAt,undefined);
   assert.equal(await pushNotifications.currentAdminNotification(ctx,unresolvedOutage),null,'Reopening support does not revive its prior outage');
   await fail('Can you try my new question?');
   assert.equal(alerts().length,3,'A fresh reopened support conversation can still generate its own outage alert');
  }
 }
 for(const [name, worker] of [
  ['manager', managerNotifications],
  ['telegram', load('convex/ownerTelegram.ts')],
 ]) {
  const person=newRenter(`handoff-during-${name}@example.invalid`,`handoff-during-${name}`);
  for(const text of ['Can you help?','Can you try again?']){
   const question=await ask(person,text);
   await answer(person,question,{text:'I could not finish the answer.',providerFailure:true});
  }
  const outage=notifications().find(row=>row.kind==='gaffer_provider_failure'&&row.accountId===person.account._id);
  assert.ok(outage,'Two consecutive failures create an alert');
  await db.patch(outage._id,{[`${name}Status`]:'queued',[`${name}Attempts`]:0,[`${name}DueAt`]:now});
  const claim=await worker.claim.handler(ctx,{notificationId:outage._id});
  assert.ok(claim,`A current outage is claimed by ${name}`);
  assert.ok(await worker.beforeDelivery.handler(ctx,{notificationId:outage._id,generation:claim.generation}));
  const handoff=await chat.send.handler(ctx,{token:person.token,bookingId:person.booking._id,text:'Please connect me with a human.'});
  assert.equal(handoff.handledByHuman,true);
  assert.equal(await worker.beforeDelivery.handler(ctx,{notificationId:outage._id,generation:claim.generation}),null,`A claimed ${name} outage is dropped after a real human handoff`);
  assert.equal(await pushNotifications.currentAdminNotification(ctx,outage),null,'A real handoff leaves only the current reason for attention in the inbox');
  assert.ok(await db.get(outage._id),'The earlier failure remains on record');
  await chat.resumeGaffer.handler(ctx,{token:person.token,bookingId:person.booking._id});
  assert.equal(await pushNotifications.currentAdminNotification(ctx,outage),null,'Resuming Gaffer cannot revive the old outage');
  const firstRetry = await ask(person,'How do I collect my kit?');
  await answer(person,firstRetry,{text:'I could not finish the answer.',providerFailure:true});
  assert.equal(notifications().filter(row=>row.kind==='gaffer_provider_failure'&&row.accountId===person.account._id).length,1,'A resumed conversation starts with one fresh failure');
  const repeatedRetry = await ask(person,'Could you try that again?');
  await answer(person,repeatedRetry,{text:'I could not finish the answer.',providerFailure:true});
  const currentOutage = notifications().find(row=>row.kind==='gaffer_provider_failure'&&row.accountId===person.account._id&&row._id!==outage._id);
  assert.ok(currentOutage,'Two fresh failures after resume produce a new outage alert');
  const resumeAlert = notifications().find(row=>row.kind==='gaffer_resumed'&&row.accountId===person.account._id);
  assert.ok(await pushNotifications.currentAdminNotification(ctx,resumeAlert));
  if (name==='manager') {
   await db.patch(resumeAlert._id,{managerStatus:'queued',managerAttempts:0,managerDueAt:now});
  } else {
   await db.patch(resumeAlert._id,{telegramStatus:'queued',telegramAttempts:0,telegramDueAt:now});
  }
  const resumeClaim = await worker.claim.handler(ctx,{notificationId:resumeAlert._id});
  assert.ok(resumeClaim);
  await chat.send.handler(ctx,{token:person.token,bookingId:person.booking._id,text:'Please put me back in touch with a human.'});
  assert.equal(await worker.beforeDelivery.handler(ctx,{notificationId:resumeAlert._id,generation:resumeClaim.generation}),null,'A new team request stops the obsolete Gaffer resumed notification');
  await chat.resumeGaffer.handler(ctx,{token:person.token,bookingId:person.booking._id});
  assert.equal(await pushNotifications.currentAdminNotification(ctx,resumeAlert),null,'A later resume cannot revive an earlier resume notice');
 }
 const widgetAfterOutage=newRenter('widget-after-outage@example.invalid','widget-after-outage');
 const firstWidgetQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:widgetAfterOutage.token,text:'Can you help?',requestId:'widget-legacy-invite-0001'});
 const legacyWidgetThread=tables.get('chat_threads').find(row=>row.accountId===widgetAfterOutage.account._id&&!row.bookingId);
 await chat._postBot.handler(ctx,{accountId:widgetAfterOutage.account._id,replyTo:firstWidgetQuestion.messageId,generation:0,text:'I could not finish the answer.',providerFailure:true});
 await db.patch(legacyWidgetThread._id,{notificationPromptMessageId:legacyWidgetThread.gafferProviderFailureFirstMessageId});
 const retriedWidgetQuestion=await chat.recordGafferUserMessage.handler(ctx,{token:widgetAfterOutage.token,text:'Please try again.',requestId:'widget-legacy-invite-0002'});
 const genuineWidgetReply=await accountReply(widgetAfterOutage,retriedWidgetQuestion,'Here is the information you requested.');
 assert.equal(legacyWidgetThread.notificationPromptMessageId,genuineWidgetReply.messageId,'A verified streamed reply repairs an invite attached to an earlier provider outage');
 const ownerAfterOutage=newRenter('owner-after-outage@example.invalid','owner-after-outage');
 const ownerBookingId=ownerAfterOutage.booking._id;
 const initialOwnerThread=await chat.send.handler(ctx,{token:ownerAfterOutage.token,bookingId:ownerBookingId,text:'Can you help me?'});
 const legacyOwnerThread=tables.get('chat_threads').find(row=>row.accountId===ownerAfterOutage.account._id&&row.bookingId===ownerBookingId);
 await chat._postBot.handler(ctx,{accountId:ownerAfterOutage.account._id,bookingId:ownerBookingId,replyTo:initialOwnerThread.messageId,generation:0,text:'I could not finish the answer.',providerFailure:true});
 await db.patch(legacyOwnerThread._id,{notificationPromptMessageId:legacyOwnerThread.gafferProviderFailureFirstMessageId});
 await rentalChat.postRentalMessage(ctx,{accountId:ownerAfterOutage.account._id,bookingId:ownerBookingId,sender:'owner',text:'I can help with that.'});
 assert.equal(legacyOwnerThread.notificationPromptMessageId,latest(ownerAfterOutage.account._id,ownerBookingId)._id,'A real team answer also repairs the legacy outage marker');
 console.log('PASS Gaffer timing: resolved-answer team alerts, replay idempotency, due-time reply race, active-handoff suppression, explicit escalation, four-hour resume and failure recovery.');
}finally{Date.now=realNow;delete process.env.GAFFER_COMPLETION_PROOF_SECRET;}})().catch(error=>{console.error(error);process.exitCode=1});

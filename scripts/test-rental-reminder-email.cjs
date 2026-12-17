const assert=require("node:assert/strict"),h=require("./lib/rentalTestHarness.cjs");
const RealDate=Date;let now=RealDate.UTC(2030,0,1),mailResult={sent:true},storageSerial=0;
global.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]))}static now(){return now}};
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_ADMIN_CHAT_ID;
process.env.APP_URL="https://dbcinemarentals.com";
const mails=[],threads=new Map(),scheduled=[],stored=new Map();
const sendBusinessMailTracked=async message=>{mails.push(message);return mailResult};
h.setMock("./lib/mailer",{sendMail:async()=>true,sendBusinessMailTracked});
h.setMock("./mailer",{sendBusinessMailTracked});
const queue=h.load("convex/lib/rentalEmailQueue.ts");
const delivery=h.load("convex/rentalEmailDelivery.ts");
const worker=h.load("convex/rentalEmailMail.ts");
const notify=h.load("convex/notify.ts");
const feed=[];
const ctx={
 db:h.db,
 scheduler:{runAfter:async(ms,reference,args)=>{scheduled.push({ms,reference,args})}},
 storage:{store:async blob=>{const id=`_storage-${++storageSerial}`;stored.set(id,blob);return id},get:async id=>stored.get(id)??null,delete:async id=>stored.delete(id)},
 runQuery:async(reference,args)=>{
  if(reference==="bookings.remindersFeed")return feed;
  if(reference==="bookings.receiptContext"){
   const booking=await h.db.get(args.bookingId);if(!booking)return null;
   const account=booking.accountId?await h.db.get(booking.accountId):null;
   return {...booking,guestEmail:account?.email??(booking.accountId?null:booking.guestEmail)};
  }
  if(reference==="rentalEmailDelivery.ready")return delivery.ready.handler(ctx,args);
  if(reference==="rentalEmailDelivery.reminderEmailLines")return delivery.reminderEmailLines.handler(ctx,args);
  throw Error(`Unexpected query ${reference}`);
 },
 runMutation:async(reference,args)=>{
  if(reference==="rentalEmailDelivery.queueReminder")return delivery.queueReminder.handler(ctx,args);
  if(reference==="rentalEmailDelivery.reportReminderQueueFailure")return delivery.reportReminderQueueFailure.handler(ctx,args);
  if(reference==="rentalEmailDelivery.prepare")return delivery.prepare.handler(ctx,args);
  if(reference==="rentalEmailDelivery.finish")return delivery.finish.handler(ctx,args);
  if(reference==="rentalEmailDelivery.deferReviewIfNotDueForDelivery")return delivery.deferReviewIfNotDueForDelivery.handler(ctx,args);
  if(reference==="emailInbox.prepareRentalEmailThread"){
   const existing=threads.get(args.deliveryId);
   if(!existing)threads.set(args.deliveryId,{...args,attempts:0});
   threads.get(args.deliveryId).attempts++;
   return {ok:true,tracked:true,replyTo:`gaffer+${String(args.deliveryId).replace(/[^a-z0-9]/gi,"").slice(-24)}@resend.example.invalid`};
  }
  if(reference==="emailInbox.finishRentalEmailThread")return true;
  throw Error(`Unexpected mutation ${reference}`);
 },
 runAction:async(reference,args)=>{
  const [group,name]=reference.split(".");
  return ({notify})[group][name].handler(ctx,args);
 },
};

function addBooking({status="confirmed",start=Date.UTC(2030,0,2),end=Date.UTC(2030,0,3),idVerifyStatus="verified",remindedPickup=false,remindedReturn=false}={}){
 const account=h.put("accounts",{email:`renter-${feed.length}@example.invalid`,emailVerifiedAt:now,name:"Renter"});
 const booking=h.put("bookings",{
  accountId:account._id,guestEmail:account.email,status,idVerifyStatus,verificationProvider:"didit",idVerificationSource:"didit",idVerifiedAt:now-86400000,verificationChecks:{identity:"approved",selfie:"approved",address:"approved"},paidConfirmedAt:now-86400000,verificationExpiresAt:Date.UTC(2030,3,1),...(status==="active"?{pickedUpAt:start}:{}),
  fulfilment:"pickup",pickupTime:"10:30",returnTime:"18:00",remindedPickup,remindedReturn,
  lineItems:[{title:"Sony FX3 camera",start,end,pickupTime:"10:30",returnTime:"18:00",qty:1}],
 });
 feed.push({_id:booking._id,start,end,guestEmail:account.email,fulfilment:booking.fulfilment,pickupTime:booking.pickupTime,returnTime:booking.returnTime,remindedPickup,remindedReturn,summary:"Sony FX3 camera"});
 return booking;
}
function deliveryFor(booking,kind){return h.tables.get("rental_email_deliveries").filter(row=>row.bookingId===booking._id&&row.kind===kind).at(-1)}
async function send(deliveryRow){
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:deliveryRow._id}),true);
 const scheduledSend=scheduled.at(-1);
 assert.equal(scheduledSend.reference,"rentalEmailMail.deliver");
 await worker.deliver.handler(ctx,scheduledSend.args);
}

(async()=>{
 const pickup=addBooking();
 const returned=addBooking({status:"returned",start:Date.UTC(2029,11,31),end:Date.UTC(2030,0,1)});
 const unverified=addBooking({idVerifyStatus:"requires_input"});
 const returnDue=addBooking({status:"active",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});
 const expiredApproval=addBooking();expiredApproval.verificationExpiresAt=Date.UTC(2029,11,31);expiredApproval.idVerifiedAt=Date.UTC(2029,8,30);

 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:5,queued:2},"Only the verified upcoming pickup and active due return queue");
 assert.ok(deliveryFor(pickup,"pickup_reminder"));
 assert.ok(deliveryFor(returnDue,"return_reminder"));
 assert.equal(deliveryFor(returned,"return_reminder"),undefined,"A returned rental never gets a due-today return reminder");
 assert.equal(deliveryFor(unverified,"pickup_reminder"),undefined,"Unverified bookings do not get pickup reminders");
 const noShow=addBooking({status:"confirmed",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:noShow._id,kind:"return_reminder"})).queued,false,"a confirmed but uncollected rental cannot queue a return reminder");
 const noReceipt=addBooking({status:"active",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});delete noReceipt.pickedUpAt;
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:noReceipt._id,kind:"return_reminder"})).queued,false,"active status alone does not prove collection");
 const futureReceipt=addBooking({status:"active",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});futureReceipt.pickedUpAt=now+86400000;
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:futureReceipt._id,kind:"return_reminder"})).queued,false,"a future pickup timestamp cannot prove collection");
 feed.pop();
 const noApproval=addBooking({status:"active",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});noApproval.verificationChecks.address="rejected";
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:noApproval._id,kind:"return_reminder"})).queued,false,"active status cannot bypass Didit approval");
 const noPayment=addBooking();delete noPayment.paidConfirmedAt;
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:noPayment._id,kind:"pickup_reminder"})).queued,false,"verified status cannot bypass confirmed payment");
 const cancelledDecision=addBooking();cancelledDecision.cancellationDecision={kind:"no_refund"};
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:cancelledDecision._id,kind:"pickup_reminder"})).queued,false,"a cancellation decision suppresses pickup reminders");
 const revokedPickup=addBooking({status:"active",start:Date.UTC(2029,11,30),end:Date.UTC(2030,0,1)});
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:revokedPickup._id,kind:"return_reminder"})).queued,true);
 const revokedRow=deliveryFor(revokedPickup,"return_reminder");delete revokedPickup.pickedUpAt;
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:revokedRow._id}),false,"dispatch rechecks pickup evidence before sending");assert.equal(revokedRow.state,"skipped");
 const revokedApproval=addBooking();assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:revokedApproval._id,kind:"pickup_reminder"})).queued,true);
 const revokedApprovalRow=deliveryFor(revokedApproval,"pickup_reminder");revokedApproval.verificationChecks.selfie="rejected";
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:revokedApprovalRow._id}),false,"dispatch rechecks verification before sending");assert.equal(revokedApprovalRow.state,"skipped");
 const laterHandover=addBooking({status:'active'});laterHandover.pickedUpAt=now-86400000;
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:laterHandover._id,kind:'pickup_reminder'})).queued,true);
 const laterRow=deliveryFor(laterHandover,'pickup_reminder');laterHandover.idVerifiedAt=Date.UTC(2030,0,2,10,30)-90*86400000;
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:laterRow._id}),false,'a previously queued later-pickup email rechecks expiry at the next handover');assert.equal(laterRow.state,'skipped');
 feed.splice(feed.findIndex(row=>row._id===laterHandover._id),1);
 feed.splice(feed.findIndex(row=>row._id===noShow._id),1);feed.splice(feed.findIndex(row=>row._id===noReceipt._id),1);
 for(const rental of [noApproval,noPayment,cancelledDecision])feed.splice(feed.findIndex(row=>row._id===rental._id),1);
 feed.splice(feed.findIndex(row=>row._id===revokedPickup._id),1);
 feed.splice(feed.findIndex(row=>row._id===revokedApproval._id),1);
 assert.equal(deliveryFor(expiredApproval,"pickup_reminder"),undefined,"An expired verification cannot produce a pickup reminder for an upcoming rental");
 const initialQueueJobs=scheduled.filter(job=>job.reference==="rentalEmailDelivery.dispatchOne").length;
 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:5,queued:0},"Cron replay reuses the existing reminder delivery");
 assert.equal(scheduled.filter(job=>job.reference==="rentalEmailDelivery.dispatchOne").length,initialQueueJobs,"Idempotent cron replay does not schedule another delivery");

 await send(deliveryFor(pickup,"pickup_reminder"));
 assert.equal(pickup.remindedPickup,true,"Pickup reminder is marked only after provider acceptance");
 assert.equal(mails.length,1);
 assert.equal(mails[0].to,pickup.guestEmail);
 assert.equal(mails[0].subject,"Your DB Cinema pickup is tomorrow 🎬");
 assert.equal(mails[0].deliveryKey,deliveryFor(pickup,"pickup_reminder").key,"Provider idempotency key stays stable");
 assert.match(mails[0].html,/Sony FX3 camera/);
 pickup.lineItems[0].title='Sony FX3 camera | tags: video, mirrorless';
 const cleanTitleReminder=await notify.rentalReminderEmail.handler(ctx,{bookingId:pickup._id,kind:'pickup',deliveryKey:'test-clean-title',prepareOnly:true});
 assert.match(cleanTitleReminder.html,/Sony FX3 camera/);
 assert.doesNotMatch(cleanTitleReminder.html,/tags: video, mirrorless/i,'Reminder hides internal search tags');
 assert.equal(pickup.lineItems[0].title,'Sony FX3 camera | tags: video, mirrorless','Reminder rendering preserves the booking');
 pickup.lineItems[0].title='Sony FX3 camera';
 const originalPickupTime=pickup.lineItems[0].pickupTime;
 pickup.lineItems[0].pickupTime=undefined;
 const inheritedTime=await notify.rentalReminderEmail.handler(ctx,{bookingId:pickup._id,kind:'pickup',deliveryKey:'test-inherited',prepareOnly:true});
 assert.match(inheritedTime.html,/at 10:30/,'A legacy missing item time may inherit the rental time');
 pickup.lineItems[0].pickupTime=null;
 const unknownTime=await notify.rentalReminderEmail.handler(ctx,{bookingId:pickup._id,kind:'pickup',deliveryKey:'test-unknown',prepareOnly:true});
 assert.doesNotMatch(unknownTime.html,/at 10:30/,'An explicitly unknown pickup time must not be replaced by the rental-wide time');
 assert.notEqual(unknownTime.reminderSnapshot,inheritedTime.reminderSnapshot,'A changed item time invalidates a previously prepared reminder');
 pickup.lineItems[0].pickupTime=originalPickupTime;
 assert.match(mails[0].html,new RegExp(`/account\\?rental=${pickup._id}#chat`),"Reminder links to the renter's rental conversation");
 assert.ok(threads.has(deliveryFor(pickup,"pickup_reminder")._id),"Pickup email is saved in the rental's tracked email conversation");

 await send(deliveryFor(returnDue,"return_reminder"));
 assert.equal(returnDue.remindedReturn,true,"Return reminder is marked only after provider acceptance");
 assert.equal(mails.length,2);
 assert.equal(mails[1].to,returnDue.guestEmail);
 assert.match(mails[1].subject,/return is due today/i);
 assert.ok(threads.has(deliveryFor(returnDue,"return_reminder")._id),"Return email is saved in the rental's tracked email conversation");
 assert.match(mails[1].html,/may incur charges under your rental terms/i);
 const originalReturnTime=returnDue.lineItems[0].returnTime;
 returnDue.lineItems[0].returnTime=undefined;
 const inheritedReturn=await notify.rentalReminderEmail.handler(ctx,{bookingId:returnDue._id,kind:'return',deliveryKey:'test-inherited-return',prepareOnly:true});
 assert.match(inheritedReturn.html,/at 18:00/);
 returnDue.lineItems[0].returnTime=null;
 const unknownReturn=await notify.rentalReminderEmail.handler(ctx,{bookingId:returnDue._id,kind:'return',deliveryKey:'test-unknown-return',prepareOnly:true});
 assert.doesNotMatch(unknownReturn.html,/at 18:00/,'An explicitly unknown return time is not replaced by the rental-wide time');
 assert.notEqual(unknownReturn.reminderSnapshot,inheritedReturn.reminderSnapshot,'A changed return time invalidates prepared reminder content');
 returnDue.lineItems[0].returnTime=originalReturnTime;
 assert.doesNotMatch(mails[1].html,/are charged per extra day/i,"a reminder does not assert that a late fee is automatic");
 for(const [legs,event] of [["one_way","return"],["round_trip","courier collection"],[undefined,"return"]]){
  const savedFulfilment=returnDue.fulfilment,savedLegs=returnDue.deliveryLegs;returnDue.fulfilment="delivery";returnDue.deliveryLegs=legs;
  const payload=await notify.rentalReminderEmail.handler(ctx,{bookingId:returnDue._id,kind:"return",deliveryKey:`test-${event}`,prepareOnly:true});
  assert.match(payload.subject,new RegExp(`${event} is due today`));assert.match(payload.html,new RegExp(`rental ${event} is`));
  returnDue.fulfilment=savedFulfilment;returnDue.deliveryLegs=savedLegs;
 }
 pickup.fulfilment="delivery";const deliveryPickup=await notify.rentalReminderEmail.handler(ctx,{bookingId:pickup._id,kind:"pickup",deliveryKey:"test-delivery",prepareOnly:true});pickup.fulfilment="pickup";
 assert.match(deliveryPickup.subject,/delivery is tomorrow/);assert.match(deliveryPickup.html,/rental delivery is/);
 assert.equal(expiredApproval.remindedPickup,false,"expired verification does not mark a pickup reminder sent");

 const extended=addBooking({status:"active",start:Date.UTC(2029,11,31),end:Date.UTC(2030,0,1)});
 await notify.sendReminders.handler(ctx,{});
 const staleReturn=deliveryFor(extended,"return_reminder");assert.ok(staleReturn);
 extended.lineItems[0].end=Date.UTC(2030,0,2);feed.find(row=>row._id===extended._id).end=extended.lineItems[0].end;
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:staleReturn._id}),false,"A queued return reminder is suppressed after a schedule extension");
 assert.equal(staleReturn.state,"skipped");
 now=Date.UTC(2030,0,2);
 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:6,queued:1},"The new return date receives one reminder after the superseded notice is skipped");
 const replacementReturn=deliveryFor(extended,"return_reminder");
 assert.notEqual(replacementReturn._id,staleReturn._id);
 assert.equal(replacementReturn.sequence,2);
 assert.notEqual(replacementReturn.key,staleReturn.key,"A rescheduled reminder receives a distinct provider idempotency key");
 await send(replacementReturn);
 assert.equal(extended.remindedReturn,true,"The replacement return reminder marks the updated schedule only after send acceptance");
 assert.equal(mails.length,3);

 const exhausted=addBooking({status:"active",start:Date.UTC(2030,0,3),end:Date.UTC(2030,0,4)});
 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:7,queued:1});
 const failingDelivery=deliveryFor(exhausted,"pickup_reminder");
 assert.ok(failingDelivery);
 mailResult={sent:false,ambiguous:false};
 const firstMailIndex=mails.length;
 for(let attempt=1;attempt<=8;attempt++){
  now=Math.max(now,failingDelivery.dueAt);
  await send(failingDelivery);
  assert.equal(failingDelivery.attempts,attempt);
 }
 assert.equal(failingDelivery.state,"failed","Reminder retries stop at the durable outbox limit");
 assert.equal(exhausted.remindedPickup,false,"Failed reminder is never recorded as sent");
 assert.equal(new Set(mails.slice(firstMailIndex).map(message=>message.deliveryKey)).size,1,"Retries retain one provider idempotency key");
 assert.equal(threads.get(failingDelivery._id).attempts,8,"Retries reuse the single tracked email thread");
 assert.ok(h.tables.get("admin_notifications").some(row=>row.bookingId===exhausted._id&&row.kind==="email_failure"),"Exhausted reminder retries alert the team");
 const exhaustedAlert=h.tables.get("admin_notifications").find(row=>row.bookingId===exhausted._id&&row.kind==="email_failure");
 const staleReminderAlerts=h.load("convex/adminNotifications.ts"), staleReminderManager=h.load("convex/managerNotifications.ts");
 assert(await staleReminderAlerts.currentAdminNotification(ctx,exhaustedAlert),"Failed mail for the current schedule stays visible");
 await h.db.patch(exhaustedAlert._id,{managerStatus:"queued",managerDueAt:0});
 const claimedFailure=await staleReminderManager.claim.handler(ctx,{notificationId:exhaustedAlert._id});
 assert(claimedFailure);
 const exhaustedLines=exhausted.lineItems;
 await h.db.patch(exhausted._id,{lineItems:exhaustedLines.map(line=>({...line,pickupTime:"12:00"}))});
 assert.equal(await staleReminderAlerts.currentAdminNotification(ctx,exhaustedAlert),null,"Moving pickup on the same day retires the obsolete email failure");
 assert.equal(await staleReminderManager.beforeDelivery.handler(ctx,{notificationId:exhaustedAlert._id,generation:claimedFailure.generation}),null,"A changed pickup stops the already-claimed Manager report");
 await h.db.patch(exhausted._id,{lineItems:exhaustedLines});
 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:7,queued:0},"Exhausted delivery is not duplicated by another cron run");
 assert.equal(h.tables.get("rental_email_deliveries").filter(row=>row.bookingId===exhausted._id&&row.kind==="pickup_reminder").length,1);
 feed.length=0;now=Date.UTC(2030,6,1,23,30);
 const londonPickup=addBooking({start:Date.UTC(2030,6,3),end:Date.UTC(2030,6,4)});
 const londonReturn=addBooking({status:"active",start:Date.UTC(2030,5,30),end:Date.UTC(2030,6,2)});
 assert.deepEqual(await notify.sendReminders.handler(ctx,{}),{checked:2,queued:2},"Both cron and durable eligibility use the London calendar after UTC midnight differs in summer");
 assert.ok(deliveryFor(londonPickup,"pickup_reminder"));assert.ok(deliveryFor(londonReturn,"return_reminder"));
 now=Date.UTC(2030,7,1,12);
 const split=addBooking({status:"active",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,1)});
 split.lineItems.push({title:"Lens",listingId:"lens",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,2),pickupTime:"10:30",returnTime:"19:00",qty:1});
 const firstDay="2030-08-01",secondDay="2030-08-02";
 const first=await delivery.queueReminder.handler(ctx,{bookingId:split._id,kind:"return_reminder",reminderDay:firstDay});assert(first.queued);
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:split._id,kind:"return_reminder",reminderDay:firstDay})).queued,false,"replaying the same day does not queue twice");
 await send(h.docs.get(first.deliveryId));assert.match(mails.at(-1).html,/Sony FX3 camera/);assert.match(mails.at(-1).html,/the items below are due for return/);assert.doesNotMatch(mails.at(-1).html,/Lens/);
 now+=86400000;const secondDayResult=await delivery.queueReminder.handler(ctx,{bookingId:split._id,kind:"return_reminder",reminderDay:secondDay});assert(secondDayResult.queued,"a sent first-day notice does not suppress another day's return");
 await send(h.docs.get(secondDayResult.deliveryId));assert.match(mails.at(-1).html,/Lens/);assert.doesNotMatch(mails.at(-1).html,/Sony FX3 camera/);
 const rescheduled=addBooking({status:"active",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,2)});
 const stale=await delivery.queueReminder.handler(ctx,{bookingId:rescheduled._id,kind:"return_reminder",reminderDay:secondDay});rescheduled.lineItems[0].returnTime="20:00";
 assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:stale.deliveryId}),false,"changed same-day return time invalidates the queued email");
 const fresh=await delivery.queueReminder.handler(ctx,{bookingId:rescheduled._id,kind:"return_reminder",reminderDay:secondDay});assert(fresh.queued);assert.notEqual(fresh.deliveryId,stale.deliveryId);
 await send(h.docs.get(fresh.deliveryId));assert.match(mails.at(-1).html,/20:00/);
 const legacy=addBooking({status:"active",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,2),remindedReturn:true});
 assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:legacy._id,kind:"return_reminder",reminderDay:secondDay})).queued,false,"migration does not duplicate a legacy sent reminder");
 const legacyExtended=addBooking({status:"active",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,2),remindedReturn:true});
 h.put("rental_email_deliveries",{bookingId:legacyExtended._id,kind:"return_reminder",key:"legacy-return",sequence:1,state:"sent",createdAt:now-86400000,sentAt:now-86400000});
 assert((await delivery.queueReminder.handler(ctx,{bookingId:legacyExtended._id,kind:"return_reminder",reminderDay:secondDay})).queued,"a previous legacy reminder must not suppress the extended return date");
 const oldPrepared=addBooking({status:"active",start:Date.UTC(2030,6,30),end:Date.UTC(2030,7,2)});
 const oldPreparedRow=h.put("rental_email_deliveries",{bookingId:oldPrepared._id,kind:"return_reminder",key:"old-prepared",sequence:1,state:"sending",generation:1,attempts:1,createdAt:now,dueAt:now+60000,payloadStorageId:"old-payload",recipientEmail:oldPrepared.guestEmail});
 assert.equal(await delivery.ready.handler(ctx,{deliveryId:oldPreparedRow._id,generation:1}),null,"a legacy prepared payload with no snapshot fails closed");
 await worker.deliver.handler(ctx,{deliveryId:oldPreparedRow._id,generation:1});assert.equal(oldPreparedRow.state,"skipped");
 assert((await delivery.queueReminder.handler(ctx,{bookingId:oldPrepared._id,kind:"return_reminder",reminderDay:secondDay})).queued,"cron can replace a skipped legacy payload with a fresh fingerprinted notice");
 now=Date.UTC(2030,8,1,12);feed.length=0;
 const cronSplit=addBooking({status:"active",start:Date.UTC(2030,7,28),end:Date.UTC(2030,8,1)});
 cronSplit.lineItems.push({title:"Tripod",listingId:"tripod",start:Date.UTC(2030,7,28),end:Date.UTC(2030,8,2),pickupTime:"10:30",returnTime:"17:00",qty:1});
 feed[0].returnDays=["2030-09-01","2030-09-02"];
 assert.equal((await notify.sendReminders.handler(ctx,{})).queued,1,"cron queues an early split return, not just the latest return");
 const firstCron=deliveryFor(cronSplit,"return_reminder");await send(firstCron);
 assert.equal((await notify.sendReminders.handler(ctx,{})).queued,0,"cron replay preserves the per-day sent record");
 now+=86400000;assert.equal((await notify.sendReminders.handler(ctx,{})).queued,1,"cron queues the later return separately");
 const secondCron=deliveryFor(cronSplit,"return_reminder");assert.notEqual(firstCron.key,secondCron.key);await send(secondCron);assert.match(mails.at(-1).html,/Tripod/);
 now=Date.UTC(2030,9,1,12);
 const splitValidity=addBooking({status:'confirmed',start:Date.UTC(2030,9,2),end:Date.UTC(2030,9,3)});
 splitValidity.idVerifiedAt=Date.UTC(2030,9,3,12)-90*86400000;
 splitValidity.lineItems.push({...splitValidity.lineItems[0],listingId:'late-lens',title:'Late lens',start:Date.UTC(2030,9,4),end:Date.UTC(2030,9,5)});
 const earlyValidity=await delivery.queueReminder.handler(ctx,{bookingId:splitValidity._id,kind:'pickup_reminder',reminderDay:'2030-10-02'});assert(earlyValidity.queued,'an early valid pickup is not blocked by a later uncovered item');
 await send(h.docs.get(earlyValidity.deliveryId));assert.match(mails.at(-1).html,/Sony FX3/);assert.doesNotMatch(mails.at(-1).html,/Late lens/);
 now+=2*86400000;assert.equal((await delivery.queueReminder.handler(ctx,{bookingId:splitValidity._id,kind:'pickup_reminder',reminderDay:'2030-10-04'})).queued,false,'the later uncovered pickup remains blocked');now=Date.UTC(2030,9,1,12);
 const partial=addBooking({status:"active",start:Date.UTC(2030,9,2),end:Date.UTC(2030,9,3)});
 partial.lineItems=[{title:"Cameras",listingId:"camera",lineInstanceId:"camera-1",start:Date.UTC(2030,9,2),end:Date.UTC(2030,9,3),pickupTime:"10:00",returnTime:"18:00",qty:3},{title:"Lens",listingId:"lens",lineInstanceId:"lens-1",start:Date.UTC(2030,9,2),end:Date.UTC(2030,9,3),pickupTime:"10:00",returnTime:"18:00",qty:1}];
 h.put("rental_handover_receipts",{bookingId:partial._id,items:[{lineInstanceId:"camera-1",quantity:2}],createdAt:now});
 const partialPickup=await delivery.queueReminder.handler(ctx,{bookingId:partial._id,kind:"pickup_reminder",reminderDay:"2030-10-02"});assert(partialPickup.queued);
 await send(h.docs.get(partialPickup.deliveryId));assert.match(mails.at(-1).html,/1× Cameras/);assert.match(mails.at(-1).html,/1× Lens/);
 partial.pickedUpAt=now;now+=2*86400000;
 const partialReturn=await delivery.queueReminder.handler(ctx,{bookingId:partial._id,kind:"return_reminder",reminderDay:"2030-10-03"});assert(partialReturn.queued);
 const returnRow=h.docs.get(partialReturn.deliveryId);assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:returnRow._id}),true);
 const pendingSend=scheduled.at(-1);h.put("rental_handover_receipts",{bookingId:partial._id,items:[{lineInstanceId:"lens-1",quantity:1}],createdAt:now});
 const beforeChanged=mails.length;await worker.deliver.handler(ctx,pendingSend.args);assert.equal(mails.length,beforeChanged,"changed handover invalidates an email already dispatched for preparation");assert.equal(returnRow.state,"skipped");
 const updatedReturn=await delivery.queueReminder.handler(ctx,{bookingId:partial._id,kind:"return_reminder",reminderDay:"2030-10-03"});assert(updatedReturn.queued);await send(h.docs.get(updatedReturn.deliveryId));assert.match(mails.at(-1).html,/2× Cameras/);assert.match(mails.at(-1).html,/1× Lens/);
 const afterPrepare=addBooking({status:"active",start:Date.UTC(2030,8,30),end:Date.UTC(2030,9,3)});afterPrepare.lineItems[0].lineInstanceId="after-prepare";afterPrepare.lineItems[0].qty=2;
 h.put("rental_handover_receipts",{bookingId:afterPrepare._id,items:[{lineInstanceId:"after-prepare",quantity:1}],createdAt:now});
 const beforeStore=await delivery.queueReminder.handler(ctx,{bookingId:afterPrepare._id,kind:"return_reminder",reminderDay:"2030-10-03"});assert(beforeStore.queued);
 const originalStore=ctx.storage.store;ctx.storage.store=async blob=>{const id=await originalStore(blob);h.put("rental_handover_receipts",{bookingId:afterPrepare._id,items:[{lineInstanceId:"after-prepare",quantity:1}],createdAt:now});return id;};
 const beforeStoreSend=mails.length;await send(h.docs.get(beforeStore.deliveryId));ctx.storage.store=originalStore;assert.equal(mails.length,beforeStoreSend,"receipt changes during payload preparation cannot send stale quantities");assert.equal(h.docs.get(beforeStore.deliveryId).state,"skipped");
 const bad=addBooking({status:"active",start:Date.UTC(2030,8,30),end:Date.UTC(2030,9,3)});
 bad.lineItems[0].lineInstanceId="bad-history";
 h.put("rental_handover_receipts",{bookingId:bad._id,items:[{lineInstanceId:"unknown-gear",quantity:1}],createdAt:now});
 const following=addBooking({status:"active",start:Date.UTC(2030,8,30),end:Date.UTC(2030,9,3)});
 feed.splice(0,feed.length,...feed.slice(-2));
 const report=await notify.sendReminders.handler(ctx,{});
 assert.equal(report.queued,1,"a single corrupt handover history cannot stop other rentals' reminders");
 assert.equal(report.needsAttention,1);
 assert.equal(deliveryFor(bad,"return_reminder"),undefined);
 assert.ok(deliveryFor(following,"return_reminder"));
 await notify.sendReminders.handler(ctx,{});
 const reminderAlerts=h.tables.get("admin_notifications").filter(row=>row.bookingId===bad._id&&row.kind==="reminder_failure");
 assert.equal(reminderAlerts.length,1,"replaying the failed day reuses its staff alert");
 const {adminPushPresentation}=h.load("shared/adminNotificationPresentation.ts");
 assert.deepEqual(adminPushPresentation(reminderAlerts[0]),{notice:"reminder_email",title:"Return email reminder needs attention"},"The actual failed return email is distinct from a chat reminder failure");
 const notifications=h.load("convex/adminNotifications.ts");
 const manager=h.load("convex/managerNotifications.ts");
 const originalAlert=reminderAlerts[0];
 assert.equal((await notifications.currentAdminNotification(ctx,originalAlert))?._id,originalAlert._id,"The unresolved reminder is actionable");
 const unrelated=h.put("rental_email_deliveries",{bookingId:bad._id,kind:"return_reminder",reminderDay:"2030-10-04",state:"sent"});
 assert.equal((await notifications.currentAdminNotification(ctx,originalAlert))?._id,originalAlert._id,"A different day's receipt does not clear the alert");
 await h.db.delete(unrelated._id);
 const badReceipt=h.tables.get("rental_handover_receipts").find(row=>row.bookingId===bad._id);
 await h.db.patch(badReceipt._id,{items:[{lineInstanceId:"bad-history",quantity:1}]});
 await h.db.patch(originalAlert._id,{managerStatus:"queued",managerDueAt:0,managerAttempts:0});
 const claim=await manager.claim.handler(ctx,{notificationId:originalAlert._id});
 assert(claim,"Manager can claim an unresolved reminder alert");
 const recovered=await delivery.queueReminder.handler(ctx,{bookingId:bad._id,kind:"return_reminder",reminderDay:"2030-10-03"});
 assert(recovered.queued,"The corrected handover queues the same reminder");
 assert.equal(await notifications.currentAdminNotification(ctx,originalAlert),null);
 assert.equal(await manager.beforeDelivery.handler(ctx,{notificationId:originalAlert._id,generation:claim.generation}),null,"Manager suppresses a claimed alert after the exact reminder queues");
 assert(await h.db.get(originalAlert._id),"The audit entry remains recorded");
 await h.db.patch(recovered.deliveryId,{state:"skipped"});
 assert(await notifications.currentAdminNotification(ctx,originalAlert),"A skipped reminder does not masquerade as recovered");
 now+=86400000;
 assert.equal(await notifications.currentAdminNotification(ctx,originalAlert),null,"Yesterday’s reminder cannot keep today’s review queue open");
 console.log("PASS tracked pickup/return reminders: booking status gates, durable inbox thread, linked chat, duplicate cron replay, provider idempotency, bounded retries and failure alerting.");
})().catch(error=>{console.error(error);process.exitCode=1});

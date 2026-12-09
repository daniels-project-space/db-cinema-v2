const assert=require('node:assert/strict');
const{load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
const requests=load('convex/rentalRequests.ts'),operations=load('convex/rentalOperations.ts'),bookings=load('convex/bookings.ts');
process.env.ADMIN_TOKEN='receipt-owner';const jobs=[],ctx={db,scheduler:{runAfter:async(...a)=>jobs.push(a)},runQuery:async(ref,args)=>{if(String(ref).endsWith('rentalOperations.renterReschedulePreview'))return operations.renterReschedulePreview.handler(ctx,args);if(String(ref).endsWith('rentalOperations.previewReschedule'))return operations.previewReschedule.handler(ctx,args);throw Error('Unexpected query '+ref)}};
const a=put('accounts',{email:'request-receipts@example.invalid'}),other=put('accounts',{email:a.email}),v22Account=put('accounts',{email:'request-receipts-v22@example.invalid'});
put('sessions',{token:'renter',accountId:a._id,expiresAt:Date.now()+600000});
put('sessions',{token:'renter-v22',accountId:v22Account._id,expiresAt:Date.now()+600000});
const unit=put('inventory_units',{name:'Camera pool',quantityOwned:3});
const listing=put('listings',{title:'Camera',active:true,depositAmount:200,components:[{inventoryUnitId:unit._id,qty:1}]});
const start=Math.floor(Date.now()/86400000)*86400000+30*86400000,end=start+86400000;
const b=put('bookings',{accountId:a._id,guestEmail:a.email,status:'confirmed',lineItems:[{listingId:listing._id,title:listing.title,start,end,qty:1,lineTotal:80}],pickupTime:'10:00',returnTime:'18:00',total:100,subtotal:80,depositAmount:20,paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
put('reservations',{bookingId:b._id,listingId:listing._id,inventoryUnitId:unit._id,start,end,qty:1,source:'site',status:'confirmed'});
async function create(kind,requestId,proposedStart){
  const token='renter', bookingId=b._id, detail='Please arrange the agreed customer rental change.';
  let displayedDatePreview;
  if (kind==='dates') {
    const preview=await operations.renterReschedulePreview.handler(ctx,{token,bookingId,start:proposedStart,reason:detail});
    assert.equal(preview.ok,true,'The fixture confirms the proposed dates before submitting the request');
    displayedDatePreview={end:preview.end,snapshot:preview.controlsSnapshot};
  }
  await requests.submit.handler(ctx,{
    token,bookingId,requestId,kind,detail,
    ...(kind==='cancel'?{displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-10-v10'}:{}),
    ...(proposedStart===undefined?{}:{proposedStart,displayedDatePreview}),
  });
  return tables.get('rental_change_requests').at(-1);
}
(async()=>{
const request=await create('dates','date-request-receipt-0001',start+7*86400000);
const args={token:process.env.ADMIN_TOKEN,bookingId:b._id,changeRequestId:request._id,start:start+7*86400000,reason:'Agreed date change from this customer request.',expectedSnapshot:request.requestedSnapshot};
await assert.rejects(operations.reschedule.handler(ctx,args),/approved request/);
await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id,id:request._id,decision:'approved',note:'We agree to arrange the new dates subject to stock confirmation.'});
args.expectedSnapshot=request.requestedSnapshot;
const foreignRequest=put('rental_change_requests',{bookingId:b._id,accountId:other._id,kind:'dates',status:'approved'});
await assert.rejects(operations.reschedule.handler(ctx,{...args,changeRequestId:foreignRequest._id}),/approved request/);
await db.patch(foreignRequest._id,{status:'declined'});
await assert.rejects(create('cancel','cancel-request-receipt-0001'),/already awaiting the team/,'A second request stays blocked while the approved date change still needs its stock checked and applied.');
await assert.rejects(operations.reschedule.handler(ctx,{...args,token:'renter'}),/unauthorized/);
const conflict=put('reservations',{listingId:listing._id,inventoryUnitId:unit._id,start:args.start,end:end+7*86400000,qty:3,source:'hygglo',status:'confirmed'});
await assert.rejects(operations.reschedule.handler(ctx,args),/already reserved/);
assert.equal(request.execution,undefined);assert.equal(b.lineItems[0].start,start);
await db.delete(conflict._id);
await operations.reschedule.handler(ctx,args);
assert.equal(b.lineItems[0].start,args.start);assert.equal(b.lineItems[0].end,end+7*86400000);assert.equal(b.total,100);
const reserved=tables.get('reservations').filter(r=>r.bookingId===b._id&&r.status==='confirmed');assert.equal(reserved.length,1);assert.equal(reserved[0].start,args.start);assert.equal(reserved[0].end,end+7*86400000);
assert.equal(request.execution.status,'applied');assert.equal(request.execution.operation,'reschedule');assert(request.execution.appliedAt);
const cancelRequest=await create('cancel','cancel-request-receipt-0001');
const legacyCancelMessage=tables.get('messages').find(message=>message._id===cancelRequest.messageId);
assert.match(legacyCancelMessage.text,/Full refund under the accepted terms/,'Legacy requests communicate the accepted outcome without inventing a settlement choice');
assert.doesNotMatch(legacyCancelMessage.text,/Renter chose|seven London calendar days|48 hours/,'Legacy terms do not claim a choice or use a newer policy window');
await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id,id:cancelRequest._id,decision:'approved',note:'Cancellation is agreed under the accepted terms.'});
await assert.rejects(operations.reschedule.handler(ctx,{...args,changeRequestId:cancelRequest._id}),/approved request/);
const reply=tables.get('messages').find(message=>message.meta?.changeRequestId===request._id);assert.equal(reply.accountId,a._id);
const visible=(await requests.list.handler(ctx,{token:'renter',bookingId:b._id,paginationOpts:{numItems:30,cursor:null}})).page.find(r=>r._id===request._id);
assert.equal(visible.execution.status,'applied');assert(!('operationKey'in visible.execution));
const count={messages:tables.get('messages').length,reservations:tables.get('reservations').length,jobs:jobs.length};
await operations.reschedule.handler(ctx,args);
assert.deepEqual({messages:tables.get('messages').length,reservations:tables.get('reservations').length,jobs:jobs.length},count,'Lost-response retry cannot send notifications or recreate reservations');
await db.patch(b._id,{status:'active'});
await operations.reschedule.handler(ctx,args);assert.equal(b.lineItems[0].start,args.start,'Retry after pickup returns the original receipt without moving live inventory');
await assert.rejects(operations.reschedule.handler(ctx,{...args,start:args.start+86400000}),/operation has changed/);
await assert.rejects(operations.reschedule.handler(ctx,{...args,reason:'Different agreement text.'}),/operation has changed/);
await db.patch(b._id,{status:'confirmed'});
await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:a._id,changeRequestId:request._id}),/approved request/);
const actualNow=Date.now;
try {
 Date.now=()=>args.start-2*86400000;
 const savedAtRequest=await bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:a._id,changeRequestId:cancelRequest._id,expectedCancellationKind:'full_refund'});
 assert.equal(savedAtRequest.kind,'full_refund','Team delay cannot downgrade the terms captured when the renter requested cancellation');
 assert.equal(cancelRequest.execution.status,'processing');
} finally { Date.now=actualNow; }
await bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:a._id,changeRequestId:cancelRequest._id,expectedCancellationKind:'full_refund'});
assert.equal(cancelRequest.execution.status,'processing');
await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:a._id,changeRequestId:cancelRequest._id,expectedCancellationKind:'store_credit'}),/eligibility changed/);
const second=put('rental_change_requests',{bookingId:b._id,accountId:a._id,kind:'cancel',status:'approved'});
await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:a._id,changeRequestId:second._id}),/Another cancellation request/);
await assert.rejects(bookings._finalizeCancellation.handler(ctx,{bookingId:b._id,accountId:a._id,mode:'none',refundAmount:0,creditAmount:0,currency:'GBP'}),/not been prepared/);
assert.equal(cancelRequest.execution.status,'processing');assert.equal(b.status,'confirmed');
const originalNow=Date.now,now=originalNow(),todayParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
const todayValue=kind=>Number(todayParts.find(part=>part.type===kind).value),futureStart=Date.UTC(todayValue('year'),todayValue('month')-1,todayValue('day')+10,15),cancelBooking=put('bookings',{accountId:a._id,guestEmail:a.email,status:'confirmed',lineItems:[{listingId:listing._id,title:listing.title,start:futureStart,end:futureStart+86400000,qty:1,lineTotal:80}],total:100,subtotal:80,depositAmount:20,pickupTime:'15:00',agreementDocs:[{kind:'cancellation',version:'2026-11-v21'}],paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
const timingRequest=await requests.submit.handler(ctx,{token:'renter',bookingId:cancelBooking._id,requestId:'cancel-timing-request-0001',kind:'cancel',detail:'Please cancel under my accepted terms.',displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-11-v21',cancellationChoice:'credit'}),timingRow=tables.get('rental_change_requests').find(row=>row.requestId==='cancel-timing-request-0001');
assert.equal(timingRow.cancellationKindAtRequest,'full_refund');
const timingMessage=tables.get('messages').find(row=>row._id===timingRequest.messageId);
assert.match(timingMessage.text,/More than seven London calendar days before the earliest equipment start/,'v21 chat copy uses the seven-day start-date clock');
assert.match(timingMessage.text,/Renter chose 100% account credit/);
assert.doesNotMatch(timingMessage.text,/before pickup/,'v21 chat copy does not conflate earliest-start and pickup timing');
await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:cancelBooking._id,id:timingRow._id,decision:'approved',note:'Approved under the renter’s chosen settlement.'});
try {
 Date.now=()=>futureStart-7*86400000;
 const currentKind=require('./lib/rentalTestHarness.cjs').load('src/lib/cancellationPolicy.ts').bookingCancelKind(cancelBooking,Date.now());
 assert.equal(currentKind,'store_credit','current terms move into the credit-only window while staff review is pending');
 const saved=await bookings.prepareCancellation.handler(ctx,{bookingId:cancelBooking._id,expectedAccountId:a._id,changeRequestId:timingRow._id,expectedCancellationKind:'full_refund',customerChoice:'credit'});
 assert.equal(saved.kind,'full_refund','the renter’s eligibility is fixed at the recorded request time, not reduced by team review delay');
 assert.equal(saved.customerChoice,'credit','the selected account-credit settlement reaches the cancellation operation');
 assert.equal(timingRow.execution.status,'processing');
} finally { Date.now=originalNow; }
const futureStartV22=Date.UTC(todayValue('year'),todayValue('month')-1,todayValue('day')+10,15),cancelBookingV22=put('bookings',{accountId:v22Account._id,guestEmail:v22Account.email,status:'confirmed',lineItems:[{listingId:listing._id,title:listing.title,start:futureStartV22,end:futureStartV22+86400000,qty:1,lineTotal:80}],total:100,subtotal:80,depositAmount:20,pickupTime:'15:00',agreementDocs:[{kind:'cancellation',version:'2026-11-v22'}],paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
const v22RequestId='cancel-v22-receipt-0001';
await assert.rejects(requests.submit.handler(ctx,{token:'renter-v22',bookingId:cancelBookingV22._id,requestId:v22RequestId,kind:'cancel',detail:'Please cancel under my accepted rental terms.',displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-11-v22'}),/Choose a full refund or 100% account credit/);
await requests.submit.handler(ctx,{token:'renter-v22',bookingId:cancelBookingV22._id,requestId:v22RequestId,kind:'cancel',detail:'Please cancel under my accepted rental terms.',displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-11-v22',cancellationChoice:'credit'});
const v22Request=tables.get('rental_change_requests').find(row=>row.requestId===v22RequestId);
assert.equal(v22Request.cancellationTermsVersion,'2026-11-v22');assert.equal(v22Request.cancellationKindAtRequest,'full_refund');assert.equal(v22Request.cancellationChoice,'credit');
const v22Message=tables.get('messages').find(row=>row._id===v22Request.messageId);
assert.match(v22Message.text,/More than seven London calendar days before the earliest equipment start/,'v22 chat copy retains the v21 cancellation clock');
assert.doesNotMatch(v22Message.text,/before pickup/);
await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:cancelBookingV22._id,id:v22Request._id,decision:'approved',note:'Approved under the renter’s selected settlement.'});
try {
 Date.now=()=>futureStartV22-5*86400000;
 assert.equal(require('./lib/rentalTestHarness.cjs').load('src/lib/cancellationPolicy.ts').bookingCancelKind(cancelBookingV22,Date.now()),'store_credit','At processing time, v22 is within its credit-only window');
 const prepared=await bookings.prepareCancellation.handler(ctx,{bookingId:cancelBookingV22._id,expectedAccountId:v22Account._id,changeRequestId:v22Request._id,expectedCancellationKind:'full_refund',customerChoice:'credit'});
 assert.equal(prepared.kind,'full_refund','The saved v22 request-time eligibility survives team review delay');
 assert.equal(prepared.customerChoice,'credit','The selected v22 settlement remains attached to the prepared cancellation');
 assert.equal(v22Request.execution.status,'processing');
} finally { Date.now=originalNow; }
const boundaryPickup=Date.UTC(2030,0,10,15), boundaryOwners=[
  {name:'v31-exact-48h',version:'2026-11-v31',minutes:48*60,expected:'no_refund'},
  {name:'v31-just-over-48h',version:'2026-11-v31',minutes:48*60+1,expected:'store_credit'},
  {name:'v33-exact-48h',version:'2026-11-v33',minutes:48*60,expected:'store_credit'},
  {name:'v33-just-over-48h',version:'2026-11-v33',minutes:48*60+1,expected:'store_credit'},
  {name:'v33-just-under-48h',version:'2026-11-v33',minutes:48*60-1,expected:'no_refund'},
  {name:'v33-exact-seven-days',version:'2026-11-v33',minutes:7*24*60,expected:'full_refund'},
  {name:'v34-exact-48h',version:'2026-11-v34',minutes:48*60,expected:'no_refund'},
  {name:'v34-just-over-48h',version:'2026-11-v34',minutes:48*60+1,expected:'store_credit'},
  {name:'v34-just-under-48h',version:'2026-11-v34',minutes:48*60-1,expected:'no_refund'},
  {name:'v34-exact-seven-days',version:'2026-11-v34',minutes:7*24*60,expected:'full_refund'},
];
for(const boundary of boundaryOwners){
 const owner=put('accounts',{email:`cancellation-${boundary.name}@example.invalid`}),token=`cancellation-${boundary.name}-session`;
 put('sessions',{token,accountId:owner._id,expiresAt:boundaryPickup+600000});
 const boundaryBooking=put('bookings',{accountId:owner._id,guestEmail:owner.email,status:'confirmed',lineItems:[{listingId:listing._id,title:listing.title,start:boundaryPickup,end:boundaryPickup+86400000,qty:1,lineTotal:80,pickupTime:'15:00'}],total:100,subtotal:80,depositAmount:20,pickupTime:'15:00',agreementDocs:[{kind:'cancellation',version:boundary.version}],paidConfirmedAt:boundaryPickup-30*86400000,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:boundaryPickup-30*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
 const requestId=`cancel-${boundary.name}-request-0001`,actualNow=Date.now;
 try {
  Date.now=()=>boundaryPickup-boundary.minutes*60000;
  await requests.submit.handler(ctx,{token,bookingId:boundaryBooking._id,requestId,kind:'cancel',detail:'Please cancel under the accepted rental terms.',displayedCancellationKind:boundary.expected,displayedCancellationVersion:boundary.version,...(boundary.expected==='full_refund'?{cancellationChoice:'credit'}:{})});
  const request=tables.get('rental_change_requests').find(row=>row.requestId===requestId);
  assert.equal(request.cancellationKindAtRequest,boundary.expected,`${boundary.name} classification is captured in the renter request`);
  assert.equal(request.cancellationTermsVersion,boundary.version,'The submitted cancellation remains bound to its accepted immutable terms version');
  const messageCopy=tables.get('messages').find(message=>message._id===request.messageId).text;
  const expectedMessage=boundary.expected==='full_refund'
    ? /Seven or more London calendar days.*Renter chose 100% account credit/
    : boundary.expected==='no_refund'
      ? boundary.version==='2026-11-v31'||boundary.version==='2026-11-v34'?/48 hours or less.*No rental refund and no account credit/:/Less than 48 hours.*No rental refund and no account credit/
      : boundary.version==='2026-11-v31'||boundary.version==='2026-11-v34'?/More than 48 hours.*Account credit only/:/At least 48 hours.*Account credit only/;
  assert.match(messageCopy,expectedMessage,`${boundary.name} renter communication matches the accepted boundary`);
  await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:boundaryBooking._id,id:request._id,decision:'approved',note:'Approved under the cancellation terms accepted for this rental.'});
  const prepared=await bookings.prepareCancellation.handler(ctx,{bookingId:boundaryBooking._id,expectedAccountId:owner._id,changeRequestId:request._id,expectedCancellationKind:boundary.expected,...(boundary.expected==='full_refund'?{customerChoice:'credit'}:{})});
  assert.equal(prepared.kind,boundary.expected,`${boundary.name} settlement cannot drift between renter request and admin application`);
  assert.equal(request.execution.status,'processing','Approval only prepares the guarded settlement; it does not perform payment-provider work');
 } finally { Date.now=actualNow; }
}
const incompleteTimingOwner=put('accounts',{email:'incomplete-cancellation-time@example.invalid'});
put('sessions',{token:'incomplete-cancellation-time',accountId:incompleteTimingOwner._id,expiresAt:Date.now()+600000});
const incompleteTiming=put('bookings',{accountId:incompleteTimingOwner._id,guestEmail:incompleteTimingOwner.email,status:'confirmed',lineItems:[{listingId:listing._id,title:listing.title,start:futureStart,end:futureStart+86400000,qty:1,lineTotal:80}],total:100,subtotal:80,agreementDocs:[{kind:'cancellation',version:'2026-11-v34'}],paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
const incompleteContext=await requests.context.handler(ctx,{token:'incomplete-cancellation-time',bookingId:incompleteTiming._id});
assert.equal(incompleteContext.cancellationKind,null,'The rental controls remain accessible without presenting a guessed cancellation option');
await assert.rejects(requests.submit.handler(ctx,{token:'incomplete-cancellation-time',bookingId:incompleteTiming._id,requestId:'incomplete-time-cancel-request',kind:'cancel',detail:'Please cancel my rental.'}),/payment and Didit verification are complete|scheduled pickup time/,'Renter requests fail closed when the pickup time cannot establish verification or cancellation eligibility');
await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:incompleteTiming._id,expectedAccountId:incompleteTimingOwner._id}),/scheduled pickup time/,'Direct cancellation preparation must enforce the same timing check');
const stale=put('rental_change_requests',{bookingId:incompleteTiming._id,accountId:incompleteTimingOwner._id,kind:'cancel',status:'approved',createdAt:Date.now(),cancellationKindAtRequest:'no_refund',cancellationTermsVersion:'2026-11-v34'});
await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:incompleteTiming._id,expectedAccountId:incompleteTimingOwner._id,changeRequestId:stale._id}),/scheduled pickup time/,'An old approved request cannot bypass timing validation');
assert.equal(incompleteTiming.cancellationDecision,undefined,'No financial decision is prepared when timing is missing');
console.log('PASS actual request execution: approval/account/type fences, stock failure remains unapplied, atomic date receipt and real chat linkage, lost-response/no-inventory-change replay after pickup, changed-payload rejection, cancellation binding and no completion without settlement job. Controlled database; no provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});

const assert = require('node:assert/strict');
const {load,db,put} = require('./lib/rentalTestHarness.cjs');
const notifications = load('convex/adminNotifications.ts');
const accountAdmin = load('convex/accountAdmin.ts');
const bookings = load('convex/bookings.ts');
const managerNotifications = load('convex/managerNotifications.ts');
const ownerTelegram = load('convex/ownerTelegram.ts');
const {visibleAdminAlertCount,categoryAlertGroups} = load('shared/adminNotificationPresentation.ts');
const previous = process.env.ADMIN_TOKEN;
process.env.ADMIN_TOKEN = 'pagination-admin';
const ctx = {db};
function runSinglePageQuery(handler,args) {
  let paginateCalls=0;
  const wrap=builder=>new Proxy(builder,{get(target,key){
    const value=Reflect.get(target,key,target);
    if(key==='paginate')return(...queryArgs)=>{paginateCalls++;assert(paginateCalls<=1,'Convex allows only one paginated query per query function');return value.apply(target,queryArgs)};
    if(typeof value==='function')return(...methodArgs)=>wrap(value.apply(target,methodArgs));
    return value;
  }});
  const guardedDb=new Proxy(db,{get(target,key){
    if(key==='query')return(...queryArgs)=>wrap(target.query(...queryArgs));
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?value.bind(target):value;
  }});
  return handler({db:guardedDb},args);
}
(async () => {
  const critical = put('admin_notifications',{eventKey:'critical',kind:'verification_failure',title:'Verification needs review',body:'Review the case',createdAt:1,read:false});
  for(let index=0;index<30;index++) put('admin_notifications',{eventKey:`message-${index}`,kind:'renter_message',title:'New rental message',body:'New message',bookingId:'booking-fixture',createdAt:index+2,read:false});
  const first=await runSinglePageQuery(notifications.unreadPage.handler,{token:'pagination-admin',paginationOpts:{numItems:30,cursor:null}});
  assert.equal(first.page.length,30);assert.equal(first.isDone,false);assert.equal(visibleAdminAlertCount(first.page),1,'Thirty messages from the same conversation form one loaded group');
  const dashboardBooking=put('bookings',{status:'pending_verification',checkoutLocalStockStatus:'capacity_conflict',verificationConfirmationIssue:'inventory_unavailable'});
  const dashboardCheckoutStock=put('admin_notifications',{kind:'checkout_failure',eventKey:`checkout-local-stock-review:${dashboardBooking._id}`,bookingId:dashboardBooking._id,title:'Paid rental needs stock review',createdAt:32,read:false});
  const dashboardVerificationStock=put('admin_notifications',{kind:'verification_failure',eventKey:`verification-stock-review:${dashboardBooking._id}`,bookingId:dashboardBooking._id,title:'Paid booking needs stock review',createdAt:33,read:false});
  const dashboard=await runSinglePageQuery(notifications.latest.handler,{token:'pagination-admin'});
  assert.deepEqual(dashboard.filter(alert=>alert.kind!=='renter_message').map(alert=>alert._id),[dashboardCheckoutStock._id,critical._id],'Dashboard shows one stock incident and retains the older actionable verification alert');
  assert.deepEqual(dashboard.find(alert=>alert._id===dashboardCheckoutStock._id).rentalControlTarget,{bookingId:dashboardBooking._id,action:'stock-review'});
  assert.equal((await db.get(dashboardVerificationStock._id)).read,false,'Dashboard grouping leaves the underlying notification unread');
  for(const row of [dashboardCheckoutStock,dashboardVerificationStock])await db.patch(row._id,{read:true});
  const priority=await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});assert(priority.some(row=>row._id===critical._id),'An older verification alert is surfaced independently of the recent message page');
  const requestAccount = put('accounts', {email:'request-notice@example.test'});
  const now = Date.now(), day = 86_400_000, start = (Math.floor(now / day) + 10) * day;
  const lineItems = ['Camera','Lens'].map(title => {
    const unit = put('inventory_units',{name:title,active:true,quantityOwned:1,replacementCost:500});
    const listing = put('listings',{title,active:true,depositAmount:500,components:[{inventoryUnitId:unit._id,qty:1}]});
    return {listingId:listing._id,inventoryUnitId:unit._id,title,start,end:start+2*day,qty:1,pickupTime:'10:00',returnTime:'18:00',lineTotal:50};
  });
  const requestBooking = put('bookings', {
    accountId:requestAccount._id,guestEmail:requestAccount.email,status:'confirmed',paidConfirmedAt:now-1000,stripePaymentIntentId:'pi_fixture',
    verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:now-1000,
    verificationExpiresAt:now+90*day,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},
    fulfilment:'delivery',deliveryLegs:'one_way',pickupTime:'10:00',returnTime:'18:00',total:100,lineItems,
  });
  for(const item of lineItems) put('reservations',{bookingId:requestBooking._id,source:'site',status:'confirmed',...item});
  put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:now,cursor:JSON.stringify({checkedAt:now})});
  const requestMessage = put('messages', {accountId:requestAccount._id,bookingId:requestBooking._id,sender:'renter',text:'Please review my refund',meta:{type:'rental_change_request',kind:'refund'}});
  const request = put('rental_change_requests', {accountId:requestAccount._id,bookingId:requestBooking._id,messageId:requestMessage._id,kind:'refund',status:'pending'});
  const requestAlert = put('admin_notifications', {kind:'renter_message',eventKey:`renter-message:${requestMessage._id}`,bookingId:requestBooking._id,accountId:requestAccount._id,title:'Rental request · Refund review',body:'Review the request in chat.',createdAt:0,read:false});
  for (const [handler,args] of [[notifications.priorityUnread.handler,{}],[notifications.latest.handler,{operational:true}]]) {
    const queue = await runSinglePageQuery(handler,{token:'pagination-admin',...args});
    assert.deepEqual(queue.filter(row=>row.kind==='renter_message').map(row=>row._id),[requestAlert._id],'Pending requests remain visible after a burst of ordinary chat');
    assert.equal(queue.find(row=>row._id===requestAlert._id).requestMessageId,requestMessage._id,'Only the current request chat message becomes the review destination');
  }
  const missingRequestMessage = put('messages', {accountId:requestAccount._id,bookingId:requestBooking._id,sender:'renter',text:'Unlinked request',meta:{type:'rental_change_request',kind:'refund'}});
  const missingRequestAlert = put('admin_notifications', {...requestAlert,_id:undefined,eventKey:`renter-message:${missingRequestMessage._id}`});
  assert(!(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).some(row=>row._id===missingRequestAlert._id),'A request without a matching server record cannot open a chat target');
  await db.delete(missingRequestAlert._id);
  await db.patch(request._id,{status:'declined'});
  assert(!(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).some(row=>row._id===requestAlert._id),'Decided requests leave the priority queue even when the alert was not opened');
  await db.patch(requestAlert._id,{read:true});
  const requestedStart=start+day, requestedEnd=requestedStart+2*day;
  const date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const datePreview=await load('convex/rentalOperations.ts').previewReschedule.handler(ctx,{
    token:'pagination-admin',bookingId:requestBooking._id,start:requestedStart,reason:'Can we move the shoot one day?',
  });
  assert(datePreview.ok,datePreview.reason);
  const scenarios = [
    {kind:'dates',label:'Date change',details:{detail:'Can we move the shoot one day?',requestedStart,requestedEnd,requestedSnapshot:datePreview.controlsSnapshot},expected:`Requested dates: ${date.formatRange(requestedStart,requestedEnd)}.`},
    {kind:'delivery',label:'Delivery quote',details:{requestedDeliveryLegs:'collection_only'},expected:/^Courier collection requested\./},
    {kind:'cancel',label:'Cancellation',details:{cancellationChoice:'credit'},expected:/^The renter selected account credit\.$/},
    {kind:'items',label:'Kit change',details:{requestedItems:{lineIndexes:[0,1],selections:lineItems.map((item,originalIndex)=>({...item,originalIndex}))}},expected:/^Change requested for 2 listings\.$/},
  ];
  for (const {kind,label,details,expected} of scenarios) {
    const message = put('messages',{accountId:requestAccount._id,bookingId:requestBooking._id,sender:'renter',text:'Sensitive details stay in chat.',meta:{type:'rental_change_request',kind}});
    put('rental_change_requests',{accountId:requestAccount._id,bookingId:requestBooking._id,messageId:message._id,kind,status:'pending',...details});
    const alert = put('admin_notifications',{kind:'renter_message',eventKey:`renter-message:${message._id}`,bookingId:requestBooking._id,accountId:requestAccount._id,title:`Rental request · ${label}`,body:'Check in chat.',createdAt:0,read:false});
    const oldCollectionFlag=process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
    if(kind==='delivery')process.env.RENTAL_COLLECTION_REQUEST_ENABLED='true';
    try {
      const presented = (await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).find(row=>row._id===alert._id);
      assert(presented,`The current ${kind} request appears in the review queue`);
      if(typeof expected==='string')assert.equal(presented.body,expected);
      else assert.match(presented.body,expected,`The ${kind} alert explains what the renter requested without copying their private message`);
    } finally {
      if(oldCollectionFlag===undefined)delete process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
      else process.env.RENTAL_COLLECTION_REQUEST_ENABLED=oldCollectionFlag;
    }
    await db.patch(alert._id,{read:true});
  }
  const combinedFirst=[...new Map([...priority,...first.page].map(alert=>[alert._id,alert])).values()];assert.equal(combinedFirst.length,31,'The first view includes the older priority alert alongside recent messages');
  assert.deepEqual(await notifications.priorityUnread.handler(ctx,{token:'renter'}),[],'Priority alerts also require an admin session');
  const denied=await notifications.unreadPage.handler(ctx,{token:'renter',paginationOpts:{numItems:30,cursor:null}});assert.deepEqual(denied.page,[],'Renters cannot read admin alerts');
  await assert.rejects(notifications.unreadPage.handler(ctx,{token:'pagination-admin',paginationOpts:{numItems:31,cursor:null}}),/page size/);
  const newer=put('admin_notifications',{eventKey:'newer',kind:'renter_message',title:'New rental message',body:'New message',bookingId:'another-booking',createdAt:100,read:false});
  const second=await runSinglePageQuery(notifications.unreadPage.handler,{token:'pagination-admin',paginationOpts:{numItems:30,cursor:first.continueCursor}});
  assert(second.page.some(row=>row._id===critical._id),'Older important alerts remain reachable after a message burst');
  assert(!second.page.some(row=>row._id===newer._id),'Newer concurrent alerts do not leak into an older cursor page');
  const combined=[...first.page,...second.page];assert.equal(new Set(combined.map(row=>row._id)).size,combined.length,'Cursor pages do not duplicate records');
  assert.equal(categoryAlertGroups(combined,'Messages').length,1,'The same conversation remains one group across pages');
  await notifications.acknowledge.handler(ctx,{token:'pagination-admin',id:first.page[0]._id});
  assert.equal((await db.get(critical._id)).read,false,'Acknowledging a shown record does not mark older unseen alerts read');
  assert.equal((await db.get(newer._id)).read,false,'A concurrent new notification remains unread');
  for(let index=0;index<5;index++)put('admin_notifications',{eventKey:`urgent-${index}`,kind:'verification_failure',title:'Verification needs review',body:'Review',createdAt:index+200,read:false});
  const bounded=await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});assert.equal(bounded.filter(alert=>alert.kind==='verification_failure').length,3,'Priority retrieval remains bounded per category');
  for(const kind of ['email_failure','reminder_failure','membership_checkout_failure'])put('admin_notifications',{eventKey:`priority-${kind}`,kind,title:'Action needed',body:'Review',createdAt:1,read:false});
  const actionable=await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});for(const kind of ['email_failure','reminder_failure','membership_checkout_failure'])assert(actionable.some(alert=>alert.kind===kind),`${kind} remains visible after a message burst`);
  assert(actionable.length<=39,'Priority reads remain bounded to three alerts across thirteen kinds');

  const resolvedStockBooking=put('bookings',{status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified'});
  const resolvedStock=put('admin_notifications',{eventKey:`verification-stock-review:${resolvedStockBooking._id}`,kind:'verification_failure',bookingId:resolvedStockBooking._id,title:'Paid booking needs stock review',body:'Old stock warning',createdAt:100001,read:false});
  const activeStockBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'inventory_unavailable'});
  const activeStock=put('admin_notifications',{eventKey:`verification-stock-review:${activeStockBooking._id}`,kind:'verification_failure',bookingId:activeStockBooking._id,title:'Paid booking needs stock review',body:'Current stock warning',createdAt:100002,read:false});
  const resolvedConfirmationBooking=put('bookings',{status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified'});
  const resolvedConfirmation=put('admin_notifications',{eventKey:`paid-confirmation-failed:${resolvedConfirmationBooking._id}`,kind:'verification_failure',bookingId:resolvedConfirmationBooking._id,title:'Paid booking confirmation needs attention',body:'Old confirmation warning',createdAt:100003,read:false});
  const activeConfirmationBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'provider_confirmation_failed'});
  const activeConfirmation=put('admin_notifications',{eventKey:`paid-confirmation-failed:${activeConfirmationBooking._id}`,kind:'verification_failure',bookingId:activeConfirmationBooking._id,title:'Paid booking confirmation needs attention',body:'Current confirmation warning',createdAt:100004,read:false});
  const changedConfirmationBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'inventory_unavailable'});
  const changedConfirmation=put('admin_notifications',{eventKey:`paid-confirmation-failed:${changedConfirmationBooking._id}`,kind:'verification_failure',bookingId:changedConfirmationBooking._id,title:'Paid booking confirmation needs attention',body:'Previous confirmation issue',createdAt:100005,read:false});
  const currentBookingReviews=await notifications.latest.handler(ctx,{token:'pagination-admin'});
  const currentBookingReviewIds=new Set(currentBookingReviews.map(row=>row._id));
  assert.equal(currentBookingReviewIds.has(resolvedStock._id),false,'A paid stock alert disappears after the booking is confirmed');
  assert.equal(currentBookingReviewIds.has(resolvedConfirmation._id),false,'A paid confirmation alert disappears after the booking is confirmed');
  assert.equal(currentBookingReviewIds.has(activeStock._id),true,'An unresolved stock issue remains visible');
  assert.equal(currentBookingReviewIds.has(activeConfirmation._id),true,'An unresolved Didit confirmation failure remains visible');
  const changedAlert=currentBookingReviews.find(row=>row._id===changedConfirmation._id);
  assert.equal(changedAlert?.title,'Paid booking availability needs attention','A repeated confirmation event displays the current booking issue, not its superseded title');
  assert.equal(changedAlert?.body,'Payment is recorded and Didit approved verification, but stock needs review before confirmation. Open this rental; it remains unconfirmed.','The alert summary follows the current booking issue');
  assert.equal((await db.get(resolvedConfirmation._id)).read,false,'Suppressing a resolved alert preserves its unread audit record');

  const invoiceReview=put('membership_invoice_reviews',{accountId:'member-a',subscriptionId:'sub_123',invoiceId:'in_123',state:'review',generation:2});
  const invoiceAlert=put('admin_notifications',{eventKey:'membership_invoice_review:in_123:2',kind:'membership_invoice_review',accountId:'member-a',title:'Subscription credit needs review',body:'Review credit',createdAt:100005,read:false});
  const oldInvoiceAlert=put('admin_notifications',{eventKey:'membership_invoice_review:in_123:1',kind:'membership_invoice_review',accountId:'member-a',title:'Subscription credit needs review',body:'Old review',createdAt:100004,read:false});
  const otherOwnerAlert=put('admin_notifications',{eventKey:'membership_invoice_review:in_123:2',kind:'membership_invoice_review',accountId:'member-b',title:'Subscription credit needs review',body:'Wrong owner',createdAt:100004,read:false});
  assert.equal((await notifications.currentAdminNotification(ctx,invoiceAlert))?._id,invoiceAlert._id,'Current subscription invoice review remains visible');
  assert.equal(await notifications.currentAdminNotification(ctx,oldInvoiceAlert),null,'A previous review generation is no longer actionable');
  for (let index = 0; index < 3; index++) put('admin_notifications', {
    eventKey: `membership_invoice_review:in_123:${index + 3}`, kind: 'membership_invoice_review',
    accountId: 'member-a', title: 'Subscription credit needs review', body: 'Superseded review',
    createdAt: 100020 + index, read: false,
  });
  const invoicePriority = await runSinglePageQuery(notifications.priorityUnread.handler, {token:'pagination-admin'});
  assert(invoicePriority.some(row => row._id === invoiceAlert._id), 'Newer stale membership invoice alerts cannot hide the current review');
  assert.equal(await notifications.currentAdminNotification(ctx,otherOwnerAlert),null,'A review for a different account is never presented');
  await db.patch(invoiceReview._id,{state:'resolved'});
  assert.equal(await notifications.currentAdminNotification(ctx,invoiceAlert),null,'Resolved subscription credit reviews leave the inbox and push queue');
  assert.equal((await db.get(invoiceAlert._id)).read,false,'Suppressing a resolved review preserves its audit record');

  const mailThread=put('email_threads',{bookingId:activeStockBooking._id,email:'renter@example.invalid'});
  const trackedMail=put('email_messages',{bookingId:activeStockBooking._id,threadId:mailThread._id,providerId:'rental-context:rental-invoice:exchange_123',direction:'out',state:'uncertain',sender:'info@dbcinemarentals.com',recipient:mailThread.email,subject:'Confidential renter details'});
  const mailAlert=put('admin_notifications',{eventKey:`rental-context-email-review:${trackedMail._id}`,kind:'email_failure',bookingId:activeStockBooking._id,emailThreadId:mailThread._id,title:'Rental email needs checking',body:'Generic old copy',createdAt:100021,read:false});
  const visibleMailAlert = await notifications.currentAdminNotification(ctx,mailAlert);
  assert.equal(visibleMailAlert?.title,'Rental invoice email delivery unconfirmed','existing email alerts explain which message failed to confirm');
  assert.doesNotMatch(visibleMailAlert?.title??'',/Confidential renter/);
  await db.patch(trackedMail._id,{state:'sent'});
  assert.equal(await notifications.currentAdminNotification(ctx,mailAlert),null,'once delivery is reconciled, the bell and workers hide the old review');
  assert.equal((await db.get(mailAlert._id)).read,false);

  const activeBlockedAccount=put('accounts',{email:'blocked-current@example.invalid',blockedAt:1700000000000,restrictionClass:'account_restricted'});
  const blockedBooking=put('bookings',{accountId:activeBlockedAccount._id,status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'required'});
  const activeAccountReview=put('admin_notifications',{eventKey:`booking-account-review:${blockedBooking._id}:${activeBlockedAccount.blockedAt}`,kind:'verification_failure',accountId:activeBlockedAccount._id,bookingId:blockedBooking._id,title:'Rental needs account review',body:'Current account restriction',createdAt:100006,read:false});
  const staleAccountReview=put('admin_notifications',{eventKey:`booking-account-review:${blockedBooking._id}:1699999999999`,kind:'verification_failure',accountId:activeBlockedAccount._id,bookingId:blockedBooking._id,title:'Rental needs account review',body:'Old account restriction',createdAt:100007,read:false});

  const activeTimingBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'provider_confirmation_failed'});
  const activeTimingReview=put('admin_notifications',{eventKey:`paid-verification-timing-review:${activeTimingBooking._id}`,kind:'verification_failure',bookingId:activeTimingBooking._id,title:'Paid booking needs verification timing review',body:'Current timing problem',createdAt:100008,read:false});
  const staleTimingBooking=put('bookings',{status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified'});
  const staleTimingReview=put('admin_notifications',{eventKey:`paid-verification-timing-review:${staleTimingBooking._id}`,kind:'verification_failure',bookingId:staleTimingBooking._id,title:'Paid booking needs verification timing review',body:'Resolved timing problem',createdAt:100009,read:false});

  const activeDateBooking=put('bookings',{status:'pending_verification',verificationConfirmationIssue:'rental_window_expired',lineItems:[{start:'2026-12-10'}]});
  const activeDateReview=put('admin_notifications',{eventKey:`verification-date-review:${activeDateBooking._id}:2026-12-10`,kind:'verification_failure',bookingId:activeDateBooking._id,title:'Paid rental dates need an update',body:'Current date problem',createdAt:100010,read:false});
  const staleDateReview=put('admin_notifications',{eventKey:`verification-date-review:${activeDateBooking._id}:2026-12-09`,kind:'verification_failure',bookingId:activeDateBooking._id,title:'Paid rental dates need an update',body:'Date changed after warning',createdAt:100011,read:false});

  const activeExposureBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'renter_exposure_review'});
  const activeExposureReview=put('admin_notifications',{eventKey:`paid-renter-exposure-review:${activeExposureBooking._id}`,kind:'verification_failure',bookingId:activeExposureBooking._id,title:'Paid rental needs an insurance capacity review',body:'Current exposure issue',createdAt:100012,read:false});
  const staleExposureBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified'});
  const staleExposureReview=put('admin_notifications',{eventKey:`paid-renter-exposure-review:${staleExposureBooking._id}`,kind:'verification_failure',bookingId:staleExposureBooking._id,title:'Paid rental needs an insurance capacity review',body:'Resolved exposure issue',createdAt:100013,read:false});

  const activeCreditBooking=put('bookings',{status:'pending_verification',verificationConfirmationIssue:'credit_reconciliation'});
  const activeCreditReview=put('admin_notifications',{eventKey:`checkout-credit-review:${activeCreditBooking._id}`,kind:'checkout_failure',bookingId:activeCreditBooking._id,title:'Paid booking needs credit review',body:'Current credit issue',createdAt:100014,read:false});
  const staleCreditBooking=put('bookings',{status:'confirmed'});
  const staleCreditReview=put('admin_notifications',{eventKey:`checkout-credit-review:${staleCreditBooking._id}`,kind:'checkout_failure',bookingId:staleCreditBooking._id,title:'Paid booking needs credit review',body:'Resolved credit issue',createdAt:100015,read:false});

  const activeDiditStatusBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'didit-current',diditEventId:'event-rejected',idVerifyStatus:'rejected'});
  const activeDiditRejected=put('admin_notifications',{eventKey:`didit-status:${activeDiditStatusBooking._id}:didit-current:event-rejected`,kind:'verification_failure',bookingId:activeDiditStatusBooking._id,title:'Didit verification not approved',body:'Current rejection',createdAt:100016,read:false});
  const staleDiditRejected=put('admin_notifications',{eventKey:`didit-status:${activeDiditStatusBooking._id}:didit-old:event-rejected`,kind:'verification_failure',bookingId:activeDiditStatusBooking._id,title:'Didit verification not approved',body:'Old rejection from another session',createdAt:100017,read:false});
  const currentDiditApprovalBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'didit-approved',diditEventId:'event-approved',idVerifyStatus:'verified'});
  const currentDiditApproval=put('admin_notifications',{eventKey:`didit-status:${currentDiditApprovalBooking._id}:didit-approved:event-approved`,kind:'verification_update',bookingId:currentDiditApprovalBooking._id,title:'Didit verification approved',body:'Current approval',createdAt:100018,read:false});
  const recoveredDiditBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'didit-recovered',diditEventId:'event-approved',idVerifyStatus:'verified'});
  const recoveredDiditRejection=put('admin_notifications',{eventKey:`didit-status:${recoveredDiditBooking._id}:didit-recovered:event-rejected`,kind:'verification_failure',bookingId:recoveredDiditBooking._id,title:'Didit verification not approved',body:'Rejected then approved in this same session',createdAt:100018,read:false});

  const reviewAccount=put('accounts',{email:'manual-review@example.invalid'});
  const activeDiditReviewBooking=put('bookings',{accountId:reviewAccount._id,verificationNote:'Current provider review',status:'pending_verification',verificationProvider:'didit',diditSessionId:'review-current',diditEventId:'event-review-current',idVerifyStatus:'manual_review',diditProviderStatus:'In Review',_creationTime:1000});
  const activeDiditReview=put('admin_notifications',{eventKey:`didit-review:${activeDiditReviewBooking._id}:event-review-current`,kind:'verification_failure',bookingId:activeDiditReviewBooking._id,accountId:reviewAccount._id,title:'Didit review needed',body:'Current provider review',createdAt:100018,read:false});
  const mismatchDiditReviewBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'review-mismatch',diditEventId:'event-review-mismatch',idVerifyStatus:'manual_review',diditProviderStatus:'Approved'});
  const mismatchDiditReview=put('admin_notifications',{eventKey:`didit-review:${mismatchDiditReviewBooking._id}:event-review-mismatch`,kind:'verification_failure',bookingId:mismatchDiditReviewBooking._id,title:'Verification needs review',body:'Provider and site status disagree',createdAt:100018,read:false});
  const staleDiditReview=put('admin_notifications',{eventKey:`didit-review:${activeDiditReviewBooking._id}:event-review-old`,kind:'verification_failure',bookingId:activeDiditReviewBooking._id,accountId:reviewAccount._id,title:'Didit review needed',body:'Old review event',createdAt:100018,read:false});
  const resolvedDiditReviewBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'review-resolved',diditEventId:'event-review-resolved',idVerifyStatus:'verified'});
  const resolvedDiditReview=put('admin_notifications',{eventKey:`didit-review:${resolvedDiditReviewBooking._id}:event-review-resolved`,kind:'verification_failure',bookingId:resolvedDiditReviewBooking._id,title:'Didit review needed',body:'Old review after approval',createdAt:100018,read:false});
  const closedDiditReviewBooking=put('bookings',{status:'cancelled',verificationProvider:'didit',diditSessionId:'review-closed',diditEventId:'event-review-closed',idVerifyStatus:'manual_review',diditProviderStatus:'In Review'});
  const closedDiditReview=put('admin_notifications',{eventKey:`didit-review:${closedDiditReviewBooking._id}:event-review-closed`,kind:'verification_failure',bookingId:closedDiditReviewBooking._id,title:'Didit review needed',body:'Old review after cancellation',createdAt:100018,read:false});
  const visibleDiditReview=await notifications.currentAdminNotification(ctx,activeDiditReview);
  assert.equal(visibleDiditReview?._id,activeDiditReview._id,'An unresolved Didit manual review remains actionable');
  assert.deepEqual([visibleDiditReview?.title,visibleDiditReview?.body],['Didit review needed','Current provider review'],'A current review keeps its specific title and provider detail');
  assert.equal((await notifications.currentAdminNotification(ctx,mismatchDiditReview))?._id,mismatchDiditReview._id,'A current provider/site status discrepancy remains visible for review');
  assert.equal(await notifications.currentAdminNotification(ctx,staleDiditReview),null,'An older review event is hidden after Didit advances to a newer event');
  assert.equal(await notifications.currentAdminNotification(ctx,resolvedDiditReview),null,'A Didit review alert is suppressed once verification is approved');
  assert.equal(await notifications.currentAdminNotification(ctx,closedDiditReview),null,'A Didit review alert is suppressed once its rental is closed');
  const shownReview=(await notifications.priorityUnread.handler(ctx,{token:'pagination-admin'})).find(row=>row._id===activeDiditReview._id);
  assert.deepEqual(shownReview.accountControlTarget,{accountId:reviewAccount._id,email:reviewAccount.email,bookingId:activeDiditReviewBooking._id,controlId:'verification'});
  const otherReviewAccount=put('accounts',{email:'other-manual-review@example.invalid'});
  await db.patch(activeDiditReview._id,{accountId:otherReviewAccount._id});
  const staleOwner=(await notifications.priorityUnread.handler(ctx,{token:'pagination-admin'})).find(row=>row._id===activeDiditReview._id);
  assert.equal(staleOwner,undefined,'An alert for a previous owner is removed from the actionable inbox');
  await db.patch(activeDiditReview._id,{accountId:reviewAccount._id});
  for(let index=0;index<22;index++)put('bookings',{...activeDiditReviewBooking,_id:undefined,_creationTime:2000+index});
  const reviewArgs={token:'pagination-admin',accountId:reviewAccount._id};
  const standardReviews=await accountAdmin.verificationReviews.handler(ctx,reviewArgs);
  assert.equal(standardReviews.items.some(row=>row.id===activeDiditReviewBooking._id),false);
  const alertReviews=await accountAdmin.verificationReviews.handler(ctx,{...reviewArgs,requestedBookingId:activeDiditReviewBooking._id});
  assert.equal(alertReviews.items[0].id,activeDiditReviewBooking._id,'An older exact alert remains selectable even when more than 20 cases are open');
  assert.equal(alertReviews.items.length,20);
  const foreign=await accountAdmin.verificationReviews.handler(ctx,{...reviewArgs,accountId:otherReviewAccount._id,requestedBookingId:activeDiditReviewBooking._id});
  assert.equal(foreign.items.length,0,'A linked alert cannot pin another account’s case');

  const activeProcessingBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'processing-current',idVerifyStatus:'processing'});
  const activeProcessingFailure=put('admin_notifications',{eventKey:`didit-processing-failed:${activeProcessingBooking._id}:processing-current:20600`,kind:'verification_failure',bookingId:activeProcessingBooking._id,title:'Verification update needs attention',body:'Current processing failure',createdAt:100019,read:false});
  const staleProcessingFailure=put('admin_notifications',{eventKey:`didit-processing-failed:${activeProcessingBooking._id}:processing-old:20600`,kind:'verification_failure',bookingId:activeProcessingBooking._id,title:'Verification update needs attention',body:'Old processing failure',createdAt:100020,read:false});
  const recoveredProcessingBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'processing-recovered',idVerifyStatus:'verified',diditDecisionAt:Date.now(),idVerifiedAt:Date.now()});
  const recoveredProcessingFailure=put('admin_notifications',{eventKey:`didit-processing-failed:${recoveredProcessingBooking._id}:processing-recovered:20600`,kind:'verification_failure',bookingId:recoveredProcessingBooking._id,title:'Verification update needs attention',body:'Processing issue resolved by approval',createdAt:100020,read:false});
  const updatedProcessingBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'processing-updated',idVerifyStatus:'processing',verificationUpdatedAt:100030});
  const updatedProcessingFailure=put('admin_notifications',{eventKey:`didit-processing-failed:${updatedProcessingBooking._id}:processing-updated:20600`,kind:'verification_failure',bookingId:updatedProcessingBooking._id,title:'Verification update needs attention',body:'Superseded by a newer provider update',createdAt:100020,read:false});

  const casePersonKey='c'.repeat(64);
  const caseBookingAccount=put('accounts',{email:'case-renter@example.invalid'});
  const activeCaseBooking=put('bookings',{accountId:caseBookingAccount._id,status:'confirmed',checkoutPaidAt:1,verificationProvider:'didit',diditSessionId:'case-session',idVerifyStatus:'verified',idVerificationSource:'didit',renterPersonKey:casePersonKey,idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const caseOrigin=put('bookings',{accountId:put('accounts',{email:'case-origin@example.invalid'})._id});
  const caseRecord=put('rental_damage_cases',{bookingId:caseOrigin._id,openedAt:1,status:'open'});
  const caseLink=put('rental_case_identity_links',{caseId:caseRecord._id,bookingId:caseOrigin._id,personKey:casePersonKey,verifiedAt:1,source:'didit',createdAt:1});
  const caseMatchKey=`case-identity-match:v3:${activeCaseBooking._id}:${caseLink._id}:3`;
  put('rental_case_identity_match_states',{bookingId:activeCaseBooking._id,linkId:caseLink._id,active:true,generation:3,eventKey:caseMatchKey,updatedAt:1});
  const activeCaseMatch=put('admin_notifications',{eventKey:caseMatchKey,kind:'identity_match',bookingId:activeCaseBooking._id,title:'Possible match to a rental case',body:'Current case match',createdAt:100021,read:false});
  await db.patch(activeCaseBooking._id,{cancellationDecision:{}});
  assert.equal(await notifications.currentAdminNotification(ctx,activeCaseMatch),null,"A closing rental does not carry an actionable past-case match");
  await db.patch(activeCaseBooking._id,{cancellationDecision:undefined});
  const inactiveCaseLink=put('rental_case_identity_links',{caseId:caseRecord._id,bookingId:'case-origin-booking',personKey:'d'.repeat(64),verifiedAt:1,source:'didit',createdAt:1});
  const inactiveCaseKey=`case-identity-match:v3:${activeCaseBooking._id}:${inactiveCaseLink._id}:1`;
  put('rental_case_identity_match_states',{bookingId:activeCaseBooking._id,linkId:inactiveCaseLink._id,active:false,generation:1,eventKey:inactiveCaseKey,updatedAt:1});
  const staleCaseMatch=put('admin_notifications',{eventKey:inactiveCaseKey,kind:'identity_match',bookingId:activeCaseBooking._id,title:'Possible match to a rental case',body:'Inactive case match',createdAt:100022,read:false});
  const activeCaseJob=put('rental_case_identity_scans',{bookingId:activeCaseBooking._id,personKey:casePersonKey,state:'attention',generation:4,attempts:5,dueAt:1,createdAt:1,updatedAt:1});
  const activeCaseFailure=put('admin_notifications',{eventKey:`case-identity-check-failed:${activeCaseJob._id}:4`,kind:'identity_match',title:'Case identity check needs attention',body:'Current case scan failure',createdAt:100023,read:false});
  const staleCaseFailure=put('admin_notifications',{eventKey:`case-identity-check-failed:${activeCaseJob._id}:3`,kind:'identity_match',title:'Case identity check needs attention',body:'Old case scan failure',createdAt:100024,read:false});
  put('rental_case_identity_backfill',{key:'v1',generation:5,attentionAt:1,updatedAt:1});
  const activeCaseBackfillFailure=put('admin_notifications',{eventKey:'case-identity-backfill-failed:v1:5',kind:'identity_match',title:'Case history check needs attention',body:'Current backfill failure',createdAt:100025,read:false});
  const staleCaseBackfillFailure=put('admin_notifications',{eventKey:'case-identity-backfill-failed:v1:4',kind:'identity_match',title:'Case history check needs attention',body:'Old backfill failure',createdAt:100026,read:false});

  const sourceChangedAccount=put('accounts',{email:'case-source-changed@example.invalid'});
  const sourceChangedBooking=put('bookings',{accountId:sourceChangedAccount._id,status:'confirmed',checkoutPaidAt:1,verificationProvider:'didit',diditSessionId:'source-changed-session',idVerifyStatus:'verified',idVerificationSource:'didit',renterPersonKey:'f'.repeat(64),idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const sourceChangedCase=put('rental_damage_cases',{bookingId:sourceChangedBooking._id,accountId:sourceChangedAccount._id,status:'open',openedAt:1,itemKey:'camera',title:'Camera',details:'Open case'});
  const sourceChangedLink=put('rental_case_identity_links',{caseId:sourceChangedCase._id,bookingId:sourceChangedBooking._id,personKey:'e'.repeat(64),verifiedAt:1,source:'didit',createdAt:1});
  const sourceChangedNotice=put('admin_notifications',{eventKey:`case-identity-source-changed:${sourceChangedCase._id}`,kind:'identity_match',bookingId:sourceChangedBooking._id,title:'Case identity needs review',body:'The verified identity linked to this case changed.',createdAt:100027,read:false});
  assert((await notifications.priorityUnread.handler(ctx,{token:'pagination-admin'})).some(alert=>alert._id===sourceChangedNotice._id),'A verified identity change linked to an open case remains a real review alert');
  await db.patch(sourceChangedBooking._id,{renterPersonKey:sourceChangedLink.personKey});
  assert(!(await notifications.priorityUnread.handler(ctx,{token:'pagination-admin'})).some(alert=>alert._id===sourceChangedNotice._id),'The old identity-change alert disappears when the current verified identity matches the archived case identity');
  assert.equal((await db.get(sourceChangedNotice._id)).read,false,'Suppressing a resolved identity alert preserves its unread audit record');

  const currentOperational=await notifications.latest.handler(ctx,{token:'pagination-admin'});
  const operationalIds=new Set(currentOperational.map(row=>row._id));
  for(const current of [activeAccountReview,activeTimingReview,activeDateReview,activeExposureReview,activeCreditReview,activeDiditRejected,currentDiditApproval,activeProcessingFailure,activeCaseMatch,activeCaseFailure,activeCaseBackfillFailure])
    assert(operationalIds.has(current._id),`${current.eventKey} remains visible while its source condition is current`);
  for(const stale of [staleAccountReview,staleTimingReview,staleDateReview,staleExposureReview,staleCreditReview,staleDiditRejected,recoveredDiditRejection,staleProcessingFailure,recoveredProcessingFailure,updatedProcessingFailure,staleCaseMatch,staleCaseFailure,staleCaseBackfillFailure])
    assert(!operationalIds.has(stale._id),`${stale.eventKey} is hidden after its source condition changed`);
  assert.equal((await db.get(staleDiditRejected._id)).read,false,'A stale Didit decision remains in the unread audit history');
  assert.equal((await db.get(staleCaseFailure._id)).read,false,'A stale case scan failure remains in the unread audit history');

  const backlogBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'attention',rmv2Revision:220,rmv2DeliveredRevision:70,rmv2SyncAttempts:12,rmv2SyncIncidentGeneration:220});
  for(let index=0;index<31;index++)put('admin_notifications',{eventKey:`rental-manager-sync:${backlogBooking._id}:219:retrying`,kind:'checkout_failure',bookingId:backlogBooking._id,title:'Old Rental Manager alert',body:'Superseded incident',createdAt:5000+index,read:false});
  const backlogCurrent=put('admin_notifications',{eventKey:`rental-manager-sync:${backlogBooking._id}:220:attention`,kind:'checkout_failure',bookingId:backlogBooking._id,title:'Rental Manager sync needs attention',body:'Current incident',createdAt:4999,read:false});
  const latestAfterStaleBacklog=(await runSinglePageQuery(notifications.latest.handler,{token:'pagination-admin'})).filter(alert=>alert.bookingId===backlogBooking._id);
  assert.deepEqual(latestAfterStaleBacklog.map(alert=>alert._id),[backlogCurrent._id],'Current Rental Manager alert remains visible when more than 30 superseded unread rows precede it');
  const priorityAfterStaleBacklog=(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).filter(alert=>alert.bookingId===backlogBooking._id);
  assert.deepEqual(priorityAfterStaleBacklog.map(alert=>alert._id),[backlogCurrent._id],'Priority Rental Manager alert scans past stale generations instead of letting them hide the current action');
  const stuckRental=put('bookings',{status:'confirmed',rmv2SyncStatus:'attention',rmv2Revision:108,rmv2DeliveredRevision:70,rmv2SyncAttempts:57,rmv2SyncIncidentGeneration:108});
  const staleSync=put('admin_notifications',{eventKey:`rental-manager-sync:${stuckRental._id}:101:retrying`,kind:'checkout_failure',bookingId:stuckRental._id,title:'Rental Manager sync is delayed',body:'A stale retry alert',createdAt:1000,read:false});
  const currentRetry=put('admin_notifications',{eventKey:`rental-manager-sync:${stuckRental._id}:108:retrying`,kind:'checkout_failure',bookingId:stuckRental._id,title:'Rental Manager sync is delayed',body:'A current retry alert',createdAt:1001,read:false});
  const currentAttention=put('admin_notifications',{eventKey:`rental-manager-sync:${stuckRental._id}:108:attention`,kind:'checkout_failure',bookingId:stuckRental._id,title:'Rental Manager sync needs attention',body:'The current incident needs attention',createdAt:1002,read:false});
  const latestSync=(await runSinglePageQuery(notifications.latest.handler,{token:'pagination-admin'})).filter(alert=>alert.bookingId===stuckRental._id);
  assert.deepEqual(latestSync.map(alert=>alert._id),[currentAttention._id],'The inbox shows only the current, most actionable sync alert for a rental');
  assert.deepEqual(latestSync[0].rentalControlTarget,{bookingId:stuckRental._id,action:'manager-sync'},'A current RMv2 incident opens the exact rental sync status');
  const pagedSync=(await runSinglePageQuery(notifications.unreadPage.handler,{token:'pagination-admin',paginationOpts:{numItems:30,cursor:null}})).page.filter(alert=>alert.bookingId===stuckRental._id);
  assert.deepEqual(pagedSync.map(alert=>alert._id),[currentAttention._id],'Paginated unread history suppresses stale and superseded sync stages');
  const prioritySync=(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).filter(alert=>alert.bookingId===stuckRental._id);
  assert.deepEqual(prioritySync.map(alert=>alert._id),[currentAttention._id],'Priority alerts show one current sync action, not retry spam');
  assert.equal((await db.get(staleSync._id)).read,false,'Filtering stale generations preserves the underlying audit history');
  assert.equal((await db.get(currentRetry._id)).read,false,'Filtering a superseded stage does not mutate notification history');
  const orphanBooking=put('bookings',{status:'confirmed',rmv2SyncStatus:'attention',rmv2SyncAttempts:12,rmv2Revision:301,rmv2SyncIncidentGeneration:301});
  const orphanSync=put('admin_notifications',{eventKey:`rental-manager-sync:${orphanBooking._id}:301:attention`,kind:'checkout_failure',bookingId:orphanBooking._id,title:'Rental Manager sync needs attention',body:'Orphaned alert',createdAt:9000,read:false});
  await db.delete(orphanBooking._id);
  assert.equal((await notifications.latest.handler(ctx,{token:'pagination-admin'})).some(alert=>alert._id===orphanSync._id),false,'A deleted rental cannot leave a permanent sync alert in the inbox');
  assert.equal((await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).some(alert=>alert._id===orphanSync._id),false,'Priority sync alerts require a live rental record');

  const staleIdentityJob=put('restricted_identity_alert_jobs',{bookingId:'identity-booking',sessionId:'old-session',eventId:'old-event',state:'complete',generation:8,attempts:5,dueAt:1,createdAt:1,updatedAt:1,expiresAt:Date.now()+86400000});
  for(let index=0;index<5;index++)put('admin_notifications',{eventKey:`restricted-identity-check-failed:${staleIdentityJob._id}:8`,kind:'identity_match',title:'Identity check needs attention',body:'Stale retry',createdAt:10000+index,read:false});
  const currentIdentityBooking=put('bookings',{status:'pending_verification',checkoutPaidAt:1,verificationProvider:'didit',diditSessionId:'current-session',idVerifyStatus:'verified',idVerificationSource:'didit',renterPersonKey:'e'.repeat(64),idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const currentIdentityJob=put('restricted_identity_alert_jobs',{bookingId:currentIdentityBooking._id,sessionId:'current-session',eventId:'current-event',state:'attention',generation:9,attempts:5,dueAt:1,createdAt:1,updatedAt:1,expiresAt:Date.now()+86400000});
  const currentIdentity=put('admin_notifications',{eventKey:`restricted-identity-check-failed:${currentIdentityJob._id}:9`,kind:'identity_match',bookingId:currentIdentityBooking._id,title:'Identity check needs attention',body:'Current retry',createdAt:9000,read:false});
  const staleRecheckAccount=put('accounts',{email:'stale-recheck@example.invalid',blockedAt:1,restrictionClass:'identity_safety_blacklist'});
  const staleRecheckJob=put('restricted_identity_recheck_jobs',{accountId:staleRecheckAccount._id,blockedAt:1,state:'pending',generation:4,attempts:0,stage:0,dueAt:Date.now(),createdAt:1,updatedAt:1,expiresAt:Date.now()+86400000});
  const staleRecheck=put('admin_notifications',{eventKey:`restricted-account-recheck-failed:${staleRecheckJob._id}:3`,kind:'identity_match',title:'Restricted identity check needs attention',body:'Old generation',createdAt:11000,read:false});
  const currentRecheckAccount=put('accounts',{email:'current-recheck@example.invalid',blockedAt:2,restrictionClass:'identity_safety_blacklist'});
  const currentRecheckJob=put('restricted_identity_recheck_jobs',{accountId:currentRecheckAccount._id,blockedAt:2,state:'attention',generation:2,attempts:5,stage:0,dueAt:1,createdAt:1,updatedAt:1,expiresAt:Date.now()+86400000});
  const currentRecheck=put('admin_notifications',{eventKey:`restricted-account-recheck-failed:${currentRecheckJob._id}:2`,kind:'identity_match',title:'Restricted identity check needs attention',body:'Current retry',createdAt:8000,read:false});
  const identityPersonKey='a'.repeat(64);
  const identityRenter=put('accounts',{email:'identity-renter@example.invalid',renterPersonKey:identityPersonKey});
  const restrictedIdentity=put('accounts',{email:'restricted-identity@example.invalid',renterPersonKey:identityPersonKey,blockedAt:1,restrictionClass:'identity_safety_blacklist'});
  const identityBooking=put('bookings',{accountId:identityRenter._id,renterPersonKey:identityPersonKey,status:'confirmed',idVerifyStatus:'verified',idVerificationSource:'didit',verificationProvider:'didit',diditSessionId:'identity-session-current',idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+90*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const liveMatch=put('admin_notifications',{eventKey:`restricted-identity-match:${identityBooking._id}:${restrictedIdentity._id}:1`,kind:'identity_match',accountId:identityRenter._id,bookingId:identityBooking._id,title:'Possible match to a restricted account',body:'Current match',createdAt:7000,read:false});
  const cancelledIdentityBooking=put('bookings',{accountId:identityRenter._id,renterPersonKey:identityPersonKey,status:'cancelled',idVerifyStatus:'verified',idVerificationSource:'didit',verificationProvider:'didit',diditSessionId:'identity-session-cancelled',idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+90*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const cancelledIdentityNotice=put('admin_notifications',{eventKey:`restricted-identity-match:${cancelledIdentityBooking._id}:${restrictedIdentity._id}:1`,kind:'identity_match',accountId:identityRenter._id,bookingId:cancelledIdentityBooking._id,title:'Possible match to a restricted account',body:'Superseded match',createdAt:7001,read:false});
  const ordinaryIdentityKey='b'.repeat(64);
  const ordinaryIdentityAccount=put('accounts',{email:'ordinary-identity@example.invalid',renterPersonKey:ordinaryIdentityKey});
  const ordinaryIdentityBooking=put('bookings',{accountId:ordinaryIdentityAccount._id,renterPersonKey:ordinaryIdentityKey,status:'pending_verification',idVerifyStatus:'verified',idVerificationSource:'didit',verificationProvider:'didit',diditSessionId:'identity-session-ordinary',idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+90*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  const ordinaryIdentityNotice=put('admin_notifications',{eventKey:`restricted-identity-match:${ordinaryIdentityBooking._id}:legacy-restricted-account:1`,kind:'identity_match',accountId:ordinaryIdentityAccount._id,bookingId:ordinaryIdentityBooking._id,title:'Possible match to a restricted account',body:'Old same-person retry warning',createdAt:7002,read:false});
  const unrelatedIdentity=put('admin_notifications',{eventKey:'manual-verification-review:identity-booking',kind:'verification_failure',title:'Identity evidence needs review',body:'Separate review case',createdAt:6000,read:false});
  const identityPriority=(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).filter(alert=>alert.kind==='identity_match');
  const identityIds=new Set(identityPriority.map(alert=>alert._id));
  assert(identityIds.has(currentIdentity._id),'The current failed check remains visible');
  assert(identityIds.has(currentRecheck._id),'The current restricted-account recheck remains visible');
  assert(identityIds.has(liveMatch._id),'A genuine possible match remains visible without a retry job');
  assert(!identityIds.has(cancelledIdentityNotice._id),'A possible-match alert is hidden once its booking is cancelled');
  assert(!identityIds.has(ordinaryIdentityNotice._id),'An old duplicate-verification warning is hidden when the current verified identity has no matching restricted account');
  assert((await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).some(alert=>alert._id===unrelatedIdentity._id),'Unrelated manual verification warnings remain visible');
  assert(!identityIds.has(orphanSync._id));
  assert.equal(identityPriority.filter(alert=>alert.eventKey.startsWith(`restricted-identity-check-failed:${staleIdentityJob._id}:`)).length,0,'Stale job generations are removed before the visible priority limit');
  assert(!identityIds.has(staleRecheck._id),'A stale recheck generation is removed before the visible priority limit');
  assert.equal(staleIdentityJob.state,'complete');

  for(const row of await db.query('admin_notifications').collect()) if(row.kind==='verification_failure'&&!row.read) await db.patch(row._id,{read:true});
  const olderVerificationBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'provider_confirmation_failed'});
  const olderVerificationAlert=put('admin_notifications',{eventKey:`paid-verification-timing-review:${olderVerificationBooking._id}`,kind:'verification_failure',bookingId:olderVerificationBooking._id,title:'Paid booking needs verification timing review',body:'Current but older action',createdAt:1,read:false});
  for(let index=0;index<3;index++){
    const resolved=put('bookings',{status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified'});
    put('admin_notifications',{eventKey:`paid-verification-timing-review:${resolved._id}`,kind:'verification_failure',bookingId:resolved._id,title:'Paid booking needs verification timing review',body:'Resolved newer action',createdAt:index+2,read:false});
  }
  const verificationPriority=(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).filter(alert=>alert.kind==='verification_failure');
  assert.deepEqual(verificationPriority.map(alert=>alert._id),[olderVerificationAlert._id],'Priority reads scan past stale verification alerts before applying the three-item visible limit');

  const secondVerificationAlert=put('admin_notifications',{kind:'verification_failure',eventKey:'separate-verification-attention',title:'Verification needs attention',createdAt:2,read:false});
  const stockBooking=put('bookings',{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'verified',verificationConfirmationIssue:'inventory_unavailable'});
  const stockAlert=put('admin_notifications',{kind:'verification_failure',eventKey:`verification-stock-review:${stockBooking._id}`,bookingId:stockBooking._id,title:'Paid booking needs stock review',createdAt:4,read:false});
  const duplicateStockAlert=put('admin_notifications',{kind:'verification_failure',eventKey:`paid-confirmation-failed:${stockBooking._id}`,bookingId:stockBooking._id,title:'Paid booking availability needs attention',createdAt:3,read:false});
  const stockPriority=(await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'})).filter(alert=>alert.kind==='verification_failure');
  assert.deepEqual(stockPriority.map(alert=>alert._id),[stockAlert._id,duplicateStockAlert._id,secondVerificationAlert._id,olderVerificationAlert._id], 'Duplicate stock alerts share a priority slot and preserve the original IDs for acknowledgement');

  const dispatchStaleBooking=put('bookings',{status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified'});
  const savedCardRenter=put('accounts',{email:'saved-card-notice@example.invalid'});
  const savedCardRental=put('bookings',{
    status:'pending_verification',accountId:savedCardRenter._id,guestEmail:savedCardRenter.email,
    securityPolicyVersion:'2026-11-immediate-claim-v3',checkoutPaidAt:Date.now()-1,savedCardStatus:'needs_setup',
  });
  const savedCardNotice=put('admin_notifications',{
    eventKey:`saved-card-recovery:${savedCardRental._id}`,kind:'checkout_failure',bookingId:savedCardRental._id,
    accountId:savedCardRenter._id,title:'Rental card setup needs attention',body:'Check the Stripe receipt and rental.',
    createdAt:Date.now(),read:false,managerStatus:'queued',managerAttempts:0,managerDueAt:0,
  });
  assert.ok(await notifications.currentAdminNotification(ctx,savedCardNotice),'A paid rental with missing card evidence still needs attention');
  assert.equal(await notifications.currentAdminNotification(ctx,{...savedCardNotice,bookingId:dispatchStaleBooking._id}),null,'The alert must refer to the exact rental');
  const savedCardClaim=await managerNotifications.claim.handler(ctx,{notificationId:savedCardNotice._id});
  assert.ok(savedCardClaim,'An active issue can be claimed');
  await db.patch(savedCardRental._id,{savedCardStatus:'saved'});
  assert.equal(await notifications.currentAdminNotification(ctx,savedCardNotice),null,'Recovered card setup leaves active alerts while verification remains pending');
  assert.equal(await managerNotifications.beforeDelivery.handler(ctx,{notificationId:savedCardNotice._id,generation:savedCardClaim.generation}),null,'A recovery that lands after Manager claim suppresses its obsolete send');
  for(const closed of [{status:'returned'},{status:'cancelled'},{returnDecision:{}},{cancellationDecision:{}},{noHandoverClosureFence:{}},{checkoutPaidAt:undefined},{checkoutPaidAt:Date.now()+60000}]){
    await db.patch(savedCardRental._id,{status:'pending_verification',savedCardStatus:'needs_setup',returnDecision:undefined,cancellationDecision:undefined,noHandoverClosureFence:undefined,checkoutPaidAt:Date.now()-1,...closed});
    assert.equal(await notifications.currentAdminNotification(ctx,savedCardNotice),null,'Unpaid and closed rentals cannot ask the team to complete card setup');
  }
  assert.equal((await db.get(savedCardNotice._id)).read,false,'Earlier card recovery incidents remain in history');
  const notice = (delivery, suffix, index) => put('admin_notifications', {
    kind: 'email_failure', eventKey: `rental-email-${suffix}:${delivery._id}`,
    bookingId: delivery.bookingId, title: 'Booking confirmation could not be sent',
    body: 'Check the rental email', createdAt: 200000 + index, read: false,
  });
  const failedMail = put('rental_email_deliveries', {bookingId: dispatchStaleBooking._id, state:'failed'});
  const currentMailAlert = notice(failedMail, 'failed', 0);
  for (const [index, suffix] of ['failed', 'dispatch-failed', 'uncertain'].entries()) {
    const recovered = put('rental_email_deliveries', {bookingId: dispatchStaleBooking._id, state:'sent'});
    const old = notice(recovered, suffix, index + 1);
    assert.equal(await notifications.currentAdminNotification(ctx,old),null,'Recovered booking mail is no longer an active alert');
    assert.equal(old.read,false,'The unread audit record is retained');
  }
  const mismatchedMailAlert = {...currentMailAlert, bookingId: activeStockBooking._id};
  assert.equal(await notifications.currentAdminNotification(ctx,mismatchedMailAlert),null,'A delivery alert must refer to the same rental');
  const activeEmailAlerts = await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});
  assert(activeEmailAlerts.some(row=>row._id===currentMailAlert._id),'Newer recovered mail alerts cannot hide an older active failure');
  const pendingVerificationMailRental=put('bookings',{
    status:'pending_verification',checkoutPaidAt:Date.now()-1,idVerifyStatus:'required',verificationProvider:'didit',
  });
  const failedVerificationReminder=put('rental_email_deliveries',{bookingId:pendingVerificationMailRental._id,kind:'verification_reminder',state:'failed'});
  const failedVerificationReminderAlert=notice(failedVerificationReminder,'failed',10);
  assert.ok(await notifications.currentAdminNotification(ctx,failedVerificationReminderAlert),'A failed notice for a current pending verification still needs help');
  await db.patch(pendingVerificationMailRental._id,{idVerifyStatus:'verified'});
  assert.equal(await notifications.currentAdminNotification(ctx,failedVerificationReminderAlert),null,'A now-verified renter no longer needs a verification reminder failure alert');
  await db.patch(pendingVerificationMailRental._id,{idVerifyStatus:'processing',noHandoverClosureFence:{}});
  assert.equal(await notifications.currentAdminNotification(ctx,failedVerificationReminderAlert),null,'An ongoing closure also makes the earlier failure obsolete');
  assert.equal((await db.get(failedVerificationReminder._id)).state,'failed','The email retains its original delivery record');
  const reminderBooking = put('bookings',{
    status:'confirmed',paidConfirmedAt:now-1000,verificationProvider:'didit',idVerifyStatus:'verified',
    idVerificationSource:'didit',idVerifiedAt:now-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},
  });
  const closedReminderBooking = put('bookings',{status:'returned'});
  const reminderNotice = (booking, table, state, createdAt) => {
    const row = put(table,{bookingId:booking._id,state});
    const plan = table === 'rental_chat_reminder_plans' ? 'plan-' : '';
    return put('admin_notifications',{
      kind:'reminder_failure',eventKey:`rental-chat-reminder-${plan}failed:${row._id}`,
      bookingId:booking._id,title:'Pickup reminder needs attention',body:'Check the rental conversation.',createdAt,read:false,
    });
  };
  const activeReminder = reminderNotice(reminderBooking,'rental_chat_reminder_plans','failed',300000);
  const recoveredReminders = [
    reminderNotice(reminderBooking,'rental_chat_reminders','sent',300001),
    reminderNotice(reminderBooking,'rental_chat_reminder_plans','done',300002),
    reminderNotice(closedReminderBooking,'rental_chat_reminders','failed',300003),
  ];
  for (const notice of recoveredReminders) {
    assert.equal(await notifications.currentAdminNotification(ctx,notice),null,'Recovered or closed reminders are no longer active');
    assert.equal(notice.read,false,'The reminder alert audit record is retained');
  }
  assert.equal(await notifications.currentAdminNotification(ctx,{...activeReminder,bookingId:closedReminderBooking._id}),null,'A reminder failure belongs to the exact rental');
  const activeReminders = await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});
  assert(activeReminders.some(row=>row._id===activeReminder._id),'The older active reminder survives newer recovered and closed alerts');

  const supportAccount = put('accounts',{email:'current-gaffer-outage@example.invalid'});
  const outage = (accountId,createdAt,escalated) => {
    const first = put('messages',{accountId,sender:'bot',text:'Gaffer could not answer.',at:createdAt-1});
    put('chat_threads',{accountId,escalated,gafferProviderFailureFirstMessageId:first._id,gafferProviderFailureAlerted:true});
    return put('admin_notifications',{
      kind:'gaffer_provider_failure',eventKey:`gaffer-provider-failure:${first._id}`,accountId,
      title:'Gaffer needs a hand',body:'Open the chat to help.',createdAt,read:false,
    });
  };
  const currentOutage = outage(supportAccount._id,310000,false);
  const obsoleteOutages = Array.from({length:4},(_,index) =>
    outage(put('accounts',{email:`stale-gaffer-outage-${index}@example.invalid`})._id,310001+index,true));
  const currentOutages = (await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'}))
    .filter(row=>row.kind==='gaffer_provider_failure').map(row=>row._id);
  assert.deepEqual(currentOutages,[currentOutage._id],'Superseded outages cannot displace an older active priority alert');
  for (const obsolete of obsoleteOutages) assert.equal((await db.get(obsolete._id)).read,false,'Superseded outage records stay intact');

  const approvalReceipt = {paymentIntentId:'pi_approval',approvalRequestId:'pa_fixture',attemptedAt:100,amountPence:5000,status:'awaiting_approval'};
  const failedReceipt = {paymentIntentId:'pi_failed',stripeRefundId:'re_failed',attemptedAt:200,amountPence:5000,status:'failed'};
  const refundRental = put('bookings',{status:'returned',depositAmount:50,
    returnDecision:{legacyRefundPence:5000,capturedHoldRefunds:[{paymentIntentId:'pi_failed',amountPence:5000}]},
    depositReturnReceipts:[approvalReceipt],depositHoldReturnReceipts:[failedReceipt]});
  const refundNotice = (key, createdAt) => put('admin_notifications',{
    kind:'deposit_refund_failure',eventKey:key,bookingId:refundRental._id,
    title:'Security refund needs attention',body:'Open the rental and review the refund.',createdAt,read:false,
  });
  const approvalNotice = refundNotice(`deposit-refund-awaiting_approval:${refundRental._id}:pa_fixture`,Date.now()-1);
  const failedNotice = refundNotice(`captured-hold-return-refund-failed:${refundRental._id}:re_failed`,Date.now());
  for (const notice of [approvalNotice,failedNotice]) assert.equal((await notifications.currentAdminNotification(ctx,notice))?._id,notice._id,'An unresolved receipt still needs action');
  assert.equal((await notifications.currentAdminNotification(ctx,approvalNotice))?.title,'Deposit refund awaits Stripe approval');
  assert.match((await notifications.currentAdminNotification(ctx,approvalNotice))?.body,/Stripe approval request/);
  assert.equal((await notifications.currentAdminNotification(ctx,failedNotice))?.title,'Captured card refund failed');
  assert.match((await notifications.currentAdminNotification(ctx,failedNotice))?.body,/original payment and refund.*before retrying/);
  for (let index=0;index<4;index++) refundNotice(`deposit-refund-failed:${refundRental._id}:re_previous_${index}`,Date.now()+index);
  const refundPriority = await runSinglePageQuery(notifications.priorityUnread.handler,{token:'pagination-admin'});
  assert(refundPriority.some(row=>row._id===approvalNotice._id),'Newer stale deposit warnings cannot hide a current approval request');
  assert(refundPriority.some(row=>row._id===failedNotice._id),'The active captured refund failure remains visible');
  assert.deepEqual(refundPriority.find(row=>row._id===approvalNotice._id).rentalControlTarget,
    {bookingId:refundRental._id,action:'deposit-refund-status'},'A deposit refund links to its rental settlement panel');
  assert.deepEqual(refundPriority.find(row=>row._id===failedNotice._id).rentalControlTarget,
    {bookingId:refundRental._id,action:'captured-refund-status'},'A captured-card refund opens its own receipt panel');
  await db.patch(failedNotice._id,{managerStatus:'review',telegramStatus:'review'});
  const refundSettings=await notifications.settings.handler(ctx,{token:'pagination-admin'});
  const refundUrl=`/admin?rental=${refundRental._id}&action=captured-refund-status`;
  assert.equal(refundSettings.managerNeedsReview.find(row=>row._id===failedNotice._id).href,refundUrl);
  assert.equal(refundSettings.telegramDeliveries.find(row=>row._id===failedNotice._id).href,refundUrl);
  const statusArgs={token:'pagination-admin',bookingId:refundRental._id};
  await assert.rejects(bookings.depositSettlementStatus.handler(ctx,{...statusArgs,token:'customer'}),/unauthorized/);
  const refundStatus=await bookings.depositSettlementStatus.handler(ctx,statusArgs);
  assert.equal(refundStatus.receipts[0].status,'awaiting_approval','Cash deposit shows its own refund');
  assert.deepEqual(refundStatus.capturedHold,{state:'failed',amount:50,receipts:[
    {refundId:'re_failed',amount:50,status:'failed',approvalUrl:null},
  ]},'Captured refund exposes its own safe receipt only');
  assert.equal(await notifications.currentAdminNotification(ctx,{...failedNotice,bookingId:reminderBooking._id}),null,'A refund warning is bound to the affected rental');

  await db.patch(refundRental._id,{depositReturnReceipts:[{...approvalReceipt,stripeRefundId:'re_approved'}]});
  assert.equal((await notifications.currentAdminNotification(ctx,approvalNotice))?._id,approvalNotice._id,'An approval alert stays visible when Stripe adds an identifier without resolving it');
  await db.patch(refundRental._id,{depositReturnReceipts:[{...approvalReceipt,status:'succeeded',stripeRefundId:'re_approved'}],
    depositHoldReturnReceipts:[{...failedReceipt,status:'succeeded'}]});
  for (const notice of [approvalNotice,failedNotice]) {
    assert.equal(await notifications.currentAdminNotification(ctx,notice),null,'A settled receipt must leave the actionable queue');
    assert.equal((await db.get(notice._id)).read,false,'Withdrawal from the review queue preserves the audit record');
  }
  const dispatchStale=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false});
  const pushSubscription=put('admin_push_subscriptions',{deviceId:'notification-test-device',enabled:true,updatedAt:7,endpoint:'https://push.example.invalid',p256dh:'key',auth:'key'});
  const settledRefundPush=put('admin_push_deliveries',{notificationId:approvalNotice._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
  assert.equal(await notifications.claim.handler(ctx,{deliveryId:settledRefundPush._id,claimId:'obsolete-refund'}),null,'A settled refund cannot dispatch an old mobile alert');
  assert.equal((await db.get(settledRefundPush._id)).status,'skipped');
  const settledRefundPreflight=put('admin_push_deliveries',{notificationId:failedNotice._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'delivering',claimId:'refund-in-flight',claimedAt:Date.now(),attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now()});
  assert.equal(await notifications.beforeDelivery.handler(ctx,{deliveryId:settledRefundPreflight._id,claimId:'refund-in-flight'}),null,'A refund that settles after claim fails the final push preflight');
  const recoveredReminderPush=put('admin_push_deliveries',{notificationId:recoveredReminders[0]._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
  assert.equal(await notifications.claim.handler(ctx,{deliveryId:recoveredReminderPush._id,claimId:'obsolete-reminder'}),null,'Recovered reminder alerts cannot dispatch another push');
  assert.equal((await db.get(recoveredReminderPush._id)).status,'skipped');
  const pushQueued=put('admin_push_deliveries',{notificationId:dispatchStale._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'queued',attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
  assert.equal(await notifications.claim.handler(ctx,{deliveryId:pushQueued._id,claimId:'push-claim'}),null,'Resolved notifications are stopped before an admin push is claimed');
  assert.equal((await db.get(pushQueued._id)).status,'skipped');
  const pushPreflight=put('admin_push_deliveries',{notificationId:dispatchStale._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'delivering',claimId:'push-preflight',claimedAt:Date.now(),attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now()});
  assert.equal(await notifications.beforeDelivery.handler(ctx,{deliveryId:pushPreflight._id,claimId:'push-preflight'}),null,'Resolved notifications fail the final admin push preflight');
  const pushRetry=put('admin_push_deliveries',{notificationId:dispatchStale._id,subscriptionId:pushSubscription._id,subscriptionUpdatedAt:7,status:'retry',attempts:1,nextAttemptAt:Date.now(),updatedAt:Date.now()});

  const managerQueued=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false,managerStatus:'queued',managerAttempts:0,managerDueAt:Date.now()});
  assert.equal(await managerNotifications.claim.handler(ctx,{notificationId:managerQueued._id}),null,'Resolved notifications are stopped before Rental Manager delivery');
  assert.equal((await db.get(managerQueued._id)).managerStatus,'skipped');
  const managerPreflight=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false,managerStatus:'sending',managerGeneration:1,managerAttempts:1,managerDueAt:Date.now()});
  assert.equal(await managerNotifications.beforeDelivery.handler(ctx,{notificationId:managerPreflight._id,generation:1}),null,'Resolved notifications fail the final Rental Manager preflight');

  const telegramQueued=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:Date.now()});
  assert.equal(await ownerTelegram.claim.handler(ctx,{notificationId:telegramQueued._id}),null,'Resolved notifications are stopped before Telegram delivery');
  assert.equal((await db.get(telegramQueued._id)).telegramStatus,'skipped');
  const telegramPreflight=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false,telegramStatus:'sending',telegramGeneration:1,telegramAttempts:1,telegramDueAt:Date.now()});
  assert.equal(await ownerTelegram.beforeDelivery.handler(ctx,{notificationId:telegramPreflight._id,generation:1}),null,'Resolved notifications fail the final Telegram preflight');
  const telegramRetry=put('admin_notifications',{eventKey:`paid-verification-timing-review:${dispatchStaleBooking._id}`,kind:'verification_failure',bookingId:dispatchStaleBooking._id,title:'Paid booking needs verification timing review',body:'Already resolved',createdAt:Date.now(),read:false,telegramStatus:'review',telegramAttempts:1,telegramLastError:'Telegram alert configuration is missing',telegramDueAt:Date.now()});
  await assert.rejects(notifications.retry.handler({db,scheduler:{runAfter(){}}},{token:'pagination-admin',deliveryId:pushRetry._id}),/no longer current/);
  await assert.rejects(ownerTelegram.retry.handler({db,scheduler:{runAfter(){}}},{token:'pagination-admin',notificationId:telegramRetry._id}),/no longer current/);
  console.log('PASS bounded admin notification pagination, grouping, authorization and acknowledgement.');
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{if(previous===undefined)delete process.env.ADMIN_TOKEN;else process.env.ADMIN_TOKEN=previous});

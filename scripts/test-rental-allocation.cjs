const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='allocation-owner';const operations=h.load('convex/rentalOperations.ts'),guard=h.load('convex/lib/rentalAllocation.ts');
const jobs=[],ctx={db:h.db,scheduler:{runAfter:async(...a)=>jobs.push(a)}};
const owner=h.put('accounts',{email:'new-owner@qa.invalid',normalizedEmail:'new-owner@qa.invalid',emailVerifiedAt:Date.now(),name:'New owner'}),other=h.put('accounts',{email:'old-owner@qa.invalid',normalizedEmail:'old-owner@qa.invalid',emailVerifiedAt:Date.now(),name:'Old owner'});
h.put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
const start=Date.UTC(2030,9,1),end=start+86400000,day=86400000;
function fixture(){
 const u=h.put('inventory_units',{name:'Camera',quantityOwned:8}),v=h.put('inventory_units',{name:'Battery',quantityOwned:8});
 const kit=h.put('listings',{title:'Camera kit',active:true,depositAmount:10,components:[{inventoryUnitId:u._id,qty:1},{inventoryUnitId:v._id,qty:2}]});
 const lens=h.put('listings',{title:'Lens',active:true,depositAmount:10,components:[{inventoryUnitId:v._id,qty:1}]});
 const lines=[{listingId:kit._id,title:kit.title,start,end,qty:2,lineTotal:30},{listingId:lens._id,title:lens.title,start:start+2*day,end:end+2*day,qty:1,lineTotal:10}];
 const b=h.put('bookings',{accountId:owner._id,guestEmail:other.email,status:'confirmed',lineItems:lines,total:50,subtotal:40,depositAmount:10});
 const reservations=[];for(const line of lines)for(const c of (line.listingId===kit._id?kit:lens).components)reservations.push(h.put('reservations',{bookingId:b._id,listingId:line.listingId,inventoryUnitId:c.inventoryUnitId,start:line.start,end:line.end,qty:c.qty*line.qty,status:'confirmed',source:'site'}));
 return {u,v,kit,lens,b,reservations};
}
const controlsSnapshot=x=>h.load('convex/lib/rentalControlsSnapshot.ts').rentalControlsSnapshot(x.b,[]);
const reschedule=x=>operations.reschedule.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:x.b._id,start:start+10*day,reason:'Agreed later collection',expectedSnapshot:controlsSnapshot(x)});
const removal=x=>operations.removeItem.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:x.b._id,requestId:'remove-'+x.b._id+'-000001',lineIndex:0,listingId:x.kit._id,expectedQty:2,expectedStart:start,expectedEnd:end,reason:'Requested camera removal'});
const snapshot=x=>JSON.stringify({b:x.b,reservations:x.reservations,jobs:jobs.length,messages:(h.tables.get('messages')??[]).length});
(async()=>{
 const sharedStock=h.put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now()-360000,cursor:JSON.stringify({checkedAt:Date.now()-360000})});
 const stale=fixture(),staleArgs={token:process.env.ADMIN_TOKEN,bookingId:stale.b._id,start:start+10*day,reason:'Move collection',expectedSnapshot:controlsSnapshot(stale)},staleBefore=snapshot(stale);
 const stockReview=h.put('shared_stock_quarantine',{bookingId:stale.b._id,state:'open',revision:1,generation:1,updatedAt:Date.now()});
 assert.equal((await operations.details.handler(ctx,staleArgs)).pickupStockNeedsReview,true,'Authorized admin sees a stock review against the exact rental');
 assert.equal(await operations.details.handler(ctx,{...staleArgs,token:'renter'}),null);
 await h.db.patch(stockReview._id,{state:'resolved'});
 assert.equal((await operations.details.handler(ctx,staleArgs)).pickupStockNeedsReview,false);
 await h.db.delete(stockReview._id);
 const stalePreview=await operations.previewReschedule.handler(ctx,staleArgs);assert.equal(stalePreview.ok,false);assert.match(stalePreview.reason,/fresh check/);
 const gafferArgs={token:process.env.ADMIN_TOKEN,accountId:owner._id,bookingId:stale.b._id,start:staleArgs.start};
 assert.equal((await operations.previewAdminGafferDate.handler(ctx,gafferArgs)).outcome,'stock_stale');
 await assert.rejects(operations.previewAdminGafferDate.handler(ctx,{...gafferArgs,token:'renter'}),/unauthorized/i);
 await assert.rejects(operations.previewAdminGafferDate.handler(ctx,{...gafferArgs,accountId:other._id}),/Conversation unavailable/);
 await assert.rejects(operations.reschedule.handler(ctx,staleArgs),/fresh check/);assert.equal(snapshot(stale),staleBefore,'Stale stock cannot change rentals, allocations or notifications');
 sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()});
 const freshPreview=await operations.previewReschedule.handler(ctx,staleArgs);assert.equal(freshPreview.ok,true);
 const unevidenced=await operations.previewAdminGafferDate.handler(ctx,gafferArgs);
 assert.equal(unevidenced.outcome,'available');assert.equal(unevidenced.verificationCoversPickup,false);assert.equal(snapshot(stale),staleBefore);
 sharedStock.lastSyncedAt=Date.now()-360000;sharedStock.cursor=JSON.stringify({checkedAt:sharedStock.lastSyncedAt});
 await assert.rejects(operations.reschedule.handler(ctx,{...staleArgs,expectedSnapshot:freshPreview.controlsSnapshot}),/fresh check/,'A stock snapshot expiring after preview cannot be used to apply the change');
 assert.equal(snapshot(stale),staleBefore);sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()});
 const sameDay=fixture(),realNow=Date.now;
 for(const line of sameDay.b.lineItems){line.start-=day;line.end-=day;}
 for(const reservation of sameDay.reservations){reservation.start-=day;reservation.end-=day;}
 const sameDayBefore=snapshot(sameDay);
 Date.now=()=>Date.parse('2030-10-01T15:00:00Z');
 sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()});
 try {
   const args={token:process.env.ADMIN_TOKEN,bookingId:sameDay.b._id,start,reason:'Move collection to today',expectedSnapshot:controlsSnapshot(sameDay)};
   const missing=await operations.previewReschedule.handler(ctx,args);assert.equal(missing.ok,false);assert.match(missing.reason,/future pickup time/);
   await assert.rejects(operations.reschedule.handler(ctx,args),/future pickup time/);assert.equal(snapshot(sameDay),sameDayBefore,'Unknown same-day pickup cannot move a booking');
   sameDay.b.lineItems[0].pickupTime='10:00';
   args.expectedSnapshot=controlsSnapshot(sameDay);
   const pastBefore=snapshot(sameDay);await assert.rejects(operations.reschedule.handler(ctx,args),/future pickup time/);assert.equal(snapshot(sameDay),pastBefore,'Past same-day pickup cannot move a booking');
   sameDay.b.lineItems[0].pickupTime='16:00';
   args.expectedSnapshot=controlsSnapshot(sameDay);
   const exact=await operations.previewReschedule.handler(ctx,args);assert.equal(exact.ok,false);assert.match(exact.reason,/future pickup time/,'Exact current London time is not a future pickup');
   sameDay.b.lineItems[0].pickupTime='18:00';
   args.expectedSnapshot=controlsSnapshot(sameDay);
   const future=await operations.previewReschedule.handler(ctx,args);assert.equal(future.ok,true,'A later pickup on the same London day remains available');
 } finally { Date.now=realNow; sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()}); }
 const noChange=fixture(),noChangeArgs={token:process.env.ADMIN_TOKEN,bookingId:noChange.b._id,start,reason:'Move collection to another date',expectedSnapshot:controlsSnapshot(noChange)},noChangeBefore=snapshot(noChange);
 const noChangePreview=await operations.previewReschedule.handler(ctx,noChangeArgs);assert.equal(noChangePreview.ok,false);assert.match(noChangePreview.reason,/different date/i,'The current dates cannot be requested as a change');
 await assert.rejects(operations.reschedule.handler(ctx,noChangeArgs),/different date/i);assert.equal(snapshot(noChange),noChangeBefore,'A no-op cannot update the rental or send a change message');
 const expiring=fixture(),expiryWindow=h.load('shared/rentalWindow.ts').rentalWindow;
 Object.assign(expiring.b,{verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-80*day,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
 for(const line of expiring.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}
 for(const row of expiring.reservations)Object.assign(row,expiryWindow(expiring.b.lineItems.find(line=>line.listingId===row.listingId)));
 const expiringBefore=snapshot(expiring),expiryArgs={token:process.env.ADMIN_TOKEN,bookingId:expiring.b._id,start:start+10*day,reason:'Agreed later collection',expectedSnapshot:controlsSnapshot(expiring)};
 const expiryPreview=await operations.previewReschedule.handler(ctx,expiryArgs);assert.equal(expiryPreview.ok,false);assert.match(expiryPreview.reason,/after verification expires/);
 const expiryGafferArgs={token:process.env.ADMIN_TOKEN,accountId:owner._id,bookingId:expiring.b._id,start:expiryArgs.start};
 assert.equal((await operations.previewAdminGafferDate.handler(ctx,expiryGafferArgs)).outcome,'verification_expired');
 assert.equal(snapshot(expiring),expiringBefore,'An admin date check does not change stock, chat or verification');
 const oldVerifiedAt=expiring.b.idVerifiedAt,nowForCoverage=Date.now;
 try {
   Date.now=()=>start-2*day;
   expiring.b.idVerifiedAt=Date.now()-day;
   sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()});
   const beforeGaffer=snapshot(expiring);
   const covered=await operations.previewAdminGafferDate.handler(ctx,expiryGafferArgs);
   assert.equal(covered.outcome,'available');assert.equal(covered.verificationCoversPickup,true);
   assert.equal(covered.start,expiryArgs.start);assert.equal(covered.end,end+12*day);
   assert.equal(snapshot(expiring),beforeGaffer);
   const pickupWindow=expiryWindow({...expiring.b.lineItems[0],start:expiryArgs.start,end:expiryArgs.start+day});
   const conflict=h.put('reservations',{bookingId:'conflicting-gaffer-fixture',inventoryUnitId:expiring.u._id,qty:8,status:'confirmed',source:'site',...pickupWindow});
   assert.equal((await operations.previewAdminGafferDate.handler(ctx,expiryGafferArgs)).outcome,'stock_conflict');
   await h.db.delete(conflict._id);
   const lastPickup=Math.max(...expiring.b.lineItems.map(line=>expiryWindow({...line,start:line.start+10*day,end:line.end+10*day}).start));
   const coverageVerifiedAt=expiring.b.idVerifiedAt;
   expiring.b.idVerifiedAt=lastPickup-90*day;
   assert.equal((await operations.previewAdminGafferDate.handler(ctx,expiryGafferArgs)).outcome,'verification_expired','Pickup exactly at expiry is outside the verified period');
   expiring.b.idVerifiedAt+=1;
   assert.equal((await operations.previewAdminGafferDate.handler(ctx,expiryGafferArgs)).verificationCoversPickup,true,'Pickup one millisecond before expiry is covered');
   expiring.b.idVerifiedAt=coverageVerifiedAt;
   assert.equal(snapshot(expiring),beforeGaffer);
 } finally {
   Date.now=nowForCoverage;
   expiring.b.idVerifiedAt=oldVerifiedAt;
   sharedStock.lastSyncedAt=Date.now();sharedStock.cursor=JSON.stringify({checkedAt:Date.now()});
 }
 await assert.rejects(operations.reschedule.handler(ctx,expiryArgs),/after verification expires/);assert.equal(snapshot(expiring),expiringBefore,'Expired verification cannot be bypassed by date reschedule');
 const expirySnapshot=h.load('convex/lib/rentalControlsSnapshot.ts').rentalControlsSnapshot(expiring.b,[]);
 await assert.rejects(operations.changePickupTime.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:expiring.b._id,requestId:'expiry-pickup-000001',lineIndex:0,pickupTime:'11:00',expectedSnapshot:expirySnapshot,reason:'Change pickup time'}),/after verification expires/);
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:expiring.b._id,requestId:'expiry-handover-0001',lineIndexes:[0],kind:'pickup',time:'11:00',expectedSnapshot:expirySnapshot,reason:'Change pickup time'}),/after verification expires/);
 assert.equal(snapshot(expiring),expiringBefore,'Neither pickup-time entry point changes the schedule or stock');
 for(const change of [x=>x.kit.components[0].inventoryUnitId=x.v._id,x=>x.kit.components[1].qty=1,x=>x.reservations[0].qty=1,x=>x.reservations[0].end+=day,x=>x.reservations[0].listingId=x.lens._id,x=>x.reservations[0].status='cancelled',x=>{x.kit.components=[]},x=>x.kit.components[0].qty=0,x=>x.reservations[0].qty=NaN]){
   const x=fixture();change(x);const before=snapshot(x);await assert.rejects(reschedule(x),/mapping.*(changed|team check)/);assert.equal(snapshot(x),before,'Mismatch never edits kit, dates, stock, messages or lifecycle jobs');
 }
 const disabledRemoval=fixture(),beforeDisabledRemoval=snapshot(disabledRemoval);await assert.rejects(removal(disabledRemoval),/Standalone item removal is disabled because it does not settle the rental price/);assert.equal(snapshot(disabledRemoval),beforeDisabledRemoval,'Standalone removal cannot bypass renter approval or price settlement');
 const heldStock=fixture();h.put('reservations',{...heldStock.reservations[0],_id:undefined,status:'hold'});const beforeHeld=snapshot(heldStock);await assert.rejects(reschedule(heldStock),/stock hold/);assert.equal(snapshot(heldStock),beforeHeld);
 for(const ref of [{extensionRequestId:'booking_change_requests-orphan'}, {externalRef:'addition:orphan'}]){
   const linked=fixture();linked.b.lineItems[0].pickupTime='10:00';linked.b.lineItems[0].returnTime='18:00';
   const orphan=h.put('reservations',{...linked.reservations[0],_id:undefined,...ref});
   const before=snapshot(linked),expectedSnapshot=controlsSnapshot(linked);
   await assert.rejects(reschedule(linked),/unresolved inventory reference/);
   await assert.rejects(operations.changePickupTime.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:linked.b._id,requestId:'linked-pickup-000001',lineIndex:0,pickupTime:'11:00',expectedSnapshot,reason:'Change pickup time'}),/unresolved inventory reference/);
   await assert.rejects(operations.changeHandoverTimes.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:linked.b._id,requestId:'linked-return-0000001',lineIndexes:[0],kind:'return',time:'19:00',expectedSnapshot,reason:'Change return time'}),/unresolved inventory reference/);
   assert.equal(snapshot(linked),before);assert.equal(orphan.status,'confirmed');
 }
 const external=fixture();external.reservations[0].source='hygglo';await assert.rejects(reschedule(external),/original booking platform/);
 const missing=fixture();for(const r of missing.reservations)r.status='cancelled';await assert.rejects(reschedule(missing),/mapping changed/);
 const split=fixture();const r=split.reservations[0];r.qty=1;h.put('reservations',{...r,_id:undefined,qty:1});await guard.assertRentalAllocation(ctx,split.b,await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',split.b._id)).collect());
 const valid=fixture(),original=valid.b.lineItems.map(l=>({...l}));await assert.rejects(operations.reschedule.handler(ctx,{token:'renter',bookingId:valid.b._id,start:start+10*day,reason:'Not authorized'}),/unauthorized/);
 process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL='true';const fence=h.put('shared_stock_release_write_fence',{key:'shared-stock',state:'locked',generation:1,updatedAt:1});
 const lockedSnapshot=snapshot(valid);await assert.rejects(reschedule(valid),/recovery is in progress/);assert.equal(snapshot(valid),lockedSnapshot);fence.state='open';await reschedule(valid);
 assert.deepEqual(valid.b.lineItems.map(l=>[l.start,l.end,l.qty]),original.map(l=>[l.start+10*day,l.end+10*day,l.qty]));assert.equal(valid.b.total,50);await guard.assertRentalAllocation(ctx,valid.b,await h.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",valid.b._id)).collect());
 const dateMessage=h.tables.get('messages').find(message=>message.bookingId===valid.b._id&&message.meta?.kind==='rental_dates_updated');
 assert.equal(dateMessage.meta.dateFingerprint,h.load('convex/lib/rentalEmailQueue.ts').rentalItemDateFingerprint(valid.b));
 assert.equal(h.tables.get('renter_notifications').find(row=>row.messageId===dateMessage._id).notice,'rental_dates_updated');
 const timed=fixture(),window=h.load('shared/rentalWindow.ts').rentalWindow;
 for(const line of timed.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}
 for(const row of timed.reservations){const line=timed.b.lineItems.find(l=>l.listingId===row.listingId);Object.assign(row,window(line));}
 await operations.reschedule.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:timed.b._id,start:Date.UTC(2030,9,28),reason:'Collection moved across London clock change',expectedSnapshot:controlsSnapshot(timed)});
 const moved=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',timed.b._id)).collect();await guard.assertRentalAllocation(ctx,timed.b,moved);
 assert.equal(moved.find(r=>r.status==='confirmed').start,Date.parse('2030-10-28T10:00:00Z'),'Admin reschedule reinterprets civil clocks across DST rather than adding fixed 24-hour offsets');
 const timeChange=fixture(),snapshotOf=h.load('convex/lib/rentalControlsSnapshot.ts').rentalControlsSnapshot;
 const {handoverScheduleFingerprint}=h.load('convex/lib/rentalEmailQueue.ts');
 timeChange.kit.reviewedImageUrls=['/camera-approved.jpg'];
 timeChange.kit.sourceImages=['/camera-imported.jpg'];
 timeChange.b.lineItems[0].title+=' | tags: internal camera';
 timeChange.b.pickupTime='10:00';timeChange.b.returnTime='18:00';timeChange.b.lineItems[1].pickupTime='12:00';
 for(const row of timeChange.reservations){const line=h.load('shared/rentalWindow.ts').bookingStockLines(timeChange.b).find(l=>l.listingId===row.listingId);Object.assign(row,window(line));}
 const timeArgs={token:process.env.ADMIN_TOKEN,bookingId:timeChange.b._id,requestId:'time-change-request-0001',lineIndex:0,pickupTime:'11:00',expectedSnapshot:snapshotOf(timeChange.b,[]),reason:'Customer requested later pickup'};
 await assert.rejects(operations.changePickupTime.handler(ctx,{...timeArgs,token:'invalid'}),/unauthorized/);
 await assert.rejects(operations.changePickupTime.handler(ctx,{...timeArgs,pickupTime:'11:15'}),/valid item and available pickup time/);
 const emptySnapshotBefore=snapshot(timeChange);await assert.rejects(operations.changePickupTime.handler(ctx,{...timeArgs,expectedSnapshot:''}),/rental changed/i);assert.equal(snapshot(timeChange),emptySnapshotBefore,'An empty snapshot cannot bypass the stale-rental guard');
 fence.state='locked';const lockedTime=snapshot(timeChange);await assert.rejects(operations.changePickupTime.handler(ctx,timeArgs),/recovery is in progress/);assert.equal(snapshot(timeChange),lockedTime);fence.state='open';
 const result=await operations.changePickupTime.handler(ctx,timeArgs);assert.match(result.detail,/10:00 to 11:00/);assert.equal(timeChange.b.pickupTime,'11:00');assert.equal(timeChange.b.lineItems[1].pickupTime,'12:00','other item time is preserved');
 const changedReservations=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',timeChange.b._id)).collect();await guard.assertRentalAllocation(ctx,timeChange.b,changedReservations);
 const changeMessages=(h.tables.get('messages')??[]).filter(m=>m.bookingId===timeChange.b._id);assert.equal(changeMessages.length,1);assert.match(changeMessages[0].text,/10:00 to 11:00/);
 assert.deepEqual(changeMessages[0].meta,{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Camera kit',qty:2,date:'2030-10-01',fromTime:'10:00',toTime:'11:00',imageSources:['/camera-approved.jpg']}],schedule:handoverScheduleFingerprint(timeChange.b,'pickup'),changeCount:1,unchangedListingCount:1});
 h.put('sessions',{token:'allocation-renter-session',accountId:owner._id,expiresAt:Date.now()+60_000});
 h.put('sessions',{token:'allocation-other-session',accountId:other._id,expiresAt:Date.now()+60_000});
 const messages=h.load('convex/rentalChat.ts').messages;
 const messageArgs={bookingId:timeChange.b._id,paginationOpts:{numItems:10,cursor:null}};
 const visibleChange=await messages.handler(ctx,{...messageArgs,token:'allocation-renter-session'});
 assert.deepEqual(visibleChange.page[0].meta,changeMessages[0].meta,'The authorized renter receives the saved handover evidence through the conversation API');
 await assert.rejects(messages.handler(ctx,{...messageArgs,token:'allocation-other-session'}),/not available to your account/,'A former email match cannot read another renter’s applied change');
 assert.doesNotMatch(result.detail,/tags: internal camera/i);assert.doesNotMatch(changeMessages[0].text,/tags: internal camera/i,'Pickup change chat hides internal search tags');assert.match(timeChange.b.lineItems[0].title,/tags: internal camera/,'Booking title remains unchanged');
 const changeEmails=(h.tables.get('rental_email_deliveries')??[]).filter(m=>m.bookingId===timeChange.b._id&&m.kind==='time_change');assert.equal(changeEmails.length,1);assert.equal(changeEmails[0].state,'pending');
 await operations.changePickupTime.handler(ctx,timeArgs);assert.equal((h.tables.get('rental_email_deliveries')??[]).filter(m=>m.bookingId===timeChange.b._id).length,1,'retry does not send twice');
 await assert.rejects(operations.changePickupTime.handler(ctx,{...timeArgs,requestId:'time-change-request-0002',pickupTime:'12:00'}),/rental changed/,'stale view cannot change pickup time');
 const multi=fixture();multi.b.lineItems[0].title+=' | tags: internal camera';for(const line of multi.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';line.dailyRate=25;}for(const row of multi.reservations)Object.assign(row,window(multi.b.lineItems.find(line=>line.listingId===row.listingId)));
 multi.lens.reviewedImageUrls=['/lens-approved.jpg'];
 multi.b.agreementSnapshot=JSON.stringify({signedFixture:'original terms',lines:structuredClone(multi.b.lineItems)});const signedAgreement=multi.b.agreementSnapshot;const originalDates=multi.b.lineItems.map(line=>[line.start,line.end,line.qty,line.lineTotal]);
 const multiArgs={token:process.env.ADMIN_TOKEN,expectedAccountId:owner._id,bookingId:multi.b._id,requestId:'multi-handover-time-0001',lineIndexes:[0,1],kind:'pickup',time:'11:00',expectedSnapshot:snapshotOf(multi.b,[]),reason:'Both items later pickup'};
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...multiArgs,token:'wrong'}),/unauthorized/);
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...multiArgs,expectedAccountId:other._id}),/Conversation unavailable/,'A Gaffer confirmation cannot cross the selected customer scope');
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...multiArgs,lineIndexes:[0,0]}),/valid items/);
 const multiResult=await operations.changeHandoverTimes.handler(ctx,multiArgs);assert.match(multiResult.detail,/Camera kit/);assert.match(multiResult.detail,/Lens/);assert(multi.b.lineItems.every(line=>line.pickupTime==='11:00'));
 assert.equal(multiResult.emailQueued,true,'The first applied change confirms that the email job was queued');
 const multiMessage=(h.tables.get('messages')??[]).find(m=>m.bookingId===multi.b._id);
 assert.deepEqual(multiMessage.meta,{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Camera kit',qty:2,date:'2030-10-01',fromTime:'10:00',toTime:'11:00'},{title:'Lens',qty:1,date:'2030-10-03',fromTime:'10:00',toTime:'11:00',imageSources:['/lens-approved.jpg']}],schedule:handoverScheduleFingerprint(multi.b,'pickup'),changeCount:2,unchangedListingCount:0});
 assert.doesNotMatch(multiResult.detail,/tags: internal camera/i,'Multi-item handover details hide internal search tags');assert.match(multi.b.lineItems[0].title,/tags: internal camera/,'Handover preserves the original title');
 const replayedHandover=await operations.changeHandoverTimes.handler(ctx,multiArgs);
 assert.equal(replayedHandover.replayed,true,'Retry identifies the existing handover receipt');
 assert.equal(replayedHandover.emailQueued,false,'Retry does not claim another email was queued');
 assert.equal((h.tables.get('rental_time_changes')??[]).filter(row=>row.bookingId===multi.b._id).length,1,'Retry is idempotent');
 const afterMulti=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',multi.b._id)).collect();await guard.assertRentalAllocation(ctx,multi.b,afterMulti);
 const returnArgs={...multiArgs,requestId:'multi-return-time-0001',lineIndexes:[1],kind:'return',time:'19:00',expectedSnapshot:snapshotOf(multi.b,[]),reason:'One item later return'};
 fence.state='locked';const lockedHandover=snapshot(multi);await assert.rejects(operations.changeHandoverTimes.handler(ctx,returnArgs),/recovery is in progress/);assert.equal(snapshot(multi),lockedHandover);fence.state='open';
 await operations.changeHandoverTimes.handler(ctx,returnArgs);assert.equal(multi.b.lineItems[0].returnTime,'18:00');assert.equal(multi.b.lineItems[1].returnTime,'19:00');
 assert.deepEqual((h.tables.get('messages')??[]).filter(m=>m.bookingId===multi.b._id).at(-1).meta,{kind:'rental_handover_applied',leg:'return',changes:[{title:'Lens',qty:1,date:'2030-10-04',fromTime:'18:00',toTime:'19:00',imageSources:['/lens-approved.jpg']}],schedule:handoverScheduleFingerprint(multi.b,'return'),changeCount:1,unchangedListingCount:1});
 const oneAlreadySet=fixture();
 Object.assign(oneAlreadySet.b.lineItems[0],{pickupTime:'10:00',returnTime:'18:00'});
 Object.assign(oneAlreadySet.b.lineItems[1],{pickupTime:'11:00',returnTime:'18:00'});
 for(const row of oneAlreadySet.reservations)Object.assign(row,window(oneAlreadySet.b.lineItems.find(line=>line.listingId===row.listingId)));
 await operations.changeHandoverTimes.handler(ctx,{...multiArgs,bookingId:oneAlreadySet.b._id,requestId:'multi-one-change-0001',expectedSnapshot:snapshotOf(oneAlreadySet.b,[])});
 assert.deepEqual((h.tables.get('messages')??[]).find(m=>m.bookingId===oneAlreadySet.b._id).meta,{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Camera kit',qty:2,date:'2030-10-01',fromTime:'10:00',toTime:'11:00'}],schedule:handoverScheduleFingerprint(oneAlreadySet.b,'pickup'),changeCount:1,unchangedListingCount:1},'An already matching item is not listed as a changed clock');
 const approvedTimeChange=fixture();for(const line of approvedTimeChange.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}for(const row of approvedTimeChange.reservations)Object.assign(row,window(approvedTimeChange.b.lineItems.find(line=>line.listingId===row.listingId)));
 const approvedTimeSnapshot=snapshotOf(approvedTimeChange.b,[]),approvedTimeRequest=h.put('rental_change_requests',{requestId:'approved-handover-request',accountId:owner._id,bookingId:approvedTimeChange.b._id,kind:'handover',detail:'A work call ends after the current slot.',requestedHandover:{lineIndexes:[1],kind:'return',time:'19:00'},requestedSnapshot:approvedTimeSnapshot,messageId:'approved-handover-message',createdAt:Date.now(),status:'approved'});
 const approvedTimeArgs={token:process.env.ADMIN_TOKEN,bookingId:approvedTimeChange.b._id,requestId:approvedTimeRequest.requestId,changeRequestId:approvedTimeRequest._id,lineIndexes:[1],kind:'return',time:'19:00',expectedSnapshot:approvedTimeSnapshot,reason:'Approved for 19:00 return'};
 const approvedTimeBefore=snapshot(approvedTimeChange),approvedMessageCount=(h.tables.get('messages')??[]).length,approvedEmailCount=(h.tables.get('rental_email_deliveries')??[]).length;
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...approvedTimeArgs,time:'20:00'}),/exact pickup or return time/,'An approved request cannot be changed to a time the renter did not accept');assert.equal(snapshot(approvedTimeChange),approvedTimeBefore);
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...approvedTimeArgs,expectedSnapshot:'stale-snapshot'}),/exact pickup or return time/,'An approved request cannot bypass its saved inventory snapshot');assert.equal(snapshot(approvedTimeChange),approvedTimeBefore);
 const approvedTimeResult=await operations.changeHandoverTimes.handler(ctx,approvedTimeArgs);assert.equal(approvedTimeChange.b.lineItems[1].returnTime,'19:00');assert.equal(approvedTimeChange.b.lineItems[0].returnTime,'18:00','Only the renter-selected item changes');assert.equal(approvedTimeRequest.execution.operation,'handover');assert.equal(approvedTimeRequest.execution.status,'applied');
 const appliedTimeSnapshot=snapshot(approvedTimeChange);assert.deepEqual(await operations.changeHandoverTimes.handler(ctx,approvedTimeArgs),{...approvedTimeResult,replayed:true,emailQueued:false});assert.equal(snapshot(approvedTimeChange),appliedTimeSnapshot,'Completed renter-approved application replays without duplicate booking, stock, chat or email writes');assert.equal((h.tables.get('messages')??[]).length,approvedMessageCount+1);assert.equal((h.tables.get('rental_email_deliveries')??[]).length,approvedEmailCount+1);
 const declinedTimeChange=fixture();const declinedTimeRequest=h.put('rental_change_requests',{requestId:'declined-handover-request',accountId:owner._id,bookingId:declinedTimeChange.b._id,kind:'handover',detail:'Return later requested.',requestedHandover:{lineIndexes:[0],kind:'return',time:'19:00'},requestedSnapshot:snapshotOf(declinedTimeChange.b,[]),messageId:'declined-handover-message',createdAt:Date.now(),status:'declined'});const declinedBefore=snapshot(declinedTimeChange);
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...approvedTimeArgs,bookingId:declinedTimeChange.b._id,requestId:declinedTimeRequest.requestId,changeRequestId:declinedTimeRequest._id,lineIndexes:[0]}),/approved request/,'A declined request cannot be applied');assert.equal(snapshot(declinedTimeChange),declinedBefore);
 assert.equal(multi.b.agreementSnapshot,signedAgreement,'Scheduling changes never rewrite the signed agreement snapshot');assert.deepEqual(multi.b.lineItems.map(line=>[line.start,line.end,line.qty,line.lineTotal]),originalDates,'Scheduling changes preserve dates, quantities and charges');assert.equal(multi.b.rmv2Revision,2);assert.equal(multi.b.rmv2SyncStatus,'pending');
 const fee=h.load('convex/lib/lateFee.ts').lateFeeQuote,returnedAt=h.load('shared/rentalWindow.ts').londonRentalInstant(end+2*day,'18:30');assert.equal(fee([{...multi.b.lineItems[1],returnTime:'18:00'}],null,returnedAt).amount,25);assert.equal(fee([multi.b.lineItems[1]],null,returnedAt).amount,0,'The new return slot determines later late-fee quotes');
 const manager=h.load('convex/rmv2_sync.ts').mapBookingForSync(multi.b,new Map(),new Map(),new Map());assert.equal(manager.revision,2);assert.deepEqual(manager.lineItems.map(line=>[line.pickupTime,line.returnTime]),[['11:00','18:00'],['11:00','19:00']],'Manager payload preserves separate item schedules');
 const {timeChangeScheduleCurrent}=h.load('convex/lib/rentalEmailQueue.ts');const timeMail=(h.tables.get('rental_email_deliveries')??[]).filter(row=>row.bookingId===multi.b._id&&row.kind==='time_change').at(-1);assert(timeChangeScheduleCurrent(multi.b,timeMail.changeSchedule,'return'));
 await h.load('convex/rentalEmailDelivery.ts').dispatchOne.handler(ctx,{deliveryId:timeMail._id});assert.equal(timeMail.state,'sending','Return change notice passes the actual freshness guard');
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...returnArgs,requestId:'multi-return-time-0002',time:'20:00'}),/rental changed/);
 await operations.changeHandoverTimes.handler(ctx,{...returnArgs,requestId:'multi-return-time-0003',time:'20:00',expectedSnapshot:snapshotOf(multi.b,[])});assert.equal(timeMail.state,'skipped','A newer return change supersedes an in-flight older notice');
 const afterReturn=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',multi.b._id)).collect();await guard.assertRentalAllocation(ctx,multi.b,afterReturn);
 const active=fixture();active.b.status='active';for(const line of active.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}for(const row of active.reservations){row.status='active';Object.assign(row,window(active.b.lineItems.find(line=>line.listingId===row.listingId)));}
 const activeIds=active.reservations.map(row=>row._id);const activeArgs={...returnArgs,bookingId:active.b._id,requestId:'active-return-time-0001',expectedSnapshot:snapshotOf(active.b,[])};
 const originalReturnTransfer = process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED;
 process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED = 'true';
 try {
   const custodyPreview = await operations.previewHandoverTimes.handler(ctx, activeArgs);
   assert.equal(custodyPreview.ok, false, 'A transferred return-time preview must reject missing handover before asking staff to approve');
   assert.match(custodyPreview.reason, /record the item handover/i);
   const partialCustody = fixture();
   partialCustody.b.status = 'active';
   partialCustody.b.pickedUpAt = Date.now();
   partialCustody.b.lineItems.forEach((line, index) => {
     Object.assign(line, { lineInstanceId: `00000000-0000-4000-8000-00000000000${index + 1}`, pickupTime: '10:00', returnTime: '18:00' });
   });
   for (const row of partialCustody.reservations) {
     const line = partialCustody.b.lineItems.find(item => item.listingId === row.listingId);
     Object.assign(row, window(line), { status: 'active', lineInstanceId: line.lineInstanceId });
   }
   const handoverReceipt = h.put('rental_handover_receipts', {
     bookingId: partialCustody.b._id, items: [{ lineInstanceId: partialCustody.b.lineItems[0].lineInstanceId, quantity: 1 }],
   });
   const checkCustody = () => operations.previewHandoverTimes.handler(ctx, { ...activeArgs, bookingId: partialCustody.b._id, lineIndexes: [0] });
   const partialPreview = await checkCustody();
   assert.equal(partialPreview.ok, false);
   assert.match(partialPreview.reason, /all units.*custody/i);
   handoverReceipt.items[0].quantity = 2;
   assert.equal((await checkCustody()).ok, true, 'An exact complete handover allows the return-time preview');
 } finally {
   if (originalReturnTransfer === undefined) delete process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED;
   else process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED = originalReturnTransfer;
 }
 await operations.changeHandoverTimes.handler(ctx,activeArgs);const activeAfter=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',active.b._id)).collect();assert.deepEqual(activeAfter.map(row=>row._id),activeIds,'Active physical reservations are updated in place');assert(activeAfter.every(row=>row.status==='active'),'Active custody stays active');await guard.assertRentalAllocation(ctx,active.b,activeAfter);
 const repeatedClock=await operations.previewHandoverTimes.handler(ctx,{...activeArgs});
 assert.equal(repeatedClock.ok,false,'An unchanged return time is unavailable at preview as well as apply');
 assert.match(repeatedClock.reason,/different time/);
 const projection=h.load('convex/rmv2_sync.ts').mapBookingForSync(active.b,new Map(),new Map([[String(active.u._id),active.u],[String(active.v._id),active.v]]),new Map(),activeAfter);assert.equal(projection.physicalReservations.find(row=>row.listingId===active.lens._id).returnTime,'19:00','Manager receives the changed item return time');
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...activeArgs,requestId:'active-pickup-time-0001',kind:'pickup',expectedSnapshot:snapshotOf(active.b,[])}),/upcoming rental/);
 const identifiedActive=fixture();
 identifiedActive.b.status='active';
 const identifiedKit={...identifiedActive.b.lineItems[0],lineInstanceId:'00000000-0000-4000-8000-000000000001',pickupTime:'10:00',returnTime:'18:00'};
 const secondKit={...identifiedKit,lineInstanceId:'00000000-0000-4000-8000-000000000002'};
 identifiedActive.b.lineItems=[identifiedKit,identifiedActive.b.lineItems[1],secondKit];
 identifiedActive.v.quantityOwned=20;
 const primaryRows=identifiedActive.reservations.filter(row=>row.listingId===identifiedKit.listingId);
 for(const row of identifiedActive.reservations){
   row.status='active';
   Object.assign(row,window(identifiedActive.b.lineItems.find(line=>line.listingId===row.listingId)));
 }
 for(const row of primaryRows){
   Object.assign(row,window(identifiedKit),{lineInstanceId:identifiedKit.lineInstanceId});
   h.put('reservations',{...row,_id:`reservations-second-${row.inventoryUnitId}`,lineInstanceId:secondKit.lineInstanceId});
 }
 await operations.changeHandoverTimes.handler(ctx,{...activeArgs,bookingId:identifiedActive.b._id,requestId:'identified-active-time-0001',lineIndexes:[0],expectedSnapshot:snapshotOf(identifiedActive.b,[])});
 assert.equal(identifiedActive.b.lineItems[0].returnTime,'19:00');
 assert.equal(identifiedActive.b.lineItems[1].pickupTime,null,'An unknown pickup remains unknown after the booking summary changes');
 assert.equal(identifiedActive.b.lineItems[1].returnTime,null,'An unknown return remains unknown after the booking summary changes');
 assert.equal(identifiedActive.b.lineItems[2].returnTime,'18:00');
 const identifiedRows=await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',identifiedActive.b._id)).collect();
 for(const row of identifiedRows.filter(row=>row.listingId===identifiedKit.listingId)){
   const line=row.lineInstanceId===identifiedKit.lineInstanceId?identifiedActive.b.lineItems[0]:secondKit;
   assert.equal(row.status,'active');
   assert.equal(row.end,window(line).end+3600000);
 }
 await guard.assertRentalAllocation(ctx,identifiedActive.b,identifiedRows);
 const mismatchedActive=fixture();
 mismatchedActive.b.status='active';
 const firstMismatchedKit={...mismatchedActive.b.lineItems[0],lineInstanceId:'00000000-0000-4000-8000-000000000003',pickupTime:'10:00',returnTime:'18:00'};
 const secondMismatchedKit={...firstMismatchedKit,lineInstanceId:'00000000-0000-4000-8000-000000000004'};
 mismatchedActive.b.lineItems=[firstMismatchedKit,mismatchedActive.b.lineItems[1],secondMismatchedKit];
 mismatchedActive.v.quantityOwned=20;
 for(const row of mismatchedActive.reservations){
   row.status='active';
   if(row.listingId===firstMismatchedKit.listingId){
     // The original aggregate is correct but all of this kit's physical units
     // are tagged to the first line. Moving it would leave the second line empty.
     Object.assign(row,window(firstMismatchedKit),{lineInstanceId:firstMismatchedKit.lineInstanceId,qty:row.qty*2});
   }
 }
 const mismatchedArgs={...activeArgs,bookingId:mismatchedActive.b._id,requestId:'mismatched-active-time-0001',lineIndexes:[0],expectedSnapshot:snapshotOf(mismatchedActive.b,[])};
 const mismatchedBefore=snapshot(mismatchedActive);
 const mismatchedPreview=await operations.previewHandoverTimes.handler(ctx,mismatchedArgs);
 assert.equal(mismatchedPreview.ok,false,'An active change cannot preview as available if the resulting physical ledger disagrees');
 assert.match(mismatchedPreview.reason,/inventory mapping changed/);
 await assert.rejects(operations.changeHandoverTimes.handler(ctx,mismatchedArgs),/inventory mapping changed/);
 assert.equal(snapshot(mismatchedActive),mismatchedBefore,'A mismatched active change does not write rental, stock, messages or jobs');
 Object.assign(mismatchedActive.b,{paidConfirmedAt:Date.now()-1,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-1,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
 h.put('sessions',{token:'allocation-owner-renter-session',accountId:owner._id,expiresAt:Date.now()+60000});
 const renterPreview=await operations.renterHandoverPreview.handler(ctx,{
   token:'allocation-owner-renter-session',bookingId:mismatchedActive.b._id,lineIndexes:[0],kind:'return',time:'19:00',reason:'Change the return time',
 });
 assert.equal(renterPreview.ok,false);
 assert.match(renterPreview.reason,/inventory mapping changed/,'The renter preview shares the same physical ledger gate');
 const partial=fixture();partial.b.status='active';partial.reservations[0].status='returned';const partialBefore=snapshot(partial);await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...activeArgs,bookingId:partial.b._id,requestId:'partial-return-time-0001',expectedSnapshot:snapshotOf(partial.b,[])}),/returned or extended/);assert.equal(snapshot(partial),partialBefore,'Partial returns are never guessed');
 const ambiguousActive=fixture();ambiguousActive.b.status='active';ambiguousActive.v.quantityOwned=20;for(const line of ambiguousActive.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}ambiguousActive.b.lineItems.push({...ambiguousActive.b.lineItems[0]});for(const row of ambiguousActive.reservations){row.status='active';Object.assign(row,window(ambiguousActive.b.lineItems.find(line=>line.listingId===row.listingId)));}for(const row of ambiguousActive.reservations.filter(row=>row.listingId===ambiguousActive.kit._id))h.put('reservations',{...row,_id:undefined});const ambiguousBefore=snapshot(ambiguousActive);await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...activeArgs,bookingId:ambiguousActive.b._id,requestId:'ambiguous-return-time-0001',lineIndexes:[0],expectedSnapshot:snapshotOf(ambiguousActive.b,[])}),/cannot be distinguished/);assert.equal(snapshot(ambiguousActive),ambiguousBefore,'Partially changing indistinguishable physical allocations fails closed');
 const duplicatePreview=await operations.previewHandoverTimes.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:ambiguousActive.b._id,lineIndexes:[0],kind:'return',time:'19:00',reason:'Change the return time'});assert.equal(duplicatePreview.ok,false);assert.match(duplicatePreview.reason,/cannot be distinguished/,'The preview and mutation share the same ambiguity guard');
 const allDuplicates=await operations.previewHandoverTimes.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:ambiguousActive.b._id,lineIndexes:[0,2],kind:'return',time:'19:00',reason:'Change both return times'});assert.equal(allDuplicates.ok,true,allDuplicates.reason);
 ambiguousActive.b.lineItems[2].title='Updated camera title';const renamedBefore=snapshot(ambiguousActive);await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...activeArgs,bookingId:ambiguousActive.b._id,requestId:'renamed-return-time-0001',lineIndexes:[0,2],expectedSnapshot:allDuplicates.controlsSnapshot}),/rental changed/i,'A reviewed selection cannot be applied after a line title changes');assert.equal(snapshot(ambiguousActive),renamedBefore,'Stale selection causes no booking or stock changes');
 const precisionState=sharedStock;precisionState.cursor=JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt:Date.now()});const precise=fixture();const preciseWindow=h.load('convex/lib/stockWindows.ts').stockWindow;for(const line of precise.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}for(const row of precise.reservations)Object.assign(row,preciseWindow(precise.b.lineItems.find(line=>line.listingId===row.listingId),true));const overlapWindow=preciseWindow({start:end,end,pickupTime:'19:00',returnTime:'22:00'},true);h.put('reservations',{bookingId:'different-booking',inventoryUnitId:precise.u._id,...overlapWindow,qty:7,status:'confirmed',source:'site'});const preciseBefore=snapshot(precise);await assert.rejects(operations.changeHandoverTimes.handler(ctx,{...returnArgs,bookingId:precise.b._id,requestId:'precise-return-conflict-0001',lineIndexes:[0],time:'20:00',expectedSnapshot:snapshotOf(precise.b,[])}),/reserved/);assert.equal(snapshot(precise),preciseBefore,'Precise return-time conflicts cannot change allocations');precisionState.cursor=JSON.stringify({checkedAt:Date.now()});
 const guestPickup=fixture();guestPickup.b.accountId=undefined;guestPickup.b.guestEmail='unlinked-renter@qa.invalid';for(const line of guestPickup.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}for(const row of guestPickup.reservations)Object.assign(row,window(guestPickup.b.lineItems.find(line=>line.listingId===row.listingId)));
 const guestChangeArgs={...timeArgs,bookingId:guestPickup.b._id,requestId:'guest-time-change-0001',expectedSnapshot:snapshotOf(guestPickup.b,[])};await operations.changePickupTime.handler(ctx,guestChangeArgs);
 assert.equal((h.tables.get('messages')??[]).filter(message=>message.bookingId===guestPickup.b._id).length,0,'Unlinked renters do not receive an inaccessible account-chat message');
 const guestChangeEmail=(h.tables.get('rental_email_deliveries')??[]).find(message=>message.bookingId===guestPickup.b._id&&message.kind==='time_change');assert.ok(guestChangeEmail,'Unlinked renters receive a durable booking-bound email update');assert.match(guestChangeEmail.changeDetail,/10:00 to 11:00/);
 assert.ok((h.tables.get('rental_time_changes')??[]).some(change=>change.bookingId===guestPickup.b._id),'The booking-bound update is recorded for the admin audit trail');
 const conflictTime=fixture();for(const line of conflictTime.b.lineItems){line.pickupTime='12:00';line.returnTime='18:00';}for(const row of conflictTime.reservations)Object.assign(row,window(conflictTime.b.lineItems.find(line=>line.listingId===row.listingId)));
 h.put('reservations',{bookingId:'other-time-booking',inventoryUnitId:conflictTime.u._id,start:window({...conflictTime.b.lineItems[0],pickupTime:'10:00',returnTime:'11:00',end:start}).start,end:window({...conflictTime.b.lineItems[0],pickupTime:'10:00',returnTime:'11:00',end:start}).end,qty:7,status:'confirmed',source:'site'});
 const conflictTimeArgs={...timeArgs,bookingId:conflictTime.b._id,requestId:'time-change-conflict-0001',pickupTime:'10:00',expectedSnapshot:snapshotOf(conflictTime.b,[])};const conflictTimeBefore=snapshot(conflictTime);
 await assert.rejects(operations.changePickupTime.handler(ctx,conflictTimeArgs),/reserved/);assert.equal(snapshot(conflictTime),conflictTimeBefore,'Conflicting pickup does not update rental, reservations or messages');
 const held=fixture();for(const line of held.b.lineItems){line.pickupTime='10:00';line.returnTime='18:00';}for(const row of held.reservations)Object.assign(row,window(held.b.lineItems.find(line=>line.listingId===row.listingId)));
 Object.assign(held.b,{securityHoldPolicyVersion:'2026-10-pickup-hold-v1',depositHoldAmount:100,stripeDepositIntentId:'pi_existing',securityHoldDueAt:h.load('shared/pickupSecurity.ts').pickupHoldAt(held.b)});
 const heldBefore=snapshot(held);await assert.rejects(operations.changePickupTime.handler(ctx,{...timeArgs,bookingId:held.b._id,requestId:'time-change-held-test-0001',expectedSnapshot:snapshotOf(held.b,[])}),/existing security authorisation/);assert.equal(snapshot(held),heldBefore,'Existing authorisation blocks pickup change without edits');
 const thread=(h.tables.get('chat_threads')??[]).find(t=>t.bookingId===valid.b._id);assert.equal(thread.accountId,owner._id,'Changed email does not transfer permanent rental ownership');
 const remove=fixture(),removeBefore=snapshot(remove);await assert.rejects(removal(remove),/does not settle the rental price/);assert.equal(snapshot(remove),removeBefore,'Standalone removal is always rejected without changing price, stock, chat or lifecycle state');
 const conflict=fixture();h.put('reservations',{bookingId:'another-rental',inventoryUnitId:conflict.u._id,start:start+10*day,end:end+10*day,qty:8,status:'confirmed',source:'site'});const before=snapshot(conflict);await assert.rejects(reschedule(conflict),/already reserved/);assert.equal(snapshot(conflict),before);

 const reviewed=fixture(),reviewArgs={token:process.env.ADMIN_TOKEN,bookingId:reviewed.b._id,start:start+10*day,reason:'Reviewed date change'};
 const missingSnapshotBefore=snapshot(reviewed);await assert.rejects(operations.reschedule.handler(ctx,reviewArgs),/Review the current rental/,'Direct callers cannot bypass the reviewed-rental snapshot');assert.equal(snapshot(reviewed),missingSnapshotBefore);
 const reviewedBefore=snapshot(reviewed);const proposal=await operations.previewReschedule.handler(ctx,reviewArgs);assert.equal(proposal.ok,true);assert.equal(snapshot(reviewed),reviewedBefore,'Date review never mutates rentals, messages or jobs');
 await assert.rejects(operations.previewReschedule.handler(ctx,{...reviewArgs,token:'renter'}),/Unauthorized/);
 reviewed.b.total+=1;const afterChange=snapshot(reviewed);await assert.rejects(operations.reschedule.handler(ctx,{...reviewArgs,expectedSnapshot:proposal.controlsSnapshot}),/rental changed/);assert.equal(snapshot(reviewed),afterChange,'Stale operator review cannot update dates');
 const gafferAction=fixture(),gafferPreviewArgs={token:process.env.ADMIN_TOKEN,accountId:owner._id,bookingId:gafferAction.b._id,start:start+10*day},gafferBefore=snapshot(gafferAction);
 const gafferPreview=await operations.previewAdminGafferDate.handler(ctx,gafferPreviewArgs);assert.equal(gafferPreview.outcome,'available');assert.equal(typeof gafferPreview.controlsSnapshot,'string');assert.equal(snapshot(gafferAction),gafferBefore,'Gaffer date preview is read-only');
 await assert.rejects(operations.reschedule.handler(ctx,{token:process.env.ADMIN_TOKEN,expectedAccountId:other._id,bookingId:gafferAction.b._id,start:gafferPreview.start,reason:'Owner approved date change',expectedSnapshot:gafferPreview.controlsSnapshot}),/Conversation unavailable/,'A Gaffer confirmation cannot cross the selected customer scope');
 const gafferApplied=await operations.reschedule.handler(ctx,{token:process.env.ADMIN_TOKEN,expectedAccountId:owner._id,bookingId:gafferAction.b._id,start:gafferPreview.start,reason:'Owner approved date change',expectedSnapshot:gafferPreview.controlsSnapshot});
 assert.equal(gafferApplied.status,'applied');assert.equal(gafferAction.b.lineItems[0].start,gafferPreview.start,'The confirmed Gaffer proposal shifts every item to the previewed date');
 assert.equal((h.tables.get('messages')??[]).some(message=>message.bookingId===gafferAction.b._id&&message.text.includes('Owner approved date change')),true,'The existing date mutation records the admin reason in rental chat');
 await assert.rejects(operations.reschedule.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:gafferAction.b._id,start:gafferPreview.start+day,reason:'Owner approved another change',expectedSnapshot:gafferPreview.controlsSnapshot}),/rental changed/,'A stale Gaffer confirmation cannot apply against an earlier preview');
 const concurrent=fixture(),concurrentArgs={token:process.env.ADMIN_TOKEN,bookingId:concurrent.b._id,start:start+10*day,reason:'First agreed date change'};
 const concurrentPreview=await operations.previewReschedule.handler(ctx,concurrentArgs);assert.equal(concurrentPreview.ok,true);
 await operations.reschedule.handler(ctx,{...concurrentArgs,expectedSnapshot:concurrentPreview.controlsSnapshot});
 const afterFirst=JSON.stringify({booking:concurrent.b,reservations:await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',concurrent.b._id)).collect(),jobs:jobs.length,messages:(h.tables.get('messages')??[]).length});
 await assert.rejects(operations.reschedule.handler(ctx,{...concurrentArgs,start:start+12*day,reason:'Second stale date change',expectedSnapshot:concurrentPreview.controlsSnapshot}),/rental changed/,'A second operator cannot apply dates against the earlier reviewed snapshot');
 assert.equal(JSON.stringify({booking:concurrent.b,reservations:await h.db.query('reservations').withIndex('by_booking',q=>q.eq('bookingId',concurrent.b._id)).collect(),jobs:jobs.length,messages:(h.tables.get('messages')??[]).length}),afterFirst,'A stale concurrent request changes no booking, stock, messages, or jobs');
 for(const [label,changeOwner] of [['account transfer',target=>{target.accountId=other._id}],['rental email change',target=>{target.guestEmail='different-owner@example.invalid'}]]) {
   const transferred=fixture(),args={token:process.env.ADMIN_TOKEN,bookingId:transferred.b._id,start:start+10*day,reason:'Agreed date adjustment'};
   const beforeTransfer=await operations.previewReschedule.handler(ctx,args);assert.equal(beforeTransfer.ok,true);
   changeOwner(transferred.b);const afterTransfer=snapshot(transferred);
   await assert.rejects(operations.reschedule.handler(ctx,{...args,expectedSnapshot:beforeTransfer.controlsSnapshot}),/rental changed/,`${label} invalidates the earlier direct-admin review`);
   assert.equal(snapshot(transferred),afterTransfer,`${label} cannot move stock, notify another customer or alter the rental`);
 }
 const structured=fixture(),structuredArgs={token:process.env.ADMIN_TOKEN,bookingId:structured.b._id,start:start+12*day,reason:'Renter requested a date shift'};
 const renterProposal=await operations.previewReschedule.handler(ctx,structuredArgs);assert.equal(renterProposal.ok,true);
 const approvedDateRequest=h.put('rental_change_requests',{requestId:'structured-date-request-0001',accountId:owner._id,bookingId:structured.b._id,kind:'dates',detail:structuredArgs.reason,messageId:'structured-date-message',createdAt:Date.now(),status:'approved',requestedStart:structuredArgs.start,requestedEnd:renterProposal.end,requestedSnapshot:renterProposal.controlsSnapshot});
 const structuredBefore=snapshot(structured);
 await assert.rejects(operations.reschedule.handler(ctx,{...structuredArgs,start:structuredArgs.start+day,expectedSnapshot:renterProposal.controlsSnapshot,changeRequestId:approvedDateRequest._id}),/exact dates the renter requested/);
 await assert.rejects(operations.reschedule.handler(ctx,{...structuredArgs,expectedSnapshot:'forged-or-stale-snapshot',changeRequestId:approvedDateRequest._id}),/exact dates the renter requested/);
 assert.equal(snapshot(structured),structuredBefore,'An admin cannot silently change the renter proposal or bypass its snapshot');
 const originalGuestEmail=structured.b.guestEmail;structured.b.guestEmail='replacement-renter@example.invalid';const structuredEmailChange=snapshot(structured);
 await assert.rejects(operations.reschedule.handler(ctx,{...structuredArgs,expectedSnapshot:renterProposal.controlsSnapshot,changeRequestId:approvedDateRequest._id}),/rental changed/,'An approved request cannot use the previous rental contact');
 assert.equal(snapshot(structured),structuredEmailChange);structured.b.guestEmail=originalGuestEmail;
 structured.b.accountId=other._id;const structuredOwnerChange=snapshot(structured);
 await assert.rejects(operations.reschedule.handler(ctx,{...structuredArgs,expectedSnapshot:renterProposal.controlsSnapshot,changeRequestId:approvedDateRequest._id}),/approved request/,'An approved request cannot transfer to another account');
 assert.equal(snapshot(structured),structuredOwnerChange);structured.b.accountId=owner._id;
 await operations.reschedule.handler(ctx,{...structuredArgs,expectedSnapshot:renterProposal.controlsSnapshot,changeRequestId:approvedDateRequest._id});
 assert.equal(Math.min(...structured.b.lineItems.map(line=>line.start)),structuredArgs.start,'The approved exact renter proposal is applied');
 assert.equal(approvedDateRequest.execution.status,'applied');
 const staged = fixture();
 const stagedArgs = {
   token: process.env.ADMIN_TOKEN, bookingId: staged.b._id, start: start + 10 * day,
   reason: 'Reviewed date change', expectedSnapshot: controlsSnapshot(staged),
 };
 const originalStaged = snapshot(staged);
 process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED = "true";
 try {
   await assert.rejects(operations.reschedule.handler(ctx, stagedArgs), /shared stock authority is not ready/);
   assert.equal(snapshot(staged), originalStaged, "An explicitly enabled but unavailable handoff cannot take the old local-only route");
 } finally { delete process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED; }
 const { rescheduleRequestKey } = h.load("convex/lib/rentalRequestExecution.ts");
 const operationId = "fixture-staged-date-change";
 staged.b.activeDateStockTransferId = operationId;
 const stagedTransfer = h.put("rental_date_stock_transfers", {
   operationId, bookingId: staged.b._id, targetStart: stagedArgs.start, targetEnd: stagedArgs.start + 3 * day,
   sourceSnapshot: stagedArgs.expectedSnapshot, status: "preparing",
   changeOperationKey: rescheduleRequestKey(stagedArgs.start, undefined, undefined, stagedArgs.reason),
 });
 const stagedBeforeReplay = snapshot(staged);
 assert.deepEqual(await operations.reschedule.handler(ctx, stagedArgs), {
   status: "pending", operationId, targetStart: stagedTransfer.targetStart, targetEnd: stagedTransfer.targetEnd,
 });
 await assert.rejects(operations.reschedule.handler(ctx, { ...stagedArgs, start: stagedArgs.start + day }), /Another date change is still syncing/);
 stagedTransfer.status = "review";
 assert.equal((await operations.reschedule.handler(ctx, stagedArgs)).status, "needs_review");
 assert.equal(snapshot(staged), stagedBeforeReplay, "Only the exact previously saved operation can be checked; neither check modifies stock, dates or messages");
 const unavailablePreview=fixture();h.put('reservations',{bookingId:'preview-other',inventoryUnitId:unavailablePreview.u._id,start:start+10*day,end:end+10*day,qty:8,status:'confirmed',source:'site'});const blockedBefore=snapshot(unavailablePreview);const blocked=await operations.previewReschedule.handler(ctx,{...reviewArgs,bookingId:unavailablePreview.b._id});assert.equal(blocked.ok,false);assert.match(blocked.reason,/reserved/);assert.equal(snapshot(unavailablePreview),blockedBefore);

 process.env.INBOUND_REPLY_ADDRESS='support@resend-inbox.example.invalid';const mail=[];h.setMock('./mailer',{sendBusinessMailTracked:async message=>{mail.push(message);return {sent:true,ambiguous:false,resendEmailId:`resend-${message.deliveryKey}`}}});h.setMock('./lib/mailer',{sendMail:async(...args)=>mail.push(args.at(-1)),OWNER_EMAIL:()=> 'owner@qa.invalid'});const notify=h.load('convex/notify.ts'),emailInbox=h.load('convex/emailInbox.ts');const emailCtx={...ctx,runQuery:async(ref,a)=>{if(ref==='emailInbox.beforeRentalRescheduleEmail')return emailInbox.beforeRentalRescheduleEmail.handler(emailCtx,a);assert.equal(ref,'rentalOperations.changeRecipient');return operations.changeRecipient.handler(ctx,a)},runMutation:async(ref,a)=>{if(ref==='emailInbox.prepareRentalContextEmail')return emailInbox.prepareRentalContextEmail.handler(emailCtx,a);if(ref==='emailInbox.finishRentalContextEmail')return emailInbox.finishRentalContextEmail.handler(emailCtx,a);throw Error(`Unexpected email mutation ${ref}`)}};
 await notify.changeEmail.handler(emailCtx,{bookingId:valid.b._id,kind:'equipment updated',detail:'<script>unsafe</script>'});assert.equal(mail[0].to,owner.email);assert(mail[0].html.includes('&lt;script&gt;unsafe&lt;/script&gt;'));assert(!mail[0].html.includes('<script>'));assert(mail[0].html.includes(`/account?rental=${valid.b._id}#chat`));assert.match(mail[0].replyTo,/^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);assert.match(mail[0].deliveryKey,/^rental-context:rental-change:/);
 await notify.changeEmail.handler(emailCtx,{bookingId:valid.b._id,kind:'equipment updated',detail:'<script>unsafe</script>'});assert.equal(mail.length,1,'A retried booking change reuses its durable outbox record');
 valid.b.accountId=other._id;await notify.changeEmail.handler(emailCtx,{bookingId:valid.b._id,expectedAccountId:owner._id,kind:'equipment updated'});assert.equal(mail.length,1,'A queued equipment email cannot be redirected to a replacement owner');valid.b.accountId=owner._id;
 const absent=fixture(),jobsBeforeAbsent=jobs.length;await reschedule(absent);const absentTask=jobs.slice(jobsBeforeAbsent).find(job=>job[1]==='notify.changeEmail'&&job[2].bookingId===absent.b._id);assert(absentTask,'A reschedule queues a task bound to its current owner');absent.b.accountId='deleted-account';await notify.changeEmail.handler(emailCtx,absentTask[2]);assert.equal(mail.length,1,'A scheduled task with a missing permanent owner cannot send or fall back to another account mailbox');
 const legacy=fixture();legacy.b.accountId=undefined;await notify.changeEmail.handler(emailCtx,{bookingId:legacy.b._id,kind:'kit updated'});assert.equal(mail[1].to,other.email,'Legacy booking keeps compatible verified email ownership');assert.match(mail[1].replyTo,/^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);
 const moving=fixture(),moveJobOffset=jobs.length;
 await reschedule(moving);
 const queuedMove=jobs.slice(moveJobOffset).find(([,ref,args])=>ref==='notify.changeEmail'&&args.bookingId===moving.b._id)[2];
 const committedLines=moving.b.lineItems;
 const mailBeforeMoves=mail.length;
 const {expectedAccountId:unboundOwner,rescheduleDates:unboundDates,...oldQueuedMove}=queuedMove;
 assert.equal(unboundOwner,owner._id);
 assert(unboundDates);
 await notify.changeEmail.handler(emailCtx,oldQueuedMove);
 assert.equal(mail.length,mailBeforeMoves,'legacy queued date notices without owner/date evidence cannot send');
 try {
   moving.b.lineItems=committedLines.map(line=>({...line,start:line.start+day,end:line.end+day}));
   await notify.changeEmail.handler(emailCtx,queuedMove);
   assert.equal(mail.length,mailBeforeMoves,'an older reschedule email cannot confirm dates already superseded');
 } finally {moving.b.lineItems=committedLines;}
 const originalAccount=moving.b.accountId;
 moving.b.accountId=other._id;
 await notify.changeEmail.handler(emailCtx,queuedMove);
 assert.equal(mail.length,mailBeforeMoves,'a delayed reschedule email cannot move to another owner');
 moving.b.accountId=originalAccount;
 const originalMoveStatus=moving.b.status;
 moving.b.status='cancelled';
 await notify.changeEmail.handler(emailCtx,queuedMove);
 assert.equal(mail.length,mailBeforeMoves,'a cancelled rental cannot send an older new-dates confirmation');
 moving.b.status=originalMoveStatus;
 moving.b.cancellationDecision={key:'fixture-pending-cancel'};
 await notify.changeEmail.handler(emailCtx,queuedMove);
 assert.equal(mail.length,mailBeforeMoves,'an in-progress cancellation suppresses the delayed notice');
 delete moving.b.cancellationDecision;
 const racedEmailCtx={...emailCtx,runMutation:async (ref,args)=>{
   if(ref!=='emailInbox.prepareRentalContextEmail')return emailCtx.runMutation(ref,args);
   moving.b.activeDateStockTransferId='more-recent-transfer';
   try {return await emailInbox.prepareRentalContextEmail.handler(racedEmailCtx,args);}
   finally {delete moving.b.activeDateStockTransferId;}
 }};
 await notify.changeEmail.handler(racedEmailCtx,queuedMove);
 assert.equal(mail.length,mailBeforeMoves,'the outbox claim checks for a newer stock transfer after the recipient lookup');
 await notify.changeEmail.handler(emailCtx,queuedMove);
 await notify.changeEmail.handler(emailCtx,queuedMove);
 assert.equal(mail.length,mailBeforeMoves+1,'the current reschedule sends exactly once');
 const restoredMove=async()=>{
   const previousMessage=await h.db.get(queuedMove.rescheduleMessageId);
   h.put('messages',{bookingId:moving.b._id,accountId:owner._id,sender:'system',at:previousMessage.at+1,meta:{kind:'rental_dates_updated',dateFingerprint:'temporary-other-dates'},text:'Moved to other dates'});
   return h.put('messages',{bookingId:moving.b._id,accountId:owner._id,sender:'system',at:previousMessage.at+2,meta:previousMessage.meta,text:'Restored previous dates'});
 };
 const racingBooking=fixture(),racingJobs=jobs.length;
 await reschedule(racingBooking);
 const racingMove=jobs.slice(racingJobs).find(([,ref,args])=>ref==='notify.changeEmail'&&args.bookingId===racingBooking.b._id)[2];
 let restoredNotice;
 const dispatchRace={...emailCtx,runQuery:async(ref,args)=>{
   if(ref==='emailInbox.beforeRentalRescheduleEmail'){
     const original=await h.db.get(racingMove.rescheduleMessageId);
     h.put('messages',{bookingId:racingBooking.b._id,accountId:owner._id,sender:'system',at:original.at+1,meta:{kind:'rental_dates_updated',dateFingerprint:'temporary-other-dates'},text:'Moved to other dates'});
     restoredNotice=h.put('messages',{bookingId:racingBooking.b._id,accountId:owner._id,sender:'system',at:original.at+2,meta:original.meta,text:'Restored previous dates'});
   }
   return emailCtx.runQuery(ref,args);
 }};
 await notify.changeEmail.handler(dispatchRace,racingMove);
 assert.equal(mail.length,mailBeforeMoves+1,'A newer reschedule after claiming prevents the old email from sending even if its dates match');
 await notify.changeEmail.handler(emailCtx,racingMove);
 assert.equal(mail.length,mailBeforeMoves+1,'An older scheduled task cannot reclaim the send');
 await notify.changeEmail.handler(emailCtx,{...racingMove,rescheduleMessageId:restoredNotice._id});
 assert.equal(mail.length,mailBeforeMoves+2,'The newest occurrence can send after the obsolete claim is suppressed');
 const restoredExisting=await restoredMove();
 await notify.changeEmail.handler(emailCtx,{...queuedMove,rescheduleMessageId:restoredExisting._id});
 assert.equal(mail.length,mailBeforeMoves+3,'A new confirmation of identical dates uses a new provider key');
 console.log('PASS actual reschedule/allocation handlers: changed kit mappings, quantities, periods, listing identity, missing/invalid and unresolved holds preserve original state; split equivalent reservations accepted; exact mixed-period kit moves, unchanged charges, standalone price-changing removal blocked, permanent account chat linking and occupied-date rejection. Synthetic database; no provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});

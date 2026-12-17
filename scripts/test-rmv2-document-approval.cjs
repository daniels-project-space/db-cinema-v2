const assert=require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
setMock('../../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:true});
setMock('./lib/rentalSwapAuthority',{swapAuthorityAvailable:()=>true});
process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL='true';
const {seedVerificationFiles}=require('./lib/verificationFiles.cjs');
const feed=load('convex/rmv2_sync.ts');
const account=put('accounts',{email:'approval@example.invalid'});
const listing=put('listings',{title:'Sony FX3',itemType:'camera-body',components:[]});
const booking=put('bookings',{accountId:account._id,status:'confirmed',paidConfirmedAt:Date.now(),idVerifyStatus:'verified',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifiedAt:Date.now(),verificationExpiresAt:Date.now()+90*86400000,diditSessionId:'actual-test-binding',verificationProvider:'didit',depositHoldAmount:100,depositHoldStatus:'scheduled',lineItems:[{listingId:listing._id,title:listing.title,start:Date.now()+2*86400000,end:Date.now()+3*86400000,pickupTime:'10:00',qty:1}]});
const archive=put('verification_archives',{bookingId:booking._id,accountId:account._id,sessionId:booking.diditSessionId,status:'complete'});
const files=seedVerificationFiles(put,archive);
const projection=()=>feed.forRmv2SyncOne.handler({db},{bookingId:booking._id});
(async()=>{
 const unit=put('inventory_units',{rmv2ItemId:'fixture-master-body'});
 const window={reservationId:null,inventoryUnitId:unit._id,managerItemId:unit.rmv2ItemId,start:booking.lineItems[0].start,end:booking.lineItems[0].end,quantity:1};
 const reservation=put('reservations',{bookingId:booking._id,inventoryUnitId:unit._id,listingId:listing._id,start:window.start,end:window.end,qty:1,source:'site',status:'confirmed'});
 window.reservationId=reservation._id;
 const claim=put('booking_stock_claims',{bookingId:booking._id,state:'applied',bookingRevision:1,appliedAt:Date.now(),managerRequestId:`booking_${booking._id}`,fingerprint:'fixture-stock-fingerprint',windows:[window]});
 booking.idVerifyStatus='processing';
 const waiting=await projection();
 assert.equal(waiting.stockApplicationReceipt,undefined,'An unarchived confirmation can mirror while its existing Manager claim stays held');
 assert.equal(claim.acknowledgedAt,undefined);
 booking.idVerifyStatus='verified';
 assert.equal((await projection()).stockApplicationReceipt?.fingerprint,claim.fingerprint,'Approved archive attaches the exact claim receipt on the next projection');
 for (const [status, rowStatus] of [['cancelled','cancelled'],['returned','returned']]) {
   await db.patch(booking._id,{status});
   await db.patch(reservation._id,{status:rowStatus});
   const terminal = await projection();
   assert.equal(terminal.status,status);
   assert.equal(terminal.stockApplicationReceipt,undefined,'An older conversion receipt must not block a terminal stock release');
 }
 await db.patch(booking._id,{status:'confirmed'});
 await db.patch(reservation._id,{status:'confirmed'});
 claim.acknowledgedAt=Date.now();
 let row=await projection();assert.equal(row.verification.documentsApproved,true);assert.equal(row.verification.securityReady,false);assert.equal(row.verification.approved,false,'Scheduled hold never pretends collection is ready');
 for(const [label,fields] of [['future decision',{idVerifiedAt:Date.now()+86400000}],['untrusted source',{idVerificationSource:'manual'}],['incomplete checks',{verificationChecks:{identity:'approved',selfie:'approved',address:'review'}}]]){
  const snapshot={idVerifiedAt:booking.idVerifiedAt,idVerificationSource:booking.idVerificationSource,verificationChecks:booking.verificationChecks};
  Object.assign(booking,fields);row=await projection();assert.equal(row.verification.documentsApproved,false,`${label} cannot be exported as an approved verification`);assert.equal(row.verification.approved,false);Object.assign(booking,snapshot);
 }
 booking.depositHoldStatus='held';booking.depositHoldExpiresAt=Date.now()+86400000;row=await projection();assert.equal(row.verification.approved,true);
 booking.accountAccessRequired=true;booking.accountAccessEmailVerifiedAt=undefined;
 row=await projection();assert.equal(row.verification.accountId,null,'A missing booking-specific ownership proof never exposes account access');
 assert.equal(row.verification.documentsApproved,false,'An active source-level fence still withholds document approval until it is satisfied');
 assert.equal(row.verification.approved,false,'The source-level fence cannot authorize collection');
 const readyWithoutOwnership=feed.mapBookingForSync(booking,new Map(),new Map(),new Map(),[],[],
   {archiveReady:true,sourceReady:true,requiresDroneLicence:false,accountId:null,sessionId:booking.diditSessionId});
 assert.equal(readyWithoutOwnership.verification.documentsApproved,true,'Independently verified documents remain approved when only account ownership is missing');
 assert.equal(readyWithoutOwnership.verification.approved,false,'Document approval cannot bypass booking-specific ownership for collection');
 booking.accountAccessRequired=false;
 const {_id:sourceId,_creationTime:sourceCreation,...sourceFields}=booking;
 const reused=put('bookings',{...sourceFields,idVerificationSource:'reused_didit',verificationReusedFrom:sourceId});
 const reusedProjection=()=>feed.forRmv2SyncOne.handler({db},{bookingId:reused._id});
 assert.equal((await reusedProjection()).verification.approved,true,'a valid reused source is approved in the Manager feed');
 booking.idVerifyStatus='rejected';
 const revokedProjection=await reusedProjection();assert.equal(revokedProjection.verification.documentsApproved,false,'a revoked source cannot export stale dependent document approval');assert.equal(revokedProjection.verification.approved,false,'a revoked source cannot authorize Manager handover');
 booking.idVerifyStatus='verified';assert.equal((await reusedProjection()).verification.approved,true,'restoring the same approved source re-enables the projection');
 const paidAt=booking.paidConfirmedAt;booking.paidConfirmedAt=undefined;row=await projection();assert.equal(row.verification.documentsApproved,true,'verified documents can remain visible before payment confirmation');assert.equal(row.verification.approved,false,'missing payment confirmation must not authorize handover in Rental Manager');booking.paidConfirmedAt=paidAt;
 booking.depositHoldExpiresAt=Date.now()-1;row=await projection();assert.equal(row.verification.documentsApproved,true);assert.equal(row.verification.approved,false);
 booking.stripeDepositIntentId='old-authorisation';booking.rmv2Revision=7;
 const queued=[];
 const replacement={bookingId:booking._id,oldIntentId:'old-authorisation',newIntentId:'renewed-authorisation',expiresAt:Date.now()+86400000};
 const mutationCtx={db,scheduler:{runAfter:async(_delay,reference,args)=>{queued.push({reference,args})}}};
 const bookingHandlers=load('convex/bookings.ts');
 assert.equal(await bookingHandlers.replaceHold.handler(mutationCtx,replacement),true);
 row=await projection();assert.equal(row.revision,8);assert.equal(row.verification.documentsApproved,true);assert.equal(row.verification.approved,true,'A renewed live hold restores collection approval at a new source revision');
 assert.equal(queued.filter(job=>job.reference==='rmv2_webhook.push'&&job.args.bookingId===booking._id).length,1);
 assert.equal(queued.filter(job=>job.reference==='rentalChatReminders.recover').length,1);
 assert.equal(await bookingHandlers.replaceHold.handler(mutationCtx,replacement),false);
 assert.equal((await projection()).revision,8);assert.equal(queued.length,2,'Repeated renewal receipt cannot resend the same transition');
 booking.idVerifiedAt=Date.now()-91*86400000;booking.verificationExpiresAt=booking.idVerifiedAt+90*86400000;
 for(const status of ['confirmed','active','returned']){booking.status=status;row=await projection();assert.equal(row.verification.documentsApproved,true,`the recorded ${status} rental approval survives account reuse expiry`)}
 booking.status='pending_verification';row=await projection();assert.equal(row.verification.documentsApproved,false,'an expired pass cannot approve a pending rental');assert.equal(row.verification.approved,false);
 booking.status='confirmed';booking.idVerifiedAt=Date.now();booking.verificationExpiresAt=booking.idVerifiedAt+90*86400000;await db.delete(files[0].storageId);row=await projection();assert.equal(row.verification.documentsApproved,false,'Missing private bytes block confirmation');
 console.log('PASS actual website bridge: valid account-bound private files approve documents before scheduled card hold; collection requires live hold; expired verification and missing file bytes fail closed. No provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});

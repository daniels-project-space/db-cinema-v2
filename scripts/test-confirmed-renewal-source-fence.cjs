const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const bookings=h.load('convex/bookings.ts'),now=Date.now(),day=86400000,today=Math.floor(now/day)*day;
const account=h.put('accounts',{email:'renewal-source@example.invalid',name:'Renewal Owner',emailVerifiedAt:now-1000});
const source=h.put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,agreementName:account.name,billingAddress:'1 Test Street',status:'confirmed',paidConfirmedAt:now-1000,checkoutPaidAt:now-1000,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:now-30*day,diditSessionId:'old-session',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{listingId:'fixture',title:'Camera',start:today+70*day,end:today+71*day,pickupTime:'10:00',qty:1}]});
const ctx={db:h.db,scheduler:{runAfter:async()=>{}}};
(async()=>{
 const before=JSON.stringify(source);
 assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:source._id,claimId:'renewal-owner',previousSessionId:'old-session',protocolVersion:1}),{kind:'owner'},'a paid confirmed rental with no dependent source can begin renewal');
 const dependent=h.put('bookings',{accountId:account._id,status:'active',idVerifyStatus:'verified',verificationReusedFrom:source._id,idVerifiedAt:source.idVerifiedAt});
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:source._id,sessionId:'new-session',previousSessionId:'old-session',claimId:'renewal-owner'}),false,'a linked rental appearing after claim prevents source replacement');
 assert.equal(source.diditSessionId,'old-session');assert.equal(dependent.idVerifyStatus,'verified');assert.equal(source.paidConfirmedAt,JSON.parse(before).paidConfirmedAt);
 await h.db.delete(dependent._id);const link=h.put('verification_archive_links',{sourceBookingId:source._id,bookingId:'old-rental',createdAt:now});
 assert.equal((await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:source._id,claimId:'different',previousSessionId:'old-session',protocolVersion:1})).kind,'dependent_source','historical retained archive links also fence replacement');
 await h.db.delete(link._id);
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:source._id,sessionId:'new-session',previousSessionId:'old-session',claimId:'renewal-owner'}),true,'renewal may bind when no source dependents remain');
 assert.equal(source.paidConfirmedAt,JSON.parse(before).paidConfirmedAt);assert.equal(source.status,'confirmed');
 const legacyAccount=h.put('accounts',{email:'cleared-source@example.invalid',name:'Cleared Source',emailVerifiedAt:now-1000});
 const cleared=h.put('bookings',{accountId:legacyAccount._id,accountAccessRequired:false,guestEmail:legacyAccount.email,status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',idVerifyStatus:'requires_input',lineItems:[{listingId:'fixture',start:today+day,end:today+2*day,pickupTime:'10:00',qty:1}]});
 h.put('bookings',{accountId:legacyAccount._id,status:'active',idVerifyStatus:'verified',verificationReusedFrom:cleared._id,idVerifiedAt:now-day});
 assert.equal((await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:cleared._id,claimId:'cleared-source-renewal',protocolVersion:1})).kind,'dependent_source','a legacy source with cleared session and live dependents cannot create a replacement until history is migrated');
 const raceAccount=h.put('accounts',{email:'cleared-race@example.invalid',name:'Cleared Race',emailVerifiedAt:now-1000});
 const clearedRace=h.put('bookings',{...cleared,_id:'cleared-source-race',accountId:raceAccount._id,guestEmail:raceAccount.email});
 assert.equal((await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:clearedRace._id,claimId:'cleared-race-renewal',protocolVersion:1})).kind,'owner');
 h.put('bookings',{accountId:raceAccount._id,status:'active',idVerifyStatus:'verified',verificationReusedFrom:clearedRace._id,idVerifiedAt:now-day});
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:clearedRace._id,sessionId:'new-provider-session',claimId:'cleared-race-renewal'}),false,'a dependent appearing after claim also fences binding a replacement to a cleared source');
 const pickup=h.load('shared/rentalWindow.ts').londonRentalInstant(today,'10:00'),realNow=Date.now;Date.now=()=>pickup+30*60000;
 try{
  const lateAccount=h.put('accounts',{email:'delayed@example.invalid',name:'Delayed Owner',emailVerifiedAt:pickup-1000});
  const delayed=h.put('bookings',{accountId:lateAccount._id,accountAccessRequired:false,guestEmail:lateAccount.email,agreementName:lateAccount.name,billingAddress:'1 Test Street',status:'confirmed',paidConfirmedAt:pickup-1000,checkoutPaidAt:pickup-1000,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:pickup-90*day+60000,diditSessionId:'delayed-old-session',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{listingId:'fixture',title:'Camera',start:today,end:today+day,pickupTime:'10:00',qty:1}]});
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:delayed._id,claimId:'delayed-renewal',previousSessionId:delayed.diditSessionId,protocolVersion:1}),{kind:'owner'},'a delayed actual pickup can begin renewal inside the existing two-hour window');
  assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:delayed._id,sessionId:'delayed-new-session',previousSessionId:'delayed-old-session',claimId:'delayed-renewal'}),true);assert.equal(delayed.status,'confirmed');assert.equal(delayed.paidConfirmedAt,pickup-1000);
 }finally{Date.now=realNow;}
 console.log('PASS confirmed renewal preserves paid booking and fences linked verification sources at claim and bind.');
})().catch(error=>{console.error(error);process.exitCode=1});

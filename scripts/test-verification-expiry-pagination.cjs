const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { expireRentalVerifications } = load('convex/bookings.ts');

(async () => {
  const now = Date.now();
  const expired = Array.from({ length: 125 }, () => put('bookings', {
    status: 'pending_verification', idVerifyStatus: 'verified', idVerifiedAt: now - 90*86400000 - 1, verificationExpiresAt: now - 1,
  }));
  const current = put('bookings', {
    status: 'pending_verification', idVerifyStatus: 'verified', idVerifiedAt: now - 90*86400000 + 60000, verificationExpiresAt: now + 60000,
  });
  const unknownApproval = put('bookings', {
    status: 'pending_verification', idVerifyStatus: 'verified', verificationProvider: 'didit',
    idVerificationSource: 'didit', diditSessionId: 'unknown-approval-date',
  });
  const confirmedRental = put('bookings', { status: 'confirmed', idVerifyStatus: 'verified', verificationExpiresAt: now - 1 });
  const returned = put('bookings', {
    status: 'returned', idVerifyStatus: 'verified', verificationExpiresAt: now - 1,
  });
  const account=put('accounts',{email:'expiry@example.invalid',idVerified:true});
  const source=put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',idVerificationSource:'didit',diditSessionId:'expired-source-session',idVerifyStatus:'verified',idVerifiedAt:now-90*86400000-1000,lineItems:[{start:Date.UTC(2030,0,1),pickupTime:'10:00'}]});
  account.rentalVerification={sourceBookingId:source._id,verifiedAt:source.idVerifiedAt};
  const details={accountId:account._id,verificationProvider:'didit',idVerificationSource:'reused_didit',idVerifyStatus:'verified',idVerifiedAt:source.idVerifiedAt,verificationReusedFrom:source._id,paidConfirmedAt:now-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{listingId:'fixture',start:Date.UTC(2030,0,1),end:Date.UTC(2030,0,2),pickupTime:'10:00',qty:1}]};
  const activeReuse=put('bookings',{...details,status:'active'}),confirmedReuse=put('bookings',{...details,status:'confirmed'});
  const continuations = [];
  const ctx = { db, scheduler: { runAfter: async (_delay, ref, args) => {
    if (ref === 'bookings.expireRentalVerifications') continuations.push(args);
  } } };
  const archive=put('verification_archives',{bookingId:source._id,accountId:account._id,sessionId:source.diditSessionId,source:'didit',email:account.email,status:'complete',createdAt:now-1000,attempts:0,dueAt:0,readProofVersion:2,readVerifiedAt:now,readProofGeneration:1,supplementalCheckVersion:2});
  for(const [kind,id] of [['identity-front','expiry-identity-file'],['address-proof','expiry-address-file']]){put('_storage',{_id:id,sha256:'a'.repeat(64),size:100,contentType:'image/jpeg'});put('verification_documents',{archiveId:archive._id,bookingId:source._id,accountId:account._id,sessionId:source.diditSessionId,kind,storageId:id,sha256:'a'.repeat(64),size:100,contentType:'image/jpeg'});}
  const archiveApi=load('convex/verificationArchive.ts');assert(await archiveApi.assertVerificationArchive(ctx,activeReuse),'the active rental initially has a readable source archive');

  await expireRentalVerifications.handler(ctx, {});
  assert.equal(expired.filter(row => row.idVerifyStatus === 'requires_input').length, 50);
  assert.equal(continuations.length, 1);
  while (continuations.length) await expireRentalVerifications.handler(ctx, continuations.shift());
  assert.equal(expired.filter(row => row.idVerifyStatus === 'requires_input').length, 125);
  assert.equal(current.idVerifyStatus, 'verified');
  assert.equal(unknownApproval.idVerifyStatus, 'verified', 'an unknown approval date is not evidence of expiry');
  assert.equal(unknownApproval.diditSessionId, 'unknown-approval-date', 'unknown approval dates preserve the provider session for investigation');
  assert.equal(load('shared/renterRentalActionGate.ts').renterRentalActionReady(unknownApproval),false,'preserving the session does not allow handover without a valid approval');
  assert.equal(confirmedRental.idVerifyStatus, 'verified', 'Account reuse expiry never invalidates an already-confirmed booking');
  assert.equal(account.rentalVerification,undefined,'natural expiry removes the account reuse badge');
  assert.equal(activeReuse.idVerifyStatus,'verified','natural expiry preserves an already active rental');
  assert.equal(activeReuse.verificationReusedFrom,source._id,'natural expiry retains the active rental provenance');
  assert.equal(confirmedReuse.idVerifyStatus,'verified','natural expiry preserves the confirmed rental record');
  assert.equal(load('shared/renterRentalActionGate.ts').renterRentalActionReady(activeReuse),true,'active rental remains usable after natural expiry');
  assert.equal(load('shared/renterRentalActionGate.ts').renterRentalActionReady(confirmedReuse),false,'a future pickup outside the approval window is still blocked');
  assert.equal(source.diditSessionId,'expired-source-session','the source session is not reset while retained rentals still depend on it');
  assert(await archiveApi.assertVerificationArchive(ctx,activeReuse),'active rental archive access survives expiry');
  assert.equal((await load('convex/bookings.ts').claimDiditSessionSlot.handler(ctx,{bookingId:source._id,claimId:'linked-source-renewal',previousSessionId:source.diditSessionId,protocolVersion:1})).kind,'dependent_source','a linked source cannot be rotated before session-specific migration');
  assert.equal(returned.idVerifyStatus, 'verified');
  const revisions = expired.map(row => row.rmv2Revision);
  await expireRentalVerifications.handler(ctx, {});
  while (continuations.length) await expireRentalVerifications.handler(ctx, continuations.shift());
  assert.deepEqual(expired.map(row => row.rmv2Revision), revisions);
  const sourceAlerts=(await db.query('admin_notifications').collect()).filter(row=>row.eventKey===`verification-expired-source:${source._id}:expired-source-session`);assert.equal(sourceAlerts.length,1,'replayed sweeps do not duplicate the team alert');assert.equal(source.diditSessionId,'expired-source-session');assert(await archiveApi.assertVerificationArchive(ctx,activeReuse));
  const unknownAlerts=(await db.query('admin_notifications').collect()).filter(row=>row.eventKey===`verification-missing-approval-date:${unknownApproval._id}:unknown-approval-date`);assert.equal(unknownAlerts.length,1,'replayed sweeps send one missing-date alert');
  console.log('PASS verification expiry pagination: bounded pages, complete coverage and idempotent replay.');
})().catch(error => { console.error(error); process.exitCode = 1; });

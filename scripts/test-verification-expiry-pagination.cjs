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
  const expiryRenter=put('accounts',{email:'expiry-renewal@example.invalid'});
  const independentlyExpired=put('bookings',{accountId:expiryRenter._id,guestEmail:expiryRenter.email,
    status:'pending_verification',checkoutPaidAt:now-1000,verificationProvider:'didit',idVerificationSource:'didit',
    diditSessionId:'independent-expired-session',idVerifyStatus:'verified',idVerifiedAt:now-91*86400000,
    lineItems:[{start:now+2*86400000,end:now+3*86400000,pickupTime:'10:00'}]});
  const cutoffAlreadyPassed=put('bookings',{...independentlyExpired,_id:'bookings-verification-expired-cutoff-already-passed',
    diditSessionId:'already-closed-expiry-session',lineItems:[{start:now-3*86400000,end:now-2*86400000,pickupTime:'10:00'}]});
  const pendingProviderUpdate=put('bookings',{...independentlyExpired,_id:'bookings-expiry-pending-provider-update',
    diditSessionId:'pending-expiry-session',diditProviderPendingRevision:42});
  const pendingWrite=put('bookings',{...independentlyExpired,_id:'bookings-expiry-pending-write',
    diditSessionId:'pending-write-session',diditReviewClaim:{sessionId:'pending-write-session',decision:'renter-resubmit',outcomeUnknown:true}});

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
  assert.equal(pendingProviderUpdate.diditSessionId,'pending-expiry-session',
    'expiry must not erase the existing session while a provider update is pending');
  assert.equal(pendingProviderUpdate.diditProviderPendingRevision,42);
  assert.equal(pendingWrite.diditSessionId,'pending-write-session');
  assert(!((await db.query('rental_email_deliveries').collect()).some(row=>row.bookingId===pendingProviderUpdate._id)),
    'expiry cannot queue a restart while the original case still needs reconciliation');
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
  const renterNotices=await db.query('rental_email_deliveries').collect();
  const renewal=renterNotices.find(row=>row.bookingId===independentlyExpired._id);
  assert.equal(renewal?.verificationStatus,'requires_input','Paid renters get one renewal email while the pickup window is open');
  assert.equal(renewal.verificationRevision,independentlyExpired.verificationEvidenceRevision);
  const renewalChat=(await db.query('messages').collect()).find(row=>row.bookingId===independentlyExpired._id);
  assert.match(renewalChat?.text ?? '',/verification expired/i,'The current chat update explains why a fresh check is needed');
  assert.equal(renewalChat.meta.failureNote,'Your verification expired. Complete a new check before handover.','The chat card receives the reason from structured metadata');

  assert(!renterNotices.some(row=>row.bookingId===cutoffAlreadyPassed._id),'An expired approval cannot email a restart after the rental cutoff');
  assert(!renterNotices.some(row=>row.bookingId===source._id),'An approval still needed by other rentals remains a team review');
  const revisions = expired.map(row => row.rmv2Revision);
  await db.patch(pendingProviderUpdate._id,{diditProviderPendingRevision:undefined});
  await expireRentalVerifications.handler(ctx, {});
  while (continuations.length) await expireRentalVerifications.handler(ctx, continuations.shift());
  assert.deepEqual(expired.map(row => row.rmv2Revision), revisions);
  assert.equal(pendingProviderUpdate.diditSessionId,undefined,'once reconciliation settles, the usual renewal can proceed');
  assert.equal((await db.query('rental_email_deliveries').collect()).filter(row=>row.bookingId===pendingProviderUpdate._id).length,1);
  assert.equal((await db.query('rental_email_deliveries').collect()).filter(row=>row.bookingId===independentlyExpired._id).length,1,'A second sweep does not duplicate the renewal email');
  const sourceAlerts=(await db.query('admin_notifications').collect()).filter(row=>row.eventKey===`verification-expired-source:${source._id}:expired-source-session`);assert.equal(sourceAlerts.length,1,'replayed sweeps do not duplicate the team alert');assert.equal(source.diditSessionId,'expired-source-session');assert(await archiveApi.assertVerificationArchive(ctx,activeReuse));
  const unknownAlerts=(await db.query('admin_notifications').collect()).filter(row=>row.eventKey===`verification-missing-approval-date:${unknownApproval._id}:unknown-approval-date`);assert.equal(unknownAlerts.length,1,'replayed sweeps send one missing-date alert');
  const {currentAdminNotification}=load('convex/adminNotifications.ts');
  assert.ok(await currentAdminNotification(ctx,unknownAlerts[0]),'The sweep alert stays visible while the approval date is missing');
  await db.patch(unknownApproval._id,{idVerifiedAt:Date.now()-1000});
  assert.equal(await currentAdminNotification(ctx,unknownAlerts[0]),null,'A recovered approval date clears the old sweep alert');
  await db.patch(unknownApproval._id,{idVerifiedAt:undefined,diditSessionId:'replacement-session'});
  assert.equal(await currentAdminNotification(ctx,unknownAlerts[0]),null,'The historical date warning cannot follow a new session');
  console.log('PASS verification expiry pagination: bounded pages, complete coverage and idempotent replay.');
})().catch(error => { console.error(error); process.exitCode = 1; });

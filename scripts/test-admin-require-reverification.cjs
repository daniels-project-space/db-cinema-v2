const assert=require('node:assert/strict');
const fs=require('node:fs');
const workspace=fs.readFileSync('src/components/admin/RentalWorkspace.tsx','utf8');
assert.match(workspace,/Ask renter to verify again/);
assert.match(workspace,/Reason for a new check · team only/);
assert.match(workspace,/Requires a new check for this rental before handover/);
assert.match(workspace,/chat message and email are queued/);
const harness=require('./lib/rentalTestHarness.cjs');
const queuedEmails=[];
const systemUpdates=[];
const managerSyncs=[];
harness.setMock('./lib/rentalExposure',{attachRenterPerson:async()=>{},assertRenterExposure:async()=>{},renterExposure:async()=>{},replacementValues:async()=>{}});
harness.setMock('./verificationArchive',{queueVerificationArchive:async()=>{},assertVerificationArchive:async()=>{}});
harness.setMock('./lib/restrictedIdentityMatch',{sameAccountApprovedDiditSource:async()=>null,notifyRestrictedIdentityMatch:async()=>false,queueRestrictedIdentityCheck:async()=>{}});
harness.setMock('./lib/verificationArchiveLink',{retainVerificationArchiveLink:async()=>{}});
harness.setMock('./lib/verificationReuse',{verificationUpdateMessage:async(_ctx,bookingId,previous,status)=>systemUpdates.push({bookingId,previous,status})});
harness.setMock('./lib/rentalAccount',{accountForRental:async(ctx,booking)=>booking.accountId?await ctx.db.get(booking.accountId):null});
harness.setMock('./lib/rmv2SyncQueue',{queueRmv2Sync:async(_ctx,bookingId)=>managerSyncs.push(bookingId)});
harness.setMock('./lib/rentalEmailQueue',{queueRentalEmail:async(_ctx,bookingId,kind,detail)=>queuedEmails.push({bookingId,kind,detail})});
process.env.ADMIN_TOKEN='fresh-verification-admin-fixture';
const bookings=harness.load('convex/bookings.ts');
const now=Date.now();
const booking=harness.put('bookings',{_id:'legacy-rental-needs-fresh-didit',status:'confirmed',verificationProvider:'stripe',idVerifyStatus:'verified',idVerificationSource:'manual',guestEmail:'legacy-renter@example.invalid',stripeIdentitySessionId:'stale-stripe-identity-session',diditSessionId:'old-didit-session',diditEventId:'old-event',diditEventAt:now-1000,diditSessionApprovalSeen:true,diditSessionApprovedAt:now-2000,diditDecisionAt:now-3000,diditManualDecisionAt:now-4000,diditReconciledAt:now-5000,diditRetryWindowAt:now-6000,diditRetryAttempts:2,diditReviewClaim:{requestId:'stale-review',sessionId:'old-didit-session',decision:'approve',startedAt:now-120000},verificationInProgressFrom:'another-booking',idVerifiedAt:now-7000,verificationExpiresAt:now+86400000,documentExpiresAt:now+30*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[]});
const ctx={db:harness.db,scheduler:{runAfter:async()=>{}}};
const reset=()=>({idVerifyStatus:booking.idVerifyStatus,provider:booking.verificationProvider,session:booking.diditSessionId,checks:booking.verificationChecks});
(async()=>{
  const before=reset();
  await assert.rejects(bookings.adminRequireReverification.handler(ctx,{token:'wrong',bookingId:booking._id,note:'Start a complete new verification'}),/unauthorized/);
  await assert.rejects(bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,note:'retry'}),/recorded reason/);
  assert.deepEqual(reset(),before,'unauthorized and incomplete requests leave the rental unchanged');

  const dependent=harness.put('bookings',{status:'active',idVerifyStatus:'verified',verificationReusedFrom:booking._id});
  await assert.rejects(bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,note:'Identity details need a complete fresh check'}),/protects linked rental records/);
  assert.deepEqual(reset(),before,'manual reset preserves the source session when another rental relies on it');
  assert.equal(dependent.idVerifyStatus,'verified');
  await harness.db.delete(dependent._id);
  const link=harness.put('verification_archive_links',{sourceBookingId:booking._id,bookingId:'historic-rental',createdAt:now});
  await assert.rejects(bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,note:'Identity details need a complete fresh check'}),/protects linked rental records/);
  assert.deepEqual(reset(),before,'retained historical links also prevent source session loss');
  await harness.db.delete(link._id);

  for (const [field,value] of [
    ['diditCreationUnknown',true],
    ['diditRecoveredUnusedSessionId','provider-session-awaiting-adoption'],
    ['diditProviderPendingRevision',3],
    ['diditReviewClaim',{...booking.diditReviewClaim,outcomeUnknown:true}],
    ['diditReviewClaim',{...booking.diditReviewClaim,startedAt:now}],
    ['diditSessionClaim',{claimId:'still-opening',leaseUntil:now+60000}],
  ]) {
    const original=booking[field];
    booking[field]=value;
    await assert.rejects(bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,note:'Identity details need a complete fresh check'}),/reconcile.*Didit/i);
    assert.deepEqual(reset(),before,'A provider operation under reconciliation leaves approval and its evidence in place');
    assert.equal(queuedEmails.length,0);
    assert.equal(systemUpdates.length,0);
    booking[field]=original;
  }
  await bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,note:'Identity details need a complete fresh check'});
  assert.equal(booking.status,'confirmed','the rental remains booked during re-verification');
  assert.equal(booking.idVerifyStatus,'requires_input');
  assert.equal(booking.verificationProvider,'didit','legacy/manual bookings are routed to the provider the renter flow actually opens');
  assert.equal(booking.verificationFreshRequired,true,'a prior valid account badge cannot silently satisfy this required full re-check');
  assert.equal(booking.diditSessionId,undefined,'the stale provider session cannot be reused');
  assert.equal(booking.verificationChecks,undefined,'old green check labels are removed');
  for(const key of ['idVerifiedAt','verificationExpiresAt','documentExpiresAt','idVerificationSource','diditEventId','diditEventAt','diditSessionApprovalSeen','diditSessionApprovedAt','diditDecisionAt','diditManualDecisionAt','diditReconciledAt','diditRetryWindowAt','diditRetryAttempts','diditReviewClaim','verificationInProgressFrom','stripeIdentitySessionId'])
    assert.equal(booking[key],undefined,`${key} is reset so the previous check cannot leak into the new one`);
  assert.match(booking.verificationNote,/Identity details need a complete fresh check/);
  assert.deepEqual(queuedEmails,[{bookingId:booking._id,kind:'verification',detail:{verificationStatus:'requires_input'}}],'the central email pipeline notifies the booking owner with the secure in-app verification link');
  assert.deepEqual(systemUpdates,[{bookingId:booking._id,previous:'verified',status:'requires_input'}],'the rental chat receives one verification update');
  assert.deepEqual(managerSyncs,[booking._id],'Rental Manager receives the corresponding verification state');
  const audit=(harness.tables.get('admin_audit_log')??[]).filter(row=>row.fn==='bookings.adminRequireReverification').at(-1);
  assert.equal(audit.entityId,booking._id);
  assert.equal(audit.reason,'Identity details need a complete fresh check');
  const account=harness.put('accounts',{email:'reused-renter@example.invalid',idVerified:true});
  const source=harness.put('bookings',{accountId:account._id,status:'returned',idVerifyStatus:'verified',diditSessionId:'shared-approved-source'});
  account.rentalVerification={sourceBookingId:source._id,verifiedAt:now-1000};
  const sourceBadge={...account.rentalVerification};
  const selected=harness.put('bookings',{accountId:account._id,status:'confirmed',idVerifyStatus:'verified',
    verificationProvider:'didit',idVerificationSource:'reused_didit',verificationReusedFrom:source._id,verificationReusedSourceSessionId:source.diditSessionId,lineItems:[]});
  const sibling=harness.put('bookings',{...selected,_id:'sibling-shared-approval',status:'active'});
  const beforeSiblingNotices=systemUpdates.length;
  await bookings.adminRequireReverification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:selected._id,note:'Require a new check for this rental only'});
  assert.equal(selected.idVerifyStatus,'requires_input');
  assert.equal(selected.verificationFreshRequired,true);
  assert.equal(selected.verificationReusedFrom,undefined);
  assert.equal(selected.verificationReusedSourceSessionId,undefined);
  assert.equal(sibling.idVerifyStatus,'verified','A selected recheck cannot downgrade a different active rental');
  assert.equal(sibling.verificationReusedFrom,source._id);
  assert.equal(source.idVerifyStatus,'verified');
  assert.deepEqual(account.rentalVerification,sourceBadge);
  assert.deepEqual(systemUpdates.slice(beforeSiblingNotices),[{bookingId:selected._id,previous:'verified',status:'requires_input'}]);
  console.log('PASS forced re-verification: admin-authenticated fresh Didit route, stale status cleared, reuse prevented, renter email/chat queued and Rental Manager synced. Fixtures only.');
})().catch(error=>{console.error(error);process.exitCode=1;});

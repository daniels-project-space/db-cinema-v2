const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const api = h.load('convex/verificationRetentionReview.ts');
process.env.ADMIN_TOKEN = 'orphan-reconciliation-fixture';
const token = process.env.ADMIN_TOKEN;
const ctx = { db:h.db, scheduler:{runAfter:async()=>{}}, auth:{getUserIdentity:async()=>null} };

async function fixture(suffix) {
  const account=h.put('accounts',{});
  const booking=h.put('bookings',{accountId:account._id});
  const shadow=h.put('didit_shadow_verifications',{bookingId:booking._id,accountId:account._id,sessionId:`session-${suffix}`});
  const archive=h.put('verification_archives',{bookingId:booking._id,accountId:account._id,shadowId:shadow._id,shadowAttemptId:'original-attempt',sessionId:shadow.sessionId,source:'didit',status:'complete'});
  const event=h.put('didit_webhook_inbox',{eventId:`event-${suffix}`,sessionId:shadow.sessionId,vendorData:`dbc-proposal-${shadow._id}`,receivedAt:1,status:'done'});
  const chunk=h.put('didit_webhook_inbox_chunks',{inboxId:event._id,ordinal:0,ciphertext:'private-ciphertext'});
  await h.db.delete(shadow._id);
  return {account,booking,shadow,archive,event,chunk};
}
const args=(f)=>({token,inboxId:f.event._id,archiveId:f.archive._id,reason:'Matched exact archived provider session'});

(async()=>{
  const f=await fixture('matching');
  await assert.rejects(()=>api.orphanProposalEvents.handler(ctx,{token:'wrong',cursor:null}),/unauthori/i);
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,{...args(f),token:'wrong'}),/unauthori/i);
  const noDataAccess={...ctx,db:new Proxy({}, {get(){throw Error('unauthorized data access');}})};
  await assert.rejects(()=>api.orphanProposalEvents.handler(noDataAccess,{token:'wrong',cursor:null}),/unauthori/i,'invalid reads must fail before database access');
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(noDataAccess,{...args(f),token:'wrong'}),/unauthori/i,'invalid writes must fail before database access');
  const list=await api.orphanProposalEvents.handler(ctx,{token,cursor:null});
  assert.equal(list.events.find(x=>x.inboxId===f.event._id).archiveId,f.archive._id,'admin sees only the exact candidate');
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,{...args(f),reason:'short'}),/reason/i);
  const other=await fixture('other');
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,{...args(f),archiveId:other.archive._id}),/evidence/i);
  await api.reconcileOrphanProposal.handler(ctx,args(f));
  await api.reconcileOrphanProposal.handler(ctx,args(f));
  assert.equal((await h.db.get(f.event._id)).sourceBookingId,f.booking._id,'the exact booking is recorded');
  const audits=await h.db.query('didit_inbox_reconciliation_audits').withIndex('by_inbox',q=>q.eq('inboxId',f.event._id)).collect();
  assert.equal(audits.length,1,'duplicate repair is idempotent');
  assert.equal(audits[0].archiveId,f.archive._id);
  assert(!JSON.stringify(audits).includes('private-ciphertext'),'audit does not copy payload bytes');
  assert(await h.db.get(f.chunk._id),'reconciliation never deletes the payload');
  assert.equal((await h.db.get(other.event._id)).sourceBookingId,undefined,'another account is not modified');

  const mismatch=await fixture('mismatch');
  await h.db.patch(mismatch.event._id,{sessionId:'different'});
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(mismatch)),/evidence/i);
  const removed=await fixture('removed');
  await h.db.patch(removed.archive._id,{status:'deleted'});
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(removed)),/evidence/i);
  const wrongOwner=await fixture('owner');
  await h.db.patch(wrongOwner.booking._id,{accountId:other.account._id});
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(wrongOwner)),/evidence/i);
  const liveShadow=await fixture('still-present');
  h.put('didit_shadow_verifications',{_id:liveShadow.shadow._id,bookingId:liveShadow.booking._id,accountId:liveShadow.account._id,sessionId:liveShadow.event.sessionId});
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(liveShadow)),/evidence/i);
  const missingBooking=await fixture('missing-booking');
  await h.db.delete(missingBooking.booking._id);
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(missingBooking)),/evidence/i);
  h.put('didit_shadow_verifications',{_id:missingBooking.shadow._id,bookingId:missingBooking.booking._id,accountId:missingBooking.account._id,sessionId:missingBooking.event.sessionId});
  const missingList=await api.orphanProposalEvents.handler(ctx,{token,cursor:null});
  assert.equal(missingList.events.find(x=>x.inboxId===missingBooking.event._id).evidenceState,'missing','an extant shadow with no rental is not labelled automatic');
  const ambiguous=await fixture('ambiguous');
  const {_id: _ignored, _creationTime: _ignoredCreation, ...archiveCopy}=ambiguous.archive;
  h.put('verification_archives',archiveCopy);
  await assert.rejects(()=>api.reconcileOrphanProposal.handler(ctx,args(ambiguous)),/evidence/i);
  assert.equal((await h.db.get(ambiguous.event._id)).sourceBookingId,undefined);
  console.log('PASS authorized, evidence-bound orphan reconciliation');
})().catch(error=>{console.error(error);process.exitCode=1});

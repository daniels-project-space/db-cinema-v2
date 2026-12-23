const fs = require('node:fs');
const assert = require('node:assert/strict');
const ts = require('typescript');
const harness = require('./lib/rentalTestHarness.cjs');
harness.setMock('./lib/rentalExposure', { attachRenterPerson: async () => {}, assertRenterExposure: async () => {}, renterExposure: async () => {}, replacementValues: async () => {} });
harness.setMock('./verificationArchive', { queueVerificationArchive: async () => {}, assertVerificationArchive: async () => {}, saveAccountDiditVerificationWithArchive: async () => {} });
harness.setMock('./lib/restrictedIdentityMatch', { sameAccountApprovedDiditSource: async () => null, notifyRestrictedIdentityMatch: async () => false });
const bookings = harness.load('convex/bookings.ts');
const source = fs.readFileSync('convex/didit.ts', 'utf8');
const start = source.indexOf('async function processAuthenticatedDiditEvent(');
const end = source.indexOf('\n// Invoked only by an internal recovery coordinator.', start);
assert(start >= 0 && end > start);
const compiled = ts.transpileModule(source.slice(start,end)+'\nexport { processAuthenticatedDiditEvent };',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};
const internal={bookings:{setDiditResult:'set',flagDiditProcessingFailure:'flag',verificationAccess:'read'}};
new Function('module','exports','internal','HISTORICAL_WEBHOOK_ROUTING_READY','validDiditDecisionTimestamp','mapDecision','hasResubmissionDetails','diditReviewReason',compiled)(mod,mod.exports,internal,false,()=>true,()=>({status:'manual_review',note:'Provider requests review',poaPostcodes:[]}),()=>false,()=> 'Specific provider review reason');
const processEvent=mod.exports.processAuthenticatedDiditEvent;
harness.put('normalized_account_email_migrations',{key:'accounts-v1',cursor:null,complete:true,updatedAt:Date.now()});
(async()=>{
 for(const order of ['retry-first','replay-first','overlap']) {
  const now=Date.now(), scheduled=[];
  const booking=harness.put('bookings',{status:'confirmed',checkoutPaidAt:now,verificationProvider:'didit',diditSessionId:`session-${order}`,idVerifyStatus:'processing',guestEmail:`${order}@example.invalid`,lineItems:[]});
  const event={vendor_data:`dbc-booking-${booking._id}`,session_id:booking.diditSessionId,event_id:`event-${order}`,created_at:Math.floor(now/1000)-1,webhook_type:'status.updated',status:'In Review',decision:{}};
  const row=harness.put('didit_webhook_inbox',{status:'processing',generation:1,leaseUntil:now+60000,sessionId:event.session_id,vendorData:event.vendor_data,eventId:event.event_id,eventAt:event.created_at*1000});
  const fence={inboxId:row._id,generation:1,sourceEventId:event.event_id,sourceEventAt:row.eventAt};
  const ctx={db:harness.db,scheduler:{runAfter:async (...args)=>scheduled.push(args)}};
  let transaction=Promise.resolve();
  ctx.runMutation=(ref,args)=>{const run=()=>ref==='set'?bookings.setDiditResult.handler(ctx,args):bookings.flagDiditProcessingFailure.handler(ctx,args); const result=transaction.then(run); transaction=result.catch(()=>{}); return result};
  ctx.runQuery=async(ref,args)=>harness.db.get(args.bookingId);
  const fire=async(f)=>processEvent(ctx,event,{},async()=> 'processing_error',async()=>false,f);
  if(order==='overlap'){const results=await Promise.all([fire(undefined),fire(fence)]);assert.deepEqual(results,[true,true]);assert.equal(booking.diditEventId,event.event_id);const alerts=(harness.tables.get('admin_notifications')??[]).filter(r=>r.bookingId===booking._id);assert.equal(alerts.length,1,'overlapping delivery produces one review alert');continue;}
  const first=await fire(order==='retry-first'?undefined:fence);
  const beforeAlerts=(harness.tables.get('admin_notifications')??[]).filter(r=>r.bookingId===booking._id).length;
  const beforeScheduled=scheduled.length;
  const second=await fire(order==='retry-first'?fence:undefined);
  assert.equal(first,true);assert.equal(second,true);
  assert.equal(booking.diditEventId,event.event_id);
  assert.equal((harness.tables.get('admin_notifications')??[]).filter(r=>r.bookingId===booking._id).length,beforeAlerts,'duplicate delivery does not add alerts');
  assert.equal(scheduled.length,beforeScheduled,'duplicate delivery does not schedule another effect');
 }
 console.log('PASS actual booking handler and Didit processing helper deduplicate retry/replay in both serial transaction orders and overlapping helper calls with serialized mutation commits.');
})().catch(error=>{console.error(error);process.exitCode=1});

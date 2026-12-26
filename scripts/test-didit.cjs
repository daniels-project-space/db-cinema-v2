/** Didit webhook and booking approval boundary. No provider calls or customer data. */
const assert = require('node:assert/strict');
const { createHmac, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const reviewNotices = [];
const rentalEmailCalls = [];
const archiveCalls = [];
const compiledSources = new Map();

function load(file) {
  const filename = path.resolve(__dirname, '..', file);
  let source = compiledSources.get(filename);
  if (source === undefined) {
    source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    compiledSources.set(filename, source);
  }
  const mod = { exports: {} };
  const refs = new Proxy({}, { get: (_, group) => new Proxy({}, { get: (_, name) => `${String(group)}:${String(name)}` }) });
  const mock = {
    './_generated/server': { action: x => x, internalAction: x => x, internalMutation: x => x, internalQuery: x => x, mutation: x => x, query: x => x },
    './_generated/api': { internal: refs, api: refs },
    './adminAuth': { assertAdmin: () => {} },
    './availability': { peak: () => 0 },
    './lib/swapStockFence': { assertSwapStockReconciled: async () => {}, assertActiveItemSwapReady: async () => {}, expireUnacceptedItemSwap: async () => null },
    './lib/rmv2SyncQueue': { queueRmv2Sync: async () => {} },
    // rmv2SyncQueue reads the Manager projection; this loader has no module cache for that cycle.
    '../rmv2_sync': { loadBookingProjection: async () => { throw Error('projection not loaded in this test'); } },
    './lib/adminPush': { queueOwnerNotification: async (_ctx, notice) => { reviewNotices.push(notice); } },
    './lib/rentalEmailQueue': { queueRentalEmail: async (...args) => { rentalEmailCalls.push(args); return 'test-email-delivery'; } },
    './lib/rentalExposure': { assertRenterExposure: async () => ({}), renterExposure: async () => ({}), replacementValues: async () => ({}), attachRenterPerson: async () => {} },
    './verificationArchive': { queueVerificationArchive: async (...args) => { archiveCalls.push(args); }, assertVerificationArchive: async () => {},
      saveAccountDiditVerificationWithArchive: async (...args) => load('convex/lib/verificationReuse.ts').saveAccountDiditVerification(...args,{assertArchive:async()=>{},hasIntegrity:async()=>true}) },
  };
  new Function('require', 'module', 'exports', source)((name) => {
    if (name in mock) return mock[name];
    if (name.startsWith('.')) {
      let target = path.resolve(path.dirname(filename), name);
      if (!path.extname(target) && fs.existsSync(`${target}.ts`)) target += '.ts';
      if (target.endsWith('.ts')) return load(path.relative(path.resolve(__dirname, '..'), target));
      return require(target);
    }
    return require(name);
  }, mod, mod.exports);
  return mod.exports;
}

Object.assign(process.env, {
  DIDIT_API_KEY: 'unused', DIDIT_WORKFLOW_ID: 'workflow-1', DIDIT_WEBHOOK_SECRET: 'webhook-test-secret',
  DIDIT_WEBHOOK_SECRET_PREVIOUS: 'webhook-previous-test-secret',
  DIDIT_APPLICATION_ID: 'application-1', DIDIT_ENVIRONMENT: 'sandbox', INVOICE_SECRET:'didit-test-identity-secret',
});

const { webhook, bookingSession, adminReview, adminResubmissionOptions, adminVerificationLink, reconcileOpenSessions, reconcileAmbiguousWebhook, refreshProgress, recoverUnknownCreation } = load('convex/didit.ts');
const { belongsToRentalAccount } = load('convex/lib/rentalAccount.ts');
for (const operation of [bookingSession, refreshProgress]) {
  const handler = operation.handler;
  operation.handler = (ctx, args) => handler({ ...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'accounts:_ownsRental') return ctx.runQuery(ref, queryArgs);
    const account = await ctx.runQuery('accounts:_byToken', { token: queryArgs.token });
    const booking = await ctx.runQuery('bookings:verificationAccess', { bookingId: queryArgs.bookingId });
    return belongsToRentalAccount(booking, account);
  } }, args);
}
const { setDiditResult, setDiditSession, adminSetIdStatus, setDiditManualReview, retryPaidDiditConfirmation, claimDiditProgressRefresh } = load('convex/bookings.ts');
const { assertDiditCheckoutCapacity } = load('convex/lib/diditCapacity.ts');
const reviewClaims = load('convex/diditReviewClaims.ts');

function signed(event, secret = process.env.DIDIT_WEBHOOK_SECRET) {
  const sort = value => Array.isArray(value) ? value.map(sort) :
    value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sort(value[k])])) : value;
  const body = JSON.stringify(event);
  return {
    body,
    signature: createHmac('sha256', secret).update(JSON.stringify(sort(event))).digest('hex'),
    timestamp: String(event.timestamp),
  };
}

(async () => {
  const now = Math.floor(Date.now() / 1000);
  const verificationStart = (Math.floor(now / 86400) + 2) * 86400000;
  const verificationEnd = verificationStart + 86400000;
  const retryBooking = {_id:'booking-confirmation-retry',status:'pending_verification',verificationProvider:'didit',diditSessionId:'approved-session',diditProviderStatus:'Approved',diditProviderCheckDiscrepancies:[],idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:now*1000,diditDecisionAt:now*1000,guestEmail:'omar@example.invalid',checkoutPaidAt:now*1000,stripeCheckoutSessionId:'cs-paid',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}};
  const confirmationJobs=[];
  const retryMutationCtx={db:{get:async id=>id===retryBooking._id?retryBooking:null,patch:async(_id,patch)=>Object.assign(retryBooking,patch),query:()=>({withIndex:()=>({take:async()=>[]})})},scheduler:{runAfter:async(...args)=>confirmationJobs.push(args)}};
  const diditFetch=globalThis.fetch;
  globalThis.fetch=async()=>({ok:true,status:200,json:async()=>({session_id:'approved-session',session_kind:'user',vendor_data:`dbc-booking-${retryBooking._id}`,contact_details:{email:retryBooking.guestEmail},workflow_id:'workflow-1',status:'Approved',id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}],decision_trace:{decided_at:new Date(now*1000).toISOString()}})});
  try {
    const result=await refreshProgress.handler({runQuery:async()=>retryBooking,runMutation:async(ref,args)=>{
      if(ref==='adminAuth:assertAdminInternal')return true;
      if(ref==='bookings:claimDiditProgressRefresh')return claimDiditProgressRefresh.handler(retryMutationCtx,args);
      if(ref==='bookings:retryPaidDiditConfirmation')return retryPaidDiditConfirmation.handler(retryMutationCtx,args);
      if(ref==='bookings:markDiditSuccessfulRead')return true;
      throw Error(`Unexpected verification recovery call: ${ref}`);
    }},{bookingId:retryBooking._id,accountToken:'admin-token',admin:true});
    assert.equal(result.status,'confirmation_retry_queued','a stored Didit approval retries the paid rental confirmation even when the website already shows verification as passed');
    assert.equal(confirmationJobs.length,1,'the recovered approval schedules one safe live-stock/payment confirmation');
    assert.equal(confirmationJobs[0][1],'checkout:confirmAfterVerification');
    const duplicate=await refreshProgress.handler({runQuery:async()=>retryBooking,runMutation:async(ref,args)=>{
      if(ref==='adminAuth:assertAdminInternal')return true;
      if(ref==='bookings:claimDiditProgressRefresh')return claimDiditProgressRefresh.handler(retryMutationCtx,args);
      if(ref==='bookings:retryPaidDiditConfirmation')return retryPaidDiditConfirmation.handler(retryMutationCtx,args);
      throw Error(`Unexpected duplicate verification recovery call: ${ref}`);
    }},{bookingId:retryBooking._id,accountToken:'admin-token',admin:true});
    assert.equal(duplicate.status,'throttled','confirmation recovery is rate-limited against duplicate admin or renter refreshes');
    assert.equal(confirmationJobs.length,1);
    for (const [field, replacement] of [["diditSessionId", "replacement-session"], ["accountId", "replacement-account"], ["diditEventId", "newer-decision"]]) {
      retryBooking.diditProgressReadAt = undefined;
      const previous = retryBooking[field];
      const stale = await refreshProgress.handler({
        runQuery: async (ref) => {
          if (ref === 'accounts:_byToken') return { _id: "original-account", email: retryBooking.guestEmail, emailVerifiedAt: now * 1000 };
          assert.equal(ref, 'bookings:verificationAccess');
          return { ...retryBooking };
        },
        runMutation: async (ref, args) => {
          if (ref === 'bookings:claimDiditProgressRefresh') return claimDiditProgressRefresh.handler(retryMutationCtx, args);
          if (ref === 'bookings:retryPaidDiditConfirmation') {
            retryBooking[field] = replacement;
            return retryPaidDiditConfirmation.handler(retryMutationCtx, args);
          }
          throw Error(`The stale provider read must not write through ${ref}`);
        },
      }, { bookingId: retryBooking._id, accountToken: 'renter-token' });
      assert.equal(stale.status, 'stale', `A concurrent change to ${field} invalidates the unchanged approval`);
      assert.equal(confirmationJobs.length, 1, 'Only the original current approval queued a confirmation');
      retryBooking[field] = previous;
    }
  } finally { globalThis.fetch=diditFetch; }
  const event = {
    event_id: 'event-1', webhook_type: 'status.updated', timestamp: now, created_at: now,
    application_id: 'application-1', environment: 'sandbox', workflow_id: 'workflow-1',
    session_id: 'session-1', vendor_data: 'dbc-booking-booking-1', status: 'Approved',
    decision: {
      status: 'Approved', id_verifications: [{status: 'Approved',full_name:'Test Rental Customer',date_of_birth:'1990-01-01'}],
      liveness_checks: [{status: 'Approved'}], face_matches: [{status: 'Approved'}],
      poa_verifications: [{status: 'Approved', poa_parsed_address: {postal_code: 'SW1A 1AA'}}],
      decision_trace: { automatic_status: 'In Review', decided_by: 'manual', decided_at: new Date(now * 1000).toISOString() },
    },
  };
  let result;const ownerAlerts=[];
  const ctx = { runMutation: async (ref, args) => { if(ref==='bookings:flagDiditWebhookRejection'||ref==='bookings:flagDiditProcessingFailure'){ownerAlerts.push(args);return true;}assert.equal(ref, 'bookings:setDiditResult'); result = args; return true; } };
  assert.equal(await webhook.handler(ctx, signed({...event, padding:'é'.repeat(500_000)})), false,
    'the internal entry point enforces the same byte limit even when the string has fewer than a million characters');
  for (const body of ['null', '[]', '"unexpected"', '0']) {
    assert.equal(await webhook.handler(ctx, { body, signature: '', timestamp: String(now) }), false,
      'non-object webhook JSON is rejected without crashing or processing a booking');
  }
  assert.equal(await webhook.handler(ctx, signed(event)), true);
  assert.equal(result.status, 'verified');
  {
    const waiting={_id:'booking-waiting-documents',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'processing',guestEmail:'waiting@example.invalid'};
    const db={get:async()=>waiting,patch:async(_id,patch)=>Object.assign(waiting,patch),query:()=>({withIndex:()=>({first:async()=>null,collect:async()=>[],take:async()=>[],order:()=>({take:async()=>[]})})})};
    const mutationCtx={db,scheduler:{runAfter:async()=>{}}};
    const report={session_id:'session-1',session_kind:'user',vendor_data:'dbc-booking-booking-waiting-documents',workflow_id:'workflow-1',status:'Not Started',contact_details:{email:waiting.guestEmail}};
    const originalFetch=globalThis.fetch;
    globalThis.fetch=async()=>({ok:true,status:200,json:async()=>report});
    const webhookCtx={runQuery:async(ref,args)=>{assert.equal(ref,'bookings:verificationAccess');assert.equal(args.bookingId,'booking-waiting-documents');return waiting;},runMutation:async(ref,args)=>ref==='bookings:setDiditResult'?setDiditResult.handler(mutationCtx,args):true};
    const dataEvent={...event,event_id:'waiting-document-update',vendor_data:'dbc-booking-booking-waiting-documents',webhook_type:'data.updated',status:'Not Started',decision:undefined};
    const before=archiveCalls.length;
    try { assert.equal(await webhook.handler(webhookCtx,signed(dataEvent)),true); }
    finally { globalThis.fetch=originalFetch; }
    assert.equal(archiveCalls.length,before+1,'a document update is archived even when the provider still reports Not Started');
    assert.equal(archiveCalls.at(-1)[2],true);
    assert.equal(waiting.idVerifyStatus,'processing','the document event cannot itself grant verification');
  }
  {
    const approved={_id:'booking-archive-data',status:'active',lineItems:[],guestEmail:'archive@example.invalid',verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'verified',idVerificationSource:'didit',diditEventId:'previous',diditEventAt:(now-10)*1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}};
    const db={get:async()=>approved,patch:async(_id,patch)=>Object.assign(approved,patch),query:()=>({withIndex:()=>({first:async()=>null,collect:async()=>[],take:async()=>[],order:()=>({take:async()=>[]})})})};
    const mutationCtx={db,scheduler:{runAfter:async()=>{}}};
    const report={session_id:'session-1',session_kind:'user',vendor_data:'dbc-booking-booking-archive-data',workflow_id:'workflow-1',status:'In Progress',contact_details:{email:approved.guestEmail}};
    const originalFetch=globalThis.fetch;
    globalThis.fetch=async()=>({ok:true,status:200,json:async()=>report});
    const webhookCtx={runQuery:async(ref,args)=>{assert.equal(ref,'bookings:verificationAccess');assert.equal(args.bookingId,'booking-archive-data');return approved;},runMutation:async(ref,args)=>ref==='bookings:setDiditResult'?setDiditResult.handler(mutationCtx,args):true};
    const dataEvent={...event,event_id:'document-update',vendor_data:'dbc-booking-booking-archive-data',webhook_type:'data.updated',status:'In Progress',decision:undefined};
    const before=archiveCalls.length;
    try { assert.equal(await webhook.handler(webhookCtx,signed(dataEvent)),true); }
    finally { globalThis.fetch=originalFetch; }
    assert.equal(approved.idVerifyStatus,'verified','transient provider progress does not revoke a previous approval');
    assert.equal(archiveCalls.length,before+1,'new authenticated document data refreshes the archive even while approval is preserved');
    assert.equal(archiveCalls.at(-1)[2],true);
    globalThis.fetch=async()=>({ok:true,status:200,json:async()=>report});
    try { assert.equal(await webhook.handler(webhookCtx,signed(dataEvent)),true); }
    finally { globalThis.fetch=originalFetch; }
    assert.equal(archiveCalls.length,before+1,'an event replay does not repeatedly refresh the archive');
  }
  const shadowCalls=[];const shadowCtx={runMutation:async(ref,args)=>{shadowCalls.push({ref,args});return true;}};
  const shadowEvent={...event,event_id:'shadow-event-1',session_id:'shadow-session-1',vendor_data:'dbc-proposal-shadow-1'};
  assert.equal(await webhook.handler(shadowCtx,signed(shadowEvent)),true);
  assert.equal(shadowCalls.length,1);assert.equal(shadowCalls[0].ref,'diditShadow:recordProviderEvent');assert.equal(shadowCalls[0].args.shadowId,'shadow-1');
  assert.equal(Object.hasOwn(shadowCalls[0].args,'decision'),false,'shadow routing never persists raw identity documents');
  shadowCalls.length=0;await webhook.handler(shadowCtx,{...signed(shadowEvent),signature:'bad'});
  assert(!shadowCalls.some(call=>call.ref==='diditShadow:recordProviderEvent'),'unsigned shadow decisions cannot reach the durable event boundary');
  assert.equal(result.readFence,undefined,'complete signed events do not require a provider-read fence');
  assert.equal(result.decisionAt, now * 1000, 'a final manual approval is authoritative even when Didit retains an earlier automatic In Review trace');
  assert.deepEqual(result.poaPostcodes, ['SW1A 1AA']);
  const originalApprovalResult = result;
  {
    const oldFetch = globalThis.fetch;
    const booking = {verificationProvider:'didit',diditSessionId:event.session_id,guestEmail:'test@example.invalid'};
    const enrichedCtx = {...ctx,runQuery:async()=>booking};
    const report = {...event.decision,status:'Approved',session_id:event.session_id,session_kind:'user',vendor_data:event.vendor_data,
      workflow_id:event.workflow_id,contact_details:{email:booking.guestEmail},decision_trace:{decided_at:new Date((now-90)*1000).toISOString()}};
    const undated = {...event,event_id:'undated-approved',decision:{...event.decision,decision_trace:{}}};
    try {
      globalThis.fetch=async()=>new Response(JSON.stringify(report));
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.decisionAt,(now-90)*1000,'a complete undated webhook reads the provider decision time, not its delivery time');
      assert.equal(result.readFence.email,booking.guestEmail,'enriched approval is bound to the read snapshot');
      const futureDated = {...event,event_id:'future-approved',decision:{...event.decision,decision_trace:{decided_at:new Date((now+3600)*1000).toISOString()}}};
      assert.equal(await webhook.handler(enrichedCtx,signed(futureDated)),true);
      assert.equal(result.decisionAt,(now-90)*1000,'a future-dated event is reconciled against the provider rather than trusted');
      report.decision_trace={decided_at:new Date((now+3600)*1000).toISOString()};
      const alertsBeforeFuture=ownerAlerts.length;
      assert.equal(await webhook.handler(enrichedCtx,signed(futureDated)),true);
      assert.equal(result.decisionAt,undefined,'a future provider decision does not start the verification clock');
      assert.equal(ownerAlerts.length,alertsBeforeFuture+1,'a future provider decision alerts for investigation');
      assert.equal(ownerAlerts.at(-1).reason,'missing_decision_time');
      report.decision_trace={decided_at:new Date((now-90)*1000).toISOString()};
      const racedCtx={runQuery:async()=>booking,runMutation:async(ref)=>ref==='bookings:setDiditResult'?false:true};
      assert.equal(await webhook.handler(racedCtx,signed(undated)),'processing_error','a concurrent change retries the read instead of applying stale evidence');
      booking.diditEventId=undated.event_id;booking.diditEventAt=undated.created_at*1000;
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.reconciliation,true,'a repeated undated webhook reconciles instead of losing newly available decision evidence');
      assert.equal(result.expectedEventId,undated.event_id);
      assert.equal(result.decisionAt,(now-90)*1000);
      assert.equal(await webhook.handler(enrichedCtx,signed({...undated,webhook_type:'data.updated'})),true);
      assert.equal(result.archiveRefresh,undefined,'a duplicate data event does not repeatedly invalidate an archive');
      assert.equal(await webhook.handler(enrichedCtx,signed({...undated,decision:{...undated.decision,poa_verifications:[]}})),true);
      assert.equal(result.reconciliation,true,'a repeated sparse approval also reconciles newly available provider evidence');
      delete booking.diditEventId;delete booking.diditEventAt;
      report.status='Declined';
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.providerStatus,'Declined','a newer provider status supersedes a stale approval');
      assert.equal(await webhook.handler(enrichedCtx,signed({...undated,webhook_type:'data.updated'})),true);
      assert.equal(result.archiveRefresh,true,'a new data event retains its archive refresh when a provider snapshot supersedes its status');
      report.status='Approved';delete report.decision_trace;
      const alertsBefore=ownerAlerts.length;
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.decisionAt,undated.created_at*1000,'a signed status.updated approval supplies Didit’s authoritative transition time when the decision omits one');
      assert.equal(ownerAlerts.length,alertsBefore,'the signed approval timestamp avoids an unnecessary date-review alert');
      const alertsBeforeDataUpdate=ownerAlerts.length;
      assert.equal(await webhook.handler(enrichedCtx,signed({...undated,event_id:'undated-data-update',webhook_type:'data.updated'})),true);
      assert.equal(result.decisionAt,undefined,'a data.updated event is not treated as the approval time');
      assert.equal(ownerAlerts.length,alertsBeforeDataUpdate+1,'a provider snapshot without an approval timestamp remains visible for date review');
      assert.equal(ownerAlerts.at(-1).reason,'missing_decision_time');
      const manualOverrideAt=new Date((now-45)*1000).toISOString();
      report.status_override={overridden_at:manualOverrideAt};
      const manualOverride={...undated,event_id:'manual-override-with-provider-time',decision:{...undated.decision,status_override:{overridden_at:manualOverrideAt}}};
      const alertsBeforeManualOverride=ownerAlerts.length;
      assert.equal(await webhook.handler(enrichedCtx,signed(manualOverride)),true);
      assert.equal(result.decisionAt,(now-45)*1000,'a Didit reviewer override supplies its own provider timestamp when decision_trace omits one');
      assert.equal(ownerAlerts.length,alertsBeforeManualOverride,'a timestamped provider approval does not repeat the missing-time alert');
      report.decision_trace={decided_by:'automatic',decided_at:new Date((now-90)*1000).toISOString()};
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.decisionAt,(now-45)*1000,'the later provider override supersedes the retained automatic decision timestamp');
      report.status_override={overridden_at:new Date((now+3600)*1000).toISOString()};
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.decisionAt,undefined,'an invalid override must not revive the older automatic decision timestamp');
      report.status_override={overridden_at:'not-a-timestamp'};
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.decisionAt,undefined,'an unreadable override cannot start the verification clock');
      delete report.status_override;
      delete report.decision_trace;
      const called=[];globalThis.fetch=async()=>new Response('',{status:503});
      const outageCtx={...enrichedCtx,runMutation:async(ref,args)=>{called.push(ref);if(ref==='bookings:setDiditResult')result=args;return true;}};
      assert.equal(await webhook.handler(outageCtx,signed(undated)),'processing_error','a transient provider outage requests webhook retry');
      assert.deepEqual(called,['bookings:flagDiditProcessingFailure','bookings:setDiditResult'],'outages alert while preserving the signed decision');
      assert.equal(result.decisionAt,undated.created_at*1000,'a signed approval remains timestamped even while provider enrichment is temporarily unavailable');
      booking.diditEventId=undated.event_id;booking.diditEventAt=undated.created_at*1000;
      report.decision_trace={decided_at:new Date((now-90)*1000).toISOString()};
      globalThis.fetch=async()=>new Response(JSON.stringify(report));
      assert.equal(await webhook.handler(enrichedCtx,signed(undated)),true);
      assert.equal(result.reconciliation,true,'a recovered retry processes the current provider snapshot');
      assert.equal(result.decisionAt,(now-90)*1000);
      delete booking.diditEventId;delete booking.diditEventAt;
      globalThis.fetch=async()=>new Response('',{status:403});
      assert.equal(await webhook.handler(outageCtx,signed(undated)),true,'a permanent authorization error alerts without unbounded webhook retries');
    } finally {globalThis.fetch=oldFetch;}
  }
  result=originalApprovalResult;
  const originalResubmitFetch = globalThis.fetch;
  const resubmitReport = { session_id:event.session_id, session_kind:'user', vendor_data:event.vendor_data, workflow_id:event.workflow_id,
    contact_details:{email:'test@example.invalid'}, status:'Resubmitted',
    resubmissions:[{nodes:[{node_id:'poa-1',feature:'POA'}],reasons:{'poa-1':'Please provide a recent utility bill'}}] };
  const resubmitCtx = {...ctx,runQuery:async ref => {
    assert.equal(ref,'bookings:verificationAccess');
    return {diditSessionId:event.session_id,guestEmail:'test@example.invalid'};
  }};
  try {
    let reads=0;
    globalThis.fetch=async()=>{reads++;return new Response(JSON.stringify(resubmitReport));};
    result=undefined;
    assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-details',status:'Resubmitted',decision:{},resubmit_info:{}})),true);
    assert.equal(reads,1,'missing webhook details trigger an authenticated provider read');
    assert.equal(result.status,'requires_input');
    assert.equal(result.readFence.email,'test@example.invalid','provider-enriched signed events carry their read owner fence');
    assert.deepEqual(result.resubmissionFeatures,['address']);
    assert.match(result.note,/proof of address.*recent utility bill/i,'an empty webhook info object must not hide provider resubmission instructions');
    const tiedCurrent={diditSessionId:event.session_id,verificationProvider:'didit',guestEmail:'test@example.invalid',diditEventId:'another-event',diditEventAt:event.created_at*1000};
    const racedCtx={runQuery:async()=>tiedCurrent,runMutation:async(ref)=>ref==='bookings:setDiditResult'?false:true};
    assert.equal(await webhook.handler(racedCtx,signed({...event,event_id:'event-same-second',status:'Resubmitted',decision:{},resubmit_info:{}})), 'processing_error',
      'a stale provider read must retry rather than silently discard a different equal-second event');
    tiedCurrent.diditEventAt-=1000;
    assert.equal(await webhook.handler(racedCtx,signed({...event,event_id:'event-later',status:'Resubmitted',decision:{},resubmit_info:{}})), 'processing_error',
      'a still-current signed event must retry after its provider snapshot is fenced');
    reads-=2;
    result=undefined;
    assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-invalid',status:'Resubmitted',decision:{},resubmit_info:{nodes_to_resubmit:[{feature:'POA'}]}})),true);
    assert.equal(reads,2,'malformed nonempty webhook details trigger an authenticated provider read');
    assert.deepEqual(result.resubmissionFeatures,['address'],'invalid event nodes cannot suppress valid provider instructions');
    result=undefined;
    assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-fallback',status:'Resubmitted',decision:resubmitReport,resubmit_info:{nodes_to_resubmit:[{feature:'POA'}]}})),true);
    assert.equal(reads,2,'valid decision details do not require another provider read');
    assert.deepEqual(result.resubmissionFeatures,['address'],'valid decision details take precedence over malformed event details');
    {
      const providerRequests=[];
      globalThis.fetch=async url=>{
        providerRequests.push(String(url));
        return new Response(JSON.stringify(String(url).includes('include=resubmissions') ? resubmitReport : {...resubmitReport,resubmissions:{unexpected:true},resubmit_info:{nodes_to_resubmit:[]}}));
      };
      result=undefined;
      assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-malformed-history',status:'Resubmitted',decision:{resubmissions:{unexpected:true}}})),true);
      assert.equal(providerRequests.length,2,'malformed webhook and base decision details trigger an enriched provider read');
      assert.match(providerRequests[1],/include=resubmissions/);
      assert.deepEqual(result.resubmissionFeatures,['address']);
      assert.match(result.note,/recent utility bill/i,'the renter receives the recovered provider instruction');
      const sparseResultId='event-resubmit-secondary-unavailable';
      globalThis.fetch=async url=>String(url).includes('include=resubmissions')
        ? new Response('',{status:503})
        : new Response(JSON.stringify({...resubmitReport,resubmissions:[]}));
      result=undefined;
      const sparseReplayCtx={...resubmitCtx,runQuery:async()=>({diditSessionId:event.session_id,guestEmail:'test@example.invalid',diditEventId:sparseResultId})};
      assert.equal(await webhook.handler(sparseReplayCtx,signed({...event,event_id:sparseResultId,status:'Resubmitted',decision:{}})),true);
      assert.equal(result.reconciliation,true);
      assert.equal(result.resubmissionDetailsUnavailable,true,'A same-session fallback is explicitly marked as lacking detail');
      assert.equal(result.resubmissionFeatures,undefined);
      const mismatchedReport={...resubmitReport,contact_details:{email:'other@example.invalid'}};
      globalThis.fetch=async url=>new Response(JSON.stringify(String(url).includes('include=resubmissions') ? mismatchedReport : {...resubmitReport,resubmissions:[]}));
      result=undefined;
      assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-wrong-owner',status:'Resubmitted',decision:{}})),'processing_error',
        'a mismatched enriched response must fail rather than silently discard an owner binding failure');
      assert.equal(result,undefined,'a mismatched provider response cannot update the renter verification');
      globalThis.fetch=async()=>{reads++;return new Response(JSON.stringify(resubmitReport));};
    }
    result=undefined;
    resubmitReport.status='Approved';
    assert.equal(await webhook.handler(resubmitCtx,signed({...event,event_id:'event-resubmit-stale',status:'Resubmitted',decision:{}})),true);
    assert.equal(result.providerStatus,'Approved','a superseded resubmission event reconciles the current provider decision');
    assert.equal(result.status,'verified','a later final provider approval supersedes an older resubmission event');
    assert.deepEqual(result.checks,{identity:'approved',selfie:'approved',address:'approved'});
    assert.equal(result.reconciliation,true);
  } finally { globalThis.fetch=originalResubmitFetch; result=originalApprovalResult; }
  const identity = JSON.stringify(['test rental customer', '1990-01-01']);
  assert.equal(result.personKey, createHmac('sha256', process.env.INVOICE_SECRET).update(`dbc-person-v1:${identity}`).digest('hex'), 'legacy invoice secret remains the default identity key');
  for (const date of ['1990-02-29', '1990-02-31', '2999-01-01']) {
    await webhook.handler(ctx, signed({...event, event_id:`invalid-birth-${date}`, decision:{...event.decision,
      id_verifications:[{...event.decision.id_verifications[0],date_of_birth:date}]}}));
    assert.equal(result.personKey, undefined, 'impossible or future birth dates cannot create an identity-match key');
    assert.equal(result.status, 'verified', 'malformed optional identity data does not overturn the provider approval');
  }
  for (const date of ['2030-02-29', '2030-02-31']) {
    await webhook.handler(ctx, signed({...event, event_id:`invalid-expiry-${date}`, decision:{...event.decision,
      id_verifications:[{...event.decision.id_verifications[0],expiration_date:date}]}}));
    assert.equal(result.documentExpiresAt, undefined, 'invalid calendar dates cannot be normalized into document expiry evidence');
  }
  await webhook.handler(ctx, signed({...event, event_id:'valid-leap-dates', decision:{...event.decision,
    id_verifications:[{...event.decision.id_verifications[0],date_of_birth:'2000-02-29',expiration_date:'2032-02-29'}]}}));
  assert.ok(result.personKey, 'a valid leap-day birth date retains identity matching');
  assert.equal(result.documentExpiresAt, Date.parse('2032-02-29T00:00:00Z'));
  process.env.RESTRICTED_IDENTITY_HMAC_SECRET = 'dedicated-stable-restricted-identity-key';
  await webhook.handler(ctx, signed({...event, event_id:'event-dedicated-identity-key'}));
  assert.equal(result.personKey, createHmac('sha256', process.env.RESTRICTED_IDENTITY_HMAC_SECRET).update(`dbc-person-v1:${identity}`).digest('hex'), 'dedicated stable key is used when configured');
  delete process.env.RESTRICTED_IDENTITY_HMAC_SECRET;
  const flagged = {...event.decision, id_verifications: [{...event.decision.id_verifications[0], warnings: [{risk: 'FRAME_INJECTION_SUSPECTED', log_type: 'information'}]}]};
  assert.equal(await webhook.handler(ctx, signed({...event, event_id:'event-warning', decision:flagged})), true);
  assert.equal(result.status, 'verified', 'an informational warning does not override Didit approval');
  assert.equal(await webhook.handler(ctx, signed({...event, event_id:'event-approved-feature-review', decision:{...event.decision,id_verifications:[{status:'In Review'}]}})), true);
  assert.equal(result.status, 'verified', 'Didit final approval resolves a stale per-check review row when all required feature evidence is present');
  assert.deepEqual(result.checks, {identity:'approved',selfie:'approved',address:'approved'}, 'the final provider decision resolves stale review state');
  assert.deepEqual(result.providerCheckDiscrepancies, [{feature:'identity',state:'review'}], 'the stale per-check state remains available for audit');
  assert.equal(await webhook.handler(ctx, signed({...event, event_id:'event-malformed-feature-rows', decision:{...event.decision,
    id_verifications:[...event.decision.id_verifications, null], poa_verifications:[...event.decision.poa_verifications, null]}})), true);
  assert.equal(result.status, 'verified', 'Didit final approval remains authoritative when feature rows are malformed or stale');
  assert.deepEqual(result.checks,{identity:'approved',selfie:'approved',address:'approved'});
  assert.deepEqual(result.providerCheckDiscrepancies,[{feature:'identity',state:'processing'},{feature:'address',state:'processing'}],
    'malformed feature rows remain visible as diagnostics without blocking provider approval');
  assert.equal(result.documentExpiresAt, undefined, 'incomplete ID evidence cannot invent an expiry');
  const providerReviewEvent = {...event, event_id:'event-provider-review', status:'In Review', decision:{
    ...event.decision,
    warnings:[{feature:'POA',risk:'ADDRESS_MISMATCH',short_description:'Proof of address requires review.',long_description:'Private extended details.',additional_data:{document_number:'must-not-persist'}}],
    poa_verifications:[{status:'In Review'}],
  }};
  assert.equal(await webhook.handler(ctx, signed(providerReviewEvent)), true);
  assert.equal(result.status, 'manual_review', 'a provider-level In Review stays pending even if prior workflow checks had passed');
  assert.equal(result.providerStatus, 'In Review');
  assert.equal(result.note, 'Didit flagged a mismatch on your proof of address. The team is reviewing it and will let you know if you need to do anything.', 'a scoped POA mismatch shows fixed guidance without asking the renter to retry');
  assert.equal(JSON.stringify(result).includes('must-not-persist'), false, 'provider PII and additional data never enter the booking note');
  const traceReviewEvent = {...event, event_id:'event-provider-review-trace-warning', status:'In Review', decision:{
    ...event.decision, warnings:[], decision_trace:{status_warnings:[{risk:'ADDRESS_MISMATCH',short_description:'<b>Address mismatch</b>',additional_data:{document_number:'private-document'}}]},
    poa_verifications:[{status:'In Review'}],
  }};
  assert.equal(await webhook.handler(ctx, signed(traceReviewEvent)), true);
  assert.equal(result.note, 'Didit requested a team review: Address mismatch', 'decision-trace warnings explain the provider review');
  assert.equal(JSON.stringify(result).includes('private-document'), false, 'review notes exclude provider warning metadata');
  const unsafeReviewEvent = {...traceReviewEvent, event_id:'event-provider-review-unsafe', decision:{
    ...traceReviewEvent.decision, decision_trace:{status_warnings:[{short_description:'Address mismatch. Visit www.example.invalid or contact person@example.invalid\u202e'}]}
  }};
  assert.equal(await webhook.handler(ctx,signed(unsafeReviewEvent)),true);
  assert.match(result.note,/Address mismatch/);
  assert.doesNotMatch(result.note,/www\.example|person@example|\u202e/i,'review guidance also removes untrusted links and contact information');
  const providerReviewWithoutWarning = {...event, event_id:'event-provider-review-feature-only', status:'In Review', decision:{
    ...event.decision,
    warnings:[],
    id_verifications:[{status:'In Review'}],
    liveness_checks:[{status:'Approved'}], face_matches:[{status:'Approved'}], poa_verifications:[{status:'Approved'}],
  }};
  await webhook.handler(ctx, signed(providerReviewWithoutWarning));
  assert.equal(result.status, 'manual_review');
  assert.equal(result.note, 'Didit requested a team review of the photo ID.', 'feature-level review is identified even if Didit omits a warning description');
  {
    const oldFetch = globalThis.fetch;
    let failures=0;
    const sparseCtx = {...ctx, runQuery: async () => ({diditSessionId:event.session_id,guestEmail:'test@example.invalid'}),
      runMutation:async(ref,args)=>{if(ref==='bookings:flagDiditProcessingFailure'){failures++;return true;} return ctx.runMutation(ref,args);}};
    const report = {...providerReviewEvent.decision,session_id:event.session_id,session_kind:'user',vendor_data:event.vendor_data,
      workflow_id:event.workflow_id,contact_details:{email:'test@example.invalid'},status:'In Review'};
    try {
      globalThis.fetch = async () => new Response(JSON.stringify(report));
      result=undefined;
      assert.equal(await webhook.handler(sparseCtx,signed({...event,event_id:'sparse-review',status:'In Review',decision:{}})),true);
      assert.match(result.note,/flagged a mismatch on your proof of address/, 'sparse review events read the bound provider reason');
      globalThis.fetch = async () => new Response('',{status:503});
      result=undefined;
      assert.equal(await webhook.handler(sparseCtx,signed({...event,event_id:'sparse-review-outage',status:'In Review',decision:{}})),'processing_error');
      assert.equal(result.status,'manual_review','a provider outage must not allow an already-approved booking to bypass a review');
      assert.equal(failures,1,'transient provider failure alerts the team and requests a webhook retry');
      globalThis.fetch = async () => new Response('',{status:403});
      result=undefined;
      assert.equal(await webhook.handler(sparseCtx,signed({...event,event_id:'sparse-review-forbidden',status:'In Review',decision:{}})),true);
      assert.equal(result.status,'manual_review');
      assert.equal(failures,2,'permanent credential failures alert the team without an endless provider retry');
      report.status='Approved';
      report.poa_verifications=[{status:'Approved'}];
      globalThis.fetch = async () => new Response(JSON.stringify(report));
      result=undefined;
      assert.equal(await webhook.handler(sparseCtx,signed({...event,event_id:'sparse-review-stale',status:'In Review',decision:{}})),true);
      assert.equal(result.status,'verified','the current provider decision is reconciled instead of silently discarding a stale event');
      assert.equal(result.reconciliation,true);
      assert.equal(result.requireApplied,true);
      assert.equal(result.expectedEventId,null,'the provider snapshot is fenced against concurrent webhook changes');
      const racingCtx={...sparseCtx,runMutation:async(ref,args)=>ref==='bookings:setDiditResult'?false:sparseCtx.runMutation(ref,args)};
      assert.equal(await webhook.handler(racingCtx,signed({...event,event_id:'sparse-review-race',status:'In Review',decision:{}})),'processing_error',
        'a failed snapshot compare-and-set requests another retry rather than silently losing the current provider state');
      report.poa_verifications=[{status:'In Review'}];
      result=undefined;
      await webhook.handler(sparseCtx,signed({...event,event_id:'sparse-review-incomplete-approval',status:'In Review',decision:{}}));
      assert.equal(result.status,'verified','Didit final approval resolves a stale address review row');
      assert.deepEqual(result.providerCheckDiscrepancies,[{feature:'address',state:'review'}],'the stale address row remains auditable after approval');
    } finally { globalThis.fetch=oldFetch; }
  }
  await webhook.handler(ctx, signed(providerReviewEvent));
  const mappedProviderReview = { ...result };
  assert.match(mappedProviderReview.note,/flagged a mismatch on your proof of address/);
  await webhook.handler(ctx, signed({...event, event_id:'event-unreadable-id', status:'Declined', decision:{
    id_verifications:[{node_id:'photo-id',status:'Declined',warnings:[{risk:'PORTRAIT_IMAGE_NOT_DETECTED'}]}],
    liveness_checks:[{status:'Approved'}],face_matches:[{node_id:'face-match',status:'Declined'}],poa_verifications:[{status:'Approved'}],decision_trace:{decided_by:'automatic'},
  }}));
  assert.equal(result.status,'rejected');
  assert.match(result.note,/could not find a photo on your ID/i);
  assert.equal(result.checks.address,'approved','a failed ID does not erase an independently approved address');
  await webhook.handler(ctx, signed({...event, event_id:'event-other-decline',status:'Declined',decision:{id_verifications:[{node_id:'photo-id',status:'Declined',warnings:[{risk:'UNRECOGNIZED_CODE'}]}],decision_trace:{decided_by:'automatic'}}}));
  assert.match(result.note,/contact the team/i,'unknown failure reasons do not expose provider codes or invent a cause');
  for (const [name, idRows] of [
    ['no-actionable-node',[{status:'Approved'}]],
    ['missing-node-id',[{status:'Declined'}]],
    ['repeated-node-id',Array.from({length:2},()=>({node_id:'same',status:'Declined'}))],
    ['bounded-node-cap',Array.from({length:21},(_, index)=>({node_id:`declined-${index}`,status:'Declined'}))],
  ]) {
    await webhook.handler(ctx,signed({...event,event_id:`event-declined-${name}`,status:'Declined',decision:{
      id_verifications:idRows,poa_verifications:[{status:'Approved'}],decision_trace:{decided_by:'automatic'},
    }}));
    assert.equal(result.status,'rejected');
    assert.match(result.note,/no more online retries.*book the same rental in their own name.*refund your original booking/i,`${name} must not advertise a dead renter action`);
  }
  await webhook.handler(ctx,signed({...event,event_id:'event-human-decline',status:'Declined',decision:{id_verifications:[{status:'Declined'}],decision_trace:{decided_by:'manual'}}}));
  assert.equal(result.status,'rejected');assert.match(result.note,/cannot offer another attempt/i,'manual Didit declines do not masquerade as renter-retryable failures');
  await webhook.handler(ctx,signed({...event,event_id:'event-kyc-expired',status:'Kyc Expired',decision:{id_verifications:[{node_id:'expired-id',status:'Kyc Expired',expiration_date:'2020-01-01'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}]}}));
  assert.equal(result.status,'requires_input','an expired ID requests a replacement rather than looking like an identity rejection');
  assert.match(result.note,/photo ID has expired/i);assert.equal(result.checks.identity,'requires_input');assert.equal(result.checks.address,'approved');
  assert.equal(await webhook.handler(ctx, signed({...event, event_id:'event-top-warning', decision:{...event.decision, warnings:[{risk:'OTHER'}]}})), true);
  assert.equal(result.status, 'verified', 'a provider warning does not override Didit approval');
  const currentSignature = signed({...event, event_id: 'event-previous'});
  assert.equal(await webhook.handler(ctx, {...currentSignature, signature: '0'.repeat(64), previousSignature: currentSignature.signature}), true,
    'a previous-signature header signed with the current key remains valid');
  const rotatedSignature = signed({...event, event_id: 'event-rotated'}, process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS);
  assert.equal(await webhook.handler(ctx, {...rotatedSignature, signature: '0'.repeat(64), previousSignature: rotatedSignature.signature}), true,
    'the previous-signature header is checked with the configured previous key during Didit key rotation');
  const rawSignature = signed({...event, event_id: 'event-raw'});
  assert.equal(await webhook.handler(ctx, {...rawSignature, signature: '0'.repeat(64), rawSignature: createHmac('sha256', process.env.DIDIT_WEBHOOK_SECRET).update(rawSignature.body).digest('hex')}), true,
    'a valid full-body raw signature is accepted when V2 is unavailable');
  const originalWebhookFetch=global.fetch;
  ctx.runQuery=async()=>({diditSessionId:event.session_id,guestEmail:'test@example.invalid'});
  const webhookReport={...event.decision,status:'Approved',session_id:event.session_id,session_kind:'user',vendor_data:event.vendor_data,workflow_id:event.workflow_id,contact_details:{email:'test@example.invalid'}};
  global.fetch=async()=>new Response(JSON.stringify(webhookReport));
  assert.equal(await webhook.handler(ctx, signed({...event, event_id: 'event-2', decision: {...event.decision, poa_verifications: []}})), true);
  assert.equal(result.status, 'verified', 'a sparse event is checked against the bound provider report');
  const bindingCalls=[];
  const staleBindingCtx={runQuery:async(ref)=>{
    assert.equal(ref,'bookings:verificationAccess');
    return null;
  },runMutation:async(ref,args)=>{
    if(ref==='bookings:setDiditResult')return false;
    if(ref==='bookings:flagDiditWebhookRejection'){bindingCalls.push({ref,args});return true;}
    throw Error(`Unexpected mutation ${ref}`);
  }};
  const staleEvent={...event,event_id:'old-session-event',session_id:'old-session'};
  assert.equal(await webhook.handler(staleBindingCtx,signed(staleEvent)),false,'A validly signed event from a non-current session is rejected without changing the booking');
  assert.deepEqual(bindingCalls[0].args,{reason:'booking_binding',bookingId:'booking-1',
    sessionRef:createHash('sha256').update('old-session').digest('hex').slice(0,12),
    eventRef:createHash('sha256').update('old-session-event').digest('hex').slice(0,12),providerStatus:'Approved'},
    'A binding rejection carries a booking link and bounded hashes, never raw provider session or event IDs');
  let staleRejectionAlerted=false;
  const outOfOrderCtx={runQuery:async(ref,args)=>{
    assert.equal(ref,'bookings:verificationAccess');
    assert.equal(args.bookingId,'booking-1');
    return {verificationProvider:'didit',diditSessionId:event.session_id,diditEventId:'newer-approved-event',diditEventAt:(now+1)*1000};
  },runMutation:async(ref)=>{
    if(ref==='bookings:setDiditResult')return false;
    if(ref==='bookings:flagDiditWebhookRejection'){staleRejectionAlerted=true;return true;}
    throw Error(`Unexpected mutation ${ref}`);
  }};
  assert.equal(await webhook.handler(outOfOrderCtx,signed({...event,event_id:'delayed-in-progress',created_at:now-1,status:'In Progress'})),true,
    'A signed but superseded status event is acknowledged so Didit does not treat normal out-of-order delivery as a rejected webhook');
  assert.equal(staleRejectionAlerted,false,'a superseded event does not create a false webhook-rejection warning');
  webhookReport.poa_verifications=[];
  assert.equal(await webhook.handler(ctx, signed({...event, event_id: 'event-3', decision: {...event.decision, poa_verifications: []}})), true);
  assert.equal(result.status, 'verified', 'Didit final approval is authoritative when its current report omits address feature rows');
  assert.deepEqual(result.checks,{identity:'approved',selfie:'approved',address:'approved'});
  assert.deepEqual(result.providerCheckDiscrepancies,[{feature:'address',state:'waiting'}]);
  webhookReport.poa_verifications=event.decision.poa_verifications; webhookReport.face_matches=[];
  assert.equal(await webhook.handler(ctx, signed({...event, event_id: 'event-4', decision: {...event.decision, face_matches: []}})), true);
  assert.equal(result.status, 'verified', 'Didit final approval remains authoritative when an optional face-match row is missing');
  assert.deepEqual(result.checks,{identity:'approved',selfie:'approved',address:'approved'});
  assert.deepEqual(result.providerCheckDiscrepancies,[{feature:'selfie',state:'waiting'}]);
  webhookReport.status='Declined'; webhookReport.decision_trace={decided_by:'automatic'}; webhookReport.id_verifications=[{node_id:'photo-id',status:'Declined',warnings:[{risk:'PORTRAIT_IMAGE_NOT_DETECTED'}]}];
  assert.equal(await webhook.handler(ctx,signed({...event,event_id:'event-failure',status:'Declined',decision:{}})),true);
  assert.equal(result.status,'rejected'); assert.match(result.note,/could not find a photo/i,'sparse failure reads the bound provider result before notifying the renter');
  webhookReport.id_verifications=[{status:'Approved'}];
  webhookReport.poa_verifications=[{node_id:'address-proof',status:'Declined',warnings:[{risk:'ADDRESS_MISMATCH',short_description:'42 Example Road does not match'}]}];
  const declinedAddressEvent={...event,event_id:'event-address-failure',status:'Declined',decision:{}};
  assert.equal(await webhook.handler(ctx,signed(declinedAddressEvent)),true);
  assert.equal(result.status,'rejected');
  assert.equal(result.checks.address,'rejected');
  assert.match(result.note,/did not match.*recent document.*retry/);
  assert.doesNotMatch(result.note,/42 Example Road|ADDRESS_MISMATCH/);
  for (const [location, code, feature, logType] of [
    ['poa','ADDRESS_MISMATCH_EXTRA',undefined,undefined], ['poa','ADDRESS_MISMATCH',undefined,'information'],
    ['id','ADDRESS_MISMATCH',undefined,undefined], ['top','ADDRESS_MISMATCH',undefined,undefined],
    ['top','ADDRESS_MISMATCH','OCR',undefined], ['approved','ADDRESS_MISMATCH',undefined,undefined],
  ]) {
    webhookReport.warnings=location==='top'?[{risk:code,feature,log_type:logType}]:[];
    webhookReport.id_verifications=[{status:location==='id'?'Declined':'Approved',warnings:location==='id'?[{risk:code}]:[]}];
    webhookReport.poa_verifications=[{status:location==='approved'?'Approved':'Declined',warnings:['poa','approved'].includes(location)?[{risk:code,log_type:logType}]:[]}];
    assert.equal(await webhook.handler(ctx,signed({...declinedAddressEvent,event_id:`address-failure-${location}-${code}-${feature}-${logType}`})),true);
    assert.doesNotMatch(result.note,/did not match/,'only the exact scoped address decision can produce mismatch guidance');
  }
  webhookReport.warnings=[];
  webhookReport.poa_verifications=[{status:'Declined',warnings:[{risk:'ADDRESS_MISMATCH'}]}];
  for (const [decidedBy,risks] of [['manual',[]],['automatic',['SUSPECTED_FRAUD']]]) {
    webhookReport.decision_trace={decided_by:decidedBy};
    webhookReport.id_verifications=[{status:'Approved',warnings:risks.map(risk=>({risk}))}];
    assert.equal(await webhook.handler(ctx,signed({...declinedAddressEvent,event_id:`address-failure-${decidedBy}-guard`})),true);
    assert.match(result.note,/cannot offer another attempt/,'mismatch guidance cannot introduce retry for a guarded decision');
  }
  const priorResult=result;global.fetch=async()=>{throw Error('provider unavailable')};
  const failureRef=[];const unavailableCtx={...ctx,runMutation:async(ref,args)=>{failureRef.push(ref);return true}};
  assert.equal(await webhook.handler(unavailableCtx,signed({...event,event_id:'event-failure-offline',status:'Declined',decision:{}})),'processing_error');
  assert.deepEqual(failureRef,['bookings:flagDiditProcessingFailure'],'failure detail is not replaced by an irreversible generic email during provider outage');
  assert.equal(result,priorResult);
  global.fetch=originalWebhookFetch;
  result = null;
  assert.equal(await webhook.handler(ctx, {...signed(event), signature: '0'.repeat(64)}), false);
  assert.equal(result, null, 'forged callback must not change booking');
  assert.deepEqual(ownerAlerts.at(-1),{reason:'signature'},'a forged callback that claims the configured Didit app creates a rate-limited operational alert without booking data');
  const alertedCount=ownerAlerts.length;
  assert.equal(await webhook.handler(ctx,{...signed(event),signature:'0'.repeat(64),body:JSON.stringify({...event,application_id:'other-app'})}),false);
  assert.equal(ownerAlerts.length,alertedCount,'unrelated internet traffic is logged but does not page the owner');
  assert.equal(await webhook.handler(ctx, signed({...event, environment: 'live'})), false);
  assert.equal(await webhook.handler(ctx, signed({...event, timestamp: now - 3600})), false);
  let futureAlert;
  const futureCtx={...ctx,runMutation:async(ref,args)=>{if(ref==='bookings:flagDiditWebhookRejection'){futureAlert=args;return true;}throw Error(`Unexpected mutation ${ref}`);}};
  assert.equal(await webhook.handler(futureCtx, signed({...event,event_id:'future-created-at',created_at:now+3600})), false,
    'an authenticated future-dated provider event cannot poison the booking watermark');
  assert.equal(futureAlert?.reason,'timestamp','the team is alerted when a provider clock exceeds the accepted skew');
  {
    const futureWithinSkew = {...event,event_id:'future-created-at-within-skew',created_at:now+120,
      decision:{...event.decision,decision_trace:{}}};
    const applied=[];
    const futureSkewCtx={
      runQuery:async(ref)=>{
        assert.equal(ref,'bookings:verificationAccess');
        return {_id:'booking-1',verificationProvider:'didit',diditSessionId:event.session_id,guestEmail:'test@example.invalid'};
      },
      runMutation:async(ref,args)=>{
        if(ref==='bookings:setDiditResult'){applied.push(args);return true;}
        if(ref==='bookings:flagDiditProcessingFailure')return true;
        throw Error(`Unexpected future-skew mutation ${ref}`);
      },
    };
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response('',{status:503});
      assert.equal(await webhook.handler(futureSkewCtx,signed(futureWithinSkew)),'processing_error',
        'provider enrichment outage remains retryable for a slightly future-dated signed event');
      assert.equal(applied.length,1);
      assert.equal(applied[0].decisionAt,undefined,
        'a created_at within accepted clock skew cannot become a future approval timestamp');
    } finally {globalThis.fetch=oldFetch;}
  }
  assert.equal(await webhook.handler(ctx, signed({...event, event_id: 'event-expired', status: 'Expired'})), true);
  assert.equal(result.status, 'requires_input');
  assert.match(result.note, /link expired/);
  const resubmittedEvent = {...event, event_id: 'event-resubmitted', status: 'Resubmitted',
    resubmit_info: {nodes_to_resubmit: [{node_id: 'feature_poa', feature: 'PROOF_OF_ADDRESS'}], reasons: {feature_poa: 'Poor document quality'}}};
  delete resubmittedEvent.decision;
  assert.equal(await webhook.handler(ctx, signed(resubmittedEvent)), true);
  assert.equal(result.status, 'requires_input', 'a Didit resubmission webhook returns the booking to renter action');
  assert.equal(result.providerStatus, 'Resubmitted', 'webhook reconciliation keeps the provider session state attached to the booking update');
  assert.deepEqual(result.resubmissionFeatures, ['address'], 'the v3 resubmit_info feature maps the requested POA step without a decision object');
  assert.match(result.note, /proof of address.*clear and well lit/i, 'recognised provider reasons produce fixed renter guidance');
  const previousIdNowApproved = {...resubmittedEvent, event_id:'event-resubmit-after-id-approved',
    decision:{
      id_verifications:[{status:'Approved',node_id:'identity-1'}],
      liveness_checks:[{status:'Approved',node_id:'liveness-1'}],
      poa_verifications:[{status:'Approved',node_id:'feature_poa'}],
    }};
  assert.equal(await webhook.handler(ctx,signed(previousIdNowApproved)),true);
  assert.deepEqual(result.resubmissionFeatures,['address']);
  assert.deepEqual(result.resubmissionApprovedFeatures,['identity'],
    'Only confirmed, unrequested stages may clear a prior resubmission badge');
  const addressResubmission={...resubmittedEvent,event_id:'event-resubmit-address-mismatch',
    decision:{poa_verifications:[{status:'In Review',node_id:'feature_poa',warnings:[{risk:'ADDRESS_MISMATCH',short_description:'42 Example Road'}]}]}};
  assert.equal(await webhook.handler(ctx,signed(addressResubmission)),true);
  assert.equal(result.status,'requires_input');
  assert.deepEqual(result.resubmissionFeatures,['address']);
  assert.match(result.note,/did not match.*recent document.*requested step/);
  assert.doesNotMatch(result.note,/42 Example Road|ADDRESS_MISMATCH/);
  assert.equal(await webhook.handler(ctx,signed({...addressResubmission,event_id:'event-resubmit-address-mismatch-other-node',
    decision:{poa_verifications:[{...addressResubmission.decision.poa_verifications[0],node_id:'other_address_node'}]}})),true);
  assert.doesNotMatch(result.note,/did not match/,'a warning on a different node cannot explain this request');
  const splitResubmission = {...resubmittedEvent, event_id:'event-resubmit-split',
    resubmit_info:{nodes_to_resubmit:[{node_id:'feature_poa',feature:'PROOF_OF_ADDRESS'}]},
    decision:{resubmit_info:{nodes_to_resubmit:[{node_id:'feature_poa',feature:'PROOF_OF_ADDRESS'}],reasons:{feature_poa:'Upload a recent bill'}}}};
  assert.equal(await webhook.handler(ctx,signed(splitResubmission)),true);
  assert.match(result.note,/recent utility bill/, 'matching current decision guidance fills missing webhook reasons');
  splitResubmission.event_id = 'event-resubmit-equivalent-address-feature';
  splitResubmission.decision.resubmit_info.nodes_to_resubmit[0].feature = 'POA';
  assert.equal(await webhook.handler(ctx,signed(splitResubmission)),true);
  assert.match(result.note,/recent utility bill/, 'equivalent Didit address feature names retain guidance for the same node');
  splitResubmission.event_id = 'event-resubmit-different-node';
  splitResubmission.decision.resubmit_info.nodes_to_resubmit[0].node_id = 'different_node';
  assert.equal(await webhook.handler(ctx,signed(splitResubmission)),true);
  assert.doesNotMatch(result.note,/recent utility bill/, 'guidance from different steps must never be attributed to the current request');
  splitResubmission.event_id = 'event-resubmit-different-feature';
  splitResubmission.decision.resubmit_info.nodes_to_resubmit[0] = {node_id:'feature_poa', feature:'OCR'};
  assert.equal(await webhook.handler(ctx,signed(splitResubmission)),true);
  assert.doesNotMatch(result.note,/recent utility bill/, 'the same node identifier on another feature must not share guidance');
  const unsafeResubmission = {...resubmittedEvent, event_id:'event-resubmit-unsafe', resubmit_info:{
    nodes_to_resubmit:[{node_id:'feature_poa',feature:'PROOF_OF_ADDRESS'}],
    reasons:{feature_poa:'<b>Upload a clearer bill</b> at https://example.invalid/secret or email person@example.invalid\u202e'}
  }};
  assert.equal(await webhook.handler(ctx,signed(unsafeResubmission)),true);
  assert.match(result.note,/proof of address/i,'unknown guidance still identifies the requested step');
  assert.doesNotMatch(result.note,/clearer bill|<b>|https:\/\/|person@example|\u202e/i,'unrecognised provider text is never exposed');
  unsafeResubmission.event_id='event-resubmit-personal-details';
  unsafeResubmission.resubmit_info.reasons.feature_poa='Address 42 Example Road and date of birth 01/01/1990 did not match';
  assert.equal(await webhook.handler(ctx,signed(unsafeResubmission)),true);
  assert.doesNotMatch(result.note,/42 Example|01\/01\/1990|did not match/i,'provider text cannot leak personal details or sensitive signals');
  const failureCalls=[];const broken={runMutation:async(ref,args)=>{failureCalls.push({ref,args});if(ref==='bookings:setDiditResult')throw Error('private provider detail');return true;}};
  assert.equal(await webhook.handler(broken,signed(event)),'processing_error','a signed callback with an internal failure is retryable, not malformed');
  assert.equal(failureCalls[1].ref,'bookings:flagDiditProcessingFailure');assert.equal(failureCalls[1].args.sessionId,event.session_id);
  failureCalls.length=0;assert.equal(await webhook.handler(broken,{...signed(event),signature:'0'.repeat(64)}),false);assert.equal(failureCalls.length,1,'a spoofed callback claiming this Didit application creates only a rate-limited operational alert');assert.equal(failureCalls[0].ref,'bookings:flagDiditWebhookRejection');assert.deepEqual(failureCalls[0].args,{reason:'signature'});
  failureCalls.length=0;assert.equal(await webhook.handler(broken,signed({...event,status:'Provider Added Status'})),'processing_error');assert.equal(failureCalls[0].ref,'bookings:flagDiditProcessingFailure','unknown signed statuses are surfaced instead of silently acknowledged');

  for (const idVerifyStatus of ['manual_review', 'rejected']) {
    let contactedProvider = false;
    const originalFetch = global.fetch;
    global.fetch = async () => { contactedProvider = true; throw Error('unexpected provider call'); };
    try {
      await assert.rejects(bookingSession.handler({runQuery:async ref=>ref==='accounts:_byToken'
        ? {email:'renter@example.invalid',emailVerifiedAt:1}
        : {status:'confirmed',verificationProvider:'didit',idVerifyStatus,guestEmail:'renter@example.invalid',accountAccessRequired:false}},
        {bookingId:'booking-1',accountToken:'owner'}),/not ready for verification/);
      assert.equal(contactedProvider,false);
    } finally { global.fetch = originalFetch; }
    assert.equal(await setDiditSession.handler({db:{get:async()=>({status:'confirmed',verificationProvider:'didit',idVerifyStatus})}},
      {bookingId:'booking-1',sessionId:'another-session'}),false);
  }

  for (const [billingAddress, expected] of [
    ['10 Downing Street, London SW1A 1AA', 'verified'],
    ['10 Downing Street, London SW1A 2AA', 'verified'],
    ['10 Downing Street, London', 'verified'],
  ]) {
    const booking = { _id:'booking-1',lineItems:[],verificationProvider: 'didit', diditSessionId: 'session-1', billingAddress, idVerifyStatus: 'processing', guestEmail: 'renter@example.invalid' };
    let patch;
    const db = {
      get: async () => booking,
      patch: async (_, value) => { patch = value; },
      query: () => ({ withIndex: () => ({ first: async () => null, collect: async () => [], take: async () => [] }) }),
    };
    const mutationCtx = { db, scheduler: { runAfter: async () => {} } };
    assert.equal(await setDiditResult.handler(mutationCtx, {
      bookingId: 'booking-1', sessionId: 'session-1', eventId: 'event-1', eventAt: now * 1000,
      status: 'verified', providerStatus: 'Approved', checks:{identity:'approved',selfie:'approved',address:'approved'}, poaPostcodes: ['SW1A 1AA'],
    }), true);
    assert.equal(patch.idVerifyStatus, expected, billingAddress);
  }
  const reviewCase = {_id:'booking-1',status:'confirmed',lineItems:[],verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'processing',verificationNote:'Old note'};
  const reviewDb = {get:async()=>reviewCase,patch:async(_id,value)=>Object.assign(reviewCase,value),insert:async()=> 'review-email-id',
    query:()=>({withIndex:()=>({first:async()=>null,collect:async()=>[],take:async()=>[],order:()=>({take:async()=>[]})})})};
  await setDiditResult.handler({db:reviewDb,scheduler:{runAfter:async()=>{}}}, mappedProviderReview);
  assert.equal(reviewCase.verificationNote, mappedProviderReview.note, 'the specific provider review reason is persisted for the admin and renter status views');
  {
    const booking={_id:'booking-1',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'processing',guestEmail:'test@example.invalid'};
    const db={get:async()=>booking,patch:async(_id,value)=>Object.assign(booking,value),insert:async()=> 'review-email-id',
      query:()=>({withIndex:()=>({first:async()=>null,collect:async()=>[],take:async()=>[],order:()=>({take:async()=>[]})})})};
    const mutationCtx={db,scheduler:{runAfter:async()=>{}}};
    const attempts=[];
    const webhookCtx={runQuery:async()=>({...booking}),runMutation:async(ref,args)=>{
      if(ref==='bookings:setDiditResult'){const applied=await setDiditResult.handler(mutationCtx,args);attempts.push({args,applied});return applied;}
      if(ref==='bookings:flagDiditProcessingFailure')return true;
      throw Error(`Unexpected call ${ref}`);
    }};
    const sparse={...event,event_id:'stateful-sparse-review',status:'In Review',decision:{}};
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response('',{status:503});
      assert.equal(await webhook.handler(webhookCtx,signed(sparse)),'processing_error');
      assert.equal(booking.idVerifyStatus,'manual_review');
      assert.match(booking.verificationNote,/remains pending/);
      globalThis.fetch=async()=>new Response(JSON.stringify({...providerReviewEvent.decision,session_id:event.session_id,session_kind:'user',vendor_data:event.vendor_data,
        workflow_id:event.workflow_id,contact_details:{email:booking.guestEmail},status:'In Review'}));
      assert.equal(await webhook.handler(webhookCtx,signed(sparse)),true);
      assert.match(booking.verificationNote,/flagged a mismatch on your proof of address/, `a real duplicate-event retry enriches the persisted review reason: ${JSON.stringify(attempts)}`);
    } finally {globalThis.fetch=oldFetch;}
  }
  {
    const { verificationDeadlineAt, verificationSessionCanOpen, accountIdentityVerified } = load('shared/verificationProgress.ts');
    const { bookingVerificationProvenance } = load('shared/renterRentalActionGate.ts');
    const booking={_id:'booking-undated-late',status:'pending_verification',lineItems:[{start:Date.now()-4*86400000,pickupTime:'12:00'}],verificationProvider:'didit',diditSessionId:'session-undated',idVerifyStatus:'processing',guestEmail:'test@example.invalid'};
    const chain={first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>chain};
    const db={get:async()=>booking,patch:async(_id,value)=>Object.assign(booking,value),insert:async()=> 'synthetic-id',query:()=>({withIndex:()=>chain})};
    const ctx={db,scheduler:{runAfter:async()=>{}}};
    const checks={identity:'approved',selfie:'approved',address:'approved'};
    const result={bookingId:booking._id,sessionId:booking.diditSessionId,status:'verified',providerStatus:'Approved',checks,poaPostcodes:[]};
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'undated',eventAt:Date.now()-2000}),true);
    assert.equal(booking.idVerifyStatus,'verified');
    assert.equal(booking.diditSessionId,'session-undated');
    assert.equal(booking.verificationLateBlockedAt,undefined,'a delivery time is not evidence of late approval');
    assert.equal(booking.idVerifiedAt,undefined);
    assert.equal(bookingVerificationProvenance(booking),null,'an undated approval cannot authorize booking confirmation');
    assert.equal(verificationSessionCanOpen(booking),false,'the provider-approved session is not replaced while the decision time is missing');
    assert.equal(accountIdentityVerified({idVerified:true,rentalVerification:{}}),false,'missing approval time cannot create a badge');
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'declined-undated',eventAt:Date.now()-1900,status:'rejected',providerStatus:'Declined',checks:{identity:'rejected',selfie:'approved',address:'approved'}}),true);
    assert.equal(booking.idVerifyStatus,'rejected','a later decline must revoke even an undated approval after the cutoff');
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'approved-undated-again',eventAt:Date.now()-1800}),true);
    assert.equal(booking.idVerifyStatus,'verified');
    const deadline=verificationDeadlineAt(booking);
    assert.ok(deadline<Date.now());
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'dated',eventAt:Date.now()-1000,decisionAt:deadline-1000}),true);
    assert.equal(booking.idVerifiedAt,deadline-1000,'provider recovery uses the real approval time');
    assert.equal(booking.verificationLateBlockedAt,undefined);
    assert.equal(bookingVerificationProvenance(booking),'didit');
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'resubmitted',eventAt:Date.now(),status:'requires_input',providerStatus:'Resubmitted',checks:{identity:'requires_input',selfie:'approved',address:'approved'}}),true);
    assert.equal(booking.diditSessionApprovedAtTrusted,undefined,'resubmission invalidates the old decision generation');
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'approved-again-undated',eventAt:Date.now()+1}),true);
    assert.equal(booking.idVerifiedAt,undefined,'a new undated approval cannot borrow the earlier decision time');
    assert.equal(bookingVerificationProvenance(booking),null,'the old approval cannot authorize a pending booking after resubmission');
    assert.equal(booking.verificationLateBlockedAt,undefined,'an undated new decision is not falsely labelled late');
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'dated-again',eventAt:Date.now()+2,decisionAt:deadline-1000}),true);
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'declined',eventAt:Date.now()+3,status:'rejected',providerStatus:'Declined',checks:{identity:'rejected',selfie:'approved',address:'approved'}}),true);
    assert.equal(await setDiditResult.handler(ctx,{...result,eventId:'approved-after-decline-undated',eventAt:Date.now()+4}),true);
    assert.equal(booking.idVerifiedAt,undefined,'a new undated approval cannot borrow a decision preceding a decline');
    assert.equal(bookingVerificationProvenance(booking),null);
  }
  {
    const { renterRentalActionReady } = load('shared/renterRentalActionGate.ts');
    const { accountIdentityVerified } = load('shared/verificationProgress.ts');
    const booking={_id:'booking-historic-active',status:'active',paidConfirmedAt:Date.now()-10000,verificationProvider:'didit',diditSessionId:'historic-session',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-20000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},guestEmail:'test@example.invalid',lineItems:[]};
    const chain={first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>chain};
    const ctx={db:{get:async()=>booking,patch:async(_id,patch)=>Object.assign(booking,patch),insert:async()=> 'synthetic-id',query:()=>({withIndex:()=>chain})},scheduler:{runAfter:async()=>{}}};
    const approval={bookingId:booking._id,sessionId:booking.diditSessionId,eventId:'undated-active',eventAt:Date.now()-1000,status:'verified',providerStatus:'Approved',checks:booking.verificationChecks,poaPostcodes:[]};
    assert.equal(await setDiditResult.handler(ctx,approval),true);
    assert.equal(booking.idVerifiedAt,undefined,'reconciliation removes the invented legacy approval time');
    assert.equal(booking.diditConfirmedUndatedApproval,true,'already paid and confirmed rentals retain their historical approval');
    assert.equal(renterRentalActionReady(booking),true,'the active rental keeps its customer actions');
    assert.equal(renterRentalActionReady({...booking,status:'pending_verification'}),false,'historical proof cannot approve a pending booking');
    assert.equal(renterRentalActionReady({...booking,paidConfirmedAt:Date.now()+86400000}),false,'a future payment timestamp cannot unlock the rental or handover');
    assert.equal(accountIdentityVerified({idVerified:true,rentalVerification:{}}),false,'historical booking proof is not a reusable account badge');
    const decidedAt=Date.now()-91*86400000;
    assert.equal(await setDiditResult.handler(ctx,{...approval,eventId:'dated-active',eventAt:Date.now(),decisionAt:decidedAt}),true);
    assert.equal(booking.idVerifiedAt,decidedAt);
    assert.equal(booking.verificationExpiresAt,decidedAt+90*86400000,'recovery preserves the original 90-day expiry');
    assert.equal(renterRentalActionReady(booking),true,'the active rental remains accessible after the account pass expires');
    assert.equal(await setDiditResult.handler(ctx,{...approval,eventId:'undated-active-replay',eventAt:Date.now()+1}),true);
    assert.equal(booking.idVerifiedAt,decidedAt,'an undated replay cannot restart the approval clock');
    assert.equal(booking.verificationExpiresAt,decidedAt+90*86400000);
  }
  {
    const booking={_id:'booking-polled-time',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'session-polled-time',idVerifyStatus:'verified',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},guestEmail:'test@example.invalid'};
    const chain={first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>chain};
    const mutationCtx={db:{get:async()=>booking,patch:async(_id,patch)=>Object.assign(booking,patch),insert:async()=> 'synthetic-id',query:()=>({withIndex:()=>chain})},scheduler:{runAfter:async()=>{}}};
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response(JSON.stringify({session_id:booking.diditSessionId,session_kind:'user',vendor_data:`dbc-booking-${booking._id}`,workflow_id:'workflow-1',contact_details:{email:booking.guestEmail},status:'Approved',id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}],decision_trace:{decided_at:new Date((now-90)*1000).toISOString()}}));
      await refreshProgress.handler({runQuery:async()=>({...booking}),runMutation:async(ref,args)=>{
        if(ref==='adminAuth:assertAdminInternal'||ref==='bookings:claimDiditProgressRefresh')return true;
        if(ref==='bookings:setDiditResult')return setDiditResult.handler(mutationCtx,args);
        throw Error(`Unexpected polling recovery call: ${ref}`);
      }},{bookingId:booking._id,accountToken:'admin-token',admin:true});
      assert.equal(booking.idVerifiedAt,(now-90)*1000,'a later progress poll repairs the undated approval');
      assert.equal(booking.diditSessionId,'session-polled-time');
      booking.status='active'; booking.paidConfirmedAt=(now-120)*1000; booking.idVerifiedAt=undefined; booking.diditDecisionAt=undefined; booking.diditSessionApprovedAt=undefined; booking.diditSessionApprovedAtTrusted=undefined; booking.diditConfirmedUndatedApproval=undefined; booking.diditEventId='prior-marker'; booking.diditEventAt=Date.now()-5000;
      globalThis.fetch=async()=>new Response(JSON.stringify({session_id:booking.diditSessionId,session_kind:'user',vendor_data:`dbc-booking-${booking._id}`,workflow_id:'workflow-1',contact_details:{email:booking.guestEmail},status:'Approved',id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}]}));
      await refreshProgress.handler({runQuery:async()=>({...booking}),runMutation:async(ref,args)=>{
        if(ref==='adminAuth:assertAdminInternal'||ref==='bookings:claimDiditProgressRefresh')return true;
        if(ref==='bookings:setDiditResult')return setDiditResult.handler(mutationCtx,args);
        throw Error(`Unexpected historical polling recovery call: ${ref}`);
      }},{bookingId:booking._id,accountToken:'admin-token',admin:true});
      assert.equal(booking.diditConfirmedUndatedApproval,true,'immediate refresh repairs the historical rental marker');
      assert.equal(load('shared/renterRentalActionGate.ts').renterRentalActionReady(booking),true);
    } finally {globalThis.fetch=oldFetch;}
  }
  {
    const booking={_id:'booking-legacy-undated',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'legacy-undated-session',idVerifyStatus:'verified',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},guestEmail:'test@example.invalid'};
    const chain={first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>chain};
    const initialNoticeCount=reviewNotices.length;
    const mutationCtx={db:{get:async()=>booking,patch:async(_id,patch)=>Object.assign(booking,patch),insert:async()=> 'synthetic-id',query:()=>({withIndex:()=>chain})},scheduler:{runAfter:async()=>{}}};
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response(JSON.stringify({session_id:booking.diditSessionId,session_kind:'user',vendor_data:`dbc-booking-${booking._id}`,workflow_id:'workflow-1',contact_details:{email:booking.guestEmail},status:'Approved',id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}]}));
      const run=()=>refreshProgress.handler({runQuery:async()=>({...booking}),runMutation:async(ref,args)=>{
        if(ref==='adminAuth:assertAdminInternal'||ref==='bookings:claimDiditProgressRefresh')return true;
        if(ref==='bookings:setDiditResult')return setDiditResult.handler(mutationCtx,args);
        if(ref==='bookings:retryPaidDiditConfirmation')return false;
        throw Error(`Unexpected legacy polling recovery call: ${ref}`);
      }},{bookingId:booking._id,accountToken:'admin-token',admin:true});
      await run();
      assert.equal(booking.diditSessionApprovalSeen,true,'an undated legacy approval is reconciled instead of silently short-circuiting');
      assert.equal(booking.idVerifiedAt,undefined,'the poll must not invent a 90-day start');
      assert(reviewNotices.slice(initialNoticeCount).some(notice=>notice.title==='Verification date needs checking'),'the team is alerted that the approval date needs provider evidence');
      const noticeCount=reviewNotices.length;
      await run();
      assert.equal(reviewNotices.length,noticeCount,'subsequent unchanged polls do not recreate the repair notice');
    } finally {globalThis.fetch=oldFetch;}
  }
  {
    const booking={_id:'booking-1',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'session-1',idVerifyStatus:'processing',guestEmail:'test@example.invalid'};
    const chain={first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>chain};
    const db={get:async()=>booking,patch:async(_id,value)=>Object.assign(booking,value),insert:async()=> 'synthetic-id',query:()=>({withIndex:()=>chain})};
    const mutationCtx={db,scheduler:{runAfter:async()=>{}}};
    const webhookCtx={runQuery:async()=>({...booking}),runMutation:async(ref,args)=>{
      if(ref==='bookings:setDiditResult')return setDiditResult.handler(mutationCtx,args);
      if(ref==='bookings:flagDiditProcessingFailure')return true;
      throw Error(`Unexpected call ${ref}`);
    }};
    const undated={...event,event_id:'stateful-undated-approval',decision:{...event.decision,decision_trace:{}}};
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response('',{status:503});
      assert.equal(await webhook.handler(webhookCtx,signed(undated)),'processing_error');
      assert.equal(booking.idVerifyStatus,'verified','the provider approval remains recorded');
      assert.equal(booking.idVerifiedAt,undated.created_at*1000,'the signed Didit status-change time anchors the 90-day pass even when enrichment is temporarily unavailable');
      assert.equal(booking.diditDecisionAt,undated.created_at*1000);
      globalThis.fetch=async()=>new Response(JSON.stringify({...event.decision,session_id:event.session_id,session_kind:'user',vendor_data:event.vendor_data,
        workflow_id:event.workflow_id,contact_details:{email:booking.guestEmail},status:'Approved',decision_trace:{decided_at:new Date((now-90)*1000).toISOString()}}));
      assert.equal(await webhook.handler(webhookCtx,signed(undated)),true);
      assert.equal(booking.diditDecisionAt,(now-90)*1000,'replay persists the newly obtained provider decision timestamp');
      assert.equal(booking.idVerifiedAt,(now-90)*1000,'provider enrichment establishes the original 90-day anchor');
    } finally {globalThis.fetch=oldFetch;}
  }
  assert(reviewNotices.some(notice => notice.kind === 'verification_failure' && /flagged a mismatch on your proof of address/.test(notice.body)));
  assert(rentalEmailCalls.some(([, bookingId, kind, detail]) => bookingId === 'booking-1' && kind === 'verification' && detail.verificationStatus === 'manual_review'),
    'the website sends the single canonical manual-review update');
  const rejectedPaidBooking={_id:'booking-declined',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'declined-session-1',idVerifyStatus:'manual_review',guestEmail:'renter@example.invalid',checkoutPaidAt:now*1000,checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,stripeCheckoutSessionId:'cs_declined-1',stripePaymentIntentId:'pi_declined-1',currency:'GBP'};
  const rejectionJobs=[];
  const declinedHold={_id:'reservation-declined',status:'hold'};let declinedReservationReads=0;
  const queryChain={first:async()=>null,collect:async()=>[],take:async()=>[],unique:async()=>null,order:()=>queryChain};
  const omarBooking={_id:'booking-omar',status:'pending_verification',lineItems:[],verificationProvider:'didit',diditSessionId:'omar-session',idVerifyStatus:'manual_review',guestEmail:'omar@example.invalid',checkoutPaidAt:now*1000};
  const omarJobs=[];
  const omarDb={get:async id=>id===omarBooking._id?omarBooking:null,patch:async(_id,value)=>Object.assign(omarBooking,value),insert:async()=> 'omar-notice',query:()=>({withIndex:()=>queryChain,first:async()=>null})};
  await setDiditResult.handler({db:omarDb,scheduler:{runAfter:async(delay,reference,args)=>omarJobs.push({delay,reference,args})}},
    {bookingId:omarBooking._id,sessionId:omarBooking.diditSessionId,eventId:'omar-final-approved',eventAt:now*1000,decisionAt:now*1000,
      status:'verified',providerStatus:'Approved',checks:{identity:'approved',selfie:'approved',address:'approved'},poaPostcodes:[]});
  assert.equal(omarBooking.idVerifyStatus,'verified','a final Didit approval clears the website review state without a second human approval');
  assert(omarJobs.some(job=>job.reference==='checkout:confirmAfterVerification'),'the paid rental proceeds into the normal confirmation gates after Didit approves');
  const approvedConfirmedBooking={_id:'booking-approved-confirmed',status:'confirmed',lineItems:[],verificationProvider:'didit',diditSessionId:'approved-session',idVerifyStatus:'manual_review',guestEmail:'renter@example.invalid',checkoutPaidAt:now*1000};
  const approvedConfirmedDb={get:async()=>approvedConfirmedBooking,patch:async(_id,value)=>Object.assign(approvedConfirmedBooking,value),insert:async()=> 'identity-check-job',query:()=>({withIndex:()=>({first:async()=>null,unique:async()=>null,collect:async()=>[],take:async()=>[],order:()=>({take:async()=>[]})})})};
  rentalEmailCalls.length=0;
  await setDiditResult.handler({db:approvedConfirmedDb,scheduler:{runAfter:async()=>{}}},
    {bookingId:approvedConfirmedBooking._id,sessionId:approvedConfirmedBooking.diditSessionId,eventId:'approved-confirmed-event',eventAt:now*1000,decisionAt:now*1000,
      status:'verified',providerStatus:'Approved',personKey:'a'.repeat(64),checks:{identity:'approved',selfie:'approved',address:'approved'},poaPostcodes:[]});
  assert.deepEqual(approvedConfirmedBooking.verificationChecks,{identity:'approved',selfie:'approved',address:'approved'},'complete Didit evidence is persisted at the authoritative transition');
  assert(rentalEmailCalls.some(([, bookingId, kind, detail]) => bookingId === approvedConfirmedBooking._id && kind === 'verification' && detail.verificationStatus === 'verified'),
    'an already-confirmed rental gets the canonical site approval email with its invoice and pickup details');
  const rejectionDb={get:async()=>rejectedPaidBooking,patch:async(_id,value)=>Object.assign(rejectedPaidBooking,value),insert:async()=> 'synthetic-id',query:(table)=>({withIndex:()=>({...queryChain,collect:async()=>{if(table==='reservations'){declinedReservationReads++;return [declinedHold]}return []}}),first:async()=>null})};
  await setDiditResult.handler({db:rejectionDb,scheduler:{runAfter:async(delay,reference,args)=>rejectionJobs.push({delay,reference,args})}},
    {bookingId:'booking-declined',sessionId:'declined-session-1',eventId:'declined-event-1',eventAt:now*1000,status:'rejected',providerStatus:'Declined',note:'Didit declined this verification.',poaPostcodes:[]});
  assert.equal(rejectionJobs.some(job=>job.reference==='checkout:cancelRejectedDiditAfterResult'),false,
    'a final paid Didit rejection remains pending for a team decision instead of starting settlement');
  assert.equal(rejectedPaidBooking.status,'pending_verification','Didit rejection does not confirm or cancel the paid booking');
  assert.equal(rejectedPaidBooking.idVerifyStatus,'rejected','the provider result remains visible for resolution');
  assert.equal(declinedHold.status,'hold','a Didit rejection preserves the paid rental allocation until a decision');
  assert.equal(declinedReservationReads,0,'a Didit rejection does not delete local stock holds');
  assert(rentalEmailCalls.some(([, bookingId, kind, detail]) => bookingId === 'booking-declined' && kind === 'verification' && detail.verificationStatus === 'rejected'),
    'a Didit decline uses the canonical website email rather than a provider email');
  const resubmittedBooking={...rejectedPaidBooking,_id:'booking-resubmitted',diditSessionId:'resubmission-session',diditEventId:undefined,diditEventAt:undefined,idVerifyStatus:'manual_review',
    verificationChecks:{identity:'approved',selfie:'approved',address:'review'}};
  const resubmittedDb={...rejectionDb,get:async()=>resubmittedBooking,patch:async(_id,value)=>Object.assign(resubmittedBooking,value)};
  rentalEmailCalls.length=0;
  await setDiditResult.handler({db:resubmittedDb,scheduler:{runAfter:async()=>{}}},
    {bookingId:resubmittedBooking._id,sessionId:resubmittedBooking.diditSessionId,eventId:'resubmission-event',eventAt:now*1000,
      status:'requires_input',providerStatus:'Resubmitted',note:'Please replace the address document.',poaPostcodes:[],resubmissionFeatures:['address']});
  assert.deepEqual(resubmittedBooking.verificationChecks,{identity:'approved',selfie:'approved',address:'requires_input'},
    'a provider resubmission flags only the selected document and preserves completed checks');
  assert(rentalEmailCalls.some(([, bookingId, kind, detail]) => bookingId === 'booking-resubmitted' && kind === 'verification' && detail.verificationStatus === 'requires_input'),
    'a Didit resubmission uses the canonical website email with a link back to verification');
  const noReceiptJobs=[];
  const noReceiptBooking={...rejectedPaidBooking,_id:'booking-no-receipt',diditSessionId:'unpaid-session',checkoutPaymentStatus:undefined};
  const noReceiptDb={...rejectionDb,get:async()=>noReceiptBooking,patch:async(_id,value)=>Object.assign(noReceiptBooking,value)};
  await setDiditResult.handler({db:noReceiptDb,scheduler:{runAfter:async(delay,reference,args)=>noReceiptJobs.push({delay,reference,args})}},
    {bookingId:'booking-no-receipt',sessionId:'unpaid-session',eventId:'unpaid-declined-event',eventAt:now*1000,status:'rejected',providerStatus:'Declined',note:'Didit declined this verification.',poaPostcodes:[]});
  assert.equal(noReceiptJobs.some(job=>job.reference==='checkout:cancelRejectedDiditAfterResult'),false,'a booking without a verified paid checkout receipt never starts settlement');
  const manuallyApproved = {status:'confirmed',verificationProvider:'didit',diditSessionId:'session-1',
    billingAddress:'10 Downing Street SW1A 1AA',idVerifyStatus:'verified',idVerificationSource:'manual'};
  let manualPatch;
  const manualCtx = {db:{get:async()=>manuallyApproved,patch:async(_id,value)=>{manualPatch=value;}}};
  assert.equal(await setDiditResult.handler(manualCtx,{
    bookingId:'booking-1',sessionId:'session-1',eventId:'event-late',eventAt:now*1000,
    status:'manual_review',providerStatus:'Approved',poaPostcodes:[],
  }),true);
  assert.equal(manualPatch.idVerifyStatus,undefined,'a feature-level review cannot undo explicit admin approval');
  await assert.rejects(adminSetIdStatus.handler({db:{get:async()=>({status:'confirmed',verificationProvider:'didit',idVerifyStatus:'required'})}},
    {token:'admin',bookingId:'booking-1',status:'verified',note:'Reviewed evidence'}),/Didit review action/);
  const manualLegacy = {status:'confirmed', verificationProvider:'stripe', idVerifyStatus:'verified', idVerificationSource:'manual', idVerifiedAt:12345};
  let manualReplayWrites = 0;
  await adminSetIdStatus.handler({db:{get:async()=>manualLegacy,patch:async()=>{manualReplayWrites++;}}},
    {token:'admin',bookingId:'legacy-booking',status:'verified',note:'Reviewed identity evidence'});
  assert.equal(manualReplayWrites,0,'replaying manual approval cannot extend its timestamp or create a new badge');
  const sessionUrl = 'https://verify.didit.me/session/session-1';
  const report = {session_id:'session-1',session_kind:'user',workflow_id:'workflow-1',
    vendor_data:'dbc-booking-booking-1',contact_details:{email:'renter@example.invalid'},
    session_url:sessionUrl,status:'In Review',
    id_verifications:[{status:'Declined',node_id:'feature_ocr',full_name:'Test Rental Customer',date_of_birth:'1990-01-01'}],
    liveness_checks:[{status:'Approved',node_id:'feature_liveness'}],
    face_matches:[{status:'Approved',node_id:'feature_face'}],
    poa_verifications:[{status:'Approved',node_id:'feature_poa'}]};
  const reviewBooking = {status:'confirmed',verificationProvider:'didit',idVerifyStatus:'manual_review',
    diditSessionId:'session-1',guestEmail:'renter@example.invalid',lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],pickupTime:'16:00'};
  const lockedBooking = {...reviewBooking};
  const lockCtx = {db:{get:async()=>lockedBooking,patch:async(_id,fields)=>Object.assign(lockedBooking,fields)}};
  await reviewClaims.claim.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',decision:'approve',requestId:'review-request-claim-0001'});
  await assert.rejects(reviewClaims.claim.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',decision:'decline',requestId:'review-request-claim-0002'}),/already being sent/,'a competing decision is rejected while the original reviewer lease is active');
  await assert.rejects(reviewClaims.claim.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',decision:'decline',requestId:'review-request-claim-0001'}),/another decision/,'the same request ID cannot switch decisions');
  await reviewClaims.markUnknown.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',requestId:'review-request-claim-0001',expectedAccountId:null,expectedEmail:'renter@example.invalid',expectedEventId:null,expectedEventAt:null,expectedManualDecisionAt:null,auditMarker:'a'.repeat(32)});
  await reviewClaims.release.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',requestId:'review-request-claim-0001'});
  lockedBooking.diditReviewClaim.startedAt = Date.now() - 300000;
  await assert.rejects(reviewClaims.claim.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',decision:'decline',requestId:'review-request-claim-0002'}),/previous Didit decision may have been received/i,'an unknown outcome blocks a fresh decision even after the lease expires');
  assert.equal(await reviewClaims.reconcileConfirmed.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',providerStatus:'In Review',expectedMarker:'a'.repeat(32)}),false,'an in-review read cannot rule out a delayed write');
  lockedBooking.idVerifyStatus='verified';lockedBooking.diditProviderStatus='Approved';
  assert.equal(await reviewClaims.reconcileConfirmed.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',providerStatus:'Declined',expectedMarker:'a'.repeat(32)}),false,'a mismatched provider outcome does not release the claim');
  assert.equal(await reviewClaims.reconcileConfirmed.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',providerStatus:'Approved',expectedMarker:'b'.repeat(32)}),false,'a stale audit result cannot release a different operation');
  assert.equal(await reviewClaims.reconcileConfirmed.handler(lockCtx,{bookingId:'booking-1',sessionId:'session-1',providerStatus:'Approved',expectedMarker:'a'.repeat(32)}),true,'after direct acknowledgement, matching provider and website results release the claim');
  assert.equal(lockedBooking.diditReviewClaim,undefined);
  const tiedEventAt = now * 1000;
  const tiedBooking = {_id:'booking-tied-events',status:'confirmed',verificationProvider:'didit',
    idVerifyStatus:'verified',diditSessionId:'session-tie-1234',diditEventId:'approved-event',
    diditEventAt:tiedEventAt,guestEmail:'tie@example.invalid'};
  const ambiguousJobs=[];let tiedPatch=false;
  assert.equal(await setDiditResult.handler({db:{get:async()=>tiedBooking,patch:async()=>{tiedPatch=true;}},
    scheduler:{runAfter:async(delay,reference,args)=>ambiguousJobs.push({delay,reference,args})}},
    {bookingId:tiedBooking._id,sessionId:tiedBooking.diditSessionId,eventId:'same-second-decline',eventAt:tiedEventAt,
      status:'rejected',providerStatus:'Declined',poaPostcodes:[]}),true,
    'a tied webhook is acknowledged while its authoritative provider state is queued');
  assert.equal(tiedPatch,false,'arrival order cannot let a same-second decline overwrite approval');
  assert.equal(ambiguousJobs.length,1);
  assert.equal(ambiguousJobs[0].reference,'didit:reconcileAmbiguousWebhook');
  const archiveBeforeTie=archiveCalls.length;
  const tiedDataCtx={db:{get:async()=>tiedBooking,patch:async(_id,patch)=>Object.assign(tiedBooking,patch)},
    scheduler:{runAfter:async()=>{}}};
  const tiedData={bookingId:tiedBooking._id,sessionId:tiedBooking.diditSessionId,eventId:'same-second-data',eventAt:tiedEventAt,
      status:'processing',providerStatus:'In Progress',poaPostcodes:[],archiveRefresh:true};
  assert.equal(await setDiditResult.handler(tiedDataCtx,tiedData),true);
  assert.equal(archiveCalls.length,archiveBeforeTie+1,'same-second document updates refresh the archive despite ambiguous status ordering');
  assert.equal(archiveCalls.at(-1)[2],true);
  assert.equal(tiedBooking.idVerifyStatus,'verified','the idempotency marker cannot change the fenced status');
  assert.equal(await setDiditResult.handler(tiedDataCtx,tiedData),true);
  assert.equal(archiveCalls.length,archiveBeforeTie+1,'repeated tied updates do not invalidate an in-flight archive again');
  for(let index=0;index<35;index++)await setDiditResult.handler(tiedDataCtx,{...tiedData,eventId:`same-second-${index}`});
  assert.equal(tiedBooking.diditArchiveRecentEventIds.length,32,'the replay fence has bounded storage');
  tiedBooking.diditSessionId='new-session-1234';
  const afterRotation=archiveCalls.length;
  assert.equal(await setDiditResult.handler(tiedDataCtx,{...tiedData,sessionId:tiedBooking.diditSessionId}),true);
  assert.equal(archiveCalls.length,afterRotation+1,'a prior session receipt cannot hide a document update on a new session');
  assert.deepEqual(tiedBooking.diditArchiveRecentEventIds,['same-second-data']);
  tiedBooking.diditSessionId='session-tie-1234';
  const ambiguousArgs=ambiguousJobs[0].args;
  const tiedFetch=global.fetch;let ambiguousGets=0;let snapshotMutation;
  try {
    global.fetch=async url=>{ambiguousGets++;assert.match(String(url),/session-tie-1234\/decision/);
      return new Response(JSON.stringify({...report,session_id:tiedBooking.diditSessionId,
        vendor_data:`dbc-booking-${tiedBooking._id}`,contact_details:{email:tiedBooking.guestEmail},status:'Approved',
        id_verifications:[{status:'Approved',node_id:'feature_ocr'}]}),{status:200});};
    const reconciled=await reconcileAmbiguousWebhook.handler({
      runQuery:async(ref)=>{assert.equal(ref,'bookings:verificationAccess');return tiedBooking;},
      runMutation:async(ref,args)=>{if(ref==='bookings:claimDiditAmbiguousRead')return {sessionId:tiedBooking.diditSessionId,email:tiedBooking.guestEmail,stateSnapshot:load('convex/lib/diditReconciliationFence.ts').diditFailureState(tiedBooking),readGeneration:1};assert.equal(ref,'bookings:setDiditResult');snapshotMutation=args;return true;},
    },ambiguousArgs);
    assert.equal(reconciled.status,'reconciled');
    assert.equal(snapshotMutation.status,'verified','the provider’s current Approved snapshot wins the ambiguous timestamp');
    assert.equal(snapshotMutation.providerStatus,'Approved');
    assert.equal(snapshotMutation.reconciliation,true);
    assert.equal(snapshotMutation.expectedEventId,'approved-event','the snapshot is compare-and-set against the event that queued it');
    assert.equal(ambiguousGets,1);
    const failureSnapshot={sessionId:tiedBooking.diditSessionId,email:tiedBooking.guestEmail,eventId:tiedBooking.diditEventId,eventAt:tiedBooking.diditEventAt,manualDecisionAt:null,lateEventId:null,lateEventAt:null,stateSnapshot:load('convex/lib/diditReconciliationFence.ts').diditFailureState(tiedBooking),ownerAccountId:null,readGeneration:2};
    let recordedFailure;
    global.fetch=async()=>{throw Error('provider unavailable');};
    await assert.rejects(()=>reconcileAmbiguousWebhook.handler({runQuery:async()=>tiedBooking,runMutation:async(ref,args)=>{
      if(ref==='bookings:claimDiditAmbiguousRead')return failureSnapshot;
      if(ref==='bookings:recordDiditReconcileFailure'){recordedFailure=args;return true;}
      throw Error('unexpected mutation');
    }},ambiguousArgs),/Could not check the current verification decision/);
    assert.deepEqual(recordedFailure,{bookingId:tiedBooking._id,...failureSnapshot},'failed tied-event reconciliation queues a fenced incident');
    tiedBooking.diditEventId=snapshotMutation.eventId;
    const staleRetry=await reconcileAmbiguousWebhook.handler({
      runQuery:async()=>tiedBooking,
      runMutation:async()=>{throw Error('a stale queued snapshot cannot mutate');},
    },ambiguousArgs);
    assert.equal(staleRetry.status,'stale','duplicate queued work is fenced after the first reconciliation');
    assert.equal(ambiguousGets,1,'stale duplicate work does not make another provider request');
  } finally {global.fetch=tiedFetch;}
  const originalFetch = global.fetch;
  const calls = [];
  let providerStatus = 'In Review', providerFetches = 0;
  const providerReport = () => ({session_id:'session-1',session_kind:'user',workflow_id:'workflow-1',vendor_data:'dbc-booking-booking-1',contact_details:{email:'renter@example.invalid'},status:providerStatus,decision_trace:{decided_at:'2026-11-19T08:00:00.000Z'},id_verifications:[{status:'Approved',full_name:'Test Rental Customer',date_of_birth:'1990-01-01'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}]});
  for (const variant of ['matching','renter-matching','other-marker','other-actor','other-status','old','unavailable','legacy']) {
    const marker='a'.repeat(32), startedAt=Date.now()-1000;
    const renterRetry=variant==='renter-matching', expectedStatus=renterRetry?'Resubmitted':'Approved';
    const auditBooking={...reviewBooking,idVerifyStatus:renterRetry?'requires_input':'verified',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},diditReviewClaim:{requestId:'review-request-audit-0001',sessionId:'session-1',decision:renterRetry?'renter-resubmit':'approve',startedAt,outcomeUnknown:true,...(variant==='legacy'?{}:{auditMarker:marker})}};
    const auditDb={get:async()=>auditBooking,patch:async(_id,fields)=>Object.assign(auditBooking,fields)};
    const auditCtx={runQuery:async()=>({...auditBooking}),runMutation:async(ref,args)=>{
      if(ref==='adminAuth:assertAdminInternal'||ref==='bookings:claimDiditProgressRefresh')return true;
      if(ref==='bookings:setDiditResult'){auditBooking.idVerifyStatus=args.status;auditBooking.diditProviderStatus=args.providerStatus;auditBooking.verificationChecks=args.checks;return true;}
      if(ref==='diditReviewClaims:reconcileConfirmed')return reviewClaims.reconcileConfirmed.handler({db:auditDb},args);
      if(ref==='bookings:flagDiditProcessingFailure')return true;
      throw Error(`Unexpected audit recovery call: ${ref}`);
    }};
    global.fetch=async url=>{
      if(String(url).includes('/reviews/')) {
        if(variant==='unavailable')return new Response('unavailable',{status:503});
        const event={activity_type:'STATUS_UPDATED',actor_type:variant==='other-actor'?'CONSOLE_USER':'API_KEY',new_status:variant==='other-status'?'Declined':expectedStatus,comment:`Reviewed\n[DBC review ${variant==='other-marker'?'b'.repeat(32):marker}]`,created_at:new Date(variant==='old'?startedAt-120000:startedAt+500).toISOString()};
        return new Response(JSON.stringify({results:[event],next:null}),{status:200});
      }
      return new Response(JSON.stringify({...providerReport(),status:expectedStatus}),{status:200});
    };
    const result=await refreshProgress.handler(auditCtx,{bookingId:'booking-1',accountToken:'admin-token',admin:true});
    if(variant==='matching'||renterRetry) {
      assert.notEqual(result.status,'decision_uncertain','the exact provider audit marker recovers the completed decision');
      assert.equal(auditBooking.diditReviewClaim,undefined);
    } else {
      assert.equal(result.status,'decision_uncertain',`${variant} is not operation-level proof`);
      assert.equal(auditBooking.diditReviewClaim.outcomeUnknown,true);
    }
  }
  global.fetch = async (url, options={}) => {
    providerFetches++;
    if (options.method === 'PATCH') { providerStatus = JSON.parse(options.body).new_status; return new Response(JSON.stringify({session_id:'session-1'}),{status:200}); }
    return new Response(JSON.stringify(providerReport()),{status:200});
  };
  const reviewCtx = {
    runQuery: async ref => { assert.equal(ref,'bookings:verificationAccess'); return reviewBooking; },
    runMutation: async (ref, args) => {
      calls.push({ref,args});
      if (ref === 'bookings:setDiditResult') return true;
      return true;
    },
  };
  try {
    providerFetches = 0; calls.length = 0;
    global.fetch=async (_url,options={})=>{
      providerFetches++;
      if(options.method==='PATCH')return new Response('temporary failure',{status:503});
      return new Response(JSON.stringify(providerReport()),{status:200});
    };
    await assert.rejects(adminReview.handler(reviewCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:'review-request-approve-0001'}),/temporarily unavailable/);
    assert.equal(providerFetches,3,'an ambiguous provider write is followed by one source-of-truth readback');
    assert.equal(calls.some(item=>item.ref==='bookings:setDiditResult'),false,'a failed provider update never changes the rental');
    assert(calls.some(item=>item.ref==='diditReviewClaims:claim')&&calls.some(item=>item.ref==='diditReviewClaims:release'),'the per-case operation claim is released after a provider failure');
    let unknownPatchCount=0;
    calls.length=0;
    global.fetch=async (_url,options={})=>{
      if(options.method==='PATCH'){unknownPatchCount++;throw Error('connection timed out');}
      if(unknownPatchCount)throw Error('readback unavailable');
      return new Response(JSON.stringify(providerReport()),{status:200});
    };
    await assert.rejects(adminReview.handler(reviewCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:'review-request-timeout-0001'}),/may have received|could not be confirmed/i);
    assert.equal(unknownPatchCount,1,'an unknown timeout never blindly repeats the provider update');
    assert.equal(calls.some(item=>item.ref==='bookings:setDiditResult'),false,'unconfirmed provider outcome never approves the website');
    const durableBooking={...reviewBooking};
    const durableDb={get:async()=>durableBooking,patch:async(_id,fields)=>Object.assign(durableBooking,fields)};
    const durableCtx={runQuery:async()=>({...durableBooking}),runMutation:async(ref,args)=>{
      if(String(ref).startsWith('diditReviewClaims:')) return reviewClaims[String(ref).split(':')[1]].handler({db:durableDb},args);
      if(ref==='bookings:setDiditResult') throw Error('unknown result must not approve the rental');
      return true;
    }};
    unknownPatchCount=0;
    await assert.rejects(adminReview.handler(durableCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:'review-request-timeout-0002'}),/may have received|could not be confirmed/i);
    assert.equal(durableBooking.diditReviewClaim.outcomeUnknown,true,'a timeout survives action cleanup as an unresolved claim');
    await assert.rejects(adminReview.handler(durableCtx,{token:'admin',bookingId:'booking-1',decision:'decline',note:'Reviewed identity evidence',requestId:'review-request-other-0002'}),/previous Didit decision may have been received/i);
    assert.equal(unknownPatchCount,1,'a competing fresh decision cannot reach Didit after an unknown timeout');
    for (const responseStatus of [400,401,403,408,409,429,500]) {
      const statusBooking={...reviewBooking};
      const statusDb={get:async()=>statusBooking,patch:async(_id,fields)=>Object.assign(statusBooking,fields)};
      const statusCtx={runQuery:async()=>({...statusBooking}),runMutation:async(ref,args)=>{
        if(String(ref).startsWith('diditReviewClaims:')) return reviewClaims[String(ref).split(':')[1]].handler({db:statusDb},args);
        if(ref==='bookings:setDiditResult') throw Error('unconfirmed response must not approve');
        return true;
      }};
      global.fetch=async (_url,options={})=>options.method==='PATCH'
        ? new Response('unconfirmed provider response',{status:responseStatus})
        : new Response(JSON.stringify(providerReport()),{status:200});
      await assert.rejects(adminReview.handler(statusCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:`review-http-${responseStatus}-0000000001`}), responseStatus === 408 ? /may have received/i : undefined);
      if ([400,401,403].includes(responseStatus)) {
        assert.equal(statusBooking.diditReviewClaim,undefined,`HTTP ${responseStatus} releases only after an unchanged identity-bound provider read`);
      } else {
        assert.equal(statusBooking.diditReviewClaim?.outcomeUnknown,true,`HTTP ${responseStatus} remains fenced after an ambiguous provider write`);
      }
    }
    for (const change of ['status','workflow','identity','unavailable']) {
      const changedBooking={...reviewBooking};
      const changedDb={get:async()=>changedBooking,patch:async(_id,fields)=>Object.assign(changedBooking,fields)};
      const changedCtx={runQuery:async()=>({...changedBooking}),runMutation:async(ref,args)=>{
        if(String(ref).startsWith('diditReviewClaims:')) return reviewClaims[String(ref).split(':')[1]].handler({db:changedDb},args);
        if(ref==='bookings:setDiditResult') throw Error('rejected write must not approve');
        return true;
      }};
      let rejected=false;
      global.fetch=async (_url,options={})=>{
        if(options.method==='PATCH'){rejected=true;return new Response('invalid request',{status:400});}
        if(rejected&&change==='unavailable')throw Error('readback unavailable');
        const report=providerReport();
        if(rejected&&change==='status')report.status='Approved';
        if(rejected&&change==='workflow')report.workflow_id='different-workflow';
        if(rejected&&change==='identity')report.vendor_data='another-booking';
        return new Response(JSON.stringify(report),{status:200});
      };
      await assert.rejects(adminReview.handler(changedCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:`review-readback-${change}-0001`}));
      assert.equal(changedBooking.diditReviewClaim?.outcomeUnknown,true,`${change} readback cannot release an uncertain write`);
    }
  } finally { global.fetch = originalFetch; }
  try {
    const approvalRequestId='review-request-approve-0002';
    let adminProviderStatus='In Review', adminPatchBody, adminPatchHeaders, appliedDecision;
    const adminCalls=[];
    global.fetch=async (url,options={})=>{
      const method=options.method ?? 'GET';
      adminCalls.push({url:String(url),method});
      if (method==='PATCH') {
        adminPatchBody=JSON.parse(options.body);
        adminPatchHeaders=options.headers;
        adminProviderStatus=adminPatchBody.new_status;
        return new Response(JSON.stringify({session_id:'session-1'}),{status:200});
      }
      return new Response(JSON.stringify({...providerReport(),status:adminProviderStatus}),{status:200});
    };
    const successfulReviewCtx={
      runQuery:async ref=>{assert.equal(ref,'bookings:verificationAccess');return reviewBooking;},
      runMutation:async(ref,args)=>{
        calls.push({ref,args});
        if(ref==='bookings:setDiditResult'){appliedDecision=args;return true;}
        return true;
      },
    };
    calls.length=0;
    const approval=await adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:approvalRequestId});
    assert.deepEqual(approval,{status:'verified',providerStatus:'Approved'});
    assert.equal(adminCalls.length,3,'the action reads Didit, updates without provider email, then confirms the result');
    assert.equal(adminPatchBody.new_status,'Approved');
    assert.equal(adminPatchBody.send_email,false,'renter notices use the website email path, which includes the invoice and pickup details');
    assert.equal(adminPatchBody.email_address,undefined);
    assert.equal(adminPatchBody.email_preview_token,undefined);
    assert.equal(adminPatchHeaders['Idempotency-Key'],approvalRequestId,'the provider write is idempotent for this review operation');
    assert.equal(appliedDecision.status,'verified','the website applies only Didit’s confirmed approval');
    assert.equal(appliedDecision.providerStatus,'Approved');
    assert.equal(appliedDecision.readFence.email,reviewBooking.guestEmail,'manual provider review is fenced to its original owner');
    assert.deepEqual(appliedDecision.checks,{identity:'approved',selfie:'approved',address:'approved'});
    assert.equal(appliedDecision.decisionAt,Date.parse('2026-11-19T08:00:00.000Z'),'the 90-day approval clock uses Didit’s decision timestamp, not the later refresh time');
    assert(calls.some(item=>item.ref==='diditReviewClaims:release'));

    const updatesBeforeStaleReview=adminCalls.filter(item=>item.method==='PATCH').length;
    await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'decline',note:'Reviewed identity evidence',requestId:'review-request-decline-0001'}),/already changed/);
    assert.equal(adminCalls.filter(item=>item.method==='PATCH').length,updatesBeforeStaleReview,'a final Approved session cannot be overwritten from a stale review card');

    let ambiguousStatus='In Review', ambiguousPatchCount=0;
    global.fetch=async (_url,options={})=>{
      if(options.method==='PATCH') { ambiguousStatus='Approved'; ambiguousPatchCount++; return new Response('connection lost after update',{status:503}); }
      return new Response(JSON.stringify({...providerReport(),status:ambiguousStatus}),{status:200});
    };
    await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:'review-request-approve-lost-0001'}),/request itself is unconfirmed/i,'matching current status alone cannot prove this timed-out request completed');
    assert.equal(ambiguousPatchCount,1,'the admin action does not blindly repeat an ambiguous provider write');

    let auditPatchNote, auditReadCount=0, auditPatchCount=0;
    const auditReviewBooking={...reviewBooking,idVerifyStatus:'manual_review',diditProviderStatus:'In Review'};
    const auditReviewDb={get:async()=>auditReviewBooking,patch:async(_id,fields)=>Object.assign(auditReviewBooking,fields)};
    const lostAcknowledgementCtx={
      runQuery:async()=>({...auditReviewBooking}),
      runMutation:async(ref,args)=>{
        if(ref==='adminAuth:assertAdminInternal')return true;
        if(ref==='diditReviewClaims:claim')return reviewClaims.claim.handler({db:auditReviewDb},args);
        if(ref==='diditReviewClaims:markUnknown')return reviewClaims.markUnknown.handler({db:auditReviewDb},args);
        if(ref==='diditReviewClaims:reconcileConfirmed')return reviewClaims.reconcileConfirmed.handler({db:auditReviewDb},args);
        if(ref==='diditReviewClaims:release')return reviewClaims.release.handler({db:auditReviewDb},args);
        if(ref==='bookings:setDiditResult'){
          Object.assign(auditReviewBooking,{idVerifyStatus:args.status,diditProviderStatus:args.providerStatus,idVerificationSource:'didit',idVerifiedAt:args.decisionAt,verificationChecks:args.checks});
          return true;
        }
        throw Error(`Unexpected audit recovery call: ${ref}`);
      },
    };
    global.fetch=async (url,options={})=>{
      if(options.method==='PATCH'){
        auditPatchCount++;
        auditPatchNote=JSON.parse(options.body).comment;
        return new Response('provider acknowledgement lost',{status:503});
      }
      if(String(url).includes('/reviews/')){
        auditReadCount++;
        return new Response(JSON.stringify({results:[{activity_type:'STATUS_UPDATED',actor_type:'API_KEY',new_status:'Approved',comment:auditPatchNote,created_at:new Date().toISOString()}],next:null}),{status:200});
      }
      return new Response(JSON.stringify({...providerReport(),status:auditPatchCount?'Approved':'In Review'}),{status:200});
    };
    const recoveredApproval=await adminReview.handler(lostAcknowledgementCtx,{token:'admin',bookingId:'booking-1',decision:'approve',note:'Reviewed identity evidence',requestId:'review-request-approve-audit-0001'});
    assert.deepEqual(recoveredApproval,{status:'verified',providerStatus:'Approved'});
    assert.equal(auditPatchCount,1,'exact audit evidence resolves the first write without repeating it');
    assert.equal(auditReadCount,1,'the original action reads the provider audit after its acknowledgement is lost');
    assert.equal(auditReviewBooking.diditReviewClaim,undefined,'the exact Didit receipt clears the operation lock without a separate refresh');

    for (const decision of ['approve','decline','resubmit']) for (const changed of [
      {status:'cancelled'}, {status:'returned'}, {verificationProvider:'stripe'},
      {accountId:'another-account'}, {guestEmail:'other@example.invalid'},
    ]) {
      let reads=0, writes=0;
      const racingCtx={
        runQuery:async()=> ++reads===1 ? reviewBooking : {...reviewBooking,...changed},
        runMutation:async()=>true,
      };
      global.fetch=async (url,options={})=>{
        if(options.method==='PATCH'){writes++;throw Error('unexpected provider update');}
        if(String(url).includes('/resubmission-preview/')) {
          const body=JSON.parse(options.body);
          return new Response(JSON.stringify({recipient:'renter@example.invalid',requires_user_action:true,nodes_to_resubmit:body.nodes_to_resubmit}),{status:200});
        }
        return new Response(JSON.stringify({...providerReport(),status:'In Review',id_verifications:[{node_id:'feature_ocr',status:'In Review'}]}),{status:200});
      };
      await assert.rejects(adminReview.handler(racingCtx,{token:'admin',bookingId:'booking-1',decision,note:'Reviewed identity evidence',requestId:'review-race-request-00001'}),/rental or its verification window changed/i);
      assert.equal(writes,0,`${decision} cannot update Didit after a rental, owner or provider change`);
    }

    let resubmitProviderStatus='In Review', resubmitBody, resubmitPreviewBody;
    const resubmitCalls=[];
    global.fetch=async (url,options={})=>{
      resubmitCalls.push({url:String(url),method:options.method ?? 'GET'});
      if(String(url).includes('/resubmission-preview/')) {
        resubmitPreviewBody=JSON.parse(options.body);
        return new Response(JSON.stringify({recipient:'renter@example.invalid',requires_user_action:true,nodes_to_resubmit:resubmitPreviewBody.nodes_to_resubmit}),{status:200});
      }
      if(options.method==='PATCH'){
        resubmitBody=JSON.parse(options.body);
        resubmitProviderStatus=resubmitBody.new_status;
        return new Response(JSON.stringify({session_id:'session-1'}),{status:200});
      }
      return new Response(JSON.stringify({...providerReport(),status:resubmitProviderStatus,
        id_verifications:[{node_id:'feature_ocr',status:'In Review'}],
        liveness_checks:[{node_id:'feature_liveness',status:'Declined'}],
        face_matches:[{node_id:'feature_face',status:'Expired'}],
        poa_verifications:[{node_id:'feature_poa',status:resubmitProviderStatus==='In Review'?'In Review':'Not Finished'}],
        phone_verifications:[{node_id:'feature_phone',status:'Not Finished'}],
        email_verifications:[{node_id:'feature_email',status:'Declined'}],
        questionnaire_responses:[{node_id:'feature_questionnaire',status:'Expired'}],
        aml_screenings:[{node_id:'feature_aml',status:'In Review'}],
        database_validations:[{node_id:'feature_database',status:'Declined'}]}),{status:200});
    };
    const choices=await adminResubmissionOptions.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1'});
    assert(choices.some(choice=>choice.feature==='POA' && choice.node_id==='feature_poa' && choice.label==='proof of address'));
    assert(!choices.some(choice=>choice.node_id==='feature_aml'),'backend-only checks are not selectable');
    const activeFetch = global.fetch;
    global.fetch = async () => assert.fail('a stale review card must stop before contacting Didit');
    const staleCard = {token:'admin', bookingId:'booking-1', expectedSessionId:'previous-case'};
    await assert.rejects(adminResubmissionOptions.handler(successfulReviewCtx,staleCard),/case changed/i);
    await assert.rejects(adminVerificationLink.handler(successfulReviewCtx,staleCard),/case changed/i);
    await assert.rejects(adminReview.handler(successfulReviewCtx,{
      ...staleCard, decision:'approve', note:'Reviewed the documents', requestId:'stale-review-12345',
    }),/case changed/i);
    const supersededEvent={token:'admin',bookingId:'booking-1',expectedSessionId:'session-1',
      expectedReviewEvent:{id:'old-event-in-same-session',at:10}};
    await assert.rejects(adminResubmissionOptions.handler(successfulReviewCtx,supersededEvent),/case changed/i);
    await assert.rejects(adminReview.handler(successfulReviewCtx,{
      ...supersededEvent,decision:'approve',note:'Reviewed the documents',requestId:'old-event-review-12345',
    }),/case changed/i,'A newer event in the same case blocks an older approval before provider contact');
    global.fetch = activeFetch;
    const normalResubmitFetch=global.fetch;
    global.fetch=async (_url,options={})=>{
      assert.notEqual(options.method,'PATCH','an oversized provider response cannot trigger a review write');
      assert.notEqual(options.method,'POST','an oversized provider response cannot trigger a preview');
      return new Response(JSON.stringify({...providerReport(),status:'In Review',id_verifications:Array.from({length:21},(_,index)=>({node_id:`ocr-${index}`,status:'In Review'}))}),{status:200});
    };
    await assert.rejects(adminResubmissionOptions.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1'}),/invalid list/i,'admin options enforce the same shared step cap');
    await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace your documents',requestId:'review-oversize-request-0001'}),/no renter-actionable steps/i,'admin resubmission rejects oversized provider results before any provider write');
    global.fetch=normalResubmitFetch;
    const selected=[{node_id:'feature_poa',feature:'POA'}];
    await adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-selected-0001',resubmissionSessionId:'session-1',resubmissionNodes:selected});
    assert.deepEqual(resubmitPreviewBody.nodes_to_resubmit,selected,'only selected steps reach the provider preview');
    assert.deepEqual(resubmitBody.nodes_to_resubmit,selected,'the provider update uses exactly the selected and previewed steps');
    resubmitProviderStatus='In Review';
    const confirmedResubmitFetch=global.fetch;
    global.fetch=async (url,options={})=>{
      const response=await confirmedResubmitFetch(url,options);
      if(!options.method&&resubmitProviderStatus==='Resubmitted') {
        const report=await response.json();
        return new Response(JSON.stringify({...report,resubmit_info:{nodes_to_resubmit:[{node_id:'feature_ocr',feature:'OCR'}]}}),{status:200});
      }
      return response;
    };
    calls.length=0;
    try {
      await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-conflicting-steps-0001',resubmissionSessionId:'session-1',resubmissionNodes:selected}),/requested verification steps/i);
      assert(!calls.some(call=>call.ref==='bookings:setDiditResult'),'a conflicting provider step list cannot be recorded as the selected address request');
    } finally {global.fetch=confirmedResubmitFetch;}
    resubmitProviderStatus='In Review';
    const writesBefore=resubmitCalls.filter(call=>call.method==='PATCH').length;
    for (const resubmissionSessionId of [undefined, 'old-session']) {
      await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-stale-session-0001',resubmissionSessionId,resubmissionNodes:selected}),/verification session changed/);
    }
    for(const invalid of [[],[{node_id:'feature_aml',feature:'AML'}],[selected[0],selected[0]],[{node_id:'other',feature:'POA'}]]) {
      await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-invalid-selection-0001',resubmissionSessionId:'session-1',resubmissionNodes:invalid}),/selected verification steps changed/);
    }
    assert.equal(resubmitCalls.filter(call=>call.method==='PATCH').length,writesBefore,'invalid or stale selections never reach the provider update');
    const resubmission=await adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-resubmit-0001'});
    assert.deepEqual(resubmission,{status:'requires_input',providerStatus:'Resubmitted'});
    assert.equal(resubmitPreviewBody.new_status,undefined,'preview uses Didit’s documented request shape');
    assert.deepEqual(resubmitPreviewBody.nodes_to_resubmit,[
      {node_id:'feature_ocr',feature:'OCR'},
      {node_id:'feature_liveness',feature:'LIVENESS'},
      {node_id:'feature_face',feature:'FACE_MATCH'},
      {node_id:'feature_poa',feature:'POA'},
      {node_id:'feature_phone',feature:'PHONE'},
      {node_id:'feature_email',feature:'EMAIL'},
      {node_id:'feature_questionnaire',feature:'QUESTIONNAIRE'},
    ],'preview includes failed renter-actionable steps but excludes backend-only AML and database checks');
    assert.deepEqual(resubmitBody.nodes_to_resubmit,resubmitPreviewBody.nodes_to_resubmit,'the provider update uses the exact selected and previewed renter steps');
    assert.equal(resubmitBody.send_email,false,'the website email path supplies the renter-facing resubmission message');
    assert.equal(resubmitBody.email_address,undefined);
    resubmitProviderStatus='In Review';
    let raceReads=0, raceApplied;
    const concurrentResubmission={...reviewBooking,idVerifyStatus:'requires_input',diditProviderStatus:'Resubmitted',diditEventId:'concurrent-resubmit',diditEventAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'waiting'}};
    const concurrentReviewCtx={runQuery:async()=>++raceReads<=2?reviewBooking:concurrentResubmission,runMutation:async(ref,args)=>{if(ref==='bookings:setDiditResult')raceApplied=args;return true;}};
    await adminReview.handler(concurrentReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-resubmit-race-0001'});
    assert(raceApplied,'A concurrent coarse requires-input status must not discard the detailed resubmission guidance');
    assert.deepEqual(new Set(raceApplied.resubmissionFeatures),new Set(['identity','selfie','address']));
    assert.equal(raceApplied.expectedEventId,'concurrent-resubmit','Reconciliation is fenced to the concurrent provider event');
    resubmitProviderStatus='In Review'; raceReads=0;
    const staleResubmissionCtx={runQuery:async()=>++raceReads<=2?reviewBooking:concurrentResubmission,runMutation:async(ref)=>ref==='bookings:setDiditResult'?false:true};
    await assert.rejects(adminReview.handler(staleResubmissionCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-resubmit-stale-0001'}),/could not be synced/i,'An unresolved stale write cannot be acknowledged as complete');

    for (const [preview, featureStatus] of [
      [{recipient:'renter@example.invalid',requires_user_action:true},'In Review'],
      [{recipient:'renter@example.invalid',requires_user_action:true,nodes_to_resubmit:[{node_id:'missing-step',feature:'UNKNOWN'}]},'In Review'],
      [{recipient:'renter@example.invalid',requires_user_action:false,nodes_to_resubmit:[{node_id:'feature_poa',feature:'POA'}]},'In Review'],
      [{recipient:'renter@example.invalid',requires_user_action:true,nodes_to_resubmit:[{node_id:'feature_poa',feature:'POA'}]},'Approved'],
      [{recipient:'someone-else@example.invalid',requires_user_action:true,nodes_to_resubmit:[{node_id:'feature_poa',feature:'POA'}]},'In Review'],
    ]) {
      let rejectedPatchCount=0;
      global.fetch=async (url,options={})=>{
        if(String(url).includes('/resubmission-preview/')) return new Response(JSON.stringify(preview),{status:200});
        if(options.method==='PATCH') { rejectedPatchCount++; return new Response(JSON.stringify({session_id:'session-1'}),{status:200}); }
        return new Response(JSON.stringify({...providerReport(),status:'In Review',poa_verifications:[{node_id:'feature_poa',status:featureStatus}]}),{status:200});
      };
      await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:`review-request-invalid-${String(rejectedPatchCount).padStart(4,'0')}-01`}),/resubmission|valid|case|renter-actionable/i);
      assert.equal(rejectedPatchCount,0,'invalid or unneeded Didit steps never reach the provider update endpoint');
    }

    calls.length=0;
    global.fetch=async (url,options={})=>{
      if(String(url).includes('/resubmission-preview/'))
        return new Response(JSON.stringify({recipient:'renter@example.invalid',requires_user_action:true,nodes_to_resubmit:[{node_id:'feature_poa',feature:'POA'}]}),{status:200});
      if(options.method==='PATCH') return new Response('provider unavailable',{status:503});
      return new Response(JSON.stringify({...providerReport(),status:'In Review',poa_verifications:[{node_id:'feature_poa',status:'In Review'}]}),{status:200});
    };
    await assert.rejects(adminReview.handler(successfulReviewCtx,{token:'admin',bookingId:'booking-1',decision:'resubmit',note:'Please replace the address document',requestId:'review-request-resubmit-failure-0001'}),/temporarily unavailable/);
    assert.equal(calls.some(item=>item.ref==='bookings:setDiditResult'),false,'a failed Didit resubmission never changes booking state');
    assert(calls.some(item=>item.ref==='diditReviewClaims:release'),'failed resubmissions release the review claim for a safe retry');
  } finally { global.fetch = originalFetch; }
  try {
    let sentBody;
    global.fetch = async (_url, options) => {
      sentBody = JSON.parse(options.body);
      return new Response(JSON.stringify({session_id:'new-session', workflow_id:'workflow-1',url:'https://verify.didit.me/session/new-session'}),{status:200});
    };
    let createdSession;
    const createCtx = {runAction:async()=>{},runQuery:async ref=>ref==='accounts:_byToken'
      ? {email:'renter@example.invalid',emailVerifiedAt:1} : {status:'confirmed',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:'required',diditSessionId:createdSession,guestEmail:'renter@example.invalid',renterName:'Test Rental Customer',billingAddress:'25 Whitcomb Street, London WC2H 7ER',lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],pickupTime:'16:00'},
      runMutation:async(ref,args)=>{if(String(ref)==='bookings:setDiditSession')createdSession=args.sessionId;return String(ref)==='bookings:claimDiditSessionSlot'?{kind:'owner'}:true;}};
    {
      const deferred={...(await createCtx.runQuery('bookings:verificationAccess')),diditRecoveredUnusedSessionId:'deferred-session',diditDeferredClaimId:'deferred-claim'};
      const methods=[];const oldFetch=global.fetch;
      global.fetch=async(_url,options={})=>{methods.push(options.method??'GET');return new Response(JSON.stringify({session_id:'deferred-session',session_kind:'user',vendor_data:'dbc-booking-booking-1',contact_details:{email:'renter@example.invalid'},workflow_id:'workflow-1',status:'In Progress',session_url:'https://verify.didit.me/session/deferred-session'}),{status:200});};
      const deferredCtx={...createCtx,runQuery:async ref=>ref==='bookings:verificationAccess'?deferred:ref==='bookings:reuseVerificationPotential'?false:createCtx.runQuery(ref),runMutation:async(ref,args)=>{
        assert.equal(ref,'bookings:setDiditSession');assert.equal(args.deferred,true);assert.equal(args.claimId,'deferred-claim');deferred.diditSessionId=args.sessionId;return true;}};
      assert.deepEqual(await bookingSession.handler(deferredCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:'https://verify.didit.me/session/deferred-session'});
      assert.deepEqual(methods,['GET'],'a revoked prior pass resumes the bound session without another provider POST');
      deferred.diditSessionId=undefined;methods.length=0;
      const closingCtx={...deferredCtx,runMutation:async(ref,args)=>{
        const result=await deferredCtx.runMutation(ref,args);
        deferred.noHandoverClosurePending=true;
        return result;
      }};
      await assert.rejects(bookingSession.handler(closingCtx,{bookingId:'booking-1',accountToken:'account-token'}),/closing without handover/i,
        'a closure after provider retrieval withholds the hosted verification URL');
      assert.deepEqual(methods,['GET'],'a concurrent closure cannot restart the old verification');
      delete deferred.noHandoverClosurePending;
      deferred.diditSessionId=undefined;deferred.diditDeferredClaimId=undefined;methods.length=0;
      let competing=true;
      deferredCtx.runMutation=async(ref,args)=>{
        if(ref==='bookings:claimDiditSessionSlot'){
          if(competing)return {kind:'waiting',sourceBookingId:'other-booking'};
          deferred.diditDeferredClaimId=args.claimId;return {kind:'owner'};
        }
        assert.equal(ref,'bookings:setDiditSession');assert.equal(args.claimId,deferred.diditDeferredClaimId);deferred.diditSessionId=args.sessionId;return true;
      };
      assert.deepEqual(await bookingSession.handler(deferredCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:null,waitingForBookingId:'other-booking'},'a reopened deferred session waits for another active verification');
      competing=false;
      assert.deepEqual(await bookingSession.handler(deferredCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:'https://verify.didit.me/session/deferred-session'},'after the competing source closes, the original saved session is reclaimed');
      assert.deepEqual(methods,['GET','GET'],'waiting and reclaim never create another provider session');
      global.fetch=oldFetch;
    }
    {
      let providerReads=0;
      const blocked={...(await createCtx.runQuery('bookings:verificationAccess')),diditSessionId:'existing-session',verificationOwnerAllowed:false};
      const blockedCtx={...createCtx,runQuery:async ref=>String(ref)==='bookings:verificationAccess'?blocked:createCtx.runQuery(ref)};
      const original=global.fetch;global.fetch=async()=>{providerReads++;throw Error('restricted account reached Didit');};
      await assert.rejects(bookingSession.handler(blockedCtx,{bookingId:'booking-1',accountToken:'account-token'}),/unavailable for this account/);
      assert.equal(providerReads,0,'restriction prevents exposing an existing provider URL');
      await assert.rejects(refreshProgress.handler({runQuery:async()=>({...blocked,stripeCheckoutSessionId:'cs-bound'})},{bookingId:'booking-1',checkoutSessionId:'cs-bound',admin:true}),/unavailable for this account/,'an admin flag cannot turn a checkout capability into admin access');
      assert.equal(providerReads,0,'a restricted checkout capability cannot refresh verification');
      global.fetch=original;
    }
    let pendingProviderCall=false,pendingMutation=false;
    const unverifiedCtx={...createCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid'}:createCtx.runQuery(ref)};
    await assert.rejects(bookingSession.handler(unverifiedCtx,{bookingId:'booking-1',accountToken:'account-token'}),/sign in/i,'an unverified email cannot claim a guest rental');
    const pendingCtx={...createCtx,runAction:async()=>{pendingProviderCall=true;},runMutation:async()=>{pendingMutation=true;},runQuery:async ref=>
      ref==='bookings:reuseVerificationPotential'?true:ref==='bookings:reuseVerificationCandidate'?null:createCtx.runQuery(ref)};
    await assert.rejects(bookingSession.handler(pendingCtx,{bookingId:'booking-1',accountToken:'account-token'}),/saved verification is being checked/);
    assert.equal(pendingProviderCall,false,'pending rollout or archive proof never starts a provider session');
    assert.equal(pendingMutation,false,'expected rollout waits do not create false owner failure alerts');
    const normalFetch = global.fetch;
    for (const [pendingFields, expectedCode] of [
      [{diditProviderPendingRevision:5},'DIDIT_RENTER_STATUS_PENDING'],
      [{diditReviewClaim:{sessionId:'session-pending-retry',decision:'renter-resubmit',outcomeUnknown:true}},'DIDIT_RETRY_RESULT_PENDING'],
    ]) {
      global.fetch=async()=>assert.fail('an unresolved case must offer status recovery before reading or rotating a hosted link');
      const currentBooking={status:'pending_verification',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:'requires_input',
        guestEmail:'renter@example.invalid',diditSessionId:'session-pending-retry',checkoutPaidAt:Date.now()-1_000,
        lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],...pendingFields};
      const waitingCtx={runQuery:async ref=>ref==='accounts:_byToken'?{email:currentBooking.guestEmail,emailVerifiedAt:1,accountAccessRequired:false}:ref==='accounts:_ownsRental'?true:currentBooking,
        runMutation:async()=>assert.fail('a status-only recovery cannot claim another Didit operation')};
      await assert.rejects(bookingSession.handler(waitingCtx,{bookingId:'booking-1',accountToken:'account-token'}),
        error=>error.data?.code===expectedCode);
    }
    global.fetch=normalFetch;
    let unpaidProviderCall=false;
    const unpaidCtx={...createCtx,runQuery:async ref=>ref==='accounts:_byToken'
      ? {email:'renter@example.invalid',emailVerifiedAt:1} : {status:'pending_verification',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:'required',guestEmail:'renter@example.invalid',depositHoldAmount:0}};
    await assert.rejects(bookingSession.handler({...unpaidCtx,runMutation:async()=>{unpaidProviderCall=true;}},
      {bookingId:'booking-1',accountToken:'account-token'}),/Complete the rental payment before opening verification/);
    assert.equal(unpaidProviderCall,false,'an unpaid pending rental cannot create or bind a Didit session');
    const futurePaidCtx={...unpaidCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:{status:'pending_verification',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:'required',guestEmail:'renter@example.invalid',checkoutPaidAt:Date.now()+86400000,depositHoldAmount:0}};
    await assert.rejects(bookingSession.handler({...futurePaidCtx,runMutation:async()=>{unpaidProviderCall=true;}},{bookingId:'booking-1',accountToken:'account-token'}),/Complete the rental payment before opening verification/);
    assert.equal(unpaidProviderCall,false,'future-dated payment evidence cannot start provider verification');
    let reused=false;
    const savedApiKey=process.env.DIDIT_API_KEY;
    try {
      delete process.env.DIDIT_API_KEY;
      const reuseCtx={...createCtx,runAction:async()=>{reused=true;},runQuery:async ref=>ref==='accounts:_byToken'
        ? {email:'renter@example.invalid',emailVerifiedAt:1} : ref==='bookings:reuseVerificationPotential'?true:ref==='bookings:reuseVerificationCandidate'?{source:{}}:{status:'confirmed',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:reused?'verified':'required',guestEmail:'renter@example.invalid',lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],pickupTime:'16:00'}};
      assert.deepEqual(await bookingSession.handler(reuseCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:null,reused:true},'retained eligible verification does not require a live Didit API key');
      reused=false;let reuseTokenValid=true;
      const revokedReuseCtx={...reuseCtx,runAction:async()=>{reused=true;reuseTokenValid=false},runQuery:async ref=>ref==='accounts:_byToken'&&!reuseTokenValid?null:reuseCtx.runQuery(ref)};
      await assert.rejects(bookingSession.handler(revokedReuseCtx,{bookingId:'booking-1',accountToken:'account-token'}),/sign in and refresh/i,'reused confirmation is not returned to a token revoked during the provider check');
    } finally { process.env.DIDIT_API_KEY=savedApiKey; }
    await bookingSession.handler(createCtx,{bookingId:'booking-1',accountToken:'account-token'});
    createdSession=undefined;
    assert.match(sentBody.metadata.dbc_creation_attempt,/^[0-9a-f-]{36}$/i,'each provider creation carries the unique claim ID');
    assert.deepEqual(sentBody.expected_details,{first_name:'Test',last_name:'Rental Customer',address:'25 Whitcomb Street, London WC2H 7ER',poa_country:'GBR'});
    assert.equal(sentBody.expected_details.id_country,undefined,'a UK address must not restrict the issuing country of the ID');
    const attempt='4fdf7ee0-5cf7-42ac-a980-9a468e9d8859';
    const recoveryRows=[{session_id:'session-recovered',session_kind:'user',vendor_data:'dbc-booking-booking-1'}];
    let recoveryPage={results:recoveryRows,next:null}, recoveryMetadata={dbc_creation_attempt:attempt}, recoveryBindings=[], recoverySignals=[];
    const recoveryCtx={...createCtx,runMutation:async(ref,args)=>{if(String(ref)==='bookings:claimDiditSessionSlot')return {kind:'uncertain',attemptId:attempt};if(String(ref)==='bookings:setDiditSession'){recoveryBindings.push(args);createdSession=args.sessionId;return true;}return true;}};
    global.fetch=async(url,options={})=>{
      assert.notEqual(options.method,'POST','recovery never creates a new provider session');
      recoverySignals.push(options.signal);
      if(String(url).includes('/v3/sessions/')) return new Response(JSON.stringify(recoveryPage),{status:200});
      return new Response(JSON.stringify({session_id:'session-recovered',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'Not Started',contact_details:{email:'renter@example.invalid'},metadata:recoveryMetadata,session_url:'https://verify.didit.me/session/recovered'}),{status:200});
    };
    assert.deepEqual(await bookingSession.handler(recoveryCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:'https://verify.didit.me/session/recovered'});
    assert(recoverySignals.length>=2 && recoverySignals.every(signal=>signal===recoverySignals[0]),'the list and decision reads share one overall recovery deadline');
    assert.equal(recoveryBindings[0].recovered,true);
    createdSession=undefined;
    {
      const priorRow={session_id:'session-previous',session_kind:'user',vendor_data:'dbc-booking-booking-1'};
      recoveryPage={results:[priorRow,...recoveryRows],next:null};
      const normalRecoveryFetch=global.fetch;
      global.fetch=async(url,options={})=>String(url).includes('/session/session-previous/')
        ? new Response(JSON.stringify({session_id:'session-previous',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'Expired',contact_details:{email:'old@example.invalid'},metadata:{dbc_creation_attempt:'previous-attempt'}}),{status:200})
        : normalRecoveryFetch(url,options);
      recoveryBindings=[];
      assert.deepEqual(await bookingSession.handler(recoveryCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:'https://verify.didit.me/session/recovered'});
      assert.equal(recoveryBindings.length,1,'a previous session under an old email cannot prevent recovery of the matching attempt');
      createdSession=undefined;
      global.fetch=async(url,options={})=>String(url).includes('/session/session-previous/')
        ? new Response(JSON.stringify({session_id:'session-previous',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'Expired',contact_details:{email:'old@example.invalid'},metadata:{dbc_creation_attempt:attempt}}),{status:200})
        : normalRecoveryFetch(url,options);
      recoveryBindings=[];
      await assert.rejects(bookingSession.handler(recoveryCtx,{bookingId:'booking-1',accountToken:'account-token'}),/being checked/);
      assert.equal(recoveryBindings.length,0,'a matching attempt with a different email is never bound');
      global.fetch=normalRecoveryFetch;
      recoveryPage={results:recoveryRows,next:null};
    }
    let syncCalls=[];
    const settledBooking={status:'confirmed',verificationProvider:'didit',idVerifyStatus:'processing',guestEmail:'renter@example.invalid',diditSessionId:'session-recovered',lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],pickupTime:'16:00'};
    const settledCtx={...recoveryCtx,runQuery:async ref=>String(ref)==='bookings:verificationAccess'?settledBooking:createCtx.runQuery(ref),runMutation:async(ref,args)=>{
      syncCalls.push({ref:String(ref),args});
      return String(ref)==='bookings:claimDiditSessionSlot'?{kind:'uncertain',attemptId:attempt}:true;
    }};
    let attached=false;
    const settledRaceCtx={...settledCtx,runQuery:async ref=>String(ref)==='bookings:verificationAccess'?(attached?settledBooking:{...settledBooking,diditSessionId:undefined,idVerifyStatus:'required'}):createCtx.runQuery(ref),runMutation:async(ref,args)=>{
      if(String(ref)==='bookings:setDiditSession')attached=true;
      return settledCtx.runMutation(ref,args);
    }};
    const recoveryFetch=global.fetch;
    {
      const recoveryJobs=[], recoveryWrites=[];
      let snapshot={...settledBooking,diditSessionId:undefined,idVerifyStatus:'required',diditCreationUnknown:true,diditCreationAttemptId:attempt};
      const backgroundCtx={runQuery:async()=>snapshot,runMutation:async(ref,args)=>{recoveryWrites.push({ref,args});if(String(ref)==='bookings:setDiditSession')snapshot={...snapshot,diditCreationUnknown:undefined,diditSessionId:args.sessionId};return true;},scheduler:{runAfter:async(...args)=>recoveryJobs.push(args)}};
      await recoverUnknownCreation.handler(backgroundCtx,{bookingId:'booking-1',claimId:'different-attempt',attempt:0});
      assert.equal(recoveryWrites.length,0,'a stale recovery cannot act for another attempt');
      recoveryPage={results:[],next:null};
      await recoverUnknownCreation.handler(backgroundCtx,{bookingId:'booking-1',claimId:attempt,attempt:0});
      assert.equal(recoveryWrites.length,0,'no matches do not prove the provider created nothing');
      assert.equal(recoveryJobs.length,1,'uncertain outcomes are retried in a bounded chain');
      await recoverUnknownCreation.handler(backgroundCtx,{bookingId:'booking-1',claimId:attempt,attempt:3});
      assert.equal(recoveryWrites[0].ref,'bookings:flagDiditCreationUnknown','exhausted recovery raises a durable admin alert');
      recoveryPage={results:recoveryRows,next:null};recoveryWrites.length=0;
      await recoverUnknownCreation.handler(backgroundCtx,{bookingId:'booking-1',claimId:attempt,attempt:1});
      assert.equal(recoveryWrites[0].ref,'bookings:setDiditSession');
      assert.equal(recoveryWrites[0].args.claimId,attempt,'recovery attaches only the original claim');
      assert.equal(recoveryWrites[0].args.recovered,true);
      snapshot={...settledBooking,diditSessionId:undefined,idVerifyStatus:'required',diditCreationUnknown:true,diditCreationAttemptId:attempt};
      recoveryWrites.length=0;
      global.fetch=async(url,options={})=>String(url).includes('/v3/sessions/')?recoveryFetch(url,options):new Response(JSON.stringify({session_id:'session-recovered',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'In Review',contact_details:{email:'renter@example.invalid'},metadata:recoveryMetadata,poa_verifications:[{status:'In Review'}]}),{status:200});
      await recoverUnknownCreation.handler(backgroundCtx,{bookingId:'booking-1',claimId:attempt,attempt:1});
      assert(recoveryWrites.some(call=>call.ref==='bookings:setDiditResult' && call.args.providerStatus==='In Review'),'recovered non-resumable decisions synchronize immediately');
      global.fetch=recoveryFetch;
    }
    global.fetch=async(url,options={})=>String(url).includes('/v3/sessions/')?recoveryFetch(url,options):new Response(JSON.stringify({session_id:'session-recovered',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'In Review',contact_details:{email:'renter@example.invalid'},metadata:recoveryMetadata}),{status:200});
    assert.deepEqual(await bookingSession.handler(settledRaceCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:null,updated:true});
    attached=false;let updatedTokenValid=true;
    const revokedUpdatedCtx={...settledRaceCtx,runQuery:async ref=>ref==='accounts:_byToken'&&!updatedTokenValid?null:settledRaceCtx.runQuery(ref),runMutation:async(ref,args)=>{const result=await settledRaceCtx.runMutation(ref,args);if(ref==='bookings:setDiditResult')updatedTokenValid=false;return result}};
    await assert.rejects(bookingSession.handler(revokedUpdatedCtx,{bookingId:'booking-1',accountToken:'account-token'}),/sign in and refresh/i,'updated verification state is not returned after token revocation');
    assert(syncCalls.some(call=>call.ref==='bookings:setDiditResult'&&call.args.providerStatus==='In Review'),'a recovered non-resumable session must synchronize the provider decision, not just bind it');
    attached=false;syncCalls=[];
    global.fetch=async(url,options={})=>String(url).includes('/v3/sessions/')?recoveryFetch(url,options):new Response(JSON.stringify({session_id:'session-recovered',session_kind:'user',vendor_data:'dbc-booking-booking-1',workflow_id:'workflow-1',status:'Not Started',contact_details:{email:'renter@example.invalid'},metadata:recoveryMetadata}),{status:200});
    await assert.rejects(bookingSession.handler(settledRaceCtx,{bookingId:'booking-1',accountToken:'account-token'}),/link is unavailable/);
    assert(syncCalls.some(call=>call.ref==='bookings:flagDiditOpeningFailure'&&call.args.sessionId==='session-recovered'),'a missing recovered link alerts against the attached session');
    global.fetch=recoveryFetch;
    for(const [page,metadata] of [[{results:[],next:null},recoveryMetadata],[{results:recoveryRows,next:'https://verification.didit.me/v3/sessions/?offset=50'},recoveryMetadata],[{results:[...recoveryRows,...recoveryRows],next:null},recoveryMetadata],[{results:recoveryRows,next:null},{dbc_creation_attempt:'different'}]]){
      recoveryPage=page;recoveryMetadata=metadata;recoveryBindings=[];
      await assert.rejects(bookingSession.handler(recoveryCtx,{bookingId:'booking-1',accountToken:'account-token'}),/being checked/);
      assert.equal(recoveryBindings.length,0,'incomplete or ambiguous evidence cannot attach a session');
    }
    global.fetch=async (_url,options)=>{sentBody=JSON.parse(options.body);return new Response(JSON.stringify({session_id:'new-session',workflow_id:'workflow-1',url:'https://verify.didit.me/session/new-session'}),{status:200});};
    const savedAppUrl=process.env.APP_URL, preflightFetch=global.fetch, preflightMutations=[];
    let preflightCalls=0;
    try {
      process.env.APP_URL='not a valid absolute URL';
      global.fetch=async()=>{preflightCalls++;throw Error('unexpected provider call');};
      await assert.rejects(bookingSession.handler({...createCtx,runMutation:async(ref)=>{
        preflightMutations.push(String(ref));
        return String(ref)==='bookings:claimDiditSessionSlot'?{kind:'owner'}:true;
      }},{bookingId:'booking-1',accountToken:'account-token'}),/Invalid URL/);
      assert.equal(preflightMutations.includes('bookings:markDiditSessionCreationUnknown'),false,'invalid local configuration does not fence an unattempted provider call');
      assert.equal(preflightMutations.includes('bookings:releaseDiditSessionClaim'),true,'preflight errors release the session claim for retry');
      assert.equal(preflightCalls,0,'invalid local configuration never contacts Didit');
    } finally { global.fetch=preflightFetch;if(savedAppUrl===undefined)delete process.env.APP_URL;else process.env.APP_URL=savedAppUrl; }
    const preDispatchFetch = global.fetch;
    const dispatchChecks = [];
    global.fetch = async () => { throw Error('A refused dispatch cannot contact Didit'); };
    try {
      await assert.rejects(bookingSession.handler({...createCtx, runMutation: async (ref, args) => {
        if (String(ref) === 'bookings:claimDiditSessionSlot') return {kind:'owner'};
        if (String(ref) === 'bookings:markDiditSessionCreationUnknown') {
          dispatchChecks.push(args);
          return false;
        }
        return true;
      }}, {bookingId:'booking-1',accountToken:'account-token'}), /Verification changed while opening/);
    } finally { global.fetch = preDispatchFetch; }
    assert.equal(dispatchChecks.length, 1);
    assert.match(dispatchChecks[0].expectedSnapshot, /^[a-f0-9]{64}$/, 'The action binds the contact snapshot to the final mutation before contacting Didit');
    const priorSessionFetch=global.fetch;let waitingProviderCalls=0;
    global.fetch=async()=>{waitingProviderCalls++;throw new Error('A linked rental must not create another Didit session');};
    const waitingBooking={status:'pending_verification',accountAccessRequired:false,verificationProvider:'didit',idVerifyStatus:'required',guestEmail:'renter@example.invalid',checkoutPaidAt:Date.now(),depositHoldAmount:0,lineItems:[{start:verificationStart,end:verificationEnd,pickupTime:'16:00'}],pickupTime:'16:00'};
    const waitingCtx={...createCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:ref==='bookings:verificationAccess'?waitingBooking:ref==='bookings:reuseVerificationPotential'?false:ref==='bookings:reuseVerificationCandidate'?null:null,
      runMutation:async ref=>String(ref)==='bookings:claimDiditSessionSlot'?{kind:'waiting',sourceBookingId:'source-booking'}:true};
    assert.deepEqual(await bookingSession.handler(waitingCtx,{bookingId:'booking-1',accountToken:'account-token'}),{url:null,waitingForBookingId:'source-booking'},'the renter is directed to the exact in-progress source rental');
    const foreignSourceCtx={...waitingCtx,runQuery:async(ref,args)=>ref==='bookings:verificationAccess'&&args?.bookingId==='source-booking'?{...waitingBooking,guestEmail:'other@example.invalid'}:waitingCtx.runQuery(ref,args)};
    await assert.rejects(bookingSession.handler(foreignSourceCtx,{bookingId:'booking-1',accountToken:'account-token'}),/being checked/i,'a waiting source belonging to another account never exposes its rental ID');
    const closedSourceCtx={...waitingCtx,runQuery:async(ref,args)=>ref==='bookings:verificationAccess'&&args?.bookingId==='source-booking'?{...waitingBooking,status:'cancelled'}:waitingCtx.runQuery(ref,args)};
    await assert.rejects(bookingSession.handler(closedSourceCtx,{bookingId:'booking-1',accountToken:'account-token'}),/changed/i,'a source closed during the claim is not returned as an active link');
    for(const pendingKey of ['cancellationPending','returnPending']){const pendingSourceCtx={...waitingCtx,runQuery:async(ref,args)=>ref==='bookings:verificationAccess'&&args?.bookingId==='source-booking'?{...waitingBooking,[pendingKey]:true}:waitingCtx.runQuery(ref,args)};await assert.rejects(bookingSession.handler(pendingSourceCtx,{bookingId:'booking-1',accountToken:'account-token'}),/changed/i,`a source with ${pendingKey} is not returned as an active link`)}
    let waitingTokenValid=true;
    const revokedWaitingCtx={...waitingCtx,runQuery:async ref=>ref==='accounts:_byToken'&&!waitingTokenValid?null:waitingCtx.runQuery(ref),runMutation:async ref=>{if(ref==='bookings:claimDiditSessionSlot'){waitingTokenValid=false;return {kind:'waiting',sourceBookingId:'source-booking'}}return true}};
    await assert.rejects(bookingSession.handler(revokedWaitingCtx,{bookingId:'booking-1',accountToken:'account-token'}),/sign in and refresh/i,'a revoked token cannot receive a linked rental ID');
    assert.equal(waitingProviderCalls,0,'a dependent paid booking never starts a parallel provider session');
    global.fetch=priorSessionFetch;
    const failures=[];
    global.fetch=async()=>{throw new Error('provider unavailable');};
    await assert.rejects(bookingSession.handler({...createCtx,runMutation:async(ref,args)=>{if(String(ref)==='bookings:claimDiditSessionSlot')return {kind:'owner'};if(String(ref)==='bookings:markDiditSessionCreationUnknown')return true;if(String(ref)==='bookings:releaseDiditSessionClaim')return false;failures.push({ref,args});}},
      {bookingId:'booking-1',accountToken:'account-token'}),/provider unavailable/);
    assert.deepEqual(failures,[{ref:'bookings:flagDiditOpeningFailure',args:{bookingId:'booking-1',sessionId:undefined}}],
      'an authenticated initial provider failure alerts without exposing its details');
  } finally { global.fetch = originalFetch; }
  try {
    global.fetch = async (url, options = {}) => {
      calls.push({url,options});
      assert.notEqual(options.method, 'PATCH', 'verification recovery must never change a Didit decision');
      return new Response(JSON.stringify(report),{status:200});
    };
    report.vendor_data = 'dbc-booking-booking-1';
    report.status = 'Resubmitted';
    await assert.rejects(bookingSession.handler({runQuery:async()=>({...reviewBooking,idVerifyStatus:'requires_input'})},
      {bookingId:'booking-1',accountToken:'account-token'}),/sign in/);
    assert.deepEqual(await bookingSession.handler({runQuery:async ref=>ref==='accounts:_byToken'
      ? {email:'renter@example.invalid',emailVerifiedAt:1} : {...reviewBooking,idVerifyStatus:'requires_input'}},
      {bookingId:'booking-1',accountToken:'account-token'}),{url:sessionUrl},'resubmission resumes the same case URL');
    assert.equal(calls.some(x=>x.url==='https://verification.didit.me/v3/session/' && x.options?.method==='POST'),false);
    for (const changedStatus of ['manual_review','rejected','verified']) {
      const racedBooking={...reviewBooking,idVerifyStatus:'processing'};
      const raceCtx={runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:racedBooking,runMutation:async()=>true};
      global.fetch=async()=>{racedBooking.idVerifyStatus=changedStatus;return new Response(JSON.stringify({...report,status:'In Progress'}),{status:200});};
      await assert.rejects(bookingSession.handler(raceCtx,{bookingId:'booking-1',accountToken:'account-token'}),/Verification changed/i,`${changedStatus} during provider read must not return an outdated upload link`);
    }
    let tokenValid=true;
    const revokedTokenBooking={...reviewBooking,idVerifyStatus:'processing'};
    const revokedTokenCtx={runQuery:async ref=>ref==='accounts:_byToken'?(tokenValid?{email:'renter@example.invalid',emailVerifiedAt:1}:null):revokedTokenBooking,runMutation:async()=>true};
    global.fetch=async()=>{tokenValid=false;return new Response(JSON.stringify({...report,status:'In Progress'}),{status:200});};
    await assert.rejects(bookingSession.handler(revokedTokenCtx,{bookingId:'booking-1',accountToken:'account-token'}),/sign in and refresh/i,'a revoked account session cannot receive a Didit link after a provider read');
    calls.length = 0;
    const savedSessionUrl = report.session_url;
    report.status = 'In Progress';
    report.session_url = null;
    let boundNewSession = false;
    global.fetch = async (url, options = {}) => {
      calls.push({url,options});
      if (options.method === 'POST') return new Response(JSON.stringify({session_id:'session-1',workflow_id:'workflow-1',url:sessionUrl,status:'In Progress'}),{status:201});
      return new Response(JSON.stringify(report),{status:200});
    };
    const reopenCtx = {
      runQuery:async ref=>ref==='accounts:_byToken' ? {email:'renter@example.invalid',emailVerifiedAt:1} : {...reviewBooking,idVerifyStatus:'processing'},
      runMutation:async()=>{boundNewSession = true; return true;},
    };
    await assert.rejects(bookingSession.handler(reopenCtx,{bookingId:'booking-1',accountToken:'account-token'}),/existing verification link is unavailable/);
    assert.equal(calls.filter(x=>x.options?.method==='POST').length,0,'a missing session URL never creates a new provider session');
    assert.equal(boundNewSession,true,'a missing URL alerts the team without rebinding the existing session');
    let failedReads=0;
    global.fetch=async (_url,options={})=>{
      assert.equal(options.method,undefined,'An unavailable existing verification only reads the provider');
      failedReads++;
      return new Response('private provider response',{status:404});
    };
    const missingCaseAlerts=[];
    await assert.rejects(bookingSession.handler({...reopenCtx,runMutation:async(ref,args)=>{missingCaseAlerts.push({ref,args});return true;}},{bookingId:'booking-1',accountToken:'account-token'}),
      error=>error.data?.code==='DIDIT_RENTER_CASE_UNAVAILABLE','A missing provider case gets a distinct recovery result');
    assert.equal(failedReads,1);
    assert.deepEqual(missingCaseAlerts,[{ref:'bookings:flagDiditOpeningFailure',args:{bookingId:'booking-1',sessionId:'session-1'}}],'The failure is tied to the exact existing session for reconciliation');
    global.fetch = async (url, options = {}) => {
      calls.push({url,options});
      return new Response(JSON.stringify(report),{status:200});
    };
    report.status = 'Approved';
    report.id_verifications[0].status = 'Approved';
    report.poa_verifications[0].poa_parsed_address = {postal_code:'SW1A 1AA'};
    const recovered = [];
    const completedCtx = {
      runQuery:async ref=>ref==='accounts:_byToken' ? {email:'renter@example.invalid',emailVerifiedAt:1} : {...reviewBooking,idVerifyStatus:'processing'},
      runMutation:async(ref,args)=>{recovered.push({ref,args});return true;},
    };
    await assert.rejects(bookingSession.handler({...completedCtx,runQuery:async ref=>ref==='accounts:_byToken'
      ? {email:'foreign@example.invalid'} : {...reviewBooking,idVerifyStatus:'processing'}},
      {bookingId:'booking-1',accountToken:'foreign'}),/sign in/);
    assert.equal(recovered.length,0,'unauthorized callers cannot generate owner alerts');
    calls.length = 0;
    assert.deepEqual(await bookingSession.handler(completedCtx,{bookingId:'booking-1',accountToken:'account-token'}),
      {url:null,updated:true},'a completed provider case reconciles instead of failing to open');
    assert.equal(recovered[0].ref,'bookings:setDiditResult');
    assert.equal(recovered[0].args.status,'verified');
    assert.equal(recovered[0].args.reconciliation,true);
    assert.deepEqual(recovered[0].args.poaPostcodes,['SW1A 1AA']);
    assert.equal(calls.some(x=>x.options?.method==='POST'),false,'an existing decision never creates another session');
    let staleOpenSave;
    const staleOpenBooking={...reviewBooking,idVerifyStatus:'processing',diditEventId:'event-before-open',diditEventAt:now*1000};
    const staleOpenCtx={
      runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:staleOpenBooking,
      runMutation:async(ref,args)=>{if(ref==='bookings:setDiditResult'){staleOpenSave=args;staleOpenBooking.diditEventId='newer-review-event';return false;}return true;},
    };
    await assert.rejects(bookingSession.handler(staleOpenCtx,{bookingId:'booking-1',accountToken:'account-token'}),/session changed/,
      'opening a completed provider session cannot claim a stale refresh was applied');
    assert.equal(staleOpenSave.requireApplied,true,'opening-session reconciliation uses the authoritative event compare-and-set');
    assert.equal(staleOpenBooking.diditEventId,'newer-review-event','a concurrently applied provider event remains authoritative');
    recovered.length = 0;
    await assert.rejects(bookingSession.handler({...completedCtx,runQuery:async ref=>ref==='accounts:_byToken'
      ? {email:'renter@example.invalid',emailVerifiedAt:1} : {...reviewBooking,idVerifyStatus:'requires_input',idVerificationSource:'manual'}},
      {bookingId:'booking-1',accountToken:'account-token'}),/replacement request/);
    assert.equal(recovered.some(call=>call.ref==='bookings:setDiditResult'),false,'an outstanding manual resubmission cannot be overwritten by an old decision');
    assert.equal(recovered.some(call=>call.ref==='bookings:flagDiditOpeningFailure'),true,'a blocked replacement request alerts the team');
    report.poa_verifications = [];
    recovered.length = 0;
    await bookingSession.handler(completedCtx,{bookingId:'booking-1',accountToken:'account-token'});
    assert.equal(recovered[0].args.status,'verified','a final provider approval is authoritative when a feature row is absent');
    assert.deepEqual(recovered[0].args.checks,{identity:'approved',selfie:'approved',address:'approved'});
    assert.deepEqual(recovered[0].args.providerCheckDiscrepancies,[{feature:'address',state:'waiting'}]);
    report.vendor_data = 'dbc-booking-another';
    recovered.length = 0;
    await assert.rejects(bookingSession.handler(completedCtx,{bookingId:'booking-1',accountToken:'account-token'}),/does not match/);
    assert.equal(recovered.some(call=>call.ref==='bookings:setDiditResult'),false,'a foreign decision is never reconciled');
    assert.equal(recovered.some(call=>call.ref==='bookings:flagDiditOpeningFailure'),true,'a provider mismatch alerts the team');
    report.vendor_data = 'dbc-booking-booking-1';
    report.poa_verifications = [{status:'Approved',node_id:'feature_poa'}];
    report.status = 'Resubmitted';
    report.session_url = savedSessionUrl;
    calls.length = 0;
  } finally { global.fetch = originalFetch; }
  // Expired approval renews only for the bound, paid renter. Old documents remain archived.
  const expiredBooking = {...reviewBooking,status:'pending_verification',checkoutPaidAt:Date.now(),idVerifyStatus:'verified',
    idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifiedAt:Date.now()-91*86400000,verificationExpiresAt:Date.now()-86400000};
  let renewPatch, renewedSession, posts=0;
  const renewCtx = {runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:renewedSession?{...expiredBooking,diditSessionId:renewedSession,idVerifyStatus:'processing'}:expiredBooking,
    runMutation:async(ref,args)=>{if(String(ref)==='bookings:claimDiditSessionSlot')return {kind:'owner'};renewPatch=args;if(String(ref)==='bookings:setDiditSession')renewedSession=args.sessionId;return true;}};
  const beforeRenewFetch = global.fetch;
  try {
    global.fetch=async(url,options={})=>{if(options.method==='POST'){posts++;return new Response(JSON.stringify({session_id:'new-renew-session',workflow_id:'workflow-1',url:'https://verify.didit.me/session/new-renew-session'}));}return new Response(JSON.stringify({...report,status:'Approved'}));};
    await assert.rejects(bookingSession.handler({...renewCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:{...expiredBooking,status:'confirmed'}},{bookingId:'booking-1',accountToken:'account-token'}),/not ready/);
    assert.equal(posts,0,'an expired account pass cannot reopen a rental that already passed verification and was confirmed');
    assert.equal((await bookingSession.handler(renewCtx,{bookingId:'booking-1',accountToken:'account-token'})).url,'https://verify.didit.me/session/new-renew-session');
    assert.equal(posts,1);assert.equal(renewPatch.previousSessionId,'session-1');
    await assert.rejects(bookingSession.handler({...renewCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'foreign@example.invalid'}:expiredBooking},{bookingId:'booking-1',accountToken:'foreign'}),/sign in/);
    assert.equal(posts,1,'foreign accounts cannot initiate paid provider workflows');
    await assert.rejects(bookingSession.handler({...renewCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:{...expiredBooking,idVerifiedAt:Date.now()-86400000,verificationExpiresAt:Date.now()+89*86400000}},{bookingId:'booking-1',accountToken:'account-token'}),/not ready/);
    assert.equal(posts,1,'a valid approval cannot be unnecessarily replaced');
    await assert.rejects(bookingSession.handler({...renewCtx,runQuery:async ref=>ref==='accounts:_byToken'?{email:'renter@example.invalid',emailVerifiedAt:1}:{...expiredBooking,idVerifyStatus:'required',cancellationDecision:{}}},{bookingId:'booking-1',accountToken:'account-token'}),/not ready for verification/);
  } finally {global.fetch=beforeRenewFetch;}
  let reset;
  const expiredDb = {db:{get:async()=>({...expiredBooking,diditSessionClaim:{claimId:'renew-claim',leaseUntil:Date.now()+60000},verificationReusedFrom:'source-booking',idVerificationSource:'manual',diditSessionApprovalSeen:true,diditSessionApprovedAt:Date.now()-91*86400000}),patch:async(_,value)=>{reset=value;},query:()=>({withIndex:()=>({first:async()=>null,collect:async()=>[],take:async()=>[]})})},scheduler:{runAfter:async()=>{}}};
  assert.equal(await setDiditSession.handler(expiredDb,{bookingId:'booking-1',sessionId:'new-renew-session',previousSessionId:'session-1',claimId:'renew-claim'}),true);
  assert.equal(reset.idVerifyStatus,'processing');assert.equal(reset.verificationExpiresAt,undefined);assert.equal(reset.documentExpiresAt,undefined);assert.equal(reset.verificationReusedFrom,undefined);assert.equal(reset.idVerifiedAt,undefined);assert.equal(reset.idVerificationSource,undefined);
  assert.equal(reset.diditSessionApprovalSeen,undefined);assert.equal(reset.diditSessionApprovedAt,undefined,'a genuinely new session starts with no previous session approval');
  assert.equal(await setDiditSession.handler(expiredDb,{bookingId:'booking-1',sessionId:'stale-session',previousSessionId:'not-current'}),false,'renewal uses compare-and-set against the exact previous case');
  for(const decision of ['approve','resubmit','decline'])assert.equal(await setDiditManualReview.handler({},{bookingId:'booking-1',sessionId:'session-1',decision,note:'Reviewed'}),false,'A stale internal manual decision cannot alter provider status');
  let rejectedPatch=false;assert.equal(await setDiditManualReview.handler({db:{get:async()=>({...reviewBooking,idVerifyStatus:'rejected'}),patch:async()=>{rejectedPatch=true}}},{bookingId:'booking-1',sessionId:'session-1',decision:'approve',note:'Reviewed'}),false);assert.equal(rejectedPatch,false,'a later provider rejection cannot be overridden by a stale review');
  let racedPatch=false;assert.equal(await setDiditManualReview.handler({db:{get:async()=>({...reviewBooking,diditEventId:'new-signed-event',diditEventAt:100}),patch:async()=>{racedPatch=true}}},{bookingId:'booking-1',sessionId:'session-1',decision:'approve',note:'Reviewed',expectedEventId:null,expectedEventAt:null,expectedManualDecisionAt:null}),false);assert.equal(racedPatch,false,'Any newer signed provider event fences a stale manual review even when status is unchanged');
  assert.equal(await setDiditResult.handler({db:{get:async()=>({...reviewBooking,diditEventId:'new-signed-event',diditEventAt:100})}},{bookingId:'booking-1',sessionId:'session-1',eventId:'stale-reconcile',eventAt:101,status:'verified',providerStatus:'Approved',poaPostcodes:[],reconciliation:true,requireApplied:true,expectedEventId:null,expectedEventAt:null,expectedManualDecisionAt:null}),false,'A newer signed event prevents stale provider reconciliation from claiming success');
  let stalePatch = false;
  await setDiditResult.handler({db:{get:async()=>({...reviewBooking,diditManualDecisionAt:now*1000+1000}),patch:async()=>{stalePatch=true;}}},
    {bookingId:'booking-1',sessionId:'session-1',eventId:'stale',eventAt:now*1000,
      status:'rejected',poaPostcodes:[]});
  assert.equal(stalePatch,false,'an older webhook cannot undo a newer human decision');
  const reconciled = [];
  const savedFetch = global.fetch;
  try {
    report.status = 'Approved';
    report.id_verifications[0].status = 'Approved';
    report.poa_verifications[0].poa_parsed_address = {postal_code:'SW1A 1AA'};
    global.fetch = async () => new Response(JSON.stringify(report),{status:200});
    await reconcileOpenSessions.handler({
      runQuery: async ref => ref === 'diditSweep:batch'
        ? [{bookingId:'booking-1',sessionId:'session-1',email:'renter@example.invalid'}] : [],
      runMutation: async (ref,args) => { reconciled.push({ref,args}); return ref==='bookings:beginDiditReconcileRead'?1:true; },
    },{generation:1});
    const recovered = reconciled.find(x=>x.ref==='bookings:setDiditResult');
    assert.equal(recovered.args.reconciliation,true,'periodic reads are distinguished from document-change events');
    assert.equal(recovered.args.status,'verified','missed webhooks are recovered from the provider decision');
    assert.deepEqual(recovered.args.poaPostcodes,['SW1A 1AA']);
    assert.ok(reconciled.some(x=>x.ref==='bookings:markDiditReconciled'));
    assert.ok(reconciled.some(x=>x.ref==='diditSweep:finish'),'successful dispatch releases the sweep');
    reconciled.length=0;
    await reconcileOpenSessions.handler({
      runQuery:async()=>[{bookingId:'booking-1',sessionId:'session-1',email:'renter@example.invalid',expectedEventId:'webhook-won',expectedEventAt:now*1000,expectedManualDecisionAt:null}],
      runMutation:async(ref,args)=>{reconciled.push({ref,args});if(ref==='bookings:beginDiditReconcileRead')return 1;if(ref==='bookings:setDiditResult'){assert.equal(args.requireApplied,true,'the hourly reconciliation uses the same compare-and-set fence');return false;}return true;},
    },{generation:1});
    assert(reconciled.some(x=>x.ref==='bookings:markDiditReconciled' && x.args.lateBlocked),'a rejected result can only attempt the independently fenced late-block marker');
    assert(!reconciled.some(x=>x.ref==='bookings:flagDiditProcessingFailure'),'a webhook race is not mislabeled as a provider failure');
    assert(reconciled.some(x=>x.ref==='diditSweep:finish'),'stale work still releases the bounded sweep lease');
    reconciled.length=0;global.fetch=async()=>new Response('',{status:503});
    await assert.rejects(()=>reconcileOpenSessions.handler({runQuery:async()=>[{bookingId:'booking-1',sessionId:'session-1',email:'renter@example.invalid'}],runMutation:async(ref,args)=>{reconciled.push({ref,args});return ref==='bookings:beginDiditReconcileRead'?1:true;}},{generation:1}),/could not be reconciled/);
    assert(reconciled.some(x=>x.ref==='bookings:recordDiditReconcileFailure'),'a failed reconciliation durably queues an owner alert and rotates in one transaction');assert(!reconciled.some(x=>x.ref==='bookings:markDiditReconciled'),'rotation is atomic with recording the failure');
    assert.ok(reconciled.some(x=>x.ref==='diditSweep:finish'),'failed dispatch releases the sweep');
    reconciled.length=0;
    await assert.rejects(()=>reconcileOpenSessions.handler({runQuery:async()=>[{bookingId:'booking-1',sessionId:'session-1',email:'renter@example.invalid'}],runMutation:async(ref,args)=>{reconciled.push({ref,args});if(ref==='bookings:beginDiditReconcileRead')return 1;if(ref==='bookings:recordDiditReconcileFailure')throw Error('alert unavailable');return true;}},{generation:1}),/could not be reconciled/);
    assert(!reconciled.some(x=>x.ref==='bookings:markDiditReconciled'),'an unrecorded failure remains eligible for retry');
    const apiKey=process.env.DIDIT_API_KEY;delete process.env.DIDIT_API_KEY;reconciled.length=0;
    try {await assert.rejects(()=>reconcileOpenSessions.handler({runQuery:async()=>[],runMutation:async(ref,args)=>{reconciled.push({ref,args});return true;}},{generation:1}),/temporarily unavailable/);}
    finally {process.env.DIDIT_API_KEY=apiKey;}
    assert.ok(reconciled.some(x=>x.ref==='diditSweep:configurationFailure'),'missing configuration creates a durable owner incident even without candidates');
  } finally { global.fetch = savedFetch; }
  const workflow = { workflow_id: 'workflow-1', status: 'published', version: 1,
    features: 'OCR + LIVENESS + FACE_MATCH + PROOF_OF_ADDRESS', max_price: 0.5 };
  const provider = (balance, override = {}) => async url => new Response(JSON.stringify(
    url.includes('/workflows/') ? { results: [{ ...workflow, ...override }] } : { balance },
  ), { status: 200 });
  await assertDiditCheckoutCapacity('key', 'workflow-1', 'live', '0.50', provider('1.0000'));
  await assert.rejects(
    assertDiditCheckoutCapacity('key', 'workflow-1', 'live', '0.50', provider('0.0000')),
    error=>error.data?.code==='VERIFICATION_UNAVAILABLE'&&error.data?.message.includes('Identity verification is temporarily unavailable'),
  );
  await assert.rejects(
    assertDiditCheckoutCapacity('key', 'workflow-1', 'live', '0.50', provider('1.0000', { max_price: 0.75 })),
    error=>error.data?.code==='VERIFICATION_UNAVAILABLE'&&error.data?.message.includes('Identity verification is temporarily unavailable'),
  );
  await assert.rejects(
    assertDiditCheckoutCapacity('key', 'workflow-1', 'live', '0.50', provider('1.0000', { features: 'OCR + LIVENESS + FACE_MATCH' })),
    error=>error.data?.code==='VERIFICATION_UNAVAILABLE'&&error.data?.message.includes('Identity verification is temporarily unavailable'),
  );
  await assertDiditCheckoutCapacity('key', 'workflow-1', 'sandbox', undefined, () => { throw new Error('Sandbox must not check live credits'); });
  process.stdout.write('Didit webhook and address gates passed\n');
})().catch(error => { console.error(error); process.exitCode = 1; });
require('./test-didit-admin-recovery-guidance.cjs');
require('node:child_process').execFileSync(process.execPath, [require('node:path').join(__dirname, 'test-didit-admin-restart.cjs')], { stdio: 'inherit' });

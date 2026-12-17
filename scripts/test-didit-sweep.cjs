const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const sweep = load('convex/diditSweep.ts');
const bookings = load('convex/bookings.ts');
const { diditFailureState } = load('convex/lib/diditReconciliationFence.ts');
const { currentAdminNotification } = load('convex/adminNotifications.ts');

(async () => {
  const tasks = [];
  const ctx = { db, scheduler: { runAfter: async (_delay, ref, args) => tasks.push({ ref, args }) } };
  const missing=put('bookings',{verificationProvider:'didit',status:'confirmed',diditSessionId:'missing-contact-session'});
  const pendingMissing=put('bookings',{verificationProvider:'didit',status:'pending_verification',diditSessionId:'pending-missing-contact-session'});
  for (let index = 0; index < 240; index++) put('bookings', {
    verificationProvider: 'didit', status: 'confirmed', guestEmail: 'test@example.invalid',
  });
  const eligible = Array.from({ length: 125 }, (_, index) => put('bookings', {
    verificationProvider: 'didit', status: index % 2 ? 'active' : 'confirmed',
    guestEmail: 'test@example.invalid', diditSessionId: `session-${index}`, diditReconciledAt: 125 - index,
  }));
  const pendingVerification = Array.from({ length: 40 }, (_, index) => put('bookings', {
    verificationProvider: 'didit', status: 'pending_verification',
    guestEmail: 'test@example.invalid', diditSessionId: `pending-session-${index}`, diditReconciledAt: Date.now(),
  }));
  await sweep.start.handler(ctx, {});
  await sweep.start.handler(ctx, {});
  assert.equal(tasks.length, 1, 'overlapping hourly starts share a single sweep');
  let pages = 0;
  while (tasks.length && tasks[0].ref !== 'didit.reconcileOpenSessions') {
    const task = tasks.shift();
    if(task.ref==='diditSweep.page'){await sweep.page.handler(ctx, task.args);pages++;}
    else if(task.ref==='diditSweep.missingEmail')await sweep.missingEmail.handler(ctx,task.args);
    else throw Error(`Unexpected scheduled task ${task.ref}`);
  }
  assert.ok(pages >= 6, 'each active and recently returned status stream is scanned in bounded pages');
  assert.equal(tasks.length, 1);
  assert.ok((tables.get('admin_notifications')??[]).some(row=>row.bookingId===missing._id&&row.kind==='verification_failure'),'a bound session with no email produces a durable repair alert');
  assert.ok((tables.get('admin_notifications')??[]).some(row=>row.bookingId===pendingMissing._id&&row.kind==='verification_failure'),'a paid pending-verification session with no email also produces a durable repair alert');
  assert.equal(tasks[0].ref, 'didit.reconcileOpenSessions');
  const generation = tasks.shift().args.generation;
  await sweep.configurationFailure.handler(ctx, { generation });
  const configAlert=(tables.get('admin_notifications') ?? []).find(row => row.title === 'Verification configuration needs attention' && !row.accountId);
  assert(configAlert,'configuration incidents are stored without requiring an account');
  const originalNow=Date.now;
  const config={DIDIT_API_KEY:'fixture',DIDIT_WORKFLOW_ID:'fixture',DIDIT_WEBHOOK_SECRET:'fixture',DIDIT_APPLICATION_ID:'fixture',DIDIT_ENVIRONMENT:'sandbox'};
  const previous=new Map(Object.keys(config).map(key=>[key,process.env[key]]));
  try {
    Object.assign(process.env,config,{DIDIT_ENVIRONMENT:'invalid'});
    assert(await currentAdminNotification(ctx,configAlert),'Invalid configuration still needs staff attention');
    Date.now=()=>((Math.floor(configAlert.createdAt/86400000)+1)*86400000);
    if(Date.now()-configAlert.createdAt<86400000)assert(await currentAdminNotification(ctx,configAlert),'The last alert remains briefly visible across midnight');
    await sweep.configurationFailure.handler(ctx,{generation});
    const newAlert=tables.get('admin_notifications').find(row=>row.createdAt===Date.now()&&row.eventKey.startsWith('didit-configuration:'));
    assert(newAlert);
    assert.equal(await currentAdminNotification(ctx,configAlert),null,'Only the latest daily warning remains');
    assert(await currentAdminNotification(ctx,newAlert),'An invalid configured environment is not accepted');
    Object.assign(process.env,config);
    assert.equal(await currentAdminNotification(ctx,newAlert),null,'Restoring required settings clears configuration-only warnings');
    assert(await db.get(newAlert._id),'The incident remains in the audit record');
  } finally {
    Date.now=originalNow;
    for (const [key,value] of previous) if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
  const batch = await sweep.batch.handler(ctx, { generation });
  assert.equal(batch.length, 50, 'provider reads stay capped at 50 per sweep');
  assert.deepEqual(batch.slice(0, 30).map(row => row.bookingId), pendingVerification.slice(0, 30).map(row => row._id),
    'recently checked paid pending-verification sessions use the reserved priority quota ahead of older active sessions');
  const selectedIds = new Set(batch.map(row => row.bookingId));
  const selectedPending = new Set(pendingVerification.slice(0, 30).map(row => row._id));
  assert.equal(batch.filter(row => !selectedPending.has(row.bookingId)).length, 20,
    'a large pending backlog still leaves twenty provider reads for other rental states');
  assert(eligible.filter((_, index) => index % 2 === 0).sort((left, right) => left.diditReconciledAt - right.diditReconciledAt).slice(0, 12).every(row => selectedIds.has(row._id)),
    'confirmed rentals receive their reserved oldest-session quota');
  assert(eligible.filter((_, index) => index % 2 === 1).sort((left, right) => left.diditReconciledAt - right.diditReconciledAt).slice(0, 6).every(row => selectedIds.has(row._id)),
    'active rentals receive their reserved oldest-session quota');
  eligible[124].diditReconciledAt++;
  eligible[123].status = 'returned';
  const revalidatedBatch = await sweep.batch.handler(ctx, { generation });
  assert.equal(revalidatedBatch.length, 50, 'changed candidates are revalidated and replaced from the retained fair queue');
  assert(!revalidatedBatch.some(row => row.bookingId === eligible[124]._id || row.bookingId === eligible[123]._id), 'changed sessions are never sent to Didit');
  const protectedRental = eligible[122];
  protectedRental.diditEventId = 'newer-webhook';protectedRental.diditEventAt = 42;
  assert.equal(await bookings.setDiditResult.handler(ctx, { bookingId: protectedRental._id, sessionId: protectedRental.diditSessionId, eventId: 'stale-read', status: 'verified', providerStatus: 'Approved', eventAt: 43, poaPostcodes: [], sweepGeneration: generation, requireApplied: true, expectedEventId: null, expectedEventAt: null, expectedManualDecisionAt: null }), false,'the shared Didit boundary reports a stale compare-and-set as not applied');
  assert.equal(protectedRental.diditEventId, 'newer-webhook', 'an in-flight provider read cannot overwrite a newer webhook even with a later response timestamp');
  await sweep.finish.handler(ctx, { generation: generation - 1 });
  assert.equal((tables.get('didit_reconcile_sweeps') ?? [])[0].phase, 'dispatch', 'stale runs cannot finish a newer sweep');
  await sweep.finish.handler(ctx, { generation });
  assert.equal((await sweep.batch.handler(ctx, { generation })).length, 0);
  const recentlyReturned=put('bookings',{verificationProvider:'didit',status:'returned',returnedAt:Date.now()-86400000,guestEmail:'returned@example.invalid',diditSessionId:'returned-session',diditReconciledAt:0});
  const oldReturned=put('bookings',{verificationProvider:'didit',status:'returned',returnedAt:Date.now()-91*86400000,guestEmail:'old-returned@example.invalid',diditSessionId:'old-returned-session',diditReconciledAt:0});
  const futureReturned=put('bookings',{verificationProvider:'didit',status:'returned',returnedAt:Date.now()+86400000,guestEmail:'future-returned@example.invalid',diditSessionId:'future-returned-session',diditReconciledAt:0});
  assert.equal(require('./lib/rentalTestHarness.cjs').load('shared/verificationProgress.ts').diditSessionRefreshAllowed(futureReturned),false,'a future return timestamp is not a completed return');
  for(let index=0;index<60;index++)put('bookings',{verificationProvider:'didit',status:'returned',returnedAt:Date.now()+86400000,guestEmail:`future-${index}@example.invalid`,diditSessionId:`future-session-${index}`,diditReconciledAt:0});
  for(const row of pendingVerification)row.diditReconciledAt=Date.now();
  await sweep.start.handler(ctx,{});
  while(tasks.length&&tasks[0].ref!=='didit.reconcileOpenSessions'){
    const task=tasks.shift();if(task.ref==='diditSweep.page')await sweep.page.handler(ctx,task.args);else if(task.ref==='diditSweep.missingEmail')await sweep.missingEmail.handler(ctx,task.args);else throw Error(`Unexpected task ${task.ref}`);
  }
  const returnedGeneration=tasks.shift().args.generation,returnedBatch=await sweep.batch.handler(ctx,{generation:returnedGeneration});
  assert(returnedBatch.some(row=>row.bookingId===recentlyReturned._id),'a missed approval is recovered after the rental closes');
  assert(!returnedBatch.some(row=>row.bookingId===oldReturned._id),'closed rentals outside the 90-day window do not call Didit');
  assert(!returnedBatch.some(row=>row.bookingId===futureReturned._id),'future return timestamps never reach the provider reconciliation queue');
  recentlyReturned.status='cancelled';assert(!((await sweep.batch.handler(ctx,{generation:returnedGeneration})).some(row=>row.bookingId===recentlyReturned._id)),'a changed or cancelled rental is dropped before provider access');
  await sweep.finish.handler(ctx,{generation:returnedGeneration});
  missing.guestEmail='repaired@example.invalid';
  pendingMissing.guestEmail='repaired@example.invalid';

  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    await sweep.start.handler(ctx, {});
    const stale = tasks.shift().args;
    await sweep.page.handler(ctx, stale);
    while(tasks[0]?.ref==='diditSweep.missingEmail'){
      const notice=tasks.shift();
      await sweep.missingEmail.handler(ctx,notice.args);
    }
    const abandoned = tasks.shift();
    now += 10 * 60000 + 1;
    await sweep.start.handler(ctx, {});
    const replacement = tasks.shift().args;
    assert.equal(replacement.generation, stale.generation + 1, 'a stalled sweep recovers on the next cron');
    await sweep.page.handler(ctx, abandoned.args);
    assert.equal(tasks.length, 0, 'the abandoned continuation is fenced');
    const priorTimestamp = eligible[0].diditReconciledAt;
    await bookings.markDiditReconciled.handler(ctx, { bookingId: eligible[0]._id, sessionId: eligible[0].diditSessionId, attemptedAt: now, sweepGeneration: stale.generation, eventId:'old',eventAt:now,readGeneration:1,email:eligible[0].guestEmail,ownerAccountId:null,manualDecisionAt:null,stateSnapshot:diditFailureState(eligible[0]) });
    assert.equal(eligible[0].diditReconciledAt, priorTimestamp, 'an abandoned provider response cannot mark a newer sweep');
    assert.equal(await bookings.setDiditResult.handler(ctx, { bookingId: eligible[0]._id, sessionId: eligible[0].diditSessionId, eventId: 'stale', status: 'verified', eventAt: now, poaPostcodes: [], sweepGeneration: stale.generation }), false, 'a stale decision cannot change a rental');
    await sweep.page.handler(ctx, replacement);
    assert.equal(tasks.length, 1, 'the replacement makes progress');
    await db.patch((tables.get('didit_reconcile_sweeps') ?? [])[0]._id,{phase:'dispatch'});
    const checked = put('bookings',{verificationProvider:'didit',status:'confirmed',guestEmail:'race@example.invalid',diditSessionId:'race-session',diditEventId:'read-1',diditEventAt:100,diditReadGeneration:1,diditReconciledAt:10});
    const mark={bookingId:checked._id,sessionId:checked.diditSessionId,attemptedAt:now,sweepGeneration:replacement.generation,eventId:'read-1',eventAt:100,readGeneration:1,email:checked.guestEmail,ownerAccountId:null,manualDecisionAt:null,stateSnapshot:diditFailureState(checked)};
    checked.verificationEvidenceRevision=1;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,{...mark,stateSnapshot:'[null]'}),false,'malformed snapshots fail closed');
    checked.diditEventId='webhook-won';
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a newer webhook is not marked as reconciled by an older read');
    assert.equal(checked.diditReconciledAt,10);
    checked.diditEventId=mark.eventId; checked.diditReadGeneration=2;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a later in-flight provider read fences the old completion');
    checked.diditReadGeneration=1; checked.guestEmail='other@example.invalid';
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a changed renter cannot inherit the old reconciliation');
    checked.guestEmail=mark.email;
    checked.diditManualDecisionAt=101;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a manual decision fences the old completion');
    checked.diditManualDecisionAt=undefined; checked.verificationLateBlockedEventId='new-late-event';
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a later blocked decision fences the old completion');
    checked.verificationLateBlockedEventId=undefined;
    checked.verificationEvidenceRevision=2;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),false,'a newer evidence revision cannot be marked by the older read');
    checked.verificationEvidenceRevision=1;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,mark),true,'the exact applied read advances the sweep');
    assert.equal(checked.diditReconciledAt,now);
    assert.equal(await bookings.markDiditReconciled.handler(ctx,{...mark,attemptedAt:now-1}),true);
    assert.equal(checked.diditReconciledAt,now,'a replay cannot move the reconciliation clock backwards');
    const late = put('bookings',{verificationProvider:'didit',status:'pending_verification',guestEmail:'late@example.invalid',diditSessionId:'late-session',diditReadGeneration:1,diditReconciledAt:10,pickupTime:'10:00',lineItems:[{start:now-3*86400000,pickupTime:'10:00'}]});
    const lateMark={...mark,bookingId:late._id,sessionId:late.diditSessionId,email:late.guestEmail,stateSnapshot:diditFailureState(late),lateBlocked:true};
    assert.equal(await bookings.setDiditResult.handler(ctx,{bookingId:late._id,sessionId:late.diditSessionId,eventId:lateMark.eventId,eventAt:now,decisionAt:now,status:'verified',providerStatus:'Approved',poaPostcodes:[],reconciliation:true,requireApplied:true,sweepGeneration:replacement.generation,expectedEventId:null,expectedEventAt:null,expectedManualDecisionAt:null,expectedLateBlockedEventId:null,expectedLateBlockedEventAt:null}),false);
    lateMark.eventAt=now;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,lateMark),true,'the exact recorded late decision advances the sweep without approving the rental');
    assert.equal(late.status,'pending_verification');
    late.verificationLateOverrideAt=now;
    assert.equal(await bookings.markDiditReconciled.handler(ctx,lateMark),false,'an override fences the blocked result');
  } finally { Date.now = realNow; }
  console.log('PASS Didit sweep: bounded pages, global fairness, single flight, revalidation and stalled-run recovery.');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const reminders = load('convex/rentalChatReminders.ts');
const notifications = load('convex/adminNotifications.ts');
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => jobs.push({ delay, ref, args }) } };
const originalNow = Date.now;
let now = Date.UTC(2032, 8, 1);
Date.now = () => now;

(async () => {
  try {
    const poison = put('bookings', { status: 'confirmed' });
    const good = put('bookings', { status: 'confirmed' });
    const failedPlan = put('rental_chat_reminder_plans', { bookingId: poison._id, state: 'pending', recoverAt: now, attempts: 0 });
    const goodPlan = put('rental_chat_reminder_plans', { bookingId: good._id, state: 'pending', recoverAt: now, attempts: 0 });
    const originalGet = db.get;
    db.get = async id => { if (id === poison._id) throw new Error('injected booking read failure'); return originalGet(id); };
    for (let attempt = 0; attempt < 3; attempt++) {
      await reminders.recover.handler(ctx, {});
      const run = jobs.splice(0).filter(job => job.ref === 'rentalChatReminders.executePlan');
      for (const job of run) {
        try { await reminders.executePlan.handler(ctx, job.args); } catch (error) { assert.match(error.message, /injected/); }
      }
      if (attempt === 0) assert.equal(goodPlan.state, 'done', 'healthy peer progresses despite poisoned plan');
      now += 30000;
    }
    await reminders.recover.handler(ctx, {});
    assert.equal(failedPlan.state, 'failed', 'poisoned plan becomes actionable after three bounded attempts');
    const failureReports = jobs.filter(job => job.ref === 'rentalChatReminders.reportFailure');
    assert.equal(failureReports.length, 1, 'one terminal report is scheduled');
    assert(!JSON.stringify(failureReports).includes('injected booking read failure'), 'provider details are not exposed in report arguments');
    db.get = originalGet;
    await reminders.executePlan.handler(ctx, { planId: goodPlan._id });
    assert.equal(goodPlan.state, 'done', 'completed plan replay is harmless');
    await reminders.recover.handler(ctx, {});
    assert.equal(jobs.filter(job => job.ref === 'rentalChatReminders.reportFailure').length, 1, 'recovery replay does not schedule another terminal report');
    const delayed = put('bookings', { status: 'confirmed' });
    const delayedPlan = put('rental_chat_reminder_plans', { bookingId: delayed._id, state: 'pending', recoverAt: now, attempts: 0 });
    for (let attempt = 0; attempt < 4; attempt++) {
      await reminders.recover.handler(ctx, {});
      now += 30000;
    }
    assert.equal(delayedPlan.state, 'failed', 'a plan with no worker response is quarantined after bounded retries');
    const delayedReport = jobs.find(job => job.ref === 'rentalChatReminders.reportFailure' && job.args.planId === delayedPlan._id);
    assert(delayedReport, 'quarantine schedules an admin alert');
    await reminders.executePlan.handler(ctx, { planId: delayedPlan._id });
    assert.equal(delayedPlan.state, 'done', 'a delayed already-queued worker can complete a quarantined plan');
    await reminders.reportFailure.handler(ctx, delayedReport.args);
    assert.equal((tables.get('admin_notifications') ?? []).filter(row => row.bookingId === delayed._id).length, 0, 'a resolved plan does not send a stale failure alert');
    await reminders.executePlan.handler(ctx, { planId: delayedPlan._id });
    assert.equal(delayedPlan.state, 'done', 'late worker replay remains harmless');
    assert.equal((tables.get('messages') ?? []).length, 0);
    const incomplete = put('bookings', {
      status: 'confirmed', paidConfirmedAt: now - 60_000, verificationProvider: 'didit', idVerificationSource: 'didit',
      idVerifyStatus: 'verified', idVerifiedAt: now - 60_000, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      lineItems: [{ listingId: 'camera', title: 'Camera', qty: 1, start: Date.UTC(2032, 8, 2), end: Date.UTC(2032, 8, 3), pickupTime: '10:00' }],
    });
    const alerts = () => (tables.get('admin_notifications') ?? []).filter(row => row.bookingId === incomplete._id && row.eventKey.startsWith('rental-chat-reminder-incomplete:'));
    await reminders.scheduleRentalChatReminders(ctx, incomplete);
    const [firstMissing] = alerts();
    assert(firstMissing && await notifications.currentAdminNotification(ctx, firstMissing), "Current missing reminder times remain actionable");
    await db.patch(incomplete._id, { lineItems: [{ ...incomplete.lineItems[0], pickupTime: '11:00' }] });
    await reminders.scheduleRentalChatReminders(ctx, incomplete);
    const [, latestMissing] = alerts();
    assert(latestMissing && await notifications.currentAdminNotification(ctx, latestMissing), "A different missing schedule has its own current alert");
    assert.equal(await notifications.currentAdminNotification(ctx, firstMissing), null, "A new incomplete schedule supersedes the earlier missing-details alert");
    await db.patch(incomplete._id, { lineItems: [{ ...incomplete.lineItems[0], returnTime: '18:00' }] });
    await reminders.scheduleRentalChatReminders(ctx, incomplete);
    assert.equal(await notifications.currentAdminNotification(ctx, latestMissing), null, "Correcting the missing return time retires the last reminder alert");
    assert.equal(alerts().length, 2, "Deduplicated notices remain in alert history");
    console.log('PASS independent failure injection: isolated plan, healthy peer, three retries, terminal alert and replay.');
  } finally { Date.now = originalNow; }
})().catch(error => { console.error(error); process.exitCode = 1; });

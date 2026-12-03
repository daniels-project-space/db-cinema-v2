const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const notifications = load('convex/managerNotifications.ts');

const savedEnv = {
  enabled: process.env.RMV2_OUTBOUND_ENABLED,
  url: process.env.RMV2_WEBHOOK_URL,
  secret: process.env.RMV2_WEBHOOK_SECRET,
};
const savedFetch = global.fetch;
process.env.RMV2_OUTBOUND_ENABLED = 'true';
process.env.RMV2_WEBHOOK_URL = 'https://manager.test/dbcinema/booking-sync';
process.env.RMV2_WEBHOOK_SECRET = 'fixture-secret';

const ctx = {
  db,
  runMutation: async (ref, args) => ref === 'managerNotifications.claim'
    ? notifications.claim.handler(ctx, args)
    : notifications.finish.handler(ctx, args),
  runQuery: async (_ref, args) => notifications.beforeDelivery.handler(ctx, args),
};

function queuedNotification(eventKey) {
  return put('admin_notifications', {
    eventKey,
    kind: 'checkout_failure',
    title: 'Rental sync needs attention',
    body: 'Check the rental sync status',
    createdAt: Date.now(),
    read: false,
    managerStatus: 'queued',
    managerDueAt: 0,
    managerAttempts: 0,
  });
}

async function retryAfterAmbiguousAcceptance(firstFailure) {
  const eventKey = `manager-retry:${firstFailure}`;
  const notice = queuedNotification(eventKey);
  const receivedKeys = new Set();
  const requestBodies = [];
  let requests = 0;
  let insertedEvents = 0;
  global.fetch = async (_url, request) => {
    const body = request.body;
    requestBodies.push(body);
    requests++;
    const payload = JSON.parse(body);
    if (!receivedKeys.has(payload.eventKey)) {
      receivedKeys.add(payload.eventKey);
      insertedEvents++;
    }
    if (requests === 1) return firstFailure();
    return { ok: true, status: 200, json: async () => ({ ok: true, version: 1, eventKey, inserted: false }) };
  };

  await notifications.deliver.handler(ctx, { notificationId: notice._id });
  assert.equal(notice.managerStatus, 'queued', 'ambiguous delivery schedules a bounded retry');
  assert.equal(notice.managerAttempts, 1);
  assert.match(notice.managerLastError, /same event key/);
  await db.patch(notice._id, { managerDueAt: 0 });
  await notifications.deliver.handler(ctx, { notificationId: notice._id });
  assert.equal(notice.managerStatus, 'sent');
  assert.equal(notice.managerAttempts, 2);
  assert.equal(requests, 2);
  assert.equal(insertedEvents, 1, 'receiver idempotency prevents a duplicate notification');
  assert.equal(requestBodies[1], requestBodies[0], 'replay uses the exact saved payload and event key');
}

(async () => {
  await retryAfterAmbiguousAcceptance(() => { throw Error('response lost after receiver accepted event'); });
  await retryAfterAmbiguousAcceptance(() => ({ ok: false, status: 503 }));
  await retryAfterAmbiguousAcceptance(() => ({ ok: true, status: 200, json: async () => ({ ok: true, version: 1, eventKey: 'wrong-event' }) }));

  const exhausted = queuedNotification('manager-retry-exhausted');
  await db.patch(exhausted._id, { managerAttempts: 2 });
  let exhaustedRequests = 0;
  global.fetch = async () => { exhaustedRequests++; return { ok: false, status: 503 }; };
  await notifications.deliver.handler(ctx, { notificationId: exhausted._id });
  assert.equal(exhausted.managerStatus, 'review');
  assert.equal(exhausted.managerAttempts, 3);
  await db.patch(exhausted._id, { managerDueAt: 0 });
  await notifications.deliver.handler(ctx, { notificationId: exhausted._id });
  assert.equal(exhaustedRequests, 1, 'retry exhaustion never sends a fourth request');

  const permanentFailure = queuedNotification('manager-retry-permanent-failure');
  let permanentFailureRequests = 0;
  global.fetch = async () => { permanentFailureRequests++; return { ok: false, status: 401 }; };
  await notifications.deliver.handler(ctx, { notificationId: permanentFailure._id });
  assert.equal(permanentFailure.managerStatus, 'review');
  assert.equal(permanentFailure.managerAttempts, 1);
  await db.patch(permanentFailure._id, { managerDueAt: 0 });
  await notifications.deliver.handler(ctx, { notificationId: permanentFailure._id });
  assert.equal(permanentFailureRequests, 1, 'permanent authorization errors are not retried');

  const stalePayload = JSON.stringify({ version: 1, eventKey: 'manager-stale-lease', kind: 'checkout_failure', title: 'Persisted event', body: 'Persisted details' });
  const stale = put('admin_notifications', {
    eventKey: 'manager-stale-lease', kind: 'checkout_failure', title: 'Persisted event', body: 'Persisted details',
    createdAt: Date.now(), read: false, managerStatus: 'sending', managerDueAt: 0,
    managerAttempts: 1, managerGeneration: 4, managerPayload: stalePayload,
  });
  let recoveredBody;
  global.fetch = async (_url, request) => {
    recoveredBody = request.body;
    return { ok: true, status: 200, json: async () => ({ ok: true, version: 1, eventKey: 'manager-stale-lease', inserted: false }) };
  };
  await notifications.deliver.handler(ctx, { notificationId: stale._id });
  assert.equal(stale.managerStatus, 'sent');
  assert.equal(stale.managerGeneration, 5);
  assert.equal(stale.managerAttempts, 2);
  assert.equal(recoveredBody, stalePayload, 'stale-lease retry preserves its exact payload');
  assert.equal(await notifications.finish.handler(ctx, { notificationId: stale._id, generation: 4, result: 'retry' }), false, 'a stale sender cannot overwrite the recovered receipt');

  const invalidLease = put('admin_notifications', {
    eventKey: 'manager-invalid-lease', kind: 'checkout_failure', title: 'Invalid lease', body: 'Persisted details',
    createdAt: Date.now(), read: false, managerStatus: 'sending', managerDueAt: 0,
    managerAttempts: 1, managerGeneration: 1,
    managerPayload: JSON.stringify({ version: 1, eventKey: 'different-event' }),
  });
  let invalidLeaseCalls = 0;
  global.fetch = async () => { invalidLeaseCalls++; throw Error('invalid lease must not be sent'); };
  await notifications.deliver.handler(ctx, { notificationId: invalidLease._id });
  assert.equal(invalidLease.managerStatus, 'review');
  assert.equal(invalidLease.managerOutcomeUncertain, true);
  assert.equal(invalidLeaseCalls, 0, 'an unverifiable saved payload is never resent');

  const missingPayload = queuedNotification('manager-missing-payload');
  let missingPayloadCalls = 0;
  const missingPayloadCtx = {
    db,
    runMutation: async (ref, args) => ref === 'managerNotifications.claim'
      ? { ...(await notifications.claim.handler(ctx, args)), payload: undefined }
      : notifications.finish.handler(ctx, args),
    runQuery: async () => ({ payload: undefined }),
  };
  global.fetch = async () => { missingPayloadCalls++; throw Error('missing payload must not be sent'); };
  await notifications.deliver.handler(missingPayloadCtx, { notificationId: missingPayload._id });
  assert.equal(missingPayload.managerStatus, 'review');
  assert.equal(missingPayloadCalls, 0, 'a missing outbound payload is not sent');

  console.log('PASS Manager notification delivery retries ambiguous sends idempotently, recovers expired leases, fences stale completions, and rejects unsafe replays.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.fetch = savedFetch;
  for (const [key, value] of [['RMV2_OUTBOUND_ENABLED', savedEnv.enabled], ['RMV2_WEBHOOK_URL', savedEnv.url], ['RMV2_WEBHOOK_SECRET', savedEnv.secret]]) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

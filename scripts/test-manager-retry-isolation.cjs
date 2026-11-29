const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const retry = load('convex/rmv2_webhook.ts').retryDue;
const originalGate = process.env.RMV2_OUTBOUND_ENABLED, originalError = console.error;
const steps = ['bookingStockClaims.reconcile', 'managerNotifications.retryDue', 'managerCheckoutStockPush.push'];
(async () => {
  process.env.RMV2_OUTBOUND_ENABLED = 'true';
  for (const failed of steps) {
    const calls = [], errors = [];
    console.error = message => errors.push(message);
    const context = {
      runAction: async ref => { calls.push(ref); if (ref === failed) throw Error('synthetic failure'); },
      runQuery: async ref => { calls.push(ref); return [{ _id: 'rental' }]; },
    };
    await retry.handler(context, {});
    assert.deepEqual(calls, [...steps, 'rmv2Delivery.due', 'rmv2_webhook.push'], `${failed} must not suppress other recovery work`);
    assert.equal(errors.length, 1, `${failed} remains observable`);
    assert.doesNotMatch(errors[0], /synthetic failure/, 'internal failure details are not exposed in the log');
  }
  process.env.RMV2_OUTBOUND_ENABLED = 'false';
  let calls = 0;
  await retry.handler({ runAction: async () => calls++, runQuery: async () => calls++ }, {});
  assert.equal(calls, 0, 'disabled outbound still prevents all retries');
  console.log('PASS Manager retry isolation: each independent failure is observable without blocking stock heartbeat or rental retries; outbound gate remains closed when disabled.');
})().catch(error => { originalError(error); process.exitCode = 1; }).finally(() => {
  console.error = originalError;
  if (originalGate === undefined) delete process.env.RMV2_OUTBOUND_ENABLED; else process.env.RMV2_OUTBOUND_ENABLED = originalGate;
});

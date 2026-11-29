const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { send } = load('convex/followUp.ts');

(async () => {
  let deliveryCalls = 0;
  const result = await send.handler({
    runQuery: async () => 'accounts:fixture',
    runMutation: async () => ({ allowed: false }),
    runAction: async () => { deliveryCalls++; },
  }, { token: 'verified-session', requestKey: 'abcdef0123456789abcdef10', email: 'renter@example.invalid', summary: 'Requested details' });
  assert.match(result, /can't send another email.*contact form/i);
  assert.doesNotMatch(result, /already sent/i, 'rate limiting does not prove an earlier attempt succeeded');
  assert.equal(deliveryCalls, 0);
  console.log('PASS voice follow-up rate limit gives an honest recovery path.');
})().catch(error => { console.error(error); process.exitCode = 1; });

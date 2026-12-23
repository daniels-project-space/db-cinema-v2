const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { validExchangeHandoverTime, expectedExchangeCustody } = load('convex/lib/activeExchangeHandoverTime.ts');
const now = Date.now(), start = now - 60_000, end = now + 60_000;
const mapping = { exchangeAt: start, lineWindows: [{ newItems: [
  { itemId: 'camera', start, returnAt: end, quantity: 1 },
  { itemId: 'lens', start, returnAt: end - 10_000, quantity: 1 },
] }] };
const proposal = { lineIndex: 0, replacementLineInstanceId: 'replacement', newLine: { qty: 1 }, evidence: [] };
function check(at, evidenceAt = at) {
  proposal.evidence = [{ kind: 'replacement_pickup', lineInstanceId: 'replacement', quantity: 1, occurredAt: evidenceAt }];
  return validExchangeHandoverTime(proposal, mapping, at);
}
assert.equal(check(start), true, 'the agreed time remains valid');
assert.equal(check(now), false, 'a delayed handover would shorten the original item turnaround buffer');
assert.equal(check(start - 1), false, 'early handover is outside reserved stock');
assert.equal(check(now, now - 1), false, 'the website and Manager must record the same observation');
assert.equal(check(now + 1_000), false, 'a future handover cannot be observed');
const originalNow = Date.now;
try {
  Date.now = () => end + 1;
  assert.equal(check(end - 10_000), false, 'the shortest replacement window must still be active');
  assert.equal(check(end), false, 'the turnaround buffer does not extend the rental');
} finally { Date.now = originalNow; }
proposal.evidence = [{ kind: 'replacement_pickup', lineInstanceId: 'replacement', quantity: 2, occurredAt: now }];
assert.equal(validExchangeHandoverTime(proposal, mapping, now), false, 'evidence quantity must match the replacement');
mapping.newItems = [
  { itemId: 'returned', start: start - 60_000, returnAt: start, quantity: 1 },
  { itemId: 'retained', start: start - 60_000, returnAt: end, quantity: 1 },
  { itemId: 'camera', start, returnAt: end, quantity: 1 },
];
assert.deepEqual([...expectedExchangeCustody(mapping, now)], [['retained', 1], ['camera', 1]], 'the physical kit excludes returned stock even during its turnaround buffer');
console.log('PASS active exchange actual handover time and evidence boundaries');

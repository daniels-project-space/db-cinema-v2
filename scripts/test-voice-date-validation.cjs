const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { resolveDate } = load('src/lib/voiceDates.ts');

const today = '2026-01-01';
for (const input of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-01-01extra', 'in thirteen days']) {
  assert.equal(resolveDate(input, today).ok, false, input);
}
for (const [input, expected] of [['2028-02-29', '2028-02-29'], ['2026-03-01T10:00:00Z', '2026-03-01'], ['in three days', '2026-01-04']]) {
  assert.deepEqual(resolveDate(input, today), { ok: true, date: expected });
}
assert.equal(resolveDate('2025-12-31', today).reason, 'past');
console.log('PASS voice date validation rejects invalid or unrecognised dates without inventing a rental date.');

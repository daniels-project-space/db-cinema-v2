const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { combineCashPages } = load('src/lib/adminCashReporting.ts');

const now = Date.UTC(2026, 9, 1, 0, 30);
const page = [
  { bookingAttribution: { date: '2026-10-01', cashPence: 4000, creditPence: 13000 }, creditAttribution: { date: '2026-10-01', pence: 13000 }, timing: { dated: [{ date: '2026-10-01', receivedPence: 5000, refundedPence: 1000, count: 2 }], undated: { receivedPence: 0, refundedPence: 0, count: 0 } } },
  { bookingAttribution: { date: '2026-09-30', cashPence: -2000, creditPence: 2000 }, creditAttribution: { date: '2026-09-30', pence: 2000 }, timing: { dated: [{ date: '2026-09-30', receivedPence: 0, refundedPence: 2000, count: 1 }], undated: { receivedPence: 300, refundedPence: 0, count: 1 } } },
  { timing: null }, { timing: null, irrelevant: true },
];
const result = combineCashPages(page, now, true);
assert.equal(result.months.at(-1).cashPence, 4000);
assert.equal(result.months.at(-2).cashPence, -2000);
assert.equal(result.undated.receivedPence, 300);
assert.equal(result.incompleteBookings, 1);
assert.equal(result.checkedBookings, 3);
assert.equal(result.truncated, false);
assert.equal(combineCashPages(page, now, false).truncated, true);
assert.deepEqual(result.credit, { pence: 15000, undatedPence: 0, incomplete: true }, 'An incomplete booking cannot establish complete credit totals');
assert.deepEqual(combineCashPages(page.slice(0, 2), now, true).credit, { pence: 15000, undatedPence: 0, incomplete: false });
assert.deepEqual(combineCashPages([{ ...page[0], creditAttribution: { date: null, pence: 100 } }], now, true).credit,
  { pence: 0, undatedPence: 100, incomplete: true });
assert.deepEqual(combineCashPages([{ ...page[0], creditAttribution: { date: '2025-01-01', pence: 100 } }], now, true).credit,
  { pence: 0, undatedPence: 0, incomplete: false }, 'Credit outside the displayed window is excluded');
console.log('PASS admin cash reporting preserves transaction months, refunds, gaps and pagination status');

assert.equal(result.attributed.cashPence, 2000);
assert.equal(result.attributed.creditPence, 15000);
assert.equal(result.attributed.incomplete, true);
const allPages = combineCashPages(Array.from({ length: 1002 }, () => page[0]), now, true);
assert.equal(allPages.attributed.cashPence, 4000 * 1002);
assert.equal(allPages.credit.pence, 13000 * 1002);
assert.equal(allPages.attributed.incomplete, false);
assert.equal(combineCashPages([page[0]], now, false).attributed.incomplete, true);
assert.equal(combineCashPages([{ ...page[0], bookingAttribution: { date: null, cashPence: 1, creditPence: 0 } }], now, true).attributed.undatedCount, 1);

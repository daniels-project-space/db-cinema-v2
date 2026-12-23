const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./lib/rentalTestHarness.cjs');

const { buildAdminRentalRefundReview, adminRentalRefundReviewKey, rentalItemRefundHistoryBlocked } = load('src/lib/adminRentalRefundReview.ts');
const ui = fs.readFileSync('src/components/admin/RentalOrderTools.tsx', 'utf8');
const reviewCard = fs.readFileSync('src/components/admin/AdminRentalRefundReview.tsx', 'utf8');
assert.equal(rentalItemRefundHistoryBlocked(false), true, 'unallocated earlier credit blocks item refunds as the server requires');
assert.equal(rentalItemRefundHistoryBlocked(true), false, 'complete item credit history allows item refunds');
assert.match(ui, /selectable:.*!itemRefundHistoryBlocked/, 'item selection respects the server history restriction');

const whole = buildAdminRentalRefundReview({
  settlement: 'card', cardAmount: '', accountCreditAmount: '', remainingRentalCapPence: 12900,
  accountCreditReady: false, reason: 'Rental item unavailable',
});
assert.equal(whole.cardRefundPence, 12900, 'blank whole-rental amount means the full eligible remainder');
assert.equal(whole.totalPence, 12900);
assert.equal(whole.itemTitle, null);

const item = { title: 'Sony FX3 with 24–70mm lens', quantity: 1, maxPence: 8700, creditEligible: true };
const partial = buildAdminRentalRefundReview({ item, settlement: 'card', cardAmount: '34.50', accountCreditAmount: '', remainingRentalCapPence: 12900, accountCreditReady: true, reason: 'Lens was unavailable' });
assert.equal(partial.cardRefundPence, 3450);
assert.equal(partial.accountCreditPence, 0);
assert.equal(partial.remainingAfterPence, 5250);
assert.equal(partial.reason, 'Lens was unavailable', 'item and reason are recorded in separate fields');

const split = buildAdminRentalRefundReview({ item, settlement: 'split', cardAmount: '50.00', accountCreditAmount: '20.00', remainingRentalCapPence: 12900, accountCreditReady: true, reason: 'Customer requested a split settlement' });
assert.equal(split.totalPence, 7000);
assert.equal(split.remainingAfterPence, 1700);
const longReason = 'The production team approved this adjustment. '.repeat(9).slice(0, 400).trim();
assert(longReason.length <= 400 && longReason.length > 390);
const longItemSplit = buildAdminRentalRefundReview({
  item: { ...item, title: 'Sony FX3 full-frame cinema camera with Sony FE 24–70mm zoom lens, compact tripod, batteries, media and travel case' },
  settlement: 'split', cardAmount: '50.00', accountCreditAmount: '20.00', remainingRentalCapPence: 12900,
  accountCreditReady: true, reason: longReason,
});
assert.equal(longItemSplit.reason, longReason, 'a long listing title cannot change or truncate a valid reason');
assert.throws(() => buildAdminRentalRefundReview({ item, settlement: 'card', cardAmount: '34.501', accountCreditAmount: '', remainingRentalCapPence: 12900, accountCreditReady: true, reason: 'Lens was unavailable' }), /pounds and pence/);
assert.throws(() => buildAdminRentalRefundReview({ item, settlement: 'split', cardAmount: '70.00', accountCreditAmount: '20.00', remainingRentalCapPence: 12900, accountCreditReady: true, reason: 'Too much for this item' }), /no more than £87.00/);
assert.throws(() => buildAdminRentalRefundReview({ item, settlement: 'credit', cardAmount: '', accountCreditAmount: '20.00', remainingRentalCapPence: 12900, accountCreditReady: false, reason: 'Credit not ready' }), /unavailable/);
assert.throws(() => buildAdminRentalRefundReview({ item: { ...item, creditEligible: false }, settlement: 'credit', cardAmount: '', accountCreditAmount: '20.00', remainingRentalCapPence: 12900, accountCreditReady: true, reason: 'No verified source' }), /verified/);
assert.throws(() => buildAdminRentalRefundReview({ settlement: 'card', cardAmount: '140.00', accountCreditAmount: '', remainingRentalCapPence: 12900, accountCreditReady: false, reason: 'Over rental cap' }), /no more than £129.00/);
assert.throws(() => buildAdminRentalRefundReview({ settlement: 'card', cardAmount: '', accountCreditAmount: '', remainingRentalCapPence: 0, accountCreditReady: false, reason: 'Nothing left' }), /no refundable rental balance/);
assert.throws(() => buildAdminRentalRefundReview({ settlement: 'card', cardAmount: '', accountCreditAmount: '', remainingRentalCapPence: 1000, accountCreditReady: false, reason: 'No' }), /5 and 400/);

assert.notEqual(adminRentalRefundReviewKey(split, 'snapshot-a', 2), adminRentalRefundReviewKey(split, 'snapshot-b', 2), 'a changed booking snapshot invalidates review');
assert.notEqual(adminRentalRefundReviewKey(split, 'snapshot-a', 2), adminRentalRefundReviewKey(split, 'snapshot-a', 3), 'a concurrent credit grant invalidates review');
const firstReviewGuard = ui.indexOf('if (mode === "refund" && !refundReviewOpen)');
const busyStart = ui.indexOf('setBusy(true);', firstReviewGuard);
const itemCreditWrite = ui.indexOf('grantAccountCredit({', firstReviewGuard);
assert(firstReviewGuard >= 0 && busyStart > firstReviewGuard && itemCreditWrite > firstReviewGuard, 'refund UI opens a display-only review before any provider or credit write');
assert.match(reviewCard, /data-testid="confirm-rental-refund"/);
assert.match(reviewCard, /type="submit"/);
assert.match(ui, /data-testid="stale-rental-refund-review"/);
assert.doesNotMatch(ui, /data-testid="refund-summary-card"/, 'remove the duplicate balance/history card already shown in the payment summary');

console.log('PASS admin refund review: whole-rental and item amounts are bounded, split credit/card totals are itemized, stale snapshots invalidate review, and no payment or credit write occurs before confirmation.');

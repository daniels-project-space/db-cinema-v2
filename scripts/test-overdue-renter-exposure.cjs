const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { assertRenterExposure, renterExposure } = load('convex/lib/rentalExposure.ts');
const { londonStartOfDay } = load('src/lib/cancellationPolicy.ts');

(async () => {
  const now = Date.now(), today = londonStartOfDay(now), day = 86400000;
  const account = put('accounts', { email: 'exposure@example.invalid' });
  const camera = put('listings', { depositAmount: 8000 });
  const lens = put('listings', { depositAmount: 5000 });
  const previous = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'active', lineItems: [{ listingId: camera._id, qty: 1, start: today - 3 * day, end: today - day }] });
  const next = { accountId: account._id, guestEmail: account.email, status: 'pending_payment', lineItems: [{ listingId: lens._id, qty: 1, start: today, end: today }] };
  const window = [{ start: today, end: today }];
  const exposure = await renterExposure({ db }, next, next.lineItems, window);
  assert.equal(exposure.peakPence, 1300000, 'An overdue active rental remains exposed in a scoped current-day window');
  await assert.rejects(assertRenterExposure({ db }, next, next.lineItems, window), /12,000/);
  const own = await renterExposure({ db }, previous, previous.lineItems, window);
  assert.equal(own.peakPence, 800000, 'An active rental being changed retains its own overdue exposure');
  const laterWindow = [{ start: today + day, end: today + day }];
  assert.equal((await renterExposure({ db }, previous, previous.lineItems, laterWindow)).peakPence, 0, 'An overdue rental is not extended beyond the current London day');
  await db.patch(previous._id, { status: 'returned' });
  assert.equal((await renterExposure({ db }, next, next.lineItems, window)).peakPence, 500000, 'A returned rental no longer contributes');
  const originalNow = Date.now;
  try {
    Date.now = () => Date.UTC(2031, 5, 1, 23, 30);
    const londonToday = londonStartOfDay(Date.now());
    const summerBooking = { ...next, lineItems: [{ ...next.lineItems[0], start: londonToday, end: londonToday }] };
    assert.equal((await renterExposure({ db }, summerBooking)).currentPence, 500000, 'London today is current after midnight BST even before UTC midnight');
    await db.patch(previous._id, { status: 'confirmed', lineItems: [{ ...previous.lineItems[0], start: londonToday - day, end: londonToday - day }] });
    assert.equal((await renterExposure({ db }, summerBooking)).peakPence, 500000, 'Yesterday in London is not counted as current after midnight BST');
  } finally { Date.now = originalNow; }
  console.log('PASS scoped exposure includes overdue active equipment and excludes returned rentals.');
})().catch(error => { console.error(error); process.exitCode = 1; });

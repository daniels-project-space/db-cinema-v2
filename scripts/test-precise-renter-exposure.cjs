const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { assertRenterExposure, extensionExposureWindows, paidBookingExposureIssue, renterExposure } = load('convex/lib/rentalExposure.ts');

(async () => {
  const wallDay = Date.UTC(2031, 5, 1);
  const originalNow = Date.now;
  Date.now = () => Date.UTC(2031, 0, 1);
  try {
    const camera = put('listings', { depositAmount: 8000 });
    const lens = put('listings', { depositAmount: 5000 });
    const account = put('accounts', { email: 'precise-exposure@example.invalid' });
    const line = (listing, pickupTime, returnTime, day = wallDay) => ({ listingId: listing._id, qty: 1, start: day, end: day, pickupTime, returnTime });
    const owner = { accountId: account._id, guestEmail: account.email, renterPersonKey: 'a'.repeat(64) };
    const first = put('bookings', { ...owner, status: 'pending_payment', checkoutPaidAt: Date.now(), lineItems: [line(camera, undefined, undefined)], pickupTime: '09:00', returnTime: '11:00' });
    const next = { ...owner, status: 'pending_payment', verificationProvider: 'didit', lineItems: [line(lens, '12:00', '14:00')] };
    assert.equal((await assertRenterExposure({ db }, next)).peakPence, 800000, 'Concurrent same-day checkouts with disjoint signed times are allowed');
    assert.equal(await paidBookingExposureIssue({ db }, next), null, 'Paid verification uses the same exact window');
    next.lineItems = [line(lens, '11:00', '14:00')];
    await assertRenterExposure({ db }, next);
    next.lineItems = [line(lens, '10:59', '14:00')];
    await assert.rejects(assertRenterExposure({ db }, next), /12,000/, 'A one-minute overlap is still capped');
    assert.deepEqual(await paidBookingExposureIssue({ db }, next), { status: 'limit_exceeded', scope: 'person' });

    next.lineItems = [line(lens, '12:00', '14:00')];
    Date.now = () => Date.UTC(2031, 5, 1, 9, 15);
    assert.equal((await renterExposure({ db }, next)).currentPence, 800000, '10:15 London BST falls inside 09:00–11:00');
    Date.now = () => Date.UTC(2031, 0, 1);
    await db.patch(first._id, { returnTime: '11:00', lineItems: [line(camera, undefined, null)] });
    await assert.rejects(assertRenterExposure({ db }, next), /12,000/, 'An explicit unknown clock does not inherit the booking fallback');
    for (const transitionDay of [Date.UTC(2031, 2, 30), Date.UTC(2031, 9, 26)]) {
      await db.patch(first._id, { lineItems: [line(camera, '01:30', '02:30', transitionDay)] });
      next.lineItems = [line(lens, '11:00', '14:00', transitionDay)];
      await assert.rejects(assertRenterExposure({ db }, next), /12,000/, 'London gap and fold clocks reserve the affected civil day');
    }

    await db.patch(first._id, { lineItems: [line(camera, '09:00', '11:00')], status: 'confirmed' });
    next.lineItems = [line(lens, '12:00', '14:00')];
    const ext = put('booking_change_requests', { bookingId: first._id, status: 'approved', approvedReturnTime: '12:01', quoteItems: [{ lineIndex: 0, end: wallDay }] });
    await db.patch(first._id, { activeExtensionId: ext._id });
    await assert.rejects(assertRenterExposure({ db }, next), /12,000/, 'An approved same-day extension is reserved during concurrent checkout');
    await db.patch(ext._id, { approvedReturnTime: '12:00' });
    await assertRenterExposure({ db }, next);
    const extendTo = [line(camera, '09:00', '12:01')];
    const existing = await db.get(first._id);
    const windows = extensionExposureWindows(existing, extendTo, [0]);
    assert.deepEqual(windows, [{ start: Date.UTC(2031, 5, 1, 10), end: Date.UTC(2031, 5, 1, 11, 1), endExclusive: true }], 'Same-day extension approval and settlement check the actual added London hours');
    const other = put('bookings', { ...next, checkoutPaidAt: Date.now() });
    await assert.rejects(assertRenterExposure({ db }, existing, extendTo, windows), /12,000/);
    await db.patch(other._id, { status: 'cancelled' });
    await db.patch(first._id, { activeExtensionId: undefined });

    const swap = put('rental_item_swaps', { bookingId: first._id, status: 'awaiting_payment', changes: [{ action: 'replace', lineIndex: 0, oldLine: existing.lineItems[0], newLine: line(camera, '12:30', '14:00') }] });
    await db.patch(first._id, { activeItemSwapId: swap._id });
    assert.deepEqual(await paidBookingExposureIssue({ db }, next), { status: 'limit_exceeded', scope: 'person' }, 'A concurrent replacement reserves its own clock even when the previous item window is disjoint');
    next.lineItems = [line(lens, '11:00', '12:30')];
    await assertRenterExposure({ db }, next);
    console.log('PASS precise London renter exposure in checkout, paid confirmation, legacy clocks and concurrent changes.');
  } finally { Date.now = originalNow; }
})().catch(error => { console.error(error); process.exitCode = 1; });

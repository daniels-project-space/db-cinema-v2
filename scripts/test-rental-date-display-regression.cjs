const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

// Run with different browser/server time zones. Checkout dates are civil dates,
// and the operations calendar must show the exact stored booking window.
if (!process.env.DBC_DATE_DISPLAY_CHILD) {
  for (const TZ of ['UTC', 'Europe/London', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const result = spawnSync(process.execPath, [__filename], {
      env: { ...process.env, TZ, DBC_DATE_DISPLAY_CHILD: '1' }, encoding: 'utf8',
    });
    if (result.status !== 0) throw Error(`${TZ}: ${result.stderr || result.stdout}`);
  }
  console.log('PASS checkout and operations calendar dates remain exact across four time zones.');
} else {
  const { load } = require('./lib/rentalTestHarness.cjs');
  const { rentalDayMs } = load('src/lib/dates.ts');
  const { checkoutPaymentItems } = load('src/lib/checkoutDraft.ts');
  const { checkoutBasketFingerprint } = load('src/lib/checkoutResume.ts');
  const { calendarMonth } = load('src/lib/rentalCalendar.ts');
  const { rentalDate } = load('src/lib/rentalPresentation.ts');
  const lines = [
    { key: 'camera', listingId: 'camera', title: 'Camera', start: '2026-11-22', end: '2026-11-24', total: 475.59, deposit: 0 },
    { key: 'lens', listingId: 'lens', title: 'Lens', start: '2026-11-22', end: '2026-11-24', total: 72.87, deposit: 0 },
  ];
  const original = JSON.stringify(lines);
  const payment = checkoutPaymentItems(lines, rentalDayMs);
  assert.deepEqual(payment.map(({ start, end }) => [start, end]), [0, 1].map(() => [Date.UTC(2026, 10, 22), Date.UTC(2026, 10, 24)]));
  assert.equal(JSON.stringify(lines), original, 'Checkout cannot mutate the basket dates');
  const fingerprint = checkoutBasketFingerprint(lines);
  assert.notEqual(fingerprint, checkoutBasketFingerprint(lines.map(line => ({ ...line, start: '2026-12-22', end: '2026-12-24' }))), 'A month shift invalidates the original checkout fingerprint');
  const bookings = payment.map((line, index) => ({ _id: `booking-${index}`, status: 'confirmed', lineItems: [{ ...line, qty: 1 }] }));
  const november = calendarMonth(bookings, 2026, 10);
  for (let day = 22; day <= 24; day++) assert.equal(november.get(Date.UTC(2026, 10, day)).length, 2);
  assert.equal(november.has(Date.UTC(2026, 10, 25)), false);
  assert.equal(calendarMonth(bookings, 2026, 11).size, 0, 'November rentals must not appear in December');
  assert.equal(rentalDate(payment[0].start, payment[0].end), '22 Nov – 24 Nov');
}

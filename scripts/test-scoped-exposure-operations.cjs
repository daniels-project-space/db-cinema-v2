const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { renterExposure } = load('convex/lib/rentalExposure.ts');
const { londonStartOfDay } = load('src/lib/cancellationPolicy.ts');

(async () => {
  const day = 86400000;
  const today = londonStartOfDay(Date.now());
  const camera = put('listings', { depositAmount: 3000 });
  const lens = put('listings', { depositAmount: 5000 });
  const light = put('listings', { depositAmount: 2000 });
  const line = (listing, start, end) => ({ listingId: listing._id, qty: 1, start, end });
  async function scenario(name, existingLines) {
    const account = put('accounts', { email: `${name}@example.invalid` });
    const existing = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed', lineItems: existingLines });
    const renter = { accountId: account._id, guestEmail: account.email, status: 'pending_payment', lineItems: [] };
    const exposure = windows => renterExposure({ db }, renter, renter.lineItems, windows);
    return { existing, exposure };
  }
  const upcoming = today + day;
  const window = [{ start: upcoming, end: upcoming }];

  const addition = await scenario('addition', [line(camera, today, today)]);
  const additionRecord = put('rental_additions', { bookingId: addition.existing._id, listingId: lens._id, qty: 1, start: upcoming, end: upcoming, status: 'awaiting_payment' });
  await db.patch(addition.existing._id, { activeAdditionId: additionRecord._id });
  assert.equal((await addition.exposure(window)).peakPence, 500000, 'A pending addition contributes in its own window');
  await db.patch(additionRecord._id, { status: 'refunded' });
  assert.equal((await addition.exposure(window)).peakPence, 0, 'A refunded addition does not contribute');

  const extension = await scenario('extension', [line(camera, today, today)]);
  const extensionRecord = put('rental_extensions', { bookingId: extension.existing._id, status: 'awaiting_payment', quoteItems: [{ lineIndex: 0, end: upcoming }] });
  await db.patch(extension.existing._id, { activeExtensionId: extensionRecord._id });
  assert.equal((await extension.exposure(window)).peakPence, 300000, 'A pending extension contributes in the extended window');
  await db.patch(extensionRecord._id, { status: 'expired' });
  assert.equal((await extension.exposure(window)).peakPence, 0, 'An expired extension does not contribute');

  const original = line(camera, upcoming, upcoming);
  const replacement = line(lens, upcoming, upcoming);
  const pendingSwap = await scenario('pending-swap', [original, line(light, upcoming, upcoming)]);
  const pendingSwapRecord = put('rental_item_swaps', { bookingId: pendingSwap.existing._id, status: 'awaiting_payment', changes: [{ action: 'replace', lineIndex: 0, oldLine: original, newLine: replacement }] });
  await db.patch(pendingSwap.existing._id, { activeItemSwapId: pendingSwapRecord._id });
  assert.equal((await pendingSwap.exposure(window)).peakPence, 700000, 'Pending replacement uses the greater value plus unchanged items');

  const appliedSwap = await scenario('applied-swap', [replacement, line(light, upcoming, upcoming)]);
  const appliedSwapRecord = put('rental_item_swaps', { bookingId: appliedSwap.existing._id, status: 'applied', changes: [{ action: 'replace', lineIndex: 0, oldLine: original, newLine: replacement }] });
  await db.patch(appliedSwap.existing._id, { activeItemSwapId: appliedSwapRecord._id });
  assert.equal((await appliedSwap.exposure(window)).peakPence, 700000, 'An applied swap awaiting stock acknowledgement preserves the larger value');

  const removed = await scenario('removed-swap', [line(light, upcoming, upcoming)]);
  const removedSwap = put('rental_item_swaps', { bookingId: removed.existing._id, status: 'applied', changes: [{ action: 'remove', lineIndex: 0, oldLine: original, newLine: null }] });
  await db.patch(removed.existing._id, { activeItemSwapId: removedSwap._id });
  assert.equal((await removed.exposure(window)).peakPence, 500000, 'An applied removal keeps original exposure until stock acknowledgement');
  assert.equal((await removed.exposure([{ start: upcoming + 2 * day, end: upcoming + 2 * day }])).peakPence, 0, 'Disjoint scoped windows do not count unrelated changes');

  for (const [field, expected] of [['activeAdditionId', /item addition needs review/], ['activeExtensionId', /rental extension needs review/], ['activeItemSwapId', /equipment change needs review/]]) {
    const broken = await scenario(`broken-${field}`, [line(camera, field === 'activeItemSwapId' ? upcoming : today, field === 'activeItemSwapId' ? upcoming : today)]);
    await db.patch(broken.existing._id, { [field]: 'missing-record' });
    await assert.rejects(broken.exposure(window), expected, `${field} cannot silently omit an unknown operation outside the original dates`);
    const unrelated = field === 'activeAdditionId' ? additionRecord : field === 'activeExtensionId' ? extensionRecord : pendingSwapRecord;
    await db.patch(broken.existing._id, { [field]: unrelated._id });
    await assert.rejects(broken.exposure(window), expected, `${field} cannot use another booking's operation`);
  }

  console.log('PASS scoped exposure covers additions, extensions and swaps.');
})().catch(error => { console.error(error); process.exitCode = 1; });

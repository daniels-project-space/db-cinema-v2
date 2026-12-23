const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { historicalHandoverClocks } = load('convex/lib/historicalHandoverClocks.ts');
const { renterSafeMessage } = load('convex/lib/renterMessageDisclosure.ts');

(async () => {
  const booking = 'historical-audit-booking';
  const other = 'historical-audit-other';
  const messages = [{ sender: 'bot', text: 'Your pickup was at 9am.' }];
  const line = (pickupTime, returnTime) => ({ pickupTime, returnTime });
  put('rental_schedule_audits', { bookingId: other, createdAt: 999, previous: [line('07:00', null)], next: [] });
  put('rental_schedule_audits', { bookingId: booking, createdAt: 1, previous: [line('08:00', null)], next: [] });
  for (let n = 2; n <= 11; n++) put('rental_schedule_audits', {
    bookingId: booking, createdAt: n, previous: [line(n === 10 ? '09:00' : '10:00', '18:00')], next: [line('11:00', 'not a clock')],
  });
  const clocks = await historicalHandoverClocks({ db }, booking, messages);
  assert(clocks.includes('09:00') && clocks.includes('10:00') && clocks.includes('18:00'));
  assert(!clocks.includes('07:00'), 'another booking cannot supply history');
  assert(!clocks.includes('08:00'), 'the scan is explicitly bounded to the two newest audits');
  assert(!clocks.includes('not a clock'));
  assert.deepEqual(await historicalHandoverClocks({ db }, booking, [{ sender: 'renter', text: 'Pickup at 9am?' }]), [], 'renter text does not need history projection');
  assert.deepEqual(await historicalHandoverClocks({ db }, booking, [{ sender: 'bot', text: 'Your refund is being processed.' }]), [], 'unrelated bot messages do not fetch historical clocks');
  assert.deepEqual(await historicalHandoverClocks({ db }, null, messages), [], 'missing owned booking does not fetch another booking history');
  assert.deepEqual(await historicalHandoverClocks({ db }, 'no-audits', messages), [], 'missing evidence is not fabricated');
  const legacy = { sender: 'bot', text: 'Your pickup was at 9am.' };
  assert.match(renterSafeMessage(legacy, { lineItems: [{ pickupTime: '10:00' }] }, false, false, ['09:00']).text, /check this rental/i);
  assert.equal(renterSafeMessage(legacy, { lineItems: [{ pickupTime: '10:00' }] }, true, false, ['09:00']).text, legacy.text, 'cleared renter retains the existing legacy message');
  assert.equal(renterSafeMessage({ sender: 'owner', text: legacy.text }, { lineItems: [{ pickupTime: '10:00' }] }, false, false, ['09:00']).text, legacy.text, 'owner-authored history is not changed');
  const manyClocks = Array.from({ length: 200 }, (_, minute) => line(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, null));
  put('rental_schedule_audits', { bookingId: 'clock-cap-booking', createdAt: 1, previous: manyClocks, next: [] });
  assert.equal((await historicalHandoverClocks({ db }, 'clock-cap-booking', messages)).length, 128, 'clock processing has a separate bound');

  // Exercise the real renter readers and directory projection, not only the
  // lookup. Stored messages and the authorized admin view remain unchanged.
  const now = Date.now();
  const account = put('accounts', { _id: 'audit-owner', email: 'audit@example.invalid', normalizedEmail: 'audit@example.invalid', emailVerifiedAt: now });
  const foreign = put('accounts', { _id: 'audit-foreign', email: 'foreign@example.invalid' });
  put('sessions', { token: 'audit-token', accountId: account._id, expiresAt: now + 600000 });
  put('sessions', { token: 'audit-foreign-token', accountId: foreign._id, expiresAt: now + 600000 });
  const listing = put('listings', { title: 'Camera' });
  const rental = put('bookings', { _id: 'audit-rental', accountId: account._id, guestEmail: account.email, status: 'pending_payment', fulfilment: 'pickup', total: 100,
    lineItems: [{ listingId: listing._id, title: 'Camera', qty: 1, start: now + 86400000, end: now + 172800000, pickupTime: '10:00', returnTime: '18:00' }] });
  const text = 'Your pickup was at 9am.';
  const bot = put('messages', { accountId: account._id, bookingId: rental._id, sender: 'bot', text, at: now - 100 });
  const human = put('messages', { accountId: account._id, bookingId: rental._id, sender: 'renter', text, at: now - 200 });
  put('chat_threads', { accountId: account._id, bookingId: rental._id, lastMessage: text, lastSender: 'bot', updatedAt: now });
  put('rental_schedule_audits', { bookingId: rental._id, createdAt: now - 1000, operationId: 'private-audit-sentinel', actorDigest: 'private-actor-sentinel', previous: [line('09:00', '18:00')], next: [line('10:00', '18:00')] });
  const chat = load('convex/chat.ts');
  const rentalChat = load('convex/rentalChat.ts');
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  process.env.ADMIN_TOKEN = 'audit-admin';
  const floating = await chat.myThread.handler(ctx, { token: 'audit-token', bookingId: rental._id });
  const page = await rentalChat.messages.handler(ctx, { token: 'audit-token', bookingId: rental._id, paginationOpts: { numItems: 20, cursor: null } });
  for (const rows of [floating, page.page]) {
    assert.doesNotMatch(rows.find(row => row._id === bot._id).text, /9am/i, 'previous audited clock is withheld from an uncleared renter');
    assert.equal(rows.find(row => row._id === human._id).text, text, 'renter-authored text remains unchanged');
    assert.doesNotMatch(JSON.stringify(rows), /private-audit-sentinel|private-actor-sentinel/, 'audit records are never returned to the renter');
  }
  const modelContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: rental._id });
  assert.doesNotMatch(modelContext.messages.find(row => row._id === bot._id).text, /9am/i, 'previous audited clock is not sent back into model history');
  assert.equal(modelContext.messages.find(row => row._id === human._id).text, text, 'the renter\'s own message remains available to the model');
  assert.doesNotMatch(JSON.stringify(modelContext), /private-audit-sentinel|private-actor-sentinel/, 'model context never receives audit records');
  const directory = await rentalChat.mine.handler(ctx, { token: 'audit-token' });
  assert.doesNotMatch(directory.find(row => row._id === rental._id).lastMessage, /9am/i, 'directory preview uses the same history protection');
  assert.doesNotMatch(JSON.stringify(directory), /private-audit-sentinel|private-actor-sentinel/, 'directory never returns audit records');
  assert.equal(bot.text, text, 'stored history is never modified');
  const admin = await rentalChat.messages.handler(ctx, { token: 'audit-admin', bookingId: rental._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(admin.page.find(row => row._id === bot._id).text, text, 'admin retains original history');
  await assert.rejects(() => rentalChat.messages.handler(ctx, { token: 'audit-foreign-token', bookingId: rental._id, paginationOpts: { numItems: 20, cursor: null } }), /not available|access|rental/i, 'another account cannot read the rental');

  // The legacy directory can return 200 rentals. Even worst-case audit rows
  // must not be read once per card just to render a short preview.
  const many = put('accounts', { _id: 'audit-many', email: 'many@example.invalid', normalizedEmail: 'many@example.invalid', emailVerifiedAt: now });
  put('sessions', { token: 'audit-many-token', accountId: many._id, expiresAt: now + 600000 });
  const largeLines = Array(1000).fill(line('09:00', '18:00'));
  for (let i = 0; i < 200; i++) {
    const rentalId = `bookings-audit-many-${i}`;
    const preview = i % 2 ? 'Your refund is being processed.' : 'Your pickup was at 9am.';
    put('bookings', { _id: rentalId, accountId: many._id, guestEmail: many.email, status: 'pending_payment', fulfilment: 'pickup', total: 100,
      lineItems: [{ listingId: listing._id, title: 'Camera', qty: 1, start: now + 86400000, end: now + 172800000, pickupTime: '10:00', returnTime: '18:00' }] });
    put('messages', { accountId: many._id, bookingId: rentalId, sender: 'bot', text: preview, at: now - 100 });
    put('chat_threads', { accountId: many._id, bookingId: rentalId, lastMessage: preview, lastSender: 'bot', updatedAt: now });
    put('rental_schedule_audits', { bookingId: rentalId, createdAt: now, previous: largeLines, next: largeLines });
  }
  let auditReads = 0;
  const countedDb = { ...db, query(table) { if (table === 'rental_schedule_audits') auditReads++; return db.query(table); } };
  const manyRows = await rentalChat.mine.handler({ ...ctx, db: countedDb }, { token: 'audit-many-token' });
  assert.equal(manyRows.length, 200);
  assert.equal(auditReads, 0, 'directory previews never read audit rows per rental');
  assert.match(manyRows.find(row => row._id === 'bookings-audit-many-0').lastMessage, /check this rental/i);
  assert.equal(manyRows.find(row => row._id === 'bookings-audit-many-1').lastMessage, 'Your refund is being processed.', 'unrelated bot preview remains readable');
  console.log('PASS bounded booking-scoped historical schedule evidence');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { acknowledgeOwnerNotifications } = load('convex/lib/adminPush.ts');
const { acknowledgeConversationBatch } = load('convex/adminNotifications.ts');

const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
const account = put('accounts', { email: 'notification-test@example.invalid' });
const otherAccount = put('accounts', { email: 'other@example.invalid' });
const booking = put('bookings', {});
const otherBooking = put('bookings', {});
const add = (kind, createdAt, accountId = account._id, bookingId = booking._id) => put('admin_notifications', {
  eventKey: `test-${kind}-${Math.random()}`, kind, accountId, bookingId, title: 'Test', body: 'Test', createdAt, read: false,
});

(async () => {
  const messages = Array.from({ length: 125 }, (_, index) => add('renter_message', index));
  const human = add('human_request', 25);
  const resumed = add('gaffer_resumed', 26);
  const verification = add('verification_failure', 27);
  const identity = add('identity_match', 28);
  const payment = add('booking_paid', 29);
  const emailFailure = add('email_failure', 29);
  const reminderFailure = add('reminder_failure', 29);
  const membershipFailure = add('membership_checkout_failure', 29);
  const future = add('renter_message', 200);
  const other = add('renter_message', 20, otherAccount._id);
  const otherRental = add('renter_message', 20, account._id, otherBooking._id);
  await acknowledgeOwnerNotifications(ctx, account._id, booking._id, 150);
  assert.equal(messages.filter(row => row.read).length, 100);
  assert.equal(human.read, true);
  assert.equal(resumed.read, true);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0][1], 'adminNotifications.acknowledgeConversationBatch');
  await acknowledgeConversationBatch.handler(ctx, scheduled[0][2]);
  assert(messages.every(row => row.read));
  for (const row of [verification, identity, payment, emailFailure, reminderFailure, membershipFailure, future, other, otherRental]) assert.equal(row.read, false);
  assert.equal(scheduled.length, 1);
  await acknowledgeOwnerNotifications(ctx, account._id, booking._id, 150);
  assert.equal(scheduled.length, 1);
  const answer = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'bot', at: 1000, _creationTime: 1000 });
  const laterAnswer = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'bot', at: 1001, _creationTime: 1001 });
  const handled = put('admin_notifications', { eventKey: `gaffer-handled:${answer._id}`, kind: 'gaffer_handled', accountId: account._id, bookingId: booking._id, title: 'Handled', body: 'Test', createdAt: 2000, read: false });
  const handoff = put('admin_notifications', { eventKey: `human-handoff:${answer._id}`, kind: 'human_request', accountId: account._id, bookingId: booking._id, title: 'Handoff', body: 'Test', createdAt: 2000, read: false });
  const laterHandoff = put('admin_notifications', { eventKey: `human-handoff:${laterAnswer._id}`, kind: 'human_request', accountId: account._id, bookingId: booking._id, title: 'Later handoff', body: 'Test', createdAt: 2000, read: false });
  await acknowledgeOwnerNotifications(ctx, account._id, booking._id, answer.at, { at: answer.at, creationTime: answer._creationTime });
  assert.equal(handled.read, true, 'A delayed summary is cleared when its answer is read');
  assert.equal(handoff.read, true, 'A handoff created after its message is cleared when that message is read');
  assert.equal(laterHandoff.read, false, 'A later handoff remains unread');
  console.log('PASS conversation read preserves verification, identity, payment, future and unrelated alerts; bounded continuation clears older messages.');
})().catch(error => { console.error(error); process.exitCode = 1; });

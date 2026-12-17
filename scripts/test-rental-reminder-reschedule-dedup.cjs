const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const reminders = load('convex/rentalChatReminders.ts');
const { londonRentalInstant } = load('shared/rentalWindow.ts');
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => jobs.push({ delay, ref, args }) } };
const day = Date.UTC(2031, 5, 1), pickup = londonRentalInstant(day, '10:00');
const originalNow = Date.now;
let clock = pickup - 86400000;
Date.now = () => clock;
const account = put('accounts', { email: 'reminder@example.invalid', emailVerifiedAt: 1 });
const makeBooking = (id, status = 'confirmed') => put('bookings', {
  _id: id, accountId: account._id, status, ...(status === 'active' ? { pickedUpAt: pickup } : {}),
  paidConfirmedAt: clock, verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: clock,
  verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  lineItems: [{ listingId: 'camera', title: 'Camera', qty: 1, start: day, end: day + 86400000, pickupTime: '10:00', returnTime: '18:00' }],
});
const rows = booking => (tables.get('rental_chat_reminders') ?? []).filter(row => row.bookingId === booking._id);
const messages = booking => (tables.get('messages') ?? []).filter(message => message.bookingId === booking._id);
(async () => { try {
  const booking = makeBooking('pickup-reschedule');
  await reminders.scheduleRentalChatReminders(ctx, booking);
  const original = rows(booking).find(row => row.kind === 'pickup');
  clock = original.dueAt;
  await reminders.deliver.handler(ctx, { reminderId: original._id });
  assert.equal(messages(booking).length, 1);
  await db.patch(booking._id, { lineItems: [{ ...booking.lineItems[0], returnTime: '19:00', title: 'Renamed camera' }] });
  await reminders.scheduleRentalChatReminders(ctx, booking);
  const changed = rows(booking).find(row => row.kind === 'pickup' && row._id !== original._id);
  await reminders.deliver.handler(ctx, { reminderId: changed._id });
  assert.equal(changed.state, 'suppressed', 'a return-only change cannot repeat a sent pickup');
  assert.equal(messages(booking).length, 1);
  await db.patch(booking._id, { lineItems: [{ ...booking.lineItems[0], qty: 2 }] });
  await reminders.scheduleRentalChatReminders(ctx, booking);
  const additional = rows(booking).find(row => row.kind === 'pickup' && row._id !== original._id && row._id !== changed._id);
  await reminders.deliver.handler(ctx, { reminderId: additional._id });
  assert.equal(messages(booking).length, 2);
  assert.match(messages(booking)[1].text, /Items: 1× Renamed camera\./, 'only the additional quantity is sent');
  const newOwner = put('accounts', { email: 'other@example.invalid', emailVerifiedAt: 1 });
  await db.patch(booking._id, { accountId: newOwner._id, lineItems: [{ ...booking.lineItems[0], returnTime: '20:00' }] });
  await reminders.scheduleRentalChatReminders(ctx, booking);
  const transferred = rows(booking).filter(row => row.kind === 'pickup').at(-1);
  await reminders.deliver.handler(ctx, { reminderId: transferred._id });
  assert.equal(messages(booking).at(-1).accountId, newOwner._id, 'a prior owner’s reminder cannot suppress the new owner’s notice');
  assert.match(messages(booking).at(-1).text, /Items: 2× Renamed camera\./);

  clock = pickup - 86400000;
  const returning = makeBooking('return-reschedule', 'active');
  await reminders.scheduleRentalChatReminders(ctx, returning);
  const returnRow = rows(returning).find(row => row.kind === 'return');
  clock = returnRow.dueAt;
  await reminders.deliver.handler(ctx, { reminderId: returnRow._id });
  await db.patch(returning._id, { lineItems: [{ ...returning.lineItems[0], pickupTime: '11:00' }] });
  await reminders.scheduleRentalChatReminders(ctx, returning);
  const returnChanged = rows(returning).find(row => row.kind === 'return' && row._id !== returnRow._id);
  await reminders.deliver.handler(ctx, { reminderId: returnChanged._id });
  assert.equal(returnChanged.state, 'suppressed', 'a pickup-only change cannot repeat a sent return');
  assert.equal(messages(returning).length, 1);
  clock = pickup - 86400000;
  const active = makeBooking('halfway-new-owner', 'active');
  await reminders.scheduleRentalChatReminders(ctx, active);
  const initialCheckin = rows(active).find(row => row.kind === 'halfway');
  clock = initialCheckin.dueAt;
  await reminders.deliver.handler(ctx, { reminderId: initialCheckin._id });
  assert.equal(messages(active).at(-1)?.accountId, account._id);
  await db.patch(active._id, { accountId: newOwner._id, lineItems: [{ ...active.lineItems[0], end: day + 2 * 86400000 }] });
  await reminders.scheduleRentalChatReminders(ctx, active);
  const updatedCheckin = rows(active).find(row => row.kind === 'halfway' && row.state === 'scheduled');
  clock = updatedCheckin.dueAt;
  await reminders.deliver.handler(ctx, { reminderId: updatedCheckin._id });
  assert.equal(updatedCheckin.state, 'sent', 'A former renter’s check-in cannot suppress a newly scheduled check-in for a replacement renter');
  assert.equal(messages(active).at(-1)?.accountId, newOwner._id);
  await reminders.deliver.handler(ctx, { reminderId: updatedCheckin._id });
  assert.equal(messages(active).length, 2, 'The same current-renter check-in still has at-most-once delivery');
  for (const kind of ['pickup','halfway','return']) {
    clock = pickup - 86400000;
    const sameSchedule=makeBooking(`same-schedule-new-owner-${kind}`,kind==='pickup'?'confirmed':'active');
    await reminders.scheduleRentalChatReminders(ctx,sameSchedule);
    const event=rows(sameSchedule).find(row=>row.kind===kind);
    clock=event.dueAt;
    await reminders.deliver.handler(ctx,{reminderId:event._id});
    assert.equal(messages(sameSchedule).at(-1)?.accountId,account._id);
    await db.patch(sameSchedule._id,{accountId:newOwner._id});
    await reminders.scheduleRentalChatReminders(ctx,sameSchedule);
    assert.equal(event.state,'scheduled',`An unchanged ${kind} re-arms within grace for the verified new owner`);
    await reminders.deliver.handler(ctx,{reminderId:event._id});
    assert.equal(messages(sameSchedule).at(-1)?.accountId,newOwner._id);
    await reminders.scheduleRentalChatReminders(ctx,sameSchedule);
    await reminders.deliver.handler(ctx,{reminderId:event._id});
    assert.equal(messages(sameSchedule).length,2,`Replay retains one ${kind} send per current owner`);
    await db.patch(sameSchedule._id,{accountId:account._id});
    await reminders.scheduleRentalChatReminders(ctx,sameSchedule);
    await reminders.deliver.handler(ctx,{reminderId:event._id});
    assert.equal(messages(sameSchedule).length,2,`Restoring the original owner does not repeat their ${kind} reminder`);
  }
  console.log('PASS reminder rescheduling: no duplicate, including renamed items; new quantities still receive a notice.');
} finally { Date.now = originalNow; } })().catch(error => { console.error(error); process.exitCode = 1; });

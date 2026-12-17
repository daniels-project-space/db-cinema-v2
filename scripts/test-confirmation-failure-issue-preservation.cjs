const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const bookings = harness.load('convex/bookings.ts');
const schema = harness.load('convex/schema.ts').default;
const context = { db: harness.db, scheduler: { runAfter: async () => {} } };

async function main() {
  const issueValidator = schema.tables.bookings.validator.fields.verificationConfirmationIssue;
  assert.ok(issueValidator.members.some(member => member.value === 'rental_window_expired'), 'The booking schema accepts the late-verification issue recorded by confirmation');
  for (const original of [undefined, 'provider_confirmation_failed', 'inventory_unavailable', 'manager_capacity_conflict', 'credit_reconciliation', 'rental_window_expired']) {
    const booking = harness.put('bookings', { status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: Date.now()-1000, checkoutPaidAt: Date.now()-2000, verificationChecks: {identity:'approved',selfie:'approved',address:'approved'}, guestEmail: 'fixture@example.invalid', verificationConfirmationIssue: original });
    assert.equal(await bookings.markVerificationConfirmationFailure.handler(context, { bookingId: booking._id }), true);
    assert.equal(booking.verificationConfirmationIssue, original ?? 'provider_confirmation_failed');
    assert.equal(Number.isSafeInteger(booking.verificationConfirmationRetryAvailableAt), (original ?? 'provider_confirmation_failed') === 'provider_confirmation_failed', 'only an exhausted provider confirmation failure exposes admin retry');
    const notification = harness.tables.get('admin_notifications').find(row => row.bookingId === booking._id);
    assert.ok(notification);
    if (original === 'inventory_unavailable' || original === 'manager_capacity_conflict') assert.match(notification.title, /availability/);
    await bookings.markVerificationConfirmationFailure.handler(context, { bookingId: booking._id });
    assert.equal(harness.tables.get('admin_notifications').filter(row => row.bookingId === booking._id).length, 1);
  }
  const unapproved = harness.put('bookings', { status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'review', verificationConfirmationIssue: 'manager_capacity_conflict' });
  assert.equal(await bookings.markVerificationConfirmationFailure.handler(context, { bookingId: unapproved._id }), false);
  assert.equal(unapproved.verificationConfirmationIssue, 'manager_capacity_conflict');
  console.log('PASS confirmation failure preserves actionable causes and deduplicates alerts');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

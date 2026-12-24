const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const access = harness.load('convex/adminAccountSessionV2.ts');
let ready = false, allowed = false;
harness.setMock('./adminAccountSessionV2', {
  ...access,
  adminSessionMigrationReady: () => ready,
  assertCustomerReadSession: async (_ctx, token) => {
    if (!allowed || token !== 'scoped-fixture') throw Error('unauthorized session');
  },
});
const chat = harness.load('convex/rentalChat.ts');
const ctx = { db: harness.db };
const account = harness.put('accounts', { email: 'Fixture@Example.invalid', normalizedEmail: 'fixture@example.invalid', emailVerifiedAt: 1 });
const migration = harness.put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
const booking = harness.put('bookings', { accountId: account._id });
const legacy = 'synthetic-legacy-admin-token';
process.env.ADMIN_TOKEN = legacy;
(async () => {
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  delete process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2;
  assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), { authorized: true, email: 'fixture@example.invalid' });
  assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: 'wrong', bookingId: booking._id }), { authorized: false, email: null });
  for (const patch of [
    { emailVerificationRequired: true, emailVerifiedAt: 1 },
    { emailVerificationRequired: false, emailVerifiedAt: Date.now() + 60_000 },
    { emailVerificationRequired: false, emailVerifiedAt: -1 },
    { emailVerificationRequired: false, emailVerifiedAt: NaN },
  ]) {
    await harness.db.patch(account._id, patch);
    assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), { authorized: true, email: null });
  }
  await harness.db.patch(account._id, { emailVerificationRequired: false, emailVerifiedAt: 1 });
  const duplicate = harness.put('accounts', { email: 'fixture@example.invalid', normalizedEmail: 'fixture@example.invalid', emailVerifiedAt: 1 });
  assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), { authorized: true, email: null });
  await harness.db.delete(duplicate._id);
  await harness.db.patch(migration._id, { complete: false });
  assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), { authorized: true, email: null });
  await harness.db.patch(migration._id, { complete: true });
  for (const flag of ['ADMIN_SESSION_CUSTOMER_READ_V2', 'ADMIN_SESSION_CUSTOMER_WRITE_V2']) {
    process.env[flag] = 'enabled';
    ready = false;
    await assert.rejects(chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), /migration is not ready/);
    ready = true;
    await assert.rejects(chat.adminRenterIdentity.handler(ctx, { token: legacy, bookingId: booking._id }), /unauthorized session/);
    allowed = true;
    assert.deepEqual(await chat.adminRenterIdentity.handler(ctx, { token: 'scoped-fixture', bookingId: booking._id }), { authorized: true, email: 'fixture@example.invalid' });
    allowed = false;
    await assert.rejects(chat.adminRenterIdentity.handler(ctx, { token: 'scoped-fixture', bookingId: booking._id }), /unauthorized session/);
    delete process.env[flag];
  }
  console.log('PASS renter identity read: legacy mode, migration gate, scoped access and revocation');
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const { reconcileReleasedCredit, availableCreditRows } = h.load('convex/lib/checkoutCredit.ts');
const ctx = { db: h.db, scheduler: { runAfter: async () => {} } };

function fixture(label) {
  const account = h.put('accounts', { email: `${label}@example.invalid` });
  const source = h.put('credits', { accountId: account._id, kind: 'earned', currency: 'GBP',
    amount: 10, remaining: 10, revokedPendingPence: 500, status: 'active',
    createdAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 });
  return { account, source };
}

(async () => {
  for (const [reservedPence, expectedRemaining, expectedFrozen] of [[500, 5, 0], [800, 8, 300], [1000, 10, 500]]) {
    const { account, source } = fixture(`exact-${reservedPence}`);
    const operation = h.put('rental_credit_reservations', { accountId: account._id, bookingId: 'booking-fixture',
      operationType: 'delivery', operationId: 'quote-fixture', state: 'reserved', amountPence: reservedPence,
      allocations: [{ creditId: source._id, amountPence: reservedPence, kind: 'earned' }], createdAt: Date.now(), updatedAt: Date.now() });
    const released = { accountId: account._id, creditAllocations: [{ creditId: source._id, amount: 1, kind: 'earned' }] };
    await reconcileReleasedCredit(ctx, released);
    assert.equal(source.remaining, expectedRemaining);
    assert.equal(source.revokedPendingPence, expectedFrozen);
    assert.equal((await availableCreditRows(ctx, account._id))[0].availablePence, Math.max(0, 500 - reservedPence));
    await h.db.patch(operation._id, { state: 'released' });
    await reconcileReleasedCredit(ctx, { accountId: account._id, creditAllocations: [{ creditId: source._id, amount: reservedPence / 100, kind: 'earned' }] });
    assert.equal(source.remaining, 5, 'unused revoked funds are removed after the final reservation releases');
    assert.equal(source.revokedPendingPence, 0);
  }
  const { account, source } = fixture('legacy');
  const other = h.put('credits', { accountId: account._id, kind: 'earned', currency: 'GBP', amount: 10, remaining: 10,
    revokedPendingPence: 500, status: 'active', createdAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 });
  const pending = h.put('bookings', { accountId: account._id, guestEmail: account.email, status: 'pending_payment', creditApplied: 6 });
  const released = { accountId: account._id, creditApplied: 1 };
  await reconcileReleasedCredit(ctx, released);
  assert.equal(source.revokedPendingPence + other.revokedPendingPence, 600, 'legacy credit is protected once across sources');
  await h.db.patch(pending._id, { status: 'cancelled' });
  await reconcileReleasedCredit(ctx, { accountId: account._id, creditApplied: 6 });
  assert.equal(source.revokedPendingPence + other.revokedPendingPence, 0, 'legacy release clears all unprotected frozen sources');
  assert.equal(source.remaining + other.remaining, 10);
  console.log('PASS frozen credit release: exact allocations, mixed balances, legacy reservations and replay.');
})().catch(error => { console.error(error); process.exitCode = 1; });

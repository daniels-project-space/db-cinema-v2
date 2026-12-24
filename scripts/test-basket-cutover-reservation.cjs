const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const snapshots = load('convex/guestBasketSnapshot.ts');
const accounts = load('convex/accountBasketSnapshot.ts');

(async () => {
  const savedFlag = process.env.GUEST_BASKET_CHECKOUT_ENABLED;
  const savedAccountEnabled = process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED;
  const savedAccountSecret = process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET;
  const scheduled = [];
  const ctx = { db, scheduler: { runAfter: async (...args) => { scheduled.push(args); } } };
  const capability = 'f'.repeat(64);
  try {
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    const empty = await snapshots.initialize.handler(ctx, { capability });
    const line = { key: 'camera', listingId: 'camera', start: '2030-01-01', end: '2030-01-02', pickupTime: '10:00', returnTime: '10:00' };
    const basket = await snapshots.execute.handler(ctx, { capability, expectedRevision: empty.revision, requestId: 'cutover-command-001', command: { type: 'add', line } });
    const args = { capability, expectedRevision: basket.revision, fingerprint: basket.fingerprint, leaseId: 'cutover-reservation-001', checkout: { items: [{ listingId: 'camera', start: Date.parse('2030-01-01T00:00:00Z'), end: Date.parse('2030-01-02T00:00:00Z'), qty: 1, pickupTime: '10:00', returnTime: '10:00' }], expectedTotalDue: 10 }, authoritativeTotalPence: 1000 };
    await assert.rejects(() => snapshots.reserveValidatedCheckout.handler(ctx, args), /basket checkout is unavailable/i, 'a stale action must not create a lease after cutover is disabled');
    assert.equal(scheduled.length, 0, 'a rejected reservation must schedule no cleanup');
    process.env.GUEST_BASKET_CHECKOUT_ENABLED = 'true';
    const existing = await snapshots.reserveValidatedCheckout.handler(ctx, args);
    assert.equal(existing.generation, 1);
    assert.equal(scheduled.length, 1);
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    assert.deepEqual(await snapshots.reserveValidatedCheckout.handler(ctx, args), existing, 'the identical existing lease remains readable for recovery');
    await assert.rejects(() => snapshots.reserveValidatedCheckout.handler(ctx, { ...args, leaseId: 'another-reservation-001' }), /checkout is in progress/i);
    assert.equal(scheduled.length, 1, 'a replay or competing request must not schedule another cleanup');
    const guestRow = tables.get('guest_basket_snapshots').find(row => row.checkoutLease?.id === args.leaseId);
    assert.deepEqual(await snapshots.releaseUnboundLease.handler(ctx, { snapshotId: guestRow._id, leaseId: args.leaseId, generation: existing.generation }), { released: true });
    await assert.rejects(() => snapshots.reserveValidatedCheckout.handler(ctx, args), /basket checkout is unavailable/i, 'a released lease cannot be recreated while disabled');
    assert.equal(scheduled.length, 1);

    process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED = 'true';
    process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET = 'x'.repeat(32);
    const account = put('accounts', { email: 'cutover@example.invalid' });
    put('sessions', { accountId: account._id, token: 'cutover-account-token', expiresAt: Date.now() + 60000 });
    const initialAccount = await accounts.read.handler(ctx, { token: 'cutover-account-token' });
    const accountBasket = await accounts.execute.handler(ctx, { token: 'cutover-account-token', expectedRevision: initialAccount.revision, requestId: 'account-cutover-command', command: { type: 'add', line } });
    const accountArgs = { ...args, token: 'cutover-account-token', expectedRevision: accountBasket.revision, fingerprint: accountBasket.fingerprint, leaseId: 'account-cutover-lease-001' };
    delete accountArgs.capability;
    await assert.rejects(() => accounts.reserveCheckout.handler(ctx, accountArgs), /basket checkout is unavailable/i, 'account entry must use the same new-lease fence');
    assert.equal(scheduled.length, 1);
    process.env.GUEST_BASKET_CHECKOUT_ENABLED = 'true';
    const accountReservation = await accounts.reserveCheckout.handler(ctx, accountArgs);
    delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    assert.deepEqual(await accounts.reserveCheckout.handler(ctx, accountArgs), accountReservation, 'the existing account reservation can be replayed after disable');
    await assert.rejects(() => accounts.reserveCheckout.handler(ctx, { ...accountArgs, token: 'invalid' }), /unavailable/i, 'recovery does not bypass account authentication');
    assert.equal(scheduled.length, 2);
    console.log('PASS guest and account basket cutover: no new lease after disabling; exact existing lease replay preserved.');
  } finally {
    if (savedFlag === undefined) delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
    else process.env.GUEST_BASKET_CHECKOUT_ENABLED = savedFlag;
    if (savedAccountEnabled === undefined) delete process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED;
    else process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED = savedAccountEnabled;
    if (savedAccountSecret === undefined) delete process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET;
    else process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET = savedAccountSecret;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

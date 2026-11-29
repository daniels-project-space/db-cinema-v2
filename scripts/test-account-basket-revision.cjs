const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const revisions = load('convex/accountBasketRevision.ts');
const now = Date.now();
const first = put('accounts', { email: 'first@example.invalid' });
const second = put('accounts', { email: 'second@example.invalid' });
put('sessions', { accountId: first._id, token: 'first-session', expiresAt: now + 60000 });
put('sessions', { accountId: first._id, token: 'expired-session', expiresAt: now - 1 });
put('sessions', { accountId: second._id, token: 'second-session', expiresAt: now + 60000 });
const ctx = { db };
const input = { token: 'first-session', expectedRevision: 0, fingerprint: 'a'.repeat(64), requestId: 'first-request-0001' };

(async () => {
  assert.equal(await revisions.read.handler(ctx, { token: input.token }), null);
  assert.deepEqual(await revisions.commit.handler(ctx, input), { revision: 1, fingerprint: input.fingerprint });
  assert.deepEqual(await revisions.commit.handler(ctx, input), { revision: 1, fingerprint: input.fingerprint }, 'an identical last attempt is idempotent');
  await assert.rejects(() => revisions.commit.handler(ctx, { ...input, fingerprint: 'b'.repeat(64) }), /does not match/);
  await assert.rejects(() => revisions.commit.handler(ctx, { ...input, requestId: 'other-request-0001', fingerprint: 'b'.repeat(64) }), /changed in another session/);
  assert.equal(await revisions.read.handler(ctx, { token: 'second-session' }), null, 'another account cannot read this account’s fingerprint');
  assert.deepEqual(await revisions.commit.handler(ctx, { ...input, token: 'second-session', fingerprint: 'c'.repeat(64) }), { revision: 1, fingerprint: 'c'.repeat(64) }, 'same request ID is scoped to its owner');
  await assert.rejects(() => revisions.read.handler(ctx, { token: 'expired-session' }), /session unavailable/);
  await assert.rejects(() => revisions.commit.handler(ctx, { ...input, token: 'missing' }), /session unavailable/);
  for (const changes of [{ expectedRevision: -1 }, { expectedRevision: 1.5 }, { fingerprint: 'x'.repeat(64) }, { requestId: 'short' }])
    await assert.rejects(() => revisions.commit.handler(ctx, { ...input, ...changes }), /Invalid basket revision/);
  assert.deepEqual(await revisions.commit.handler(ctx, { ...input, expectedRevision: 1, requestId: 'next-request-0001', fingerprint: 'd'.repeat(64) }), { revision: 2, fingerprint: 'd'.repeat(64) });
  await assert.rejects(() => revisions.commit.handler(ctx, input), /changed in another session/, 'old requests cannot replay after a newer commit');
  first.blockedAt = now;
  await assert.rejects(() => revisions.read.handler(ctx, { token: input.token }), /session unavailable/);
  delete first.blockedAt;
  first.emailVerificationRequired = true;
  await assert.rejects(() => revisions.commit.handler(ctx, { ...input, expectedRevision: 2, requestId: 'third-request-0001' }), /session unavailable/);
  assert.equal((tables.get('account_basket_revisions') ?? []).length, 2, 'one bounded revision row per account');
  console.log('PASS isolated account basket revision: ownership, expiry, conflict, retry and stale replay; no checkout cutover.');
})().catch(error => { console.error(error); process.exitCode = 1; });

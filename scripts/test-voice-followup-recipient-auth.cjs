const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');
const { accountForToken } = load('convex/lib/rentalChat.ts');

let account = null;
let tokenOptions;
setMock('./lib/rentalChat', { accountForToken: async (_ctx, token, requireExpiry) => {
  tokenOptions = { token, requireExpiry };
  return account;
} });
const followUp = load('convex/followUp.ts');

(async () => {
  let session = { accountId: 'account', expiresAt: Date.now() + 60000 };
  let sessionAccount = { email: 'renter@example.invalid', emailVerifiedAt: 123 };
  const sessionCtx = { db: {
    query: () => ({ withIndex: () => ({ first: async () => session }) }),
    get: async () => sessionAccount,
  } };
  assert.equal(await accountForToken(sessionCtx, 'session', true), sessionAccount);
  session.expiresAt = Date.now() - 1;
  assert.equal(await accountForToken(sessionCtx, 'session', true), null);
  delete session.expiresAt;
  assert.equal(await accountForToken(sessionCtx, 'session', true), null);
  session.expiresAt = Date.now() + 60000;
  sessionAccount = { ...sessionAccount, blockedAt: Date.now() };
  assert.equal(await accountForToken(sessionCtx, 'session', true), null);

  const query = (token, email) => followUp._verifiedRecipient.handler({}, { token, email });
  assert.equal(await query('invalid', 'renter@example.invalid'), null);
  account = { _id: 'account-1', email: 'Renter@Example.invalid', emailVerifiedAt: 123 };
  assert.equal(await query('valid', 'renter@example.invalid'), 'account-1');
  assert.deepEqual(tokenOptions, { token: 'valid', requireExpiry: true });
  assert.equal(await query('valid', 'other@example.invalid'), null);
  account.emailVerifiedAt = undefined;
  assert.equal(await query('valid', 'renter@example.invalid'), null);
  account.emailVerifiedAt = 123;
  account.emailVerificationRequired = true;
  assert.equal(await query('valid', 'renter@example.invalid'), null);

  let queries = 0;
  let sends = 0;
  const ctx = {
    runQuery: async () => { queries++; return false; },
    runMutation: async () => { throw Error('unauthorised call reached rate limiter'); },
    runAction: async () => { sends++; },
  };
  const input = { email: 'other@example.invalid', summary: 'arbitrary message' };
  assert.match(await followUp.send.handler(ctx, input), /sign in with a verified email/i);
  assert.equal(queries, 0);
  assert.match(await followUp.send.handler(ctx, { ...input, token: 'invalid' }), /sign in with a verified email/i);
  assert.equal(queries, 1);
  assert.equal(sends, 0);
  console.log('PASS browser voice follow-up requires a valid verified session and matching recipient.');
})().catch(error => { console.error(error); process.exitCode = 1; });

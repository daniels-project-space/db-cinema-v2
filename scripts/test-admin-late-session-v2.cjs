const assert = require('node:assert/strict');
const { webcrypto, createHash } = require('node:crypto');
const harness = require('./lib/rentalTestHarness.cjs');
global.crypto ??= webcrypto;
const access = harness.load('convex/adminAccountSessionV2.ts');
let migrationReady = true;
harness.setMock('../adminAccountSessionV2', { ...access, adminSessionMigrationReady: () => migrationReady });
const extensions = harness.load('convex/rentalExtensions.ts');
const sessions = harness.load('convex/adminSessionsV2.ts');
const hash = value => createHash('sha256').update(value).digest('hex');
const identity = 'https://identity.example|late-quote';
const token = 'c'.repeat(64);
const scopes = ['customers:read', 'rentals:read', 'payments:read'];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
const preview = { token, bookingId: 'missing-booking' };
const quote = { ...preview, lateDays: 1, targetEnd: 0, requestedReturnTime: '18:00' };

(async () => {
  process.env.ADMIN_TOKEN = 'legacy-fixture';
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = 'enabled';
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60_000 });
  await assert.rejects(extensions.adminLatePreview.handler(ctx, preview), /rental/i);
  assert.equal((await extensions.adminLateQuote.handler(ctx, quote)).available, false);
  for (const endpoint of [[extensions.adminLatePreview, preview], [extensions.adminLateQuote, quote]]) {
    const [handler, args] = endpoint;
    await assert.rejects(handler.handler(ctx, { ...args, token: process.env.ADMIN_TOKEN }), /unauthorized/);
    await assert.rejects(handler.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: 'other' }) } }, args), /unauthorized/);
    for (const missing of scopes) {
      process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes.filter(scope => scope !== missing) });
      await assert.rejects(handler.handler(ctx, args), /unauthorized/);
    }
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: scopes });
  }
  migrationReady = false;
  await assert.rejects(extensions.adminLatePreview.handler(ctx, preview), /migration is not ready/);
  await assert.rejects(extensions.adminLateQuote.handler(ctx, quote), /migration is not ready/);
  migrationReady = true;
  await sessions.revoke.handler(ctx, { tokenDigest: hash(token) });
  await assert.rejects(extensions.adminLatePreview.handler(ctx, preview), /unauthorized/);
  await assert.rejects(extensions.adminLateQuote.handler(ctx, quote), /unauthorized/);
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = 'disabled';
  await assert.rejects(extensions.adminLatePreview.handler(ctx, { ...preview, token: process.env.ADMIN_TOKEN }), /rental/i);
  assert.equal((await extensions.adminLateQuote.handler(ctx, { ...quote, token: process.env.ADMIN_TOKEN })).available, false);
  console.log('PASS late preview and quote enforce scoped finance sessions and retain legacy fallback');
})().catch(error => { console.error(error); process.exitCode = 1; });

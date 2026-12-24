// A disposable loopback-only backend; no real customer, service or provider calls.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { ConvexHttpClient } = require('convex/browser');
const { makeFunctionReference } = require('convex/server');
const root = path.resolve(__dirname, '..');
const backend = process.env.CONVEX_LOCAL_BACKEND || '/opt/youtube-automation/bin/convex-local-backend';
async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-identity-runtime-'));
  const instance = `dbc-identity-${crypto.randomBytes(8).toString('hex')}`;
  const instanceSecret = crypto.randomBytes(32).toString('hex');
  let server;
  const run = (binary, args, env) => {
    const result = spawnSync(binary, args, { cwd: dir, env, encoding: 'utf8', timeout: 90000 });
    if (result.status !== 0) throw new Error('Disposable backend setup failed');
    return result.stdout.trim();
  };
  try {
    for (const name of ['convex', 'shared', 'src/lib']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, 'convex/siteHttpNode.ts'), 'import { internalAction } from "./_generated/server"; export const handleSiteRequest = internalAction({ args: {}, handler: async () => ({ status: 404 }) });\n');
    fs.mkdirSync(path.join(dir, 'src/components/admin'), { recursive: true });
    fs.copyFileSync(path.join(root, 'src/components/admin/accountControlSearch.ts'), path.join(dir, 'src/components/admin/accountControlSearch.ts'));
    for (const name of ['package.json', 'tsconfig.json']) fs.copyFileSync(path.join(root, name), path.join(dir, name));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
    const jwks = `data:text/plain;charset=utf-8;base64,${Buffer.from(JSON.stringify({ keys: [jwk] })).toString('base64')}`;
    const issuer = 'https://synthetic-identity.example.invalid', audience = 'synthetic-identity-audience';
    fs.writeFileSync(path.join(dir, 'convex/auth.config.ts'), `export default { providers: [{ type: 'customJwt', issuer: ${JSON.stringify(issuer)}, applicationID: ${JSON.stringify(audience)}, jwks: ${JSON.stringify(jwks)}, algorithm: 'RS256' }] };\n`);
    fs.writeFileSync(path.join(dir, 'convex/identity_runtime_fixture.ts'), `
      import { action, mutation, query } from './_generated/server';
      import { internal } from './_generated/api';
      import { accountForRental, hasUniqueVerifiedRentalEmail } from './lib/rentalAccount';
      import { v } from 'convex/values';
      export const seed = mutation({ args: {}, handler: async ctx => {
        const now = Date.now(), email = 'synthetic-renter@example.invalid';
        const states = await ctx.db.query('normalized_account_email_migrations').withIndex('by_key', q => q.eq('key', 'accounts-v1')).take(2);
        if (states.length > 1) throw Error('Synthetic migration state is ambiguous');
        if (states[0]) await ctx.db.patch(states[0]._id, { cursor: null, complete: true, updatedAt: now });
        else await ctx.db.insert('normalized_account_email_migrations', { key: 'accounts-v1', cursor: null, complete: true, updatedAt: now });
        const accountId = await ctx.db.insert('accounts', { email, normalizedEmail: email, emailVerifiedAt: now - 1000, createdAt: now });
        const bookingId = await ctx.db.insert('bookings', { accountId, guestEmail: email, status: 'confirmed', lineItems: [], fulfilment: 'pickup', deliveryFee: 0, subtotal: 0, discount: 0, depositAmount: 0, total: 0, currency: 'GBP' });
        return { accountId, bookingId };
      }});
      export const pending = mutation({ args: { accountId: v.id('accounts'), pending: v.boolean() }, handler: async (ctx, { accountId, pending }) => ctx.db.patch(accountId, { emailVerificationRequired: pending }) });
      export const identity = query({ args: {}, handler: async ctx => (await ctx.auth.getUserIdentity())?.tokenIdentifier ?? null });
      export const issue = action({ args: { attestation: v.object({ clientDigest: v.string(), nonce: v.string(), issuedAt: v.number(), mac: v.string() }) }, handler: async (ctx, { attestation }) => await ctx.runAction(internal.adminSessionIssuerV2.issue, { attestation }) });
      export const inspect = query({ args: { bookingId: v.id('bookings') }, handler: async (ctx, { bookingId }) => {
        const booking = await ctx.db.get(bookingId);
        const account = booking?.accountId ? await ctx.db.get(booking.accountId) : null;
        const linked = await accountForRental(ctx, booking);
        const migration = await ctx.db.query('normalized_account_email_migrations').withIndex('by_key', q => q.eq('key', 'accounts-v1')).take(2);
        const matches = await ctx.db.query('accounts').withIndex('by_normalized_email', q => q.eq('normalizedEmail', 'synthetic-renter@example.invalid')).take(2);
        return { account: !!account, linked: !!linked, unique: !!account && await hasUniqueVerifiedRentalEmail(ctx, account), migration: migration.length, complete: migration[0]?.complete, matches: matches.length, normalized: account?.normalizedEmail === 'synthetic-renter@example.invalid', validTime: !!account?.emailVerifiedAt && account.emailVerifiedAt <= Date.now() };
      }});
    `);
    const port = await freePort(); let site = await freePort(); while (site === port) site = await freePort();
    const url = `http://127.0.0.1:${port}`;
    server = spawn(backend, ['--interface', '127.0.0.1', '--port', String(port), '--site-proxy-port', String(site), '--instance-name', instance, '--instance-secret', instanceSecret, '--disable-beacon', path.join(dir, 'db.sqlite')], { cwd: dir, stdio: 'ignore' });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw new Error('Disposable backend exited');
      try { await fetch(url + '/version'); break; } catch { if (attempt === 99) throw new Error('Disposable backend unavailable'); await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    const adminKey = run(backend, ['keygen', 'admin-key', '--instance-name', instance, '--instance-secret', instanceSecret], process.env);
    const env = { PATH: process.env.PATH, HOME: dir, CONVEX_SELF_HOSTED_URL: url, CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey, CI: '1' };
    const cli = path.join(root, 'node_modules/.bin/convex');
    run(cli, ['dev', '--once', '--typecheck', 'disable', '--codegen', 'disable'], env);
    run(cli, ['env', 'set', 'ADMIN_TOKEN', 'synthetic-owner'], env);
    const client = new ConvexHttpClient(url);
    const refs = name => makeFunctionReference(name);
    const ids = await client.mutation(refs('identity_runtime_fixture:seed'), {});
    const identity = refs('rentalChat:adminRenterIdentity');
    assert.deepEqual(await client.query(identity, { token: 'wrong', bookingId: ids.bookingId }), { authorized: false, email: null });
    const observed = await client.query(identity, { token: 'synthetic-owner', bookingId: ids.bookingId });
    assert.deepEqual(observed, { authorized: true, email: 'synthetic-renter@example.invalid' }, JSON.stringify(await client.query(refs('identity_runtime_fixture:inspect'), { bookingId: ids.bookingId })));
    await client.mutation(refs('identity_runtime_fixture:pending'), { accountId: ids.accountId, pending: true });
    assert.deepEqual(await client.query(identity, { token: 'synthetic-owner', bookingId: ids.bookingId }), { authorized: true, email: null });
    run(cli, ['env', 'set', 'ADMIN_SESSION_CUSTOMER_READ_V2', 'enabled'], env);
    await assert.rejects(client.query(identity, { token: 'synthetic-owner', bookingId: ids.bookingId }), /migration is not ready/);
    await client.mutation(refs('identity_runtime_fixture:pending'), { accountId: ids.accountId, pending: false });
    const gatePath = path.join(dir, 'convex/adminAccountSessionV2.ts');
    const originalGate = fs.readFileSync(gatePath, 'utf8');
    const openedGate = originalGate.replace('export function adminSessionMigrationReady(): boolean {\n  return false;\n}', 'export function adminSessionMigrationReady(): boolean {\n  return true;\n}');
    assert.notEqual(openedGate, originalGate, 'Only the disposable fixture opens the test gate');
    fs.writeFileSync(gatePath, openedGate);
    run(cli, ['dev', '--once', '--typecheck', 'disable', '--codegen', 'disable'], env);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const makeJwt = subject => {
      const now = Math.floor(Date.now() / 1000);
      const head = encode({ alg: 'RS256', typ: 'JWT', kid: 'fixture-key' });
      const payload = encode({ sub: subject, iss: issuer, aud: audience, iat: now, exp: now + 300 });
      return `${head}.${payload}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${payload}`), privateKey).toString('base64url')}`;
    };
    client.setAuth(makeJwt('synthetic-admin'));
    const principal = await client.query(refs('identity_runtime_fixture:identity'), {});
    assert.equal(typeof principal, 'string');
    const gatewayKey = '17'.repeat(32);
    run(cli, ['env', 'set', 'ADMIN_SESSION_SCOPES_V2', JSON.stringify({ [principal]: ['customers:read'] })], env);
    run(cli, ['env', 'set', 'ADMIN_SESSION_GATEWAY_HMAC_V2', gatewayKey], env);
    const digest = value => crypto.createHash('sha256').update(value).digest('hex');
    const clientDigest = 'a'.repeat(64), nonce = 'b'.repeat(64), issuedAt = Date.now();
    const message = `dbc-admin-session-v2|${digest(principal)}|${clientDigest}|${nonce}|${issuedAt}`;
    const attestation = { clientDigest, nonce, issuedAt, mac: crypto.createHmac('sha256', Buffer.from(gatewayKey, 'hex')).update(message).digest('hex') };
    const session = await client.action(refs('identity_runtime_fixture:issue'), { attestation });
    assert.ok(session?.token);
    assert.deepEqual(await client.query(identity, { token: session.token, bookingId: ids.bookingId }), { authorized: true, email: 'synthetic-renter@example.invalid' });
    await assert.rejects(client.query(identity, { token: 'synthetic-owner', bookingId: ids.bookingId }));
    const other = new ConvexHttpClient(url); other.setAuth(makeJwt('synthetic-other'));
    await assert.rejects(other.query(identity, { token: session.token, bookingId: ids.bookingId }));
    await client.mutation(refs('adminAccountSessionV2:signOut'), { token: session.token });
    await assert.rejects(client.query(identity, { token: session.token, bookingId: ids.bookingId }));
    console.log('PASS disposable Convex bridge: legacy access, verified email, migration gate, scoped identity and revocation');
  } finally {
    if (server && server.exitCode === null) { server.kill('SIGTERM'); await new Promise(resolve => server.once('exit', resolve)); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

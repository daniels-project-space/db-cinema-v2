const assert = require('node:assert/strict');
const { load, db, tables, put, setMock } = require('./lib/rentalTestHarness.cjs');
put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
let resendCount = 0;
let resendResult = { sent: true }, resendPayload;
setMock('./lib/mailer', {
  sendMail: async () => { throw new Error('Account codes must not route a Resend delivery through Gmail.'); },
  sendBusinessMailTracked: async mail => { resendCount++; resendPayload = mail; return resendResult; },
});
const claims = load('convex/accountCodeClaims.ts');
const codes = load('convex/accountCodes.ts');
put('gmail_connections', { email: 'info@dbcinemarentals.com', encryptedRefreshToken: 'cipher', senderAliasEmail: 'info@dbcinemarentals.com', senderAliasVerifiedAt: Date.now() });
let release, payload, sends = 0, mode = 'pending';
const ctx = {
  db,
  runMutation: async (ref, args) => {
    const result = await claims[String(ref).split('.').at(-1)].handler(ctx, args);
    if (String(ref).endsWith('.prepare') && result?.deliveryTransport === 'gmail') process.env.GMAIL_TRANSACTIONAL_ENABLED = 'false';
    return result;
  },
  runAction: async (ref, args) => {
    assert.equal(ref, 'gmailTransport.send'); sends++; payload = args.mail;
    if (mode === 'pending') return await new Promise(resolve => { release = resolve; });
    return { status: mode };
  },
};
const request = email => codes.request.handler(ctx, { email, name: 'Fixture', phone: '07700123456', purpose: 'setup' });

(async () => {
  process.env.GMAIL_DELIVERY_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.GMAIL_OUTBOUND_ENABLED = 'true';
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'fixture-client';
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'fixture-secret';
  process.env.GMAIL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
  process.env.GMAIL_TRANSACTIONAL_ENABLED = 'true';
  const first = request('concurrent@example.invalid');
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const row = tables.get('account_codes').find(code => code.email === 'concurrent@example.invalid');
  assert.equal(row.deliveryTransport, 'gmail', 'the challenge pins the provider before configuration changes');
  assert.match(payload.deliveryKey, /^account-code:[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(row), /<strong>\d{6}|account\/setup\?/i, 'challenge storage contains neither code nor access link');
  await request('concurrent@example.invalid');
  assert.equal(sends, 1); assert.equal(resendCount, 0, 'a simultaneous request cannot switch provider');
  row.expiresAt = Date.now() - 1;
  await request('concurrent@example.invalid');
  assert.equal(sends, 1); assert.equal(resendCount, 0, 'expiry cannot clear an in-flight send fence');
  release({ status: 'accepted', providerMessageId: 'gmail-fixture' });
  await first;
  assert.equal(row.deliveryState, 'sent', 'late acceptance is recorded against the original pinned challenge');
  mode = 'uncertain'; process.env.GMAIL_TRANSACTIONAL_ENABLED = 'true';
  await assert.rejects(request('unknown@example.invalid'), /could not confirm/i);
  const uncertain = tables.get('account_codes').find(code => code.email === 'unknown@example.invalid');
  assert.equal(uncertain.deliveryState, 'uncertain'); uncertain.expiresAt = Date.now() - 1;
  await request('unknown@example.invalid');
  assert.equal(sends, 2); assert.equal(resendCount, 0, 'uncertain dispatch stays fenced across expiry and provider change');
  put('gmail_send_attempts', { keyDigest: uncertain.gmailAttemptKey, privacyClass: 'account_security', state: 'accepted', providerMessageId: 'late-accepted' });
  await request('unknown@example.invalid');
  assert.equal(uncertain.deliveryState, 'sent', 'only authoritative accepted Gmail evidence resolves uncertainty');
  assert.equal(resendCount, 1, 'a new challenge can be issued through the selected Resend transport after Gmail is terminal');
  assert.match(resendPayload.deliveryKey, /^account-code:[a-f0-9]{64}$/);
  mode = 'failed_before_dispatch'; process.env.GMAIL_TRANSACTIONAL_ENABLED = 'true';
  const beforeGmailFallback=resendCount;
  await request('failed@example.invalid');
  const failedBeforeDispatch=tables.get('account_codes').find(code => code.email === 'failed@example.invalid');
  assert.equal(failedBeforeDispatch.deliveryState, 'sent', 'a definite Gmail pre-dispatch failure safely falls back to Resend');
  assert.equal(failedBeforeDispatch.deliveryTransport,'resend');
  assert.equal(resendCount,beforeGmailFallback+1);
  const beforeFreshRetry=resendCount;
  await request('failed@example.invalid');
  assert.equal(resendCount,beforeFreshRetry+1,'a fresh request after a delivered fallback replaces the prior code and sends a new message');

  process.env.GMAIL_TRANSACTIONAL_ENABLED = 'false';
  resendResult = { sent: false, ambiguous: true };
  await assert.rejects(request('resend-uncertain@example.invalid'), /could not confirm/i);
  const oldResend = tables.get('account_codes').find(code => code.email === 'resend-uncertain@example.invalid');
  assert.equal(oldResend.deliveryState, 'uncertain');
  const oldDeliveryKey = resendPayload.deliveryKey;
  resendResult = { sent: true, ambiguous: false };
  await request('resend-uncertain@example.invalid');
  const currentResend = tables.get('account_codes').filter(code => code.email === 'resend-uncertain@example.invalid' && code.expiresAt > Date.now());
  assert.equal(currentResend.length, 1, 'an explicit new request supersedes an uncertain Resend code');
  assert.notEqual(resendPayload.deliveryKey, oldDeliveryKey, 'a replacement code uses a new idempotency key and payload');
  assert(oldResend.expiresAt <= Date.now(), 'an older possibly-delivered code is immediately invalidated');

  resendResult = { sent: false, ambiguous: false };
  await assert.rejects(request('resend-failed@example.invalid'), /could not confirm/i);
  assert.equal(tables.get('account_codes').find(code => code.email === 'resend-failed@example.invalid').deliveryState, 'failed');
  resendResult = { sent: true, ambiguous: false };
  await request('resend-failed@example.invalid');
  assert.equal(tables.get('account_codes').filter(code => code.email === 'resend-failed@example.invalid' && code.expiresAt > Date.now()).length, 1, 'a definite Resend failure permits a fresh request');
  const ledger = load('convex/gmailSendAttempts.ts');
  const keyDigest = 'a'.repeat(64), payloadDigest = 'b'.repeat(64), owner = 'c'.repeat(64);
  const identity = await ledger.claim.handler({ db }, { keyDigest, payloadDigest, owner, privacyClass: 'account_security' });
  await ledger.failBeforeDispatch.handler({ db }, { id: identity.id, generation: identity.generation, owner });
  assert.equal((await ledger.claim.handler({ db }, { keyDigest, payloadDigest, owner, privacyClass: 'account_security' })).status, 'failed_before_dispatch', 'a proven pre-dispatch security failure cannot be replayed later');
  await assert.rejects(ledger.claim.handler({ db }, { keyDigest, payloadDigest, owner }), /classification mismatch/);
  const abandonedKey = 'e'.repeat(64), abandonedOwner = 'f'.repeat(64);
  const abandoned = await ledger.claim.handler({ db }, { keyDigest: abandonedKey, payloadDigest, owner: abandonedOwner, privacyClass: 'account_security' });
  const abandonedAttempt = await db.get(abandoned.id); abandonedAttempt.leaseUntil = Date.now() - 1;
  const abandonedCode = put('account_codes', { email: 'abandoned@example.invalid', purpose: 'setup', challengeHash: 'abandoned', codeHash: 'hash', expiresAt: Date.now() + 60_000, deliveryTransport: 'gmail', deliveryState: 'sending', gmailAttemptKey: abandonedKey });
  const recovered = await claims.prepare.handler(ctx, { email: abandonedCode.email, purpose: 'setup', challengeHash: 'fresh', codeHash: 'fresh-hash' });
  assert.equal(recovered.email, abandonedCode.email, 'an expired pre-dispatch claim can safely recover');
  assert.equal(abandonedAttempt.state, 'failed_before_dispatch');
  assert.equal(abandonedCode.deliveryState, 'failed');
  assert.equal(await ledger.beginDispatch.handler({ db }, { id: abandoned.id, generation: abandoned.generation, owner: abandonedOwner }), false, 'a stale worker cannot dispatch after recovery');
  assert.equal((await ledger.claim.handler({ db }, { keyDigest: abandonedKey, payloadDigest, owner: abandonedOwner, privacyClass: 'account_security' })).status, 'failed_before_dispatch', 'a later replay cannot restart the old attempt');
  console.log('PASS account-code provider pinning, concurrent and expired fences, Resend routing/idempotency and safe replacement after uncertain or failed delivery.');
})().catch(error => { console.error(error); process.exitCode = 1; });

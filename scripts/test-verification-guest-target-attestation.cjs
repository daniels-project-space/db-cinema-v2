const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { verificationReuseTargetAttested } = load('convex/lib/verificationReuse.ts');

(async () => {
  const account = put('accounts', { email: 'renter@example.invalid', name: 'Alex Example', emailVerifiedAt: Date.now() });
  const guest = { accountId: account._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: Date.now(), checkoutPaidAt: Date.now(), guestEmail: account.email, agreementName: account.name };
  assert.equal(await verificationReuseTargetAttested({ db }, guest), true);
  for (const override of [{ accountAccessEmailVerifiedAt: undefined }, { checkoutPaidAt: undefined }, { guestEmail: 'other@example.invalid' }, { agreementName: 'Other Person' }, { accountId: 'accounts-missing' }])
    assert.equal(await verificationReuseTargetAttested({ db }, { ...guest, ...override }), false);
  account.emailVerificationRequired = true;
  assert.equal(await verificationReuseTargetAttested({ db }, guest), false);
  account.emailVerificationRequired = false; account.blockedAt = Date.now();
  assert.equal(await verificationReuseTargetAttested({ db }, guest), false);
  account.blockedAt = undefined;
  assert.equal(await verificationReuseTargetAttested({ db }, { ...guest, accountAccessRequired: false }), true);
  console.log('PASS verification reuse target attestation: paid booking-specific proof, account/email/name ownership and blocked-account fences. This primitive does not enable reuse.');
})().catch(error => { console.error(error); process.exitCode = 1; });

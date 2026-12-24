const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { isCheckoutPhone, firstDialablePhone, phoneDialTarget } = load('shared/checkoutPhone.ts');
assert.equal(firstDialablePhone("+44 7700 900123 ext 9", "  +44 7700 900456 "), "+44 7700 900456");
assert.equal(firstDialablePhone("N/A", "123", null), null);
assert.equal(firstDialablePhone("(020) 7946-0958", "+44 7700 900456"), "(020) 7946-0958");
assert.equal(phoneDialTarget('+44 (0)20 7946 0958'), '+442079460958');
assert.equal(phoneDialTarget('0044 ( 0 ) 20 7946 0958'), '00442079460958');
assert.equal(phoneDialTarget('+49 (0)30 12345678'), '+493012345678');
assert.equal(phoneDialTarget('0033 (0)1 23456789'), '0033123456789');
assert.equal(phoneDialTarget('(020) 7946-0958'), '02079460958');
assert.equal(phoneDialTarget('+1 (202) 555-0147'), '+12025550147');
assert.equal(phoneDialTarget('+44 7700 900123 ext 9'), null);
const checkout = load('convex/checkout.ts');
const bookings = load('convex/bookings.ts');
const replacement = load('convex/componentReplacementQuote.ts');
const ctx = { runQuery: async () => { throw Error('Unexpected query'); }, db: new Proxy({}, { get() { throw Error('Unexpected database access'); } }) };
const item = { listingId: 'fixture', title: 'Camera', start: 1900000000000, end: 1900086400000, qty: 1, total: 100, deposit: 0 };

(async () => {
  for (const phone of [undefined, '', '   ', '123456', '+44 hello 12345678', '1'.repeat(16), '+'.repeat(41), '++44 7700 900123', '44+7700 900123', '0000000000', '+00000000000', '+0123456789', '00012345678']) {
    assert.equal(isCheckoutPhone(phone), false);
    await assert.rejects(checkout.start.handler(ctx, { items: [item], customer: { phone } }), /valid phone/i);
    await assert.rejects(bookings.createPending.handler(ctx, { phone }), /valid phone/i);
    await assert.rejects(replacement.issue.handler(ctx, { input: { items: [item], customer: { phone } }, requestId: 'replacement-phone-test-01' }), /valid phone/i, 'replacement quote uses the same authoritative phone boundary before provider or database access');
  }
  for (const phone of ['+44 7700 900123', '0044 7700 900123', '(020) 7946-0958', '  +1 202 555 0147  ', '1234567', '123456789012345']) assert.equal(isCheckoutPhone(phone), true);
  const { redactAdminGafferModelText } = load('convex/lib/adminGafferModelText.ts');
  assert.equal(redactAdminGafferModelText('Call +0123456789 about the rental.'), 'Call [number removed] about the rental.', 'Rejecting a number at checkout must never weaken conservative model-text redaction');
  const old = process.env.RENTAL_CHECKOUT_ENABLED;
  try {
    process.env.RENTAL_CHECKOUT_ENABLED = 'false';
    const request = { items: [item], customer: { phone: '  +44 7700 900123  ' }, agreement: { requestId: 'existing-checkout-retry' } };
    await assert.rejects(checkout.start.handler(ctx, request), error => error?.data?.code === 'CHECKOUT_PAUSED');
    assert.equal(request.customer.phone, '  +44 7700 900123  ', 'validation must not rewrite the caller’s phone');
    await assert.rejects(checkout.start.handler(ctx, { ...request, customer: { phone: 'invalid' } }), /valid phone/i, 'an existing request ID cannot bypass phone validation on retry');
  } finally { if (old === undefined) delete process.env.RENTAL_CHECKOUT_ENABLED; else process.env.RENTAL_CHECKOUT_ENABLED = old; }
  console.log('PASS checkout phone: shared format, action and booking boundaries reject invalid input before side effects');
})().catch(error => { console.error(error); process.exitCode = 1; });

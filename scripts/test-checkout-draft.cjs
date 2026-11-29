const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { readCheckoutDraft, saveCheckoutDraft, checkoutDraftKey } = load('src/lib/checkoutDraft.ts');
const { checkoutBillingAddress } = load('src/lib/billingAddress.ts');
const values = new Map();
const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
const now = Date.UTC(2026, 9, 8);
const draft = { email: 'renter@example.invalid', name: 'Fixture Renter', phone: '07000000000',
  billingAddress: '123 Fixture Street, London', fulfilment: 'delivery', deliveryLegs: 'one_way', address: '123 Fixture Street, London',
  postcode: 'SW1A 1AA', protection: 'deposit', agreed: true, deliveryAgreed: true,
  securityConsentContext: '{"policy":"setup-intent","limit":100,"deposit":0,"hold":0,"cancellationProtection":true}' };
saveCheckoutDraft(storage, 'guest', 'current-documents', { ...draft, signature: 'NEVER STORE ME', quote: 1,
  requestId: 'do-not-replay', accountToken: 'do-not-store', recovery: {} }, now);
assert.deepEqual(readCheckoutDraft(storage, 'guest', 'current-documents', now + 100), draft);
saveCheckoutDraft(storage, 'postcode', 'current-documents', { ...draft, billingPostcode: 'SW1A 1AA' }, now);
assert.equal(readCheckoutDraft(storage, 'postcode', 'current-documents', now).billingPostcode, 'SW1A 1AA');
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London', 'SW1A 1AA'), { address: '123 Fixture Street, London, SW1A 1AA', conflict: false });
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London, SW1A1AA', 'sw1a 1aa'), { address: '123 Fixture Street, London, SW1A1AA', conflict: false });
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London, SW1A 1AA', 'EC1A 1BB'), { address: '123 Fixture Street, London, SW1A 1AA', conflict: true });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris', '75001'), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris, 75001', ''), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('12 Fixture Street, New York', '12'), { address: '12 Fixture Street, New York, 12', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris, 75001', '75001'), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
const raw = storage.getItem(checkoutDraftKey('guest'));
for (const secret of ['NEVER STORE ME', 'do-not-replay', 'do-not-store', 'quote', 'recovery']) assert(!raw.includes(secret));
assert.equal(readCheckoutDraft(storage, 'account:second', 'current-documents', now), null);
saveCheckoutDraft(storage, 'account:first', 'current-documents', { ...draft, email: 'first@example.invalid' }, now);
saveCheckoutDraft(storage, 'account:second', 'current-documents', { ...draft, email: 'second@example.invalid' }, now);
assert.equal(readCheckoutDraft(storage, 'account:first', 'current-documents', now).email, 'first@example.invalid');
assert.equal(readCheckoutDraft(storage, 'account:second', 'current-documents', now).email, 'second@example.invalid');
assert.deepEqual(readCheckoutDraft(storage, 'guest', 'new-legal-version', now), { ...draft, agreed: false, deliveryAgreed: false });
assert.equal(readCheckoutDraft(storage, 'guest', 'current-documents', now + 86400001), null);
saveCheckoutDraft(storage, 'staged', 'current-documents', { ...draft, stage: '03' }, now);
assert.equal(readCheckoutDraft(storage, 'staged', 'current-documents', now).stage, '03');
saveCheckoutDraft(storage, 'staged', 'current-documents', { ...draft, stage: 'arbitrary' }, now);
assert.equal(readCheckoutDraft(storage, 'staged', 'current-documents', now).stage, undefined);
assert.equal(readCheckoutDraft(storage, 'guest', 'current-documents', now - 60001), null);
values.set(checkoutDraftKey('guest'), '{corrupt');
assert.equal(readCheckoutDraft(storage, 'guest', 'current-documents', now), null);
saveCheckoutDraft(storage, 'guest', 'current-documents', { ...draft, pickupTime: '04:00', returnTime: 'oops',
  fulfilment: 'invalid', deliveryLegs: 'invalid', protection: 'invalid', agreed: 'yes', deliveryAgreed: 'yes' }, now);
assert.deepEqual(readCheckoutDraft(storage, 'guest', 'current-documents', now), { ...draft,
  fulfilment: 'pickup', deliveryLegs: 'round_trip', protection: 'verify', agreed: false, deliveryAgreed: false });
const denied = { getItem() { throw Error('Storage denied'); }, setItem() { throw Error('Quota exceeded'); } };
assert.equal(readCheckoutDraft(denied, 'guest', 'terms', now), null);
assert.doesNotThrow(() => saveCheckoutDraft(denied, 'guest', 'terms', draft, now));
assert.equal(readCheckoutDraft(null, 'guest', 'terms', now), null);
assert.doesNotThrow(() => saveCheckoutDraft(null, 'guest', 'terms', draft, now));
console.log('PASS checkout draft: bounded tab/session storage, account isolation, legal version expiry, valid slots, corruption/storage recovery, and no saved signature/payment attempt/pricing.');

const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { readCheckoutDraft, saveCheckoutDraft, checkoutDraftKey, checkoutPaymentItems } = load('src/lib/checkoutDraft.ts');
const { checkoutBillingAddress } = load('src/lib/billingAddress.ts');
const values = new Map();
const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
const now = Date.UTC(2026, 9, 8);
const draft = { email: 'renter@example.invalid', name: 'Fixture Renter', phone: '07000000000',
  billingAddress: '123 Fixture Street, London', fulfilment: 'delivery', deliveryLegs: 'one_way', address: '123 Fixture Street, London',
  billingPostcode: 'SW1A 1AA', deliveryPostcode: 'W1A 1AA', protection: 'deposit', agreed: true, deliveryAgreed: true,
  securityConsentContext: '{"policy":"setup-intent","limit":100,"deposit":0,"hold":0,"cancellationProtection":true}' };
saveCheckoutDraft(storage, 'guest', 'current-documents', { ...draft, signature: 'NEVER STORE ME', quote: 1,
  requestId: 'do-not-replay', accountToken: 'do-not-store', recovery: {} }, now);
assert.deepEqual(readCheckoutDraft(storage, 'guest', 'current-documents', now + 100), draft);
saveCheckoutDraft(storage, 'postcodes', 'current-documents', draft, now);
assert.equal(readCheckoutDraft(storage, 'postcodes', 'current-documents', now).billingPostcode, 'SW1A 1AA');
assert.equal(readCheckoutDraft(storage, 'postcodes', 'current-documents', now).deliveryPostcode, 'W1A 1AA', 'Delivery postcode remains independent from billing postcode');
saveCheckoutDraft(storage, 'automatic-postcode', 'current-documents', { ...draft, deliveryPostcode: undefined }, now);
assert.equal(readCheckoutDraft(storage, 'automatic-postcode', 'current-documents', now).deliveryPostcode, undefined, 'An automatic postcode stays linked to billing after reload');
saveCheckoutDraft(storage, 'cleared-postcode', 'current-documents', { ...draft, deliveryPostcode: '' }, now);
assert.equal(readCheckoutDraft(storage, 'cleared-postcode', 'current-documents', now).deliveryPostcode, '', 'Clearing the delivery postcode remains an explicit override');
values.set(checkoutDraftKey('legacy-postcode'), JSON.stringify({ version: 1, savedAt: now, terms: 'current-documents', fields: {
  ...draft, billingPostcode: undefined, deliveryPostcode: undefined, postcode: 'EC1A 1BB',
} }));
assert.equal(readCheckoutDraft(storage, 'legacy-postcode', 'current-documents', now).billingPostcode, 'EC1A 1BB', 'Legacy drafts restore the shared postcode as billing convenience');
assert.equal(readCheckoutDraft(storage, 'legacy-postcode', 'current-documents', now).deliveryPostcode, 'EC1A 1BB', 'Legacy drafts restore the shared postcode as delivery convenience');
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London', 'SW1A 1AA'), { address: '123 Fixture Street, London, SW1A 1AA', conflict: false });
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London, SW1A1AA', 'sw1a 1aa'), { address: '123 Fixture Street, London, SW1A1AA', conflict: false });
assert.deepEqual(checkoutBillingAddress('123 Fixture Street, London, SW1A 1AA', 'EC1A 1BB'), { address: '123 Fixture Street, London, SW1A 1AA', conflict: true });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris', '75001'), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris, 75001', ''), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('12 Fixture Street, New York', '12'), { address: '12 Fixture Street, New York, 12', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris, 75001', '75001'), { address: '1 rue de Rivoli, Paris, 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris 75001', '75001'), { address: '1 rue de Rivoli, Paris 75001', conflict: false });
assert.deepEqual(checkoutBillingAddress('10 Example Road, Toronto M5V 2T6', 'm5v 2t6'), { address: '10 Example Road, Toronto M5V 2T6', conflict: false });
assert.deepEqual(checkoutBillingAddress('1 rue de Rivoli, Paris X75001', '75001'), { address: '1 rue de Rivoli, Paris X75001, 75001', conflict: false });
const raw = storage.getItem(checkoutDraftKey('guest'));
for (const secret of ['NEVER STORE ME', 'do-not-replay', 'do-not-store', 'quote', 'recovery']) assert(!raw.includes(secret));
assert.equal(readCheckoutDraft(storage, 'account:second', 'current-documents', now), null);
saveCheckoutDraft(storage, 'account:first', 'current-documents', { ...draft, email: 'first@example.invalid' }, now);
saveCheckoutDraft(storage, 'account:second', 'current-documents', { ...draft, email: 'second@example.invalid' }, now);
assert.equal(readCheckoutDraft(storage, 'account:first', 'current-documents', now).email, 'first@example.invalid');
assert.equal(readCheckoutDraft(storage, 'account:second', 'current-documents', now).email, 'second@example.invalid');
assert.deepEqual(readCheckoutDraft(storage, 'guest', 'new-legal-version', now), { ...draft, agreed: false, deliveryAgreed: false });
assert.equal(readCheckoutDraft(storage, 'guest', 'current-documents', now + 86400001), null);
const paymentItems = checkoutPaymentItems([{ listingId: 'listing:fixture', title: 'Fixture kit', start: '2027-01-10', end: '2027-01-14', total: 40, deposit: 10, pickupTime: undefined, returnTime: undefined }], value => Date.parse(`${value}T00:00:00.000Z`));
assert.deepEqual(paymentItems, [{ listingId: 'listing:fixture', title: 'Fixture kit', start: Date.UTC(2027, 0, 10), end: Date.UTC(2027, 0, 14), qty: 1, total: 40, deposit: 10, offerType: undefined, pickupTime: undefined, returnTime: undefined }], 'Payment-start items use the basket’s current dates');
saveCheckoutDraft(storage, 'staged', 'current-documents', { ...draft, stage: '03' }, now);
assert.equal(readCheckoutDraft(storage, 'staged', 'current-documents', now).stage, '03');
saveCheckoutDraft(storage, 'staged', 'current-documents', { ...draft, stage: 'arbitrary' }, now);
assert.equal(readCheckoutDraft(storage, 'staged', 'current-documents', now).stage, undefined);
for (const shared of [true,false]) {
  const schedulePreference={basket:'exact-basket-windows',shared};
  saveCheckoutDraft(storage,'schedule','current-documents',{...draft,schedulePreference},now);
  assert.deepEqual(readCheckoutDraft(storage,'schedule','current-documents',now).schedulePreference,schedulePreference);
}
for(const schedulePreference of [{basket:'x'.repeat(8001),shared:false},{basket:'',shared:true},{basket:'basket',shared:'true'}]) {
  saveCheckoutDraft(storage,'schedule','current-documents',{...draft,schedulePreference},now);
  assert.equal(readCheckoutDraft(storage,'schedule','current-documents',now).schedulePreference,undefined);
}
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
console.log('PASS checkout data: independent and legacy postcode drafts, current basket dates in payment items, bounded storage, account isolation, legal expiry, and no saved signature/payment attempt/pricing.');

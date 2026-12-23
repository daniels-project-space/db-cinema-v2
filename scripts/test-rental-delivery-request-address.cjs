const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { requestedRentalDeliveryAddress: parse } = load('shared/rentalDeliveryRequestAddress.ts');

assert.equal(parse('Delivery address: 12 Soho Square\nPostcode: W1D 3QF'), '12 Soho Square, W1D 3QF');
assert.equal(parse('Delivery address: 12 Soho Square, W1D 3QF\nPostcode: W1D 3QF'), '12 Soho Square, W1D 3QF');
assert.equal(parse('Delivery address: 12 Soho Square, SW1A 1AA\nPostcode: W1D 3QF'), undefined);
assert.equal(parse('Delivery address: 12 Soho Square\nPostcode: invalid'), undefined);
assert.equal(parse('Please deliver to 12 Soho Square'), undefined);
assert.equal(parse(null), undefined);
console.log('Rental delivery request address checks passed.');

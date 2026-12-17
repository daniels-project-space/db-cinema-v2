const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const { bookingRentalRevenueBreakdown } = load('convex/lib/rentalRevenue.ts');

async function check(operationType) {
  const account = put('accounts', { email: `${operationType}@example.invalid` });
  const booking = put('bookings', { accountId: account._id, status: 'confirmed', depositAmount: 0,
    checkoutPaymentStatus: 'no_payment_required', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 0 });
  const fields = { bookingId: booking._id, accountId: account._id, customerAccountId: account._id,
    creditOptIn: true, useAccountCredit: true, creditAppliedPence: 500, cardDuePence: 0, cardPaidPence: 0 };
  const tables = { addition: 'rental_additions', extension: 'booking_change_requests', delivery: 'rental_delivery_quotes', swap: 'rental_item_swaps' };
  const extras = { addition: { status: 'applied', lineTotal: 5, securityCharge: 0 },
    extension: { status: 'applied', type: 'extend', priceDelta: 5 },
    delivery: { status: 'paid', amountPence: 500, deliveryLegs:'one_way' }, swap: { status: 'applied', quote: { deltaPence: 500 } } };
  const operation = put(tables[operationType], { ...fields, ...extras[operationType] });
  const reservation = put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id,
    operationType, operationId: String(operation._id), bindingProtocol: 1, state: 'consumed', amountPence: 500,
    allocations: [{ creditId: 'credits_fixture', amountPence: 500, kind: 'refund' }] });
  operation.creditReservationId = reservation._id;
  if (operationType === 'swap') put('rental_swap_adjustment_receipts', { bookingId: booking._id, swapId: operation._id,
    currency: 'GBP', accountCreditAppliedPence: 500, accountCreditRestoredPence: 0, cardChargePence: 0, cardRefundPence: 0 });
  const revenue = () => bookingRentalRevenueBreakdown({ db }, booking);
  if (operationType === 'delivery') {
    assert.deepEqual(await revenue(), { complete: false }, 'A paid delivery needs a matching receipt');
    put('rental_delivery_receipts', { quoteId:operation._id, bookingId:booking._id, accountId:account._id,
      issuedAt:Date.now(), deliveryLegs:'one_way', amountPence:500, cardPaidPence:0, creditAppliedPence:500 });
  }
  assert.deepEqual(await revenue(), { complete: true, cashPence: 0, creditPence: 500 }, `${operationType}: bound credit is counted`);
  for (const [object, field, invalid] of [[reservation, 'accountId', 'foreign'], [operation, 'creditReservationId', 'foreign'],
    [operation, operationType === 'addition' ? 'customerAccountId' : 'accountId', 'foreign'],
    [operation, operationType === 'extension' ? 'useAccountCredit' : 'creditOptIn', false],
    [reservation, 'bindingProtocol', 2], [reservation, 'allocations', []]]) {
    const saved = object[field]; object[field] = invalid;
    assert.deepEqual(await revenue(), { complete: false }, `${operationType}: mismatched ${field} is not reported as settled`);
    object[field] = saved;
  }
}

(async () => {
  for (const type of ['addition', 'extension', 'delivery', 'swap']) await check(type);
  console.log('PASS revenue requires bound, intact modern account-credit reservations');
})().catch(error => { console.error(error); process.exitCode = 1; });

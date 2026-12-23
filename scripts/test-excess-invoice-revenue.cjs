const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const state = load('convex/securityChargeState.ts');
const { bookingRentalRevenueBreakdown, bookingRentalCashLedger } = load('convex/lib/rentalRevenue.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
const account = put('accounts', { email: 'claim-revenue@example.invalid' });
const booking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'active', total: 100, depositAmount: 0,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000,
  stripePaymentIntentId: 'pi_original' });
const charge = put('rental_security_charges', { bookingId: booking._id, accountId: account._id, state: 'paid', kind: 'damage',
  amountPence: 5000, cardAmountPence: 2000, paidPence: 2000, intentId: 'pi_card',
  excessInvoicePence: 3000, excessInvoiceId: 'in_claim', excessInvoiceStatus: 'open' });
const read = () => bookingRentalRevenueBreakdown(ctx, booking);
const paidAt = Math.floor(Date.now()/1000)*1000;
const payment = { paymentId: 'inpay_claim', paymentIntentId: 'pi_excess', amountPence: 3000, paidAt, livemode: false };
(async () => {
  assert.equal((await read()).cashPence, 12000, 'an unpaid invoice is not cash');
  await state.markExcessInvoicePaid.handler(ctx, { id: charge._id, invoiceId: 'in_claim', paidAt, payments: [payment] });
  assert.equal(booking.rmv2Revision, 1, 'settled invoice queues financial sync');
  assert.equal((await read()).cashPence, 15000, 'the separately paid excess is included exactly once');
  const ledger = await bookingRentalCashLedger(ctx, booking);
  assert.equal(ledger.events.find(e => e.paymentIntentId === 'pi_excess').occurredAt, paidAt);
  await state.markExcessInvoicePaid.handler(ctx, { id: charge._id, invoiceId: 'in_claim', paidAt, payments: [payment] });
  assert.equal(booking.rmv2Revision, 1, 'replay does not queue another revision');
  charge.excessInvoicePayments = undefined;
  assert.deepEqual(await read(), { complete: false }, 'legacy paid invoice without payment evidence stays unclassified');
  await state.markExcessInvoicePaid.handler(ctx, { id: charge._id, invoiceId: 'in_claim', paidAt, payments: [payment] });
  assert.equal((await read()).cashPence, 15000, 'legacy evidence can be recovered');
  charge.excessInvoicePayments = [{ ...payment, paymentIntentId: 'pi_original' }];
  assert.deepEqual(await read(), { complete: false }, 'the same payment cannot be counted twice');
  console.log('PASS excess claim invoice revenue, signed date, recovery and replay');
})().catch(error => { console.error(error); process.exitCode = 1; });

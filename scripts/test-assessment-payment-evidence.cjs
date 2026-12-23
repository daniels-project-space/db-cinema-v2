const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const state = load('convex/securityChargeState.ts');
const { bookingRentalCashLedger } = load('convex/lib/rentalRevenue.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
const account = put('accounts', { email: 'assessment@example.invalid' });
const booking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'active', total: 100,
  depositAmount: 0, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000,
  stripePaymentIntentId: 'pi_original' });
const now = Math.floor(Date.now()/1000)*1000;
const charge = put('rental_security_charges', { bookingId: booking._id, accountId: account._id, state: 'paid', kind: 'damage',
  amountPence: 2000, paidPence: 2000, intentId: 'pi_assessment', createdAt: now - 1000 });
const evidence = { id: charge._id, bookingId: booking._id, intentId: 'pi_assessment', eventId: 'evt_success',
  succeededAt: now, amountPence: 2000, livemode: false };
(async () => {
  const ledger = () => bookingRentalCashLedger(ctx, booking);
  assert.equal((await ledger()).events.find(e => e.paymentIntentId === 'pi_assessment').occurredAt, null);
  await assert.rejects(() => state.capturePaymentEvidence.handler(ctx, { ...evidence, amountPence: 1999 }));
  await assert.rejects(() => state.capturePaymentEvidence.handler(ctx, { ...evidence, intentId: 'pi_other' }));
  await assert.rejects(() => state.capturePaymentEvidence.handler(ctx, { ...evidence, succeededAt: now - 2000 }));
  await state.capturePaymentEvidence.handler(ctx, evidence);
  assert.equal((await ledger()).events.find(e => e.paymentIntentId === 'pi_assessment').occurredAt, now);
  const revision = booking.rmv2Revision;
  await state.capturePaymentEvidence.handler(ctx, evidence);
  assert.equal(booking.rmv2Revision, revision);
  await assert.rejects(() => state.capturePaymentEvidence.handler(ctx, { ...evidence, livemode: true }));
  console.log('PASS saved-card assessment dated evidence, validation and replay');
})().catch(error => { console.error(error); process.exitCode = 1; });

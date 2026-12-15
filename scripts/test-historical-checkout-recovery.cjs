const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const now = Math.floor(Date.now() / 1000) * 1000 - 120000;
const provider = { session: null, payment: null, refunds: [], account: 'acct_example', invoiceIntents: [] };
h.setMock('stripe', { default: class {
  constructor() {
    this.accounts = { retrieve: async () => ({ id: provider.account }) };
    this.checkout = { sessions: { retrieve: async () => provider.session } };
    this.paymentIntents = { retrieve: async () => provider.payment };
    this.invoicePayments = { list: async () => ({ has_more: false, data: provider.invoiceIntents.map(id => ({ payment: { type: 'payment_intent', payment_intent: id } })) }) };
    this.refunds = { list: async () => ({ has_more: false, data: provider.refunds }) };
  }
} });
const state = h.load('convex/historicalCheckoutRecovery.ts');
const action = h.load('convex/historicalCheckoutRecoveryActions.ts');
const { bookingRentalCashLedger } = h.load('convex/lib/rentalRevenue.ts');
const { db, put } = h;
const jobs = [];
let beforeApply;
const ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) },
  runQuery: async (ref, args) => { assert.equal(ref, 'historicalCheckoutRecovery.candidate'); return state.candidate.handler({ db }, args); },
  runMutation: async (ref, args) => { assert.equal(ref, 'historicalCheckoutRecovery.apply'); if (beforeApply) await beforeApply(); return state.apply.handler(ctx, args); },
};
process.env.STRIPE_SECRET_KEY = 'sk_test_synthetic';
let sequence = 0;
function fixture({ deposit = 0, refund = 0, membership = false, paidAt = true } = {}) {
  const suffix = String(++sequence), booking = put('bookings', { status: 'confirmed', currency: 'GBP', total: membership ? 125.1 : 70,
    depositAmount: deposit, creditApplied: membership ? 20.9 : 0,
    stripeCheckoutSessionId: `cs_test_${suffix}`, stripePaymentIntentId: `pi_test_${suffix}`,
    ...(paidAt ? { checkoutPaidAt: now + 2000 } : {}) });
  const gross = membership ? 14410 : 7000;
  if (membership) {
    const account = put('accounts', { email: 'account@example.invalid' });
    const checkout = put('membership_checkouts', { state: 'complete', sessionId: booking.stripeCheckoutSessionId,
      initialCreditAppliedPence: 2090, initialCreditInvoiceId: 'in_fixture', subscriptionId: 'sub_fixture' });
    const grant = put('membership_credit_grants', { accountId: account._id, invoiceId: 'in_fixture', subscriptionId: 'sub_fixture',
      initialCreditAppliedPence: 2090, revokedPence: 0 });
    Object.assign(booking, { accountId: account._id, membershipCheckoutId: checkout._id, membershipCreditGrantId: grant._id,
      rentalPaidPence: 12510, membershipCreditApplied: 20.9, refundCreditApplied: 0, earnedCreditApplied: 0, creditAllocations: [] });
  }
  const charge = { id: `ch_test_${suffix}`, object: 'charge', livemode: false, paid: true, captured: true, disputed: false,
    payment_intent: booking.stripePaymentIntentId, currency: 'gbp', amount_captured: gross, amount_refunded: refund,
    balance_transaction: { id: `txn_capture_${suffix}`, object: 'balance_transaction', type: 'charge', currency: 'gbp', amount: gross,
      source: `ch_test_${suffix}`, created: now / 1000 } };
  provider.payment = { id: booking.stripePaymentIntentId, livemode: false, status: 'succeeded', currency: 'gbp', amount_received: gross, latest_charge: charge };
  provider.session = { id: booking.stripeCheckoutSessionId, livemode: false, status: 'complete', payment_status: 'paid', currency: 'gbp', amount_total: gross,
    mode: membership ? 'subscription' : 'payment', payment_intent: membership ? null : booking.stripePaymentIntentId,
    invoice: membership ? 'in_fixture' : null, subscription: membership ? 'sub_fixture' : null,
    metadata: { bookingId: booking._id, rentalPaidPence: String(membership ? 12510 : 7000), ...(membership ? { membershipCheckoutId: booking.membershipCheckoutId } : {}) } };
  provider.invoiceIntents = membership ? [booking.stripePaymentIntentId] : [];
  provider.refunds = refund ? [{ id: `re_test_${suffix}`, payment_intent: booking.stripePaymentIntentId, status: 'succeeded', currency: 'gbp', amount: refund,
    balance_transaction: { id: `txn_refund_${suffix}`, object: 'balance_transaction', type: 'refund', amount: -refund, currency: 'gbp', source: `re_test_${suffix}`, created: now / 1000 + 10 } }] : [];
  if (deposit && refund) booking.depositReturnReceipts = [{ paymentIntentId: booking.stripePaymentIntentId, stripeRefundId: `re_test_${suffix}`, status: 'succeeded', amountPence: refund }];
  return booking;
}
const recover = booking => action.recover.handler(ctx, { bookingId: booking._id, accountId: 'acct_example', livemode: false });

(async () => {
  const partial = fixture({ refund: 5101 });
  const result = await recover(partial);
  assert.deepEqual(result, { changed: true, refunds: 1 });
  let ledger = await bookingRentalCashLedger(ctx, partial);
  assert.equal(ledger.cashPence, 1899);
  assert.deepEqual(ledger.events.map(x => [x.kind, x.amountPence, x.occurredAt]), [['refund', -5101, now + 10000], ['payment', 7000, now]]);
  const revision = partial.rmv2Revision, count = (await db.query('rental_refunds').withIndex('by_booking', q => q.eq('bookingId', partial._id)).collect()).length;
  assert.deepEqual(await recover(partial), { changed: false, refunds: 1 });
  assert.equal(partial.rmv2Revision, revision, 'Replaying a recovery does not trigger a new sync');
  assert.equal((await db.query('rental_refunds').withIndex('by_booking', q => q.eq('bookingId', partial._id)).collect()).length, count);

  const deposit = fixture({ deposit: 50, refund: 5000, paidAt: false });
  await recover(deposit);
  ledger = await bookingRentalCashLedger(ctx, deposit);
  assert.equal(ledger.cashPence, 2000, 'A verified deposit return is not subtracted from rental cash');
  assert.equal(ledger.events[0].occurredAt, now);
  assert.equal(deposit.checkoutPaidAt, now, 'A missing paid timestamp is recovered from the original provider transaction');
  assert.equal((await db.query('rental_refunds').withIndex('by_booking', q => q.eq('bookingId', deposit._id)).collect()).length, 0);

  const member = fixture({ membership: true, paidAt: false });
  await recover(member);
  ledger = await bookingRentalCashLedger(ctx, member);
  assert.equal(ledger.cashPence, 12510, 'The membership fee is excluded from rental cash');
  assert.equal(ledger.creditPence, 2090, 'Only the invoice-linked, consumed membership credit is restored');
  assert.equal(member.checkoutCreditState, 'spent');

  const pendingStock = fixture({ refund: 1200 });
  Object.assign(pendingStock, { status: 'pending_verification', checkoutLocalStockStatus: 'unknown', rmv2SyncStatus: 'attention', rmv2SyncAttempts: 57 });
  const oldRefund = put('rental_refunds', { bookingId: pendingStock._id, requestId: 'legacy-refund', status: 'succeeded', amountPence: 1200,
    refundReceipts: [{ paymentIntentId: pendingStock.stripePaymentIntentId, stripeRefundId: provider.refunds[0].id, amountPence: 1200, status: 'succeeded' }] });
  await recover(pendingStock);
  assert.equal(pendingStock.status, 'pending_verification');
  assert.equal(pendingStock.checkoutLocalStockStatus, 'unknown', 'Financial reconciliation cannot bypass stock review');
  assert.equal(pendingStock.rmv2SyncStatus, 'attention');
  assert.equal(oldRefund.parts[0].stripeRefundId, provider.refunds[0].id, 'A saved legacy refund gains only its provider-proven allocation');
  assert.equal((await bookingRentalCashLedger(ctx, pendingStock)).cashPence, 5800);

  const cancelled = fixture({ refund: 7000 });
  cancelled.status = 'cancelled'; cancelled.cancellationDecision = { quote: { mode: 'no_refund', refundAmount: 0, creditAmount: 0 } };
  put('rental_cancellations', { bookingId: cancelled._id, status: 'succeeded' });
  put('cancellation_refund_observations', { bookingId: cancelled._id, paymentIntentId: cancelled.stripePaymentIntentId,
    refundId: provider.refunds[0].id, status: 'succeeded', createdAt: now + 10000 });
  put('rental_refund_success_receipts', { bookingId: cancelled._id, paymentIntentId: cancelled.stripePaymentIntentId,
    refundId: provider.refunds[0].id, eventId: 'evt_later_refund', succeededAt: now + 10000, amountPence: 7000, currency: 'GBP', livemode: false });
  await recover(cancelled);
  ledger = await bookingRentalCashLedger(ctx, cancelled);
  assert.equal(ledger.cashPence, 0, 'A verified later full refund corrects the earlier no-refund decision');
  assert.equal(ledger.events.length, 2);
  assert(ledger.events.every(event => event.occurredAt !== null), 'Both capture and refund use provider dates');
  assert.equal(cancelled.cancellationDecision.quote.mode, 'no_refund', 'Recovery records payment facts without rewriting the original decision');

  const wrongAccount = fixture(); provider.account = 'acct_other';
  await assert.rejects(() => recover(wrongAccount), /account mismatch/); provider.account = 'acct_example';
  assert.equal(wrongAccount.checkoutPaymentStatus, undefined);
  const wrongGross = fixture(); provider.payment.latest_charge.balance_transaction.amount--;
  await assert.rejects(() => recover(wrongGross), /balance transaction/); assert.equal(wrongGross.checkoutPaymentStatus, undefined);
  const duplicateOwner = fixture(); put('bookings', { stripePaymentIntentId: duplicateOwner.stripePaymentIntentId });
  await assert.rejects(() => recover(duplicateOwner), /not uniquely linked/); assert.equal(duplicateOwner.checkoutPaymentStatus, undefined);
  const missingRefund = fixture({ refund: 100 }); provider.refunds = [];
  await assert.rejects(() => recover(missingRefund), /refund totals/); assert.equal(missingRefund.checkoutPaymentStatus, undefined);
  const mixedRefund = fixture({ deposit: 50, refund: 100 }); mixedRefund.depositReturnReceipts = [];
  await assert.rejects(() => recover(mixedRefund), /allocation needs separate review/);
  assert.equal(mixedRefund.checkoutPaymentStatus, undefined);
  const oversizedDeposit = fixture({ deposit: 10, refund: 2000 });
  await assert.rejects(() => recover(oversizedDeposit), /exceed refundable security/);
  assert.equal(oversizedDeposit.checkoutPaymentStatus, undefined);
  const changed = fixture(); beforeApply = async () => { changed.total = 71; };
  await assert.rejects(() => recover(changed), /changed while Stripe was checked/); beforeApply = undefined;
  assert.equal(changed.checkoutPaymentStatus, undefined);
  const transfer = fixture(); transfer.activeDateStockTransferId = 'transfer';
  await assert.rejects(() => recover(transfer), /needs review/);
  assert(jobs.length >= 3);
  console.log('PASS historical checkout recovery: provider identity, capture, deposits, membership, refunds, replay and races');
})().catch(error => { console.error(error); process.exitCode = 1; });

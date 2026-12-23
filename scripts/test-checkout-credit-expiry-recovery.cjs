const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
const bookings = h.load('convex/bookings.ts');
const { availableCreditRows } = h.load('convex/lib/checkoutCredit.ts');
const ctx = { db: h.db, scheduler: { runAfter: async () => {} } };

async function fixture(label) {
  const account = h.put('accounts', { email: `${label}@example.invalid` });
  const credit = h.put('credits', { accountId: account._id, amount: 10, remaining: 10, kind: 'refund', currency: 'GBP', status: 'active', createdAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 });
  const booking = h.put('bookings', { accountId: account._id, guestEmail: account.email, status: 'pending_payment', stripeCheckoutSessionId: `cs_${label}`, creditApplied: 10, creditAllocations: [{ creditId: credit._id, amount: 10, kind: 'refund' }] });
  const available = async () => (await availableCreditRows(ctx, account._id))[0].availablePence;
  return { booking, credit, available };
}

(async () => {
  const unpaid = await fixture('unpaid-credit');
  assert.equal(await unpaid.available(), 0, 'An open checkout reserves its account credit');
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, { bookingId: unpaid.booking._id, sessionId: unpaid.booking.stripeCheckoutSessionId }), false, 'A session without terminal provider evidence cannot release credit');
  assert.equal(await unpaid.available(), 0);
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, { bookingId: unpaid.booking._id, sessionId: unpaid.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' }), true);
  assert.equal(await unpaid.available(), 1000, 'Provider-confirmed unpaid expiry releases the original credit once');
  assert.equal(unpaid.credit.remaining, 10);
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, { bookingId: unpaid.booking._id, sessionId: unpaid.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' }), false);

  const paid = await fixture('paid-credit');
  await h.db.patch(paid.booking._id, { checkoutPaidAt: Date.now(), checkoutPaymentStatus: 'paid', stripePaymentIntentId: 'pi_fixture' });
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, { bookingId: paid.booking._id, sessionId: paid.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' }), false, 'A paid receipt racing expiry keeps the reservation');
  assert.equal(await paid.available(), 0);
  await h.db.patch(paid.booking._id, { status: 'pending_verification' });
  assert.equal(await paid.available(), 0, 'Paid-but-unverified recovery continues to reserve credit');
  assert.equal(paid.credit.remaining, 10, 'Reservation is not mistaken for an already-consumed debit');
  const orphan = await fixture('orphan-extension');
  const extension = h.put('booking_change_requests', { bookingId: orphan.booking._id, type: 'extend', status: 'awaiting_payment' });
  const baseHold = h.put('reservations', { bookingId: orphan.booking._id, source: 'site', status: 'hold' });
  const extensionHold = h.put('reservations', { bookingId: orphan.booking._id, source: 'site', status: 'hold', extensionRequestId: extension._id });
  const expiry = { bookingId: orphan.booking._id, sessionId: orphan.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' };
  await assert.rejects(bookings.expireUnpaidPending.handler(ctx, expiry), /unresolved rental operation/i);
  assert.equal(orphan.booking.status, 'pending_payment');
  assert.ok(await h.db.get(baseHold._id));
  assert.ok(await h.db.get(extensionHold._id));
  assert.equal(await orphan.available(), 0, 'Unresolved amendment stock also preserves checkout credit');
  await h.db.patch(extensionHold._id, { status: 'cancelled' });
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, expiry), true);
  assert.equal(await h.db.get(baseHold._id), null);
  assert.equal((await h.db.get(extensionHold._id)).status, 'cancelled');
  const rejected = await fixture('rejected-orphan');
  await h.db.patch(rejected.booking._id, { stripeCheckoutSessionId: undefined });
  const rejectedExtension = h.put('booking_change_requests', { bookingId: rejected.booking._id, type: 'extend', status: 'awaiting_payment' });
  const rejectedHold = h.put('reservations', { bookingId: rejected.booking._id, source: 'site', status: 'hold', extensionRequestId: rejectedExtension._id });
  await assert.rejects(bookings.checkoutCreationRejected.handler(ctx, { bookingId: rejected.booking._id }), /unresolved rental operation/i);
  assert.equal(rejected.booking.status, 'pending_payment');
  assert.equal(rejectedHold.status, 'hold');
  assert.equal(await rejected.available(), 0);
  await h.db.patch(rejectedHold._id, { status: 'cancelled' });
  await bookings.checkoutCreationRejected.handler(ctx, { bookingId: rejected.booking._id });
  assert.equal(rejected.booking.status, 'cancelled');
  assert(Number.isSafeInteger(rejected.booking.checkoutCreationRejectedAt), 'A definitively rejected unbound checkout records its terminal proof for photo retention');
  assert.equal(rejected.booking.checkoutExpiredAt, undefined, 'Rejection does not masquerade as a Stripe session expiry');
  for (const method of ['expire', 'rejected']) {
    const linked = await fixture(`confirmed-amendment-${method}`);
    if (method === 'rejected') await h.db.patch(linked.booking._id, { stripeCheckoutSessionId: undefined });
    const linkedStock = h.put('reservations', { bookingId: linked.booking._id, source: 'site', status: 'confirmed', extensionRequestId: 'booking_change_requests-orphan' });
    const close = method === 'expire'
      ? () => bookings.expireUnpaidPending.handler(ctx, { bookingId: linked.booking._id, sessionId: linked.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' })
      : () => bookings.checkoutCreationRejected.handler(ctx, { bookingId: linked.booking._id });
    await assert.rejects(close(), /inventory reference needs reconciliation/);
    assert.equal(linked.booking.status, 'pending_payment');assert.equal(linkedStock.status, 'confirmed');assert.equal(await linked.available(), 0);
  }
  for (const method of ['expire', 'rejected']) {
    const pendingSwap = await fixture(`manager-swap-${method}`);
    if (method === 'rejected') await h.db.patch(pendingSwap.booking._id, { stripeCheckoutSessionId: undefined });
    const swap = h.put('rental_item_swaps', { bookingId: pendingSwap.booking._id, status: 'accepted' });
    const close = method === 'expire'
      ? () => bookings.expireUnpaidPending.handler(ctx, { bookingId: pendingSwap.booking._id, sessionId: pendingSwap.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' })
      : () => bookings.checkoutCreationRejected.handler(ctx, { bookingId: pendingSwap.booking._id });
    await assert.rejects(close(), /equipment change is still settling/);
    assert.equal(pendingSwap.booking.status, 'pending_payment');assert.equal(swap.status, 'accepted');assert.equal(await pendingSwap.available(), 0);
  }
  for (const marker of [{ checkoutPaidAt: Date.now() }, { checkoutPaymentStatus: 'paid' }, { checkoutPaymentStatus: 'no_payment_required' }]) {
    const recorded = await fixture(`recorded-${Object.keys(marker)[0]}-${marker.checkoutPaymentStatus ?? 'time'}`);
    await h.db.patch(recorded.booking._id, { stripeCheckoutSessionId: undefined, ...marker });
    const recordedHold = h.put('reservations', { bookingId: recorded.booking._id, source: 'site', status: 'hold' });
    await bookings.checkoutCreationRejected.handler(ctx, { bookingId: recorded.booking._id });
    assert.equal(recorded.booking.status, 'pending_payment', 'A create failure never closes a booking with recorded payment evidence');
    assert.equal(recordedHold.status, 'hold');
    assert.equal(await recorded.available(), 0);
  }
  // A stale status must never override a committed payment or credit receipt.
  for (const [label, marker] of [
    ['confirmed', { paidConfirmedAt: Date.now() }],
    ['spent', { checkoutCreditState: 'spent' }],
    ['draft-credit', { draftCreditSettlement: { state: 'reserved' } }],
  ]) for (const method of ['expire', 'rejected']) {
    const stale = await fixture('stale-' + label + '-' + method);
    await h.db.patch(stale.booking._id, { ...marker, ...(method === 'rejected' ? { stripeCheckoutSessionId: undefined } : {}) });
    const hold = h.put('reservations', { bookingId: stale.booking._id, source: 'site', status: 'hold' });
    if (method === 'expire') assert.equal(await bookings.expireUnpaidPending.handler(ctx, {
      bookingId: stale.booking._id, sessionId: stale.booking.stripeCheckoutSessionId, sessionStatus: 'expired', paymentStatus: 'unpaid',
    }), false);
    else await bookings.checkoutCreationRejected.handler(ctx, { bookingId: stale.booking._id });
    assert.equal(stale.booking.status, 'pending_payment', 'Recorded settlement evidence preserves the booking');
    assert.equal(hold.status, 'hold', 'Recorded settlement evidence preserves inventory');
    assert.equal(await stale.available(), 0, 'Recorded settlement evidence prevents credit release');
  }
  console.log('PASS checkout credit expiry: terminal evidence, released unpaid credit, idempotency and paid/pending-verification reservation safety.');
})().catch(error => { console.error(error); process.exitCode = 1; });

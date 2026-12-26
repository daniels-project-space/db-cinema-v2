const assert = require('node:assert/strict');
const Stripe = require('stripe');
const { load, db, put, tables, setMock } = require('./lib/rentalTestHarness.cjs');
const signingSecret = 'whsec_addition_revenue_fixture';
const stripeSigning = new Stripe('sk_test_fixture').webhooks;
const sessions = new Map();
const refunds = new Map();
const intents = new Map();
let sessionReads = 0;
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
process.env.STRIPE_WEBHOOK_SECRET = signingSecret;
setMock('stripe', { default: class {
  webhooks = stripeSigning;
  checkout = { sessions: { retrieve: async id => {
    sessionReads += 1;
    if (!sessions.has(id)) throw Error('Fixture Stripe session temporarily unavailable');
    return sessions.get(id);
  } } };
  refunds = { retrieve: async id => refunds.get(id), list: async function* () {} };
  paymentIntents = { retrieve: async id => intents.get(id) };
} });
const { bookingRentalRevenueBreakdown, bookingRentalCashLedger } = load('convex/lib/rentalRevenue.ts');
const state = load('convex/rentalAdditionState.ts');
const { markPaid } = state;
const { captureStripeSuccessReceipt } = load('convex/rentalAdditions.ts');
const { stripeWebhook } = load('convex/checkout.ts');
const bookings = load('convex/bookings.ts');
const refundAlerts = load('convex/cancellationRefundAlerts.ts');
const operationPayments = load('convex/rentalOperationPaymentReceipts.ts');

const booking = put('bookings', { status: 'confirmed', total: 100, depositAmount: 0, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, stripePaymentIntentId: 'pi_original' });
const addition = put('rental_additions', { bookingId: booking._id, status: 'awaiting_payment', lineTotal: 5, securityCharge: 0, cardDuePence: 500, sessionId: 'cs_addition' });
const events = [];
const ctx = { db, scheduler: { runAfter: async (...args) => events.push(args) } };
const revenue = () => bookingRentalRevenueBreakdown(ctx, booking);

async function signedReceiptCases() {
  const at = Math.floor(Date.now() / 1000) - 60;
  const receipts = () => tables.get('rental_addition_payment_receipts') ?? [];
  const actionCtx = {
    ...ctx,
    runAction: async (ref, args) => {
      if (ref === 'rentalAdditions.captureStripeSuccessReceipt') return captureStripeSuccessReceipt.handler(actionCtx, args);
      if (ref === 'rentalAdditions.finalizePaid') {
        const session = sessions.get(args.sessionId);
        return markPaid.handler(ctx, { id: args.id, paymentIntentId: session.payment_intent, amountPence: session.amount_total, receiptSessionId: session.id });
      }
      throw Error(`Unexpected fixture action ${ref}`);
    },
    runQuery: async (ref, args) => {
      assert.equal(ref, 'rentalAdditionState.stripeSuccessReceiptTarget');
      return state.stripeSuccessReceiptTarget.handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      assert.equal(ref, 'rentalAdditionState.recordStripeSuccessReceipt');
      return state.recordStripeSuccessReceipt.handler(ctx, args);
    },
  };
  function paymentFixture(tag, overrides = {}) {
    const row = put('rental_additions', {
      bookingId: booking._id, createdAt: (at - 300) * 1000, status: 'awaiting_payment',
      lineTotal: 5, securityCharge: 0, cardDuePence: 500, sessionId: `cs_${tag}`, ...overrides,
    });
    const intent = { id: `pi_${tag}`, object: 'payment_intent', status: 'succeeded', currency: 'gbp', livemode: false,
      amount_received: 500, metadata: { rentalAdditionId: row._id, bookingId: booking._id, cardDuePence: '500', creditAppliedPence: '0' } };
    const session = { id: row.sessionId, mode: 'payment', status: 'open', payment_status: 'unpaid', currency: 'gbp', amount_total: 500, livemode: false,
      payment_intent: intent.id, metadata: { rentalAdditionId: row._id, additionBookingId: booking._id, cardDuePence: '500', creditAppliedPence: '0' } };
    sessions.set(row.sessionId, session);
    return { row, session, intent, event: { id: `evt_${tag}`, type: 'payment_intent.succeeded', created: at, livemode: false, data: { object: intent } } };
  }
  const call = (event, sign = true) => {
    const body = JSON.stringify(event);
    const sig = sign ? stripeSigning.generateTestHeaderString({ payload: body, secret: signingSecret }) : 'forged';
    return stripeWebhook.handler(actionCtx, { body, sig });
  };

  const early = paymentFixture('early');
  assert.equal(await call(early.event, false), false, 'unsigned successes cannot persist a date');
  assert.equal(receipts().length, 0);
  const firstReads = sessionReads;
  assert.equal(await call(early.event), true);
  assert.deepEqual(receipts().map(receipt => [receipt.additionId, receipt.succeededAt, receipt.amountPence]), [[early.row._id, at * 1000, 500]]);
  assert.equal(early.row.status, 'awaiting_payment', 'receipts do not complete or alter the checkout');
  await call(early.event);
  await call({ ...early.event, id: 'evt_conflicting', created: at + 1 });
  assert.equal(receipts().length, 1);
  assert.equal(receipts()[0].succeededAt, at * 1000, 'later deliveries cannot overwrite the first verified event');
  assert.equal(sessionReads, firstReads + 1, 'signed replay does not refetch the already bound session');

  const late = paymentFixture('late');
  sessions.delete(late.row.sessionId);
  await assert.rejects(call(late.event), /temporarily unavailable/);
  Object.assign(late.session, { status: 'complete', payment_status: 'paid' });
  sessions.set(late.row.sessionId, late.session);
  assert.equal(await call({ id: 'evt_checkout_completion', type: 'checkout.session.completed', data: { object: late.session } }), true);
  assert.equal(late.row.status, 'paid', 'the checkout completion path succeeds separately from timestamp delivery');
  assert.equal(receipts().length, 1, 'checkout completion alone cannot assign a success event date');
  assert.equal(await call(late.event), true);
  assert.equal(receipts()[1].eventId, late.event.id, 'signed success can be recorded after checkout completion');

  const notVisible = paymentFixture('not_visible');
  notVisible.session.payment_intent = null;
  await assert.rejects(call(notVisible.event), /not visible/);
  notVisible.session.payment_intent = notVisible.intent.id;
  assert.equal(await call(notVisible.event), true);
  assert.equal(receipts().length, 3, 'out-of-order provider visibility can be retried');

  for (const [tag, change] of [
    ['foreign_account', fixture => { fixture.event.account = 'acct_other'; }],
    ['wrong_mode', fixture => { fixture.session.livemode = true; }],
    ['wrong_booking', fixture => { fixture.intent.metadata.bookingId = 'bookings-foreign'; }],
    ['wrong_amount', fixture => { fixture.intent.amount_received = 600; fixture.intent.metadata.cardDuePence = '600'; }],
    ['wrong_intent', fixture => { fixture.session.payment_intent = 'pi_foreign'; }],
    ['wrong_session', fixture => { fixture.session.metadata.rentalAdditionId = 'rental_additions-foreign'; }],
    ['outside_receipt_window', fixture => { fixture.event.created = at - 600; }],
    ['draft', fixture => { fixture.row.draftReplacement = true; }],
    ['no_date', fixture => { delete fixture.event.created; }],
  ]) {
    const fixture = paymentFixture(tag);
    change(fixture);
    assert.equal(await call(fixture.event), true);
    assert.equal(receipts().length, 3, tag);
  }
  assert.equal(addition.paymentIntentId, 'pi_addition');
  assert(receipts().every(receipt => receipt.additionId !== addition._id), 'undated historical receipts stay unknown');
  assert.doesNotMatch(JSON.stringify(early.row), /evt_early|succeededAt/, 'receipt evidence is separate from the renter-facing addition');
  console.log('PASS signed add-on receipt dates: authentication, event ordering, retry, replay, and foreign evidence rejection');
}

async function signedCheckoutAndRefundDateCases() {
  const at = Math.floor(Date.now() / 1000) - 60;
  const original = put('bookings', {
    _creationTime: (at - 300) * 1000, status: 'pending_payment', currency: 'GBP',
    stripeCheckoutSessionId: 'cs_dated_original', checkoutExpectedAmountPence: 10000,
  });
  const meta = { bookingId: original._id, rentalPaidPence: '10000' };
  const payment = { id: 'pi_dated_original', object: 'payment_intent', status: 'succeeded',
    currency: 'gbp', livemode: false, amount_received: 10000, metadata: meta };
  const session = { id: original.stripeCheckoutSessionId, mode: 'payment', status: 'open', payment_status: 'unpaid',
    currency: 'gbp', amount_total: 10000, livemode: false, payment_intent: null, metadata: meta };
  sessions.set(session.id, session);
  intents.set(payment.id, payment);
  const actionCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      assert.equal(ref, 'bookings.stripeCheckoutSuccessTarget');
      return bookings.stripeCheckoutSuccessTarget.handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      if (ref === 'bookings.recordStripeCheckoutSuccessReceipt')
        return bookings.recordStripeCheckoutSuccessReceipt.handler(ctx, args);
      assert.equal(ref, 'cancellationRefundAlerts.observe');
      return refundAlerts.observe.handler(ctx, args);
    },
    runAction: async ref => assert.ok(['securityCharges.refundWebhook', 'filmFundPayments.reconcileRefund', 'filmFundChallengePayments.reconcileRefund'].includes(ref)),
  };
  const send = async (event, signed = true) => {
    const body = JSON.stringify(event);
    const sig = signed ? stripeSigning.generateTestHeaderString({ payload: body, secret: signingSecret }) : 'forged';
    return stripeWebhook.handler(actionCtx, { body, sig });
  };
  const charge = { id: 'evt_dated_original', type: 'payment_intent.succeeded', created: at, livemode: false, data: { object: payment } };
  const captures = () => tables.get('rental_checkout_payment_receipts') ?? [];
  assert.equal(await send(charge, false), false);
  await assert.rejects(send(charge), /not visible/);
  session.payment_intent = 'pi_foreign_original';
  await send(charge);
  assert.equal(captures().length, 0, 'foreign checkout intent cannot date the booking');
  session.payment_intent = payment.id;
  session.metadata = { ...meta, pendingAdditionId: 'rental_additions-other' };
  await send(charge);
  assert.equal(captures().length, 0, 'a draft replacement is not an ordinary original charge');
  session.metadata = meta;
  await send(charge);
  await send(charge);
  await send({ ...charge, id: 'evt_later_original', created: at + 1 });
  assert.deepEqual(captures().map(receipt => [receipt.eventId, receipt.succeededAt]), [[charge.id, at * 1000]]);
  assert.equal(original.checkoutPaidAt, undefined, 'the signed date does not settle the booking');
  assert.equal(original.status, 'pending_payment');
  Object.assign(original, { stripePaymentIntentId: payment.id, checkoutPaymentStatus: 'paid', status: 'confirmed' });

  const refund = { id: 're_dated_fixture', object: 'refund', amount: 1500, currency: 'gbp',
    status: 'succeeded', payment_intent: payment.id, created: at - 86400, metadata: {} };
  refunds.set(refund.id, refund);
  const refundEvent = (type, object, previousStatus, created = at) => ({
    id: 'evt_refund_' + created, type, created, livemode: false, data: {
      object, ...(previousStatus ? { previous_attributes: { status: previousStatus } } : {}),
    },
  });
  const refundReceipts = () => tables.get('rental_refund_success_receipts') ?? [];
  await send(refundEvent('refund.created', { ...refund, status: 'pending' }, undefined, refund.created));
  assert.equal(refundReceipts().length, 0, 'a later successful read cannot date a signed pending refund');
  await send(refundEvent('refund.updated', refund));
  assert.equal(refundReceipts().length, 0, 'a metadata update without a status transition cannot date a refund');
  await send({ ...refundEvent('refund.updated', refund, 'pending'), account: 'acct_foreign' });
  await send(refundEvent('refund.updated', { ...refund, payment_intent: 'pi_wrong_refund' }, 'pending'));
  await send(refundEvent('refund.updated', { ...refund, amount: 1600 }, 'pending'));
  assert.equal(refundReceipts().length, 0, 'foreign ownership, intent or amount cannot establish a date');
  const settled = refundEvent('refund.updated', refund, 'pending');
  await send(settled);
  await send(settled);
  await send(refundEvent('refund.updated', refund, 'requires_action', at + 1));
  assert.deepEqual(refundReceipts().map(receipt => [receipt.refundId, receipt.eventId, receipt.succeededAt]), [[refund.id, settled.id, at * 1000]]);
  assert.notEqual(refund.created * 1000, refundReceipts()[0].succeededAt, 'the success timestamp is independent of request creation');

  Object.assign(original, { total: 100, depositAmount: 0, checkoutPaymentAmountPence: 10000, checkoutPaymentCurrency: 'GBP' });
  put('rental_refunds', {
    bookingId: original._id, status: 'succeeded', amountPence: 1500, stripeRefundId: refund.id,
    allocations: [{ paymentIntentId: payment.id, amountPence: 1500 }],
  });
  const ledger = await bookingRentalCashLedger(ctx, original);
  assert.equal(ledger.cashPence, 8500);
  assert.deepEqual(ledger.events.map(event => [event.kind, event.amountPence, event.occurredAt]),
    [['refund', -1500, at * 1000], ['payment', 10000, at * 1000]],
    'the rental cash ledger consumes the actual private receipts written by signed webhook handlers');

  const instant = { ...refund, id: 're_unmatched_fixture', payment_intent: 'pi_unmatched_fixture' };
  refunds.set(instant.id, instant);
  intents.set(instant.payment_intent, { ...payment, id: instant.payment_intent, metadata: {} });
  await send(refundEvent('refund.created', instant, undefined, at + 2));
  const unmatched = (tables.get('cancellation_unmatched_refund_observations') ?? []).find(row => row.refundId === instant.id);
  assert.equal(unmatched.stripeSuccess.succeededAt, (at + 2) * 1000, 'an early proof waits for a verified booking binding');
  assert.equal(refundReceipts().length, 1);
  const linked = put('bookings', { stripePaymentIntentId: instant.payment_intent });
  await refundAlerts.retryUnmatched.handler(ctx, { id: unmatched._id });
  assert.equal(refundReceipts()[1].bookingId, linked._id);
  assert.equal(refundReceipts()[1].succeededAt, (at + 2) * 1000);
  console.log('PASS signed original checkout and refund success dates: early delivery, replay, delayed provider read, foreign evidence, and later booking binding');
}

async function signedDeliveryDateCases() {
  const at = Math.floor(Date.now() / 1000) - 60;
  const settledBooking = put('bookings', {
    status: 'confirmed', total: 100, depositAmount: 0, checkoutPaymentStatus: 'paid',
    checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, stripePaymentIntentId: 'pi_delivery_base',
  });
  const delivery = put('rental_delivery_quotes', {
    bookingId: settledBooking._id, accountId: 'delivery-fixture-account', deliveryLegs: 'one_way',
    status: 'creating_checkout', acceptedAt: (at - 300) * 1000,
    amountPence: 1200, cardDuePence: 1200, creditAppliedPence: 0,
  });
  const metadata = {
    purpose: 'rental_delivery', rentalDeliveryQuoteId: delivery._id, bookingId: settledBooking._id,
    cardDuePence: '1200', creditAppliedPence: '0',
  };
  const payment = { id: 'pi_delivery_date', object: 'payment_intent', status: 'succeeded',
    amount_received: 1200, currency: 'gbp', livemode: false, metadata };
  const checkout = { id: 'cs_delivery_date', mode: 'payment', status: 'open', payment_status: 'unpaid',
    currency: 'gbp', amount_total: 1200, livemode: false, payment_intent: null, metadata };
  const paidEvent = { id: 'evt_delivery_date', type: 'payment_intent.succeeded', created: at,
    livemode: false, data: { object: payment } };
  const receipts = () => tables.get('rental_operation_payment_receipts') ?? [];
  const actionCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      assert.equal(ref, 'rentalOperationPaymentReceipts.deliveryTarget');
      return operationPayments.deliveryTarget.handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      assert.equal(ref, 'rentalOperationPaymentReceipts.recordDeliverySuccess');
      return operationPayments.recordDeliverySuccess.handler(ctx, args);
    },
  };
  const send = (event, signed = true) => {
    const body = JSON.stringify(event);
    const sig = signed ? stripeSigning.generateTestHeaderString({ payload: body, secret: signingSecret }) : 'forged';
    return stripeWebhook.handler(actionCtx, { body, sig });
  };
  assert.equal(await send(paidEvent, false), false);
  assert.equal(receipts().length, 0);
  await assert.rejects(send(paidEvent), /not bound yet/);
  Object.assign(delivery, { status: 'checkout_open', checkoutSessionId: checkout.id });
  sessions.set(checkout.id, checkout);
  await assert.rejects(send(paidEvent), /not visible/);
  checkout.payment_intent = payment.id;
  for (const foreignSession of [
    { ...checkout, metadata: { ...metadata, bookingId: 'bookings-foreign' } },
    { ...checkout, amount_total: 1300 },
    { ...checkout, payment_intent: 'pi_delivery_foreign' },
    { ...checkout, livemode: true },
  ]) {
    sessions.set(checkout.id, foreignSession);
    assert.equal(await send(paidEvent), true);
    assert.equal(receipts().length, 0);
  }
  sessions.set(checkout.id, checkout);
  await send({ ...paidEvent, account: 'acct_foreign' });
  await send({ ...paidEvent, created: at - 900 });
  assert.equal(receipts().length, 0);
  await send(paidEvent);
  const readsAfter = sessionReads;
  await send(paidEvent);
  await send({ ...paidEvent, id: 'evt_delivery_later', created: at + 1 });
  assert.equal(sessionReads, readsAfter, 'Replay does not refetch the already bound Stripe session');
  assert.deepEqual(receipts().map(row => [row.operation, row.operationId, row.succeededAt]), [['delivery', delivery._id, at * 1000]]);
  assert.equal(delivery.status, 'checkout_open', 'Signed date never applies fulfilment');
  assert.deepEqual((await bookingRentalCashLedger(ctx, settledBooking)).events.map(event => event.paymentIntentId),
    ['pi_delivery_base'], 'A date cannot add an unsettled delivery to rental revenue');
  Object.assign(delivery, { status: 'paid', paymentIntentId: payment.id, cardPaidPence: 1200 });
  assert.deepEqual(await bookingRentalCashLedger(ctx, settledBooking), { complete: false });
  put('rental_delivery_receipts', { quoteId: delivery._id, bookingId: settledBooking._id,
    accountId: delivery.accountId, deliveryLegs: 'one_way', amountPence: 1200, cardPaidPence: 1200,
    creditAppliedPence: 0, issuedAt: at * 1000 });
  const settled = await bookingRentalCashLedger(ctx, settledBooking);
  assert.equal(settled.cashPence, 11200);
  assert.deepEqual(settled.events.map(event => [event.amountPence, event.occurredAt]), [[10000, null], [1200, at * 1000]]);
  assert.doesNotMatch(JSON.stringify(delivery), /evt_delivery_date|succeededAt/);
  console.log('PASS signed standalone delivery dates bind to Checkout and count only when delivery is finalized');
}

async function signedExtensionDateCases() {
  const at = Math.floor(Date.now() / 1000) - 60;
  const rental = put('bookings', {
    status: 'confirmed', total: 100, depositAmount: 0, checkoutPaymentStatus: 'paid',
    checkoutPaymentCurrency: 'GBP', checkoutPaymentAmountPence: 10000, stripePaymentIntentId: 'pi_extension_base',
  });
  const receipts = () => (tables.get('rental_operation_payment_receipts') ?? []).filter(row => row.operation === 'extension');
  const actionCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      assert.equal(ref, 'rentalOperationPaymentReceipts.extensionTarget');
      return operationPayments.extensionTarget.handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      assert.equal(ref, 'rentalOperationPaymentReceipts.recordExtensionSuccess');
      return operationPayments.recordExtensionSuccess.handler(ctx, args);
    },
  };
  const send = (event, signed = true) => {
    const body = JSON.stringify(event);
    const sig = signed ? stripeSigning.generateTestHeaderString({ payload: body, secret: signingSecret }) : 'forged';
    return stripeWebhook.handler(actionCtx, { body, sig });
  };
  const cases = (suffix, status) => {
    const paymentIntentId = `pi_extension_${suffix}`;
    const request = put('booking_change_requests', {
      bookingId: rental._id, type: 'extend', status,
      approvedAt: (at - 300) * 1000, priceDelta: 40, cardDuePence: 4000,
      ...(status === 'applied' ? { paymentIntentId, cardPaidPence: 4000, paidAt: Date.now() } : {}),
    });
    const metadata = { changeRequestId: request._id, cardDuePence: '4000', creditAppliedPence: '0' };
    const checkout = {
      id: `cs_test_extension_${suffix}`, mode: 'payment', status: 'open', payment_status: 'unpaid',
      currency: 'gbp', livemode: false, amount_total: 4000, payment_intent: null, metadata,
    };
    const payment = {
      id: paymentIntentId, object: 'payment_intent', status: 'succeeded', currency: 'gbp',
      livemode: false, amount_received: 4000, metadata,
    };
    const event = {
      id: `evt_extension_${suffix}`, type: 'payment_intent.succeeded', created: at,
      livemode: false, data: { object: payment },
    };
    return { request, checkout, event, payment };
  };
  const first = cases('before_fulfilment', 'approved');
  assert.equal(await send(first.event, false), false);
  assert.equal(await send({ ...first.event, account: 'acct_foreign' }), true);
  assert.equal(await send({ ...first.event, created: at - 900 }), true);
  await assert.rejects(send(first.event), /not bound yet/);
  Object.assign(first.request, { status: 'awaiting_payment', stripePaymentLinkId: first.checkout.id });
  sessions.set(first.checkout.id, first.checkout);
  await assert.rejects(send(first.event), /not visible/);
  first.checkout.payment_intent = first.payment.id;
  for (const mismatch of [
    { ...first.checkout, metadata: { ...first.checkout.metadata, creditAppliedPence: '100' } },
    { ...first.checkout, metadata: { ...first.checkout.metadata, changeRequestId: 'foreign' } },
    { ...first.checkout, currency: 'usd' },
    { ...first.checkout, livemode: true },
    { ...first.checkout, amount_total: 5000 },
    { ...first.checkout, payment_intent: 'pi_unrelated' },
  ]) {
    sessions.set(first.checkout.id, mismatch);
    assert.equal(await send(first.event), true);
  }
  sessions.set(first.checkout.id, first.checkout);
  assert.equal(await send({ ...first.event, data: { object: { ...first.payment, metadata: { ...first.payment.metadata, creditAppliedPence: '500' } } } }), true);
  const reschedule = put('booking_change_requests', { type: 'reschedule', bookingId: rental._id });
  for (const invalidTarget of ['unknown', reschedule._id]) {
    assert.equal(await send({ ...first.event, data: { object: { ...first.payment, metadata: { ...first.payment.metadata, changeRequestId: invalidTarget } } } }), true);
  }
  assert.equal(receipts().length, 0);
  const queueBefore = events.length;
  assert.equal(await send(first.event), true);
  assert.equal(first.request.status, 'awaiting_payment');
  assert.equal((await bookingRentalCashLedger(ctx, rental)).cashPence, 10000);
  assert.equal(events.length, queueBefore, 'An early receipt does not queue premature fulfilment or projection');
  Object.assign(first.request, { status: 'applied', cardPaidPence: 4000, paymentIntentId: first.payment.id, paidAt: Date.now() });
  const readsAfter = sessionReads;
  assert.equal(await send(first.event), true);
  assert.equal(sessionReads, readsAfter);
  assert.equal(events.length, queueBefore, 'Webhook replays do not queue another revision');
  assert.deepEqual((await bookingRentalCashLedger(ctx, rental)).events.map(event => [event.amountPence, event.occurredAt]),
    [[10000, null], [4000, at * 1000]]);

  const second = cases('after_fulfilment', 'applied');
  second.request.stripePaymentLinkId = second.checkout.id;
  Object.assign(second.checkout, { status: 'complete', payment_status: 'paid', payment_intent: second.payment.id });
  sessions.set(second.checkout.id, second.checkout);
  assert.equal(await send(second.event), true);
  assert.equal(rental.rmv2Revision, 1, 'A late receipt queues the new cash timings to Rental Manager');
  assert.deepEqual(events.slice(queueBefore).map(([, target]) => target), ['rmv2_webhook.push']);
  assert.deepEqual(receipts().map(row => [row.operationId, row.succeededAt]), [[first.request._id, at * 1000], [second.request._id, at * 1000]]);
  assert.deepEqual((await bookingRentalCashLedger(ctx, rental)).events.map(event => [event.amountPence, event.occurredAt]),
    [[10000, null], [4000, at * 1000], [4000, at * 1000]]);
  console.log('PASS signed funded extension date bound before or after fulfilment, with one late Manager refresh');
}

(async () => {
  assert.deepEqual(await revenue(), { complete: true, cashPence: 10000, creditPence: 0 });
  await markPaid.handler(ctx, { id: addition._id, paymentIntentId: 'pi_addition', amountPence: 500, receiptSessionId: 'cs_addition' });
  assert.deepEqual(await revenue(), { complete: false }, 'Captured but unapplied additions must not disappear from a complete projection');
  assert.equal(booking.rmv2Revision, 1);
  await markPaid.handler(ctx, { id: addition._id, paymentIntentId: 'pi_addition', amountPence: 500, receiptSessionId: 'cs_addition' });
  assert.equal(booking.rmv2Revision, 1, 'Payment replay does not queue another revision');
  addition.status = 'applied';
  assert.deepEqual(await revenue(), { complete: true, cashPence: 10500, creditPence: 0 });
  addition.status = 'refunded';
  assert.deepEqual(await revenue(), { complete: false }, 'Unverified refund evidence cannot erase a captured payment');
  assert(events.some(([, target]) => target === 'rmv2_webhook.push'));
  console.log('PASS addition captured-payment revenue fence and revision replay');
  await signedReceiptCases();
  await signedCheckoutAndRefundDateCases();
  await signedDeliveryDateCases();
  await signedExtensionDateCases();
})().catch(error => { console.error(error); process.exitCode = 1; });

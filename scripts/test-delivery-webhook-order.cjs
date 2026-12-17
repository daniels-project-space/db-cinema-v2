const assert = require("node:assert/strict");
const { load, setMock, db, put } = require("./lib/rentalTestHarness.cjs");

let session, intent, providerError;
setMock("stripe", { default: class Stripe {
  constructor() { this.checkout = { sessions: { retrieve: async () => session } }; this.paymentIntents = { retrieve: async () => { if (providerError) throw Error("Stripe unavailable"); return intent; } }; }
} });
process.env.STRIPE_SECRET_KEY = "test-only";
const delivery = load("convex/rentalDelivery.ts");
const { finalize: finalizeCheckout } = load("convex/checkout.ts");
const quote = { _id: "quote-1", bookingId: "booking-1", checkoutSessionId: "cs_test_1", acceptedAt: 1, status: "checkout_open", cardDuePence: 1800 };
const calls = [];
const context = {
  runQuery: async () => ({ quote }),
  runMutation: async (ref, args) => { calls.push({ ref, args }); return true; },
  runAction: async (ref, args) => { calls.push({ ref, args }); return {}; },
};
const args = { id: quote._id, sessionId: quote.checkoutSessionId };
const base = { id: args.sessionId, mode: 'payment', metadata: { purpose: 'rental_delivery', rentalDeliveryQuoteId: args.id, bookingId: quote.bookingId }, currency: "gbp", amount_total: 1800 };

(async () => {
  session = { ...base, status: "complete", payment_status: "paid" };
  for (const [result, expected] of [
    [{ bookingId: quote.bookingId, paid: true }, "confirmed"],
    [{ bookingId: quote.bookingId, paid: true, review: true }, "review"],
  ]) {
    const outcome = await finalizeCheckout.handler({
      runAction: async (ref, payload) => {
        assert.equal(ref, "rentalDelivery.finalizePaid");
        assert.deepEqual(payload, args);
        return result;
      },
    }, { sessionId: args.sessionId });
    assert.deepEqual(outcome, { bookingId: quote.bookingId, paid: true, deliveryStatus: expected });
  }

  const deliverySession = session;
  const extensionId = "change-request-1";
  session = { ...base, status: "complete", payment_status: "paid", metadata: { changeRequestId: extensionId, bookingId: quote.bookingId } };
  for (const [closed, expected] of [[false, "applied"], [true, "not_applied"]]) {
    const outcome = await finalizeCheckout.handler({
      runAction: async (ref, payload) => {
        assert.equal(ref, "rentalExtensionPayments.finalize");
        assert.deepEqual(payload, { sessionId: args.sessionId });
        return { bookingId: quote.bookingId, paid: true, closed };
      },
    }, { sessionId: args.sessionId });
    assert.deepEqual(outcome, { bookingId: quote.bookingId, paid: true, extensionStatus: expected });
  }
  session = deliverySession;
  assert.equal(await delivery.markFailed.handler(context, args), false);
  assert.equal(calls.pop().ref, "rentalDelivery.finalizePaid", "a stale failure reconciles a paid session rather than releasing its credit");
  assert.equal(await delivery.expire.handler(context, args), false);
  assert.equal(calls.pop().ref, "rentalDelivery.finalizePaid", "a stale expiry also reconciles a paid session");
  session = { ...base, status: "complete", payment_status: "unpaid", payment_intent: "pi_test_1" };
  intent = { id: "pi_test_1", status: "processing", amount: 1800, amount_received: 0, currency: "gbp" };
  assert.equal(await delivery.markFailed.handler(context, args), false, "processing payment must not release credit");
  assert.equal(calls.length, 0);
  for (const change of [{ amount_received: 100 }, { amount: 1799 }, { currency: "usd" }, { id: "pi_other" },
    { metadata: { ...base.metadata, rentalDeliveryQuoteId: "other-quote" } }, { metadata: { ...base.metadata, bookingId: "other-booking" } }]) {
    intent = { id: "pi_test_1", status: "canceled", amount: 1800, amount_received: 0, currency: "gbp", metadata: base.metadata, ...change };
    assert.equal(await delivery.markFailed.handler(context, args), false, "inconsistent payment evidence must not release credit");
  }
  providerError = true;
  await assert.rejects(delivery.markFailed.handler(context, args), /Stripe unavailable/);
  providerError = false;
  assert.equal(calls.length, 0);
  intent = { id: "pi_test_1", status: "processing", amount: 1800, amount_received: 0, currency: "gbp" };
  intent = { ...intent, status: "canceled", metadata: base.metadata };
  assert.equal(await delivery.markFailed.handler(context, args), true);
  assert.equal(calls.pop().ref, "rentalDeliveryState.markFailed");
  quote.status = "failed";
  assert.equal(await delivery.markFailed.handler(context, args), false, "replayed failure must not release credit again");
  quote.status = "checkout_open";
  assert.equal(await delivery.expire.handler(context, args), false);
  session = { ...base, status: "expired", payment_status: "unpaid" };
  assert.equal(await delivery.expire.handler(context, args), true);
  assert.equal(calls.pop().ref, "rentalDeliveryState.expire");
  for (const change of [{ amount_total: 1 }, { currency: "usd" }, { metadata: { ...base.metadata, bookingId: "other" } }, { status: "open" }]) {
    session = { ...base, status: "expired", payment_status: "unpaid", ...change };
    assert.equal(await delivery.expire.handler(context, args), false);
  }
  assert.equal(calls.length, 0, "mismatched or nonterminal sessions do not close a quote");
  const state = load("convex/rentalDeliveryState.ts");
  const account = put("accounts", { email: "delivery-credit@example.invalid" });
  const booking = put("bookings", { accountId: account._id, status: "confirmed" });
  const source = put("credits", { accountId: account._id, amount: 5, remaining: 5, currency: "GBP", kind: "refund", status: "active", createdAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 });
  const savedQuote = put("rental_delivery_quotes", { bookingId: booking._id, accountId: account._id, checkoutSessionId: "cs_credit", status: "checkout_open", creditOptIn: true, creditAppliedPence: 500, cardDuePence: 1800, amountPence: 2300 });
  booking.activeDeliveryQuoteId = savedQuote._id;
  const reservation = put("rental_credit_reservations", { accountId: account._id, bookingId: booking._id, operationType: "delivery", operationId: savedQuote._id, state: "reserved", amountPence: 500, allocations: [{ creditId: source._id, amountPence: 500, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() });
  savedQuote.creditReservationId = reservation._id;
  const stateCtx = { db, scheduler: { runAfter: async () => {} } };
  const failedArgs = { id: savedQuote._id, sessionId: "cs_credit", evidence: { paymentIntentId: "pi_credit", amountPence: 1800, checkedAt: Date.now() } };
  await assert.rejects(state.markFailed.handler(stateCtx, { ...failedArgs, evidence: { ...failedArgs.evidence, amountPence: 1 } }), /evidence/);
  assert.equal(reservation.state, "reserved", "invalid evidence cannot release reserved credit");
  assert.equal(await state.markFailed.handler(stateCtx, failedArgs), true);
  assert.equal(reservation.state, "released");
  assert.equal(source.remaining, 5, "releasing reserved credit does not debit the source");
  assert.equal(await state.markFailed.handler(stateCtx, failedArgs), false, "replay is idempotent at the mutation boundary");
  console.log("Delivery webhook ordering checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

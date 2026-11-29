const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED = "true";
process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
const sessions = new Map(), keys = new Map();
let creates = 0, retrieves = 0;
setMock("stripe", { __esModule: true, default: class {
  checkout = { sessions: {
    create: async (params, options) => {
      creates++;
      if (keys.has(options.idempotencyKey)) return keys.get(options.idempotencyKey);
      const session = { id: "cs_test_quote", url: "https://checkout.stripe.com/c/pay/cs_test_quote", mode: "payment", currency: "gbp", status: "open", payment_status: "unpaid", amount_total: params.line_items[0].price_data.unit_amount, metadata: params.metadata };
      keys.set(options.idempotencyKey, session); sessions.set(session.id, session); return session;
    },
    retrieve: async id => { retrieves++; return sessions.get(id); },
  } };
} });
setMock("./checkout", { verifiedCheckoutReceipt: async (_stripe, session) => ({ paymentIntentId: session.payment_intent, amountTotalPence: session.amount_total, paymentStatus: session.payment_status }), syncStripeMembership: async () => {} });
const state = load("convex/rentalAdditionState.ts"), actions = load("convex/rentalAdditions.ts");
const owner = put("accounts", { email: "quote-owner@example.invalid" }), other = put("accounts", { email: "quote-other@example.invalid" });
put("sessions", { accountId: owner._id, token: "owner", expiresAt: Date.now() + 60000 });
put("sessions", { accountId: other._id, token: "other", expiresAt: Date.now() + 60000 });
const listing = put("listings", { title: "Lens", active: true });
const booking = put("bookings", { accountId: owner._id, status: "confirmed", guestEmail: owner.email });
const addition = put("rental_additions", { bookingId: booking._id, requestId: "addition-request-12345", listingId: listing._id, title: "Lens", start: Date.now() + 86400000, end: Date.now() + 172800000, qty: 1, lineTotal: 20, securityCharge: 0, holdTotal: 0, status: "prepared", createdAt: Date.now() });
booking.activeAdditionId = addition._id;
const stateCtx = { db, scheduler: { runAfter: async () => {} } };
const ctx = {
  runQuery: async (ref, args) => {
    if (ref === "rentalAdditionState.customerState") return state.customerState.handler(stateCtx, args);
    if (ref === "rentalAdditionState.context") return state.context.handler(stateCtx, args);
    if (ref === "diditShadow.bookingSourceAllowed") return true;
    throw Error(`Unexpected query ${ref}`);
  },
  runMutation: async (ref, args) => {
    const name = String(ref).split(".").pop();
    if (state[name]) return state[name].handler(stateCtx, args);
    throw Error(`Unexpected mutation ${ref}`);
  },
};
(async () => {
  const view = await state.customerState.handler(stateCtx, { token: "owner", bookingId: booking._id });
  const args = { token: "owner", bookingId: booking._id, additionId: addition._id, expectedSnapshot: view.quoteAcceptanceSnapshot };
  await assert.rejects(actions.continueAcceptedQuote.handler(ctx, args), /Review/);
  await state.acceptAdditionQuote.handler(stateCtx, { ...args, confirmed: true });
  await assert.rejects(actions.continueAcceptedQuote.handler(ctx, { ...args, token: "other" }));
  addition.lineTotal = 21;
  await assert.rejects(actions.continueAcceptedQuote.handler(ctx, args), /Review/);
  addition.lineTotal = 20;
  assert.equal(creates, 0);
  const [first, second] = await Promise.all([actions.continueAcceptedQuote.handler(ctx, args), actions.continueAcceptedQuote.handler(ctx, args)]);
  assert.equal(first.url, second.url);
  assert.equal(keys.size, 1, "concurrent creates share one provider idempotency key");
  assert.equal(addition.sessionId, "cs_test_quote");
  const retry = await actions.continueAcceptedQuote.handler(ctx, args);
  assert.equal(retry.url, first.url);
  assert.ok(retrieves > 0, "retry reads the bound provider session");
  const paid = sessions.get("cs_test_quote");
  paid.status = "complete"; paid.payment_status = "paid"; paid.payment_intent = "pi_test_quote";
  addition.createdAt = Date.now() - 25 * 3600000;
  const paidResult = await actions.continueAcceptedQuote.handler(ctx, args);
  assert.equal(paidResult.status, "needs_review");
  assert.equal(addition.paymentIntentId, "pi_test_quote", "a paid provider receipt is durably recorded before review");
  assert.equal(addition.cardPaidPence, 2000);
  const paidRetry = await actions.continueAcceptedQuote.handler(ctx, args);
  assert.equal(paidRetry.status, "needs_review");
  assert.equal(addition.paymentIntentId, "pi_test_quote", "paid recovery is replay-safe");
  booking.activeAdditionId = undefined;
  await assert.rejects(actions.continueAcceptedQuote.handler(ctx, args), /Review|no longer/);
  console.log("PASS addition quote continuation ownership, stale/revoked quote, provider idempotency and open-session replay");
})().catch(error => { console.error(error); process.exitCode = 1; });

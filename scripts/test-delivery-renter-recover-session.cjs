const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let session;
let created = 0;
setMock("stripe", { default: class Stripe {
  constructor() {
    this.checkout = { sessions: {
      retrieve: async () => session,
      create: async () => { created++; throw Error("A retry must not create another payment"); },
    } };
  }
} });
process.env.STRIPE_SECRET_KEY = "fixture";
const delivery = load("convex/rentalDelivery.ts");
const quote = { _id: "quote-1", bookingId: "booking-1", status: "checkout_open", acceptedAt: 1, checkoutSessionId: "cs_test_1", checkoutParams: "prepared", amountPence: 2000, cardDuePence: 1500, creditAppliedPence: 500, creditOptIn: true };
const base = { id: quote.checkoutSessionId, mode: "payment", status: "open", payment_status: "unpaid", currency: "gbp", amount_total: 1500, url: "https://checkout.stripe.com/c/pay/cs_test_1", metadata: { purpose: "rental_delivery", rentalDeliveryQuoteId: quote._id, bookingId: quote.bookingId, cardDuePence: "1500", creditAppliedPence: "500" } };
let mutations;
const ctx = {
  runMutation: async (ref, args) => {
    mutations.push({ ref, args });
    if (ref === "rentalDeliveryState.accept") return { ...quote };
    if (ref === "rentalDeliveryState.bindSession") return { ...quote, paymentUrl: args.url };
    if (ref === "rentalDeliveryState.authorizePaymentUrl") return { url: args.url };
    throw Error(`Unexpected mutation ${ref}`);
  },
};
const args = { token: "renter", id: quote._id, accepted: true, useAccountCredit: true };

(async () => {
  session = { ...base }; mutations = [];
  const result = await delivery.accept.handler(ctx, args);
  assert.equal(result.url, base.url);
  assert.equal(result.cardDuePence, 1500);
  assert.deepEqual(mutations.map(call => call.ref), ["rentalDeliveryState.accept", "rentalDeliveryState.bindSession", "rentalDeliveryState.authorizePaymentUrl"]);
  assert.equal(mutations[1].args.sessionParams, quote.checkoutParams);
  assert.equal(created, 0);
  mutations = [];
  assert.equal((await delivery.accept.handler(ctx, args)).url, base.url, "a repeated response-loss retry uses the same session");
  assert.equal(created, 0);
  for (const change of [{ amount_total: 1499 }, { metadata: { ...base.metadata, bookingId: "other" } }, { metadata: { ...base.metadata, creditAppliedPence: "0" } }, { id: "cs_other" }]) {
    session = { ...base, ...change }; mutations = [];
    await assert.rejects(delivery.accept.handler(ctx, args), /payment status needs checking/i);
    assert.deepEqual(mutations.map(call => call.ref), ["rentalDeliveryState.accept"]);
    assert.equal(created, 0);
  }
  session = { ...base, url: "https://checkout.stripe.com/c/pay/cs_wrong" }; mutations = [];
  const strictCtx = { ...ctx, runQuery: async () => ({ quote, account: { email: "renter@example.invalid" } }), runMutation: async (ref, params) => {
    if (ref === "rentalDeliveryState.bindSession") throw Error("session does not match");
    return ctx.runMutation(ref, params);
  } };
  await assert.rejects(delivery.accept.handler(strictCtx, args), /session does not match|could not be prepared/);
  assert.equal(created, 0);
  session = { ...base, status: "expired", payment_status: "unpaid", url: null }; mutations = [];
  const expiredCtx = { ...ctx, runQuery: async () => ({ quote }), runMutation: async (ref, params) => {
    if (ref === "rentalDeliveryState.expire") { mutations.push({ ref, args: params }); return true; }
    return ctx.runMutation(ref, params);
  } };
  await assert.rejects(delivery.accept.handler(expiredCtx, args), /expired/i);
  assert(mutations.some(call => call.ref === "rentalDeliveryState.expire"), "only provider-confirmed unpaid expiry closes the old quote");
  assert.equal(created, 0);
  console.log("PASS delivery renter recovery uses the original verified Stripe session and funding; mismatches fail closed");
})().catch(error => { console.error(error); process.exitCode = 1; });

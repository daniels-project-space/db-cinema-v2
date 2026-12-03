const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { start, startMembership } = load("convex/checkout.ts");
const settings = load("convex/settings.ts");
const { quoteWhileRentalCheckoutEnabled } = load("shared/checkoutQuoteGate.ts");

(async () => {
  const old = process.env.RENTAL_CHECKOUT_ENABLED;
  try {
    process.env.RENTAL_CHECKOUT_ENABLED = "false";
    let calls = 0;
    const ctx = {
      runQuery: async () => {
        calls++;
        throw Error("Unexpected data access");
      },
    };
    for (const [handler, args] of [
      [start, { customer: { phone: "07123456789" }, items: [{ qty: 1, start: Date.UTC(2027, 0, 6), end: Date.UTC(2027, 0, 8) }] }],
      [startMembership, { token: "unused", tier: "pro" }],
    ]) {
      await assert.rejects(handler.handler(ctx, args), (error) => error.data?.code === "CHECKOUT_PAUSED");
    }
    assert.equal(calls, 0, "pause must reject before account, booking, stock hold or payment calls");

    let quoteCalls = 0;
    const quote = async () => {
      quoteCalls++;
      return "quoted";
    };
    for (const enabled of [false, undefined]) {
      await assert.rejects(
        quoteWhileRentalCheckoutEnabled(enabled, quote),
        (error) => error.data?.code === "CHECKOUT_PAUSED",
      );
    }
    assert.equal(quoteCalls, 0, "disabled or unknown checkout state must suppress quote requests");
    assert.equal(await quoteWhileRentalCheckoutEnabled(true, quote), "quoted");
    assert.equal(quoteCalls, 1, "enabled checkout may request one quote");

    const publicCtx = { db: { query: () => ({ first: async () => ({ acceptingOrders: true }) }) } };
    assert.equal((await settings.get.handler(publicCtx, {})).checkoutEnabled, false);
    process.env.RENTAL_CHECKOUT_ENABLED = "true";
    assert.equal((await settings.get.handler(publicCtx, {})).checkoutEnabled, true);
    assert.equal((await settings.get.handler({ db: { query: () => ({ first: async () => ({ acceptingOrders: false }) }) } }, {})).checkoutEnabled, false);
    delete process.env.RENTAL_CHECKOUT_ENABLED;
    await assert.rejects(startMembership.handler(ctx, { token: "unused", tier: "pro" }), (error) => error.data?.code === "CHECKOUT_PAUSED");
    assert.equal(calls, 0, "unknown membership launch state rejects before reads or writes");
    assert.equal((await settings.get.handler(publicCtx, {})).checkoutEnabled, false, "unknown launch state must fail closed");
    console.log("PASS checkout pause: rentals, membership and paused quote callers fail closed before writes or provider calls.");
  } finally {
    if (old === undefined) delete process.env.RENTAL_CHECKOUT_ENABLED;
    else process.env.RENTAL_CHECKOUT_ENABLED = old;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

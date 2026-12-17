const assert = require("node:assert/strict");
const fs = require("node:fs");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");
let priceQuoteCalculations = 0;
setMock("./lib/rentalPrice", {
  normalizeCheckoutRentalTimes: load("convex/lib/rentalPrice.ts").normalizeCheckoutRentalTimes,
  calculateRentalPrice: async () => {
    priceQuoteCalculations++;
    throw Error("A paused quote must not calculate prices");
  },
});
const { start, startMembership, priceQuote } = load("convex/checkout.ts");
const settings = load("convex/settings.ts");
const { quoteWhileRentalCheckoutEnabled, RENTAL_CHECKOUT_PAUSED_MESSAGE } = load("shared/checkoutQuoteGate.ts");
const { checkoutQuoteCanRetry, checkoutQuoteError } = load("shared/checkoutQuoteError.ts");

(async () => {
  const readinessEnvironment = ["RENTAL_CHECKOUT_ENABLED", "SHARED_STOCK_CHECKOUT_AUTHORITY_READY", "SHARED_STOCK_BRIDGE_EXPERIMENTAL", "RMV2_WEBHOOK_URL", "SHARED_STOCK_WEBSITE_SECRET", "INBOUND_REPLY_ADDRESS"];
  const previousEnvironment = Object.fromEntries(readinessEnvironment.map((key) => [key, process.env[key]]));
  try {
    process.env.RENTAL_CHECKOUT_ENABLED = "false";
    delete process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY;
    delete process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL;
    delete process.env.RMV2_WEBHOOK_URL;
    delete process.env.SHARED_STOCK_WEBSITE_SECRET;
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
      await assert.rejects(handler.handler(ctx, args), (error) => {
        assert.equal(error.data?.code, "CHECKOUT_PAUSED");
        if (handler === start) assert.equal(error.data?.message, RENTAL_CHECKOUT_PAUSED_MESSAGE);
        return true;
      });
    }
    assert.equal(calls, 0, "pause must reject before account, booking, stock hold or payment calls");

    let quoteSettingsReads = 0;
    await assert.rejects(
      priceQuote.handler({ runQuery: async (reference) => {
        quoteSettingsReads++;
        assert.equal(reference, "settings.get");
        return { rentalCheckoutEnabled: false };
      } }, { items: [{ listingId: "fixture-listing", title: "Camera", start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 1), qty: 1, total: 1, deposit: 0, pickupTime: "10:00", returnTime: "18:00" }], customerEmail: "", fulfilment: "pickup" }),
      (error) => error.data?.code === "CHECKOUT_PAUSED",
    );
    assert.equal(quoteSettingsReads, 1, "server quote checks the authoritative checkout setting");
    assert.equal(priceQuoteCalculations, 0, "a stale client cannot run price calculation while checkout is paused");
    assert.equal(checkoutQuoteError({ data: { code: "CHECKOUT_PAUSED" } }, "fallback"), RENTAL_CHECKOUT_PAUSED_MESSAGE);
    assert.equal(checkoutQuoteError({ data: { message: "[CONVEX A(checkout:priceQuote)] [Request ID: bdc65e65914bbebb] Server Error Called by client" } }, "Try again."), "Try again.");
    assert.equal(checkoutQuoteError({ data: { message: "The delivery quote has changed." } }, "fallback"), "The delivery quote has changed.");
    const timeout = "[CONVEX A(checkout:priceQuote)] [Request ID: 61adb1ea72603d62] Server Error\nUncaught Error: Function execution timed out (maximum duration: 1s)\n\n  Called by client";
    assert.equal(checkoutQuoteError(new Error(timeout), "Could not calculate this rental total."), "Could not calculate this rental total.");
    const disconnected = new Error("[CONVEX A(checkout:start)] Connection lost while action was in flight\n  Called by client");
    assert.equal(checkoutQuoteError(disconnected, "Check the same payment attempt."), "Check the same payment attempt.");
    assert.equal(checkoutQuoteError({ data: { message: timeout } }, "Try again."), "Try again.");
    assert.equal(checkoutQuoteCanRetry({ data: { message: timeout } }), true);
    assert.equal(checkoutQuoteCanRetry({ data: { code: "STOCK_CHECK_UNAVAILABLE" } }), true);
    assert.equal(checkoutQuoteCanRetry({ data: { code: "CHECKOUT_PAUSED", message: timeout } }), false);
    assert.equal(checkoutQuoteCanRetry({ data: { message: "The delivery quote has changed." } }), false);
    assert.equal(
      checkoutQuoteError(new Error("[CONVEX A(checkout:priceQuote)] [Request ID: bdc65e65914bbebb] Server Error Called by client"), "Could not calculate this rental total."),
      "Could not calculate this rental total.",
      "internal Convex request IDs are not shown to renters",
    );
    const checkoutPage = fs.readFileSync(`${__dirname}/../src/app/checkout/page.tsx`, "utf8");
    const cartPage = fs.readFileSync(`${__dirname}/../src/app/cart/page.tsx`, "utf8");
    const cartDrawer = fs.readFileSync(`${__dirname}/../src/components/cart/CartDrawer.tsx`, "utf8");
    const cartProvider = fs.readFileSync(`${__dirname}/../src/components/cart/CartProvider.tsx`, "utf8");
    for (const file of [
      "src/components/Recommendations.tsx",
      "src/components/cart/CartItemDates.tsx",
      "src/components/cart/CartItemTimes.tsx",
      "src/components/cart/CartThirdDayOffer.tsx",
      "src/components/checkout/NextAvailableRentalOptions.tsx",
    ]) {
      const source = fs.readFileSync(`${__dirname}/../${file}`, "utf8");
      assert.match(source, /checkoutQuoteError\(/, `${file} must sanitize quote action failures`);
    }
    assert.match(checkoutPage, /checkout\.enabled && !quotePaused && !componentSelection && !promoUnavailable && \(quoteError \|\| quoteProofUnavailable \|\| hasUnavailableListings\)/);
    assert.match(checkoutPage, /setErr\(checkoutQuoteError\(e,/);
    assert.match(cartProvider, /checkoutQuoteError\(error, fallback\)/, "basket quote calls must sanitize internal Convex errors before exposing them to UI callers");
    assert.match(cartPage, /checkoutAvailable && quoteError &&/);
    assert.match(cartDrawer, /checkoutAvailable && error &&/);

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
    assert.equal((await settings.get.handler(publicCtx, {})).rentalCheckoutEnabled, false, "public rental checkout stays paused without its dedicated stock gate");
    process.env.RENTAL_CHECKOUT_ENABLED = "true";
    process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY = "enabled";
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
    process.env.RMV2_WEBHOOK_URL = "https://manager.convex.site/dbcinema/booking-sync";
    process.env.SHARED_STOCK_WEBSITE_SECRET = "s".repeat(32);
    delete process.env.INBOUND_REPLY_ADDRESS;
    assert.equal((await settings.get.handler(publicCtx, {})).checkoutEnabled, true);
    assert.equal((await settings.get.handler(publicCtx, {})).rentalCheckoutEnabled, false, "A missing reply route pauses rental checkout while standalone checkout stays available");
    process.env.INBOUND_REPLY_ADDRESS = "gaffer@example.invalid";
    assert.equal((await settings.get.handler(publicCtx, {})).rentalCheckoutEnabled, true, "rental readiness opens only with the dedicated checkout authority and release gate");
    const closedOrders = await settings.get.handler({ db: { query: () => ({ first: async () => ({ acceptingOrders: false }) }) } }, {});
    assert.equal(closedOrders.checkoutEnabled, false);
    assert.equal(closedOrders.rentalCheckoutEnabled, false, "closed order acceptance keeps rental checkout paused");
    const checkoutSource = fs.readFileSync(`${__dirname}/../convex/checkout.ts`, "utf8");
    assert.doesNotMatch(checkoutSource, /Checkout is temporarily paused while we improve the booking experience/);
    delete process.env.RENTAL_CHECKOUT_ENABLED;
    await assert.rejects(startMembership.handler(ctx, { token: "unused", tier: "pro" }), (error) => error.data?.code === "CHECKOUT_PAUSED");
    assert.equal(calls, 0, "unknown membership launch state rejects before reads or writes");
    assert.equal((await settings.get.handler(publicCtx, {})).checkoutEnabled, false, "unknown launch state must fail closed");
    console.log("PASS checkout pause: rentals, membership and paused quote callers fail closed before writes or provider calls.");
  } finally {
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

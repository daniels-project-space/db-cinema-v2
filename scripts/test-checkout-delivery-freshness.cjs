const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { isFreshCheckoutDeliveryQuote } = load("src/lib/checkoutDeliveryFreshness.ts");

const quote = { ok: true, key: "postcode-and-kit", expiresAt: 1000 };
assert.equal(isFreshCheckoutDeliveryQuote(quote, quote.key, 999), true);
assert.equal(isFreshCheckoutDeliveryQuote(quote, quote.key, 1000), false, "A suspended tab cannot use a quote at or after expiry");
assert.equal(isFreshCheckoutDeliveryQuote(quote, "changed-postcode", 999), false);
assert.equal(isFreshCheckoutDeliveryQuote({ ...quote, ok: false }, quote.key, 999), false);
assert.equal(isFreshCheckoutDeliveryQuote({ ...quote, expiresAt: NaN }, quote.key, 999), false);
assert.equal(isFreshCheckoutDeliveryQuote({ ...quote, expiresAt: undefined }, quote.key, 999), false);
assert.equal(isFreshCheckoutDeliveryQuote(null, quote.key, 999), false);
console.log("PASS checkout delivery freshness: expiry, key changes and malformed or failed quotes fail closed");

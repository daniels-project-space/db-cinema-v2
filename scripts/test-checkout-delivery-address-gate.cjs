const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const { checkoutDeliveryAddress, checkoutDeliveryQuoteAddressGate } = load("shared/deliveryPostcode.ts");
assert.equal(checkoutDeliveryAddress("1 Trafalgar Square, London", "sw1a2aa"), "1 Trafalgar Square, London, SW1A 2AA");
assert.equal(checkoutDeliveryAddress("1 Trafalgar Square, London, sw1a 2aa", "SW1A 2AA"), "1 Trafalgar Square, London, sw1a 2aa");
assert.equal(checkoutDeliveryAddress("Harrods SW1X 7XL", "SW1X 7XL"), "Harrods SW1X 7XL", "An address with a named premise retains the legacy accepted spelling");
assert.equal(checkoutDeliveryAddress("1 A St", "SW1A 2AA"), "1 A St, SW1A 2AA", "A short numbered street can use the selected postcode");
assert.equal(checkoutDeliveryAddress("London", "SW1A 2AA"), undefined, "An unqualified place name cannot inherit the selected postcode");
assert.equal(checkoutDeliveryAddress("1 Carlton Street, London W1A 1AA", "SW1A 2AA"), undefined);
assert.equal(checkoutDeliveryAddress("1 Carlton Street, London W1A 1AA SW1A 2AA", "SW1A 2AA"), undefined);
for (const address of ["SW1A     2AA", "sw1a\n\n\n2aa", " , SW1A  2AA", "A", "A, SW1A 2AA", "12 A, SW1A 2AA", "12, SW1A 2AA"]) {
  assert.equal(checkoutDeliveryAddress(address, "SW1A 2AA"), undefined, "An incomplete address cannot complete checkout");
  assert.equal(checkoutDeliveryQuoteAddressGate("delivery", address, "SW1A 2AA").issueQuoteProof, false, "Direct quote calls cannot sign an incomplete address");
}
const complete = checkoutDeliveryQuoteAddressGate("delivery", "1 Trafalgar Square, London, SW1A 2AA", "SW1A 2AA");
assert.deepEqual(complete, { allowIncompleteAddressEstimate: false, issueQuoteProof: true, deliveryAddressRequired: false });

const blank = checkoutDeliveryQuoteAddressGate("delivery", "", "SW1A 2AA");
assert.deepEqual(blank, { allowIncompleteAddressEstimate: true, issueQuoteProof: false, deliveryAddressRequired: true });
const partial = checkoutDeliveryQuoteAddressGate("delivery", "Trafalgar Square", "SW1A 2AA");
assert.equal(partial.allowIncompleteAddressEstimate, true);
assert.equal(partial.issueQuoteProof, false);
const mismatched = checkoutDeliveryQuoteAddressGate("delivery", "1 Trafalgar Square, London, SW1A 2AA", "SE1 0AA");
assert.equal(mismatched.allowIncompleteAddressEstimate, true);
assert.equal(mismatched.issueQuoteProof, false);
const pickup = checkoutDeliveryQuoteAddressGate("pickup", undefined, undefined);
assert.deepEqual(pickup, { allowIncompleteAddressEstimate: false, issueQuoteProof: true, deliveryAddressRequired: false });

const root = path.resolve(__dirname, "..");
const priceSource = fs.readFileSync(path.join(root, "convex/lib/rentalPrice.ts"), "utf8");
const checkoutSource = fs.readFileSync(path.join(root, "convex/checkout.ts"), "utf8");
assert.match(priceSource, /!preview\s*&&\s*!options\.allowIncompleteDeliveryAddress\s*&&\s*!deliveryAddressMatchesPostcode/,
  "only an explicit quote-preview option may relax the calculator's delivery-address check");

const quoteStart = checkoutSource.indexOf("export const priceQuote = action({");
const quoteEnd = checkoutSource.indexOf("export const deliveryBenefitPreview = action({", quoteStart);
assert(quoteStart >= 0 && quoteEnd > quoteStart, "priceQuote action must be present");
const quoteSource = checkoutSource.slice(quoteStart, quoteEnd);
assert.match(quoteSource, /checkoutDeliveryQuoteAddressGate\(a\.fulfilment, a\.address, a\.deliveryPostcode\)/);
assert.match(quoteSource, /allowIncompleteDeliveryAddress:\s*deliveryAddressGate\.allowIncompleteAddressEstimate/);
assert.equal((quoteSource.match(/undefined, priceOptions/g) || []).length, 3,
  "the main, base and membership quote calculations share the same restricted preview option");
assert.match(quoteSource, /deliveryAddressGate\.issueQuoteProof\s*&&\s*deliveryScheduleReady\s*\?\s*\{\s*quoteProof:\s*issueCheckoutQuoteProof/,
  "an incomplete or mismatched delivery address must not receive payment-authorizing quote proof");

const startSource = checkoutSource.slice(checkoutSource.indexOf("export const start = action({"));
assert.match(startSource, /calculateRentalPrice\(ctx, a\)/,
  "final checkout must keep the calculator's strict default");
assert.doesNotMatch(startSource, /allowIncompleteDeliveryAddress/,
  "final checkout must never inherit the preview-only address relaxation");

console.log("PASS delivery quote previews can calculate early; payment proof and final checkout require the matching full address");

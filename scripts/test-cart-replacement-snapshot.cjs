const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { assertReplacementSnapshot, cartReplacementSnapshot } = load("shared/cartReplacementSet.ts");

const legacyItem = { key: "legacy-item", start: "2027-02-28", end: "2027-02-28", pickupTime: "18:00", returnTime: "20:00" };
const legacyBasket = [legacyItem];
const currentCatalogBasket = [{ ...legacyItem, marketingOnly: false, minimumRentalDays: 2 }];

assert.equal(cartReplacementSnapshot(legacyBasket), cartReplacementSnapshot(currentCatalogBasket), "A legacy cart and its catalog-enriched form have the same rental snapshot");
assert.doesNotThrow(() => assertReplacementSnapshot(legacyBasket, cartReplacementSnapshot(currentCatalogBasket)), "A valid time update is not rejected because legacy cart metadata is absent");
assert.doesNotThrow(() => assertReplacementSnapshot(legacyBasket, JSON.stringify(legacyBasket)), "An existing caller's raw legacy snapshot is normalized before comparison");
assert.notEqual(cartReplacementSnapshot([{ ...legacyItem, marketingOnly: true }]), cartReplacementSnapshot(currentCatalogBasket), "Marketing-only state remains part of the stale-cart check");
assert.throws(() => assertReplacementSnapshot([{ ...legacyItem, marketingOnly: true }], cartReplacementSnapshot(currentCatalogBasket)), /Your basket changed/, "A marketing-only state change still invalidates the snapshot");
assert.throws(() => assertReplacementSnapshot([{ ...legacyItem, returnTime: "21:00" }], cartReplacementSnapshot(currentCatalogBasket)), /Your basket changed/, "A concurrent scheduling edit still invalidates the snapshot");

console.log("PASS legacy cart snapshots normalize missing marketingOnly while preserving real state changes");

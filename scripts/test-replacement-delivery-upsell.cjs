const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const delivery = load("convex/delivery.ts");
const oldFetch = global.fetch;
const oldFlag = process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED;
const calls = [];
let available = true;
const ctx = { runQuery: async (ref, args) => {
  calls.push([ref, args]);
  if (ref === "componentReplacementPreview.resolveOption") return { originalMasterItemId: "old", replacementMasterItemId: "new" };
  if (ref === "componentReplacementPreview.resolveForPricing") return { kitStockAvailable: available, providedBasketStockAvailable: available, deliverySpec: { sizeScore: 5, weightKg: 21, itemType: "camera-body" } };
  if (ref === "settings.get") return { deliveryMarginPct: 10 };
  if (ref === "delivery.specsFor") return args.ids.map(listingId => ({ listingId, sizeScore: 1, weightKg: 1, itemType: "accessory" }));
  throw Error(`Unexpected query: ${ref}`);
} };
(async () => {
  process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = "true";
  global.fetch = async () => ({ ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: "London" } }) });
  const day = 86_400_000, first = Date.UTC(2030, 0, 1);
  const items = [
    { listingId: "kit", start: first, end: first + day },
    { listingId: "kit", start: first, end: first + day, componentReplacementOptionId: "a".repeat(64), pickupTime: "10:00", returnTime: "12:00" },
    { listingId: "light", start: first + 2 * day, end: first + 3 * day },
  ];
  const result = await delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items });
  assert.equal(result.ok, true);
  const changed = delivery.priceDeliveryLoad([{ sizeScore: 1, weightKg: 1, itemType: "accessory" }, { sizeScore: 5, weightKg: 21, itemType: "camera-body" }], 0, 10);
  const separate = delivery.priceDeliveryLoad([{ sizeScore: 1, weightKg: 1, itemType: "accessory" }], 0, 10);
  assert.equal(result.groups[0].oneWayFee, changed.oneWayFee);
  assert.equal(result.groups[0].roundTripFee, changed.roundTripFee);
  assert.equal(result.groups[1].roundTripFee, separate.roundTripFee);
  assert.equal(result.fee, changed.roundTripFee + separate.roundTripFee);
  const query = calls.find(([ref]) => ref === "componentReplacementPreview.resolveForPricing")[1];
  assert.equal(query.quantity, 1);
  assert.equal(query.pickupTime, "10:00");
  assert.equal(query.otherItems.length, 2);
  assert.equal((await delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items, deliveryLegs: "one_way" })).fee, changed.oneWayFee + separate.oneWayFee);
  available = false;
  await assert.rejects(delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items }), /fresh delivery and stock check/);
  await assert.rejects(delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items: items.map(({ componentReplacementOptionId, ...line }) => line) }), /choose one replacement/i);
  await assert.rejects(delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items: [...items, items[1]] }), /choose one replacement/i);
  process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = "false";
  await assert.rejects(delivery.quoteReplacement.handler(ctx, { postcode: "SW1A 1AA", items }), /unavailable/i);
  console.log("PASS replacement delivery upsell: authoritative resolved load, stock, quantity, dates and both legs");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = oldFetch; if (oldFlag === undefined) delete process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED; else process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED = oldFlag; });

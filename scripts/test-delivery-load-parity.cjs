const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const delivery = load("convex/delivery.ts");
const { groupDeliveryItems, groupReturnCollectionItems } = load("shared/deliveryGroups.ts");
const items = [{ listingId: "camera", sizeScore: 2, weightKg: 2, itemType: "camera-body" }, { listingId: "light", sizeScore: 2, weightKg: 1, itemType: "lens" }];
const previousFetch = global.fetch;
(async () => {
  const ctx = { runQuery: async (ref, args) => ref === "settings.get" ? { deliveryMarginPct: 10 } : items.filter(item => args.ids.includes(item.listingId)) };
  const lookedUpPostcodes = [];
  const originalSecret=process.env.DELIVERY_PREVIEW_SECRET;delete process.env.DELIVERY_PREVIEW_SECRET;
  global.fetch = async url => {
    lookedUpPostcodes.push(url.split("/").pop());
    return { ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: "London" } }) };
  };
  for (const [postcode, normalized] of [["sw1a 1aa", "SW1A1AA"], ["GIR 0AA", "GIR0AA"], ["M1 1AE", "M11AE"], ["EC1A 1BB", "EC1A1BB"], ["W1A 0AX", "W1A0AX"]]) {
    const result = await delivery.quote.handler(ctx, { postcode, groups: [{ start: 1, end: 2, listingIds: ["camera"] }] });
    assert.equal(result.ok, true, `accept canonical postcode ${postcode}`);
    assert.equal(lookedUpPostcodes.at(-1), normalized);
    assert.equal(result.previewProof,undefined,'unconfigured preview does not break ordinary delivery quotes');
  }
  process.env.DELIVERY_PREVIEW_SECRET='p'.repeat(48);const issued=await delivery.quote.handler(ctx,{postcode:'SW1A 1AA',groups:[{start:1,end:2,listingIds:['camera']}]});assert.equal(typeof issued.previewProof,'string','configured delivery action issues a proof');const verified=await load('shared/deliveryPreviewProof.ts').verifyDeliveryPreviewProof(process.env.DELIVERY_PREVIEW_SECRET,issued.previewProof,{postcode:'SW1A1AA',groups:[{start:1,end:2,listingIds:['camera']}]},Date.now());assert.equal(verified.pricedGroups[0].oneWayFee,issued.groups[0].oneWayFee);assert.equal(verified.pricedGroups[0].roundTripFee,issued.groups[0].roundTripFee);if(originalSecret===undefined)delete process.env.DELIVERY_PREVIEW_SECRET;else process.env.DELIVERY_PREVIEW_SECRET=originalSecret;
  let invalidFetches = 0;
  global.fetch = async () => { invalidFetches++; throw Error("invalid input reached postcode lookup"); };
  for (const badDate of [NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const position of ["start", "end"]) {
      const group = { start: 1, end: 2, listingIds: ["camera"] };
      group[position] = badDate;
      for (const handler of [delivery.quote.handler, delivery.quoteResolved.handler]) {
        const result = await handler(ctx, { postcode: "SW1A 1AA", groups: [group], overrides: [] });
        assert.equal(result.ok, false, `reject ${position} ${badDate}`);
      }
    }
  }
  for (const postcode of ["SW1A 1AA extra", "invalid", "SW1A 1AA SW1A 2AA", "SW1A/1AA"]) {
    for (const handler of [delivery.quote.handler, delivery.quoteResolved.handler]) {
      const result = await handler(ctx, { postcode, groups: [{ start: 1, end: 2, listingIds: ["camera"] }], overrides: [] });
      assert.equal(result.ok, false, `reject malformed postcode ${postcode}`);
    }
  }
  for (const groups of [[{start:1,end:2,listingIds:Array(101).fill('camera')}],Array.from({length:101},(_,index)=>({start:index+1,end:index+2,listingIds:['camera']}))]) {
    for (const handler of [delivery.quote.handler, delivery.quoteResolved.handler]) {
      const result=await handler(ctx,{postcode:'SW1A 1AA',groups,overrides:[]});
      assert.equal(result.ok,false,'oversized delivery batches are rejected at both authoritative entry points');
    }
  }
  assert.equal(invalidFetches, 0, "both quote entry points reject invalid inputs before the external postcode lookup");
  const deliveryInput = { postcode: "SW1A 1AA", groups: [{ start: 1, end: 2, listingIds: ["camera"] }], overrides: [] };
  for (const handler of [delivery.quote.handler, delivery.quoteResolved.handler]) {
    for (const lookup of [
      async () => ({ ok: false, status: 429 }),
      async () => ({ ok: false, status: 503 }),
      async () => { throw Error("Postcode connection closed"); },
    ]) {
      global.fetch = lookup;
      const result = await handler(ctx, deliveryInput);
      assert.equal(result.ok, false, "A temporary lookup failure cannot issue a delivery quote");
      assert.equal(result.retryable, true, "Temporary lookup failures carry a retryable result at both delivery quote entry points");
    }
    global.fetch = async () => ({ ok: false, status: 404 });
    const missing = await handler(ctx, deliveryInput);
    assert.equal(missing.ok, false, "A postcode missing from the provider cannot be quoted");
    assert.notEqual(missing.retryable, true, "A missing postcode requires another selection");
  }
  for (const coordinates of [
    { latitude: 51.5095, longitude: null },
    { latitude: "51.5095", longitude: -0.1281 },
    { latitude: 91, longitude: -0.1281 },
    { latitude: 51.5095, longitude: -181 },
    { latitude: 51.5095, longitude: NaN },
  ]) {
    global.fetch = async () => ({ ok: true, json: async () => ({ result: coordinates }) });
    for (const handler of [delivery.quote.handler, delivery.quoteResolved.handler]) {
      const result = await handler(ctx, { postcode: "SW1A 1AA", groups: [{ start: 1, end: 2, listingIds: ["camera"] }], overrides: [] });
      assert.equal(result.ok, false, "malformed postcode coordinates cannot produce a delivery quote");
    }
  }
  global.fetch = async () => ({ ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: "London" } }) });
  for (const deliveryLegs of ["one_way", "round_trip"]) {
    const result = await delivery.quote.handler(ctx, { postcode: "SW1A1AA", groups: [{ start: 1, end: 2, listingIds: ["camera", "light"] }], deliveryLegs });
    const expected = delivery.priceDeliveryLoad(items, 0, 10);
    assert.equal(result.ok, true);
    assert.equal(result.fee, deliveryLegs === "one_way" ? expected.oneWayFee : expected.roundTripFee);
    assert.equal(result.vehicle, expected.vehicle);
    assert.equal(result.load, expected.load);
  }
  const grouped = groupDeliveryItems([
    { listingId: "camera", start: 1, end: 2 },
    { listingId: "camera", start: 1, end: 2 },
    { listingId: "light", start: 1, end: 2 },
    { listingId: "light", start: 3, end: 4 },
  ]);
  assert.deepEqual(grouped.map(group => group.listingIds), [["camera", "camera", "light"], ["light"]], "same-window items travel together, while repeat quantities and distinct periods remain intact");
  const returns = groupReturnCollectionItems([
    { listingId: "camera", start: 1, end: 5, returnTime: "18:00" },
    { listingId: "camera", start: 2, end: 5, returnTime: "18:00" },
    { listingId: "light", start: 1, end: 5, returnTime: "19:00" },
    { listingId: "light", start: 1, end: 6, returnTime: "18:00" },
  ]);
  assert.deepEqual(returns.map(group => group.listingIds), [["camera", "camera"], ["light"], ["light"]], "collections share a courier only when their return date and time match, regardless of pickup date");
  assert.equal(returns[0].start, 1);
  assert.throws(() => groupReturnCollectionItems([{ listingId: "camera", start: 1, end: 5 }, { listingId: "light", start: 2, end: 5, returnTime: "18:00" }]), /confirm each item's return time/i, "unknown return times cannot silently combine separate courier journeys");
  for (const deliveryLegs of ["one_way", "round_trip"]) {
    const result = await delivery.quote.handler(ctx, { postcode: "SW1A1AA", groups: grouped, deliveryLegs });
    assert.equal(result.ok, true);
    const first = delivery.priceDeliveryLoad([items[0], items[0], items[1]], 0, 10);
    const second = delivery.priceDeliveryLoad([items[1]], 0, 10);
    const fee = deliveryLegs === "one_way" ? "oneWayFee" : "roundTripFee";
    assert.deepEqual(result.groups.map(group => group.fee), [first[fee], second[fee]], "each period uses its real combined equipment load");
    assert.equal(result.fee, first[fee] + second[fee], "the displayed total sums each period exactly once");
  }
  const day = Date.UTC(2030, 0, 4);
  const later = day + 86_400_000;
  const separateReturns = [
    { listingId: "camera", start: day, end: day, pickupTime: "10:00", returnTime: "18:00" },
    { listingId: "light", start: day, end: later, pickupTime: "10:00", returnTime: "18:00" },
  ];
  const groups = groupDeliveryItems(separateReturns, true);
  const legacy = await delivery.quote.handler(ctx, { postcode: "SW1A1AA", groups: groupDeliveryItems(separateReturns), deliveryLegs: "one_way" });
  const outbound = delivery.priceDeliveryLoad(items, 0, 10).oneWayFee;
  const returnFees = items.reduce((sum, item) => sum + delivery.priceDeliveryLoad([item], 0, 10).oneWayFee, 0);
  const timed = await delivery.quote.handler(ctx, { postcode: "SW1A1AA", groups });
  assert(timed.ok && timed.pricingVersion === "timed-trips-v1");
  assert.equal(timed.fee, outbound + returnFees, "a shared outbound and two actual collections use three courier trips");
  assert.equal(timed.groups.reduce((sum, group) => sum + group.oneWayFee, 0), outbound);
  assert(timed.groups.reduce((sum, group) => sum + group.oneWayFee, 0) < legacy.fee, "shared courier is less than pricing two independent outbound legs");
  const replacementSpec = { sizeScore: 4, weightKg: 8, itemType: "lens" };
  const replacement = await delivery.quoteResolved.handler(ctx, {
    postcode: "SW1A1AA", groups, deliveryLegs: "one_way", overrides: [{ groupIndex: 1, itemIndex: 0, ...replacementSpec }],
  });
  assert.equal(replacement.fee, delivery.priceDeliveryLoad([items[0], replacementSpec], 0, 10).oneWayFee, "a replacement changes only its own equipment contribution in the combined cargo");
  const untimed = await delivery.quote.handler(ctx, { postcode: "SW1A1AA", groups: groupDeliveryItems([{ ...separateReturns[0], returnTime: undefined }, separateReturns[1]], true), deliveryLegs: "one_way" });
  assert.equal(untimed.pricingVersion, undefined);
  assert.equal(untimed.fee, legacy.fee, "missing clocks retain the previously disclosed estimate until schedule confirmation");
  assert.equal(delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: 2, itemType: "camera-body" }], 0, 10).vehicle, "motorcycle");
  assert.equal(delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: 21, itemType: "camera-body" }], 0, 10).vehicle, "van");
  assert.throws(() => delivery.priceDeliveryLoad([{ sizeScore: 2, weightKg: NaN, itemType: "lens" }], 0, 10), /fresh check/i);
  console.log("PASS delivery load parity: real quote and shared physical-load calculation match for both legs");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = previousFetch; });

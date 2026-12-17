const assert = require("node:assert/strict");
const { db, load, put } = require("./lib/rentalTestHarness.cjs");
const { repriceLines } = load("convex/catalog.ts");
const { repriceRentalLines } = load("convex/lib/catalogPricing.ts");
const listing = put("listings", { active: true, title: "Camera", pricing: { daily: 100 }, depositAmount: 500 });
const start = Date.UTC(2031, 0, 1), end = Date.UTC(2031, 0, 2);
const items = [
  { listingId: listing._id, start, end, pickupTime: "09:00", returnTime: "09:00" },
  { listingId: listing._id, start, end, pickupTime: "09:00", returnTime: "09:01" },
  { listingId: listing._id, start, end },
];
(async () => {
  const direct = await repriceRentalLines({ db }, items);
  const queried = await repriceLines.handler({ db }, { items });
  assert.deepEqual(queried, direct);
  assert.deepEqual(queried.map(item => item.total), [100, 200, 200]);
  const retired = put("listings", { active: true, suppressed: true, title: "Unavailable kit", pricing: { daily: 100 }, minimumRentalDays: 3 });
  const shortened = { ...items[0], listingId: retired._id };
  const marketing = put("listings", { active: true, marketingOnly: true, title: "Marketing kit", minimumRentalDays: 3 });
  const unavailable = await repriceLines.handler({ db }, { items: [shortened, items[0], { ...shortened, listingId: marketing._id }] });
  assert.equal(unavailable[0].displayOnly, true, "A suppressed listing reports its unavailable status before evaluating a rental minimum");
  assert.equal(unavailable[1].total, 100, "An unavailable line does not block pricing the other kit");
  assert.equal(unavailable[2].marketingOnly, true, "Marketing-only catalogue entries need no rental price or minimum");
  const checkout = load("convex/checkout.ts");
  const checkoutContext = {
    runQuery: async (ref, args) => {
      if (ref === "settings.get") return { rentalCheckoutEnabled: true };
      if (ref === "catalog.repriceLines") return repriceLines.handler({ db }, args);
      throw Error(`Unexpected checkout query: ${ref}`);
    },
  };
  await assert.rejects(() => checkout.priceQuote.handler(checkoutContext, {
    customerEmail: "", fulfilment: "pickup", items: [shortened, items[0]].map(item => ({ ...item, qty: 1 })),
  }), error => error.data?.code === "CHECKOUT_LISTING_UNAVAILABLE" && error.data.lineIndices.length === 1 && error.data.lineIndices[0] === 0,
  "The checkout quote raises the structured replacement prompt for the retired line");
  const notOwned = put("listings", { active: true, stockMappingStatus: "not_owned", title: "Removed from Rental Manager", pricing: { daily: 100 }, minimumRentalDays: 3 });
  await assert.rejects(() => checkout.priceQuote.handler(checkoutContext, {
    customerEmail: "", fulfilment: "pickup",
    items: [{ ...shortened, listingId: notOwned._id, qty: 1 }, { ...items[0], qty: 1 }],
  }), error => error.data?.code === "CHECKOUT_LISTING_UNAVAILABLE" && error.data.lineIndices.length === 1 && error.data.lineIndices[0] === 0,
  "A canonical not-owned kit gets the same replacement prompt as other withdrawn listings");
  const reviewable = put("listings", {
    active: true, stockMappingStatus: "not_owned", title: "Kit with reviewed substitute", pricing: { daily: 100 },
    componentReplacementEvidence: { checkoutAvailable: false, reviewedSubstitutions: [{ declaredMissingOriginal: { descriptorId: "fixture" } }] },
  });
  const [base] = await repriceLines.handler({ db }, { items: [{ ...shortened, listingId: reviewable._id }] });
  assert.equal(base.total, 100, "Reviewed substitutions retain the catalogue base price for pricing the replacement separately");
  await db.patch(retired._id, { suppressed: false });
  await assert.rejects(() => repriceLines.handler({ db }, { items: [shortened] }), error => error.data?.code === "MINIMUM_RENTAL_DAYS", "The minimum still applies to an available listing");
  console.log("PASS catalogue pricing: handler and transaction helper agree at duration boundaries");
})().catch(error => { console.error(error); process.exitCode = 1; });

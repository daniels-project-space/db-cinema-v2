const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");

const { quoteSwapBasketFunding } = load("convex/lib/rentalSwapFunding.ts");
const { checkoutAccessoryLineAllocation } = load("shared/checkoutAccessoryAllocation.ts");
const { CREDIT_FUNDING_VERSION } = load("shared/rentalBenefits.ts");
const { PICKUP_ORDER_DISCOUNT_VERSION } = load("shared/checkoutLineAllocation.ts");

const start = Date.UTC(2026, 11, 20), end = start + 86400000;
const main = { lineInstanceId: "main-line", listingId: "camera-old", title: "Camera", start, end, qty: 1, lineTotal: 100 };
const accessory = { lineInstanceId: "offer-line", listingId: "tripod-old", title: "Tripod", start, end, qty: 1, lineTotal: 30, checkoutAccessoryOffer: true, checkoutAccessoryOfferPercent: 40, checkoutAccessoryOfferOriginalTotal: 50, checkoutAccessoryOfferSaving: 20 };
const originalAllocation = checkoutAccessoryLineAllocation([100, 30], [1], [], 10, 0, 0, [], [start, start]);
const booking = {
  _id: "booking-encore-offer",
  accountId: "account-encore-offer",
  fundingIdentityVersion: "line-id-v1",
  pricingVersion: CREDIT_FUNDING_VERSION,
  discountAllocationVersion: PICKUP_ORDER_DISCOUNT_VERSION,
  benefitKind: "loyalty",
  swapBenefitRule: { version: "encore-percent-v1", percent: 10 },
  lineItems: [main, accessory],
  checkoutLineFunding: [main, accessory].map((line, index) => ({
    lineInstanceId: line.lineInstanceId,
    listingId: line.listingId,
    start,
    end,
    qty: 1,
    gross: line.lineTotal,
    discount: originalAllocation[index].discount,
    membershipCredit: 0,
    accountCredit: 0,
    card: originalAllocation[index].card,
  })),
  checkoutLineCreditSources: [],
  creditAllocations: [],
  subtotal: 130,
  discount: 10,
  membershipCreditApplied: 0,
  refundCreditApplied: 0,
  earnedCreditApplied: 0,
  creditApplied: 0,
  deliveryFee: 0,
  sameDayFee: 0,
};
const ctx = { db: { get: async () => null } };

(async () => {
  const cameraReplacement = { ...main, listingId: "camera-new", title: "Camera replacement", lineTotal: 80 };
  const cheaper = await quoteSwapBasketFunding(ctx, booking, [{ lineIndex: 0, oldLine: main, newLine: cameraReplacement }]);
  assert.equal(cheaper.deltaPence, -1800, "Encore is recalculated on the replacement base gear; the previously discounted accessory stays at its agreed price");
  assert.deepEqual(cheaper.nextAllFunding.map(row => [row.gross, row.discount, row.card]), [[80, 8, 72], [30, 0, 30]], "An existing accessory offer never receives the Encore percentage again");

  const tripodReplacement = { ...accessory, listingId: "tripod-new", title: "Replacement tripod", lineTotal: 40 };
  const changedAccessory = await quoteSwapBasketFunding(ctx, booking, [{ lineIndex: 1, oldLine: accessory, newLine: tripodReplacement }]);
  assert.equal(changedAccessory.deltaPence, 600, "Replacing an offer item prices it at normal catalog rate and applies only the ordinary Encore benefit");
  assert.deepEqual(changedAccessory.nextAllFunding.map(row => [row.gross, row.discount, row.card]), [[100, 14, 86], [40, 0, 40]], "Only the 10% Encore discount is recalculated across ordinary gear; the one-time accessory offer is not carried forward");

  console.log("PASS active swap accessory funding: Encore remains limited to eligible gear; original offers are preserved once and replaced offers do not stack.");
})().catch(error => { console.error(error); process.exitCode = 1; });

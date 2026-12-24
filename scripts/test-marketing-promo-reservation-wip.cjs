const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const { load, db, put } = harness;
const { stagePhoto } = require("./lib/checkoutPhotoFixture.cjs");
const accounts = load("convex/accounts.ts");
const catalog = load("convex/catalog.ts");
const bookings = load("convex/bookings.ts");
const promo = load("convex/promo.ts");
const recovery = load("convex/lib/recoveryCode.ts");
const { calculateRentalPrice } = load("convex/lib/rentalPrice.ts");
const { currentRentalSecurityPolicy } = load("shared/rentalSecurity.ts");
const { agreementsForSecurityPolicy } = load("src/lib/legal.ts");
const now = Date.now();
const email = "campaign-race@example.invalid";
const start = Date.UTC(2030, 0, 4);
const unit = put("inventory_units", { name: "Fixture camera", quantityOwned: 10, active: true });
const listing = put("listings", {
  title: "Fixture camera",
  active: true,
  pricing: { daily: 100 },
  depositAmount: 0,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const ctx = { db };
const pricing = {
  ...ctx,
  runQuery: async (ref, args) => {
    if (ref === "accounts._byEmail") return accounts._byEmail.handler(ctx, args);
    if (ref === "accounts._byToken") return accounts._byToken.handler(ctx, args);
    if (ref === "catalog.repriceLines") return catalog.repriceLines.handler(ctx, args);
    if (ref === "bookings.availableCheckoutCredit") return bookings.availableCheckoutCredit.handler(ctx, args);
    if (ref === "bookings.depositWaiverEligibility") return bookings.depositWaiverEligibility.handler(ctx, args);
    if (ref === "promo.validate") return promo.validate.handler(ctx, args);
    throw Error(`Unexpected checkout query ${ref}`);
  },
};
const input = {
  items: [{ listingId: listing._id, title: listing.title, start, end: start, qty: 1, total: 100, deposit: 0 }],
  customer: { email },
  fulfilment: "pickup",
};
const pendingArgs = (price, agreementRequestId, customerEmail = email) => ({
  customerEmail,
  customerName: "Fixture renter",
  billingAddress: "1 Synthetic Street, London SW1A 1AA",
  phone: "+447700900123",
  pickupTime: "10:00",
  returnTime: "18:00",
  securityPolicyVersion: currentRentalSecurityPolicy(process.env),
  savedCardLimit: price.savedCardLimit,
  securityHoldConsent: true,
  laterChargeConsent: true,
  agreementName: "Fixture renter",
  agreementRequestId,
  agreementDocs: agreementsForSecurityPolicy(currentRentalSecurityPolicy(process.env), process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true"),
  promoCode: price.appliedCode,
  fulfilment: "pickup",
  deliveryFee: 0,
  quotedDeliveryFee: 0,
  lineItems: price.items.map((item) => ({
    listingId: item.listingId,
    title: item.title,
    start: item.start,
    end: item.end,
    qty: item.qty,
    lineTotal: item.total,
  })),
  subtotal: price.subtotal,
  total: price.totalBeforeCredit,
  expectedTotalDue: price.totalDue,
  depositAmount: price.depositAmount,
  discount: price.totalReduction,
  currency: "GBP",
});
const createPending = (args) => bookings.createPending.handler(ctx, {
  ...args,
  checkoutPhotoCapabilityHash: stagePhoto(harness, args.customerEmail).capabilityHash,
});
const isPromoUnavailable = (error) => error?.data?.code === "CHECKOUT_PROMO_UNAVAILABLE";

(async () => {
  const campaign = put("promo_codes", { code: "campaign20", type: "percent", value: 20, active: true, onceOnly: true, usedCount: 0, marketingProjectId: "fixture-project", marketingOfferSlug: "fixture-offer" });
  const price = await calculateRentalPrice(pricing, { ...input, promoCode: "campaign20" });
  assert.equal(price.appliedCode, "campaign20");
  const failures = [];
  await db.patch(campaign._id, { active: false });
  try { await assert.rejects(createPending(pendingArgs(price, "campaign-stale-attempt-0001")), isPromoUnavailable); }
  catch { failures.push("A deactivated campaign still applies after an earlier quote"); }
  await db.patch(campaign._id, { active: true });
  const secondEmail = "campaign-compete@example.invalid";
  const nextPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: secondEmail }, promoCode: "campaign20" });
  assert.equal(nextPrice.appliedCode, "campaign20");
  await createPending(pendingArgs(nextPrice, "campaign-race-attempt-0001", secondEmail));
  try { await assert.rejects(createPending(pendingArgs(nextPrice, "campaign-race-attempt-0002", secondEmail)), isPromoUnavailable); }
  catch { failures.push("Two pending bookings can reserve a once-only campaign for the same email"); }
  const thirdEmail = "campaign-stale-price@example.invalid";
  const oldTerms = await calculateRentalPrice(pricing, { ...input, customer: { email: thirdEmail }, promoCode: "campaign20" });
  await db.patch(campaign._id, { value: 5 });
  try { await assert.rejects(createPending(pendingArgs(oldTerms, "campaign-terms-attempt-0001", thirdEmail)), isPromoUnavailable); }
  catch { failures.push("Changed campaign terms can accept an earlier discount"); }
  assert.deepEqual(failures, [], failures.join("; "));
  console.log("PASS campaign reservation and stale-quote checks");
})().catch(error => { console.error(error); process.exitCode = 1; });

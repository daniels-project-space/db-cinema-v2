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
  marketingPromoTerms: price.marketingPromoTerms,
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
  const reserved = await createPending(pendingArgs(nextPrice, "campaign-race-attempt-0001", secondEmail));
  await db.patch(reserved.bookingId, { stripeCheckoutSessionId: "cs_campaign_fixture" });
  const replay = await createPending(pendingArgs(nextPrice, "campaign-race-attempt-0001", secondEmail));
  assert.equal(replay.reused, true, "The same campaign checkout attempt must reuse its existing session");
  assert.equal(replay.bookingId, reserved.bookingId);
  try { await assert.rejects(createPending(pendingArgs(nextPrice, "campaign-race-attempt-0002", secondEmail)), isPromoUnavailable); }
  catch { failures.push("Two pending bookings can reserve a once-only campaign for the same email"); }
  await db.patch(reserved.bookingId, { status: "pending_verification", checkoutPaidAt: now });
  try { await assert.rejects(createPending(pendingArgs(nextPrice, "campaign-race-attempt-0003", secondEmail)), isPromoUnavailable); }
  catch { failures.push("A paid pending-verification booking lost its campaign reservation"); }
  const missingTermsEmail = "campaign-missing-terms@example.invalid";
  const missingTermsPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: missingTermsEmail }, promoCode: "campaign20" });
  try { await assert.rejects(createPending({ ...pendingArgs(missingTermsPrice, "campaign-no-terms-attempt-01", missingTermsEmail), marketingPromoTerms: undefined }), isPromoUnavailable); }
  catch { failures.push("A campaign booking bypassed the quoted-terms snapshot"); }
  const thirdEmail = "campaign-stale-price@example.invalid";
  const oldTerms = await calculateRentalPrice(pricing, { ...input, customer: { email: thirdEmail }, promoCode: "campaign20" });
  await db.patch(campaign._id, { value: 5 });
  try { await assert.rejects(createPending(pendingArgs(oldTerms, "campaign-terms-attempt-0001", thirdEmail)), isPromoUnavailable); }
  catch { failures.push("Changed campaign terms can accept an earlier discount"); }
  await db.patch(campaign._id, { value: 20 });
  const fourthEmail = "campaign-reactivated@example.invalid";
  const beforeReactivation = await calculateRentalPrice(pricing, { ...input, customer: { email: fourthEmail }, promoCode: "campaign20" });
  const fixtureToken = "fixture_marketing_token_0123456789abcdef";
  process.env.MEDIA_ENGINE_PROMO_TOKEN = fixtureToken;
  process.env.MEDIA_ENGINE_PROMO_PROJECT_ID = "fixture-project";
  await promo.marketingSetActive.handler(ctx, { token: fixtureToken, projectId: "fixture-project", code: "campaign20", active: false });
  await promo.marketingSetActive.handler(ctx, { token: fixtureToken, projectId: "fixture-project", code: "campaign20", active: true });
  try { await assert.rejects(createPending(pendingArgs(beforeReactivation, "campaign-reactivated-attempt-0001", fourthEmail)), isPromoUnavailable); }
  catch { failures.push("A deactivated then reactivated offer can accept an earlier quote"); }
  const fifthEmail = "campaign-admin-toggle@example.invalid";
  const beforeAdminToggle = await calculateRentalPrice(pricing, { ...input, customer: { email: fifthEmail }, promoCode: "campaign20" });
  process.env.ADMIN_TOKEN = "synthetic_admin_token_0123456789abcdef";
  await promo.adminToggle.handler(ctx, { token: process.env.ADMIN_TOKEN, id: campaign._id });
  await promo.adminToggle.handler(ctx, { token: process.env.ADMIN_TOKEN, id: campaign._id });
  try { await assert.rejects(createPending(pendingArgs(beforeAdminToggle, "campaign-admin-toggle-attempt-1", fifthEmail)), isPromoUnavailable); }
  catch { failures.push("Admin deactivation and reactivation did not invalidate an earlier quote"); }
  const expiryEmail = "campaign-expiry@example.invalid";
  const expiryPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: expiryEmail }, promoCode: "campaign20" });
  const expiring = await createPending(pendingArgs(expiryPrice, "campaign-expiry-attempt-0001", expiryEmail));
  await db.patch(expiring.bookingId, { stripeCheckoutSessionId: "cs_campaign_expiry_fixture" });
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, { bookingId: expiring.bookingId, sessionId: "cs_campaign_expiry_fixture", sessionStatus: "expired", paymentStatus: "unpaid" }), true);
  const afterExpiry = await createPending(pendingArgs(expiryPrice, "campaign-expiry-attempt-0002", expiryEmail));
  assert.notEqual(afterExpiry.bookingId, expiring.bookingId, "A verified unpaid expiry releases the campaign reservation");
  const cancelledEmail = "campaign-paid-cancelled@example.invalid";
  const cancelledPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: cancelledEmail }, promoCode: "campaign20" });
  put("bookings", { guestEmail: cancelledEmail, status: "cancelled", promoCode: "campaign20", checkoutPaidAt: now });
  try { await assert.rejects(createPending(pendingArgs(cancelledPrice, "campaign-paid-cancelled-attempt-1", cancelledEmail)), isPromoUnavailable); }
  catch { failures.push("A paid cancelled booking with no redemption releases the once-only offer"); }
  const closedEmail = "campaign-paid-closed@example.invalid";
  const closedPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: closedEmail }, promoCode: "campaign20" });
  put("bookings", { guestEmail: closedEmail, status: "no_handover_closed", promoCode: "campaign20", checkoutPaidAt: now });
  try { await assert.rejects(createPending(pendingArgs(closedPrice, "campaign-paid-closed-attempt-1", closedEmail)), isPromoUnavailable); }
  catch { failures.push("A paid closed booking with no redemption releases the once-only offer"); }
  const legacyPaidEmail = "campaign-confirmed-then-cancelled@example.invalid";
  const legacyPaidPrice = await calculateRentalPrice(pricing, { ...input, customer: { email: legacyPaidEmail }, promoCode: "campaign20" });
  put("bookings", { guestEmail: legacyPaidEmail, status: "cancelled", promoCode: "campaign20", paidConfirmedAt: now });
  try { await assert.rejects(createPending(pendingArgs(legacyPaidPrice, "campaign-legacy-paid-attempt-1", legacyPaidEmail)), isPromoUnavailable); }
  catch { failures.push("A previously confirmed cancelled booking loses its one-use reservation"); }
  const caseEmail = "campaign-case@example.invalid";
  const casePrice = await calculateRentalPrice(pricing, { ...input, customer: { email: caseEmail }, promoCode: "campaign20" });
  const mixedCase = await createPending({ ...pendingArgs(casePrice, "campaign-case-attempt-0001", caseEmail), promoCode: " CAMPAIGN20 " });
  assert.equal((await db.get(mixedCase.bookingId)).promoCode, "campaign20");
  try { await assert.rejects(createPending(pendingArgs(casePrice, "campaign-case-attempt-0002", caseEmail)), isPromoUnavailable); }
  catch { failures.push("A mixed-case booking bypassed the campaign reservation"); }
  assert.deepEqual(failures, [], failures.join("; "));
  console.log("PASS campaign reservation and stale-quote checks");
})().catch(error => { console.error(error); process.exitCode = 1; });

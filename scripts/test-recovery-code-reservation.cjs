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
const email = "recovery-race@example.invalid";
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
  laterChargeConsent: true, lossTheftSavedCardConsent: true,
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
  put("recovery_code_issues", { email, issuedAt: now });
  put("bookings", { guestEmail: email, status: "pending_verification", promoCode: "unrelated-offer" });
  put("bookings", { guestEmail: "another@example.invalid", status: "pending_verification", promoCode: "dbc10off" });
  const price = await calculateRentalPrice(pricing, { ...input, promoCode: "DBC10OFF" });
  assert.equal(price.appliedCode, "dbc10off");
  const firstArgs = pendingArgs(price, "recovery-race-attempt-0001");
  const first = await createPending(firstArgs);
  const booking = await db.get(first.bookingId);
  assert.equal(booking.status, "pending_payment");
  assert.equal(booking.promoCode, "dbc10off");

  // The handler harness runs one mutation at a time (it does not emulate
  // Convex's commit-time OCC retries). This is the serial outcome required
  // when two tabs accepted the same quoted code: first commit reserves it,
  // then the competing transaction's retry sees the pending booking.
  await assert.rejects(
    createPending(pendingArgs(price, "recovery-race-attempt-0002")),
    isPromoUnavailable,
    "A second checkout cannot reserve the same one-use email code while the first checkout is pending",
  );

  await db.patch(booking._id, { stripeCheckoutSessionId: "cs_recovery_fixture" });
  const replay = await createPending(firstArgs);
  assert.equal(replay.reused, true, "The same agreement attempt reuses its pending checkout idempotently");
  assert.equal(replay.bookingId, booking._id);

  // A verified payment can move the original booking to pending verification
  // before confirmation writes the redemption. It still owns the offer.
  await db.patch(booking._id, { status: "pending_verification", checkoutPaidAt: now });
  await assert.rejects(
    createPending(pendingArgs(price, "recovery-race-attempt-0004")),
    isPromoUnavailable,
    "A paid checkout awaiting verification must retain its one-use offer",
  );
  await db.patch(booking._id, { status: "pending_payment", checkoutPaidAt: undefined });

  // Stripe-attested terminal unpaid expiry atomically moves the booking out of
  // pending_payment, releasing the offer for a fresh checkout attempt.
  assert.equal(await bookings.expireUnpaidPending.handler(ctx, {
    bookingId: booking._id,
    sessionId: "cs_recovery_fixture",
    sessionStatus: "expired",
    paymentStatus: "unpaid",
  }), true);
  assert.equal((await db.get(booking._id)).status, "cancelled");
  const retry = await createPending(pendingArgs(price, "recovery-race-attempt-0003"));
  assert.notEqual(retry.bookingId, booking._id, "A verified unpaid expiry releases the one-time offer for retry");

  const redeemedEmail = "recovery-redeemed@example.invalid";
  put("recovery_code_issues", { email: redeemedEmail, issuedAt: now });
  await db.insert("promo_redemptions", { email: redeemedEmail, code: "dbc10off", at: now });
  await assert.rejects(
    recovery.assertRecoveryCodeReservation(ctx, redeemedEmail, "DBC10OFF"),
    isPromoUnavailable,
    "A paid redemption cannot be reserved again",
  );

  console.log("PASS DBC10OFF reservation: pending payment and verification are fenced, same-attempt replay is idempotent, verified unpaid expiry releases, and redeemed offers stay unavailable.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "qa-insurance-recheck-admin";
delete process.env.ADMIN_SESSION_DIDIT_REVIEW_V2;
delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
delete process.env.ADMIN_SESSION_RENTAL_CASES_V2;
delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;
delete process.env.ADMIN_SESSION_VERIFICATION_V2;
const { selectedInsuranceCapacityRecheck } = h.load("convex/adminGafferScope.ts");
const { adminRecheckInsuranceCapacity } = h.load("convex/bookings.ts");
const jobs = [];
const ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
const now = Date.now();
const owner = h.put("accounts", { email: "fixture-renter@example.invalid" });
const other = h.put("accounts", { email: "other-renter@example.invalid" });
const listing = h.put("listings", { title: "Fixture camera", active: true, depositAmount: 100 });
const start = Math.floor(now / 86400000) * 86400000 + 3 * 86400000;
const booking = h.put("bookings", {
  accountId: owner._id, guestEmail: owner.email, renterPersonKey: "a".repeat(64), status: "pending_verification",
  verificationProvider: "didit", diditSessionId: "fixture-provider-session",
  idVerifyStatus: "verified", idVerificationSource: "didit", idVerifiedAt: now - 1000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  verificationConfirmationIssue: "renter_exposure_review", checkoutPaidAt: now - 2000,
  stripeCheckoutSessionId: "cs_insurance_fixture",
  lineItems: [{ listingId: listing._id, title: "Fixture camera", qty: 1, start, end: start, pickupTime: "10:00", returnTime: "17:00", lineTotal: 100 }],
});
(async () => {
  const scope = { token: process.env.ADMIN_TOKEN, accountId: owner._id, bookingId: booking._id };
  await assert.rejects(() => selectedInsuranceCapacityRecheck.handler(ctx, { ...scope, token: "bad" }), /unauthorized/);
  await assert.rejects(() => selectedInsuranceCapacityRecheck.handler(ctx, { ...scope, accountId: other._id }), /Conversation unavailable/);
  const preview = await selectedInsuranceCapacityRecheck.handler(ctx, scope);
  assert.deepEqual(preview, { paidAt: booking.checkoutPaidAt });
  const confirm = { token: scope.token, bookingId: booking._id, expectedAccountId: owner._id, expectedPaidAt: preview.paidAt };
  await assert.rejects(() => adminRecheckInsuranceCapacity.handler(ctx, { ...confirm, token: "bad" }), /unauthorized/);
  for (const change of [{ expectedAccountId: other._id }, { expectedPaidAt: preview.paidAt + 1 }, { expectedPaidAt: undefined }]) {
    assert.deepEqual(await adminRecheckInsuranceCapacity.handler(ctx, { ...confirm, ...change }), { status: "unavailable" });
  }
  assert.equal(jobs.length, 0);
  booking.verificationConfirmationIssue = "provider_confirmation_failed";
  assert.equal(await selectedInsuranceCapacityRecheck.handler(ctx, scope), null);
  assert.deepEqual(await adminRecheckInsuranceCapacity.handler(ctx, confirm), { status: "unavailable" });
  booking.verificationConfirmationIssue = "renter_exposure_review";
  const result = await adminRecheckInsuranceCapacity.handler(ctx, confirm);
  assert.equal(result.status, "queued");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0][1], "checkout.confirmAfterVerification");
  assert.equal(booking.status, "pending_verification");
  console.log("Admin Gaffer insurance recheck tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "fixture-admin";
for (const key of ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2"]) delete process.env[key];
const account = put("accounts", { email: "renter@example.invalid" });
const other = put("accounts", { email: "other@example.invalid" });
const booking = put("bookings", { accountId: account._id, status: "active" });
const row = put("rental_refunds", { bookingId: booking._id, expectedAccountId: account._id, requestId: "original-refund-0001",
  amountPence: 3000, status: "failed", updatedAt: 123, parts: [{ paymentIntentId: "pi_test", stripeRefundId: "re_test", amountPence: 3000, status: "failed" }] });
const { selectedFailedRefundRetry } = load("convex/adminGafferPayment.ts");
const { beginRentalRefundRetry } = load("convex/rentalOperations.ts");
const scope = { token: "fixture-admin", accountId: account._id, bookingId: booking._id };
(async () => {
  await assert.rejects(() => selectedFailedRefundRetry.handler({ db }, { ...scope, token: "bad" }), /unauthorized/);
  await assert.rejects(() => selectedFailedRefundRetry.handler({ db }, { ...scope, accountId: other._id }), /Conversation unavailable/);
  assert.deepEqual(await selectedFailedRefundRetry.handler({ db }, scope), { state: "ready", refundId: row._id, amountPence: 3000, updatedAt: 123 });
  const confirm = { token: scope.token, id: row._id, requestId: "retry-attempt-000001", confirmed: true,
    expectedBookingId: booking._id, expectedAccountId: account._id, expectedUpdatedAt: 123,
    failedParts: [{ paymentIntentId: "pi_test", stripeRefundId: "re_test" }] };
  await assert.rejects(() => beginRentalRefundRetry.handler({ db }, { ...confirm, expectedUpdatedAt: 124 }), /selected refund changed/);
  await assert.rejects(() => beginRentalRefundRetry.handler({ db }, { ...confirm, expectedAccountId: other._id }), /selected refund changed/);
  await db.patch(row._id, { refundStatusConflict: true });
  assert.equal((await selectedFailedRefundRetry.handler({ db }, scope)).state, "review");
  await db.patch(row._id, { refundStatusConflict: undefined, expectedAccountId: other._id });
  assert.equal((await selectedFailedRefundRetry.handler({ db }, scope)).state, "review");
  await db.patch(row._id, { expectedAccountId: account._id });
  put("rental_refunds", { bookingId: booking._id, expectedAccountId: account._id, requestId: "another-refund-0001", amountPence: 3000, status: "failed", updatedAt: 124 });
  assert.equal((await selectedFailedRefundRetry.handler({ db }, scope)).state, "review");
  console.log("PASS Gaffer failed refund selection: scoped authorization, unique ownership, stale confirmation and conflicting evidence.");
})().catch(error => { console.error(error); process.exitCode = 1; });

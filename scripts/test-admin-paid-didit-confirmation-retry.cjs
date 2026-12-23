const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "qa-paid-didit-retry-admin";
delete process.env.ADMIN_SESSION_DIDIT_REVIEW_V2;

const { adminRetryPaidDiditConfirmation, retryPaidDiditConfirmation, markVerificationConfirmationFailure } = h.load("convex/bookings.ts");
const { diditBookingFailureSnapshot } = h.load("convex/lib/diditReconciliationFence.ts");
const jobs = [];
const ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
const now = Date.now();

function paidDiditBooking(overrides = {}) {
  return h.put("bookings", {
    status: "pending_verification",
    verificationProvider: "didit",
    diditSessionId: "fixture-provider-session",
    guestEmail: "fixture-renter@example.invalid",
    idVerifyStatus: "verified",
    idVerificationSource: "didit",
    idVerifiedAt: now - 1000,
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    verificationConfirmationIssue: "provider_confirmation_failed",
    verificationConfirmationRetryAvailableAt: now - 1000,
    checkoutPaidAt: now - 2000,
    stripeCheckoutSessionId: `cs_retry_${jobs.length}_${Math.random()}`,
    ...overrides,
  });
}

(async () => {
  const owner = h.put("accounts", { email: "fixture-renter@example.invalid" });
  const foreign = h.put("accounts", { email: "other-renter@example.invalid" });
  const selected = paidDiditBooking({ accountId: owner._id });
  const { selectedPaidConfirmationRetry } = h.load("convex/adminGafferScope.ts");
  const scope = { token: process.env.ADMIN_TOKEN, accountId: owner._id, bookingId: selected._id };
  await assert.rejects(() => selectedPaidConfirmationRetry.handler(ctx, { ...scope, token: "bad" }), /unauthorized/);
  await assert.rejects(() => selectedPaidConfirmationRetry.handler(ctx, { ...scope, accountId: foreign._id }), /Conversation unavailable/);
  const preview = await selectedPaidConfirmationRetry.handler(ctx, scope);
  assert.equal(preview.retryAt, selected.verificationConfirmationRetryAvailableAt);
  const confirm = { token: scope.token, bookingId: selected._id, expectedAccountId: owner._id, expectedRetryAt: preview.retryAt };
  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { ...confirm, expectedAccountId: foreign._id }), { status: "unavailable" });
  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { ...confirm, expectedRetryAt: preview.retryAt + 1 }), { status: "unavailable" });
  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { ...confirm, expectedRetryAt: undefined }), { status: "unavailable" });
  assert.equal(jobs.length, 0);
  const valid = paidDiditBooking();
  await assert.rejects(
    adminRetryPaidDiditConfirmation.handler(ctx, { token: "renter-token", bookingId: valid._id }),
    /unauthorized/,
    "only an admin can request recovery",
  );

  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: valid._id }), { status: "queued" });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0][0], 0);
  assert.equal(jobs[0][1], "checkout.confirmAfterVerification", "admin recovery re-enters the standard confirmation path");
  assert.deepEqual(jobs[0][2], { bookingId: valid._id });
  assert.equal(valid.status, "pending_verification", "the admin action never directly confirms the rental");
  assert(Number.isSafeInteger(valid.verificationConfirmationRetryRequestedAt));

  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: valid._id }), { status: "already_queued" });
  assert.equal(jobs.length, 1, "repeat clicks within the cooldown do not enqueue duplicate retries");

  for (const [label, overrides] of [
    ["not provider approved", { idVerifyStatus: "processing" }],
    ["different issue", { verificationConfirmationIssue: "inventory_unavailable" }],
    ["cancelled", { cancellationDecision: { status: "pending" } }],
    ["stock unresolved", { checkoutLocalStockStatus: "capacity_conflict" }],
    ["missing paid checkout evidence", { checkoutPaidAt: undefined }],
    ["missing Stripe checkout binding", { stripeCheckoutSessionId: undefined }],
    ["not marked for retry after automatic retries", { verificationConfirmationRetryAvailableAt: undefined }],
  ]) {
    const ineligible = paidDiditBooking(overrides);
    assert.deepEqual(
      await adminRetryPaidDiditConfirmation.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: ineligible._id }),
      { status: "unavailable" },
      `${label} cannot enter the recovery path`,
    );
  }
  assert.equal(jobs.length, 1, "ineligible bookings never queue confirmation");
  for (const [label, overrides] of [
    ["operator cancellation", { cancellationDecision: { kind: "full_refund" } }],
    ["paid handover closure", { noHandoverClosureFence: { decisionId: "closure-fixture" } }],
    ["date-stock transfer", { activeDateStockTransferId: "transfer-fixture" }],
    ["pickup passed and needs new dates", { verificationConfirmationIssue: "rental_window_expired" }],
    ["new provider revision", { diditProviderPendingRevision: 7 }],
  ]) {
    const blocked = paidDiditBooking(overrides);
    const before = jobs.length;
    const snapshot = diditBookingFailureSnapshot(blocked, null);
    assert.equal(await retryPaidDiditConfirmation.handler(ctx, { bookingId: blocked._id, ...snapshot }), "unavailable", `${label} blocks automatic confirmation requeue`);
    assert.equal(await markVerificationConfirmationFailure.handler(ctx, { bookingId: blocked._id }), false, `${label} blocks stale failure alerts`);
    assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: blocked._id }), { status: "unavailable" });
    assert.equal(jobs.length, before, `${label} does not schedule another confirmation`);
  }


  valid.verificationConfirmationRetryRequestedAt = now - 6 * 60 * 1000;
  assert.deepEqual(await adminRetryPaidDiditConfirmation.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: valid._id }), { status: "queued" });
  assert.equal(jobs.length, 2, "an exhausted retry can be requested again after the cooldown");
  const rescheduled = paidDiditBooking({ verificationConfirmationIssue: undefined });
  assert.equal(await retryPaidDiditConfirmation.handler(ctx, { bookingId: rescheduled._id, ...diditBookingFailureSnapshot(rescheduled, null) }), "queued",
    "an approved rental can resume confirmation when the committed date correction clears its issue");
  assert.deepEqual(jobs.at(-1), [0, "checkout.confirmAfterVerification", { bookingId: rescheduled._id }]);
  console.log("PASS admin recovery only queues the standard checkout path for paid, Didit-approved provider failures; rejects other states and rate-limits duplicate requests.");
})().catch(error => { console.error(error); process.exitCode = 1; });

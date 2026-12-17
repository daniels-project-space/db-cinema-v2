const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
harness.setMock("../verificationArchive", { assertVerificationArchive: async (_ctx, booking) => {
  if (!booking.syntheticArchiveReadProof) throw Error("Verification archive is not ready");
} });
const { applyManualBookingVerification, assertManualVerificationConfirmationArchive } = harness.load("convex/lib/manualBookingVerification.ts");
const { decide } = harness.load("convex/manualBookingVerification.ts");
const actionGate = harness.load("shared/renterRentalActionGate.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const hash = value => createHash("sha256").update(value).digest("hex");
const token = "d".repeat(64), readToken = "c".repeat(64), identity = "https://identity.example|operator";
const scheduled = [];
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) }, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["verification:read", "verification:write"] });

(async () => {
  for (const [value, scopes] of [[token, ["verification:write"]], [readToken, ["verification:read"]]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(value), principalId: `admin:${hash(identity)}`, scopes, expiresAt: Date.now() + 60000 });
  const booking = harness.put("bookings", {
    status: "pending_verification", verificationProvider: "didit", diditProviderStatus: "In Review", idVerifyStatus: "manual_review", diditSessionId: "fixture-session", diditEventId: "event-one",
    verificationEvidenceRevision: 2, checkoutPaymentStatus: "paid", checkoutPaidAt: Date.now(), checkoutPaymentAmountPence: 1000, checkoutExpectedAmountPence: 1000,
    checkoutPaymentCurrency: "GBP", currency: "GBP", stripeCheckoutSessionId: "cs_test", stripePaymentIntentId: "pi_test", syntheticArchiveReadProof: true,
    lineItems: [{ start: Date.now() + 86400000, pickupTime: "12:00" }], pickupTime: "12:00",
  });
  const input = { token, bookingId: booking._id, requestId: "fixture_request_0001", decision: "approve", reason: "Checked all documents", expectedRevision: 2, expectedSessionId: "fixture-session", expectedEventId: "event-one", expectedStatus: "manual_review" };
  await assert.rejects(decide.handler(ctx, input), /not available yet/, "public mutation remains disabled until rollout is qualified");
  await assert.rejects(applyManualBookingVerification(ctx, { ...input, token: readToken }), /unauthorized/);
  await assert.rejects(applyManualBookingVerification({ ...ctx, auth: { getUserIdentity: async () => null } }, input), /unauthorized/);
  await assert.rejects(applyManualBookingVerification(ctx, { ...input, reason: "short" }), /reason/);
  await assert.rejects(applyManualBookingVerification(ctx, { ...input, expectedSessionId: "wrong" }), /changed/);
  booking.cancellationDecision = {};
  await assert.rejects(applyManualBookingVerification(ctx, input), /paid, open/);
  delete booking.cancellationDecision;
  booking.checkoutPaymentStatus = "unpaid";
  await assert.rejects(applyManualBookingVerification(ctx, input), /paid, open/);
  booking.checkoutPaymentStatus = "paid";
  booking.diditReviewClaim = { requestId: "inflight" };
  await assert.rejects(applyManualBookingVerification(ctx, input), /changed/);
  delete booking.diditReviewClaim;
  booking.pickupTime = "invalid";
  assert.equal(harness.load("shared/verificationProgress.ts").diditApprovalWithinVerificationWindow(booking, Date.now()), true, "an explicit valid item pickup takes precedence over the booking-level time");
  booking.lineItems[0].pickupTime = "invalid";
  await assert.rejects(applyManualBookingVerification(ctx, input), /pickup time is unknown/);
  booking.pickupTime = "12:00";
  booking.lineItems[0].pickupTime = "12:00";
  booking.lineItems = [{ start: Date.now() - 86400000, pickupTime: "12:00" }];
  await assert.rejects(applyManualBookingVerification(ctx, input), /verification window is closed/);
  booking.lineItems = [{ start: Date.now() + 86400000, pickupTime: "12:00" }];
  booking.syntheticArchiveReadProof = false;
  await assert.rejects(applyManualBookingVerification(ctx, input), /archive/);
  booking.syntheticArchiveReadProof = true;
  const result = await applyManualBookingVerification(ctx, input);
  assert.deepEqual(result, { replayed: false, revision: 3 });
  assert.equal(booking.manualVerificationDecision.evidenceRevision, 3);
  assert.equal(booking.idVerifyStatus, "manual_review", "manual decisions never change the provider status");
  assert.equal(booking.idVerifiedAt, undefined, "manual decisions never create an account verification badge");
  assert.equal(actionGate.hasBookingManualApproval(booking), true, "the decision is bound to the exact session and evidence revision");
  assert.equal(actionGate.bookingVerificationProvenance(booking), null, "a saved manual decision cannot bypass the disabled rollout gate");
  assert.equal(actionGate.renterHandoverDetailsReady({ ...booking, status: "confirmed", paidConfirmedAt: Date.now() - 1 }), false, "the disabled override cannot disclose handover details even if other booking fields indicate confirmation");
  assert.equal(actionGate.hasBookingManualApproval({ ...booking, diditSessionId: "new-session" }), false, "a replacement session invalidates an earlier manual decision");
  assert.equal(actionGate.hasBookingManualApproval({ ...booking, verificationEvidenceRevision: 4 }), false, "updated provider evidence invalidates an earlier manual decision");
  assert.equal(actionGate.hasBookingManualApproval({ ...booking, returnDecision: {} }), false, "a return decision invalidates the manual approval");
  assert.deepEqual(scheduled, [[0, "checkout.confirmAfterVerification", { bookingId: booking._id }]], "resume through the normal payment and live-stock confirmation flow");
  booking.syntheticArchiveReadProof = false;
  await assert.rejects(assertManualVerificationConfirmationArchive(ctx, booking, "manual"), /archive/, "archive must still be readable when confirmation executes");
  await assertManualVerificationConfirmationArchive(ctx, booking, "didit");
  booking.syntheticArchiveReadProof = true;
  await assertManualVerificationConfirmationArchive(ctx, booking, "manual");
  assert.deepEqual(await applyManualBookingVerification(ctx, input), { replayed: true, revision: 3, superseded: false });
  booking.cancellationDecision = { kind: "cancel" };
  assert.equal((await applyManualBookingVerification(ctx, input)).superseded, true, "cancelled rentals cannot report a replayed approval as current");
  delete booking.cancellationDecision;
  assert.equal(scheduled.length, 1, "decision replay does not reschedule confirmation");
  assert.equal(harness.tables.get("manual_verification_decisions").length, 1);
  await assert.rejects(applyManualBookingVerification(ctx, { ...input, reason: "Different audit reason" }), /already used/);
  const revocation = { ...input, requestId: "fixture_request_0002", decision: "revoke", reason: "Evidence no longer valid", expectedRevision: 3 };
  assert.deepEqual(await applyManualBookingVerification(ctx, revocation), { replayed: false, revision: 4 });
  assert.equal(booking.manualVerificationDecision, undefined);
  assert.equal(scheduled.length, 1, "revocation cannot trigger confirmation");
  assert.deepEqual(await applyManualBookingVerification(ctx, input), { replayed: true, revision: 3, superseded: true });
  assert.equal(booking.manualVerificationDecision, undefined, "replaying an old approval never restores it after revocation");
  await assert.rejects(applyManualBookingVerification(ctx, { ...input, requestId: "fixture_request_0003" }), /changed/);
  harness.setMock("./lib/renterRentalActionGate", {
    bookingVerificationProvenance: () => "manual",
    hasBookingDiditApproval: () => false,
    renterHandoverDetailsReady: () => false,
    rentalVerificationSourceAllowed: async () => true,
  });
  const bookings = harness.load("convex/bookings.ts");
  const pending = harness.put("bookings", { status: "pending_verification", verificationProvider: "didit", lineItems: [], syntheticArchiveReadProof: false });
  await assert.rejects(bookings.confirm.handler(ctx, { bookingId: pending._id }), /archive/, "the real confirmation mutation must reject a stale manual archive before stock or status changes");
  assert.equal(pending.status, "pending_verification");
  console.log("PASS manual booking decision: scope, stale evidence, archive proof, audit and idempotency; public feature remains disabled.");
})().catch(error => { console.error(error); process.exitCode = 1; });

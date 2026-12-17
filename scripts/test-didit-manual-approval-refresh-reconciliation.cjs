const assert = require("node:assert/strict");
const { load, put, db, setMock } = require("./lib/rentalTestHarness.cjs");

setMock("../shared/laterHandoverRollout", {
  LATER_HANDOVER_REVERIFICATION_READY: true,
  HISTORICAL_WEBHOOK_ROUTING_READY: false,
  ROTATED_SOURCE_AUTH_READY: false,
});
setMock("../shared/verificationSourceRollout", { SOURCE_LEVEL_FENCE_READY: true });
setMock("./lib/rentalExposure", {
  attachRenterPerson: async () => {},
  assertRenterExposure: async () => {},
  renterExposure: async () => ({}),
  replacementValues: async () => ({}),
});
setMock("./verificationArchive", {
  queueVerificationArchive: async () => {},
  assertVerificationArchive: async () => {},
  saveAccountDiditVerificationWithArchive: async () => {},
});
setMock("./rentalChat", { postRentalMessage: async () => "verification-message" });
setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {} });
setMock("./lib/verificationArchiveLink", { retainVerificationArchiveLink: async () => {} });
setMock("./lib/restrictedIdentityMatch", {
  sameAccountApprovedDiditSource: async () => null,
  notifyRestrictedIdentityMatch: async () => false,
});

Object.assign(process.env, {
  DIDIT_API_KEY: "fixture-only",
  DIDIT_WORKFLOW_ID: "workflow-fixture",
  DIDIT_WEBHOOK_SECRET: "unused-fixture-secret",
  DIDIT_APPLICATION_ID: "application-fixture",
  DIDIT_ENVIRONMENT: "sandbox",
  INVOICE_SECRET: "fixture-identity-secret",
});

const bookings = load("convex/bookings.ts");
const didit = load("convex/didit.ts");
let now = Date.UTC(2030, 0, 2, 12, 0, 15);
const rentalDay = Date.UTC(2030, 0, 2);
const eventAt = now - 60_000;
const booking = put("bookings", {
  status: "pending_verification",
  verificationProvider: "didit",
  idVerificationSource: "didit",
  idVerifyStatus: "manual_review",
  verificationChecks: { identity: "review", selfie: "review", address: "review" },
  diditSessionId: "didit-manual-refresh-session",
  diditProviderStatus: "In Review",
  diditEventId: "earlier-review-event",
  diditEventAt: eventAt - 30_000,
  guestEmail: "manual-refresh@example.invalid",
  stripeCheckoutSessionId: "cs_manual_refresh_fixture",
  checkoutPaidAt: now - 120_000,
  checkoutPaymentStatus: "paid",
  checkoutPaymentAmountPence: 10_000,
  checkoutPaymentCurrency: "GBP",
  stripePaymentIntentId: "pi_manual_refresh_fixture",
  total: 100,
  currency: "GBP",
  pickupTime: "10:00",
  returnTime: "12:00",
  lineItems: [{
    listingId: "fixture-camera",
    qty: 1,
    start: rentalDay,
    end: rentalDay + 86_400_000,
    pickupTime: "10:00",
    returnTime: "12:00",
  }],
});

const providerSnapshot = {
  session_id: booking.diditSessionId,
  session_kind: "user",
  vendor_data: `dbc-booking-${booking._id}`,
  workflow_id: "workflow-fixture",
  status: "Approved",
  contact_details: { email: booking.guestEmail },
  decision_trace: { decided_by: "manual", automatic_status: "In Review" },
  status_override: { overridden_at: new Date(eventAt).toISOString() },
  id_verifications: [{ status: "In Review", full_name: "Fixture Renter", date_of_birth: "1990-04-03" }],
  liveness_checks: [{ status: "In Review" }],
  face_matches: [{ status: "In Review" }],
  poa_verifications: [{ status: "In Review" }],
};

const scheduled = [];
const persistenceCtx = {
  db,
  scheduler: {
    runAfter: async (delay, reference, args) => scheduled.push({ delay, reference: String(reference), args }),
  },
};
const canonical = (ref) => String(ref).replace(":", ".");
const actionCtx = {
  runQuery: async (reference, args) => {
    assert.equal(canonical(reference), "bookings.verificationAccess");
    assert.equal(args.bookingId, booking._id);
    return structuredClone(booking);
  },
  runMutation: async (reference, args) => {
    const ref = canonical(reference);
    if (ref === "bookings.claimDiditProgressRefresh")
      return bookings.claimDiditProgressRefresh.handler(persistenceCtx, args);
    if (ref === "bookings.setDiditResult")
      return bookings.setDiditResult.handler(persistenceCtx, args);
    if (ref === "bookings.markDiditSuccessfulRead")
      return bookings.markDiditSuccessfulRead.handler(persistenceCtx, args);
    throw new Error(`Unexpected verification mutation: ${ref}`);
  },
};

(async () => {
  const previousFetch = global.fetch;
  const previousNow = Date.now;
  const reviewSnapshot = {
    ...providerSnapshot,
    status: "In Review",
    decision_trace: undefined,
    status_override: undefined,
  };
  let report = reviewSnapshot;
  Date.now = () => now;
  global.fetch = async () => new Response(JSON.stringify(report), { status: 200 });
  try {
    const request = {
      bookingId: booking._id,
      checkoutSessionId: booking.stripeCheckoutSessionId,
    };
    const pending = await didit.refreshProgress.handler(actionCtx, request);
    assert(["unchanged", "late"].includes(pending.status), "a check after cutoff can still find the provider's earlier pending review");
    assert.equal(booking.idVerifyStatus, "manual_review");
    assert(!scheduled.some(job => job.reference === "checkout.confirmAfterVerification"));
    now += 20_000;
    let replacedSnapshot = false;
    const concurrentContext = {
      ...actionCtx,
      runMutation: async (ref, args) => {
        if (canonical(ref) === "bookings.markDiditSuccessfulRead") {
          replacedSnapshot = true;
          await db.patch(booking._id, { diditEventId: "newer-provider-event", diditEventAt: now - 1 });
        }
        return actionCtx.runMutation(ref, args);
      },
    };
    const concurrentResult = await didit.refreshProgress.handler(concurrentContext, request);
    assert.equal(replacedSnapshot, true, "the newer provider event arrives during an otherwise unchanged read");
    assert.equal(concurrentResult.status, "stale", "the action cannot report unchanged after the database rejects its read fence");
    assert.equal(booking.diditEventId, "newer-provider-event");
    now += 20_000;
    report = providerSnapshot;
    const result = await didit.refreshProgress.handler(actionCtx, request);
    assert.equal(result.status, "updated", "a later renter-authorized refresh reconciles the manual approval entered before cutoff");
  } finally {
    global.fetch = previousFetch;
    Date.now = previousNow;
  }

  assert.equal(booking.idVerifyStatus, "verified", "the website stores Didit's final session approval");
  assert.equal(booking.diditProviderStatus, "Approved");
  assert.equal(booking.diditDecisionAt, eventAt, "the website uses Didit's override timestamp, not the later refresh time");
  assert.equal(booking.verificationExpiresAt, eventAt + 90 * 86_400_000, "the website starts the 90-day pass at the provider decision");
  assert.deepEqual(booking.verificationChecks, { identity: "approved", selfie: "approved", address: "approved" },
    "the provider's final approval is authoritative when its feature rows remain stale in review");
  assert.deepEqual(booking.diditProviderCheckDiscrepancies, [
    { feature: "identity", state: "review" },
    { feature: "selfie", state: "review" },
    { feature: "address", state: "review" },
  ], "stale provider feature rows remain visible for diagnostics");
  assert(scheduled.some(job => job.reference === "checkout.confirmAfterVerification" && job.args?.bookingId === booking._id),
    "the paid rental enters the normal guarded checkout-confirmation path");

  console.log("PASS a pending read after cutoff can be rechecked to recover a timely manual Didit approval, save the 90-day pass and wake guarded booking confirmation");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

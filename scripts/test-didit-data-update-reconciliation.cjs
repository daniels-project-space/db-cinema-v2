const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");

harness.setMock("../shared/laterHandoverRollout", {
  LATER_HANDOVER_REVERIFICATION_READY: true,
  HISTORICAL_WEBHOOK_ROUTING_READY: true,
  ROTATED_SOURCE_AUTH_READY: false,
});
harness.setMock("../shared/verificationSourceRollout", { SOURCE_LEVEL_FENCE_READY: true });
Object.assign(process.env, {
  DIDIT_API_KEY: "fixture-key",
  DIDIT_WORKFLOW_ID: "workflow-fixture",
  DIDIT_WEBHOOK_SECRET: "fixture-secret",
  DIDIT_APPLICATION_ID: "fixture-app",
  DIDIT_ENVIRONMENT: "sandbox",
  INVOICE_SECRET: "fixture-identity-secret",
});

harness.setMock("./lib/rentalExposure", {
  attachRenterPerson: async () => {},
  assertRenterExposure: async () => {},
  renterExposure: async () => {},
  replacementValues: async () => {},
});
harness.setMock("./verificationArchive", {
  queueVerificationArchive: async () => {},
  assertVerificationArchive: async () => {},
  saveAccountDiditVerificationWithArchive: async () => {},
});
harness.setMock("./lib/restrictedIdentityMatch", {
  sameAccountApprovedDiditSource: async () => null,
  notifyRestrictedIdentityMatch: async () => false,
});

const didit = harness.load("convex/didit.ts");
const bookings = harness.load("convex/bookings.ts");
const now = Date.now();
harness.put("normalized_account_email_migrations", {
  key: "accounts-v1",
  cursor: null,
  complete: true,
  updatedAt: now,
});

const scheduled = [];
const persistCtx = {
  db: harness.db,
  scheduler: {
    runAfter: async (delay, reference, args) => scheduled.push({ delay, reference, args }),
  },
};
let serial = 0;
function makeBooking(sessionId, checkoutSessionId) {
  return harness.put("bookings", {
    status: "pending_verification",
    checkoutPaidAt: Date.now(),
    verificationProvider: "didit",
    diditSessionId: sessionId,
    stripeCheckoutSessionId: checkoutSessionId,
    guestEmail: `ella-${++serial}@example.invalid`,
    idVerifyStatus: "manual_review",
    verificationChecks: { identity: "approved", selfie: "approved", address: "review" },
    lineItems: [],
  });
}

function reportFor(booking, status, addressStatus = "Approved") {
  const decidedAt = new Date(Date.now() - 2_000).toISOString();
  return {
    session_id: booking.diditSessionId,
    session_kind: "user",
    vendor_data: `dbc-booking-${booking._id}`,
    workflow_id: "workflow-fixture",
    status,
    contact_details: { email: booking.guestEmail },
    decision_trace: { decided_at: decidedAt, decided_by: "manual" },
    id_verifications: [{ status: "Approved", full_name: "Ella Knott", date_of_birth: "1990-04-03" }],
    liveness_checks: [{ status: "Approved" }],
    face_matches: [{ status: "Approved" }],
    // Deliberately stale detail rows reproduce Didit showing an approved final
    // decision while a cached/per-check POA row still says it is under review.
    poa_verifications: [{ status: addressStatus }],
  };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

const reports = new Map();
const fetched = [];
global.fetch = async url => {
  const parsed = new URL(String(url));
  const sessionId = parsed.pathname.split("/").filter(Boolean)[2];
  fetched.push(sessionId);
  const report = reports.get(sessionId);
  assert(report, `unexpected Didit session request: ${sessionId}`);
  return new Response(JSON.stringify(report), { status: 200, headers: { "content-type": "application/json" } });
};

const bookingById = id => harness.db.get(id);
async function persistDiditResult(args) {
  return bookings.setDiditResult.handler(persistCtx, args);
}

async function signedDataUpdate(booking, report, eventId) {
  reports.set(booking.diditSessionId, report);
  const stamp = Math.floor(Date.now() / 1000);
  const event = {
    webhook_type: "data.updated",
    environment: "sandbox",
    application_id: "fixture-app",
    workflow_id: "workflow-fixture",
    session_kind: "user",
    vendor_data: `dbc-booking-${booking._id}`,
    session_id: booking.diditSessionId,
    event_id: eventId,
    created_at: stamp,
    timestamp: stamp,
    // Didit data.updated callbacks can omit both status and decision.
  };
  const body = JSON.stringify(event);
  const signedBody = JSON.stringify(canonical(event));
  const signature = crypto.createHmac("sha256", "fixture-secret").update(signedBody).digest("hex");
  const webhookCtx = {
    runQuery: async (reference, args) => {
      if (String(reference) === "bookings.verificationAccess")
        return bookings.verificationAccess.handler(persistCtx, args);
      throw new Error(`unexpected webhook query ${reference}`);
    },
    runMutation: async (reference, args) => {
      if (String(reference) === "bookings.setDiditResult") return persistDiditResult(args);
      throw new Error(`unexpected webhook mutation ${reference}`);
    },
  };
  return didit.webhook.handler(webhookCtx, { body, signature, timestamp: String(stamp) });
}

async function adminSync(booking, report) {
  reports.set(booking.diditSessionId, report);
  const syncCtx = {
    runQuery: async (reference, args) => {
      if (String(reference) === "bookings.verificationAccess")
        return bookings.verificationAccess.handler(persistCtx, args);
      throw new Error(`unexpected sync query ${reference}`);
    },
    runMutation: async (reference, args) => {
      if (String(reference) === "bookings.claimDiditProgressRefresh")
        return bookings.claimDiditProgressRefresh.handler(persistCtx, args);
      if (String(reference) === "bookings.setDiditResult") return persistDiditResult(args);
      if (String(reference) === "bookings.markDiditSuccessfulRead")
        return bookings.markDiditSuccessfulRead.handler(persistCtx, args);
      if (String(reference) === "bookings.recordDiditReconcileFailure")
        return bookings.recordDiditReconcileFailure.handler(persistCtx, args);
      throw new Error(`unexpected sync mutation ${reference}`);
    },
  };
  return didit.refreshProgress.handler(syncCtx, {
    bookingId: booking._id,
    checkoutSessionId: booking.stripeCheckoutSessionId,
  });
}

(async () => {
  const webhookBooking = makeBooking("didit-data-updated-001", "cs_data_updated");
  const finalApproved = reportFor(webhookBooking, "Approved", "In Review");
  assert.equal(await signedDataUpdate(webhookBooking, finalApproved, "event-data-approved"), true);
  assert.equal(webhookBooking.idVerifyStatus, "verified", "a final Didit approval must pass even if the POA detail row is stale");
  assert.equal(webhookBooking.diditProviderStatus, "Approved");
  assert.deepEqual(webhookBooking.verificationChecks, { identity: "approved", selfie: "approved", address: "approved" });
  assert.deepEqual(webhookBooking.diditProviderCheckDiscrepancies, [{ feature: "address", state: "review" }], "stale per-check data remains visible for audit");
  assert.equal(webhookBooking.diditManualApprovalSessionId, webhookBooking.diditSessionId, "manual provider approval is recorded");
  assert(scheduled.some(job => String(job.reference).includes("confirmAfterVerification") && job.args?.bookingId === webhookBooking._id),
    "a paid booking is sent through the normal verification confirmation path");

  const syncBooking = makeBooking("didit-admin-sync-001", "cs_admin_sync");
  const syncResult = await adminSync(syncBooking, reportFor(syncBooking, "Approved", "In Review"));
  assert.equal(syncResult.status, "updated", "admin Sync Didit reconciles the provider's final approval");
  assert.equal(syncBooking.idVerifyStatus, "verified");
  assert.deepEqual(syncBooking.diditProviderCheckDiscrepancies, [{ feature: "address", state: "review" }]);

  const stillReviewing = makeBooking("didit-document-only-001", "cs_document_only");
  stillReviewing.diditProviderCheckDiscrepancies = [{ feature: "address", state: "review" }];
  const reviewResult = await adminSync(stillReviewing, reportFor(stillReviewing, "In Review", "Approved"));
  assert.equal(reviewResult.status, "updated");
  assert.equal(stillReviewing.idVerifyStatus, "manual_review", "approving one document does not bypass Didit's overall In Review state");
  assert.equal(stillReviewing.verificationChecks.address, "approved", "the newly approved document status is still synchronized");
  assert.deepEqual(stillReviewing.diditProviderCheckDiscrepancies, [], "a later provider snapshot clears resolved discrepancy notes");
  assert(!scheduled.some(job => String(job.reference).includes("confirmAfterVerification") && job.args?.bookingId === stillReviewing._id),
    "an overall Didit review never releases a booking");

  assert(fetched.includes("didit-data-updated-001"), "data.updated fetches the bound Didit decision");
  assert(fetched.includes("didit-admin-sync-001"), "manual Sync Didit fetches the current bound decision");
  console.log("PASS Didit data.updated and manual sync reconcile final approval, preserve stale-check audit, and respect overall In Review status.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

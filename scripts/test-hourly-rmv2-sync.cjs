const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const bookings = load("convex/bookings.ts");
const { diditFailureState } = load("convex/lib/diditReconciliationFence.ts");

const DAY = 86400000;
const checks = { identity: "approved", selfie: "approved", address: "approved" };
const personKey = "ab".repeat(32);

function syncState(booking) {
  return { status: booking.rmv2SyncStatus ?? null, revision: booking.rmv2Revision ?? 0, dueAt: booking.rmv2SyncDueAt ?? null };
}

(async () => {
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
  const now = clock;
  const approvedAt = now - 5 * DAY;
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  put("didit_reconcile_sweeps", { key: "open-sessions", generation: 7, phase: "dispatch", updatedAt: now });
  const booking = put("bookings", {
    status: "confirmed",
    guestEmail: "hourly-sync@example.invalid",
    verificationProvider: "didit",
    idVerifyStatus: "verified",
    idVerificationSource: "didit",
    verificationChecks: checks,
    diditSessionId: "hourly-session",
    diditEventId: "webhook-approval",
    diditEventAt: approvedAt,
    diditProviderStatus: "Approved",
    diditDecisionAt: approvedAt,
    diditSessionApprovedAt: approvedAt,
    diditSessionApprovedAtTrusted: true,
    diditSessionApprovalSeen: true,
    diditPersonKeySessionId: "hourly-session",
    diditProviderCheckDiscrepancies: [],
    idVerifiedAt: approvedAt,
    verificationExpiresAt: approvedAt + 90 * DAY,
    verificationUpdatedAt: approvedAt,
    verificationEvidenceRevision: 4,
    diditReadGeneration: 3,
    renterPersonKey: personKey,
    paidConfirmedAt: approvedAt,
    checkoutPaidAt: approvedAt,
    lineItems: [],
    rmv2Revision: 2,
    rmv2SyncStatus: "delivered",
    rmv2DeliveredRevision: 2,
  });

  const providerResult = {
    bookingId: booking._id,
    sessionId: booking.diditSessionId,
    status: "verified",
    providerStatus: "Approved",
    decisionAt: approvedAt,
    poaPostcodes: [],
    checks,
    reconciliation: true,
    requireApplied: true,
    sweepGeneration: 7,
    expectedManualDecisionAt: null,
    expectedLateBlockedEventId: null,
    expectedLateBlockedEventAt: null,
  };
  const withoutStamp = () => {
    const copy = structuredClone(booking);
    delete copy.diditReconciledAt;
    return copy;
  };
  async function reconcile(eventId, eventAt) {
    return bookings.setDiditResult.handler(ctx, {
      ...providerResult,
      eventId,
      eventAt,
      expectedEventId: booking.diditEventId,
      expectedEventAt: booking.diditEventAt,
    });
  }

  clock = now;
  const reads = [];
  const originalQuery = db.query.bind(db);
  db.query = (table) => { reads.push(table); return originalQuery(table); };
  try {
    const before = withoutStamp();
    assert.equal(await reconcile("reconcile-hour-1", now), true, "an unchanged hourly Didit read still counts as applied");
    assert.deepEqual(withoutStamp(), before, "an unchanged provider result leaves booking fields identical apart from the reconciled stamp");
    assert.equal(booking.diditReconciledAt, now);
  } finally { db.query = originalQuery; }
  assert.equal(reads.includes("verification_archives"), false, "an unchanged sweep does not read the verification archive");
  assert.equal(reads.includes("verification_documents"), false);
  assert.equal(reads.includes("bookings"), false, "an unchanged sweep does not scan renter bookings");
  assert.equal(reads.includes("admin_notifications"), false);
  const stamped = booking.diditReconciledAt;
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    ...providerResult, eventId: booking.diditEventId, eventAt: booking.diditEventAt,
    expectedEventId: booking.diditEventId, expectedEventAt: booking.diditEventAt,
  }), false, "replaying the stored event stays idempotent");
  assert.equal(booking.diditReconciledAt, stamped, "same-event idempotency does not move the reconcile clock");
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    ...providerResult, eventId: "stale-sweep", eventAt: now, sweepGeneration: 1,
    expectedEventId: booking.diditEventId, expectedEventAt: booking.diditEventAt,
  }), false, "a stale sweep cannot stamp a newer run");
  assert.equal(booking.diditReconciledAt, stamped);
  const snapshot = diditFailureState(booking);
  assert.equal(await bookings.markDiditReconciled.handler(ctx, {
    bookingId: booking._id, sessionId: booking.diditSessionId, attemptedAt: now, sweepGeneration: 7,
    eventId: "reconcile-hour-1", eventAt: now, readGeneration: booking.diditReadGeneration, email: booking.guestEmail,
    ownerAccountId: null, manualDecisionAt: null, stateSnapshot: snapshot,
  }), false, "the reconcile fence still requires the provider event that was actually stored");
  assert.equal(booking.diditReconciledAt, stamped);
  clock = now + 60 * 60 * 1000;
  const beforeSecond = withoutStamp();
  assert.equal(await reconcile("reconcile-hour-2", clock), true);
  assert.deepEqual(withoutStamp(), beforeSecond);
  assert.equal(booking.diditReconciledAt, clock);
  assert.equal(booking.diditEventId, "webhook-approval", "an unchanged provider result does not move the event fence");
  assert.equal(booking.verificationEvidenceRevision, 4, "an unchanged provider result does not move the evidence fence");
  assert.equal(booking.idVerifyStatus, "verified");
  assert.equal(booking.verificationUpdatedAt, approvedAt, "an unchanged provider read does not refresh the verification timestamp");
  assert.deepEqual(syncState(booking), { status: "delivered", revision: 2, dueAt: null }, "an unchanged hourly reconcile does not queue Rental Manager");

  const declinedAt = now + 2 * 60 * 60 * 1000;
  clock = declinedAt;
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: booking._id,
    sessionId: booking.diditSessionId,
    eventId: "provider-declined",
    eventAt: declinedAt,
    status: "rejected",
    providerStatus: "Declined",
    poaPostcodes: [],
    checks: { identity: "rejected", selfie: "approved", address: "approved" },
    reconciliation: true,
    requireApplied: true,
    sweepGeneration: 7,
    expectedEventId: booking.diditEventId,
    expectedEventAt: booking.diditEventAt,
    expectedManualDecisionAt: null,
    expectedLateBlockedEventId: null,
    expectedLateBlockedEventAt: null,
  }), true);
  assert.equal(booking.idVerifyStatus, "rejected");
  assert.equal(booking.verificationUpdatedAt, declinedAt, "a real verification change records when it changed");
  assert.equal(booking.rmv2SyncStatus, "pending", "a real verification change still queues Rental Manager immediately");
  assert.equal(booking.rmv2Revision, 3);
  assert.equal(booking.diditEventId, "provider-declined");
  assert.equal(booking.verificationEvidenceRevision, 5, "a changed provider result still advances the evidence fence");
  const declinedSnapshot = diditFailureState({ ...booking, verificationEvidenceRevision: 4 });
  assert.equal(await bookings.markDiditReconciled.handler(ctx, {
    bookingId: booking._id, sessionId: booking.diditSessionId, attemptedAt: declinedAt, sweepGeneration: 7,
    eventId: "provider-declined", eventAt: declinedAt, readGeneration: booking.diditReadGeneration, email: booking.guestEmail,
    ownerAccountId: null, manualDecisionAt: null, stateSnapshot: declinedSnapshot,
  }), true, "the reconcile fence still advances after a result that was fully applied");
  const revisionAfterDecline = booking.verificationEvidenceRevision;
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: booking._id, sessionId: booking.diditSessionId, eventId: "provider-declined", eventAt: declinedAt,
    status: "rejected", providerStatus: "Declined", poaPostcodes: [],
    checks: { identity: "rejected", selfie: "approved", address: "approved" },
    reconciliation: true, requireApplied: true, sweepGeneration: 7,
    expectedEventId: "provider-declined", expectedEventAt: declinedAt, expectedManualDecisionAt: null,
    expectedLateBlockedEventId: null, expectedLateBlockedEventAt: null,
  }), false, "replaying the applied event stays idempotent");
  assert.equal(booking.verificationEvidenceRevision, revisionAfterDecline);

  const current = put("bookings", {
    status: "pending_verification",
    idVerifyStatus: "verified",
    idVerifiedAt: now - DAY,
    verificationProvider: "didit",
    diditSessionId: "current-pass",
    rmv2Revision: 1,
    rmv2SyncStatus: "delivered",
    rmv2DeliveredRevision: 1,
    lineItems: [],
  });
  const expired = put("bookings", {
    status: "pending_verification",
    idVerifyStatus: "verified",
    idVerificationSource: "didit",
    verificationChecks: checks,
    idVerifiedAt: now - 91 * DAY,
    verificationProvider: "didit",
    diditSessionId: "expired-pass",
    renterPersonKey: personKey,
    rmv2Revision: 1,
    rmv2SyncStatus: "delivered",
    rmv2DeliveredRevision: 1,
    lineItems: [],
  });
  await bookings.expireRentalVerifications.handler(ctx, {});
  assert.equal(current.idVerifyStatus, "verified");
  assert.deepEqual(syncState(current), { status: "delivered", revision: 1, dueAt: null }, "a still-valid verification is not patched or synced");
  assert.equal(expired.idVerifyStatus, "requires_input");
  assert.equal(expired.rmv2SyncStatus, "pending", "a verification that actually expires still syncs");
  assert.equal(expired.rmv2Revision, 2);
  await bookings.expireRentalVerifications.handler(ctx, {});
  assert.equal(expired.rmv2Revision, 2, "the next hourly expiry pass does not sync the same rental again");

  console.log("PASS hourly Rental Manager sync: unchanged Didit and expiry passes queue nothing; a real verification change still syncs.");
  } finally { Date.now = realNow; }
})().catch(error => { console.error(error); process.exitCode = 1; });

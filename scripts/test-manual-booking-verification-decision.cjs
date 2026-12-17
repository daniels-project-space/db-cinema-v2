const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");

global.crypto ??= webcrypto;

const ownerIdentity = "https://identity.example|manual-verification-owner";
const readOnlyIdentity = "https://identity.example|manual-verification-read-only";
const ownerToken = "a".repeat(64);
const readOnlyToken = "b".repeat(64);
const digest = value => createHash("sha256").update(value).digest("hex");
process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({
  [ownerIdentity]: ["verification:write"],
  [readOnlyIdentity]: ["verification:read"],
});

const ownerSession = {
  tokenDigest: digest(ownerToken),
  principalId: `admin:${digest(ownerIdentity)}`,
  scopes: ["verification:write"],
  expiresAt: Date.now() + 60 * 60 * 1000,
};
const readOnlySession = {
  tokenDigest: digest(readOnlyToken),
  principalId: `admin:${digest(readOnlyIdentity)}`,
  scopes: ["verification:read"],
  expiresAt: Date.now() + 60 * 60 * 1000,
};
harness.put("admin_sessions_v2", ownerSession);
harness.put("admin_sessions_v2", readOnlySession);

const adminAuth = harness.load("convex/adminAccountSessionV2.ts");
harness.setMock("../adminAccountSessionV2", {
  assertAdminScopeSession: adminAuth.assertAdminScopeSession,
  assignedIdentityDigest: adminAuth.assignedIdentityDigest,
});
const archive = harness.load("convex/verificationArchive.ts");
const readProof = harness.load("convex/lib/verificationReadProof.ts");
Object.assign(process.env, {
  DIDIT_API_KEY: "fixture-only",
  DIDIT_WORKFLOW_ID: "workflow-fixture",
  DIDIT_WEBHOOK_SECRET: "unused-fixture-secret",
  DIDIT_APPLICATION_ID: "application-fixture",
  DIDIT_ENVIRONMENT: "sandbox",
  INVOICE_SECRET: "fixture-only-identity-secret",
});
harness.setMock("./rentalChat", { postRentalMessage: async () => "synthetic-message" });
harness.setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {} });
harness.setMock("./lib/verificationArchiveLink", { retainVerificationArchiveLink: async () => {} });

const { applyManualBookingVerification } = harness.load("convex/lib/manualBookingVerification.ts");
const { hasBookingManualApproval } = harness.load("shared/renterRentalActionGate.ts");
const { nextVerificationEvidenceRevision } = harness.load("shared/verificationEvidenceRevision.ts");
const { setDiditResult } = harness.load("convex/bookings.ts");

function makeBooking(overrides = {}) {
  const now = Date.now();
  return harness.put("bookings", {
    status: "pending_verification",
    verificationProvider: "didit",
    diditProviderStatus: "In Review",
    diditSessionId: `session-${Math.random().toString(16).slice(2)}`,
    diditEventId: `event-${Math.random().toString(16).slice(2)}`,
    idVerifyStatus: "manual_review",
    verificationEvidenceRevision: 4,
    checkoutPaymentStatus: "paid",
    checkoutPaidAt: now - 60_000,
    checkoutPaymentAmountPence: 10_000,
    checkoutExpectedAmountPence: 10_000,
    checkoutPaymentCurrency: "GBP",
    currency: "GBP",
    stripeCheckoutSessionId: `cs-${Math.random().toString(16).slice(2)}`,
    stripePaymentIntentId: `pi-${Math.random().toString(16).slice(2)}`,
    lineItems: [{ start: now + 7 * 86400000, end: now + 8 * 86400000, pickupTime: "12:00" }],
    pickupTime: "12:00",
    verificationChecks: { identity: "review", selfie: "approved", address: "review" },
    ...overrides,
  });
}

function context(identity = ownerIdentity) {
  const scheduled = [];
  return {
    db: harness.db,
    storage: { delete: async () => {} },
    auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) },
    scheduler: { runAfter: async (...args) => scheduled.push(args) },
    scheduled,
  };
}

async function prepareFreshArchive(ctx, booking) {
  const account = harness.put("accounts", { email: `${booking._id}@example.invalid` });
  booking.accountId = account._id;
  booking.guestEmail = account.email;
  await archive.queueVerificationArchive(ctx, booking);
  const archiveRow = harness.tables.get("verification_archives").find(row => row.bookingId === booking._id);
  assert(archiveRow, "archive request is scoped to the synthetic booking");
  const lease = await archive.claim.handler(ctx, { archiveId: archiveRow._id });
  const documents = [
    { kind: "identity-0-front_image", storageId: `file-id-${booking._id}`, contentType: "image/jpeg" },
    { kind: "address-0", storageId: `file-address-${booking._id}`, contentType: "application/pdf" },
  ];
  for (const document of documents) {
    const sha256 = digest(`${booking._id}:${document.kind}`);
    const size = 100;
    harness.put("_storage", { _id: document.storageId, sha256, size, contentType: document.contentType });
    await archive.save.handler(ctx, { archiveId: archiveRow._id, generation: lease.generation, ...document, sha256, size });
  }
  await archive.finish.handler(ctx, { archiveId: archiveRow._id, generation: lease.generation, complete: true });
  const candidate = await archive.reuseReadCandidate.handler(ctx, { bookingId: booking._id });
  await archive.recordReadProof.handler(ctx, {
    archiveId: archiveRow._id,
    generation: candidate.generation,
    proofGeneration: archiveRow.readProofGeneration,
    snapshot: readProof.verificationReadSnapshot(candidate.documents),
  });
  // An unknown supplemental status is intentionally fail-closed.  Marking the
  // fixture's check as complete mirrors the archive worker's final pass.
  archiveRow.supplementalStatus = "pending";
  archiveRow.supplementalCheckVersion = 2;
  await archive.assertVerificationArchive(ctx, booking);
}

function decisionInput(booking, requestId = `manual-decision-${Math.random().toString(16).slice(2)}`, token = ownerToken) {
  return {
    token,
    bookingId: booking._id,
    requestId,
    decision: "approve",
    reason: "Didit is in review; archived evidence checked by the rental team.",
    expectedRevision: booking.verificationEvidenceRevision,
    expectedSessionId: booking.diditSessionId,
    expectedEventId: booking.diditEventId ?? null,
    expectedStatus: booking.idVerifyStatus,
  };
}

(async () => {
  const booking = makeBooking();
  const ctx = context();
  const input = decisionInput(booking, "manual-approval-request-0001");
  await prepareFreshArchive(ctx, booking);
  const providerState = {
    status: booking.status,
    providerStatus: booking.diditProviderStatus,
    verifyStatus: booking.idVerifyStatus,
    checks: booking.verificationChecks,
    source: booking.idVerificationSource,
    verifiedAt: booking.idVerifiedAt,
    expiry: booking.verificationExpiresAt,
  };

  const saved = await applyManualBookingVerification(ctx, input);
  assert.deepEqual(saved, { replayed: false, revision: 5 });
  assert.equal(booking.verificationEvidenceRevision, 5);
  assert.equal(hasBookingManualApproval(booking), true);
  assert.equal(booking.diditProviderStatus, providerState.providerStatus);
  assert.equal(booking.idVerifyStatus, providerState.verifyStatus);
  assert.deepEqual(booking.verificationChecks, providerState.checks);
  assert.equal(booking.idVerificationSource, providerState.source);
  assert.equal(booking.idVerifiedAt, providerState.verifiedAt);
  assert.equal(booking.verificationExpiresAt, providerState.expiry);
  const confirmationJobs = () => ctx.scheduled.filter(job => String(job[1]) === "checkout.confirmAfterVerification");
  assert.equal(confirmationJobs().length, 1, "pending booking uses the existing guarded confirmation worker");

  const replay = await applyManualBookingVerification(ctx, input);
  assert.deepEqual(replay, { replayed: true, revision: 5, superseded: false });
  assert.equal(confirmationJobs().length, 1, "same request replays without a second confirmation job");

  const readOnly = context(readOnlyIdentity, readOnlyToken);
  await assert.rejects(() => applyManualBookingVerification(readOnly, decisionInput(makeBooking(), undefined, readOnlyToken)), /unauthorized/);
  await assert.rejects(() => applyManualBookingVerification(context("https://identity.example|unassigned"), decisionInput(makeBooking())), /unauthorized/);
  await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(makeBooking(), undefined, "c".repeat(64))), /unauthorized/);

  for (const overrides of [
    { diditProviderStatus: "Approved", idVerifyStatus: "verified" },
    { diditProviderStatus: "Declined", idVerifyStatus: "rejected" },
    { diditProviderStatus: "In Review", idVerifyStatus: "rejected" },
    { diditProviderStatus: "Approved", idVerifyStatus: "manual_review" },
  ]) {
    const candidate = makeBooking(overrides);
    await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(candidate)), /currently show In Review/);
  }

  for (const stockStatus of ["capacity_conflict", "unknown"]) {
    const candidate = makeBooking({ checkoutLocalStockStatus: stockStatus });
    await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(candidate)), /stock review/);
  }

  const unpaid = makeBooking({ checkoutPaymentStatus: "unpaid" });
  await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(unpaid)), /paid, open Didit rental/);
  const wrongAmount = makeBooking({ checkoutPaymentAmountPence: 9_999 });
  await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(wrongAmount)), /paid, open Didit rental/);
  const closed = makeBooking({ status: "returned" });
  await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(closed)), /paid, open Didit rental/);

  for (const change of [
    { verificationEvidenceRevision: 5 },
    { diditSessionId: "replacement-session" },
    { diditEventId: "newer-provider-event" },
    { idVerifyStatus: "requires_input" },
  ]) {
    const candidate = makeBooking();
    const staleInput = decisionInput(candidate);
    Object.assign(candidate, change);
    await assert.rejects(() => applyManualBookingVerification(context(), staleInput), /evidence changed/);
  }

  const withoutArchive = makeBooking();
  await assert.rejects(() => applyManualBookingVerification(context(), decisionInput(withoutArchive)), /fully archived/);
  assert.equal(withoutArchive.manualVerificationDecision, undefined, "missing archive proof cannot save a manual decision");

  const providerRace = makeBooking();
  const raceCtx = context();
  await prepareFreshArchive(raceCtx, providerRace);
  const raceInput = decisionInput(providerRace, "manual-approval-request-race-01");
  await applyManualBookingVerification(raceCtx, raceInput);
  const revisionBeforeProviderResult = providerRace.verificationEvidenceRevision;
  const providerResultAt = Date.now();
  assert.equal(await setDiditResult.handler(raceCtx, {
    bookingId: providerRace._id,
    sessionId: providerRace.diditSessionId,
    eventId: "provider-approved-after-admin-read",
    status: "verified",
    providerStatus: "Approved",
    eventAt: providerResultAt,
    decisionAt: providerResultAt,
    poaPostcodes: [],
    checks: { identity: "approved", selfie: "approved", address: "approved" },
  }), true, "a later real Didit handler result applies against the existing session");
  assert.equal(providerRace.verificationEvidenceRevision, nextVerificationEvidenceRevision({ verificationEvidenceRevision: revisionBeforeProviderResult }));
  assert.equal(providerRace.diditProviderStatus, "Approved");
  assert.equal(hasBookingManualApproval(providerRace), false,
    "a newer Didit result advances the evidence revision and supersedes the booking-only human decision");
  assert.equal(providerRace.idVerifyStatus, "verified", "the provider result, not the manual decision, owns Didit status");
  const staleReplay = await applyManualBookingVerification(raceCtx, raceInput);
  assert.equal(staleReplay.superseded, true, "a duplicate approval request cannot revive a decision superseded by Didit");

  const beforeRevoke = providerState;
  const revokeInput = {
    ...decisionInput(booking, "manual-revoke-request-0001"),
    decision: "revoke",
    expectedRevision: booking.verificationEvidenceRevision,
    expectedStatus: booking.idVerifyStatus,
    reason: "The evidence review must be reassessed by the team.",
  };
  const revoked = await applyManualBookingVerification(ctx, revokeInput);
  assert.deepEqual(revoked, { replayed: false, revision: 6 });
  assert.equal(hasBookingManualApproval(booking), false);
  assert.equal(booking.idVerifyStatus, beforeRevoke.verifyStatus, "revocation does not falsify Didit's status");
  await assert.rejects(() => applyManualBookingVerification(ctx, {
    ...revokeInput,
    requestId: "manual-revoke-request-0002",
    expectedRevision: booking.verificationEvidenceRevision,
  }), /no current manual approval/);

  console.log("PASS per-booking manual Didit decision fixture: scoped admin authorization, paid receipt and stock gates, exact evidence revision/session/event, real archived-byte read proof, provider-review race fencing, idempotency, and revocation without changing Didit or account reuse fields.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

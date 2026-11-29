const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { hasBookingManualApproval, hasBookingDiditApproval, bookingVerificationProvenance } = load("shared/renterRentalActionGate.ts");
const { nextVerificationEvidenceRevision } = load("shared/verificationEvidenceRevision.ts");

assert.equal(nextVerificationEvidenceRevision({}), 1);
assert.equal(nextVerificationEvidenceRevision({ verificationEvidenceRevision: 4 }), 5);
for (const revision of [-1, 1.5, Number.MAX_SAFE_INTEGER, Infinity])
  assert.throws(() => nextVerificationEvidenceRevision({ verificationEvidenceRevision: revision }), /invalid/);

const now = Date.now();
const booking = {
  verificationProvider: "didit",
  status: "pending_verification",
  diditSessionId: "session_one",
  verificationEvidenceRevision: 3,
  idVerifyStatus: "manual_review",
  manualVerificationDecision: {
    kind: "approve",
    principalId: `admin:${"a".repeat(64)}`,
    reason: "Documents checked in person",
    decidedAt: now,
    sessionId: "session_one",
    evidenceRevision: 3,
  },
};
assert.equal(hasBookingManualApproval(booking, now), true);
assert.equal(hasBookingDiditApproval(booking), false);
assert.equal(hasBookingDiditApproval({ ...booking, idVerifyStatus: "verified", idVerificationSource: "didit", idVerifiedAt: Date.now() + 86400000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } }), false, "a future-dated Didit approval cannot authorize rental actions");
assert.equal(bookingVerificationProvenance(booking), null, "manual decisions remain disabled until their complete lifecycle is qualified");
for (const change of [
  { diditSessionId: "session_two" },
  { verificationEvidenceRevision: 4 },
  { verificationEvidenceRevision: 0 },
  { verificationProvider: "other" },
  { status: "cancelled" },
  { status: "returned" },
  { cancellationDecision: {} },
  { returnDecision: {} },
]) assert.equal(hasBookingManualApproval({ ...booking, ...change }, now), false);
for (const change of [
  { kind: "revoke" },
  { principalId: "legacy-shared-admin" },
  { reason: "short" },
  { decidedAt: now + 1 },
  { evidenceRevision: 2 },
]) assert.equal(hasBookingManualApproval({ ...booking, manualVerificationDecision: { ...booking.manualVerificationDecision, ...change } }, now), false);
console.log("Booking-only manual verification provenance tests passed");

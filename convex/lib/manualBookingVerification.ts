import { assertAdminScopeSession, assignedIdentityDigest } from "../adminAccountSessionV2";
import { assertVerificationArchive } from "../verificationArchive";
import { hasSuccessfulPaidCheckoutReceipt } from "./paidCheckoutReceipt";
import { diditApprovalWithinVerificationWindow } from "../../shared/verificationProgress";
import { nextVerificationEvidenceRevision } from "../../shared/verificationEvidenceRevision";
import { hasBookingManualApproval } from "../../shared/renterRentalActionGate";
import { internal } from "../_generated/api";

type DecisionInput = {
  token: string;
  bookingId: any;
  requestId: string;
  decision: "approve" | "revoke";
  reason: string;
  expectedRevision: number;
  expectedSessionId: string;
  expectedEventId: string | null;
  expectedStatus: string;
};

export async function applyManualBookingVerification(ctx: any, input: DecisionInput) {
  await assertAdminScopeSession(ctx, input.token, "verification:write");
  const principalId = `admin:${await assignedIdentityDigest(ctx)}`;
  const reason = input.reason.trim();
  if ((input.decision !== "approve" && input.decision !== "revoke") ||
      !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestId) || reason.length < 10 || reason.length > 400)
    throw Error("A request identifier and a reason of 10–400 characters are required.");
  const prior = await ctx.db.query("manual_verification_decisions")
    .withIndex("by_booking_request", (query: any) => query.eq("bookingId", input.bookingId).eq("requestId", input.requestId)).unique();
  if (prior) {
    if (prior.principalId !== principalId || prior.kind !== input.decision || prior.reason !== reason ||
        prior.expectedRevision !== input.expectedRevision || prior.sessionId !== input.expectedSessionId ||
        prior.expectedEventId !== input.expectedEventId || prior.expectedStatus !== input.expectedStatus)
      throw Error("This verification request identifier was already used for a different decision.");
    const booking = await ctx.db.get(input.bookingId);
    const superseded = !booking || booking.verificationEvidenceRevision !== prior.evidenceRevision ||
      booking.diditSessionId !== prior.sessionId || !!booking.cancellationDecision || !!booking.returnDecision ||
      ["cancelled", "returned"].includes(booking.status) ||
      (prior.kind === "approve" && booking.manualVerificationDecision?.evidenceRevision !== prior.evidenceRevision);
    return { replayed: true, revision: prior.evidenceRevision, superseded };
  }
  const booking = await ctx.db.get(input.bookingId);
  if (!booking || !["pending_verification", "confirmed", "active"].includes(booking.status) ||
      booking.verificationProvider !== "didit" || booking.cancellationDecision || booking.returnDecision ||
      !hasSuccessfulPaidCheckoutReceipt(booking))
    throw Error("A paid, open Didit rental is required.");
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
      (booking.verificationEvidenceRevision ?? 0) !== input.expectedRevision ||
      !input.expectedSessionId || booking.diditSessionId !== input.expectedSessionId ||
      (booking.diditEventId ?? null) !== input.expectedEventId || booking.idVerifyStatus !== input.expectedStatus ||
      booking.diditReviewClaim || booking.diditRetryClaim)
    throw Error("Verification evidence changed. Refresh before deciding.");
  const now = Date.now();
  if (input.decision === "approve") {
    if (booking.idVerifyStatus !== "manual_review" || booking.diditProviderStatus !== "In Review")
      throw Error("Didit must currently show In Review before this rental can be approved manually.");
    if (["capacity_conflict", "unknown"].includes(booking.checkoutLocalStockStatus))
      throw Error("Resolve the booking's stock review before approving verification.");
    if (!diditApprovalWithinVerificationWindow(booking, now))
      throw Error("The verification window is closed or the pickup time is unknown.");
    await assertVerificationArchive(ctx, booking);
  } else if (!hasBookingManualApproval(booking, now)) {
    throw Error("There is no current manual approval for this rental to revoke.");
  }
  const revision = nextVerificationEvidenceRevision(booking);
  await ctx.db.insert("manual_verification_decisions", {
    bookingId: input.bookingId, requestId: input.requestId, kind: input.decision, principalId, reason,
    decidedAt: now, sessionId: input.expectedSessionId, expectedRevision: input.expectedRevision,
    evidenceRevision: revision, expectedEventId: input.expectedEventId, expectedStatus: input.expectedStatus,
  });
  await ctx.db.patch(input.bookingId, {
    verificationEvidenceRevision: revision,
    manualVerificationDecision: input.decision === "approve"
      ? { kind: "approve", principalId, reason, decidedAt: now, sessionId: input.expectedSessionId, evidenceRevision: revision }
      : undefined,
  });
  if (input.decision === "approve" && booking.status === "pending_verification")
    await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: input.bookingId });
  return { replayed: false, revision };
}

export async function assertManualVerificationConfirmationArchive(ctx: any, booking: any, provenance: string | null) {
  if (provenance === "manual") await assertVerificationArchive(ctx, booking);
}

export function hasValidPaidCheckoutTimestamp(booking: any, now = Date.now()): boolean {
  return Number.isSafeInteger(booking?.checkoutPaidAt) && booking.checkoutPaidAt > 0 && booking.checkoutPaidAt <= now;
}

export function hasValidPaidConfirmationTimestamp(booking: any, now = Date.now()): boolean {
  return Number.isSafeInteger(booking?.paidConfirmedAt) && booking.paidConfirmedAt > 0 && booking.paidConfirmedAt <= now;
}

export function paidPendingVerificationTimestampInvalid(booking: any, now = Date.now()): boolean {
  return booking?.status === "pending_verification" &&
    booking.checkoutPaidAt != null &&
    !hasValidPaidCheckoutTimestamp(booking, now);
}

/** Paid booking still awaiting verification may ask for a date change.
 * This does not unlock handover, pickup details, or confirmation. */
export function paidPendingVerificationDateRequestAllowed(booking: any, now = Date.now()): boolean {
  return isPaidPendingVerificationBooking(booking, now) &&
    !booking.cancellationDecision && !booking.returnDecision &&
    booking.noHandoverClosureFence == null;
}

export function isPaidPendingVerificationBooking(booking: any, now = Date.now()): boolean {
  return booking?.status === "pending_verification" &&
    !checkoutLocalStockNeedsReview(booking) &&
    hasValidPaidCheckoutTimestamp(booking, now);
}

export function checkoutLocalStockNeedsReview(booking: any): boolean {
  return ["pending_payment", "pending_verification"].includes(booking?.status) &&
    (booking?.checkoutLocalStockStatus === "capacity_conflict" || booking?.checkoutLocalStockStatus === "unknown");
}

/** Stored sync errors may carry Rental Manager's own status after a colon
 * (`paid_pending_stock_claim_unconfirmed:request_conflict`); this is the code. */
export function rmv2SyncErrorCode(error: unknown): string {
  return typeof error === "string" ? error.split(":", 1)[0] : "";
}

/** Financial reporting may proceed separately while a paid stock claim is unresolved. */
export function managerFinancialStockReview(booking: any): boolean {
  return booking?.status === "pending_verification" && (checkoutLocalStockNeedsReview(booking) ||
    ["paid_pending_stock_claim_unconfirmed", "paid_pending_stock_capacity_conflict",
      "paid_pending_stock_evidence_missing", "paid_pending_stock_window_invalid"].includes(rmv2SyncErrorCode(booking.rmv2SyncError)));
}

export function paidCheckoutStockReviewPending(booking: any, now = Date.now()): boolean {
  return checkoutLocalStockNeedsReview(booking) && Number.isSafeInteger(booking?.checkoutPaidAt) && booking.checkoutPaidAt > 0 && booking.checkoutPaidAt <= now;
}

/** Missing raw status is supported for historical approvals; contradictory
 * or malformed current provider evidence must never be treated as approval. */
export function diditProviderStatusAllowsApproval(status: unknown): boolean {
  if (status == null) return true;
  return typeof status === "string" && status.trim().replace(/\s+/g, " ").toLowerCase() === "approved";
}

export function hasBookingDiditApproval(booking: any, now = Date.now()): boolean {
  return !!booking &&
    booking.diditProviderPendingRevision == null &&
    diditProviderStatusAllowsApproval(booking.diditProviderStatus) &&
    booking.verificationProvider === "didit" &&
    booking.idVerifyStatus === "verified" &&
    ["didit", "reused_didit"].includes(booking.idVerificationSource) &&
    ((Number.isSafeInteger(booking.idVerifiedAt) && booking.idVerifiedAt > 0 && booking.idVerifiedAt <= now) ||
      (booking.idVerificationSource === "didit" && booking.idVerifiedAt == null && booking.diditConfirmedUndatedApproval === true &&
        ["confirmed", "active"].includes(booking.status) && hasValidPaidConfirmationTimestamp(booking, now))) &&
    ["identity", "selfie", "address"].every(key => booking.verificationChecks?.[key] === "approved");
}

export function hasBookingManualApproval(booking: any, now = Date.now()): boolean {
  const decision = booking?.manualVerificationDecision;
  return !!booking && booking.verificationProvider === "didit" && !!decision &&
    decision.kind === "approve" &&
    typeof decision.principalId === "string" && /^admin:[a-f0-9]{64}$/.test(decision.principalId) &&
    typeof decision.reason === "string" && decision.reason.trim().length >= 10 && decision.reason.length <= 400 &&
    Number.isSafeInteger(decision.decidedAt) && decision.decidedAt > 0 && decision.decidedAt <= now &&
    typeof booking.diditSessionId === "string" && booking.diditSessionId.length > 0 &&
    decision.sessionId === booking.diditSessionId &&
    Number.isSafeInteger(booking.verificationEvidenceRevision) && booking.verificationEvidenceRevision > 0 &&
    decision.evidenceRevision === booking.verificationEvidenceRevision &&
    !booking.cancellationDecision && !booking.returnDecision && !["cancelled", "returned"].includes(booking.status);
}

export const MANUAL_BOOKING_VERIFICATION_READY = false;

export function bookingVerificationProvenance(booking: any): "didit" | "manual" | null {
  if (booking?.diditProviderPendingRevision != null) return null;
  if (hasBookingDiditApproval(booking)) return "didit";
  return MANUAL_BOOKING_VERIFICATION_READY && hasBookingManualApproval(booking) ? "manual" : null;
}

export function renterRentalActionReady(booking: any): boolean {
  return !!booking &&
    booking.noHandoverClosureFence == null &&
    booking.checkoutSubstitutionStockPending !== true &&
    booking.verificationLateApprovalBlocked !== true &&
    !(booking.verificationLateBlockedProviderStatus === "Approved" && booking.verificationLateBlockedAt != null) &&
    booking.checkoutLocalStockStatus !== "capacity_conflict" && booking.checkoutLocalStockStatus !== "unknown" &&
    ["confirmed", "active"].includes(booking.status) &&
    hasValidPaidConfirmationTimestamp(booking) &&
    (booking.status === "active" || verificationCoversPickups(booking) && (verificationValidUntil(booking) ?? 0) > Date.now()) &&
    bookingVerificationProvenance(booking) !== null;
}

export const renterHandoverDetailsReady = renterRentalActionReady;

export function assertRenterRentalActionReady(booking: any): void {
  if (!renterRentalActionReady(booking))
    throw Error("Rental changes are available after payment and Didit verification are complete.");
}
import { verificationCoversPickups, verificationValidUntil } from "./verificationPickupValidity";

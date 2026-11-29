import {isSavedCardRental} from './savedCardSecurity';
import {bookingVerificationExpired, verificationPickupIssue} from './verificationProgress';
import {hasBookingDiditApproval} from './renterRentalActionGate';
export type VerificationBooking = {
  status: string;
  fulfilment?: string | null;
  idVerifyStatus?: string;
  idVerificationSource?: string | null;
  verificationProvider?: string | null;
  diditProviderPendingRevision?: number | null;
  verificationChecks?: Record<string, string> | null;
  requiresDroneLicence?: boolean;
  droneLicenceStatus?: string;
  depositHoldAmount?: number;
  depositHoldStatus?: string | null;
  securityPolicyVersion?: string | null;
  savedCardStatus?: string | null;
  depositHoldExpiresAt?: number | null;
  verificationArchiveReady?: boolean;
  verificationWindowClosed?: boolean;
  verificationExpiresAt?: number | null;
  idVerifiedAt?: number | null;
  paidConfirmedAt?: number | null;
  checkoutPaidAt?: number | null;
  documentExpiresAt?: number | null;
  pickupVerificationIssue?: "unknown" | "expires" | null;
  laterPickupStatus?: "ready" | "needs_verification" | "unknown" | null;
  lineItems?: { start: number; pickupTime?: string | null }[];
  pickupTime?: string | null;
};
/** A paid stock reservation is separate from permission to hand over equipment. */
export function rentalStageLabel(b: VerificationBooking): string {
  if (b.status === "active") return "On hire";
  if (b.status === "returned") return "Returned";
  if (b.status === "cancelled") return "Cancelled";
  const pickupIssue = b.pickupVerificationIssue ?? (Array.isArray(b.lineItems) ? verificationPickupIssue(b) : null);
  if (b.status === "pending_verification") {
    if (b.diditProviderPendingRevision != null) return "Verification being checked";
    if (b.idVerifyStatus === "verified" && bookingVerificationExpired(b)) return "Verification expired";
    if (b.idVerifyStatus === "verified" && pickupIssue === "expires") return "Verify again before pickup";
    if (b.idVerifyStatus === "verified" && pickupIssue === "unknown") return "Pickup time needs review";
    if (hasBookingDiditApproval(b)) return "Verification passed · confirmation pending";
    if (b.verificationWindowClosed) return "Verification window passed";
    if (b.idVerifyStatus === "manual_review") return "Verification needs review";
    if (b.idVerifyStatus === "requires_input") return "Documents needed";
    if (b.idVerifyStatus === "rejected") return "Verification needs attention";
    return "Verification pending";
  }
  if (b.status !== "confirmed") return "Awaiting payment";
  if (b.diditProviderPendingRevision != null) return "Verification being checked";
  if (b.idVerifyStatus === "verified" && pickupIssue === "expires") return "Verify again before pickup";
  if (b.idVerifyStatus === "verified" && pickupIssue === "unknown") return "Pickup time needs review";
  if (isSavedCardRental(b) && b.savedCardStatus !== 'saved') return "Awaiting saved-card setup";
  if (b.depositHoldAmount && (b.depositHoldStatus !== "held" || (b.depositHoldExpiresAt != null && b.depositHoldExpiresAt <= Date.now()))) return "Awaiting card authorisation";
  if (b.idVerifyStatus === "manual_review") return "Verification needs review";
  if (b.idVerifyStatus === "requires_input") return "Documents needed";
  if (b.idVerifyStatus === "rejected") return "Verification needs attention";
  if (!hasBookingDiditApproval(b) || bookingVerificationExpired(b)) return "Awaiting verification";
  if (b.requiresDroneLicence && b.droneLicenceStatus !== "approved") return "Awaiting drone licence";
  return "Verification approved";
}

import { bookingVerificationExpired, securityReady, verificationChecksApproved, verificationPickupIssue } from "./verificationProgress";
import { hasBookingDiditApproval } from "./renterRentalActionGate";
import type { VerificationBooking } from "./rentalReadiness";
import {isSavedCardRental} from './savedCardSecurity';

export function verificationLinkLabel(booking: VerificationBooking, reviewed: boolean, now = Date.now()): string {
  if (booking.diditProviderPendingRevision != null) return "Verification being checked · view progress";
  if (booking.idVerifyStatus === "verified" && !reviewed && bookingVerificationExpired(booking, now)) return "Verification expired · view next steps";
  if (booking.idVerifyStatus === "verified" && ["pending_verification", "confirmed"].includes(booking.status)) {
    const issue = Array.isArray(booking.lineItems) ? verificationPickupIssue(booking, now) : booking.pickupVerificationIssue;
    if (issue === "expires") return "Verification needed before pickup · view options";
    if (issue === "unknown") return "Check pickup time · view verification";
  }
  if (booking.idVerifyStatus === "verified" && booking.requiresDroneLicence && booking.droneLicenceStatus !== "approved") {
    if (booking.droneLicenceStatus === "review") return "Drone licence review · view progress";
    if (booking.droneLicenceStatus === "requires_input") return "Replace drone licence · view progress";
    return "Upload drone licence · view progress";
  }
  if (reviewed) return "View approved verification";
  if (booking.idVerifyStatus === "requires_input") return "Continue verification · view progress";
  if (booking.idVerifyStatus === "manual_review") return "Verification needs review · view progress";
  if (booking.idVerifyStatus === "rejected") return "Verification needs attention · view progress";
  if (!booking.idVerifyStatus || booking.idVerifyStatus === "required") return "Open verification and uploads";
  return "View verification progress";
}

/** Display real provider decisions; payment alone never means pickup approval. */
export function verificationJourney(
  booking: VerificationBooking & {
    cancellationPending?: boolean;
    returnPending?: boolean;
  },
  now = Date.now(),
) {
  const closed =
    ["cancelled", "returned"].includes(booking.status) ||
    !!booking.cancellationPending ||
    !!booking.returnPending;
  const paymentAt = booking.status === "pending_verification" ? booking.checkoutPaidAt : booking.paidConfirmedAt;
  const paid = ["pending_verification", "confirmed", "active", "returned"].includes(booking.status) &&
    Number.isSafeInteger(paymentAt) && paymentAt! > 0 && paymentAt! <= now;
  const unexpired = !bookingVerificationExpired(booking, now);
  const checksPassed = verificationChecksApproved(booking.verificationChecks);
  const verified = hasBookingDiditApproval(booking, now) && unexpired;
  const reviewed = verified;
  const documents = unexpired && !["requires_input", "rejected"].includes(booking.idVerifyStatus ?? "") && (checksPassed || verified);
  const drone =
    !booking.requiresDroneLicence || booking.droneLicenceStatus === "approved";
  const security =
    securityReady(booking) &&
    (!booking.depositHoldAmount ||
      (booking.depositHoldExpiresAt != null &&
        booking.depositHoldExpiresAt > now));
  const paymentConfirmed = Number.isSafeInteger(booking.paidConfirmedAt) && booking.paidConfirmedAt! > 0 && booking.paidConfirmedAt! <= now;
  const pickupIssue = ["pending_verification", "confirmed"].includes(booking.status) && Array.isArray(booking.lineItems)
    ? verificationPickupIssue(booking, now) : booking.pickupVerificationIssue;
  const laterPickupStatus = !closed && booking.status === "active" ? booking.laterPickupStatus ?? null : null;
  const laterPickupNeedsVerification = laterPickupStatus === "needs_verification";
  const laterPickupUnknown = laterPickupStatus === "unknown";
  const delivery = booking.fulfilment === "delivery";
  const ready = !closed && !pickupIssue && !laterPickupNeedsVerification && !laterPickupUnknown && booking.status !== "pending_verification" && paid && paymentConfirmed && reviewed && drone && security;
  const steps = [
    {
      label: "Payment",
      detail: paid ? "Completed" : "Awaiting payment",
      done: paid,
    },
    {
      label: "Documents",
      detail: documents ? "Checks complete" : booking.diditProviderPendingRevision != null ? "Checking result" : booking.idVerifyStatus === "processing" ? "Verification in progress" : "Verify your identity",
      done: documents,
    },
    {
      label: "Review",
      detail: reviewed
        ? "Approved"
        : booking.diditProviderPendingRevision != null
            ? "Checking result"
        : booking.idVerifyStatus === "processing"
            ? "Verification in progress"
            : booking.idVerifyStatus === "manual_review"
              ? "Review needed"
              : booking.idVerifyStatus === "requires_input"
                ? "Action needed"
                : booking.idVerifyStatus === "rejected"
                  ? "Needs attention"
                  : "Awaiting checks",
      done: reviewed,
    },
    ...(booking.requiresDroneLicence
      ? [
          {
            label: "Drone licence",
            detail: drone ? "Approved" : "Upload and review",
            done: drone,
          },
        ]
      : []),
    {
      label: laterPickupUnknown
        ? "Handover status"
        : laterPickupNeedsVerification
          ? delivery ? "Later delivery" : "Later pickup"
          : delivery ? "Ready for delivery" : "Ready for pickup",
      detail: laterPickupUnknown ? "Needs checking" : laterPickupNeedsVerification ? "Verification needed" : ready
        ? "All set"
        : booking.status === "pending_verification"
          ? "Booking confirmation pending"
        : pickupIssue === "unknown"
          ? "Pickup time needs review"
        : pickupIssue
          ? "Verification needed before pickup"
        : reviewed && drone
          ? isSavedCardRental(booking) ? "Complete saved-card setup" : "Card hold required"
          : "Awaiting checks",
      done: ready,
    },
  ];
  return {
    steps,
    current: closed ? -1 : steps.findIndex((step) => !step.done),
    paid,
    reviewed,
    documents,
    laterPickupStatus,
    ready,
    closed,
  };
}

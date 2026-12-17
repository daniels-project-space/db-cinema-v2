import { bookingVerificationExpired, securityReady, verificationChecksApproved, verificationPickupIssue } from "./verificationProgress";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "./renterRentalActionGate";
import { rentalStageLabel, type VerificationBooking } from "./rentalReadiness";
import {isSavedCardRental} from './savedCardSecurity';

export function verificationLinkLabel(booking: VerificationBooking, reviewed: boolean, now = Date.now()): string {
  if (booking.status === "no_handover_closed") return "Closed without pickup · view rental";
  if (booking.noHandoverClosurePending) return "Closing without pickup · view rental";
  if (booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking, now)) return "Payment needs checking · view status";
  if (booking.status === "pending_verification" && booking.verificationConfirmationIssue) return `${rentalStageLabel(booking)} · view status`;
  if (booking.status === "pending_verification" && booking.stockReviewPending) return "Equipment reservation under review · view status";
  if (booking.verificationWindowClosed && booking.idVerifyStatus !== "verified") return "Verification window passed · view status";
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
  const noHandover = booking.status === "no_handover_closed" || !!booking.noHandoverClosurePending;
  const closed =
    noHandover || ["cancelled", "returned"].includes(booking.status) ||
    !!booking.cancellationPending ||
    !!booking.returnPending;
  const paymentAt = booking.status === "pending_verification" || noHandover ? booking.checkoutPaidAt : booking.paidConfirmedAt;
  const paid = ["pending_verification", "confirmed", "active", "returned", "no_handover_closed"].includes(booking.status) &&
    Number.isSafeInteger(paymentAt) && paymentAt! > 0 && paymentAt! <= now;
  const unexpired = !bookingVerificationExpired(booking, now);
  const checksPassed = verificationChecksApproved(booking.verificationChecks);
  const verified = hasBookingDiditApproval(booking, now) && unexpired;
  const reviewed = verified;
  const providerChecking = booking.diditProviderPendingRevision != null;
  const documents = !providerChecking && unexpired && !["requires_input", "rejected"].includes(booking.idVerifyStatus ?? "") && (checksPassed || verified);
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
  const dateCorrectionRequired = !closed && booking.status === "pending_verification" && booking.verificationConfirmationIssue === "rental_window_expired";
  const ready = !closed && !pickupIssue && !laterPickupNeedsVerification && !laterPickupUnknown && booking.status !== "pending_verification" && paid && paymentConfirmed && reviewed && drone && security;
  const steps = [
    {
      label: "Payment",
      detail: paid ? "Completed" : noHandover ? "Check rental history" : "Awaiting payment",
      done: paid,
    },
    {
      label: "Documents",
      detail: documents ? "Checks complete" : noHandover ? "Closed" : providerChecking ? "Checking result" : booking.idVerifyStatus === "processing" ? "Verification in progress" : "Verify your identity",
      done: documents,
    },
    {
      label: "Review",
      detail: reviewed
        ? "Approved"
        : noHandover ? "Closed"
        : providerChecking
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
      label: noHandover || dateCorrectionRequired ? "Handover" : laterPickupUnknown
        ? "Handover status"
        : laterPickupNeedsVerification
          ? delivery ? "Later delivery" : "Later pickup"
          : delivery ? "Ready for delivery" : "Ready for pickup",
      detail: noHandover ? "No handover" : dateCorrectionRequired ? "New dates needed" : laterPickupUnknown ? "Needs checking" : laterPickupNeedsVerification ? "Verification needed" : ready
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

import { redactRenterHandoverText, rentalUsesTrafalgarMeetingPoint } from "../../shared/pickupLocation";
import { emailSafeMessage } from "./emailHistoryDisclosure";
import { hasCurrentDiditRestartIntent, verificationBookingOpen, verificationNoticeBlocked, verificationPickupIssue, verificationValidUntil, verificationWindowClosed } from "../../shared/verificationProgress";
import { isRenterVerificationChatAction } from "../../shared/renterChatAction";
import { hasBookingDiditApproval } from "../../shared/renterRentalActionGate";
import { DIDIT_RETRY_STATUS_PENDING, diditRenterRetryPending } from "../../shared/diditRenterRetryPending";
import { handoverScheduleFingerprint } from "./rentalEmailQueue";

export const HISTORICAL_VERIFICATION_SUMMARY = "Past verification update. The status has changed; check the current rental verification for the latest details.";

const HISTORICAL_RESTART_TEXT = "This verification restart request is no longer current. Check the rental for the latest status.";

export function renterSafeMessage(message: any, booking: any, handoverReady: boolean, laterPickupBlocked = false): any {
  message = emailSafeMessage(message);
  if (message?.meta?.kind === "security_refund_failed" && message.meta.refundReference !== undefined) {
    const meta = { ...message.meta };
    delete meta.refundReference;
    message = { ...message, meta };
  }
  const retryPending = !!booking && diditRenterRetryPending(booking);
  if (message?.sender === "system") {
    const restartNotice = message.meta?.kind === "verification_restart_requested";
    const legacyRestart = !message.meta && typeof message.text === "string" &&
      /^The team requested a fresh verification\. \[Open verification\]\(\/account\/verification\/[^)]+\) to continue\.$/.test(message.text);
    if ((restartNotice || legacyRestart) && (!booking || !hasCurrentDiditRestartIntent(booking) || verificationNoticeBlocked(booking) ||
        verificationWindowClosed(booking) || booking.diditProviderPendingRevision != null || retryPending ||
        (restartNotice ? message.meta.requestedAt !== booking.diditRestartIntent.requestedAt : message.at < booking.diditRestartIntent.requestedAt))) {
      message = { ...message, text: HISTORICAL_RESTART_TEXT, restartSuperseded: true };
    }
  }
  if (booking && message?.sender === "bot" && isRenterVerificationChatAction(message.meta?.renterAction)) {
    if (!verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) || verificationWindowClosed(booking)) {
      message = { ...message, text: "Online verification is closed for this rental. Check the latest status or message the team." };
    } else if (retryPending) {
      message = { ...message, text: DIDIT_RETRY_STATUS_PENDING };
    } else if (booking.diditProviderPendingRevision != null) {
      message = { ...message, text: "We’re checking the latest verification result. We’ll update you if you need to do anything." };
    }
  }
  if (laterPickupBlocked && message?.sender === "system") {
    const meta = message.meta;
    if (meta?.kind === "booking_confirmation") {
      message = { ...message, confirmationSuperseded: true, text: "Check current pickup and return details in this rental." };
    }
    if (meta?.kind === "rental_chat_reminder" && meta.reminderKind === "pickup") {
      message = { ...message, reminderNeedsChecking: true, text: "Check verification for any equipment you still need to collect." };
    }
    if (meta?.kind === "verification_update" && meta.status === "verified") {
      message = { ...message, text: "Your earlier verification was approved. Check verification for any remaining pickup." };
    }
  }
  // The separate handover panel still provides a valid return point. History
  // text and metadata may describe the old pickup and cannot infer that scope.
  const historyHandoverReady = handoverReady && !laterPickupBlocked;
  const depotReady = historyHandoverReady && rentalUsesTrafalgarMeetingPoint(booking);
  const safeHandoverText = (text: string) => redactRenterHandoverText(text, booking, historyHandoverReady, "renter");
  const maskedHistoricalPickup = handoverReady && !depotReady && typeof message?.text === "string" && safeHandoverText(message.text) !== message.text.trim();
  const recordedFulfilmentChanged = message?.meta?.kind === "booking_confirmation" && message.meta.fulfilment !== undefined &&
    (message.meta.fulfilment !== booking?.fulfilment || message.meta.deliveryLegs !== booking?.deliveryLegs);
  const recordedScheduleChanged = message?.meta?.kind === "booking_confirmation" && message.meta.scheduleFingerprint !== undefined &&
    (!booking || message.meta.scheduleFingerprint !== handoverScheduleFingerprint(booking));
  if (message?.sender === "system" && message.meta?.kind === "booking_confirmation" &&
      (!booking || !handoverReady || message.meta.stage !== booking.status || maskedHistoricalPickup || recordedFulfilmentChanged || recordedScheduleChanged)) {
    message = { ...message, confirmationSuperseded: true };
  }
  if (message?.meta?.kind === "booking_confirmation" && message.meta.scheduleFingerprint !== undefined) {
    const meta = { ...message.meta };
    delete meta.scheduleFingerprint;
    message = { ...message, meta };
  }
  if (message?.sender === "system" && message.meta?.kind === "verification_update") {
    const meta = message.meta;
    if (retryPending && meta.status !== "verified") {
      message = { ...message, text: DIDIT_RETRY_STATUS_PENDING };
    }
    const pickupApproval = meta.status === "verified" && ["pending_verification", "confirmed"].includes(booking?.status);
    if (!booking || !verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) ||
        booking.diditProviderPendingRevision != null || meta.status !== (booking.idVerifyStatus ?? "required") ||
        !Number.isSafeInteger(meta.verificationRevision) || meta.verificationRevision <= 0 ||
        meta.verificationRevision !== booking.verificationEvidenceRevision ||
        (pickupApproval && !hasBookingDiditApproval(booking))) {
      message = { ...message, verificationSuperseded: true };
    } else if (pickupApproval && verificationValidUntil(booking) != null) {
      const pickupIssue = verificationPickupIssue(booking);
      if (pickupIssue && meta.pickupIssue !== pickupIssue) {
        message = {
          ...message,
          text: pickupIssue === "expires"
            ? "Your previous verification does not cover the current pickup time. Open verification to see when you can complete a new check."
            : "We can’t confirm that verification covers pickup. Message the team to check the pickup time.",
          meta: { ...meta, pickupIssue },
        };
      } else if (!pickupIssue && meta.pickupIssue) {
        message = { ...message, verificationSuperseded: true };
      }
    }
    if (meta.status === "verified" && booking?.fulfilment === "delivery" &&
        (meta.handoverMode === "pickup" || typeof meta.pickupMapUrl === "string")) {
      const currentMeta = { ...message.meta };
      delete currentMeta.pickupMapUrl;
      delete currentMeta.handoverMode;
      message = {
        ...message,
        meta: currentMeta,
        text: currentMeta.pickupIssue || laterPickupBlocked
          ? message.text : "Verification approved. Check this rental for the current delivery and return details.",
      };
    }
  }
  if ((depotReady && !recordedFulfilmentChanged && !recordedScheduleChanged) || !message || message.sender === "renter") return message;
  const redactMeta = (value: any): any => {
    if (typeof value === "string") return safeHandoverText(value);
    if (Array.isArray(value)) return value.map(redactMeta);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactMeta(child)]));
    return value;
  };
  const meta = message.meta && typeof message.meta === "object" ? redactMeta(message.meta) : message.meta;
  if (meta && typeof meta === "object") {
    if (!historyHandoverReady) delete meta.supportPhone;
    if (!depotReady || recordedFulfilmentChanged) delete meta.pickupMapUrl;
  }
  let text = typeof message.text === "string"
    ? safeHandoverText(message.text) || "Booking details are being updated."
    : null;
  if (message.meta?.kind === "booking_confirmation" && message.confirmationSuperseded)
    text = handoverReady ? "Your handover details have changed. Check the current rental details." : "Your booking details are being updated. Collection and contact details will appear here when the rental is ready.";
  return { ...message, text, ...(meta ? { meta } : {}) };
}

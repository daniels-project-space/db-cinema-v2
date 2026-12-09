import { redactRenterHandoverText, rentalUsesTrafalgarMeetingPoint } from "../../shared/pickupLocation";
import { emailSafeMessage } from "./emailHistoryDisclosure";
import { verificationPickupIssue, verificationValidUntil } from "../../shared/verificationProgress";

export const HISTORICAL_VERIFICATION_SUMMARY = "Past verification update. The status has changed; check the current rental verification for the latest details.";

export function renterSafeMessage(message: any, booking: any, handoverReady: boolean, laterPickupBlocked = false): any {
  message = emailSafeMessage(message);
  if (laterPickupBlocked && message?.sender === "system") {
    const meta = message.meta;
    if (meta?.kind === "booking_confirmation") {
      return { ...message, confirmationSuperseded: true, text: "Check current pickup and return details in this rental." };
    }
    if (meta?.kind === "rental_chat_reminder" && meta.reminderKind === "pickup") {
      return { ...message, reminderNeedsChecking: true, text: "Check verification for any equipment you still need to collect." };
    }
    if (meta?.kind === "verification_update" && meta.status === "verified") {
      const { pickupMapUrl, ...updatedMeta } = meta;
      message = { ...message, meta: updatedMeta, text: "Your earlier verification was approved. Check verification for any remaining pickup." };
    }
  }
  const depotReady = handoverReady && rentalUsesTrafalgarMeetingPoint(booking);
  const safeHandoverText = (text: string) => redactRenterHandoverText(text, booking, handoverReady, "renter");
  const maskedHistoricalPickup = handoverReady && !depotReady && typeof message?.text === "string" && safeHandoverText(message.text) !== message.text.trim();
  const recordedFulfilmentChanged = message?.meta?.kind === "booking_confirmation" && message.meta.fulfilment !== undefined &&
    (message.meta.fulfilment !== booking?.fulfilment || message.meta.deliveryLegs !== booking?.deliveryLegs);
  if (message?.sender === "system" && message.meta?.kind === "booking_confirmation" &&
      (!booking || !handoverReady || message.meta.stage !== booking.status || maskedHistoricalPickup || recordedFulfilmentChanged)) {
    message = { ...message, confirmationSuperseded: true };
  }
  const currentPickupIssue = booking?.idVerifyStatus === "verified" &&
    ["pending_verification", "confirmed"].includes(booking.status) && verificationValidUntil(booking) != null
    ? verificationPickupIssue(booking) : undefined;
  if (message?.sender === "system" && message.meta?.kind === "verification_update" &&
      (!booking || booking.diditProviderPendingRevision != null || message.meta.status !== (booking.idVerifyStatus ?? "required") ||
       !Number.isSafeInteger(message.meta.verificationRevision) || message.meta.verificationRevision <= 0 ||
       message.meta.verificationRevision !== booking.verificationEvidenceRevision ||
       message.meta.status === "verified" && currentPickupIssue !== undefined &&
         (message.meta.pickupIssue ?? null) !== currentPickupIssue)) {
    message = { ...message, verificationSuperseded: true };
  }
  if ((depotReady && !recordedFulfilmentChanged) || !message || message.sender === "renter") return message;
  const redactMeta = (value: any): any => {
    if (typeof value === "string") return safeHandoverText(value);
    if (Array.isArray(value)) return value.map(redactMeta);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactMeta(child)]));
    return value;
  };
  const meta = message.meta && typeof message.meta === "object" ? redactMeta(message.meta) : message.meta;
  if (meta && typeof meta === "object") {
    if (!handoverReady) delete meta.supportPhone;
    if (!depotReady || recordedFulfilmentChanged) delete meta.pickupMapUrl;
  }
  let text = typeof message.text === "string"
    ? safeHandoverText(message.text) || "Booking details are being updated."
    : null;
  if (message.meta?.kind === "booking_confirmation" && message.confirmationSuperseded)
    text = handoverReady ? "Your handover details have changed. Check the current rental details." : "Your booking details are being updated. Collection and contact details will appear here when the rental is ready.";
  return { ...message, text, ...(meta ? { meta } : {}) };
}

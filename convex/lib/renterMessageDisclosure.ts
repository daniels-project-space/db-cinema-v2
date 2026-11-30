import { redactPickupDisclosureText } from "../../shared/pickupLocation";
import { emailSafeMessage } from "./emailHistoryDisclosure";
import { verificationPickupIssue, verificationValidUntil } from "../../shared/verificationProgress";

export const HISTORICAL_VERIFICATION_SUMMARY = "Past verification update. The status has changed; check the current rental verification for the latest details.";

export function renterSafeMessage(message: any, booking: any, handoverReady: boolean): any {
  message = emailSafeMessage(message);
  if (message?.sender === "system" && message.meta?.kind === "booking_confirmation" &&
      (!booking || !handoverReady || message.meta.stage !== booking.status)) {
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
  if (handoverReady || !message || message.sender === "renter") return message;
  const redactMeta = (value: any): any => {
    if (typeof value === "string") return redactPickupDisclosureText(value, booking?.address);
    if (Array.isArray(value)) return value.map(redactMeta);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactMeta(child)]));
    return value;
  };
  const meta = message.meta && typeof message.meta === "object" ? redactMeta(message.meta) : message.meta;
  if (meta && typeof meta === "object") {
    delete meta.supportPhone;
    delete meta.pickupMapUrl;
  }
  let text = typeof message.text === "string"
    ? redactPickupDisclosureText(message.text, booking?.address) || "Booking details are being updated."
    : null;
  if (message.meta?.kind === "booking_confirmation")
    text = "Your booking details are being updated. Collection and contact details will appear here when the rental is ready.";
  return { ...message, text, ...(meta ? { meta } : {}) };
}

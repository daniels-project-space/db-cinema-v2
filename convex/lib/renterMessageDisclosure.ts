import { redactRenterHandoverText, rentalUsesTrafalgarMeetingPoint } from "../../shared/pickupLocation";
import { emailSafeMessage } from "./emailHistoryDisclosure";
import { hasCurrentDiditRestartIntent, verificationBookingOpen, verificationNoticeBlocked, verificationPickupIssue, verificationValidUntil, verificationWindowClosed } from "../../shared/verificationProgress";
import { isRenterVerificationChatAction } from "../../shared/renterChatAction";
import { hasBookingDiditApproval } from "../../shared/renterRentalActionGate";
import { DIDIT_RETRY_STATUS_PENDING, diditRenterRetryPending } from "../../shared/diditRenterRetryPending";
import { handoverScheduleFingerprint } from "./rentalEmailQueue";

export const HISTORICAL_VERIFICATION_SUMMARY = "Past verification update. The status has changed; check the current rental verification for the latest details.";

const HISTORICAL_RESTART_TEXT = "This verification restart request is no longer current. Check the rental for the latest status.";

function containsRecordedClock(text: string, booking: any, historicalClocks: readonly string[] = []): boolean {
  const lines = Array.isArray(booking?.lineItems) ? booking.lineItems : [];
  const clocks = [booking?.pickupTime, booking?.returnTime, ...lines.flatMap((line: any) => [line?.pickupTime, line?.returnTime]), ...historicalClocks];
  return clocks.some(clock => {
    if (typeof clock !== "string") return false;
    const raw = clock.trim().toLowerCase();
    const twentyFour = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw);
    const twelveHour = /^(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)$/.exec(raw);
    if (!twentyFour && !twelveHour) return false;
    const hour = twentyFour ? Number(twentyFour[1]) : Number(twelveHour![1]) % 12 + (twelveHour![3] === "pm" ? 12 : 0);
    const minute = twentyFour ? Number(twentyFour[2]) : Number(twelveHour![2] ?? "0");
    const period = hour < 12 ? "am" : "pm";
    const twelve = hour % 12 || 12;
    const forms = [`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, `${hour}:${String(minute).padStart(2, "0")}`, `${twelve}:${String(minute).padStart(2, "0")} ${period}`, `${twelve}:${String(minute).padStart(2, "0")}${period}`];
    if (minute === 0) forms.push(`${twelve}${period}`, `${twelve} ${period}`);
    const normalized = text.toLowerCase();
    return forms.some(form => {
      const escaped = form.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?:^|[^0-9])${escaped}(?![0-9a-z])`).test(normalized);
    });
  });
}

function containsRecordedHandoverClock(text: string, booking: any, historicalClocks: readonly string[] = []): boolean {
  return /\b(?:pick[ -]?up|collect(?:ion)?|return|drop[ -]?off|deliver(?:y)?|handover)\b/i.test(text) &&
    containsRecordedClock(text, booking, historicalClocks);
}

// Only used by the server while storing a Gaffer reply. Deterministic
// schedule replies are recognizable even when their wording has no clock;
// free-form replies get a witness only when they contain a recorded clock.
export function gafferScheduleDependent(text: string, booking: any, meta?: unknown): boolean {
  const lines = Array.isArray(booking?.lineItems) ? booking.lineItems : [];
  const savedDates = new Set(lines.flatMap((line: any) => [line?.start, line?.end]).filter((value: unknown): value is number => typeof value === "number" && Number.isFinite(value)));
  const pending: unknown[] = [meta];
  let scanned = 0;
  while (pending.length) {
    // Unknown large payloads are conservatively considered schedule-dependent.
    if (++scanned > 1000) return true;
    const value = pending.pop();
    if (typeof value === "string" && containsRecordedClock(value, booking)) return true;
    if (typeof value === "number" && savedDates.has(value)) return true;
    if (Array.isArray(value)) { pending.push(...value); continue; }
    if (!value || typeof value !== "object") continue;
    for (const child of Object.values(value)) {
      if (typeof child === "string" && containsRecordedClock(child, booking)) return true;
      if (typeof child === "number" && savedDates.has(child)) return true;
      if (child && typeof child === "object") pending.push(child);
    }
  }
  return /Recorded (?:scheduled (?:pickup|return)|rental start) details \(not confirmation that the rental can proceed\):/.test(text)
    || /\bselected rental[’']s recorded pickup time is\b/i.test(text)
    || text.startsWith("These are the recorded rental start details, not a confirmed courier arrival window:")
    || text.startsWith("Return collection is included in the recorded delivery option. These are the rental’s scheduled return deadlines, not a confirmed courier arrival window:")
    || containsRecordedClock(text, booking);
}

export function gafferScheduleDisclosureWitness(booking: any): string {
  return JSON.stringify([handoverScheduleFingerprint(booking), booking.status ?? null, booking.fulfilment ?? null,
    booking.deliveryLegs ?? null, booking.paidConfirmedAt ?? null,
    booking.idVerifyStatus ?? null, booking.idVerifiedAt ?? null, booking.verificationEvidenceRevision ?? null,
    booking.idVerificationSource ?? null]);
}

export function renterSafeMessage(message: any, booking: any, handoverReady: boolean, laterPickupBlocked = false, _historicalClocks: readonly string[] = []): any {
  message = emailSafeMessage(message);
  if (message?.sender === "bot" && message.meta && typeof message.meta === "object" && "scheduleDisclosureV1" in message.meta) {
    const meta = { ...message.meta };
    const witness = meta.scheduleDisclosureV1;
    delete meta.scheduleDisclosureV1;
    const current = booking && typeof witness === "string" &&
      witness === gafferScheduleDisclosureWitness(booking);
    // Drop a schedule-dependent payload when it no longer matches the booking.
    message = current
      ? { ...message, meta }
      : { ...message, text: "Handover details have changed. Check this rental for the current schedule.", meta: undefined };
    if (current && !handoverReady && typeof message.text === "string") {
      message = /\b(?:booking|rental) (?:is |has been )?(?:confirmed|approved)\b/i.test(message.text)
        ? { ...message, text: "Check this rental for your selected schedule and current booking status." }
        : { ...message, text: `${message.text}\n\nCheck your rental status before pickup.` };
    }
  }
  // The renter can see their selected schedule before clearance. A reminder
  // from an earlier approved state must not imply that collection can proceed.
  if (!handoverReady && booking && ["pending_payment", "pending_verification", "confirmed"].includes(booking.status) &&
      message?.sender === "system" && message.meta?.kind === "rental_chat_reminder" && typeof message.text === "string") {
    message = { ...message, text: `${message.text}\n\nCheck your rental status before pickup.` };
  }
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
    let meta = message.meta;
    if (meta?.kind === "rental_chat_reminder") {
      // These fields are server-side freshness evidence and may also encode a
      // different item's blocked pickup. Keep the renter's reminder itself.
      meta = { ...meta };
      delete meta.reminderLines;
      delete meta.reminderKey;
      message = { ...message, meta };
    }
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

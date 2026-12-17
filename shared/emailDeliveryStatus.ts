export const RESEND_DELIVERY_STATUSES = [
  "delivered",
  "delivery_delayed",
  "bounced",
  "suppressed",
  "failed",
  "complained",
] as const;

export type ResendDeliveryStatus = typeof RESEND_DELIVERY_STATUSES[number];

export type EmailRecipientDeliveryStatus = {
  recipient: string;
  status: ResendDeliveryStatus;
  at: number;
  eventId: string;
  reason?: string;
};

export function ownerReplyFailureTitle(status: ResendDeliveryStatus | undefined) {
  switch (status) {
    case "bounced": return "Email reply bounced";
    case "complained": return "Email reply marked as spam";
    case "suppressed": return "Email reply blocked";
    case "failed": return "Email reply could not be delivered";
    default: return null;
  }
}

export const GENERIC_EMAIL_PROVIDER_CHECK_MAX_AGE_MS = 24 * 60 * 60_000;
export const GENERIC_EMAIL_PROVIDER_CHECK_MAX_ATTEMPTS = 24;
export const OWNER_REPLY_DELIVERY_UNCONFIRMED = "Email reply delivery unconfirmed";

type EmailDeliveryCheck = {
  direction: "in" | "out";
  state?: string;
  transport?: string;
  resendEmailId?: string;
  recipient: string;
  providerDeliveryCheckStartedAt?: number;
  providerDeliveryCheckAttempts?: number;
  providerDeliveryCheckDueAt?: number;
  recipientDeliveryStatuses?: EmailRecipientDeliveryStatus[];
};

export function genericEmailDeliveryUnconfirmed(message: EmailDeliveryCheck, now = Date.now()) {
  const startedAt = message.providerDeliveryCheckStartedAt;
  const exhausted = (message.providerDeliveryCheckAttempts ?? 0) >= GENERIC_EMAIL_PROVIDER_CHECK_MAX_ATTEMPTS ||
    (startedAt !== undefined && now - startedAt >= GENERIC_EMAIL_PROVIDER_CHECK_MAX_AGE_MS);
  const recipient = message.recipient.trim().toLowerCase();
  return message.direction === "out" && message.state === "sent" && message.transport !== "gmail" &&
    !!message.resendEmailId && message.providerDeliveryCheckDueAt === undefined && exhausted &&
    !message.recipientDeliveryStatuses?.some(result => result.recipient === recipient && result.status !== "delivery_delayed");
}

const STATUS_PRIORITY: Record<ResendDeliveryStatus, number> = {
  delivery_delayed: 1,
  delivered: 2,
  failed: 3,
  bounced: 4,
  suppressed: 5,
  complained: 6,
};

/**
 * Merge provider outcomes by recipient. Resend may retry webhooks or deliver
 * them out of order; the latest provider timestamp wins, with a stable status
 * priority for events that share a timestamp.
 */
export function mergeEmailRecipientDeliveryStatuses(
  current: readonly EmailRecipientDeliveryStatus[] | undefined,
  incoming: readonly EmailRecipientDeliveryStatus[],
): EmailRecipientDeliveryStatus[] {
  const byRecipient = new Map<string, EmailRecipientDeliveryStatus>();
  for (const item of current ?? []) {
    const recipient = item.recipient.trim().toLowerCase();
    if (recipient) byRecipient.set(recipient, { ...item, recipient });
  }

  for (const item of incoming) {
    const recipient = item.recipient.trim().toLowerCase();
    if (!recipient || !item.eventId) continue;
    const next = { ...item, recipient };
    const previous = byRecipient.get(recipient);
    if (previous?.eventId === next.eventId) continue;
    if (previous && next.at < previous.at) continue;
    if (previous && next.at === previous.at && STATUS_PRIORITY[next.status] <= STATUS_PRIORITY[previous.status]) continue;
    byRecipient.set(recipient, next);
  }

  return [...byRecipient.values()].sort((left, right) => left.recipient.localeCompare(right.recipient));
}

export function emailDeliveryStatusLabel(status: ResendDeliveryStatus): string {
  switch (status) {
    case "delivered": return "Delivered";
    case "delivery_delayed": return "Delayed";
    case "bounced": return "Bounced";
    case "suppressed": return "Suppressed";
    case "failed": return "Failed";
    case "complained": return "Spam complaint";
  }
}
export function rentalContextEmailUncertainCopy(providerId: unknown) {
  if (typeof providerId !== "string") return null;
  const kind = /^rental-context:rental-(security|late|return|hold|change|invoice):/.exec(providerId)?.[1];
  if (!kind) return null;
  const labels: Record<string, string> = { security: "Rental security", late: "Late return", return: "Rental return", hold: "Card hold", change: "Rental change", invoice: "Rental invoice" };
  const label = labels[kind];
  return {
    title: `${label} email delivery unconfirmed`,
    body: "The email may have reached the renter. Check its delivery before sending it again.",
  };
}

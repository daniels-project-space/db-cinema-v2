export const ADMIN_NOTIFICATION_CATEGORIES = ["Messages", "Verification", "Bookings & payments", "Email", "Other"] as const;
export const RENTAL_REQUEST_ALERT_PREFIX = "Rental request · ";
export const RENTAL_CHANGE_REQUEST_LABELS = {
  dates: "Date change",
  items: "Kit change",
  extension: "Extension",
  cancel: "Cancellation",
  handover: "Time change",
  refund: "Refund review",
  delivery: "Delivery quote",
} as const;
export const RENTAL_REQUEST_ALERT_TITLES = [
  ...Object.values(RENTAL_CHANGE_REQUEST_LABELS), "Equipment enquiry", "Equipment estimate", "Equipment replacement",
].map(label => RENTAL_REQUEST_ALERT_PREFIX + label);

export function isReviewQueueAlert(alert: { kind: string; title: string; bookingId?: string }) {
  return alert.kind !== "renter_message" ||
    (!!alert.bookingId && RENTAL_REQUEST_ALERT_TITLES.includes(alert.title));
}

export function hideIdentityFailureDuplicates<T extends { kind: string; title: string; eventKey: string }>(alerts: T[], jobs: readonly { id: string; generation: number }[] | undefined, rechecks: readonly { id: string; generation: number }[] | undefined): T[] {
  const activeChecks = new Set((jobs ?? []).map(job => `restricted-identity-check-failed:${job.id}:${job.generation}`));
  const activeRechecks = new Set((rechecks ?? []).map(job => `restricted-account-recheck-failed:${job.id}:${job.generation}`));
  return alerts.filter(alert => alert.kind !== "identity_match" || !(alert.title === "Identity check needs attention" && activeChecks.has(alert.eventKey) || alert.title === "Restricted identity check needs attention" && activeRechecks.has(alert.eventKey)));
}

export function emailAlertReadiness(
  pending: { threadId: string },
  emailStage: boolean,
  selectedThreadId: string | null,
  result: { authorized: boolean; thread: { _id: string } | null } | undefined,
) {
  if (!emailStage || selectedThreadId !== pending.threadId) return "cancelled";
  if (result === undefined) return "waiting";
  if (!result.authorized || !result.thread) return "unavailable";
  return result.thread._id === pending.threadId ? "ready" : "waiting";
}

export function emailAlertMessageId(alert: { eventKey?: string; emailThreadId?: string }) {
  return alert.emailThreadId
    ? /^(?:email-inbound|email-human-request|(?:owner|gaffer)-email-delivery-failed):([A-Za-z0-9_-]{1,128})$/.exec(alert.eventKey ?? "")?.[1]
    : undefined;
}

export function renterMessageAlertGroupKey(alert: { kind: string; title?: string; accountId?: string; bookingId?: string; emailThreadId?: string }) {
  return alert.kind === "renter_message" && ["New rental message", "New support message"].includes(alert.title ?? "") && !alert.emailThreadId && (alert.accountId || alert.bookingId)
    ? JSON.stringify([alert.accountId ?? null, alert.bookingId ?? null]) : null;
}

export function unmatchedRefundAlertTarget(alert: { eventKey: string; body: string }): { refundId: string; paymentIntentId?: string } | null {
  const refundId = /^unmatched-rental-refund-(?:expired|retry-ended):(re_[A-Za-z0-9_]{1,120})$/.exec(alert.eventKey)?.[1];
  if (!refundId) return null;
  const paymentIntentId = /\bpayment\s+(pi_[A-Za-z0-9_]{1,120})\b/i.exec(alert.body)?.[1];
  return { refundId, ...(paymentIntentId ? { paymentIntentId } : {}) };
}

function isBookingAvailabilityAlert(kind: string, title?: string) {
  return kind === "verification_failure" && ["Paid booking needs stock review", "Paid booking availability needs attention"].includes(title ?? "");
}

export function groupRenterMessageAlerts<T extends { _id: string; kind: string; title: string; accountId?: string; bookingId?: string; emailThreadId?: string }>(alerts: T[]) {
  const groups: Array<{ alert: T; ids: string[] }> = [];
  const messageGroups = new Map<string, { alert: T; ids: string[] }>();
  for (const alert of alerts) {
    const key = renterMessageAlertGroupKey(alert);
    const existing = key ? messageGroups.get(key) : undefined;
    if (existing) existing.ids.push(alert._id);
    else {
      const group = { alert, ids: [alert._id] };
      groups.push(group);
      if (key) messageGroups.set(key, group);
    }
  }
  return groups;
}

export function rmv2SyncIncidentGroup(alert: { kind: string; eventKey?: string; bookingId?: string }) {
  if (alert.kind !== "checkout_failure" || !alert.bookingId || !alert.eventKey) return null;
  const prefixes = ["paid-stock-capacity-conflict", "rental-stock-reconciliation", "paid-stock-unconfirmed", "stock-sync-risk", "rental-manager-sync"];
  const prefix = prefixes.find(value => alert.eventKey!.startsWith(`${value}:`));
  if (!prefix) return null;
  const [bookingId, generation, stage, extra] = alert.eventKey!.slice(prefix.length + 1).split(":");
  if (bookingId !== alert.bookingId || !/^\d+$/.test(generation ?? "") || extra !== undefined) return null;
  const revision = Number(generation);
  if (!Number.isSafeInteger(revision) || revision <= 0) return null;
  if (prefix === "rental-manager-sync" ? stage !== undefined && !["retrying", "attention"].includes(stage) : stage !== undefined) return null;
  const priority = stage === "attention" ? 2 : stage === "retrying" ? 1 : 0;
  return { key: JSON.stringify([bookingId, generation]), priority };
}

function paidStockReviewGroup(alert: { kind: string; title: string; eventKey?: string; bookingId?: string }) {
  if (!alert.bookingId) return null;
  const { eventKey, bookingId, kind, title } = alert;
  if (kind === "checkout_failure" && eventKey === `checkout-local-stock-review:${bookingId}`)
    return { key: `paid-stock:${bookingId}`, priority: 2 };
  if (!isBookingAvailabilityAlert(kind, title)) return null;
  if (eventKey === `verification-stock-review:${bookingId}`) return { key: `paid-stock:${bookingId}`, priority: 1 };
  if (eventKey === `paid-confirmation-failed:${bookingId}`) return { key: `paid-stock:${bookingId}`, priority: 0 };
  return null;
}

/** Use one card for current alerts that lead to the same conversation or rental issue. */
export function groupAdminAlertCards<T extends { _id: string; kind: string; title: string; accountId?: string; bookingId?: string; emailThreadId?: string; eventKey?: string }>(alerts: T[]) {
  const groups: Array<{ alert: T; ids: string[]; priority: number }> = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const alert of alerts) {
    const sync = rmv2SyncIncidentGroup(alert);
    const incident = sync ? { key: `rmv2:${sync.key}`, priority: sync.priority } : paidStockReviewGroup(alert);
    const messageKey = renterMessageAlertGroupKey(alert);
    const key = incident?.key ?? (messageKey ? `message:${messageKey}` : null);
    const existing = key ? byKey.get(key) : undefined;
    if (existing) {
      existing.ids.push(alert._id);
      if (incident && incident.priority > existing.priority) {
        existing.alert = alert;
        existing.priority = incident.priority;
      }
    } else {
      const group = { alert, ids: [alert._id], priority: incident?.priority ?? -1 };
      groups.push(group);
      if (key) byKey.set(key, group);
    }
  }
  return groups.map(({ alert, ids }) => ({ alert, ids }));
}

export function adminNotificationCategory(kind: string, eventKey?: string, title?: string): typeof ADMIN_NOTIFICATION_CATEGORIES[number] {
  if (["renter_message", "human_request", "gaffer_resumed", "gaffer_handled", "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure", "extension_alert_failure"].includes(kind) || kind === "email_failure" && eventKey?.startsWith("gaffer-alert-failure:")) return "Messages";
  if (isBookingAvailabilityAlert(kind, title) || (kind === "verification_failure" && eventKey?.startsWith("paid-confirmation-failed:"))) return "Bookings & payments";
  if (["verification_failure", "verification_update", "verification_archive", "identity_match", "drone_document"].includes(kind)) return "Verification";
  if (["booking_paid", "booking_cancelled", "checkout_failure", "reminder_failure", "deposit_refund_failure", "stripe_dispute", "rental_invoice_review", "membership_invoice_review", "membership_checkout_failure"].includes(kind)) return "Bookings & payments";
  if (["email_failure", "email_sent"].includes(kind)) return "Email";
  return "Other";
}

export function categoryAlertGroups<T extends { _id: string; kind: string; title: string; eventKey?: string; accountId?: string; bookingId?: string; emailThreadId?: string }>(alerts: T[], category: typeof ADMIN_NOTIFICATION_CATEGORIES[number]) {
  return groupAdminAlertCards(alerts.filter(alert => adminNotificationCategory(alert.kind, alert.eventKey, alert.title) === category));
}

export function visibleAdminAlertCount<T extends { _id: string; kind: string; title: string; eventKey?: string; accountId?: string; bookingId?: string; emailThreadId?: string }>(alerts: T[]) {
  return ADMIN_NOTIFICATION_CATEGORIES.reduce((count, category) => count + categoryAlertGroups(alerts, category).length, 0);
}

export function returnRefundAlertTarget(eventKey?: string) {
  const [, source, status, bookingId, attempt] = /^(deposit-refund|captured-hold-return-refund)-(failed|awaiting_approval):([^:]+):([^:]+)$/.exec(eventKey ?? "") ?? [];
  if (!bookingId || !attempt) return null;
  return {
    source: source === "deposit-refund" ? "deposit" as const : "captured" as const,
    status: status === "awaiting_approval" ? "awaiting_approval" as const : "failed" as const,
    bookingId, attempt,
  };
}

export const ADMIN_PUSH_NOTICES = [
  "message", "team_request", "conversation", "conversation_attention", "verification_action", "verification_update", "account_match",
  "payment_received", "cancellation_update", "rental_attention", "payment_attention", "refund_attention", "dispute_update",
  "email_attention", "email_update", "team_update", "request_dates", "request_items", "request_extension",
  "request_cancellation", "request_time", "request_refund", "request_delivery", "request_equipment_estimate", "case_history",
  "request_equipment_enquiry", "request_equipment_replacement",
  "reminder_details", "reminder_chat", "reminder_email", "checkout_open_failed", "checkout_multiple_failures", "saved_card_setup", "paid_confirmation",
  "verification_documents", "verification_contact_email", "verification_after_cutoff", "verification_approval_date",
  "cancellation_refund_approval", "cancellation_refund_attention", "cancellation_hold_attention",
  "paid_rental_confirmed", "paid_rental_handover_check", "paid_rental_on_hire",
  "return_refund_approval", "return_refund_failed",
] as const;
export type AdminPushNotice = typeof ADMIN_PUSH_NOTICES[number];

export function adminPushNotice(notification: { kind: string; title?: string; eventKey?: string }): AdminPushNotice {
  const { kind, title, eventKey } = notification;
  if (kind === "renter_message") {
    switch (title) {
      case "Rental request · Date change": return "request_dates";
      case "Rental request · Kit change": return "request_items";
      case "Rental request · Extension": return "request_extension";
      case "Rental request · Cancellation": return "request_cancellation";
      case "Rental request · Time change": return "request_time";
      case "Rental request · Refund review": return "request_refund";
      case "Rental request · Delivery quote": return "request_delivery";
      case "Rental request · Equipment estimate": return "request_equipment_estimate";
      case "Rental request · Equipment enquiry": return "request_equipment_enquiry";
      case "Rental request · Equipment replacement": return "request_equipment_replacement";
      default: return "message";
    }
  }
  if (kind === "human_request") return "team_request";
  if (["gaffer_resumed", "gaffer_handled"].includes(kind)) return "conversation";
  if (["gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure", "extension_alert_failure"].includes(kind) || kind === "email_failure" && eventKey?.startsWith("gaffer-alert-failure:")) return "conversation_attention";
  if (isBookingAvailabilityAlert(kind, title)) return "rental_attention";
  if (kind === "verification_failure" && eventKey?.startsWith("paid-confirmation-failed:")) return "paid_confirmation";
  if (kind === "verification_failure") {
    if (eventKey?.startsWith("didit-feature-concern:") && title === "Didit check needs attention") return "verification_documents";
    if (/^didit-missing-email(?:-v2)?:/.test(eventKey ?? "") && title === "Verification needs a contact email") return "verification_contact_email";
    if (eventKey?.startsWith("didit-late-approval:") && title === "Didit approved after cutoff") return "verification_after_cutoff";
    if (eventKey?.startsWith("verification-missing-approval-date:") && title === "Verification date needs attention") return "verification_approval_date";
  }
  if (["verification_failure", "verification_archive"].includes(kind)) return "verification_action";
  if (["verification_update", "drone_document"].includes(kind)) return "verification_update";
  if (kind === "identity_match") {
    if (["Possible match to a rental case", "Renter has a previous rental case", "Case identity needs review"].includes(title ?? "")) return "case_history";
    return title === "Possible match to a restricted account" ? "account_match" : "verification_action";
  }
  if (kind === "booking_paid") {
    if (title === "Paid rental confirmed") return "paid_rental_confirmed";
    if (title === "Paid rental needs a handover check") return "paid_rental_handover_check";
    if (title === "Paid rental is on hire") return "paid_rental_on_hire";
    return "payment_received";
  }
  if (kind === "booking_cancelled") {
    if (title === "Cancelled rental · refund awaits approval") return "cancellation_refund_approval";
    if (title === "Cancelled rental · refund needs review") return "cancellation_refund_attention";
    if (title === "Cancelled rental · card hold needs review") return "cancellation_hold_attention";
    return "cancellation_update";
  }
  if (kind === "reminder_failure") {
    if (eventKey?.startsWith("rental-chat-reminder-incomplete:")) return "reminder_details";
    if (eventKey?.startsWith("rental-reminder-email-queue-failed:")) return "reminder_email";
    return "reminder_chat";
  }
  if (kind === "checkout_failure") {
    if (eventKey?.startsWith("checkout-session-failed:")) return "checkout_open_failed";
    if (eventKey?.startsWith("checkout-session-failures:")) return "checkout_multiple_failures";
    if (eventKey?.startsWith("saved-card-recovery:")) return "saved_card_setup";
    return "rental_attention";
  }
  if (kind === "deposit_refund_failure") {
    const refund = returnRefundAlertTarget(eventKey);
    if (refund) return refund.status === "awaiting_approval" ? "return_refund_approval" : "return_refund_failed";
    return "refund_attention";
  }
  if (kind === "stripe_dispute") return "dispute_update";
  if (["rental_invoice_review", "membership_invoice_review", "membership_checkout_failure"].includes(kind)) return "payment_attention";
  if (kind === "email_failure") return "email_attention";
  if (kind === "email_sent") return "email_update";
  return "team_update";
}

const SAFE_PUSH_TITLES: Record<string, ReadonlySet<string>> = {
  rental_attention: new Set(["Equipment refund failed", "Rental Manager sync is delayed", "Rental Manager sync needs attention"]),
  payment_received: new Set(["Booking payment received"]),
  reminder_chat: new Set(["Pickup reminder needs attention", "Return reminder needs attention", "Mid-rental check-in needs attention"]),
  reminder_email: new Set(["Pickup email reminder needs attention", "Return email reminder needs attention"]),
};

/** Push payloads use fixed categories and a tiny allowlist of generic titles; renter details stay in the signed-in admin. */
export function adminPushPresentation(notification: { kind: string; title?: string; eventKey?: string }) {
  const notice = adminPushNotice(notification);
  const title = notification.title?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return { notice, ...(title && SAFE_PUSH_TITLES[notice]?.has(title) ? { title } : {}) };
}

export function isAggregateCheckoutFailure(alert: { kind: string; eventKey: string }) {
  return alert.kind === "checkout_failure" && /^checkout-session-failures:\d+$/.test(alert.eventKey);
}

export const ADMIN_NOTIFICATION_CATEGORIES = ["Messages", "Verification", "Bookings & payments", "Email", "Other"] as const;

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

export function renterMessageAlertGroupKey(alert: { kind: string; title?: string; accountId?: string; bookingId?: string; emailThreadId?: string }) {
  return alert.kind === "renter_message" && ["New rental message", "New support message"].includes(alert.title ?? "") && !alert.emailThreadId && (alert.accountId || alert.bookingId)
    ? JSON.stringify([alert.accountId ?? null, alert.bookingId ?? null]) : null;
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

export function adminNotificationCategory(kind: string, eventKey?: string, title?: string): typeof ADMIN_NOTIFICATION_CATEGORIES[number] {
  if (["renter_message", "human_request", "gaffer_resumed", "gaffer_handled", "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure"].includes(kind) || kind === "email_failure" && eventKey?.startsWith("gaffer-alert-failure:")) return "Messages";
  if (isBookingAvailabilityAlert(kind, title)) return "Bookings & payments";
  if (["verification_failure", "verification_update", "verification_archive", "identity_match", "drone_document"].includes(kind)) return "Verification";
  if (["booking_paid", "booking_cancelled", "checkout_failure", "reminder_failure", "deposit_refund_failure", "stripe_dispute", "rental_invoice_review", "membership_invoice_review", "membership_checkout_failure"].includes(kind)) return "Bookings & payments";
  if (["email_failure", "email_sent"].includes(kind)) return "Email";
  return "Other";
}

export function categoryAlertGroups<T extends { _id: string; kind: string; title: string; eventKey?: string; accountId?: string; bookingId?: string; emailThreadId?: string }>(alerts: T[], category: typeof ADMIN_NOTIFICATION_CATEGORIES[number]) {
  return groupRenterMessageAlerts(alerts.filter(alert => adminNotificationCategory(alert.kind, alert.eventKey, alert.title) === category));
}

export function visibleAdminAlertCount<T extends { _id: string; kind: string; title: string; eventKey?: string; accountId?: string; bookingId?: string; emailThreadId?: string }>(alerts: T[]) {
  return ADMIN_NOTIFICATION_CATEGORIES.reduce((count, category) => count + categoryAlertGroups(alerts, category).length, 0);
}

export const ADMIN_PUSH_NOTICES = [
  "message", "team_request", "conversation", "conversation_attention", "verification_action", "verification_update", "account_match",
  "payment_received", "cancellation_update", "rental_attention", "payment_attention", "refund_attention", "dispute_update",
  "email_attention", "email_update", "team_update", "request_dates", "request_items", "request_extension",
  "request_cancellation", "request_time", "request_refund", "request_delivery", "request_equipment_estimate",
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
      default: return "message";
    }
  }
  if (kind === "human_request") return "team_request";
  if (["gaffer_resumed", "gaffer_handled"].includes(kind)) return "conversation";
  if (["gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure"].includes(kind) || kind === "email_failure" && eventKey?.startsWith("gaffer-alert-failure:")) return "conversation_attention";
  if (isBookingAvailabilityAlert(kind, title)) return "rental_attention";
  if (["verification_failure", "verification_archive"].includes(kind)) return "verification_action";
  if (["verification_update", "drone_document"].includes(kind)) return "verification_update";
  if (kind === "identity_match") return title === "Possible match to a restricted account" ? "account_match" : "verification_action";
  if (kind === "booking_paid") return "payment_received";
  if (kind === "booking_cancelled") return "cancellation_update";
  if (["checkout_failure", "reminder_failure"].includes(kind)) return "rental_attention";
  if (kind === "deposit_refund_failure") return "refund_attention";
  if (kind === "stripe_dispute") return "dispute_update";
  if (["rental_invoice_review", "membership_invoice_review", "membership_checkout_failure"].includes(kind)) return "payment_attention";
  if (kind === "email_failure") return "email_attention";
  if (kind === "email_sent") return "email_update";
  return "team_update";
}

/** Lock-screen payloads carry only a safe category; private event text stays in the signed-in admin. */
export function adminPushPresentation(notification: { kind: string; title?: string; eventKey?: string }) {
  return { notice: adminPushNotice(notification) };
}

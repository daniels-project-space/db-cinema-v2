import { emailAlertMessageId, isAggregateCheckoutFailure, isReviewQueueAlert, rmv2SyncIncidentGroup, returnRefundAlertTarget } from "./adminNotificationPresentation";

/** Pushes and owner links use the same scoped conversation address. */
export function ownerConversationUrl({ bookingId, accountId, emailThreadId, requestMessageId, emailMessageId }: { bookingId?: string; accountId?: string; emailThreadId?: string; requestMessageId?: string; emailMessageId?: string }) {
  const query = emailThreadId ? `?emailThread=${encodeURIComponent(emailThreadId)}` : bookingId ? `?rental=${encodeURIComponent(bookingId)}` : accountId ? `?account=${encodeURIComponent(accountId)}` : "";
  const messageId = emailThreadId ? emailMessageId : bookingId ? requestMessageId : undefined;
  return `/admin${query}${messageId ? `&message=${encodeURIComponent(messageId)}` : ""}#messages`;
}

export function parseOwnerConversationUrl(input: string, origin: string) {
  try {
    const url = new URL(input, origin);
    if (url.origin !== origin || url.pathname !== "/admin") return null;
    const bookingId = url.searchParams.get("rental"), accountId = url.searchParams.get("account"), emailThreadId = url.searchParams.get("emailThread");
    if ([bookingId, accountId, emailThreadId].filter(Boolean).length > 1 || ["rental", "account", "emailThread"].some(key => url.searchParams.getAll(key).length > 1)) return null;
    if ([bookingId, accountId, emailThreadId].some(id => id !== null && !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) return null;
    const messageId = url.searchParams.get("message");
    if (messageId !== null && (!(bookingId || emailThreadId) || url.hash !== "#messages" || url.searchParams.has("action") ||
      url.searchParams.getAll("message").length !== 1 || !/^[a-zA-Z0-9_-]{1,128}$/.test(messageId))) return null;
    return { bookingId, accountId, emailThreadId, requestMessageId: bookingId ? messageId : null, emailMessageId: emailThreadId ? messageId : null, openMessages: !!bookingId || !!accountId || !!emailThreadId || url.hash === "#messages", href: url.href };
  } catch { return null; }
}

const rentalWorkspaceActions = ["change", "dates", "discount", "refund", "handover", "record-pickup", "deposit-refund-status", "captured-refund-status", "manager-sync", "stock-review", "rental-access-email"] as const;
export type RentalWorkspaceAction = typeof rentalWorkspaceActions[number];

export function ownerRentalWorkspaceUrl(bookingId: string, action?: RentalWorkspaceAction) {
  const query = new URLSearchParams({ rental: bookingId });
  if (action) query.set("action", action);
  return `/admin?${query}`;
}

function ownerRefundWorkspaceAction(eventKey: string): "deposit-refund-status" | "captured-refund-status" | undefined {
  const refund = returnRefundAlertTarget(eventKey);
  if (refund) return refund.source === "deposit" ? "deposit-refund-status" : "captured-refund-status";
}

export type AdminAlertRentalAction = Extract<RentalWorkspaceAction, "record-pickup" | "deposit-refund-status" | "captured-refund-status" | "manager-sync" | "stock-review" | "rental-access-email">;

export function ownerRentalControlLabel(action: AdminAlertRentalAction) {
  switch (action) {
    case "record-pickup": return "Open pickup record";
    case "manager-sync": return "Open sync status";
    case "stock-review": return "Open stock review";
    case "rental-access-email": return "Open sign-in help";
    default: return "Open refund status";
  }
}

export function ownerAlertWorkspaceAction(alert: { kind: string; eventKey: string; bookingId?: string; title?: string }): AdminAlertRentalAction | undefined {
  if (alert.kind === "deposit_refund_failure") return ownerRefundWorkspaceAction(alert.eventKey);
  if (rmv2SyncIncidentGroup(alert)) return "manager-sync";
  if (!alert.bookingId) return;
  const pickupPrefix = `missing-pickup-record:${alert.bookingId}:`;
  if (alert.kind === "reminder_failure" && alert.eventKey.startsWith(pickupPrefix) && /^\d+$/.test(alert.eventKey.slice(pickupPrefix.length))) return "record-pickup";
  const accessClaimAlert = /^rental-access-email-uncertain:([A-Za-z0-9_-]+):[A-Za-z0-9_-]+$/.exec(alert.eventKey);
  if (alert.kind === "email_failure" && accessClaimAlert?.[1] === alert.bookingId)
    return "rental-access-email";
  if (alert.kind === "checkout_failure" && alert.eventKey === `checkout-local-stock-review:${alert.bookingId}`) return "stock-review";
  if (alert.kind === "verification_failure" && (
    alert.eventKey === `verification-stock-review:${alert.bookingId}` ||
    (alert.eventKey === `paid-confirmation-failed:${alert.bookingId}` && alert.title === "Paid booking availability needs attention")
  )) return "stock-review";
}

export function ownerAlertUrl(alert: { kind: string; eventKey: string; bookingId?: string; accountId?: string; emailThreadId?: string; title?: string }) {
  if (isAggregateCheckoutFailure(alert)) return ownerConversationUrl({});
  const action = ownerAlertWorkspaceAction(alert);
  if (alert.bookingId && action) return ownerRentalWorkspaceUrl(alert.bookingId, action);
  if (alert.kind === "gaffer_resume_failure") return ownerConversationUrl({});
  const requestMessageId = alert.kind === "renter_message" && isReviewQueueAlert({...alert, title: alert.title ?? ""})
    ? /^renter-message:([a-zA-Z0-9_-]{1,128})$/.exec(alert.eventKey)?.[1] : undefined;
  return ownerConversationUrl({...alert, requestMessageId, emailMessageId: emailAlertMessageId(alert)});
}

export function parseOwnerRentalWorkspaceUrl(input: string, origin: string) {
  try {
    const url = new URL(input, origin);
    const bookingId = url.searchParams.get("rental");
    if (url.origin !== origin || url.pathname !== "/admin" || url.hash || !bookingId || !/^[a-zA-Z0-9_-]{8,100}$/.test(bookingId) ||
        url.searchParams.getAll("rental").length !== 1 || url.searchParams.getAll("action").length > 1 ||
        url.searchParams.has("account") || url.searchParams.has("emailThread") || url.searchParams.has("message")) return null;
    const action = rentalWorkspaceActions.find(value => value === url.searchParams.get("action"));
    if (url.searchParams.has("action") && !action) return null;
    return { bookingId, action };
  } catch { return null; }
}

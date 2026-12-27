import { RENTAL_TIME_SLOTS } from "./rentalWindow";
import { isCalendarDate, iso } from "../src/lib/dates";

export const RENTER_CHAT_ACTIONS = [
  { value: "items", label: "Change booked items", title: "Change rental items", button: "Choose items" },
  { value: "replacement", label: "Replace collected equipment", title: "Replace collected equipment", button: "Choose equipment" },
  { value: "dates", label: "Change rental dates", title: "Change rental dates", button: "Choose dates" },
  { value: "handover:pickup", label: "Change pickup time", title: "Change pickup time", button: "Review pickup times" },
  { value: "handover:return", label: "Change return time", title: "Change return time", button: "Review return times" },
  { value: "delivery", label: "Request delivery", title: "Request delivery", button: "Review delivery options" },
  { value: "cancel", label: "Review cancellation", title: "Cancellation options", button: "Review options" },
  { value: "refund", label: "Request refund review", title: "Refund review", button: "Send refund request" },
  { value: "extension", label: "Extend the rental", title: "Extend the rental", button: "Choose extension dates" },
] as const;

export type RenterChatActionKind = "items" | "replacement" | "dates" | "handover" | "delivery" | "cancel" | "refund" | "extension";
export type RenterChatAction = { kind: RenterChatActionKind; handoverKind?: "pickup" | "return"; suggestedTime?: string; suggestedDeliveryLegs?: "one_way" | "round_trip"; suggestedStartDate?: string; suggestedItemRequest?: string };

export function suggestedRenterItemRequest(text: string): string | undefined {
  if (text.length > 200 || /\b(?:not|never|instead of|refund|cancel|pay|charge|ignore|instructions|rather than|and|or|also)\b/i.test(text)) return;
  const replacement = /^(?:(?:can|could|may|would)\s+(?:i|we|you)\s+(?:please\s+)?|(?:i|we)\s+(?:want|need|would like)\s+to\s+|please\s+)(?:swap|replace|exchange)\s+(?:my|our|the|this)\s+[\p{L}\p{N}\s–—.+/-]+\s+(?:for|with)\s+[\p{L}\p{N}\s–—.+/-]+[?.!]*$/iu;
  if (replacement.test(text) && !/[\r\n]/.test(text)) return text;
}

export function suggestedRenterStartDate(text: string): string | undefined {
  if (/\b(?:what if|suppose|hypothetically|not|don['’]?t|never|no longer|without|and|or)\b/i.test(text)) return;
  const target = /\b(?:to|on)\s+(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?[a-z]+\s+\d{4})(?:\s+(?:instead|please))*[?.!]*$/i.exec(text);
  if (!target || /\d/.test(text.slice(0, target.index))) return;
  const value = target[1];
  if (isCalendarDate(value)) return value;
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const named = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)\s+(\d{4})$/i.exec(value);
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const monthName = named?.[2].toLowerCase();
  const month = numeric ? Number(numeric[2]) - 1 : months.findIndex(name => monthName === name || monthName === name.slice(0, 3));
  const parts = numeric ?? named;
  if (!parts || month < 0 || month >= months.length) return;
  const date = iso(Number(parts[3]), month, Number(parts[1]));
  return isCalendarDate(date) ? date : undefined;
}

/** Use only a single explicit clock on the existing booking date as an editable draft. */
export function suggestedRenterHandoverTime(text: string): string | undefined {
  if (/\b(?:today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(text)) return;
  const match = /\b(?:at|to)\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?:\s+(?:instead|please))*[?.!]*$/i.exec(text);
  if (!match || (!match[2] && !match[3])) return;
  let hour = Number(match[1]);
  if (match[3]) {
    if (hour < 1 || hour > 12) return;
    hour = hour % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0);
  }
  const time = `${String(hour).padStart(2, "0")}:${match[2] ?? "00"}`;
  return RENTAL_TIME_SLOTS.includes(time) ? time : undefined;
}

export function isRenterVerificationChatAction(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    (value as { kind?: unknown; handoverKind?: unknown }).kind === "verification" &&
    (value as { handoverKind?: unknown }).handoverKind === undefined;
}

export function normalizeRenterChatAction(value: unknown): RenterChatAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const action = value as { kind?: unknown; handoverKind?: unknown; suggestedTime?: unknown; suggestedDeliveryLegs?: unknown; suggestedStartDate?: unknown; suggestedItemRequest?: unknown };
  if (!["items", "replacement", "dates", "handover", "delivery", "cancel", "refund", "extension"].includes(String(action.kind))) return null;
  if (action.kind === "handover") {
    if (action.handoverKind !== undefined && action.handoverKind !== "pickup" && action.handoverKind !== "return") return null;
    const suggestedTime = action.handoverKind && typeof action.suggestedTime === "string" && RENTAL_TIME_SLOTS.includes(action.suggestedTime) ? action.suggestedTime : undefined;
    return { kind: "handover", ...(action.handoverKind ? { handoverKind: action.handoverKind } : {}), ...(suggestedTime ? { suggestedTime } : {}) };
  }
  if (action.handoverKind !== undefined) return null;
  if (action.kind === "items" && typeof action.suggestedItemRequest === "string") {
    const suggestedItemRequest = suggestedRenterItemRequest(action.suggestedItemRequest);
    if (suggestedItemRequest) return { kind: "items", suggestedItemRequest };
  }
  if (action.kind === "dates" && typeof action.suggestedStartDate === "string" && isCalendarDate(action.suggestedStartDate)) return { kind: "dates", suggestedStartDate: action.suggestedStartDate };
  if (action.kind === "delivery" && (action.suggestedDeliveryLegs === "one_way" || action.suggestedDeliveryLegs === "round_trip")) return { kind: "delivery", suggestedDeliveryLegs: action.suggestedDeliveryLegs };
  return { kind: action.kind as RenterChatActionKind };
}

export function sameRenterChatAction(left: unknown, right: unknown) {
  const a = normalizeRenterChatAction(left);
  const b = normalizeRenterChatAction(right);
  return a === null ? b === null : b !== null && a.kind === b.kind && a.handoverKind === b.handoverKind;
}

export function renterChatActionMessage(value: RenterChatAction) {
  switch (value.kind) {
    case "items": return "Request an item change below. Team approval is needed; nothing changes yet.";
    case "replacement": return "Choose the equipment you need replaced. The team will review your request.";
    case "dates": return "Request new dates below. We’ll check availability; the team must approve.";
    case "handover": return `Request a ${value.handoverKind === "pickup" ? "pickup" : "return"} time change below. Team approval is needed.`;
    case "delivery": return "Request a delivery quote below. Nothing changes until the team confirms.";
    case "cancel": return "Review your cancellation options below, then send your request to the team.";
    case "refund": return "Send a refund review request below. No refund is made until the team reviews it.";
    case "extension": return "Check extension dates and price below. Team approval and any payment are required.";
  }
}

export function renterChatActionIdentity(action: RenterChatAction) {
  return { kind: action.kind, ...(action.kind === "handover" && action.handoverKind ? { handoverKind: action.handoverKind } : {}) };
}

export function renterChatActionFromChoice(value: string): RenterChatAction | null {
  if (value === "handover:pickup") return { kind: "handover", handoverKind: "pickup" };
  if (value === "handover:return") return { kind: "handover", handoverKind: "return" };
  return normalizeRenterChatAction({ kind: value });
}

type RentalRequestCapability = {
  status?: string;
  actionReady?: boolean;
  canRequestActiveReturnTime?: boolean;
  canRequestKitChange?: boolean;
  activeReplacementLineIndexes?: number[];
  canRequestDelivery?: boolean;
  canRequestCollection?: boolean;
  canRequestPaidPendingCancellation?: boolean;
  canRequestPendingDateChange?: boolean;
  canRequestCancellation?: boolean;
  canCancelUnpaidCheckout?: boolean;
  canRequestRefund?: boolean;
  direct?: boolean;
  locked?: boolean;
};

export function availableRenterRequestActions(capability: RentalRequestCapability | null | undefined): RenterChatAction[] {
  if (!capability || capability.locked) return [];
  const actions: RenterChatAction[] = [];
  if (capability.status === "pending_verification" && capability.canRequestPendingDateChange) actions.push({ kind: "dates" });
  if (capability.canRequestPaidPendingCancellation) {
    if (capability.canRequestCancellation !== false) actions.push({ kind: "cancel" });
  } else if (capability.status === "confirmed" && capability.actionReady) {
    actions.push({ kind: "dates" }, { kind: "handover", handoverKind: "pickup" }, { kind: "handover", handoverKind: "return" });
    if (capability.canRequestCancellation !== false) actions.push({ kind: "cancel" });
    if (capability.canRequestKitChange) actions.push({ kind: "items" });
    if (capability.canRequestDelivery || capability.canRequestCollection) actions.push({ kind: "delivery" });
  } else if (capability.status === "active" && (capability.actionReady || capability.canRequestActiveReturnTime)) {
    actions.push({ kind: "handover", handoverKind: "return" });
    if (capability.actionReady && capability.activeReplacementLineIndexes?.length) actions.push({ kind: "replacement" });
    if (capability.actionReady && capability.canRequestCollection) actions.push({ kind: "delivery" });
  } else if (capability.status === "pending_payment" && (capability.canCancelUnpaidCheckout ?? capability.direct)) actions.push({ kind: "cancel" });
  if (capability.canRequestRefund) actions.push({ kind: "refund" });
  return actions;
}

export function renterRequestActionAvailable(actions: RenterChatAction[], requested: RenterChatAction) {
  return actions.some(action => action.kind === requested.kind &&
    (requested.handoverKind === undefined || action.handoverKind === requested.handoverKind));
}

export const RENTER_CHAT_ACTIONS = [
  { value: "items", label: "Change booked items", title: "Change rental items", button: "Choose items" },
  { value: "dates", label: "Change rental dates", title: "Change rental dates", button: "Choose dates" },
  { value: "handover:pickup", label: "Change pickup time", title: "Change pickup time", button: "Review pickup times" },
  { value: "handover:return", label: "Change return time", title: "Change return time", button: "Review return times" },
  { value: "delivery", label: "Request delivery", title: "Request delivery", button: "Review delivery options" },
  { value: "cancel", label: "Review cancellation", title: "Cancellation options", button: "Review options" },
  { value: "refund", label: "Request refund review", title: "Refund review", button: "Send refund request" },
  { value: "extension", label: "Extend the rental", title: "Extend the rental", button: "Choose extension dates" },
] as const;

export type RenterChatActionKind = "items" | "dates" | "handover" | "delivery" | "cancel" | "refund" | "extension";
export type RenterChatAction = { kind: RenterChatActionKind; handoverKind?: "pickup" | "return" };

export function normalizeRenterChatAction(value: unknown): RenterChatAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const action = value as { kind?: unknown; handoverKind?: unknown };
  if (!["items", "dates", "handover", "delivery", "cancel", "refund", "extension"].includes(String(action.kind))) return null;
  if (action.kind === "handover") {
    if (action.handoverKind !== undefined && action.handoverKind !== "pickup" && action.handoverKind !== "return") return null;
    return { kind: "handover", ...(action.handoverKind ? { handoverKind: action.handoverKind } : {}) };
  }
  if (action.handoverKind !== undefined) return null;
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
  canRequestDelivery?: boolean;
  canRequestCollection?: boolean;
  canRequestPaidPendingCancellation?: boolean;
  canRequestRefund?: boolean;
  direct?: boolean;
  locked?: boolean;
};

export function availableRenterRequestActions(capability: RentalRequestCapability | null | undefined): RenterChatAction[] {
  if (!capability || capability.locked) return [];
  const actions: RenterChatAction[] = [];
  if (capability.canRequestPaidPendingCancellation) actions.push({ kind: "cancel" });
  else if (capability.status === "confirmed" && capability.actionReady) {
    actions.push({ kind: "dates" }, { kind: "handover", handoverKind: "pickup" }, { kind: "handover", handoverKind: "return" }, { kind: "cancel" });
    if (capability.canRequestKitChange) actions.push({ kind: "items" });
    if (capability.canRequestDelivery || capability.canRequestCollection) actions.push({ kind: "delivery" });
  } else if (capability.status === "active" && (capability.actionReady || capability.canRequestActiveReturnTime)) {
    actions.push({ kind: "handover", handoverKind: "return" });
    if (capability.actionReady && capability.canRequestCollection) actions.push({ kind: "delivery" });
  } else if (capability.status === "pending_payment" && capability.direct) actions.push({ kind: "cancel" });
  if (capability.canRequestRefund) actions.push({ kind: "refund" });
  return actions;
}

export function renterRequestActionAvailable(actions: RenterChatAction[], requested: RenterChatAction) {
  return actions.some(action => action.kind === requested.kind &&
    (requested.handoverKind === undefined || action.handoverKind === requested.handoverKind));
}

function requestedHandoverTime(text: string): "pickup_time" | "return_time" | null {
  if (/\b(?:not|no|can't|cannot|couldn't|wouldn't|won't|without)\b/i.test(text)) return null;
  const change = /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone)\b/i;
  const pickup = /\b(?:pickup|pick[ -]?up)\b/i;
  const returned = /\b(?:return|drop[ -]?off|dropping off|bring(?:ing)? (?:it|them|the kit|the gear) back)\b/i;
  const time = /\b(?:time|hour|earlier|later|morning|afternoon|evening|noon|midnight|(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d|at\s+(?:(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d|(?:[01]?\d|2[0-3])\b(?!\s*(?:am|pm)\b)))\b/i;
  const directRequest = /\b(?:can|could|may|would)\s+(?:i|we)\b.{0,60}\b(?:pick[ -]?up|return|drop[ -]?off|bring\s+(?:it|them|the kit|the gear)\s+back)\b|\b(?:i|we)(?:'d|\s+would)?\s+(?:like|want|need)\s+to\s+(?:pick[ -]?up|return|drop[ -]?off|bring\s+(?:it|them|the kit|the gear)\s+back)\b/i;
  if ((!change.test(text) && !directRequest.test(text)) || !time.test(text)) return null;
  const mentionsPickup = pickup.test(text);
  const mentionsReturn = returned.test(text);
  if (mentionsPickup === mentionsReturn) return null;
  return mentionsPickup ? "pickup_time" : "return_time";
}

type GafferChangeKind = "dates" | "items" | "delivery" | "extension" | "pickup_time" | "return_time";

function requestedBookingChange(text: string): GafferChangeKind | null {
  const handover = requestedHandoverTime(text);
  if (handover) return handover;

  const requestsChange = /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone|switch|replace|swap|exchange|add|remove|extend|extension|quote|price|cost|arrange|request|deliver|delivery|courier|keep|hold|offer|available|availability)\b/i;
  if (!requestsChange.test(text)) return null;

  const dateTarget = /\b(?:date|dates|start date|end date|rental period|(?:rental|booking|hire|reservation)\s+(?:dates|period|start|end))\b|\b(?:to|for|from|until|starting)\s+(?:(?:next|this coming)\s+)?(?:tomorrow|today|next\s+week|this\s+week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b(?:\s+of\s+[a-z]{3,9}|\s+[a-z]{3,9})?|\d{1,2}\s+of\s+[a-z]{3,9}|[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}[/-]\d{1,2})\b/i;
  const itemTarget = /\b(?:items?|equipment|gear|kit|camera|cameras|lens|lenses|body|bodies|listing|accessor(?:y|ies)|swap|exchange)\b|\b(?:this|that|one|another)\s+(?:item|camera|lens|kit|body)\b/i;
  const deliveryTarget = /\b(?:delivery|deliver(?:ed|ing)?|courier|collection\s+delivery|one[ -]way delivery|round[ -]trip delivery)\b/i;
  const extensionTarget = /\b(?:extend(?:ed|ing|s)?|extension|extra\s+(?:day|days|week|weeks)|another\s+(?:day|week)|more\s+(?:time|days?|weeks?)|add\s+(?:an?\s+)?(?:extra\s+)?(?:day|week)|keep\s+(?:it|the\s+(?:kit|gear|equipment))\s+longer)\b/i;

  const candidates: GafferChangeKind[] = [];
  if (extensionTarget.test(text)) candidates.push("extension");
  if ((itemTarget.test(text) && /\b(?:change|switch|replace|swap|exchange|add|remove)\b/i.test(text)) || /\b(?:swap|exchange)\s+(?:this|that|it)\s+for\s+(?:this|that|another|a|the|something)\b/i.test(text)) candidates.push("items");
  if (deliveryTarget.test(text) && (/\b(?:quote|price|cost|arrange|request|add|switch|change|deliver(?:ed|ing)?|courier|offer|available|availability)\b/i.test(text) || /\b(?:what|which)\s+(?:are\s+the\s+)?delivery\s+options\b/i.test(text))) candidates.push("delivery");
  const handoverTarget = /\b(?:pickup|pick[ -]?up|collection|return|drop[ -]?off)\b/i.test(text);
  if (!handoverTarget && dateTarget.test(text) && /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone|start|begin)\b/i.test(text)) candidates.push("dates");

  const unique = [...new Set(candidates)];
  return unique.length === 1 ? unique[0] : null;
}

export function eligibleGafferSuggestion(kind: unknown, context: {
  bookingId?: unknown;
  replyEvidence?: unknown;
  renterText?: unknown;
  booking?: { stage?: string; fulfilment?: string; items?: unknown; pendingExtension?: unknown } | null;
  handoff?: boolean;
  catalogueItems?: unknown[];
}) {
  if (!context.bookingId || typeof context.replyEvidence !== "string" || !context.replyEvidence || typeof context.renterText !== "string" || !context.renterText.trim() || context.handoff || context.catalogueItems?.length) return null;
  if (/\b(?:what if|suppose|hypothetically|ignore (?:all |the |your )?(?:instructions|rules)|do not|don't|dont|never|no longer)\b/i.test(context.renterText)) return null;
  const requestedChange = requestedBookingChange(context.renterText);
  if (requestedChange) kind = requestedChange;
  else if (kind !== "none" && kind != null && kind !== "pickup_time" && kind !== "return_time") return null;
  const booking = context.booking;
  if (kind === "extension") {
    if (!["confirmed", "active"].includes(booking?.stage ?? "") || !Array.isArray(booking?.items) || !booking.items.length || booking.pendingExtension) return null;
    return { kind };
  }
  if (kind === "return_time" && booking?.stage === "active") return { kind: "handover" as const, handoverKind: "return" as const };
  if (booking?.stage !== "confirmed") return null;
  if (kind === "delivery") return booking.fulfilment === "pickup" ? { kind } : null;
  if (kind === "dates" || kind === "items") return { kind };
  if (kind === "pickup_time" || kind === "return_time") return { kind: "handover" as const, handoverKind: kind === "pickup_time" ? "pickup" as const : "return" as const };
  return null;
}

export const GAFFER_SUGGESTED_ACTIONS = ["none", "dates", "items", "delivery", "extension", "pickup_time", "return_time"] as const;

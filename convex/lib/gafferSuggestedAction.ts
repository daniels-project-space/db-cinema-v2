import type { RenterChatAction } from "../../shared/renterChatAction";

function requestedHandoverTime(text: string): "pickup_time" | "return_time" | null {
  if (/\b(?:not|no|can't|cannot|couldn't|wouldn't|won't|without)\b/i.test(text)) return null;
  const change = /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone)\b/i;
  const pickup = /\b(?:pickup|pick[ -]?up|collect(?:ion)?)\b/i;
  const returned = /\b(?:return|drop[ -]?off|dropping off|drop (?:it|them|the kit|the gear) off|bring(?:ing)? (?:it|them|the kit|the gear) back)\b/i;
  const time = /\b(?:time|hour|earlier|later|morning|afternoon|evening|noon|midnight|(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d|at\s+(?:(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d|(?:[01]?\d|2[0-3])\b(?!\s*(?:am|pm)\b)))\b/i;
  const directRequest = /\b(?:can|could|may|would)\s+(?:i|we)\b.{0,60}\b(?:pick[ -]?up|collect|return|drop[ -]?off|drop\s+(?:it|them|the kit|the gear)\s+off|bring\s+(?:it|them|the kit|the gear)\s+back)\b|\b(?:i|we)(?:'d|\s+would)?\s+(?:like|want|need)\s+to\s+(?:pick[ -]?up|collect|return|drop[ -]?off|drop\s+(?:it|them|the kit|the gear)\s+off|bring\s+(?:it|them|the kit|the gear)\s+back)\b/i;
  if ((!change.test(text) && !directRequest.test(text)) || !time.test(text)) return null;
  const mentionsPickup = pickup.test(text);
  const mentionsReturn = returned.test(text);
  if (mentionsPickup === mentionsReturn) return null;
  return mentionsPickup ? "pickup_time" : "return_time";
}

type GafferChangeKind = "dates" | "items" | "delivery" | "extension" | "pickup_time" | "return_time";

function requestedBookingChanges(text: string): GafferChangeKind[] {
  const handover = /\b(?:courier|delivery|deliver(?:ed|ing)?)\b/i.test(text)
    ? null
    : requestedHandoverTime(text);
  if (handover) return [handover];

  const requestsChange = /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone|switch|replace|swap|exchange|add|remove|extend|extension|quote|price|cost|arrange|request|deliver|delivery|courier|keep|hold|offer|available|availability)\b/i;
  if (!requestsChange.test(text)) return [];

  const dateTarget = /\b(?:date|dates|start date|end date|rental period|(?:rental|booking|hire|reservation)\s+(?:dates|period|start|end))\b|\b(?:to|for|from|until|starting)\s+(?:(?:next|this coming)\s+)?(?:tomorrow|today|next\s+week|this\s+week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b(?:\s+of\s+[a-z]{3,9}|\s+[a-z]{3,9})?|\d{1,2}\s+(?:of\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)|[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}[/-]\d{1,2})\b/i;
  const itemTarget = /\b(?:items?|equipment|gear|kit|camera|cameras|lens|lenses|body|bodies|listing|accessor(?:y|ies)|swap|exchange)\b|\b(?:this|that|one|another)\s+(?:item|camera|lens|kit|body)\b/i;
  const deliveryTarget = /\b(?:delivery|deliver(?:ed|ing)?|courier|collection\s+delivery|one[ -]way delivery|round[ -]trip delivery)\b/i;
  const extensionTarget = /\b(?:extend(?:ed|ing|s)?|extension|extra\s+(?:day|days|week|weeks)|another\s+(?:day|week)|more\s+(?:time|days?|weeks?)|add\s+(?:an?\s+)?(?:extra\s+)?(?:day|week)|keep\s+(?:it|the\s+(?:kit|gear|equipment))\s+longer)\b/i;

  const candidates: GafferChangeKind[] = [];
  if (extensionTarget.test(text)) candidates.push("extension");
  if ((itemTarget.test(text) && /\b(?:change|switch|replace|swap|exchange|add|remove)\b/i.test(text)) || /\b(?:swap|exchange)\s+(?:this|that|it)\s+for\s+(?:this|that|another|a|the|something)\b/i.test(text)) candidates.push("items");
  if (deliveryTarget.test(text) && (/\b(?:quote|price|cost|arrange|request|add|switch|change|deliver(?:ed|ing)?|courier|offer|available|availability)\b/i.test(text) || /\b(?:what|which)\s+(?:are\s+the\s+)?delivery\s+options\b/i.test(text))) candidates.push("delivery");
  const handoverTarget = /\b(?:pickup|pick[ -]?up|collection|return|drop[ -]?off)\b/i.test(text);
  if (!handoverTarget && dateTarget.test(text) && /\b(?:change|move|reschedule|rearrange|adjust|shift|delay|bring forward|postpone|start|begin)\b/i.test(text)) candidates.push("dates");

  return candidates;
}

export function multipleGafferRentalChanges(text: string): boolean {
  if (/\b(?:what if|suppose|hypothetically|ignore (?:all |the |your )?(?:instructions|rules)|do not|don't|dont|never|no longer)\b/i.test(text)) return false;
  const clauses = text.split(/\b(?:and|or|as well as)\b/i);
  if (clauses.length < 2) return false;
  return new Set(clauses.flatMap(requestedBookingChanges)).size > 1;
}

export const RENTAL_CHANGE_CLARIFICATION = "Which change would you like me to help with first? Nothing has changed yet.";

export function clarifiedRentalChange(answer: string, previousRequest: string, previousReply: string): string | null {
  if (previousReply !== RENTAL_CHANGE_CLARIFICATION || !multipleGafferRentalChanges(previousRequest)) return null;
  const choice = answer.trim().toLowerCase().replace(/^the\s+|(?:\s+first|\s+please|[?.!])+$/g, "");
  const kind: GafferChangeKind | null =
    /^(?:pickup|pick up)(?: time)?$/.test(choice) ? "pickup_time"
      : /^(?:return|drop off)(?: time)?$/.test(choice) ? "return_time"
      : /^(?:dates?|rental dates|booking dates|reschedule)$/.test(choice) ? "dates"
      : /^(?:equipment|kit|gear|equipment change|swap)$/.test(choice) ? "items"
      : /^(?:delivery|delivery quote|courier)$/.test(choice) ? "delivery"
      : /^(?:extension|extend|extend the rental)$/.test(choice) ? "extension" : null;
  if (!kind) return null;
  const matches = previousRequest.split(/\b(?:and|or|as well as)\b/i)
    .map(clause => clause.trim())
    .filter(clause => {
      const changes = requestedBookingChanges(clause);
      return changes.length === 1 && changes[0] === kind;
    });
  return matches.length === 1 ? matches[0] : null;
}

export function requestsReturnCollection(text: string): boolean {
  const request = text.trim().replace(/[’‘]/g, "'");
  if (/\b(?:what if|suppose|hypothetically|ignore (?:all |the |your )?(?:instructions|rules)|do not|don't|dont|never|no longer)\b/i.test(request)) return false;
  if (/^(?:how\s+much|what)\s+would\s+(?:(?:the|my|our)\s+)?(?:return\s+(?:courier\s+)?|courier\s+)collection\s+cost(?:\s+for\s+(?:my|our|the|this)\s+(?:rental|booking))?\s*[?.!]*$/i.test(request)) return true;
  return /^(?:(?:can|could|would)\s+you\s+(?:please\s+)?|please\s+)(?:collect|pick up)\s+(?:it|(?:(?:the|my|our)\s+)?(?:kit|equipment|gear))(?:\s+(?:at the end(?: of (?:my|our|the) rental)?|on (?:my|our|the) return date|on the return day|for (?:my|our|the) return|instead))?(?:\s+please)?[?.!]*$/i.test(request)
    || /^(?:(?:can|could|may|would)\s+(?:i|we|you)\s+(?:please\s+)?|(?:i|we)(?:'d| would)\s+like\s+to\s+|(?:i|we)\s+(?:want|need)\s+to\s+|please\s+)(?:add|arrange|book|request|quote)\s+(?:(?:a|the|my|our)\s+)?(?:(?:return|courier)\s+collection|(?:a\s+)?quote\s+for\s+(?:return|courier)\s+collection)(?:\s+(?:for|to|on)\s+(?:my|our|the|this)\s+(?:one[- ]way\s+)?(?:booking|rental|delivery))?(?:\s+please)?[?.!]*$/i.test(request);
}

export function eligibleGafferSuggestion(kind: unknown, context: {
  bookingId?: unknown;
  replyEvidence?: unknown;
  renterText?: unknown;
  booking?: { stage?: string; fulfilment?: string; items?: unknown; pendingExtension?: unknown; paymentConfirmationRecorded?: unknown } | null;
  handoff?: boolean;
  catalogueItems?: unknown[];
}): RenterChatAction | null {
  if (!context.bookingId || typeof context.replyEvidence !== "string" || !context.replyEvidence || typeof context.renterText !== "string" || !context.renterText.trim() || context.handoff || context.catalogueItems?.length) return null;
  if (/\b(?:what if|suppose|hypothetically|ignore (?:all |the |your )?(?:instructions|rules)|do not|don't|dont|never|no longer)\b/i.test(context.renterText)) return null;
  const changes = requestedBookingChanges(context.renterText);
  if (changes.length !== 1) return null;
  const [requestedChange] = changes;
  kind = requestedChange;
  const booking = context.booking;
  if (kind === "extension") {
    if (!["confirmed", "active"].includes(booking?.stage ?? "") || !Array.isArray(booking?.items) || !booking.items.length || booking.pendingExtension) return null;
    return { kind };
  }
  if (kind === "return_time" && booking?.stage === "active") return { kind: "handover" as const, handoverKind: "return" as const };
  // Paid renters awaiting verification may request new dates (team approves); handover and item changes stay locked.
  if (kind === "dates" && booking?.stage === "pending_verification" && booking.paymentConfirmationRecorded === true) return { kind };
  if (booking?.stage !== "confirmed") return null;
  // In a delivery booking, collection can mean the courier collecting gear.
  if (kind === "pickup_time" && booking.fulfilment !== "pickup") return null;
  if (kind === "delivery") return booking.fulfilment === "pickup" ? { kind } : null;
  if (kind === "dates" || kind === "items") return { kind };
  if (kind === "pickup_time" || kind === "return_time") return { kind: "handover" as const, handoverKind: kind === "pickup_time" ? "pickup" as const : "return" as const };
  return null;
}

export const GAFFER_SUGGESTED_ACTIONS = ["none", "dates", "items", "delivery", "extension", "pickup_time", "return_time"] as const;

import { renterKitLinkIntent } from "./gafferKitLink";
/**
 * Stage-accurate renter rights and self-serve actions for Renter Gaffer.
 * Money outcomes come only from the booking's signed cancellation facts
 * (gafferCancellationFacts: signed terms version + assessed policy). This module
 * never invents a refund amount and never executes anything.
 */
export type GafferStageRightsInput = {
  stage?: unknown;
  paymentConfirmationRecorded?: unknown;
  changeLocked?: unknown;
  fulfilment?: unknown;
  verification?: { status?: unknown } | null;
  cancellation?: { policy?: unknown; termsVersion?: unknown; timingBasis?: unknown; decisionPending?: unknown; fullRefundDays?: unknown } | null;
  items?: unknown;
};

export type GafferStageRights = {
  stage: string;
  stageLabel: string;
  termsVersion: string | null;
  cancellationRight: string;
  selfServeActions: string[];
  teamOnly: string[];
};

const POLICY_TEXT: Record<string, string> = {
  full_refund: "Cancelling now qualifies for a full refund to the card (or 100% account credit) under the signed terms",
  store_credit: "Cancelling now qualifies for account credit for the rental price, not a card refund, under the signed terms; any refundable security still goes back to the card",
  no_refund: "Cancelling now is inside the no-refund window of the signed terms: the rental price is not refunded or credited; any refundable security still goes back to the card",
};

export function gafferStageRights(booking: GafferStageRightsInput | null | undefined): GafferStageRights | null {
  if (!booking || typeof booking.stage !== "string") return null;
  const stage = booking.stage;
  const paid = booking.paymentConfirmationRecorded === true;
  const locked = booking.changeLocked === true;
  const c = booking.cancellation ?? null;
  const termsVersion = typeof c?.termsVersion === "string" ? c.termsVersion : null;
  const policy = typeof c?.policy === "string" ? c.policy : null;
  const timing = typeof c?.timingBasis === "string" && c.timingBasis ? ` (${c.timingBasis})` : "";
  const terms = termsVersion ? ` Signed cancellation terms: version ${termsVersion}.` : "";
  const assessed = policy && POLICY_TEXT[policy] ? `${POLICY_TEXT[policy]}${timing}.${terms}` : null;
  const lockedNote = locked ? " Another change is already in progress on this rental, so new change requests wait until it is settled." : "";
  const actions = (...list: string[]) => locked ? ["message the team in this chat"] : [...list, "message the team in this chat"];
  const teamOnly = ["executing a cancellation, refund or credit", "price exceptions or discounts", "damage, loss or stock overrides", "verification or handover approval"];

  if (c?.decisionPending === true) return { stage, stageLabel: "cancellation decision in progress", termsVersion, cancellationRight: "A cancellation decision is already recorded and being processed; the outcome follows the signed terms. Nothing more needs to be submitted." + terms, selfServeActions: ["message the team in this chat"], teamOnly };
  switch (stage) {
    case "pending_payment":
      return { stage, stageLabel: "unpaid checkout (not booked yet)", termsVersion, cancellationRight: "Nothing has been charged and nothing is reserved yet, so there is nothing to refund. The renter can simply not complete payment, or change items and dates in the cart before paying.", selfServeActions: ["change dates or items in the cart before paying", "get a ready-to-book kit link from Gaffer", "message the team in this chat"], teamOnly };
    case "pending_verification":
      return { stage, stageLabel: paid ? "paid, awaiting ID/address verification" : "awaiting verification", termsVersion,
        cancellationRight: (assessed ?? "The cancellation outcome follows the signed terms for this rental; I can't assess the exact timing from this record, so I won't guess an amount." + terms) + " Verification must be approved before handover; payment alone does not confirm the rental.",
        selfServeActions: actions(...(paid ? ["request new rental dates with the date-change card (the team checks stock and confirms)"] : []), "complete or retry verification from the verification page", "ask to cancel (the team processes it under the signed terms)") ,
        teamOnly: [...teamOnly, "item swaps, additions and pickup/return time changes until verification is approved"] };
    case "confirmed":
      return { stage, stageLabel: "confirmed, before pickup", termsVersion,
        cancellationRight: (assessed ?? "The cancellation outcome follows the signed terms for this rental; I can't assess the exact timing from this record, so I won't guess an amount." + terms) + lockedNote,
        selfServeActions: actions("request new rental dates with the date-change card", "add or swap items with the item-change card", "change pickup or return time with the handover-time card", ...(booking.fulfilment === "pickup" ? ["request a delivery quote"] : []), "extend the rental with the extension card", "ask to cancel (processed under the signed terms)"),
        teamOnly };
    case "active":
      return { stage, stageLabel: "collected (rental in progress)", termsVersion,
        cancellationRight: "The equipment has been collected. The signed cancellation windows apply only before pickup, so ending the rental early is reviewed by the team under the signed terms. Refundable security is settled after return and inspection." + terms,
        selfServeActions: actions("extend the rental with the extension card", "change the return time with the handover-time card", "report a fault or request a replacement in this chat"), teamOnly };
    case "returned":
      return { stage, stageLabel: "returned", termsVersion, cancellationRight: "The rental is complete. Refundable security is released after the return inspection; the return statement shows the outcome." + terms, selfServeActions: ["download the return statement or invoice", "book the same kit again with a ready-to-book link", "message the team in this chat"], teamOnly };
    case "cancelled":
      return { stage, stageLabel: "cancelled", termsVersion, cancellationRight: "This rental is already cancelled; any refund or credit was decided under its signed terms and is shown in the cancellation facts." + terms, selfServeActions: ["book the same kit again with a ready-to-book link", "message the team in this chat"], teamOnly };
    default:
      return { stage, stageLabel: stage, termsVersion, cancellationRight: "Follow the recorded rental status and signed terms." + terms, selfServeActions: ["message the team in this chat"], teamOnly };
  }
}

export function gafferStageRightsFact(booking: GafferStageRightsInput | null | undefined): string | null {
  const rights = gafferStageRights(booking);
  if (!rights) return null;
  return `RENTER STAGE RIGHTS (this renter's own rental, derived from its recorded status and signed terms): stage=${rights.stageLabel}. Cancellation/refund right now: ${rights.cancellationRight} The renter can do these themselves: ${rights.selfServeActions.join("; ")}. Only the team can do: ${rights.teamOnly.join("; ")}. When asked about refunds, cancellation, rebooking or changes, answer from this directly and point to the right card or link instead of saying you don't know.`;
}

const DATE_CHANGE = /\b(?:collect|pick\s*(?:it\s*)?up|change|move|reschedule|rearrange|postpone|bring (?:it |them )?back|return)\b[^.?!]{0,80}\b(?:tomorrow|today|tonight|now|date|dates|day|days|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|\d{1,2}(?:st|nd|rd|th)?)\b/i;
const RIGHTS_QUESTION = /\b(?:refund|money back|cancel(?:lation|ling)?)\b[^.?!]{0,60}\b(?:rights?|policy|entitled|get back|eligible|can i|would i|do i|will i)\b|\bwhat (?:are|is) my (?:refund|cancellation)\b|\b(?:can|could|would) i (?:get|have) (?:a |my )?(?:refund|money back|credit)\b/i;

/** Replaces the generic "what happens when you try it?" fallback with a grounded answer when the renter's need is clear. */
export function gafferHandoffRedirect(text: unknown, booking: GafferStageRightsInput | null | undefined): string | null {
  if (typeof text !== "string" || !text.trim() || renterKitLinkIntent(text)) return null;
  const rights = gafferStageRights(booking);
  if (RIGHTS_QUESTION.test(text)) return rights
    ? `${rights.cancellationRight} Nothing has been cancelled or refunded; if you want to go ahead, say “cancel this rental” and the team will process it under these terms.`
    : "Your refund rights depend on the rental's signed terms and how close it is to pickup. Open the chat for that rental (Account → Rentals) or tell me the item and pickup date and I’ll check its exact terms.";
  if (DATE_CHANGE.test(text)) {
    if (!rights) return "I can help you request new dates. Open the chat for that rental from Account → Rentals, or tell me the item and pickup date, and I’ll bring up the date-change request. The team checks stock before anything changes.";
    if (rights.selfServeActions.some((action) => action.includes("date-change card"))) return `You can request the new dates with the date-change card for this rental. The team checks stock and confirms; your agreed charges stay the same unless the team quotes a change.${rights.stage === "pending_verification" ? " Verification still needs approval before handover." : ""}`;
    if (rights.stage === "active") return "The kit is already collected, so the pickup date can’t move. You can extend the rental with the extension card, or change the return time with the handover-time card.";
    return `This rental is ${rights.stageLabel}, so its dates can’t be changed here. ${rights.selfServeActions.includes("book the same kit again with a ready-to-book link") ? "Say “rebook” and I’ll send a ready-to-book link with the same kit." : "Tell me what you need and I’ll point you to the right option."}`;
  }
  return null;
}

/** Crisp, spoken-friendly stage rights for Voice Gaffer — same source as the website fact. */
export function gafferSpokenStageRights(booking: GafferStageRightsInput | null | undefined): string | null {
  const rights = gafferStageRights(booking);
  if (!rights) return null;
  const actions = rights.selfServeActions.slice(0, 3).map(action => action.replace(/\s*\([^)]*\)/g, ""));
  return `This rental is ${rights.stageLabel}. ${rights.cancellationRight} You can ${actions.join(", or ")}. Only the team can handle ${rights.teamOnly.slice(0, 2).join(" or ")}.`;
}

/** Phone callers are not authenticated, so they get the general rule plus a safe route to their own rental. */
export const GAFFER_PUBLIC_STAGE_RIGHTS_SPOKEN = "Refund, reschedule and swap options depend on your rental's stage and its signed terms. Before payment nothing is charged. Once paid, cancellation follows the signed terms for how close it is to pickup, and date changes, swaps and extensions are requested in your rental chat — the team checks stock and confirms before anything changes. I can't open a specific rental on the phone, but I can email you a link to your rental chat, or pass you to the team.";

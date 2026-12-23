import { gafferVerificationCheckFacts } from "./gafferVerificationFacts";
import { isNoRefundWithin48HoursCancellationVersion } from "../src/lib/cancellationPolicy";

type CancellationEligibilityBooking = {
  stage?: string;
  verification?: { status?: string | null; expired?: boolean; pickupIssue?: "unknown" | "expires" | null; approvalProven?: boolean; source?: string | null; checks?: Record<string, string> | null; lateApprovalBlocked?: boolean; providerPending?: boolean };
  cancellation?: {
    policy?: "full_refund" | "store_credit" | "no_refund" | null;
    termsVersion?: string | null;
    termsText?: string | null;
    timingBasis?: string | null;
    decisionPending?: boolean;
  };
};

export const cancellationRentalClarification = "Which rental do you mean? Share an item name or pickup date and I’ll check that rental’s signed terms. Nothing has been changed.";

export function cancellationStatusRecovery(message: string, booking: CancellationEligibilityBooking | null | undefined, hasRentalSelection = !!booking): string | null {
  const text = message.trim().replace(/[’‘]/g, "'");
  const rental = "(?:my|our|the|this) (?:booking|rental|reservation|order)";
  const statusQuestion = new RegExp(`^(?:(?:has|have) ${rental} been cancelled|(?:is|was) ${rental} cancelled|what(?:'s| is) the status of (?:my|our|the|this) cancellation(?: request)?|(?:has|have) (?:my|our|the|this) cancellation(?: request)? (?:gone through|been processed|been completed))(?: yet)?[?.!]*$`, "i");
  if (!statusQuestion.test(text)) return null;
  if (!hasRentalSelection) return "Open the chat for the rental so I can check its cancellation status.";
  if (!booking?.stage) return "I can’t confirm the cancellation status from this rental’s current record.";
  if (booking.stage === "cancelled") return "This rental is marked cancelled. Any refund or credit is recorded separately and can be checked in this rental chat.";
  if (booking.stage === "returned") return "This rental is marked returned. There is no completed cancellation in its current record.";
  if (booking.cancellation?.decisionPending) return "A cancellation has been recorded, but the rental is still open. Check the cancellation update in this rental chat before assuming it is complete.";
  return "There is no completed cancellation in this rental’s current record. Check the rental chat for any request you’ve submitted.";
}

export function cancellationEligibilityRecovery(message: string, booking: CancellationEligibilityBooking | null | undefined, accountRentalCount?: number): string | null {
  const text = message.toLowerCase().replace(/[’]/g, "'");
  if (!/\b(?:refund\w*|money back|cancel\w*)\b/.test(text)) return null;
  const asksEligibility = /(?:\b(?:am i|can i|could i|would i|will i|do i|is my|can you tell|can you check|can you confirm)\b.{0,100}\b(?:eligible|qualif\w*|entitled|refund\w*|money back|account credit|cancel\w*)\b|\b(?:eligible|eligibility|qualif\w*|entitled)\b.{0,80}\b(?:refund\w*|money back|account credit|cancel\w*)?\b|\b(?:what if|what happens if)\s+i\s+cancel\b|\bwhat\s+(?:are|would\s+be)\s+(?:my|our)\s+options\s+if\s+(?:i|we)\s+cancel(?:\s+(?:it|that))?\s*[?.!]*$|\bhow much\b.{0,40}\b(?:get|receive)\b.{0,15}\bback\b)/.test(text);
  if (!asksEligibility) return null;
  const executionText = text.replace(/\b(?:if|suppose)\s+(?:i|we)\s+cancel(?:led|ed|ling|ing)?\s+(?:my|our|the|this)\s+(?:booking|rental|reservation|payment)\b/g, "conditional cancellation");
  const asksToExecute = /\b(?:please|i want to|i'd like to|i need you to|can you|could you)\s+(?:cancel|refund|issue|apply|pay)\b.{0,70}\b(?:my|the|this)?\s*(?:booking|rental|reservation|payment|refund|credit)?\b|\b(?:cancel|refund)\s+(?:my|the|this)\s+(?:booking|rental|reservation|payment)\b/.test(executionText);
  if (asksToExecute) return null;
  if (!booking && accountRentalCount !== undefined && accountRentalCount > 1)
    return cancellationRentalClarification;
  const pastTiming = /\b(?:cancel\w*|request(?:ed|ing)?\s+(?:a\s+)?refund)\b.{0,60}\b(?:yesterday|last\s+(?:week|weekend|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)|(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|a|an|few|several)\s+(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\s+ago)\b/.test(text);
  if (pastTiming) return "I can't confirm the outcome of a past cancellation from today's window. What date and time in London did you have in mind? The team can check the cancellation record and your accepted terms.";
  const futureTiming = /\b(?:tomorrow|later|tonight|this\s+(?:morning|afternoon|evening|weekend)|next\s+(?:week|weekend|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|in\s+(?:(?:half\s+an?|a\s+half|a\s+quarter\s+of\s+an?)\s+|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+)(?:minutes?|hours?|days?|weeks?|months?|years?))\b/.test(text)
    || /\bin\s+(?:(?:a\s+)?(?:couple\s+of|few|several)|half\s+(?:a|an))\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\b/.test(text)
    || /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|a|an|few|several)\s+(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\s+(?:from\s+now|from\s+today|later)\b/.test(text)
    || /\b(?:cancel|cancelling|canceling|request(?:ing)?\s+(?:a\s+)?refund)\b.{0,40}\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(text)
    || /\bin\s+\d+(?:\.\d+)?\s*(?:mins?|hrs?|h|days?|weeks?)\b/.test(text)
    || /\b(?:cancel|cancelling|canceling|request(?:ing)?\s+(?:a\s+)?refund)\b.{0,40}\b(?:on\s+(?:the\s+)?|this\s+)(?:\d{1,4}|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(text)
    || /\b(?:cancel|cancelling|canceling|request(?:ing)?\s+(?:a\s+)?refund)\b.{0,40}\b(?:(?:on|this|next)\s+)?(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/.test(text)
    // Named occasions (for example Christmas Day) are dates too. Without
    // resolving the date and London time, today's window cannot answer them.
    || /\bcancel(?:led|ed|ling|ing)?(?:\s+(?:(?:my|our|the|this)\s+(?:booking|rental|reservation)|it|that))?\s+on\s+(?!today\b|now\b)[a-z]/.test(text)
    || /\bcancel(?:ling|ing)?\b.{0,50}\b(?:the\s+)?(?:day|week|month|\d+\s+(?:hours?|days?|weeks?))\s+(?:before|after)\s+(?:my\s+|the\s+)?(?:pickup|collection|rental|booking)\b/.test(text)
    || /\bcancel(?:ling|ing)?\b.{0,40}\b(?:\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?|\d{4}-\d{1,2}-\d{1,2})\b/.test(text)
    || /\b(?:cancel|cancelling|canceling|request(?:ing)?\s+(?:a\s+)?refund)\b.{0,40}\b(?:on\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec))\b/.test(text)
    || /\b(?:cancel|cancelling|canceling|request(?:ing)?\s+(?:a\s+)?refund)\b.{0,40}\bat\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|noon\b|midnight\b)/.test(text);
  if (futureTiming) {
    const hasTime = /\b(?:(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm))?|(?:1[0-2]|0?[1-9])\s*(?:am|pm)|noon|midnight)\b/.test(text);
    const hasDate = /\b(?:tomorrow|tonight|this\s+(?:morning|afternoon|evening|weekend)|next\s+(?:week|weekend|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|on\s+(?:the\s+)?(?:[a-z]+|\d{1,2})|\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))\b/.test(text);
    return hasDate && hasTime
      ? "I can't confirm the cancellation outcome for that date from the current window. The team can check the date and time you mentioned against your accepted terms. No cancellation or refund has been made by this conversation."
      : "I can't confirm the cancellation outcome for that date from the current window. What date and time in London are you considering? The team can check it against your accepted terms. No cancellation or refund has been made by this conversation.";
  }
  const asksAboutCancellingNow = /^(?:(?:and|so|then|but|okay|ok)\s+)*(?:what if|what happens if)\s+i\s+cancel(?:\s+(?:my|our|the|this)\s+(?:booking|rental|reservation))?(?:\s+(?:now|today))?\s*[?.!]*$/.test(text);
  if (!asksAboutCancellingNow && /\b(?:what if|what happens if|suppose)\b|\bif i (?:cancel|cancelled|were to cancel)\b.{0,80}\b(?:in|within|at least|more than|less than|before|after)\b/.test(text)) return null;
  if (!booking) return "I can check the cancellation window, but I need the rental selected so I can use its signed terms and pickup time. Open that rental's chat and ask me there.";
  const cancellation = booking.cancellation;
  if (booking.stage === "cancelled") return "This rental is already marked cancelled. Check its cancellation status in the rental chat for any refund or credit updates.";
  if (cancellation?.decisionPending) return "There’s already a cancellation decision on this rental. Check its status in the rental chat. Any refund or credit will be shown separately once recorded.";
  if (booking.stage === "returned" || booking.stage === "active") return `The rental is ${booking.stage === "returned" ? "already returned" : "in progress"}, so the pre-pickup cancellation options are unavailable. Tell me what you need help with on this rental.`;
  if (booking.stage === "pending_payment") return "This rental is still marked as awaiting payment. If you see a card charge, tell me what it shows so we can check the payment before discussing a refund.";
  if (!cancellation?.termsVersion || !cancellation.termsText) return "I can't verify the signed cancellation terms saved for this rental, so I won't guess whether a refund or credit applies. No cancellation or refund has been made.";
  if (booking.verification?.providerPending) return "The latest verification result is being checked, so I can’t confirm this rental’s cancellation options yet. Nothing has been cancelled or refunded; the team can check the accepted terms and booking state.";
  const verification = booking.verification;
  const incompleteChecks = gafferVerificationCheckFacts(verification?.checks, verification?.source)?.incomplete === true;
  if (booking.stage === "pending_verification" || (booking.stage === "confirmed" && (verification?.status !== "verified" || verification.expired || verification.lateApprovalBlocked || verification.pickupIssue || verification.approvalProven !== true || incompleteChecks))) return "This rental’s verification still needs attention. I can check the verification status with you here. The team can review cancellation or refund options for this rental.";
  if (booking.stage !== "confirmed") return null;
  if (!cancellation.policy) return "I can't confirm the cancellation window from the saved rental details. Please ask the team to check the pickup date and time. Nothing has been cancelled or refunded.";
  const timing = cancellation.timingBasis ? ` ${cancellation.timingBasis}.` : "";
  if (cancellation.policy === "full_refund") {
    const choice = isNoRefundWithin48HoursCancellationVersion(cancellation.termsVersion)
      ? " You can request either a full refund or 100% account credit; they do not stack."
      : "";
    return `Based on this rental's recorded dates and pickup time, the full-refund window applies under the terms you accepted (${cancellation.termsVersion}).${timing}${choice} This is an eligibility check only; nothing has been cancelled or refunded. Any refundable security is handled separately.`;
  }
  if (cancellation.policy === "store_credit") return `Based on this rental's recorded dates and pickup time, the account-credit-only window applies under the terms you accepted (${cancellation.termsVersion}).${timing} No cash refund applies in this window. This is an eligibility check only; nothing has been cancelled or credited. Any refundable security is handled separately.`;
  if (cancellation.policy === "no_refund") return `Based on this rental's recorded pickup time, the no-rental-refund/no-credit window applies under the terms you accepted (${cancellation.termsVersion}).${timing} Any refundable security is handled separately. This is an eligibility check only; nothing has been cancelled or refunded.`;
  return null;
}

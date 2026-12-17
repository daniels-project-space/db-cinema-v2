import { explicitlyRequestsHuman } from "../convex/lib/gafferHumanIntent";
import { duplicatePaymentReport } from "../convex/lib/gafferBookingGuidance";

export function stockReviewRecovery(message: unknown, pending: unknown): string | null {
  if (pending !== true || typeof message !== "string") return null;
  if (explicitlyRequestsHuman(message) || duplicatePaymentReport(message) || /\b(?:refund\w*|cancel\w*|disput\w*|chargeback\w*|damage\w*|fraud\w*|unsafe|emergency|police|ambulance)\b/i.test(message)) return null;
  const generalVerificationQuestion = /\b(?:how does|how do|what (?:is|are|documents?|ids?)|which documents?)\b.{0,100}\b(?:verif\w*|didit|documents?|ids?|proof of address)\b/i.test(message)
    && !/\b(?:my|our|this|mine)\b/i.test(message);
  if (generalVerificationQuestion) return null;
  const verification = /\b(?:verif\w*|didit|identity|selfie|uploads?)\b/i.test(message);
  const rentalStock = /\b(?:availability|stock)\b/i.test(message) && /\b(?:(?:my|our|this|the)\s+(?:booking|rental|reservation|kit|equipment|items?)|booked)\b/i.test(message);
  const progress = /\b(?:booking|rental|reservation|payment|paid|equipment|documents?)\b/i.test(message)
    && /\b(?:confirm\w*|status|pending|progress|stuck|block\w*|waiting|delay\w*|process\w*)\b/i.test(message);
  const retryPayment = /\b(?:pay|payment|checkout|charge)\b.{0,45}\b(?:again|retry|another time|twice)\b|\b(?:retry|repeat)\b.{0,35}\b(?:payment|checkout|pay)\b/i.test(message);
  const retryWithCard = /\b(?:try|use|pay with)\b.{0,16}\b(?:another|a different|my other)\s+(?:(?:credit|debit)\s+)?card\b/i.test(message);
  if (!verification && !rentalStock && !progress && !retryPayment && !retryWithCard) return null;
  return "Your payment is recorded, but the team needs to check the equipment before this rental can continue. Please don't pay again. The booking isn't confirmed yet; we'll update you here.";
}

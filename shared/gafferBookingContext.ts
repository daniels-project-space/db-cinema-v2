import { isKeepRentalExtensionIntent } from "./rentalExtensionConversation";
import { gafferDeliveryLegExplanation } from "./gafferDeliveryLeg";
import { verificationPickupIssue, verificationValidUntil } from "./verificationProgress";
import { membershipRentalBenefitsActiveNow, paidSubscriptionRentalBenefitsActiveNow, tierByKey } from "./membership";
import { loyaltyPercent } from "./rentalBenefits";
import { gafferVerificationCheckFacts, requestedPersonalDocumentCheck } from "./gafferVerificationFacts";
import { bookingVerificationProvenance, renterHandoverDetailsReady, renterRentalActionReady } from "./renterRentalActionGate";
import { displayListingTitle } from "./verifiedRentalCopy";
import { isPersonalReturnDueQuestion } from "./gafferReturnIntent";
import { normalizeEquipmentName } from "./equipmentIdentity";

type RentalLine = {
  title?: unknown;
  qty?: unknown;
  start?: unknown;
  end?: unknown;
  pickupTime?: unknown;
  returnTime?: unknown;
  lineTotal?: unknown;
  currentListing?: { slug: string; included: string[] };
};

type RentalRecord = {
  _id?: unknown;
  status?: unknown;
  stockReviewPending?: unknown;
  idVerifyStatus?: unknown;
  idVerificationSource?: unknown;
  verificationProvider?: unknown;
  idVerifiedAt?: unknown;
  diditConfirmedUndatedApproval?: unknown;
  verifiedAt?: unknown;
  paidConfirmedAt?: unknown;
  verificationExpiresAt?: unknown;
  verificationChecks?: unknown;
  verificationApprovalProven?: unknown;
  verificationPickupIssue?: unknown;
  verificationExpiredForRental?: unknown;
  verificationWindowClosed?: unknown;
  verificationFailureReason?: unknown;
  verificationRetryAvailable?: unknown;
  diditProviderPendingRevision?: unknown;
  verificationLateApprovalBlocked?: unknown;
  total?: unknown;
  depositAmount?: unknown;
  subtotal?: unknown;
  discount?: unknown;
  creditApplied?: unknown;
  membershipCreditApplied?: unknown;
  extensionNeedsReview?: boolean;
  pendingLateOffer?: { awaitingRenterAcceptance?: unknown; accepted?: unknown } | null;
  cancellation?: {
    termsVersion?: unknown;
    termsText?: unknown;
    policy?: unknown;
    timingBasis?: unknown;
    decisionPending?: unknown;
  } | null;
  handoverDetails?: { pickupAddress?: unknown; returnAddress?: unknown; phone?: unknown; pickupInstructions?: unknown; returnInstructions?: unknown } | null;
  fulfilment?: unknown;
  deliveryLegs?: unknown;
  deliveryFee?: unknown;
  lineItems?: unknown;
  lineItemsComplete?: unknown;
  pickupTime?: unknown;
  returnTime?: unknown;
  at?: unknown;
};

export function gafferBookingLineItemIsValid(line: unknown): boolean {
  if (!line || typeof line !== "object" || Array.isArray(line)) return false;
  const rentalLine = line as RentalLine;
  const title = rentalLine.title;
  return typeof title === "string" && title.replace(/[\r\n\u0000-\u001f]+/g, " ").trim().length > 0 &&
    Number.isSafeInteger(rentalLine.start) && Number.isSafeInteger(rentalLine.end) &&
    Number(rentalLine.start) >= -62167219200000 && Number(rentalLine.start) <= 253402300799999 &&
    Number(rentalLine.end) >= -62167219200000 && Number(rentalLine.end) <= 253402300799999;
}

export function gafferBookingLineItemHasOrderedDates(line: unknown): boolean {
  if (!gafferBookingLineItemIsValid(line)) return false;
  const rentalLine = line as { start: number; end: number };
  return rentalLine.end >= rentalLine.start;
}

export function gafferBookingLineItemsComplete(lines: unknown, limit = Number.MAX_SAFE_INTEGER): boolean {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > limit) return false;
  return lines.every(gafferBookingLineItemIsValid);
}

export function gafferBookingLineItemsHaveOrderedDates(lines: unknown, limit = Number.MAX_SAFE_INTEGER): boolean {
  return gafferBookingLineItemsComplete(lines, limit) && (lines as unknown[]).every(gafferBookingLineItemHasOrderedDates);
}

export function gafferBookingLineItemsHaveValidQuantities(lines: unknown, limit = Number.MAX_SAFE_INTEGER): boolean {
  return gafferBookingLineItemsComplete(lines, limit) && (lines as RentalLine[]).every((line) =>
    validRentalQuantity(line.qty),
  );
}

function validRentalQuantity(quantity: unknown): boolean {
  return Number.isSafeInteger(quantity) && Number(quantity) > 0 && Number(quantity) <= 100;
}

export function gafferHandoverDisclosureReady(booking: unknown): boolean {
  if (!booking || typeof booking !== "object") return false;
  const record = booking as RentalRecord;
  return record.verificationLateApprovalBlocked !== true && !!record.handoverDetails && renterHandoverDetailsReady(record);
}

const bookingIntentPattern = /\b(?:my|our)\s+(?:current\s+)?(?:booking|rental|reservation|order|invoice|verification|deposit|payment|refund|pickup|return)\b|\b(?:my|our)\b.{0,80}\b(?:booking|rental|reservation|order)\b|\b(?:my|our|this)\s+(?:delivery|collection|pickup)\b|\b(?:delivery|collection|pickup)\b.{0,50}\b(?:my|our)\s+(?:booking|rental)\b|\b(?:what|which)\s+(?:delivery|collection|pickup)\b.{0,40}\b(?:did|have)\s+i\b|\b(?:did|have)\s+i\b.{0,40}\b(?:delivery|collection|pickup)\b|\b(?:am i|can i|could i|would i|will i|do i)\b.{0,90}\b(?:eligible|qualif\w*|entitled)\b.{0,60}\b(?:refund\w*|account credit|credit|cancel\w*)\b|\b(?:can i|could i|would i|will i)\b.{0,50}\b(?:get|receive|have)\b.{0,35}\b(?:a refund|my money back|account credit)\b|\b(?:booking|rental|reservation)\s+(?:status|reference|confirmation|details|date|dates|extension|pickup|return)\b|\b(?:extend|change|cancel|check)\s+(?:my|our)\s+(?:booking|rental|reservation)\b|\b(?:when|when's|when is|what time|what date|by when)\b.{0,70}\b(?:return|bring back|drop off|pick up|pickup|collect)\b|\b(?:where|how)\b.{0,50}\b(?:collect|pick up|pickup|drop off|return)\b|\b(?:what|which)\b.{0,40}\b(?:did i|have i)\b.{0,30}\b(?:rent|book|hire)\b|\b(?:extend|keep|hold)\b.{0,40}\b(?:this|it|them|the kit|the items|the rental|longer|until|through)\b|\b(?:my|the)\s+(?:kit|items?|camera|lens|gear)\b.{0,60}\b(?:due back|return|pickup|pick up|collect|rented|booked)\b|\b(?:pickup|pick up|collect|return|drop off)\b.{0,50}\b(?:my|the)\s+(?:booking|rental|kit|items?|camera|gear)\b|\b(?:what (?:was|is) (?:the|my|our)\s+(?:rental\s+)?(?:total|price|cost)|(?:price|cost|total) of (?:my|our|this|that)\s+(?:booking|rental|reservation)|how much (?:did|do|have) i (?:pay|spend) for (?:my|our|this|that)\s+(?:booking|rental|reservation))\b/i;
const contextualBookingFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what|when|where|which|how|is|was|are|were|do|does|did|can|could|will|would|have|has)\b(?=[\s\S]{0,160}\b(?:that|it|its|they|them|their|this|those|one|again|same)\b)/i;
const bookingDetailFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what|when|where|which|how|is|was|are|were|do|does|did|can|could|will|would|have|has)\b(?=[\s\S]{0,160}\b(?:pickup|pick up|collection|return|drop off|delivery|verification|documents?|deposit|payment|refund|cancellation|invoice|insurance)\b)/i;
const bookingDetailFragmentPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:the|my|that|its|their)\s+)?(?:pickup|pick up|collection|return|drop off|delivery|verification|documents?|deposit|payment|refund|cancellation|invoice|rental|booking|reservation|dates?|times?|status|confirmation)\b/i;
const bookingItemsFragmentPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:my|the|those|these|its|their)\s+)items?\b/i;
const bookingItemsQuestionPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what|which)\s+items?\s+(?:are|were|is|was)\s+included\s*[?.!]*$/i;
const bookingItemCountFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*how\s+many\s+(?:items?|pieces\s+of\s+(?:equipment|gear))\s+(?:are|were)\s+(?:there|included)\s*[?.!]*$/i;
const bookingAboutDetailPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what|how)\s+about\s+(?:(?:the|my|our|its|their)\s+)?(?:dates?|times?|items?|status)\s*[?.!]*$/i;
const handoverContactFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:what|how)\s+about\s+|(?:what(?:'s| is)|where(?:'s| is))\s+)?(?:(?:the|my|our|its|their)\s+)?(?:(?:pickup|collection|return|handover)\s+)?(?:address|location|phone(?:\s+number)?|(?:contact|leo's)\s+number|contact details)\s*[?.!]*$/i;
const handoverContactQuestionPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:where\s+(?:do|should)\s+(?:i|we)\s+(?:meet|go)|where\s+(?:do|should)\s+we\s+meet|who\s+(?:do|should|can)\s+(?:i|we)\s+(?:call|contact))\s*[?.!]*$/i;
const bookingChangeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:i(?:'d| would) like to|i (?:want|need) to|please|(?:can|could|would)\s+(?:i|we|you)(?:\s+please)?)\s+(?:reschedule|change|move|adjust)\b.{0,100}\b(?:pickup|pick up|collection|return|drop off|delivery|date|time)\b/i;
// This preference is a follow-up, not a confirmed change or a delivery quote.
const deliveryPreferenceFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:i|we)\s+(?:would\s+(?:like|prefer)|want|prefer)|(?:i|we)['’]d\s+(?:like|prefer))\s+delivery\s+instead\s*[?.!]*$/i;
const handoverTimeChangeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:can|could|would)\s+(?:i|we)|(?:i|we)\s+(?:want|need)\s+to|(?:i'd|we'd)\s+like\s+to)\s+(?:collect|pick\s+up|drop\s+off|return)\s+(?:(?:an?\s+)?(?:hour|day)|(?:a\s+)?(?:little|bit)|\d+\s+(?:minutes?|hours?|days?))?\s*(?:earlier|later)\s*[?.!]*$/i;
const handoverClockChangeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:can|could|would)\s+(?:i|we)\s+(?:collect|pick\s+up|drop\s+off|return)\s+at\s+(?:(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:am|pm)?|(?:1[0-2]|0?[1-9])\s*(?:am|pm))(?:\s+instead)?\s*[?.!]*$/i;
const handoverDateChangeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:can|could|would)\s+(?:i|we)\s+(?:collect|pick\s+up|drop\s+off|return)\s+(?:on|by)\s+(?:the\s+)?\d/i;
const bookingEquipmentChangeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:can|could|would)\s+(?:i|we|you)(?:\s+please)?|(?:i|we)\s+(?:want|need)\s+to|(?:i'd|we'd)\s+like\s+to|please)\s+(?:add|swap|switch|change|replace|remove)\s+(?:an?\s+|another\s+|the\s+|my\s+|our\s+)?(?:item|items|camera|lens|lenses|light|lights|accessory|accessories|equipment|gear|kit)\s*[?.!]*$/i;
const acknowledgementPattern = /^(?:thanks?(?:,? that helps)?|thank you(?:,? that helps)?|great|perfect|got it|makes sense|okay|ok|sure|one more thing|another thing)[.!\s]*$/i;
const rentalClarificationPattern = /\b(?:which|what)\s+(?:of\s+(?:your|the|those|these)\s+)?(?:bookings?|rentals?|reservations?|orders?|hires?)\b/i;
const definiteRentalQuestionPattern = /\bwhen\s+(?:does|did|will)\s+the\s+(?:booking|rental|reservation)\s+(?:start|end|finish)\b|\b(?:what|which)\s+items?\s+(?:are|were)\s+(?:in|included in)\s+the\s+(?:booking|rental|reservation)\b|\bhow much\s+(?:did|does|will)\s+the\s+(?:booking|rental|reservation)\s+cost\b|\bhow much\s+(?:is|was)\s+(?:the|my|our|this|that)\s+(?:booking|rental|reservation)\b/i;
const pronounClarificationPattern = /\b(?:which|what)\s+(?:one|of\s+(?:them|these|those))\b[^?]*\?/i;
const differentRentalPattern = /\b(?:another|other|different|second|first|last|latest|newest|earliest)\s+(?:of\s+)?(?:(?:my|our|the)\s+)?(?:bookings?|rentals?|reservations?|orders?|hires?|pickups?|returns?|collections?)\b|\b(?:my|our|the)\s+(?:other|second|different|first|last|latest|newest|earliest)\s+(?:bookings?|rentals?|reservations?|orders?|hires?|pickups?|returns?|collections?)\b/i;
const otherRentalPronounPattern = /\b(?:the|my|our)\s+other\s+one\b/i;

const handoverDate = "(?:today|tomorrow|(?:(?:this|next)\\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:january|february|march|april|may|june|july|august|september|october|november|december))";
const handoverClock = "(?:(?:[01]?\\d|2[0-3]):[0-5]\\d|(?:1[0-2]|0?[1-9])(?::[0-5]\\d)?\\s*(?:am|pm))";
const handoverAnswer = new RegExp(
  `^(?:${handoverDate}(?:\\s+(?:at\\s+)?${handoverClock})?|(?:at\\s+)?${handoverClock}(?:\\s+(?:on\\s+)?${handoverDate})?)(?:,?\\s+please)?[.?!]*$`, "i",
);
const handoverClockInAnswer = new RegExp(`(?:^|\\s)${handoverClock}(?=\\s|[,.?!]|$)`, "i");
const handoverDirectionPatterns = {
  pickup: /\b(?:pick(?:ed|ing)?[ -]?up|collect(?:ed|ing|ion)?)\b/i,
  return: /\b(?:return(?:ed|ing)?|drop(?:ped|ping)?[ -]?off|bring\b[^?]{0,40}\bback)\b/i,
  delivery: /\bdeliver(?:y|ed|ing)?\b/i,
};

function handoverDirections(text: string) {
  return (Object.keys(handoverDirectionPatterns) as (keyof typeof handoverDirectionPatterns)[])
    .filter(direction => handoverDirectionPatterns[direction].test(text));
}

function isNamedHandoverTimeChange(content: string): boolean {
  return /\b(?:change|move|adjust|reschedule)\s+(?:my|our)\s+[^.!?;]{0,80}\b(?:pickup|pick[ -]?up|collection|return|drop[ -]?off)\s+(?:time|date)\b/i.test(content) &&
    requestedModelCodes(content).length > 0 && handoverDirections(content).length === 1;
}

function handoverClarification(thread: unknown[], latestUserIndex: number, content: string) {
  if (!handoverAnswer.test(content)) return null;
  const previous = thread[latestUserIndex - 1];
  if (!previous || typeof previous !== "object" || (previous as { role?: unknown }).role !== "assistant") return null;
  const question = safeText((previous as { content?: unknown }).content, 600);
  if (/\b(?:recommend\w*|alternative\w*|another option|instead|upgrade\w*|different (?:camera|lens|kit|item|gear))\b/i.test(question) || differentRentalPattern.test(question)) return null;
  const prompt = question.match(/\b(?:what|which|when)\b[^?]{0,160}\?\s*$/i)?.[0];
  if (!prompt || (handoverClockInAnswer.test(content) && !/\b(?:time|when)\b/i.test(prompt))) return null;
  const directions = handoverDirections(prompt);
  if (directions.length !== 1) return null;
  const earlier = thread.slice(0, latestUserIndex - 1);
  const request = [...earlier].reverse().find(message =>
    !!message && typeof message === "object" && (message as { role?: unknown }).role === "user");
  const requestDirections = handoverDirections(safeText((request as { content?: unknown } | undefined)?.content, 600));
  if (requestDirections.length !== 1 || requestDirections[0] !== directions[0]) return null;
  return gafferNeedsRenterBookingContext(earlier) ? { question, direction:directions[0] } : null;
}

export function gafferHandoverClarificationKind(messages: unknown) {
  if (!Array.isArray(messages)) return null;
  const thread = messages.slice(-12);
  const latest = thread.findLastIndex(message => message?.role === "user");
  if (latest < 0) return null;
  return handoverClarification(thread, latest, safeText(thread[latest].content, 600))?.direction ?? null;
}

export function gafferRentalClarificationQuestion(messages: unknown, prompt: string): string | null {
  if (!Array.isArray(messages)) return null;
  const thread = messages.slice(-12);
  const latest = thread.findLastIndex(message => message?.role === "user");
  if (latest < 2) return null;
  const reply = thread[latest - 1];
  const question = thread[latest - 2];
  if (reply?.role !== "assistant" || reply?.author === "owner" || reply?.content !== prompt ||
      question?.role !== "user" || !isRentalClarificationAnswer(thread, latest, safeText(thread[latest].content, 600))) return null;
  return safeText(question.content, 600);
}

function isRentalClarificationAnswer(thread: unknown[], latestUserIndex: number, content: string): boolean {
  if (!content || content.length > 100 || /[?!].*\S/.test(content) || /^(?:what|which|where|when|why|how|can|could|would|should|is|are|do|does|did)\b/i.test(content)) return false;
  const previous = thread[latestUserIndex - 1];
  if (!previous || typeof previous !== "object" || (previous as { role?: unknown }).role !== "assistant") return false;
  const reply = safeText((previous as { content?: unknown }).content, 600);
  if (!rentalClarificationPattern.test(reply) && !(pronounClarificationPattern.test(reply) && !assistantChangedBookingSubject(thread, latestUserIndex, 'What about it?'))) return false;
  for (let index = latestUserIndex - 2; index >= 0; index -= 1) {
    const message = thread[index];
    if (!message || typeof message !== "object" || (message as { role?: unknown }).role !== "user") continue;
    const earlier = safeText((message as { content?: unknown }).content, 600);
    if (!earlier || acknowledgementPattern.test(earlier)) continue;
    return isBookingIntentText(earlier) || isBookingContextFollowUp(earlier);
  }
  return false;
}

function isNamedItemHandover(content: string): boolean {
  return (/\b(?:return|bring back|drop off|pick up|collect|extend)\b.{0,50}\b(?:my|our)\b/i.test(content)
    || /\bbring\s+(?:my|our)\b.{0,70}\bback\b/i.test(content)) && (requestedModelCodes(content).length > 0 || namedReturnItemWords(content).length > 0);
}

function isNamedItemPaymentQuestion(content: string): boolean {
  return /\b(?:how much|what)\s+(?:did|have)\s+(?:i|we)\s+(?:pay|paid|spend|spent)\s+(?:for|on)\s+(?:my|our)\b/i.test(content)
    && (requestedModelCodes(content).length > 0 || /\b(?:camera|lens|lenses|kit|gear|equipment|items?)\b/i.test(content));
}

function isRentalReadinessQuestion(content: string): boolean {
  return /\b(?:when|what time|is|are|will|can)\b.{0,60}\b(?:my|our)\s+(?:rental|booking|order|kit|gear|equipment|camera|lens|items?)\b.{0,40}\b(?:ready|prepared)\b/i.test(content);
}

function isOwnRentalExistenceQuestion(content: string): boolean {
  return /\b(?:(?:do|does)\s+(?:i|we)\s+have|have\s+(?:i|we)\s+(?:got|made|booked)|did\s+(?:i|we)\s+(?:make|book|place|have))\s+(?:(?:a|an|any|the)\s+)?(?:(?:current|active|upcoming|existing|confirmed|previous|past)\s+)?(?:bookings?|rentals?|reservations?|orders?|hires?)\b/i.test(content);
}

function isOwnCurrentRentalItemsQuestion(content: string): boolean {
  return /\b(?:what|which)\s+(?:(?:items?|equipment|gear|kit|cameras?|lenses?)\s+)?(?:am\s+i|are\s+we)\s+(?:currently\s+)?(?:renting|hiring|borrowing)\b/i.test(content)
    || /\b(?:what|which)\s+(?:items?|equipment|gear|kit|cameras?|lenses?)\s+(?:do\s+i|do\s+we)\s+(?:currently\s+)?have\s+(?:on\s+)?(?:rent|hire)\b/i.test(content);
}

export function gafferIsRenterHistoryQuestion(content: unknown): boolean {
  if (typeof content !== "string") return false;
  return /\b(?:my|our)\s+(?:(?:past|previous|rental|booking)\s+)*(?:bookings?|rentals?|reservations?|hires?)\s+history\b|\b(?:my|our)\s+(?:rental|booking|reservation|hire)\s+history\b|\b(?:list|show|see|view|summari[sz]e|count)\b.{0,50}\b(?:my|our)\s+(?:(?:past|previous|current|upcoming|all)\s+)*(?:bookings?|rentals?|reservations?|hires?)\b(?!\s+(?:options?|choices?|rates?|prices|deals?|packages?|equipment|gear|products?)\b)|\bhow many\s+(?:bookings?|rentals?|reservations?|hires?)\s+(?:have|did|do)\s+(?:i|we)\b/i.test(content);
}

function isOwnVerificationCheckQuestion(content: string): boolean {
  return requestedPersonalDocumentCheck(content) !== null || /\b(?:has|have|did|is|was)\s+(?:my|our)\s+(?:proof\s+of\s+address|address\s+document|id\s+documents?|identity\s+documents?|selfie|face\s+match|liveness(?:\s+check)?)\b[^?.!]{0,45}\b(?:pass(?:ed)?|approv(?:ed|al)|verif(?:ied|ication)|accept(?:ed)?|complete(?:d)?|review(?:ed)?|pending|waiting|declined|rejected|failed)\b/i.test(content);
}

function isOwnDeliveryChargeQuestion(content: string): boolean {
  return /\b(?:was|have|had|were)\s+(?:i|we)\s+(?:been\s+)?(?:charged|billed)\b[^?.!]{0,60}\b(?:delivery|collection|shipping)\b/i.test(content)
    || /\b(?:was|has|had)\s+(?:the\s+)?(?:delivery|collection|shipping)\s+(?:fee\s+)?(?:been\s+)?(?:charged|billed)\b[^?.!]{0,50}\b(?:my|our)\s+(?:card|account)\b/i.test(content)
    || /\bhow\s+much\s+(?:did|have)\s+(?:i|we)\s+(?:pay|paid|spend|spent)\s+(?:for|on)\s+(?:(?:my|our|the)\s+)?(?:delivery|collection|shipping)\b/i.test(content)
    || /\b(?:how\s+much\s+(?:was|is)|what\s+(?:was|is))\s+(?:my|our)\s+(?:delivery|collection|shipping)(?:\s+(?:fee|charge|cost))?\b/i.test(content)
    || /\b(?:what|how\s+much)\s+did\s+(?:my|our)\s+(?:delivery|collection|shipping)\s+cost\b/i.test(content);
}

function isOwnLateChargeQuestion(content: string): boolean {
  return /\b(?:my|our)\s+(?:late|overdue)\s+(?:fee|charge|penalty)\b/i.test(content)
    || /\b(?:was|have|had|will|would)\s+(?:i|we)\s+(?:been\s+|be\s+)?(?:charged|billed)\b[^?.!]{0,55}\b(?:for\s+)?(?:a\s+)?late\s+return\b/i.test(content);
}

function isBookingIntentText(content: string): boolean {
  if (gafferBookedKitQuestion(content) === "personal") return true;
  if (isPersonalReturnDueQuestion(content)) return true;
  if (isNamedHandoverTimeChange(content)) return true;
  return gafferIsRenterHistoryQuestion(content) || isOwnDeliveryChargeQuestion(content) || isOwnLateChargeQuestion(content) || /\bdbc-[a-z0-9]+\b/i.test(content) || /\b(?:my|our)\s+(?:current\s+)?hire\b(?!\s+(?:options?|choices?|rates?|prices|deals?|packages?|equipment|gear|products?)\b)/i.test(content) || /\b(?:what|which(?:\s+(?:items?|equipment|gear))?)\s+(?:did|have)\s+(?:i|we)\s+(?:order(?:ed)?|book(?:ed)?|rent(?:ed)?|hire(?:d)?)\b/i.test(content) || /\b(?:has|is|was)\s+(?:my|our)\s+(?:id|identity|verification)\s+(?:(?:been|already|fully)\s+)*(?:approved|verified|passed|complete|completed)\b|\b(?:have|did)\s+(?:i|we)\s+(?:(?:already|fully)\s+)*(?:pass(?:ed)?|complete(?:d)?)\s+(?:my\s+|our\s+)?(?:id|identity)?\s*verification\b/i.test(content) || isOwnVerificationCheckQuestion(content) || definiteRentalQuestionPattern.test(content) || bookingIntentPattern.test(content) || differentRentalPattern.test(content) || isKeepRentalExtensionIntent(content) || isNamedItemHandover(content) || isNamedItemPaymentQuestion(content) || isRentalReadinessQuestion(content) || isOwnRentalExistenceQuestion(content) || isOwnCurrentRentalItemsQuestion(content);
}

const bookingPriceFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:the|my)\s+(?:price|cost|total)|what\s+about\s+(?:the|my)\s+(?:price|cost|total)|(?:what|how much)\s+(?:(?:was|is)\s+(?:the|my)\s+(?:price|cost|total)|(?:did\s+(?:i|we)\s+(?:pay|spend)|have\s+(?:i|we)\s+(?:paid|spent)))|what(?:'s| is)\s+(?:the|my)\s+status)\s*[?.!]*$/i;
const bookingPaymentFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what\s+(?:do|did)\s+(?:i|we)\s+owe|how\s+much\s+(?:is\s+left\s+to\s+pay|(?:was|were)\s+(?:i|we)\s+charged)|(?:have|had)\s+(?:i|we)\s+been\s+charged|(?:has|had|was)\s+(?:my|our|the)\s+card\s+(?:been\s+)?charged)\s*[?.!]*$/i;
const bookingFinancialFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:what\s+(?:will|would)\s+(?:i|we)\s+get\s+back(?:\s+if\s+(?:i|we)\s+cancel)?|(?:would|will|could)\s+(?:i|we)\s+get\s+(?:any\s+)?credit|when\s+will\s+(?:i|we)\s+be\s+refunded|how\s+long\s+until\s+(?:the\s+)?money\s+is\s+back|when\s+can\s+(?:i|we)\s+expect\s+(?:my|our|the)\s+money\s+back|how\s+much\s+(?:do|did)\s+(?:i|we)\s+still\s+owe)\s*[?.!]*$/i;
const bookingCancellationFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:what if|what happens if)\s+(?:i|we)\s+cancel(?:\s+(?:now|today|tomorrow))?|what\s+(?:are|would\s+be)\s+(?:my|our)\s+options\s+if\s+(?:i|we)\s+cancel(?:\s+(?:it|that))?|how much\s+(?:would|will)\s+(?:i|we)\s+get\s+back)\s*[?.!]*$/i;
const bookingVerificationFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:am\s+i\s+(?:verified|approved)|did\s+i\s+pass|is\s+everything\s+approved|when\s+will\s+i\s+be\s+verified|why\s+am\s+i\s+being\s+asked\s+to\s+verify\s+again|why\s+is\s+(?:this|that|it)\s+not\s+confirmed(?:\s+yet)?|(?:can|could)\s+(?:i|we)\s+(?:collect|pick\s+up)\s+(?:before|without)\s+(?:(?:completing|finishing)\s+)?(?:verifying|verification))\s*[?.!]*$/i;
// Only inherit a rental for these otherwise general document questions when
// an earlier turn established an owned booking context.
const verificationReplacementFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:can|could|may)\s+(?:i|we)\s+(?:use|upload|submit)\s+(?:(?:a|an|my|our)\s+)?(?:different|another|new)\s+(?:id|identity\s+document|document|passport|driving\s+licen[cs]e|proof\s+of\s+address)\s*[?.!]*$/i;
const bookingActionFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:can|could|would)\s+(?:i|we)\s+(?:still\s+)?|(?:i|we)\s+(?:need|want)\s+to\s+|(?:i'd|we'd)\s+like\s+to\s+|please\s+)(?:cancel|reschedule|extend(?:\s+(?:for|by)\s+(?:an?\s+)?(?:\d+|one|two|three|four|five|six|seven|another)\s+(?:days?|weeks?))?)\s*[?.!]*$/i;
const bookingDurationFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:(?:can|could|would)\s+(?:i|we)\s+|please\s+|(?:i|we)\s+(?:want|need)\s+to\s+)add\s+(?:(?:an?|another|one|two|three|four|five|six|seven|\d+)\s+)?(?:days?|weeks?)|how many\s+(?:days?|weeks?)\s+(?:have|did)\s+(?:i|we)\s+(?:book|booked|rent|rented))\s*[?.!]*$/i;
const lateFeeFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:what|how much|is there|are there|will i (?:be )?(?:charged|pay)|do i (?:have to )?pay)\b.{0,80}\b(?:late (?:fee|charge|penalty)|overdue (?:fee|charge|penalty))|(?:the|a|any)\s+(?:late|overdue)\s+(?:fee|charge|penalty))\s*[?.!]*$/i;
const moneyBackFollowUpPattern = /^(?:(?:and|also|so|then|but|okay|ok)\s+)*when\s+(?:do|can|should)\s+(?:i|we)\s+(?:get|receive)\s+(?:my|our|the)\s+money\s+back\s*[?.!]*$/i;

export function gafferBookedKitQuestion(content: unknown): "personal" | "follow-up" | null {
  if (typeof content !== "string") return null;
  const question = /^(?:(?:and|also)\s+)?(?:what(?:['’]s| is| are)|which\s+(?:items?|accessories)\s+(?:are|were))\s+included(?:\s+(?:in|with)\s+((?:my|our)\s+(?:(?:booked|rental)\s+)?(?:kit|equipment|gear|package)|(?:my|our)\s+(?:booking|rental)|(?:the|this)\s+(?:kit|package)|it))?\s*[?.!]*$/i.exec(content.trim());
  if (!question) return null;
  return /^(?:my|our)\b/i.test(question[1] ?? "") ? "personal" : "follow-up";
}

export function emailBookedKitQuestionText(content: string): string {
  const lines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const greeting = /^(?:hi|hello|hey|dear|good morning|good afternoon)(?: (?:gaffer|(?:db cinema(?: rentals)? )?team|there))?[,!.]?$/i;
  const signOff = /^(?:thanks(?: a lot)?|thank you|cheers|kind regards|best regards|regards|best)[,!.]?$/i;
  if (greeting.test(lines[0] ?? "")) lines.shift();
  const signature = lines.findIndex(line => signOff.test(line));
  if (signature >= 0 && (signature === lines.length - 1 ||
      signature === lines.length - 2 && /^\p{Lu}[\p{L}\p{M}'’-]*(?: +\p{Lu}[\p{L}\p{M}'’-]*){0,3}$/u.test(lines.at(-1) ?? ""))) {
    lines.splice(signature);
  }
  const question = lines.join("\n");
  return gafferBookedKitQuestion(question) ? question : content;
}

export function existingRentalEquipmentTarget(messages: { role?: string; author?: string; content?: unknown }[]) {
  const recent = messages.slice(-12);
  const lastOwner = recent.findLastIndex(message => message.role === "owner" || message.author === "owner");
  const turns = recent.slice(lastOwner + 1).filter(message => message.role === "user")
    .map(message => typeof message.content === "string" ? message.content.trim().slice(0, 1000) : "");
  const separateRental = /\b(?:book separately|separate (?:rental|booking|hire|order)|(?:new|another) (?:rental|booking|hire|order) (?:instead|separately)|(?:want|need|quote|book)\s+(?:a\s+)?new (?:rental|booking|hire|order))\b/i;
  const addition = /\b(?:add|include|put)\s+([^.!?;]{1,140}?)\s+(?:to|into|onto|on|in|for)\s+((?:(?:my|our|this|the)\s+(?:[\p{L}\p{N}-]+\s+){0,6}(?:booking|rental|reservation|order)\b)(?:\s+(?:dbc-[a-z0-9]+))?|dbc-[a-z0-9]+\b)/iu;
  const followUp = /^(?:(?:yes|sure|just|only|actually|make it)\s+)?(?:(?:one|two|three|four|five|\d+)(?:\s+(?:please|units?|of those|of them))?|(?:pick\s*up|pickup|return|drop[ -]?off|collect(?:ion)?)\b.{0,80}\d.*|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}[ /-]\d{1,2}(?:[ /-]\d{2,4})?.*)\s*[.!?]*$/i;
  for (const turn of turns.reverse()) {
    if (separateRental.test(turn)) return null;
    const match = addition.exec(turn);
    if (match) {
      if (/\b(?:delivery|collection|pick[ -]?up|return|insurance|verification|deposit|credit|reminders?|(?:more )?(?:hours?|days?|weeks?|months?))\b/i.test(match[1])) return null;
      return match[2];
    }
    if (!followUp.test(turn)) return null;
  }
  return null;
}

function isBookingContextFollowUp(content: string): boolean {
  return gafferBookedKitQuestion(content) === "follow-up"
    || contextualBookingFollowUpPattern.test(content)
    || bookingDetailFollowUpPattern.test(content)
    || bookingDetailFragmentPattern.test(content)
    || bookingItemsFragmentPattern.test(content)
    || bookingItemsQuestionPattern.test(content)
    || bookingItemCountFollowUpPattern.test(content)
    || bookingAboutDetailPattern.test(content)
    || handoverContactFollowUpPattern.test(content)
    || handoverContactQuestionPattern.test(content)
    || bookingPriceFollowUpPattern.test(content)
    || bookingPaymentFollowUpPattern.test(content)
    || bookingFinancialFollowUpPattern.test(content)
    || bookingCancellationFollowUpPattern.test(content)
    || bookingVerificationFollowUpPattern.test(content)
    || verificationReplacementFollowUpPattern.test(content)
    || bookingActionFollowUpPattern.test(content)
    || bookingDurationFollowUpPattern.test(content)
    || lateFeeFollowUpPattern.test(content)
    || moneyBackFollowUpPattern.test(content)
    || bookingEquipmentChangeFollowUpPattern.test(content)
    || handoverTimeChangeFollowUpPattern.test(content)
    || handoverClockChangeFollowUpPattern.test(content)
    || handoverDateChangeFollowUpPattern.test(content)
    || deliveryPreferenceFollowUpPattern.test(content)
    || bookingChangeFollowUpPattern.test(content);
}

function assistantChangedBookingSubject(thread: unknown[], latestUserIndex: number, content: string): boolean {
  if (isNamedItemHandover(content) || isNamedItemPaymentQuestion(content)) return false;
  if (!isBookingContextFollowUp(content) || /\b(?:my|our|this|the)\s+(?:booking|rental|reservation|order|hire)\b/i.test(content)) return false;
  const previous = thread[latestUserIndex - 1];
  if (!previous || typeof previous !== "object" || (previous as { role?: unknown }).role !== "assistant") return false;
  const reply = safeText((previous as { content?: unknown }).content, 600);
  const sentences = reply.split(/[!?]+|(?<!\d)\.|\.(?!\d)/).map(part => part.trim()).filter(Boolean);
  const subject = sentences.at(-1) ?? "";
  const rentalHandoverSubject = /\byour\s+(?:[\w-]+\s+){0,5}(?:camera|lens|lenses|kit|gear|items?)\b.{0,60}\b(?:due back|due for return|return(?:ed|ing)?|collect(?:ed|ion)?|pick(?:ed)? up|pickup|drop(?:ped)? off)\b/i.test(subject);
  if (rentalHandoverSubject && !/\b(?:recommend\w*|alternative\w*|another option|instead|upgrade\w*|different (?:camera|lens|kit|item|gear))\b/i.test(reply)) return false;
  const rentalDetailSubject = /^(?:your\s+|the\s+)?(?:pickup|collection|return|drop[ -]?off|delivery)\s+(?:is|will be|was|takes place)\b/i.test(subject);
  if (rentalDetailSubject && !/\b(?:recommend\w*|alternative\w*|another option|instead|upgrade\w*|different (?:camera|lens|kit|item|gear))\b/i.test(reply)) return false;
  const rentalSubjectPattern = /\b(?:booking|rental|reservation|order)\b|\b(?:your|the|this|that|my|our)\s+(?:current\s+)?hire\b(?!\s+(?:options?|choices?|rates?|prices|deals?|packages?|equipment|gear|products?)\b)/i;
  const explicitRental = rentalSubjectPattern.test(subject);
  const rentalSentence = sentences.findLastIndex(sentence => rentalSubjectPattern.test(sentence));
  const laterSubject = rentalSentence >= 0 && sentences.slice(rentalSentence + 1).some(sentence => !/^(?:(?:your|the)\s+(?:payment|verification)\s+(?:is|was|has been)\s+(?:successful|approved|confirmed|complete|completed|pending|in progress|declined|unsuccessful)|(?:please\s+)?let me know(?: if you need (?:anything else|any (?:further )?help))?|happy to help|glad to help|anything else|i can (?:help|check)(?: with that| for you)?)$/i.test(sentence));
  const mixedSubject = explicitRental && /(?:,|;|\b(?:and|but|while)\b).{0,80}\b(?:costs?|priced?|available|hire|rent|book)\b/i.test(subject);
  return laterSubject || mixedSubject || /\b(?:recommend\w*|alternative\w*|another option|instead|upgrade\w*|different (?:camera|lens|kit|item|gear))\b/i.test(reply)
    || (!explicitRental && (/\b(?:camera|lens|lenses|gear|kit)\b/i.test(subject) || requestedModelCodes(subject).length > 0));
}

function explicitPersonalHandoverQuestion(content: string): boolean {
  return isBookingIntentText(content) && (/\b(?:my|our)\s+(?:pickup|collection|return|drop[ -]?off)\b/i.test(content)
    || /\b(?:return|bring|drop)\b.{0,45}\b(?:my|our)\s+(?:gear|kit|equipment|items?|camera|lens|lenses)\b/i.test(content));
}

function explicitPersonalBookingDetail(content: string): boolean {
  return /\b(?:my|our)\s+(?:payment|invoice|verification|deposit|refund)\b/i.test(content);
}

const bookingStatusLabels: Record<string, string> = {
  confirmed: "confirmed",
  active: "active",
  returned: "returned",
  pending_verification: "awaiting verification and not confirmed",
  awaiting_review: "under review and not confirmed",
  pending: "pending and not confirmed",
  reserved: "reserved and not confirmed",
  paid: "payment is marked paid; this alone does not confirm the rental",
  cancelled: "cancelled",
  canceled: "cancelled",
  declined: "declined",
};

function safeText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\u0000-\u001f]+/g, " ").trim().slice(0, maxLength);
}

function safeTime(value: unknown): string | null {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

function safeDate(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    try {
      const date = new Date(value).toISOString();
      return /^\d{4}-\d{2}-\d{2}T/.test(date) ? date.slice(0, 10) : null;
    }
    catch { return null; }
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try { return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value ? value : null; }
  catch { return null; }
}

function safeMoney(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const pence = Math.round(value * 100);
  return Number.isSafeInteger(pence) && Math.abs(value * 100 - pence) <= 1e-7 ? pence / 100 : null;
}

export function gafferRecordedRentalAmount(total: unknown, refundableSecurity: unknown): number | null {
  if (typeof total !== "number" || typeof refundableSecurity !== "number" || !Number.isFinite(total) || !Number.isFinite(refundableSecurity) || total < 0 || refundableSecurity < 0) return null;
  const totalPence = Math.round(total * 100), securityPence = Math.round(refundableSecurity * 100);
  if (!Number.isSafeInteger(totalPence) || !Number.isSafeInteger(securityPence) || Math.abs(total * 100 - totalPence) > 1e-7 || Math.abs(refundableSecurity * 100 - securityPence) > 1e-7 || securityPence > totalPence) return null;
  return (totalPence - securityPence) / 100;
}

function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(value);
}

function rentalStatus(value: unknown, approvedForCurrentRental: boolean, verificationLateApprovalBlocked: boolean): string {
  const status = safeText(value, 48).toLowerCase();
  if (status === "pending_payment") return "awaiting payment and not confirmed";
  if (verificationLateApprovalBlocked && status === "active") {
    return "recorded as active, but late verification needs team review; do not assume it is cleared for handover";
  }
  if (verificationLateApprovalBlocked && ["confirmed", "pending_verification"].includes(status)) {
    return "not confirmed because Didit approved after this rental's verification cutoff";
  }
  if (status === "confirmed" && !approvedForCurrentRental) {
    return "not ready for collection because payment or verification evidence is not confirmed";
  }
  if (status === "active" && !approvedForCurrentRental) {
    return "recorded as active, but payment or verification evidence needs checking; do not assume it is cleared for handover";
  }
  return bookingStatusLabels[status] ?? (status ? `recorded as ${status}` : "not available");
}

function verificationStatus(value: unknown, validUntil: unknown, verifiedAt: unknown, checkFacts: ReturnType<typeof gafferVerificationCheckFacts>, approvalProven: boolean, approvedForCurrentRental: boolean): string {
  const status = safeText(value, 48).toLowerCase();
  if (status === "verified") {
    if (verifiedAt != null && (!Number.isSafeInteger(verifiedAt) || Number(verifiedAt) <= 0 || Number(verifiedAt) > Date.now())) return "approval time is invalid; current verification could not be confirmed";
    if (checkFacts?.incomplete) return "aggregate result is marked approved, but required Didit checks are incomplete; not cleared for handover";
    if (!approvalProven) return "marked approved, but provider approval evidence could not be confirmed";
    if (typeof validUntil !== "number" || !Number.isFinite(validUntil)) return approvedForCurrentRental ? "passed for this rental; reusable verification validity could not be confirmed" : "previously passed, but current validity could not be confirmed";
    if (validUntil > Date.now()) return "passed and current";
    return approvedForCurrentRental
      ? "passed for this rental; re-verification is required for future rentals"
      : "previously passed but expired; re-verification is required";
  }
  if (status === "required" || status === "not_started") return "required or not started";
  if (status === "pending" || status === "in_progress") return "in progress";
  if (status === "rejected" || status === "declined" || status === "failed") return "did not pass";
  if (status === "manual_review" || status === "awaiting_review" || status === "review") return "awaiting manual review";
  return status || "not available";
}

export function gafferNeedsRenterBookingContext(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false;
  const thread = messages.slice(-12);
  const latestUserIndex = thread.findLastIndex((message) =>
    !!message && typeof message === "object" && (message as { role?: unknown }).role === "user",
  );
  if (latestUserIndex < 0) return false;
  const latestUserMessage = thread[latestUserIndex] as { content?: unknown };
  const latestContent = safeText(latestUserMessage.content, 600);
  if (/\bdbc-[a-z0-9]+\b/i.test(latestContent)) return true;
  if (handoverClarification(thread, latestUserIndex, latestContent)) return true;
  if (explicitPersonalHandoverQuestion(latestContent)) return true;
  if (explicitPersonalBookingDetail(latestContent) || gafferBookedKitQuestion(latestContent) === "personal") return true;
  if (assistantChangedBookingSubject(thread, latestUserIndex, latestContent)) return false;
  if (isBookingIntentText(latestContent)) return true;
  if (isRentalClarificationAnswer(thread, latestUserIndex, latestContent)) return true;
  if (!isBookingContextFollowUp(latestContent)) return false;

  for (let index = latestUserIndex - 1; index >= 0; index -= 1) {
    const message = thread[index];
    if (!message || typeof message !== "object" || (message as { role?: unknown }).role !== "user") continue;
    const content = safeText((message as { content?: unknown }).content, 600);
    if (!content || acknowledgementPattern.test(content)) continue;
    if (isRentalClarificationAnswer(thread, index, content)) return true;
    if (isBookingIntentText(content) || isBookingContextFollowUp(content)) return true;
    return false;
  }
  return false;
}

export function buildGafferMembershipContext(account: unknown): Record<string, unknown> | null {
  if (!account || typeof account !== "object") return null;
  const record = account as Record<string, unknown>;
  if (typeof record.membershipActive !== "boolean") return null;
  const tierKey = safeText(record.membershipTier, 32).toLowerCase();
  const activeTier = record.membershipActive ? tierByKey(tierKey) : undefined;
  const status = safeText(record.membershipStatus, 40).toLowerCase() || null;
  const encoreLevel = Number.isSafeInteger(record.loyaltyLevel) ? Number(record.loyaltyLevel) : 0;
  const encorePercent = Number.isFinite(record.loyaltyPercent) ? Number(record.loyaltyPercent) : 0;
  const encoreCompleted = Number.isSafeInteger(record.loyaltyCompleted) ? Number(record.loyaltyCompleted) : null;
  const encoreAssigned = record.loyaltyAdminAssigned === true;
  const encore = record.loyaltyEligible === true && encoreLevel >= 1 && encoreLevel <= 3 && encorePercent === loyaltyPercent(encoreLevel)
    ? { level: encoreLevel, percent: encorePercent, assigned: encoreAssigned, completed: encoreCompleted }
    : null;
  return {
    active: record.membershipActive,
    status,
    rentalBenefitsActive: membershipRentalBenefitsActiveNow(record),
    weekendDealsActive: !!activeTier?.weekend && paidSubscriptionRentalBenefitsActiveNow(record),
    encore,
    tier: activeTier ? {
      key: activeTier.key,
      name: activeTier.name,
      monthlyRentalCredit: activeTier.monthlyCredit,
      deliveryDiscountPercent: activeTier.deliveryPct,
      includesMonthlyLondonDelivery: activeTier.key === "studio",
      weekendDeals: activeTier.weekend,
    } : null,
    paidThrough: safeDate(record.membershipPaidThrough),
    trialEnds: safeDate(record.membershipTrialEnd),
    cancelsAtPeriodEnd: typeof record.membershipCancelAtPeriodEnd === "boolean" ? record.membershipCancelAtPeriodEnd : null,
  };
}

export function buildGafferRenterBookingFacts(bookings: unknown): string[] {
  if (!Array.isArray(bookings)) return [];
  const records = bookings
    .filter((booking): booking is RentalRecord => !!booking && typeof booking === "object")
    .slice()
    .sort((left, right) => Number((right as RentalRecord).at ?? 0) - Number((left as RentalRecord).at ?? 0))
    .slice(0, 5);

  return records.map((booking, index) => {
    const validUntil = verificationValidUntil(booking as { idVerifiedAt?: number | null; verifiedAt?: number | null; verificationExpiresAt?: number | null });
    const providerPending = booking.diditProviderPendingRevision != null;
    const checkFacts = providerPending ? null : gafferVerificationCheckFacts(booking.verificationChecks, booking.idVerificationSource);
    const approvedForCurrentRental = renterRentalActionReady(booking) && checkFacts !== null && !checkFacts.incomplete;
    const proven = bookingVerificationProvenance(booking) !== null;
    const pickupIssue = ["confirmed", "pending_verification"].includes(String(booking.status)) && proven ? verificationPickupIssue(booking as any) : null;
    const identityStatus = booking.verificationLateApprovalBlocked === true
      ? "approved after this rental's verification cutoff; not cleared for handover"
      : providerPending ? "the latest verification result is being checked; approval cannot currently be confirmed"
      : pickupIssue !== null && validUntil !== null && validUntil <= Date.now() ? "previously passed but expired; re-verification is required"
      : pickupIssue === "expires" ? "previously passed but expires before pickup; re-verification is required before handover"
      : pickupIssue === "unknown" ? `${validUntil === null ? "previously passed, but current validity could not be confirmed; " : "Didit approval recorded, but "}pickup verification coverage could not be confirmed; check the pickup date and time and approval date before handover`
      : verificationStatus(booking.idVerifyStatus, validUntil, booking.idVerifiedAt ?? booking.verifiedAt, checkFacts, proven, approvedForCurrentRental);
    const status = booking.stockReviewPending === true ? "payment recorded; equipment needs team review and the rental is not confirmed" : rentalStatus(booking.status, approvedForCurrentRental, booking.verificationLateApprovalBlocked === true);
    const recordedLines = Array.isArray(booking.lineItems) ? booking.lineItems : [];
    const lines = recordedLines.filter((line): line is RentalLine => !!line && typeof line === "object").slice(0, 50);
    const items = lines.map((line) => {
      const title = safeText(displayListingTitle(line.title), 120);
      if (!title) return null;
      const quantity = validRentalQuantity(line.qty) ? `${line.qty} × ` : "";
      const lineTotal = safeMoney(line.lineTotal);
      const start = safeDate(line.start);
      const end = safeDate(line.end);
      const datePeriod = start && end ? (end < start ? "rental dates inconsistent; do not guess" : `${start}${end !== start ? ` to ${end}` : ""}`) : start ? `pickup date ${start}; return date not recorded` : end ? `pickup date not recorded; return date ${end}` : null;
      // An omitted line clock inherits the booking clock; an explicit null means
      // the line has no recorded time and must not silently inherit another.
      const pickup = safeTime(line.pickupTime === undefined ? booking.pickupTime : line.pickupTime);
      const due = safeTime(line.returnTime === undefined ? booking.returnTime : line.returnTime);
      const dates = [datePeriod, pickup ? `pickup ${pickup}` : "pickup time not recorded", due ? `due back ${due}` : "return time not recorded"].filter(Boolean).join("; ");
      return `${quantity}${title}${quantity ? "" : " (quantity not recorded; do not guess)"}${lineTotal === null ? "" : ` (listed rental line amount ${formatMoney(lineTotal)})`}${dates ? ` (${dates})` : ""}`;
    }).filter((item): item is string => !!item);
    const incompleteItems = booking.lineItemsComplete === false
      ? " The rental context contains only a partial item list because one or more recorded lines could not be safely represented or the source list exceeded the context limit; do not treat the shown items as the complete rental or infer any missing items."
      : items.length < recordedLines.length
      ? ` Only ${items.length} of ${recordedLines.length} recorded item lines could be included; do not treat this as the complete kit or infer the missing items.`
      : "";
    const identity = ` Verification state: ${identityStatus}.${checkFacts ? ` ${checkFacts.summary}` : ""}`;
    const cancellation = booking.cancellation;
    const cancellationVersion = safeText(cancellation?.termsVersion, 48);
    const cancellationTerms = safeText(cancellation?.termsText, 6000);
    const cancellationPolicy = safeText(cancellation?.policy, 32);
    const cancellationBasis = safeText(cancellation?.timingBasis, 240);
    const cancellationFacts = cancellationVersion && cancellationTerms
      ? ` Signed cancellation terms (${cancellationVersion}): ${cancellationTerms} Current cancellation window check: ${cancellation?.decisionPending ? "a cancellation decision is already pending" : cancellationPolicy || "not assessed"}${cancellationBasis ? ` — ${cancellationBasis}` : ""}.`
      : " The accepted cancellation terms could not be verified for this rental; do not estimate its refund or credit eligibility.";
    const fulfilment = safeText(booking.fulfilment, 24).toLowerCase();
    const deliveryLegs = safeText(booking.deliveryLegs, 24).toLowerCase();
    const recordedDeliveryFee = safeMoney(booking.deliveryFee);
    const deliveryFee = recordedDeliveryFee === null ? "not recorded" : formatMoney(recordedDeliveryFee);
    const deliveryLeg = deliveryLegs === "one_way"
      ? "one way"
      : deliveryLegs === "round_trip"
        ? "delivery and collection"
        : "leg not recorded";
    const deliveryFacts = fulfilment === "delivery"
      ? ` Fulfilment: delivery (${deliveryLeg}); recorded delivery fee ${deliveryFee}. ${gafferDeliveryLegExplanation(deliveryLegs)} The fee record does not prove a payment or refund.`
      : fulfilment === "pickup"
        ? " Fulfilment: in-person pickup; no delivery leg is recorded."
        : "";
    const rentalTotal = gafferRecordedRentalAmount(booking.total, booking.depositAmount);
    const rentalSubtotal = safeMoney(booking.subtotal);
    const discount = safeMoney(booking.discount);
    const appliedCredit = safeMoney(booking.creditApplied);
    const membershipCredit = safeMoney(booking.membershipCreditApplied);
    const pricingParts = [
      rentalSubtotal === null ? null : `listed subtotal ${formatMoney(rentalSubtotal)}`,
      discount === null || discount === 0 ? null : `discounts ${formatMoney(discount)}`,
      fulfilment === "delivery" && deliveryFee !== "not recorded" ? `delivery fee ${deliveryFee}` : null,
      appliedCredit === null || appliedCredit === 0 ? null : `checkout credit applied ${formatMoney(appliedCredit)}${membershipCredit !== null && membershipCredit > 0 && membershipCredit <= appliedCredit ? ` (including ${formatMoney(membershipCredit)} plan credit)` : ""}`,
    ].filter((part): part is string => !!part);
    const priceFacts = rentalTotal === null
      ? " The recorded rental figure excluding refundable security is unavailable; do not estimate the renter's price or payment."
      : ` Recorded booking figure excluding refundable security: ${formatMoney(rentalTotal)}${pricingParts.length ? ` (${pricingParts.join("; ")})` : ""}. This mutable figure may include later rental changes before their credit adjustments; it excludes separate membership charges and does not subtract later refunds. It is not the original checkout total, an outstanding balance, or proof of payment.`;
    const handoverDetails = approvedForCurrentRental && gafferHandoverDisclosureReady(booking) ? booking.handoverDetails : null;
    const handoverPickup = fulfilment === "delivery" ? "delivery address on file" : safeText(handoverDetails?.pickupAddress, 240) || "not listed";
    const handoverReturn = fulfilment === "delivery"
      ? deliveryLegs === "round_trip" ? "collection address on file"
        : deliveryLegs === "one_way" ? safeText(handoverDetails?.returnAddress, 240) || "not listed"
          : "return leg/address not recorded"
      : safeText(handoverDetails?.returnAddress, 240) || "not listed";
    const pickupInstructions = fulfilment === "delivery" ? "" : safeText(handoverDetails?.pickupInstructions, 240);
    const returnInstructions = fulfilment !== "delivery" || deliveryLegs === "one_way" ? safeText(handoverDetails?.returnInstructions, 240) : "";
    const instructions = pickupInstructions && pickupInstructions === returnInstructions
      ? ` Pickup and return instructions: ${pickupInstructions}`
      : (pickupInstructions ? ` Pickup instructions: ${pickupInstructions}` : "") +
        (returnInstructions ? ` Return instructions: ${returnInstructions}` : "");
    const handover = handoverDetails
      ? ` Approved handover details: pickup ${handoverPickup}; return ${handoverReturn}; contact Leo ${safeText(handoverDetails.phone, 32) || "not listed"}.${instructions}`
      : " Exact handover address and Leo's phone remain hidden unless this booking's payment, Didit approval and confirmed status passed the shared handover gate.";
    const lateVerification = booking.verificationLateApprovalBlocked === true
      ? " Verification passed only after this rental's cutoff and is not cleared for handover."
      : "";
    const scheduleNote = !approvedForCurrentRental && !["active", "returned", "cancelled", "no_handover_closed"].includes(String(booking.status))
      ? " These are selected times, not confirmation or permission to collect; payment and verification must be completed and the booking confirmed."
      : "";
    return `Signed-in renter's rental record ${index + 1}: status ${status}.${scheduleNote}${items.length ? ` Items: ${items.join("; ")}.` : " Items are not listed in this record."}${incompleteItems}${deliveryFacts}${priceFacts}${identity}${lateVerification}${cancellationFacts}${handover} Do not infer payment settlement, later refunds, or deposit outcomes from this record.`;
  });
}

export function focusGafferRenterBookings(bookings: unknown, bookingId: unknown): unknown[] {
  if (!Array.isArray(bookings)) return [];
  if (typeof bookingId !== "string" || !bookingId.trim()) return bookings;
  return bookings.filter((booking) =>
    !!booking && typeof booking === "object" && String((booking as { _id?: unknown })._id ?? "") === bookingId,
  ).slice(0, 1);
}

const nonDistinctiveRentalTitleWords = new Set([
  "a", "an", "and", "for", "from", "in", "my", "of", "on", "or", "the", "to", "with",
  "camera", "cameras", "lens", "lenses", "kit", "rental", "rentals", "set", "sets", "item", "items",
  "hire", "package", "bundle", "body", "full", "frame", "mark", "series", "version",
]);

function distinctiveRentalTitleWords(value: unknown): string[] {
  return [...new Set(normalizeEquipmentName(safeText(value, 240)).match(/[a-z0-9]+/g) ?? [])]
    .filter((word) => word.length > 1 && !nonDistinctiveRentalTitleWords.has(word));
}

function namedReturnItemWords(question: string): string[] {
  const item = question.match(/\bbring\s+(?:my|our)\s+([a-z0-9][a-z0-9 -]{1,70}?)\s+back\b/i)?.[1];
  if (!item) return [];
  const words = distinctiveRentalTitleWords(item);
  return words.length >= 2 ? words : [];
}

function isDistinctiveModelCode(word: string): boolean {
  return (/^(?=.*[a-z])(?=.*\d)[a-z0-9]{3,}$/.test(word) || /^[a-z]\d$/.test(word))
    && !/^\d+(?:mm|cm|wh|w|kg|gb|tb|k)$/.test(word)
    && !/^\d+(?:st|nd|rd|th|am|pm)$/.test(word)
    && !/^f\d+$/.test(word);
}

function requestedModelCodes(question: string): string[] {
  return distinctiveRentalTitleWords(question
    .replace(/\bdbc-[a-z0-9]+\b/gi, "")
    .replace(/\b(?:gir\s*0aa|[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2})\b/gi, "")
    .replace(/\b\d+[\s–—-]+(?:minutes?|hours?|days?|nights?|weeks?|months?|years?)\b/gi, " "))
    .filter(isDistinctiveModelCode);
}

function requestedRentalBrands(question: string): string[] {
  return [...new Set([...question.matchAll(/\b(?:(sony|canon|blackmagic|panasonic|nikon|arri|red|dji|sigma|zeiss|aputure|nanlite)\s*(?:or|and|\/)\s*)?(sony|canon|blackmagic|panasonic|nikon|arri|red|dji|sigma|zeiss|aputure|nanlite)\s+(?:[a-z0-9–-]+\s+){0,5}(?:booking|rental|reservation|order)\b/gi)]
    .flatMap((match) => [match[1], match[2]].filter(Boolean).map((brand) => brand.toLowerCase())))];
}

const rentalDatePattern = /\b(?:(\d{4}-\d{2}-\d{2})|(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?|(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?|(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?)\b/gi;

function existingHandoverDate(question: string, index: number): "start" | "end" | null {
  const prefix = question.slice(0, index);
  // A named scheduled handover identifies a rental. A request to pick up or
  // return on a new day is handled separately and carries no such identity.
  const handover = /(?:^\s*|\b(?:with|whose|scheduled|my|our|the|its)\s+)(?:(?:scheduled|original)\s+)?(pick[ -]?up|collection|return|drop[ -]?off)(?:\s+date)?\s+(?:on\s+)?(?:the\s+)?$/i.exec(prefix);
  if (!handover) return null;
  return /^(?:return|drop)/i.test(handover[1]) ? "end" : "start";
}

function rentalDateReferences(question: string): RegExpMatchArray[] {
  return [...question.matchAll(rentalDatePattern)].filter((match) => {
    const index = match.index ?? 0;
    if (!existingHandoverDate(question, index) && isRequestedExtensionDate(question, index)) return false;
    const preceding = question.slice(Math.max(0, index - 30), index);
    return !(match[8] && !match[10] && match[0].includes("-") && Number(match[9]) > 12 && !/\b(?:on|from|dated|date|pickup|return)\s*$/i.test(preceding));
  });
}

function questionMatchesRentalPeriod(question: string, booking: RentalRecord): boolean {
  const lines = Array.isArray(booking.lineItems)
    ? booking.lineItems.filter((line): line is RentalLine => !!line && typeof line === "object")
    : [];
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const rentalDates = rentalDateReferences(question);
  return rentalDates.length > 0 && rentalDates.every((match) => {
    const handover = existingHandoverDate(question, match.index ?? 0);
    return lines.some((line) => {
      const recordedStart = safeDate(line.start);
      const recordedEnd = safeDate(line.end);
      const start = recordedStart ?? recordedEnd;
      const end = recordedEnd ?? recordedStart;
      if (!start || !end || end < start) return false;
      const statedYear = match[4] ?? match[7] ?? match[10];
      if (statedYear && statedYear.length !== 4) return false;
      const years = statedYear ? [Number(statedYear)] : [...new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4)), Number(start.slice(0, 4)) + 1])];
      const month = match[9] ?? String(months.indexOf((match[3] ?? match[5] ?? "").slice(0, 3).toLowerCase()) + 1);
      const day = match[2] ?? match[6] ?? match[8] ?? "";
      const candidates = match[1] ? [safeDate(match[1])] : years.map((year) => safeDate(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`));
      return candidates.some((date) => date !== null && (handover === "start" ? date === recordedStart
        : handover === "end" ? date === recordedEnd : date >= start && date <= end));
    });
  });
}

function isRequestedExtensionDate(question: string, index: number): boolean {
  const prefix = question.slice(Math.max(0, index - 120), index).toLowerCase();
  return /\b(?:until|till|through|extend(?:ed)? to)\s+(?:the\s+)?$/.test(prefix)
    || /\b(?:extend|extending|extended|reschedule|move|change|shift)\b[^.!?;]{0,100}\bto\s+(?:the\s+)?$/.test(prefix)
    || /\b(?:(?:return(?:ing)?|drop(?:ping)? off|pick(?:ing)? up|collect(?:ing)?)(?:\s+(?:it|them|this|the kit|the gear))?|bring(?:ing)?\s+(?:it|them|this|the kit|the gear)\s+back)\s+(?:on|by)\s+(?:the\s+)?$/.test(prefix);
}

function hasRentalDateReference(question: string): boolean {
  return rentalDateReferences(question).length > 0;
}

function matchingRentalReferences(records: RentalRecord[], question: string): RentalRecord[] {
  const normalizedQuestion = safeText(question, 1000).toLowerCase();
  const references = [...new Set(normalizedQuestion.match(/\bdbc-[a-z0-9]+\b/gi) ?? [])];
  const questionWords = new Set(distinctiveRentalTitleWords(normalizedQuestion));
  const modelCodes = requestedModelCodes(normalizedQuestion);
  const namedItemWords = namedReturnItemWords(normalizedQuestion);
  const rentalBrands = requestedRentalBrands(normalizedQuestion);
  const titleCandidates = records.filter((booking) => {
    const lines = Array.isArray(booking.lineItems)
      ? booking.lineItems.filter((line): line is RentalLine => !!line && typeof line === "object")
      : [];
    const bookingTitleWords = new Set(lines.flatMap((line) => distinctiveRentalTitleWords(displayListingTitle(line.title))));
    if (modelCodes.length > 0 && !modelCodes.every((code) => bookingTitleWords.has(code))) return false;
    return lines.some((line) => {
      const titleWords = distinctiveRentalTitleWords(displayListingTitle(line.title));
      if (namedItemWords.length > 0) return namedItemWords.every((word) => titleWords.includes(word));
      const matches = titleWords.filter((word) => questionWords.has(word)).length;
      return (titleWords.length >= 2 && matches >= 2)
        || titleWords.some((word) => isDistinctiveModelCode(word) && questionWords.has(word));
    });
  });
  const dateCandidates = records.filter((booking) => questionMatchesRentalPeriod(normalizedQuestion, booking));
  const brandCandidates = records.filter((booking) => {
    const lines = Array.isArray(booking.lineItems) ? booking.lineItems : [];
    const words = new Set(lines.flatMap((line) => line && typeof line === "object" ? distinctiveRentalTitleWords(displayListingTitle((line as RentalLine).title)) : []));
    return rentalBrands.every((brand) => words.has(brand));
  });
  const referenceCandidates = records.filter((booking) => {
    if (typeof booking._id !== "string" || booking._id.length < 8) return false;
    return references.includes(`dbc-${booking._id.slice(-8).toLowerCase()}`);
  });
  if (references.length === 0 && records.length > 1 && records.some((booking) => booking.lineItemsComplete === false) &&
      (modelCodes.length > 0 || namedItemWords.length > 0 || rentalBrands.length > 0 || hasRentalDateReference(normalizedQuestion) || titleCandidates.length > 0)) return [];
  if (references.length > 0 && (references.length !== 1 || !/^dbc-[a-z0-9]{8}$/.test(references[0]) || referenceCandidates.length !== 1)) return [];
  if (modelCodes.length > 0 && titleCandidates.length === 0) return [];
  if (namedItemWords.length > 0 && titleCandidates.length === 0) return [];
  if (rentalBrands.length > 1 || (rentalBrands.length > 0 && brandCandidates.length === 0)) return [];
  if (hasRentalDateReference(normalizedQuestion) && dateCandidates.length === 0) return [];
  if (references.length > 0) {
    return referenceCandidates.filter((booking) =>
      (titleCandidates.length === 0 || titleCandidates.includes(booking))
      && (rentalBrands.length === 0 || brandCandidates.includes(booking))
      && (!hasRentalDateReference(normalizedQuestion) || dateCandidates.includes(booking)));
  }
  if (rentalBrands.length > 0) {
    return brandCandidates.filter((booking) =>
      (titleCandidates.length === 0 || titleCandidates.includes(booking))
      && (!hasRentalDateReference(normalizedQuestion) || dateCandidates.includes(booking)));
  }
  if (titleCandidates.length > 0 && dateCandidates.length > 0) {
    return titleCandidates.filter((booking) => dateCandidates.includes(booking));
  }
  return [...new Set([...titleCandidates, ...dateCandidates])];
}

function matchingRentalClarification(records: RentalRecord[], answer: string): RentalRecord[] {
  const matches = matchingRentalReferences(records, answer);
  if (matches.length || hasRentalDateReference(answer) || requestedModelCodes(answer).length || /\bdbc-[a-z0-9]+\b/i.test(answer)) return matches;
  if (records.length > 1 && records.some((booking) => booking.lineItemsComplete === false)) return [];
  const category = answer.trim().match(/^(?:the\s+)?(camera|lens)(?:\s+(?:one|rental|booking))?(?:\s+please)?[.!]?$/i)?.[1]?.toLowerCase();
  if (category) return records.filter(booking => Array.isArray(booking.lineItems) && booking.lineItems.some(line => {
    const title = line && typeof line === "object" && typeof (line as RentalLine).title === "string" ? displayListingTitle((line as RentalLine).title) as string : "";
    return category === "camera" ? /\b(?:camera|body)\b/i.test(title) && !/\blen(?:s|ses)\b/i.test(title) : /\blen(?:s|ses)\b/i.test(title);
  }));
  const brand = answer.trim().match(/^(?:the\s+)?(sony|canon|blackmagic|panasonic|nikon|arri|red|dji|sigma|zeiss|aputure|nanlite)(?:\s+(?:one|rental|booking|camera|lens))?(?:\s+please)?[.!]?$/i)?.[1]?.toLowerCase();
  if (!brand) return [];
  return records.filter((booking) => Array.isArray(booking.lineItems) && booking.lineItems.some((line) =>
    !!line && typeof line === "object" && distinctiveRentalTitleWords(displayListingTitle((line as RentalLine).title)).includes(brand),
  ));
}

export function selectGafferCancellationBooking(bookings: unknown, question: unknown): RentalRecord | null {
  if (!Array.isArray(bookings)) return null;
  const records = bookings.filter((booking): booking is RentalRecord => !!booking && typeof booking === "object").slice(0, 50);
  if (records.length === 1) {
    return typeof question === "string" && (hasRentalDateReference(question) || requestedModelCodes(question).length > 0 || namedReturnItemWords(question).length > 0 || requestedRentalBrands(question).length > 0 || /\bdbc-[a-z0-9]+\b/i.test(question)) && matchingRentalReferences(records, question).length === 0
      ? null : records[0];
  }
  if (records.length < 2 || typeof question !== "string") return null;
  const candidateRecords = matchingRentalReferences(records, question);
  return candidateRecords.length === 1 ? candidateRecords[0] : null;
}

export function hasExplicitGafferRentalReference(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return /\bdbc-[a-z0-9]+\b/i.test(value) || requestedModelCodes(value).length > 0 ||
    requestedRentalBrands(value).length > 0 || hasRentalDateReference(value) || namedReturnItemWords(value).length > 0;
}

export function selectGafferRenterBooking(bookings: unknown, messages: unknown): RentalRecord | null {
  if (!Array.isArray(bookings) || !Array.isArray(messages)) return null;
  const thread = messages.slice(-12);
  const latestUserIndex = thread.findLastIndex((message) =>
    !!message && typeof message === "object" && (message as { role?: unknown }).role === "user",
  );
  if (latestUserIndex < 0) return null;
  const latestContent = safeText((thread[latestUserIndex] as { content?: unknown }).content, 600);
  if (!gafferNeedsRenterBookingContext(thread)) return null;
  const records = bookings.filter((booking): booking is RentalRecord => !!booking && typeof booking === "object").slice(0, 50);
  if ((explicitPersonalBookingDetail(latestContent) || gafferBookedKitQuestion(latestContent) === "personal") && assistantChangedBookingSubject(thread, latestUserIndex, latestContent)) {
    return selectGafferRenterBooking(records, [{ role: "user", content: latestContent }]);
  }
  if (explicitPersonalHandoverQuestion(latestContent) && assistantChangedBookingSubject(thread, latestUserIndex, latestContent)) {
    return records.length === 1 ? records[0] : null;
  }
  const clarified = handoverClarification(thread, latestUserIndex, latestContent);
  if (clarified) {
    const selected = selectGafferRenterBooking(records, thread.slice(0, latestUserIndex - 1));
    if (!selected) return null;
    const handoverQuestion = clarified.question;
    const namesRental = /\bdbc-[a-z0-9]+\b/i.test(handoverQuestion) || requestedModelCodes(handoverQuestion).length > 0 ||
      requestedRentalBrands(handoverQuestion).length > 0 || namedReturnItemWords(handoverQuestion).length > 0;
    return !namesRental || matchingRentalReferences(records, handoverQuestion).includes(selected) ? selected : null;
  }
  if (otherRentalPronounPattern.test(latestContent)) {
    const previousRental = selectGafferRenterBooking(bookings, thread.slice(0, latestUserIndex));
    if (!previousRental) return null;
    if (hasRentalDateReference(latestContent) || requestedModelCodes(latestContent).length > 0 || requestedRentalBrands(latestContent).length > 0 || /\bdbc-[a-z0-9]+\b/i.test(latestContent)) {
      const matches = matchingRentalReferences(records, latestContent);
      return matches.length === 1 && matches[0] !== previousRental ? matches[0] : null;
    }
    return records.length === 2 ? records.find((record) => record !== previousRental) ?? null : null;
  }
  if (isRentalClarificationAnswer(thread, latestUserIndex, latestContent)) {
    const matches = matchingRentalClarification(records, latestContent);
    return matches.length === 1 ? matches[0] : null;
  }
  if (differentRentalPattern.test(latestContent)) {
    const matches = matchingRentalReferences(records, latestContent);
    return matches.length === 1 ? matches[0] : null;
  }
  if (isBookingContextFollowUp(latestContent) &&
      !/\bdbc-[a-z0-9]+\b/i.test(latestContent) && requestedModelCodes(latestContent).length === 0 &&
      !hasRentalDateReference(latestContent) && namedReturnItemWords(latestContent).length === 0 && requestedRentalBrands(latestContent).length === 0) {
    const earlier = thread.slice(0, latestUserIndex);
    const latestReply = earlier.at(-1);
    if (latestReply && typeof latestReply === "object" && (latestReply as { role?: unknown }).role === "assistant") {
      const clauses = safeText((latestReply as { content?: unknown }).content, 1000)
        .split(/[.!?;]+|\band\b(?=[^.!?;]{0,100}\b(?:booking|rental|reservation|order)\b)/i);
      const mentioned = new Set<RentalRecord>();
      for (const clause of clauses) {
        if (!/\b(?:booking|rental|reservation|order)\b/i.test(clause)) continue;
        const matches = matchingRentalReferences(records, clause);
        if (requestedModelCodes(clause).length > 0 && matches.length !== 1) return null;
        if (matches.length === 1) mentioned.add(matches[0]);
      }
      if (mentioned.size > 1) return null;
      if (mentioned.size === 1) {
        const previouslySelected = selectGafferRenterBooking(bookings, earlier.slice(0, -1));
        if (previouslySelected && !mentioned.has(previouslySelected)) return null;
      }
    }
    const priorUserIndex = earlier.findLastIndex((message) => !!message && typeof message === "object" &&
      (message as { role?: unknown }).role === "user" && !acknowledgementPattern.test(safeText((message as { content?: unknown }).content, 1000)));
    const priorUser = earlier[priorUserIndex] as { content?: unknown } | undefined;
    const userReferences = [...new Set((safeText(priorUser?.content, 1000).match(/\bdbc-[a-z0-9]+\b/gi) ?? []).map(ref => ref.toLowerCase()))];
    for (const message of earlier.slice(priorUserIndex + 1)) {
      if (!message || typeof message !== "object" || (message as { role?: unknown }).role !== "assistant") continue;
      const assistantText = safeText((message as { content?: unknown }).content, 1000);
      const assistantReferences = [...new Set((assistantText.match(/\bdbc-[a-z0-9]+\b/gi) ?? []).map(ref => ref.toLowerCase()))];
      if (differentRentalPattern.test(assistantText) || assistantReferences.length > 1 ||
          (assistantReferences.length === 1 && userReferences.length === 1 && assistantReferences[0] !== userReferences[0])) return null;
    }
  }
  const directMatch = selectGafferCancellationBooking(bookings, latestContent);
  if (directMatch && (matchingRentalReferences(records, latestContent).length > 0 || isBookingIntentText(latestContent) || !isBookingContextFollowUp(latestContent))) return directMatch;
  if (matchingRentalReferences(records, latestContent).length > 0) return null;
  if (requestedModelCodes(latestContent).length > 0) return null;
  if (namedReturnItemWords(latestContent).length > 0) return null;
  if (requestedRentalBrands(latestContent).length > 0) return null;
  if (/\bdbc-[a-z0-9]+\b/i.test(latestContent)) return null;
  if (hasRentalDateReference(latestContent)) return null;

  for (let index = latestUserIndex - 1; index >= 0; index -= 1) {
    const message = thread[index];
    if (!message || typeof message !== "object" || (message as { role?: unknown }).role !== "user") continue;
    const content = safeText((message as { content?: unknown }).content, 600);
    if (!content || acknowledgementPattern.test(content)) continue;
    if (otherRentalPronounPattern.test(content)) return selectGafferRenterBooking(bookings, thread.slice(0, index + 1));
    if (differentRentalPattern.test(content)) {
      const matches = matchingRentalReferences(records, content);
      return matches.length === 1 ? matches[0] : null;
    }
    if (isRentalClarificationAnswer(thread, index, content)) {
      const matches = matchingRentalClarification(records, content);
      return matches.length === 1 ? matches[0] : null;
    }
    const match = selectGafferCancellationBooking(bookings, content);
    if (match) return match;
    if (isBookingIntentText(content)) return null;
    if (isBookingContextFollowUp(content)) continue;
    return null;
  }
  return null;
}

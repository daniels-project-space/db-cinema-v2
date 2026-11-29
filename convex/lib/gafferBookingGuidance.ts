import { bookingVerificationExpired } from "../../shared/verificationProgress";
import { cancellationEligibilityRecovery as cancellationEligibilityRecoveryShared } from "../../shared/gafferCancellationGuidance";
import { gafferVerificationCheckFacts } from "../../shared/gafferVerificationFacts";
import { hasValidPaidConfirmationTimestamp, renterRentalActionReady } from "../../shared/renterRentalActionGate";
import { isPersonalReturnDueQuestion } from "../../shared/gafferReturnIntent";
import { explicitlyRequestsHuman } from "./gafferHumanIntent";

type BookingStatus = {status:string;idVerifyStatus?:string|null;idVerificationSource?:string|null;verificationChecks?:Record<string,string>|null;verificationExpiresAt?:number|null;documentExpiresAt?:number|null};

type CancellationEligibilityBooking = {
  stage?:string;
  verification?:{status?:string|null;expired?:boolean;lateApprovalBlocked?:boolean};
  cancellation?:{
    policy?:"full_refund"|"store_credit"|"no_refund"|null;
    termsVersion?:string|null;
    termsText?:string|null;
    timingBasis?:string|null;
    decisionPending?:boolean;
  };
};

function requiresNonRoutineHandling(message:string):boolean {
  return explicitlyRequestsHuman(message) || /\b(refund\w*|cancel\w*|disput\w*|chargeback\w*|damage\w*|fraud\w*|threat\w*|injur\w*|abus\w*|harm\w*|suicid\w*|unsafe|safety|safeguard\w*|emergenc\w*|police|ambulance|fire|999|911|call me)\b/i.test(message);
}

export function cancellationEligibilityRecovery(message:string, booking:CancellationEligibilityBooking|null|undefined, accountRentalCount?:number):string|null {
  return cancellationEligibilityRecoveryShared(message, booking, accountRentalCount);
}

export function cancellationTimingFollowUp(messages:{sender?:string;text?:unknown}[], booking:CancellationEligibilityBooking|null|undefined):string|null {
  const conversation = messages.filter(message => message.sender !== 'system');
  if (conversation.length < 3) return null;
  const timing = (value:unknown) => typeof value === 'string' ? value.trim().match(/^(?:(?:and|but)\s+)?(?:(?:what\s+if|what\s+about)\s+)?(tomorrow|later|tonight|next\s+(?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|in\s+\d+\s+(?:hours?|days?|weeks?))\s*[?.!]*$/i)?.[1] : undefined;
  const followUp=conversation.at(-1);
  const selectedTiming=followUp?.sender === 'renter' ? timing(followUp.text) : undefined;
  if (!selectedTiming) return null;
  for (let index=conversation.length-2, steps=0; index>=1 && steps<4; index-=2, steps++) {
    const answer=conversation[index], question=conversation[index-1];
    if (answer.sender !== 'bot' || question.sender !== 'renter' || typeof answer.text !== 'string' || typeof question.text !== 'string') return null;
    if (cancellationEligibilityRecovery(question.text,booking) && /^Based on this rental's recorded /i.test(answer.text)) return cancellationEligibilityRecovery(`What if I cancel ${selectedTiming}?`,booking);
    const previousTiming=timing(question.text);
    if (!previousTiming || answer.text !== cancellationEligibilityRecovery(`What if I cancel ${previousTiming}?`,booking)) return null;
  }
  return null;
}

function duplicatePaymentReport(message: string): boolean {
  return /\b(?:charged|charge|paid|payment|payments|transaction|transactions|debited)\b.{0,35}\b(?:twice|duplicate|duplicated|two times|three times|multiple times)\b|\b(?:twice|duplicate|duplicated|double|triple)\b.{0,35}\b(?:charged|charge|paid|payment|payments|transaction|transactions|debited)\b|\b(?:two|three|2|3)\s+(?:charges|payments|transactions)\b/i.test(message);
}

export function paymentRecovery(message:string, booking:{stage?:string;paymentConfirmationRecorded?:boolean}|null|undefined):string|null {
  const text=message.toLowerCase();
  if (requiresNonRoutineHandling(message)) return null;
  const moneyTaken=/\b(?:i (?:was|have been) charged|charged me|i (?:was|have been) debited|(?:you|they) (?:have )?(?:taken|took) (?:my |the )?money|(?:my |the )?money (?:was|has been|got) taken|(?:my |the )?(?:bank|account|card) (?:was|has been|got) (?:charged|debited))\b/.test(text);
  const duplicate=duplicatePaymentReport(text) || (moneyTaken && /\b(?:twice|duplicate|duplicated|two times|three times|multiple times)\b/.test(text));
  const failedBooking=/\b(?:checkout|booking|payment|order|rental)\b.{0,45}\b(?:failed|error|stuck|not (?:working|confirmed)|isn.t confirmed|wasn.t confirmed|(?:didn.t|did not) (?:work|confirm|go through))\b|\b(?:failed|error|stuck|not confirmed)\b.{0,45}\b(?:checkout|booking|payment|order|rental)\b/.test(text);
  const checkout=failedBooking && (moneyTaken || /\b(?:charged|charge|paid|payment|bank)\b/.test(text));
  if((!duplicate && !checkout) || !booking?.stage)return null;
  const status=booking.paymentConfirmationRecorded===true?"The website has a payment confirmation on file for this rental, but that does not identify or reconcile each bank entry. ":booking.stage==="pending_payment"?"The website has not yet confirmed payment for this rental. ":"";
  return `${status}I can't establish here whether a bank charge settled or was duplicated. Please don't pay again if your bank shows a charge. Check whether the charges are pending or completed in your banking app, and tell me what you see. Don't post card or bank details in chat.`;
}

export function paymentFollowUpRecovery(messages: { sender?: string; text?: unknown }[], booking: { stage?: string; paymentConfirmationRecorded?: boolean } | null | undefined): string | null {
  const latestHuman = messages.findLastIndex(message => message.sender === "renter" || message.sender === "owner");
  if (latestHuman < 0 || messages[latestHuman].sender !== "renter") return null;
  const conversation = messages.slice(0, latestHuman + 1).filter(message => message.sender !== "system");
  const latest = conversation.at(-1);
  if (!booking?.stage || latest?.sender !== "renter") return null;
  let duplicateContext = false;
  for (let index = conversation.length - 2, steps = 0; index >= 1 && steps < 3; index -= 2, steps++) {
    const previous = conversation[index], prior = conversation[index - 1];
    if (previous.sender !== "bot" || prior.sender !== "renter") break;
    if (/check whether the charges are pending or completed in your banking app, and tell me what you see\./i.test(String(previous.text ?? "")) && paymentRecovery(String(prior.text ?? ""), booking)) {
      duplicateContext = duplicatePaymentReport(String(prior.text ?? ""));
      break;
    }
  }
  const mixedStatus = (value: unknown) => duplicateContext && /^one\s+(?:is\s+)?(?:pending|completed)\s+and\s+(?:the\s+other|one)\s+(?:is\s+)?(?:pending|completed)[.!]?$/i.test(String(value ?? "").trim()) && /\bpending\b/i.test(String(value)) && /\bcompleted\b/i.test(String(value));
  const statusAnswer = (value: unknown) => {
    const text = String(value ?? "").replace(/[’‘]/g, "'").trim();
    const normalized = mixedStatus(text) ? "pending" : duplicateContext ? text.replace(/^both\s+(?:charges?\s+|payments?\s+)?are\s+/i, "they are ") : text;
    return normalized.match(/^(?:(?:it(?:'s| is)|they(?:'re| are)|the (?:charge|payment|charges|payments) (?:is|are))\s+)?(?:(?:still|now)\s+)?(pending|completed)(?:\s+(?:in my (?:bank|banking app)|on my (?:bank|card)))?[.!]?$/i);
  };
  const match = statusAnswer(latest.text);
  if (!match) return null;
  let paymentContext = false;
  for (let index = conversation.length - 2, steps = 0; index >= 1 && steps < 3; index -= 2, steps++) {
    const previous = conversation[index], prior = conversation[index - 1];
    if (previous.sender !== "bot" || prior.sender !== "renter") break;
    const text = String(previous.text ?? "");
    if (/check whether the charges are pending or completed in your banking app, and tell me what you see\./i.test(text) && paymentRecovery(String(prior.text ?? ""), booking)) { paymentContext = true; break; }
    if (!/^(?:A pending bank entry can still change; it doesn't prove the payment settled\.|A completed entry in your bank doesn't by itself confirm the website received the payment\.)/i.test(text) || !/Please don't pay again while a charge is visible\./i.test(text) || !statusAnswer(prior.text)) break;
  }
  if (!paymentContext) return null;
  const status = mixedStatus(latest.text) ? "A pending bank entry can still change; it doesn't prove the payment settled. A completed entry in your bank doesn't by itself confirm the website received the payment." : match[1].toLowerCase() === "pending" ? "A pending bank entry can still change; it doesn't prove the payment settled." : "A completed entry in your bank doesn't by itself confirm the website received the payment.";
  const bookingStatus = booking.paymentConfirmationRecorded === true ? " The website has a payment confirmation on file for this rental, but that does not identify or reconcile each bank entry." : booking.stage === "pending_payment" ? " The website has not confirmed payment for this rental." : "";
  return `${status}${bookingStatus} Please don't pay again while a charge is visible. I can't verify the bank transaction here; the team can check it. Please don't send card or bank details in chat.`;
}

export function recordedReturnForStatusQuestion(message:string, booking:{stage?:string;items?:unknown;lineItemsComplete?:boolean}|null|undefined):string|null {
  if (!isPersonalReturnDueQuestion(message) && !/\b(?:when|what time|what date|by when)\b.{0,80}\b(?:return|bring back|drop off|due back|bring\b.{1,60}\bback)\b|\b(?:return|bring back|drop off)\b.{0,60}\b(?:when|what time|what date)\b/i.test(message)) return null;
  if (booking?.stage === 'cancelled' || booking?.stage === 'returned') return `This rental is recorded as ${booking.stage === 'returned' ? 'returned' : 'cancelled'}, so its old return deadline is not an upcoming return. Ask the team if you need its historical details.`;
  if (!Array.isArray(booking?.items) || booking.items.length === 0 || booking.items.length > 50) return "I can't confirm the scheduled return details from this rental yet.";
  const lines = booking.items.map((item:unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const line = item as {title?:unknown;end?:unknown;returnTime?:unknown};
    const title = typeof line.title === 'string' ? line.title.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160) : '';
    const date = typeof line.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(line.end) && !Number.isNaN(Date.parse(`${line.end}T00:00:00Z`)) && new Date(`${line.end}T00:00:00Z`).toISOString().startsWith(line.end) ? line.end : null;
    const time = typeof line.returnTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.returnTime) ? line.returnTime : null;
    if (!title) return null;
    return `${title}: ${date ?? 'return date not recorded'}${time ? ` at ${time} London time` : '; return time not recorded'}`;
  });
  const validLines = lines.filter((line):line is string => line !== null);
  if (!validLines.length) return "I can't confirm the scheduled return details from this rental yet.";
  return `Recorded scheduled return details (not confirmation that the rental can proceed):\n${validLines.map(line => `• ${line}`).join('\n')}${booking.lineItemsComplete !== true || validLines.length !== lines.length ? '\nThe item list is incomplete, so I cannot confirm the remaining return details.' : ''}`;
}

export function recordedPickupForStatusQuestion(message:string, booking:{stage?:string;items?:unknown;lineItemsComplete?:boolean;fulfilment?:unknown}|null|undefined):string|null {
  if (/\b(?:when|what time|what date)\b.{0,35}\b(?:will|do|can|would)\s+you\s+(?:pick\s*up|collect)\b/i.test(message)) return null;
  if (!/\b(?:when|what time|what date)\b.{0,80}\b(?:pick\s*up|pickup)\b|\b(?:when|what time|what date)\b.{0,40}\b(?:i|we)\s+(?:can\s+|should\s+)?collect\b|\b(?:pickup|pick\s*up)\b.{0,60}\b(?:when|what time|what date)\b/i.test(message)) return null;
  if (booking?.stage === 'cancelled' || booking?.stage === 'returned') return `This rental is recorded as ${booking.stage === 'returned' ? 'returned' : 'cancelled'}, so there is no upcoming pickup for it.`;
  if (booking?.fulfilment === "delivery") return "This rental is recorded as delivery, not customer pickup. I can’t confirm a customer pickup time.";
  if (booking?.fulfilment !== "pickup") return "I can’t confirm a customer pickup time because the fulfilment method is not recorded.";
  if (!Array.isArray(booking?.items) || booking.items.length === 0 || booking.items.length > 50) return "I can't confirm the scheduled pickup details from this rental yet.";
  const lines = booking.items.map((item:unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const line = item as {title?:unknown;start?:unknown;pickupTime?:unknown};
    const title = typeof line.title === 'string' ? line.title.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160) : '';
    const date = typeof line.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(line.start) && !Number.isNaN(Date.parse(`${line.start}T00:00:00Z`)) && new Date(`${line.start}T00:00:00Z`).toISOString().startsWith(line.start) ? line.start : null;
    const time = typeof line.pickupTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.pickupTime) ? line.pickupTime : null;
    if (!title) return null;
    return `${title}: ${date ?? 'pickup date not recorded'}${time ? ` at ${time} London time` : '; pickup time not recorded'}`;
  });
  const validLines = lines.filter((line):line is string => line !== null);
  if (!validLines.length) return "I can't confirm the scheduled pickup details from this rental yet.";
  return `Recorded scheduled pickup details (not confirmation that the rental can proceed):\n${validLines.map(line => `• ${line}`).join('\n')}${booking.lineItemsComplete !== true || validLines.length !== lines.length ? '\nThe item list is incomplete, so I cannot confirm the remaining pickup details.' : ''}`;
}

export function recordedCourierCollection(message:string, booking:{stage?:string;items?:unknown;lineItemsComplete?:boolean;fulfilment?:unknown;delivery?:{legs?:unknown}|null}|null|undefined):string|null {
  if (requiresNonRoutineHandling(message)) return null;
  if (!/\b(?:when|what time|what date)\b.{0,40}\b(?:will|do|can|would)\s+you\s+(?:pick\s*up|collect)\s+(?:(?:my|our|the)\s+)?(?:it|them|gear|kit|equipment|items?|camera|cameras|lens|lenses)\b/i.test(message)) return null;
  if (booking?.stage === 'cancelled' || booking?.stage === 'returned') return `This rental is recorded as ${booking.stage === 'returned' ? 'returned' : 'cancelled'}. I can’t confirm a new courier collection from its old delivery details; please ask the team if you need help.`;
  if (booking?.fulfilment !== 'delivery') return 'I can’t confirm a courier collection for this rental. Please check the return arrangement with the team.';
  if (booking.delivery?.legs === 'one_way') return 'Return collection is not included in the recorded one-way delivery option. Please return the equipment as arranged; a change requires team approval.';
  if (booking.delivery?.legs !== 'round_trip') return 'I can’t confirm whether courier collection is included because the delivery option is not recorded.';
  const details=recordedReturnForStatusQuestion('When is my return?',booking);
  return `Return collection is included in the recorded delivery option. These are the rental’s scheduled return deadlines, not a confirmed courier arrival window:\n${details}`;
}

export function recordedDeliveryTiming(message:string, booking:{stage?:string;items?:unknown;lineItemsComplete?:boolean;fulfilment?:unknown}|null|undefined):string|null {
  if (requiresNonRoutineHandling(message)) return null;
  if (!/^(?:and\s+)?(?:when|what time|what date)\s+(?:(?:will|does|is)\s+)?(?:(?:my|our|the)\s+)?(?:delivery|courier|(?:gear|kit|equipment|camera)\s+(?:be\s+)delivered)(?:\s+(?:arrive|arriving|coming|due|scheduled|expected|delivered))?\s*[?.!]*$/i.test(message.trim())) return null;
  if (booking?.stage === 'cancelled' || booking?.stage === 'returned') return `This rental is recorded as ${booking.stage === 'returned' ? 'returned' : 'cancelled'}, so its old delivery details are not an upcoming delivery.`;
  if (booking?.fulfilment !== 'delivery') return booking?.fulfilment === 'pickup' ? 'This rental is recorded as customer pickup, not delivery. A change requires team approval.' : 'I can’t confirm delivery for this rental because the fulfilment method is not recorded.';
  const details = recordedPickupForStatusQuestion('When is my pickup?', {...booking, fulfilment:'pickup'});
  return `These are the recorded rental start details, not a confirmed courier arrival window:\n${details?.replace('Recorded scheduled pickup details (not confirmation that the rental can proceed):', 'Recorded rental start details (not confirmation that the rental can proceed):')}`;
}

export function addRequestedHandoverDetails(recovery:string, message:string, booking:{stage?:string;items?:unknown;lineItemsComplete?:boolean;fulfilment?:unknown;delivery?:{legs?:unknown}|null}|null|undefined):string {
  const deliveryQuestions = !requiresNonRoutineHandling(message) && !/\b(?:if|unless|suppose|imagine|would)\b/i.test(message)
    ? message.split(/[?.!;\n]+|\s+and\s+(?=(?:when|what time|what date)\b)/i).map(clause => recordedDeliveryTiming(clause.trim(), booking))
    : [];
  const details = [...new Set([recordedPickupForStatusQuestion(message, booking), recordedReturnForStatusQuestion(message, booking), recordedCourierCollection(message, booking), ...deliveryQuestions].filter((value):value is string => value !== null))];
  return [recovery, ...details].join("\n\n");
}

export function combineBookingRecoveryAnswers(...answers:(string|null|undefined)[]):string|null {
  const unique = [...new Set(answers.filter((answer):answer is string => typeof answer === 'string' && answer.length > 0))];
  return unique.length ? unique.join('\n\n') : null;
}

export function gafferBookingStatus(booking: BookingStatus): string {
  if (booking.status === "pending_payment") return "Payment has not yet been confirmed; do not assume it failed or ask the renter to pay again if they see a charge.";
  if (booking.status === "active" && !renterRentalActionReady(booking)) return "The rental is recorded as active, but its payment or verification evidence needs checking; do not assume it is cleared for handover.";
  if (booking.status === "confirmed") {
    if (!hasValidPaidConfirmationTimestamp(booking)) return "The rental is not confirmed for handover; payment confirmation could not be established. Do not pay again if your bank shows a charge.";
    if (booking.idVerifyStatus !== "verified") return "Payment recorded; identity and address verification is not yet approved for handover.";
    if (bookingVerificationExpired(booking)) return "Payment recorded; the previous verification has expired and needs renewal before handover.";
    if (gafferVerificationCheckFacts(booking.verificationChecks, booking.idVerificationSource)?.incomplete)
      return "Payment recorded; required Didit document checks are not all approved, so the rental is not cleared for handover.";
    if (!renterRentalActionReady(booking)) return "The rental is not confirmed for handover; its payment or verification evidence could not be confirmed.";
  }
  return ({confirmed:"confirmed",active:"out now (rental in progress)",returned:"completed and returned",cancelled:"cancelled"} as Record<string,string>)[booking.status] ?? booking.status;
}

export function bookingRecovery(message:string, booking:{stage?:string;handoverReady?:boolean;paymentConfirmationRecorded?:boolean;verification?:{status?:string|null;expired?:boolean;lateApprovalBlocked?:boolean;providerPending?:boolean;source?:string|null;checks?:Record<string,string>|null}}|null|undefined):string|null {
  const text=message.toLowerCase();
  if (!/\b(?:booking|rental|reservation|order|hire)\b.{0,35}\b(?:confirm(?:ed|ation)?|status)\b|\b(?:confirm(?:ed|ation)?|status)\b.{0,35}\b(?:booking|rental|reservation|order|hire)\b|\b(?:my|our|the|this)\s+(?:booking|rental|reservation|order|hire)\b.{0,40}\b(?:pending|awaiting (?:verification|review)|stuck (?:in|under) review)\b/.test(text)) return null;
  if (requiresNonRoutineHandling(message)) return null;
  if (booking?.stage === "active") return booking.paymentConfirmationRecorded === true
    ? "The website records this rental as active and has a payment confirmation on file. This status does not by itself establish a current balance."
    : "The website records this rental as active, but I can’t confirm payment from the available record. Please don’t pay again if your bank shows a charge.";
  if (booking?.stage === "pending_payment") return booking.paymentConfirmationRecorded === true
    ? "The website has a payment confirmation on file, but this booking is still marked pending and is not confirmed. Please don't pay again; the team needs to check the conflicting status."
    : "The website has not yet confirmed payment for this rental. If your bank shows a charge, please don't pay again. Otherwise, if Retry secure checkout is still visible, you can use it without changing the submitted details.";
  if (booking?.stage === "pending_verification" && booking.verification?.lateApprovalBlocked) return "This rental's verification cutoff has passed, and the rental is not confirmed. The team can check whether this specific rental can still proceed. This does not affect future rentals.";
  if (["pending_verification", "confirmed"].includes(booking?.stage ?? "") && booking?.verification?.providerPending) return "The latest verification result is being checked, so I can’t confirm this rental is ready for handover yet. Please don’t pay again if your bank shows a charge; we’ll update you here.";
  if (booking?.stage === "pending_verification") {
    const payment = booking.paymentConfirmationRecorded === true
      ? "Your payment is recorded, but this rental is not confirmed for handover. "
      : "I can't confirm payment for this rental yet, and it is not confirmed for handover. Please don't pay again if your bank shows a charge. ";
    if (booking.verification?.status === "verified" && !booking.verification.expired) {
      const checks = gafferVerificationCheckFacts(booking.verification.checks, booking.verification.source);
      if (checks?.incomplete) return `${payment}The overall result is marked approved, but ${checks.summary} The team needs to check the conflicting results; I can't confirm another upload is available.`;
      return `${payment}Verification is marked approved, but the rental still needs its confirmation checked.`;
    }
    if (booking.verification?.status === "manual_review") return `${payment}Your verification is under review. Please wait for the outcome here.`;
    if (booking.verification?.status === "rejected") return `${payment}Verification was not approved. Open verification in this rental and tell me what it shows. Don't send identity documents in chat.`;
    return `${payment}Verification still needs attention before collection. Please open verification in this rental and follow the prompts. Don't send identity documents in chat.`;
  }
  if (booking?.stage !== "confirmed" || !booking.verification) return null;
  if (booking.paymentConfirmationRecorded !== true) return "I can't confirm payment for this rental yet, so I can't confirm it is ready for handover. Please don't pay again if your bank shows a charge.";
  const checkFacts = gafferVerificationCheckFacts(booking.verification.checks, booking.verification.source);
  if (checkFacts?.incomplete && booking.verification.status === "verified" && !booking.verification.expired)
    return `The overall result is marked approved, but ${checkFacts.summary} This rental is not cleared for handover yet. The team needs to check the conflicting results; I can't confirm another upload is available.`;
  if (booking.verification.status === "verified" && !booking.verification.expired) return booking.handoverReady !== true ? "I can't confirm this rental is ready for handover yet. I'll help check its payment and verification status; please don't pay again if your bank shows a charge." : null;
  if (booking.verification.status === "manual_review") return "Your payment is recorded, and your verification is under review. Please wait for the review outcome here; we can't say the rental is ready for collection yet.";
  if (booking.verification.status === "rejected") return "Your payment is recorded, but verification was not approved. Open verification in this rental and tell me what it shows. Don't send identity documents in chat.";
  return "Your payment is recorded, but verification still needs attention before collection. Please open verification and uploads in this rental and follow the prompts. Don't send identity documents in chat.";
}

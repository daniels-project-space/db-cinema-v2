import { gafferVerificationCheckFacts } from "./gafferVerificationFacts";
import { explicitlyRequestsHuman, requiresUrgentHumanReview } from "../convex/lib/gafferHumanIntent";

type Verification = { status?: string | null; expired?: boolean; pickupIssue?: "unknown" | "expires" | null; lateApprovalBlocked?: boolean; windowClosed?: boolean; providerPending?: boolean; approvalProven?: boolean; source?: string | null; checks?: Record<string, string> | null; reason?: string | null; retryAvailable?: boolean } | null | undefined;

export function gafferVerificationNeedsRenewal(verification: Verification): boolean {
  return verification?.status === "verified" && verification.approvalProven === true &&
    (verification.expired === true || verification.pickupIssue === "expires") &&
    !verification.lateApprovalBlocked && !verification.windowClosed && !verification.providerPending &&
    !gafferVerificationCheckFacts(verification.checks, verification.source)?.incomplete;
}

const verificationLinkProblem = /\b(?:link|session)\b[^.!?\n]{0,80}\b(?:expired|timed out|no longer valid|invalid)\b|\b(?:expired|timed out|no longer valid|invalid)\b[^.!?\n]{0,80}\b(?:link|session)\b/;
// Providers label capture screens “front of your ID” without naming Didit.
const verificationCaptureTopic = /\b(?:front|back|reverse)\s+of\s+(?:(?:my|your|our|the|an?|their)\s+)?(?:id|identity (?:card|document)|passport|driv(?:ing|er['’]?s) licen[cs]e)\b/i;

export function expiredVerificationLinkRequest(message: string) {
  const text = message.toLowerCase().replace(/[’‘]/g, "'");
  const hasVerification = /\b(?:didit|verif(?:y|ied|ication)|identity check|proof of address)\b/.test(text);
  const expiredLink = verificationLinkProblem.test(text);
  return hasVerification && expiredLink && !explicitlyRequestsHuman(text) && !requiresUrgentHumanReview(text) &&
    !/\b(?:refund\w*|cancel\w*|disput\w*|chargeback\w*|fraud\w*|threat\w*|injur\w*|abus\w*|harm\w*|suicid\w*|unsafe|safety|safeguard\w*|call me)\b/.test(text);
}

export function verificationFollowUpMessage(messages: readonly { role: string; content: string; author?: string }[]): string {
  const lastOwner = messages.findLastIndex(message => message && (message.role === "owner" || message.author === "owner"));
  const turns = messages.slice(lastOwner + 1)
    .filter(message => message && (message.role === "user" || message.role === "assistant"))
    .map(message => ({ ...message, content: typeof message.content === "string" ? message.content : "" }));
  const latest = turns.at(-1);
  if (!latest || latest.role !== "user") return "";
  const text = latest.content.trim().replace(/[’‘]/g, "'");
  const previousAnswer = turns.at(-2);
  const previousQuestion = turns.at(-3);
  if (verificationLinkProblem.test(text.toLowerCase()) && !/\b(?:payment|checkout|refund|delivery|invoice|sign[- ]?in|password)\b/i.test(text) &&
      !explicitlyRequestsHuman(text) && !requiresUrgentHumanReview(text) &&
      previousAnswer?.role === "assistant" && /^Open verification from your rental to check its current status and restart there if prompted\./.test(previousAnswer.content) &&
      previousQuestion?.role === "user" && expiredVerificationLinkRequest(previousQuestion.content)) {
    return `${previousQuestion.content}\n${text}`;
  }
  if (!/\b(?:still|again|it|that|same)\b/i.test(text) || !/\b(?:stuck|missing|button|crash(?:es|ed|ing)?|freez(?:e|es|ing)|frozen|not working|not showing|isn't showing|is not showing|isn't working|doesn't work|does not work|can't|cannot|cant|won't|wont)\b/i.test(text) || /\b(?:camera|lens|equipment|gear|delivery|shipping|billing|collection|pickup|payment|checkout|booking|rental|refund|cancel|map)\b/i.test(text) || /\baddress\b/i.test(text) && !/\b(?:address\s+(?:page|document|upload|verification)|proof\s+of\s+address)\b/i.test(text)) return text;
  const topic = (value: string) => /\b(?:didit|verif(?:y|ied|ication)|identity|selfie|proof of address|(?:my|our)\s+id|id (?:upload|capture|photo|document))\b/i.test(value) || verificationCaptureTopic.test(value);
  const captureGuidance = /\b(?:capture|scan|upload|continue)\b.{0,50}\b(?:button|screen|page|prompt)\b|\b(?:button|screen|page|prompt)\b.{0,50}\b(?:capture|scan|upload|continue)\b/i;
  const otherTopic = /\b(?:camera|lens|equipment|gear|delivery|payment|checkout|booking|rental|refund|cancel|map)\b/i;
  for (let index = turns.length - 2, steps = 0; index >= 1 && steps < 3; index -= 2, steps++) {
    const answer = turns[index], prior = turns[index - 1];
    if (prior.role !== "user" || answer.role !== "assistant") break;
    const finalSentence = answer.content.split(/[.!?]+/).map(part => part.trim()).filter(Boolean).at(-1) ?? "";
    if (otherTopic.test(finalSentence) && !topic(finalSentence)) break;
    if (!(topic(answer.content) || captureGuidance.test(answer.content) && !otherTopic.test(answer.content))) break;
    if (topic(prior.content)) return `${prior.content}\n${text}`;
    if (!/\b(?:still|again|it|that|same)\b/i.test(prior.content) || !/\b(?:stuck|missing|button|crash(?:es|ed|ing)?|freez(?:e|es|ing)|frozen|not working|not showing|isn['’]t showing|is not showing|isn['’]t working|doesn['’]t work|does not work|can['’]t|cannot|cant|won['’]t|wont)\b/i.test(prior.content) || otherTopic.test(prior.content)) break;
  }
  return text;
}

export function verificationRecovery(message: string, verification: Verification): string | null {
  const text = message.toLowerCase().replace(/[’‘]/g, "'");
  if (!/\b(didit|verif(?:y|ied|ication)|identity|selfie|proof of address|(?:my|our)\s+id|id (?:upload|capture|photo|document))\b/.test(text) && !verificationCaptureTopic.test(text)) return null;
  const cameraProblem = /\bcamera\b/.test(text) && /\b(?:permission|access|blocked|denied|not allowed|black screen|black|cannot|can't|cant|unable|not working|isn't working|doesn't work)\b/.test(text);
  const pageCrash = /\b(?:crash(?:es|ed|ing)?|freez(?:e|es|ing)|frozen)\b/.test(text);
  const expiredLink = expiredVerificationLinkRequest(text);
  const documentRecovery = /\b(?:fail(?:ed)?|reject(?:ed)?|decline(?:d)?|restart(?:ing)?|start (?:again|over)|no reason|no explanation)\b/.test(text);
  const asksCurrentApproval = /^(?:am i verified|are we verified|is (?:my|our|the|this rental's) verification approved|has (?:my|our|the|this rental's) verification (?:passed|been approved))(?:\s+(?:now|yet))?\s*[?.!]*$/.test(text.trim());
  if (!asksCurrentApproval && !documentRecovery && !expiredLink && !cameraProblem && !pageCrash && !/\b(stuck|cannot|can't|cant|couldn't|couldnt|won't|wont|unable|missing|nowhere|no (?:button|way|option)|not (?:working|loading|opening|showing|visible)|isn't (?:working|loading|opening|showing|visible)|(?:doesn't|does not) (?:work|load|open|show)|error|problem|issue|button|upload)\b/.test(text)) return null;
  if (explicitlyRequestsHuman(text) || requiresUrgentHumanReview(text) || /\b(disput\w*|chargeback\w*|damage\w*|fraud\w*|threat\w*|injur\w*|abus\w*|harm\w*|suicid\w*|unsafe|safety|safeguard\w*|urgent emergency|call me)\b/.test(text)) return null;
  if (/\b(refund\w*|cancel\w*)\b/.test(text) && !/\b(?:am i|can i|could i|would i|will i|do i)\b.{0,80}\b(?:eligible|qualif\w*|entitled)\b.{0,40}\b(?:refund\w*|cancel\w*)\b/.test(text)) return null;
  if (!verification) return null;
  if (verification.lateApprovalBlocked) return "This rental's verification cutoff has passed, and the rental is not confirmed. The team can check whether this specific rental can still proceed. This does not affect future rentals.";
  if (verification.windowClosed) return "Online verification is closed for this rental. Message the team here for help. Please don’t send ID in chat or by email.";
  if (verification.providerPending) return "The latest verification result is being checked, so I can’t confirm approval yet. Please don’t send ID in chat; we’ll update you here.";
  if (verification.status === "verified") {
    const checkFacts = gafferVerificationCheckFacts(verification.checks, verification.source);
    if (checkFacts?.incomplete) return `The overall result is marked approved, but ${checkFacts.summary} This rental is not cleared for handover yet. The team needs to check the conflicting results; please don't send ID in chat.`;
    if (verification.approvalProven !== true) return "Your verification status is marked approved, but I can't confirm the approval evidence for this rental yet. The team needs to check it; please don't send ID in chat.";
    if (verification.expired) return "Your previous verification has expired, so you'll need to verify again before handover. Open verification in this rental to begin; please don't send ID in chat.";
    if (verification.pickupIssue === "expires") return "Your previous verification was approved, but it expires before pickup. You'll need to verify again before handover. Your booking and payment are unchanged.";
    if (verification.pickupIssue === "unknown") return "Your previous verification was approved, but I can't confirm the pickup time needed to check its validity. The team can help; please don't send ID in chat.";
    return "Your verification is recorded as approved, so you don't need to repeat the ID capture. Please check this rental conversation for the next steps.";
  }
  if (verification.status === "manual_review") {
    const checks = gafferVerificationCheckFacts(verification.checks, verification.source);
    const recordedChecks = asksCurrentApproval && checks ? ` ${checks.summary}` : "";
    return `Your verification is recorded as needing review.${recordedChecks} I can't confirm from this status whether the provider is asking for another upload. The team can check the result; please don't send ID in chat.`;
  }
  if ((documentRecovery || asksCurrentApproval || !!verification.reason?.trim()) && (verification.status === "rejected" || verification.status === "requires_input")) {
    const reason = verification.reason || (verification.status === "rejected"
      ? "The verification was declined. I can’t confirm a specific reason from the recorded result."
      : "Verification needs another step. I can’t confirm a specific reason from the recorded result.");
    const next = verification.retryAvailable
      ? "Open this rental’s Verification page and follow the retry or restart option shown there."
      : verification.status === "rejected" ? "Message the team in this rental conversation for help."
        : "Open this rental’s Verification page to see the current options, or ask the team here.";
    const troubleshooting = !verification.retryAvailable ? "" : cameraProblem
      ? " Check camera permission in your browser or device settings, and close other apps using the camera."
      : pageCrash ? " If the page freezes, reopen it from this rental in your browser."
        : /\b(phone|mobile|iphone|ipad|android)\b/.test(text) && /\b(?:stuck|missing|nowhere|button|not (?:showing|visible))\b/.test(text)
          ? " If the button is missing, scroll inside the page or use Open in browser."
          : "";
    return `${reason} ${next}${troubleshooting} Please don’t send ID in this conversation.`;
  }
  if (verification.status === "rejected") return "The verification is recorded as declined. Would you like help from the team? Please don't send your ID in chat.";
  const checkFacts = gafferVerificationCheckFacts(verification.checks, verification.source);
  if (verification.status === "processing" && checkFacts && !checkFacts.incomplete) return "Your individual document checks are recorded as passed, but the final verification decision is still processing. I can't confirm approval yet; please don't upload them again unless Didit asks, or send ID in chat. If it stays stuck, would you like help from the team?";
  if (asksCurrentApproval) {
    if (verification.status === "processing") return "Verification is still processing. Check this rental’s Verification page for the latest status.";
    if (verification.status === "required" || verification.status === "requires_input") return "Verification still needs information for this rental. Open this rental’s Verification page for the next step.";
    return "I can’t confirm a current approval for this rental. Open this rental’s Verification page to check the recorded status.";
  }
  if (expiredLink && text.includes("\n")) {
    const [original, ...followUp] = text.split("\n");
    const latest = followUp.join(" ");
    if (expiredVerificationLinkRequest(original) && /\b(?:still|again|same)\b/.test(latest) &&
        (/\b(?:not working|doesn\x27t work|does not work|can\x27t|cannot|cant|won\x27t|wont|stuck|missing|invalid|expired|timed out|no longer valid)\b/.test(latest)))
      return "If reopening verification still fails, please tell me if you would like the team to help. You can also try opening the verification page in your browser. Please don’t send ID by email or in chat.";
  }
  if (expiredLink) return "Open verification from your rental to check its current status and restart there if prompted. Please don’t send ID by email or in chat.";
  if (cameraProblem) return "Check that camera access is allowed for the verification page in your browser or device settings, then reopen the page and try again. If the camera still shows a black screen, close other apps using it and retry. Please don't send your ID in chat. If you're still stuck, would you like help from the team?";
  if (pageCrash) return "Close the verification page and reopen it from this rental, then try again in your phone or computer's browser. Please don't send your ID in chat. If it still crashes or freezes, would you like help from the team?";
  const mobile = /\b(phone|mobile|iphone|ipad|android)\b/.test(text);
  return mobile
    ? "Please scroll down inside the verification page to look for the capture or continue button. If it is still missing, open verification in this rental and use Open in browser to try again in your phone's browser. Don't send your ID in chat. If you're still stuck, would you like help from the team?"
    : "Please open verification in this rental and follow the provider's prompts. If a button is missing, scroll down within the verification page and try again. Don't send your ID in chat. If you're still stuck, would you like help from the team?";
}

/**
 * Parsing for inbound email replies to Gaffer follow-ups.
 *
 * Lives here rather than in the route so it can be tested directly — a Next
 * route file may only export handlers and config, and this is the part most
 * likely to break quietly when a mail provider changes its payload shape.
 *
 * Handles the Resend / Postmark / SendGrid shapes, which disagree about
 * capitalisation, nesting and whether recipients are strings or arrays.
 */

import { beforeHumanHandoffHypothetical, explicitlyRequestsHuman, requestsHumanIntroductionOrCallback } from "../../convex/lib/gafferHumanIntent";
import { accountAccessDestination } from "../../shared/accountAccess";
import { hasInternalRouteDiagnostics, stripInternalRouteDiagnostics } from "../../shared/chatMessageDiagnostics";
import { accountFunnelLine } from "../../shared/basketLinks";

/** gaffer+<key>@domain — the key that says which conversation this belongs to. */
export function replyKeyFrom(...candidates: unknown[]): string | null {
  for (const c of candidates) {
    const s = typeof c === "string" ? c : Array.isArray(c) ? c.join(",") : "";
    const m = s.match(/gaffer\+([a-f0-9]{8,64})@/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

export function inboundReplyRoute(configuredAddress: string | undefined, ...candidates: unknown[]): { kind: "none" } | { kind: "quarantine" } | { kind: "reply"; key: string } {
  const domain = configuredAddress?.trim().toLowerCase().match(/^[^@\s]+@([^@\s]+)$/)?.[1];
  const addresses = candidates.flatMap(value => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === "string")
    .flatMap(value => value.match(/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+/gi) ?? []);
  const aliases = addresses.filter(address => /^gaffer\+/i.test(address));
  if (!aliases.length) return { kind: "none" };
  const keys = new Set<string>();
  for (const alias of aliases) {
    const match = alias.toLowerCase().match(/^gaffer\+([a-f0-9]{24})@([^@\s]+)$/);
    if (!match || !domain || match[2] !== domain) return { kind: "quarantine" };
    keys.add(match[1]);
  }
  return keys.size === 1 ? { kind: "reply", key: [...keys][0] } : { kind: "quarantine" };
}

/**
 * Just the new text.
 *
 * Without this Gaffer answers the entire quoted history every time, and each
 * round-trip gets longer — by the third reply it is reading the whole thread
 * back to the customer.
 */
export function newTextOnly(body: string, limit = 4000): string {
  const text = String(body ?? "").replace(/\r/g, "");
  const quoted = /^[ \t]*(?:On [^\n]{1,200}(?:\n[^\n]{1,200})? wrote:|Am [^\n]{1,200}(?:\n[^\n]{1,200})? schrieb(?: [^\n]{1,100})?:|-{2,}[ \t]*Original Message|_{5,}|>{1,}[ \t]?)/im.exec(text);
  const outlook = /^[ \t]*From:[^\n]+\n(?=(?:[^\n]*\n){0,4}[ \t]*(?:Sent|Date):[^\n]+\n)(?=(?:[^\n]*\n){0,5}[ \t]*(?:To|Subject):)/im.exec(text);
  const end = Math.min(quoted?.index ?? text.length, outlook?.index ?? text.length);
  return text.slice(0, end).trim().slice(0, limit);
}

/** "Dan <dan@x.com>" and "dan@x.com" both mean dan@x.com. */
export function senderFrom(payload: any): string {
  const raw =
    payload?.from?.email ??
    payload?.From ??
    payload?.from ??
    payload?.sender ??
    payload?.envelope?.from ??
    "";
  const s = typeof raw === "string" ? raw : "";
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim().toLowerCase();
}

/** Gmail sends this one-time challenge when a forwarding destination is added.
 * Keep it in the admin inbox for setup, but never send it to Gaffer. */
export function isGmailForwardingConfirmation(sender: string, subject: string): boolean {
  return String(sender ?? "").trim().toLowerCase() === "forwarding-noreply@google.com" &&
    /gmail\s+forwarding\s+confirmation/i.test(String(subject ?? ""));
}

const HUMAN_CONTACT_REQUEST_RE = /\b(?:can you|could you|would you|may i|can i|could i|please|i(?:['’]d like| would like| want| need| prefer| request))\b[^.!?;,\n]{0,40}\b(?:speak|talk|chat|connect|transfer|put me through|escalate|hand(?: me)? off|contact|email|call|phone|ring|reach out|get back|respond|reply)\b[^.!?;,\n]{0,40}\b(?:human|real person|person|someone|somebody|team member|(?:your|the) team|staff|(?:live|support) agent|(?:the )?owner|support)\b/i;
const PERSON_CONTACT_REQUEST_RE = /\b(?:can|could|would|please)\s+(?:human|real person|person|someone|somebody|team member|(?:your|the) team|staff|(?:live|support) agent|(?:the )?owner|support)\b[^.!?;,\n]{0,40}\b(?:call|phone|ring|email|contact|reach(?: out)?|get back|follow up|respond|reply)\b[^.!?;,\n]{0,20}\b(?:me|us)\b|\b(?:can you|could you|would you|please)\b[^.!?;,\n]{0,35}\b(?:have|ask|send|connect|put|pass|forward)\b[^.!?;,\n]{0,35}\b(?:human|real person|person|someone|somebody|team member|(?:your|the) team|staff|(?:live|support) agent|(?:the )?owner|support)\b[^.!?;,\n]{0,35}\b(?:call|phone|ring|email|contact|reach(?: out)?|get back|follow up|respond|reply)\b[^.!?;,\n]{0,20}\b(?:me|us)\b/i;
const HUMAN_DIRECT_REQUEST_RE = /\b(?:i(?:['’]d| would| want| need| prefer| request)|can i|could i|may i)\b[^.!?;,\n]{0,24}\b(?:human|real person|person|live agent|support agent|someone|somebody)\b(?:\s+to\s+(?:speak|talk|chat)\s+(?:to|with))?\s*(?:please)?$/i;
const HUMAN_ASSISTANCE_REQUEST_RE = /\b(?:i\s+(?:need|want|would like|prefer)|i['’]d\s+like)\s+(?:a\s+)?(?:human|real person|person|live agent|support agent|team member)\s+to\s+(?:help|assist|check|review|look|handle|resolve|investigate)\b|\b(?:can|could|would)\s+(?:a\s+)?(?:human|real person|person|live agent|support agent|team member|someone(?:\s+from\s+(?:your|the)\s+team)?)\s+(?:please\s+)?(?:help|assist|check|review|look|handle|resolve|investigate)\b/i;
const NEGATED_HUMAN_REQUEST_RE = /\b(?:(?:i\s+)?(?:do not|don't|dont|never|not looking for|not asking for|don't want|do not want|don't need|do not need|no need for|no need to|not interested in|unable to|not able to|can't|cannot)|(?:can|could|would)\s+you\s+not)\b[^.!?;,\n]{0,55}\b(?:human|real person|person|someone|somebody|team member|(?:your|the) team|staff|(?:live|support) agent|(?:the )?owner|support|daniel|dan|leo)\b/i;
const NEGATED_CALLBACK_REQUEST_RE = /\b(?:do not|don't|dont|never|not|can't|cannot)\b[^.!?;,\n]{0,20}\b(?:call|phone|ring|callback)\b/i;
const CALLBACK_REQUEST_RE = /\b(?:please\s+)?(?:call|phone|ring)\s+me(?:\s+back)?(?:\s+please)?\b|\b(?:can|could|would)\s+(?:you|someone|somebody|anyone|the team|the owner|a person|a human)\s+(?:please\s+)?(?:call|phone|ring)\s+me(?:\s+back)?\b|\b(?:can|could|would|please)\s+(?:you\s+)?(?:arrange|schedule|set up)\s+(?:a\s+)?callback\b|\b(?:i(?:['’]d| would| want| need| prefer)\s+(?:a\s+)?callback)\b/i;

/** Escalate only an explicit request for a person or a callback. Include the subject,
 * and evaluate clauses independently so a negated mention does not trigger a handoff. */
export function isHumanHandoffRequested(subject: string, body: string): boolean {
  const clauses = (value: string) => value.split(/[.!?;,\n]+|\b(?:but|however|instead)\b|\band\s+(?=(?:i\s+(?:would|want|need|prefer)|i['’]d|please|can\s+(?:i|you)|could\s+(?:i|you))\b)/i);
  const requestsPerson = (value: string) => clauses(value).some((value) => {
    const original = value.trim();
    const clause = beforeHumanHandoffHypothetical(original).trim();
    if (!clause || NEGATED_HUMAN_REQUEST_RE.test(clause) || NEGATED_CALLBACK_REQUEST_RE.test(clause)) return false;
    return (clause !== original && explicitlyRequestsHuman(clause)) || (/\b(?:daniel|dan|leo)\b/i.test(clause) && explicitlyRequestsHuman(clause)) || requestsHumanIntroductionOrCallback(clause) || CALLBACK_REQUEST_RE.test(clause) || HUMAN_CONTACT_REQUEST_RE.test(clause) || PERSON_CONTACT_REQUEST_RE.test(clause) || HUMAN_DIRECT_REQUEST_RE.test(clause) || HUMAN_ASSISTANCE_REQUEST_RE.test(clause) || /^(?:have|ask)\s+(?:someone|somebody|a human|a person|the team|a team member)\b[^.!?;\n]{0,45}\b(?:call|phone|ring|email|contact|reach out|get back|respond|reply)\s+(?:to\s+)?(?:me|us)\b/i.test(clause);
  });
  if (requestsPerson(body ?? "")) return true;
  const declinesPerson = clauses(body ?? "").some(clause => NEGATED_HUMAN_REQUEST_RE.test(clause) || NEGATED_CALLBACK_REQUEST_RE.test(clause));
  if (declinesPerson) return false;
  // Reply subjects retain the original request even after the renter confirms
  // the issue is resolved. Do not reopen a handoff for a thank-you reply.
  if (/^\s*re\s*:/i.test(subject ?? "") && /^\s*(?:(?:thanks|thank you)(?:\s+(?:very much|so much|for (?:your help|sorting (?:it|this) out)))?[\s,.!]*(?:(?:that|it|this)\s+(?:works|worked|is (?:now )?(?:resolved|fixed|sorted|fine|working)))?|(?:that|it|this)\s+(?:is|was)\s+(?:now\s+)?(?:resolved|fixed|sorted|fine|working)|(?:all\s+)?(?:sorted|resolved|fixed))[\s.!]*$/i.test(body ?? "")) return false;
  return requestsPerson(subject ?? "");
}

export function emailAlternativeConsent(subject: string, history: { role?: string; content?: unknown }[], enquiry?: import("../../shared/gafferEmailQuote").GafferEmailQuote) {
  const context = subject.trim() ? [{ role: "user", content: `Email subject (customer text): ${subject}` }, ...history] : history;
  const caps = alternativeBudgetCapsInConversation(context);
  const verified = !alternativeBudgetNeedsBasis(context) && (!caps.length || !!enquiry && caps.every(cap => alternativeQuoteWithinBudget(enquiry, cap)));
  const consentHistory = verified ? alternativeBudgetConsentHistory(history) : history;
  return { allowed: verified && alternativesAllowedInConversation(consentHistory), history: consentHistory };
}

export function emailQuoteCustomerContext(subject: string, history: Array<{ role: string; content: string }>, latestText: string): string {
  const additionChain = explicitModelAdditionChain(history);
  if (additionChain) return [...additionChain.map(entry => entry.source), latestText].filter(Boolean).join("\n");
  const readdition = explicitSingleModelReaddition(history);
  if (readdition) return [readdition.source, readdition.addition, latestText === readdition.addition ? "" : latestText].filter(Boolean).join("\n");
  const removal = explicitSingleModelRemoval(history) ?? explicitSingleModelReplacement(history);
  if (removal) return [removal.source, removal.removal, latestText === removal.removal ? "" : latestText].filter(Boolean).join("\n");
  const namedRequests = history.filter(message => message.role === "user" && equipmentModelTokens(message.content).length > 0);
  const priorRequest = namedRequests.at(-1);
  const quantityHistory = normalizeEquipmentQuantityAnswers(history);
  const relativeQuantityTurn = priorRequest ? quantityHistory.slice(history.lastIndexOf(priorRequest) + 1).findLast(message => message.role === "user" && relativeEquipmentQuantity(message.content) !== undefined) : undefined;
  const priorLensRequest = history.findLast(message => message.role === "user" && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message.content));
  const source = priorRequest?.content ?? [subject, priorLensRequest?.content].filter(Boolean).join("\n");
  const addedLens = priorRequest && priorLensRequest && history.lastIndexOf(priorLensRequest) > history.lastIndexOf(priorRequest) && /\b(?:add|include|also want|also need)\b/i.test(priorLensRequest.content) && !/\b(?:not|never|don't|do not|without|remove|exclude)\b/i.test(priorLensRequest.content) ? priorLensRequest.content : undefined;
  const lensFollowUps = priorRequest ? history.slice(history.lastIndexOf(priorRequest) + 1).filter(message => message.role === "user" && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message.content)) : [];
  const selectiveLensChanges = lensFollowUps.some(message => /\b(?:remove|exclude)\b/i.test(message.content)) && lensFollowUps.every(message => /\b(?:add|include|also want|also need|remove|exclude)\b/i.test(message.content) && !/\b(?:instead|replace|swap|change|switch)\b/i.test(message.content)) ? lensFollowUps.map(message => message.content) : [];
  const additiveLenses = lensFollowUps.length > 1 && lensFollowUps.every(message => /\b(?:add|include|also want|also need)\b/i.test(message.content) && !/\b(?:not|never|don['’]?t|do not|without|remove|exclude|instead|replace|swap|change|switch)\b/i.test(message.content)) ? lensFollowUps.map(message => message.content) : [];
  const lastLensAction = history.findLast(message => message.role === "user" && (/^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(message.content) || /\b(?:add|include|also want|also need)\b.{0,60}(?:\blens(?:es)?\b|\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b)/i.test(message.content)));
  const removeLens = lastLensAction && /^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(lastLensAction.content) ? lastLensAction.content : undefined;
  const earlierRequest = namedRequests.at(-2);
  const additiveSource = earlierRequest && isExplicitAdditiveModelFollowUp(earlierRequest.content, source) ? earlierRequest.content : undefined;
  const preferenceSource = earlierRequest && /\b(?:alternatives?|substitutes?)\b/i.test(source) && !/\b(?:remove|exclude|replace|swap|instead|cancel)\b/i.test(`${earlierRequest.content} ${source}`) &&
    new Set(equipmentModelTokens(earlierRequest.content)).size > 1 && equipmentModelTokens(source).every(model => equipmentModelTokens(earlierRequest.content).includes(model))
    ? earlierRequest.content : undefined;
  const lastExclusiveRequest = history.findLastIndex(message => message.role === "user" &&
    /\b(?:only|just)\s+(?:(?:a|an|the|one|want|need|hire|quote|rent|for|please)\s+){0,4}(?:(?:sony|canon|nikon|panasonic|blackmagic)\s+)?[a-z]+[\s-]*\d/i.test(message.content) &&
    equipmentModelTokens(message.content).length > 0);
  const correction = history.slice(Math.max(0, lastExclusiveRequest)).reverse().find(message => message.role === "user" &&
    /\b(?:instead|replace|swap|change|switch)\b/i.test(message.content) &&
    /\blen(?:s|ses)\b/i.test(message.content) && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message.content));
  const laterLensChanges = correction ? history.slice(history.lastIndexOf(correction) + 1).filter(message => message.role === "user" &&
    /\b(?:add|include|also want|also need|remove|exclude)\b/i.test(message.content) && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message.content)) : [];
  return [additiveSource ?? preferenceSource, source, ...(removeLens ? [] : selectiveLensChanges.length ? selectiveLensChanges : additiveLenses.length ? additiveLenses : [addedLens]), correction?.content, ...laterLensChanges.map(message => message.content), removeLens, relativeQuantityTurn?.content, latestText].filter(Boolean).join("\n");
}

/** Stop an exact-model request from leaving the email route as a different model or bundle. */
export function hasSpecificModelQuoteMismatch(customerText: string, enquiry?: import("../../shared/gafferEmailQuote").GafferEmailQuote, alternativesAllowed = explicitlyAllowsAlternatives(customerText), alternativeHistory?: { role?: string; content?: unknown }[]): boolean {
  const requestedModels = equipmentModelTokens(String(customerText ?? ""));
  const lensOnlyRequest = !requestedModels.length && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(customerText);
  if (!enquiry || (!requestedModels.length && !lensOnlyRequest)) return false;
  const messages = customerText.split("\n").map(content => ({ role: "user", content }));
  const removal = explicitSingleModelRemoval(messages) ?? explicitSingleModelReplacement(messages);
  if (removal && enquiry.requests.some(request => equipmentModelTokens(request.displaySubject || request.subject).includes(removal.removed) || request.lines.some(line => equipmentModelTokens(line.displayTitle || line.title).includes(removal.removed)))) return true;
  const activeModels = requestedModels.filter(model => model !== removal?.removed);
  const representedModels = new Set(enquiry.requests.flatMap(request => equipmentModelTokens(request.displaySubject || request.subject)));
  if (activeModels.some(model => !representedModels.has(model))) return true;
  const relativeQuantity = customerText.split("\n").map(relativeEquipmentQuantity).findLast(quantity => quantity !== undefined);
  const clarification = alternativeHistory ? clarifiedRelativeEquipmentQuantity(normalizeEquipmentQuantityAnswers(alternativeHistory), enquiry.requests) : undefined;
  const categoryClarifications = alternativeHistory ? clarifiedCategoryQuantities(normalizeEquipmentQuantityAnswers(alternativeHistory), enquiry.requests) : [];
  if (categoryClarifications === null || categoryClarifications.some(entry => enquiry.requests[entry.index].quantity !== entry.quantity)) return true;
  if (clarification && enquiry.requests[clarification.index].quantity !== clarification.quantity) return true;
  if (relativeQuantity !== undefined && !clarification) {
    if (new Set(activeModels).size !== 1 || /\blen(?:s|ses)\b|\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(customerText)) return true;
    const matching = enquiry.requests.filter(request => equipmentModelTokens(request.displaySubject || request.subject).includes(activeModels[0]));
    if (matching.length !== 1 || matching[0].quantity !== relativeQuantity) return true;
  }
  for (const model of activeModels) {
    const quantity = (!clarification ? relativeQuantity : undefined) ?? explicitEquipmentQuantityNearModel(customerText, model, false);
    if (quantity === undefined) continue;
    const matching = enquiry.requests.filter(request => equipmentModelTokens(request.displaySubject || request.subject).includes(model));
    if (matching.length !== 1 || matching[0].quantity !== quantity) return true;
  }
  const lensAction = customerText.split("\n").findLast(message => /^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(message) || /\b(?:add|include|also want|also need)\b.{0,60}(?:\blens(?:es)?\b|\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b)/i.test(message));
  if (lensAction && /^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(lensAction)) {
    const hasLens = (value: string) => /\blens(?:es)?\b|\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(value);
    if (enquiry.requests.some(request => hasLens(request.displaySubject || request.subject) || request.lines.some(line => hasLens(line.displayTitle || line.title)))) return true;
  }
  const explicitLensAddition = customerText.split("\n").findLast(message => /\b(?:add|include|also want|also need)\b/i.test(message) && !/\b(?:not|never|don't|do not|without|remove|exclude)\b/i.test(message) && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message));
  if (explicitLensAddition && !(lensAction && /^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(lensAction))) {
    const requestedFocal = explicitLensAddition.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
    const focal = (value: string) => value.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
    const matches = enquiry.requests.filter(request => focal(request.displaySubject || request.subject) === requestedFocal);
    if (!matches.length || matches.some(request => request.lines.some(line => focal(line.displayTitle || line.title) !== requestedFocal && !(line.alternative && alternativesAllowed && (!alternativeHistory || alternativesAllowedForSubject(alternativeHistory, request.subject)))))) return true;
  }
  const correction = customerText.split("\n").reverse().find(message => /\b(?:instead|replace|swap|change|switch)\b/i.test(message) && /\blen(?:s|ses)\b/i.test(message));
  const lensAdditions = customerText.split("\n").filter(message => /\b(?:add|include|also want|also need)\b/i.test(message) && !/\b(?:not|never|don['’]?t|do not|without|remove|exclude)\b/i.test(message) && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message));
  const focalChanges = customerText.split("\n").filter(message => /\b(?:add|include|also want|also need|remove|exclude)\b/i.test(message) && /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(message));
  const focalKey = (value: string) => value.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
  if (focalChanges.some(message => /\b(?:remove|exclude)\b/i.test(message))) {
    const states = new Map<string, boolean>();
    for (const change of focalChanges) {
      const focal = focalKey(change);
      if (focal) states.set(focal, !/\b(?:remove|exclude|not|never|don['’]?t|do not|without)\b/i.test(change));
    }
    for (const [focal, wanted] of states) {
      const matching = enquiry.requests.some(request => [request.displaySubject || request.subject, ...request.lines.map(line => line.displayTitle || line.title)].some(value => focalKey(value) === focal));
      if (matching !== wanted) return true;
    }
  }
  if (!correction && !(lensAction && /^\s*(?:please\s+)?(?:remove|exclude)\s+(?:the\s+|any\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i.test(lensAction)) && lensAdditions.length > 1) {
    const focal = (value: string) => value.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
    if (lensAdditions.some(addition => {
      const latestChange = focalChanges.findLast(change => focalKey(change) === focal(addition));
      return !/\b(?:remove|exclude|not|never|don['’]?t|do not|without)\b/i.test(latestChange ?? "") && !enquiry.requests.some(request => focal(request.displaySubject || request.subject) === focal(addition) && request.lines.some(line => focal(line.displayTitle || line.title) === focal(addition)));
    })) return true;
  }
  const correctedFocals = correction
    ? [...correction.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)].map(match => `${match[1]}${match[2] ? `-${match[2]}` : ""}`)
    : [];
  if (correctedFocals.length === 1) {
    const lensRequests = enquiry.requests.filter(request => /\blen(?:s|ses)\b/i.test(request.displaySubject || request.subject));
    const focalMatches = (value: string) => [...value.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)]
      .some(match => `${match[1]}${match[2] ? `-${match[2]}` : ""}` === correctedFocals[0]);
    if (!lensRequests.length || !lensRequests.some(request => focalMatches(request.displaySubject || request.subject) && request.lines.some(line => focalMatches(line.displayTitle || line.title)))) return true;
    const earlierFocals = new Set(customerText.split("\n").filter(message => message !== correction && /\blen(?:s|ses)\b/i.test(message))
      .flatMap(message => [...message.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)].map(match => `${match[1]}${match[2] ? `-${match[2]}` : ""}`))
      .filter(focal => focal !== correctedFocals[0]));
    if (earlierFocals.size === 1) {
      const replacedFocal = [...earlierFocals][0];
      const hasReplacedFocal = (value: string) => [...value.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)]
        .some(match => `${match[1]}${match[2] ? `-${match[2]}` : ""}` === replacedFocal);
      const turns = customerText.split("\n");
      const correctionIndex = turns.lastIndexOf(correction!);
      const latestLensChange = turns.slice(correctionIndex + 1).findLast(turn => /\b(?:add|include|also want|also need|exclude|remove)\b/i.test(turn) && hasReplacedFocal(turn));
      const explicitlyReadded = !!latestLensChange && /\b(?:add|include|also want|also need)\b/i.test(latestLensChange) &&
        !/\b(?:not|never|don['’]?t|do not|without|exclude|remove)\b/i.test(latestLensChange);
      if (!explicitlyReadded && lensRequests.some(request => request.lines.some(line => hasReplacedFocal(line.displayTitle || line.title) &&
        !(line.alternative && alternativesAllowed && (!alternativeHistory || alternativesAllowedForSubject(alternativeHistory, request.subject)))))) return true;
    }
  }
  return enquiry.requests.some(request => {
    const acceptsAlternatives = alternativesAllowed && (!alternativeHistory || alternativesAllowedForSubject(alternativeHistory, request.subject));
    const requestModels = equipmentModelTokens(request.displaySubject || request.subject);
    const requestModelMismatch = requestModels.length > 0 && !requestModels.some(model => requestedModels.includes(model));
    if (requestModelMismatch && !(acceptsAlternatives && request.lines.length > 0 && request.lines.every(line => line.alternative))) return true;
    const expectedModels = requestModels.length
      ? requestModels.filter(model => requestedModels.includes(model))
      : requestedModels;
    return request.lines.some(line => {
      if (line.alternative && acceptsAlternatives) return false;
      const offerModels = equipmentModelTokens(equipmentOfferLabel(line.displayTitle || line.title));
      const requestedLens = lensOnlyRequest ? customerText : request.subject;
      const offeredLens = line.displayTitle || line.title;
      if (!requestModels.length && !offerModels.length && (enquiry.requests.length > 1 || lensOnlyRequest) &&
        (/\blen(?:s|ses)\b/i.test(requestedLens) || /\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(requestedLens)) && /\blen(?:s|ses)\b/i.test(offeredLens)) {
        const focal = (value: string) => value.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
        const mount = (value: string) => value.match(/\b(e|ef|rf|pl|mft|l|x)[\s-]?mount\b/i)?.[1].toLowerCase();
        const brand = (value: string) => value.match(/\b(sony|canon|nikon|sigma|tamron|panasonic|zeiss|samyang|rokinon)\b/i)?.[1].toLowerCase();
        const aperture = (value: string) => value.match(/\bf\s*\/?\s*(\d+(?:\.\d+)?)\b/i)?.[1];
        const requestedFocal = focal(requestedLens), requestedMount = mount(requestedLens);
        const requestedBrand = brand(requestedLens), requestedAperture = aperture(requestedLens);
        return !!(requestedFocal && focal(offeredLens) !== requestedFocal || requestedMount && mount(offeredLens) !== requestedMount || requestedBrand && brand(offeredLens) !== requestedBrand || requestedAperture && aperture(offeredLens) !== requestedAperture);
      }
      return !expectedModels.some(model => offerModels.includes(model)) ||
        offerModels.some(model => !expectedModels.includes(model));
    });
  });
}

function emailModelBody(value: string) {
  return value.trim()
    .replace(/^(?:(?:hi|hello|dear)(?:[^\S\n]+[\p{L}\p{M}'’.-]+){0,4}[,!]|(?:hi|hello)(?: there)?)[^\S\n]*\n+/iu, "")
    .replace(/(?:^|\n)(?:(?:kind regards|best regards|all the best|regards|thanks|many thanks)[,!]?\s*\n+)?(?:gaffer(?:\s*[-–·]\s*db cinema rentals)?|(?:the )?db cinema rentals(?: team)?)[.!]?\s*(?:\n+(?:the )?db cinema rentals(?: team)?[.!]?\s*)?$/iu, "")
    .trim();
}

/** Preserve Gaffer's exact catalogue cards in email, where there is no separate card UI. */
/** Live-checked card options an email shows (and its undated basket contains): sold-out and unlinked cards dropped, duplicates merged. */
export function emailCardOptions(cards: unknown): any[] {
  const rows: any[] = Array.isArray(cards) ? cards : [];
  const kitRecommendation = rows.some(card => /^Kit\b/i.test(String(card?.reason ?? "")));
  return [...new Map(rows.filter(card => card?.item?.listingId != null &&
    !(Number.isSafeInteger(card.item.availableUnits) && card.item.availableUnits === 0))
    .map(card => [String(card.item.listingId), card])).values()].slice(0, kitRecommendation ? 6 : 2);
}

export function formatGafferEmailReply(reply: string, cards: unknown, enquiry?: import("../../shared/gafferEmailQuote").GafferEmailQuote, preparedBasketUrl?: string, additionalAnswer?: string, recipientName?: string, customerText?: string, alternativesAllowed?: boolean, alternativeHistory?: { role?: string; content?: unknown }[], includeGreeting = true, accountFunnelUrl?: string): string {
  const gbp = (value: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(value);
  const quoteAmount = (quote: import("../../shared/gafferEmailQuote").GafferEmailQuote) => quote.sameDayFee
    ? gafferQuotePriceBreakdown(quote)
    : gbp(quote.memberBenefit?.total ?? quote.total ?? 0);
  const date = (value: string) => new Date(value + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
  const label = (value: string) => equipmentOfferLabel(value).replace(/[\[\]]/g, "");
  const link = (title: string, slug: string) => slug ? "[" + label(title) + "](https://dbcinemarentals.com/gear/" + encodeURIComponent(slug) + ")" : label(title);
  const rows: any[] = Array.isArray(cards) ? cards : [];
  const customer = String(customerText ?? "");
  const firstName = String(recipientName ?? "").trim().replace(/^['"]|['"]$/g, "").split(/\s+/)[0] ?? "";
  const greeting = /^[\p{L}][\p{L}\p{M}'’-]{0,31}$/u.test(firstName) ? `Hi ${firstName},` : "Hi there,";
  const sections: string[] = includeGreeting ? [greeting] : [];
  const basketLinkSection = (label: string) => {
    if (!preparedBasketUrl) return;
    sections.push(`[${label}](${preparedBasketUrl})`);
    if (accountFunnelUrl) sections.push(accountFunnelLine(accountFunnelUrl));
  };
  const modelBody = emailModelBody(String(reply ?? ""));
  const supplementalBody = additionalAnswer ? emailModelBody(additionalAnswer) : undefined;
  const customerEquipmentText = customer.replace(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi, " ");
  const requestedModels = equipmentModelTokens(customerEquipmentText);
  const mismatchedSpecificQuote = hasSpecificModelQuoteMismatch(customerEquipmentText, enquiry, alternativesAllowed, alternativeHistory);

  if (mismatchedSpecificQuote) {
    const requestedItem = requestedModels.length === 1 ? `the ${requestedModels[0].toUpperCase()}` : "your requested model";
    const hasTime = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b|\b(?:[01]?\d|2[0-3])\s*(?:am|pm)\b|\b(?:at|around|about)\s+(?:[01]?\d|2[0-3])\b/i.test(customer);
    sections.push(`I have your request for ${requestedItem}. I couldn't verify an exact match in this quote, so I won't send a different camera or bundle. ${hasTime ? "Could another pickup and return time work?" : "What pickup and return times should I check?"}`);
    const independentAnswer = sanitizeQuoteSupplementalAnswer(supplementalBody, customer);
    if (independentAnswer) sections.push(independentAnswer);
  } else if (enquiry) {
    const period = enquiry.start === enquiry.end ? date(enquiry.start) : date(enquiry.start) + " to " + date(enquiry.end);
    const subjectLabel = (request: typeof enquiry.requests[number]) => label(request.displaySubject || request.subject);
    const requested = enquiry.requests.map(request => request.quantity + " × " + subjectLabel(request)).join(", ") || "the requested gear";
    const lines = enquiry.requests.flatMap(request => request.lines.map(line => ({ request, line })));
    const hasAlternative = lines.some(({ line }) => line.alternative);
    const pickupWindow = enquiry.pickupTimeWindow
      ? `pickup between ${enquiry.pickupTimeWindow.from} and ${enquiry.pickupTimeWindow.to}`
      : enquiry.pickupTime ? `pickup at ${enquiry.pickupTime}` : "pickup time";
    const returnWindow = enquiry.returnTimeWindow
      ? `return between ${enquiry.returnTimeWindow.from} and ${enquiry.returnTimeWindow.to}`
      : enquiry.returnTime ? `return at ${enquiry.returnTime}` : "return time";
    const unresolved = enquiry.requests.filter(request => request.fulfilled === null || request.availabilityIssue === "stock_check_failed");
    const partial = enquiry.requests.filter(request => request.fulfilled !== null && request.fulfilled < request.quantity);
    const configurationConflicts = enquiry.requests.filter(request => request.configurationConflict);
    const confirmed = enquiry.requests.filter(request => request.fulfilled !== null && request.fulfilled > 0 && !unresolved.includes(request))
      .map(request => request.fulfilled! < request.quantity
        ? `${request.fulfilled} of ${request.quantity} ${subjectLabel(request)} for this ${enquiry.days}-day rental`
        : `${request.fulfilled} × ${subjectLabel(request)}`);
    const minimumPeriodRequests = enquiry.requests.filter(request => request.minimumRentalOffer);
    const compactSingleItemQuote = enquiry.stockVerified && enquiry.complete && enquiry.requirementsComplete &&
      !enquiry.timeWindowPricingConservative && enquiry.availabilityIssue === undefined &&
      enquiry.requests.length === 1 && enquiry.requests[0].quantity === 1 &&
      lines.length === 1 && !lines[0].line.alternative && !lines[0].line.inventoryReviewRequired &&
      minimumPeriodRequests.length === 0 && enquiry.total !== null;
    const suggestedDateOnlyWindow = enquiry.availabilityWindow?.suggested === true && !enquiry.timed;

    if (minimumPeriodRequests.length) {
      sections.push(gafferEmailQuoteIntro(enquiry));
      const reviews = [...new Map(lines.filter(({ line }) => line.inventoryReviewRequired)
        .map(({ line }) => [line.listingId, spokenPackingReview(line.displayTitle || line.title, line.verifiedContents ?? [])])).values()];
      if (reviews.length) sections.push(reviews.join(" "));
    } else if (configurationConflicts.length) {
      sections.push(configurationConflicts.map(request => {
        const conflict = request.configurationConflict!;
        const offer = link(conflict.title, conflict.slug);
        const contents = conflict.verifiedContents.length
          ? ` It includes ${conflict.verifiedContents.join(", ")}.`
          : " I don't have verified details of its included contents yet.";
        const unavailable = conflict.availableUnits === 0;
        const stock = enquiry.timed
          ? conflict.availableUnits === null
            ? "I couldn't verify stock for your selected times."
            : conflict.availableUnits > 0
              ? `${conflict.availableUnits} of this package ${conflict.availableUnits === 1 ? "is" : "are"} available for your selected times.`
              : "This package isn't available for your selected times."
          : unavailable
            ? `I couldn't find this package in stock for ${period}.`
            : "I need your pickup and return times before I can confirm availability.";
        const price = unavailable ? "" : ` One listing is ${gbp(conflict.total)} for ${enquiry.days === 1 ? "the day" : `${enquiry.days} days`}.`;
        const next = unavailable
          ? "Would another time or date work, or should I check another package with the same model?"
          : "Would you accept this package?";
        const partial = typeof request.fulfilled === "number" && request.fulfilled > 0
          ? `I can supply ${request.fulfilled} of the ${request.quantity} requested ${subjectLabel(request)}. For the rest, `
          : "";
        return `${partial}${partial ? "the" : "The"} ${subjectLabel(request)} is listed as ${offer}, with a different package configuration.${contents} ${stock}${price} ${next}`;
      }).join("\n\n"));
    } else if (enquiry.estimated) {
      const options = lines.filter(({ line }) => !line.alternative).map(({ line }) => {
        const card = rows.find(row => String(row?.item?.listingId) === line.listingId);
        const item = card?.item;
        if (!item || !line.slug) return "";
        const price = Number.isFinite(item.catalogueDaily) && item.catalogueDaily > 0
          ? ` The standard one-day equipment rate is ${gbp(item.catalogueDaily)}${item.minimumRentalDays > 1 ? ` per day, with a ${item.minimumRentalDays}-day minimum` : ""}.`
          : "";
        const contents = Array.isArray(item.catalogueIncluded) && item.catalogueIncluded.length
          ? ` Owner-confirmed contents: ${item.catalogueIncluded.join(", ")}.`
          : " I don't have confirmed included-item details for this listing yet.";
        return `${link(line.displayTitle || line.title, line.slug)}.${price}${contents}`;
      }).filter(Boolean);
      if (options.length) sections.push(options.join("\n\n"));
      sections.push(`That is a catalogue rate, not a final quote; the rental period and any same-day fee can change the price. Availability has not been checked. What dates and pickup and return times would suit for ${requested}?`);
    } else if (enquiry.availabilityIssue === "no_common_window") {
      sections.push(`I couldn't find one pickup and return window for all the gear on ${period}. Could you move either time?`);
    } else if (unresolved.length) {
      const names = unresolved.map(request => `${request.quantity} × ${subjectLabel(request)}`).join(", ");
      const requestedWindow = enquiry.timed ? `, with ${pickupWindow} and ${returnWindow}` : "";
      const retry = enquiry.timed
        ? "Reply if you'd like me to recheck the same rental times."
        : "Reply with your pickup and return times and I can recheck those dates.";
      sections.push(`${confirmed.length ? `I can supply ${confirmed.join(", ")}. ` : ""}I couldn't verify stock for ${names} on ${period}${requestedWindow}, so I can't confirm those quantities yet. ${retry}`);
    } else if (enquiry.availabilityIssue === "combined_stock_changed") {
      const status = enquiry.requests.map(request => request.fulfilled === 0
        ? `none of the ${request.quantity} requested ${subjectLabel(request)}`
        : request.fulfilled !== null && request.fulfilled < request.quantity
          ? `${request.fulfilled} of the ${request.quantity} requested ${subjectLabel(request)}`
          : request.fulfilled !== null ? `${request.fulfilled} × ${subjectLabel(request)}` : "").filter(Boolean).join(", ");
      const short = enquiry.requests.reduce((sum, request) => sum + Math.max(0, request.quantity - (request.fulfilled ?? 0)), 0);
      sections.push(`The final stock check for ${period} confirmed ${status}${short ? `; we're short by ${short}` : ""}. Would another time work?`);
    } else if (compactSingleItemQuote && enquiry.total !== null && !enquiry.timed) {
      const line = lines[0].line;
      const item = link(line.displayTitle || line.title, line.slug);
      const duration = enquiry.days === 1 ? "the day" : `${enquiry.days} days`;
      const window = enquiry.availabilityWindow?.suggested
        ? `A possible window is pickup at ${enquiry.availabilityWindow.pickupTime} and return at ${enquiry.availabilityWindow.returnTime}; I’ll confirm availability once you tell me those times suit.`
        : "What pickup and return times should I check?";
      const card = rows.find(row => String(row?.item?.listingId) === line.listingId);
      const discountNote = enquiry.days > 1 && Number.isFinite(card?.item?.saved) && card.item.saved > 0
        ? " The multi-day rate is already included."
        : "";
      sections.push(`The ${item} would be ${quoteAmount(enquiry)} for ${duration} on ${period}. ${window}${discountNote}`);
    } else if (compactSingleItemQuote && enquiry.total !== null) {
      const line = lines[0].line;
      const item = link(line.displayTitle || line.title, line.slug);
      const availability = enquiry.availabilityWindow
        ? `The ${item} is available on ${period}. I can offer pickup at ${enquiry.availabilityWindow.pickupTime} and return at ${enquiry.availabilityWindow.returnTime}. Would that work for you?`
        : `The ${item} is available on ${period}. Pickup at ${enquiry.pickupTime} and return at ${enquiry.returnTime} both work.`;
      const card = rows.find(row => String(row?.item?.listingId) === line.listingId);
      const discountNote = enquiry.days > 1 && Number.isFinite(card?.item?.saved) && card.item.saved > 0
        ? " The multi-day rate is already included."
        : "";
      sections.push(`${availability} Gear hire is ${quoteAmount(enquiry)} for ${enquiry.days === 1 ? "the day" : `${enquiry.days} days`}.${discountNote}`);
    } else if (suggestedDateOnlyWindow) {
      const coverage = enquiry.requests.map(request => request.fulfilled === request.quantity
        ? `${request.quantity} × ${subjectLabel(request)}`
        : request.fulfilled === null
          ? `stock not verified for ${request.quantity} × ${subjectLabel(request)}`
          : `${request.fulfilled} of ${request.quantity} requested ${subjectLabel(request)}`).join(", ");
      const listingNames = [...new Set(lines.map(({ line }) => link(line.displayTitle || line.title, line.slug)))];
      const listings = listingNames.length ? ` The matching listing${listingNames.length === 1 ? " is " : "s are "}${listingNames.join(", ")}.` : "";
      const estimate = enquiry.total === null ? "" : ` Indicative gear hire is ${quoteAmount(enquiry)} for ${enquiry.days} rental day${enquiry.days === 1 ? "" : "s"}.`;
      const window = enquiry.availabilityWindow!;
      sections.push(`The date-only check covers ${coverage} on ${period}.${listings}${estimate} A possible window is pickup at ${window.pickupTime} and return at ${window.returnTime}. Would that suit? I'll confirm availability once you confirm those times.`);
    } else if (enquiry.availabilityWindow) {
      const window = enquiry.availabilityWindow;
      const option = hasAlternative ? "I found an alternative that fits" : `I have ${requested} available`;
      sections.push(`${option} on ${period}. The available window is pickup at ${window.pickupTime} and return at ${window.returnTime}. Would that work for you?`);
    } else if (enquiry.stockVerified && partial.length) {
      const unavailable = partial.filter(request => request.fulfilled === 0);
      if (unavailable.length === partial.length && !confirmed.length) {
        sections.push(`I couldn't find ${unavailable.map(subjectLabel).join(", ")} available on ${period}. Are your dates flexible?`);
      } else {
        const coverage = partial.map(request => `${request.fulfilled ?? 0} of the ${request.quantity} requested ${subjectLabel(request)}`).join(", ");
        const short = partial.reduce((sum, request) => sum + request.quantity - (request.fulfilled ?? 0), 0);
        const supplied = confirmed.length ? `${confirmed.join(", ")} are available. ` : "";
        sections.push(`${supplied}I can supply ${coverage}${short ? `; I'm short by ${short}` : ""} on ${period}. Are your dates flexible?`);
      }
    } else if (enquiry.stockVerified && hasAlternative) {
      sections.push(`I found an available alternative for ${period}. Would you like to consider it?`);
    } else if (enquiry.stockVerified && enquiry.complete) {
      sections.push(enquiry.timeWindowPricingConservative
        ? `I have ${requested} available on ${period}. I checked ${pickupWindow} and ${returnWindow}.`
        : enquiry.timed
          ? `Yes, ${requested} is available for ${period}. Pickup at ${enquiry.pickupTime} and return at ${enquiry.returnTime} work.`
          : `I have ${requested} available on ${period}. What pickup and return times would suit you?`);
    } else if (!enquiry.timed) {
      sections.push(`I can check ${requested} for ${period}. What pickup and return times do you have in mind?`);
    } else {
      sections.push(`I couldn't confirm ${requested} for ${period}. Would a different time work?`);
    }

    const bundled = enquiry.requests.filter(request => request.includedInListingId).map(request => subjectLabel(request));
    if (bundled.length) sections.push(`${bundled.join(" and ")} ${bundled.length === 1 ? "is" : "are"} included in the listed kit; there is no additional charge for ${bundled.length === 1 ? "it" : "them"}.`);

    if (enquiry.timeWindowPricingConservative && !minimumPeriodRequests.length && enquiry.total !== null) {
      sections.push("I've priced the full time windows for the listed gear. The final total may be lower once you choose exact times.");
    }

    if (lines.length && !enquiry.estimated && !compactSingleItemQuote && !suggestedDateOnlyWindow) {
      const lineText = lines.map(({ request, line }) => {
        const suppliedUnits = typeof line.providedUnits === "number" && Number.isSafeInteger(line.providedUnits) ? line.providedUnits : line.quantity;
        const packNote = suppliedUnits > line.quantity ? ` (one listing supplies ${suppliedUnits} × ${subjectLabel(request)})` : "";
        const alternative = line.alternative ? " (alternative; please confirm)" : "";
        const duration = enquiry.days === 1 ? "for the day" : `for ${enquiry.days} days`;
        return `${line.quantity} × ${link(line.displayTitle || line.title, line.slug)}: ${gbp(line.total)} ${duration}${alternative}${packNote}`;
      });
      sections.push(lineText.join("\n"));
      if (!minimumPeriodRequests.length) {
        const contentNotes = lines.flatMap(({ line }) => line.inventoryReviewRequired
          ? [spokenPackingReview(line.displayTitle || line.title, line.verifiedContents ?? [])]
          : []);
        if (contentNotes.length) sections.push(contentNotes.join("\n"));
        if ((enquiry.timeWindowPricingConservative || lines.length > 1 || enquiry.requests.length > 1 || !enquiry.complete || (enquiry.sameDayFee ?? 0) > 0) && enquiry.total !== null) {
          const totalLabel = enquiry.timeWindowPricingConservative
            ? enquiry.complete && !hasAlternative ? "Maximum hire cost" : "Maximum hire for the listed gear"
            : hasAlternative ? "Total for this option" : enquiry.complete ? "Total gear hire" : "Confirmed gear hire";
          sections.push(`${totalLabel}: ${quoteAmount(enquiry)} for ${enquiry.days} day${enquiry.days === 1 ? "" : "s"}.`);
        } else if (lines.length === 1 && enquiry.days > 1) {
          const card = rows.find(row => String(row?.item?.listingId) === lines[0].line.listingId);
          if (Number.isFinite(card?.item?.saved) && card.item.saved > 0) sections.push(`The multi-day discount is already included.`);
        }
      }
    }

    if (enquiry.recommendedAddOn) {
      const addOn = enquiry.recommendedAddOn;
      sections.push(`If useful, ${link(addOn.title, addOn.slug)} ${addOn.fitNote}. ${addOn.sameDayFeeApplies ? `Its equipment price is ${gbp(addOn.total)} before the same-day fee and any eligible savings` : `It adds ${gbp(addOn.total)}`} for ${addOn.days} day${addOn.days === 1 ? "" : "s"} and isn't included above.`);
    }
    const clarification = enquiry.requests.find(request => request.quantityUnit);
    if (clarification) sections.push(`How many complete ${clarification.quantityUnit} would you like?`);
    if (enquiry.alternativeBudgetNeedsBasis) sections.push("Is your alternative budget per day, per item, or for the full rental? I haven't checked alternatives against it yet.");
    const extraAnswer = sanitizeQuoteSupplementalAnswer(supplementalBody, customerText);
    if (extraAnswer) sections.push(extraAnswer);
    if (preparedBasketUrl) {
      const chooseTimes = !enquiry.timed || enquiry.pickupTimeWindow || enquiry.returnTimeWindow;
      const label = minimumRentalBasketLines(enquiry)
        ? chooseTimes ? "Review the later return and choose times" : "Review this option and its later return"
        : chooseTimes ? "Review your gear and choose times" : "Review your gear and continue to checkout";
      basketLinkSection(label);
    }
    else if (lines.length && enquiry.timed) sections.push("Availability is checked again when you book.");
  } else {
    const text = modelBody;
    const ungroundedQuote = /(?:your rental enquiry|indicative proposal|provisional gear quote|equipment options? and stock checked|quantity not yet confirmed|proposed alternative|multi[ -]day rates per unit|rate ladder)/i.test(text) ||
      /£\s?\d/.test(text) && /\b(?:rental|gear|hire|quote|price|stock|availability|available)\b/i.test(text);
    const kitRecommendation = rows.some(card => /^Kit\b/i.test(String(card?.reason ?? "")));
    const rentalDateMentioned = /\b(?:20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(customer);
    const rentalRequestWithoutQuote = requestedModels.length > 0 &&
      (rentalDateMentioned || /\b(?:rent|hire|book|quote|price|cost|available|availability|rental)\b/i.test(customer));
    const options = emailCardOptions(rows);
    const optionLine = (card: any, suppressUnconfirmedStock = false) => {
      const item = card.item;
      const price = Number.isFinite(item.perDay) ? `£${gbp(item.perDay).replace(/^£/, "")}/day` : "";
      const requestedMicKits = Number.isSafeInteger(item.requestedMicKitCount) && item.requestedMicKitCount > 0 ? item.requestedMicKitCount : null;
      const available = Number.isSafeInteger(item.availableUnits) ? item.availableUnits : null;
      const count = suppressUnconfirmedStock && item.needsTimes ? "" : requestedMicKits !== null
        ? available === null ? `${requestedMicKits} complete mic kits requested; stock not confirmed`
          : available >= requestedMicKits ? `${available} complete mic kits available`
            : `${available} of ${requestedMicKits} complete mic kits available; short by ${requestedMicKits - available}`
        : available !== null && available > 0 ? `${available} available` : "";
      return `${link(String(item.title ?? "Gear option"), String(item.slug ?? ""))}${price ? `: ${price}` : ""}${count ? ` (${count})` : ""}`;
    };
    if (kitRecommendation) {
      if (text) sections.push(text);
      if (options.length) {
        sections.push("Here are some catalogue starting points for your kit:\n" + options.map(card => optionLine(card, true)).join("\n"));
        const days = options[0]?.item?.days;
        const comparableDays = Number.isSafeInteger(days) && days > 0 && options.every(card => card.item.days === days);
        const groundedTotals = comparableDays && options.every(card => Number.isFinite(card.item.total) && card.item.estimated !== true);
        if (groundedTotals) {
          const total = options.reduce((sum, card) => sum + card.item.total, 0);
          const timingNote = options.some(card => card.item.needsTimes)
            ? "This is provisional; exact pickup and return times are needed to confirm the billed duration, availability and final total."
            : "Availability is checked again when you book.";
          sections.push(`Indicative gear-only estimate for these listed components (${days} rental day${days === 1 ? "" : "s"}): ${gbp(total)}. ${timingNote}`);
        }
        basketLinkSection("Pick your dates and review this kit");
      } else {
        sections.push("I couldn't pull together catalogue suggestions in this pass. Which parts of the kit should I prioritise: camera, lenses, lighting or audio?");
      }
      const independentAnswer = sanitizeQuoteSupplementalAnswer(supplementalBody, customer);
      if (independentAnswer) sections.push(independentAnswer);
    } else if (ungroundedQuote || rentalRequestWithoutQuote) {
      const requestedItem = requestedModels.length === 1 ? `the ${requestedModels[0].toUpperCase()}` : "your requested gear";
      const hasTime = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b|\b(?:[01]?\d|2[0-3])\s*(?:am|pm)\b|\b(?:at|around|about)\s+(?:[01]?\d|2[0-3])\b/i.test(customer);
      const nextStep = rentalDateMentioned
        ? hasTime
          ? "I couldn't verify the exact listing and live stock for that window in this reply, so I won't quote a substitute."
          : "What pickup and return times should I check for that date? I’ll confirm the exact listing, live stock and gear-only price."
        : "What rental dates and pickup and return times should I check? I’ll confirm the exact listing, live stock and gear-only price.";
      sections.push(`I have your request for ${requestedItem}. ${nextStep}`);
      const independentAnswer = sanitizeQuoteSupplementalAnswer(supplementalBody, customer) || sanitizeQuoteSupplementalAnswer(text, customer);
      if (independentAnswer) sections.push(independentAnswer);
    } else {
      if (text) sections.push(text);
      if (options.length) {
        sections.push(options.map(card => optionLine(card)).join("\n"));
        basketLinkSection("Pick your dates and review this gear");
      }
    }
  }

  const rawReply = sections.filter(Boolean).join("\n\n");
  const publicReply = stripInternalRouteDiagnostics(rawReply);
  const meaningfulReply = publicReply.split("\n").some(line => line.trim() && !/^Hi [^,]+,$/i.test(line.trim()));
  if (!meaningfulReply && hasInternalRouteDiagnostics(rawReply)) {
    return [publicReply, "I couldn’t open one of the links. Tell me what you need and I’ll help."].filter(Boolean).join("\n\n");
  }
  if (!meaningfulReply && reply.trim() && !modelBody) {
    return [publicReply, "I couldn’t put together an answer this time. Reply here and I’ll check again."].filter(Boolean).join("\n\n");
  }
  return publicReply;
}

/** Use only a booking from the trusted email claim context for this action link. */
export function ensureEmailRentalConversationLink(reply: string, bookingId?: string): string {
  const destination = `https://dbcinemarentals.com${accountAccessDestination(bookingId, "chat")}`;
  // The model must not choose the account or rental that this action opens.
  const text = String(reply ?? "").trim()
    .replace(/\[[^\]]*\]\((?:https?:\/\/dbcinemarentals\.com)?\/account(?:\?[^\s)]*)?#chat\)|(?:https?:\/\/dbcinemarentals\.com)?\/account(?:\?[^\s)]*)?#chat/gi, "")
    .trim();
  const label = bookingId ? "Continue in your rental chat" : "Continue in your website chat";
  return [text, `[${label}](${destination})`].filter(Boolean).join("\n\n");
}

/** Every place a provider might put the recipient address. */
export function recipientCandidates(msg: any): unknown[] {
  return [
    msg?.to,
    msg?.To,
    msg?.envelope?.to,
    msg?.OriginalRecipient,
    msg?.recipient,
    msg?.headers?.to,
  ];
}

/** Providers disagree on where the plain-text body lives. */
export function plainBody(msg: any): string {
  const candidates = [msg?.text, msg?.TextBody, msg?.plain, msg?.["body-plain"]];
  return candidates.find((candidate): candidate is string => typeof candidate === "string" && candidate.trim().length > 0) ?? "";
}
import { equipmentModelTokens, equipmentOfferLabel, explicitEquipmentQuantityNearModel, normalizeEquipmentQuantityAnswers, relativeEquipmentQuantity } from "../../shared/equipmentIdentity";
import { alternativeBudgetCapsInConversation, alternativeBudgetConsentHistory, alternativeBudgetNeedsBasis, alternativeQuoteWithinBudget, alternativesAllowedForSubject, alternativesAllowedInConversation, clarifiedCategoryQuantities, clarifiedRelativeEquipmentQuantity, explicitModelAdditionChain, explicitSingleModelReaddition, explicitSingleModelRemoval, explicitSingleModelReplacement, explicitlyAllowsAlternatives, gafferEmailQuoteIntro, gafferQuotePriceBreakdown, isExplicitAdditiveModelFollowUp, minimumRentalBasketLines, sanitizeQuoteSupplementalAnswer } from "../../shared/gafferEmailQuote";
import { spokenPackingReview } from "./voiceQuoteFormatting";

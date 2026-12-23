const GREETING_ONLY = /^(?:(?:the )?(?:agent|assistant|gaffer)\s+(?:greeted|welcomed|said hello to)\s+(?:(?:the )?(?:caller|customer|user|renter)|them|him|her)(?:\s+(?:at the (?:start|beginning)(?: of the call)?|and introduced (?:itself|himself|herself|themselves)))?|(?:the )?(?:call|conversation)\s+(?:began|started)\s+with\s+(?:a |an )?(?:greeting|introduction|greetings and introductions))\s*[.!]?$/i;
const GREETING_PREFIX = /^((?:the )?(?:agent|assistant|gaffer))\s+(?:greeted|welcomed|said hello to)\s+(?:(?:the )?(?:caller|customer|user|renter)|them|him|her)\s+and\s+(?:introduced (?:itself|himself|herself|themselves)\s+and\s+)?(?=\w)/i;
const EXPLICIT_SUBJECT = /^(?:(?:the\s+)?(?:caller|customer|user|renter|agent|assistant|gaffer|(?:[a-z]+\s+)?team)|they|he|she)\b/i;
const EXPLICIT_NAMED_ACTOR = /^(?:(?:Mr|Mrs|Ms|Dr)\.?\s+)?[\p{Lu}][\p{L}'’.-]*(?:\s+[\p{Lu}][\p{L}'’.-]*){0,2}\s+(?:asked|requested|wants?|would like|needs?|plans?|hopes?|confirmed|explained|sent|offered|checked|quoted|created|shared|booked|cancelled|processed|advised|provided|retried|escalated|followed up|resolved)\b/u;
const GREETING_CONTINUATION = /^(?:confirmed|explained)\s+(?:the|that)\b/i;
const SOCIAL_ONLY = /^(?:(?:the )?(?:caller|customer|user|renter)\s+(?:greeted|said hello to|thanked|said goodbye to)\s+(?:the )?(?:agent|assistant|gaffer)|(?:the )?(?:agent|assistant|gaffer)\s+(?:thanked|said goodbye to)\s+(?:the )?(?:caller|customer|user|renter)|(?:the )?(?:caller|customer|user|renter|agent|assistant|gaffer)\s+(?:said goodbye|ended the call)|(?:the )?(?:caller|customer|user|renter)\s+and\s+(?:the )?(?:agent|assistant|gaffer)\s+exchanged\s+(?:greetings|pleasantries))\s*[.!]?$/i;
const INTRODUCTION_ONLY = /^(?:the )?(?:agent|assistant|gaffer)\s+introduced\s+(?:itself|himself|herself|themselves)(?:\s+to\s+(?:the )?(?:caller|customer|user|renter))?\s*[.!]?$/i;
const GENERIC_HEADING = /^(?:(?:call|conversation)\s+(?:summary|overview)|summary|overview|key (?:points|takeaways))\s*:?$/i;
const NAMED_GREETING = /^(?:the )?(?:agent|assistant|gaffer)\s+(?:greeted|welcomed|said hello to)\s+([^!?]+?)(?:\s+and introduced (?:itself|himself|herself|themselves))?\s*[.!]?$/i;
const PROPER_NAME = /^(?:(?:Mr|Mrs|Ms|Dr)\.?\s+)?\p{Lu}[\p{L}'’.-]*(?:\s+\p{Lu}[\p{L}'’.-]*){0,2}$/u;
const OPERATIONAL_WORD = /\b(?:availability|available|booking|cancel(?:led|lation)?|collection|confirmed|cost|delivery|deposit|equipment|extension|invoice|paid|payment|pending|pickup|price|quote|refund|rental|resolution|return|time|verification|verified)\b/i;
const THANKS_ONLY = /^(?:(?:the )?(?:caller|customer|user|renter)\s+thanked\s+(?:the )?(?:agent|assistant|gaffer)|(?:the )?(?:agent|assistant|gaffer)\s+thanked\s+(?:the )?(?:caller|customer|user|renter))\s+for\s+(?:the|their|his|her)\s+(?:help|time|assistance)\s*[.!]?$/i;

function namedGreetingOnly(point: string): boolean {
  const name = NAMED_GREETING.exec(point)?.[1]?.trim();
  return !!name && PROPER_NAME.test(name) && !OPERATIONAL_WORD.test(name);
}

export function callSummaryPoints(summary: string | null | undefined): string[] {
  if (typeof summary !== "string" || !summary.trim()) return [];
  const points = summary
    .split(/\n+/)
    .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").trim().replace(/^#{1,6}\s+/, ""))
    .flatMap((part) => part.split(/(?<!\bMr\.)(?<!\bMrs\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bProf\.)(?<!\bSt\.)(?<!\b[eE]\.[gG]\.)(?<!\b[iI]\.[eE]\.)(?<=[.!?])\s+(?=[A-Z])/))
    .filter((part) => part.length > 0 && !GENERIC_HEADING.test(part) && !GREETING_ONLY.test(part) && !SOCIAL_ONLY.test(part) && !INTRODUCTION_ONLY.test(part) && !THANKS_ONLY.test(part) && !namedGreetingOnly(part))
    .map((part) => {
      const greeting = GREETING_PREFIX.exec(part);
      if (!greeting) return part;
      const continuation = part.slice(greeting[0].length);
      if (EXPLICIT_SUBJECT.test(continuation) || EXPLICIT_NAMED_ACTOR.test(continuation)) return continuation;
      if (GREETING_CONTINUATION.test(continuation)) return `${greeting[1]} ${continuation}`;
      // Other continuations can introduce a new actor, so preserve the source sentence.
      return part;
    })
    .map((part) => part.replace(/^./, (character) => character.toUpperCase()));
  const seen = new Set<string>();
  return points.filter((point) => {
    const key = point.replace(/\s+/g, " ").replace(/[.!]+$/, "").toLocaleLowerCase("en-GB");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function preferredCallSummaryPoints(listSummary: string | null | undefined, detailSummary: string | null | undefined): string[] {
  return callSummaryPoints(detailSummary === undefined ? listSummary : detailSummary);
}

export type CallSummarySection = {
  id: "intent" | "facts" | "actions" | "next" | "open" | "notes";
  label: string;
  points: string[];
};

const SUMMARY_SECTION_RULES: Array<{ id: CallSummarySection["id"]; label: string; matches: RegExp }> = [
  { id: "open", label: "Still open", matches: /\b(?:pending|awaiting|unresolved|unconfirmed|not confirmed|not yet|could not|failed|needs? (?:a )?(?:reply|follow[- ]?up|review|approval|action|confirmation)|requires? (?:human|review|approval)|will confirm|to be confirmed|unknown|escalat(?:ed|ion))\b/i },
  { id: "intent", label: "Renter intent", matches: /\b(?:caller|customer|renter|user|they|he|she)\s+(?:asked|requested|wants?|would like|needs?|plans?|hopes?|is trying|tried to|intends? to)\b|\b(?!Gaffer\b|Agent\b|Assistant\b|Team\b|Booking\b|Rental\b|Pickup\b|Delivery\b)(?:[A-Z][\p{L}'’.-]*(?:\s+[A-Z][\p{L}'’.-]*){0,2})\s+(?:asked|requested|wants?|would like|needs?|plans?|hopes?)\b/u },
  { id: "next", label: "Next steps", matches: /\b(?:agreed\s+next\s+steps?|next\s+steps?(?:\s+(?:is|are))?|agreed\s+follow[- ]?up)\b|\b(?:(?:the )?(?:caller|customer|renter|user|agent|assistant|gaffer|team)|we|they|he|she)\s+(?:will|plans? to|agreed to|should|needs? to|must|has to|is going to|is expected to)\s+(?:send|provide|confirm|reply|call|collect|return|upload|review|pay|check|choose|decide|book|cancel|contact|sign|update|complete|share|submit|email|arrive|bring|drop off|pick up)\b/i },
  { id: "actions", label: "Actions taken", matches: /\b(?:gaffer|agent|assistant|team|we)\s+(?:sent|offered|checked|quoted|created|shared|confirmed|found|suggested|booked|cancelled|processed|explained|advised|provided|retried|escalated|followed up|resolved)\b/i },
  { id: "facts", label: "Key facts", matches: /\b(?:booking|rental|pickup|return|delivery|payment|price|quote|verification|account|equipment|item|camera|lens|date|time|postcode|invoice|refund|credit|membership)\b/i },
];

const SUMMARY_STATUS_TOPICS: Array<{ id: string; matches: RegExp }> = [
  { id: "pickup", matches: /\b(?:pickup|collection|handover)\b/i },
  { id: "return", matches: /\breturn\b/i },
  { id: "delivery", matches: /\b(?:delivery|courier)\b/i },
  { id: "verification", matches: /\b(?:verification|didit|identity|selfie|proof of address|documents?)\b/i },
  { id: "address-proof", matches: /\b(?:proof of address|address (?:proof|document|verification))\b/i },
  { id: "photo-id", matches: /\b(?:photo[ -]?id|identity document|passport|driv(?:ing|er['’]?s) licen[cs]e)\b/i },
  { id: "selfie", matches: /\b(?:selfie|liveness(?: check| recording| verification)?)\b/i },
  { id: "payment", matches: /\b(?:payment|charge|transaction)\b/i },
  { id: "refund", matches: /\b(?:refund|credit)\b/i },
  { id: "invoice", matches: /\binvoice\b/i },
  { id: "booking", matches: /\b(?:booking|rental)\b/i },
  { id: "account", matches: /\b(?:account|sign[- ]?in|login)\b/i },
  { id: "follow-up", matches: /\b(?:follow[- ]?up|reply|contact)\b/i },
];

const RESOLVED_STATUS = /\b(?:resolved|completed|cleared|paid|confirmed|approved|sent|delivered|refunded|returned|cancelled|canceled|fixed|closed|recovered|succeeded)\b/gi;
const NONFINAL_RESOLUTION_PREFIX = /\b(?:not|never|yet|no longer|will|would|should|could|can|may|might|must|to)\s+(?:(?:already|later|soon)\s+)?(?:be(?:en)?\s+)?$/i;
const NEGATED_OPEN_STATUS = /\b(?:no longer|not anymore|not(?: currently)?|isn't|aren't|wasn't|weren't)\s+(?:pending|awaiting|unresolved|unconfirmed|unknown|failed|open)\b/i;
const COMPLETED_SEND_SUBJECT = /\b(?:invoice|follow[- ]?up(?:\s+(?:email|message))?)\s+(?:(?:has been|was|is|got|had been)\s+)?(?:already\s+)?$/i;
const COMPLETED_SEND_OBJECT = /^\s+(?:(?:the|an?|their)\s+)?(?:invoice|follow[- ]?up(?:\s+(?:email|message))?)\b(?!\s+(?:reminder|link|request)\b)/i;

function expandStatusContractions(point: string): string {
  return point.replace(/\b(has|have|had|is|are|was|were|does|do|did|could|would|should)n['’]t\b/gi, "$1 not")
    .replace(/\bcan(?:not|['’]t)\b/gi, "can not").replace(/\bwon['’]t\b/gi, "will not");
}

function hasNegatedResolution(point: string): boolean {
  const expanded = expandStatusContractions(point);
  return /\b(?:not|never)\s+(?:(?:yet|been|be|fully|actually)\s+){0,3}(?:resolved|completed|cleared|paid|confirmed|approved|sent|delivered|refunded|returned|cancelled|canceled|fixed|closed|recovered|succeeded)\b/i.test(expanded);
}

function latestOpenStatusIndex(point: string): number {
  const openPattern = new RegExp(SUMMARY_SECTION_RULES[0].matches.source, "gi");
  let latest = -1;
  for (const match of point.matchAll(openPattern)) {
    const before = point.slice(Math.max(0, match.index! - 24), match.index! + match[0].length);
    // “No longer pending” is a resolved state; “not yet confirmed” remains open.
    if (NEGATED_OPEN_STATUS.test(before)) continue;
    latest = match.index!;
  }
  return latest;
}

function latestResolvedStatusIndex(point: string): number {
  point = expandStatusContractions(point);
  let latest = -1;
  for (const match of point.matchAll(RESOLVED_STATUS)) {
    const position = match.index!;
    const before = point.slice(Math.max(0, position - 48), position);
    if (NONFINAL_RESOLUTION_PREFIX.test(before)) continue;
    // A conditional statement cannot establish that the task is complete.
    if (/\b(?:if|unless|once|when|provided that)\b/i.test(point)) continue;
    if (match[0].toLowerCase() === "sent") {
      // Sending a link or reminder does not complete the underlying rental task.
      if (statusTopics(point).size !== 1) continue;
      const after = point.slice(position + match[0].length);
      if (!COMPLETED_SEND_SUBJECT.test(before) && !COMPLETED_SEND_OBJECT.test(after)) continue;
    }
    latest = position;
  }
  return latest;
}

function statusTopics(point: string): Set<string> {
  const topics = new Set(SUMMARY_STATUS_TOPICS.filter((topic) => topic.matches.test(point)).map(({ id }) => id));
  if (topics.size > 1) topics.delete("booking");
  if (topics.has("refund")) topics.delete("payment");
  // Remove umbrella matches caused by the document name itself. Explicit
  // references to overall verification remain separate and cannot be cleared
  // by approval of just one component.
  const documentTopics = SUMMARY_STATUS_TOPICS.filter(topic => ["address-proof", "photo-id", "selfie"].includes(topic.id));
  if (documentTopics.some(topic => topics.has(topic.id))) {
    let remaining = point;
    for (const topic of documentTopics) remaining = remaining.replace(new RegExp(topic.matches.source, "gi"), "");
    if (!SUMMARY_STATUS_TOPICS.find(topic => topic.id === "verification")!.matches.test(remaining)) topics.delete("verification");
  }
  return topics;
}

function isStillOpen(point: string): boolean {
  if (hasNegatedResolution(point)) return true;
  const openAt = latestOpenStatusIndex(point);
  return openAt >= 0 && openAt >= latestResolvedStatusIndex(point);
}

function statusClauses(point: string): string[] {
  return point.split(/(?:[,;]\s*(?:but|however|although|while)\s*|\b(?:but|however|although|while)\b)/i);
}

function summaryBookingReferences(text: string): string {
  // Provider summaries sometimes abbreviate or expand a reference. Keep those
  // identifiers distinct too, so two unrecognised references cannot both be
  // treated as missing and incorrectly settle each other's open issues.
  return [...new Set(text.toUpperCase().match(/\bDBC-(?:R-)?[A-Z0-9]+\b/g) ?? [])].sort().join(" ");
}

function summaryAmounts(text: string): string {
  // Providers also write amounts as "GBP 50" or "50 pounds". Treating
  // those as missing could let a different payment clear an open issue.
  const amounts = text.matchAll(/(?:£\s*|\bGBP\s*)(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?(?!\d|[.,]\d)|(?<![\d.,])(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?(?!\d|[.,]\d)\s*(?:GBP\b|pounds?\b)/gi);
  return [...new Set([...amounts].map(([, prefixPounds, prefixPence, suffixPounds, suffixPence]) =>
    `${(prefixPounds ?? suffixPounds).replaceAll(",", "")}.${(prefixPence ?? suffixPence ?? "").padEnd(2, "0")}`))].sort().join(" ");
}

function summarySchedule(text: string): string {
  // Distinguish separate proposed handover times even when the booking
  // reference is absent. Normalize common 12- and 24-hour spellings.
  const times = [...text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/gi)]
    .map(([, hour, minute, meridiem, hour24, minute24]) => {
      if (hour24 !== undefined) return `${Number(hour24)}:${minute24}`;
      const h = Number(hour);
      if (h < 1 || h > 12 || (minute !== undefined && Number(minute) > 59)) return "";
      return `${h % 12 + (meridiem.toLowerCase() === "pm" ? 12 : 0)}:${minute ?? "00"}`;
    }).filter(Boolean);
  const dates = text.toLowerCase().match(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?\b/g) ?? [];
  return [...new Set(times)].sort().join(" ") + "|" + [...new Set(dates)].sort().join(" ");
}

function statusQualifier(text: string, topic: string): string {
  if (topic !== "payment" && topic !== "refund") return "";
  const qualifiers = [
    ["deposit", /\b(?:deposit|security hold)\b/i],
    ["delivery", /\b(?:delivery|courier)\b/i],
    ["membership", /\b(?:membership|subscription)\b/i],
    ["rental", /\b(?:rental|booking|original)\b/i],
    ["extension", /\b(?:extension|extend)\b/i],
    ["damage", /\b(?:damage|repair)\b/i],
  ] as const;
  return qualifiers.filter(([, pattern]) => pattern.test(text)).map(([name]) => name).join(" ");
}

// A booking, amount and topic do not identify an item-specific issue: a
// camera refund and a tripod refund can have the same value. Keep words that
// may name an item or other referent; an unfamiliar word is not proof that
// the scope is generic. This is intentionally conservative for free text.
function summaryReferent(text: string): string {
  const withoutIdentifiers = text.toLowerCase()
    .replace(/\bdbc-[a-z0-9-]+\b/gi, " ")
    .replace(/£\s*\d[\d,.]*|\bgbp\s*\d[\d,.]*|\b\d[\d,.]*\s*(?:gbp|pounds?)\b/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}\s*(?:am|pm)?\b|\b\d{1,2}\s*(?:am|pm)\b/gi, " ");
  const boilerplate = new Set([
    "a", "an", "the", "and", "or", "for", "of", "on", "at", "to", "from", "by", "with", "in", "its", "it", "this", "that", "my", "our", "their",
    "is", "are", "was", "were", "has", "have", "had", "been", "be", "still", "yet", "now", "already", "successfully", "fully", "not", "no", "longer",
    "gaffer", "agent", "assistant", "team", "caller", "customer", "renter", "user", "we", "they", "he", "she",
    "pending", "awaiting", "unresolved", "unconfirmed", "unknown", "failed", "needs", "need", "requires", "require", "review", "approval", "action", "confirmation",
    "resolved", "completed", "cleared", "paid", "confirmed", "approved", "sent", "delivered", "refunded", "returned", "cancelled", "canceled", "fixed", "closed", "recovered", "succeeded",
    "confirm", "confirming", "will", "would", "should", "could", "can", "may", "might", "must", "later", "soon", "after", "before",
    "refund", "credit", "payment", "charge", "transaction", "pickup", "collection", "handover", "return", "delivery", "courier", "verification", "didit", "identity", "selfie", "document", "documents", "invoice", "booking", "rental", "account", "follow", "up", "reply", "contact", "email", "message", "equipment", "gear", "item", "items", "time", "date",
    "deposit", "security", "hold", "membership", "subscription", "original", "extension", "extend", "damage", "repair",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "today", "tomorrow",
  ]);
  const words = withoutIdentifiers.match(/[a-z0-9]+/g) ?? [];
  const referent: string[] = [];
  for (const word of words) {
    // Keep an item suffix such as “camera A”; dropping that A would make it
    // indistinguishable from an unspecific camera. Leading articles still go.
    if (word === "a" && referent.length) referent.push(word);
    else if (!boilerplate.has(word)) referent.push(word);
  }
  // Keep repeated descriptors: two mentions may refer to two different items.
  return referent.sort().join(" ");
}

function isFinalTopicResolution(clause: string, topic: string): boolean {
  if (hasNegatedResolution(clause) || /\b(?:if|unless|once|when|provided that|failed|declined|rejected|reversed|cancelled|canceled)\b/i.test(clause)) return false;
  if (topic === "refund" && !/\b(?:refunded|returned|repaid|settled|succeeded|completed|cleared|confirmed)\b/i.test(clause)) return false;
  if (topic === "payment" && !/\b(?:paid|settled|succeeded|completed|cleared|confirmed)\b/i.test(clause)) return false;
  return latestResolvedStatusIndex(clause) >= 0 || NEGATED_OPEN_STATUS.test(clause);
}

function hasResolvedTopicStatus(point: string, pendingClause: string, topics: Set<string>, matchingOpenIssues: number): boolean {
  // A shared keyword does not establish that the same issue was resolved.
  // Keep the open point when either clause refers to multiple topics.
  if (topics.size !== 1) return false;
  const [topic] = topics;
  const pendingReferences = summaryBookingReferences(pendingClause);
  const pendingAmount = topic === "refund" || topic === "payment" ? summaryAmounts(pendingClause) : null;
  const pendingReferent = summaryReferent(pendingClause);
  const [pendingTimes, pendingDates] = summarySchedule(pendingClause).split("|");
  // Two indistinguishable open issues cannot be resolved by a single free-text
  // update. There is no transaction or item identifier in these summaries.
  if (matchingOpenIssues !== 1) return false;
  let state: "open" | "resolved" | null = null;
  for (const clause of statusClauses(point)) {
    const clauseTopics = statusTopics(clause);
    if (clauseTopics.size !== 1 || !clauseTopics.has(topic)) continue;
    if (pendingReferent !== summaryReferent(clause)) continue;
    const [clauseTimes, clauseDates] = summarySchedule(clause).split("|");
    if (pendingReferences !== summaryBookingReferences(clause) ||
        pendingDates !== clauseDates || (pendingTimes !== "" && pendingTimes !== clauseTimes) ||
        (pendingAmount !== null && (pendingAmount !== summaryAmounts(clause) ||
          statusQualifier(pendingClause, topic) !== statusQualifier(clause, topic)))) continue;
    if (isStillOpen(clause)) state = "open";
    else if (isFinalTopicResolution(clause, topic)) state = "resolved";
  }
  return state === "resolved";
}

/**
 * Adds a small amount of structure to the provider summary without removing or
 * rewriting any surviving fact. Unmatched text remains visible under Notes.
 */
export function groupCallSummaryPoints(points: string[]): CallSummarySection[] {
  const grouped = new Map<CallSummarySection["id"], string[]>([
    ["intent", []], ["facts", []], ["actions", []], ["next", []], ["open", []], ["notes", []],
  ]);
  const openCandidates = points.flatMap(statusClauses).filter(isStillOpen).map((candidate) => ({
    topics: statusTopics(candidate),
    references: summaryBookingReferences(candidate),
    referent: summaryReferent(candidate),
    amounts: summaryAmounts(candidate),
  }));
  for (const [index, point] of points.entries()) {
    const rule = hasNegatedResolution(point) ? SUMMARY_SECTION_RULES[0] :
      SUMMARY_SECTION_RULES.find((candidate) => candidate.matches.test(point));
    if (rule?.id === "open") {
      const clauses = statusClauses(point);
      const laterPoints = points.slice(index + 1);
      const hasCurrentIssue = clauses.some((clause, clauseIndex) => {
        if (!isStillOpen(clause)) return false;
        const topics = statusTopics(clause);
        const updates = [...clauses.slice(clauseIndex + 1), ...laterPoints];
        const [topic] = topics;
        const references = summaryBookingReferences(clause);
        const referent = summaryReferent(clause);
        const amounts = summaryAmounts(clause);
        const matchingOpenIssues = topics.size === 1 ? openCandidates.filter(candidate => {
          return candidate.topics.has(topic) &&
            (!candidate.references || !references || candidate.references === references) &&
            (!candidate.referent || !referent || candidate.referent === referent) &&
            (!(topic === "refund" || topic === "payment") || !candidate.amounts || !amounts || candidate.amounts === amounts);
        }).length : 0;
        return !updates.some(update => hasResolvedTopicStatus(update, clause, topics, matchingOpenIssues));
      });
      if (!hasCurrentIssue) {
        grouped.get("facts")?.push(point);
        continue;
      }
    }
    grouped.get(rule?.id ?? "notes")?.push(point);
  }
  const sections: CallSummarySection[] = [
    { id: "intent", label: "Renter intent", points: grouped.get("intent") ?? [] },
    { id: "facts", label: "Key facts", points: grouped.get("facts") ?? [] },
    { id: "actions", label: "Actions taken", points: grouped.get("actions") ?? [] },
    { id: "next", label: "Next steps", points: grouped.get("next") ?? [] },
    { id: "open", label: "Still open", points: grouped.get("open") ?? [] },
    { id: "notes", label: "Call notes", points: grouped.get("notes") ?? [] },
  ];
  return sections.filter((section) => section.points.length > 0);
}

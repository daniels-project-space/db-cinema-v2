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
  let latest = -1;
  for (const match of point.matchAll(RESOLVED_STATUS)) {
    const position = match.index!;
    const before = point.slice(Math.max(0, position - 48), position);
    if (NONFINAL_RESOLUTION_PREFIX.test(before)) continue;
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
  return topics;
}

function isStillOpen(point: string): boolean {
  const openAt = latestOpenStatusIndex(point);
  return openAt >= 0 && openAt >= latestResolvedStatusIndex(point);
}

function statusClauses(point: string): string[] {
  return point.split(/(?:[,;]\s*(?:but|however|although|while)\s*|\b(?:but|however|although|while)\b)/i);
}

function summaryBookingReferences(text: string): string {
  return [...new Set(text.toUpperCase().match(/\bDBC-(?:R-)?[A-Z0-9]{8}\b/g) ?? [])].sort().join(" ");
}

function summaryAmounts(text: string): string {
  return [...new Set([...text.matchAll(/£\s*(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?(?!\d|\.\d)/g)].map(([, pounds, pence]) =>
    `${pounds.replaceAll(",", "")}.${(pence ?? "").padEnd(2, "0")}`))].sort().join(" ");
}

function hasResolvedTopicStatus(point: string, pendingClause: string, topics: Set<string>): boolean {
  // A shared keyword does not establish that the same issue was resolved.
  // Keep the open point when either clause refers to multiple topics.
  if (topics.size !== 1) return false;
  const [topic] = topics;
  const pendingReferences = summaryBookingReferences(pendingClause);
  const pendingAmount = topic === "refund" || topic === "payment" ? summaryAmounts(pendingClause) : null;
  let state: "open" | "resolved" | null = null;
  for (const clause of statusClauses(point)) {
    const clauseTopics = statusTopics(clause);
    if (clauseTopics.size !== 1 || !clauseTopics.has(topic)) continue;
    if (pendingReferences !== summaryBookingReferences(clause) ||
        (pendingAmount !== null && pendingAmount !== summaryAmounts(clause))) continue;
    if (isStillOpen(clause)) state = "open";
    else if (latestResolvedStatusIndex(clause) >= 0 || NEGATED_OPEN_STATUS.test(clause)) state = "resolved";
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
  for (const [index, point] of points.entries()) {
    const rule = SUMMARY_SECTION_RULES.find((candidate) => candidate.matches.test(point));
    if (rule?.id === "open") {
      const clauses = statusClauses(point);
      const laterPoints = points.slice(index + 1);
      const hasCurrentIssue = clauses.some((clause, clauseIndex) => {
        if (!isStillOpen(clause)) return false;
        const topics = statusTopics(clause);
        const updates = [...clauses.slice(clauseIndex + 1), ...laterPoints];
        return !updates.some(update => hasResolvedTopicStatus(update, clause, topics));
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

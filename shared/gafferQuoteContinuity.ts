export type GafferHistoryMessage = { role?: string; content?: unknown };

const TOPIC_SWITCH = /\b(?:verification|verify|identity|document|sign\s*in|login|password|invoice|refund|cancel(?:lation)?|damage|late\s*fee|payment\s+(?:failed|problem|issue)|human|support|complaint|call\s+me|email\s+address|phone\s+number|remove|exclude|replace|skip|forget|instead)\b/i;
const DATE_FOLLOWUP = /\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)\b|\b\d{1,2}(?:st|nd|rd|th)?(?:\s*[-/.]\s*\d{1,2})?(?:\s*[-/.]\s*\d{2,4})?\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i;
const DATE_CONTEXT = /\b(?:pickup|pick\s*up|return|drop\s*off|from|until|to|at|on|for|between)\b/i;
const QUOTE_REFERENCE = /\b(?:that|this|the same|those|these|previous|last|earlier|my)\s+(?:kit|gear|equipment|quote|quotation|basket|cart|items|rental|order|price|total)\b|\b(?:basket|cart|checkout)\s+link\b|\b(?:how much|what(?:'s| is| would be) the (?:price|total|cost))\s+(?:for (?:that|this|those|these)|would (?:that|it) cost|does (?:that|it) cost)\b|\b(?:send|share|give)\s+(?:me\s+)?(?:the|that|a)\s+(?:basket|cart|checkout|quote)\s+link\b/i;

/** Restore a named quote anchor outside the model's recent window only for a
 * clear continuation. An intervening support task invalidates the old quote. */
export function gafferQuoteAnchor<T extends GafferHistoryMessage>(
  messages: T[], isNamedGear: (text: string) => boolean, recentStart: number,
): { message: T; text: string } | null {
  const users = messages.map((message, index) => ({ message, index, text: String(message?.content ?? "") }))
    .filter(entry => entry.message?.role === "user");
  const latest = users.at(-1);
  if (!latest || !(DATE_FOLLOWUP.test(latest.text) && DATE_CONTEXT.test(latest.text) || QUOTE_REFERENCE.test(latest.text))) return null;
  const anchor = users.findLast(entry => entry.index >= Math.max(0, messages.length - 100) &&
    entry.text.length <= 500 && isNamedGear(entry.text) && !TOPIC_SWITCH.test(entry.text));
  if (!anchor || anchor.index >= recentStart) return null;
  if (users.some(entry => entry.index > anchor.index && (TOPIC_SWITCH.test(entry.text) || isNamedGear(entry.text)))) return null;
  return { message: anchor.message, text: anchor.text };
}

const GREETING_ONLY = /^(?:(?:the )?(?:agent|assistant|gaffer)\s+(?:greeted|welcomed|said hello to)\s+(?:the )?(?:caller|customer|user|renter)(?:\s+(?:at the (?:start|beginning)(?: of the call)?|and introduced (?:itself|himself|herself|themselves)))?|(?:the )?(?:call|conversation)\s+(?:began|started)\s+with\s+(?:a |an )?(?:greeting|introduction|greetings and introductions))\s*[.!]?$/i;
const GREETING_PREFIX = /^((?:the )?(?:agent|assistant|gaffer))\s+(?:greeted|welcomed|said hello to)\s+(?:the )?(?:caller|customer|user|renter)\s+and\s+(?:introduced (?:itself|himself|herself|themselves)\s+and\s+)?(?=\w)/i;
const EXPLICIT_SUBJECT = /^(?:(?:the\s+)?(?:caller|customer|user|renter|agent|assistant|gaffer)|they|he|she)\b/i;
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
      if (EXPLICIT_SUBJECT.test(continuation)) return continuation;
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

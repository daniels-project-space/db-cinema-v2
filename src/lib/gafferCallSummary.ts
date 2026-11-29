const GREETING_ONLY = /^(?:(?:the )?(?:agent|assistant|gaffer)\s+(?:greeted|welcomed|said hello to)\s+(?:the )?(?:caller|customer|user|renter)(?:\s+(?:at the (?:start|beginning)(?: of the call)?|and introduced (?:itself|himself|herself|themselves)))?|(?:the )?(?:call|conversation)\s+(?:began|started)\s+with\s+(?:a |an )?(?:greeting|introduction|greetings and introductions))\s*[.!]?$/i;
const GREETING_PREFIX = /^((?:the )?(?:agent|assistant|gaffer))\s+(?:greeted|welcomed|said hello to)\s+(?:the )?(?:caller|customer|user|renter)\s+and\s+(?:introduced (?:itself|himself|herself|themselves)\s+and\s+)?(?=\w)/i;
const SOCIAL_ONLY = /^(?:(?:the )?(?:caller|customer|user|renter)\s+(?:greeted|said hello to|thanked|said goodbye to)\s+(?:the )?(?:agent|assistant|gaffer)|(?:the )?(?:agent|assistant|gaffer)\s+(?:thanked|said goodbye to)\s+(?:the )?(?:caller|customer|user|renter)|(?:the )?(?:caller|customer|user|renter|agent|assistant|gaffer)\s+(?:said goodbye|ended the call)|(?:the )?(?:caller|customer|user|renter)\s+and\s+(?:the )?(?:agent|assistant|gaffer)\s+exchanged\s+(?:greetings|pleasantries))\s*[.!]?$/i;
const INTRODUCTION_ONLY = /^(?:the )?(?:agent|assistant|gaffer)\s+introduced\s+(?:itself|himself|herself|themselves)(?:\s+to\s+(?:the )?(?:caller|customer|user|renter))?\s*[.!]?$/i;

export function callSummaryPoints(summary: string | null | undefined): string[] {
  if (typeof summary !== "string" || !summary.trim()) return [];
  const points = summary
    .split(/\n+/)
    .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").trim())
    .flatMap((part) => part.split(/(?<!\bMr\.)(?<!\bMrs\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bProf\.)(?<!\bSt\.)(?<!\b[eE]\.[gG]\.)(?<!\b[iI]\.[eE]\.)(?<=[.!?])\s+(?=[A-Z])/))
    .filter((part) => part.length > 0 && !GREETING_ONLY.test(part) && !SOCIAL_ONLY.test(part) && !INTRODUCTION_ONLY.test(part))
    .map((part) => part.replace(GREETING_PREFIX, (prefix, subject: string, offset: number, original: string) =>
      /^(?:(?:the\s+)?(?:caller|customer|user|renter|agent|assistant|gaffer)|they|he|she)\b/i.test(original.slice(offset + prefix.length)) ? "" : `${subject} `,
    ).replace(/^./, (character) => character.toUpperCase()));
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

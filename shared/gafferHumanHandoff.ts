const OFFER_PREFIX = /\b(?:would you like|do you want|shall i|can i|may i|i can|i could|i'm happy to|i'd be happy to)\b/i;
const OFFER_ACTION = /\b(?:connect|speak|talk|chat|join|transfer|bring|pass|ask|have|invite|hand\s*off|escalate|call|phone|contact)\b/i;
const HUMAN_TARGET = /\b(?:human|real person|person|team|staff|agent|someone|somebody|team member|owner)\b/i;
const HELP_FROM_HUMAN = /\bhelp\s+(?:from|by)\s+(?:(?:a|the|our)\s+)?(?:human|real person|person|team|staff|agent|someone|somebody|team member|owner)\b/i;

function isOfferSentence(sentence: string): boolean {
  return OFFER_PREFIX.test(sentence) && (OFFER_ACTION.test(sentence) && HUMAN_TARGET.test(sentence) || HELP_FROM_HUMAN.test(sentence));
}

export function containsGafferHumanHandoffOffer(text: string): boolean {
  return String(text ?? "").split(/[.!?\n]+/).some(isOfferSentence);
}

export function isGafferHumanHandoffOffer(text: string, renterExplicitlyRequestedHuman = false): boolean {
  return renterExplicitlyRequestedHuman && containsGafferHumanHandoffOffer(text);
}

export function renterNeedsFurtherHelp(text: string): boolean {
  const normalized = String(text ?? "").replace(/[’‘]/g, "'");
  if (/\b(?:do not|don't|dont|no longer) need (?:any )?more help\b/i.test(normalized)) return false;
  if (/\b(?:that|this|it)\s+(?:did(?:n't| not) work|does(?:n't| not) work|is(?:n't| not) working)(?=\s*(?:[.!?]|$))/i.test(normalized)) return true;
  if (/\b(?:that|this|it)\s+(?:did(?:n't| not) work|does(?:n't| not) work|is(?:n't| not) working)\s+(?:for me|on (?:my|the) (?:phone|iphone|android|ipad|computer|tablet|device|browser))\b/i.test(normalized)) return true;
  if (/\b(?:i|we)\s+still\s+(?:have not|haven't|havent|did not|didn't|didnt)\s+(?:received|got|get)\s+(?:it|the\s+(?:email|message|link|code|confirmation))\b|\bit\s+still\s+(?:has not|hasn't|hasnt)\s+arrived\b/i.test(normalized)) return true;
  if (/\b(?:the|my|a|an)\s+(?:upload|verification|continue|submit)?\s*button\s+(?:is|remains)\s+still\s+(?:missing|unavailable|not (?:there|visible|working))\b|\b(?:there is|there's|there remains)\s+still\s+no\s+(?:upload|verification|continue|submit)\s+button\b|\b(?:i|we)\s+(?:can't|cannot|am unable to|are unable to)\s+(?:upload|access|open|complete|verify|pay|log in|sign in|submit|continue)\b/i.test(normalized)) return true;
  return /\b(?:still (?:not working|does(?:n't| not) work|is(?:n't| not) (?:working|fixed|resolved)|need(?:s)? help|(?:having|have|experiencing) (?:(?:some|an?) )?(?:trouble|issues?|problems?|difficulty)|(?:can't|cannot|unable to) (?:upload|access|open|complete|verify|pay|log in|sign in|submit|continue|get it to work)|broken)|(?:that|this|it) (?:did(?:n't| not) help|does(?:n't| not) help|still (?:does(?:n't| not) work|is(?:n't| not) (?:working|fixed|resolved)))|(?:i )?need (?:some )?more help)\b/i.test(normalized);
}

export function withHumanHelpOffer(text: string): string {
  return `${text.trim()} Would you like me to connect you with the team?`.trim();
}

export function removeGafferHumanHandoffOffers(text: string): string {
  return String(text ?? "")
    .split(/(?<=[.!?])(?=\s)|(?<=\n)|(?=\n)/)
    .filter((sentence) => !isOfferSentence(sentence))
    .join("")
    .replace(/\n[ \t]*(?:\n[ \t]*){2,}/g, "\n\n")
    .trim();
}

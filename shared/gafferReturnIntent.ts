export function isPersonalReturnDueQuestion(message: string): boolean {
  return /^(?:when|what\s+(?:time|date))\s+is\s+(?:my|our|the)\s+(?:equipment\s+)?return\s*[?.!]*$/i.test(message.trim())
    || /^(?:when|what\s+(?:time|date)|by\s+when)\s+(?:do|should|must)\s+(?:i|we)\s+(?:(?:need|have)\s+to\s+)?(?:return|drop[ -]off)\s+(?:it|them|(?:my|our|the)\s+(?:rented\s+)?(?:equipment|gear|kit|items?|cameras?|lenses|lens))\s*[?.!]*$/i.test(message.trim())
    || /\b(?:when|what\s+(?:time|date)|by\s+when)\b[^?.!]{0,60}\b(?:is|are|was|were)\s+(?:my|our)\s+(?:rented\s+)?(?:equipment|gear|kit|items?|cameras?|lenses|lens)\s+due(?:\s+back)?\b/i.test(message)
    || /\b(?:when|what\s+(?:time|date)|by\s+when)\b[^?.!]{0,45}\b(?:do|should|must)\s+(?:i|we)\s+(?:need\s+to\s+|have\s+to\s+)?bring\s+(?:my|our)\s+(?:rented\s+)?(?:equipment|gear|kit|items?|cameras?|lenses|lens)\s+back\b/i.test(message)
    || /\b(?:what(?:'s| is)|when is)\s+(?:the|my|our)\s+deadline\s+(?:for|to)\s+(?:return(?:ing)?|bring(?:ing)?\s+back|drop(?:ping)?\s+off)\s+(?:my|our)\s+(?:rented\s+)?(?:equipment|gear|kit|items?|cameras?|lenses|lens)\b/i.test(message);
}

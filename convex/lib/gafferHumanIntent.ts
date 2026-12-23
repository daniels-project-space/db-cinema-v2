const reachesRenter = String.raw`(?:(?:call|phone|ring|email|contact|help|assist|reply to|get back to)\s+(?:me|us)|give\s+(?:me|us)\s+a\s+(?:call|ring))\b`;

export function requestsHumanIntroductionOrCallback(text: string): boolean {
  const person = String.raw`(?:(?:a|an|the|real|actual)\s+)*(?:(?:someone|somebody)(?:\s+from\s+(?:the|your)\s+team)?|human|person|representative|agent|team member|member of (?:the|your) team)`;
  return new RegExp(String.raw`\b(?:please\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)put\s+(?:me|us)\s+in\s+(?:touch|contact)\s+with\s+${person}\b`, "i").test(text)
    || new RegExp(String.raw`\b(?:please\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)get\s+${person}\s+to\s+${reachesRenter}`, "i").test(text);
}

export function explicitlyRequestsHuman(message: string): boolean {
  const text = message.toLowerCase().replace(/[’]/g, "'");
  return text.split(/[.!?;\n]+|\b(?:but|however)\b|(?:\band\s+|,\s*)(?=(?:(?:i|we)\s+(?:do\s+)?(?:would|want|need|prefer)|i'd|please|can\s+(?:i|you)|could\s+(?:i|you)|(?:connect|transfer|put|pass|hand|get)\s+(?:me|us))\b)/).some(clause => requestsHumanInClause(clause));
}

/** Keep an actual request before an informational hypothetical, but do not
 * treat the hypothetical itself as a request to hand the conversation off. */
export function beforeHumanHandoffHypothetical(text: string): string {
  const start = text.search(/\b(?:what if|what (?:happens|would happen) if|suppose|imagine|(?:tell me|explain|wonder|wondering|know)\s+(?:whether|if))\b/i);
  return start < 0 ? text : text.slice(0, start);
}

function requestsHumanInClause(text: string): boolean {
  if (/^\s*(?:what if\b|what (?:happens|would happen) if\b|suppose\b|imagine\b|if\s+(?:i|we)\s+(?:say|said|ask|asked|want|wanted|need|needed|were to)\b)/.test(text)) return false;
  // An informational question can contain the words "I need a human" without
  // requesting a handoff, e.g. "Explain what happens if I need a human".
  // Keep the preceding clause so a real request before the question still wins.
  text = beforeHumanHandoffHypothetical(text);
  const callbackDenied = /\b(?:do not|don't|dont|never|not|no need to|avoid)\b.{0,45}\b(?:call|phone|ring)\s+me\b/.test(text);
  const callbackHypothetical = /\b(?:what if|what happens if|suppose|imagine|if (?:i|we) (?:say|said|ask|asked))\b/.test(text);
  const namingRequest = /\bcall\s+me\s+(?:by\s+my\s+name|(?!(?:back|today|tomorrow|tonight|now|later|soon|again|please|asap|urgently|immediately|anytime|directly|quickly|shortly|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b)[a-z]{2,30})(?:\s+please)?\s*$/.test(text)
    || /\bcall\s+me\s+(?!(?:back|today|tomorrow|tonight|now|later|soon|again|please|asap|urgently|immediately|anytime|directly|quickly|shortly|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b)[a-z]{2,30}\s+when\s+(?:you\s+)?(?:reply|writ(?:e|ing)|respond)\b/.test(text);
  const callbackRequested = !callbackDenied && !callbackHypothetical && !namingRequest && /(?:\bplease\s+(?:call|phone|ring)\s+me\b|\b(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:call|phone|ring)\s+me\b|\b(?:i|we)\s+(?:want|need|would like)\s+you\s+to\s+(?:call|phone|ring)\s+me\b|^\s*(?:call|phone|ring)\s+me\s+back\b)(?!\s+(?:a|an|the)\s+(?:taxi|cab|car|ride|uber)\b)/.test(text);
  const target = '(?:(?:someone|somebody) from (?:the|your) team|member of (?:the|your) team|human(?![\\s-]+readable\\b)|person|representative|agent|staff|team member|team|manager|operator|someone|somebody|customer service|customer support|support|daniel|dan)';
  const contactTarget = `(?:${target}|leo(?!\\s+(?:light|lights|lighting|camera|cameras|lens|lenses|kit|equipment|gear)\\b))`;
  const preference = new RegExp(`^\\s*(?:i'd\\s+(?:rather|prefer\\s+to)|(?:i|we)\\s+would\\s+(?:rather|prefer\\s+to))\\s+(?:speak|talk|chat)\\s+(?:to|with)\\s+(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}\\b(?!'s\\b)`);
  const negated = new RegExp(`\\b(?:(?:do not|don't|dont|no longer|not|never)\\s+(?:want|need|require|wish|ask for|speak to|talk to|have|ask)|(?:can|could|would)\\s+you\\s+not\\s+(?:have|ask))(?:(?:\\s+to\\s+(?:speak|talk|chat|connect)\\s+(?:to|with))|(?:\\s+(?:help|assistance|support)\\s+from))?\\s+(?:(?:a|the|any|an|real)\\s+)*${contactTarget}\\b`);
  const declinedHandoff = new RegExp(`\\b(?:(?:do not|don't|dont|never)|(?:can|could|would)\\s+you\\s+(?:please\\s+)?not)\\s+(?:connect|transfer|put|pass|hand|get|contact|reach|notify|alert)\\b.{0,55}\\b${contactTarget}\\b`);
  const declinedDelegation = new RegExp(`\\b(?:do not|don't|dont|never)\\s+(?:want|need|wish)\\s+(?:you|anyone)\\s+to\\s+(?:connect|transfer|put|pass|hand|get|contact|reach|notify|alert)\\b.{0,55}\\b${contactTarget}\\b`);
  if (negated.test(text) || declinedHandoff.test(text) || declinedDelegation.test(text)) return false;
  const personalRequest = new RegExp(`\\b(?:(?:i|we)\\s+(?:(?:really|do)\\s+)?(?:need|want|would like|prefer|request)|i'd\\s+like)\\s+(?:(?:(?:to\\s+)?(?:speak|talk|chat|connect)\\s+(?:to|with)\\s+|to\\s+(?:contact|reach)\\s+|(?:help|assistance|support)\\s+from\\s+)(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}|(?:(?:a|an|the|real|actual)\\s+)*(?!(?:customer support|customer service|support)\\b)${contactTarget})\\b(?!'s\\b)`);
  const request = new RegExp(`\\b(?:please\\s+(?:connect|transfer|put|pass|hand|contact|reach)|(?:can|could|would|may)\\s+(?:i|you)\\s+(?:please\\s+)?(?:speak|talk|chat|connect|transfer|contact|reach|have|get\\s+me)|(?:connect|transfer|put|pass|hand)\\s+me)\\b.{0,55}\\b${contactTarget}\\b|^\\s*(?:please\\s+)?(?:speak|talk|chat)\\s+(?:to|with)\\b.{0,55}\\b${contactTarget}\\b`);
  const direct = new RegExp(`^\\s*(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}\\s+(?:please|now)\\s*$`);
  const standalone = new RegExp(`^\\s*(?:a\\s+|real\\s+)?${contactTarget}\\s*[.!?]*\\s*$`);
  const callback = new RegExp(`\\b(?:(?:can|could|would)\\s+(?:(?:a|an|the|real)\\s+)*${contactTarget}|please\\s+(?:have|ask)\\s+(?:(?:a|an|the|real)\\s+)*${contactTarget})\\s+(?:please\\s+|to\\s+)?${reachesRenter}`);
  const introduction = new RegExp(`\\b(?:can|could|would)\\s+you\\s+(?:please\\s+)?put\\s+me\\s+in\\s+(?:touch|contact)\\s+with\\s+(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}\\b`);
  const passiveHandoff = new RegExp(`\\b(?:(?:can|could|may|would)\\s+(?:i|we)\\s+(?:please\\s+)?|(?:i|we)\\s+(?:would like|want|need)\\s+to\\s+)be\\s+(?:put\\s+through|connected|transferred)\\s+(?:to|with)\\s+(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}\\b(?!'s\\b)`);
  const continuedRequest = new RegExp(`\\band\\s+(?:want|need|would like)\\s+to\\s+(?:speak|talk|chat)\\s+(?:to|with)\\s+(?:(?:a|an|the|real|actual)\\s+)*${contactTarget}\\b`);
  const directTakeover = !callbackHypothetical && !/\b(?:automatically|automatic|automated|bot|ai)\b/i.test(text) && !/\b(?:my|our|his|her|their)\s+(?:friend|colleague|coworker|manager|partner|client|customer)(?:'s)?\b/i.test(text) && /\b(?:can|could|would|will)\s+(?:(?:a|an|the|real|actual)\s+)*(?:human|person|team\s+member|(?:someone|somebody)\s+from\s+(?:the|your)\s+team)\s+(?:please\s+)?(?:take\s+over|reply|respond|help(?:\s+(?:me|us))?|get\s+back\s+to\s+me)\b/i.test(text) && !/\b(?:not|never|don['’]?t|do\s+not)\b[^.!?]{0,45}\b(?:take\s+over|reply|respond|help|get\s+back)\b/i.test(text);
  return callbackRequested || preference.test(text) || personalRequest.test(text) || request.test(text) || direct.test(text) || standalone.test(text) || callback.test(text) || introduction.test(text) || passiveHandoff.test(text) || continuedRequest.test(text) || directTakeover || requestsHumanIntroductionOrCallback(text);
}

export function explicitlyRequestsRentalCancellation(message: string, selectedBooking = false): boolean {
  return message.replace(/[’‘]/g, "'").split(/[.!?;\n]+|\b(?:but|however)\b/i).some(clause => {
    if (/\b(?:what if|what happens if|suppose|imagine|if i|whether|how (?:can|do|would))\b/i.test(clause)) return false;
    if (/\b(?:do not|don't|dont|never|not|no longer|stop|avoid)\b.{0,40}\bcancel\b|\b(?:don't|do not|dont|not|never)\s+want\b.{0,40}\bcancel\b/i.test(clause)) return false;
    const action = /\b(?:please\s+(?:go ahead and\s+)?|(?:can|could|would) you\s+(?:please\s+)?|i(?:'d| would) like to\s+|i (?:want|need|wish) to\s+|i (?:want|need|would like) you to\s+)cancel\b/i.test(clause);
    if (!action) return false;
    return /\b(?:my|our|the|this)\s+(?:booking|rental|reservation|order)\b/i.test(clause)
      || (selectedBooking && /\bcancel\s+(?:it|this|that|the whole thing)\b/i.test(clause));
  });
}

export function requiresUrgentHumanReview(message: string, selectedBooking = false): boolean {
  const text = message.trim();
  if (!text) return false;

  return explicitlyRequestsRentalCancellation(text, selectedBooking) || text.split(/[.!?;\n]+|\b(?:but|however)\b/i).some(requiresUrgentHumanReviewInClause);
}

export function requiresImmediateNonCancellationReview(message: string, selectedBooking = false): boolean {
  return requiresUrgentHumanReview(message, selectedBooking) && (!explicitlyRequestsRentalCancellation(message, selectedBooking) || message.split(/[.!?;\n]+|\b(?:and|but)\b/i).some(part => requiresUrgentHumanReview(part, false) && !explicitlyRequestsRentalCancellation(part, false)));
}

export function hasImmediateSafetyRisk(text: string): boolean {
  return text.replace(/[’‘]/g, "'").split(/[.!?;\n]+|\b(?:but|however)\b/i).some(clause =>
    !/\b(?:what if|what happens if|suppose|imagine)\b/i.test(clause) &&
    /\b(?:there is an? (?:urgent|immediate) (?:safety )?(?:emergency|threat|risk|injury)|i(?:'m| am) (?:in danger|unsafe|injured|hurt|bleeding)|someone (?:has collapsed|is unconscious|is not breathing|isn't breathing)|i feel (?:unsafe|in danger|threatened)|someone (?:is|has been) (?:threatening|attacking|hurting) me|i need (?:the )?(?:police|ambulance|emergency help)|please (?:call|send) (?:the )?(?:police|ambulance)|(?:999|911) (?:now|please)|(?:the|my|our)\s+(?:battery|charger|camera|light|equipment|kit)\s+(?:is\s+(?:smoking|on fire)|(?:has\s+)?caught\s+fire))\b/i.test(clause));
}

export function explicitlyRequestsRentalRefund(message: string): boolean {
  return message.replace(/[’‘]/g, "'").split(/\b(?:and|but|however)\b/i).some(part => {
    if (/\b(?:do not|don't|dont|never|not|no longer|stop|avoid)\b.{0,40}\brefund\b/i.test(part)) return false;
    const direct = /\b(?:please\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)refund\s+(?:my|the|this)\s+(?:booking|rental|reservation|payment)\b/i.test(part);
    const information = /\b(?:eligible|eligibility|policy|terms|what if|what happens if|am i|can i|could i|would i|do i|can you explain|could you explain|please explain|how (?:does|do|can)|tell me (?:about|whether|if))\b/i.test(part);
    return !/\b(?:what if|what happens if|suppose|imagine)\b/i.test(part) && (direct || (!information && /\b(?:please|can you|could you|i need you to|i want you to|i need|i want|i'd like you to)\b.{0,60}\brefund\b|\brefund (?:my|the|this) (?:booking|rental|reservation|payment)\b/i.test(part)));
  });
}

function requiresUrgentHumanReviewInClause(text: string): boolean {
  text = text.replace(/[’‘]/g, "'");

  const immediateSafetyRisk = hasImmediateSafetyRisk(text);
  const activeDamageReport = /\b(?:i (?:dropped|damaged|broke|cracked) (?:the |my )?(?:camera|lens|item|kit|equipment)|(?:i (?:have |had )?|i've )lost (?:the |my )?(?:rented |rental )?(?:camera|lens|item|kit|equipment)|(?:the |my )?(?:rented |rental )?(?:camera|lens|item|kit|equipment) (?:is|was|arrived|came back) (?:damaged|broken|cracked|missing|stolen|lost)|(?:the |my )?(?:rented |rental )?(?:camera|lens|item|kit|equipment) (?:has|have) been (?:damaged|broken|cracked|stolen|lost)|someone (?:stole|has stolen) (?:the |my )?(?:rented |rental )?(?:camera|lens|item|kit|equipment)|(?:there is|there's) (?:damage|a crack|a break) (?:to|on) (?:the |my )?(?:camera|lens|item|kit|equipment))\b/i.test(text);
  // Renters often name the model instead of saying “camera”. Only treat a
  // model as a report when the clause explicitly describes actual damage.
  const namedEquipmentDamage = /\b(?:(?:(?:the|my|our|rented|rental)\s+(?:(?:sony|canon|arri|red|aputure|dji)\s+)?|(?:sony|canon|arri|red|aputure|dji)\s+)(?:fx[369]|a7s(?:\s*(?:iii|iv|[34]))?|komodo|venice|c[378]00|nova\s+p\d+c|\d{2,3}\s*[-–]\s*\d{2,3}\s*mm)\s+(?:is|was|arrived|came back|has been)\s+(?:damaged|broken|cracked|scratched|missing|stolen|lost)|(?:i|we)\s+(?:dropped|damaged|broke|cracked|lost)\s+(?:the|my|our)\s+(?:(?:sony|canon|arri|red|aputure|dji)\s+)?(?:fx[369]|a7s(?:\s*(?:iii|iv|[34]))?|komodo|venice|c[378]00|nova\s+p\d+c|\d{2,3}\s*[-–]\s*\d{2,3}\s*mm))\b/i.test(text)
    && !/\b(?:not|never|didn['’]?t|isn['’]?t|wasn['’]?t|no damage|if|would|could|might|may|should)\b/i.test(text);
  const activeDispute = /\b(?:i (?:have |already )?(?:filed|opened|raised|made) (?:a )?(?:chargeback|dispute)|my bank (?:has )?(?:filed|opened|raised) (?:a )?(?:chargeback|dispute)|i (?:will|am going to) (?:file|open|raise) (?:a )?(?:chargeback|dispute)|i want to dispute (?:this|the) (?:charge|payment|transaction))\b/i.test(text);
  const hypothetical = /\b(?:what if|what happens if|suppose|imagine)\b/i.test(text);
  if ((!hypothetical && (immediateSafetyRisk || activeDamageReport || namedEquipmentDamage)) || activeDispute) return true;

  if (explicitlyRequestsRentalRefund(text)) return true;

  return text.replace(/[’‘]/g, "'").split(/\b(?:and|but|however)\b/i).some(part => {
    if (/\b(?:do not|don't|dont|never|not|no longer|stop|avoid)\b.{0,40}\b(?:dispute|chargeback)\b/i.test(part)) return false;
    if (/\b(?:eligible|eligibility|policy|terms|what if|what happens if|am i|can i|could i|would i|do i|can you explain|could you explain|please explain|how (?:does|do|can)|tell me (?:about|whether|if))\b/i.test(part)) return false;
    return /\b(?:please|can you|could you|i need you to|i want you to|i need|i want|i'd like you to)\b.{0,60}\b(?:dispute|chargeback)\b/i.test(part);
  });
}

/** Transport scope shown alongside delivery terms without rewriting signed agreements. */
export const DELIVERY_SCOPE_NOTE = "Delivery and collection cover transport only. Equipment setup is not included.";

/** Resolve a short setup question only against the immediately preceding exchange. */
export function asksContextualEquipmentSetup(messages: Array<{ role?: string; sender?: string; author?: string; content?: unknown; text?: unknown }>): boolean {
  const relevant = messages.filter(message => !["system"].includes(message.role ?? message.sender ?? ""));
  const last = relevant.at(-1);
  if (!last || !["user", "renter"].includes(last.role ?? last.sender ?? "")) return false;
  const question = String(last.content ?? last.text ?? "").trim();
  if (!/^(?:(?:and|also|so)\s+)?(?:can|could|will|would|do)\s+you\s+(?:(?:also|please)\s+)?set\s+(?:it|them|that)\s+up\s*[?.!]*$/i.test(question)) return false;
  const previous = relevant.at(-2);
  if (!previous || previous.author === "owner" || previous.sender === "owner" || previous.role === "owner") return false;
  const context = String(previous.content ?? previous.text ?? "");
  return /\b(?:gear|kit|equipment|cameras?|lenses|lens|lights?|lighting|microphones?|tripods?|deliver(?:y|ed|ing)?|courier)\b/i.test(context)
    && !/\b(?:account|password|payment|card|subscription|profile|software|app|sign[- ]in)\b/i.test(context);
}

/** Prevent generated replies from promising an on-site service we do not offer. */
export function enforceDeliveryScope(text: string, question = ""): string {
  // Short generated answers can omit both the equipment and the delivery context.
  // Interpret them only when the renter actually asked for an on-site service.
  const setupQuestion = asksWhetherDbCinemaSetsUpEquipment(question);
  // A short answer can promise setup without repeating the service name.
  // Only interpret bare affirmatives in the context of a setup request.
  if (setupQuestion && /^\s*(?:yes|yep|sure|of course|absolutely)(?:\s*[,!.:–—-]?\s*(?:we (?:can|will|do)|it(?:'s| is) included|we (?:can|will|do) (?:that|so)|no problem))?\s*[.!]?\s*$/i.test(text)) {
    return DELIVERY_SCOPE_NOTE;
  }
  if (setupQuestion && /^\s*(?:yes|yep|sure|of course|absolutely)\b/i.test(text) && !/\b(?:not|never|cannot|can['’]t|don['’]t|won['’]t|without|yourself|yourselves|your responsibility)\b/i.test(text)) return DELIVERY_SCOPE_NOTE;
  if (setupQuestion && /\b(?:our (?:crew|team|staff|courier|driver)|the (?:crew|team|courier|driver|service))\b/i.test(text) && /\b(?:prepare|set(?:s|ting)?\s+up|setup|install(?:ation)?|put\b.{0,50}\btogether)\b/i.test(text) && !/\b(?:not|never|cannot|can['’]t|don['’]t|doesn['’]t|won['’]t|without|yourself|your responsibility)\b/i.test(text)) return DELIVERY_SCOPE_NOTE;
  if (setupQuestion && /\b(?:setup|set(?:ting)?(?:\s+(?:it|that|them|everything))?[ -]up|assembl(?:e|y)|install(?:ed|ation)?|rigging|operat(?:e|ion)|ready to (?:shoot|film|use))\b/i.test(text)
    && !/\b(?:not|never|cannot|can['’]t|don['’]t|doesn['’]t|won['’]t|without|your responsibility|yourself)\b/i.test(text)
    && /\b(?:included|provided|available|offer(?:ed)?|comes|we (?:can|will|do)|on arrival|on[- ]site)\b/i.test(text)) {
    return DELIVERY_SCOPE_NOTE;
  }
  const sentences = text.split(/(?<=[.!?;])(?=\s)|(?<=\n)|(?=\s+(?:but|however|although)\s+(?:(?:we|our|the courier)\b|(?:can|will|also|do)\b))|(?=\s+and\s+(?:we|our (?:team|staff|courier|driver)|the (?:team|courier|driver))\s+(?:can|will|would|also|do)\b)/i);
  let deliveryContext = false;
  return sentences.map(sentence => {
    const setup = /\b(?:set(?:s|ting)?\s+(?:(?:it|them|everything|your (?:gear|kit|equipment|camera|lights)|the (?:gear|kit|equipment|camera|lights))\s+)?up|set[ -]?up|setup|assembl(?:e|es|y)|install(?:s|ation)?|rig(?:s|ging)?|operat(?:e|es|ion)|mount(?:s|ing)?|unbox(?:es|ing)?|calibrat(?:e|es|ion)|connect(?:s|ing)?|(?:put|bring)\s+(?:it|them|everything|the\s+(?:kit|gear|equipment))\s+together|(?:get|make|have|having|leave|deliver)\s+(?:(?:the|your)\s+(?:camera|kit|gear|equipment)|it|everything)\s+ready\s+to\s+(?:shoot|use|film))\b/i.test(sentence);
    const equipment = /\b(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|rig|delivery|collection|courier|door|venue|on[- ]site|set(?:ting)? everything up)\b/i.test(sentence)
      || ((deliveryContext || /\bfor you\b/i.test(sentence) && !/\bhelp(?:ing)?\b/i.test(sentence)) && /\b(?:set(?:s|ting)?\s+(?:it|them)\s+up|(?:put|bring)\s+(?:it|them|everything)\s+together)\b/i.test(sentence));
    deliveryContext ||= /\b(?:gear|kit|equipment|cameras?|lights?|deliver(?:y|ed|ing)?|collection|courier|door|venue)\b/i.test(sentence);
    const unrelated = /\b(?:account|password|payment|card|subscription|profile|sign[- ]in)\b/i.test(sentence);
    const remoteHelp = /\b(?:help you|guide you|walk you through|show you how|explain how)\b/i.test(sentence) && !/\b(?:for you|on[- ]site|at your (?:door|location|venue)|in person|on arrival)\b/i.test(sentence);
    const service = equipment && !unrelated && !remoteHelp && ( /\b(?:we|our (?:team|staff|courier|driver)|the (?:team|courier|driver)|couriers?)\b|\b(?:delivery|collection|delivery and collection)(?:\s+(?:fee|service|price))?\s+(?:also\s+)?(?:includes?|covers?|provides?|offers?|comes with)\b|\b(?:setup|set[ -]up|assembly|installation|rigging|operation)\s+(?:is|comes|included|provided)\b/i.test(sentence)
      || (/\b(?:delivery|collection|courier|deliver(?:y|ed|ing)?)\b/i.test(sentence) &&
        /\b(?:setup|set[ -]up|assembly|installation|rigging)\s+(?:at|on|in|upon|before|and)\b/i.test(sentence) &&
        !/\b(?:you|yourself|your team)\s+(?:can|will|may|must|should)\b/i.test(sentence))
      || (deliveryContext && /\b(?:setup|set[ -]up|assembly|installation|rigging)\s+(?:at|on|upon)\s+(?:your|the|our)\s+(?:door|location|venue|arrival|site)\b/i.test(sentence) &&
        !/\b(?:you|yourself|your team)\s+(?:can|will|may|must|should)\b/i.test(sentence))
      || (deliveryContext && /^\s*(?:but|however|although)\s+(?:can|will|also)\b/i.test(sentence)) );
    const negative = /\b(?:not|never|cannot|can['’]t|don['’]t|doesn['’]t|won['’]t|without)\s+(?:(?:offer|provide|include|perform|do|any|equipment)\s+){0,3}(?:set(?:s|ting)?\s+|setup|set[ -]up|assembl|install|rig|mount|unbox|calibrat|connect|operat|put\s+|get\s+)|\b(?:setup|set[ -]up|assembly|installation|rigging)\s+(?:(?:is|are)\s+)?(?:not|never|excluded|isn['’]t)\b/i.test(sentence);
    return setup && service && !negative ? sentence.replace(/\S[\s\S]*/, DELIVERY_SCOPE_NOTE) : sentence;
  }).join("");
}

/** Recognise requests for an on-site service without blocking self-setup help. */
export function asksWhetherDbCinemaSetsUpEquipment(text: string): boolean {
  const nonEquipmentAction = /\b(?:set(?:ting)?\s+up|install(?:ing)?)\s+(?:(?:the|my|your|our)\s+)?(?:camera\s+)?(?:account|password|payment|card|subscription|profile|software|app)\b/i.test(text);
  const separateEquipmentAction = /\b(?:and|also|but)\b.{0,30}\b(?:set(?:ting)?\s+up|setup|install|assemble|mount|rig)\b.{0,40}\b(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|microphones?|tripods?)\b(?!\s+(?:app|software|account)\b)/i.test(text)
    || /\b(?:install|assemble|mount|rig|set(?:ting)?\s+up)\s+(?:(?:my|your|the|our)\s+)?(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|microphones?|tripods?)\b(?!\s+(?:app|software|account)\b)/i.test(text)
    || /\bset\s+(?:(?:my|your|the|our)\s+)?(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|microphones?|tripods?)\s+up\b/i.test(text);
  if (nonEquipmentAction && !separateEquipmentAction) return false;
  if (/\b(?:account|password|payment|card|subscription|profile|software|app|sign[- ]in)\b/i.test(text) && !/\b(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|microphones?|tripods?)\b/i.test(text)) return false;
  if (!/\b(?:set(?:ting)?\s+(?:(?:it|them|that|(?:the|your)\s+(?:kit|gear|equipment|camera|lights|lens|lenses|microphone|tripod))\s+)?up|setup|install(?:ed|ation)?|assembl(?:e|ed|y)|rig(?:ged|ging)?|operat(?:e|ion)|mount(?:ed|ing)?|unbox(?:ed|ing)?|calibrat(?:e|ed|ion)|put\s+(?:it|(?:my|your|the)\s+(?:kit|gear|equipment|camera|lights|lens|lenses|microphone|tripod))\s+together|ready\s+to\s+(?:shoot|film|use))\b/i.test(text)) return false;
  const asksTeam = /\b(?:do|does|can|could|will|would)\s+(?:you|your (?:team|staff|courier|driver|delivery team)|staff|the (?:team|courier|driver|delivery team)|db\s*cinema|delivery|couriers?)\s+(?:(?:also|please|actually|personally|equipment|gear|camera|on[- ]site)\s+|(?:deliver|collect|drop\s+(?:it|them|the\s+\w+)\s+off)\s+and\s+|(?:offer|provide|include)\s+(?:(?:equipment|gear|camera|on[- ]site)\s+)?)*(?:set(?:ting)?\s*up|setup|install|assembl(?:e|y)|rig(?:ging)?|operate|operation)\b/i.test(text);
  const asksForService = /\b(?:can|could|would)\s+(?:i|we)\s+(?:have|request)\b.{0,60}\b(?:set\s*up|setup|install(?:ed|ation)?|assembl(?:e|ed|y)|rig(?:ged|ging)?)\b/i.test(text);
  const asksWhetherIncluded = /\b(?:is|are)\b.{0,36}\b(?:set\s*up|setup|install(?:ation)?|assembl(?:y|ed)|rigging|operation)\b.{0,36}\b(?:included|provided|available|part of|offered?)\b/i.test(text)
    || /\b(?:set\s*up|setup|install(?:ation)?|assembl(?:y|ed)|rigging|operation)\b.{0,36}\b(?:included|provided|available|part of|offered?)\b/i.test(text);
  const asksPhysicalService = /\b(?:can|could|will|would|do|does)\s+(?:you|your (?:team|staff|courier|driver)|the (?:team|courier|driver)|db\s*cinema)\s+(?:(?:also|please)\s+)?(?:(?:deliver|collect)\s+and\s+)?(?:mount|unbox|calibrate|connect|put\s+(?:it|(?:my|your|the)\s+(?:kit|gear|equipment|camera|lights|lens|lenses|microphone|tripod))\s+together|get\s+(?:the\s+(?:camera|kit|gear|equipment)|it|everything)\s+ready\s+to\s+(?:shoot|film|use))\b/i.test(text);
  const asksSeparatedSetup = /\b(?:can|could|will|would|do|does)\s+(?:you|your (?:team|staff|courier|driver)|the (?:team|courier|driver)|db\s*cinema)\s+(?:(?:also|please)\s+)?set\s+(?:it|them|that|(?:the|your)\s+(?:kit|gear|equipment|camera|lights|lens|lenses|microphone|tripod))\s+up\b/i.test(text)
    && /\b(?:gear|kit|equipment|camera|lights|lens|lenses|microphone|tripod|deliver(?:y|ed|ing)?|arrival|venue|location|door)\b/i.test(text)
    && !/\b(?:account|password|payment|card|subscription|profile|sign[- ]in)\b/i.test(text);
  const asksMixedPhysicalService = separateEquipmentAction && /\b(?:can|could|will|would|do|does)\s+(?:you|your (?:team|staff|courier|driver)|the (?:team|courier|driver)|db\s*cinema)\s+(?:(?:also|please)\s+)?(?:install|assemble|mount|rig|set(?:ting)?\s+up|set\s+(?:(?:my|your|the|our)\s+)?(?:gear|kit|equipment|cameras?|lights?|lighting|lenses|lens|microphones?|tripods?)\s+up)\b/i.test(text);
  return asksTeam || asksForService || asksWhetherIncluded || asksPhysicalService || asksSeparatedSetup || asksMixedPhysicalService;
}

import { redactPickupDisclosureText } from "../../../shared/pickupLocation";

function privateHandoverKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  // Provider results can use generic or numbered address fields, or nest them
  // under a handover object. Voice calls never authenticate a rental, so none
  // of these fields may be forwarded to the voice provider.
  return /^(?:(?:exact|business|billing|customer|renter|delivery|shipping|site)?address(?:line[123]?|1|2|3)?|(?:exact)?(?:pickup|collection|handover|return|meeting)(?:address(?:line[123]?|1|2|3)?|location|place|point|landmark|instructions?|details|map(?:url|link)?|directions?(?:url|link)?|postcode)|(?:support|leo|team)(?:phone|phonenumber|number))$/.test(normalized);
}

function publicVoiceText(value: string): string {
  return redactPickupDisclosureText(value)
    .replace(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/gi, "[Postcode hidden]")
    .replace(/(?<!\w)(?:\+44|0044|0)(?:[\s().-]*\d){9,11}(?!\w)/g, "[Phone number hidden]")
    .replace(/\b(?:my|the|your|delivery|billing|shipping|pickup|collection|return|handover)\s+address\s*(?:is|:)\s*[^.!?\n]+/gi, "[Address hidden]")
    .replace(/\b\d{1,5}[a-z]?\s+(?:[a-z0-9.'’\-]+\s+){0,6}(?:street|road|avenue|lane|square|place|way|drive|court|close|terrace|crescent|gardens|mews|grove|row|walk|hill|park|estate)\b/gi, "[Street address hidden]")
    .replace(/\b(?:please\s+)?meet(?:ing)?\s+(?:us\s+)?(?:at|outside|inside)\s+[^.!?\n]+/gi, "[Meeting point hidden]");
}

export function voicePublicContext(value: unknown): unknown {
  if (typeof value === "string") return publicVoiceText(value);
  if (Array.isArray(value)) return value.map(voicePublicContext);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (privateHandoverKey(key)) return [key, "[Handover details hidden until the rental is ready]"];
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    const contact = typeof entry === "string" ? entry.trim() : "";
    const callerContactField = normalized === "deliverypostcode" && /^(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/i.test(contact) ||
      normalized === "customerphone" && /^\+?[\d\s().-]{9,20}$/.test(contact);
    // These are renter-owned inputs, not pickup disclosure. Keep them when they
    // arrive in their structured fields; exact pickup/meeting fields still hit
    // privateHandoverKey above, and free text is redacted by publicVoiceText.
    if (callerContactField) return [key, entry];
    return [key, voicePublicContext(entry)];
  }));
  return value;
}

type CallerContactExpectation = {
  deliveryPostcode?: boolean;
  customerPhone?: boolean;
};

export function callerProvidedContactContext(value: string, expected: CallerContactExpectation = {}): string[] {
  // Extract only values explicitly supplied as the caller's own contact data.
  // Parsing after the generic transcript redactor used to erase every valid UK
  // postcode and phone number before this narrow, labeled extraction ran.
  const callerText = typeof value === "string" ? value.trim() : "";
  // A contact question can be followed by a correction or a question for
  // Gaffer. Only retain an unlabelled value when it is the entire reply.
  const shortAnswer = callerText.replace(/^it(?:['’]s|\s+is)\s+/i, "").replace(/,?\s+(?:thanks|thank you)[.!]?$/i, "").replace(/[.!]$/, "").trim();
  const postcode = callerText.match(/(?:^|\bmy\s+)delivery\s+postcode\s*(?:is|:|=)\s*(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i)?.[1] ??
    (expected.deliveryPostcode ? shortAnswer.match(/^(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/i)?.[1] : undefined);
  const phone = callerText.match(/(?:\bmy\s+(?:callback\s+)?(?:mobile|phone)(?:\s+number)?\s*(?:is|:|=)|^(?:please\s+)?call\s+me\s+(?:on|at))\s*((?:\+44|0044|0)(?:[\s().-]*\d){9,11})(?!\w)/i)?.[1] ??
    (expected.customerPhone ? shortAnswer.match(/^((?:\+44|0044|0)(?:[\s().-]*\d){9,11})$/)?.[1] : undefined);
  return [
    ...(postcode ? [`Caller-provided delivery postcode: ${postcode}`] : []),
    ...(phone ? [`Caller-provided callback phone: ${phone.trim()}`] : []),
  ];
}

export function requestedCallerContactFields(value: string): CallerContactExpectation {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  const asksForValue = /\b(?:what|which|need|tell me|provide|share|enter|send|give me|confirm)\b/.test(text);
  return {
    deliveryPostcode: asksForValue && /\bdelivery\b/.test(text) && /\b(?:postcode|postal code)\b/.test(text),
    customerPhone: asksForValue && /\b(?:phone|mobile|callback number|contact number)\b/.test(text),
  };
}

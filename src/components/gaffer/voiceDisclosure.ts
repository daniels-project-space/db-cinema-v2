import { redactPickupDisclosureText } from "../../../shared/pickupLocation";

function privateHandoverKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return /^(?:businessaddress|(?:exact)?(?:pickup|collection|handover|return|meeting)(?:address|location|place|point|landmark|instructions?|map(?:url|link)?|directions?(?:url|link)?|postcode)|(?:support|leo|team)(?:phone|phonenumber|number))$/.test(normalized);
}

function publicVoiceText(value: string): string {
  return redactPickupDisclosureText(value)
    .replace(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/gi, "[Postcode hidden]")
    .replace(/(?<!\w)(?:\+44|0044|0)(?:[\s().-]*\d){9,11}(?!\w)/g, "[Phone number hidden]")
    .replace(/\b\d{1,5}[a-z]?\s+(?:[a-z0-9.'’\-]+\s+){0,6}(?:street|road|avenue|lane|square|place|way|drive|court|close|terrace)\b/gi, "[Street address hidden]")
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
    if (callerContactField && redactPickupDisclosureText(contact) === contact) return [key, entry];
    return [key, voicePublicContext(entry)];
  }));
  return value;
}

export function callerProvidedContactContext(value: string): string[] {
  const safe = redactPickupDisclosureText(value);
  const postcode = safe.match(/\b(?:my\s+)?delivery\s+postcode\s*(?:is|:|=)\s*(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i)?.[1];
  const phone = safe.match(/\b(?:my\s+(?:callback\s+)?(?:mobile|phone)(?:\s+number)?\s*(?:is|:|=)|call\s+me\s+(?:on|at))\s*((?:\+44|0044|0)(?:[\s().-]*\d){9,11})(?!\w)/i)?.[1];
  return [
    ...(postcode ? [`Caller-provided delivery postcode: ${postcode}`] : []),
    ...(phone ? [`Caller-provided callback phone: ${phone.trim()}`] : []),
  ];
}

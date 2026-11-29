const topics: Array<[string, RegExp]> = [
  ["delivery", /\b(deliver(?:y|ies|ed)?|courier|postcode)\b/i],
  ["verification", /\b(verif(?:y|ication|ied)|didit|identity|selfie|proof of address|upload(?:ing)?)\b/i],
  ["rental dates", /\b(extend|extension|reschedul\w*|return time|pickup time|late)\b/i],
  ["equipment", /\b(camera|lens|lenses|gear|equipment|kit|availability|available)\b/i],
  ["payment", /\b(pay(?:ment|ments|ing)?|refund|credit|invoice|charg(?:e|ed|es))\b/i],
  ["membership", /\b(membership|subscription|encore|member)\b/i],
];

export function resolvedInquiryAlertBody(message: unknown): string {
  const text = typeof message === "string" ? message.slice(0, 4000) : "";
  const matches = topics.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
  if (matches.length === 1 || matches.length === 2) return `Gaffer answered a question about ${matches.join(" and ")}. No reply after 10 minutes.`;
  return "Gaffer answered an enquiry. No reply after 10 minutes.";
}

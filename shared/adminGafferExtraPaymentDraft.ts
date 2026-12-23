/** Parse explicit, single-amount requests only. Preparing a draft never sends it. */
export function parseAdminGafferExtraPaymentDraft(question: string): number | null {
  const text = question.trim();
  if (text.length > 200) return null;
  const amount = "([0-9]{1,6}(?:\\.[0-9]{1,2})?)";
  const rental = "(?:\\s+(?:for|on)\\s+(?:this|the|selected)\\s+(?:rental|booking))?";
  const patterns = [
    new RegExp(`^(?:please\\s+)?(?:prepare|draft|preview)\\s+(?:an?\\s+)?(?:extra|additional)\\s+(?:rental\\s+)?payment\\s+(?:of\\s+)?£\\s*${amount}${rental}[?.!]?$`, "i"),
    new RegExp(`^(?:please\\s+)?(?:prepare|draft|preview)\\s+(?:an?\\s+)?(?:payment\\s+link|payment\\s+request)\\s+for\\s+(?:an?\\s+)?(?:extra|additional)\\s+£\\s*${amount}${rental}[?.!]?$`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const [whole, fraction = ""] = match[1].split(".");
    const pence = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(pence) ? pence : null;
  }
  return null;
}

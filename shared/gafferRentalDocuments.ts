export function requestedRentalDocument(value: string): "invoice" | "return" | null {
  const text = value.normalize("NFKC").replace(/[’‘]/g, "'").trim();
  if (!text || text.length > 250 ||
      /\b(?:vat|change|edit|amend|wrong|incorrect|company|claim|insurance|refund|cancel|deposit|subscription|membership|business|another|send (?:it|one|me|us)|email (?:it|one|me|us)|supplementary|additional|extension|add[- ]on|swap|adjustment)\b/i.test(text)) return null;
  if (missingRentalInvoice(value)) return "invoice";
  const request = /^(?:(?:can|could|may|would)\s+(?:i|we)\s+(?:please\s+)?|(?:where|how)\s+(?:can|do|should)\s+(?:i|we)\s+|(?:i|we)\s+(?:need|want|would like)\s+to\s+|please\s+)?(?:download|open|see|find|get|view|access)\s+(?:(?:a copy of\s+)?(?:my|our|the|this)\s+)?(?:(?:booking|rental|original)\s+)?(invoice|return statement)(?:\s+for\s+(?:this|my|our)\s+(?:booking|rental))?(?:\s+please)?[?.!]*$/i.exec(text);
  if (!request) return null;
  return /^invoice$/i.test(request[1]) ? "invoice" : "return";
}

export function missingRentalInvoice(value: string): boolean {
  const text = value.normalize("NFKC").replace(/[’‘]/g, "'").trim();
  return /^(?:(?:i|we)\s+(?:(?:can't|cannot|couldn't)\s+(?:find|see|open|download)|(?:haven't|have not|didn't|did not)\s+(?:received?|get))\s+(?:my|our|the)\s+(?:rental\s+|booking\s+)?invoice|(?:my|our|the)\s+(?:rental\s+|booking\s+)?invoice\s+(?:is missing|(?:isn't|is not)\s+(?:showing|available|there)|(?:hasn't|has not)\s+arrived))(?:\s+in\s+(?:my|our|the)\s+account)?(?:\s+yet)?[?.!]*$/i.test(text);
}

export function rentalDocumentLibraryAction(): string {
  return "[Open invoices](/account#invoices)";
}

export type AdminGafferAdditionDraft = { search: string; quantity: number };

export function validAdminGafferAdditionDraft(value: unknown): value is AdminGafferAdditionDraft {
  if (!value || typeof value !== "object") return false;
  const { search, quantity } = value as AdminGafferAdditionDraft;
  return typeof search === "string" && search.trim() === search && search.length >= 2 && search.length <= 120 &&
    !/[\r\n"“”]/.test(search) && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 20;
}

/** Prefill search only. The operator must select the listing and review the normal quote. */
export function parseAdminGafferAdditionDraft(question: string): AdminGafferAdditionDraft | null {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:adding|an?\s+addition\s+of)\s+(\d{1,2})\s*(?:x\s*)?["“]([^"”\r\n]{2,120})["”](?:\s+to\s+(?:this|the|selected)\s+(?:rental|booking))?\s*[.!]?$/i.exec(question.trim());
  if (!match) return null;
  const draft = { search: match[2].trim(), quantity: Number(match[1]) };
  return validAdminGafferAdditionDraft(draft) ? draft : null;
}

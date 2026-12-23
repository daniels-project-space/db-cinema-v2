export type AdminGafferRemovalDraft = { index: number; identity: string; title: string; action?: "replace" };

// Replacement drafts use the same immutable rental-line identity as removals.
export function parseAdminGafferReplacementRequest(question: string) {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:the\s+)?(?:replacement|swap)\s+(?:for|of)\s+item\s+([1-9][0-9]?)\s*[.!]?$/i.exec(question.trim());
  return match ? Number(match[1]) - 1 : null;
}

export function parseAdminGafferRemovalRequest(question: string) {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:the\s+)?remov(?:al\s+of|e)\s+item\s+([1-9][0-9]?)\s*[.!]?$/i.exec(question.trim());
  return match ? Number(match[1]) - 1 : null;
}

export function validAdminGafferRemovalDraft(value: unknown): value is AdminGafferRemovalDraft {
  if (!value || typeof value !== "object") return false;
  const { index, identity, title, action } = value as AdminGafferRemovalDraft;
  return Number.isSafeInteger(index) && index >= 0 && index < 99 &&
    (action === undefined || action === "replace") &&
    typeof identity === "string" && identity.length > 0 && identity.length <= 500 &&
    typeof title === "string" && title.trim().length > 0 && title.length <= 120;
}

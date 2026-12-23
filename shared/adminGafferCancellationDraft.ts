export type AdminGafferCancellationDraft = {
  choice: "refund" | "credit" | "no_refund";
  reason: string;
};

/** Explicit instructions only. The existing cancellation form handles settlement. */
export function parseAdminGafferCancellationDraft(question: string): AdminGafferCancellationDraft | null {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:a\s+)?(?:rental\s+)?cancellation\s+(?:with\s+(?:a\s+)?(refund|credit)|(?:with\s+)?(no refund))\s+(?:because|reason:)\s+([\s\S]+)$/i.exec(question.trim());
  if (!match) return null;
  const choice = match[1]?.toLowerCase() === "refund" ? "refund" : match[1]?.toLowerCase() === "credit" ? "credit" : "no_refund";
  const draft = { choice, reason: match[3].trim() } as AdminGafferCancellationDraft;
  return validAdminGafferCancellationDraft(draft) ? draft : null;
}

export function validAdminGafferCancellationDraft(value: unknown): value is AdminGafferCancellationDraft {
  if (!value || typeof value !== "object") return false;
  const { choice, reason } = value as AdminGafferCancellationDraft;
  return ["refund", "credit", "no_refund"].includes(choice) && typeof reason === "string" &&
    reason.trim().length >= 5 && reason.trim().length <= 400;
}

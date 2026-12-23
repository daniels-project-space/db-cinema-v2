/** Opens the existing inspection form only. No return or payment is authorised. */
export type AdminGafferReturnDraft = { sendReviewRequest: boolean };

export function parseAdminGafferReturnDraft(question: string): AdminGafferReturnDraft | null {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:a\s+)?(?:clean\s+)?(?:rental\s+)?return\s+(with|without)\s+(?:a\s+)?review\s+(?:email|request)(?:\s+for\s+(?:this|the|selected)\s+(?:rental|booking))?[?.!]?$/i.exec(question.trim());
  return match ? { sendReviewRequest: match[1].toLowerCase() === "with" } : null;
}

export function validAdminGafferReturnDraft(value: unknown): value is AdminGafferReturnDraft {
  return !!value && typeof value === "object" &&
    typeof (value as AdminGafferReturnDraft).sendReviewRequest === "boolean";
}

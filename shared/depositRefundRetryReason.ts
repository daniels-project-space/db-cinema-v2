/** A missing reason remains compatible with already-open legacy admin clients. */
export function normalizeDepositRefundRetryReason(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw Error("A refund retry reason is required.");
  const reason = value.trim();
  if (reason.length < 10 || reason.length > 1000) throw Error("Enter a refund retry reason between 10 and 1,000 characters.");
  return reason;
}

/** Start enforcement only after the updated admin interface is live. */
export function assertDepositRefundRetryReasonForNewRequest(reason: string | undefined, enforcement: string | undefined): void {
  if (enforcement === "enabled" && reason === undefined) throw Error("Refresh this page and enter a reason before retrying the refund.");
}

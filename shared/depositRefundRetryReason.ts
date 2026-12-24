/** A missing reason remains compatible with already-open legacy admin clients. */
export function normalizeDepositRefundRetryReason(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw Error("A refund retry reason is required.");
  const reason = value.trim();
  if (reason.length < 10 || reason.length > 1000) throw Error("Enter a refund retry reason between 10 and 1,000 characters.");
  return reason;
}

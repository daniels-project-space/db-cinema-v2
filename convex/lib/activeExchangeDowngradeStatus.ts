/** Admin-only summary of recorded evidence. A refund is never an applied exchange. */
export function activeExchangeDowngradeStatus(operation: {
  managerDecision?: string;
  handoverReceipt?: string;
  refundIntent?: unknown;
  refundSources: Array<{ paymentIntentId: string; amountPence: number }>;
  refundAttempts?: Array<{ paymentIntentId: string; amountPence: number; status: string }>;
} | null | undefined, conflict: boolean): string {
  if (!operation) return "Adjustment not staged · rental unchanged";
  if (conflict) return "Refund or stock conflict · team review needed";
  const attempts = operation.refundAttempts ?? [];
  if (attempts.length && (!operation.refundIntent ||
      attempts.length > operation.refundSources.length ||
      attempts.some((attempt, index) =>
        !operation.refundSources[index] ||
        attempt.paymentIntentId !== operation.refundSources[index].paymentIntentId ||
        attempt.amountPence !== operation.refundSources[index].amountPence)))
    return "Refund evidence does not match · team review needed";
  if (attempts.some(attempt => attempt.status === "failed"))
    return "Refund failed · team review needed";
  if (attempts.some(attempt => attempt.status === "awaiting_approval"))
    return "Refund awaiting Stripe approval · rental unchanged";
  if (attempts.some(attempt => attempt.status === "unknown"))
    return "Refund outcome unconfirmed · checking required";
  if (attempts.some(attempt => attempt.status === "pending"))
    return "Refund pending at Stripe · rental unchanged";
  if (attempts.length && attempts.length === operation.refundSources.length &&
      attempts.every(attempt => attempt.status === "succeeded"))
    return "Refund succeeded · rental change still needs reconciliation";
  if (operation.refundIntent) return "Refund not fully confirmed · rental unchanged";
  if (operation.managerDecision && operation.handoverReceipt)
    return "Handover recorded · refund not started";
  return "Refund workflow staged · rental unchanged";
}

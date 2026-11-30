export function cancellationActionMessage(result: { mode: string; refundAmount: number; creditAmount: number }, formatGbp: (amount: number) => string) {
  if (result.mode === "waiting") return "Rental cancelled. Check cancellation status for the refund or credit.";
  if (result.mode === "settled") return "Cancellation settled. See the cancellation details for the refund or credit.";
  return `Cancelled. Card refund ${formatGbp(result.refundAmount)}${result.creditAmount ? ` · account credit ${formatGbp(result.creditAmount)}` : ""}.`;
}

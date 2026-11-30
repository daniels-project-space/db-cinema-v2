export function rentalRefundProgress(refund: { status: string; refundReceipts?: ReadonlyArray<{ status: string }> }) {
  if (refund.refundReceipts?.some(receipt => receipt.status === "awaiting_approval")) {
    return "Refund requires approval in Stripe; it has not been completed.";
  }
  if (refund.status === "prepared") {
    return "Refund saved; Stripe has not confirmed it was sent.";
  }
  return "Refund status is being checked; completion is not confirmed.";
}

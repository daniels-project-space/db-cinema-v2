export function rentalRefundProgress(refund: { status: string; refundAmbiguity?: unknown; refundStatusConflict?: boolean; refundReceipts?: ReadonlyArray<{ status: string }> }) {
  if (refund.refundAmbiguity || refund.refundStatusConflict) {
    return "Stripe reports conflicting results. Review this refund before retrying.";
  }
  if (refund.status !== "succeeded" && refund.refundReceipts?.some(receipt => receipt.status === "awaiting_approval")) {
    return "Refund requires approval in Stripe; it has not been completed.";
  }
  if (refund.status === "failed") {
    return "Refund needs review. Check the existing attempt before issuing another.";
  }
  if (refund.status === "succeeded") return "Refund confirmed by Stripe.";
  if (refund.status === "prepared") {
    return "Refund saved; Stripe has not confirmed it was sent.";
  }
  return "Refund status is being checked; completion is not confirmed.";
}

export function extensionBaseLines(booking: { lineItems: unknown; returnTime?: string | null }) {
  return JSON.stringify([booking.lineItems, booking.returnTime ?? null]);
}

export function extensionPaymentNeedsReview(request: {
  status: string;
  paidSettlementReviewAt?: number;
  refundCreateAttemptAt?: number;
}) {
  return request.status === "awaiting_payment" && (request.paidSettlementReviewAt != null || request.refundCreateAttemptAt != null);
}

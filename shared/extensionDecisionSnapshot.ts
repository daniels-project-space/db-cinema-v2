export function pendingExtensionForOpenRental(
  request: { type: string; status: string; ownershipInvalidatedAt?: number; expiresAt?: number },
  booking: { status: string; cancellationDecision?: unknown; returnDecision?: unknown } | null,
  now: number,
) {
  return request.type === "extend" && request.status === "pending" && request.ownershipInvalidatedAt == null &&
    (request.expiresAt == null || request.expiresAt > now) &&
    !!booking && ["confirmed", "active"].includes(booking.status) && !booking.cancellationDecision && !booking.returnDecision;
}

export function extensionDecisionSnapshot(request: any): string {
  return JSON.stringify([
    request._id, request.bookingId, request.accountId, request.type, request.status,
    request.createdAt, request.expiresAt, request.extraDays, request.lineItemIndexes,
    request.baseLines, request.quoteItems, request.priceDelta, request.benefitKind,
    request.benefitLabel, request.benefitSaving, request.useAccountCredit,
    request.creditAppliedPence, request.cardDuePence, request.creditReservationId,
    request.requestedReturnTime, request.approvedReturnTime, request.adminLateTerms,
    request.adminLateAcceptedAt, request.adminLateAcceptedFingerprint,
    request.ownershipInvalidatedAt, request.stripePaymentLinkId,
  ]);
}

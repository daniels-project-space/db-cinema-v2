// Bind a review to the request and its proposed change, including legacy records.
export function renterRequestReviewSnapshot(request: any): string {
  return JSON.stringify([
    String(request._id), String(request.accountId), String(request.bookingId),
    request.kind, request.status ?? "pending", request.requestId ?? null,
    request.messageId ?? null, request.detail ?? "", request.requestedStart ?? null,
    request.requestedEnd ?? null, request.requestedSnapshot ?? null,
    request.requestedHandover ?? null, request.requestedItems ?? null,
    request.requestedDeliveryLegs ?? null, request.cancellationChoice ?? null,
    request.cancellationKindAtRequest ?? null, request.cancellationTermsVersion ?? null,
    request.creditOfferId ?? null, request.execution ?? null,
  ]);
}

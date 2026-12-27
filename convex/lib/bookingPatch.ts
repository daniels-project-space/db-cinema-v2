export const rmv2ConsumedBookingFields = new Set([
  "status", "checkoutPaidAt", "paidConfirmedAt", "stripePaymentIntentId", "stripeCheckoutSessionId",
  "checkoutPaymentStatus", "checkoutPaymentAmountPence", "idVerifyStatus", "verificationProvider",
  "verificationChecks", "verificationUpdatedAt", "depositHoldAmount", "depositHoldExpiresAt",
  "depositHoldStatus", "securityPolicyVersion", "savedCardStatus", "securityHoldPolicyVersion",
  "droneLicenceStatus", "fulfilment", "deliveryLegs", "address", "pickupTime", "returnTime",
  "subtotal", "discount", "deliveryFee", "depositAmount", "total", "currency", "lineItems",
  "guestName", "guestEmail", "customerId", "agreementSnapshot", "idVerifiedAt", "verificationExpiresAt",
  "idVerificationSource", "diditProviderPendingRevision", "diditConfirmedUndatedApproval", "diditSessionId",
  "verificationReusedFrom", "verificationReusedSourceSessionId", "verificationLateBlockedProviderStatus",
  "verificationLateBlockedAt", "verificationLateApprovalBlocked", "noHandoverClosureFence", "checkoutLocalStockStatus",
]);

export function canonicalStoredValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalStoredValue);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalStoredValue((value as Record<string, unknown>)[key])]));
  return value;
}

export function sameStoredValue(current: unknown, next: unknown) {
  if (Object.is(current, next)) return true;
  if (typeof current !== "object" || typeof next !== "object" || current == null || next == null) return false;
  return JSON.stringify(canonicalStoredValue(current)) === JSON.stringify(canonicalStoredValue(next));
}

/** Keep Didit fences, but do not refresh verificationUpdatedAt or queue Rental Manager unless a consumed field changed. */
export function bookingPatchForWrite(booking: any, patch: Record<string, unknown>) {
  const next = { ...patch };
  if ("verificationUpdatedAt" in next) {
    const rest = { ...next };
    delete rest.verificationUpdatedAt;
    if (!Object.keys(rest).some(key => rmv2ConsumedBookingFields.has(key) && !sameStoredValue(booking?.[key], rest[key])))
      delete next.verificationUpdatedAt;
  }
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) if (!sameStoredValue(booking?.[key], value)) changed[key] = value;
  return { changed, feedsRmv2: Object.keys(changed).some(key => rmv2ConsumedBookingFields.has(key)) };
}

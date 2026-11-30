import { bookingCancelKind, SEVEN_DAY_CANCELLATION_VERSIONS } from "../../src/lib/cancellationPolicy";

export function creditOfferFingerprint(b: any) {
  return JSON.stringify([b.total, b.creditApplied ?? 0, b.stripePaymentIntentId, b.stripeDepositIntentId,
    b.depositHoldRenewalIntentId, b.activeAdditionId, b.lineItems, b.currency, b.depositAmount,
    b.securityPolicyVersion, b.paymentSources, b.spentCreditPence, b.creditAllocations]);
}
export function assertCreditOffer(offer: any, b: any) {
  if(b?.agreementDocs?.some((d:any)=>d.kind==="cancellation"&&(SEVEN_DAY_CANCELLATION_VERSIONS as readonly string[]).includes(d.version)))throw Error("Use this rental's recorded cancellation schedule; the legacy deposit-to-credit offer does not apply.");
  if (!offer || offer.bookingId !== b._id || offer.expiresAt <= Date.now() || b.status !== "confirmed" ||
    bookingCancelKind(b, Date.now()) !== "full_refund" ||
    offer.fingerprint !== creditOfferFingerprint(b) || b.activeAdditionId || b.returnDecision)
    throw Error("This credit offer is no longer available. Please ask the team for a new quote.");
}

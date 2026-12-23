import { bookingVerificationExpired, verificationNoticeBlocked, verificationWindowClosed } from "./verificationProgress";
import { bookingVerificationProvenance, renterRentalActionReady } from "./renterRentalActionGate";
import { gafferBookingLineItemHasOrderedDates, gafferBookingLineItemsHaveOrderedDates } from "./gafferBookingContext";
import { cashDepositSettlementConfirmed } from "./depositRefundStatus";
import { hasCashDepositPolicy } from "./rentalSecurity";

export function gafferReplyEvidence(booking: any, pendingExtension?: any): string | null {
  if (!booking) return null;
  const checks = booking.verificationChecks;
  return JSON.stringify({
    status: booking.status ?? null,
    returnStatementIssuedAt: booking.status === "returned" ? booking.returnStatement?.issuedAt ?? null : null,
    payment: booking.paidConfirmedAt ?? null,
    settlement: [booking.securityPolicyVersion ?? null, booking.savedCardLimit ?? null,
      booking.depositAmount ?? null, booking.depositRefundAmount ?? null,
      hasCashDepositPolicy(booking.securityPolicyVersion) ? cashDepositSettlementConfirmed(booking) : null,
      booking.depositKept ?? null, booking.depositHoldStatus ?? null,
      booking.savedCardChargePaidPence ?? null, booking.savedCardChargeReservedPence ?? null,
      booking.lateFeeAmount ?? null, booking.lateFeeStatus ?? null],
    price: [booking.total ?? null, booking.subtotal ?? null, booking.discount ?? null,
      booking.creditApplied ?? null, booking.membershipCreditApplied ?? null, booking.deliveryFee ?? null],
    verification: booking.idVerifyStatus ?? null,
    providerPendingRevision: booking.diditProviderPendingRevision ?? null,
    provider: booking.verificationProvider ?? null,
    source: booking.idVerificationSource ?? null,
    verifiedAt: booking.idVerifiedAt ?? null,
    expiry: booking.verificationExpiresAt ?? null,
    checks: [checks?.identity ?? null, checks?.selfie ?? null, checks?.address ?? null],
    undated: booking.diditConfirmedUndatedApproval === true,
    lateStatus: booking.verificationLateBlockedProviderStatus ?? null,
    lateAt: booking.verificationLateBlockedAt ?? null,
    verificationWindowClosed: verificationNoticeBlocked(booking) || verificationWindowClosed(booking),
    stock: booking.checkoutLocalStockStatus ?? null,
    lineItemsComplete: gafferBookingLineItemsHaveOrderedDates(booking.lineItems),
    items: Array.isArray(booking.lineItems) ? booking.lineItems.map((line: any) => gafferBookingLineItemHasOrderedDates(line) ? ({
      listingId: line.listingId ?? null, title: line.title ?? null, qty: line.qty ?? null,
      start: line.start ?? null, end: line.end ?? null, lineTotal: line.lineTotal ?? null,
      pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null,
    }) : ({ invalidLine: true })) : null,
    pickupTime: booking.pickupTime ?? null,
    returnTime: booking.returnTime ?? null,
    fulfilment: booking.fulfilment ?? null,
    deliveryLegs: booking.deliveryLegs ?? null,
    changeLocks: [booking.activeAdditionId ?? null, booking.activeDeliveryQuoteId ?? null,
      booking.activeExtensionId ?? null, booking.activePriceAdjustmentId ?? null,
      booking.activeItemSwapId ?? null, booking.activeExchangeProposalId ?? null, booking.returnDecision ?? null, booking.cancellationDecision ?? null],
    pendingExtension: pendingExtension ? [pendingExtension._id, pendingExtension.status, pendingExtension.extraDays ?? null,
      pendingExtension.priceDelta ?? null, pendingExtension.requestedReturnTime ?? null,
      pendingExtension.approvedReturnTime ?? null, pendingExtension.quoteItems ?? null,
      pendingExtension.adminLateTerms ?? null, pendingExtension.adminLateAcceptedAt ?? null,
      pendingExtension.expiresAt ?? null, pendingExtension.adminLateTerms || pendingExtension.status === "awaiting_payment" ? Number.isSafeInteger(pendingExtension.expiresAt) && pendingExtension.expiresAt > Date.now() : null,
      pendingExtension.paymentReviewRequired === true, pendingExtension.renterProposal ?? null] : null,
    provenance: bookingVerificationProvenance(booking),
    expired: bookingVerificationExpired(booking),
    handoverReady: renterRentalActionReady(booking),
  });
}

import type { Infer } from "convex/values";
import type { replacementCustomerOffer } from "../convex/lib/componentReplacementQuoteFields";

type Offer = Infer<typeof replacementCustomerOffer>;

export function replacementReview(offer: Offer) {
  const item = offer.items[offer.replacementIndex];
  if (!item || !Number.isSafeInteger(offer.priceAdjustmentPence) || !Number.isSafeInteger(offer.replacementValuePence))
    throw new Error("The replacement offer is incomplete. Please request a new quote.");
  return {
    replacement: { item: item.title, original: offer.originalComponentName, replacement: offer.replacementComponentName, adjustmentPence: offer.priceAdjustmentPence! },
    items: offer.items.map(({ title, start, end, pickupTime, returnTime, quantity, totalPence }) => ({ title, start, end, ...(pickupTime ? { pickupTime } : {}), ...(returnTime ? { returnTime } : {}), quantity, totalPence })),
    amounts: { subtotalPence: offer.subtotalPence, discountPence: offer.discountPence, deliveryPence: offer.deliveryPence, sameDayFeePence: offer.sameDayFeePence, membershipFeePence: offer.membershipFeePence, creditPence: offer.creditPence, securityPaymentPence: offer.securityPaymentPence, totalDuePence: offer.totalDuePence },
    security: { policy: offer.securityPolicyVersion, protection: offer.protection, equipmentValuePence: offer.replacementValuePence!, savedCardLimitPence: offer.savedCardLimitPence, holdPence: offer.securityHoldPence, ...(offer.securityWaiverReason ? { waiverReason: offer.securityWaiverReason } : {}) },
    customer: { email: offer.customerEmail, ...(offer.customerName ? { name: offer.customerName } : {}), ...(offer.customerPhone ? { phone: offer.customerPhone } : {}), ...(offer.billingAddress ? { billingAddress: offer.billingAddress } : {}), ...(offer.billingPostcode ? { billingPostcode: offer.billingPostcode } : {}) },
    fulfilment: { method: offer.fulfilment, ...(offer.deliveryLegs ? { legs: offer.deliveryLegs } : {}), ...(offer.deliveryAddress ? { address: offer.deliveryAddress } : {}), ...(offer.deliveryPostcode ? { postcode: offer.deliveryPostcode } : {}), ...(offer.pickupTime ? { pickupTime: offer.pickupTime } : {}), ...(offer.returnTime ? { returnTime: offer.returnTime } : {}) },
    ...(offer.funding?.selectedMembership ? { membership: offer.funding.selectedMembership } : {}),
    ...(offer.funding ? { funding: { benefit: offer.funding.benefitKind, useAccountCredit: offer.funding.useAccountCredit, refundCreditPence: offer.funding.refundCreditPence, earnedCreditPence: offer.funding.earnedCreditPence, membershipCreditPence: offer.funding.membershipCreditPence, quotedDeliveryPence: offer.funding.quotedDeliveryPence, ...(offer.funding.promoCode ? { promoCode: offer.funding.promoCode } : {}), ...(offer.funding.referralCode ? { referralCode: offer.funding.referralCode } : {}) } } : {}),
    cancellationProtectionEnabled: offer.cancellationProtectionEnabled,
    documents: offer.documents.map(({ kind, version, title }) => ({ kind, version, title })),
  };
}

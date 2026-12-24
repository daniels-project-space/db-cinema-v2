"use node";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ASSESSMENT_SECURITY_POLICY_VERSION } from "../../shared/rentalSecurity";
import { CHECKOUT_QUOTE_PROOF_LIFETIME_MS } from "../../shared/checkoutQuoteGate";

function payload(price: any, input: any, privateDetails = true) {
  return JSON.stringify({
    ...(privateDetails ? {customerEmail:price.customerEmail,accountId:price.acct?._id ?? null} : {}),
    fulfilment:input.fulfilment,deliveryLegs:input.fulfilment === "delivery" ? (input.deliveryLegs ?? "round_trip") : null,...(privateDetails ? {address:input.fulfilment === "delivery" ? (input.address ?? null) : null,deliveryPostcode:input.fulfilment === "delivery" ? (input.deliveryPostcode ?? null) : null} : {}),
    ...(input.fulfilment === "delivery" && input.deliveryPricingVersion ? {deliveryPricingVersion:input.deliveryPricingVersion} : {}),
    selectedMembership:input.selectedMembership ? {tier:input.selectedMembership.tier,intro:input.selectedMembership.intro} : null,useAccountCredit:input.useAccountCredit !== false,...(privateDetails ? {promoCode:input.promoCode ?? null} : {}),
    ...(price.marketingPromoTerms ? { marketingPromoTerms: price.marketingPromoTerms } : {}),
    items:price.items.map((item:any)=>({listingId:item.listingId,title:item.title,start:item.start,end:item.end,qty:item.qty,pickupTime:item.pickupTime ?? null,returnTime:item.returnTime ?? null,total:item.total,dailyRate:item.dailyRate,deposit:item.deposit,accessoryOffer:item.accessoryOffer ?? null})),
    subtotal:price.subtotal,totalReduction:price.totalReduction,benefitKind:price.benefitKind,deliveryFee:price.deliveryFee,quotedDeliveryFee:price.quotedDeliveryFee,deliveryGroups:privateDetails ? price.deliveryGroups : price.deliveryGroups?.map((group:any)=>({start:group.start,end:group.end,quotedFee:group.quotedFee,fee:group.fee,oneWay:group.oneWay,vehicle:group.vehicle})),sameDayFee:price.sameDayFee,
    depositAmount:price.depositAmount,depositHoldAmount:price.depositHoldAmount,savedCardLimit:price.savedCardLimit,securityPolicyVersion:price.securityPolicyVersion,securityWaiverReason:price.securityWaiverReason ?? null,
    refundCreditApplied:price.refundCreditApplied,earnedCreditApplied:price.earnedCreditApplied,membershipCreditApplied:price.membershipCreditApplied,membershipFee:price.membershipFee,combinedTotalDue:price.combinedTotalDue,membershipSignupOfferSaving:price.membershipSignupOfferSaving,weekendSaving:price.weekendSaving,loyaltySaving:price.loyaltySaving,deliveryReduction:price.deliveryReduction,
    replacementSum:price.replacementSum,protection:price.protection,pricingVersion:price.pricingVersion,discountAllocationVersion:price.discountAllocationVersion ?? null,
    cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true" && price.securityPolicyVersion === ASSESSMENT_SECURITY_POLICY_VERSION,
    accessoryOfferDiscount:price.accessoryOfferDiscount,rentalSaving:price.rentalSaving,...(privateDetails ? {appliedCode:price.appliedCode ?? null,referralCode:price.referralCode ?? null,referralRewardId:price.referralRewardId ?? null} : {}),
  });
}

function signature(price:any, input:any, expiresAt:number, secret:string) {
  return createHmac("sha256", secret).update("dbc-checkout-quote-v1\0").update(String(expiresAt)).update("\0").update(payload(price,input)).digest("hex");
}

export function checkoutQuoteSemantic(price:any, input:any) {
  return createHash("sha256").update("dbc-checkout-quote-semantic-v1\0").update(payload(price,input,false)).digest("hex");
}

export function issueCheckoutQuoteProof(price:any, input:any, secret:string | undefined, now=Date.now()) {
  if (!secret) return undefined;
  const expiresAt=now+CHECKOUT_QUOTE_PROOF_LIFETIME_MS;
  return `${expiresAt}.${signature(price,input,expiresAt,secret)}`;
}

export function checkoutQuoteProofMatches(proof:string | undefined, price:any, input:any, secret:string | undefined, now=Date.now()) {
  if (!secret || typeof proof !== "string" || !/^\d{13}\.[a-f0-9]{64}$/.test(proof)) return false;
  const [timestamp, mac]=proof.split("."), expiresAt=Number(timestamp);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now+CHECKOUT_QUOTE_PROOF_LIFETIME_MS) return false;
  const expected=Buffer.from(signature(price,input,expiresAt,secret),"hex"), supplied=Buffer.from(mac,"hex");
  return timingSafeEqual(expected,supplied);
}

"use node";
import { londonFormatter } from "../shared/londonTime";
import { renterError } from "../shared/renterErrors";
import { assertDepositRefundRetryReasonForNewRequest, normalizeDepositRefundRetryReason } from "../shared/depositRefundRetryReason";
import { returnedRefundBalance } from "./lib/failedRefundBalance";
import { observeReturnRefunds, returnRefundObservationSnapshot } from "./lib/returnRefundObservation";
import { reviewFollowUpClaimed } from "./lib/reviewEligibility";
import {depositRefundState,depositRefundStatementFields} from "../shared/depositRefundStatus";
import { normalizeRentalLineTimes } from "../shared/rentalLineTimes";
import { scheduledReturnEstimateAt } from "../shared/rentalWindow";
import { bookingVerificationProvenance } from "../shared/renterRentalActionGate";
import { isStripeCheckoutReference } from "../shared/stripeCheckoutReference";
import { validAccountEmail } from "../shared/accountAuth";
import { isCheckoutPhone, isPhoneLike } from "../shared/checkoutPhone";
import { billingAddressContainsPostcode, billingAddressHasStreetOrLocality, isCheckoutBillingPostcode } from "../shared/checkoutBillingPostcode";
import { checkoutDeliveryQuoteAddressGate, deliveryAddressHasConflictingPostcode, normalizeDeliveryPostcode } from "../shared/deliveryPostcode";
import { assertNewRentalPickups, PickupTimePassedError } from "../shared/newRentalDates";
import { assertCheckoutLineLimit, assertCheckoutLineShape } from "../shared/checkoutLineLimit";
import { assertStripeCheckoutLineLimit, stripeCheckoutLineLimitExceeded } from "../shared/stripeCheckoutLineLimit";

import Stripe from "stripe";
import { isRejectedPendingDiditBooking } from "./lib/paidCheckoutReceipt";
import { hasCheckoutPaymentEvidence } from "./lib/unpaidCheckoutCancellation";
import {operatorCancellationCreditAllowed,operatorCancellationOptions} from "../shared/operatorCancellationCredit";
import { isPickupHoldPolicyVersion, pickupHoldEligible } from "../shared/pickupSecurity";
import { ASSESSMENT_SECURITY_POLICY_VERSION, CARD_HOLD_SECURITY_POLICY_VERSION, hasCashDepositPolicy, isCardHoldSecurityPolicy, SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy, currentRentalSecurityPolicy } from "../shared/rentalSecurity";
import { isSavedCardRental, savedCardRentalValue } from "../shared/savedCardSecurity";
import { assertValidActualReturnTime, hasUnclaimedReturnHold, isZeroSecurityCleanReturn, returnSecurityPlan, refundableDepositPlan } from "../shared/returnSettlement";
import { returnStatementEmail, type ReturnStatementData } from "../shared/returnStatement";
import { assertDamageClaimItem, type InspectionInput } from "../shared/returnInspection";
import { isChatImageType } from "../shared/chatAttachmentPolicy";
import { addMembershipRefund, rentalRefundBalance } from "./lib/rentalRefundBalance";
import { checkoutCreditSpentPence } from "./lib/checkoutCredit";
import { recoverApprovedRefund, RefundReviewRequired, type RefundReceipt } from "./lib/approvedRefund";
import { createHash } from "node:crypto";
import { verifyGuestBasketCapability } from "../shared/guestBasketCapability";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { internal, api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { v, ConvexError } from "convex/values";
import { checkoutStockAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { inspectionInput } from "./lib/returnInspectionFields";
import { assertCreditOffer, creditOfferFingerprint } from "./lib/rentalCreditPolicy";
import { adminCancellationPaymentPlan,cancellationPaymentPlan,rentalRefundPlan,securityReturnPlan } from "./lib/rentalPaymentPlan";
import { applyRentalItemCreditsToPaymentBalances } from "./lib/rentalItemCredits";
import { hasAmbiguousBookingLateRate, lateFeeQuote, returnCustodyPricing } from "./lib/lateFee";
import { assertCurrentAgreement, agreementRequestFingerprint } from "../shared/rentalAgreement";
import { STRIPE_CHECKOUT_SESSION_PATH } from "../shared/chatLinkSafety";
import { checkoutMailTransportReadiness, rentalCheckoutReady, rentalMailConfiguration, rentalPaymentConfiguration, rentalReceiptOrigin, rentalVerificationConfigured } from "./lib/rentalCheckoutReadiness";
export { checkoutMailTransportReadiness } from "./lib/rentalCheckoutReadiness";
import { RENTAL_DRAFT_RELEASE_READY } from "../shared/rentalAgreementRelease";
import { sendRentalContextEmail } from "./lib/rentalContextEmail";
import { assertDiditCheckoutCapacity } from "./lib/diditCapacity";
import { ensureCheckoutCustomer } from "./lib/stripeCustomer";
import { tierByKey, TIERS } from "./lib/membership";
import { checkoutLineAllocation } from "../shared/checkoutLineAllocation";
import { checkoutAccessoryLineAllocation } from "../shared/checkoutAccessoryAllocation";
import { CHECKOUT_ACCESSORY_OFFER, CheckoutAccessoryOfferChangedError, validateCheckoutAccessoryOfferSet } from "../shared/checkoutAccessoryOffer";
import { cancellationSettlement } from "../src/lib/cancellationPolicy";
import { MEMBERSHIP_BASKET_MINIMUM } from "../shared/checkoutMembershipCredit";
import { assertCheckoutRentalTimeWindow, calculateRentalPrice, hasCompleteCheckoutSchedule, normalizeCheckoutRentalTimes, type RentalPriceOptions } from "./lib/rentalPrice";
import { verifyDeliveryPreviewProof } from "../shared/deliveryPreviewProof";
import { groupDeliveryItems, TIMED_DELIVERY_PRICING_VERSION } from "../shared/deliveryGroups";
import { checkoutSessionState, expireUnpaidCheckoutSession, isZeroDueCheckoutSetup } from "./lib/checkoutSessionRecovery";
import { isCardOnlyRentalSession, rentalCardMethodExclusions } from "./lib/rentalStripePaymentMethods";
import { issueCheckoutQuoteProof, checkoutQuoteProofMatches, checkoutQuoteSemantic } from "./lib/checkoutQuoteProof";
import { paidRecurringMembership, wasInvoiceCollectedByStripe } from "./lib/membershipBilling";
import { resolveMembershipInvoiceSnapshot, type MembershipPriceSnapshot } from "./lib/membershipInvoiceSnapshot";
import { MEMBERSHIP_TERMS_VERSION,PREVIOUS_MEMBERSHIP_TERMS_VERSION,membershipActiveNow,membershipTierFor } from "../shared/membership";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION, guestMembershipAccountConsentMatchesRentalAgreement } from "../shared/legalVersioning";
import { assertOwnerReturnClaimToken } from "./lib/ownerReturnClaim";
import { toPence as pence } from "./lib/pricing";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../shared/checkoutQuoteGate";

import { DELIVERY_QUOTE_CHANGED, RENTAL_PAYMENT_UNAVAILABLE, RENTAL_CONFIRMATION_UNAVAILABLE } from "../shared/checkoutQuoteError";
import { deliveryLineItemLabel } from "../shared/rentalDeliveryQuote";

const subActive = (status: string) => status === "active" || status === "trialing";
const deliveryDate = londonFormatter("en-GB", { day: "numeric", month: "short" });
const deliveryPeriod = (start: number, end: number) => start === end
  ? deliveryDate.format(new Date(start))
  : `${deliveryDate.format(new Date(start))}–${deliveryDate.format(new Date(end))}`;

type PriceQuoteResult = {
  quoteProof?: string;
  quoteSemantic: string;
  replacementValue: number;
  savedCardLimit: number;
  securityPolicyVersion: string;
  cancellationProtectionEnabled:boolean;
  benefitKind:string;refundCreditApplied:number;earnedCreditApplied:number;
  items: { listingId: string; start: number; end: number; pickupTime?: string; returnTime?: string; offerType?: string; title: string; total: number; dailyRate: number; accessoryOffer?: { percent: number; originalTotal: number; saving: number } }[];
  subtotal: number;
  depositHoldAmount: number;
  depositAmount: number;
  quotedDeliveryFee: number;
  deliveryFee: number;
  sameDayFee: number;
  deliveryGroups: {start:number;end:number;quotedFee:number;fee:number;oneWay:number;vehicle:string;vehicleLabel:string;km:number;load:number}[];
  reductionLabel?: string;
  totalReduction: number;
  accessoryOfferDiscount: number;
  creditApplied: number;
  availableAccountCredit:number;
  creditUseSelected:boolean;
  membershipCreditApplied: number;
  membershipNetSaving: number;
  membershipOffer: {tier:string;netSaving:number;state:"join"|"selected"|"current"}|null;
  membershipSignupOfferSaving: number;
  totalDue: number;
  deliveryReduction: number;
  securityWaiverReason?: string;
  weekendSaving: number;
  rentalSaving: number;
  loyaltySaving: number;
  membershipFee: number;
  combinedTotalDue: number;
  recommendations: {membershipSignupOfferSaving:number;intro:"trial"|"none";membershipCreditApplied:number;tier:string;name:string;monthlyFee:number;monthlyCredit:number;rentalSaving:number;deliverySaving:number;initialFee:number;netSaving:number;depositWaived:boolean}[];
};

/** Map a Stripe subscription back to one of our tier keys: price lookup_key (dbc_member_<key>,
 *  set by ensurePrice) first, then subscription metadata, then the monthly amount as a fallback. */
function tierKeyFromSub(sub: Stripe.Subscription): string | undefined {
  const price = sub.items?.data?.[0]?.price;
  const lk = price?.lookup_key ?? undefined;
  if (lk && lk.startsWith("dbc_member_v5_")) return lk.slice("dbc_member_v5_".length);
  if (lk && lk.startsWith("dbc_member_")) return lk.slice("dbc_member_".length);
  const meta = sub.metadata?.membershipTier;
  if (meta) return meta;
  const amt = price?.unit_amount ?? 0;
  return amt >= 9900 ? "studio" : amt >= 4900 ? "pro" : amt >= 1900 ? "plus" : undefined;
}

function stripe(options?: { timeout: number; maxNetworkRetries: number }) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY not set on the Convex deployment");
  return new Stripe(key, options);
}

/** The seven-day free trial is a standalone membership offer, never a rental-basket discount.
 * A previously reserved membership checkout is allowed to finish its original accepted terms. */
export function assertRentalBasketTrialAllowed(intro: string | undefined, existingReservation: boolean) {
  if (intro === "trial" && !existingReservation)
    throw new ConvexError({
      code: "CHECKOUT_MEMBERSHIP_TRIAL_UNAVAILABLE",
      message: "The free membership trial can only be started from the Memberships page, not added to a rental basket.",
    });
}

/** Preview the same authoritative calculation used when creating the Stripe session. */
const priceQuoteArgs = {
    items: v.array(v.object({
      listingId: v.id("listings"), title: v.optional(v.string()), start: v.number(), end: v.number(),
      qty: v.number(), total: v.optional(v.number()), deposit: v.optional(v.number()), offerType: v.optional(v.string()),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),
    })),
    useAccountCredit:v.optional(v.boolean()),
    token: v.optional(v.string()),
    customerEmail: v.string(),
    securityCustomer: v.optional(v.object({ name: v.string(), billingAddress: v.string() })),
    selectedMembership: v.optional(v.object({tier:v.string(),intro:v.union(v.literal("trial"),v.literal("credit"),v.literal("none"))})),
    fulfilment: v.union(v.literal("pickup"), v.literal("delivery")),
    pickupTime: v.optional(v.string()),
    returnTime: v.optional(v.string()),
    deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
    deliveryPricingVersion: v.optional(v.literal(TIMED_DELIVERY_PRICING_VERSION)),
    address: v.optional(v.string()),
    deliveryPostcode: v.optional(v.string()),
    deliveryFee: v.optional(v.number()),
    promoCode: v.optional(v.string()),
    protection: v.optional(v.union(v.literal("verify"), v.literal("deposit"))),
  };
export const priceQuote = action({
  args: priceQuoteArgs,
  handler: async (ctx, input): Promise<PriceQuoteResult> => {
    assertCheckoutLineLimit(input.items);
    assertCheckoutLineShape(input.items);
    const a = normalizeCheckoutRentalTimes(input);
    const checkoutSettings = await ctx.runQuery(api.settings.get, {});
    if (checkoutSettings.rentalCheckoutEnabled !== true)
      throw new ConvexError({ code: "CHECKOUT_PAUSED", message: RENTAL_CHECKOUT_PAUSED_MESSAGE });
    assertRentalBasketTrialAllowed(a.selectedMembership?.intro, false);
    const deliveryAddressGate = checkoutDeliveryQuoteAddressGate(a.fulfilment, a.address, a.deliveryPostcode);
    const priceOptions: RentalPriceOptions = {
      allowIncompleteDeliveryAddress: deliveryAddressGate.allowIncompleteAddressEstimate,
      deliveryQuotes: new Map(),
    };
    const priceInput = {
      ...a,
      items: a.items.map(item => ({ ...item, title: item.title ?? "Rental item", total: item.total ?? 0, deposit: item.deposit ?? 0 })),
      customer: { email: a.customerEmail, ...(a.token ? a.securityCustomer : undefined) },
    };
    const deliveryScheduleReady = a.fulfilment !== "delivery" || hasCompleteCheckoutSchedule(a.items);
    const price = await calculateRentalPrice(ctx, priceInput, undefined, priceOptions).catch(error => {
      // An older page can only refresh its date-based estimate until it reloads.
      if (a.fulfilment === "delivery" && deliveryScheduleReady && !a.deliveryPricingVersion &&
          error instanceof ConvexError && error.data && typeof error.data === "object" &&
          "code" in error.data && error.data.code === DELIVERY_QUOTE_CHANGED) {
        throw new ConvexError({
          code: "DELIVERY_PRICING_REFRESH",
          message: "Reload checkout to see the current delivery price for your selected times.",
        });
      }
      throw error;
    });
    assertStripeCheckoutLineLimit(price, !!a.selectedMembership);
    const base = a.selectedMembership ? await calculateRentalPrice(ctx, {...priceInput, selectedMembership:undefined}, undefined, priceOptions) : price;
    const netSaving = (preview: typeof price) => Math.round(((base.totalDue-base.depositAmount) - (preview.totalDue-preview.depositAmount+preview.membershipFee))*100)/100;
    const recommendations = (membershipActiveNow(price.acct) ? [] : await Promise.all(TIERS.filter(tier => Math.round((base.subtotal-base.totalReduction+base.deliveryFee)*100) >= MEMBERSHIP_BASKET_MINIMUM[tier.key]*100).map(async tier => {
      const intros: ("trial"|"none")[] = ["none"];
      const offers = await Promise.all(intros.map(async intro => {
        const preview = await calculateRentalPrice(ctx, {...priceInput, selectedMembership:{tier:tier.key,intro}}, undefined, priceOptions);
        if (stripeCheckoutLineLimitExceeded(preview, true)) return null;
        const rentalSaving = Math.round((base.subtotal-base.totalReduction-preview.subtotal+preview.totalReduction)*100)/100;
        const deliverySaving = base.deliveryFee-preview.deliveryFee;
        return {tier:tier.key,intro,membershipSignupOfferSaving:preview.membershipSignupOfferSaving,name:tier.name,monthlyFee:tier.monthlyGbp,monthlyCredit:tier.monthlyCredit,rentalSaving,deliverySaving,initialFee:preview.membershipFee,membershipCreditApplied:preview.membershipCreditApplied,netSaving:netSaving(preview),depositWaived:base.depositAmount>0&&preview.depositAmount===0};
      }));
      return offers.filter((offer): offer is NonNullable<typeof offer> => offer !== null).sort((x,y)=>y.netSaving-x.netSaving)[0] ?? null;
    }))).filter((offer): offer is NonNullable<typeof offer> => offer !== null);
    recommendations.sort((x,y)=>Number(y.netSaving>0)-Number(x.netSaving>0)||MEMBERSHIP_BASKET_MINIMUM[y.tier]-MEMBERSHIP_BASKET_MINIMUM[x.tier]);
    const membershipNetSaving = a.selectedMembership ? netSaving(price) : Math.round((price.rentalSaving + price.deliveryReduction)*100)/100;
    const recommended = recommendations.find(offer => offer.netSaving > 0);
    const activeTier = membershipActiveNow(price.acct) ? TIERS.find(tier => tier.key === membershipTierFor(price.acct)) : undefined;
    // Keep the exact displayed offer attached to the quote that calculated it.
    // The client must not infer quote identity from the monthly fee or account hydration.
    const membershipOffer: PriceQuoteResult["membershipOffer"] = a.selectedMembership
      ? {tier:a.selectedMembership.tier,netSaving:membershipNetSaving,state:"selected"}
      : activeTier
        ? {tier:activeTier.key,netSaving:membershipNetSaving,state:"current"}
        : recommended ? {tier:recommended.tier,netSaving:recommended.netSaving,state:"join"} : null;
    return {
      ...(deliveryAddressGate.issueQuoteProof && deliveryScheduleReady ? { quoteProof: issueCheckoutQuoteProof(price, a, process.env.INVOICE_SECRET) } : {}),
      quoteSemantic: checkoutQuoteSemantic(price, a),
      recommendations,
      membershipOffer,
      replacementValue: price.replacementSum,
      savedCardLimit: price.savedCardLimit,
      securityPolicyVersion: price.securityPolicyVersion,
      cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true"&&price.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION,
      membershipNetSaving,
      membershipCreditApplied: price.membershipCreditApplied,
      membershipSignupOfferSaving: price.membershipSignupOfferSaving,
      items: price.items.map((item) => ({ listingId: String(item.listingId), start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}), ...(item.offerType ? { offerType: item.offerType } : {}), title: item.title, total: item.total, dailyRate: item.dailyRate, ...(item.accessoryOffer ? { accessoryOffer: item.accessoryOffer } : {}) })),
      subtotal: price.subtotal,
      depositHoldAmount: price.depositHoldAmount,
      depositAmount: price.depositAmount,
      quotedDeliveryFee: price.quotedDeliveryFee,
      deliveryFee: price.deliveryFee,
      sameDayFee: price.sameDayFee,
      deliveryGroups: price.deliveryGroups,
      reductionLabel: price.reductionLabel,
      totalReduction: price.totalReduction,
      accessoryOfferDiscount: price.accessoryOfferDiscount,
      benefitKind: price.benefitKind,
      refundCreditApplied: price.refundCreditApplied,
      earnedCreditApplied: price.earnedCreditApplied,
      creditApplied: price.creditApplied,
      availableAccountCredit:price.availableAccountCredit,creditUseSelected:price.creditUseSelected,
      totalDue: price.totalDue,
      deliveryReduction: price.deliveryReduction,
      securityWaiverReason: price.securityWaiverReason,
      weekendSaving: price.weekendSaving,
      rentalSaving: price.rentalSaving,
      loyaltySaving: price.loyaltySaving,
      membershipFee: price.membershipFee,
      combinedTotalDue: price.combinedTotalDue,
    };
  },
});

export const deliveryBenefitPreview = action({
  args:{...priceQuoteArgs,previewProof:v.string()},
  handler:async(ctx,args)=>{
    if (!args.token || !process.env.DELIVERY_PREVIEW_SECRET || process.env.DELIVERY_PREVIEW_SECRET.length<32) throw renterError("DELIVERY_PREVIEW_UNAVAILABLE", undefined, "Delivery preview unavailable.");
    const account=await ctx.runQuery(internal.accounts._byToken,{token:args.token});
    if (!account || !(await ctx.runMutation((internal as any).delivery.allowBenefitPreview,{token:args.token}))) throw renterError("DELIVERY_PREVIEW_UNAVAILABLE", undefined, "Delivery preview unavailable.");
    assertRentalBasketTrialAllowed(args.selectedMembership?.intro, false);
    const postcode=normalizeDeliveryPostcode(args.deliveryPostcode??"");
    const scheduled = normalizeCheckoutRentalTimes(args);
    const groups=groupDeliveryItems(scheduled.items.map(item=>({...item,listingId:String(item.listingId)})), args.deliveryPricingVersion === TIMED_DELIVERY_PRICING_VERSION);
    const proof=await verifyDeliveryPreviewProof(process.env.DELIVERY_PREVIEW_SECRET,args.previewProof,{postcode,groups},Date.now());
    if (!proof) throw renterError("DELIVERY_PREVIEW_UNAVAILABLE", "Delivery preview expired. Refresh it before continuing.");
    const input={...args,items:args.items.map(item=>({...item,title:item.title??"Rental item",total:item.total??0,deposit:item.deposit??0})),fulfilment:"delivery" as const,deliveryPostcode:postcode,deliveryFee:undefined,customer:{email:args.customerEmail}};
    const oneWay=await calculateRentalPrice(ctx,{...input,deliveryLegs:"one_way"},proof);
    const roundTrip=await calculateRentalPrice(ctx,{...input,deliveryLegs:"round_trip"},proof);
    const currentAccount=await ctx.runQuery(internal.accounts._byToken,{token:args.token});
    if (!currentAccount || JSON.stringify(account)!==JSON.stringify(currentAccount) || JSON.stringify(account)!==JSON.stringify(oneWay.acct) || JSON.stringify(account)!==JSON.stringify(roundTrip.acct)) throw renterError("DELIVERY_PREVIEW_UNAVAILABLE", "Membership changed. Refresh your delivery estimate.");
    return {oneWay:oneWay.deliveryFee,roundTrip:roundTrip.deliveryFee};
  },
});

export const start = action({
  args: {
    basketLease: v.optional(v.object({ capability: v.string(), leaseId: v.string(), revision: v.number(), fingerprint: v.string() })),
    items: v.array(
      v.object({
        listingId: v.id("listings"),
        title: v.string(),
        start: v.number(),
        end: v.number(),
        qty: v.number(),
        total: v.number(),
        deposit: v.number(),
        offerType: v.optional(v.string()),
        pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),
      }),
    ),
    selectedMembership: v.optional(v.object({tier:v.string(),intro:v.union(v.literal("trial"),v.literal("credit"),v.literal("none")),termsVersion:v.string(),requestId:v.string(),accountTermsPrivacyAcknowledged:v.optional(v.boolean()),accountTermsVersion:v.optional(v.string()),privacyNoticeVersion:v.optional(v.string())})),
    useAccountCredit:v.optional(v.boolean()),
    token: v.optional(v.string()), // session token — required to apply MEMBER perks (anti-spoof)
    checkoutPhotoCapability: v.optional(v.string()),
    checkoutPhotoProfileConsent: v.optional(v.boolean()),
    customer: v.object({
      email: v.string(),
      name: v.optional(v.string()),
      phone: v.optional(v.string()),
      billingAddress: v.string(),
      billingPostcode: v.optional(v.string()),
    }),
    fulfilment: v.union(v.literal("pickup"), v.literal("delivery")),
    deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
    deliveryPricingVersion: v.optional(v.literal(TIMED_DELIVERY_PRICING_VERSION)),
    address: v.optional(v.string()),
    deliveryPostcode: v.optional(v.string()),
    deliveryFee: v.number(),
    expectedTotalDue: v.number(),
    expectedSavedCardLimit: v.optional(v.number()),
    expectedQuoteProof: v.optional(v.string()),
    replacementQuote: v.optional(v.object({ quoteId: v.id("component_replacement_quotes"), guestCapability: v.optional(v.string()) })),
    promoCode: v.optional(v.string()),
    protection: v.optional(v.union(v.literal("verify"), v.literal("deposit"))),
    pickupTime: v.optional(v.string()),
    returnTime: v.optional(v.string()),
    agreement: v.optional(
      v.object({
        name: v.string(),
        requestId: v.optional(v.string()),
        securityHoldConsent: v.boolean(),
        laterChargeConsent: v.boolean(),
        deliveryAccepted: v.optional(v.boolean()),
        documents: v.array(v.object({ kind: v.string(), version: v.string() })),
      }),
    ),
  },
  handler: async (ctx, input): Promise<{ url: string; sessionId: string } | { bookingId: string; alreadyPaid: true; sessionId: string }> => {
    assertCheckoutLineLimit(input.items);
    if (input.items.length === 0) throw renterError("BASKET_INVALID", "Your basket is empty. Add an item before checking out.", "empty cart");
    assertCheckoutLineShape(input.items);
    const a = { ...input, customer: { ...input.customer } };
    const basketCutover=process.env.GUEST_BASKET_CHECKOUT_ENABLED==="true";
    if(basketCutover&&!a.basketLease||!basketCutover&&a.basketLease)throw renterError("BASKET_CHECKOUT_UNAVAILABLE", "Basket checkout is unavailable. Refresh and try again.");
    if(basketCutover&&!a.token&&a.selectedMembership)throw renterError("SIGN_IN_REQUIRED", "Sign in and accept membership terms before selecting a plan.");
    let leasedBasket:{capability:string;leaseId:string}|undefined;
    if(a.basketLease){
      if(a.token){
        if(a.basketLease.capability!=="")throw renterError("BASKET_CHECKOUT_UNAVAILABLE", undefined, "Account checkout cannot use a guest basket.");
        const capability=await ctx.runQuery((internal as any).accountBasketSnapshot.resolveOwner,{token:a.token});
        leasedBasket={capability,leaseId:a.basketLease.leaseId};
      }else{
        const secret=process.env.GUEST_BASKET_SIGNING_SECRET;
        if(!secret||secret.length<32)throw renterError("BASKET_CHECKOUT_UNAVAILABLE", "Basket checkout is unavailable.");
        const verified=await verifyGuestBasketCapability(secret,a.basketLease.capability,Date.now());
        if(!verified)throw renterError("BASKET_CHECKOUT_UNAVAILABLE", undefined, "Basket capability unavailable or expired.");
        leasedBasket={capability:verified.nonce,leaseId:a.basketLease.leaseId};
      }
      if(a.replacementQuote)throw renterError("REPLACEMENT_UNAVAILABLE", "This replacement requires a fresh basket checkout.");
    }
    const legacyPhone = !isCheckoutPhone(a.customer.phone);
    if (!isPhoneLike(a.customer.phone) || (legacyPhone && (!a.agreement?.requestId || !/^[a-zA-Z0-9-]{16,80}$/.test(a.agreement.requestId))))
      throw renterError("CHECKOUT_DETAILS_INVALID", "Enter a valid phone number for your rental.");
    a.customer.phone = a.customer.phone.trim();
    const checkoutIdentity = () => {
      const { billingPostcode: _billingPostcode, ...fingerprintCustomer } = a.customer;
      if (a.checkoutPhotoCapability && !/^[A-Za-z0-9_-]{43}$/.test(a.checkoutPhotoCapability)) throw renterError("CHECKOUT_DETAILS_INVALID", "Your profile photo needs to be uploaded again.");
      const checkoutPhotoCapabilityHash = a.checkoutPhotoCapability ? createHash("sha256").update(a.checkoutPhotoCapability).digest("hex") : undefined;
      const checkoutInputFingerprint=createHash("sha256").update(agreementRequestFingerprint({...a,basketLease:undefined,customer:fingerprintCustomer,token:undefined,checkoutPhotoCapability:undefined,checkoutPhotoCapabilityHash})).digest("hex");
      return {checkoutInputFingerprint,checkoutPhotoCapabilityHash};
    };
    if (a.replacementQuote && (process.env.COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT !== "true" ||
        process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT !== "true" ||
        !/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? ""))) {
      if (legacyPhone) throw renterError("CHECKOUT_DETAILS_INVALID", "Enter a valid phone number for your rental.");
      await ctx.runAction((internal as any).componentReplacementQuote.checkoutPricing, {
        quoteId: a.replacementQuote.quoteId,
        ...(a.token ? { token: a.token } : {}),
        ...(a.replacementQuote.guestCapability ? { guestCapability: a.replacementQuote.guestCapability } : {}),
        requestId: a.agreement?.requestId ?? "",
        input: a,
      });
      throw renterError("REPLACEMENT_UNAVAILABLE", "Component substitutions are not available at checkout.");
    }
    if (process.env.RENTAL_CHECKOUT_ENABLED !== "true")
      throw new ConvexError({code:"CHECKOUT_PAUSED",message:RENTAL_CHECKOUT_PAUSED_MESSAGE});
    if (!RENTAL_DRAFT_RELEASE_READY)
      throw new ConvexError({code:"RENTAL_AGREEMENT_REVIEW",message:"Online rental booking is temporarily paused while we complete the rental agreement and handover checks. Your basket is saved; please try again soon."});
    if (!checkoutStockAuthorityAvailable())
      throw new ConvexError({code:"STOCK_SYNC_UNAVAILABLE",message:"Online booking is temporarily paused while Rental Manager stock coordination is unavailable. Your basket is saved; please try again soon."});
    if (a.replacementQuote && process.env.SHARED_STOCK_PAIRED_CHECKOUT_ENABLED !== "true")
      throw new ConvexError({code:"STOCK_SYNC_UNAVAILABLE",message:"Online booking is temporarily paused while stock coordination is being verified. Your basket is saved; please try again soon."});
    if (process.env.BUSINESS_VAT_REGISTERED === "true")
      throw new ConvexError({ code: RENTAL_CONFIRMATION_UNAVAILABLE });
    if (!rentalVerificationConfigured())
      throw new ConvexError({
        code: "VERIFICATION_UNAVAILABLE",
        message: "Automatic identity and address verification is being configured. Please contact us before paying.",
      });
    const paymentConfigId = rentalPaymentConfiguration();
    if (!paymentConfigId)
      throw new ConvexError({ code: RENTAL_PAYMENT_UNAVAILABLE });
    const receiptOrigin = rentalReceiptOrigin();
    if (!receiptOrigin)
      throw new ConvexError({ code: RENTAL_CONFIRMATION_UNAVAILABLE });
    // Both configured transports may serve transactional mail. Do not pause
    // checkout merely because Gmail is toggled on while its business alias is
    // unavailable: sendMail safely uses Resend unless the full Gmail sender is
    // ready. Private Gmail notices still require Gmail when explicitly enabled.
    let gmailTransactionalReady = false;
    const mailConfiguration = rentalMailConfiguration();
    if (!mailConfiguration.resendReady || mailConfiguration.privateVerificationEnabled) {
      try {
        gmailTransactionalReady = await ctx.runQuery(internal.gmailConnection.canSendTransactional, {}) === true;
      } catch {
        // Gmail is optional when Resend can send the public transaction mail.
        // A stale/unavailable Gmail bridge must not take ordinary checkout down.
        // The private-verification readiness gate below still requires Gmail.
        gmailTransactionalReady = false;
      }
    }
    const emailReadiness = checkoutMailTransportReadiness({ ...mailConfiguration, gmailReady: gmailTransactionalReady });
    if (!emailReadiness.confirmation || !emailReadiness.paidVerification)
      throw new ConvexError({ code: RENTAL_CONFIRMATION_UNAVAILABLE });
    const cfg: any = await ctx.runQuery(api.settings.get, {});
    if (!cfg.acceptingOrders)
      throw new ConvexError({ code: "CHECKOUT_PAUSED", message: RENTAL_CHECKOUT_PAUSED_MESSAGE });
    const checkoutSecurityPolicyVersion=currentRentalSecurityPolicy(process.env);
    const cardHoldPolicy=isCardHoldSecurityPolicy(checkoutSecurityPolicyVersion);
    const setupIntentPolicy=isSetupIntentSecurityPolicy(checkoutSecurityPolicyVersion);
    if (!a.agreement || !a.agreement.name.trim() || !a.agreement.securityHoldConsent || (!cardHoldPolicy && !a.agreement.laterChargeConsent))
      throw renterError("AGREEMENT_REQUIRED", "Please sign the rental agreement to continue.");
    if (a.customer.billingAddress.trim().length < 10 || (a.customer.name ?? "").trim().length < 3)
      throw renterError("CHECKOUT_DETAILS_INVALID", "Enter your full name and billing address for the rental statement.");
    if (!a.agreement?.requestId||!/^[a-zA-Z0-9-]{16,80}$/.test(a.agreement.requestId)) throw renterError("AGREEMENT_REQUIRED", "Review and sign this booking before paying.");

    let currentAgreementAccepted = true;
    try {
      assertCurrentAgreement({...a.agreement,deliveryLegs:a.deliveryLegs,cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true",securityPolicyVersion:checkoutSecurityPolicyVersion}, a.fulfilment);
      if(a.selectedMembership && a.selectedMembership.termsVersion !== MEMBERSHIP_TERMS_VERSION) currentAgreementAccepted=false;
    } catch { currentAgreementAccepted=false; }

    const {checkoutInputFingerprint,checkoutPhotoCapabilityHash}=checkoutIdentity();
    const priorAttempt=await ctx.runQuery(internal.bookings.checkoutAttempt,{requestId:a.agreement.requestId,checkoutInputFingerprint,...(leasedBasket?{basketLease:leasedBasket}:{})});
    if (legacyPhone && (!priorAttempt || (!priorAttempt.sessionId && (!priorAttempt.membershipCheckoutId || !priorAttempt.fingerprintMatches))))
      throw renterError("CHECKOUT_DETAILS_INVALID", "Enter a valid phone number for your rental.");
    const retireMembershipCheckout = async (sb:Stripe,bookingId:any,session:Stripe.Checkout.Session,requiresFreshAcceptance:boolean,timingMessage?:string) => {
      const expired=await expireUnpaidCheckout(ctx,sb,bookingId,session);
      if(expired.paidSession){
        await recoverPaidCheckoutRetry(ctx,bookingId,expired.paidSession);
        return {bookingId:String(bookingId),alreadyPaid:true as const,sessionId:expired.paidSession.id};
      }
      if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"The saved checkout changed while we were checking it. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
      if(requiresFreshAcceptance)throw new ConvexError({code:"CHECKOUT_TERMS_CHANGED",message:timingMessage??"Your rental details or terms changed. Refresh checkout, review the current quote and sign again before paying.",freshAcceptanceRequired:true});
      throw new ConvexError({code:"CHECKOUT_MEMBERSHIP_SESSION_RETIRED",message:"The previous payment link was closed because your quote changed. Your current agreement is still valid; continue checkout to create a fresh payment link.",freshAcceptanceRequired:false});
    };
    const existingUnpaidTimingIssue = () => {
      try {
        const scheduled = normalizeCheckoutRentalTimes(input);
        assertCheckoutRentalTimeWindow(scheduled, { requireBookingTimes: true });
        assertNewRentalPickups(scheduled.items);
      } catch (error) {
        if (error instanceof PickupTimePassedError) return "The pickup time has passed. Choose a future date or time and sign again before paying.";
        return "Choose valid pickup and return times and sign again before paying.";
      }
    };
    // A saved membership session can otherwise bypass fresh accessory pricing.
    // Only retire an open unpaid Stripe session after current canonical unit
    // reviews establish that its previously accepted offer is no longer valid.
    const savedAccessoryOfferChanged = async () => {
      const scheduled = normalizeCheckoutRentalTimes(input);
      if (!scheduled.items.some(item => item.offerType === CHECKOUT_ACCESSORY_OFFER)) return false;
      const rows: any[] = await ctx.runQuery(internal.catalog.repriceLines, {
        items: scheduled.items.map(item => ({ listingId: item.listingId, start: item.start, end: item.end, pickupTime: item.pickupTime, returnTime: item.returnTime, offerType: item.offerType })),
      });
      if (rows.length !== scheduled.items.length || rows.some(row => !row || row.marketingOnly || row.displayOnly)) return true;
      const canonical = rows.map((row, index) => ({...row, _id: String(scheduled.items[index].listingId), listingId: String(scheduled.items[index].listingId)}));
      const evidence = await ctx.runQuery(api.catalog.compatibilityKits, {});
      try {
        validateCheckoutAccessoryOfferSet(scheduled.items, canonical, evidence);
        return false;
      } catch (error) {
        if (error instanceof CheckoutAccessoryOfferChangedError) return true;
        throw error;
      }
    };
    if(priorAttempt?.sessionId){
      const sb=stripe(),session=await sb.checkout.sessions.retrieve(priorAttempt.sessionId);
      if(session.id!==priorAttempt.sessionId||session.metadata?.bookingId!==String(priorAttempt.bookingId))throw Error("This payment session does not match the saved booking. Contact us before retrying.");
      // A completed payment retains the terms accepted when that session was
      // created. Reconcile it as-is; never change or retroactively collect its
      // security amount because the renter reopened checkout later.
      if(checkoutCompleted(session)){
        await recoverPaidCheckoutRetry(ctx,priorAttempt.bookingId,session);
        return {bookingId:String(priorAttempt.bookingId),alreadyPaid:true,sessionId:session.id};
      }
      if(legacyPhone && !priorAttempt.fingerprintMatches)
        throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This request does not match the saved checkout. Reopen the original checkout before paying.",freshAcceptanceRequired:false});
      if(session.status==="complete"&&session.payment_status==="unpaid")
        throw new ConvexError({code:"CHECKOUT_PAYMENT_PENDING",message:"Stripe is still resolving this payment. Keep this booking open and do not pay again.",freshAcceptanceRequired:false});
      if(checkoutSessionState(session)==="expired_unpaid"){
        const closed=(await expireUnpaidCheckout(ctx,sb,priorAttempt.bookingId,session)).expired;
        if(!closed)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
        throw new ConvexError({code:"CHECKOUT_CLOSED",message:"This checkout expired. Review and accept the current rental terms again to continue.",freshAcceptanceRequired:true});
      }
      if(checkoutSessionState(session)!=="open_unpaid")
        throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
      // A replacement quote is a separately accepted stock allocation. An
      // altered retry must never retire that allocation or its payment link.
      // Only a matching request may revalidate the original quote below.
      if(!priorAttempt.fingerprintMatches && (priorAttempt.isReplacement || a.replacementQuote))
        throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This request does not match the saved replacement checkout. Reopen the original checkout before paying.",freshAcceptanceRequired:false});
      const timingIssue = existingUnpaidTimingIssue();
      if(timingIssue) return await retireMembershipCheckout(sb,priorAttempt.bookingId,session,true,timingIssue);
      if(!currentAgreementAccepted) return await retireMembershipCheckout(sb,priorAttempt.bookingId,session,true);
      if(!priorAttempt.fingerprintMatches){
        const expired=await expireUnpaidCheckout(ctx,sb,priorAttempt.bookingId,session);
        if(expired.paidSession){
          await recoverPaidCheckoutRetry(ctx,priorAttempt.bookingId,expired.paidSession);
          return {bookingId:String(priorAttempt.bookingId),alreadyPaid:true,sessionId:expired.paidSession.id};
        }
        if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"The saved checkout changed while we were checking it. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
        throw new ConvexError({code:"CHECKOUT_TERMS_CHANGED",message:"Your rental details changed. Review the updated quote and accept the terms again before paying.",freshAcceptanceRequired:true});
      }
      // New non-membership quotes continue through fresh server pricing and
      // eligibility checks below before an unpaid URL can be reused.
      if(priorAttempt.membershipCheckoutId){
        if (a.replacementQuote) throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This replacement checkout needs review before reopening its payment link. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
        if (await savedAccessoryOfferChanged()) return await retireMembershipCheckout(sb,priorAttempt.bookingId,session,true,"Your accessory offer changed. Review the current quote and sign again before paying.");
        await assertDiditCheckoutCapacity(
          process.env.DIDIT_API_KEY!,
          process.env.DIDIT_WORKFLOW_ID!,
          process.env.DIDIT_ENVIRONMENT!,
          process.env.DIDIT_MAX_WORKFLOW_PRICE_USD,
        );
        if(!session.url)throw Error("Stripe did not return a checkout URL");
        const reservationRecovery=await assertSavedCheckoutReservation(ctx,sb,priorAttempt.bookingId,session);
        if(reservationRecovery)return reservationRecovery;
        return {url:session.url,sessionId:session.id};
      }
    }
    if(priorAttempt&&!priorAttempt.sessionId&&!priorAttempt.membershipCheckoutId)throw Error("This checkout is still pending reconciliation. Do not submit a second acceptance or payment.");

    assertCheckoutRentalTimeWindow(normalizeCheckoutRentalTimes(input), { requireBookingTimes: true });

    if (!priorAttempt) {
      const postcode = a.customer.billingPostcode?.trim() ?? "";
      if (!isCheckoutBillingPostcode(postcode) || !billingAddressContainsPostcode(a.customer.billingAddress, postcode) ||
          (normalizeDeliveryPostcode(postcode) && deliveryAddressHasConflictingPostcode(a.customer.billingAddress, postcode)))
        throw renterError("CHECKOUT_DETAILS_INVALID", "Enter the billing postcode shown in your billing address.");
      if (!billingAddressHasStreetOrLocality(a.customer.billingAddress, postcode))
        throw renterError("CHECKOUT_DETAILS_INVALID", "Enter your full billing address, including the street or locality.");
    }

    await assertDiditCheckoutCapacity(
      process.env.DIDIT_API_KEY!,
      process.env.DIDIT_WORKFLOW_ID!,
      process.env.DIDIT_ENVIRONMENT!,
      process.env.DIDIT_MAX_WORKFLOW_PRICE_USD,
    );

    let existingMembershipCheckout:any=null;
    if (a.selectedMembership && /^[A-Za-z0-9_-]{32,100}$/.test(a.selectedMembership.requestId)) {
      const existing: any = await ctx.runQuery(internal.membershipBenefits.byRequest,{requestId:a.selectedMembership.requestId,email:a.customer.email});
      existingMembershipCheckout=existing;
      if(priorAttempt&&existing&&(String(existing._id)!==String(priorAttempt.membershipCheckoutId)||String(existing.bookingId)!==String(priorAttempt.bookingId)))throw Error("This membership checkout does not match the saved booking. Contact us before retrying.");
      if(priorAttempt&&existing&&!["creating","open"].includes(existing.state)&&!existing.sessionId&&!existing.sessionParams)throw Error("This membership checkout has completed or closed. Contact us before retrying.");
      if (existing?.sessionId) {
        if(!existing.bookingId)throw Error("This membership checkout is not attached to a rental. Finish it from your membership checkout before paying for a rental.");
        const sb=stripe(),session=await sb.checkout.sessions.retrieve(existing.sessionId);
        if(session.id!==existing.sessionId||session.metadata?.bookingId!==String(existing.bookingId))throw Error("This payment session does not match the saved booking. Contact us before retrying.");
        await ctx.runMutation(internal.bookings.bindCheckoutSession,{bookingId:existing.bookingId,sessionId:session.id});
        if(checkoutCompleted(session)){
          await recoverPaidCheckoutRetry(ctx,existing.bookingId,session);
          return {bookingId:String(existing.bookingId),alreadyPaid:true,sessionId:session.id};
        }
        if(session.status==="complete"&&session.payment_status==="unpaid")
          throw new ConvexError({code:"CHECKOUT_PAYMENT_PENDING",message:"Stripe is still resolving this payment. Keep this booking open and do not pay again.",freshAcceptanceRequired:false});
        if(checkoutSessionState(session)==="expired_unpaid"){
          const expired=await expireUnpaidCheckout(ctx,sb,existing.bookingId,session);
          if(expired.paidSession){
            await recoverPaidCheckoutRetry(ctx,existing.bookingId,expired.paidSession);
            return {bookingId:String(existing.bookingId),alreadyPaid:true,sessionId:expired.paidSession.id};
          }
          if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
          throw new ConvexError({code:"CHECKOUT_CLOSED",message:"This checkout expired. Review and accept the current rental terms again to continue.",freshAcceptanceRequired:true});
        }
        if(checkoutSessionState(session)!=="open_unpaid")
          throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
        const timingIssue = existingUnpaidTimingIssue();
        if(timingIssue) return await retireMembershipCheckout(sb,existing.bookingId,session,true,timingIssue);
        // A membership request ID can outlive the rental agreement attempt in
        // the browser. Never return an old quote's Session as a fresh payment
        // link. Preserve the current acceptance when no attempt exists for the
        // new quote; require a fresh signature only if its fingerprint differs.
        if(!priorAttempt||!priorAttempt.fingerprintMatches){
          return await retireMembershipCheckout(sb,existing.bookingId,session,!!priorAttempt);
        }
        if(!currentAgreementAccepted) return await retireMembershipCheckout(sb,existing.bookingId,session,true);
        if(!["creating","open"].includes(existing.state))
          throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This membership checkout is closed but Stripe still reports it as open. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
        if (a.replacementQuote) throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This replacement checkout needs review before reopening its payment link. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
        if (await savedAccessoryOfferChanged()) return await retireMembershipCheckout(sb,existing.bookingId,session,true,"Your accessory offer changed. Review the current quote and sign again before paying.");
        if(!session.url)throw Error("Stripe did not return a checkout URL");
        const reservationRecovery=await assertSavedCheckoutReservation(ctx,sb,existing.bookingId,session);
        if(reservationRecovery)return reservationRecovery;
        return {url:session.url,sessionId:session.id};
      }
      if(priorAttempt&&existing&&!["creating","open"].includes(existing.state)&&!existing.sessionParams)throw Error("This membership checkout has completed or closed. Contact us before retrying.");
      if (existing?.sessionParams) {
        const savedParams=JSON.parse(existing.sessionParams);
        if(!existing.bookingId || savedParams.metadata?.bookingId!==String(existing.bookingId))throw Error("This payment setup does not match the saved booking. Contact us before retrying.");
        if(priorAttempt&&savedParams.metadata?.bookingId!==String(priorAttempt.bookingId))throw Error("This payment setup does not match the saved booking. Contact us before retrying.");
        const createdAt = existing._creationTime;
        const age = Date.now() - createdAt;
        if (typeof createdAt !== "number" || !Number.isFinite(createdAt) || createdAt <= 0 || !Number.isFinite(age) || age < 0 || age >= 23 * 60 * 60 * 1000)
          throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout needs reconciliation. Please do not pay again while we check it.",freshAcceptanceRequired:false});
        const sb = stripe();
        const replayed = await sb.checkout.sessions.create(savedParams,{idempotencyKey:`dbc-member-checkout-${existing._id}`});
        if(!replayed.id || replayed.metadata?.bookingId!==String(existing.bookingId))throw Error("This payment session does not match the saved booking. Contact us before retrying.");
        const session = await sb.checkout.sessions.retrieve(replayed.id);
        if(session.id!==replayed.id || session.metadata?.bookingId!==String(existing.bookingId))throw Error("This payment session does not match the saved booking. Contact us before retrying.");
        await ctx.runMutation(internal.membershipBenefits.bindCheckout,{id:existing._id,sessionId:session.id,bookingId:existing.bookingId});
        await ctx.runMutation(internal.bookings.bindCheckoutSession,{bookingId:existing.bookingId,sessionId:session.id});
        if(!priorAttempt||!priorAttempt.fingerprintMatches)
          return await retireMembershipCheckout(sb,existing.bookingId,session,!!priorAttempt);
        if(checkoutCompleted(session)){
          await recoverPaidCheckoutRetry(ctx,existing.bookingId,session);
          return {bookingId:String(existing.bookingId),alreadyPaid:true,sessionId:session.id};
        }
        if(session.status==="complete"&&session.payment_status==="unpaid")
          throw new ConvexError({code:"CHECKOUT_PAYMENT_PENDING",message:"Stripe is still resolving this payment. Keep this booking open and do not pay again.",freshAcceptanceRequired:false});
        if(checkoutSessionState(session)==="expired_unpaid"){
          const expired=await expireUnpaidCheckout(ctx,sb,existing.bookingId,session);
          if(expired.paidSession){
            await recoverPaidCheckoutRetry(ctx,existing.bookingId,expired.paidSession);
            return {bookingId:String(existing.bookingId),alreadyPaid:true,sessionId:expired.paidSession.id};
          }
          if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
          throw new ConvexError({code:"CHECKOUT_CLOSED",message:"This checkout expired. Review and accept the current rental terms again to continue.",freshAcceptanceRequired:true});
        }
        if(checkoutSessionState(session)!=="open_unpaid"||!session.url)
          throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
        const timingIssue = existingUnpaidTimingIssue();
        if(timingIssue) return await retireMembershipCheckout(sb,existing.bookingId,session,true,timingIssue);
        if(!currentAgreementAccepted) return await retireMembershipCheckout(sb,existing.bookingId,session,true);
        if (a.replacementQuote) throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This replacement checkout needs review before reopening its payment link. Please do not pay again while we reconcile it.",freshAcceptanceRequired:false});
        if (await savedAccessoryOfferChanged()) return await retireMembershipCheckout(sb,existing.bookingId,session,true,"Your accessory offer changed. Review the current quote and sign again before paying.");
        const reservationRecovery=await assertSavedCheckoutReservation(ctx,sb,existing.bookingId,session);
        if(reservationRecovery)return reservationRecovery;
        return {url:session.url,sessionId:session.id};
      }
    }

    normalizeCheckoutRentalTimes(input);
    if (!validAccountEmail(a.customer.email.trim()))
      throw renterError("CHECKOUT_DETAILS_INVALID", "Enter a valid email address for your rental confirmation.");

    if (a.selectedMembership)
      assertRentalBasketTrialAllowed(a.selectedMembership.intro, !!existingMembershipCheckout);

    if(!currentAgreementAccepted) throw new ConvexError({code:"CHECKOUT_TERMS_CHANGED",message:"Rental or membership terms changed. Refresh checkout, review the current terms and sign again.",freshAcceptanceRequired:true});

    // New checkout must read current upstream stock, not only the scheduled
    // mirror. Existing bound membership recovery above retains its saved URL.
    try { await ctx.runAction(internal.sync.syncHyggloReservations,{force:true}); }
    catch { throw new ConvexError({code:"STOCK_CHECK_UNAVAILABLE",message:"We couldn't check equipment availability. Please try again before paying."}); }

    // Recompute exactly what the renter reviewed, using current listing and account data.
    let replacement: any;
    if (a.replacementQuote) {
      try {
        replacement = await ctx.runAction((internal as any).componentReplacementQuote.checkoutPricing, {
          quoteId: a.replacementQuote.quoteId,
          ...(a.token ? { token: a.token } : {}),
          ...(a.replacementQuote.guestCapability ? { guestCapability: a.replacementQuote.guestCapability } : {}),
          requestId: a.agreement!.requestId!, input: a,
        });
      } catch (error) {
        if (priorAttempt?.sessionId) {
          const sb = stripe(), session = await sb.checkout.sessions.retrieve(priorAttempt.sessionId);
          if (session.id !== priorAttempt.sessionId || session.metadata?.bookingId !== String(priorAttempt.bookingId)) throw error;
          return await retireMembershipCheckout(sb, priorAttempt.bookingId, session, true);
        }
        throw error;
      }
    }
    let price: Awaited<ReturnType<typeof calculateRentalPrice>>;
    try {
      price = replacement ? replacement.price : await calculateRentalPrice(ctx, a);
    } catch (error) {
      // A matching open Stripe session can retain the fare already accepted by the renter.
      // A fresh checkout always prices the physical trips chosen for the rental.
      if (replacement || a.deliveryPricingVersion || !priorAttempt?.sessionId || !priorAttempt.fingerprintMatches ||
          !(error instanceof ConvexError) || !error.data || typeof error.data !== "object" ||
          !("code" in error.data) || error.data.code !== DELIVERY_QUOTE_CHANGED) throw error;
      price = await calculateRentalPrice(ctx, a, undefined, { preserveLegacyDeliveryFare: true });
    }
    assertStripeCheckoutLineLimit(price, !!a.selectedMembership);
    if (!replacement && !priorAttempt?.sessionId && !checkoutQuoteProofMatches(a.expectedQuoteProof, price, a, process.env.INVOICE_SECRET))
      throw checkoutTermsChanged("Your quote expired or changed. Refresh checkout, review the updated prices and sign again.");
    if (a.expectedSavedCardLimit !== price.savedCardLimit)
      throw checkoutTermsChanged("The equipment value or saved-card limit changed. Review it and explicitly consent again before paying.");
    a.items = price.items;


    // Check the complete physical basket, preserving each line's own period.
    // Separate listings can share kit components; disjoint dates do not add.
    if (!replacement) {
      const { lines } = await ctx.runQuery(api.availability.forCartLines, { items: a.items.map(item => ({
        listingId: item.listingId, start: item.start, end: item.end, qty: item.qty,
        pickupTime: item.pickupTime ?? a.pickupTime, returnTime: item.returnTime ?? a.returnTime,
      })) });
      const unavailableIndex = lines.findIndex(line => line.ok === false);
      if (unavailableIndex >= 0 && a.items[unavailableIndex]) {
        const unavailable = a.items[unavailableIndex];
        const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
        const period = dates.formatRange(unavailable.start, unavailable.end);
        throw checkoutStockRejected(`"${unavailable.title}" is no longer available for ${period}. Check alternatives in Fulfilment before paying.`, unavailableIndex);
      }
      if (lines.length !== a.items.length || lines.some(line => line.ok !== true)) {
        throw new ConvexError({ code: "STOCK_CHECK_UNAVAILABLE", message: "We couldn't check equipment availability. Please try again before paying." });
      }
    }

    const {
      acct: pricedAccount, month, freedCount, subtotal, protection, depositHoldAmount, depositAmount,
      appliedCode, totalReduction, reductionLabel, deliveryFee, sameDayFee, totalBeforeCredit: total,
    } = price;
    if (!Number.isSafeInteger(Math.round(a.expectedTotalDue * 100)) ||
        Math.round(a.expectedTotalDue * 100) !== Math.round(price.combinedTotalDue * 100))
      throw checkoutTermsChanged("Your rental total has changed. Review the updated order summary and sign again before paying.");
    let acct = pricedAccount;
    let membershipCheckout: any = null;
    if (a.selectedMembership) {
      if (a.selectedMembership.termsVersion !== MEMBERSHIP_TERMS_VERSION || !/^[A-Za-z0-9_-]{32,100}$/.test(a.selectedMembership.requestId)) throw Error("Accept the membership terms and refresh your checkout.");
      if (!acct) {
        const accountTermsVersion = legalVersionForPolicy(cfg);
        if (!guestMembershipAccountConsentMatchesRentalAgreement(a.selectedMembership,a.agreement?.documents,cfg))
          throw new Error("Accept the current rental and account Terms and Privacy Notice before creating your account.");
        acct = await ctx.runMutation(internal.membershipBenefits.bootstrapCheckoutAccount, {
          email:price.customerEmail,name:a.customer.name!,seedHash:createHash("sha256").update(a.selectedMembership.requestId).digest("hex"),
          termsAndPrivacyAcknowledged:true,accountTermsVersion,privacyNoticeVersion:CURRENT_PRIVACY_NOTICE_VERSION,
        });
      }
      const selectedMembership = a.selectedMembership;
      const reserve = () => ctx.runMutation(internal.membershipBenefits.reserveCheckout, {
        accountId: acct._id, tier: selectedMembership.tier, intro: selectedMembership.intro,
        requestId: selectedMembership.requestId, termsVersion: selectedMembership.termsVersion,
      });
      membershipCheckout = await reserve();
      for (let recovered = 0; membershipCheckout.reconcileStandaloneBeforeContinuing; recovered++) {
        if (recovered >= 3) throw membershipCheckoutPending();
        const previous = await standaloneMembershipSession(ctx, stripe(), membershipCheckout, acct, membershipCheckout.sessionParams);
        if (previous) throw new ConvexError({
          code: "MEMBERSHIP_CHECKOUT_PENDING",
          message: "You already started paying for a membership. Open Membership to finish or check that payment before adding a plan to this rental.",
        });
        membershipCheckout = await reserve();
      }
      if (membershipCheckout.sessionId) {
        if (basketCutover) throw Error("Review your basket before resuming this membership checkout.");
        const client = stripe();
        const existing = await client.checkout.sessions.retrieve(membershipCheckout.sessionId);
        if (existing.id !== membershipCheckout.sessionId || !membershipCheckout.bookingId ||
            existing.metadata?.bookingId !== String(membershipCheckout.bookingId))
          throw Error("This payment session does not match the saved booking. Contact us before retrying.");
        if (checkoutCompleted(existing)) {
          await recoverPaidCheckoutRetry(ctx,membershipCheckout.bookingId,existing);
          return {bookingId:String(membershipCheckout.bookingId),alreadyPaid:true,sessionId:existing.id};
        }
        if (checkoutSessionState(existing) === "open_unpaid" && existing.url) {
          const reservationRecovery = await assertSavedCheckoutReservation(ctx,client,membershipCheckout.bookingId,existing);
          if (reservationRecovery) return reservationRecovery;
          return {url:existing.url,sessionId:existing.id};
        }
        throw Error("Your membership checkout is no longer open.");
      }
    }
    a.customer.email = price.customerEmail;
    const idVerifyStatus = "required";
    const sb = stripe();
    const paymentConfig = await sb.paymentMethodConfigurations.retrieve(paymentConfigId);
    const excludedMethods = rentalCardMethodExclusions(paymentConfig);

    const stripeCustomerId = acct ? await ensureCheckoutCustomer(sb, acct, (customerId,expectedCustomerId)=>
      ctx.runMutation(internal.accounts._bindCheckoutCustomer,{accountId:acct._id,customerId,expectedCustomerId})) : undefined;

    // store credit redemption — applies to the rental spend only (never the refundable deposit).
    // Reserved transactionally inside createPending (double-spend-safe): it caps to the account's
    // available balance minus credit already reserved by its other pending checkouts, and returns
    // the amount actually applied, which drives the Stripe discount below.
    const basketCheckout=leasedBasket&&a.basketLease?{expectedRevision:a.basketLease.revision,fingerprint:a.basketLease.fingerprint,leaseId:leasedBasket.leaseId,checkout:{items:normalizeRentalLineTimes(a.items,a),promoCode:a.promoCode,selectedMembership:a.selectedMembership?{tier:a.selectedMembership.tier,intro:a.selectedMembership.intro}:undefined,expectedTotalDue:a.expectedTotalDue},authoritativeTotalPence:Math.round(price.combinedTotalDue*100)}:undefined;
    const basketReservation=basketCheckout&&leasedBasket?(a.token?await ctx.runMutation((internal as any).accountBasketSnapshot.reserveCheckout,{...basketCheckout,token:a.token,...(a.selectedMembership?{membershipRequestId:a.selectedMembership.requestId,quoteProof:a.expectedQuoteProof}: {})}):await ctx.runMutation((internal as any).guestBasketSnapshot.reserveValidatedCheckout,{...basketCheckout,capability:leasedBasket.capability})):undefined;
    if(basketReservation&&a.token&&basketReservation.capability!==leasedBasket?.capability)throw Error("Account basket ownership changed. Refresh and try again.");
    const { bookingId, creditApplied, reused, staleCheckout, sessionId: existingSessionId } = await ctx.runMutation(internal.bookings.createPending, {
      ...(leasedBasket&&basketReservation?{basketLease:{...leasedBasket,generation:basketReservation.generation}}:{}),
      pricingVersion:price.pricingVersion,discountAllocationVersion:price.discountAllocationVersion,benefitKind:price.benefitKind,useAccountCredit:a.useAccountCredit,
      refundCreditApplied:price.refundCreditApplied,earnedCreditApplied:price.earnedCreditApplied,
      referralCode:price.referralCode,referralRewardId:price.referralRewardId,
      customerEmail: a.customer.email,
      customerName: a.customer.name,
      billingAddress: a.customer.billingAddress.trim(),
      billingPostcode: a.customer.billingPostcode?.trim(),
      phone: a.customer.phone,
      fulfilment: a.fulfilment,
      deliveryLegs: a.deliveryLegs,
      address: a.address,
      deliveryFee,
      sameDayFee,
      lineItems: normalizeRentalLineTimes(a.items, a).map((i, idx) => ({
        listingId: i.listingId,
        title: i.title,
        start: i.start,
        end: i.end,
        qty: i.qty,
        lineTotal: i.total,
        dailyRate: price.items[idx]?.dailyRate,
        lateRateBasis: "unit-v1" as const,
        checkoutAccessoryOffer: i.offerType === CHECKOUT_ACCESSORY_OFFER,
        checkoutAccessoryOfferPercent: price.items[idx]?.accessoryOffer?.percent,
        checkoutAccessoryOfferOriginalTotal: price.items[idx]?.accessoryOffer?.originalTotal,
        checkoutAccessoryOfferSaving: price.items[idx]?.accessoryOffer?.saving,
        pickupTime:i.pickupTime,returnTime:i.returnTime,
      })),
      subtotal,
      depositAmount,
      depositHoldAmount,
      securityPolicyVersion: price.securityPolicyVersion,
      cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true"&&price.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION,
      savedCardLimit: price.savedCardLimit,
      promoCode: appliedCode,
      discount: totalReduction,
      total,
      expectedTotalDue: price.totalDue,
      expectedCheckoutAmountPence:Math.round(price.combinedTotalDue*100),
      membershipCreditApplied: price.membershipCreditApplied,
      membershipSignupOfferSaving: price.membershipSignupOfferSaving,
      weekendSaving: price.weekendSaving,
      loyaltySaving: price.loyaltySaving,
      quotedDeliveryFee: price.quotedDeliveryFee,
      membershipCheckoutId: membershipCheckout?._id,
      accountAccessRequired: !pricedAccount,
      accountId: acct?._id,
      creditAccountId: acct?._id,
      deliveryBenefitMonth: price.deliveryBenefitMonth,
      securityWaiverReason: price.securityWaiverReason,
      repeatSourceBookingId: price.repeatSourceBookingId,
      repeatSourceFingerprint: price.repeatSourceFingerprint,
      currency: "GBP",
      agreementName: a.agreement?.name,
      agreementRequestId: a.agreement?.requestId,
      checkoutInputFingerprint,
      checkoutPhotoCapabilityHash,
      checkoutPhotoProfileConsent: a.checkoutPhotoProfileConsent,
      ...(priorAttempt?.sessionId ? {expectedExistingBookingId:priorAttempt.bookingId} : {}),
      securityHoldConsent: a.agreement?.securityHoldConsent,
      laterChargeConsent: a.agreement?.laterChargeConsent,
      deliveryAccepted: a.agreement?.deliveryAccepted,
      agreementDocs: a.agreement?.documents,
      protection,
      idVerifyStatus,
      verificationProvider: "didit",
      pickupTime: a.pickupTime,
      returnTime: a.returnTime,
      ...(replacement ? { replacementQuoteProof: replacement.proof } : {}),
    });
    if (reused) {
      if (!existingSessionId) throw Error("This checkout is still pending reconciliation. Do not submit a second acceptance or payment.");
      const existingSession = await sb.checkout.sessions.retrieve(existingSessionId);
      if(existingSession.id!==existingSessionId||existingSession.metadata?.bookingId!==String(bookingId))throw Error("This payment session does not match the saved booking. Contact us before retrying.");
      if(checkoutCompleted(existingSession)){
        await recoverPaidCheckoutRetry(ctx,bookingId,existingSession);
        return {bookingId:String(bookingId),alreadyPaid:true,sessionId:existingSession.id};
      }
      if(existingSession.status==="complete"&&existingSession.payment_status==="unpaid")
        throw new ConvexError({code:"CHECKOUT_PAYMENT_PENDING",message:"Stripe is still resolving this payment. Keep this booking open and do not pay again.",freshAcceptanceRequired:false});
      if(staleCheckout||checkoutSessionState(existingSession)==="expired_unpaid"){
        const expired=await expireUnpaidCheckout(ctx,sb,bookingId,existingSession);
        if(expired.paidSession){
          await recoverPaidCheckoutRetry(ctx,bookingId,expired.paidSession);
          return {bookingId:String(bookingId),alreadyPaid:true,sessionId:expired.paidSession.id};
        }
        if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
        throw new ConvexError({code:"CHECKOUT_TERMS_CHANGED",message:"Your rental details or eligibility changed. Review the updated quote and accept the terms again before paying.",freshAcceptanceRequired:true});
      }
      if(checkoutSessionState(existingSession)!=="open_unpaid" || !existingSession.url)
        throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again.",freshAcceptanceRequired:false});
      const reservationRecovery=await assertSavedCheckoutReservation(ctx,sb,bookingId,existingSession);
      if(reservationRecovery)return reservationRecovery;
      return {url:existingSession.url,sessionId:existingSession.id};
    }

    // Reserve the units while Stripe resolves payment. The 35-minute marker is
    // only for cleaning up orphaned rows after a terminal provider outcome;
    // pending bookings keep their holds until reconciliation confirms or expires them.
    try {
      await ctx.runMutation(internal.bookings.placeHolds, {
        bookingId,
        ttlMs: 35 * 60 * 1000,
      });
      // Persist the paired intent before the bridge call. An unknown response
      // must be retried under the same identity and must never release stock.
      if (replacement) {
        const paired = await ctx.runAction((internal as any).replacementStockReservationActions.reserve, { bookingId });
        if (!paired?.ok) throw Error("The shared equipment reservation is awaiting reconciliation.");
      }
    } catch (error) {
      // No Stripe session creation has been attempted on this path. Release
      // the unbound pending order/credit rather than trapping it until cron.
      // The mutation refuses to close a bound or paid checkout.
      // If the remote reservation may have been created, the guarded
      // mutation refuses to release it until authoritative reconciliation.
      const closed = await ctx.runMutation(internal.bookings.expireUnpaidPending, { bookingId });
      if (closed) throw checkoutStockRejected(`${error instanceof Error ? error.message : "The requested equipment could not be reserved."} Review your basket, then review and accept the rental terms again.`);
      throw error;
    }

    const rentalLineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = a.items.map(
      (i) => ({
        quantity: 1,
        price_data: {
          currency: "gbp",
          unit_amount: pence(i.total),
          product_data: { name: i.title.slice(0, 120) },
        },
      }),
    );
    const deliveryLineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = price.deliveryGroups.map(group => ({
      quantity: 1,
      price_data: {
        currency: "gbp",
        unit_amount: pence(group.quotedFee),
        product_data: { name: `${deliveryLineItemLabel(a.deliveryLegs)} · ${deliveryPeriod(group.start,group.end)}` },
      },
    }));
    const depositLineItem: Stripe.Checkout.SessionCreateParams.LineItem | null = depositAmount > 0 ? {
      quantity: 1,
      price_data: {
        currency: "gbp",
        unit_amount: pence(depositAmount),
        product_data: {
          name: "Refundable security deposit (refunded after safe return and settlement)",
        },
      },
    } : null;
    const sameDayFeeLineItem: Stripe.Checkout.SessionCreateParams.LineItem | null = sameDayFee > 0 ? {
      quantity: 1,
      price_data: {
        currency: "gbp",
        unit_amount: pence(sameDayFee),
        product_data: { name: "Same-day charge · 10% of today’s discounted gear" },
      },
    } : null;
    const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      ...rentalLineItems,
      ...deliveryLineItems,
      ...(sameDayFeeLineItem ? [sameDayFeeLineItem] : []),
      ...(depositLineItem ? [depositLineItem] : []),
    ];

    if (freedCount > 0 && acct) {
      await ctx.runMutation(internal.accounts._useFreeAccessories, {
        email: acct.email,
        month,
        count: freedCount,
      });
    }

    // Apply rental discounts and first-month credit only to rental lines.
    // Other account credit can cover remaining rental, delivery and same-day fee, never security.
    // This applies to every checkout, including referrals without membership.
    const accessoryOfferIndexes=a.items.flatMap((item,index)=>item.offerType===CHECKOUT_ACCESSORY_OFFER?[index]:[]);
    const allocations=accessoryOfferIndexes.length
      ?checkoutAccessoryLineAllocation(a.items.map(i=>i.total),accessoryOfferIndexes,price.deliveryGroups.map(group=>group.fee),totalReduction,price.membershipCreditApplied,creditApplied-price.membershipCreditApplied,sameDayFee>0?[sameDayFee]:[],a.items.map(i=>i.start))
      :checkoutLineAllocation(a.items.map(i=>i.total),price.deliveryGroups.map(group=>group.fee),totalReduction,price.membershipCreditApplied,creditApplied-price.membershipCreditApplied,sameDayFee>0?[sameDayFee]:[],a.items.map(i=>i.start));
    const net=allocations.map(line=>line.card);
    let checkoutLines:Stripe.Checkout.SessionCreateParams.LineItem[]=line_items.slice(0,allocations.length).map((line,index)=>({...line,price_data:{...line.price_data!,unit_amount:pence(net[index])}}));
    if(depositLineItem)checkoutLines.push(depositLineItem);
    checkoutLines=checkoutLines.filter(l=>(l.price_data?.unit_amount??0)>0);
    if(membershipCheckout)checkoutLines.push({price:await ensurePrice(sb,tierByKey(membershipCheckout.tier)!),quantity:1});
    const meta = {bookingId,...(replacement ? {pairedReplacementStockVersion:"1"} : {}),rentalPaidPence:String(pence(price.totalDue)),...(process.env.DUPLICATE_CHECKOUT_REFUND_FENCE_ENABLED === "true" ? {duplicateRefundFenceVersion:"1"} : {}),securityPolicyVersion:price.securityPolicyVersion,savedCardLimitPence:String(pence(price.savedCardLimit)),...(membershipCheckout ? {membershipTier:membershipCheckout.tier,accountEmail:acct.email,membershipCheckoutId:String(membershipCheckout._id),membershipTerms:MEMBERSHIP_TERMS_VERSION}: {})};
    const submitMessage=cardHoldPolicy
      ?depositHoldAmount>0?`A temporary £${depositHoldAmount.toFixed(2)} card authorisation is requested separately. It is not a charge but may reduce your available balance. An issue-free return releases it automatically; any claim needs a recorded reason.`:"You qualify for the no-hold exemption. No security payment or card authorisation is requested."
      :setupIntentPolicy?isImmediateClaimSecurityPolicy(checkoutSecurityPolicyVersion)?`No deposit or funds are held. Stripe saves your card for itemised, evidenced post-return late fees or severe permanent damage/loss claims up to £${price.savedCardLimit.toFixed(2)} combined. An authorised team member sends the itemised notice before one immediate off-session attempt. No charge on an on-time return without an issue; bank approval is not guaranteed; insurance is separate.`:`No deposit or funds are held. Stripe saves your card for itemised, evidenced post-return damage or late-fee claims up to £${price.savedCardLimit.toFixed(2)} combined. No charge on an on-time return without a reported issue. Later bank approval is not guaranteed; insurance claims are separate.`
      :`${depositAmount>0?`A refundable £${depositAmount.toFixed(2)} deposit is included; no extra funds are blocked. Retained deposit reduces later collection for the same loss.`:"No cash security deposit or additional card hold is taken."} You agreed to save this card for evidenced damage/loss and late-return payments ${price.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?"for the itemised assessment,":`up to £${price.savedCardLimit.toFixed(2)} combined,`} after an itemised notice and at least seven days to raise a dispute. Bank approval may be required.`;
    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      custom_text:{submit:{message:submitMessage}},
      mode: membershipCheckout ? "subscription" : price.totalDue === 0 ? "setup" : "payment",
      ...(!membershipCheckout&&price.totalDue===0?{currency:"gbp"}:{}),
      ...(membershipCheckout || price.totalDue > 0 ? {adaptive_pricing:{enabled:false}} : {}),
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      ...(membershipCheckout || price.totalDue > 0 ? {line_items:checkoutLines} : {}), payment_method_configuration: paymentConfigId,
      ...(excludedMethods.length ? {excluded_payment_method_types:excludedMethods} : {}),
      ...(membershipCheckout ? {payment_method_collection:"always" as const,subscription_data:{metadata:meta,...(membershipCheckout.intro === "trial" ? {trial_period_days:7,trial_settings:{end_behavior:{missing_payment_method:"cancel" as const}}} : {})}} : price.totalDue > 0 ? {payment_intent_data:{metadata:meta,setup_future_usage:"off_session" as const}} : {setup_intent_data:{metadata:meta}}),
      ...(stripeCustomerId ? {customer:stripeCustomerId} : {customer_email:a.customer.email,customer_creation:"always" as const}),
      success_url: `${receiptOrigin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${receiptOrigin}/cart`, metadata:meta,
    };
    if (membershipCheckout) await ctx.runMutation(internal.membershipBenefits.saveSessionParams,{id:membershipCheckout._id,bookingId,sessionParams:JSON.stringify(sessionParams)});
    const flagCheckoutFailure = async () => {
      try { await ctx.runMutation(internal.bookings.flagCheckoutSessionFailure,{bookingId}); }
      catch { console.error("Could not record checkout session failure", bookingId); }
    };
    let session:Stripe.Checkout.Session;
    try{session=await sb.checkout.sessions.create(sessionParams,{idempotencyKey:membershipCheckout?`dbc-member-checkout-${membershipCheckout._id}`:`dbc-rental-checkout-${bookingId}`});}
    catch(error){
      await flagCheckoutFailure();
      if(error instanceof Stripe.errors.StripeInvalidRequestError)await ctx.runMutation(internal.bookings.checkoutCreationRejected,{bookingId});
      throw error;
    }
    try {
      if (membershipCheckout) await ctx.runMutation(internal.membershipBenefits.bindCheckout,{id:membershipCheckout._id,sessionId:session.id,bookingId});
      if (!session.url) throw new Error("Stripe did not return a checkout URL");
      if (replacement && session.metadata?.pairedReplacementStockVersion !== "1")
        throw new Error("The shared reservation metadata is missing from the payment session.");
      await ctx.runMutation(internal.bookings.bindCheckoutSession, { bookingId, sessionId: session.id });
      await bindPairedCheckoutSession(ctx, bookingId, session);
    } catch (error) {
      await flagCheckoutFailure();
      throw error;
    }
    const paymentMethodRecovery = await assertCardOnlyRentalCheckout(ctx,sb,bookingId,session);
    if (paymentMethodRecovery) return paymentMethodRecovery;
    return { url: session.url, sessionId: session.id };
  },
});

function checkoutCompleted(session: Stripe.Checkout.Session) {
  return checkoutSessionState(session) === "paid";
}

async function canReleaseOriginalCheckout(sb: Stripe, session: Stripe.Checkout.Session, bookingId: Id<"bookings">) {
  if (session.metadata?.bookingId !== String(bookingId)) return false;
  const paymentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  const invoiceId = typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  if (invoiceId) {
    const invoice = await sb.invoices.retrieve(invoiceId);
    const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    const invoiceParent = invoice.parent?.subscription_details;
    const invoiceSubscriptionId = typeof invoiceParent?.subscription === "string" ? invoiceParent.subscription : invoiceParent?.subscription?.id;
    if (invoice.id !== invoiceId || invoice.status !== "void" || invoice.amount_paid !== 0 ||
        invoice.currency !== session.currency || invoice.total !== session.amount_total) return false;
    if (session.mode === "subscription") {
      if (!subscriptionId || invoiceSubscriptionId !== subscriptionId ||
          invoiceParent?.metadata?.bookingId !== String(bookingId)) return false;
    } else if (invoiceSubscriptionId || (invoice.metadata?.bookingId && invoice.metadata.bookingId !== String(bookingId))) {
      return false;
    }
    // Invoice payments can exist without a direct PaymentIntent on the Checkout Session.
    const payments = await sb.invoicePayments.list({ invoice: invoiceId, limit: 100 });
    if (payments.has_more || payments.data.some(payment =>
      (typeof payment.invoice === "string" ? payment.invoice : payment.invoice?.id) !== invoiceId ||
      payment.currency !== invoice.currency || payment.status !== "canceled" ||
      (payment.amount_paid !== null && payment.amount_paid !== 0))) return false;
  }
  if (paymentId) {
    const intent = await sb.paymentIntents.retrieve(paymentId);
    if (intent.id !== paymentId || intent.status !== "canceled" || intent.amount_received !== 0 ||
        intent.amount !== session.amount_total || intent.currency !== session.currency ||
        intent.metadata?.bookingId !== String(bookingId)) return false;
  }
  const setupId = typeof session.setup_intent === "string" ? session.setup_intent : session.setup_intent?.id;
  if (setupId) {
    const intent = await sb.setupIntents.retrieve(setupId);
    if (intent.id !== setupId || intent.status !== "canceled" || intent.metadata?.bookingId !== String(bookingId)) return false;
  }
  return true;
}

// These actions are idempotent and verify the stored intent. Legacy bookings
// without a paired record are a no-op. Do not ignore a failed bridge response.
async function bindPairedCheckoutSession(ctx: any, bookingId: any, session: Stripe.Checkout.Session) {
  if (session.metadata?.pairedReplacementStockVersion !== "1") return;
  const result = await ctx.runAction((internal as any).replacementStockReservationActions.bindSession, { bookingId, sessionId:session.id });
  if (!result?.ok) throw Error("The shared reservation is awaiting session reconciliation.");
}

async function releasePairedExpiredCheckout(ctx: any, bookingId: any, session: Stripe.Checkout.Session) {
  if (session.metadata?.pairedReplacementStockVersion !== "1") return;
  const result = await ctx.runAction((internal as any).replacementStockReservationActions.releaseExpired, { bookingId, sessionId:session.id });
  if (!result?.ok) throw Error("The shared reservation is awaiting expiry reconciliation.");
}

async function expireUnpaidCheckout(ctx:any,sb:Stripe,bookingId:any,session:Stripe.Checkout.Session){
  const result=await expireUnpaidCheckoutSession({
    session,
    expireStripe:(sessionId)=>sb.checkout.sessions.expire(sessionId),
    retrieveStripe:(sessionId)=>sb.checkout.sessions.retrieve(sessionId),
    canReleaseBooking:(current)=>canReleaseOriginalCheckout(sb,current,bookingId),
    expireBooking:async(sessionId,sessionStatus,paymentStatus)=>{
      // Expiration can return a newer provider object; retain the original
      // metadata only after the session identity has been checked.
      await releasePairedExpiredCheckout(ctx,bookingId,session);
      return ctx.runMutation(internal.bookings.expireUnpaidPending,{bookingId,sessionId,sessionStatus, paymentStatus});
    },
  });
  return {paidSession:result.state==="paid"?result.session:null,expired:result.bookingExpired,session:result.session};
}

function checkoutStockRejected(message: string, lineIndex?: number) {
  return new ConvexError({ code: "CHECKOUT_STOCK_REJECTED", freshAcceptanceRequired: true, message, ...(lineIndex !== undefined ? { lineIndex } : {}) });
}

function checkoutTermsChanged(message: string) {
  return new ConvexError({ code: "CHECKOUT_TERMS_CHANGED", freshAcceptanceRequired: true, message });
}

async function assertCardOnlyRentalCheckout(ctx:any,sb:Stripe,bookingId:any,session:Stripe.Checkout.Session) {
  if (isCardOnlyRentalSession(session)) return null;
  const expired = await expireUnpaidCheckout(ctx,sb,bookingId,session);
  if (expired.paidSession) {
    await recoverPaidCheckoutRetry(ctx,bookingId,expired.paidSession);
    return {bookingId:String(bookingId),alreadyPaid:true as const,sessionId:expired.paidSession.id};
  }
  if (!expired.expired) throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again while we check the payment session.",freshAcceptanceRequired:false});
  throw checkoutTermsChanged("The previous payment link was closed. Review your rental to open a checkout that can save your card.");
}

async function assertSavedCheckoutReservation(ctx:any,sb:Stripe,bookingId:any,session:Stripe.Checkout.Session){
  const paymentMethodRecovery = await assertCardOnlyRentalCheckout(ctx,sb,bookingId,session);
  if (paymentMethodRecovery) return paymentMethodRecovery;
  // A crash may have occurred after Stripe creation or local binding.
  // Reconcile the paired binding before handing the saved URL back.
  await bindPairedCheckoutSession(ctx, bookingId, session);
  try{
    await ctx.runQuery(internal.bookings.assertCheckoutReservation,{bookingId});
    return null;
  }catch(error){
    if(!(error instanceof Error) || !error.message.includes("This checkout no longer has available stock."))throw error;
    const expired=await expireUnpaidCheckout(ctx,sb,bookingId,session);
    if(expired.paidSession){
      await recoverPaidCheckoutRetry(ctx,bookingId,expired.paidSession);
      return {bookingId:String(bookingId),alreadyPaid:true as const,sessionId:expired.paidSession.id};
    }
    if(!expired.expired)throw new ConvexError({code:"CHECKOUT_RECONCILIATION_REQUIRED",message:"This checkout is still being reconciled. Please do not pay again while we check equipment availability.",freshAcceptanceRequired:false});
    throw checkoutStockRejected("The saved equipment reservation is no longer available. This checkout has been closed; review your basket and accept the current terms again to continue.");
  }
}

async function confirmPaidBookingWithLiveStock(ctx: any, bookingId: any, session: Stripe.Checkout.Session) {
  if (!checkoutCompleted(session) || session.metadata?.bookingId !== String(bookingId))
    throw Error("Paid checkout does not match this booking.");
  const sb=stripe();
  const providerReceipt=await verifiedCheckoutReceipt(sb,session);
  const paymentIntentId=providerReceipt.paymentIntentId;
  const checkoutRecipientEmail=session.customer_details?.email??session.customer_email??undefined;
  const receiptArgs = { bookingId, sessionId: session.id, ...providerReceipt, ...(checkoutRecipientEmail ? { checkoutRecipientEmail } : {}) };
  let receipt = await ctx.runMutation(internal.bookings.recordPaidCheckoutReceipt, receiptArgs);
  // A webhook can arrive after Stripe creation but before the remote binding
  // completed. Recover that binding before advancing the paid stock claim.
  if (!receipt.closed && !receipt.awaitingInventoryReview) await bindPairedCheckoutSession(ctx, bookingId, session);
  const refreshStock = async () => {
    let stock: any;
    try {
      stock = await ctx.runAction(internal.sync.syncHyggloReservations, { force: true });
    } catch {
      throw new ConvexError({
        code: "STOCK_CHECK_UNAVAILABLE",
        message: "Payment was received, but live equipment availability could not be refreshed. The rental remains unconfirmed while we retry; please do not pay again.",
      });
    }
    if (!Number.isSafeInteger(stock?.checkedAt)) throw new ConvexError({
      code: "STOCK_CHECK_UNAVAILABLE",
      message: "Payment was received, but live equipment availability could not be verified. The rental remains unconfirmed while we retry; please do not pay again.",
    });
    return stock;
  };
  if (receipt.replacementTimingNeedsRefresh) {
    await refreshStock();
    receipt = await ctx.runMutation(internal.bookings.recordPaidCheckoutReceipt, receiptArgs);
    if (receipt.replacementTimingNeedsRefresh) throw new ConvexError({
      code: "STOCK_CHECK_UNAVAILABLE",
      message: "Payment was received, but exact equipment timing could not be verified. The rental remains unconfirmed while we retry; please do not pay again.",
    });
  }
  if (receipt.closed) return receipt;
  if (receipt.awaitingInventoryReview) return receipt;
  if (typeof receipt.requiresSavedCard !== "boolean")
    throw new Error("The rental security requirement could not be verified. The payment is recorded and the rental remains held while we retry.");
  if (receipt.requiresSavedCard) {
    try {
      const saved = await checkoutSavedCard(session, sb);
      const applied = await ctx.runMutation(internal.savedCardState.save, { bookingId, sessionId: session.id, ...saved });
      if (!applied) throw new Error("The verified card could not be attached to this paid rental.");
    } catch (error) {
      try { await ctx.runMutation(internal.savedCardState.failed, { bookingId, sessionId: session.id }); } catch {}
      throw new ConvexError({ code: "SAVED_CARD_SETUP_UNAVAILABLE", message: "Payment is recorded and the rental is held, but Stripe has not confirmed the saved card. The rental is not confirmed; we are retrying. Please do not pay again." });
    }
  }
  if (receipt.needsVerificationHoldRecovery) {
    // Old releases cancelled the paid hold on a Didit decline. Reacquire only
    // its exact saved allocation against a fresh manager snapshot, before the
    // normal acknowledged delivery and final stock check below.
    const fresh = await ctx.runAction(internal.sync.syncHyggloReservations, {force:true});
    if (!Number.isSafeInteger(fresh?.checkedAt)) throw new Error("Payment and verification are complete, but the equipment reservation needs review.");
    await ctx.runMutation(internal.bookings.restoreReleasedVerificationHold,{bookingId,sessionId:session.id,paymentIntentId,rentalManagerCheckedAt:fresh.checkedAt});
  }
  if (receipt.awaitingVerification) {
    // A successful Didit checkout must reach Rental Manager before the payer
    // leaves the paid-pending state. The local reservation is already durable;
    // a failed remote write is retried by rmv2Delivery rather than treated as
    // an available booking in the Manager UI.
    let delivered: any;
    try { delivered = await ctx.runAction(internal.rmv2_webhook.push, { bookingId }); }
    catch { delivered = { ok: false, reason: "push_failed" }; }
    if (!delivered?.ok) {
      let state: any;
      try { state = await ctx.runQuery(internal.rmv2Delivery.internalStatus, { bookingId }); } catch {}
        if (!state || state.deliveredRevision !== state.revision || state.status !== "delivered") {
        throw new ConvexError({ code: "STOCK_SYNC_UNAVAILABLE", message: "Payment was received, but Rental Manager has not confirmed the pending verification reservation yet. The rental is held on this site and we are retrying; please do not pay again." });
      }
    }
  }
  const stock = await refreshStock();
  let executionCheck;
  if(checkoutStockAuthorityAvailable()){
    const refs=internal as any;
    const claim=await ctx.runMutation(refs.bookingStockClaims.prepare,{bookingId,sessionId:session.id,paymentIntentId});
    if(claim.ready){
      const result=await ctx.runAction(refs.bookingStockClaims.advance,{id:claim.id});
      if(result.status!=="executed"&&result.status!=="applied"&&result.status!=="exposure_review")throw Error("Payment is recorded; booking stock confirmation needs reconciliation.");
      executionCheck = result.executionCheck;
    }
  }
  const confirmed = await ctx.runMutation(internal.bookings.confirm, {
    bookingId,
    paymentIntentId,
    rentalManagerCheckedAt: stock.checkedAt,
    ...(executionCheck ? { executionCheck } : {}),
  });
  if (receipt.timingRecoverySince !== undefined)
    await ctx.runMutation(internal.bookings.completeReplacementStockTiming, { bookingId, since: receipt.timingRecoverySince });
  return confirmed;
}
/** New Stripe versions expose invoice payments separately from the Checkout Session. */
export async function checkoutPaymentIntent(session: Stripe.Checkout.Session, sb:Stripe=stripe()): Promise<string | undefined> {
  if (session.payment_intent) return typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent.id;
  const invoiceId = typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  if (!invoiceId) return;
  const payments = await sb.invoicePayments.list({ invoice: invoiceId, status: "paid", limit: 100 });
  if (payments.has_more) throw Error("This invoice payment history is incomplete and needs financial reconciliation before rental confirmation.");
  if (payments.data.some(row => row.status !== "paid" || (typeof row.invoice === "string" ? row.invoice : row.invoice?.id) !== invoiceId))
    throw Error("This invoice payment history does not match the checkout invoice.");
  if (payments.data.length > 1) throw Error("This invoice has multiple payments and needs financial reconciliation before rental confirmation.");
  const row = payments.data[0];
  if (!row) return;
  if (row.payment.type !== "payment_intent" || !row.payment.payment_intent ||
      !Number.isSafeInteger(row.amount_paid) || row.amount_paid! <= 0 ||
      row.amount_paid !== session.amount_total || row.currency !== session.currency?.toLowerCase())
    throw Error("The invoice payment amount, currency or source does not match the checkout.");
  return typeof row.payment.payment_intent === "string" ? row.payment.payment_intent : row.payment.payment_intent.id;
}

/** Verify the Checkout Session against its underlying Stripe payment before
 * persisting a receipt. Checkout's paid flag alone is not a sufficient record
 * for later clean-rental eligibility. */
export async function verifiedCheckoutReceipt(sb:Stripe,session:Stripe.Checkout.Session){
  const amountTotalPence = isZeroDueCheckoutSetup(session) ? 0 : session.amount_total;
  if(!checkoutCompleted(session)||!session.id||amountTotalPence===null||!Number.isSafeInteger(amountTotalPence)||amountTotalPence<0||
    typeof session.currency!=="string"||!/^[a-z]{3}$/i.test(session.currency))
    throw Error("Stripe did not return a complete checkout amount and currency. Review the payment before confirming the rental.");
  const paymentIntentId=await checkoutPaymentIntent(session,sb);
  if(session.payment_status==="paid"){
    if(!paymentIntentId)throw Error("The paid checkout has no identifiable payment. Review it before confirming the rental.");
    const payment=await sb.paymentIntents.retrieve(paymentIntentId);
    if(!payment||payment.id!==paymentIntentId||payment.status!=="succeeded"||payment.amount_received!==amountTotalPence||typeof payment.currency!=="string"||payment.currency.toLowerCase()!==session.currency.toLowerCase())
      throw Error("The Stripe payment amount or currency does not match the checkout. Review the payment before confirming the rental.");
    const checkoutCustomer=typeof session.customer==="string"?session.customer:session.customer?.id;
    const paymentCustomer=typeof payment.customer==="string"?payment.customer:payment.customer?.id;
    if(checkoutCustomer&&paymentCustomer&&checkoutCustomer!==paymentCustomer)
      throw Error("The Stripe payment customer does not match the checkout. Review the payment before confirming the rental.");
  }else if(session.payment_status==="no_payment_required"&&(amountTotalPence!==0||paymentIntentId)){
    throw Error("Stripe marked a charged checkout as unpaid. Review the payment before confirming the rental.");
  }
  return {paymentIntentId,amountTotalPence,currency:session.currency!,paymentStatus:session.payment_status as "paid"|"no_payment_required"};
}

/** Payment, setup, paid subscription and trial subscription all save a reusable card. */
export async function checkoutSavedCard(session:Stripe.Checkout.Session,sb:Stripe) {
 const customerId=typeof session.customer==="string"?session.customer:session.customer?.id;
 if(!customerId)throw Error("Rental checkout has no saved card customer.");
 let paymentMethod:string|undefined;
 if(session.setup_intent){
  const setupId=typeof session.setup_intent==="string"?session.setup_intent:session.setup_intent.id;
  const setup=await sb.setupIntents.retrieve(setupId);
  const setupCustomer=typeof setup.customer==="string"?setup.customer:setup.customer?.id;
  if(setup.id!==setupId||setup.status!=="succeeded"||setupCustomer!==customerId||setup.usage!=="off_session")throw Error("The rental SetupIntent has not successfully saved an off-session card to this customer.");
  paymentMethod=typeof setup.payment_method==="string"?setup.payment_method:setup.payment_method?.id;
 }
 if(!paymentMethod&&session.subscription){
  const subscriptionId=typeof session.subscription==="string"?session.subscription:session.subscription.id;
  const sub=await sb.subscriptions.retrieve(subscriptionId);
  const subscriptionCustomer=typeof sub.customer==="string"?sub.customer:sub.customer?.id;
  if(sub.id!==subscriptionId||subscriptionCustomer!==customerId)throw Error("The rental subscription does not belong to this checkout customer.");
  paymentMethod=typeof sub.default_payment_method==="string"?sub.default_payment_method:sub.default_payment_method?.id;
  if(!paymentMethod&&sub.pending_setup_intent){
   const setupId=typeof sub.pending_setup_intent==="string"?sub.pending_setup_intent:sub.pending_setup_intent.id;
   const setup=await sb.setupIntents.retrieve(setupId);
   const setupCustomer=typeof setup.customer==="string"?setup.customer:setup.customer?.id;
   if(setup.id===setupId&&setup.status==="succeeded"&&setupCustomer===customerId&&setup.usage==="off_session")paymentMethod=typeof setup.payment_method==="string"?setup.payment_method:setup.payment_method?.id;
  }
 }
 if(!paymentMethod){
  const paymentId=await checkoutPaymentIntent(session,sb);
  if(paymentId){
   const pi=await sb.paymentIntents.retrieve(paymentId);
   const paymentCustomer=typeof pi.customer==="string"?pi.customer:pi.customer?.id;
   if(pi.id===paymentId&&pi.status==="succeeded"&&paymentCustomer===customerId&&pi.setup_future_usage==="off_session")
    paymentMethod=typeof pi.payment_method==="string"?pi.payment_method:pi.payment_method?.id;
  }
 }
 if(!paymentMethod)throw Error("Your reusable card could not be saved. Open your rental account to complete card setup.");
 const method=await sb.paymentMethods.retrieve(paymentMethod);
 const attached=typeof method.customer==="string"?method.customer:method.customer?.id;
 if(method.id!==paymentMethod||method.type!=="card"||attached!==customerId)throw Error("The saved card is not attached to this rental customer.");
 return {customerId,paymentMethodId:paymentMethod};
}
export const prepareSavedCard = internalAction({args:{bookingId:v.id("bookings"),sessionId:v.optional(v.string())},handler:async(ctx,{bookingId,sessionId})=>{
 const b:any=await ctx.runQuery(internal.savedCardState.context,{bookingId});
 const paidPending=b?.status==="pending_verification" && Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt>0;
 if(!isSavedCardRental(b)||(!["confirmed","active"].includes(b.status)&&!paidPending)||b.cancellationDecision||b.returnDecision||b.savedCardStatus==="saved"||!b.stripeCheckoutSessionId||(sessionId!==undefined&&sessionId!==b.stripeCheckoutSessionId))return;
 try{
  const sb=stripe(),session=await sb.checkout.sessions.retrieve(b.stripeCheckoutSessionId);
  if(session.id!==b.stripeCheckoutSessionId||session.metadata?.bookingId!==String(bookingId)||!checkoutCompleted(session))throw Error("The rental checkout payment is not confirmed.");
  if(paidPending){
   // Revalidate the checkout receipt before recovering a saved-card record; the
   // initial webhook may have committed before its response was lost. Zero-due
   // rentals use Checkout mode=setup, so validate that recorded no-payment
   // receipt instead of silently abandoning recovery for those sessions.
   const customerId=typeof session.customer==='string'?session.customer:session.customer?.id;
   const expectedCurrency=(b.currency??'GBP').toUpperCase();
   if(session.mode==='payment'||session.mode==='subscription'&&session.payment_status==='paid'){
    const membershipCheckout=session.mode==='subscription';
    const expectedCheckoutPence=b.checkoutExpectedAmountPence??Math.round(b.total*100);
    if(!customerId||!session.currency||!Number.isSafeInteger(session.amount_total)||session.amount_total!==expectedCheckoutPence||session.currency.toUpperCase()!==expectedCurrency)throw Error('The checkout amount, currency or customer does not match this rental.');
    if(membershipCheckout&&(b.checkoutPaymentStatus!=='paid'||b.checkoutPaymentAmountPence!==session.amount_total||b.checkoutPaymentCurrency?.toUpperCase()!==expectedCurrency))throw Error('The membership checkout does not match the recorded rental payment.');
    const paymentId=await checkoutPaymentIntent(session,sb);if(!paymentId||paymentId!==b.stripePaymentIntentId)throw Error('The rental payment does not match this checkout.');
    const payment=await sb.paymentIntents.retrieve(paymentId),paymentCustomer=typeof payment.customer==='string'?payment.customer:payment.customer?.id;
    if(payment.id!==paymentId||payment.status!=='succeeded'||payment.amount_received!==session.amount_total||payment.currency.toUpperCase()!==session.currency.toUpperCase()||paymentCustomer!==customerId||(!membershipCheckout&&(payment.setup_future_usage!=='off_session'||!payment.payment_method)))throw Error('Stripe has not confirmed this checkout card for future payments.');
   }else if(isZeroDueCheckoutSetup(session)){
    const receipt=await verifiedCheckoutReceipt(sb,session);
    const expectedCheckoutPence=Number.isSafeInteger(b.checkoutExpectedAmountPence)?b.checkoutExpectedAmountPence:
     Number.isSafeInteger(b.rentalPaidPence)?b.rentalPaidPence:Math.round((b.total??0)*100);
    if(!customerId||receipt.paymentStatus!=='no_payment_required'||receipt.amountTotalPence!==0||expectedCheckoutPence!==0||
      b.checkoutPaymentStatus!=='no_payment_required'||b.checkoutPaymentAmountPence!==0||
      b.checkoutPaymentCurrency?.toUpperCase()!==expectedCurrency||receipt.currency.toUpperCase()!==expectedCurrency||
      session.metadata?.securityPolicyVersion!==b.securityPolicyVersion||
      session.metadata?.savedCardLimitPence!==String(Math.round((b.savedCardLimit??0)*100)))
      throw Error('The zero-due setup receipt does not match this rental.');
   }else throw Error('The rental checkout mode does not match its saved payment receipt.');
  }
  const applied=await ctx.runMutation(internal.savedCardState.save,{bookingId,sessionId:session.id,...await checkoutSavedCard(session,sb)});
  if(!applied)throw Error("The verified card receipt could not be recorded for this rental.");
 }catch(error){await ctx.runMutation(internal.savedCardState.failed,{bookingId,sessionId:b.stripeCheckoutSessionId});throw error;}
}});
/** Bounded recovery for a paid checkout whose card receipt was interrupted. */
export const recoverPendingSavedCard = internalAction({args:{bookingId:v.id("bookings"),attempt:v.number(),sessionId:v.optional(v.string())},handler:async(ctx,{bookingId,attempt,sessionId})=>{
 const b:any=await ctx.runQuery(internal.savedCardState.context,{bookingId});
 const boundSessionId=b?.stripeCheckoutSessionId;
 if(!b || !boundSessionId || (sessionId!==undefined&&sessionId!==boundSessionId) || b.status!=="pending_verification" || !Number.isSafeInteger(b.checkoutPaidAt) || b.checkoutPaidAt<=0 || !isSavedCardRental(b) || b.savedCardStatus==="saved" || b.cancellationDecision || b.returnDecision)return;
 try{await ctx.runAction(internal.checkout.prepareSavedCard,{bookingId,sessionId:boundSessionId});}
 catch(error:any){
  const transient=["StripeConnectionError","StripeAPIError","StripeRateLimitError"].includes(error?.type);
  if(transient && attempt<3)await ctx.scheduler.runAfter(attempt*5*60_000,internal.checkout.recoverPendingSavedCard,{bookingId,sessionId:boundSessionId,attempt:attempt+1});
  else await ctx.runMutation(internal.savedCardState.alertRecoveryFailure,{bookingId,sessionId:boundSessionId});
 }
}});
export const retrySavedCard = action({args:{token:v.string(),bookingId:v.id("bookings"),admin:v.optional(v.boolean())},handler:async(ctx,a):Promise<void>=>{
 let b:any;
 if(a.admin)await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:"checkout.retrySavedCard"});
 else{b=await ctx.runQuery(internal.savedCardState.context,{bookingId:a.bookingId});if(!await ctx.runQuery(internal.accounts._ownsRental,{token:a.token,bookingId:a.bookingId}))throw Error("Rental card access denied.");}
 if(!b)b=await ctx.runQuery(internal.savedCardState.context,{bookingId:a.bookingId});
 const paidPending=b?.status==="pending_verification" && Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt>0;
 if(!isSavedCardRental(b)||(!["confirmed","active"].includes(b.status)&&!paidPending))throw Error("This rental is not awaiting card confirmation.");
 await ctx.runAction(internal.checkout.prepareSavedCard,{bookingId:a.bookingId});
}});
export const preparePickupSecurity = internalAction({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
 const b:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId});
 if(!pickupHoldEligible(b)||b.cancellationDecision||b.returnDecision||b.securityHoldPaymentMethodId)return;
 try{const session=await stripe().checkout.sessions.retrieve(b.stripeCheckoutSessionId);if(session.metadata?.bookingId!==bookingId||!checkoutCompleted(session))throw Error("Checkout payment is not confirmed.");const customerId=typeof session.customer==="string"?session.customer:session.customer?.id;if(customerId)await ctx.runMutation(internal.pickupSecurity.saveCustomer,{bookingId,sessionId:session.id,customerId});await ctx.runMutation(internal.pickupSecurity.saveCard,{bookingId,sessionId:session.id,...await checkoutSavedCard(session,stripe())});}
 catch(e:any){await ctx.runMutation(internal.pickupSecurity.prepareFailed,{bookingId,retry:["StripeConnectionError","StripeAPIError","StripeRateLimitError"].includes(e?.type)});}
}});
async function recoverPickupCard(ctx:any,session:Stripe.Checkout.Session){const bookingId=session.metadata?.pickupCardBookingId;if(!bookingId||!checkoutCompleted(session))return;const b:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId:bookingId as any});if(!b)return;
 const customerId=typeof session.customer==="string"?session.customer:session.customer?.id;
 if(customerId!==b.securityHoldCustomerId)return;
 if(b.securityHoldRecoveredSessionId===session.id)return bookingId;
 if(b.securityHoldRecoverySessionId!==session.id)return;
 const applied=await ctx.runMutation(internal.pickupSecurity.recoverCard,{bookingId:bookingId as any,sessionId:session.id,...await checkoutSavedCard(session,stripe())});
 return applied?bookingId:undefined;}

/** A separate manual-capture PaymentIntent is required for an actual card hold.
 * Checkout saves the card for off-session use, then this attempts the hold immediately.
 * Issuer authentication is still possible; the success page handles that in the same flow. */
/** Every post-payment hold path ends here, so a failed hold always reaches the owner. */
async function authorizeHold(ctx: any, session: Stripe.Checkout.Session): Promise<{ status: string; clientSecret?: string }> {
  const hold = await placeSecurityHold(ctx, session);
  if (hold.status === "failed") await alertSecurityHoldFailure(ctx, session, "hold_failed");
  return hold;
}

async function alertSecurityHoldFailure(ctx: any, session: Stripe.Checkout.Session, reason: string) {
  const bookingId = session.metadata?.bookingId;
  if (!bookingId) return;
  try { await ctx.runMutation(internal.depositHoldAlerts.record, { bookingId, reason }); }
  catch (error) { console.error("Security hold failure alert could not be queued", bookingId, error); }
}

async function placeSecurityHold(ctx: any, session: Stripe.Checkout.Session): Promise<{ status: string; clientSecret?: string }> {
  const bookingId = session.metadata?.bookingId;
  if (!bookingId || !checkoutCompleted(session)) return { status: "not_applicable" };
  const rental:any=await ctx.runQuery(internal.savedCardState.context,{bookingId:bookingId as any});
  if(isSavedCardRental(rental)){
    await ctx.runAction(internal.checkout.prepareSavedCard,{bookingId:bookingId as any});
    const saved:any=await ctx.runQuery(internal.savedCardState.context,{bookingId:bookingId as any});
    return {status:saved?.savedCardStatus??"needs_setup"};
  }
  const b: any = await ctx.runQuery(internal.bookings.holdContext, { bookingId: bookingId as any });
  if (!b || !b.amount || !["pending_verification", "confirmed", "active"].includes(b.status)) return { status: "not_applicable" };
  const sb = stripe();
  if(isPickupHoldPolicyVersion(b.securityHoldPolicyVersion)){
    await ctx.runAction(internal.checkout.preparePickupSecurity,{bookingId:bookingId as any});
    const current:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId:bookingId as any});
    return {status:current?.depositHoldStatus??"scheduled"};
  }
  let intent: Stripe.PaymentIntent;
  if (b.intentId) {
    intent = await sb.paymentIntents.retrieve(b.intentId, { expand: ["latest_charge"] });
  } else {
    const paymentId = await checkoutPaymentIntent(session);
    const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
    if (!customerId) return { status: "failed" };
    let paymentMethod: string | undefined;
    if (paymentId) {
      const paidIntent = await sb.paymentIntents.retrieve(paymentId);
      paymentMethod = typeof paidIntent.payment_method === "string" ? paidIntent.payment_method : paidIntent.payment_method?.id;
    }
    if (!paymentMethod && session.setup_intent) {
      const setup = await sb.setupIntents.retrieve(typeof session.setup_intent === "string" ? session.setup_intent : session.setup_intent.id);
      if (setup.status === "succeeded") paymentMethod = typeof setup.payment_method === "string" ? setup.payment_method : setup.payment_method?.id;
    }
    if (!paymentMethod && session.subscription) {
      const sub = await sb.subscriptions.retrieve(typeof session.subscription === "string" ? session.subscription : session.subscription.id);
      paymentMethod = typeof sub.default_payment_method === "string" ? sub.default_payment_method : sub.default_payment_method?.id;
      if (!paymentMethod && sub.pending_setup_intent) {
        const setup = await sb.setupIntents.retrieve(typeof sub.pending_setup_intent === "string" ? sub.pending_setup_intent : sub.pending_setup_intent.id);
        if (setup.status === "succeeded") paymentMethod = typeof setup.payment_method === "string" ? setup.payment_method : setup.payment_method?.id;
      }
    }
    if (!paymentMethod) return { status: "failed" };
    try {
      intent = await sb.paymentIntents.create({
        amount: pence(b.amount), currency: "gbp", customer: customerId,
        payment_method: paymentMethod, allowed_payment_method_types: ["card"],
        capture_method: "manual", confirm: true, off_session: true,
        ...(process.env.STRIPE_EXTENDED_AUTH_ENABLED === "true"
          ? { payment_method_options: { card: { request_extended_authorization: "if_available" as const } } }
          : {}),
        metadata: { bookingId, purpose: "refundable_security_hold" },
        expand: ["latest_charge"],
      }, { idempotencyKey: `dbc-security-hold-${bookingId}` });
    } catch (e: any) {
      const failedIntentId = e?.raw?.payment_intent?.id ?? e?.payment_intent?.id;
      if (!failedIntentId) {
        await ctx.runMutation(internal.bookings.setHold, { bookingId: bookingId as any, status: "failed" });
        return { status: "failed" };
      }
      intent = await sb.paymentIntents.retrieve(failedIntentId, { expand: ["latest_charge"] });
    }
  }
  const charge: any = intent.latest_charge;
  const expiresAt = typeof charge === "object"
    ? charge?.payment_method_details?.card?.capture_before * 1000 || undefined : undefined;
  const status = intent.status === "requires_capture" ? "held"
    : intent.status === "requires_action" ? "requires_action"
    : intent.status === "canceled" ? "released" : "failed";
  await ctx.runMutation(internal.bookings.setHold, {
    bookingId: bookingId as any, intentId: intent.id, status, expiresAt,
  });
  return { status, clientSecret: status === "requires_action" ? intent.client_secret ?? undefined : undefined };
}

export const reconcileSecurityHoldWebhook = internalAction({
  args: { bookingId: v.id("bookings"), intentId: v.string() },
  handler: async (ctx, { bookingId, intentId }): Promise<boolean> => {
    const context: any = await ctx.runQuery(internal.bookings.securityHoldWebhookContext, { bookingId });
    if (!context || context.intentId !== intentId || context.securityPolicyVersion !== CARD_HOLD_SECURITY_POLICY_VERSION ||
      !context.checkoutSessionId || !Number.isSafeInteger(Math.round(context.amount * 100)) || context.amount <= 0) return false;

    const sb = stripe();
    const session = await sb.checkout.sessions.retrieve(context.checkoutSessionId);
    if (session.metadata?.bookingId !== String(bookingId) || !checkoutCompleted(session)) return false;
    const savedCard = await checkoutSavedCard(session, sb);
    const intent = await sb.paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
    if (intent.id !== intentId) return false;

    const expectedAmountPence = pence(context.amount);
    const customerId = typeof intent.customer === "string" ? intent.customer : intent.customer?.id;
    const paymentMethodId = typeof intent.payment_method === "string" ? intent.payment_method : intent.payment_method?.id;
    const baseMatches = intent.metadata?.bookingId === String(bookingId) &&
      intent.metadata?.purpose === "refundable_security_hold" &&
      intent.currency?.toLowerCase() === "gbp" && intent.amount === expectedAmountPence &&
      intent.capture_method === "manual" && customerId === savedCard.customerId &&
      paymentMethodId === savedCard.paymentMethodId;

    let status: "held" | "requires_action" | "failed" | "released" | "captured" = "failed";
    let expiresAt: number | undefined;
    if (baseMatches) {
      if (intent.status === "requires_capture") {
        const latestCharge: any = intent.latest_charge;
        const captureBefore = latestCharge?.payment_method_details?.card?.capture_before;
        expiresAt = Number.isSafeInteger(captureBefore) ? captureBefore * 1000 : undefined;
        if (intent.amount_capturable === expectedAmountPence && intent.amount_received === 0 &&
          Number.isFinite(expiresAt) && expiresAt! > Date.now()) status = "held";
      } else if (intent.status === "requires_action" && intent.amount_received === 0 && intent.amount_capturable === 0) {
        status = "requires_action";
      } else if (intent.status === "canceled" && intent.amount_received === 0) {
        status = "released";
      } else if (intent.status === "succeeded" && Number.isSafeInteger(intent.amount_received) &&
        intent.amount_received > 0 && intent.amount_received <= expectedAmountPence) {
        status = "captured";
      }
    }

    return await ctx.runMutation(internal.bookings.reconcileSecurityHoldWebhook, {
      bookingId, intentId, expectedAmountPence, status, ...(status === "held" ? { expiresAt } : {}),
    });
  },
});

/** Instant add-on checkout: pay for one extra item attached to an existing
 *  booking. Blocked within 1 hour of the rental start. */
export const startAddon = action({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    listingId: v.id("listings"),
    title: v.string(),
    start: v.number(),
    end: v.number(),
    total: v.number(),
    origin: v.string(),
  },
  handler: async (ctx, a): Promise<{ url: string }> => {
    throw new Error("Ask the team in your rental conversation to add items. Only the rental owner can propose order changes.");
  },
});

/** Fulfil already-paid legacy sessions once, or refund when their rental/stock is closed. */
async function refundDuplicateCheckout(ctx:ActionCtx,session:Stripe.Checkout.Session){
 const client=stripe(), payment=await checkoutPaymentIntent(session,client), bookingId=session.metadata?.bookingId;
 if(session.metadata?.duplicateRefundFenceVersion!=="1"){
  if(bookingId && payment) await ctx.runMutation(internal.duplicateCheckoutRefunds.flagLegacyReview,{bookingId:bookingId as Id<"bookings">,sessionId:session.id,paymentIntentId:payment});
  throw Error("This older duplicate payment needs refund review.");
 }
 const amount=Number(session.metadata?.rentalPaidPence);
 if(!bookingId || session.payment_status!=="paid" || !payment || !Number.isSafeInteger(amount) || amount<0 ||
    !Number.isSafeInteger(session.amount_total) || amount>(session.amount_total??-1) || session.currency!=="gbp" ||
    !["payment","subscription"].includes(session.mode??"") || typeof session.livemode!=="boolean") throw Error("The duplicate checkout payment needs review.");
 if(amount===0)return;
 const intent=await client.paymentIntents.retrieve(payment);
 const sessionCustomer=typeof session.customer==="string"?session.customer:session.customer?.id;
 const intentCustomer=typeof intent.customer==="string"?intent.customer:intent.customer?.id;
 const expectedLive=/^(?:sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY??"");
 let sourceBookingMatches=intent.metadata?.bookingId===bookingId;
 if(session.mode==="subscription") {
  const invoiceId=typeof session.invoice==="string"?session.invoice:session.invoice?.id;
  if(!invoiceId || session.payment_intent)throw Error("The duplicate subscription payment needs invoice review.");
  const invoice:any=await client.invoices.retrieve(invoiceId);
  const invoiceCustomer=typeof invoice.customer==="string"?invoice.customer:invoice.customer?.id;
  sourceBookingMatches=invoice.id===invoiceId && invoice.status==="paid" && invoice.currency==="gbp" &&
   invoice.amount_paid===session.amount_total && invoiceCustomer===sessionCustomer &&
   invoice.parent?.subscription_details?.metadata?.bookingId===bookingId;
 }
 if(intent.id!==payment || intent.status!=="succeeded" || intent.currency!=="gbp" || intent.amount_received!==session.amount_total ||
    intent.livemode!==session.livemode || session.livemode!==expectedLive || !sessionCustomer || intentCustomer!==sessionCustomer ||
    !sourceBookingMatches) throw Error("The duplicate payment source needs review.");
 const enabled=process.env.DUPLICATE_CHECKOUT_REFUND_FENCE_ENABLED==="true";
 const identity={bookingId:bookingId as Id<"bookings">,sessionId:session.id,paymentIntentId:payment,amountPence:amount,customerId:sessionCustomer,livemode:session.livemode,sessionMode:session.mode as "payment"|"subscription"};
 const row:any=enabled ? await ctx.runMutation(internal.duplicateCheckoutRefunds.prepare,identity) : await ctx.runQuery(internal.duplicateCheckoutRefunds.find,{sessionId:session.id});
 if(!row){await ctx.runMutation(internal.duplicateCheckoutRefunds.flagLegacyReview,{bookingId:identity.bookingId,sessionId:session.id,paymentIntentId:payment});throw Error("The duplicate refund is disabled and needs review.");}
 if(row.bookingId!==identity.bookingId || row.paymentIntentId!==payment || row.amountPence!==amount || row.customerId!==sessionCustomer || row.livemode!==session.livemode || row.sessionMode!==session.mode)throw Error("The duplicate refund evidence changed.");
 const persist=async(receipt:any):Promise<void>=>{await ctx.runMutation(internal.duplicateCheckoutRefunds.saveReceipt,{id:row._id,paymentIntentId:receipt.paymentIntentId,amountPence:receipt.amountPence,attemptedAt:receipt.attemptedAt,status:receipt.status,...(receipt.stripeRefundId?{stripeRefundId:receipt.stripeRefundId}:{}),...(receipt.approvalRequestId?{approvalRequestId:receipt.approvalRequestId}:{}),...(receipt.approvalUrl?{approvalUrl:receipt.approvalUrl}:{})});};
 const result=await recoverApprovedRefund(client,row,{currency:"GBP",idempotencyKey:`dbc-duplicate-rental-checkout-${session.id}`,metadata:{duplicateCheckoutSession:session.id,bookingId,paymentIntentId:payment},now:Date.now(),maxRefunds:100,persist,readOnly:!enabled,beforeCreate:async()=>{for await(const _refund of client.refunds.list({payment_intent:payment,limit:100}))throw Error("This duplicate payment already has a refund and needs review.");}});
 await persist(result);
}

export const reconcileDuplicateCheckoutRefund = internalAction({
 args:{id:v.id("duplicate_checkout_refunds")},
 handler:async(ctx,{id}):Promise<void>=>{
  const row:any=await ctx.runMutation(internal.duplicateCheckoutRefunds.claimRecovery,{id});
  if(!row)return;
  try {
   const session=await stripe().checkout.sessions.retrieve(row.sessionId);
   if(session.id!==row.sessionId || session.metadata?.bookingId!==String(row.bookingId))throw Error("The duplicate checkout identity changed.");
   await verifiedCheckoutReceipt(stripe(),session);
   await refundDuplicateCheckout(ctx,session);
  } catch(error) { console.error("Duplicate checkout refund recovery needs another check",String(id),error); }
 },
});

async function fulfillLegacyAddon(ctx:any,session:Stripe.Checkout.Session){
 const m=session.metadata??{};
 if(session.mode!=="payment"||session.payment_status!=="paid"||session.currency!=="gbp"||!session.amount_total)throw Error("Legacy addition payment is not confirmed");
 const paid=await verifiedCheckoutReceipt(stripe(),session),paymentIntentId=paid.paymentIntentId;
 if(!paymentIntentId)throw Error("Legacy addition payment is not confirmed");
 const result=await ctx.runMutation(internal.bookings.attachAddon,{bookingId:m.addonBookingId as any,listingId:m.addonListingId as any,title:m.addonTitle??"Add-on",start:Number(m.addonStart),end:Number(m.addonEnd),total:session.amount_total/100,sessionId:session.id,paymentIntentId});
 if(result.closed){if(!result.id)throw Error("This older addition closure needs refund review.");await recoverLegacyAddonRefundReceipt(ctx,result.id);}
 return result;
}

async function recoverLegacyAddonRefundReceipt(ctx:any,id:any){
 const row=await ctx.runQuery(internal.bookings.legacyAddonRefundContext,{id});
 const receipt:RefundReceipt=row.legacyRefundReceipt;
 const persist=async(next:RefundReceipt)=>{await ctx.runMutation(internal.bookings.recordLegacyAddonRefund,{id,receipt:next});};
 const client=stripe();
 const session=await client.checkout.sessions.retrieve(row.sessionId);
 if(session.id!==row.sessionId||session.mode!=="payment"||session.payment_status!=="paid"||session.currency!=="gbp"||session.metadata?.addonBookingId!==String(row.bookingId)||session.metadata?.addonListingId!==String(row.listingId)||Number(session.metadata?.addonStart)!==row.start||Number(session.metadata?.addonEnd)!==row.end)throw Error("Legacy checkout evidence needs review.");
 const paid=await verifiedCheckoutReceipt(client,session);
 if(paid.paymentIntentId!==receipt.paymentIntentId||paid.amountTotalPence!==receipt.amountPence)throw Error("Legacy checkout payment does not match the refund.");
 const result=await recoverApprovedRefund(client,receipt,{currency:"GBP",idempotencyKey:`dbc-closed-legacy-addition-${row.sessionId}`,metadata:{legacyAdditionId:String(id),legacyAdditionSession:row.sessionId},now:Date.now(),maxRefunds:100,persist,beforeCreate:async()=>{for await(const _refund of client.refunds.list({payment_intent:receipt.paymentIntentId,limit:100}))throw Error("This payment already has a refund and needs review.");}});
 await persist(result);return result.status;
}

export const recoverLegacyAddonRefund=action({args:{token:v.string(),id:v.id("rental_additions")},handler:async(ctx,{token,id})=>{
 await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token,fn:"checkout.recoverLegacyAddonRefund"});
 return {status:await recoverLegacyAddonRefundReceipt(ctx,id)};
}});
export const reconcileLegacyAddonRefunds=internalAction({args:{},handler:async(ctx)=>{
 const rows=await ctx.runQuery(internal.bookings.dueLegacyAddonRefunds,{});
 for(const row of rows){if(!await ctx.runMutation(internal.bookings.claimLegacyAddonRefund,{id:row._id}))continue;try{await recoverLegacyAddonRefundReceipt(ctx,row._id);}catch{console.error("Legacy addition refund requires further review");}}
}});

async function ensurePrice(sb: Stripe, tier: { key: string; name: string; monthlyGbp: number }) {
  const lookup = `dbc_member_v5_${tier.key}`;
  const existing = await sb.prices.list({ lookup_keys: [lookup], active: true, limit: 1 });
  if (existing.data[0]?.unit_amount === pence(tier.monthlyGbp) && existing.data[0].currency === "gbp" && existing.data[0].recurring?.interval === "month") return existing.data[0].id;
  const product = await sb.products.create({ name: `Db Cinema ${tier.name} membership` });
  const price = await sb.prices.create({
    product: product.id,
    unit_amount: pence(tier.monthlyGbp),
    currency: "gbp",
    recurring: { interval: "month" },
    lookup_key: lookup,
  });
  return price.id;
}

function membershipCheckoutPending() {
  return new ConvexError({ code: "MEMBERSHIP_CHECKOUT_PENDING", message: "Stripe is still resolving this membership checkout. Please do not pay again." });
}

/** Recover only the standalone attempt belonging to this plan and Stripe customer. */
async function standaloneMembershipSession(ctx: ActionCtx, sb: Stripe, row: Doc<"membership_checkouts">, account: Doc<"accounts">, savedParams?: string) {
  if (row.state === "expired") return null;
  const params = savedParams ? JSON.parse(savedParams) as Stripe.Checkout.SessionCreateParams : undefined;
  const customerId = params?.customer ?? account.stripeCustomerId;
  if (!customerId || row.bookingId || row.accountId !== account._id || (params && (
    params.customer !== account.stripeCustomerId || params.mode !== "subscription" || params.metadata?.membershipCheckoutId !== String(row._id) ||
    params.metadata?.membershipTier !== row.tier || params.metadata?.membershipTerms !== row.termsVersion || params.metadata?.bookingId
  ))) throw Error("This payment setup does not match your membership checkout.");

  let sessionId = row.sessionId;
  const age = Date.now() - row.createdAt;
  // Stripe rejects a new Checkout Session when fewer than 30 minutes remain.
  // Past that point, recovery may look up the original Session but cannot recreate it.
  if (!sessionId && params && row.state !== "complete" && row.createdAt > 0 && Number.isFinite(age) && age >= 0 && age < 23 * 60 * 60_000 &&
    typeof params.expires_at === "number" && params.expires_at * 1000 - Date.now() >= 30 * 60_000 + 1000) {
    try {
      const created = await sb.checkout.sessions.create(params, { idempotencyKey: `dbc-member-checkout-${row._id}` });
      if (!created.id || created.metadata?.membershipCheckoutId !== String(row._id)) throw Error("This payment session does not match your membership checkout.");
      sessionId = created.id;
    } catch (error) {
      // The expiry limit can pass between the local check and Stripe processing it.
      if (!(error && typeof error === "object" && "type" in error && error.type === "StripeInvalidRequestError" &&
        "param" in error && error.param === "expires_at")) throw error;
    }
  }
  if (!sessionId) {
    // Outside the replay window, look up the old attempt without issuing a new Stripe request.
    const listed = await sb.checkout.sessions.list({
      customer: customerId, created: { gte: Math.floor(row.createdAt / 1000), lte: Math.ceil(row.expiresAt / 1000) }, limit: 100,
    });
    const matches = listed.data.filter(session => session.metadata?.membershipCheckoutId === String(row._id));
    if (listed.has_more || matches.length > 1 || (!matches.length && row.expiresAt > Date.now())) throw membershipCheckoutPending();
    if (!matches.length) {
      await ctx.runMutation(internal.membershipBenefits.closeStandaloneCheckout, { id: row._id });
      return null;
    }
    sessionId = matches[0].id;
  }
  const session = await sb.checkout.sessions.retrieve(sessionId);
  if (session.id !== sessionId || session.mode !== "subscription" || (session.currency && session.currency !== "gbp") ||
    (typeof session.customer === "string" ? session.customer : session.customer?.id) !== customerId ||
    session.metadata?.membershipCheckoutId !== String(row._id) || session.metadata.membershipTier !== row.tier ||
    session.metadata.membershipTerms !== row.termsVersion || session.metadata.bookingId) {
    throw Error("This payment session does not match your membership checkout.");
  }
  const acceptedTrial = row.intro === "trial" && session.payment_status === "no_payment_required" && session.amount_total === 0;
  if (session.status === "expired" && !session.subscription && (session.payment_status === "unpaid" || acceptedTrial)) {
    await ctx.runMutation(internal.membershipBenefits.closeStandaloneCheckout, { id: row._id, sessionId: row.sessionId });
    return null;
  }
  if (!row.sessionId) await ctx.runMutation(internal.membershipBenefits.bindCheckout, { id: row._id, sessionId });
  return session;
}

/** Subscribe to a membership tier (Stripe Billing). */
export const startMembership = action({
  args: { token: v.string(), tier: v.string(), origin: v.string(), intro: v.optional(v.union(v.literal("trial"), v.literal("credit"), v.literal("none"))), termsVersion: v.optional(v.string()), requestId: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ url: string }> => {
    if (process.env.RENTAL_CHECKOUT_ENABLED !== "true") throw new ConvexError({code:"CHECKOUT_PAUSED",message:"Checkout is temporarily paused. Please check back soon."});
    const acct = await ctx.runQuery(internal.accounts._byToken, { token: a.token });
    if (!acct) throw new Error("Please sign in to subscribe.");
    const tier = tierByKey(a.tier);
    if (!tier) throw new Error("Unknown plan.");
    if (a.termsVersion !== MEMBERSHIP_TERMS_VERSION) throw Error("Accept the membership terms before subscribing.");
    const base = checkoutOrigin(a.origin);
    const requestId = a.requestId ?? crypto.randomUUID();
    const reserve = () => ctx.runMutation(internal.membershipBenefits.reserveCheckout, {
      accountId: acct._id, tier: tier.key, intro: a.intro ?? "none", requestId, termsVersion: a.termsVersion!, standaloneCheckout: true,
    });
    const sb = stripe();
    let reservation = await reserve();
    let session: Stripe.Checkout.Session | null = null;
    for (let recovered = 0; reservation.sessionId || reservation.sessionParams || !reservation.standaloneCheckout || reservation.expiresAt <= Date.now(); recovered++) {
      if (recovered >= 3) throw membershipCheckoutPending();
      session = await standaloneMembershipSession(ctx, sb, reservation, acct, reservation.sessionParams);
      if (session) break;
      if (reservation.requestId === requestId) throw new ConvexError({ code: "MEMBERSHIP_CHECKOUT_EXPIRED", message: "This checkout expired. Choose your plan again to start a new one." });
      reservation = await reserve();
    }
    if (!session) {
      const customerId = await ensureCheckoutCustomer(sb, acct, (customerId,expectedCustomerId)=>
        ctx.runMutation(internal.accounts._bindCheckoutCustomer,{accountId:acct._id,customerId,expectedCustomerId}));
      const priceId = await ensurePrice(sb, tier);
      const metadata = { membershipTier: tier.key, accountEmail: acct.email, membershipCheckoutId: String(reservation._id), membershipTerms: MEMBERSHIP_TERMS_VERSION };
      const sessionParams: Stripe.Checkout.SessionCreateParams = {
        adaptive_pricing: {enabled:false},
        mode: "subscription", line_items: [{ price: priceId, quantity: 1 }], customer: customerId,
        expires_at: Math.floor(reservation.expiresAt / 1000),
        success_url: `${base}/checkout/success?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${base}/membership`,
        metadata, subscription_data: { metadata, ...(reservation.intro === "trial" ? { trial_period_days: 7, trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } } } : {}) },
        payment_method_collection: "always",
      };
      const saved = await ctx.runMutation(internal.membershipBenefits.saveStandaloneSessionParams, { id: reservation._id, sessionParams: JSON.stringify(sessionParams) });
      session = await standaloneMembershipSession(ctx, sb, reservation, { ...acct, stripeCustomerId: customerId }, saved);
    }
    if (session && (reservation.tier !== tier.key || reservation.intro !== (a.intro ?? "none") || reservation.termsVersion !== a.termsVersion))
      throw Error("Your previous plan is still linked to this checkout. Finish it or check your membership settings before choosing a different plan.");
    const acceptedTrial = reservation.intro === "trial" && session?.payment_status === "no_payment_required" && session.amount_total === 0;
    if (session?.status === "complete" && session.subscription && (session.payment_status === "paid" || acceptedTrial))
      return { url: `${base}/checkout/success?session_id=${encodeURIComponent(session.id)}` };
    if (session?.status === "open" && !session.subscription && (session.payment_status === "unpaid" || acceptedTrial) && session.url && reservation.state !== "complete")
      return { url: session.url };
    throw membershipCheckoutPending();
  },
});

function checkoutOrigin(origin: string) {
  const configured = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
  const requested = new URL(origin).origin;
  if (requested !== configured && !(/^(sk|rk|rkcs)_test_/.test(process.env.STRIPE_SECRET_KEY??"") && /^https?:\/\/localhost(?::\d+)?$/.test(requested))) throw Error("Invalid checkout origin.");
  return requested;
}

export async function syncStripeMembership(ctx: any, sub: Stripe.Subscription, checkoutId?: string, expected?: {accountId: string; customerId: string; subscriptionId: string; membershipSnapshot: string; adminRefreshToken?: string}) {
  const tier = tierKeyFromSub(sub);
  const email = sub.metadata.accountEmail;
  if (!tier || !email) return;
  const acct: any = await ctx.runQuery(internal.accounts._byEmail, { email });
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  // Shared Stripe accounts deliver events for other projects/deployments too.
  if (!acct) return;
  if (acct.stripeCustomerId !== customerId) throw Error("Stripe membership customer does not match the account.");
  if (expected && (String(acct._id) !== expected.accountId || customerId !== expected.customerId || sub.id !== expected.subscriptionId)) throw Error("The Stripe subscription does not match this account.");
  let paidThrough: number | undefined;
  const latestId=typeof sub.latest_invoice === "string" ? sub.latest_invoice : sub.latest_invoice?.id;
  if(sub.status === "active" && latestId){
    const invoice=await stripe().invoices.retrieve(latestId);
    if(invoice.status === "paid" && wasInvoiceCollectedByStripe(invoice) && invoice.amount_paid > 0){
      const recurring:Stripe.InvoiceLineItem[]=[];
      for await(const line of stripe().invoices.listLineItems(invoice.id,{limit:100})) if(line.parent?.type === "subscription_item_details" && !line.parent.subscription_item_details?.proration && line.amount>0 && sub.items.data.some(i=>i.id===line.parent?.subscription_item_details?.subscription_item))recurring.push(line);
      if(recurring.length)paidThrough=Math.max(...recurring.map(l=>l.period.end))*1000;
    }
  }
  await ctx.runMutation(internal.membershipBenefits.syncSubscription, {
    accountId: acct._id, subscriptionId: sub.id, tier, status: sub.status, subscriptionCreatedAt: sub.created * 1000,
    trialEnd: sub.trial_end ? sub.trial_end * 1000 : undefined, cancelAtPeriodEnd: sub.cancel_at_period_end, paidThrough,
    ...(expected ? { expectedCustomerId: expected.customerId, expectedSubscriptionId: expected.subscriptionId, expectedMembershipSnapshot: expected.membershipSnapshot } : {}),
    ...(expected?.adminRefreshToken ? { adminRefreshToken: expected.adminRefreshToken } : {}),
    ...(checkoutId && ["active","trialing"].includes(sub.status) ? { checkoutId } : {}),
  });
  return acct;
}

export async function grantStripeMembershipInvoice(ctx: any, invoice: Stripe.Invoice, sub: Stripe.Subscription, adminRetryToken?: string, fullRefundRecovery?: {id:any;token:string}, preRefundedMembershipPence?: number) {
  const acct: any = await ctx.runQuery(internal.accounts._byEmail, { email: sub.metadata.accountEmail ?? "" });
  if (!acct || acct.stripeSubscriptionId !== sub.id) return;
  const subscriptionCustomerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  if (!subscriptionCustomerId || acct.stripeCustomerId !== subscriptionCustomerId) throw Error("Stripe membership customer does not match the account.");
  if (process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 === "enabled") {
    if (invoice.status !== "paid" || !wasInvoiceCollectedByStripe(invoice) || invoice.amount_paid <= 0 || !["subscription_create", "subscription_cycle"].includes(invoice.billing_reason ?? "")) return;
    const reviewArgs = { accountId: acct._id, subscriptionId: sub.id, invoiceId: invoice.id };
    if (!adminRetryToken && !fullRefundRecovery && !await ctx.runQuery(internal.membershipInvoiceReviews.mayProcess, reviewArgs)) return;
    const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
    if (!customerId || acct.stripeCustomerId !== customerId) throw Error("Stripe membership customer does not match the account.");
    const existing = await ctx.runQuery(internal.accountAdmin.membershipInvoiceReceipt, { ...reviewArgs, customerId });
    if (existing) {
      try { if (!existing.historicalPriceId) throw Error("Historical invoice price requires review."); await reconcileMembershipCreditNotes(ctx, invoice, sub, existing.historicalPriceId); await ctx.runMutation(internal.membershipInvoiceReviews.resolve, reviewArgs); }
      catch (error) { console.error("Membership invoice reconciliation requires review", invoice.id, error); await ctx.runMutation(internal.membershipInvoiceReviews.record, { ...reviewArgs, reason: "processing_error" }); }
      return;
    }
    let reason: string | undefined;
    try {
      let snapshots: MembershipPriceSnapshot[] = [];
      try { const parsed = JSON.parse(process.env.MEMBERSHIP_INVOICE_PRICE_SNAPSHOTS ?? "[]"); if (Array.isArray(parsed) && parsed.length <= 100) snapshots = parsed; } catch {}
      if (!snapshots.length) reason = "snapshot_not_configured";
      else {
        const client = stripe();
        const stripeAccount = await client.accounts.retrieve(null);
        const lines: Stripe.InvoiceLineItem[] = [];
        for await (const line of client.invoices.listLineItems(invoice.id, { limit: 100 })) { lines.push(line); if (lines.length > 100) break; }
        if (lines.length > 100) reason = "too_many_lines";
        else {
          const result = resolveMembershipInvoiceSnapshot(invoice, lines, sub.id, customerId, stripeAccount.id, snapshots);
          if (result.state === "not_applicable") return;
          if (result.state === "review") reason = result.reason;
          else {
            const noteRefundedPence = await membershipCreditNotesRefunded(invoice, sub, result.snapshot.priceId);
            const initialRefundedPence = fullRefundRecovery ? result.paidMembershipPence : noteRefundedPence;
            await ctx.runMutation(internal.membershipBenefits.grantPaidInvoice, { ...reviewArgs, paidMembershipPence: result.paidMembershipPence, periodEnd: result.periodEnd, historicalBonusPercent: result.snapshot.bonusPercent, historicalPriceId: result.snapshot.priceId, historicalTermsVersion: result.snapshot.termsVersion, initialRefundedPence, ...(fullRefundRecovery ? {refundJobId:fullRefundRecovery.id,refundLeaseToken:fullRefundRecovery.token} : {}), ...(adminRetryToken ? { adminRetryToken } : {}), ...(invoice.billing_reason === "subscription_create" && sub.metadata.membershipCheckoutId ? { checkoutId: sub.metadata.membershipCheckoutId } : {}) });
            await ctx.runMutation(internal.membershipInvoiceReviews.resolve, reviewArgs);
            return;
          }
        }
      }
    } catch (error) { console.error("Membership invoice requires review", invoice.id, error); reason = "processing_error"; }
    await ctx.runMutation(internal.membershipInvoiceReviews.record, { ...reviewArgs, reason });
    return;
  }
  const lines: Stripe.InvoiceLineItem[] = [];
  for await (const line of stripe().invoices.listLineItems(invoice.id, { limit: 100 })) lines.push(line);
  const grant = paidRecurringMembership(invoice, lines, sub);
  if (grant) {
    const alreadyRefundedPence = preRefundedMembershipPence ?? await membershipCreditNotesRefunded(invoice, sub);
    await ctx.runMutation(internal.membershipBenefits.grantPaidInvoice, { accountId: acct._id, subscriptionId: sub.id, invoiceId: invoice.id, ...(invoice.billing_reason === "subscription_create" && sub.metadata.membershipCheckoutId ? {checkoutId:sub.metadata.membershipCheckoutId as any} : {}), ...(alreadyRefundedPence > 0 ? {initialRefundedPence:alreadyRefundedPence} : {}), ...grant });
  }
}

async function reconcileMembershipCreditNotes(ctx:any, invoice:Stripe.Invoice, sub:Stripe.Subscription, historicalPriceId?:string) {
  const refunded = await membershipCreditNotesRefunded(invoice, sub, historicalPriceId);
  if(refunded>0)await ctx.runMutation(internal.membershipBenefits.revokeRefundedInvoice,{invoiceId:invoice.id,membershipRefundedPence:refunded});
}

async function membershipCreditNotesRefunded(invoice:Stripe.Invoice, sub:Stripe.Subscription, historicalPriceId?:string) {
  const lines:Stripe.InvoiceLineItem[]=[];
  for await (const line of stripe().invoices.listLineItems(invoice.id,{limit:100})) { lines.push(line); if(lines.length>100)throw Error("Invoice lines require review."); }
  const memberItems=new Set(sub.items.data.map(i=>i.id));
  const memberLines=new Set(lines.filter(l=>{
    const details=l.parent?.subscription_item_details;
    if(l.parent?.type!=="subscription_item_details"||details?.proration)return false;
    if(!historicalPriceId)return memberItems.has(details?.subscription_item??"");
    const price=l.pricing?.price_details?.price;
    return details?.subscription===sub.id&&(typeof price==="string"?price:price?.id)===historicalPriceId&&l.amount>0;
  }).map(l=>l.id));
  if(historicalPriceId&&memberLines.size!==1)throw Error("Historical membership invoice line requires review.");
  let refunded=0;
  let noteCount=0;
  for await (const note of stripe().creditNotes.list({invoice:invoice.id,limit:100})) {
    if(++noteCount>100)throw Error("Credit notes require review.");
    if(note.status!=="issued")continue;
    let lineCount=0;
    for await (const line of stripe().creditNotes.listLineItems(note.id,{limit:100})) {if(++lineCount>100)throw Error("Credit note lines require review.");if(line.invoice_line_item&&memberLines.has(line.invoice_line_item)){if(!Number.isSafeInteger(line.amount)||line.amount<0)throw Error("Credit note amount requires review.");refunded+=line.amount;if(!Number.isSafeInteger(refunded))throw Error("Credit note total requires review.");}}
  }
  return refunded;
}

export async function reconcileFullyRefundedMembership(ctx:any, refund:Stripe.Refund, job?:{id:any,token:string,accountId:any,subscriptionId:string,invoiceId:string}) {
  if(refund.metadata?.dbc_deposit_return_booking||refund.metadata?.rentalRefundId)return;
  if(refund.status!=="succeeded"||!refund.payment_intent){if(job)throw Error("Membership refund is no longer confirmed.");return;}
  const pi=await stripe().paymentIntents.retrieve(typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent.id);
  let refunded=0, refundCount=0;for await(const r of stripe().refunds.list({payment_intent:pi.id,limit:100})){if(++refundCount>100)throw Error("Membership refund history requires review.");if(r.status==="succeeded"){if(!Number.isSafeInteger(r.amount)||r.amount<0||r.currency!==pi.currency)throw Error("Membership refund amount requires review.");refunded+=r.amount;if(!Number.isSafeInteger(refunded))throw Error("Membership refund total requires review.");}}
  if(refunded<pi.amount_received&&process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1!=="enabled"){if(job)throw Error("Membership refund is no longer fully allocated.");return;}
  const payments=await stripe().invoicePayments.list({payment:{type:"payment_intent",payment_intent:pi.id},status:"paid",limit:100});
  if(process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 === "enabled") {
    if(!payments.has_more&&!payments.data.length){if(job)throw Error("Membership refund invoice no longer found.");return;}
    if(payments.has_more||payments.data.length!==1)throw Error("Membership refund allocation requires review.");
    const payment=payments.data[0], id=typeof payment.invoice==="string"?payment.invoice:payment.invoice.id;
    const invoice=await stripe().invoices.retrieve(id);
    const parent=invoice.parent?.subscription_details?.subscription,subId=typeof parent==="string"?parent:parent?.id;
    if(!subId){if(job)throw Error("Membership refund subscription no longer found.");return;}
    if(pi.currency!=="gbp"||!Number.isSafeInteger(pi.amount_received)||pi.amount_received<=0||refunded>pi.amount_received||invoice.status!=="paid"||invoice.currency!==pi.currency||invoice.amount_paid!==pi.amount_received||payment.amount_paid!==pi.amount_received)throw Error("Membership invoice payment allocation requires review.");
    const sub=await stripe().subscriptions.retrieve(subId),account:any=await ctx.runQuery(internal.accounts._byEmail,{email:sub.metadata.accountEmail??""});
    if(!account||account.stripeSubscriptionId!==sub.id){if(job)throw Error("Membership refund account no longer matched.");return;}
    if(job&&(job.accountId!==account._id||job.subscriptionId!==sub.id||job.invoiceId!==id))throw Error("Membership refund ownership changed.");
    const customerId=typeof sub.customer==="string"?sub.customer:sub.customer.id,invoiceCustomerId=typeof invoice.customer==="string"?invoice.customer:invoice.customer?.id,piCustomerId=typeof pi.customer==="string"?pi.customer:pi.customer?.id;
    if(account.stripeCustomerId!==customerId||invoiceCustomerId!==customerId||piCustomerId!==customerId)throw Error("Membership refund customer requires review.");
    if(refunded<pi.amount_received){
      if(!refund.id)throw Error("Membership refund identity requires review.");
      await ctx.runMutation((internal as any).membershipRefundJobs.flagUnallocated,{refundId:refund.id,accountId:account._id,subscriptionId:sub.id,invoiceId:id});
      return {waiting:true};
    }
    const receipt=await ctx.runQuery(internal.accountAdmin.membershipInvoiceReceipt,{accountId:account._id,customerId,subscriptionId:sub.id,invoiceId:id});
    if(!receipt){
      if(["subscription_create","subscription_cycle"].includes(invoice.billing_reason??"")){
        if(!refund.id)throw Error("Membership refund receipt requires review.");
        if(!job)await ctx.runMutation((internal as any).membershipRefundJobs.enqueue,{refundId:refund.id,accountId:account._id,subscriptionId:sub.id,invoiceId:id});
        else {
          await grantStripeMembershipInvoice(ctx,invoice,sub,undefined,{id:job.id,token:job.token});
          const recovered=await ctx.runQuery(internal.accountAdmin.membershipInvoiceReceipt,{accountId:account._id,customerId,subscriptionId:sub.id,invoiceId:id});
          if(recovered && recovered.membershipRefundedPence===recovered.paidMembershipPence)return;
        }
      }
      return {waiting:true};
    }
    await ctx.runMutation(internal.membershipBenefits.revokeRefundedInvoice,{invoiceId:id,membershipRefundedPence:receipt.paidMembershipPence,...(job?{refundJobId:job.id,leaseToken:job.token}:{})});
    return;
  }
  for(const p of payments.data){const id=typeof p.invoice==="string"?p.invoice:p.invoice.id;const invoice=await stripe().invoices.retrieve(id);const parent=invoice.parent?.subscription_details?.subscription;const subId=typeof parent==="string"?parent:parent?.id;if(!subId)continue;const sub=await stripe().subscriptions.retrieve(subId);const lines:Stripe.InvoiceLineItem[]=[];for await(const line of stripe().invoices.listLineItems(id,{limit:100}))lines.push(line);const grant=paidRecurringMembership(invoice,lines,sub);if(grant){const account:any=await ctx.runQuery(internal.accounts._byEmail,{email:sub.metadata.accountEmail??""});if(account&&!account.stripeSubscriptionId)await syncStripeMembership(ctx,sub,sub.metadata.membershipCheckoutId);await grantStripeMembershipInvoice(ctx,invoice,sub,undefined,undefined,grant.paidMembershipPence);}}
}

export const retryMembershipRefund=internalAction({
  args:{jobId:v.id("membership_refund_jobs")},
  handler:async(ctx,{jobId})=>{
    const refs=internal as any,token=crypto.randomUUID(),job=await ctx.runMutation(refs.membershipRefundJobs.claim,{id:jobId,token});
    if(!job)return;
    let done=false;
    try { const result=await reconcileFullyRefundedMembership(ctx,await stripe().refunds.retrieve(job.refundId),{...job,id:jobId,token});done=!result?.waiting; }
    catch(error){console.error("Membership refund retry deferred",job.refundId,error);}
    finally {await ctx.runMutation(refs.membershipRefundJobs.finish,{id:jobId,token,done});}
  },
});

async function fulfillMembership(ctx: any, session: Stripe.Checkout.Session) {
  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!session.metadata?.membershipTier || session.status !== "complete") return;
  if (!session.metadata.bookingId && !checkoutCompleted(session)) return;
  if (!subId) throw Error("Completed membership checkout has no subscription.");
  const sub = await stripe().subscriptions.retrieve(subId);
  if (!await syncStripeMembership(ctx, sub, session.metadata.membershipCheckoutId)) throw Error("Membership account or plan could not be matched.");
  const invoiceId = typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  if (invoiceId) await grantStripeMembershipInvoice(ctx, await stripe().invoices.retrieve(invoiceId), sub);
}

export async function fulfillMembershipForBooking(ctx: any, session: Stripe.Checkout.Session) {
  try {
    await fulfillMembership(ctx, session);
  } catch (error) {
    if (process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 !== "enabled" || !session.metadata?.bookingId) throw error;
    await ctx.scheduler.runAfter(60_000, internal.checkout.retryMembershipCheckout, { sessionId: session.id, bookingId: session.metadata.bookingId, attempt: 0 });
    console.error("Membership processing deferred; rental confirmation remains independently gated", session.id, error);
  }
}

export const retryMembershipCheckout = internalAction({
  args: { sessionId: v.string(), bookingId: v.id("bookings"), attempt: v.number() },
  handler: async (ctx, { sessionId, bookingId, attempt }) => {
    if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt > 3) throw Error("Invalid retry attempt.");
    try {
      const session = await stripe().checkout.sessions.retrieve(sessionId);
      if (session.id !== sessionId || session.metadata?.bookingId !== String(bookingId) || !session.metadata?.membershipTier || session.status !== "complete") throw Error("Membership checkout no longer matches this booking.");
      await fulfillMembership(ctx, session);
    } catch (error) {
      console.error("Membership checkout retry failed", sessionId, error);
      if (attempt < 3) await ctx.scheduler.runAfter(2 ** attempt * 5 * 60_000, internal.checkout.retryMembershipCheckout, { sessionId, bookingId, attempt: attempt + 1 });
      else await ctx.runMutation(internal.membershipInvoiceReviews.recordCheckoutFailure, { bookingId, sessionId });
    }
  },
});

/** Open the Stripe billing portal to manage/cancel the membership. */
export const billingPortal = action({
  args: { token: v.string(), origin: v.string() },
  handler: async (ctx, a): Promise<{ url: string }> => {
    const target:{accountId:string;customerId:string;subscriptionId:string|null}|null=await ctx.runQuery(internal.accounts._billingPortalTarget,{token:a.token});
    if (!target) throw new Error("Billing account unavailable.");
    const client=stripe(),customer=await client.customers.retrieve(target.customerId);
    if(customer.id!==target.customerId||customer.deleted||customer.metadata?.dbcAccountId&&customer.metadata.dbcAccountId!==String(target.accountId))throw Error("Billing account needs review.");
    if(target.subscriptionId){const subscription=await client.subscriptions.retrieve(target.subscriptionId);const owner=typeof subscription.customer==="string"?subscription.customer:subscription.customer?.id;if(subscription.id!==target.subscriptionId||owner!==target.customerId)throw Error("Billing subscription needs review.");}
    const assertCurrent=async()=>{const current:{accountId:string;customerId:string;subscriptionId:string|null}|null=await ctx.runQuery(internal.accounts._billingPortalTarget,{token:a.token});if(!current||String(current.accountId)!==String(target.accountId)||current.customerId!==target.customerId||current.subscriptionId!==target.subscriptionId)throw Error("Billing account changed. Try again.");};
    await assertCurrent();
    const ps = await client.billingPortal.sessions.create({
      customer: target.customerId,
      return_url: `${checkoutOrigin(a.origin)}/account`,
    });
    await assertCurrent();
    const url=new URL(ps.url);if(url.protocol!=="https:"||url.username||url.password)throw Error("Billing link unavailable.");
    return { url: url.toString() };
  },
});

export const adminBillingPortal = action({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, args): Promise<{ url: string }> => {
    const target: { customerId: string } = await ctx.runMutation(
      internal.accountAdmin.billingCustomerPortalTarget, args,
    );
    const client = stripe();
    const customer = await client.customers.retrieve(target.customerId);
    if (customer.id !== target.customerId || customer.deleted || customer.metadata?.dbcAccountId && customer.metadata.dbcAccountId !== String(args.accountId))
      throw Error("The Stripe customer does not match this account. Review the billing link before proceeding.");
    const assertCurrentTarget = async () => {
      const current: { customerId: string } = await ctx.runMutation(internal.accountAdmin.billingCustomerPortalTarget, args);
      if (current.customerId !== target.customerId)
        throw Error("The billing link changed while opening Stripe. Review the account and try again.");
    };
    await assertCurrentTarget();
    if (!process.env.APP_URL) throw Error("APP_URL is not configured for the Stripe billing portal.");
    const appUrl = new URL(process.env.APP_URL);
    if (appUrl.protocol !== "https:") throw Error("APP_URL must use HTTPS for the Stripe billing portal.");
    const origin = appUrl.origin;
    const session = await client.billingPortal.sessions.create({ customer: target.customerId, return_url: `${origin}/admin` });
    await assertCurrentTarget();
    const url = new URL(session.url);
    if (url.protocol !== "https:" || url.username || url.password) throw Error("Stripe returned an invalid billing link.");
    return { url: url.toString() };
  },
});

export const adminRefreshMembership = action({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, args): Promise<{status: string}> => {
    const target: {customerId: string; subscriptionId: string; membershipSnapshot: string} = await ctx.runMutation(internal.accountAdmin.billingPortalTarget, { ...args, purpose: "membership_refresh" });
    const sub = await stripe().subscriptions.retrieve(target.subscriptionId);
    const account = await syncStripeMembership(ctx, sub, undefined, {accountId: String(args.accountId), ...target, adminRefreshToken: args.token});
    if (!account) throw Error("Stripe membership details are incomplete. Review the subscription in Stripe.");
    return {status: sub.status};
  },
});

export const adminInspectMembershipInvoice = action({
  args:{token:v.string(),accountId:v.id("accounts"),invoiceId:v.optional(v.string()),selection:v.optional(v.union(v.literal("latest"),v.literal("paid"))),inspectTier:v.optional(v.boolean())},
  handler:async(ctx,args):Promise<{invoice:null|{id:string;status:string|null;amountPaidPence:number;currency:string;createdAt:number;billingReason:string|null};receipt:null|{creditPence:number;bonusPence:number;revokedPence:number;paidMembershipPence:number;createdAt:number;hasHistoricalPrice:boolean};tierCheck?:{state:string;tier?:string;earnedCreditPence?:number;reason?:string}} >=>{
    const target:{customerId:string;subscriptionId:string}=await ctx.runMutation(internal.accountAdmin.billingPortalTarget,{token:args.token,accountId:args.accountId,purpose:"membership_read"});
    const client=stripe(),sub=await client.subscriptions.retrieve(target.subscriptionId);
    const customerId=typeof sub.customer==="string"?sub.customer:sub.customer?.id;
    if(sub.id!==target.subscriptionId||customerId!==target.customerId)throw Error("The Stripe subscription does not match this account.");
    let invoiceId:string|undefined;
    if(args.invoiceId){
      if(!/^in_[A-Za-z0-9]+$/.test(args.invoiceId))throw Error("Invalid membership invoice reference.");
      invoiceId=args.invoiceId;
    }else if(args.selection==="paid"){
      const recent=await client.invoices.list({subscription:target.subscriptionId,status:"paid",limit:100});
      invoiceId=recent.data.find(item=>item.status==="paid"&&Number.isSafeInteger(item.amount_paid)&&item.amount_paid>0)?.id;
      if(!invoiceId&&recent.has_more)throw Error("More invoice history needs review in Stripe before a paid invoice can be identified.");
    }else invoiceId=typeof sub.latest_invoice==="string"?sub.latest_invoice:sub.latest_invoice?.id;
    let invoice:null|{id:string;status:string|null;amountPaidPence:number;currency:string;createdAt:number;billingReason:string|null}=null;
    let receipt:null|{creditPence:number;bonusPence:number;revokedPence:number;paidMembershipPence:number;createdAt:number;hasHistoricalPrice:boolean}=null;
    let tierCheck:{state:string;tier?:string;earnedCreditPence?:number;reason?:string}|undefined;
    if(invoiceId){
      const current=await client.invoices.retrieve(invoiceId);
      const invoiceCustomer=typeof current.customer==="string"?current.customer:current.customer?.id;
      const parent=current.parent?.subscription_details?.subscription;
      const invoiceSubscription=typeof parent==="string"?parent:parent?.id;
      if(current.id!==invoiceId||invoiceCustomer!==target.customerId||invoiceSubscription!==target.subscriptionId||current.currency!=="gbp"||!Number.isSafeInteger(current.amount_paid)||current.amount_paid<0||!Number.isSafeInteger(current.created))throw Error("The Stripe invoice does not match this subscription. Review it in Stripe.");
      if(args.selection==="paid"&&(current.status!=="paid"||current.amount_paid<=0))throw Error("The selected paid invoice changed. Check again.");
      invoice={id:current.id,status:current.status,amountPaidPence:current.amount_paid,currency:current.currency,createdAt:current.created*1000,billingReason:current.billing_reason??null};
      const savedReceipt=await ctx.runQuery(internal.accountAdmin.membershipInvoiceReceipt,{accountId:args.accountId,customerId:target.customerId,subscriptionId:target.subscriptionId,invoiceId});
      receipt=savedReceipt?{creditPence:savedReceipt.creditPence,bonusPence:savedReceipt.bonusPence,revokedPence:savedReceipt.revokedPence,paidMembershipPence:savedReceipt.paidMembershipPence,createdAt:savedReceipt.createdAt,hasHistoricalPrice:typeof savedReceipt.historicalPriceId==="string"}:null;
      if(args.inspectTier){
        let snapshots:MembershipPriceSnapshot[]=[];
        try {const parsed=JSON.parse(process.env.MEMBERSHIP_INVOICE_PRICE_SNAPSHOTS ?? "[]");if(Array.isArray(parsed)&&parsed.length<=100)snapshots=parsed;} catch {}
        if(!snapshots.length) tierCheck={state:"review",reason:"snapshot_not_configured"};
        else {
          const connectedAccount=await client.accounts.retrieve(null);
          const lines:Stripe.InvoiceLineItem[]=[];
          for await(const line of client.invoices.listLineItems(invoiceId,{limit:100})){lines.push(line);if(lines.length>100)break;}
          if(lines.length>100) tierCheck={state:"review",reason:"too_many_lines"};
          else {const result=resolveMembershipInvoiceSnapshot(current,lines,target.subscriptionId,target.customerId,connectedAccount.id,snapshots);tierCheck=result.state==="ready"?{state:"ready",tier:result.snapshot.tier,earnedCreditPence:result.earnedCreditPence}:result;}
        }
      }
    }
    const latest:{customerId:string;subscriptionId:string}=await ctx.runMutation(internal.accountAdmin.billingPortalTarget,{token:args.token,accountId:args.accountId,purpose:"membership_read"});
    if(latest.customerId!==target.customerId||latest.subscriptionId!==target.subscriptionId)throw Error("The billing link changed while checking. Review the account and try again.");
    return {invoice,receipt,...(tierCheck?{tierCheck}:{})};
  },
});

export const adminRetryMembershipInvoice = action({
  args: { token: v.string(), accountId: v.id("accounts"), invoiceId: v.string() },
  handler: async (ctx, args): Promise<{ state: "review" | "resolved" }> => {
    if (process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 !== "enabled") throw Error("Historical invoice recovery is not enabled.");
    const target: { customerId: string; subscriptionId: string } = await ctx.runMutation(internal.accountAdmin.billingPortalTarget, { token: args.token, accountId: args.accountId, purpose: "portal" });
    await ctx.runMutation(api.membershipInvoiceReviews.adminReserveRetry, { ...args, subscriptionId: target.subscriptionId });
    const client = stripe();
    const [invoice, sub] = await Promise.all([client.invoices.retrieve(args.invoiceId), client.subscriptions.retrieve(target.subscriptionId)]);
    const invoiceCustomer = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
    const parent = invoice.parent?.subscription_details?.subscription;
    const invoiceSubscription = typeof parent === "string" ? parent : parent?.id;
    const subCustomer = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
    if (invoiceCustomer !== target.customerId || subCustomer !== target.customerId || invoiceSubscription !== target.subscriptionId) throw Error("The invoice does not match this account.");
    const latest: { customerId: string; subscriptionId: string } = await ctx.runMutation(internal.accountAdmin.billingPortalTarget, { token: args.token, accountId: args.accountId, purpose: "portal" });
    if (latest.customerId !== target.customerId || latest.subscriptionId !== target.subscriptionId) throw Error("The billing link changed while checking.");
    await grantStripeMembershipInvoice(ctx, invoice, sub, args.token);
    return await ctx.runQuery(internal.membershipInvoiceReviews.byInvoice, { accountId: args.accountId, invoiceId: args.invoiceId });
  },
});

type ReturnSelection = { token?: string; bookingId: any; damageKept?: number; depositKept?: number; claimBasis?: "loss" | "severe_cosmetic_damage"; expectedSnapshot?: string; damageNote?: string; claimItemKey?: string; claimEvidenceIds?: any[]; actualReturnedAt?: number; returnTimeEstimate?: { source: "scheduled_return"; scheduledAt: number }; chargeLate: boolean; lateWaiverReason?: string; lateClaimReason?: string; inspection?: InspectionInput[]; sendReviewRequest?: boolean };
async function assertCapturedHoldPhotos(ctx: any, args: ReturnSelection, inspected: any[] | undefined) {
  if (!args.claimItemKey || !inspected?.some(item => item.key === args.claimItemKey && item.condition !== "good"))
    throw Error("Select the affected item before retaining part of an earlier card hold.");
  const ids = args.claimEvidenceIds ?? [];
  if (!ids.length || ids.length > 5 || new Set(ids.map(String)).size !== ids.length)
    throw Error("Select one to five supporting photos from this rental chat.");
  const available: any[] = await ctx.runQuery(api.securityChargeState.evidenceOptions, { token: args.token ?? "", bookingId: args.bookingId });
  const photos = ids.map(id => available.find(file => String(file.id) === String(id)));
  if (photos.some(file => !file || !isChatImageType(file.contentType)))
    throw Error("Select published JPEG, PNG or WebP photos from this rental chat.");
  if (photos.reduce((total, file) => total + file.size, 0) > 12 * 1024 * 1024)
    throw Error("Keep supporting photos under 12 MB in total.");
}
async function validateReturnSelection(ctx: any, b: any, args: ReturnSelection, readingIssuedStatement = false) {
  if (args.expectedSnapshot && (b.returnDecision?.expectedSnapshot ? args.expectedSnapshot !== b.returnDecision.expectedSnapshot : !b.returnDecision && args.expectedSnapshot !== b.controlsSnapshot)) throw new ConvexError({code:"RETURN_REVIEW_STALE",message:"The rental changed after review. Refresh and review the deposit decision again."});
  if (b.returnDecision && (b.returnDecision.sendReviewRequest ?? true) !== (args.sendReviewRequest ?? true)) throw Error("Resume the saved review request preference.");
    const { bookingId, damageKept, damageNote, actualReturnedAt, chargeLate, lateWaiverReason, lateClaimReason, inspection } = args;
    const legacyReturnDecision = !!b.returnDecision && b.returnDecision.lateClaimPolicyVersion !== "owner-claim-v1";
    if (args.depositKept !== undefined && !hasCashDepositPolicy(b.securityPolicyVersion)) throw Error("This rental does not use the refundable-deposit policy.");
    const depositKept = hasCashDepositPolicy(b.securityPolicyVersion) ? (args.depositKept ?? Math.min(b.depositAmount ?? 0, damageKept ?? 0)) : undefined;
    const manualHoldDamageClaim = !hasCashDepositPolicy(b.securityPolicyVersion) && !isSavedCardRental(b) && (b.depositHoldAmount ?? 0) > 0 && (damageKept ?? 0) > 0;
    if (b.returnDecision && b.returnDecision.depositKept !== depositKept) throw Error("Resume the saved deposit decision before changing retained amounts.");
    if(!["confirmed","active","returned"].includes(b.status))throw Error("Booking is not available for return.");
    const returned = actualReturnedAt ?? Date.now();
    const savedEstimate = b.returnDecision?.returnTimeEstimate;
    const providedEstimate = args.returnTimeEstimate;
    const pricing = returnCustodyPricing(b, b.lateClaimCustody);
    if (providedEstimate) {
      const currentSchedule = scheduledReturnEstimateAt(pricing);
      if (!currentSchedule || providedEstimate.source !== "scheduled_return" || providedEstimate.scheduledAt !== currentSchedule.scheduledAt || returned !== currentSchedule.scheduledAt)
        throw Error("The scheduled return estimate no longer matches the equipment due back. Enter the actual return time and review again.");
    }
    if (b.returnDecision && ((savedEstimate?.source ?? null) !== (providedEstimate?.source ?? null) || (savedEstimate?.scheduledAt ?? null) !== (providedEstimate?.scheduledAt ?? null)))
      throw Error("Resume the saved return decision; its time estimate cannot be changed during settlement.");
    assertValidActualReturnTime(returned, b.returnDecision?.actualReturnedAt);
    if(b.returnDecision){
      const savedEvidence=[...(b.returnDecision.claimEvidenceIds??[])].map(String).sort(),providedEvidence=[...(args.claimEvidenceIds??[])].map(String).sort();
      const mayAttachLateEvidence=b.returnDecision.chargeLate&&b.returnDecision.damageKept===0&&(b.returnDecision.depositKept??0)===0&&!savedEvidence.length&&providedEvidence.length>0&&Number.isSafeInteger(b.returnDecision.ownerClaimAuthorizedAt);
      const savedHoldDamageClaim = manualHoldDamageClaim || (b.returnDecision.capturedHoldDamagePence ?? 0) > 0;
      const mayAttachHoldDamageEvidence=savedHoldDamageClaim&&b.returnDecision.damageKept>0&&!savedEvidence.length&&providedEvidence.length>0&&Number.isSafeInteger(b.returnDecision.ownerClaimAuthorizedAt)&&(!b.returnDecision.claimItemKey||b.returnDecision.claimItemKey===args.claimItemKey);
      const mayAttachHoldDamageItem=savedHoldDamageClaim&&b.returnDecision.damageKept>0&&!b.returnDecision.claimItemKey&&!!args.claimItemKey&&JSON.stringify(savedEvidence)===JSON.stringify(providedEvidence)&&Number.isSafeInteger(b.returnDecision.ownerClaimAuthorizedAt);
      if(b.returnDecision.actualReturnedAt!==returned || b.returnDecision.damageKept!==(damageKept??0) || (b.returnDecision.damageNote??"")!==(damageNote??"") || b.returnDecision.claimBasis!==args.claimBasis || b.returnDecision.claimItemKey!==args.claimItemKey&&!mayAttachHoldDamageEvidence&&!mayAttachHoldDamageItem || b.returnDecision.chargeLate!==chargeLate || (b.returnDecision.lateWaiverReason??"")!==(lateWaiverReason??"") || (b.returnDecision.lateClaimReason??"")!==(lateClaimReason??"") || JSON.stringify(savedEvidence)!==JSON.stringify(providedEvidence)&&!mayAttachLateEvidence&&!mayAttachHoldDamageEvidence)throw Error("Resume the saved return decision; its amounts and return time cannot be changed during settlement.");
    }
    if (chargeLate && !b.returnDecision && hasAmbiguousBookingLateRate(pricing, returned))
      throw new Error("The late rate needs reconciliation before a claim. You can still record a return without a late claim.");
    const quotedLate = chargeLate || legacyReturnDecision
      ? lateFeeQuote(pricing.lineItems, b.returnTime, returned)
      : { amount: 0, breakdown: [] };
    if (chargeLate && quotedLate.amount <= 0)
      throw new Error("There is no calculated late amount to claim. Leave the claim unchecked.");
    if (chargeLate && quotedLate.amount > 0 && !legacyReturnDecision && (lateClaimReason ?? "").trim().length < 10)
      throw Error("Record your reason for claiming the calculated late amount.");
    if (!chargeLate && quotedLate.amount > 0 && legacyReturnDecision && (lateWaiverReason ?? "").trim().length < 5)
      throw Error("Resume the saved return decision with its recorded waiver reason.");
    if (!chargeLate && lateClaimReason?.trim()) throw Error("A late claim reason requires an explicit late amount claim.");
    const late = chargeLate ? quotedLate : { amount: 0, breakdown: [] };
    const waiver = !chargeLate && legacyReturnDecision && quotedLate.amount > 0
      ? { waivedAmount: quotedLate.amount, waiverReason: lateWaiverReason?.trim() } : {};
    if (((damageKept ?? 0) > 0 || (depositKept ?? 0) > 0) && (!damageNote || damageNote.trim().length < 10))
      throw new Error("Record the evidence and reason for a damage deduction.");
    if (isSetupIntentSecurityPolicy(b.securityPolicyVersion) && (damageKept ?? 0) > 0 && !args.claimBasis)
      throw new Error("Choose whether the saved-card claim is for a lost item or severe permanent cosmetic damage.");
    if ((!isSetupIntentSecurityPolicy(b.securityPolicyVersion) || (damageKept ?? 0) <= 0) && args.claimBasis)
      throw new Error("A claim basis is only valid for a saved-card damage or loss assessment.");
    if(!inspection && !b.returnDecision)throw Error("Inspect every individual item before settling this rental.");
    const inspected = inspection ? await ctx.runQuery(internal.returnInspections.validate, { bookingId, inspection, damage: damageKept ?? 0 }) : b.returnDecision?.inspection;
    if (inspected || !b.returnDecision) assertDamageClaimItem(inspected, args.claimItemKey, damageKept ?? 0, !b.returnDecision && isSavedCardRental(b));
    if (manualHoldDamageClaim && !readingIssuedStatement) {
      if (!args.claimItemKey || !inspected?.some((item: any) => item.key === args.claimItemKey && item.condition !== "good"))
        throw Error("Select the inspected item that supports this card-hold damage claim.");
      const evidenceIds = args.claimEvidenceIds ?? [];
      if (!evidenceIds.length) throw Error("Attach at least one supporting file to this rental chat and select it for the affected item before capturing the hold.");
      if (evidenceIds.length > 5 || new Set(evidenceIds.map(String)).size !== evidenceIds.length)
        throw Error("Select up to five different supporting files for this damage claim.");
      const available: any[] = await ctx.runQuery(api.securityChargeState.evidenceOptions, { token: args.token ?? "", bookingId });
      const selected = evidenceIds.map(id => available.find(file => String(file.id) === String(id)));
      if (selected.some(file => !file)) throw Error("Each selected evidence file must be published in this rental's chat.");
      if (selected.reduce((total, file) => total + file.size, 0) > 12 * 1024 * 1024)
        throw Error("Keep supporting files under 12 MB in total.");
    }
    const damageLimit=isSavedCardRental(b)?savedCardRentalValue(b):(b.depositAmount??0)+(b.depositHoldAmount??0);
    if (!Number.isFinite(damageKept ?? 0) || (damageKept ?? 0) < 0 || (damageKept ?? 0) > damageLimit) throw Error("The damage assessment exceeds the retained equipment value or agreed security. Record fair, evidenced repair or loss costs.");
    const sources = b.paymentSources ?? (b.paymentIntentId ? [{ paymentIntentId: b.paymentIntentId, securityPence: pence(b.depositAmount ?? 0) }] : []);
    securityReturnPlan(sources, 0);
    return { returned, returnTimeEstimate: providedEstimate, quotedLate, late, waiver, inspected, sources, depositKept };
}
type ReturnClaimOutcome = { kind: "damage" | "late"; amount: number; status: string; id?: any; message?: string };
async function submitReturnSavedCardClaims(ctx: any, args: {
  token: string; ownerClaimToken?: string; bookingId: any; booking: any; returned: number; damageAmount: number;
  damageCoveredByDeposit: number; damageCoveredByHold: number; damageNote?: string; claimBasis?: "loss" | "severe_cosmetic_damage";
  claimItemKey?:string;claimEvidenceIds?:any[];lateAmount: number; lateReason?: string;
}): Promise<ReturnClaimOutcome[]> {
  if (!isSavedCardRental(args.booking)) return [];
  const safeBookingId = String(args.bookingId).replace(/[^A-Za-z0-9-]/g, "-").slice(-36);
  const damagePence=Math.round(args.damageAmount*100),depositOffsetPence=Math.round(args.damageCoveredByDeposit*100),holdOffsetPence=Math.round(args.damageCoveredByHold*100),latePence=Math.round(args.lateAmount*100);
  const damageOffsetPence=depositOffsetPence+holdOffsetPence;
  const amountPence=damagePence-damageOffsetPence+latePence;
  if(amountPence<=0)return [];
  const amount=amountPence/100,kind: "damage" | "late"=damagePence>0?"damage":"late";
  const damageReason=args.damageNote?.trim()??"",lateReason=args.lateReason?.trim()??"";
  const reason=[...(damagePence?[`Damage/loss ${(damagePence/100).toFixed(2)}: ${damageReason}`,...(depositOffsetPence?[`Deposit retained: -${(depositOffsetPence/100).toFixed(2)}`]:[]),...(holdOffsetPence?[`Captured hold retained: -${(holdOffsetPence/100).toFixed(2)}`]:[])]:[]),...(latePence?[`Late fee ${(latePence/100).toFixed(2)}: ${lateReason}`]:[])].join("\n");
  const claim={
    token:args.token,bookingId:args.bookingId,requestId:`return-${safeBookingId}-${Math.trunc(args.returned)}-combined`,kind,amount,reason,
    returnAssessment:{damageAmountPence:damagePence,damageOffsetPence,damageReason,lateAmountPence:latePence,lateReason},
    ...(damagePence>0&&args.claimBasis?{claimBasis:args.claimBasis}:{}),
    ...(damagePence>0&&args.claimItemKey?{itemKey:args.claimItemKey}:{}),
    ...(args.claimEvidenceIds?.length?{evidenceIds:args.claimEvidenceIds}:{}),
  };
  try {
    if (isImmediateClaimSecurityPolicy(args.booking.securityPolicyVersion)) {
      const result: any = await ctx.runAction(internal.securityCharges.submitReturnDecisionClaim, claim);
      return [{kind,amount,id:result.id,status:result.status}];
    }
    const id = await ctx.runMutation(internal.securityChargeState.prepareFromFrozenReturnDecision, { ...claim, immediate:false });
    return [{kind,amount,id,status:"notice_pending"}];
  } catch (error: any) {
    return [{kind,amount,status:"needs_attention",message:String(error?.message??"The assessment could not be prepared.").slice(0,240)}];
  }
}
function observedHoldAmounts(b: any, hold: Stripe.PaymentIntent | null) {
  if (!hold || !["requires_capture", "succeeded"].includes(hold.status)) return { available: 0, uncaptured: 0 };
  const value = hold.status === "requires_capture" ? hold.amount_capturable : hold.amount_received;
  if (!Number.isSafeInteger(value) || value < 0) throw Error("The provider returned an invalid security balance");
  const available = Math.min(b.depositHoldAmount ?? 0, value / 100);
  return { available, uncaptured: hold.status === "requires_capture" ? available : 0 };
}

type CapturedHoldRefundAllocation={paymentIntentId:string;amountPence:number};
async function capturedHoldPlanForReturn(b: any, damage: number, cashKept: number) {
 const remainingDamagePence = pence(damage) - pence(cashKept);
 if (remainingDamagePence < 0) throw new RefundReviewRequired("Retained cash exceeds the documented damage amount.");
 const savedDamage = b.returnDecision?.capturedHoldDamagePence ?? 0;
 if (savedDamage > remainingDamagePence)
  throw new RefundReviewRequired("The frozen cash and card-hold amounts exceed the documented damage. Review the existing settlement without collecting or refunding again.");
 if (b.returnDecision?.capturedHoldRefunds === undefined && savedDamage > 0)
  throw new RefundReviewRequired("The frozen card-hold allocation needs reconciliation before this return can continue.");
 return b.returnDecision?.capturedHoldRefunds !== undefined
  ? {capturedHoldDamagePence:savedDamage,capturedHoldRefunds:b.returnDecision.capturedHoldRefunds}
  : inspectCapturedHoldRefunds(b, remainingDamagePence / 100);
}
async function inspectCapturedHoldRefunds(b:any,damageAmount:number){
 const ids=[b.stripeDepositIntentId??b.depositHoldIntentId,b.depositHoldRenewalIntentId,...(b.depositHoldPreviousIntentIds??[])].filter((id:string|undefined,index:number,all:(string|undefined)[])=>!!id&&all.indexOf(id)===index) as string[];
 if(!ids.length)return {capturedHoldDamagePence:0,capturedHoldRefunds:[] as CapturedHoldRefundAllocation[]};
 let remainingDamage=pence(damageAmount),capturedHoldDamagePence=0;
 const capturedHoldRefunds:CapturedHoldRefundAllocation[]=[];
 const sb=stripe();
 for(const paymentIntentId of ids){
  const intent=await sb.paymentIntents.retrieve(paymentIntentId);
  const received=intent.amount_received;
  if(intent.status==="succeeded"||received>0){
   if(!Number.isSafeInteger(received)||received<0||intent.currency?.toLowerCase()!=="gbp")throw new RefundReviewRequired("The captured security payment needs currency and amount reconciliation before return.");
   if(intent.status!=="succeeded")throw new RefundReviewRequired("The security payment is still processing. Review its Stripe status before settling the return.");
   const applied=Math.min(remainingDamage,received);
   remainingDamage-=applied;capturedHoldDamagePence+=applied;
   const refundPence=received-applied;
   if(refundPence>0)capturedHoldRefunds.push({paymentIntentId,amountPence:refundPence});
   }else if(!["requires_capture","requires_action","requires_confirmation","requires_payment_method","processing","canceled"].includes(intent.status))
   throw new RefundReviewRequired("The security authorisation is still processing. Review its Stripe status before settling the return.");
 }
 return {capturedHoldDamagePence,capturedHoldRefunds};
}

async function refundCapturedHoldRemainders(ctx:any,bookingId:any,b:any,allocations:CapturedHoldRefundAllocation[]=b.returnDecision?.capturedHoldRefunds??[]){
 const expectedPence=allocations.reduce((sum,row)=>sum+row.amountPence,0);
 if(!Number.isSafeInteger(expectedPence)||expectedPence<0)throw new RefundReviewRequired("The saved captured-hold refund amount needs review.");
 if(expectedPence===0)return {state:"succeeded",amount:0,reviewNeeded:false};
 const sb=stripe();
 let receipts:RefundReceipt[]=b.depositHoldReturnReceipts??[];
 let reviewNeeded=false;
 for(const allocation of allocations){
  const persist=async(receipt:RefundReceipt)=>{
   const saved:RefundReceipt=await ctx.runMutation(internal.bookings.recordDepositHoldReturnReceipt,{bookingId,receipt})??receipt;
   receipts=[...receipts.filter(row=>row.paymentIntentId!==saved.paymentIntentId),saved];
  };
  const initial:RefundReceipt=receipts.find((row:RefundReceipt)=>row.paymentIntentId===allocation.paymentIntentId)??{paymentIntentId:allocation.paymentIntentId,amountPence:allocation.amountPence,attemptedAt:Date.now(),status:"unknown"};
  const canonical=await ctx.runMutation(internal.bookings.recordDepositHoldReturnReceipt,{bookingId,receipt:initial})??initial;
  receipts=[...receipts.filter(row=>row.paymentIntentId!==canonical.paymentIntentId),canonical];
  const metadata={dbc_deposit_return_booking:String(bookingId),dbc_deposit_return_type:"captured_hold",dbc_deposit_return_source:allocation.paymentIntentId,dbc_deposit_return_pence:String(allocation.amountPence),...(canonical.attemptKey?{dbc_deposit_return_attempt:canonical.attemptKey}:{})};
  try{
   if(!canonical.stripeRefundId&&!canonical.approvalRequestId){
    for await(const existing of sb.refunds.list({payment_intent:allocation.paymentIntentId,limit:100})){
     const superseded=(b.depositHoldReturnReceiptHistory??[]).some((row:RefundReceipt)=>
      row.paymentIntentId===allocation.paymentIntentId&&row.stripeRefundId===existing.id&&row.amountPence===existing.amount&&["failed","canceled"].includes(existing.status??""));
     if(superseded)continue;
     if(!Object.entries(metadata).every(([key,value])=>existing.metadata?.[key]===value))
      throw new RefundReviewRequired("This captured security payment already has a refund outside the saved return record. Reconcile it before issuing another refund.");
    }
   }
   const refund=await recoverApprovedRefund(sb,canonical,{currency:"GBP",idempotencyKey:`dbc-captured-hold-return-${bookingId}-${allocation.paymentIntentId}${canonical.attemptKey?`-${canonical.attemptKey}`:""}`,metadata,now:Date.now(),maxRefunds:100,persist});
   await persist(refund);
   receipts=[...receipts.filter(row=>row.paymentIntentId!==refund.paymentIntentId),refund];
   if(!["succeeded","pending","awaiting_approval"].includes(refund.status))reviewNeeded=true;
  }catch(error){
   reviewNeeded=true;
   console.error("Captured-hold return refund needs reconciliation",bookingId,allocation.paymentIntentId,error);
   try{await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId});}catch{}
  }
 }
 const state=depositRefundState(receipts,expectedPence);
 return {state,amount:expectedPence/100,reviewNeeded:reviewNeeded||["failed","processing"].includes(state)};
}

/** Shared read-only provider observation for both issued-statement entry paths. */
async function observeIssuedReturn(ctx: any, token: string, bookingId: any, existing?: any) {
  await ctx.runQuery(internal.bookings.assertReturnRefundObservationAccess, { token });
  const booking: any = existing ?? await ctx.runQuery(internal.bookings.getForRefund, { bookingId, includeControlsSnapshot: true });
  if (!booking?.hasReturnStatement || !booking.returnDecision) throw Error("An issued return statement and saved decision are required.");
  const before = returnRefundObservationSnapshot(booking);
  try {
    const observed = await observeReturnRefunds(stripe({ timeout: 1500, maxNetworkRetries: 0 }), String(bookingId), booking);
    const latest: any = await ctx.runQuery(internal.bookings.getForRefund, { bookingId, includeControlsSnapshot: true });
    if (!latest || !latest.hasReturnStatement || returnRefundObservationSnapshot(latest) !== before)
      return { cash: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, capturedHold: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, checkedAt: Date.now(), stale: true };
    return observed;
  } catch {
    return { cash: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, capturedHold: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, checkedAt: Date.now(), stale: false };
  }
}

/** Explicit read-only check for the recorded-return screen. */
export const observeIssuedReturnRefunds = action({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }): Promise<any> => observeIssuedReturn(ctx, token, bookingId),
});

/** Owner review only: provider reads and a draft PDF, never financial execution or email. */
export const previewReturned = action({
  args: { token: v.string(), bookingId: v.id("bookings"), damageKept: v.optional(v.number()), depositKept: v.optional(v.number()), claimBasis: v.optional(v.union(v.literal("loss"), v.literal("severe_cosmetic_damage"))), expectedSnapshot: v.optional(v.string()), damageNote: v.optional(v.string()), claimItemKey:v.optional(v.string()),claimEvidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))), actualReturnedAt: v.optional(v.number()), returnTimeEstimate: v.optional(v.object({ source: v.literal("scheduled_return"), scheduledAt: v.number() })), chargeLate: v.boolean(), lateWaiverReason: v.optional(v.string()), lateClaimReason: v.optional(v.string()), inspection: v.optional(v.array(inspectionInput)), sendReviewRequest: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<any> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token: args.token, fn: "checkout.previewReturned" });
    const b: any = await ctx.runQuery(internal.bookings.getForRefund, { bookingId: args.bookingId,includeControlsSnapshot:true });
    if (!b) throw Error("Booking not found.");
    const selection = await validateReturnSelection(ctx, b, args, b.hasReturnStatement);
    const invoice: any = await ctx.runQuery(api.bookings.invoiceData, { bookingId: args.bookingId, token: args.token });
    if (!invoice) throw Error("The rental invoice details are unavailable");
    const holdIntentId = b.stripeDepositIntentId ?? b.depositHoldIntentId;
    const issued = invoice.returnStatement as ReturnStatementData | undefined;
    const hold = !issued && holdIntentId ? await stripe().paymentIntents.retrieve(holdIntentId, {}, { timeout: 20000 }) : null;
    const balance = observedHoldAmounts(b, hold);
    const damage = Math.round((args.damageKept ?? 0) * 100) / 100;
    const savedCardReturn = isSavedCardRental(b);
    const cashReturnPlan = hasCashDepositPolicy(b.securityPolicyVersion) ? refundableDepositPlan({
      deposit:b.depositAmount??0,capturedSecurity:selection.sources.reduce((n:number,source:any)=>n+source.securityPence,0)/100,
      assessedDamage:damage,keptDeposit:selection.depositKept,
    }) : null;
    const capturedHoldPlan = issued ? {
      capturedHoldDamagePence: pence(issued.damageFromHold),
      capturedHoldRefunds: b.returnDecision?.capturedHoldRefunds ?? [],
    } : await capturedHoldPlanForReturn(b, damage, cashReturnPlan?.damageFromDeposit ?? 0);
    if (!issued && savedCardReturn && capturedHoldPlan.capturedHoldDamagePence > 0)
      await assertCapturedHoldPhotos(ctx, args, selection.inspected);
    const capturedHoldRefundPence = issued ? pence(issued.holdRefundAmount ?? 0) : capturedHoldPlan.capturedHoldRefunds.reduce((sum:number,row:CapturedHoldRefundAllocation)=>sum+row.amountPence,0);
    const plan = savedCardReturn
      ? {damageFromHold:capturedHoldPlan.capturedHoldDamagePence/100,damageFromDeposit:cashReturnPlan?.damageFromDeposit??0,depositRefund:cashReturnPlan?.depositRefund??0,holdRelease:balance.uncaptured,availableSecurity:cashReturnPlan?.availableSecurity??0}
      : b.depositRefunded ? { damageFromHold: invoice.returnStatement?.damageFromHold ?? b.depositHoldCapturedForDamage ?? 0, damageFromDeposit: Math.max(0, (b.depositKept ?? 0) - (invoice.returnStatement?.damageFromHold ?? b.depositHoldCapturedForDamage ?? 0)), depositRefund: b.depositRefundAmount ?? 0, holdRelease: 0, availableSecurity: 0 } : returnSecurityPlan({ deposit: b.depositAmount ?? 0, capturedSecurity: selection.sources.reduce((n: number, source: any) => n + source.securityPence, 0) / 100, damage, holdAvailable: balance.available, holdUncaptured: balance.uncaptured });
    const retainedForLate = !savedCardReturn && selection.late.amount > 0 && (b.depositRefunded || damage === 0) ? balance.uncaptured : 0;
    const statement: ReturnStatementData = invoice.returnStatement ?? {
      number: `DBC-R-${String(args.bookingId).toUpperCase()}`, issuedAt: Date.now(), actualReturnedAt: selection.returned,
      ...(selection.returnTimeEstimate ? { returnTimeEstimate: selection.returnTimeEstimate } : {}),
      ...(b.returnTime ? { agreedReturnTime: b.returnTime } : {}), supplierName: invoice.supplierName,
      ...(invoice.supplierAddress ? { supplierAddress: invoice.supplierAddress } : {}),
      ...(invoice.customerName ? { customerName: invoice.customerName } : {}), customerEmail: invoice.email ?? "",
      ...((invoice.billingAddress ?? invoice.address) ? { billingAddress: invoice.billingAddress ?? invoice.address } : {}), lineItems: invoice.lineItems,
      subtotal: invoice.subtotal, discount: invoice.discount, deliveryFee: invoice.deliveryFee, sameDayFee: invoice.sameDayFee ?? 0, creditApplied: invoice.creditApplied,
      checkoutPaid: invoice.total, rentalRefunded: invoice.rentalRefunded ?? 0,
      securityPaid: b.depositAmount ?? 0, securityRefunded: plan.depositRefund,
      holdStatus: capturedHoldRefundPence > 0 ? "refund_pending" : capturedHoldPlan.capturedHoldDamagePence > 0 ? "captured" : hold?.status === "requires_capture" ? savedCardReturn ? "released" : damage > 0 ? "captured" : retainedForLate ? "held" : "released" : hold?.status === "canceled" ? "released" : b.depositHoldStatus ?? undefined,
      ...(capturedHoldRefundPence>0?{holdRefundAmount:capturedHoldRefundPence/100,holdRefundState:b.depositHoldRefundState??"processing"}:{}),
      ...(b.depositHoldAmount !== undefined ? { holdAmount: b.depositHoldAmount } : {}),
      damageTotal: b.depositRefunded ? b.depositKept ?? 0 : damage, damageFromHold: plan.damageFromHold,
      ...(args.damageNote ? { damageNote: args.damageNote.trim() } : {}), inspection: selection.inspected ?? [],
      lateAssessed: selection.late.amount, lateWaived: selection.waiver.waivedAmount ?? 0,
      ...(selection.late.amount > 0 && args.lateClaimReason ? { lateClaimReason: args.lateClaimReason.trim() } : {}),
      lateBreakdown: selection.late.breakdown,
    };
    if(!invoice.returnStatement&&hasCashDepositPolicy(b.securityPolicyVersion))Object.assign(statement,depositRefundStatementFields(b));
    if(!invoice.returnStatement&&(savedCardReturn||isCardHoldSecurityPolicy(b.securityPolicyVersion))){
      statement.securityPolicyVersion=b.securityPolicyVersion;
      if(isSavedCardRental(b)){
        if(b.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION)statement.savedCardLimit=b.savedCardLimit;
        statement.damageAssessed=damage;
        statement.damageTotal=plan.damageFromDeposit+plan.damageFromHold;
      }else if(isCardHoldSecurityPolicy(b.securityPolicyVersion)){
        statement.damageAssessed=damage;
        statement.damageTotal=plan.damageFromHold;
        statement.holdAmount=b.depositHoldAmount??0;
      }
    }
    const draft = !invoice.returnStatement;
    const secret = process.env.INVOICE_SECRET;
    if (!secret) throw Error("Return statement PDF previews are not configured");
    const response = await fetch(`${process.env.APP_URL ?? "https://dbcinemarentals.com"}/api/invoice/${args.bookingId}?phase=return-preview`, {
      method: "POST", headers: { "content-type": "application/json", "x-invoice-key": secret }, body: JSON.stringify({ statement, draft }), signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error("The return statement PDF preview is unavailable. No settlement has been executed.");
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.length > 1_000_000 || pdf.subarray(0, 5).toString() !== "%PDF-") throw Error("The return statement preview did not produce a valid PDF");
    let refundObservation: Awaited<ReturnType<typeof observeReturnRefunds>> = null;
    if (issued && b.returnDecision) {
      refundObservation = await observeIssuedReturn(ctx, args.token, args.bookingId, b);
    }
    const reviewInvitation = reviewFollowUpClaimed(b) ? "already_requested" :
      (b.returnDecision ? b.returnDecision.sendReviewRequest : args.sendReviewRequest) === false ? "disabled" : "subject_to_eligibility";
    return { reviewInvitation, refundObservation, snapshot:b.returnDecision?.expectedSnapshot??b.controlsSnapshot, draft, observedAt: Date.now(), alreadySettled: !!invoice.returnStatement, securityAlreadySettled: !!b.depositRefunded, emailDelivery: draft ? null : { status: b.returnStatementEmailStatus ?? "pending", ambiguous: b.returnStatementEmailAmbiguous ?? false }, financial: { ...plan, ...(isSavedCardRental(b)?{...(b.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?{}:{savedCardLimit:b.savedCardLimit}),damageAssessed:damage,immediateClaim:isImmediateClaimSecurityPolicy(b.securityPolicyVersion)}:{}), holdRefund:capturedHoldRefundPence/100, holdRefundState:b.depositHoldRefundState??(capturedHoldRefundPence>0?"processing":"succeeded"), holdRelease: retainedForLate ? 0 : plan.holdRelease, holdRetainedForLate: retainedForLate, lateAssessed: statement.lateAssessed, lateWaived: statement.lateWaived }, statement, email: returnStatementEmail(statement, draft), pdf: { base64: pdf.toString("base64"), filename: `DbCinema-${draft ? "draft-" : ""}return-${String(args.bookingId).slice(-8)}.pdf` } };
  },
});

/** Admin: mark a rental RETURNED and release its security deposit in one step. Pass damageKept to
 *  retain part of the deposit for damage (that portion stays captured; the rest is refunded to the
 *  card). Idempotent — the depositRefunded flag plus a Stripe idempotency key prevent a double refund. */
export const markReturned = action({
  args: { token: v.string(), bookingId: v.id("bookings"), damageKept: v.optional(v.number()), depositKept: v.optional(v.number()), claimBasis: v.optional(v.union(v.literal("loss"), v.literal("severe_cosmetic_damage"))), expectedSnapshot: v.optional(v.string()), damageNote: v.optional(v.string()), claimItemKey:v.optional(v.string()),claimEvidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))), actualReturnedAt: v.optional(v.number()), returnTimeEstimate: v.optional(v.object({ source: v.literal("scheduled_return"), scheduledAt: v.number() })), chargeLate: v.boolean(), lateWaiverReason: v.optional(v.string()), lateClaimReason: v.optional(v.string()), ownerClaimToken: v.optional(v.string()), inspection: v.optional(v.array(inspectionInput)), sendReviewRequest: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { token, bookingId, damageKept, depositKept, claimBasis, expectedSnapshot, damageNote, claimItemKey, claimEvidenceIds, actualReturnedAt, returnTimeEstimate, chargeLate, lateWaiverReason, lateClaimReason, ownerClaimToken, inspection, sendReviewRequest },
  ): Promise<{ ok: boolean; released: number; kept: number; lateAmount: number; alreadyReleased: boolean; refundState?:string; holdRefundState?:string; claims?: ReturnClaimOutcome[] }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "checkout.markReturned" });
    const b: any = await ctx.runQuery(internal.bookings.getForRefund, { bookingId, includeControlsSnapshot:true });
    if (!b) throw new Error("Booking not found.");
    const selection = { token, bookingId, damageKept, depositKept, claimBasis, expectedSnapshot, damageNote, claimItemKey, claimEvidenceIds, actualReturnedAt, returnTimeEstimate, chargeLate, lateWaiverReason, lateClaimReason, inspection, sendReviewRequest };
    const { returned, returnTimeEstimate: estimate, quotedLate, late, waiver, inspected, sources, depositKept: retainedDeposit } = await validateReturnSelection(ctx, b, selection);
    const cashReturnPlan = hasCashDepositPolicy(b.securityPolicyVersion) ? refundableDepositPlan({deposit:b.depositAmount??0,capturedSecurity:sources.reduce((n:number,source:any)=>n+source.securityPence,0)/100,assessedDamage:damageKept??0,keptDeposit:retainedDeposit}) : null;
    const capturedHoldPlan=await capturedHoldPlanForReturn(b, damageKept??0, cashReturnPlan?.damageFromDeposit ?? 0);
    if (isSavedCardRental(b) && capturedHoldPlan.capturedHoldDamagePence > 0)
      await assertCapturedHoldPhotos(ctx, selection, inspected);
    const capturedHoldDecision={capturedHoldDamagePence:capturedHoldPlan.capturedHoldDamagePence,capturedHoldRefunds:capturedHoldPlan.capturedHoldRefunds};
    const hasReturnHoldIntents=!!(b.stripeDepositIntentId||b.depositHoldIntentId||b.depositHoldRenewalIntentId||(b.depositHoldPreviousIntentIds??[]).length);
    const returnSnapshot = b.returnDecision?.expectedSnapshot ?? expectedSnapshot ?? (b.returnDecision ? undefined : b.controlsSnapshot);
    const hasSecurityClaim=(damageKept??0)>0||(retainedDeposit??0)>0||late.amount>0;
    // ADMIN_TOKEN authorizes ordinary rental operations. Keeping or charging a
    // renter's money is an owner-only action and requires a separate secret.
    // Clean returns never need this credential and still release automatically.
    const savedOwnerClaimAt=b.returnDecision?.ownerClaimAuthorizedAt;
    const savedOwnerClaimAuthorized=Number.isSafeInteger(savedOwnerClaimAt)&&savedOwnerClaimAt>0;
    let ownerClaimAuthorizedAt:number|undefined;
    if (hasSecurityClaim&&!savedOwnerClaimAuthorized) {
      assertOwnerReturnClaimToken(ownerClaimToken);
      ownerClaimAuthorizedAt=Date.now();
    }
    if (cashReturnPlan) {
      const plan = cashReturnPlan;
      await ctx.runMutation(internal.bookings.beginReturnDecision,{bookingId,actualReturnedAt:returned,returnTimeEstimate:estimate,lateClaimCustody:b.lateClaimCustody,damageKept:damageKept??0,depositKept:plan.damageFromDeposit,claimBasis,expectedSnapshot:returnSnapshot,damageNote:(damageKept??0)>0?damageNote?.trim():undefined,...((damageKept??0)>0&&claimItemKey?{claimItemKey}:{}),...(((damageKept??0)>0||late.amount>0)&&claimEvidenceIds?.length?{claimEvidenceIds}:{}),chargeLate,lateWaiverReason:!chargeLate&&b.returnDecision?.lateClaimPolicyVersion!="owner-claim-v1"&&quotedLate.amount>0?lateWaiverReason?.trim():undefined,lateClaimReason:chargeLate&&quotedLate.amount>0?lateClaimReason?.trim():undefined,ownerClaimAuthorizedAt,...capturedHoldDecision,inspection,sendReviewRequest});
      await releaseUnclaimedReturnHolds(ctx,bookingId,b,false);
      await ctx.runMutation(internal.bookings.markReturnedStatus,{bookingId});
      let holdSettlement={state:"succeeded",amount:0,reviewNeeded:false};
      if(hasReturnHoldIntents){
        holdSettlement=await refundCapturedHoldRemainders(ctx,bookingId,b,capturedHoldPlan.capturedHoldRefunds);
        await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId,capturedForDamagePence:capturedHoldPlan.capturedHoldDamagePence});
      }
      let settlementReceipts:RefundReceipt[]=b.depositReturnReceipts??[];
      if (!b.depositRefunded) {
        for (const allocation of securityReturnPlan(sources,pence(plan.depositRefund))) {
          const persist=async(receipt:RefundReceipt)=>{await ctx.runMutation(internal.bookings.recordDepositReturnReceipt,{bookingId,receipt});};
          const initial:RefundReceipt=b.depositReturnReceipts?.find((row:RefundReceipt)=>row.paymentIntentId===allocation.paymentIntentId)??{paymentIntentId:allocation.paymentIntentId,amountPence:allocation.amountPence,attemptedAt:Date.now(),status:"unknown"};
          const canonicalInitial=await ctx.runMutation(internal.bookings.recordDepositReturnReceipt,{bookingId,receipt:initial})??initial;
          const refund=await recoverApprovedRefund(stripe(),canonicalInitial,{currency:"GBP",idempotencyKey:`dbc-deposit-release-${bookingId}-${allocation.paymentIntentId}${canonicalInitial.attemptKey?`-${canonicalInitial.attemptKey}`:""}`,metadata:{dbc_deposit_return_booking:String(bookingId),dbc_deposit_return_source:allocation.paymentIntentId,dbc_deposit_return_pence:String(allocation.amountPence),...(canonicalInitial.attemptKey?{dbc_deposit_return_attempt:canonicalInitial.attemptKey}:{})},now:Date.now(),maxRefunds:100,persist});
          await persist(refund);
          settlementReceipts=[...settlementReceipts.filter(row=>row.paymentIntentId!==refund.paymentIntentId),refund];
          if (!['succeeded','pending'].includes(refund.status)) throw new ConvexError({code:"DEPOSIT_REFUND_REVIEW",message:"The original deposit refund requires provider review before completion. Resume the saved decision after review; no second refund was issued.",...(refund.approvalUrl?{approvalUrl:refund.approvalUrl}:{})});
        }
        await ctx.runMutation(internal.bookings.markDepositReleased,{bookingId,kept:plan.damageFromDeposit,refunded:plan.depositRefund,capturedFromHold:capturedHoldPlan.capturedHoldDamagePence/100,note:damageNote?.trim()});
      }
      await ctx.runMutation(internal.savedCardState.markReturn,{bookingId,damageNote:damageNote?.trim()});
      await ctx.runMutation(internal.bookings.recordLateFee,{bookingId,actualReturnedAt:returned,...late,...waiver});
      const claims=await submitReturnSavedCardClaims(ctx,{token,ownerClaimToken,bookingId,booking:b,returned,damageAmount:damageKept??0,damageCoveredByDeposit:plan.damageFromDeposit,damageCoveredByHold:capturedHoldPlan.capturedHoldDamagePence/100,damageNote:damageNote?.trim(),claimBasis,claimItemKey,claimEvidenceIds,lateAmount:late.amount,lateReason:lateClaimReason?.trim()});
      const cashKept = b.depositRefunded ? b.depositKept ?? 0 : plan.damageFromDeposit;
      return {ok:true,released:b.depositRefunded?b.depositRefundAmount??0:plan.depositRefund,kept:(pence(cashKept)+capturedHoldPlan.capturedHoldDamagePence)/100,lateAmount:late.amount,alreadyReleased:!!b.depositRefunded,refundState:depositRefundState(settlementReceipts,pence(plan.depositRefund)),holdRefundState:holdSettlement.state,claims};
    }
    if(isSavedCardRental(b)){
      await ctx.runMutation(internal.bookings.beginReturnDecision,{bookingId,actualReturnedAt:returned,returnTimeEstimate:estimate,lateClaimCustody:b.lateClaimCustody,damageKept:damageKept??0,claimBasis,expectedSnapshot:returnSnapshot,damageNote:(damageKept??0)>0?damageNote?.trim():undefined,...((damageKept??0)>0&&claimItemKey?{claimItemKey}:{}),...(((damageKept??0)>0||late.amount>0)&&claimEvidenceIds?.length?{claimEvidenceIds}:{}),chargeLate,lateWaiverReason:!chargeLate&&b.returnDecision?.lateClaimPolicyVersion!="owner-claim-v1"&&quotedLate.amount>0?lateWaiverReason?.trim():undefined,lateClaimReason:chargeLate&&quotedLate.amount>0?lateClaimReason?.trim():undefined,ownerClaimAuthorizedAt,...capturedHoldDecision,inspection,sendReviewRequest});
      // Saved-card assessment is a separate payment path. Release every leftover
      // authorisation; the itemised claim below uses only the explicitly saved card.
      await releaseUnclaimedReturnHolds(ctx,bookingId,b,false);
      await ctx.runMutation(internal.bookings.markReturnedStatus,{bookingId});
      let holdSettlement={state:"succeeded",amount:0,reviewNeeded:false};
      if(hasReturnHoldIntents){
        holdSettlement=await refundCapturedHoldRemainders(ctx,bookingId,b,capturedHoldPlan.capturedHoldRefunds);
        await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId,capturedForDamagePence:capturedHoldPlan.capturedHoldDamagePence});
      }
      await ctx.runMutation(internal.savedCardState.markReturn,{bookingId,damageNote:damageNote?.trim()});
      await ctx.runMutation(internal.bookings.recordLateFee,{bookingId,actualReturnedAt:returned,...late,...waiver});
      const claims=await submitReturnSavedCardClaims(ctx,{token,ownerClaimToken,bookingId,booking:b,returned,damageAmount:damageKept??0,damageCoveredByDeposit:0,damageCoveredByHold:capturedHoldPlan.capturedHoldDamagePence/100,damageNote:damageNote?.trim(),claimBasis,claimItemKey,claimEvidenceIds,lateAmount:late.amount,lateReason:lateClaimReason?.trim()});
      return {ok:true,released:0,kept:capturedHoldPlan.capturedHoldDamagePence/100,lateAmount:late.amount,alreadyReleased:!!b.depositRefunded,holdRefundState:holdSettlement.state,claims};
    }
    const deposit = b.depositAmount ?? 0;
    if (!Number.isFinite(damageKept ?? 0) || (damageKept ?? 0) < 0 ||
        (damageKept ?? 0) > deposit + (b.depositHoldAmount ?? 0))
      throw new Error("The damage amount must be within the paid security payment and full authorised hold.");
    const kept = Math.max(0, Math.min(Math.round((damageKept ?? 0) * 100) / 100, deposit + (b.depositHoldAmount ?? 0)));
    if (b.depositRefunded && kept > 0 && !b.returnDecision)
      throw new Error("This security payment was already settled; a new damage deduction cannot be added here.");
    if (kept > 0 && !b.depositRefunded) {
      let holdAvailable = 0;
      const holdIntentId = b.stripeDepositIntentId ?? b.depositHoldIntentId;
      if (holdIntentId) {
        const observed = await stripe().paymentIntents.retrieve(holdIntentId);
        holdAvailable = observedHoldAmounts(b, observed).available;
      }
      returnSecurityPlan({ deposit, capturedSecurity: sources.reduce((n: number, source: any) => n + source.securityPence, 0) / 100, damage: kept, holdAvailable, holdUncaptured: 0 });
      if (!b.guestEmail) throw new Error("Customer email is required for an itemised damage notice.");
    }
    await ctx.runMutation(internal.bookings.beginReturnDecision, {
      bookingId, actualReturnedAt: returned, returnTimeEstimate: estimate, lateClaimCustody: b.lateClaimCustody, damageKept: kept, claimBasis, expectedSnapshot: returnSnapshot, damageNote: kept ? damageNote?.trim() : undefined,
      ...(kept > 0 && claimItemKey ? { claimItemKey } : {}), ...(kept > 0 && claimEvidenceIds?.length ? { claimEvidenceIds } : {}), ownerClaimAuthorizedAt,
      chargeLate,
      lateWaiverReason: !chargeLate && b.returnDecision?.lateClaimPolicyVersion !== "owner-claim-v1" && quotedLate.amount > 0 ? lateWaiverReason?.trim() : undefined,
      lateClaimReason: chargeLate && quotedLate.amount > 0 ? lateClaimReason?.trim() : undefined,
      ...capturedHoldDecision,
      inspection, sendReviewRequest,
    });
    if(!b.depositRefunded&&deposit>0&&b.returnDecision&&!b.returnDecision.legacyRefundTracked)throw new ConvexError({code:"DEPOSIT_REFUND_REVIEW",message:"This older return may already have a refund in Stripe. Review the original payment before another refund is issued."});
    await releaseUnclaimedReturnHolds(ctx,bookingId,b,hasSecurityClaim);
    if (kept > 0 && !b.depositRefunded && !b.damageNoticeSentAt) {
      const detail = (damageNote ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
      const sent = (await sendRentalContextEmail(ctx, bookingId, `rental-return:deduction:${String(bookingId)}`, {
        to: b.guestEmail,
        subject: `Db Cinema rental: itemised £${kept} damage or loss deduction`,
        html: `<h2>Rental return and security deduction</h2><p>We recorded a £${kept} deduction for the following documented reason:</p><p>${detail}</p><p>We will apply the available authorised hold first and use the refundable security payment only for any remaining amount. Reply to this email if the evidence or amount is wrong. We will not collect the same amount twice.</p>`,
      })).sent;
      if (!sent) throw new Error("The itemised deduction notice could not be delivered. No damage amount was captured; please retry after fixing email delivery.");
      await ctx.runMutation(internal.bookings.markDamageNoticeSent, { bookingId });
    }

    // Mark returned and free the inventory ledger after the deduction preflight.
    await ctx.runMutation(internal.bookings.markReturnedStatus, { bookingId });

    if (b.depositRefunded || (deposit <= 0 && !hasSecurityClaim)) {
      let holdSettlement={state:"succeeded",amount:0,reviewNeeded:false};
      if(hasReturnHoldIntents){
        holdSettlement=await refundCapturedHoldRemainders(ctx,bookingId,b,capturedHoldPlan.capturedHoldRefunds);
        await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId,capturedForDamagePence:capturedHoldPlan.capturedHoldDamagePence});
      }
      await ctx.runMutation(internal.bookings.recordLateFee, { bookingId, actualReturnedAt: returned, ...late, ...waiver });
      return { ok: true, released: b.depositRefundAmount ?? 0, kept: b.depositKept ?? 0, lateAmount: late.amount, alreadyReleased: !!b.depositRefunded,holdRefundState:holdSettlement.state };
    }
    let capturedFromHold = capturedHoldPlan.capturedHoldDamagePence/100;
    const holdIntentId = b.stripeDepositIntentId ?? b.depositHoldIntentId;
    if (holdIntentId) {
      const sb = stripe();
      const hold = await sb.paymentIntents.retrieve(holdIntentId);
      if (hold.status === "requires_capture") {
        const additionalCapture=Math.min(Math.max(0,kept-capturedFromHold),observedHoldAmounts(b,hold).available);
        if (additionalCapture > 0) {
          await sb.paymentIntents.capture(hold.id, { amount_to_capture: pence(additionalCapture), final_capture: true }, { idempotencyKey: `dbc-hold-capture-${bookingId}` });
          capturedFromHold+=additionalCapture;
        } else if (late.amount === 0) {
          await sb.paymentIntents.cancel(hold.id, {}, { idempotencyKey: `dbc-hold-release-${bookingId}` });
        }
        if (additionalCapture > 0 || late.amount === 0)
          await ctx.runMutation(internal.bookings.setHold, {
            bookingId, intentId: hold.id, status: additionalCapture ? "captured" : "released",
          });
      } else if (hold.status === "succeeded") {
        capturedFromHold = Math.max(capturedFromHold,Math.min(kept,hold.amount_received / 100));
      }
    }
    const capturedSecurity = sources.reduce((sum:number,source:any)=>sum+source.securityPence,0);
    const toRefund = returnSecurityPlan({ deposit, capturedSecurity: capturedSecurity / 100, damage: kept, holdAvailable: capturedFromHold, holdUncaptured: 0 }).depositRefund;
    const refundablePence = pence(toRefund);
    if(refundablePence>0){
      const frozen=await ctx.runMutation(internal.bookings.freezeLegacyDepositRefund,{bookingId,capturedFromHold});
      if(frozen!==refundablePence)throw Error("The frozen deposit refund no longer matches this return.");
      let receipts:RefundReceipt[]=b.depositReturnReceipts??[];
      for(const allocation of securityReturnPlan(sources,refundablePence)){
        const persist=async(receipt:RefundReceipt)=>{await ctx.runMutation(internal.bookings.recordDepositReturnReceipt,{bookingId,receipt});};
        const initial:RefundReceipt=b.depositReturnReceipts?.find((row:RefundReceipt)=>row.paymentIntentId===allocation.paymentIntentId)??{paymentIntentId:allocation.paymentIntentId,amountPence:allocation.amountPence,attemptedAt:Date.now(),status:"unknown"};
        const canonical=await ctx.runMutation(internal.bookings.recordDepositReturnReceipt,{bookingId,receipt:initial})??initial;
        const refund=await recoverApprovedRefund(stripe(),canonical,{currency:"GBP",idempotencyKey:`dbc-legacy-deposit-release-${bookingId}-${allocation.paymentIntentId}${canonical.attemptKey?`-${canonical.attemptKey}`:""}`,metadata:{dbc_deposit_return_booking:String(bookingId),dbc_deposit_return_source:allocation.paymentIntentId,dbc_deposit_return_pence:String(allocation.amountPence),...(canonical.attemptKey?{dbc_deposit_return_attempt:canonical.attemptKey}:{})},now:Date.now(),maxRefunds:100,persist});
        await persist(refund);receipts=[...receipts.filter(row=>row.paymentIntentId!==refund.paymentIntentId),refund];
        if(!["succeeded","pending"].includes(refund.status))throw new ConvexError({code:"DEPOSIT_REFUND_REVIEW",message:"The original deposit refund needs provider review before completion.",...(refund.approvalUrl?{approvalUrl:refund.approvalUrl}:{})});
      }
      const refundState=depositRefundState(receipts,refundablePence);
      if(refundState!=="succeeded"){
        let holdSettlement={state:"succeeded",amount:0,reviewNeeded:false};
        if(hasReturnHoldIntents){holdSettlement=await refundCapturedHoldRemainders(ctx,bookingId,b,capturedHoldPlan.capturedHoldRefunds);await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId,capturedForDamagePence:pence(capturedFromHold)});}
        return {ok:true,released:0,kept,lateAmount:late.amount,alreadyReleased:false,refundState,holdRefundState:holdSettlement.state};
      }
    }
    const refunded = refundablePence / 100;
    let holdSettlement={state:"succeeded",amount:0,reviewNeeded:false};
    if(hasReturnHoldIntents){holdSettlement=await refundCapturedHoldRemainders(ctx,bookingId,b,capturedHoldPlan.capturedHoldRefunds);await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId,capturedForDamagePence:pence(capturedFromHold)});}
    await ctx.runMutation(internal.bookings.markDepositReleased, { bookingId, kept, refunded, capturedFromHold, note: damageNote?.trim() });
    await ctx.runMutation(internal.bookings.recordLateFee, { bookingId, actualReturnedAt: returned, ...late, ...waiver });
    return { ok: true, released: refunded, kept, lateAmount: late.amount, alreadyReleased: false,holdRefundState:holdSettlement.state };
  },
});

async function openRentalCheckoutUrl(ctx: ActionCtx, sb: Stripe, session: Stripe.Checkout.Session, bookingId: Id<"bookings">) {
  const metadata = session.metadata ?? {};
  if (!session.url || session.payment_intent || session.setup_intent || !isCardOnlyRentalSession(session) ||
      !session.expires_at || session.expires_at * 1000 <= Date.now() ||
      !["payment", "setup", "subscription"].includes(session.mode) ||
      (metadata.membershipTier && ![MEMBERSHIP_TERMS_VERSION, PREVIOUS_MEMBERSHIP_TERMS_VERSION].includes(metadata.membershipTerms ?? ""))) return null;
  let url: URL;
  try { url = new URL(session.url); } catch { return null; }
  if (url.origin !== "https://checkout.stripe.com" || url.username || url.password ||
      !STRIPE_CHECKOUT_SESSION_PATH.test(url.pathname) || !url.pathname.endsWith(`/${session.id}`)) return null;
  const settings = await ctx.runQuery(api.settings.get, {});
  if (settings.rentalPaymentReady !== true || !rentalCheckoutReady(settings.acceptingOrders))
    return { checkoutPaused: true as const };
  await ctx.runAction(internal.sync.syncHyggloReservations, { force: true });
  const evidence = await ctx.runQuery(internal.bookings.openCheckoutResumeEvidence, { bookingId, sessionId: session.id });
  if (!evidence) return { resumeReservationUnavailable: true as const };
  if (evidence.membershipAttached && (!evidence.membershipTermsVersion || evidence.membershipTermsVersion !== metadata.membershipTerms)) return null;
  if (evidence.membershipAttached !== (session.mode === "subscription") ||
      evidence.currency.toLowerCase() !== (session.currency ?? (session.mode === "setup" ? evidence.currency : "")).toLowerCase() ||
      !Number.isSafeInteger(evidence.expectedAmountPence) || (session.amount_total ?? 0) !== evidence.expectedAmountPence ||
      evidence.securityPolicyVersion !== metadata.securityPolicyVersion ||
      evidence.securityPolicyVersion !== currentRentalSecurityPolicy(process.env)) return null;
  try {
    assertCurrentAgreement({ name: evidence.agreementName, securityHoldConsent: evidence.securityHoldConsent,
      laterChargeConsent: evidence.laterChargeConsent, deliveryAccepted: evidence.deliveryAccepted, deliveryLegs: evidence.deliveryLegs,
      documents: evidence.agreementDocs, securityPolicyVersion: evidence.securityPolicyVersion,
      cancellationProtectionEnabled: process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true" }, evidence.fulfilment);
  } catch {
    return null;
  }
  // The upstream stock refresh can outlast an expiry or a payment in another tab.
  const current = await sb.checkout.sessions.retrieve(session.id);
  if (current.id !== session.id ||
      agreementRequestFingerprint(current.metadata) !== agreementRequestFingerprint(session.metadata)) return null;
  const currentState = checkoutSessionState(current);
  if (currentState === "paid" || currentState === "expired_unpaid") return { updatedSession: current };
  if (currentState !== "open_unpaid" ||
      current.payment_intent || current.setup_intent || !isCardOnlyRentalSession(current) ||
      current.url !== session.url || current.mode !== session.mode ||
      current.amount_total !== session.amount_total || current.currency !== session.currency ||
      current.expires_at !== session.expires_at || current.expires_at * 1000 <= Date.now()) return null;
  const currentSettings = await ctx.runQuery(api.settings.get, {});
  if (currentSettings.rentalPaymentReady !== true || !rentalCheckoutReady(currentSettings.acceptingOrders))
    return { checkoutPaused: true as const };
  const currentEvidence = await ctx.runQuery(internal.bookings.openCheckoutResumeEvidence, { bookingId, sessionId: session.id });
  if (!currentEvidence || agreementRequestFingerprint(currentEvidence) !== agreementRequestFingerprint(evidence))
    return { resumeReservationUnavailable: true as const };
  return { resumeUrl: url.href };
}

export const finalize = action({
  args: { sessionId: v.string(), resumeUnpaid: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { sessionId, resumeUnpaid },
  ): Promise<{ bookingId: string | null; paid: boolean; expired?: boolean; closed?: boolean; rentalReturned?: true; membership?: string; holdStatus?: string; holdClientSecret?: string;cardSaved?:boolean;additionId?:string;verificationPending?:boolean;dateCorrectionRequired?:boolean;dateStockTransferPending?:true;savedCardReview?:true;confirmationReview?:"credit"|"insurance";inventoryReview?:boolean;swapStatus?:string;deliveryStatus?:"confirmed"|"review";extensionStatus?:"applied"|"not_applied";priceAdjustmentStatus?:"applied"|"not_applied";originalRentalCheckout?:boolean; resumeUrl?: string; checkoutPaused?: true; resumeReservationUnavailable?: true; unpaidReview?: true; unpaidReleasePending?: true }> => {
    if (!isStripeCheckoutReference(sessionId)) throw Error("Invalid checkout reference.");
    const sb = stripe();
    let session = await sb.checkout.sessions.retrieve(sessionId);
    if (session.id !== sessionId) throw Error("Checkout session identity changed.");
    const m = session.metadata ?? {};
    if (resumeUnpaid && m.bookingId && checkoutSessionState(session) === "open_unpaid" &&
        !m.pendingAdditionId && !m.rentalAdditionId && !m.addonBookingId) {
      const resume = await openRentalCheckoutUrl(ctx, sb, session, m.bookingId as Id<"bookings">);
      if (resume?.updatedSession) session = resume.updatedSession;
      else if (resume) return {
        bookingId: m.bookingId,
        paid: false,
        ...(resume.resumeUrl ? { resumeUrl: resume.resumeUrl } : {}),
        ...(resume.checkoutPaused ? { checkoutPaused: resume.checkoutPaused } : {}),
        ...(resume.resumeReservationUnavailable ? { resumeReservationUnavailable: resume.resumeReservationUnavailable } : {}),
      };
    }
    const checkoutState = checkoutSessionState(session);
    const paid = checkoutState === "paid";
    if (checkoutState === "expired_unpaid") {
      if (m.activeExchangeAttemptId) {
        const terminal = await ctx.runAction(internal.activeExchangeCheckout.verifyTerminal, { sessionId, reason: "expired" });
        if (terminal.paid) return await ctx.runAction(internal.activeExchangeCheckout.verifyPaid, { sessionId });
      }
      if (m.rentalAdditionId) {
        const addition = await ctx.runAction(internal.rentalAdditions.reconcileExpiredCheckout, { id: m.rentalAdditionId as any, sessionId });
        if (addition.result) {
          const result = addition.result;
          return { bookingId: result.bookingId, paid: true, closed: result.closed, holdStatus: result.status, holdClientSecret: result.clientSecret, additionId: m.rentalAdditionId };
        }
        return { bookingId: addition.bookingId ?? null, paid: false, expired: true };
      }
      if (m.priceAdjustmentId) {
        const adjustment = await ctx.runAction(internal.rentalPricePayments.finalize, { sessionId });
        if (adjustment.paid)
          return { bookingId: adjustment.bookingId, paid: true, priceAdjustmentStatus: adjustment.closed ? "not_applied" : "applied" };
        return { bookingId: adjustment.bookingId, paid: false, expired: adjustment.expired };
      }
      if (m.changeRequestId) {
        const extension = await ctx.runAction(internal.rentalExtensionPayments.finalize, { sessionId });
        if (extension.paid)
          return { bookingId: extension.bookingId, paid: true, extensionStatus: extension.closed ? "not_applied" : "applied" };
        return { bookingId: extension.bookingId, paid: false, expired: extension.expired };
      }
      if (m.itemSwapId) return await ctx.runAction(internal.rentalSwapPayments.finalize, { sessionId });
      if (m.rentalDeliveryQuoteId) {
        const delivery = await ctx.runAction(internal.rentalDelivery.reconcileExpiredCheckout, { id: m.rentalDeliveryQuoteId as any, sessionId });
        if (delivery.paid) return { bookingId: delivery.bookingId, paid: true, deliveryStatus: delivery.confirmed ? "confirmed" : "review" };
        return { bookingId: delivery.bookingId, paid: false, expired: delivery.expired };
      }
      const amendment = !!(m.addonBookingId || m.rentalDeliveryQuoteId || m.rentalAdditionId ||
        m.pendingAdditionId || m.priceAdjustmentId || m.changeRequestId || m.itemSwapId ||
        m.activeExchangeAttemptId || m.pickupCardBookingId);
      if (!amendment && m.bookingId) {
        const bookingId = m.bookingId as Id<"bookings">;
        if (!await canReleaseOriginalCheckout(sb, session, bookingId))
          return { bookingId: null, paid: false, originalRentalCheckout: true, unpaidReview: true };
        let released = false;
        try {
          await releasePairedExpiredCheckout(ctx, bookingId, session);
          released = await ctx.runMutation(internal.bookings.expireUnpaidPending, {
            bookingId,
            sessionId,
            sessionStatus: "expired",
            paymentStatus: "unpaid",
          });
        } catch {
          // A stock claim can temporarily fence this write. The normal
          // reconciliation worker retries it independently of this page.
          console.warn("Expired checkout still needs stock reconciliation", m.bookingId);
        }
        if (!released && !await ctx.runQuery(internal.bookings.expiredCheckoutReleaseConfirmed, { bookingId, sessionId }))
          return { bookingId: null, paid: false, originalRentalCheckout: true, unpaidReleasePending: true };
      }
      const bookingId = amendment ? m.addonBookingId ?? m.pickupCardBookingId ?? m.bookingId ?? null : null;
      return { bookingId, paid: false, expired: true, originalRentalCheckout: !amendment && !!m.bookingId };
    }
    if(m.activeExchangeAttemptId)return await ctx.runAction((internal as any).activeExchangeCheckout.verifyPaid,{sessionId});
    if(m.pickupCardBookingId){const bookingId=await recoverPickupCard(ctx,session);if(!bookingId)throw Error("This card update is no longer current. Refresh your rental account.");const b:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId:bookingId as any});return {bookingId,paid,holdStatus:b?.depositHoldStatus??"none",cardSaved:true};}
    if(m.filmFundEntryId){const r=await ctx.runAction(internal.filmFundPayments.fulfill,{sessionId});return {bookingId:null,paid:r.paid};}
    if (m.rentalDeliveryQuoteId) {
      if (paid) {
        const delivery = await ctx.runAction(internal.rentalDelivery.finalizePaid, { id: m.rentalDeliveryQuoteId as any, sessionId });
        const confirmed = delivery?.paid === true && !delivery.review && !!delivery.bookingId;
        return { bookingId: confirmed ? delivery.bookingId : m.bookingId ?? null, paid, deliveryStatus: confirmed ? "confirmed" : "review" };
      }
      return { bookingId: m.bookingId ?? null, paid };
    }
    if(m.itemSwapId)return await ctx.runAction(internal.rentalSwapPayments.finalize,{sessionId});

    if(paid&&m.rentalAdditionId){const r=await ctx.runAction(internal.rentalAdditions.finalizePaid,{id:m.rentalAdditionId as any,sessionId});return {bookingId:r.bookingId,paid,closed:r.closed,holdStatus:r.status,holdClientSecret:r.clientSecret,additionId:m.rentalAdditionId};}
    if (paid && m.pendingAdditionId) {
      const result = await ctx.runAction(internal.rentalAdditions.finalizePaid, { id: m.pendingAdditionId as any, sessionId });
      if (result.closed || result.status !== "draft_applied") {
        return { bookingId: result.bookingId, paid, closed: result.closed, holdStatus: result.status, holdClientSecret: result.clientSecret, additionId: m.pendingAdditionId };
      }
    }

    if (m.membershipTier && session.status === "complete") {
      if (!m.bookingId && !paid) return { bookingId: null, paid: false };
      await fulfillMembershipForBooking(ctx, session);
      if (!m.bookingId) return { bookingId: null, paid: paid || session.payment_status === "no_payment_required", membership: m.membershipTier };
    }

    // add-on payment → attach to the existing booking
    if (paid && m.addonBookingId) {
      const result=await fulfillLegacyAddon(ctx,session);
      return {bookingId:m.addonBookingId,paid,closed:result.closed};
    }

    // extend payment → apply the extra days to the targeted item(s)
    if (m.priceAdjustmentId) {
      if (!paid) return { bookingId: m.bookingId ?? null, paid: false };
      const adjustment = await ctx.runAction(internal.rentalPricePayments.finalize, { sessionId: session.id });
      return adjustment.paid
        ? { bookingId: adjustment.bookingId, paid: true, priceAdjustmentStatus: adjustment.closed ? "not_applied" : "applied" }
        : { bookingId: adjustment.bookingId, paid: false };
    }
    if (m.changeRequestId) {
      if (!paid) return { bookingId: m.bookingId ?? null, paid: false };
      const extension = await ctx.runAction(internal.rentalExtensionPayments.finalize, { sessionId: session.id });
      return extension.paid
        ? { bookingId: extension.bookingId, paid: true, extensionStatus: extension.closed ? "not_applied" : "applied" }
        : { bookingId: extension.bookingId, paid: false };
    }

    const bookingId = (m.bookingId as string) ?? null;
    if (paid && bookingId) {
      let confirmation: any;
      try {
        confirmation = await confirmPaidBookingWithLiveStock(
          ctx,
          bookingId as any,
          session,
        );
      } catch (error) {
        await ctx.scheduler.runAfter(60_000, internal.checkout.reconcilePendingPayments, {});
        const errorCode = error instanceof ConvexError && typeof error.data === "object" && error.data !== null
          ? (error.data as { code?: unknown }).code
          : undefined;
        const savedCardReview = errorCode === "SAVED_CARD_SETUP_UNAVAILABLE" && !m.pendingAdditionId;
        if (savedCardReview || errorCode === "STOCK_SYNC_UNAVAILABLE" || errorCode === "STOCK_CHECK_UNAVAILABLE") {
          try {
            const pending = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: bookingId as any });
            if (pending?.status === "pending_verification" && pending.verificationProvider === "didit" &&
                pending.stripeCheckoutSessionId === sessionId && typeof pending.checkoutPaidAt === "number" &&
                Number.isSafeInteger(pending.checkoutPaidAt) && pending.checkoutPaidAt > 0 &&
                !pending.cancellationDecision && !pending.returnDecision)
              return { bookingId, paid, verificationPending: true, originalRentalCheckout: !m.pendingAdditionId, ...(savedCardReview ? { savedCardReview: true as const } : {}) };
          } catch {
            // Preserve the original provider error if the paid booking cannot be
            // re-read safely; the automatic reconciliation still runs.
          }
        }
        throw error;
      }
      if (confirmation.closed) {
        if (confirmation.duplicatePayment) await refundDuplicateCheckout(ctx,session);
        return { bookingId, paid, closed: true, originalRentalCheckout: !m.pendingAdditionId, ...(confirmation.rentalReturned ? { rentalReturned: true as const } : {}) };
      }
      if (confirmation.awaitingCreditReview || confirmation.awaitingExposureReview) return {
        bookingId, paid, verificationPending: true, originalRentalCheckout: !m.pendingAdditionId,
        confirmationReview: confirmation.awaitingCreditReview ? "credit" : "insurance",
      };
      if (confirmation.awaitingVerification) {
        const hold = await authorizeHold(ctx, session);
        return { bookingId, paid, verificationPending: true, holdStatus: hold.status, holdClientSecret: hold.clientSecret, originalRentalCheckout: !m.pendingAdditionId };
      }
      if (confirmation.awaitingDateCorrection) return { bookingId, paid, verificationPending: true, dateCorrectionRequired: true, originalRentalCheckout: !m.pendingAdditionId };
      if (confirmation.dateStockTransferPending) return { bookingId, paid, verificationPending: true, dateStockTransferPending: true, originalRentalCheckout: !m.pendingAdditionId };
      if (confirmation.awaitingInventoryReview) {
        if (!confirmation.localStockReview) await ctx.scheduler.runAfter(15 * 60000, internal.checkout.confirmAfterVerification, { bookingId: bookingId as any, attempt: 1 });
        return { bookingId, paid, inventoryReview: true, originalRentalCheckout: !m.pendingAdditionId };
      }
      if (!confirmation.already) await ctx.runMutation(api.analytics.track, { type: "purchase" });
      const hold = await authorizeHold(ctx, session);
      return { bookingId, paid, holdStatus: hold.status, holdClientSecret: hold.clientSecret, originalRentalCheckout: !m.pendingAdditionId };
    }
    return { bookingId, paid };
  },
});

export const confirmAfterVerification = internalAction({
  args: { bookingId: v.id("bookings"), attempt: v.optional(v.number()) },
  handler: async (ctx, { bookingId, attempt = 0 }) => {
    const retry = async () => {
      if (attempt < 3) await ctx.scheduler.runAfter(15 * 60000, internal.checkout.confirmAfterVerification, { bookingId, attempt: attempt + 1 });
      else await ctx.runMutation(internal.bookings.markVerificationConfirmationFailure, { bookingId });
    };
    let booking: any;
    try { booking = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId }); }
    catch (error) { console.error("Paid Didit booking lookup failed", bookingId, error); await retry(); return; }
    if (!booking || !["pending_payment", "pending_verification"].includes(booking.status) || booking.verificationProvider !== "didit" ||
        booking.paidConfirmationTransitionBlocked || !bookingVerificationProvenance(booking)) return;
    if (!booking.stripeCheckoutSessionId) {
      await ctx.runMutation(internal.bookings.markVerificationConfirmationFailure, { bookingId });
      return;
    }
    let session: Stripe.Checkout.Session;
    try { session = await stripe().checkout.sessions.retrieve(booking.stripeCheckoutSessionId); }
    catch (error) { console.error("Paid Didit checkout retrieval failed", bookingId, error); await retry(); return; }
    if (session.id !== booking.stripeCheckoutSessionId || session.metadata?.bookingId !== String(bookingId) || !checkoutCompleted(session)) {
      await ctx.runMutation(internal.bookings.markVerificationConfirmationFailure, { bookingId });
      return;
    }
    let confirmation: any;
    try {
      confirmation = await confirmPaidBookingWithLiveStock(ctx, bookingId as any, session);
    } catch (error) { console.error("Paid Didit booking confirmation failed", bookingId, error); await retry(); return; }
    if (confirmation.closed) {
      if (confirmation.duplicatePayment) await refundDuplicateCheckout(ctx,session);
      return;
    }
    if (confirmation.awaitingDateCorrection || confirmation.dateStockTransferPending || confirmation.awaitingCreditReview || confirmation.awaitingExposureReview) return;
    if (confirmation.awaitingInventoryReview) {
      if (confirmation.localStockReview) return;
      if (attempt < 3) await ctx.scheduler.runAfter(15 * 60000, internal.checkout.confirmAfterVerification, { bookingId, attempt: attempt + 1 });
      else await ctx.runMutation(internal.bookings.markVerificationConfirmationFailure, { bookingId });
      return;
    }
    if (confirmation.awaitingVerification || confirmation.already) return;
    await ctx.runMutation(api.analytics.track, { type: "purchase" });
    await authorizeHold(ctx, session);
  },
});

export const recoverReplacementStockTiming = internalAction({
  args: { bookingId: v.id("bookings"), since: v.number(), attempt: v.number() },
  handler: async (ctx, { bookingId, since, attempt }) => {
    try {
      const booking = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
      if (!booking?.stripeCheckoutSessionId || booking.status !== "pending_verification" ||
          booking.checkoutReplacementTimingRetrySince !== since ||
          (booking.checkoutLocalStockStatus !== "unknown" && booking.checkoutLocalStockStatus !== "allocated_local") ||
          booking.cancellationDecision || booking.returnDecision) return;
      const session = await stripe().checkout.sessions.retrieve(booking.stripeCheckoutSessionId);
      if (session.id !== booking.stripeCheckoutSessionId || session.metadata?.bookingId !== String(bookingId) || !checkoutCompleted(session)) return;
      const result = await confirmPaidBookingWithLiveStock(ctx, bookingId, session);
      if (!result.closed && !result.awaitingInventoryReview && !result.awaitingDateCorrection && !result.awaitingCreditReview && !result.awaitingExposureReview)
        await authorizeHold(ctx, session);
    } catch (error) {
      const active = await ctx.runMutation(internal.bookings.retryReplacementStockTiming, { bookingId, since, attempt });
      if (active && attempt >= 3) console.error("Paid replacement timing recovery exhausted", bookingId, error);
    }
  },
});

/** Reconcile the separate hold after issuer authentication in the success page. */
export const syncHold = action({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<{ status: string; clientSecret?: string }> => {
    const session = await stripe().checkout.sessions.retrieve(sessionId);
    if (!checkoutCompleted(session) || !session.metadata?.bookingId)
      throw new Error("Payment has not completed");
    return authorizeHold(ctx, session);
  },
});

async function finalizeOriginalCheckoutPrerequisites(ctx: ActionCtx, bookingId: Id<"bookings">, session: Stripe.Checkout.Session) {
  if (session.metadata?.bookingId !== String(bookingId)) throw Error("Paid checkout does not match the booking.");
  if (session.metadata.pendingAdditionId) {
    const addition = await ctx.runAction(internal.rentalAdditions.finalizePaid, {
      id: session.metadata.pendingAdditionId as Id<"rental_additions">,
      sessionId: session.id,
    });
    if (addition.closed || addition.status !== "draft_applied") return false;
  }
  if (session.metadata.membershipTier) await fulfillMembershipForBooking(ctx, session);
  return true;
}

async function recoverPaidCheckoutRetry(ctx: ActionCtx, bookingId: Id<"bookings">, session: Stripe.Checkout.Session) {
  if (await finalizeOriginalCheckoutPrerequisites(ctx, bookingId, session)) {
    await confirmPaidBookingWithLiveStock(ctx, bookingId, session);
  }
}

async function reconcilePaidOriginalCheckout(ctx: ActionCtx, bookingId: Id<"bookings">, session: Stripe.Checkout.Session): Promise<"confirmed" | "pending" | "needs_review"> {
  if (!await finalizeOriginalCheckoutPrerequisites(ctx, bookingId, session)) return "needs_review";
  const result = await confirmPaidBookingWithLiveStock(ctx, bookingId, session);
  if (result.closed) {
    if (result.duplicatePayment) await refundDuplicateCheckout(ctx,session);
    console.error("Paid checkout was already closed", bookingId);
    return "needs_review";
  }
  if (result.awaitingExposureReview || result.dateStockTransferPending) return "pending";
  if (result.awaitingDateCorrection || result.awaitingCreditReview) return "needs_review";
  if (result.awaitingInventoryReview) {
    await ctx.scheduler.runAfter(15 * 60_000, internal.checkout.confirmAfterVerification, { bookingId, attempt: 1 });
    return "needs_review";
  }
  try { await authorizeHold(ctx, session); }
  catch (error) { console.error("Card hold authorization failed during reconciliation", error); await alertSecurityHoldFailure(ctx, session, "reconciliation_error"); }
  return result.awaitingVerification ? "pending" : "confirmed";
}

export const expireCheckoutAtPickup = internalAction({
  args: { bookingId: v.id("bookings"), sessionId: v.string(), attempt: v.number() },
  handler: async (ctx, { bookingId, sessionId, attempt }) => {
    try {
      const pending = await ctx.runQuery(internal.bookings.pendingCheckoutAtPickup, { bookingId, sessionId });
      if (!pending) return;
      if (pending.pickupAt > Date.now()) {
        await ctx.scheduler.runAfter(pending.pickupAt - Date.now(), internal.checkout.expireCheckoutAtPickup, { bookingId, sessionId, attempt });
        return;
      }
      const sb = stripe();
      const session = await sb.checkout.sessions.retrieve(sessionId);
      if (session.id !== sessionId || session.metadata?.bookingId !== String(bookingId)) throw Error("Checkout session does not match the booking.");
      const result = await expireUnpaidCheckout(ctx, sb, bookingId, session);
      if (result.paidSession) {
        await reconcilePaidOriginalCheckout(ctx, bookingId, result.paidSession);
        return;
      }
      if (!result.expired && ["open_unpaid", "expired_unpaid"].includes(checkoutSessionState(result.session)))
        throw Error("Checkout expiry is not yet reconciled.");
    } catch (error) {
      console.error("Pickup checkout expiry needs retry", bookingId, error);
      if (attempt < 3) await ctx.scheduler.runAfter((attempt + 1) * 60_000, internal.checkout.expireCheckoutAtPickup, { bookingId, sessionId, attempt: attempt + 1 });
    }
  },
});

/** Stripe is authoritative for abandoned checkouts. A delayed webhook must
 * never cause a paid booking to be age-expired or its stock hold to be released. */
export const reconcilePendingPayments = internalAction({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ checked: number; confirmed: number; expired: number; failures: number }> => {
    if (!process.env.STRIPE_SECRET_KEY) return { checked: 0, confirmed: 0, expired: 0, failures: 0 };
    const batch: { page: { bookingId: any; sessionId: string | null; createdAt: number; pickupAt?: number | null }[]; isDone: boolean; continueCursor: string } =
      await ctx.runQuery(internal.bookings.pendingCheckoutSessions, args.cursor ? { cursor: args.cursor } : {});
    const pending = batch.page;
    const sb = stripe();
    const now = Date.now();
    let confirmed = 0, expired = 0, failures = 0;
    for (const booking of pending) {
      try {
        if (!booking.sessionId) {
          if (booking.createdAt < now - 45 * 60 * 1000 &&
              await ctx.runMutation(internal.bookings.expireUnpaidPending, { bookingId: booking.bookingId })) expired++;
          continue;
        }
        const session = await sb.checkout.sessions.retrieve(booking.sessionId);
        if (session.id !== booking.sessionId || session.metadata?.bookingId !== booking.bookingId) {
          console.error("Checkout reconciliation found a booking/session mismatch", booking.bookingId);
          failures++;
          continue;
        }
        const providerState = checkoutSessionState(session);
        const pickupElapsed = typeof booking.pickupAt === "number" && Number.isSafeInteger(booking.pickupAt) && booking.pickupAt <= now;
        const checkoutAgeElapsed = (session.created ? session.created * 1000 : booking.createdAt) < now - 45 * 60_000;
        let paidSession = providerState === "paid" ? session : null;
        if (providerState === "expired_unpaid" || (providerState === "open_unpaid" && (pickupElapsed || checkoutAgeElapsed))) {
          const result = await expireUnpaidCheckout(ctx, sb, booking.bookingId, session);
          paidSession = result.paidSession;
          if (result.expired) expired++;
        }
        if (paidSession) {
          const outcome = await reconcilePaidOriginalCheckout(ctx, booking.bookingId, paidSession);
          if (outcome === "confirmed") confirmed++;
          if (outcome === "needs_review") failures++;
        }
        // A completed but unpaid session may still be processing; leave it pending.
      } catch (error) {
        console.error("Checkout reconciliation could not determine payment status", booking.bookingId, error);
        failures++;
      }
    }
    if (!batch.isDone) await ctx.scheduler.runAfter(0, internal.checkout.reconcilePendingPayments, { cursor: batch.continueCursor });
    return { checked: pending.length, confirmed, expired, failures };
  },
});

/** A disputed late charge must not keep an otherwise unused security hold. */
export const releasePausedLateHold = internalAction({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const late: any = await ctx.runQuery(internal.bookings.lateFeeContext, { bookingId });
    if (!late || late.lateFeeStatus !== "paused" || late.depositKept > 0 || !late.stripeDepositIntentId) return;
    const sb = stripe();
    const hold = await sb.paymentIntents.retrieve(late.stripeDepositIntentId);
    if (hold.status === "requires_capture") {
      await sb.paymentIntents.cancel(hold.id, {}, { idempotencyKey: `dbc-disputed-late-release-${bookingId}` });
      await ctx.runMutation(internal.bookings.setHold, { bookingId, intentId: hold.id, status: "released" });
    }
  },
});

/**
 * STAGED Stripe webhook handler (called by convex/http.ts on POST /stripe-webhook).
 * Confirms bookings server-side so a paid booking is never left unconfirmed if the
 * customer closes the tab before the success page runs finalize().
 * ACTIVATION (2 steps, both required):
 *   1. In Stripe, subscribe this deployment's /stripe-webhook endpoint to the event types
 *      routed below: checkout.session.completed, checkout.session.async_payment_succeeded,
 *      checkout.session.async_payment_failed, checkout.session.expired,
 *      customer.subscription.created, customer.subscription.updated, customer.subscription.deleted,
 *      customer.subscription.paused, customer.subscription.resumed, invoice.paid,
 *      invoice.payment_failed, invoice.payment_action_required, credit_note.created,
 *      credit_note.updated, credit_note.voided, refund.created, refund.updated, refund.failed,
 *      payment_intent.amount_capturable_updated, payment_intent.requires_action,
 *      payment_intent.succeeded, payment_intent.processing,
 *      payment_intent.payment_failed, payment_intent.canceled,
 *      charge.dispute.created, charge.dispute.updated, and charge.dispute.closed.
 *      Copy the endpoint's signing secret.
 *   2. `npx convex env set STRIPE_WEBHOOK_SECRET whsec_...`
 * Until the secret is set this returns false (no-op) and the success-page finalize() still
 * confirms bookings — so deploying this is safe and non-breaking.
 */
async function captureOriginalCheckoutSuccessReceipt(ctx: ActionCtx, intent: Stripe.PaymentIntent, event: Stripe.Event) {
  const bookingId = intent.metadata.bookingId;
  const evidence = { bookingId, paymentIntentId: intent.id, amountPence: intent.amount_received, succeededAt: event.created * 1000 };
  const target = await ctx.runQuery(internal.bookings.stripeCheckoutSuccessTarget, evidence);
  if (!target || target.recorded) return;
  if (!target.sessionId) throw Error("The rental checkout is not bound yet.");
  const session = await stripe().checkout.sessions.retrieve(target.sessionId);
  const paymentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (session.id !== target.sessionId || session.mode !== "payment" || session.livemode !== event.livemode ||
      session.currency !== "gbp" || session.amount_total !== evidence.amountPence ||
      session.metadata?.bookingId !== bookingId || session.metadata.rentalPaidPence !== intent.metadata.rentalPaidPence ||
      session.metadata.pendingAdditionId || session.metadata.rentalAdditionId || session.metadata.membershipCheckoutId) return;
  if (!paymentId && session.status === "open") throw Error("The rental payment is not visible on its checkout yet.");
  if (paymentId !== intent.id) return;
  await ctx.runMutation(internal.bookings.recordStripeCheckoutSuccessReceipt, {
    ...evidence, bookingId: target.bookingId, sessionId: session.id, eventId: event.id, livemode: event.livemode,
  });
}

async function captureDeliverySuccessReceipt(ctx: ActionCtx, intent: Stripe.PaymentIntent, event: Stripe.Event) {
  const { rentalDeliveryQuoteId, bookingId, cardDuePence, creditAppliedPence } = intent.metadata;
  const creditPence = Number(creditAppliedPence);
  if (!rentalDeliveryQuoteId || !bookingId || cardDuePence !== String(intent.amount_received) ||
      !/^\d+$/.test(creditAppliedPence ?? "") || !Number.isSafeInteger(creditPence)) return;
  const evidence = {
    quoteId: rentalDeliveryQuoteId, bookingId, paymentIntentId: intent.id, amountPence: intent.amount_received,
    creditPence, succeededAt: event.created * 1000, eventId: event.id, livemode: event.livemode,
  };
  const target = await ctx.runQuery(internal.rentalOperationPaymentReceipts.deliveryTarget, evidence);
  if (!target || target.recorded) return;
  if (!target.sessionId) throw Error("The delivery checkout is not bound yet.");
  const session = await stripe().checkout.sessions.retrieve(target.sessionId);
  const paymentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (session.id !== target.sessionId || session.mode !== "payment" || session.livemode !== event.livemode ||
      session.currency !== "gbp" || session.amount_total !== evidence.amountPence ||
      session.metadata?.purpose !== "rental_delivery" || session.metadata.rentalDeliveryQuoteId !== rentalDeliveryQuoteId ||
      session.metadata.bookingId !== bookingId || session.metadata.cardDuePence !== cardDuePence ||
      session.metadata.creditAppliedPence !== creditAppliedPence) return;
  if (!paymentId && session.status === "open") throw Error("The delivery payment is not visible on its checkout yet.");
  if (paymentId !== intent.id) return;
  await ctx.runMutation(internal.rentalOperationPaymentReceipts.recordDeliverySuccess, {
    ...evidence, quoteId: target.quoteId, sessionId: session.id,
  });
}

async function captureExtensionSuccessReceipt(ctx: ActionCtx, intent: Stripe.PaymentIntent, event: Stripe.Event) {
  const { changeRequestId, cardDuePence, creditAppliedPence } = intent.metadata;
  const creditPence = Number(creditAppliedPence);
  if (!changeRequestId || cardDuePence !== String(intent.amount_received) ||
      !/^\d+$/.test(creditAppliedPence ?? "") || !Number.isSafeInteger(creditPence)) return;
  const evidence = {
    requestId: changeRequestId, paymentIntentId: intent.id, amountPence: intent.amount_received,
    creditPence, succeededAt: event.created * 1000, eventId: event.id, livemode: event.livemode,
  };
  const target = await ctx.runQuery(internal.rentalOperationPaymentReceipts.extensionTarget, evidence);
  if (!target || target.recorded) return;
  if (!target.sessionId) throw Error("The extension checkout is not bound yet.");
  const session = await stripe().checkout.sessions.retrieve(target.sessionId);
  const paymentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (session.id !== target.sessionId || session.mode !== "payment" || session.livemode !== event.livemode ||
      session.currency !== "gbp" || session.amount_total !== evidence.amountPence ||
      session.metadata?.changeRequestId !== changeRequestId || session.metadata.cardDuePence !== cardDuePence ||
      session.metadata.creditAppliedPence !== creditAppliedPence) return;
  if (!paymentId && session.status === "open") throw Error("The extension payment is not visible on its checkout yet.");
  if (paymentId !== intent.id) return;
  await ctx.runMutation(internal.rentalOperationPaymentReceipts.recordExtensionSuccess, {
    ...evidence, requestId: target.requestId, sessionId: session.id,
  });
}

export const stripeWebhook = internalAction({
  args: { body: v.string(), sig: v.string() },
  handler: async (ctx, { body, sig }): Promise<boolean> => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret || !sig) return false; // not configured yet — finalize() covers confirmation
    let event: Stripe.Event;
    try {
      event = stripe().webhooks.constructEvent(body, sig, secret);
    } catch {
      return false; // bad signature
    }
    const claim = await claimStripeEvent(ctx, event);
    if (claim === "duplicate") return true;
    if (claim === "in_flight") return false;
    let ok = false;
    try { ok = await processStripeEvent(ctx, event); return ok; }
    finally { await finishStripeEvent(ctx, event.id, ok); }
  },
});

/** Ledger failures never drop a signed event; the branch-level guards still dedupe. */
const stripeEventId = (id: unknown): id is string => typeof id === "string" && /^evt_[A-Za-z0-9_]{1,200}$/.test(id);

async function claimStripeEvent(ctx: ActionCtx, event: Stripe.Event) {
  if (!stripeEventId(event.id)) return "process" as const;
  try { return await ctx.runMutation(internal.stripeWebhookEvents.claim, { eventId: event.id, type: event.type }); }
  catch (error) { console.error("Stripe event ledger unavailable", event.id, error); return "process" as const; }
}

async function finishStripeEvent(ctx: ActionCtx, eventId: string, ok: boolean) {
  if (!stripeEventId(eventId)) return;
  try { await ctx.runMutation(internal.stripeWebhookEvents.finish, { eventId, ok }); }
  catch (error) { console.error("Stripe event ledger could not record outcome", eventId, error); }
}

async function processStripeEvent(ctx: ActionCtx, event: Stripe.Event): Promise<boolean> {
    if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed" ||
        event.type === "charge.dispute.funds_withdrawn" || event.type === "charge.dispute.funds_reinstated") {
      const dispute = event.data.object as Stripe.Dispute;
      const disputeCharge = dispute.charge;
      const chargeId = typeof disputeCharge === "string" ? disputeCharge : disputeCharge?.id;
      let intent = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
      if (!intent && typeof disputeCharge === "object" && disputeCharge) {
        const chargeIntent = disputeCharge.payment_intent;
        intent = typeof chargeIntent === "string" ? chargeIntent : chargeIntent?.id;
      }
      let paymentLookupFailed = false;
      if (!intent && chargeId && /^ch_[A-Za-z0-9_]{1,196}$/.test(chargeId)) {
        try {
          const charge = typeof disputeCharge === "object" && disputeCharge ? disputeCharge : await stripe().charges.retrieve(chargeId);
          const chargeIntent = charge.payment_intent;
          intent = typeof chargeIntent === "string" ? chargeIntent : chargeIntent?.id;
        } catch {
          paymentLookupFailed = true;
        }
      }
      await ctx.runMutation((internal as any).stripeDisputes.record, {
        eventId: event.id, eventType: event.type, paymentIntentId: intent ?? undefined, chargeId: chargeId ?? undefined, paymentLookupFailed,
        disputeId: dispute.id, status: dispute.status ?? undefined, reason: dispute.reason ?? undefined,
        eventCreatedAt: event.created,
      });
      return true;
    }
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data.object as Stripe.Checkout.Session;
      const m = s.metadata ?? {};
      if(m.activeExchangeAttemptId){if(checkoutCompleted(s))await ctx.runAction((internal as any).activeExchangeCheckout.verifyPaid,{sessionId:s.id});return true;}
      if(m.pickupCardBookingId){await recoverPickupCard(ctx,await stripe().checkout.sessions.retrieve(s.id));return true;}
      if(m.filmFundEntryId){await ctx.runAction(internal.filmFundPayments.fulfill,{sessionId:s.id});return true;}
      if(m.rentalDeliveryQuoteId){if(checkoutCompleted(s))await ctx.runAction(internal.rentalDelivery.finalizePaid,{id:m.rentalDeliveryQuoteId as any,sessionId:s.id});return true;}
      if(m.itemSwapId){if(checkoutCompleted(s))await ctx.runAction(internal.rentalSwapPayments.finalize,{sessionId:s.id});return true;}
      if (m.membershipTier && !m.bookingId) {
        const client = stripe();
        const current = await client.checkout.sessions.retrieve(s.id);
        if (current.id !== s.id || current.mode !== "subscription" || current.metadata?.membershipTier !== m.membershipTier ||
          current.metadata?.membershipCheckoutId !== m.membershipCheckoutId || current.metadata?.bookingId)
          throw Error("Stripe membership checkout identity changed.");
        await fulfillMembership(ctx, current);
        return true;
      }
      const pi = await checkoutPaymentIntent(s);
      if (m.membershipTier) await fulfillMembershipForBooking(ctx, s);
      if (checkoutCompleted(s)) {
        if(m.rentalAdditionId){await ctx.runAction(internal.rentalAdditions.finalizePaid,{id:m.rentalAdditionId as any,sessionId:s.id});return true;}
        if(m.pendingAdditionId){const r=await ctx.runAction(internal.rentalAdditions.finalizePaid,{id:m.pendingAdditionId as any,sessionId:s.id});if(r.closed||r.status!=="draft_applied")return true;}
        if (m.bookingId) {
          const confirmation = await confirmPaidBookingWithLiveStock(ctx, m.bookingId as any, s);
          if (confirmation.closed) {if(confirmation.duplicatePayment)await refundDuplicateCheckout(ctx,s);return true;}
          if (confirmation.awaitingDateCorrection || confirmation.dateStockTransferPending || confirmation.awaitingCreditReview || confirmation.awaitingExposureReview) return true;
          if (confirmation.awaitingInventoryReview) {
            await ctx.scheduler.runAfter(15 * 60000, internal.checkout.confirmAfterVerification, { bookingId: m.bookingId as any, attempt: 1 });
            return true;
          }
          try { await authorizeHold(ctx, s); }
          catch (e) { console.error("Card hold authorization failed", e); }
        } else if (m.addonBookingId) {
          await fulfillLegacyAddon(ctx,s);
        } else if (m.priceAdjustmentId) {
          await ctx.runAction(internal.rentalPricePayments.finalize,{sessionId:s.id});
        } else if (m.changeRequestId) {
          await ctx.runAction(internal.rentalExtensionPayments.finalize, { sessionId: s.id });
        }
      }
    }
    if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const s = event.data.object as Stripe.Checkout.Session;
      if(s.metadata?.activeExchangeAttemptId){await ctx.runAction((internal as any).activeExchangeCheckout.verifyTerminal,{sessionId:s.id,reason:event.type==="checkout.session.expired"?"expired":"failed"});return true;}
      if(s.metadata?.itemSwapId){
        if(event.type==="checkout.session.async_payment_failed"&&typeof s.amount_total==="number"&&typeof s.currency==="string"){
          const recorded=await ctx.runMutation(internal.rentalSwapState.asyncPaymentFailed,{id:s.metadata.itemSwapId as any,sessionId:s.id,amountPence:s.amount_total,currency:s.currency});
          if(recorded?.recorded)await ctx.runAction(internal.rentalSwapPayments.reconcileAsyncPaymentFailure,{id:s.metadata.itemSwapId as any});
        }
        return true;
      }
      if (s.metadata?.rentalDeliveryQuoteId) {
        if (event.type === "checkout.session.expired") await ctx.runAction(internal.rentalDelivery.expire, { id: s.metadata.rentalDeliveryQuoteId as any, sessionId: s.id });
        else await ctx.runAction(internal.rentalDelivery.markFailed, { id: s.metadata.rentalDeliveryQuoteId as any, sessionId: s.id });
        return true;
      }
      if (s.metadata?.bookingId) {
        const client = stripe();
        const current = await client.checkout.sessions.retrieve(s.id);
        const expectedStatus = event.type === "checkout.session.expired" ? "expired" : "complete";
        const unpaid = expectedStatus === "expired" ? checkoutSessionState(current) === "expired_unpaid" :
          current.status === "complete" && current.payment_status === "unpaid";
        if (current.id !== s.id || current.metadata?.bookingId !== s.metadata.bookingId || !unpaid) return true;
        if (!await canReleaseOriginalCheckout(client, current, s.metadata.bookingId as Id<"bookings">)) return true;
        // The paired protocol only releases provider-confirmed expired
        // sessions. A failed async payment is not an expired session.
        if (expectedStatus === "expired") await releasePairedExpiredCheckout(ctx, s.metadata.bookingId, current);
        await ctx.runMutation(internal.bookings.expireUnpaidPending, {
          bookingId: s.metadata.bookingId as any,
          sessionId: current.id,
          sessionStatus: expectedStatus,
          paymentStatus: "unpaid",
        });
        return true;
      }
    }
    if (["payment_intent.amount_capturable_updated","payment_intent.payment_failed","payment_intent.canceled"].includes(event.type)) {
      const intent=event.data.object as Stripe.PaymentIntent;
      if(intent.metadata?.purpose==="pickup_security_hold"&&intent.metadata.bookingId){
        await ctx.runAction(internal.holdRenewal.reconcilePickupWebhook,{bookingId:intent.metadata.bookingId as any,intentId:intent.id});
      }
      if(intent.metadata?.purpose==="security_hold_renewal"&&intent.metadata.bookingId){
        await ctx.runAction(internal.holdRenewal.reconcileRenewalWebhook,{bookingId:intent.metadata.bookingId as any,intentId:intent.id});
      }
    }
    if (["payment_intent.amount_capturable_updated", "payment_intent.requires_action", "payment_intent.processing", "payment_intent.payment_failed", "payment_intent.canceled", "payment_intent.succeeded"].includes(event.type)) {
      const intent = event.data.object as Stripe.PaymentIntent;
      if (intent.metadata?.purpose === "refundable_security_hold" && intent.metadata.bookingId) {
        await ctx.runAction(internal.checkout.reconcileSecurityHoldWebhook, {
          bookingId: intent.metadata.bookingId as any,
          intentId: intent.id,
        });
      }
    }
    if (["payment_intent.succeeded","payment_intent.processing","payment_intent.payment_failed","payment_intent.canceled"].includes(event.type)) {
      const intent=event.data.object as Stripe.PaymentIntent;
      if(intent.metadata?.purpose==="rental_saved_card_charge"&&intent.metadata.securityChargeId)
        await ctx.runAction(internal.securityCharges.reconcileWebhook,{id:intent.metadata.securityChargeId,intentId:intent.id});
      const signedPositivePayment = event.type === "payment_intent.succeeded" && intent.object === "payment_intent" &&
          !event.account && typeof event.livemode === "boolean" && intent.livemode === event.livemode &&
          intent.status === "succeeded" && intent.currency === "gbp" && /^pi_[A-Za-z0-9_]+$/.test(intent.id) &&
          /^evt_[A-Za-z0-9_]+$/.test(event.id) && Number.isSafeInteger(event.created) && event.created > 0 &&
          Number.isSafeInteger(intent.amount_received) && intent.amount_received > 0;
      if (signedPositivePayment && intent.metadata?.purpose === "rental_saved_card_charge" &&
          intent.metadata.securityChargeId && intent.metadata.bookingId)
        await ctx.runAction(internal.securityCharges.capturePaymentSuccessEvidence, {
          id: intent.metadata.securityChargeId, bookingId: intent.metadata.bookingId,
          intentId: intent.id, eventId: event.id, succeededAt: event.created * 1000,
          amountPence: intent.amount_received, livemode: event.livemode,
        });
      if (signedPositivePayment &&
          intent.metadata?.rentalAdditionId && intent.metadata.bookingId &&
          intent.metadata.cardDuePence === String(intent.amount_received) && /^\d+$/.test(intent.metadata.creditAppliedPence ?? "")) {
        const creditPence = Number(intent.metadata.creditAppliedPence);
        if (Number.isSafeInteger(creditPence))
          await ctx.runAction(internal.rentalAdditions.captureStripeSuccessReceipt, {
            additionId: intent.metadata.rentalAdditionId, bookingId: intent.metadata.bookingId,
            paymentIntentId: intent.id, eventId: event.id, succeededAt: event.created * 1000,
            amountPence: intent.amount_received, creditPence, livemode: event.livemode,
          });
      }
      if (signedPositivePayment && intent.metadata?.bookingId && !intent.metadata.rentalAdditionId &&
          !intent.metadata.pendingAdditionId && !intent.metadata.membershipCheckoutId && !intent.metadata.purpose &&
          intent.metadata.rentalPaidPence === String(intent.amount_received))
        await captureOriginalCheckoutSuccessReceipt(ctx, intent, event);
      if (signedPositivePayment && intent.metadata?.purpose === "rental_delivery")
        await captureDeliverySuccessReceipt(ctx, intent, event);
      if (signedPositivePayment && intent.metadata?.changeRequestId && !intent.metadata.purpose)
        await captureExtensionSuccessReceipt(ctx, intent, event);
    }
    if (["refund.created","refund.updated","refund.failed"].includes(event.type)) {
      const snapshot = event.data.object as Stripe.Refund;
      const refund=await stripe().refunds.retrieve(snapshot.id);
      if(refund.metadata?.dbc_deposit_return_booking)await ctx.runAction(internal.checkout.reconcileDepositRefund,{refundId:refund.id});
      const feePayment = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
      if (feePayment) await ctx.runAction(internal.securityCharges.refundWebhook, {paymentIntentId:feePayment});
      if (feePayment && refund.created && refund.status) {
        const payment = await stripe().paymentIntents.retrieve(feePayment);
        const signedPayment = typeof snapshot.payment_intent === "string" ? snapshot.payment_intent : snapshot.payment_intent?.id;
        const previousRefundStatus = event.type === "refund.updated" ? event.data.previous_attributes?.status : undefined;
        // A later read can show a refund as succeeded while the signed event itself still reports pending.
        const datedSuccess = event.type === "refund.created" ||
          (event.type === "refund.updated" && (previousRefundStatus === "pending" || previousRefundStatus === "requires_action"));
        const stripeSuccess = datedSuccess && !event.account && typeof event.livemode === "boolean" &&
          /^evt_[A-Za-z0-9_]+$/.test(event.id) && Number.isSafeInteger(event.created) && event.created >= refund.created &&
          /^re_[A-Za-z0-9_]+$/.test(refund.id) && snapshot.id === refund.id && snapshot.created === refund.created && signedPayment === feePayment &&
          snapshot.status === "succeeded" && refund.status === "succeeded" && payment.id === feePayment &&
          payment.livemode === event.livemode && payment.currency === "gbp" && snapshot.currency === "gbp" &&
          refund.currency === "gbp" && Number.isSafeInteger(refund.amount) && refund.amount > 0 && snapshot.amount === refund.amount
            ? { eventId: event.id, succeededAt: event.created * 1000, amountPence: refund.amount, livemode: event.livemode }
            : undefined;
        const sourceHints = ([
          ["rental_additions", payment.metadata?.rentalAdditionId],
          ["booking_change_requests", payment.metadata?.changeRequestId],
          ["rental_price_adjustments", payment.metadata?.priceAdjustmentId],
          ["rental_delivery_quotes", payment.metadata?.rentalDeliveryQuoteId],
          ["rental_item_swaps", payment.metadata?.itemSwapId],
        ] as const).flatMap(([table, id]) => id ? [{ table, id }] : []);
        await ctx.runMutation(internal.cancellationRefundAlerts.observe, {
          paymentIntentId: feePayment, refundId: refund.id, status: refund.status, createdAt: refund.created * 1000,
          ...(payment.metadata?.bookingId ? { bookingHint: payment.metadata.bookingId } : {}),
          ...(sourceHints.length ? { sourceHints } : {}),
          ...(stripeSuccess ? { stripeSuccess } : {}),
        });
      }
      await reconcileFullyRefundedMembership(ctx,refund);
      await ctx.runAction(internal.filmFundPayments.reconcileRefund,{refundId:refund.id});
      if(refund.metadata?.rentalRefundId)await ctx.runAction(internal.checkout.reconcileRentalRefund,{refundId:refund.id});
    }
    // Retrieve current state: delayed webhook snapshots must not re-enable a canceled subscription.
    if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed"].includes(event.type)) {
      const snapshot = event.data.object as Stripe.Subscription;
      const current = await stripe().subscriptions.retrieve(snapshot.id);
      await syncStripeMembership(ctx, current, current.metadata.membershipCheckoutId);
    }
    if (["credit_note.created","credit_note.updated","credit_note.voided"].includes(event.type)) {
      const note=event.data.object as Stripe.CreditNote;
      const invoice=await stripe().invoices.retrieve(typeof note.invoice==="string"?note.invoice:note.invoice.id);
      const parent=invoice.parent?.subscription_details?.subscription;const subId=typeof parent==="string"?parent:parent?.id;
      if(subId){const sub=await stripe().subscriptions.retrieve(subId);if(process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 === "enabled")await grantStripeMembershipInvoice(ctx,invoice,sub);else await reconcileMembershipCreditNotes(ctx,invoice,sub);}
    }
    if (["invoice.paid", "invoice.payment_failed", "invoice.payment_action_required"].includes(event.type)) {
      const invoice = await stripe().invoices.retrieve((event.data.object as Stripe.Invoice).id);
      if (invoice.metadata?.purpose === "rental_saved_card_excess_invoice") {
        if (event.type === "invoice.paid") {
          await ctx.runAction(internal.securityCharges.reconcileExcessInvoicePayment, { invoiceId: invoice.id });
        }
        return true;
      }
      const parent = invoice.parent?.subscription_details?.subscription;
      const subId = typeof parent === "string" ? parent : parent?.id;
      if (subId) {
        const sub = await stripe().subscriptions.retrieve(subId);
        await syncStripeMembership(ctx, sub, sub.metadata.membershipCheckoutId);
        if (event.type === "invoice.paid") await grantStripeMembershipInvoice(ctx, invoice, sub);
      }
    }
    return true;
}

/** Safety net for membership perks: reconcile every subscriber's membershipActive/tier against the
 *  REAL Stripe subscription so perks lapse with billing even when the Stripe webhook isn't configured.
 *  Runs on a cron. Stripe outage/transient errors leave the flag untouched (fail-safe, retried next run). */
export const reconcileMemberships = internalAction({
  args: {},
  handler: async (ctx): Promise<{ checked: number; changed: number }> => {
    if (!process.env.STRIPE_SECRET_KEY) return { checked: 0, changed: 0 };
    const subs: any[] = await ctx.runQuery(internal.accounts._listSubscribers, {});
    const sb = stripe();
    let changed = 0;
    for (const s of subs) {
      let sub: Stripe.Subscription | null = null;
      try {
        sub = await sb.subscriptions.retrieve(s.subscriptionId);
      } catch (e: any) {
        if (e?.code === "resource_missing") sub = null; // deleted at Stripe → deactivate
        else continue; // transient error — leave as-is, retry next cron
      }
      if (!sub) {
        const applied = await ctx.runMutation(internal.accounts._applyMembershipReconcile, { accountId: s.accountId, subscriptionId: s.subscriptionId, active: false });
        if (applied) changed++;
        continue;
      }
      try {
        await syncStripeMembership(ctx, sub, sub.metadata.membershipCheckoutId);
        // Catch up paid invoices independently of delivery of webhooks, newest first.
        const invoices = await sb.invoices.list({ subscription: sub.id, status: "paid", limit: 100 });
        for (const invoice of invoices.data) await grantStripeMembershipInvoice(ctx, invoice, sub);
        changed++;
      } catch (e) { console.error("Membership reconciliation will retry", sub.id, e); }
    }
    return { checked: subs.length, changed };
  },
});

/**
 * Customer self-service cancellation (Phase 3). Gated behind CUSTOMER_BOOKING_ACTIONS=true.
 *  - At least CANCELLATION_FULL_REFUND_DAYS London days before start → full cash refund.
 *  - Closer to start → security payment refunded + CANCELLATION_CREDIT_DAYS-day store credit.
 *  - pending_payment (nothing charged) → just cancel + release holds.
 * Only site-sourced bookings; never touches Hygglo-mirrored reservations.
 */
async function releaseUnclaimedReturnHolds(ctx:any,bookingId:any,b:any,hasSecurityClaim:boolean) {
  const primaryIntentId=b.stripeDepositIntentId??b.depositHoldIntentId;
  const ids=[primaryIntentId,b.depositHoldRenewalIntentId,...(b.depositHoldPreviousIntentIds??[])].filter((id):id is string=>!!id);
  if(!ids.length)return;
  const previousIds=new Set<string>(b.depositHoldPreviousIntentIds??[]),sb=stripe();
  for(const id of [...new Set(ids)]){
    if(hasSecurityClaim&&id===primaryIntentId)continue;
    let hold=await sb.paymentIntents.retrieve(id);
    if(hold.status==="succeeded"||hold.amount_received>0)continue; // captured funds are handled through the audited refund path.
    if(["requires_capture","requires_action","requires_confirmation","requires_payment_method"].includes(hold.status))
      hold=await sb.paymentIntents.cancel(id,{}, {idempotencyKey:`dbc-return-release-${bookingId}-${id}`});
    if(hold.status!=="canceled"||hold.amount_received>0)
      throw new RefundReviewRequired("An uncaptured security authorisation is still processing. Retry the saved return after checking Stripe.");
    if(id===primaryIntentId)await ctx.runMutation(internal.bookings.setHold,{bookingId,intentId:id,status:"released"});
    else if(previousIds.has(id))await ctx.runMutation(internal.bookings.clearPreviousHold,{bookingId,intentId:id});
    else if(id===b.depositHoldRenewalIntentId&&primaryIntentId)await ctx.runMutation(internal.bookings.setRenewalResult,{bookingId,oldIntentId:primaryIntentId,intentId:id,status:"released"});
  }
}

/** A claim may use the current authorization, but never needs superseded or in-flight replacements. */
async function releaseAuxiliaryReturnHolds(ctx:any,bookingId:any,b:any) {
  const primaryIntentId=b.stripeDepositIntentId??b.depositHoldIntentId;
  const renewalIntentId=b.depositHoldRenewalIntentId;
  const previousIds=new Set<string>(b.depositHoldPreviousIntentIds??[]);
  const ids=[...new Set([renewalIntentId,...previousIds].filter((id):id is string=>!!id&&id!==primaryIntentId))];
  if(!ids.length)return;
  const sb=stripe();
  for(const id of ids){
    let hold=await sb.paymentIntents.retrieve(id);
    if(hold.status==='succeeded'||hold.amount_received>0)
      throw new RefundReviewRequired('A superseded or renewed security authorisation has captured funds. Review it before finishing this return.');
    if(['requires_capture','requires_action','requires_confirmation','requires_payment_method'].includes(hold.status))
      hold=await sb.paymentIntents.cancel(id,{}, {idempotencyKey:`dbc-return-release-aux-${bookingId}-${id}`});
    if(hold.status!=='canceled'||hold.amount_received>0)
      throw Error('A superseded or renewed security hold is still unresolved. Retry this saved return after checking the provider status.');
    if(previousIds.has(id))await ctx.runMutation(internal.bookings.clearPreviousHold,{bookingId,intentId:id});
    if(id===renewalIntentId&&primaryIntentId)
      await ctx.runMutation(internal.bookings.setRenewalResult,{bookingId,oldIntentId:primaryIntentId,intentId:id,status:'released'});
  }
}

async function releaseBookingHolds(ctx: any, bookingId: any, b: any) {
  const sb = stripe();
  const primaryIntentId=b.stripeDepositIntentId??b.depositHoldIntentId;
  const previousIds=new Set<string>(b.depositHoldPreviousIntentIds??[]);
  const ids = [...new Set([
    primaryIntentId,
    b.depositHoldRenewalIntentId,
    ...(b.depositHoldPreviousIntentIds ?? []),
  ].filter((id): id is string => !!id))];
  for (const id of ids) {
    let hold = await sb.paymentIntents.retrieve(id);
    if (["requires_capture", "requires_action", "requires_confirmation", "requires_payment_method"].includes(hold.status)) {
      hold = await sb.paymentIntents.cancel(id, {}, { idempotencyKey: `dbc-cancel-hold-${bookingId}-${id}` });
    }
    if (hold.status === "succeeded" || hold.amount_received > 0)
      throw new RefundReviewRequired("The security authorisation has a captured charge. The team must review its settlement before cancellation can finish.");
    if (hold.status !== "canceled") throw Error("The security hold is still processing. Cancellation will resume after settlement.");
    if (id === primaryIntentId)
      await ctx.runMutation(internal.bookings.setHold, { bookingId, intentId: id, status: "released" });
    else if (previousIds.has(id))
      await ctx.runMutation(internal.bookings.clearPreviousHold,{bookingId,intentId:id});
    else if (id === b.depositHoldRenewalIntentId && primaryIntentId)
      await ctx.runMutation(internal.bookings.setRenewalResult,{bookingId,oldIntentId:primaryIntentId,intentId:id,status:"released"});
  }
}

async function paymentBeforeCancellation(bookingId: Id<"bookings">, b: any): Promise<string | null> {
  if (b.stripePaymentIntentId) return b.stripePaymentIntentId;
  if (b.status !== "pending_payment") return null;
  if (!b.stripeCheckoutSessionId) throw new Error("Checkout is still being prepared. Try again shortly.");
  const sb = stripe();
  const sessionId = b.stripeCheckoutSessionId;
  let session = await sb.checkout.sessions.retrieve(sessionId);
  const matchesBooking = (current: Stripe.Checkout.Session) => current.id === sessionId && current.metadata?.bookingId === String(bookingId);
  if (!matchesBooking(session)) throw Error("The Stripe checkout does not match this rental.");
  if (checkoutSessionState(session) === "open_unpaid") {
    try { session = await sb.checkout.sessions.expire(sessionId); }
    catch { session = await sb.checkout.sessions.retrieve(sessionId); }
    if (!matchesBooking(session)) throw Error("The Stripe checkout does not match this rental.");
  }
  if (checkoutCompleted(session)) {
    const paid = await verifiedCheckoutReceipt(sb, session);
    return paid.paymentIntentId ?? null;
  }
  if (checkoutSessionState(session) === "expired_unpaid" && await canReleaseOriginalCheckout(sb, session, bookingId)) return null;
  throw new Error("Checkout payment is still processing. Contact support before cancelling.");
}

/** Customer self-cancellation is only for a checkout that has not completed or collected funds. */
async function assertCustomerCheckoutUnpaid(bookingId: Id<"bookings">, booking: any): Promise<void> {
  const review = "Send a cancellation request so the team can review it.";
  if (hasCheckoutPaymentEvidence(booking) || booking.stripePaymentIntentId)
    throw Error(`Payment has already completed or is processing. ${review}`);
  const sessionId = booking.stripeCheckoutSessionId;
  if (!sessionId) return;
  const sb = stripe();
  const original = await sb.checkout.sessions.retrieve(sessionId);
  if (checkoutCompleted(original)) throw Error(`Checkout has already completed. ${review}`);
  if (original.id !== sessionId || original.metadata?.bookingId !== String(bookingId))
    throw Error(`The Stripe checkout does not match this rental. ${review}`);
  let current = original;
  if (checkoutSessionState(original) === "open_unpaid") {
    try { current = await sb.checkout.sessions.expire(sessionId); }
    catch { current = await sb.checkout.sessions.retrieve(sessionId); }
  }
  if (current.id !== sessionId || checkoutSessionState(current) !== "expired_unpaid" ||
      !await canReleaseOriginalCheckout(sb, current, bookingId))
    throw Error(`Checkout payment changed while cancelling. ${review}`);
}

function cancellationSources(b: any, originalIntentId: string | null) {
 return b.paymentSources?.length ? b.paymentSources : originalIntentId ? [{paymentIntentId:originalIntentId,securityPence:pence(b.depositAmount)}] : [];
}

async function remainingCancellationPayment(payment: Stripe.PaymentIntent, maxPaidPence?: number, protectSecurityAllocation = false, rentalOnlyRefunds: Array<{paymentIntentId:string;refundId:string;amountPence:number}> = []) {
  const refunds:Stripe.Refund[]=[];for await(const refund of stripe().refunds.list({payment_intent:payment.id,limit:100})){if(refunds.length>=100)throw new RefundReviewRequired("Refund history exceeds the safe review bound. No new refund was issued.");refunds.push(refund);}
  const memberRefunds=new Map<string,number>();
  if(maxPaidPence!==undefined&&maxPaidPence<payment.amount_received&&refunds.length){
    const payments=await stripe().invoicePayments.list({payment:{type:"payment_intent",payment_intent:payment.id},status:"paid",limit:100});
    for(const paid of payments.data){
      const invoiceId=typeof paid.invoice==="string"?paid.invoice:paid.invoice.id,invoice=await stripe().invoices.retrieve(invoiceId);
      const parent=invoice.parent?.subscription_details?.subscription,subId=typeof parent==="string"?parent:parent?.id;if(!subId)continue;
      const sub=await stripe().subscriptions.retrieve(subId),items=new Set(sub.items.data.map(i=>i.id)),memberLines=new Set<string>();
      for await(const line of stripe().invoices.listLineItems(invoiceId,{limit:100}))if(line.parent?.type==="subscription_item_details"&&items.has(line.parent.subscription_item_details?.subscription_item??""))memberLines.add(line.id);
      for await(const note of stripe().creditNotes.list({invoice:invoiceId,limit:100})){
        if(note.status!=="issued"||!note.refunds.length)continue;
        const lines:Stripe.CreditNoteLineItem[]=[];for await(const line of stripe().creditNotes.listLineItems(note.id,{limit:100}))lines.push(line);
        if(!lines.length||lines.some(l=>!l.invoice_line_item||!memberLines.has(l.invoice_line_item)))continue;
        for(const allocation of note.refunds){const id=typeof allocation.refund==="string"?allocation.refund:allocation.refund.id;addMembershipRefund(memberRefunds,id,allocation.amount_refunded);}
      }
    }
  }
  if(protectSecurityAllocation && refunds.some(refund=>refund.status!=="failed"&&refund.status!=="canceled"&&refund.amount>(memberRefunds.get(refund.id)??0) &&
      !(refund.status==="succeeded" && rentalOnlyRefunds.some(evidence=>evidence.paymentIntentId===payment.id && evidence.refundId===refund.id && evidence.amountPence===refund.amount))))
    throw new RefundReviewRequired("A previous refund may include security. Review its allocation before settling this cancellation.");
  return rentalRefundBalance(payment.amount_received,maxPaidPence,refunds,memberRefunds);
}

async function cancellationSourceBalance(source:any,b:any,bookingId:any,strict=false,expectedAmountPence?:number,protectSecurityAllocation=false){
 const payment=await stripe().paymentIntents.retrieve(source.paymentIntentId);
 if(strict&&(!payment||payment.id!==source.paymentIntentId||payment.status!=="succeeded"||payment.currency!==(b.currency??"GBP").toLowerCase()||!Number.isSafeInteger(payment.amount_received)||payment.amount_received<0||expectedAmountPence!==undefined&&payment.amount_received!==expectedAmountPence||payment.metadata?.bookingId&&payment.metadata.bookingId!==String(bookingId)))throw new RefundReviewRequired("The payment does not match this rental's captured currency or ownership. Review before settlement.");
 const exchange = source.activeExchangePayment;
 if (exchange && (payment.metadata?.bookingId !== String(bookingId) ||
     payment.metadata?.activeExchangeAttemptId !== exchange.attemptId ||
     payment.metadata?.activeExchangeProposalId !== exchange.proposalId ||
     payment.metadata?.amountPence !== String(source.maxPaidPence) || payment.amount_received !== source.maxPaidPence))
   throw new RefundReviewRequired("The active equipment exchange payment does not match its saved receipt. Review before settlement.");
 return {...source,availablePence:await remainingCancellationPayment(payment,source.maxPaidPence,protectSecurityAllocation && source.securityPence>0,b.rentalOnlyRefundEvidence??[])};
}
async function balancesAfterRentalItemCredits(ctx:any,bookingId:any,balances:any[],selectedSourcesOnly=false){
 const creditState:any=await ctx.runQuery(internal.accountCredits.rentalItemCreditsForBooking,{bookingId});
 if(!creditState?.historyComplete)throw new RefundReviewRequired("The item credit history is incomplete. Review the rental before settlement.");
 const issues=creditState.issues??[];
 const applicableIssues=selectedSourcesOnly
  ? issues.filter((issue:any)=>balances.some(balance=>balance.paymentIntentId===issue.lineAllocation?.paymentIntentId))
  : issues;
 try{return applyRentalItemCreditsToPaymentBalances(balances,applicableIssues);}catch(error:any){throw new RefundReviewRequired(error?.message??"The item credit allocation needs review before settlement.");}
}
async function cancelRental(ctx:any,bookingId:any,b:any,accountId?:any,adminReason?:string,fullCreditOfferId?:any,changeRequestId?:any,expectedCancellationKind?:"full_refund"|"store_credit"|"no_refund",customerChoice?:"refund"|"credit",adminSettlementInput?:{requestId:string;choice:"refund"|"credit"|"split"|"no_refund";rentalRefundPence?:number;accountCreditPence?:number},customerUnpaidOnly=false,expectedSnapshot?:string){
 const requestId=changeRequestId??b.cancellationDecision?.changeRequestId;
 const resolvedCustomerChoice=customerChoice??b.cancellationDecision?.customerChoice;
 const decision=await ctx.runMutation(internal.bookings.prepareCancellation,{bookingId,fullCreditOfferId,expectedAccountId:accountId??null,...(b.cancellationDecision?.operatorOfferId?{operatorOfferId:b.cancellationDecision.operatorOfferId}:{}),...(requestId?{changeRequestId:requestId}:{}),...(expectedCancellationKind?{expectedCancellationKind}:{}),...(resolvedCustomerChoice?{customerChoice:resolvedCustomerChoice}:{}),...(customerUnpaidOnly?{customerUnpaidOnly:true}:{}),...(expectedSnapshot!==undefined?{expectedSnapshot}:{})});
 const frozen:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
 if(!frozen?.cancellationDecision || frozen.cancellationDecision.createdAt!==decision.createdAt || frozen.cancellationDecision.kind!==decision.kind || frozen.cancellationDecision.operatorOfferId!==decision.operatorOfferId || frozen.cancellationDecision.changeRequestId!==decision.changeRequestId || frozen.cancellationDecision.fullCreditOfferId!==decision.fullCreditOfferId || frozen.cancellationDecision.customerChoice!==decision.customerChoice || (frozen.accountId??undefined)!==(accountId??undefined))
  throw new RefundReviewRequired("The rental or cancellation ownership changed. Review it before settlement.");
 if(customerUnpaidOnly&&(frozen.status!=="pending_payment"||frozen.hasCommittedSiteInventory||hasCheckoutPaymentEvidence(frozen)||frozen.stripePaymentIntentId))
  throw new RefundReviewRequired("Payment, booking status or reserved stock changed. Send a cancellation request so the team can review it.");
 b=frozen;
 let adminSettlement:any=null;
 if(decision.adminSettlementId){
  adminSettlement=await ctx.runQuery(internal.cancellationRecovery.adminSettlementById,{id:decision.adminSettlementId});
 }
 if(adminSettlementInput&&adminSettlement&&(adminSettlement.requestId!==adminSettlementInput.requestId||adminSettlement.choice!==adminSettlementInput.choice||adminSettlement.requestedRefundPence!==adminSettlementInput.rentalRefundPence||adminSettlement.requestedCreditPence!==adminSettlementInput.accountCreditPence||adminSettlement.reason!==adminReason?.trim().slice(0,400)))throw new RefundReviewRequired("The accepted cancellation choice is frozen. Resume that exact settlement instead.");
 if(adminSettlementInput&&!adminSettlement&&decision.quote)throw new RefundReviewRequired("A different cancellation settlement is already frozen. Resume the saved settlement.");
 if(adminSettlement&&(!b?.cancellationDecision||b.cancellationDecision.adminSettlementId!==adminSettlement._id||adminSettlement.bookingId!==bookingId||adminSettlement.accountId!==(accountId??undefined)))throw new RefundReviewRequired("The saved admin cancellation does not match the rental account.");
 const declinedDiditPaidBooking=isRejectedPendingDiditBooking(b);if(declinedDiditPaidBooking&&(fullCreditOfferId||b.cancellationDecision?.operatorOfferId))throw Error("A declined verification booking can only receive its original payment settlement, without a cancellation bonus.");
 const rentalWasConfirmed=b.status==="confirmed"||b.status==="pending_verification"&&Number.isSafeInteger(b.checkoutPaidAt)&&b.checkoutPaidAt>0||declinedDiditPaidBooking;
 const operatorContext:any=decision.operatorOfferId?await ctx.runQuery(internal.operatorCancellationState.byId,{offerId:decision.operatorOfferId}):null;
 const operator:any=operatorContext?.offer??null;
 if(decision.operatorOfferId&&(!operator||operator.state!=="chosen"||!operator.choice))throw Error("The cancellation settlement choice is not ready.");
 if(operator?.choice==="credit"&&!operatorCancellationCreditAllowed(operatorContext.account,operator))throw new RefundReviewRequired("The account restriction changed after its cancellation choice. Only the original-payment refund remains available.");
 let quote=decision.quote;
 if(adminSettlementInput||adminSettlement){
  if((!adminSettlement&&!quote)||adminSettlement?.state==="quoting"){
   const paidIntentId=await paymentBeforeCancellation(bookingId, b),sources=cancellationSources(b,paidIntentId);
   const balances=await balancesAfterRentalItemCredits(ctx,bookingId,await Promise.all(sources.map((source:any)=>cancellationSourceBalance(source,b,bookingId,true,undefined,source.securityPence>0))));
   const rentalWasConfirmed=b.status==="confirmed"||b.status==="pending_verification"&&Number.isSafeInteger(b.checkoutPaidAt)&&b.checkoutPaidAt>0;
   const spent=rentalWasConfirmed?(b.spentCreditPence??checkoutCreditSpentPence(b)):0;
   const plan=adminCancellationPaymentPlan(adminSettlementInput?.choice??adminSettlement!.choice,balances,spent,adminSettlementInput?.rentalRefundPence??adminSettlement?.requestedRefundPence,adminSettlementInput?.accountCreditPence??adminSettlement?.requestedCreditPence);
   if(plan.refundPence+plan.creditPence===0&&adminSettlementInput?.choice!=="no_refund")throw new RefundReviewRequired("This rental has no captured payment or credit to settle. Use the no-payment cancellation path.");
   if(plan.creditPence>0&&!accountId)throw new Error("An account is required to issue the selected cancellation credit.");
   if(!adminSettlement){adminSettlement=await ctx.runMutation(internal.cancellationRecovery.beginAdminSettlement,{bookingId,requestId:adminSettlementInput!.requestId,choice:adminSettlementInput!.choice,...(adminSettlementInput!.rentalRefundPence!==undefined?{requestedRefundPence:adminSettlementInput!.rentalRefundPence}:{}),...(adminSettlementInput!.accountCreditPence!==undefined?{requestedCreditPence:adminSettlementInput!.accountCreditPence}:{}),reason:adminReason??""});b=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});}
   adminSettlement=await ctx.runMutation(internal.cancellationRecovery.freezeAdminSettlement,{id:adminSettlement._id,rentalRefundPence:plan.rentalRefundPence,securityRefundPence:plan.securityRefundPence,creditPence:plan.creditPence,refundAmount:plan.refundPence/100,creditAmount:plan.creditPence/100,currency:b.currency??"GBP",...(paidIntentId?{paymentIntentId:paidIntentId}:{}),allocations:plan.allocations});
   b=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});quote=b.cancellationDecision.quote;
  }
  if(!quote||!adminSettlement||adminSettlement.state==="quoting")throw new RefundReviewRequired("The admin cancellation amount could not be frozen. Review the saved settlement.");
 }
 if(!quote){
  const paidIntentId=await paymentBeforeCancellation(bookingId, b);
  let mode:"none"|"refund"|"credit"|"no_refund"="none",refundAmount=0,creditAmount=0,bonusCreditAmount=0,allocations:any[]=[];
  const sources=cancellationSources(b,paidIntentId);
  if(decision.fullCreditOfferId && sources.some((source:any)=>source.securityPence>0))
   throw new RefundReviewRequired("This legacy credit offer includes refundable security. Review the payment before settlement.");
  const spent=(rentalWasConfirmed||operator)?(b.spentCreditPence??checkoutCreditSpentPence(b)):0;
  if(sources.length || spent>0){
   const protectSecurityAllocation=operator?operator.choice==="credit":decision.customerChoice==="credit"||decision.kind!=="full_refund";
   const balances=await balancesAfterRentalItemCredits(ctx,bookingId,await Promise.all(sources.map((source:any)=>cancellationSourceBalance(source,b,bookingId,true,declinedDiditPaidBooking?b.checkoutPaymentAmountPence:undefined,protectSecurityAllocation))));
   if(decision.inventoryConflictRefund&&(balances.length!==1||balances[0].paymentIntentId!==paidIntentId||balances[0].availablePence!==pence(b.total)))throw new RefundReviewRequired("The original payment balance changed. Review it before refunding.");
   const settlement = decision.fullCreditOfferId
    ? { allocations: [], refundPence: 0, creditPence: balances.reduce((sum:number, source:any) => sum + source.availablePence, 0) + (b.spentCreditPence??checkoutCreditSpentPence(b)) }
    : cancellationPaymentPlan(operator?(operator.choice==="credit"?"store_credit":"full_refund"):decision.customerChoice==="credit"?"store_credit":decision.kind,balances,spent);
   if(operator){
    const security=cancellationPaymentPlan("store_credit",balances,0).refundPence,cash=balances.reduce((n:number,s:any)=>n+s.availablePence,0);
    if(cash!==operator.cashRemainingPence||security!==operator.securityRemainingPence||spent!==operator.spentCreditPence)throw new RefundReviewRequired("The provider balance changed after the cancellation offer. Review the settlement before execution.");
    if(operator.choice==="credit"){const options=operatorCancellationOptions({cashRemainingPence:cash,securityRemainingPence:security,spentCreditPence:spent});bonusCreditAmount=options.credit.bonusPence/100;settlement.creditPence=options.credit.creditPence;}
   }
   if(decision.fullCreditOfferId){
    const offer:any=await ctx.runQuery(internal.rentalCreditOffers.byId,{offerId:decision.fullCreditOfferId});
    if(!offer||settlement.creditPence!==offer.amountPence)throw Error("The payment balance changed. The team must review the credit quote before cancellation.");
   }
   allocations=settlement.allocations;
   mode=operator?(operator.choice==="credit"?"credit":"refund"):decision.fullCreditOfferId||decision.customerChoice==="credit"?"credit":decision.kind==="full_refund"?"refund":decision.kind==="no_refund"?"no_refund":"credit";refundAmount=settlement.refundPence/100;creditAmount=settlement.creditPence/100;
   if(creditAmount>0&&!accountId)throw Error("The renter needs an account with their booking email before account credit can be issued. Resume this cancellation after account creation.");
  }
  quote=await ctx.runMutation(internal.bookings.recordCancellationQuote,{bookingId,quote:{mode,refundAmount,creditAmount,...(operator?{bonusCreditAmount}:{}),paymentIntentId:paidIntentId??undefined,allocations,sourceVersion:2}});
 }
 const job:any=await ctx.runMutation(internal.cancellationRecovery.claim,{bookingId,accountId,adminReason,legacy:!!decision.quote});
 if(job?.requiresReview)throw new ConvexError({code:"CANCELLATION_REVIEW",message:"The saved refund needs review before this cancellation can finish. No new refund was sent."});
 const pending=()=>new ConvexError({code:"CANCELLATION_PENDING",message:"Cancellation settlement is processing. Any required Stripe approval must be completed by the team. We will finish automatically once the refund and security release are confirmed."});
 if(!job)throw pending();
 let complete=false,review=false;
 try{
  if(adminSettlement&&b.status!=="cancelled")await ctx.runMutation(internal.bookings._finalizeCancellation,{bookingId,accountId:job.accountId,mode:quote.mode,refundAmount:quote.refundAmount,creditAmount:quote.creditAmount,currency:b.currency,adminReason:job.adminReason});
  if(adminSettlement){try{await releaseBookingHolds(ctx,bookingId,b);await ctx.runMutation(internal.cancellationRecovery.markAdminHold,{bookingId,status:"released"});}catch(error){await ctx.runMutation(internal.cancellationRecovery.markAdminHold,{bookingId,status:"attention"});throw error;}}
  if(quote.sourceVersion !== 2)
   throw new RefundReviewRequired("This older cancellation quote may omit later payments. Review its settlement before retrying.");
  if(decision.fullCreditOfferId){
   const offer:any=await ctx.runQuery(internal.rentalCreditOffers.byId,{offerId:decision.fullCreditOfferId});
   const paidIntentId=await paymentBeforeCancellation(bookingId, b);
   const sources=cancellationSources(b,paidIntentId);
   if(sources.some((source:any)=>source.securityPence>0))throw new RefundReviewRequired("This legacy credit offer includes refundable security. Review the payment before settlement.");
   const balances=await balancesAfterRentalItemCredits(ctx,bookingId,await Promise.all(sources.map((source:any)=>cancellationSourceBalance(source,b,bookingId,true))));
   const remaining=balances.reduce((sum:number,source:any)=>sum+source.availablePence,0)+(b.spentCreditPence??checkoutCreditSpentPence(b));
   if(!offer||offer.bookingId!==bookingId||offer.accountId!==accountId||offer.status!=="offered"||quote.mode!=="credit"||quote.refundAmount!==0||Math.round(quote.creditAmount*100)!==offer.amountPence||remaining!==offer.amountPence)throw new RefundReviewRequired("The payment balance or credit offer changed. Review the settlement before completing cancellation.");
  }
  for(const receipt of job.receipts){
   const persist=async(receipt:any)=>{await ctx.runMutation(internal.cancellationRecovery.receipt,{id:job._id,generation:job.generation,receipt});};
   const result=await recoverApprovedRefund(stripe(),receipt,{currency:b.currency,now:Date.now(),persist,
    idempotencyKey:receipt.paymentIntentId===quote.paymentIntentId?`dbc-cancel-refund-${bookingId}`:`dbc-cancel-refund-${bookingId}-${receipt.paymentIntentId}`,
    ...(!job.legacy?{metadata:{rentalCancellationId:job._id,bookingId:String(bookingId),rentalPaymentIntent:receipt.paymentIntentId}}:{})});
   await persist(result);
   if(result.status==="failed")throw new ConvexError({code:"CANCELLATION_REVIEW",message:"Stripe could not complete this refund. The team must review the existing request; no second refund has been issued."});
   if(result.status!=="succeeded")throw pending();
  }
  if(!adminSettlement){await releaseBookingHolds(ctx,bookingId,b);await ctx.runMutation(internal.bookings._finalizeCancellation,{bookingId,accountId:job.accountId,mode:quote.mode,refundAmount:quote.refundAmount,creditAmount:quote.creditAmount,currency:b.currency,adminReason:job.adminReason});}
  complete=true;
  return {ok:true,mode:quote.mode,refundAmount:quote.refundAmount,creditAmount:quote.creditAmount};
 }catch(error){review=error instanceof RefundReviewRequired||(error as any)?.data?.code==="CANCELLATION_REVIEW";throw error;}
 finally{await ctx.runMutation(internal.cancellationRecovery.finishAttempt,{id:job._id,generation:job.generation,complete,review});}
}

/** Retry only durable, already-requested cancellations; never initiate a new cancellation. */
/** Read-only source balance for a prepared operator cancellation. */
export const operatorCancellationBalance=internalAction({args:{offerId:v.id("operator_cancellation_offers")},handler:async(ctx,a):Promise<any>=>{
 try{
 const context:any=await ctx.runQuery(internal.operatorCancellationState.byId,a),offer=context?.offer;
 const b:any=offer?await ctx.runQuery(internal.bookings.getForCancel,{bookingId:offer.bookingId}):null;
 if(!b||!offer||b.cancellationDecision?.operatorOfferId!==offer._id||Date.now()<offer.decisionAfter)throw Error("The cancellation decision window is still open or changed.");
 if((context.account?.membershipCreditDebtPence??0)>0&&checkoutCreditSpentPence(b)>0)throw new RefundReviewRequired("Reversed membership credit must be reconciled before offering this settlement.");
 const id=await paymentBeforeCancellation(offer.bookingId, b),sources=cancellationSources(b,id);
 const balances=await balancesAfterRentalItemCredits(ctx,offer.bookingId,await Promise.all(sources.map((source:any)=>cancellationSourceBalance(source,b,offer.bookingId,true,undefined,true))));
 const cashRemainingPence=balances.reduce((n:number,s:any)=>n+s.availablePence,0),securityRemainingPence=cancellationPaymentPlan("store_credit",balances,0).refundPence,spentCreditPence=b.spentCreditPence??checkoutCreditSpentPence(b);
 operatorCancellationOptions({cashRemainingPence,securityRemainingPence,spentCreditPence});return {cashRemainingPence,securityRemainingPence,spentCreditPence};
 }catch(error){if(error instanceof RefundReviewRequired)throw new ConvexError({code:"OPERATOR_CANCELLATION_REVIEW",message:error.message});throw error;}
}});
export const settleOperatorCancellation=internalAction({args:{offerId:v.id("operator_cancellation_offers")},handler:async(ctx,a):Promise<any>=>{
 const context:any=await ctx.runQuery(internal.operatorCancellationState.byId,a);
 if(context?.offer.state==="settled")return {already:true};
 if(context?.offer.state!=="chosen")throw Error("The renter settlement choice is not ready.");
 const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId:context.offer.bookingId});
 try{return await cancelRental(ctx,context.offer.bookingId,b,context.offer.accountId,context.offer.reason);}catch(error){if(error instanceof RefundReviewRequired)throw new ConvexError({code:"OPERATOR_CANCELLATION_REVIEW",message:error.message});throw error;}
}});
export const reconcileCancellations=internalAction({args:{},handler:async(ctx)=>{
 let operatorRetryFailed=false;
 try {
  await ctx.runAction(internal.operatorCancellation.reconcile,{});
 } catch {
  operatorRetryFailed=true;
  console.error("Could not reconcile operator cancellation offers; continuing with existing cancellation receipts.");
 }
 const jobs:any[]=await ctx.runQuery(internal.cancellationRecovery.due,{});
 for(const job of jobs){
  try{
   const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId:job.bookingId});
   if(b?.status==="cancelled"&&!b.cancellationDecision?.operatorOfferId&&!b.cancellationDecision?.adminSettlementId){if(b.cancellationDecision?.fullCreditOfferId)await ctx.runMutation(internal.rentalCreditOffers.accepted,{offerId:b.cancellationDecision.fullCreditOfferId});await ctx.runMutation(internal.cancellationRecovery.finishAttempt,{id:job._id,generation:job.generation,complete:true});continue;}
   if(b?.cancellationDecision?.quote)await cancelRental(ctx,job.bookingId,b,job.accountId,job.adminReason,b.cancellationDecision.fullCreditOfferId);
  }catch{/* The durable ledger retains provider receipts. */}
  try {
   await ctx.runMutation(internal.cancellationRecovery.deferUnclaimedRetry,{id:job._id,generation:job.generation});
  } catch {
   console.error("Could not reschedule an unclaimed cancellation retry",{bookingId:job.bookingId});
  }
 }
 return {checked:jobs.length,...(operatorRetryFailed?{operatorRetryFailed}:{})};
}});
/** Read-only provider quote. Renters can request review but cannot settle it themselves. */
export const offerFullCredit = internalAction({
 args:{accountId:v.id("accounts"),bookingId:v.id("bookings"),sourceMessageId:v.id("messages"),expectedGeneration:v.number()},
 handler:async(ctx,args):Promise<any>=>{
  if(process.env.CUSTOMER_BOOKING_ACTIONS!=="true")return null;
  const booking:any=await ctx.runQuery(internal.rentalCreditOffers.context,{bookingId:args.bookingId});
  if(!booking)return null;
  try{assertCreditOffer({...args,fingerprint:creditOfferFingerprint(booking),expiresAt:Date.now()+1000},booking);}catch{return null;}
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId:args.bookingId});
  if(!b?.siteOnly||b.accountId!==args.accountId||b.cancellationDecision)return null;
  const holds = [...new Set([b.stripeDepositIntentId,b.depositHoldRenewalIntentId,...(b.depositHoldPreviousIntentIds??[])].filter(Boolean))];
  for(const id of holds){const hold=await stripe().paymentIntents.retrieve(id as string);if(hold.amount_received>0||hold.status==="processing")return null;}
  const sources=cancellationSources(b,await paymentBeforeCancellation(args.bookingId, b));
  if(sources.some((source:any)=>source.securityPence>0))return null;
  const balances=await balancesAfterRentalItemCredits(ctx,args.bookingId,await Promise.all(sources.map((source:any)=>cancellationSourceBalance(source,b,args.bookingId,true))));
  const amountPence=balances.reduce((sum:number,source:any)=>sum+source.availablePence,0)+(b.spentCreditPence??checkoutCreditSpentPence(b));
  return ctx.runMutation(internal.rentalCreditOffers.create,{...args,amountPence,fingerprint:creditOfferFingerprint(booking)});
 }
});
export const acceptFullCredit = action({
 args:{token:v.string(),offerId:v.id("rental_credit_offers"),consent:v.boolean()},
 handler:async(ctx,{token,offerId,consent}):Promise<any>=>{
  if(process.env.CUSTOMER_BOOKING_ACTIONS!=="true")throw Error("Please submit a cancellation request in the rental conversation.");
  if(!consent)throw Error("Please review the credit option before requesting team review.");
  const me:any=await ctx.runQuery(api.accounts.me,{token});if(!me)throw Error("Please sign in.");
  const offer:any=await ctx.runQuery(internal.rentalCreditOffers.byId,{offerId});
  if(!offer||offer.accountId!==me._id)throw Error("Credit offer unavailable.");
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId:offer.bookingId});
  if(!b?.siteOnly||b.accountId!==me._id)throw Error("Credit offer unavailable.");
  throw Error("This credit option needs team approval. Submit a cancellation request in the rental conversation; nothing changes until the team approves it.");
 }
});
export const cancelByAdmin = action({
 args:{token:v.string(),bookingId:v.id("bookings"),reason:v.optional(v.string()),expectedSnapshot:v.optional(v.string()),changeRequestId:v.optional(v.id("rental_change_requests")),expectedCancellationKind:v.optional(v.union(v.literal("full_refund"),v.literal("store_credit"),v.literal("no_refund"))),customerChoice:v.optional(v.union(v.literal("refund"),v.literal("credit"))),adminSettlement:v.optional(v.object({requestId:v.string(),choice:v.union(v.literal("refund"),v.literal("credit"),v.literal("split"),v.literal("no_refund")),rentalRefundPence:v.optional(v.number()),accountCreditPence:v.optional(v.number())}))},
 handler:async(ctx,{token,bookingId,reason,expectedSnapshot,changeRequestId,expectedCancellationKind,customerChoice,adminSettlement}):Promise<{refundAmount:number;creditAmount:number;mode:string}>=>{
  await ctx.runMutation(internal.cancellationRecovery.authorizeAdminCancellation,{token,operation:"checkout.cancelByAdmin"});
  if(adminSettlement&&(changeRequestId||customerChoice||!reason?.trim()||reason.trim().length<5))throw Error("An admin settlement needs its own clear reason and cannot be combined with a renter cancellation choice.");
  if(customerChoice&&!changeRequestId)throw Error("A renter settlement choice must be linked to their approved cancellation request.");
  const suppliedReason=reason?.trim();
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
  const declinedDiditPaidBooking=isRejectedPendingDiditBooking(b);
  reason=suppliedReason||(changeRequestId?"Requested cancellation approved":b?.status==="pending_verification"&&b?.verificationProvider==="didit"&&b?.idVerifyStatus==="rejected"?"Didit verification not approved":"DB Cinema cancellation");
  if(changeRequestId && b?.status==="cancelled" && b.completedChangeRequestId===changeRequestId && b.cancellationDecision?.quote)return {refundAmount:b.cancellationDecision.quote.refundAmount,creditAmount:b.cancellationDecision.quote.creditAmount,mode:b.cancellationDecision.quote.mode};
  const resumeExistingCancellation=!changeRequestId&&!!b?.cancellationDecision;
  if(!resumeExistingCancellation){
   const blockers:any=await ctx.runQuery(internal.rentalRequests.blockingActionsInternal,{bookingId,...(changeRequestId?{ignoreRequestId:changeRequestId,expectedKind:"cancel" as const}:{})});
   if(!blockers.ready)throw Error("This rental has a long request history. Review earlier requests before cancelling it.");
   if(blockers.any)throw Error("A renter request is still awaiting a decision or completion. Review it before cancelling this rental.");
  }
  if(!adminSettlement&&!declinedDiditPaidBooking&&!changeRequestId&&(b?.cancellationDecision?.operatorOfferId||process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true"&&b?.status==="confirmed")){
   const offer:any=await ctx.runMutation(internal.operatorCancellationState.begin,{bookingId,reason,...(expectedSnapshot!==undefined?{expectedSnapshot}:{})});
   return {refundAmount:0,creditAmount:0,mode:offer.state==="settled"?"settled":"waiting"};
  }
  const approvedPendingVerificationCancellation=b?.status==="pending_verification"&&b.verificationProvider==="didit"&&!!changeRequestId;
  const resumeAdminSettlement=!!adminSettlement&&b?.cancellationDecision?.adminSettlementId&&b.status==="cancelled";
  if(!b||(!["confirmed","pending_payment"].includes(b.status)&&!declinedDiditPaidBooking&&!approvedPendingVerificationCancellation&&!resumeAdminSettlement)||!b.siteOnly)throw Error("Only unstarted direct bookings can be cancelled here");
  return cancelRental(ctx,bookingId,b,b.accountId??undefined,reason.trim().slice(0,400),undefined,changeRequestId,expectedCancellationKind,customerChoice,adminSettlement,false,expectedSnapshot);
 }
});
export const retryAdminCancellation = action({args:{token:v.string(),bookingId:v.id("bookings"),confirmed:v.boolean(),expectedSettlementId:v.optional(v.id("admin_cancellation_settlements"))},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.cancellationRecovery.authorizeAdminCancellation,{token:a.token,operation:"checkout.retryAdminCancellation"});
 if(!a.confirmed)throw Error("Confirm checking the saved cancellation settlement first.");
 const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId:a.bookingId});
 if(!b?.cancellationDecision?.adminSettlementId||!b.siteOnly||!["confirmed","cancelled"].includes(b.status))throw Error("No saved admin cancellation is waiting for recovery.");
 if(a.expectedSettlementId&&b.cancellationDecision.adminSettlementId!==a.expectedSettlementId)throw Error("The saved cancellation changed. Review it before retrying.");
 const saved:any=await ctx.runQuery(internal.cancellationRecovery.adminSettlementById,{id:b.cancellationDecision.adminSettlementId});
 if(!saved||saved.bookingId!==a.bookingId||saved.accountId!==(b.accountId??undefined))throw Error("The saved cancellation settlement needs review.");
 if(saved.state==="settled")return {ok:true,already:true,state:saved.state};
 return cancelRental(ctx,a.bookingId,b,saved.accountId,saved.reason,undefined,undefined,undefined,undefined,{requestId:saved.requestId,choice:saved.choice,...(saved.requestedRefundPence!==undefined?{rentalRefundPence:saved.requestedRefundPence}:{}),...(saved.requestedCreditPence!==undefined?{accountCreditPence:saved.requestedCreditPence}:{})});
}});
export const refundInventoryConflict = action({
 args:{token:v.string(),bookingId:v.id("bookings"),confirmed:v.boolean(),reason:v.string()},
 handler:async(ctx,{token,bookingId,confirmed,reason}):Promise<any>=>{
  await ctx.runMutation(internal.cancellationRecovery.authorizeAdminCancellation,{token,operation:"checkout.refundInventoryConflict"});
  if(process.env.INVENTORY_CONFLICT_REFUND_ENABLED!=="true")throw Error("This settlement is not enabled; review it with the team.");
  if(!confirmed)throw Error("Review the original payment and confirm the refund first.");
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
  if(b?.status==="cancelled"&&b.cancellationDecision?.inventoryConflictRefund)return {ok:true,already:true};
  if(!b||b.status!=="pending_verification"||!(b.verificationConfirmationIssue==="inventory_unavailable"||b.verificationConfirmationIssue==="manager_capacity_conflict")||!b.siteOnly||!b.stripeCheckoutSessionId||!b.stripePaymentIntentId)throw Error("A paid unconfirmed rental with an inventory conflict is required.");
  const session=await stripe().checkout.sessions.retrieve(b.stripeCheckoutSessionId);
  const paymentId=await checkoutPaymentIntent(session);
  if(!paymentId||session.id!==b.stripeCheckoutSessionId||session.status!=="complete"||session.payment_status!=="paid"||session.metadata?.bookingId!==String(bookingId)||paymentId!==b.stripePaymentIntentId||session.currency?.toLowerCase()!==(b.currency??"GBP").toLowerCase()||session.amount_total!==pence(b.total))throw Error("The original checkout payment does not match this rental. No refund was issued.");
  await ctx.runMutation(internal.bookings.prepareInventoryConflictRefund,{bookingId,sessionId:session.id,paymentIntentId:paymentId,reason});
  const frozen:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
  return cancelRental(ctx,bookingId,frozen,frozen.accountId??undefined,frozen.cancellationDecision.inventoryConflictReason,undefined,undefined,"full_refund");
 }
});
/** Abandoning an unpaid checkout remains available without enabling paid self-service actions. */
export const recoverUnpaidCheckoutCancellation = internalAction({
 args:{bookingId:v.id("bookings"),accountId:v.id("accounts"),preparedAt:v.number(),attempt:v.number()},
 handler:async(ctx,{bookingId,accountId,preparedAt,attempt}):Promise<void>=>{
  try {
   const b=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
   if(b?.status!=="pending_payment"||b.accountId!==accountId||b.cancellationDecision?.unpaidCustomerCheckout!==true||
     b.cancellationDecision.unpaidCheckoutRecoveryNeedsReview||b.cancellationDecision.createdAt!==preparedAt)return;
   if(!b.siteOnly||b.hasCommittedSiteInventory||hasCheckoutPaymentEvidence(b))
    throw new RefundReviewRequired("Payment or reservation changed during unpaid checkout cancellation.");
   await assertCustomerCheckoutUnpaid(bookingId, b);
   await cancelRental(ctx,bookingId,b,accountId,undefined,undefined,undefined,undefined,undefined,undefined,true);
  } catch(error) {
   if((error as any)?.data?.code==="CANCELLATION_PENDING")return;
   if(attempt<4&&!(error instanceof RefundReviewRequired)){
    await ctx.scheduler.runAfter(60_000*attempt,internal.checkout.recoverUnpaidCheckoutCancellation,{bookingId,accountId,preparedAt,attempt:attempt+1});
    return;
   }
   await ctx.runMutation(internal.cancellationRecovery.reportUnpaidRecoveryFailure,{bookingId,accountId,preparedAt});
  }
 },
});

export const cancelUnpaidByCustomer = action({
 args:{token:v.string(),bookingId:v.id("bookings")},
 handler:async(ctx,{token,bookingId}):Promise<{ok:boolean;mode:string;refundAmount:number;creditAmount:number}>=>{
  const me:any=await ctx.runQuery(internal.accounts._byToken,{token});if(!me)throw Error("Please sign in.");
  if(!await ctx.runQuery(internal.accounts._ownsRental,{token,bookingId}))throw Error("unauthorized");
  const receipt=await ctx.runQuery(internal.bookings.unpaidCheckoutCancellationReceipt,{bookingId,accountId:me._id});
  if(receipt)return receipt;
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
  if(b.status!=="pending_payment"||!b.siteOnly)throw Error("Only unpaid direct checkouts can be abandoned here.");
  if(b.hasCommittedSiteInventory)throw Error("This checkout has committed stock and needs team review before cancellation.");
  await assertCustomerCheckoutUnpaid(bookingId, b);
  return cancelRental(ctx,bookingId,b,me._id,undefined,undefined,undefined,undefined,undefined,undefined,true);
 }
});
export const cancelByCustomer = action({
 args:{token:v.string(),bookingId:v.id("bookings"),expectedCancellationKind:v.optional(v.union(v.literal("full_refund"),v.literal("store_credit"),v.literal("no_refund"))),customerChoice:v.optional(v.union(v.literal("refund"),v.literal("credit")))},
 handler:async(ctx,{token,bookingId,expectedCancellationKind,customerChoice}):Promise<{ok:boolean;mode:string;refundAmount:number;creditAmount:number}>=>{
  if(process.env.CUSTOMER_BOOKING_ACTIONS!=="true")throw Error("Online cancellation isn't available yet — please contact us to cancel.");
  const me:any=await ctx.runQuery(internal.accounts._byToken,{token});if(!me)throw Error("Please sign in.");
  const b:any=await ctx.runQuery(internal.bookings.getForCancel,{bookingId});
  if(!await ctx.runQuery(internal.accounts._ownsRental,{token,bookingId}))throw Error("unauthorized");
  if(b.status==="cancelled"&&b.cancellationDecision?.quote&&!b.cancellationDecision.operatorOfferId){const quote=b.cancellationDecision.quote;return {ok:true,mode:quote.mode,refundAmount:quote.refundAmount,creditAmount:quote.creditAmount};}
  if(b.cancelledAt||b.status==="cancelled")throw Error("This booking is already cancelled.");
  if(b.status!=="pending_payment"||!b.siteOnly)throw Error("A paid or confirmed rental can only be cancelled after the team reviews your request.");
  if(b.hasCommittedSiteInventory)throw Error("This checkout has committed stock and needs team review before cancellation.");
  await assertCustomerCheckoutUnpaid(bookingId, b);
  return cancelRental(ctx,bookingId,b,me._id,undefined,undefined,undefined,expectedCancellationKind,customerChoice,undefined,true);
 }
});

async function recordLegacyRentalRefund(ctx: any, job: any, refund: any) {
 const paymentIntentId=typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent?.id;
 const booking:any=await ctx.runQuery(internal.rentalOperations.refundContext,{bookingId:job.bookingId});
 if(!booking||!paymentIntentId||paymentIntentId!==booking.stripePaymentIntentId||refund.id!==job.stripeRefundId||refund.currency!=="gbp"||refund.amount!==job.amountPence||(refund.metadata?.bookingId&&refund.metadata.bookingId!==String(job.bookingId))||(refund.metadata?.rentalRefundId&&refund.metadata.rentalRefundId!==String(job._id))||refund.metadata?.rentalRefundAttempt)throw Error("Legacy rental refund receipt mismatch.");
 const status=refund.status==="succeeded"?"succeeded":refund.status==="failed"||refund.status==="canceled"?"failed":"pending";
 return ctx.runMutation(internal.rentalOperations.recordRefund,{id:job._id,stripeRefundId:refund.id,status,expectedPaymentIntentId:paymentIntentId,expectedAmountPence:refund.amount,...(status==="failed"?{verifiedProviderFailure:true}:{})});
}

/** Owner-only, durable and idempotent rental refund. Security is handled by return/cancel. */
export const registerRentalRefund=action({
 args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),amountPence:v.optional(v.number()),lineIndex:v.optional(v.number()),reason:v.string(),expectedSnapshot:v.string()},
 handler:async(ctx,args):Promise<{status:string;amountPence:number}>=>{
  if(!args.expectedSnapshot.trim())throw Error("Review the rental before registering a refund.");
  const job:any=await ctx.runMutation(internal.rentalOperations.prepareRefund,args);
  return {status:job.refundStatusConflict||job.refundAmbiguity?"review":job.status,amountPence:job.amountPence};
 }
});

export const refundRental=action({
 args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),amountPence:v.optional(v.number()),lineIndex:v.optional(v.number()),reason:v.string(),expectedSnapshot:v.optional(v.string())},
 handler:async(ctx,args):Promise<{status:string;amount:number;approvalUrl?:string}>=>{
  const job:any=await ctx.runMutation(internal.rentalOperations.prepareRefund,args);
  if(job.refundStatusConflict||job.refundAmbiguity)return {status:"review",amount:job.amountPence/100};
  if(job.status==="succeeded"||job.status==="failed")return {status:job.status,amount:job.amountPence/100};
  // Resume receipts produced by the previous single-payment implementation without charging again.
  if(job.stripeRefundId&&!job.allocations){
   const refund=await stripe().refunds.retrieve(job.stripeRefundId);
   const result=await recordLegacyRentalRefund(ctx,job,refund);
   if(!result)throw Error("Rental refund no longer exists.");
   return {status:result.status,amount:job.amountPence/100};
  }
  let allocations=job.allocations;
  if (!allocations) {
   const sources = await ctx.runQuery(internal.rentalOperations.paymentSources, { bookingId: args.bookingId });
   const caps = job.lineAllocation
    ? job.lineAllocation.sourceCaps ?? [{ paymentIntentId: job.lineAllocation.paymentIntentId, amountPence: job.amountPence }]
    : null;
   const eligible = caps ? sources.filter((source: any) => caps.some((cap: any) => cap.paymentIntentId === source.paymentIntentId)) : sources;
   if (caps && eligible.length !== caps.length) throw Error("The original item payment is unavailable. Review the rental payment history before refunding this item.");
   // Preserve the credit allocated to each eligible source before applying
   // any particular item's caps. A whole-rental refund checks every source.
   const rawBalances = await Promise.all(eligible.map((source: any) => cancellationSourceBalance(source, {}, args.bookingId, true)));
   const balances = await balancesAfterRentalItemCredits(ctx, args.bookingId, rawBalances, !!caps);
   const capped = balances.map((source: any) => {
    const cap = caps?.find((entry: any) => entry.paymentIntentId === source.paymentIntentId);
    return cap ? { ...source, availablePence: Math.min(Math.max(0, source.availablePence - source.securityPence), cap.amountPence), securityPence: 0 } : source;
   });
   allocations = await ctx.runMutation(internal.rentalOperations.bindRefundAllocations, { id: job._id, allocations: rentalRefundPlan(capped, job.amountPence) });
  }
  let status="succeeded";
  for(const allocation of allocations){
   const part=job.parts?.find((p:any)=>p.paymentIntentId===allocation.paymentIntentId);
   const initial:RefundReceipt=job.refundReceipts?.filter((r:RefundReceipt)=>r.paymentIntentId===allocation.paymentIntentId).sort((a:RefundReceipt,b:RefundReceipt)=>b.attemptedAt-a.attemptedAt)[0]??{paymentIntentId:allocation.paymentIntentId,amountPence:allocation.amountPence,attemptedAt:job.createdAt,status:"unknown",...(part?.stripeRefundId?{stripeRefundId:part.stripeRefundId}:{})};
   const persist=async(receipt:RefundReceipt)=>{await ctx.runMutation(internal.rentalOperations.recordRefundReceipt,{id:job._id,receipt})};await persist(initial);
   const receipt=await recoverApprovedRefund(stripe(),initial,{currency:"GBP",now:Date.now(),maxRefunds:100,persist,
    beforeCreate:async()=>{const current:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:job._id});
     const latest=current?.refundReceipts?.filter((row:RefundReceipt)=>row.paymentIntentId===allocation.paymentIntentId).sort((a:RefundReceipt,b:RefundReceipt)=>b.attemptedAt-a.attemptedAt)[0];
     if(!current||current.refundAmbiguity||current.refundStatusConflict||!latest||latest.attemptKey!==initial.attemptKey||latest.status!=="unknown")
      throw Error("The refund attempt changed. Check its provider receipt before continuing.");},
    idempotencyKey:initial.attemptKey?`dbc-rental-refund-${job._id}-${allocation.paymentIntentId}-${initial.attemptKey}`:allocation.paymentIntentId===allocations[0].paymentIntentId?`dbc-rental-refund-${job._id}`:`dbc-rental-refund-${job._id}-${allocation.paymentIntentId}`,metadata:{rentalRefundId:job._id,rentalPaymentIntent:allocation.paymentIntentId,bookingId:args.bookingId,...(initial.attemptKey?{rentalRefundAttempt:initial.attemptKey}:{})}});await persist(receipt);
   if(receipt.status==="awaiting_approval")return {status:receipt.status,amount:job.amountPence/100,...(receipt.approvalUrl?{approvalUrl:receipt.approvalUrl}:{})};
   if(!receipt.stripeRefundId)throw Error("Refund provider receipt requires review.");
   const result=receipt.status==="succeeded"?"succeeded":receipt.status==="failed"?"failed":"pending";if(result!=="succeeded")status=result;
   await ctx.runMutation(internal.rentalOperations.recordRefundPart,{id:job._id,paymentIntentId:allocation.paymentIntentId,stripeRefundId:receipt.stripeRefundId,status:result,attemptKey:receipt.attemptKey});
  }
  return {status,amount:job.amountPence/100};
 }
});

function savedReturnArguments(bookingId:any,d:any){
 return {token:process.env.ADMIN_TOKEN??"",bookingId,actualReturnedAt:d.actualReturnedAt,returnTimeEstimate:d.returnTimeEstimate,damageKept:d.damageKept,depositKept:d.depositKept,claimBasis:d.claimBasis,expectedSnapshot:d.expectedSnapshot,damageNote:d.damageNote,claimItemKey:d.claimItemKey,claimEvidenceIds:d.claimEvidenceIds,chargeLate:d.chargeLate,lateWaiverReason:d.lateWaiverReason,lateClaimReason:d.lateClaimReason,sendReviewRequest:d.sendReviewRequest,inspection:d.inspection?.map(({key,condition,details,openCase}:any)=>({key,condition,details,openCase}))};
}
async function resumeDepositDecision(ctx:any,bookingId:any,b:any){
 if(!b.returnDecision||b.depositRefunded)return {ok:true,alreadyReleased:!!b.depositRefunded};
 return ctx.runAction(api.checkout.markReturned,savedReturnArguments(bookingId,b.returnDecision));
}
export const recoverDepositReturn=internalAction({args:{bookingId:v.id("bookings"),attempt:v.number()},handler:async(ctx,{bookingId,attempt}):Promise<void>=>{
 if(!Number.isInteger(attempt)||attempt<0||attempt>5)return;
 const delays=[900000,3600000,21600000,86400000,86400000];
 const recoveryAlert={bookingId,holdRetryExhausted:attempt===delays.length};
 let b:any;
 try{b=await ctx.runQuery(internal.bookings.getForRefund,{bookingId,includeControlsSnapshot:true});}catch{if(attempt<delays.length)await ctx.scheduler.runAfter(delays[attempt],internal.checkout.recoverDepositReturn,{bookingId,attempt:attempt+1});await ctx.runMutation(internal.bookings.alertDepositRecovery,recoveryAlert);return;}
 if(!b?.returnDecision)return;
 const cashPolicy=hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision.legacyRefundTracked===true;
 const hasHoldIntent=!!(b.stripeDepositIntentId||b.depositHoldIntentId||b.depositHoldRenewalIntentId||(b.depositHoldPreviousIntentIds??[]).length);
 const capturedHoldAllocations:CapturedHoldRefundAllocation[]=b.returnDecision.capturedHoldRefunds??[];
 const hasCapturedHoldReturnRefund=capturedHoldAllocations.length>0;
 const capturedHoldExpectedPence=capturedHoldAllocations.reduce((sum,row)=>sum+row.amountPence,0);
 const capturedHoldRefundState=hasCapturedHoldReturnRefund?depositRefundState(b.depositHoldReturnReceipts??[],capturedHoldExpectedPence):"succeeded";
 const unclaimedHoldRelease=!cashPolicy&&hasUnclaimedReturnHold(b,b.returnDecision);
 const holdReturnSettled=!b.depositHoldRenewalIntentId&&!(b.depositHoldPreviousIntentIds??[]).length&&
  (["released","refunded","canceled"].includes(b.depositHoldStatus??"")&&(b.depositHoldRefundAmount??0)===0||b.depositHoldRefundState==="succeeded");
 const claimRequiresOwnerAuthorization=(b.returnDecision.damageKept??0)>0||(b.returnDecision.depositKept??0)>0||b.returnDecision.chargeLate;
 const validOwnerClaimReceipt=Number.isSafeInteger(b.returnDecision.ownerClaimAuthorizedAt)&&b.returnDecision.ownerClaimAuthorizedAt>0;
 const savedCardReturn=!cashPolicy&&isSavedCardRental(b)&&(!claimRequiresOwnerAuthorization||validOwnerClaimReceipt);
 if(!savedCardReturn&&!hasCapturedHoldReturnRefund&&isZeroSecurityCleanReturn(b,b.returnDecision)){
  if(b.status==="returned"&&b.actualReturnedAt&&b.hasReturnStatement)return;
  try{await ctx.runAction(api.checkout.markReturned,savedReturnArguments(bookingId,b.returnDecision));}
  catch{
   if(attempt<delays.length)await ctx.scheduler.runAfter(delays[attempt],internal.checkout.recoverDepositReturn,{bookingId,attempt:attempt+1});
   else await ctx.runMutation(internal.bookings.alertDepositRecovery,recoveryAlert);
  }
  return;
 }
 if(savedCardReturn&&!claimRequiresOwnerAuthorization&&b.status==="returned"&&b.actualReturnedAt&&b.hasReturnStatement&&b.savedCardStatus==="closed"&&!hasHoldIntent)return;
 const recordedReturnWithStatement=b.status==="returned"&&b.actualReturnedAt&&b.hasReturnStatement;
 if(hasCapturedHoldReturnRefund&&recordedReturnWithStatement&&capturedHoldRefundState==="succeeded")return;
 if(unclaimedHoldRelease&&recordedReturnWithStatement&&holdReturnSettled)return;
 if(hasCapturedHoldReturnRefund){
  if(attempt<delays.length)await ctx.scheduler.runAfter(delays[attempt],internal.checkout.recoverDepositReturn,{bookingId,attempt:attempt+1});
  try{
   const result:any=await ctx.runAction(api.checkout.markReturned,savedReturnArguments(bookingId,b.returnDecision));
   if(result?.holdRefundState==="succeeded")return;
   if(attempt>=delays.length)await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId,holdRetryExhausted:true});
  }catch{
   if(attempt>=delays.length)await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId,holdRetryExhausted:true});
  }
  return;
 }
 if(!cashPolicy&&!unclaimedHoldRelease&&!savedCardReturn)return;
 if(unclaimedHoldRelease||savedCardReturn){
  try{const result:any=await ctx.runAction(api.checkout.markReturned,savedReturnArguments(bookingId,b.returnDecision));if(result?.claims?.some((claim:any)=>["needs_attention","notice_failed","failed"].includes(claim.status)))await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId,reason:"claim"});}
  catch{if(attempt<delays.length)await ctx.scheduler.runAfter(delays[attempt],internal.checkout.recoverDepositReturn,{bookingId,attempt:attempt+1});await ctx.runMutation(internal.bookings.alertDepositRecovery,recoveryAlert);}
  return;
 }
 const expected=b.returnDecision.legacyRefundPence??pence(Math.max(0,(b.depositAmount??0)-(b.returnDecision.depositKept??0)));
 const state=depositRefundState(b.depositReturnReceipts??[],expected);
 if(recordedReturnWithStatement&&b.depositRefunded&&state==="succeeded")return;
 if(state==="failed"){await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId});return;}
 if(attempt<delays.length)await ctx.scheduler.runAfter(delays[attempt],internal.checkout.recoverDepositReturn,{bookingId,attempt:attempt+1});
 try{
  if(!b.depositRefunded||!recordedReturnWithStatement)await ctx.runAction(api.checkout.markReturned,savedReturnArguments(bookingId,b.returnDecision));
  else for(const receipt of b.depositReturnReceipts??[])if(receipt.status==="pending"&&receipt.stripeRefundId)await ctx.runAction(internal.checkout.reconcileDepositRefund,{refundId:receipt.stripeRefundId});
 }catch{await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId});return;}
 if(attempt>=2)await ctx.runMutation(internal.bookings.alertDepositRecovery,{bookingId});
}});
export const reconcileDepositRefund=internalAction({args:{refundId:v.string(),readOnly:v.optional(v.literal(true)),expectedBookingId:v.optional(v.id("bookings")),expectedCapturedHold:v.optional(v.boolean())},handler:async(ctx,{refundId,readOnly,expectedBookingId,expectedCapturedHold}):Promise<any>=>{
 const refund=await stripe().refunds.retrieve(refundId),bookingId=refund.metadata?.dbc_deposit_return_booking;if(!bookingId)return {ignored:true};
 const holdReturn=refund.metadata?.dbc_deposit_return_type==="captured_hold";
 if(expectedBookingId!==undefined&&(bookingId!==expectedBookingId||holdReturn!==expectedCapturedHold))return {ignored:true};
 const b:any=await ctx.runQuery(internal.bookings.getForRefund,{bookingId:bookingId as any,includeControlsSnapshot:true});if(!b||!b.returnDecision||(!holdReturn&&!hasCashDepositPolicy(b.securityPolicyVersion)&&!b.returnDecision.legacyRefundTracked))return {ignored:true};
 const pi=typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent?.id;
 const receipts:RefundReceipt[]=holdReturn?(b.depositHoldReturnReceipts??[]):(b.depositReturnReceipts??[]);
 const receipt=receipts.find((r:RefundReceipt)=>r.paymentIntentId===pi);
 if(!receipt||(receipt.stripeRefundId&&receipt.stripeRefundId!==refund.id)||receipt.attemptKey!==(refund.metadata?.dbc_deposit_return_attempt||undefined))return {ignored:true};
 if(refund.currency!=="gbp"||refund.amount!==receipt.amountPence||refund.metadata?.dbc_deposit_return_source!==pi||refund.metadata?.dbc_deposit_return_pence!==String(receipt.amountPence)||holdReturn&&refund.metadata?.dbc_deposit_return_type!=="captured_hold")throw Error("Deposit refund provider receipt mismatch.");
 const updated:RefundReceipt={...receipt,stripeRefundId:refund.id,status:refund.status==="succeeded"?"succeeded":refund.status==="failed"||refund.status==="canceled"?"failed":"pending"};
 const recorded=await ctx.runMutation(holdReturn?internal.bookings.recordDepositHoldReturnReceipt:internal.bookings.recordDepositReturnReceipt,{bookingId:bookingId as any,receipt:updated,...(updated.status==="failed"?{providerFailureObserved:true as const}:{})});
 if(recorded.status==="failed")return {needsReview:true};
 if(readOnly)return {ok:true,status:recorded.status};
 const fresh:any=await ctx.runQuery(internal.bookings.getForRefund,{bookingId:bookingId as any,includeControlsSnapshot:true});
 if(holdReturn){const capturedForDamagePence=Math.round((fresh?.depositHoldCapturedForDamage??(fresh?.returnDecision?.capturedHoldDamagePence??0)/100)*100);return ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId:bookingId as any,capturedForDamagePence});}
 // Resolve only the saved operator decision; this action never makes a new retention choice.
 try{return await resumeDepositDecision(ctx,bookingId,fresh);}catch(e){if(e instanceof RefundReviewRequired||e instanceof ConvexError&&(e.data as any)?.code==="DEPOSIT_REFUND_REVIEW")return {needsReview:true};throw e;}
}});
export const refreshDepositRefund=action({
 args:{token:v.string(),bookingId:v.id("bookings"),capturedHold:v.boolean()},
 handler:async(ctx,a):Promise<{ok:true;checked:number}>=>{
  const status=await ctx.runQuery(api.bookings.depositSettlementStatus,{token:a.token,bookingId:a.bookingId});
  if(!status?.decided)throw Error("A saved deposit return is required.");
  const refund=a.capturedHold?status.capturedHold:status;
  const pending=refund.receipts.filter((row):row is typeof row&{refundId:string}=>row.status==="pending"&&typeof row.refundId==="string"&&row.refundId.length>0);
  let checked=0;
  for(const row of pending){
   const result=await ctx.runAction(internal.checkout.reconcileDepositRefund,{refundId:row.refundId,readOnly:true,expectedBookingId:a.bookingId,expectedCapturedHold:a.capturedHold});
   if(result?.ok||result?.needsReview)checked++;
  }
  return {ok:true,checked};
 }
});
export const resumeDepositRefund=action({args:{token:v.string(),bookingId:v.id("bookings"),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{await ctx.runMutation(internal.rentalOperations.authorizeRefundRecovery,{token:a.token,operation:"checkout.resumeDepositRefund"});if(!a.confirmed)throw Error("Confirm resuming the saved deposit decision first.");const b:any=await ctx.runQuery(internal.bookings.getForRefund,{bookingId:a.bookingId,includeControlsSnapshot:true});if(!b||(!hasCashDepositPolicy(b.securityPolicyVersion)&&!b.returnDecision?.legacyRefundTracked))throw Error("Refundable-deposit rental required.");return resumeDepositDecision(ctx,a.bookingId,b);}});
export const retryDepositRefund=action({args:{token:v.string(),bookingId:v.id("bookings"),refundId:v.string(),requestId:v.string(),expectedSnapshot:v.string(),reason:v.optional(v.string()),confirmed:v.boolean(),capturedHold:v.optional(v.literal(true))},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.rentalOperations.authorizeRefundRecovery,{token:a.token,operation:"checkout.retryDepositRefund"});if(!a.confirmed)throw Error("Review and confirm the failed deposit refund first.");
 const reason=normalizeDepositRefundRetryReason(a.reason);
 const b:any=await ctx.runQuery(internal.bookings.getForRefund,{bookingId:a.bookingId,includeControlsSnapshot:true});
 const eligible=b?.returnDecision && (a.capturedHold ? b.returnDecision.capturedHoldRefunds?.length : hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision.legacyRefundTracked);
 if(!eligible)throw Error("A saved refundable-security decision is required.");
 const receipts:RefundReceipt[]=a.capturedHold?b.depositHoldReturnReceipts:b.depositReturnReceipts;
 const replay=receipts.find(r=>r.attemptKey===a.requestId);
 if(!replay)assertDepositRefundRetryReasonForNewRequest(reason,process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED);
 let returnedBalance:{id:string;verifiedAt:number}|undefined;
 if(!replay){
  const receipt=receipts.find(r=>r.stripeRefundId===a.refundId);
  if(!receipt||receipt.status!=="failed")throw Error("Only a failed original-card refund can be retried.");
  const client=stripe();const original=await client.refunds.retrieve(a.refundId);
  const pi=typeof original.payment_intent==="string"?original.payment_intent:original.payment_intent?.id;
  if(original.id!==a.refundId||!["failed","canceled"].includes(original.status??"")||pi!==receipt.paymentIntentId||original.currency!=="gbp"||original.amount!==receipt.amountPence||
     a.capturedHold&&(original.metadata?.dbc_deposit_return_type!=="captured_hold"||original.metadata?.dbc_deposit_return_booking!==String(a.bookingId)||
      original.metadata?.dbc_deposit_return_source!==receipt.paymentIntentId||original.metadata?.dbc_deposit_return_pence!==String(receipt.amountPence)||original.metadata?.dbc_deposit_return_attempt!==receipt.attemptKey))
   throw Error("The original refund is not confirmed failed. No new refund was issued.");
  returnedBalance=await returnedRefundBalance(client,original);
 }
 await ctx.runMutation(internal.rentalOperations.authorizeRefundRecovery,{token:a.token,operation:"checkout.retryDepositRefund"});
 await ctx.runMutation(internal.bookings.beginDepositRefundRetry,{token:a.token,bookingId:a.bookingId,refundId:a.refundId,requestId:a.requestId,expectedSnapshot:a.expectedSnapshot,...(reason!==undefined?{reason}:{}),...(returnedBalance?{failureBalanceTransactionId:returnedBalance.id,failureBalanceVerifiedAt:returnedBalance.verifiedAt}:{}),...(a.capturedHold?{capturedHold:true as const}:{})});
 const fresh:any=await ctx.runQuery(internal.bookings.getForRefund,{bookingId:a.bookingId,includeControlsSnapshot:true});
 if(!a.capturedHold)return resumeDepositDecision(ctx,a.bookingId,fresh);
 const saved=fresh?.returnDecision;
 if(!saved)throw Error("The captured refund decision is unavailable.");
 const settlement=await refundCapturedHoldRemainders(ctx,a.bookingId,fresh,saved.capturedHoldRefunds);
 await ctx.runMutation(internal.bookings.finalizeDepositHoldReturn,{bookingId:a.bookingId,capturedForDamagePence:saved.capturedHoldDamagePence??0});
 return {ok:true,refundState:settlement.state};
}});

export const retryRentalRefund=action({args:{token:v.string(),refundId:v.id("rental_refunds"),requestId:v.string(),confirmed:v.boolean(),expectedBookingId:v.optional(v.id("bookings")),expectedAccountId:v.optional(v.id("accounts")),expectedUpdatedAt:v.optional(v.number())},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.rentalOperations.authorizeRefundRecovery,{token:a.token});
 if(!a.confirmed||!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))throw Error("Confirm the failed refund retry first.");
 const job:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:a.refundId});
 if (a.expectedBookingId !== undefined || a.expectedAccountId !== undefined || a.expectedUpdatedAt !== undefined) {
   if (!a.expectedBookingId || !a.expectedAccountId || a.expectedUpdatedAt === undefined || !job ||
       job.bookingId !== a.expectedBookingId || job.expectedAccountId !== a.expectedAccountId ||
       (job.updatedAt !== a.expectedUpdatedAt && !job.retryHistory?.some((row:any) => row.requestId === a.requestId)))
     throw Error("The selected refund changed. Review it again.");
   await ctx.runQuery(internal.adminGafferScope.recheck, { token: a.token, accountId: a.expectedAccountId, bookingId: a.expectedBookingId, includeArchive: false });
 }
 if(!job||job.requestId.startsWith("swap-")||job.refundAmbiguity||job.refundStatusConflict)throw Error("This refund needs review before retrying.");
 const prior=job.retryHistory?.find((row:any)=>row.requestId===a.requestId);
 if(!prior){
  if(job.status!=="failed")throw Error("Only a confirmed failed refund can be retried.");
  const failed=(job.parts??[]).filter((part:any)=>part.status==="failed").sort((x:any,y:any)=>x.paymentIntentId.localeCompare(y.paymentIntentId));
  if(!failed.length||(job.parts??[]).some((part:any)=>part.status!=="failed"&&part.status!=="succeeded"))throw Error("All refund parts must be reconciled first.");
  const client=stripe();
  const returnedBalances=new Map<string,{id:string;verifiedAt:number}>();
  for(const part of job.parts??[]){
   const allocation=job.allocations?.find((row:any)=>row.paymentIntentId===part.paymentIntentId);
   if(!allocation||allocation.amountPence!==part.amountPence||!part.stripeRefundId)throw Error("The failed refund allocation needs review.");
   const provider=await client.refunds.retrieve(part.stripeRefundId);
   const pi=typeof provider.payment_intent==="string"?provider.payment_intent:provider.payment_intent?.id;
   if(provider.id!==part.stripeRefundId||pi!==part.paymentIntentId||provider.amount!==part.amountPence||provider.currency!=="gbp"||
      provider.metadata?.rentalRefundId!==String(job._id)||provider.metadata?.rentalPaymentIntent!==part.paymentIntentId||
      provider.metadata?.bookingId!==String(job.bookingId)||(provider.metadata?.rentalRefundAttempt||undefined)!==part.attemptKey||
      !(part.status==="failed"?["failed","canceled"].includes(provider.status??""):provider.status==="succeeded"))
     throw Error("Stripe no longer confirms this exact refund result. Check its current status first.");
   if(part.status==="failed")returnedBalances.set(part.paymentIntentId,await returnedRefundBalance(client,provider));
  }
  await ctx.runMutation(internal.rentalOperations.beginRentalRefundRetry,{token:a.token,id:job._id,requestId:a.requestId,confirmed:true,providerBookingId:job.bookingId,...(job.expectedAccountId?{providerAccountId:job.expectedAccountId}:{}),
    failedParts:failed.map((part:any)=>({paymentIntentId:part.paymentIntentId,stripeRefundId:part.stripeRefundId,failureBalanceTransactionId:returnedBalances.get(part.paymentIntentId)?.id,failureBalanceVerifiedAt:returnedBalances.get(part.paymentIntentId)?.verifiedAt})),...(a.expectedBookingId ? { expectedBookingId:a.expectedBookingId, expectedAccountId:a.expectedAccountId, expectedUpdatedAt:a.expectedUpdatedAt } : {})});
 }
 return ctx.runAction(api.checkout.refundRental,{token:a.token,bookingId:job.bookingId,requestId:job.requestId,amountPence:job.amountPence,
   ...(job.lineAllocation?{lineIndex:job.lineAllocation.lineIndex}:{}),reason:job.reason});
}});
export const resumeRentalRefund=action({args:{token:v.string(),refundId:v.id("rental_refunds"),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{await ctx.runMutation(internal.rentalOperations.authorizeRefundRecovery,{token:a.token});if(!a.confirmed)throw Error("Confirm resuming the original refund first.");const r:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:a.refundId});if(!r)throw Error("Refund missing");return ctx.runAction(api.checkout.refundRental,{token:a.token,bookingId:r.bookingId,requestId:r.requestId,amountPence:r.amountPence,...(r.lineAllocation?{lineIndex:r.lineAllocation.lineIndex}:{}),reason:r.reason});}});

export const reconcileRentalRefund=internalAction({args:{refundId:v.string()},handler:async(ctx,{refundId}):Promise<any>=>{
  const refund=await stripe().refunds.retrieve(refundId),id=refund.metadata?.rentalRefundId;
  if(!id)return {ignored:true};
  const r:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:id as any});
  if(!r)return {ignored:true};
  const pi=typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent?.id;
  const attemptKey=refund.metadata?.rentalRefundAttempt||undefined;
  const status=refund.status==="succeeded"?"succeeded":refund.status==="failed"||refund.status==="canceled"?"failed":"pending";
  if(!pi||refund.currency!=="gbp"||(refund.metadata?.bookingId&&refund.metadata.bookingId!==String(r.bookingId)))throw Error("Rental refund receipt mismatch.");
  if(r.allocations){
    const allocation=r.allocations.find((row:any)=>row.paymentIntentId===pi);
    if(!allocation||allocation.amountPence!==refund.amount||refund.metadata?.rentalPaymentIntent!==pi||refund.metadata?.bookingId!==String(r.bookingId))throw Error("Rental refund allocation mismatch.");
    let receipt=r.refundReceipts?.find((row:any)=>row.paymentIntentId===pi&&row.attemptKey===attemptKey);
    if(!receipt&&!attemptKey&&refund.metadata?.rentalRefundAttempt===undefined){
      receipt={paymentIntentId:pi,amountPence:allocation.amountPence,attemptedAt:r.createdAt,status:"unknown"};
    }
    if(!receipt)throw Error("Rental refund attempt is not recorded; no settlement was changed.");
    const recorded:any=await ctx.runMutation(internal.rentalOperations.recordRefundReceipt,{id:r._id,receipt:{...receipt,stripeRefundId:refund.id,status},...(status==="failed"?{verifiedProviderFailure:true}:{})});
    if(recorded?.needsReview)return recorded;
    const part:any=await ctx.runMutation(internal.rentalOperations.recordRefundPart,{id:r._id,paymentIntentId:pi,stripeRefundId:refund.id,status,attemptKey});
    if(part?.status==="succeeded"&&r.requestId?.startsWith("swap-"))
      await ctx.scheduler.runAfter(0,internal.rentalSwapPayments.reconcileRefundWebhook,{id:r.requestId.slice("swap-".length) as any});
    return part;
  }
  return recordLegacyRentalRefund(ctx,r,refund);
}});

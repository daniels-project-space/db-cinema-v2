"use node";

import { createHash } from "node:crypto";
import { ConvexError, v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { calculateRentalPrice, normalizeCheckoutRentalTimes } from "./lib/rentalPrice";
import { replacementStockFingerprint } from "../shared/componentReplacementStockFingerprint";
import { agreementsForSecurityPolicy } from "../src/lib/legal";
import { agreementRequestFingerprint, DELIVERY_TERMS_VERSION } from "../shared/rentalAgreement";
import { replacementCustomerOffer } from "./lib/componentReplacementQuoteFields";
import { ASSESSMENT_SECURITY_POLICY_VERSION } from "../shared/rentalSecurity";
import { isCheckoutPhone } from "../shared/checkoutPhone";
import { billingAddressContainsPostcode, billingAddressHasStreetOrLocality, isCheckoutBillingPostcode } from "../shared/checkoutBillingPostcode";
import { MEMBERSHIP_TERMS_VERSION } from "../shared/membership";
import { assertCheckoutLineShape } from "../shared/checkoutLineLimit";
import { TIMED_DELIVERY_PRICING_VERSION } from "../shared/deliveryGroups";
import { replacementReview } from "../shared/componentReplacementReview";
import { COMPONENT_QUOTE_DISABLED, COMPONENT_QUOTE_RATE_LIMITED } from "../shared/checkoutQuoteError";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const clientInput = v.object({
  items: v.array(v.object({ listingId: v.id("listings"), title: v.string(), start: v.number(), end: v.number(), qty: v.number(), total: v.number(), deposit: v.number(), offerType: v.optional(v.string()), pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()), componentReplacementOptionId: v.optional(v.string()) })),
  token: v.optional(v.string()), useAccountCredit: v.optional(v.boolean()),
  selectedMembership: v.optional(v.object({ tier: v.string(), intro: v.union(v.literal("trial"), v.literal("credit"), v.literal("none")), termsVersion: v.string() })),
  customer: v.object({ email: v.string(), name: v.string(), phone: v.string(), billingAddress: v.string(), billingPostcode: v.string() }),
  fulfilment: v.union(v.literal("pickup"), v.literal("delivery")),
  deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
  deliveryPricingVersion: v.optional(v.literal(TIMED_DELIVERY_PRICING_VERSION)),
  address: v.optional(v.string()), deliveryPostcode: v.optional(v.string()),
  pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()),
  promoCode: v.optional(v.string()), protection: v.optional(v.union(v.literal("verify"), v.literal("deposit"))),
});

async function authorizeClientQuote(ctx: any, token?: string, guestCapability?: string) {
  if (process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED !== "true") throw new ConvexError({ code: COMPONENT_QUOTE_DISABLED });
  if (!!token === !!guestCapability) throw Error("Use one quote ownership method.");
  let owner: string;
  if (token) {
    const account = await ctx.runQuery(internal.accounts._byToken, { token });
    if (!account || account.blockedAt != null) throw Error("The rental account is unavailable.");
    owner = `account:${account._id}`;
  } else {
    if (!guestCapability || !/^[a-f0-9]{64}$/.test(guestCapability)) throw Error("A secure guest checkout capability is required.");
    owner = `guest:${guestCapability}`;
  }
  if (!await ctx.runMutation((internal as any).componentReplacementClientLimit.check, { ownerDigest: digest(owner) })) throw new ConvexError({ code: COMPONENT_QUOTE_RATE_LIMITED });
}

export const issueForCustomer = action({
  args: { input: clientInput, requestId: v.string(), guestCapability: v.optional(v.string()) },
  handler: async (ctx, args): Promise<any> => {
    await authorizeClientQuote(ctx, args.input.token, args.guestCapability);
    const quote = await ctx.runAction((internal as any).componentReplacementQuote.issue, args);
    return { ...quote, review: replacementReview(quote.offer) };
  },
});

export const acceptForCustomer = action({
  args: { quoteId: v.id("component_replacement_quotes"), token: v.optional(v.string()), guestCapability: v.optional(v.string()), presentedOffer: replacementCustomerOffer, accepted: v.literal(true) },
  handler: async (ctx, args): Promise<{ acceptedAt: number; reused: boolean }> => {
    await authorizeClientQuote(ctx, args.token, args.guestCapability);
    return ctx.runAction((internal as any).componentReplacementQuote.acceptOffer, args);
  },
});


export const issue = internalAction({
  args: { input: v.any(), requestId: v.string(), guestCapability: v.optional(v.string()) },
  handler: async (ctx, { input, requestId, guestCapability }): Promise<any> => {
    if (!input || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100 || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error("Invalid replacement quote request.");
    assertCheckoutLineShape(input.items);
    if (!isCheckoutPhone(input.customer?.phone)) throw Error("Enter a valid phone number for your rental.");
    const postcode = input.customer?.billingPostcode?.trim();
    if (!isCheckoutBillingPostcode(postcode) || !billingAddressContainsPostcode(input.customer.billingAddress, postcode) ||
        !billingAddressHasStreetOrLocality(input.customer.billingAddress, postcode))
      throw Error("Enter the billing postcode shown in your full billing address.");
    if (input.selectedMembership && input.selectedMembership.termsVersion !== MEMBERSHIP_TERMS_VERSION)
      throw Error("Accept the current membership terms before requesting a replacement offer.");
    if (input.items.some((item: any) => Object.prototype.hasOwnProperty.call(item, "componentReplacement"))) throw Error("The replacement option is invalid.");
    if (input.items.filter((item: any) => item.componentReplacementOptionId !== undefined).length !== 1) throw Error("Choose one replacement for this quote.");
    const items = await Promise.all(input.items.map(async (item: any) => {
      if (Object.prototype.hasOwnProperty.call(item ?? {}, "componentReplacement")) throw Error("The replacement option is invalid.");
      if (item?.componentReplacementOptionId === undefined) return item;
      if (typeof item.componentReplacementOptionId !== "string") throw Error("The replacement option is invalid.");
      const { componentReplacementOptionId: optionId, ...line } = item;
      const componentReplacement = await ctx.runQuery((internal as any).componentReplacementPreview.resolveOption, { listingId: line.listingId, optionId });
      return { ...line, componentReplacement };
    }));
    input = { ...input, items };
    input = normalizeCheckoutRentalTimes(input);
    const pricedAt = Date.now();
    const price = await calculateRentalPrice(ctx, input);
    if (!price.componentReplacementPricingEvidence || !price.componentReplacementCatalogFingerprint || !price.componentReplacementCreditBalances || !price.componentReplacementMembershipFingerprint || input.token && !price.acct) throw Error("The replacement quote is unavailable.");
    if (price.acct && guestCapability !== undefined) throw Error("Use one quote ownership method.");
    if (!price.acct && (typeof guestCapability !== "string" || !/^[a-f0-9]{64}$/.test(guestCapability))) throw Error("A secure guest checkout capability is required.");
    const ownerKey = price.acct ? `account:${price.acct._id}` : `guest:${digest(guestCapability!)}`;
    const indexes = input.items.flatMap((item: any, index: number) => item.componentReplacement ? [index] : []);
    if (indexes.length !== 1) throw Error("The replacement quote is unavailable.");
    const index = indexes[0], line = input.items[index], priced = price.items[index], allocation = priced?.resolvedComponentAllocation;
    if (!allocation || !priced.resolvedPhysicalDemands || !priced.resolvedComponentNames?.original || !priced.resolvedComponentNames?.replacement) throw Error("The replacement quote is unavailable.");
    const stockInput = { listingId: line.listingId, ...line.componentReplacement, start: line.start, end: line.end, quantity: line.qty,
      ...(line.pickupTime ? { pickupTime: line.pickupTime } : {}), ...(line.returnTime ? { returnTime: line.returnTime } : {}),
      otherItems: input.items.filter((_: any, otherIndex: number) => otherIndex !== index).map((item: any) => ({ listingId: item.listingId, start: item.start, end: item.end, qty: item.qty,
        ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) })) };
    const stockFingerprint = replacementStockFingerprint(stockInput, { basePricePence: Math.round(priced.total * 100) - allocation.priceAdjustmentPence, allocation, componentNames: priced.resolvedComponentNames, physicalDemands: priced.resolvedPhysicalDemands, deliverySpec: priced.resolvedDeliverySpec ?? null });
    const catalogItems = input.items.map((item: any) => ({ listingId: item.listingId, start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) }));
    const money = (amount: number) => { const result = Math.round(amount * 100); if (!Number.isSafeInteger(result) || result < 0) throw Error("The replacement quote amounts need review."); return result; };
    const cancellationProtectionEnabled = process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true" && price.securityPolicyVersion === ASSESSMENT_SECURITY_POLICY_VERSION;
    const documents: {kind:string;version:string;title:string}[] = agreementsForSecurityPolicy(price.securityPolicyVersion, cancellationProtectionEnabled).map(({ kind, version, title }) => ({ kind, version, title }));
    if (input.fulfilment === "delivery") documents.push({ kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION, title: "Delivery arrangements" });
    const offer = { version: 1 as const, currency: "GBP" as const, customerEmail: price.customerEmail, customerPhone:input.customer.phone.trim(), ...(input.customer.name ? {customerName:input.customer.name.trim()} : {}), ...(input.customer.billingAddress ? {billingAddress:input.customer.billingAddress.trim()} : {}), billingPostcode:postcode, items: price.items.map(item => ({ listingId: item.listingId, title: item.title, start: item.start, end: item.end, ...(item.pickupTime ? {pickupTime:item.pickupTime} : {}), ...(item.returnTime ? {returnTime:item.returnTime} : {}), quantity: item.qty, totalPence: money(item.total) })),
      replacementIndex: index, originalComponentId: allocation.originalUnitId, replacementComponentId: allocation.replacementUnitId, originalComponentName: priced.resolvedComponentNames.original, replacementComponentName: priced.resolvedComponentNames.replacement, priceAdjustmentPence: allocation.priceAdjustmentPence,
      subtotalPence: money(price.subtotal), discountPence: money(price.totalReduction), deliveryPence: money(price.deliveryFee), sameDayFeePence: money(price.sameDayFee), membershipFeePence: money(price.membershipFee), creditPence: money(price.creditApplied), totalDuePence: money(price.combinedTotalDue), replacementValuePence: money(price.replacementSum), savedCardLimitPence: money(price.savedCardLimit), securityPaymentPence: money(price.depositAmount), securityHoldPence: money(price.depositHoldAmount), securityPolicyVersion: price.securityPolicyVersion, ...(price.securityWaiverReason ? {securityWaiverReason:price.securityWaiverReason} : {}), protection:price.protection, cancellationProtectionEnabled, fulfilment: input.fulfilment,
      funding: { pricingVersion:price.pricingVersion, ...(price.discountAllocationVersion ? {discountAllocationVersion:price.discountAllocationVersion} : {}), benefitKind:price.benefitKind, useAccountCredit:input.useAccountCredit !== false,
        refundCreditPence:money(price.refundCreditApplied), earnedCreditPence:money(price.earnedCreditApplied), membershipCreditPence:money(price.membershipCreditApplied),
        membershipSignupSavingPence:money(price.membershipSignupOfferSaving), weekendSavingPence:money(price.weekendSaving), loyaltySavingPence:money(price.loyaltySaving), quotedDeliveryPence:money(price.quotedDeliveryFee),
        ...(price.appliedCode ? {promoCode:price.appliedCode} : {}), ...(price.referralCode ? {referralCode:price.referralCode} : {}), ...(price.referralRewardId ? {referralRewardId:price.referralRewardId} : {}),
        ...(price.acct ? {creditAccountId:price.acct._id} : {}), ...(price.deliveryBenefitMonth ? {deliveryBenefitMonth:price.deliveryBenefitMonth} : {}),
        ...(input.selectedMembership ? {selectedMembership:{tier:input.selectedMembership.tier,intro:input.selectedMembership.intro,termsVersion:input.selectedMembership.termsVersion}} : {}) },
      ...(input.fulfilment === "delivery" ? { deliveryLegs:input.deliveryLegs ?? "round_trip", ...(input.address ? {deliveryAddress:input.address} : {}), ...(input.deliveryPostcode ? {deliveryPostcode:input.deliveryPostcode} : {}) } : {}), ...(input.pickupTime ? {pickupTime:input.pickupTime} : {}), ...(input.returnTime ? {returnTime:input.returnTime} : {}), documents };
    return ctx.runMutation((internal as any).componentReplacementQuoteState.issue, { ownerKey, requestId, pricedAt, offer, pricingDigest: digest(price.componentReplacementPricingEvidence.fingerprint), stockInput, stockFingerprint, catalogItems, catalogFingerprint: price.componentReplacementCatalogFingerprint,
      replacementIndex: index, securityPolicyVersion: price.securityPolicyVersion, replacementValuePence: Math.round(price.replacementSum * 100), savedCardLimitPence: Math.round(price.savedCardLimit * 100),
      ...(price.acct ? { creditAccountId: price.acct._id } : {}), creditRefundPence: price.componentReplacementCreditBalances.refundPence, creditEarnedPence: price.componentReplacementCreditBalances.earnedPence,
      membershipFingerprint: price.componentReplacementMembershipFingerprint, ...(price.componentReplacementStudioCheck ? { studioMonth: price.componentReplacementStudioCheck.month, studioAvailable: price.componentReplacementStudioCheck.available } : {}),
      ...(price.componentReplacementDeliverySettings ? { deliverySettings: price.componentReplacementDeliverySettings } : {}) });
  },
});

export const acceptOffer = internalAction({
  args: { quoteId: v.id("component_replacement_quotes"), token: v.optional(v.string()), guestCapability: v.optional(v.string()), presentedOffer: replacementCustomerOffer, accepted: v.literal(true) },
  handler: async (ctx, { quoteId, token, guestCapability, presentedOffer, accepted }): Promise<{acceptedAt:number;reused:boolean}> => {
    if (!!token === !!guestCapability) throw Error("Use one quote ownership method.");
    let ownerKey: string;
    if (token) {
      const account = await ctx.runQuery(internal.accounts._byToken, { token });
      if (!account || account.blockedAt != null) throw Error("The rental account is unavailable.");
      ownerKey = `account:${account._id}`;
    } else {
      if (!guestCapability || !/^[a-f0-9]{64}$/.test(guestCapability)) throw Error("A secure guest checkout capability is required.");
      ownerKey = `guest:${digest(guestCapability)}`;
    }
    return ctx.runMutation((internal as any).componentReplacementQuoteState.acceptOffer, { quoteId, ownerKey, presentedOffer, accepted });
  },
});

export const checkoutProof = internalAction({
  args: { quoteId: v.id("component_replacement_quotes"), token: v.optional(v.string()), guestCapability: v.optional(v.string()), requestId: v.string() },
  handler: async (ctx, { quoteId, token, guestCapability, requestId }): Promise<any> => {
    if (!!token === !!guestCapability) throw Error("Use one quote ownership method.");
    let ownerKey: string;
    if (token) {
      const account = await ctx.runQuery(internal.accounts._byToken, { token });
      if (!account || account.blockedAt != null) throw Error("The rental account is unavailable.");
      ownerKey = `account:${account._id}`;
    } else {
      if (!guestCapability || !/^[a-f0-9]{64}$/.test(guestCapability)) throw Error("A secure guest checkout capability is required.");
      ownerKey = `guest:${digest(guestCapability)}`;
    }
    return ctx.runQuery((internal as any).componentReplacementQuoteState.checkoutProof, { quoteId, ownerKey, requestId });
  },
});

export const checkoutPricing = internalAction({
  args: { quoteId: v.id("component_replacement_quotes"), token: v.optional(v.string()), guestCapability: v.optional(v.string()), requestId: v.string(), input: v.any() },
  handler: async (ctx, { quoteId, token, guestCapability, requestId, input }): Promise<any> => {
    if (!!token === !!guestCapability) throw Error("Use one quote ownership method.");
    let ownerKey: string;
    if (token) {
      const account = await ctx.runQuery(internal.accounts._byToken, { token });
      if (!account || account.blockedAt != null) throw Error("The rental account is unavailable.");
      ownerKey = `account:${account._id}`;
    } else {
      if (!guestCapability || !/^[a-f0-9]{64}$/.test(guestCapability)) throw Error("A secure guest checkout capability is required.");
      ownerKey = `guest:${digest(guestCapability)}`;
    }
    if (!input || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100 || input.token !== token || input.items.some((item: any) => Object.prototype.hasOwnProperty.call(item ?? {}, "componentReplacement")))
      throw Error("The replacement basket is invalid.");
    const checked = await ctx.runQuery((internal as any).componentReplacementQuoteState.checkoutPricingContext, { quoteId, ownerKey, requestId });
    const offer = checked.offer;
    if (!offer || input.customer?.email?.trim().toLowerCase() !== offer.customerEmail ||
        input.customer?.name?.trim() !== offer.customerName || input.customer?.phone?.trim() !== offer.customerPhone ||
        input.customer?.billingAddress?.trim() !== offer.billingAddress ||
        input.customer?.billingPostcode?.trim() !== offer.billingPostcode || !isCheckoutBillingPostcode(offer.billingPostcode) ||
        (input.selectedMembership?.tier ?? undefined) !== offer.funding?.selectedMembership?.tier ||
        (input.selectedMembership?.intro ?? undefined) !== offer.funding?.selectedMembership?.intro ||
        (input.selectedMembership?.termsVersion ?? undefined) !== offer.funding?.selectedMembership?.termsVersion ||
        (input.selectedMembership && input.selectedMembership.termsVersion !== MEMBERSHIP_TERMS_VERSION))
      throw Error("The booking details or membership terms changed. Review the replacement offer again.");
    const normalized = normalizeCheckoutRentalTimes(input);
    const catalogItems = normalized.items.map((item: any) => ({ listingId: item.listingId, start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) }));
    if (agreementRequestFingerprint(catalogItems) !== agreementRequestFingerprint(checked.catalogItems) ||
        !Number.isSafeInteger(checked.replacementIndex) || checked.replacementIndex < 0 || checked.replacementIndex >= catalogItems.length)
      throw Error("The replacement basket changed. Review the offer again.");
    const items = normalized.items.map((item: any, index: number) => index === checked.replacementIndex ? { ...item, componentReplacement: checked.selection } : item);
    const price = await calculateRentalPrice(ctx, { ...normalized, items }, undefined,
      checked.existingBookingId ? { excludeReplacementBookingId: checked.existingBookingId } : {});
    if (!price.componentReplacementPricingEvidence || digest(price.componentReplacementPricingEvidence.fingerprint) !== checked.proof.pricingDigest)
      throw Error("The replacement price changed. Review the offer again.");
    return { proof: checked.proof, price };
  },
});

import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { replacementCatalogItems, replacementStockSelection, replacementCustomerOffer } from "./lib/componentReplacementQuoteFields";
import { resolveReplacementStock } from "./componentReplacementPreview";
import { repriceRentalLines } from "./lib/catalogPricing";
import { replacementCatalogFingerprint, replacementStockFingerprint } from "../shared/componentReplacementStockFingerprint";
import { availableCreditRows } from "./lib/checkoutCredit";
import { checkoutBenefitAccount } from "./lib/rentalBenefitAccount";
import { londonMonth, studioDeliveryAvailable } from "./lib/memberDelivery";
import { replacementMembershipFingerprint } from "../shared/componentReplacementMembership";
import { deliveryPricingSettings } from "./lib/deliverySettings";
import { ASSESSMENT_SECURITY_POLICY_VERSION, cardLimitForPolicy, currentRentalSecurityPolicy } from "../shared/rentalSecurity";
import { agreementRequestFingerprint, assertCurrentAgreement, readAgreementSnapshot, DELIVERY_TERMS_VERSION } from "../shared/rentalAgreement";
import { agreementsForSecurityPolicy } from "../src/lib/legal";
import { physicalAllocationValuePence } from "./lib/rentalExposure";
import { issueTransactionComponentAllocation } from "./lib/bookingComponentAllocation";
import { billingAddressContainsPostcode, billingAddressHasStreetOrLocality, isCheckoutBillingPostcode } from "../shared/checkoutBillingPostcode";
import { MEMBERSHIP_TERMS_VERSION } from "../shared/membership";
import { isSameLondonRentalDay } from "../shared/sameDayRentalFee";
import { tierByKey } from "../shared/membership";
import { deliveryAddressMatchesPostcode } from "../shared/deliveryPostcode";
import { isCheckoutPhone, isPhoneLike } from "../shared/checkoutPhone";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const QUOTE_LIFETIME_MS = 15 * 60 * 1000;

function assertReplacementAcceptanceTime(quote: any, now: number) {
  if (!Number.isSafeInteger(quote.acceptedAt) || !Number.isSafeInteger(quote.createdAt) || !Number.isSafeInteger(quote.expiresAt) ||
      quote.acceptedAt < quote.createdAt || quote.acceptedAt > now || quote.acceptedAt >= quote.expiresAt)
    throw Error("The replacement acceptance time needs review.");
}

function acceptedPhysicalAllocation(quoteId: any, physical: any, demands: any[], offer: any) {
  if (!Number.isSafeInteger(physical.weightGrams) || physical.weightGrams < 1 || !Number.isSafeInteger(physical.priceAdjustmentPence) || physical.priceAdjustmentPence !== offer.priceAdjustmentPence || typeof offer.originalComponentName !== "string" || !offer.originalComponentName.trim() || offer.originalComponentName.length > 200 || typeof offer.replacementComponentName !== "string" || !offer.replacementComponentName.trim() || offer.replacementComponentName.length > 200) throw Error("The physical replacement allocation needs review.");
  return { version: "component-allocation-v1" as const, id: String(quoteId), replacementValuePence: physical.replacementValuePence,
    ...(physical.extensionAdjustmentPence ? { extensionAdjustmentPence: physical.extensionAdjustmentPence } : {}),
    components: demands.map((demand: any) => ({ inventoryUnitId: demand.inventoryUnitId, qty: demand.qty })),
    substitution: { originalName: offer.originalComponentName, replacementName: offer.replacementComponentName, priceAdjustmentPence: physical.priceAdjustmentPence, weightGrams: physical.weightGrams } };
}

function assertSameDayPricingCurrent(items: { start: number }[], pricedAt: number, now: number) {
  if (!Number.isSafeInteger(pricedAt) || pricedAt < 0 || pricedAt > now ||
      items.some(item => isSameLondonRentalDay(item.start, pricedAt) !== isSameLondonRentalDay(item.start, now)))
    throw Error("The same-day rental price changed. Review the quote again.");
}

function assertCompleteReplacementOffer(offer: any, acceptedLegacyPhone = false) {
  if (!offer?.customerName?.trim() || !(acceptedLegacyPhone ? isPhoneLike(offer.customerPhone) : isCheckoutPhone(offer.customerPhone)) || offer.customerPhone !== offer.customerPhone.trim() || !offer.billingAddress?.trim() || !isCheckoutBillingPostcode(offer.billingPostcode) ||
      !billingAddressContainsPostcode(offer.billingAddress, offer.billingPostcode) || !billingAddressHasStreetOrLocality(offer.billingAddress, offer.billingPostcode) || !offer.pickupTime || !offer.returnTime ||
      (offer.fulfilment === "delivery" && (!offer.deliveryAddress?.trim() || !offer.deliveryPostcode?.trim())))
    throw Error("Complete the booking details and review the replacement offer.");
  if (offer.fulfilment === "delivery" &&
      !deliveryAddressMatchesPostcode(offer.deliveryAddress, offer.deliveryPostcode))
    throw Error("The delivery postcode must match the delivery address. Review the replacement offer.");
  const funding = offer.funding;
  if (!funding || !funding.pricingVersion || !funding.benefitKind || typeof funding.useAccountCredit !== "boolean" ||
      [funding.refundCreditPence, funding.earnedCreditPence, funding.membershipCreditPence, funding.membershipSignupSavingPence,
        funding.weekendSavingPence, funding.loyaltySavingPence, funding.quotedDeliveryPence].some(amount => !Number.isSafeInteger(amount) || amount < 0) ||
      funding.refundCreditPence + funding.earnedCreditPence + funding.membershipCreditPence !== offer.creditPence)
    throw Error("The replacement funding details need review.");
  const amounts = [offer.subtotalPence, offer.discountPence, offer.deliveryPence, offer.sameDayFeePence,
    offer.membershipFeePence, offer.creditPence, offer.totalDuePence, offer.securityPaymentPence];
  if (amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0) || offer.discountPence > offer.subtotalPence ||
      offer.deliveryPence > funding.quotedDeliveryPence) throw Error("The replacement total needs review.");
  const eligible = offer.subtotalPence - offer.discountPence + offer.deliveryPence + offer.sameDayFeePence;
  const expected = eligible + offer.securityPaymentPence + offer.membershipFeePence - offer.creditPence;
  if (!Number.isSafeInteger(eligible) || !Number.isSafeInteger(expected) || offer.creditPence > eligible || expected !== offer.totalDuePence)
    throw Error("The replacement total needs review.");
}

function assertCurrentReplacementDocuments(quote: any) {
  const cancellationProtectionEnabled = process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true" && quote.securityPolicyVersion === ASSESSMENT_SECURITY_POLICY_VERSION;
  if (!quote.offer || quote.offer.cancellationProtectionEnabled !== cancellationProtectionEnabled) throw Error("The rental agreements changed. Review the new offer.");
  const documents: {kind:string;version:string;title:string}[] = agreementsForSecurityPolicy(quote.securityPolicyVersion, cancellationProtectionEnabled).map(({ kind, version, title }) => ({ kind, version, title }));
  if (quote.offer.fulfilment === "delivery") documents.push({ kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION, title: "Delivery arrangements" });
  if (agreementRequestFingerprint(documents) !== agreementRequestFingerprint(quote.offer.documents)) throw Error("The rental agreements changed. Review the new offer.");
  if (quote.securityPolicyVersion !== currentRentalSecurityPolicy(process.env)) throw Error("The rental security policy changed. Review the new offer.");
}

async function currentStock(ctx: any, stockInput: any, excludeBookingId?: any) {
  const resolved = await resolveReplacementStock(ctx, stockInput, excludeBookingId);
  if (!resolved.kitStockAvailable || !resolved.providedBasketStockAvailable) throw Error("The replacement or basket stock changed. Review it again.");
  return resolved;
}

async function currentCatalog(ctx: any, items: any[]) {
  const prices = await repriceRentalLines(ctx, items);
  if (prices.some(price => !price || price.marketingOnly || price.displayOnly)) throw Error("The basket pricing changed. Review it again.");
  return prices;
}

async function assertCurrentEquipment(ctx: any, record: any, excludeBookingId?: any) {
  const index = record.replacementIndex, items = record.catalogItems, selection = record.stockInput;
  if (!Number.isSafeInteger(index) || index < 0 || index >= items.length || selection.quantity !== 1 || selection.otherItems.some((item: any) => item.qty !== 1))
    throw Error("The replacement basket is invalid.");
  const project = (item: any) => ({ listingId: item.listingId, start: item.start, end: item.end, pickupTime: item.pickupTime ?? null, returnTime: item.returnTime ?? null });
  if (agreementRequestFingerprint(project(items[index])) !== agreementRequestFingerprint(project(selection)) ||
      agreementRequestFingerprint(items.filter((_: any, itemIndex: number) => itemIndex !== index).map(project)) !== agreementRequestFingerprint(selection.otherItems.map(project)))
    throw Error("The replacement basket is invalid.");
  const resolved = await currentStock(ctx, selection, excludeBookingId);
  if (replacementStockFingerprint(selection, resolved) !== record.stockFingerprint) throw Error("The replacement or basket changed. Review it again.");
  if (!resolved.componentNames || record.offer?.originalComponentName !== resolved.componentNames.original || record.offer?.replacementComponentName !== resolved.componentNames.replacement) throw Error("The replacement names changed. Review it again.");
  if (!Number.isSafeInteger(record.offer?.priceAdjustmentPence) || record.offer.priceAdjustmentPence !== resolved.allocation.priceAdjustmentPence) throw Error("The replacement price changed. Review it again.");
  const prices = await currentCatalog(ctx, items);
  if (replacementCatalogFingerprint(items, prices) !== record.catalogFingerprint) throw Error("The basket pricing changed. Review it again.");
  const offeredItems = record.offer?.items;
  if (!Array.isArray(offeredItems) || offeredItems.length !== items.length) throw Error("The replacement offer does not match the basket.");
  let subtotalPence = 0;
  for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
    const item = items[itemIndex], offered = offeredItems[itemIndex], price = prices[itemIndex];
    if (!price) throw Error("The basket pricing changed. Review it again.");
    const basePence = Math.round(price.total * 100);
    const amount = basePence + (itemIndex === index ? resolved.allocation.priceAdjustmentPence : 0);
    if (!Number.isSafeInteger(basePence) || !Number.isSafeInteger(amount) || amount < 0 ||
        !offered || String(offered.listingId) !== String(item.listingId) || offered.title !== price.title ||
        offered.start !== item.start || offered.end !== item.end ||
        (offered.pickupTime ?? null) !== (item.pickupTime ?? null) || (offered.returnTime ?? null) !== (item.returnTime ?? null) ||
        offered.quantity !== 1 || offered.totalPence !== amount)
      throw Error("The replacement offer does not match the basket pricing.");
    subtotalPence += amount;
  }
  if (!Number.isSafeInteger(subtotalPence) || record.offer.subtotalPence !== subtotalPence)
    throw Error("The replacement offer does not match the basket subtotal.");
  if (prices.some((price: any, itemIndex: number) => itemIndex !== index && (!Number.isFinite(price.deposit) || price.deposit < 0 || !Number.isSafeInteger(Math.round(price.deposit * 100)))))
    throw Error("The equipment security value is invalid.");
  const valuePence = prices.reduce((sum: number, price: any, itemIndex: number) => sum + (itemIndex === index ? resolved.allocation.replacementValuePence : Math.round(price.deposit * 100)), 0);
  if (!Number.isSafeInteger(valuePence) || valuePence < 0 || valuePence !== record.replacementValuePence || record.offer.replacementValuePence !== valuePence ||
      Math.round(cardLimitForPolicy(record.securityPolicyVersion, valuePence / 100) * 100) !== record.savedCardLimitPence)
    throw Error("The equipment security value changed. Review the quote again.");
  return resolved;
}

async function assertCurrentCredit(ctx: any, quote: { ownerKey: string; creditAccountId?: any; creditRefundPence: number; creditEarnedPence: number; offer?: any }) {
  if (!Number.isSafeInteger(quote.creditRefundPence) || quote.creditRefundPence < 0 || !Number.isSafeInteger(quote.creditEarnedPence) || quote.creditEarnedPence < 0)
    throw Error("The account credit quote is invalid.");
  const funding = quote.offer?.funding;
  if (!funding || String(funding.creditAccountId ?? "") !== String(quote.creditAccountId ?? "") ||
      !Number.isSafeInteger(funding.refundCreditPence) || funding.refundCreditPence < 0 || funding.refundCreditPence > quote.creditRefundPence ||
      !Number.isSafeInteger(funding.earnedCreditPence) || funding.earnedCreditPence < 0 || funding.earnedCreditPence > quote.creditEarnedPence ||
      !Number.isSafeInteger(funding.membershipCreditPence) || funding.membershipCreditPence < 0 || (funding.membershipCreditPence > 0 && !funding.selectedMembership) ||
      (!funding.useAccountCredit && (funding.refundCreditPence || funding.earnedCreditPence)))
    throw Error("The replacement funding details need review.");
  if (!quote.creditAccountId) {
    if (!quote.ownerKey.startsWith("guest:") || quote.creditRefundPence || quote.creditEarnedPence) throw Error("The account credit quote is invalid.");
    return;
  }
  if (quote.ownerKey !== `account:${quote.creditAccountId}`) throw Error("The account credit quote is invalid.");
  const account = await ctx.db.get(quote.creditAccountId);
  if (!account || account.blockedAt != null) throw Error("The rental account is unavailable.");
  const rows = await availableCreditRows(ctx, quote.creditAccountId);
  const refund = rows.filter((row: any) => row.kind === "refund").reduce((sum: number, row: any) => sum + row.availablePence, 0);
  const earned = rows.filter((row: any) => row.kind === "earned").reduce((sum: number, row: any) => sum + row.availablePence, 0);
  if (refund !== quote.creditRefundPence || earned !== quote.creditEarnedPence) throw Error("The account credit changed. Review the quote again.");
}

async function assertCurrentMembership(ctx: any, quote: { creditAccountId?: any; offer?: {customerEmail:string}; membershipFingerprint: string; studioMonth?: string; studioAvailable?: boolean }) {
  const account = quote.creditAccountId ? await checkoutBenefitAccount(ctx, await ctx.db.get(quote.creditAccountId)) : null;
  if (account && (!quote.offer || account.email.trim().toLowerCase() !== quote.offer.customerEmail.trim().toLowerCase())) throw Error("The rental account does not match the replacement offer.");
  if (replacementMembershipFingerprint(account) !== quote.membershipFingerprint) throw Error("Membership benefits changed. Review the quote again.");
  if ((quote.studioMonth === undefined) !== (quote.studioAvailable === undefined)) throw Error("The delivery benefit quote is invalid.");
  if (quote.studioMonth !== undefined && (!account || quote.studioMonth !== londonMonth() ||
      await studioDeliveryAvailable(ctx, account, quote.studioMonth) !== quote.studioAvailable))
    throw Error("Delivery benefits changed. Review the quote again.");
}

async function assertCurrentDeliverySettings(ctx: any, quote: { offer?: { fulfilment: string }; deliverySettings?: { marginPct: number; maxKm: number } }) {
  if (!quote.deliverySettings) {
    if (quote.offer?.fulfilment === "delivery") throw Error("Delivery pricing needs review. Request a new quote.");
    return;
  }
  const current = deliveryPricingSettings(await ctx.db.query("settings").first());
  if (current.marginPct !== quote.deliverySettings.marginPct || current.maxKm !== quote.deliverySettings.maxKm)
    throw Error("Delivery pricing changed. Review the quote again.");
}

export async function assertReplacementQuoteAtBooking(ctx: any, proof: { quoteId: any; pricingDigest: string; guestOwnerDigest?: string }, accountId?: any, excludeBookingId?: any) {
  if (!/^[a-f0-9]{64}$/.test(proof.pricingDigest) || (accountId && proof.guestOwnerDigest !== undefined) ||
      (!accountId && (typeof proof.guestOwnerDigest !== "string" || !/^[a-f0-9]{64}$/.test(proof.guestOwnerDigest))))
    throw Error("Invalid replacement quote ownership.");
  const quote = await ctx.db.get(proof.quoteId);
  const ownerKey = accountId ? `account:${accountId}` : `guest:${proof.guestOwnerDigest}`;
  if (!quote || quote.ownerKey !== ownerKey) throw Error("Replacement quote is not available for this checkout.");
  if (quote.expiresAt <= Date.now()) throw Error("The replacement quote expired. Request a new quote.");
  if (quote.pricingDigest !== proof.pricingDigest) throw Error("The replacement quote changed. Request a new quote.");
  assertSameDayPricingCurrent(quote.catalogItems, quote.createdAt, Date.now());
  assertCurrentReplacementDocuments(quote);
  const resolved = await assertCurrentEquipment(ctx, quote, excludeBookingId);
  await assertCurrentCredit(ctx, quote);
  await assertCurrentMembership(ctx, quote);
  await assertCurrentDeliverySettings(ctx, quote);
  return { ...quote, resolved };
}

// A stock exclusion is valid only for the pending booking bound to this exact
// accepted quote and agreement request. Never accept a client-supplied ID.
async function pendingReplacementBooking(ctx: any, quote: any, quoteId: any, requestId: string, accountId?: any) {
  if (quote.bookingAgreementRequestId !== requestId) return undefined;
  const booking = await ctx.db.query("bookings").withIndex("by_agreement_request", (q: any) => q.eq("agreementRequestId", requestId)).unique();
  const acceptance = readAgreementSnapshot(booking?.agreementSnapshot)?.replacementAcceptance;
  if (booking?.status !== "pending_payment" || acceptance?.quoteId !== String(quoteId) || acceptance.acceptedAt !== quote.acceptedAt)
    return undefined;
  if (accountId ? String(booking.accountId) !== String(accountId) :
      booking.guestEmail?.trim().toLowerCase() !== quote.offer?.customerEmail?.trim().toLowerCase())
    return undefined;
  return booking._id;
}

async function validatedCheckoutQuote(ctx: any, { quoteId, ownerKey, requestId }: { quoteId: any; ownerKey: string; requestId: string }) {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error("Invalid acceptance attempt.");
    const quote = await ctx.db.get(quoteId);
    if (!quote || quote.ownerKey !== ownerKey) throw Error("Replacement quote is not available for this checkout.");
    const accountId = ownerKey.startsWith("account:") ? quote.creditAccountId : undefined;
    const guestOwnerDigest = ownerKey.startsWith("guest:") ? ownerKey.slice(6) : undefined;
    if ((accountId && ownerKey !== `account:${accountId}`) || (!accountId && !guestOwnerDigest)) throw Error("Invalid replacement quote ownership.");
    const proof = { quoteId, pricingDigest: quote.pricingDigest, ...(guestOwnerDigest ? { guestOwnerDigest } : {}) };
    const existingBookingId = await pendingReplacementBooking(ctx, quote, quoteId, requestId, accountId);
    const checked = await assertReplacementQuoteAtBooking(ctx, proof, accountId, existingBookingId);
    if (!checked.acceptedAt || !checked.acceptedAllocation || checked.acceptedOfferFingerprint !== agreementRequestFingerprint(checked.offer)) throw Error("Review and accept the replacement offer before booking.");
    assertReplacementAcceptanceTime(checked, Date.now());
    const fresh = acceptedPhysicalAllocation(quoteId, checked.resolved.allocation, checked.resolved.physicalDemands, checked.offer);
    if (agreementRequestFingerprint(fresh) !== agreementRequestFingerprint(checked.acceptedAllocation) || await physicalAllocationValuePence(ctx, checked.acceptedAllocation, 1) !== checked.resolved.allocation.replacementValuePence) throw Error("The replacement allocation changed. Review it again.");
    if (checked.bookingAgreementRequestId && checked.bookingAgreementRequestId !== requestId) throw Error("This replacement offer is already linked to another booking attempt. Request a new quote.");
    return { proof, ...(existingBookingId ? { existingBookingId } : {}), offer: checked.offer, replacementIndex: checked.replacementIndex, catalogItems: checked.catalogItems,
      selection: { originalMasterItemId: checked.stockInput.originalMasterItemId, replacementMasterItemId: checked.stockInput.replacementMasterItemId } };
}

export const checkoutProof = internalQuery({
  args: { quoteId: v.id("component_replacement_quotes"), ownerKey: v.string(), requestId: v.string() },
  handler: async (ctx, args) => (await validatedCheckoutQuote(ctx, args)).proof,
});

export const checkoutPricingContext = internalQuery({
  args: { quoteId: v.id("component_replacement_quotes"), ownerKey: v.string(), requestId: v.string() },
  handler: async (ctx, args) => validatedCheckoutQuote(ctx, args),
});

export async function authorizeAcceptedReplacementForBooking(ctx: any, proof: { quoteId: any; pricingDigest: string; guestOwnerDigest?: string }, booking: any) {
  const guestAccountTransition = !!proof.guestOwnerDigest && !!booking.accountId;
  const storedQuote = await ctx.db.get(proof.quoteId);
  const existingBookingId = storedQuote && typeof booking.agreementRequestId === "string"
    ? await pendingReplacementBooking(ctx, storedQuote, proof.quoteId, booking.agreementRequestId, guestAccountTransition ? undefined : booking.accountId)
    : undefined;
  const quote = await assertReplacementQuoteAtBooking(ctx, proof, guestAccountTransition ? undefined : booking.accountId, existingBookingId);
  const offer = quote.offer, physical = quote.resolved.allocation;
  if (!offer || !quote.acceptedAt || quote.acceptedOfferFingerprint !== agreementRequestFingerprint(offer) || !quote.acceptedAllocation) throw Error("Review and accept the replacement offer before booking.");
  assertReplacementAcceptanceTime(quote, Date.now());
  assertCompleteReplacementOffer(offer, true);
  const fresh = acceptedPhysicalAllocation(proof.quoteId, physical, quote.resolved.physicalDemands, offer);
  if (agreementRequestFingerprint(fresh) !== agreementRequestFingerprint(quote.acceptedAllocation) || await physicalAllocationValuePence(ctx, quote.acceptedAllocation, 1) !== physical.replacementValuePence) throw Error("The replacement allocation changed. Review it again.");
  const money = (value: any) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return NaN;
    const pence = value * 100, rounded = Math.round(pence);
    return Number.isSafeInteger(rounded) && Math.abs(pence - rounded) < 1e-7 ? rounded : NaN;
  };
  const items = (booking.lineItems ?? []).map((line: any) => ({ listingId: line.listingId, title: line.title, start: line.start, end: line.end, ...(line.pickupTime ? {pickupTime:line.pickupTime} : {}), ...(line.returnTime ? {returnTime:line.returnTime} : {}), quantity: line.qty, totalPence: money(line.lineTotal) }));
  const currentPrices = await currentCatalog(ctx, quote.catalogItems);
  if (replacementCatalogFingerprint(quote.catalogItems, currentPrices) !== quote.catalogFingerprint ||
      booking.lineItems.length !== currentPrices.length || booking.lineItems.some((line: any, index: number) => {
        const dailyRate = money(currentPrices[index]?.dailyRate);
        return !Number.isSafeInteger(dailyRate) || dailyRate < 0 || money(line.dailyRate) !== dailyRate ||
          line.lateRateBasis !== "unit-v1" || line.checkoutAccessoryOffer ||
          line.checkoutAccessoryOfferPercent !== undefined || line.checkoutAccessoryOfferOriginalTotal !== undefined ||
          line.checkoutAccessoryOfferSaving !== undefined;
      })) throw Error("The replacement rental rates changed. Review the offer again.");
  const documents = (booking.agreementDocs ?? []).map(({kind,version}: any) => ({kind,version}));
  const funding = offer.funding;
  const selectedMembership = funding.selectedMembership;
  if (selectedMembership && selectedMembership.termsVersion !== MEMBERSHIP_TERMS_VERSION)
    throw Error("The membership terms changed. Review the replacement offer again.");
  const membershipCheckout = booking.membershipCheckoutId ? await ctx.db.get(booking.membershipCheckoutId) : null;
  if (selectedMembership ? !membershipCheckout || membershipCheckout.state !== "creating" || membershipCheckout.expiresAt <= Date.now() ||
      String(membershipCheckout.accountId) !== String(booking.creditAccountId) || membershipCheckout.tier !== selectedMembership.tier || membershipCheckout.intro !== selectedMembership.intro || membershipCheckout.termsVersion !== selectedMembership.termsVersion : !!booking.membershipCheckoutId)
    throw Error("The membership selected for the replacement offer changed. Review it again.");
  const selectedTier = selectedMembership ? tierByKey(selectedMembership.tier) : undefined;
  if ((selectedMembership && !selectedTier) || offer.membershipFeePence !== (selectedMembership && selectedMembership.intro !== "trial" ? Math.round(selectedTier!.monthlyGbp * 100) : 0))
    throw Error("The membership price changed. Review the replacement offer again.");
  if (guestAccountTransition) {
    const account = await ctx.db.get(booking.accountId);
    const canonicalAccount = await ctx.db.query("accounts").withIndex("by_email", (query: any) => query.eq("email", offer.customerEmail)).unique();
    if (!selectedMembership || !membershipCheckout || !account || booking.creditAccountId !== booking.accountId ||
        !canonicalAccount || String(canonicalAccount._id) !== String(booking.accountId) || account.blockedAt != null || account.email?.trim().toLowerCase() !== offer.customerEmail ||
        account.hash || account.googleId || account.stripeSubscriptionId || !account.emailVerificationRequired ||
        typeof membershipCheckout.requestId !== "string" || !/^[A-Za-z0-9_-]{32,100}$/.test(membershipCheckout.requestId) ||
        membershipCheckout.bookingId || membershipCheckout.sessionId ||
        typeof booking.agreementRequestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(booking.agreementRequestId) ||
        [quote.guestBoundAccountId, quote.guestBoundMembershipCheckoutId, quote.guestBoundAgreementRequestId].filter(Boolean).length % 3 !== 0)
      throw Error("The guest membership account cannot be linked to this offer.");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(membershipCheckout.requestId));
    const seed = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    if (account.checkoutSeedHash !== seed || (quote.guestBoundAccountId && String(quote.guestBoundAccountId) !== String(booking.accountId)) ||
        (quote.guestBoundMembershipCheckoutId && String(quote.guestBoundMembershipCheckoutId) !== String(booking.membershipCheckoutId)) ||
        (quote.guestBoundAgreementRequestId && quote.guestBoundAgreementRequestId !== booking.agreementRequestId))
      throw Error("The guest membership account cannot be linked to this offer.");
  } else if (quote.guestBoundAccountId || quote.guestBoundMembershipCheckoutId || quote.guestBoundAgreementRequestId) {
    throw Error("The guest replacement offer is already linked to a checkout.");
  }
  const bookingFunding = { pricingVersion:booking.pricingVersion, ...(booking.discountAllocationVersion ? {discountAllocationVersion:booking.discountAllocationVersion} : {}), benefitKind:booking.benefitKind, useAccountCredit:booking.useAccountCredit !== false,
    refundCreditPence:money(booking.refundCreditApplied ?? 0), earnedCreditPence:money(booking.earnedCreditApplied ?? 0), membershipCreditPence:money(booking.membershipCreditApplied ?? 0),
    membershipSignupSavingPence:money(booking.membershipSignupOfferSaving ?? 0), weekendSavingPence:money(booking.weekendSaving ?? 0), loyaltySavingPence:money(booking.loyaltySaving ?? 0), quotedDeliveryPence:money(booking.quotedDeliveryFee ?? booking.deliveryFee),
    ...(booking.promoCode ? {promoCode:booking.promoCode} : {}), ...(booking.referralCode ? {referralCode:booking.referralCode} : {}), ...(booking.referralRewardId ? {referralRewardId:booking.referralRewardId} : {}),
    ...(booking.creditAccountId && !guestAccountTransition ? {creditAccountId:booking.creditAccountId} : {}), ...(booking.deliveryBenefitMonth ? {deliveryBenefitMonth:booking.deliveryBenefitMonth} : {}), ...(selectedMembership ? {selectedMembership} : {}) };
  if (agreementRequestFingerprint(bookingFunding) !== agreementRequestFingerprint(funding)) throw Error("The booking funding differs from the accepted replacement offer. Review it again.");
  if (agreementRequestFingerprint(items) !== agreementRequestFingerprint(offer.items) ||
      agreementRequestFingerprint(documents) !== agreementRequestFingerprint(offer.documents.map(({kind,version}: any) => ({kind,version}))) ||
      booking.customerEmail?.trim().toLowerCase() !== offer.customerEmail || (booking.customerName ?? undefined) !== offer.customerName || booking.phone?.trim() !== offer.customerPhone || (booking.billingAddress ?? undefined) !== offer.billingAddress || (booking.billingPostcode ?? undefined) !== offer.billingPostcode ||
      booking.fulfilment !== offer.fulfilment || (booking.fulfilment === "delivery" && ((booking.deliveryLegs ?? "round_trip") !== offer.deliveryLegs || (booking.address ?? undefined) !== offer.deliveryAddress)) ||
      (booking.pickupTime ?? undefined) !== offer.pickupTime || (booking.returnTime ?? undefined) !== offer.returnTime ||
      booking.securityPolicyVersion !== offer.securityPolicyVersion || (booking.securityWaiverReason ?? undefined) !== offer.securityWaiverReason || booking.protection !== offer.protection || !!booking.cancellationProtectionEnabled !== offer.cancellationProtectionEnabled ||
      money(booking.subtotal) !== offer.subtotalPence || money(booking.discount ?? 0) !== offer.discountPence || money(booking.deliveryFee) !== offer.deliveryPence || money(booking.sameDayFee ?? 0) !== offer.sameDayFeePence ||
      money((booking.refundCreditApplied ?? 0) + (booking.earnedCreditApplied ?? 0) + (booking.membershipCreditApplied ?? 0)) !== offer.creditPence ||
      booking.expectedCheckoutAmountPence !== offer.totalDuePence || money(booking.expectedTotalDue) + offer.membershipFeePence !== offer.totalDuePence || money(booking.savedCardLimit ?? 0) !== offer.savedCardLimitPence || money(booking.depositAmount) !== offer.securityPaymentPence || money(booking.depositHoldAmount ?? 0) !== offer.securityHoldPence)
    throw Error("The booking differs from the accepted replacement offer. Review it again.");
  assertCurrentAgreement({name:booking.agreementName,securityHoldConsent:booking.securityHoldConsent,laterChargeConsent:booking.laterChargeConsent,deliveryAccepted:booking.deliveryAccepted,deliveryLegs:booking.deliveryLegs,documents:booking.agreementDocs,securityPolicyVersion:booking.securityPolicyVersion,cancellationProtectionEnabled:booking.cancellationProtectionEnabled},booking.fulfilment);
  if (typeof booking.agreementRequestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(booking.agreementRequestId) ||
      (quote.bookingAgreementRequestId !== undefined && quote.bookingAgreementRequestId !== booking.agreementRequestId))
    throw Error("This replacement offer is already linked to another booking attempt. Request a new quote.");
  if (!quote.bookingAgreementRequestId || (guestAccountTransition && !quote.guestBoundAccountId))
    await ctx.db.patch(proof.quoteId, { bookingAgreementRequestId: booking.agreementRequestId,
      ...(guestAccountTransition && !quote.guestBoundAccountId ? { guestBoundAccountId:booking.accountId, guestBoundMembershipCheckoutId:booking.membershipCheckoutId, guestBoundAgreementRequestId:booking.agreementRequestId } : {}) });
  return issueTransactionComponentAllocation(ctx, quote.replacementIndex, booking.lineItems, quote.acceptedAllocation);
}

export const issue = internalMutation({
  args: { ownerKey: v.string(), requestId: v.string(), pricedAt: v.number(), offer: replacementCustomerOffer, pricingDigest: v.string(), stockInput: replacementStockSelection, stockFingerprint: v.string(), catalogItems: replacementCatalogItems, catalogFingerprint: v.string(), replacementIndex: v.number(), securityPolicyVersion: v.string(), replacementValuePence: v.number(), savedCardLimitPence: v.number(), creditAccountId: v.optional(v.id("accounts")), creditRefundPence: v.number(), creditEarnedPence: v.number(), membershipFingerprint: v.string(), studioMonth: v.optional(v.string()), studioAvailable: v.optional(v.boolean()), deliverySettings: v.optional(v.object({ marginPct: v.number(), maxKm: v.number() })) },
  handler: async (ctx, args) => {
    const now = Date.now();
    assertCompleteReplacementOffer(args.offer);
    assertCurrentReplacementDocuments(args);
    assertSameDayPricingCurrent(args.catalogItems, args.pricedAt, now);
    if (now - args.pricedAt >= QUOTE_LIFETIME_MS) throw Error("The replacement quote expired. Request a new quote.");
    if (!/^(account:[a-zA-Z0-9_-]+|guest:[a-f0-9]{64})$/.test(args.ownerKey) ||
        !/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId) || !/^[a-f0-9]{64}$/.test(args.pricingDigest))
      throw Error("Invalid replacement quote request.");
    if (args.offer.replacementIndex !== args.replacementIndex || args.offer.replacementValuePence !== args.replacementValuePence || args.offer.savedCardLimitPence !== args.savedCardLimitPence || args.offer.securityPolicyVersion !== args.securityPolicyVersion ||
        args.offer.originalComponentId !== args.stockInput.originalMasterItemId || args.offer.replacementComponentId !== args.stockInput.replacementMasterItemId ||
        [args.offer.subtotalPence, args.offer.discountPence, args.offer.deliveryPence, args.offer.sameDayFeePence, args.offer.membershipFeePence, args.offer.creditPence, args.offer.totalDuePence, args.offer.savedCardLimitPence, args.offer.securityPaymentPence, args.offer.securityHoldPence].some(amount => !Number.isSafeInteger(amount) || amount < 0))
      throw Error("Invalid customer replacement offer.");
    await assertCurrentEquipment(ctx, args);
    await assertCurrentCredit(ctx, args);
    await assertCurrentMembership(ctx, args);
    await assertCurrentDeliverySettings(ctx, args);
    const previous = await ctx.db.query("component_replacement_quotes")
      .withIndex("by_owner_request", q => q.eq("ownerKey", args.ownerKey).eq("requestId", args.requestId)).unique();
    if (previous) {
      if (previous.pricingDigest !== args.pricingDigest || agreementRequestFingerprint(previous.offer) !== agreementRequestFingerprint(args.offer) || previous.stockFingerprint !== args.stockFingerprint || previous.catalogFingerprint !== args.catalogFingerprint || previous.creditRefundPence !== args.creditRefundPence || previous.creditEarnedPence !== args.creditEarnedPence || previous.membershipFingerprint !== args.membershipFingerprint || previous.studioMonth !== args.studioMonth || previous.studioAvailable !== args.studioAvailable || previous.deliverySettings?.marginPct !== args.deliverySettings?.marginPct || previous.deliverySettings?.maxKm !== args.deliverySettings?.maxKm) throw Error("The replacement quote changed. Request a new quote.");
      if (previous.expiresAt <= now) throw Error("The replacement quote expired. Request a new quote.");
      assertSameDayPricingCurrent(previous.catalogItems, previous.createdAt, now);
      return { quoteId: previous._id, expiresAt: previous.expiresAt, offer: previous.offer, reused: true };
    }
    const expiresAt = args.pricedAt + QUOTE_LIFETIME_MS;
    const { pricedAt, ...quote } = args;
    const quoteId = await ctx.db.insert("component_replacement_quotes", { ...quote, createdAt: pricedAt, expiresAt });
    return { quoteId, expiresAt, offer: args.offer, reused: false };
  },
});

export const purgeExpired = internalMutation({
  args: {},
  handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
    const expired = await ctx.db.query("component_replacement_quotes").withIndex("by_expiry", q => q.lte("expiresAt", Date.now() - 24 * 60 * 60 * 1000)).take(100);
    for (const quote of expired) await ctx.db.delete(quote._id);
    return { deleted: expired.length };
  },
});

export const acceptOffer = internalMutation({
  args: { quoteId: v.id("component_replacement_quotes"), ownerKey: v.string(), presentedOffer: replacementCustomerOffer, accepted: v.literal(true) },
  handler: async (ctx, { quoteId, ownerKey, presentedOffer }) => {
    const quote = await ctx.db.get(quoteId);
    if (!quote || quote.ownerKey !== ownerKey) throw Error("Replacement quote is not available for this checkout.");
    if (!quote.offer || agreementRequestFingerprint(quote.offer) !== agreementRequestFingerprint(presentedOffer)) throw Error("The replacement offer changed. Review it again.");
    const acceptedLegacyPhone = !isCheckoutPhone(quote.offer.customerPhone) && quote.acceptedAt !== undefined && !!quote.acceptedAllocation &&
      quote.acceptedOfferFingerprint === agreementRequestFingerprint(quote.offer);
    if (acceptedLegacyPhone) assertReplacementAcceptanceTime(quote, Date.now());
    assertCompleteReplacementOffer(quote.offer, acceptedLegacyPhone);
    const accountId = ownerKey.startsWith("account:") ? quote.creditAccountId : undefined;
    const guestOwnerDigest = ownerKey.startsWith("guest:") ? ownerKey.slice(6) : undefined;
    if (ownerKey.startsWith("account:") && (!accountId || ownerKey !== `account:${accountId}`)) throw Error("Invalid replacement quote ownership.");
    const checked = await assertReplacementQuoteAtBooking(ctx, { quoteId, pricingDigest: quote.pricingDigest, ...(guestOwnerDigest ? { guestOwnerDigest } : {}) }, accountId);
    const physical = checked.resolved.allocation;
    const components = checked.resolved.physicalDemands.map((demand: any) => ({ inventoryUnitId: demand.inventoryUnitId, qty: demand.qty }));
    if (physical.version !== "component-allocation-v1" || !Number.isSafeInteger(physical.replacementValuePence) || physical.replacementValuePence < 1 ||
        !components.length || components.length > 100 || new Set(components.map((component: any) => String(component.inventoryUnitId))).size !== components.length ||
        components.some((component: any) => !component.inventoryUnitId || !Number.isSafeInteger(component.qty) || component.qty < 1 || component.qty > 100))
      throw Error("The physical replacement allocation needs review.");
    const acceptedAllocation = acceptedPhysicalAllocation(quoteId, physical, checked.resolved.physicalDemands, quote.offer);
    if (await physicalAllocationValuePence(ctx, acceptedAllocation, 1) !== physical.replacementValuePence) throw Error("The equipment security value changed. Review the quote again.");
    const fingerprint = agreementRequestFingerprint(quote.offer);
    if (quote.acceptedAt !== undefined) {
      assertReplacementAcceptanceTime(quote, Date.now());
      if (quote.acceptedOfferFingerprint !== fingerprint || agreementRequestFingerprint(quote.acceptedAllocation) !== agreementRequestFingerprint(acceptedAllocation)) throw Error("The replacement offer changed. Review it again.");
      return { acceptedAt: quote.acceptedAt, reused: true };
    }
    const acceptedAt = Date.now();
    await ctx.db.patch(quoteId, { acceptedAt, acceptedOfferFingerprint: fingerprint, acceptedAllocation });
    return { acceptedAt, reused: false };
  },
});

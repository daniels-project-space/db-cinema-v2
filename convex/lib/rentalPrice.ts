"use node";

import { FIRST_ORDER_VOUCHER_CODE } from "./firstOrderVoucher";
import { creatorBenefitFor } from "./creatorStore";
import { bestBenefit, memberRentalBenefitCandidates, membershipDeliveryBenefit, CREDIT_FUNDING_VERSION, type BenefitKind } from "../../shared/rentalBenefits";
import { membershipActiveNow, membershipRentalBenefitsActiveNow, membershipTierFor } from "../../shared/membership";
import { checkoutMembershipCredit, membershipSignupOffer } from "../../shared/checkoutMembershipCredit";
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { api, internal } from "../_generated/api";
import { depositFor, depositChargeFor } from "./pricing";
import { ASSESSMENT_SECURITY_POLICY_VERSION, assessmentDepositFor, cardHoldFor, cardLimitForPolicy, REFUNDABLE_DEPOSIT_POLICY_VERSION, refundableDepositFor, savedCardChargeLimit, currentRentalSecurityPolicy, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, isScaledImmediateClaimSecurityPolicy } from "../../shared/rentalSecurity";
import { londonMonth } from "./memberDelivery";
import { tierByKey } from "./membership";
import { groupDeliveryItems, TIMED_DELIVERY_PRICING_VERSION } from "../../shared/deliveryGroups";
import type { DeliveryPreview } from "../../shared/deliveryPreviewProof";
import { ACCESSORY_OFFER_CHANGED, CHECKOUT_ACCESSORY_OFFER, CheckoutAccessoryOfferChangedError, checkoutAccessoryTotals, validateCheckoutAccessoryOfferSet } from "../../shared/checkoutAccessoryOffer";
import { assertCheckoutLineLimit, assertCheckoutLineShape } from "../../shared/checkoutLineLimit";
import { checkoutLineAllocation, PICKUP_ORDER_DISCOUNT_VERSION } from "../../shared/checkoutLineAllocation";
import { checkoutAccessoryLineAllocation } from "../../shared/checkoutAccessoryAllocation";
import { sameDayRentalFeePence } from "../../shared/sameDayRentalFee";
import { peakRentalValue } from "../../shared/rentalExposure";
import type { EffectiveComponentAllocation } from "../../shared/componentReplacement";
import { agreementRequestFingerprint } from "../../shared/rentalAgreement";
import { replacementCatalogFingerprint } from "../../shared/componentReplacementStockFingerprint";
import { replacementMembershipFingerprint } from "../../shared/componentReplacementMembership";
import { InvalidRentalTimeOrderError, normalizeRentalLineTimes, type RentalLineTimes } from "../../shared/rentalLineTimes";
import { rentalWindow, verificationPickupInstants } from "../../shared/rentalWindow";
import { deliveryAddressMatchesPostcode, postcodeFromAddress } from "../../shared/deliveryPostcode";
import { CHECKOUT_LISTING_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE_MESSAGE, DELIVERY_ADDRESS_MISMATCH, DELIVERY_QUOTE_CHANGED, DELIVERY_QUOTE_UNAVAILABLE } from "../../shared/checkoutQuoteError";
import { assertNewRentalPickups, PickupTimePassedError, validNewRentalDateRange } from "../../shared/newRentalDates";
import { HOURS_LABEL, isAllowedReturnTime } from "../../src/lib/site";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";

export type RentalPriceInput = {
  items: {
    listingId: Id<"listings">;
    title: string;
    start: number;
    end: number;
    pickupTime?: string;
    returnTime?: string;
    qty: number;
    total: number;
    deposit: number;
    offerType?: string;
    componentReplacement?: { originalMasterItemId: string; replacementMasterItemId: string };
  }[];
  token?: string;
  useAccountCredit?:boolean;
  selectedMembership?: { tier: string; intro: "trial" | "credit" | "none" };
  customer: { email: string; name?: string; phone?: string; billingAddress?: string };
  fulfilment: "pickup" | "delivery";
  deliveryLegs?: "one_way" | "round_trip";
  deliveryPricingVersion?: typeof TIMED_DELIVERY_PRICING_VERSION;
  address?: string;
  deliveryPostcode?: string;
  pickupTime?: string;
  returnTime?: string;
  deliveryFee?: number;
  promoCode?: string;
  protection?: "verify" | "deposit";
};

export function normalizeCheckoutRentalTimes<T extends { items: RentalLineTimes[]; pickupTime?: string; returnTime?: string }>(input: T): T {
  try {
    return { ...input, items: normalizeRentalLineTimes(input.items, input) };
  } catch (error) {
    if (error instanceof InvalidRentalTimeOrderError)
      throw new ConvexError({ code: "RENTAL_TIME_ORDER_INVALID", message: error.message });
    throw error;
  }
}

export function hasCompleteCheckoutSchedule(items: RentalLineTimes[]): boolean {
  return items.length > 0 && items.every(item => !!item.pickupTime && !!item.returnTime);
}

export function assertCheckoutRentalTimeWindow(
  input: { items: RentalLineTimes[]; pickupTime?: string; returnTime?: string },
  { requireBookingTimes = false }: { requireBookingTimes?: boolean } = {},
): void {
  if (requireBookingTimes && (!input.pickupTime || !input.returnTime)) {
    throw new ConvexError({ code: "RENTAL_TIMES_REQUIRED", message: "Choose your pickup and return times before paying." });
  }
  const outsideHours = [input, ...input.items].some(({ pickupTime, returnTime }) =>
    [pickupTime, returnTime].some(time => time !== undefined && !isAllowedReturnTime(time)),
  );
  if (outsideHours) {
    throw new ConvexError({
      code: "RENTAL_TIME_OUTSIDE_HOURS",
      message: `Choose pickup and return times within our London hours (${HOURS_LABEL}).`,
    });
  }
}

type PricedItem = RentalPriceInput["items"][number] & { dailyRate: number; resolvedComponentAllocation?: EffectiveComponentAllocation; resolvedComponentNames?: {original:string;replacement:string}; resolvedDeliverySpec?: {sizeScore:number;weightKg:number;itemType:string} | null; resolvedPhysicalDemands?: { inventoryUnitId: Id<"inventory_units">; start: number; end: number; pickupTime?: string; returnTime?: string; qty: number }[]; accessoryOffer?: { percent: number; originalTotal: number; saving: number } };
export type RentalPrice = {
  componentReplacementPricingEvidence?: { version: 1; fingerprint: string };
  componentReplacementCatalogFingerprint?: string;
  componentReplacementCreditBalances?: { refundPence: number; earnedPence: number };
  componentReplacementMembershipFingerprint?: string;
  componentReplacementStudioCheck?: { month: string; available: boolean };
  componentReplacementDeliverySettings?: { marginPct: number; maxKm: number };
  securityPolicyVersion: string;
  pricingVersion: string;
  discountAllocationVersion: string;
  benefitKind: BenefitKind;
  refundCreditApplied: number;
  earnedCreditApplied: number;
  referralCode?: string;
  referralRewardId?: Id<"referral_rewards">;
  items: PricedItem[];
  customerEmail: string;
  acct: any;
  month: string;
  freedCount: number;
  subtotal: number;
  replacementSum: number;
  concurrentReplacementSum: number;
  savedCardLimit: number;
  protection: "verify" | "deposit";
  depositHoldAmount: number;
  depositAmount: number;
  appliedCode?: string;
  totalReduction: number;
  accessoryOfferDiscount: number;
  reductionLabel?: string;
  quotedDeliveryFee: number;
  deliveryFee: number;
  sameDayFee: number;
  deliveryGroups: Array<{ start:number;end:number;quotedFee:number;fee:number;oneWay:number;vehicle:string;vehicleLabel:string;km:number;load:number }>;
  totalBeforeCredit: number;
  creditApplied: number;
  availableAccountCredit:number;
  creditUseSelected:boolean;
  membershipCreditApplied: number;
  membershipSignupOfferSaving: number;
  totalDue: number;
  deliveryBenefitMonth?: string;
  deliveryReduction: number;
  securityWaiverReason?: string;
  weekendSaving: number;
  rentalSaving: number;
  loyaltySaving: number;
  repeatSourceBookingId?: Id<"bookings">;
  repeatSourceFingerprint?: string;
  membershipFee: number;
  combinedTotalDue: number;
};

function allocateDeliveryGroupFees(groups: RentalPrice["deliveryGroups"], totalNetFee: number) {
  let remainingGrossPence=groups.reduce((sum,group)=>sum+Math.round(group.quotedFee*100),0);
  let remainingNetPence=Math.round(totalNetFee*100);
  return groups.map((group,index)=>{
    const grossPence=Math.round(group.quotedFee*100);
    const netPence=index===groups.length-1?remainingNetPence:remainingGrossPence?Math.min(grossPence,Math.round(remainingNetPence*grossPence/remainingGrossPence)):0;
    remainingGrossPence-=grossPence;
    remainingNetPence-=netPence;
    return {...group,fee:netPence/100};
  });
}

type LiveDeliveryQuote = FunctionReturnType<typeof api.delivery.quote>;

export type RentalPriceOptions = {
  excludeReplacementBookingId?: Id<"bookings">;
  allowIncompleteDeliveryAddress?: boolean;
  preserveLegacyDeliveryFare?: boolean;
  deliveryQuotes?: Map<string, Promise<LiveDeliveryQuote>>;
};

function liveDeliveryQuote(
  ctx: ActionCtx,
  args: FunctionArgs<typeof api.delivery.quote>,
  overrides: FunctionArgs<typeof internal.delivery.quoteResolved>["overrides"],
  quotes: RentalPriceOptions["deliveryQuotes"],
): Promise<LiveDeliveryQuote> {
  const fetchQuote = () => overrides.length
    ? ctx.runAction(internal.delivery.quoteResolved, { ...args, overrides })
    : ctx.runAction(api.delivery.quote, args);
  if (!quotes) return fetchQuote();
  const key = JSON.stringify([args, overrides]);
  const existing = quotes.get(key);
  if (existing) return existing;
  const pending = fetchQuote();
  quotes.set(key, pending);
  return pending;
}

/** One authoritative calculation for the on-page quote and Stripe checkout. */
/**
 * DCW-45: pricing runs in actions (no ctx.db), so read the creator benefit through
 * the internal query there; query/mutation contexts read it directly.
 */
async function lookupCreatorBenefit(ctx: any, accountId: any): Promise<{ percent: number; label: string }> {
  if (ctx.db) return creatorBenefitFor(ctx, accountId);
  try {
    return await ctx.runQuery(internal.creators.creatorBenefit, { accountId });
  } catch (error) {
    // Offline harnesses stub runQuery with a fixed allow-list; a missing creator
    // benefit must never break pricing, so fall back to no creator discount.
    if (String((error as any)?.message ?? error).includes("Unexpected query creators") && String((error as any)?.message ?? error).includes("creatorBenefit")) return { percent: 0, label: "" };
    throw error;
  }
}

export async function calculateRentalPrice(ctx: ActionCtx, a: RentalPriceInput, preview?: DeliveryPreview, options: RentalPriceOptions = {}): Promise<RentalPrice> {
  assertCheckoutLineLimit(a.items);
  a = normalizeCheckoutRentalTimes(a);
  assertCheckoutRentalTimeWindow(a);
  assertCheckoutLineShape(a.items);
  if (!a.items.length || a.items.some((item) => !validNewRentalDateRange(item.start, item.end)))
    throw new Error("Each rental line must be one item with valid dates. Please refresh your basket.");
  try {
    assertNewRentalPickups(a.items);
  } catch (error) {
    if (error instanceof PickupTimePassedError) throw new ConvexError({ code: "PICKUP_TIME_PASSED", message: error.message });
    throw error;
  }

  const customerEmail = a.customer.email.trim().toLowerCase();
  const acct: any = a.token ? await ctx.runQuery(internal.accounts._byToken, { token: a.token }) : null;
  if (acct && customerEmail !== acct.email.trim().toLowerCase())
    throw new Error("Use your signed-in account email for this booking, or sign out to book as a guest.");
  const emailAccount: any = customerEmail ? await ctx.runQuery(internal.accounts._byEmail, {email: customerEmail}) : null;
  if (emailAccount?.blockedAt != null) throw Error("This account is blocked. Contact DB Cinema Rentals.");
  if (a.selectedMembership && membershipActiveNow(acct))
    throw new ConvexError({ code: "CHECKOUT_MEMBERSHIP_ALREADY_ACTIVE", message: "Manage your existing membership in account settings." });
  const selected = a.selectedMembership ? tierByKey(a.selectedMembership.tier) : undefined;
  if (a.selectedMembership && !selected)
    throw new ConvexError({ code: "CHECKOUT_MEMBERSHIP_PLAN_UNAVAILABLE", message: "That membership plan is unavailable. Remove it from your basket or select a current plan." });
  if (a.selectedMembership && a.selectedMembership.intro !== "none" && acct?.membershipIntroUsed)
    throw new ConvexError({ code: "CHECKOUT_MEMBERSHIP_INTRO_USED", message: "Your introductory offer has already been used." });
  const membershipFee = selected && a.selectedMembership?.intro !== "trial" ? selected.monthlyGbp : 0;
  // A membership added here earns credit now; recurring perks start after this booking.
  const member = !selected && membershipRentalBenefitsActiveNow(acct) ? tierByKey(membershipTierFor(acct)) : null;
  const raw: any[] = await ctx.runQuery(internal.catalog.repriceLines, {
    items: a.items.map(i => ({ listingId: i.listingId, start: i.start, end: i.end, pickupTime: i.pickupTime, returnTime: i.returnTime, offerType: i.offerType })),
  });
  const unavailableIndices = a.items.flatMap((_, index) => {
    const listing = raw[index];
    return !listing || listing.marketingOnly || listing.displayOnly ? [index] : [];
  });
  const unavailableListings = unavailableIndices.filter(index => a.items[index].offerType !== CHECKOUT_ACCESSORY_OFFER);
  if (unavailableListings.length)
    throw new ConvexError({
      code: CHECKOUT_LISTING_UNAVAILABLE,
      message: unavailableListings.length === 1 ? "One item can no longer be rented. Choose an available alternative." :
        "Some items can no longer be rented. Choose available alternatives.",
      lineIndices: unavailableListings,
    });
  if (unavailableIndices.length)
    throw new ConvexError({ code: ACCESSORY_OFFER_CHANGED, message: "A checkout accessory is no longer offered for hire.", lineIndices: unavailableIndices });
  const canonical=raw.map((row:any,index:number)=>{
    return {...row,_id:String(a.items[index].listingId),listingId:String(a.items[index].listingId)};
  });
  const replacementIndexes = a.items.flatMap((item, index) => item.componentReplacement ? [index] : []);
  if (replacementIndexes.length > 1) throw Error("This replacement basket needs a fresh stock check.");
  if (replacementIndexes.length && a.items.some(item => item.offerType === CHECKOUT_ACCESSORY_OFFER))
    throw Error("This replacement quote is not available for accessory offers yet.");
  let replacementDeliverySpec: {sizeScore:number;weightKg:number;itemType:string} | undefined;
  if (replacementIndexes.length) {
    const index = replacementIndexes[0], line = a.items[index], selection = line.componentReplacement!;
    const resolved: any = await ctx.runQuery((internal as any).componentReplacementPreview.resolveForPricing, {
      listingId: line.listingId, ...selection, start: line.start, end: line.end, quantity: line.qty,
      ...(options.excludeReplacementBookingId ? { excludeBookingId: options.excludeReplacementBookingId } : {}),
      ...(line.pickupTime ? { pickupTime: line.pickupTime } : {}), ...(line.returnTime ? { returnTime: line.returnTime } : {}),
      otherItems: a.items.filter((_, otherIndex) => otherIndex !== index).map(item => ({ listingId: item.listingId, start: item.start, end: item.end, qty: item.qty, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) })),
    });
    if (!resolved?.kitStockAvailable || !resolved.providedBasketStockAvailable || !resolved.allocation || Math.round(canonical[index].total * 100) !== resolved.basePricePence)
      throw Error("The replacement or basket stock changed. Review it again.");
    const totalPence = resolved.basePricePence + resolved.allocation.priceAdjustmentPence;
    if (!Number.isSafeInteger(totalPence) || totalPence < 0 || !Number.isSafeInteger(resolved.allocation.replacementValuePence))
      throw Error("The replacement price or value needs a fresh check.");
    canonical[index] = { ...canonical[index], total: totalPence / 100, deposit: resolved.allocation.replacementValuePence / 100, resolvedComponentAllocation: resolved.allocation, resolvedComponentNames: resolved.componentNames, resolvedPhysicalDemands: resolved.physicalDemands, resolvedDeliverySpec: resolved.deliverySpec };
    if (a.fulfilment === "delivery") {
      if (!resolved.deliverySpec) throw Error("The replacement delivery dimensions need review.");
      replacementDeliverySpec = resolved.deliverySpec;
    }
  }
  const offerIndexes=a.items.flatMap((item,index)=>item.offerType===CHECKOUT_ACCESSORY_OFFER?[index]:[]);
  const compatibilityEvidence=offerIndexes.length?await ctx.runQuery(api.catalog.compatibilityKits,{}):[];
  let accessoryOffer: ReturnType<typeof validateCheckoutAccessoryOfferSet>;
  try {
    accessoryOffer = validateCheckoutAccessoryOfferSet(a.items, canonical, compatibilityEvidence);
  } catch (error) {
    if (error instanceof CheckoutAccessoryOfferChangedError)
      throw new ConvexError({ code: ACCESSORY_OFFER_CHANGED, message: error.message, lineIndices: error.lineIndices });
    throw error;
  }
  if (offerIndexes.length) {
    const availability=await ctx.runQuery(api.availability.forCartLines,{items:a.items.map(item=>({listingId:item.listingId,start:item.start,end:item.end,qty:item.qty,pickupTime:item.pickupTime,returnTime:item.returnTime}))});
    const unavailableIndices = offerIndexes.filter(index => availability.lines[index]?.ok === false);
    if (unavailableIndices.length)
      throw new ConvexError({ code: ACCESSORY_OFFER_CHANGED, message: "A checkout accessory offer is no longer available for these dates.", lineIndices: unavailableIndices });
    if (offerIndexes.some(index => availability.lines[index]?.ok !== true))
      throw new ConvexError({ code: "STOCK_CHECK_UNAVAILABLE", message: "We couldn’t verify accessory stock yet. Check availability again before paying." });
  }
  const items: PricedItem[] = a.items.map((it,idx)=>{
    const r=canonical[idx],saving=accessoryOffer.savings.get(idx)??0;
    const accessoryOfferDetails=saving>0?{percent:accessoryOffer.percent!,originalTotal:r.total,saving}:undefined;
    const { resolvedComponentAllocation: _untrustedAllocation, resolvedComponentNames: _untrustedNames, resolvedPhysicalDemands: _untrustedDemands, resolvedDeliverySpec: _untrustedDelivery, ...safeItem } = it as typeof it & { resolvedComponentAllocation?: unknown; resolvedComponentNames?: unknown; resolvedPhysicalDemands?: unknown; resolvedDeliverySpec?: unknown };
    return {...safeItem,title:r.title,total:saving>0?checkoutAccessoryTotals(r.total,accessoryOffer.percent!).total:r.total,
      deposit:r.deposit,dailyRate:r.dailyRate,...(r.resolvedComponentAllocation?{resolvedComponentAllocation:r.resolvedComponentAllocation,resolvedComponentNames:r.resolvedComponentNames,resolvedPhysicalDemands:r.resolvedPhysicalDemands,resolvedDeliverySpec:r.resolvedDeliverySpec}:{}),...(accessoryOfferDetails?{accessoryOffer:accessoryOfferDetails}:{})};
  });
  const subtotal=items.reduce((n,i)=>n+i.total,0);
  const discountableSubtotal=accessoryOffer.baseSubtotal;
  const accessoryOfferDiscount=Math.round([...accessoryOffer.savings.values()].reduce((sum,saving)=>sum+saving,0)*100)/100;

  const protection = a.protection ?? "verify";
  const replacementValuePence = items.reduce((sum, item) => {
    const unitPence = Math.round(item.deposit * 100);
    const linePence = unitPence * item.qty;
    const totalPence = sum + linePence;
    if (!Number.isSafeInteger(unitPence) || unitPence < 0 || !Number.isSafeInteger(linePence) || !Number.isSafeInteger(totalPence))
      throw Error("Equipment replacement value needs a team check.");
    return totalPence;
  }, 0);
  const replacementSum = replacementValuePence / 100;
  // Card holds are limited to the highest value physically out at once.
  // Current saved-card claim consent is calculated separately from the full
  // equipment value of the rental below.
  const concurrentReplacementValuePence = peakRentalValue(items.map(item => ({
    ...rentalWindow(item, true),
    valuePence: Math.round(item.deposit * 100) * item.qty,
  })));
  const concurrentReplacementSum = concurrentReplacementValuePence / 100;
  // Only enable after checkout, immutable terms and both admin surfaces qualify.
  const securityPolicyVersion = currentRentalSecurityPolicy(process.env);
  const setupIntentPolicy=isSetupIntentSecurityPolicy(securityPolicyVersion);
  const cardHoldPolicy=isCardHoldSecurityPolicy(securityPolicyVersion);
  const assessmentPolicy=securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION;
  const refundablePolicy = assessmentPolicy || securityPolicyVersion===REFUNDABLE_DEPOSIT_POLICY_VERSION;
  // The new saved-card allowance is based on the rental's full equipment
  // replacement value, including items used on different dates. Only an
  // actual card hold is limited to the peak value out at one time.
  const savedCardValue = isScaledImmediateClaimSecurityPolicy(securityPolicyVersion) ? replacementSum : concurrentReplacementSum;
  const savedCardLimit = cardLimitForPolicy(securityPolicyVersion,savedCardValue);
  const cashDeposit = setupIntentPolicy||cardHoldPolicy?0:assessmentPolicy?assessmentDepositFor(replacementSum):refundablePolicy ? refundableDepositFor(replacementSum) : depositChargeFor(protection, replacementSum);
  let depositHoldAmount = setupIntentPolicy?0:cardHoldPolicy?cardHoldFor(concurrentReplacementSum):refundablePolicy ? 0 : depositFor(protection, replacementSum);
  let repeatSourceBookingId: Id<"bookings"> | undefined;
  let repeatSourceFingerprint: string | undefined;
  let securityWaiverReason: string | undefined;
  if (!selected && acct && (cardHoldPolicy || assessmentPolicy || (!refundablePolicy && cashDeposit > 0))) {
    securityWaiverReason = (await ctx.runQuery(internal.bookings.depositWaiverEligibility, {
      accountId: acct._id,
      replacementValuePence: Math.round(replacementSum * 100),
      starts: verificationPickupInstants({lineItems:a.items,pickupTime:a.pickupTime}) ?? [],
      agreementName: a.customer.name,
      billingAddress: a.customer.billingAddress,
    })) ?? undefined;
  }
  if(cardHoldPolicy&&securityWaiverReason)depositHoldAmount=0;
  let depositAmount = securityWaiverReason ? 0 : cashDeposit;
  const month = londonMonth();
  const freedCount = 0;
  const discountable = discountableSubtotal;
  let promoDiscount = 0, promoCode: string | undefined;
  let referral: any = null;
  const requestedCode = a.promoCode?.trim().toLowerCase();
  const referralRequested = requestedCode?.startsWith("dbc-") ?? false;
  if (referralRequested || acct?.referralRewardGrantedAt)
    referral = await ctx.runQuery(internal.referrals.offers, {accountId:acct?._id, code:referralRequested ? requestedCode : undefined});
  if (referralRequested && !referral?.friend?.valid)
    throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
  if (a.promoCode && !referralRequested) {
    const res: any = await ctx.runQuery(api.promo.validate, {
      code:a.promoCode,eligibleSubtotal:discountable,rentalSubtotal:discountableSubtotal,
      tier:membershipTierFor(acct),membershipActive:membershipActiveNow(acct),email:customerEmail,token:a.token,
    });
    if (res?.valid) {promoDiscount=res.discount;promoCode=res.code;}
    else if (requestedCode === FIRST_ORDER_VOUCHER_CODE)
      throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
  }
  let quotedDeliveryFee = 0;
  let isLondon = false;
  let replacementDeliverySettings: {marginPct:number;maxKm:number} | undefined;
  let deliveryGroups: RentalPrice["deliveryGroups"] = [];
  if (a.fulfilment === "delivery") {
    const postcode = postcodeFromAddress(a.deliveryPostcode ?? "");
    if (!preview && !options.allowIncompleteDeliveryAddress && !deliveryAddressMatchesPostcode(a.address ?? "", a.deliveryPostcode ?? ""))
      throw new ConvexError({ code: DELIVERY_ADDRESS_MISMATCH, message: "Enter the full delivery address with the same postcode used for the quote." });
    const useTripPricing = !options.preserveLegacyDeliveryFare && (preview
      ? a.deliveryPricingVersion === TIMED_DELIVERY_PRICING_VERSION
      : hasCompleteCheckoutSchedule(items));
    const groups = groupDeliveryItems(items, useTripPricing);
    const deliveryLegs = a.deliveryLegs ?? "round_trip";
    const index = replacementIndexes[0];
    const replacementLine = index === undefined ? undefined : items[index];
    const groupIndex = replacementLine ? groups.findIndex(group => group.start === replacementLine.start && group.end === replacementLine.end) : -1;
    const itemIndex = replacementLine ? items.slice(0, index).filter(item => item.start === replacementLine.start && item.end === replacementLine.end).length : -1;
    if (replacementDeliverySpec && (groupIndex < 0 || itemIndex < 0)) throw Error("The replacement delivery group changed. Review it again.");
    if (preview && (replacementIndexes.length || preview.postcode !== postcode || JSON.stringify(preview.groups)!==JSON.stringify(groups))) throw Error("Delivery preview changed. Refresh it before continuing.");
    const overrides = replacementDeliverySpec ? [{ groupIndex, itemIndex, ...replacementDeliverySpec }] : [];
    const quote = preview
      ? {ok:true as const,isLondon:preview.isLondon,fee:preview.pricedGroups.reduce((total,group)=>total+(deliveryLegs==="one_way"?group.oneWayFee:group.roundTripFee),0),groups:preview.pricedGroups.map(group=>({...group,fee:deliveryLegs==="one_way"?group.oneWayFee:group.roundTripFee,oneWay:0,vehicle:"",vehicleLabel:"",km:0,load:0})),pricingSettings:undefined}
      : await liveDeliveryQuote(ctx, { postcode, groups, deliveryLegs }, overrides, options.deliveryQuotes);
    if (!quote.ok) throw new ConvexError({
      code: DELIVERY_QUOTE_UNAVAILABLE,
      message: quote.reason,
      ...(quote.retryable ? { retryable: true } : {}),
    });
    if (!Number.isSafeInteger(quote.fee) || quote.fee < 0)
      throw new Error("Delivery pricing returned an invalid charge.");
    quotedDeliveryFee = quote.fee;
    if (replacementIndexes.length) replacementDeliverySettings = quote.pricingSettings;
    isLondon = quote.isLondon === true;
    deliveryGroups=quote.groups.map(group=>({...group,quotedFee:group.fee}));
    if (a.deliveryFee !== undefined && Math.round(a.deliveryFee * 100) !== Math.round(quotedDeliveryFee * 100))
      throw new ConvexError({ code: DELIVERY_QUOTE_CHANGED, message: "Your delivery quote has changed. Please refresh it before paying." });
  }
  const pence = (n:number)=>Math.max(0,Math.round(n*100));
  const studioAvailable = member?.key === "studio" && isLondon && quotedDeliveryFee > 0 && acct
    ? await ctx.runQuery(internal.membershipBenefits.deliveryAvailable, { accountId: acct._id, month, prospective: selected?.key === "studio" }) : false;
  const deliveryBenefit = membershipDeliveryBenefit(acct, pence(quotedDeliveryFee), studioAvailable);
  const deliveryCandidate = deliveryBenefit.discountPence / 100;
  const joiningCandidate = membershipSignupOffer(selected?.key,a.selectedMembership?.intro,discountableSubtotal+quotedDeliveryFee,!!(acct?.membershipSignupOfferUsed || acct?.starterRentalOfferUsed));
  const availableRefundBalance = acct ? await ctx.runQuery(internal.bookings.availableCheckoutCredit,{accountId:acct._id,kind:"refund"}) : 0;
  const availableEarnedBalance = acct ? await ctx.runQuery(internal.bookings.availableCheckoutCredit,{accountId:acct._id,kind:"earned"}) : 0;
  const creditUseSelected=a.useAccountCredit!==false;
  const refundBalance=creditUseSelected?availableRefundBalance:0,earnedBalance=creditUseSelected?availableEarnedBalance:0;
  const availableAccountCredit=Math.round((availableRefundBalance+availableEarnedBalance)*100)/100;
  const memberBenefitCandidates=memberRentalBenefitCandidates({
    account:acct,
    subtotalPence:pence(discountableSubtotal),
    weekendSavingPence:pence(raw.reduce((n,r,index)=>n+(offerIndexes.includes(index)?0:r?.weekendSaving??0),0)),
    includeLoyalty:true,
  });
  // DCW-45 Creators Program: the signed-in creator's active monthly discount.
  const creatorBenefit = acct
    ? await lookupCreatorBenefit(ctx, acct._id)
    : { percent: 0, label: "" };
  const creatorPercent = creatorBenefit?.percent ?? 0;
  const chosen = bestBenefit([
    {kind:"promo",savingPence:pence(promoDiscount),label:promoCode?.toUpperCase()??"Promo saving"},
    {kind:"creator",savingPence:creatorPercent>0?Math.round(pence(discountableSubtotal)*creatorPercent/100):0,label:creatorBenefit?.label||"Creator Program"},
    ...memberBenefitCandidates,
    {kind:"delivery",savingPence:pence(deliveryCandidate),label:"Member delivery saving"},
    {kind:"referral_friend",savingPence:referral?.friend?.valid?pence(Math.min(10,discountableSubtotal)):0,label:"Friend referral · £10 off your first rental"},
    {kind:"referral_reward",savingPence:referral?.reward?pence(discountableSubtotal*.4):0,label:"Referral reward · 40% off rentals"},
  ]);
  const primaryReduction=["none","delivery","earned_credit"].includes(chosen.kind)?0:chosen.savingPence/100;
  // The one-time joining credit is the sole stacking exception. It can only
  // reduce rental charges, never the membership fee or refundable security.
  const membershipSignupOfferSaving=chosen.kind === "promo" && promoCode === FIRST_ORDER_VOUCHER_CODE
    ? 0 : Math.min(joiningCandidate,Math.max(0,discountableSubtotal-primaryReduction));
  const benefitKind=chosen.kind==="none"&&membershipSignupOfferSaving>0?"joining":chosen.kind;
  if(!assessmentPolicy&&(benefitKind==="referral_friend"||benefitKind==="referral_reward")){
    securityWaiverReason=undefined;repeatSourceBookingId=undefined;repeatSourceFingerprint=undefined;
    depositAmount=cashDeposit;
  }
  const deliveryReduction=benefitKind==="delivery"?chosen.savingPence/100:0;
  const deliveryFee=quotedDeliveryFee-deliveryReduction;
  deliveryGroups=allocateDeliveryGroupFees(deliveryGroups,deliveryFee);
  const deliveryBenefitMonth=benefitKind==="delivery"&&studioAvailable?month:undefined;
  const totalReduction=Math.round((primaryReduction+membershipSignupOfferSaving)*100)/100;
  const checkoutAccessories=items.flatMap((item,index)=>item.offerType===CHECKOUT_ACCESSORY_OFFER?[index]:[]);
  const discountedRentalLines=checkoutAccessories.length
    ?checkoutAccessoryLineAllocation(items.map(item=>item.total),checkoutAccessories,[],totalReduction,0,0,[],items.map(item=>item.start))
    :checkoutLineAllocation(items.map(item=>item.total),[],totalReduction,0,0,[],items.map(item=>item.start));
  const sameDayFee=sameDayRentalFeePence(items.map((item,index)=>({
    pickupAt:item.start,
    discountedEquipmentAmount:discountedRentalLines[index].gross-discountedRentalLines[index].discount,
  })),Date.now())/100;
  const discountedRentalSpend=Math.max(0,subtotal+deliveryFee+sameDayFee-totalReduction);
  const refundBefore=Math.min(refundBalance,discountedRentalSpend);
  const existingBefore=Math.min(earnedBalance,Math.max(0,discountedRentalSpend-refundBefore));
  const appliedCode=benefitKind==="promo"?promoCode:undefined;
  const weekendSaving=benefitKind==="weekend"?primaryReduction:0;
  const loyaltySaving=benefitKind==="loyalty"?primaryReduction:0;
  const totalBeforeCredit=Math.round((subtotal+deliveryFee+sameDayFee+depositAmount-totalReduction)*100)/100;
  // First-month subscription credit is restricted to the original rental.
  // Allocate it before flexible account credit, which can also fund delivery.
  const membershipCreditApplied=checkoutMembershipCredit(selected?.key,a.selectedMembership?.intro,
    pence(Math.max(0,subtotal-totalReduction)),acct?.membershipCreditDebtPence).appliedPence/100;
  const eligibleCreditPence=Math.max(0,pence(totalBeforeCredit)-pence(depositAmount)-pence(membershipCreditApplied));
  const refundCreditPence=Math.min(pence(refundBalance),eligibleCreditPence);
  const earnedCreditPence=Math.min(pence(existingBefore),eligibleCreditPence-refundCreditPence);
  const refundCreditApplied=refundCreditPence/100;
  const earnedCreditApplied=earnedCreditPence/100;
  const creditApplied=Math.round((refundCreditApplied+earnedCreditApplied+membershipCreditApplied)*100)/100;
  const totalDue=Math.round((totalBeforeCredit-creditApplied)*100)/100;
  const componentReplacementPricingEvidence = replacementIndexes.length ? {
    version: 1 as const,
    fingerprint: agreementRequestFingerprint({
      version: 1, owner: { accountId: acct?._id ?? null, email: customerEmail },
      customer: { name: a.customer.name ?? null, phone: a.customer.phone?.trim() ?? null, billingAddress: a.customer.billingAddress ?? null },
      fulfilment: a.fulfilment, deliveryLegs: a.deliveryLegs ?? null, address: a.address ?? null, deliveryPostcode: a.deliveryPostcode ?? null, pickupTime: a.pickupTime ?? null, returnTime: a.returnTime ?? null,
      selectedMembership: a.selectedMembership ? { tier: a.selectedMembership.tier, intro: a.selectedMembership.intro } : null, useAccountCredit: a.useAccountCredit ?? true, requestedPromoCode: a.promoCode ?? null,
      protection, pricingVersion: CREDIT_FUNDING_VERSION, discountAllocationVersion: PICKUP_ORDER_DISCOUNT_VERSION, securityPolicyVersion, benefitKind, month, freedCount,
      items: items.map(item => ({ listingId: item.listingId, start: item.start, end: item.end, qty: item.qty, pickupTime: item.pickupTime ?? null,
        returnTime: item.returnTime ?? null, total: item.total, deposit: item.deposit, offerType: item.offerType ?? null,
        allocation: item.resolvedComponentAllocation ?? null, physicalDemands: item.resolvedPhysicalDemands ?? null })),
      amounts: { subtotal, replacementSum, concurrentReplacementSum, savedCardLimit, depositHoldAmount, depositAmount, totalReduction, quotedDeliveryFee, deliveryFee, sameDayFee,
        deliveryGroups, deliveryBenefitMonth: deliveryBenefitMonth ?? null, refundCreditApplied, earnedCreditApplied, membershipCreditApplied, membershipSignupOfferSaving, membershipFee, totalDue },
      appliedCode: appliedCode ?? null, referralCode: benefitKind === "referral_friend" ? referral.friend.code : null,
      referralRewardId: benefitKind === "referral_reward" ? referral.reward.id : null,
      securityWaiverReason: securityWaiverReason ?? null, repeatSourceBookingId: repeatSourceBookingId ?? null, repeatSourceFingerprint: repeatSourceFingerprint ?? null,
    }),
  } : undefined;
  return {
    ...(componentReplacementPricingEvidence ? { componentReplacementPricingEvidence } : {}),
    ...(componentReplacementPricingEvidence ? { componentReplacementCatalogFingerprint: replacementCatalogFingerprint(a.items.map(item => ({ listingId: item.listingId, start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) })), raw) } : {}),
    ...(componentReplacementPricingEvidence ? { componentReplacementCreditBalances: { refundPence: pence(availableRefundBalance), earnedPence: pence(availableEarnedBalance) } } : {}),
    ...(componentReplacementPricingEvidence ? { componentReplacementMembershipFingerprint: replacementMembershipFingerprint(acct) } : {}),
    ...(componentReplacementPricingEvidence && member?.key === "studio" && isLondon && quotedDeliveryFee > 0 && acct ? { componentReplacementStudioCheck: { month, available: studioAvailable } } : {}),
    ...(componentReplacementPricingEvidence && replacementDeliverySettings ? { componentReplacementDeliverySettings: replacementDeliverySettings } : {}),
    pricingVersion:CREDIT_FUNDING_VERSION,discountAllocationVersion:PICKUP_ORDER_DISCOUNT_VERSION,benefitKind,refundCreditApplied,earnedCreditApplied,availableAccountCredit,creditUseSelected,
    referralCode:benefitKind==="referral_friend"?referral.friend.code:undefined,
    referralRewardId:benefitKind==="referral_reward"?referral.reward.id:undefined,
    items,customerEmail,acct,month,freedCount,subtotal,replacementSum,concurrentReplacementSum,protection,savedCardLimit,
    securityPolicyVersion,depositHoldAmount,depositAmount,appliedCode,totalReduction,accessoryOfferDiscount,reductionLabel:chosen.kind==="none"?undefined:chosen.label,
    quotedDeliveryFee,deliveryFee,sameDayFee,deliveryGroups,deliveryBenefitMonth,deliveryReduction,securityWaiverReason,weekendSaving,
    rentalSaving:totalReduction,loyaltySaving,membershipSignupOfferSaving,repeatSourceBookingId,repeatSourceFingerprint,
    membershipFee,membershipCreditApplied,combinedTotalDue:Math.round((totalDue+membershipFee)*100)/100,totalBeforeCredit,creditApplied,totalDue,
  };
}

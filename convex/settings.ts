import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { isCancellationProtectionEnabled } from "../shared/gafferPublicKnowledge";
import { deliveryPricingSettings } from "./lib/deliverySettings";
import {
  checkoutMailTransportReadiness,
  rentalCheckoutReady,
  rentalMailConfiguration,
  rentalPaymentConfiguration,
  rentalReceiptConfigured,
  rentalLaunchChecks,
  rentalVerificationConfigured,
} from "./lib/rentalCheckoutReadiness";
import { canUseGmailTransactional } from "./gmailConnection";
import { isProtectedPickupPhone, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "./lib/pickupLocation";
import { checkoutProfilePhotoRequired } from "./lib/checkoutPhotoPolicy";
import { OPENING_HOURS_RANGE } from "../shared/londonTime";
import { cleanClosedDates, normaliseAutoHide, resolveHolidayHours, type HolidayHoursStored } from "../src/lib/holidayHours";
import { ASSESSMENT_SECURITY_POLICY_VERSION, CARD_HOLD_SECURITY_POLICY_VERSION, currentRentalSecurityPolicy, isSetupIntentSecurityPolicy, REFUNDABLE_DEPOSIT_POLICY_VERSION } from "../shared/rentalSecurity";

const DEFAULTS = {
  deliveryMarginPct: 10,
  deliveryMaxKm: 30,
  openingHours: `${OPENING_HOURS_RANGE}, daily`,
  acceptingOrders: true,
  googleReviewUrl: "",
  businessAddress: TRAFALGAR_PICKUP_ADDRESS,
  businessPhone: "",
};

function configFrom(d: any) {
  const delivery = deliveryPricingSettings(d);
  const securityPolicyVersion = currentRentalSecurityPolicy(process.env);
  const assessmentSecurityEnabled=securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION;
  return {
    deliveryMarginPct: delivery.marginPct,
    deliveryMaxKm: delivery.maxKm,
    deliveryTimedTripPricing: true,
    openingHours: d?.openingHours ?? DEFAULTS.openingHours,
    openingHoursConfigured: typeof d?.openingHours === "string" && !!d.openingHours.trim(),
    acceptingOrders: d?.acceptingOrders ?? DEFAULTS.acceptingOrders,
    refundableDepositEnabled:assessmentSecurityEnabled||securityPolicyVersion===REFUNDABLE_DEPOSIT_POLICY_VERSION,
    cardHoldSecurityEnabled:securityPolicyVersion===CARD_HOLD_SECURITY_POLICY_VERSION,
    setupIntentSecurityEnabled:isSetupIntentSecurityPolicy(securityPolicyVersion),
    cancellationProtectionEnabled:isCancellationProtectionEnabled({cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true",assessmentSecurityEnabled}),
    assessmentSecurityEnabled,
    checkoutProfilePhotoRequired: checkoutProfilePhotoRequired(),
    checkoutEnabled: process.env.RENTAL_CHECKOUT_ENABLED === "true" && (d?.acceptingOrders ?? DEFAULTS.acceptingOrders),
    rentalCheckoutEnabled: rentalCheckoutReady(d?.acceptingOrders ?? DEFAULTS.acceptingOrders),
    googleReviewUrl: d?.googleReviewUrl ?? DEFAULTS.googleReviewUrl,
    businessAddress: typeof d?.businessAddress === "string" && d.businessAddress.trim() ? d.businessAddress : DEFAULTS.businessAddress,
    businessPhone: d?.businessPhone ?? DEFAULTS.businessPhone,
  };
}

/** Public config read (used by delivery, checkout, UI). Falls back to defaults. */
export const get = query({
  args: { readAttempt: v.optional(v.number()) },
  handler: async (ctx) => {
    const d = await ctx.db.query("settings").first();
    const { businessAddress: _businessAddress, businessPhone, ...publicConfig } = configFrom(d);
    const holidayHours = holidayStored(d);
    const phone = typeof businessPhone === "string" ? businessPhone.trim() : "";
    // Keep quoting available when the payment or confirmation configuration is incomplete.
    const rentalPaymentConfigured = publicConfig.rentalCheckoutEnabled && rentalVerificationConfigured() &&
      !!rentalPaymentConfiguration() && rentalReceiptConfigured();
    const mail = rentalMailConfiguration();
    const gmailReady = rentalPaymentConfigured && (!mail.resendReady || mail.privateVerificationEnabled) &&
      canUseGmailTransactional(await ctx.db.query("gmail_connections").first());
    const mailReadiness = checkoutMailTransportReadiness({ ...mail, gmailReady });
    const rentalPaymentReady = rentalPaymentConfigured && mailReadiness.confirmation && mailReadiness.paidVerification;
    return { ...publicConfig, rentalPaymentReady, businessPhone: isProtectedPickupPhone(phone) ? "" : phone, holidayHours };
  },
});

export const pickupAddress = internalQuery({
  args: {},
  // Preserve the legacy result shape for already-running confirmation workers.
  handler: async () => ({ businessAddress: `${TRAFALGAR_PICKUP_ADDRESS}\n${TRAFALGAR_PICKUP_INSTRUCTIONS}` }),
});

export const adminGet = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token))
      return { authorized: false as const };
    const d = await ctx.db.query("settings").first();
    const config = configFrom(d);
    const gmailReady = canUseGmailTransactional(await ctx.db.query("gmail_connections").first());
    return { authorized: true as const, config, launchChecks: rentalLaunchChecks(config.acceptingOrders, gmailReady), pickupAddress: TRAFALGAR_PICKUP_ADDRESS, pickupInstructions: TRAFALGAR_PICKUP_INSTRUCTIONS };
  },
});

/**
 * Ops-only override write, for the CLI (`convex run settings:opsPatch '{...}'`).
 *
 * The stored row SHADOWS the DEFAULTS above — configFrom prefers it — so
 * changing a default in code does nothing while a stale value sits in the
 * database. The only other write path is adminUpdate, which needs ADMIN_TOKEN
 * and a browser. Internal, so it is unreachable from any client.
 */
export const opsPatch = internalMutation({
  args: {
    openingHours: v.optional(v.string()),
    acceptingOrders: v.optional(v.boolean()),
    businessAddress: v.optional(v.string()),
    businessPhone: v.optional(v.string()),
  },
  handler: async (ctx, patch) => {
    const existing = await ctx.db.query("settings").first();
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("settings", { ...DEFAULTS, ...patch });
    return configFrom(await ctx.db.query("settings").first());
  },
});

export const adminUpdate = mutation({
  args: {
    token: v.string(),
    deliveryMarginPct: v.optional(v.number()),
    deliveryMaxKm: v.optional(v.number()),
    openingHours: v.optional(v.string()),
    acceptingOrders: v.optional(v.boolean()),
    googleReviewUrl: v.optional(v.string()),
    businessAddress: v.optional(v.string()),
    businessPhone: v.optional(v.string()),
  },
  handler: async (ctx, { token, ...patch }) => {
    await assertAdmin(ctx, token, "settings.adminUpdate");
    const existing = await ctx.db.query("settings").first();
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("settings", { ...DEFAULTS, ...patch });
    return { ok: true };
  },
});

/** Raw saved holiday values; null means unset so clients apply the built-in fallback. */
function holidayStored(d: any): HolidayHoursStored {
  return {
    bannerEnabled: typeof d?.holidayBannerEnabled === "boolean" ? d.holidayBannerEnabled : null,
    bannerText: typeof d?.holidayBannerText === "string" ? d.holidayBannerText : null,
    closedDates: Array.isArray(d?.holidayClosedDates) ? d.holidayClosedDates : null,
    autoHideAfter: typeof d?.holidayAutoHideAfter === "string" ? d.holidayAutoHideAfter : null,
    checkoutNotice: typeof d?.holidayCheckoutNotice === "string" ? d.holidayCheckoutNotice : null,
  };
}

export const adminHolidayHours = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const };
    const stored = holidayStored(await ctx.db.query("settings").first());
    return { authorized: true as const, stored, effective: resolveHolidayHours(stored) };
  },
});

export const adminSaveHolidayHours = mutation({
  args: {
    token: v.string(),
    bannerEnabled: v.boolean(),
    bannerText: v.string(),
    closedDates: v.array(v.string()),
    autoHideAfter: v.string(),
    checkoutNotice: v.string(),
  },
  handler: async (ctx, { token, bannerEnabled, bannerText, closedDates, autoHideAfter, checkoutNotice }) => {
    await assertAdmin(ctx, token, "settings.adminSaveHolidayHours");
    const text = bannerText.trim();
    if (!text || text.length > 300) throw new Error("Banner message must be 1–300 characters.");
    if (closedDates.length > 120) throw new Error("Keep the closed-date list to 120 dates or fewer.");
    const bad = closedDates.find((d) => cleanClosedDates([d]).length !== 1);
    if (bad !== undefined) throw new Error(`Invalid closed date: ${String(bad).slice(0, 20)}. Use YYYY-MM-DD.`);
    const hide = normaliseAutoHide(autoHideAfter);
    if (hide === null) throw new Error("Auto-hide must be a date (YYYY-MM-DD) or empty.");
    const notice = checkoutNotice.trim();
    if (notice.length > 400) throw new Error("Closed-day notice must be 400 characters or fewer.");
    const patch = {
      holidayBannerEnabled: bannerEnabled,
      holidayBannerText: text,
      holidayClosedDates: cleanClosedDates(closedDates),
      holidayAutoHideAfter: hide,
      holidayCheckoutNotice: notice,
    };
    const existing = await ctx.db.query("settings").first();
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("settings", { ...DEFAULTS, ...patch });
    const stored = holidayStored(await ctx.db.query("settings").first());
    return { stored, effective: resolveHolidayHours(stored) };
  },
});

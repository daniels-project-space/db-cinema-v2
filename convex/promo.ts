import { referralEligibility } from "./lib/referrals";
import { accountForToken } from "./lib/rentalChat";
import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { TIER_RANK } from "./lib/membership";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { GAFFER_PRICE_CODE, gafferDiscount } from "./lib/gafferDiscount";
import { FIRST_ORDER_VOUCHER_CODE, firstOrderVoucherReason } from "./lib/firstOrderVoucher";
import { CHECKOUT_RECOVERY_CODE } from "../shared/checkoutRecovery";
import { recoveryCodeAvailable } from "./lib/recoveryCode";
import { marketingPromoTermsFor } from "./lib/marketingPromoReservation";

import {
  marketingPromoCredentialsMatch,
  normalizeMarketingPromoCreate,
  toMarketingPromoOffer,
} from "./lib/marketingPromos";

function assertMarketingPromoCredentials(token: string, projectId: string) {
  if (!marketingPromoCredentialsMatch({
    token,
    projectId,
    expectedToken: process.env.MEDIA_ENGINE_PROMO_TOKEN,
    expectedProjectId: process.env.MEDIA_ENGINE_PROMO_PROJECT_ID,
  })) throw new Error("unauthorized");
}

function sameMarketingPromo(
  promo: {
    marketingProjectId?: string;
    marketingCampaignId?: string;
    marketingCampaignName?: string;
    marketingOfferSlug?: string;
    marketingTags?: string[];
    code: string;
    type: "percent" | "fixed";
    value: number;
    minSubtotal?: number;
    expiry?: number;
    onceOnly?: boolean;
  },
  offer: ReturnType<typeof normalizeMarketingPromoCreate>,
) {
  return promo.marketingProjectId === offer.projectId
    && promo.marketingCampaignId === offer.campaignId
    && promo.marketingCampaignName === offer.campaignName
    && promo.marketingOfferSlug === offer.offerSlug
    && promo.code === offer.code
    && promo.type === offer.type
    && promo.value === offer.value
    && promo.minSubtotal === offer.minSubtotal
    && promo.expiry === offer.expiry
    && promo.onceOnly === offer.onceOnly
    && JSON.stringify(promo.marketingTags ?? []) === JSON.stringify(offer.tags);
}

export const marketingList = query({
  args: { token: v.string(), projectId: v.string() },
  handler: async (ctx, { token, projectId }) => {
    assertMarketingPromoCredentials(token, projectId);
    const promos = await ctx.db.query("promo_codes")
      .withIndex("by_marketing_project", (q) => q.eq("marketingProjectId", projectId))
      .take(500);
    return promos.map((promo) => toMarketingPromoOffer(promo));
  },
});

export const marketingCreate = mutation({
  args: {
    token: v.string(),
    projectId: v.string(),
    campaignId: v.string(),
    campaignName: v.string(),
    code: v.string(),
    type: v.union(v.literal("percent"), v.literal("fixed")),
    value: v.number(),
    minSubtotal: v.optional(v.number()),
    expiry: v.optional(v.number()),
    onceOnly: v.optional(v.boolean()),
    tags: v.array(v.string()),
    offerSlug: v.string(),
  },
  handler: async (ctx, { token, ...input }) => {
    assertMarketingPromoCredentials(token, input.projectId);
    const offer = normalizeMarketingPromoCreate(input);
    if ([GAFFER_PRICE_CODE, FIRST_ORDER_VOUCHER_CODE, CHECKOUT_RECOVERY_CODE].some((code) => code.toLowerCase() === offer.code)) throw new Error("reserved code");
    const existing = await ctx.db.query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", offer.code))
      .first();
    if (existing) {
      if (sameMarketingPromo(existing, offer)) {
        return { created: true as const, idempotent: true as const, id: existing._id, offer: toMarketingPromoOffer(existing) };
      }
      return { created: false as const, reason: "conflict" as const };
    }

    const slugMatches = await ctx.db.query("promo_codes")
      .withIndex("by_marketing_slug", (q) => q.eq("marketingOfferSlug", offer.offerSlug))
      .take(1);
    if (slugMatches.length) return { created: false as const, reason: "conflict" as const };

    const stored = {
      code: offer.code,
      type: offer.type,
      value: offer.value,
      minSubtotal: offer.minSubtotal,
      expiry: offer.expiry,
      onceOnly: offer.onceOnly,
      usedCount: 0,
      active: false,
      marketingProjectId: offer.projectId,
      marketingCampaignId: offer.campaignId,
      marketingCampaignName: offer.campaignName,
      marketingTags: offer.tags,
      marketingOfferSlug: offer.offerSlug,
      marketingRevision: 1,
    };
    const id = await ctx.db.insert("promo_codes", stored);
    return { created: true as const, idempotent: false as const, id, offer: toMarketingPromoOffer(stored) };
  },
});

export const marketingSetActive = mutation({
  args: { token: v.string(), projectId: v.string(), code: v.string(), active: v.boolean() },
  handler: async (ctx, { token, projectId, code, active }) => {
    assertMarketingPromoCredentials(token, projectId);
    const normalizedCode = code.trim().toLowerCase();
    const promo = await ctx.db.query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", normalizedCode))
      .first();
    if (!promo || promo.marketingProjectId !== projectId || !promo.marketingOfferSlug)
      return { updated: false as const, reason: "not_found" as const };
    if (active && promo.expiry != null && promo.expiry <= Date.now())
      return { updated: false as const, reason: "expired" as const };
    if (promo.active !== active) await ctx.db.patch(promo._id, { active, marketingRevision: (promo.marketingRevision ?? 0) + 1 });
    return { updated: true as const, offer: toMarketingPromoOffer({ ...promo, active }) };
  },
});

export const marketingOfferBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    const matches = await ctx.db.query("promo_codes")
      .withIndex("by_marketing_slug", (q) => q.eq("marketingOfferSlug", slug))
      .take(2);
    if (matches.length !== 1) return null;
    const promo = matches[0];
    if (!promo.active || !promo.marketingProjectId || promo.expiry != null && promo.expiry <= Date.now()) return null;
    return {
      campaignName: promo.marketingCampaignName ?? promo.code,
      code: promo.code,
      type: promo.type,
      value: promo.value,
      minSubtotal: promo.minSubtotal ?? null,
      expiry: promo.expiry ?? null,
      onceOnly: promo.onceOnly === true,
    };
  },
});

/**
 * Validate a promo code against the ELIGIBLE subtotal (non-offer rental lines
 * only — offer items like the tripod/gimbal deals are excluded so codes never
 * stack on those discounts).
 */
export const validate = query({
  args: {
    code: v.string(),
    token:v.optional(v.string()),
    eligibleSubtotal: v.number(),
    rentalSubtotal: v.optional(v.number()),
    tier: v.optional(v.string()),
    membershipActive: v.optional(v.boolean()),
    email: v.optional(v.string()),
  },
  handler: async (ctx, { code, token, eligibleSubtotal, rentalSubtotal, tier, membershipActive, email }) => {
    const norm = code.trim().toLowerCase();
    if (!norm) return { valid: false as const, reason: "empty" };
    if(norm.toUpperCase().startsWith("DBC-")){
      const account=token?await accountForToken(ctx,token):null,offer=await referralEligibility(ctx,account,norm);
      if(!offer.valid)return {valid:false as const,reason:offer.reason};
      return {valid:true as const,code:offer.code!,type:"fixed",value:10,discount:Math.min(10,rentalSubtotal??eligibleSubtotal),referral:true};
    }
    // Explicitly requested via Gaffer (or entered as a code), never automatic.
    // Checkout supplies its server-repriced totals; preview totals cannot authorise a charge.
    if (norm === GAFFER_PRICE_CODE) {
      const discount = gafferDiscount(rentalSubtotal ?? 0, eligibleSubtotal);
      if (!discount) return { valid: false as const, reason: "Rental subtotal must be above £400 with eligible items" };
      return { valid: true as const, code: norm, type: "percent", value: 10, discount };
    }
    if (norm === CHECKOUT_RECOVERY_CODE) {
      const normalizedEmail = email?.trim().toLowerCase();
      if (!normalizedEmail) return { valid: false as const, reason: "Enter your email to use this one-time code." };
      if (eligibleSubtotal <= 0) return { valid: false as const, reason: "This code applies to standard rental charges only." };
      if (!await recoveryCodeAvailable(ctx, normalizedEmail))
        return { valid: false as const, reason: "This one-time code has already been used." };
      return { valid: true as const, code: norm, type: "percent", value: 10, discount: Math.round(eligibleSubtotal * 10) / 100 };
    }
    const promo: any = await ctx.db
      .query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", norm))
      .first();
    if (!promo || !promo.active) return { valid: false as const, reason: "unknown code" };
    if (norm === FIRST_ORDER_VOUCHER_CODE) {
      const account = token ? await accountForToken(ctx, token) : null;
      if (email && account?.email !== email.trim().toLowerCase()) return { valid: false as const, reason: "Use your signed-in account email." };
      const reason = await firstOrderVoucherReason(ctx, account);
      if (reason) return { valid: false as const, reason };
      if (eligibleSubtotal <= 0) return { valid: false as const, reason: "This voucher applies to standard rental charges only." };
      return { valid: true as const, code: norm, type: "percent", value: 10, discount: Math.round(eligibleSubtotal * 10) / 100 };
    }

    if (promo.minTier || promo.memberOnly) return {valid:false as const,reason:"Member coupons have been replaced by weekend deals and delivery benefits."};

    if (promo.expiry && promo.expiry < Date.now())
      return { valid: false as const, reason: "this offer has expired" };

    // per-account usage limits (one-time / once a month)
    if ((promo.onceOnly || promo.monthly) && email) {
      const e = email.trim().toLowerCase();
      const mine = (
        await ctx.db
          .query("promo_redemptions")
          .withIndex("by_email", (q) => q.eq("email", e))
          .collect()
      ).filter((r) => r.code === norm);
      if (promo.onceOnly && mine.length)
        return { valid: false as const, reason: "you've already used this one-time offer" };
      if (promo.monthly) {
        const mo = new Date(Date.now()).toISOString().slice(0, 7);
        if (mine.some((r) => new Date(r.at).toISOString().slice(0, 7) === mo))
          return { valid: false as const, reason: "once per month — already used this month" };
      }
    }

    if (promo.minSubtotal && eligibleSubtotal < promo.minSubtotal)
      return { valid: false as const, reason: `min spend £${promo.minSubtotal}` };
    const discount =
      promo.type === "percent"
        ? Math.round((eligibleSubtotal * promo.value) / 100)
        : Math.min(promo.value, eligibleSubtotal);
    return {
      valid: true as const,
      code: norm,
      type: promo.type,
      value: promo.value,
      discount,
      ...(marketingPromoTermsFor(promo) ? { marketingPromoTerms: marketingPromoTermsFor(promo) } : {}),
    };
  },
});

export const seed = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "promo.seed");
    const existing = await ctx.db
      .query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", "db15off"))
      .first();
    if (existing) return { seeded: false };
    await ctx.db.insert("promo_codes", {
      code: "db15off",
      type: "percent",
      value: 15,
      usedCount: 0,
      active: true,
    });
    return { seeded: true };
  },
});

export const adminList = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token))
      return { authorized: false as const, items: [] };
    const rows = await ctx.db.query("promo_codes").collect();
    return {
      authorized: true as const,
      items: rows.map((r) => ({
        _id: r._id,
        code: r.code,
        type: r.type,
        value: r.value,
        active: r.active,
        usedCount: r.usedCount,
        minSubtotal: r.minSubtotal ?? null,
        firstOrderOnly: r.code === FIRST_ORDER_VOUCHER_CODE || r.firstOrderOnly === true,
      })),
    };
  },
});

export const adminCreate = mutation({
  args: {
    token: v.string(),
    code: v.string(),
    type: v.union(v.literal("percent"), v.literal("fixed")),
    value: v.number(),
    minSubtotal: v.optional(v.number()),
  },
  handler: async (ctx, { token, code, type, value, minSubtotal }) => {
    await assertAdmin(ctx, token, "promo.adminCreate");
    const norm = code.trim().toLowerCase();
    if (!norm) throw new Error("code required");
    const existing = await ctx.db
      .query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", norm))
      .first();
    if (existing) throw new Error("code already exists");
    await ctx.db.insert("promo_codes", {
      code: norm,
      type,
      value,
      minSubtotal,
      ...(norm === FIRST_ORDER_VOUCHER_CODE ? { type: "percent" as const, value: 10, onceOnly: true, firstOrderOnly: true } : {}),
      usedCount: 0,
      active: true,
    });
    return { ok: true };
  },
});

export const installFirstOrderVoucher = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "promo.installFirstOrderVoucher");
    const existing = await ctx.db.query("promo_codes").withIndex("by_code", q => q.eq("code", FIRST_ORDER_VOUCHER_CODE)).first();
    const policy = { type: "percent" as const, value: 10, onceOnly: true, firstOrderOnly: true };
    if (existing) { await ctx.db.patch(existing._id, policy); return existing._id; }
    return ctx.db.insert("promo_codes", { code: FIRST_ORDER_VOUCHER_CODE, ...policy, usedCount: 0, active: true });
  },
});

export const adminToggle = mutation({
  args: { token: v.string(), id: v.id("promo_codes") },
  handler: async (ctx, { token, id }) => {
    await assertAdmin(ctx, token, "promo.adminToggle");
    const p = await ctx.db.get(id);
    if (p) await ctx.db.patch(id, { active: !p.active, ...(p.marketingProjectId && p.marketingOfferSlug ? { marketingRevision: (p.marketingRevision ?? 0) + 1 } : {}) });
  },
});

// ── Member-only offers (curated deals shown in gold frames) ──────────
export const memberOffers = query({args:{},handler:async()=>[]});

export const adminListMemberOffers = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token))
      return { authorized: false as const, items: [] };
    const rows = await ctx.db.query("member_offers").collect();
    return {
      authorized: true as const,
      items: rows.map((r) => ({
        _id: r._id,
        title: r.title,
        blurb: r.blurb,
        badge: r.badge,
        code: r.code,
        active: r.active,
      })),
    };
  },
});

export const adminCreateMemberOffer = mutation({
  args: {
    token: v.string(),
    title: v.string(),
    blurb: v.string(),
    badge: v.string(),
    code: v.string(),
    type: v.union(v.literal("percent"), v.literal("fixed")),
    value: v.number(),
    minSubtotal: v.optional(v.number()),
    limit: v.optional(v.union(v.literal("monthly"), v.literal("once"))),
    expiryDays: v.optional(v.number()),
  },
  handler: async (ctx, { token, title, blurb, badge, code, type, value, minSubtotal, limit, expiryDays }) => { await assertAdmin(ctx, token, "promo.adminCreateMemberOffer"); throw new Error("Member coupons have been replaced by automatic weekend and delivery benefits."); },
});

export const adminToggleMemberOffer = mutation({
  args: { token: v.string(), id: v.id("member_offers") },
  handler: async (ctx, { token, id }) => {
    await assertAdmin(ctx, token, "promo.adminToggleMemberOffer");
    const o = await ctx.db.get(id);
    if (o) await ctx.db.patch(id, { active: !o.active });
  },
});

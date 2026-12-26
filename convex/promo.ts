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
import {
  CREATOR_AFFILIATE_LIMIT_MESSAGE,
  CREATOR_AFFILIATE_MAX_USES,
  CREATOR_SELF_USE_MESSAGE,
} from "../shared/creatorProgram";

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
    if (!promo) return { valid: false as const, reason: "unknown code" };
    // DCW-45: an exhausted creator code is deactivated, but must still report the 10-use limit.
    if (promo.source === "creator_affiliate") {
      const maxUses = promo.maxUses ?? CREATOR_AFFILIATE_MAX_USES;
      if (promo.status === "exhausted" || (promo.usedCount ?? 0) >= maxUses)
        return { valid: false as const, reason: CREATOR_AFFILIATE_LIMIT_MESSAGE };
    }
    if (!promo.active) return { valid: false as const, reason: "unknown code" };
    if (promo.source === "creator_affiliate") {
      const creator: any = promo.creatorUserId ? await ctx.db.get(promo.creatorUserId) : null;
      const creatorProfile = promo.creatorUserId
        ? await ctx.db
            .query("creator_profiles")
            .withIndex("by_account", (q) => q.eq("accountId", promo.creatorUserId))
            .first()
        : null;
      if (creatorProfile && creatorProfile.status !== "approved")
        return { valid: false as const, reason: "This creator code is no longer active." };
      const account = token ? await accountForToken(ctx, token) : null;
      const normalizedEmail = email?.trim().toLowerCase();
      if (
        (account && promo.creatorUserId && account._id === promo.creatorUserId) ||
        (creator?.email && normalizedEmail && creator.email.trim().toLowerCase() === normalizedEmail)
      )
        return { valid: false as const, reason: CREATOR_SELF_USE_MESSAGE };
    }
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
    const items = await Promise.all(
      rows.map(async (r) => {
        const isCreator = r.source === "creator_affiliate";
        const owner = isCreator && r.creatorUserId ? await ctx.db.get(r.creatorUserId) : null;
        const profile = isCreator && r.creatorUserId
          ? await ctx.db
              .query("creator_profiles")
              .withIndex("by_account", (q) => q.eq("accountId", r.creatorUserId!))
              .first()
          : null;
        const redemptions = isCreator ? await creatorRedemptions(ctx, r.code) : [];
        let attributedRevenue = 0;
        if (isCreator) {
          for (const redemption of redemptions) {
            if (redemption.state !== "paid" || !redemption.bookingId) continue;
            const booking: any = await ctx.db.get(redemption.bookingId);
            if (booking) attributedRevenue += booking.total ?? 0;
          }
        }
        const maxUses = r.maxUses ?? (isCreator ? CREATOR_AFFILIATE_MAX_USES : null);
        const exhausted = isCreator && (r.status === "exhausted" || (maxUses != null && (r.usedCount ?? 0) >= maxUses));
        return {
          _id: r._id,
          code: r.code,
          type: r.type,
          value: r.value,
          active: r.active,
          usedCount: r.usedCount,
          minSubtotal: r.minSubtotal ?? null,
          firstOrderOnly: r.code === FIRST_ORDER_VOUCHER_CODE || r.firstOrderOnly === true,
          maxUses,
          source: r.source ?? null,
          creatorUserId: r.creatorUserId ?? null,
          creatorName: owner?.name ?? null,
          creatorEmail: owner?.email ?? null,
          creatorHandle: profile?.instagramHandle ?? null,
          status: isCreator ? (exhausted ? `Exhausted (${r.usedCount}/${maxUses})` : "Active") : null,
          endedAt: r.endedAt ?? null,
          redemptions: redemptions.map((x: any) => ({ email: x.email, at: x.at, state: x.state ?? "paid" })),
          attributedRevenue,
        };
      }),
    );
    return { authorized: true as const, items };
  },
});

/** All redemptions for one promo code (creator codes only — small volume). */
async function creatorRedemptions(ctx: any, code: string) {
  const rows = await ctx.db.query("promo_redemptions").collect();
  return rows.filter((r: any) => r.code === code).sort((a: any, b: any) => b.at - a.at);
}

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
    if (p) await ctx.db.patch(id, { active: !p.active });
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

/**
 * DCW-45 Creators Program — first-come-first-served affiliate code reservation.
 * A creator code is capped at 10 total redemptions; the 10th use exhausts it.
 */
import { ConvexError } from "convex/values";
import {
  CREATOR_AFFILIATE_LIMIT_MESSAGE,
  CREATOR_AFFILIATE_MAX_USES,
} from "../../shared/creatorProgram";

/** Reserve one use of a creator affiliate code for a new booking. */
export async function reserveCreatorAffiliate(
  ctx: any,
  input: { code: string | undefined; email: string; accountId?: any; bookingId: any },
): Promise<{ reserved: boolean }> {
  const code = input.code?.trim().toLowerCase();
  if (!code) return { reserved: false };
  const promo = await ctx.db
    .query("promo_codes")
    .withIndex("by_code", (q: any) => q.eq("code", code))
    .first();
  if (!promo || promo.source !== "creator_affiliate") return { reserved: false };
  const maxUses = promo.maxUses ?? CREATOR_AFFILIATE_MAX_USES;
  const usedCount = promo.usedCount ?? 0;
  if (!promo.active || promo.status === "exhausted" || usedCount >= maxUses)
    throw new ConvexError({ code: "CREATOR_CODE_EXHAUSTED", message: CREATOR_AFFILIATE_LIMIT_MESSAGE });
  const nextCount = usedCount + 1;
  await ctx.db.patch(promo._id, {
    usedCount: nextCount,
    ...(nextCount >= maxUses
      ? { active: false, status: "exhausted", endedAt: Date.now() }
      : {}),
  });
  await ctx.db.insert("promo_redemptions", {
    email: input.email.trim().toLowerCase(),
    ...(input.accountId ? { accountId: input.accountId } : {}),
    code,
    at: Date.now(),
    bookingId: input.bookingId,
    state: "reserved",
  });
  return { reserved: true };
}

/** Release a creator reservation when an unpaid booking is cancelled/expired. */
export async function releaseCreatorAffiliate(ctx: any, booking: any): Promise<void> {
  if (!booking?.promoCode) return;
  const code = String(booking.promoCode).trim().toLowerCase();
  const promo = await ctx.db
    .query("promo_codes")
    .withIndex("by_code", (q: any) => q.eq("code", code))
    .first();
  if (!promo || promo.source !== "creator_affiliate") return;
  const redemptions = await ctx.db.query("promo_redemptions").collect();
  const mine = redemptions.filter(
    (r: any) => r.code === code && r.bookingId === booking._id && r.state === "reserved",
  );
  if (!mine.length) return;
  for (const r of mine) await ctx.db.patch(r._id, { state: "released" });
  const maxUses = promo.maxUses ?? CREATOR_AFFILIATE_MAX_USES;
  const usedCount = Math.max(0, (promo.usedCount ?? 0) - mine.length);
  const profile = promo.creatorUserId
    ? await ctx.db
        .query("creator_profiles")
        .withIndex("by_account", (q: any) => q.eq("accountId", promo.creatorUserId))
        .first()
    : null;
  const suspended = profile?.status === "suspended";
  const reactivate = promo.status === "exhausted" && usedCount < maxUses && !suspended;
  await ctx.db.patch(promo._id, {
    usedCount,
    ...(reactivate ? { active: true, status: "active", endedAt: undefined } : {}),
  });
}

/** Mark a creator reservation paid (never increments the counter again). */
export async function markCreatorAffiliatePaid(ctx: any, booking: any): Promise<void> {
  if (!booking?.promoCode) return;
  const code = String(booking.promoCode).trim().toLowerCase();
  const redemptions = await ctx.db.query("promo_redemptions").collect();
  for (const r of redemptions) {
    if (r.code !== code || r.bookingId !== booking._id) continue;
    if (r.state === "reserved") await ctx.db.patch(r._id, { state: "paid" });
  }
}

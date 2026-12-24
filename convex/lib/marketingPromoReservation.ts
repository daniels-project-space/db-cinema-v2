import { ConvexError, v } from "convex/values";
import { CHECKOUT_PROMO_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE_MESSAGE } from "../../shared/checkoutQuoteError";

export const marketingPromoTermsValidator = v.object({
  id: v.id("promo_codes"),
  type: v.union(v.literal("percent"), v.literal("fixed")),
  value: v.number(),
  minSubtotal: v.union(v.number(), v.null()),
  expiry: v.union(v.number(), v.null()),
  onceOnly: v.boolean(),
  revision: v.number(),
});

export function marketingPromoTermsFor(promo: any) {
  if (!promo?.marketingProjectId || !promo.marketingOfferSlug) return undefined;
  return { id: promo._id, type: promo.type, value: promo.value, minSubtotal: promo.minSubtotal ?? null,
    expiry: promo.expiry ?? null, onceOnly: promo.onceOnly === true, revision: promo.marketingRevision ?? 0 };
}

/** Called in the same transaction that inserts a new booking, after attempt replay handling. */
export async function assertMarketingPromoReservation(ctx: any, email: string, code: string | undefined, terms: any) {
  if (!code && !terms) return;
  const normalized = code?.trim().toLowerCase();
  const promo = normalized ? await ctx.db.query("promo_codes").withIndex("by_code", (q: any) => q.eq("code", normalized)).first() : null;
  const current = marketingPromoTermsFor(promo);
  if (!terms && !current) return;
  function unavailable(): never { throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE }); }
  if (!terms || !current || !promo.active || promo.monthly || promo.memberOnly || promo.minTier || promo.firstOrderOnly || promo.maxUses != null ||
      !Number.isSafeInteger(current.revision) || current.revision < 0 || (current.expiry !== null && current.expiry <= Date.now()) ||
      current.id !== terms.id || current.type !== terms.type || current.value !== terms.value ||
      current.minSubtotal !== terms.minSubtotal || current.expiry !== terms.expiry || current.onceOnly !== terms.onceOnly || current.revision !== terms.revision) unavailable();
  if (!current.onceOnly) return;
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) unavailable();
  const redeemed = await ctx.db.query("promo_redemptions").withIndex("by_email_code", (q: any) => q.eq("email", normalizedEmail).eq("code", normalized)).first();
  if (redeemed) unavailable();
  for (const status of ["pending_payment", "pending_verification"] as const) {
    const pending = await ctx.db.query("bookings").withIndex("by_guest_campaign_status_paid", (q: any) => q.eq("guestEmail", normalizedEmail).eq("promoCode", normalized).eq("status", status)).first();
    if (pending) unavailable();
  }
  // A paid checkout may close before confirmation creates its redemption row.
  // Never treat that gap as proof the one-use offer was unused. Conversely,
  // a cancelled unpaid checkout still releases its reservation.
  for (const status of ["confirmed", "active", "returned"] as const) {
    const completed = await ctx.db.query("bookings").withIndex("by_guest_campaign_status_paid", (q: any) => q.eq("guestEmail", normalizedEmail).eq("promoCode", normalized).eq("status", status)).first();
    if (completed) unavailable();
  }
  for (const status of ["cancelled", "no_handover_closed"] as const) {
    const paid = await ctx.db.query("bookings").withIndex("by_guest_campaign_status_paid", (q: any) => q.eq("guestEmail", normalizedEmail).eq("promoCode", normalized).eq("status", status).gt("checkoutPaidAt", 0)).first();
    const confirmed = await ctx.db.query("bookings").withIndex("by_guest_campaign_status_confirmed", (q: any) => q.eq("guestEmail", normalizedEmail).eq("promoCode", normalized).eq("status", status).gt("paidConfirmedAt", 0)).first();
    if (paid || confirmed) unavailable();
  }
}

import { CHECKOUT_RECOVERY_CODE } from "../../shared/checkoutRecovery";
import { CHECKOUT_PROMO_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE_MESSAGE } from "../../shared/checkoutQuoteError";
import { ConvexError } from "convex/values";

export function normalizeRecoveryCodeEmail(email: string) {
  return email.trim().toLowerCase();
}

/** An unused code may be included in the week-one email. */
export async function recoveryCodeUnused(ctx: any, email: string) {
  const normalized = normalizeRecoveryCodeEmail(email);
  if (!normalized) return false;
  return !(await ctx.db.query("promo_redemptions").withIndex("by_email_code", (query: any) =>
    query.eq("email", normalized).eq("code", CHECKOUT_RECOVERY_CODE)).first());
}

/**
 * The code is redeemable only by an address that received the week-one offer.
 * Its validity remains unbounded until DB Cinema sets an explicit offer expiry.
 */
export async function recoveryCodeAvailable(ctx: any, email: string) {
  const normalized = normalizeRecoveryCodeEmail(email);
  if (!normalized || !await recoveryCodeUnused(ctx, normalized)) return false;
  return Boolean(await ctx.db.query("recovery_code_issues")
    .withIndex("by_email", (query: any) => query.eq("email", normalized)).first());
}

/**
 * Reserve this one-use email offer in the same mutation that inserts its
 * pending booking. The indexed read and pending-booking insert are committed
 * atomically by Convex, so concurrent checkouts for one recipient serialize;
 * a later retry can proceed once Stripe-attested expiry has cancelled the old
 * unpaid booking. The existing agreement-attempt replay returns before this
 * check, preserving idempotent retries of the same checkout.
 */
export async function assertRecoveryCodeReservation(ctx: any, email: string, code?: string) {
  if (code?.trim().toLowerCase() !== CHECKOUT_RECOVERY_CODE) return;
  const normalized = normalizeRecoveryCodeEmail(email);
  if (!normalized || !await recoveryCodeAvailable(ctx, normalized)) {
    throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
  }
  for (const status of ["pending_payment", "pending_verification"] as const) {
    const pending = await ctx.db.query("bookings")
      .withIndex("by_guestEmail_status", (query: any) => query.eq("guestEmail", normalized).eq("status", status))
      .collect();
    if (pending.some((booking: any) => booking.promoCode?.trim().toLowerCase() === CHECKOUT_RECOVERY_CODE)) {
      throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
    }
  }
}

/** Record an offer only after the provider confirms the week-one email was sent. */
export async function issueRecoveryCode(ctx: any, email: string, issuedAt: number) {
  const normalized = normalizeRecoveryCodeEmail(email);
  if (!normalized || !await recoveryCodeUnused(ctx, normalized)) return false;
  const existing = await ctx.db.query("recovery_code_issues")
    .withIndex("by_email", (query: any) => query.eq("email", normalized)).first();
  if (existing) return false;
  await ctx.db.insert("recovery_code_issues", { email: normalized, issuedAt });
  return true;
}

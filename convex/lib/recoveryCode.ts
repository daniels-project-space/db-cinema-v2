import { CHECKOUT_RECOVERY_CODE } from "../../shared/checkoutRecovery";

export async function recoveryCodeAvailable(ctx: any, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return !(await ctx.db.query("promo_redemptions").withIndex("by_email_code", (query: any) =>
    query.eq("email", normalized).eq("code", CHECKOUT_RECOVERY_CODE)).first());
}

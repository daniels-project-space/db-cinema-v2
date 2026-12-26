import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { accountForToken } from "./lib/rentalChat";

export const productionBillingValidator = v.object({
  companyName: v.string(),
  billingAddress: v.string(),
  poNumber: v.string(),
  vatNumber: v.optional(v.string()),
  accountsEmail: v.optional(v.string()),
});

export type ProductionBilling = {
  companyName: string;
  billingAddress: string;
  poNumber: string;
  vatNumber?: string;
  accountsEmail?: string;
};

export function normalizeProductionBilling(input: Partial<ProductionBilling> | null | undefined): ProductionBilling {
  const companyName = String(input?.companyName ?? "").trim();
  const billingAddress = String(input?.billingAddress ?? "").trim();
  const poNumber = String(input?.poNumber ?? "").trim();
  const vatNumber = String(input?.vatNumber ?? "").trim();
  const accountsEmail = String(input?.accountsEmail ?? "").trim().toLowerCase();
  if (!companyName || companyName.length > 120) throw new Error("Enter the company name.");
  if (billingAddress.length < 5 || billingAddress.length > 300) throw new Error("Enter the company billing address.");
  if (!poNumber || poNumber.length > 80) throw new Error("Enter the PO reference.");
  if (vatNumber.length > 40) throw new Error("VAT number is too long.");
  if (accountsEmail && (accountsEmail.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(accountsEmail)))
    throw new Error("Enter a valid accounts email.");
  return {
    companyName,
    billingAddress,
    poNumber,
    ...(vatNumber ? { vatNumber } : {}),
    ...(accountsEmail ? { accountsEmail } : {}),
  };
}

async function canAccessBooking(ctx: any, booking: any, token?: string, checkoutSessionId?: string) {
  if (!booking) return { ok: false, account: null as any };
  const account = token ? await accountForToken(ctx, token) : null;
  if (account && booking.accountId && booking.accountId === account._id) return { ok: true, account };
  if (
    account &&
    booking.guestEmail &&
    account.email &&
    String(booking.guestEmail).trim().toLowerCase() === String(account.email).trim().toLowerCase()
  )
    return { ok: true, account };
  if (checkoutSessionId && booking.stripeCheckoutSessionId && booking.stripeCheckoutSessionId === checkoutSessionId)
    return { ok: true, account };
  return { ok: false, account };
}

export const attachToBooking = mutation({
  args: {
    bookingId: v.id("bookings"),
    token: v.optional(v.string()),
    checkoutSessionId: v.optional(v.string()),
    billing: productionBillingValidator,
    saveDefault: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const booking = await ctx.db.get(a.bookingId);
    const access = await canAccessBooking(ctx, booking, a.token, a.checkoutSessionId);
    if (!access.ok) throw new Error("You cannot update billing for this booking.");
    const billing = normalizeProductionBilling(a.billing);
    await ctx.db.patch(a.bookingId, { productionBilling: billing });
    if (a.saveDefault && access.account) await ctx.db.patch(access.account._id, { defaultProductionBilling: billing });
    return { ok: true, billing };
  },
});

export const forBooking = query({
  args: {
    bookingId: v.id("bookings"),
    token: v.optional(v.string()),
    checkoutSessionId: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const booking: any = await ctx.db.get(a.bookingId);
    const access = await canAccessBooking(ctx, booking, a.token, a.checkoutSessionId);
    if (!access.ok || !booking) return null;
    return booking.productionBilling ?? null;
  },
});

export const myDefault = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) return null;
    return account.defaultProductionBilling ?? null;
  },
});

export const saveDefault = mutation({
  args: { token: v.string(), billing: productionBillingValidator },
  handler: async (ctx, a) => {
    const account: any = await accountForToken(ctx, a.token);
    if (!account) throw new Error("Please sign in again.");
    const billing = normalizeProductionBilling(a.billing);
    await ctx.db.patch(account._id, { defaultProductionBilling: billing });
    return billing;
  },
});

import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { assertRentalFinanceWriteAccess, hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { hasUniqueVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { invoicePaymentEligible } from "./lib/legacyInvoiceEvidence";

const scope = { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function invoiceRecipient(ctx: any, accountId: any, bookingId: any) {
  const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
  if (!account || !booking || account.blockedAt != null || !await rentalOwnedByAccount(ctx, booking, account) ||
      !await hasUniqueVerifiedRentalEmail(ctx, account)) return null;
  const invoice = booking.invoiceSnapshot;
  const email = account.email.trim().toLowerCase();
  if (!emailPattern.test(email) || !["confirmed", "active", "returned"].includes(booking.status) ||
      !invoicePaymentEligible(booking, true) ||
      !(booking.idVerifyStatus === "verified" || booking.idVerifyStatus === "manual_approved") ||
      !invoice || invoice.email?.trim().toLowerCase() !== email || invoice.currency !== "GBP" ||
      invoice.number !== `DBC-${String(bookingId).slice(-8).toUpperCase()}` ||
      !Number.isFinite(invoice.total) || Math.round(invoice.total * 100) !== Math.round(booking.total * 100)) return null;
  return { email, number: invoice.number as string };
}

export const preview = internalQuery({
  args: scope,
  handler: async (ctx, args) => {
    if (!await hasRentalFinanceReadAccess(ctx, args.token)) throw Error("unauthorized");
    return invoiceRecipient(ctx, args.accountId, args.bookingId);
  },
});

// This is the write authorization and audit boundary for an explicit resend.
export const authorize = internalMutation({
  args: { ...scope, expectedEmail: v.string() },
  handler: async (ctx, args) => {
    await assertRentalFinanceWriteAccess(ctx, args.token, "adminGaffer.sendInvoice");
    const result = await invoiceRecipient(ctx, args.accountId, args.bookingId);
    if (!result || result.email !== args.expectedEmail) throw Error("The issued invoice or verified recipient changed.");
    return result;
  },
});

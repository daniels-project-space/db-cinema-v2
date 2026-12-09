import { v } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { accountForRental, hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { accountForToken } from "./lib/rentalChat";
import { priceAdjustmentInvoiceNumber } from "../shared/priceAdjustmentInvoice";

export async function confirmedPriceAdjustmentInvoice(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, adjustmentId: Id<"rental_price_adjustments">, owner: Doc<"accounts"> | null) {
  if (!owner || !["confirmed", "active", "returned", "cancelled"].includes(booking.status)) return null;
  const matches = booking.priceAdjustmentCharges?.filter(row => row.id === adjustmentId) ?? [];
  const invoice = matches.length === 1 ? matches[0].invoice : undefined;
  if (!invoice || invoice.number !== priceAdjustmentInvoiceNumber(adjustmentId) ||
      invoice.originalInvoiceNumber !== booking.invoiceSnapshot?.number || invoice.currency !== "GBP" ||
      !Number.isSafeInteger(invoice.amountPence) || invoice.amountPence <= 0 ||
      !Number.isSafeInteger(invoice.issuedAt) || invoice.issuedAt <= 0 ||
      Math.round(matches[0].lineTotal * 100) !== invoice.amountPence) return null;
  const adjustment = await ctx.db.get(adjustmentId);
  if (!adjustment || adjustment.accountId !== owner._id || adjustment.bookingId !== booking._id ||
      adjustment.status !== "applied" || !adjustment.acceptedAt || !adjustment.acceptanceText ||
      !adjustment.sessionId || !adjustment.paymentIntentId || adjustment.paidAt !== invoice.issuedAt ||
      Math.round(adjustment.delta * 100) !== invoice.amountPence) return null;
  return invoice;
}

export const priceAdjustmentInvoiceEmailContext = internalQuery({
  args: { bookingId: v.id("bookings"), adjustmentId: v.id("rental_price_adjustments"), expectedRecipientEmail: v.string() },
  handler: async (ctx, { bookingId, adjustmentId, expectedRecipientEmail }) => {
    const booking = await ctx.db.get(bookingId), owner = await accountForRental(ctx, booking);
    if (!booking || !owner || owner.blockedAt != null || !hasVerifiedRentalEmail(owner) || owner.email !== expectedRecipientEmail) return null;
    const invoice = await confirmedPriceAdjustmentInvoice(ctx, booking, adjustmentId, owner);
    return invoice ? { invoice, email: owner.email } : null;
  },
});

export const priceAdjustmentInvoiceData = query({
  args: { bookingId: v.id("bookings"), adjustmentId: v.id("rental_price_adjustments"), token: v.optional(v.string()), key: v.optional(v.string()) },
  handler: async (ctx, { bookingId, adjustmentId, token, key }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || !["confirmed", "active", "returned", "cancelled"].includes(booking.status)) return null;
    let authorized = !!key && !!process.env.INVOICE_SECRET && key === process.env.INVOICE_SECRET;
    if (!authorized && token) {
      if (process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
        if (adminSessionMigrationReady()) {
          try { await assertAdminScopeSession(ctx, token, "payments:read"); authorized = true; }
          catch { /* A renter token is checked against this booking below. */ }
        }
      } else {
        authorized = checkAdminToken(token);
      }
      if (!authorized) authorized = await rentalOwnedByAccount(ctx, booking, await accountForToken(ctx, token, true));
    }
    if (!authorized) return null;
    return confirmedPriceAdjustmentInvoice(ctx, booking, adjustmentId, await accountForRental(ctx, booking));
  },
});

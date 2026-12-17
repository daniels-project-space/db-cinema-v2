import { v } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { accountForRental, hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { accountForToken } from "./lib/rentalChat";
import { hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { priceAdjustmentInvoiceNumber, type PriceAdjustmentInvoiceSummary } from "../shared/priceAdjustmentInvoice";
import { confirmedPriceAdjustmentCharge } from "./lib/priceAdjustmentSettlement";

export function postedPriceAdjustmentInvoice(booking: Doc<"bookings">, adjustment: Doc<"rental_price_adjustments">) {
  const invoice = confirmedPriceAdjustmentCharge(booking, adjustment)?.invoice;
  return invoice && booking.invoiceSnapshot?.number && invoice.number === priceAdjustmentInvoiceNumber(adjustment._id) &&
    invoice.originalInvoiceNumber === booking.invoiceSnapshot?.number && invoice.currency === "GBP" &&
    invoice.issuedAt === adjustment.paidAt && invoice.amountPence === Math.round(adjustment.delta * 100) ? invoice : null;
}

export async function confirmedPriceAdjustmentInvoice(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, adjustmentId: Id<"rental_price_adjustments">, owner: Doc<"accounts"> | null) {
  if (!owner || !["confirmed", "active", "returned", "cancelled"].includes(booking.status)) return null;
  const adjustment = await ctx.db.get(adjustmentId);
  return adjustment?.accountId === owner._id ? postedPriceAdjustmentInvoice(booking, adjustment) : null;
}

export async function confirmedPriceAdjustmentInvoiceSummaries(
  ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, owner?: Doc<"accounts">,
): Promise<PriceAdjustmentInvoiceSummary[]> {
  const chargeIds = (booking.priceAdjustmentCharges ?? []).filter(charge => charge.invoice).map(charge => charge.id);
  if (!chargeIds.length || !["confirmed", "active", "returned", "cancelled"].includes(booking.status)) return [];
  const account = owner ?? await accountForRental(ctx, booking);
  if (!account) return [];
  const documents = await Promise.all([...new Set(chargeIds)].map(async id => {
    const adjustmentId = ctx.db.normalizeId("rental_price_adjustments", id);
    if (!adjustmentId) return null;
    const invoice = await confirmedPriceAdjustmentInvoice(ctx, booking, adjustmentId, account);
    return invoice ? { adjustmentId, number: invoice.number, amountPence: invoice.amountPence, issuedAt: invoice.issuedAt } : null;
  }));
  return documents.filter(document => document !== null);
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
  args: { bookingId: v.id("bookings"), adjustmentId: v.id("rental_price_adjustments"), token: v.optional(v.string()), key: v.optional(v.string()), expectedAccountId: v.optional(v.id("accounts")) },
  handler: async (ctx, { bookingId, adjustmentId, token, key, expectedAccountId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || !["confirmed", "active", "returned", "cancelled"].includes(booking.status)) return null;
    if (expectedAccountId) {
      try {
        if (key || !token || !await hasRentalFinanceReadAccess(ctx, token)) return null;
      } catch {
        return null;
      }
      const expectedAccount = await ctx.db.get(expectedAccountId);
      if (!await rentalOwnedByAccount(ctx, booking, expectedAccount)) return null;
      return confirmedPriceAdjustmentInvoice(ctx, booking, adjustmentId, expectedAccount);
    }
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

import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { swapAdjustmentDocumentIdentity } from "../shared/swapAdjustmentDocument";
import { hasUniqueVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";

const SWAP_ADJUSTMENT_EMAIL_LEASE_MS = 5 * 60_000;

async function swapAdjustmentSource(ctx: Pick<QueryCtx, "db">, receipt: Doc<"rental_swap_adjustment_receipts">) {
  const [swap, booking, account] = await Promise.all([
    ctx.db.get(receipt.swapId), ctx.db.get(receipt.bookingId), ctx.db.get(receipt.accountId),
  ]);
  if (!swap || swap.status !== "applied" || !booking || !account || booking._id !== swap.bookingId ||
      swap.accountId !== receipt.accountId || !await rentalOwnedByAccount(ctx, booking, account)) return null;
  if (receipt.requiresStockAck) {
    if (booking.activeItemSwapId === swap._id) return null;
    const stock = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap", q => q.eq("swapId", swap._id)).unique();
    if (!stock || stock.bookingId !== booking._id || stock.deliveryState !== "acknowledged" || stock.stockRisk === true) return null;
  }
  return { swap, booking, account };
}

export async function currentSwapAdjustmentEmail(ctx: Pick<QueryCtx, "db">, args: {
  bookingId: Id<"bookings">; receiptId: Id<"rental_swap_adjustment_receipts">; claimAt: number; recipientEmail: string;
}) {
  const { bookingId, receiptId, claimAt, recipientEmail } = args;
  const receipt = await ctx.db.get(receiptId);
  if (!receipt || receipt.bookingId !== bookingId || receipt.emailState !== "pending" || receipt.lastAttemptAt !== claimAt ||
      claimAt <= Date.now() - SWAP_ADJUSTMENT_EMAIL_LEASE_MS) return false;
  const source = await swapAdjustmentSource(ctx, receipt);
  const recipient = recipientEmail.trim().toLowerCase();
  return !!source && source.account.blockedAt == null && source.account.email.trim().toLowerCase() === recipient &&
    receipt.recipientEmail?.trim().toLowerCase() === recipient;
}

/** Server-only invoice renderer data. The existing rental invoice remains immutable. */
export const swapAdjustmentInvoiceData = query({
  args: {
    receiptId: v.id("rental_swap_adjustment_receipts"),
    bookingId: v.id("bookings"),
    key: v.string(),
  },
  handler: async (ctx, { receiptId, bookingId, key }) => {
    if (!process.env.INVOICE_SECRET || key !== process.env.INVOICE_SECRET) return null;

    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.bookingId !== bookingId || receipt.currency !== "GBP" ||
        !Number.isSafeInteger(receipt.cardChargePence) || receipt.cardChargePence < 0 ||
        !Number.isSafeInteger(receipt.cardRefundPence) || receipt.cardRefundPence < 0 ||
        !Number.isSafeInteger(receipt.accountCreditRestoredPence) || receipt.accountCreditRestoredPence < 0 ||
        !Number.isSafeInteger(receipt.accountCreditAppliedPence ?? 0) || (receipt.accountCreditAppliedPence ?? 0) < 0 ||
        (receipt.cardChargePence > 0 && receipt.cardRefundPence > 0)) return null;

    const source = await swapAdjustmentSource(ctx, receipt);
    if (!source) return null;
    const { swap, booking, account } = source;

    const identity = swapAdjustmentDocumentIdentity(
      String(swap._id), receipt.cardChargePence, receipt.cardRefundPence, receipt.accountCreditAppliedPence ?? 0,
    );
    if ((receipt.documentType && receipt.documentType !== identity.documentType) ||
        (receipt.documentNumber && receipt.documentNumber !== identity.documentNumber)) return null;

    return {
      ...identity,
      issuedAt: receipt.issuedAt,
      originalInvoiceNumber: receipt.originalInvoiceNumber && receipt.originalInvoiceNumber === booking.invoiceSnapshot?.number ? receipt.originalInvoiceNumber : undefined,
      rentalReference: `DBC-${String(booking._id).slice(-8).toUpperCase()}`,
      customerName: booking.invoiceSnapshot?.customerName ?? booking.guestName ?? account.name ?? null,
      customerEmail: receipt.recipientEmail ?? booking.guestEmail ?? account.email ?? null,
      currency: receipt.currency,
      changes: receipt.changes,
      cardChargePence: receipt.cardChargePence,
      cardRefundPence: receipt.cardRefundPence,
      accountCreditRestoredPence: receipt.accountCreditRestoredPence,
      accountCreditAppliedPence: receipt.accountCreditAppliedPence ?? 0,
    };
  },
});

/** Due adjustments remain queryable until delivery is recorded. */
export const dueSwapAdjustmentEmails = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("rental_swap_adjustment_receipts")
      .withIndex("by_email_state_attempt", (q) =>
        q
          .eq("emailState", "pending")
          .lte("lastAttemptAt", Date.now() - SWAP_ADJUSTMENT_EMAIL_LEASE_MS),
      )
      .take(50);
    return rows.map((row) => row._id);
  },
});

/** Atomically claims a pending email and checks its swap and stock receipt. */
export const claimSwapAdjustmentEmail = internalMutation({
  args: { receiptId: v.id("rental_swap_adjustment_receipts") },
  handler: async (ctx, { receiptId }) => {
    const now = Date.now();
    const receipt = await ctx.db.get(receiptId);
    if (
      !receipt ||
      receipt.emailState !== "pending" ||
      receipt.lastAttemptAt > now - SWAP_ADJUSTMENT_EMAIL_LEASE_MS
    ) {
      return null;
    }

    const source = await swapAdjustmentSource(ctx, receipt);
    if (!source || source.account.blockedAt != null) return null;
    const { booking, account } = source;

    let recipientEmail = receipt.recipientEmail || booking.guestEmail || account.email;
    if (typeof account.email === "string" && recipientEmail?.trim().toLowerCase() !== account.email.trim().toLowerCase()) {
      const deliveryKey = `rental-context:rental-return:swap-${String(receipt._id)}`;
      const existing = await ctx.db.query("email_messages")
        .withIndex("by_provider", (q) => q.eq("providerId", deliveryKey))
        .first();
      if (existing || account.blockedAt != null || !(await hasUniqueVerifiedRentalEmail(ctx, account))) return null;
      recipientEmail = account.email;
    }
    if (typeof recipientEmail !== "string" || !recipientEmail.includes("@")) return null;
    await ctx.db.patch(receipt._id, { recipientEmail, lastAttemptAt: now });
    return { ...receipt, originalInvoiceNumber: receipt.originalInvoiceNumber && receipt.originalInvoiceNumber === booking.invoiceSnapshot?.number ? receipt.originalInvoiceNumber : undefined, recipientEmail, claimAt: now };
  },
});

/** Marks delivery only while the action still owns the unexpired claim. */
export const markSwapAdjustmentEmailSent = internalMutation({
  args: {
    receiptId: v.id("rental_swap_adjustment_receipts"),
    claimAt: v.number(),
  },
  handler: async (ctx, { receiptId, claimAt }) => {
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.emailState === "sent") return false;
    if (
      receipt.lastAttemptAt !== claimAt ||
      claimAt < Date.now() - SWAP_ADJUSTMENT_EMAIL_LEASE_MS
    ) {
      throw Error("The equipment adjustment email claim expired.");
    }
    await ctx.db.patch(receipt._id, { emailState: "sent", sentAt: Date.now() });
    return true;
  },
});

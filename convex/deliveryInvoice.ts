import { internalMutation, internalQuery, query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { checkAdminToken, assertAdmin } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession, assertCustomerWriteSession } from "./adminAccountSessionV2";
import { queueOwnerNotification } from "./lib/adminPush";
import { internal } from "./_generated/api";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";

const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;

async function trackedEmail(ctx: any, receiptId: any) {
  return ctx.db.query("email_messages").withIndex("by_provider", (q: any) => q.eq("providerId", `rental-context:rental-invoice:delivery-${receiptId}`)).first();
}

async function recipientEligible(ctx: any, receipt: any, owner: any) {
  const email = receipt.recipientEmail?.trim().toLowerCase();
  if (!owner || owner.account.blockedAt != null || !email || owner.account.email?.trim().toLowerCase() !== email || !hasVerifiedRentalEmail(owner.account)) return false;
  const accounts = await ctx.db.query("accounts").withIndex("by_email", (q: any) => q.eq("email", email)).order("desc").take(21);
  if (accounts.length > 20) return false;
  const matches = accounts.filter((account: any) => account.email?.trim().toLowerCase() === email && hasVerifiedRentalEmail(account) && account.blockedAt == null);
  return matches.length === 1 && matches[0]._id === owner.account._id;
}

async function eligible(ctx: any, receipt: any) {
  if (!receipt || !Number.isSafeInteger(receipt.amountPence) || receipt.amountPence < 0 ||
      !Number.isSafeInteger(receipt.cardPaidPence) || receipt.cardPaidPence < 0 ||
      !Number.isSafeInteger(receipt.creditAppliedPence) || receipt.creditAppliedPence < 0 ||
      receipt.cardPaidPence + receipt.creditAppliedPence !== receipt.amountPence) return null;
  const [quote, booking, account] = await Promise.all([ctx.db.get(receipt.quoteId), ctx.db.get(receipt.bookingId), ctx.db.get(receipt.accountId)]);
  if (!quote || quote.status !== "paid" || quote.bookingId !== receipt.bookingId || quote.accountId !== receipt.accountId ||
      quote.amountPence !== receipt.amountPence || quote.deliveryLegs !== receipt.deliveryLegs ||
      (quote.cardPaidPence ?? 0) !== receipt.cardPaidPence || (quote.creditAppliedPence ?? 0) !== receipt.creditAppliedPence ||
      !booking || !account || !(await rentalOwnedByAccount(ctx, booking, account))) return null;
  return { booking, account };
}

export const deliveryInvoiceData = query({
  args: { receiptId: v.id("rental_delivery_receipts"), bookingId: v.id("bookings"), key: v.string() },
  handler: async (ctx, { receiptId, bookingId, key }) => {
    if (!process.env.INVOICE_SECRET || key !== process.env.INVOICE_SECRET) return null;
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.bookingId !== bookingId) return null;
    const owner = await eligible(ctx, receipt);
    if (!owner) return null;
    return { ...receipt, documentNumber: `DBC-D-${receipt.quoteId}`, customerName: owner.booking.invoiceSnapshot?.customerName ?? owner.booking.guestName ?? owner.account.name ?? null };
  },
});

export const dueDeliveryInvoiceEmails = internalQuery({
  args: {}, handler: async (ctx) => (await ctx.db.query("rental_delivery_receipts").withIndex("by_email_state_attempt", q => q.eq("emailState", "pending").lte("lastAttemptAt", Date.now() - LEASE_MS)).take(50)).map(row => row._id),
});

export const claimDeliveryInvoiceEmail = internalMutation({
  args: { receiptId: v.id("rental_delivery_receipts") },
  handler: async (ctx, { receiptId }) => {
    const receipt = await ctx.db.get(receiptId), now = Date.now();
    if (!receipt || receipt.emailState !== "pending" || receipt.lastAttemptAt > now - LEASE_MS) return null;
    const owner = await eligible(ctx, receipt);
    const tracked = await trackedEmail(ctx, receiptId);
    const matchingTracked = tracked && tracked.bookingId === receipt.bookingId && tracked.recipient?.trim().toLowerCase() === receipt.recipientEmail?.trim().toLowerCase();
    if (tracked?.state === "sent" && matchingTracked) {
      await ctx.db.patch(receiptId, { emailState: "sent", sentAt: tracked.at ?? now, lastAttemptAt: now });
      return null;
    }
    if ((receipt.emailAttempts ?? 0) >= MAX_ATTEMPTS || tracked?.state === "uncertain" || tracked && !matchingTracked) {
      await ctx.db.patch(receiptId, { emailState: "review", lastAttemptAt: now });
      await queueOwnerNotification(ctx, { eventKey: `delivery-invoice-review:${receiptId}:${receipt.emailReviewGeneration ?? 0}`, kind: "email_failure", ...(owner ? { bookingId: receipt.bookingId, accountId: receipt.accountId } : {}), title: "Delivery invoice needs attention", body: tracked?.state === "uncertain" ? "Email delivery could not be confirmed. Check the email record before retrying." : "The delivery invoice could not be sent. Check the rental and recipient." });
      return null;
    }
    await ctx.db.patch(receiptId, { lastAttemptAt: now, emailAttempts: (receipt.emailAttempts ?? 0) + 1 });
    if (!await recipientEligible(ctx, receipt, owner)) return null;
    return { ...receipt, claimAt: now };
  },
});

export const adminReceiptReview = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    if (rentalFinanceSessionMigrationEnabled()) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, token);
      await assertAdminScopeSession(ctx, token, "rentals:read");
      await assertAdminScopeSession(ctx, token, "payments:read");
    } else if (!checkAdminToken(token)) throw Error("unauthorized");
    const rows = await ctx.db.query("rental_delivery_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(50);
    return await Promise.all(rows.filter(row => row.emailState === "review").map(async row => {
      const owner = await eligible(ctx, row), tracked = await trackedEmail(ctx, row._id);
      const recipientValid = await recipientEligible(ctx, row, owner);
      const trackedMatches = !tracked || tracked.bookingId === row.bookingId && tracked.recipient?.trim().toLowerCase() === row.recipientEmail?.trim().toLowerCase();
      return { id: row._id, amountPence: row.amountPence, emailStatus: tracked?.state ?? "not_sent", canRetry: recipientValid && trackedMatches && !["uncertain", "processing", "sent"].includes(tracked?.state) };
    }));
  },
});

export const retryReceiptEmail = mutation({
  args: { token: v.string(), receiptId: v.id("rental_delivery_receipts") },
  handler: async (ctx, { token, receiptId }) => {
    if (rentalFinanceSessionMigrationEnabled()) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerWriteSession(ctx, token);
      await assertAdminScopeSession(ctx, token, "rentals:read");
      await assertAdminScopeSession(ctx, token, "payments:read");
      await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: "deliveryInvoice.retryReceiptEmail", entityId: String(receiptId) });
    } else await assertAdmin(ctx, token, "deliveryInvoice.retryReceiptEmail", { entityId: String(receiptId) });
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.emailState !== "review") throw Error("This invoice is not awaiting review.");
    const owner = await eligible(ctx, receipt), tracked = await trackedEmail(ctx, receiptId);
    if (!await recipientEligible(ctx, receipt, owner)) throw Error("Check the rental and recipient before retrying.");
    if (tracked && (tracked.bookingId !== receipt.bookingId || tracked.recipient?.trim().toLowerCase() !== receipt.recipientEmail?.trim().toLowerCase()) || ["uncertain", "processing", "sent"].includes(tracked?.state)) throw Error("Check the existing email delivery before retrying.");
    await ctx.db.patch(receiptId, { emailState: "pending", emailAttempts: 0, emailReviewGeneration: (receipt.emailReviewGeneration ?? 0) + 1, lastAttemptAt: 0 });
    await ctx.scheduler.runAfter(0, (internal as any).invoice.deliveryAdjustmentEmail, { receiptId });
    return { queued: true };
  },
});

export const markDeliveryInvoiceEmailSent = internalMutation({
  args: { receiptId: v.id("rental_delivery_receipts"), claimAt: v.number() },
  handler: async (ctx, { receiptId, claimAt }) => {
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.emailState === "sent") return false;
    if (receipt.lastAttemptAt !== claimAt || claimAt < Date.now() - LEASE_MS) throw Error("The delivery invoice email claim expired.");
    await ctx.db.patch(receiptId, { emailState: "sent", sentAt: Date.now() });
    return true;
  },
});

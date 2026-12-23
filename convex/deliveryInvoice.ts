import { internalMutation, internalQuery, query, mutation, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { checkAdminToken, assertAdmin } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession, assertCustomerWriteSession } from "./adminAccountSessionV2";
import { queueOwnerNotification } from "./lib/adminPush";
import { internal } from "./_generated/api";
import { hasRentalFinanceReadAccess, rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { accountForToken } from "./lib/rentalChat";
import type { Doc, Id } from "./_generated/dataModel";
import { confirmedDeliverySettlementReceipt } from "./lib/deliverySettlementReceipt";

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
  if (!quote || (await confirmedDeliverySettlementReceipt(ctx, quote))?._id !== receipt._id ||
      !booking || !account || !(await rentalOwnedByAccount(ctx, booking, account))) return null;
  return { booking, account };
}

function emailDocumentSnapshot(receipt: Doc<"rental_delivery_receipts">) {
  return JSON.stringify([receipt.quoteId, receipt.accountId, receipt.issuedAt, receipt.originalInvoiceNumber,
    receipt.deliveryLegs, receipt.amountPence, receipt.cardPaidPence, receipt.creditAppliedPence]);
}

export async function currentDeliveryAdjustmentEmail(ctx: Pick<QueryCtx, "db">, args: {
  receiptId: Id<"rental_delivery_receipts">; bookingId: Id<"bookings">; recipientEmail: string; claimAt: number; documentSnapshot: string;
}) {
  const receipt = await ctx.db.get(args.receiptId);
  return !!receipt && receipt.bookingId === args.bookingId && receipt.emailState === "pending" &&
    receipt.lastAttemptAt === args.claimAt && args.claimAt > Date.now() - LEASE_MS &&
    receipt.recipientEmail?.trim().toLowerCase() === args.recipientEmail.trim().toLowerCase() &&
    emailDocumentSnapshot(receipt) === args.documentSnapshot && await recipientEligible(ctx, receipt, await eligible(ctx, receipt));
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

function customerReceiptSummary(receipt: Doc<"rental_delivery_receipts">) {
  return {
    bookingId: receipt.bookingId,
    receiptId: receipt._id,
    number: `DBC-D-${receipt.quoteId}`,
    issuedAt: receipt.issuedAt,
    originalInvoiceNumber: receipt.originalInvoiceNumber,
    deliveryLegs: receipt.deliveryLegs,
    amountPence: receipt.amountPence,
    cardPaidPence: receipt.cardPaidPence,
    creditAppliedPence: receipt.creditAppliedPence,
  };
}

const staffSelection = { token: v.string(), bookingId: v.id("bookings"), expectedAccountId: v.id("accounts") };
const STAFF_DOCUMENT_LIMIT = 25;

export const selectedDeliveryInvoices = internalQuery({
  args: staffSelection,
  handler: async (ctx, { token, bookingId, expectedAccountId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [booking, account] = await Promise.all([ctx.db.get(bookingId), ctx.db.get(expectedAccountId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const rows = await ctx.db.query("rental_delivery_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId))
      .order("desc").take(STAFF_DOCUMENT_LIMIT + 1);
    const documents = [];
    let incomplete = rows.length > STAFF_DOCUMENT_LIMIT;
    for (const receipt of rows.slice(0, STAFF_DOCUMENT_LIMIT)) {
      if (receipt.accountId !== expectedAccountId || !await eligible(ctx, receipt)) {
        incomplete = true;
        continue;
      }
      documents.push({ receiptId: receipt._id, deliveryLegs: receipt.deliveryLegs, issuedAt: receipt.issuedAt });
    }
    return { documents, incomplete };
  },
});

// Only verified, owned receipts with a safe delivery retry may be offered to Gaffer.
export const selectedDeliveryEmailReview = internalQuery({
  args: staffSelection,
  handler: async (ctx, { token, bookingId, expectedAccountId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [booking, account] = await Promise.all([ctx.db.get(bookingId), ctx.db.get(expectedAccountId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const rows = await ctx.db.query("rental_delivery_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId))
      .order("desc").take(STAFF_DOCUMENT_LIMIT + 1);
    if (rows.length > STAFF_DOCUMENT_LIMIT) return { state: "review" as const };
    const reviews = rows.filter(row => row.emailState === "review");
    if (!reviews.length) return { state: "none" as const };
    if (reviews.length !== 1) return { state: "review" as const };
    const receipt = reviews[0], owner = await eligible(ctx, receipt), tracked = await trackedEmail(ctx, receipt._id);
    if (receipt.accountId !== expectedAccountId || !await recipientEligible(ctx, receipt, owner) ||
      tracked && (tracked.bookingId !== bookingId || tracked.recipient?.trim().toLowerCase() !== receipt.recipientEmail?.trim().toLowerCase() ||
        ["uncertain", "processing", "sent"].includes(tracked.state))) return { state: "review" as const };
    return { state: "ready" as const, receiptId: receipt._id, reviewAt: receipt.lastAttemptAt,
      generation: receipt.emailReviewGeneration ?? 0, number: `DBC-D-${receipt.quoteId}` };
  },
});

export const staffDeliveryInvoiceData = query({
  args: { ...staffSelection, receiptId: v.id("rental_delivery_receipts") },
  handler: async (ctx, { token, bookingId, expectedAccountId, receiptId }) => {
    try {
      if (!await hasRentalFinanceReadAccess(ctx, token)) return null;
    } catch { return null; }
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.bookingId !== bookingId || receipt.accountId !== expectedAccountId) return null;
    const owner = await eligible(ctx, receipt);
    if (!owner) return null;
    const summary = customerReceiptSummary(receipt);
    return { ...summary, documentNumber: summary.number, customerName: owner.booking.invoiceSnapshot?.customerName ?? owner.booking.guestName ?? owner.account.name ?? null };
  },
});

export const customerReceiptSummaries = query({
  args: { token: v.string(), bookingIds: v.array(v.id("bookings")), refreshKey: v.optional(v.number()) },
  handler: async (ctx, { token, bookingIds }) => {
    if (bookingIds.length > 100) throw Error("Load fewer rental documents at once.");
    const account = await accountForToken(ctx, token, true);
    if (!account) return [];
    const summaries: ReturnType<typeof customerReceiptSummary>[] = [];
    for (const bookingId of new Set(bookingIds)) {
      const booking = await ctx.db.get(bookingId);
      if (!await rentalOwnedByAccount(ctx, booking, account)) continue;
      const receipts = await ctx.db.query("rental_delivery_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).collect();
      for (const receipt of receipts) {
        if (receipt.accountId === account._id && await eligible(ctx, receipt)) summaries.push(customerReceiptSummary(receipt));
      }
    }
    return summaries;
  },
});

export const customerReceiptData = query({
  args: { token: v.string(), receiptId: v.id("rental_delivery_receipts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, receiptId, bookingId }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) return null;
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.bookingId !== bookingId || receipt.accountId !== account._id) return null;
    const owner = await eligible(ctx, receipt);
    if (!owner) return null;
    const summary = customerReceiptSummary(receipt);
    return { ...summary, documentNumber: summary.number, customerName: owner.booking.invoiceSnapshot?.customerName ?? owner.booking.guestName ?? owner.account.name ?? null };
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
    return { ...receipt, claimAt: now, documentSnapshot: emailDocumentSnapshot(receipt) };
  },
});

export const adminReceiptReview = query({
  args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) },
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
  args: { token: v.string(), receiptId: v.id("rental_delivery_receipts"),
    expectedBookingId: v.optional(v.id("bookings")), expectedAccountId: v.optional(v.id("accounts")),
    expectedReviewAt: v.optional(v.number()), expectedGeneration: v.optional(v.number()) },
  handler: async (ctx, { token, receiptId, expectedBookingId, expectedAccountId, expectedReviewAt, expectedGeneration }) => {
    if (rentalFinanceSessionMigrationEnabled()) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerWriteSession(ctx, token);
      await assertAdminScopeSession(ctx, token, "rentals:read");
      await assertAdminScopeSession(ctx, token, "payments:read");
      await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: "deliveryInvoice.retryReceiptEmail", entityId: String(receiptId) });
    } else await assertAdmin(ctx, token, "deliveryInvoice.retryReceiptEmail", { entityId: String(receiptId) });
    const receipt = await ctx.db.get(receiptId);
    if (!receipt || receipt.emailState !== "review") throw Error("This invoice is not awaiting review.");
    if ([expectedBookingId, expectedAccountId, expectedReviewAt, expectedGeneration].some(value => value !== undefined) &&
      (!expectedBookingId || !expectedAccountId || expectedReviewAt === undefined || expectedGeneration === undefined ||
        receipt.bookingId !== expectedBookingId || receipt.accountId !== expectedAccountId ||
        receipt.lastAttemptAt !== expectedReviewAt || (receipt.emailReviewGeneration ?? 0) !== expectedGeneration))
      throw Error("The delivery invoice review changed. Check it again.");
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

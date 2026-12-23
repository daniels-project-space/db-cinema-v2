import { internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { availableCreditRows } from "./lib/checkoutCredit";
import { listingRentalImages } from "./lib/catalogImages";
import { rentalDeliveryBookingFingerprint } from "../shared/rentalDeliveryQuote";
import { renterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { rentalItemSwapFeatureReady } from "./lib/rentalSwapAuthority";
import { returnInspectionSchedule } from "./lib/returnInspection";
import { verificationBookingOpen, verificationNoticeBlocked, verificationWindowClosed } from "../shared/verificationProgress";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";

export async function assertAdminGafferRentalScope(ctx: QueryCtx, args: { token: string; accountId: Id<"accounts">; bookingId: Id<"bookings">; includeArchive: boolean }) {
  const customerScope = process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled";
  const rentalScope = process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled";
  const paymentScope = process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled";
  const verificationScope = process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled";
  if (customerScope || rentalScope || paymentScope || verificationScope) {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertCustomerReadSession(ctx, args.token);
    await assertAdminScopeSession(ctx, args.token, "rentals:read");
    if (customerScope || paymentScope) await assertAdminScopeSession(ctx, args.token, "payments:read");
    if (args.includeArchive && (customerScope || verificationScope)) await assertAdminScopeSession(ctx, args.token, "verification:read");
  } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
  const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
  if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
  return booking;
}

// Preview only. The booking mutation rechecks payment, stock and verification before queuing.
// A fresh verification request invalidates this rental's current approval.
export const selectedReverification = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: true });
    if (booking.status !== "confirmed" || booking.idVerifyStatus !== "verified" ||
        booking.cancellationDecision || !Number.isSafeInteger(booking.verificationEvidenceRevision)) return null;
    return { revision: booking.verificationEvidenceRevision! };
  },
});

// The review draft is tied to the selected rental and the exact displayed
// provider event. The decision action independently checks these again.
export const selectedDiditReview = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: true });
    if (booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        booking.idVerifyStatus !== "manual_review" || !verificationBookingOpen(booking.status) ||
        verificationNoticeBlocked(booking) || verificationWindowClosed(booking) ||
        booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking)) return null;
    return {
      sessionId: booking.diditSessionId,
      event: { id: booking.diditEventId ?? null, at: booking.diditEventAt ?? null },
    };
  },
});

export const selectedPaidConfirmationRetry = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        booking.idVerifyStatus !== "verified" || booking.verificationConfirmationIssue !== "provider_confirmation_failed" ||
        !Number.isSafeInteger(booking.verificationConfirmationRetryAvailableAt)) return null;
    return { retryAt: booking.verificationConfirmationRetryAvailableAt! };
  },
});

// Preview only. The mutation rechecks provider provenance, payment and exposure.
export const selectedInsuranceCapacityRecheck = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: true });
    if (booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        booking.verificationConfirmationIssue !== "renter_exposure_review" ||
        !Number.isSafeInteger(booking.checkoutPaidAt) || !booking.stripeCheckoutSessionId ||
        booking.cancellationDecision || booking.returnDecision) return null;
    return { paidAt: booking.checkoutPaidAt! };
  },
});

export const recheck = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), includeArchive: v.boolean() },
  handler: async (ctx, args) => { await assertAdminGafferRentalScope(ctx, args); },
});

/** A bounded directory of pending rentals, never a claim of provider failure. */
async function pendingVerificationDirectory(ctx: QueryCtx) {
    const records = await ctx.db.query("bookings").withIndex("by_status", q => q.eq("status", "pending_verification")).order("desc").take(101);
    const items: { accountId: Id<"accounts">; bookingId: Id<"bookings">; status: string }[] = [];
    let incomplete = records.length > 100;
    for (const booking of records.slice(0, 100)) {
      if ((booking.idVerifyStatus === "verified" || booking.idVerifyStatus === "not_required") && booking.diditProviderPendingRevision == null) continue;
      if (!booking.accountId) { incomplete = true; continue; }
      const account = await ctx.db.get(booking.accountId);
      if (!account || !await rentalOwnedByAccount(ctx, booking, account)) { incomplete = true; continue; }
      if (items.length >= 10) { incomplete = true; break; }
      const labels: Record<string, string> = { required: "Verification needed", processing: "In progress", requires_input: "More information needed", manual_review: "Needs review", rejected: "Not approved", canceled: "Session cancelled" };
      items.push({ accountId: account._id, bookingId: booking._id, status: booking.diditProviderPendingRevision != null ? "Checking latest result" : labels[booking.idVerifyStatus ?? ""] ?? "Status unavailable" });
    }
    return { items, incomplete };
}

export const awaitingVerification = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled" || process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled" || process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, args.token, "verification:read");
    }
    return pendingVerificationDirectory(ctx);
  },
});

export const awaitingVerificationGlobal = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const scoped = process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled" || process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled" || process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled";
    if (scoped) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, token);
      await assertAdminScopeSession(ctx, token, "rentals:read");
      await assertAdminScopeSession(ctx, token, "verification:read");
    } else if (!checkAdminToken(token)) throw Error("unauthorized");
    return pendingVerificationDirectory(ctx);
  },
});

export const selectedHandoverStatus = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const recordedTime = (value: number | undefined) =>
      typeof value === "number" && Number.isFinite(value) && value > 0 && value <= Date.now() ? value : null;
    return {
      status: booking.status,
      pickedUpAt: recordedTime(booking.pickedUpAt),
      actualReturnedAt: recordedTime(booking.actualReturnedAt),
      returnedAt: recordedTime(booking.returnedAt),
      estimatedReturn: booking.returnDecision?.returnTimeEstimate?.scheduledAt === booking.actualReturnedAt
        && booking.returnDecision?.returnTimeEstimate?.source === "scheduled_return",
      returnInProgress: booking.returnDecision != null && booking.status !== "returned",
      noHandoverInProgress: booking.noHandoverClosureFence != null && booking.status !== "no_handover_closed",
    };
  },
});

/** Read-only entry guidance. The actual quote and submission recheck all conditions. */
export const selectedEquipmentChangeEntry = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (!["confirmed", "active"].includes(booking.status)) return "closed" as const;
    if (hasBlockingRentalOperation(booking)) return "blocked" as const;
    if (!await renterRentalActionReadyWithSource(ctx, booking)) return "unready" as const;
    if (!rentalItemSwapFeatureReady()) return "unavailable" as const;
    return booking.status === "active" ? "active" as const : "confirmed" as const;
  },
});

export const selectedCaseDraft = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), itemTitle: v.string() },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (!["confirmed", "active", "returned"].includes(booking.status)) return { state: "unavailable" as const };
    const schedule = await returnInspectionSchedule(ctx, booking);
    const matches = schedule.filter(item => item.title.trim().toLowerCase() === args.itemTitle.trim().toLowerCase());
    if (matches.length !== 1) return { state: "ambiguous" as const };
    return { state: "ready" as const, itemKey: matches[0].key, itemTitle: matches[0].title };
  },
});

export const deliveryAction = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    return {
      accountId: args.accountId,
      bookingId: args.bookingId,
      sourceAddress: typeof booking.address === "string" ? booking.address : "",
      bookingFingerprint: rentalDeliveryBookingFingerprint(booking),
    };
  },
});

export const selectedRentalItems = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const storedLines = Array.isArray(booking.lineItems) ? booking.lineItems : [];
    const retiredLines = new Set(Array.isArray(booking.retiredLineInstanceIds) ? booking.retiredLineInstanceIds : []);
    const lines = storedLines.filter((line: any) => typeof line.lineInstanceId !== "string" || !retiredLines.has(line.lineInstanceId));
    const limit = 12;
    const items = await Promise.all(lines.slice(0, limit).map(async (line: any) => {
      const listing = line.listingId ? await ctx.db.get(line.listingId) : null;
      const cleanTitle = typeof line.title === "string"
        ? line.title.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120)
        : "Rental item";
      const cleanTime = (value: unknown) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
      return {
        title: cleanTitle || "Rental item",
        qty: Number.isSafeInteger(line.qty) && line.qty > 0 ? Math.min(line.qty, 999) : null,
        start: Number.isFinite(line.start) ? line.start : null,
        end: Number.isFinite(line.end) ? line.end : null,
        pickupTime: cleanTime(line.pickupTime === undefined ? booking.pickupTime : line.pickupTime),
        returnTime: cleanTime(line.returnTime === undefined ? booking.returnTime : line.returnTime),
        imageSources: listingRentalImages(listing).slice(0, 4),
      };
    }));
    return { items, totalLines: lines.length, incomplete: lines.length > limit };
  },
});

export const encoreAction = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return { level: account!.adminEncoreLevel ?? "automatic" as const, revision: account!.adminEncoreRevision ?? 0,
      membership: account!.adminMembershipTier ?? "automatic" as const };
  },
});

export const starAction = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return account!.adminStarRevision ?? 0;
  },
});

export const customerContact = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const clean = (value: unknown) => typeof value === "string" ? value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 254) || null : null;
    return { email: clean(account!.email), phone: clean(account!.phone), bookingEmail: clean(booking!.guestEmail), bookingPhone: clean(booking!.guestPhone) };
  },
});

// Account contact edits use the same snapshot and write guard as the account editor.
export const selectedProfileEdit = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const account = await ctx.db.get(args.accountId);
    if (!account) throw Error("Account unavailable.");
    return { name: account.name ?? null, phone: account.phone ?? null, address: account.address ?? null };
  },
});

export const findCustomerByEmail = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), email: v.string() },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const email = args.email.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error("Enter a complete customer email address.");
    const rows = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", email)).take(2);
    if (rows.length !== 1) return { found: false };
    return { found: true, accountId: rows[0]._id, email, name: (rows[0].name ?? "").replace(/[\r\n\t]+/g, " ").slice(0, 120) };
  },
});

export const findCustomerByBookingId = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), targetId: v.string() },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [originAccount, originBooking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, originBooking, originAccount)) throw Error("Conversation unavailable.");
    const id = args.targetId.length <= 128 ? ctx.db.normalizeId("bookings", args.targetId) : null;
    const target = id ? await ctx.db.get(id) : null;
    const owner = target?.accountId ? await ctx.db.get(target.accountId) : null;
    if (!owner || !await rentalOwnedByAccount(ctx, target, owner) || typeof owner.email !== "string" || owner.email !== owner.email.trim().toLowerCase()) return { found: false };
    const matches = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", owner.email)).take(2);
    if (matches.length !== 1 || matches[0]._id !== owner._id) return { found: false };
    return { found: true, email: owner.email, reference: `DBC-${String(target!._id).slice(-8).toUpperCase()}` };
  },
});

export const creditAction = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), includeBalance: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CREDIT_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled" || process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
      await assertAdminScopeSession(ctx, args.token, "payments:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const state = await ctx.db.query("admin_credit_grant_states").withIndex("by_account", q => q.eq("accountId", args.accountId)).unique();
    let balance: { state: "recorded"; availablePence: number } | { state: "review" } | undefined;
    if (args.includeBalance) {
      try {
        const rows = await availableCreditRows(ctx, args.accountId);
        const availablePence = rows.reduce((sum: number, row: { availablePence: number }) => sum + row.availablePence, 0);
        balance = Number.isSafeInteger(availablePence) && availablePence >= 0
          ? { state: "recorded", availablePence } : { state: "review" };
      } catch {
        balance = { state: "review" };
      }
    }
    return { revision: state?.revision ?? 0, accountLabel: (account!.name || account!.email || String(account!._id)).replace(/[\r\n\t]+/g, " ").slice(0, 254), ...(balance ? { balance } : {}) };
  },
});

// The confirmation snapshot is scoped to the selected rental's actual account.
export const selectedRestriction = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const account = await ctx.db.get(args.accountId);
    if (!account) throw Error("Account unavailable.");
    return {
      label: account.name?.trim().slice(0, 120) || account.email.slice(0, 120),
      blocked: account.blockedAt != null,
      expected: {
        blockedAt: account.blockedAt ?? null,
        restrictionClass: account.restrictionClass ?? null,
        noticeId: account.restrictionNoticeId ?? null,
        reason: account.blockedReason ?? "",
        revision: account.restrictionRevision ?? 0,
      },
    };
  },
});

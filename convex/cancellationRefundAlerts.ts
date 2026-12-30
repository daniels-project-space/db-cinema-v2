import { v, type Infer } from "convex/values";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { unmatchedRefundAlertTarget } from "../shared/adminNotificationPresentation";
import { queueOwnerNotification } from "./lib/adminPush";
import { rentalPaymentSources } from "./lib/rentalPaymentSources";
import { queueRevenueEvidenceSync } from "./lib/rentalRevenueSync";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const relevantStatuses = ["pending", "requires_action", "succeeded"];
const stripeRefundSuccess = v.object({ eventId: v.string(), succeededAt: v.number(), amountPence: v.number(), livemode: v.boolean() });

async function rentalUsesCancellationCredit(ctx: QueryCtx, booking: Doc<"bookings">) {
  const decision = booking.cancellationDecision;
  if (!decision) return false;
  if (decision.fullCreditOfferId || decision.customerChoice === "credit" || decision.quote?.mode === "credit") return true;
  const offer = decision.operatorOfferId ? await ctx.db.get(decision.operatorOfferId) : null;
  return offer?.choice === "credit";
}

export async function currentCancellationCreditRefundAlert(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (!notification.eventKey.startsWith("cancellation-credit-external-refund:")) return undefined;
  const match = /^cancellation-credit-external-refund:([^:]+):(re_[A-Za-z0-9_]{1,120})$/.exec(notification.eventKey);
  if (!match || notification.kind !== "checkout_failure" || notification.emailThreadId) return null;
  const [, bookingReference, refundId] = match;
  const bookingId = ctx.db.normalizeId("bookings", bookingReference);
  if (!bookingId || bookingId !== notification.bookingId) return null;
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.accountId !== notification.accountId || !await rentalUsesCancellationCredit(ctx, booking)) return null;

  const [matched, unmatched] = await Promise.all([
    ctx.db.query("cancellation_refund_observations").withIndex("by_refund", q => q.eq("refundId", refundId)).take(2),
    ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_refund", q => q.eq("refundId", refundId)).take(2),
  ]);
  if (matched.length + unmatched.length !== 1) return null;
  const refund = matched[0] ?? unmatched[0];
  if (!relevantStatuses.includes(refund.status)) return null;
  if (matched[0] && matched[0].bookingId !== bookingId) return null;
  if (unmatched[0]) {
    try {
      const sources = await rentalPaymentSources(ctx, booking);
      if (!sources.some(source => source.paymentIntentId === refund.paymentIntentId)) return null;
    } catch {
      return { ...notification, title: "Cancellation payment history needs review",
        body: "Check the original payment and this rental’s credit before making another adjustment." };
    }
  }

  if (refund.status === "requires_action") return { ...notification, title: "Refund needs action while cancellation credit is selected",
    body: "Check the action Stripe requires and whether credit was issued for this rental." };
  if (refund.status === "pending") return { ...notification, title: "Refund processing while cancellation credit is selected",
    body: "Check Stripe and this rental’s credit before making another adjustment." };
  return { ...notification, title: "Refund completed while cancellation credit is selected",
    body: "Check whether credit was also issued for this rental before adjusting the balance." };
}

export async function unmatchedRefundAlertStillCurrent(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  const target = unmatchedRefundAlertTarget(notification);
  if (!target) return true;
  if (notification.kind !== "checkout_failure" || notification.bookingId || notification.accountId) return false;
  const { refundId, paymentIntentId } = target;
  const [unmatched, matched] = await Promise.all([
    ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_refund", q => q.eq("refundId", refundId)).take(2),
    ctx.db.query("cancellation_refund_observations").withIndex("by_refund", q => q.eq("refundId", refundId)).take(2),
  ]);
  if (unmatched.length > 1 || matched.length > 1 ||
      paymentIntentId && [...unmatched, ...matched].some(row => row.paymentIntentId !== paymentIntentId)) return true;
  if (matched.length) return false;
  if (notification.eventKey.startsWith("unmatched-rental-refund-retry-ended:")) {
    // The automatic retry drops its observation after one year. Keep that handoff visible.
    return unmatched.length === 0 || relevantStatuses.includes(unmatched[0].status);
  }
  if (!unmatched.length || !relevantStatuses.includes(unmatched[0].status)) return false;
  const ended = await ctx.db.query("admin_notifications").withIndex("by_event", q =>
    q.eq("eventKey", `unmatched-rental-refund-retry-ended:${refundId}`)).first();
  return !ended || unmatchedRefundAlertTarget(ended)?.paymentIntentId !== paymentIntentId;
}

export const adminUnmatched = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, paginationOpts }) => {
    if (process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled" || process.env.ADMIN_SESSION_CREDIT_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, token, "payments:read");
    } else if (!checkAdminToken(token)) throw Error("unauthorized");
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 30) throw Error("Invalid refund review page size.");
    const result = await ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_first_observed").order("asc").paginate(paginationOpts);
    return { ...result, page: result.page.map(row => ({ id: row._id, refundId: row.refundId, paymentIntentId: row.paymentIntentId, status: row.status, firstObservedAt: row.firstObservedAt, nextAttemptAt: row.nextAttemptAt })) };
  },
});

export const adminUnmatchedByRefund = query({
  args: { token: v.string(), refundId: v.string() },
  handler: async (ctx, { token, refundId }) => {
    if (process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled" || process.env.ADMIN_SESSION_CREDIT_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, token, "payments:read");
    } else if (!checkAdminToken(token)) throw Error("unauthorized");
    if (!/^re_[A-Za-z0-9_]{1,120}$/.test(refundId)) throw Error("Invalid refund reference.");
    const row = await ctx.db.query("cancellation_unmatched_refund_observations")
      .withIndex("by_refund", (q: any) => q.eq("refundId", refundId)).first();
    return row ? {
      id: row._id,
      refundId: row.refundId,
      paymentIntentId: row.paymentIntentId,
      status: row.status,
      firstObservedAt: row.firstObservedAt,
      nextAttemptAt: row.nextAttemptAt,
    } : null;
  },
});

async function notifyRefund(ctx: any, booking: any, refundId: string) {
  await queueOwnerNotification(ctx, {
    eventKey: `cancellation-credit-external-refund:${booking._id}:${refundId}`,
    kind: "checkout_failure", accountId: booking.accountId, bookingId: booking._id,
    title: "Cancellation credit and refund need checking",
    body: "Stripe reports a refund on a payment being converted to account credit. Check the refund and issued credit before making any further adjustment.",
  });
}

export async function alertObservedRefundsForCredit(ctx: any, booking: any) {
  const observations = await ctx.db.query("cancellation_refund_observations").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(101);
  if (observations.length > 100) throw Error("Refund history needs manual review before cancellation credit can be issued.");
  for (const observation of observations) if (relevantStatuses.includes(observation.status)) await notifyRefund(ctx, booking, observation.refundId);
  const sources = await rentalPaymentSources(ctx, booking);
  for (const source of sources) {
    const unmatched = await ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_payment_intent", (q: any) => q.eq("paymentIntentId", source.paymentIntentId)).take(101);
    if (unmatched.length > 100) throw Error("Refund history needs manual review before cancellation credit can be issued.");
    for (const observation of unmatched) if (relevantStatuses.includes(observation.status)) await notifyRefund(ctx, booking, observation.refundId);
  }
}

async function observeRefund(ctx: any, args: { paymentIntentId:string; refundId:string; status:string; createdAt:number; bookingHint?:string; sourceHints?:Array<{table:"rental_additions"|"booking_change_requests"|"rental_price_adjustments"|"rental_delivery_quotes"|"rental_item_swaps";id:string}>; stripeSuccess?:Infer<typeof stripeRefundSuccess> }) {
    const direct = await ctx.db.query("bookings").withIndex("by_stripePaymentIntentId", (q: any) => q.eq("stripePaymentIntentId", args.paymentIntentId)).first();
    const hintId = args.bookingHint ? ctx.db.normalizeId("bookings", args.bookingHint) : null;
    const hinted = hintId ? await ctx.db.get(hintId) : null;
    const candidates: any[] = [direct, hinted].filter(Boolean);
    for (const hint of args.sourceHints ?? []) {
      const id = ctx.db.normalizeId(hint.table, hint.id);
      const source = id ? await ctx.db.get(id) : null;
      if (source?.paymentIntentId !== args.paymentIntentId || !source.bookingId) continue;
      const candidate = await ctx.db.get(source.bookingId);
      if (candidate) candidates.push(candidate);
    }
    let booking: any = null;
    for (const candidate of candidates) {
      if (booking?._id === candidate._id) continue;
      const matches = candidate.stripePaymentIntentId === args.paymentIntentId ||
        (await rentalPaymentSources(ctx, candidate)).some((source: any) => source.paymentIntentId === args.paymentIntentId);
      if (!matches) continue;
      if (booking) throw Error("Refund payment matches multiple rentals; review required.");
      booking = candidate;
    }
    const unmatched = await ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_refund", (q: any) => q.eq("refundId", args.refundId)).first();
    if (unmatched && unmatched.paymentIntentId !== args.paymentIntentId) throw Error("Refund payment identity changed; review required.");
    const dated = args.stripeSuccess;
    const validDate = dated && args.status === "succeeded" && /^evt_[A-Za-z0-9_]+$/.test(dated.eventId) &&
      Number.isSafeInteger(dated.amountPence) && dated.amountPence > 0 &&
      Number.isSafeInteger(dated.succeededAt) && dated.succeededAt % 1000 === 0 &&
      dated.succeededAt >= args.createdAt && dated.succeededAt <= Date.now() + 60_000
      ? dated : undefined;
    const stripeSuccess = unmatched?.stripeSuccess ?? validDate;
    if (!booking) {
      if (unmatched) await ctx.db.patch(unmatched._id, { status: args.status, updatedAt: Date.now(), ...(args.bookingHint ? { bookingHint: args.bookingHint } : {}), ...(args.sourceHints?.length ? { sourceHints: args.sourceHints } : {}), ...(stripeSuccess ? { stripeSuccess } : {}) });
      else await ctx.db.insert("cancellation_unmatched_refund_observations", { paymentIntentId: args.paymentIntentId, refundId: args.refundId, status: args.status, createdAt: args.createdAt, updatedAt: Date.now(), firstObservedAt: Date.now(), nextAttemptAt: Date.now()+5*60000, ...(args.bookingHint ? { bookingHint: args.bookingHint } : {}), ...(args.sourceHints?.length ? { sourceHints: args.sourceHints } : {}), ...(stripeSuccess ? { stripeSuccess } : {}) });
      return;
    }
    if (unmatched) await ctx.db.delete(unmatched._id);
    const previous = await ctx.db.query("cancellation_refund_observations").withIndex("by_refund", (q: any) => q.eq("refundId", args.refundId)).first();
    if (previous && (previous.bookingId !== booking._id || previous.paymentIntentId !== args.paymentIntentId)) throw Error("Refund payment identity changed; review required.");
    let evidenceChanged = !previous || previous.status !== args.status;
    if (previous) await ctx.db.patch(previous._id, { status: args.status, updatedAt: Date.now() });
    else await ctx.db.insert("cancellation_refund_observations", { bookingId: booking._id, paymentIntentId: args.paymentIntentId, refundId: args.refundId, status: args.status, createdAt: args.createdAt, updatedAt: Date.now() });
    const recorded = stripeSuccess ? await ctx.db.query("rental_refund_success_receipts")
      .withIndex("by_refund", (q: any) => q.eq("refundId", args.refundId)).first() : null;
    if (stripeSuccess && recorded && (recorded.bookingId !== booking._id || recorded.paymentIntentId !== args.paymentIntentId ||
        recorded.amountPence !== stripeSuccess.amountPence || recorded.livemode !== stripeSuccess.livemode))
      throw Error("The signed refund evidence conflicts with its existing receipt.");
    if (stripeSuccess && !recorded) {
      const originalOwners = await ctx.db.query("bookings")
        .withIndex("by_stripePaymentIntentId", (q: any) => q.eq("stripePaymentIntentId", args.paymentIntentId)).take(2);
      if (originalOwners.length <= 1) {
        await ctx.db.insert("rental_refund_success_receipts", { ...stripeSuccess, bookingId: booking._id,
          paymentIntentId: args.paymentIntentId, refundId: args.refundId, currency: "GBP" });
        evidenceChanged = true;
      }
    }
    if (evidenceChanged) await queueRevenueEvidenceSync(ctx, booking._id);
    if (!relevantStatuses.includes(args.status)) return;
    if (!await rentalUsesCancellationCredit(ctx, booking)) return;
    await notifyRefund(ctx, booking, args.refundId);
}

export const observe = internalMutation({
  args: { paymentIntentId: v.string(), refundId: v.string(), status: v.string(), createdAt: v.number(), bookingHint: v.optional(v.string()), sourceHints: v.optional(v.array(v.object({ table: v.union(v.literal("rental_additions"), v.literal("booking_change_requests"), v.literal("rental_price_adjustments"), v.literal("rental_delivery_quotes"), v.literal("rental_item_swaps")), id: v.string() }))), stripeSuccess: v.optional(stripeRefundSuccess) },
  handler: observeRefund,
});

export const dispatchUnmatched = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
    const now = Date.now();
    const rows = await ctx.db.query("cancellation_unmatched_refund_observations").withIndex("by_next_attempt", q => q.lte("nextAttemptAt", now)).take(50);
    for (const row of rows) {
      if (row.firstObservedAt <= now - 365*24*60*60000) {
        if (relevantStatuses.includes(row.status)) await queueOwnerNotification(ctx, { eventKey:`unmatched-rental-refund-retry-ended:${row.refundId}`, kind:"checkout_failure", title:"Refund still needs checking", body:`Stripe refund ${row.refundId} for payment ${row.paymentIntentId} remains unmatched after one year. Automatic matching has stopped; check Stripe and the rental records.` });
        await ctx.db.delete(row._id);
        continue;
      }
      if (row.firstObservedAt <= now - 90*24*60*60000) {
        if (!relevantStatuses.includes(row.status)) {
          await ctx.db.delete(row._id);
          continue;
        }
        await queueOwnerNotification(ctx, { eventKey:`unmatched-rental-refund-expired:${row.refundId}`, kind:"checkout_failure", title:"Refund needs checking", body:`Stripe refund ${row.refundId} for payment ${row.paymentIntentId} could not be matched to a rental after 90 days. Check Stripe and the rental records.` });
        await ctx.db.patch(row._id, { nextAttemptAt: now+7*24*60*60000 });
        await ctx.scheduler.runAfter(0, internal.cancellationRefundAlerts.retryUnmatched, { id: row._id });
        continue;
      }
      await ctx.db.patch(row._id, { nextAttemptAt: now+6*60*60000 });
      await ctx.scheduler.runAfter(0, internal.cancellationRefundAlerts.retryUnmatched, { id: row._id });
    }
  },
});

export const retryUnmatched = internalMutation({
  args: { id: v.id("cancellation_unmatched_refund_observations") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return;
    await observeRefund(ctx, { paymentIntentId:row.paymentIntentId, refundId:row.refundId, status:row.status, createdAt:row.createdAt, ...(row.bookingHint ? {bookingHint:row.bookingHint} : {}), ...(row.sourceHints?.length ? {sourceHints:row.sourceHints} : {}) });
  },
});

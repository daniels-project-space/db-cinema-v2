import { paginationOptsValidator } from "convex/server";
import {
  mutation,
  query,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { bump } from "./rateLimit";
import { dates, londonDay, requireAccount } from "./lib/kitPlanning";
import { assertRentalInventory } from "./lib/rentalInventory";
import { hasFreshSharedStock } from "./lib/shared_stock_sync";
import { queueOwnerNotification } from "./lib/adminPush";
import { preferredBusinessMailTransport } from "./lib/mailer";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";
const SAFE_SEND_RETRY_MS = 23 * 3600000;
export const add = mutation({
  args: {
    email: v.string(),
    token: v.optional(v.string()),
    listingId: v.id("listings"),
    start: v.number(),
    end: v.number(),
  },
  handler: async (ctx, a) => {
    const account = a.token ? await requireAccount(ctx, a.token) : null;
    const email = (account?.email ?? a.email).trim().toLowerCase();
    if (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      throw new Error("Please enter a valid email address.");
    dates(a.start, a.end);
    if (!(await bump(ctx, `waitlist:${email}`, 12, 3600000)).allowed)
      throw new Error("You've set a few alerts already — we'll be in touch.");
    if (!(await bump(ctx, "waitlist:global", 120, 3600000)).allowed)
      throw new Error("Please try your alert again shortly.");
    const listing = await ctx.db.get(a.listingId);
    if (!listing?.active || listing.suppressed)
      throw new Error("Item not available.");
    if ((a.end - a.start) / 86400000 + 1 < (listing.minimumRentalDays ?? 1))
      throw new Error("Choose the minimum rental period for this item.");
    const pending = await ctx.db
      .query("availability_waitlist")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    if (
      pending.some(
        (w) =>
          (!w.notified || !!w.deliveryReviewAt) &&
          !w.cancelled &&
          w.listingId === a.listingId &&
          w.start === a.start &&
          w.end === a.end,
      )
    )
      return { ok: true, already: true };
    await ctx.db.insert("availability_waitlist", {
      email,
      accountId: account?._id,
      listingId: a.listingId,
      listingTitle: listing.title,
      slug: listing.slug,
      start: a.start,
      end: a.end,
      createdAt: Date.now(),
      notified: false,
    });
    return { ok: true };
  },
});
export const mine = query({
  args: { token: v.string(), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token }) => {
    const a = await requireAccount(ctx, token);
    return ctx.db
      .query("availability_waitlist")
      .withIndex("by_email", (q) => q.eq("email", a.email.trim().toLowerCase()))
      .order("desc")
      .take(100);
  },
});
export const cancel = mutation({
  args: { token: v.string(), id: v.id("availability_waitlist") },
  handler: async (ctx, a) => {
    const account = await requireAccount(ctx, a.token),
      w = await ctx.db.get(a.id);
    if (!w || w.email !== account.email.trim().toLowerCase())
      throw new Error("Alert not found.");
    await ctx.db.patch(a.id, { cancelled: true, notified: true });
  },
});
export const _pending = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: (ctx, a) =>
    ctx.db
      .query("availability_waitlist")
      .withIndex("by_notified", (q) => q.eq("notified", false))
      .paginate(a.paginationOpts),
});
async function alertStockAvailable(ctx: QueryCtx, alert: Doc<"availability_waitlist">) {
  try {
    if (!await hasFreshSharedStock(ctx)) return false;
    await assertRentalInventory(ctx, [{ listingId: alert.listingId, qty: 1, start: alert.start, end: alert.end }]);
    return true;
  } catch { return false; }
}

async function alertRecipientCurrent(ctx: QueryCtx, alert: Doc<"availability_waitlist">) {
  if (!alert.accountId) return true;
  const account = await ctx.db.get(alert.accountId);
  return !!account && account.blockedAt == null && account.emailVerificationRequired !== true &&
    account.email.trim().toLowerCase() === alert.email;
}

export const _claim = internalMutation({
  args: { id: v.id("availability_waitlist"), preferredTransport: v.optional(v.union(v.literal("gmail"),v.literal("resend"))) },
  handler: async (ctx, { id, preferredTransport }) => {
    const w = await ctx.db.get(id);
    if (!w || w.notified || w.cancelled || (w.leaseUntil ?? 0) > Date.now())
      return null;
    // A date stamp represents the whole London rental day, not an expired midnight.
    if (w.start < londonDay()) {
      await ctx.db.patch(id, { notified: true });
      return null;
    }
    if (!await alertRecipientCurrent(ctx, w)) return null;
    const now = Date.now();
    if ((!w.firstSendRiskAt && (w.attempts ?? 0) > 0) || (w.firstSendRiskAt != null && now - w.firstSendRiskAt >= SAFE_SEND_RETRY_MS)) {
      await ctx.db.patch(id, { notified: true, deliveryReviewAt: now, leaseUntil: undefined });
      await queueOwnerNotification(ctx, { eventKey: `waitlist-send-review:${id}`, kind: "email_failure", accountId: w.accountId, title: "Availability email needs review", body: "Check the mail provider before contacting the renter. The availability email may already have been sent." });
      return null;
    }
    if (!await alertStockAvailable(ctx, w)) return null;
    const leaseUntil = now + 10 * 60000;
    const firstRiskLease = w.firstSendRiskAt == null;
    const deliveryTransport=w.deliveryTransport??((w.attempts??0)>0||w.firstSendRiskAt!=null?"resend":preferredTransport??"resend");
    await ctx.db.patch(id, { leaseUntil, attempts: (w.attempts ?? 0) + 1, firstSendRiskAt: w.firstSendRiskAt ?? now, firstRiskLease, deliveryTransport });
    return { ...w, leaseUntil, deliveryTransport };
  },
});
export const _finish = internalMutation({
  args: {
    id: v.id("availability_waitlist"),
    leaseUntil: v.number(),
    sent: v.boolean(),
    ambiguous: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const w = await ctx.db.get(a.id);
    if (!w || w.leaseUntil !== a.leaseUntil) return;
    await ctx.db.patch(
      a.id,
      a.sent
        ? { notified: true, deliveredAt: Date.now(), leaseUntil: undefined }
        : { leaseUntil: undefined, firstRiskLease: undefined, ...(a.ambiguous === false && w.firstRiskLease ? { firstSendRiskAt: undefined, attempts: 0 } : {}) },
    );
  },
});
export const _dispatchCurrent = internalQuery({
  args: { id: v.id("availability_waitlist"), leaseUntil: v.number() },
  handler: async (ctx, { id, leaseUntil }) => {
    const alert = await ctx.db.get(id);
    if (!alert || alert.notified || alert.cancelled || alert.leaseUntil !== leaseUntil ||
        leaseUntil <= Date.now() || alert.start < londonDay()) return null;
    if (!await alertRecipientCurrent(ctx, alert) || !await alertStockAvailable(ctx, alert)) return null;
    return alert;
  },
});
export const checkAndNotify = internalAction({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ checked: number; sent: number }> => {
    if (!backgroundJobsEnabled()) return { checked: 0, sent: 0 };
    const page: any = await ctx.runQuery(internal.waitlist._pending, {
      paginationOpts: { numItems: 50, cursor: a.cursor ?? null },
    });
    const pending: any[] = page.page;
    let sent = 0;
    for (const item of pending) {
      const preferredTransport=await preferredBusinessMailTransport(ctx);
      const w: any = await ctx.runMutation(internal.waitlist._claim, {
        id: item._id,
        preferredTransport,
      });
      if (!w) continue;
      let ok = false, ambiguous = true;
      try {
        const result = await ctx.runAction(internal.notify.waitlistEmail, {
            id: w._id,
            leaseUntil: w.leaseUntil,
          });
        ok = result?.sent === true;
        ambiguous = result?.ambiguous !== false;
      } catch {}
      await ctx.runMutation(internal.waitlist._finish, {
        id: w._id,
        leaseUntil: w.leaseUntil,
        sent: ok,
        ambiguous,
      });
      if (ok) sent++;
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.waitlist.checkAndNotify, {
        cursor: page.continueCursor,
      });
    return { checked: pending.length, sent };
  },
});

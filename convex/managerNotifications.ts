import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { gafferHandledStillCurrent, isOwnerChatNotification, managerPrimaryAlert, queueOwnerDeviceDeliveries } from "./lib/adminPush";
import { isCanonicalRmv2SyncIncidentNotification, isRmv2SyncProgressNotice } from "./lib/rmv2SyncQueue";
import { currentAdminNotification } from "./adminNotifications";
import { isAggregateCheckoutFailure } from "../shared/adminNotificationPresentation";

const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 3;
function hasStableManagerEventKey(notification: any) {
  try {
    const payload = JSON.parse(notification.managerPayload ?? "");
    return payload.version === 1 && payload.eventKey === notification.eventKey &&
      (!isAggregateCheckoutFailure(notification) || payload.conversationId === "system:messages");
  } catch {
    return false;
  }
}
export const claim = internalMutation({
  args: { notificationId: v.id("admin_notifications") },
  handler: async (ctx, { notificationId }) => {
    const n = await ctx.db.get(notificationId), now = Date.now();
    if (!n || !["queued", "sending"].includes(n.managerStatus ?? "") || (n.managerDueAt ?? 0) > now) return null;
    if (isRmv2SyncProgressNotice(n) || !await isCanonicalRmv2SyncIncidentNotification(ctx, n)) {
      const uncertain = n.managerStatus === "sending";
      await ctx.db.patch(n._id, {
        managerStatus: uncertain ? "review" : "skipped",
        managerOutcomeUncertain: uncertain,
        managerLastError: uncertain ? "A duplicate incident alert was superseded; the earlier send outcome may be uncertain. Check Aria before acting." : n.managerLastError,
      });
      return null;
    }
    const currentNotification = await currentAdminNotification(ctx, n);
    if (!currentNotification) {
      const priorSendUncertain = n.managerStatus === "sending" || n.managerOutcomeUncertain === true;
      await ctx.db.patch(n._id, {
        managerStatus: "skipped",
        managerOutcomeUncertain: priorSendUncertain,
        managerLastError: priorSendUncertain
          ? "Alert is no longer current. An earlier send may have reached Aria."
          : "Alert is no longer current.",
      });
      return null;
    }
    if (n.managerStatus === "sending") {
      if ((n.managerAttempts ?? 0) >= MAX_ATTEMPTS || !hasStableManagerEventKey(n)) {
        await ctx.db.patch(n._id, {
          managerStatus: "review", managerOutcomeUncertain: true, managerDueAt: now,
          managerLastError: "The previous Manager send may have reached Aria, but a safe retry could not be verified. Check Aria before retrying.",
        });
        return null;
      }
      const generation = (n.managerGeneration ?? 0) + 1;
      await ctx.db.patch(n._id, {
        managerStatus: "sending", managerOutcomeUncertain: true, managerAttempts: (n.managerAttempts ?? 0) + 1,
        managerGeneration: generation, managerDueAt: now + LEASE_MS,
        managerLastError: "Retrying the same Manager event key after an unconfirmed send.",
      });
      return { generation, payload: n.managerPayload };
    }
    if (n.read && ["renter_message", "human_request", "gaffer_resumed", "gaffer_handled", "gaffer_provider_failure"].includes(n.kind)) {
      await ctx.db.patch(n._id, { managerStatus: "skipped" }); return null;
    }
    if ((n.managerAttempts ?? 0) >= MAX_ATTEMPTS) {
      await ctx.db.patch(n._id, {
        managerStatus: "review",
        managerLastError: n.managerLastError ?? "Manager delivery stopped after 3 attempts. Check Aria and the Rental Manager bridge before retrying.",
      });
      return null;
    }
    const systemMessage = n.kind === "gaffer_resume_failure" || isAggregateCheckoutFailure(n);
    const accountId = systemMessage ? undefined : n.accountId;
    const bookingId = systemMessage ? undefined : n.bookingId;
    const account = accountId ? await ctx.db.get(accountId) : null;
    if (accountId && !account) { await ctx.db.patch(n._id, { managerStatus: "review", managerLastError: "Account no longer exists" }); return null; }
    if (n.accountId && n.bookingId && isOwnerChatNotification(n.kind)) {
      const booking = await ctx.db.get(n.bookingId);
      if (!await rentalOwnedByAccount(ctx, booking, account)) {
        await ctx.db.patch(n._id, { managerStatus: "review", managerLastError: "Conversation ownership changed; review this alert in the admin inbox." });
        return null;
      }
    }
    if (!await gafferHandledStillCurrent(ctx, n)) {
      await ctx.db.patch(n._id, { managerStatus: "skipped" }); return null;
    }
    const generation = (n.managerGeneration ?? 0) + 1;
    const waitlistReview = n.kind === "email_failure" && n.eventKey.startsWith("waitlist-send-review:");
    const cancellationEvent = n.kind === "booking_cancelled" && n.eventKey.startsWith("cancelled:");
    const paidRentalEvent = n.kind === "booking_paid" && n.eventKey.startsWith("paid:");
    let payload = systemMessage || waitlistReview || (cancellationEvent || paidRentalEvent) && !n.managerAttempts ? undefined : n.managerPayload;
    if (!payload) {
      const booking = bookingId ? await ctx.db.get(bookingId) : null;
      const itemName = booking?.lineItems?.map(line=>line.title).filter(Boolean).join(" + ").slice(0, 1900) || undefined;
      const renterName = (account?.name?.trim() || booking?.guestName?.trim() || "Renter").replace(/\s+/g, " ").slice(0, 120);
      payload = JSON.stringify({ version: 1, eventKey: n.eventKey, kind: n.kind,
        conversationId: bookingId ?? (accountId ? `support:${accountId}` : systemMessage ? "system:messages" : "system:verification"), createdAt: n.createdAt,
        ...(cancellationEvent
          ? { title: "Rental cancelled", body: "Open the rental for the current refund, account credit and stock status." }
          : paidRentalEvent ? { title: "Booking payment received", body: "Payment was recorded. Open the rental for current booking and handover details." }
          : { title: currentNotification.title, body: currentNotification.body }), renterName, itemName, income: n.income });
    }
    await ctx.db.patch(n._id, { managerStatus: "sending", managerOutcomeUncertain: false, managerAttempts: (n.managerAttempts ?? 0) + 1,
      managerGeneration: generation, managerDueAt: now + LEASE_MS, managerPayload: payload });
    return { generation, payload };
  },
});
export const beforeDelivery = internalQuery({
  args: { notificationId: v.id("admin_notifications"), generation: v.number() },
  handler: async (ctx, { notificationId, generation }) => {
    const notification = await ctx.db.get(notificationId);
    if (!notification || notification.managerStatus !== "sending" || notification.managerGeneration !== generation) return null;
    const currentNotification = await currentAdminNotification(ctx, notification);
    if (isRmv2SyncProgressNotice(notification) || !currentNotification || !await isCanonicalRmv2SyncIncidentNotification(ctx, notification)) return null;
    if (isAggregateCheckoutFailure(notification) && !hasStableManagerEventKey(notification)) return null;
    if (notification.kind === "email_failure" && notification.eventKey.startsWith("waitlist-send-review:")) {
      try {
        const payload = JSON.parse(notification.managerPayload ?? "");
        if (payload.title !== currentNotification.title || payload.body !== currentNotification.body) return null;
      } catch {
        return null;
      }
    }
    if (notification.kind === "gaffer_resume_failure" && !await gafferHandledStillCurrent(ctx, notification)) return null;
    return { payload: notification.managerPayload };
  },
});
export const finish = internalMutation({
  args: { notificationId: v.id("admin_notifications"), generation: v.number(), result: v.union(v.literal("sent"), v.literal("retry"), v.literal("review"), v.literal("uncertain"), v.literal("skipped")), error: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const n = await ctx.db.get(a.notificationId);
    if (!n || n.managerStatus !== "sending" || n.managerGeneration !== a.generation) return false;
    const review = a.result === "review" || a.result === "uncertain" || a.result === "retry" && (n.managerAttempts ?? 0) >= MAX_ATTEMPTS;
    const exhaustedAmbiguousRetry = a.result === "retry" && (n.managerAttempts ?? 0) >= MAX_ATTEMPTS;
    await ctx.db.patch(n._id, { managerStatus: review ? "review" : a.result === "sent" ? "sent" : a.result === "skipped" ? "skipped" : "queued",
      managerOutcomeUncertain: a.result === "uncertain" || exhaustedAmbiguousRetry,
      managerDueAt: Date.now() + 30_000 * 2 ** (n.managerAttempts ?? 1), managerLastError: exhaustedAmbiguousRetry
        ? "No receipt arrived after 3 safe retries. Check Aria before retrying; no duplicate alert was sent to your device."
        : a.error });
    // A definite rejection (for example an explicit 401/403) means Aria did
    // not accept the alert, so send one device fallback. A missing receipt or
    // transport timeout is ambiguous and must not fan out a duplicate.
    if (a.result === "review" && !a.error?.includes("may have reached") &&
        managerPrimaryAlert(n.kind) && !n.read && await currentAdminNotification(ctx, n)) {
      await queueOwnerDeviceDeliveries(ctx, n._id, n.kind, true);
    }
    return true;
  },
});
export const deliver = internalAction({
  args: { notificationId: v.id("admin_notifications") },
  handler: async (ctx, a) => {
    if(process.env.RMV2_OUTBOUND_ENABLED==="false")return;
    const claimed = await ctx.runMutation(internal.managerNotifications.claim, a);
    if (!claimed) return;
    const current = await ctx.runQuery(internal.managerNotifications.beforeDelivery, { notificationId: a.notificationId, generation: claimed.generation });
    if (!current) {
      await ctx.runMutation(internal.managerNotifications.finish, { ...a, generation: claimed.generation, result: "skipped" });
      return;
    }
    const payload = current.payload ?? claimed.payload;
    if (typeof payload !== "string" || payload.length === 0) {
      await ctx.runMutation(internal.managerNotifications.finish, { ...a, generation: claimed.generation, result: "review", error: "Manager notification payload was unavailable; nothing was sent." });
      return;
    }
    let result: "sent" | "retry" | "review" | "uncertain" = "retry", error: string | undefined;
    try {
      const base = process.env.RMV2_WEBHOOK_URL ?? "", secret = process.env.RMV2_WEBHOOK_SECRET;
      if (!secret || !/^https:\/\/[^/]+\/dbcinema\/booking-sync\/?$/.test(base)) { result = "review"; error = "Manager bridge configuration needs review"; }
      else {
        const response = await fetch(base.replace(/booking-sync\/?$/, "notifications"), { method: "POST",
          headers: { "content-type": "application/json", "x-dbcinema-sync-token": secret }, body: payload,
          signal: AbortSignal.timeout(20_000) });
        if (response.ok) {
          const receipt = await response.json();
          result = receipt.ok === true && receipt.version === 1 && receipt.eventKey === JSON.parse(payload).eventKey ? "sent" : "retry";
          if (result === "retry") error = "Manager returned no matching receipt; retrying with the same event key.";
        } else {
          result = response.status >= 500 ? "retry" : response.status === 429 ? "retry" : "review";
          error = result === "retry" ? `Manager HTTP ${response.status}; retrying with the same event key.` : `Manager HTTP ${response.status}`;
        }
      }
    } catch { result = "retry"; error = "Manager delivery failed without a receipt; retrying with the same event key."; }
    await ctx.runMutation(internal.managerNotifications.finish, { ...a, generation: claimed.generation, result, error });
  },
});
export const due = internalQuery({ args: {}, handler: async ctx => {
  const batches = await Promise.all(["queued", "sending"].map(status => ctx.db.query("admin_notifications")
    .withIndex("by_manager_due", q => q.eq("managerStatus", status).lte("managerDueAt", Date.now())).take(20)));
  return batches.flat().map(n => n._id);
} });
export const retryDue = internalAction({ args: {}, handler: async ctx => {
  const ids = await ctx.runQuery(internal.managerNotifications.due, {});
  for (const notificationId of ids) await ctx.runAction(internal.managerNotifications.deliver, { notificationId });
} });

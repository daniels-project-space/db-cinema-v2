import { internal } from "../_generated/api";
import { accountForRental } from "./rentalAccount";
import { isRmv2SyncProgressNotice } from "./rmv2SyncQueue";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isReviewQueueAlert } from "../../shared/adminNotificationPresentation";

/** Browser-owned push services only: never send credentials to an arbitrary URL. */
export function validatePushSubscription(endpoint: string, p256dh: string, auth: string) {
  const url = new URL(endpoint);
  const host = url.hostname.toLowerCase();
  const allowed = host === "fcm.googleapis.com" || host === "jmt17.google.com" || host === "updates.push.services.mozilla.com" ||
    host === "web.push.apple.com" || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
  if (!allowed || url.protocol !== "https:" || url.username || url.password || url.hash || url.port && url.port !== "443" || endpoint.length > 2048)
    throw Error("Unsupported push service.");
  if (!/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) throw Error("Invalid push keys.");
}

export function ownerPushAllowed(subscription: {humanRequests?:boolean;renterMessages?:boolean},kind:string) {
  return kind === "human_request" ? subscription.humanRequests !== false : ["renter_message", "gaffer_handled"].includes(kind) ? subscription.renterMessages !== false : true;
}

export function isOwnerChatNotification(kind: string) {
  return ["human_request", "renter_message", "gaffer_handled", "gaffer_resumed", "gaffer_alert_failure", "gaffer_provider_failure"].includes(kind);
}

const MANAGER_PRIMARY_ALERT_KINDS = new Set([
  "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure",
  "verification_archive", "verification_failure", "email_failure", "checkout_failure",
]);

export function managerPrimaryAlert(kind: string) {
  return MANAGER_PRIMARY_ALERT_KINDS.has(kind);
}

export async function gafferHandoffOwnerValid(ctx: QueryCtx, thread: Pick<Doc<"chat_threads">, "accountId" | "bookingId">) {
  const account = await ctx.db.get(thread.accountId);
  if (!account || account.blockedAt != null) return false;
  if (!thread.bookingId) return true;
  const booking = await ctx.db.get(thread.bookingId);
  return !!booking && (await accountForRental(ctx, booking))?._id === account._id;
}

export async function gafferAlertContextValid(ctx: QueryCtx, job: Doc<"gaffer_alert_jobs">) {
  const [thread, renter, bot] = await Promise.all([
    ctx.db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", job.accountId).eq("bookingId", job.bookingId)).first(),
    ctx.db.get(job.renterMessageId),
    ctx.db.get(job.botMessageId),
  ]);
  if (!thread || thread.closedAt != null || thread.escalated || (thread.gafferGeneration ?? 0) !== job.generation ||
      renter?.sender !== "renter" || bot?.sender !== "bot" ||
      renter.accountId !== job.accountId || bot.accountId !== job.accountId ||
      renter.bookingId !== job.bookingId || bot.bookingId !== job.bookingId ||
      !await gafferHandoffOwnerValid(ctx, thread)) return false;
  return !await hasHumanRepliedAfter(ctx, bot);
}

async function hasHumanRepliedAfter(ctx: QueryCtx, bot: Doc<"messages">) {
  for (const sender of ["renter", "owner"] as const) {
    const later = await ctx.db.query("messages").withIndex("by_booking_account_sender_at", q =>
      q.eq("bookingId", bot.bookingId).eq("accountId", bot.accountId).eq("sender", sender).gt("at", bot.at)).first();
    if (later) return true;
    const simultaneous = await ctx.db.query("messages").withIndex("by_booking_account_sender_at", q =>
      q.eq("bookingId", bot.bookingId).eq("accountId", bot.accountId).eq("sender", sender).eq("at", bot.at).gte("_creationTime", bot._creationTime)).first();
    if (simultaneous) return true;
  }
  return false;
}

export async function currentGafferResumeFailure(ctx: any, eventKey: string) {
  const match = /^gaffer-resume-failure:([^:]+):(\d+)$/.exec(eventKey);
  const threadId = match ? ctx.db.normalizeId("chat_threads", match[1]) : null;
  const thread = threadId ? await ctx.db.get(threadId) : null;
  if (!thread?.escalated || thread.gafferResumeRecoveryAt !== Number.MAX_SAFE_INTEGER ||
      (thread.gafferGeneration ?? 0) !== Number(match?.[2])) return null;
  const account = await ctx.db.get(thread.accountId);
  if (!account || account.blockedAt != null) return null;
  if (thread.bookingId) {
    const rental = await ctx.db.get(thread.bookingId);
    if (!rental || (await accountForRental(ctx, rental))?._id !== account._id) return null;
  }
  return thread;
}

export async function gafferHandledStillCurrent(ctx: any, notification: any) {
  if (notification.kind === "gaffer_resume_failure")
    return !!await currentGafferResumeFailure(ctx, notification.eventKey);
  if (notification.kind === "gaffer_resumed" && notification.eventKey.startsWith("gaffer-resumed:")) {
    const messageId = ctx.db.normalizeId("messages", notification.eventKey.slice("gaffer-resumed:".length));
    const message = messageId && await ctx.db.get(messageId);
    if (!message || message.sender !== "system" || message.accountId !== notification.accountId ||
        message.bookingId !== notification.bookingId) return false;
    const thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", (q: any) =>
      q.eq("accountId", message.accountId).eq("bookingId", message.bookingId)).first();
    return !!thread && !thread.escalated && thread.closedAt == null &&
      (message.meta?.kind !== "gaffer_resumed" || message.meta.generation === thread.gafferGeneration);
  }
  const failurePrefix = "gaffer-alert-failure:";
  if ((notification.kind === "gaffer_alert_failure" || notification.kind === "email_failure") && notification.eventKey.startsWith(failurePrefix)) {
    const id = ctx.db.normalizeId("gaffer_alert_jobs", notification.eventKey.slice(failurePrefix.length));
    const job = id ? await ctx.db.get(id) : null;
    return !!job && job.state === "review" && job.accountId === notification.accountId &&
      job.bookingId === notification.bookingId && await gafferAlertContextValid(ctx, job);
  }
  if (notification.kind === "gaffer_provider_failure") {
    if (!notification.accountId || !notification.eventKey.startsWith("gaffer-provider-failure:")) return false;
    const firstId = ctx.db.normalizeId("messages", notification.eventKey.slice("gaffer-provider-failure:".length));
    if (!firstId) return false;
    const source = await ctx.db.get(firstId);
    if (!source || source.sender !== "bot" || source.accountId !== notification.accountId ||
        source.bookingId !== notification.bookingId) return false;
    const thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", (q: any) => q.eq("accountId", notification.accountId).eq("bookingId", notification.bookingId)).first();
    return !!thread && thread.closedAt == null && !thread.escalated &&
      thread.gafferProviderFailureFirstMessageId === firstId && thread.gafferProviderFailureAlerted === true;
  }
  if (notification.kind !== "gaffer_handled" || !notification.eventKey.startsWith("gaffer-handled:")) return true;
  const botId = ctx.db.normalizeId("messages", notification.eventKey.slice("gaffer-handled:".length));
  if (!botId) return false;
  const job = await ctx.db.query("gaffer_alert_jobs").withIndex("by_bot_message", (q: any) => q.eq("botMessageId", botId)).first();
  return !!job && job.state === "notified" && job.accountId === notification.accountId &&
    job.bookingId === notification.bookingId && await gafferAlertContextValid(ctx, job);
}

export async function queueOwnerNotification(ctx: any, args: {
  eventKey: string; kind: string; accountId?: any; bookingId?: any; emailThreadId?: any; title: string; body: string;
  income?: { gross: number; net: number; currency: string };
}) {
  const existing = await ctx.db.query("admin_notifications").withIndex("by_event", (q: any) => q.eq("eventKey", args.eventKey)).first();
  if (existing) return existing._id;
  const inboxOnly = isRmv2SyncProgressNotice(args);
  const managerEnabled = !inboxOnly && process.env.RMV2_OUTBOUND_ENABLED !== "false" && !!process.env.RMV2_WEBHOOK_URL && !!process.env.RMV2_WEBHOOK_SECRET;
  const telegramEnabled = !inboxOnly && !!process.env.TELEGRAM_BOT_TOKEN && !!process.env.TELEGRAM_ADMIN_CHAT_ID;
  const handoff = args.kind === "human_request" && args.accountId ? await ctx.db.query("chat_threads").withIndex("by_account_booking", (q: any) => q.eq("accountId", args.accountId).eq("bookingId", args.bookingId)).first() : null;
  const directTelegram = telegramEnabled && !args.emailThreadId && ["renter_message", "human_request", ...MANAGER_PRIMARY_ALERT_KINDS].includes(args.kind) && !(managerEnabled && managerPrimaryAlert(args.kind));
  const id = await ctx.db.insert("admin_notifications", { ...args, createdAt: Date.now(), read: false, ...(handoff?.escalated ? { handoffGeneration: handoff.gafferGeneration ?? 0 } : {}),
    ...(managerEnabled ? { managerStatus: "queued", managerAttempts: 0, managerDueAt: Date.now() } : {}),
    ...(directTelegram ? { telegramStatus: "queued", telegramAttempts: 0, telegramDueAt: Date.now() } : {}) });
  if (inboxOnly) return id;
  if (managerEnabled) await ctx.scheduler.runAfter(0, internal.managerNotifications.deliver, { notificationId: id });
  if (directTelegram) await ctx.scheduler.runAfter(0, internal.ownerTelegram.deliver, { notificationId: id });
  // Manager/Aria is the primary route for operational failures. Keep the
  // incident in the website inbox, but wait for its receipt before using a
  // device push as a fallback; otherwise every incident reaches the owner
  // twice even when the primary route succeeds.
  if (!(managerPrimaryAlert(args.kind) && (managerEnabled || directTelegram)))
    await queueOwnerDeviceDeliveries(ctx, id, args.kind);
  return id;
}

export async function queueOwnerDeviceDeliveries(ctx: any, notificationId: any, kind: string, existingEvent = false) {
  const subscriptions = await ctx.db.query("admin_push_subscriptions").withIndex("by_enabled", (q: any) => q.eq("enabled", true)).collect();
  for (const subscription of subscriptions) {
    if (!ownerPushAllowed(subscription,kind)) continue;
    const existing = existingEvent ? await ctx.db.query("admin_push_deliveries").withIndex("by_notification_subscription", (q: any) => q.eq("notificationId", notificationId).eq("subscriptionId", subscription._id)).first() : null;
    const pending = { subscriptionUpdatedAt: subscription.updatedAt, status: "queued", attempts: 0, nextAttemptAt: Date.now(), updatedAt: Date.now() };
    let deliveryId = existing?._id;
    if (existing) {
      if (existing.status !== "skipped" || existing.attempts !== 0) continue;
      await ctx.db.patch(existing._id, { ...pending, lastError: undefined });
    } else {
      deliveryId = await ctx.db.insert("admin_push_deliveries", { notificationId, subscriptionId: subscription._id, ...pending });
    }
    await ctx.scheduler.runAfter(0, internal.adminPushDelivery.deliver, { deliveryId });
  }
}
type ConversationMarker = { at: number; creationTime: number };
type ConversationBatch = { accountId: any; bookingId?: any; through: number; kind: string; cursor?: string; marker?: ConversationMarker };

export async function acknowledgeOwnerNotificationPage(ctx: any, args: ConversationBatch) {
  const { accountId, bookingId, through, kind, marker } = args;
  const result = await ctx.db.query("admin_notifications").withIndex("by_account_booking_kind_read_created", (q: any) =>
    q.eq("accountId", accountId).eq("bookingId", bookingId).eq("kind", kind).eq("read", false).lte("createdAt", through))
    .paginate({ numItems: 100, cursor: args.cursor ?? null });
  for (const notification of result.page) {
    // Reading a conversation clears its unread messages, but a pending
    // request still needs an explicit queue acknowledgement or a decision.
    if (kind === "renter_message" && isReviewQueueAlert(notification)) continue;
    if (marker) {
      const match = /^(?:renter-message|human-request|human-handoff|gaffer-resumed|gaffer-handled):([^:]+)$/.exec(notification.eventKey);
      const messageId = match ? ctx.db.normalizeId("messages", match[1]) : null;
      const message = messageId ? await ctx.db.get(messageId) : null;
      if (message && message.accountId === accountId && message.bookingId === bookingId) {
        if (message.at > marker.at || message.at === marker.at && message._creationTime > marker.creationTime) continue;
      } else if (notification.createdAt >= marker.creationTime) continue;
    }
    await ctx.db.patch(notification._id, { read: true });
  }
  if (!result.isDone) await ctx.scheduler.runAfter(0, internal.adminNotifications.acknowledgeConversationBatch, {
    accountId, ...(bookingId ? { bookingId } : {}), through, kind, cursor: result.continueCursor, ...(marker ? { marker } : {}),
  });
}

export async function acknowledgeOwnerNotifications(ctx: any, accountId: any, bookingId?: any, through = Date.now(), marker?: ConversationMarker) {
  const notificationThrough = marker ? Math.max(through, Date.now()) : through;
  for (const kind of ["renter_message", "human_request", "gaffer_resumed", "gaffer_handled", "gaffer_alert_failure", "gaffer_provider_failure"])
    await acknowledgeOwnerNotificationPage(ctx, { accountId, bookingId, through: notificationThrough, kind, marker });
}

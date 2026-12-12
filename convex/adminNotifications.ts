import { query, mutation, internalQuery, internalMutation, type QueryCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { acknowledgeOwnerNotificationPage, acknowledgeOwnerNotifications, currentGafferResumeFailure, gafferHandledStillCurrent, isOwnerChatNotification, ownerPushAllowed, validatePushSubscription } from "./lib/adminPush";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import type { Doc } from "./_generated/dataModel";
import { telegramDeliveryUncertain } from "../shared/telegramDeliverySafety";
import { ownerConversationUrl } from "../shared/ownerConversationRoute";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { isCanonicalRmv2SyncIncidentNotification, isRmv2SyncProgressNotice } from "./lib/rmv2SyncQueue";

async function notificationChatOwnershipValid(ctx: QueryCtx | MutationCtx, notification: Doc<"admin_notifications">) {
  if (!notification.accountId || !isOwnerChatNotification(notification.kind)) return true;
  const account = await ctx.db.get(notification.accountId);
  if (!account) return false;
  if (!notification.bookingId) return true;
  const booking = await ctx.db.get(notification.bookingId);
  return rentalOwnedByAccount(ctx, booking, account);
}

function notificationSessionMigrationEnabled(): boolean {
  return rentalFinanceSessionMigrationEnabled() || ["ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_STARRED_V2"].some(flag => process.env[flag] === "enabled");
}

async function notificationDataScope(ctx: QueryCtx | MutationCtx, token: string): Promise<void> {
  for (const scope of ["customers:read", "rentals:read", "payments:read", "verification:read"]) await assertAdminScopeSession(ctx, token, scope);
}

async function notificationAdminRead(ctx: QueryCtx, token: string): Promise<boolean> {
  if (notificationSessionMigrationEnabled()) {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "settings:read");
    await notificationDataScope(ctx, token); return true;
  }
  return checkAdminToken(token);
}
export async function notificationAdminWrite(ctx: MutationCtx, token: string, fn: string): Promise<void> {
  if (notificationSessionMigrationEnabled()) {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "settings:write");
    await notificationDataScope(ctx, token);
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn }); return;
  }
  await assertAdmin(ctx, token, fn);
}

export const device = query({
  args: { token: v.string(), deviceId: v.string(), browserSubscription: v.optional(v.object({ endpoint: v.string(), p256dh: v.string(), auth: v.string() })) },
  handler: async (ctx, { token, deviceId, browserSubscription }) => {
    if (!await notificationAdminRead(ctx, token)) throw Error("unauthorized");
    const subscription = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    const matchesSubscription = !!subscription?.enabled && !!browserSubscription && subscription.endpoint === browserSubscription.endpoint && subscription.p256dh === browserSubscription.p256dh && subscription.auth === browserSubscription.auth;
    return { enabled: !!subscription?.enabled, matchesSubscription, publicKey: process.env.ADMIN_PUSH_PUBLIC_KEY ?? null,
      configured: !!process.env.ADMIN_PUSH_PUBLIC_KEY && !!process.env.ADMIN_PUSH_PRIVATE_KEY, lastError: subscription?.lastError ?? null, label: subscription?.label ?? "", humanRequests: subscription?.humanRequests !== false, renterMessages: subscription?.renterMessages !== false };
  },
});
export const subscribe = mutation({
  args: { token: v.string(), deviceId: v.string(), endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, { token, deviceId, ...subscription }) => {
    await notificationAdminWrite(ctx, token, "adminNotifications.subscribe");
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(deviceId)) throw Error("Invalid device.");
    if (!process.env.ADMIN_PUSH_PRIVATE_KEY || !process.env.ADMIN_PUSH_PUBLIC_KEY) throw Error("Phone notifications are not configured.");
    validatePushSubscription(subscription.endpoint, subscription.p256dh, subscription.auth);
    const existing = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    const duplicates=await ctx.db.query("admin_push_subscriptions").withIndex("by_endpoint",q=>q.eq("endpoint",subscription.endpoint)).collect();
    for(const duplicate of duplicates)if(duplicate._id!==existing?._id&&duplicate.enabled)
      await ctx.db.patch(duplicate._id,{enabled:false,updatedAt:Math.max(Date.now(),duplicate.updatedAt+1)});
    if(existing?.enabled && existing.endpoint===subscription.endpoint && existing.p256dh===subscription.p256dh && existing.auth===subscription.auth)
      return { enabled: true };
    const patch = { ...subscription, enabled: true, updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1), lastError: undefined };
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("admin_push_subscriptions", { ...patch, deviceId, createdAt: Date.now() });
    return { enabled: true };
  },
});
export const disable = mutation({
  args: { token: v.string(), deviceId: v.string() },
  handler: async (ctx, { token, deviceId }) => {
    await notificationAdminWrite(ctx, token, "adminNotifications.disable");
    const existing = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    if (existing) await ctx.db.patch(existing._id, { enabled: false, updatedAt: Math.max(Date.now(),existing.updatedAt+1) });
  },
});
export const latest = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!await notificationAdminRead(ctx, token)) return [];
    const pageSize = 30;
    const maxRowsToScan = 300;
    // Convex only permits one paginated query per function invocation. Read
    // one bounded window, then present it in small batches so stale alerts do
    // not require repeated paginate() calls or a burst of hundreds of lookups.
    const recent = await ctx.db.query("admin_notifications")
      .withIndex("by_read_created", q => q.eq("read", false))
      .order("desc")
      .take(maxRowsToScan);
    const visible: any[] = [];
    for (let offset = 0; offset < recent.length && visible.length < pageSize; offset += pageSize) {
      visible.push(...await presentNotifications(ctx, recent.slice(offset, offset + pageSize)));
    }
    return visible.slice(0, pageSize);
  },
});

async function presentNotifications(ctx: QueryCtx, notifications: Doc<"admin_notifications">[]) {
    const currentNotifications = (await Promise.all(notifications.map(async notification =>
      await isCanonicalRmv2SyncIncidentNotification(ctx, notification) ? notification : null,
    ))).filter((notification): notification is Doc<"admin_notifications"> => notification !== null);
    const presented = await Promise.all(currentNotifications.map(async n => {
      let accountId = n.accountId, bookingId = n.bookingId;
      const ownershipChanged = !await notificationChatOwnershipValid(ctx, n);
      if (ownershipChanged) { accountId = undefined; bookingId = undefined; }
      if (n.kind === "gaffer_resume_failure") {
        const thread = await currentGafferResumeFailure(ctx, n.eventKey);
        if (!thread) return null;
        accountId = thread.accountId;
        bookingId = thread.bookingId;
      }
      const b = bookingId ? await ctx.db.get(bookingId) : null;
      const account = accountId ? await ctx.db.get(accountId) : null;
      const handledCurrent = n.kind !== "gaffer_handled" || await gafferHandledStillCurrent(ctx, n);
      let conversationSummary: { question: string; answer: string } | undefined;
      if (!ownershipChanged && handledCurrent && n.kind === "gaffer_handled" && n.eventKey.startsWith("gaffer-handled:")) {
        const botId = ctx.db.normalizeId("messages", n.eventKey.slice("gaffer-handled:".length));
        const job = botId ? await ctx.db.query("gaffer_alert_jobs").withIndex("by_bot_message", q => q.eq("botMessageId", botId)).first() : null;
        if (job && job.accountId === n.accountId && job.bookingId === n.bookingId) {
          const renter = await ctx.db.get(job.renterMessageId), bot = await ctx.db.get(job.botMessageId);
          if (renter?.sender === "renter" && bot?.sender === "bot" && renter.accountId === n.accountId && bot.accountId === n.accountId && renter.bookingId === n.bookingId && bot.bookingId === n.bookingId) {
            const excerpt = (value: string) => {
              const text = value.replace(/\s+/g, " ").trim();
              return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
            };
            conversationSummary = { question: excerpt(renter.text), answer: excerpt(bot.text) };
          }
        }
      }
      const renterName = account?.name?.trim() || b?.guestName?.trim();
      const body = ownershipChanged ? "This conversation is no longer available." : !handledCurrent ? "Gaffer answered. Open the conversation for the latest messages." : n.body;
      return { ...n, body, accountId, bookingId, conversationSummary, ownershipChanged, rentalStage: b?.status ?? "general", renterName: ownershipChanged ? "Conversation unavailable" : renterName?.split(/\s+/)[0] || (bookingId || accountId ? "Renter" : "System alert") };
    }));
    return presented.filter(notification => notification !== null);
}

export const unreadPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, paginationOpts }) => {
    if (!await notificationAdminRead(ctx, token)) return { page: [], isDone: true, continueCursor: "" };
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 30) throw Error("Invalid notification page size.");
    const result = await ctx.db.query("admin_notifications").withIndex("by_read_created", q => q.eq("read", false)).order("desc").paginate(paginationOpts);
    return { ...result, page: await presentNotifications(ctx, result.page) };
  },
});
async function priorityNotificationsForKind(ctx: QueryCtx, kind: string) {
  const visibleLimit = 3;
  const maxRowsToScan = 300;
  const batchSize = 30;
  // Skip superseded sync generations while keeping this to one bounded read.
  const recent = await ctx.db.query("admin_notifications")
    .withIndex("by_kind_read_created", q => q.eq("kind", kind).eq("read", false))
    .order("desc")
    .take(maxRowsToScan);
  const visible: any[] = [];
  for (let offset = 0; offset < recent.length && visible.length < visibleLimit; offset += batchSize) {
    const presented = await presentNotifications(ctx, recent.slice(offset, offset + batchSize));
    visible.push(...presented.filter(notification => notification.kind === kind));
  }
  return visible.slice(0, visibleLimit);
}
export const priorityUnread = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!await notificationAdminRead(ctx, token)) return [];
    const kinds = ["human_request", "verification_failure", "verification_archive", "identity_match", "checkout_failure", "deposit_refund_failure", "stripe_dispute", "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure", "rental_invoice_review", "membership_invoice_review", "membership_checkout_failure", "email_failure", "reminder_failure"];
    const filteredKinds = new Set(["checkout_failure", "gaffer_resume_failure"]);
    const batches = await Promise.all(kinds.map(async kind => {
      if (filteredKinds.has(kind)) return priorityNotificationsForKind(ctx, kind);
      const recent = await ctx.db.query("admin_notifications")
        .withIndex("by_kind_read_created", q => q.eq("kind", kind).eq("read", false))
        .order("desc")
        .take(3);
      return presentNotifications(ctx, recent);
    }));
    return batches.flat().sort((left, right) => right.createdAt - left.createdAt);
  },
});
export const acknowledge = mutation({
  args: { token: v.string(), id: v.id("admin_notifications") },
  handler: async (ctx, { token, id }) => { await notificationAdminWrite(ctx, token, "adminNotifications.acknowledge"); await ctx.db.patch(id, { read: true }); },
});
export const acknowledgeConversationBatch = internalMutation({
  args: { accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), through: v.number(), kind: v.optional(v.string()), cursor: v.optional(v.string()), marker: v.optional(v.object({ at: v.number(), creationTime: v.number() })) },
  handler: async (ctx, { accountId, bookingId, through, kind, cursor, marker }) => {
    if (kind) await acknowledgeOwnerNotificationPage(ctx, { accountId, bookingId, through, kind, cursor, marker });
    else await acknowledgeOwnerNotifications(ctx, accountId, bookingId, through, marker);
  },
});
export const claim = internalMutation({
  args: { deliveryId: v.id("admin_push_deliveries"), claimId: v.string() },
  handler: async (ctx, { deliveryId, claimId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || ["sent", "skipped", "permanent_failure"].includes(delivery.status) || delivery.nextAttemptAt > Date.now()) return null;
    if (delivery.status === "delivering") {
      if ((delivery.claimedAt ?? 0) > Date.now() - 120000) return null;
      await ctx.db.patch(deliveryId, {
        status: "permanent_failure", outcomeUncertain: true, updatedAt: Date.now(),
        lastError: "The previous push may have reached the device. Check it before retrying; this alert will not be resent automatically.",
      });
      return null;
    }
    const subscription = await ctx.db.get(delivery.subscriptionId);
    const notification = await ctx.db.get(delivery.notificationId);
    if (notification && (isRmv2SyncProgressNotice(notification) || !await isCanonicalRmv2SyncIncidentNotification(ctx, notification))) {
      const uncertain = delivery.status === "delivering";
      await ctx.db.patch(deliveryId, {status:uncertain?"permanent_failure":"skipped",outcomeUncertain:uncertain,updatedAt:Date.now(),lastError:uncertain?"A duplicate incident alert was superseded while sending. Check the device before acting; this alert will not be retried automatically.":undefined});
      return null;
    }
    if (!subscription?.enabled || !notification || notification.read || subscription.updatedAt !== delivery.subscriptionUpdatedAt || !ownerPushAllowed(subscription,notification.kind) || Date.now() - notification.createdAt > 86400000) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: Date.now() }); return null;
    }
    if (!await notificationChatOwnershipValid(ctx, notification)) {
      await ctx.db.patch(deliveryId, { status: "permanent_failure", updatedAt: Date.now(), lastError: "Conversation ownership changed; review this alert in the admin inbox." }); return null;
    }
    if (!await gafferHandledStillCurrent(ctx, notification)) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: Date.now() }); return null;
    }
    if (delivery.attempts >= 5) {
      await ctx.db.patch(deliveryId, { status: "permanent_failure", updatedAt: Date.now(), lastError: "Push delivery did not complete after five attempts. Check the device before retrying." }); return null;
    }
    await ctx.db.patch(deliveryId, { status: "delivering", claimId, claimedAt: Date.now(), attempts: delivery.attempts + 1, updatedAt: Date.now(), nextAttemptAt: Date.now() + 120000 });
    return { subscription, notification, attempts: delivery.attempts + 1 };
  },
});
export const beforeDelivery = internalQuery({
  args:{deliveryId:v.id("admin_push_deliveries"),claimId:v.string()},
  handler:async(ctx,{deliveryId,claimId})=>{
    const delivery=await ctx.db.get(deliveryId);
    if(!delivery||delivery.status!=="delivering"||delivery.claimId!==claimId)return null;
    const [subscription,notification]=await Promise.all([ctx.db.get(delivery.subscriptionId),ctx.db.get(delivery.notificationId)]);
    if(!subscription?.enabled||!notification||notification.read||subscription.updatedAt!==delivery.subscriptionUpdatedAt||!ownerPushAllowed(subscription,notification.kind)||Date.now()-notification.createdAt>86400000||isRmv2SyncProgressNotice(notification)||!await notificationChatOwnershipValid(ctx,notification)||!await gafferHandledStillCurrent(ctx,notification)||!await isCanonicalRmv2SyncIncidentNotification(ctx,notification))return null;
    return {subscription,notification};
  },
});
export const finish = internalMutation({
  args: { deliveryId: v.id("admin_push_deliveries"), claimId: v.string(), sent: v.boolean(), expired: v.boolean(), permanent: v.optional(v.boolean()), uncertain:v.optional(v.boolean()), skipped:v.optional(v.boolean()), error: v.optional(v.string()) },
  handler: async (ctx, { deliveryId, claimId, sent, expired, permanent, uncertain, skipped, error }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.claimId !== claimId || delivery.status !== "delivering") return;
    if(skipped){await ctx.db.patch(deliveryId,{status:"skipped",outcomeUncertain:false,updatedAt:Date.now(),nextAttemptAt:Date.now(),lastError:error});return;}
    const retry = !sent && !expired && !permanent && !uncertain && delivery.attempts < 5;
    const next = Date.now() + Math.min(3600000, 30000 * 2 ** delivery.attempts);
    await ctx.db.patch(deliveryId, { status: sent ? "sent" : retry ? "retry" : "permanent_failure", outcomeUncertain: uncertain === true, updatedAt: Date.now(), nextAttemptAt: next, lastError: error });
    const subscription = expired ? await ctx.db.get(delivery.subscriptionId) : null;
    if (expired && subscription && subscription.updatedAt === delivery.subscriptionUpdatedAt)
      await ctx.db.patch(delivery.subscriptionId, { enabled: false, lastError: "Push subscription expired. Enable the bell again.", updatedAt: Math.max(Date.now(),subscription.updatedAt+1) });
    if (retry) await ctx.scheduler.runAfter(next - Date.now(), internal.adminPushDelivery.deliver, { deliveryId });
  },
});
export const due = internalQuery({
  args: {}, handler: async (ctx) => {
    const pages = await Promise.all(["queued", "retry", "delivering"].map(status => ctx.db.query("admin_push_deliveries")
      .withIndex("by_status_due", q => q.eq("status", status).lte("nextAttemptAt", Date.now())).take(20)));
    return pages.flat().map(row => row._id);
  },
});

/** Bounded recent operational view; never expose push endpoints or encryption keys. */
export const settings = query({args:{token:v.string()},handler:async(ctx,{token})=>{
  if(!await notificationAdminRead(ctx,token))throw Error("unauthorized");
  const devices=await ctx.db.query("admin_push_subscriptions").order("desc").take(51);
  const deliveries=await ctx.db.query("admin_push_deliveries").order("desc").take(30);
  const recentAlerts=await ctx.db.query("admin_notifications").order("desc").take(30);
  const managerReview=await ctx.db.query("admin_notifications").withIndex("by_manager_due",q=>q.eq("managerStatus","review")).order("desc").take(6);
  const managerPaused = process.env.RMV2_OUTBOUND_ENABLED === "false";
  const managerWaiting = managerPaused ? (await Promise.all(["queued", "sending"].map(status => ctx.db.query("admin_notifications").withIndex("by_manager_due", q => q.eq("managerStatus", status)).take(1)))).some(rows => rows.length > 0) : false;
  return {configured:!!process.env.ADMIN_PUSH_PUBLIC_KEY&&!!process.env.ADMIN_PUSH_PRIVATE_KEY,moreDevices:devices.length>50,
    managerPaused,managerWaiting,
    telegramConfigured:!!process.env.TELEGRAM_BOT_TOKEN&&!!process.env.TELEGRAM_ADMIN_CHAT_ID,
    managerNeedsReview:await Promise.all(managerReview.slice(0,5).map(async n=>({_id:n._id,title:n.title,createdAt:n.createdAt,lastError:n.managerLastError??null,outcomeUncertain:n.managerOutcomeUncertain===true,href:n.kind!=="gaffer_resume_failure"&&(n.bookingId||n.accountId||n.emailThreadId)&&await notificationChatOwnershipValid(ctx,n)?ownerConversationUrl(n):null}))),moreManagerNeedsReview:managerReview.length>5,
    telegramDeliveries:recentAlerts.filter(n=>n.telegramStatus).map(n=>{const uncertain=telegramDeliveryUncertain(n);return {_id:n._id,title:n.title,status:uncertain?"uncertain":n.telegramStatus!,attempts:n.telegramAttempts??0,createdAt:n.createdAt,lastError:uncertain?"Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.":n.telegramLastError??null,canRetry:n.telegramStatus==="review"&&!uncertain&&!n.read&&Date.now()-n.createdAt<=86400000}}),
    devices:devices.slice(0,50).map(d=>({deviceId:d.deviceId,label:d.label??"Unnamed device",enabled:d.enabled,humanRequests:d.humanRequests!==false,renterMessages:d.renterMessages!==false,createdAt:d.createdAt,updatedAt:d.updatedAt,lastError:d.lastError??null})),
    deliveries:await Promise.all(deliveries.map(async d=>{const n=await ctx.db.get(d.notificationId),s=await ctx.db.get(d.subscriptionId);return {_id:d._id,deviceLabel:s?.label??"Unnamed device",kind:n?.kind??"unknown",title:n?.title??"Removed notification",status:d.outcomeUncertain?"uncertain":d.status,attempts:d.attempts,updatedAt:d.updatedAt,lastError:d.lastError??null,
      canRetry:!d.outcomeUncertain&&["retry","permanent_failure"].includes(d.status)&&!!s?.enabled&&s.updatedAt===d.subscriptionUpdatedAt&&!!n&&!n.read&&Date.now()-n.createdAt<=86400000&&ownerPushAllowed(s,n.kind)&&await notificationChatOwnershipValid(ctx,n)};}))};
}});
export const preferences = mutation({args:{token:v.string(),deviceId:v.string(),label:v.string(),humanRequests:v.boolean(),renterMessages:v.boolean()},handler:async(ctx,{token,deviceId,label,humanRequests,renterMessages})=>{
  await notificationAdminWrite(ctx,token,"adminNotifications.preferences");
  const clean=label.trim();if(!clean||clean.length>80)throw Error("Enter a device name of up to 80 characters.");
  const s=await ctx.db.query("admin_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  if(!s)throw Error("Enable notifications on this device first.");
  await ctx.db.patch(s._id,{label:clean,humanRequests,renterMessages});
}});
export const retry = mutation({args:{token:v.string(),deliveryId:v.id("admin_push_deliveries")},handler:async(ctx,{token,deliveryId})=>{
  await notificationAdminWrite(ctx,token,"adminNotifications.retry");
  const d=await ctx.db.get(deliveryId);if(!d||d.outcomeUncertain||!["retry","permanent_failure"].includes(d.status))throw Error("This delivery does not need a retry.");
  const s=await ctx.db.get(d.subscriptionId),n=await ctx.db.get(d.notificationId);
  if(!s?.enabled||s.updatedAt!==d.subscriptionUpdatedAt)throw Error("This device changed or expired. Enable it again for future alerts.");
  if(!n||n.read||Date.now()-n.createdAt>86400000)throw Error("This alert has been read or is too old to send.");
  if(!await notificationChatOwnershipValid(ctx,n))throw Error("Conversation ownership changed. Review this alert in the admin inbox.");
  if(!ownerPushAllowed(s,n.kind))throw Error("This alert type is turned off for that device.");
  await ctx.db.patch(deliveryId,{status:"queued",attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),claimId:undefined,claimedAt:undefined,lastError:undefined});
  await ctx.scheduler.runAfter(0,internal.adminPushDelivery.deliver,{deliveryId});
}});

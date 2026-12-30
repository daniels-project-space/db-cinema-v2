import { internalAction, internalMutation, internalQuery, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { currentAdminNotification, notificationAdminWrite } from "./adminNotifications";
import { ownerAlertUrl, ownerAlertWorkspaceAction, ownerRentalControlLabel } from "../shared/ownerConversationRoute";
import { telegramDeliveryUncertain } from "../shared/telegramDeliverySafety";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { gafferHandledStillCurrent, isOwnerChatNotification, managerPrimaryAlert, queueOwnerDeviceDeliveries } from "./lib/adminPush";
import { isCanonicalRmv2SyncIncidentNotification, isRmv2SyncProgressNotice } from "./lib/rmv2SyncQueue";
import { isReviewQueueAlert } from "../shared/adminNotificationPresentation";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const MAX_ATTEMPTS = 8;
const LEASE_MS = 60_000;
const MAX_RENTER_MESSAGE_PREVIEW_CHARS = 320;

function renterMessagePreview(text: string) {
  const compact = text.replace(/\s+/gu, " ").trim();
  const chars = Array.from(compact);
  return chars.length <= MAX_RENTER_MESSAGE_PREVIEW_CHARS
    ? compact
    : `${chars.slice(0, MAX_RENTER_MESSAGE_PREVIEW_CHARS - 1).join("").trimEnd()}…`;
}

export const retry = mutation({args:{token:v.string(),notificationId:v.id("admin_notifications")},handler:async(ctx,{token,notificationId})=>{
  await notificationAdminWrite(ctx,token,"ownerTelegram.retry");
  const notification=await ctx.db.get(notificationId);
  if(!notification || notification.telegramStatus!=="review" || telegramDeliveryUncertain(notification) || notification.read || Date.now()-notification.createdAt>86400000) throw Error("This alert cannot be retried.");
  if(!await currentAdminNotification(ctx,notification))throw Error("This alert is no longer current and cannot be retried.");
  await ctx.db.patch(notificationId,{telegramStatus:"queued",telegramAttempts:0,telegramDueAt:Date.now(),telegramLastError:undefined});
  await ctx.scheduler.runAfter(0,internal.ownerTelegram.deliver,{notificationId});
}});

export const claim = internalMutation({
  args: { notificationId: v.id("admin_notifications") },
  handler: async (ctx, {notificationId}) => {
    const notification = await ctx.db.get(notificationId), now = Date.now();
    if (!notification || !["queued", "sending"].includes(notification.telegramStatus ?? "") || (notification.telegramDueAt ?? 0) > now) return null;
    if (!await currentAdminNotification(ctx, notification)) {
      const priorSendUncertain = notification.telegramStatus === "sending" || telegramDeliveryUncertain(notification);
      await ctx.db.patch(notificationId, {
        telegramStatus: "skipped", telegramOutcomeUncertain: priorSendUncertain,
        telegramLastError: priorSendUncertain ? "Alert is no longer current. An earlier send may have reached Telegram." : "Alert is no longer current.",
      });
      return null;
    }
    if (notification.telegramStatus === "sending") {
      await ctx.db.patch(notificationId, {telegramStatus:"review",telegramOutcomeUncertain:true,telegramLastError:"The previous Telegram send may have reached the team, but its receipt was not recorded. Check Telegram before retrying; it will not be resent automatically."});
      return null;
    }
    if (managerPrimaryAlert(notification.kind) && notification.managerStatus) {
      await ctx.db.patch(notificationId, {telegramStatus:"skipped",telegramDueAt:now});
      return null;
    }
    if (isRmv2SyncProgressNotice(notification) || !await isCanonicalRmv2SyncIncidentNotification(ctx, notification)) {
      await ctx.db.patch(notificationId, {telegramStatus:"skipped"});
      return null;
    }
    if (notification.read || now - notification.createdAt > 86400000) {
      await ctx.db.patch(notificationId, {telegramStatus:"skipped"});
      return null;
    }
    if (!await gafferHandledStillCurrent(ctx, notification)) {
      await ctx.db.patch(notificationId, {telegramStatus:"skipped"});
      return null;
    }
    if (telegramDeliveryUncertain(notification)) {
      await ctx.db.patch(notificationId, {telegramStatus:"review",telegramOutcomeUncertain:true,telegramLastError:"Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically."});
      return null;
    }
    if ((notification.telegramAttempts ?? 0) >= MAX_ATTEMPTS) {
      await ctx.db.patch(notificationId, {telegramStatus:"review",telegramLastError:"Alert delivery exhausted retries"});
      return null;
    }
    const accountId = notification.kind === "gaffer_resume_failure" ? undefined : notification.accountId;
    const bookingId = notification.kind === "gaffer_resume_failure" ? undefined : notification.bookingId;
    const account = accountId ? await ctx.db.get(accountId) : null;
    if (accountId && !account) {
      await ctx.db.patch(notificationId, {telegramStatus:"review",telegramLastError:"Account no longer exists"});
      return null;
    }
    if (account && bookingId && isOwnerChatNotification(notification.kind)) {
      const booking = await ctx.db.get(bookingId);
      if (!await rentalOwnedByAccount(ctx, booking, account)) {
        await ctx.db.patch(notificationId, {telegramStatus:"review",telegramLastError:"Conversation ownership changed; review this alert in the admin inbox."});
        return null;
      }
    }
    const messageId = notification.kind === "renter_message" && notification.eventKey.startsWith("renter-message:")
      ? ctx.db.normalizeId("messages", notification.eventKey.slice("renter-message:".length)) : null;
    const message = messageId ? await ctx.db.get(messageId) : null;
    const messageText = message?.sender === "renter" && message.accountId === notification.accountId && message.bookingId === notification.bookingId ? renterMessagePreview(message.text) : null;
    const handoffThread = notification.kind === "human_request" && accountId && notification.handoffGeneration !== undefined ? await ctx.db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", accountId).eq("bookingId", bookingId)).first() : null;
    const handoffReply = !!handoffThread?.escalated && (handoffThread.gafferGeneration ?? 0) === notification.handoffGeneration && handoffThread.tgMessageId == null;
    const generation = (notification.telegramGeneration ?? 0) + 1;
    await ctx.db.patch(notificationId, {telegramStatus:"sending",telegramAttempts:(notification.telegramAttempts ?? 0)+1,telegramGeneration:generation,telegramDueAt:now+LEASE_MS});
    return {generation,attempts:(notification.telegramAttempts ?? 0)+1,kind:notification.kind,title:notification.title,body:notification.body,email:account?.email,bookingId,accountId,messageText,handoffReply};
  },
});

export const finish = internalMutation({
  args: {notificationId:v.id("admin_notifications"),generation:v.number(),result:v.union(v.literal("sent"),v.literal("retry"),v.literal("review"),v.literal("skipped")),messageId:v.optional(v.number()),sentChatId:v.optional(v.string()),error:v.optional(v.string()),uncertain:v.optional(v.boolean()),retryAfterMs:v.optional(v.number())},
  handler: async (ctx, args) => {
    const notification = await ctx.db.get(args.notificationId);
    if (!notification || notification.telegramStatus !== "sending" || notification.telegramGeneration !== args.generation) return false;
    if (args.result === "skipped") {
      await ctx.db.patch(notification._id, {telegramStatus:"skipped",telegramDueAt:Date.now(),telegramLastError:args.error,telegramOutcomeUncertain:false});
      return true;
    }
    const review = args.result === "review" || args.result === "retry" && (notification.telegramAttempts ?? 0) >= MAX_ATTEMPTS;
    if (args.retryAfterMs !== undefined && (!Number.isSafeInteger(args.retryAfterMs) || args.retryAfterMs < 0 || args.retryAfterMs > 86400000)) throw Error("Invalid Telegram retry delay.");
    const retryDelay=Math.max(Math.min(3600000,30000*2**Math.min(notification.telegramAttempts ?? 1,7)),args.retryAfterMs??0);
    await ctx.db.patch(notification._id, {telegramStatus:review?"review":args.result === "sent"?"sent":"queued",telegramDueAt:Date.now()+retryDelay,telegramLastError:args.error,telegramMessageId:args.messageId,telegramOutcomeUncertain:args.uncertain === true});
    // When Telegram is the fallback primary route for an operational alert,
    // use a browser push only after a definite rejection. A timeout or other
    // uncertain result may already have reached Aria and must not be repeated.
    if (review && args.uncertain !== true && managerPrimaryAlert(notification.kind) &&
        !notification.read && await currentAdminNotification(ctx, notification)) {
      await queueOwnerDeviceDeliveries(ctx, notification._id, notification.kind, true);
    }
    if (args.result === "sent" && Number.isSafeInteger(args.messageId) && args.sentChatId && /^-?\d+$/.test(args.sentChatId) && notification.kind === "human_request" && notification.accountId && notification.handoffGeneration !== undefined) {
      const thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", notification.accountId!).eq("bookingId", notification.bookingId)).first();
      const account = await ctx.db.get(notification.accountId);
      const booking = notification.bookingId ? await ctx.db.get(notification.bookingId) : null;
      if (account && (!notification.bookingId || await rentalOwnedByAccount(ctx, booking, account)) && thread?.escalated && (thread.gafferGeneration ?? 0) === notification.handoffGeneration && thread.tgMessageId == null) await ctx.db.patch(thread._id, { tgMessageId: args.messageId, tgChatId: args.sentChatId });
    }
    return true;
  },
});

export const beforeDelivery = internalQuery({
  args:{notificationId:v.id("admin_notifications"),generation:v.number()},
  handler:async(ctx,{notificationId,generation})=>{
    const notification=await ctx.db.get(notificationId);
    if(!notification||notification.telegramStatus!=="sending"||notification.telegramGeneration!==generation||notification.read||Date.now()-notification.createdAt>86400000||isRmv2SyncProgressNotice(notification)||!await isCanonicalRmv2SyncIncidentNotification(ctx,notification))return null;
    if(notification.kind==="gaffer_resume_failure"&&!await gafferHandledStillCurrent(ctx,notification))return null;
    const currentNotification = await currentAdminNotification(ctx, notification);
    if (!currentNotification) return null;
    if (notification.accountId && notification.bookingId && isOwnerChatNotification(notification.kind)) {
      const account = await ctx.db.get(notification.accountId);
      const booking = await ctx.db.get(notification.bookingId);
      if (!await rentalOwnedByAccount(ctx, booking, account)) return null;
    }
    const action = ownerAlertWorkspaceAction(currentNotification);
    const label = action ? ownerRentalControlLabel(action)
      : currentNotification.kind === "renter_message" && isReviewQueueAlert(currentNotification) ? "Open request"
      : currentNotification.kind !== "gaffer_resume_failure" && (currentNotification.bookingId || currentNotification.accountId) ? "Open conversation"
      : "Open admin inbox";
    return { title: currentNotification.title, body: currentNotification.body, link: ownerAlertUrl(currentNotification), label };
  },
});

export const deliver = internalAction({
  args: {notificationId:v.id("admin_notifications")},
  handler: async (ctx, args) => {
    const claimed = await ctx.runMutation(internal.ownerTelegram.claim, args);
    if (!claimed) return;
    const current = await ctx.runQuery(internal.ownerTelegram.beforeDelivery, {notificationId:args.notificationId,generation:claimed.generation});
    if (!current) {
      await ctx.runMutation(internal.ownerTelegram.finish, {...args,generation:claimed.generation,result:"skipped"});
      return;
    }
    let result: "sent"|"retry"|"review" = "review", error: string|undefined, messageId: number|undefined, sentChatId: string|undefined, retryAfterMs: number|undefined, uncertain = false, dispatchStarted = false;
    try {
      const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
      if (!token || !chat) { result="review"; error="Telegram alert configuration is missing"; }
      else {
        const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
        const link = new URL(current.link, origin).href;
        const text = [current.title ?? claimed.title, claimed.email, claimed.messageText ?? current.body ?? claimed.body, `${current.label}: ${link}`, claimed.handoffReply ? "Reply to this alert to answer while the handoff is active, or send /gaffer to return to Gaffer." : undefined].filter(Boolean).join("\n\n");
        const request = {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chat,text}),signal:AbortSignal.timeout(20000)};
        dispatchStarted = true;
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, request);
        if (response.ok) {
          const receipt = await response.json();
          if (receipt?.ok === true && Number.isSafeInteger(receipt?.result?.message_id)) {result="sent";messageId=receipt.result.message_id;sentChatId=chat;}
          else {result="review";uncertain=true;error="Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.";}
        } else if (response.status === 429) {
          const receipt = await response.json();
          if (receipt?.ok === false && receipt?.error_code === 429 && (receipt.parameters?.retry_after === undefined || Number.isSafeInteger(receipt.parameters.retry_after) && receipt.parameters.retry_after >= 0 && receipt.parameters.retry_after <= 86400)) {result="retry";error="Telegram rate limit; retry scheduled.";if(receipt.parameters?.retry_after !== undefined)retryAfterMs=receipt.parameters.retry_after*1000;}
          else {result="review";uncertain=true;error="Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.";}
        }
        else if (response.status === 408 || response.status >= 500) {result="review";uncertain=true;error="Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.";}
        else {
          const receipt = await response.json();
          if (response.status >= 400 && response.status < 500 && receipt?.ok === false && receipt?.error_code === response.status) {result="review";error=`Telegram rejected the alert (HTTP ${response.status}).`;}
          else {result="review";uncertain=true;error="Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.";}
        }
      }
    } catch { uncertain=dispatchStarted;error=dispatchStarted?"Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.":"Telegram alert configuration needs correction before retry."; }
    await ctx.runMutation(internal.ownerTelegram.finish, {...args,generation:claimed.generation,result,...(error?{error}:{}),...(messageId===undefined?{}:{messageId}),...(sentChatId===undefined?{}:{sentChatId}),...(uncertain?{uncertain:true}:{}),...(retryAfterMs===undefined?{}:{retryAfterMs})});
  },
});

export const due = internalQuery({args:{},handler:async ctx=>{
  const batches=await Promise.all(["queued","sending"].map(status=>ctx.db.query("admin_notifications").withIndex("by_telegram_due",q=>q.eq("telegramStatus",status).lte("telegramDueAt",Date.now())).take(20)));
  return batches.flat().map(notification=>notification._id);
}});
export const retryDue = internalAction({args:{},handler:async ctx=>{
    if (!backgroundJobsEnabled()) return;
  const ids=await ctx.runQuery(internal.ownerTelegram.due,{});
  for(const notificationId of ids) await ctx.runAction(internal.ownerTelegram.deliver,{notificationId});
}});

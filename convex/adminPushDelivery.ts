"use node";
import webpush from "web-push";
import { randomUUID, createHash } from "node:crypto";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { validatePushSubscription } from "./lib/adminPush";
import { ownerAlertUrl } from "../shared/ownerConversationRoute";
import { adminPushPresentation, renterMessageAlertGroupKey } from "../shared/adminNotificationPresentation";
import { permanentPushProviderFailure } from "../shared/pushDeliveryFailure";
import { rmv2SyncIncidentGeneration, rmv2SyncIncidentStage } from "./lib/rmv2SyncQueue";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

export function rmv2SyncPushTag(notification: {eventKey:string;bookingId?:unknown;kind:string}) {
  if (!notification.bookingId || notification.kind !== "checkout_failure") return null;
  const generation = rmv2SyncIncidentGeneration(notification.eventKey, notification.bookingId);
  const stage = rmv2SyncIncidentStage(notification.eventKey, notification.bookingId);
  if (generation === null || !stage) return null;
  const key = `${String(notification.bookingId)}:${generation}`;
  return `rmv2-sync-${createHash("sha256").update(key).digest("hex").slice(0,24)}`;
}

export const deliver = internalAction({
  args: { deliveryId: v.id("admin_push_deliveries") },
  handler: async (ctx, { deliveryId }) => {
    const claimId = randomUUID();
    const data = await ctx.runMutation(internal.adminNotifications.claim, { deliveryId, claimId });
    if (!data) return;
    const current = await ctx.runQuery(internal.adminNotifications.beforeDelivery, {deliveryId,claimId});
    if (!current) {
      await ctx.runMutation(internal.adminNotifications.finish, {deliveryId,claimId,sent:false,expired:false,skipped:true,error:"Alert was superseded before it was sent."});
      return;
    }
    let sent = false, expired = false, permanent = false, uncertain = false, dispatchStarted = false, error: string | undefined;
    try {
      const subscription = current.subscription;
      validatePushSubscription(subscription.endpoint, subscription.p256dh, subscription.auth);
      const publicKey = process.env.ADMIN_PUSH_PUBLIC_KEY, privateKey = process.env.ADMIN_PUSH_PRIVATE_KEY;
      if (!publicKey || !privateKey) throw Error("Push configuration missing.");
      const notification = current.notification;
      const url = ownerAlertUrl(notification);
      const group = renterMessageAlertGroupKey(notification);
      const syncTag = rmv2SyncPushTag(notification);
      const tag = group ? `conversation-${createHash("sha256").update(group).digest("hex").slice(0,32)}` : syncTag ?? `alert-${createHash("sha256").update(notification.eventKey).digest("hex").slice(0,32)}`;
      const payload = JSON.stringify({ ...adminPushPresentation(notification), url, tag });
      const options = { vapidDetails: { subject: "https://dbcinemarentals.com", publicKey, privateKey }, TTL: 300, timeout: 10000,
        urgency: "high" as const, topic: createHash("sha256").update(tag).digest("hex").slice(0,32) };
      webpush.generateRequestDetails({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, options);
      dispatchStarted = true;
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, options);
      sent = true;
    } catch (failure: any) {
      expired = [404,410].includes(failure.statusCode);
      permanent = !dispatchStarted || permanentPushProviderFailure(failure.statusCode);
      uncertain = dispatchStarted && !expired && !permanent && (typeof failure.statusCode !== "number" || failure.statusCode === 408 || failure.statusCode >= 500);
      error = expired ? "Subscription expired" : !dispatchStarted
        ? "Push was not sent. Check the notification configuration or device subscription, then retry."
        : uncertain
        ? "The push may have reached the device before the request timed out or failed. Check the device; it will not be retried automatically."
        : `Push delivery failed${failure.statusCode ? ` (${failure.statusCode})` : ""}`;
    }
    await ctx.runMutation(internal.adminNotifications.finish, { deliveryId, claimId, sent, expired, permanent, uncertain, error });
  },
});
export const retryDue = internalAction({
  args: {}, handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return; const due = await ctx.runQuery(internal.adminNotifications.due, {}); for (const deliveryId of due) await ctx.scheduler.runAfter(0, internal.adminPushDelivery.deliver, { deliveryId }); },
});

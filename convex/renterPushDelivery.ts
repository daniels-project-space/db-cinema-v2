"use node";
import webpush from "web-push";
import { randomUUID, createHash } from "node:crypto";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { validatePushSubscription } from "./lib/adminPush";
import { renterPushKeys } from "./lib/renterPush";
import { permanentPushProviderFailure } from "../shared/pushDeliveryFailure";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

export const deliver = internalAction({
  args: { deliveryId: v.id("renter_push_deliveries") },
  handler: async (ctx, { deliveryId }): Promise<void> => {
    const claimId = randomUUID();
    const attempt = { deliveryId, claimId };
    const data = await ctx.runMutation(internal.renterNotifications.claim, attempt);
    if (!data) return;
    const { subscription: s, notification: n, requestDecisionId, deliveryQuoteId, refundId, additionId, extensionId, swapId, timedReminderKey } = data;
    const { publicKey, privateKey } = renterPushKeys();
    const subscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
    const url = n.bookingId ? `/account?rental=${encodeURIComponent(n.bookingId)}#chat` : "/account?conversation=general#chat";
    const notice = n.notice ?? (n.kind === "messages" ? "chat_message" : "rental_update");
    const group = deliveryQuoteId ? `delivery-quote:${deliveryQuoteId}`
      : requestDecisionId ? `rental-request:${requestDecisionId}`
      : refundId ? `rental-refund:${refundId}`
      : additionId ? `equipment-addition:${additionId}`
      : extensionId ? `rental-extension:${extensionId}`
      : swapId ? `equipment-swap:${swapId}`
      : timedReminderKey ? `timed-reminder:${timedReminderKey}`
      : notice === "return_statement_ready" || notice === "security_refund_confirmed" ? "return-statement"
      : notice === "pickup_time_updated" || notice === "return_time_updated" || notice === "rental_dates_updated" ? notice
      : ["chat_message", "team_reply", "gaffer_reply", "support_reply"].includes(notice) ? "chat"
      : notice.startsWith("verification_") ? "verification"
      : `event:${n._id}`;
    const topic = createHash("sha256").update(JSON.stringify([n.accountId, n.bookingId ?? null, group])).digest("base64url").slice(0, 32);
    const payload = JSON.stringify({ notice, url, tag: `dbc-renter-${topic}` });
    const options = { vapidDetails: { subject: "https://dbcinemarentals.com", publicKey: publicKey ?? "", privateKey: privateKey ?? "" }, TTL: 300, timeout: 10000, urgency: "high" as const, topic };
    try {
      validatePushSubscription(s.endpoint, s.p256dh, s.auth);
      if (!publicKey || !privateKey) throw Error("Missing push configuration");
      webpush.generateRequestDetails(subscription, payload, options);
    } catch {
      await ctx.runMutation(internal.renterNotifications.finish, { ...attempt, sent: false, expired: false, permanent: true, error: "The alert was not sent. Check device notification settings." });
      return;
    }
    if (!await ctx.runMutation(internal.renterNotifications.beginDispatch, attempt)) return;
    try {
      await webpush.sendNotification(subscription, payload, options);
    } catch (failure: unknown) {
      const status = failure instanceof webpush.WebPushError ? failure.statusCode : undefined;
      const expired = status === 404 || status === 410;
      const permanent = permanentPushProviderFailure(status);
      const retryable = status === 429 || status === 503;
      const error = expired ? "Subscription expired" : permanent || retryable ? `Push delivery failed (${status})` : undefined;
      await ctx.runMutation(internal.renterNotifications.finish, { ...attempt, sent: false, expired, permanent, retryable, error });
      return;
    }
    await ctx.runMutation(internal.renterNotifications.finish, { ...attempt, sent: true, expired: false });
  },
});

export const retryDue = internalAction({ args: {}, handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
  for (const deliveryId of await ctx.runQuery(internal.renterNotifications.due, {}))
    await ctx.scheduler.runAfter(0, internal.renterPushDelivery.deliver, { deliveryId });
}});

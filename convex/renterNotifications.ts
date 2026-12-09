import { query, mutation, internalQuery, internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { accountForToken, rentalThread } from "./lib/rentalChat";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { validatePushSubscription } from "./lib/adminPush";
import { renterPushKeys, renterPushNotice, renterRequestDecisionNotice } from "./lib/renterPush";
import { RENTAL_CHAT_REMINDER_GRACE_MS, rentalChatReminderKey, rentalChatReminderPlan } from "../shared/rentalChatReminders";
import { renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { reminderContext, reminderDeadline } from "./rentalChatReminders";
import { verificationPickupIssue } from "../shared/verificationProgress";
import { renterSafeMessage } from "./lib/renterMessageDisclosure";
import { activeDeliveryPaymentUrl, deliveryQuoteForPaymentMessage } from "./lib/deliveryPaymentMessage";
import { customerReviewGate } from "./lib/reviewEligibility";

async function identity(ctx:any,token:string) {
  const account=await accountForToken(ctx,token,true);
  if (!account) throw Error("Sign in again to manage notifications.");
  const session=await ctx.db.query("sessions").withIndex("by_token",(q:any)=>q.eq("token",token)).first();
  return {account,session};
}
function validDevice(id:string) { if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) throw Error("Invalid device."); }
export const device=query({args:{token:v.string(),deviceId:v.string(),endpoint:v.optional(v.string())},handler:async(ctx,{token,deviceId,endpoint})=>{
  const {account}=await identity(ctx,token); validDevice(deviceId);
  if(endpoint && endpoint.length>4096)throw Error("Invalid notification endpoint.");
  const row=await ctx.db.query("renter_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  const owned=row?.accountId===account._id?row:null; const keys=renterPushKeys();
  const bound=owned?await ctx.db.get(owned.sessionId):null;
  const sessionAlive=bound&&bound.accountId===account._id&&typeof bound.expiresAt==="number"&&Number.isFinite(bound.expiresAt)&&bound.expiresAt>Date.now();
  return {enabled:!!owned?.enabled&&!!sessionAlive,endpointMatches:!!endpoint&&owned?.endpoint===endpoint,messagesEnabled:owned?.messagesEnabled??true,bookingEnabled:owned?.bookingEnabled??true,
    publicKey:keys.publicKey??null,configured:!!keys.publicKey&&!!keys.privateKey,lastError:owned?.lastError??null};
}});
export const subscribe=mutation({args:{token:v.string(),deviceId:v.string(),endpoint:v.string(),p256dh:v.string(),auth:v.string()},handler:async(ctx,{token,deviceId,...keys})=>{
  const {account,session}=await identity(ctx,token);validDevice(deviceId);
  if (!renterPushKeys().publicKey||!renterPushKeys().privateKey) throw Error("Rental notifications are not configured yet.");
  validatePushSubscription(keys.endpoint,keys.p256dh,keys.auth);
  const existing=await ctx.db.query("renter_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  const endpoints=await ctx.db.query("renter_push_subscriptions").withIndex("by_endpoint",q=>q.eq("endpoint",keys.endpoint)).take(51);
  if(endpoints.length>50)throw Error("This device needs support before notifications can be enabled.");
  for (const previous of [existing,...endpoints]) if(previous&&previous.accountId!==account._id&&previous.enabled) {
    const oldSession=await ctx.db.get(previous.sessionId);
    if(oldSession&&oldSession.accountId===previous.accountId&&typeof oldSession.expiresAt==="number"&&Number.isFinite(oldSession.expiresAt)&&oldSession.expiresAt>Date.now()) throw Error("Sign out of the previous account on this device first.");
  }
  for(const endpoint of endpoints)if(endpoint._id!==existing?._id&&endpoint.enabled)await ctx.db.patch(endpoint._id,{enabled:false,updatedAt:Math.max(Date.now(),endpoint.updatedAt+1)});
  const sameOwner=existing?.accountId===account._id;
  if(existing?.enabled&&sameOwner&&existing.sessionId===session._id&&existing.endpoint===keys.endpoint&&existing.p256dh===keys.p256dh&&existing.auth===keys.auth)return {enabled:true};
  const patch={...keys,accountId:account._id,sessionId:session._id,enabled:true,updatedAt:Math.max(Date.now(),(existing?.updatedAt??0)+1),
    messagesEnabled:sameOwner?existing!.messagesEnabled:true,bookingEnabled:sameOwner?existing!.bookingEnabled:true,lastError:undefined};
  if(existing)await ctx.db.patch(existing._id,patch);else await ctx.db.insert("renter_push_subscriptions",{...patch,deviceId,createdAt:Date.now()});
  return {enabled:true};
}});
export const preferences=mutation({args:{token:v.string(),deviceId:v.string(),messagesEnabled:v.optional(v.boolean()),bookingEnabled:v.optional(v.boolean())},handler:async(ctx,{token,deviceId,messagesEnabled,bookingEnabled})=>{
  const {account}=await identity(ctx,token);const row=await ctx.db.query("renter_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  if(!row||row.accountId!==account._id)throw Error("Enable notifications on this device first.");
  if(messagesEnabled===undefined&&bookingEnabled===undefined)throw Error("Choose a notification preference.");
  await ctx.db.patch(row._id,{...(messagesEnabled===undefined?{}:{messagesEnabled}),...(bookingEnabled===undefined?{}:{bookingEnabled})});
}});
export const disable=mutation({args:{token:v.string(),deviceId:v.string()},handler:async(ctx,{token,deviceId})=>{
  const {account}=await identity(ctx,token);const row=await ctx.db.query("renter_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  if(row&&row.accountId===account._id)await ctx.db.patch(row._id,{enabled:false,updatedAt:Math.max(Date.now(),row.updatedAt+1)});
}});
const pushClaimMs = 120000;

async function qualifyPushDelivery(ctx: MutationCtx, d: Doc<"renter_push_deliveries">, now: number) {
  const [s, n] = await Promise.all([ctx.db.get(d.subscriptionId), ctx.db.get(d.notificationId)]);
  if (!s?.enabled || !n || s.updatedAt !== d.subscriptionUpdatedAt || s.accountId !== n.accountId || now - n.createdAt > 86400000 ||
      !(n.kind === "messages" ? s.messagesEnabled : s.bookingEnabled)) return null;
  const [a, session] = await Promise.all([ctx.db.get(s.accountId), ctx.db.get(s.sessionId)]);
  if (!a || a.blockedAt != null || a.emailVerificationRequired === true || !session || session.accountId !== s.accountId ||
      typeof session.expiresAt !== "number" || !Number.isFinite(session.expiresAt) || session.expiresAt <= now) return null;
  const thread=n?await rentalThread(ctx,n.accountId,n.bookingId):null;
  const booking = n.bookingId ? await ctx.db.get(n.bookingId) : null;
  if (n.bookingId && !await rentalOwnedByAccount(ctx, booking, a)) return null;
  const message=n?.messageId?await ctx.db.get(n.messageId):null;
  const requestNotice = message?.sender === "system" ? renterRequestDecisionNotice(message.meta) : null;
  const requestId = requestNotice && typeof message?.meta?.changeRequestId === "string"
    ? ctx.db.normalizeId("rental_change_requests", message.meta.changeRequestId) : null;
  const requestDecision = requestId ? await ctx.db.get(requestId) : null;
  const staleRequestDecision = (requestNotice || n.notice?.startsWith("rental_request_")) &&
    (!requestNotice || !requestDecision || requestDecision.accountId !== n.accountId ||
      requestDecision.bookingId !== n.bookingId || requestDecision.decisionMessageId !== message?._id ||
      requestDecision.kind !== message?.meta?.requestKind ||
      requestDecision.status !== (requestNotice === "rental_request_approved" ? "approved" : "declined") ||
      (n.notice !== undefined && n.notice !== "rental_update" && n.notice !== requestNotice));
  const completedReview=n?.notice==="review_invitation"&&n.bookingId?await ctx.db.query("reviews").withIndex("by_booking",q=>q.eq("verifiedBookingId",n.bookingId!)).first():null;
  const staleReview=n?.notice==="review_invitation"&&(!booking||booking.returnDecision?.sendReviewRequest===false||!!customerReviewGate(booking)||!await rentalVerificationSourceAllowed(ctx,booking));
  const invalidMessage=!!n?.messageId&&(!message||message.accountId!==n.accountId||message.bookingId!==n.bookingId||message.at!==n.messageAt||message.sender==="renter");
  const verificationNotice=["verification_approved","verification_review","verification_action","verification_declined","verification_progress"].includes(n?.notice ?? "");
  const deliveryStage = n.notice === "delivery_quote" || n.notice === "delivery_confirmed" || n.notice === "delivery_quote_declined" ? n.notice : null;
  const paymentLink = (n.notice === undefined || n.notice === "payment_link" || n.notice === "delivery_payment") &&
    message?.sender === "system" && message.meta?.kind === "paylink"
    ? await deliveryQuoteForPaymentMessage(ctx, message) : null;
  const deliveryPayment = n.notice === "delivery_payment" || paymentLink?.delivery === true;
  const deliveryMetaKind = deliveryStage === "delivery_confirmed" ? "delivery_paid" : deliveryStage;
  const rawDeliveryQuoteId = deliveryStage && message?.sender === "system" && message.meta?.kind === deliveryMetaKind
    ? deliveryStage === "delivery_quote" ? message.meta.quoteId : message.meta.deliveryQuoteId : null;
  const deliveryQuoteId = typeof rawDeliveryQuoteId === "string" ? ctx.db.normalizeId("rental_delivery_quotes", rawDeliveryQuoteId) : null;
  const deliveryQuote = deliveryPayment ? paymentLink?.quote : deliveryQuoteId ? await ctx.db.get(deliveryQuoteId) : null;
  const staleDeliveryQuote = (deliveryStage || deliveryPayment) &&
    (!deliveryQuote || deliveryQuote.accountId !== n.accountId || deliveryQuote.bookingId !== n.bookingId ||
      (deliveryStage === "delivery_quote" && (deliveryQuote.status !== "awaiting_acceptance" || !Number.isFinite(deliveryQuote.expiresAt) || deliveryQuote.expiresAt <= now)) ||
      (deliveryStage === "delivery_confirmed" && (deliveryQuote.status !== "paid" || booking?.fulfilment !== "delivery" || booking.deliveryQuoteId !== deliveryQuote._id)) ||
      (deliveryStage === "delivery_quote_declined" && deliveryQuote.status !== "declined") ||
      (deliveryPayment && (!paymentLink?.delivery || deliveryQuote.paymentMessageId !== message?._id ||
        !activeDeliveryPaymentUrl(booking, deliveryQuote, deliveryQuote.checkoutSessionId, message?.meta?.url, now))));
  const extensionId=n?.notice==="extension_payment"&&typeof message?.meta?.requestId==="string"?ctx.db.normalizeId("booking_change_requests",message.meta.requestId):null;
  const extension=extensionId?await ctx.db.get(extensionId):null;
  const staleExtensionPayment=n?.notice==="extension_payment"&&(!extension||extension.accountId!==n.accountId||extension.bookingId!==n.bookingId||extension.type!=="extend"||extension.status!=="awaiting_payment"||!!extension.ownershipInvalidatedAt||!extension.paymentLinkUrl||extension.paymentLinkUrl!==message?.meta?.url||!Number.isFinite(extension.expiresAt)||extension.expiresAt!<=now);
  const pickupIssue=(booking?.status==="pending_verification"||booking?.status==="confirmed"&&/booking and payment are unchanged/i.test(message?.text??""))&&booking.idVerifyStatus==="verified"?verificationPickupIssue(booking):null;
  const staleVerification=verificationNotice&&(!booking||message&&renterSafeMessage(message,booking,false)?.verificationSuperseded||renterPushNotice("system",n?.bookingId,{kind:"verification_update",status:booking.idVerifyStatus,pickupIssue})!==n?.notice||n?.notice==="verification_approved"&&!await rentalVerificationSourceAllowed(ctx,booking));
  const timedReminder=n?.notice==="pickup_reminder"||n?.notice==="return_reminder";
  const rentalReminder=timedReminder||n?.notice==="rental_checkin";
  const invalidCheckin=n?.notice==="rental_checkin"&&(booking?.status!=="active"||typeof booking.pickedUpAt!=="number"||!Number.isSafeInteger(booking.pickedUpAt)||booking.pickedUpAt<=0||booking.pickedUpAt>now);
  const closedReminder=rentalReminder&&(!await renterRentalActionReadyWithSource(ctx,booking)||!!booking?.cancellationDecision||!!booking?.returnDecision||!!booking?.returnedAt||invalidCheckin);
  let changedReminder=rentalReminder&&(typeof message?.meta?.reminderKey!=="string"||!message.meta.reminderKey||!Number.isSafeInteger(message.meta.reminderDueAt))||timedReminder&&!Array.isArray(message?.meta?.reminderLines);
  let reminderRow:any=null;
  if(rentalReminder&&message?.meta?.reminderKey){
    const expectedKind=n?.notice==="pickup_reminder"?"pickup":n?.notice==="return_reminder"?"return":"halfway";
    const matching=rentalChatReminderPlan(booking).filter(event=>event.kind===expectedKind&&event.dueAt===message.meta.reminderDueAt);
    changedReminder=changedReminder||!matching.length||!(await Promise.all(matching.map(event=>rentalChatReminderKey(event.key)))).includes(message.meta.reminderKey);
    if(!changedReminder){
      const row=await ctx.db.query("rental_chat_reminders").withIndex("by_booking_key",q=>q.eq("bookingId",n!.bookingId!).eq("key",message.meta.reminderKey)).first();
      reminderRow=row;
      changedReminder=!row||row.state!=="sent"||row.kind!==expectedKind||row.dueAt!==message.meta.reminderDueAt||row.messageId!==message._id;
      if(!changedReminder&&timedReminder&&Array.isArray(message.meta.reminderLines)){
        const current=await reminderContext(ctx,row);
        changedReminder=!current||current.account._id!==n!.accountId||JSON.stringify(current.event.lines.slice().sort())!==JSON.stringify(message.meta.reminderLines.slice().sort());
      }
    }
  }
  const invalidReminderTime=rentalReminder&&n?.reminderDueAt!=null&&(!Number.isSafeInteger(n.reminderDueAt)||n.reminderDueAt>n.createdAt||message?.sender!=="system"||message.meta?.kind!=="rental_chat_reminder"||message.meta?.reminderDueAt!==n.reminderDueAt);
  const lateReminderDeadline=timedReminder&&reminderRow?.state==="sent"&&reminderRow.messageId===message?._id&&Number.isSafeInteger(reminderRow.lateReadyAt)?reminderDeadline(reminderRow):null;
  const staleReminder=rentalReminder&&(lateReminderDeadline!=null?now>lateReminderDeadline||now>=reminderRow.dueAt+3600000:now-(n?.reminderDueAt??n!.createdAt)>RENTAL_CHAT_REMINDER_GRACE_MS);
  const alreadyRead=thread?.renterReadAt!=null&&(thread.renterReadAt>n!.messageAt||thread.renterReadAt===n!.messageAt&&(!message||thread.renterReadCreationTime==null||message._creationTime<=thread.renterReadCreationTime));
  if (invalidMessage || staleRequestDecision || completedReview || staleReview || staleVerification || staleDeliveryQuote || staleExtensionPayment ||
      invalidReminderTime || staleReminder || closedReminder || changedReminder || alreadyRead) return null;
  return {
    subscription: s,
    notification: requestNotice ? { ...n, notice: requestNotice } : deliveryPayment ? { ...n, notice: "delivery_payment" as const } : n,
    requestDecisionId: requestDecision?._id ?? null,
    deliveryQuoteId: deliveryQuote?._id ?? null,
  };
}

async function finishUnknownPush(ctx: MutationCtx, d: Doc<"renter_push_deliveries">, now: number) {
  const error = "The alert may have reached this device. We won’t resend the same alert automatically.";
  await ctx.db.patch(d._id, { status: "delivery_unknown", nextAttemptAt: now, updatedAt: now, lastError: error });
  const subscription = await ctx.db.get(d.subscriptionId);
  if (subscription?.updatedAt === d.subscriptionUpdatedAt) await ctx.db.patch(subscription._id, { lastError: error });
}

export const claim = internalMutation({
  args: { deliveryId: v.id("renter_push_deliveries"), claimId: v.string() },
  handler: async (ctx, { deliveryId, claimId }) => {
    const delivery = await ctx.db.get(deliveryId), now = Date.now();
    if (!delivery || delivery.nextAttemptAt > now) return null;
    if (delivery.status === "delivering" || delivery.status === "retry") {
      if (delivery.status === "delivering" && (delivery.claimedAt ?? 0) > now - pushClaimMs) return null;
      // Older workers could queue a retry without a definite response from the provider.
      // An expired dispatch or a legacy retry may therefore already be on the device.
      await finishUnknownPush(ctx, delivery, now);
      return null;
    }
    if (!["queued", "provider_retry", "claimed"].includes(delivery.status) ||
        delivery.status === "claimed" && (delivery.claimedAt ?? 0) > now - pushClaimMs) return null;
    const data = await qualifyPushDelivery(ctx, delivery, now);
    if (!data) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: now });
      return null;
    }
    if (delivery.attempts >= 5) {
      const error = "Push delivery did not complete after five attempts.";
      await ctx.db.patch(deliveryId, { status: "permanent_failure", updatedAt: now, lastError: error });
      await ctx.db.patch(data.subscription._id, { lastError: error });
      return null;
    }
    await ctx.db.patch(deliveryId, { status: "claimed", claimId, claimedAt: now, attempts: delivery.attempts + 1, updatedAt: now, nextAttemptAt: now + pushClaimMs });
    return data;
  },
});

export const beginDispatch = internalMutation({
  args: { deliveryId: v.id("renter_push_deliveries"), claimId: v.string() },
  handler: async (ctx, { deliveryId, claimId }) => {
    const delivery = await ctx.db.get(deliveryId), now = Date.now();
    if (!delivery || delivery.status !== "claimed" || delivery.claimId !== claimId || delivery.nextAttemptAt <= now) return false;
    if (!await qualifyPushDelivery(ctx, delivery, now)) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: now });
      return false;
    }
    await ctx.db.patch(deliveryId, { status: "delivering", claimedAt: now, updatedAt: now, nextAttemptAt: now + pushClaimMs });
    return true;
  },
});

export const finish = internalMutation({
  args: { deliveryId: v.id("renter_push_deliveries"), claimId: v.string(), sent: v.boolean(), expired: v.boolean(), permanent: v.optional(v.boolean()), retryable: v.optional(v.boolean()), error: v.optional(v.string()) },
  handler: async (ctx, { deliveryId, claimId, sent, expired, permanent, retryable, error }) => {
    const delivery = await ctx.db.get(deliveryId), now = Date.now();
    if (!delivery || delivery.claimId !== claimId) return;
    if (delivery.status !== "delivering" && !(delivery.status === "claimed" && permanent && !sent && !expired && !retryable)) return;
    if (!sent && !expired && !permanent && !retryable) {
      await finishUnknownPush(ctx, delivery, now);
      return;
    }
    const retry = !sent && !expired && !permanent && retryable === true && delivery.attempts < 5;
    const delay = Math.min(3600000, 30000 * 2 ** delivery.attempts);
    await ctx.db.patch(deliveryId, { status: sent ? "sent" : retry ? "provider_retry" : "permanent_failure", updatedAt: now, nextAttemptAt: retry ? now + delay : now, lastError: error });
    const subscription = await ctx.db.get(delivery.subscriptionId);
    if (subscription?.updatedAt === delivery.subscriptionUpdatedAt) await ctx.db.patch(subscription._id, {
      ...(expired ? { enabled: false, updatedAt: Math.max(now, subscription.updatedAt + 1) } : {}),
      lastError: sent ? undefined : expired ? "This device's subscription expired. Enable notifications again." : error,
    });
    if (retry) await ctx.scheduler.runAfter(delay, internal.renterPushDelivery.deliver, { deliveryId });
  },
});

export const due = internalQuery({ args: {}, handler: async (ctx) => {
  const now = Date.now();
  const pages = await Promise.all(["queued", "retry", "provider_retry", "claimed", "delivering"].map(status => ctx.db.query("renter_push_deliveries")
    .withIndex("by_status_due", q => q.eq("status", status).lte("nextAttemptAt", now)).take(20)));
  return pages.flat().map(d => d._id);
}});

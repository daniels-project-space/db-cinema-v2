import { internal } from "../_generated/api";
import type { RenterPushNotice } from "./renterPushFields";
export { RENTER_PUSH_NOTICES } from "./renterPushFields";
export type { RenterPushNotice } from "./renterPushFields";

export function renterRequestDecisionNotice(meta?: { type?: unknown; outcome?: unknown } | null) {
  if (meta?.type !== "rental_change_decision") return null;
  switch (meta.outcome) {
    case "approved": return "rental_request_approved";
    case "declined": return "rental_request_declined";
    case "closed": return "rental_request_closed";
    default: return null;
  }
}

export function renterPushNotice(sender: string, bookingId: unknown, meta: any = undefined): RenterPushNotice {
  if (sender === "owner") return bookingId ? "chat_message" : "support_reply";

  const kind = typeof meta?.kind === "string" ? meta.kind : "";
  const type = typeof meta?.type === "string" ? meta.type : "";

  const hasExtensionOffer = meta?.extensionOffer && typeof meta.extensionOffer === "object" &&
    [meta.extensionOffer.items, meta.extensionOffer.availableItems, meta.extensionOffer.unavailableItems]
      .some((items: unknown) => Array.isArray(items) && items.length > 0);
  const hasCheckoutCart = kind === "checkout_cart" && typeof meta?.path === "string" &&
    /^\/cart\/quote\/[A-Za-z0-9_-]{43}$/.test(meta.path) && Array.isArray(meta?.items) && meta.items.length > 0;
  const hasCatalogueCards = Array.isArray(meta?.catalogueItems) && meta.catalogueItems.length > 0;

  if (sender === "bot") {
    if (hasExtensionOffer) return "extension_options";
    if (hasCheckoutCart) return "checkout_kit";
    if (hasCatalogueCards) return "gear_recommendation";
  }

  if (!bookingId) return "support_reply";
  if (sender === "system" && kind === "rental_chat_reminder") {
    if (meta?.reminderKind === "pickup") return "pickup_reminder";
    if (meta?.reminderKind === "return") return "return_reminder";
    if (meta?.reminderKind === "halfway") return "rental_checkin";
  }
  if (kind === "verification_update") {
    if (meta?.status === "verified" && ["unknown", "expires"].includes(meta?.pickupIssue)) return "verification_action";
    if (meta?.status === "verified") return "verification_approved";
    if (meta?.status === "manual_review") return "verification_review";
    if (meta?.status === "requires_input") return "verification_action";
    if (meta?.status === "rejected") return "verification_declined";
    return "verification_progress";
  }
  if (kind === "review_invitation") return "review_invitation";
  if (kind === "delivery_quote") return "delivery_quote";
  if (kind === "delivery_paid") return "delivery_confirmed";
  if (kind === "delivery_quote_declined") return "delivery_quote_declined";
  if (kind === "late_extension_offer") return "extension_options";
  if (kind === "extension_payment") return "extension_payment";
  if (kind === "rental_item_swap_unavailable") return "kit_change_unavailable";
  if (kind === "rental_item_swap" || type === "rental_item_swap" || kind === "active_exchange_estimate") return "kit_change";
  if (kind === "rental_price_proposal" || type === "rental_price_proposal") return "rental_price";
  if (kind === "full_credit_offer") return "credit_offer";
  if (kind === "paylink") return sender === "system" && typeof meta?.deliveryQuoteId === "string" ? "delivery_payment" : "payment_link";
  if (type === "rental_change_decision") return renterRequestDecisionNotice(meta) ?? "rental_update";
  if (sender === "bot") return "chat_message";
  return "rental_update";
}

export function renterPushKeys() {
  return process.env.RENTER_PUSH_PUBLIC_KEY || process.env.RENTER_PUSH_PRIVATE_KEY
    ? {publicKey:process.env.RENTER_PUSH_PUBLIC_KEY,privateKey:process.env.RENTER_PUSH_PRIVATE_KEY}
    : {publicKey:process.env.ADMIN_PUSH_PUBLIC_KEY,privateKey:process.env.ADMIN_PUSH_PRIVATE_KEY};
}

/** Generic lock-screen text: private chat/document/settlement contents stay in the account. */
export async function queueRenterNotification(ctx: any, args: {
  eventKey: string; kind: "messages" | "booking"; notice?: RenterPushNotice; accountId: any; bookingId?: any; messageAt: number; messageId?: any; reminderDueAt?: number;
}) {
  const existing = await ctx.db.query("renter_notifications").withIndex("by_event", (q: any)=>q.eq("eventKey",args.eventKey)).first();
  if (existing) return existing._id;
  const id = await ctx.db.insert("renter_notifications", {...args, createdAt: Date.now()});
  const devices = await ctx.db.query("renter_push_subscriptions").withIndex("by_account_enabled",(q:any)=>q.eq("accountId",args.accountId).eq("enabled",true)).collect();
  for (const device of devices) {
    if (!(args.kind === "messages" ? device.messagesEnabled : device.bookingEnabled)) continue;
    const deliveryId=await ctx.db.insert("renter_push_deliveries",{notificationId:id,subscriptionId:device._id,
      subscriptionUpdatedAt:device.updatedAt,status:"queued",attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
    await ctx.scheduler.runAfter(0,internal.renterPushDelivery.deliver,{deliveryId});
  }
  return id;
}

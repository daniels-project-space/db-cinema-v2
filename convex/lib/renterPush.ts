import { internal } from "../_generated/api";
import { approvedCheckoutCartPath } from "../../src/lib/chatLinks";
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

export function renterRefundNotice(meta?: { kind?: unknown; status?: unknown } | null) {
  if (meta?.kind !== "rental_refund_status") return null;
  switch (meta.status) {
    case "processing": return "refund_processing";
    case "provider_confirmed": return "refund_confirmed";
    case "failed":
    case "needs_review": return "refund_needs_review";
    default: return null;
  }
}

export function renterPushNotice(sender: string, bookingId: unknown, meta: any = undefined): RenterPushNotice {
  if ((sender === "owner" || sender === "bot") && meta?.kind === "checkout_cart" &&
      approvedCheckoutCartPath(meta.path) && Array.isArray(meta.items) && meta.items.length > 0) return "checkout_kit";
  if (sender === "owner") return bookingId ? "team_reply" : "support_reply";

  const kind = typeof meta?.kind === "string" ? meta.kind : "";
  const type = typeof meta?.type === "string" ? meta.type : "";

  const hasExtensionOffer = ["available", "partial", "duration_required"].includes(meta?.extensionOffer?.quoteStatus) &&
    Array.isArray(meta?.extensionOffer?.items) && meta.extensionOffer.items.length > 0;
  const hasCatalogueCards = Array.isArray(meta?.catalogueItems) && meta.catalogueItems.length > 0;

  if (sender === "bot") {
    if (hasExtensionOffer) return "extension_options";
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
  if (sender === "system" && kind === "extension_confirmed") return "extension_confirmed";
  if (sender === "system" && kind === "equipment_enquiry_quote") return "equipment_quote_ready";
  if (sender === "system" && kind === "equipment_addition_applied") return "equipment_added";
  if (sender === "system" && kind === "paylink" && typeof meta.additionId === "string" && typeof meta.deliveryQuoteId !== "string") return "equipment_payment_ready";
  if (kind === "rental_item_swap_unavailable") return "kit_change_unavailable";
  if (sender === "system" && kind === "rental_item_swap_confirmed") return "kit_change_confirmed";
  if (kind === "rental_item_swap" || type === "rental_item_swap" || kind === "active_exchange_estimate") return "kit_change";
  if (kind === "rental_price_proposal" || type === "rental_price_proposal") return "rental_price";
  if (kind === "full_credit_offer") return "credit_offer";
  if (sender === "system" && kind === "rental_cancellation_complete") return "rental_cancelled";
  if (sender === "system" && kind === "rental_dates_updated") return "rental_dates_updated";
  if (sender === "system" && kind === "booking_confirmation") {
    if (meta.stage === "confirmed") return "booking_confirmed";
    if (meta.stage === "active") return "rental_on_hire";
  }
  if (sender === "system" && kind === "rental_handover_applied" && typeof meta.schedule === "string" && meta.changeCount > 0) {
    if (meta.leg === "pickup") return "pickup_time_updated";
    if (meta.leg === "return") return "return_time_updated";
  }
  if (sender === "system" && kind === "security_refund_confirmed") return "security_refund_confirmed";
  if (sender === "system" && kind === "security_refund_failed") return "security_refund_failed";
  if (sender === "system" && kind === "return_statement_ready") return "return_statement_ready";
  if (sender === "system" && kind === "rental_refund_status") return renterRefundNotice(meta) ?? "rental_update";
  if (kind === "paylink") return sender === "system" && typeof meta?.deliveryQuoteId === "string" ? "delivery_payment" : "payment_link";
  if (type === "rental_change_decision") return renterRequestDecisionNotice(meta) ?? "rental_update";
  if (sender === "bot") return "gaffer_reply";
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
    const preferenceGeneration = (args.kind === "messages" ? device.messagesGeneration : device.bookingGeneration) ?? 0;
    const deliveryId=await ctx.db.insert("renter_push_deliveries",{notificationId:id,subscriptionId:device._id,preferenceGeneration,
      subscriptionUpdatedAt:device.updatedAt,status:"queued",attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now()});
    await ctx.scheduler.runAfter(0,internal.renterPushDelivery.deliver,{deliveryId});
  }
  return id;
}

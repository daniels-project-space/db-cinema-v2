import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { approvedStripeCheckoutUrl } from "../../src/lib/chatLinks";
import { renterRentalActionReadyWithSource } from "./renterRentalActionGate";

export function activeDeliveryPaymentUrl(
  booking: Pick<Doc<"bookings">, "activeDeliveryQuoteId"> | null,
  quote: Doc<"rental_delivery_quotes">,
  sessionId: string | undefined,
  rawUrl: unknown,
  now: number,
) {
  const expiry = quote.checkoutExpiresAt ?? quote.expiresAt;
  const url = approvedStripeCheckoutUrl(rawUrl);
  return quote.status === "checkout_open" && !!quote.acceptedAt && !quote.paymentReviewRequired &&
    !!sessionId && quote.checkoutSessionId === sessionId && !!url && quote.paymentUrl === url &&
    new URL(url).pathname === `/c/pay/${sessionId}` && Number.isFinite(expiry) && expiry > now &&
    booking?.activeDeliveryQuoteId === quote._id ? url : null;
}

type DeliveryMessageContext = Pick<MutationCtx, "db">;

export async function deliveryQuoteForPaymentMessage(ctx: DeliveryMessageContext, message: Doc<"messages">) {
  const explicit = message.meta?.deliveryQuoteId;
  if (explicit !== undefined) {
    const id = typeof explicit === "string" ? ctx.db.normalizeId("rental_delivery_quotes", explicit) : null;
    return { delivery: true, quote: id ? await ctx.db.get(id) : null };
  }
  if (message.meta?.additionId) return { delivery: false, quote: null };
  const matches = await ctx.db.query("rental_delivery_quotes")
    .withIndex("by_payment_message", q => q.eq("paymentMessageId", message._id)).take(2);
  return { delivery: matches.length > 0, quote: matches.length === 1 ? matches[0] : null };
}

export async function paymentLinkSafeMessage(ctx: any, message: any, booking: any) {
  if (message?.meta?.kind === "extension_payment" && !await renterRentalActionReadyWithSource(ctx, booking)) {
    const meta = { ...message.meta };
    delete meta.url;
    return { ...message, text: "Your extension payment is paused while the rental is checked. Your original return time remains unchanged.", meta };
  }
  if (!booking || message?.meta?.kind !== "paylink") return message;
  const { delivery } = await deliveryQuoteForPaymentMessage(ctx, message);
  if (!delivery) {
    let addition = message.meta.additionId ? await ctx.db.get(message.meta.additionId) : null;
    if (!addition && typeof message.meta.url === "string") {
      let sessionId = "";
      try {
        const url = new URL(message.meta.url);
        if (url.protocol === "https:" && url.hostname === "checkout.stripe.com") sessionId = /^\/c\/pay\/(cs_(?:live|test)_[A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1] ?? "";
      } catch {}
      if (sessionId) {
        const additions = await ctx.db.query("rental_additions").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).order("desc").take(100);
        addition = additions.find((row: any) => row.sessionId === sessionId || row.previousPaymentSessionId === sessionId) ?? null;
      }
    }
    if (!addition && !message.meta.additionId) return message;
    if (!addition || addition.bookingId !== booking._id) {
      const meta = { ...message.meta };
      delete meta.url;
      meta.additionPaymentClosed = true;
      return { ...message, text: "This item addition payment link is no longer active. Check your rental for its current status.", meta };
    }
    const meta = { ...message.meta };
    delete meta.url;
    if (addition.status === "awaiting_payment" && !addition.withdrawalRequestedAt && booking.activeAdditionId === addition._id && addition.paymentUrl === message.meta.url && addition.createdAt + 24 * 3600000 > Date.now()) {
      meta.additionPaymentCard = true;
      return { ...message, text: "Review the equipment update in this conversation to continue.", meta };
    }
    meta.additionPaymentClosed = true;
    return { ...message, text: "This item addition payment link is no longer active. Check your rental for its current status.", meta };
  }
  const meta = { ...message.meta };
  delete meta.url;
  meta.deliveryPaymentCard = true;
  return { ...message, text: "Open your delivery quote in this conversation to continue.", meta };
}

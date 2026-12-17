import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { approvedStripeCheckoutUrl } from "../../src/lib/chatLinks";
import { rentalDeliveryFingerprintMatches } from "../../shared/rentalDeliveryQuote";
import { renterRentalActionReadyWithSource } from "./renterRentalActionGate";
import { confirmedPaidExtensionReceipt } from "./extensionSettlementReceipt";
import { confirmedDeliverySettlementReceipt } from "./deliverySettlementReceipt";
import { originalRentalInvoiceAvailable } from "./legacyInvoiceEvidence";
import { extensionBaseLines, extensionPaymentNeedsReview } from "../../shared/extensionPaymentReview";
import { hasBlockingRentalOperation } from "./rentalOperationFence";

const deliverySettlementReview = "The team needs to check this delivery payment. Please don’t pay again while they check.";

export function activeDeliveryPaymentUrl(
  booking: Pick<Doc<"bookings">, "activeDeliveryQuoteId"> | null,
  quote: Doc<"rental_delivery_quotes">,
  sessionId: string | undefined,
  rawUrl: unknown,
  now: number,
) {
  const expiry = quote.checkoutExpiresAt ?? quote.expiresAt;
  const url = approvedStripeCheckoutUrl(rawUrl, sessionId);
  return quote.status === "checkout_open" && !!quote.acceptedAt && !quote.paymentReviewRequired &&
    !!sessionId && quote.checkoutSessionId === sessionId && !!url && quote.paymentUrl === url &&
    Number.isFinite(expiry) && expiry > now &&
    booking?.activeDeliveryQuoteId === quote._id ? url : null;
}

type DeliveryMessageContext = Pick<MutationCtx, "db">;

function currentPaidDelivery(booking: Doc<"bookings">, quote: Doc<"rental_delivery_quotes">) {
  return quote.status === "paid" && booking.fulfilment === "delivery" && booking.deliveryQuoteId === quote._id &&
    (booking.status === "confirmed" || booking.status === "active") &&
    !booking.cancellationDecision && !booking.returnDecision && !booking.returnedAt;
}

async function settledDeliveryReceipt(ctx: DeliveryMessageContext, quote: Doc<"rental_delivery_quotes">) {
  const receipt = await confirmedDeliverySettlementReceipt(ctx, quote);
  if (!receipt) return null;
  return { receiptId: receipt._id, legs: receipt.deliveryLegs, amountPence: receipt.amountPence, creditAppliedPence: receipt.creditAppliedPence, cardPaidPence: receipt.cardPaidPence };
}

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

export async function currentExtensionPaymentMessage(ctx: DeliveryMessageContext, message: Doc<"messages">, booking: Doc<"bookings">, now = Date.now()) {
  if (message.sender !== "system" || message.meta?.kind !== "extension_payment" || message.bookingId !== booking._id) return false;
  const requestId = typeof message.meta.requestId === "string"
    ? ctx.db.normalizeId("booking_change_requests", message.meta.requestId) : null;
  if (!requestId || booking.activeExtensionId !== requestId || hasBlockingRentalOperation(booking, { ownExtensionId: requestId })) return false;
  const request = await ctx.db.get(requestId);
  return !!request && request.bookingId === booking._id && request.accountId === message.accountId && request.type === "extend" &&
    request.status === "awaiting_payment" && !extensionPaymentNeedsReview(request) && !request.ownershipInvalidatedAt &&
    request.baseLines === extensionBaseLines(booking) &&
    typeof request.expiresAt === "number" && Number.isFinite(request.expiresAt) && request.expiresAt > now &&
    !!request.stripePaymentLinkId && !!request.paymentLinkUrl &&
    approvedStripeCheckoutUrl(message.meta.url, request.stripePaymentLinkId) === request.paymentLinkUrl &&
    await renterRentalActionReadyWithSource(ctx, booking);
}

export async function paymentLinkSafeMessage(ctx: any, message: any, booking: any, viewer: "admin" | "renter" = "renter") {
  const confirmationInvoice = message?.sender === "system" && message.meta?.kind === "booking_confirmation";
  const gafferInvoice = message?.sender === "bot" && message.meta?.kind === "gaffer_rental_invoice";
  if (viewer === "renter" && (confirmationInvoice || gafferInvoice)) {
    const meta = { ...message.meta };
    delete meta.invoiceAvailable;
    if (booking && message.bookingId === booking._id && meta.bookingId === booking._id &&
        (!message.confirmationSuperseded || ["returned", "cancelled"].includes(booking.status)) &&
        await originalRentalInvoiceAvailable(ctx, booking, false)) {
      meta.invoiceAvailable = true;
    }
    return { ...message, meta };
  }
  if (viewer === "renter" && message?.sender === "system" && message.meta?.kind === "extension_confirmed") {
    const requestId = typeof message.meta.requestId === "string" && ctx.db.normalizeId("booking_change_requests", message.meta.requestId);
    const request = requestId ? await ctx.db.get(requestId) : null;
    if (request?.settlementKind === "stripe" && (!booking || request.accountId !== message.accountId ||
        request.bookingId !== message.bookingId || !await confirmedPaidExtensionReceipt(ctx, booking, request))) {
      return { ...message, text: "The team needs to check this extension payment and confirm the return times. Please don’t pay again while they check.", meta: null };
    }
  }
  if (viewer === "renter" && message?.meta?.kind === "extension_payment" &&
      (!booking || !await currentExtensionPaymentMessage(ctx, message, booking))) {
    const meta = { ...message.meta };
    delete meta.url;
    return { ...message, text: "This extension payment link is no longer active. Check your rental for current return times.", meta };
  }
  if (viewer === "renter" && booking && message?.sender === "system" &&
      (message.meta?.kind === "delivery_paid" || message.meta?.kind === "delivery_quote_declined")) {
    const { quote } = await deliveryQuoteForPaymentMessage(ctx, message);
    const meta = { ...message.meta };
    delete meta.deliveryOutcome;
    if (quote && message.bookingId === booking._id && quote.bookingId === booking._id && quote.accountId === message.accountId) {
      if (message.meta.kind === "delivery_paid") {
        const receipt = await settledDeliveryReceipt(ctx, quote);
        if (receipt) {
          const current = currentPaidDelivery(booking, quote);
          meta.deliveryOutcome = { status: current ? "confirmed" : "historical_receipt", ...receipt };
          return { ...message, text: current ? message.text : "Earlier delivery receipt. Check your rental for current delivery details.", meta };
        }
      }
      if (message.meta.kind === "delivery_paid" && currentPaidDelivery(booking, quote)) {
        return { ...message, text: deliverySettlementReview, meta };
      }
      if (message.meta.kind === "delivery_quote_declined" && quote.status === "declined" &&
          ["confirmed", "active"].includes(booking.status) && !booking.returnDecision && !booking.cancellationDecision) {
        meta.deliveryOutcome = { status: "declined" };
        return { ...message, meta };
      }
    }
    return { ...message, text: "Earlier delivery update. Check your rental for current delivery details.", meta };
  }
  if (!booking || message?.meta?.kind !== "paylink") return message;
  const { delivery, quote } = await deliveryQuoteForPaymentMessage(ctx, message);
  if (!delivery) {
    const rawAdditionId = message.meta.additionId;
    const additionId = typeof rawAdditionId === "string" ? ctx.db.normalizeId("rental_additions", rawAdditionId) : null;
    let addition = additionId ? await ctx.db.get(additionId) : null;
    if (rawAdditionId === undefined && typeof message.meta.url === "string") {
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
    const meta = { ...message.meta };
    delete meta.additionPaymentActionId;
    if (!addition && rawAdditionId === undefined) return { ...message, meta };
    delete meta.url;
    if (message.sender === "system" && addition?.bookingId === booking._id &&
        (!addition.customerAccountId || addition.customerAccountId === message.accountId) &&
        addition.status === "awaiting_payment" && !addition.withdrawalRequestedAt && !addition.paymentIntentId &&
        !addition.recoveryNeedsReview && !addition.managerCreditSwitchSessionId && !booking.returnDecision && !booking.cancellationDecision &&
        booking.activeAdditionId === addition._id && addition.sessionId &&
        approvedStripeCheckoutUrl(message.meta.url, addition.sessionId) === addition.paymentUrl &&
        addition.createdAt + 24 * 3600000 > Date.now()) {
      meta.additionPaymentCard = true;
      meta.additionPaymentActionId = addition._id;
      return { ...message, text: "Review the equipment update in this conversation to continue.", meta };
    }
    meta.additionPaymentClosed = true;
    return { ...message, text: "This item addition payment link is no longer active. Check your rental for its current status.", meta };
  }
  const meta = { ...message.meta };
  delete meta.url;
  delete meta.additionPaymentActionId;
  delete meta.deliveryPaymentActionQuoteId;
  meta.deliveryPaymentCard = true;
  let text = "This delivery payment link is no longer active. Check your rental for the latest delivery update.";
  if (message.sender === "system" && quote && quote.bookingId === booking._id && quote.accountId === message.accountId && quote.paymentMessageId === message._id) {
    if (quote.status === "paid") {
      text = await confirmedDeliverySettlementReceipt(ctx, quote)
        ? "This delivery quote has been settled. Check your rental for current delivery details."
        : deliverySettlementReview;
    } else if (activeDeliveryPaymentUrl(booking, quote, quote.checkoutSessionId, message.meta.url, Date.now()) &&
      rentalDeliveryFingerprintMatches(booking, quote.bookingFingerprint, quote.deliveryLegs) &&
      await renterRentalActionReadyWithSource(ctx, booking)) {
      text = "Open your delivery quote in this conversation to continue.";
      meta.deliveryPaymentActionQuoteId = quote._id;
    }
  }
  return { ...message, text, meta };
}

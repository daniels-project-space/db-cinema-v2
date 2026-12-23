import { query, mutation, internalQuery, internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { accountForToken, rentalThread } from "./lib/rentalChat";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { validatePushSubscription } from "./lib/adminPush";
import { renterPushKeys, renterPushNotice, renterRefundNotice, renterRequestDecisionNotice } from "./lib/renterPush";
import { RENTAL_CHAT_REMINDER_GRACE_MS, rentalChatReminderKey, rentalChatReminderPlan, timedReminderMatchesHandover } from "../shared/rentalChatReminders";
import { renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { reminderContext, reminderDeadline } from "./rentalChatReminders";
import { verificationBookingOpen, verificationNoticeBlocked, verificationPickupIssue, verificationValidUntil, verificationWindowClosed } from "../shared/verificationProgress";
import { renterSafeMessage } from "./lib/renterMessageDisclosure";
import { activeDeliveryPaymentUrl, currentExtensionPaymentMessage, deliveryQuoteForPaymentMessage } from "./lib/deliveryPaymentMessage";
import { customerReviewGate } from "./lib/reviewEligibility";
import { reviewContext } from "./lib/reviewContext";
import { findReviewInvitationMessage } from "./lib/reviewInvitationState";
import { confirmedPaidExtensionReceipt } from "./lib/extensionSettlementReceipt";
import { confirmedDeliverySettlementReceipt } from "./lib/deliverySettlementReceipt";
import { assertCreditOffer } from "./lib/rentalCreditPolicy";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { approvedCheckoutCartPath, approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { equipmentEnquiryCanQuote, equipmentEnquiryPickupCovered } from "./lib/equipmentEnquiry";
import { rentalDeliveryFingerprintMatches } from "../shared/rentalDeliveryQuote";
import { isPubliclyBookable } from "./lib/bookability";
import { availableRentalRequestCards } from "./lib/rentalRequestCapabilities";
import { renterRequestActionAvailable } from "../shared/renterChatAction";
import { cancellationRequestKey } from "./lib/rentalRequestExecution";
import { depositRefundProjection, capturedHoldRefundProjection } from "../shared/depositRefundStatus";
import { handoverScheduleFingerprint, rentalItemDateFingerprint } from "./lib/rentalEmailQueue";
import { rentalDateMessageIsCurrent } from "./lib/rentalDateMessage";
import { assertQuoteStillCurrent } from "./rentalDeliveryState";
import { assertCurrentRentalPriceProposal } from "./rentalPriceState";
import { activeExchangeEstimateFreshUntil, itemSwapOfferIsCurrent } from "./rentalSwapState";
import { lateExtensionOfferIsCurrent } from "./rentalExtensions";
import { suppressUncollectedReturnStatement } from "./lib/returnStatementDelivery";

async function identity(ctx:any,token:string) {
  const account=await accountForToken(ctx,token,true);
  if (!account) throw Error("Sign in again to manage notifications.");
  const session=await ctx.db.query("sessions").withIndex("by_token",(q:any)=>q.eq("token",token)).first();
  return {account,session};
}
function validDevice(id:string) { if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) throw Error("Invalid device."); }
export const device=query({args:{token:v.string(),deviceId:v.string(),endpoint:v.optional(v.string()),readAttempt:v.optional(v.number())},handler:async(ctx,{token,deviceId,endpoint})=>{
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
  await ctx.db.patch(row._id, {
    ...(messagesEnabled !== undefined && messagesEnabled !== row.messagesEnabled
      ? { messagesEnabled, messagesGeneration: (row.messagesGeneration ?? 0) + 1 } : {}),
    ...(bookingEnabled !== undefined && bookingEnabled !== row.bookingEnabled
      ? { bookingEnabled, bookingGeneration: (row.bookingGeneration ?? 0) + 1 } : {}),
  });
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
  const preferenceGeneration = (n.kind === "messages" ? s.messagesGeneration : s.bookingGeneration) ?? 0;
  if ((d.preferenceGeneration ?? 0) !== preferenceGeneration) return null;
  const [a, session] = await Promise.all([ctx.db.get(s.accountId), ctx.db.get(s.sessionId)]);
  if (!a || a.blockedAt != null || a.emailVerificationRequired === true || !session || session.accountId !== s.accountId ||
      typeof session.expiresAt !== "number" || !Number.isFinite(session.expiresAt) || session.expiresAt <= now) return null;
  const thread=n?await rentalThread(ctx,n.accountId,n.bookingId):null;
  const booking = n.bookingId ? await ctx.db.get(n.bookingId) : null;
  if (n.bookingId && !await rentalOwnedByAccount(ctx, booking, a)) return null;
  const message=n?.messageId?await ctx.db.get(n.messageId):null;
  const messageKind = message?.meta?.kind ?? message?.meta?.type;
  if ((messageKind === "verification_restart_requested" || message?.sender === "system" && !message.meta) &&
      renterSafeMessage(message, booking, false)?.restartSuperseded) return null;
  const swapConfirmed = messageKind === "rental_item_swap_confirmed";
  const swapNotice = swapConfirmed || messageKind === "rental_item_swap" || messageKind === "rental_item_swap_unavailable";
  const swapId = swapNotice && typeof message?.meta?.swapId === "string" ? ctx.db.normalizeId("rental_item_swaps", message.meta.swapId) : null;
  if (swapConfirmed || n.notice === "kit_change_confirmed") {
    const swap = swapId ? await ctx.db.get(swapId) : null;
    if (!swapConfirmed || message?.sender !== "system" || !booking || !swap || swap.bookingId !== booking._id ||
        swap.accountId !== n.accountId || !["applied", "refund_pending"].includes(swap.status) ||
        !["confirmed", "active"].includes(booking.status) || booking.cancellationDecision || booking.returnDecision ||
        (booking.activeItemSwapId && (swap.status === "applied" || booking.activeItemSwapId !== swap._id)) ||
        message.meta.kitFingerprint !== rentalItemDateFingerprint(booking)) return null;
    const receipt = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap", q => q.eq("swapId", swap._id)).unique();
    if (!receipt || receipt.bookingId !== booking._id || receipt.deliveryState !== "acknowledged" || receipt.stockRisk === true ||
        !Number.isSafeInteger(receipt.confirmationSentAt) || receipt.confirmationSentAt! <= 0 || receipt.confirmationSentAt! > now ||
        message.meta.confirmationSentAt !== receipt.confirmationSentAt || !await rentalVerificationSourceAllowed(ctx, booking)) return null;
  }
  if (messageKind === "return_statement_ready" || n.notice === "return_statement_ready") {
    const statement = booking?.returnStatement;
    if (messageKind !== "return_statement_ready" || message?.sender !== "system" || booking?.status !== "returned" ||
        booking.returnStatementEmailStatus === "suppressed" || !statement || statement.issuedAt !== message.meta.issuedAt ||
        !Number.isSafeInteger(statement.issuedAt) || statement.issuedAt <= 0 || statement.issuedAt > now ||
        (statement.depositRefundState === "succeeded" && (statement.securityRefundedConfirmed ?? 0) > 0) ||
        (statement.holdRefundState === "succeeded" && (statement.holdRefundAmount ?? 0) > 0) ||
        suppressUncollectedReturnStatement(booking, statement, now)) return null;
  }
  const dateUpdate = messageKind === "rental_dates_updated";
  const dateUpdateRequestId = dateUpdate && typeof message?.meta?.changeRequestId === "string"
    ? ctx.db.normalizeId("rental_change_requests", message.meta.changeRequestId) : null;
  if (dateUpdate || n.notice === "rental_dates_updated") {
    if (!dateUpdate || !message || !booking || !await rentalDateMessageIsCurrent(ctx, booking, message)) return null;
    if (message.meta.changeRequestId !== undefined) {
      const request = dateUpdateRequestId ? await ctx.db.get(dateUpdateRequestId) : null;
      if (!request || request.bookingId !== booking._id || request.accountId !== n.accountId || request.kind !== "dates" ||
          request.status !== "approved" || request.execution?.operation !== "reschedule" || request.execution.status !== "applied") return null;
    }
  }
  const handoverNotice = messageKind === "rental_handover_applied" && message?.sender === "system"
    ? renterPushNotice(message.sender, n.bookingId, message.meta) : null;
  const handoverUpdated = handoverNotice === "pickup_time_updated" || handoverNotice === "return_time_updated";
  let handoverRequestId: Doc<"rental_change_requests">["_id"] | null = null;
  if (messageKind === "rental_handover_applied" || n.notice === "pickup_time_updated" || n.notice === "return_time_updated") {
    if (!handoverNotice || !message || !booking || booking.cancellationDecision || booking.returnDecision || booking.returnedAt ||
        (message.meta.leg === "pickup" ? booking.status !== "confirmed" || booking.pickedUpAt != null
          : message.meta.leg !== "return" || !["confirmed", "active"].includes(booking.status)) ||
        (handoverUpdated && message.meta.schedule !== handoverScheduleFingerprint(booking, message.meta.leg)) ||
        (n.notice !== undefined && n.notice !== "rental_update" && n.notice !== handoverNotice)) return null;
    if (handoverUpdated) {
      const [latest] = await ctx.db.query("messages").withIndex("by_booking_sender_kind_leg_at", q =>
        q.eq("bookingId", booking._id).eq("sender", "system").eq("meta.kind", "rental_handover_applied").eq("meta.leg", message.meta.leg))
        .order("desc").take(1);
      if (latest?._id !== message._id) return null;
      if (message.meta.changeRequestId !== undefined) {
        handoverRequestId = typeof message.meta.changeRequestId === "string"
          ? ctx.db.normalizeId("rental_change_requests", message.meta.changeRequestId) : null;
        const request = handoverRequestId ? await ctx.db.get(handoverRequestId) : null;
        if (!request || request.bookingId !== booking._id || request.accountId !== n.accountId ||
            request.kind !== "handover" || request.requestedHandover?.kind !== message.meta.leg ||
            request.status !== "approved" || request.execution?.operation !== "handover" || request.execution.status !== "applied") return null;
      }
    }
  }
  if (messageKind === "security_refund_confirmed" || n.notice === "security_refund_confirmed") {
    if (messageKind !== "security_refund_confirmed" || message?.sender !== "system" || booking?.status !== "returned" ||
        !booking.returnStatement || !booking.returnDecision ||
        !Number.isSafeInteger(booking.returnDecision.startedAt) || booking.returnDecision.startedAt <= 0 || booking.returnDecision.startedAt > now ||
        message.meta.returnStartedAt !== booking.returnDecision.startedAt ||
        !Number.isSafeInteger(message.meta.amountPence) || message.meta.amountPence <= 0) return null;
    const { source, amountPence } = message.meta;
    const statement = booking.returnStatement;
    const captured = source === "captured_hold";
    if (!captured && source !== "deposit") return null;
    const projected = captured ? capturedHoldRefundProjection(booking) : depositRefundProjection(booking);
    const statementStatus = captured ? statement.holdRefundState : statement.depositRefundState;
    const statementAmount = captured ? statement.holdRefundAmount : statement.securityRefundedConfirmed;
    if (statementStatus !== "succeeded" || projected.state !== "succeeded" ||
        statementAmount !== amountPence / 100 || projected.amount !== amountPence / 100) return null;
  }
  if (messageKind === "security_refund_failed" || n.notice === "security_refund_failed") {
    const statement = booking?.returnStatement, decision = booking?.returnDecision;
    if (messageKind !== "security_refund_failed" || message?.sender !== "system" || booking?.status !== "returned" || !statement || !decision ||
        !Number.isSafeInteger(decision.startedAt) || decision.startedAt <= 0 || decision.startedAt > now ||
        message.meta.returnStartedAt !== decision.startedAt || !Number.isSafeInteger(message.meta.amountPence) || message.meta.amountPence <= 0) return null;
    const { source, amountPence, refundReference } = message.meta;
    if (source !== "deposit" && source !== "captured_hold") return null;
    const receiptRows = source === "deposit" ? booking.depositReturnReceipts : booking.depositHoldReturnReceipts;
    const statementState = source === "deposit" ? statement.depositRefundState : statement.holdRefundState;
    // Failure refers to one card receipt, which can be smaller than the full security return.
    if (statementState !== "failed" || !receiptRows?.some(receipt => receipt.status === "failed" &&
        receipt.amountPence === amountPence && !!receipt.stripeRefundId &&
        (refundReference === undefined || refundReference === receipt.stripeRefundId))) return null;
  }
  const cancellation = messageKind === "rental_cancellation_complete";
  const cancellationRequestId = cancellation ? booking?.cancellationDecision?.changeRequestId : undefined;
  if (cancellation || n.notice === "rental_cancelled") {
    if (!cancellation || message?.sender !== "system" || booking?.status !== "cancelled" ||
        !Number.isSafeInteger(booking.cancelledAt) || booking.cancelledAt! <= 0 || booking.cancelledAt! > now ||
        message.meta.cancelledAt !== booking.cancelledAt || message.meta.changeRequestId !== cancellationRequestId) return null;
    if (cancellationRequestId) {
      const request = await ctx.db.get(cancellationRequestId);
      if (!request || request.bookingId !== booking._id || request.accountId !== n.accountId || request.kind !== "cancel" ||
          request.status !== "approved" || request.execution?.operation !== "cancellation" || request.execution.status !== "applied" ||
          request.execution.operationKey !== cancellationRequestKey(booking._id, cancellationRequestId)) return null;
    }
  }
  const refundNotice = message?.sender === "system" ? renterRefundNotice(message.meta) : null;
  const refundId = refundNotice && typeof message?.meta?.refundId === "string"
    ? ctx.db.normalizeId("rental_refunds", message.meta.refundId) : null;
  if (messageKind === "rental_refund_status" || n.notice?.startsWith("refund_")) {
    const refund = refundId ? await ctx.db.get(refundId) : null;
    if (!refundNotice || !message || !refund || !booking || refund.bookingId !== booking._id || refund.refundAmbiguity ||
        (refund.expectedAccountId && refund.expectedAccountId !== n.accountId) ||
        (refund.expectedRecipientEmail !== undefined && refund.expectedRecipientEmail !== a.email.trim().toLowerCase()) ||
        !Number.isSafeInteger(refund.amountPence) || refund.amountPence <= 0 || message.meta.amountPence !== refund.amountPence ||
        (n.notice?.startsWith("refund_") && n.notice !== refundNotice)) return null;
    const settledPence = (refund.parts ?? []).reduce((total, part) => total + (part.status === "succeeded" ? part.amountPence : 0), 0);
    const status = refund.refundStatusConflict ? "needs_review"
      : refund.status === "succeeded" ? "provider_confirmed"
      : refund.status === "pending" ? "processing"
      : refund.status === "failed" && settledPence > 0 ? "needs_review"
      : refund.status === "failed" ? "failed" : null;
    const partialPence = !refund.refundStatusConflict && settledPence > 0 && settledPence < refund.amountPence ? settledPence : undefined;
    if (message.meta.status !== status || message.meta.settledAmountPence !== partialPence) return null;
  }
  const gafferExtensionNotice = message?.sender === "bot" && n.notice === "extension_options"
    ? renterPushNotice("bot", n.bookingId, message.meta) : null;
  if (gafferExtensionNotice) {
    const offer = message?.meta?.extensionOffer;
    if (!offer || !booking || offer.bookingId !== booking._id || booking.cancellationDecision || booking.returnDecision) return null;
    if (gafferExtensionNotice === "extension_options") {
      const offeredLines = [offer.items, offer.unavailableItems, offer.notSelectedItems].flatMap(items => Array.isArray(items) ? items : []);
      if (offeredLines.length !== booking.lineItems.length ||
          new Set(offeredLines.map(item => item?.index)).size !== offeredLines.length ||
          offeredLines.some(item => {
            const line = Number.isSafeInteger(item?.index) ? booking.lineItems[item.index] : undefined;
            return !line || line.listingId !== item.listingId || line.qty !== item.qty || line.end !== item.originalEnd ||
              (line.returnTime === undefined ? booking.returnTime ?? null : line.returnTime) !== item.originalReturnTime;
          }) || !renterRequestActionAvailable(await availableRentalRequestCards(ctx, booking), { kind: "extension" })) return null;
    }
  }
  const checkoutKit = messageKind === "checkout_cart";
  if (checkoutKit || n.notice === "checkout_kit") {
    if (!checkoutKit || !message || renterPushNotice(message.sender, n.bookingId, message.meta) !== "checkout_kit") return null;
    const path = approvedCheckoutCartPath(message.meta.path);
    if (!path) return null;
    const carts = await ctx.db.query("checkout_carts").withIndex("by_share", q => q.eq("shareKey", path.slice("/cart/quote/".length))).take(2);
    const [cart] = carts;
    if (carts.length !== 1 || cart.accountId !== n.accountId || !cart.email?.trim() || !a.email?.trim() || cart.email.trim().toLowerCase() !== a.email.trim().toLowerCase() ||
        !Number.isSafeInteger(cart.expiresAt) || cart.expiresAt <= now || !cart.lines.length || cart.lines.length > 100 ||
        (message.meta.expiresAt !== undefined && (!Number.isSafeInteger(message.meta.expiresAt) || message.meta.expiresAt <= now)) ||
        (message.sender === "owner" ? cart.adminChatMessageId !== message._id : cart.adminChatMessageId != null)) return null;
    const listingIds = new Set(cart.lines.map(line => line.listingId));
    const listings = await Promise.all([...listingIds].map(id => ctx.db.get(id)));
    if (listings.some(listing => !isPubliclyBookable(listing))) return null;
  }
  if (messageKind === "rental_item_swap" || messageKind === "active_exchange_estimate" ||
      messageKind === "late_extension_offer" || messageKind === "full_credit_offer") {
    if (!booking || booking.cancellationDecision || booking.returnDecision ||
        message?.sender !== (messageKind === "full_credit_offer" ? "bot" : "system")) return null;
    const table = messageKind === "rental_item_swap" ? "rental_item_swaps"
      : messageKind === "active_exchange_estimate" ? "active_exchange_proposals"
      : messageKind === "late_extension_offer" ? "booking_change_requests" : "rental_credit_offers";
    const reference = messageKind === "rental_item_swap" ? message.meta.swapId
      : messageKind === "active_exchange_estimate" ? message.meta.exchangeId
      : messageKind === "late_extension_offer" ? message.meta.requestId : message.meta.offerId;
    const id = typeof reference === "string" ? ctx.db.normalizeId(table, reference) : null;
    const offer = id ? await ctx.db.get(id) : null;
    if (!offer || offer.bookingId !== n.bookingId || offer.accountId !== n.accountId ||
        !Number.isSafeInteger(offer.expiresAt) || offer.expiresAt! <= now) return null;
    if (messageKind === "rental_item_swap") {
      if (!("oldListingId" in offer) || !await itemSwapOfferIsCurrent(ctx, booking, offer)) return null;
    } else if (messageKind === "active_exchange_estimate") {
      if (!("replacementLineInstanceId" in offer) ||
          await activeExchangeEstimateFreshUntil(ctx, offer, now) === undefined) return null;
    } else if (messageKind === "late_extension_offer") {
      if (!("adminLateTerms" in offer) ||
          !await lateExtensionOfferIsCurrent(ctx, booking, offer, message.meta.fingerprint)) return null;
    } else {
      if (offer.status !== "offered" || process.env.CUSTOMER_BOOKING_ACTIONS !== "true") return null;
      try { assertCreditOffer(offer, booking); } catch { return null; }
      const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(101);
      if (refunds.length > 100 || refunds.some(rentalRefundBlocksNewOperation)) return null;
    }
  }
  const requestNotice = message?.sender === "system" ? renterRequestDecisionNotice(message.meta) : null;
  const requestId = requestNotice && typeof message?.meta?.changeRequestId === "string"
    ? ctx.db.normalizeId("rental_change_requests", message.meta.changeRequestId) : null;
  const requestDecision = requestId ? await ctx.db.get(requestId) : null;
  const staleRequestDecision = (requestNotice || n.notice?.startsWith("rental_request_")) &&
    (!requestNotice || !requestDecision || requestDecision.accountId !== n.accountId ||
      requestDecision.bookingId !== n.bookingId || requestDecision.decisionMessageId !== message?._id ||
      requestDecision.kind !== message?.meta?.requestKind ||
      (requestNotice === "rental_request_approved" && requestDecision.kind === "cancel" && booking?.status === "cancelled") ||
      (requestNotice === "rental_request_approved" && ["dates", "handover"].includes(requestDecision.kind) &&
        requestDecision.execution?.status === "applied") ||
      requestDecision.status !== (requestNotice === "rental_request_approved" ? "approved" : "declined") ||
      (n.notice !== undefined && n.notice !== "rental_update" && n.notice !== requestNotice));
  if (n.notice === "review_invitation" || messageKind === "review_invitation") {
    if (!booking || booking.returnDecision?.sendReviewRequest === false || customerReviewGate(booking) ||
        !await rentalVerificationSourceAllowed(ctx, booking) || !message || message.sender !== "system" || messageKind !== "review_invitation" ||
        (await findReviewInvitationMessage(ctx, booking))?._id !== message._id) return null;
    if (await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", booking._id)).first()) return null;
    if (customerReviewGate(await reviewContext(ctx, booking))) return null;
  }
  const invalidMessage=!!n?.messageId&&(!message||message.accountId!==n.accountId||message.bookingId!==n.bookingId||message.at!==n.messageAt||message.sender==="renter");
  const verificationNotice=["verification_approved","verification_review","verification_action","verification_declined","verification_progress"].includes(n?.notice ?? "");
  const deliveryStage = n.notice === "delivery_quote" || n.notice === "delivery_confirmed" || n.notice === "delivery_quote_declined" ? n.notice : null;
  const paymentLink = (n.notice === undefined || n.notice === "payment_link" || n.notice === "delivery_payment") &&
    message?.sender === "system" && message.meta?.kind === "paylink"
    ? await deliveryQuoteForPaymentMessage(ctx, message) : null;
  const deliveryPayment = n.notice === "delivery_payment" || paymentLink?.delivery === true;
  const additionReference = message?.meta?.additionId;
  const additionQuote = messageKind === "equipment_enquiry_quote";
  const additionPayment = !deliveryPayment && messageKind === "paylink" && additionReference !== undefined;
  const additionApplied = messageKind === "equipment_addition_applied";
  const additionNotice = additionQuote ? "equipment_quote_ready"
    : additionPayment ? "equipment_payment_ready" : additionApplied ? "equipment_added" : null;
  const additionId = additionNotice && typeof additionReference === "string" ? ctx.db.normalizeId("rental_additions", additionReference) : null;
  if (additionApplied || n.notice === "equipment_added") {
    const addition = additionId ? await ctx.db.get(additionId) : null;
    if (!additionApplied || message?.sender !== "system" || !booking || !addition || addition.bookingId !== booking._id ||
        (addition.customerAccountId && addition.customerAccountId !== n.accountId) || addition.status !== "applied" ||
        addition.draftReplacement || addition.withdrawalRequestedAt || addition.recoveryNeedsReview ||
        !["confirmed", "active"].includes(booking.status) || booking.cancellationDecision || booking.returnDecision || booking.returnedAt ||
        typeof message.meta.lineInstanceId !== "string" || !message.meta.lineInstanceId ||
        !booking.lineItems.some(line => line.lineInstanceId === message.meta.lineInstanceId &&
          line.listingId === addition.listingId && line.qty === addition.qty && line.start === addition.start && line.end === addition.end)) return null;
  }
  if (additionQuote || n.notice === "equipment_quote_ready") {
    const addition = additionId ? await ctx.db.get(additionId) : null;
    const enquiry = addition?.enquiryMessageId ? await ctx.db.get(addition.enquiryMessageId) : null;
    if (!additionQuote || message?.sender !== "system" || !booking || !addition || addition.bookingId !== booking._id ||
        booking.activeAdditionId !== addition._id || enquiry?.sender !== "renter" || enquiry.accountId !== n.accountId ||
        enquiry.bookingId !== booking._id || enquiry.meta?.kind !== "equipment_addition_enquiry" ||
        !["prepared", "awaiting_acceptance", "awaiting_payment"].includes(addition.status) || addition.withdrawalRequestedAt ||
        addition.recoveryNeedsReview || addition.quoteAcceptance || addition.paymentIntentId || addition.sessionId ||
        !Number.isSafeInteger(addition.createdAt) || addition.createdAt + 23 * 3600000 <= now ||
        !await equipmentEnquiryCanQuote(ctx, booking, addition.start)) return null;
  }
  if (additionPayment || n.notice === "equipment_payment_ready") {
    const addition = additionId && await ctx.db.get(additionId);
    if (!additionPayment || !booking || message?.sender !== "system" || !addition || addition.bookingId !== booking._id ||
        booking.activeAdditionId !== addition._id || booking.cancellationDecision || booking.returnDecision ||
        (addition.customerAccountId && addition.customerAccountId !== n.accountId) ||
        addition.status !== "awaiting_payment" || addition.withdrawalRequestedAt || addition.recoveryNeedsReview ||
        addition.paymentIntentId || !addition.sessionId || !addition.paymentUrl ||
        approvedStripeCheckoutUrl(message.meta.url, addition.sessionId) !== addition.paymentUrl ||
        !Number.isSafeInteger(addition.createdAt) || addition.createdAt + 24 * 3600000 <= now) return null;
    if (addition.draftReplacement && booking.status === "pending_payment") {
      if (booking.stripeCheckoutSessionId !== addition.sessionId) return null;
    } else if (!await renterRentalActionReadyWithSource(ctx, booking) ||
        (verificationValidUntil(booking) ?? 0) <= now || !equipmentEnquiryPickupCovered(booking, addition.start)) return null;
  }
  const deliveryMetaKind = deliveryStage === "delivery_confirmed" ? "delivery_paid" : deliveryStage;
  const rawDeliveryQuoteId = deliveryStage && message?.sender === "system" && message.meta?.kind === deliveryMetaKind
    ? deliveryStage === "delivery_quote" ? message.meta.quoteId : message.meta.deliveryQuoteId : null;
  const deliveryQuoteId = typeof rawDeliveryQuoteId === "string" ? ctx.db.normalizeId("rental_delivery_quotes", rawDeliveryQuoteId) : null;
  const deliveryQuote = deliveryPayment ? paymentLink?.quote : deliveryQuoteId ? await ctx.db.get(deliveryQuoteId) : null;
  const staleDeliveryQuote = (deliveryStage || deliveryPayment) &&
    (!booking || !["confirmed", "active"].includes(booking.status) || booking.cancellationDecision ||
      booking.returnDecision || booking.returnedAt || !deliveryQuote ||
      deliveryQuote.accountId !== n.accountId || deliveryQuote.bookingId !== n.bookingId ||
      (deliveryStage === "delivery_quote" && (deliveryQuote.status !== "awaiting_acceptance" || !Number.isFinite(deliveryQuote.expiresAt) ||
        deliveryQuote.expiresAt <= now || !await assertQuoteStillCurrent(ctx, booking, deliveryQuote).then(() => true, () => false))) ||
      (deliveryStage === "delivery_confirmed" && (booking.fulfilment !== "delivery" || booking.deliveryQuoteId !== deliveryQuote._id ||
        !await confirmedDeliverySettlementReceipt(ctx, deliveryQuote))) ||
      (deliveryStage === "delivery_quote_declined" && deliveryQuote.status !== "declined") ||
      (deliveryPayment && (!paymentLink?.delivery || deliveryQuote.paymentMessageId !== message?._id ||
        !activeDeliveryPaymentUrl(booking, deliveryQuote, deliveryQuote.checkoutSessionId, message?.meta?.url, now) ||
        !rentalDeliveryFingerprintMatches(booking, deliveryQuote.bookingFingerprint, deliveryQuote.deliveryLegs) ||
        !await renterRentalActionReadyWithSource(ctx, booking))));
  const extensionConfirmed = messageKind === "extension_confirmed";
  const extensionNotice = extensionConfirmed || n.notice === "extension_confirmed" || n.notice === "extension_payment";
  const extensionId=extensionNotice&&typeof message?.meta?.requestId==="string"?ctx.db.normalizeId("booking_change_requests",message.meta.requestId):null;
  const extension=extensionId?await ctx.db.get(extensionId):null;
  const staleExtensionPayment = n.notice === "extension_payment" &&
    (!message || !booking || !await currentExtensionPaymentMessage(ctx, message, booking, now));
  if (extensionConfirmed || n.notice === "extension_confirmed") {
    if (!extensionConfirmed || message?.sender !== "system" || !booking || !extension || extension.type !== "extend" ||
        extension.accountId !== n.accountId || extension.bookingId !== booking._id || extension.status !== "applied" ||
        extension.ownershipInvalidatedAt || extension.refundId ||
        extension.settlementKind === "stripe" && !await confirmedPaidExtensionReceipt(ctx, booking, extension) || !Number.isSafeInteger(extension.settledAt) ||
        extension.settledAt! <= 0 || extension.settledAt! > now || message.meta.settledAt !== extension.settledAt ||
        !["confirmed", "active"].includes(booking.status) || booking.cancellationDecision || booking.returnDecision || booking.returnedAt ||
        !extension.quoteItems?.length || extension.quoteItems.some(item => {
          const line = booking.lineItems[item.lineIndex];
          return !line || line.listingId !== item.listingId || line.qty !== item.qty || line.end !== item.end ||
            (line.returnTime === undefined ? booking.returnTime : line.returnTime) !== extension.approvedReturnTime;
        })) return null;
  }
  const priceProposalNotice = n.notice === "rental_price" ||
    (n.notice === undefined || n.notice === "rental_update") && message?.sender === "system" &&
      renterPushNotice(message.sender, n.bookingId, message.meta) === "rental_price";
  if (priceProposalNotice) {
    const rawId = message?.meta?.priceAdjustmentId;
    const proposalId = message?.sender === "system" && typeof rawId === "string" &&
      renterPushNotice(message.sender, n.bookingId, message.meta) === "rental_price"
      ? ctx.db.normalizeId("rental_price_adjustments", rawId) : null;
    const proposal = proposalId ? await ctx.db.get(proposalId) : null;
    if (!proposal || !booking || proposal.accountId !== n.accountId || proposal.bookingId !== n.bookingId ||
        booking.activePriceAdjustmentId !== proposalId || proposal.status !== "awaiting_acceptance" || proposal.acceptedAt != null ||
        !Number.isSafeInteger(proposal.expiresAt) || proposal.expiresAt <= now ||
        !await assertCurrentRentalPriceProposal(ctx, proposal).then(() => true, () => false)) return null;
  }
  const pickupIssue = booking?.idVerifyStatus === "verified" && ["pending_verification", "confirmed"].includes(booking.status)
    ? verificationPickupIssue(booking, now) : null;
  const staleVerification = verificationNotice && (!booking || !verificationBookingOpen(booking.status) ||
    verificationNoticeBlocked(booking) || verificationWindowClosed(booking, now) || booking.diditProviderPendingRevision != null ||
    message?.sender !== "system" || message.meta?.kind !== "verification_update" ||
    renterSafeMessage(message, booking, false)?.verificationSuperseded ||
    renterPushNotice("system", n.bookingId, { kind: "verification_update", status: booking.idVerifyStatus, pickupIssue }) !== n.notice ||
    booking.idVerifyStatus === "verified" && !await rentalVerificationSourceAllowed(ctx, booking));
  const bookingConfirmationNotice = messageKind === "booking_confirmation" && message?.sender === "system"
    ? renterPushNotice("system", n.bookingId, message.meta) : null;
  if (messageKind === "booking_confirmation" || n.notice === "booking_confirmed" || n.notice === "rental_on_hire") {
    if (!bookingConfirmationNotice || !message || !booking || booking.chatConfirmationMessageId !== message._id ||
        message.meta.bookingId !== booking._id || booking.cancellationDecision || booking.returnDecision || booking.returnedAt ||
        (n.notice !== undefined && n.notice !== "rental_update" && n.notice !== bookingConfirmationNotice) ||
        verificationNoticeBlocked(booking) || !await renterRentalActionReadyWithSource(ctx, booking) ||
        renterSafeMessage(message, booking, true)?.confirmationSuperseded) return null;
  }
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
      if(!changedReminder&&expectedKind!=="halfway"){
        if(!booking||!timedReminderMatchesHandover(expectedKind,message,booking))return null;
        const current=await reminderContext(ctx,row);
        changedReminder=!current||current.account._id!==n!.accountId||JSON.stringify(current.event.lines.slice().sort())!==JSON.stringify(message.meta.reminderLines.slice().sort());
      }
    }
  }
  const invalidReminderTime=rentalReminder&&n?.reminderDueAt!=null&&(!Number.isSafeInteger(n.reminderDueAt)||n.reminderDueAt>n.createdAt||message?.sender!=="system"||message.meta?.kind!=="rental_chat_reminder"||message.meta?.reminderDueAt!==n.reminderDueAt);
  const lateReminderDeadline=timedReminder&&reminderRow?.state==="sent"&&reminderRow.messageId===message?._id&&Number.isSafeInteger(reminderRow.lateReadyAt)?reminderDeadline(reminderRow):null;
  const staleReminder=rentalReminder&&(lateReminderDeadline!=null?now>lateReminderDeadline||now>=reminderRow.dueAt+3600000:now-(n?.reminderDueAt??n!.createdAt)>RENTAL_CHAT_REMINDER_GRACE_MS);
  const alreadyRead=thread?.renterReadAt!=null&&(thread.renterReadAt>n!.messageAt||thread.renterReadAt===n!.messageAt&&(!message||thread.renterReadCreationTime==null||message._creationTime<=thread.renterReadCreationTime));
  if (invalidMessage || staleRequestDecision || staleVerification || staleDeliveryQuote || staleExtensionPayment ||
      invalidReminderTime || staleReminder || closedReminder || changedReminder || alreadyRead) return null;
  return {
    subscription: s,
    notification: requestNotice ? { ...n, notice: requestNotice }
      : deliveryPayment ? { ...n, notice: "delivery_payment" as const }
      : swapConfirmed ? { ...n, notice: "kit_change_confirmed" as const }
      : extensionConfirmed ? { ...n, notice: "extension_confirmed" as const }
      : bookingConfirmationNotice ? { ...n, notice: bookingConfirmationNotice }
      : dateUpdate ? { ...n, notice: "rental_dates_updated" as const }
      : additionNotice ? { ...n, notice: additionNotice }
      : handoverUpdated ? { ...n, notice: handoverNotice }
      : cancellation ? { ...n, notice: "rental_cancelled" as const }
      : messageKind === "security_refund_failed" ? { ...n, notice: "security_refund_failed" as const }
      : refundNotice ? { ...n, notice: refundNotice }
      : priceProposalNotice ? { ...n, notice: "rental_price" as const }
      : gafferExtensionNotice ? { ...n, notice: gafferExtensionNotice }
      : checkoutKit ? { ...n, notice: "checkout_kit" as const } : n,
    requestDecisionId: requestDecision?._id ?? cancellationRequestId ?? dateUpdateRequestId ?? handoverRequestId,
    deliveryQuoteId: deliveryQuote?._id ?? null,
    refundId,
    additionId,
    extensionId,
    swapId,
    timedReminderKey: timedReminder ? reminderRow?.key : undefined,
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

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { cashDepositSettlementConfirmed } from "../../shared/depositRefundStatus";
import { hasCashDepositPolicy } from "../../shared/rentalSecurity";
import { oneWayCollectionRequestEligible } from "../../shared/collectionQuoteEligibility";
import { gafferBookingLineItemsHaveOrderedDates, gafferBookingLineItemsHaveValidQuantities } from "../../shared/gafferBookingContext";
import { availableRenterRequestActions } from "../../shared/renterChatAction";
import { rentalPaymentSources } from "./rentalPaymentSources";
import { hasBlockingRentalOperation as rentalOperationBlocked } from "./rentalOperationFence";
import { activeReturnTimeRequestReady, renterRentalActionReadyWithSource } from "./renterRentalActionGate";
import { paidPendingVerificationDateRequestAllowed } from "../../shared/renterRentalActionGate";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeBookingChangeRequests } from "./rentalRequestStatus";
import { bookingCancelKindOrNull } from "../../src/lib/cancellationPolicy";
import { handoverReceiptTotals } from "../../shared/handoverReceipts";
import { publicItemSelectionKey } from "./rentalRequestItems";
import { belongsToRentalAccount } from "./rentalAccount";
import { unpaidCheckoutCancellationAvailable } from "./unpaidCheckoutCancellation";

export function rentalDeliveryRequestRouteAvailable(booking: Doc<"bookings">, legs: "one_way" | "round_trip" | "collection_only" | undefined) {
  if (legs === "collection_only") return oneWayCollectionRequestEligible(booking, process.env.RENTAL_COLLECTION_REQUEST_ENABLED === "true");
  return (legs === "one_way" || legs === "round_trip") &&
    booking.status === "confirmed" && booking.fulfilment === "pickup" && !booking.deliveryLegs;
}

const validPaymentTime = (time: unknown, now = Date.now()) => typeof time === "number" && Number.isSafeInteger(time) && time > 0 && time <= now;
export async function paidPendingDiditCancellationReady(ctx: QueryCtx, booking: any): Promise<boolean> {
  if (booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
      !validPaymentTime(booking.checkoutPaidAt) || !booking.stripeCheckoutSessionId) return false;
  const reservations = await ctx.db.query("reservations")
    .withIndex("by_booking", query => query.eq("bookingId", booking._id)).take(501);
  return reservations.length <= 500 && reservations.every(reservation => reservation.source === "site");
}
export async function completedCleanReturnForRefund(ctx: any, booking: any) {
  const statement = booking?.returnStatement, decision = booking?.returnDecision;
  if (booking?.status !== "returned" || !validPaymentTime(booking.returnedAt) || !validPaymentTime(statement?.issuedAt) || !decision || !validPaymentTime(decision.actualReturnedAt) || booking.returnedAt !== decision.actualReturnedAt || booking.actualReturnedAt !== decision.actualReturnedAt || statement.actualReturnedAt !== decision.actualReturnedAt || decision.damageKept !== 0 || decision.chargeLate !== false || (booking.depositHoldAmount ?? 0) !== 0 || booking.lateFeeAmount !== 0 || !["none", "waived"].includes(booking.lateFeeStatus) || (statement.holdAmount ?? 0) !== 0 || statement.damageTotal !== 0 || statement.damageFromHold !== 0 || (statement.damageAssessed ?? 0) !== 0 || statement.lateAssessed !== 0 || statement.rentalRefunded !== 0) return false;
  const deposit = booking.depositAmount;
  if (deposit === 0) {
    if (statement.securityPaid !== 0 || statement.securityRefunded !== 0) return false;
  } else if (!hasCashDepositPolicy(booking.securityPolicyVersion) || !cashDepositSettlementConfirmed(booking) || (decision.depositKept ?? 0) !== 0 || booking.depositKept !== 0 || booking.depositRefundAmount !== deposit || statement.securityPaid !== deposit || statement.securityRefunded !== deposit || statement.securityRefundedConfirmed !== deposit || statement.depositRefundState !== "succeeded") return false;
  const [refunds, charges] = await Promise.all([
    ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(1),
    ctx.db.query("rental_security_charges").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(1),
  ]);
  return refunds.length === 0 && charges.length === 0;
}
export const paidRefundReviewReady = async (ctx: any, booking: any, cleanReturn?: boolean) => {
  if (!(["confirmed", "active"].includes(booking.status) || (cleanReturn ?? await completedCleanReturnForRefund(ctx, booking))) || !validPaymentTime(booking.paidConfirmedAt)) return false;
  if (typeof booking.stripePaymentIntentId === "string" && booking.stripePaymentIntentId.length > 0) return true;
  return (await rentalPaymentSources(ctx, booking)).some(source => typeof source.paymentIntentId === "string" && source.paymentIntentId.length > 0 && Number.isSafeInteger(source.maxPaidPence) && source.maxPaidPence! > 0);
};
export async function bookingRequestHistory(ctx: QueryCtx, bookingId: Id<"bookings">) {
  const [renterRows, extensionRows] = await Promise.all([
    ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1),
    ctx.db.query("booking_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1),
  ]);
  return { renterRows, extensionRows };
}
export async function bookingRequestSummary(ctx: QueryCtx, bookingId: Id<"bookings">, ignoreId?: string) {
  const { renterRows, extensionRows } = await bookingRequestHistory(ctx, bookingId);
  return summarizeBookingChangeRequests(renterRows, extensionRows, ignoreId);
}
export const hasBlockingRentalOperation = (booking: any, cleanReturn = false) => rentalOperationBlocked(booking, {allowReturned: cleanReturn});

export async function activeReplacementLineIndexes(ctx: QueryCtx, booking: Doc<"bookings">) {
  if (!booking.accountId || booking.status !== "active" || !booking.pickedUpAt || hasBlockingRentalOperation(booking)) return [];
  const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(501);
  if (!receipts.length || receipts.length > 500) return [];
  try {
    const totals = handoverReceiptTotals(booking.lineItems, receipts, booking);
    return booking.lineItems.flatMap((line, index) =>
      line.lineInstanceId && totals[line.lineInstanceId] === line.qty ? [index] : []);
  } catch {
    return [];
  }
}

export async function currentActiveReplacementEnquiry(ctx: QueryCtx, booking: Doc<"bookings">, message: Doc<"messages">) {
  const enquiry = message.meta;
  if (!booking.accountId || message.bookingId !== booking._id || message.accountId !== booking.accountId ||
      message.sender !== "renter" || !message.clientRequestId?.startsWith("active-replacement:") ||
      enquiry?.kind !== "active_replacement_enquiry" || enquiry.replacementOpenLineKey !== enquiry.selectionKey ||
      enquiry.resolution || !Number.isSafeInteger(enquiry.lineIndex) ||
      typeof enquiry.detail !== "string" || !await renterRentalActionReadyWithSource(ctx, booking)) return null;
  const account = await ctx.db.get(booking.accountId);
  if (!account || account.blockedAt != null || !belongsToRentalAccount(booking, account)) return null;
  const indexes = await activeReplacementLineIndexes(ctx, booking);
  const matching = await Promise.all(indexes.map(async index =>
    await publicItemSelectionKey(booking.lineItems[index]) === enquiry.selectionKey ? index : null));
  const currentIndexes = matching.filter(index => index !== null);
  const detail: string = enquiry.detail;
  return currentIndexes.length === 1 ? { lineIndex: currentIndexes[0], detail } : null;
}

export async function rentalRequestCapabilities(ctx: any, booking: any) {
  const requestSummary = await bookingRequestSummary(ctx, booking._id);
  const actionReady = await renterRentalActionReadyWithSource(ctx, booking);
  const cleanReturn = await completedCleanReturnForRefund(ctx, booking);
  const canRequestPaidPendingCancellation = await paidPendingDiditCancellationReady(ctx, booking);
  const canRequestCancellation = (booking.status === "confirmed" || canRequestPaidPendingCancellation)
    && bookingCancelKindOrNull(booking, Date.now()) !== null;
  return {
    status: booking.status as string,
    actionReady,
    canRequestCancellation,
    canRequestActiveReturnTime: activeReturnTimeRequestReady(booking),
    activeReplacementLineIndexes: actionReady ? await activeReplacementLineIndexes(ctx, booking) : [],
    canRequestKitChange: booking.status === "confirmed" && actionReady,
    canRequestDelivery: actionReady && rentalDeliveryRequestRouteAvailable(booking, "one_way"),
    canRequestCollection: actionReady && rentalDeliveryRequestRouteAvailable(booking, "collection_only"),
    canRequestPaidPendingCancellation,
    canRequestPendingDateChange: paidPendingVerificationDateRequestAllowed(booking),
    canCancelUnpaidCheckout: await unpaidCheckoutCancellationAvailable(ctx, booking),
    canRequestRefund: await paidRefundReviewReady(ctx, booking, cleanReturn),
    direct: booking.siteOnly === true || canRequestPaidPendingCancellation,
    locked: hasBlockingRentalOperation(booking, cleanReturn) || requestSummary.any || !requestSummary.ready,
  };
}

export async function availableRentalRequestCards(ctx: any, booking: any) {
  const capabilities = await rentalRequestCapabilities(ctx, booking);
  const actions = availableRenterRequestActions(capabilities);
  if (!capabilities.locked && capabilities.actionReady &&
      gafferBookingLineItemsHaveOrderedDates(booking.lineItems) && gafferBookingLineItemsHaveValidQuantities(booking.lineItems)) {
    actions.push({ kind: "extension" });
  }
  return actions;
}

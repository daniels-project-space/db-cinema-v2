import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { cashDepositSettlementConfirmed } from "../../shared/depositRefundStatus";
import { hasCashDepositPolicy } from "../../shared/rentalSecurity";
import { oneWayCollectionRequestEligible } from "../../shared/collectionQuoteEligibility";
import { gafferBookingLineItemsHaveOrderedDates, gafferBookingLineItemsHaveValidQuantities } from "../../shared/gafferBookingContext";
import { availableRenterRequestActions } from "../../shared/renterChatAction";
import { rentalPaymentSources } from "./rentalPaymentSources";
import { hasBlockingRentalOperation as rentalOperationBlocked } from "./rentalOperationFence";
import { activeReturnTimeRequestReady, renterRentalActionReadyWithSource } from "./renterRentalActionGate";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeBookingChangeRequests } from "./rentalRequestStatus";

const validPaymentTime = (time: unknown, now = Date.now()) => typeof time === "number" && Number.isSafeInteger(time) && time > 0 && time <= now;
export const paidPendingDiditCancellationReady = (booking: any) => booking.status === "pending_verification" && booking.siteOnly === true && booking.verificationProvider === "didit" && validPaymentTime(booking.checkoutPaidAt);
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

export async function rentalRequestCapabilities(ctx: any, booking: any) {
  const requestSummary = await bookingRequestSummary(ctx, booking._id);
  const actionReady = await renterRentalActionReadyWithSource(ctx, booking);
  const cleanReturn = await completedCleanReturnForRefund(ctx, booking);
  return {
    status: booking.status as string,
    actionReady,
    canRequestActiveReturnTime: activeReturnTimeRequestReady(booking),
    canRequestKitChange: booking.status === "confirmed" && actionReady,
    canRequestDelivery: booking.status === "confirmed" && booking.fulfilment === "pickup" && !booking.deliveryLegs && actionReady,
    canRequestCollection: actionReady && oneWayCollectionRequestEligible(booking, process.env.RENTAL_COLLECTION_REQUEST_ENABLED === "true"),
    canRequestPaidPendingCancellation: paidPendingDiditCancellationReady(booking),
    canRequestRefund: await paidRefundReviewReady(ctx, booking, cleanReturn),
    direct: booking.siteOnly === true,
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

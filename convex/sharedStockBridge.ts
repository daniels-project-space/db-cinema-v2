import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { checkoutStockAuthorityAvailable, isCheckoutStockRequest, swapAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { sendSharedStockRequest, type StockRequest } from "./lib/sharedStockTransport";

const request = v.union(
  v.object({ operation: v.literal("checkActiveSplit"), args: v.object({ requestId:v.string(), fingerprint:v.string() }) }),
  v.object({ operation: v.literal("convertActiveSplit"), args: v.object({ requestId:v.string(), fingerprint:v.string(), bookingRevision:v.number() }) }),
  v.object({ operation: v.literal("fenceActiveSplitCompensation"), args: v.object({ requestId:v.string(), fingerprint:v.string(), paymentAttemptId:v.string() }) }),
  v.object({ operation: v.literal("readActiveSplitHandover"), args: v.object({ requestId:v.string(), fingerprint:v.string() }) }),
  v.object({ operation: v.literal("findActiveSplitEvidence"), args: v.object({ bookingId:v.string(), bookingRevision:v.number(), exchangeAt:v.number(), oldItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})), newItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})) }) }),
  v.object({ operation: v.literal("acquireActiveSplit"), args: v.object({ requestId:v.string(), bookingId:v.string(), bookingRevision:v.number(), exchangeAt:v.number(), oldItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})), newItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})), attestationIds:v.array(v.string()) }) }),
  v.object({ operation: v.literal("prepareRecoveryRelease"), args: v.object({ bookingId: v.string(), bookingRevision: v.number(), warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), basisFingerprint: v.optional(v.string()), receiptVersion: v.optional(v.literal(2)), priorBookingRevision: v.optional(v.number()), priorEvidenceFingerprint: v.optional(v.string()), managerEpoch: v.number(), siteGeneration: v.number(), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) }),
  v.object({ operation: v.literal("ackRecoveryReservation"), args: v.object({ bookingId: v.string(), bookingRevision: v.number(), warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), basisFingerprint: v.string(), managerEpoch: v.number(), siteGeneration: v.number(), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) }),
  ...(["stageRecoveryFirstImport", "reserveRecoveryFirstImport"] as const).map(operation => v.object({ operation: v.literal(operation), args: v.object({ bookingId: v.string(), bookingRevision: v.number(), warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), basisFingerprint: v.string(), managerEpoch: v.number(), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) })),
  v.object({ operation: v.literal("checkRecoveryFenceSet"), args: v.object({ epoch: v.number(), fences: v.array(v.object({ bookingId: v.string(), revision: v.number(), fingerprint: v.string() })) }) }),
  v.object({ operation: v.literal("acquire"), args: v.object({ requestId: v.string(), bookingId: v.optional(v.string()), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) }),
  v.object({ operation: v.literal("acquireZero"), args: v.object({ requestId:v.string(),bookingId:v.string(),oldItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),newItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})) }) }),
  v.object({ operation:v.literal("reserveBooking"),args:v.object({requestId:v.string(),bookingId:v.string(),bookingRevision:v.number(),items:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()}))}) }),
  v.object({ operation:v.literal("bindBookingReservation"),args:v.object({requestId:v.string(),fingerprint:v.string(),sessionId:v.string()}) }),
  v.object({ operation:v.literal("releaseBookingReservation"),args:v.object({requestId:v.string(),fingerprint:v.string(),sessionId:v.string(),sessionStatus:v.literal("expired"),paymentStatus:v.literal("unpaid")}) }),
  v.object({ operation:v.literal("acquirePaidBooking"),args:v.object({requestId:v.string(),bookingId:v.string(),bookingRevision:v.number(),checkoutSessionId:v.optional(v.string()),verificationState:v.literal("pending"),paymentEvidence:v.union(v.object({status:v.literal("succeeded"),paymentIntentId:v.string(),paidAt:v.number()}),v.object({status:v.literal("no_payment_required"),checkoutSessionId:v.string(),paidAt:v.number()})),items:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()}))}) }),
  v.object({ operation:v.literal("releaseBooking"),args:v.object({bookingId:v.string(),bookingRevision:v.number(),eventId:v.string(),receiptVersion:v.optional(v.literal(2)),reason:v.union(v.literal("booking_cancelled"),v.literal("booking_returned"))}) }),
  v.object({ operation: v.literal("inspectNoHandoverAllocation"), args: v.object({ bookingId: v.string(), bookingRevision: v.number(), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) }),
  v.object({ operation: v.literal("releaseNoHandoverAllocation"), args: v.object({ bookingId: v.string(), bookingRevision: v.number(), closureId: v.string(), mirrorId: v.string(), items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })) }) }),
  v.object({ operation: v.literal("beginExecution"), args: v.object({ id: v.string(), fingerprint: v.string(), executionKey: v.string() }) }),
  v.object({ operation: v.literal("checkExecution"), args: v.object({ id: v.string(), fingerprint: v.string(), executionKey: v.string() }) }),
  v.object({ operation: v.literal("checkConversion"), args: v.object({ id: v.string(), fingerprint: v.string(), executionKey: v.string(), receipt: v.any() }) }),
  v.object({ operation: v.literal("releaseCompensated"), args: v.object({ id: v.string(), fingerprint: v.string(), executionKey: v.string(), evidence: v.object({ swapId:v.string(),bookingId:v.string(),bookingRevision:v.number(),paymentIntentId:v.string(),refundId:v.string(),refundStatus:v.literal("succeeded"),amountPence:v.number(),refundAttemptedAt:v.number(),windows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})) }) }) }),
  v.object({ operation: v.literal("checkCompensatedRelease"), args: v.object({ id: v.string(), fingerprint: v.string(), executionKey: v.string(), evidence: v.object({ swapId:v.string(),bookingId:v.string(),bookingRevision:v.number(),paymentIntentId:v.string(),refundId:v.string(),refundStatus:v.literal("succeeded"),amountPence:v.number(),refundAttemptedAt:v.number(),windows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})) }) }) }),
  v.object({ operation: v.literal("releasePrepared"), args: v.object({ id: v.string(), fingerprint: v.string(), reason: v.union(v.literal("withdrawn_before_execution"), v.literal("renter_declined_before_execution"), v.literal("abandoned_before_execution")) }) }),
);

export const send = internalAction({
  args: { request },
  handler: async (_ctx, args) => {
    const request = args.request as StockRequest;
    const enabled = isCheckoutStockRequest(request) ? checkoutStockAuthorityAvailable() : swapAuthorityAvailable();
    return sendSharedStockRequest(request, {
      enabled,
      managerUrl: process.env.RMV2_WEBHOOK_URL,
      secret: process.env.SHARED_STOCK_WEBSITE_SECRET,
    });
  },
});

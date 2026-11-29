import { rentalPaymentSources } from "./rentalPaymentSources";
import { accountForRental } from "./rentalAccount";
import { rentalVerificationSourceAllowed } from "./renterRentalActionGate";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";

const OPEN_EXTENSION_STATUSES = ["pending", "approved", "awaiting_payment", "refund_pending"] as const;

export async function reviewContext(ctx: any, booking: any) {
  const account = await accountForRental(ctx, booking);
  const verificationSourceAllowed = SOURCE_LEVEL_FENCE_READY ? await rentalVerificationSourceAllowed(ctx, booking) : undefined;
  const source = SOURCE_LEVEL_FENCE_READY && booking.verificationReusedFrom ? await ctx.db.get(booking.verificationReusedFrom) : null;
  const additions = await ctx.db.query("rental_additions")
    .withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).collect();
  const rentalRefunds = await ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).collect();
  const extensionRequests = await Promise.all(OPEN_EXTENSION_STATUSES.map(status => ctx.db.query("booking_change_requests")
    .withIndex("by_booking_type_status", (q: any) => q.eq("bookingId", booking._id).eq("type", "extend").eq("status", status)).first()));
  const hasOpenExtensionRequest = extensionRequests.some(Boolean);
  const rentalRefundIds = rentalRefunds.flatMap((job: any) => job.parts
    ? job.parts.filter((part: any) => part.status === "succeeded").map((part: any) => part.stripeRefundId)
    : job.status === "succeeded" && job.stripeRefundId ? [job.stripeRefundId] : []);
  return { ...booking, accountRestricted: account?.blockedAt != null, hasOpenExtensionRequest,
    ...(SOURCE_LEVEL_FENCE_READY ? {verificationSourceAllowed,verificationSourceEvidence:source ? [source._id,source.accountId,source.diditSessionId,source.idVerifiedAt,source.idVerifyStatus,source.verificationChecks,source.diditProviderPendingRevision,source.verificationReuseBlockedSessionId,booking.verificationReusedSourceSessionId,source.diditLaterHandoverSourceId] : null} : {}),
    paymentSources: await rentalPaymentSources(ctx, booking), rentalRefundIds,
    unappliedSecurityPayments: additions.filter((r: any) => r.paymentIntentId &&
      !["applied", "applied_draft"].includes(r.status) &&
      (r.securityCharge > 0 || r.draftReplacement && (r.baseSecurity ?? 0) > 0))
      .map((r: any) => r.paymentIntentId),
  };
}

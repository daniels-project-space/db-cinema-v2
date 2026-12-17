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
  const [damageCases,securityClaims]=await Promise.all([
    ctx.db.query("rental_damage_cases").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).take(101),
    ctx.db.query("rental_security_charges").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).take(101),
  ]);
  const hasOpenReturnCase=damageCases.length>100||damageCases.some((row:any)=>row.status!=="closed");
  const hasCollectedReturnClaim=securityClaims.some((row:any)=>(row.paidPence??0)>(row.refundedPence??0)||row.excessInvoiceStatus==="paid");
  const hasUnsettledReturnClaim=securityClaims.length>100||securityClaims.some((row:any)=>
    row.disputedAt&&!row.disputeResolvedAt||
    row.excessInvoiceStatus&&!["paid","blocked"].includes(row.excessInvoiceStatus)||
    !["paid","failed","canceled","cancelled","waived","voided"].includes(row.state));
  const extensionRequests = await Promise.all(OPEN_EXTENSION_STATUSES.map(status => ctx.db.query("booking_change_requests")
    .withIndex("by_booking_type_status", (q: any) => q.eq("bookingId", booking._id).eq("type", "extend").eq("status", status)).first()));
  const hasOpenExtensionRequest = extensionRequests.some(Boolean);
  const hasUnsettledRentalRefund = rentalRefunds.some((job: any) =>
    job.status !== "succeeded" || job.refundStatusConflict === true || !!job.refundAmbiguity ||
    (job.parts ?? []).some((part: any) => part.status !== "succeeded" || !part.stripeRefundId));
  const rentalRefundIds = [...new Set<string>(rentalRefunds.flatMap((job: any) => [
    ...(job.stripeRefundId ? [job.stripeRefundId] : []),
    ...(job.parts ?? []).map((part: any) => part.stripeRefundId).filter(Boolean),
    ...(job.refundReceipts ?? []).map((receipt: any) => receipt.stripeRefundId).filter(Boolean),
  ]))];
  const reviewRecipient = {
    accountId: account?._id ?? null,
    email: (account?.email ?? (booking.accountId ? null : booking.guestEmail))?.trim().toLowerCase() || null,
  };
  return { ...booking, reviewRecipient, accountRestricted: account?.blockedAt != null, hasOpenExtensionRequest, hasUnsettledRentalRefund,
    hasOpenReturnCase, hasCollectedReturnClaim, hasUnsettledReturnClaim,
    ...(SOURCE_LEVEL_FENCE_READY ? {verificationSourceAllowed,verificationSourceEvidence:source ? [source._id,source.accountId,source.diditSessionId,source.idVerifiedAt,source.idVerifyStatus,source.verificationChecks,source.diditProviderPendingRevision,source.verificationReuseBlockedSessionId,booking.verificationReusedSourceSessionId,source.diditLaterHandoverSourceId] : null} : {}),
    paymentSources: await rentalPaymentSources(ctx, booking), rentalRefundIds,
    unappliedSecurityPayments: additions.filter((r: any) => r.paymentIntentId &&
      !["applied", "applied_draft"].includes(r.status) &&
      (r.securityCharge > 0 || r.draftReplacement && (r.baseSecurity ?? 0) > 0))
      .map((r: any) => r.paymentIntentId),
  };
}

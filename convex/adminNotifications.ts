import { query, mutation, internalQuery, internalMutation, type QueryCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { acknowledgeOwnerNotificationPage, acknowledgeOwnerNotifications, currentGafferResumeFailure, gafferHandledStillCurrent, isOwnerChatNotification, ownerPushAllowed, validatePushSubscription } from "./lib/adminPush";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { accountForRental, currentUncertainRentalAccessClaim, paidVerificationRecipient, rentalOwnedByAccount } from "./lib/rentalAccount";
import { diditBookingFailureSnapshot, diditFailureIncident, diditFailureState } from "./lib/diditReconciliationFence";
import { DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION } from "./lib/diditInboxLimits";
import { approvedRestrictedIdentitySource } from "./lib/restrictedIdentityMatch";
import { knownCaseRenter, verifiedCasePersonKey } from "./lib/caseIdentity";
import type { Doc, Id } from "./_generated/dataModel";
import { telegramDeliveryUncertain } from "../shared/telegramDeliverySafety";
import { ownerAlertUrl, ownerAlertWorkspaceAction, type AdminAlertRentalAction } from "../shared/ownerConversationRoute";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { isCanonicalRmv2SyncIncidentNotification, isRmv2SyncProgressNotice } from "./lib/rmv2SyncQueue";
import { diditSessionRefreshAllowed, paidVerificationNoticeOpen, verificationBookingOpen, verificationNoticeBlocked, verificationSessionCanOpen, verificationValidUntil, verificationWindowClosed } from "../shared/verificationProgress";
import { groupAdminAlertCards, isAggregateCheckoutFailure, isReviewQueueAlert, RENTAL_REQUEST_ALERT_TITLES, returnRefundAlertTarget } from "../shared/adminNotificationPresentation";
import { OPERATOR_CANCEL_EMAIL_REVIEW_REASON } from "../shared/operatorCancellationCredit";
import { genericEmailDeliveryUnconfirmed, OWNER_REPLY_DELIVERY_UNCONFIRMED, ownerReplyFailureTitle, rentalContextEmailUncertainCopy } from "../shared/emailDeliveryStatus";
import { isBusinessSender } from "../shared/businessEmail";
import { canUseGmailTransactional, valid32ByteKey } from "./gmailConnection";
import { businessResendConfigured } from "./lib/mailer";
import { incompleteReminderScheduleKey, missingPickupRecordCurrent, reminderContext, reminderScheduleEligible } from "./rentalChatReminders";
import { reminderDue, rentalReminderEmailScheduleCurrent, rentalTimeChangeEmailCurrent } from "./rentalEmailDelivery";
import { verificationConfirmationScheduleChanged } from "./lib/rentalEmailQueue";
import { extensionDecisionSnapshot } from "../shared/extensionDecisionSnapshot";
import { confirmedPriceAdjustmentInvoice } from "./priceAdjustmentInvoice";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { isSavedCardRental } from "../shared/savedCardSecurity";
import { noHandoverClosureBlocksRentalTransition } from "./lib/noHandoverClosureFence";
import { activeEmailHumanRequest } from "./lib/emailHumanRequest";
import { currentCancellationCreditRefundAlert, unmatchedRefundAlertStillCurrent } from "./cancellationRefundAlerts";
import { extensionCardDuePence } from "../shared/extensionFunding";
import { assertRentalCreditReservationIntegrity } from "./lib/rentalCreditReservationIntegrity";
import { depositRefundProjection, capturedHoldRefundProjection } from "../shared/depositRefundStatus";
import { hasCashDepositPolicy } from "../shared/rentalSecurity";
import { VERIFICATION_PROOF_BACKLOG_AGE_MS } from "./lib/verificationReadProof";
import { retentionReviewSnapshot } from "./verificationRetentionReview";
import { londonDay } from "./lib/kitPlanning";
import { readDiditConfiguration } from "./lib/diditRollout";
import { checkMixedAdditionStock } from "./additionStockAudit";
import { completedCleanReturnForRefund, currentActiveReplacementEnquiry, hasBlockingRentalOperation, paidRefundReviewReady, rentalDeliveryRequestRouteAvailable } from "./lib/rentalRequestCapabilities";
import { itemSelectionMatches, resolveRequestedItemIndexes } from "./lib/rentalRequestItems";
import { equipmentEnquiryDatesCurrent, equipmentEnquiryForBooking, equipmentEnquiryRequestId } from "./lib/equipmentEnquiry";
import { activeReturnTimeRequestReady, renterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { bookingStockLines, isAllowedReturnTime } from "../shared/rentalWindow";
import { cancellationReceiptAllocations } from "./lib/cancellationFields";
import { assertCancellationRequestCurrent } from "../src/lib/cancellationPolicy";
import { assertCreditOffer } from "./lib/rentalCreditPolicy";
import { currentRenterDateRequest } from "./rentalOperations";
import { renterExtensionReviewIsCurrent } from "./rentalExtensions";
import { customerReviewGate, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { reviewContext } from "./lib/reviewContext";
import { verificationProposalSnapshot } from "../shared/verificationPickupValidity";
import { confirmedDeliverySettlementReceipt } from "./lib/deliverySettlementReceipt";
import { confirmedPaidExtensionReceipt, currentExtensionConfirmation } from "./lib/extensionSettlementReceipt";

async function notificationChatOwnershipValid(ctx: QueryCtx | MutationCtx, notification: Doc<"admin_notifications">) {
  if (!notification.accountId || !isOwnerChatNotification(notification.kind)) return true;
  const account = await ctx.db.get(notification.accountId);
  if (!account) return false;
  if (!notification.bookingId) return true;
  const booking = await ctx.db.get(notification.bookingId);
  return rentalOwnedByAccount(ctx, booking, account);
}

async function currentVerificationArchiveNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (notification.kind !== "verification_archive") return true;
  const proofBacklog = /^verification-proof-backlog:(\d+)$/.exec(notification.eventKey);
  if (proofBacklog) {
    const now = Date.now();
    const alertDay = Number(proofBacklog[1]);
    const today = Math.floor(now / 86_400_000);
    if (notification.bookingId || notification.accountId || notification.emailThreadId ||
        (alertDay !== today && alertDay !== today - 1) || now - notification.createdAt >= 86_400_000) return false;
    if (alertDay < today) {
      const currentDay = await ctx.db.query("admin_notifications")
        .withIndex("by_event", q => q.eq("eventKey", `verification-proof-backlog:${today}`)).first();
      if (currentDay) return false;
    }
    return !!await ctx.db.query("verification_archives").withIndex("by_status_read_proof", q =>
      q.eq("status", "complete").gte("readProofDueAt", 0).lt("readProofDueAt", now - VERIFICATION_PROOF_BACKLOG_AGE_MS)).first();
  }
  const closure = /^verification-retention-(closure|case-closure):([^:]+)$/.exec(notification.eventKey);
  const failure = /^verification-(archive|images|proof|display)-failed:([^:]+):(\d+)$/.exec(notification.eventKey);
  const match = closure ?? failure;
  if (!match) return true;
  const [, source, archiveReference, generationText] = match;
  const archiveId = ctx.db.normalizeId("verification_archives", archiveReference);
  const archive = archiveId && await ctx.db.get(archiveId);
  if (!archive || archive.status === "deleted" || archive.bookingId !== notification.bookingId) return false;
  if (notification.accountId) {
    const booking = await ctx.db.get(archive.bookingId);
    if ((await accountForRental(ctx, booking))?._id !== notification.accountId) return false;
  }
  if (closure) {
    // The full history scan can span many linked rentals and cases. Reuse its
    // revision-fenced result rather than running it for each inbox row.
    const scan = await retentionReviewSnapshot(ctx, archive);
    if (!scan) return true;
    if (scan.activeRentals || scan.openCases) return false;
    return source === "closure" ? scan.missingRentalClosure : !scan.missingRentalClosure && scan.closureNeedsReview;
  }
  const generation = Number(generationText);
  if (!Number.isSafeInteger(generation)) return false;
  if (source === "images") {
    return archive.status === "complete" && archive.supplementalStatus === "attention" &&
      (archive.supplementalGeneration ?? 0) === generation && (archive.supplementalAttempts ?? 0) >= 12;
  }
  if (archive.status !== "attention") return false;
  if (source === "display") {
    // Display reports store the failed read generation before invalidating it.
    return archive.generation === generation + 1 &&
      archive.error === "An administrator could not open a saved document. Review document access and retry the archive.";
  }
  if ((archive.generation ?? 0) !== generation) return false;
  if (source === "proof") {
    return (archive.readProofFailures ?? 0) >= 8 && archive.error === "Required verification copies could not be read or checked.";
  }
  return archive.attempts >= 12 && !!archive.error &&
    (archive.error.startsWith("Document copying could not finish.") || archive.error.startsWith("Document archive incomplete."));
}

async function currentStripeDisputeNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  const prefix = "stripe-dispute:";
  if (notification.kind !== "stripe_dispute" || !notification.eventKey.startsWith(prefix)) return true;
  const eventId = notification.eventKey.slice(prefix.length);
  if (!/^evt_[A-Za-z0-9_]+$/.test(eventId)) return false;
  // Attribution can change independently of the case's winning status event.
  // Preserve explicit payment-match incidents, even when their status lost that ordering.
  if (notification.title === "Stripe dispute needs a payment match" && !notification.bookingId) return true;
  const matches = await ctx.db.query("stripe_dispute_cases").withIndex("by_event", q => q.eq("eventId", eventId)).take(2);
  return matches.length === 1 && matches[0].linkStatus === "linked" &&
    (!notification.bookingId || notification.bookingId === matches[0].bookingId);
}

async function currentIdentityFailureNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (notification.kind !== "identity_match") return true;
  const definitions = [
    { title: "Identity check needs attention", prefix: "restricted-identity-check-failed:", table: "restricted_identity_alert_jobs" as const },
    { title: "Restricted identity check needs attention", prefix: "restricted-account-recheck-failed:", table: "restricted_identity_recheck_jobs" as const },
  ];
  const definition = definitions.find(item => notification.title === item.title && notification.eventKey.startsWith(item.prefix));
  if (!definition) return true;
  const suffix = notification.eventKey.slice(definition.prefix.length);
  const match = /^([^:]+):(\d+)$/.exec(suffix);
  if (!match) return false;
  const generation = Number(match[2]);
  if (!Number.isSafeInteger(generation)) return false;
  if (definition.table === "restricted_identity_alert_jobs") {
    const jobId = ctx.db.normalizeId("restricted_identity_alert_jobs", match[1]);
    if (!jobId) return false;
    const job = await ctx.db.get(jobId);
    if (!job || job.generation !== generation || job.state !== "attention") return false;
    const booking = await ctx.db.get(job.bookingId);
    return !!booking && notification.bookingId === booking._id &&
      ["pending_payment", "pending_verification", "confirmed", "active"].includes(booking.status) &&
      await approvedRestrictedIdentitySource(ctx, booking, job.sessionId);
  }
  const jobId = ctx.db.normalizeId("restricted_identity_recheck_jobs", match[1]);
  if (!jobId) return false;
  const job = await ctx.db.get(jobId);
  if (!job || job.generation !== generation || job.state !== "attention") return false;
  const account = await ctx.db.get(job.accountId);
  return !!account && account.blockedAt === job.blockedAt && account.blockedAt != null &&
    (account.restrictionClass === "identity_safety_blacklist" || account.restrictionClass == null);
}

/** A restricted-identity alert is live only while its booking and one of the
 * exact restricted-account records from that alert are still current. */
async function currentRestrictedIdentityMatchNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (notification.kind !== "identity_match" || notification.title !== "Possible match to a restricted account") return true;
  const booking = notification.bookingId ? await ctx.db.get(notification.bookingId) : null;
  if (!booking || !["pending_payment", "pending_verification", "confirmed", "active"].includes(booking.status) ||
      verificationNoticeBlocked(booking) ||
      booking.diditProviderPendingRevision != null || !booking.renterPersonKey ||
      !/^[a-f0-9]{64}$/.test(booking.renterPersonKey) || !await approvedRestrictedIdentitySource(ctx, booking)) return false;

  const prefix = `restricted-identity-match:${booking._id}:`;
  if (!notification.eventKey.startsWith(prefix)) return false;
  const alertMatches = new Set(notification.eventKey.slice(prefix.length).split("|").filter(match => /^[^:|]+:\d+$/.test(match)));
  if (!alertMatches.size) return false;
  const [blacklisted, legacy] = await Promise.all([
    ctx.db.query("accounts").withIndex("by_person_restriction_class", q => q.eq("renterPersonKey", booking.renterPersonKey!).eq("restrictionClass", "identity_safety_blacklist").gt("blockedAt", 0)).take(22),
    ctx.db.query("accounts").withIndex("by_person_restriction_class", q => q.eq("renterPersonKey", booking.renterPersonKey!).eq("restrictionClass", undefined).gt("blockedAt", 0)).take(22),
  ]);
  return [...blacklisted, ...legacy].some(account =>
    (!booking.accountId || account._id !== booking.accountId) && alertMatches.has(`${account._id}:${account.blockedAt}`),
  );
}

const caseIdentityActiveStatuses = new Set(["pending_verification", "confirmed", "active"]);
const caseIdentityFailureTables = [
  "rental_case_identity_jobs",
  "rental_case_identity_rechecks",
  "rental_case_identity_scans",
  "rental_case_identity_cleanups",
] as const;

async function currentCaseIdentityNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (notification.kind !== "identity_match") return true;

  const match = /^case-identity-match:v3:([^:]+):([^:]+):(\d+)$/.exec(notification.eventKey);
  // Known-account case history is available on the profile. Legacy identity
  // notices for it must not resurface during ordinary reverification.
  if (match && notification.title === "Renter has a previous rental case") return false;
  if (match && ["Possible match to a rental case", "Renter has a previous rental case"].includes(notification.title)) {
    const bookingId = ctx.db.normalizeId("bookings", match[1]);
    const linkId = ctx.db.normalizeId("rental_case_identity_links", match[2]);
    const generation = Number(match[3]);
    if (!bookingId || !linkId || !Number.isSafeInteger(generation) || notification.bookingId !== bookingId) return false;
    const [booking, link, state] = await Promise.all([
      ctx.db.get(bookingId),
      ctx.db.get(linkId),
      ctx.db.query("rental_case_identity_match_states").withIndex("by_booking_link", query =>
        query.eq("bookingId", bookingId).eq("linkId", linkId)).unique(),
    ]);
    if (!booking || !caseIdentityActiveStatuses.has(booking.status) || verificationNoticeBlocked(booking) ||
        !((Number.isSafeInteger(booking.checkoutPaidAt) && booking.checkoutPaidAt! > 0) ||
          (Number.isSafeInteger(booking.paidConfirmedAt) && booking.paidConfirmedAt! > 0)) ||
        !await approvedRestrictedIdentitySource(ctx, booking) || !link ||
        link.personKey !== booking.renterPersonKey || link.revokedAt != null ||
        !Number.isSafeInteger(link.verifiedAt) || link.verifiedAt <= 0 || !["didit", "reused_didit"].includes(link.source)) return false;
    const caseRecord = await ctx.db.get(link.caseId);
    const source = caseRecord?.bookingId === link.bookingId ? await ctx.db.get(link.bookingId) : null;
    if (!source || await knownCaseRenter(ctx, source, booking)) return false;
    return !!state?.active &&
      state.generation === generation && state.eventKey === notification.eventKey;
  }

  const checkFailure = /^case-identity-check-failed:([^:]+):(\d+)$/.exec(notification.eventKey);
  if (checkFailure && notification.title === "Case identity check needs attention") {
    const generation = Number(checkFailure[2]);
    if (!Number.isSafeInteger(generation)) return false;
    for (const table of caseIdentityFailureTables) {
      const id = ctx.db.normalizeId(table, checkFailure[1]);
      if (!id) continue;
      const job = await ctx.db.get(id);
      return !!job && job.generation === generation && job.state === "attention";
    }
    return false;
  }

  const backfillFailure = /^case-identity-backfill-failed:v1:(\d+)$/.exec(notification.eventKey);
  if (backfillFailure && notification.title === "Case history check needs attention") {
    const generation = Number(backfillFailure[1]);
    if (!Number.isSafeInteger(generation)) return false;
    const state = await ctx.db.query("rental_case_identity_backfill").withIndex("by_key", query => query.eq("key", "v1")).unique();
    return !!state && state.generation === generation && !!state.attentionAt && !state.completedAt;
  }

  if (notification.eventKey.startsWith("case-identity-match:") &&
      ["Possible match to a rental case", "Renter has a previous rental case"].includes(notification.title)) return false;

  const changedSource = /^case-identity-source-changed:([^:]+)$/.exec(notification.eventKey);
  if (changedSource && notification.title === "Case identity needs review") {
    const caseId = ctx.db.normalizeId("rental_damage_cases", changedSource[1]);
    if (!caseId) return false;
    const caseRecord = await ctx.db.get(caseId);
    if (!caseRecord || caseRecord.status !== "open" || !notification.bookingId ||
        caseRecord.bookingId !== notification.bookingId) return false;
    const [booking, link] = await Promise.all([
      ctx.db.get(caseRecord.bookingId),
      ctx.db.query("rental_case_identity_links").withIndex("by_case", query => query.eq("caseId", caseId)).unique(),
    ]);
    if (!booking || !link || link.revokedAt != null) return false;
    const currentPersonKey = await verifiedCasePersonKey(ctx, booking);
    // Keep a genuine mismatch visible for an open case. If the current verified
    // identity returns to the archived identity, the old alert is no longer actionable.
    return link.bookingId !== booking._id || currentPersonKey == null || link.personKey !== currentPersonKey;
  }

  return true;
}

/** Keep paid-booking review alerts tied to the issue that is still open. */
async function currentBookingReviewNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">): Promise<null | undefined | { title: string; body: string }> {
  const isVerificationFailure = notification.kind === "verification_failure";
  const isVerificationUpdate = notification.kind === "verification_update";
  const isCheckoutFailure = notification.kind === "checkout_failure";
  if (!isVerificationFailure && !isVerificationUpdate && !isCheckoutFailure) return undefined;

  const stockReview = /^verification-stock-review:([^:]+)$/.exec(notification.eventKey);
  const checkoutStockReview = /^checkout-local-stock-review:([^:]+)$/.exec(notification.eventKey);
  const confirmationFailure = /^paid-confirmation-failed:([^:]+)$/.exec(notification.eventKey);
  const accountReview = /^booking-account-review:([^:]+):(.+)$/.exec(notification.eventKey);
  const timingReview = /^paid-verification-timing-review:([^:]+)$/.exec(notification.eventKey);
  const dateReview = /^verification-date-review:([^:]+):(.+)$/.exec(notification.eventKey);
  const exposureReview = /^paid-renter-exposure-review:([^:]+)$/.exec(notification.eventKey);
  const creditReview = /^checkout-credit-review:([^:]+)$/.exec(notification.eventKey);
  const allocationReview = /^allocation-review:([^:]+):(.+)$/.exec(notification.eventKey);
  const diditStatus = /^didit-status:([^:]+):([^:]+):(.+)$/.exec(notification.eventKey);
  const diditReview = /^didit-review:([^:]+):(.+)$/.exec(notification.eventKey);
  const diditFeatureConcern = /^didit-feature-concern:([^:]+):([^:]+):(.+)$/.exec(notification.eventKey);
  const diditProcessingFailure = /^didit-processing-failed:([^:]+):([^:]+):(.+)$/.exec(notification.eventKey);
  const diditProcessingV2 = /^didit-processing-v2:([^:]+):(\d+):([a-f0-9]{64})$/.exec(notification.eventKey);
  const diditMissingEmail = /^didit-missing-email:([^:]+):([^:]+):\d+$/.exec(notification.eventKey);
  const diditMissingEmailV2 = /^didit-missing-email-v2:([^:]+):([^:]+):(\d+):([a-f0-9]{64})$/.exec(notification.eventKey);
  const diditOpeningFailure = /^didit-opening-failed:([^:]+):(\d+)(?::(\d+))?$/.exec(notification.eventKey);
  const diditCreationUnknown = /^didit-creation-unknown:([^:]+):(.+)$/.exec(notification.eventKey);
  const expiredSource = /^verification-expired-source:([^:]+):(.+)$/.exec(notification.eventKey);
  const missingApprovalDate = /^verification-missing-approval-date:([^:]+):(.+)$/.exec(notification.eventKey);
  const lateApproval = /^didit-late-approval:([^:]+):([^:]+)(?::(approved-final|approved-\d+))?$/.exec(notification.eventKey);
  if (!stockReview && !checkoutStockReview && !confirmationFailure && !accountReview && !timingReview && !dateReview &&
      !exposureReview && !creditReview && !allocationReview && !diditStatus && !diditReview && !diditFeatureConcern && !diditProcessingFailure && !diditProcessingV2 && !diditMissingEmail && !diditMissingEmailV2 &&
      !diditOpeningFailure && !diditCreationUnknown && !expiredSource && !missingApprovalDate && !lateApproval) return undefined;

  if ((accountReview || timingReview || dateReview || exposureReview || allocationReview || diditReview || diditFeatureConcern || diditProcessingFailure || diditProcessingV2 || diditMissingEmail || diditMissingEmailV2 ||
      diditOpeningFailure || diditCreationUnknown || expiredSource || missingApprovalDate || lateApproval) && !isVerificationFailure) return null;
  if (diditStatus && !isVerificationFailure && !isVerificationUpdate) return null;
  if ((creditReview || checkoutStockReview) && !isCheckoutFailure) return null;

  const keyMatch = stockReview ?? checkoutStockReview ?? confirmationFailure ?? accountReview ?? timingReview ?? dateReview ?? exposureReview ?? creditReview ?? allocationReview ?? diditStatus ?? diditReview ?? diditFeatureConcern ?? diditProcessingFailure ?? diditProcessingV2 ?? diditMissingEmail ?? diditMissingEmailV2 ??
    diditOpeningFailure ?? diditCreationUnknown ?? expiredSource ?? missingApprovalDate ?? lateApproval;
  const bookingId = ctx.db.normalizeId("bookings", keyMatch![1]);
  if (!bookingId || notification.bookingId !== bookingId) return null;
  const booking = await ctx.db.get(bookingId);
  if (!booking) return null;

  if (missingApprovalDate) {
    const expiresAt = verificationValidUntil(booking);
    return notification.title === "Verification date needs attention" && booking.status === "pending_verification" &&
      !booking.cancellationDecision && !booking.returnDecision && booking.idVerifyStatus === "verified" &&
      booking.accountId === notification.accountId && (booking.diditSessionId ?? "unknown") === missingApprovalDate[2] &&
      (expiresAt == null || !Number.isSafeInteger(expiresAt)) ? undefined : null;
  }

  if (lateApproval) {
    const [, , sessionOrLegacyEvent, approval] = lateApproval;
    if (notification.title !== "Didit approved after cutoff" || booking.status !== "pending_verification" ||
        booking.verificationProvider !== "didit" || !booking.diditSessionId || booking.cancellationDecision || booking.returnDecision ||
        booking.verificationLateBlockedProviderStatus !== "Approved" || !verificationWindowClosed(booking) ||
        (sessionOrLegacyEvent !== booking.diditSessionId && (approval || sessionOrLegacyEvent !== booking.verificationLateBlockedEventId))) return null;
    const owner = await accountForRental(ctx, booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    const decisionAt = booking.verificationLateBlockedDecisionAt;
    const currentApproval = Number.isSafeInteger(decisionAt) && decisionAt! > 0 ? `approved-${decisionAt}` : "approved-final";
    return !approval || currentApproval === approval ? undefined : null;
  }

  if (diditOpeningFailure || diditCreationUnknown) {
    if (booking.verificationProvider !== "didit") return null;
    const owner = await accountForRental(ctx, booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    if (diditCreationUnknown) {
      return booking.diditCreationUnknown && booking.diditCreationAttemptId === diditCreationUnknown[2] ? undefined : null;
    }
    if (!verificationBookingOpen(booking.status) || !verificationSessionCanOpen(booking)) return null;
    if (diditOpeningFailure?.[3] !== undefined) {
      return Number(diditOpeningFailure[3]) === (booking.verificationEvidenceRevision ?? 0) ? undefined : null;
    }
    return (booking.diditEventAt ?? 0) > notification.createdAt ? null : undefined;
  }

  if (checkoutStockReview) {
    if (booking.status !== "pending_payment" && booking.status !== "pending_verification") return null;
    const title = "Paid rental needs stock review";
    if (booking.checkoutLocalStockStatus === "capacity_conflict") return {
      title, body: "Payment was received. The requested equipment is unavailable. Open the rental to offer alternatives or resolve the payment.",
    };
    if (booking.checkoutLocalStockStatus === "unknown") return {
      title, body: "Payment was received, but we could not verify the stock reservation. Check both inventories before confirming the rental.",
    };
    return null;
  }

  if (diditMissingEmailV2) {
    if (notification.title !== "Verification needs a contact email" || booking.verificationProvider !== "didit" ||
        booking.diditSessionId !== diditMissingEmailV2[2] || booking.diditMissingEmailSessionId !== booking.diditSessionId ||
        booking.diditMissingEmailGeneration !== Number(diditMissingEmailV2[3]) || booking.guestEmail?.trim() ||
        !["pending_verification", "confirmed", "active", "returned"].includes(booking.status) || !diditSessionRefreshAllowed(booking)) return null;
    const owner=await accountForRental(ctx,booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    return await diditFailureIncident(diditBookingFailureSnapshot(booking,owner?._id ?? null)) === diditMissingEmailV2[4] ? undefined : null;
  }

  if (diditMissingEmail) {
    return notification.title === "Verification needs a contact email" && booking.verificationProvider === "didit" &&
      booking.diditSessionId === diditMissingEmail[2] && !booking.guestEmail?.trim() &&
      booking.diditMissingEmailSessionId !== booking.diditSessionId &&
      ["pending_verification", "confirmed", "active", "returned"].includes(booking.status) && diditSessionRefreshAllowed(booking)
      ? undefined : null;
  }

  if (diditProcessingV2) {
    const generation = Number(diditProcessingV2[2]);
    if (notification.title !== "Verification update needs attention" || !Number.isSafeInteger(generation) ||
        booking.verificationProvider !== "didit" || !booking.diditSessionId || !booking.guestEmail ||
        !diditSessionRefreshAllowed(booking)) return null;
    const successfulGeneration = booking.diditSuccessfulReadSessionId === booking.diditSessionId ? booking.diditSuccessfulReadGeneration ?? 0 : 0;
    if (generation !== successfulGeneration) return null;
    const owner = await accountForRental(ctx, booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    const incident = await diditFailureIncident({sessionId:booking.diditSessionId, email:booking.guestEmail,
      eventId:booking.diditEventId ?? null, eventAt:booking.diditEventAt ?? null,
      manualDecisionAt:booking.diditManualDecisionAt ?? null, lateEventId:booking.verificationLateBlockedEventId ?? null,
      lateEventAt:booking.verificationLateBlockedEventAt ?? null, stateSnapshot:diditFailureState(booking), ownerAccountId:owner?._id ?? null});
    return incident === diditProcessingV2[3] ? undefined : null;
  }

  if (diditReview) {
    const eventId = notification.diditReviewEventId ?? diditReview[2];
    if (booking.diditEventId !== eventId || booking.verificationProvider !== "didit" ||
        booking.idVerifyStatus !== "manual_review" || booking.cancellationDecision || booking.returnDecision ||
        (booking.status === "pending_verification" && verificationWindowClosed(booking)) ||
        !["pending_verification", "confirmed", "active"].includes(booking.status)) return null;
    const owner = await accountForRental(ctx, booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    if (notification.title === "Didit review needed") {
      if (booking.diditProviderStatus !== "In Review") return null;
      return { title: notification.title, body: booking.verificationNote ?? "Didit paused verification for a human decision. Open the rental for the provider's note." };
    }
    if (notification.title === "Verification needs review")
      return booking.diditProviderStatus !== "In Review" ? undefined : null;
    return null;
  }

  if (diditFeatureConcern) {
    if (notification.title !== "Didit check needs attention" || booking.verificationProvider !== "didit" ||
        booking.diditSessionId !== diditFeatureConcern[2] || !verificationBookingOpen(booking.status) ||
        verificationNoticeBlocked(booking) || verificationWindowClosed(booking)) return null;
    const owner=await accountForRental(ctx,booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    const statuses = booking.idVerifyStatus === "processing" ? ["requires_input", "review", "rejected"]
      : booking.idVerifyStatus === "requires_input" ? ["review", "rejected"] : [];
    if (!Object.values(booking.verificationChecks ?? {}).some(status => statuses.includes(status))) return null;
    const documents = ([['identity', 'Photo ID'], ['selfie', 'Selfie'], ['address', 'Proof of address']] as const)
      .flatMap(([feature, label]) => {
        switch (booking.verificationChecks?.[feature]) {
          case "requires_input": return [`${label} needs renter input.`];
          case "review": return [`${label} is under review.`];
          case "rejected": return [`${label} was not approved.`];
          default: return [];
        }
      });
    return { title: notification.title, body: `${documents.join(" ")} Open Verification for the next step.` };
  }

  if (allocationReview) {
    // This notice is actionable only for the exact Didit approval that raised
    // the still-open identity/allocation issue. Old rows otherwise remain
    // unread forever after a later approval or successful identity recovery.
    return notification.title === "Booking identity or allocation notice" &&
      booking.verificationProvider === "didit" && booking.diditProviderStatus === "Approved" &&
      booking.diditEventId === allocationReview[2] && booking.idVerifyStatus === "verified" &&
      ["pending_verification", "confirmed", "active"].includes(booking.status) &&
      typeof notification.body === "string" && notification.body === booking.identityRiskNotice
      ? undefined
      : null;
  }

  if (accountReview) {
    if (!["pending_payment", "pending_verification"].includes(booking.status) || !booking.accountId || notification.accountId !== booking.accountId) return null;
    const owner = await ctx.db.get(booking.accountId);
    const currentReason = owner ? owner.blockedAt == null ? null : String(owner.blockedAt) : "missing";
    return currentReason === accountReview[2]
      ? undefined
      : null;
  }

  if (diditStatus) {
    const [, , sessionId, eventId] = diditStatus;
    const approved = notification.kind === "verification_update" && notification.title === "Didit verification approved";
    const rejected = notification.kind === "verification_failure" && notification.title === "Didit verification not approved";
    if ((!approved && !rejected) || booking.diditSessionId !== sessionId || booking.diditEventId !== eventId ||
        booking.verificationProvider !== "didit" || !verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking)) return null;
    const owner = await accountForRental(ctx, booking);
    if ((owner?._id ?? null) !== (notification.accountId ?? null)) return null;
    if (rejected) return booking.idVerifyStatus === "rejected" ? undefined : null;
    if (booking.idVerifyStatus !== "verified") return null;
    if (booking.status === "pending_verification") return {
      title: notification.title,
      body: "Didit approved verification. The rental is still awaiting confirmation. Open the rental before arranging handover.",
    };
    return undefined;
  }

  if (diditProcessingFailure) {
    const [, , sessionId, suffix] = diditProcessingFailure;
    if (booking.diditSessionId !== sessionId || booking.verificationProvider !== "didit") return null;
    if (notification.title === "Verification date needs checking") {
      return booking.idVerifyStatus === "verified" && (booking.diditDecisionAt == null || booking.diditDecisionAt <= 0) &&
        (booking.idVerifiedAt == null || booking.idVerifiedAt <= 0) && suffix.startsWith("missing_decision_time:") ? undefined : null;
    }
    if ((booking.verificationUpdatedAt ?? 0) > notification.createdAt) return null;
    return ["pending_payment", "pending_verification", "confirmed", "active"].includes(booking.status) &&
      !["verified", "rejected", "manual_review"].includes(booking.idVerifyStatus ?? "") ? undefined : null;
  }

  if (expiredSource) {
    const [, , sessionId] = expiredSource;
    const expiresAt = verificationValidUntil(booking);
    if (notification.title !== "Verification renewal needs attention" || booking.status !== "pending_verification" ||
        booking.verificationProvider !== "didit" || booking.diditSessionId !== sessionId ||
        booking.idVerifyStatus !== "verified" || expiresAt == null || expiresAt > Date.now()) return null;
    // The expiry sweep pauses this renter's renewal only while linked rental
    // records still depend on this exact provider session. Keep the warning
    // visible during that pause, including when a link is incomplete; hide it
    // once the source state or its dependency has moved on.
    const [reused, links] = await Promise.all([
      ctx.db.query("bookings").withIndex("by_verification_reused", query => query.eq("verificationReusedFrom", bookingId)).take(31),
      ctx.db.query("verification_archive_links").withIndex("by_source_booking", query => query.eq("sourceBookingId", bookingId)).take(31),
    ]);
    if (reused.length > 30 || links.length > 30) return undefined;
    const hasSameSessionReuse = reused.some(rental => !rental.verificationReusedSourceSessionId || rental.verificationReusedSourceSessionId === sessionId);
    const hasSameSessionLink = links.some(link => !link.sourceSessionId || link.sourceSessionId === sessionId);
    return hasSameSessionReuse || hasSameSessionLink ? undefined : null;
  }

  if (!["pending_payment", "pending_verification"].includes(booking.status)) return null;

  if (timingReview) {
    return booking.verificationProvider === "didit" && booking.idVerifyStatus === "verified" &&
      booking.verificationConfirmationIssue === "provider_confirmation_failed" ? undefined : null;
  }

  if (dateReview) {
    const scheduledStart = dateReview[2];
    return booking.verificationConfirmationIssue === "rental_window_expired" &&
      booking.lineItems?.some(line => String(line.start) === scheduledStart) ? undefined : null;
  }

  if (exposureReview) {
    return booking.verificationProvider === "didit" && booking.idVerifyStatus === "verified" &&
      booking.verificationConfirmationIssue === "renter_exposure_review" ? undefined : null;
  }

  if (creditReview) {
    return booking.verificationConfirmationIssue === "credit_reconciliation" ? undefined : null;
  }

  if (stockReview) {
    return booking.verificationConfirmationIssue === "inventory_unavailable"
      ? { title: "Paid booking needs stock review", body: "The paid rental is still unconfirmed because equipment availability needs review. Open the rental to resolve it." }
      : null;
  }

  if (booking.verificationProvider !== "didit" || booking.idVerifyStatus !== "verified" || booking.verificationConfirmationIssue === "renter_exposure_review") return null;
  const availabilityIssue = booking.verificationConfirmationIssue === "inventory_unavailable" || booking.verificationConfirmationIssue === "manager_capacity_conflict";
  return availabilityIssue
    ? { title: "Paid booking availability needs attention", body: "Payment is recorded and Didit approved verification, but stock needs review before confirmation. Open this rental; it remains unconfirmed." }
    : { title: "Paid booking confirmation needs attention", body: "Payment is recorded and Didit approved verification, but automatic booking confirmation could not finish. Open this rental; it remains unconfirmed." };
}

function notificationSessionMigrationEnabled(): boolean {
  return rentalFinanceSessionMigrationEnabled() || ["ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_STARRED_V2"].some(flag => process.env[flag] === "enabled");
}

async function notificationDataScope(ctx: QueryCtx | MutationCtx, token: string): Promise<void> {
  for (const scope of ["customers:read", "rentals:read", "payments:read", "verification:read"]) await assertAdminScopeSession(ctx, token, scope);
}

async function notificationAdminRead(ctx: QueryCtx, token: string): Promise<boolean> {
  if (notificationSessionMigrationEnabled()) {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "settings:read");
    await notificationDataScope(ctx, token); return true;
  }
  return checkAdminToken(token);
}
export async function notificationAdminWrite(ctx: MutationCtx, token: string, fn: string): Promise<void> {
  if (notificationSessionMigrationEnabled()) {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "settings:write");
    await notificationDataScope(ctx, token);
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn }); return;
  }
  await assertAdmin(ctx, token, fn);
}

export const device = query({
  args: { token: v.string(), deviceId: v.string(), browserSubscription: v.optional(v.object({ endpoint: v.string(), p256dh: v.string(), auth: v.string() })) },
  handler: async (ctx, { token, deviceId, browserSubscription }) => {
    if (!await notificationAdminRead(ctx, token)) throw Error("unauthorized");
    const subscription = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    const matchesSubscription = !!subscription?.enabled && !!browserSubscription && subscription.endpoint === browserSubscription.endpoint && subscription.p256dh === browserSubscription.p256dh && subscription.auth === browserSubscription.auth;
    return { enabled: !!subscription?.enabled, matchesSubscription, publicKey: process.env.ADMIN_PUSH_PUBLIC_KEY ?? null,
      configured: !!process.env.ADMIN_PUSH_PUBLIC_KEY && !!process.env.ADMIN_PUSH_PRIVATE_KEY, lastError: subscription?.lastError ?? null, label: subscription?.label ?? "", humanRequests: subscription?.humanRequests !== false, renterMessages: subscription?.renterMessages !== false };
  },
});
export const subscribe = mutation({
  args: { token: v.string(), deviceId: v.string(), endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, { token, deviceId, ...subscription }) => {
    await notificationAdminWrite(ctx, token, "adminNotifications.subscribe");
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(deviceId)) throw Error("Invalid device.");
    if (!process.env.ADMIN_PUSH_PRIVATE_KEY || !process.env.ADMIN_PUSH_PUBLIC_KEY) throw Error("Phone notifications are not configured.");
    validatePushSubscription(subscription.endpoint, subscription.p256dh, subscription.auth);
    const existing = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    const duplicates=await ctx.db.query("admin_push_subscriptions").withIndex("by_endpoint",q=>q.eq("endpoint",subscription.endpoint)).collect();
    for(const duplicate of duplicates)if(duplicate._id!==existing?._id&&duplicate.enabled)
      await ctx.db.patch(duplicate._id,{enabled:false,updatedAt:Math.max(Date.now(),duplicate.updatedAt+1)});
    if(existing?.enabled && existing.endpoint===subscription.endpoint && existing.p256dh===subscription.p256dh && existing.auth===subscription.auth)
      return { enabled: true };
    const patch = { ...subscription, enabled: true, updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1), lastError: undefined };
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("admin_push_subscriptions", { ...patch, deviceId, createdAt: Date.now() });
    return { enabled: true };
  },
});
export const disable = mutation({
  args: { token: v.string(), deviceId: v.string() },
  handler: async (ctx, { token, deviceId }) => {
    await notificationAdminWrite(ctx, token, "adminNotifications.disable");
    const existing = await ctx.db.query("admin_push_subscriptions").withIndex("by_device", q => q.eq("deviceId", deviceId)).first();
    if (existing) await ctx.db.patch(existing._id, { enabled: false, updatedAt: Math.max(Date.now(),existing.updatedAt+1) });
  },
});
export const latest = query({
  args: { token: v.string(), operational: v.optional(v.boolean()) },
  handler: async (ctx, { token, operational }) => {
    if (!await notificationAdminRead(ctx, token)) return [];
    const pageSize = 30;
    const maxRowsToScan = 300;
    // Read bounded windows, then present notifications in batches so a backlog
    // of superseded incidents cannot trigger a burst of hundreds of lookups.
    const recent = operational
      ? (await Promise.all([...operationalNotificationKinds.map(kind => ctx.db.query("admin_notifications")
        .withIndex("by_kind_read_created", q => q.eq("kind", kind).eq("read", false))
        .order("desc").take(60)), readRentalRequestAlerts(ctx)])).flat().sort((left, right) => right.createdAt - left.createdAt)
      : await ctx.db.query("admin_notifications").withIndex("by_read_created", q => q.eq("read", false))
        .order("desc").take(maxRowsToScan);
    const visible = await presentCurrentNotificationWindow(ctx, recent, pageSize);
    return groupAdminAlertCards(visible).slice(0, pageSize).map(group => group.alert);
  },
});

const operationalNotificationKinds = [
  "human_request", "verification_failure", "verification_archive", "identity_match", "checkout_failure",
  "deposit_refund_failure", "stripe_dispute", "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure",
  "rental_invoice_review", "membership_invoice_review", "membership_checkout_failure", "email_failure", "reminder_failure", "extension_alert_failure",
];

async function readRentalRequestAlerts(ctx: QueryCtx) {
  const batches = await Promise.all(RENTAL_REQUEST_ALERT_TITLES.map(title =>
    ctx.db.query("admin_notifications").withIndex("by_kind_read_title_created", q =>
      q.eq("kind", "renter_message").eq("read", false).eq("title", title)).order("desc").take(12),
  ));
  return batches.flat().filter(isReviewQueueAlert);
}

type PresentedNotification = Omit<Doc<"admin_notifications">, "accountId" | "bookingId"> & {
  accountId: Doc<"admin_notifications">["accountId"] | undefined;
  bookingId: Doc<"admin_notifications">["bookingId"] | undefined;
  conversationSummary: { question: string; answer: string } | undefined;
  ownershipChanged: boolean;
  rentalStage: string;
  renterName: string;
  accountControlTarget?: { accountId: string; email: string; controlId: "guest-rental-linking" | "verification"; bookingId?: string };
  rentalControlTarget?: { bookingId: string; action: AdminAlertRentalAction };
  requestMessageId?: Id<"messages">;
};

async function presentNotifications(ctx: QueryCtx, notifications: Doc<"admin_notifications">[]): Promise<PresentedNotification[]> {
    const currentNotifications = (await Promise.all(notifications.map(async notification => {
      return await currentAdminNotification(ctx, notification);
    }))).filter((notification): notification is Doc<"admin_notifications"> => notification !== null);
  const presented = await Promise.all(currentNotifications.map(async (n): Promise<PresentedNotification | null> => {
      let accountId = n.accountId, bookingId = n.bookingId;
      const ownershipChanged = !await notificationChatOwnershipValid(ctx, n);
      if (ownershipChanged) { accountId = undefined; bookingId = undefined; }
      if (n.kind === "gaffer_resume_failure") {
        const thread = await currentGafferResumeFailure(ctx, n.eventKey);
        if (!thread) return null;
        accountId = thread.accountId;
        bookingId = thread.bookingId;
      }
      const b = bookingId ? await ctx.db.get(bookingId) : null;
      const account = accountId ? await ctx.db.get(accountId) : null;
      const handledCurrent = n.kind !== "gaffer_handled" || await gafferHandledStillCurrent(ctx, n);
      let conversationSummary: { question: string; answer: string } | undefined;
      if (!ownershipChanged && handledCurrent && n.kind === "gaffer_handled" && n.eventKey.startsWith("gaffer-handled:")) {
        const botId = ctx.db.normalizeId("messages", n.eventKey.slice("gaffer-handled:".length));
        const job = botId ? await ctx.db.query("gaffer_alert_jobs").withIndex("by_bot_message", q => q.eq("botMessageId", botId)).first() : null;
        if (job && job.accountId === n.accountId && job.bookingId === n.bookingId) {
          const renter = await ctx.db.get(job.renterMessageId), bot = await ctx.db.get(job.botMessageId);
          if (renter?.sender === "renter" && bot?.sender === "bot" && renter.accountId === n.accountId && bot.accountId === n.accountId && renter.bookingId === n.bookingId && bot.bookingId === n.bookingId) {
            const excerpt = (value: string) => {
              const text = value.replace(/\s+/g, " ").trim();
              return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
            };
            conversationSummary = { question: excerpt(renter.text), answer: excerpt(bot.text) };
          }
        }
      }
      const renterName = account?.name?.trim() || b?.guestName?.trim();
      const body = ownershipChanged ? "This conversation is no longer available." : !handledCurrent ? "Gaffer answered. Open the conversation for the latest messages." : n.body;
      let accountControlTarget: PresentedNotification["accountControlTarget"];
      if (n.kind === "verification_failure") {
        if (account?.email && /^guest-claim(?:-email|-identity|-conflict)?:/.test(n.eventKey)) {
          accountControlTarget = { accountId: account._id, email: account.email, controlId: "guest-rental-linking" };
        } else if (b && n.eventKey.startsWith("didit-review:")) {
          const owner = await accountForRental(ctx, b);
          if (owner?.email && (!n.accountId || n.accountId === owner._id))
            accountControlTarget = { accountId: owner._id, email: owner.email, bookingId: b._id, controlId: "verification" };
        }
      }
      const rentalAction = ownerAlertWorkspaceAction(n);
      const rentalControlTarget: PresentedNotification["rentalControlTarget"] = b && rentalAction
        ? { bookingId: b._id, action: rentalAction }
        : undefined;
      let requestMessageId: PresentedNotification["requestMessageId"];
      if (n.kind === "renter_message" && isReviewQueueAlert(n)) {
        if (ownershipChanged || !b || !accountId || !n.eventKey.startsWith("renter-message:")) return null;
        const messageId = ctx.db.normalizeId("messages", n.eventKey.slice("renter-message:".length));
        if (!messageId) return null;
        // currentAdminNotification already checked this message against the rental, renter and pending request.
        requestMessageId = messageId;
      }
      return { ...n, body, accountId, bookingId, conversationSummary, accountControlTarget, rentalControlTarget, requestMessageId, ownershipChanged, rentalStage: b?.status ?? "general", renterName: ownershipChanged ? "Conversation unavailable" : renterName?.split(/\s+/)[0] || (bookingId || accountId ? "Renter" : "System alert") };
    }));
    return presented.filter((notification): notification is PresentedNotification => notification !== null);
}

async function currentExtensionPaymentAlert(ctx: QueryCtx, notification: Doc<"admin_notifications">) {
  if (notification.eventKey.startsWith("extension-applied-receipt-attention:")) {
    if (notification.kind !== "checkout_failure" || notification.emailThreadId) return null;
    const requestId = ctx.db.normalizeId("booking_change_requests", notification.eventKey.slice("extension-applied-receipt-attention:".length));
    const request = requestId && await ctx.db.get(requestId);
    if (!request || request.type !== "extend" || request.status !== "applied" || !request.stripePaymentLinkId ||
        request.bookingId !== notification.bookingId || request.accountId !== notification.accountId) return null;
    const booking = await ctx.db.get(request.bookingId);
    return booking && await confirmedPaidExtensionReceipt(ctx, booking, request) ? null : notification;
  }
  const event = /^extension-(settlement-attention|stock-conflict|refund-create-attention|refund-attention):([^:]+)(?::([^:]+))?$/.exec(notification.eventKey);
  if (!event) return undefined;
  const [, source, reference, refundReference] = event;
  const isRefundAlert = source === "refund-create-attention" || source === "refund-attention";
  if (notification.kind !== (isRefundAlert ? "deposit_refund_failure" : "checkout_failure") ||
      (source === "refund-attention" ? !refundReference : refundReference !== undefined)) return null;

  const requestId = ctx.db.normalizeId("booking_change_requests", reference);
  const request = requestId && await ctx.db.get(requestId);
  if (!request || request.type !== "extend" || request.bookingId !== notification.bookingId ||
      request.accountId !== notification.accountId) return null;
  if (refundReference && refundReference !== request.refundId) return null;

  if (request.status === "applied" || request.status === "refunded") {
    const booking = await ctx.db.get(request.bookingId);
    const paymentIntentId = request.paymentIntentId;
    const exactPayment = Boolean(booking && paymentIntentId && /^pi_[A-Za-z0-9_]+$/.test(paymentIntentId) &&
      paymentIntentId !== booking.stripePaymentIntentId);
    const cardDuePence = extensionCardDuePence(request);
    if (request.status === "applied") {
      if (exactPayment && cardDuePence !== null && cardDuePence > 0 && request.cardPaidPence === cardDuePence &&
          request.settlementKind === "stripe" && request.paidAt && request.settledAt &&
          Number.isSafeInteger(request.paidAt) && Number.isSafeInteger(request.settledAt) &&
          request.paidAt > 0 && request.settledAt >= request.paidAt && request.settledAt <= Date.now() &&
          booking?.extensionCharges?.some(charge => charge.requestId === request._id)) return null;
      return { ...notification, title: "Extension payment receipt needs review", body: "The extension is marked applied, but its payment could not be matched to the rental. Review the existing payment and booking before taking action." };
    }
    const receipt = request.refundEvidence;
    const expectedPence = request.refundExpectedPence ?? request.cardDuePence ?? cardDuePence;
    if (exactPayment && receipt && expectedPence !== null && Number.isSafeInteger(expectedPence) && expectedPence > 0 &&
        receipt.status === "succeeded" && receipt.currency === "gbp" && receipt.amountPence === expectedPence &&
        /^re_[A-Za-z0-9_]+$/.test(receipt.refundId) && receipt.refundId === request.refundId &&
        receipt.paymentIntentId === paymentIntentId &&
        (!request.refundCreatePaymentIntentId || request.refundCreatePaymentIntentId === paymentIntentId)) return null;
    return { ...notification, title: "Extension refund receipt needs review", body: "The extension is marked refunded, but its refund receipt could not be matched. Check the original payment and refund in Stripe before taking action." };
  }

  if (request.status === "refund_pending") {
    if (source === "refund-create-attention" && request.refundId) return null;
    if (!isRefundAlert) return { ...notification, title: "Extension refund pending", body: "The extension could not be applied. Its refund is pending, and the original return time still applies." };
  }
  return notification;
}

async function unresolvedLegacyVerificationLinks(ctx: QueryCtx, bookingId: Doc<"bookings">["_id"], accountId: Doc<"accounts">["_id"]) {
  const linked = await ctx.db.query("bookings").withIndex("by_verification_reused", q => q.eq("verificationReusedFrom", bookingId)).take(26);
  // An incomplete page cannot prove that all ambiguous links were repaired.
  return linked.length === 26 || linked.some(rental => rental.accountId === accountId &&
    ["pending_verification", "confirmed", "active"].includes(rental.status) &&
    rental.idVerifyStatus === "verified" && !rental.verificationReusedSourceSessionId);
}

/** Shared current-state gate for the inbox and notification delivery workers. */
function rentalReminderAlertCurrent(booking: Doc<"bookings">) {
  return ["confirmed", "active"].includes(booking.status) && !booking.cancellationDecision &&
    !booking.returnDecision && !booking.returnedAt && !booking.noHandoverClosureFence;
}

async function reviewEmailAlertCurrent(ctx: QueryCtx, booking: Doc<"bookings">, delivery: Doc<"rental_email_deliveries">) {
  if (booking.returnDecision?.sendReviewRequest === false || customerReviewGate(booking)) return false;
  const review = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", booking._id)).first();
  if (review) return false;
  const context = await reviewContext(ctx, booking);
  const recipient = delivery.recipientEmail?.trim().toLowerCase();
  return (!recipient || recipient === context.reviewRecipient.email) && !customerReviewGate(context) &&
    booking.reviewEligibilityFingerprint === reviewSettlementFingerprint(context);
}

export async function currentAdminNotification(ctx: QueryCtx, notification: Doc<"admin_notifications">): Promise<Doc<"admin_notifications"> | null> {
  const scannerOutage = /^chat-scanner:(unavailable|pdf-unavailable):(\d+)$/.exec(notification.eventKey);
  if (scannerOutage) {
    const monitor = await ctx.db.query("chat_scanner_monitor").withIndex("by_key", q => q.eq("key", "scanner")).first();
    const pdf = scannerOutage[1] === "pdf-unavailable";
    if (notification.kind !== "operational_alert" || process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_ENABLED !== "enabled" ||
        (pdf && process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_PDF_ENABLED !== "enabled") ||
        !monitor || (pdf && monitor.healthy !== true) || (pdf ? monitor.pdfIncident : monitor.incident) !== Number(scannerOutage[2])) return null;
  }
  const scannerRecovery = /^chat-scanner:(recovered|pdf-recovered):(\d+)$/.exec(notification.eventKey);
  if (scannerRecovery) {
    const monitor = await ctx.db.query("chat_scanner_monitor").withIndex("by_key", q => q.eq("key", "scanner")).first();
    const pdf = scannerRecovery[1] === "pdf-recovered";
    if (notification.kind !== "operational_alert" || process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_ENABLED !== "enabled" ||
        (pdf && process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_PDF_ENABLED !== "enabled") || !monitor || monitor.healthy !== true ||
        (pdf && monitor.pdfHealthy !== true) || (pdf ? monitor.pdfIncident !== undefined : monitor.incident !== undefined) ||
        (pdf ? monitor.pdfRecovered : monitor.recovered) !== Number(scannerRecovery[2])) return null;
  }
  if (notification.eventKey.startsWith("didit-replay-failure:")) {
    const inboxId = ctx.db.normalizeId("didit_webhook_inbox", notification.eventKey.slice("didit-replay-failure:".length));
    const event = inboxId ? await ctx.db.get(inboxId) : null;
    if (!event || event.sourceBookingId !== notification.bookingId || notification.kind !== "verification_failure" ||
        event.attempts < 3 || (event.status !== "pending" && event.status !== "processing")) return null;
  }
  if (notification.eventKey.startsWith("didit-replay-order:")) {
    const inboxId = ctx.db.normalizeId("didit_webhook_inbox", notification.eventKey.slice("didit-replay-order:".length));
    const event = inboxId ? await ctx.db.get(inboxId) : null;
    if (!event || event.sourceBookingId !== notification.bookingId || notification.kind !== "verification_failure") return null;
    if (event.status === "done") {
      const active = [];
      for (const status of ["pending", "processing", "failed"] as const) active.push(...await ctx.db.query("didit_webhook_inbox")
        .withIndex("by_session_status", q => q.eq("sessionId", event.sessionId).eq("status", status))
        .take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1));
      if (!active.some(peer => peer.eventAt === event.eventAt && peer.sourceBookingId === event.sourceBookingId)) return null;
    } else if (event.status !== "pending" && event.status !== "processing" && event.status !== "failed") return null;
    if (event.status !== "failed" && event.status !== "done") {
      const peers = await ctx.db.query("didit_webhook_inbox").withIndex("by_session_time", q =>
        q.eq("sessionId", event.sessionId).eq("eventAt", event.eventAt)).take(2);
      const completed = await ctx.db.query("didit_webhook_inbox").withIndex("by_session_status", q =>
        q.eq("sessionId", event.sessionId).eq("status", "done")).take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
      const failed = await ctx.db.query("didit_webhook_inbox").withIndex("by_session_status", q =>
        q.eq("sessionId", event.sessionId).eq("status", "failed")).take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
      if (!peers.some(peer => peer._id !== event._id) && completed.length <= DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION && failed.length <= DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION &&
          !completed.some(peer => peer.eventAt >= event.eventAt) && !failed.some(peer => peer.eventAt <= event.eventAt)) return null;
    }
  }
  if(notification.eventKey.startsWith("duplicate-checkout-approval:")) {
    const sessionId=notification.eventKey.slice("duplicate-checkout-approval:".length);
    const rows=await ctx.db.query("duplicate_checkout_refunds").withIndex("by_session",q=>q.eq("sessionId",sessionId)).take(2);
    if(rows.length!==1 || rows[0].bookingId!==notification.bookingId || rows[0].status!=="awaiting_approval")return null;
  }
  if(notification.eventKey.startsWith("duplicate-checkout-failed:")) {
    const sessionId=notification.eventKey.slice("duplicate-checkout-failed:".length);
    const rows=await ctx.db.query("duplicate_checkout_refunds").withIndex("by_session",q=>q.eq("sessionId",sessionId)).take(2);
    if(rows.length!==1 || rows[0].bookingId!==notification.bookingId || rows[0].status!=="failed")return null;
  }
  if (!await isCanonicalRmv2SyncIncidentNotification(ctx, notification) ||
      !await currentVerificationArchiveNotification(ctx, notification) ||
      !await currentStripeDisputeNotification(ctx, notification) ||
      !await currentIdentityFailureNotification(ctx, notification) ||
      !await currentRestrictedIdentityMatchNotification(ctx, notification) ||
      !await currentCaseIdentityNotification(ctx, notification) ||
      !await unmatchedRefundAlertStillCurrent(ctx, notification)) return null;
  const cancellationCreditRefund = await currentCancellationCreditRefundAlert(ctx, notification);
  if (cancellationCreditRefund !== undefined) return cancellationCreditRefund;
  const extensionPayment = await currentExtensionPaymentAlert(ctx, notification);
  if (extensionPayment !== undefined) return extensionPayment;
  const statementAlert = /^statement-email:([^:]+):(sent|uncertain|failed|\d+)$/.exec(notification.eventKey);
  const statementUnknown = /^return-statement-delivery-unknown:([^:]+)$/.exec(notification.eventKey);
  if (statementAlert || statementUnknown) {
    const bookingId = ctx.db.normalizeId("bookings", (statementAlert ?? statementUnknown)![1]);
    if (!bookingId || notification.bookingId !== bookingId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "returned" || !booking.returnStatement ||
        (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId)) return null;
    if (statementUnknown) return notification.kind === "email_failure" && booking.returnStatementEmailStatus === "delivery_unknown" && booking.returnStatementEmailAmbiguous === true ? notification : null;
    const outcome = statementAlert![2];
    if (outcome === "sent") return notification.kind === "email_sent" && booking.returnStatementEmailStatus === "sent" ? notification : null;
    if (notification.kind !== "email_failure" || !["failed", "sending"].includes(booking.returnStatementEmailStatus ?? "")) return null;
    const uncertain = booking.returnStatementEmailAmbiguous === true;
    if (outcome === "uncertain" && !uncertain || outcome === "failed" && uncertain) return null;
    if (/^\d+$/.test(outcome)) {
      const current = await ctx.db.query("admin_notifications").withIndex("by_event", q =>
        q.eq("eventKey", `statement-email:${bookingId}:${uncertain ? "uncertain" : "failed"}`)).first();
      if (current?.bookingId === bookingId && current.kind === "email_failure") return null;
    }
    // Older alerts used an attempt timestamp; present their current outcome.
    return { ...notification, title: uncertain ? "Return statement delivery uncertain" : "Return statement email needs attention",
      body: uncertain ? "The email provider did not confirm whether it accepted the return statement; retries remain protected by the same idempotency key." : "The provider rejected the return statement email; it remains retryable." };
  }
  if (notification.eventKey.startsWith("cancellation-receipt-mismatch:")) {
    if (notification.kind !== "checkout_failure" || !notification.bookingId || notification.accountId || notification.emailThreadId) return null;
    const jobId = ctx.db.normalizeId("rental_cancellations", notification.eventKey.slice("cancellation-receipt-mismatch:".length));
    const job = jobId && await ctx.db.get(jobId);
    if (!job || job.bookingId !== notification.bookingId || job.status !== "attention") return null;
    const booking = await ctx.db.get(job.bookingId);
    const quote = booking?.cancellationDecision?.quote;
    if (!quote || (cancellationReceiptAllocations(quote, job.receipts) && job.accountId === (await accountForRental(ctx, booking))?._id)) return null;
    return notification;
  }
  if (notification.kind === "booking_paid" && notification.eventKey.startsWith("paid:")) {
    const bookingId = ctx.db.normalizeId("bookings", notification.eventKey.slice("paid:".length));
    const booking = bookingId && bookingId === notification.bookingId ? await ctx.db.get(bookingId) : null;
    if (!booking || !["confirmed", "active"].includes(booking.status) || verificationNoticeBlocked(booking) ||
        !booking.stripePaymentIntentId || booking.currency !== "GBP" || booking.checkoutPaymentStatus === "no_payment_required") return null;
    const owner=await accountForRental(ctx,booking);
    if (!owner || owner._id !== notification.accountId || owner.blockedAt != null) return null;
    if (!await renterRentalActionReadyWithSource(ctx, booking)) {
      return { ...notification, title: "Paid rental needs a handover check", body: "Payment is recorded. Open the rental to check its current verification and stock before handover." };
    }
    if (booking.status === "active") return { ...notification, title: "Paid rental is on hire", body: "Payment is recorded. Open the rental for the current kit and return details." };
    return { ...notification, title: "Paid rental confirmed", body: "Payment, verification and stock checks passed. Open the rental for pickup or delivery details." };
  }
  if (notification.kind === "booking_cancelled" && notification.eventKey.startsWith("cancelled:")) {
    const bookingId = ctx.db.normalizeId("bookings", notification.eventKey.slice("cancelled:".length));
    const booking = bookingId && bookingId === notification.bookingId ? await ctx.db.get(bookingId) : null;
    if (booking?.status !== "cancelled") return null;
    const account = await accountForRental(ctx, booking);
    if ((account?._id ?? null) !== (notification.accountId ?? null)) return null;
    const settlementId = booking.cancellationDecision?.adminSettlementId;
    const [settlement, job] = await Promise.all([
      settlementId ? ctx.db.get(settlementId) : null,
      ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
    ]);
    if (settlementId && (!settlement || settlement.bookingId !== booking._id || (settlement.accountId && settlement.accountId !== account?._id))) return null;
    const receipts = job?.receipts ?? [];
    if (settlement?.holdStatus === "attention") return { ...notification, title: "Cancelled rental · card hold needs review", body: "Open the rental to check whether the card authorisation was released." };
    if (settlement?.providerStatus === "attention" || job?.status === "attention" || receipts.some(receipt => receipt.status === "failed")) {
      return { ...notification, title: "Cancelled rental · refund needs review", body: "Open the rental to reconcile the original card refund." };
    }
    if (settlement?.providerStatus === "awaiting_approval" || receipts.some(receipt => receipt.status === "awaiting_approval")) {
      return { ...notification, title: "Cancelled rental · refund awaits approval", body: "Open the rental to review the refund in Stripe." };
    }
    if (settlement?.providerStatus === "pending" || receipts.some(receipt => receipt.status !== "succeeded")) {
      return { ...notification, title: "Cancelled rental · refund processing", body: "The card refund is still processing. Open the rental for the latest status." };
    }
    if (settlement && settlement.state !== "settled") {
      return { ...notification, title: "Rental cancelled", body: "Open the rental to check the card hold and any account credit." };
    }
    return { ...notification, title: "Rental cancelled", body: "Open the rental for the recorded refund or account credit." };
  }
  const shadowRecovery = /^didit-shadow-(creation-unknown|decision-recovery):([^:]+):([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (shadowRecovery) {
    const [, reason, reference, binding, revision] = shadowRecovery;
    const id = ctx.db.normalizeId("didit_shadow_verifications", reference);
    const shadow = id && await ctx.db.get(id);
    if (notification.kind !== "verification_failure" || notification.emailThreadId || !shadow ||
        shadow.bookingId !== notification.bookingId || shadow.accountId !== notification.accountId) return null;
    if (reason === "creation-unknown") {
      if (revision !== undefined || shadow.state !== "unknown" || shadow.attemptId !== binding || shadow.sessionId) return null;
      return notification;
    }
    if (shadow.state !== "open" || !shadow.needsReconciliation || shadow.sessionId !== binding ||
        (revision === undefined ? (shadow.reconciledAt ?? 0) >= notification.createdAt || (shadow.providerEventAt ?? 0) > notification.createdAt
          : (shadow.providerEventRevision ?? 0) !== Number(revision))) return null;
    return { ...notification, title: "Proposed pickup verification check failed",
      body: "Open the Didit case to check the latest decision before changing the pickup date." };
  }
  if (notification.eventKey.startsWith("didit-shadow-review:")) {
    const review = /^didit-shadow-review:([^:]+):(manual_review|rejected)(?::(\d+))?$/.exec(notification.eventKey);
    if (!review || notification.kind !== "verification_failure" || notification.emailThreadId) return null;
    const [, reference, status, revision] = review;
    const shadowId = ctx.db.normalizeId("didit_shadow_verifications", reference);
    const shadow = shadowId && await ctx.db.get(shadowId);
    if (!shadow || shadow.state !== "open" || !shadow.sessionId || shadow.mappedStatus !== status ||
        shadow.reviewAlertRevision !== (revision === undefined ? undefined : Number(revision)) ||
        shadow.bookingId !== notification.bookingId || shadow.accountId !== notification.accountId) return null;
    const booking = await ctx.db.get(shadow.bookingId);
    const account = await accountForRental(ctx, booking);
    if (booking?.status !== "confirmed" || booking.cancellationDecision || booking.returnDecision ||
        account?._id !== shadow.accountId || account.blockedAt != null || account.activeDiditShadow !== shadowId ||
        booking.guestEmail !== shadow.contactEmail || booking.verificationRenewalProposal?.start !== shadow.proposalStart ||
        verificationProposalSnapshot(booking) !== shadow.snapshot) return null;
    return { ...notification, title: status === "rejected" ? "Proposed pickup verification declined" : "Proposed pickup verification needs review",
      body: "Check the Didit decision before changing the pickup date." };
  }
  const shadowUpdates = /^didit-shadow-(projection|revocation):([^:]+):(\d+)$/.exec(notification.eventKey);
  if (shadowUpdates) {
    const [, operation, reference, generation] = shadowUpdates;
    const job = operation === "projection" ? "projection" : "revocation";
    const id = ctx.db.normalizeId("didit_shadow_verifications", reference);
    const shadow = id && await ctx.db.get(id);
    if (notification.kind !== "verification_failure" || shadow?.state !== "promoted" ||
        shadow.bookingId !== notification.bookingId || shadow.accountId !== notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(shadow.bookingId);
    if (booking?.diditShadowSourceId !== shadow._id || booking.accountId !== shadow.accountId ||
        booking.diditSessionId !== shadow.sessionId) return null;
    if (shadow[`${job}Generation`] !== Number(generation) ||
        shadow[`${job}Revision`] !== (shadow.providerEventRevision ?? 0) ||
        (shadow[`${job}Attempts`] ?? 0) <= 5 ||
        shadow[`${job}DueAt`] !== undefined) return null;
  }
  const reuseRevocation = /^didit-reuse-revocation:([^:]+):(\d+)$/.exec(notification.eventKey);
  if (reuseRevocation) {
    const id = ctx.db.normalizeId("bookings", reuseRevocation[1]);
    const source = id && await ctx.db.get(id), job = source?.verificationReuseRevocation;
    if (notification.kind !== "verification_failure" || !source || source._id !== notification.bookingId || notification.emailThreadId ||
        (source.accountId ?? undefined) !== (notification.accountId ?? undefined) || !job ||
        job.generation !== Number(reuseRevocation[2]) || job.attempts <= 5 || job.dueAt !== undefined) return null;
  }
  const historicalVerification = /^historical-verification-(review|failed|projection-failed|revocation-failed|unbound):([^:]+):(\d+)(?::(true|false))?$/.exec(notification.eventKey);
  if (historicalVerification) {
    const [, reason, reference, revision, pending] = historicalVerification;
    const ledgerId = ctx.db.normalizeId("verification_source_sessions", reference);
    const source = ledgerId && await ctx.db.get(ledgerId);
    if (notification.kind !== "verification_failure" || !source ||
        source.eventRevision !== Number(revision) || source.bookingId !== notification.bookingId ||
        source.accountId !== notification.accountId || notification.emailThreadId) return null;
    const [booking, archive] = await Promise.all([ctx.db.get(source.bookingId), ctx.db.get(source.archiveId)]);
    const owner = await accountForRental(ctx, booking);
    if (owner?._id !== source.accountId || owner.email.trim().toLowerCase() !== source.bookingVendorEmail ||
        archive?.status === "deleted" || archive?.bookingId !== source.bookingId || archive.accountId !== source.accountId ||
        archive.sessionId !== source.sessionId || archive.retentionApprovedAt !== source.verifiedAt) return null;
    if (reason === "projection-failed") {
      if (pending === undefined || source.projectionPending !== (pending === "true") ||
          source.needsReconciliation !== source.projectionPending || source.projectionRevision !== Number(revision) ||
          (source.projectionAttempts ?? 0) <= 5 || source.projectionDueAt !== undefined) return null;
    } else {
      if (pending !== undefined || !source.needsReconciliation) return null;
      if (reason === "revocation-failed") {
        if (source.revocationRevision !== Number(revision) || (source.revocationAttempts ?? 0) <= 5 ||
            source.revocationDueAt !== undefined) return null;
      } else if (reason === "unbound") {
        if (!await unresolvedLegacyVerificationLinks(ctx, source.bookingId, source.accountId)) return null;
      } else {
        const exhausted = !!source.reconcileFailedAt && (source.reconcileAttempts ?? 0) >= 5 && source.reconcileDueAt === undefined;
        if (reason === "failed" ? !exhausted : exhausted) return null;
      }
    }
  }
  const originalVerification = /^original-verification-(binding-missing|recheck-failed):([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (originalVerification) {
    const [, reason, reference, revision] = originalVerification;
    const claimId = ctx.db.normalizeId("didit_later_handover_claims", reference);
    const claim = claimId && await ctx.db.get(claimId);
    if (notification.kind !== "verification_failure" || claim?.state !== "open" || !claim.originalSource ||
        claim.bookingId !== notification.bookingId || claim.accountId !== notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(claim.bookingId);
    const account = await accountForRental(ctx, booking);
    if (!booking || !verificationBookingOpen(booking.status) || account?._id !== claim.accountId ||
        account.email.trim().toLowerCase() !== claim.contactEmail) return null;
    const source = claim.originalSource;
    const sources = await ctx.db.query("verification_source_sessions")
      .withIndex("by_session", q => q.eq("sessionId", source.sessionId)).take(2);
    const entry = sources.length === 1 ? sources[0] : null;
    const exactEntry = entry && entry.bookingId === source.bookingId && entry.accountId === claim.accountId &&
      entry.archiveId === source.archiveId && entry.verifiedAt === source.verifiedAt ? entry : null;
    if (reason === "binding-missing") {
      if (revision !== undefined || exactEntry?.bookingVendorEmail === claim.contactEmail) return null;
    } else {
      if (revision === undefined || !exactEntry || claim.originalRecheckLedgerId !== exactEntry._id ||
          claim.originalRecheckRevision !== Number(revision) || (exactEntry.eventRevision ?? 0) !== Number(revision) ||
          !claim.originalRecheckFailedAt || (claim.originalRecheckAttempts ?? 0) < 5 || claim.originalRecheckDueAt) return null;
    }
  }
  const laterVerification = /^later-handover-(creation-unknown|provider-failed|provider-review|projection-failed|revocation-failed|unbound):([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (laterVerification) {
    const [, reason, reference, revision] = laterVerification;
    const claimId = ctx.db.normalizeId("didit_later_handover_claims", reference);
    const claim = claimId && await ctx.db.get(claimId);
    if (notification.kind !== "verification_failure" || !claim || claim.bookingId !== notification.bookingId ||
        claim.accountId !== notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(claim.bookingId);
    const account = await accountForRental(ctx, booking);
    if (account?._id !== claim.accountId || account.email.trim().toLowerCase() !== claim.contactEmail) return null;
    if (reason === "creation-unknown") {
      if (revision !== undefined || claim.state !== "unknown" || claim.sessionId ||
          account.activeDiditLaterHandover !== String(claim._id) || !booking || !verificationBookingOpen(booking.status)) return null;
    } else if (reason === "projection-failed" || reason === "revocation-failed" || reason === "unbound") {
      if (claim.state !== "promoted" || revision === undefined || claim.providerEventRevision !== Number(revision) ||
          booking?.diditLaterHandoverSourceId !== claim._id || booking.diditSessionId !== claim.sessionId) return null;
      if (reason === "projection-failed") {
        if (claim.needsReconciliation !== false || claim.projectionRevision !== Number(revision) ||
            (claim.projectionAttempts ?? 0) <= 5 || claim.projectionDueAt !== undefined) return null;
      } else if (reason === "unbound") {
        if (!await unresolvedLegacyVerificationLinks(ctx, claim.bookingId, claim.accountId)) return null;
      } else if (claim.revocationRevision !== Number(revision) || (claim.revocationAttempts ?? 0) <= 5 ||
          claim.revocationDueAt !== undefined) return null;
    } else {
      if (!claim.needsReconciliation || revision === undefined || claim.providerEventRevision !== Number(revision)) return null;
      if (reason === "provider-review") {
        if (claim.state !== "promoted" || claim.mappedStatus === "verified") return null;
      } else if (!["open", "promoted"].includes(claim.state) ||
          !claim.reconcileFailedAt || (claim.reconcileAttempts ?? 0) < 5 || claim.reconcileDueAt) return null;
    }
  }
  const refundNotice = /^(refund-email-contact-changed|refund-owner-changed|refund-status-conflict):([^:]+)$/.exec(notification.eventKey);
  if (refundNotice) {
    const [, reason, reference] = refundNotice;
    const refundId = ctx.db.normalizeId("rental_refunds", reference);
    const refund = refundId && await ctx.db.get(refundId);
    if (notification.kind !== "checkout_failure" || !refund || refund.bookingId !== notification.bookingId ||
        notification.accountId || notification.emailThreadId || !await ctx.db.get(refund.bookingId)) return null;
    if (reason === "refund-status-conflict") {
      if (!refund.refundStatusConflict) return null;
    } else {
      if ((!refund.expectedAccountId && refund.expectedRecipientEmail === undefined) || refund.status === "prepared" ||
          refund.refundStatusConflict || refund.refundAmbiguity) return null;
      if (refund.status === "succeeded" && refund.expectedRecipientEmail) {
        const deliveries = await ctx.db.query("rental_email_deliveries").withIndex("by_refund", q => q.eq("refundId", refund._id)).take(8);
        if (deliveries.some(delivery => delivery.kind === "refund_invoice" && delivery.bookingId === refund.bookingId &&
            delivery.recipientEmail === refund.expectedRecipientEmail && delivery.state === "sent" &&
            delivery.providerDeliveryStatus === "delivered")) return null;
      }
    }
  }
  const dateStockTransfer = /^rental-date-stock-transfer:([^:]+):(retry-limit|review)$/.exec(notification.eventKey);
  if (dateStockTransfer) {
    const [, operationId, reason] = dateStockTransfer;
    if (notification.kind !== "checkout_failure" || !notification.bookingId || notification.accountId || notification.emailThreadId) return null;
    const [operation, booking] = await Promise.all([
      ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", operationId)).unique(),
      ctx.db.get(notification.bookingId),
    ]);
    if (!operation || operation.bookingId !== booking?._id || booking.activeDateStockTransferId !== operationId) return null;
    if (reason === "review") {
      if (operation.status !== "review") return null;
    } else {
      if (operation.attempts < 12 || operation.leaseToken ||
          !["pending_prepare", "prepared", "commit_pending", "aborting"].includes(operation.status)) return null;
      return { ...notification, body: "Rental Manager stopped responding to this date change. Open the saved operation to check its status and retry the same change." };
    }
  }
  const signInConfiguration = /^account-signin-outbox-config:(signing_key_unavailable|fingerprint_unavailable|signing_key_rotated|fingerprint_rotated|resend_unavailable):(\d+)$/.exec(notification.eventKey);
  if (signInConfiguration) {
    const [, reason, day] = signInConfiguration;
    const now = Date.now();
    const today = Math.floor(now / 86_400_000);
    const signingKey = process.env.ACCOUNT_ACCESS_OUTBOX_KEY_V1;
    if (notification.kind !== "checkout_failure" || notification.bookingId || notification.accountId || notification.emailThreadId ||
        (Number(day) !== today && Number(day) !== today - 1)) return null;
    if (reason === "resend_unavailable") {
      if (now - notification.createdAt >= 86_400_000 || businessResendConfigured()) return null;
      if (process.env.ACCOUNT_ACCESS_SIGNIN_OUTBOX_ENABLED === "true" && valid32ByteKey(signingKey) &&
          canUseGmailTransactional(await ctx.db.query("gmail_connections").first())) return null;
    } else if (reason.endsWith("_rotated")) {
      // These warnings concern queued links whose one-hour lifetime has ended.
      if (now - notification.createdAt >= 60 * 60_000) return null;
    } else {
      if (now - notification.createdAt >= 86_400_000) return null;
      const key = reason === "signing_key_unavailable" ? signingKey : process.env.GMAIL_DELIVERY_FINGERPRINT_KEY;
      if (valid32ByteKey(key)) return null;
    }
    if (Number(day) < today) {
      const recent = await ctx.db.query("admin_notifications")
        .withIndex("by_event", q => q.eq("eventKey", `account-signin-outbox-config:${reason}:${today}`)).first();
      if (recent) return null;
    }
  }
  const rentalAccessDelivery = /^rental-access-email-uncertain:([^:]+):([^:]+)$/.exec(notification.eventKey);
  if (rentalAccessDelivery) {
    const bookingId = ctx.db.normalizeId("bookings", rentalAccessDelivery[1]);
    const claimId = ctx.db.normalizeId("account_access_links", rentalAccessDelivery[2]);
    if (notification.kind !== "email_failure" || !bookingId || !claimId || notification.bookingId !== bookingId || notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.accountAccessEmailClaimId !== claimId || !await currentUncertainRentalAccessClaim(ctx, booking)) return null;
  }
  const accountBootstrap = /^account-bootstrap:([^:]+)$/.exec(notification.eventKey);
  if (accountBootstrap) {
    const bookingId = ctx.db.normalizeId("bookings", accountBootstrap[1]);
    if (notification.kind !== "checkout_failure" || !bookingId || notification.bookingId !== bookingId ||
        notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(bookingId);
    if (booking?.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        booking.accountAccessRequired !== true || !hasValidPaidCheckoutTimestamp(booking) ||
        booking.cancellationDecision || booking.returnDecision || noHandoverClosureBlocksRentalTransition(booking) ||
        await paidVerificationRecipient(ctx, booking)) return null;
    return { ...notification, title: "Paid rental account needs attention",
      body: "Check the paid checkout email and linked account before sending a sign-in link." };
  }
  const listingRecovery = /^marketing-receipt-recovery:([^:]+)$/.exec(notification.eventKey);
  if (listingRecovery) {
    const operationId = ctx.db.normalizeId("marketing_save_operations", listingRecovery[1]);
    const operation = operationId && await ctx.db.get(operationId);
    if (notification.kind !== "checkout_failure" || notification.bookingId || notification.accountId || notification.emailThreadId ||
        operation?.state !== "pending" || (operation.recoveryAttempts ?? 0) < 12 ||
        operation.recoveryError !== "Manager receipt needs review." || operation.recoveryDueAt !== undefined) return null;
    return { ...notification, title: "Listing update needs review",
      body: "Open the saved listing changes in the marketing panel. Check the Rental Manager receipt before retrying." };
  }
  const diditConfiguration = /^didit-configuration:(\d+)$/.exec(notification.eventKey);
  if (diditConfiguration) {
    const now = Date.now();
    const alertDay = Number(diditConfiguration[1]);
    const today = Math.floor(now / 86_400_000);
    if (notification.kind !== "verification_failure" || notification.bookingId || notification.accountId || notification.emailThreadId ||
        readDiditConfiguration() || (alertDay !== today && alertDay !== today - 1) || now - notification.createdAt >= 86_400_000) return null;
    if (alertDay < today) {
      const recent = await ctx.db.query("admin_notifications")
        .withIndex("by_event", q => q.eq("eventKey", `didit-configuration:${today}`)).first();
      if (recent) return null;
    }
  }
  const checkoutStockSync = /^checkout-stock-sync:(\d+)$/.exec(notification.eventKey);
  if (checkoutStockSync) {
    if (notification.kind !== "checkout_failure" || notification.bookingId || notification.accountId || notification.emailThreadId) return null;
    const stock = await ctx.db.query("manager_checkout_stock").withIndex("by_key", q => q.eq("key", "website")).unique();
    if (!stock || stock.revision !== Number(checkoutStockSync[1]) || stock.deliveredRevision === stock.revision || stock.attempts < 12) return null;
    const error = stock.error;
    if (error === "http_401" || error === "http_403") return {
      ...notification, title: "Rental Manager rejected the stock connection",
      body: "Check that both services use the same stock sync credentials.",
    };
    if (error === "http_404" || error === "http_405") return {
      ...notification, title: "Rental Manager stock endpoint unavailable",
      body: "Check the configured stock sync address and that Rental Manager accepts stock updates there.",
    };
    if (error === "invalid_receipt") return {
      ...notification, title: "Rental Manager could not confirm the stock update",
      body: "Check the most recent receipt in Rental Manager. It must match the checkout stock revision.",
    };
    return { ...notification, title: "Checkout stock sync needs attention",
      body: "Rental Manager has not acknowledged the latest checkout stock update. Check the stock connection and its most recent receipt." };
  }
  const diditWebhookRejected = /^didit-webhook-rejected:(configuration|signature|timestamp|provider_context|payload|booking_binding):([^:]+):(\d+)$/.exec(notification.eventKey);
  if (diditWebhookRejected) {
    const [, reason, reference] = diditWebhookRejected;
    if (notification.kind !== "verification_failure" || notification.emailThreadId ||
        Date.now() - notification.createdAt >= 60 * 60_000) return null;
    if (reference === "global") {
      if (notification.bookingId || notification.accountId) return null;
    } else {
      const bookingId = ctx.db.normalizeId("bookings", reference);
      if (reason !== "booking_binding" || !bookingId || bookingId !== notification.bookingId) return null;
      const booking = await ctx.db.get(bookingId);
      if (!booking || !verificationBookingOpen(booking.status) || booking.verificationProvider !== "didit" ||
          ((await accountForRental(ctx, booking))?._id ?? null) !== (notification.accountId ?? null)) return null;
      if (booking.idVerifyStatus === "verified" && booking.diditProviderStatus === "Approved" &&
          (booking.diditEventAt ?? 0) > notification.createdAt) return null;
    }
  }
  const priceRefundLock = /^price-refund-(unlocked|lock-restored):([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (priceRefundLock) {
    const [, state, reference, generation] = priceRefundLock;
    const id = ctx.db.normalizeId("rental_price_adjustments", reference);
    const adjustment = id && await ctx.db.get(id);
    if (notification.kind !== "checkout_failure" || notification.accountId || notification.emailThreadId ||
        !adjustment || !["refund_pending", "refund_review"].includes(adjustment.status) ||
        adjustment.refundReceipt?.status === "succeeded" ||
        (adjustment.refundLockAlertGeneration ?? 0) !== Number(generation ?? 0)) return null;
    const booking = await ctx.db.get(adjustment.bookingId);
    if (notification.bookingId !== booking?._id) return null;
    if (state === "unlocked") {
      if (!adjustment.refundLockAlertOpen || booking?.activePriceAdjustmentId === adjustment._id) return null;
    } else if (adjustment.refundLockAlertOpen || booking?.activePriceAdjustmentId !== adjustment._id) {
      return null;
    }
  }
  const returnRecovery = /^deposit-return-recovery:([^:]+):(\d+)$/.exec(notification.eventKey);
  if (returnRecovery) {
    const bookingId = ctx.db.normalizeId("bookings", returnRecovery[1]);
    const booking = bookingId && await ctx.db.get(bookingId);
    const decision = booking && booking.returnDecision;
    if (!booking || booking._id !== notification.bookingId || !decision ||
        decision.startedAt !== Number(returnRecovery[2]) || booking.status === "cancelled") return null;
    const cashPolicy = hasCashDepositPolicy(booking.securityPolicyVersion) || decision.legacyRefundTracked;
    const capturedRefund = !cashPolicy && (decision.capturedHoldRefunds?.length ?? 0) > 0;
    if (notification.kind !== (cashPolicy || capturedRefund ? "deposit_refund_failure" : "checkout_failure")) return null;
    if (booking.status !== "returned" || !booking.actualReturnedAt || !booking.returnStatement) return notification;
    try {
      if (cashPolicy) return booking.depositRefunded && depositRefundProjection(booking).state === "succeeded" ? null : notification;
      if (capturedRefund) return capturedHoldRefundProjection(booking).state === "succeeded" ? null : notification;
    } catch { return notification; }
    if (booking.depositHoldRenewalIntentId || booking.depositHoldPreviousIntentIds?.length) return notification;
    if (booking.depositHoldStatus === "released" || booking.depositHoldStatus === "canceled") return null;
    return !booking.stripeDepositIntentId && isSavedCardRental(booking) && booking.savedCardStatus === "closed" ? null : notification;
  }
  const swapAcknowledgement = /^swap-acknowledgement-review:([^:]+)$/.exec(notification.eventKey);
  const swapStockAudit = /^swap-stock-audit:([^:]+):(risk|unavailable|eligibility)$/.exec(notification.eventKey);
  if (swapAcknowledgement || swapStockAudit) {
    if (notification.kind !== "checkout_failure") return null;
    const receiptId = swapStockAudit && ctx.db.normalizeId("swap_stock_applied_receipts", swapStockAudit[1]);
    const swapId = swapAcknowledgement && ctx.db.normalizeId("rental_item_swaps", swapAcknowledgement[1]);
    const receipt = receiptId ? await ctx.db.get(receiptId) : swapId ? await ctx.db.query("swap_stock_applied_receipts")
      .withIndex("by_swap", q => q.eq("swapId", swapId)).unique() : null;
    if (!receipt || receipt.bookingId !== notification.bookingId) return null;
    const [booking, swap] = await Promise.all([ctx.db.get(receipt.bookingId), ctx.db.get(receipt.swapId)]);
    if (!booking || !swap || swap.bookingId !== receipt.bookingId || swap.accountId !== notification.accountId ||
        ["returned", "cancelled"].includes(booking.status)) return null;
    const confirmed = receipt.deliveryState === "acknowledged" && receipt.confirmationSentAt &&
      receipt.stockRisk === false && booking.activeItemSwapId !== swap._id;
    if (swapAcknowledgement && confirmed) return null;
    if (swapStockAudit && receipt.stockRisk === false && receipt.auditAttempts === 0 &&
        booking.activeItemSwapId !== swap._id) return null;
    return notification;
  }
  const refundedSwapReview = /^swap-refund-application(-exhausted)?:([^:]+)$/.exec(notification.eventKey);
  if (refundedSwapReview) {
    const swapId = ctx.db.normalizeId("rental_item_swaps", refundedSwapReview[2]);
    const swap = swapId && await ctx.db.get(swapId);
    if (notification.kind !== "checkout_failure" || !swap || swap.bookingId !== notification.bookingId ||
        swap.accountId !== notification.accountId || notification.emailThreadId || swap.status !== "review" || !swap.refundJobId) return null;
    const [booking, refund] = await Promise.all([ctx.db.get(swap.bookingId), ctx.db.get(swap.refundJobId)]);
    if (!booking || booking.activeItemSwapId !== swap._id || (await accountForRental(ctx, booking))?._id !== swap.accountId ||
        refund?.bookingId !== swap.bookingId || refund.requestId !== `swap-${swap._id}` ||
        refund.expectedAccountId !== swap.accountId || refund.status !== "succeeded" || refund.refundStatusConflict ||
        refund.refundAmbiguity || refund.amountPence !== -swap.quote.deltaPence) return null;
    const exhausted = (swap.reconcileAttempts ?? 0) >= 3 && swap.reconcileAfter === undefined;
    if (refundedSwapReview[1] ? !exhausted : exhausted || !swap.reconcileAfter) return null;
  }
  const swapCompensation = /^swap-(compensation|refund-stock-claim|compensated-release):([^:]+)$/.exec(notification.eventKey);
  if (swapCompensation) {
    const [, reason, reference] = swapCompensation;
    const swapId = ctx.db.normalizeId("rental_item_swaps", reference);
    const swap = swapId && await ctx.db.get(swapId);
    if (notification.kind !== "checkout_failure" || !swap || swap.bookingId !== notification.bookingId ||
        swap.accountId !== notification.accountId || notification.emailThreadId || !swap.compensationStartedAt) return null;
    const booking = await ctx.db.get(swap.bookingId);
    if (!booking || booking.activeItemSwapId !== swap._id ||
        (await accountForRental(ctx, booking))?._id !== swap.accountId) return null;
    const refundComplete = swap.status === "refunded" && swap.compensationReceipt?.status === "succeeded";
    if (reason === "compensation") {
      if (refundComplete || !["refund_compensating", "review"].includes(swap.status)) return null;
    } else {
      if (!refundComplete) return null;
      const release = await ctx.db.query("swap_stock_operations")
        .withIndex("by_swap_operation", q => q.eq("swapId", swap._id).eq("operation", "releaseCompensated")).unique();
      if (release?.state === "confirmed" && release.receipt?.state === "compensated_released") return null;
      const bridgeNotice = await ctx.db.query("admin_notifications")
        .withIndex("by_event", q => q.eq("eventKey", `swap-compensated-release:${swap._id}`)).first();
      if (reason === "refund-stock-claim" && bridgeNotice) return null;
      return { ...notification, title: "Refunded equipment stock is still held",
        body: "The refund succeeded. Check the original Rental Manager stock release before offering this equipment again." };
    }
  }
  const additionStock = /^addition-stock-(window|marker):([^:]+)$/.exec(notification.eventKey);
  if (additionStock) {
    const [, warning, reference] = additionStock;
    if (notification.kind !== "checkout_failure" || !notification.bookingId || notification.accountId || notification.emailThreadId) return null;
    const booking = await ctx.db.get(notification.bookingId);
    if (!booking || !["confirmed", "active"].includes(booking.status)) return null;
    if (warning === "window") {
      if (booking._id !== ctx.db.normalizeId("bookings", reference) || await checkMixedAdditionStock(ctx, booking, 25) === false) return null;
    } else {
      const additionId = ctx.db.normalizeId("rental_additions", reference);
      const addition = additionId && await ctx.db.get(additionId);
      if (!addition || addition.bookingId !== booking._id || addition.status !== "applied") return null;
      const reservations = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(101);
      if (reservations.length <= 100 && !reservations.some(row => row.source === "site" &&
          ["confirmed", "active"].includes(row.status) && row.externalRef === `addition:${addition._id}`)) return null;
    }
  }
  const additionRecovery = /^addition-(paid-recovery|session-recovery|withdrawal-recovery|refund-review):([^:]+)$/.exec(notification.eventKey);
  if (additionRecovery) {
    const [, source, reference] = additionRecovery;
    const additionId = ctx.db.normalizeId("rental_additions", reference);
    const addition = additionId && await ctx.db.get(additionId);
    if (notification.kind !== (source === "refund-review" ? "deposit_refund_failure" : "checkout_failure") ||
        !addition || addition.bookingId !== notification.bookingId) return null;

    if (source === "refund-review") {
      return addition.status === "refund_review" && addition.withdrawalRequestedAt &&
        addition.paymentIntentId && !addition.withdrawalRefundId ? notification : null;
    }
    if (source !== "paid-recovery") {
      return addition.recoveryNeedsReview && !addition.sessionId &&
        !["applied", "applied_draft", "refunded", "expired"].includes(addition.status) &&
        (source === "withdrawal-recovery") === Boolean(addition.withdrawalRequestedAt) ? notification : null;
    }
    if (!addition.paidRecoveryAlertedAt) return null;
    const invoice = addition.supplementalInvoice;
    if (addition.status === "applied" && invoice && invoice.additionId === addition._id &&
        invoice.bookingId === addition.bookingId && addition.paymentIntentId &&
        invoice.paymentIntentId === addition.paymentIntentId && addition.sessionId &&
        invoice.sessionId === addition.sessionId && invoice.cardPaidPence === addition.cardPaidPence) return null;
    if (addition.status === "applied_draft") {
      const booking = await ctx.db.get(addition.bookingId);
      if (booking && addition.sessionId && addition.paymentIntentId && booking.stripeCheckoutSessionId === addition.sessionId &&
          booking.stripePaymentIntentId === addition.paymentIntentId && booking.checkoutPaymentStatus === "paid" &&
          booking.checkoutPaymentAmountPence === addition.cardPaidPence) return null;
    }
    if (addition.status === "refunded" && addition.withdrawalRefundId && addition.withdrawalRefundStatus === "succeeded") return null;
    if (addition.withdrawalRequestedAt) return { ...notification, title: "Paid item withdrawal needs checking",
      body: "The item will not be added while withdrawal is underway. Check the existing payment and refund before taking action." };
    if (["applied", "applied_draft", "refunded", "expired"].includes(addition.status)) return {
      ...notification, title: "Item payment receipt needs review",
      body: "The equipment change is closed, but its payment or refund receipt could not be matched. Check the existing payment before taking action.",
    };
    return notification;
  }
  const extensionRecovery = /^extension-(session-uncertain|discovery-attention|credit-expiry|credit-missing-expiry):([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (extensionRecovery) {
    const [, source, reference, generation] = extensionRecovery;
    const requestId = ctx.db.normalizeId("booking_change_requests", reference);
    const request = requestId && await ctx.db.get(requestId);
    if (notification.kind !== "checkout_failure" || !request || request.type !== "extend" ||
        request.bookingId !== notification.bookingId || request.accountId !== notification.accountId) return null;
    if (source === "session-uncertain") return request.status === "approved" && !request.stripePaymentLinkId && request.sessionDiscoveryAttentionAt ? notification : null;
    if (source === "discovery-attention") {
      if (request.status !== "approved" || !request.ownershipInvalidatedAt || request.stripePaymentLinkId ||
          !request.invalidatedDiscoveryAttention || (request.invalidatedDiscoveryGeneration ?? 0) !== Number(generation)) return null;
      return notification;
    }

    const reservations = await ctx.db.query("rental_credit_reservations").withIndex("by_operation", q =>
      q.eq("operationType", "extension").eq("operationId", request._id)).take(2);
    const reservation = reservations[0];
    if (reservations.length !== 1 || reservation._id !== request.creditReservationId ||
        reservation.accountId !== request.accountId || reservation.bookingId !== request.bookingId ||
        reservation.amountPence !== request.creditAppliedPence) return notification;
    try { assertRentalCreditReservationIntegrity(reservation); }
    catch { return notification; }
    if (request.status === "expired" || request.status === "declined" || request.status === "withdrawn") {
      return reservation.state === "released" && reservation.releasedAt ? null : notification;
    }
    if (source === "credit-missing-expiry" && Number.isSafeInteger(request.expiresAt) &&
        reservation.expiresAt === request.expiresAt) return null;
    return notification;
  }
  if (notification.kind === "renter_message" && !notification.emailThreadId &&
      ["New rental message", "New support message"].includes(notification.title) && notification.eventKey.startsWith("renter-message:")) {
    const messageId = ctx.db.normalizeId("messages", notification.eventKey.slice("renter-message:".length));
    const message = messageId && await ctx.db.get(messageId);
    if (!message || message.sender !== "renter" || message.accountId !== notification.accountId ||
        message.bookingId !== notification.bookingId || message.readByOwner) return null;
    const thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", q =>
      q.eq("accountId", message.accountId).eq("bookingId", message.bookingId)).first();
    if (thread?.ownerReadAt != null && (thread.ownerReadAt > message.at ||
        (thread.ownerReadAt === message.at && (thread.ownerReadCreationTime == null || thread.ownerReadCreationTime >= message._creationTime)))) return null;
  }
  if (notification.kind === "renter_message" && notification.bookingId &&
      isReviewQueueAlert(notification) && notification.eventKey.startsWith("renter-message:")) {
    const messageId = ctx.db.normalizeId("messages", notification.eventKey.slice("renter-message:".length));
    const message = messageId && await ctx.db.get(messageId);
    if (!message || message.sender !== "renter" || message.accountId !== notification.accountId ||
        message.bookingId !== notification.bookingId) return null;
    if (message.meta?.type === "rental_change_request") {
      const requests = await ctx.db.query("rental_change_requests").withIndex("by_message", q =>
        q.eq("messageId", message._id)).take(2);
      if (requests.length !== 1) return null;
      const request = requests[0];
      if (request.accountId !== message.accountId || request.bookingId !== message.bookingId ||
          request.kind !== message.meta.kind || request.status && request.status !== "pending") return null;
      const booking = await ctx.db.get(request.bookingId);
      const owner = booking ? await accountForRental(ctx, booking) : null;
      if (!booking || owner?._id !== request.accountId) return null;
      if (request.kind === "refund") {
        const cleanReturn = await completedCleanReturnForRefund(ctx, booking);
        if (hasBlockingRentalOperation(booking, cleanReturn) || !await paidRefundReviewReady(ctx, booking, cleanReturn)) return null;
        return {...notification, body: "Review the original payment and the renter’s request in chat."};
      }
      if (["cancelled", "declined", "expired", "returned"].includes(booking.status) ||
          booking.cancellationDecision || booking.returnDecision) return null;
      if (booking.status === "active" && request.kind === "items") return null;
      const { requestedHandover, requestedStart, requestedEnd } = request;
      if (request.kind === "handover") {
        if (!requestedHandover || !isAllowedReturnTime(requestedHandover.time) || !request.requestedSnapshot ||
            hasBlockingRentalOperation(booking)) return null;
        const { kind, time, lineIndexes } = requestedHandover;
        if (kind === "pickup" && (booking.status !== "confirmed" || booking.pickedUpAt != null)) return null;
        const activeReturn = kind === "return" && owner.blockedAt == null && owner.emailVerificationRequired !== true && activeReturnTimeRequestReady(booking);
        if (!activeReturn && !await renterRentalActionReadyWithSource(ctx, booking)) return null;
        if (request.expectedItemKeys && !await itemSelectionMatches(booking.lineItems, lineIndexes, request.expectedItemKeys)) return null;
        const lines = bookingStockLines(booking);
        if (!lineIndexes.length || new Set(lineIndexes).size !== lineIndexes.length ||
            lineIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || !lines[index]) ||
            lineIndexes.every(index => (kind === "pickup" ? lines[index].pickupTime : lines[index].returnTime) === time)) return null;
        return {...notification, body: `${kind === "pickup" ? "Pickup" : "Return"} requested at ${time} London time.`};
      }
      if (request.kind === "dates") {
        if (typeof requestedStart !== "number" || typeof requestedEnd !== "number" ||
            !await currentRenterDateRequest(ctx, booking, request)) return null;
        const start = new Date(requestedStart), end = new Date(requestedEnd);
        if (Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && requestedEnd >= requestedStart) {
          const date = new Intl.DateTimeFormat("en-GB", {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
          return {...notification, body: `Requested dates: ${date.formatRange(start, end)}.`};
        }
      }
      if (request.kind === "delivery") {
        const legs = request.requestedDeliveryLegs;
        if (!legs || !rentalDeliveryRequestRouteAvailable(booking, legs) ||
            hasBlockingRentalOperation(booking) || !await renterRentalActionReadyWithSource(ctx, booking)) return null;
        const service = {one_way:"One-way delivery",round_trip:"Delivery and collection",collection_only:"Courier collection"}[legs];
        return {...notification, body: `${service} requested. Review the route in chat.`};
      }
      if (request.kind === "cancel") {
        if (booking.status === "active") {
          return {...notification, body: "The rental has started. Open the conversation to arrange an early return."};
        }
        try {
          assertCancellationRequestCurrent(booking, request, request.cancellationChoice);
          if (request.creditOfferId) {
            const offer = await ctx.db.get(request.creditOfferId);
            if (!offer || offer.accountId !== request.accountId || offer.status !== "offered") throw Error("Offer is no longer available.");
            assertCreditOffer(offer, booking);
          }
        } catch {
          return {...notification, body: "The original cancellation option no longer applies. Ask the renter to review their current options in chat."};
        }
        if (request.cancellationChoice === "credit" || request.cancellationKindAtRequest === "store_credit")
          return {...notification, body: request.cancellationChoice === "credit"
            ? "The renter selected account credit." : "The accepted terms provide account credit for this request."};
        if (request.cancellationKindAtRequest === "no_refund")
          return {...notification, body: "The accepted terms provide no refund or credit for this request."};
        if (request.cancellationChoice === "refund")
          return {...notification, body: "The renter requested a refund to their payment method."};
      }
      if (request.kind === "items") {
        const selected = resolveRequestedItemIndexes(request.requestedItems, booking.lineItems ?? []);
        if (!selected) return null;
        const count = selected.length;
        return {...notification, body: `Change requested for ${count} ${count === 1 ? "listing" : "listings"}.`};
      }
    } else if (message.meta?.kind === "extension_request" && typeof message.meta.requestId === "string") {
      const requestId = ctx.db.normalizeId("booking_change_requests", message.meta.requestId);
      const request = requestId && await ctx.db.get(requestId);
      if (!request || request.type !== "extend" || request.accountId !== message.accountId ||
          request.bookingId !== notification.bookingId || request.status !== "pending") return null;
      const booking = await ctx.db.get(request.bookingId);
      if (!await renterExtensionReviewIsCurrent(ctx, booking, request)) return null;
      if (Number.isSafeInteger(request.extraDays) && (request.extraDays ?? 0) > 0) {
        const days = request.extraDays;
        return {...notification, body: `${days} extra ${days === 1 ? "day" : "days"} requested. Original return still applies.`};
      }
    } else if (message.meta?.kind === "equipment_addition_enquiry") {
      const booking = await ctx.db.get(notification.bookingId);
      if (!booking || !["pending_verification", "confirmed", "active"].includes(booking.status) ||
          booking.cancellationDecision || booking.returnDecision || booking.accountId !== message.accountId) return null;
      let entries: Awaited<ReturnType<typeof equipmentEnquiryForBooking>>;
      try {
        entries = await equipmentEnquiryForBooking(ctx, booking, message._id);
      } catch { return null; }
      const currentEntries = entries.filter(entry => equipmentEnquiryDatesCurrent(booking, entry));
      if (!currentEntries.length) return null;
      const history = await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(101);
      if (history.length <= 100) {
        const quoteIds = new Set(history.filter(row => row.enquiryMessageId === message._id).map(row => row.requestId));
        if (quoteIds.size >= currentEntries.length &&
            (await Promise.all(currentEntries.map(entry => equipmentEnquiryRequestId(message._id, entry)))).every(id => quoteIds.has(id))) return null;
      }
    } else if (message.meta?.kind === "active_replacement_enquiry") {
      const booking = await ctx.db.get(notification.bookingId);
      if (!booking || !await currentActiveReplacementEnquiry(ctx, booking, message)) return null;
    } else if (message.meta?.kind === "active_exchange_interest") {
      const exchangeId = typeof message.meta.exchangeId === "string" ? ctx.db.normalizeId("active_exchange_proposals", message.meta.exchangeId) : null;
      const [booking, exchange] = await Promise.all([ctx.db.get(notification.bookingId), exchangeId ? ctx.db.get(exchangeId) : null]);
      if (!booking || booking.status !== "active" || booking.cancellationDecision || booking.returnDecision ||
          !exchange || exchange.status !== "accepted" || exchange.bookingId !== booking._id || exchange.accountId !== message.accountId) return null;
      const settled = await ctx.db.query("active_exchange_adjustment_receipts").withIndex("by_proposal", q => q.eq("proposalId", exchange._id)).first();
      if (settled?.bookingId === booking._id && settled.accountId === message.accountId) return null;
    } else return null;
  }
  const guestClaim = /^guest-claim(?:-(email|identity|conflict))?:([^:]+):(\d+)$/.exec(notification.eventKey);
  if (guestClaim) {
    const [, reason, reference, generation] = guestClaim;
    const jobId = ctx.db.normalizeId("guest_rental_claim_jobs", reference);
    const job = jobId && await ctx.db.get(jobId);
    if (notification.kind !== "verification_failure" || notification.bookingId || notification.emailThreadId ||
        !job || job.state !== "review" || job.generation !== Number(generation) ||
        job.accountId !== notification.accountId) return null;
    const account = await ctx.db.get(job.accountId);
    if (!account || account.blockedAt != null || !account.emailVerifiedAt || account.emailVerificationRequired) return null;
    return {
      ...notification,
      title: "Guest rentals need linking",
      body: reason === "email" ? "The verified email changed. Check the account, then retry linking from the customer profile."
        : reason === "identity" ? "More than one account matches the email. Resolve the ownership before retrying."
          : reason === "conflict" ? "Some guest rentals have conflicting ownership records. Review them before retrying."
            : "Automatic linking ran out of retries. Open the customer profile to retry.",
    };
  }
  if (isAggregateCheckoutFailure(notification)) {
    if (Date.now() - notification.createdAt >= 15 * 60_000) return null;
    return { ...notification, bookingId: undefined, accountId: undefined, emailThreadId: undefined };
  }
  const checkoutSessionFailure = /^checkout-session-failed:([^:]+)$/.exec(notification.eventKey);
  if (checkoutSessionFailure) {
    const bookingId = ctx.db.normalizeId("bookings", checkoutSessionFailure[1]);
    if (notification.kind !== "checkout_failure" || !bookingId || notification.bookingId !== bookingId) return null;
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_payment" || booking.stripeCheckoutSessionId || booking.cancellationDecision) return null;
    return { ...notification, body: "No payment session is linked to this rental. Check Stripe for an existing session before asking the renter to try again." };
  }
  const savedCardRecovery = /^saved-card-recovery:([^:]+)$/.exec(notification.eventKey);
  if (savedCardRecovery) {
    const bookingId = ctx.db.normalizeId("bookings", savedCardRecovery[1]);
    if (notification.kind !== "checkout_failure" || !bookingId || notification.bookingId !== bookingId) return null;
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_verification" || !hasValidPaidCheckoutTimestamp(booking) ||
        !isSavedCardRental(booking) || booking.savedCardStatus === "saved" || booking.cancellationDecision ||
        booking.returnDecision || noHandoverClosureBlocksRentalTransition(booking) ||
        notification.accountId && booking.accountId !== notification.accountId) return null;
  }
  const unappliedDelivery = /^delivery-payment-unapplied:([^:]+):(cs_[^:]+)$/.exec(notification.eventKey);
  if (unappliedDelivery) {
    const quoteId = ctx.db.normalizeId("rental_delivery_quotes", unappliedDelivery[1]);
    const quote = quoteId && await ctx.db.get(quoteId);
    if (notification.kind !== "checkout_failure" || !quote || quote.bookingId !== notification.bookingId ||
        quote.accountId !== notification.accountId || quote.checkoutSessionId !== unappliedDelivery[2] ||
        quote.acceptedAt == null || !quote.paymentReviewRequired) return null;
    if (quote.status === "paid") {
      if (await confirmedDeliverySettlementReceipt(ctx, quote)) return null;
      return { ...notification, body: "The delivery payment is marked paid, but its settlement receipt could not be matched. Check the rental and payment before resolving." };
    }
  }
  const orphanHold = /^orphan-inventory-hold:([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
  if (orphanHold) {
    if (notification.kind !== "checkout_failure") return null;
    const holdId = ctx.db.normalizeId("reservations", orphanHold[1]);
    const hold = holdId && await ctx.db.get(holdId);
    if (!hold || hold.source !== "site" || hold.status !== "hold" || !hold.orphanAlertActive ||
        (hold.orphanAlertGeneration ?? 0) !== Number(orphanHold[2] ?? 0) ||
        hold.bookingId && await ctx.db.get(hold.bookingId)) return null;
  }
  // Keep the inbox and final delivery checks on the same conversation state.
  if (!await gafferHandledStillCurrent(ctx, notification)) return null;
  if (notification.kind === "human_request" && !notification.emailThreadId &&
      notification.accountId && notification.handoffGeneration !== undefined) {
    const thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", q =>
      q.eq("accountId", notification.accountId!).eq("bookingId", notification.bookingId),
    ).first();
    if (!thread?.escalated || (thread.gafferGeneration ?? 0) !== notification.handoffGeneration) return null;
  }
  if (notification.kind === "renter_message" && notification.emailThreadId && notification.eventKey.startsWith("email-inbound:")) {
    const inboundId = ctx.db.normalizeId("email_messages", notification.eventKey.slice("email-inbound:".length));
    if (!inboundId) return null;
    const [thread, inbound] = await Promise.all([ctx.db.get(notification.emailThreadId), ctx.db.get(inboundId)]);
    if (!thread || !inbound || (thread.lastInboundMessageId ?? thread.latestInboundMessageId) !== inboundId ||
        !thread.unreadOwner || inbound.threadId !== thread._id || inbound.direction !== "in" ||
        thread.email.trim().toLowerCase() !== inbound.sender.trim().toLowerCase()) return null;
  }
  if (notification.kind === "human_request" && notification.emailThreadId) {
    const emailHandoff = /^(?:email-inbound|email-human-request):([^:]+)$/.exec(notification.eventKey);
    if (emailHandoff) {
      const inboundId = ctx.db.normalizeId("email_messages", emailHandoff[1]);
      const active = inboundId ? await activeEmailHumanRequest(ctx, inboundId) : null;
      if (!active || active.thread._id !== notification.emailThreadId) return null;
    }
  }
  if (notification.kind === "email_sent" && notification.emailThreadId) {
    const automatic = /^email-inbound:([^:]+)$/.exec(notification.eventKey);
    if (automatic) {
      const inboundId = ctx.db.normalizeId("email_messages", automatic[1]);
      if (!inboundId) return null;
      const [inbound, thread] = await Promise.all([ctx.db.get(inboundId), ctx.db.get(notification.emailThreadId)]);
      if (!inbound || !thread || inbound.threadId !== thread._id || inbound.direction !== "in" ||
          inbound.state !== "replied" || inbound.sender.trim().toLowerCase() !== thread.email.trim().toLowerCase()) return null;
      const reply = await ctx.db.query("email_messages")
        .withIndex("by_provider", q => q.eq("providerId", `out:email-auto:${inbound.providerId ?? inbound._id}`)).first();
      const recipient = thread.email.trim().toLowerCase();
      if (!reply || reply.threadId !== thread._id || reply.direction !== "out" || reply.state !== "sent" ||
          reply.recipient.trim().toLowerCase() !== recipient ||
          ownerReplyFailureTitle(reply.recipientDeliveryStatuses?.find(entry => entry.recipient === recipient)?.status) ||
          genericEmailDeliveryUnconfirmed(reply)) return null;
      if (thread.status !== "closed" || thread.latestInboundMessageId !== inbound._id) {
        return { ...notification, title: "Gaffer replied to a customer", body: "Read the email conversation in Messages." };
      }
    }
  }
  if (notification.kind === "extension_alert_failure" && notification.eventKey.startsWith("extension-telegram-unconfirmed:")) {
    const requestId = ctx.db.normalizeId("booking_change_requests", notification.eventKey.slice("extension-telegram-unconfirmed:".length));
    const request = requestId && await ctx.db.get(requestId);
    if (!requestId || !request || request.type !== "extend" || request.status !== "pending" ||
        request.bookingId !== notification.bookingId || request.accountId !== notification.accountId) return null;
    const [booking, reviews] = await Promise.all([
      ctx.db.get(request.bookingId),
      ctx.db.query("telegram_extension_reviews").withIndex("by_request", q => q.eq("requestId", requestId)).take(100),
    ]);
    if (!await renterExtensionReviewIsCurrent(ctx, booking, request)) return null;
    const snapshot = extensionDecisionSnapshot(request);
    if (reviews.some(review => review.snapshot === snapshot && review.messageId !== undefined)) return null;
  }
  if (notification.kind === "email_failure") {
    const extensionEmailFailure = /^extension-confirmation-email-failed:([^:]+)$/.exec(notification.eventKey);
    if (extensionEmailFailure) {
      const extensionId = ctx.db.normalizeId("booking_change_requests", extensionEmailFailure[1]);
      const extension = extensionId && await ctx.db.get(extensionId);
      if (!extension || extension.bookingId !== notification.bookingId || extension.accountId !== notification.accountId) return null;
      const [booking, account, outbound] = await Promise.all([
        ctx.db.get(extension.bookingId), ctx.db.get(extension.accountId),
        ctx.db.query("email_messages").withIndex("by_provider", q =>
          q.eq("providerId", `rental-context:rental-change:extension-${extensionId}`)).first(),
      ]);
      if (!booking || !await currentExtensionConfirmation(ctx, booking, extension) ||
          !await rentalOwnedByAccount(ctx, booking, account) || outbound && outbound.state !== "failed") return null;
    }
    const gmailReview = /^gmail-inbound-review:([^:]+):([A-Za-z0-9_-]{1,255})$/.exec(notification.eventKey);
    if (gmailReview) {
      if (notification.bookingId || notification.accountId || notification.emailThreadId) return null;
      const [, mailbox, messageId] = gmailReview;
      const connection = await ctx.db.query("gmail_connections").first();
      if (!connection || connection.disconnectGeneration !== undefined || connection.email !== mailbox) return null;
      const issue = await ctx.db.query("gmail_inbound_quarantine")
        .withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", messageId)).unique();
      if (!issue || issue.reviewedAt !== undefined) return null;
    }
    const automaticReply = /^email-inbound:([^:]+)$/.exec(notification.eventKey);
    if (automaticReply) {
      const inboundId = ctx.db.normalizeId("email_messages", automaticReply[1]);
      const inbound = inboundId && await ctx.db.get(inboundId);
      if (!inbound || inbound.direction !== "in" || inbound.threadId !== notification.emailThreadId ||
          inbound.quarantineReason || inbound.noAutoReply ||
          (inbound.state !== "failed" && inbound.state !== "processing" && inbound.state !== "uncertain")) return null;
      const thread = await ctx.db.get(inbound.threadId);
      if (!thread || thread.quarantineReason || thread.email.trim().toLowerCase() !== inbound.sender.trim().toLowerCase()) return null;
      if (inbound.state !== "uncertain") {
        const recipient = thread.email.trim().toLowerCase();
        const replies = await ctx.db.query("email_messages")
          .withIndex("by_reply_to_provider", q => q.eq("replyToProviderId", inbound.providerId ?? String(inbound._id)))
          .order("desc").take(32);
        // Once staff reply, the tracked owner email reports its own outcome.
        const staffReplySent = replies.some(reply => reply.threadId === thread._id && reply.direction === "out" &&
          reply.chatSender === "owner" && reply.state === "sent" && reply.recipient.trim().toLowerCase() === recipient &&
          /^out:email-(owner|chat):/.test(reply.providerId ?? "") && isBusinessSender(reply.sender));
        if (staffReplySent) return null;
      }
    }
    const waitlistReview = /^waitlist-send-review:([^:]+)$/.exec(notification.eventKey);
    if (waitlistReview) {
      const id = ctx.db.normalizeId("availability_waitlist", waitlistReview[1]);
      const request = id && await ctx.db.get(id);
      if (!request || request.accountId !== notification.accountId || notification.bookingId || notification.emailThreadId ||
          request.cancelled || request.deliveredAt || !request.deliveryReviewAt || request.start < londonDay()) return null;
      if (request.accountId) {
        const account = await ctx.db.get(request.accountId);
        if (!account || account.blockedAt != null || account.email.trim().toLowerCase() !== request.email) return null;
      }
      return { ...notification, title: "Availability email needs review",
        body: "Check the mail provider before contacting the renter. The availability email may already have been sent." };
    }
    const assessmentRefundEmail = /^security-refund-email-failure:(security-refund:([^:]+):(\d+))$/.exec(notification.eventKey);
    const assessmentPaymentReceipt = /^security-payment-receipt-review:([^:]+)$/.exec(notification.eventKey);
    if (assessmentRefundEmail || assessmentPaymentReceipt) {
      const chargeId = ctx.db.normalizeId("rental_security_charges", assessmentRefundEmail?.[2] ?? assessmentPaymentReceipt![1]);
      const charge = chargeId && await ctx.db.get(chargeId);
      if (!charge || charge.state !== "paid" || charge.bookingId !== notification.bookingId ||
          charge.accountId !== notification.accountId) return null;
      const booking = await ctx.db.get(charge.bookingId);
      if ((await accountForRental(ctx, booking))?._id !== charge.accountId) return null;
      if (assessmentRefundEmail) {
        const eventKey = assessmentRefundEmail[1];
        const notice = await ctx.db.query("rental_security_refund_notices")
          .withIndex("by_event", q => q.eq("eventKey", eventKey)).first();
        if (!notice || notice.chargeId !== charge._id || notice.bookingId !== charge.bookingId ||
            notice.accountId !== charge.accountId || notice.sequence !== Number(assessmentRefundEmail[3]) ||
            notice.status !== "failed" || (charge.refundedPence ?? 0) < notice.cumulativePence) return null;
        const mail = await ctx.db.query("email_messages")
          .withIndex("by_provider", q => q.eq("providerId", `rental-context:${eventKey}`)).first();
        if (mail?.direction === "out" && mail.bookingId === charge.bookingId && mail.state === "sent") {
          const thread = await ctx.db.get(mail.threadId);
          if (thread?.accountId === charge.accountId && thread.bookingId === charge.bookingId &&
              thread.email.trim().toLowerCase() === mail.recipient.trim().toLowerCase() &&
              !ownerReplyFailureTitle(mail.recipientDeliveryStatuses?.find(entry =>
                entry.recipient === mail.recipient.trim().toLowerCase())?.status) &&
              !genericEmailDeliveryUnconfirmed(mail)) return null;
        }
      } else if (charge.receiptNoticeAt || charge.receiptRetryAt || charge.receiptLeaseUntil) {
        return null;
      }
    }
    const resolvedSummary = /^gaffer-resolved-email-failure:([^:]+):([^:]+)$/.exec(notification.eventKey);
    if (resolvedSummary) {
      const threadId = ctx.db.normalizeId("email_threads", resolvedSummary[1]);
      const inboundId = ctx.db.normalizeId("email_messages", resolvedSummary[2]);
      if (!threadId || !inboundId || threadId !== notification.emailThreadId) return null;
      const [thread, inbound] = await Promise.all([ctx.db.get(threadId), ctx.db.get(inboundId)]);
      if (!thread || thread.status !== "closed" || thread.lastDirection !== "out" || thread.latestInboundMessageId !== inboundId ||
          !inbound || inbound.threadId !== threadId || inbound.direction !== "in" || inbound.state !== "replied") return null;
      const reply = await ctx.db.query("email_messages")
        .withIndex("by_provider", q => q.eq("providerId", `out:email-auto:${inbound.providerId ?? inbound._id}`)).first();
      if (reply?.threadId === threadId &&
          (ownerReplyFailureTitle(reply.recipientDeliveryStatuses?.find(entry =>
            entry.recipient === reply.recipient.trim().toLowerCase())?.status) || genericEmailDeliveryUnconfirmed(reply))) return null;
    }
    const rentalContextEmail = /^rental-context-email-review:([^:]+)$/.exec(notification.eventKey);
    if (rentalContextEmail) {
      const emailId = ctx.db.normalizeId("email_messages", rentalContextEmail[1]);
      const email = emailId && await ctx.db.get(emailId);
      if (!email || email.state !== "uncertain" || email.direction !== "out" || !email.bookingId ||
          email.bookingId !== notification.bookingId || email.threadId !== notification.emailThreadId || !isBusinessSender(email.sender)) return null;
      const thread = await ctx.db.get(email.threadId);
      if (!thread || thread.bookingId !== email.bookingId || thread.email.trim().toLowerCase() !== email.recipient?.trim().toLowerCase()) return null;
      const copy = rentalContextEmailUncertainCopy(email.providerId);
      return copy ? { ...notification, ...copy } : null;
    }
    const ownerEmail = /^(owner|gaffer)-email-delivery-failed:([^:]+)$/.exec(notification.eventKey);
    if (ownerEmail) {
      const automatic = ownerEmail[1] === "gaffer";
      const emailId = ctx.db.normalizeId("email_messages", ownerEmail[2]);
      const email = emailId && await ctx.db.get(emailId);
      if (!email || email.direction !== "out" || email.state !== "sent" || email.threadId !== notification.emailThreadId ||
          !(automatic ? email.providerId?.startsWith("out:email-auto:") : /^out:email-(owner|chat):/.test(email.providerId ?? "")) ||
          !isBusinessSender(email.sender)) return null;
      const recipient = email.recipient.trim().toLowerCase();
      const title = ownerReplyFailureTitle(email.recipientDeliveryStatuses?.find(entry => entry.recipient === recipient)?.status) ??
        (genericEmailDeliveryUnconfirmed(email) ? OWNER_REPLY_DELIVERY_UNCONFIRMED : null);
      if (!title) return null;
      const thread = await ctx.db.get(email.threadId);
      if (!thread || thread.email.trim().toLowerCase() !== recipient) return null;
      if (email.replyToProviderId) {
        const replies = await ctx.db.query("email_messages")
          .withIndex("by_reply_to_provider", q => q.eq("replyToProviderId", email.replyToProviderId))
          .order("desc").take(32);
        const replacementDelivered = replies.some(reply => reply.threadId === email.threadId &&
          reply.direction === "out" && reply.state === "sent" && reply._id !== email._id &&
          reply.at > email.at && reply.text.trim() === email.text.trim() &&
          reply.recipient.trim().toLowerCase() === recipient && /^out:email-(owner|chat):/.test(reply.providerId ?? "") &&
          isBusinessSender(reply.sender) &&
          reply.recipientDeliveryStatuses?.some(entry => entry.recipient === recipient && entry.status === "delivered"));
        if (replacementDelivered) return null;
      }
      const body = title === OWNER_REPLY_DELIVERY_UNCONFIRMED
        ? "The mail provider has not confirmed delivery. Check the email conversation before sending again."
        : "Open the email conversation and follow up with the renter another way.";
      return { ...notification, title: automatic ? `Gaffer’s ${title[0].toLowerCase()}${title.slice(1)}` : title, body };
    }
    const cancellationEmail = /^operator-cancel-email-review:([^:]+)(?::(\d+))?$/.exec(notification.eventKey);
    if (cancellationEmail) {
      const offerId = ctx.db.normalizeId("operator_cancellation_offers", cancellationEmail[1]);
      const offer = offerId && await ctx.db.get(offerId);
      if (!offer || offer.state !== "review" || offer.choice || offer.lastError !== OPERATOR_CANCEL_EMAIL_REVIEW_REASON ||
          offer.bookingId !== notification.bookingId || offer.accountId !== notification.accountId ||
          (cancellationEmail[2] ? offer.generation !== Number(cancellationEmail[2]) : notification.createdAt < offer.updatedAt)) return null;
      const booking = await ctx.db.get(offer.bookingId);
      if (!booking || booking.cancellationDecision?.operatorOfferId !== offerId ||
          (await accountForRental(ctx, booking))?._id !== offer.accountId) return null;
    }
    const rentalProviderEmail = /^rental-email-provider:([^:]+):(failure|unconfirmed)$/.exec(notification.eventKey);
    if (rentalProviderEmail) {
      const deliveryId = ctx.db.normalizeId("rental_email_deliveries", rentalProviderEmail[1]);
      const delivery = deliveryId && await ctx.db.get(deliveryId);
      if (!delivery || delivery.bookingId !== notification.bookingId || delivery.state !== "sent" || !delivery.providerMessageId) return null;
      const booking = await ctx.db.get(delivery.bookingId);
      if (!booking || (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId)) return null;
      if (delivery.kind === "time_change" && !await rentalTimeChangeEmailCurrent(ctx, booking, delivery)) return null;
      if (delivery.kind === "review" && !await reviewEmailAlertCurrent(ctx, booking, delivery)) return null;
      if (delivery.kind === "pickup_reminder" || delivery.kind === "return_reminder") {
        if (!rentalReminderAlertCurrent(booking)) return null;
        if (delivery.reminderDay || delivery.reminderSchedule !== undefined || delivery.payloadStorageId) {
          // Legacy sends recorded a booking-wide reminder flag on provider acceptance.
          // Ignore that flag here so it does not hide a later bounce of that same email.
          const reminderBooking = delivery.reminderDay ? booking : { ...booking, remindedPickup: false, remindedReturn: false };
          if (!await rentalReminderEmailScheduleCurrent(ctx, reminderBooking, delivery).catch(() => false)) return null;
        }
      }
      if (["paid_verification", "verification_reminder"].includes(delivery.kind) &&
          (!paidVerificationNoticeOpen(booking) || booking.idVerifyStatus === "verified" || booking.idVerifyStatus === "rejected")) return null;
      const providerMessageId = delivery.providerMessageId;
      const email = await ctx.db.query("email_messages").withIndex("by_resend_email_id", q =>
        q.eq("resendEmailId", providerMessageId)).first();
      const emailKey = email?.providerId;
      const boundEmail = email && email.bookingId === delivery.bookingId && email.direction === "out" && email.state === "sent" &&
        (emailKey === `rental-email:${delivery._id}` || emailKey === `rental-notice:${delivery._id}`) &&
        (!notification.emailThreadId || notification.emailThreadId === email.threadId) ? email : null;
      const status = boundEmail?.recipientDeliveryStatuses?.find(entry =>
        entry.recipient === boundEmail.recipient.trim().toLowerCase())?.status;
      const currentStatus = status && status !== "delivery_delayed" ? status : delivery.providerDeliveryStatus;
      const failed = ["bounced", "suppressed", "failed", "complained"].includes(currentStatus ?? "");
      if (rentalProviderEmail[2] === "failure") {
        if (!failed) return null;
      } else {
        if (delivery.providerDeliveryStatus !== "unconfirmed" || currentStatus === "delivered") return null;
        if (failed) {
          const failure = await ctx.db.query("admin_notifications").withIndex("by_event", q =>
            q.eq("eventKey", `rental-email-provider:${delivery._id}:failure`)).first();
          if (failure) return null;
          return { ...notification, title: "Rental email could not be delivered", body: "Contact the renter another way." };
        }
      }
    }
    const rentalEmail = /^rental-email-(failed|dispatch-failed|uncertain):([^:]+)$/.exec(notification.eventKey);
    if (rentalEmail) {
      const deliveryId = ctx.db.normalizeId("rental_email_deliveries", rentalEmail[2]);
      const delivery = deliveryId && await ctx.db.get(deliveryId);
      const expectedState = rentalEmail[1] === "uncertain" ? "uncertain" : "failed";
      if (!delivery || delivery.bookingId !== notification.bookingId || delivery.state !== expectedState) return null;
      if (delivery.kind === "verification" && expectedState === "failed") {
        const booking = await ctx.db.get(delivery.bookingId);
        if (!booking || (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId)) return null;
        const [latest] = await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q =>
          q.eq("bookingId", delivery.bookingId).eq("kind", "verification")).order("desc").take(1);
        // A later accepted notice for the current decision supersedes a
        // definite failure. An uncertain send still needs investigation.
        const account = await accountForRental(ctx, booking);
        const recipient = (account?.email ?? (booking.accountId ? "" : booking.guestEmail ?? "")).trim().toLowerCase();
        if (latest && latest._id !== delivery._id && latest.state === "sent" &&
            (latest.providerMessageId || latest.gmailMessageId) &&
            !!recipient && !!latest.confirmationRecipient && latest.confirmationRecipient.email === recipient &&
            (latest.confirmationRecipient.accountId === null || latest.confirmationRecipient.accountId === (account?._id ?? booking.accountId ?? null)) &&
            Number.isSafeInteger(latest.verificationRevision) && !!latest.verificationSchedule &&
            latest.verificationRevision === booking.verificationEvidenceRevision &&
            !verificationConfirmationScheduleChanged(booking, latest.verificationSchedule) &&
            (latest.verificationStatus === booking.idVerifyStatus ||
              latest.verificationStatus === "manual_approved" && booking.idVerifyStatus === "verified") &&
            !["bounced", "suppressed", "failed", "complained", "unconfirmed"].includes(latest.providerDeliveryStatus ?? "")) return null;
      }
      if (delivery.kind === "time_change") {
        const booking = await ctx.db.get(delivery.bookingId);
        if (!booking || (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId) ||
            !await rentalTimeChangeEmailCurrent(ctx, booking, delivery)) return null;
      }
      if (delivery.kind === "review") {
        const booking = await ctx.db.get(delivery.bookingId);
        if (!booking || (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId) ||
            !await reviewEmailAlertCurrent(ctx, booking, delivery)) return null;
      }
      if (delivery.kind === "pickup_reminder" || delivery.kind === "return_reminder") {
        const booking = await ctx.db.get(delivery.bookingId);
        if (!booking || !rentalReminderAlertCurrent(booking) ||
            (notification.accountId && (await accountForRental(ctx, booking))?._id !== notification.accountId)) return null;
        if (!await rentalReminderEmailScheduleCurrent(ctx, booking, delivery).catch(() => true)) return null;
      }
      if (delivery.kind === "paid_verification" || delivery.kind === "verification_reminder") {
        const booking = await ctx.db.get(delivery.bookingId);
        if (!paidVerificationNoticeOpen(booking) || booking?.idVerifyStatus === "verified" || booking?.idVerifyStatus === "rejected") return null;
      }
    }
  }
  if (notification.kind === "reminder_failure") {
    if (notification.eventKey.startsWith("missing-pickup-record:")) {
      const match = /^missing-pickup-record:([^:]+):(\d+)$/.exec(notification.eventKey);
      const booking = notification.bookingId ? await ctx.db.get(notification.bookingId) : null;
      if (!match || String(notification.bookingId) !== match[1] || !await missingPickupRecordCurrent(ctx, booking, Number(match[2]))) return null;
    }
    if (notification.eventKey.startsWith("rental-chat-reminder-incomplete:")) {
      const booking = notification.bookingId ? await ctx.db.get(notification.bookingId) : null;
      if (await incompleteReminderScheduleKey(booking) !== notification.eventKey) return null;
    }
    const emailQueueFailure = /^rental-reminder-email-queue-failed:([^:]+):(pickup_reminder|return_reminder):(\d{4}-\d{2}-\d{2})$/.exec(notification.eventKey);
    if (emailQueueFailure) {
      const [, bookingRef, kind, day] = emailQueueFailure;
      const bookingId = ctx.db.normalizeId("bookings", bookingRef);
      if (!bookingId || bookingId !== notification.bookingId || (kind !== "pickup_reminder" && kind !== "return_reminder")) return null;
      const booking = await ctx.db.get(bookingId);
      if (!reminderDue(booking, kind, Date.now(), day)) return null;
      const queued = await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind_day", q =>
        q.eq("bookingId", bookingId).eq("kind", kind).eq("reminderDay", day)).order("desc").first();
      // Once the email queues, its own delivery lifecycle reports any new failure.
      if (queued && queued.state !== "skipped") return null;
    }
    const chatFailure = /^rental-chat-reminder-(plan-)?failed:([^:]+)$/.exec(notification.eventKey);
    if (chatFailure) {
      const table = chatFailure[1] ? "rental_chat_reminder_plans" : "rental_chat_reminders";
      const sourceId = ctx.db.normalizeId(table, chatFailure[2]);
      const source = sourceId && await ctx.db.get(sourceId);
      if (!source || source.bookingId !== notification.bookingId || source.state !== "failed") return null;
      const booking = await ctx.db.get(source.bookingId);
      if (!booking || !["confirmed", "active"].includes(booking.status) ||
          booking.cancellationDecision || booking.returnDecision || booking.returnedAt) return null;
      if (chatFailure[1]) {
        if (!reminderScheduleEligible(booking)) return null;
      } else {
        // Keep a genuine worker error actionable even if the context still fails to load.
        const current = await reminderContext(ctx, source).catch(() => true);
        if (!current) return null;
      }
    }
  }
  if (notification.kind === "membership_invoice_review") {
    if (notification.eventKey.startsWith("membership_checkout_failure:")) {
      const sessionId = notification.eventKey.slice("membership_checkout_failure:".length);
      const booking = notification.bookingId ? await ctx.db.get(notification.bookingId) : null;
      if (!sessionId || !booking?.membershipCheckoutId || booking.stripeCheckoutSessionId !== sessionId ||
          booking.accountId !== notification.accountId) return null;
      const checkout = await ctx.db.get(booking.membershipCheckoutId);
      if (!checkout || checkout.bookingId !== booking._id || checkout.sessionId !== sessionId ||
          checkout.accountId !== notification.accountId || checkout.state === "expired") return null;
      const invoiceId = checkout.initialCreditInvoiceId;
      if (checkout.state === "complete" && checkout.subscriptionId && invoiceId) {
        const receipts = await ctx.db.query("membership_credit_grants").withIndex("by_invoice", q =>
          q.eq("invoiceId", invoiceId)).take(2);
        const receipt = receipts[0];
        if (receipts.length === 1 && receipt.accountId === checkout.accountId &&
            receipt.subscriptionId === checkout.subscriptionId && receipt.paidMembershipPence > 0) return null;
      }
    }
    const membershipRefund = /^membership-refund-review:(in_[A-Za-z0-9]+)$/.exec(notification.eventKey);
    if (membershipRefund) {
      const job = await ctx.db.query("membership_refund_jobs").withIndex("by_invoice", q => q.eq("invoiceId", membershipRefund[1])).unique();
      if (!job || job.state !== "review" || job.accountId !== notification.accountId) return null;
    }
    const invoiceReview = /^membership_invoice_review:(in_[A-Za-z0-9]+):(\d+)$/.exec(notification.eventKey);
    if (invoiceReview) {
      const review = await ctx.db.query("membership_invoice_reviews").withIndex("by_invoice", q => q.eq("invoiceId", invoiceReview[1])).unique();
      if (!review || review.state !== "review" || review.accountId !== notification.accountId ||
          (review.generation ?? 0) !== Number(invoiceReview[2])) return null;
    }
  }
  if (notification.kind === "rental_invoice_review" && notification.eventKey.startsWith("price-adjustment-invoice-review:")) {
    const adjustmentId = ctx.db.normalizeId("rental_price_adjustments", notification.eventKey.slice("price-adjustment-invoice-review:".length));
    const adjustment = adjustmentId && await ctx.db.get(adjustmentId);
    if (!adjustmentId || !adjustment || adjustment.status !== "applied" || adjustment.bookingId !== notification.bookingId) return null;
    const booking = await ctx.db.get(adjustment.bookingId);
    if (!booking || await confirmedPriceAdjustmentInvoice(ctx, booking, adjustmentId, await accountForRental(ctx, booking))) return null;
  }
  if (notification.kind === "deposit_refund_failure") {
    const refundAlert = returnRefundAlertTarget(notification.eventKey);
    if (refundAlert) {
      const { source, status, bookingId: bookingReference, attempt } = refundAlert;
      const bookingId = ctx.db.normalizeId("bookings", bookingReference);
      if (!bookingId || bookingId !== notification.bookingId) return null;
      const booking = await ctx.db.get(bookingId);
      const receipts = source === "deposit" ? booking?.depositReturnReceipts : booking?.depositHoldReturnReceipts;
      if (!receipts?.some(receipt => receipt.status === status &&
        [receipt.stripeRefundId, receipt.approvalRequestId, String(receipt.attemptedAt)].includes(attempt))) return null;
      const label = source === "deposit" ? "Deposit refund" : "Captured card refund";
      return status === "awaiting_approval"
        ? { ...notification, title: `${label} awaits Stripe approval`, body: "Open the refund status for the Stripe approval request." }
        : { ...notification, title: `${label} failed`, body: "Check the original payment and refund in Stripe before retrying." };
    }
  }
  const currentBookingReview = await currentBookingReviewNotification(ctx, notification);
  if (currentBookingReview === null) return null;
  return currentBookingReview ? { ...notification, ...currentBookingReview } : notification;
}

export const unreadPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator, readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, paginationOpts }) => {
    if (!await notificationAdminRead(ctx, token)) return { page: [], isDone: true, continueCursor: "" };
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 30) throw Error("Invalid notification page size.");
    const result = await ctx.db.query("admin_notifications").withIndex("by_read_created", q => q.eq("read", false)).order("desc").paginate(paginationOpts);
    return { ...result, page: await presentNotifications(ctx, result.page) };
  },
});
async function presentCurrentNotificationWindow(ctx: QueryCtx, recent: Doc<"admin_notifications">[], visibleLimit: number, kind?: string) {
  const batchSize = 30;
  const visible: PresentedNotification[] = [];
  for (let offset = 0; offset < recent.length; offset += batchSize) {
    const presented = await presentNotifications(ctx, recent.slice(offset, offset + batchSize));
    visible.push(...(kind === undefined ? presented : presented.filter(notification => notification.kind === kind)));
    if (groupAdminAlertCards(visible).length >= visibleLimit) break;
  }
  return visible;
}

async function priorityNotificationsForKind(ctx: QueryCtx, kind: string) {
  const visibleLimit = 3;
  const maxRowsToScan = 300;
  // Use one bounded indexed read. Multiple `.paginate()` calls from a single
  // Convex query are rejected by the runtime and hid all priority alerts.
  const recent = await ctx.db.query("admin_notifications")
    .withIndex("by_kind_read_created", q => q.eq("kind", kind).eq("read", false))
    .order("desc")
    .take(maxRowsToScan);
  const candidates = await presentCurrentNotificationWindow(ctx, recent, visibleLimit, kind);
  const visibleIds = new Set(groupAdminAlertCards(candidates).slice(0, visibleLimit).flatMap(group => group.ids));
  return candidates.filter(notification => visibleIds.has(notification._id));
}
export const priorityUnread = query({
  args: { token: v.string(), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token }) => {
    if (!await notificationAdminRead(ctx, token)) return [];
    const filteredKinds = new Set(["human_request", "checkout_failure", "verification_failure", "verification_archive", "stripe_dispute", "gaffer_alert_failure", "gaffer_provider_failure", "gaffer_resume_failure", "identity_match", "membership_invoice_review", "rental_invoice_review", "email_failure", "reminder_failure", "deposit_refund_failure", "extension_alert_failure"]);
    const batches = await Promise.all(operationalNotificationKinds.map(async kind => {
      if (filteredKinds.has(kind)) return priorityNotificationsForKind(ctx, kind);
      const recent = await ctx.db.query("admin_notifications")
        .withIndex("by_kind_read_created", q => q.eq("kind", kind).eq("read", false))
        .order("desc")
        .take(3);
      return presentNotifications(ctx, recent);
    }));
    const requests = await presentNotifications(ctx, await readRentalRequestAlerts(ctx));
    return [...batches.flat(), ...requests.sort((left, right) => right.createdAt - left.createdAt).slice(0, 10)]
      .sort((left, right) => right.createdAt - left.createdAt);
  },
});
export const acknowledge = mutation({
  args: { token: v.string(), id: v.id("admin_notifications"), relatedIds: v.optional(v.array(v.id("admin_notifications"))) },
  handler: async (ctx, { token, id, relatedIds = [] }) => {
    await notificationAdminWrite(ctx, token, "adminNotifications.acknowledge");
    // The queue groups its 30-row pages with a bounded priority list.
    if (relatedIds.length > 300) throw Error("Too many notifications to mark as read.");
    const notifications = await Promise.all([...new Set([id, ...relatedIds])].map(notificationId => ctx.db.get(notificationId)));
    await Promise.all(notifications.map(async notification => {
      if (notification && !notification.read) await ctx.db.patch(notification._id, { read: true });
    }));
  },
});
export const acknowledgeConversationBatch = internalMutation({
  args: { accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), through: v.number(), kind: v.optional(v.string()), cursor: v.optional(v.string()), marker: v.optional(v.object({ at: v.number(), creationTime: v.number() })) },
  handler: async (ctx, { accountId, bookingId, through, kind, cursor, marker }) => {
    if (kind) await acknowledgeOwnerNotificationPage(ctx, { accountId, bookingId, through, kind, cursor, marker });
    else await acknowledgeOwnerNotifications(ctx, accountId, bookingId, through, marker);
  },
});
export const claim = internalMutation({
  args: { deliveryId: v.id("admin_push_deliveries"), claimId: v.string() },
  handler: async (ctx, { deliveryId, claimId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || ["sent", "skipped", "permanent_failure"].includes(delivery.status) || delivery.nextAttemptAt > Date.now()) return null;
    if (delivery.status === "delivering" && (delivery.claimedAt ?? 0) > Date.now() - 120000) return null;
    const notification = await ctx.db.get(delivery.notificationId);
    if (notification && !await currentAdminNotification(ctx, notification)) {
      const priorSendUncertain = delivery.status === "delivering" || delivery.outcomeUncertain === true;
      await ctx.db.patch(deliveryId, {
        status: "skipped", outcomeUncertain: priorSendUncertain, updatedAt: Date.now(),
        lastError: priorSendUncertain ? "Alert is no longer current. An earlier push may have reached the device." : "Alert is no longer current.",
      });
      return null;
    }
    if (delivery.status === "delivering") {
      await ctx.db.patch(deliveryId, {
        status: "permanent_failure", outcomeUncertain: true, updatedAt: Date.now(),
        lastError: "The previous push may have reached the device. Check it before retrying; this alert will not be resent automatically.",
      });
      return null;
    }
    const subscription = await ctx.db.get(delivery.subscriptionId);
    if (notification && (isRmv2SyncProgressNotice(notification) || !await isCanonicalRmv2SyncIncidentNotification(ctx, notification))) {
      await ctx.db.patch(deliveryId, {status:"skipped",updatedAt:Date.now()});
      return null;
    }
    if (!subscription?.enabled || !notification || notification.read || subscription.updatedAt !== delivery.subscriptionUpdatedAt || !ownerPushAllowed(subscription,notification.kind) || Date.now() - notification.createdAt > 86400000) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: Date.now() }); return null;
    }
    if (!await notificationChatOwnershipValid(ctx, notification)) {
      await ctx.db.patch(deliveryId, { status: "permanent_failure", updatedAt: Date.now(), lastError: "Conversation ownership changed; review this alert in the admin inbox." }); return null;
    }
    if (!await gafferHandledStillCurrent(ctx, notification)) {
      await ctx.db.patch(deliveryId, { status: "skipped", updatedAt: Date.now() }); return null;
    }
    if (delivery.attempts >= 5) {
      await ctx.db.patch(deliveryId, { status: "permanent_failure", updatedAt: Date.now(), lastError: "Push delivery did not complete after five attempts. Check the device before retrying." }); return null;
    }
    await ctx.db.patch(deliveryId, { status: "delivering", claimId, claimedAt: Date.now(), attempts: delivery.attempts + 1, updatedAt: Date.now(), nextAttemptAt: Date.now() + 120000 });
    return { subscription, notification, attempts: delivery.attempts + 1 };
  },
});
export const beforeDelivery = internalQuery({
  args:{deliveryId:v.id("admin_push_deliveries"),claimId:v.string()},
  handler:async(ctx,{deliveryId,claimId})=>{
    const delivery=await ctx.db.get(deliveryId);
    if(!delivery||delivery.status!=="delivering"||delivery.claimId!==claimId)return null;
    const [subscription,notification]=await Promise.all([ctx.db.get(delivery.subscriptionId),ctx.db.get(delivery.notificationId)]);
    if(!subscription?.enabled||!notification||notification.read||subscription.updatedAt!==delivery.subscriptionUpdatedAt||!ownerPushAllowed(subscription,notification.kind)||Date.now()-notification.createdAt>86400000||isRmv2SyncProgressNotice(notification)||!await notificationChatOwnershipValid(ctx,notification)||!await gafferHandledStillCurrent(ctx,notification)||!await isCanonicalRmv2SyncIncidentNotification(ctx,notification))return null;
    const currentNotification = await currentAdminNotification(ctx, notification);
    return currentNotification ? {subscription,notification:currentNotification} : null;
  },
});
export const diditReviewEmailNotice = internalQuery({
  args: { bookingId: v.id("bookings"), eventId: v.string() },
  handler: async (ctx, { bookingId, eventId }) => {
    const notification = await ctx.db.query("admin_notifications").withIndex("by_event", q =>
      q.eq("eventKey", `didit-review:${bookingId}:${eventId}`)).first();
    if (!notification || notification.read || notification.title !== "Didit review needed") return null;
    const current = await currentAdminNotification(ctx, notification);
    return current ? { body: current.body } : null;
  },
});
export const finish = internalMutation({
  args: { deliveryId: v.id("admin_push_deliveries"), claimId: v.string(), sent: v.boolean(), expired: v.boolean(), permanent: v.optional(v.boolean()), uncertain:v.optional(v.boolean()), skipped:v.optional(v.boolean()), error: v.optional(v.string()) },
  handler: async (ctx, { deliveryId, claimId, sent, expired, permanent, uncertain, skipped, error }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.claimId !== claimId || delivery.status !== "delivering") return;
    if(skipped){await ctx.db.patch(deliveryId,{status:"skipped",outcomeUncertain:false,updatedAt:Date.now(),nextAttemptAt:Date.now(),lastError:error});return;}
    const retry = !sent && !expired && !permanent && !uncertain && delivery.attempts < 5;
    const next = Date.now() + Math.min(3600000, 30000 * 2 ** delivery.attempts);
    await ctx.db.patch(deliveryId, { status: sent ? "sent" : retry ? "retry" : "permanent_failure", outcomeUncertain: uncertain === true, updatedAt: Date.now(), nextAttemptAt: next, lastError: error });
    const subscription = expired ? await ctx.db.get(delivery.subscriptionId) : null;
    if (expired && subscription && subscription.updatedAt === delivery.subscriptionUpdatedAt)
      await ctx.db.patch(delivery.subscriptionId, { enabled: false, lastError: "Push subscription expired. Enable the bell again.", updatedAt: Math.max(Date.now(),subscription.updatedAt+1) });
    if (retry) await ctx.scheduler.runAfter(next - Date.now(), internal.adminPushDelivery.deliver, { deliveryId });
  },
});
export const due = internalQuery({
  args: {}, handler: async (ctx) => {
    const pages = await Promise.all(["queued", "retry", "delivering"].map(status => ctx.db.query("admin_push_deliveries")
      .withIndex("by_status_due", q => q.eq("status", status).lte("nextAttemptAt", Date.now())).take(20)));
    return pages.flat().map(row => row._id);
  },
});

/** Bounded recent operational view; never expose push endpoints or encryption keys. */
export const settings = query({args:{token:v.string()},handler:async(ctx,{token})=>{
  if(!await notificationAdminRead(ctx,token))throw Error("unauthorized");
  const devices=await ctx.db.query("admin_push_subscriptions").order("desc").take(51);
  const deliveries=await ctx.db.query("admin_push_deliveries").order("desc").take(100);
  const [recentAlerts,managerReviewCandidates]=await Promise.all([
    ctx.db.query("admin_notifications").order("desc").take(300),
    ctx.db.query("admin_notifications").withIndex("by_manager_due",q=>q.eq("managerStatus","review")).order("desc").take(300),
  ]);
  const [currentRecentAlerts,managerReview]=await Promise.all([
    Promise.all(recentAlerts.map(n=>currentAdminNotification(ctx,n))),
    Promise.all(managerReviewCandidates.map(n=>currentAdminNotification(ctx,n))),
  ]);
  const visibleRecentAlerts=currentRecentAlerts.filter((n):n is Doc<"admin_notifications">=>n!==null);
  const visibleManagerReview=managerReview.filter((n):n is Doc<"admin_notifications">=>n!==null);
  const managerPaused = process.env.RMV2_OUTBOUND_ENABLED === "false";
  const managerWaitingCandidates = managerPaused ? (await Promise.all(["queued", "sending"].map(status => ctx.db.query("admin_notifications").withIndex("by_manager_due", q => q.eq("managerStatus", status)).order("desc").take(300)))).flat() : [];
  const managerWaitingCurrent = await Promise.all(managerWaitingCandidates.map(n=>currentAdminNotification(ctx,n)));
  const managerWaiting = managerWaitingCurrent.some(n=>n!==null);
  const alertDetails = async (n: Doc<"admin_notifications">) => {
    const hasSafeTarget = n.kind !== "gaffer_resume_failure" && (n.bookingId || n.accountId || n.emailThreadId) &&
      await notificationChatOwnershipValid(ctx, n);
    return { title: n.title, body: hasSafeTarget && !isOwnerChatNotification(n.kind) ? n.body : null,
      href: hasSafeTarget ? ownerAlertUrl(n) : null };
  };
  return {configured:!!process.env.ADMIN_PUSH_PUBLIC_KEY&&!!process.env.ADMIN_PUSH_PRIVATE_KEY,moreDevices:devices.length>50,
    managerPaused,managerWaiting,
    telegramConfigured:!!process.env.TELEGRAM_BOT_TOKEN&&!!process.env.TELEGRAM_ADMIN_CHAT_ID,
    managerNeedsReview:await Promise.all(visibleManagerReview.slice(0,5).map(async n=>({_id:n._id,...await alertDetails(n),createdAt:n.createdAt,lastError:n.managerLastError??null,outcomeUncertain:n.managerOutcomeUncertain===true}))),moreManagerNeedsReview:visibleManagerReview.length>5,
    telegramDeliveries:await Promise.all(visibleRecentAlerts.filter(n=>n.telegramStatus).slice(0,30).map(async n=>{const uncertain=telegramDeliveryUncertain(n);return {_id:n._id,...await alertDetails(n),status:uncertain?"uncertain":n.telegramStatus!,attempts:n.telegramAttempts??0,createdAt:n.createdAt,lastError:uncertain?"Delivery uncertain. Check Telegram before acting; this alert will not be resent automatically.":n.telegramLastError??null,canRetry:n.telegramStatus==="review"&&!uncertain&&!n.read&&Date.now()-n.createdAt<=86400000}})),
    devices:devices.slice(0,50).map(d=>({deviceId:d.deviceId,label:d.label??"Unnamed device",enabled:d.enabled,humanRequests:d.humanRequests!==false,renterMessages:d.renterMessages!==false,createdAt:d.createdAt,updatedAt:d.updatedAt,lastError:d.lastError??null})),
    deliveries:(await Promise.all(deliveries.map(async d=>{const stored=await ctx.db.get(d.notificationId),s=await ctx.db.get(d.subscriptionId);const n=stored&&await currentAdminNotification(ctx,stored);if(!n)return null;return {_id:d._id,deviceLabel:s?.label??"Unnamed device",kind:n.kind,...await alertDetails(n),status:d.outcomeUncertain?"uncertain":d.status,attempts:d.attempts,updatedAt:d.updatedAt,lastError:d.lastError??null,
      canRetry:!d.outcomeUncertain&&["retry","permanent_failure"].includes(d.status)&&!!s?.enabled&&s.updatedAt===d.subscriptionUpdatedAt&&!n.read&&Date.now()-n.createdAt<=86400000&&ownerPushAllowed(s,n.kind)&&await notificationChatOwnershipValid(ctx,n)};}))).filter((d):d is NonNullable<typeof d>=>d!==null).slice(0,30)};
}});
export const preferences = mutation({args:{token:v.string(),deviceId:v.string(),label:v.string(),humanRequests:v.boolean(),renterMessages:v.boolean()},handler:async(ctx,{token,deviceId,label,humanRequests,renterMessages})=>{
  await notificationAdminWrite(ctx,token,"adminNotifications.preferences");
  const clean=label.trim();if(!clean||clean.length>80)throw Error("Enter a device name of up to 80 characters.");
  const s=await ctx.db.query("admin_push_subscriptions").withIndex("by_device",q=>q.eq("deviceId",deviceId)).first();
  if(!s)throw Error("Enable notifications on this device first.");
  await ctx.db.patch(s._id,{label:clean,humanRequests,renterMessages});
}});
export const retry = mutation({args:{token:v.string(),deliveryId:v.id("admin_push_deliveries")},handler:async(ctx,{token,deliveryId})=>{
  await notificationAdminWrite(ctx,token,"adminNotifications.retry");
  const d=await ctx.db.get(deliveryId);if(!d||d.outcomeUncertain||!["retry","permanent_failure"].includes(d.status))throw Error("This delivery does not need a retry.");
  const s=await ctx.db.get(d.subscriptionId),n=await ctx.db.get(d.notificationId);
  if(!s?.enabled||s.updatedAt!==d.subscriptionUpdatedAt)throw Error("This device changed or expired. Enable it again for future alerts.");
  if(!n||n.read||Date.now()-n.createdAt>86400000)throw Error("This alert has been read or is too old to send.");
  if(!await currentAdminNotification(ctx,n))throw Error("This alert is no longer current and cannot be retried.");
  if(!await notificationChatOwnershipValid(ctx,n))throw Error("Conversation ownership changed. Review this alert in the admin inbox.");
  if(!ownerPushAllowed(s,n.kind))throw Error("This alert type is turned off for that device.");
  await ctx.db.patch(deliveryId,{status:"queued",attempts:0,nextAttemptAt:Date.now(),updatedAt:Date.now(),claimId:undefined,claimedAt:undefined,lastError:undefined});
  await ctx.scheduler.runAfter(0,internal.adminPushDelivery.deliver,{deliveryId});
}});

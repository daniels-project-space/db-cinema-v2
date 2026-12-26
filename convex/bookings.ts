import { assertDepositRefundRetryReasonForNewRequest, normalizeDepositRefundRetryReason } from "../shared/depositRefundRetryReason";
import { customerDiditFailureNote, DIDIT_GENERIC_RESUBMISSION_NOTE, diditAddressMismatchNotes } from "../shared/diditFailureReason";
import { HANDOVER_MANIFEST_CAPTURE_ENABLED, MANAGER_HANDOVER_ENABLED, MANAGER_HANDOVER_STOCK_FENCE_READY } from "../shared/managerHandoverRollout";
import { buildInitialHandoverAllocationManifest } from "./lib/handoverAllocationManifest";
import { queueOwnerNotification } from "./lib/adminPush";
import { confirmedPriceAdjustmentInvoiceSummaries } from "./priceAdjustmentInvoice";
import { laterPickupProjection } from "./lib/laterPickupProjection";
import { laterPickupBlocked } from "../shared/rentalHandover";
import { diditRenterRetryLimitUntil } from "../shared/diditRenterRetryLimit";
import { diditAuditOwnerSummary, diditAutoAuditOutcome, diditRetryCapNote } from "../shared/diditAutoAudit";
import { diditRenterRetryPending } from "../shared/diditRenterRetryPending";
import { verificationDocumentProjection } from "./lib/verificationDocumentProjection";
import { assertDateStockTransferResolved, hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { claimCheckoutPhoto } from "./lib/checkoutPhoto";
import { checkoutProfilePhotoRequired } from "./lib/checkoutPhotoPolicy";
import { alertObservedRefundsForCredit } from "./cancellationRefundAlerts";
import { replacementValueForLine } from "../shared/replacementValueSnapshot";
import { legacyInvoiceCanUseCurrentBooking, originalRentalInvoiceAvailable } from "./lib/legacyInvoiceEvidence";
import { assertRentalFinanceWriteAccess, hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { validReturnedRefundBalance } from "./lib/failedRefundBalance";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { isCheckoutPhone, isPhoneLike } from "../shared/checkoutPhone";
import { assertExistingBookingLease, bindCheckoutForBookingInTransaction, bindPendingBookingInTransaction } from "./guestBasketSnapshot";
import { assertNewRentalPickups } from "../shared/newRentalDates";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { queueReuseRevocation } from "./verificationReuseRevocation";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { resolveRotatedVerificationSource, verificationSourceReady } from "./lib/verificationSourceFence";
import { cancellationCreditIssue } from "./lib/cancellationCreditIssue";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { projectItemHandover, projectPartialReturnCustody } from "./lib/projectItemHandover";
import { identifyExistingBookingLines, identifyNewBookingLines, reservedBookingLineIdentities, withNewBookingLineIdentity } from "./lib/bookingLineIdentity";
import { diditFailureState, diditSnapshotRevision, matchesDiditFailureSnapshot } from "./lib/diditReconciliationFence";
import { authorizeAcceptedReplacementForBooking } from "./componentReplacementQuoteState";
import { bookingClaimItems } from "./lib/bookingStockClaim";
import { assertActiveItemSwapReady, assertSwapStockReconciled, expireUnacceptedItemSwap } from "./lib/swapStockFence";
import { assertBookingClaimExecution, assertCurrentBookingStockCheck, bookingClaimEnabled, bookingStockExecutionCheck, pauseBookingStockClaimForExposure, recordBookingStockApplication, reviewOutstandingBookingClaim } from "./bookingStockClaims";
import { queueRestrictedIdentityCheck } from "./restrictedIdentityAlerts";
import { notifyRestrictedIdentityMatch, sameAccountApprovedDiditSource } from "./lib/restrictedIdentityMatch";
import { checkoutCreditSources, checkoutLineAllocation, rentalDiscountPickupDates } from "../shared/checkoutLineAllocation";
import { bump } from "./rateLimit";
import {operatorCancellationCreditAllowed,operatorCancellationOptions} from "../shared/operatorCancellationCredit";
import {capturedHoldRefundProjection,depositRefundProjection,depositRefundState,depositRefundStatementFields} from "../shared/depositRefundStatus";
import {assertValidActualReturnTime,hasUnclaimedReturnHold,isZeroSecurityCleanReturn,returnSecurityPlan} from "../shared/returnSettlement";
import { depositReturnReceipt } from "./lib/depositReturnReceipt";
import { assertFirstOrderReservation, FIRST_ORDER_VOUCHER_CODE } from "./lib/firstOrderVoucher";
import { assertRecoveryCodeReservation } from "./lib/recoveryCode";
import { CHECKOUT_PROMO_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE_MESSAGE } from "../shared/checkoutQuoteError";
import { securityReturnPlan } from "./lib/rentalPaymentPlan";
import { rentalControlsSnapshot } from "./lib/rentalControlsSnapshot";
import { queueRentalEmail } from "./lib/rentalEmailQueue";
import {assertRentalAllocation} from "./lib/rentalAllocation";
import { stockAllocationFingerprint } from "../shared/stockAllocationFingerprint";
import {sameAllocationLineIdentities} from "./lib/allocationLineIdentity";
import { guestVerificationReuseEnabled } from "./lib/diditRollout";
import { bookingStockLines, londonRentalInstant, rentalReturnRecord, rentalWindow, scheduledReturnEstimateAt, verificationPickupInstants } from "../shared/rentalWindow";
import { stockTimePrecision, stockWindow } from "./lib/stockWindows";
import { CHECKOUT_CARD_HOLD_POLICY, CHECKOUT_HOLD_POLICY, PICKUP_HOLD_RENEWAL_LEAD_MS, isCheckoutHoldPolicy, isPickupHoldPolicyVersion } from "../shared/pickupSecurity";
import { availableCreditRows,creditPlan,creditKind,isGbpCredit,checkoutCreditSpentPence,checkoutMembershipCreditSpentPence,reconcileReleasedCredit,checkoutCreditReadyForConfirmation,settleCheckoutCreditOnce } from "./lib/checkoutCredit";
import { settleDraftCheckoutCreditReservation } from "./lib/draftCheckoutCreditSettlement";
import { ensurePaidBookingAccount } from "./accountClaims";
import { referralEligibility,availableReferralReward } from "./lib/referrals";
import { CREDIT_FUNDING_VERSION, SINGLE_BENEFIT_VERSION } from "../shared/rentalBenefits";
import { ASSESSMENT_SECURITY_POLICY_VERSION, assessmentDepositFor, cardHoldFor, cardLimitForPolicy, CARD_HOLD_SECURITY_POLICY_VERSION, hasCashDepositPolicy, isCardHoldSecurityPolicy, SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, refundableDepositFor, depositChargeFor, savedCardChargeLimit, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy, currentRentalSecurityPolicy } from "../shared/rentalSecurity";
import { isSavedCardRental, savedCardRentalValue, assessmentConsentText, savedCardConsentText, assertSavedCardConsent, setupIntentConsentText, immediateClaimConsentText } from "../shared/savedCardSecurity";
import { loyaltyProgress } from "./lib/loyalty";
import { membershipCreditDebt } from "./lib/creditLedger";
import { assertRentalCreditReservationOwner,releaseRentalCredit,reservationForOperation,restoreRentalCredit } from "./lib/rentalCreditFunding";
import { assertRentalCreditReservationIntegrity } from "./lib/rentalCreditReservationIntegrity";
import { reviewContext } from "./lib/reviewContext";
import { studioDeliveryAvailable, londonMonth } from "./lib/memberDelivery";
import { hasFirstEligibleRentalConfirmation, membershipActiveNow } from "../shared/membership";
import { membershipRentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { checkoutMembershipCredit, membershipSignupOffer } from "../shared/checkoutMembershipCredit";
import { tierByKey } from "./lib/membership";
import { checkoutAccessoryLineAllocation } from "../shared/checkoutAccessoryAllocation";
import { CHECKOUT_ACCESSORY_OFFER_LIMIT, checkoutAccessoryPercent, checkoutAccessoryTotals } from "../shared/checkoutAccessoryOffer";
import { stopMatchingRecovery, linkMatchingRecovery } from "./lib/checkoutRecovery";
import { rentalBillingLines } from "./lib/rentalBillingLines";
import { issuedRentalReturnStatement, returnStatementDeliverySnapshot, suppressUncollectedReturnStatement } from "./lib/returnStatementDelivery";
import { isLegacyStripeIdentity } from "../shared/identityProvider";
import { assertRenterExposure, renterExposure, replacementValues, totalReplacementValuePence, attachRenterPerson, authorizeCheckoutRetryExposure, paidBookingExposureIssue } from "./lib/rentalExposure";
import { securityReady, paidVerificationNoticeOpen, VERIFICATION_APPROVAL_EXPIRED_NOTE, verificationCanStart, verificationSessionCanOpen, diditCreationSnapshot, canRequestFreshDiditSession, hasCurrentDiditRestartIntent, verificationReuseEligibleStatus, verificationBookingOpen, diditSessionRefreshAllowed, renterVerificationNote, verificationExpired, verificationValidUntil, verificationCoversPickups, verificationDeadlineAt, verificationWindowClosed, diditApprovalWithinVerificationWindow, validDiditEventTimestamp, hasValidVerificationLateOverride, verificationNoticeBlocked, staleVerificationReuseNote } from "../shared/verificationProgress";
import { verificationCoversSelectedPickups } from "../shared/verificationPickupValidity";
import { verificationProposalStillValid } from "../shared/verificationPickupValidity";
import { assertDroneApproval, requiresDroneLicence, droneLicenceStatusForRental } from "./lib/droneVerification";
import { queueVerificationArchive, assertVerificationArchive, saveAccountDiditVerificationWithArchive } from "./verificationArchive";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { retainVerificationArchiveLink } from "./lib/verificationArchiveLink";
import { bumpVerificationRetentionRevision } from "./lib/verificationRetentionRevision";
import { listingImages, listingRentalImages } from "./lib/catalogImages";
import { rentalRefundReference } from "../shared/rentalRefundReference";
import { accountForToken, ownedBooking } from "./lib/rentalChat";
import { assertRentalInventory, assertPhysicalRentalInventory, rentalInventoryDemands, RentalCapacityConflictError, type RentalInventoryCache } from "./lib/rentalInventory";
import { prepareReplacementBookingLines, prepareReplacementBookingValuation, storedBookingComponents } from "./lib/bookingComponentAllocation";
import { CART_STOCK_SYNC_MAX_AGE_MS, isSharedStockSnapshotFresh, assertFreshSharedStock, readSharedStockState } from "./lib/shared_stock_sync";
import { pickupStockNeedsReview, stockQuarantineEnabled } from "./lib/sharedStockQuarantine";
import { reservationPaymentUnresolved } from "./lib/reservationPayment";
import { assertCancellationInventoryRowsResolved } from "./lib/cancellationInventory";
import { checkoutStockReviewEventKey, resolveCheckoutStockReviewAlert, resolveVerificationStockReviewAlert, verificationStockReviewEventKey } from "./lib/checkoutStockReviewAlert";
import { confirmedRentalRefundPence } from "./lib/rentalPaymentPlan";
import { queuePaidRentalConfirmation } from "./lib/paidRentalConfirmation";
import { rentalPaymentSources,rentalCreditSources } from "./lib/rentalPaymentSources";
import { rentalOnlyRefundEvidence } from "./lib/rentalOnlyRefundEvidence";
import { assertCancellationCheckoutCreditIntegrity } from "./lib/cancellationCheckoutCreditIntegrity";
import { postRentalMessage } from "./lib/rentalChat";
import { bookingVerificationProvenance, hasBookingDiditApproval, renterHandoverDetailsReady } from "./lib/renterRentalActionGate";
import { checkoutLocalStockNeedsReview, diditProviderStatusAllowsApproval, hasBookingManualApproval, hasValidPaidCheckoutTimestamp, hasValidPaidConfirmationTimestamp, paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { nextVerificationEvidenceRevision } from "../shared/verificationEvidenceRevision";
import { assertManualVerificationConfirmationArchive } from "./lib/manualBookingVerification";
import { weekendCapAtCheckout } from "./lib/weekendBenefitLedger";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { mutation as fencedMutation, internalMutation as fencedInternalMutation } from "./fencedMutations";
import { assertNoHandoverClosureAllowsRentalTransition, noHandoverClosureBlocksRentalTransition } from "./lib/noHandoverClosureFence";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { belongsToRentalAccount, accountForRental, hasVerifiedRentalEmail, paidVerificationRecipient, rentalOwnedByAccount, rentalAccountMayReceiveHandoverEmail } from "./lib/rentalAccount";
import { cleanRentalCompletionAt } from "./lib/membershipTrialActivation";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { queueRevenueEvidenceSync, scheduleStockReviewFinancial } from "./lib/rentalRevenueSync";
import { approvedRequest, startRequest, finishRequest, cancellationRequestKey } from "./lib/rentalRequestExecution";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeRentalRequests } from "./lib/rentalRequestStatus";
import { inspectionInput } from "./lib/returnInspectionFields";
import { assertKnownReturnListingsCovered, returnInspectionSchedule } from "./lib/returnInspection";
import { archiveCaseConversation, bookingHasCaseArchive } from "./lib/chatCaseArchive";
import { CHAT_ATTACHMENT_LIMIT, isChatImageType } from "../shared/chatAttachmentPolicy";
import { RETURN_EVIDENCE_LINK_TTL_MS, returnEvidenceRecipientHash } from "../shared/returnEvidenceLink";
import { isRejectedPendingDiditBooking } from "./lib/paidCheckoutReceipt";
import { hasCheckoutPaymentEvidence } from "./lib/unpaidCheckoutCancellation";
import { checkoutCreditFullyCoversDue, strictDepositWaiverReason, checkoutWaiverReason } from "./lib/strictDepositWaiver";
import { assertDamageClaimItem, normalizeReturnInspection, sameReturnInspection } from "../shared/returnInspection";
import { hasAmbiguousBookingLateRate, lateFeeQuote, returnControlsSnapshot, returnCustodyPricing } from "./lib/lateFee";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { VERIFICATION_REUSE_DAYS, validReuse, verificationDetail, verificationRecordMatchesSource, verificationUpdateMessage, verificationReuseOwnerMatches, verificationReuseTargetAttested, resubmissionChecksChanged, diditSourceRotationPending } from "./lib/verificationReuse";
import { conflictingDiditAccountClaim } from "./lib/diditAccountClaimBoundary";
import { ACTIVE_DIDIT_VERIFICATION_STATES, DIDIT_SOURCE_SCAN_INCOMPLETE, activeDiditClaimCompetes, diditNoHandoverSourceRetired, findActiveDiditSource, guestDiditConflict, linkedPaidDiditSourceOpen, paidVerificationSourceOpen, recordGuestDiditFence } from "./lib/diditGuestClaimFence";
import { assertCreditOffer } from "./lib/rentalCreditPolicy";
import { assertCancellationRequestCurrent, rentalCancellationStart, bookingCancelKind,cancellationTimingBasis,CANCELLATION_CREDIT_DAYS,isNoRefundWithin48HoursCancellationVersion } from "../src/lib/cancellationPolicy";
import { LEGAL_VERSION, REFUNDABLE_DEPOSIT_LEGAL_VERSION, ASSESSMENT_DEPOSIT_LEGAL_VERSION, CANCELLATION_PROTECTION_LEGAL_VERSION, CARD_HOLD_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSIONS, IMMEDIATE_CLAIM_LEGAL_VERSION, IMMEDIATE_CLAIM_LEGAL_VERSIONS } from "../src/lib/legal";
import { assertAgreementBeforeRelease, snapshotAgreement, readAgreementSnapshot, agreementRequestFingerprint as fingerprintAgreement } from "../shared/rentalAgreement";
import { invoiceDeliveryLegs } from "../shared/rentalDeliveryQuote";


async function checkoutHoldsReadyForClosure(ctx:any, bookingId:any) {
 await assertSwapStockReconciled(ctx,bookingId);
 const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).collect();
 await assertCancellationInventoryRowsResolved(ctx,reservations);
 return reservations;
}

/** Only an attested Stripe create rejection may release an unbound checkout.
 * Network/unknown responses remain pending for provider reconciliation. */
export const checkoutCreationRejected=fencedInternalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
 const b=await ctx.db.get(bookingId);if(!b||b.status!=="pending_payment"||b.stripeCheckoutSessionId||b.stripePaymentIntentId||b.checkoutPaidAt!=null||b.paidConfirmedAt!=null||b.checkoutCreditState==="spent"||b.draftCreditSettlement!=null||b.checkoutPaymentStatus!=null||b.activeAdditionId||b.activeExtensionId||b.activeItemSwapId||b.activeExchangeProposalId)return;
 const paired=await ctx.db.query("replacement_stock_reservations").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).unique();
 if(paired && paired.state!=="released")return;
 const reservations=await checkoutHoldsReadyForClosure(ctx,b._id);
 await releaseReferral(ctx,b);
 const rejectedAt=Date.now();
 await ctx.db.patch(b._id,{status:"cancelled",cancelledAt:rejectedAt,checkoutCreationRejectedAt:rejectedAt});
 await bumpVerificationRetentionRevision(ctx,b);
 await reconcileReleasedCredit(ctx,b);
 for(const r of reservations)if(r.status==="hold"&&r.extensionRequestId===undefined&&r.externalRef===undefined)await ctx.db.patch(r._id,{status:"cancelled",holdExpiresAt:undefined});
 if(b.membershipCheckoutId){const m=await ctx.db.get(b.membershipCheckoutId);if(m&&["creating","open"].includes(m.state))await ctx.db.patch(m._id,{state:"expired"});}
}});


const lineItem = v.object({
  listingId: v.id("listings"),
  title: v.string(),
  start: v.number(),
  end: v.number(),
  qty: v.number(),
  lineTotal: v.number(),
  dailyRate: v.optional(v.number()),
  lateRateBasis: v.optional(v.union(v.literal("unit-v1"), v.literal("line-v1"))),
  pickupTime:v.optional(v.union(v.string(),v.null())),
  returnTime:v.optional(v.union(v.string(),v.null())),
  checkoutAccessoryOffer:v.optional(v.boolean()),
  checkoutAccessoryOfferPercent:v.optional(v.number()),
  checkoutAccessoryOfferOriginalTotal:v.optional(v.number()),
  checkoutAccessoryOfferSaving:v.optional(v.number()),
});

async function availableCreditFor(ctx: any, accountId: any): Promise<number> {
  return (await availableCreditRows(ctx, accountId)).reduce((sum: number, row: any) => sum + row.availablePence, 0) / 100;
}

export const availableCheckoutCredit = internalQuery({
  args: {accountId:v.id("accounts"),kind:v.optional(v.union(v.literal("refund"),v.literal("earned")))},
  handler:async(ctx,{accountId,kind})=>kind ? (await availableCreditRows(ctx,accountId)).filter((r:any)=>r.kind===kind).reduce((n:number,r:any)=>n+r.availablePence,0)/100 : availableCreditFor(ctx,accountId),
});

async function releaseReferral(ctx:any,b:any){
 if(b.referralRedemptionId){const r=await ctx.db.get(b.referralRedemptionId);if(r&&["reserved","paid"].includes(r.state))await ctx.db.patch(r._id,{state:"void"});}
 if(b.referralRewardId){const r=await ctx.db.get(b.referralRewardId);if(r?.state==="available"&&r.reservedBookingId===b._id)await ctx.db.patch(r._id,{reservedBookingId:undefined});}
}

/** Private lookup for an exact submitted checkout retry. No new booking,
 * stock or credit is created, and older attempts without this receipt keep
 * their existing reconciliation path. */
/** A saved Stripe URL is usable only while its exact stock allocation is still valid. */
async function checkoutStockReady(ctx: any, booking: any) {
  if(!booking || booking.status !== "pending_payment" || !booking.stockHoldFingerprint) return false;
  const holds = await ctx.db.query("reservations").withIndex("by_booking", (q: any)=>q.eq("bookingId",booking._id)).collect();
  const now=Date.now();
  if(!holds.length || holds.some((h:any)=>h.status!=="hold" || !h.holdExpiresAt || h.holdExpiresAt<=now)) return false;
  if(stockAllocationFingerprint(booking,holds)!==booking.stockHoldFingerprint) return false;
  try {
    const lines = bookingStockLines<Doc<"bookings">["lineItems"][number]>(booking);
    if (lines.some(line => line.physicalAllocation?.substitution)) {
      if (!booking.replacementManagerStockFingerprint || !await stockTimePrecision(ctx)) return false;
      await bookingClaimItems(ctx, booking);
    }
    await assertRentalInventory(ctx, lines, booking._id);
    return true;
  } catch {
    return false;
  }
}
export const assertCheckoutReservation = internalQuery({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  if(!await checkoutStockReady(ctx,await ctx.db.get(bookingId))) throw Error("This checkout no longer has available stock. Return to your basket and choose available equipment before paying.");
  return true;
}});
/** The unpredictable acceptance ID is a recovery capability; disclose no booking particulars. */
export const recoveryStock = query({args:{requestId:v.string(),token:v.optional(v.string())},handler:async(ctx,a)=>{
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))return {ready:false};
  const b=await ctx.db.query("bookings").withIndex("by_agreement_request",q=>q.eq("agreementRequestId",a.requestId)).unique();
  if(a.token){const account=await accountForToken(ctx,a.token);if(!account || !b || b.accountId!==account._id)return {ready:false};}
  return {ready:await checkoutStockReady(ctx,b)};
}});

export const checkoutAttempt = internalQuery({
  args:{requestId:v.string(),checkoutInputFingerprint:v.string(),basketLease:v.optional(v.object({capability:v.string(),leaseId:v.string()}))},
  handler:async(ctx,a)=>{
    if ((process.env.GUEST_BASKET_CHECKOUT_ENABLED === "true") !== !!a.basketLease) throw new Error("Basket checkout is unavailable. Refresh and try again.");
    const b=await ctx.db.query("bookings").withIndex("by_agreement_request",q=>q.eq("agreementRequestId",a.requestId)).unique();
    if(!b?.checkoutInputFingerprint)return null;
    await assertExistingBookingLease(ctx,b,a.basketLease);
    if(b.status!=="pending_payment")throw new ConvexError({code:"CHECKOUT_CLOSED",message:"This checkout has completed or closed. Open your existing booking, or refresh checkout and review a new attempt."});
    return {bookingId:b._id,sessionId:b.stripeCheckoutSessionId,membershipCheckoutId:b.membershipCheckoutId,
      securityWaiverReason:b.securityWaiverReason,
      isReplacement:!!readAgreementSnapshot(b.agreementSnapshot)?.replacementAcceptance,
      fingerprintMatches:b.checkoutInputFingerprint===a.checkoutInputFingerprint};
  },
});

export const depositWaiverEligibility = internalQuery({
  args: {
    accountId: v.id("accounts"), replacementValuePence: v.number(), starts: v.array(v.number()),
    agreementName: v.optional(v.string()), billingAddress: v.optional(v.string()),
  },
  handler: async (ctx, { accountId, replacementValuePence, starts, agreementName, billingAddress }) =>
    strictDepositWaiverReason(ctx, await ctx.db.get(accountId), replacementValuePence, starts, agreementName, billingAddress),
});

/** Re-check the exact waiver basis captured by a pending booking before an
 * unpaid Checkout URL is reused. Existing completed payments use their saved
 * agreement and never pass through this query. */
export const currentCheckoutWaiver = internalQuery({
  args:{bookingId:v.id("bookings")},
  handler:async(ctx,{bookingId})=>{
    const booking=await ctx.db.get(bookingId);
    if(!booking||booking.membershipCheckoutId||!(booking.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION||isCardHoldSecurityPolicy(booking.securityPolicyVersion)))return undefined;
    const values=booking.replacementValues;
    if(!Array.isArray(values)||!Array.isArray(booking.lineItems)||!booking.lineItems.length)return undefined;
    const valuePence=booking.lineItems.reduce((sum:number,line:any)=>{
      const value=replacementValueForLine(values,line);
      return typeof value==="number"&&Number.isSafeInteger(value)&&Number.isSafeInteger(line.qty)&&line.qty>0?sum+value*line.qty:NaN;
    },0);
    if(!Number.isSafeInteger(valuePence)||valuePence<=0)return undefined;
    const account=booking.accountId?await ctx.db.get(booking.accountId):null;
    return strictDepositWaiverReason(ctx,account,valuePence,verificationPickupInstants(booking) ?? [],booking.agreementName,booking.billingAddress);
  },
});

export const createPending = fencedInternalMutation({
  args: {
    basketLease: v.optional(v.object({ capability: v.string(), leaseId: v.string(), generation: v.number() })),
    pricingVersion:v.optional(v.string()),discountAllocationVersion:v.optional(v.string()),benefitKind:v.optional(v.string()),useAccountCredit:v.optional(v.boolean()),
    refundCreditApplied:v.optional(v.number()),earnedCreditApplied:v.optional(v.number()),
    referralCode:v.optional(v.string()),referralRewardId:v.optional(v.id("referral_rewards")),
    customerEmail: v.string(),
    customerName: v.optional(v.string()),
    phone: v.optional(v.string()),
    fulfilment: v.union(v.literal("pickup"), v.literal("delivery")),
    deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
    address: v.optional(v.string()),
    billingAddress: v.optional(v.string()),
    billingPostcode: v.optional(v.string()),
    deliveryFee: v.number(),
    sameDayFee: v.optional(v.number()),
    lineItems: v.array(lineItem),
    subtotal: v.number(),
    depositAmount: v.number(),
    depositHoldAmount: v.optional(v.number()),
    securityPolicyVersion: v.optional(v.string()),
    cancellationProtectionEnabled:v.optional(v.boolean()),
    savedCardLimit: v.optional(v.number()),
    promoCode: v.optional(v.string()),
    discount: v.optional(v.number()),
    total: v.number(),
    expectedTotalDue: v.number(),
    membershipCreditApplied: v.optional(v.number()),
    membershipSignupOfferSaving: v.optional(v.number()),
    weekendSaving: v.optional(v.number()),
    loyaltySaving: v.optional(v.number()),
    quotedDeliveryFee: v.optional(v.number()),
    creditAccountId: v.optional(v.id("accounts")),
    deliveryBenefitMonth: v.optional(v.string()),
    securityWaiverReason: v.optional(v.string()),
    expectedCheckoutAmountPence:v.optional(v.number()),
    membershipCheckoutId: v.optional(v.id("membership_checkouts")),
    accountAccessRequired: v.optional(v.boolean()),
    accountId: v.optional(v.id("accounts")),
    repeatSourceBookingId: v.optional(v.id("bookings")),
    repeatSourceFingerprint: v.optional(v.string()),
    currency: v.string(),
    agreementName: v.optional(v.string()),
    agreementRequestId: v.optional(v.string()),
    checkoutInputFingerprint: v.optional(v.string()),
    expectedExistingBookingId: v.optional(v.id("bookings")),
    checkoutPhotoCapabilityHash: v.optional(v.string()),
    checkoutPhotoProfileConsent: v.optional(v.boolean()),
    securityHoldConsent: v.optional(v.boolean()),
    laterChargeConsent: v.optional(v.boolean()),
    deliveryAccepted: v.optional(v.boolean()),
    agreementDocs: v.optional(
      v.array(v.object({ kind: v.string(), version: v.string() })),
    ),
    protection: v.optional(v.string()),
    idVerifyStatus: v.optional(v.literal("required")),
    verificationProvider: v.optional(v.literal("didit")),
    pickupTime: v.optional(v.string()),
    returnTime: v.optional(v.string()),
    replacementQuoteProof: v.optional(v.object({ quoteId: v.id("component_replacement_quotes"), pricingDigest: v.string(), guestOwnerDigest: v.optional(v.string()) })),
  },
  handler: async (ctx, a) => {
    const basketCutover = process.env.GUEST_BASKET_CHECKOUT_ENABLED === "true";
    if (basketCutover !== !!a.basketLease) throw new Error("Basket checkout is unavailable. Refresh and try again.");
    if (typeof a.phone !== "string") throw new Error("Enter a valid phone number for your rental.");
    if (!Boolean(isCheckoutPhone(a.phone))) {
      // Only a previously admitted exact attempt may retain a legacy phone.
      // Resolve and validate its lease before quote authorization or any write.
      if (!isPhoneLike(a.phone) || !a.agreementRequestId || !/^[a-zA-Z0-9-]{16,80}$/.test(a.agreementRequestId))
        throw new Error("Enter a valid phone number for your rental.");
      a.phone = a.phone.trim();
      const previous = await ctx.db.query("bookings").withIndex("by_agreement_request", q => q.eq("agreementRequestId", a.agreementRequestId)).unique();
      const exact = fingerprintAgreement({...a,expectedExistingBookingId:undefined,basketLease:undefined});
      if (!previous || previous.status !== "pending_payment" || !previous.stripeCheckoutSessionId || previous.agreementRequestFingerprint !== exact ||
          (a.expectedExistingBookingId && String(previous._id) !== String(a.expectedExistingBookingId)) ||
          (a.accountId ? String(previous.accountId) !== String(a.accountId) : previous.guestEmail?.trim().toLowerCase() !== a.customerEmail.trim().toLowerCase()))
        throw new Error("Enter a valid phone number for your rental.");
      await assertExistingBookingLease(ctx, previous, a.basketLease);
      if (a.accountId) {
        const owner = await ctx.db.get(a.accountId);
        if (!owner || owner.blockedAt != null || owner.email !== a.customerEmail.trim().toLowerCase())
          throw new Error("Rental account does not match the checkout customer.");
      }
    } else a.phone = a.phone.trim();
    assertNewRentalPickups(a.lineItems.map(line => ({ start: line.start, pickupTime: line.pickupTime ?? a.pickupTime })));
    let transactionAllocation: object | undefined;
    let agreementReplacementOffer: {quoteId:string;acceptedAt:number;offer:Record<string, unknown>} | undefined;
    if (a.replacementQuoteProof) {
      transactionAllocation = await authorizeAcceptedReplacementForBooking(ctx, a.replacementQuoteProof, a);
      const acceptedQuote = await ctx.db.get(a.replacementQuoteProof.quoteId);
      if (!acceptedQuote?.offer || !acceptedQuote.acceptedAt) throw Error("The replacement acceptance evidence needs review.");
      agreementReplacementOffer = {quoteId:String(a.replacementQuoteProof.quoteId), acceptedAt:acceptedQuote.acceptedAt, offer:acceptedQuote.offer};
      const draft = { customerEmail: a.customerEmail, accountId: a.accountId, status: "pending_payment", lineItems: a.lineItems, pickupTime: a.pickupTime, returnTime: a.returnTime };
      const equipmentValuePence = await totalReplacementValuePence(ctx, draft, a.lineItems, transactionAllocation);
      prepareReplacementBookingLines(ctx, transactionAllocation, a.lineItems);
      if (!Number.isSafeInteger(equipmentValuePence) || Math.round(cardLimitForPolicy(a.securityPolicyVersion, equipmentValuePence / 100) * 100) !== Math.round((a.savedCardLimit ?? NaN) * 100)) throw Error("The replacement security value changed. Review it again.");
      const customerAccount = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", a.customerEmail.trim().toLowerCase())).first();
      const expectedWaiver = await checkoutWaiverReason(ctx, a, equipmentValuePence, customerAccount);
      if (a.securityWaiverReason !== expectedWaiver) throw Error("Your deposit eligibility changed; review checkout before paying.");
      if (process.env.COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT !== "true")
        throw Error("Component substitutions are not available at checkout.");
    }
    if (a.lineItems.some(line => Object.prototype.hasOwnProperty.call(line, "componentReplacement")))
      throw Error("Component substitutions are not available at checkout.");
    if(a.fulfilment === "pickup" && a.deliveryLegs !== undefined)throw Error("Pickup bookings cannot include a delivery option.");
    let previousAttempt:any=null;
    let authenticatedExistingAccount = false;
    let checkoutPhotoExpectedAvatarRevision: number | undefined;
    if(a.accountId){
      const owner=await ctx.db.get(a.accountId);
      if(!owner||owner.blockedAt!=null||owner.email!==a.customerEmail.trim().toLowerCase())throw Error("Rental account does not match the checkout customer.");
      if (a.accountAccessRequired === false && a.checkoutPhotoCapabilityHash) checkoutPhotoExpectedAvatarRevision = owner.avatarUploadRevision ?? 0;
      authenticatedExistingAccount = a.accountAccessRequired === false && typeof owner.emailVerifiedAt === "number" && Number.isSafeInteger(owner.emailVerifiedAt) && owner.emailVerifiedAt > 0 && owner.emailVerifiedAt <= Date.now() && !owner.emailVerificationRequired && !!owner.avatarStorageId && owner.avatarStorageId === owner.avatarOwnedStorageId && !!(await ctx.db.system.get(owner.avatarStorageId));
    }
    if(a.checkoutInputFingerprint&&!/^[a-f0-9]{64}$/.test(a.checkoutInputFingerprint))throw Error("Invalid checkout receipt.");
    const newAgreement = a.agreementDocs?.some(d => [LEGAL_VERSION,REFUNDABLE_DEPOSIT_LEGAL_VERSION,ASSESSMENT_DEPOSIT_LEGAL_VERSION,CANCELLATION_PROTECTION_LEGAL_VERSION,CARD_HOLD_LEGAL_VERSION,...SETUP_INTENT_LEGAL_VERSIONS,...IMMEDIATE_CLAIM_LEGAL_VERSIONS].includes(d.version));
    if ((hasCashDepositPolicy(a.securityPolicyVersion) || isCardHoldSecurityPolicy(a.securityPolicyVersion) || isSetupIntentSecurityPolicy(a.securityPolicyVersion)) && !newAgreement) throw Error("Review and accept the current security agreements before paying.");
    const agreementRequestFingerprint = a.agreementRequestId ? fingerprintAgreement({...a,expectedExistingBookingId:undefined,basketLease:undefined}) : undefined;
    if (newAgreement && !a.agreementRequestId) throw Error("An agreement acceptance attempt is required.");
    if (a.agreementRequestId) {
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(a.agreementRequestId)) throw Error("Invalid acceptance attempt.");
      const previous = await ctx.db.query("bookings").withIndex("by_agreement_request", q => q.eq("agreementRequestId", a.agreementRequestId)).unique();
      if (a.expectedExistingBookingId && String(previous?._id) !== String(a.expectedExistingBookingId)) throw Error("This checkout changed while being checked. Please do not pay again while we reconcile it.");
      if (previous) {
        await assertExistingBookingLease(ctx,previous,a.basketLease);
        if (previous.status !== "pending_payment") throw Error("This acceptance attempt has already completed or closed. Use the existing booking.");
        previousAttempt=previous;
        if (previous.agreementRequestFingerprint !== agreementRequestFingerprint)
          return {bookingId:previous._id,creditApplied:previous.creditApplied??0,reused:true,staleCheckout:true,sessionId:previous.stripeCheckoutSessionId};
      }
    }
    if (a.expectedExistingBookingId && !previousAttempt) throw Error("This checkout changed while being checked. Please do not pay again while we reconcile it.");
    const retryExposure = previousAttempt ? await authorizeCheckoutRetryExposure(ctx, previousAttempt._id, a) : undefined;
    if (transactionAllocation) {
      const draft = { customerEmail: a.customerEmail, accountId: a.accountId, status: "pending_payment", lineItems: a.lineItems, pickupTime: a.pickupTime, returnTime: a.returnTime };
      await assertRenterExposure(ctx, draft, a.lineItems, undefined, transactionAllocation, retryExposure);
    }
    if(a.securityPolicyVersion===REFUNDABLE_DEPOSIT_POLICY_VERSION && a.securityWaiverReason)throw Error("The refundable deposit cannot be waived by membership or a prior rental.");
    const activeSecurityPolicy = currentRentalSecurityPolicy(process.env);
    if (a.securityPolicyVersion !== activeSecurityPolicy)
      throw Error("The rental security terms changed. Review the current terms before paying.");
    if(a.cancellationProtectionEnabled && (process.env.CANCELLATION_PROTECTION_POLICY_ENABLED!=="true"||a.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION))throw Error("The cancellation protection policy is not enabled.");
    const creditFunding=a.pricingVersion===CREDIT_FUNDING_VERSION;
    const single=a.pricingVersion===SINGLE_BENEFIT_VERSION||creditFunding;
    if(a.pricingVersion&&!single)throw Error("Unsupported pricing version.");
    const account=a.creditAccountId?await ctx.db.get(a.creditAccountId):null;
    const accessoryOfferIndexes=a.lineItems.flatMap((line,index)=>line.checkoutAccessoryOffer?[index]:[]);
    if(accessoryOfferIndexes.length>CHECKOUT_ACCESSORY_OFFER_LIMIT)throw Error("Choose up to three checkout accessories.");
    const discountEligibleSubtotal=Math.round(a.lineItems.reduce((sum,line)=>sum+(line.checkoutAccessoryOffer?0:line.lineTotal),0)*100)/100;
    const accessoryOfferPercent=accessoryOfferIndexes.length?checkoutAccessoryPercent(discountEligibleSubtotal):null;
    if(accessoryOfferIndexes.length&&accessoryOfferPercent===null)throw Error("Checkout accessories need at least £150 of compatible equipment in your basket.");
    for(const line of a.lineItems){
      if(!line.checkoutAccessoryOffer){
        if(line.checkoutAccessoryOfferPercent!==undefined||line.checkoutAccessoryOfferOriginalTotal!==undefined||line.checkoutAccessoryOfferSaving!==undefined)
          throw Error("Invalid checkout accessory offer details.");
        continue;
      }
      if(line.checkoutAccessoryOfferPercent!==accessoryOfferPercent||line.checkoutAccessoryOfferOriginalTotal===undefined||line.checkoutAccessoryOfferSaving===undefined)
        throw Error("The checkout accessory offer changed. Review the updated basket before paying.");
      const computed=checkoutAccessoryTotals(line.checkoutAccessoryOfferOriginalTotal,accessoryOfferPercent!);
      if(Math.round(computed.total*100)!==Math.round(line.lineTotal*100)||Math.round(computed.saving*100)!==Math.round(line.checkoutAccessoryOfferSaving*100))
        throw Error("The checkout accessory offer changed. Review the updated basket before paying.");
    }
    let friend:any=null,reward:any=null;
    if(single){
      if(!creditFunding&&(a.earnedCreditApplied??0)>0&&a.benefitKind!=="earned_credit")throw Error("Earned credit cannot stack with another benefit.");
      if(a.benefitKind==="earned_credit"&&((a.discount??0)!==(a.membershipSignupOfferSaving??0)||a.deliveryFee!==(a.quotedDeliveryFee??a.deliveryFee)))throw Error("Only one price benefit can apply, plus the one-time joining credit.");
      if(["referral_friend","referral_reward"].includes(a.benefitKind??"")){
        const cardHoldPolicy=isCardHoldSecurityPolicy(a.securityPolicyVersion),setupIntentPolicy=isSetupIntentSecurityPolicy(a.securityPolicyVersion);
        const value = isSavedCardRental(a) || cardHoldPolicy ? (await Promise.all(a.lineItems.map(line=>ctx.db.get(line.listingId)))).reduce((n,item,i)=>n+(item?.depositAmount??0)*a.lineItems[i].qty,0) : undefined;
        const normalDeposit = setupIntentPolicy||cardHoldPolicy?0:a.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION && value !== undefined ? a.securityWaiverReason?0:assessmentDepositFor(value) : hasCashDepositPolicy(a.securityPolicyVersion) && value !== undefined ? refundableDepositFor(value) : value === undefined ? Math.round((a.depositHoldAmount??0)*50)/100 : depositChargeFor(a.protection === "deposit" ? "deposit" : "verify",value);
        const normalHold=cardHoldPolicy&&value!==undefined?(a.securityWaiverReason?0:cardHoldFor(value)):undefined;
        if((a.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&!cardHoldPolicy&&a.securityWaiverReason)||a.depositAmount!==normalDeposit||(normalHold!==undefined&&a.depositHoldAmount!==normalHold))throw Error("Referral offers require normal upfront security.");
        if(a.benefitKind==="referral_friend"){
          friend=await referralEligibility(ctx,account,a.referralCode??"");
          if(!friend.valid)throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
          if(Math.round(((a.discount??0)-(a.membershipSignupOfferSaving??0))*100)!==Math.round(Math.min(10,discountEligibleSubtotal)*100))throw Error("Referral price changed.");
        }else{
          reward=await availableReferralReward(ctx,account);
          if(!reward||reward._id!==a.referralRewardId||Math.round(((a.discount??0)-(a.membershipSignupOfferSaving??0))*100)!==Math.round(discountEligibleSubtotal*40))throw Error("Your referral reward is no longer available.");
        }
      }
    }
    const customerEmail = a.customerEmail.trim().toLowerCase();
    if (!customerEmail) throw new Error("Customer email is required.");
    if (a.creditAccountId) {
      const creditAccount = await ctx.db.get(a.creditAccountId);
      if (!creditAccount || creditAccount.email.trim().toLowerCase() !== customerEmail)
        throw new Error("Account credit belongs to a different customer.");
    }
    const customerAccount = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", customerEmail)).first();
    if (customerAccount?.blockedAt != null) throw Error("This account is blocked. Contact DB Cinema Rentals.");
    if (a.promoCode?.toLowerCase() === FIRST_ORDER_VOUCHER_CODE && (!a.accountId || a.accountId !== customerAccount?._id))
      throw new ConvexError({ code: CHECKOUT_PROMO_UNAVAILABLE, message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE });
    await assertFirstOrderReservation(ctx, customerAccount, a.promoCode);
    if (a.promoCode?.toLowerCase() === FIRST_ORDER_VOUCHER_CODE &&
      ((a.membershipSignupOfferSaving ?? 0) !== 0 || (!creditFunding && ((a.membershipCreditApplied ?? 0) !== 0 || (a.earnedCreditApplied ?? 0) !== 0)) ||
       (a.weekendSaving ?? 0) !== 0 || (a.loyaltySaving ?? 0) !== 0 || a.deliveryBenefitMonth || (a.benefitKind && a.benefitKind !== "promo") || a.referralCode || a.referralRewardId ||
       Math.round((a.discount ?? 0) * 100) > Math.round(discountEligibleSubtotal * 10)))
      throw Error("DB10OFF cannot stack with other price benefits.");
    if (a.deliveryBenefitMonth) {
      const account = a.creditAccountId ? await ctx.db.get(a.creditAccountId) : null;
      if (a.deliveryBenefitMonth !== londonMonth() || a.fulfilment !== "delivery" || a.deliveryFee !== 0 || !await studioDeliveryAvailable(ctx, account, a.deliveryBenefitMonth, !!(a.membershipCheckoutId && (await ctx.db.get(a.membershipCheckoutId))?.tier === "studio")))
        throw Error("Your included London delivery has already been reserved. Review the updated total before paying.");
    }
    let membershipFeePence=0;
    if (a.membershipCheckoutId) {
      const checkout = await ctx.db.get(a.membershipCheckoutId);
      if (!checkout || checkout.accountId !== a.creditAccountId || checkout.state !== "creating" || checkout.expiresAt <= Date.now()) throw Error("Membership checkout reservation expired.");
      if (a.securityWaiverReason === "new_paid_membership") throw Error("Membership added at checkout cannot waive this rental’s security payment.");
      const tier=tierByKey(checkout.tier);
      if(!tier)throw Error("Membership plan changed. Refresh checkout before paying.");
      membershipFeePence=checkout.intro==="trial"?0:Math.round(tier.monthlyGbp*100);
    } else if (a.securityWaiverReason === "new_paid_membership") throw Error("A paid membership checkout is required for this security benefit.");
    let customer = await ctx.db
      .query("customers")
      .withIndex("by_email", (q) => q.eq("email", customerEmail))
      .first();
    if (!customer) {
      const id = await ctx.db.insert("customers", {
        email: customerEmail,
        name: a.customerName,
        phone: a.phone,
        savedAddress: a.billingAddress,
      });
      customer = await ctx.db.get(id);
    } else {
      // Older checkout-created customer rows may have been created before a
      // phone was required. Fill blank fields from this validated checkout,
      // without replacing contact details the renter already supplied.
      const missingContact: Record<string, string> = {};
      if (!String(customer.phone ?? "").trim() && a.phone?.trim())
        missingContact.phone = a.phone.trim();
      if (!String(customer.name ?? "").trim() && a.customerName?.trim())
        missingContact.name = a.customerName.trim();
      if (!String(customer.savedAddress ?? "").trim() && a.billingAddress?.trim())
        missingContact.savedAddress = a.billingAddress.trim();
      if (Object.keys(missingContact).length) {
        await ctx.db.patch(customer._id, missingContact);
        customer = await ctx.db.get(customer._id);
      }
    }

    let swapBenefitRule: {version:"encore-percent-v1";percent:number}|undefined;
    if ((a.loyaltySaving ?? 0) > 0) {
      const loyaltyAccount = a.creditAccountId ? await ctx.db.get(a.creditAccountId) : null;
      const progress = loyaltyAccount ? await loyaltyProgress(ctx,loyaltyAccount) : null;
      const benefitAccount = loyaltyAccount ? await membershipRentalBenefitAccount(ctx,loyaltyAccount) : null;
      const assignedEncoreLevel = loyaltyAccount?.adminEncoreLevel;
      const hasAssignedEncore = assignedEncoreLevel === 1 || assignedEncoreLevel === 2 || assignedEncoreLevel === 3;
      if (!loyaltyAccount || !progress?.eligible || loyaltyAccount.blockedAt != null ||
          (!hasAssignedEncore && !hasFirstEligibleRentalConfirmation(benefitAccount)))
        throw Error("Your Encore benefit changed. Review the updated rental total.");
      const expectedLoyalty = single ? Math.round(discountEligibleSubtotal*progress.percent)/100 : Math.round((discountEligibleSubtotal-(a.discount??0)+a.loyaltySaving!)*10)/100;
      if (Math.round(expectedLoyalty*100) !== Math.round(a.loyaltySaving!*100)) throw Error("Your Encore rental saving changed.");
      if (single && a.benefitKind === "loyalty" && !(a.membershipSignupOfferSaving ?? 0) && Math.round((a.discount ?? 0) * 100) === Math.round(a.loyaltySaving! * 100))
        swapBenefitRule = {version:"encore-percent-v1",percent:progress.percent};
    }
    // ── store-credit reservation (transactional, double-spend-safe) ──
    // Cap to the account's available balance MINUS credit already reserved by its other pending
    // checkouts, so two concurrent checkouts can't both spend the same credit (each serializable
    // mutation sees the other's reservation). An aborted/deleted pending booking releases its
    // reservation automatically; the actual decrement still happens on confirm.
    let allocations:any[]|undefined;
    let creditApplied = 0;
    if(single){
      if(a.useAccountCredit===false&&((a.refundCreditApplied??0)>0||(a.earnedCreditApplied??0)>0))throw Error("Account credit was not selected for this checkout.");
      const refund=a.refundCreditApplied??0,earned=a.earnedCreditApplied??0;
      const creditPence=[refund,earned].map(value=>Math.round(value*100));
      if(![refund,earned].every(n=>Number.isFinite(n)&&n>=0)||!creditPence.every(Number.isSafeInteger)||creditPence[0]+creditPence[1]>Math.round(a.total*100)-Math.round(a.depositAmount*100))throw Error("Invalid credit allocation.");
      if((refund+earned)>0&&!a.creditAccountId)throw Error("Account credit requires an account.");
      allocations=a.creditAccountId?await creditPlan(ctx,a.creditAccountId,refund,earned):[];
      creditApplied=Math.round((refund+earned)*100)/100;
    }
    if (!single && a.creditAccountId) {
      const available = await availableCreditFor(ctx, a.creditAccountId);
      creditApplied = Math.min(available, Math.max(0, a.total - a.depositAmount));
    }
    let membershipCreditApplied = 0;
    if (a.membershipCheckoutId) {
      const checkout = (await ctx.db.get(a.membershipCheckoutId))!;
      if (checkout.bookingId) throw Error("Membership credit is already reserved for another rental.");
      const account = await ctx.db.get(checkout.accountId);
      const primaryReduction=(a.discount??0)-(a.membershipSignupOfferSaving??0);
      const expectedOffer = Math.min(membershipSignupOffer(checkout.tier,checkout.intro,discountEligibleSubtotal+(a.quotedDeliveryFee??a.deliveryFee),!!(account?.membershipSignupOfferUsed || account?.starterRentalOfferUsed)),Math.max(0,discountEligibleSubtotal-primaryReduction));
      if ((a.membershipSignupOfferSaving ?? 0) !== expectedOffer) throw Error("Your Membership welcome offer changed. Review the updated total before paying.");
      const immediate = checkoutMembershipCredit(checkout.tier, checkout.intro,
        Math.round(Math.max(0, a.subtotal - (a.discount ?? 0) - (creditFunding ? 0 : creditApplied)) * 100), account?.membershipCreditDebtPence);
      membershipCreditApplied = single&&!creditFunding&&a.benefitKind!=="earned_credit"?0:immediate.appliedPence / 100;
    }
    if (Math.round((a.membershipCreditApplied ?? 0) * 100) !== Math.round(membershipCreditApplied * 100))
      throw Error("Your first-month credit changed. Review the updated total before paying.");
    creditApplied = Math.round((creditApplied + membershipCreditApplied) * 100) / 100;
    if (!a.membershipCheckoutId && (a.membershipSignupOfferSaving ?? 0) > 0) throw Error("A paid membership checkout is required for this offer.");
    const chargedTotal = a.total - creditApplied;
    // Credit can be spent in another checkout between the preview and this mutation.
    // Reject atomically before a booking or Stripe session is created.
    if (Math.round(chargedTotal * 100) !== Math.round(a.expectedTotalDue * 100))
      throw new Error("Your available credit changed. Review the updated total before paying.");
    const checkoutExpectedAmountPence=Math.round(chargedTotal*100)+membershipFeePence;
    if(a.expectedCheckoutAmountPence!==undefined&&a.expectedCheckoutAmountPence!==checkoutExpectedAmountPence)
      throw new Error("The Stripe checkout amount changed. Review the updated total before paying.");

    const prepared = transactionAllocation ? prepareReplacementBookingValuation(ctx, transactionAllocation, a.lineItems) : undefined;
    const valuationLines = prepared?.valuationLines ?? a.lineItems;
    const exposure = await assertRenterExposure(ctx, { customerEmail, accountId: a.accountId, status: "pending_payment", lineItems: a.lineItems, pickupTime: a.pickupTime, returnTime: a.returnTime }, a.lineItems, undefined, transactionAllocation, retryExposure);
    const values = await replacementValues(ctx, { lineItems: valuationLines }, valuationLines, prepared?.valuationCapability);
    const savedCard = isSavedCardRental(a);
    const cardHoldPolicy=isCardHoldSecurityPolicy(a.securityPolicyVersion);
    const setupIntentPolicy=isSetupIntentSecurityPolicy(a.securityPolicyVersion);
    const assessmentPolicy=a.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION;
    const refundablePolicy = hasCashDepositPolicy(a.securityPolicyVersion);
    const equipmentValue = valuationLines.reduce((n,line)=>n+(replacementValueForLine(values,line)??0)*line.qty/100,0);
    const concurrentEquipmentValue = exposure.bookingPeakPence / 100;
    // The saved-card allowance is tied to the complete booked basket even when
    // its items are used on different dates. Only an actual temporary card
    // hold is based on peak concurrent exposure.
    const cardLimit = savedCard ? cardLimitForPolicy(a.securityPolicyVersion,equipmentValue) : undefined;
    if (a.securityWaiverReason && !["active_membership", "encore"].includes(a.securityWaiverReason))
      throw Error("This deposit exemption is no longer available.");
    if (!assessmentPolicy && !cardHoldPolicy && a.securityWaiverReason)
      throw Error("This checkout does not support a deposit exemption.");
    const waiverPolicy=assessmentPolicy||cardHoldPolicy;
    const expectedWaiverReason=await checkoutWaiverReason(ctx,a,Math.round(equipmentValue*100),customerAccount);
    if(previousAttempt){
      const staleWaiver=previousAttempt.securityWaiverReason!==expectedWaiverReason || a.securityWaiverReason!==expectedWaiverReason;
      if(staleWaiver)return {bookingId:previousAttempt._id,creditApplied:previousAttempt.creditApplied??0,reused:true,staleCheckout:true,sessionId:previousAttempt.stripeCheckoutSessionId};
      if(!previousAttempt.stripeCheckoutSessionId)throw Error("This checkout is still pending reconciliation. Do not submit a second acceptance or payment.");
      return {bookingId:previousAttempt._id,creditApplied:previousAttempt.creditApplied??0,reused:true,sessionId:previousAttempt.stripeCheckoutSessionId};
    }
    await assertRecoveryCodeReservation(ctx, customerEmail, a.promoCode);
    if(checkoutProfilePhotoRequired() && !authenticatedExistingAccount && !a.checkoutPhotoCapabilityHash) throw Error("Upload a profile photo before continuing to payment. If you cannot see the upload, refresh checkout.");
    if (waiverPolicy && a.securityWaiverReason !== expectedWaiverReason) {
      if (verificationDetail(a.customerName) !== verificationDetail(a.agreementName))
        throw new ConvexError({ code: "CHECKOUT_SIGNER_MISMATCH", message: "Use the same full name in your booking details and signature to confirm the security amount." });
      throw Error("Your deposit eligibility changed; review checkout before paying.");
    }
    const waiverValid=!!expectedWaiverReason;
    const requiredDeposit=setupIntentPolicy||cardHoldPolicy?0:assessmentPolicy?(waiverValid?0:assessmentDepositFor(equipmentValue)):refundablePolicy?refundableDepositFor(equipmentValue):0;
    const requiredHold=cardHoldPolicy?(waiverValid?0:cardHoldFor(concurrentEquipmentValue)):undefined;
    if(assessmentPolicy&&a.depositAmount!==requiredDeposit)
      throw Error("The refundable deposit changed. Review the current amount before paying.");
    if(cardHoldPolicy&&(a.depositAmount!==0||(a.depositHoldAmount??0)!==requiredHold||a.savedCardLimit!==0))
      throw Error("The card authorisation amount changed. Review the hold and accept the current agreement before paying.");
    if (savedCard && (a.depositAmount !== requiredDeposit || (refundablePolicy && !assessmentPolicy && !!a.securityWaiverReason) || (a.depositHoldAmount ?? 0) !== 0 || a.savedCardLimit !== cardLimit || !a.laterChargeConsent))
      throw Error("Review the current saved-card limit and explicitly consent; review the quoted refundable deposit and no additional card hold is permitted.");
    const acceptedAt = Date.now();
    const cardConsent = setupIntentPolicy&&cardLimit!==undefined?(isImmediateClaimSecurityPolicy(a.securityPolicyVersion)?immediateClaimConsentText(cardLimit):setupIntentConsentText(cardLimit)):assessmentPolicy?assessmentConsentText(a.depositAmount):cardLimit !== undefined ? savedCardConsentText(cardLimit,refundablePolicy?a.depositAmount:undefined) : undefined;
    const bookingLines = prepared?.bookingLines ?? identifyNewBookingLines(a.lineItems);
    const agreementSnapshot = newAgreement ? snapshotAgreement({...a,lineItems:bookingLines,savedCardConsentText:cardConsent,agreementReplacementValues:values,agreementReplacementOffer}, acceptedAt, chargedTotal, creditApplied) : undefined;
    const discountPickupDates = rentalDiscountPickupDates(a.discountAllocationVersion, a.lineItems);
    const checkoutFunding = accessoryOfferIndexes.length
      ? checkoutAccessoryLineAllocation(a.lineItems.map(line=>line.lineTotal),accessoryOfferIndexes,[a.deliveryFee],a.discount??0,membershipCreditApplied,creditApplied-membershipCreditApplied,a.sameDayFee?[a.sameDayFee]:[],discountPickupDates)
      : checkoutLineAllocation(a.lineItems.map(line=>line.lineTotal),[a.deliveryFee],a.discount??0,membershipCreditApplied,creditApplied-membershipCreditApplied,a.sameDayFee?[a.sameDayFee]:[],discountPickupDates);
    const checkoutFundingSources = allocations ? checkoutCreditSources<Id<"credits">>(checkoutFunding, allocations).map(source=>({...source,lineIndex:source.lineIndex>=a.lineItems.length?-1:source.lineIndex})) : undefined;
    const bookingId = await ctx.db.insert("bookings", {
      pricingVersion:a.pricingVersion,discountAllocationVersion:a.discountAllocationVersion,benefitKind:a.benefitKind,weekendSaving:a.weekendSaving,weekendCapUsedPence:weekendCapAtCheckout(a.benefitKind,a.weekendSaving),swapBenefitRule,useAccountCredit:a.useAccountCredit,
      refundCreditApplied:a.refundCreditApplied,earnedCreditApplied:a.earnedCreditApplied,creditAllocations:allocations,
      referralCode:friend?.code,referralRewardId:reward?._id,
      customerId: customer!._id,
      guestEmail: customerEmail, checkoutRecipientEmail: customerEmail,
      renterPersonKey: exposure.personKey,
      replacementValues: values,
      accountId: a.accountId,
      guestName: a.customerName?.trim(),
      guestPhone: a.phone?.trim(),
      status: "pending_payment",
      lineItems: bookingLines,
      itemPaymentLedgerVersion: 1,
      fundingIdentityVersion: "line-id-v1" as const,
      checkoutLineFunding: checkoutFunding.slice(0,a.lineItems.length).map((funding,index)=>({lineInstanceId:bookingLines[index].lineInstanceId,listingId:a.lineItems[index].listingId,start:a.lineItems[index].start,end:a.lineItems[index].end,qty:a.lineItems[index].qty,...funding})),
      checkoutLineCreditSources: checkoutFundingSources,
      fulfilment: a.fulfilment,
      deliveryLegs: a.fulfilment === "delivery" ? a.deliveryLegs ?? "round_trip" : undefined,
      address: a.address,
      billingAddress: a.billingAddress,
      billingPostcode: a.billingPostcode,
      deliveryFee: a.deliveryFee,
      sameDayFee: a.sameDayFee ?? 0,
      subtotal: a.subtotal,
      discount: a.discount ?? 0,
      promoCode: a.promoCode,
      depositAmount: a.depositAmount,
      depositHoldAmount: a.depositHoldAmount,
      securityPolicyVersion: a.securityPolicyVersion,
      cancellationProtectionEnabled:a.cancellationProtectionEnabled,
      savedCardLimit: cardLimit,
      savedCardStatus: savedCard ? "awaiting_payment" : undefined,
      savedCardConsentText: cardConsent,
      depositHoldStatus: a.depositHoldAmount ? "awaiting_payment" : undefined,
      total: chargedTotal,
      checkoutExpectedAmountPence,
      creditApplied,
      checkoutCreditState: "unspent",
      membershipCreditApplied,
      membershipSignupOfferSaving: a.membershipSignupOfferSaving,
      deliveryBenefitMonth: a.deliveryBenefitMonth,
      deliveryBenefitAccountId: a.deliveryBenefitMonth ? a.creditAccountId : undefined,
      securityWaiverReason: a.securityWaiverReason,
      membershipCheckoutId: a.membershipCheckoutId,
      accountAccessRequired: a.accountAccessRequired,
      checkoutPhotoAutoAdopt: checkoutProfilePhotoRequired() && !!a.checkoutPhotoCapabilityHash && a.checkoutPhotoProfileConsent === true && a.securityHoldConsent === true,
      checkoutPhotoProfileConsent: a.checkoutPhotoProfileConsent === true && a.securityHoldConsent === true,
      ...(checkoutPhotoExpectedAvatarRevision !== undefined ? { checkoutPhotoExpectedAvatarRevision } : {}),
      repeatSourceBookingId: a.repeatSourceBookingId,
      repeatSourceFingerprint: a.repeatSourceFingerprint,
      rentalPaidPence: a.membershipCheckoutId ? Math.round(chargedTotal * 100) : undefined,
      currency: a.currency,
      agreementName: a.agreementName,
      agreementSignedAt: a.agreementName ? acceptedAt : undefined,
      agreementSnapshot,
      agreementRequestId: a.agreementRequestId,
      agreementRequestFingerprint,
      checkoutInputFingerprint:a.checkoutInputFingerprint,
      securityHoldPolicyVersion: savedCard ? undefined : cardHoldPolicy ? CHECKOUT_CARD_HOLD_POLICY : CHECKOUT_HOLD_POLICY,
      securityHoldConsentAt: a.securityHoldConsent ? Date.now() : undefined,
      laterChargeConsentAt: a.laterChargeConsent ? Date.now() : undefined,
      agreementDocs: a.agreementDocs,
      protection: a.protection,
      // A new web checkout can never self-assert verification or choose a
      // weaker provider. Didit reuse may promote this after the booking is paid.
      idVerifyStatus: "required",
      verificationProvider: "didit",
      verificationUpdatedAt: Date.now(),
      pickupTime: a.pickupTime,
      returnTime: a.returnTime,
    });
    if (a.basketLease) await bindPendingBookingInTransaction(ctx,{...a.basketLease,bookingId});
    if (a.checkoutPhotoCapabilityHash) await claimCheckoutPhoto(ctx, {capabilityHash:a.checkoutPhotoCapabilityHash,email:customerEmail,bookingId,now:acceptedAt});
    if(friend){const redemptionId=await ctx.db.insert("referral_redemptions",{referrerAccountId:friend.referrerAccountId,friendAccountId:account!._id,bookingId,code:friend.code,discount:a.discount??0,state:"reserved",createdAt:Date.now()});await ctx.db.patch(bookingId,{referralRedemptionId:redemptionId});}
    if(reward)await ctx.db.patch(reward._id,{reservedBookingId:bookingId});
    if (a.membershipCheckoutId) await ctx.db.patch(a.membershipCheckoutId, {bookingId, membershipSignupOfferSaving:a.membershipSignupOfferSaving, initialCreditAppliedPence:Math.round(membershipCreditApplied * 100)});
    await linkMatchingRecovery(ctx,customerEmail,a.lineItems,bookingId);
    if (a.accountId) await ctx.scheduler.runAfter(0, internal.emailInbox.linkVerifiedHistory, { accountId: a.accountId, cursor: null });
    return { bookingId, creditApplied };
  },
});

/** Tracks the quoted stock allocation for payment recovery; it never blocks availability. */
export const placeHolds = fencedInternalMutation({
  args: { bookingId: v.id("bookings"), ttlMs: v.number() },
  handler: async (ctx, { bookingId, ttlMs }) => {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 35 * 60 * 1000)
      throw Error("Invalid checkout reservation duration");
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_payment" || !booking.lineItems.length)
      throw Error("Only an unpaid rental with equipment can record checkout stock");

    // Validate the complete order in this serializable mutation, using the same
    // blocked dates, component quantities and real stock records as the cart.
    const cache: RentalInventoryCache = { records: new Map(), reservations: new Map() };
    const lines=bookingStockLines(booking);
    const precision=await stockTimePrecision(ctx);
    let replacementManagerStockFingerprint: string | undefined;
    if (lines.some(line => line.physicalAllocation?.substitution)) {
      if (!precision) throw Error("Live equipment timing is unavailable. Refresh availability before paying for a replacement kit.");
      replacementManagerStockFingerprint = JSON.stringify(await bookingClaimItems(ctx, booking));
    }
    const demands = await rentalInventoryDemands(ctx, lines, cache, bookingId);
    const replacementManagerStockUnits = replacementManagerStockFingerprint ? await Promise.all(
      [...new Set(demands.map(demand => demand.inventoryUnitId))].map(async inventoryUnitId => {
        const unit = await ctx.db.get(inventoryUnitId) as Doc<"inventory_units"> | null;
        if (!unit?.rmv2ItemId) throw Error("Booking Manager stock mapping needs review.");
        return { inventoryUnitId, rmv2ItemId: unit.rmv2ItemId };
      }),
    ) : undefined;
    await assertPhysicalRentalInventory(ctx, demands, bookingId, cache);
    const requested = demands.map(demand => ({ inventoryUnitId: demand.inventoryUnitId, listingId: demand.listingId, ...(demand.lineInstanceId ? {lineInstanceId:demand.lineInstanceId} : {}),
      ...stockWindow(demand,precision), qty: demand.qty }));
    const current = await ctx.db.query("reservations")
      .withIndex("by_booking", q => q.eq("bookingId", bookingId)).collect();
    if (current.some(r => r.status === "confirmed" || r.status === "active"))
      throw Error("This checkout's stock is already committed; reconcile the original rental");
    const holds = current.filter(r => r.status === "hold");
    if (holds.length) {
      if (replacementManagerStockFingerprint && !booking.replacementManagerStockFingerprint)
        throw Error("The original replacement Manager stock mapping needs reconciliation.");
      const fingerprint = (rows: { inventoryUnitId: unknown; listingId?: unknown; start: number; end: number; qty: number }[]) => JSON.stringify(rows.map(r =>
        JSON.stringify([String(r.inventoryUnitId), r.listingId ? String(r.listingId) : null, r.start, r.end, r.qty,(r as {endExclusive?:boolean}).endExclusive===true,(r as {turnaroundBufferMinutes?:number}).turnaroundBufferMinutes??0])).sort());
      if (fingerprint(holds) !== fingerprint(requested) || !sameAllocationLineIdentities(holds, requested))
        throw Error("This checkout's inventory reservation has changed; reconcile or cancel the original checkout");
      return { created: 0, alreadyReserved: true };
    }
    const stockHoldFingerprint=stockAllocationFingerprint(booking, requested);
    // This optional, non-authorizing evidence must never prevent checkout.
    // Inventory validation above is mandatory; additional mapping reads are not.
    let initialHandoverAllocationManifest:Awaited<ReturnType<typeof buildInitialHandoverAllocationManifest>> = null;
    if (HANDOVER_MANIFEST_CAPTURE_ENABLED) {
      try { initialHandoverAllocationManifest=await buildInitialHandoverAllocationManifest(ctx,booking,requested,precision,stockHoldFingerprint); }
      catch { initialHandoverAllocationManifest=null; }
    }
    await ctx.db.patch(bookingId, {
      stockHoldFingerprint,
      ...(initialHandoverAllocationManifest ? { initialHandoverAllocationManifest } : {}),
      ...(replacementManagerStockFingerprint ? { replacementManagerStockFingerprint, replacementManagerStockUnits } : {}),
    });
    const expires = Date.now() + ttlMs;
    for (const row of requested) await ctx.db.insert("reservations", {
      ...row, bookingId, source: "site", status: "hold", holdExpiresAt: expires,
    });
    await ctx.scheduler.runAfter(0,internal.managerCheckoutStockPush.push,{});
    return { created: requested.length, alreadyReserved: false };
  },
});

function orphanInventoryHoldAlertKey(holdId: string, generation: number) {
  return `orphan-inventory-hold:${holdId}${generation ? `:${generation}` : ""}`;
}

async function alertOrphanInventoryHold(ctx: any, hold: any) {
  const generation = hold.orphanAlertActive ? hold.orphanAlertGeneration ?? 0 :
    hold.orphanAlertGeneration === undefined ? 0 : hold.orphanAlertGeneration + 1;
  if (!hold.orphanAlertActive) await ctx.db.patch(hold._id, { orphanAlertActive: true, orphanAlertGeneration: generation });
  await queueOwnerNotification(ctx, {
    eventKey: orphanInventoryHoldAlertKey(hold._id, generation),
    kind: "checkout_failure",
    title: "Inventory hold needs review",
    body: `Reservation ${hold._id} remains reserved because its booking is missing. Check the original booking and payment before releasing it.`,
  });
}

async function clearOrphanInventoryHoldAlert(ctx: any, hold: any) {
  if (!hold.orphanAlertActive) return;
  await ctx.db.patch(hold._id, { orphanAlertActive: false });
  const eventKey = orphanInventoryHoldAlertKey(hold._id, hold.orphanAlertGeneration ?? 0);
  const notification = await ctx.db.query("admin_notifications")
    .withIndex("by_event", (q: any) => q.eq("eventKey", eventKey)).first();
  if (notification?.kind === "checkout_failure" && notification.title === "Inventory hold needs review" && !notification.read)
    await ctx.db.patch(notification._id, { read: true });
}

export const auditOrphanHolds = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ checked: number }> => {
    const holds = await ctx.db.query("reservations")
      .withIndex("by_status_expiry", q => q.eq("status", "hold").eq("holdExpiresAt", undefined))
      .paginate({ numItems: 50, cursor: args.cursor ?? null });
    for (const hold of holds.page) {
      if (hold.source !== "site") continue;
      const booking = hold.bookingId ? await ctx.db.get(hold.bookingId) : null;
      if (!booking) await alertOrphanInventoryHold(ctx, hold);
      else await clearOrphanInventoryHoldAlert(ctx, hold);
    }
    if (!holds.isDone) await ctx.scheduler.runAfter(0, internal.bookings.auditOrphanHolds, { cursor: holds.continueCursor });
    return { checked: holds.page.length };
  },
});

export const releaseExpiredHolds = fencedInternalMutation({
  args: { cursor: v.optional(v.string()), cutoff: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ released: number }> => {
    const now = args.cutoff ?? Date.now();
    const holds = await ctx.db
      .query("reservations")
      .withIndex("by_status_expiry", (q) => q.eq("status", "hold").gte("holdExpiresAt", 0).lte("holdExpiresAt", now))
      .paginate({ numItems: 50, cursor: args.cursor ?? null });
    let n = 0;
    for (const h of holds.page)
      if (h.holdExpiresAt !== undefined && h.holdExpiresAt <= now) {
        const booking = h.bookingId ? await ctx.db.get(h.bookingId) : null;
        if (h.source === "site" && booking) await clearOrphanInventoryHoldAlert(ctx, h);
        const paidDiditPending = !h.extensionRequestId && !h.externalRef && booking?.verificationProvider === "didit" &&
          ["pending_payment", "pending_verification"].includes(booking.status) &&
          typeof booking.checkoutPaidAt === "number" && Number.isSafeInteger(booking.checkoutPaidAt) && booking.checkoutPaidAt > 0;
        if (paidDiditPending) continue;
        if (h.source === "site" && !booking) {
          await alertOrphanInventoryHold(ctx, h);
          continue;
        }
        // Checkout and amendment outcomes require provider reconciliation, not TTL.
        if (await reservationPaymentUnresolved(ctx, h)) continue;
        await ctx.db.delete(h._id);
        n++;
      }
    if (!holds.isDone) await ctx.scheduler.runAfter(0, internal.bookings.releaseExpiredHolds, { cursor: holds.continueCursor, cutoff: now });
    return { released: n };
  },
});

/** Provider reconciliation reads these without trusting a booking's age as payment evidence. */
export const pendingCheckoutSessions = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "pending_payment"))
      .paginate({ numItems: 50, cursor: args.cursor ?? null });
    return { ...rows, page: rows.page.map((b) => ({
      bookingId: b._id,
      sessionId: b.stripeCheckoutSessionId ?? null,
      createdAt: b._creationTime,
      pickupAt: verificationPickupInstants(b)?.reduce((earliest, time) => Math.min(earliest, time), Infinity) ?? null,
    })) };
  },
});

export const pendingCheckoutAtPickup = internalQuery({
  args: { bookingId: v.id("bookings"), sessionId: v.string() },
  handler: async (ctx, { bookingId, sessionId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_payment" || booking.stripeCheckoutSessionId !== sessionId || booking.checkoutPaidAt) return null;
    const pickups = verificationPickupInstants(booking);
    return pickups?.length ? { pickupAt: Math.min(...pickups) } : null;
  },
});

export const openCheckoutResumeEvidence = internalQuery({
  args: { bookingId: v.id("bookings"), sessionId: v.string() },
  handler: async (ctx, { bookingId, sessionId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.stripeCheckoutSessionId !== sessionId || booking.checkoutPaidAt != null ||
        booking.checkoutPaymentStatus != null || booking.stripePaymentIntentId || booking.cancellationDecision ||
        booking.returnDecision || noHandoverClosureBlocksRentalTransition(booking) || hasBlockingRentalOperation(booking) || !booking.agreementSignedAt) return null;
    const pickups = verificationPickupInstants(booking);
    if (!pickups?.length || Math.min(...pickups) <= Date.now() || !await checkoutStockReady(ctx, booking)) return null;
    const membershipCheckout = booking.membershipCheckoutId ? await ctx.db.get(booking.membershipCheckoutId) : null;
    if (booking.membershipCheckoutId && (!membershipCheckout || membershipCheckout.bookingId !== bookingId || !membershipCheckout.consentAt)) return null;
    return {
      expectedAmountPence: booking.checkoutExpectedAmountPence,
      stockHoldFingerprint: booking.stockHoldFingerprint,
      membershipTermsVersion: membershipCheckout?.termsVersion ?? null,
      currency: booking.currency,
      securityPolicyVersion: booking.securityPolicyVersion,
      fulfilment: booking.fulfilment,
      agreementName: booking.agreementName,
      agreementDocs: booking.agreementDocs,
      securityHoldConsent: !!booking.securityHoldConsentAt,
      laterChargeConsent: !!booking.laterChargeConsentAt,
      deliveryAccepted: booking.fulfilment === "delivery",
      deliveryLegs: booking.deliveryLegs,
      membershipAttached: !!booking.membershipCheckoutId,
    };
  },
});

export const expiredCheckoutReleaseConfirmed = internalQuery({
  args: { bookingId: v.id("bookings"), sessionId: v.string() },
  handler: async (ctx, { bookingId, sessionId }) => {
    const booking = await ctx.db.get(bookingId);
    return !!booking && booking.stripeCheckoutSessionId === sessionId && booking.status === "cancelled" &&
      Number.isSafeInteger(booking.checkoutExpiredAt) && booking.checkoutExpiredAt! > 0 &&
      booking.checkoutPaidAt == null && booking.checkoutPaymentStatus == null && !booking.stripePaymentIntentId;
  },
});

/** Called only after Stripe says the session is terminal and unpaid, or no
 * session was ever bound and the checkout action never returned a URL. */
export const expireUnpaidPending = fencedInternalMutation({
  args: {
    bookingId: v.id("bookings"),
    sessionId: v.optional(v.string()),
    sessionStatus: v.optional(v.union(v.literal("complete"), v.literal("expired"))),
    paymentStatus: v.optional(v.literal("unpaid")),
  },
  handler: async (ctx, { bookingId, sessionId, sessionStatus, paymentStatus }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || (booking.activeAdditionId || booking.activeExtensionId || booking.activeItemSwapId || booking.activeExchangeProposalId) || booking.status !== "pending_payment" ||
        booking.stripePaymentIntentId || (booking.checkoutPaidAt !== undefined && booking.checkoutPaidAt !== null) ||
        booking.paidConfirmedAt != null || booking.checkoutCreditState === "spent" || booking.draftCreditSettlement != null ||
        (booking.checkoutPaymentStatus !== undefined && booking.checkoutPaymentStatus !== null) ||
        (booking.stripeCheckoutSessionId ?? undefined) !== sessionId ||
        (sessionId !== undefined && (!sessionStatus || paymentStatus !== "unpaid")) ||
        (sessionId === undefined && (sessionStatus !== undefined || paymentStatus !== undefined))) return false;
    // A paired reservation must have an authoritative remote release before
    // the local hold can be removed, even after a process restart or flag change.
    const paired=await ctx.db.query("replacement_stock_reservations").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).unique();
    if(paired && (paired.state!=="released" || paired.sessionId!==sessionId))return false;
    // A checkout expiry may delete its holds only after any equipment-change
    // claim has an authoritative stock outcome. An expired payment session is
    // not evidence that an in-flight Rental Manager swap can be released.
    const res = await checkoutHoldsReadyForClosure(ctx, bookingId);
    for (const hold of res) if (hold.status === "hold" && hold.extensionRequestId === undefined && hold.externalRef === undefined) await ctx.db.delete(hold._id);
    if (booking.membershipCheckoutId) {
      const member=await ctx.db.get(booking.membershipCheckoutId);
      if(member && ["creating","open"].includes(member.state)) await ctx.db.patch(member._id,{state:"expired"});
    }
    await releaseReferral(ctx,booking);
    await ctx.db.patch(bookingId, { status: "cancelled", cancelledAt: Date.now(), checkoutExpiredAt: Date.now() });
    if(booking.basketLeaseId)await ctx.scheduler.runAfter(0,(internal as any).guestBasketSnapshot.recoverBooking,{bookingId,attempt:0});
    await bumpVerificationRetentionRevision(ctx,booking);
    await reconcileReleasedCredit(ctx,booking);
    return true;
  },
});

const paidCheckoutReceiptArgs = {
    bookingId: v.id("bookings"), sessionId: v.string(), paymentIntentId: v.optional(v.string()),
    amountTotalPence: v.number(), currency: v.string(), paymentStatus: v.union(v.literal("paid"),v.literal("no_payment_required")), checkoutRecipientEmail:v.optional(v.string()),
};
export async function recordPaidCheckoutReceiptInTransaction(ctx:MutationCtx, { bookingId, sessionId, paymentIntentId, amountTotalPence, currency, paymentStatus, checkoutRecipientEmail }: {bookingId:Id<"bookings">;sessionId:string;paymentIntentId?:string;amountTotalPence:number;currency:string;paymentStatus:"paid"|"no_payment_required";checkoutRecipientEmail?:string}) {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.stripeCheckoutSessionId !== sessionId)
      throw Error("Paid checkout does not match the booking. Review the payment before proceeding.");
    if (booking.stripePaymentIntentId && paymentIntentId && booking.stripePaymentIntentId !== paymentIntentId)
      throw Error("The checkout payment differs from the recorded receipt. Review both payments before proceeding.");
    const expectedMinimumPence=typeof booking.rentalPaidPence==="number"&&Number.isSafeInteger(booking.rentalPaidPence)?booking.rentalPaidPence:Math.round((booking.total??0)*100);
    const expectedCheckoutPence=typeof booking.checkoutExpectedAmountPence==="number"&&Number.isSafeInteger(booking.checkoutExpectedAmountPence)?booking.checkoutExpectedAmountPence:expectedMinimumPence;
    if(!Number.isSafeInteger(amountTotalPence)||amountTotalPence<0||!Number.isSafeInteger(expectedMinimumPence)||expectedMinimumPence<0||
       typeof currency!=="string"||!/^[a-z]{3}$/i.test(currency)||currency.toLowerCase()!==(booking.currency??"GBP").toLowerCase()||
       !Number.isSafeInteger(expectedCheckoutPence)||expectedCheckoutPence<expectedMinimumPence||
       (Number.isSafeInteger(booking.checkoutExpectedAmountPence)?amountTotalPence!==expectedCheckoutPence:amountTotalPence<expectedMinimumPence))
      throw Error("The paid checkout amount or currency does not match the rental. Review the Stripe receipt before proceeding.");
    if(paymentStatus==="paid"&&(!paymentIntentId||amountTotalPence<=0))
      throw Error("The paid checkout has no complete payment receipt. Review the Stripe payment before proceeding.");
    if(paymentStatus==="no_payment_required"&&(amountTotalPence!==0||expectedMinimumPence!==0||paymentIntentId||!checkoutCreditFullyCoversDue(booking)))
      throw Error("A zero-payment checkout has an unexpected charge or payment intent. Review the checkout before proceeding.");
    if (noHandoverClosureBlocksRentalTransition(booking))
      return { closed: true, duplicatePayment: false, requiresSavedCard: isSavedCardRental(booking) };
    if (booking.cancellationDecision || ["cancelled", "returned"].includes(booking.status)) {
      if(bookingClaimEnabled())await reviewOutstandingBookingClaim(ctx,bookingId);
      return { closed: true, rentalReturned: booking.status === "returned", duplicatePayment: false, requiresSavedCard:isSavedCardRental(booking) };
    }
    if (["confirmed", "active"].includes(booking.status)) return { recorded: true, requiresSavedCard:isSavedCardRental(booking) };
    if (!["pending_payment", "pending_verification"].includes(booking.status)) throw Error("Booking is not awaiting confirmation.");
    // A checkout receipt can be retried while a prior item-change claim is
    // still reconciling. Keep the retry all-or-nothing; do not rewrite the
    // reservation rows or their claim expiry until that receipt is settled.
    await assertSwapStockReconciled(ctx, bookingId);
    const checkoutPaidAt = booking.checkoutPaidAt ?? Date.now();
    const awaitingDidit = booking.verificationProvider === "didit";
    const recipientMatches=!!checkoutRecipientEmail&&!!booking.checkoutRecipientEmail&&checkoutRecipientEmail.trim().toLowerCase()===booking.checkoutRecipientEmail&&booking.guestEmail?.trim().toLowerCase()===booking.checkoutRecipientEmail;
    const samePaidReceipt=!!booking.checkoutPaidAt&&booking.checkoutPaymentAmountPence===amountTotalPence&&booking.checkoutPaymentCurrency?.toLowerCase()===currency.toLowerCase()&&booking.checkoutPaymentStatus===paymentStatus&&(booking.stripePaymentIntentId??undefined)===(paymentIntentId??undefined);
    if (booking.checkoutPaidAt && !samePaidReceipt) throw Error("The checkout receipt differs from the recorded payment. Review both payments before proceeding.");
    if (booking.activeDateStockTransferId) return { awaitingInventoryReview: true, dateStockTransferPending: true };
    const holds = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).collect();
    const baseHolds = holds.filter(hold => hold.status === "hold" && hold.extensionRequestId === undefined && hold.externalRef === undefined);
    let localStockStatus = booking.checkoutLocalStockStatus;
    let replacementTimingNeedsRefresh = false;
    const replacementStock = booking.lineItems.some(line => line.physicalAllocation?.substitution);
    if (replacementStock || !booking.checkoutPaidAt || booking.checkoutLocalStockStatus === "capacity_conflict" || booking.checkoutLocalStockStatus === "unknown") {
      try {
        if (!baseHolds.length || !booking.stockHoldFingerprint || stockAllocationFingerprint(booking, baseHolds) !== booking.stockHoldFingerprint) throw Error("The paid checkout allocation needs reconciliation.");
        if (replacementStock) {
          if (!booking.replacementManagerStockFingerprint) throw Error("The original replacement Manager stock mapping needs reconciliation.");
          if (!await stockTimePrecision(ctx)) {
            replacementTimingNeedsRefresh = true;
            throw Error("Live equipment timing must be refreshed before confirming the replacement allocation.");
          }
          await bookingClaimItems(ctx, booking);
        }
        await assertRentalAllocation(ctx, booking, baseHolds.map((hold: any) => ({...hold, status: "confirmed"})));
        await assertRentalInventory(ctx, bookingStockLines(booking), bookingId, undefined, true);
        localStockStatus = "allocated_local";
      } catch (error) {
        localStockStatus = error instanceof RentalCapacityConflictError ? "capacity_conflict" : "unknown";
      }
    }
    const stockNeedsReview = localStockStatus === "capacity_conflict" || localStockStatus === "unknown";
    const newStockReviewIncident = booking.checkoutLocalStockStatus === "allocated_local" ||
      (booking.checkoutLocalStockStatus === "unknown" && localStockStatus === "capacity_conflict");
    const stockRecovered = !!booking.checkoutPaidAt && (booking.checkoutLocalStockStatus === "capacity_conflict" || booking.checkoutLocalStockStatus === "unknown") && localStockStatus === "allocated_local";
    const bootstrapAccount=booking.accountAccessRequired===true&&booking.accountId?await ctx.db.get(booking.accountId):null;
    const recoverRecipient=samePaidReceipt&&!booking.paidCheckoutRecipientEmail&&recipientMatches&&!!bootstrapAccount&&bootstrapAccount.blockedAt==null&&bootstrapAccount.email.trim().toLowerCase()===booking.checkoutRecipientEmail;
    const changed = !booking.checkoutPaidAt || stockRecovered || (awaitingDidit && booking.status !== "pending_verification") ||
      (!!paymentIntentId && !booking.stripePaymentIntentId);
    const newTimingRecovery = replacementTimingNeedsRefresh && booking.checkoutReplacementTimingRetrySince === undefined;
    const timingRecoverySince = replacementTimingNeedsRefresh
      ? booking.checkoutReplacementTimingRetrySince ?? Date.now()
      : stockNeedsReview ? undefined : booking.checkoutReplacementTimingRetrySince;
    await ctx.db.patch(bookingId, {
      checkoutPaidAt,
      checkoutPaymentAmountPence:amountTotalPence,
      checkoutPaymentCurrency:currency.toUpperCase(),
      checkoutPaymentStatus:paymentStatus,
      ...(localStockStatus ? {checkoutLocalStockStatus:localStockStatus} : {}),
      checkoutReplacementTimingRetrySince: timingRecoverySince,
      ...(stockNeedsReview ? {status:"pending_verification" as const} : {}),
      ...(localStockStatus === "capacity_conflict" ? {verificationConfirmationIssue:"inventory_unavailable" as const} : {}),
      ...(booking.checkoutLocalStockStatus === "capacity_conflict" && localStockStatus !== "capacity_conflict" && booking.verificationConfirmationIssue === "inventory_unavailable" ? {verificationConfirmationIssue:undefined} : {}),
      ...(!booking.checkoutPaidAt && stockNeedsReview ? {rmv2Revision:(booking.rmv2Revision??0)+1,rmv2SyncStatus:"attention" as const,rmv2SyncError:"local_stock_review",rmv2SyncLeaseUntil:undefined} : {}),
      ...((!booking.checkoutPaidAt&&recipientMatches||recoverRecipient)?{paidCheckoutRecipientEmail:booking.checkoutRecipientEmail}:{}),
      ...(!booking.checkoutPaidAt && booking.itemPaymentLedgerVersion === 1 && booking.checkoutLineFunding?.length === booking.lineItems.length && booking.checkoutLineFunding.every((row, index) => String(row.listingId) === String(booking.lineItems[index].listingId) && row.qty === booking.lineItems[index].qty && Number.isSafeInteger(Math.round(row.card * 100)) && row.card >= 0 && Math.abs(row.card*100-Math.round(row.card*100))<0.000001) && booking.checkoutLineFunding.reduce((sum, row) => sum + Math.round(row.card * 100), 0) <= amountTotalPence && (paymentIntentId || booking.checkoutLineFunding.every(row => row.card === 0)) ? {itemPaymentLedger:booking.checkoutLineFunding.map(row=>({listingId:row.listingId,qty:row.qty,sources:row.card>0&&paymentIntentId?[{paymentIntentId,amountPence:Math.round(row.card*100)}]:[]}))} : {}),
      ...(paymentIntentId && !booking.stripePaymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
      ...(!stockNeedsReview && awaitingDidit && booking.status === "pending_payment" ? { status: "pending_verification" as const } : {}),
      ...(awaitingDidit && (recipientMatches || recoverRecipient) && booking.accountAccessRequired === true && !booking.accountBootstrapDueAt && (booking.accountBootstrapAttempts ?? 0) < 5 ? { accountBootstrapDueAt: Date.now() + 60000, accountBootstrapAttempts: booking.accountBootstrapAttempts ?? 0 } : {}),
    });
    if (newTimingRecovery && timingRecoverySince !== undefined)
      await ctx.scheduler.runAfter(60_000, internal.checkout.recoverReplacementStockTiming, { bookingId, since: timingRecoverySince, attempt: 0 });
    if(booking.basketLeaseId)await ctx.scheduler.runAfter(0,(internal as any).guestBasketSnapshot.recoverBooking,{bookingId,attempt:0});
    if (awaitingDidit && (recipientMatches || recoverRecipient) && booking.accountAccessRequired === true)
      await ctx.scheduler.runAfter(0, internal.accountClaims.bootstrapPaid, { bookingId });
    if (recipientMatches && booking.checkoutPhotoAutoAdopt && booking.accountAccessRequired === false && booking.accountId)
      await ctx.scheduler.runAfter(0, (internal as any).checkoutPhotoAdoption.autoAdopt, { accountId: booking.accountId, bookingId });
    const expiringBaseHolds = baseHolds.filter(hold => hold.holdExpiresAt !== undefined);
    for (const hold of expiringBaseHolds)
      await ctx.db.patch(hold._id, { holdExpiresAt: undefined });
    if (stockNeedsReview) {
      const notificationId: Id<"admin_notifications"> = await queueOwnerNotification(ctx,{eventKey:checkoutStockReviewEventKey(bookingId),kind:"checkout_failure",bookingId,title:"Paid rental needs stock review",body:"Payment was recorded, but the equipment allocation needs review. Do not charge the renter again."});
      if (newStockReviewIncident) {
        const notification = await ctx.db.get(notificationId);
        if (notification?.bookingId === bookingId && notification.kind === "checkout_failure")
          await ctx.db.patch(notificationId, { read: false, createdAt: Date.now() });
      }
      if (changed) await scheduleStockReviewFinancial(ctx, bookingId);
      return { recorded:true, checkoutPaidAt, awaitingInventoryReview:true, localStockReview:true, replacementTimingNeedsRefresh, requiresSavedCard:isSavedCardRental(booking) };
    }
    if (stockRecovered) await resolveCheckoutStockReviewAlert(ctx, bookingId);
    if (changed || expiringBaseHolds.length > 0) await queueRmv2Sync(ctx, bookingId);
    if (changed && awaitingDidit && isSavedCardRental(booking) && booking.savedCardStatus !== "saved")
      await ctx.scheduler.runAfter(0,internal.checkout.recoverPendingSavedCard,{bookingId,sessionId,attempt:1});
    if (changed && awaitingDidit && booking.idVerifyStatus !== "verified") {
      await queueRentalEmail(ctx,bookingId,"paid_verification");
      await queueRentalEmail(ctx,bookingId,"verification_reminder",{dueAt:checkoutPaidAt+12*60*60*1000});
    }
    if(recoverRecipient&&awaitingDidit&&booking.status==="pending_verification"&&!["verified","rejected"].includes(booking.idVerifyStatus??"")&&!verificationWindowClosed(booking)){
      for(const kind of ["paid_verification","verification_reminder"] as const){
        const notice=await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",bookingId).eq("kind",kind)).order("desc").first();
        if(notice?.state==="skipped"&&notice.lastError==="Notice no longer applicable"&&notice.attempts===0&&!notice.payloadStorageId){
          const dueAt=kind==="verification_reminder"?Math.max(Date.now(),checkoutPaidAt+12*60*60_000):Date.now();
          await ctx.db.patch(notice._id,{state:"pending",dueAt,lastError:undefined,updatedAt:Date.now()});
          await ctx.scheduler.runAfter(Math.max(0,dueAt-Date.now()),internal.rentalEmailDelivery.dispatchOne,{deliveryId:notice._id});
        }
      }
    }
    // The confirmation worker itself records the receipt again on each retry.
    // A replay must not start another worker before its retry backoff elapses.
    if (changed && awaitingDidit && booking.idVerifyStatus === "verified")
      await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId, attempt: 1 });
    return { recorded: true, checkoutPaidAt,
      awaitingVerification: awaitingDidit && bookingVerificationProvenance(booking) !== "didit",
      requiresSavedCard:isSavedCardRental(booking),
      timingRecoverySince,
      needsVerificationHoldRecovery: awaitingDidit && booking.idVerifyStatus === "verified" && baseHolds.length === 0 };
}
export const recordPaidCheckoutReceipt = fencedInternalMutation({args:paidCheckoutReceiptArgs,handler:recordPaidCheckoutReceiptInTransaction});

export const completeReplacementStockTiming = internalMutation({
  args: { bookingId: v.id("bookings"), since: v.number() },
  handler: async (ctx, { bookingId, since }) => {
    const booking = await ctx.db.get(bookingId);
    if (booking?.checkoutReplacementTimingRetrySince === since && booking.checkoutLocalStockStatus === "allocated_local")
      await ctx.db.patch(bookingId, { checkoutReplacementTimingRetrySince: undefined });
  },
});

export const retryReplacementStockTiming = internalMutation({
  args: { bookingId: v.id("bookings"), since: v.number(), attempt: v.number() },
  handler: async (ctx, { bookingId, since, attempt }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking?.stripeCheckoutSessionId || booking.status !== "pending_verification" ||
        booking.checkoutReplacementTimingRetrySince !== since ||
        (booking.checkoutLocalStockStatus !== "unknown" && booking.checkoutLocalStockStatus !== "allocated_local") ||
        booking.cancellationDecision || booking.returnDecision) return false;
    if (attempt < 3)
      await ctx.scheduler.runAfter(60_000 * (2 ** (attempt + 1)), internal.checkout.recoverReplacementStockTiming, { bookingId, since, attempt: attempt + 1 });
    return true;
  },
});

const checkoutSuccessFields = { paymentIntentId: v.string(), amountPence: v.number(), succeededAt: v.number() };

function matchesCheckoutSuccess(
  booking: Doc<"bookings"> | null,
  evidence: {paymentIntentId: string; amountPence: number; succeededAt: number},
): booking is Doc<"bookings"> {
  return !!booking && Number.isSafeInteger(evidence.amountPence) && evidence.amountPence > 0 &&
    (booking.currency ?? "GBP").toLowerCase() === "gbp" &&
    booking.checkoutExpectedAmountPence === evidence.amountPence &&
    (!booking.stripePaymentIntentId || booking.stripePaymentIntentId === evidence.paymentIntentId) &&
    (booking.checkoutPaymentStatus === undefined || booking.checkoutPaymentStatus === "paid") &&
    (booking.checkoutPaymentAmountPence === undefined || booking.checkoutPaymentAmountPence === evidence.amountPence) &&
    Number.isSafeInteger(evidence.succeededAt) && evidence.succeededAt % 1000 === 0 &&
    evidence.succeededAt >= Math.floor(booking._creationTime / 1000) * 1000 && evidence.succeededAt <= Date.now() + 60_000;
}

export const stripeCheckoutSuccessTarget = internalQuery({
  args: { bookingId: v.string(), ...checkoutSuccessFields },
  handler: async (ctx, evidence) => {
    const id = ctx.db.normalizeId("bookings", evidence.bookingId);
    const booking = id ? await ctx.db.get(id) : null;
    if (!matchesCheckoutSuccess(booking, evidence)) return null;
    const recorded = await ctx.db.query("rental_checkout_payment_receipts")
      .withIndex("by_booking", q => q.eq("bookingId", booking._id)).first();
    return { bookingId: booking._id, sessionId: booking.stripeCheckoutSessionId, recorded: recorded !== null };
  },
});

export const recordStripeCheckoutSuccessReceipt = internalMutation({
  args: {
    bookingId: v.id("bookings"), sessionId: v.string(), ...checkoutSuccessFields,
    eventId: v.string(), livemode: v.boolean(),
  },
  handler: async (ctx, evidence) => {
    const booking = await ctx.db.get(evidence.bookingId);
    if (!matchesCheckoutSuccess(booking, evidence) || booking.stripeCheckoutSessionId !== evidence.sessionId) return;
    const [existingBooking, existingIntent] = await Promise.all([
      ctx.db.query("rental_checkout_payment_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
      ctx.db.query("rental_checkout_payment_receipts").withIndex("by_payment_intent", q => q.eq("paymentIntentId", evidence.paymentIntentId)).first(),
    ]);
    if (!existingBooking && !existingIntent) {
      await ctx.db.insert("rental_checkout_payment_receipts", { ...evidence, currency: "GBP" });
      await queueRevenueEvidenceSync(ctx, booking._id);
    }
  },
});

/** Recover a paid hold released by the old declined-verification behavior.
 * Never recreate from the current catalogue: only the original exact ledger,
 * its fingerprint, and a fresh shared-stock check can authorize recovery. */
export const restoreReleasedVerificationHold = fencedInternalMutation({
  args:{bookingId:v.id("bookings"),sessionId:v.string(),paymentIntentId:v.optional(v.string()),rentalManagerCheckedAt:v.number()},
  handler:async(ctx,{bookingId,sessionId,paymentIntentId,rentalManagerCheckedAt})=>{
    const b=await ctx.db.get(bookingId);
    if(!b || b.status!=="pending_verification" || b.verificationProvider!=="didit" || b.idVerifyStatus!=="verified" ||
       b.stripeCheckoutSessionId!==sessionId || !hasValidPaidCheckoutTimestamp(b) ||
       (verificationValidUntil(b)??0)<=Date.now() || b.cancellationDecision || b.returnDecision ||
       (b.stripePaymentIntentId??null)!==(paymentIntentId??null) || !b.stockHoldFingerprint)
      throw Error("The paid verification or original allocation changed; the team must review this rental.");
    if(bookingClaimEnabled()) throw Error("The shared-stock booking claim must recover this rental.");
    if(stockQuarantineEnabled()) await assertFreshSharedStock(ctx);
    const state=await readSharedStockState(ctx);
    let checkedAt:number|undefined;try{checkedAt=JSON.parse(state?.cursor??"null")?.checkedAt}catch{}
    if(!state || state.status!=="ok" || checkedAt!==rentalManagerCheckedAt || !isSharedStockSnapshotFresh(rentalManagerCheckedAt,Date.now(),CART_STOCK_SYNC_MAX_AGE_MS))
      throw Error("A fresh Rental Manager availability check is required.");
    const rows=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).collect();
    const baseRows=rows.filter(row=>row.extensionRequestId===undefined && row.externalRef===undefined);
    const holds=baseRows.filter(row=>row.status==="hold");
    if(holds.length){
      if(stockAllocationFingerprint(b,holds)!==b.stockHoldFingerprint)throw Error("The active rental allocation changed.");
      return {restored:false};
    }
    if(baseRows.some(row=>["confirmed","active"].includes(row.status)))throw Error("This rental already has committed equipment.");
    const original=baseRows.filter(row=>row.status==="cancelled" && row.source==="site");
    if(!original.length || stockAllocationFingerprint(b,original)!==b.stockHoldFingerprint)
      throw Error("The original equipment allocation cannot be safely reconstructed.");
    await assertRentalAllocation(ctx,b,original.map((r:any)=>({...r,status:"confirmed"})));
    await assertRentalInventory(ctx,bookingStockLines(b),bookingId,undefined,true);
    for(const row of original)await ctx.db.patch(row._id,{status:"hold",holdExpiresAt:undefined});
    await queueRmv2Sync(ctx,bookingId);
    return {restored:true};
  },
});

// For a paid rental whose initial verification email was sent manually before
// the automated notices were deployed. The queue deduplicates later retries.
export const scheduleManualVerificationReminder = internalMutation({
  args: {bookingId:v.id("bookings"), initialSentAt:v.number()},
  handler: async (ctx,{bookingId,initialSentAt}) => {
    const booking=await ctx.db.get(bookingId);
    if(!booking || booking.status!=="pending_verification" || booking.verificationProvider!=="didit" || !booking.checkoutPaidAt || booking.idVerifyStatus==="verified" || booking.cancellationDecision || booking.returnDecision || !Number.isSafeInteger(initialSentAt) || initialSentAt<booking.checkoutPaidAt || initialSentAt>Date.now()) return false;
    await queueRentalEmail(ctx,bookingId,"verification_reminder",{dueAt:initialSentAt+12*60*60*1000});
    return true;
  },
});

export const confirm = fencedInternalMutation({
  args: { bookingId: v.id("bookings"), paymentIntentId: v.optional(v.string()), rentalManagerCheckedAt: v.optional(v.number()), executionCheck: v.optional(bookingStockExecutionCheck) },
  handler: async (ctx, { bookingId, paymentIntentId, rentalManagerCheckedAt, executionCheck }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking) throw new Error("booking not found");
    const closedWithoutHandover = noHandoverClosureBlocksRentalTransition(booking);
    if (closedWithoutHandover || booking.cancellationDecision || booking.status === "cancelled" || booking.status === "returned")
      return { closed: true, rentalReturned: booking.status === "returned" && !closedWithoutHandover, duplicatePayment: false };
    if (paymentIntentId && booking.stripePaymentIntentId && paymentIntentId !== booking.stripePaymentIntentId)
      return { closed: true, duplicatePayment: true };
    if (booking.activeDateStockTransferId) return { awaitingInventoryReview: true, dateStockTransferPending: true };
    if (["pending_payment","pending_verification"].includes(booking.status) && (booking.checkoutLocalStockStatus === "capacity_conflict" || booking.checkoutLocalStockStatus === "unknown")) return {awaitingInventoryReview:true,localStockReview:true};
    if (["pending_payment", "pending_verification"].includes(booking.status) && booking.accountId) {
      const owner = await ctx.db.get(booking.accountId);
      if (!owner || owner.blockedAt != null) {
        await ctx.db.patch(bookingId, { status: "pending_verification", stripePaymentIntentId: paymentIntentId ?? booking.stripePaymentIntentId });
        await queueRmv2Sync(ctx, bookingId);
        await queueOwnerNotification(ctx, { eventKey: `booking-account-review:${bookingId}:${owner?.blockedAt ?? "missing"}`, kind: "verification_failure", accountId: booking.accountId, bookingId, title: "Rental needs account review", body: "This account is restricted or unavailable. Review the rental before handover." });
        return { awaitingVerification: true, awaitingAccountReview: true };
      }
    }
    await stopMatchingRecovery(ctx,booking.guestEmail??"",booking.lineItems,bookingId);
    if (booking.status === "confirmed" || booking.status === "active") {
      if (booking.checkoutSubstitutionStockPending) return { awaitingVerification: true };
      await ensurePaidBookingAccount(ctx,booking);
      if(booking.accountAccessRequired&&!booking.accountAccessEmailSentAt){
        if(!booking.accountAccessEmailRetryAt)await ctx.db.patch(bookingId,{accountAccessEmailRetryAt:Date.now()});
        await ctx.scheduler.runAfter(0,internal.accountAccess.sendForRental,{bookingId});
      }
      return { already: true };
    }
    if (isSavedCardRental(booking) && booking.savedCardStatus !== "saved")
      throw new Error("A successful reusable-card setup is required before this rental can be confirmed.");
    // Do not turn soft holds into confirmed allocations while an earlier
    // equipment change still has an unresolved external stock receipt.
    await assertSwapStockReconciled(ctx, bookingId);
    const verifiedUntil = verificationValidUntil(booking) ?? 0;
    const verificationProvenance = bookingVerificationProvenance(booking);
    const pickupInstants = verificationPickupInstants(booking);
    if (booking.verificationProvider === "didit" && booking.idVerifyStatus === "verified") {
      const approvalAt = verificationProvenance === "manual" ? booking.manualVerificationDecision?.decidedAt : booking.idVerificationSource === "reused_didit" ? booking.idVerifiedAt : booking.diditDecisionAt;
      if (!pickupInstants || !diditApprovalWithinVerificationWindow(booking, approvalAt)) {
        await ctx.db.patch(bookingId, {
          status: "pending_verification",
          stripePaymentIntentId: paymentIntentId ?? booking.stripePaymentIntentId,
          verificationConfirmationIssue: "provider_confirmation_failed",
        });
        const account = await accountForRental(ctx, booking);
        await queueOwnerNotification(ctx, {
          eventKey: `paid-verification-timing-review:${bookingId}`,
          kind: "verification_failure",
          ...(account ? { accountId: account._id } : {}),
          bookingId,
          title: "Paid booking needs verification timing review",
          body: "Didit shows an approval, but the rental start time or provider decision time could not be verified against the two-hour cutoff. The booking remains unconfirmed; check the schedule and approval before proceeding.",
        });
        await queueRmv2Sync(ctx, bookingId);
        return { awaitingVerification: true, awaitingVerificationReview: true };
      }
    }
    const verificationApproved = (verificationProvenance === "manual" || verificationProvenance === "didit" && verifiedUntil > Date.now() &&
      (!pickupInstants && hasValidPaidCheckoutTimestamp(booking) || verificationCoversPickups(booking))) &&
      (booking.verificationReusedFrom || booking.idVerificationSource === "reused_didit"
        ? await verificationSourceReady(ctx,booking)
        : await rentalVerificationSourceAllowed(ctx,booking));
    if (booking.verificationProvider === "didit" && !verificationApproved) {
      if(bookingClaimEnabled())await reviewOutstandingBookingClaim(ctx,bookingId);
      await ctx.db.patch(bookingId, {
        status: "pending_verification",
        stripePaymentIntentId: paymentIntentId ?? booking.stripePaymentIntentId,
      });
      if (!booking.diditSessionId && (booking.idVerifyStatus ?? "required") === "required")
        await ctx.scheduler.runAfter(0, internal.didit.reuseVerification, { bookingId });
      await queueRmv2Sync(ctx, bookingId);
      return { awaitingVerification: true };
    }
    const now = Date.now();
    const expiredRentalLine = booking.lineItems.find((line:any) => {
      try {
        return londonRentalInstant(line.start, line.pickupTime ?? booking.pickupTime ?? "00:00") <= now;
      } catch {
        return true;
      }
    });
    if (booking.verificationProvider === "didit" && verificationApproved && expiredRentalLine) {
      await ctx.db.patch(bookingId, {
        verificationConfirmationIssue: "rental_window_expired",
        stripePaymentIntentId: paymentIntentId ?? booking.stripePaymentIntentId,
      });
      const account = await accountForRental(ctx, booking);
      await queueOwnerNotification(ctx, {
        eventKey: `verification-date-review:${bookingId}:${expiredRentalLine.start}`,
        kind: "verification_failure",
        ...(account ? { accountId: account._id } : {}),
        bookingId,
        title: "Paid rental dates need an update",
        body: "Didit approved verification, but the scheduled pickup time has passed. The booking is not confirmed and no pickup message was sent. Update the dates through the normal reschedule workflow, then review current availability.",
      });
      return { awaitingDateCorrection: true };
    }
    await assertManualVerificationConfirmationArchive(ctx, booking, verificationProvenance);
    if (stockQuarantineEnabled()) {
      if (rentalManagerCheckedAt === undefined) throw new Error("A fresh Rental Manager stock check is required before confirming this rental.");
      await assertFreshSharedStock(ctx);
    }
    if (isCardHoldSecurityPolicy(booking.securityPolicyVersion) && rentalManagerCheckedAt === undefined)
      throw new Error("A fresh Rental Manager stock check is required before confirming this rental.");
    if (rentalManagerCheckedAt !== undefined) {
      const syncState = await readSharedStockState(ctx);
      let storedCheckedAt: number | undefined;
      try { storedCheckedAt = JSON.parse(syncState?.cursor ?? "null")?.checkedAt; } catch { storedCheckedAt = undefined; }
      if (!syncState || syncState.status !== "ok" || storedCheckedAt !== rentalManagerCheckedAt ||
          !isSharedStockSnapshotFresh(rentalManagerCheckedAt, Date.now(), CART_STOCK_SYNC_MAX_AGE_MS))
        throw new Error("Rental Manager availability could not be verified from a fresh stock snapshot.");
    }
    if ((booking.membershipCreditApplied ?? 0) > 0) {
      const grant = booking.membershipCreditGrantId ? await ctx.db.get(booking.membershipCreditGrantId) : null;
      if (!grant || grant.initialCreditAppliedPence !== Math.round(booking.membershipCreditApplied! * 100))
        throw Error("The paid first-month credit receipt has not settled yet.");
    }
    if (booking.verificationProvider === "didit" && ["pending_payment", "pending_verification"].includes(booking.status)) {
      const amount = booking.checkoutPaymentAmountPence;
      const currency = typeof booking.checkoutPaymentCurrency === "string" ? booking.checkoutPaymentCurrency.toUpperCase() : "";
      const expectedCurrency = (booking.currency ?? "GBP").toUpperCase();
      const expectedMinimumPence = typeof booking.rentalPaidPence === "number" && Number.isSafeInteger(booking.rentalPaidPence)
        ? booking.rentalPaidPence
        : Math.round((booking.total ?? 0) * 100);
      const hasExpectedCheckoutPence = Number.isSafeInteger(booking.checkoutExpectedAmountPence);
      const expectedCheckoutPence = hasExpectedCheckoutPence ? booking.checkoutExpectedAmountPence : expectedMinimumPence;
      const amountMatchesCheckout = typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 &&
        Number.isSafeInteger(expectedMinimumPence) && expectedMinimumPence >= 0 &&
        typeof expectedCheckoutPence === "number" && Number.isSafeInteger(expectedCheckoutPence) && expectedCheckoutPence >= expectedMinimumPence &&
        (hasExpectedCheckoutPence ? amount === expectedCheckoutPence : amount >= expectedMinimumPence);
      const receiptRecorded = hasValidPaidCheckoutTimestamp(booking) &&
        typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 && amountMatchesCheckout && currency === expectedCurrency &&
        typeof booking.stripeCheckoutSessionId === "string" && booking.stripeCheckoutSessionId.length > 0 &&
        (booking.checkoutPaymentStatus === "paid"
          ? amount > 0 && !!booking.stripePaymentIntentId && paymentIntentId === booking.stripePaymentIntentId
          : booking.checkoutPaymentStatus === "no_payment_required" && amount === 0 && !booking.stripePaymentIntentId && !paymentIntentId);
      if (!receiptRecorded)
        throw new Error("A verified Stripe checkout receipt is required before confirming a Didit rental.");
      const exposureIssue = await paidBookingExposureIssue(ctx, booking);
      if (exposureIssue) {
        await pauseBookingStockClaimForExposure(ctx, bookingId);
        const verificationExposureReviewScope = exposureIssue.scope;
        if (booking.verificationConfirmationIssue !== "renter_exposure_review") {
          await ctx.db.patch(bookingId, { status: "pending_verification", verificationConfirmationIssue: "renter_exposure_review", verificationExposureReviewScope });
          if (booking.status !== "pending_verification") await queueRmv2Sync(ctx, bookingId);
          await queueOwnerNotification(ctx, {
            eventKey: `paid-renter-exposure-review:${bookingId}`,
            kind: "verification_failure",
            bookingId,
            title: "Paid rental needs an insurance capacity review",
            body: exposureIssue.status === "limit_exceeded"
              ? "Verification passed. The renter's overlapping equipment reservations exceed the £12,000 insurance limit. Payment and the stock reservation are still recorded. Review the rental dates or equipment before confirming."
              : "Verification passed. We could not check the insurance capacity for the equipment and overlapping rental dates. Payment and the stock reservation are still recorded. Review the rentals before confirming.",
          });
        } else if ((booking.verificationExposureReviewScope === "account" && verificationExposureReviewScope !== "account") ||
          (booking.verificationExposureReviewScope === "account_person" && verificationExposureReviewScope === "person")) {
          await ctx.db.patch(bookingId, { verificationExposureReviewScope });
        }
        return { awaitingExposureReview: true };
      }
    }
    const sharedClaim=bookingClaimEnabled()?await assertBookingClaimExecution(ctx,booking,paymentIntentId):null;
    const substitutionStockPending = booking.lineItems.some(line => !!line.physicalAllocation?.substitution);
    if (substitutionStockPending && !sharedClaim) throw Error("The original replacement stock claim needs reconciliation before confirming the rental.");
    if (sharedClaim) assertCurrentBookingStockCheck(booking,sharedClaim,executionCheck);
    const holds = await ctx.db
      .query("reservations")
      .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
      .collect();
    const committed=holds.filter(h=>h.status==="hold" && h.extensionRequestId===undefined && h.externalRef===undefined);
    let completeAllocation=false;
    if(committed.length&&booking.stockHoldFingerprint)completeAllocation=booking.stockHoldFingerprint===stockAllocationFingerprint(booking,committed);
    else if(committed.length)try{await assertRentalAllocation(ctx,booking,committed.map(h=>({...h,status:"confirmed"})));completeAllocation=true;}catch{}
    if(booking.status==="pending_verification"&&booking.verificationProvider==="didit"){
      const now=Date.now();
      const paidReceipt=typeof booking.checkoutPaidAt==="number"&&Number.isSafeInteger(booking.checkoutPaidAt)&&booking.checkoutPaidAt>0;
      const freshAllocation=committed.length>0&&committed.every(h=>paidReceipt
        ? h.holdExpiresAt===undefined||typeof h.holdExpiresAt==="number"&&h.holdExpiresAt>now
        : typeof h.holdExpiresAt==="number"&&h.holdExpiresAt>now);
      const savedAllocation=freshAllocation&&!!booking.stockHoldFingerprint&&booking.stockHoldFingerprint===stockAllocationFingerprint(booking,committed);
      const needsAllocationReview=committed.length>0&&freshAllocation&&!savedAllocation;
      completeAllocation=false;
      let allocationError=needsAllocationReview;
      if(savedAllocation){
        try{await assertRentalAllocation(ctx,booking,committed.map(h=>({...h,status:"confirmed"})));completeAllocation=true;}
        catch{allocationError=true;}
      }
      // The executed Rental Manager claim is already the authoritative global
      // reservation for this booking. Its shared-stock mirror is imported into
      // the local reservations ledger without a bookingId, so rechecking local
      // occupancy here counts that same claim a second time and falsely rejects
      // verified rentals. Keep the local physical check for legacy/unclaimed
      // bookings; claimed bookings were validated by assertBookingClaimExecution.
      if(!allocationError&&!sharedClaim){
        try{if(booking.lineItems.length)await assertRentalInventory(ctx,bookingStockLines(booking),bookingId,undefined,true);}
        catch{allocationError=true;}
      }
      if(allocationError){
        await ctx.db.patch(bookingId,{verificationConfirmationIssue:"inventory_unavailable",stripePaymentIntentId:paymentIntentId??booking.stripePaymentIntentId});
        const account=await accountForRental(ctx,booking);
        await queueOwnerNotification(ctx,{eventKey:verificationStockReviewEventKey(bookingId),kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,title:"Paid booking needs stock review",body:"Didit approved verification, but equipment availability changed before confirmation. Open the rental and resolve availability; the booking is not confirmed."});
        return {awaitingInventoryReview:true};
      }
    } else {
      try { await assertRentalInventory(ctx, bookingStockLines(booking), bookingId, undefined, true); }
      catch {
        await ctx.db.patch(bookingId,{verificationConfirmationIssue:"inventory_unavailable",stripePaymentIntentId:paymentIntentId??booking.stripePaymentIntentId,...(booking.verificationProvider==="didit"?{status:"pending_verification" as const}:{})});
        const account=await accountForRental(ctx,booking);
        await queueOwnerNotification(ctx,{eventKey:verificationStockReviewEventKey(bookingId),kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,title:"Paid booking needs stock review",body:"The selected equipment could not be confirmed as available. The paid rental remains unconfirmed until availability is resolved."});
        return {awaitingInventoryReview:true};
      }
    }
    if(!await checkoutCreditReadyForConfirmation(ctx,booking)){
      await ctx.db.patch(bookingId,{status:"pending_verification",verificationConfirmationIssue:"credit_reconciliation",stripePaymentIntentId:paymentIntentId??booking.stripePaymentIntentId});
      const account=await accountForRental(ctx,booking);
      await queueOwnerNotification(ctx,{eventKey:`checkout-credit-review:${bookingId}`,kind:"checkout_failure",...(account?{accountId:account._id}:{}),bookingId,title:"Paid booking needs credit review",body:"The paid booking is held because its reserved account credit could not be fully matched. Review the credit before confirming; do not charge the renter again."});
      await queueRmv2Sync(ctx,bookingId);
      return {awaitingCreditReview:true};
    }
    // Email ownership must be proved before an automatically created account gains a session.
    if (booking.accountAccessRequired || !await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", booking.guestEmail ?? "")).first()) {
      await ctx.db.patch(bookingId,{accountAccessEmailRetryAt:Date.now()});
      await ctx.scheduler.runAfter(0, internal.accountAccess.sendForRental, { bookingId });
    }
    // Debit and record the checkout's settlement together before confirmation.
    if (booking.creditApplied && booking.creditApplied > 0) {
      const acct = await accountForRental(ctx, booking);
      if (!acct) throw Error("The account for reserved checkout credit could not be verified.");
      await settleCheckoutCreditOnce(ctx, bookingId, acct);
    }
    // Replace the base checkout holds only; amendments settle independently.
    for (const h of committed) await ctx.db.delete(h._id);
    await ctx.db.patch(bookingId, {
      status: "confirmed",
      paidConfirmedAt:Date.now(),
      checkoutCreditState: "spent",
      ...(substitutionStockPending ? { checkoutSubstitutionStockPending: true } : {}),
      stripePaymentIntentId: paymentIntentId,
      verificationConfirmationIssue:undefined,
      verificationExposureReviewScope:undefined,
      verificationConfirmationRetryAvailableAt:undefined,
      verificationConfirmationRetryRequestedAt:undefined,
      ...(isPickupHoldPolicyVersion(booking.securityHoldPolicyVersion) && booking.depositHoldAmount ? {securityHoldRetryAt:Date.now(),depositHoldStatus:"scheduled"} : {}),
    });
    if (isPickupHoldPolicyVersion(booking.securityHoldPolicyVersion) && booking.depositHoldAmount)
      await ctx.scheduler.runAfter(0,internal.checkout.preparePickupSecurity,{bookingId});
    await ensurePaidBookingAccount(ctx,{...booking,status:"confirmed"});
    if (isSavedCardRental(booking)) await ctx.scheduler.runAfter(0,internal.checkout.prepareSavedCard,{bookingId});
    const membershipAccount = await accountForRental(ctx, await ctx.db.get(bookingId));
    if(membershipAccount&&!membershipAccount.firstRentalPaidAt)await ctx.db.patch(membershipAccount._id,{firstRentalPaidAt:Date.now()});
    if (membershipAccount?.membershipPerksPendingBookingId === bookingId)
      await ctx.db.patch(membershipAccount._id,{membershipPerksPendingBookingId:undefined});
    // Preserve the exact physical allocation made by the authoritative hold
    // transaction, even when source freshness or the listing BOM changes later.
    if (completeAllocation) {
      for (const h of committed) await ctx.db.insert("reservations", {
        inventoryUnitId:h.inventoryUnitId,listingId:h.listingId,bookingId,...(h.lineInstanceId ? {lineInstanceId:h.lineInstanceId} : {}),
        start:h.start,end:h.end,endExclusive:h.endExclusive,turnaroundBufferMinutes:h.turnaroundBufferMinutes,
        qty:h.qty,source:"site",status:"confirmed",
      });
    } else {
      // Compatibility for paid bookings created before physical holds existed.
      const precision=await stockTimePrecision(ctx);
      for (const li of bookingStockLines(booking)) {
        const listing=await ctx.db.get(li.listingId);
        if (!listing) continue;
        const components = await storedBookingComponents(ctx, li, bookingId) ?? listing.components;
        for (const comp of components) await ctx.db.insert("reservations", {
          inventoryUnitId:comp.inventoryUnitId,listingId:li.listingId,bookingId,...(li.lineInstanceId ? {lineInstanceId:li.lineInstanceId} : {}),
          ...stockWindow(li,precision),qty:comp.qty*li.qty,
          source:"site",status:"confirmed",
        });
      }
    }
    await resolveVerificationStockReviewAlert(ctx, bookingId);
    // record promo redemption (enforces one-time / once-a-month limits)
    if (booking.promoCode && booking.guestEmail) {
      await ctx.db.insert("promo_redemptions", {
        email: booking.guestEmail.trim().toLowerCase(),
        accountId: booking.accountId,
        code: booking.promoCode,
        at: Date.now(),
      });
    }
    if(booking.promoCode === FIRST_ORDER_VOUCHER_CODE) {
      const voucher = await ctx.db.query("promo_codes").withIndex("by_code",q=>q.eq("code",FIRST_ORDER_VOUCHER_CODE)).first();
      if(voucher) await ctx.db.patch(voucher._id,{usedCount:(voucher.usedCount ?? 0)+1});
    }
    await settleDraftCheckoutCreditReservation(ctx,booking);
    if(booking.referralRedemptionId){
      const r=await ctx.db.get(booking.referralRedemptionId);
      if(r?.state==="reserved"){await ctx.db.patch(r._id,{state:"paid",paidAt:Date.now()});await ctx.db.patch(r.friendAccountId,{referralFirstUsedAt:Date.now()});}
    }
    if(booking.referralRewardId){
      const r=await ctx.db.get(booking.referralRewardId);
      if(r?.state==="available"&&r.reservedBookingId===bookingId){await ctx.db.patch(r._id,{state:"used",usedBookingId:bookingId,usedAt:Date.now()});await ctx.db.patch(r.accountId,{referralRewardUsedAt:Date.now()});}
    }
    await ctx.scheduler.runAfter(0, internal.referralPayments.attest, {bookingId});
    if (!substitutionStockPending) await queuePaidRentalConfirmation(ctx, bookingId, verificationProvenance);
    await ctx.scheduler.runAfter(0, internal.didit.reuseVerification, { bookingId });
    await queueRmv2Sync(ctx, bookingId);
    if(sharedClaim)await recordBookingStockApplication(ctx,bookingId,sharedClaim);
    return substitutionStockPending ? { awaitingVerification: true } : { already: false };
  },
});

export const bindCheckoutSession = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string() },
  handler: async (ctx, { bookingId, sessionId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.status !== "pending_payment") throw new Error("Checkout is no longer pending.");
    if (b.stripeCheckoutSessionId && b.stripeCheckoutSessionId !== sessionId)
      throw new Error("Checkout session already exists.");
    await bindCheckoutForBookingInTransaction(ctx,b,sessionId);
    const firstBinding = !b.stripeCheckoutSessionId;
    await ctx.db.patch(bookingId, { stripeCheckoutSessionId: sessionId });
    if (firstBinding) {
      const pickups = verificationPickupInstants(b);
      if (pickups?.length) await ctx.scheduler.runAfter(Math.max(0, Math.min(...pickups) - Date.now()), internal.checkout.expireCheckoutAtPickup, { bookingId, sessionId, attempt: 0 });
    }
  },
});

/** Booking context for the chat assistant (resolves the owning account). */
export const getForChat = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const acct = await accountForRental(ctx, b);
    return {
      accountId: acct?._id ?? null,
      lineItems: b.lineItems,
      fulfilment: b.fulfilment,
      address: b.address ?? null,
      pickupTime: b.pickupTime ?? null,
    };
  },
});

/** Attach a paid add-on to an existing booking (instant upsell checkout). */
/** Backwards-compatible fulfilment for sessions created before owner-only proposals. */
export const attachAddon = fencedInternalMutation({
 args:{bookingId:v.id("bookings"),listingId:v.id("listings"),title:v.string(),start:v.number(),end:v.number(),total:v.number(),sessionId:v.string(),paymentIntentId:v.string()},
 handler:async(ctx,a)=>{
  if(!a.sessionId.trim()||!a.paymentIntentId.trim()||!Number.isFinite(a.total)||a.total<=0||!Number.isSafeInteger(Math.round(a.total*100))||Math.abs(a.total*100-Math.round(a.total*100))>1e-7||!Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start%86400000!==0||a.end%86400000!==0)throw Error("Legacy addition payment evidence needs review.");
  const prior=await ctx.db.query("rental_additions").withIndex("by_session",q=>q.eq("sessionId",a.sessionId)).first();
  if(prior){if(prior.requestId!==`legacy-${a.sessionId}`||prior.bookingId!==a.bookingId||prior.listingId!==a.listingId||prior.start!==a.start||prior.end!==a.end||prior.lineTotal!==a.total||prior.paymentIntentId!==a.paymentIntentId)throw Error("Legacy addition payment identity changed.");return {closed:prior.status!=="applied",already:true,...(prior.status==="legacy_closed"?{id:prior._id}: {})};}
  const close=async()=>{const now=Date.now(),id=await ctx.db.insert("rental_additions",{bookingId:a.bookingId,listingId:a.listingId,title:a.title,start:a.start,end:a.end,qty:1,lineTotal:a.total,requestId:`legacy-${a.sessionId}`,securityCharge:0,holdTotal:0,status:"legacy_closed",reason:"Legacy paid addition cannot be attached",createdAt:now,updatedAt:now,sessionId:a.sessionId,paymentIntentId:a.paymentIntentId,legacyRefundReceipt:{paymentIntentId:a.paymentIntentId,amountPence:Math.round(a.total*100),attemptedAt:now,status:"unknown"},legacyRefundDueAt:now+300000,legacyRefundAttempts:0});return {closed:true,id};};
  const b=await ctx.db.get(a.bookingId);
  if(!b)return await close();
  if(b.stripePaymentIntentId===a.paymentIntentId)throw Error("Legacy addition payment matches the original rental and needs review.");
  await assertSwapStockReconciled(ctx,b._id);
  if(hasCashDepositPolicy(b.securityPolicyVersion)||!["confirmed","active"].includes(b.status)||hasBlockingRentalOperation(b))return await close();
  const listing=await ctx.db.get(a.listingId);if(!listing)return await close();
  const line={listingId:a.listingId,title:listing.title,start:a.start,end:a.end,qty:1,lineTotal:a.total};
  try{await assertRenterExposure(ctx,b,[...b.lineItems,line]);await assertRentalInventory(ctx,[...b.lineItems,line],b._id);}catch{return await close();}
  const now=Date.now();
  await ctx.db.insert("rental_additions",{...line,bookingId:b._id,requestId:`legacy-${a.sessionId}`,securityCharge:0,holdTotal:b.depositHoldAmount??0,status:"applied",reason:"Legacy paid item addition",createdAt:now,updatedAt:now,sessionId:a.sessionId,paymentIntentId:a.paymentIntentId});
  const identifiedLine=withNewBookingLineIdentity(line,reservedBookingLineIdentities(b.lineItems,b.retiredLineInstanceIds));
  await ctx.db.patch(b._id,{replacementValues:await replacementValues(ctx,b,[...b.lineItems,line]),lineItems:[...b.lineItems,identifiedLine],subtotal:b.subtotal+a.total,total:b.total+a.total});
  for(const comp of listing.components)await ctx.db.insert("reservations",{inventoryUnitId:comp.inventoryUnitId,listingId:a.listingId,lineInstanceId:identifiedLine.lineInstanceId,bookingId:b._id,start:a.start,end:a.end,qty:comp.qty,source:"site",status:b.status==="active"?"active":"confirmed"});
  const account=await ctx.db.query("accounts").withIndex("by_email",q=>q.eq("email",(b.guestEmail??"").trim().toLowerCase())).first();
  if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId:b._id,sender:"system",text:`Added to your rental: ${listing.title}. Rental charge £${a.total.toFixed(2)}.`});
  await queueRmv2Sync(ctx, b._id);
  return {closed:false};
 }
});

export const legacyAddonRefundContext=internalQuery({args:{id:v.id("rental_additions")},handler:async(ctx,{id})=>{const row=await ctx.db.get(id);if(!row||row.status!=="legacy_closed"||!row.sessionId||!row.legacyRefundReceipt||row.requestId!==`legacy-${row.sessionId}`||row.paymentIntentId!==row.legacyRefundReceipt.paymentIntentId||Math.round(row.lineTotal*100)!==row.legacyRefundReceipt.amountPence)throw Error("Legacy refund evidence needs review.");const booking=await ctx.db.get(row.bookingId);if(!booking||booking.stripePaymentIntentId===row.paymentIntentId)throw Error("Legacy refund payment source needs review.");const intent=row.paymentIntentId;
 const [matchingBookings,additions,delivery,extensions,prices,swaps,security,draftReceipts,creditReceipts,stockClaims,extensionRefunds,filmProjects,filmEntries]=await Promise.all([
  ctx.db.query("bookings").withIndex("by_stripePaymentIntentId",q=>q.eq("stripePaymentIntentId",intent)).take(1),
  ctx.db.query("rental_additions").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(2),
  ctx.db.query("rental_delivery_quotes").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
  ctx.db.query("booking_change_requests").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
  ctx.db.query("rental_price_adjustments").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
  ctx.db.query("rental_item_swaps").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
  ctx.db.query("rental_security_charges").withIndex("by_intent",q=>q.eq("intentId",intent)).take(1),
  ctx.db.query("rental_additions").withIndex("by_draft_receipt_intent",q=>q.eq("draftPaymentReceipt.paymentIntentId",intent)).take(1),
  ctx.db.query("rental_additions").withIndex("by_credit_receipt_intent",q=>q.eq("creditReviewReceipt.paymentIntentId",intent)).take(1),
  ctx.db.query("booking_stock_claims").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
  ctx.db.query("booking_change_requests").withIndex("by_refund_create_intent",q=>q.eq("refundCreatePaymentIntentId",intent)).take(1),
  ctx.db.query("film_fund_projects").withIndex("by_entry_intent",q=>q.eq("entryPaymentIntentId",intent)).take(1),
  ctx.db.query("film_fund_entries").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",intent)).take(1),
 ]);
 if(matchingBookings.length||additions.some(other=>other._id!==row._id)||delivery.length||extensions.length||prices.length||swaps.length||security.length||draftReceipts.length||creditReceipts.length||stockClaims.length||extensionRefunds.length||filmProjects.length||filmEntries.length)throw Error("Legacy refund payment belongs to another rental or operation and needs review.");return row;}});
export const recordLegacyAddonRefund=internalMutation({args:{id:v.id("rental_additions"),receipt:depositReturnReceipt},handler:async(ctx,{id,receipt})=>{
 const row=await ctx.db.get(id),old=row?.legacyRefundReceipt;if(!row||row.status!=="legacy_closed"||!old||row.paymentIntentId!==receipt.paymentIntentId||old.paymentIntentId!==receipt.paymentIntentId||old.amountPence!==receipt.amountPence||old.attemptedAt!==receipt.attemptedAt||receipt.attemptKey||old.stripeRefundId&&old.stripeRefundId!==receipt.stripeRefundId||old.approvalRequestId&&old.approvalRequestId!==receipt.approvalRequestId)throw Error("Legacy refund receipt changed.");
 if(receipt.status==="succeeded"&&!/^re_[A-Za-z0-9]+$/.test(receipt.stripeRefundId??""))throw Error("Legacy refund receipt is incomplete.");
 if(old.status==="succeeded"&&receipt.status!=="succeeded")return;
 await ctx.db.patch(id,{legacyRefundReceipt:receipt,...(receipt.status==="succeeded"?{legacyRefundCurrency:"gbp" as const,legacyRefundDueAt:undefined}:receipt.status==="failed"?{legacyRefundDueAt:undefined}:{}),updatedAt:Date.now()});
}});
export const dueLegacyAddonRefunds=internalQuery({args:{},handler:async(ctx)=>await ctx.db.query("rental_additions").withIndex("by_legacy_refund_due",q=>q.eq("status","legacy_closed").gte("legacyRefundDueAt",0).lte("legacyRefundDueAt",Date.now())).take(20)});
export const claimLegacyAddonRefund=internalMutation({args:{id:v.id("rental_additions")},handler:async(ctx,{id})=>{const row=await ctx.db.get(id),now=Date.now();if(!row||row.status!=="legacy_closed"||!row.legacyRefundReceipt||row.legacyRefundReceipt.status==="succeeded"||row.legacyRefundReceipt.status==="failed"||!row.legacyRefundDueAt||row.legacyRefundDueAt>now||(row.legacyRefundLeaseUntil??0)>now||(row.legacyRefundAttempts??0)>=12)return false;const attempts=(row.legacyRefundAttempts??0)+1;await ctx.db.patch(id,{legacyRefundAttempts:attempts,legacyRefundLeaseUntil:now+120000,legacyRefundDueAt:attempts>=12?undefined:now+Math.min(3600000,300000*2**Math.min(attempts-1,4))});return true;}});

/** Compact, protected document history; pagination reaches older rentals
 * without copying private verification/financial execution fields to the list. */
export const adminAuthorized=query({args:{token:v.string()},handler:(_ctx,{token})=>checkAdminToken(token)});

export const adminCalendarPage=query({
  args:{token:v.string(),paginationOpts:paginationOptsValidator},
  handler:async(ctx,{token,paginationOpts})=>{
    if(!checkAdminToken(token))return {page:[],isDone:true,continueCursor:""};
    if(!Number.isSafeInteger(paginationOpts.numItems)||paginationOpts.numItems<1)throw Error("Invalid calendar page size");
    const result=await ctx.db.query("bookings").order("desc").paginate({...paginationOpts,numItems:Math.min(50,paginationOpts.numItems),maximumRowsRead:50});
    const listingPhotos=new Map<string,Promise<string[]>>();
    const photosFor=async(listingId:(typeof result.page)[number]["lineItems"][number]["listingId"])=>{
      const key=String(listingId);
      if(!listingPhotos.has(key))listingPhotos.set(key,ctx.db.get(listingId).then(listing=>listingRentalImages(listing)));
      return listingPhotos.get(key)!;
    };
    const page=await Promise.all(result.page.map(async b=>{
      const handover = await projectItemHandover(ctx, b, true);
      const collected = new Map(handover?.map(line => [line.lineInstanceId, line.handedOver]));
      return {_id:b._id,status:b.status,fulfilment:b.fulfilment,deliveryLegs:b.deliveryLegs??null,pickupTime:b.pickupTime,returnTime:b.returnTime,
      stockReviewPending:paidCheckoutStockReviewPending(b),checkoutPaidAt:hasValidPaidCheckoutTimestamp(b)?b.checkoutPaidAt??null:null,returnRecord:rentalReturnRecord(b),
      lineItems:await Promise.all(b.lineItems.map(async l=>{const imageSources=await photosFor(l.listingId);return {listingId:String(l.listingId),title:l.title,start:l.start,end:l.end,qty:l.qty,heroImage:imageSources[0]??null,imageSources,pickupTime:l.pickupTime,returnTime:l.returnTime,handedOver:l.lineInstanceId?collected.get(l.lineInstanceId):undefined};})),
      };
    }));
    return {...result,page};
  },
});

export const adminInvoicePage=query({
  args:{token:v.string(),accountId:v.optional(v.id("accounts")),paginationOpts:paginationOptsValidator},
  handler:async(ctx,{token,accountId,paginationOpts})=>{
    if(process.env.ADMIN_SESSION_BILLING_PORTAL_V2==="enabled"){
      if(!adminSessionMigrationReady())throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx,token,"payments:read");
    }else if(!checkAdminToken(token))return {page:[],isDone:true,continueCursor:""};
    if(!Number.isSafeInteger(paginationOpts.numItems)||paginationOpts.numItems<1)throw Error("Invalid document page size");
    const opts={...paginationOpts,numItems:Math.min(50,paginationOpts.numItems),maximumRowsRead:50};
    let result;
    if(accountId){
      const account=await ctx.db.get(accountId);if(!account)return {page:[],isDone:true,continueCursor:""};
      const legacy=paginationOpts.cursor?.startsWith("legacy:")??false;
      const page=await (legacy?ctx.db.query("bookings").withIndex("by_account_guestEmail",q=>q.eq("accountId",undefined).eq("guestEmail",account.email)):ctx.db.query("bookings").withIndex("by_account",q=>q.eq("accountId",accountId))).order("desc").paginate({...opts,cursor:legacy?paginationOpts.cursor!.slice(7)||null:paginationOpts.cursor});
      result=legacy?{...page,continueCursor:page.isDone?"":`legacy:${page.continueCursor}`} : page.isDone?{...page,isDone:false,continueCursor:"legacy:"}:page;
    }else result=await ctx.db.query("bookings").order("desc").paginate(opts);
    return {...result,page:await Promise.all(result.page.map(async b=>({_id:b._id,at:b._creationTime,status:b.status,total:b.total,guestEmail:b.guestEmail,guestName:b.guestName,
      hasPayment:!!b.stripePaymentIntentId||["confirmed","active","returned"].includes(b.status),hasReturnStatement:!!issuedRentalReturnStatement(b),returnStatementIssuedAt:b.returnStatement?.issuedAt,
      receiptAvailable:await originalRentalInvoiceAvailable(ctx,b,true),
      receiptTotal: typeof b.invoiceSnapshot?.total === "number" ? b.invoiceSnapshot.total : undefined,
      priceAdjustmentDocuments: await confirmedPriceAdjustmentInvoiceSummaries(ctx,b),
      lineItems:b.lineItems.map(l=>({title:l.title,start:l.start,end:l.end})),
    })))};
  },
});

export const adminList = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) {
      return { authorized: false as const, items: [] };
    }
    const rows = await ctx.db.query("bookings").order("desc").take(100);
    const now = Date.now();
    const items = rows.map((b) => ({
      _id: b._id,
      status: b.status,
      guestEmail: b.guestEmail,
      lineItems: b.lineItems,
      fulfilment: b.fulfilment,
      address: b.address,
      subtotal: b.subtotal,
      depositAmount: b.depositAmount,
      depositHoldAmount: b.depositHoldAmount ?? 0,
      depositHoldStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion:b.securityPolicyVersion??null,savedCardStatus:b.savedCardStatus??null,savedCardLimit:b.savedCardLimit??null,
      depositHoldExpiresAt: b.depositHoldExpiresAt ?? null,
      depositHoldRenewalStatus: b.depositHoldRenewalStatus ?? null,
      lateFeeAmount: b.lateFeeAmount ?? 0,
      lateFeeWaivedAmount: b.lateFeeWaivedAmount ?? 0,
      lateFeeStatus: b.lateFeeStatus ?? null,
      lateFeeBreakdown: b.lateFeeBreakdown ?? [],
      lateFeePaidFromHold: b.lateFeePaidFromHold ?? 0,
      lateFeePaidFromCard: b.lateFeePaidFromCard ?? 0,
      lateFeeReceiptEmailStatus: b.lateFeeReceiptEmailStatus ?? null,
      total: b.total,
      depositRefunded: b.depositRefunded ?? false,
      depositKept: b.depositKept ?? 0,
      depositRefundAmount: b.depositRefundAmount ?? 0,
      damageNoticeSentAt: b.damageNoticeSentAt ?? null,
      returnedAt: b.returnedAt ?? null,
      actualReturnedAt: b.actualReturnedAt ?? null,
      returnDecision: b.returnDecision ?? null,
      returnStatement: issuedRentalReturnStatement(b, now),
      returnTime: b.returnTime ?? null,
      returnStatementEmailStatus: b.returnStatementEmailStatus ?? null,
      hasReturnStatement: !!issuedRentalReturnStatement(b, now),
      hasPayment: !!b.stripePaymentIntentId || ["confirmed", "active", "returned"].includes(b.status),
      pickupTime: b.pickupTime ?? null,
      idVerifyStatus: b.idVerifyStatus ?? "required",
      verificationProvider: b.verificationProvider ?? "stripe",
      diditProviderPendingRevision: b.diditProviderPendingRevision ?? null,
      idVerificationSource: b.idVerificationSource ?? null,
      idVerifiedAt: b.idVerifiedAt ?? null,
      verificationChecks: b.verificationChecks ?? null,
      diditSessionId: b.diditSessionId ?? null,
      verificationNote: b.verificationNote ?? null,
      verificationConfirmationIssue: b.verificationConfirmationIssue ?? null,
      verificationUpdatedAt: b.verificationUpdatedAt ?? null,
      agreementName: b.agreementName ?? null,
      promoCode: b.promoCode ?? null,
      discount: b.discount ?? 0,
      at: b._creationTime,
    }));
    return { authorized: true as const, items };
  },
});

type HandoverItem = {lineInstanceId:string;quantity:number};
type AdminStatusInput = {bookingId:Id<"bookings">;status:"confirmed"|"active";handover?:{requestId:string;expectedSnapshot:string;items:HandoverItem[]};correction?:{requestId:string;reason:string;expectedTotals:HandoverItem[];items:HandoverItem[]}};
async function applyAdminBookingStatus(ctx:MutationCtx, {bookingId,status,handover,correction}:AdminStatusInput, receiptActor = "admin", managerExpectedRevision?:number) {
    const booking = await ctx.db.get(bookingId);
    if (!booking) throw new Error("Booking not found");
    assertDateStockTransferResolved(booking);
    assertNoHandoverClosureAllowsRentalTransition(booking);
    if (correction) {
      if (handover || status !== "active" || !/^[A-Za-z0-9_-]{16,100}$/.test(correction.requestId) || correction.reason.trim().length < 5 || correction.reason.trim().length > 500 || !correction.items.length || correction.items.length > 100) throw Error("Enter a valid correction and reason.");
      const correctedItems = correction.items.map(item => ({lineInstanceId:item.lineInstanceId,quantity:-item.quantity}));
      const existing = await ctx.db.query("rental_handover_receipts").withIndex("by_booking_request", q => q.eq("bookingId", bookingId).eq("requestId", correction.requestId)).first();
      if (existing) {
        if (JSON.stringify(existing.items) !== JSON.stringify(correctedItems) || existing.correctionReason !== correction.reason.trim()) throw Error("Handover request already used with different items.");
        return;
      }
      if (booking.status !== "active" || hasBlockingRentalOperation(booking)) throw Error("Finish any rental changes before correcting handover.");
      const prior = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(501);
      if (prior.length > 500 || !booking.lineItems.every(line => line.lineInstanceId)) throw Error("Handover history needs review.");
      const totals = new Map(Object.entries(handoverReceiptTotals(booking.lineItems, prior, booking)));
      const ids = new Set(booking.lineItems.map(line => line.lineInstanceId!));
      if (ids.size !== booking.lineItems.length || [...totals.keys()].some(id => !ids.has(id)) || correction.expectedTotals.length !== ids.size) throw Error("Handover history needs review.");
      const seen = new Set<string>();
      for (const expected of correction.expectedTotals) {
        const line = booking.lineItems.find(item => item.lineInstanceId === expected.lineInstanceId);
        const total = totals.get(expected.lineInstanceId) ?? 0;
        if (!line || seen.has(expected.lineInstanceId) || !Number.isSafeInteger(total) || total < 0 || total > line.qty || expected.quantity !== total) throw Error("Handover changed. Refresh and review the quantities.");
        seen.add(expected.lineInstanceId);
      }
      const selected = new Set<string>();
      for (const item of correction.items) {
        if (!ids.has(item.lineInstanceId) || selected.has(item.lineInstanceId) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > (totals.get(item.lineInstanceId) ?? 0)) throw Error("Select valid recorded quantities to correct.");
        selected.add(item.lineInstanceId);
      }
      if ([...totals.values()].reduce((sum, quantity) => sum + quantity, 0) <= correction.items.reduce((sum, item) => sum + item.quantity, 0)) throw Error("The last recorded handover needs reconciliation; this cannot be corrected here yet.");
      const lineSnapshots=correction.items.map(item=>{const line=booking.lineItems.find(row=>row.lineInstanceId===item.lineInstanceId)!;return {lineInstanceId:item.lineInstanceId,listingId:line.listingId,title:line.title,lineQuantity:line.qty};});
      await ctx.db.insert("rental_handover_receipts", {bookingId,requestId:correction.requestId,items:correctedItems,lineSnapshots,actor:"admin",createdAt:Date.now(),correctionReason:correction.reason.trim()});
      await ctx.scheduler.runAfter(0, (internal as any).rentalChatReminders.rearmCorrectedPickup, {bookingId});
      await queueRmv2Sync(ctx, bookingId);
      return;
    }
    if (handover) {
      if (status !== "active" || !/^[A-Za-z0-9_-]{16,100}$/.test(handover.requestId) || !handover.items.length || handover.items.length > 100)
        throw Error("Invalid handover request.");
      const existing = await ctx.db.query("rental_handover_receipts").withIndex("by_booking_request", q => q.eq("bookingId", bookingId).eq("requestId", handover.requestId)).first();
      if (existing) {
        if (JSON.stringify(existing.items) !== JSON.stringify(handover.items)) throw Error("Handover request already used with different items.");
        return;
      }
      const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
      if (refunds.length > 100 || rentalControlsSnapshot(booking, refunds) !== handover.expectedSnapshot) throw Error("The rental changed. Refresh and review the items before handover.");
    }
    if (status === "active" && (booking.status === "confirmed" || handover)) {
      if (await pickupStockNeedsReview(ctx, booking))
        throw Error("Equipment stock needs review before handover. Reconcile this rental in Rental Manager before recording pickup.");
      const requests = await ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1);
      const summary = summarizeRentalRequests(requests);
      if (!summary.ready) throw Error("This rental has a long request history. Review earlier renter requests before pickup.");
      if (summary.any) throw Error("A renter request is still awaiting a decision or completion. Review it before recording pickup.");
    }
    await assertSwapStockReconciled(ctx, bookingId, undefined, true);
    await assertActiveItemSwapReady(ctx, booking, true);
    if(booking.returnDecision)throw Error("Return settlement is in progress; finish it before changing this rental.");
    if((booking.activeAdditionId || booking.activeDeliveryQuoteId || booking.activeExtensionId || booking.activePriceAdjustmentId))throw Error("Finish or withdraw the open rental change before handover.");
    if(booking.cancellationDecision)throw Error("Cancellation is in progress; resume its settlement before changing this rental.");
    if (["cancelled", "returned"].includes(booking.status) && booking.status !== status)
      throw new Error("A closed booking cannot be reopened by changing its status.");
    if (booking.status === "pending_payment")
      throw new Error("Payment must be confirmed by Stripe before this booking is confirmed.");
    if (status === "confirmed" && (!hasValidPaidConfirmationTimestamp(booking) || !bookingVerificationProvenance(booking)))
      throw new Error("Payment and Didit verification must be approved before this booking is confirmed.");
    if (status === "active" && (!hasValidPaidConfirmationTimestamp(booking) || !bookingVerificationProvenance(booking)))
      throw new Error("Payment and Didit verification must be approved before handover.");
    const selectedPickupVerified=!!handover&&verificationCoversSelectedPickups(booking,handover.items);
    const verificationScope=selectedPickupVerified?{...booking,lineItems:booking.lineItems.filter(line=>handover!.items.some(item=>item.lineInstanceId===line.lineInstanceId))}:booking;
    if(status==="active"&&!await rentalVerificationSourceAllowed(ctx,verificationScope))throw new Error("Verification source needs checking before handover.");
    if (status === "active" && (booking.status === "confirmed" || handover) &&
        (verificationValidUntil(booking) ?? 0) <= Date.now())
      throw new Error("Verification must be current at handover. Complete a new check before pickup.");
    if (status === "active" && (booking.status === "confirmed" || handover) && !(handover ? verificationCoversSelectedPickups(booking,handover.items) : verificationCoversPickups(booking)))
      throw new Error("Verification must cover the scheduled pickup. Complete a new check before handover.");
    if (status === "confirmed" && booking.status !== "confirmed")
      throw new Error("Only the paid checkout and verification flow can confirm this booking.");
    if (status === "active" && !["confirmed", "active"].includes(booking.status))
      throw new Error("Only a confirmed booking can be marked as picked up.");
    if (status === "active" && booking.checkoutSubstitutionStockPending)
      throw new Error("Rental Manager still needs to confirm the replacement stock before handover.");
    if (status === "active" && booking.depositHoldAmount &&
        (booking.depositHoldStatus !== "held" || (booking.depositHoldExpiresAt ?? 0) <= Date.now()))
      throw new Error("The card hold must be active before handover.");
    if (status === "active" && isSavedCardRental(booking) && booking.savedCardStatus !== "saved")
      throw new Error("The rental's reusable card and explicit collection permission must be saved before handover.");
    if (status === "active") {
      const expiredProposal = await expireUnacceptedItemSwap(ctx, booking);
      if (expiredProposal) {
        const account = await accountForRental(ctx, booking);
        if (account) await postRentalMessage(ctx, {
          accountId: account._id,
          bookingId,
          sender: "system",
          text: "The pending equipment-change offer closed at handover. Your original confirmed items and price remain unchanged.",
        });
      }
    }
    if (status === "active") {
      const stockRisk = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_booking_stock_risk", q => q.eq("bookingId", bookingId).eq("stockRisk", true)).first();
      if (stockRisk) throw Error("Equipment availability needs review before handover.");
      if(isSavedCardRental(booking))assertSavedCardConsent(booking);
      await assertDroneApproval(ctx, booking);
      await assertVerificationArchive(ctx, verificationScope);
      assertAgreementBeforeRelease(booking);
      await assertRenterExposure(ctx, { ...booking, status: "active" });
    }
    if (status === "active" && booking.status === "confirmed" && booking.lineItems.length > 0 && booking.lineItems.every(line => !!line.lineInstanceId) && !handover)
      throw Error("Select the items handed over before recording pickup.");
    const lineItems = status === "active"
      ? identifyExistingBookingLines(booking.lineItems, booking.retiredLineInstanceIds)
      : booking.lineItems;
    if (handover) {
      const prior = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(501);
      if (prior.length > 500) throw Error("Handover history needs review.");
      const priorTotals = handoverReceiptTotals(lineItems, prior, booking);
      const selected = new Set<string>();
      for (const item of handover.items) {
        const line = lineItems.find(line => line.lineInstanceId === item.lineInstanceId);
        if (!line || selected.has(item.lineInstanceId) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0)
          throw Error("Select valid rental items and quantities.");
        selected.add(item.lineInstanceId);
        const alreadyHandedOver = priorTotals[item.lineInstanceId] ?? 0;
        if (!Number.isSafeInteger(line.qty) || alreadyHandedOver + item.quantity > line.qty) throw Error("The handover quantity exceeds the rental quantity.");
      }
      const lineSnapshots=handover.items.map(item=>{const line=lineItems.find(row=>row.lineInstanceId===item.lineInstanceId)!;return {lineInstanceId:item.lineInstanceId,listingId:line.listingId,title:line.title,lineQuantity:line.qty};});
      await ctx.db.insert("rental_handover_receipts", {bookingId,requestId:handover.requestId,items:handover.items,lineSnapshots,actor:receiptActor,createdAt:Date.now(), ...(managerExpectedRevision !== undefined ? {managerExpectedRevision} : {})});
    }
    const recordsPickup = status === "active" && (booking.status === "confirmed" || !!handover);
    await ctx.db.patch(bookingId, { status, ...(lineItems !== booking.lineItems ? { lineItems } : {}), ...(recordsPickup ? { pickedUpAt: booking.pickedUpAt ?? Date.now(), deliveryBenefitConsumed: !!booking.deliveryBenefitMonth } : {}) });
    if(recordsPickup)await ctx.scheduler.runAfter(0, (internal as any).rentalChatReminders.rearmCorrectedPickup, {bookingId});
    await queueRmv2Sync(ctx, bookingId);
}

export const adminSetStatus = fencedMutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    status: v.union(
      v.literal("confirmed"),
      v.literal("active"),
    ),
    handover: v.optional(v.object({requestId:v.string(),expectedSnapshot:v.string(),items:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()}))})),
    correction: v.optional(v.object({requestId:v.string(),reason:v.string(),expectedTotals:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()})),items:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()}))})),
  },
  handler: async (ctx, { token, ...input }) => {
    await assertAdmin(ctx, token, "bookings.adminSetStatus");
    return applyAdminBookingStatus(ctx, input);
  },
});

const managerHandoverArgs = { bookingId:v.id("bookings"), requestId:v.string(), expectedRevision:v.number(), items:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()})) };
type ManagerHandoverInput = {bookingId:Id<"bookings">;requestId:string;expectedRevision:number;items:HandoverItem[]};
function assertManagerHandoverInput(input:ManagerHandoverInput) {
  if (!/^rmh_[A-Za-z0-9_-]{20,96}$/.test(input.requestId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || input.items.length < 1 || input.items.length > 100) throw Error("Invalid handover request.");
  const ids = new Set<string>();
  for (const item of input.items) {
    if (!item.lineInstanceId || item.lineInstanceId.length > 128 || ids.has(item.lineInstanceId) || !Number.isSafeInteger(item.quantity) || item.quantity < 1) throw Error("Invalid handover request.");
    ids.add(item.lineInstanceId);
  }
}
function managerHandoverBindingMatches(command:any, input:ManagerHandoverInput) {
  return String(command.bookingId) === String(input.bookingId) && command.expectedRevision === input.expectedRevision && JSON.stringify(command.items) === JSON.stringify(input.items);
}
function assertManagerHandoverWindow(booking:Doc<"bookings">, items:HandoverItem[], now:number) {
  for (const item of items) {
    const line=booking.lineItems.find(row=>row.lineInstanceId===item.lineInstanceId);
    if (!line) throw Error("The rental items changed. Refresh before handover.");
    const pickupTime=line.pickupTime===undefined ? booking.pickupTime : line.pickupTime;
    const returnTime=line.returnTime===undefined ? booking.returnTime : line.returnTime;
    // Missing clocks cannot safely be widened to a whole day for physical
    // pickup. Early or expired windows require a properly reserved change.
    if (!pickupTime || !returnTime) throw Error("The pickup and return times need review before handover.");
    const window=rentalWindow({start:line.start,end:line.end,pickupTime,returnTime});
    if (now < window.start || now >= window.end) throw Error("The pickup is outside the reserved rental time. Review and update the booking first.");
  }
}
async function managerHandoverCommand(ctx:MutationCtx, input:ManagerHandoverInput) {
  const rows = await ctx.db.query("manager_handover_commands").withIndex("by_request",q=>q.eq("requestId",input.requestId)).take(2);
  if (rows.length > 1 || (rows[0] && !managerHandoverBindingMatches(rows[0],input))) throw Error("Handover request already used.");
  return rows[0] ?? null;
}
function managerHandoverResult(input:ManagerHandoverInput, status:"recorded"|"cancelled", recordedAt:number|undefined, replayed:boolean) {
  return {status,bookingId:String(input.bookingId),requestId:input.requestId,expectedRevision:input.expectedRevision,items:input.items,...(recordedAt !== undefined ? {recordedAt} : {}),replayed};
}

// Only the authenticated Manager HTTP bridge may invoke these internal mutations.
// Both mutations write the same request-keyed row: cancellation is an atomic
// tombstone, so a delayed original request cannot execute after cancellation.
export const managerRecordHandover = fencedInternalMutation({
  args:managerHandoverArgs,
  handler:async(ctx,input)=>{
    assertManagerHandoverInput(input);
    const command = await managerHandoverCommand(ctx,input);
    if (command) return managerHandoverResult(input,command.status,command.recordedAt,true);
    const conflictingReceipts=await ctx.db.query("rental_handover_receipts").withIndex("by_request",q=>q.eq("requestId",input.requestId)).take(1);
    if (conflictingReceipts.length) throw Error("Handover request already used.");
    const booking=await ctx.db.get(input.bookingId);
    if (!booking) throw Error("Booking not found.");
    if (!MANAGER_HANDOVER_ENABLED || !SOURCE_LEVEL_FENCE_READY || !MANAGER_HANDOVER_STOCK_FENCE_READY) {
      // This is a terminal tombstone, not merely a no-write response: an
      // earlier same-ID request racing this transaction must not commit later.
      await ctx.db.insert("manager_handover_commands",{...input,status:"cancelled",createdAt:Date.now()});
      return {...managerHandoverResult(input,"cancelled",undefined,false),reason:"unavailable" as const};
    }
    if (booking.rmv2Revision !== input.expectedRevision) throw Error("The rental changed. Refresh before handover.");
    assertManagerHandoverWindow(booking,input.items,Date.now());
    const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",input.bookingId)).take(101);
    if (refunds.length>100) throw Error("The rental needs review before handover.");
    await applyAdminBookingStatus(ctx,{bookingId:input.bookingId,status:"active",handover:{requestId:input.requestId,expectedSnapshot:rentalControlsSnapshot(booking,refunds),items:input.items}},"manager",input.expectedRevision);
    const receipt=await ctx.db.query("rental_handover_receipts").withIndex("by_booking_request",q=>q.eq("bookingId",input.bookingId).eq("requestId",input.requestId)).first();
    if (!receipt || receipt.actor!=="manager" || receipt.managerExpectedRevision!==input.expectedRevision) throw Error("Handover receipt unavailable.");
    await ctx.db.insert("manager_handover_commands",{...input,status:"recorded",recordedAt:receipt.createdAt,createdAt:Date.now()});
    return managerHandoverResult(input,"recorded",receipt.createdAt,false);
  },
});

export const managerCancelHandover = fencedInternalMutation({
  args:managerHandoverArgs,
  handler:async(ctx,input)=>{
    assertManagerHandoverInput(input);
    const command=await managerHandoverCommand(ctx,input);
    if (command) return managerHandoverResult(input,command.status,command.recordedAt,true);
    const conflictingReceipts=await ctx.db.query("rental_handover_receipts").withIndex("by_request",q=>q.eq("requestId",input.requestId)).take(1);
    if (conflictingReceipts.length) throw Error("Handover request already used.");
    if (!await ctx.db.get(input.bookingId)) throw Error("Booking not found.");
    await ctx.db.insert("manager_handover_commands",{...input,status:"cancelled",createdAt:Date.now()});
    return managerHandoverResult(input,"cancelled",undefined,false);
  },
});

/** Use the same finance-read boundary as the recorded refund status. */
export const assertReturnRefundObservationAccess = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    return true;
  },
});

export const getForRefund = internalQuery({
  args: { bookingId: v.id("bookings"), includeControlsSnapshot: v.optional(v.boolean()) },
  handler: async (ctx, { bookingId, includeControlsSnapshot }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const refunds=includeControlsSnapshot?await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(101):[];
    if(refunds.length>100)throw Error("This rental's refund history requires a manual financial review.");
    const lateClaimCustody = await projectPartialReturnCustody(ctx, b);
    return {
      controlsSnapshot:includeControlsSnapshot?returnControlsSnapshot(rentalControlsSnapshot(b,refunds),lateClaimCustody):undefined,
      lateClaimCustody,
      status:b.status,
      paymentSources:await rentalPaymentSources(ctx,b),
      paymentIntentId: b.stripePaymentIntentId ?? null,
      depositAmount: b.depositAmount,
      depositHoldAmount: b.depositHoldAmount ?? 0,
      depositHoldStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion:b.securityPolicyVersion??null,savedCardStatus:b.savedCardStatus??null,savedCardLimit:b.savedCardLimit??null,
      depositHoldIntentId: b.stripeDepositIntentId ?? null,
      depositHoldRenewalIntentId:b.depositHoldRenewalIntentId??null,
      replacementValues:b.replacementValues,pickedUpAt:b.pickedUpAt,
      depositHoldPreviousIntentIds: b.depositHoldPreviousIntentIds ?? [],
      lineItems: b.lineItems,
      pickupTime: b.pickupTime ?? null,
      returnTime: b.returnTime ?? null,
      discount: b.discount ?? 0,
      guestEmail: b.guestEmail ?? null,
      actualReturnedAt: b.actualReturnedAt ?? null,
      hasReturnStatement: !!b.returnStatement,
      returnDecision: b.returnDecision ?? null,
      remindedReview: b.remindedReview ?? false,
      reviewInvitationMessageId: b.reviewInvitationMessageId ?? null,
      reviewFollowUpStatus: b.reviewFollowUpStatus ?? null,
      depositReturnReceipts:b.depositReturnReceipts??[],
      depositReturnReceiptHistory:b.depositReturnReceiptHistory??[],
      depositHoldReturnReceipts:b.depositHoldReturnReceipts??[],
      depositHoldReturnReceiptHistory:b.depositHoldReturnReceiptHistory??[],
      depositHoldRefundState:b.depositHoldRefundState??null,
      depositHoldRefundAmount:b.depositHoldRefundAmount??0,
      depositRefunded: b.depositRefunded ?? false,
      depositKept: b.depositKept ?? 0,
      depositRefundAmount: b.depositRefundAmount ?? 0,
      depositHoldCapturedForDamage: b.depositHoldCapturedForDamage ?? 0,
      damageNoticeSentAt: b.damageNoticeSentAt ?? null,
      returnStatementEmailStatus: b.returnStatementEmailStatus ?? null,
      returnStatementEmailAmbiguous: b.returnStatementEmailAmbiguous ?? false,
    };
  },
});

async function ensureReturnDamageCase(ctx: any, args: {
  bookingId: any;
  accountId?: any;
  item: any;
  actualReturnedAt: number;
  damageKept: number;
  damageNote?: string;
  claimBasis?: "loss" | "severe_cosmetic_damage";
  claimEvidenceIds?: any[];
  claimCaseId?: any;
}) {
  const requestId = `return-claim-${String(args.bookingId)}-${args.actualReturnedAt}-${args.item.key}`;
  const claimReason = args.damageNote ?? args.item.details;
  const claimAmountPence = Math.round(args.damageKept * 100);
  const claimEvidenceIds = args.claimEvidenceIds ?? [];
  const linkedCase = args.claimCaseId ? await ctx.db.get(args.claimCaseId) : null;
  if (args.claimCaseId && !linkedCase) throw Error("The permanently linked return damage case is unavailable.");
  if (linkedCase && (linkedCase.bookingId !== args.bookingId || linkedCase.itemKey !== args.item.key)) throw Error("The saved return claim is linked to a different rental case.");
  const byRequest = linkedCase ?? await ctx.db.query("rental_damage_cases").withIndex("by_booking_request", (q: any) => q.eq("bookingId", args.bookingId).eq("requestId", requestId)).first();
  let caseRecord = byRequest;
  if (caseRecord && (caseRecord.itemKey !== args.item.key || caseRecord.claimAmountPence !== claimAmountPence || caseRecord.claimReason !== claimReason || caseRecord.claimBasis !== args.claimBasis || JSON.stringify([...(caseRecord.claimEvidenceIds ?? [])].map(String).sort()) !== JSON.stringify([...claimEvidenceIds].map(String).sort())))
    throw Error("The saved damage case does not match the frozen return claim.");
  if (!caseRecord) {
    const matches = await ctx.db.query("rental_damage_cases").withIndex("by_booking_item", (q: any) => q.eq("bookingId", args.bookingId).eq("itemKey", args.item.key)).take(101);
    if (matches.length > 100) throw Error("The item case history needs review before settling this return.");
    caseRecord = matches.find((row: any) => row.status === "open");
  }
  if (!caseRecord) {
    const openedAt = Date.now();
    const caseId = await ctx.db.insert("rental_damage_cases", {
      bookingId: args.bookingId,
      ...(args.accountId ? { accountId: args.accountId } : {}),
      itemKey: args.item.key,
      title: args.item.title,
      ...(args.item.inventoryUnitId ? { inventoryUnitId: args.item.inventoryUnitId } : {}),
      caseType: args.claimBasis === "loss" ? "loss" : "damage",
      details: args.item.details,
      status: "open",
      openedAt,
      requestId,
      claimAmountPence,
      claimReason,
      ...(args.claimBasis ? { claimBasis: args.claimBasis } : {}),
      claimEvidenceIds,
    });
    await bumpVerificationRetentionRevision(ctx, args.bookingId);
    caseRecord = await ctx.db.get(caseId);
  } else if (args.damageKept > 0) {
    const existingEvidence = [...(caseRecord.claimEvidenceIds ?? [])].map(String).sort();
    const newEvidence = [...claimEvidenceIds].map(String).sort();
    if (caseRecord.claimAmountPence !== undefined && caseRecord.claimAmountPence !== claimAmountPence || caseRecord.claimReason !== undefined && caseRecord.claimReason !== claimReason || caseRecord.claimBasis !== undefined && caseRecord.claimBasis !== args.claimBasis || existingEvidence.length && JSON.stringify(existingEvidence) !== JSON.stringify(newEvidence))
      throw Error("An existing item case has different frozen claim details.");
    if (caseRecord.claimAmountPence === undefined || caseRecord.claimReason === undefined || !existingEvidence.length) {
      await ctx.db.patch(caseRecord._id, { claimAmountPence, claimReason, ...(args.claimBasis ? { claimBasis: args.claimBasis } : {}), claimEvidenceIds });
      caseRecord = await ctx.db.get(caseRecord._id);
    }
  }
  if (!caseRecord || caseRecord.bookingId !== args.bookingId || caseRecord.itemKey !== args.item.key) throw Error("The return damage case could not be linked to the affected item.");
  await archiveCaseConversation(ctx, caseRecord);
  return caseRecord;
}

async function assertReturnInventoryResolved(ctx: any, bookingId: any) {
  const rows = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).collect();
  for (const row of rows) {
    if (row.status === "hold" && await reservationPaymentUnresolved(ctx, row))
      throw Error("An unresolved rental operation holds inventory. Reconcile it before completing the return.");
    if (row.source === "site" && ["confirmed", "active"].includes(row.status) && (row.extensionRequestId || row.externalRef !== undefined))
      throw Error("The rental inventory reference needs reconciliation before completing the return.");
  }
  return rows;
}

async function assertReturnRefundsResolved(ctx: any, bookingId: any) {
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).take(101);
  if (refunds.length > 100) throw Error("Rental refund history needs review before recording the return.");
  if (refunds.some((refund: any) => refund.refundAmbiguity)) throw Error("The rental refund needs reconciliation before recording the return.");
  if (refunds.some(rentalRefundBlocksNewOperation)) throw Error("Wait for the rental refund to settle before recording the return.");
  return refunds;
}

export const beginReturnDecision = internalMutation({
  args: { bookingId: v.id("bookings"), actualReturnedAt: v.number(), returnTimeEstimate: v.optional(v.object({ source: v.literal("scheduled_return"), scheduledAt: v.number() })), lateClaimCustody: v.optional(v.array(v.object({lineInstanceId:v.string(),handedOver:v.number()}))), damageKept: v.number(), depositKept: v.optional(v.number()), claimBasis: v.optional(v.union(v.literal("loss"), v.literal("severe_cosmetic_damage"))), expectedSnapshot: v.optional(v.string()), damageNote: v.optional(v.string()), claimItemKey:v.optional(v.string()), claimEvidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))), chargeLate: v.boolean(), lateWaiverReason: v.optional(v.string()), lateClaimReason: v.optional(v.string()), ownerClaimAuthorizedAt: v.optional(v.number()), capturedHoldDamagePence:v.optional(v.number()), capturedHoldRefunds:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()}))), inspection: v.optional(v.array(inspectionInput)), sendReviewRequest: v.optional(v.boolean()) },
  handler: async (ctx, { bookingId, actualReturnedAt, returnTimeEstimate, lateClaimCustody, damageKept, depositKept, claimBasis, expectedSnapshot, damageNote, claimItemKey, claimEvidenceIds, chargeLate, lateWaiverReason, lateClaimReason, ownerClaimAuthorizedAt, capturedHoldDamagePence, capturedHoldRefunds, inspection, sendReviewRequest }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || !["confirmed", "active", "returned"].includes(b.status)) throw new Error("Booking is not available for return.");
    assertDateStockTransferResolved(b);
    assertValidActualReturnTime(actualReturnedAt, b.returnDecision?.actualReturnedAt);
    const currentCustody = await projectPartialReturnCustody(ctx, b);
    if (returnControlsSnapshot("custody", currentCustody) !== returnControlsSnapshot("custody", lateClaimCustody))
      throw new ConvexError({code:"RETURN_REVIEW_STALE",message:"The recorded pickup changed. Review the return again."});
    const pricing = returnCustodyPricing(b, currentCustody);
    if (returnTimeEstimate) {
      const currentSchedule = scheduledReturnEstimateAt(pricing);
      if (!currentSchedule || returnTimeEstimate.source !== "scheduled_return" || returnTimeEstimate.scheduledAt !== currentSchedule.scheduledAt || actualReturnedAt !== currentSchedule.scheduledAt)
        throw Error("The scheduled return estimate no longer matches the equipment due back.");
    }
    await assertSwapStockReconciled(ctx, bookingId, undefined, true);
    await assertActiveItemSwapReady(ctx, b, true);
    if(b.activeExtensionId)throw Error("Finish or withdraw the open rental change: approved extension before returning this rental");
    if((b.activeAdditionId || b.activeDeliveryQuoteId || b.activePriceAdjustmentId))throw Error("Finish or withdraw the open rental change before returning this rental");
    if(b.cancellationDecision)throw Error("Cancellation settlement is in progress; resume it first.");
    await assertReturnInventoryResolved(ctx, bookingId);
    const refundJobs=await assertReturnRefundsResolved(ctx, bookingId);
    const saved = b.returnDecision;
    if(capturedHoldDamagePence!==undefined&&(!Number.isSafeInteger(capturedHoldDamagePence)||capturedHoldDamagePence<0||
      capturedHoldDamagePence+Math.round((depositKept??0)*100)>Math.round(damageKept*100)))throw Error("The captured-hold damage allocation is invalid.");
    if(capturedHoldRefunds!==undefined){
      const knownHolds=new Set([b.stripeDepositIntentId,b.depositHoldRenewalIntentId,...(b.depositHoldPreviousIntentIds??[])].filter(Boolean));
      if(capturedHoldRefunds.some((row,index)=>!row.paymentIntentId||!knownHolds.has(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0||capturedHoldRefunds.findIndex(other=>other.paymentIntentId===row.paymentIntentId)!==index))throw Error("The captured-hold refund allocation is invalid.");
    }
    if (!saved) {
      const isSafeWholePence = (amount: number) => Number.isSafeInteger(Math.round(amount * 100)) && Math.round(amount * 100) / 100 === amount;
      if (!isSafeWholePence(damageKept) || (depositKept !== undefined && !isSafeWholePence(depositKept)))
        throw Error("Return amounts must be safe whole pence.");
      if ([b.depositAmount ?? 0, b.depositHoldAmount ?? 0].some(amount => !isSafeWholePence(amount) || amount < 0))
        throw Error("The recorded security amount needs review before settlement.");
      const damageLimit = isSavedCardRental(b) ? savedCardRentalValue(b) : (b.depositAmount ?? 0) + (b.depositHoldAmount ?? 0);
      if (!Number.isFinite(damageKept) || damageKept < 0 || !isSafeWholePence(damageLimit) || damageLimit < 0 || damageKept > damageLimit)
        throw Error("The damage assessment amount exceeds the retained equipment value or agreed security.");
      if (depositKept !== undefined && (!Number.isFinite(depositKept) || depositKept < 0 || depositKept > Math.min(b.depositAmount ?? 0, damageKept)))
        throw Error("The deposit amount kept cannot exceed the deposit or damage assessment.");
    }
    if (!saved && expectedSnapshot && returnControlsSnapshot(rentalControlsSnapshot(b, refundJobs), currentCustody) !== expectedSnapshot)
      throw new ConvexError({ code: "RETURN_REVIEW_STALE", message: "The rental changed after review. Refresh and review the return again." });
    if (chargeLate && !saved && hasAmbiguousBookingLateRate(pricing, actualReturnedAt))
      throw new Error("The late rate needs reconciliation before a claim. You can still record a return without a late claim.");
    const ownerClaimRequired = damageKept > 0 || (depositKept ?? 0) > 0 || chargeLate;
    const validOwnerClaimReceipt = (at: unknown): at is number => typeof at === "number" && Number.isSafeInteger(at) && at > 0;
    if (ownerClaimAuthorizedAt !== undefined && !validOwnerClaimReceipt(ownerClaimAuthorizedAt))
      throw Error("The owner-claim authorization receipt is invalid.");
    if (!saved && !inspection) throw Error("Inspect every individual item before settling this rental.");
    const inspected = inspection ? normalizeReturnInspection(await returnInspectionSchedule(ctx, b), inspection, damageKept) : undefined;
    if (inspected || b.returnDecision?.inspection || !b.returnDecision) assertDamageClaimItem(inspected ?? b.returnDecision?.inspection, claimItemKey, damageKept, !b.returnDecision && isSavedCardRental(b));
    if (saved) {
      const savedHoldRefunds=saved.capturedHoldRefunds;
      const proposedHoldRefunds=capturedHoldRefunds??[];
      if(savedHoldRefunds&&JSON.stringify(savedHoldRefunds)!==JSON.stringify(proposedHoldRefunds))throw Error("The captured-hold refund decision is already frozen with different amounts.");
      if(saved.capturedHoldDamagePence!==undefined&&saved.capturedHoldDamagePence!==(capturedHoldDamagePence??0))throw Error("The captured-hold damage allocation changed after the return decision was saved.");
      const resumed = { ...saved };
      if (savedHoldRefunds === undefined && capturedHoldRefunds !== undefined) resumed.capturedHoldRefunds = capturedHoldRefunds;
      if (saved.capturedHoldDamagePence === undefined && capturedHoldDamagePence !== undefined) resumed.capturedHoldDamagePence = capturedHoldDamagePence;
      const savedEvidence=[...(saved.claimEvidenceIds??[])].map(String).sort(),newEvidence=[...(claimEvidenceIds??[])].map(String).sort();
      const sameFrozenCore=saved.actualReturnedAt===actualReturnedAt&&JSON.stringify(saved.returnTimeEstimate??null)===JSON.stringify(returnTimeEstimate??null)&&saved.damageKept===damageKept&&saved.depositKept===depositKept&&(!saved.expectedSnapshot||saved.expectedSnapshot===expectedSnapshot)&&
        (saved.damageNote??"")===(damageNote??"")&&saved.claimBasis===claimBasis&&saved.chargeLate===chargeLate&&
        (saved.lateWaiverReason??"")===(lateWaiverReason??"")&&(saved.lateClaimReason??"")===(lateClaimReason??"")&&(saved.sendReviewRequest??true)===(sendReviewRequest??true)&&sameReturnInspection(saved.inspection,inspected);
      const sameFrozenDecision=sameFrozenCore&&saved.claimItemKey===claimItemKey;
      const mayAttachLateEvidence=sameFrozenDecision&&saved.chargeLate&&saved.damageKept===0&&(saved.depositKept??0)===0&&!savedEvidence.length&&newEvidence.length>0&&validOwnerClaimReceipt(saved.ownerClaimAuthorizedAt);
      const capturedSavedCardClaim = isSavedCardRental(b) && (resumed.capturedHoldDamagePence ?? 0) > 0;
      const holdDamageClaim = capturedSavedCardClaim || !hasCashDepositPolicy(b.securityPolicyVersion) && !isSavedCardRental(b) && (b.depositHoldAmount ?? 0) > 0 && saved.damageKept > 0;
      const mayAttachHoldDamageEvidence=sameFrozenCore&&holdDamageClaim&&
        (!!(!savedEvidence.length&&newEvidence.length>0)||!!(savedEvidence.length>0&&!saved.claimItemKey&&JSON.stringify(savedEvidence)===JSON.stringify(newEvidence)))&&!!claimItemKey&&(!saved.claimItemKey||saved.claimItemKey===claimItemKey)&&
        !!saved.inspection?.some((item:any)=>item.key===claimItemKey&&item.condition!=="good")&&validOwnerClaimReceipt(saved.ownerClaimAuthorizedAt);
      if ((!sameFrozenDecision&&!mayAttachHoldDamageEvidence) || JSON.stringify(savedEvidence)!==JSON.stringify(newEvidence)&&!mayAttachLateEvidence&&!mayAttachHoldDamageEvidence)
        throw new Error("A return settlement is already in progress with different amounts. Resume the saved decision or contact support before changing it.");
      if (mayAttachLateEvidence || mayAttachHoldDamageEvidence) resumed.claimEvidenceIds = claimEvidenceIds;
      if (mayAttachHoldDamageEvidence) resumed.claimItemKey = claimItemKey;
      if (ownerClaimRequired) {
        if (validOwnerClaimReceipt(saved.ownerClaimAuthorizedAt)) {
          if (ownerClaimAuthorizedAt !== undefined && ownerClaimAuthorizedAt !== saved.ownerClaimAuthorizedAt)
            throw Error("The saved owner-claim authorization receipt cannot be changed.");
        } else if (saved.ownerClaimAuthorizedAt === undefined && validOwnerClaimReceipt(ownerClaimAuthorizedAt)) {
          // A legacy in-progress decision may acquire its receipt only after
          // markReturned has revalidated the owner token and the exact frozen terms.
          resumed.ownerClaimAuthorizedAt = ownerClaimAuthorizedAt;
        } else {
          throw Error("The saved money claim has no valid owner-authorization receipt.");
        }
      } else if (saved.ownerClaimAuthorizedAt !== undefined || ownerClaimAuthorizedAt !== undefined) {
        throw Error("A clean return cannot carry an owner-claim authorization receipt.");
      }
      if (holdDamageClaim) {
        const item = (resumed.inspection ?? inspected ?? []).find((entry: any) => entry.key === resumed.claimItemKey && entry.condition !== "good");
        const evidenceIds = resumed.claimEvidenceIds;
        if (!item || !evidenceIds?.length || !validOwnerClaimReceipt(resumed.ownerClaimAuthorizedAt)) throw Error("The saved card-hold claim needs its item, evidence and owner authorization before it can resume.");
        const account = b.accountId ? await ctx.db.get(b.accountId) : await accountForRental(ctx, b);
        const caseRecord = await ensureReturnDamageCase(ctx, { bookingId, accountId: account?._id, item, actualReturnedAt: saved.actualReturnedAt, damageKept: saved.damageKept, damageNote: saved.damageNote, claimBasis: saved.claimBasis, claimEvidenceIds: evidenceIds, claimCaseId: saved.claimCaseId });
        resumed.claimCaseId = caseRecord._id;
        if (capturedSavedCardClaim) await validatedReturnClaimEvidence(ctx, { ...b, returnDecision: resumed });
      }
      if (JSON.stringify(resumed) !== JSON.stringify(saved)) await ctx.db.patch(bookingId, { returnDecision: resumed });
      if (resumed.claimCaseId !== saved.claimCaseId) await queueRmv2Sync(ctx, bookingId);
      return;
    }
    if (ownerClaimRequired && !validOwnerClaimReceipt(ownerClaimAuthorizedAt))
      throw Error("An owner-claim authorization receipt is required before freezing a money claim.");
    if (!ownerClaimRequired && ownerClaimAuthorizedAt !== undefined)
      throw Error("A clean return cannot carry an owner-claim authorization receipt.");
    const capturedSavedCardClaim = isSavedCardRental(b) && (capturedHoldDamagePence ?? 0) > 0;
    const holdDamageClaim = capturedSavedCardClaim || !hasCashDepositPolicy(b.securityPolicyVersion) && !isSavedCardRental(b) && (b.depositHoldAmount ?? 0) > 0 && damageKept > 0;
    const selectedHoldDamageItem = holdDamageClaim ? inspected?.find((item: any) => item.key === claimItemKey && item.condition !== "good") : undefined;
    if (holdDamageClaim && (!selectedHoldDamageItem || !claimEvidenceIds?.length)) throw Error("A card-hold damage claim needs an inspected item and attached evidence before settlement.");
    const legacyRefundTracked = !hasCashDepositPolicy(b.securityPolicyVersion) && !isSavedCardRental(b) && b.depositAmount > 0;
    await ctx.db.patch(bookingId, { returnDecision: { actualReturnedAt, returnTimeEstimate, lateClaimCustody, damageKept, depositKept, claimBasis, expectedSnapshot, damageNote, claimItemKey, claimEvidenceIds, chargeLate, lateWaiverReason, lateClaimReason, sendReviewRequest: sendReviewRequest ?? true, lateClaimPolicyVersion: "owner-claim-v1", ...(ownerClaimAuthorizedAt !== undefined ? { ownerClaimAuthorizedAt } : {}), ...(capturedHoldDamagePence!==undefined?{capturedHoldDamagePence}:{}), ...(capturedHoldRefunds!==undefined?{capturedHoldRefunds}:{}), ...(legacyRefundTracked ? { legacyRefundTracked: true } : {}), inspection: inspected as any, startedAt: Date.now() }, ...(sendReviewRequest === false ? { reviewFollowUpStatus: "suppressed", reviewFollowUpReason: "admin_disabled" } : {}) });
    const savedCardReturn=isSavedCardRental(b)&&(!ownerClaimRequired||validOwnerClaimReceipt(ownerClaimAuthorizedAt??b.returnDecision?.ownerClaimAuthorizedAt));
    const securityDecision = { damageKept, depositKept, chargeLate };
    if(hasCashDepositPolicy(b.securityPolicyVersion)&&b.depositAmount>0 || legacyRefundTracked || hasUnclaimedReturnHold(b, securityDecision) || (capturedHoldRefunds?.length??0)>0 || savedCardReturn || isZeroSecurityCleanReturn(b, securityDecision))await ctx.scheduler.runAfter(120000,internal.checkout.recoverDepositReturn,{bookingId,attempt:0});
    const accountId = b.accountId ?? (await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", (b.guestEmail ?? "").trim().toLowerCase())).first())?._id;
    let openedCase = false;
    for (const item of inspected ?? []) {
      const isClaimItem = holdDamageClaim && item.key === claimItemKey;
      if (isClaimItem) {
        const caseRecord = await ensureReturnDamageCase(ctx, { bookingId, accountId, item, actualReturnedAt, damageKept, damageNote, claimBasis, claimEvidenceIds });
        const current = await ctx.db.get(bookingId);
        if (current?.returnDecision) {
          const decision = { ...current.returnDecision, claimCaseId: caseRecord._id };
          if (capturedSavedCardClaim) await validatedReturnClaimEvidence(ctx, { ...current, returnDecision: decision });
          await ctx.db.patch(bookingId, { returnDecision: decision });
        }
        openedCase = true;
      } else if (item.openCase) {
        const openedAt = Date.now();
        const caseId = await ctx.db.insert("rental_damage_cases", { bookingId, accountId, itemKey: item.key, title: item.title, inventoryUnitId: item.inventoryUnitId as any, details: item.details, status: "open", openedAt });
        await bumpVerificationRetentionRevision(ctx, bookingId);
        await archiveCaseConversation(ctx, { _id: caseId, bookingId, accountId, openedAt });
        openedCase = true;
      }
    }
    if (openedCase) await queueRmv2Sync(ctx, bookingId);
  },
});

export const markDamageNoticeSent = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (b?.returnDecision && !b.damageNoticeSentAt)
      await ctx.db.patch(bookingId, { damageNoticeSentAt: Date.now() });
  },
});

export const holdContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    return {
      status: b.status,
      amount: b.depositHoldAmount ?? 0,
      intentId: b.stripeDepositIntentId ?? null,
      holdStatus: b.depositHoldStatus ?? null,
      securityHoldPolicyVersion: b.securityHoldPolicyVersion,
    };
  },
});

export const securityHoldWebhookContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    return {
      status: b.status,
      amount: b.depositHoldAmount ?? 0,
      intentId: b.stripeDepositIntentId ?? null,
      holdStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion: b.securityPolicyVersion ?? null,
      checkoutSessionId: b.stripeCheckoutSessionId ?? null,
      checkoutPaymentIntentId: b.stripePaymentIntentId ?? null,
      cancellationPending: !!b.cancellationDecision,
      returnPending: !!b.returnDecision,
    };
  },
});

export const reconcileSecurityHoldWebhook = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    intentId: v.string(),
    expectedAmountPence: v.number(),
    status: v.union(v.literal("held"), v.literal("requires_action"), v.literal("failed"), v.literal("released"), v.literal("captured")),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const b = await ctx.db.get(args.bookingId);
    if (!b || !["pending_verification", "confirmed", "active"].includes(b.status) ||
      b.cancellationDecision || b.returnDecision || b.securityPolicyVersion !== CARD_HOLD_SECURITY_POLICY_VERSION ||
      b.stripeDepositIntentId !== args.intentId || !Number.isSafeInteger(args.expectedAmountPence) ||
      args.expectedAmountPence !== Math.round((b.depositHoldAmount ?? 0) * 100)) return false;
    if (b.depositHoldStatus === "captured" && args.status !== "captured") return false;
    if (args.status === "held" && (!Number.isFinite(args.expiresAt) || args.expiresAt! <= Date.now())) return false;
    if (b.depositHoldStatus === args.status && b.depositHoldExpiresAt === args.expiresAt) return true;
    await ctx.db.patch(b._id, { depositHoldStatus: args.status, depositHoldExpiresAt: args.expiresAt });
    await queueRmv2Sync(ctx, b._id);
    return true;
  },
});

export const setHold = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    intentId: v.optional(v.string()),
    status: v.string(),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, { bookingId, intentId, status, expiresAt }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || !b.depositHoldAmount) return;
    if (b.stripeDepositIntentId && intentId && b.stripeDepositIntentId !== intentId)
      throw new Error("A different hold is already linked to this booking");
    await ctx.db.patch(bookingId, {
      stripeDepositIntentId: intentId ?? b.stripeDepositIntentId,
      depositHoldStatus: status,
      depositHoldExpiresAt: expiresAt,
    });
    if (status !== b.depositHoldStatus || expiresAt !== b.depositHoldExpiresAt || (intentId && intentId !== b.stripeDepositIntentId)) await queueRmv2Sync(ctx, bookingId);
    if (status === "held" && b.depositHoldStatus !== "held" && b.verificationProvider === "didit" && b.idVerifyStatus === "required")
      await ctx.scheduler.runAfter(0, internal.didit.reuseVerification, { bookingId });
  },
});

export const renewalCandidates = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const confirmed = await ctx.db.query("bookings").withIndex("by_status", (q) => q.eq("status", "confirmed")).order("desc").take(1000);
    const active = await ctx.db.query("bookings").withIndex("by_status", (q) => q.eq("status", "active")).order("desc").take(1000);
    return [...confirmed, ...active]
      .filter((b) => (b.depositHoldPreviousIntentIds?.length ?? 0) > 0 ||
        (b.depositHoldAmount && b.depositHoldStatus === "held" && b.stripeDepositIntentId &&
        (b.depositHoldExpiresAt ?? 0) <= now + 24 * 3600000 &&
        Math.max(...b.lineItems.map((li) => li.end)) >= now - 30 * 86400000))
      .map((b) => b._id);
  },
});

export const renewalContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    return {
      status: b.status, guestEmail: b.guestEmail ?? null,
      accountId: b.accountId,
      cancellationPending: !!b.cancellationDecision, returnPending: !!b.returnDecision,
      amount: b.depositHoldAmount ?? 0, oldIntentId: b.stripeDepositIntentId ?? null,
      depositHoldStatus: b.depositHoldStatus ?? null,
      expiresAt: b.depositHoldExpiresAt ?? null,
      renewalIntentId: b.depositHoldRenewalIntentId ?? null,
      renewalStatus: b.depositHoldRenewalStatus ?? null,
      renewalAt: b.depositHoldRenewalAt ?? null,
      previousIntentIds: b.depositHoldPreviousIntentIds ?? [],
      securityHoldPolicyVersion: b.securityHoldPolicyVersion ?? null,
      pickupAt: b.securityHoldPickupAt ?? null,
      pickupRenewedForAt: b.securityHoldPickupRenewedForAt ?? null,
    };
  },
});

/** Provider reconciliation cannot update a superseded or settled hold. */
export const reconcileRenewedHold = internalMutation({
  args: { bookingId: v.id("bookings"), intentId: v.string(), status: v.string(), expiresAt: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const b = await ctx.db.get(a.bookingId);
    if (!b || !["confirmed", "active"].includes(b.status) || b.cancellationDecision || b.returnDecision ||
      b.stripeDepositIntentId !== a.intentId || ["captured", "released"].includes(b.depositHoldStatus ?? "")) return false;
    if (!["held", "failed", "captured", "requires_action", "processing"].includes(a.status) ||
      (a.status === "held" && (!Number.isFinite(a.expiresAt) || a.expiresAt! <= Date.now()))) return false;
    if (b.depositHoldStatus === a.status && b.depositHoldExpiresAt === a.expiresAt) return true;
    await ctx.db.patch(b._id, { depositHoldStatus: a.status, depositHoldExpiresAt: a.expiresAt });
    await queueRmv2Sync(ctx, b._id);
    return true;
  },
});

export const claimRenewal = internalMutation({
  args: { bookingId: v.id("bookings"), force: v.optional(v.boolean()), pickupAt: v.optional(v.number()) },
  handler: async (ctx, { bookingId, force, pickupAt }) => {
    const b = await ctx.db.get(bookingId);
    const now = Date.now();
    const pickupRenewal = force === true && Number.isFinite(pickupAt) &&
      !!b && isCheckoutHoldPolicy(b) &&
      b.securityHoldPickupAt === pickupAt &&
      b.securityHoldPickupRenewedForAt !== pickupAt &&
      now >= pickupAt! - PICKUP_HOLD_RENEWAL_LEAD_MS && now < pickupAt!;
    if (!b || b.activeAdditionId || b.cancellationDecision || b.returnDecision || !["confirmed", "active"].includes(b.status) || !b.depositHoldAmount || b.depositHoldStatus !== "held" || !b.stripeDepositIntentId ||
      (!pickupRenewal && (b.depositHoldExpiresAt ?? 0) > now + 24 * 3600000) ||
      (force === true && !pickupRenewal) ||
      ["requires_action", "failed"].includes(b.depositHoldRenewalStatus ?? "") ||
      (b.depositHoldRenewalStatus === "starting" && (b.depositHoldRenewalAt ?? now) > now - 15 * 60000)) return false;
    await ctx.db.patch(bookingId, { depositHoldRenewalStatus: "starting", depositHoldRenewalAt: now });
    return true;
  },
});

export const setRenewalResult = internalMutation({
  args: { bookingId: v.id("bookings"), oldIntentId: v.string(), status: v.string(), intentId: v.optional(v.string()) },
  handler: async (ctx, { bookingId, oldIntentId, status, intentId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.stripeDepositIntentId !== oldIntentId) return;
    await ctx.db.patch(bookingId, { depositHoldRenewalStatus: status, depositHoldRenewalIntentId: intentId, depositHoldRenewalAt: Date.now() });
  },
});

export const replaceHold = internalMutation({
  args: { bookingId: v.id("bookings"), oldIntentId: v.string(), newIntentId: v.string(), expiresAt: v.number(), pickupAt: v.optional(v.number()) },
  handler: async (ctx, { bookingId, oldIntentId, newIntentId, expiresAt, pickupAt }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.cancellationDecision || b.returnDecision || b.stripeDepositIntentId !== oldIntentId || !["confirmed", "active"].includes(b.status) ||
      ["captured", "released"].includes(b.depositHoldStatus ?? "") || !Number.isFinite(expiresAt) || expiresAt <= Date.now() ||
      (pickupAt !== undefined && (!isCheckoutHoldPolicy(b) || b.securityHoldPickupAt !== pickupAt || b.securityHoldPickupRenewedForAt === pickupAt))) return false;
    await ctx.db.patch(bookingId, {
      stripeDepositIntentId: newIntentId,
      depositHoldStatus: "held",
      depositHoldExpiresAt: expiresAt,
      depositHoldRenewalIntentId: undefined,
      depositHoldRenewalStatus: "renewed",
      depositHoldRenewalAt: Date.now(),
      depositHoldPreviousIntentIds: [...(b.depositHoldPreviousIntentIds ?? []), oldIntentId],
      ...(pickupAt !== undefined ? { securityHoldPickupRenewedForAt: pickupAt } : {}),
    });
    // The renewed authorisation can restore collection readiness. Commit its
    // manager revision in this transaction before releasing the previous hold.
    await queueRmv2Sync(ctx, bookingId);
    return true;
  },
});

export const clearPreviousHold = internalMutation({
  args: { bookingId: v.id("bookings"), intentId: v.string() },
  handler: async (ctx, { bookingId, intentId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return;
    await ctx.db.patch(bookingId, {
      depositHoldPreviousIntentIds: (b.depositHoldPreviousIntentIds ?? []).filter((id) => id !== intentId),
    });
  },
});

function paidDiditConfirmationBlocked(booking: Doc<"bookings">) {
  return noHandoverClosureBlocksRentalTransition(booking) || hasBlockingRentalOperation(booking) ||
    booking.verificationConfirmationIssue === "rental_window_expired" ||
    bookingVerificationProvenance(booking) !== "didit";
}

export const markVerificationConfirmationFailure = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || !["pending_payment", "pending_verification"].includes(booking.status) || booking.verificationProvider !== "didit" || paidDiditConfirmationBlocked(booking) ||
        !hasValidPaidCheckoutTimestamp(booking)) return false;
    if (booking.verificationConfirmationIssue === "renter_exposure_review") return false;
    const issue = booking.verificationConfirmationIssue ?? "provider_confirmation_failed";
    await ctx.db.patch(bookingId, {
      verificationConfirmationIssue: issue,
      ...(issue === "provider_confirmation_failed" ? { verificationConfirmationRetryAvailableAt: Date.now() } : {}),
    });
    const account = await accountForRental(ctx, booking);
    await queueOwnerNotification(ctx, {
      eventKey: `paid-confirmation-failed:${bookingId}`,
      kind: "verification_failure",
      ...(account ? { accountId: account._id } : {}),
      bookingId,
      title: issue === "inventory_unavailable" || issue === "manager_capacity_conflict" ? "Paid booking availability needs attention" : "Paid booking confirmation needs attention",
      body: issue === "inventory_unavailable" || issue === "manager_capacity_conflict"
        ? "Payment is recorded and Didit approved verification, but stock needs review before confirmation. Open this rental; it remains unconfirmed."
        : "Payment is recorded and Didit approved verification, but automatic booking confirmation could not finish. Open this rental; it remains unconfirmed.",
    });
    return true;
  },
});

export const retryPaidDiditConfirmation = internalMutation({
  args: {
    bookingId: v.id("bookings"), sessionId: v.string(), email: v.string(),
    eventId: v.union(v.string(), v.null()), eventAt: v.union(v.number(), v.null()),
    manualDecisionAt: v.union(v.number(), v.null()), lateEventId: v.union(v.string(), v.null()),
    lateEventAt: v.union(v.number(), v.null()), stateSnapshot: v.string(),
    ownerAccountId: v.union(v.id("accounts"), v.null()),
  },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || !matchesDiditFailureSnapshot(booking, args)) return "stale" as const;
    const account = await accountForRental(ctx, booking);
    if ((account?._id ?? null) !== args.ownerAccountId ||
        !await diditSessionOwnerAllowed(ctx, booking, booking.accountId ? await ctx.db.get(booking.accountId) : null)) {
      return "stale" as const;
    }
    if (booking.status !== "pending_verification" || paidDiditConfirmationBlocked(booking) ||
        !hasValidPaidCheckoutTimestamp(booking) || !booking.stripeCheckoutSessionId) return "unavailable" as const;
    await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: args.bookingId });
    return "queued" as const;
  },
});

export const adminRecheckInsuranceCapacity = fencedMutation({
  args: { token: v.string(), bookingId: v.id("bookings"), expectedAccountId: v.optional(v.id("accounts")), expectedPaidAt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, expectedAccountId, expectedPaidAt }) => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") await assertAdminScopeSession(ctx, token, "verification:write");
    else await assertAdmin(ctx, token, "bookings.adminRecheckInsuranceCapacity", { entityId: String(bookingId) });
    const booking = await ctx.db.get(bookingId);
    if ((expectedAccountId !== undefined || expectedPaidAt !== undefined) &&
        (!booking || !expectedAccountId || expectedPaidAt === undefined || booking.checkoutPaidAt !== expectedPaidAt ||
         !await rentalOwnedByAccount(ctx, booking, await ctx.db.get(expectedAccountId)))) return { status: "unavailable" as const };
    if (!booking || booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        booking.verificationConfirmationIssue !== "renter_exposure_review" || !bookingVerificationProvenance(booking) ||
        !hasValidPaidCheckoutTimestamp(booking) || !booking.stripeCheckoutSessionId || booking.cancellationDecision ||
        booking.returnDecision) return { status: "unavailable" as const };
    const issue = await paidBookingExposureIssue(ctx, booking);
    if (issue) return { status: issue.status };
    await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId });
    return { status: "queued" as const };
  },
});

const PAID_DIDIT_CONFIRMATION_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

/** Resume the ordinary paid-checkout pipeline after its automatic retries
 * exhausted. This never approves verification or confirms a rental directly. */
export const adminRetryPaidDiditConfirmation = fencedMutation({
  args: { token: v.string(), bookingId: v.id("bookings"), expectedAccountId: v.optional(v.id("accounts")), expectedRetryAt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, expectedAccountId, expectedRetryAt }) => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") await assertAdminScopeSession(ctx, token, "verification:write");
    else await assertAdmin(ctx, token, "bookings.adminRetryPaidDiditConfirmation", { entityId: String(bookingId) });
    const booking = await ctx.db.get(bookingId);
    if ((expectedAccountId !== undefined || expectedRetryAt !== undefined) &&
        (!booking || !expectedAccountId || expectedRetryAt === undefined ||
         booking.verificationConfirmationRetryAvailableAt !== expectedRetryAt ||
         !await rentalOwnedByAccount(ctx, booking, await ctx.db.get(expectedAccountId)))) return { status: "unavailable" as const };
    if (!booking || booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        booking.idVerifyStatus !== "verified" || booking.verificationConfirmationIssue !== "provider_confirmation_failed" ||
        !Number.isSafeInteger(booking.verificationConfirmationRetryAvailableAt) ||
        paidDiditConfirmationBlocked(booking) || checkoutLocalStockNeedsReview(booking) ||
        !hasValidPaidCheckoutTimestamp(booking) || !booking.stripeCheckoutSessionId) return { status: "unavailable" as const };

    const now = Date.now();
    const previousRetryAt = booking.verificationConfirmationRetryRequestedAt;
    if (Number.isSafeInteger(previousRetryAt) && previousRetryAt! > now - PAID_DIDIT_CONFIRMATION_RETRY_COOLDOWN_MS && previousRetryAt! <= now)
      return { status: "already_queued" as const };

    await ctx.db.patch(bookingId, { verificationConfirmationRetryRequestedAt: now });
    await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId });
    return { status: "queued" as const };
  },
});

/** Mark a booking returned + flip its reservations to returned (frees the inventory ledger). */
export const markReturnedStatus = fencedInternalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return;
    assertDateStockTransferResolved(b);
    if (b.activeAdditionId || b.activeDeliveryQuoteId || b.activePriceAdjustmentId)
      throw Error("Finish or withdraw the open rental change before returning this rental");
    if (b.cancellationDecision)
      throw Error("Cancellation settlement is in progress; resume it first.");
    const expiredProposal = await expireUnacceptedItemSwap(ctx, b);
    const current = expiredProposal ? await ctx.db.get(bookingId) : b;
    if (!current) throw Error("Booking not found");
    if (current.activeExtensionId) throw Error("Finish or withdraw the open extension before returning this rental.");
    await assertSwapStockReconciled(ctx, bookingId);
    await assertActiveItemSwapReady(ctx, current);
    await assertReturnRefundsResolved(ctx, bookingId);
    const res = await assertReturnInventoryResolved(ctx, bookingId);
    assertKnownReturnListingsCovered(current, res);
    const extensionRequests = await ctx.db.query("booking_change_requests")
      .withIndex("by_booking", (q) => q.eq("bookingId", bookingId)).collect();
    const pendingExtensions = extensionRequests.filter((request) => request.type === "extend" && request.status === "pending");
    for (const request of pendingExtensions) {
      const reservation=await reservationForOperation(ctx,"extension",String(request._id));
      if(reservation){await assertRentalCreditReservationOwner(ctx,reservation);await releaseRentalCredit(ctx,"extension",String(request._id));}
      else if(request.creditReservationId||request.useAccountCredit||(request.creditAppliedPence??0)!==0)throw Error("The rental account-credit reservation is missing. Review before returning it.");
      await ctx.db.patch(request._id, { status: "expired", resolvedAt: Date.now() });
    }
    if (pendingExtensions.length) {
      const account = await accountForRental(ctx, current);
      if (account) await postRentalMessage(ctx, {
        accountId: account._id,
        bookingId,
        sender: "system",
        text: "The extension request closed when the rental was marked returned before approval. The original rental dates and charges remain unchanged.",
      });
    }
    // These guards require the applied swap's RMV2 acknowledgement and a
    // risk-free receipt. Retire that completed fence with the return so its
    // immutable adjustment document can finish delivery afterward.
    const settledSwapId = current.activeItemSwapId;
    if (settledSwapId) {
      const swap = await ctx.db.get(settledSwapId);
      const stockReceipt = await ctx.db
        .query("swap_stock_applied_receipts")
        .withIndex("by_swap", (q) => q.eq("swapId", settledSwapId))
        .unique();
      if (
        !swap ||
        swap.bookingId !== current._id ||
        swap.status !== "applied" ||
        !stockReceipt ||
        stockReceipt.bookingId !== current._id ||
        stockReceipt.deliveryState !== "acknowledged" ||
        stockReceipt.stockRisk === true
      ) {
        throw Error("The equipment change still needs Rental Manager settlement before this rental can close.");
      }
    }
    if (expiredProposal) {
      const account = await accountForRental(ctx, b);
      if (account) await postRentalMessage(ctx, {
        accountId: account._id,
        bookingId,
        sender: "system",
        text: "The pending equipment-change offer closed when the rental was returned. Your original confirmed items and price remain unchanged.",
      });
    }
    const rentalClosedAt = current.returnedAt ?? current.actualReturnedAt ?? current.returnDecision?.actualReturnedAt ?? Date.now();
    const updatedReturn = current.status !== "returned" || !!settledSwapId || current.returnedAt == null;
    if (updatedReturn) {
      await ctx.db.patch(bookingId, {
        ...(current.status !== "returned" ? { status: "returned" } : {}),
        returnedAt: current.returnedAt ?? rentalClosedAt,
        ...(settledSwapId ? { activeItemSwapId: undefined } : {}),
      });
    }
    const closedBooking = { ...current, status: "returned", returnedAt: current.returnedAt ?? rentalClosedAt };
    const trialCompletionAt = cleanRentalCompletionAt(closedBooking, false);
    if (trialCompletionAt !== undefined) {
      const rentalAccount = await accountForRental(ctx, current);
      if (rentalAccount) {
        await ctx.db.patch(rentalAccount._id, {
          firstCleanRentalCompletedAt: rentalAccount.firstCleanRentalCompletedAt ?? trialCompletionAt,
          ...(rentalAccount.membershipStatus === "trialing"
            ? { membershipTrialFirstRentalCompletedAt: rentalAccount.membershipTrialFirstRentalCompletedAt ?? trialCompletionAt }
            : {}),
          ...(rentalAccount.membershipPerksPendingBookingId === bookingId ? { membershipPerksPendingBookingId: undefined } : {}),
        });
      }
    }
    if (current.status !== "returned" && current.verificationProvider === "didit" && current.diditSessionId)
      await ctx.scheduler.runAfter(0, internal.didit.reconcileReturnedBooking, { bookingId });
    if (current.status !== "returned") await bumpVerificationRetentionRevision(ctx,current);
    const stockToReturn = res.filter((row: Doc<"reservations">) => row.status === "confirmed" || row.status === "active");
    for (const row of stockToReturn) await ctx.db.patch(row._id, { status: "returned" });
    // The existing terminal revision may still have a live Manager lease.
    // A replay of financial settlement must not replace its stock-release identity.
    if (updatedReturn || stockToReturn.length || !current.rmv2SyncStatus || !current.rmv2Revision)
      await queueRmv2Sync(ctx, bookingId);
  },
});

/** Record that the deposit was released (depositKept = amount retained for damage). */
export const markDepositReleased = internalMutation({
  args: { bookingId: v.id("bookings"), kept: v.number(), refunded: v.number(), capturedFromHold: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, { bookingId, kept, refunded, capturedFromHold, note }) => {
    const booking = await ctx.db.get(bookingId);
    await ctx.db.patch(bookingId, { depositRefunded: true, depositKept: kept, depositRefundAmount: refunded, depositHoldCapturedForDamage: capturedFromHold, depositDeductionNote: note, returnedAt: booking?.returnedAt ?? booking?.actualReturnedAt ?? booking?.returnDecision?.actualReturnedAt ?? Date.now() });
    if (booking) await bumpVerificationRetentionRevision(ctx,booking);
  },
});

const lateLine = v.object({ title: v.string(), days: v.number(), dailyRate: v.number(), amount: v.number() });

export const recordLateFee = internalMutation({
  args: { bookingId: v.id("bookings"), actualReturnedAt: v.number(), amount: v.number(), breakdown: v.array(lateLine), waivedAmount: v.optional(v.number()), waiverReason: v.optional(v.string()) },
  handler: async (ctx, { bookingId, actualReturnedAt, amount, breakdown, waivedAmount, waiverReason }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.returnStatement) return;
    if (b.actualReturnedAt && (b.status !== "returned" || b.actualReturnedAt !== actualReturnedAt ||
        b.returnDecision?.actualReturnedAt !== actualReturnedAt))
      throw Error("The recorded return time needs review before issuing a statement.");
    if (b.returnDecision?.lateClaimPolicyVersion === "owner-claim-v1") {
      const decision = b.returnDecision;
      if (decision.actualReturnedAt !== actualReturnedAt || waivedAmount !== undefined || waiverReason !== undefined ||
        (decision.chargeLate && (!Number.isSafeInteger(decision.ownerClaimAuthorizedAt) || decision.ownerClaimAuthorizedAt! <= 0)))
        throw Error("The late fee does not match the saved return decision.");
      const expected = decision.chargeLate ? lateFeeQuote(returnCustodyPricing(b, decision.lateClaimCustody).lineItems, b.returnTime ?? null, decision.actualReturnedAt) : { amount: 0, breakdown: [] };
      if (amount !== expected.amount || breakdown.length !== expected.breakdown.length || breakdown.some((line, index) => {
        const calculated = expected.breakdown[index];
        return line.title !== calculated.title || line.days !== calculated.days || line.dailyRate !== calculated.dailyRate || line.amount !== calculated.amount;
      }))
        throw Error("The late fee does not match the saved return decision.");
    }
    if (amount > 0 && b.returnDecision?.lateClaimPolicyVersion === "owner-claim-v1" &&
      (!b.returnDecision.chargeLate || (b.returnDecision.lateClaimReason ?? "").trim().length < 10))
      throw Error("A late amount needs an explicit claim and reason before it can be recorded.");
    const lateStatus = b.actualReturnedAt ? b.lateFeeStatus : undefined;
    await ctx.db.patch(bookingId, {
      actualReturnedAt,
      lateFeeAmount: amount,
      lateFeeWaivedAmount: waivedAmount,
      lateFeeWaiverReason: waiverReason,
      lateFeeClaimReason: amount > 0 ? b.returnDecision?.lateClaimReason : undefined,
      lateFeeBreakdown: breakdown,
      lateFeeStatus: lateStatus ?? (amount > 0 ? isSavedCardRental(b) ? "admin_review" : "notice_pending" : waivedAmount ? "waived" : "none"),
      ...(isSavedCardRental(b)&&amount===0&&!b.returnDecision?.damageKept&&b.returnDecision?.inspection?.length&&b.returnDecision.inspection.every(item=>item.condition==='good')?{savedCardStatus:"closed"}:{}),
    });
    const customer = b.customerId ? await ctx.db.get(b.customerId) : null;
    const refundJobs=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).collect();
    const issuedAt = Date.now();
    const statement = {
        number: `DBC-R-${String(bookingId).toUpperCase()}`, issuedAt, actualReturnedAt,
        ...(b.returnDecision?.returnTimeEstimate ? { returnTimeEstimate: b.returnDecision.returnTimeEstimate } : {}),
        agreedReturnTime: b.returnTime,
        supplierName: "DB Cinema Rentals",
        supplierAddress: undefined,
        customerName: b.guestName || b.agreementName || customer?.name || undefined,
        customerEmail: b.guestEmail ?? "",
        billingAddress: b.billingAddress ?? b.address,
        lineItems: rentalBillingLines(b),
        subtotal: b.subtotal, discount: b.discount ?? 0, deliveryFee: b.deliveryFee ?? 0, sameDayFee: b.sameDayFee ?? 0,
        creditApplied: b.creditApplied ?? 0, checkoutPaid: b.total, rentalRefunded:confirmedRentalRefundPence(refundJobs)/100,
        securityPaid: b.depositAmount, securityRefunded: b.depositRefundAmount ?? 0,
        ...(hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision?.legacyRefundTracked?depositRefundStatementFields(b):{}),
        holdStatus: b.depositHoldStatus,
        ...(b.depositHoldRefundAmount!==undefined?{holdRefundAmount:b.depositHoldRefundAmount}:{}),
        ...(b.depositHoldRefundState?{holdRefundState:b.depositHoldRefundState}:{}),
        ...(b.depositHoldAmount !== undefined ? { holdAmount: b.depositHoldAmount } : {}),
        damageTotal: isCardHoldSecurityPolicy(b.securityPolicyVersion) ? b.depositHoldCapturedForDamage ?? 0
          : isSavedCardRental(b) ? ((Math.round((b.depositKept ?? 0) * 100) + Math.round((b.depositHoldCapturedForDamage ?? 0) * 100)) / 100)
          : b.depositKept ?? 0,
        damageFromHold: b.depositHoldCapturedForDamage ?? 0,
        ...(isSavedCardRental(b)?{securityPolicyVersion:b.securityPolicyVersion,...(b.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?{}:{savedCardLimit:b.savedCardLimit}),damageAssessed:b.returnDecision?.damageKept??0}:isCardHoldSecurityPolicy(b.securityPolicyVersion)?{securityPolicyVersion:b.securityPolicyVersion,damageAssessed:b.returnDecision?.damageKept??0}:{}),
        damageNote: b.depositDeductionNote,
        inspection: b.returnDecision?.inspection,
        lateAssessed: amount, lateWaived: waivedAmount ?? 0, lateClaimReason: amount > 0 ? b.returnDecision?.lateClaimReason : undefined, lateBreakdown: breakdown,
      };
    const suppressed = suppressUncollectedReturnStatement(b, statement);
    await ctx.db.patch(bookingId, { returnStatement: statement, returnStatementEmailStatus: suppressed ? "suppressed" : "pending" });
    if (amount > 0 && !isSavedCardRental(b) && (!lateStatus || lateStatus === "notice_pending")) await ctx.scheduler.runAfter(0, internal.lateFees.sendNotice, { bookingId });
    await ctx.scheduler.runAfter(0, internal.referralPayments.attest, {bookingId});
    if (!suppressed) {
      await ctx.scheduler.runAfter(0, internal.invoice.returnSettlementEmail, { bookingId });
      const depositConfirmed = statement.depositRefundState === "succeeded" && (statement.securityRefundedConfirmed ?? 0) > 0;
      const holdRefundConfirmed = statement.holdRefundState === "succeeded" && (statement.holdRefundAmount ?? 0) > 0;
      if (depositConfirmed) {
        await announceSettledSecurityRefund(ctx, b, "deposit", Math.round(statement.securityRefundedConfirmed! * 100), false);
      }
      if (holdRefundConfirmed) {
        await announceSettledSecurityRefund(ctx, b, "captured_hold", Math.round(statement.holdRefundAmount! * 100), false);
      }
      if (!depositConfirmed && !holdRefundConfirmed && b.status === "returned") {
        const account = await accountForRental(ctx, b);
        if (account && account.blockedAt == null) {
          await postRentalMessage(ctx, { accountId: account._id, bookingId, sender: "system",
            text: "Your return statement is ready. You can download it in this rental chat.",
            meta: { kind: "return_statement_ready", issuedAt },
          });
        }
      }
    }
  },
});

export const lateFeeContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    return {
      status: b.status, guestEmail: b.guestEmail ?? null,
      securityPolicyVersion:b.securityPolicyVersion,
      lateFeeAmount: b.lateFeeAmount ?? 0, lateFeeStatus: b.lateFeeStatus ?? null,
      lateFeeBreakdown: b.lateFeeBreakdown ?? [], lateFeeNoticeAt: b.lateFeeNoticeAt ?? null,
      stripePaymentIntentId: b.stripePaymentIntentId ?? null,
      actualReturnedAt: b.actualReturnedAt ?? null,
      agreedReturnTime: b.returnTime ?? null,
      agreedReturns: b.lineItems.map(li => ({ title: li.title, end: li.end, time: li.returnTime === undefined ? b.returnTime ?? null : li.returnTime })),
      stripeDepositIntentId: b.stripeDepositIntentId ?? null,
      depositHoldAmount: b.depositHoldAmount ?? 0,
      depositKept: b.depositKept ?? 0,
      lateFeePaidFromHold: b.lateFeePaidFromHold ?? 0,
      lateFeePaidFromCard: b.lateFeePaidFromCard ?? 0,
      lateFeeIntentId: b.lateFeeIntentId ?? null,
    };
  },
});

/** A bank challenge can finish after the renter closes the page. Reconcile its
 * existing PaymentIntent only; never create a second charge. */
export const pendingLateAuthentications = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "returned"))
      .order("desc").take(1000);
    return rows.filter((b) => b.lateFeeIntentId &&
      ["requires_action", "processing"].includes(b.lateFeeStatus ?? ""))
      .map((b) => b._id);
  },
});

export const settleAuthenticatedLateCharge = internalMutation({
  args: {
    bookingId: v.id("bookings"), intentId: v.string(), status: v.string(),
    paidFromCard: v.number(), note: v.optional(v.string()),
  },
  handler: async (ctx, { bookingId, intentId, status, paidFromCard, note }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.status !== "returned" || b.lateFeeIntentId !== intentId ||
      !["requires_action", "processing"].includes(b.lateFeeStatus ?? "")) return false;
    if (!Number.isFinite(paidFromCard) || paidFromCard < 0 ||
      paidFromCard > Math.max(0, (b.lateFeeAmount ?? 0) - (b.lateFeePaidFromHold ?? 0)))
      throw new Error("Late charge settlement amount is invalid.");
    if (status === b.lateFeeStatus && paidFromCard === (b.lateFeePaidFromCard ?? 0)) return false;
    await ctx.db.patch(bookingId, {
      lateFeeStatus: status,
      lateFeePaidFromCard: paidFromCard,
      lateFeeNote: note?.slice(0, 400),
      lateFeeReceiptEmailStatus: "pending",
    });
    await ctx.scheduler.runAfter(0, internal.lateFees.sendCollectionResult, { bookingId });
    return true;
  },
});

export const claimLateNotice = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || !b.lateFeeAmount || !(
      ["notice_pending", "notice_failed"].includes(b.lateFeeStatus ?? "") ||
      (b.lateFeeStatus === "sending_notice" && (b.lateFeeNoticeAttemptAt ?? 0) < Date.now() - 15 * 60000)
    )) return false;
    await ctx.db.patch(bookingId, { lateFeeStatus: "sending_notice", lateFeeNoticeAttemptAt: Date.now() });
    return true;
  },
});

export const markLateNotice = internalMutation({
  args: { bookingId: v.id("bookings"), sent: v.boolean() },
  handler: async (ctx, { bookingId, sent }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.lateFeeStatus !== "sending_notice") return;
    await ctx.db.patch(bookingId, {
      lateFeeStatus: sent ? "notice_sent" : "notice_failed",
      lateFeeNoticeAt: sent ? Date.now() : undefined,
    });
  },
});

export const dueLateFees = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("bookings").withIndex("by_status", (q) => q.eq("status", "returned")).order("desc").take(1000);
    const now = Date.now();
    return rows.filter((b) =>
      b.lateFeeStatus === "notice_pending" || b.lateFeeStatus === "notice_failed" ||
      (b.lateFeeStatus === "sending_notice" && (b.lateFeeNoticeAttemptAt ?? 0) <= now - 15 * 60000) ||
      (b.lateFeeStatus === "notice_sent" && (b.lateFeeNoticeAt ?? now) <= now - 7 * 86400000) ||
      (b.lateFeeStatus === "charging" && (b.lateFeeChargingAt ?? now) <= now - 15 * 60000),
    ).map((b) => ({ bookingId: b._id, status: b.lateFeeStatus }));
  },
});

export const claimLateCharge = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return false;
    if (b.status !== "returned" || !["notice_sent", "charging"].includes(b.lateFeeStatus ?? "") ||
      !b.lateFeeAmount || !b.lateFeeNoticeAt || b.lateFeeNoticeAt > Date.now() - 7 * 86400000) return false;
    if (b.lateFeeStatus === "charging" && (b.lateFeeChargingAt ?? Date.now()) > Date.now() - 15 * 60000) return false;
    let needsRateReview = !Array.isArray(b.lineItems);
    if (b.actualReturnedAt && !needsRateReview) {
      try { needsRateReview = hasAmbiguousBookingLateRate(returnCustodyPricing(b, b.returnDecision?.lateClaimCustody), b.actualReturnedAt); }
      catch { needsRateReview = true; }
    }
    if (b.actualReturnedAt && needsRateReview) {
      await ctx.db.patch(bookingId, { lateFeeStatus: "admin_review", lateFeeNote: "Late rate needs reconciliation; inspect any existing bank attempt before further collection." });
      await queueOwnerNotification(ctx, { eventKey: `late-rate-review:${bookingId}`, kind: "checkout_failure", accountId: b.accountId, bookingId, title: "Late-fee rate needs review", body: "Check the quantity rate and any existing bank attempt before collecting." });
      return false;
    }
    if (b?.actualReturnedAt && Date.now() > b.actualReturnedAt + 30 * 86400000) {
      await ctx.db.patch(bookingId, { lateFeeStatus: "expired", lateFeeNote: "30-day collection window elapsed" });
      return false;
    }
    const decision = b.returnDecision;
    const reason = decision?.lateClaimReason?.trim() ?? "";
    let expectedLate: ReturnType<typeof lateFeeQuote> | undefined;
    if (decision?.lateClaimPolicyVersion === "owner-claim-v1" && decision.chargeLate === true && reason.length >= 10 &&
      typeof decision.ownerClaimAuthorizedAt === "number" && Number.isSafeInteger(decision.ownerClaimAuthorizedAt) && decision.ownerClaimAuthorizedAt > 0 &&
      decision.actualReturnedAt === b.actualReturnedAt && b.lateFeeClaimReason === reason) {
      try { expectedLate = lateFeeQuote(returnCustodyPricing(b, decision.lateClaimCustody).lineItems, b.returnTime ?? null, decision.actualReturnedAt); }
      catch { expectedLate = undefined; }
    }
    const matchesFrozenClaim = expectedLate !== undefined && Math.round(b.lateFeeAmount * 100) === Math.round(expectedLate.amount * 100) &&
      Array.isArray(b.lateFeeBreakdown) && b.lateFeeBreakdown.length === expectedLate.breakdown.length &&
      b.lateFeeBreakdown.every((line: any, index: number) => {
        const expected = expectedLate!.breakdown[index];
        return line.title === expected.title && line.days === expected.days && line.dailyRate === expected.dailyRate &&
          Math.round(line.amount * 100) === Math.round(expected.amount * 100);
      });
    if (!matchesFrozenClaim) {
      await ctx.db.patch(bookingId, {
        lateFeeStatus: "admin_review",
        lateFeeNote: "Automatic collection stopped because the saved owner-authorized claim or itemized calculation did not match.",
      });
      await queueOwnerNotification(ctx, {
        eventKey: `late-claim-review:${bookingId}`,
        kind: "checkout_failure",
        accountId: b.accountId,
        bookingId,
        title: "Late-fee claim needs review",
        body: "Automatic collection stopped because the saved owner claim or itemized calculation did not match this rental.",
      });
      return false;
    }
    await ctx.db.patch(bookingId, { lateFeeStatus: "charging", lateFeeChargingAt: Date.now() });
    return true;
  },
});

export const markLateCharge = internalMutation({
  args: { bookingId: v.id("bookings"), status: v.string(), intentId: v.optional(v.string()), note: v.optional(v.string()), paidFromHold: v.number(), paidFromCard: v.number() },
  handler: async (ctx, { bookingId, status, intentId, note, paidFromHold, paidFromCard }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.lateFeeStatus !== "charging") return;
    await ctx.db.patch(bookingId, {
      lateFeeStatus: status, lateFeeIntentId: intentId,
      lateFeeNote: note?.slice(0, 400),
      lateFeePaidFromHold: paidFromHold,
      lateFeePaidFromCard: paidFromCard,
      lateFeeReceiptEmailStatus: "pending",
    });
    await ctx.scheduler.runAfter(0, internal.lateFees.sendCollectionResult, { bookingId });
  },
});

export const claimLateFeeReceiptEmail = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || !["pending", "failed", "sending"].includes(b.lateFeeReceiptEmailStatus ?? "") ||
      (b.lateFeeReceiptEmailStatus === "sending" && (b.lateFeeReceiptEmailAttemptAt ?? 0) > Date.now() - 15 * 60000)) return false;
    await ctx.db.patch(bookingId, { lateFeeReceiptEmailStatus: "sending", lateFeeReceiptEmailAttemptAt: Date.now() });
    return true;
  },
});

export const markLateFeeReceiptEmail = internalMutation({
  args: { bookingId: v.id("bookings"), sent: v.boolean() },
  handler: async (ctx, { bookingId, sent }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.lateFeeReceiptEmailStatus !== "sending") return;
    await ctx.db.patch(bookingId, { lateFeeReceiptEmailStatus: sent ? "sent" : "failed", lateFeeReceiptEmailedAt: sent ? Date.now() : undefined });
  },
});

export const dueLateFeeReceiptEmails = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db.query("bookings").withIndex("by_status", (q) => q.eq("status", "returned")).order("desc").take(1000);
    return rows.filter((b) => b.lateFeeReceiptEmailStatus === "pending" || b.lateFeeReceiptEmailStatus === "failed" ||
      (b.lateFeeReceiptEmailStatus === "sending" && (b.lateFeeReceiptEmailAttemptAt ?? 0) <= now - 15 * 60000))
      .map((b) => b._id);
  },
});

export const adminPauseLateFee = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), reason: v.string() },
  handler: async (ctx, { token, bookingId, reason }) => {
    await assertAdmin(ctx, token, "bookings.adminPauseLateFee");
    if (reason.trim().length < 5) throw new Error("Record the dispute or waiver reason.");
    const b = await ctx.db.get(bookingId);
    if (!b || !["notice_pending", "notice_failed", "notice_sent"].includes(b.lateFeeStatus ?? ""))
      throw new Error("This late charge can no longer be paused.");
    await ctx.db.patch(bookingId, { lateFeeStatus: "paused", lateFeeNote: reason.trim().slice(0, 400) });
    await ctx.scheduler.runAfter(0, internal.checkout.releasePausedLateHold, { bookingId });
  },
});

export const remindersFeed = internalQuery({
  args: {},
  handler: async (ctx) => {
    const confirmed = await ctx.db
      .query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "confirmed"))
      .collect();
    const active = await ctx.db
      .query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .collect();
    const out = [];
    for (const b of [...confirmed, ...active]) {
      if (!b.lineItems?.length || b.status === "confirmed" && b.idVerifyStatus !== "verified") continue;
      if (b.checkoutLocalStockStatus === "capacity_conflict" || b.checkoutLocalStockStatus === "unknown") continue;
      const acct = await accountForRental(ctx, b);
      const recipient = acct?.email ?? (b.accountId ? null : b.guestEmail);
      if (!recipient) continue;
      out.push({
        _id: b._id,
        start: Math.min(...b.lineItems.map((li) => li.start)),
        end: Math.max(...b.lineItems.map((li) => li.end)),
        pickupDays: [...new Set(b.lineItems.map((li) => new Date(li.start).toISOString().slice(0,10)))],
        returnDays: [...new Set(b.lineItems.map((li) => new Date(li.end).toISOString().slice(0,10)))],
        guestEmail: recipient,
        accountId: acct?._id ?? null,
        fulfilment: b.fulfilment,
        pickupTime: b.pickupTime ?? null,
        returnTime: b.returnTime ?? null,
        remindedPickup: b.remindedPickup ?? false,
        remindedReturn: b.remindedReturn ?? false,
        remindedReview: b.remindedReview ?? false,
        summary: b.lineItems.map((li) => `${displayListingTitle(li.title)} · return ${new Date(li.end).toISOString().slice(0,10)}${(li.returnTime === undefined ? b.returnTime : li.returnTime) ? ` at ${(li.returnTime === undefined ? b.returnTime : li.returnTime)} London time` : ""}`).join("; "),
      });
    }
    return out;
  },
});

export const markReminded = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    which: v.union(v.literal("pickup"), v.literal("return"), v.literal("review")),
  },
  handler: async (ctx, { bookingId, which }) => {
    const patch =
      which === "pickup"
        ? { remindedPickup: true }
        : which === "return"
          ? { remindedReturn: true }
          : { remindedReview: true };
    await ctx.db.patch(bookingId, patch);
  },
});

/** Full receipt data stays internal; public status reads expose only their existing fields. */
export const receiptContext = internalQuery({
  args: {bookingId:v.id("bookings")},
  handler: async (ctx,{bookingId}) => {
    const booking=await ctx.db.get(bookingId);if(!booking)return null;
    const account=await accountForRental(ctx,booking);
    const customer=booking.customerId?await ctx.db.get(booking.customerId):null;
    return {...booking,guestEmail:account?.email??(booking.accountId?null:booking.guestEmail),invoiceCustomerName:booking.guestName??customer?.name??account?.name??null};
  },
});

/** First issue freezes the paid invoice payload. Later equipment, delivery and
 * return changes are recorded separately and cannot rewrite this snapshot. */
export const saveInitialInvoiceSnapshot=internalMutation({
  args:{bookingId:v.id("bookings"),snapshot:v.any()},
  handler:async(ctx,{bookingId,snapshot})=>{
    const booking=await ctx.db.get(bookingId);if(!booking)throw Error("Rental invoice is unavailable.");
    if(booking.invoiceSnapshot)return booking.invoiceSnapshot;
    if(!await legacyInvoiceCanUseCurrentBooking(ctx,booking))throw Error("The original invoice needs review because this rental has changed.");
    const operatorEvidence=booking.cancellationDecision?.operatorOfferId?await ctx.db.get(booking.cancellationDecision.operatorOfferId):null;
    const confirmedCancelled=booking.status==="cancelled"&&!!(booking.paidConfirmedAt||booking.creditIssuedId||operatorEvidence?.bookingId===booking._id&&operatorEvidence.accountId===booking.accountId);
    if(booking.status==="pending_payment"||(!booking.stripePaymentIntentId&&!(["confirmed","active","returned"].includes(booking.status)||confirmedCancelled)))throw Error("Only a settled rental can issue an invoice snapshot.");
    const sameMoney=(value:any,expected:any)=>Number.isFinite(value)&&Number.isFinite(expected)&&Math.round(value*100)===Math.round(expected*100);
    // Convex can return object fields in a different order across calls. Keep
    // exact line values and array order, while ignoring object key order.
    const canonicalLines=(rows:any[])=>JSON.stringify(rows.map(row=>row && typeof row==="object" && !Array.isArray(row) ? Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))) : row));
    if(!snapshot||snapshot.number!==`DBC-${String(booking._id).slice(-8).toUpperCase()}`||!Array.isArray(snapshot.lineItems)||canonicalLines(snapshot.lineItems)!==canonicalLines(rentalBillingLines(booking))||!sameMoney(snapshot.subtotal,booking.subtotal)||!sameMoney(snapshot.total,booking.total)||!sameMoney(snapshot.depositAmount,booking.depositAmount)||!Number.isSafeInteger(snapshot.issuedAt))throw Error("The rental changed while its invoice was being prepared. Retry the invoice.");
    // The renter-facing projection may omit protected particulars. Freeze the
    // canonical signed evidence from the booking, never from that projection.
    const storedSnapshot = { ...snapshot, agreementSnapshot: readAgreementSnapshot(booking.agreementSnapshot) ?? snapshot.agreementSnapshot ?? null };
    await ctx.db.patch(bookingId,{invoiceSnapshot:storedSnapshot});
    return storedSnapshot;
  },
});

/** Notification summary is internal: booking IDs never authorise customer-data access. */
export const get = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const account=await accountForRental(ctx,b);
    const pendingSource = hasVerifiedRentalEmail(account) && !b.diditSessionId && b.verificationInProgressFrom && b.verificationInProgressFrom !== b._id &&
      b.idVerifyStatus !== "verified" && paidVerificationNoticeOpen(b) &&
      (b.accountAccessRequired === false || guestVerificationReuseEnabled() && await verificationReuseTargetAttested(ctx, b))
      ? await ctx.db.get(b.verificationInProgressFrom) : null;
    let linkedVerification: "review" | "in_progress" | null = null;
    if (account && pendingSource && await rentalOwnedByAccount(ctx, pendingSource, account) &&
        await linkedPaidDiditSourceOpen(ctx, pendingSource, account, Date.now())) {
      linkedVerification = pendingSource.idVerifyStatus === "manual_review" || pendingSource.idVerifyStatus === "verified"
        ? "review" : "in_progress";
    }
    const adminCancellationId = b.status === "cancelled" ? b.cancellationDecision?.adminSettlementId : undefined;
    const adminCancellation = adminCancellationId ? await ctx.db.get(adminCancellationId) : null;
    const cancellationQuote = b.cancellationDecision?.quote;
    const cancellationAmounts = [adminCancellation?.rentalRefundPence, adminCancellation?.securityRefundPence, adminCancellation?.creditPence];
    const [rentalRefundPence, securityRefundPence, creditPence] = cancellationAmounts;
    const cancellationEmailSettlement = adminCancellationId
      ? adminCancellation && adminCancellation.bookingId === b._id &&
          adminCancellation.accountId === (b.accountId ?? undefined) && (!adminCancellation.accountId || account?._id === adminCancellation.accountId) &&
          cancellationAmounts.every(amount => typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0) &&
          rentalRefundPence !== undefined && securityRefundPence !== undefined && creditPence !== undefined &&
          cancellationQuote && Math.round(cancellationQuote.refundAmount * 100) === rentalRefundPence + securityRefundPence &&
          Math.round(cancellationQuote.creditAmount * 100) === creditPence &&
          b.refundAmount === cancellationQuote.refundAmount
        ? { mode: cancellationQuote.mode, rentalRefundPence, securityRefundPence, creditPence,
          providerStatus: adminCancellation.providerStatus, holdStatus: adminCancellation.holdStatus }
        : null
      : undefined;
    return {
      _id: b._id,
      status: b.status,
      checkoutSubstitutionStockPending: b.checkoutSubstitutionStockPending ?? false,
      handoverEmailAllowed: rentalAccountMayReceiveHandoverEmail(b, account),
      verificationEmailAccountBlocked: account?.blockedAt != null,
      verificationRetryPending: diditRenterRetryPending(b),
      linkedVerification,
      verificationNoticeBlocked: verificationNoticeBlocked(b),
      cancellationCreditSettlement: b.cancellationCreditSettlement ?? null,
      ...(adminCancellationId ? { cancellationEmailSettlement } : {}),
      checkoutPaidAt: b.checkoutPaidAt ?? null,
      lineItems: b.lineItems,
      subtotal: b.subtotal,
      depositAmount: b.depositAmount,
      depositHoldAmount: b.depositHoldAmount ?? 0,
      depositHoldStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion:b.securityPolicyVersion??null,savedCardStatus:b.savedCardStatus??null,savedCardLimit:b.savedCardLimit??null,
      deliveryFee: b.deliveryFee,
      total: b.total,
      currency: b.currency,
      fulfilment: b.fulfilment,
      deliveryLegs: b.deliveryLegs ?? null,
      pickupTime: b.pickupTime ?? null,
      returnTime: b.returnTime ?? null,
      guestEmail: account?.email??await paidVerificationRecipient(ctx,b)??(b.accountId?null:b.guestEmail),
      idVerifyStatus: b.idVerifyStatus ?? "required",
      verificationRestartAvailable: hasCurrentDiditRestartIntent(b) && paidVerificationNoticeOpen(b),
      idVerificationSource: b.idVerificationSource ?? null,
      verificationChecks: b.verificationChecks ?? null,
      idVerifiedAt: b.idVerifiedAt ?? null,
      paidConfirmedAt: b.paidConfirmedAt ?? null,
      verificationExpiresAt: verificationValidUntil(b),
      verificationLateOverrideAt: b.verificationLateOverrideAt ?? null,
      verificationLateBlockedProviderStatus: b.verificationLateBlockedProviderStatus ?? null,
      verificationLateBlockedAt: b.verificationLateBlockedAt ?? null,
      checkoutLocalStockStatus: b.checkoutLocalStockStatus ?? null,
      documentExpiresAt: b.documentExpiresAt ?? null,
      verificationProvider: b.verificationProvider ?? "stripe",
      manualVerificationApproved: hasBookingManualApproval(b),
      diditProviderPendingRevision: b.diditProviderPendingRevision ?? null,
      verificationNote: b.verificationNote ?? null,
      agreementName: b.agreementName ?? null,
      agreementSignedAt: b.agreementSignedAt ?? null,
    };
  },
});

/** Invoice/receipt payload. Authorised by the server INVOICE_SECRET (for the email
 *  attachment fetch) OR a session token whose account owns the booking (customer download). */
const invoiceAccessArgs = { bookingId: v.id("bookings"), token: v.optional(v.string()), key: v.optional(v.string()), expectedAccountId: v.optional(v.id("accounts")) };
const invoiceAssessmentLimit = 100;

async function rentalDocumentAccess(ctx: QueryCtx, b: Doc<"bookings">, { token, key, expectedAccountId }: {
  token?: string; key?: string; expectedAccountId?: Id<"accounts">;
}) {
    let adminAuthorized = false;
    if (token) {
      if (process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
        // Keep invoice detail access on the same read scope as its admin list.
        // Do not accept the legacy ADMIN_TOKEN when V2 is enabled.
        if (adminSessionMigrationReady()) {
          try {
            await assertAdminScopeSession(ctx, token, "payments:read");
            adminAuthorized = true;
          } catch {
            // The token may still be a renter session; check rental ownership below.
          }
        }
      } else {
        adminAuthorized = checkAdminToken(token);
      }
    }
    let ok = false;
    if (key && process.env.INVOICE_SECRET && key === process.env.INVOICE_SECRET) {
      ok = true;
    } else if (adminAuthorized) {
      ok = true;
    } else if (token) {
      const acct = await accountForToken(ctx, token, true);
      if (await rentalOwnedByAccount(ctx, b, acct)) ok = true;
    }
    if (!ok) return null;
    if (expectedAccountId) {
      if (!adminAuthorized) return null;
      const expectedAccount = await ctx.db.get(expectedAccountId);
      if (!await rentalOwnedByAccount(ctx, b, expectedAccount)) return null;
    }
    return { adminAuthorized };
}

export const returnStatementData = query({
  args: invoiceAccessArgs,
  handler: async (ctx, { bookingId, ...credentials }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const access = await rentalDocumentAccess(ctx, b, credentials);
    if (!access) return null;
    const statement = issuedRentalReturnStatement(b);
    if (!statement) return { returnStatement: null };
    return { returnStatement: {
      ...statement,
      supplierName:"DB Cinema Rentals",
      supplierAddress:undefined,
      pickupDetailsVisible:access.adminAuthorized && b.fulfilment === "pickup",
      billingAddress:access.adminAuthorized ? statement.billingAddress : undefined,
      rentalRefunded:statement.rentalRefunded ?? confirmedRentalRefundPence(
        await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).collect(),
      ) / 100,
    } };
  },
});

export const adminRentalDocumentAvailability = internalQuery({
  args: {
    bookingId: v.id("bookings"), token: v.string(), expectedAccountId: v.id("accounts"),
    phase: v.union(v.literal("invoice"), v.literal("return")),
  },
  handler: async (ctx, { bookingId, phase, ...credentials }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || !await rentalDocumentAccess(ctx, booking, credentials)) return false;
    if (phase === "return") return !!issuedRentalReturnStatement(booking);
    if (!await originalRentalInvoiceAvailable(ctx, booking, true)) return false;
    const assessments = await ctx.db.query("rental_security_charges").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(invoiceAssessmentLimit + 1);
    return assessments.length <= invoiceAssessmentLimit;
  },
});

export const invoiceData = query({
  args: invoiceAccessArgs,
  handler: async (ctx, { bookingId, ...credentials }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const access = await rentalDocumentAccess(ctx, b, credentials);
    if (!access) return null;
    const { adminAuthorized } = access;
    // A saved basket, captured payment, or pending verification is not by
    // itself authority to publish a rental invoice. The invoice contains the
    // precise collection address, so require the same verification gate as
    // renter-facing booking confirmation, in addition to settled payment.
    if (!await originalRentalInvoiceAvailable(ctx,b,adminAuthorized)) return null;
    const handoverDetailsVisible = adminAuthorized || renterHandoverDetailsReady(b) &&
      await rentalVerificationSourceAllowed(ctx,b) && !laterPickupBlocked(await laterPickupProjection(ctx,b));
    const pickupDetailsVisible = b.fulfilment === "pickup" && handoverDetailsVisible;
    const customer: any = b.customerId ? await ctx.db.get(b.customerId) : null;
    const account = await accountForRental(ctx, b);
    // Legacy booking rows can be missing checkout contact fields. Recover only
    // the renter's billing contact from their verified, ownership-bound account;
    // the delivery destination below remains booking-specific.
    const verifiedAccountContact = account && hasVerifiedRentalEmail(account) ? account : null;
    const bookingGuestPhone = isPhoneLike(b.guestPhone) ? b.guestPhone.trim() : null;
    const invoiceCustomerPhone = bookingGuestPhone ?? verifiedAccountContact?.phone ?? null;
    const invoiceCustomerEmail = [b.invoiceSnapshot?.email, b.guestEmail, verifiedAccountContact?.email]
      .find((value): value is string => typeof value === "string" && !!value.trim())?.trim() ?? null;
    const rentalRefunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).collect();
    const invoiceRefunds = rentalRefunds.map(refund => ({
      reference: rentalRefundReference(String(refund._id)), amount: refund.amountPence / 100,
      status: refund.status, reason: refund.reason, ...(refund.itemTitle ? { itemTitle: refund.itemTitle } : {}),
    }));
    const assessments=await ctx.db.query("rental_security_charges").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(invoiceAssessmentLimit + 1);
    if(assessments.length>invoiceAssessmentLimit)throw Error("Assessment history requires review before issuing documents.");
    const assessmentClaims=await Promise.all(assessments.filter(row=>row.accountId===b.accountId&&!!b.accountId&&["notice_pending","notice_sent","uncertain","collecting","processing","requires_action","paid","failed"].includes(row.state)).map(async row=>{
      const files=await Promise.all((row.evidenceIds??[]).map(id=>ctx.db.get(id)));
      const item=(b.returnDecision?.inspection??[]).find((inspection:any)=>inspection.key===row.itemKey);
      return {id:row._id,kind:row.kind,reason:row.reason,...(item?{itemTitle:item.title,itemDetails:item.details}:{}),amount:row.amountPence/100,paid:(row.paidPence??0)/100,refunded:(row.refundedPence??0)/100,state:row.state,evidence:files.filter((file:any)=>file?.bookingId===bookingId&&file.accountId===b.accountId&&file.status==="published").map((file:any)=>({name:file.name??"Supporting evidence"}))};
    }));
    const assessmentPayments=assessmentClaims.filter(row=>row.state==="paid");
    const candidateIssuedCredit=account&&b.creditIssuedId?await ctx.db.get(b.creditIssuedId):null;
    const issuedCredit=candidateIssuedCredit?.accountId===account?._id&&candidateIssuedCredit?.bookingId===b._id?candidateIssuedCredit:null;
    const issuedEvent=await cancellationCreditIssue(ctx,b,account?._id);
    if(b.invoiceSnapshot)return {
      ...b.invoiceSnapshot,
      // Older signed snapshots can contain an exact handover address in their
      // particulars or document text. Keep the immutable evidence in storage.
      agreementSnapshot: handoverDetailsVisible ? b.invoiceSnapshot.agreementSnapshot : null,
      deliveryLegs: invoiceDeliveryLegs({ ...b.invoiceSnapshot,
        agreementSnapshot: b.invoiceSnapshot.agreementSnapshot ?? readAgreementSnapshot(b.agreementSnapshot) }),
      email: invoiceCustomerEmail,
      supplierAddress: undefined,
      pickupDetailsVisible,
      billingAddress: handoverDetailsVisible ? b.billingAddress??b.address??verifiedAccountContact?.address??null : null,
      customerPhone: handoverDetailsVisible ? invoiceCustomerPhone : null,
      address: handoverDetailsVisible && b.fulfilment === "delivery" ? b.address ?? null : null,
      // The issued rental lines and original paid total are immutable, but the
      // current document view must show later settlements recorded against it.
      // Otherwise a saved first-issue snapshot hides refunds and credit issued
      // after the invoice was first generated.
      rentalRefunded:confirmedRentalRefundPence(rentalRefunds)/100,
      rentalRefunds: invoiceRefunds,
      cancellationRefund:b.refundAmount??0,
      accountCreditIssued:issuedEvent?issuedEvent.amountPence/100:issuedCredit?.amount??0,
      accountCreditBonus:(issuedEvent?.bonusPence??0)/100,
      assessmentPayments,
      assessmentClaims,
      returnStatement:b.returnStatement?{...b.returnStatement,supplierName:"DB Cinema Rentals",supplierAddress:undefined,billingAddress:handoverDetailsVisible?b.returnStatement.billingAddress:undefined,pickupDetailsVisible,rentalRefunded:b.returnStatement.rentalRefunded??confirmedRentalRefundPence(rentalRefunds)/100}:null,
    };
    const agreementSnapshot = readAgreementSnapshot(b.agreementSnapshot);
    return {
      rentalRefunded:confirmedRentalRefundPence(rentalRefunds)/100,
      assessmentPayments,
      assessmentClaims,
      billingAddress:handoverDetailsVisible ? b.billingAddress??b.address??verifiedAccountContact?.address??null : null,
      rentalRefunds: invoiceRefunds,
      cancellationRefund:b.refundAmount??0,accountCreditIssued:issuedEvent?issuedEvent.amountPence/100:issuedCredit?.amount??0,accountCreditBonus:(issuedEvent?.bonusPence??0)/100,
      number: `DBC-${String(b._id).slice(-8).toUpperCase()}`,
      agreementSnapshot:handoverDetailsVisible ? agreementSnapshot : null,
      acceptedAgreementEvidence: {name:b.agreementName??null,signedAt:b.agreementSignedAt??null,documents:b.agreementDocs??[]},
      issuedAt: Math.trunc(b._creationTime),
      supplierName: "DB Cinema Rentals",
      supplierAddress: undefined,
      pickupDetailsVisible,
      status: b.status,
      customerName: b.guestName ?? customer?.name ?? account?.name ?? null,
      customerPhone: handoverDetailsVisible ? invoiceCustomerPhone : null,
      email: invoiceCustomerEmail,
      fulfilment: b.fulfilment,
      deliveryLegs: b.fulfilment === "delivery" ? invoiceDeliveryLegs({ deliveryLegs: agreementSnapshot?.particulars.deliveryLegs ?? b.deliveryLegs }) : null,
      address: handoverDetailsVisible && b.fulfilment === "delivery" ? b.address ?? null : null,
      currency: b.currency ?? "GBP",
      equipmentImages: await Promise.all(b.lineItems.map(async line => listingImages(await ctx.db.get(line.listingId)))),
      lineItems: rentalBillingLines(b),
      subtotal: b.subtotal,
      discount: b.discount ?? 0,
      deliveryFee: b.deliveryFee ?? 0,
      sameDayFee: b.sameDayFee ?? 0,
      creditApplied: b.creditApplied ?? 0,
      membershipCreditApplied: b.membershipCreditApplied ?? 0,
      depositAmount: b.depositAmount,
      depositHoldAmount: b.depositHoldAmount ?? 0,
      depositHoldStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion:b.securityPolicyVersion??null,savedCardStatus:b.savedCardStatus??null,savedCardLimit:b.savedCardLimit??null,
      depositRefunded: b.depositRefunded ?? false,
      depositRefundAmount: b.depositRefundAmount ?? (b.depositRefunded ? null : 0),
      total: b.total,
      promoCode: b.promoCode ?? null,
      returnStatement: b.returnStatement ? {...b.returnStatement,supplierName:"DB Cinema Rentals",supplierAddress:undefined,billingAddress:handoverDetailsVisible?b.returnStatement.billingAddress:undefined,pickupDetailsVisible,rentalRefunded:b.returnStatement.rentalRefunded??confirmedRentalRefundPence(rentalRefunds)/100} : null,
    };
  },
});

export const depositRefundSettledContext=internalQuery({
 args:{bookingId:v.id("bookings"),source:v.union(v.literal("deposit"),v.literal("captured_hold"))},
 handler:async(ctx,{bookingId,source})=>{
  const booking=await ctx.db.get(bookingId),statement=booking?.returnStatement;
  if(!booking||!statement||booking.status!=="returned")return null;
  const amount=source==="captured_hold"?statement.holdRefundAmount:statement.securityRefundedConfirmed;
  const status=source==="captured_hold"?statement.holdRefundState:statement.depositRefundState;
  if(status!=="succeeded"||typeof amount!=="number"||!Number.isFinite(amount)||amount<=0)return null;
  const projection = source === "captured_hold" ? capturedHoldRefundProjection(booking) : depositRefundProjection(booking);
  if (projection.state !== "succeeded" || projection.amount !== amount) return null;
  const account=await accountForRental(ctx,booking);
  if(!account?.email)return null;
  const receiptSnapshot = JSON.stringify(projection.receipts.map(receipt => receipt.refundId).sort());
  return {amount,accountId:account._id,email:account.email,receiptSnapshot};
 },
});

export const returnStatementContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const snapshot = await returnStatementDeliverySnapshot(ctx, b);
    return snapshot ? { ...snapshot, status: b.returnStatementEmailStatus ?? "pending" } : null;
  },
});

async function validatedReturnClaimEvidence(ctx: any, booking: any) {
  const decision = booking.returnDecision;
  const caseId = decision?.claimCaseId;
  const evidenceIds = decision?.claimEvidenceIds ?? [];
  const holdDamage = (booking.depositHoldCapturedForDamage ?? 0) > 0 || (booking.returnStatement?.damageFromHold ?? 0) > 0;
  if (!caseId) {
    if (holdDamage) throw Error("The return evidence is not linked to its permanent damage case.");
    return null;
  }
  if (!Array.isArray(evidenceIds) || evidenceIds.length < 1 || evidenceIds.length > 5 || new Set(evidenceIds.map(String)).size !== evidenceIds.length)
    throw Error("The return claim evidence is incomplete.");
  const caseRecord = await ctx.db.get(caseId);
  const item = (decision.inspection ?? []).find((entry: any) => entry.key === decision.claimItemKey && entry.condition !== "good");
  const expectedAmount = Math.round(Number(decision.damageKept) * 100);
  const expectedReason = decision.damageNote ?? item?.details;
  const exactEvidence = (left: any[], right: any[]) => JSON.stringify([...left].map(String).sort()) === JSON.stringify([...right].map(String).sort());
  if (!caseRecord || caseRecord.bookingId !== booking._id || caseRecord.itemKey !== decision.claimItemKey || !item ||
      caseRecord.claimAmountPence !== expectedAmount || caseRecord.claimReason !== expectedReason ||
      caseRecord.claimBasis !== decision.claimBasis || !exactEvidence(caseRecord.claimEvidenceIds ?? [], evidenceIds))
    throw Error("The return evidence does not match the frozen damage claim.");
  const archive = await ctx.db.query("chat_case_archives").withIndex("by_case", (q: any) => q.eq("caseId", caseId)).first();
  if (!archive || archive.bookingId !== booking._id || !await bookingHasCaseArchive(ctx, booking._id))
    throw Error("The return evidence is not protected by the rental case archive.");
  const account = await accountForRental(ctx, booking);
  if (!account) throw Error("The return evidence renter account is unavailable.");
  const files = [];
  let totalSize = 0;
  for (const id of evidenceIds) {
    const attempt = await ctx.db.get(id);
    if (!attempt || attempt.status !== "published" || attempt.accountId !== account._id || attempt.bookingId !== booking._id ||
        !attempt.storageId || !attempt.messageId || !attempt.sha256 || !attempt.name || !Number.isSafeInteger(attempt.size) ||
        attempt.size < 1 || attempt.size > CHAT_ATTACHMENT_LIMIT || !isChatImageType(attempt.contentType ?? ""))
      throw Error("A return evidence file is unavailable or belongs to a different rental.");
    const message = await ctx.db.get(attempt.messageId);
    const metadata = await ctx.db.system.get(attempt.storageId);
    const expectedHash = /^[a-f0-9]{64}$/.test(attempt.sha256)
      ? btoa(String.fromCharCode(...attempt.sha256.match(/../g)!.map((byte: string) => parseInt(byte, 16))))
      : null;
    if (!message || message.accountId !== account._id || message.bookingId !== booking._id || message.meta?.attachmentId !== attempt._id ||
        !metadata || metadata.contentType !== attempt.marker || metadata.size !== attempt.size || !expectedHash ||
        metadata.sha256 !== attempt.sha256 && metadata.sha256 !== expectedHash)
      throw Error("A return evidence file failed its ownership or integrity check.");
    totalSize += attempt.size;
    files.push({ storageId: attempt.storageId, name: attempt.name, contentType: attempt.contentType, size: attempt.size, sha256: attempt.sha256 });
  }
  if (totalSize > 12 * 1024 * 1024) throw Error("The return evidence bundle exceeds its safe delivery limit.");
  return { caseId, itemTitle: item.title, files };
}

function returnEvidenceSigningSecret() {
  return process.env.RETURN_EVIDENCE_LINK_SECRET?.trim() || process.env.INVOICE_SECRET?.trim() || "";
}

async function safeReturnClaimEvidence(ctx: any, booking: any) {
  try { return await validatedReturnClaimEvidence(ctx, booking); }
  catch { return null; }
}

export const returnStatementEvidenceContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking?.returnStatement || booking.status !== "returned") return null;
    const claim = await safeReturnClaimEvidence(ctx, booking);
    const secret = returnEvidenceSigningSecret();
    if (!claim || secret.length < 24) return null;
    const expiresAt = booking.returnStatement.issuedAt + RETURN_EVIDENCE_LINK_TTL_MS;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
    return {
      bookingId,
      caseId: claim.caseId,
      itemTitle: claim.itemTitle,
      fileCount: claim.files.length,
      expiresAt,
      recipientHash: await returnEvidenceRecipientHash(booking.returnStatement.customerEmail ?? "", secret),
    };
  },
});

export const returnEvidenceLinkFiles = internalQuery({
  args: {
    bookingId: v.id("bookings"), caseId: v.id("rental_damage_cases"), expiresAt: v.number(), recipientHash: v.string(),
    downloadExpiresAt: v.optional(v.number()), fileIndex: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const secret = returnEvidenceSigningSecret();
    if (secret.length < 24) return null;
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= now || !/^[a-f0-9]{64}$/.test(args.recipientHash)) return null;
    if (args.downloadExpiresAt !== undefined && (!Number.isSafeInteger(args.downloadExpiresAt) || args.downloadExpiresAt <= now || args.downloadExpiresAt > now + 15 * 60_000 || args.downloadExpiresAt > args.expiresAt)) return null;
    if ((args.fileIndex === undefined) !== (args.downloadExpiresAt === undefined) || args.fileIndex !== undefined && (!Number.isSafeInteger(args.fileIndex) || args.fileIndex < 0 || args.fileIndex > 4)) return null;
    const booking = await ctx.db.get(args.bookingId);
    if (!booking?.returnStatement || booking.status !== "returned" || args.expiresAt !== booking.returnStatement.issuedAt + RETURN_EVIDENCE_LINK_TTL_MS ||
        await returnEvidenceRecipientHash(booking.returnStatement.customerEmail ?? "", secret) !== args.recipientHash) return null;
    const claim = await safeReturnClaimEvidence(ctx, booking);
    if (!claim || claim.caseId !== args.caseId) return null;
    if (args.fileIndex === undefined) return { itemTitle: claim.itemTitle, files: claim.files.map(({ name, contentType, size }: any) => ({ name, contentType, size })) };
    const file = claim.files[args.fileIndex];
    return file ? { ...file, itemTitle: claim.itemTitle } : null;
  },
});

export const returnEvidenceAccessAttempt = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    if (!/^[a-f0-9]{64}$/.test(tokenHash)) return false;
    return (await bump(ctx, `return-evidence-email:${tokenHash}`, 5, 24 * 60 * 60_000)).allowed;
  },
});

export const claimReturnStatementEmail = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    const now = Date.now();
    const statement = b && issuedRentalReturnStatement(b, now);
    if (!b || !statement || b.returnStatementEmailStatus === "sent" || b.returnStatementEmailStatus === "delivery_unknown") return false;
    const attemptAt = b.returnStatementEmailAttemptAt ?? now;
    if (b.returnStatementEmailStatus === "sending" && attemptAt > now - 15 * 60000) return false;

    const legacyUnclassifiedFailure = b.returnStatementEmailStatus === "failed" && b.returnStatementEmailAmbiguous === undefined;
    const mayHaveBeenAccepted = b.returnStatementEmailStatus === "sending" || b.returnStatementEmailAmbiguous === true || legacyUnclassifiedFailure;
    const legacyKeyStart = b.returnStatementEmailIdempotencyStartedAt === undefined &&
      ["sending", "failed"].includes(b.returnStatementEmailStatus ?? "")
      ? statement.issuedAt : undefined;
    const idempotencyStartedAt = b.returnStatementEmailIdempotencyStartedAt ?? legacyKeyStart ?? now;
    const expiredKey = now - idempotencyStartedAt >= 24 * 60 * 60_000;
    const expiredAmbiguousAttempt = b.returnStatementEmailStatus === "sending" && now - attemptAt >= 24 * 60 * 60_000;
    if (mayHaveBeenAccepted && (expiredKey || expiredAmbiguousAttempt)) {
      await ctx.db.patch(bookingId, {
        returnStatementEmailStatus: "delivery_unknown",
        returnStatementEmailAmbiguous: true,
        returnStatementEmailUnknownAt: now,
      });
      const account = await accountForRental(ctx, b);
      await queueOwnerNotification(ctx, {
        eventKey: `return-statement-delivery-unknown:${bookingId}`,
        kind: "email_failure",
        ...(account ? { accountId: account._id } : {}),
        bookingId,
        title: "Return statement delivery uncertain",
        body: "The retry safety window passed without a confirmed result. Automatic sending has stopped; check the original email provider before contacting the renter again.",
      });
      return false;
    }

    if (suppressUncollectedReturnStatement(b, statement, now)) {
      if (!mayHaveBeenAccepted) await ctx.db.patch(bookingId, { returnStatementEmailStatus: "suppressed" });
      return false;
    }

    // Definite provider rejections remain retryable indefinitely. Once their
    // old idempotency record has expired, start a fresh window before retrying.
    const restartExpiredRejectedKey = b.returnStatementEmailAmbiguous === false && expiredKey;
    const generation = (b.returnStatementEmailGeneration ?? 0) + 1;
    if (!Number.isSafeInteger(generation) || generation < 1) throw Error("Return statement email generation needs review.");
    await ctx.db.patch(bookingId, {
      returnStatementEmailStatus: "sending",
      returnStatementEmailAttemptAt: now,
      returnStatementEmailGeneration: generation,
      returnStatementEmailIdempotencyStartedAt: restartExpiredRejectedKey ? now : idempotencyStartedAt,
      ...(mayHaveBeenAccepted ? { returnStatementEmailAmbiguous: true } : {}),
    });
    return generation;
  },
});

export const markReturnStatementEmail = internalMutation({
  args: { bookingId: v.id("bookings"), generation: v.number(), sent: v.boolean(), ambiguous: v.optional(v.boolean()), preflightStopped: v.optional(v.boolean()) },
  handler: async (ctx, { bookingId, generation, sent, ambiguous, preflightStopped }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.returnStatementEmailStatus !== "sending" || b.returnStatementEmailGeneration !== generation) return;
    const uncertain = !sent && (ambiguous === true || (preflightStopped === true && b.returnStatementEmailAmbiguous === true));
    const suppressed = !sent && !uncertain && preflightStopped === true && !!b.returnStatement &&
      suppressUncollectedReturnStatement(b, b.returnStatement);
    await ctx.db.patch(bookingId, {
      returnStatementEmailStatus: sent ? "sent" : suppressed ? "suppressed" : "failed",
      returnStatementEmailAmbiguous: uncertain,
      returnStatementEmailedAt: sent ? Date.now() : undefined,
      returnStatementEmailUnknownAt: undefined,
    });
    if (preflightStopped) return;
    const account = await accountForRental(ctx,b);
    // One incident per outcome, rather than one alert for every worker retry.
    // A definite failure, an uncertain outcome and a later success remain
    // distinct so that the owner can still see a meaningful state change.
    await queueOwnerNotification(ctx,{eventKey:`statement-email:${bookingId}:${sent ? "sent" : uncertain ? "uncertain" : "failed"}`,kind:sent?"email_sent":"email_failure",...(account?{accountId:account._id}:{}),bookingId,title:sent?"Return statement emailed":uncertain?"Return statement delivery uncertain":"Return statement email needs attention",body:sent?"The return statement was accepted for email delivery.":uncertain?"The email provider did not confirm whether it accepted the return statement; retries remain protected by the same idempotency key.":"The provider rejected the return statement email; it remains retryable."});
  },
});

export const dueReturnStatementEmails = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Keep separate bounded indexed lanes for each eligible state. Claiming a
    // row advances its attempt timestamp, so old failed rows move behind newer
    // work instead of monopolising every hourly batch.
    const batch = 20;
    const pendingOrFailed = async (state: "pending" | "failed") => {
      const rows = await ctx.db.query("bookings")
        .withIndex("by_status_return_statement_email_attempt", (q) =>
          q.eq("status", "returned").eq("returnStatementEmailStatus", state))
        .order("asc").take(batch);
      return rows.filter((booking) => booking.returnStatement).map((booking) => booking._id);
    };
    const staleSending = async () => {
      const rows = await ctx.db.query("bookings")
        .withIndex("by_status_return_statement_email_attempt", (q) =>
          q.eq("status", "returned").eq("returnStatementEmailStatus", "sending").lte("returnStatementEmailAttemptAt", now - 15 * 60000))
        .order("asc").take(batch);
      return rows.filter((booking) => booking.returnStatement).map((booking) => booking._id);
    };
    const [pending, failed, sending] = await Promise.all([
      pendingOrFailed("pending"), pendingOrFailed("failed"), staleSending(),
    ]);
    return [...pending, ...failed, ...sending];
  },
});

async function legacyIdentityAccessAllowed(ctx:any,b:any,token?:string,checkoutSessionId?:string) {
  if(token){const account=await accountForToken(ctx,token,true);if(account && (b.accountId || Number.isFinite(account.emailVerifiedAt) && account.emailVerifiedAt>0)){try{await ownedBooking(ctx,account,b._id);return true;}catch{}}}
  if(checkoutSessionId && b.stripeCheckoutSessionId === checkoutSessionId){const account=await accountForRental(ctx,b);return (!b.accountId || !!account) && account?.blockedAt==null;}
  return false;
}

export const getIdentity = internalQuery({
  args: { bookingId: v.id("bookings"), token:v.optional(v.string()), checkoutSessionId:v.optional(v.string()) },
  handler: async (ctx, { bookingId, token, checkoutSessionId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || !["confirmed","active"].includes(b.status) || !isLegacyStripeIdentity(b)) return null;
    if(!await legacyIdentityAccessAllowed(ctx,b,token,checkoutSessionId))return null;
    return {
      sessionId: b.stripeIdentitySessionId ?? null,
      status: b.idVerifyStatus ?? "required",
      verificationProvider: b.verificationProvider ?? "stripe",
    };
  },
});

function linkedDiditOwnerAvailable(booking: Doc<"bookings">, account: Doc<"accounts"> | null) {
  return !booking.accountId || (account?._id === booking.accountId && account.blockedAt == null);
}

async function diditSessionOwnerAllowed(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings">, account: Doc<"accounts"> | null) {
  return linkedDiditOwnerAvailable(booking, account) &&
    (booking.accountAccessRequired !== false || !booking.accountId || await verificationReuseOwnerMatches(ctx, booking));
}

export const verificationAccess = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const customer = b.customerId ? await ctx.db.get(b.customerId) : null;
    const linkedAccount = b.accountId ? await ctx.db.get(b.accountId) : null;
    const readOwner = await accountForRental(ctx,b);
    return { guestEmail: b.guestEmail, status: b.status, verificationProvider: b.verificationProvider, readOwnerAccountId:readOwner?._id ?? null,
      cancellationPending: !!b.cancellationDecision, returnPending: !!b.returnDecision,
      noHandoverClosurePending: b.status === "pending_verification" && noHandoverClosureBlocksRentalTransition(b),
      paidConfirmationTransitionBlocked: noHandoverClosureBlocksRentalTransition(b) || hasBlockingRentalOperation(b),
      verificationOwnerAllowed: await diditSessionOwnerAllowed(ctx, b, linkedAccount),
      verificationReuseTargetAttested: await verificationReuseTargetAttested(ctx,b),
      accountAccessRequired: b.accountAccessRequired, accountAccessEmailVerifiedAt:b.accountAccessEmailVerifiedAt, verificationFreshRequired: b.verificationFreshRequired,
      verificationRenewalProposal: b.verificationRenewalProposal,
      verificationReusedFrom: b.verificationReusedFrom,
      diditProviderPendingRevision:b.diditProviderPendingRevision,
      idVerifyStatus: b.idVerifyStatus, diditSessionId: b.diditSessionId, diditProviderStatus: b.diditProviderStatus, diditPersonKeySessionId: b.diditPersonKeySessionId,
      verificationInProgressFrom: b.verificationInProgressFrom ?? null,
      diditRestartIntent: b.diditRestartIntent,
      diditCreationUnknown: b.diditCreationUnknown, diditCreationAttemptId: b.diditCreationAttemptId, diditRecoveredUnusedSessionId: b.diditRecoveredUnusedSessionId,
      diditDeferredClaimId: linkedAccount?.activeDiditVerification?.bookingId === bookingId ? linkedAccount.activeDiditVerification.claimId : undefined,
      verificationEvidenceRevision: b.verificationEvidenceRevision, manualVerificationDecision: b.manualVerificationDecision,
      lineItems: b.lineItems, pickupTime: b.pickupTime ?? null,
      verificationLateOverrideAt: b.verificationLateOverrideAt ?? null,
      verificationLateBlockedAt: b.verificationLateBlockedAt ?? null,
      verificationLateBlockedEventAt: b.verificationLateBlockedEventAt ?? null,
      verificationLateBlockedDecisionAt: b.verificationLateBlockedDecisionAt ?? null,
      verificationLateBlockedEventId: b.verificationLateBlockedEventId ?? null,
      verificationLateBlockedProviderStatus: b.verificationLateBlockedProviderStatus ?? null,
      idVerificationSource: b.idVerificationSource, idVerifiedAt: b.idVerifiedAt, diditEventId: b.diditEventId ?? null,
      diditReviewClaim: b.diditReviewClaim ?? null,
      diditEventAt: b.diditEventAt ?? null, diditManualDecisionAt: b.diditManualDecisionAt ?? null,
      diditManualApprovalAt: b.diditManualApprovalAt ?? null,
      diditManualApprovalEventId: b.diditManualApprovalEventId ?? null,
      diditManualApprovalSessionId: b.diditManualApprovalSessionId ?? null,
      diditDecisionAt: b.diditDecisionAt ?? null,
      verificationChecks: b.verificationChecks ?? null,
      verificationNote: b.verificationNote ?? null,
      verificationConfirmationIssue: b.verificationConfirmationIssue ?? null,
      checkoutLocalStockStatus: b.checkoutLocalStockStatus ?? null,
      checkoutReplacementTimingRetrySince: b.checkoutReplacementTimingRetrySince ?? null,
      checkoutPaidAt: b.checkoutPaidAt ?? null,
      paidConfirmedAt: b.paidConfirmedAt ?? null,
      checkoutPaymentStatus: b.checkoutPaymentStatus ?? null,
      returnedAt: b.returnedAt ?? null,
      identityRiskNotice: b.identityRiskNotice ?? null,
      documentExpiresAt: b.documentExpiresAt ?? null,
      verificationExpiresAt: verificationValidUntil(b),
      renterPersonKey: b.renterPersonKey ?? null,
      accountId: b.accountId, depositHoldAmount: b.depositHoldAmount, depositHoldStatus: b.depositHoldStatus,
      securityHoldPolicyVersion: b.securityHoldPolicyVersion, securityPolicyVersion: b.securityPolicyVersion,
      savedCardStatus: b.savedCardStatus, cancellationDecision:b.cancellationDecision, returnDecision:b.returnDecision,
      stripeCheckoutSessionId: b.stripeCheckoutSessionId, stripePaymentIntentId:b.stripePaymentIntentId,
      renterName: b.agreementName || customer?.name, billingAddress: b.billingAddress };
  },
});

/** Serialize progress reads so concurrent tabs cannot flood the provider. */
export const claimDiditProgressRefresh = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string() },
  handler: async (ctx, { bookingId, sessionId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || noHandoverClosureBlocksRentalTransition(b) || b.diditSessionId !== sessionId || !diditSessionRefreshAllowed(b)) return false;
    const now = Date.now();
    const retryingPaidConfirmation = b.status === "pending_verification" && b.idVerifyStatus === "verified";
    if ((b.diditProgressReadAt ?? 0) > now - (retryingPaidConfirmation ? 5 * 60000 : 15000)) return false;
    const account = await accountForRental(ctx, b);
    const readGeneration = (b.diditReadGeneration ?? 0) + 1;
    if (!Number.isSafeInteger(readGeneration)) throw Error("Verification read generation exhausted.");
    await ctx.db.patch(bookingId, { diditProgressReadAt: now,diditReadGeneration:readGeneration });
    return { sessionId, email:b.guestEmail ?? "", eventId:b.diditEventId ?? null, eventAt:b.diditEventAt ?? null,
      manualDecisionAt:b.diditManualDecisionAt ?? null, lateEventId:b.verificationLateBlockedEventId ?? null,
      lateEventAt:b.verificationLateBlockedEventAt ?? null, stateSnapshot:diditFailureState(b),
      ownerAccountId:account?._id ?? null, readGeneration };
  },
});

export const markDiditSuccessfulRead = internalMutation({
  args: { bookingId:v.id("bookings"), sessionId:v.string(), email:v.string(),
    eventId:v.union(v.string(),v.null()),eventAt:v.union(v.number(),v.null()),manualDecisionAt:v.union(v.number(),v.null()),
    lateEventId:v.union(v.string(),v.null()),lateEventAt:v.union(v.number(),v.null()),stateSnapshot:v.string(),
    ownerAccountId:v.union(v.id("accounts"),v.null()),readGeneration:v.number() },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!matchesDiditFailureSnapshot(booking, args)) return false;
    const account = await accountForRental(ctx, booking);
    if ((account?._id ?? null) !== args.ownerAccountId) return false;
    if (!Number.isSafeInteger(args.readGeneration) || args.readGeneration < 1 || args.readGeneration > (booking!.diditReadGeneration ?? 0)) return false;
    const previous = booking!.diditSuccessfulReadSessionId === args.sessionId ? booking!.diditSuccessfulReadGeneration ?? 0 : 0;
    if (args.readGeneration > previous) await ctx.db.patch(args.bookingId, {diditSuccessfulReadGeneration:args.readGeneration,diditSuccessfulReadSessionId:args.sessionId});
    return true;
  },
});

export const beginDiditReconcileRead = internalMutation({
  args: { bookingId:v.id("bookings"), sessionId:v.string(), email:v.string(),sweepGeneration:v.number(),
    eventId:v.union(v.string(),v.null()),eventAt:v.union(v.number(),v.null()),manualDecisionAt:v.union(v.number(),v.null()),
    lateEventId:v.union(v.string(),v.null()),lateEventAt:v.union(v.number(),v.null()),stateSnapshot:v.string(),ownerAccountId:v.union(v.id("accounts"),v.null()) },
  handler: async (ctx,args) => {
    if (!(await currentDiditSweep(ctx,args.sweepGeneration))) return null;
    const booking=await ctx.db.get(args.bookingId);
    if (!matchesDiditFailureSnapshot(booking,args)) return null;
    const account=await accountForRental(ctx,booking);
    if ((account?._id ?? null)!==args.ownerAccountId) return null;
    const readGeneration=(booking!.diditReadGeneration ?? 0)+1;
    if (!Number.isSafeInteger(readGeneration)) throw Error("Verification read generation exhausted.");
    await ctx.db.patch(args.bookingId,{diditReadGeneration:readGeneration});
    return readGeneration;
  },
});

export const claimDiditAmbiguousRead = internalMutation({
  args: {bookingId:v.id("bookings"),sessionId:v.string(),eventAt:v.number(),
    expectedEventId:v.union(v.string(),v.null()),expectedEventAt:v.union(v.number(),v.null()),
    expectedManualDecisionAt:v.union(v.number(),v.null()),expectedLateBlockedEventId:v.union(v.string(),v.null()),
    expectedLateBlockedEventAt:v.union(v.number(),v.null())},
  handler:async(ctx,args)=>{
    const booking=await ctx.db.get(args.bookingId);
    if (!booking || booking.verificationProvider!=="didit" || !diditSessionRefreshAllowed(booking) ||
        booking.diditSessionId!==args.sessionId || booking.diditEventAt!==args.eventAt ||
        (booking.diditEventId??null)!==args.expectedEventId || (booking.diditEventAt??null)!==args.expectedEventAt ||
        (booking.diditManualDecisionAt??null)!==args.expectedManualDecisionAt ||
        (booking.verificationLateBlockedEventId??null)!==args.expectedLateBlockedEventId ||
        (booking.verificationLateBlockedEventAt??null)!==args.expectedLateBlockedEventAt) return null;
    const account=await accountForRental(ctx,booking);
    const readGeneration=(booking.diditReadGeneration??0)+1;
    if (!Number.isSafeInteger(readGeneration)) throw Error("Verification read generation exhausted.");
    await ctx.db.patch(args.bookingId,{diditReadGeneration:readGeneration});
    return {sessionId:args.sessionId,email:booking.guestEmail??"",eventId:booking.diditEventId??null,eventAt:booking.diditEventAt??null,
      manualDecisionAt:booking.diditManualDecisionAt??null,lateEventId:booking.verificationLateBlockedEventId??null,
      lateEventAt:booking.verificationLateBlockedEventAt??null,stateSnapshot:diditFailureState(booking),ownerAccountId:account?._id??null,readGeneration};
  },
});

export const markDiditReconciled = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string(), attemptedAt: v.number(), sweepGeneration: v.number(),
    eventId:v.string(), eventAt:v.number(), readGeneration:v.number(), email:v.string(), ownerAccountId:v.union(v.id("accounts"),v.null()),
    manualDecisionAt:v.union(v.number(),v.null()), stateSnapshot:v.string(), lateBlocked:v.optional(v.boolean()) },
  handler: async (ctx, { bookingId, sessionId, attemptedAt, sweepGeneration, eventId, eventAt, readGeneration, email, ownerAccountId, manualDecisionAt, stateSnapshot, lateBlocked }) => {
    if (!(await currentDiditSweep(ctx, sweepGeneration))) return false;
    const b = await ctx.db.get(bookingId);
    if (!b || b.verificationProvider !== "didit" || !diditSessionRefreshAllowed(b) || b.diditSessionId !== sessionId ||
        b.guestEmail !== email || b.diditReadGeneration !== readGeneration || (b.diditManualDecisionAt ?? null) !== manualDecisionAt) return false;
    if (lateBlocked ? b.verificationLateBlockedEventId !== eventId || b.verificationLateBlockedEventAt !== eventAt || b.status !== "pending_verification" || b.verificationLateOverrideAt != null :
        b.diditEventId !== eventId || b.diditEventAt !== eventAt || b.verificationLateBlockedEventId != null || b.verificationLateBlockedEventAt != null) return false;
    const account = await accountForRental(ctx, b);
    if ((account?._id ?? null) !== ownerAccountId) return false;
    const previousRevision = diditSnapshotRevision(stateSnapshot);
    if (previousRevision === null || b.verificationEvidenceRevision !== previousRevision + 1) return false;
    await ctx.db.patch(bookingId, { diditReconciledAt: Math.max(b.diditReconciledAt ?? 0, attemptedAt) });
    return true;
  },
});

export const recordDiditReconcileFailure = internalMutation({
  args: { bookingId:v.id("bookings"), sessionId:v.string(), email:v.string(), sweepGeneration:v.optional(v.number()),
    eventId:v.union(v.string(),v.null()), eventAt:v.union(v.number(),v.null()),
    manualDecisionAt:v.union(v.number(),v.null()), lateEventId:v.union(v.string(),v.null()), lateEventAt:v.union(v.number(),v.null()), stateSnapshot:v.string(), ownerAccountId:v.union(v.id("accounts"),v.null()), readGeneration:v.number() },
  handler: async (ctx, args) => {
    if (args.sweepGeneration !== undefined && !(await currentDiditSweep(ctx, args.sweepGeneration))) return false;
    const booking = await ctx.db.get(args.bookingId);
    if (!matchesDiditFailureSnapshot(booking, args)) return false;
    if (!Number.isSafeInteger(args.readGeneration) || args.readGeneration < 1 || args.readGeneration > (booking!.diditReadGeneration ?? 0)) return false;
    if (booking!.diditSuccessfulReadSessionId === args.sessionId && (booking!.diditSuccessfulReadGeneration ?? 0) > args.readGeneration) return false;
    const account = await accountForRental(ctx, booking);
    if ((account?._id ?? null) !== args.ownerAccountId) return false;
    const now = Date.now();
    const existing = await ctx.db.query("didit_reconcile_alerts").withIndex("by_booking_session", q =>
      q.eq("bookingId", args.bookingId).eq("sessionId", args.sessionId)).unique();
    const alert = { bookingId:args.bookingId, sessionId:args.sessionId, email:args.email,
      eventId:args.eventId, eventAt:args.eventAt, manualDecisionAt:args.manualDecisionAt,
      lateEventId:args.lateEventId, lateEventAt:args.lateEventAt, stateSnapshot:args.stateSnapshot, ownerAccountId:args.ownerAccountId, readGeneration:args.readGeneration, dueAt:now };
    if (existing) {
      if (existing.readGeneration <= args.readGeneration) await ctx.db.patch(existing._id, alert);
    } else await ctx.db.insert("didit_reconcile_alerts", alert);
    if (args.readGeneration === booking!.diditReadGeneration) {
      await ctx.db.patch(args.bookingId, { diditReconciledAt:Math.max(booking!.diditReconciledAt ?? 0, now) });
    }
    return true;
  },
});

export const flagDiditProcessingFailure = internalMutation({
  args:{bookingId:v.id("bookings"),sessionId:v.string(),sweepGeneration:v.optional(v.number()),reason:v.optional(v.literal("missing_decision_time")),
    replayFence:v.optional(v.object({inboxId:v.id("didit_webhook_inbox"),generation:v.number(),sourceEventId:v.string(),sourceEventAt:v.number()})),
    expectedReuseSource:v.optional(v.object({eventId:v.union(v.string(),v.null()),eventAt:v.union(v.number(),v.null()),
      manualDecisionAt:v.union(v.number(),v.null()),verifiedAt:v.number()}))},
  handler:async(ctx,{bookingId,sessionId,sweepGeneration,expectedReuseSource,reason,replayFence})=>{
    if(replayFence){
      const replay=await ctx.db.get(replayFence.inboxId);
      if(!Number.isSafeInteger(replayFence.generation)||!replay||replay.status!=="processing"||
        replay.generation!==replayFence.generation||(replay.leaseUntil??0)<=Date.now()||
        replay.sessionId!==sessionId||replay.vendorData!==`dbc-booking-${bookingId}`||
        replay.eventId!==replayFence.sourceEventId||replay.eventAt!==replayFence.sourceEventAt)return;
      // The replay worker emits one durable alert after repeated failures and
      // clears it on recovery. Avoid a second daily live-webhook alert here.
      if (!reason) return;
    }
    if (sweepGeneration !== undefined && !(await currentDiditSweep(ctx, sweepGeneration))) return;
    const booking=await ctx.db.get(bookingId);
    if(!booking||booking.verificationProvider!=="didit"||booking.diditSessionId!==sessionId)return;
    if(expectedReuseSource && ((booking.diditEventId??null)!==expectedReuseSource.eventId ||
      (booking.diditEventAt??null)!==expectedReuseSource.eventAt || (booking.diditManualDecisionAt??null)!==expectedReuseSource.manualDecisionAt ||
      booking.idVerifiedAt!==expectedReuseSource.verifiedAt))return;
    const account=await accountForRental(ctx,booking);
    await queueOwnerNotification(ctx,{eventKey:`didit-processing-failed:${bookingId}:${sessionId}:${reason ? `${reason}:` : ""}${Math.floor(Date.now()/86400000)}`,kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,
      title:reason === "missing_decision_time" ? "Verification date needs checking" : "Verification update needs attention",
      body:reason === "missing_decision_time" ? "Didit reports an approval without a decision time. Check the verification date before relying on a 90-day badge." : "Verification processing could not complete. Open the rental and check its status."});
  },
});

export const flagCheckoutSessionFailure = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_payment" || booking.stripeCheckoutSessionId) return;
    const eventKey = `checkout-session-failed:${bookingId}`;
    if (await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", eventKey)).first()) return;
    const window = Math.floor(Date.now() / 900000);
    const allowed = await bump(ctx, "checkout-session-alerts", 10, 900000);
    if (!allowed.allowed) {
      await queueOwnerNotification(ctx, { eventKey: `checkout-session-failures:${window}`, kind: "checkout_failure", bookingId, title: "Multiple checkouts need attention", body: "Checkout sessions could not be opened. Check payment-provider health and pending rentals before retrying." });
      return;
    }
    await queueOwnerNotification(ctx, { eventKey, kind: "checkout_failure", ...(booking.accountAccessRequired === false && booking.accountId ? { accountId: booking.accountId } : {}), bookingId, title: "Checkout could not open", body: "The payment page could not be confirmed. Check the provider and rental before advising a retry." });
  },
});

export const flagDiditWebhookRejection = internalMutation({
  args:{reason:v.union(v.literal("configuration"),v.literal("signature"),v.literal("timestamp"),v.literal("provider_context"),v.literal("payload"),v.literal("booking_binding")),
    bookingId:v.optional(v.string()),sessionRef:v.optional(v.string()),eventRef:v.optional(v.string()),providerStatus:v.optional(v.string())},
  handler:async(ctx,{reason,bookingId,sessionRef,eventRef,providerStatus})=>{
    const window=Math.floor(Date.now()/3600000);
    const normalizedBookingId=bookingId?ctx.db.normalizeId("bookings",bookingId):null;
    const booking=normalizedBookingId?await ctx.db.get(normalizedBookingId):null;
    const account=booking?await accountForRental(ctx,booking):null;
    const body = reason === "booking_binding"
      ? `A signed Didit callback did not match the current booking/session. No renter verification state was changed.${providerStatus?` Provider status: ${providerStatus}.`:""}${sessionRef?` Session ref: ${sessionRef}.`:""}${eventRef?` Event ref: ${eventRef}.`:""} Check this rental’s current Didit session; paid pending rentals are reconciled from Didit automatically.`
      : `A Didit callback was rejected (${reason}). No renter verification state was changed. Check the Didit webhook configuration and Convex logs.`;
    await queueOwnerNotification(ctx,{eventKey:`didit-webhook-rejected:${reason}:${normalizedBookingId??"global"}:${window}`,kind:"verification_failure",
      ...(account?{accountId:account._id}:{}),...(normalizedBookingId?{bookingId:normalizedBookingId}:{}),title:"Didit webhook rejected",body});
  },
});

export const flagDiditOpeningFailure = internalMutation({
  args: {bookingId:v.id("bookings"),sessionId:v.optional(v.string())},
  handler: async (ctx,{bookingId,sessionId}) => {
    const booking=await ctx.db.get(bookingId);
    if(!booking||noHandoverClosureBlocksRentalTransition(booking)||booking.verificationProvider!=="didit"||!verificationBookingOpen(booking.status)||
      booking.diditSessionId!==sessionId||!verificationSessionCanOpen(booking))return;
    const account=await accountForRental(ctx,booking);
    await queueOwnerNotification(ctx,{
      eventKey:`didit-opening-failed:${bookingId}:${Math.floor(Date.now()/900000)}:${booking.verificationEvidenceRevision ?? 0}`,
      kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,title:"Verification could not open",
      body:"The renter could not open their Didit link. Open the rental to see their current verification status.",
    });
  },
});

export const setIdentity = fencedInternalMutation({
  args: {
    bookingId: v.id("bookings"),
    expectedSessionId: v.string(),
    token:v.optional(v.string()),
    checkoutSessionId:v.optional(v.string()),
    status: v.string(),
  },
  handler: async (ctx, { bookingId, expectedSessionId, token, checkoutSessionId, status }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || !isLegacyStripeIdentity(booking)) throw Error("Stripe Identity is not available for this rental.");
    if (!expectedSessionId || booking.stripeIdentitySessionId !== expectedSessionId) throw Error("Stripe Identity session changed. Refresh the rental and try again.");
    if (!["confirmed","active"].includes(booking.status) || !await legacyIdentityAccessAllowed(ctx,booking,token,checkoutSessionId)) throw Error("Stripe Identity is not available for this rental.");
    const prev = booking.idVerifyStatus ?? "required";
    const verifiedAt = status === "verified" ? (prev === "verified" ? booking.idVerifiedAt : Date.now()) : undefined;
    const calculatedExpiry = verifiedAt != null ? verifiedAt + VERIFICATION_REUSE_DAYS * 86400000 : undefined;
    const verificationExpiresAt = prev === "verified" && calculatedExpiry != null && Number.isFinite(booking.verificationExpiresAt)
      ? Math.min(calculatedExpiry, booking.verificationExpiresAt!) : calculatedExpiry;
    const patch: any = { idVerifyStatus: status, idVerifiedAt: verifiedAt, verificationExpiresAt };
    await ctx.db.patch(bookingId, patch);
    if (status === "verified") await markAccountVerified(ctx, bookingId);
    else await revokeReuse(ctx, bookingId);
    await verificationUpdateMessage(ctx, bookingId, prev, status);
    if (status !== prev && ["verified", "requires_input", "canceled"].includes(status))
      await queueRentalEmail(ctx,bookingId,"verification",{verificationStatus:status});
  },
});

async function diditSourceHasDependentRentals(ctx:any,booking:any){
  if(!booking?._id)return false;
  const [reused,retained]=await Promise.all([
    ctx.db.query("bookings").withIndex("by_verification_reused",(q:any)=>q.eq("verificationReusedFrom",booking._id)).first(),
    ctx.db.query("verification_archive_links").withIndex("by_source_booking",(q:any)=>q.eq("sourceBookingId",booking._id)).first(),
  ]);
  return !!reused||!!retained;
}

export const adminRequestDiditRestart = fencedMutation({
  args:{token:v.string(),bookingId:v.id("bookings"),reason:v.string(),expectedSessionId:v.string(),expectedEventId:v.union(v.string(),v.null()),expectedEventAt:v.union(v.number(),v.null())},
  handler:async(ctx,args)=>{
    const reason=args.reason.trim();
    if(reason.length<5||reason.length>400)throw Error("Enter a reason between 5 and 400 characters.");
    if(process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") await assertAdminScopeSession(ctx,args.token,"verification:write");
    else await assertAdmin(ctx,args.token,"bookings.adminRequestDiditRestart",{entityId:String(args.bookingId),reason});
    const booking=await ctx.db.get(args.bookingId);
    if(!booking||booking.status!=="pending_verification"||booking.verificationProvider!=="didit"||!booking.diditSessionId||booking.diditSessionId!==args.expectedSessionId||(booking.diditEventId??null)!==args.expectedEventId||(booking.diditEventAt??null)!==args.expectedEventAt||!verificationCanStart(booking)||!hasValidPaidCheckoutTimestamp(booking)||booking.diditCreationUnknown||booking.diditSessionClaim||booking.diditReviewClaim||booking.diditRecoveredUnusedSessionId||await diditSourceHasDependentRentals(ctx,booking))throw Error("This verification changed or cannot safely be restarted. Refresh the case.");
    if(!canRequestFreshDiditSession(booking))throw Error("Only an expired or abandoned Didit session can be restarted. Refresh the case first.");
    const account=await accountForRental(ctx,booking);
    if(!account||account.blockedAt!=null||!await verificationReuseOwnerMatches(ctx,booking))throw Error("The renter account needs review before restarting verification.");
    const current=booking.diditRestartIntent;
    if(current?.sessionId===booking.diditSessionId&&current.eventId===(booking.diditEventId??null)&&current.eventAt===(booking.diditEventAt??null)) return {requested:true,alreadyRequested:true};
    const requestedAt = Date.now();
    await ctx.db.patch(args.bookingId,{diditRestartIntent:{sessionId:booking.diditSessionId,eventId:booking.diditEventId??null,eventAt:booking.diditEventAt??null,reason,requestedAt}});
    await postRentalMessage(ctx,{accountId:account._id,bookingId:args.bookingId,sender:"system",text:`The team requested a fresh verification. [Open verification](/account/verification/${args.bookingId}) to continue.`,
      meta:{kind:"verification_restart_requested",requestedAt}});
    await queueRentalEmail(ctx, args.bookingId, "verification", { verificationStatus: "restart_requested", recipientEmail: account.email });
    return {requested:true,alreadyRequested:false};
  },
});

/** Clear stale Didit tracking flags without weakening verification provenance. */
export const adminResetStaleDiditState = fencedMutation({
  args: { token: v.string(), bookingId: v.id("bookings"), reason: v.string() },
  handler: async (ctx, args) => {
    const reason = args.reason.trim();
    if (reason.length < 5 || reason.length > 400) throw Error("Enter a reason between 5 and 400 characters.");
    const auditReset = async () => {
      if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") {
        await assertAdminScopeSession(ctx, args.token, "verification:write");
        await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: "bookings.adminResetStaleDiditState", entityId: String(args.bookingId), reason });
      } else {
        await assertAdmin(ctx, args.token, "bookings.adminResetStaleDiditState", { entityId: String(args.bookingId), reason });
      }
    };
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") {
      await assertAdminScopeSession(ctx, args.token, "verification:write");
    } else {
      await assertAdmin(ctx, args.token, "bookings.adminResetStaleDiditState", { entityId: String(args.bookingId), reason });
    }
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || booking.verificationProvider !== "didit") throw Error("This rental is not using Didit verification.");
    const patch: Record<string, undefined> = {};
    const cleared: string[] = [];
    const unavailableKeyNotice = "Didit approved the identity, but cross-account identity matching is unavailable.";
    if (booking.identityRiskNotice === unavailableKeyNotice && booking.diditPersonKeySessionId === booking.diditSessionId && /^[a-f0-9]{64}$/.test(booking.renterPersonKey ?? "")) {
      patch.identityRiskNotice = undefined;
      cleared.push("stale_identity_advisory");
    }
    if (staleVerificationReuseNote(booking.verificationNote, booking.idVerifyStatus, booking.diditProviderPendingRevision != null)) {
      patch.verificationNote = undefined;
      cleared.push("stale_reuse_note");
    }
    const now = Date.now();
    if (booking.diditSessionClaim && typeof booking.diditSessionClaim.leaseUntil === "number" && booking.diditSessionClaim.leaseUntil <= now) {
      patch.diditSessionClaim = undefined;
      cleared.push("stale_session_claim");
    }
    if (booking.diditReviewClaim && !booking.diditReviewClaim.outcomeUnknown && typeof booking.diditReviewClaim.startedAt === "number" && now - booking.diditReviewClaim.startedAt > 15 * 60_000) {
      patch.diditReviewClaim = undefined;
      cleared.push("stale_review_claim");
    }
    if (!cleared.length) return { reset: false, cleared };
    await ctx.db.patch(args.bookingId, patch);
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") await auditReset();
    return { reset: true, cleared };
  },
});

/** Bind a Didit session to the paid booking before any result can be accepted. */
export const setDiditSession = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string(), previousSessionId: v.optional(v.string()), claimId: v.optional(v.string()), recovered: v.optional(v.boolean()), deferred: v.optional(v.boolean()) },
  handler: async (ctx, { bookingId, sessionId, previousSessionId, claimId, recovered, deferred }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || noHandoverClosureBlocksRentalTransition(b) || b.verificationProvider !== "didit" || !verificationBookingOpen(b.status) ||
        !verificationSessionCanOpen(b)) return false;
    if (b.diditRestartIntent && !hasCurrentDiditRestartIntent(b)) return false;
    if (b.status === "pending_verification" && (typeof b.checkoutPaidAt !== "number" || !Number.isSafeInteger(b.checkoutPaidAt) || b.checkoutPaidAt <= 0)) return false;
    if (b.diditSessionId !== previousSessionId && b.diditSessionId !== sessionId) return false;
    if (b.diditSessionId !== sessionId && await diditSourceHasDependentRentals(ctx,b)) return false;
    const account = b.accountId ? await ctx.db.get(b.accountId) : null;
    if (account?.blockedAt != null) return false;
    if (b.accountId && b.accountAccessRequired === false && (!account || !await verificationReuseOwnerMatches(ctx, b))) return false;
    const activeClaim = account?.activeDiditVerification;
    const recoveryMatches = recovered === true && b.diditCreationUnknown === true && !!claimId && b.diditCreationAttemptId === claimId;
    const deferredMatches = deferred === true && !b.diditSessionId && b.diditRecoveredUnusedSessionId === sessionId &&
      !b.diditCreationUnknown && !!claimId && activeClaim?.bookingId === bookingId && activeClaim.claimId === claimId && !activeClaim.sessionId;
    if (deferred && !deferredMatches) return false;
    if (recovered && !recoveryMatches) return false;
    if ((b.accountAccessRequired !== false || !b.accountId) && b.diditSessionId !== sessionId &&
        (!claimId || b.diditSessionClaim?.claimId !== claimId || (!recoveryMatches && b.diditSessionClaim.leaseUntil <= Date.now()))) return false;
    if (b.accountId && b.accountAccessRequired === false && b.diditSessionId !== sessionId && (!claimId || activeClaim?.bookingId !== bookingId || activeClaim.claimId !== claimId ||
        (!recoveryMatches && !deferredMatches && (activeClaim.leaseUntil ?? 0) <= Date.now()) || activeClaim.sessionId)) return false;
    if (!b.diditSessionId && !previousSessionId) {
      const candidate = await potentialVerificationReuse(ctx, bookingId);
      if (candidate) {
        if (deferredMatches) return false;
        try {
          await assertVerificationArchive(ctx, candidate.source);
        } catch {
          return false;
        }
        await ctx.db.patch(bookingId, { diditCreationUnknown: undefined, diditCreationAttemptId: undefined, diditRecoveredUnusedSessionId: sessionId });
        await ctx.scheduler.runAfter(0, internal.didit.reuseVerification, { bookingId });
        return false;
      }
    }
    if (b.diditSessionId !== sessionId) {
      const previousStatus = b.idVerifyStatus;
      const expiredVerificationNeedsRefresh = (verificationValidUntil(b) ?? 0) <= Date.now() || !verificationCoversPickups(b) || verificationProposalStillValid(b) ||
        b.verificationNote === "Your verification expired. Complete a new check before handover.";
      const previouslyApprovedDiditIdentity = expiredVerificationNeedsRefresh && b.idVerificationSource === "didit" &&
        /^[a-f0-9]{64}$/.test(b.renterPersonKey ?? "") && Number.isFinite(b.idVerifiedAt) &&
        b.identityRiskNotice !== "The verified person could not be linked to the rental identity record." &&
        b.identityRiskNotice !== "Didit approved the identity, but cross-account identity matching is unavailable." &&
        (["identity", "selfie", "address"] as const).every(key => b.verificationChecks?.[key] === "approved");
      await retainVerificationArchiveLink(ctx,b);
      await ctx.db.patch(bookingId, {
        diditSessionId: sessionId,
        diditRestartIntent: undefined,
        diditProviderStatus: undefined,
        diditSessionClaim: undefined,
        diditCreationUnknown: undefined,
        diditCreationAttemptId: undefined,
        diditRecoveredUnusedSessionId: undefined,
        verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
        verificationFreshRequired: undefined,
        verificationRenewalProposal: undefined,
        verificationInProgressFrom: undefined,
        ...(previouslyApprovedDiditIdentity && !b.identityMatchSameAccountSourceBookingId ? { identityMatchSameAccountSourceBookingId: b._id } : {}),
        verificationChecks: undefined,
        idVerifiedAt: undefined,
        verificationExpiresAt: undefined,
        documentExpiresAt: undefined,
        verificationReusedFrom: undefined,
        idVerificationSource: undefined,
        verificationNote: undefined,
        diditEventId: undefined,
        diditEventAt: undefined,
        diditSessionApprovalSeen: undefined,
        diditSessionApprovedAtTrusted: undefined,
        diditConfirmedUndatedApproval: undefined,
        diditSessionApprovedAt: undefined,
        diditDecisionAt: undefined,
        diditManualDecisionAt: undefined,
        diditManualApprovalAt: undefined,
        diditManualApprovalEventId: undefined,
        diditManualApprovalSessionId: undefined,
        diditReconciledAt: undefined,
        diditProgressReadAt: undefined,
        idVerifyStatus: "processing",
        verificationUpdatedAt: Date.now(),
      });
      if (account && activeClaim?.bookingId === bookingId && activeClaim.claimId === claimId)
        await ctx.db.patch(account._id, { activeDiditVerification: { bookingId, claimId, sessionId } });
      await queueRmv2Sync(ctx, bookingId);
      await verificationUpdateMessage(ctx, bookingId, previousStatus, "processing");
    }
    return true;
  },
});

const DIDIT_SESSION_CLAIM_MS = 5 * 60 * 1000;
export const claimDiditSessionSlot = internalMutation({
  args: { bookingId: v.id("bookings"), claimId: v.string(), previousSessionId: v.optional(v.string()), protocolVersion: v.optional(v.literal(1)) },
  handler: async (ctx, { bookingId, claimId, previousSessionId, protocolVersion }) => {
    const booking = await ctx.db.get(bookingId), now = Date.now();
    if (!booking || noHandoverClosureBlocksRentalTransition(booking) || booking.verificationProvider !== "didit" || !verificationBookingOpen(booking.status) ||
        booking.diditSessionId !== previousSessionId || !verificationSessionCanOpen(booking, now) ||
        booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking, now))
      return { kind: "unavailable" as const };
    const linkedAccount = booking.accountId ? await ctx.db.get(booking.accountId) : null;
    if (!linkedDiditOwnerAvailable(booking, linkedAccount)) return { kind: "unavailable" as const };
    if (booking.diditRestartIntent && !hasCurrentDiditRestartIntent(booking)) {
      const claim = booking.accountAccessRequired === false && booking.accountId
        ? linkedAccount?.activeDiditVerification?.bookingId === bookingId ? linkedAccount.activeDiditVerification : null
        : booking.diditSessionClaim;
      if (booking.diditCreationUnknown || booking.diditRecoveredUnusedSessionId ||
          (claim?.claimId && !("sessionId" in claim && claim.sessionId) && (claim.protocolVersion !== 1 || (claim.leaseUntil ?? 0) > now)))
        return {kind:"unavailable" as const};
      await ctx.db.patch(bookingId, {diditRestartIntent: undefined});
    }
    if (await diditSourceHasDependentRentals(ctx,booking)) return {kind:"dependent_source" as const};
    if (booking.diditCreationUnknown) return { kind: "uncertain" as const, ...(booking.diditCreationAttemptId ? { attemptId: booking.diditCreationAttemptId } : {}) };
    if (checkoutLocalStockNeedsReview(booking) && !booking.diditRecoveredUnusedSessionId && !booking.verificationInProgressFrom) return { kind:"unavailable" as const };
    if(conflictingDiditAccountClaim(linkedAccount,"booking"))return {kind:"busy" as const};
    if(linkedAccount){
      const guestReuseEnabled = guestVerificationReuseEnabled();
      const rememberWaitingSource = async (source: Doc<"bookings"> | null) => {
        if (guestReuseEnabled && source && !booking.diditSessionId && !booking.verificationFreshRequired &&
            booking.verificationInProgressFrom !== source._id && await verificationReuseTargetAttested(ctx,booking) &&
            await linkedPaidDiditSourceOpen(ctx,source,linkedAccount,now))
          await ctx.db.patch(bookingId,{verificationInProgressFrom:source._id});
      };
      const conflict=await guestDiditConflict(ctx,linkedAccount,bookingId,true,!guestReuseEnabled);
      if (conflict) {
        if (conflict === "overflow" || !guestReuseEnabled) return {kind:"busy" as const};
        await rememberWaitingSource(await ctx.db.get(conflict as Id<"bookings">));
        return {kind:"waiting" as const,sourceBookingId:conflict};
      }
      if (booking.accountAccessRequired === true && booking.verificationInProgressFrom) {
        const source = await ctx.db.get(booking.verificationInProgressFrom);
        if (guestReuseEnabled && source && await verificationReuseTargetAttested(ctx,booking) &&
            await linkedPaidDiditSourceOpen(ctx,source,linkedAccount,now))
          return {kind:"waiting" as const,sourceBookingId:source._id};
        await ctx.db.patch(bookingId, {verificationInProgressFrom:undefined});
      }
      if(booking.accountAccessRequired===true && linkedAccount.activeDiditVerification && linkedAccount.activeDiditVerification.bookingId!==bookingId){
        const active=linkedAccount.activeDiditVerification;
        const source=await ctx.db.get(active.bookingId);
        const expiredUndispatched=active.protocolVersion===1 && !!active.claimId && !active.sessionId && Number.isSafeInteger(active.leaseUntil) && active.leaseUntil!<=now &&
          !!source && source.accountId===linkedAccount._id && !source.diditSessionId && !source.diditCreationUnknown && !source.diditRecoveredUnusedSessionId;
        const closedSource=source?.accountId===linkedAccount._id && !!active.sessionId && diditNoHandoverSourceRetired(source,active.sessionId);
        if(!expiredUndispatched && !closedSource) {
          if (source?.accountId === linkedAccount._id && verificationBookingOpen(source.status) &&
              !hasValidPaidCheckoutTimestamp(source, now)) return {kind:"busy" as const};
          await rememberWaitingSource(source);
          return {kind:"waiting" as const,sourceBookingId:active.bookingId};
        }
        await ctx.db.patch(linkedAccount._id,{activeDiditVerification:undefined});
      }
    }
    if (booking.accountAccessRequired !== false || !booking.accountId) {
      const claim = booking.diditSessionClaim;
      if (claim && claim.leaseUntil > now)
        return { kind: claim.claimId === claimId ? "owner" as const : "busy" as const };
      if (claim && claim.protocolVersion !== 1)
        return { kind: "uncertain" as const, attemptId: claim.claimId };
      if(linkedAccount)await recordGuestDiditFence(ctx,linkedAccount._id,bookingId);
      await ctx.db.patch(bookingId, { diditSessionClaim: { claimId, leaseUntil: now + DIDIT_SESSION_CLAIM_MS, ...(protocolVersion === 1 ? {protocolVersion:1 as const} : {}) } });
      return { kind: "owner" as const };
    }
    const account = linkedAccount;
    if (!account || !await diditSessionOwnerAllowed(ctx, booking, account))
      return { kind: "unavailable" as const };

    const linkedSource = booking.verificationInProgressFrom ? await ctx.db.get(booking.verificationInProgressFrom) : null;
    if (linkedSource && await linkedPaidDiditSourceOpen(ctx, linkedSource, account, now))
      return { kind: "waiting" as const, sourceBookingId: linkedSource._id };
    if (booking.verificationInProgressFrom)
      await ctx.db.patch(bookingId, { verificationInProgressFrom: undefined });

    const active = account.activeDiditVerification;
    if (active) {
      const source = await ctx.db.get(active.bookingId);
      if ((!source || verificationBookingOpen(source.status) && !source.cancellationDecision && !source.returnDecision &&
          (source.idVerifyStatus !== "rejected" || source.diditCreationUnknown || source.diditRecoveredUnusedSessionId)) && active.claimId && !active.sessionId &&
          (active.protocolVersion !== 1 || source?.diditCreationUnknown || source?.diditRecoveredUnusedSessionId || (active.leaseUntil ?? 0) > now)) {
        if (active.bookingId === bookingId) {
          if (active.claimId === claimId && (active.leaseUntil ?? 0) > now && !source?.diditCreationUnknown) return { kind: "owner" as const };
          if (active.protocolVersion === 1 && (active.leaseUntil ?? 0) > now && !source?.diditCreationUnknown && !source?.diditRecoveredUnusedSessionId) return { kind: "busy" as const };
          return { kind: "uncertain" as const, attemptId: active.claimId };
        }
        if (source && paidVerificationSourceOpen(source, account._id, now))
          await ctx.db.patch(bookingId, { verificationInProgressFrom: source._id });
        return { kind: "waiting" as const, sourceBookingId: active.bookingId };
      }
      const activeSessionMatches = !!source?.diditSessionId &&
        (!active.sessionId || active.sessionId === source.diditSessionId);
      if (source?.accountId === account._id && activeSessionMatches && verificationBookingOpen(source.status) &&
          !hasValidPaidCheckoutTimestamp(source, now)) return { kind: "busy" as const };
      const activeClaimIsLive = !active.sessionId && typeof active.claimId === "string" &&
        (source?.diditCreationUnknown === true || !!source?.diditRecoveredUnusedSessionId || Number.isSafeInteger(active.leaseUntil) && active.leaseUntil! > now);
      if (source && paidVerificationSourceOpen(source, account._id, now) && (activeSessionMatches || activeClaimIsLive)) {
        if (source._id === bookingId) {
          if (activeClaimIsLive) return { kind: active.claimId === claimId ? "owner" as const : "busy" as const };
          if (source._id === bookingId && previousSessionId && source.diditSessionId === previousSessionId) {
            await ctx.db.patch(account._id, { activeDiditVerification: { bookingId, claimId, leaseUntil: now + DIDIT_SESSION_CLAIM_MS, ...(protocolVersion === 1 ? {protocolVersion:1 as const} : {}) } });
            return { kind: "owner" as const };
          }
          return { kind: "busy" as const };
        }
        await ctx.db.patch(bookingId, { verificationInProgressFrom: source._id });
        return { kind: "waiting" as const, sourceBookingId: source._id };
      }
      await ctx.db.patch(account._id, { activeDiditVerification: undefined });
    }

    const legacySource = await findActiveDiditSource(ctx, account._id, now);
    if (legacySource === DIDIT_SOURCE_SCAN_INCOMPLETE) return { kind: "busy" as const };
    if (legacySource) {
      if (legacySource._id === bookingId && previousSessionId === legacySource.diditSessionId) {
        await ctx.db.patch(account._id, { activeDiditVerification: { bookingId, claimId, leaseUntil: now + DIDIT_SESSION_CLAIM_MS, ...(protocolVersion === 1 ? {protocolVersion:1 as const} : {}) } });
        return { kind: "owner" as const };
      }
      await ctx.db.patch(account._id, { activeDiditVerification: { bookingId: legacySource._id, sessionId: legacySource.diditSessionId } });
      await ctx.db.patch(bookingId, { verificationInProgressFrom: legacySource._id });
      return { kind: "waiting" as const, sourceBookingId: legacySource._id };
    }

    await ctx.db.patch(account._id, {
      activeDiditVerification: { bookingId, claimId, leaseUntil: now + DIDIT_SESSION_CLAIM_MS, ...(protocolVersion === 1 ? {protocolVersion:1 as const} : {}) },
    });
    return { kind: "owner" as const };
  },
});

export const releaseDiditSessionClaim = internalMutation({
  args: { bookingId: v.id("bookings"), claimId: v.string() },
  handler: async (ctx, { bookingId, claimId }) => {
    const booking = await ctx.db.get(bookingId), account = booking?.accountId ? await ctx.db.get(booking.accountId) : null;
    if (booking?.diditCreationUnknown || booking?.diditRecoveredUnusedSessionId) return false;
    if (booking?.diditSessionClaim?.claimId === claimId) {
      if (booking.diditSessionClaim.protocolVersion !== 1) return false;
      await ctx.db.patch(bookingId, { diditSessionClaim: undefined });
      return true;
    }
    if (account?.activeDiditVerification?.bookingId === bookingId && account.activeDiditVerification.claimId === claimId &&
        !account.activeDiditVerification.sessionId && !!booking) {
      if (account.activeDiditVerification.protocolVersion !== 1) return false;
      await ctx.db.patch(account._id, { activeDiditVerification: booking.diditSessionId
        ? { bookingId, sessionId: booking.diditSessionId }
        : undefined });
      return true;
    }
    return false;
  },
});

export const markDiditSessionCreationUnknown = internalMutation({
  // Existing in-flight workers still validate the current account and active claim.
  args: { bookingId: v.id("bookings"), claimId: v.string(), expectedSnapshot: v.optional(v.string()) },
  handler: async (ctx, { bookingId, claimId, expectedSnapshot }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || noHandoverClosureBlocksRentalTransition(booking) || booking.verificationProvider !== "didit" ||
        checkoutLocalStockNeedsReview(booking) || booking.diditCreationUnknown || !verificationSessionCanOpen(booking) ||
        (booking.diditRestartIntent && !hasCurrentDiditRestartIntent(booking))) return false;
    const account = booking.accountId ? await ctx.db.get(booking.accountId) : null;
    if (!await diditSessionOwnerAllowed(ctx, booking, account)) return false;
    const claim = booking.accountAccessRequired === false && booking.accountId
      ? account?.activeDiditVerification?.bookingId === bookingId ? account.activeDiditVerification : null
      : booking.diditSessionClaim;
    if (!claim || claim.claimId !== claimId || (claim.leaseUntil ?? 0) <= Date.now()) return false;
    if (expectedSnapshot !== undefined) {
      const customer = !booking.agreementName && booking.customerId ? await ctx.db.get(booking.customerId) : null;
      const currentSnapshot = await diditCreationSnapshot({
        ...booking,
        renterName: booking.agreementName || customer?.name,
      });
      if (currentSnapshot !== expectedSnapshot) return false;
    }
    await ctx.db.patch(bookingId, { diditCreationUnknown: true, diditCreationAttemptId: claimId, diditCreationRecoveryRequestedAt: Date.now() });
    await ctx.scheduler.runAfter(60_000, internal.didit.recoverUnknownCreation, { bookingId, claimId, attempt: 0 });
    return true;
  },
});

export const requestDiditCreationRecovery = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.diditCreationUnknown !== true || !booking.diditCreationAttemptId ||
        (booking.diditCreationRecoveryRequestedAt ?? 0) > Date.now() - 65 * 60_000) return;
    await ctx.db.patch(bookingId, { diditCreationRecoveryRequestedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.didit.recoverUnknownCreation, { bookingId, claimId: booking.diditCreationAttemptId, attempt: 0 });
  },
});

export const flagDiditCreationUnknown = internalMutation({
  args: { bookingId: v.id("bookings"), claimId: v.string() },
  handler: async (ctx, { bookingId, claimId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.diditCreationUnknown !== true || booking.diditCreationAttemptId !== claimId) return;
    const account = await accountForRental(ctx, booking);
    await queueOwnerNotification(ctx, { eventKey: `didit-creation-unknown:${bookingId}:${claimId}`, kind: "verification_failure",
      ...(account ? { accountId: account._id } : {}), bookingId, title: "Verification link needs attention",
      body: "The verification provider did not confirm whether a link was created. Check the provider case before opening another verification." });
  },
});

export const releaseVerificationDependents = internalMutation({
  args: { sourceBookingId: v.id("bookings"), sessionId: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceBookingId);
    if (!source || source.diditSessionId !== args.sessionId || source.idVerifyStatus !== "rejected" ||
        (source.diditReviewClaim?.decision === "renter-resubmit" && source.diditReviewClaim.outcomeUnknown === true) ||
        source.verificationProvider !== "didit") return;
    const page = await ctx.db.query("bookings")
      .withIndex("by_verification_in_progress_from", (q: any) => q.eq("verificationInProgressFrom", source._id))
      .paginate({ numItems: 50, cursor: args.cursor, maximumRowsRead: 50 });
    for (const dependent of page.page) {
      if (dependent.verificationInProgressFrom === source._id && dependent.idVerifyStatus !== "verified")
        await ctx.db.patch(dependent._id, { verificationInProgressFrom: undefined, verificationNote: "The other rental’s verification was not approved. You can complete verification separately for this rental.", verificationUpdatedAt: Date.now() });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bookings.releaseVerificationDependents, { ...args, cursor: page.continueCursor });
  },
});

export const adminAllowLateVerification = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), reason: v.string() },
  handler: async (ctx, { token, bookingId, reason }) => {
    const recordedReason = reason.trim();
    if (recordedReason.length < 5 || recordedReason.length > 400)
      throw new Error("Record a short reason (5–400 characters) before allowing late verification.");
    await assertAdmin(ctx, token, "bookings.adminAllowLateVerification", { entityId: String(bookingId), reason: recordedReason });
    const booking = await ctx.db.get(bookingId);
    const now = Date.now();
    assertNoHandoverClosureAllowsRentalTransition(booking);
    const deadline = booking ? verificationDeadlineAt(booking) : null;
    if (!booking || booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
        (!booking.diditSessionId && !(booking.diditCreationUnknown && booking.diditCreationAttemptId)) ||
        !hasValidPaidCheckoutTimestamp(booking, now) ||
        booking.cancellationDecision || booking.returnDecision || deadline === null || deadline > now)
      throw new Error("Only this paid Didit rental can be reopened after its verification window has passed.");
    const alreadyAllowed = hasValidVerificationLateOverride(booking, now);
    if (!alreadyAllowed) await ctx.db.patch(bookingId, { verificationLateOverrideAt: now, verificationLateOverrideReason: recordedReason });
    if (booking.diditCreationUnknown && booking.diditCreationAttemptId)
      await ctx.scheduler.runAfter(0, internal.didit.recoverUnknownCreation, { bookingId, claimId: booking.diditCreationAttemptId, attempt: 0 });
    else await ctx.scheduler.runAfter(0, internal.didit.reconcileLateVerificationOverride, { bookingId });
    return { allowed: true, alreadyAllowed };
  },
});

async function currentDiditSweep(ctx: any, generation: number) {
  const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", (q: any) => q.eq("key", "open-sessions")).unique();
  return state?.generation === generation && state.phase === "dispatch";
}

async function resolveDiditReviewAlerts(ctx: any, bookingId: any, through = Date.now(), expectedRevision?: number) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.idVerifyStatus === "manual_review" || expectedRevision !== undefined && booking.verificationEvidenceRevision !== expectedRevision) return;
  const revision = booking.verificationEvidenceRevision;
  let more = false;
  const featureConcern = (["identity", "selfie", "address"] as const).some(key =>
    (booking.idVerifyStatus === "processing" ? ["requires_input", "review", "rejected"] : booking.idVerifyStatus === "requires_input" ? ["review", "rejected"] : []).includes(booking.verificationChecks?.[key] ?? ""));
  for (const title of ["Didit review needed", "Verification needs review", ...(!featureConcern ? ["Didit check needs attention"] : [])]) {
    const alerts = await ctx.db.query("admin_notifications")
      .withIndex("by_booking_kind_read_title_created", (q: any) => q.eq("bookingId", bookingId)
        .eq("kind", "verification_failure").eq("read", false).eq("title", title).lte("createdAt", through))
      .take(101);
    for (const alert of alerts.slice(0, 100)) await ctx.db.patch(alert._id, { read: true });
    if (alerts.length > 100) more = true;
  }
  if (more && revision !== undefined) await ctx.scheduler.runAfter(0, internal.bookings.continueDiditReviewAlertCleanup, { bookingId, through, expectedRevision: revision });
}

export const continueDiditReviewAlertCleanup = internalMutation({
  args: { bookingId: v.id("bookings"), through: v.number(), expectedRevision: v.number() },
  handler: async (ctx, { bookingId, through, expectedRevision }) => resolveDiditReviewAlerts(ctx, bookingId, through, expectedRevision),
});

function diditDiscrepancyKey(rows: { feature: string; state: string }[] | undefined) {
  return JSON.stringify([...(rows ?? [])].map(row => [row.feature, row.state]).sort());
}

/** Provider result fields, without the sweep's fresh event id or reconcile clock. */
function diditProviderResultFingerprint(parts: {
  status: string;
  providerStatus: string | null;
  checks: { identity?: string; selfie?: string; address?: string } | null;
  discrepancies: { feature: string; state: string }[] | undefined;
  note: string | null;
  documentExpiresAt: number | null;
  decisionAt: number | null;
  verifiedAt: number | null;
  expiresAt: number | null;
  approvedAt: number | null;
  personKey: string | null;
  manualApproval: boolean;
}) {
  const checks = parts.checks
    ? { identity: parts.checks.identity ?? null, selfie: parts.checks.selfie ?? null, address: parts.checks.address ?? null }
    : null;
  return JSON.stringify({
    status: parts.status, providerStatus: parts.providerStatus, checks,
    discrepancies: diditDiscrepancyKey(parts.discrepancies), note: parts.note,
    documentExpiresAt: parts.documentExpiresAt, decisionAt: parts.decisionAt, verifiedAt: parts.verifiedAt,
    expiresAt: parts.expiresAt, approvedAt: parts.approvedAt, personKey: parts.personKey, manualApproval: parts.manualApproval,
  });
}

/**
 * Hourly sweeps re-read Didit with a new event id. When nothing in the provider
 * result changed, setDiditResult was still loading the archive and every
 * overlapping rental. Those two scans dominate the bytes: archive retention
 * walks verification archives, their documents, linked bookings and damage
 * cases, and attach/exposure reads full booking documents across the renter's
 * email, account and person indexes. The owner fence remains one account lookup.
 * Webhooks and renter or admin applies do not use this sweep shortcut.
 */
function unchangedDiditSweepResult(booking: any, sessionId: string, incoming: {
  status: string; providerStatus?: string; checks?: { identity?: string; selfie?: string; address?: string };
  discrepancies?: { feature: string; state: string }[]; note?: string; documentExpiresAt?: number;
  decisionAt: number | null; personKey?: string; manualApproval: boolean;
}) {
  if (booking.idVerificationSource !== "didit" || booking.identityRiskNotice || booking.diditProviderPendingRevision != null || booking.diditReviewClaim?.outcomeUnknown || booking.diditConfirmedUndatedApproval) return false;
  if (incoming.status !== "processing" && [booking.verificationLateBlockedEventId, booking.verificationLateBlockedAt, booking.verificationLateBlockedEventAt, booking.verificationLateBlockedDecisionAt, booking.verificationLateBlockedProviderStatus].some(value => value != null)) return false;
  if (incoming.status === "verified" && booking.status === "pending_verification") return false;
  if (incoming.status === "verified" && ["confirmed", "active"].includes(booking.status) && !booking.chatConfirmationMessageId && Array.isArray(booking.lineItems) && booking.lineItems.length > 0) return false;
  const concern = (["identity", "selfie", "address"] as const).some(key => ["requires_input", "review", "rejected"].includes(incoming.checks?.[key] ?? ""));
  if (booking.verificationReusedFrom && (["manual_review", "requires_input", "rejected"].includes(incoming.status) || concern)) return false;
  if (incoming.status !== "verified" && [booking.idVerifiedAt, booking.diditDecisionAt, booking.verificationExpiresAt, booking.diditSessionApprovedAt].some(value => value != null)) return false;
  const persistedDiscrepancies = incoming.providerStatus === "Approved" ? (incoming.discrepancies ?? []) : [];
  if (booking.diditProviderCheckDiscrepancies === undefined && persistedDiscrepancies.length === 0) return false;
  const verified = incoming.status === "verified";
  const decisionAt = verified ? incoming.decisionAt : null;
  const recoveredPersonKey = incoming.personKey
    ?? (verified && booking.diditPersonKeySessionId === sessionId && /^[a-f0-9]{64}$/.test(booking.renterPersonKey ?? "") ? booking.renterPersonKey : undefined);
  const storedManual = booking.diditManualApprovalSessionId === sessionId && typeof booking.diditManualApprovalAt === "number";
  const stored = diditProviderResultFingerprint({
    status: booking.idVerifyStatus, providerStatus: booking.diditProviderStatus ?? null, checks: booking.verificationChecks ?? null,
    discrepancies: booking.diditProviderCheckDiscrepancies, note: booking.verificationNote ?? null, documentExpiresAt: booking.documentExpiresAt ?? null,
    decisionAt: verified ? (booking.diditDecisionAt ?? null) : null, verifiedAt: verified ? (booking.idVerifiedAt ?? null) : null,
    expiresAt: verified ? (booking.verificationExpiresAt ?? null) : null, approvedAt: verified ? (booking.diditSessionApprovedAt ?? null) : null,
    personKey: booking.diditPersonKeySessionId === sessionId ? (booking.renterPersonKey ?? null) : null, manualApproval: storedManual,
  });
  const next = diditProviderResultFingerprint({
    status: incoming.status, providerStatus: incoming.providerStatus ?? null, checks: incoming.checks ?? null,
    discrepancies: persistedDiscrepancies, note: incoming.note?.slice(0, 400) ?? null, documentExpiresAt: incoming.documentExpiresAt ?? null,
    decisionAt, verifiedAt: decisionAt, expiresAt: decisionAt != null ? decisionAt + VERIFICATION_REUSE_DAYS * 86400000 : null, approvedAt: decisionAt,
    personKey: recoveredPersonKey ?? null, manualApproval: incoming.manualApproval,
  });
  if (verified && (booking.diditSessionApprovalSeen !== true || booking.diditSessionApprovedAtTrusted !== true)) return false;
  return stored === next;
}

/** Didit webhooks are signed in the node action. Never accept browser results. */
export const setDiditResult = fencedInternalMutation({
  args: {
    bookingId: v.id("bookings"),
    sessionId: v.string(),
    eventId: v.string(),
    status: v.union(v.literal("processing"), v.literal("manual_review"), v.literal("verified"), v.literal("requires_input"), v.literal("rejected")),
    providerStatus: v.optional(v.string()),
    decisionAt: v.optional(v.number()),
    note: v.optional(v.string()),
    poaPostcodes: v.array(v.string()),
    eventAt: v.number(),
    documentExpiresAt: v.optional(v.number()),
    personKey: v.optional(v.string()),
    checks: v.optional(v.object({ identity: v.string(), selfie: v.string(), address: v.string() })),
    providerCheckDiscrepancies: v.optional(v.array(v.object({
      feature: v.union(v.literal("identity"), v.literal("selfie"), v.literal("address")), state: v.string(),
    }))),
    manualApprovalOverride: v.optional(v.boolean()),
    resubmissionDetailsUnavailable: v.optional(v.boolean()),
    resubmissionFeatures: v.optional(v.array(v.union(v.literal("identity"), v.literal("selfie"), v.literal("address")))),
    resubmissionApprovedFeatures: v.optional(v.array(v.union(v.literal("identity"), v.literal("selfie"), v.literal("address")))),
    autoAudit: v.optional(v.object({ issues: v.array(v.string()), riskCodes: v.array(v.string()), gated: v.boolean() })),
    reconciliation: v.optional(v.boolean()),
    requireApplied: v.optional(v.boolean()),
    sweepGeneration: v.optional(v.number()),
    expectedEventId: v.optional(v.union(v.string(), v.null())),
    expectedEventAt: v.optional(v.union(v.number(), v.null())),
    expectedManualDecisionAt: v.optional(v.union(v.number(), v.null())),
    expectedLateBlockedEventId: v.optional(v.union(v.string(), v.null())),
    expectedLateBlockedEventAt: v.optional(v.union(v.number(), v.null())),
    renterOwnerCheck: v.optional(v.object({ accountId: v.union(v.id("accounts"), v.null()), email: v.string() })),
    readFence: v.optional(v.object({email:v.string(),stateSnapshot:v.string(),ownerAccountId:v.union(v.id("accounts"),v.null())})),
    shadowFence: v.optional(v.object({shadowId:v.id("didit_shadow_verifications"),eventRevision:v.number()})),
    archiveRefresh: v.optional(v.boolean()),
    archiveRefreshEventId: v.optional(v.string()),
    adminReviewSessionToken: v.optional(v.string()),
    replayFence: v.optional(v.object({ inboxId: v.id("didit_webhook_inbox"), generation: v.number(), sourceEventId: v.string(), sourceEventAt: v.number() })),
  },
  handler: async (ctx, { bookingId, sessionId, eventId, status: receivedStatus, providerStatus, decisionAt, note, poaPostcodes, eventAt, documentExpiresAt, personKey, checks: receivedChecks, providerCheckDiscrepancies: receivedProviderCheckDiscrepancies, manualApprovalOverride, resubmissionDetailsUnavailable, resubmissionFeatures, resubmissionApprovedFeatures, reconciliation, requireApplied, sweepGeneration, expectedEventId, expectedEventAt, expectedManualDecisionAt, expectedLateBlockedEventId, expectedLateBlockedEventAt, renterOwnerCheck, readFence, shadowFence, archiveRefresh, archiveRefreshEventId, adminReviewSessionToken, replayFence, autoAudit }) => {
    let status = receivedStatus;
    let checks = receivedChecks;
    let providerCheckDiscrepancies = receivedProviderCheckDiscrepancies;
    if (adminReviewSessionToken !== undefined) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, adminReviewSessionToken, "verification:write");
      await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: "didit.adminReview" });
    }
    if (replayFence) {
      const replay = await ctx.db.get(replayFence.inboxId);
      if (!Number.isSafeInteger(replayFence.generation) || !replay || replay.status !== "processing" ||
        replay.generation !== replayFence.generation || (replay.leaseUntil ?? 0) <= Date.now() ||
        replay.sessionId !== sessionId || replay.vendorData !== `dbc-booking-${bookingId}` ||
        replay.eventId !== replayFence.sourceEventId || replay.eventAt !== replayFence.sourceEventAt) return false;
    }
    if (!validDiditEventTimestamp(eventAt)) return false;
    if (sweepGeneration !== undefined && !(await currentDiditSweep(ctx, sweepGeneration))) return false;
    const b = await ctx.db.get(bookingId);
    if (!b || noHandoverClosureBlocksRentalTransition(b) || b.verificationProvider !== "didit" || b.diditSessionId !== sessionId) return false;
    const preservingVerifiedManualDecision = b.idVerificationSource === "manual" && b.idVerifyStatus === "verified" &&
      providerStatus === "Approved" && receivedStatus === "manual_review";
    if (providerStatus === "Approved" && !preservingVerifiedManualDecision) {
      // The session-level Didit decision is authoritative. Some decision reads
      // omit or lag individual check rows, so do not leave a provider-approved
      // renter in a website-only review state. Keep any stale rows as audit
      // discrepancies while normalizing the required checks for booking flow.
      const observedChecks = checks ?? b.verificationChecks;
      const requiredChecks = ["identity", "selfie", "address"] as const;
      const discrepancies = requiredChecks
        .filter(feature => observedChecks?.[feature] !== "approved")
        .map(feature => ({ feature, state: observedChecks?.[feature] ?? "waiting" }));
      if (discrepancies.length) {
        const existing = new Map((providerCheckDiscrepancies ?? []).map(item => [item.feature, item]));
        for (const discrepancy of discrepancies) existing.set(discrepancy.feature, discrepancy);
        providerCheckDiscrepancies = [...existing.values()];
      }
      status = "verified";
      checks = { identity: "approved", selfie: "approved", address: "approved" };
    }
    const queueArchiveRefreshOnce = async () => {
      if (!archiveRefresh) return false;
      const refreshId=archiveRefreshEventId ?? eventId;
      if (!refreshId || refreshId.length > 256) return false;
      const recent=b.diditArchiveEventSessionId===sessionId ? b.diditArchiveRecentEventIds ?? [] : [];
      if (recent.includes(refreshId)) return false;
      await queueVerificationArchive(ctx,b,true);
      await ctx.db.patch(bookingId,{diditArchiveEventSessionId:sessionId,diditArchiveRecentEventIds:[...recent.slice(-31),refreshId]});
      return true;
    };
    if(b.diditShadowSourceId){
      const shadow=await ctx.db.get(b.diditShadowSourceId);
      if(!shadowFence||shadowFence.shadowId!==b.diditShadowSourceId||!shadow||shadow.state!=="promoted"||shadow.bookingId!==bookingId||shadow.sessionId!==sessionId||
        (shadow.providerEventRevision??0)!==shadowFence.eventRevision||!await rentalOwnedByAccount(ctx,b,await ctx.db.get(shadow.accountId)))return false;
    }else if(shadowFence)return false;
    if (readFence) {
      const owner=await accountForRental(ctx,b);
      if (b.guestEmail!==readFence.email || diditFailureState(b)!==readFence.stateSnapshot ||
          (owner?._id??null)!==readFence.ownerAccountId) return false;
    }
    if (renterOwnerCheck) {
      const account = b.accountId ? await ctx.db.get(b.accountId) : null;
      if ((b.accountId ?? null) !== renterOwnerCheck.accountId || b.guestEmail !== renterOwnerCheck.email || account?.blockedAt != null ||
          (b.accountAccessRequired === false && !!b.accountId && !await verificationReuseOwnerMatches(ctx, b))) return false;
    }
    const previouslyBlockedLateEventId = b.verificationLateBlockedEventId;
    const previouslyBlockedLateDecisionAt = b.verificationLateBlockedDecisionAt ?? null;
    if (status === "verified" && providerStatus !== "Approved") return false;
    if (decisionAt !== undefined && (!Number.isSafeInteger(decisionAt) || decisionAt <= 0 || decisionAt > Date.now())) return false;
    if (requireApplied && (expectedLateBlockedEventId === undefined || expectedLateBlockedEventAt === undefined)) return false;
    const resubmissionCheck = (feature: "identity" | "selfie" | "address") => {
      if (resubmissionFeatures?.includes(feature)) return "requires_input";
      if (resubmissionApprovedFeatures?.includes(feature)) return "approved";
      const previous = b.verificationChecks?.[feature];
      // The exact current list supersedes older requests. Keep historical
      // approvals and evidence without inferring approval for a missing step.
      return previous === "requires_input" ? "waiting" : previous ?? "waiting";
    };
    const observedVerificationChecks = checks ?? (providerStatus === "Resubmitted" && resubmissionFeatures?.length
      ? {
          identity: resubmissionCheck("identity"),
          selfie: resubmissionCheck("selfie"),
          address: resubmissionCheck("address"),
        }
      : b.verificationChecks);
    // Didit's final session-level approval is authoritative even when its
    // feature rows are stale or omitted from a decision refresh. Preserve the
    // observed states separately in providerCheckDiscrepancies for diagnostics.
    const verificationChecks = status === "verified" && providerStatus === "Approved"
      ? { identity: "approved", selfie: "approved", address: "approved" }
      : observedVerificationChecks;
    if (expectedEventId !== undefined && ((b.diditEventId ?? null) !== expectedEventId || (b.diditEventAt ?? null) !== expectedEventAt ||
        (b.diditManualDecisionAt ?? null) !== expectedManualDecisionAt)) return !requireApplied;
    if (expectedLateBlockedEventId !== undefined && ((b.verificationLateBlockedEventId ?? null) !== expectedLateBlockedEventId ||
        (b.verificationLateBlockedEventAt ?? null) !== expectedLateBlockedEventAt)) return !requireApplied;
    if (!reconciliation && b.diditEventId && b.diditEventId !== eventId && b.diditEventAt === eventAt) {
      if (archiveRefresh) {
        const refreshId=archiveRefreshEventId ?? eventId;
        if (!refreshId || refreshId.length > 256) return false;
        await queueArchiveRefreshOnce();
      }
      await ctx.scheduler.runAfter(0, internal.didit.reconcileAmbiguousWebhook, {
        bookingId,
        sessionId,
        webhookEventId: eventId,
        eventAt,
        expectedEventId: b.diditEventId,
        expectedEventAt: b.diditEventAt,
        expectedManualDecisionAt: b.diditManualDecisionAt ?? null,
        expectedLateBlockedEventId: b.verificationLateBlockedEventId ?? null,
        expectedLateBlockedEventAt: b.verificationLateBlockedEventAt ?? null,
      });
      return !requireApplied;
    }
    const verificationDeadline = verificationDeadlineAt(b);
    const priorApprovalAt = b.diditDecisionAt ?? (b.diditSessionApprovedAtTrusted ? b.diditSessionApprovedAt : undefined);
    const reportedDecisionAt = typeof decisionAt === "number" && Number.isSafeInteger(decisionAt) && decisionAt > 0 ? decisionAt : null;
    const providerDecisionAt = status === "verified" && providerStatus === "Approved" &&
      b.idVerifyStatus === "verified" && b.idVerificationSource === "didit" && Number.isSafeInteger(priorApprovalAt) && priorApprovalAt! > 0 && priorApprovalAt! <= Date.now()
      ? reportedDecisionAt === null ? priorApprovalAt! : Math.min(priorApprovalAt!, reportedDecisionAt)
      : reportedDecisionAt;
    const priorApprovalWasInTime = b.idVerifyStatus === "verified" && verificationDeadline !== null &&
      Number.isSafeInteger(priorApprovalAt) && priorApprovalAt! < verificationDeadline &&
      (providerDecisionAt === null || providerDecisionAt === priorApprovalAt);
    const verificationDecisionAt = status === "verified" && providerStatus === "Approved"
      ? providerDecisionAt ?? priorApprovalAt ?? null
      : eventAt;
    const lateWatermark = b.verificationLateBlockedEventAt ?? b.verificationLateBlockedAt ?? 0;
    const blockedEventIsStale = lateWatermark > eventAt ||
      (lateWatermark === eventAt && !!b.verificationLateBlockedEventId && b.verificationLateBlockedEventId !== eventId);
    const blockedProviderResultChanged = (b.verificationLateBlockedDecisionAt ?? null) !== (providerDecisionAt ?? null) ||
      (b.verificationLateBlockedProviderStatus ?? null) !== (providerStatus ?? status);
    const lateResultIsStale = (b.diditEventAt ?? 0) > eventAt || (b.diditManualDecisionAt ?? 0) >= eventAt || blockedEventIsStale;
    if (status === "verified" && providerStatus === "Approved" && verificationDeadline !== null && verificationDecisionAt !== null && verificationDecisionAt >= verificationDeadline && !hasValidVerificationLateOverride(b) && !priorApprovalWasInTime && !lateResultIsStale) {
      if (b.verificationLateBlockedEventId !== eventId || (b.verificationLateBlockedEventAt ?? 0) < eventAt || blockedProviderResultChanged) {
        await ctx.db.patch(bookingId, {
          verificationLateBlockedAt: Date.now(),
          verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
          verificationLateBlockedEventAt: eventAt,
          verificationLateBlockedDecisionAt: providerDecisionAt ?? undefined,
          verificationLateBlockedEventId: eventId,
          verificationLateBlockedProviderStatus: providerStatus ?? status,
        });
        if (status === "verified" && providerStatus === "Approved") {
          const account = await accountForRental(ctx, b);
          await queueOwnerNotification(ctx, {
            eventKey: lateDiditApprovalEventKey(bookingId, sessionId, providerDecisionAt),
            kind: "verification_failure",
            ...(account ? { accountId: account._id } : {}),
            bookingId,
            title: "Didit approved after cutoff",
            body: "Didit approved this rental after its two-hour verification window. It remains pending; review the rental and allow late verification only if appropriate.",
          });
        }
      }
      return !requireApplied;
    }
    const unavailableKeyNotice = "Didit approved the identity, but cross-account identity matching is unavailable.";
    let repeatApprovedIdentityRecovery = false;
    if (b.diditEventId === eventId) {
      // A status poll may return the same provider event after its trusted
      // identity key has become available. Reconcile only this exact stale-key
      // case; ordinary duplicate events remain idempotent.
      let recoveredKey = personKey;
      if (!/^[a-f0-9]{64}$/.test(recoveredKey ?? "") && b.diditPersonKeySessionId === sessionId && /^[a-f0-9]{64}$/.test(b.renterPersonKey ?? "")) recoveredKey = b.renterPersonKey;
      repeatApprovedIdentityRecovery = b.idVerifyStatus === "verified" && b.idVerificationSource === "didit" &&
        b.identityRiskNotice === unavailableKeyNotice && status === "verified" && providerStatus === "Approved" &&
        ["identity", "selfie", "address"].every(key => (checks ?? b.verificationChecks)?.[key as "identity" | "selfie" | "address"] === "approved") &&
        /^[a-f0-9]{64}$/.test(recoveredKey ?? "");
      if (!repeatApprovedIdentityRecovery) return !requireApplied;
      personKey = recoveredKey;
    }
    if ((b.diditEventAt ?? 0) > eventAt || (b.diditManualDecisionAt ?? 0) >= eventAt || blockedEventIsStale) return !requireApplied;
    // A summary read confirms the session still needs renter input, but it
    // cannot supersede a known request or advance its source event watermark.
    if (reconciliation && resubmissionDetailsUnavailable && providerStatus === "Resubmitted" && status === "requires_input" &&
        b.diditProviderStatus === providerStatus && b.idVerifyStatus === status && b.verificationNote?.trim() &&
        b.verificationNote !== DIDIT_GENERIC_RESUBMISSION_NOTE) {
      if (archiveRefresh) await queueArchiveRefreshOnce();
      return true;
    }
    const incomingDiditConcern = ["identity", "selfie", "address"].some(key =>
      ["requires_input", "review", "rejected"].includes(verificationChecks?.[key as "identity" | "selfie" | "address"] ?? ""));
    const previousDiditConcern = hasCurrentDiditConcern(b);
    if (status === "processing" && !incomingDiditConcern &&
        await preserveReusableVerification(ctx, b, { eventId, eventAt })) {
      if (archiveRefresh) await queueArchiveRefreshOnce();
      return true;
    }
    // The verified state above is normalized only after Didit reports its
    // final session-level Approved decision. Feature-row disagreements remain
    // in providerCheckDiscrepancies for the audit trail.
    const requiredChecks = ["identity", "selfie", "address"] as const;
    const manualOverrideIsValid = manualApprovalOverride === true && status === "verified" && providerStatus === "Approved";
    const preservingManualApprovalAudit = status === "verified" && providerStatus === "Approved" &&
      b.diditManualApprovalSessionId === sessionId && typeof b.diditManualApprovalAt === "number";
    if (manualApprovalOverride === true && !manualOverrideIsValid) return false;
    // Enforce provider-check completeness at the shared persistence boundary,
    // so an internal caller cannot mark a booking verified by skipping the mapper.
    if (status === "verified" && requiredChecks.some(key => verificationChecks?.[key] !== "approved")) return false;
    const changesConfirmedStockState = b.status === "confirmed" && !hasValidPaidConfirmationTimestamp(b) && status !== "verified" &&
      !preservingVerifiedManualDecision && !(b.idVerifyStatus === "verified" && status === "processing" && !incomingDiditConcern);
    if (changesConfirmedStockState) {
      // Didit can revoke a rental's verification, but that event cannot
      // rewrite or release stock still claimed by an unacknowledged swap.
      await assertSwapStockReconciled(ctx, bookingId);
    }
    const incompleteApproved = providerStatus === "Approved" &&
      requiredChecks.some(key => verificationChecks?.[key] !== "approved");
    if (status === "manual_review" && providerStatus !== "In Review" && !preservingVerifiedManualDecision && !incompleteApproved) return false;
    if (b.idVerifyStatus === "verified" && status === "processing" && !incomingDiditConcern) {
      if (archiveRefresh) await queueArchiveRefreshOnce();
      const previousRevision = b.verificationEvidenceRevision;
      const progressWrite = bookingPatchForWrite(b, { diditEventId: eventId, diditEventAt: eventAt, verificationEvidenceRevision: nextVerificationEvidenceRevision(b) });
      if (Object.keys(progressWrite.changed).length) await ctx.db.patch(bookingId, progressWrite.changed);
      await verificationUpdateMessage(ctx, bookingId, "verified", "verified", undefined, previousRevision);
      if (progressWrite.feedsRmv2) await queueRmv2Sync(ctx, bookingId);
      return true;
    }
    if (reconciliation && sweepGeneration !== undefined && !archiveRefresh && !shadowFence && !adminReviewSessionToken && !changesConfirmedStockState && !repeatApprovedIdentityRecovery &&
        unchangedDiditSweepResult(b, sessionId, {
          status, providerStatus, checks: verificationChecks, discrepancies: providerCheckDiscrepancies, note, documentExpiresAt,
          decisionAt: providerDecisionAt ?? null, personKey, manualApproval: manualApprovalOverride === true,
        })) {
      const reconciledAt = Math.max(b.diditReconciledAt ?? 0, Date.now());
      if (b.diditReconciledAt !== reconciledAt) await ctx.db.patch(bookingId, { diditReconciledAt: reconciledAt });
      return true;
    }
    if (!repeatApprovedIdentityRecovery && (archiveRefresh || status!=="processing" || providerStatus==="In Progress" || Object.values(checks??{}).some(check=>check!=="waiting"))) {
      const changed=b.idVerifyStatus!==status || (["identity","selfie","address"] as const).some(key=>b.verificationChecks?.[key]!==verificationChecks?.[key]) || (b.documentExpiresAt??null)!==(documentExpiresAt??null);
      if (archiveRefresh) await queueArchiveRefreshOnce();
      else await queueVerificationArchive(ctx,b,!reconciliation || changed);
    }
    // Didit's signed provider decision can override feature-level review. Keep
    // the audit for the same approved session if a later reconciliation omits
    // its trace; a later non-approved decision still clears it.
    if (preservingVerifiedManualDecision) {
      const previousRevision = b.verificationEvidenceRevision;
      const manualWrite = bookingPatchForWrite(b, { verificationChecks, diditEventId: eventId, diditEventAt: eventAt, verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
        verificationLateBlockedAt: undefined, verificationLateBlockedEventAt: undefined, verificationLateBlockedDecisionAt: undefined, verificationLateBlockedEventId: undefined, verificationLateBlockedProviderStatus: undefined });
      if (Object.keys(manualWrite.changed).length) await ctx.db.patch(bookingId, manualWrite.changed);
      await verificationUpdateMessage(ctx, bookingId, "verified", "verified", undefined, previousRevision);
      if (manualWrite.feedsRmv2) await queueRmv2Sync(ctx, bookingId);
      return true;
    }
    // Didit may return an Approved status refresh without repeating the ID
    // fields used to derive the HMAC person key. If this exact booking was
    // already verified in this Didit session, its stored key remains the
    // provider-attested identity anchor; do not turn an ordinary refresh into
    // a false cross-account-matching alert. A first approval still needs a
    // fresh provider key and remains flagged when that key is unavailable.
    if (!personKey && b.idVerifyStatus === "verified" && b.diditPersonKeySessionId === sessionId && /^[a-f0-9]{64}$/.test(b.renterPersonKey ?? ""))
      personKey = b.renterPersonKey;
    let identityRiskNotice: string | undefined = status === "verified" && providerStatus === "Approved" && !personKey
      ? "Didit approved the identity, but cross-account identity matching is unavailable."
      : undefined;
    const checkRestrictedIdentity = status === "verified" && providerStatus === "Approved" && ["identity", "selfie", "address"].every(key => verificationChecks?.[key as "identity" | "selfie" | "address"] === "approved");
    let identityAttached = false;
    if (personKey) {
      try { await attachRenterPerson(ctx, b, personKey); identityAttached = true; }
      catch { identityRiskNotice = "The verified person could not be linked to the rental identity record."; personKey = undefined; }
    }
    const identityMatchSameAccountSourceBookingId = status === "verified" && identityAttached && personKey
      ? await sameAccountApprovedDiditSource(ctx, { ...b, _id: bookingId }, personKey)
      : null;
    // Paid pending rentals receive a single actionable exposure decision
    // at confirmation. Keep the advisory for already confirmed rentals.
    if (status === "verified" && !identityRiskNotice && ["confirmed", "active"].includes(b.status)) {
      try { await assertRenterExposure(ctx, { ...b, renterPersonKey: personKey ?? b.renterPersonKey }); }
      catch { identityRiskNotice = "The overlapping equipment allocation needs attention against the per-person limit."; }
    }
    note = diditRetryCapNote(status, note, diditRenterRetryLimitUntil(b) !== null);
    const autoAuditOutcome = diditAutoAuditOutcome(status, note, autoAudit);
    const previous = b.idVerifyStatus;
    const previousVerificationRevision = b.verificationEvidenceRevision;
    const previousProviderStatus = b.diditProviderStatus;
    const resubmissionGuidanceChanged = status === "requires_input" &&
      renterVerificationNote(note, status) !== renterVerificationNote(b.verificationNote, status);
    const rejectionGuidanceChanged = status === "rejected" && customerDiditFailureNote(note) !== customerDiditFailureNote(b.verificationNote);
    const reviewGuidanceChanged = status === "manual_review" &&
      (note === diditAddressMismatchNotes.manual_review) !== (b.verificationNote === diditAddressMismatchNotes.manual_review);
    const verificationGuidanceChanged = resubmissionGuidanceChanged || rejectionGuidanceChanged || reviewGuidanceChanged;
    const previousVerificationChecks: Partial<Record<"identity" | "selfie" | "address", string>> = b.verificationChecks ? { ...b.verificationChecks } : {};
    const previousIdentityRiskNotice = b.identityRiskNotice;
    const previousDiditEventId = b.diditEventId;
    const identityRiskNoticeChanged = identityRiskNotice !== b.identityRiskNotice;
    const existingApproval = b.idVerifyStatus === "verified" && b.idVerificationSource === "didit" &&
      b.diditSessionId === sessionId;
    const priorApprovalSeen = b.diditSessionApprovalSeen || existingApproval;
    const priorApprovedAt = b.diditDecisionAt ?? (b.diditSessionApprovedAtTrusted ? b.diditSessionApprovedAt : undefined);
    const proposedVerifiedAt = status === "verified"
      ? existingApproval
        ? providerDecisionAt ?? priorApprovedAt ?? undefined
        : priorApprovalSeen ? providerDecisionAt ?? priorApprovedAt : providerDecisionAt ?? undefined
      : undefined;
    const verifiedAt = proposedVerifiedAt !== undefined && existingApproval && Number.isSafeInteger(b.idVerifiedAt) && b.idVerifiedAt! > 0 && b.idVerifiedAt! <= Date.now()
      ? Math.min(proposedVerifiedAt, b.idVerifiedAt!) : proposedVerifiedAt;
    const providerRequiresAction = ["manual_review", "requires_input", "rejected"].includes(status) || incomingDiditConcern;
    if (providerRequiresAction && b.verificationReusedFrom) await retainVerificationArchiveLink(ctx, b);
    const diditWrite = bookingPatchForWrite(b, {
      diditEventId: eventId,
      diditEventAt: eventAt,
      diditProviderStatus: providerStatus,
      verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
      diditSessionApprovalSeen: status === "verified" || priorApprovalSeen || undefined,
      diditSessionApprovedAtTrusted: status === "verified" ? (providerDecisionAt != null || b.diditSessionApprovedAtTrusted || (priorApprovedAt != null && b.diditDecisionAt != null) || undefined) : undefined,
      diditConfirmedUndatedApproval: status === "verified" && verifiedAt == null &&
        ["confirmed", "active"].includes(b.status) && Number.isSafeInteger(b.paidConfirmedAt) && b.paidConfirmedAt! > 0 && b.paidConfirmedAt! <= Date.now() &&
        b.idVerifyStatus === "verified" && b.idVerificationSource === "didit" ? true : undefined,
      diditSessionApprovedAt: status === "verified" ? providerDecisionAt ?? verifiedAt : undefined,
      diditPersonKeySessionId: status === "verified" && identityAttached ? sessionId : b.diditPersonKeySessionId,
      diditDecisionAt: status === "verified" ? providerDecisionAt ?? (existingApproval ? b.diditDecisionAt : undefined) : undefined,
      idVerifyStatus: status,
      ...(providerRequiresAction && b.verificationReusedFrom ? { verificationReusedFrom: undefined } : {}),
      ...(b.status === "confirmed" && status !== "verified" && !hasValidPaidConfirmationTimestamp(b) ? { status: "pending_verification" } : {}),
      idVerificationSource: "didit",
      verificationChecks,
      diditProviderCheckDiscrepancies: providerStatus === "Approved" ? providerCheckDiscrepancies ?? [] : [],
      documentExpiresAt,
      identityMatchSameAccountSourceBookingId: identityMatchSameAccountSourceBookingId ?? undefined,
      verificationExpiresAt: verifiedAt != null ? verifiedAt + VERIFICATION_REUSE_DAYS * 86400000 : undefined,
      idVerifiedAt: verifiedAt,
      verificationNote: note?.slice(0, 400),
      diditAutoAudit: autoAuditOutcome === "none" ? (status === "verified" ? undefined : b.diditAutoAudit)
        : { sessionId, eventId, outcome: autoAuditOutcome, issues: autoAudit?.issues ?? [], riskCodes: autoAudit?.riskCodes ?? [], at: Date.now() },
      identityRiskNotice: status === "verified" ? identityRiskNotice : undefined,
      ...(manualOverrideIsValid ? {
        diditManualApprovalAt: eventAt,
        diditManualApprovalEventId: eventId,
        diditManualApprovalSessionId: sessionId,
      } : preservingManualApprovalAudit ? {} : {
        diditManualApprovalAt: undefined,
        diditManualApprovalEventId: undefined,
        diditManualApprovalSessionId: undefined,
      }),
      verificationUpdatedAt: Date.now(),
      ...(status === "processing" ? {} : {
        verificationLateBlockedAt: undefined,
        verificationLateBlockedEventAt: undefined,
        verificationLateBlockedDecisionAt: undefined,
        verificationLateBlockedEventId: undefined,
        verificationLateBlockedProviderStatus: undefined,
      }),
    });
    let resolvedApprovalDateWarning = false;
    if (Object.keys(diditWrite.changed).length) await ctx.db.patch(bookingId, diditWrite.changed);
    if (status !== "verified" || verifiedAt != null) {
      const dateAlerts = await ctx.db.query("admin_notifications")
        .withIndex("by_booking_kind_read_created", (q: any) => q.eq("bookingId", bookingId)
          .eq("kind", "verification_failure").eq("read", false))
        .order("desc").take(100);
      const alertPrefix = `didit-processing-failed:${bookingId}:${sessionId}:missing_decision_time:`;
      for (const alert of dateAlerts) {
        if (alert.title === "Verification date needs checking" && alert.eventKey?.startsWith(alertPrefix)) {
          resolvedApprovalDateWarning = true;
          await ctx.db.patch(alert._id, { read: true });
        }
      }
    }
    if (status === "rejected" && providerStatus === "Declined" &&
        !(b.diditReviewClaim?.decision === "renter-resubmit" && b.diditReviewClaim.outcomeUnknown === true)) {
      const verificationAccount = b.accountId ? await accountForRental(ctx, b) : null;
      if (verificationAccount?.activeDiditVerification?.bookingId === bookingId &&
          verificationAccount.activeDiditVerification.sessionId === sessionId)
        await ctx.db.patch(verificationAccount._id, { activeDiditVerification: undefined });
      if (ctx.scheduler?.runAfter) await ctx.scheduler.runAfter(0, internal.bookings.releaseVerificationDependents, {
        sourceBookingId: bookingId, sessionId, cursor: null,
      });
    }
    if (status === "verified" && providerStatus === "Approved" && !identityRiskNotice && previousIdentityRiskNotice === unavailableKeyNotice &&
        /^[a-f0-9]{64}$/.test(personKey ?? "") && previousDiditEventId) {
      const previousNotice = await ctx.db.query("admin_notifications")
        .withIndex("by_event", (q: any) => q.eq("eventKey", `allocation-review:${bookingId}:${previousDiditEventId}`)).first();
      if (previousNotice?.bookingId === bookingId && previousNotice.kind === "verification_failure" &&
          previousNotice.title === "Booking identity or allocation notice" && previousNotice.body === unavailableKeyNotice && !previousNotice.read)
        await ctx.db.patch(previousNotice._id, { read: true });
    }
    if (previouslyBlockedLateEventId && hasValidVerificationLateOverride(b) && status !== "processing") {
      const lateAlertKeys = new Set([
        lateDiditApprovalEventKey(bookingId, sessionId, previouslyBlockedLateDecisionAt),
        `didit-late-approval:${bookingId}:${sessionId}`,
        `didit-late-approval:${bookingId}:${previouslyBlockedLateEventId}`,
      ]);
      const openAlerts = await ctx.db.query("admin_notifications")
        .withIndex("by_booking_kind_read_created", (q: any) => q.eq("bookingId", bookingId)
          .eq("kind", "verification_failure").eq("read", false))
        .order("desc")
        .take(100);
      for (const alert of openAlerts) {
        const matchesCurrentSession = typeof alert.eventKey === "string" &&
          alert.eventKey.startsWith(`didit-late-approval:${bookingId}:${sessionId}:`);
        if (alert.title === "Didit approved after cutoff" && (lateAlertKeys.has(alert.eventKey) || matchesCurrentSession))
          await ctx.db.patch(alert._id, { read: true });
      }
    }
    if (status === "verified") {
      // The alert above already tells the team when Didit approved a rental
      // but the provider-attested identity could not be attached. A retry job
      // cannot recover that missing key from the database and would raise a
      // second, duplicate notification after five futile attempts. A later
      // Didit refresh with an attachable key still queues the real comparison.
      if (checkRestrictedIdentity && identityAttached) {
        await queueRestrictedIdentityCheck(ctx, bookingId, sessionId, eventId);
        if (identityAttached && /^[a-f0-9]{64}$/.test(personKey ?? "")) {
          try { await notifyRestrictedIdentityMatch(ctx, { ...b, _id: bookingId, identityMatchSameAccountSourceBookingId }, personKey!); }
          catch (error) { console.error("Immediate restricted-identity check failed", bookingId, error); }
        }
      }
      const verificationAccount = await accountForRental(ctx, b);
      if (verificationAccount?.rentalVerification?.sourceBookingId === bookingId &&
          verificationAccount.rentalVerification.verifiedAt !== verifiedAt)
        await ctx.db.patch(verificationAccount._id, { rentalVerification: undefined, idVerified: false });
      if (verifiedAt != null) await markAccountVerified(ctx, bookingId);
      else {
        await queueOwnerNotification(ctx, {eventKey:`didit-processing-failed:${bookingId}:${sessionId}:missing_decision_time:${Math.floor(Date.now()/86400000)}`,kind:"verification_failure",...(verificationAccount?{accountId:verificationAccount._id}:{}),bookingId,title:"Verification date needs checking",body:"Didit approved the documents but did not provide the decision time. The 90-day pass and booking cutoff cannot be determined until it is recovered."});
      }
      if (identityRiskNotice && identityRiskNoticeChanged) {
        const account = await accountForRental(ctx, b);
        await queueOwnerNotification(ctx, {eventKey:`allocation-review:${bookingId}:${eventId}`,kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,title:"Booking identity or allocation notice",body:identityRiskNotice});
      }
      const updated = await ctx.db.get(bookingId);
      if (updated && verifiedAt != null) await saveAccountDiditVerificationWithArchive(ctx, updated, verifiedAt, documentExpiresAt, verificationChecks, updated.renterPersonKey);
      if (["confirmed", "active"].includes(b.status)) await ctx.scheduler.runAfter(0, internal.chat.postBookingMessages, { bookingId });
      else if (b.status === "pending_verification" && verifiedAt != null)
        await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId });
    }
    else if (providerRequiresAction) {
      await revokeReuse(ctx, bookingId);
      // A paid, unconfirmed rental stays pending for an explicit team decision.
      // A provider result alone must not release its stock or settle its payment.
    }
    await verificationUpdateMessage(ctx, bookingId, previous, status, ["requires_input", "processing", "manual_review", "rejected"].includes(status) ? previousVerificationChecks : undefined, previousVerificationRevision, verificationGuidanceChanged);
    if (status !== "manual_review")
      await resolveDiditReviewAlerts(ctx, bookingId);
    const concernChanged = (["identity", "selfie", "address"] as const).some(key => {
      const concern = (value: unknown) => ["requires_input", "review", "rejected"].includes(value as string) ? value : null;
      return concern(previousVerificationChecks[key]) !== concern(verificationChecks?.[key]);
    });
    const datedDiditApproval = status === "verified" && providerStatus === "Approved" && verifiedAt != null;
    const newlyDatedDiditApproval = datedDiditApproval && (previous !== "verified" || resolvedApprovalDateWarning && priorApprovedAt == null);
    const shouldEmailVerifiedDiditRental = datedDiditApproval &&
      !identityRiskNotice && ["confirmed", "active"].includes(b.status);
    const verificationIssueChanged = previous !== status || newlyDatedDiditApproval || verificationGuidanceChanged || concernChanged || status === "requires_input" && resubmissionChecksChanged(verificationChecks, previousVerificationChecks);
    if (verificationBookingOpen(b.status) && verificationIssueChanged &&
        (["manual_review", "requires_input", "rejected"].includes(status) || status === "processing" && incomingDiditConcern || shouldEmailVerifiedDiditRental))
      await queueRentalEmail(ctx,bookingId,"verification",{verificationStatus:status});
    if (verificationBookingOpen(b.status) &&
        (status === "rejected" && previous !== status || newlyDatedDiditApproval && !identityRiskNotice)) {
      const account = await accountForRental(ctx, b);
      const approved = status === "verified";
      await queueOwnerNotification(ctx, {eventKey:`didit-status:${bookingId}:${sessionId}:${eventId}`,kind:approved?"verification_update":"verification_failure",...(account?{accountId:account._id}:{}),bookingId,
        title:approved?"Didit verification approved":"Didit verification not approved",
        body:approved?"Didit approved verification. Document archiving may still be in progress.":["Didit did not approve verification.", diditAuditOwnerSummary(autoAuditOutcome, autoAudit), "Open the rental for details."].filter(Boolean).join(" ")});
    }
    // A Didit review can emit more than one event while the case stays in the
    // same manual-review state (for example, when its explanatory note is
    // refreshed). Keep the latest note on the booking, but notify the team
    // only when the booking enters a new review state. Note changes remain
    // visible in the rental's verification details without sending another
    // push for the same unresolved review.
    if (verificationBookingOpen(b.status) && status === "manual_review" && (previous !== status || previousProviderStatus !== "In Review" && providerStatus === "In Review")) {
      const account = await accountForRental(ctx, b);
      const providerRequestedReview = providerStatus === "In Review";
      await queueOwnerNotification(ctx, { eventKey: `didit-review:${bookingId}:${eventId}`, kind: "verification_failure",
        ...(account ? { accountId: account._id } : {}), bookingId, title: providerRequestedReview ? "Didit review needed" : "Verification needs review",
        body: providerRequestedReview ? note ?? "Didit paused verification for a human decision. Open the rental for the provider's note." : "Didit reported approval, but required evidence is missing. Open verification and refresh the provider result." });
      if (providerRequestedReview) await ctx.scheduler.runAfter(0, internal.notify.verificationReviewAlert, { bookingId, eventId });
    } else if (verificationBookingOpen(b.status) && status === "manual_review" && previous === status) {
      const title = providerStatus === "In Review" ? "Didit review needed" : "Verification needs review";
      const recentReviews = await ctx.db.query("admin_notifications")
        .withIndex("by_booking_kind_read_title_created", q => q.eq("bookingId", bookingId)
          .eq("kind", "verification_failure").eq("read", false).eq("title", title)).order("desc").take(20);
      const review = recentReviews.find(row => row.eventKey.startsWith(`didit-review:${bookingId}:`) &&
        (row.diditReviewEventId ?? row.eventKey.slice(`didit-review:${bookingId}:`.length)) === previousDiditEventId);
      if (review) await ctx.db.patch(review._id, { diditReviewEventId: eventId });
    }
    const teamConcernDuringInput = status === "requires_input" && ["identity", "selfie", "address"].some(key => ["review", "rejected"].includes(verificationChecks?.[key as "identity" | "selfie" | "address"] ?? ""));
    if (verificationBookingOpen(b.status) && ((status === "processing" && incomingDiditConcern) || teamConcernDuringInput) && (previous !== status || !previousDiditConcern || concernChanged)) {
      const account = await accountForRental(ctx, b);
      const concerned = ([['identity', 'photo ID'], ['selfie', 'selfie'], ['address', 'proof of address']] as const)
        .filter(([key]) => ['requires_input', 'review', 'rejected'].includes(verificationChecks?.[key] ?? ''))
        .map(([key, label]) => `${label} (${verificationChecks?.[key] === 'requires_input' ? 'needs input' : verificationChecks?.[key] === 'rejected' ? 'not approved' : 'under review'})`).join(', ');
      const body = `Didit verification needs attention: ${concerned}. Open the rental to follow the provider's next step.`;
      const openAlerts = await ctx.db.query("admin_notifications")
        .withIndex("by_booking_kind_read_title_created", (q: any) => q.eq("bookingId", bookingId)
          .eq("kind", "verification_failure").eq("read", false).eq("title", "Didit check needs attention"))
        .order("desc").take(100);
      const existing = openAlerts.find((alert: any) => alert.eventKey?.startsWith(`didit-feature-concern:${bookingId}:${sessionId}:`));
      if (existing) await ctx.db.patch(existing._id, { body });
      else await queueOwnerNotification(ctx, {eventKey:`didit-feature-concern:${bookingId}:${sessionId}:${eventId}`,kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,
        title:"Didit check needs attention",body});
    }
    if (diditWrite.feedsRmv2) await queueRmv2Sync(ctx, bookingId);
    return true;
  },
});

function lateDiditApprovalEventKey(bookingId: string, sessionId: string, decisionAt: number | null) {
  const decisionIdentity = typeof decisionAt === "number" && Number.isSafeInteger(decisionAt) && decisionAt > 0
    ? `approved-${decisionAt}`
    : "approved-final";
  return `didit-late-approval:${bookingId}:${sessionId}:${decisionIdentity}`;
}

async function markAccountVerified(ctx: any, bookingId: any) {
  const b = await ctx.db.get(bookingId);
  if (!b?.accountId) return;
  const account = await accountForRental(ctx, b);
  if (!account || account._id !== b.accountId || account.blockedAt != null ||
      !Number.isFinite(account.emailVerifiedAt) || account.emailVerifiedAt <= 0 || account.emailVerifiedAt > Date.now() ||
      !await verificationReuseOwnerMatches(ctx, b)) return;
  await ctx.db.patch(account._id, { idVerified: true });
}

export const adminSetIdStatus = fencedMutation({
  args: { token: v.string(), bookingId: v.id("bookings"), status: v.string(), note: v.string() },
  handler: async (ctx, { token, bookingId, status, note }) => {
    await assertAdmin(ctx, token, "bookings.adminSetIdStatus");
    const b = await ctx.db.get(bookingId);
    if (!b || !["confirmed", "active"].includes(b.status))
      throw new Error("Only a paid, open rental can receive a manual verification decision.");
    if (b.verificationProvider === "didit")
      throw new Error("Use the Didit review action so the provider and booking stay in sync.");
    const prev = b.idVerifyStatus ?? "required";
    if (!["verified", "requires_input", "rejected"].includes(status)) throw new Error("Invalid review decision");
    if (note.trim().length < 10) throw new Error("Record why the manual decision was made.");
    if (prev === status && b.idVerificationSource === "manual") return;
    await ctx.db.patch(bookingId, {
      idVerifyStatus: status,
      idVerificationSource: "manual",
      verificationExpiresAt: status === "verified" ? Date.now() + VERIFICATION_REUSE_DAYS * 86400000 : undefined,
      idVerifiedAt: status === "verified" ? Date.now() : undefined,
      verificationUpdatedAt: Date.now(),
      verificationNote: note.trim().slice(0, 400),
    });
    if (status === "verified") {
      await ctx.scheduler.runAfter(0, internal.chat.postBookingMessages, { bookingId });
    }
    else await revokeReuse(ctx, bookingId);
    await verificationUpdateMessage(ctx, bookingId, prev, status);
    if (status !== prev && ["verified", "requires_input", "canceled"].includes(status))
      await queueRentalEmail(ctx,bookingId,"verification",{verificationStatus:status});
    await queueRmv2Sync(ctx, bookingId);
  },
});

/** Called only after the authenticated admin action has read and, when needed,
 * updated this exact Didit session. A signed webhook may arrive first. */
export const setDiditManualReview = internalMutation({
  args: {
    bookingId: v.id("bookings"), sessionId: v.string(),
    decision: v.union(v.literal("approve"), v.literal("resubmit"), v.literal("decline")),
    note: v.string(), personKey: v.optional(v.string()),
    expectedEventId:v.union(v.string(),v.null()), expectedEventAt:v.union(v.number(),v.null()), expectedManualDecisionAt:v.union(v.number(),v.null()),
  },
  handler: async () => false,
});

// ── Customer self-service cancellation (Phase 3) ──────────────────
/** Completed unpaid checkout cancellation backed by the exact settlement record. */
async function readUnpaidCheckoutCancellationReceipt(ctx: QueryCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">) {
  const b = await ctx.db.get(bookingId), decision = b?.cancellationDecision;
  if (b?.status !== "cancelled" || decision?.unpaidCustomerCheckout !== true || decision.quote?.mode !== "none" ||
    decision.quote.refundAmount !== 0 || decision.quote.creditAmount !== 0 ||
    (await accountForRental(ctx, b))?._id !== accountId) return null;
  const job = await ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", bookingId)).unique();
  return job?.status === "succeeded" && job.accountId === accountId && job.receipts.length === 0
    ? { ok: true, mode: "none", refundAmount: 0, creditAmount: 0 } : null;
}

export const unpaidCheckoutCancellationReceipt = internalQuery({
  args: { bookingId: v.id("bookings"), accountId: v.id("accounts") },
  handler: (ctx, { bookingId, accountId }) => readUnpaidCheckoutCancellationReceipt(ctx, bookingId, accountId),
});

export const renterUnpaidCheckoutCancellationReceipt = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) return null;
    await ownedBooking(ctx, account, bookingId);
    return readUnpaidCheckoutCancellationReceipt(ctx, bookingId, account._id);
  },
});

export const getForCancel = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const acct = await accountForRental(ctx, b);
    const settledOperator=b.cancellationDecision?.operatorOfferId?await ctx.db.get(b.cancellationDecision.operatorOfferId):null;
    if(b.status!=="cancelled" || b.cancellationDecision?.operatorOfferId && settledOperator?.state!=="settled")
      await assertCancellationCheckoutCreditIntegrity(ctx,b,acct?._id);
    const res = await ctx.db
      .query("reservations")
      .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
      .collect();
    const refundJobs=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(101);
    if(refundJobs.length>100)throw Error("Rental refund history needs review before cancellation.");
    if(refundJobs.some(rentalRefundBlocksNewOperation))throw Error("A rental refund is still processing. Wait for settlement before cancellation.");
    const linkedRequest=b.cancellationDecision?.changeRequestId?await ctx.db.get(b.cancellationDecision.changeRequestId):null;
    const completedChangeRequestId=linkedRequest?.bookingId===bookingId && linkedRequest.kind==="cancel" && linkedRequest.status==="approved" && linkedRequest.execution?.operation==="cancellation" && linkedRequest.execution.status==="applied" && linkedRequest.execution.operationKey===cancellationRequestKey(bookingId,linkedRequest._id) ? linkedRequest._id : undefined;
    const rentalCredits=await rentalCreditSources(ctx,b);
    return {
      completedChangeRequestId,
      paymentSources:await rentalPaymentSources(ctx,b),
      rentalCreditAllocations:rentalCredits,
      spentCreditPence:checkoutCreditSpentPence(b)+rentalCredits.reduce((sum:number,row:any)=>sum+row.amountPence,0),
      rentalOnlyRefundEvidence:rentalOnlyRefundEvidence(refundJobs,bookingId,acct?._id),
      cancellationDecision:b.cancellationDecision??null,
      accountId: acct?._id ?? null,
      guestEmail: (b.guestEmail ?? "").trim().toLowerCase(),
      status: b.status,
      verificationProvider: b.verificationProvider ?? null,
      idVerifyStatus: b.idVerifyStatus ?? null,
      diditSessionId: b.diditSessionId ?? null,
      diditEventId: b.diditEventId ?? null,
      paidConfirmedAt: b.paidConfirmedAt ?? null,
      checkoutPaidAt: b.checkoutPaidAt ?? null,
      checkoutPaymentAmountPence: b.checkoutPaymentAmountPence ?? null,
      checkoutPaymentCurrency: b.checkoutPaymentCurrency ?? null,
      checkoutPaymentStatus: b.checkoutPaymentStatus ?? null,
      checkoutExpectedAmountPence: b.checkoutExpectedAmountPence ?? null,
      rentalPaidPence: b.rentalPaidPence ?? null,
      verificationConfirmationIssue: b.verificationConfirmationIssue,
      stripeCheckoutSessionId: b.stripeCheckoutSessionId ?? null,
      total: b.total,
      creditApplied: b.creditApplied ?? 0,
      membershipCreditApplied: b.membershipCreditApplied ?? 0,
      depositAmount: b.depositAmount,
      depositRefundAmount:b.depositRefundAmount??0,
      currency: b.currency ?? "GBP",
      stripePaymentIntentId: b.stripePaymentIntentId ?? null,
      stripeDepositIntentId: b.stripeDepositIntentId ?? null,
      depositHoldRenewalIntentId: b.depositHoldRenewalIntentId ?? null,
      depositHoldPreviousIntentIds: b.depositHoldPreviousIntentIds ?? [],
      cancelledAt: b.cancelledAt ?? null,
      earliestStart: b.lineItems.length ? Math.min(...b.lineItems.map((li) => li.start)) : null,
      siteOnly: res.every((r) => r.source === "site"), // never customer-cancel Hygglo-sourced rows
      hasCommittedSiteInventory: res.some((r) => r.source === "site" && ["confirmed", "active"].includes(r.status)),
    };
  },
});

async function assertCancellationInventoryResolved(ctx: any, bookingId: any) {
 const rows=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).collect();
 await assertCancellationInventoryRowsResolved(ctx,rows);
 return rows;
}

export const prepareInventoryConflictRefund=internalMutation({args:{bookingId:v.id("bookings"),sessionId:v.string(),paymentIntentId:v.string(),reason:v.string()},handler:async(ctx,args)=>{
 const b=await ctx.db.get(args.bookingId);
 assertNoHandoverClosureAllowsRentalTransition(b);
 if(!b||b.status!=="pending_verification"||!(b.verificationConfirmationIssue==="inventory_unavailable"||b.verificationConfirmationIssue==="manager_capacity_conflict")||b.stripeCheckoutSessionId!==args.sessionId||b.stripePaymentIntentId!==args.paymentIntentId)throw Error("The paid unconfirmed rental or its stock issue changed. Review again.");
 assertDateStockTransferResolved(b);
 await assertCancellationInventoryResolved(ctx,args.bookingId);
 const reason=args.reason.trim();if(reason.length<5||reason.length>400)throw Error("Record a reason between 5 and 400 characters.");
 if(b.cancellationDecision){if(b.cancellationDecision.inventoryConflictRefund&&b.cancellationDecision.inventoryConflictReason===reason)return b.cancellationDecision;throw Error("Another cancellation decision is already in progress.");}
 if(b.returnDecision||b.activeAdditionId||b.activeExtensionId||b.activePriceAdjustmentId||b.activeItemSwapId||b.activeExchangeProposalId||b.activeDeliveryQuoteId||b.membershipCheckoutId||(b.membershipCreditApplied??0)>0||((b.creditApplied??0)>0&&(b.checkoutCreditState!=="unspent"||b.paidConfirmedAt)))throw Error("This booking has other financial activity and needs individual review.");
 if((b.creditApplied??0)>0){
  const account=b.accountId?await ctx.db.get(b.accountId):await ctx.db.query("accounts").withIndex("by_email",q=>q.eq("email",(b.guestEmail??"").trim().toLowerCase())).first();
  if(!account||!b.creditAllocations?.length||b.creditAllocations.reduce((sum,a)=>sum+Math.round(a.amount*100),0)!==Math.round((b.creditApplied??0)*100))throw Error("Credit funding requires individual review.");
  for(const allocation of b.creditAllocations){const source=await ctx.db.get(allocation.creditId);if(!source||source.accountId!==account._id||(source.revokedPendingPence??0)>0)throw Error("Reversed or uncertain credit requires individual review.");}
 }
 const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",args.bookingId)).take(1);
 if(refunds.length)throw Error("Existing refund history requires individual review.");
 const decision={kind:"full_refund" as const,createdAt:Date.now(),inventoryConflictRefund:true,inventoryConflictReason:reason};
 await ctx.db.patch(args.bookingId,{cancellationDecision:decision});return decision;
}});

/** Freeze cancellation policy and order edits before any external payment call. */
export const prepareCancellation=internalMutation({args:{bookingId:v.id("bookings"),fullCreditOfferId:v.optional(v.id("rental_credit_offers")),operatorOfferId:v.optional(v.id("operator_cancellation_offers")),changeRequestId:v.optional(v.id("rental_change_requests")),expectedAccountId:v.union(v.id("accounts"),v.null()),expectedCancellationKind:v.optional(v.union(v.literal("full_refund"),v.literal("store_credit"),v.literal("no_refund"))),customerChoice:v.optional(v.union(v.literal("refund"),v.literal("credit"))),customerUnpaidOnly:v.optional(v.boolean()),expectedSnapshot:v.optional(v.string())},handler:async(ctx,{bookingId,fullCreditOfferId,operatorOfferId,changeRequestId,expectedAccountId,expectedCancellationKind,customerChoice,customerUnpaidOnly,expectedSnapshot})=>{
 await assertSwapStockReconciled(ctx, bookingId, undefined, true);
 const b=await ctx.db.get(bookingId);if(!b)throw Error("Only an unstarted rental can be cancelled");
 assertNoHandoverClosureAllowsRentalTransition(b);
 if(((await accountForRental(ctx,b))?._id??null)!==expectedAccountId)throw Error("The rental ownership changed. Review it before cancellation.");
 const jobs=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(101);
 if(jobs.length>100)throw Error("Rental refund history needs review before cancellation.");
 if(expectedSnapshot!==undefined&&rentalControlsSnapshot(b,jobs)!==expectedSnapshot)throw Error("The rental changed. Review cancellation again before starting it.");
 if(customerUnpaidOnly){
  if(b.status!=="pending_payment"||hasCheckoutPaymentEvidence(b)||b.stripePaymentIntentId)
   throw Error("Payment or booking status changed. Send a cancellation request so the team can review it.");
  const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).collect();
  if(reservations.some((r:any)=>r.source==="site"&&["confirmed","active"].includes(r.status)))
   throw Error("This checkout has committed stock and needs team review before cancellation.");
  if(reservations.some((r:any)=>r.source!=="site"))
   throw Error("Only unpaid direct checkouts can be abandoned here.");
 }
 assertDateStockTransferResolved(b);
 await assertCancellationInventoryResolved(ctx,bookingId);
 const approvedCancellationRequest=changeRequestId?await approvedRequest(ctx,b,changeRequestId,"cancellation",cancellationRequestKey(bookingId,changeRequestId)):null;
 const boundCreditOfferId=approvedCancellationRequest?.creditOfferId??(!changeRequestId?b.cancellationDecision?.fullCreditOfferId:undefined);
 if(fullCreditOfferId!==undefined&&fullCreditOfferId!==boundCreditOfferId)throw Error("The credit offer does not match the renter's approved cancellation request.");
 fullCreditOfferId=boundCreditOfferId;
 const pendingVerificationRequestCancellation=b.status==="pending_verification"&&b.verificationProvider==="didit"&&!!approvedCancellationRequest;
 const savedAdminSettlement = b.status === "cancelled" && b.cancellationDecision?.adminSettlementId
   ? await ctx.db.get(b.cancellationDecision.adminSettlementId)
   : null;
 const resumeAdminSettlement = !!b.cancellationDecision?.quote && savedAdminSettlement?.bookingId === bookingId &&
   (savedAdminSettlement.accountId ?? null) === expectedAccountId && savedAdminSettlement.state !== "quoting";
 if(b.returnDecision)throw Error("Return settlement is in progress; finish it first");await assertActiveItemSwapReady(ctx,b,true);if((b?.activeAdditionId || b?.activeExtensionId || b?.activePriceAdjustmentId))throw Error("Finish or withdraw the open rental change before cancellation");const rejectedDiditPaidBooking=isRejectedPendingDiditBooking(b);if(rejectedDiditPaidBooking&&(fullCreditOfferId||operatorOfferId||b.cancellationDecision?.operatorOfferId))throw Error("A declined verification booking can only receive its original payment settlement, without a cancellation bonus.");
 if(!(["confirmed","pending_payment"].includes(b.status)||rejectedDiditPaidBooking||pendingVerificationRequestCancellation||
   b.status==="pending_verification"&&b.cancellationDecision?.inventoryConflictRefund||
   b.status==="cancelled"&&operatorOfferId&&b.cancellationDecision?.operatorOfferId===operatorOfferId||resumeAdminSettlement))
   throw Error("Only an unstarted rental can be cancelled");
 if(b?.activeDeliveryQuoteId)throw Error("Finish or withdraw the delivery payment before cancellation.");
 if(!b.cancellationDecision && (["starting","processing"].includes(b.depositHoldRenewalStatus ?? "") ||
  (b.status === "confirmed" && b.depositHoldAmount && b.depositHoldStatus === "awaiting_payment"))) throw Error("Security hold setup or renewal is still processing. Please retry once it is resolved.");
 if(operatorOfferId){const offer=await ctx.db.get(operatorOfferId);if(!offer||offer.bookingId!==bookingId||offer.state!=="chosen"||!offer.choice)throw Error("The operator cancellation choice is not ready.");const account=await ctx.db.get(offer.accountId);if(offer.choice==="credit"&&!operatorCancellationCreditAllowed(account,offer))throw Error("The account restriction changed after this cancellation offer. The original-payment refund is the only choice.");}
 if(b.cancellationDecision){
  if(customerUnpaidOnly&&b.cancellationDecision.unpaidCustomerCheckout!==true)
   throw Error("Another cancellation is already processing. Contact the team.");
  if(b.cancellationDecision.operatorOfferId!==operatorOfferId)throw Error("Another cancellation choice is already processing.");
  if(expectedCancellationKind && b.cancellationDecision.kind!==expectedCancellationKind)throw Error("Cancellation eligibility changed. Review the current terms before confirming again.");
  if(b.cancellationDecision.customerChoice!==customerChoice)throw Error("The cancellation choice changed. Review the current settlement before retrying.");
  if(b.cancellationDecision.fullCreditOfferId !== fullCreditOfferId)throw Error("Another cancellation choice is already processing. Contact the team.");
  if(changeRequestId !== undefined && b.cancellationDecision.changeRequestId !== changeRequestId)throw Error("Another cancellation request is already processing. Contact the team.");
  return b.cancellationDecision;
 }
 const request=approvedCancellationRequest;
 const acceptedTermsVersion=b.agreementDocs?.find((doc:any)=>doc.kind==="cancellation")?.version??"2026-10-v10";
 if(request)assertCancellationRequestCurrent(b,request,customerChoice);
 if(fullCreditOfferId){const offer=await ctx.db.get(fullCreditOfferId);if(offer?.accountId!==request?.accountId)throw Error("The credit offer does not belong to the approved renter.");assertCreditOffer(offer,b);if(offer?.status!=="offered")throw Error("Credit offer already settled");}
 if(jobs.some(rentalRefundBlocksNewOperation))throw Error("A refund is still processing");
 const kind=request?.cancellationKindAtRequest??bookingCancelKind(b,Date.now());
 if(expectedCancellationKind && kind!==expectedCancellationKind)throw Error("Cancellation eligibility changed. Review the current terms before confirming again.");
 const hasCurrentCancellationTerms=b.agreementDocs?.some((doc:any)=>doc.kind==="cancellation"&&isNoRefundWithin48HoursCancellationVersion(doc.version));
 if(request&&hasCurrentCancellationTerms&&kind==="full_refund"&&!request.cancellationChoice)throw Error("This request has no saved renter choice. Ask them to submit a new cancellation request.");
 if(customerChoice&&(!hasCurrentCancellationTerms||kind!=="full_refund")){
  const fullRefundWindow=cancellationTimingBasis("full_refund",acceptedTermsVersion);
  throw Error(fullRefundWindow
   ?`A refund or credit choice is available only when ${fullRefundWindow.toLowerCase()} and more than 48 hours remain before scheduled pickup.`
   :"A refund or credit choice is not available under the cancellation terms accepted for this rental.");
 }
 const expiredProposal=b.activeItemSwapId?await expireUnacceptedItemSwap(ctx,b):null;
 if(expiredProposal){const account=await accountForRental(ctx,b);if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId,sender:"system",text:"The pending equipment-change offer closed while cancellation was being prepared. Your confirmed booking items and price are unchanged."});}
 if(changeRequestId)await startRequest(ctx,b,changeRequestId,"cancellation",cancellationRequestKey(bookingId,changeRequestId));
 const decision={kind,createdAt:Date.now(),...(customerUnpaidOnly?{unpaidCustomerCheckout:true as const}:{}),...(customerChoice?{customerChoice}:{}),...(fullCreditOfferId?{fullCreditOfferId}:{}),...(changeRequestId?{changeRequestId}:{})};await ctx.db.patch(bookingId,{cancellationDecision:decision,...(isPickupHoldPolicyVersion(b.securityHoldPolicyVersion)?{securityHoldRetryAt:undefined}:{})});
 if(customerUnpaidOnly&&expectedAccountId)await ctx.scheduler.runAfter(60_000,internal.checkout.recoverUnpaidCheckoutCancellation,{bookingId,accountId:expectedAccountId,preparedAt:decision.createdAt,attempt:1});
 return decision;
}});
export const recordCancellationQuote=internalMutation({args:{bookingId:v.id("bookings"),quote:v.object({mode:v.union(v.literal("none"),v.literal("refund"),v.literal("credit"),v.literal("no_refund")),refundAmount:v.number(),creditAmount:v.number(),bonusCreditAmount:v.optional(v.number()),paymentIntentId:v.optional(v.string()),sourceVersion:v.optional(v.union(v.literal(1),v.literal(2))),allocations:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()})))})},handler:async(ctx,{bookingId,quote})=>{
 const b=await ctx.db.get(bookingId);if(!b?.cancellationDecision)throw Error("Cancellation has not been prepared");
 if(b.cancellationDecision.quote)return b.cancellationDecision.quote;
 if(b.cancellationDecision.operatorOfferId){
  const offer=await ctx.db.get(b.cancellationDecision.operatorOfferId);
  if(!offer||offer.state!=="chosen"||!offer.choice)throw Error("The operator cancellation choice is not ready.");
  const account=await ctx.db.get(offer.accountId);
  if(offer.choice==="credit"&&!operatorCancellationCreditAllowed(account,offer))throw Error("The account restriction changed after this cancellation offer. The original-payment refund is the only choice.");
  const options=operatorCancellationOptions({cashRemainingPence:offer.cashRemainingPence!,securityRemainingPence:offer.securityRemainingPence!,spentCreditPence:offer.spentCreditPence!}),credit=offer.choice==="credit";
  if(quote.mode!==(credit?"credit":"refund")||Math.round(quote.refundAmount*100)!==(credit?options.credit.cardRefundPence:options.refund.cardRefundPence)||Math.round(quote.creditAmount*100)!==(credit?options.credit.creditPence:options.refund.restoredCreditPence)||Math.round((quote.bonusCreditAmount??0)*100)!==(credit?options.credit.bonusPence:0))throw Error("The cancellation quote does not match the selected settlement.");
 }
 if(quote.mode==="credit")await alertObservedRefundsForCredit(ctx,b);
 await ctx.db.patch(bookingId,{cancellationDecision:{...b.cancellationDecision,quote}});return quote;
}});

/** Atomically finalise a cancellation: flip status, free the ledger, issue store credit if late,
 *  post a chat note, schedule the email. Idempotent (no-op if already cancelled). The Stripe
 *  refund itself is done by the action before calling this. */
export const _finalizeCancellation = fencedInternalMutation({
  args: {
    bookingId: v.id("bookings"),
    accountId: v.optional(v.id("accounts")),
    mode: v.union(v.literal("none"), v.literal("refund"), v.literal("credit"), v.literal("no_refund")),
    refundAmount: v.number(),
    creditAmount: v.number(),
    currency: v.string(),
    adminReason: v.optional(v.string()),
  },
  handler: async (ctx, { bookingId, accountId, mode, refundAmount, creditAmount, currency, adminReason }) => {
    const b = await ctx.db.get(bookingId);
    if (!b) return { ok: false as const };
    const adminSettlement=b.cancellationDecision?.adminSettlementId?await ctx.db.get(b.cancellationDecision.adminSettlementId):null;
    if(b.cancellationDecision?.adminSettlementId&&(!adminSettlement||adminSettlement.bookingId!==bookingId||adminSettlement.accountId!==accountId||adminSettlement.state==="quoting"||adminSettlement.state==="accepted"&&(!b.cancellationDecision.quote||Math.round((b.cancellationDecision.quote.creditAmount??0)*100)!==adminSettlement.creditPence||Math.round((b.cancellationDecision.quote.refundAmount??0)*100)!==((adminSettlement.rentalRefundPence??0)+(adminSettlement.securityRefundPence??0)))))throw Error("The admin cancellation settlement is not fully frozen.");
    assertDateStockTransferResolved(b);
    const cancellationReservations = await assertCancellationInventoryResolved(ctx,bookingId);
    const cancellationJob = await ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", bookingId)).unique();
    if (b.cancellationDecision?.changeRequestId && !cancellationJob) throw Error("The linked cancellation settlement has not been prepared.");
    if (cancellationJob?.receipts.some(r => r.status !== "succeeded")&&!adminSettlement) throw Error("Stripe cancellation settlement is incomplete.");
    if (cancellationJob && (!b.cancellationDecision?.quote ||
        b.cancellationDecision.quote.mode !== mode || b.cancellationDecision.quote.refundAmount !== refundAmount ||
        b.cancellationDecision.quote.creditAmount !== creditAmount || cancellationJob.accountId !== accountId ||
        currency.toLowerCase() !== (b.currency ?? "GBP").toLowerCase())) throw Error("The frozen cancellation settlement changed.");
    const membershipAccount = accountId ? await ctx.db.get(accountId) : await ctx.db.query("accounts").withIndex("by_email",q=>q.eq("email",b.guestEmail??"")).first();
    const operatorOffer=b.cancellationDecision?.operatorOfferId?await ctx.db.get(b.cancellationDecision.operatorOfferId):null;
    if (b.status === "cancelled" && (!operatorOffer||operatorOffer.state==="settled")) return { ok: true as const, already: true };
    if(creditAmount>0&&!accountId)throw Error("The renter account is required to restore cancellation credit.");
    await assertCancellationCheckoutCreditIntegrity(ctx,b,accountId);
    await assertSwapStockReconciled(ctx, bookingId, undefined, true);
    await assertActiveItemSwapReady(ctx, b, true);
    if (b.activeItemSwapId) await expireUnacceptedItemSwap(ctx, b);
    if(operatorOffer && (operatorOffer.state!=="chosen"||!cancellationJob))throw Error("Operator cancellation settlement is incomplete.");
    if(operatorOffer?.choice==="credit"&&!operatorCancellationCreditAllowed(membershipAccount,operatorOffer))throw new ConvexError({code:"CANCELLATION_REVIEW",message:"The account restriction changed after its cancellation choice. No account credit was issued; review the frozen settlement."});
    await stopMatchingRecovery(ctx,b.guestEmail??"",b.lineItems,bookingId);
    if (membershipAccount?.membershipPerksPendingBookingId === bookingId)
      await ctx.db.patch(membershipAccount._id,{membershipPerksPendingBookingId:undefined});
    const operationCreditRows=await ctx.db.query("rental_credit_reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).take(101);
    if(operationCreditRows.length>100)throw Error("Rental account-credit history needs review before cancellation.");
    if(creditAmount>0&&accountId)for(const reservation of operationCreditRows)if(reservation.state==="consumed"){
      await assertRentalCreditReservationOwner(ctx,reservation);
      if(reservation.accountId!==accountId)throw Error("The rental account-credit reservation belongs to another account. Review before cancellation.");
    }
    for(const reservation of operationCreditRows)if(reservation.state==="reserved"){
      await assertRentalCreditReservationOwner(ctx,reservation);
      await releaseRentalCredit(ctx,reservation.operationType,reservation.operationId);
    }

    let creditId: any = undefined,totalIssuedPence=0,firstCreditExpiry=Infinity;
    if (creditAmount > 0 && accountId) {
      const now = Date.now();
      const grant = b.membershipCreditGrantId ? await ctx.db.get(b.membershipCreditGrantId) : null;
      const restoredMembership = grant ? Math.min(Math.round(creditAmount * 100), checkoutMembershipCreditSpentPence(b)) : 0;
      const account = await ctx.db.get(accountId);
      if(!account)throw Error("The account holding this credit no longer exists.");
      // Returning credit spent from a reversed membership first clears its
      // future-credit offset, rather than creating fresh unbacked credit.
      const debt=membershipCreditDebt(account);
      const offset = grant?.revokedPence ? Math.min(restoredMembership, debt) : 0;
      if (offset) await ctx.db.patch(accountId,{membershipCreditDebtPence:membershipCreditDebt(account,-offset)});
      const issue = (amountPence: number, linked: boolean, kind:"refund"|"earned"="earned", source?:any,reasonType?:string) => {
        const expiry=now + CANCELLATION_CREDIT_DAYS * 86400000;
        totalIssuedPence+=amountPence;firstCreditExpiry=Math.min(firstCreditExpiry,expiry);
        return ctx.db.insert("credits", {
        kind,
        accountId,
        amount: amountPence / 100,
        remaining: amountPence / 100,
        currency,
        reason: `${reasonType??(b.cancellationDecision?.fullCreditOfferId ? "consented_full_credit" : mode === "refund" ? "restored_credit" : operatorOffer?"operator_cancellation_credit":"late_cancellation")}:${bookingId}`,
        bookingId,
        createdAt: now,
        expiresAt: expiry,
        status: "active",
        ...(source?.membershipGrantId ? {membershipInvoiceId:source.membershipInvoiceId,membershipGrantId:source.membershipGrantId} : linked && grant ? {membershipInvoiceId:grant.invoiceId,membershipGrantId:grant._id} : {}),
      });};
      const bonus=Math.round((operatorOffer?b.cancellationDecision?.quote?.bonusCreditAmount??0:0)*100);
      if(!Number.isSafeInteger(bonus)||bonus<0||bonus>Math.round(creditAmount*100))throw Error("Invalid cancellation bonus.");
      const ordinary = Math.round(creditAmount * 100)-restoredMembership-bonus;
      if (ordinary > 0){
        const originalSpent=checkoutCreditSpentPence(b)-checkoutMembershipCreditSpentPence(b);
        const consumedOperations=operationCreditRows.filter((r:any)=>r.state==="consumed"&&String(r.checkoutFundingBookingId??"")!==String(bookingId)).sort((a:any,b:any)=>(a.createdAt??0)-(b.createdAt??0)||String(a._id).localeCompare(String(b._id)));
        const operationSpent=consumedOperations.reduce((sum:number,r:any)=>{
          const original=r.amountPence,restored=r.restoredPence??0;
          if(!Number.isSafeInteger(original)||!Number.isSafeInteger(restored)||original<0||restored<0||restored>original)throw Error("An operation account-credit allocation needs review before cancellation.");
          return sum+original-restored;
        },0);
        const oldSpent=originalSpent+operationSpent;
        const restoreTotal=Math.min(ordinary,oldSpent);
        let restore=Math.min(restoreTotal,originalSpent);
        if(b.creditAllocations){
          for(const a of b.creditAllocations){
            const source=await ctx.db.get(a.creditId),take=Math.min(restore,Math.round(a.amount*100));
            if(take>0){
              const oldGrant=source?.membershipGrantId?await ctx.db.get(source.membershipGrantId):null;
              const currentAccount=await ctx.db.get(accountId);
              if(!currentAccount)throw Error("The account holding this credit no longer exists.");
              const debt=membershipCreditDebt(currentAccount),clear=oldGrant?.revokedPence?Math.min(take,debt):0;
              if(clear)await ctx.db.patch(accountId,{membershipCreditDebtPence:membershipCreditDebt(currentAccount,-clear)});
              if(take>clear)creditId=await issue(take-clear,false,a.kind,source);
              restore-=take;
            }
          }
          if(restore!==0)throw Error("Checkout credit restoration needs reconciliation before cancellation.");
        }else if(restore>0){creditId=await issue(restore,false,"earned");restore=0;}
        let operationRestore=Math.min(Math.max(0,restoreTotal-Math.min(restoreTotal,originalSpent)),operationSpent);
        if(operationRestore>0){
          for(const reservation of consumedOperations){
            const availablePence=reservation.amountPence-(reservation.restoredPence??0);
            if(!Number.isSafeInteger(availablePence)||availablePence<0)throw Error("An operation account-credit allocation needs review before cancellation.");
            const takePence=Math.min(operationRestore,availablePence);
            if(takePence<=0)continue;
            const restored=await restoreRentalCredit(ctx,reservation.operationType,reservation.operationId,(reservation.restoredPence??0)+takePence,`rental-cancellation-${bookingId}`);
            totalIssuedPence+=restored.issuedPence??0;
            for(const restoredCreditId of restored.creditIds??[])creditId=restoredCreditId;
            if(restored.issuedPence&&restored.expiresAt)firstCreditExpiry=Math.min(firstCreditExpiry,restored.expiresAt);
            operationRestore-=takePence;
            if(operationRestore===0)break;
          }
          if(operationRestore>0)throw Error("The cancellation credit exceeds the unreturned operation account-credit sources.");
        }
        const cash=ordinary-restoreTotal;
        if(cash>0)creditId=await issue(cash,false,"refund");
      }
      if (restoredMembership > offset) creditId = await issue(restoredMembership-offset,!!grant && (grant.membershipRefundedPence ?? 0) < grant.paidMembershipPence);
      if(bonus>0)creditId=await issue(bonus,false,"earned",undefined,"operator_cancellation_bonus");
    }
    if(b.cancellationDecision?.fullCreditOfferId){
      const offer=await ctx.db.get(b.cancellationDecision.fullCreditOfferId);
      if(!offer||offer.bookingId!==bookingId||offer.accountId!==accountId||offer.status!=="offered"||mode!=="credit"||refundAmount!==0||!creditId||!Number.isSafeInteger(offer.amountPence)||offer.amountPence!==Math.round(creditAmount*100)||totalIssuedPence!==offer.amountPence)throw Error("The selected credit offer could not be issued in full. Review the settlement before completing cancellation.");
      await ctx.db.patch(offer._id,{status:"accepted",acceptedAt:Date.now()});
    }
    const offsetPence = Math.round(creditAmount * 100) - totalIssuedPence;
    if(totalIssuedPence>0&&accountId&&creditId)await ctx.db.insert("credit_issues",{requestId:`rental-cancellation-${bookingId}`,bookingId,accountId,creditId,amountPence:totalIssuedPence,bonusPence:Math.round((b.cancellationDecision?.quote?.bonusCreditAmount??0)*100),reason:adminSettlement?`Admin cancellation credit · ${adminSettlement.reason}`:operatorOffer&&mode==="credit"?"Cancelled rental · account credit +30%":mode==="refund"?"Previously used account credit restored":"Rental cancellation credit",createdAt:Date.now(),expiresAt:firstCreditExpiry});
    if(adminSettlement){const providerPending=!!cancellationJob?.receipts.some(r=>r.status!=="succeeded"),providerFailed=!!cancellationJob?.receipts.some(r=>r.status==="failed");await ctx.db.patch(adminSettlement._id,{creditStatus:creditAmount>0?"issued":"not_required",creditIssueRequestId:totalIssuedPence>0?`rental-cancellation-${bookingId}`:undefined,state:providerFailed||adminSettlement.holdStatus==="attention"?"attention":providerPending||adminSettlement.holdStatus!=="released"?"refund_pending":"settled",updatedAt:Date.now()});}
    if (b.membershipCheckoutId) {
      const member=await ctx.db.get(b.membershipCheckoutId);
      if(member && ["creating","open"].includes(member.state)) await ctx.db.patch(member._id,{state:"expired"});
    }
    await releaseReferral(ctx,b);
    const cancelledAt = Date.now();
    await ctx.db.patch(bookingId, {
      status: "cancelled",
      cancelledAt,
      adminCancellationReason: adminReason,
      refundAmount,
      creditIssuedId: creditId,
      cancellationCreditSettlement: { issuedPence: totalIssuedPence, offsetPence },
      depositRefunded: b.cancellationDecision?.fullCreditOfferId ? (b.depositRefunded ?? false) : mode !== "none" ? true : (b.depositRefunded ?? false),
    });
    if (b.status !== "cancelled") await bumpVerificationRetentionRevision(ctx,b);
    await reconcileReleasedCredit(ctx,b);
    for (const r of cancellationReservations) {
      if (r.extensionRequestId !== undefined || r.externalRef !== undefined) continue;
      if (r.status === "hold") await ctx.db.delete(r._id);
      else if (["confirmed", "active"].includes(r.status)) await ctx.db.patch(r._id, { status: "cancelled" });
    }
    await resolveCheckoutStockReviewAlert(ctx, bookingId);
    await resolveVerificationStockReviewAlert(ctx, bookingId);
    if (accountId) {
      const creditNotice = (totalIssuedPence > 0 ? ` £${(totalIssuedPence / 100).toFixed(2)} account credit was added.` : "")
        + (offsetPence > 0 ? ` £${(offsetPence / 100).toFixed(2)} was applied to a previous membership credit reversal.` : "");
      const diditDeclined = b.verificationProvider === "didit" && b.idVerifyStatus === "rejected" && adminReason === "Didit verification was declined";
      const note = adminSettlement
        ? `Your booking was cancelled by DB Cinema. ${adminSettlement.securityRefundPence ? `£${(adminSettlement.securityRefundPence/100).toFixed(2)} refundable security and ` : ""}${adminSettlement.rentalRefundPence ? `£${(adminSettlement.rentalRefundPence/100).toFixed(2)} of the rental payment ` : ""}${refundAmount>0 ? "is being returned to your original card" : "No rental card refund was selected"}.${creditNotice}${cancellationJob?.receipts.some(r=>r.status!=="succeeded") ? " The card refund is still processing; check this rental for its status." : ""}`
        : diditDeclined
        ? mode === "credit"
          ? `Didit could not approve verification, so this rental was cancelled.${refundAmount > 0 ? ` £${refundAmount} is being returned to your card.` : ""}${creditNotice} No cancellation bonus applies. If you believe the result is wrong, use Didit’s resubmission option if available or contact our team. A rental cannot proceed under another person’s identity.`
          : mode === "refund"
            ? `Didit could not approve verification, so this rental was cancelled. £${refundAmount} is being returned to your card under the accepted terms.${creditNotice} No cancellation bonus applies. If you believe the result is wrong, use Didit’s resubmission option if available or contact our team. A rental cannot proceed under another person’s identity.`
            : `Didit could not approve verification, so this rental was cancelled under the accepted terms. No cancellation bonus applies. If you believe the result is wrong, use Didit’s resubmission option if available or contact our team. A rental cannot proceed under another person’s identity.`
        : mode === "credit"
          ? `Your booking was cancelled.${refundAmount > 0 ? ` £${refundAmount} of separately refundable security is being returned to your card.` : ""}${creditNotice} No rental cash refund is issued for the amount converted to credit.`
          : mode === "refund"
            ? `Your booking was cancelled. £${refundAmount} is being returned to your card.${creditNotice}`
            : mode === "no_refund"
              ? `Your booking was cancelled. No rental refund or account credit is due under the accepted terms.${refundAmount > 0 ? ` Separately refundable security of £${refundAmount} is being returned to your card.` : ""}`
              : `Your booking was cancelled.`;
      await postRentalMessage(ctx, { accountId, bookingId, sender: "system", text: note, meta: {
        kind: "rental_cancellation_complete", cancelledAt,
        ...(b.cancellationDecision?.changeRequestId ? { type: "rental_change_applied", changeRequestId: b.cancellationDecision.changeRequestId } : {}),
      } });
    }
    const cancelledAccount = await accountForRental(ctx, await ctx.db.get(bookingId));
    if(cancelledAccount) await queueOwnerNotification(ctx,{eventKey:`cancelled:${bookingId}`,kind:"booking_cancelled",accountId:cancelledAccount._id,bookingId,title:"Rental cancelled",body:"Open the rental for the current refund, account credit and stock status."});
    await queueRentalEmail(ctx,bookingId,"cancellation",{mode,refundAmount,creditAmount});
    await queueRmv2Sync(ctx, bookingId);
    if(operatorOffer)await ctx.db.patch(operatorOffer._id,{state:"settled",dueAt:undefined,leaseUntil:0,updatedAt:Date.now()});
    if(b.cancellationDecision?.changeRequestId)await finishRequest(ctx,b,b.cancellationDecision.changeRequestId,"cancellation",cancellationRequestKey(bookingId,b.cancellationDecision.changeRequestId),mode==="no_refund"?`Rental cancelled under the accepted terms. No rental refund or account credit is due; any separately refundable security has been settled.`:`Rental cancelled. Card refund £${refundAmount.toFixed(2)}; account credit £${(totalIssuedPence / 100).toFixed(2)}.${offsetPence > 0 ? ` £${(offsetPence / 100).toFixed(2)} was applied to a previous membership credit reversal.` : ""} Any uncaptured card authorisations have been released.`);
    return { ok: true as const, creditId };
  },
});

async function revokeReuse(ctx: any, sourceBookingId: any, expiryOnly = false) {
  const source = await ctx.db.get(sourceBookingId);
  if (!source) return;
  const account = await accountForRental(ctx, source);
  if (account?.rentalVerification?.sourceBookingId === sourceBookingId) await ctx.db.patch(account._id, { rentalVerification: undefined, idVerified: false });
  if (expiryOnly) return;
  if(SOURCE_LEVEL_FENCE_READY){
    const dependent = await ctx.db.query("bookings").withIndex("by_verification_reused", (q: any) => q.eq("verificationReusedFrom", sourceBookingId)).first();
    if(dependent && !source.verificationReuseRevocation) await bumpVerificationRetentionRevision(ctx,source);
    if(!await queueReuseRevocation(ctx,source))throw Error("Verification revocation source changed.");
    return;
  }
  const reused = await ctx.db.query("bookings").withIndex("by_verification_reused", (q: any) => q.eq("verificationReusedFrom", sourceBookingId)).collect();
  if (reused.length) await bumpVerificationRetentionRevision(ctx,source);
  for (const b of reused) if (["pending_verification", "confirmed", "active"].includes(b.status) && b.idVerifyStatus === "verified") {
    await retainVerificationArchiveLink(ctx,b);
    await ctx.db.patch(b._id, { idVerifyStatus: "requires_input", verificationEvidenceRevision: nextVerificationEvidenceRevision(b), verificationExpiresAt: undefined, verificationReusedFrom: undefined, diditProviderPendingRevision:undefined, verificationNote: "Your previous verification changed. Please complete a new check before handover." });
    await verificationUpdateMessage(ctx, b._id, "verified", "requires_input");
    await queueRmv2Sync(ctx, b._id);
  }
}
export const revokeVerificationReuse = fencedInternalMutation({
  args: { sourceBookingId: v.id("bookings"), sessionId:v.optional(v.string()), expectedEventId:v.optional(v.union(v.string(),v.null())),
    expectedEventAt:v.optional(v.union(v.number(),v.null())), expectedManualDecisionAt:v.optional(v.union(v.number(),v.null())), expectedVerifiedAt:v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (args.expectedEventId !== undefined) {
      const source=await ctx.db.get(args.sourceBookingId);
      if (!source || source.diditSessionId!==args.sessionId || (source.diditEventId??null)!==args.expectedEventId ||
          (source.diditEventAt??null)!==args.expectedEventAt || (source.diditManualDecisionAt??null)!==args.expectedManualDecisionAt ||
          args.expectedVerifiedAt === undefined || source.idVerifiedAt !== args.expectedVerifiedAt) return false;
      await ctx.db.patch(source._id,{verificationReuseBlockedSessionId:source.diditSessionId,verificationReuseBlockReason:"The provider decision is no longer eligible for reuse."});
    }
    await revokeReuse(ctx, args.sourceBookingId);
    return true;
  },
});
async function potentialVerificationReuse(ctx: any, bookingId: any) {
    const b = await ctx.db.get(bookingId);
    if (!b || noHandoverClosureBlocksRentalTransition(b) || !b.accountId || !verificationBookingOpen(b.status) || b.verificationProvider !== "didit" ||
        (b.accountAccessRequired === true && !guestVerificationReuseEnabled()) ||
        !verificationReuseEligibleStatus(b) ||
        !!b.diditSessionId || b.verificationFreshRequired || hasCurrentDiditConcern(b) ||
        b.idVerificationSource === "manual" || b.diditManualDecisionAt ||
        (b.diditSessionId && b.verificationReuseBlockedSessionId === b.diditSessionId) || !verificationCanStart(b)) return null;
    if (b.accountAccessRequired === true && !await verificationReuseTargetAttested(ctx,b)) return null;
    const account: Doc<"accounts"> | null = await accountForRental(ctx,b);
    const competingClaim = account && await activeDiditClaimCompetes(ctx, account, b._id);
    if (guestVerificationReuseEnabled() && account && (competingClaim || await guestDiditConflict(ctx,account,b._id))) return null;
    if (b.accountAccessRequired === true && (!account || !!b.diditSessionClaim || !!b.diditCreationUnknown || !!b.diditRecoveredUnusedSessionId || competingClaim || await guestDiditConflict(ctx,account,b._id))) return null;
    if (!validReuse(account?.rentalVerification, b)) return null;
    const source = await ctx.db.get(account!.rentalVerification!.sourceBookingId);
    if (diditSourceRotationPending(source,account) || !verificationRecordMatchesSource(account?.rentalVerification,source) || !source?.diditSessionId || source.verificationReuseBlockedSessionId === source.diditSessionId || source.accountId !== account?._id || !await verificationReuseOwnerMatches(ctx,source) || !belongsToRentalAccount(source,account) || source.idVerifyStatus !== "verified" || source.idVerificationSource !== "didit" || !["identity","selfie","address"].every(key => source.verificationChecks?.[key as "identity"|"selfie"|"address"] === "approved")) return null;
    return { source };
}
function hasCurrentDiditConcern(booking: any) {
    // A missing session binding must not turn explicit adverse evidence into
    // an automatic approval. Treat the contradiction as unresolved; this
    // does not claim the provider made a new decision or invent a session.
    const adverseCheck = ["identity", "selfie", "address"].some(key =>
      ["requires_input", "review", "rejected"].includes(booking.verificationChecks?.[key]));
    // Unknown or non-approved provider states remain unresolved even when a
    // stale local label says "required" or "verified". An unbound Approved
    // string alone is not adverse evidence and does not create an approval.
    const unresolvedProviderStatus = !diditProviderStatusAllowsApproval(booking.diditProviderStatus);
    const decisionEvidence = !!booking.diditSessionId || !!booking.diditEventId ||
      booking.idVerificationSource === "didit" ||
      (Number.isSafeInteger(booking.diditDecisionAt) && booking.diditDecisionAt > 0);
    return adverseCheck || unresolvedProviderStatus || (decisionEvidence && ["requires_input", "manual_review", "rejected"].includes(booking.idVerifyStatus));
}
async function applyStoredVerificationReuse(ctx: any, booking: any, source: any, event?: { eventId: string; eventAt: number }) {
    if (booking?.diditCreationUnknown) return false;
    const alreadyReused = hasBookingDiditApproval(booking) && booking.verificationReusedFrom === source?._id;
    if (!booking || noHandoverClosureBlocksRentalTransition(booking) || !source || !booking.accountId || !verificationBookingOpen(booking.status) ||
        (booking.accountAccessRequired === true && !guestVerificationReuseEnabled()) ||
        booking.verificationProvider !== "didit" || (!alreadyReused && !verificationReuseEligibleStatus(booking)) ||
        !!booking.diditSessionId || booking.verificationFreshRequired || booking.idVerificationSource === "manual" || booking.diditManualDecisionAt || hasCurrentDiditConcern(booking) ||
        (booking.diditSessionId && booking.verificationReuseBlockedSessionId === booking.diditSessionId) || !verificationCanStart(booking) ||
        !source.diditSessionId || source.verificationReuseBlockedSessionId === source.diditSessionId ||
        source.accountId !== booking.accountId || source.idVerifyStatus !== "verified" || source.idVerificationSource !== "didit" ||
        !["identity", "selfie", "address"].every(key => source.verificationChecks?.[key as "identity" | "selfie" | "address"] === "approved") ||
        !await verificationReuseOwnerMatches(ctx, source)) return false;
    try { await assertVerificationArchive(ctx, source); } catch { return false; }
    if (booking.accountAccessRequired === true && !await verificationReuseTargetAttested(ctx,booking)) return false;
    const account = await accountForRental(ctx, booking);
    const competingClaim = account && await activeDiditClaimCompetes(ctx, account, booking._id);
    if (guestVerificationReuseEnabled() && account && (competingClaim || await guestDiditConflict(ctx,account,booking._id))) return false;
    if (booking.accountAccessRequired === true && (!account || !!booking.diditSessionClaim || !!booking.diditRecoveredUnusedSessionId || competingClaim || await guestDiditConflict(ctx,account,booking._id))) return false;
    const record = account?.rentalVerification;
    const verifiedUntil = record ? verificationValidUntil(record) : null;
    if (!account || diditSourceRotationPending(source,account) || source.accountId !== account._id || !belongsToRentalAccount(source, account) || !verificationRecordMatchesSource(record,source) ||
        verifiedUntil == null || !validReuse(record, booking) || verifiedUntil <= Date.now()) return false;
    if (alreadyReused) return booking.idVerifiedAt === record.verifiedAt && verificationValidUntil(booking) === verifiedUntil &&
      (booking.verificationReusedSourceSessionId===source.diditSessionId || !booking.verificationReusedSourceSessionId&&!source.diditLaterHandoverSourceId);
    if (account.activeDiditVerification?.bookingId === booking._id && !account.activeDiditVerification.sessionId)
      await ctx.db.patch(account._id, { activeDiditVerification: undefined });
    const previousStatus = booking.idVerifyStatus ?? "required";
    await retainVerificationArchiveLink(ctx,booking,source._id,source.diditSessionId);
    const paidExposureFencedAtConfirmation = booking.status === "pending_verification" && hasValidPaidCheckoutTimestamp(booking);
    // Keep an eligible, archived approval even when the paid rental cannot
    // confirm because its verified renter's combined equipment exceeds the limit.
    if (!paidExposureFencedAtConfirmation) await assertRenterExposure(ctx, { ...booking, renterPersonKey: source.renterPersonKey });
    await attachRenterPerson(ctx, booking, source.renterPersonKey);
    await ctx.db.patch(booking._id, {
      renterPersonKey: source.renterPersonKey,
      verificationEvidenceRevision: nextVerificationEvidenceRevision(booking),
      identityMatchSameAccountSourceBookingId: source._id,
      verificationChecks: source.verificationChecks,
      documentExpiresAt: source.documentExpiresAt,
      idVerifyStatus: "verified",
      idVerificationSource: "reused_didit",
      diditDecisionAt: undefined,
      idVerifiedAt: record.verifiedAt,
      verificationExpiresAt: verifiedUntil,
      verificationReusedFrom: source._id,
      verificationReusedSourceSessionId: source.diditSessionId,
      verificationInProgressFrom: undefined,
      diditRecoveredUnusedSessionId: undefined,
      verificationNote: "Your recent approved identity and address verification was reused for this rental.",
      verificationUpdatedAt: Date.now(),
      ...(event ? { diditEventId: event.eventId, diditEventAt: event.eventAt } : {}),
    });
    await queueRestrictedIdentityCheck(ctx,booking._id,source.diditSessionId,`reuse:${source._id}:${record.verifiedAt}`);
    if (booking.status === "pending_verification") await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: booking._id });
    await verificationUpdateMessage(ctx, booking._id, previousStatus, "verified");
    await ctx.scheduler.runAfter(0, internal.chat.postBookingMessages, { bookingId: booking._id });
    await queueRentalEmail(ctx, booking._id, "verification", { verificationStatus: "verified" });
    await queueRmv2Sync(ctx, booking._id);
    return true;
}

const rmv2ConsumedBookingFields = new Set([
  "status", "checkoutPaidAt", "paidConfirmedAt", "stripePaymentIntentId", "stripeCheckoutSessionId",
  "checkoutPaymentStatus", "checkoutPaymentAmountPence", "idVerifyStatus", "verificationProvider",
  "verificationChecks", "verificationUpdatedAt", "depositHoldAmount", "depositHoldExpiresAt",
  "depositHoldStatus", "securityPolicyVersion", "savedCardStatus", "securityHoldPolicyVersion",
  "droneLicenceStatus", "fulfilment", "deliveryLegs", "address", "pickupTime", "returnTime",
  "subtotal", "discount", "deliveryFee", "depositAmount", "total", "currency", "lineItems",
  "guestName", "guestEmail", "customerId", "agreementSnapshot", "idVerifiedAt", "verificationExpiresAt",
  "idVerificationSource", "diditProviderPendingRevision", "diditConfirmedUndatedApproval", "diditSessionId",
  "verificationReusedFrom", "verificationReusedSourceSessionId", "verificationLateBlockedProviderStatus",
  "verificationLateBlockedAt", "verificationLateApprovalBlocked", "noHandoverClosureFence", "checkoutLocalStockStatus",
]);

function canonicalStoredValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalStoredValue);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalStoredValue((value as Record<string, unknown>)[key])]));
  return value;
}

function sameStoredValue(current: unknown, next: unknown) {
  if (Object.is(current, next)) return true;
  if (typeof current !== "object" || typeof next !== "object" || current == null || next == null) return false;
  return JSON.stringify(canonicalStoredValue(current)) === JSON.stringify(canonicalStoredValue(next));
}

/** Keep Didit fences, but do not refresh verificationUpdatedAt or queue Rental Manager unless a consumed field changed. */
function bookingPatchForWrite(booking: any, patch: Record<string, unknown>) {
  const next = { ...patch };
  if ("verificationUpdatedAt" in next) {
    const rest = { ...next };
    delete rest.verificationUpdatedAt;
    if (!Object.keys(rest).some(key => rmv2ConsumedBookingFields.has(key) && !sameStoredValue(booking?.[key], rest[key])))
      delete next.verificationUpdatedAt;
  }
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) if (!sameStoredValue(booking?.[key], value)) changed[key] = value;
  return { changed, feedsRmv2: Object.keys(changed).some(key => rmv2ConsumedBookingFields.has(key)) };
}

async function preserveReusableVerification(ctx: any, booking: any, event: { eventId: string; eventAt: number }) {
    if (!booking?.verificationReusedFrom || !booking.accountId || !verificationCanStart(booking) ||
        (booking.accountAccessRequired !== false && !(booking.accountAccessRequired === true && guestVerificationReuseEnabled() && await verificationReuseTargetAttested(ctx,booking))) ||
        !booking.diditSessionId || booking.diditCreationUnknown || booking.diditSessionClaim || booking.diditRecoveredUnusedSessionId ||
        booking.diditReviewClaim?.outcomeUnknown || booking.idVerificationSource === "manual" || booking.verificationFreshRequired || hasCurrentDiditConcern(booking) ||
        booking.diditManualDecisionAt || booking.verificationReuseBlockedSessionId === booking.diditSessionId) return false;
    const account = await accountForRental(ctx, booking);
    const source = await ctx.db.get(booking.verificationReusedFrom);
    const record = account?.rentalVerification;
    if (booking.accountAccessRequired === true && account &&
        (account.activeDiditVerification && account.activeDiditVerification.bookingId !== booking._id || await guestDiditConflict(ctx,account,booking._id))) return false;
    if(source && booking.verificationReusedSourceSessionId && booking.verificationReusedSourceSessionId!==source.diditSessionId){
      const rotated=await resolveRotatedVerificationSource(ctx,booking,source);
      if(!account || account._id!==booking.accountId || account.blockedAt!=null || !rotated || !await verificationReuseOwnerMatches(ctx,booking) || !belongsToRentalAccount(booking,account))return false;
      const deadline=verificationDeadlineAt(booking);
      if(deadline==null || rotated.record.verifiedAt>=deadline)return false;
      try{await assertVerificationArchive(ctx,booking);}catch{return false;}
      const rotatedWrite = bookingPatchForWrite(booking, { diditEventId: event.eventId, diditEventAt: event.eventAt, verificationEvidenceRevision: nextVerificationEvidenceRevision(booking) });
      if (Object.keys(rotatedWrite.changed).length) await ctx.db.patch(booking._id, rotatedWrite.changed);
      return true;
    }
    if (!account || account._id !== booking.accountId || !source || diditSourceRotationPending(source,account) || source.accountId !== account._id || !verificationRecordMatchesSource(record,source) ||
        !(booking.verificationReusedSourceSessionId===source.diditSessionId || !booking.verificationReusedSourceSessionId&&!source.diditLaterHandoverSourceId) ||
        source.verificationProvider !== "didit" || source.idVerifyStatus !== "verified" || source.idVerificationSource !== "didit" ||
        !source.diditSessionId || source.verificationReuseBlockedSessionId === source.diditSessionId ||
        !["identity", "selfie", "address"].every(key => source.verificationChecks?.[key as "identity" | "selfie" | "address"] === "approved") ||
        !await verificationReuseOwnerMatches(ctx, source) || !belongsToRentalAccount(source, account) || !validReuse(record, booking)) return false;
    const verifiedUntil = verificationValidUntil(record);
    const verifiedAt = record.verifiedAt ?? source.idVerifiedAt ?? (verifiedUntil == null ? null : verifiedUntil - VERIFICATION_REUSE_DAYS * 86400000);
    const deadline = verificationDeadlineAt(booking);
    if (verifiedUntil == null || verifiedUntil <= Date.now() || verifiedAt == null || deadline == null || verifiedAt >= deadline) return false;
    try { await assertVerificationArchive(ctx, source); } catch { return false; }
    const previous = booking.idVerifyStatus ?? "required";
    const reuseWrite = bookingPatchForWrite(booking, {
      diditEventId: event.eventId,
      diditEventAt: event.eventAt,
      verificationEvidenceRevision: nextVerificationEvidenceRevision(booking),
      renterPersonKey: source.renterPersonKey ?? booking.renterPersonKey,
      idVerifyStatus: "verified",
      idVerificationSource: "reused_didit",
      verificationChecks: source.verificationChecks,
      documentExpiresAt: source.documentExpiresAt,
      diditDecisionAt: undefined,
      idVerifiedAt: verifiedAt,
      verificationExpiresAt: verifiedUntil,
      verificationReusedFrom: source._id,
      verificationReusedSourceSessionId: source.diditSessionId,
      verificationInProgressFrom: undefined,
      verificationNote: "Your recent approved identity and address verification was reused for this rental.",
      verificationUpdatedAt: Date.now(),
    });
    if (Object.keys(reuseWrite.changed).length) await ctx.db.patch(booking._id, reuseWrite.changed);
    if (previous !== "verified") await verificationUpdateMessage(ctx, booking._id, previous, "verified");
    await resolveDiditReviewAlerts(ctx, booking._id);
    if (booking.status === "pending_verification" && (booking.paidConfirmedAt || booking.checkoutPaidAt > 0))
      await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: booking._id });
    if (reuseWrite.feedsRmv2) await queueRmv2Sync(ctx, booking._id);
    return true;
}
export const reuseVerificationPotential = internalQuery({
  args: { bookingId: v.id("bookings") }, handler: async (ctx, { bookingId }) => !!await potentialVerificationReuse(ctx, bookingId),
});
export const reuseVerificationCandidate = internalQuery({
  args: { bookingId: v.id("bookings") }, handler: async (ctx, { bookingId }) => {
    const candidate=await potentialVerificationReuse(ctx,bookingId);
    if(!candidate)return null;
    const booking=await ctx.db.get(bookingId);
    if(!booking || !verificationBookingOpen(booking.status))return null;
    try { await assertVerificationArchive(ctx, candidate.source); } catch { return null; }
    return candidate;
  },
});
export const applyVerificationReuse = fencedInternalMutation({
  args: { bookingId: v.id("bookings"), sourceBookingId: v.id("bookings"), documentExpiresAt: v.optional(v.number()), personKey: v.optional(v.string()),
    sourceSessionId: v.string(), sourceEventId: v.union(v.string(), v.null()), sourceEventAt: v.union(v.number(), v.null()), sourceManualDecisionAt: v.union(v.number(), v.null()), sourceVerifiedAt: v.number() },
  handler: async (ctx, { bookingId, sourceBookingId, documentExpiresAt, personKey, sourceSessionId, sourceEventId, sourceEventAt, sourceManualDecisionAt, sourceVerifiedAt }) => {
    const b = await ctx.db.get(bookingId), source = await ctx.db.get(sourceBookingId);
    if (!b || !source || source._id !== sourceBookingId || source.diditSessionId !== sourceSessionId ||
        (source.diditEventId ?? null) !== sourceEventId || (source.diditEventAt ?? null) !== sourceEventAt ||
        (source.diditManualDecisionAt ?? null) !== sourceManualDecisionAt || source.idVerifiedAt !== sourceVerifiedAt ||
        (documentExpiresAt !== undefined && documentExpiresAt !== source.documentExpiresAt) || personKey !== source.renterPersonKey) return false;
    return applyStoredVerificationReuse(ctx, b, source);
  },
});
export const adminSuspendVerificationReuse = fencedMutation({args:{token:v.string(),bookingId:v.id("bookings"),reason:v.string()},handler:async(ctx,{token,bookingId,reason})=>{
  await assertAdmin(ctx,token,"bookings.adminSuspendVerificationReuse");
  const booking=await ctx.db.get(bookingId);
  if(!booking?.diditSessionId||reason.trim().length<10)throw Error("A verification session and recorded reason are required.");
  await ctx.db.patch(bookingId,{verificationReuseBlockedSessionId:booking.diditSessionId,verificationReuseBlockReason:reason.trim().slice(0,500)});
  await revokeReuse(ctx,bookingId);
}});
export const expireRentalVerifications = fencedInternalMutation({
  args: { cursor: v.optional(v.string()) }, handler: async (ctx, { cursor }) => {
    const now = Date.now();
    // A confirmed rental keeps the Didit pass recorded on that booking. The
    // account's separate 90-day reuse record expires for future rentals, but
    // this sweep must not invalidate an already-confirmed booking.
    const statuses = ["pending_verification"] as const;
    const separator = cursor?.indexOf("|") ?? -1;
    const statusIndex = separator < 0 ? 0 : Number(cursor!.slice(0, separator));
    const pageCursor = separator < 0 ? cursor ?? null : cursor!.slice(separator + 1) || null;
    if (!Number.isInteger(statusIndex) || statusIndex < 0 || statusIndex >= statuses.length) return;
    const status = statuses[statusIndex];
    const page = await ctx.db.query("bookings").withIndex("by_status", q => q.eq("status", status))
      .paginate({ numItems: 50, cursor: pageCursor });
    // Revoke the account approval when its 90-day verification window ends.
    // Commit the changed approval and delivery revision together so the
    // receiver can accept the downgrade without relaxing its revision fence.
    for (const b of page.page) if (b.idVerifyStatus === "verified") {
      const expiresAt = verificationValidUntil(b);
      if (expiresAt == null || !Number.isSafeInteger(expiresAt)) {
        await queueOwnerNotification(ctx,{eventKey:`verification-missing-approval-date:${b._id}:${b.diditSessionId ?? "unknown"}`,kind:"verification_failure",...(b.accountId?{accountId:b.accountId}:{}),bookingId:b._id,title:"Verification date needs attention",body:"The approval date is missing. Check Didit before allowing handover or restarting verification."});
        continue;
      }
      if (expiresAt > now) continue;
      // Reconciliation is bound to the exact provider session. Keep it until
      // the outstanding observation or write can be resolved.
      if (b.diditProviderPendingRevision != null || b.diditReviewClaim?.outcomeUnknown ||
          b.diditCreationUnknown || b.diditRecoveredUnusedSessionId) continue;
      await retainVerificationArchiveLink(ctx,b);
      await revokeReuse(ctx, b._id, true);
      if(await diditSourceHasDependentRentals(ctx,b)){
        await queueOwnerNotification(ctx,{eventKey:`verification-expired-source:${b._id}:${b.diditSessionId}`,kind:"verification_failure",...(b.accountId?{accountId:b.accountId}:{}),bookingId:b._id,title:"Verification renewal needs attention",body:"An expired verification still protects linked rentals. Preserve its documents and help the renter arrange their next check."});
        continue;
      }
      const previouslyApprovedDiditIdentity = b.idVerificationSource === "didit" && !!b.diditSessionId &&
        /^[a-f0-9]{64}$/.test(b.renterPersonKey ?? "") && Number.isFinite(b.idVerifiedAt) &&
        b.identityRiskNotice !== "The verified person could not be linked to the rental identity record." &&
        b.identityRiskNotice !== "Didit approved the identity, but cross-account identity matching is unavailable." &&
        (["identity", "selfie", "address"] as const).every(key => b.verificationChecks?.[key] === "approved");
      const owner = b.accountId ? await ctx.db.get(b.accountId) : null;
      if (owner?.activeDiditVerification?.bookingId === b._id)
        await ctx.db.patch(owner._id, { activeDiditVerification: undefined });
      const expiryWrite = bookingPatchForWrite(b, { status: "pending_verification", idVerifyStatus: "requires_input", diditSessionId: undefined, verificationReusedFrom: undefined, verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
        ...(previouslyApprovedDiditIdentity && !b.identityMatchSameAccountSourceBookingId ? { identityMatchSameAccountSourceBookingId: b._id } : {}),
        verificationExpiresAt: undefined, verificationUpdatedAt: now, verificationNote: VERIFICATION_APPROVAL_EXPIRED_NOTE });
      if (!Object.keys(expiryWrite.changed).length) continue;
      await ctx.db.patch(b._id, expiryWrite.changed);
      await verificationUpdateMessage(ctx, b._id, "verified", "requires_input");
      const currentBooking = await ctx.db.get(b._id);
      if (paidVerificationNoticeOpen(currentBooking, now))
        await queueRentalEmail(ctx, b._id, "verification", { verificationStatus: "requires_input" });
      if (expiryWrite.feedsRmv2) await queueRmv2Sync(ctx, b._id);
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bookings.expireRentalVerifications, { cursor: `${statusIndex}|${page.continueCursor}` });
    else if (statusIndex + 1 < statuses.length) await ctx.scheduler.runAfter(0, internal.bookings.expireRentalVerifications, { cursor: `${statusIndex + 1}|` });
  },
});

export const adminRequireReverification = fencedMutation({
  args: { token: v.string(), bookingId: v.id("bookings"), note: v.string(), expectedAccountId: v.optional(v.id("accounts")), expectedRevision: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, note, expectedAccountId, expectedRevision }) => {
    const reason = note.trim();
    await assertAdmin(ctx, token, "bookings.adminRequireReverification", { entityId: String(bookingId), reason: reason.slice(0, 300) });
    const b = await ctx.db.get(bookingId);
    if ((expectedAccountId !== undefined || expectedRevision !== undefined) &&
        (!b || !expectedAccountId || expectedRevision === undefined || b.verificationEvidenceRevision !== expectedRevision ||
         !await rentalOwnedByAccount(ctx, b, await ctx.db.get(expectedAccountId))))
      throw Error("The rental verification changed. Review it again before requesting a new check.");
    if (!b || b.status !== "confirmed" || b.idVerifyStatus !== "verified" || b.cancellationDecision || verificationWindowClosed(b) || reason.length < 10) throw Error("An upcoming, verified rental with an open verification window and a recorded reason are required.");
    if (b.diditCreationUnknown || b.diditRecoveredUnusedSessionId || b.diditProviderPendingRevision != null ||
        b.diditReviewClaim?.outcomeUnknown || (b.diditSessionClaim?.leaseUntil ?? 0) > Date.now() ||
        !!b.diditReviewClaim && Date.now() - b.diditReviewClaim.startedAt < 90_000)
      throw new ConvexError({ code: "DIDIT_RECHECK_RECONCILIATION_REQUIRED", message: "Reconcile the current Didit operation before requesting a fresh check." });
    if (await diditSourceHasDependentRentals(ctx, b)) throw Error("This verification protects linked rental records. Contact the team before replacing its session.");
    const previousStatus = b.idVerifyStatus;
    await retainVerificationArchiveLink(ctx,b);
    // A recheck of this rental must not revoke the source shared by its siblings.
    await revokeReuse(ctx, bookingId);
    const account = b.accountId ? await ctx.db.get(b.accountId) : null;
    if (account?.activeDiditVerification?.bookingId === bookingId)
      await ctx.db.patch(account._id, { activeDiditVerification: undefined });
    await ctx.db.patch(bookingId, { idVerifyStatus: "requires_input", verificationProvider: "didit", verificationFreshRequired: true,
      verificationEvidenceRevision: nextVerificationEvidenceRevision(b),
      verificationReusedFrom: undefined, verificationReusedSourceSessionId: undefined, verificationChecks: undefined, verificationExpiresAt: undefined, documentExpiresAt: undefined,
      verificationInProgressFrom: undefined, idVerifiedAt: undefined, idVerificationSource: undefined, diditSessionId: undefined, stripeIdentitySessionId: undefined,
      diditEventId: undefined, diditEventAt: undefined, diditReviewClaim: undefined,
      diditSessionApprovalSeen: undefined, diditSessionApprovedAtTrusted: undefined, diditConfirmedUndatedApproval: undefined, diditSessionApprovedAt: undefined, diditDecisionAt: undefined, diditManualDecisionAt: undefined,
      diditReconciledAt: undefined, diditProgressReadAt: undefined, diditRetryWindowAt: undefined, diditRetryAttempts: undefined,
      verificationNote: `A new check is required before handover: ${reason.slice(0, 300)}`, verificationUpdatedAt: Date.now() });
    await verificationUpdateMessage(ctx, bookingId, previousStatus, "requires_input");
    await queueRentalEmail(ctx, bookingId, "verification", { verificationStatus: "requires_input" });
    await queueRmv2Sync(ctx, bookingId);
  },
});

/** One rental subscription: authenticated account or its exact paid Checkout bearer. */
export const verificationProgress = query({
  args: { bookingId: v.id("bookings"), token: v.optional(v.string()), checkoutSessionId: v.optional(v.string()), readAttempt: v.optional(v.number()), includePurchase: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const b = await ctx.db.get(a.bookingId);
    if (!b) return null;
    let authorizedAccount: Doc<"accounts"> | null = null;
    if (a.token) {
      const account = await accountForToken(ctx, a.token);
      if (account) { try { await ownedBooking(ctx, account, b._id); authorizedAccount = account; } catch {} }
    }
    const checkoutAccess = a.checkoutSessionId && a.checkoutSessionId === b.stripeCheckoutSessionId && verificationBookingOpen(b.status);
    if (!authorizedAccount && !checkoutAccess) return null;
    const noHandoverClosurePending = b.status === "pending_verification" && noHandoverClosureBlocksRentalTransition(b);
    const purchaseEligible = a.includePurchase && checkoutAccess && b.status === "confirmed" &&
      b.paidConfirmedAt && !b.checkoutSubstitutionStockPending && !b.cancellationDecision && !b.returnDecision;
    const originalPurchase = purchaseEligible
      ? b.invoiceSnapshot ?? (await legacyInvoiceCanUseCurrentBooking(ctx, b) ? b : null)
      : null;
    const signedPurchaseLines = originalPurchase
      ? readAgreementSnapshot(b.agreementSnapshot)?.particulars.lineItems
      : undefined;
    const purchaseLines: readonly {
      listingId?: string;
      title: string;
      qty: number;
      lineTotal: number;
      start: number;
      end: number;
      pickupTime?: string | null;
      returnTime?: string | null;
    }[] | undefined = signedPurchaseLines?.length ? signedPurchaseLines : originalPurchase?.lineItems;
    let verificationWaitingForBookingId: Id<"bookings"> | null = null;
    if (authorizedAccount && b.accountId === authorizedAccount._id && b.verificationInProgressFrom &&
        b.verificationInProgressFrom !== b._id && b.idVerifyStatus !== "verified" &&
        b.verificationProvider === "didit" && verificationBookingOpen(b.status) && verificationCanStart(b) &&
        (b.accountAccessRequired !== true || guestVerificationReuseEnabled() && await verificationReuseTargetAttested(ctx,b))) {
      const source = await ctx.db.get(b.verificationInProgressFrom);
      if (source && await linkedPaidDiditSourceOpen(ctx, source, authorizedAccount, Date.now()) &&
          await rentalOwnedByAccount(ctx, source, authorizedAccount))
        verificationWaitingForBookingId = source._id;
    }
    const documentProjection = await verificationDocumentProjection(ctx, b);
    let verificationArchiveReady = false;
    if (b.idVerifyStatus === "verified") { try { await assertVerificationArchive(ctx, b); verificationArchiveReady = true; } catch {} }
    const images = new Map<string, string[]>();
    for (const line of b.lineItems) if (!images.has(String(line.listingId))) images.set(String(line.listingId), listingRentalImages(await ctx.db.get(line.listingId)));
    return { _id: b._id, status: b.checkoutSubstitutionStockPending && b.status === "confirmed" ? "pending_verification" as const : b.status, idVerifyStatus: b.idVerifyStatus ?? "required", laterPickupStatus: await laterPickupProjection(ctx, b),
      paidConfirmedAt: b.checkoutSubstitutionStockPending ? null : b.paidConfirmedAt ?? null,
      checkoutPaidAt: b.checkoutPaidAt ?? null, verificationWaitingForBookingId: noHandoverClosurePending ? null : verificationWaitingForBookingId,
      noHandoverClosurePending,
      verificationAvailable: !noHandoverClosurePending && !b.checkoutSubstitutionStockPending && verificationCanStart(b) && (!checkoutLocalStockNeedsReview(b) || !!b.diditSessionId || !!b.diditRecoveredUnusedSessionId || !!b.diditCreationUnknown || !!b.verificationInProgressFrom),
      verificationRestartRequested: hasCurrentDiditRestartIntent(b),
      verificationRetryLimitUntil: diditRenterRetryLimitUntil(b),
      verificationRetryPending: diditRenterRetryPending(b),
      verificationRenewalProposalReady: b.status === "confirmed" && verificationProposalStillValid(b),
      checkoutLocalStockStatus: b.checkoutLocalStockStatus ?? null,
      verificationWindowClosed: verificationWindowClosed(b),
      stockReviewPending: paidCheckoutStockReviewPending(b),
      verificationSyncAvailable: !noHandoverClosurePending && verificationBookingOpen(b.status) && b.verificationProvider === "didit" && !!b.diditSessionId,
      verificationDeadlineAt: verificationDeadlineAt(b),
      rentalManagerSyncPending: b.checkoutSubstitutionStockPending || b.status === "pending_verification" && b.rmv2SyncStatus !== "delivered",
      cancellationPending: !!b.cancellationDecision && b.status !== "cancelled",
      returnPending: !!b.returnDecision && b.status !== "returned",
      idVerificationSource: b.idVerificationSource ?? null,
      verificationProvider: b.verificationProvider ?? null, idVerifiedAt: b.idVerifiedAt ?? null,
      securityHoldPolicyVersion:b.securityHoldPolicyVersion??null, verificationArchiveReady, verificationExpiresAt: verificationValidUntil(b), documentExpiresAt: b.documentExpiresAt ?? null,
      requiresDroneLicence: await requiresDroneLicence(ctx, b), droneLicenceStatus: await droneLicenceStatusForRental(ctx, b), droneLicenceNote: b.droneLicenceNote ?? null,
      verificationNote: renterVerificationNote(b.verificationNote, b.idVerifyStatus, b.diditProviderPendingRevision != null), verificationChecks: documentProjection.checks, diditProviderPendingRevision: documentProjection.pendingRevision,
      verificationConfirmationIssue: b.verificationConfirmationIssue ?? null,
      lateVerificationApprovalBlocked: b.verificationLateBlockedProviderStatus === "Approved" && !!b.verificationLateBlockedAt,
      verificationUpdatedAt: b.verificationUpdatedAt ?? null, verificationReused: !!b.verificationReusedFrom,
      depositHoldAmount: b.depositHoldAmount ?? 0, depositHoldStatus: b.depositHoldStatus ?? null,
      securityPolicyVersion:b.securityPolicyVersion??null,savedCardStatus:b.savedCardStatus??null,savedCardLimit:b.savedCardLimit??null,
      depositHoldExpiresAt: b.depositHoldExpiresAt ?? null, securityHoldDueAt: b.securityHoldDueAt ?? null,
      fulfilment: b.fulfilment, total: b.total, subtotal: b.subtotal, discount: b.discount ?? 0,
      currency: b.currency ?? "GBP",
      purchase: originalPurchase && Number.isFinite(originalPurchase.total) && originalPurchase.total >= 0
        && Array.isArray(purchaseLines) && purchaseLines.length > 0
        && purchaseLines.every(line => typeof line?.title === "string" && line.title.trim()
          && Number.isSafeInteger(line.qty) && line.qty > 0 && Number.isFinite(line.lineTotal) && line.lineTotal >= 0
          && Number.isFinite(line.start) && Number.isFinite(line.end) && line.end >= line.start) ? {
        total: originalPurchase.total as number,
        currency: typeof originalPurchase.currency === "string" ? originalPurchase.currency : b.currency ?? "GBP",
        items: purchaseLines.map(line => ({
          itemId: String(line.listingId ?? line.title),
          title: line.title,
          quantity: line.qty,
          total: line.lineTotal,
          start: line.start,
          end: line.end,
          pickupTime: line.pickupTime ?? null,
          returnTime: line.returnTime ?? null,
        })),
      } : null,
      deliveryFee: b.deliveryFee ?? 0, depositAmount: b.depositAmount ?? 0,
      creditApplied: b.creditApplied ?? 0, membershipCreditApplied: b.membershipCreditApplied ?? 0,
      lineItems: b.lineItems.map(line => ({ listingId: line.listingId, title: line.title, start: line.start, end: line.end, qty: line.qty,
        pickupTime: "pickupTime" in line ? typeof line.pickupTime === "string" ? line.pickupTime : null : b.pickupTime ?? null,
        returnTime: line.returnTime === undefined ? b.returnTime ?? null : line.returnTime,
        images: images.get(String(line.listingId)) ?? [], lineTotal: line.lineTotal })),
    };
  },
});

export const freezeLegacyDepositRefund=internalMutation({args:{bookingId:v.id("bookings"),capturedFromHold:v.number()},handler:async(ctx,{bookingId,capturedFromHold})=>{
 const b=await ctx.db.get(bookingId),decision=b?.returnDecision;
 if(!b||!decision?.legacyRefundTracked||hasCashDepositPolicy(b.securityPolicyVersion)||isSavedCardRental(b))throw Error("This legacy deposit return needs manual reconciliation before another refund is issued.");
 if(!Number.isFinite(capturedFromHold)||capturedFromHold<0||capturedFromHold>decision.damageKept||Math.round(capturedFromHold*100)/100!==capturedFromHold)throw Error("Invalid captured hold amount.");
 const sources=await rentalPaymentSources(ctx,b),amountPence=Math.round(returnSecurityPlan({deposit:b.depositAmount??0,capturedSecurity:sources.reduce((sum,source)=>sum+source.securityPence,0)/100,damage:decision.damageKept,holdAvailable:capturedFromHold,holdUncaptured:0}).depositRefund*100);
 if(decision.legacyRefundPence!==undefined&&decision.legacyRefundPence!==amountPence)throw Error("The frozen legacy refund amount changed. Review the original return.");
 if(decision.legacyRefundPence===undefined)await ctx.db.patch(bookingId,{returnDecision:{...decision,legacyRefundPence:amountPence}});
 return amountPence;
}});

/** Persist the first provider attempt before sending it; retries preserve that identity. */
async function announceSettledSecurityRefund(
 ctx:MutationCtx,booking:Doc<"bookings">,source:"deposit"|"captured_hold",amountPence:number,
 sendSeparateEmail = true,
) {
 const bookingId=booking._id;
 const account=await accountForRental(ctx,booking);
 if(account&&account.blockedAt==null){
  await postRentalMessage(ctx,{bookingId,accountId:account._id,sender:"system",
   text:`Stripe confirmed your £${(amountPence/100).toFixed(2)} security refund to the original payment method. Your bank may take 5–10 business days to show it. Your updated return statement is available in your rental account.`,
   meta:{kind:"security_refund_confirmed",source,amountPence,returnStartedAt:booking.returnDecision?.startedAt}});
 }
 if (sendSeparateEmail) await ctx.scheduler.runAfter(0,internal.invoice.depositRefundSettledEmail,{bookingId,source,attempt:0});
}

async function announceFailedSecurityRefund(
  ctx: MutationCtx,
  booking: Doc<"bookings">,
  source: "deposit" | "captured_hold",
  amountPence: number,
  refundReference: string,
) {
  const account = await accountForRental(ctx, booking);
  if (!account || account.blockedAt != null) return;
  const amount = (amountPence / 100).toFixed(2);
  await postRentalMessage(ctx, {
    bookingId: booking._id,
    accountId: account._id,
    sender: "system",
    text: `Stripe now reports that the £${amount} security refund failed. Our team will review it and update you here.`,
    meta: { kind: "security_refund_failed", source, amountPence, refundReference, returnStartedAt: booking.returnDecision?.startedAt },
  });
}

export const recordDepositReturnReceipt=internalMutation({args:{bookingId:v.id("bookings"),receipt:depositReturnReceipt,providerFailureObserved:v.optional(v.literal(true))},handler:async(ctx,{bookingId,receipt,providerFailureObserved})=>{
 const b=await ctx.db.get(bookingId);
 const legacy=b?.returnDecision?.legacyRefundTracked===true;
 if(!b||!b.returnDecision||(!legacy&&(!hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision.depositKept===undefined))||(legacy&&b.returnDecision.legacyRefundPence===undefined))throw Error("A frozen refundable-deposit decision is required.");
 const sources=await rentalPaymentSources(ctx,b),amountPence=legacy?b.returnDecision.legacyRefundPence!:Math.round((b.depositAmount-b.returnDecision.depositKept!)*100);
 const allocation=securityReturnPlan(sources,amountPence).find(row=>row.paymentIntentId===receipt.paymentIntentId);
 if(!allocation||receipt.amountPence!==allocation.amountPence||!Number.isSafeInteger(receipt.attemptedAt)||receipt.attemptedAt<=0)throw Error("The refund receipt does not match the frozen deposit allocation.");
 const rows=b.depositReturnReceipts??[],previous=rows.find(row=>row.paymentIntentId===receipt.paymentIntentId);
 const duplicateInitialAttempt=!!previous&&previous.amountPence===receipt.amountPence&&previous.attemptKey===undefined&&receipt.attemptKey===undefined&&previous.status==="unknown"&&receipt.status==="unknown"&&!previous.stripeRefundId&&!receipt.stripeRefundId&&!previous.approvalRequestId&&!receipt.approvalRequestId;
 if(previous&&(previous.amountPence!==receipt.amountPence||previous.attemptedAt!==receipt.attemptedAt&&!duplicateInitialAttempt||previous.attemptKey!==receipt.attemptKey||(previous.stripeRefundId&&previous.stripeRefundId!==receipt.stripeRefundId)||(previous.approvalRequestId&&previous.approvalRequestId!==receipt.approvalRequestId)))throw Error("The original deposit refund identity cannot be replaced.");
 // Parallel mark-returned actions may race to persist the same not-yet-sent
 // refund. Keep the first timestamp as canonical so both use the same age and
 // immutable Stripe idempotency identity. A provider-backed or retry receipt
 // can never take this path.
 if(previous&&duplicateInitialAttempt)return previous;
 const confirmedProviderFailure=providerFailureObserved && receipt.status==="failed" && !!receipt.stripeRefundId && previous?.stripeRefundId===receipt.stripeRefundId;
 if(previous?.status==="succeeded"&&!confirmedProviderFailure||previous?.status==="failed")return previous;
 if(previous&&JSON.stringify(previous)===JSON.stringify(receipt))return previous;
 const updated=[...rows.filter(row=>row.paymentIntentId!==receipt.paymentIntentId),receipt],state=depositRefundState(updated,amountPence);
 const notifyFailedRefund=b.returnStatement?.depositRefundState==="succeeded"&&previous?.status==="succeeded"&&confirmedProviderFailure;
 await ctx.db.patch(bookingId,{depositReturnReceipts:updated,...(b.returnStatement?{returnStatement:{...b.returnStatement,...depositRefundStatementFields({...b,depositReturnReceipts:updated})}}:{}),...(["failed","awaiting_approval","processing"].includes(state)?{depositRefunded:false}:{})});await queueRmv2Sync(ctx,bookingId);
 if(b.returnStatement&&amountPence>0&&state==="succeeded"&&depositRefundState(rows,amountPence)!=="succeeded")
  await announceSettledSecurityRefund(ctx,b,"deposit",amountPence);
 if(notifyFailedRefund&&receipt.stripeRefundId)
  await announceFailedSecurityRefund(ctx,b,"deposit",receipt.amountPence,receipt.stripeRefundId);
 if(["failed","awaiting_approval"].includes(receipt.status)&&previous?.status!==receipt.status)await queueOwnerNotification(ctx,{eventKey:`deposit-refund-${receipt.status}:${bookingId}:${receipt.stripeRefundId??receipt.approvalRequestId??receipt.attemptedAt}`,kind:"deposit_refund_failure",bookingId,...(b.accountId?{accountId:b.accountId}:{}),title:"Deposit refund needs attention",body:receipt.status==="failed"?"Stripe reports a failed deposit refund. Open the rental and review the original payment before retrying.":"Stripe requires approval for a deposit refund. Open the rental to review it."});
 return receipt;
}});

/** Record an audited refund of money already captured from an older card hold.
 *  This is separate from cancelling an uncaptured authorisation: a captured
 *  PaymentIntent is never marked released, and Stripe's refund approval rule
 *  remains in force. */
export const recordDepositHoldReturnReceipt=internalMutation({args:{bookingId:v.id("bookings"),receipt:depositReturnReceipt,providerFailureObserved:v.optional(v.literal(true))},handler:async(ctx,{bookingId,receipt,providerFailureObserved})=>{
 const b=await ctx.db.get(bookingId),decision=b?.returnDecision,allocations=decision?.capturedHoldRefunds??[];
 if(!b||!decision||!allocations.length)throw Error("A frozen captured-hold refund decision is required.");
 const expectedPence=allocations.reduce((sum,row)=>sum+row.amountPence,0),allocation=allocations.find(row=>row.paymentIntentId===receipt.paymentIntentId);
 if(!Number.isSafeInteger(expectedPence)||expectedPence<=0||!allocation||receipt.amountPence!==allocation.amountPence||!Number.isSafeInteger(receipt.attemptedAt)||receipt.attemptedAt<=0)
  throw Error("The captured-hold refund receipt does not match the frozen return decision.");
 const rows=b.depositHoldReturnReceipts??[],previous=rows.find(row=>row.paymentIntentId===receipt.paymentIntentId);
 const duplicateInitialAttempt=!!previous&&previous.amountPence===receipt.amountPence&&previous.attemptKey===undefined&&receipt.attemptKey===undefined&&previous.status==="unknown"&&receipt.status==="unknown"&&!previous.stripeRefundId&&!receipt.stripeRefundId&&!previous.approvalRequestId&&!receipt.approvalRequestId;
 if(previous&&(previous.amountPence!==receipt.amountPence||previous.attemptedAt!==receipt.attemptedAt&&!duplicateInitialAttempt||previous.attemptKey!==receipt.attemptKey||(previous.stripeRefundId&&previous.stripeRefundId!==receipt.stripeRefundId)||(previous.approvalRequestId&&previous.approvalRequestId!==receipt.approvalRequestId)))throw Error("The original captured-hold refund identity cannot be replaced.");
 if(previous&&duplicateInitialAttempt)return previous;
 const confirmedProviderFailure=providerFailureObserved && receipt.status==="failed" && !!receipt.stripeRefundId && previous?.stripeRefundId===receipt.stripeRefundId;
 if(previous?.status==="succeeded"&&!confirmedProviderFailure||previous?.status==="failed")return previous;
 if(previous&&JSON.stringify(previous)===JSON.stringify(receipt))return previous;
 const updated=[...rows.filter(row=>row.paymentIntentId!==receipt.paymentIntentId),receipt],state=depositRefundState(updated,expectedPence);
 const notifyFailedRefund=b.returnStatement?.holdRefundState==="succeeded"&&previous?.status==="succeeded"&&confirmedProviderFailure;
 const capturedDamagePence=decision.capturedHoldDamagePence??0;
 const holdStatus=state==="succeeded"?(capturedDamagePence>0?(expectedPence>0?"partially_refunded":"captured"):"refunded"):
  state==="awaiting_approval"?"refund_awaiting_approval":state==="failed"?"refund_failed":capturedDamagePence>0?"captured":"refund_pending";
 await ctx.db.patch(bookingId,{depositHoldReturnReceipts:updated,depositHoldRefundAmount:expectedPence/100,depositHoldRefundState:state,depositHoldStatus:holdStatus,
  ...(b.returnStatement?{returnStatement:{...b.returnStatement,holdRefundAmount:expectedPence/100,holdRefundState:state,holdStatus}}:{})});
 await queueRmv2Sync(ctx,bookingId);
 if(b.returnStatement&&state==="succeeded"&&depositRefundState(rows,expectedPence)!=="succeeded")
  await announceSettledSecurityRefund(ctx,b,"captured_hold",expectedPence);
 if(notifyFailedRefund&&receipt.stripeRefundId)
  await announceFailedSecurityRefund(ctx,b,"captured_hold",receipt.amountPence,receipt.stripeRefundId);
 if(["failed","awaiting_approval"].includes(receipt.status)&&previous?.status!==receipt.status)await queueOwnerNotification(ctx,{eventKey:`captured-hold-return-refund-${receipt.status}:${bookingId}:${receipt.stripeRefundId??receipt.approvalRequestId??receipt.attemptedAt}`,kind:"deposit_refund_failure",bookingId,...(b.accountId?{accountId:b.accountId}:{}),title:receipt.status==="failed"?"Captured card refund failed":"Captured card refund needs approval",body:receipt.status==="failed"?"Stripe reports that a captured security refund failed. Open the rental and reconcile the original card payment.":"Stripe requires approval for the captured security refund. Open the rental to review it."});
 return receipt;
}});

/** Freeze the final hold outcome after capture, cancellation and any captured
 *  remainder refunds have been reconciled. A captured intent is never labelled
 *  released. */
export const finalizeDepositHoldReturn=internalMutation({args:{bookingId:v.id("bookings"),capturedForDamagePence:v.number()},handler:async(ctx,{bookingId,capturedForDamagePence})=>{
 const b=await ctx.db.get(bookingId),decision=b?.returnDecision;
 if(!b||!decision||!Number.isSafeInteger(capturedForDamagePence)||capturedForDamagePence<0||capturedForDamagePence>Math.round(decision.damageKept*100))throw Error("The captured security outcome does not match the saved return decision.");
 if(isSavedCardRental(b)&&(capturedForDamagePence!==(decision.capturedHoldDamagePence??0)||capturedForDamagePence+Math.round((decision.depositKept??0)*100)>Math.round(decision.damageKept*100)))
  throw Error("The captured security outcome does not match the saved deposit and hold allocations.");
 const refunds=decision.capturedHoldRefunds??[],expectedPence=refunds.reduce((sum,row)=>sum+row.amountPence,0);
 if(!Number.isSafeInteger(expectedPence)||expectedPence<0)throw Error("The saved captured-hold refund amount needs review.");
 const receipts=b.depositHoldReturnReceipts??[],state=depositRefundState(receipts,expectedPence);
 if(expectedPence>0&&!receipts.length)throw Error("The captured-hold refund receipt is missing.");
 const status=expectedPence>0?(state==="succeeded"?(capturedForDamagePence>0?"partially_refunded":"refunded"):state==="awaiting_approval"?"refund_awaiting_approval":state==="failed"?"refund_failed":capturedForDamagePence>0?"captured":"refund_pending"):
  capturedForDamagePence>0?"captured":"released";
 const refundAmount=expectedPence/100,damageAmount=capturedForDamagePence/100;
 const refundedIds=new Set(state==="succeeded"?receipts.filter(row=>row.status==="succeeded").map(row=>row.paymentIntentId):[]);
 const previous=(b.depositHoldPreviousIntentIds??[]).filter(id=>!refundedIds.has(id));
 const renewalRefunded=!!b.depositHoldRenewalIntentId&&refundedIds.has(b.depositHoldRenewalIntentId);
 await ctx.db.patch(bookingId,{depositHoldCapturedForDamage:damageAmount,depositHoldRefundAmount:refundAmount,depositHoldRefundState:state,depositHoldStatus:status,
  ...(b.depositHoldPreviousIntentIds?{depositHoldPreviousIntentIds:previous}:{}),...(renewalRefunded?{depositHoldRenewalIntentId:undefined,depositHoldRenewalStatus:"released"}:{}),
  ...(b.returnStatement?{returnStatement:{...b.returnStatement,holdRefundAmount:refundAmount,holdRefundState:state,holdStatus:status,damageFromHold:damageAmount,...(b.securityPolicyVersion===CARD_HOLD_SECURITY_POLICY_VERSION?{damageTotal:damageAmount}:isSavedCardRental(b)?{damageTotal:(Math.round((b.depositKept??0)*100)+capturedForDamagePence)/100}:{})}}:{})});
 await queueRmv2Sync(ctx,bookingId);
 return {status,state,refundAmount,damageAmount};
}});

export const alertDepositRecovery=internalMutation({args:{bookingId:v.id("bookings"),reason:v.optional(v.literal("claim")),holdRetryExhausted:v.optional(v.boolean())},handler:async(ctx,{bookingId,reason,holdRetryExhausted})=>{
 const b=await ctx.db.get(bookingId);if(!b?.returnDecision)return;
 if(reason==="claim"){
  await queueOwnerNotification(ctx,{eventKey:`return-claim-recovery:${bookingId}:${b.returnDecision.startedAt}`,kind:"checkout_failure",bookingId,...(b.accountId?{accountId:b.accountId}:{}),title:"Return claim needs attention",body:"The saved-card claim was not confirmed. Open the rental and check the claim before retrying."});
  return;
 }
 if ((hasCashDepositPolicy(b.securityPolicyVersion) || !isSavedCardRental(b)) &&
  !(b.returnDecision.capturedHoldRefunds?.length) && isZeroSecurityCleanReturn(b, b.returnDecision)) {
  if (!holdRetryExhausted || (b.status === "returned" && b.actualReturnedAt && b.returnStatement)) return;
  await queueOwnerNotification(ctx, { eventKey: `deposit-return-recovery:${bookingId}:${b.returnDecision.startedAt}`, kind: "checkout_failure", bookingId, ...(b.accountId ? { accountId: b.accountId } : {}), title: "Return needs attention", body: "The saved return could not finish. Open the rental to review its status before retrying." });
  return;
 }
 const cashPolicy=hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision.legacyRefundTracked===true;
 const hasHoldIntent=!!(b.stripeDepositIntentId||b.depositHoldRenewalIntentId||(b.depositHoldPreviousIntentIds??[]).length);
 const capturedHoldAllocations=b.returnDecision.capturedHoldRefunds??[];
 const capturedHoldReturn= !cashPolicy && capturedHoldAllocations.length>0;
 const capturedHoldRefundPence=capturedHoldAllocations.reduce((sum:number,row:any)=>sum+row.amountPence,0);
 const capturedHoldSettled=capturedHoldReturn&&depositRefundState(b.depositHoldReturnReceipts??[],capturedHoldRefundPence)==="succeeded";
 const savedCardReturn=!cashPolicy&&isSavedCardRental(b);
 if (!cashPolicy && !savedCardReturn) {
  if (!holdRetryExhausted || (!hasUnclaimedReturnHold(b, b.returnDecision)&&!capturedHoldReturn)) return;
  const completed = b.status === "returned" && b.actualReturnedAt && b.returnStatement;
  if (completed && (b.depositHoldStatus === "released" && !b.depositHoldRenewalIntentId && !b.depositHoldPreviousIntentIds?.length || capturedHoldSettled)) return;
 }
 if(cashPolicy){
  const state=depositRefundState(b.depositReturnReceipts??[],b.returnDecision.legacyRefundPence??Math.round(Math.max(0,b.depositAmount-(b.returnDecision.depositKept??0))*100));
  if(b.actualReturnedAt&&b.returnStatement&&b.depositRefunded&&state==="succeeded")return;
 }
 await queueOwnerNotification(ctx,{eventKey:`deposit-return-recovery:${bookingId}:${b.returnDecision.startedAt}`,kind:cashPolicy||capturedHoldReturn?"deposit_refund_failure":"checkout_failure",bookingId,...(b.accountId?{accountId:b.accountId}:{}),title:cashPolicy?"Deposit return needs attention":capturedHoldReturn?"Captured card refund needs attention":hasHoldIntent?"Card hold release needs attention":"Return needs attention",body:cashPolicy?"The saved return has not fully settled. Open the rental and check the Stripe refund before taking action.":capturedHoldReturn?"A refund of captured security funds remains unresolved after automatic retries. Check Stripe before taking any further action.":hasHoldIntent?"A saved return could not finish releasing its card authorisation. Open the rental to check the hold status before retrying.":"The saved return could not finish. Open the rental to review its status before retrying."});
}});

export const beginDepositRefundRetry=internalMutation({args:{token:v.string(),bookingId:v.id("bookings"),refundId:v.string(),requestId:v.string(),expectedSnapshot:v.string(),reason:v.optional(v.string()),failureBalanceTransactionId:v.optional(v.string()),failureBalanceVerifiedAt:v.optional(v.number()),capturedHold:v.optional(v.literal(true))},handler:async(ctx,a)=>{
 await assertRentalFinanceWriteAccess(ctx,a.token,"bookings.beginDepositRefundRetry");
 const reason=normalizeDepositRefundRetryReason(a.reason);
 const b=await ctx.db.get(a.bookingId);
 const eligible=b?.returnDecision && (a.capturedHold ? b.returnDecision.capturedHoldRefunds?.length : hasCashDepositPolicy(b.securityPolicyVersion)||b.returnDecision.legacyRefundTracked);
 if(!b||!eligible||!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))throw Error("Invalid deposit refund retry.");
 const audit=await ctx.db.query("deposit_refund_retry_audit").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).take(201),prior=audit.filter(entry=>entry.requestId===a.requestId);
 if(prior.length>1||prior.length===1&&(prior[0].refundId!==a.refundId||prior[0].capturedHold!==!!a.capturedHold||prior[0].reason!==reason))throw Error("Refund retry reason or identity does not match the saved request.");
 const history=(a.capturedHold?b.depositHoldReturnReceiptHistory:b.depositReturnReceiptHistory)??[],rows=(a.capturedHold?b.depositHoldReturnReceipts:b.depositReturnReceipts)??[];
 const replay=rows.find(r=>r.attemptKey===a.requestId);if(replay&&history.some(r=>r.stripeRefundId===a.refundId&&r.paymentIntentId===replay.paymentIntentId)){if(!prior.length&&reason!==undefined)throw Error("Refund retry reason cannot be added to an earlier request.");return replay;}
 assertDepositRefundRetryReasonForNewRequest(reason,process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED);
 if(prior.length||audit.length>=200)throw Error("Refund retry audit needs review.");
 const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).take(101);if(refunds.length>100||rentalControlsSnapshot(b,refunds)!==a.expectedSnapshot)throw Error("The refund changed after review. Refresh and review again.");
 const old=rows.find(r=>r.stripeRefundId===a.refundId);if(!old||old.status!=="failed"||history.length>=100)throw Error("Only a provider-confirmed failed refund can be retried.");
 if(!validReturnedRefundBalance(a.failureBalanceTransactionId,a.failureBalanceVerifiedAt,Date.now()))throw Error("Returned funds are not confirmed in the Stripe balance. Reconcile this refund before retrying.");
 const receipt={paymentIntentId:old.paymentIntentId,amountPence:old.amountPence,attemptedAt:Date.now(),attemptKey:a.requestId,status:"unknown" as const};
 const next=rows.map(r=>r===old?receipt:r);
 await ctx.db.insert("deposit_refund_retry_audit",{bookingId:a.bookingId,requestId:a.requestId,refundId:a.refundId,capturedHold:!!a.capturedHold,...(reason!==undefined?{reason}:{}),createdAt:Date.now()});
 await ctx.db.patch(b._id,a.capturedHold
  ?{depositHoldReturnReceiptHistory:[...history,{...old,failureBalanceTransactionId:a.failureBalanceTransactionId,failureBalanceVerifiedAt:a.failureBalanceVerifiedAt}],depositHoldReturnReceipts:next,depositHoldRefundState:"processing",depositHoldStatus:"refund_pending",...(b.returnStatement?{returnStatement:{...b.returnStatement,holdRefundState:"processing",holdStatus:"refund_pending"}}:{})}
  :{depositRefunded:false,depositReturnReceiptHistory:[...history,{...old,failureBalanceTransactionId:a.failureBalanceTransactionId,failureBalanceVerifiedAt:a.failureBalanceVerifiedAt}],depositReturnReceipts:next});
 await queueRmv2Sync(ctx,b._id);return receipt;
}});
export const depositSettlementStatus=query({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,a)=>{if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");const b=await ctx.db.get(a.bookingId);if(!b)return null;const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).take(101);if(refunds.length>100)throw Error("Refund history requires review.");const audit=await ctx.db.query("deposit_refund_retry_audit").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).take(201);if(audit.length>200)throw Error("Refund audit history requires review.");return {...depositRefundProjection(b),capturedHold:capturedHoldRefundProjection(b),retryAudit:audit.map(({requestId,refundId,capturedHold,reason,createdAt})=>({requestId,refundId,capturedHold,...(reason!==undefined?{reason}:{}),createdAt})),decided:!!b.returnDecision,snapshot:rentalControlsSnapshot(b,refunds)};}});

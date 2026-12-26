import { rentalsForAccount } from "./lib/rentalAccount";
import { gafferHolidayHours, holidayStoredFromRow, resolveHolidayHours } from "../src/lib/holidayHours";
import { OPENING_HOURS_RANGE } from "../shared/londonTime";
import { assertChatSendNotAbandoned, validateChatSendAttempt, markChatSendAttemptSent, checkChatIdempotencyRollout } from "./lib/chatSendFence";
import { cancellationCreditIssue } from "./lib/cancellationCreditIssue";
import { confirmedRentalRefundPence } from "./lib/rentalPaymentPlan";
import { pendingRentalRefundPence } from "../shared/rentalRefundSummary";
import {availableCreditRows} from "./lib/checkoutCredit";
import {operatorCancellationCreditAllowed,operatorCancellationOptions} from "../shared/operatorCancellationCredit";
import { accountForToken, activeChatNotificationPrompt, clearedGafferProviderFailure, enforceRenterMessageRate, ownedBooking, rentalThread, postRentalMessage, scheduleGafferAutoResume, GAFFER_AUTO_RESUME_MS } from "./lib/rentalChat";
import { reopenThreadAttachmentRetention } from "./lib/supportAttachmentRetention";
import { queueChatReplyNudge } from "./lib/unifiedContact";
import { parseGuestTranscript } from "../shared/unifiedConversation";
import { accountForRental } from "./lib/rentalAccount";
import { oneWayCollectionRequestEligible } from "../shared/collectionQuoteEligibility";
import { renterHandoverDetailsReady, renterRentalActionReady, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { bookingVerificationProvenance, hasValidPaidConfirmationTimestamp, paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { laterPickupBlocked } from "../shared/rentalHandover";
import { laterPickupProjection } from "./lib/laterPickupProjection";
import { bookingStockLines } from "../shared/rentalWindow";
import { HISTORICAL_VERIFICATION_SUMMARY, gafferScheduleDependent, gafferScheduleDisclosureWitness, renterSafeMessage } from "./lib/renterMessageDisclosure";
import { emailSafeMessage } from "./lib/emailHistoryDisclosure";
import { paymentLinkSafeMessage } from "./lib/deliveryPaymentMessage";
import { currentSecurityRefundMessage, isCurrentReturnStatementMessage, issuedRentalReturnStatement } from "./lib/returnStatementDelivery";
import { originalRentalInvoiceAvailable } from "./lib/legacyInvoiceEvidence";
import { currentRentalDateMessage, renterDateMessageMeta } from "./lib/rentalDateMessage";
import { confirmedRentalAdditionMessage } from "./lib/rentalAdditionMessage";
import { confirmedRentalExtensionMessage } from "./lib/rentalExtensionMessage";
import { confirmedRentalSwapMessage } from "./lib/rentalSwapMessage";
import { latestTimedReminderReceipt, reminderHistoryNeedsChecking } from "./lib/reminderHistory";
import { redactRenterHandoverText, rentalUsesTrafalgarMeetingPoint, TRAFALGAR_PICKUP_AREA } from "../shared/pickupLocation";
import { LEO_SUPPORT_PHONE, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "./lib/pickupLocation";
import { cancellationDaysForBooking } from "../src/lib/cancellationPolicy";
import { gafferCancellationFacts } from "./lib/gafferCancellationFacts";
import { gafferPendingExtension } from "./lib/gafferPendingExtension";
import { gafferDeliveryQuoteStatus } from "./rentalDeliveryState";
import { isCancellationProtectionEnabled } from "../shared/gafferPublicKnowledge";
import { contentsText } from "../shared/rentalContents";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { listingImages } from "./lib/catalogImages";
import { handoverScheduleFingerprint } from "./lib/rentalEmailQueue";
import { bookingVerificationExpired, renterVerificationNote, verificationCanStart, verificationExpired, verificationNoticeBlocked, verificationPickupIssue, verificationSessionCanOpen, verificationWindowClosed } from "../shared/verificationProgress";
import { customerDiditRetryAvailable } from "../shared/diditFailureReason";
import { gafferBookingStatus } from "./lib/gafferBookingGuidance";
import { gafferReplyEvidence } from "../shared/gafferReplyEvidence";
import { normalizeRenterChatAction, renterRequestActionAvailable } from "../shared/renterChatAction";
import { availableRentalRequestCards } from "./lib/rentalRequestCapabilities";
import { rentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { gafferMembershipSnapshot } from "./lib/gafferMembershipSnapshot";
import { query, mutation, internalQuery, internalMutation, internalAction, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal, api } from "./_generated/api";
import { v } from "convex/values";
import { acknowledgeOwnerNotificationPage, gafferAlertContextValid, gafferHandoffOwnerValid, queueOwnerNotification } from "./lib/adminPush";
import { resolvedInquiryAlertBody } from "./lib/gafferAlertTopics";
import { explicitlyRequestsHuman, requiresUrgentHumanReview } from "./lib/gafferHumanIntent";
import { verifyGafferReplyProof } from "../shared/gafferCompletionProof";
import { containsGafferHumanHandoffOffer, isGafferHumanHandoffOffer, removeGafferHumanHandoffOffers, renterNeedsFurtherHelp, withHumanHelpOffer } from "../shared/gafferHumanHandoff";
import { gafferBookingLineItemHasOrderedDates, gafferBookingLineItemsHaveOrderedDates, gafferRecordedRentalAmount } from "../shared/gafferBookingContext";
import { cashDepositSettlementConfirmed } from "../shared/depositRefundStatus";
import { hasCashDepositPolicy } from "../shared/rentalSecurity";
import type { Doc, Id } from "./_generated/dataModel";

const ADDON_CUTOFF_MS = 60 * 60 * 1000; // no add-ons within 1h of rental start

async function gafferAccountFacts(ctx:any, account:any, creditRows:any[] | null, includeEncore: boolean) {
  return {
    membership: await gafferMembershipSnapshot(ctx, account, includeEncore).catch(() => null),
    accountCredit: creditRows === null ? { status: "unavailable", currency: "GBP" } : {
      available: creditRows.reduce((sum,row)=>sum+row.availablePence,0)/100,
      refundAvailable: creditRows.reduce((sum,row)=>sum+(row.kind === "refund" ? row.availablePence : 0),0)/100,
      earnedAvailable: creditRows.reduce((sum,row)=>sum+(row.kind === "earned" ? row.availablePence : 0),0)/100,
      earliestExpiryAt: creditRows.find(row=>row.availablePence>0)?.expiresAt??null,
      currency: "GBP", selection: "Choose Use account credit at checkout; it is not automatically spent", securityAndMembershipExcluded: true,
    },
  };
}

async function gafferCreditRows(ctx:any, accountId:any) {
  try { return await availableCreditRows(ctx, accountId); }
  catch (error) {
    if (error instanceof Error && (/^(?:Checkout )?account-credit (?:balance|reservations?) needs? reconciliation\.$/i.test(error.message) || error.message === "Account credit history needs an administrator review before another checkout." || error.message === "Open checkouts need reconciliation before another credit payment.")) return null;
    throw error;
  }
}

async function gafferCancellationState(ctx:any, booking:any, account:any) {
  const credit=booking.creditIssuedId?await ctx.db.get(booking.creditIssuedId as Id<"credits">):null;
  const creditIssue=await cancellationCreditIssue(ctx,booking,account._id);
  const creditSettlement = booking.cancellationCreditSettlement;
  const quotedCredit = booking.cancellationDecision?.quote?.creditAmount;
  const quotedCreditPence = typeof quotedCredit === "number" ? Math.round(quotedCredit * 100) : null;
  const issuedCreditPence = creditIssue && creditIssue.creditId === booking.creditIssuedId && Number.isSafeInteger(creditIssue.amountPence) && creditIssue.amountPence > 0
    ? creditIssue.amountPence : null;
  const verifiedCreditIssuedPence = booking.status === "cancelled" && issuedCreditPence !== null &&
    (creditSettlement ? Number.isSafeInteger(creditSettlement.offsetPence) && creditSettlement.offsetPence >= 0 &&
      creditSettlement.issuedPence === issuedCreditPence && quotedCreditPence === issuedCreditPence + creditSettlement.offsetPence
      : quotedCreditPence === issuedCreditPence)
    ? issuedCreditPence : null;
  const operatorChoice=booking.cancellationDecision?.operatorOfferId?await ctx.db.get(booking.cancellationDecision.operatorOfferId as Id<"operator_cancellation_offers">):null;
  const operatorAmounts=operatorChoice?.cashRemainingPence==null?null:operatorCancellationOptions({cashRemainingPence:operatorChoice.cashRemainingPence,securityRemainingPence:operatorChoice.securityRemainingPence??0,spentCreditPence:operatorChoice.spentCreditPence??0});
  const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).take(101);
  if (refunds.length>100) throw Error("Rental refund history needs review.");
  let refundSettlement: { confirmedPence: number; pendingPence: number; failedAttemptRecorded: boolean } | null = null;
  const recipientEmail = typeof account.email === "string" ? account.email.trim().toLowerCase() : "";
  if (!refunds.some((refund: any) => refund.refundAmbiguity || refund.refundStatusConflict ||
    (refund.expectedAccountId && refund.expectedAccountId !== account._id) ||
    (refund.expectedRecipientEmail !== undefined && refund.expectedRecipientEmail !== recipientEmail))) {
    try {
      const confirmedPence = confirmedRentalRefundPence(refunds);
      const pendingPence = refunds.reduce((total: number, refund: any) => {
        const pending = pendingRentalRefundPence(refund);
        if (!Number.isSafeInteger(pending) || pending < 0 || pending + confirmedRentalRefundPence([refund]) > refund.amountPence) {
          throw Error("Refund amounts need review.");
        }
        return total + pending;
      }, 0);
      if (Number.isSafeInteger(pendingPence)) refundSettlement = {
        confirmedPence,
        pendingPence,
        failedAttemptRecorded: refunds.some((refund: any) => refund.status === "failed"),
      };
    } catch { /* Leave conflicting receipt totals unavailable to Gaffer. */ }
  }
  const cancellationFacts=gafferCancellationFacts(booking,Date.now());
  return {
    cancellation:{fullRefundDays:cancellationDaysForBooking(booking),...cancellationFacts,cardRefund:booking.refundAmount??null,creditIssued:creditIssue?creditIssue.amountPence/100:credit?.amount??0,creditBonus:(creditIssue?.bonusPence??0)/100,creditExpiresAt:creditIssue?.expiresAt??credit?.expiresAt??null,rentalRefunds:refunds.map((refund:any)=>({amount:refund.amountPence/100,status:refund.status})),refundSettlement,verifiedCreditIssuedPence},
    operatorCancellation:operatorChoice?{state:operatorChoice.state,choice:operatorChoice.choice??null,decisionAfter:operatorChoice.decisionAfter,choiceDeadline:operatorChoice.choiceDeadline??null,creditPence:operatorCancellationCreditAllowed(account,operatorChoice)?operatorAmounts?.credit.creditPence??null:null,cashRefundPence:operatorAmounts?.refund.cardRefundPence??null,depositRefundPence:operatorChoice.securityRemainingPence??null}:null,
  };
}

async function gafferPendingAddition(ctx:any, booking:any, accountId:any) {
  if (!booking?.activeAdditionId) return null;
  const addition = await ctx.db.get(booking.activeAdditionId as Id<"rental_additions">);
  if (!addition || addition.bookingId !== booking._id ||
      (addition.customerAccountId && addition.customerAccountId !== accountId) ||
      (addition.quoteAcceptance && addition.quoteAcceptance.accountId !== accountId)) return null;
  const paymentReviewRequired = !!(addition.recoveryNeedsReview || addition.creditReviewReceipt || addition.withdrawalRequestedAt || addition.managerCreditSwitchSessionId);
  const paymentExpired = Number.isSafeInteger(addition.createdAt) && Math.floor(addition.createdAt / 1000) * 1000 + 24 * 3600000 <= Date.now();
  return {title:displayListingTitle(addition.title),qty:addition.qty,status:addition.status,paymentReviewRequired,paymentExpired,rentalCharge:addition.lineTotal,securityCharge:addition.securityCharge,updatedHold:addition.holdTotal,applied:false};
}

function gafferListingFacts(listing:any) {
  return {contents:contentsText(listing),slug:listing?.slug??null,imageSources:listingImages(listing)};
}

function gafferSiteFacts(settings:any, booking:any, sourceAllowed:boolean, pickupBlocked:boolean) {
  const handoverReady = booking && sourceAllowed && renterHandoverDetailsReady(booking);
  const canDisclose = handoverReady && !pickupBlocked && rentalUsesTrafalgarMeetingPoint(booking);
  return {location:canDisclose ? TRAFALGAR_PICKUP_ADDRESS : null,handoverPhone:handoverReady && !pickupBlocked ? LEO_SUPPORT_PHONE : null,hours:settings?.openingHours || `${OPENING_HOURS_RANGE}, daily`,hoursVerified:typeof settings?.openingHours === "string" && !!settings.openingHours.trim(), holidayHours:gafferHolidayHours(holidayStoredFromRow(settings)), expectedHolidayHours:resolveHolidayHours(holidayStoredFromRow(settings)).bannerText};
}

async function gafferBookingListingFacts(ctx:any, booking:any) {
  if (!Array.isArray(booking?.lineItems)) return [];
  const lines = booking.lineItems.filter((line:any)=>gafferBookingLineItemHasOrderedDates(line));
  return Promise.all(lines.map(async (line:any)=>gafferListingFacts(line.listingId == null ? null : await ctx.db.get(line.listingId))));
}

async function gafferAccountRentals(ctx:any, account:any) {
  const rentals = await rentalsForAccount(ctx,account,10);
  const isoDate = (value:unknown) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    try { return new Date(value).toISOString().slice(0,10); } catch { return null; }
  };
  return Promise.all(rentals.map(async (booking:any) => {
    const lineItemsComplete = gafferBookingLineItemsHaveOrderedDates(booking.lineItems);
    const lineItems = lineItemsComplete ? booking.lineItems : [];
    const sourceAllowed = !["confirmed", "active"].includes(booking.status) || await rentalVerificationSourceAllowed(ctx, booking);
    const effectiveBooking = sourceAllowed ? booking : {...booking, diditProviderPendingRevision:0};
    return {status:gafferBookingStatus(effectiveBooking),lineItemsComplete,items:lineItems.map((item:any)=>({title:displayListingTitle(item.title),qty:item.qty,start:isoDate(item.start),end:isoDate(item.end)})),fulfilment:booking.fulfilment,deliveryLegs:booking.fulfilment==="delivery"?(booking.deliveryLegs==="one_way"?"one_way":booking.deliveryLegs==="round_trip"?"round_trip":null):null};
  }));
}

function gafferReturnCollectionEligible(booking: any) {
  return oneWayCollectionRequestEligible(booking, process.env.RENTAL_COLLECTION_REQUEST_ENABLED === "true") && renterRentalActionReady(booking);
}

async function gafferScheduleRequests(ctx: Pick<QueryCtx, "db">, bookingId: Id<"bookings"> | undefined, accountId: Id<"accounts">) {
  if (!bookingId) return null;
  const latest = async (change: "pickup" | "return" | "dates") => {
    const request = await ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId))
      .filter(q => q.and(q.eq(q.field("accountId"), accountId), change === "dates"
        ? q.eq(q.field("kind"), "dates")
        : q.and(q.eq(q.field("kind"), "handover"), q.eq(q.field("requestedHandover.kind"), change))))
      .order("desc").first();
    const operation = change === "dates" ? "reschedule" : "handover";
    return request ? { status: request.status ?? "pending", applied: request.execution?.operation === operation && request.execution.status === "applied" } : null;
  };
  const [pickup, returnRequest, dates] = await Promise.all([latest("pickup"), latest("return"), latest("dates")]);
  return { pickup, return: returnRequest, dates };
}

async function gafferSwapStatus(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings"> | null | undefined, accountId: Id<"accounts">, sourceAllowed: boolean) {
  if (!booking) return null;
  const activeSwapId = booking.activeItemSwapId;
  const change = activeSwapId ? await ctx.db.get(activeSwapId)
    : await ctx.db.query("rental_item_swaps").withIndex("by_booking_account", q => q.eq("bookingId", booking._id).eq("accountId", accountId)).order("desc").first();
  if (!change) return activeSwapId ? "unavailable" : "none";
  if (change.bookingId !== booking._id || change.accountId !== accountId) return "unavailable";
  if (change.status === "applied" || change.status === "refund_pending") {
    const receipt = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap", q => q.eq("swapId", change._id)).unique();
    const sentAt = receipt?.confirmationSentAt;
    if (sourceAllowed && receipt?.bookingId === booking._id && receipt.deliveryState === "acknowledged" && receipt.stockRisk !== true &&
        typeof sentAt === "number" && Number.isSafeInteger(sentAt) && sentAt > 0 && sentAt <= Date.now() &&
        !booking.activeDateStockTransferId && !booking.returnDecision && !booking.cancellationDecision &&
        (change.status === "refund_pending" || !activeSwapId)) return change.status;
    return "unavailable";
  }
  if (!activeSwapId && ["awaiting_acceptance", "accepted", "awaiting_payment", "review", "refund_compensating"].includes(change.status)) return "unavailable";
  if (change.status === "awaiting_acceptance" && change.expiresAt <= Date.now()) return "expired";
  return change.status;
}

function gafferCurrentEvidence(booking:any, pendingExtension:any, pendingAddition:Awaited<ReturnType<typeof gafferPendingAddition>>, accountFacts:Awaited<ReturnType<typeof gafferAccountFacts>>, cancellationState:Awaited<ReturnType<typeof gafferCancellationState>>|null, accountRentals:Awaited<ReturnType<typeof gafferAccountRentals>>, listingFacts:Awaited<ReturnType<typeof gafferBookingListingFacts>>, siteFacts:ReturnType<typeof gafferSiteFacts>, deliveryQuoteStatus:Awaited<ReturnType<typeof gafferDeliveryQuoteStatus>>, scheduleRequests:Awaited<ReturnType<typeof gafferScheduleRequests>>, swapStatus:Awaited<ReturnType<typeof gafferSwapStatus>>) {
  if (cancellationState) {
    const { assessedAt: _assessedAt, ...stableCancellation } = cancellationState.cancellation;
    return JSON.stringify({ rental: gafferReplyEvidence(booking,pendingExtension), returnCollectionEligible: gafferReturnCollectionEligible(booking), pendingAddition, deliveryQuoteStatus, scheduleRequests, swapStatus, accountRentals, listingFacts, siteFacts, cancellation: stableCancellation, operatorCancellation: cancellationState.operatorCancellation, ...accountFacts });
  }
  return JSON.stringify({ rental: null, accountRentals, siteFacts, cancellation: null, ...accountFacts });
}

async function scheduleGafferInquiry(ctx:any,accountId:any,bookingId:any,renterMessageId:any,botMessageId:any,generation:number){
  const dueAt=Date.now()+10*60*1000;
  const id=await ctx.db.insert("gaffer_alert_jobs",{accountId,bookingId,renterMessageId,botMessageId,generation,dueAt,checkAt:dueAt+60000,attempts:1,state:"pending"});
  const scheduledId=await ctx.scheduler.runAfter(10*60*1000,internal.chat.delayedGafferInquiry,{id});
  await ctx.db.patch(id,{scheduledId});
}

async function quarantineGafferResume(ctx: MutationCtx, thread: Doc<"chat_threads">, alertOwner: boolean, suspended = false) {
  await ctx.db.patch(thread._id, {
    gafferResumeRecoveryAt: Number.MAX_SAFE_INTEGER,
    gafferResumeSuspendedGeneration: suspended ? thread.gafferGeneration ?? 0 : undefined,
  });
  if (!alertOwner) return;
  await queueOwnerNotification(ctx, { eventKey: `gaffer-resume-failure:${thread._id}:${thread.gafferGeneration ?? 0}`,
    kind: "gaffer_resume_failure",
    title: "Gaffer handoff needs attention", body: "Gaffer could not return automatically. Open the conversation to check the handoff." });
}

function resumeGafferAfterIdle(thread: Doc<"chat_threads">) {
  return {
    ...clearedGafferProviderFailure(thread),
    escalated: false,
    escalatedAt: undefined,
    lastHumanActivityAt: undefined,
    gafferResumeRecoveryAt: undefined,
    gafferResumeRecoveryAttempts: undefined,
    gafferResumeSuspendedGeneration: undefined,
    tgMessageId: undefined,
    gafferGeneration: (thread.gafferGeneration ?? 0) + 1,
  };
}

async function recoverGafferAfterUnblock(ctx: MutationCtx, accountId: Id<"accounts">, bookingId?: Id<"bookings">) {
  const thread = await rentalThread(ctx, accountId, bookingId);
  if (!thread?.escalated || thread.gafferResumeRecoveryAt !== Number.MAX_SAFE_INTEGER ||
      thread.gafferResumeSuspendedGeneration !== (thread.gafferGeneration ?? 0) ||
      !await gafferHandoffOwnerValid(ctx, thread)) return;
  const anchor = thread.lastHumanActivityAt ?? thread.escalatedAt ?? thread.updatedAt;
  if (!Number.isSafeInteger(anchor + GAFFER_AUTO_RESUME_MS)) return;
  if (anchor + GAFFER_AUTO_RESUME_MS > Date.now()) {
    await scheduleGafferAutoResume(ctx, accountId, bookingId);
    return;
  }
  await ctx.db.patch(thread._id, resumeGafferAfterIdle(thread));
}

function botOk(token: string) {
  return !!process.env.BOT_TOKEN && token === process.env.BOT_TOKEN;
}
const acctByToken = accountForToken;

/** Resolve only pricing-entitlement fields for Gaffer's dated catalogue quotes. */
export const _gafferRentalBenefitAccount = internalQuery({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => {
    const account: any = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null) return null;
    const resolved: any = await rentalBenefitAccount(ctx, account);
    return {
      blockedAt: resolved.blockedAt,
      adminMembershipTier: resolved.adminMembershipTier,
      membershipActive: resolved.membershipActive,
      membershipTier: resolved.membershipTier,
      membershipPerksPendingBookingId: resolved.membershipPerksPendingBookingId,
      stripeSubscriptionId: resolved.stripeSubscriptionId,
      membershipSource: resolved.membershipSource,
      membershipStatus: resolved.membershipStatus,
      membershipPaidThrough: resolved.membershipPaidThrough,
      membershipFirstCleanRentalCompletedAt: resolved.membershipFirstCleanRentalCompletedAt,
      membershipTrialFirstRentalCompletedAt: resolved.membershipTrialFirstRentalCompletedAt,
      membershipTrialEnd: resolved.membershipTrialEnd,
      loyaltyEligible: resolved.loyaltyEligible,
      loyaltyLevel: resolved.loyaltyLevel,
      loyaltyPercent: resolved.loyaltyPercent,
      loyaltyAdminAssigned: resolved.adminEncoreLevel != null,
    };
  },
});

export const importGuestHistory = mutation({
  args: { token: v.string(), requestId: v.string(), transcript: v.string() },
  handler: async (ctx, { token, requestId, transcript }) => {
    const account: any = await acctByToken(ctx, token, true);
    if (!account) throw new Error("unauthorized");
    if (!/^guest_[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw new Error("Invalid transfer.");
    const text = transcript.trim();
    if (!text || text.length > 8000) throw new Error("This conversation is too long to transfer.");
    const labelled = `Unverified history supplied by the renter from a guest chat:\n\n${text}`;
    const prior = await ctx.db.query("messages").withIndex("by_account_client_request", q => q.eq("accountId", account._id).eq("clientRequestId", requestId)).first();
    if (prior) {
      if (prior.sender !== "renter" || prior.bookingId || prior.text !== labelled || prior.meta?.kind !== "guest_history") throw new Error("This transfer no longer matches its original.");
      return { messageId: prior._id, duplicate: true };
    }
    await enforceRenterMessageRate(ctx, account._id);
    const thread = await rentalThread(ctx, account._id);
    const clock = Date.now();
    const now = Math.max(clock, (thread?.updatedAt ?? 0) + 1);
    const messageId = await ctx.db.insert("messages", { accountId: account._id, sender: "renter", text: labelled, clientRequestId: requestId, meta: { kind: "guest_history", entries: parseGuestTranscript(text).length }, at: now, readByOwner: true, threadCounted: true });
    if (thread) await ctx.db.patch(thread._id, { updatedAt: now, lastMessage: "Guest chat moved into this conversation", lastSender: "renter", ...reopenThreadAttachmentRetention(thread, clock) });
    else await ctx.db.insert("chat_threads", { accountId: account._id, escalated: false, updatedAt: now, lastMessage: "Guest chat moved into this conversation", lastSender: "renter", unreadOwner: 0, unreadRenter: 0 });
    return { messageId, duplicate: false };
  },
});

/** Renter's own message thread (reactive → live). */
export const myThread = query({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    const a: any = await acctByToken(ctx, token);
    if (!a) return null;
    const booking = bookingId ? await ownedBooking(ctx, a, bookingId) : null;
    const sourceAllowed = !booking || await rentalVerificationSourceAllowed(ctx,booking);
    const effectiveBooking = booking && !sourceAllowed ? {...booking,diditProviderPendingRevision:0} : booking;
    const handoverReady = renterHandoverDetailsReady(booking) && sourceAllowed;
    const pickupBlocked = !!booking && handoverReady && laterPickupBlocked(await laterPickupProjection(ctx,booking));
    const thread = await rentalThread(ctx, a._id, bookingId);
    const msgs = await ctx.db
      .query("messages")
      .withIndex("by_booking_account_at", (q) => q.eq("bookingId", bookingId).eq("accountId", a._id))
      .order("desc").take(100);
    const notificationPrompt = activeChatNotificationPrompt(thread);
    const promptOutsidePage = !!notificationPrompt && !msgs.some(message => message._id === notificationPrompt);
    const latestReceipt = await latestTimedReminderReceipt(ctx, booking?._id, msgs);
    const serverNow = Date.now();
    return Promise.all(msgs
      .sort((x, y) => x.at - y.at)
      .map(async (m) => {
        const safe = renterSafeMessage(m, effectiveBooking, handoverReady, pickupBlocked);
        const projected = await paymentLinkSafeMessage(ctx, safe, booking);
        const rentalDateUpdate = await currentRentalDateMessage(ctx, booking, projected, handoverReady && !pickupBlocked);
        const rentalExtensionConfirmation = await confirmedRentalExtensionMessage(ctx, booking, projected, handoverReady && !pickupBlocked);
        const rentalAdditionConfirmation = await confirmedRentalAdditionMessage(ctx, booking, projected);
        const rentalSwapConfirmation = await confirmedRentalSwapMessage(ctx, booking, projected);
        // Freshness uses the stored message: renter projection may remove the
        // internal reminder schedule when the handover is no longer cleared.
        const reminderNeedsChecking = projected.reminderNeedsChecking || await reminderHistoryNeedsChecking(m, booking, latestReceipt);
        const timedReminder = projected.sender === "system" && projected.meta?.kind === "rental_chat_reminder" &&
          (projected.meta.reminderKind === "pickup" || projected.meta.reminderKind === "return") &&
          Number.isSafeInteger(projected.meta.reminderDueAt);
        const timedKit = (projected.sender === "bot" || projected.sender === "owner") && projected.meta?.kind === "checkout_cart" &&
          Number.isSafeInteger(projected.meta.expiresAt);
        const returnStatementReady = isCurrentReturnStatementMessage(booking, projected, serverNow);
        const securityRefund = currentSecurityRefundMessage(booking, projected, serverNow);
        const currentVerification = booking && !projected.verificationSuperseded && projected.sender === "system" &&
          projected.meta?.kind === "verification_update";
        const permitChecks = currentVerification && sourceAllowed && booking.verificationProvider === "didit" &&
          typeof booking.diditSessionId === "string" && !!booking.diditSessionId && !booking.verificationReusedFrom &&
          booking.idVerificationSource !== "reused_didit" && booking.diditProviderPendingRevision == null;
        const checks = booking?.verificationChecks;
        const checkStates = ["waiting", "processing", "approved", "requires_input", "review", "rejected"] as const;
        const publicCheck = (state: string) => checkStates.find(value => value === state);
        const verificationChecks = permitChecks && checks ? {
          identity: publicCheck(checks.identity), selfie: publicCheck(checks.selfie), address: publicCheck(checks.address),
        } : undefined;
        return { _id: projected._id, sender: projected.sender, text: projected.verificationSuperseded ? HISTORICAL_VERIFICATION_SUMMARY : projected.text, meta: projected.verificationSuperseded ? { kind: "verification_update", status: projected.meta.status } : renterDateMessageMeta(projected.meta) ?? null, at: projected.at, ...(m.sender === "renter" && m.clientRequestId ? { clientRequestId: m.clientRequestId } : {}), gafferAnsweredRenterId: thread?.gafferReplyTo ?? null, notificationPromptAnchor: notificationPrompt === projected._id, notificationPromptAnchorOutsidePage: promptOutsidePage, ...(projected.verificationSuperseded ? { verificationSuperseded: true } : {}), ...(projected.confirmationSuperseded ? { confirmationSuperseded: true } : {}), ...(reminderNeedsChecking ? { reminderNeedsChecking: true } : {}), ...(timedReminder ? { reminderServerNow: serverNow } : {}), ...(timedKit ? { checkoutCartServerNow: serverNow } : {}), ...(returnStatementReady ? { returnStatementReady: true } : {}), ...(securityRefund ? { securityRefund } : {}), ...(rentalDateUpdate ? { rentalDateUpdate } : {}), ...(rentalExtensionConfirmation ? { rentalExtensionConfirmation } : {}), ...(rentalAdditionConfirmation ? { rentalAdditionConfirmation } : {}), ...(rentalSwapConfirmation ? { rentalSwapConfirmation } : {}), ...(currentVerification ? { verificationContext: {
          windowClosed: verificationWindowClosed(booking), bookingConfirmationPending: ["pending_payment", "pending_verification"].includes(booking.status),
          ...(verificationChecks ? { checks: verificationChecks } : {}),
        } } : {}) };
      }));
  },
});

export const myTeamSupportStatus = query({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    const account = await acctByToken(ctx, token);
    if (!account) return null;
    const booking = bookingId ? await ownedBooking(ctx, account, bookingId) : null;
    return {
      teamHandling: (await rentalThread(ctx, account._id, bookingId))?.escalated === true,
      ...(booking?.cancellationDecision ? { hasCancellationStatus: true } : {}),
    };
  },
});

async function latestHandoffConversationMessage(ctx: any, accountId: any, bookingId: any) {
  const [message] = await ctx.db.query("messages")
    .withIndex("by_booking_account_at", (q: any) => q.eq("bookingId", bookingId).eq("accountId", accountId))
    .order("desc")
    .filter((q: any) => q.or(q.neq(q.field("sender"), "system"), q.neq(q.field("meta.kind"), "rental_chat_reminder")))
    .take(1);
  return message;
}

async function acceptsLatestHumanOffer(ctx: any, accountId: any, bookingId: any, text: string): Promise<boolean> {
  if (!/^(?:yes|yeah|yep|sure|okay|ok|please|go ahead|yes please|sure please|yes i would|i would|i'd like that)[\s!.]*$/i.test(text.trim())) return false;
  const conversational = await latestHandoffConversationMessage(ctx, accountId, bookingId);
  return conversational?.sender === "bot" && conversational?.meta?.offerHuman === true;
}

async function scheduleGafferReply(ctx: any, accountId: any, bookingId: any, messageId: any, generation: number, text: string) {
  const args = { accountId, ...(bookingId ? { bookingId } : {}), messageId, expectedGeneration: generation };
  await ctx.scheduler.runAfter(0, internal.gaffer.gafferReply, args);
  await ctx.scheduler.runAfter(45_000, internal.gaffer.gafferReply, args);
  const urgent = requiresUrgentHumanReview(text, !!bookingId);
  await ctx.scheduler.runAfter(120_000, internal.chat._postBot, {
    accountId, ...(bookingId ? { bookingId } : {}), replyTo: messageId, generation,
    ...(urgent
      ? { text: "I couldn’t complete that answer. I’ll connect you with the team here.", handoff: true }
      : { text: "I’m having trouble finishing that answer. Could you ask me again? I’ll keep helping here." }),
  });
}

/** Persist a storefront Gaffer question in the renter's one account-support thread. */
export const recordGafferUserMessage = mutation({
  args: { token: v.string(), text: v.string(), requestId: v.string() },
  handler: async (ctx, { token, text, requestId }) => {
    const account: any = await acctByToken(ctx, token);
    if (!account) throw new Error("unauthorized");
    const message = text.trim();
    if (!message) throw new Error("Write a message first.");
    if (message.length > 2000) throw new Error("That message is too long — please shorten it.");
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw new Error("Refresh the conversation and try again.");
    const prior = await ctx.db.query("messages")
      .withIndex("by_account_client_request", (q: any) => q.eq("accountId", account._id).eq("clientRequestId", requestId))
      .first();
    if (prior) {
      if (prior.sender !== "renter" || prior.bookingId != null || prior.text !== message)
        throw new Error("That message retry no longer matches the original. Refresh the conversation and try again.");
      const currentThread = await rentalThread(ctx, account._id);
      return { messageId: prior._id, duplicate: true as const, handledByHuman: !!currentThread?.escalated };
    }
    await enforceRenterMessageRate(ctx, account._id);
    await recoverGafferAfterUnblock(ctx, account._id);
    const acceptsOffer = await acceptsLatestHumanOffer(ctx, account._id, undefined, message);

    const messageId = await postRentalMessage(ctx, { accountId: account._id, sender: "renter", text: message, clientRequestId: requestId, deferOwnerAlert:true });
    const thread = await rentalThread(ctx, account._id);
    if (thread?.escalated) {
      return { messageId, duplicate: false as const, handledByHuman: true };
    }
    if ((explicitlyRequestsHuman(message) || acceptsOffer) && thread) {
      const now=Date.now();
      await ctx.db.patch(thread._id,{escalated:true,escalatedAt:now,lastHumanActivityAt:undefined,tgMessageId:undefined,gafferGeneration:(thread.gafferGeneration??0)+1,updatedAt:Math.max(now,thread.updatedAt+1)});
      await scheduleGafferAutoResume(ctx,account._id);
      const confirmationId=await postRentalMessage(ctx,{accountId:account._id,sender:"system",text:"Your request for the team is recorded. Your conversation stays here."});
      await queueOwnerNotification(ctx,{eventKey:`human-request:${confirmationId}`,kind:"human_request",accountId:account._id,title:"Renter requested a human",body:"A renter is waiting for your team in the support inbox."});
      return { messageId, duplicate: false as const, handledByHuman: true };
    }
    await scheduleGafferReply(ctx, account._id, undefined, messageId, thread?.gafferGeneration ?? 0, message);
    return { messageId, duplicate: false as const, handledByHuman: false };
  },
});

/** Save Gaffer's answer only if the same account-support question is still current. */
export const recordGafferReply = mutation({
  args: { token: v.string(), renterMessageId: v.id("messages"), text: v.string(), completionProof:v.optional(v.string()) },
  handler: async (ctx, { token, renterMessageId, text, completionProof }) => {
    const account: any = await acctByToken(ctx, token);
    if (!account) throw new Error("unauthorized");
    const answer = text.trim();
    if (!answer || answer.length > 8000) throw new Error("The reply could not be saved.");
    const renterMessage = await ctx.db.get(renterMessageId);
    if (!renterMessage || renterMessage.accountId !== account._id || renterMessage.bookingId != null || renterMessage.sender !== "renter")
      throw new Error("That message is not part of your account-support thread.");
    const thread = await rentalThread(ctx, account._id);
    if (thread?.escalated) return { saved: false, handledByHuman: true };
    if (thread?.gafferReplyTo === renterMessageId) return { saved: false, handledByHuman: false };
    const latest = await ctx.db.query("messages")
      .withIndex("by_booking_account_at", (q) => q.eq("bookingId", undefined).eq("accountId", account._id))
      .order("desc")
      .take(20);
    const replyIndex = latest.findIndex(message => message._id === renterMessageId);
    if (replyIndex < 0 || latest.find(message => message.sender === "renter")?._id !== renterMessageId || latest.slice(0, replyIndex).some(message => message.sender === "owner")) return { saved: false, handledByHuman: false };
    const secret=process.env.GAFFER_COMPLETION_PROOF_SECRET??"";
    const proof=completionProof?await verifyGafferReplyProof(secret,completionProof,String(renterMessageId),answer,Date.now()):null;
    if(!proof)throw new Error("Gaffer's reply could not be verified. Please try again.");
    const renterRequestedHuman=explicitlyRequestsHuman(renterMessage.text);
    const offerAfterHelp = !renterRequestedHuman && renterNeedsFurtherHelp(renterMessage.text) && latest.slice(replyIndex + 1).some(message => message.sender === "bot");
    const offerHuman = isGafferHumanHandoffOffer(answer, renterRequestedHuman) || offerAfterHelp;
    const cleanedAnswer=!renterRequestedHuman&&containsGafferHumanHandoffOffer(answer)?removeGafferHumanHandoffOffers(answer):answer;
    const response=cleanedAnswer||"I can keep helping here. What should I check next?";
    const safeAnswer=offerAfterHelp?withHumanHelpOffer(response):response;
    const resolved=proof.resolved&&!!cleanedAnswer&&!offerAfterHelp;
    const messageId = await postRentalMessage(ctx, { accountId: account._id, sender: "bot", text: safeAnswer,
      ...(offerHuman ? { meta: { offerHuman: true } } : {}),
    });
    const updatedThread = await rentalThread(ctx, account._id);
    const previousProviderFailure = updatedThread?.gafferProviderFailureFirstMessageId;
    if (updatedThread) await ctx.db.patch(updatedThread._id, {
      gafferReplyTo: renterMessageId,
      gafferProviderFailureFirstMessageId: undefined,
      gafferProviderFailureAlerted: undefined,
      ...(updatedThread.firstRenterMessageId && !activeChatNotificationPrompt(updatedThread) ? { notificationPromptMessageId: messageId } : {}),
    });
    if (previousProviderFailure) await acknowledgeOwnerNotificationPage(ctx, {accountId:account._id,through:Date.now(),kind:"gaffer_provider_failure"});
    if(resolved)await scheduleGafferInquiry(ctx,account._id,undefined,renterMessageId,messageId,thread?.gafferGeneration??0);
    return { saved: true, handledByHuman: false, messageId, offerHuman };
  },
});

/** Renter sends a message → stored + forwarded to the bot (Telegram). */
export const send = mutation({
  args: { token: v.string(), text: v.string(), bookingId: v.optional(v.id("bookings")), requestId: v.optional(v.string()) },
  handler: async (ctx, { token, text, bookingId, requestId }) => {
    const a: any = await acctByToken(ctx, token);
    if (!a) throw new Error("unauthorized");
    if (bookingId) await ownedBooking(ctx,a,bookingId);
    const t = text.trim();
    if (!t) return;
    if (t.length > 2000) throw new Error("That message is too long — please shorten it.");
    const attempt = await validateChatSendAttempt(ctx, a._id, bookingId, "renter", requestId, t);
    checkChatIdempotencyRollout("renter", requestId);
    if (requestId != null) {
      if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw new Error("Refresh the conversation and try again.");
      await assertChatSendNotAbandoned(ctx, a._id, requestId);
      const prior = await ctx.db.query("messages")
        .withIndex("by_account_client_request", (q) => q.eq("accountId", a._id).eq("clientRequestId", requestId))
        .first();
      if (prior) {
        if (prior.sender !== "renter" || prior.bookingId !== bookingId || prior.text !== t)
          throw new Error("That message retry no longer matches the original. Refresh the conversation and try again.");
        await markChatSendAttemptSent(ctx, attempt, prior._id);
        const currentThread = await rentalThread(ctx, a._id, bookingId);
        return { messageId: prior._id, duplicate: true as const, handledByHuman: !!currentThread?.escalated };
      }
    }
    if (attempt?.state === "sent") throw Error("Message attempt needs reconciliation.");
    await enforceRenterMessageRate(ctx, a._id);
    await recoverGafferAfterUnblock(ctx, a._id, bookingId);
    const acceptsOffer = await acceptsLatestHumanOffer(ctx, a._id, bookingId, t);
    const messageId = await postRentalMessage(ctx,{accountId:a._id,bookingId,sender:"renter",text:t,clientRequestId:requestId,deferOwnerAlert:true});
    await markChatSendAttemptSent(ctx, attempt, messageId);
    const thread = await rentalThread(ctx,a._id,bookingId);
    if (thread?.escalated) {
      return { messageId, duplicate: false as const, handledByHuman: true as const };
    }
    if ((explicitlyRequestsHuman(t) || acceptsOffer) && thread) {
      const now = Date.now();
      await ctx.db.patch(thread._id, {
        escalated: true,
        escalatedAt: now,
        lastHumanActivityAt: undefined,
        tgMessageId: undefined,
        gafferGeneration: (thread.gafferGeneration ?? 0) + 1,
        updatedAt: Math.max(now, thread.updatedAt + 1),
      });
      await scheduleGafferAutoResume(ctx, a._id, bookingId);
      const confirmationId = await postRentalMessage(ctx, { accountId: a._id, bookingId, sender: "system", text: "Your request for the team is recorded. Your conversation stays here." });
      await queueOwnerNotification(ctx, {
        eventKey: `human-request:${confirmationId}`,
        kind: "human_request",
        accountId: a._id,
        bookingId,
        title: "Renter requested a human",
        body: `A renter is waiting for your team in the ${bookingId ? "rental" : "support"} inbox.`,
      });
      return { messageId, duplicate: false as const, handledByHuman: true as const };
    } else {
      // Gaffer (AI) handles it — scoped to the rental the customer is asking about, if any
      await scheduleGafferReply(ctx, a._id, bookingId, messageId, thread?.gafferGeneration ?? 0, t);
    }
    return { messageId, duplicate: false as const, handledByHuman: false as const };
  },
});

/** Internal: post a system/assistant message (booking info, upsells, add-on confirmations). */
export const postSystem = internalMutation({
  args: {
    accountId: v.id("accounts"),
    bookingId: v.optional(v.id("bookings")),
    text: v.string(),
    meta: v.optional(v.any()),
  },
  handler: async (ctx, a) => {
    await postRentalMessage(ctx,{...a,sender:"system"});
  },
});

/** Context for Gaffer's reply: recent thread + the renter's most relevant booking + location/hours. */
export const _gafferRentalPlannerContext = internalQuery({
  args: { accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { accountId, bookingId }) => {
    const account: any = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null || account.emailVerificationRequired === true) return null;
    const booking: any = await ownedBooking(ctx, account, bookingId);
    if (!booking || !gafferBookingLineItemsHaveOrderedDates(booking.lineItems) || booking.lineItems.length > 100) return null;
    // The optional external planner receives raw booked clocks and can echo
    // them in cards or return-deadline text. Do not send that context unless
    // the same owned rental is currently cleared for handover disclosure.
    const sourceAllowed = await rentalVerificationSourceAllowed(ctx, booking);
    const handoverReady = renterHandoverDetailsReady(booking) && sourceAllowed;
    if (!handoverReady || laterPickupBlocked(await laterPickupProjection(ctx, booking))) return null;
    const lines = booking.lineItems.map((line: any) => ({
      listingId: line.listingId,
      title: displayListingTitle(line.title),
      qty: line.qty,
      start: line.start,
      end: line.end,
      pickupTime: line.pickupTime === undefined ? booking.pickupTime : line.pickupTime,
      returnTime: line.returnTime === undefined ? booking.returnTime : line.returnTime,
    }));
    if (lines.some((line: any) => !line.listingId || !Number.isSafeInteger(line.qty) || line.qty < 1 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.pickupTime ?? "") || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.returnTime ?? ""))) return null;
    const thread: any = await rentalThread(ctx, accountId, bookingId);
    if (thread?.escalated) return null;
    const messages = await ctx.db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", bookingId).eq("accountId", accountId)).order("desc").take(101);
    if (messages.length > 100) return null;
    const latestHumanIndex = messages.findIndex(message => message.sender === "renter" || message.sender === "owner");
    if (latestHumanIndex < 0 || messages[latestHumanIndex].sender !== "renter") return null;
    const latestRenterId = messages[latestHumanIndex]._id;
    if (thread?.gafferReplyTo === latestRenterId) return null;
    const chronological = messages.slice(latestHumanIndex).reverse();
    const lastOwner = chronological.findLastIndex(message => message.sender === "owner");
    const plannerMessages = chronological.slice(lastOwner + 1).filter(message => message.sender === "renter" || message.sender === "bot");
    const effectiveBooking = booking;
    const pickupBlocked = false;
    return {
      generation: thread?.gafferGeneration ?? 0,
      latestRenterId,
      bookingId,
      status: booking.status,
      lines,
      messages: plannerMessages.map(message => {
        const safe = renterSafeMessage(message, effectiveBooking, handoverReady, pickupBlocked);
        const text = safe.verificationSuperseded ? HISTORICAL_VERIFICATION_SUMMARY : safe.text;
        return { sender: message.sender, text: redactRenterHandoverText(text, booking, handoverReady && !pickupBlocked, "assistant") };
      }),
    };
  },
});

export const _gafferContext = internalQuery({
  args: { accountId: v.id("accounts"), focusBookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { accountId, focusBookingId }) => {
    const acct: any = await ctx.db.get(accountId);
    if (!acct || acct.blockedAt != null || acct.emailVerificationRequired === true) return null;
    const isoDate = (value: unknown): string | null => {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      try { return new Date(value).toISOString().slice(0, 10); } catch { return null; }
    };
    const safeMoney = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value * 100) / 100
      : null;
    const thread = await rentalThread(ctx,accountId,focusBookingId);
    const rawMessages = await ctx.db.query("messages").withIndex("by_booking_account_at",q=>q.eq("bookingId",focusBookingId).eq("accountId",accountId)).order("desc").take(12);
    const pick:any=focusBookingId?await ownedBooking(ctx,acct,focusBookingId):null;
    const sourceAllowed = !pick || await rentalVerificationSourceAllowed(ctx,pick);
    const effectivePick = pick && !sourceAllowed ? {...pick,diditProviderPendingRevision:0} : pick;
    const handoverReady = !!pick && renterHandoverDetailsReady(pick) && sourceAllowed;
    const pickupBlocked = handoverReady && laterPickupBlocked(await laterPickupProjection(ctx, pick));
    const latestReceipt = await latestTimedReminderReceipt(ctx, pick?._id, rawMessages);
    const msgs = await Promise.all(rawMessages.reverse().map(async message => {
      const safe = renterSafeMessage(message, effectivePick, handoverReady, pickupBlocked);
      const reminderKind = message.sender === "system" && message.meta?.kind === "rental_chat_reminder" ? message.meta.reminderKind : null;
      const historicalReminder = (reminderKind === "pickup" || reminderKind === "return") &&
        (!handoverReady || (reminderKind === "pickup" && pickupBlocked) || await reminderHistoryNeedsChecking(message, pick, latestReceipt));
      const text = historicalReminder ? "An earlier handover reminder needs checking against the current rental."
        : safe.verificationSuperseded ? HISTORICAL_VERIFICATION_SUMMARY : safe.text;
      return {
        _id: message._id,
        sender: message.sender,
        text: redactRenterHandoverText(text, pick, handoverReady && !pickupBlocked, "assistant"),
        ...(historicalReminder ? { historicalReminder: true as const } : reminderKind === "pickup" || reminderKind === "return" ? { reminderKind } : {}),
      };
    }));
    let booking: any = null;
    let extensionRequestsForEvidence: any = null;
    let pendingAddition: Awaited<ReturnType<typeof gafferPendingAddition>> = null;
    let listingFacts: Awaited<ReturnType<typeof gafferBookingListingFacts>> = [];
    let cancellationEvidence: Awaited<ReturnType<typeof gafferCancellationState>> | null = null;
    const deliveryQuote = await gafferDeliveryQuoteStatus(ctx,effectivePick,acct._id);
    const { status: deliveryQuoteStatus, quoteId: deliveryQuoteId } = deliveryQuote;
    const scheduleRequests = await gafferScheduleRequests(ctx, pick?._id, acct._id);
    const swapStatus = await gafferSwapStatus(ctx, effectivePick, acct._id, sourceAllowed);
    let catalogueWindow: { start: number; end: number; pickupTime: string | null; returnTime: string | null } | null = null;
    if (pick) {
      const iso = (ms: number) => isoDate(ms) ?? "date not recorded";
      const lineItemsComplete = gafferBookingLineItemsHaveOrderedDates(pick.lineItems);
      const lineEntries = Array.isArray(pick.lineItems)
        ? pick.lineItems.map((line: any, index: number) => ({ line, index })).filter((entry: any) => gafferBookingLineItemHasOrderedDates(entry.line))
        : [];
      const lineItems = lineEntries.map((entry: any) => entry.line);
      const lineWindows = lineItems.map((li: any) => ({
        start: li.start,
        end: li.end,
        pickupTime: li.pickupTime === undefined ? pick.pickupTime ?? null : li.pickupTime,
        returnTime: li.returnTime === undefined ? pick.returnTime ?? null : li.returnTime,
      }));
      const firstLineWindow = lineWindows[0];
      if (lineItemsComplete && firstLineWindow && Number.isSafeInteger(firstLineWindow.start) && Number.isSafeInteger(firstLineWindow.end) &&
          lineWindows.every((window: any) => window.start === firstLineWindow.start && window.end === firstLineWindow.end &&
            window.pickupTime === firstLineWindow.pickupTime && window.returnTime === firstLineWindow.returnTime)) {
        catalogueWindow = firstLineWindow;
      }
      const start = lineItemsComplete ? Math.min(...lineItems.map((li: any) => li.start)) : null;
      const end = lineItemsComplete ? Math.max(...lineItems.map((li: any) => li.end)) : null;
      // NOTE: the customer's stored delivery/home address is deliberately NOT included here —
      // Gaffer must never be able to read it out. Only the depot pickup address (settings) is shareable.
      const bookingLines = await Promise.all(lineEntries.map(async ({ line: li, index }: any) => {
        const listing: any = li.listingId == null ? null : await ctx.db.get(li.listingId);
        const facts = gafferListingFacts(listing);
        const listedRentalLineAmount = safeMoney(li.lineTotal);
        return {
          facts,
          item: {
            index,
            listingId: li.listingId == null ? null : String(li.listingId),
            title: displayListingTitle(li.title),
            qty: li.qty,
            ...(listedRentalLineAmount !== null ? { listedRentalLineAmount } : {}),
            start: iso(li.start),
            end: iso(li.end),
            pickupTime: li.pickupTime === undefined ? pick.pickupTime ?? null : li.pickupTime,
            returnTime: li.returnTime === undefined ? pick.returnTime ?? null : li.returnTime,
            slug: facts.slug,
            imageSources: facts.imageSources,
          },
        };
      }));
      listingFacts = bookingLines.map(({facts})=>facts);
      const rentalContents = bookingLines.map(({item, facts}) => `${item.title}: ${facts.contents}`);
      const cancellationState=await gafferCancellationState(ctx,pick,acct);
      pendingAddition=await gafferPendingAddition(ctx,pick,acct._id);
      const extension=await gafferPendingExtension(ctx,pick._id,acct._id);
      extensionRequestsForEvidence = extension ?? null;
      cancellationEvidence = cancellationState;
      booking = {
        items:bookingLines.map(({item})=>item),
        lineItemsComplete,
        rentalPrice:{
          listedSubtotal:safeMoney(pick.subtotal),
          discount:safeMoney(pick.discount),
          deliveryFee:safeMoney(pick.deliveryFee),
          creditApplied:safeMoney(pick.creditApplied),
          membershipCreditApplied:safeMoney(pick.membershipCreditApplied),
          recordedAmountExcludingSecurity:gafferRecordedRentalAmount(pick.total,pick.depositAmount),
          includesDeliveryFee:pick.fulfilment === "delivery",
        },
        changeLocked:!!(pick.activeAdditionId || pick.activeDeliveryQuoteId || pick.activeExtensionId || pick.activePriceAdjustmentId || pick.activeItemSwapId || pick.activeExchangeProposalId || pick.returnDecision || pick.cancellationDecision),
        pendingItemAddition:pendingAddition,
        deliveryQuoteStatus,
        deliveryQuoteId,
        scheduleRequests,
        swapStatus,
        pendingExtension:extension?{ambiguous:extension.ambiguous===true,status:extension.status,paymentReviewRequired:extension.paymentReviewRequired===true,paymentLinkExpiry:Number.isSafeInteger(extension.expiresAt)?extension.expiresAt<=Date.now()?"expired":"current":null,extraDays:extension.adminLateTerms?null:extension.extraDays,lateOffer:extension.adminLateTerms?{lateDays:extension.adminLateTerms.lateDays,targetEnd:iso(extension.adminLateTerms.targetEnd),awaitingRenterAcceptance:extension.status==="pending"&&!extension.adminLateAcceptedAt&&typeof extension.expiresAt==="number"&&Number.isSafeInteger(extension.expiresAt)&&extension.expiresAt>Date.now(),accepted:!!extension.adminLateAcceptedAt}:null,charge:extension.priceDelta,requestedReturnTime:extension.requestedReturnTime,approvedReturnTime:extension.approvedReturnTime,renterProposedReturnTime:extension.renterProposal?.time??null,proposedItems:extension.quoteItems?.map((i:any)=>({title:displayListingTitle(i.title),qty:i.qty,proposedReturn:iso(i.end)})),applied:extension.status==="applied"}:null,
        rentalContents,
        operatorCancellation:cancellationState.operatorCancellation,
        stage:pick.status,
        canRequestActiveReplacement: pick.status === "active" && renterRequestActionAvailable(await availableRentalRequestCards(ctx, effectivePick), { kind: "replacement" }),
        paymentConfirmationRecorded:hasValidPaidConfirmationTimestamp(pick),
        returnStatementIssued: !!issuedRentalReturnStatement(pick),
        handoverReady,
        laterPickupBlocked: pickupBlocked,
        stockReviewPending:paidCheckoutStockReviewPending(pick),
        verification:{status:pick.idVerifyStatus ?? "required",source:pick.idVerificationSource??null,checks:effectivePick.diditProviderPendingRevision != null ? null : pick.verificationChecks ?? null,providerPending:effectivePick.diditProviderPendingRevision != null,approvalProven:bookingVerificationProvenance(effectivePick) !== null,expired:bookingVerificationExpired(pick),pickupIssue:["confirmed", "pending_verification"].includes(pick.status) && pick.idVerifyStatus === "verified" ? verificationExpired(pick) ? "expires" : verificationPickupIssue(pick) : null,lateApprovalBlocked:pick.verificationLateBlockedProviderStatus === "Approved" && !!pick.verificationLateBlockedAt,
          windowClosed: verificationNoticeBlocked(pick) || verificationWindowClosed(pick),
          reason:effectivePick.diditProviderPendingRevision != null ? null : renterVerificationNote(pick.verificationNote, pick.idVerifyStatus),
          retryAvailable:effectivePick.diditProviderPendingRevision == null && (pick.idVerifyStatus === "rejected"
            ? pick.verificationProvider === "didit" && !!pick.diditSessionId &&
              verificationCanStart(pick) && customerDiditRetryAvailable(pick.idVerifyStatus, pick.verificationNote)
            : verificationSessionCanOpen(pick)),
        },
        cancellation:cancellationState.cancellation,
        payment:{securityPolicyVersion:pick.securityPolicyVersion??null,savedCardLimit:pick.savedCardLimit??null,securityAmountOnBooking:pick.depositAmount,securityRefundAmountRecorded:pick.depositRefundAmount??null,securityRefundConfirmed:hasCashDepositPolicy(pick.securityPolicyVersion)?cashDepositSettlementConfirmed(pick):null,securityRetained:pick.depositKept??0,holdStatus:pick.depositHoldStatus??null,savedCardChargePaidPence:pick.savedCardChargePaidPence??0,savedCardChargeReservedPence:pick.savedCardChargeReservedPence??0,lateFee:pick.lateFeeAmount??0,lateFeeStatus:pick.lateFeeStatus??null},
        summary: lineItems.map((li: any) => displayListingTitle(li.title)).join(", "),
        dates: lineItemsComplete && start !== null && end !== null
          ? `${iso(start)} → ${iso(end)}`
          : "item dates not fully recorded",
        fulfilment: pick.fulfilment,
        returnCollectionEligible: gafferReturnCollectionEligible(effectivePick),
        delivery: pick.fulfilment === "delivery" ? {
          legs: pick.deliveryLegs === "one_way" ? "one_way" : pick.deliveryLegs === "round_trip" ? "round_trip" : null,
          recordedFee: typeof pick.deliveryFee === "number" && Number.isFinite(pick.deliveryFee) && pick.deliveryFee >= 0 ? pick.deliveryFee : null,
        } : { legs: pick.fulfilment === "pickup" ? "pickup" : null, recordedFee: null },
        status: gafferBookingStatus(effectivePick),
        pickupTime: pick.pickupTime ?? null,
        returnTime: pick.returnTime ?? null,
      };
    }
    const settings: any = await ctx.db.query("settings").first();
    const siteFacts = gafferSiteFacts(settings,pick,sourceAllowed,pickupBlocked);
    const creditRows=await gafferCreditRows(ctx,acct._id);
    const accountFacts=await gafferAccountFacts(ctx,acct,creditRows,rawMessages.some(message => message.sender === "renter" && /\bencore\b/i.test(message.text)));
    const accountRentals = await gafferAccountRentals(ctx,acct);
    return {
      catalogueWindow,
      ...accountFacts,
      checkoutUi:{accountCredit:"Header credit bar opens Account credit and receipts. Checkout shows the credit checkbox only when an available balance exists.",cancellationProtectionEnabled:isCancellationProtectionEnabled({cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true",assessmentSecurityEnabled:process.env.ASSESSMENT_SECURITY_POLICY_ENABLED==="true"}),cancellationProtection:"Free shield card at checkout opens the policy. If DB cancels before pickup, all accounts can receive a refund. Non-blocked accounts get private email choices after the one-hour decision: original-payment refund or 130% rental credit. Blocked accounts receive the refund only; the refundable deposit is returned separately. Opening a link does not execute a choice."},
      accountRentals,
      email: acct.email,
      gafferGeneration: thread?.gafferGeneration ?? 0,
      gafferReplyTo: thread?.gafferReplyTo ?? null,
      escalated: !!thread?.escalated,
      messages: msgs,
      latestRenterId:[...msgs].reverse().find(m=>m.sender==="renter")?._id??null,
      booking,
      replyEvidence: gafferCurrentEvidence(effectivePick, pick ? extensionRequestsForEvidence : null, pendingAddition, accountFacts, cancellationEvidence, accountRentals, listingFacts, siteFacts, deliveryQuote, scheduleRequests, swapStatus),
      pickupArea: TRAFALGAR_PICKUP_AREA,
      // An unpaid draft must never receive depot details or pickup confirmation.
      location: siteFacts.location,
      handoverPhone: siteFacts.handoverPhone,
      hours: siteFacts.hours,
      hoursVerified: siteFacts.hoursVerified,
      holidayHours: siteFacts.holidayHours,
      expectedHolidayHours: siteFacts.expectedHolidayHours,
    };
  },
});

export const _gafferVerificationAccess = internalQuery({
  args: { accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { accountId, bookingId }) => {
    const account = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null) return null;
    return await ownedBooking(ctx, account, bookingId);
  },
});

export const _postBot = internalMutation({
  args:{accountId:v.id("accounts"),bookingId:v.optional(v.id("bookings")),replyTo:v.optional(v.id("messages")),generation:v.optional(v.number()),text:v.string(),answerComplete:v.optional(v.boolean()),handoff:v.optional(v.boolean()),providerFailure:v.optional(v.boolean()),meta:v.optional(v.any()),replyEvidence:v.optional(v.string()),evidenceAttempt:v.optional(v.number()),unavailableActionText:v.optional(v.string()),offerReturnDownload:v.optional(v.boolean()),offerInvoiceDownload:v.optional(v.boolean())},
  handler:async(ctx,{accountId,bookingId,replyTo,generation,text,answerComplete,handoff,providerFailure,meta,replyEvidence,evidenceAttempt,unavailableActionText,offerReturnDownload,offerInvoiceDownload})=>{
    const t=await rentalThread(ctx,accountId,bookingId);
    if(t?.escalated || (generation ?? 0) !== (t?.gafferGeneration ?? 0) || (replyTo && t?.gafferReplyTo===replyTo))return false;
    let replyToRenter:any=null, previousBotAnswer=false;
    if(replyTo){
      const recent=await ctx.db.query("messages").withIndex("by_booking_account_at",q=>q.eq("bookingId",bookingId).eq("accountId",accountId)).order("desc").take(20);
      replyToRenter=recent.find(m=>m._id===replyTo&&m.sender==="renter")??null;
      if(recent.find(m=>m.sender==="renter")?._id!==replyTo)return false;
      const replyIndex=recent.findIndex(m=>m._id===replyTo);
      if (replyIndex < 0 || recent.slice(0, replyIndex).some(m => m.sender === "owner")) return false;
      previousBotAnswer=replyIndex>=0&&recent.slice(replyIndex+1).some(m=>m.sender==="bot");
    }
    const account = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null || account.emailVerificationRequired === true) return false;
    let booking: any = null;
    if (bookingId) {
      try { booking = await ownedBooking(ctx, account, bookingId); } catch { return false; }
    }
    const sourceAllowed = !booking || await rentalVerificationSourceAllowed(ctx,booking);
    const effectiveBooking = booking && !sourceAllowed ? {...booking,diditProviderPendingRevision:0} : booking;
    const handoverReady = renterHandoverDetailsReady(booking) && sourceAllowed;
    const pickupBlocked = handoverReady && laterPickupBlocked(await laterPickupProjection(ctx, booking));
    if (meta && typeof meta === "object" && (meta.extensionOffer || meta.renterAction) && (!booking || typeof replyEvidence !== "string")) {
      text = "I couldn’t safely check this rental’s current details. Please try again shortly; nothing has changed.";
      answerComplete = false;
      meta = undefined;
    }
    const deliveryQuoteStatus = replyEvidence === undefined ? undefined : await gafferDeliveryQuoteStatus(ctx,effectiveBooking,accountId);
    if (meta?.kind === "delivery_quote" && (!booking || typeof replyEvidence !== "string" || !deliveryQuoteStatus?.quoteId ||
        meta.quoteId !== deliveryQuoteStatus.quoteId)) {
      meta = undefined;
      text = "I can’t confirm the delivery quote is still available. Check with the team before paying.";
      answerComplete = false;
    }
    const pendingExtension = bookingId && replyEvidence !== undefined ? await gafferPendingExtension(ctx,bookingId,accountId) : null;
    const evidenceMessages = replyEvidence === undefined ? [] : await ctx.db.query("messages")
      .withIndex("by_booking_account_at", q => q.eq("bookingId", bookingId).eq("accountId", accountId)).order("desc").take(12);
    const includeEncore = evidenceMessages.some(message => message.sender === "renter" && /\bencore\b/i.test(message.text));
    const currentEvidence = deliveryQuoteStatus === undefined ? undefined : gafferCurrentEvidence(effectiveBooking, pendingExtension, await gafferPendingAddition(ctx,effectiveBooking,accountId), await gafferAccountFacts(ctx,account,await gafferCreditRows(ctx,accountId),includeEncore), effectiveBooking ? await gafferCancellationState(ctx,effectiveBooking,account) : null, await gafferAccountRentals(ctx,account), await gafferBookingListingFacts(ctx,effectiveBooking), gafferSiteFacts(await ctx.db.query("settings").first(),booking,sourceAllowed,pickupBlocked), deliveryQuoteStatus, await gafferScheduleRequests(ctx, effectiveBooking?._id, accountId), await gafferSwapStatus(ctx,effectiveBooking,accountId,sourceAllowed));
    if (replyEvidence !== undefined && replyEvidence !== currentEvidence) {
      if ((evidenceAttempt ?? 0) < 2 && replyTo && !handoff) {
        await ctx.scheduler.runAfter(0, internal.gaffer.gafferReply, { accountId, bookingId, messageId: replyTo, expectedGeneration: generation ?? 0, evidenceAttempt: (evidenceAttempt ?? 0) + 1 });
        await ctx.scheduler.runAfter(120_000, internal.chat._postBot, {
          accountId, bookingId, replyTo, generation,
          text: "Your rental details changed while I was checking. Please ask me again and I’ll check the latest status.",
        });
        return false;
      }
      text = handoff ? "I’ll connect you with the team here." : "Your rental details changed while I was checking. Please ask me again and I’ll check the latest status.";
      answerComplete = false;
      meta = undefined;
    }
    const botMeta=meta&&typeof meta==="object"?{...meta}:{};
    // History only carries a download hint minted against the owned booking.
    if (botMeta.kind === "gaffer_return_statement") {
      delete botMeta.kind;
      delete botMeta.issuedAt;
    }
    if (botMeta.kind === "gaffer_rental_invoice") {
      delete botMeta.kind;
      delete botMeta.bookingId;
      delete botMeta.invoiceAvailable;
    }
    const mayAttachRentalDocument = booking && replyToRenter && !handoff && typeof replyEvidence === "string" && replyEvidence === currentEvidence;
    if (offerReturnDownload && mayAttachRentalDocument) {
      const statement = issuedRentalReturnStatement(booking);
      if (statement) {
        botMeta.kind = "gaffer_return_statement";
        botMeta.issuedAt = statement.issuedAt;
      } else {
        text = "A return statement is no longer available for this rental. Open Invoices to check your current documents.";
      }
    } else if (offerInvoiceDownload && mayAttachRentalDocument && await originalRentalInvoiceAvailable(ctx, booking, false)) {
      botMeta.kind = "gaffer_rental_invoice";
      botMeta.bookingId = booking._id;
    }
    if (booking && botMeta.renterAction && botMeta.renterAction.kind !== "verification") {
      const action = normalizeRenterChatAction(botMeta.renterAction);
      if (!action || !renterRequestActionAvailable(await availableRentalRequestCards(ctx, booking), action)) {
        delete botMeta.renterAction;
        if (!handoff) {
          const unavailable = "This rental request is currently unavailable. You can message the team here for help.";
          text = unavailableActionText ? `${unavailableActionText}\n\n${unavailable}` : unavailable;
        }
        answerComplete = false;
      }
    }
    if (booking && ["available", "partial", "duration_required"].includes(botMeta.extensionOffer?.quoteStatus) &&
        !renterRequestActionAvailable(await availableRentalRequestCards(ctx, booking), { kind: "extension" })) {
      delete botMeta.extensionOffer;
      if (!handoff) text = "An extension is currently unavailable for this rental. You can message the team here for help.";
      answerComplete = false;
    }
    const explicitHuman=replyToRenter?explicitlyRequestsHuman(replyToRenter.text):false;
    const offerAfterHelp=!handoff&&!!replyToRenter&&!explicitHuman&&previousBotAnswer&&renterNeedsFurtherHelp(replyToRenter.text);
    const offerHuman=isGafferHumanHandoffOffer(text,explicitHuman)||offerAfterHelp;
    if(offerHuman)botMeta.offerHuman=true;
    else delete botMeta.offerHuman;
    const cleanedText=!explicitHuman&&containsGafferHumanHandoffOffer(text)?removeGafferHumanHandoffOffers(text):text;
    const mayDiscloseHandover = handoverReady && !pickupBlocked;
    const response=cleanedText||"I can keep helping here. What should I check next?";
    const responseWithOffer=offerAfterHelp?withHumanHelpOffer(response):response;
    let safeText=redactRenterHandoverText(responseWithOffer, booking, mayDiscloseHandover, "assistant");
    const redactMeta = (value: any): any => {
      if (typeof value === "string") return redactRenterHandoverText(value, booking, mayDiscloseHandover, "assistant");
      if (Array.isArray(value)) return value.map(redactMeta);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactMeta(child)]));
      return value;
    };
    let safeBotMeta = redactMeta(botMeta);
    // This reserved witness is minted here, never accepted from model or
    // caller metadata. It binds a schedule-bearing reply to the booking that
    // was checked in this transaction and is removed from renter projections.
    delete safeBotMeta.scheduleDisclosureV1;
    // The renter's own proposal is not the booked return. Exempt only this
    // fixed answer when the current request, its unique renter-authored form,
    // the latest question and the full reply evidence all agree. Never trust
    // a caller-supplied marker or a free-form model answer for this exception.
    const proposedTime = pendingExtension?.status === "pending" && !pendingExtension?.ambiguous ? pendingExtension.renterProposal?.time : null;
    const ownProposalQuestion = typeof replyToRenter?.text === "string" && /^(?:what|which)\s+(?:return\s+)?time\s+(?:did|have)\s+(?:i|we)\s+(?:propose|proposed|request|requested|ask(?:ed)?\s+for|choose|chosen|select(?:ed)?)(?:\s+for\s+(?:(?:my|our|the)\s+)?extension)?\s*[?.!]*$/i.test(replyToRenter.text.trim());
    const provenOwnProposal = typeof proposedTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(proposedTime) && ownProposalQuestion &&
      typeof replyEvidence === "string" && replyEvidence === currentEvidence &&
      safeText === `You requested ${proposedTime} for the extension. It is not confirmed or approved.` &&
      Object.keys(safeBotMeta).length === 0;
    if (!provenOwnProposal && gafferScheduleDependent(safeText, booking, safeBotMeta)) {
      if (booking && typeof replyEvidence === "string" && replyEvidence === currentEvidence) {
        safeBotMeta.scheduleDisclosureV1 = gafferScheduleDisclosureWitness(booking);
        if (!mayDiscloseHandover) {
          // A renter can see their selected times before approval, but a
          // free-form model answer must not imply that collection is approved.
          // Rebuild this part from the owned booking rather than trusting prose.
          const allLines = Array.isArray(booking.lineItems)
            ? bookingStockLines(booking)
            : bookingStockLines({ ...booking, lineItems: [{ start: booking.start, end: booking.end }] });
          const lines = allLines.slice(0, 6);
          const date = (value: unknown) => typeof value === "number" && Number.isFinite(value) && Number.isFinite(new Date(value).getTime())
            ? new Date(value).toISOString().slice(0, 10) : "date to be checked";
          const clock = (value: unknown) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "time to be checked";
          safeText = lines.length
            ? `Your selected rental times (London time):\n${lines.map((line, index) => `• Item ${index + 1}: start ${date(line.start)} at ${clock(line.pickupTime)}, return ${date(line.end)} at ${clock(line.returnTime)}.`).join("\n")}\n\nThese are your selected times, not confirmation that the rental can proceed. Check your rental status for any remaining steps.${allLines.length > lines.length ? " Open the rental to see all items." : ""}`
            : "Check your rental for your selected dates and times. This is not confirmation that the rental can proceed.";
          safeBotMeta = { scheduleDisclosureV1: gafferScheduleDisclosureWitness(booking) };
          answerComplete = false;
        }
      } else {
        safeText = "I can’t safely confirm the current handover schedule here. Check this rental or message the team.";
        safeBotMeta = {};
        answerComplete = false;
      }
    }
    const resolved=answerComplete===true&&!!cleanedText&&!offerAfterHelp;
    const botMessageId=await postRentalMessage(ctx,{accountId,bookingId,sender:"bot",text:safeText,...(Object.keys(safeBotMeta).length?{meta:safeBotMeta}:{})});
    await queueChatReplyNudge(ctx,{accountId,bookingId,messageId:botMessageId});
    const updated=await rentalThread(ctx,accountId,bookingId);
    const firstProviderFailure=updated?.gafferProviderFailureFirstMessageId;
    const providerFailureAlerted=updated?.gafferProviderFailureAlerted;
    if(updated && replyTo)await ctx.db.patch(updated._id,{
      gafferReplyTo:replyTo,
      ...(!providerFailure && updated.firstRenterMessageId && !activeChatNotificationPrompt(updated) ? { notificationPromptMessageId: botMessageId } : {}),
      ...(providerFailure && !handoff ? {gafferProviderFailureFirstMessageId:updated.gafferProviderFailureFirstMessageId??botMessageId,gafferProviderFailureAlerted:!!updated.gafferProviderFailureFirstMessageId||updated.gafferProviderFailureAlerted} : {gafferProviderFailureFirstMessageId:undefined,gafferProviderFailureAlerted:undefined}),
    });
    if(updated && replyTo && (!providerFailure || handoff) && firstProviderFailure) await acknowledgeOwnerNotificationPage(ctx,{accountId,bookingId,through:Date.now(),kind:"gaffer_provider_failure"});
    if(updated && replyTo && providerFailure && !handoff && firstProviderFailure && !providerFailureAlerted) await queueOwnerNotification(ctx,{eventKey:`gaffer-provider-failure:${firstProviderFailure}`,kind:"gaffer_provider_failure",accountId,bookingId,title:"Gaffer needs a hand",body:"Gaffer could not answer after two attempts. Open the chat to help."});
    if(handoff && updated){
      const now=Date.now();
      await ctx.db.patch(updated._id,{escalated:true,escalatedAt:now,lastHumanActivityAt:undefined,tgMessageId:undefined,gafferGeneration:(updated.gafferGeneration??0)+1,updatedAt:Math.max(now,updated.updatedAt+1)});
      await scheduleGafferAutoResume(ctx,accountId,bookingId);
      await queueOwnerNotification(ctx,{eventKey:`human-handoff:${botMessageId}`,kind:"human_request",accountId,bookingId,title:"Renter needs your team",body:"Gaffer passed a conversation to the team. Open the chat to help."});
    } else if(resolved && replyTo && updated){
      await scheduleGafferInquiry(ctx,accountId,bookingId,replyTo,botMessageId,updated.gafferGeneration??0);
    }
    return true;
  },
});

export const delayedGafferInquiry = internalMutation({
  args:{id:v.id("gaffer_alert_jobs")},
  handler:async(ctx,{id})=>{
    const job=await ctx.db.get(id);if(!job||job.state!=="pending")return {notified:false};
    if(!await gafferAlertContextValid(ctx,job)){await ctx.db.patch(id,{state:"skipped",checkAt:undefined,completedAt:Date.now()});return {notified:false};}
    const remaining=job.dueAt-Date.now();
    if(remaining>0){const scheduledId=await ctx.scheduler.runAfter(remaining,internal.chat.delayedGafferInquiry,{id});await ctx.db.patch(id,{scheduledId,checkAt:job.dueAt+60000});return {notified:false,rescheduled:true};}
    const renter=await ctx.db.get(job.renterMessageId);
    await queueOwnerNotification(ctx,{eventKey:`gaffer-handled:${job.botMessageId}`,kind:"gaffer_handled",accountId:job.accountId,bookingId:job.bookingId,title:"Gaffer replied to an enquiry",body:resolvedInquiryAlertBody(renter?.text)});
    await ctx.db.patch(id,{state:"notified",checkAt:undefined,completedAt:Date.now()});
    return {notified:true};
  },
});

export const recoverGafferAlerts = internalMutation({args:{},handler:async ctx=>{
  const now = Date.now();
  const jobs = await ctx.db.query("gaffer_alert_jobs").withIndex("by_state_check", q =>
    q.eq("state", "pending").gte("checkAt", 0).lte("checkAt", now)).take(20);
  for (const job of jobs) {
    // Reserve each row beyond the next sweep so an exceptional job cannot dominate a full batch.
    const recoveryAt = now + 10 * 60_000;
    await ctx.db.patch(job._id, { checkAt: recoveryAt });
    await ctx.scheduler.runAfter(0, internal.chat.recoverGafferAlertJob, { id: job._id, recoveryAt });
  }
}});

export const recoverGafferAlertJob = internalMutation({
  args: { id: v.id("gaffer_alert_jobs"), recoveryAt: v.number() },
  handler: async (ctx, { id, recoveryAt }) => {
    const job = await ctx.db.get(id);
    if (!job || job.state !== "pending" || job.checkAt !== recoveryAt) return;
    const now = Date.now();
    if (!await gafferAlertContextValid(ctx, job)) {
      await ctx.db.patch(id, { state: "skipped", checkAt: undefined, completedAt: now });
      return;
    }

    const scheduled = job.scheduledId ? await ctx.db.system.get(job.scheduledId) : null;
    if (scheduled?.state.kind === "pending" || scheduled?.state.kind === "inProgress") {
      await ctx.db.patch(id, { checkAt: now + 5 * 60_000 });
      return;
    }
    if (job.attempts >= 3) {
      await ctx.db.patch(id, { state: "review", checkAt: undefined });
      await queueOwnerNotification(ctx, {
        eventKey: `gaffer-alert-failure:${id}`, kind: "gaffer_alert_failure",
        accountId: job.accountId, bookingId: job.bookingId,
        title: "Gaffer notification needs review",
        body: "An answered enquiry could not generate its team notification. Open the conversation to review it.",
      });
      return;
    }

    const scheduledId = await ctx.scheduler.runAfter(0, internal.chat.delayedGafferInquiry, { id });
    await ctx.db.patch(id, { scheduledId, attempts: job.attempts + 1, checkAt: now + 60_000 });
  },
});

export const purgeGafferAlerts = internalMutation({args:{},handler:async ctx=>{
  const cutoff=Date.now()-30*86400000;
  for(const state of ["notified","skipped"] as const){
    const jobs=await ctx.db.query("gaffer_alert_jobs").withIndex("by_state_completed",q=>q.eq("state",state).gte("completedAt",0).lte("completedAt",cutoff)).take(100);
    for(const job of jobs)await ctx.db.delete(job._id);
  }
}});

export const _setEscalated = internalMutation({
  args: { accountId: v.id("accounts"), bookingId:v.optional(v.id("bookings")), escalated: v.boolean(), tgMessageId: v.optional(v.number()), tgChatId: v.optional(v.string()), expectedGeneration: v.optional(v.number()) },
  handler: async (ctx, { accountId, bookingId, escalated, tgMessageId, tgChatId, expectedGeneration }) => {
    const t = await rentalThread(ctx,accountId,bookingId);
    if(expectedGeneration !== undefined && expectedGeneration !== (t?.gafferGeneration ?? 0)) return false;
    const wasEscalated = !!t?.escalated;
    if (t && wasEscalated && escalated) {
      if (tgMessageId !== undefined && (t.tgMessageId !== tgMessageId || t.tgChatId !== tgChatId)) await ctx.db.patch(t._id, { tgMessageId, tgChatId });
      return true;
    }
    const now=Date.now();
    if (t) await ctx.db.patch(t._id, { ...clearedGafferProviderFailure(t), escalated, escalatedAt:escalated?now:undefined,lastHumanActivityAt:undefined, gafferGeneration: (t.gafferGeneration ?? 0) + 1, tgMessageId: escalated ? tgMessageId : undefined, updatedAt: Math.max(now, (t.updatedAt ?? 0) + 1) });
    else await ctx.db.insert("chat_threads", { accountId, bookingId, escalated, ...(escalated?{escalatedAt:now}:{}), gafferGeneration: 1, tgMessageId, updatedAt: now });
    if (escalated) await scheduleGafferAutoResume(ctx, accountId, bookingId);
    if (escalated && !wasEscalated) await queueOwnerNotification(ctx, {
      eventKey: `human-handoff:${accountId}:${bookingId ?? "general"}:${Date.now()}`, kind: "human_request", accountId, bookingId,
      title: "Gaffer needs your help", body: bookingId ? "A rental conversation has been passed to your team." : "A general conversation has been passed to your team.",
    });
  },
});

/** Customer presses "Talk to a human" → escalate + alert the team on Telegram. */
export const requestHuman = mutation({
  args: { token: v.string(), bookingId:v.optional(v.id("bookings")), offerMessageId:v.id("messages") },
  handler: async (ctx, { token, bookingId, offerMessageId }) => {
    const a: any = await acctByToken(ctx, token);
    if (!a) throw new Error("unauthorized");
    if(bookingId)await ownedBooking(ctx,a,bookingId);
    const t = await rentalThread(ctx,a._id,bookingId);
    if (t?.escalated) return { ok: true };
    const offer=await ctx.db.get(offerMessageId);
    const currentOffer=await latestHandoffConversationMessage(ctx,a._id,bookingId);
    if(!offer||offer._id!==currentOffer?._id||offer.accountId!==a._id||offer.bookingId!==bookingId||offer.sender!=="bot"||offer.meta?.offerHuman!==true)throw new Error("Gaffer must offer a team handoff before it can be requested.");
    const now=Date.now();
    if (t) await ctx.db.patch(t._id, { escalated: true, escalatedAt:now,lastHumanActivityAt:undefined, tgMessageId: undefined, gafferGeneration: (t.gafferGeneration ?? 0) + 1, updatedAt: Math.max(now,t.updatedAt+1) });
    else await ctx.db.insert("chat_threads", { accountId: a._id, bookingId, escalated: true, escalatedAt:now, gafferGeneration: 1, updatedAt: now });
    await scheduleGafferAutoResume(ctx,a._id,bookingId);
    const messageId = await postRentalMessage(ctx,{accountId:a._id,bookingId,sender:"system",text:"Your request for the team is recorded. Your conversation stays here."});
    await queueOwnerNotification(ctx, { eventKey: `human-request:${messageId}`, kind: "human_request", accountId: a._id, bookingId,
      title: "Renter requested a human", body: `A renter is waiting for your team in the ${bookingId ? "rental" : "support"} inbox.` });
    return { ok: true };
  },
});

export const resumeGaffer = mutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { token, bookingId }) => {
    const account: any = await acctByToken(ctx, token);
    if (!account || account.blockedAt != null) throw Error("Sign in to return to Gaffer.");
    if (bookingId) await ownedBooking(ctx, account, bookingId);
    const thread = await rentalThread(ctx, account._id, bookingId);
    if (!thread?.escalated) return { ok: true };
    const generation = (thread.gafferGeneration ?? 0) + 1;
    await ctx.db.patch(thread._id, { ...clearedGafferProviderFailure(thread), escalated: false, escalatedAt:undefined,lastHumanActivityAt:undefined,tgMessageId:undefined, gafferGeneration: generation, updatedAt: Math.max(Date.now(),thread.updatedAt+1) });
    const id = await postRentalMessage(ctx, { accountId: account._id, bookingId, sender: "system", text: "Gaffer is available again. Your conversation and team request history are kept here.",
      meta: { kind: "gaffer_resumed", generation } });
    await queueOwnerNotification(ctx, { eventKey: `gaffer-resumed:${id}`, kind: "gaffer_resumed", accountId: account._id, bookingId,
      title: "Renter returned to Gaffer", body: "The renter resumed AI help in their existing conversation." });
    return { ok: true };
  },
});

export const autoResumeGaffer = internalMutation({
  args: {
    accountId: v.id("accounts"),
    bookingId: v.optional(v.id("bookings")),
    expectedUpdatedAt: v.number(),
    expectedActivityAt: v.optional(v.number()),
    expectedGeneration: v.number(),
  },
  handler: async (ctx, args) => {
    const thread = await rentalThread(ctx, args.accountId, args.bookingId);
    const expectedActivityAt=args.expectedActivityAt??args.expectedUpdatedAt;
    const currentActivityAt=thread?.lastHumanActivityAt??thread?.escalatedAt??expectedActivityAt;
    if (!thread?.escalated || currentActivityAt !== expectedActivityAt ||
        (thread.gafferGeneration ?? 0) !== args.expectedGeneration) return { resumed: false };
    if (!await gafferHandoffOwnerValid(ctx, thread)) {
      const account = await ctx.db.get(args.accountId);
      await quarantineGafferResume(ctx, thread, false, account?.blockedAt != null);
      return { resumed: false };
    }
    const remaining = expectedActivityAt + GAFFER_AUTO_RESUME_MS - Date.now();
    if (remaining > 0) {
      await ctx.scheduler.runAfter(remaining, internal.chat.autoResumeGaffer, args);
      return { resumed: false, rescheduled: true };
    }
    await ctx.db.patch(thread._id, resumeGafferAfterIdle(thread));
    const latestForSender = async (sender: "renter" | "owner" | "bot") => (await ctx.db.query("messages")
      .withIndex("by_booking_account_sender_at", q => q.eq("bookingId", args.bookingId).eq("accountId", args.accountId).eq("sender", sender))
      .order("desc").take(1))[0];
    const [renter, owner, bot] = await Promise.all([latestForSender("renter"), latestForSender("owner"), latestForSender("bot")]);
    const after = (message: typeof renter, reference: NonNullable<typeof renter>) => !!message &&
      (message.at > reference.at || message.at === reference.at && message._creationTime >= reference._creationTime);
    if (renter && renter.at >= expectedActivityAt && renter._id !== thread.gafferReplyTo &&
        !after(owner, renter) && !after(bot, renter) &&
        !explicitlyRequestsHuman(renter.text) && !requiresUrgentHumanReview(renter.text, !!args.bookingId)) {
      await scheduleGafferReply(ctx, args.accountId, args.bookingId, renter._id, (thread.gafferGeneration ?? 0) + 1, renter.text);
    }
    return { resumed: true };
  },
});

export const recoverGafferAutoResume = internalMutation({ args: {}, handler: async ctx => {
  const now = Date.now();
  const legacy = await ctx.db.query("chat_threads").withIndex("by_escalated_resume_recovery", q =>
    q.eq("escalated", true).eq("gafferResumeRecoveryAt", undefined)).take(20);
  const due = await ctx.db.query("chat_threads").withIndex("by_escalated_resume_recovery", q =>
    q.eq("escalated", true).gte("gafferResumeRecoveryAt", 0).lte("gafferResumeRecoveryAt", now)).take(20);
  for (const thread of [...legacy, ...due]) {
    const attempt = (thread.gafferResumeRecoveryAttempts ?? 0) + 1;
    if (attempt > 3) {
      const ownerValid = await gafferHandoffOwnerValid(ctx, thread).catch(() => false);
      await quarantineGafferResume(ctx, thread, ownerValid);
      continue;
    }
    const recoveryAt = now + 5 * 60_000;
    await ctx.db.patch(thread._id, {
      ...(thread.escalatedAt == null && thread.lastHumanActivityAt == null && Number.isSafeInteger(thread.updatedAt) ? { escalatedAt: thread.updatedAt } : {}),
      gafferResumeRecoveryAt: recoveryAt, gafferResumeRecoveryAttempts: attempt,
    });
    await ctx.scheduler.runAfter(0, internal.chat.recoverGafferAutoResumeThread, {
      threadId: thread._id, expectedGeneration: thread.gafferGeneration ?? 0, attempt, recoveryAt,
    });
  }
}});

export const recoverGafferAutoResumeThread = internalMutation({ args: {
  threadId: v.id("chat_threads"), expectedGeneration: v.number(), attempt: v.number(), recoveryAt: v.number(),
}, handler: async (ctx, args) => {
  const thread = await ctx.db.get(args.threadId);
  if (!thread?.escalated || (thread.gafferGeneration ?? 0) !== args.expectedGeneration ||
      thread.gafferResumeRecoveryAttempts !== args.attempt || thread.gafferResumeRecoveryAt !== args.recoveryAt) return;
  const anchor = thread.lastHumanActivityAt ?? thread.escalatedAt ?? thread.updatedAt;
  const ownerValid = await gafferHandoffOwnerValid(ctx, thread);
  if (!Number.isSafeInteger(anchor) || !ownerValid || args.attempt > 3) {
    const account = !ownerValid && args.attempt <= 3 ? await ctx.db.get(thread.accountId) : null;
    await quarantineGafferResume(ctx, thread, ownerValid, account?.blockedAt != null);
    return;
  }
  const dueAt = anchor + GAFFER_AUTO_RESUME_MS;
  if (!Number.isSafeInteger(dueAt)) { await quarantineGafferResume(ctx, thread, true); return; }
  await ctx.db.patch(thread._id, {
    ...(thread.escalatedAt == null && thread.lastHumanActivityAt == null ? { escalatedAt: anchor } : {}),
    gafferResumeRecoveryAt: Math.max(args.recoveryAt + 1, Date.now() + 5 * 60_000, dueAt + 60_000),
  });
  await ctx.scheduler.runAfter(Math.max(0, dueAt - Date.now()), internal.chat.autoResumeGaffer, {
    accountId: thread.accountId, bookingId: thread.bookingId,
    expectedUpdatedAt: anchor, expectedActivityAt: anchor, expectedGeneration: thread.gafferGeneration ?? 0,
  });
}});

/** Telegram alert to the team; stores the message id so an admin REPLY routes back to the thread. */
export const _escalationAlert = internalAction({
  args: { accountId: v.id("accounts"), bookingId:v.optional(v.id("bookings")) },
  handler: async (ctx, { accountId, bookingId }) => {
    // The manager queue owns channel preferences when the bridge is configured.
    if(process.env.RMV2_WEBHOOK_URL && process.env.RMV2_WEBHOOK_SECRET) return;
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (!token || !chat) return;
    const cx: any = await ctx.runQuery(internal.chat._gafferContext, { accountId, focusBookingId:bookingId });
    if (!cx || !cx.escalated) return;
    const last = cx.messages.slice(-5).map((m: any) => `${m.sender === "renter" ? "👤" : m.sender === "bot" ? "🤖" : "•"} ${m.text}`).join("\n");
    const esc=(text:string)=>text.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
    const origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
    const link=`${origin}/admin${bookingId?`?rental=${bookingId}`:""}#messages`;
    const text = `🙋 <b>Human requested — rental chat</b>\n${esc(cx.email)}\n${esc(cx.booking ? `${cx.booking.summary} · ${cx.booking.stage}` : "General conversation")}\n\n${esc(last)}\n\n<a href="${link}">Open conversation</a>\n<i>Reply to this message to answer the customer. Send "/gaffer" to hand back to the AI.</i>`;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML" }),
      });
      const j = await res.json();
      const mid = j?.result?.message_id;
      if (mid) await ctx.runMutation(internal.chat._setEscalated, { accountId, bookingId, escalated: true, expectedGeneration: cx.gafferGeneration, tgMessageId: mid, tgChatId: chat });
    } catch {
      /* best-effort */
    }
  },
});

/** Admin REPLIED to an escalation Telegram message → route their text into the renter's thread. */
export const _adminReply = internalMutation({
  args: { tgMessageId: v.number(), text: v.string(), telegramUpdateId: v.optional(v.number()), telegramBotId: v.optional(v.string()), tgChatId: v.optional(v.string()) },
  handler: async (ctx, { tgMessageId, text, telegramUpdateId, telegramBotId, tgChatId }) => {
    if (telegramUpdateId !== undefined) {
      if (!Number.isSafeInteger(telegramUpdateId) || telegramUpdateId < 0 || !telegramBotId || !/^\d+$/.test(telegramBotId) || !tgChatId || !/^-?\d+$/.test(tgChatId)) throw Error("Invalid Telegram update.");
      const existing = await ctx.db.query("telegram_reply_receipts").withIndex("by_bot_update", q => q.eq("botId", telegramBotId).eq("updateId", telegramUpdateId)).first();
      if (existing) return { ok: true, duplicate: true };
    }
    const t = tgChatId === undefined ? await ctx.db.query("chat_threads").withIndex("by_tgMessageId", q => q.eq("tgMessageId", tgMessageId)).first() : await ctx.db.query("chat_threads").withIndex("by_tg_chat_message", q => q.eq("tgChatId", tgChatId).eq("tgMessageId", tgMessageId)).first();
    if (!t) return { ok: false };
    if (!await gafferHandoffOwnerValid(ctx, t)) {
      await ctx.db.patch(t._id, { tgMessageId: undefined });
      return { ok: false, stale: true };
    }
    if (telegramUpdateId !== undefined && telegramBotId) await ctx.db.insert("telegram_reply_receipts", { botId: telegramBotId, updateId: telegramUpdateId, recordedAt: Date.now() });
    if (text.trim().toLowerCase() === "/gaffer") {
      if (!t.escalated) {
        await ctx.db.patch(t._id, { tgMessageId: undefined });
        return { ok: true, duplicate: true };
      }
      await ctx.db.patch(t._id, {
        ...clearedGafferProviderFailure(t),
        escalated: false,
        escalatedAt: undefined,
        lastHumanActivityAt: undefined,
        tgMessageId: undefined,
        gafferGeneration: (t.gafferGeneration ?? 0) + 1,
        updatedAt: Math.max(Date.now(), (t.updatedAt ?? 0) + 1),
      });
      await postRentalMessage(ctx,{accountId:t.accountId,bookingId:t.bookingId,sender:"system",text:"Gaffer is back to help with this rental."});
      return { ok: true };
    }
    if (!t.escalated) {
      await ctx.db.patch(t._id, { tgMessageId: undefined });
      return { ok: false, stale: true };
    }
    await ctx.db.patch(t._id, {
      escalated: true,
      gafferGeneration: (t.gafferGeneration ?? 0) + 1,
      updatedAt: Math.max(Date.now(), (t.updatedAt ?? 0) + 1),
    });
    await postRentalMessage(ctx,{accountId:t.accountId,bookingId:t.bookingId,sender:"owner",text});
    return { ok: true };
  },
});

/** Stage and receipt are checked in the same transaction as the message. */
export const postBookingMessages = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.cancellationDecision || b.returnDecision || b.returnedAt || !renterHandoverDetailsReady(b) ||
        !await rentalVerificationSourceAllowed(ctx,b) || b.chatConfirmationMessageId) return;
    const account = await accountForRental(ctx,b);
    if (!account) return;
    const lineItems = Array.isArray(b.lineItems) ? b.lineItems : [];
    if (!lineItems.length || lineItems.some((line: any) => !Number.isSafeInteger(line?.start) || !Number.isSafeInteger(line?.end) || line.start >= line.end)) return;
    const confirmationItems = await Promise.all(lineItems.slice(0, 4).map(async (line: any) => {
      const listing = line.listingId ? await ctx.db.get(line.listingId) : null;
      const imageSources = listingImages(listing).slice(0, 3);
      return { title: typeof line.title === "string" ? line.title : "Rental item", qty: Number.isSafeInteger(line.qty) && line.qty > 0 && line.qty <= 100 ? line.qty : null, heroImage: imageSources[0] ?? null, imageSources };
    }));
    const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
    const start = Math.min(...lineItems.map((line: any) => line.start));
    const end = Math.max(...lineItems.map((line: any) => line.end));
    const contact = `For help, call Leo on ${LEO_SUPPORT_PHONE}.`;
    const collection = b.fulfilment === "pickup"
      ? `Collection: ${day(start)}${b.pickupTime ? ` at ${b.pickupTime} (London time)` : "; time to be confirmed"}. Location: ${TRAFALGAR_PICKUP_ADDRESS}. ${TRAFALGAR_PICKUP_INSTRUCTIONS}`
      : b.deliveryLegs === "one_way"
        ? `Delivery: ${day(start)}${b.pickupTime ? ` at ${b.pickupTime} (London time)` : "; time to be confirmed"}, to the address on your booking. Return: ${day(end)}${b.returnTime ? ` at ${b.returnTime} (London time)` : "; time to be confirmed"} at ${TRAFALGAR_PICKUP_ADDRESS}. ${TRAFALGAR_PICKUP_INSTRUCTIONS}`
        : b.deliveryLegs === "round_trip"
          ? `Delivery: ${day(start)}${b.pickupTime ? ` at ${b.pickupTime} (London time)` : "; time to be confirmed"}, to the address on your booking. Courier collection: ${day(end)}${b.returnTime ? ` at ${b.returnTime} (London time)` : "; time to be confirmed"} at that same address.`
          : `Delivery: ${day(start)}${b.pickupTime ? ` at ${b.pickupTime} (London time)` : "; time to be confirmed"}, to the address on your booking. Return arrangements will be confirmed in this conversation.`;
    const id = await postRentalMessage(ctx, { accountId: account._id, bookingId, sender: "system",
      text: `${b.status === "active" ? "Your rental is on hire." : "Your rental is confirmed."}\n${collection}${b.fulfilment === "pickup" ? ` Return: ${day(end)}${b.returnTime ? ` at ${b.returnTime} (London time)` : "; time to be confirmed"} at the same meeting point.` : ""}\n${contact}\nYour kit and any updates are in this conversation.`,
      meta: { kind: "booking_confirmation", bookingId, stage: b.status, fulfilment: b.fulfilment, ...(b.deliveryLegs ? { deliveryLegs: b.deliveryLegs } : {}), scheduleFingerprint: handoverScheduleFingerprint(b), items: confirmationItems, itemCount: lineItems.length } });
    await ctx.db.patch(bookingId, { chatConfirmationMessageId: id });
  },
});

// ── bot API (for the renter-facing bot; auth via BOT_TOKEN) ──────────
export const botFeed = query({
  args: { botToken: v.string() },
  handler: async (ctx, { botToken }) => {
    if (!botOk(botToken)) return { authorized: false as const, items: [] };
    const unread = await ctx.db
      .query("messages")
      .withIndex("by_unread", (q) => q.eq("sender", "renter").eq("readByOwner", false))
      .collect();
    const out: any[] = [];
    for (const m of unread.sort((a, b) => a.at - b.at)) {
      const acct: any = await ctx.db.get(m.accountId);
      const thread=await rentalThread(ctx,m.accountId,m.bookingId);
      if((thread?.ownerReadAt??0)>=m.at)continue;
      const booking=m.bookingId&&acct?await ownedBooking(ctx,acct,m.bookingId).catch(()=>null):null;
      out.push({
        messageId: m._id,
        accountId: m.accountId,
        bookingId:m.bookingId??null,
        email: acct?.email,
        name: acct?.name ?? null,
        text: emailSafeMessage(m).text,
        at: m.at,
        booking: booking
          ? {
              status: booking.status,
              items: booking.lineItems.map((li: any) => li.title),
              start: Math.min(...booking.lineItems.map((li: any) => li.start)),
              end: Math.max(...booking.lineItems.map((li: any) => li.end)),
              fulfilment: booking.fulfilment,
            }
          : null,
      });
    }
    return { authorized: true as const, items: out };
  },
});

export const botSend = mutation({
  args: { botToken: v.string(), accountId: v.id("accounts"), text: v.string() },
  handler: async (ctx, { botToken, accountId, text }) => {
    if (!botOk(botToken)) throw new Error("unauthorized");
    await postRentalMessage(ctx, {
      accountId,
      sender: "bot",
      text: text.trim(),
    });
    return { ok: true };
  },
});

export const botMarkRead = mutation({
  args: { botToken: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, { botToken, accountId }) => {
    if (!botOk(botToken)) throw new Error("unauthorized");
    const msgs = await ctx.db
      .query("messages")
      .withIndex("by_account", (q) => q.eq("accountId", accountId))
      .collect();
    for (const m of msgs)
      if (m.sender === "renter" && !m.readByOwner) await ctx.db.patch(m._id, { readByOwner: true });
  },
});

export { ADDON_CUTOFF_MS };

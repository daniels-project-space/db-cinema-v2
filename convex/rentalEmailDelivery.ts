import { encoreGate } from "./lib/loyalty";
import { customerReviewGate, reviewFollowUpDueAt, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { reviewContext } from "./lib/reviewContext";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { canUseGmailTransactional } from "./gmailConnection";
import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { queueOwnerNotification } from "./lib/adminPush";
import { accountForRental, hasVerifiedRentalEmail, paidVerificationRecipient, rentalAccountMayReceiveHandoverEmail } from "./lib/rentalAccount";
import { confirmedPriceAdjustmentInvoice } from "./priceAdjustmentInvoice";
import { renterRentalActionReady, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { hasBookingManualApproval, hasValidPaidCheckoutTimestamp, hasValidPaidConfirmationTimestamp } from "../shared/renterRentalActionGate";
import { bookingVerificationExpired, hasCurrentDiditRestartIntent, hasVerificationDocumentConcern, paidVerificationNoticeOpen, verificationBookingOpen, verificationNoticeBlocked, verificationUploadNoticeClosed } from "../shared/verificationProgress";
import { verificationCoversPickups, verificationValidUntil } from "../shared/verificationPickupValidity";
import { diditRenterRetryPending } from "../shared/diditRenterRetryPending";
import { queueRentalEmail, timeChangeScheduleCurrent, verificationConfirmationSchedule, verificationConfirmationScheduleChanged } from "./lib/rentalEmailQueue";
import { findReviewInvitationMessage, reconcileReviewInvitationEmail, reconcileReviewInvitationMessage, reviewInvitationEmailRows } from "./lib/reviewInvitationState";
import { rentalReminderDates } from "../shared/rentalReminderDates";
import { reminderLines, reminderSchedule } from "../shared/rentalEmailReminder";
import { mergeEmailRecipientDeliveryStatuses, type ResendDeliveryStatus } from "../shared/emailDeliveryStatus";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";
const LEASE_MS=10*60_000, MAX_ATTEMPTS=8;
const failedRentalEmailStatuses = ["bounced", "suppressed", "failed", "complained"] as const;
function isFailedRentalEmailStatus(status: string): status is typeof failedRentalEmailStatuses[number] {
 return failedRentalEmailStatuses.some(failure=>failure===status);
}
const rentalEmailLabels = {
  payment: "Payment confirmation",
  paid_verification: "Verification link",
  verification_reminder: "Verification reminder",
  receipt: "Rental receipt",
  verification: "Verification update",
  cancellation: "Cancellation confirmation",
  review: "Review invitation",
  cancellation_choice: "Cancellation options",
  time_change: "Rental time update",
  refund_invoice: "Refund invoice",
  price_adjustment_invoice: "Price adjustment invoice",
  pickup_reminder: "Pickup reminder",
  return_reminder: "Return reminder",
} satisfies Record<Doc<"rental_email_deliveries">["kind"],string>;

function manualConfirmationCurrent(booking:any) {
  return hasBookingManualApproval(booking) &&
    ["confirmed","active"].includes(booking.status) &&
    booking.checkoutSubstitutionStockPending !== true &&
    hasValidPaidCheckoutTimestamp(booking) && hasValidPaidConfirmationTimestamp(booking) &&
    booking.noHandoverClosureFence == null && booking.verificationLateApprovalBlocked !== true &&
    !(booking.verificationLateBlockedProviderStatus === "Approved" && booking.verificationLateBlockedAt != null) &&
    booking.checkoutLocalStockStatus !== "capacity_conflict" && booking.checkoutLocalStockStatus !== "unknown";
}

async function reminderReceipts(ctx:QueryCtx|MutationCtx,bookingId:Id<"bookings">) {
  const rows=await ctx.db.query("rental_handover_receipts").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(501);
  if(rows.length>500)throw Error("Handover history needs review.");
  return rows;
}

export const reminderEmailLines=internalQuery({args:{bookingId:v.id("bookings"),kind:v.union(v.literal("pickup_reminder"),v.literal("return_reminder")),reminderDay:v.optional(v.string())},handler:async(ctx,{bookingId,kind,reminderDay})=>{
  const booking=await ctx.db.get(bookingId);if(!booking)return null;
  const receipts=await reminderReceipts(ctx,bookingId);
  return {lines:reminderLines(booking,kind,reminderDay,receipts),schedule:reminderSchedule(booking,kind,reminderDay,receipts),pickupTime:booking.pickupTime,returnTime:booking.returnTime,fulfilment:booking.fulfilment,deliveryLegs:booking.deliveryLegs};
}});

export function reminderDue(booking:any,kind:"pickup_reminder"|"return_reminder",now=Date.now(),reminderDay?:string) {
  if(!booking || booking.cancellationDecision || booking.returnDecision || booking.returnedAt || !Array.isArray(booking.lineItems) || !booking.lineItems.length) return false;
  const start=Math.min(...booking.lineItems.map((line:any)=>line.start));
  const end=Math.max(...booking.lineItems.map((line:any)=>line.end));
  const date=(value:number)=>new Date(value).toISOString().slice(0,10);
  const pickupDay=reminderDay??date(start);
  const scoped=kind==="pickup_reminder"?{...booking,lineItems:booking.lineItems.filter((line:any)=>Number.isSafeInteger(line.start)&&date(line.start)===pickupDay)}:booking;
  if(!scoped.lineItems.length || !renterRentalActionReady(scoped))return false;
  if(kind==="pickup_reminder" && ((verificationValidUntil(scoped)??0)<=now || !verificationCoversPickups(scoped))) return false;
  const {today,tomorrow}=rentalReminderDates(now);
  if(kind==="pickup_reminder") return reminderDay ? reminderDay===tomorrow && reminderLines(booking,kind,reminderDay).length>0 : !booking.remindedPickup && date(start)===tomorrow;
  return booking.status==="active" && Number.isSafeInteger(booking.pickedUpAt) && booking.pickedUpAt>0 && booking.pickedUpAt<=now && !booking.returnedAt && !booking.returnDecision && !booking.cancellationDecision && (reminderDay ? reminderDay===today && reminderLines(booking,kind,reminderDay).length>0 : !booking.remindedReturn && date(end)===today);
}

function reminderVerificationScope(booking:any,kind:"pickup_reminder"|"return_reminder",reminderDay?:string){
  if(kind!=="pickup_reminder" || !reminderDay || !Array.isArray(booking?.lineItems) || !booking.lineItems.length)return booking;
  const pickupDay=reminderDay;
  return {...booking,lineItems:booking.lineItems.filter((line:any)=>Number.isSafeInteger(line.start)&&new Date(line.start).toISOString().slice(0,10)===pickupDay)};
}

export async function rentalReminderEmailScheduleCurrent(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings">, row: Doc<"rental_email_deliveries">, now = Date.now()) {
  if (row.kind !== "pickup_reminder" && row.kind !== "return_reminder") return false;
  const { kind } = row;
  if (!row.reminderDay) {
    const createdDates = rentalReminderDates(row.createdAt), nowDates = rentalReminderDates(now);
    if (kind === "pickup_reminder" ? createdDates.tomorrow !== nowDates.tomorrow : createdDates.today !== nowDates.today) return false;
  }
  if (!reminderDue(booking, kind, now, row.reminderDay) ||
      !await rentalVerificationSourceAllowed(ctx, reminderVerificationScope(booking, kind, row.reminderDay))) return false;
  const receipts = await reminderReceipts(ctx, row.bookingId);
  const lines = reminderLines(booking, kind, row.reminderDay, receipts);
  if (!lines.length) return false;
  return row.reminderDay || row.reminderSchedule !== undefined || row.payloadStorageId
    ? row.reminderSchedule === reminderSchedule(booking, kind, row.reminderDay, receipts)
    : true;
}

export async function rentalTimeChangeEmailCurrent(
  ctx: QueryCtx | MutationCtx, booking: Doc<"bookings">, row: Doc<"rental_email_deliveries">,
) {
  if (row.kind !== "time_change" || !row.changeSchedule || verificationNoticeBlocked(booking) ||
      !["confirmed", "active"].includes(booking.status) || !timeChangeScheduleCurrent(booking, row.changeSchedule, row.changeKind)) return false;
  const [latest] = await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q =>
    q.eq("bookingId", booking._id).eq("kind", "time_change")).order("desc").take(1);
  return latest?._id === row._id;
}

async function current(ctx: QueryCtx | MutationCtx, row: Doc<"rental_email_deliveries">) {
  const b=await ctx.db.get(row.bookingId); if(!b)return false;
  const account=await accountForRental(ctx,b);
  const currentEmail=account?.email ?? (["paid_verification","verification_reminder"].includes(row.kind)?await paidVerificationRecipient(ctx,b):null) ?? (b.accountId ? null : b.guestEmail);
  const recipient = row.kind === "review" ? currentEmail?.trim().toLowerCase() : currentEmail;
  const pinnedEmail = row.kind === "review" ? row.recipientEmail?.trim().toLowerCase() : row.recipientEmail;
  const verificationNotice = ["paid_verification", "verification_reminder", "verification"].includes(row.kind);
  if (!recipient || (pinnedEmail && (verificationNotice
    ? pinnedEmail.trim().toLowerCase() !== recipient.trim().toLowerCase()
    : pinnedEmail !== recipient))) return false;
  if(row.kind === "pickup_reminder" || row.kind === "return_reminder") {
    return rentalReminderEmailScheduleCurrent(ctx, b, row);
  }
  if(row.kind === "paid_verification" || row.kind === "verification_reminder")
    return (!row.verificationSchedule || row.verificationSchedule === verificationConfirmationSchedule(b)) &&
      b.diditProviderPendingRevision == null && !diditRenterRetryPending(b) && paidVerificationNoticeOpen(b) && b.idVerifyStatus !== "verified" && b.idVerifyStatus !== "rejected" && account?.blockedAt == null;
  // Legacy payment/receipt jobs could say verification was still pending and
  // send a second invoice after approval. Only allow a legacy job when its
  // booking is already fully ready and no canonical approval email exists.
  if(row.kind === "payment" || row.kind === "receipt") {
    if(!renterRentalActionReady(b) || !await rentalVerificationSourceAllowed(ctx,b) || b.idVerifyStatus!=="verified" || bookingVerificationExpired(b)) return false;
    const approval=(await ctx.db.query("rental_email_deliveries")
      .withIndex("by_booking_kind",q=>q.eq("bookingId",b._id).eq("kind","verification"))
      .order("desc").take(1))[0];
    return !approval;
  }
  if(row.kind === "cancellation_choice"){
    const offer=b.cancellationDecision?.operatorOfferId?await ctx.db.get(b.cancellationDecision.operatorOfferId):null;
    return !!offer&&offer.emailDeliveryId===row._id&&offer.state==="email_pending"&&account?.blockedAt==null&&offer.recipientEmail===recipient&&(offer.choiceLinkVersion===2?offer.choiceDeadline===undefined:Date.now()<(offer.choiceDeadline??0));
  }
  if(row.kind === "review"){
    if(b.returnDecision?.sendReviewRequest === false)return false;
    const history=await reviewInvitationEmailRows(ctx,b);
    if(!history)return false;
    // Older deployments could leave several review rows for one booking.
    // Only the newest non-skipped row may send; any previous sent or ambiguous
    // attempt closes the channel so replay cannot generate a second request.
    if(history.some(other=>other._id!==row._id&&["sent","sending","failed","uncertain"].includes(other.state)))return false;
    const canonical=history.find(candidate=>candidate.state!=="skipped");
    if(canonical?._id!==row._id)return false;
    if(row.reviewChatCompanion) {
      if (!account || !b.reviewInvitationMessageId) return false;
      const invitation = await findReviewInvitationMessage(ctx,b);
      if (!invitation || invitation._id !== b.reviewInvitationMessageId || invitation.accountId !== account._id) return false;
    } else {
      // Older unsent rows may lack a pinned address. A linked account remains
      // compatible only if it uses the original guest checkout address.
      if (!pinnedEmail && b.accountId && b.guestEmail?.trim().toLowerCase() !== recipient) return false;
      if(b.reviewInvitationMessageId)return false;
      if(b.remindedReview || b.reviewFollowUpStatus==="sent")return false;
      if(b.reviewFollowUpStatus==="failed")return false;
      if(await findReviewInvitationMessage(ctx,b))return false;
    }
    if(Date.now()<reviewFollowUpDueAt(b))return false;
    const context=await reviewContext(ctx,b);
    if(customerReviewGate(context) || b.reviewEligibilityFingerprint!==reviewSettlementFingerprint(context))return false;
    if(row.preparedPromotional && !account?.marketingEmails || row.preparedCleanReturnRequired && encoreGate(b))return false;
    return !await ctx.db.query("reviews").withIndex("by_booking",q=>q.eq("verifiedBookingId",b._id)).first();
  }
  if(row.kind === "cancellation")return b.status === "cancelled";
  if(row.kind === "time_change") return rentalTimeChangeEmailCurrent(ctx,b,row);
  if(row.kind === "refund_invoice") {
    if(!row.refundId || !["confirmed","active","returned","cancelled"].includes(b.status) || !(b.stripePaymentIntentId || b.total===0))return false;
    const refund=await ctx.db.get(row.refundId);
    if(!refund || refund.bookingId!==b._id || refund.status!=="succeeded" || refund.refundAmbiguity || refund.refundStatusConflict || refund.requestId.startsWith("swap-"))return false;
    const hasProviderReceipt=!!refund.stripeRefundId || Array.isArray(refund.allocations) && refund.allocations.length>0 && Array.isArray(refund.parts) && refund.parts.length===refund.allocations.length && refund.parts.every((part:any)=>part.status==="succeeded"&&!!part.stripeRefundId);
    if(!hasProviderReceipt || (!refund.expectedAccountId && refund.expectedRecipientEmail===undefined))return false;
    if(refund.expectedAccountId && account?._id!==refund.expectedAccountId)return false;
    if(refund.expectedRecipientEmail!==undefined && recipient.trim().toLowerCase()!==refund.expectedRecipientEmail)return false;
    return true;
  }
  if (row.kind === "price_adjustment_invoice") {
    return !!row.priceAdjustmentId && row.recipientEmail === recipient && !!account && account.blockedAt == null &&
      hasVerifiedRentalEmail(account) && !!await confirmedPriceAdjustmentInvoice(ctx, b, row.priceAdjustmentId, account);
  }
  if(row.kind === "verification") {
    if(verificationNoticeBlocked(b)||account?.blockedAt!=null||verificationUploadNoticeClosed(b,row.verificationStatus))return false;
    if(!isConfirmationNotice(row)&&(b.diditProviderPendingRevision!=null||diditRenterRetryPending(b)))return false;
    if(row.verificationStatus==="processing"&&!hasVerificationDocumentConcern(b.verificationChecks))return false;
    const latest=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",b._id).eq("kind","verification")).order("desc").take(1))[0];
    const manualApproved=row.verificationStatus==="manual_approved";
    const statusMatches=manualApproved ? manualConfirmationCurrent(b)
      : row.verificationStatus === "restart_requested" ? hasCurrentDiditRestartIntent(b) && paidVerificationNoticeOpen(b)
      : b.idVerifyStatus === row.verificationStatus;
    const pendingResolution=paidVerificationNoticeOpen(b)&&row.verificationStatus!=="verified"&&!manualApproved;
    if(isConfirmationNotice(row)&&!rentalAccountMayReceiveHandoverEmail(b,account))return false;
    if (row.confirmationRecipient &&
      (row.confirmationRecipient.email !== recipient.trim().toLowerCase() ||
        (row.confirmationRecipient.accountId !== null && row.confirmationRecipient.accountId !== account?._id))) return false;
    if(row.verificationStatus==="verified"&&(!renterRentalActionReady(b)||!await rentalVerificationSourceAllowed(ctx,b)||bookingVerificationExpired(b)||b.cancellationDecision||b.returnDecision||b.returnedAt))return false;
    if(manualApproved&&(!manualConfirmationCurrent(b)||!await rentalVerificationSourceAllowed(ctx,b)))return false;
    return latest?._id===row._id && statusMatches && row.verificationRevision===b.verificationEvidenceRevision && (["confirmed","active"].includes(b.status)||pendingResolution) && !verificationConfirmationScheduleChanged(b,row.verificationSchedule);
  }
  // A payment receipt remains useful after a paid rental is returned/cancelled.
  return ["confirmed","active","returned","cancelled"].includes(b.status) && !!(b.stripePaymentIntentId || b.total === 0);
}
async function markReviewState(ctx:MutationCtx,bookingId:Id<"bookings">,patch:any){
 const booking=await ctx.db.get(bookingId);
 if(booking && booking.reviewFollowUpStatus!=="sent")await ctx.db.patch(bookingId,patch);
}
async function reconcileSkippedReview(ctx: MutationCtx, bookingId: Id<"bookings">) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.reviewFollowUpStatus === "sent") return;
  if (await reconcileReviewInvitationMessage(ctx, booking) || await reconcileReviewInvitationEmail(ctx, booking)) return;
  if (booking.reviewFollowUpStatus === "sending") {
    await ctx.db.patch(bookingId, {
      reviewFollowUpStatus: "suppressed",
      reviewFollowUpReason: "notice_no_longer_applicable",
      remindedReview: true,
    });
  }
}
async function deferReviewIfNotDue(ctx:MutationCtx,row:Doc<"rental_email_deliveries">,now=Date.now()){
 if(row.kind!=="review")return false;
 const booking=await ctx.db.get(row.bookingId);
 if(!booking||(!row.reviewChatCompanion && (booking.remindedReview||booking.reviewInvitationMessageId||["sent","failed","suppressed"].includes(booking.reviewFollowUpStatus??""))))return false;
 const dueAt=reviewFollowUpDueAt(booking,now);
 if(now>=dueAt)return false;
 await ctx.db.patch(row._id,{state:"pending",dueAt,updatedAt:now,lastError:"Review follow-up deferred to the current return deadline"});
 await markReviewState(ctx,row.bookingId,{reviewFollowUpStatus:"waiting",reviewFollowUpReason:"review_not_due",reviewFollowUpCheckedAt:now,reviewFollowUpDueAt:dueAt});
 return true;
}
async function deferVerificationDuringProviderCheck(ctx: MutationCtx, row: Doc<"rental_email_deliveries">, now = Date.now(), activeWorker = false) {
  const paidNotice = row.kind === "paid_verification" || row.kind === "verification_reminder";
  if (!paidNotice && (row.kind !== "verification" || isConfirmationNotice(row))) return false;
  const booking = await ctx.db.get(row.bookingId);
  if (!booking || booking.diditProviderPendingRevision == null && !diditRenterRetryPending(booking)) return false;
  if (paidNotice) {
    const unsent = row.state === "pending" && !row.payloadStorageId || activeWorker && row.attempts === 1 && !row.privateVerificationGmailKey;
    if (!unsent || !paidVerificationNoticeOpen(booking) || ["verified", "rejected"].includes(booking.idVerifyStatus ?? "")) return false;
    if (row.recipientEmail) {
      const account = await accountForRental(ctx, booking);
      const recipient = account?.email ?? await paidVerificationRecipient(ctx, booking) ?? (booking.accountId ? null : booking.guestEmail);
      if (row.recipientEmail !== recipient || account?.blockedAt != null) return false;
    }
    if (row.payloadStorageId) await ctx.storage.delete(row.payloadStorageId);
  } else if (!verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) ||
      booking.idVerifyStatus !== row.verificationStatus || booking.verificationEvidenceRevision !== row.verificationRevision ||
      verificationUploadNoticeClosed(booking, row.verificationStatus)) return false;
  if (row.state === "sending") {
    const outbound = await rentalEmailMirror(ctx, row);
    if (outbound?.state === "processing" && outbound.leaseUntil === row.dueAt) {
      await ctx.db.patch(outbound._id, { state: "failed", leaseUntil: undefined, error: "Waiting for the current verification result" });
    }
  }
  await ctx.db.patch(row._id, { state: "pending", dueAt: now + 60_000, updatedAt: now, lastError: "Waiting for the current verification result",
    ...(paidNotice && activeWorker ? { payloadStorageId: undefined, attempts: 0 } : {}) });
  return true;
}
async function rentalEmailMirror(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 const message=await ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",`rental-email:${row._id}`)).first();
 if(message||!["paid_verification","verification_reminder"].includes(row.kind))return message;
 return ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",`rental-notice:${row._id}`)).first();
}
async function rentalEmailThreadTarget(ctx:MutationCtx,row:Doc<"rental_email_deliveries">,message:Doc<"email_messages">|null) {
 if(!message?.threadId)return {};
 const thread=await ctx.db.get(message.threadId);
 return thread?.bookingId===row.bookingId?{emailThreadId:thread._id}:{};
}
async function flagFailure(ctx:MutationCtx,row:Doc<"rental_email_deliveries">,missingPdf?: string) {
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 await queueOwnerNotification(ctx,{eventKey:`rental-email-failed:${row._id}`,kind:"email_failure",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,
  title:missingPdf?`Rental ${missingPdf} PDF could not be generated`:`${rentalEmailLabels[row.kind]} could not be sent`,
  body:missingPdf?"No email was sent. Open the rental, check its invoice PDF and send it to the renter when available.":`Sending failed after ${row.attempts} attempts. Open the rental to follow up with the renter.`});
}
async function flagUncertain(ctx:MutationCtx,row:Doc<"rental_email_deliveries">,missingPdf?: string) {
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 const target=await rentalEmailThreadTarget(ctx,row,await rentalEmailMirror(ctx,row));
 await queueOwnerNotification(ctx,{eventKey:`rental-email-uncertain:${row._id}`,kind:"email_failure",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,...target,
  title:missingPdf?`Rental ${missingPdf} PDF missing`:`${rentalEmailLabels[row.kind]} delivery unconfirmed`,
  body:missingPdf?`The stored ${row.kind==="receipt"?"receipt":"confirmation"} has no PDF attachment. Check the earlier email and its delivery status before sending the invoice again.`:"The email may have reached the renter. Check its delivery before sending it again."});
}
async function flagRefundContactChange(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 if(row.kind!=="refund_invoice"||!row.refundId)return;
 const refund=await ctx.db.get(row.refundId),booking=await ctx.db.get(row.bookingId);
 if(!refund||refund.bookingId!==row.bookingId||!booking)return;
 const account=await accountForRental(ctx,booking),email=account?.email??(booking.accountId?null:booking.guestEmail);
 const changed=(!refund.expectedAccountId&&refund.expectedRecipientEmail===undefined)||
   (!!refund.expectedAccountId&&account?._id!==refund.expectedAccountId)||
   (refund.expectedRecipientEmail!==undefined&&(!email||email.trim().toLowerCase()!==refund.expectedRecipientEmail));
 if(changed)await queueOwnerNotification(ctx,{eventKey:`refund-email-contact-changed:${refund._id}`,kind:"checkout_failure",bookingId:booking._id,title:"Refund invoice needs review",body:"The original renter contact changed before the updated invoice could be delivered. Check the payment and contact before notifying the renter."});
}
function isConfirmationNotice(row: Doc<"rental_email_deliveries">) {
  return row.kind === "verification" && ["verified","manual_approved"].includes(row.verificationStatus ?? "");
}

async function confirmationScheduleChanged(ctx: MutationCtx, row: Doc<"rental_email_deliveries">) {
  if (!isConfirmationNotice(row)) return false;
  const booking = await ctx.db.get(row.bookingId);
  return !!booking && verificationConfirmationScheduleChanged(booking, row.verificationSchedule);
}

async function replaceStaleVerificationNotice(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 if(row.kind!=="verification")return false;
 const booking=await ctx.db.get(row.bookingId);
 if(!booking || (row.verificationStatus==="manual_approved"?!manualConfirmationCurrent(booking):booking.idVerifyStatus!==row.verificationStatus))return false;
 const scheduleChanged=isConfirmationNotice(row)&&verificationConfirmationScheduleChanged(booking,row.verificationSchedule);
 if(booking.verificationEvidenceRevision===row.verificationRevision&&!scheduleChanged)return false;
 const next={...row,verificationRevision:booking.verificationEvidenceRevision,...(scheduleChanged?{verificationSchedule:verificationConfirmationSchedule(booking)}:{})};
 if(!await current(ctx,next))return false;
 await queueRentalEmail(ctx,row.bookingId,"verification",{verificationStatus:row.verificationStatus},row.confirmationRecipient);
 return true;
}
type ConfirmationProviderReceipt = {
  providerMessageId?: string;
  gmailMessageId?: string;
  gmailThreadId?: string;
  gmailRfcMessageId?: string;
};

function acceptedProviderFields(row: Doc<"rental_email_deliveries">, receipt: ConfirmationProviderReceipt, now: number) {
  if (row.transport === "gmail" && receipt.gmailMessageId) return {
    gmailMessageId: receipt.gmailMessageId,
    ...(receipt.gmailThreadId ? { gmailThreadId: receipt.gmailThreadId } : {}),
    ...(receipt.gmailRfcMessageId ? { gmailRfcMessageId: receipt.gmailRfcMessageId } : {}),
    providerDeliveryStatus: "accepted",
  };
  if (row.transport !== "gmail" && receipt.providerMessageId) return {
    providerMessageId: receipt.providerMessageId,
    providerDeliveryStatus: "accepted",
    providerCheckDueAt: now + 2 * 60_000,
    providerCheckGeneration: 0,
  };
}

async function recoverAcceptedConfirmation(ctx: MutationCtx, row: Doc<"rental_email_deliveries">, now: number) {
  if (!row.recipientEmail || !row.transport) return false;
  const messages = await ctx.db.query("email_messages").withIndex("by_provider", q =>
    q.eq("providerId", `rental-email:${row._id}`)).take(2);
  if (messages.length !== 1) return false;
  const [message] = messages;
  const recipient = row.recipientEmail.trim().toLowerCase();
  if (message.state !== "sent" || message.direction !== "out" || message.bookingId !== row.bookingId ||
      message.recipient.trim().toLowerCase() !== recipient || !Number.isSafeInteger(message.at) || message.at <= 0 || message.at > now) return false;
  const thread = await ctx.db.get(message.threadId);
  if (!thread || thread.bookingId !== row.bookingId || thread.email.trim().toLowerCase() !== recipient) return false;
  const providerFields = acceptedProviderFields(row, {
    providerMessageId: message.resendEmailId,
    gmailMessageId: message.gmailMessageId,
    gmailThreadId: message.providerThreadId,
    gmailRfcMessageId: message.messageId,
  }, now);
  if (!providerFields) return false;
  await ctx.db.patch(row._id, { state: "sent", sentAt: message.at, dueAt: now, updatedAt: now, lastError: undefined, ...providerFields });
  return true;
}

async function dispatch(ctx:MutationCtx,id:Id<"rental_email_deliveries">) {
  const row=await ctx.db.get(id),now=Date.now();
  if(!row || !["pending","sending"].includes(row.state) || row.dueAt>now)return false;
  if(await deferReviewIfNotDue(ctx,row,now))return false;
  if(await deferVerificationDuringProviderCheck(ctx,row,now))return false;
  const changedConfirmationSchedule=await confirmationScheduleChanged(ctx,row);
  const legacyPreparedConfirmation = row.state === "sending" && isConfirmationNotice(row) &&
    row.confirmationSendStartedGeneration === undefined && !!row.payloadStorageId;
  const legacyConfirmationCurrent = legacyPreparedConfirmation ? await current(ctx,row) : undefined;
  const couldHaveSent=row.state==="sending"&&isConfirmationNotice(row)&&
    ((row.confirmationSendStartedGeneration??0)>0 ||
     legacyConfirmationCurrent===false);
  if(couldHaveSent){
    if(await recoverAcceptedConfirmation(ctx,row,now))return false;
    await ctx.db.patch(id,{state:"uncertain",updatedAt:now,lastError:"Provider may have accepted this email; check delivery before retrying."});
    await flagUncertain(ctx,row);
    return false;
  }
  if(!(legacyConfirmationCurrent ?? await current(ctx,row))){
    // A worker without a prepared payload never reached the provider. Keep
    // the current notice deliverable if equivalent evidence advanced its revision.
    if(row.state==="pending"||!row.payloadStorageId||changedConfirmationSchedule)
      await replaceStaleVerificationNotice(ctx,row);
    if(row.payloadStorageId)await ctx.storage.delete(row.payloadStorageId);
    // Keep an explicit reason for verification notices skipped before the
    // recipient can be attested. A later exact Stripe receipt may safely
    // recover only a never-attempted notice with this reason; ambiguous or
    // already attempted sends remain quarantined.
    await ctx.db.patch(id,{state:"skipped",payloadStorageId:undefined,updatedAt:now,
      ...(["paid_verification","verification_reminder"].includes(row.kind)?{lastError:"Notice no longer applicable"}:{})});
    if (row.kind === "review") await reconcileSkippedReview(ctx, row.bookingId);
    await flagRefundContactChange(ctx,row);
    return false;
  }
  if(row.attempts>=MAX_ATTEMPTS){await ctx.db.patch(id,{state:"failed",updatedAt:now,lastError:"Delivery attempts exhausted; requires support"});await flagFailure(ctx,row);if(row.kind==="review")await markReviewState(ctx,row.bookingId,{reviewFollowUpStatus:"failed",reviewFollowUpReason:"email_failed"});return false;}
  const generation=row.generation+1;
  const gmailReady=canUseGmailTransactional(await ctx.db.query("gmail_connections").first());
  const isVerificationNotice=["paid_verification","verification_reminder"].includes(row.kind);
  const privateVerificationRequired=isVerificationNotice&&process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED==="true";
  if(privateVerificationRequired&&!gmailReady&&row.state==="pending"){
    await ctx.db.patch(id,{state:"pending",dueAt:now+60_000,updatedAt:now,lastError:"Waiting for the verified private email sender."});
    return false;
  }
  const privateVerification=privateVerificationRequired&&!row.privateVerificationPayloadVersion&&!row.payloadStorageId&&row.attempts===0&&row.state==="pending"&&gmailReady;
  // Existing attempts stay pinned to their provider. A legacy Gmail row that
  // has never attempted delivery can safely move to Resend if the verified
  // info@ alias is unavailable; private verification remains Gmail-only.
  const legacyUnsentGmail=!privateVerificationRequired&&!gmailReady&&row.transport==="gmail"&&row.attempts===0&&row.state==="pending";
  const alwaysResend=["cancellation_choice","paid_verification","verification_reminder"].includes(row.kind)||row.attempts>0||row.state==="sending";
  const transport=privateVerification?"gmail":legacyUnsentGmail?"resend":row.transport??(alwaysResend?"resend":gmailReady?"gmail":"resend");
  await ctx.db.patch(id,{state:"sending",transport,...(privateVerification?{privateVerificationPayloadVersion:1 as const}:{}),attempts:row.attempts+1,generation,dueAt:now+LEASE_MS,updatedAt:now,dispatchFailures:undefined,...(isConfirmationNotice(row)&&(row.state==="pending"||!row.payloadStorageId)?{confirmationSendStartedGeneration:0}:{})});
  await ctx.scheduler.runAfter(0,internal.rentalEmailMail.deliver,{deliveryId:id,generation});return true;
}
export const dispatchOne=internalMutation({args:{deliveryId:v.id("rental_email_deliveries")},handler:async(ctx,a)=>dispatch(ctx,a.deliveryId)});
export const reportReminderQueueFailure=internalMutation({
  args:{bookingId:v.id("bookings"),kind:v.union(v.literal("pickup_reminder"),v.literal("return_reminder")),reminderDay:v.string()},
  handler:async(ctx,{bookingId,kind,reminderDay})=>{
    const label=kind==="pickup_reminder"?"Pickup":"Return";
    await queueOwnerNotification(ctx,{
      eventKey:`rental-reminder-email-queue-failed:${bookingId}:${kind}:${reminderDay}`,
      bookingId,kind:"reminder_failure",title:`${label} email reminder needs attention`,
      body:`Check the items and handover details for ${reminderDay}. The reminder could not be queued.`,
    });
  },
});
export const queueReminder=internalMutation({args:{bookingId:v.id("bookings"),kind:v.union(v.literal("pickup_reminder"),v.literal("return_reminder")),reminderDay:v.optional(v.string())},handler:async(ctx,{bookingId,kind,reminderDay})=>{
 const booking=await ctx.db.get(bookingId),account=await accountForRental(ctx,booking);
 const recipient=account?.email??(booking?.accountId?null:booking?.guestEmail);
 if(!reminderDue(booking,kind,Date.now(),reminderDay)||!await rentalVerificationSourceAllowed(ctx,reminderVerificationScope(booking,kind,reminderDay))||!recipient||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient))return {queued:false as const};
 if(reminderDay){
   const legacyDay=new Date(kind==="pickup_reminder"?Math.min(...booking!.lineItems.map(line=>line.start)):Math.max(...booking!.lineItems.map(line=>line.end))).toISOString().slice(0,10);
   if(legacyDay===reminderDay){
     const legacy=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind_day",q=>q.eq("bookingId",bookingId).eq("kind",kind).eq("reminderDay",undefined)).order("desc").take(1))[0];
     const legacyDates=legacy?rentalReminderDates(legacy.sentAt??legacy.createdAt):null;
     const legacyCoveredDay=legacyDates&&(kind==="pickup_reminder"?legacyDates.tomorrow:legacyDates.today);
     if(legacy&&legacy.state!=="skipped"&&legacyCoveredDay===reminderDay || !legacy&&(kind==="pickup_reminder"?booking!.remindedPickup:booking!.remindedReturn))return {queued:false as const};
   }
 }
 const priorRows=reminderDay?await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind_day",q=>q.eq("bookingId",bookingId).eq("kind",kind).eq("reminderDay",reminderDay)).order("desc").take(1):await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",bookingId).eq("kind",kind)).order("desc").take(1),prior=priorRows[0];
 if(prior && prior.state!=="skipped")return {queued:false as const,deliveryId:prior._id};
 const receipts=await reminderReceipts(ctx,bookingId);
 if(!reminderLines(booking,kind,reminderDay,receipts).length)return {queued:false as const};
 const deliveryId=await queueRentalEmail(ctx,bookingId,kind,reminderDay?{reminderDay,reminderSchedule:reminderSchedule(booking,kind,reminderDay,receipts)}:{});
 return {queued:true as const,deliveryId};
}});
export const dueForDispatch=internalQuery({args:{},handler:async ctx=>{
  const due=[];
  for(const state of ["pending","sending"] as const){
    const rows=await ctx.db.query("rental_email_deliveries").withIndex("by_state_due",q=>q.eq("state",state).lte("dueAt",Date.now())).take(20);
    due.push(...rows.map(row=>({deliveryId:row._id,state:row.state as "pending"|"sending",generation:row.generation,dueAt:row.dueAt})));
  }
  return due;
}});
export const deferFailedDispatch=internalMutation({
  args:{deliveryId:v.id("rental_email_deliveries"),state:v.union(v.literal("pending"),v.literal("sending")),generation:v.number(),dueAt:v.number()},
  handler:async(ctx,observed)=>{
    const row=await ctx.db.get(observed.deliveryId),now=Date.now();
    if(!row||row.state!==observed.state||row.generation!==observed.generation||row.dueAt!==observed.dueAt||row.dueAt>now)return;
    const dispatchFailures=(row.dispatchFailures??0)+1;
    const exhausted=dispatchFailures>=MAX_ATTEMPTS;
    const mayHaveSent=row.state==="sending";
    await ctx.db.patch(row._id,{
      dispatchFailures,updatedAt:now,dueAt:now+Math.min(60,2**dispatchFailures)*60_000,
      lastError:"Booking email could not be checked before dispatch.",
      ...(exhausted?{state:mayHaveSent?"uncertain" as const:"failed" as const}:{}),
    });
    if(!exhausted)return;
    if(row.kind==="review")await markReviewState(ctx,row.bookingId,{reviewFollowUpStatus:"failed",reviewFollowUpReason:mayHaveSent?"delivery_uncertain":"email_failed"});
    const target=mayHaveSent?await rentalEmailThreadTarget(ctx,row,await rentalEmailMirror(ctx,row)):{};
    await queueOwnerNotification(ctx,{
      eventKey:mayHaveSent?`rental-email-uncertain:${row._id}`:`rental-email-dispatch-failed:${row._id}`,kind:"email_failure",bookingId:row.bookingId,...target,
      title:`${rentalEmailLabels[row.kind]} ${mayHaveSent?"delivery unconfirmed":"could not be queued"}`,
      body:mayHaveSent?"The previous email may have reached the renter. Check its thread before sending again.":"The queued email could not be checked. Open the rental before sending it again.",
    });
  },
});
export const dispatchDue=internalAction({args:{},handler:async(ctx):Promise<{dispatched:number}>=>{
    if (!backgroundJobsEnabled()) return { dispatched: 0 };
  let dispatched=0;
  for(const observed of await ctx.runQuery(internal.rentalEmailDelivery.dueForDispatch,{})){
    try {
      if(await ctx.runMutation(internal.rentalEmailDelivery.dispatchOne,{deliveryId:observed.deliveryId}))dispatched++;
    } catch {
      try { await ctx.runMutation(internal.rentalEmailDelivery.deferFailedDispatch,observed); }
      catch { console.error("Could not defer interrupted rental email dispatch",observed.deliveryId); }
    }
  }
  return {dispatched};
}});
export const ready=internalQuery({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.deliveryId);
  return row && row.state === "sending" && row.generation===a.generation && row.dueAt>Date.now() && await current(ctx,row) ? row : null;
}});
export const beginConfirmationSend=internalMutation({
  args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},
  handler:async(ctx,a)=>{
    const row=await ctx.db.get(a.deliveryId);
    if(!row||row.state!=="sending"||row.generation!==a.generation||row.dueAt<=Date.now()||!isConfirmationNotice(row))return "stale" as const;
    if((row.confirmationSendStartedGeneration??0)>0)return "busy" as const;
    if(!await current(ctx,row))return "stale" as const;
    await ctx.db.patch(row._id,{confirmationSendStartedGeneration:a.generation});
    return "started" as const;
  },
});
export const deferReviewIfNotDueForDelivery=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId);
 if(!row||row.state!=="sending"||row.generation!==a.generation||row.dueAt<=Date.now())return false;
 return await deferReviewIfNotDue(ctx,row) || await deferVerificationDuringProviderCheck(ctx,row,Date.now(),true);
}});
export async function preparedVerificationClaimCurrent(ctx:any,a:{deliveryId:any;generation:number;secretHash:string;recipientEmail:string}) {
 const row=await ctx.db.get(a.deliveryId);
 if(!row||row.state!=="sending"||row.generation!==a.generation||row.dueAt<=Date.now()||!["paid_verification","verification_reminder"].includes(row.kind)||!await current(ctx,row)||!/^[a-f0-9]{64}$/.test(a.secretHash))return false;
 const link=await ctx.db.query("account_access_links").withIndex("by_hash",(q:any)=>q.eq("secretHash",a.secretHash)).unique();
 if(!link||link.bookingId!==row.bookingId||link.usedAt||link.expiresAt<=Date.now())return false;
 const [account,booking]=await Promise.all([ctx.db.get(link.accountId),ctx.db.get(row.bookingId)]);
 if(!account||account.blockedAt!=null||!booking||(booking.accountId&&booking.accountId!==account._id))return false;
 return account.email.trim().toLowerCase()===a.recipientEmail.trim().toLowerCase()&&booking.guestEmail?.trim().toLowerCase()===a.recipientEmail.trim().toLowerCase();
}
export const preparedVerificationClaimValid=internalQuery({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),secretHash:v.string(),recipientEmail:v.string()},handler:preparedVerificationClaimCurrent});
export const pinPrivateVerificationGmailKey=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),secretHash:v.string(),recipientEmail:v.string(),gmailKey:v.string()},handler:async(ctx,a)=>{
 if(!/^[a-f0-9]{64}$/.test(a.gmailKey)||!await preparedVerificationClaimCurrent(ctx,a))return false;
 const row=await ctx.db.get(a.deliveryId);if(!row||row.transport!=="gmail"||row.privateVerificationPayloadVersion!==1)return false;
 if(row.privateVerificationGmailKey)return row.privateVerificationGmailKey===a.gmailKey;
 if(row.attempts!==1)return false;
 await ctx.db.patch(row._id,{privateVerificationGmailKey:a.gmailKey});return true;
}});
export const fallbackGmailToResendAfterRejection=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.deliveryId);
  if(!row||row.state!=="sending"||row.generation!==a.generation||row.dueAt<=Date.now()||row.transport!=="gmail"||row.gmailMessageId||row.providerDeliveryStatus==="accepted")return "unavailable" as const;
  const confirmation=isConfirmationNotice(row);
  if(confirmation&&row.confirmationSendStartedGeneration!==a.generation)return "unavailable" as const;
  if(!await current(ctx,row)){
    // Gmail stopped before dispatch. Release this confirmation's
    // send claim so the worker can suppress the obsolete prepared payload.
    if(confirmation){
      await ctx.db.patch(row._id,{confirmationSendStartedGeneration:0});
    }
    return "stale" as const;
  }
  await ctx.db.patch(row._id,{transport:"resend",privateVerificationGmailKey:undefined,updatedAt:Date.now()});
  return "switched" as const;
}});
export const finish=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),result:v.union(v.literal("sent"),v.literal("retry"),v.literal("skipped"),v.literal("uncertain")),providerMessageId:v.optional(v.string()),noticeSubject:v.optional(v.string()),noticeMessageId:v.optional(v.string()),noticeTransport:v.optional(v.union(v.literal("gmail"),v.literal("resend"))),gmailMessageId:v.optional(v.string()),gmailThreadId:v.optional(v.string()),gmailRfcMessageId:v.optional(v.string()),missingReceiptPdf:v.optional(v.boolean())},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.deliveryId);
  if(!row || row.state!=="sending" || row.generation!==a.generation || row.dueAt<=Date.now())return false;
  // A concurrent action observing stale inputs must not erase the worker
  // that already crossed the provider-send boundary.
  if(a.result==="skipped" && isConfirmationNotice(row) && (row.confirmationSendStartedGeneration??0)>0)return false;
  if(a.result==="skipped" && isConfirmationNotice(row) && row.confirmationSendStartedGeneration===undefined &&
      row.payloadStorageId && !await current(ctx,row))a={...a,result:"uncertain"};
  const now=Date.now(),failed=a.result==="retry" && row.attempts>=MAX_ATTEMPTS;
  const missingPdf=a.missingReceiptPdf===true ? row.kind==="receipt"?"receipt":isConfirmationNotice(row)?"confirmation invoice":undefined : undefined;
  if(a.result==="skipped"&&row.payloadStorageId)await ctx.storage.delete(row.payloadStorageId);
  if(a.result==="sent"&&row.kind==="cancellation_choice"){
    const booking=await ctx.db.get(row.bookingId),offer=booking?.cancellationDecision?.operatorOfferId?await ctx.db.get(booking.cancellationDecision.operatorOfferId):null;
    if(offer?.emailDeliveryId===row._id&&offer.state==="email_pending"&&offer.choiceLinkVersion===2&&offer.choiceDeadline===undefined)await ctx.db.patch(offer._id,{choiceDeadline:now+7*86400000,updatedAt:now});
  }
  await ctx.db.patch(row._id,{state:a.result==="retry"?(failed?"failed":"pending"):a.result,
    updatedAt:now,sentAt:a.result==="sent"?now:undefined,...(a.result==="skipped"?{payloadStorageId:undefined}:{}),
    ...(a.result==="retry"&&isConfirmationNotice(row)?{confirmationSendStartedGeneration:0}:{}),
    dueAt:a.result==="retry"?now+Math.min(6*60,2**(row.attempts-1))*60_000:now,
    ...(a.result==="sent"?acceptedProviderFields(row,a,now):{}),
    lastError:a.result==="retry"?(missingPdf?`Could not generate the rental ${missingPdf} PDF. No email was sent.`:failed?"Delivery attempts exhausted; requires support":"Transport did not accept email"):a.result==="uncertain"?(missingPdf?`The stored ${row.kind==="receipt"?"receipt":"confirmation"} has no PDF attachment. Check the earlier email before sending it again.`:"Provider may have accepted this email; check delivery before retrying."):undefined});
  if (row.kind === "review") {
    if (a.result === "skipped") await reconcileSkippedReview(ctx, row.bookingId);
    else await markReviewState(ctx, row.bookingId, {
      reviewFollowUpStatus: a.result === "sent" ? "sent" : a.result === "uncertain" || failed ? "failed" : "sending",
      remindedReview: a.result === "sent", reviewFollowUpSentAt: a.result === "sent" ? now : undefined,
      reviewFollowUpReason: a.result === "retry" ? failed ? "email_failed" : "email_retry"
        : a.result === "uncertain" ? "delivery_uncertain" : undefined,
    });
  }
  if(a.result==="sent" && row.kind==="pickup_reminder" && !row.reminderDay)await ctx.db.patch(row.bookingId,{remindedPickup:true});
  if(a.result==="sent" && row.kind==="return_reminder" && !row.reminderDay)await ctx.db.patch(row.bookingId,{remindedReturn:true});
  if(a.result==="skipped"){await replaceStaleVerificationNotice(ctx,row);await flagRefundContactChange(ctx,row);}
  if(a.result==="uncertain")await flagUncertain(ctx,row,missingPdf);
  if(failed)await flagFailure(ctx,row,missingPdf);
  if(a.result==="sent"&&a.noticeSubject&&["paid_verification","verification_reminder"].includes(row.kind))await ctx.scheduler.runAfter(0,internal.emailInbox.recordVerificationNotice,{deliveryId:row._id,subject:a.noticeSubject,...(a.noticeMessageId?{messageId:a.noticeMessageId}:{}),...(a.noticeTransport?{transport:a.noticeTransport}:{})});
  return true;
}});

/** Lease provider checks so a transient action failure is recovered by cron. */
export const checkProviderDue=internalMutation({args:{},handler:async ctx=>{
    if (!backgroundJobsEnabled()) return;
 const now=Date.now();
 const rows=await ctx.db.query("rental_email_deliveries").withIndex("by_provider_check",q=>q.eq("state","sent").gte("providerCheckDueAt",0).lte("providerCheckDueAt",now)).take(20);
 for(const row of rows){
  if(row.transport==="gmail"||!row.providerMessageId)continue;
  const generation=(row.providerCheckGeneration??0)+1;
  await ctx.db.patch(row._id,{providerCheckGeneration:generation,providerCheckDueAt:now+10*60_000});
  await ctx.scheduler.runAfter(0,internal.rentalEmailMail.checkProvider,{deliveryId:row._id,generation});
 }
 return rows.length;
}});
export const providerCheckContext=internalQuery({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId);
 return row?.transport!=="gmail"&&row?.state==="sent"&&row.providerCheckGeneration===a.generation&&row.providerMessageId?{providerMessageId:row.providerMessageId}:null;
}});
export const recordProviderStatus=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),status:v.string(),messageId:v.optional(v.string())},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId),now=Date.now();
 if(!row||row.transport==="gmail"||row.state!=="sent"||row.providerCheckGeneration!==a.generation||!row.providerMessageId||row.providerCheckDueAt===undefined)return false;
 const mirrored=await rentalEmailMirror(ctx,row);
 const boundMirror=mirrored&&mirrored.bookingId===row.bookingId&&mirrored.direction==="out"&&
  mirrored.state==="sent"&&mirrored.resendEmailId===row.providerMessageId?mirrored:null;
 const recipient=boundMirror?.recipient.trim().toLowerCase();
 const current=boundMirror?.recipientDeliveryStatuses?.find(entry=>entry.recipient===recipient);
 const canceled=a.status==="canceled"&&!(current&&isFailedRentalEmailStatus(current.status));
 const observedStatus=current&&isFailedRentalEmailStatus(current.status)?current.status:canceled?"failed":a.status;
 const failed=isFailedRentalEmailStatus(observedStatus);
 const delivered=["delivered","opened","clicked"].includes(observedStatus)||
  current?.status==="delivered"||row.providerDeliveryStatus==="delivered";
 const delayed=observedStatus==="delivery_delayed"||current?.status==="delivery_delayed"||row.providerDeliveryStatus==="delivery_delayed";
 const expired=now-(row.sentAt??now)>=24*60*60_000;
 const done=failed||expired,notify=failed||(!delivered&&expired);
 await ctx.db.patch(row._id,{providerDeliveryStatus:failed?observedStatus:delivered?"delivered":expired?"unconfirmed":delayed?"delivery_delayed":observedStatus==="sent"?"sent":"accepted",providerCheckDueAt:done?undefined:now+(delivered?60:15)*60_000,...(a.messageId?{providerRfcMessageId:a.messageId}:{}),updatedAt:now});
 const inboxStatus: ResendDeliveryStatus | undefined = failed ? observedStatus
  : ["delivered","opened","clicked"].includes(a.status) ? "delivered"
  : a.status==="delivery_delayed" ? "delivery_delayed" : undefined;
 if(a.messageId&&mirrored&&!mirrored.messageId)await ctx.db.patch(mirrored._id,{messageId:a.messageId});
 // A poll is a snapshot without an event timestamp. Preserve terminal
 // webhook failures and never regress a confirmed delivery to delayed.
 if(boundMirror&&recipient&&inboxStatus&&current?.status!==inboxStatus&&
  !(current?.status==="delivered"&&inboxStatus==="delivery_delayed")){
   await ctx.db.patch(boundMirror._id,{recipientDeliveryStatuses:mergeEmailRecipientDeliveryStatuses(
    boundMirror.recipientDeliveryStatuses,[{recipient,status:inboxStatus,at:now,eventId:`rental-email-poll:${row._id}:${a.generation}`}],
   )});
 }
 if(notify){
  const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
  const target=await rentalEmailThreadTarget(ctx,row,mirrored);
  const failureDetail:Record<string,string>={bounced:"The recipient's mail server rejected the email.",suppressed:"The email provider blocked delivery because of an earlier problem with this address.",failed:"The email provider could not send the message.",complained:"The recipient marked the email as spam."};
  const failureLabel:Record<string,string>={bounced:"bounced",suppressed:"blocked",failed:"could not be delivered",complained:"marked as spam"};
  await queueOwnerNotification(ctx,{eventKey:`rental-email-provider:${row._id}:${failed?"failure":"unconfirmed"}`,kind:"email_failure",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,...target,
   title:`${rentalEmailLabels[row.kind]} ${canceled?"cancelled by email provider":failed?failureLabel[observedStatus]:"delivery unconfirmed"}`,
   body:canceled?"The email did not reach the renter. Contact them another way.":failed?`${failureDetail[observedStatus]} Contact the renter another way.`:"Delivery could not be confirmed. Check the email before relying on it."});
 }
 return true;
}});

/** Attach the immutable prepared message before any provider send. */
export const prepare=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),storageId:v.id("_storage"),recipientEmail:v.string(),promotional:v.optional(v.boolean()),cleanReturnRequired:v.optional(v.boolean()),reminderSnapshot:v.optional(v.string())},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId);
 if(!row || row.state!=="sending" || row.generation!==a.generation || row.dueAt<=Date.now() || !await current(ctx,row))return null;
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 const currentEmail = account?.email ?? (["paid_verification","verification_reminder"].includes(row.kind)?await paidVerificationRecipient(ctx,booking):null) ?? (booking?.accountId ? null : booking?.guestEmail);
 const recipientEmail = row.kind === "review" ? currentEmail?.trim().toLowerCase() : currentEmail;
 const verificationNotice=["paid_verification","verification_reminder","verification"].includes(row.kind);
 if (!recipientEmail || (verificationNotice ? a.recipientEmail.trim().toLowerCase()!==recipientEmail.trim().toLowerCase() : a.recipientEmail!==recipientEmail)) return null;
 if(row.payloadStorageId)return row.payloadStorageId;
 const isReminder=row.kind==="pickup_reminder"||row.kind==="return_reminder";
 if(isReminder&&(!booking||!a.reminderSnapshot||a.reminderSnapshot!==reminderSchedule(booking,row.kind as "pickup_reminder"|"return_reminder",row.reminderDay,await reminderReceipts(ctx,row.bookingId))))return null;
 await ctx.db.patch(row._id,{payloadStorageId:a.storageId,recipientEmail:a.recipientEmail,preparedPromotional:a.promotional,preparedCleanReturnRequired:a.cleanReturnRequired,...(isReminder?{reminderSchedule:a.reminderSnapshot}:{}),updatedAt:Date.now()});return a.storageId;
}});

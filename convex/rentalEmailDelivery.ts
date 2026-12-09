import { encoreGate } from "./lib/loyalty";
import { customerReviewGate, reviewFollowUpDueAt, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { reviewContext } from "./lib/reviewContext";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { queueOwnerNotification } from "./lib/adminPush";
import { accountForRental, hasVerifiedRentalEmail, paidVerificationRecipient } from "./lib/rentalAccount";
import { confirmedPriceAdjustmentInvoice } from "./priceAdjustmentInvoice";
import { renterRentalActionReady, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { bookingVerificationExpired, verificationWindowClosed } from "../shared/verificationProgress";
import { verificationCoversPickups, verificationValidUntil } from "../shared/verificationPickupValidity";
import { handoverScheduleFingerprint, pickupScheduleFingerprint, queueRentalEmail, verificationConfirmationSchedule, verificationConfirmationScheduleChanged } from "./lib/rentalEmailQueue";
import { findReviewInvitationMessage, reconcileReviewInvitationMessage } from "./lib/reviewInvitationState";
import { rentalReminderDates } from "../shared/rentalReminderDates";
import { reminderLines, reminderSchedule } from "../shared/rentalEmailReminder";
const LEASE_MS=10*60_000, MAX_ATTEMPTS=8;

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

function reminderDue(booking:any,kind:"pickup_reminder"|"return_reminder",now=Date.now(),reminderDay?:string) {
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

async function current(ctx: QueryCtx | MutationCtx, row: Doc<"rental_email_deliveries">) {
  const b=await ctx.db.get(row.bookingId); if(!b)return false;
  const account=await accountForRental(ctx,b);
  const recipient=account?.email ?? (["paid_verification","verification_reminder"].includes(row.kind)?await paidVerificationRecipient(ctx,b):null) ?? (b.accountId ? null : b.guestEmail);
  if(!recipient || (row.recipientEmail && row.recipientEmail!==recipient)) return false;
  if(row.kind === "pickup_reminder" || row.kind === "return_reminder") {
    const createdDates=rentalReminderDates(row.createdAt),nowDates=rentalReminderDates(Date.now());
    if(!row.reminderDay && (row.kind==="pickup_reminder"?createdDates.tomorrow!==nowDates.tomorrow:createdDates.today!==nowDates.today))return false;
    const receipts=await reminderReceipts(ctx,row.bookingId),lines=reminderLines(b,row.kind,row.reminderDay,receipts);
    if(!row.reminderDay && row.payloadStorageId && row.reminderSchedule!==reminderSchedule(b,row.kind,undefined,receipts))return false;
    return lines.length>0 && reminderDue(b,row.kind,Date.now(),row.reminderDay) && await rentalVerificationSourceAllowed(ctx,reminderVerificationScope(b,row.kind,row.reminderDay)) && (!row.reminderDay || row.reminderSchedule===reminderSchedule(b,row.kind,row.reminderDay,receipts));
  }
  if(row.kind === "paid_verification" || row.kind === "verification_reminder")
    return b.status === "pending_verification" && hasValidPaidCheckoutTimestamp(b) && b.idVerifyStatus !== "verified" && b.idVerifyStatus !== "rejected" && !b.cancellationDecision && !b.returnDecision && !verificationWindowClosed(b) && account?.blockedAt == null;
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
    if(row.reviewChatCompanion) {
      if (!account || !b.reviewInvitationMessageId) return false;
      const invitation = await findReviewInvitationMessage(ctx,b);
      if (!invitation || invitation._id !== b.reviewInvitationMessageId || invitation.accountId !== account._id) return false;
    } else {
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
  if(row.kind === "time_change") {
    const latest=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",b._id).eq("kind","time_change")).order("desc").take(1))[0];
    return latest?._id===row._id && ["confirmed","active"].includes(b.status) && !!row.changeSchedule && (row.changeSchedule===handoverScheduleFingerprint(b) || row.changeSchedule===pickupScheduleFingerprint(b));
  }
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
    const latest=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",b._id).eq("kind","verification")).order("desc").take(1))[0];
    const pendingResolution=b.status==="pending_verification"&&hasValidPaidCheckoutTimestamp(b)&&row.verificationStatus!=="verified"&&!verificationWindowClosed(b);
    if(row.verificationStatus==="verified"&&(!renterRentalActionReady(b)||!await rentalVerificationSourceAllowed(ctx,b)||bookingVerificationExpired(b)||b.cancellationDecision||b.returnDecision||b.returnedAt))return false;
    return latest?._id===row._id && b.idVerifyStatus === row.verificationStatus && row.verificationRevision===b.verificationEvidenceRevision && (["confirmed","active"].includes(b.status)||pendingResolution) && !verificationConfirmationScheduleChanged(b,row.verificationSchedule);
  }
  // A payment receipt remains useful after a paid rental is returned/cancelled.
  return ["confirmed","active","returned","cancelled"].includes(b.status) && !!(b.stripePaymentIntentId || b.total === 0);
}
async function markReviewState(ctx:MutationCtx,bookingId:Id<"bookings">,patch:any){
 const booking=await ctx.db.get(bookingId);
 if(booking && booking.reviewFollowUpStatus!=="sent")await ctx.db.patch(bookingId,patch);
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
async function flagFailure(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 await queueOwnerNotification(ctx,{eventKey:`rental-email-failed:${row._id}`,kind:"email_failure",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,
  title:"Booking email needs attention",body:`The ${row.kind} notice could not be sent after ${row.attempts} attempts. Open this rental to follow up with the renter.`});
}
async function flagUncertain(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 await queueOwnerNotification(ctx,{eventKey:`rental-email-uncertain:${row._id}`,kind:"email_failure",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,
  title:"Booking email delivery needs checking",body:`The ${row.kind} email may have reached the renter. It is paused to avoid a duplicate; check its email thread before sending anything again.`});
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
function isVerifiedConfirmation(row: Doc<"rental_email_deliveries">) {
  return row.kind === "verification" && row.verificationStatus === "verified";
}

async function confirmationScheduleChanged(ctx: MutationCtx, row: Doc<"rental_email_deliveries">) {
  if (!isVerifiedConfirmation(row)) return false;
  const booking = await ctx.db.get(row.bookingId);
  return !!booking && verificationConfirmationScheduleChanged(booking, row.verificationSchedule);
}

async function replaceStaleVerificationNotice(ctx:MutationCtx,row:Doc<"rental_email_deliveries">) {
 if(row.kind!=="verification")return false;
 const booking=await ctx.db.get(row.bookingId);
 if(!booking || booking.idVerifyStatus!==row.verificationStatus)return false;
 const scheduleChanged=isVerifiedConfirmation(row)&&verificationConfirmationScheduleChanged(booking,row.verificationSchedule);
 if(booking.verificationEvidenceRevision===row.verificationRevision&&!scheduleChanged)return false;
 const next={...row,verificationRevision:booking.verificationEvidenceRevision,...(scheduleChanged?{verificationSchedule:verificationConfirmationSchedule(booking)}:{})};
 if(!await current(ctx,next))return false;
 await queueRentalEmail(ctx,row.bookingId,"verification",{verificationStatus:row.verificationStatus});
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
  const changedConfirmationSchedule=await confirmationScheduleChanged(ctx,row);
  const couldHaveSent=row.state==="sending"&&isVerifiedConfirmation(row)&&
    ((row.confirmationSendStartedGeneration??0)>0 ||
     (changedConfirmationSchedule&&row.confirmationSendStartedGeneration===undefined&&!!row.payloadStorageId));
  if(couldHaveSent){
    if(await recoverAcceptedConfirmation(ctx,row,now))return false;
    await ctx.db.patch(id,{state:"uncertain",updatedAt:now,lastError:"Provider may have accepted this email; check delivery before retrying."});
    await flagUncertain(ctx,row);
    return false;
  }
  if(!await current(ctx,row)){
    if(row.state==="pending"||changedConfirmationSchedule)await replaceStaleVerificationNotice(ctx,row);
    if(row.payloadStorageId)await ctx.storage.delete(row.payloadStorageId);
    await ctx.db.patch(id,{state:"skipped",payloadStorageId:undefined,updatedAt:now});
    if (row.kind === "review") {
      const booking = await ctx.db.get(row.bookingId);
      const chatInvitation = booking?.reviewInvitationMessageId
        ? await reconcileReviewInvitationMessage(ctx, booking)
        : null;
      if (!chatInvitation && booking?.reviewFollowUpStatus === "sending") {
        await markReviewState(ctx, row.bookingId, {
          reviewFollowUpStatus: "suppressed",
          reviewFollowUpReason: "notice_no_longer_applicable",
          remindedReview: true,
        });
      }
    }
    return false;
  }
  if(row.attempts>=MAX_ATTEMPTS){await ctx.db.patch(id,{state:"failed",updatedAt:now,lastError:"Delivery attempts exhausted; requires support"});await flagFailure(ctx,row);if(row.kind==="review")await markReviewState(ctx,row.bookingId,{reviewFollowUpStatus:"failed",reviewFollowUpReason:"email_failed"});return false;}
  const generation=row.generation+1;
  const privateVerification=!row.transport&&!row.payloadStorageId&&row.attempts===0&&row.state==="pending"&&["paid_verification","verification_reminder"].includes(row.kind)&&process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED==="true"&&process.env.GMAIL_TRANSACTIONAL_ENABLED==="true";
  const transport=row.transport??(privateVerification?"gmail":["cancellation_choice","paid_verification","verification_reminder"].includes(row.kind)||row.attempts>0||row.state==="sending"?"resend":process.env.GMAIL_TRANSACTIONAL_ENABLED==="true"?"gmail":"resend");
  await ctx.db.patch(id,{state:"sending",transport,...(privateVerification?{privateVerificationPayloadVersion:1 as const}:{}),attempts:row.attempts+1,generation,dueAt:now+LEASE_MS,updatedAt:now,...(isVerifiedConfirmation(row)&&(row.state==="pending"||!row.payloadStorageId)?{confirmationSendStartedGeneration:0}:{})});
  await ctx.scheduler.runAfter(0,internal.rentalEmailMail.deliver,{deliveryId:id,generation});return true;
}
export const dispatchOne=internalMutation({args:{deliveryId:v.id("rental_email_deliveries")},handler:async(ctx,a)=>dispatch(ctx,a.deliveryId)});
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
export const dispatchDue=internalMutation({args:{},handler:async ctx=>{
  let dispatched=0;
  for(const state of ["pending","sending"] as const){
    const rows=await ctx.db.query("rental_email_deliveries").withIndex("by_state_due",q=>q.eq("state",state).lte("dueAt",Date.now())).take(20);
    for(const row of rows)if(await dispatch(ctx,row._id))dispatched++;
  }return {dispatched};
}});
export const ready=internalQuery({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.deliveryId);
  return row && row.state === "sending" && row.generation===a.generation && row.dueAt>Date.now() && await current(ctx,row) ? row : null;
}});
export const beginConfirmationSend=internalMutation({
  args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},
  handler:async(ctx,a)=>{
    const row=await ctx.db.get(a.deliveryId);
    if(!row||row.state!=="sending"||row.generation!==a.generation||row.dueAt<=Date.now()||!isVerifiedConfirmation(row))return "stale" as const;
    if((row.confirmationSendStartedGeneration??0)>0)return "busy" as const;
    if(!await current(ctx,row))return "stale" as const;
    await ctx.db.patch(row._id,{confirmationSendStartedGeneration:a.generation});
    return "started" as const;
  },
});
export const deferReviewIfNotDueForDelivery=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId);
 if(!row||row.state!=="sending"||row.generation!==a.generation)return false;
 return deferReviewIfNotDue(ctx,row);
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
export const finish=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),result:v.union(v.literal("sent"),v.literal("retry"),v.literal("skipped"),v.literal("uncertain")),providerMessageId:v.optional(v.string()),noticeSubject:v.optional(v.string()),noticeMessageId:v.optional(v.string()),noticeTransport:v.optional(v.union(v.literal("gmail"),v.literal("resend"))),gmailMessageId:v.optional(v.string()),gmailThreadId:v.optional(v.string()),gmailRfcMessageId:v.optional(v.string())},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.deliveryId);
  if(!row || row.state!=="sending" || row.generation!==a.generation || row.dueAt<=Date.now())return false;
  // A concurrent action observing stale inputs must not erase the worker
  // that already crossed the provider-send boundary.
  if(a.result==="skipped" && isVerifiedConfirmation(row) && (row.confirmationSendStartedGeneration??0)>0)return false;
  if(a.result==="skipped" && row.confirmationSendStartedGeneration===undefined && row.payloadStorageId &&
      await confirmationScheduleChanged(ctx,row))a={...a,result:"uncertain"};
  const now=Date.now(),failed=a.result==="retry" && row.attempts>=MAX_ATTEMPTS;
  if(a.result==="skipped"&&row.payloadStorageId)await ctx.storage.delete(row.payloadStorageId);
  if(a.result==="sent"&&row.kind==="cancellation_choice"){
    const booking=await ctx.db.get(row.bookingId),offer=booking?.cancellationDecision?.operatorOfferId?await ctx.db.get(booking.cancellationDecision.operatorOfferId):null;
    if(offer?.emailDeliveryId===row._id&&offer.state==="email_pending"&&offer.choiceLinkVersion===2&&offer.choiceDeadline===undefined)await ctx.db.patch(offer._id,{choiceDeadline:now+7*86400000,updatedAt:now});
  }
  await ctx.db.patch(row._id,{state:a.result==="retry"?(failed?"failed":"pending"):a.result,
    updatedAt:now,sentAt:a.result==="sent"?now:undefined,...(a.result==="skipped"?{payloadStorageId:undefined}:{}),
    ...(a.result==="retry"&&isVerifiedConfirmation(row)?{confirmationSendStartedGeneration:0}:{}),
    dueAt:a.result==="retry"?now+Math.min(6*60,2**(row.attempts-1))*60_000:now,
    ...(a.result==="sent"?acceptedProviderFields(row,a,now):{}),
    lastError:a.result==="retry"?(failed?"Delivery attempts exhausted; requires support":"Transport did not accept email"):a.result==="uncertain"?"Provider may have accepted this email; check delivery before retrying.":undefined});
  if(row.kind==="review")await markReviewState(ctx,row.bookingId,{reviewFollowUpStatus:a.result==="sent"?"sent":a.result==="skipped"?"suppressed":a.result==="uncertain"||failed?"failed":"sending",
    remindedReview:a.result==="sent"||a.result==="skipped",reviewFollowUpSentAt:a.result==="sent"?now:undefined,
    reviewFollowUpReason:a.result==="retry"?(failed?"email_failed":"email_retry"):a.result==="uncertain"?"delivery_uncertain":a.result==="skipped"?"notice_no_longer_applicable":undefined});
  if(a.result==="sent" && row.kind==="pickup_reminder" && !row.reminderDay)await ctx.db.patch(row.bookingId,{remindedPickup:true});
  if(a.result==="sent" && row.kind==="return_reminder" && !row.reminderDay)await ctx.db.patch(row.bookingId,{remindedReturn:true});
  if(a.result==="skipped"){await replaceStaleVerificationNotice(ctx,row);await flagRefundContactChange(ctx,row);}
  if(a.result==="uncertain")await flagUncertain(ctx,row);
  if(failed)await flagFailure(ctx,row);
  if(a.result==="sent"&&a.noticeSubject&&["paid_verification","verification_reminder"].includes(row.kind))await ctx.scheduler.runAfter(0,internal.emailInbox.recordVerificationNotice,{deliveryId:row._id,subject:a.noticeSubject,...(a.noticeMessageId?{messageId:a.noticeMessageId}:{}),...(a.noticeTransport?{transport:a.noticeTransport}:{})});
  return true;
}});

/** Lease provider checks so a transient action failure is recovered by cron. */
export const checkProviderDue=internalMutation({args:{},handler:async ctx=>{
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
 const failed=["bounced","suppressed","failed","complained"].includes(a.status);
 const providerAccepted=a.status==="sent";
 const delivered=["delivered","opened","clicked"].includes(a.status)||row.providerDeliveryStatus==="delivered";
 const expired=now-(row.sentAt??now)>=24*60*60_000;
 const done=failed||expired,notify=failed||(!delivered&&expired);
 await ctx.db.patch(row._id,{providerDeliveryStatus:failed?a.status:providerAccepted?"sent":delivered?"delivered":expired?"unconfirmed":"accepted",providerCheckDueAt:done?undefined:now+(delivered?60:15)*60_000,...(a.messageId?{providerRfcMessageId:a.messageId}:{}),updatedAt:now});
 if(a.messageId){
  let mirrored=await ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",`rental-email:${row._id}`)).first();
  if(!mirrored&&["paid_verification","verification_reminder"].includes(row.kind))mirrored=await ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",`rental-notice:${row._id}`)).first();
  if(mirrored&&!mirrored.messageId)await ctx.db.patch(mirrored._id,{messageId:a.messageId});
 }
 if(notify){
  const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
  const failureDetail:Record<string,string>={bounced:"The recipient's mail server rejected the email.",suppressed:"The email provider blocked delivery because of an earlier problem with this address.",failed:"The email provider could not send the message.",complained:"The recipient marked the email as spam."};
  await queueOwnerNotification(ctx,{eventKey:`rental-email-provider:${row._id}:${failed?"failure":delivered?"delivered":"unconfirmed"}`,kind:failed||(expired&&!delivered)?"email_failure":"email_sent",...(account?{accountId:account._id}:{}),bookingId:row.bookingId,
   title:a.status==="complained"?"Booking email marked as spam":failed?"Booking email could not be delivered":"Booking email delivery needs checking",
   body:failed?`${failureDetail[a.status]} Contact the renter another way.`:"Delivery could not be confirmed. Check the email before relying on it."});
 }
 return true;
}});

/** Attach the immutable prepared message before any provider send. */
export const prepare=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number(),storageId:v.id("_storage"),recipientEmail:v.string(),promotional:v.optional(v.boolean()),cleanReturnRequired:v.optional(v.boolean()),reminderSnapshot:v.optional(v.string())},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.deliveryId);
 if(!row || row.state!=="sending" || row.generation!==a.generation || row.dueAt<=Date.now() || !await current(ctx,row))return null;
 const booking=await ctx.db.get(row.bookingId),account=await accountForRental(ctx,booking);
 if(a.recipientEmail!==(account?.email ?? (["paid_verification","verification_reminder"].includes(row.kind)?await paidVerificationRecipient(ctx,booking):null) ?? (booking?.accountId ? null : booking?.guestEmail)))return null;
 if(row.payloadStorageId)return row.payloadStorageId;
 const isReminder=row.kind==="pickup_reminder"||row.kind==="return_reminder";
 if(isReminder&&(!booking||!a.reminderSnapshot||a.reminderSnapshot!==reminderSchedule(booking,row.kind as "pickup_reminder"|"return_reminder",row.reminderDay,await reminderReceipts(ctx,row.bookingId))))return null;
 await ctx.db.patch(row._id,{payloadStorageId:a.storageId,recipientEmail:a.recipientEmail,preparedPromotional:a.promotional,preparedCleanReturnRequired:a.cleanReturnRequired,...(isReminder?{reminderSchedule:a.reminderSnapshot}:{}),updatedAt:Date.now()});return a.storageId;
}});

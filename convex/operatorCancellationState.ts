import { rentalControlsSnapshot } from "./lib/rentalControlsSnapshot";
import {internalMutation,internalQuery,query,mutation} from "./_generated/server";
import { internalMutation as fencedInternalMutation } from "./fencedMutations";
import {rentalRefundBlocksNewOperation} from "./lib/rentalRefundFence";
import {hasBlockingRentalOperation} from "./lib/rentalOperationFence";
import {assertCancellationInventoryRowsResolved} from "./lib/cancellationInventory";
import { assertActiveItemSwapReady, assertSwapStockReconciled, expireUnacceptedItemSwap } from "./lib/swapStockFence";
import {v,ConvexError} from "convex/values";
import {accountForRental} from "./lib/rentalAccount";
import {postRentalMessage} from "./lib/rentalChat";
import {verificationPickupInstants} from "../shared/rentalWindow";
import {OPERATOR_CANCEL_EMAIL_REVIEW_REASON,OPERATOR_CANCEL_GRACE_MS,operatorCancellationCreditAllowed,operatorCancellationOptions} from "../shared/operatorCancellationCredit";
import {queueRentalEmail} from "./lib/rentalEmailQueue";
import {queueRmv2Sync} from "./lib/rmv2SyncQueue";
import {resolveCheckoutStockReviewAlert,resolveVerificationStockReviewAlert} from "./lib/checkoutStockReviewAlert";
import {queueOwnerNotification} from "./lib/adminPush";
import {assertAdmin,checkAdminToken} from "./adminAuth";
import { bumpVerificationRetentionRevision } from "./lib/verificationRetentionRevision";
import { checkoutCreditSpentPence, creditKind, isGbpCredit } from "./lib/checkoutCredit";
const money=v.object({cashRemainingPence:v.number(),securityRemainingPence:v.number(),spentCreditPence:v.number()});
export const ownerStatus=query({args:{token:v.string(),bookingId:v.id("bookings"),readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 if(!checkAdminToken(a.token))throw Error("Unauthorized");
 const row=await ctx.db.query("operator_cancellation_offers").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).unique();
 return row?{id:row._id,state:row.state,decisionAfter:row.decisionAfter,choiceDeadline:row.choiceDeadline??null,choice:row.choice??null}:null;
}});
export const resumeAdmin=mutation({args:{token:v.string(),offerId:v.id("operator_cancellation_offers"),confirmed:v.boolean(),expectedChoice:v.union(v.literal("credit"),v.literal("refund"),v.null())},handler:async(ctx,a)=>{
 await assertAdmin(ctx,a.token,"operatorCancellationState.resumeAdmin");if(!a.confirmed)throw Error("Confirm resuming this recorded cancellation first.");
 const row=await ctx.db.get(a.offerId),now=Date.now();if(!row||row.state!=="review")throw Error("This cancellation does not need manual recovery.");
 if((row.choice??null)!==a.expectedChoice)throw Error("The cancellation choice changed. Review it again before resuming.");
 const account=await ctx.db.get(row.accountId),booking=await ctx.db.get(row.bookingId);
 if(!account||booking?.cancellationDecision?.operatorOfferId!==row._id)throw Error("The cancellation ownership changed.");
 const creditInvalidated=row.choice==="credit"&&!operatorCancellationCreditAllowed(account,row);
 const recovery=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",row.bookingId)).unique();
 if(creditInvalidated&&(booking.cancellationDecision?.quote||recovery))throw Error("The settlement has already started. Review its existing payment record before resuming.");
 const choice=creditInvalidated?"refund":row.choice;
 if(choice)await ctx.db.patch(row._id,{state:"chosen",choice,dueAt:now,leaseUntil:0,attempts:0,lastError:undefined,updatedAt:now});
 else await ctx.db.patch(row._id,{state:"waiting",recipientEmail:account.email,choiceDeadline:undefined,emailDeliveryId:undefined,cashRemainingPence:undefined,securityRemainingPence:undefined,spentCreditPence:undefined,dueAt:Math.max(now,row.decisionAfter),leaseUntil:0,attempts:0,lastError:undefined,updatedAt:now});
 return {state:choice?"chosen":"waiting",...(creditInvalidated?{choice:"refund" as const}:{})};
}});
export const begin=fencedInternalMutation({args:{bookingId:v.id("bookings"),reason:v.string(),expectedSnapshot:v.optional(v.string())},handler:async(ctx,a)=>{
 if(a.expectedSnapshot!==undefined){
  const current=await ctx.db.get(a.bookingId);
  const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).take(101);
  if(!current||refunds.length>100||rentalControlsSnapshot(current,refunds)!==a.expectedSnapshot)throw Error("The rental changed. Review cancellation again before starting it.");
 }
 const prior=await ctx.db.query("operator_cancellation_offers").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).unique();if(prior)return prior;
 if(process.env.CANCELLATION_PROTECTION_POLICY_ENABLED!=="true")throw Error("Cancellation protection is not enabled.");
 const b=await ctx.db.get(a.bookingId),account=await accountForRental(ctx,b),now=Date.now();
 if(!b||b.status!=="confirmed"||!account||!b.lineItems.length||b.pickedUpAt)throw Error("A paid, unstarted direct rental with a permanent account is required.");
 const totalPence=Math.round(b.total*100),creditApplied=b.creditApplied??0,membershipApplied=b.membershipCreditApplied??0,creditPence=Math.round(creditApplied*100),membershipPence=Math.round(membershipApplied*100);
 if(!Number.isFinite(b.total)||!Number.isSafeInteger(totalPence)||totalPence<0||Math.abs(b.total*100-totalPence)>1e-7||!Number.isFinite(creditApplied)||!Number.isSafeInteger(creditPence)||creditPence<0||Math.abs(creditApplied*100-creditPence)>1e-7||!Number.isFinite(membershipApplied)||!Number.isSafeInteger(membershipPence)||membershipPence<0||membershipPence>creditPence||Math.abs(membershipApplied*100-membershipPence)>1e-7)throw Error("The rental amounts need reconciliation before cancellation.");
 let creditOnlyReceipt=!b.stripePaymentIntentId&&Number.isSafeInteger(b.checkoutPaidAt)&&b.checkoutPaidAt!>0&&b.checkoutPaymentStatus==="no_payment_required"&&b.checkoutPaymentAmountPence===0&&b.checkoutExpectedAmountPence===0&&b.checkoutPaymentCurrency?.toUpperCase()==="GBP"&&b.checkoutCreditState==="spent";
 if(creditOnlyReceipt){
  const spent=checkoutCreditSpentPence(b),membership=b.membershipCreditApplied??0,membershipPence=Math.round(membership*100),seen=new Set<string>();
  creditOnlyReceipt=spent>0&&Number.isFinite(membership)&&Number.isSafeInteger(membershipPence)&&membershipPence>=0&&membershipPence<=spent&&Math.abs(membership*100-membershipPence)<1e-7&&Array.isArray(b.creditAllocations)&&b.creditAllocations.length<=500;
  let allocated=0;
  if(creditOnlyReceipt)for(const allocation of b.creditAllocations!){
   const amount=Math.round(allocation.amount*100),id=String(allocation.creditId),source=await ctx.db.get(allocation.creditId);
   if(seen.has(id)||!Number.isFinite(allocation.amount)||!Number.isSafeInteger(amount)||amount<=0||Math.abs(allocation.amount*100-amount)>1e-7||!source||String(source.accountId)!==String(account._id)||!isGbpCredit(source)||creditKind(source)!==allocation.kind){creditOnlyReceipt=false;break;}
   seen.add(id);allocated+=amount;if(!Number.isSafeInteger(allocated)){creditOnlyReceipt=false;break;}
  }
  creditOnlyReceipt=creditOnlyReceipt&&allocated===spent-membershipPence;
 }
 if((b.currency??"GBP").toUpperCase()!=="GBP"||!b.stripePaymentIntentId&&(b.total>0||(b.creditApplied??0)!==0)&&!creditOnlyReceipt)throw Error("The original GBP rental payment needs review.");
 const reservations=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",b._id)).take(501);
 if(reservations.length>500||reservations.some(r=>r.source!=="site"))throw Error("Only direct website rental stock can be cancelled here.");
 await assertCancellationInventoryRowsResolved(ctx,reservations);
 if(hasBlockingRentalOperation(b,{ownSwapId:b.activeItemSwapId})||["starting","processing"].includes(b.depositHoldRenewalStatus??""))throw Error("Finish the active rental operation first.");
 await assertSwapStockReconciled(ctx, b._id, undefined, true);
 await assertActiveItemSwapReady(ctx,b,true);
 const pickups=verificationPickupInstants(b);
 if(!pickups?.length)throw Error("Pickup times need review before cancelling this rental as unstarted.");
 const pickupAt=Math.min(...pickups);
 if(pickupAt<=now)throw Error("The rental has already reached its pickup time.");
 const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",b._id)).take(101);
 if(refunds.length>100||refunds.some(rentalRefundBlocksNewOperation))throw Error("Finish or review the existing refund first.");
 const expiredProposal=b.activeItemSwapId?await expireUnacceptedItemSwap(ctx,b):null;
 const id=await ctx.db.insert("operator_cancellation_offers",{bookingId:b._id,accountId:account._id,recipientEmail:account.email,reason:a.reason.trim().slice(0,400)||"DB Cinema cancellation",state:"waiting",cancelledAt:now,decisionAfter:now+OPERATOR_CANCEL_GRACE_MS,pickupAt,dueAt:now+OPERATOR_CANCEL_GRACE_MS,generation:0,attempts:0,leaseUntil:0,restrictionRevisionAtStart:account.restrictionRevision??0,updatedAt:now});
 await ctx.db.patch(b._id,{status:"cancelled",cancelledAt:now,adminCancellationReason:a.reason.trim().slice(0,400),accountId:account._id,cancellationDecision:{kind:"full_refund",createdAt:now,operatorOfferId:id}});
 await bumpVerificationRetentionRevision(ctx,{...b,accountId:account._id});
 if(expiredProposal)await postRentalMessage(ctx,{accountId:account._id,bookingId:b._id,sender:"system",text:"The pending equipment-change offer closed when the rental was cancelled. Your original confirmed items and price were unchanged."});
 for(const r of reservations){if(r.extensionRequestId!==undefined||r.externalRef!==undefined)continue;if(r.status==="hold")await ctx.db.delete(r._id);else if(r.status!=="cancelled")await ctx.db.patch(r._id,{status:"cancelled"});}
 await resolveCheckoutStockReviewAlert(ctx,b._id);
 await resolveVerificationStockReviewAlert(ctx,b._id);
 await queueOwnerNotification(ctx,{eventKey:`operator-cancel-start:${id}`,kind:"booking_cancelled",accountId:account._id,bookingId:b._id,title:"Rental cancelled · settlement waiting",body:"The one-hour account decision window has started. No refund or account credit has been issued."});
 await queueRmv2Sync(ctx,b._id);
 return ctx.db.get(id);
}});
export const byId=internalQuery({args:{offerId:v.id("operator_cancellation_offers")},handler:async(ctx,a)=>{
 const offer=await ctx.db.get(a.offerId);if(!offer)return null;const account=await ctx.db.get(offer.accountId),booking=await ctx.db.get(offer.bookingId);return {offer,account,booking};
}});
export const due=internalQuery({args:{},handler:async(ctx)=>ctx.db.query("operator_cancellation_offers").withIndex("by_due",q=>q.gt("dueAt",0).lte("dueAt",Date.now())).take(20)});
export const claim=internalMutation({args:{offerId:v.id("operator_cancellation_offers")},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.offerId),now=Date.now();if(!row||row.dueAt==null||row.dueAt>now||row.leaseUntil>now||["settled","review"].includes(row.state))return null;
 const generation=row.generation+1;await ctx.db.patch(row._id,{generation,attempts:row.attempts+1,leaseUntil:now+120000,dueAt:now+120000,updatedAt:now});return {...row,generation};
}});
export const prepare=internalMutation({args:{offerId:v.id("operator_cancellation_offers"),generation:v.number(),amounts:money},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.offerId),now=Date.now();if(!row||row.generation!==a.generation||row.leaseUntil<=now||row.state!=="waiting")return null;
 if(now<row.decisionAfter)throw Error("The one-hour decision window is still open.");
 operatorCancellationOptions(a.amounts);
 const b=await ctx.db.get(row.bookingId),account=await ctx.db.get(row.accountId);
 if(!account||!b||b.cancellationDecision?.operatorOfferId!==row._id)throw new ConvexError({code:"OPERATOR_CANCELLATION_REVIEW",message:"The cancellation account or rental changed."});
 if(!operatorCancellationCreditAllowed(account,row)){await ctx.db.patch(row._id,{...a.amounts,state:"chosen",choice:"refund",choiceAt:now,dueAt:now,leaseUntil:0,updatedAt:now});return {refundOnly:true};}
 if(account.email!==row.recipientEmail)throw new ConvexError({code:"OPERATOR_CANCELLATION_REVIEW",message:"The recipient changed. Review the account before sending the cancellation choice."});
 const emailDeliveryId=await queueRentalEmail(ctx,row.bookingId,"cancellation_choice");
 await ctx.db.patch(row._id,{...a.amounts,state:"email_pending",choiceDeadline:undefined,choiceLinkVersion:2,emailDeliveryId,dueAt:now+60000,attempts:0,leaseUntil:0,updatedAt:now});return {refundOnly:false};
}});
export const advance=internalMutation({args:{offerId:v.id("operator_cancellation_offers"),generation:v.number()},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.offerId),now=Date.now();if(!row||row.generation!==a.generation||row.leaseUntil<=now)return null;
 if(row.state!=="email_pending"&&row.state!=="offered")return null;
 const account=await ctx.db.get(row.accountId);
 if(!operatorCancellationCreditAllowed(account,row)){
  await ctx.db.patch(row._id,{state:"chosen",choice:"refund",choiceAt:now,dueAt:now,leaseUntil:0,updatedAt:now});
  return ctx.db.get(row._id);
 }
 const email=row.emailDeliveryId?await ctx.db.get(row.emailDeliveryId):null;
 if(email?.state==="sent"&&!['bounced','suppressed','failed','complained'].includes(email.providerDeliveryStatus??'')&&row.choiceDeadline){
  if(now>=(row.choiceDeadline??Infinity))await ctx.db.patch(row._id,{state:"chosen",choice:"refund",choiceAt:now,dueAt:now,leaseUntil:0,updatedAt:now});
  else await ctx.db.patch(row._id,{state:"offered",dueAt:row.choiceDeadline,attempts:0,leaseUntil:0,updatedAt:now});
 }else if(!email||["failed","skipped","uncertain"].includes(email.state)||email.state==="sent"){
  await ctx.db.patch(row._id,{state:"review",dueAt:undefined,leaseUntil:0,lastError:OPERATOR_CANCEL_EMAIL_REVIEW_REASON,updatedAt:now});
  await queueOwnerNotification(ctx,{eventKey:`operator-cancel-email-review:${row._id}:${a.generation}`,kind:"email_failure",accountId:row.accountId,bookingId:row.bookingId,title:"Cancellation email needs review",body:"Check the cancellation email before retrying. The renter’s refund or credit is still pending."});
 }else await ctx.db.patch(row._id,{dueAt:now+60000,leaseUntil:0,updatedAt:now});
 return ctx.db.get(row._id);
}});
export const choose=internalMutation({args:{offerId:v.id("operator_cancellation_offers"),choice:v.union(v.literal("refund"),v.literal("credit")),recipientEmail:v.string()},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.offerId),now=Date.now();if(!row||row.recipientEmail!==a.recipientEmail)throw Error("This cancellation link is invalid.");
 const account=await ctx.db.get(row.accountId),creditAllowed=operatorCancellationCreditAllowed(account,row);
 if(row.choice){
  if(row.choice===a.choice&&!(row.choice==="credit"&&!creditAllowed))return row;
  if(row.choice==="credit"&&!creditAllowed&&a.choice==="refund"){
   const booking=await ctx.db.get(row.bookingId),recovery=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",row.bookingId)).unique();
   if(booking?.cancellationDecision?.quote||recovery)throw Error("The settlement already started and needs team review.");
   await ctx.db.patch(row._id,{state:"chosen",choice:"refund",choiceAt:now,dueAt:now,leaseUntil:0,updatedAt:now});return ctx.db.get(row._id);
  }
  if(row.choice!==a.choice)throw Error("A different settlement was already selected.");
  throw Error("Account credit is no longer available. The original-payment refund is the only choice.");
 }
 const email=row.emailDeliveryId?await ctx.db.get(row.emailDeliveryId):null;
 if(!account||account.email!==row.recipientEmail||email?.state!=="sent"||!["email_pending","offered"].includes(row.state)||now>=(row.choiceDeadline??0))throw Error("This choice is not currently available. Contact the team.");
 if(a.choice==="credit"&&!creditAllowed)throw Error("Only the original-payment refund is available for this account.");
 await ctx.db.patch(row._id,{state:"chosen",choice:a.choice,choiceAt:now,dueAt:now,leaseUntil:0,updatedAt:now});return ctx.db.get(row._id);
}});
export const finishAttempt=internalMutation({args:{offerId:v.id("operator_cancellation_offers"),generation:v.number(),complete:v.boolean(),review:v.optional(v.boolean())},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.offerId);if(!row||row.generation!==a.generation||row.state==="settled")return;
 const now=Date.now(),review=a.review||row.attempts>=8;
 await ctx.db.patch(row._id,{state:a.complete?"settled":review?"review":row.state,dueAt:a.complete||review?undefined:now+Math.min(30,2**Math.min(row.attempts,5))*60000,leaseUntil:0,updatedAt:now,lastError:review?"Cancellation settlement needs manual review; no repeated automatic execution.":undefined});
 if(review&&!a.complete){const job=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",row.bookingId)).unique();if(job&&job.status!=="succeeded")await ctx.db.patch(job._id,{status:"attention",retryAt:undefined,leaseUntil:0,updatedAt:now});}
 if(review)await queueOwnerNotification(ctx,{eventKey:`operator-cancel-review:${row._id}`,kind:"booking_cancelled",accountId:row.accountId,bookingId:row.bookingId,title:"Cancellation settlement needs attention",body:"Open the rental and review the recorded choice and provider receipts before resuming."});
}});

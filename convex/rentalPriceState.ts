import {query,mutation,internalQuery,internalMutation,type MutationCtx} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import {rentalRefundBlocksNewOperation} from "./lib/rentalRefundFence";
import {hasBlockingRentalOperation} from "./lib/rentalOperationFence";
import {v} from "convex/values";
import {paginationOptsValidator} from "convex/server";
import {hasRentalFinanceReadAccess,assertRentalFinanceWriteAccess} from "./lib/adminRentalFinanceAccess";
import {accountForToken,ownedBooking,postRentalMessage} from "./lib/rentalChat";
import {accountForRental, hasVerifiedRentalEmail} from "./lib/rentalAccount";
import { queueRentalEmail } from "./lib/rentalEmailQueue";
import {rentalControlsSnapshot} from "./lib/rentalControlsSnapshot";
import {confirmedRentalRefundPence} from "./lib/rentalPaymentPlan";
import {rentalPriceChange} from "../shared/rentalPriceChange";
import {queueRmv2Sync} from "./lib/rmv2SyncQueue";
import {rentalRevenueSnapshot,queueChangedRentalRevenue} from "./lib/rentalRevenueSync";
import {depositReturnReceipt} from "./lib/depositReturnReceipt";
import {internal} from "./_generated/api";
import {rentalVerificationSourceAllowed} from "./lib/renterRentalActionGate";
import {queueOwnerNotification} from "./lib/adminPush";
import {approvedStripeCheckoutUrl} from "../src/lib/chatLinks";
import {requirePriceRefundRecovery} from "./lib/priceRefundRecovery";
import {stripeApprovalLink} from "../shared/stripeApprovalLink";
import { confirmedPriceAdjustmentCharge } from "./lib/priceAdjustmentSettlement";
import { postedPriceAdjustmentInvoice } from "./priceAdjustmentInvoice";
import { priceAdjustmentInvoiceNumber, type PriceAdjustmentInvoice } from "../shared/priceAdjustmentInvoice";
import { agreementRequestFingerprint, readAgreementSnapshot } from "../shared/rentalAgreement";
import { initialInvoiceSnapshot } from "./lib/initialInvoiceSnapshot";
import { legacyInvoiceCanUseCurrentBooking } from "./lib/legacyInvoiceEvidence";
import { expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./lib/cleanCompletedRental";
import { assertAdminGafferRentalScope } from "./adminGafferScope";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const originalInvoiceReview = "Original invoice evidence unavailable.";
const adjustmentInvoiceReview = "Original invoice is on file. The supplementary invoice needs checking.";

/** Freeze the unchanged signed booking before any price mutation, without relying
 * on current listing data or constructing originals for changed rentals. */
async function freezeOriginalInvoice(ctx: Pick<MutationCtx, "db">, booking: Doc<"bookings">) {
  if (booking.invoiceSnapshot) return booking.invoiceSnapshot;
  if (booking.depositRefunded || (booking.depositRefundAmount ?? 0) !== 0 ||
      (booking.depositKept ?? 0) !== 0 || (booking.refundAmount ?? 0) !== 0 ||
      booking.cancellationDecision || booking.returnDecision || booking.creditIssuedId) return undefined;
  const agreement = readAgreementSnapshot(booking.agreementSnapshot);
  const signed = agreement?.particulars;
  const totalPence = Math.round(booking.total * 100);
  if (!agreement || !signed || agreement.acceptedAt !== booking.agreementSignedAt || agreement.signer !== booking.agreementName?.trim() ||
      !Number.isSafeInteger(agreement.acceptedAt) || agreement.acceptedAt <= 0 ||
      !Number.isSafeInteger(totalPence) || totalPence < 0 || !Number.isFinite(signed.total) ||
      Math.round(signed.total * 100) !== totalPence ||
      typeof signed.customerName !== "string" || !signed.customerName.trim() ||
      typeof signed.email !== "string" || !signed.email.trim() || signed.email !== booking.guestEmail?.trim().toLowerCase() ||
      signed.currency !== booking.currency || booking.currency !== "GBP" ||
      signed.fulfilment !== booking.fulfilment || signed.address !== (booking.address ?? null) ||
      signed.pickupTime !== booking.pickupTime || signed.returnTime !== booking.returnTime ||
      signed.subtotal !== booking.subtotal || signed.discount !== (booking.discount ?? 0) ||
      signed.deliveryFee !== (booking.deliveryFee ?? 0) || signed.creditApplied !== (booking.creditApplied ?? 0) ||
      signed.securityPayment !== booking.depositAmount || signed.securityHold !== (booking.depositHoldAmount ?? 0) ||
      !signed.lineItems.length || agreementRequestFingerprint(signed.lineItems) !== agreementRequestFingerprint(booking.lineItems)) return undefined;
  const reconciledPence = Math.round(((booking.sameDayFee ?? 0) + signed.subtotal + signed.deliveryFee +
    signed.securityPayment - signed.discount - signed.creditApplied) * 100);
  if (reconciledPence !== totalPence) return undefined;

  const settledAt = booking.checkoutPaidAt ?? booking.paidConfirmedAt;
  if (settledAt === undefined || !Number.isSafeInteger(settledAt) || settledAt < agreement.acceptedAt || settledAt > Date.now()) return undefined;
  const originalIntent = /^pi_[A-Za-z0-9_]+$/.test(booking.stripePaymentIntentId ?? "");
  if (booking.checkoutPaymentStatus !== undefined || booking.checkoutPaymentAmountPence !== undefined || booking.checkoutPaymentCurrency !== undefined) {
    const expected = expectedCheckoutPaymentPence(booking);
    if (expected < totalPence || booking.checkoutPaymentAmountPence !== expected || !hasCheckoutPaymentProof(booking, expected) ||
        (expected > 0 ? !originalIntent : !!booking.stripePaymentIntentId)) return undefined;
  } else if (!originalIntent || totalPence <= 0) {
    return undefined;
  }
  if (booking.retiredLineInstanceIds?.length || !await legacyInvoiceCanUseCurrentBooking(ctx, booking)) return undefined;
  const priorAdjustments = await ctx.db.query("rental_price_adjustments")
    .withIndex("by_booking", index => index.eq("bookingId", booking._id)).take(101);
  if (priorAdjustments.length > 100 || priorAdjustments.some(adjustment => adjustment.status === "applied")) return undefined;

  let snapshot;
  try {
    snapshot = initialInvoiceSnapshot(booking, signed.customerName, signed.email);
  } catch {
    // Malformed legacy invoice data is a document issue, not a payment failure.
    return undefined;
  }
  await ctx.db.patch(booking._id, { invoiceSnapshot: snapshot });
  return snapshot;
}

async function state(ctx:any,bookingId:any,ownRequest?:any,settlingPaid=false){
 const b=await ctx.db.get(bookingId);
 if(!b||!["confirmed","active"].includes(b.status)||hasBlockingRentalOperation(b,{ownPriceAdjustmentId:ownRequest}))throw Error("Finish the current rental operation before changing its price.");
 if(!settlingPaid&&!await rentalVerificationSourceAllowed(ctx,b))throw Error("Verification source needs checking before changing the rental price.");
 const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).take(101);
 if(refunds.length>100||refunds.some(rentalRefundBlocksNewOperation))throw Error("Wait for the rental refund to settle before changing the price.");
 return {b,refunds,snapshot:rentalControlsSnapshot(b,refunds),refundedPence:confirmedRentalRefundPence(refunds)};
}
export async function assertCurrentRentalPriceProposal(ctx: any, proposal: Doc<"rental_price_adjustments">) {
 const s=await state(ctx,proposal.bookingId,proposal._id);
 const quote=rentalPriceChange(s.b.total,s.b.depositAmount??0,s.refundedPence,proposal.newTotal);
 if(quote.current!==proposal.currentTotal||quote.delta!==proposal.delta)throw Error("The original rental payment changed. Ask the team to review a fresh proposal.");
}
export const preview=query({args:{token:v.string(),bookingId:v.id("bookings"),newTotal:v.optional(v.number()),readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");
 const s=await state(ctx,a.bookingId,undefined,true);
 const deposit=s.b.depositAmount??0;
 const current=rentalPriceChange(s.b.total,deposit,s.refundedPence,0).current;
 const quote=rentalPriceChange(s.b.total,deposit,s.refundedPence,a.newTotal??current);
 if(quote.direction==="increase"&&!await rentalVerificationSourceAllowed(ctx,s.b))throw Error("Verification source needs checking before changing the rental price.");
 return {...quote,snapshot:s.snapshot,deposit};
}});
async function additionalPaymentReviewKey(snapshot: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
export const previewAdditionalPayment = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), additionalPence: v.number() },
  handler: async (ctx, args) => {
    if (!await hasRentalFinanceReadAccess(ctx, args.token)) throw Error("unauthorized");
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (!Number.isSafeInteger(args.additionalPence) || args.additionalPence <= 0) return null;
    try {
      const { b, refundedPence, snapshot } = await state(ctx, args.bookingId);
      const baseline = rentalPriceChange(b.total, b.depositAmount ?? 0, refundedPence, 0).current;
      const newTotalPence = Math.round(baseline * 100) + args.additionalPence;
      if (!Number.isSafeInteger(newTotalPence)) return null;
      const account = await accountForRental(ctx, b);
      if (!account || account._id !== args.accountId || account.blockedAt != null) return null;
      return { ...rentalPriceChange(b.total, b.depositAmount ?? 0, refundedPence, newTotalPence / 100), snapshot: await additionalPaymentReviewKey(snapshot) };
    } catch {
      return null;
    }
  },
});
export const propose=mutation({args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),newTotal:v.number(),expectedSnapshot:v.string(),confirmed:v.boolean(),note:v.optional(v.string()),renterNote:v.optional(v.string()),expectedAccountId:v.optional(v.id("accounts"))},handler:async(ctx,a)=>{
 await assertRentalFinanceWriteAccess(ctx,a.token,"rentalPriceState.propose");if(!a.confirmed||!a.expectedSnapshot||!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))throw Error("Review and confirm the new rental price first.");
 if(a.renterNote!==undefined&&a.renterNote.length>500)throw Error("The renter message must be 500 characters or fewer.");
 const renterNote=a.renterNote?.trim()||undefined;
 if(a.expectedAccountId)await assertAdminGafferRentalScope(ctx,{ token:a.token,bookingId:a.bookingId,accountId:a.expectedAccountId,includeArchive:false });
 const prior=await ctx.db.query("rental_price_adjustments").withIndex("by_request",q=>q.eq("bookingId",a.bookingId).eq("requestId",a.requestId)).unique();
 if(prior){
   const reviewKey = a.expectedAccountId ? await additionalPaymentReviewKey(prior.baseSnapshot) : prior.baseSnapshot;
   if(prior.newTotal!==a.newTotal||reviewKey!==a.expectedSnapshot||(prior.note??"")!==(a.note?.trim()??"")||(prior.renterNote??"")!==(renterNote??"")||a.expectedAccountId&&prior.accountId!==a.expectedAccountId)throw Error("This request belongs to a different price decision.");
   return prior._id;
 }
 const s=await state(ctx,a.bookingId);
 const reviewKey = a.expectedAccountId ? await additionalPaymentReviewKey(s.snapshot) : s.snapshot;
 if(reviewKey!==a.expectedSnapshot)throw Error("The rental changed after price review. Refresh and review again.");
 const quote=rentalPriceChange(s.b.total,s.b.depositAmount??0,s.refundedPence,a.newTotal);if(quote.direction!=="increase")throw Error("Use the rental refund control to decrease the price.");
 const account=await accountForRental(ctx,s.b);if(!account||account.blockedAt!=null||a.expectedAccountId&&account._id!==a.expectedAccountId)throw Error("The rental account is unavailable.");
 await freezeOriginalInvoice(ctx, s.b);
 const now=Date.now(),id=await ctx.db.insert("rental_price_adjustments",{bookingId:a.bookingId,accountId:account._id,requestId:a.requestId,baseSnapshot:s.snapshot,currentTotal:quote.current,newTotal:quote.newTotal,delta:quote.delta,note:a.note?.trim()||undefined,renterNote,status:"awaiting_acceptance",reconcileAfter:now+7*86400000,createdAt:now,updatedAt:now,expiresAt:now+7*86400000});
 await ctx.db.patch(a.bookingId,{activePriceAdjustmentId:id});
 await postRentalMessage(ctx,{accountId:account._id,bookingId:a.bookingId,sender:"system",text:`The team proposes a rental payment of £${quote.newTotal.toFixed(2)} (an additional £${quote.delta.toFixed(2)}). Your existing rental security terms are unchanged. Review and accept the proposal before paying; no extra money has been taken.${renterNote ? `\n\nMessage from the team: ${renterNote}` : ""}`,meta:{type:"rental_price_proposal",priceAdjustmentId:id}});
 await queueRmv2Sync(ctx,a.bookingId);return id;
}});
function priceRow(r:Doc<"rental_price_adjustments">,exposePayment:boolean,admin:boolean,booking:Doc<"bookings">|null){
 const safeUrl=r.sessionId?approvedStripeCheckoutUrl(r.paymentUrl, r.sessionId)??undefined:undefined;
 const originalNumber = booking?.invoiceSnapshot?.number;
 const document = booking ? postedPriceAdjustmentInvoice(booking,r) : null;
 const settlementNeedsReview = r.status==="applied"&&!confirmedPriceAdjustmentCharge(booking,r);
 const invoiceReview = admin && r.status === "applied" && !settlementNeedsReview && !document
   ? originalNumber ? adjustmentInvoiceReview : originalInvoiceReview : undefined;
 const refundAwaitingApproval = r.status === "refund_review" && r.refundReceipt?.status === "awaiting_approval";
 return {id:r._id,currentTotal:r.currentTotal,newTotal:r.newTotal,delta:r.delta,...(admin?{note:r.note}:{}),renterNote:r.renterNote,status:r.status,createdAt:r.createdAt,expiresAt:r.expiresAt,acceptedAt:r.acceptedAt,refundAwaitingApproval,settlementNeedsReview,invoiceReady:!!document,paymentUrl:exposePayment&&["accepted","awaiting_payment"].includes(r.status)?safeUrl:undefined,...(admin?{approvalUrl:r.refundReceipt?.status==="awaiting_approval"?stripeApprovalLink(r.refundReceipt.approvalUrl,r.refundReceipt.approvalRequestId):undefined,...(invoiceReview?{invoiceReview}:{}),...(settlementNeedsReview&&r.paymentIntentId?{settlementPaymentReference:r.paymentIntentId}:{})}: {})};
}
export const list=query({args:{token:v.string(),bookingId:v.id("bookings"),admin:v.optional(v.boolean()),adjustmentId:v.optional(v.id("rental_price_adjustments")),readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 let renterAccountId: Id<"accounts"> | undefined;
 let booking: Doc<"bookings"> | null;
 if(a.admin){
  if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");
  booking=await ctx.db.get(a.bookingId);
 }else{
  const account=await accountForToken(ctx,a.token);
  if(!account)throw Error("Please sign in.");
  booking=await ownedBooking(ctx,account,a.bookingId);
  renterAccountId=account._id;
 }
 const direct=a.adjustmentId?await ctx.db.get(a.adjustmentId):null;
 const rows=a.adjustmentId
  ? direct?.bookingId===a.bookingId?[direct]:[]
  : await ctx.db.query("rental_price_adjustments").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).order("desc").take(30);
 const serverNow = Date.now();
 return Promise.all(rows.filter(r=>a.admin||r.accountId===renterAccountId).map(async r=>{
  let proposalNeedsReview=false;
  if(!a.admin&&["awaiting_acceptance","accepted","awaiting_payment"].includes(r.status)&&r.expiresAt>serverNow){
   if(booking?.activePriceAdjustmentId!==r._id)proposalNeedsReview=true;
   else try{await assertCurrentRentalPriceProposal(ctx,r)}catch{proposalNeedsReview=true}
  }
  return {...priceRow(r,!!a.admin||!proposalNeedsReview&&r.expiresAt>serverNow,!!a.admin,booking),serverNow,proposalNeedsReview};
 }));
}});
export const adminHistory=query({args:{token:v.string(),bookingId:v.id("bookings"),paginationOpts:paginationOptsValidator},handler:async(ctx,a)=>{
 if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");
 if(!Number.isInteger(a.paginationOpts.numItems)||a.paginationOpts.numItems<1||a.paginationOpts.numItems>30)throw Error("Invalid price history page size.");
 const result=await ctx.db.query("rental_price_adjustments").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).order("desc").paginate(a.paginationOpts);
 const booking = await ctx.db.get(a.bookingId);
 return {...result,page:result.page.map(r=>priceRow(r,true,true,booking))};
}});
export const adminOrphanRefunds=query({args:{token:v.string(),status:v.union(v.literal("refund_pending"),v.literal("refund_review")),paginationOpts:paginationOptsValidator},handler:async(ctx,a)=>{
 if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");
 if(!Number.isInteger(a.paginationOpts.numItems)||a.paginationOpts.numItems<1||a.paginationOpts.numItems>30)throw Error("Invalid refund review page size.");
 const result=await ctx.db.query("rental_price_adjustments").withIndex("by_status_due",q=>q.eq("status",a.status)).order("desc").paginate(a.paginationOpts);
 const rows=await Promise.all(result.page.map(async row=>({row,booking:await ctx.db.get(row.bookingId)})));
 return {...result,page:rows.filter(({booking})=>!booking).map(({row})=>({id:row._id,status:row.status,createdAt:row.createdAt}))};
}});
export const authorizeAdminWrite=internalMutation({args:{token:v.string(),operation:v.string()},handler:async(ctx,{token,operation})=>{
 await assertRentalFinanceWriteAccess(ctx,token,operation);
}});
export const accept=internalMutation({args:{token:v.string(),id:v.id("rental_price_adjustments"),expectedNewTotal:v.number(),expectedDelta:v.number()},handler:async(ctx,a)=>{
 const account=await accountForToken(ctx,a.token);const r=await ctx.db.get(a.id);if(!account||account.blockedAt!=null||!r||r.accountId!==account._id)throw Error("This price proposal is not available for your account.");
 const booking=await ownedBooking(ctx,account,r.bookingId);if(r.newTotal!==a.expectedNewTotal||r.delta!==a.expectedDelta)throw Error("The price proposal changed. Review it again.");
 if(r.status==="applied")return confirmedPriceAdjustmentCharge(booking,r)?r:{...r,status:"payment_review" as const};
 if(r.status==="payment_review")return r;if(!["awaiting_acceptance","accepted","awaiting_payment"].includes(r.status)||r.expiresAt<=Date.now())throw Error("This price proposal is closed or expired.");
 await assertCurrentRentalPriceProposal(ctx,r);
 if(booking.activePriceAdjustmentId!==r._id)throw Error("This price proposal is no longer current.");
 if(r.status!=="awaiting_acceptance")return r;
 const acceptedAt=Date.now(),acceptanceText=`I accept the revised rental payment of £${r.newTotal.toFixed(2)}, including an additional £${r.delta.toFixed(2)} to pay now. Existing dates, equipment and rental security terms, including any refundable deposit or saved-card permission, are unchanged. This is a separate rental payment, not a damage or late-fee collection.`;
 const patch={status:"accepted" as const,acceptedAt,acceptedEmail:account.email,acceptanceText,expiresAt:acceptedAt+45*60000,reconcileAfter:acceptedAt+5*60000,updatedAt:acceptedAt};await ctx.db.patch(r._id,patch);return {...r,...patch};
}});
export const context=internalQuery({args:{id:v.id("rental_price_adjustments")},handler:async(ctx,{id})=>{const r=await ctx.db.get(id);return r?{request:r,booking:await ctx.db.get(r.bookingId)}:null}});
export const authorizeNewSession=internalQuery({
 args:{id:v.id("rental_price_adjustments"),sessionId:v.optional(v.string())},
 handler:async(ctx,{id,sessionId})=>{
  const proposal=await ctx.db.get(id);
  if(!proposal||!proposal.acceptedAt||proposal.sessionId!==sessionId||
     !["accepted","awaiting_payment"].includes(proposal.status)||proposal.expiresAt<=Date.now())
   throw Error("The price payment changed. Review it again.");
  const booking=await ctx.db.get(proposal.bookingId);
  const owner=booking&&await accountForRental(ctx,booking);
  if(!booking||booking.activePriceAdjustmentId!==id||owner?._id!==proposal.accountId||owner.blockedAt!=null||
     owner.email.trim().toLowerCase()!==proposal.acceptedEmail?.trim().toLowerCase())
   throw Error("The rental or renter changed. Ask the team to check the original payment.");
  await assertCurrentRentalPriceProposal(ctx,proposal);
 },
});
export const refundRetry=internalQuery({args:{bookingId:v.id("bookings"),requestId:v.string(),newTotal:v.number()},handler:async(ctx,a)=>{const r=await ctx.db.query("rental_refunds").withIndex("by_request",q=>q.eq("requestId",a.requestId)).unique();if(!r)return null;if(r.bookingId!==a.bookingId||r.reason!==`Rental price adjusted to £${a.newTotal.toFixed(2)}`)throw Error("This refund request belongs to a different price decision.");return {amountPence:r.amountPence,reason:r.reason};}});
export const bindSession=internalMutation({args:{id:v.id("rental_price_adjustments"),sessionId:v.string(),url:v.string()},handler:async(ctx,a)=>{
 const url=approvedStripeCheckoutUrl(a.url, a.sessionId);if(!url)throw Error("The price payment link does not match its Stripe Checkout session.");
 const r=await ctx.db.get(a.id);if(!r||!["accepted","awaiting_payment","expired","withdrawn"].includes(r.status)||!r.acceptedAt)throw Error("The renter must accept this price first.");if(r.sessionId&&r.sessionId!==a.sessionId)throw Error("The original price payment cannot be replaced.");await ctx.db.patch(r._id,{sessionId:a.sessionId,paymentUrl:url,reconcileAfter:Date.now()+5*60000,reconcileAttempts:0,reconcileError:undefined,status:["expired","withdrawn"].includes(r.status)?r.status:"awaiting_payment",updatedAt:Date.now()});
}});
export const bindRecoveredSession=internalMutation({args:{id:v.id("rental_price_adjustments"),sessionId:v.string(),amountPence:v.number(),status:v.union(v.literal("paid"),v.literal("expired_unpaid"))},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r||!["accepted","awaiting_payment","payment_review","expired","withdrawn"].includes(r.status)||!r.acceptedAt||!/^cs_[A-Za-z0-9_]+$/.test(a.sessionId)||!Number.isSafeInteger(a.amountPence)||a.amountPence<=0||a.amountPence!==Math.round(r.delta*100))throw Error("The recovered price payment receipt needs review.");if(r.sessionId&&r.sessionId!==a.sessionId)throw Error("The original price payment cannot be replaced.");await ctx.db.patch(r._id,{sessionId:a.sessionId,paymentUrl:undefined,reconcileAfter:r.status==="payment_review"?undefined:Date.now()+5*60000,reconcileAttempts:0,reconcileError:undefined,status:["payment_review","expired","withdrawn"].includes(r.status)?r.status:"awaiting_payment",updatedAt:Date.now()});
}});
export const applyPaid=internalMutation({args:{id:v.id("rental_price_adjustments"),sessionId:v.string(),paymentIntentId:v.string(),amountPence:v.number()},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);
 if(!r)throw Error("Price proposal missing.");
 if(!/^pi_[A-Za-z0-9_]+$/.test(a.paymentIntentId)||!Number.isSafeInteger(a.amountPence)||a.amountPence<=0||a.amountPence!==Math.round(r.delta*100))throw Error("Paid price receipt mismatch.");
 if(r.status==="applied"){
  if(r.sessionId!==a.sessionId||r.paymentIntentId!==a.paymentIntentId)throw Error("Paid price receipt mismatch.");
  if(!confirmedPriceAdjustmentCharge(await ctx.db.get(r.bookingId),r))throw Error("The applied rental charge needs review.");
  return {bookingId:r.bookingId,applied:true,already:true};
 }
 if(!["awaiting_payment","payment_review"].includes(r.status)||!r.acceptedAt||!r.acceptanceText||r.sessionId!==a.sessionId||a.amountPence!==Math.round(r.delta*100))return {bookingId:r.bookingId,closed:true};
 const booking=await ctx.db.get(r.bookingId);if(!booking||!["confirmed","active"].includes(booking.status)||booking.activePriceAdjustmentId!==r._id||booking.returnDecision||booking.cancellationDecision)return {bookingId:r.bookingId,closed:true};
 const s=await state(ctx,r.bookingId,r._id,true);const baseline=rentalPriceChange(s.b.total,s.b.depositAmount??0,s.refundedPence,r.newTotal);if(baseline.current!==r.currentTotal||baseline.delta!==r.delta)return {bookingId:r.bookingId,closed:true};
 const start=Math.min(...s.b.lineItems.map((l:any)=>l.start)),end=Math.max(...s.b.lineItems.map((l:any)=>l.end));
 const paidAt = Date.now();
 const owner = await accountForRental(ctx, s.b);
 const originalInvoice = s.b.invoiceSnapshot ?? (owner?._id === r.accountId ? await freezeOriginalInvoice(ctx, s.b) : undefined);
 const invoice: PriceAdjustmentInvoice | undefined = owner?._id === r.accountId && typeof originalInvoice?.number === "string" &&
   originalInvoice.number.length > 0 && (s.b.currency ?? "GBP").toUpperCase() === "GBP" ? {
     number: priceAdjustmentInvoiceNumber(r._id),
     originalInvoiceNumber: originalInvoice.number,
     currency: "GBP",
     issuedAt: paidAt,
     amountPence: a.amountPence,
     ...(typeof originalInvoice.customerName === "string" && originalInvoice.customerName.trim() ? { customerName: originalInvoice.customerName } : {}),
     ...(r.note ? { description: r.note.slice(0, 500) } : {}),
   } : undefined;
 await ctx.db.patch(r.bookingId,{total:Math.round((s.b.total+r.delta)*100)/100,subtotal:Math.round((s.b.subtotal+r.delta)*100)/100,activePriceAdjustmentId:undefined,priceAdjustmentCharges:[...(s.b.priceAdjustmentCharges??[]),{id:r._id,title:"Accepted rental price adjustment",start,end,qty:1,lineTotal:r.delta,...(invoice?{invoice}:{})}]});
 await ctx.db.patch(r._id,{status:"applied",reconcileAfter:undefined,reconcileError:undefined,paymentIntentId:a.paymentIntentId,paidAt,updatedAt:paidAt});
 await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:"system",text:`Your additional rental payment of £${r.delta.toFixed(2)} is confirmed. The revised rental payment is £${r.newTotal.toFixed(2)}. Deposit and saved-card security are unchanged.`});
 await queueRmv2Sync(ctx,r.bookingId);
 if (!invoice) {
   await queueOwnerNotification(ctx, {
     eventKey: `price-adjustment-invoice-review:${r._id}`, kind: "rental_invoice_review", bookingId: r.bookingId,
     title: "Supplementary invoice needs review",
     body: originalInvoice?.number
       ? "The additional payment settled. Review the invoice record in the rental price history."
       : "The additional payment settled. Check the original paid invoice evidence in the rental price history.",
   });
 }
 const canEmailOriginalRenter = owner && owner._id === r.accountId && owner.blockedAt == null && hasVerifiedRentalEmail(owner);
 if (invoice && canEmailOriginalRenter) {
   await queueRentalEmail(ctx, r.bookingId, "price_adjustment_invoice", { priceAdjustmentId: r._id, recipientEmail: owner.email });
 } else if (canEmailOriginalRenter && owner.email.trim().toLowerCase() === r.acceptedEmail?.trim().toLowerCase()) {
   await ctx.scheduler.runAfter(0, internal.notify.priceAdjustmentReceipt, { bookingId: r.bookingId, adjustmentId: r._id });
 }
 return {bookingId:r.bookingId,applied:true};
}});
export const close=internalMutation({args:{id:v.id("rental_price_adjustments"),status:v.union(v.literal("withdrawn"),v.literal("expired")),expiredSessionEvidence:v.optional(v.object({sessionId:v.string(),status:v.literal("expired"),paymentStatus:v.literal("unpaid"),amountPence:v.number(),currency:v.literal("gbp"),checkedAt:v.number()}))},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r||!["awaiting_acceptance","accepted","awaiting_payment","payment_review","withdrawn","expired"].includes(r.status)||r.paymentIntentId||r.paidAt||r.refundReceipt)throw Error("A paid or unresolved price change cannot be withdrawn.");
 const prior=(r as any).expiredSessionEvidence,evidence=a.expiredSessionEvidence??prior;
 if(r.acceptedAt){if(!r.sessionId||!evidence||evidence.sessionId!==r.sessionId||evidence.status!=="expired"||evidence.paymentStatus!=="unpaid"||evidence.currency!=="gbp"||evidence.amountPence!==Math.round(r.delta*100)||!Number.isSafeInteger(evidence.checkedAt)||evidence.checkedAt<r.acceptedAt||evidence.checkedAt>Date.now())throw Error("Stripe has not confirmed that the original price payment expired unpaid.");}
 else if(r.sessionId||evidence)throw Error("The price payment evidence needs review.");
 if(prior&&a.expiredSessionEvidence&&["sessionId","status","paymentStatus","currency","amountPence"].some(key=>prior[key]!==a.expiredSessionEvidence![key as keyof typeof a.expiredSessionEvidence]))throw Error("The original price expiration evidence cannot be replaced.");
 if(["withdrawn","expired"].includes(r.status)){if(r.status!==a.status)throw Error("The original price closure cannot be changed.");return;}
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);await ctx.db.patch(r._id,{status:a.status,reconcileAfter:undefined,updatedAt:Date.now(),...(evidence?{expiredSessionEvidence:evidence}:{})} as any);const b=await ctx.db.get(r.bookingId);if(b?.activePriceAdjustmentId===r._id)await ctx.db.patch(b._id,{activePriceAdjustmentId:undefined});await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
}});
export const pending=internalQuery({args:{},handler:async(ctx)=>{const rows=[];for(const status of ["awaiting_acceptance","accepted","awaiting_payment","refund_pending"]as const)rows.push(...await ctx.db.query("rental_price_adjustments").withIndex("by_status_due",q=>q.eq("status",status).lte("reconcileAfter",Date.now())).take(20));return rows}});

export const auditUnlockedRefunds=internalMutation({args:{status:v.optional(v.union(v.literal("refund_pending"),v.literal("refund_review"))),cursor:v.optional(v.string())},handler:async(ctx,args)=>{
    if (!backgroundJobsEnabled()) return;
 const status=args.status??"refund_pending";
 const page=await ctx.db.query("rental_price_adjustments").withIndex("by_status_due",q=>q.eq("status",status)).paginate({numItems:50,cursor:args.cursor??null});
 let flagged=0;
 for(const row of page.page){
  if(row.refundReceipt?.status==="succeeded")continue;
  const booking=await ctx.db.get(row.bookingId);
  if(booking?.activePriceAdjustmentId===row._id){if(row.refundLockAlertOpen)await ctx.db.patch(row._id,{refundLockAlertOpen:false});continue;}
  const receipt=row.refundReceipt, owner=booking?await accountForRental(ctx,booking):null, now=Date.now(), acceptedAt=row.acceptedAt;
  const safe=!!booking&&["confirmed","active"].includes(booking.status)&&!hasBlockingRentalOperation(booking)&&
   !!owner&&owner._id===row.accountId&&typeof row.sessionId==="string"&&!!row.sessionId.trim()&&typeof row.paymentIntentId==="string"&&!!row.paymentIntentId.trim()&&
   typeof acceptedAt==="number"&&Number.isSafeInteger(acceptedAt)&&acceptedAt>0&&acceptedAt<=now&&Number.isSafeInteger(Math.round(row.delta*100))&&row.delta>0&&Math.round(row.delta*100)/100===row.delta&&
   !!receipt&&["unknown","awaiting_approval","pending","failed"].includes(receipt.status)&&receipt.paymentIntentId===row.paymentIntentId&&receipt.amountPence===Math.round(row.delta*100)&&
   Number.isSafeInteger(receipt.attemptedAt)&&receipt.attemptedAt>=acceptedAt&&receipt.attemptedAt<=now;
  if(safe)await ctx.db.patch(booking._id,{activePriceAdjustmentId:row._id});
  const alertContext=booking?"booking":"orphan";
  if(safe||!row.refundLockAlertOpen||row.refundLockAlertContext!==alertContext){
   const generation=row.refundLockAlertGeneration===undefined?0:row.refundLockAlertGeneration+1;
   await ctx.db.patch(row._id,{refundLockAlertOpen:!safe,refundLockAlertGeneration:generation,refundLockAlertContext:alertContext});
   await queueOwnerNotification(ctx,{eventKey:`price-refund-${safe?"lock-restored":"unlocked"}:${row._id}${generation?`:${generation}`:""}`,kind:"checkout_failure",...(booking?{bookingId:row.bookingId}:{}),title:"Price refund needs review",body:safe?"An unresolved price refund was missing its rental lock. The lock was restored; check the original payment before taking action.":booking?"A rental price refund is unresolved and its operation lock is missing or belongs to another change. Check the original payment and rental before taking action.":`A rental is missing for an unresolved price refund. Reference ${row._id}. Open orphan refund review in the admin inbox.`});
  }
  flagged++;
 }
 if(!page.isDone)await ctx.scheduler.runAfter(0,internal.rentalPriceState.auditUnlockedRefunds,{status,cursor:page.continueCursor});
 else if(status==="refund_pending")await ctx.scheduler.runAfter(0,internal.rentalPriceState.auditUnlockedRefunds,{status:"refund_review"});
 return {checked:page.page.length,flagged};
}});

export const recordRefund=internalMutation({args:{id:v.id("rental_price_adjustments"),receipt:depositReturnReceipt},handler:async(ctx,a)=>{const r=await ctx.db.get(a.id);if(!r||r.status==="applied"||!a.receipt.paymentIntentId.trim()||(r.paymentIntentId&&r.paymentIntentId!==a.receipt.paymentIntentId)||!Number.isSafeInteger(a.receipt.amountPence)||a.receipt.amountPence<=0||a.receipt.amountPence!==Math.round(r.delta*100)||(a.receipt.status==="succeeded"&&!/^re_[A-Za-z0-9_]+$/.test(a.receipt.stripeRefundId??"")))throw Error("Price refund receipt mismatch.");const old=r.refundReceipt;if(old&&(old.paymentIntentId!==a.receipt.paymentIntentId||old.attemptedAt!==a.receipt.attemptedAt||(old.stripeRefundId&&old.stripeRefundId!==a.receipt.stripeRefundId)||(old.approvalRequestId&&old.approvalRequestId!==a.receipt.approvalRequestId)))throw Error("Price refund receipt cannot be replaced.");if(old?.status==="succeeded"&&a.receipt.status!=="succeeded")return;const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);await ctx.db.patch(r._id,{refundReceipt:a.receipt,reconcileAfter:a.receipt.status==="pending"?Date.now()+5*60000:undefined,paymentIntentId:a.receipt.paymentIntentId,status:a.receipt.status==="succeeded"?"refunded":a.receipt.status==="pending"?"refund_pending":"refund_review",updatedAt:Date.now()});const b=await ctx.db.get(r.bookingId);if(a.receipt.status==="succeeded"&&b?.activePriceAdjustmentId===r._id)await ctx.db.patch(b._id,{activePriceAdjustmentId:undefined});await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);}});

export const reconciliationResult=internalMutation({args:{id:v.id("rental_price_adjustments"),error:v.optional(v.string())},handler:async(ctx,a)=>{const r=await ctx.db.get(a.id);if(!r||!["accepted","awaiting_payment","refund_pending"].includes(r.status))return;const attempts=a.error?(r.reconcileAttempts??0)+1:0;await ctx.db.patch(r._id,{reconcileAttempts:attempts,reconcileError:a.error?.slice(0,240),reconcileAfter:attempts>=3?undefined:Date.now()+(a.error?Math.min(30,2**attempts)*60000:5*60000),...(attempts>=3?{status:r.status==="refund_pending"?"refund_review" as const:"payment_review" as const}:{})});}});

export const resumeReview=internalMutation({args:{id:v.id("rental_price_adjustments")},handler:async(ctx,{id})=>{const r=await ctx.db.get(id);if(!r||!["payment_review","refund_review","refund_pending","accepted","awaiting_payment"].includes(r.status))throw Error("This price request does not need resuming.");if(["refund_review","refund_pending"].includes(r.status))requirePriceRefundRecovery(r);await ctx.db.patch(id,{status:r.status==="payment_review"?(r.sessionId?"awaiting_payment":"accepted"):r.status==="refund_review"?"refund_pending":r.status,reconcileAfter:Date.now()+5*60000,reconcileAttempts:0,reconcileError:undefined});return await ctx.db.get(id);}});

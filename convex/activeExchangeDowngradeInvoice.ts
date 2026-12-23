import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { downgradeCanonical } from "./lib/activeExchangeDowngradeProof";

type Note=Doc<"active_exchange_downgrade_adjustment_receipts">;

async function validNote(ctx:Pick<QueryCtx,"db">, note:Note) {
  const [op,proposal,booking,account,refund,stage]=await Promise.all([
    ctx.db.get(note.operationId),ctx.db.get(note.proposalId),ctx.db.get(note.bookingId),ctx.db.get(note.accountId),
    ctx.db.get(note.refundId),ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",note.operationId)).unique()
  ]);
  if(!op||op.state!=="applied"||op.refundId!==note.refundId||op.proposalId!==note.proposalId||op.bookingId!==note.bookingId||
    op.accountId!==note.accountId||op.refundPence!==note.cardRefundPence||!Number.isSafeInteger(note.cardRefundPence)||note.cardRefundPence<=0||
    !op.conversionReceipt||op.conversionReceipt!==note.managerConversionReceipt||stage?.receipt!==op.conversionReceipt||
    !proposal||proposal.bookingId!==note.bookingId||proposal.accountId!==note.accountId||
    JSON.stringify(downgradeCanonical(proposal.settlementPlan))!==op.planSnapshot||
    !booking||!account||!await rentalOwnedByAccount(ctx,booking,account)||booking.invoiceSnapshot?.number!==note.originalInvoiceNumber||
    !refund||refund.bookingId!==note.bookingId||refund.status!=="succeeded"||refund.refundAmbiguity||refund.refundStatusConflict||
    refund.amountPence!==note.cardRefundPence||refund.stripeRefundId!==op.refundAttempts?.[0]?.stripeRefundId||
    note.documentNumber!==`DBC-AX-CN-${proposal._id}`||note.oldTitle!==proposal.oldLine?.title||note.newTitle!==proposal.newLine?.title||
    note.quantity!==proposal.oldLine?.qty||note.quantity!==proposal.newLine?.qty||!Number.isSafeInteger(note.quantity)||note.quantity<1||
    note.oldLineTotalPence!==Math.round(proposal.oldLine?.lineTotal*100)||note.newLineTotalPence!==Math.round(proposal.newLine?.lineTotal*100)||
    ![note.oldLineTotalPence,note.newLineTotalPence].every(x=>Number.isSafeInteger(x)&&x>=0))return null;
  return {booking,account};
}

export async function currentDowngradeEmail(ctx:Pick<QueryCtx,"db">,args:{receiptId:Note["_id"];claimAt:number;bookingId:Note["bookingId"];recipientEmail:string}) {
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_INVOICE_EMAIL_ENABLED!=="enabled")return false;
  const note=await ctx.db.get(args.receiptId);
  if(!note||note.bookingId!==args.bookingId||note.emailState!=="pending"||note.lastAttemptAt!==args.claimAt||args.claimAt<Date.now()-300000)return false;
  const valid=await validNote(ctx,note);
  return !!valid&&valid.account.blockedAt==null&&hasVerifiedRentalEmail(valid.account)&&
    valid.account.email.trim().toLowerCase()===args.recipientEmail.trim().toLowerCase();
}

export const claimEmail=internalMutation({args:{receiptId:v.id("active_exchange_downgrade_adjustment_receipts")},handler:async(ctx,{receiptId})=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_INVOICE_EMAIL_ENABLED!=="enabled")return null;
  const note=await ctx.db.get(receiptId),now=Date.now();
  if(!note||note.emailState!=="pending"||(note.lastAttemptAt??0)>now-300000)return null;
  const valid=await validNote(ctx,note);
  if(!valid||valid.account.blockedAt!=null||!hasVerifiedRentalEmail(valid.account))return null;
  await ctx.db.patch(receiptId,{lastAttemptAt:now});
  return {...note,recipientEmail:valid.account.email,claimAt:now};
}});
export const emailCurrent=internalQuery({args:{receiptId:v.id("active_exchange_downgrade_adjustment_receipts"),claimAt:v.number(),email:v.string()},handler:async(ctx,{receiptId,claimAt,email})=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_INVOICE_EMAIL_ENABLED!=="enabled")return false;
  const note=await ctx.db.get(receiptId);
  if(!note||note.emailState!=="pending"||note.lastAttemptAt!==claimAt||claimAt<Date.now()-300000)return false;
  const valid=await validNote(ctx,note);
  return !!valid&&valid.account.blockedAt==null&&hasVerifiedRentalEmail(valid.account)&&valid.account.email===email;
}});
export const markEmailSent=internalMutation({args:{receiptId:v.id("active_exchange_downgrade_adjustment_receipts"),claimAt:v.number()},handler:async(ctx,{receiptId,claimAt})=>{
  const note=await ctx.db.get(receiptId);
  if(!note||note.emailState==="sent")return false;
  if(note.lastAttemptAt!==claimAt||claimAt<Date.now()-300000)throw Error("Credit note email claim expired.");
  await ctx.db.patch(receiptId,{emailState:"sent",sentAt:Date.now()});return true;
}});
export const dueEmails=internalQuery({args:{},handler:async(ctx)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_INVOICE_EMAIL_ENABLED!=="enabled")return [];
  const notes=await ctx.db.query("active_exchange_downgrade_adjustment_receipts").withIndex("by_email_state_attempt",q=>q.eq("emailState","pending").lte("lastAttemptAt",Date.now()-300000)).take(50);
  return notes.map(row=>row._id);
}});
export const adjustmentInvoiceData=query({args:{receiptId:v.id("active_exchange_downgrade_adjustment_receipts"),bookingId:v.id("bookings"),key:v.string()},handler:async(ctx,{receiptId,bookingId,key})=>{
  if(!process.env.INVOICE_SECRET||key!==process.env.INVOICE_SECRET)return null;
  const note=await ctx.db.get(receiptId);
  if(!note||note.bookingId!==bookingId)return null;
  const valid=await validNote(ctx,note);
  if(!valid)return null;
  const {booking,account}=valid;
  return {documentType:"credit_note" as const,documentNumber:note.documentNumber,issuedAt:note.issuedAt,originalInvoiceNumber:note.originalInvoiceNumber,
    rentalReference:`DBC-${String(booking._id).slice(-8).toUpperCase()}`,customerName:booking.invoiceSnapshot?.customerName??booking.guestName??account.name??null,
    customerEmail:booking.guestEmail??account.email??null,currency:"GBP" as const,
    changes:[{lineIndex:0,oldTitle:note.oldTitle,newTitle:note.newTitle,oldQty:note.quantity,newQty:note.quantity,oldLineTotalPence:note.oldLineTotalPence,newLineTotalPence:note.newLineTotalPence}],
    cardChargePence:0,cardRefundPence:note.cardRefundPence,accountCreditRestoredPence:0,accountCreditAppliedPence:0};
}});

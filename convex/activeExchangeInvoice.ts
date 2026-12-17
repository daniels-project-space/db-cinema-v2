import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { activeExchangeAdjustmentDocumentIdentity } from "../shared/activeExchangeAdjustmentDocument";
import { hasVerifiedRentalEmail, rentalOwnedByAccount } from "./lib/rentalAccount";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;

export const issueAdjustment=internalMutation({args:{settlementId:v.id("active_exchange_settlement_operations")},handler:async(ctx,{settlementId})=>{
  if(process.env.ACTIVE_EXCHANGE_INVOICE_ISSUANCE_ENABLED!=="enabled")throw Error("Active exchange invoices are unavailable.");
  const settlement=await ctx.db.get(settlementId),proposal=settlement&&await ctx.db.get(settlement.proposalId),booking=settlement&&await ctx.db.get(settlement.bookingId);
  const payment=settlement?.checkoutAttemptId?await ctx.db.get(settlement.checkoutAttemptId):null;
  const account=proposal&&await ctx.db.get(proposal.accountId);
  const prior=proposal&&await ctx.db.query("active_exchange_adjustment_receipts").withIndex("by_proposal",q=>q.eq("proposalId",proposal._id)).unique();
  if(!settlement||settlement.state!=="applied"||!settlement.managerConversionReceipt||!settlement.accountingPlanSnapshot||settlement.restoredPence!==0||!proposal||!proposal.settlementPlan||JSON.stringify(canonical(proposal.settlementPlan))!==settlement.accountingPlanSnapshot||!booking||booking.status!=="active"||booking.returnDecision||booking.cancellationDecision||(!prior&&booking.rmv2Revision!==settlement.appliedBookingRevision)||booking.activeExchangeProposalId!==undefined&&booking.activeExchangeProposalId!==proposal._id||!account||account.blockedAt!=null||!await rentalOwnedByAccount(ctx,booking,account)||proposal.bookingId!==booking._id||booking.invoiceSnapshot?.number===undefined||!payment||payment.state!=="paid"||payment.settlementDecision!=="apply"||payment.paymentIntentId!==settlement.paymentIntentId||payment.sessionId!==settlement.paymentSessionId||payment.amountPence!==settlement.deltaPence||payment.proposalId!==proposal._id||payment.bookingId!==booking._id)throw Error("Active exchange invoice needs review.");
  const oldLine=proposal.oldLine,newLine=proposal.newLine;
  const pence=(amount:unknown)=>typeof amount==="number"&&Number.isFinite(amount)&&amount>=0&&Math.abs(amount*100-Math.round(amount*100))<0.000001&&Number.isSafeInteger(Math.round(amount*100))?Math.round(amount*100):null;
  const oldLineTotalPence=pence(oldLine?.lineTotal),newLineTotalPence=pence(newLine?.lineTotal),quantity=oldLine?.qty;
  if(typeof oldLine?.title!=="string"||!oldLine.title||typeof newLine?.title!=="string"||!newLine.title||!Number.isSafeInteger(quantity)||quantity<1||newLine.qty!==quantity||oldLineTotalPence===null||newLineTotalPence===null||typeof booking.invoiceSnapshot.number!=="string"||!booking.invoiceSnapshot.number)throw Error("Active exchange invoice needs review.");
  const identity=activeExchangeAdjustmentDocumentIdentity(String(proposal._id),settlement.deltaPence);
  const expected={proposalId:proposal._id,settlementId,bookingId:booking._id,accountId:account._id,currency:"GBP" as const,cardChargePence:settlement.deltaPence,originalInvoiceNumber:booking.invoiceSnapshot.number,documentNumber:identity.documentNumber,oldTitle:oldLine.title,newTitle:newLine.title,quantity,oldLineTotalPence,newLineTotalPence,managerConversionReceipt:settlement.managerConversionReceipt};
  if(prior){const {_id,_creationTime,issuedAt,emailState,lastAttemptAt,sentAt,...stored}=prior;if(JSON.stringify(canonical(stored))!==JSON.stringify(canonical(expected)))throw Error("Active exchange invoice needs review.");if(booking.activeExchangeProposalId===proposal._id)await ctx.db.patch(booking._id,{activeExchangeProposalId:undefined});return {id:_id,replayed:true};}
  if(booking.activeExchangeProposalId!==proposal._id)throw Error("Active exchange invoice needs review.");
  const id=await ctx.db.insert("active_exchange_adjustment_receipts",{...expected,issuedAt:Date.now(),emailState:"pending",lastAttemptAt:0});
  await ctx.db.patch(booking._id,{activeExchangeProposalId:undefined});
  await queueRmv2Sync(ctx,booking._id,false);
  if(process.env.ACTIVE_EXCHANGE_INVOICE_EMAIL_ENABLED==="enabled")await ctx.scheduler.runAfter(0,(internal as any).invoice.activeExchangeAdjustmentEmail,{receiptId:id});
  return {id,replayed:false};
}});

export const dueAdjustmentEmails=internalQuery({args:{},handler:async(ctx)=>{
  if(process.env.ACTIVE_EXCHANGE_INVOICE_EMAIL_ENABLED!=="enabled")return [];
  const rows=await ctx.db.query("active_exchange_adjustment_receipts").withIndex("by_email_state_attempt",q=>q.eq("emailState","pending").lte("lastAttemptAt",Date.now()-300000)).take(50);
  return rows.map(row=>row._id);
}});

export async function activeExchangeEmailRecipient(ctx: Pick<QueryCtx, "db">, receipt: Doc<"active_exchange_adjustment_receipts">) {
  if(process.env.ACTIVE_EXCHANGE_INVOICE_EMAIL_ENABLED!=="enabled"||!Number.isSafeInteger(receipt.cardChargePence)||receipt.cardChargePence<=0)return null;
  const [settlement,booking,account]=await Promise.all([ctx.db.get(receipt.settlementId),ctx.db.get(receipt.bookingId),ctx.db.get(receipt.accountId)]);
  if(!settlement||settlement.state!=="applied"||settlement.bookingId!==receipt.bookingId||settlement.proposalId!==receipt.proposalId||settlement.deltaPence!==receipt.cardChargePence||settlement.restoredPence!==0||!settlement.managerConversionReceipt||settlement.managerConversionReceipt!==receipt.managerConversionReceipt||!booking||booking.activeExchangeProposalId!==undefined||!account||account.blockedAt!=null||!hasVerifiedRentalEmail(account)||!await rentalOwnedByAccount(ctx,booking,account)||!account.email.includes("@"))return null;
  const [proposal,payment]=await Promise.all([ctx.db.get(receipt.proposalId),settlement.checkoutAttemptId?ctx.db.get(settlement.checkoutAttemptId):null]);
  if(!proposal||!proposal.settlementPlan||JSON.stringify(canonical(proposal.settlementPlan))!==settlement.accountingPlanSnapshot||proposal.accountId!==account._id||proposal.bookingId!==booking._id||!payment||payment.state!=="paid"||payment.settlementDecision!=="apply"||payment.paymentIntentId!==settlement.paymentIntentId||payment.sessionId!==settlement.paymentSessionId||payment.amountPence!==receipt.cardChargePence||payment.proposalId!==proposal._id||payment.bookingId!==booking._id||receipt.oldTitle!==proposal.oldLine?.title||receipt.newTitle!==proposal.newLine?.title||receipt.quantity!==proposal.oldLine?.qty||receipt.quantity!==proposal.newLine?.qty||Math.round(proposal.oldLine?.lineTotal*100)!==receipt.oldLineTotalPence||Math.round(proposal.newLine?.lineTotal*100)!==receipt.newLineTotalPence||booking.invoiceSnapshot?.number!==receipt.originalInvoiceNumber||activeExchangeAdjustmentDocumentIdentity(String(proposal._id),receipt.cardChargePence).documentNumber!==receipt.documentNumber)return null;
  return account.email;
}

export const claimAdjustmentEmail=internalMutation({args:{receiptId:v.id("active_exchange_adjustment_receipts")},handler:async(ctx,{receiptId})=>{
  const receipt=await ctx.db.get(receiptId),now=Date.now();
  if(!receipt||receipt.emailState!=="pending"||(receipt.lastAttemptAt??0)>now-300000)return null;
  const recipientEmail=await activeExchangeEmailRecipient(ctx,receipt);
  if(!recipientEmail)return null;
  await ctx.db.patch(receipt._id,{lastAttemptAt:now});
  return {...receipt,recipientEmail,claimAt:now};
}});

export const markAdjustmentEmailSent=internalMutation({args:{receiptId:v.id("active_exchange_adjustment_receipts"),claimAt:v.number()},handler:async(ctx,{receiptId,claimAt})=>{
  const receipt=await ctx.db.get(receiptId);
  if(!receipt||receipt.emailState==="sent")return false;
  if(receipt.emailState!=="pending"||receipt.lastAttemptAt!==claimAt||claimAt<Date.now()-300000)throw Error("Active exchange invoice email claim expired.");
  await ctx.db.patch(receiptId,{emailState:"sent",sentAt:Date.now()});return true;
}});

export const adjustmentInvoiceData=query({args:{receiptId:v.id("active_exchange_adjustment_receipts"),bookingId:v.id("bookings"),key:v.string()},handler:async(ctx,{receiptId,bookingId,key})=>{
  if(!process.env.INVOICE_SECRET||key!==process.env.INVOICE_SECRET)return null;
  const receipt=await ctx.db.get(receiptId);
  if(!receipt||receipt.bookingId!==bookingId||receipt.currency!=="GBP"||!Number.isSafeInteger(receipt.cardChargePence)||receipt.cardChargePence<=0||!Number.isSafeInteger(receipt.quantity)||receipt.quantity<1||![receipt.oldLineTotalPence,receipt.newLineTotalPence].every(value=>Number.isSafeInteger(value)&&value>=0))return null;
  const [settlement,proposal,booking,account]=await Promise.all([ctx.db.get(receipt.settlementId),ctx.db.get(receipt.proposalId),ctx.db.get(receipt.bookingId),ctx.db.get(receipt.accountId)]);
  if(!settlement||settlement.state!=="applied"||settlement.proposalId!==receipt.proposalId||settlement.bookingId!==bookingId||settlement.deltaPence!==receipt.cardChargePence||settlement.restoredPence!==0||!settlement.managerConversionReceipt||settlement.managerConversionReceipt!==receipt.managerConversionReceipt||!settlement.accountingPlanSnapshot||!proposal||!proposal.settlementPlan||JSON.stringify(canonical(proposal.settlementPlan))!==settlement.accountingPlanSnapshot||proposal.accountId!==receipt.accountId||proposal.bookingId!==bookingId||!booking||!account||!await rentalOwnedByAccount(ctx,booking,account)||booking.invoiceSnapshot?.number!==receipt.originalInvoiceNumber)return null;
  const payment=settlement.checkoutAttemptId?await ctx.db.get(settlement.checkoutAttemptId):null;
  if(!payment||payment.state!=="paid"||payment.settlementDecision!=="apply"||payment.paymentIntentId!==settlement.paymentIntentId||payment.sessionId!==settlement.paymentSessionId||payment.amountPence!==receipt.cardChargePence||payment.proposalId!==proposal._id||payment.bookingId!==bookingId||receipt.oldTitle!==proposal.oldLine?.title||receipt.newTitle!==proposal.newLine?.title||receipt.quantity!==proposal.oldLine?.qty||receipt.quantity!==proposal.newLine?.qty||Math.round(proposal.oldLine?.lineTotal*100)!==receipt.oldLineTotalPence||Math.round(proposal.newLine?.lineTotal*100)!==receipt.newLineTotalPence)return null;
  const identity=activeExchangeAdjustmentDocumentIdentity(String(proposal._id),receipt.cardChargePence);
  if(identity.documentNumber!==receipt.documentNumber)return null;
  return {...identity,issuedAt:receipt.issuedAt,originalInvoiceNumber:receipt.originalInvoiceNumber,rentalReference:`DBC-${String(booking._id).slice(-8).toUpperCase()}`,customerName:booking.invoiceSnapshot?.customerName??booking.guestName??account.name??null,customerEmail:booking.guestEmail??account.email??null,currency:"GBP" as const,changes:[{lineIndex:proposal.lineIndex,oldTitle:receipt.oldTitle,newTitle:receipt.newTitle,oldQty:receipt.quantity,newQty:receipt.quantity,oldLineTotalPence:receipt.oldLineTotalPence,newLineTotalPence:receipt.newLineTotalPence}],cardChargePence:receipt.cardChargePence,cardRefundPence:0,accountCreditRestoredPence:0,accountCreditAppliedPence:0};
}});

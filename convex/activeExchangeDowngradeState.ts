import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

const same=(left:unknown,right:unknown)=>JSON.stringify(left)===JSON.stringify(right);
async function snapshot(ctx:any,args:{id:any;sourceIndex:number}){
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED!=="enabled")throw Error("Downgrade reconciliation is unavailable.");
  const operation=await ctx.db.get(args.id),index=args.sourceIndex;
  if(!operation?.managerDecision||!operation.handoverReceipt||!operation.refundIntent||!Number.isSafeInteger(index)||index<0||!Array.isArray(operation.refundAttempts)||operation.refundAttempts.length!==operation.refundSources.length)throw Error("Downgrade reconciliation needs review.");
  const attempt=operation.refundAttempts[index],source=operation.refundSources[index];
  let decision:any;try{decision=JSON.parse(operation.managerDecision);}catch{throw Error("Downgrade reconciliation needs review.");}
  if(decision.kind!=="active_exchange_downgrade_fence"||!/^exchange_[A-Za-z0-9]{10,100}$/.test(decision.requestId)||typeof decision.fingerprint!=="string"||!decision.fingerprint||decision.fingerprint.length>512||decision.intentKey!==operation.refundIntent.key||decision.bookingId!==String(operation.bookingId)||decision.bookingRevision!==operation.bookingRevision||decision.quoteFingerprint!==operation.quoteSnapshot||decision.handoverReceipt!==operation.handoverReceipt||decision.refundPence!==operation.refundPence||operation.refundIntent.amountPence!==operation.refundPence||!attempt||!source||attempt.paymentIntentId!==source.paymentIntentId||attempt.amountPence!==source.amountPence||!/^pi_[A-Za-z0-9]+$/.test(attempt.paymentIntentId)||!Number.isSafeInteger(attempt.attemptedAt)||attempt.attemptedAt<=0||operation.refundIntent.key!==`active-exchange-downgrade-${operation.proposalId}`||!same(operation.refundIntent.sources,operation.refundSources))throw Error("Downgrade reconciliation needs review.");
  return {attempt,key:`${operation.refundIntent.key}-${index}`,metadata:{activeExchangeDowngrade:String(operation._id),sourceIndex:String(index)},managerRequest:{requestId:decision.requestId,fingerprint:decision.fingerprint},managerDecision:operation.managerDecision};
}
export const reconciliationSnapshot=internalQuery({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:snapshot});
export const recordReconciliation=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),expected:v.any(),receipt:v.any(),managerConflict:v.boolean()},handler:async(ctx,args)=>{
  const current=await snapshot(ctx,args),receipt=args.receipt;
  if(!same(current.attempt,args.expected))throw Error("Downgrade reconciliation changed; retry safely.");
  if(!receipt||receipt.paymentIntentId!==current.attempt.paymentIntentId||receipt.amountPence!==current.attempt.amountPence||receipt.attemptedAt!==current.attempt.attemptedAt||!["unknown","awaiting_approval","pending","succeeded","failed"].includes(receipt.status)||(current.attempt.stripeRefundId&&receipt.stripeRefundId!==current.attempt.stripeRefundId)||(current.attempt.approvalRequestId&&receipt.approvalRequestId!==current.attempt.approvalRequestId)||(["succeeded","failed"].includes(current.attempt.status)&&receipt.status!==current.attempt.status))throw Error("Downgrade reconciliation needs review.");
  const operation=await ctx.db.get(args.id);if(!operation?.refundAttempts)throw Error("Downgrade reconciliation needs review.");
  const attempts=[...operation.refundAttempts];attempts[args.sourceIndex]={paymentIntentId:receipt.paymentIntentId,amountPence:receipt.amountPence,attemptedAt:receipt.attemptedAt,status:receipt.status,...(receipt.stripeRefundId?{stripeRefundId:receipt.stripeRefundId}:{}),...(receipt.approvalRequestId?{approvalRequestId:receipt.approvalRequestId}:{})};
  const conflict=await ctx.db.query("active_exchange_downgrade_conflicts").withIndex("by_operation",q=>q.eq("operationId",args.id)).unique();
  if(conflict&&conflict.managerDecision!==operation.managerDecision)throw Error("Downgrade conflict evidence changed.");
  if(args.managerConflict&&!conflict)await ctx.db.insert("active_exchange_downgrade_conflicts",{operationId:args.id,managerDecision:operation.managerDecision!,observedAt:Date.now()});
  await ctx.db.patch(args.id,{refundAttempts:attempts});return {recorded:true,conflictLatched:!!conflict||args.managerConflict};
}});

import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { fundingCommitment } from "./activeExchangeDowngrade";
import { stripeApprovalLink } from "../shared/stripeApprovalLink";

const same=(left:unknown,right:unknown)=>JSON.stringify(left)===JSON.stringify(right);
export const providerExecutionState=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id})=>{
  const operation=await ctx.db.get(id);
  if(!operation?.managerDecision||!operation.refundIntent||operation.refundSources.length!==1||operation.refundAttempts&&operation.refundAttempts.length!==1)throw Error("Downgrade execution needs review.");
  return {started:!!operation.refundAttempts};
}});
async function snapshot(ctx:any,args:{id:any;sourceIndex:number}){
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED!=="enabled")throw Error("Downgrade reconciliation is unavailable.");
  const operation=await ctx.db.get(args.id),index=args.sourceIndex;
  if(!operation?.managerDecision||!operation.handoverReceipt||!operation.refundIntent||!Number.isSafeInteger(index)||index<0||!Array.isArray(operation.refundAttempts)||operation.refundAttempts.length!==operation.refundSources.length)throw Error("Downgrade reconciliation needs review.");
  const attempt=operation.refundAttempts[index],source=operation.refundSources[index];
  let decision:any;try{decision=JSON.parse(operation.managerDecision);}catch{throw Error("Downgrade reconciliation needs review.");}
  if(decision.kind!=="active_exchange_downgrade_fence"||!/^exchange_[A-Za-z0-9]{10,100}$/.test(decision.requestId)||typeof decision.fingerprint!=="string"||!decision.fingerprint||decision.fingerprint.length>16384||decision.intentKey!==operation.refundIntent.key||decision.bookingId!==String(operation.bookingId)||decision.bookingRevision!==operation.bookingRevision||decision.quoteFingerprint!==operation.quoteSnapshot||decision.handoverReceipt!==operation.handoverReceipt||decision.refundPence!==operation.refundPence||operation.refundIntent.amountPence!==operation.refundPence||!attempt||!source||attempt.paymentIntentId!==source.paymentIntentId||attempt.amountPence!==source.amountPence||!/^pi_[A-Za-z0-9]+$/.test(attempt.paymentIntentId)||!Number.isSafeInteger(attempt.attemptedAt)||attempt.attemptedAt<=0||operation.refundIntent.key!==`active-exchange-downgrade-${operation.proposalId}`||!same(operation.refundIntent.sources,operation.refundSources))throw Error("Downgrade reconciliation needs review.");
  // Continue read-only provider recovery even after funding drift, but latch a
  // conflict so this result cannot be treated as cleared for settlement.
  let fundingConflict=true;try{const booking=await ctx.db.get(operation.bookingId),manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",(q:any)=>q.eq("proposalId",operation.proposalId)).unique(),mapping=manager&&await ctx.db.get(manager.mappingId);fundingConflict=!booking||!mapping||decision.fundingCommitment!==await fundingCommitment(operation,booking,mapping);}catch{}
  return {fundingConflict,attempt,key:`${operation.refundIntent.key}-${index}`,metadata:{activeExchangeDowngrade:String(operation._id),sourceIndex:String(index)},managerRequest:{requestId:decision.requestId,fingerprint:decision.fingerprint},managerDecision:operation.managerDecision};
}
export const reconciliationSnapshot=internalQuery({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:snapshot});
export const reconciliationNeeded=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id})=>{
  const operation=await ctx.db.get(id);
  return !!operation&&operation.state==="prepared"&&operation.conversionQueuedAt===undefined&&operation.conversionReviewAt===undefined;
}});
export const recordReconciliation=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),expected:v.any(),receipt:v.any(),managerConflict:v.boolean()},handler:async(ctx,args)=>{
  const initial=await ctx.db.get(args.id);
  if(initial&&(initial.state!=="prepared"||initial.conversionQueuedAt!==undefined||initial.conversionReviewAt!==undefined))
    return {recorded:false,conflictLatched:false,superseded:true};
  const current=await snapshot(ctx,args),receipt=args.receipt;
  if(!same(current.attempt,args.expected))throw Error("Downgrade reconciliation changed; retry safely.");
  if(!receipt||receipt.paymentIntentId!==current.attempt.paymentIntentId||receipt.amountPence!==current.attempt.amountPence||receipt.attemptedAt!==current.attempt.attemptedAt||!["unknown","awaiting_approval","pending","succeeded","failed"].includes(receipt.status)||(current.attempt.stripeRefundId&&receipt.stripeRefundId!==current.attempt.stripeRefundId)||(current.attempt.approvalRequestId&&receipt.approvalRequestId!==current.attempt.approvalRequestId)||(["succeeded","failed"].includes(current.attempt.status)&&receipt.status!==current.attempt.status))throw Error("Downgrade reconciliation needs review.");
  const operation=await ctx.db.get(args.id);if(!operation?.refundAttempts)throw Error("Downgrade reconciliation needs review.");
  const approvalUrl=stripeApprovalLink(receipt.approvalUrl,receipt.approvalRequestId);
  const attempts=[...operation.refundAttempts];attempts[args.sourceIndex]={paymentIntentId:receipt.paymentIntentId,amountPence:receipt.amountPence,attemptedAt:receipt.attemptedAt,status:receipt.status,...(receipt.stripeRefundId?{stripeRefundId:receipt.stripeRefundId}:{}),...(receipt.approvalRequestId?{approvalRequestId:receipt.approvalRequestId}:{}),...(approvalUrl?{approvalUrl}:{})};
  const conflict=await ctx.db.query("active_exchange_downgrade_conflicts").withIndex("by_operation",q=>q.eq("operationId",args.id)).unique();
  if(conflict&&conflict.managerDecision!==operation.managerDecision)throw Error("Downgrade conflict evidence changed.");
  if((args.managerConflict||current.fundingConflict)&&!conflict)await ctx.db.insert("active_exchange_downgrade_conflicts",{operationId:args.id,managerDecision:operation.managerDecision!,observedAt:Date.now()});
  const conflictLatched=!!conflict||args.managerConflict||current.fundingConflict;
  // Enqueue in the same transaction as the successful provider observation.
  // A replay can enqueue after a later rollout, but cannot create a second job.
  const queueConversion=process.env.ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_WORKER_ENABLED==="enabled"&&
    process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATOMIC_APPLY_QUALIFIED==="enabled"&&
    process.env.ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED==="enabled"&&
    operation.state==="prepared"&&!operation.conversionQueuedAt&&!conflictLatched&&args.sourceIndex===0&&
    attempts.length===1&&receipt.status==="succeeded"&&/^re_[A-Za-z0-9]+$/.test(receipt.stripeRefundId??"");
  await ctx.db.patch(args.id,{refundAttempts:attempts,...(queueConversion?{conversionQueuedAt:Date.now()}:{})});
  if(queueConversion)await ctx.scheduler.runAfter(0,(internal as any).activeExchangeDowngradeConversion.run,{id:args.id,attempt:0});
  return {recorded:true,conflictLatched,superseded:false};
}});

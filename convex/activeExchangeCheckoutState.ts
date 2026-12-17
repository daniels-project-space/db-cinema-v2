import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { current } from "./activeExchangeConsent";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";

const args={token:v.string(),bookingId:v.id("bookings"),id:v.id("active_exchange_proposals")};
const enabled=()=>process.env.ACTIVE_EXCHANGE_CHECKOUT_CREATOR_ENABLED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED==="enabled";

export const begin=internalMutation({args,handler:async(ctx,input)=>{
  if(!enabled())throw Error("Equipment change payment is unavailable.");
  const value=await current(ctx,input);if(!value||value.deltaPence<=0||value.restoredPence!==0)throw Error("Equipment change payment needs review.");
  const consent=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  const manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  const mapping=manager&&await ctx.db.get(manager.mappingId);
  if(!consent||consent.accountId!==value.account._id||consent.bookingId!==value.booking._id||consent.quoteSnapshot!==value.proposal.quoteSnapshot||consent.deltaPence!==value.deltaPence||consent.restoredPence!==value.restoredPence||!manager||!mapping||!manager.fingerprint||manager.handoverState)throw Error("Equipment change payment needs review.");
  const email=value.account.email;if(typeof email!=="string"||!email.includes("@")||email.length>254)throw Error("Equipment change payment needs review.");
  const previous=await ctx.db.query("active_exchange_checkout_attempts").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  if(previous){if(previous.bookingId!==input.bookingId||previous.accountId!==value.account._id||previous.consentId!==consent._id||previous.quoteSnapshot!==value.proposal.quoteSnapshot||previous.amountPence!==value.deltaPence||previous.managerRequestId!==mapping.managerRequestId||previous.managerFingerprint!==manager.fingerprint||previous.bookingRevision!==mapping.bookingRevision||previous.email!==email)throw Error("Equipment change payment needs review.");return previous;}
  const now=Date.now();const id=await ctx.db.insert("active_exchange_checkout_attempts",{proposalId:input.id,bookingId:input.bookingId,accountId:value.account._id,consentId:consent._id,quoteSnapshot:value.proposal.quoteSnapshot,amountPence:value.deltaPence,managerRequestId:mapping.managerRequestId,managerFingerprint:manager.fingerprint,bookingRevision:mapping.bookingRevision,email,expiresAt:now+3600000,createdAt:now,state:"prepared"});
  return await ctx.db.get(id);
}});

export const mark=internalMutation({args:{...args,attemptId:v.id("active_exchange_checkout_attempts"),receipt:v.any()},handler:async(ctx,input)=>{
  if(!enabled())throw Error("Equipment change payment is unavailable.");
  const value=await current(ctx,input),attempt=await ctx.db.get(input.attemptId),now=Date.now(),receipt=input.receipt;
  const consent=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  if(!value||!attempt||!consent||attempt.proposalId!==input.id||attempt.bookingId!==input.bookingId||attempt.accountId!==value.account._id||attempt.consentId!==consent._id||attempt.quoteSnapshot!==value.proposal.quoteSnapshot||attempt.amountPence!==value.deltaPence||consent.deltaPence!==attempt.amountPence||receipt?.requestId!==attempt.managerRequestId||receipt?.fingerprint!==attempt.managerFingerprint||receipt?.bookingId!==String(input.bookingId)||receipt?.bookingRevision!==attempt.bookingRevision||receipt?.stockRisk!==false||receipt?.paymentVerified!==false||!Number.isSafeInteger(receipt?.checkedAt)||receipt.checkedAt>now+5000||receipt.checkedAt<now-15000)throw Error("Equipment availability needs a fresh check.");
  const manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  if(!manager||manager.state!=="confirmed"||manager.handoverState||manager.fingerprint!==attempt.managerFingerprint)throw Error("Equipment change payment needs review.");
  if(attempt.state==="paid")throw Error("The equipment payment has already been received.");
  if(attempt.state==="unpaid_terminal")throw Error("The original payment link needs review.");
  if(attempt.state==="created")return attempt;
  if(attempt.expiresAt-now<31*60000||attempt.state==="creating"&&(attempt.startedAt??0)<now-20*3600000)throw Error("The original payment link needs review.");
  if(attempt.state==="prepared")await ctx.db.patch(attempt._id,{state:"creating",startedAt:now});
  return {...attempt,state:"creating" as const};
}});

export const paymentContext=internalQuery({args:{id:v.id("active_exchange_checkout_attempts")},handler:async(ctx,{id})=>await ctx.db.get(id)});
export const receiptStatus=internalQuery({
 args:{id:v.id("active_exchange_checkout_attempts")},
 handler:async(ctx,{id})=>{
  const attempt=await ctx.db.get(id);
  if(!attempt||attempt.state!=="paid")return "exchange_pending" as const;
  if(attempt.settlementDecision==="compensate"){
   return attempt.compensationRefund?.status==="succeeded"?"refunded" as const:"refund_pending" as const;
  }
  const settlement=await ctx.db.query("active_exchange_settlement_operations").withIndex("by_proposal",q=>q.eq("proposalId",attempt.proposalId)).unique();
  return settlement?.state==="applied"&&settlement.bookingId===attempt.bookingId&&settlement.checkoutAttemptId===id&&
   settlement.paymentSessionId===attempt.sessionId&&settlement.paymentIntentId===attempt.paymentIntentId
   ?"applied" as const:"exchange_pending" as const;
 },
});


export const fenceCompensation=internalMutation({args:{id:v.id("active_exchange_checkout_attempts"),receipt:v.optional(v.any())},handler:async(ctx,{id,receipt})=>{
  if(process.env.ACTIVE_EXCHANGE_COMPENSATION_FENCE_ENABLED!=="enabled")throw Error("Equipment change compensation is unavailable.");
  const attempt=await ctx.db.get(id),proposal=attempt&&await ctx.db.get(attempt.proposalId),booking=attempt&&await ctx.db.get(attempt.bookingId);
  const manager=attempt&&await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",attempt.proposalId)).unique();
  const mapping=manager&&await ctx.db.get(manager.mappingId);
  if(!attempt||attempt.state!=="paid"||attempt.settlementDecision==="apply"||attempt.compensationHandoverReview||!attempt.sessionId||!attempt.paymentIntentId||!Number.isSafeInteger(attempt.paidObservedAt)||!proposal||(proposal.evidence??[]).some(event=>event.kind==="replacement_pickup")||!booking||booking.status!=="active"||booking.activeExchangeProposalId!==proposal._id||booking.rmv2Revision!==attempt.bookingRevision||proposal.quoteSnapshot!==attempt.quoteSnapshot||!manager||manager.state!=="confirmed"||manager.handoverState==="confirmed"||manager.handoverState==="review"||manager.fingerprint!==attempt.managerFingerprint||!mapping||mapping.managerRequestId!==attempt.managerRequestId||mapping.bookingRevision!==attempt.bookingRevision)throw Error("Equipment change compensation needs review.");
  if(receipt!==undefined){
    if(attempt.settlementDecision!=="compensate"||receipt?.requestId!==attempt.managerRequestId||receipt?.fingerprint!==attempt.managerFingerprint||receipt?.paymentAttemptId!==String(attempt._id)||receipt?.bookingId!==String(attempt.bookingId)||receipt?.bookingRevision!==attempt.bookingRevision||receipt?.stockReleased!==false||receipt?.paymentVerified!==false||typeof receipt?.receipt!=="string"||attempt.compensationFenceReceipt&&attempt.compensationFenceReceipt!==receipt.receipt)throw Error("Equipment change compensation needs review.");
    if(!attempt.compensationFenceReceipt)await ctx.db.patch(id,{compensationFenceReceipt:receipt.receipt});
  }else if(!attempt.settlementDecision)await ctx.db.patch(id,{settlementDecision:"compensate"});
  return {id:attempt._id,managerRequestId:attempt.managerRequestId,managerFingerprint:attempt.managerFingerprint,stockReleased:false as const};
}});

export const prepareCompensationRefund=internalMutation({args:{id:v.id("active_exchange_checkout_attempts")},handler:async(ctx,{id})=>{
  if(process.env.ACTIVE_EXCHANGE_COMPENSATION_EXECUTION_QUALIFIED!=="enabled")throw Error("Equipment change compensation is unavailable.");
  const attempt=await ctx.db.get(id);
  if(!attempt||attempt.state!=="paid"||attempt.settlementDecision!=="compensate"||!attempt.compensationFenceReceipt||!attempt.paymentIntentId||!attempt.sessionId||!Number.isSafeInteger(attempt.amountPence)||attempt.amountPence<=0)throw Error("Equipment change compensation needs review.");
  if(attempt.compensationRefund)return attempt.compensationRefund;
  const refund={paymentIntentId:attempt.paymentIntentId,amountPence:attempt.amountPence,attemptedAt:Date.now(),status:"unknown" as const};
  await ctx.db.patch(id,{compensationRefund:refund});
  return refund;
}});

export const recordCompensationRefund=internalMutation({args:{id:v.id("active_exchange_checkout_attempts"),refund:v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))})},handler:async(ctx,{id,refund})=>{
  const attempt=await ctx.db.get(id),previous=attempt?.compensationRefund;
  if(!attempt||attempt.state!=="paid"||attempt.settlementDecision!=="compensate"||!previous||refund.paymentIntentId!==attempt.paymentIntentId||refund.paymentIntentId!==previous.paymentIntentId||refund.amountPence!==attempt.amountPence||refund.amountPence!==previous.amountPence||refund.attemptedAt!==previous.attemptedAt||refund.status==="succeeded"&&(!refund.stripeRefundId||!/^re_[A-Za-z0-9]+$/.test(refund.stripeRefundId))||previous.stripeRefundId&&previous.stripeRefundId!==refund.stripeRefundId||previous.approvalRequestId&&previous.approvalRequestId!==refund.approvalRequestId||previous.status==="succeeded"&&refund.status!=="succeeded")throw Error("Equipment change compensation needs review.");
  await ctx.db.patch(id,{compensationRefund:refund});
}});

export const flagCompensationHandoverReview=internalMutation({args:{id:v.id("active_exchange_checkout_attempts")},handler:async(ctx,{id})=>{
  const attempt=await ctx.db.get(id);
  if(!attempt||attempt.settlementDecision!=="compensate"||!attempt.compensationRefund)throw Error("Equipment change compensation needs review.");
  if(!attempt.compensationHandoverReview)await ctx.db.patch(id,{compensationHandoverReview:true});
}});

export const recordPaid=internalMutation({args:{id:v.id("active_exchange_checkout_attempts"),sessionId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings")},handler:async(ctx,input)=>{
  const attempt=await ctx.db.get(input.id);
  if(!attempt||attempt.proposalId!==input.proposalId||attempt.bookingId!==input.bookingId||attempt.amountPence!==input.amountPence||!Number.isSafeInteger(input.amountPence)||input.amountPence<=0||!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(input.sessionId)||!/^pi_[A-Za-z0-9]+$/.test(input.paymentIntentId)||attempt.sessionId&&attempt.sessionId!==input.sessionId)throw Error("The equipment payment receipt needs review.");
  if(attempt.state==="paid"){if(attempt.paymentIntentId!==input.paymentIntentId||attempt.sessionId!==input.sessionId)throw Error("The equipment payment receipt needs review.");return {recorded:true,replayed:true};}
  if(attempt.state!=="creating"&&attempt.state!=="created"&&attempt.state!=="unpaid_terminal")throw Error("The equipment payment receipt needs review.");
  await ctx.db.patch(attempt._id,{state:"paid",sessionId:input.sessionId,paymentIntentId:input.paymentIntentId,paidObservedAt:Date.now()});
  if(process.env.ACTIVE_EXCHANGE_ATOMIC_APPLY_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_PLAN_ENABLED==="enabled"){
    const manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",attempt.proposalId)).unique();
    if(manager?.state==="confirmed"&&manager.handoverState==="confirmed")await ctx.scheduler.runAfter(0,(internal as any).activeExchangeSettlement.prepare,{proposalId:attempt.proposalId});
  }
  return {recorded:true,replayed:false};
}});

export const recordTerminal=internalMutation({args:{id:v.id("active_exchange_checkout_attempts"),sessionId:v.string(),proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),amountPence:v.number(),reason:v.union(v.literal("expired"),v.literal("failed"))},handler:async(ctx,input)=>{
  const attempt=await ctx.db.get(input.id);
  if(!attempt||attempt.proposalId!==input.proposalId||attempt.bookingId!==input.bookingId||attempt.amountPence!==input.amountPence||!Number.isSafeInteger(input.amountPence)||input.amountPence<=0||!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(input.sessionId)||attempt.sessionId&&attempt.sessionId!==input.sessionId)throw Error("The equipment payment receipt needs review.");
  if(attempt.state==="paid")return {recorded:false,paid:true};
  if(attempt.state==="unpaid_terminal"){if(attempt.sessionId!==input.sessionId||attempt.terminalReason!==input.reason)throw Error("The equipment payment receipt needs review.");return {recorded:true,replayed:true};}
  if(attempt.state!=="creating"&&attempt.state!=="created")throw Error("The equipment payment receipt needs review.");
  await ctx.db.patch(attempt._id,{state:"unpaid_terminal",sessionId:input.sessionId,terminalReason:input.reason,terminalObservedAt:Date.now()});
  return {recorded:true,replayed:false};
}});

export const bind=internalMutation({args:{...args,attemptId:v.id("active_exchange_checkout_attempts"),sessionId:v.string(),url:v.string()},handler:async(ctx,input)=>{
  if(!enabled())throw Error("Equipment change payment is unavailable.");
  const attempt=await ctx.db.get(input.attemptId),value=await current(ctx,input);
  const url=approvedStripeCheckoutUrl(input.url, input.sessionId);
  if(!attempt||!value||attempt.proposalId!==input.id||attempt.bookingId!==input.bookingId||attempt.accountId!==value.account._id||attempt.quoteSnapshot!==value.proposal.quoteSnapshot||attempt.amountPence!==value.deltaPence||!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(input.sessionId)||!url)throw Error("The original payment link needs review.");
  const manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",input.id)).unique();
  if(!manager||manager.state!=="confirmed"||manager.handoverState||manager.fingerprint!==attempt.managerFingerprint)throw Error("The original payment link needs review.");
  if(attempt.state==="created"){if(attempt.sessionId!==input.sessionId||attempt.url!==input.url)throw Error("The original payment link needs review.");return;}
  if(attempt.state!=="creating")throw Error("The original payment link needs review.");
  await ctx.db.patch(attempt._id,{state:"created",sessionId:input.sessionId,url:input.url});
  await ctx.scheduler.runAfter(5*60000,(internal as any).activeExchangeCheckout.verifyPaid,{sessionId:input.sessionId});
  await ctx.scheduler.runAfter(30*60000,(internal as any).activeExchangeCheckout.verifyPaid,{sessionId:input.sessionId});
  await ctx.scheduler.runAfter(Math.max(0,attempt.expiresAt-Date.now())+5*60000,(internal as any).activeExchangeCheckout.verifyPaid,{sessionId:input.sessionId});
}});

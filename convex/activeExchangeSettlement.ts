import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertSettlementPlan } from "./rentalSwapState";

const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const equal=(left:any,right:any)=>JSON.stringify(canonical(left))===JSON.stringify(canonical(right));

export const prepare=internalMutation({args:{proposalId:v.id("active_exchange_proposals")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_SETTLEMENT_PREPARE_ENABLED!=="enabled")throw Error("Active exchange settlement is disabled.");
  const proposal=await ctx.db.get(args.proposalId),booking=proposal&&await ctx.db.get(proposal.bookingId);
  const account=proposal&&await ctx.db.get(proposal.accountId);
  const consent=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",args.proposalId)).unique();
  const manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",args.proposalId)).unique();
  const mapping=manager&&await ctx.db.get(manager.mappingId),claim=manager&&await ctx.db.get(manager.localClaimId);
  if(!proposal||!booking||!account||account.blockedAt!=null||!consent||!manager||!mapping||!claim||proposal.status!=="accepted"||booking.status!=="active"||booking.activeExchangeProposalId!==proposal._id||proposal.accountId!==booking.accountId||consent.accountId!==booking.accountId||consent.bookingId!==booking._id||consent.quoteSnapshot!==proposal.quoteSnapshot||consent.deltaPence!==proposal.quote?.deltaPence||proposal.interestAcknowledgement?.quoteSnapshot!==proposal.quoteSnapshot||proposal.interestAcknowledgement?.deltaPence!==consent.deltaPence||proposal.interestAcknowledgement?.acknowledgedAt!==proposal.acceptedAt||manager.bookingId!==booking._id||manager.state!=="confirmed"||manager.handoverState!=="confirmed"||!manager.handoverReceipt||mapping.proposalId!==proposal._id||mapping.bookingId!==booking._id||mapping.quoteSnapshot!==proposal.quoteSnapshot||mapping.bookingRevision!==booking.rmv2Revision||claim.proposalId!==proposal._id||claim.bookingId!==booking._id||claim.mappingId!==mapping._id)throw Error("Active exchange settlement needs review.");
  let snapshot:any;try{snapshot=JSON.parse(proposal.quoteSnapshot);}catch{throw Error("Active exchange quote needs review.");}
  const restore=proposal.quote?.restore;
  if(!Array.isArray(snapshot)||snapshot.length!==6||!equal(snapshot[4],proposal.quote)||!equal(snapshot[5],proposal.exchangeTime)||!equal({...snapshot[3],lineInstanceId:proposal.replacementLineInstanceId},proposal.newLine)||!Array.isArray(restore)||restore.some((row:any)=>!Number.isSafeInteger(row.amountPence)||row.amountPence<0)||restore.reduce((sum:number,row:any)=>sum+row.amountPence,0)!==consent.restoredPence||!Number.isSafeInteger(consent.deltaPence)||!Number.isSafeInteger(consent.restoredPence))throw Error("Active exchange quote needs review.");
  if(process.env.ACTIVE_EXCHANGE_SETTLEMENT_PLAN_ENABLED==="enabled"){
    const plan=proposal.settlementPlan,change=plan?.changes?.[0],identity={version:1,lines:[{lineIndex:proposal.lineIndex,lineInstanceId:proposal.replacementLineInstanceId}]};
    if(!plan||plan.changes?.length!==1||!change?.newLine||!equal({...change.newLine,lineInstanceId:proposal.replacementLineInstanceId},proposal.newLine)||!equal(plan.replacementIdentity,identity))throw Error("Active exchange accounting needs review.");
    assertSettlementPlan({...proposal,newLine:change.newLine,replacementIdentity:identity},booking,plan);
  }
  const reservations=await Promise.all(claim.reservationIds.map(id=>ctx.db.get(id)));
  if(reservations.length!==claim.reservationSnapshot.length||reservations.some((row,index)=>!row||row.status!=="active"||row.source!=="site"||row.bookingId!==booking._id||row.externalRef!==`active-exchange:${proposal._id}`||row.endExclusive!==true||row.turnaroundBufferMinutes!==60||row.inventoryUnitId!==claim.reservationSnapshot[index].inventoryUnitId||row.start!==claim.reservationSnapshot[index].start||row.end!==claim.reservationSnapshot[index].end||row.qty!==claim.reservationSnapshot[index].qty))throw Error("Active exchange stock needs review.");
  const payment=await ctx.db.query("active_exchange_checkout_attempts").withIndex("by_proposal",q=>q.eq("proposalId",proposal._id)).unique();
  if(consent.deltaPence<=0||consent.restoredPence!==0||!payment||payment.state!=="paid"||payment.settlementDecision==="compensate"||payment.proposalId!==proposal._id||payment.bookingId!==booking._id||payment.accountId!==account._id||payment.consentId!==consent._id||payment.quoteSnapshot!==proposal.quoteSnapshot||payment.amountPence!==consent.deltaPence||payment.managerRequestId!==mapping.managerRequestId||payment.managerFingerprint!==manager.fingerprint||payment.bookingRevision!==mapping.bookingRevision||!payment.sessionId||!payment.paymentIntentId||!Number.isSafeInteger(payment.paidObservedAt))throw Error("Active exchange payment needs review.");
  const expected={proposalId:proposal._id,bookingId:booking._id,consentId:consent._id,mappingId:mapping._id,localClaimId:claim._id,managerOperationId:manager._id,checkoutAttemptId:payment._id,paymentSessionId:payment.sessionId,paymentIntentId:payment.paymentIntentId,...(process.env.ACTIVE_EXCHANGE_SETTLEMENT_PLAN_ENABLED==="enabled"?{accountingPlanSnapshot:JSON.stringify(canonical(proposal.settlementPlan))}:{}),quoteSnapshot:proposal.quoteSnapshot,deltaPence:consent.deltaPence,restoredPence:consent.restoredPence,bookingRevision:mapping.bookingRevision,handoverReceipt:manager.handoverReceipt,state:"prepared" as const};
  const previous=await ctx.db.query("active_exchange_settlement_operations").withIndex("by_proposal",q=>q.eq("proposalId",proposal._id)).unique();
  if(previous){const { _id,_creationTime,createdAt,fullHandoverReceipt,...stored }=previous;if(!equal(stored,expected))throw Error("Active exchange settlement needs review.");return {id:previous._id,replayed:true};}
  await ctx.db.patch(payment._id,{settlementDecision:"apply"});
  const id=await ctx.db.insert("active_exchange_settlement_operations",{...expected,createdAt:Date.now()});
  if(process.env.ACTIVE_EXCHANGE_ATOMIC_APPLY_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_PLAN_ENABLED==="enabled")await ctx.scheduler.runAfter(0,process.env.ACTIVE_EXCHANGE_FULL_HANDOVER_INGEST_ENABLED==="enabled"?(internal as any).activeExchangeFullHandover.fetch:(internal as any).activeExchangeApply.apply,{id});
  return {id,replayed:false};
}});

async function conversionContext(ctx:any,id:any){
  const operation=await ctx.db.get(id),booking=operation&&await ctx.db.get(operation.bookingId),mapping=operation&&await ctx.db.get(operation.mappingId),manager=operation&&await ctx.db.get(operation.managerOperationId),payment=operation?.checkoutAttemptId&&await ctx.db.get(operation.checkoutAttemptId);
  if(!operation||operation.state!=="applied"||!operation.accountingPlanSnapshot||!Number.isSafeInteger(operation.appliedBookingRevision)||operation.appliedBookingRevision<=operation.bookingRevision||!booking||booking.status!=="active"||booking.rmv2Revision!==operation.appliedBookingRevision||booking.activeExchangeProposalId!==operation.proposalId||!mapping||mapping.bookingId!==booking._id||mapping.proposalId!==operation.proposalId||mapping.quoteSnapshot!==operation.quoteSnapshot||mapping.bookingRevision!==operation.bookingRevision||!manager||manager.bookingId!==booking._id||manager.proposalId!==operation.proposalId||manager.mappingId!==mapping._id||manager.localClaimId!==operation.localClaimId||manager.state!=="confirmed"||manager.handoverState!=="confirmed"||manager.handoverReceipt!==operation.handoverReceipt||!manager.fingerprint||!payment||payment.state!=="paid"||payment.settlementDecision!=="apply"||payment.bookingId!==booking._id||payment.proposalId!==operation.proposalId||payment.quoteSnapshot!==operation.quoteSnapshot||payment.amountPence!==operation.deltaPence||payment.paymentIntentId!==operation.paymentIntentId||payment.sessionId!==operation.paymentSessionId||payment.managerFingerprint!==manager.fingerprint||payment.managerRequestId!==mapping.managerRequestId)throw Error("Active exchange conversion needs review.");
  return {operation,booking,mapping,manager};
}

export const conversionRequest=internalQuery({args:{id:v.id("active_exchange_settlement_operations")},handler:async(ctx,{id})=>{
  if(process.env.ACTIVE_EXCHANGE_CONVERSION_DISPATCH_ENABLED!=="enabled")throw Error("Active exchange conversion is unavailable.");
  const saved = await ctx.db.get(id);
  // Only acceptConversion writes this receipt. A delayed dispatch must not
  // contact Manager again after the booking has advanced to its next revision.
  if (saved?.state === "applied" && saved.managerConversionReceipt) return null;
  const {operation,mapping,manager}=await conversionContext(ctx,id);
  return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint!,bookingRevision:operation.appliedBookingRevision!};
}});

export const acceptConversion=internalMutation({args:{id:v.id("active_exchange_settlement_operations"),result:v.any()},handler:async(ctx,{id,result})=>{
  if(process.env.ACTIVE_EXCHANGE_CONVERSION_DISPATCH_ENABLED!=="enabled")throw Error("Active exchange conversion is unavailable.");
  if(result?.stockRisk!==false||result?.paymentVerified!==false||typeof result.receipt!=="string")throw Error("Active exchange conversion needs review.");
  const saved = await ctx.db.get(id);
  if (saved?.state === "applied" && saved.managerConversionReceipt) {
    if (saved.managerConversionReceipt !== result.receipt) throw Error("Active exchange conversion needs review.");
    return {accepted:true,replayed:true};
  }
  const {operation,booking,mapping,manager}=await conversionContext(ctx,id);
  let receipt:any;try{receipt=JSON.parse(result.receipt);}catch{throw Error("Active exchange conversion needs review.");}
  const windows=mapping.newItems.map((row:any)=>({managerItemId:row.itemId,start:row.start,end:row.returnAt+3600000,quantity:row.quantity}));
  if(receipt.kind!=="active_split_conversion_v1"||receipt.requestId!==mapping.managerRequestId||receipt.fingerprint!==manager.fingerprint||receipt.bookingId!==String(booking._id)||receipt.bookingRevision!==operation.appliedBookingRevision||receipt.handoverEvidence!==operation.handoverReceipt||!equal(receipt.windows,windows))throw Error("Active exchange conversion needs review.");
  await ctx.db.patch(id,{managerConversionReceipt:result.receipt});
  if(process.env.ACTIVE_EXCHANGE_INVOICE_ISSUANCE_ENABLED==="enabled")await ctx.scheduler.runAfter(0,(internal as any).activeExchangeInvoice.issueAdjustment,{settlementId:id});
  return {accepted:true,replayed:false};
}});

import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { conversionContext } from "./activeExchangeDowngrade";
import { downgradeCanonical, verifyDowngradeConversionReceipt, verifyFreshDowngradeProof } from "./lib/activeExchangeDowngradeProof";
import { verifyDowngradeManagerHealth } from "./lib/activeExchangeDowngradeHealth";
import { assertSettlementPlan } from "./rentalSwapState";
import { downgradedItemPaymentLedger } from "./lib/itemPaymentLedger";
import { assertBookingLineIdentities, reservedBookingLineIdentities } from "./lib/bookingLineIdentity";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { validExchangeHandoverTime } from "./lib/activeExchangeHandoverTime";
import { assertExchangeStockConservation, planActiveExchangeLineReservations } from "./lib/activeExchangeLineReservations";

const same=(a:unknown,b:unknown)=>JSON.stringify(downgradeCanonical(a))===JSON.stringify(downgradeCanonical(b));
function requireApply(ok:unknown): asserts ok { if(!ok)throw Error("Downgrade application needs review."); }

export const apply=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),providerProof:v.any(),managerHealth:v.any(),conversionGeneration:v.number()},handler:async(ctx,{id,providerProof,managerHealth,conversionGeneration})=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATOMIC_APPLY_QUALIFIED!=="enabled"||
    process.env.ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED!=="enabled"||
    process.env.ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED!=="enabled")throw Error("Downgrade application is unavailable.");
  const operation=await ctx.db.get(id);
  requireApply(operation);
  const stage=await ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  requireApply(stage?.receipt&&stage.signature);
  if(operation.state==="applied"){
    const refund=operation.refundId&&await ctx.db.get(operation.refundId);
    const note=await ctx.db.query("active_exchange_downgrade_adjustment_receipts").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
    requireApply(refund&&refund.bookingId===operation.bookingId&&refund.status==="succeeded"&&refund.amountPence===operation.refundPence&&
      note&&note.refundId===refund._id&&note.managerConversionReceipt===stage.receipt&&operation.conversionReceipt===stage.receipt&&
      operation.appliedBookingRevision===operation.bookingRevision+1);
    return {applied:true,replayed:true,bookingRevision:operation.appliedBookingRevision};
  }
  requireApply(operation.conversionReviewAt===undefined&&Number.isSafeInteger(conversionGeneration)&&conversionGeneration>0&&
    operation.conversionGeneration===conversionGeneration&&Number.isSafeInteger(operation.conversionLeaseUntil)&&operation.conversionLeaseUntil!>Date.now());
  const frozen=await conversionContext(ctx,id);
  requireApply(stage.snapshot===JSON.stringify(downgradeCanonical(frozen))&&same(stage.windows,frozen.windows));
  const secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET,merchant=process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID;
  const proofSecret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET;
  requireApply(secret&&merchant&&proofSecret);
  const proof=await verifyFreshDowngradeProof(providerProof,proofSecret);
  const stripeKey=process.env.STRIPE_SECRET_KEY??"";
  requireApply(/^(?:sk|rk)_(test|live)_/.test(stripeKey)&&proof.merchantAccountId===merchant&&proof.livemode===/^(?:sk|rk)_live_/.test(stripeKey)&&
    proof.requestId===frozen.requestId&&proof.fingerprint===frozen.fingerprint&&proof.bookingId===frozen.bookingId&&
    proof.bookingRevision===frozen.bookingRevision&&proof.stockRevision===stage.stockRevision&&proof.decisionReceipt===frozen.decisionReceipt&&
    proof.executionReceipt===frozen.executionReceipt&&proof.quoteFingerprint===frozen.quoteFingerprint&&proof.handoverReceipt===frozen.handoverReceipt&&
    proof.operationId===frozen.operationId&&proof.refundId===frozen.refundId&&proof.paymentIntentId===frozen.paymentIntentId&&proof.amountPence===frozen.amountPence);
  const health=await verifyDowngradeManagerHealth(managerHealth,{requestId:frozen.requestId,fingerprint:frozen.fingerprint,receipt:stage.receipt},secret);
  requireApply(health.bookingState==="original"&&health.stockRevision>stage.stockRevision);
  await verifyDowngradeConversionReceipt({receipt:stage.receipt,signature:stage.signature,replayed:true},proof,secret,stage.windows);
  const booking=await ctx.db.get(operation.bookingId),proposal=await ctx.db.get(operation.proposalId);
  const mapping=await ctx.db.query("active_exchange_stock_mappings").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique();
  const claim=await ctx.db.query("active_exchange_local_claims").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique();
  requireApply(booking&&proposal&&mapping&&claim&&claim.mappingId===mapping._id&&claim.bookingId===booking._id&&
    booking.status==="active"&&!hasBlockingRentalOperation(booking,{ownActiveExchangeId:proposal._id})&&
    booking.benefitKind!=="weekend"&&booking.invoiceSnapshot?.number&&!booking.itemPaymentLedgerRefundIds?.length);
  const plan=proposal.settlementPlan,change=plan?.changes?.[0],identity={version:1,lines:[{lineIndex:0,lineInstanceId:proposal.replacementLineInstanceId}]};
  requireApply(plan&&change?.newLine&&plan.changes.length===1&&same({...change.newLine,lineInstanceId:proposal.replacementLineInstanceId},proposal.newLine)&&
    same(plan.replacementIdentity,identity));
  assertSettlementPlan({...proposal,newLine:change.newLine,replacementIdentity:identity},booking,plan);
  requireApply(plan.adjustmentTotals.cardChargePence===0&&plan.adjustmentTotals.cardRefundPence===operation.refundPence&&
    plan.adjustmentTotals.accountCreditRestoredPence===0&&!plan.adjustmentTotals.accountCreditAppliedPence);
  const previousTotalPence=Math.round(booking.total*100);
  requireApply(Number.isFinite(booking.total)&&Number.isSafeInteger(previousTotalPence)&&previousTotalPence>=operation.refundPence&&
    Math.abs(booking.total*100-previousTotalPence)<1e-7);
  assertBookingLineIdentities([...reservedBookingLineIdentities(booking.lineItems,booking.retiredLineInstanceIds),
    {lineInstanceId:proposal.replacementLineInstanceId}]);
  const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(1);
  const priorNote=await ctx.db.query("active_exchange_downgrade_adjustment_receipts").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  requireApply(!refunds.length&&!priorNote);
  const reservations=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(501);
  const provisional=await Promise.all(claim.reservationIds.map(row=>ctx.db.get(row)));
  requireApply(reservations.length<=500&&mapping.lineWindows?.length===1&&mapping.lineWindows[0].oldLineInstanceId===proposal.oldLine.lineInstanceId&&
    mapping.lineWindows[0].replacementLineInstanceId===proposal.replacementLineInstanceId&&
    same(mapping.lineWindows[0].oldItems,mapping.oldItems)&&same(mapping.lineWindows[0].newItems,mapping.newItems));
  planActiveExchangeLineReservations(mapping,booking,proposal,reservations,provisional);
  const oldItems=mapping.oldItems,newItems=mapping.newItems.filter(row=>row.start===mapping.exchangeAt);
  const unit=(itemId:string)=>mapping.unitBindings.find(row=>row.itemId===itemId)?.inventoryUnitId;
  const original=reservations.filter(row=>row.source==="site"&&["active","confirmed"].includes(row.status)&&!row.externalRef&&row.lineInstanceId===proposal.oldLine.lineInstanceId);
  requireApply(oldItems.length>0&&newItems.length>0&&original.length===oldItems.length&&provisional.length===newItems.length&&
    mapping.newItems.length===oldItems.length+newItems.length&&oldItems.every(old=>old.start<mapping.exchangeAt&&old.returnAt>mapping.exchangeAt&&
      mapping.newItems.some(row=>row.itemId===old.itemId&&row.start===old.start&&row.returnAt===mapping.exchangeAt&&row.quantity===old.quantity))&&
    new Set(mapping.unitBindings.map(row=>row.itemId)).size===mapping.unitBindings.length&&
    new Set(mapping.unitBindings.map(row=>String(row.inventoryUnitId))).size===mapping.unitBindings.length&&
    !newItems.some(row=>oldItems.some(old=>old.itemId===row.itemId))&&
    claim.reservationSnapshot.length===provisional.length&&provisional.every((row,index)=>row&&row.source==="site"&&row.status==="active"&&
      row.bookingId===booking._id&&row.externalRef===`active-exchange:${proposal._id}`&&row.endExclusive===true&&row.turnaroundBufferMinutes===60&&
      row.inventoryUnitId===claim.reservationSnapshot[index].inventoryUnitId&&row.start===claim.reservationSnapshot[index].start&&
      row.end===claim.reservationSnapshot[index].end&&row.qty===claim.reservationSnapshot[index].qty)&&
    newItems.every(item=>unit(item.itemId)&&provisional.some(row=>row&&row.inventoryUnitId===unit(item.itemId)&&row.start===item.start&&row.end===item.returnAt+3600000&&row.qty===item.quantity))&&
    oldItems.every(item=>unit(item.itemId)&&original.some(row=>row.inventoryUnitId===unit(item.itemId)&&row.listingId===proposal.oldLine.listingId&&
      row.start===item.start&&row.end===item.returnAt+3600000&&row.qty===item.quantity&&row.endExclusive===true&&row.turnaroundBufferMinutes===60)));
  assertExchangeStockConservation([...original,...provisional],[...original.map(row=>({...row,end:mapping.exchangeAt+3600000})),...provisional]);
  const priorHandovers=await ctx.db.query("rental_handover_receipts").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(501);
  const pickup=(proposal.evidence??[]).filter(row=>row.kind==="replacement_pickup"&&row.lineInstanceId===proposal.replacementLineInstanceId);
  const returned=(proposal.evidence??[]).filter(row=>row.kind==="old_return"&&row.lineInstanceId===proposal.oldLine.lineInstanceId);
  const handover=JSON.parse(frozen.handoverReceipt);
  requireApply(priorHandovers.length<=500&&pickup.length===1&&pickup[0].quantity===proposal.newLine.qty&&
    validExchangeHandoverTime(proposal,mapping,pickup[0].occurredAt)&&handover.occurredAt===pickup[0].occurredAt&&
    returned.length>0&&returned.every(row=>Number.isSafeInteger(row.quantity)&&row.quantity>0&&Number.isSafeInteger(row.occurredAt)&&
      row.occurredAt<=mapping.exchangeAt&&row.occurredAt>=Math.min(...oldItems.map(item=>item.start)))&&
    returned.reduce((sum,row)=>sum+row.quantity,0)===proposal.oldLine.qty&&
    handoverReceiptTotals(booking.lineItems,priorHandovers,booking)[proposal.oldLine.lineInstanceId]===proposal.oldLine.qty);
  const lines=[proposal.newLine],funding=plan.nextAllFunding.map((row:any,index:number)=>({...row,...(booking.fundingIdentityVersion==="line-id-v1"?{lineInstanceId:lines[index].lineInstanceId}:{})}));
  const attempt=operation.refundAttempts![0],now=Date.now();
  requireApply(Number.isSafeInteger(attempt.attemptedAt)&&attempt.attemptedAt>0);
  const refundId=await ctx.db.insert("rental_refunds",{bookingId:booking._id,expectedAccountId:operation.accountId,
    requestId:`active-exchange-downgrade-${id}`,amountPence:operation.refundPence,reason:"Active equipment downgrade",status:"succeeded",
    allocations:[{paymentIntentId:frozen.paymentIntentId,amountPence:frozen.amountPence}],
    parts:[{paymentIntentId:frozen.paymentIntentId,stripeRefundId:frozen.refundId,status:"succeeded",amountPence:frozen.amountPence}],
    stripeRefundId:frozen.refundId,createdAt:now,updatedAt:now});
  const refund=await ctx.db.get(refundId);
  const ledger=downgradedItemPaymentLedger(booking,lines,funding,plan.changes,refund?[refund]:[],refundId,operation.refundPence);
  requireApply(ledger);
  const oldTotal=Math.round(proposal.oldLine.lineTotal*100),newTotal=Math.round(proposal.newLine.lineTotal*100);
  requireApply(Number.isSafeInteger(oldTotal)&&Number.isSafeInteger(newTotal)&&newTotal>=0&&oldTotal>=newTotal&&
    typeof proposal.oldLine.title==="string"&&typeof proposal.newLine.title==="string"&&proposal.oldLine.qty===proposal.newLine.qty);
  for(const row of original)await ctx.db.patch(row._id,{end:mapping.exchangeAt+3600000});
  for(const row of provisional)await ctx.db.patch(row!._id,{status:"confirmed",externalRef:undefined,lineInstanceId:proposal.replacementLineInstanceId,listingId:proposal.newLine.listingId});
  await ctx.db.insert("rental_handover_receipts",{bookingId:booking._id,requestId:`active-exchange-${proposal._id}`,
    items:[{lineInstanceId:proposal.replacementLineInstanceId,quantity:proposal.newLine.qty}],
    lineSnapshots:[{lineInstanceId:proposal.replacementLineInstanceId,listingId:proposal.newLine.listingId,title:proposal.newLine.title,lineQuantity:proposal.newLine.qty}],
    actor:"active_exchange",createdAt:pickup[0].occurredAt});
  await ctx.db.patch(booking._id,{lineItems:lines,retiredLineInstanceIds:[...(booking.retiredLineInstanceIds??[]),proposal.oldLine.lineInstanceId],
    exchangeRetiredLineSnapshots:[...(booking.exchangeRetiredLineSnapshots??[]),{lineInstanceId:proposal.oldLine.lineInstanceId,qty:proposal.oldLine.qty}],
    replacementValues:plan.values,subtotal:plan.nextSubtotalPence/100,discount:plan.nextDiscountPence/100,total:(previousTotalPence-operation.refundPence)/100,
    checkoutLineFunding:funding,checkoutLineCreditSources:plan.nextAllCreditSources,itemPaymentLedger:ledger,
    itemPaymentLedgerRefundIds:[refundId],activeExchangeProposalId:undefined});
  await queueRmv2Sync(ctx,booking._id);
  const updated=await ctx.db.get(booking._id);
  requireApply(updated?.rmv2Revision===operation.bookingRevision+1);
  await ctx.db.patch(id,{state:"applied",refundId,appliedAt:now,appliedBookingRevision:updated.rmv2Revision,conversionReceipt:stage.receipt});
  const noteId=await ctx.db.insert("active_exchange_downgrade_adjustment_receipts",{operationId:id,proposalId:proposal._id,bookingId:booking._id,
    accountId:operation.accountId,refundId,issuedAt:now,currency:"GBP",cardRefundPence:operation.refundPence,
    originalInvoiceNumber:booking.invoiceSnapshot!.number,documentNumber:`DBC-AX-CN-${proposal._id}`,
    oldTitle:proposal.oldLine.title,newTitle:proposal.newLine.title,quantity:proposal.oldLine.qty,oldLineTotalPence:oldTotal,
    newLineTotalPence:newTotal,managerConversionReceipt:stage.receipt,emailState:"pending"});
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_INVOICE_EMAIL_ENABLED==="enabled")
    await ctx.scheduler.runAfter(0,(internal as any).invoice.activeExchangeDowngradeEmail,{receiptId:noteId});
  return {applied:true,replayed:false,bookingRevision:updated.rmv2Revision,noteId};
}});

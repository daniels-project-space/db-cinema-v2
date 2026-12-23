import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { conversionContext } from "./activeExchangeDowngrade";
import { downgradeCanonical, validDowngradeProofPayload, verifyDowngradeConversionReceipt } from "./lib/activeExchangeDowngradeProof";

const serialize = (value:unknown) => JSON.stringify(downgradeCanonical(value));
function requireStaging() {
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED!=="enabled")
    throw Error("Downgrade conversion staging is unavailable.");
}

// Save the pre-conversion revision before any future request to Manager. A retry
// must reuse this revision, even if Manager has since committed the conversion.
async function requireGeneration(ctx:any,id:any,generation:number) {
  const op=await ctx.db.get(id);
  if(!Number.isSafeInteger(generation)||!op||op.state!=="prepared"||op.conversionReviewAt||
    op.conversionGeneration!==generation||!op.conversionLeaseUntil||op.conversionLeaseUntil<=Date.now())
    throw Error("Downgrade conversion attempt expired.");
}
export const stage=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),stockRevision:v.number(),generation:v.number()},handler:async(ctx,{id,stockRevision,generation})=>{
  requireStaging();
  await requireGeneration(ctx,id,generation);
  if(!Number.isSafeInteger(stockRevision)||stockRevision<1)throw Error("Downgrade conversion staging needs review.");
  const frozen=await conversionContext(ctx,id);
  const snapshot=serialize(frozen);
  const prior=await ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  if(prior) {
    if(prior.snapshot!==snapshot)throw Error("Downgrade conversion staging changed.");
    return {stockRevision:prior.stockRevision,replayed:true};
  }
  await ctx.db.insert("active_exchange_downgrade_conversion_staging",{
    operationId:id,stockRevision,snapshot,windows:frozen.windows,stagedAt:Date.now()
  });
  return {stockRevision,replayed:false};
}});

export const read=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id})=>{
  requireStaging();
  const frozen=await conversionContext(ctx,id);
  const row=await ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  if(!row||row.snapshot!==serialize(frozen))throw Error("Downgrade conversion staging changed.");
  return {stockRevision:row.stockRevision,frozen,receipt:row.receipt??null,signature:row.signature??null};
}});

// This records a verified immutable Manager receipt only. It never changes
// booking, inventory, invoice, or money. The caller must be an internal action.
export const recordReceipt=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),proof:v.any(),response:v.any(),generation:v.number()},handler:async(ctx,{id,proof,response,generation})=>{
  requireStaging();
  await requireGeneration(ctx,id,generation);
  const secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET;
  const merchant=process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID;
  if(!secret||!merchant)throw Error("Downgrade conversion receipt is unavailable.");
  const frozen=await conversionContext(ctx,id);
  const row=await ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  if(!row||row.snapshot!==serialize(frozen)||!validDowngradeProofPayload(proof,proof?.issuedAt)||
    proof.issuedAt>Date.now()||proof.requestId!==frozen.requestId||proof.fingerprint!==frozen.fingerprint||
    proof.bookingId!==frozen.bookingId||proof.bookingRevision!==frozen.bookingRevision||proof.stockRevision!==row.stockRevision||
    proof.decisionReceipt!==frozen.decisionReceipt||proof.executionReceipt!==frozen.executionReceipt||
    proof.quoteFingerprint!==frozen.quoteFingerprint||proof.handoverReceipt!==frozen.handoverReceipt||
    proof.operationId!==frozen.operationId||proof.refundId!==frozen.refundId||proof.paymentIntentId!==frozen.paymentIntentId||
    proof.amountPence!==frozen.amountPence||proof.merchantAccountId!==merchant)throw Error("Downgrade conversion receipt needs review.");
  const verified=await verifyDowngradeConversionReceipt(response,proof,secret,row.windows);
  if(row.receipt) {
    if(row.receipt!==verified.receipt||row.signature!==verified.signature)throw Error("Downgrade conversion receipt changed.");
    return {replayed:true};
  }
  await ctx.db.patch(row._id,{receipt:verified.receipt,signature:verified.signature,receiptAt:Date.now()});
  return {replayed:false};
}});

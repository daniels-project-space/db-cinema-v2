import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { boundedResponseText } from "./lib/boundedResponseText";
import { queueOwnerNotification } from "./lib/adminPush";

const maxAttempts=8;
function available() {
  return ["ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_WORKER_ENABLED","ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED",
    "ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED","ACTIVE_EXCHANGE_DOWNGRADE_ATOMIC_APPLY_QUALIFIED",
    "ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED"].every(name=>process.env[name]==="enabled");
}

export const progress=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id})=>{
  if(!available())throw Error("Downgrade conversion is unavailable.");
  const operation=await ctx.db.get(id);
  if(!operation)throw Error("Downgrade conversion needs review.");
  if(operation.conversionReviewAt)throw Error("Downgrade conversion requires manual review.");
  const stage=await ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",id)).unique();
  if(operation.state==="applied")return {applied:true,stockRevision:stage?.stockRevision??null,hasReceipt:!!stage?.receipt};
  if(operation.state!=="prepared")throw Error("Downgrade conversion needs review.");
  return {applied:false,stockRevision:stage?.stockRevision??null,hasReceipt:!!stage?.receipt};
}});

const leaseMs=180000;
export const claim=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),attempt:v.number()},handler:async(ctx,{id,attempt})=>{
  if(!available()||!Number.isSafeInteger(attempt)||attempt<0||attempt>=maxAttempts)return {claimed:false as const};
  const op=await ctx.db.get(id),now=Date.now();
  if(!op||op.state!=="prepared"||!op.conversionQueuedAt||op.conversionReviewAt||
    (op.conversionGeneration??0)!==attempt||(op.conversionLeaseUntil??0)>now)return {claimed:false as const};
  const generation=attempt+1;
  await ctx.db.patch(id,{conversionGeneration:generation,conversionLeaseUntil:now+leaseMs});
  await ctx.scheduler.runAfter(leaseMs+1000,(internal as any).activeExchangeDowngradeConversion.expire,{id,generation});
  return {claimed:true as const,generation,leaseUntil:now+leaseMs};
}});

export const expire=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),generation:v.number()},handler:async(ctx,{id,generation})=>{
  if(!available())return {recorded:false};
  const op=await ctx.db.get(id),now=Date.now();
  if(!op||op.state!=="prepared"||op.conversionReviewAt||op.conversionGeneration!==generation||
    !op.conversionLeaseUntil||op.conversionLeaseUntil>now)return {recorded:false};
  await ctx.db.patch(id,{conversionLeaseUntil:undefined,...(generation>=maxAttempts?{conversionReviewAt:now}:{})});
  if(generation>=maxAttempts){
    await queueOwnerNotification(ctx,{eventKey:`active-exchange-downgrade-conversion-review:${id}`,kind:"checkout_failure",
      accountId:op.accountId,bookingId:op.bookingId,title:"Equipment downgrade needs review",
      body:"The refund succeeded but the equipment change could not be completed safely. Check the Manager conversion receipt and current stock before taking action. Do not issue another refund."});
  }else await ctx.scheduler.runAfter(Math.min(3600000,30000*2**(generation-1)),
    (internal as any).activeExchangeDowngradeConversion.run,{id,attempt:generation});
  return {recorded:true};
}});

// Each claimed attempt schedules lease expiry before making a remote request. A crash
// after Manager commits is recovered with the original staged revision and a
// fresh proof. Manager must return the same signed immutable receipt on replay.
export const run=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),attempt:v.number()},
  handler:async(ctx,{id,attempt}):Promise<{applied:boolean;replayed?:boolean}>=>{
    if(!available())throw Error("Downgrade conversion is unavailable.");
    if(!Number.isSafeInteger(attempt)||attempt<0||attempt>=maxAttempts)throw Error("Invalid downgrade conversion attempt.");
    const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_CAPABILITY;
    const statusSecret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_STATUS_CAPABILITY;
    if(!base||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base)||!secret||secret.length<32||secret.length>512||
      !statusSecret||statusSecret.length<32||statusSecret.length>512||statusSecret===secret||
      !process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID||
      (process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET??"").length<32||
      (process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET??"").length<32||
      process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET===process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET)
      throw Error("Downgrade conversion is unavailable.");
    const claimed:any=await ctx.runMutation((internal as any).activeExchangeDowngradeConversion.claim,{id,attempt});
    if(!claimed.claimed)return {applied:false};
    const conversionGeneration=claimed.generation;
    const progress:any=await ctx.runQuery((internal as any).activeExchangeDowngradeConversion.progress,{id});
    if(progress.applied)return {applied:true,replayed:true};
    let stockRevision=progress.stockRevision;
    if(stockRevision===null){
      const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,{id,sourceIndex:0});
      if(status.needsReview||!Number.isSafeInteger(status.stockRevision)||status.stockRevision<1)
        throw Error("Downgrade conversion needs review.");
      const staged:any=await ctx.runMutation((internal as any).activeExchangeDowngradeStaging.stage,{id,stockRevision:status.stockRevision,generation:conversionGeneration});
      stockRevision=staged.stockRevision;
    }
    const staged:any=await ctx.runQuery((internal as any).activeExchangeDowngradeStaging.read,{id});
    if(staged.stockRevision!==stockRevision)throw Error("Downgrade conversion needs review.");
    if(!staged.receipt){
      const proof:any=await ctx.runAction((internal as any).activeExchangeDowngradeProof.prepareProof,{id,stockRevision});
      if(proof?.payload?.stockRevision!==stockRevision||!Number.isSafeInteger(proof.payload.expiresAt)||
        proof.payload.expiresAt>claimed.leaseUntil||proof.payload.requestId!==staged.frozen.requestId||
        proof.payload.fingerprint!==staged.frozen.fingerprint||proof.payload.operationId!==staged.frozen.operationId)
        throw Error("Downgrade conversion needs review.");
      const response=await fetch(new URL("/dbcinema/active-exchange-downgrade-conversion",base).toString(),{
        method:"POST",headers:{"content-type":"application/json","x-exchange-conversion-capability":secret},
        body:JSON.stringify({requestId:proof.payload.requestId,fingerprint:proof.payload.fingerprint,proof}),
        signal:AbortSignal.timeout(15000)
      });
      if(!response.ok)throw Error("Downgrade conversion needs review.");
      let text:string;try{text=await boundedResponseText(response,200000);}catch{throw Error("Downgrade conversion needs review.");}
      let receipt:unknown;try{receipt=JSON.parse(text);}catch{throw Error("Downgrade conversion needs review.");}
      await ctx.runMutation((internal as any).activeExchangeDowngradeStaging.recordReceipt,{id,proof:proof.payload,response:receipt,generation:conversionGeneration});
    }
    // Re-read Stripe immediately before the atomic local transaction.
    const providerProof:any=await ctx.runAction((internal as any).activeExchangeDowngradeProof.prepareProof,{id,stockRevision});
    const saved:any=await ctx.runQuery((internal as any).activeExchangeDowngradeStaging.read,{id});
    if(saved.stockRevision!==stockRevision||!saved.receipt||!saved.signature)throw Error("Downgrade conversion needs review.");
    const healthResponse=await fetch(new URL("/dbcinema/active-exchange-downgrade-conversion-status",base).toString(),{
      method:"POST",headers:{"content-type":"application/json","x-exchange-conversion-status-capability":statusSecret},
      body:JSON.stringify({requestId:saved.frozen.requestId,fingerprint:saved.frozen.fingerprint,receipt:saved.receipt,signature:saved.signature}),
      signal:AbortSignal.timeout(8000)
    });
    if(!healthResponse.ok)throw Error("Downgrade manager status needs review.");
    let healthText:string;try{healthText=await boundedResponseText(healthResponse,200000);}catch{throw Error("Downgrade manager status needs review.");}
    let managerHealth:unknown;try{managerHealth=JSON.parse(healthText);}catch{throw Error("Downgrade manager status needs review.");}
    const result:any=await ctx.runMutation((internal as any).activeExchangeDowngradeApply.apply,{id,providerProof,managerHealth,conversionGeneration});
    if(result?.applied!==true)throw Error("Downgrade conversion needs review.");
    return {applied:true,replayed:!!result.replayed};

  }
});

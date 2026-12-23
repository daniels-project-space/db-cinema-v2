"use node";
import Stripe from "stripe";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { boundedResponseText } from "./lib/boundedResponseText";
import { recoverApprovedRefund, type RefundReceipt } from "./lib/approvedRefund";

export const inspect = internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<{status:string;managerReview:boolean}>=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED!=="enabled"||!process.env.STRIPE_SECRET_KEY)throw Error("Downgrade reconciliation is unavailable.");
  const needed=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationNeeded,{id:args.id});
  if(!needed)return {status:"superseded",managerReview:false};
  const snapshot:any=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationSnapshot,args);
  let managerReview=!!snapshot.fundingConflict,managerConflict=!!snapshot.fundingConflict,stockRevision:number|undefined;
  try{const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);managerReview=managerReview||status.needsReview;managerConflict=managerConflict||status.needsReview;stockRevision=status.stockRevision;}catch{managerReview=true;}
  let receipt:RefundReceipt;
  try{receipt=await recoverApprovedRefund(new Stripe(process.env.STRIPE_SECRET_KEY),snapshot.attempt,{currency:"GBP",idempotencyKey:snapshot.key,now:Date.now(),maxRefunds:100,readOnly:true,metadata:snapshot.metadata,persist:async()=>{throw Error("Read-only reconciliation cannot create a refund.");}});}
  catch(error){try{const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);managerConflict=managerConflict||status.needsReview||(stockRevision!==undefined&&stockRevision!==status.stockRevision);}catch{}if(managerConflict)await ctx.runMutation((internal as any).activeExchangeDowngradeState.recordReconciliation,{...args,expected:snapshot.attempt,receipt:snapshot.attempt,managerConflict:true});throw error;}
  try{const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);const changed=stockRevision!==undefined&&stockRevision!==status.stockRevision;managerReview=managerReview||status.needsReview||changed;managerConflict=managerConflict||status.needsReview||changed;}catch{managerReview=true;}
  const recorded:any=await ctx.runMutation((internal as any).activeExchangeDowngradeState.recordReconciliation,{...args,expected:snapshot.attempt,receipt,managerConflict});managerReview=managerReview||recorded.conflictLatched;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_RETRY_ENABLED==="enabled"&&!recorded.conflictLatched&&receipt.status!=="failed"&&(receipt.status!=="succeeded"||managerReview))await ctx.runMutation((internal as any).activeExchangeDowngradeRetry.enqueue,args);
  return {status:recorded.conflictLatched?"review":receipt.status,managerReview};
}});

export const readManagerStatus=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<{needsReview:boolean;stockRevision:number}>=>{
  const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_STATUS_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_STATUS_SITE_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base))throw Error("Downgrade status is unavailable.");
  const snapshot:any=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationSnapshot,args);
  const response=await fetch(`${new URL(base).origin}/dbcinema/active-exchange-downgrade-status`,{method:"POST",headers:{"content-type":"application/json","x-exchange-status-capability":secret},body:JSON.stringify(snapshot.managerRequest),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Downgrade status needs review.");let text:string;try{text=await boundedResponseText(response,65536);}catch{throw Error("Downgrade status needs review.");}let result:any;try{result=JSON.parse(text);}catch{throw Error("Downgrade status needs review.");}
  if(result?.receipt!==snapshot.managerDecision||typeof result.needsReview!=="boolean"||result.paymentStatus!=="unknown"||!Number.isSafeInteger(result.stockRevision)||result.stockRevision<1)throw Error("Downgrade status needs review.");return {needsReview:result.needsReview,stockRevision:result.stockRevision};
}});

export const runRetry=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),generation:v.number()},handler:async(ctx,args):Promise<void>=>{
  const claim:any=await ctx.runMutation((internal as any).activeExchangeDowngradeRetry.claim,args);if(!claim.claimed)return;
  let result={status:"unknown",managerReview:true};
  try{result=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.inspect,{id:args.id,sourceIndex:args.sourceIndex});}catch{}
  await ctx.runMutation((internal as any).activeExchangeDowngradeRetry.finish,{id:args.id,sourceIndex:args.sourceIndex,generation:claim.generation,...result});
}});

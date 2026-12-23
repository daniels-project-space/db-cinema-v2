"use node";
import Stripe from "stripe";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { recoverApprovedRefund, type RefundReceipt } from "./lib/approvedRefund";

/** Narrow, disabled-by-default provider boundary. Manager qualification remains a separate gate. */
export const execute=internalAction({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id}):Promise<{status:string;managerReview:boolean}>=>{
  const key=process.env.STRIPE_SECRET_KEY;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROVIDER_WRITE_ENABLED!=="enabled"||process.env.ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED!=="enabled"||process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED!=="enabled"||!key)throw Error("Downgrade provider execution is unavailable.");
  const args={id,sourceIndex:0};let armed=false;
  try {
    const state:any=await ctx.runQuery((internal as any).activeExchangeDowngradeState.providerExecutionState,{id});
    if(!state.started){
      const attestation:any=await ctx.runAction((internal as any).activeExchangeFundingAttestation.inspect,{id});
      if(attestation.refundedPence!==0)throw Error("Existing refunds need review before a downgrade.");
      await ctx.runAction((internal as any).activeExchangeDowngrade.armAttemptWithManager,args);
    }
    armed=true;
    let snapshot:any=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationSnapshot,args);
    let managerReview=!!snapshot.fundingConflict,managerConflict=!!snapshot.fundingConflict,revision:number|undefined;
    try{const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);managerReview=managerReview||status.needsReview;managerConflict=managerConflict||status.needsReview;revision=status.stockRevision;}catch{managerReview=true;}
    let expected=snapshot.attempt;
    const persist=async(receipt:RefundReceipt):Promise<void>=>{
      const result:any=await ctx.runMutation((internal as any).activeExchangeDowngradeState.recordReconciliation,{...args,expected,receipt,managerConflict});
      managerConflict=managerConflict||result.conflictLatched;managerReview=managerReview||managerConflict;
      snapshot=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationSnapshot,args);expected=snapshot.attempt;
    };
    const client=new Stripe(key);
    const receipt=await recoverApprovedRefund(client,expected,{currency:"GBP",idempotencyKey:snapshot.key,now:Date.now(),maxRefunds:100,metadata:snapshot.metadata,readOnly:managerReview,persist,
      beforeCreate:async()=>{
        const attestation:any=await ctx.runAction((internal as any).activeExchangeFundingAttestation.inspect,{id,allowStarted:true});
        if(attestation.refundedPence!==0)throw Error("Existing refunds need review before a downgrade.");
        const latest:any=await ctx.runQuery((internal as any).activeExchangeDowngradeState.reconciliationSnapshot,args);
        if(latest.fundingConflict||JSON.stringify(latest.attempt)!==JSON.stringify(expected))throw Error("Downgrade funding changed before the refund.");
        const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);
        if(status.needsReview||revision===undefined||status.stockRevision!==revision)throw Error("Downgrade stock changed before the refund.");
      }});
    try{const status:any=await ctx.runAction((internal as any).activeExchangeDowngradeReconciliation.readManagerStatus,args);if(status.needsReview||revision===undefined||status.stockRevision!==revision){managerReview=true;managerConflict=true;}}
    catch{managerReview=true;managerConflict=true;}
    await persist(receipt);
    return {status:managerConflict?"review":receipt.status,managerReview};
  } finally {
    if(armed&&process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_RETRY_ENABLED==="enabled"){
      try{await ctx.runMutation((internal as any).activeExchangeDowngradeRetry.enqueue,args);}catch{/* Existing attempt remains visible for reconciliation. */}
    }
  }
}});

import {internalAction} from "./_generated/server";
import {internal} from "./_generated/api";
export const push=internalAction({args:{},handler:async(ctx)=>{
 if(process.env.RMV2_OUTBOUND_ENABLED==="false")return;
 const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.RMV2_WEBHOOK_SECRET;if(!base||!secret)return;
 const leaseToken=crypto.randomUUID(),snapshot=await ctx.runMutation(internal.managerCheckoutStock.snapshot,{leaseToken});if(!snapshot)return;
 let ok=false,reason="transport_failed",managerRevision:number|undefined;
 try{
  const response=await fetch(new URL("/dbcinema/stock-holds",base),{method:"POST",headers:{"Content-Type":"application/json","x-dbcinema-sync-token":secret},body:JSON.stringify(snapshot),signal:AbortSignal.timeout(12000)});
  if(response.ok){reason="invalid_receipt";const receipt=await response.json();ok=receipt?.ok===true&&receipt.revision===snapshot.revision;if(receipt?.ok===true&&Number.isSafeInteger(receipt.revision)&&receipt.revision>snapshot.revision)managerRevision=receipt.revision;}else reason="http_"+response.status;
 }catch{}
 await ctx.runMutation(internal.managerCheckoutStock.record,{revision:snapshot.revision,leaseToken,ok,...(!ok?{reason}:{}),...(managerRevision!==undefined?{managerRevision}:{})});
}});

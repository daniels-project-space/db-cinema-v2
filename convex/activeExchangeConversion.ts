import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

export const dispatch=internalAction({args:{id:v.id("active_exchange_settlement_operations"),attempt:v.optional(v.number())},handler:async(ctx,{id,attempt=0}):Promise<{accepted:boolean;retryScheduled?:boolean}>=>{
  if(process.env.ACTIVE_EXCHANGE_CONVERSION_DISPATCH_ENABLED!=="enabled")throw Error("Active exchange conversion is unavailable.");
  if(!Number.isSafeInteger(attempt)||attempt<0||attempt>10)throw Error("Active exchange conversion needs review.");
  const args=await ctx.runQuery(internal.activeExchangeSettlement.conversionRequest,{id});
  if(args===null)return {accepted:true};
  const result:any=await ctx.runAction((internal as any).sharedStockBridge.send,{request:{operation:"convertActiveSplit",args}}).catch(() => null);
  if(result?.status==="capacity_conflict")throw Error("Active exchange conversion needs review.");
  if(result?.status!=="confirmed"){
    if(attempt>=10)throw Error("Active exchange conversion needs review.");
    await ctx.scheduler.runAfter(120000,(internal as any).activeExchangeConversion.dispatch,{id,attempt:attempt+1});
    return {accepted:false,retryScheduled:true};
  }
  await ctx.runMutation((internal as any).activeExchangeSettlement.acceptConversion,{id,result:result.result});
  return {accepted:true};
}});

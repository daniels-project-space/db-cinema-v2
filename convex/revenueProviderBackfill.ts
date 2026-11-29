import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { assertAdmin } from "./adminAuth";
import { v } from "convex/values";

const row = v.object({ transactionId:v.string(), created:v.number(), currency:v.string(), amount:v.number(), fee:v.number(), net:v.number(), type:v.string(), sourceId:v.optional(v.string()),paymentIntentId:v.optional(v.string()),evidenceState:v.optional(v.union(v.literal("linked"),v.literal("unclassified"))) });

export const begin = internalMutation({
  args:{requestId:v.string(),accountId:v.string(),livemode:v.boolean(),from:v.number(),through:v.number()},
  handler:async(ctx,args)=>{
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(args.requestId)||!/^acct_[A-Za-z0-9]+$/.test(args.accountId)||!Number.isSafeInteger(args.from)||!Number.isSafeInteger(args.through)||args.from<0||args.through<args.from||args.through-args.from>31*86400||args.through>Math.floor(Date.now()/1000)) throw Error("Invalid scan parameters");
    const existing=await ctx.db.query("revenue_provider_scans").withIndex("by_request",q=>q.eq("requestId",args.requestId)).unique();
    if(existing){if(existing.accountId!==args.accountId||existing.livemode!==args.livemode||existing.from!==args.from||existing.through!==args.through)throw Error("Scan identity mismatch");return existing._id;}
    if((await ctx.db.query("revenue_provider_scans").take(1000)).length>=1000)throw Error("Scan capacity reached");
    return await ctx.db.insert("revenue_provider_scans",{...args,state:"running",pages:0,updatedAt:Date.now()});
  },
});
export const throttle = internalMutation({args:{},handler:async(ctx)=>{
  const now=Date.now(),limit=await ctx.db.query("revenue_provider_scan_limits").withIndex("by_key",q=>q.eq("key","global")).unique();
  if(limit&&now<limit.nextAllowedAt)throw Error("Scan rate limited");
  const fresh=!limit||now-limit.windowStart>=86400000;
  if(!fresh&&(limit?.count??0)>=1000)throw Error("Daily scan limit reached");
  const next={key:"global",windowStart:fresh?now:limit!.windowStart,count:fresh?1:limit!.count+1,nextAllowedAt:now+2000};
  if(limit)await ctx.db.patch(limit._id,next);else await ctx.db.insert("revenue_provider_scan_limits",next);
}});

export const get = internalQuery({args:{id:v.id("revenue_provider_scans")},handler:async(ctx,{id})=>await ctx.db.get(id)});

export const removeFinishedScan = mutation({args:{token:v.string(),id:v.id("revenue_provider_scans")},handler:async(ctx,{token,id})=>{
  const scan=await ctx.db.get(id);
  await assertAdmin(ctx,token,"revenueProviderBackfill.removeFinishedScan",{entityId:String(id),...(scan?{reason:JSON.stringify({requestId:scan.requestId,accountId:scan.accountId,livemode:scan.livemode,from:scan.from,through:scan.through,pages:scan.pages})}:{})});
  if(!scan||scan.state!=="exhausted")throw Error("Only completed scans can be removed");
  await ctx.db.delete(id);
}});

export const abandonScan = mutation({args:{token:v.string(),id:v.id("revenue_provider_scans"),requestId:v.string(),reason:v.string()},handler:async(ctx,{token,id,requestId,reason})=>{
  const scan=await ctx.db.get(id);
  await assertAdmin(ctx,token,"revenueProviderBackfill.abandonScan",{entityId:String(id),reason:JSON.stringify({requestId:scan?.requestId,accountId:scan?.accountId,livemode:scan?.livemode,from:scan?.from,through:scan?.through,pages:scan?.pages,reason:reason.trim()})});
  if(!scan||scan.state==="exhausted"||scan.requestId!==requestId||reason.trim().length<8||reason.length>300)throw Error("Confirm the unfinished scan and provide a reason");
  await ctx.db.delete(id);
}});

export const commitPage = internalMutation({
  args:{id:v.id("revenue_provider_scans"),expectedCursor:v.optional(v.string()),rows:v.array(row),hasMore:v.boolean()},
  handler:async(ctx,args)=>{
    const scan=await ctx.db.get(args.id);
    if(!scan||scan.state!=="running"||scan.cursor!==args.expectedCursor)return false;
    if(args.rows.length>50||args.hasMore&&args.rows.length===0)throw Error("Invalid provider page");
    const ids=new Set<string>();
    for(const entry of args.rows){
      if(!/^txn_[A-Za-z0-9]+$/.test(entry.transactionId)||ids.has(entry.transactionId)||entry.transactionId===args.expectedCursor||!Number.isSafeInteger(entry.created)||entry.created<scan.from||entry.created>scan.through||!/^[a-z]{3}$/.test(entry.currency)||![entry.amount,entry.fee,entry.net].every(Number.isSafeInteger)||entry.amount-entry.fee!==entry.net||!entry.type||entry.type.length>100||entry.sourceId!==undefined&&!/^[A-Za-z0-9_]{1,200}$/.test(entry.sourceId))throw Error("Invalid provider transaction");
      const validSource=entry.type==="charge"&&/^ch_[A-Za-z0-9]+$/.test(entry.sourceId??"")||entry.type==="refund"&&/^re_[A-Za-z0-9]+$/.test(entry.sourceId??"");
      if(entry.evidenceState==="linked"&&(!validSource||!entry.paymentIntentId||!/^pi_[A-Za-z0-9]+$/.test(entry.paymentIntentId))||entry.evidenceState!=="linked"&&entry.paymentIntentId)throw Error("Invalid provider transaction evidence");
      ids.add(entry.transactionId);
      const previous=await ctx.db.query("revenue_provider_transactions").withIndex("by_provider_id",q=>q.eq("accountId",scan.accountId).eq("livemode",scan.livemode).eq("transactionId",entry.transactionId)).unique();
      if(previous){for(const field of ["created","currency","amount","fee","net","type","sourceId"] as const)if(previous[field]!==entry[field])throw Error("Provider transaction changed");
        if(previous.evidenceState!=="conflict"){
          if(previous.paymentIntentId&&previous.paymentIntentId!==entry.paymentIntentId)await ctx.db.patch(previous._id,{evidenceState:"conflict",paymentIntentId:undefined});
          else if(entry.paymentIntentId&&!previous.paymentIntentId)await ctx.db.patch(previous._id,{evidenceState:"linked",paymentIntentId:entry.paymentIntentId});}}
      else await ctx.db.insert("revenue_provider_transactions",{accountId:scan.accountId,livemode:scan.livemode,...entry});
    }
    const pages=scan.pages+1;
    await ctx.db.patch(args.id,{cursor:args.rows.at(-1)?.transactionId??scan.cursor,state:args.hasMore?(pages>=100?"limit_reached":"running"):"exhausted",pages,updatedAt:Date.now()});
    return true;
  },
});


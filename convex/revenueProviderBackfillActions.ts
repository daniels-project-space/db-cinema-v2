"use node";
import Stripe from "stripe";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

export const readPage = internalAction({args:{id:v.id("revenue_provider_scans")},handler:async(ctx,{id}):Promise<{state:string;canonicalCoverageEstablished:false}>=>{
  const scan=await ctx.runQuery((internal as any).revenueProviderBackfill.get,{id});
  if(!scan)throw Error("Scan not found");
  if(scan.state!=="running")return {state:scan.state,canonicalCoverageEstablished:false};
  const key=process.env.STRIPE_SECRET_KEY;if(!key||!(scan.livemode?/^(sk|rk)_live_/:/^(sk|rk)_test_/).test(key))throw Error("Stripe mode mismatch");
  const client=new Stripe(key);
  const account=await client.accounts.retrieve(null);if(account.id!==scan.accountId)throw Error("Stripe account mismatch");
  const page=await client.balanceTransactions.list({limit:50,expand:["data.source"],created:{gte:scan.from,lte:scan.through},...(scan.cursor?{starting_after:scan.cursor}:{})});
  const rows=page.data.map(entry=>{
    const source=entry.source && typeof entry.source!=="string" ? entry.source as any : null;
    const intent=source?.payment_intent;
    const paymentIntentId=typeof intent==="string"?intent:intent?.id;
    const balanceTransaction=typeof source?.balance_transaction==="string"?source.balance_transaction:source?.balance_transaction?.id;
    const matchingSource=entry.type==="charge"&&source?.object==="charge"&&/^ch_[A-Za-z0-9]+$/.test(source.id??"") || entry.type==="refund"&&source?.object==="refund"&&/^re_[A-Za-z0-9]+$/.test(source.id??"");
    const modeConsistent=source?.object==="charge"?source.livemode===scan.livemode:source?.object==="refund"&&(source.livemode===undefined||source.livemode===scan.livemode);
    const linked=matchingSource && modeConsistent && balanceTransaction===entry.id && typeof paymentIntentId==="string" && /^pi_[A-Za-z0-9]+$/.test(paymentIntentId);
    return {transactionId:entry.id,created:entry.created,currency:entry.currency,amount:entry.amount,fee:entry.fee,net:entry.net,type:entry.type,...(entry.source?{sourceId:typeof entry.source==="string"?entry.source:entry.source.id}:{}),...(linked?{paymentIntentId,evidenceState:"linked" as const}:{evidenceState:"unclassified" as const})};
  });
  const committed=await ctx.runMutation((internal as any).revenueProviderBackfill.commitPage,{id,expectedCursor:scan.cursor,rows,hasMore:page.has_more});
  return {state:committed?(page.has_more?(scan.pages+1>=100?"limit_reached":"running"):"exhausted"):"stale",canonicalCoverageEstablished:false};
}});

export const scanOnePage = action({args:{token:v.string(),requestId:v.string(),accountId:v.string(),livemode:v.boolean(),from:v.number(),through:v.number()},handler:async(ctx,args):Promise<{state:string;canonicalCoverageEstablished:false}>=>{
  await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"revenueProviderBackfill.scanOnePage"});
  await ctx.runMutation((internal as any).revenueProviderBackfill.throttle,{});
  const key=process.env.STRIPE_SECRET_KEY;if(!key||!(args.livemode?/^(sk|rk)_live_/:/^(sk|rk)_test_/).test(key))throw Error("Stripe mode mismatch");
  const account=await new Stripe(key).accounts.retrieve(null);if(account.id!==args.accountId)throw Error("Stripe account mismatch");
  const id=await ctx.runMutation((internal as any).revenueProviderBackfill.begin,{requestId:args.requestId,accountId:args.accountId,livemode:args.livemode,from:args.from,through:args.through});
  return await ctx.runAction((internal as any).revenueProviderBackfillActions.readPage,{id});
}});

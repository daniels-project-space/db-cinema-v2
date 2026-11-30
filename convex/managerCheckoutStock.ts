import { internalMutation } from "./_generated/server";
import { queueOwnerNotification } from "./lib/adminPush";
import {v} from "convex/values";
export const snapshot=internalMutation({args:{leaseToken:v.string()},handler:async(ctx,{leaseToken})=>{
 const prior=await ctx.db.query("manager_checkout_stock").withIndex("by_key",q=>q.eq("key","website")).unique();
 const rows:any[]=[];
 rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const payload=JSON.stringify(rows),changed=prior?.payload!==payload || prior?.deliveredRevision===prior?.revision && Date.now()-(prior?.generatedAt??0)>=60000;
 const revision=changed?Math.max(Date.now(),(prior?.revision??0)+1):prior!.revision;
 if(!changed&&(prior!.deliveredRevision===revision||prior!.dueAt>Date.now()||(prior!.leaseUntil??0)>Date.now()||prior!.attempts>=12&&/^http_4(?!08|29)/.test(prior!.error??"")))return null;
 const lease={leaseToken,leaseUntil:Date.now()+30000};
 if(changed){const data={key:"website",revision,payload,generatedAt:Date.now(),attempts:0,dueAt:Date.now(),...lease};if(prior)await ctx.db.patch(prior._id,data);else await ctx.db.insert("manager_checkout_stock",data);}
 else await ctx.db.patch(prior!._id,lease);
 return {revision,rows};
}});
export const record=internalMutation({args:{revision:v.number(),leaseToken:v.string(),ok:v.boolean(),reason:v.optional(v.string()),managerRevision:v.optional(v.number())},handler:async(ctx,a)=>{
 const row=await ctx.db.query("manager_checkout_stock").withIndex("by_key",q=>q.eq("key","website")).unique();
 if(!row||row.revision!==a.revision||row.leaseToken!==a.leaseToken||row.deliveredRevision===a.revision)return;
 await ctx.db.patch(row._id,{leaseToken:undefined,leaseUntil:undefined});
 if(a.ok)await ctx.db.patch(row._id,{deliveredRevision:a.revision,error:undefined});
 else if(a.managerRevision!==undefined && Number.isSafeInteger(a.managerRevision) && a.managerRevision>a.revision && a.managerRevision<Date.now()+59000){await ctx.db.patch(row._id,{revision:Math.max(Date.now(),a.managerRevision+1),generatedAt:Date.now(),attempts:0,dueAt:Date.now(),error:"manager_revision_ahead"});}
 else{const attempts=Math.min(row.attempts+1,12),alert=row.attempts<12&&attempts===12;await ctx.db.patch(row._id,{attempts,dueAt:Date.now()+Math.min(3600000,30000*2**Math.min(attempts,7)),error:a.reason?.slice(0,100)});if(alert)await queueOwnerNotification(ctx,{eventKey:`checkout-stock-sync:${row.revision}`,kind:"checkout_failure",title:"Stock sync needs attention",body:"Rental Manager has not confirmed the checkout stock update. Check the stock connection before reopening checkout."});}
}});

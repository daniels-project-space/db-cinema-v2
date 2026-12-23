import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

const maxAttempts=5,leaseMs=120000;
const enabled=()=>process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_RETRY_ENABLED==="enabled"&&process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED==="enabled";
const args={id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()};
async function find(ctx:any,input:{id:any;sourceIndex:number}){return ctx.db.query("active_exchange_downgrade_reconciliation_jobs").withIndex("by_operation_source",(q:any)=>q.eq("operationId",input.id).eq("sourceIndex",input.sourceIndex)).unique();}
async function schedule(ctx:any,job:any,delay:number){await ctx.scheduler.runAfter(delay,(internal as any).activeExchangeDowngradeReconciliation.runRetry,{id:job.operationId,sourceIndex:job.sourceIndex,generation:job.generation});}
export const enqueue=internalMutation({args,handler:async(ctx,input)=>{
  if(!enabled())throw Error("Downgrade retry is unavailable.");
  const operation=await ctx.db.get(input.id),attempt=operation?.refundAttempts?.[input.sourceIndex];
  if(!operation?.managerDecision||!operation.refundIntent||!Number.isSafeInteger(input.sourceIndex)||input.sourceIndex<0||!attempt)throw Error("Downgrade retry needs review.");
  const existing=await find(ctx,input);if(existing){
    if((existing.state==="scheduled"&&existing.dueAt+leaseMs<=Date.now())||(existing.state==="running"&&(existing.leaseUntil??Infinity)<=Date.now())){const generation=existing.generation+1;await ctx.db.patch(existing._id,{generation,state:"scheduled",dueAt:Date.now(),leaseUntil:undefined});await schedule(ctx,{...existing,generation},0);return {queued:true,state:"scheduled"};}
    return {queued:false,state:existing.state};
  }
  const job={operationId:input.id,sourceIndex:input.sourceIndex,generation:1,attempts:0,state:"scheduled" as const,dueAt:Date.now()};
  await ctx.db.insert("active_exchange_downgrade_reconciliation_jobs",job);await schedule(ctx,job,0);return {queued:true};
}});
export const claim=internalMutation({args:{...args,generation:v.number()},handler:async(ctx,input)=>{
  if(!enabled())return {claimed:false};const job=await find(ctx,input),now=Date.now();
  if(!job||job.generation!==input.generation||job.state==="complete"||job.state==="review"||(job.state==="scheduled"&&job.dueAt>now)||(job.state==="running"&&(job.leaseUntil??Infinity)>now))return {claimed:false};
  if(job.attempts>=maxAttempts){await ctx.db.patch(job._id,{state:"review",leaseUntil:undefined});return {claimed:false};}
  const generation=job.generation+1;await ctx.db.patch(job._id,{state:"running",generation,attempts:job.attempts+1,leaseUntil:now+leaseMs});
  await schedule(ctx,{...job,generation},leaseMs);return {claimed:true,generation};
}});
export const finish=internalMutation({args:{...args,generation:v.number(),status:v.string(),managerReview:v.boolean()},handler:async(ctx,input)=>{
  const job=await find(ctx,input);if(!job||job.state!=="running"||job.generation!==input.generation)return {recorded:false};
  if(input.status==="superseded"||input.status==="succeeded"&&!input.managerReview){await ctx.db.patch(job._id,{state:"complete",leaseUntil:undefined,lastStatus:input.status});return {recorded:true,state:"complete"};}
  if(!enabled()||input.status==="failed"||input.status==="review"||job.attempts>=maxAttempts){await ctx.db.patch(job._id,{state:"review",leaseUntil:undefined,lastStatus:input.status});return {recorded:true,state:"review"};}
  const generation=job.generation+1,delay=Math.min(3600000,30000*2**(job.attempts-1)),dueAt=Date.now()+delay;
  await ctx.db.patch(job._id,{state:"scheduled",generation,dueAt,leaseUntil:undefined,lastStatus:input.status});await schedule(ctx,{...job,generation},delay);return {recorded:true,state:"scheduled"};
}});

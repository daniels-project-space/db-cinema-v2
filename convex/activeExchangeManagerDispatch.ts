import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { expectedExchangeCustody, validExchangeHandoverTime } from "./lib/activeExchangeHandoverTime";

const canonical = (value:any):any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const fullPickupRecorded = (proposal:any) => {
  const rows=(proposal?.evidence??[]).filter((event:any)=>event.kind==="replacement_pickup"&&event.lineInstanceId===proposal?.replacementLineInstanceId);
  return rows.length>0&&rows.every((event:any)=>Number.isSafeInteger(event.quantity)&&event.quantity>0&&Number.isSafeInteger(event.occurredAt)&&event.occurredAt===rows[0].occurredAt)&&rows.reduce((sum:number,event:any)=>sum+event.quantity,0)===proposal?.newLine?.qty;
};
// The manager must receive this with the stock claim, not infer quote or line
// identity later from an unrelated handover observation.
const handoverBinding = (mapping:any, proposal:any) => {
  const line = mapping.lineWindows?.[proposal.lineIndex];
  const items = line?.newItems?.filter((item:any) => item.start === mapping.exchangeAt);
  if (!line || line.replacementLineInstanceId !== proposal.replacementLineInstanceId ||
      !proposal.replacementLineInstanceId || !mapping.quoteSnapshot || !Array.isArray(items) || !items.length) return null;
  return { quoteFingerprint: mapping.quoteSnapshot, replacementLineInstanceId: proposal.replacementLineInstanceId, items };
};

export const requestHandover = internalMutation({args:{proposalId:v.id("active_exchange_proposals")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED!=="enabled")return;
  const row=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",query=>query.eq("proposalId",args.proposalId)).unique();
  if(!row||row.state!=="confirmed"||row.handoverState)return;
  const proposal=await ctx.db.get(args.proposalId);
  if(!proposal||!fullPickupRecorded(proposal))return;
  await ctx.db.patch(row._id,{handoverState:"pending",attempts:0,updatedAt:Date.now()});
  await ctx.scheduler.runAfter(0,(internal as any).activeExchangeManagerDispatch.run,{operationId:row._id});
}});

export const lease = internalMutation({args:{operationId:v.id("active_exchange_manager_operations"),token:v.string()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED!=="enabled")return null;
  const row=await ctx.db.get(args.operationId),now=Date.now();
  const handover=row?.state==="confirmed"&&row.handoverState==="pending";
  if(!row||(!["evidence","acquire"].includes(row.state)&&!handover)||row.leaseUntil&&row.leaseUntil>now||!args.token||args.token.length>100)return null;
  const mapping=await ctx.db.get(row.mappingId),claim=await ctx.db.get(row.localClaimId),booking=await ctx.db.get(row.bookingId),proposal=await ctx.db.get(row.proposalId);
  if(!mapping||!claim||!booking||!proposal||claim.mappingId!==mapping._id||claim.proposalId!==row.proposalId||mapping.proposalId!==row.proposalId||mapping.bookingId!==row.bookingId||booking.activeExchangeProposalId!==row.proposalId||booking.rmv2Revision!==mapping.bookingRevision||proposal.status!=="accepted"||proposal.quoteSnapshot!==mapping.quoteSnapshot){await ctx.db.patch(row._id,{state:"review",updatedAt:now});return null;}
  const reservations=await Promise.all(claim.reservationIds.map(id=>ctx.db.get(id)));
  if(reservations.length!==claim.reservationSnapshot.length||reservations.some((item,index)=>!item||item.status!=="active"||item.source!=="site"||item.bookingId!==booking._id||item.externalRef!==`active-exchange:${row.proposalId}`||item.endExclusive!==true||item.turnaroundBufferMinutes!==60||item.inventoryUnitId!==claim.reservationSnapshot[index].inventoryUnitId||item.start!==claim.reservationSnapshot[index].start||item.end!==claim.reservationSnapshot[index].end||item.qty!==claim.reservationSnapshot[index].qty)){await ctx.db.patch(row._id,{state:"review",updatedAt:now});return null;}
  const base={bookingId:String(booking._id),bookingRevision:mapping.bookingRevision,exchangeAt:mapping.exchangeAt,oldItems:mapping.oldItems,newItems:mapping.newItems};
  const binding=process.env.ACTIVE_EXCHANGE_MANAGER_BOUND_HANDOVER_ENABLED==="enabled"?handoverBinding(mapping,proposal):undefined;
  if(row.state==="acquire"&&binding===null){await ctx.db.patch(row._id,{state:"review",updatedAt:now});return null;}
  const request=handover?{operation:"readActiveSplitHandover" as const,args:{requestId:mapping.managerRequestId,fingerprint:row.fingerprint??""}}:row.state==="evidence"?{operation:"findActiveSplitEvidence" as const,args:base}:{operation:"acquireActiveSplit" as const,args:{requestId:mapping.managerRequestId,...base,attestationIds:row.attestationIds??[],...(binding?{handoverBinding:binding}:{})}};
  if(row.state==="acquire"&&!row.attestationIds?.length){await ctx.db.patch(row._id,{state:"review",updatedAt:now});return null;}
  await ctx.db.patch(row._id,{leaseToken:args.token,leaseUntil:now+60000,updatedAt:now});
  await ctx.scheduler.runAfter(60000,(internal as any).activeExchangeManagerDispatch.run,{operationId:row._id});
  return {request,state:handover?"handover" as const:row.state};
}});

export const finish = internalMutation({args:{operationId:v.id("active_exchange_manager_operations"),token:v.string(),state:v.union(v.literal("evidence"),v.literal("acquire"),v.literal("handover")),request:v.any(),result:v.any()},handler:async(ctx,args)=>{
  const row=await ctx.db.get(args.operationId),now=Date.now();
  if(!row||row.leaseToken!==args.token||(args.state==="handover"?row.state!=="confirmed"||row.handoverState!=="pending":row.state!==args.state))return;
  const mapping=await ctx.db.get(row.mappingId),booking=await ctx.db.get(row.bookingId),claim=await ctx.db.get(row.localClaimId),proposal=await ctx.db.get(row.proposalId);
  if(!mapping||!booking||!claim||!proposal||booking.activeExchangeProposalId!==row.proposalId||booking.rmv2Revision!==mapping.bookingRevision||mapping.proposalId!==row.proposalId||mapping.bookingId!==row.bookingId||claim.mappingId!==mapping._id||claim.proposalId!==row.proposalId||proposal.status!=="accepted"||proposal.quoteSnapshot!==mapping.quoteSnapshot){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
  const reservations=await Promise.all(claim.reservationIds.map(id=>ctx.db.get(id)));
  if(reservations.length!==claim.reservationSnapshot.length||reservations.some((item,index)=>!item||item.status!=="active"||item.source!=="site"||item.bookingId!==booking._id||item.externalRef!==`active-exchange:${row.proposalId}`||item.endExclusive!==true||item.turnaroundBufferMinutes!==60||item.inventoryUnitId!==claim.reservationSnapshot[index].inventoryUnitId||item.start!==claim.reservationSnapshot[index].start||item.end!==claim.reservationSnapshot[index].end||item.qty!==claim.reservationSnapshot[index].qty)){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
  const base={bookingId:String(booking._id),bookingRevision:mapping.bookingRevision,exchangeAt:mapping.exchangeAt,oldItems:mapping.oldItems,newItems:mapping.newItems};
  const binding=process.env.ACTIVE_EXCHANGE_MANAGER_BOUND_HANDOVER_ENABLED==="enabled"?handoverBinding(mapping,proposal):undefined;
  if(args.state==="acquire"&&binding===null){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
  const expected=args.state==="handover"?{operation:"readActiveSplitHandover",args:{requestId:mapping.managerRequestId,fingerprint:row.fingerprint??""}}:args.state==="evidence"?{operation:"findActiveSplitEvidence",args:base}:{operation:"acquireActiveSplit",args:{requestId:mapping.managerRequestId,...base,attestationIds:row.attestationIds??[],...(binding?{handoverBinding:binding}:{})}};
  if(JSON.stringify(canonical(args.request))!==JSON.stringify(canonical(expected))){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
  if(args.result?.status==="confirmed"&&args.state==="evidence"){
    const ids=args.result.result?.attestationIds;
    if(!Array.isArray(ids)||!ids.length||ids.length>256||new Set(ids).size!==ids.length||ids.some((id:any)=>typeof id!=="string"||!id||id.length>255)||args.result.result?.bookingId!==String(booking._id)||args.result.result?.bookingRevision!==mapping.bookingRevision){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
    await ctx.db.patch(row._id,{state:"acquire",attestationIds:ids,attempts:0,leaseToken:undefined,leaseUntil:undefined,updatedAt:now});
    await ctx.scheduler.runAfter(0,(internal as any).activeExchangeManagerDispatch.run,{operationId:row._id});return;
  }
  if(args.result?.status==="confirmed"&&args.state==="acquire"){
    const receipt=args.result.result,fingerprint=JSON.stringify(canonical(expected));
    if(receipt?.requestId!==mapping.managerRequestId||receipt?.fingerprint!==fingerprint||!['prepared','execution_started'].includes(receipt?.state)||typeof receipt?.replayed!=="boolean"){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,updatedAt:now});return;}
    const pickup=fullPickupRecorded(proposal);
    await ctx.db.patch(row._id,{state:"confirmed",fingerprint,...(pickup?{handoverState:"pending" as const}:{}),leaseToken:undefined,leaseUntil:undefined,updatedAt:now});
    if(pickup)await ctx.scheduler.runAfter(0,(internal as any).activeExchangeManagerDispatch.run,{operationId:row._id});return;
  }
  if(args.result?.status==="confirmed"&&args.state==="handover"){
    const response=args.result.result;
    let evidence:any;try{evidence=JSON.parse(response?.receipt);}catch{}
    const pickups=(proposal.evidence??[]).filter(event=>event.kind==="replacement_pickup"&&event.lineInstanceId===proposal.replacementLineInstanceId);
    const expectedItems=expectedExchangeCustody(mapping,evidence?.occurredAt);
    const valid=response?.bookingId===String(booking._id)&&response?.bookingRevision===mapping.bookingRevision&&response?.requestId===mapping.managerRequestId&&response?.fingerprint===row.fingerprint&&response?.stockRisk===false&&evidence?.claimRequestId===mapping.managerRequestId&&evidence?.fingerprint===row.fingerprint&&typeof evidence?.eventId==="string"&&!!evidence.eventId&&validExchangeHandoverTime(proposal,mapping,evidence?.occurredAt)&&pickups.length>0&&!!expectedItems&&Array.isArray(evidence.items)&&evidence.items.length===expectedItems.size&&new Set(evidence.items.map((item:any)=>item.itemId)).size===evidence.items.length&&evidence.items.every((item:any)=>expectedItems.get(item.itemId)===item.quantity);
    await ctx.db.patch(row._id,{handoverState:valid?"confirmed":"review",...(valid?{handoverReceipt:response.receipt}:{}),leaseToken:undefined,leaseUntil:undefined,updatedAt:now});
    if(valid&&process.env.ACTIVE_EXCHANGE_ATOMIC_APPLY_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_PLAN_ENABLED==="enabled"){
      const payment=await ctx.db.query("active_exchange_checkout_attempts").withIndex("by_proposal",q=>q.eq("proposalId",proposal._id)).unique();
      if(payment?.state==="paid")await ctx.scheduler.runAfter(0,(internal as any).activeExchangeSettlement.prepare,{proposalId:proposal._id});
    }
    return;
  }
  const attempts=row.attempts+1;
  const stop=attempts>=8||args.result?.status==="capacity_conflict";
  await ctx.db.patch(row._id,{...(args.state==="handover"?{handoverState:stop?"review" as const:"pending" as const}:{state:stop?"review" as const:row.state}),attempts,leaseToken:undefined,leaseUntil:undefined,updatedAt:now});
  if(attempts<8&&args.result?.status!=="capacity_conflict")await ctx.scheduler.runAfter(Math.min(300000,30000*attempts),(internal as any).activeExchangeManagerDispatch.run,{operationId:row._id});
}});

export const run = internalAction({args:{operationId:v.id("active_exchange_manager_operations")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED!=="enabled")return;
  const token=crypto.randomUUID();
  const task=await ctx.runMutation((internal as any).activeExchangeManagerDispatch.lease,{operationId:args.operationId,token});
  if(!task)return;
  const result=await ctx.runAction((internal as any).sharedStockBridge.send,{request:task.request});
  await ctx.runMutation((internal as any).activeExchangeManagerDispatch.finish,{operationId:args.operationId,token,state:task.state,request:task.request,result});
}});

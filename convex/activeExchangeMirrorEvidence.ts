import { query } from "./_generated/server";
import { v } from "convex/values";

function matchesSecret(provided:string,expected:string) {
  const left=new TextEncoder().encode(provided),right=new TextEncoder().encode(expected);
  let difference=left.length===right.length?0:1;
  for(let index=0;index<Math.max(left.length,right.length);index++)difference|=(left[index]??0)^(right[index]??0);
  return difference===0;
}

export const acceptedProposal=query({args:{capability:v.string(),proposalId:v.id("active_exchange_proposals")},handler:async(ctx,args)=>{
  const secret=process.env.ACTIVE_EXCHANGE_MIRROR_READ_SECRET;
  if(process.env.ACTIVE_EXCHANGE_MIRROR_READ_ENABLED!=="enabled"||!secret||secret.length<32||args.capability.length>512||!matchesSecret(args.capability,secret))throw Error("Active exchange evidence is unavailable.");
  const proposal=await ctx.db.get(args.proposalId),booking=proposal&&await ctx.db.get(proposal.bookingId);
  const account=proposal&&await ctx.db.get(proposal.accountId);
  const mapping=await ctx.db.query("active_exchange_stock_mappings").withIndex("by_proposal",q=>q.eq("proposalId",args.proposalId)).unique();
  if(!proposal||!booking||!account||account.blockedAt!=null||!mapping||proposal.status!=="accepted"||booking.status!=="active"||booking.accountId!==proposal.accountId||booking.activeExchangeProposalId!==proposal._id||booking.rmv2Revision!==mapping.bookingRevision||mapping.bookingId!==booking._id||mapping.proposalId!==proposal._id||mapping.quoteSnapshot!==proposal.quoteSnapshot||proposal.interestAcknowledgement?.quoteSnapshot!==proposal.quoteSnapshot||proposal.interestAcknowledgement?.acknowledgedAt!==proposal.acceptedAt||proposal.interestAcknowledgement?.deltaPence!==proposal.quote?.deltaPence||!mapping.lineWindows||mapping.lineWindows.length!==booking.lineItems.length)throw Error("Active exchange evidence needs review.");
  const lines=mapping.lineWindows.map((line,index)=>{
    if(line.lineIndex!==index||line.oldLineInstanceId!==booking.lineItems[index].lineInstanceId||(index===proposal.lineIndex?line.replacementLineInstanceId!==proposal.replacementLineInstanceId:line.replacementLineInstanceId!==undefined))throw Error("Active exchange evidence needs review.");
    const convert=(rows:typeof line.oldItems)=>rows.map(item=>({itemId:item.itemId,start:item.start,end:item.returnAt+3600000,quantity:item.quantity}));
    const original=convert(line.oldItems);
    return {lineInstanceId:line.oldLineInstanceId,original,...(index===proposal.lineIndex?{replacement:convert(line.newItems.filter(item=>item.start===mapping.exchangeAt))}:{})};
  });
  return {version:1 as const,requestId:mapping.managerRequestId,bookingId:String(booking._id),bookingRevision:mapping.bookingRevision,quoteFingerprint:proposal.quoteSnapshot,replacementLineInstanceId:proposal.replacementLineInstanceId,lines};
}});

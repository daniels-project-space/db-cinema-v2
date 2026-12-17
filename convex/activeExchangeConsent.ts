import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { accountForToken } from "./lib/rentalChat";
import { rentalOwnedByAccount } from "./lib/rentalAccount";

const canonical = (value:any):any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const equal = (left:any,right:any) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

export async function current(ctx:any, args:any) {
  if (process.env.ACTIVE_EXCHANGE_SETTLEMENT_CONSENT_ENABLED !== "enabled") return null;
  const account=await accountForToken(ctx,args.token);
  const proposal=await ctx.db.get(args.id), booking=await ctx.db.get(args.bookingId);
  if (!account || account.blockedAt != null || !proposal || !booking || proposal.bookingId!==booking._id || proposal.accountId!==account._id || !await rentalOwnedByAccount(ctx,booking,account) || booking.status!=="active" || booking.activeExchangeProposalId!==proposal._id || proposal.status!=="accepted" || !proposal.interestAcknowledgement || proposal.interestAcknowledgement.quoteSnapshot!==proposal.quoteSnapshot || proposal.interestAcknowledgement.deltaPence!==proposal.quote?.deltaPence || proposal.interestAcknowledgement.acknowledgedAt!==proposal.acceptedAt) return null;
  const operation=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",(q:any)=>q.eq("proposalId",proposal._id)).unique();
  const mapping=operation && await ctx.db.get(operation.mappingId);
  if (!operation || operation.bookingId!==booking._id || operation.state!=="confirmed" || operation.handoverState==="review" || !operation.fingerprint || !mapping || mapping.proposalId!==proposal._id || mapping.bookingId!==booking._id || mapping.quoteSnapshot!==proposal.quoteSnapshot || mapping.bookingRevision!==booking.rmv2Revision) return null;
  const claim=await ctx.db.get(operation.localClaimId);
  if(!claim||claim.proposalId!==proposal._id||claim.bookingId!==booking._id||claim.mappingId!==mapping._id)return null;
  const rows=await Promise.all(claim.reservationIds.map((id:any)=>ctx.db.get(id)));
  if(rows.length!==claim.reservationSnapshot.length||rows.some((row:any,index:number)=>!row||row.status!=="active"||row.source!=="site"||row.bookingId!==booking._id||row.externalRef!==`active-exchange:${proposal._id}`||row.endExclusive!==true||row.turnaroundBufferMinutes!==60||row.inventoryUnitId!==claim.reservationSnapshot[index].inventoryUnitId||row.start!==claim.reservationSnapshot[index].start||row.end!==claim.reservationSnapshot[index].end||row.qty!==claim.reservationSnapshot[index].qty))return null;
  let snapshot:any; try { snapshot=JSON.parse(proposal.quoteSnapshot); } catch { return null; }
  if (!Array.isArray(snapshot) || snapshot.length!==6 || !equal(snapshot[4],proposal.quote) || !equal(snapshot[5],proposal.exchangeTime) || !equal({...snapshot[3],lineInstanceId:proposal.replacementLineInstanceId},proposal.newLine)) return null;
  const deltaPence=proposal.quote?.deltaPence, restore=proposal.quote?.restore;
  if (!Number.isSafeInteger(deltaPence) || !Array.isArray(restore) || restore.some((row:any)=>!Number.isSafeInteger(row.amountPence)||row.amountPence<0)) return null;
  const restoredPence=restore.reduce((sum:number,row:any)=>sum+row.amountPence,0);
  if (!Number.isSafeInteger(restoredPence)) return null;
  return {account,proposal,booking,manager:operation,deltaPence,restoredPence};
}

export const offer = query({args:{token:v.string(),bookingId:v.id("bookings"),id:v.id("active_exchange_proposals"),readAttempt:v.optional(v.number())},handler:async(ctx,args)=>{
  const state=await current(ctx,args); if (!state) return null;
  const consent=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",state.proposal._id)).unique();
  const consentAccepted=!!consent && consent.bookingId===state.booking._id && consent.quoteSnapshot===state.proposal.quoteSnapshot && consent.accountId===state.account._id && consent.deltaPence===state.deltaPence && consent.restoredPence===state.restoredPence;
  const attempt=await ctx.db.query("active_exchange_checkout_attempts").withIndex("by_proposal",q=>q.eq("proposalId",state.proposal._id)).unique();
  const settlement=await ctx.db.query("active_exchange_settlement_operations").withIndex("by_proposal",q=>q.eq("proposalId",state.proposal._id)).unique();
  const supported=state.deltaPence>0&&state.restoredPence===0;
  const checkoutEnabled=process.env.ACTIVE_EXCHANGE_CHECKOUT_CREATOR_ENABLED==="enabled"&&process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED==="enabled";
  const now=Date.now();
  const paymentUrl=consentAccepted&&supported&&attempt?.state==="created"&&attempt.expiresAt>now?attempt.url:undefined;
  let paymentState:"unsupported"|"consent_required"|"disabled"|"ready"|"preparing"|"open"|"expired"|"paid"|"handover_started"|"applied"="unsupported";
  if(supported){
    if(attempt?.state==="paid") paymentState=settlement?.state==="applied"?"applied":"paid";
    else if(attempt?.state==="unpaid_terminal"||attempt?.state==="created"&&attempt.expiresAt<=now) paymentState="expired";
    else if(attempt?.state==="created"&&attempt.url) paymentState="open";
    else if(attempt?.state==="prepared"||attempt?.state==="creating") paymentState="preparing";
    else if(state.manager.handoverState) paymentState="handover_started";
    else if(!consentAccepted) paymentState="consent_required";
    else if(!checkoutEnabled) paymentState="disabled";
    else paymentState="ready";
  }
  return {quoteSnapshot:state.proposal.quoteSnapshot,deltaPence:state.deltaPence,restoredPence:state.restoredPence,accepted:consentAccepted,supported,paymentState,paymentUrl,serverNow:now,paymentExpiresAt:paymentUrl?attempt?.expiresAt:undefined};
}});

export const accept = mutation({args:{token:v.string(),bookingId:v.id("bookings"),id:v.id("active_exchange_proposals"),quoteSnapshot:v.string(),deltaPence:v.number(),restoredPence:v.number(),confirmed:v.boolean()},handler:async(ctx,args)=>{
  const state=await current(ctx,args);
  if (!state || !args.confirmed || args.quoteSnapshot!==state.proposal.quoteSnapshot || args.deltaPence!==state.deltaPence || args.restoredPence!==state.restoredPence) throw Error("The equipment change needs a new review.");
  if(state.deltaPence<=0||state.restoredPence!==0||state.manager.handoverState)throw Error("This price adjustment cannot be settled at this stage. The rental and payment remain unchanged.");
  const previous=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",state.proposal._id)).unique();
  if (previous) {
    if (previous.bookingId!==state.booking._id || previous.accountId!==state.account._id || previous.quoteSnapshot!==args.quoteSnapshot || previous.deltaPence!==args.deltaPence || previous.restoredPence!==args.restoredPence) throw Error("The equipment change needs a new review.");
    return {accepted:true,replayed:true};
  }
  await ctx.db.insert("active_exchange_settlement_consents",{proposalId:state.proposal._id,bookingId:state.booking._id,accountId:state.account._id,quoteSnapshot:args.quoteSnapshot,deltaPence:args.deltaPence,restoredPence:args.restoredPence,acceptedAt:Date.now()});
  return {accepted:true,replayed:false};
}});

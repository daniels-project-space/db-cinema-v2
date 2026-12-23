import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { verificationPickupInstants } from "../shared/rentalWindow";
import { verificationCoversPickups, verificationValidUntil } from "../shared/verificationPickupValidity";
import { bookingVerificationProvenance, hasValidPaidConfirmationTimestamp, isPaidPendingVerificationBooking } from "../shared/renterRentalActionGate";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { conflictingDiditAccountClaim } from "./lib/diditAccountClaimBoundary";
import { guestDiditConflict } from "./lib/diditGuestClaimFence";
import { HISTORICAL_WEBHOOK_ROUTING_READY, LATER_HANDOVER_REVERIFICATION_READY, ROTATED_SOURCE_AUTH_READY, REPEAT_LATER_HANDOVER_READY } from "../shared/laterHandoverRollout";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { validDiditDecisionTimestamp, validDiditEventTimestamp } from "../shared/verificationProgress";
import { internal } from "./_generated/api";
import { assertVerificationArchive, laterHandoverArchiveEvidence } from "./verificationArchive";
import { retainVerificationArchiveLink } from "./lib/verificationArchiveLink";
import { queueOwnerNotification } from "./lib/adminPush";
import { nextVerificationEvidenceRevision } from "../shared/verificationEvidenceRevision";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { accountForToken, postRentalMessage } from "./lib/rentalChat";
import { verificationDetail, verificationRecordMatchesSource } from "./lib/verificationReuse";
import { promotedChainContains, resolveRotatedVerificationSource } from "./lib/verificationSourceFence";

const RECONCILE_LEASE_MS=5*60000;
function providerStatusMatches(status:string,mapped:string){
  if(status==="Approved")return mapped==="verified"||mapped==="manual_review";
  if(status==="In Review")return mapped==="manual_review";
  if(["Resubmitted","Abandoned","Expired","Awaiting User","Kyc Expired"].includes(status))return mapped==="requires_input";
  if(status==="Declined")return mapped==="rejected";
  return ["Not Started","In Progress"].includes(status)&&mapped==="processing";
}
async function enqueueReconciliation(ctx:any,claim:any,revision:number){
  const generation=(claim.reconcileGeneration??0)+1,dueAt=Date.now();
  await ctx.db.patch(claim._id,{reconcileGeneration:generation,reconcileDueAt:dueAt,reconcileAttempts:0,reconcileLeaseUntil:undefined,reconcileFailedAt:undefined});
  await ctx.scheduler.runAfter(0,(internal as any).didit.runLaterHandoverReconciliation,{claimId:claim._id,eventRevision:revision,generation,dueAt});
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runLaterHandoverReconciliation,{claimId:claim._id,eventRevision:revision,generation,dueAt});
}
async function enqueueOriginalSourceRecheck(ctx:MutationCtx,claim:any,ledgerId:Id<"verification_source_sessions">,eventRevision:number){
  const generation=(claim.originalRecheckGeneration??0)+1,dueAt=Date.now(),job={claimId:claim._id,ledgerId,eventRevision,generation,dueAt};
  await ctx.db.patch(claim._id,{originalRecheckGeneration:generation,originalRecheckLedgerId:ledgerId,originalRecheckRevision:eventRevision,originalRecheckDueAt:dueAt,originalRecheckAttempts:0,originalRecheckLeaseUntil:undefined,originalRecheckFailedAt:undefined});
  await ctx.scheduler.runAfter(0,(internal as any).didit.runOriginalSourceRecheck,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runOriginalSourceRecheck,job);
}

async function inspectAuthority(ctx: QueryCtx | MutationCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">, allowAfterDeadline = false) {
    const booking = await ctx.db.get(bookingId), account = await ctx.db.get(accountId), now = Date.now();
    if (!booking || !account || account.blockedAt != null || booking.accountId !== accountId ||
        booking.status !== "active" || booking.returnDecision || booking.cancellationDecision ||
        !hasValidPaidConfirmationTimestamp(booking, now) || !bookingVerificationProvenance(booking) ||
        !await rentalOwnedByAccount(ctx, booking, account) || !await rentalVerificationSourceAllowed(ctx, booking)) return null;
    const originalSource=booking.verificationReusedFrom?await ctx.db.get(booking.verificationReusedFrom):booking;
    if(!originalSource || originalSource.diditLaterHandoverSourceId && !REPEAT_LATER_HANDOVER_READY)return null;
    const lines = booking.lineItems, pickups = verificationPickupInstants(booking);
    if (!pickups || pickups.length !== lines.length) return null;
    const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(501);
    if (receipts.length > 500 || receipts.some(receipt => !Array.isArray(receipt.items))) return null;
    let totals: Record<string, number>;
    try { totals = handoverReceiptTotals(lines, receipts, booking); } catch { return null; }
    if (!Number.isSafeInteger(booking.pickedUpAt) || booking.pickedUpAt! <= 0 || booking.pickedUpAt! > now ||
        !Object.values(totals).some(quantity => quantity > 0)) return null;
    const outstanding = lines.flatMap((line, index) => {
      const quantity = line.qty - (totals[line.lineInstanceId!] ?? 0);
      return quantity > 0 ? [{ lineInstanceId: line.lineInstanceId!, quantity, pickupAt: pickups[index] }] : [];
    });
    if (!outstanding.length) return null;
    const nextPickup = Math.min(...outstanding.map(item => item.pickupAt));
    const deadline = nextPickup + 2 * 3600000, expiresAt = verificationValidUntil(booking);
    if (!Number.isSafeInteger(deadline) || !allowAfterDeadline && now >= deadline || nextPickup >= now + 90 * 86400000 ||
        expiresAt == null || expiresAt > now && outstanding.every(item => item.pickupAt < expiresAt)) return null;
    const snapshot = JSON.stringify({ bookingId, accountId, pickedUpAt: booking.pickedUpAt, verifiedAt: booking.idVerifiedAt ?? null,
      source: booking.verificationReusedFrom ?? null, sourceSession:booking.verificationReusedSourceSessionId ?? null, session: booking.diditSessionId ?? null,
      event: [booking.diditEventId ?? null, booking.diditEventAt ?? null],
      lines: lines.map(line => [line.lineInstanceId, line.listingId, line.qty, line.start, line.end, line.pickupTime ?? booking.pickupTime ?? null]), outstanding,
      receipts: receipts.map(receipt => [String(receipt._id), receipt.items, receipt.correctionReason ?? null]).sort((left, right) => String(left[0]).localeCompare(String(right[0]))) });
    return { nextPickup, deadline, outstanding, snapshot };
}
export const inspect = internalQuery({
  args: { bookingId: v.id("bookings"), accountId: v.id("accounts") },
  handler: async (ctx, { bookingId, accountId }) => inspectAuthority(ctx, bookingId, accountId),
});

export const renterAvailability=query({args:{bookingId:v.id("bookings"),token:v.string(),readAttempt:v.optional(v.number())},handler:async(ctx,{bookingId,token})=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !SOURCE_LEVEL_FENCE_READY || !HISTORICAL_WEBHOOK_ROUTING_READY || !ROTATED_SOURCE_AUTH_READY)return false;
  const account=await accountForToken(ctx,token,true);
  return !!account && !!await inspectAuthority(ctx,bookingId,account._id);
}});

export const renterState=internalQuery({args:{bookingId:v.id("bookings"),accountId:v.id("accounts")},handler:async(ctx,{bookingId,accountId})=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return null;
  const account=await ctx.db.get(accountId),authority=await inspectAuthority(ctx,bookingId,accountId);
  if(!account || !authority)return null;
  if(!account.activeDiditLaterHandover)return {kind:"ready" as const,snapshot:authority.snapshot,email:account.email.trim().toLowerCase()};
  const id=ctx.db.normalizeId("didit_later_handover_claims",account.activeDiditLaterHandover),claim=id?await ctx.db.get(id):null;
  if(!claim || claim.accountId!==accountId || claim.bookingId!==bookingId || claim.snapshot!==authority.snapshot || claim.contactEmail!==account.email.trim().toLowerCase())return {kind:"busy" as const};
  if(claim.state==="open" && claim.sessionId)return {kind:"open" as const,claimId:claim._id,sessionId:claim.sessionId,email:claim.contactEmail,attemptId:claim.attemptId};
  return {kind:"busy" as const};
}});

export const reserve = internalMutation({
  args: {bookingId:v.id("bookings"),accountId:v.id("accounts"),attemptId:v.string(),snapshot:v.string()},
  handler: async (ctx, args) => {
    if (!LATER_HANDOVER_REVERIFICATION_READY || !/^[0-9a-f-]{36}$/i.test(args.attemptId)) return {kind:"unavailable" as const};
    const account=await ctx.db.get(args.accountId),authority=await inspectAuthority(ctx,args.bookingId,args.accountId),now=Date.now();
    if (!account || !authority || authority.snapshot!==args.snapshot) return {kind:"unavailable" as const};
    if (conflictingDiditAccountClaim(account,"later_handover") || await guestDiditConflict(ctx,account,args.bookingId,true,true)) return {kind:"busy" as const};
    if (account.activeDiditLaterHandover) {
      const id=ctx.db.normalizeId("didit_later_handover_claims",account.activeDiditLaterHandover);
      const previous=id?await ctx.db.get(id):null;
      if (!previous || previous.accountId!==args.accountId) return {kind:"busy" as const};
      if (previous.state==="reserved" && previous.bookingId===args.bookingId && previous.attemptId===args.attemptId && previous.snapshot===args.snapshot && previous.leaseUntil>now)
        return {kind:"owner" as const,claimId:previous._id};
      if (previous.state!=="reserved" || previous.leaseUntil>now) return {kind:"busy" as const};
      await ctx.db.delete(previous._id);
    }
    const claimId=await ctx.db.insert("didit_later_handover_claims",{bookingId:args.bookingId,accountId:args.accountId,attemptId:args.attemptId,snapshot:args.snapshot,contactEmail:account.email.trim().toLowerCase(),state:"reserved",createdAt:now,leaseUntil:now+300000});
    await ctx.db.patch(args.accountId,{activeDiditLaterHandover:String(claimId)});
    return {kind:"owner" as const,claimId};
  },
});

export const markDispatched = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),attemptId:v.string()},handler:async(ctx,args)=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY) return false;
  const claim=await ctx.db.get(args.claimId),now=Date.now();
  if (!claim || claim.state!=="reserved" || claim.attemptId!==args.attemptId || claim.leaseUntil<=now) return false;
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId);
  if (!account || account.activeDiditLaterHandover!==String(claim._id) || conflictingDiditAccountClaim(account,"later_handover") ||
      await guestDiditConflict(ctx,account,claim.bookingId,true,true) || !authority || authority.snapshot!==claim.snapshot) return false;
  await ctx.db.patch(claim._id,{state:"unknown",dispatchedAt:now});
  await ctx.scheduler.runAfter(60000,(internal as any).didit.recoverLaterHandoverCreation,{claimId:claim._id,attemptId:claim.attemptId,attempt:0});
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.recoverLaterHandoverCreation,{claimId:claim._id,attemptId:claim.attemptId,attempt:0});
  return true;
}});

export const creationState=internalQuery({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId})=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return null;
  const claim=await ctx.db.get(claimId),account=claim?await ctx.db.get(claim.accountId):null;
  if(!claim || !account || account.activeDiditLaterHandover!==String(claim._id) || account.email.trim().toLowerCase()!==claim.contactEmail)return null;
  return {state:claim.state,attemptId:claim.attemptId,email:claim.contactEmail,sessionId:claim.sessionId};
}});

export const flagUnknownCreation=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),attemptId:v.string()},handler:async(ctx,{claimId,attemptId})=>{
  const claim=await ctx.db.get(claimId);
  if(!LATER_HANDOVER_REVERIFICATION_READY || !claim || claim.state!=="unknown" || claim.attemptId!==attemptId)return false;
  await queueOwnerNotification(ctx,{eventKey:`later-handover-creation-unknown:${claimId}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification needs attention",body:"The verification provider did not confirm whether a session was created. Check the provider before restarting."});
  return true;
}});

export const releaseUndispatched = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),attemptId:v.string()},handler:async(ctx,args)=>{
  const claim=await ctx.db.get(args.claimId);
  if (!claim || claim.state!=="reserved" || claim.attemptId!==args.attemptId) return false;
  const account=await ctx.db.get(claim.accountId);
  if (!account || account.activeDiditLaterHandover!==String(claim._id)) return false;
  await ctx.db.patch(account._id,{activeDiditLaterHandover:undefined});
  await ctx.db.delete(claim._id);
  return true;
}});

export const bindProviderSession = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),attemptId:v.string(),sessionId:v.string(),workflowId:v.string(),vendorData:v.string(),contactEmail:v.string()},handler:async(ctx,args)=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY || !/^[A-Za-z0-9_-]{8,100}$/.test(args.sessionId) || !process.env.DIDIT_WORKFLOW_ID || args.workflowId!==process.env.DIDIT_WORKFLOW_ID || args.vendorData!==`dbc-later-${args.claimId}`) return false;
  const claim=await ctx.db.get(args.claimId);
  if (!claim || claim.attemptId!==args.attemptId || args.contactEmail.trim().toLowerCase()!==claim.contactEmail) return false;
  if (claim.sessionId && (claim.sessionId!==args.sessionId || claim.state!=="open")) return false;
  if (!claim.sessionId && claim.state!=="unknown") return false;
  const [bookings,shadows,claims]=await Promise.all([
    ctx.db.query("bookings").withIndex("by_didit_session",q=>q.eq("diditSessionId",args.sessionId)).take(1),
    ctx.db.query("didit_shadow_verifications").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(1),
    ctx.db.query("didit_later_handover_claims").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(2),
  ]);
  if (bookings.length || shadows.length || claims.some(row=>row._id!==claim._id)) return false;
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId,true);
  const valid=!!account && account.activeDiditLaterHandover===String(claim._id) && account.email.trim().toLowerCase()===claim.contactEmail &&
    !conflictingDiditAccountClaim(account,"later_handover") && !!authority && authority.snapshot===claim.snapshot;
  await ctx.db.patch(claim._id,{sessionId:args.sessionId,state:valid?"open":"stale",needsReconciliation:true});
  if(valid && !claim.sessionId)await enqueueReconciliation(ctx,claim,claim.providerEventRevision??0);
  return valid;
}});

export const recordProviderEvent = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string()},handler:async(ctx,args)=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY || !/^[A-Za-z0-9_-]{8,100}$/.test(args.sessionId) || !args.eventId || args.eventId.length>200 ||
      !validDiditEventTimestamp(args.eventAt) || !["Not Started","In Progress","In Review","Awaiting User","Resubmitted","Approved","Declined","Expired","Abandoned","Kyc Expired"].includes(args.providerStatus)) return false;
  const claim=await ctx.db.get(args.claimId);
  if (!claim || claim.sessionId!==args.sessionId || !["open","stale","promoted"].includes(claim.state)) return false;
  const existing=await ctx.db.query("didit_later_handover_events").withIndex("by_claim_event",q=>q.eq("claimId",args.claimId).eq("eventId",args.eventId)).take(2);
  if (existing.length) return existing.length===1 && existing[0].sessionId===args.sessionId && existing[0].eventAt===args.eventAt && existing[0].providerStatus===args.providerStatus;
  const cross=await ctx.db.query("didit_later_handover_events").withIndex("by_session_event",q=>q.eq("sessionId",args.sessionId).eq("eventId",args.eventId)).take(1);
  if (cross.length) return false;
  if(claim.state==="promoted"){
    const booking=await ctx.db.get(claim.bookingId);
    if(!booking || booking.accountId!==claim.accountId)return false;
    if(booking.diditLaterHandoverSourceId!==claim._id || booking.diditSessionId!==claim.sessionId){
      if(!REPEAT_LATER_HANDOVER_READY || !HISTORICAL_WEBHOOK_ROUTING_READY || !SOURCE_LEVEL_FENCE_READY || !ROTATED_SOURCE_AUTH_READY)return false;
      const records=await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(2),record=records[0];
      if(records.length!==1 || record.providerClaimId!==claim._id || record.bookingId!==booking._id || record.accountId!==booking.accountId || !await promotedChainContains(ctx,booking,record))return false;
      return recordHistoricalEventCore(ctx,{ledgerId:record._id,sessionId:args.sessionId,eventId:args.eventId,eventAt:args.eventAt,providerStatus:args.providerStatus});
    }
    const revision=(claim.providerEventRevision??0)+1;
    const latest=!claim.providerEventId || args.eventAt>(claim.providerEventAt??0);
    await ctx.db.insert("didit_later_handover_events",{...args,receivedAt:Date.now()});
    await ctx.db.patch(claim._id,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined,...(latest?{providerEventId:args.eventId,providerEventAt:args.eventAt}:{})});
    await ctx.db.patch(booking._id,{diditProviderPendingRevision:revision});
    if(REPEAT_LATER_HANDOVER_READY){
      const records=await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(2);
      if(records.length>1 || records.length===1 && (records[0].providerClaimId!==claim._id || !await recordHistoricalEventCore(ctx,{ledgerId:records[0]._id,sessionId:args.sessionId,eventId:args.eventId,eventAt:args.eventAt,providerStatus:args.providerStatus})))throw Error("Historical verification event could not be fenced.");
    }
    await enqueueReconciliation(ctx,claim,revision);
    return true;
  }
  await ctx.db.insert("didit_later_handover_events",{...args,receivedAt:Date.now()});
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId,true);
  const valid=!!account && account.activeDiditLaterHandover===String(claim._id) && account.email.trim().toLowerCase()===claim.contactEmail && !!authority && authority.snapshot===claim.snapshot;
  const latest=!claim.providerEventId || args.eventAt>(claim.providerEventAt??0);
  const revision=(claim.providerEventRevision??0)+1;
  await ctx.db.patch(claim._id,{...(!valid?{state:"stale" as const}:{}),providerEventRevision:revision,needsReconciliation:true,qualification:undefined,...(latest?{providerEventId:args.eventId,providerEventAt:args.eventAt}:{})});
  if(valid)await enqueueReconciliation(ctx,claim,revision);
  else await queueOwnerNotification(ctx,{eventKey:`later-handover-stale:${claim._id}:${revision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification needs attention",body:"The rental changed during verification. Review the handover before proceeding."});
  return true;
}});

export const claimReconciliation=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId),now=Date.now();
  if(!claim || !["open","promoted"].includes(claim.state) || !claim.needsReconciliation || claim.providerEventRevision!==args.eventRevision || claim.reconcileGeneration!==args.generation || claim.reconcileDueAt!==args.dueAt || args.dueAt>now || (claim.reconcileLeaseUntil??0)>now)return false;
  const leaseGeneration=(claim.reconcileLeaseGeneration??0)+1;
  await ctx.db.patch(claim._id,{reconcileLeaseUntil:now+RECONCILE_LEASE_MS,reconcileLeaseGeneration:leaseGeneration});
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runLaterHandoverReconciliation,args);
  return leaseGeneration;
}});
export const finishReconciliation=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),dueAt:v.number(),leaseGeneration:v.number(),success:v.boolean()},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId),now=Date.now();
  if(!claim || claim.providerEventRevision!==args.eventRevision || claim.reconcileGeneration!==args.generation || claim.reconcileDueAt!==args.dueAt || claim.reconcileLeaseGeneration!==args.leaseGeneration || (claim.reconcileLeaseUntil??0)<=now)return false;
  if(args.success){
    await ctx.db.patch(claim._id,{reconcileDueAt:undefined,reconcileLeaseUntil:undefined,reconcileAttempts:0});
    if(claim.state==="promoted" && claim.needsReconciliation && claim.mappedStatus!=="verified")await queueOwnerNotification(ctx,{eventKey:`later-handover-provider-review:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification needs attention",body:"A verification update needs review before the next handover."});
    return true;
  }
  const attempts=(claim.reconcileAttempts??0)+1;
  if(attempts>=5){
    await ctx.db.patch(claim._id,{reconcileDueAt:undefined,reconcileLeaseUntil:undefined,reconcileAttempts:attempts,reconcileFailedAt:now});
    await queueOwnerNotification(ctx,{eventKey:`later-handover-provider-failed:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification check failed",body:"The provider status could not be checked. The next handover remains blocked."});
    return true;
  }
  const dueAt=now+Math.min(3600000,60000*2**(attempts-1));
  await ctx.db.patch(claim._id,{reconcileDueAt:dueAt,reconcileLeaseUntil:undefined,reconcileAttempts:attempts});
  const retry={claimId:claim._id,eventRevision:args.eventRevision,generation:args.generation,dueAt};
  await ctx.scheduler.runAfter(dueAt-now,(internal as any).didit.runLaterHandoverReconciliation,retry);
  await ctx.scheduler.runAfter(dueAt-now+RECONCILE_LEASE_MS,(internal as any).didit.runLaterHandoverReconciliation,retry);
  return true;
}});

export const providerSource = internalQuery({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId})=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY) return null;
  const claim=await ctx.db.get(claimId);
  if (!claim || !["open","promoted"].includes(claim.state) || !claim.sessionId || !claim.needsReconciliation) return null;
  if(claim.state==="promoted"){
    const booking=await ctx.db.get(claim.bookingId),account=await ctx.db.get(claim.accountId);
    if(!booking || !account || booking.accountId!==claim.accountId || booking.diditLaterHandoverSourceId!==claim._id ||
        booking.diditSessionId!==claim.sessionId || booking.diditProviderPendingRevision!==(claim.providerEventRevision??0))return null;
    return {claimId,sessionId:claim.sessionId,email:claim.contactEmail,attemptId:claim.attemptId,state:claim.state,
      eventId:claim.providerEventId??null,eventAt:claim.providerEventAt??null,eventRevision:claim.providerEventRevision??0};
  }
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId,true);
  if (!account || account.activeDiditLaterHandover!==String(claim._id) || account.email.trim().toLowerCase()!==claim.contactEmail ||
      conflictingDiditAccountClaim(account,"later_handover") || !authority || authority.snapshot!==claim.snapshot) return null;
  return {claimId,sessionId:claim.sessionId,email:claim.contactEmail,attemptId:claim.attemptId,state:claim.state,
    eventId:claim.providerEventId??null,eventAt:claim.providerEventAt??null,eventRevision:claim.providerEventRevision??0};
}});
export const recordPromotedProviderSnapshot=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),expectedEventId:v.union(v.string(),v.null()),expectedEventAt:v.union(v.number(),v.null()),expectedEventRevision:v.number(),providerStatus:v.string(),mappedStatus:v.union(v.literal("processing"),v.literal("manual_review"),v.literal("requires_input"),v.literal("rejected"),v.literal("verified")),decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()}))},handler:async(ctx,args):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !providerStatusMatches(args.providerStatus,args.mappedStatus))return false;
  const claim=await ctx.db.get(args.claimId);
  if(!claim || claim.state!=="promoted" || claim.sessionId!==args.sessionId || !claim.needsReconciliation ||
      (claim.providerEventId??null)!==args.expectedEventId || (claim.providerEventAt??null)!==args.expectedEventAt || (claim.providerEventRevision??0)!==args.expectedEventRevision)return false;
  const booking=await ctx.db.get(claim.bookingId);
  if(!booking || !await ctx.db.get(claim.accountId) || booking.accountId!==claim.accountId || booking.idVerificationSource!=="didit" || booking.diditLaterHandoverSourceId!==claim._id || booking.diditSessionId!==claim.sessionId || booking.diditProviderPendingRevision!==args.expectedEventRevision)return false;
  if(args.mappedStatus==="verified"){
    if(!Number.isSafeInteger(args.decisionAt) || args.decisionAt!==booking.idVerifiedAt || args.decisionAt!>Date.now() ||
        !["identity","selfie","address"].every(key=>(args.checks as any)?.[key]==="approved") || !claim.archiveId)return false;
    const archive=await ctx.db.get(claim.archiveId);
    if(!archive || archive.bookingId!==booking._id || archive.accountId!==claim.accountId || archive.sessionId!==claim.sessionId || archive.laterHandoverClaimId!==claim._id ||
        archive.laterHandoverAttemptId!==claim.attemptId || archive.laterHandoverApprovedAt!==args.decisionAt || archive.status==="deleted")return false;
    if(claim.archiveEventRevision!==args.expectedEventRevision){
      await ctx.db.patch(archive._id,{status:"pending",attempts:0,dueAt:Date.now(),generation:(archive.generation??0)+1,leaseUntil:undefined,readVerifiedAt:undefined,readProofActiveGeneration:undefined,error:undefined});
      await ctx.scheduler.runAfter(0,(internal as any).verificationArchiveWorker.capture,{archiveId:archive._id});
      await ctx.db.patch(claim._id,{archiveEventRevision:args.expectedEventRevision});
    }
  }
  const revoke=["manual_review","requires_input","rejected"].includes(args.mappedStatus);
  if(revoke && claim.revocationRevision!==args.expectedEventRevision){
    const generation=(claim.revocationGeneration??0)+1,dueAt=Date.now()+RECONCILE_LEASE_MS;
    await ctx.db.patch(booking._id,{idVerifyStatus:args.mappedStatus as "manual_review"|"requires_input"|"rejected",verificationEvidenceRevision:nextVerificationEvidenceRevision(booking)});
    await postRentalMessage(ctx,{accountId:claim.accountId,bookingId:booking._id,sender:"system",text:"Your verification status changed. Please contact the team here before any remaining pickup."});
    await queueRmv2Sync(ctx,booking._id);
    await ctx.db.patch(claim._id,{revocationRevision:args.expectedEventRevision,revocationGeneration:generation,revocationCursor:null,revocationDueAt:dueAt,revocationAttempts:0});
    const job={claimId:claim._id,eventRevision:args.expectedEventRevision,generation,cursor:null};
    await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeDependentPage,job);
    await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverDependentPage,{...job,dueAt});
  }
  await ctx.db.patch(claim._id,{providerStatus:args.providerStatus,mappedStatus:args.mappedStatus,decisionAt:args.decisionAt,checks:args.checks,qualification:undefined});
  return true;
}});
async function currentPromotedApprovalEvidence(ctx:QueryCtx|MutationCtx,claimId:Id<"didit_later_handover_claims">){
  if(!LATER_HANDOVER_REVERIFICATION_READY)return null;
  const claim=await ctx.db.get(claimId);
  if(!claim || claim.state!=="promoted" || !claim.needsReconciliation || claim.providerStatus!=="Approved" || claim.mappedStatus!=="verified" ||
      !validDiditDecisionTimestamp(claim.decisionAt) || !["identity","selfie","address"].every(key=>(claim.checks as any)?.[key]==="approved"))return null;
  const booking=await ctx.db.get(claim.bookingId),account=await ctx.db.get(claim.accountId);
  if(!booking || !account || !claim.originalSource || account.blockedAt!=null || booking.accountId!==claim.accountId || booking.status!=="active" || booking.returnDecision || booking.cancellationDecision ||
      booking.idVerificationSource!=="didit" || booking.verificationReusedFrom || booking.diditLaterHandoverSourceId!==claim._id || booking.diditSessionId!==claim.sessionId ||
      booking.idVerifiedAt!==claim.decisionAt || booking.diditProviderPendingRevision!==(claim.providerEventRevision??0) || !hasValidPaidConfirmationTimestamp(booking) ||
      !await rentalOwnedByAccount(ctx,booking,account) || account.rentalVerification?.sourceSessionId!==claim.sessionId ||
      !verificationRecordMatchesSource(account.rentalVerification,{...booking,diditProviderPendingRevision:undefined}))return null;
  const original=await ctx.db.get(claim.originalSource.archiveId),originalBooking=await ctx.db.get(claim.originalSource.bookingId);
  if(!original || !originalBooking || original.status==="deleted" || original.bookingId!==claim.originalSource.bookingId || original.accountId!==claim.accountId ||
      originalBooking.accountId!==claim.accountId || original.sessionId!==claim.originalSource.sessionId || original.retentionApprovedAt!==claim.originalSource.verifiedAt)return null;
  const pickups=verificationPickupInstants(booking),expiry=verificationValidUntil(booking);
  if(!pickups || expiry==null || expiry<=Date.now() || pickups.length!==booking.lineItems.length)return null;
  const receipts=await ctx.db.query("rental_handover_receipts").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(501);
  if(receipts.length>500 || receipts.some(receipt=>!Array.isArray(receipt.items)))return null;
  let totals:Record<string,number>;try{totals=handoverReceiptTotals(booking.lineItems,receipts,booking);}catch{return null;}
  const outstanding=booking.lineItems.flatMap((line,index)=>line.qty-(totals[line.lineInstanceId!]??0)>0?[pickups[index]]:[]);
  if(!outstanding.length)return null;
  const archive=await laterHandoverArchiveEvidence(ctx,claim,true);
  return archive?{...archive,claimId,sessionId:claim.sessionId,decisionAt:claim.decisionAt}:null;
}
export const promotedApprovalEvidence=internalQuery({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId})=>currentPromotedApprovalEvidence(ctx,claimId)});
async function restorePromoted(ctx:MutationCtx,claimId:Id<"didit_later_handover_claims">,evidence:any):Promise<boolean>{
  const current=await currentPromotedApprovalEvidence(ctx,claimId);
  if(!current || Object.entries(evidence).some(([key,value])=>(current as any)[key]!==value))return false;
  const claim=await ctx.db.get(claimId),booking=claim&&await ctx.db.get(claim.bookingId);
  if(!claim || !booking)return false;
  const generation=(claim.projectionGeneration??0)+1,dueAt=Date.now()+RECONCILE_LEASE_MS;
  await ctx.db.patch(booking._id,{idVerifyStatus:"verified",verificationChecks:claim.checks,diditProviderPendingRevision:undefined,verificationEvidenceRevision:nextVerificationEvidenceRevision(booking)});
  await ctx.db.patch(claim._id,{needsReconciliation:false,projectionRevision:evidence.eventRevision,projectionGeneration:generation,projectionCursor:null,projectionDueAt:dueAt,projectionAttempts:0});
  await postRentalMessage(ctx,{accountId:claim.accountId,bookingId:booking._id,sender:"system",text:"Didit has approved your verification. Your remaining pickup can proceed once the other rental requirements are met."});
  await queueRmv2Sync(ctx,booking._id);
  await ctx.scheduler.runAfter(0,(internal as any).verificationArchive.resumeReuses,{accountId:claim.accountId,sourceBookingId:booking._id,cursor:null});
  const job={claimId,eventRevision:evidence.eventRevision,generation,cursor:null};
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectDependentPage,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverProjectionPage,{...job,dueAt});
  return true;
}
export const restorePromotedApproval=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),evidence:v.object({archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),readVerifiedAt:v.number(),eventRevision:v.number(),claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),decisionAt:v.number()})},handler:async(ctx,{claimId,evidence}):Promise<boolean>=>restorePromoted(ctx,claimId,evidence)});
export const tryRestorePromotedApproval=internalMutation({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>{
  const evidence=await currentPromotedApprovalEvidence(ctx,claimId);
  return evidence?restorePromoted(ctx,claimId,evidence):false;
}});
export const projectDependentPage=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId);
  if(!claim || claim.state!=="promoted" || claim.needsReconciliation!==false || claim.providerEventRevision!==args.eventRevision || claim.projectionRevision!==args.eventRevision || claim.projectionGeneration!==args.generation || claim.projectionCursor!==args.cursor)return false;
  const source=await ctx.db.get(claim.bookingId);
  if(!source || source.accountId!==claim.accountId || source.diditLaterHandoverSourceId!==claim._id || source.diditSessionId!==claim.sessionId || source.idVerifyStatus!=="verified" || source.diditProviderPendingRevision!=null)return false;
  const page=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",source._id)).paginate({numItems:25,cursor:args.cursor});
  for(const rental of page.page)if(rental.accountId===claim.accountId && rental.verificationReusedSourceSessionId===claim.sessionId && rental.idVerifyStatus==="verified" && ["confirmed","active"].includes(rental.status))await queueRmv2Sync(ctx,rental._id);
  if(page.isDone)await ctx.db.patch(claim._id,{projectionCursor:undefined,projectionDueAt:undefined,projectionAttempts:undefined});
  else{
    const dueAt=Date.now()+RECONCILE_LEASE_MS,job={...args,cursor:page.continueCursor};
    await ctx.db.patch(claim._id,{projectionCursor:page.continueCursor,projectionDueAt:dueAt,projectionAttempts:0});
    await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectDependentPage,job);
    await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverProjectionPage,{...job,dueAt});
  }
  return true;
}});
export const recoverProjectionPage=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId);
  if(!claim || claim.state!=="promoted" || claim.needsReconciliation!==false || claim.providerEventRevision!==args.eventRevision || claim.projectionRevision!==args.eventRevision || claim.projectionGeneration!==args.generation || claim.projectionCursor!==args.cursor || claim.projectionDueAt!==args.dueAt || args.dueAt>Date.now())return false;
  const attempts=(claim.projectionAttempts??0)+1;
  if(attempts>5){await ctx.db.patch(claim._id,{projectionDueAt:undefined,projectionAttempts:attempts});await queueOwnerNotification(ctx,{eventKey:`later-handover-projection-failed:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification updates delayed",body:"Check affected rentals before handover."});return true;}
  const dueAt=Date.now()+RECONCILE_LEASE_MS,job={claimId:args.claimId,eventRevision:args.eventRevision,generation:args.generation,cursor:args.cursor};
  await ctx.db.patch(claim._id,{projectionDueAt:dueAt,projectionAttempts:attempts});
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectDependentPage,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverProjectionPage,{...job,dueAt});
  return true;
}});
export const revokeDependentPage=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId);
  if(!claim || claim.state!=="promoted" || claim.providerEventRevision!==args.eventRevision || claim.revocationRevision!==args.eventRevision || claim.revocationGeneration!==args.generation || claim.revocationCursor!==args.cursor)return false;
  const source=await ctx.db.get(claim.bookingId);
  if(!source || source.accountId!==claim.accountId || source.idVerificationSource!=="didit" || source.diditLaterHandoverSourceId!==claim._id || source.diditSessionId!==claim.sessionId || source.diditProviderPendingRevision!==args.eventRevision || !["manual_review","requires_input","rejected"].includes(source.idVerifyStatus??""))return false;
  const page=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",source._id)).paginate({numItems:25,cursor:args.cursor});
  let ambiguous=false;
  for(const rental of page.page){
    if(rental.accountId!==claim.accountId || rental.verificationReusedFrom!==source._id || !["pending_verification","confirmed","active"].includes(rental.status) || rental.idVerifyStatus!=="verified")continue;
    if(!rental.verificationReusedSourceSessionId){ambiguous=true;continue;}
    if(rental.verificationReusedSourceSessionId!==claim.sessionId)continue;
    await retainVerificationArchiveLink(ctx,rental,source._id);
    await ctx.db.patch(rental._id,{idVerifyStatus:"requires_input",verificationEvidenceRevision:nextVerificationEvidenceRevision(rental),verificationExpiresAt:undefined,verificationReusedFrom:undefined,verificationReusedSourceSessionId:undefined,verificationFreshRequired:true,verificationNote:"Your previous verification changed. Please complete a new check before handover."});
    await postRentalMessage(ctx,{accountId:claim.accountId,bookingId:rental._id,sender:"system",text:"Your verification status changed. Please contact the team here before any remaining pickup."});
    await queueRmv2Sync(ctx,rental._id);
  }
  if(ambiguous)await queueOwnerNotification(ctx,{eventKey:`later-handover-unbound:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification history needs review",body:"Some rentals lack a session-bound verification record. Check them before handover."});
  if(page.isDone)await ctx.db.patch(claim._id,{revocationCursor:undefined,revocationDueAt:undefined,revocationAttempts:undefined});
  else{
    const dueAt=Date.now()+RECONCILE_LEASE_MS,job={...args,cursor:page.continueCursor};
    await ctx.db.patch(claim._id,{revocationCursor:page.continueCursor,revocationDueAt:dueAt,revocationAttempts:0});
    await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeDependentPage,job);
    await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverDependentPage,{...job,dueAt});
  }
  return true;
}});
export const recoverDependentPage=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId);
  if(!claim || claim.state!=="promoted" || claim.providerEventRevision!==args.eventRevision || claim.revocationRevision!==args.eventRevision || claim.revocationGeneration!==args.generation || claim.revocationCursor!==args.cursor || claim.revocationDueAt!==args.dueAt || args.dueAt>Date.now())return false;
  const attempts=(claim.revocationAttempts??0)+1;
  if(attempts>5){
    await ctx.db.patch(claim._id,{revocationDueAt:undefined,revocationAttempts:attempts});
    await queueOwnerNotification(ctx,{eventKey:`later-handover-revocation-failed:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification updates delayed",body:"Check the affected rentals before handover."});
    return true;
  }
  const dueAt=Date.now()+RECONCILE_LEASE_MS,job={claimId:args.claimId,eventRevision:args.eventRevision,generation:args.generation,cursor:args.cursor};
  await ctx.db.patch(claim._id,{revocationDueAt:dueAt,revocationAttempts:attempts});
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeDependentPage,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverDependentPage,{...job,dueAt});
  return true;
}});

async function currentArchiveEvidence(ctx:QueryCtx|MutationCtx,claimId:Id<"didit_later_handover_claims">){
  if (!LATER_HANDOVER_REVERIFICATION_READY) return null;
  const claim=await ctx.db.get(claimId);
  if (!claim || claim.state!=="open" || !claim.sessionId || claim.needsReconciliation!==false ||
      claim.mappedStatus!=="verified" || claim.providerStatus!=="Approved" || !validDiditDecisionTimestamp(claim.decisionAt) ||
      !["identity","selfie","address"].every(key=>(claim.checks as any)?.[key]==="approved")) return null;
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId,true);
  if (!account || account.activeDiditLaterHandover!==String(claim._id) || account.email.trim().toLowerCase()!==claim.contactEmail ||
      conflictingDiditAccountClaim(account,"later_handover") || !authority || authority.snapshot!==claim.snapshot ||
      claim.decisionAt!>=authority.deadline || claim.decisionAt!+90*86400000<=Date.now() ||
      authority.outstanding.some(item=>item.pickupAt>=claim.decisionAt!+90*86400000)) return null;
  const evidence=await laterHandoverArchiveEvidence(ctx,claim);
  return evidence?{...evidence,claimId,sessionId:claim.sessionId,attemptId:claim.attemptId,snapshot:claim.snapshot,decisionAt:claim.decisionAt}:null;
}
export const archiveEvidenceCandidate = internalQuery({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId})=>currentArchiveEvidence(ctx,claimId)});
export const recordArchiveQualification = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),evidence:v.object({archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),readVerifiedAt:v.number(),eventRevision:v.number(),claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),attemptId:v.string(),snapshot:v.string(),decisionAt:v.number()})},handler:async(ctx,{claimId,evidence}):Promise<boolean>=>{
  const current=await currentArchiveEvidence(ctx,claimId);
  if(!current || current.archiveId!==evidence.archiveId || current.generation!==evidence.generation || current.proofGeneration!==evidence.proofGeneration ||
      current.readVerifiedAt!==evidence.readVerifiedAt || current.eventRevision!==evidence.eventRevision || current.claimId!==evidence.claimId ||
      current.sessionId!==evidence.sessionId || current.attemptId!==evidence.attemptId || current.snapshot!==evidence.snapshot || current.decisionAt!==evidence.decisionAt) return false;
  const {claimId:_,...qualification}=evidence;
  await ctx.db.patch(claimId,{qualification});
  return true;
}});
async function prepareBoundDependentArchivesCore(ctx:MutationCtx,claimId:Id<"didit_later_handover_claims">):Promise<boolean>{
  const claim=await ctx.db.get(claimId),current=await currentArchiveEvidence(ctx,claimId);
  if(!claim || !current || !claim.qualification || Object.entries(claim.qualification).some(([key,value])=>(current as any)[key]!==value))return false;
  const source=await ctx.db.get(claim.bookingId),account=await ctx.db.get(claim.accountId);
  if(!source || !account || source.verificationReusedFrom || source.accountId!==account._id || !await rentalOwnedByAccount(ctx,source,account) || source.idVerificationSource!=="didit" || source.verificationProvider!=="didit" || source.idVerifyStatus!=="verified" || source.diditProviderPendingRevision!=null || !source.diditSessionId || !Number.isSafeInteger(source.idVerifiedAt) || source.idVerifiedAt!<=0 || source.idVerifiedAt!>Date.now())return false;
  const dependents=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",source._id)).take(101);
  if(dependents.length>100)return false;
  for(const dependent of dependents){
    if(dependent.accountId!==account._id || !await rentalOwnedByAccount(ctx,dependent,account) || dependent.idVerificationSource!=="reused_didit" || dependent.verificationProvider!=="didit")return false;
    if(dependent.verificationReusedSourceSessionId===source.diditSessionId){if(dependent.idVerifiedAt!==source.idVerifiedAt)return false;}
    else if(!REPEAT_LATER_HANDOVER_READY || !await resolveRotatedVerificationSource(ctx,dependent,source,{identityHistory:true}))return false;
  }
  try{await assertVerificationArchive(ctx,source);}catch{return false;}
  for(const dependent of dependents)if(dependent.verificationReusedSourceSessionId===source.diditSessionId)await retainVerificationArchiveLink(ctx,dependent,source._id,source.diditSessionId);
  return true;
}
export const prepareBoundDependentArchives=internalMutation({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>prepareBoundDependentArchivesCore(ctx,claimId)});
async function boundDependentRotationReady(ctx:MutationCtx,claimId:Id<"didit_later_handover_claims">,booking:any):Promise<boolean>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !SOURCE_LEVEL_FENCE_READY || !HISTORICAL_WEBHOOK_ROUTING_READY || !ROTATED_SOURCE_AUTH_READY || booking.verificationReusedFrom || booking.diditLaterHandoverSourceId && !REPEAT_LATER_HANDOVER_READY || !await prepareBoundDependentArchivesCore(ctx,claimId))return false;
  const links=await ctx.db.query("verification_archive_links").withIndex("by_source_booking",q=>q.eq("sourceBookingId",booking._id)).take(101);
  const account=booking.accountId?await ctx.db.get(booking.accountId):null;
  if(links.length>100 || !account)return false;
  for(const link of links){const linked=await ctx.db.get(link.bookingId);if(!linked || linked.accountId!==booking.accountId || !await rentalOwnedByAccount(ctx,linked,account) || link.sourceSessionId!==linked.verificationReusedSourceSessionId || link.sourceSessionId!==booking.diditSessionId && (!REPEAT_LATER_HANDOVER_READY || !await resolveRotatedVerificationSource(ctx,linked,booking,{identityHistory:true})))return false;}
  return true;
}

export const preserveOriginalSource = internalMutation({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>{
  const claim=await ctx.db.get(claimId),current=await currentArchiveEvidence(ctx,claimId);
  if(!claim || !current || !claim.qualification || Object.entries(claim.qualification).some(([key,value])=>(current as any)[key]!==value))return false;
  const booking=await ctx.db.get(claim.bookingId);
  if(!booking)return false;
  const [dependent,retained]=await Promise.all([
    ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",booking._id)).first(),
    ctx.db.query("verification_archive_links").withIndex("by_source_booking",q=>q.eq("sourceBookingId",booking._id)).first(),
  ]);
  if((dependent || retained) && !await boundDependentRotationReady(ctx,claimId,booking))return false;
  const source=booking.verificationReusedFrom?await ctx.db.get(booking.verificationReusedFrom):booking;
  if(!source || source.diditLaterHandoverSourceId && !REPEAT_LATER_HANDOVER_READY || source.accountId!==claim.accountId || source.idVerificationSource!=="didit" || source.idVerifyStatus!=="verified" ||
      source.verificationProvider!=="didit" || !source.diditSessionId || source.diditProviderPendingRevision!=null ||
      !Number.isSafeInteger(source.idVerifiedAt) || source.idVerifiedAt!==booking.idVerifiedAt || source.idVerifiedAt!<=0 || source.idVerifiedAt!>Date.now() ||
      !["identity","selfie","address"].every(key=>(source.verificationChecks as any)?.[key]==="approved"))return false;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",source._id)).take(101);
  if(archives.length>100)return false;
  const matching=archives.filter(archive=>archive.sessionId===source.diditSessionId && archive.accountId===claim.accountId && archive.source!=="drone" && archive.status!=="deleted");
  if(matching.length!==1)return false;
  const archive=matching[0],originalSource={bookingId:source._id,sessionId:source.diditSessionId,verifiedAt:source.idVerifiedAt!,archiveId:archive._id};
  if(claim.originalSource && (claim.originalSource.bookingId!==originalSource.bookingId || claim.originalSource.sessionId!==originalSource.sessionId || claim.originalSource.verifiedAt!==originalSource.verifiedAt || claim.originalSource.archiveId!==originalSource.archiveId))return false;
  if(archive.retentionApprovedAt!==undefined && archive.retentionApprovedAt!==originalSource.verifiedAt)return false;
  const providerClaim=source.diditLaterHandoverSourceId?await ctx.db.get(source.diditLaterHandoverSourceId):null;
  if(source.diditLaterHandoverSourceId && (!REPEAT_LATER_HANDOVER_READY || !providerClaim || providerClaim.state!=="promoted" || providerClaim.bookingId!==source._id || providerClaim.accountId!==claim.accountId || providerClaim.sessionId!==source.diditSessionId || providerClaim.archiveId!==archive._id || providerClaim.decisionAt!==source.idVerifiedAt || providerClaim.contactEmail!==claim.contactEmail || providerClaim.needsReconciliation!==false))return false;
  const sessions=await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",originalSource.sessionId)).take(2);
  if(sessions.length>1 || sessions.some(session=>session.bookingId!==source._id || session.accountId!==claim.accountId || session.archiveId!==archive._id || session.verifiedAt!==originalSource.verifiedAt || session.providerClaimId!==providerClaim?._id))return false;
  if(!sessions.length)await ctx.db.insert("verification_source_sessions",{bookingId:source._id,accountId:claim.accountId,sessionId:originalSource.sessionId,archiveId:archive._id,verifiedAt:originalSource.verifiedAt,createdAt:Date.now(),...(providerClaim?{providerClaimId:providerClaim._id,bookingVendorEmail:claim.contactEmail}:{}),...(source.diditPersonKeySessionId===originalSource.sessionId && /^[a-f0-9]{64}$/.test(source.renterPersonKey??"")?{personKey:source.renterPersonKey}:{}),...(!source.diditShadowSourceId && !providerClaim && source.guestEmail?.trim().toLowerCase()===claim.contactEmail?{bookingVendorEmail:claim.contactEmail}:{})});
  if(booking.verificationReusedFrom)await retainVerificationArchiveLink(ctx,booking,source._id);
  await ctx.db.patch(archive._id,{retentionApprovedAt:originalSource.verifiedAt});
  await ctx.db.patch(claimId,{originalSource});
  const ledger=(await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",originalSource.sessionId)).take(2))[0];
  if(!ledger?.bookingVendorEmail)await queueOwnerNotification(ctx,{eventKey:`original-verification-binding-missing:${claimId}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification needs attention",body:"The original verification cannot be checked automatically. Review the next pickup."});
  if(ledger?.bookingVendorEmail && (claim.originalRecheckDueAt==null || claim.originalRecheckLedgerId!==ledger._id || claim.originalRecheckRevision!==(ledger.eventRevision??0)))await enqueueOriginalSourceRecheck(ctx,claim,ledger._id,ledger.eventRevision??0);
  return true;
}});

export const claimOriginalSourceRecheck=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args)=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const claim=await ctx.db.get(args.claimId),record=await ctx.db.get(args.ledgerId),now=Date.now();
  if(!claim || claim.state!=="open" || !claim.originalSource || !record || record.bookingId!==claim.originalSource.bookingId || record.sessionId!==claim.originalSource.sessionId || record.accountId!==claim.accountId || record.archiveId!==claim.originalSource.archiveId || (record.eventRevision??0)!==args.eventRevision || claim.originalRecheckLedgerId!==args.ledgerId || claim.originalRecheckRevision!==args.eventRevision || claim.originalRecheckGeneration!==args.generation || claim.originalRecheckDueAt!==args.dueAt || args.dueAt>now || (claim.originalRecheckLeaseUntil??0)>now)return false;
  const leaseGeneration=(claim.originalRecheckLeaseGeneration??0)+1;
  await ctx.db.patch(claim._id,{originalRecheckLeaseGeneration:leaseGeneration,originalRecheckLeaseUntil:now+RECONCILE_LEASE_MS});
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runOriginalSourceRecheck,args);
  return leaseGeneration;
}});
export const finishOriginalSourceRecheck=internalMutation({args:{claimId:v.id("didit_later_handover_claims"),ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number(),leaseGeneration:v.number(),success:v.boolean()},handler:async(ctx,args)=>{
  const claim=await ctx.db.get(args.claimId),record=await ctx.db.get(args.ledgerId),now=Date.now();
  if(!claim || claim.state!=="open" || !claim.originalSource || !record || record.bookingId!==claim.originalSource.bookingId || record.accountId!==claim.accountId || record.sessionId!==claim.originalSource.sessionId || record.archiveId!==claim.originalSource.archiveId || (record.eventRevision??0)!==args.eventRevision || claim.originalRecheckLedgerId!==args.ledgerId || claim.originalRecheckRevision!==args.eventRevision || claim.originalRecheckGeneration!==args.generation || claim.originalRecheckDueAt!==args.dueAt || claim.originalRecheckLeaseGeneration!==args.leaseGeneration || (claim.originalRecheckLeaseUntil??0)<=now)return false;
  if(args.success && record.providerObservation?.eventRevision===args.eventRevision){await ctx.db.patch(claim._id,{originalRecheckDueAt:undefined,originalRecheckLeaseUntil:undefined,originalRecheckAttempts:0});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.promoteQualifiedLaterHandover,{claimId:claim._id});return true;}
  const attempts=(claim.originalRecheckAttempts??0)+1;
  if(attempts>=5){await ctx.db.patch(claim._id,{originalRecheckDueAt:undefined,originalRecheckLeaseUntil:undefined,originalRecheckAttempts:attempts,originalRecheckFailedAt:now});await queueOwnerNotification(ctx,{eventKey:`original-verification-recheck-failed:${claim._id}:${args.eventRevision}`,kind:"verification_failure",accountId:claim.accountId,bookingId:claim.bookingId,title:"Verification needs attention",body:"The previous verification could not be checked. Review the next pickup."});return true;}
  const dueAt=now+Math.min(3600000,60000*2**(attempts-1)),job={claimId:claim._id,ledgerId:record._id,eventRevision:args.eventRevision,generation:args.generation,dueAt};
  await ctx.db.patch(claim._id,{originalRecheckDueAt:dueAt,originalRecheckLeaseUntil:undefined,originalRecheckAttempts:attempts});await ctx.scheduler.runAfter(dueAt-now,(internal as any).didit.runOriginalSourceRecheck,job);return true;
}});

export const tryPrepareOriginalSource=internalMutation({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>{
  const evidence=await currentArchiveEvidence(ctx,claimId);
  if(!evidence)return false;
  const {claimId:_,...qualification}=evidence;
  await ctx.db.patch(claimId,{qualification});
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.preserveOriginalSource,{claimId});
  return true;
}});

export const promoteQualifiedLaterHandover=internalMutation({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !SOURCE_LEVEL_FENCE_READY || !HISTORICAL_WEBHOOK_ROUTING_READY || !ROTATED_SOURCE_AUTH_READY)return false;
  const claim=await ctx.db.get(claimId),evidence=await currentArchiveEvidence(ctx,claimId);
  if(!claim || !evidence || !claim.qualification || !claim.originalSource || Object.entries(claim.qualification).some(([key,value])=>(evidence as any)[key]!==value))return false;
  const booking=await ctx.db.get(claim.bookingId),account=await ctx.db.get(claim.accountId),source=await ctx.db.get(claim.originalSource.bookingId);
  if(!booking || !account || !source || account.blockedAt!=null || booking.verificationFreshRequired || source.verificationFreshRequired || source.verificationReuseBlockedSessionId===source.diditSessionId || !await rentalOwnedByAccount(ctx,booking,account) || !await rentalOwnedByAccount(ctx,source,account) || source.diditSessionId!==claim.originalSource.sessionId || source.idVerifiedAt!==claim.originalSource.verifiedAt || source.idVerifyStatus!=="verified" || source.idVerificationSource!=="didit" || source.diditProviderPendingRevision!=null || account.rentalVerification?.sourceBookingId!==source._id || account.rentalVerification?.sourceSessionId!==source.diditSessionId || account.rentalVerification?.verifiedAt!==source.idVerifiedAt || !await rentalVerificationSourceAllowed(ctx,booking))return false;
  const [dependent,retained,records]=await Promise.all([
    ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",booking._id)).first(),
    ctx.db.query("verification_archive_links").withIndex("by_source_booking",q=>q.eq("sourceBookingId",booking._id)).first(),
    ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",claim.originalSource!.sessionId)).take(2),
  ]);
  if((dependent || retained) && !await boundDependentRotationReady(ctx,claimId,booking) || records.length!==1)return false;
  const record=records[0],observation=record.providerObservation,now=Date.now();
  if(record.bookingId!==source._id || record.accountId!==account._id || record.archiveId!==claim.originalSource.archiveId || record.verifiedAt!==claim.originalSource.verifiedAt || record.needsReconciliation===true || observation?.eventRevision!==(record.eventRevision??0) || observation.status!=="Approved" || observation.decisionAt!==record.verifiedAt || !Number.isSafeInteger(observation.checkedAt) || observation.checkedAt>now || observation.checkedAt<=now-15*60000 || !["identity","selfie","address"].every(key=>(observation.checks as any)?.[key]==="approved"))return false;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",source._id)).take(101),originalArchives=archives.filter(archive=>archive.sessionId===record.sessionId&&archive.status!=="deleted");
  if(archives.length>100 || originalArchives.length!==1 || originalArchives[0]._id!==record.archiveId || originalArchives[0].retentionApprovedAt!==record.verifiedAt)return false;
  try{await assertVerificationArchive(ctx,source);}catch{return false;}
  await ctx.db.patch(record._id,{needsReconciliation:false,eventRevision:record.eventRevision??0});
  const name=verificationDetail(booking.agreementName),address=verificationDetail(booking.billingAddress),approvedAt=claim.decisionAt!;
  await ctx.db.patch(booking._id,{diditSessionId:claim.sessionId!,idVerificationSource:"didit",idVerifyStatus:"verified",idVerifiedAt:approvedAt,verificationExpiresAt:approvedAt+90*86400000,verificationChecks:claim.checks!,diditProviderStatus:claim.providerStatus,diditEventId:claim.providerEventId,diditEventAt:claim.providerEventAt,renterPersonKey:claim.personKey,diditPersonKeySessionId:claim.personKey?claim.sessionId:undefined,diditProviderPendingRevision:undefined,diditLaterHandoverSourceId:claim._id,diditShadowSourceId:undefined,verificationReusedFrom:undefined,verificationReusedSourceSessionId:undefined,verificationFreshRequired:undefined,verificationEvidenceRevision:nextVerificationEvidenceRevision(booking)});
  await ctx.db.patch(account._id,{activeDiditLaterHandover:undefined,rentalVerification:{sourceBookingId:booking._id,sourceSessionId:claim.sessionId!,name,address,verifiedAt:approvedAt,expiresAt:approvedAt+90*86400000}});
  if(account.privateVerificationPortraitConsentVersion) await ctx.scheduler.runAt(Math.max(Date.now(),approvedAt+86400000),internal.privateVerificationPortrait.activate,{accountId:account._id});
  await ctx.db.patch(claim._id,{state:"promoted"});
  await postRentalMessage(ctx,{accountId:account._id,bookingId:booking._id,sender:"system",text:"Didit has approved your verification. Your remaining pickup can proceed once the other rental requirements are met."});
  await queueRmv2Sync(ctx,booking._id);
  if(dependent || retained)await enqueueHistoricalProjection(ctx,record,record.eventRevision??0,false);
  return true;
}});

async function historicalProviderBinding(ctx:QueryCtx|MutationCtx,sessionId:Id<"verification_source_sessions">){
  if(!LATER_HANDOVER_REVERIFICATION_READY)return null;
  const record=await ctx.db.get(sessionId);
  if(!record || !record.bookingVendorEmail || !/^[A-Za-z0-9_-]{8,100}$/.test(record.sessionId))return null;
  const [booking,account,archive]=await Promise.all([ctx.db.get(record.bookingId),ctx.db.get(record.accountId),ctx.db.get(record.archiveId)]);
  if(!booking || !account || booking.accountId!==record.accountId || account.email.trim().toLowerCase()!==record.bookingVendorEmail || archive?.bookingId!==record.bookingId || archive.accountId!==record.accountId || archive.sessionId!==record.sessionId || archive.status==="deleted" || archive.retentionApprovedAt!==record.verifiedAt)return null;
  const providerClaim=record.providerClaimId?await ctx.db.get(record.providerClaimId):null;
  if(record.providerClaimId && (!providerClaim || providerClaim.state!=="promoted" || providerClaim.bookingId!==record.bookingId || providerClaim.accountId!==record.accountId || providerClaim.sessionId!==record.sessionId || providerClaim.archiveId!==record.archiveId || providerClaim.decisionAt!==record.verifiedAt || providerClaim.contactEmail!==record.bookingVendorEmail))return null;
  return {ledgerId:record._id,bookingId:record.bookingId,accountId:record.accountId,archiveId:record.archiveId,sessionId:record.sessionId,email:record.bookingVendorEmail,verifiedAt:record.verifiedAt,eventRevision:record.eventRevision??0,...(providerClaim?{providerClaimId:providerClaim._id,providerAttemptId:providerClaim.attemptId}:{})};
}
export const historicalProviderSource=internalQuery({args:{ledgerId:v.id("verification_source_sessions")},handler:async(ctx,{ledgerId})=>historicalProviderBinding(ctx,ledgerId)});
async function recordHistoricalEventCore(ctx:MutationCtx,args:{ledgerId:Id<"verification_source_sessions">,sessionId:string,eventId:string,eventAt:number,providerStatus:string}){
  const binding=await historicalProviderBinding(ctx,args.ledgerId);
  if(!binding || binding.sessionId!==args.sessionId || !args.eventId || args.eventId.length>200 || !validDiditEventTimestamp(args.eventAt) || !["Not Started","In Progress","In Review","Awaiting User","Resubmitted","Approved","Declined","Expired","Abandoned","Kyc Expired"].includes(args.providerStatus))return false;
  const existing=await ctx.db.query("verification_source_events").withIndex("by_ledger_event",q=>q.eq("ledgerId",args.ledgerId).eq("eventId",args.eventId)).take(2);
  if(existing.length)return existing.length===1 && existing[0].sessionId===args.sessionId && existing[0].eventAt===args.eventAt && existing[0].providerStatus===args.providerStatus;
  if((await ctx.db.query("verification_source_events").withIndex("by_session_event",q=>q.eq("sessionId",args.sessionId).eq("eventId",args.eventId)).take(1)).length)return false;
  const record=await ctx.db.get(args.ledgerId);if(!record)return false;
  const eventRevision=(record.eventRevision??0)+1,generation=(record.reconcileGeneration??0)+1,dueAt=Date.now();
  await ctx.db.insert("verification_source_events",{...args,receivedAt:dueAt});
  await ctx.db.patch(args.ledgerId,{eventRevision,needsReconciliation:true,reconcileGeneration:generation,reconcileDueAt:dueAt,reconcileAttempts:0,reconcileLeaseUntil:undefined,reconcileFailedAt:undefined});
  const account=await ctx.db.get(record.accountId),openClaimId=account?.activeDiditLaterHandover?ctx.db.normalizeId("didit_later_handover_claims",account.activeDiditLaterHandover):null,openClaim=openClaimId?await ctx.db.get(openClaimId):null;
  if(openClaim?.state==="open" && openClaim.accountId===record.accountId && openClaim.originalSource?.bookingId===record.bookingId && openClaim.originalSource.sessionId===record.sessionId && openClaim.originalSource.archiveId===record.archiveId && openClaim.originalSource.verifiedAt===record.verifiedAt)await enqueueOriginalSourceRecheck(ctx,openClaim,record._id,eventRevision);
  await enqueueHistoricalProjection(ctx,record,eventRevision,true);
  const source=await ctx.db.get(record.bookingId);
  if(source?.accountId===record.accountId && source.diditSessionId===record.sessionId)await queueRmv2Sync(ctx,source._id);
  const job={ledgerId:args.ledgerId,eventRevision,generation,dueAt};
  await ctx.scheduler.runAfter(0,(internal as any).didit.runHistoricalReconciliation,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runHistoricalReconciliation,job);
  return true;
}
export const recordHistoricalEvent=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string()},handler:recordHistoricalEventCore});
export const routeHistoricalBookingEvent=internalMutation({args:{bookingId:v.id("bookings"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string()},handler:async(ctx,args):Promise<"not_historical"|"accepted"|"rejected">=>{
  if(!HISTORICAL_WEBHOOK_ROUTING_READY || !LATER_HANDOVER_REVERIFICATION_READY || !SOURCE_LEVEL_FENCE_READY)return "not_historical";
  const booking=await ctx.db.get(args.bookingId);
  if(!booking || booking.diditSessionId===args.sessionId || !booking.diditLaterHandoverSourceId)return "not_historical";
  const rows=await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(2);
  if(rows.length!==1)return "rejected";
  const ledger=rows[0];
  if(ledger.bookingId!==booking._id || ledger.accountId!==booking.accountId || !await promotedChainContains(ctx,booking,ledger))return "rejected";
  return await recordHistoricalEventCore(ctx,{ledgerId:ledger._id,sessionId:args.sessionId,eventId:args.eventId,eventAt:args.eventAt,providerStatus:args.providerStatus})?"accepted":"rejected";
}});
export const claimHistoricalReconciliation=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId),now=Date.now();
  if(!binding || !record || !record.needsReconciliation || record.eventRevision!==args.eventRevision || record.reconcileGeneration!==args.generation || record.reconcileDueAt!==args.dueAt || args.dueAt>now || (record.reconcileLeaseUntil??0)>now)return false;
  const leaseGeneration=(record.reconcileLeaseGeneration??0)+1;
  await ctx.db.patch(record._id,{reconcileLeaseUntil:now+RECONCILE_LEASE_MS,reconcileLeaseGeneration:leaseGeneration});
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runHistoricalReconciliation,args);
  return leaseGeneration;
}});
export const finishHistoricalReconciliation=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number(),leaseGeneration:v.number(),success:v.boolean()},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId),now=Date.now();
  if(!binding || !record || record.eventRevision!==args.eventRevision || record.reconcileGeneration!==args.generation || record.reconcileDueAt!==args.dueAt || record.reconcileLeaseGeneration!==args.leaseGeneration || (record.reconcileLeaseUntil??0)<=now)return false;
  if(args.success && record.providerObservation?.eventRevision===args.eventRevision &&
    record.providerObservation.status==="Approved" && record.needsReconciliation) {
    // The provider read can finish before the separately scheduled restore.
    // Recheck the same guarded restore here so an identical reread cannot
    // strand the fence after a failed or lost scheduled mutation.
    await restoreHistoricalSourceCore(ctx,{ledgerId:args.ledgerId,eventRevision:args.eventRevision});
  }
  const restored=await ctx.db.get(args.ledgerId);
  const awaitingApprovedRestore=restored?.needsReconciliation===true &&
    restored.providerObservation?.eventRevision===args.eventRevision &&
    restored.providerObservation.status==="Approved";
  if(args.success && record.providerObservation?.eventRevision===args.eventRevision && !awaitingApprovedRestore){
    await ctx.db.patch(record._id,{reconcileDueAt:undefined,reconcileLeaseUntil:undefined,reconcileAttempts:0});
    if(restored?.needsReconciliation)await queueOwnerNotification(ctx,{eventKey:`historical-verification-review:${record._id}:${args.eventRevision}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Previous verification changed",body:"Review the previous verification and linked rentals before handover."});
    return true;
  }
  const attempts=(record.reconcileAttempts??0)+1;
  if(attempts>=5){await ctx.db.patch(record._id,{reconcileDueAt:undefined,reconcileLeaseUntil:undefined,reconcileAttempts:attempts,reconcileFailedAt:now});await queueOwnerNotification(ctx,{eventKey:`historical-verification-failed:${record._id}:${args.eventRevision}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Previous verification check failed",body:"Review linked rentals before handover."});return true;}
  const dueAt=now+Math.min(3600000,60000*2**(attempts-1)),job={ledgerId:record._id,eventRevision:args.eventRevision,generation:args.generation,dueAt};
  await ctx.db.patch(record._id,{reconcileDueAt:dueAt,reconcileLeaseUntil:undefined,reconcileAttempts:attempts});
  await ctx.scheduler.runAfter(dueAt-now,(internal as any).didit.runHistoricalReconciliation,job);
  return true;
}});
export const recordHistoricalObservation=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),bookingId:v.id("bookings"),accountId:v.id("accounts"),archiveId:v.id("verification_archives"),sessionId:v.string(),email:v.string(),verifiedAt:v.number(),eventRevision:v.number(),providerClaimId:v.optional(v.id("didit_later_handover_claims")),providerAttemptId:v.optional(v.string()),status:v.string(),checkedAt:v.number(),decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()}))},handler:async(ctx,args)=>{
  const current=await historicalProviderBinding(ctx,args.ledgerId);
  if(!current || Object.entries(current).some(([key,value])=>(args as any)[key]!==value) || !validDiditEventTimestamp(args.checkedAt) || args.checkedAt>Date.now() || !["Not Started","In Progress","In Review","Awaiting User","Resubmitted","Approved","Declined","Expired","Abandoned","Kyc Expired"].includes(args.status))return false;
  const record=await ctx.db.get(args.ledgerId);
  if(!record || (record.providerObservation?.checkedAt??0)>args.checkedAt)return false;
  if(record.providerObservation?.checkedAt===args.checkedAt)return record.providerObservation.status===args.status && record.providerObservation.eventRevision===args.eventRevision && record.providerObservation.decisionAt===args.decisionAt && JSON.stringify(record.providerObservation.checks??null)===JSON.stringify(args.checks??null);
  if(record.providerObservation?.eventRevision===args.eventRevision && record.providerObservation.status===args.status && record.providerObservation.decisionAt===args.decisionAt && JSON.stringify(record.providerObservation.checks??null)===JSON.stringify(args.checks??null))return true;
  const approved=args.status==="Approved" && args.decisionAt===record.verifiedAt && ["identity","selfie","address"].every(key=>(args.checks as any)?.[key]==="approved");
  const rearmed=args.eventRevision>0 && record.needsReconciliation===false || args.eventRevision===0 && !approved && record.needsReconciliation!==true;
  const eventRevision=args.eventRevision+(rearmed?1:0);
  const reconcileGeneration=(record.reconcileGeneration??0)+1,reconcileDueAt=Date.now();
  const revoking=!approved && eventRevision>0 && (record.needsReconciliation===true || rearmed);
  const generation=(record.revocationGeneration??0)+1,dueAt=Date.now()+RECONCILE_LEASE_MS;
  await ctx.db.patch(args.ledgerId,{...(rearmed?{eventRevision,needsReconciliation:true,reconcileGeneration,reconcileDueAt,reconcileAttempts:0,reconcileLeaseUntil:undefined,reconcileFailedAt:undefined}:{}),providerObservation:{status:args.status,checkedAt:args.checkedAt,eventRevision,...(args.decisionAt!==undefined?{decisionAt:args.decisionAt}:{}),...(args.checks?{checks:args.checks}:{})},...(revoking?{revocationRevision:eventRevision,revocationGeneration:generation,revocationCursor:null,revocationDueAt:dueAt,revocationAttempts:0}:{})});
  if(rearmed){const job={ledgerId:args.ledgerId,eventRevision,generation:reconcileGeneration,dueAt:reconcileDueAt};await enqueueHistoricalProjection(ctx,record,eventRevision,true);await ctx.scheduler.runAfter(0,(internal as any).didit.runHistoricalReconciliation,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).didit.runHistoricalReconciliation,job);await queueOwnerNotification(ctx,{eventKey:`historical-verification-review:${record._id}:${eventRevision}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Previous verification changed",body:"Review the previous verification and linked rentals before handover."});}
  if(revoking){const source=await ctx.db.get(record.bookingId);if(source?.accountId===record.accountId && source.diditSessionId===record.sessionId && ["pending_verification","confirmed","active"].includes(source.status)){await postRentalMessage(ctx,{accountId:record.accountId,bookingId:source._id,sender:"system",text:"Your verification status changed. Please contact the team here before any remaining pickup."});await queueRmv2Sync(ctx,source._id);}}
  if(revoking){const job={ledgerId:args.ledgerId,eventRevision,generation,cursor:null};await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeHistoricalDependentPage,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalDependentPage,{...job,dueAt});}
  if(approved && eventRevision>0)await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.restoreHistoricalSource,{ledgerId:args.ledgerId,eventRevision});
  if(approved){const account=await ctx.db.get(record.accountId),claimId=account?.activeDiditLaterHandover&&ctx.db.normalizeId("didit_later_handover_claims",account.activeDiditLaterHandover);if(claimId)await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.promoteQualifiedLaterHandover,{claimId});}
  return true;
}});
async function restoreHistoricalSourceCore(ctx:MutationCtx,args:{ledgerId:Id<"verification_source_sessions">,eventRevision:number}){
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId),now=Date.now();
  if(!binding || !record || !record.needsReconciliation || record.eventRevision!==args.eventRevision || args.eventRevision<=0 || record.providerObservation?.eventRevision!==args.eventRevision || record.providerObservation.status!=="Approved" || record.providerObservation.decisionAt!==record.verifiedAt || !["identity","selfie","address"].every(key=>(record.providerObservation?.checks as any)?.[key]==="approved"))return false;
  const source=await ctx.db.get(record.bookingId),account=await ctx.db.get(record.accountId);
  if(!source || !account || account.blockedAt!=null || source.accountId!==record.accountId || source.idVerificationSource!=="didit" || source.verificationProvider!=="didit" || source.idVerifyStatus!=="verified" || source.diditProviderPendingRevision!=null || source.verificationReuseBlockedSessionId===record.sessionId || source.verificationFreshRequired || source.cancellationDecision || !(["confirmed","active"].includes(source.status) && !source.returnDecision || source.status==="returned" && Number.isSafeInteger(source.returnedAt) && source.returnedAt!>0 && source.returnedAt!<=now) || !hasValidPaidConfirmationTimestamp(source,now) || !await rentalOwnedByAccount(ctx,source,account) || !verificationRecordMatchesSource(account.rentalVerification,source) || !Number.isSafeInteger(source.idVerifiedAt) || source.idVerifiedAt!<=0 || source.idVerifiedAt!>now || !["identity","selfie","address"].every(key=>(source.verificationChecks as any)?.[key]==="approved"))return false;
  if(source.diditSessionId!==record.sessionId){
    if(!ROTATED_SOURCE_AUTH_READY)return false;
    if(!await promotedChainContains(ctx,source,record))return false;
  }else if(source.idVerifiedAt!==record.verifiedAt)return false;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",source._id)).take(101);
  const matching=archives.filter(archive=>archive.sessionId===record.sessionId && archive.status!=="deleted");
  if(archives.length>100 || matching.length!==1 || matching[0]._id!==record.archiveId)return false;
  try{await assertVerificationArchive(ctx,{...source,diditSessionId:record.sessionId,idVerifiedAt:record.verifiedAt,diditShadowSourceId:undefined,diditLaterHandoverSourceId:undefined});}catch{return false;}
  await ctx.db.patch(record._id,{needsReconciliation:false,revocationCursor:undefined,revocationDueAt:undefined,revocationAttempts:undefined});
  await enqueueHistoricalProjection(ctx,record,args.eventRevision,false);
  await queueRmv2Sync(ctx,source._id);
  return true;
}
export const restoreHistoricalSource=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number()},handler:restoreHistoricalSourceCore});
async function enqueueHistoricalProjection(ctx:MutationCtx,record:any,eventRevision:number,pending:boolean){
  const generation=(record.projectionGeneration??0)+1,dueAt=Date.now()+RECONCILE_LEASE_MS,job={ledgerId:record._id,eventRevision,generation,pending,cursor:null};
  await ctx.db.patch(record._id,{projectionRevision:eventRevision,projectionGeneration:generation,projectionPending:pending,projectionCursor:null,projectionDueAt:dueAt,projectionAttempts:0});
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectHistoricalDependents,job);
  await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalProjection,{...job,dueAt});
}
export const projectHistoricalDependents=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),pending:v.boolean(),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId);
  if(!binding || !record || record.eventRevision!==args.eventRevision || record.needsReconciliation!==args.pending || record.projectionRevision!==args.eventRevision || record.projectionGeneration!==args.generation || record.projectionPending!==args.pending || record.projectionCursor!==args.cursor)return false;
  const page=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",record.bookingId)).paginate({numItems:25,cursor:args.cursor});
  for(const rental of page.page)if(rental.accountId===record.accountId && (["confirmed","active"].includes(rental.status)||isPaidPendingVerificationBooking(rental)) && (!rental.verificationReusedSourceSessionId || rental.verificationReusedSourceSessionId===record.sessionId))await queueRmv2Sync(ctx,rental._id);
  if(page.isDone)await ctx.db.patch(record._id,{projectionCursor:undefined,projectionDueAt:undefined,projectionAttempts:undefined});
  else{const dueAt=Date.now()+RECONCILE_LEASE_MS,job={...args,cursor:page.continueCursor};await ctx.db.patch(record._id,{projectionCursor:page.continueCursor,projectionDueAt:dueAt,projectionAttempts:0});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectHistoricalDependents,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalProjection,{...job,dueAt});}
  return true;
}});
export const recoverHistoricalProjection=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),pending:v.boolean(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId);
  if(!binding || !record || record.eventRevision!==args.eventRevision || record.needsReconciliation!==args.pending || record.projectionRevision!==args.eventRevision || record.projectionGeneration!==args.generation || record.projectionPending!==args.pending || record.projectionCursor!==args.cursor || record.projectionDueAt!==args.dueAt || args.dueAt>Date.now())return false;
  const attempts=(record.projectionAttempts??0)+1;
  if(attempts>5){await ctx.db.patch(record._id,{projectionDueAt:undefined,projectionAttempts:attempts});await queueOwnerNotification(ctx,{eventKey:`historical-verification-projection-failed:${record._id}:${args.eventRevision}:${args.pending}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Verification updates delayed",body:"Check linked rentals before handover."});return true;}
  const dueAt=Date.now()+RECONCILE_LEASE_MS,job={ledgerId:args.ledgerId,eventRevision:args.eventRevision,generation:args.generation,pending:args.pending,cursor:args.cursor};
  await ctx.db.patch(record._id,{projectionDueAt:dueAt,projectionAttempts:attempts});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.projectHistoricalDependents,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalProjection,{...job,dueAt});return true;
}});
export const revokeHistoricalDependentPage=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId);
  if(!binding || !record || !record.needsReconciliation || record.eventRevision!==args.eventRevision || record.providerObservation?.eventRevision!==args.eventRevision || record.providerObservation.status==="Approved" && record.providerObservation.decisionAt===record.verifiedAt && ["identity","selfie","address"].every(key=>(record.providerObservation?.checks as any)?.[key]==="approved") || record.revocationRevision!==args.eventRevision || record.revocationGeneration!==args.generation || record.revocationCursor!==args.cursor)return false;
  const page=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",record.bookingId)).paginate({numItems:25,cursor:args.cursor});
  let ambiguous=false;
  for(const rental of page.page){
    if(rental.accountId!==record.accountId || !["pending_verification","confirmed","active"].includes(rental.status) || rental.idVerifyStatus!=="verified")continue;
    if(!rental.verificationReusedSourceSessionId){ambiguous=true;continue;}
    if(rental.verificationReusedSourceSessionId!==record.sessionId)continue;
    await retainVerificationArchiveLink(ctx,rental,record.bookingId,record.sessionId);
    await ctx.db.patch(rental._id,{idVerifyStatus:"requires_input",verificationEvidenceRevision:nextVerificationEvidenceRevision(rental),verificationExpiresAt:undefined,verificationReusedFrom:undefined,verificationReusedSourceSessionId:undefined,verificationFreshRequired:true,verificationNote:"Your previous verification changed. Please complete a new check before handover."});
    await postRentalMessage(ctx,{accountId:record.accountId,bookingId:rental._id,sender:"system",text:"Your verification status changed. Please contact the team here before any remaining pickup."});
    await queueRmv2Sync(ctx,rental._id);
  }
  if(ambiguous)await queueOwnerNotification(ctx,{eventKey:`historical-verification-unbound:${record._id}:${args.eventRevision}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Verification history needs review",body:"Some rentals lack a session-bound verification record. Check them before handover."});
  if(page.isDone)await ctx.db.patch(record._id,{revocationCursor:undefined,revocationDueAt:undefined,revocationAttempts:undefined});
  else{const dueAt=Date.now()+RECONCILE_LEASE_MS,job={...args,cursor:page.continueCursor};await ctx.db.patch(record._id,{revocationCursor:page.continueCursor,revocationDueAt:dueAt,revocationAttempts:0});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeHistoricalDependentPage,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalDependentPage,{...job,dueAt});}
  return true;
}});
export const recoverHistoricalDependentPage=internalMutation({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},handler:async(ctx,args)=>{
  const binding=await historicalProviderBinding(ctx,args.ledgerId),record=await ctx.db.get(args.ledgerId);
  if(!binding || !record || !record.needsReconciliation || record.eventRevision!==args.eventRevision || record.revocationRevision!==args.eventRevision || record.revocationGeneration!==args.generation || record.revocationCursor!==args.cursor || record.revocationDueAt!==args.dueAt || args.dueAt>Date.now())return false;
  const attempts=(record.revocationAttempts??0)+1;
  if(attempts>5){await ctx.db.patch(record._id,{revocationDueAt:undefined,revocationAttempts:attempts});await queueOwnerNotification(ctx,{eventKey:`historical-verification-revocation-failed:${record._id}:${args.eventRevision}`,kind:"verification_failure",accountId:record.accountId,bookingId:record.bookingId,title:"Verification updates delayed",body:"Check linked rentals before handover."});return true;}
  const dueAt=Date.now()+RECONCILE_LEASE_MS,job={ledgerId:args.ledgerId,eventRevision:args.eventRevision,generation:args.generation,cursor:args.cursor};
  await ctx.db.patch(record._id,{revocationDueAt:dueAt,revocationAttempts:attempts});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.revokeHistoricalDependentPage,job);await ctx.scheduler.runAfter(RECONCILE_LEASE_MS,(internal as any).laterHandoverAuthority.recoverHistoricalDependentPage,{...job,dueAt});return true;
}});

export const recordProviderSnapshot = internalMutation({args:{claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),expectedEventId:v.union(v.string(),v.null()),expectedEventAt:v.union(v.number(),v.null()),expectedEventRevision:v.number(),providerStatus:v.string(),mappedStatus:v.union(v.literal("processing"),v.literal("manual_review"),v.literal("requires_input"),v.literal("rejected"),v.literal("verified")),decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()})),personKey:v.optional(v.string())},handler:async(ctx,args):Promise<boolean>=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY || !providerStatusMatches(args.providerStatus,args.mappedStatus) || args.personKey!==undefined&&!/^[a-f0-9]{64}$/.test(args.personKey)) return false;
  const claim=await ctx.db.get(args.claimId);
  if (!claim || claim.state!=="open" || claim.sessionId!==args.sessionId || !claim.needsReconciliation ||
      (claim.providerEventId??null)!==args.expectedEventId || (claim.providerEventAt??null)!==args.expectedEventAt || (claim.providerEventRevision??0)!==args.expectedEventRevision) return false;
  const account=await ctx.db.get(claim.accountId),authority=await inspectAuthority(ctx,claim.bookingId,claim.accountId,true);
  if (!account || account.activeDiditLaterHandover!==String(claim._id) || account.email.trim().toLowerCase()!==claim.contactEmail ||
      conflictingDiditAccountClaim(account,"later_handover") || !authority || authority.snapshot!==claim.snapshot) return false;
  if (args.mappedStatus==="verified" && (args.providerStatus!=="Approved" || !validDiditDecisionTimestamp(args.decisionAt) || args.decisionAt!>=authority.deadline ||
      args.decisionAt!+90*86400000<=Date.now() || authority.outstanding.some(item=>item.pickupAt>=args.decisionAt!+90*86400000) ||
      !["identity","selfie","address"].every(key=>(args.checks as any)?.[key]==="approved"))) return false;
  let archiveUpdate: {archiveId:Id<"verification_archives">;archiveEventRevision:number}|undefined;
  if (args.mappedStatus==="verified") {
    const archives=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",claim.bookingId)).take(101);
    if (archives.length>100) throw Error("Verification archive history needs review.");
    const matches=archives.filter(archive=>archive.sessionId===claim.sessionId);
    if (matches.length>1 || matches.some(archive=>archive.laterHandoverClaimId!==claim._id || archive.laterHandoverAttemptId!==claim.attemptId || archive.accountId!==claim.accountId || archive.laterHandoverApprovedAt!==args.decisionAt || archive.status==="deleted")) throw Error("Verification archive binding changed.");
    if (!matches.length) {
      const archiveId=await ctx.db.insert("verification_archives",{bookingId:claim.bookingId,accountId:claim.accountId,sessionId:claim.sessionId!,email:claim.contactEmail,laterHandoverClaimId:claim._id,laterHandoverAttemptId:claim.attemptId,laterHandoverApprovedAt:args.decisionAt!,source:"didit",status:"pending",attempts:0,dueAt:Date.now(),createdAt:Date.now()});
      await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.capture,{archiveId});
      archiveUpdate={archiveId,archiveEventRevision:args.expectedEventRevision};
    } else {
      const archive=matches[0];
      if (claim.archiveId && claim.archiveId!==archive._id) throw Error("Verification archive binding changed.");
      if (claim.archiveEventRevision!==args.expectedEventRevision) {
        await ctx.db.patch(archive._id,{status:"pending",attempts:0,dueAt:Date.now(),generation:(archive.generation??0)+1,leaseUntil:undefined,readVerifiedAt:undefined,readProofActiveGeneration:undefined,error:undefined});
        await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.capture,{archiveId:archive._id});
      }
      archiveUpdate={archiveId:archive._id,archiveEventRevision:args.expectedEventRevision};
    }
  }
  await ctx.db.patch(claim._id,{providerStatus:args.providerStatus,mappedStatus:args.mappedStatus,decisionAt:args.decisionAt,checks:args.checks,personKey:args.personKey,needsReconciliation:false,reconcileDueAt:undefined,reconcileLeaseUntil:undefined,reconcileAttempts:0,...archiveUpdate});
  return true;
}});

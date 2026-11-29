import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { queueOwnerNotification } from "./lib/adminPush";
import { retainVerificationArchiveLink } from "./lib/verificationArchiveLink";
import { verificationUpdateMessage } from "./lib/verificationReuse";
import { nextVerificationEvidenceRevision } from "../shared/verificationEvidenceRevision";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { verificationCoversPickups, verificationValidUntil } from "../shared/verificationPickupValidity";
import { verificationSourceReady } from "./lib/verificationSourceFence";

const PAGE_SIZE=25;
const RETRY_MS=5*60000;

export async function resumeReusedVerificationConfirmation(ctx:any,rental:any){
  if(rental.status!=="pending_verification"||rental.idVerificationSource!=="reused_didit"||
    !rental.verificationReusedFrom||!hasValidPaidCheckoutTimestamp(rental)||!hasBookingDiditApproval(rental)||
    !rental.stripeCheckoutSessionId||rental.cancellationDecision||rental.returnDecision||
    (verificationValidUntil(rental)??0)<=Date.now()||!verificationCoversPickups(rental)||
    !await verificationSourceReady(ctx,rental))return false;
  const account=await ctx.db.get(rental.accountId);
  if(!account||account.blockedAt!=null)return false;
  await ctx.scheduler.runAfter(0,(internal as any).checkout.confirmAfterVerification,{bookingId:rental._id});
  return true;
}

export async function queueShadowProjection(ctx:any,shadowId:any,eventRevision:number){
  if(!SOURCE_LEVEL_FENCE_READY)return false;
  const shadow=await ctx.db.get(shadowId);
  if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision)return false;
  const generation=(shadow.projectionGeneration??0)+1;
  const dueAt=Date.now()+RETRY_MS;
  await ctx.db.patch(shadowId,{projectionGeneration:generation,projectionRevision:eventRevision,projectionCursor:null,projectionDueAt:dueAt,projectionAttempts:0});
  await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.projectPage,{shadowId,eventRevision,generation,cursor:null});
  await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverPage,{shadowId,eventRevision,generation,cursor:null,dueAt});
  return true;
}

export const projectPage=internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null())},
  handler:async(ctx,{shadowId,eventRevision,generation,cursor})=>{
    if(!SOURCE_LEVEL_FENCE_READY)return false;
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision||shadow.projectionRevision!==eventRevision||
      shadow.projectionGeneration!==generation||shadow.projectionCursor!==cursor)return false;
    const source=await ctx.db.get(shadow.bookingId);
    if(!source||source.diditShadowSourceId!==shadowId||source.diditSessionId!==shadow.sessionId)return false;
    const batch=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",source._id)).paginate({numItems:PAGE_SIZE,cursor});
    for(const rental of batch.page)if(rental.verificationReusedFrom===source._id){
      await queueRmv2Sync(ctx,rental._id);
      await resumeReusedVerificationConfirmation(ctx,rental);
    }
    if(batch.isDone)await ctx.db.patch(shadowId,{projectionCursor:undefined,projectionCompletedAt:Date.now(),projectionDueAt:undefined,projectionAttempts:undefined});
    else{
      const dueAt=Date.now()+RETRY_MS;
      await ctx.db.patch(shadowId,{projectionCursor:batch.continueCursor,projectionDueAt:dueAt,projectionAttempts:0});
      await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.projectPage,{shadowId,eventRevision,generation,cursor:batch.continueCursor});
      await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverPage,{shadowId,eventRevision,generation,cursor:batch.continueCursor,dueAt});
    }
    return true;
  },
});

export const recoverPage=internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},
  handler:async(ctx,{shadowId,eventRevision,generation,cursor,dueAt})=>{
    if(!SOURCE_LEVEL_FENCE_READY)return false;
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision||shadow.projectionRevision!==eventRevision||
      shadow.projectionGeneration!==generation||shadow.projectionCursor!==cursor||shadow.projectionDueAt!==dueAt||dueAt>Date.now())return false;
    const attempts=(shadow.projectionAttempts??0)+1;
    if(attempts>5){
      await ctx.db.patch(shadowId,{projectionDueAt:undefined,projectionAttempts:attempts});
      await queueOwnerNotification(ctx,{eventKey:`didit-shadow-projection:${shadowId}:${generation}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification updates delayed",body:"Rental projections could not be refreshed. Review the verification before handover."});
      return true;
    }
    const nextDueAt=Date.now()+RETRY_MS;
    await ctx.db.patch(shadowId,{projectionDueAt:nextDueAt,projectionAttempts:attempts});
    await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.projectPage,{shadowId,eventRevision,generation,cursor});
    await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverPage,{shadowId,eventRevision,generation,cursor,dueAt:nextDueAt});
    return true;
  },
});

export async function queueShadowRevocation(ctx:any,shadowId:any,eventRevision:number){
  if(!SOURCE_LEVEL_FENCE_READY)return false;
  const shadow=await ctx.db.get(shadowId);
  if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision)return false;
  const generation=(shadow.revocationGeneration??0)+1,dueAt=Date.now()+RETRY_MS;
  await ctx.db.patch(shadowId,{revocationGeneration:generation,revocationRevision:eventRevision,revocationCursor:null,revocationDueAt:dueAt,revocationAttempts:0});
  await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.revokePage,{shadowId,eventRevision,generation,cursor:null});
  await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverRevocation,{shadowId,eventRevision,generation,cursor:null,dueAt});
  return true;
}

export const revokePage=internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null())},
  handler:async(ctx,{shadowId,eventRevision,generation,cursor})=>{
    if(!SOURCE_LEVEL_FENCE_READY)return false;
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision||shadow.revocationRevision!==eventRevision||shadow.revocationGeneration!==generation||shadow.revocationCursor!==cursor)return false;
    const source=await ctx.db.get(shadow.bookingId);
    if(!source||source.diditShadowSourceId!==shadowId||source.diditSessionId!==shadow.sessionId||!["rejected","requires_input","manual_review"].includes(source.idVerifyStatus??""))return false;
    const batch=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",source._id)).paginate({numItems:PAGE_SIZE,cursor});
    for(const rental of batch.page)if(rental.verificationReusedFrom===source._id&&["pending_verification","confirmed","active"].includes(rental.status)&&rental.idVerifyStatus==="verified"){
      await retainVerificationArchiveLink(ctx,rental);
      await ctx.db.patch(rental._id,{idVerifyStatus:"requires_input",verificationEvidenceRevision:nextVerificationEvidenceRevision(rental),verificationExpiresAt:undefined,verificationReusedFrom:undefined,diditProviderPendingRevision:undefined,verificationNote:"Your previous verification changed. Please complete a new check before handover."});
      await verificationUpdateMessage(ctx,rental._id,"verified","requires_input");
      await queueRmv2Sync(ctx,rental._id);
    }
    if(batch.isDone)await ctx.db.patch(shadowId,{revocationCursor:undefined,revocationDueAt:undefined,revocationAttempts:undefined});
    else{
      const dueAt=Date.now()+RETRY_MS;
      await ctx.db.patch(shadowId,{revocationCursor:batch.continueCursor,revocationDueAt:dueAt,revocationAttempts:0});
      await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.revokePage,{shadowId,eventRevision,generation,cursor:batch.continueCursor});
      await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverRevocation,{shadowId,eventRevision,generation,cursor:batch.continueCursor,dueAt});
    }
    return true;
  },
});

export const recoverRevocation=internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),eventRevision:v.number(),generation:v.number(),cursor:v.union(v.string(),v.null()),dueAt:v.number()},
  handler:async(ctx,{shadowId,eventRevision,generation,cursor,dueAt})=>{
    if(!SOURCE_LEVEL_FENCE_READY)return false;
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="promoted"||(shadow.providerEventRevision??0)!==eventRevision||shadow.revocationRevision!==eventRevision||shadow.revocationGeneration!==generation||shadow.revocationCursor!==cursor||shadow.revocationDueAt!==dueAt||dueAt>Date.now())return false;
    const attempts=(shadow.revocationAttempts??0)+1;
    if(attempts>5){
      await ctx.db.patch(shadowId,{revocationDueAt:undefined,revocationAttempts:attempts});
      await queueOwnerNotification(ctx,{eventKey:`didit-shadow-revocation:${shadowId}:${generation}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification updates delayed",body:"Some rental records could not be updated. Review the verification before handover."});
      return true;
    }
    const nextDueAt=Date.now()+RETRY_MS;
    await ctx.db.patch(shadowId,{revocationDueAt:nextDueAt,revocationAttempts:attempts});
    await ctx.scheduler.runAfter(0,(internal as any).diditShadowBatches.revokePage,{shadowId,eventRevision,generation,cursor});
    await ctx.scheduler.runAfter(RETRY_MS,(internal as any).diditShadowBatches.recoverRevocation,{shadowId,eventRevision,generation,cursor,dueAt:nextDueAt});
    return true;
  },
});

import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internalMutation as fencedInternalMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { PROPOSED_DATE_REVERIFICATION_READY, verificationProposalSnapshot, verificationProposalStillValid } from "../shared/verificationPickupValidity";
import { validDiditEventTimestamp } from "../shared/verificationProgress";
import { renterRentalActionReady } from "../shared/renterRentalActionGate";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { guestDiditConflict } from "./lib/diditGuestClaimFence";
import { queueOwnerNotification } from "./lib/adminPush";
import { assertVerificationArchive, saveAccountDiditVerificationWithArchive, shadowArchiveEvidence } from "./verificationArchive";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { queueShadowProjection, resumeReusedVerificationConfirmation } from "./diditShadowBatches";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { verificationSourceReady } from "./lib/verificationSourceFence";
import { diditProposedDateBinding } from "./lib/diditProposedDateBinding";
import { conflictingDiditAccountClaim } from "./lib/diditAccountClaimBoundary";

export const creationState = internalQuery({
  args:{shadowId:v.id("didit_shadow_verifications")},
  handler:async(ctx,{shadowId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow)return null;
    return {...shadow,email:shadow.contactEmail};
  },
});

export const bookingSourceAllowed=internalQuery({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  return !!booking&&await rentalVerificationSourceAllowed(ctx,booking);
}});

export const providerSource = internalQuery({
  args:{shadowId:v.id("didit_shadow_verifications")},
  handler:async(ctx,{shadowId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="open"||!shadow.sessionId||!shadow.attemptId||!shadow.contactEmail)return null;
    const account=await ctx.db.get(shadow.accountId),booking=await ctx.db.get(shadow.bookingId);
    if(!account||account.blockedAt!=null||account.activeDiditShadow!==shadowId||!booking||!await rentalOwnedByAccount(ctx,booking,account)||
      booking.guestEmail!==shadow.contactEmail||booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision||
      booking.verificationRenewalProposal?.start!==shadow.proposalStart||verificationProposalSnapshot(booking)!==shadow.snapshot)return null;
    return {shadowId:String(shadowId),sessionId:shadow.sessionId,attemptId:shadow.attemptId,email:shadow.contactEmail};
  },
});

async function getPromotedProviderSource(ctx:any,bookingId:any,sessionId:string){
    if(!PROPOSED_DATE_REVERIFICATION_READY)return null;
    const booking=await ctx.db.get(bookingId);
    if(!booking||booking.diditSessionId!==sessionId||!booking.diditShadowSourceId)return null;
    const shadow=await ctx.db.get(booking.diditShadowSourceId);
    if(!shadow||shadow.state!=="promoted"||shadow.bookingId!==bookingId||shadow.sessionId!==sessionId||
      !shadow.attemptId||!shadow.contactEmail||!Number.isSafeInteger(shadow.promotedAt)||shadow.promotedAt!<=0||shadow.promotedAt!>Date.now()||booking.guestEmail!==shadow.contactEmail)return null;
    const account=await ctx.db.get(shadow.accountId);
    if(!account||!await rentalOwnedByAccount(ctx,booking,account))return null;
    return {shadowId:String(shadow._id),sessionId,attemptId:shadow.attemptId,email:shadow.contactEmail,eventRevision:shadow.providerEventRevision??0};
}
export const promotedProviderSource = internalQuery({
  args:{bookingId:v.id("bookings"),sessionId:v.string()},
  handler:async(ctx,{bookingId,sessionId})=>getPromotedProviderSource(ctx,bookingId,sessionId),
});
export const bookingProviderSource = internalQuery({
  args:{bookingId:v.id("bookings"),sessionId:v.string(),email:v.string()},
  handler:async(ctx,{bookingId,sessionId,email})=>{
    const booking=await ctx.db.get(bookingId);
    if(!booking||booking.diditSessionId!==sessionId||booking.guestEmail!==email)return null;
    if(!booking.diditShadowSourceId)return {kind:"booking" as const,bookingId:String(bookingId),sessionId,email};
    const source=await getPromotedProviderSource(ctx,bookingId,sessionId);
    return source?{kind:"proposal" as const,...source}:null;
  },
});

export const renterState = internalQuery({
  args:{bookingId:v.id("bookings"),accountId:v.id("accounts")},
  handler:async(ctx,{bookingId,accountId})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY)return null;
    const account=await ctx.db.get(accountId),booking=await ctx.db.get(bookingId);
    if(!account||account.blockedAt!=null||!booking||!await rentalOwnedByAccount(ctx,booking,account)||!account.activeDiditShadow||
        booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision||!renterRentalActionReady(booking)||
        !verificationProposalStillValid(booking)||!await verificationSourceReady(ctx,booking))return null;
    const shadow=await ctx.db.get(account.activeDiditShadow);
    if(!shadow||shadow.bookingId!==bookingId||shadow.accountId!==accountId||shadow.state!=="open"||!shadow.sessionId||!shadow.attemptId||
        shadow.contactEmail!==booking.guestEmail||shadow.snapshot!==verificationProposalSnapshot(booking)||shadow.proposalStart!==booking.verificationRenewalProposal?.start||
        !shadow.candidateBinding||shadow.candidateBinding!==await diditProposedDateBinding(ctx,booking,shadow.proposalStart))return null;
    return {shadowId:shadow._id,sessionId:shadow.sessionId,attemptId:shadow.attemptId,email:shadow.contactEmail};
  },
});

export const claimCreation = internalMutation({
  args:{bookingId:v.id("bookings"),accountId:v.id("accounts"),attemptId:v.string()},
  handler:async(ctx,{bookingId,accountId,attemptId})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY || !/^[0-9a-f-]{36}$/i.test(attemptId))return {kind:"unavailable" as const};
    const booking=await ctx.db.get(bookingId),account=await ctx.db.get(accountId),now=Date.now();
    if(!booking||!account||!booking.guestEmail||account.blockedAt!=null||!await rentalOwnedByAccount(ctx,booking,account)||booking.status!=="confirmed"||
        booking.cancellationDecision||booking.returnDecision||!renterRentalActionReady(booking)||!verificationProposalStillValid(booking,now)||!await verificationSourceReady(ctx,booking)||
        booking.diditSessionClaim||booking.diditCreationUnknown||booking.diditRecoveredUnusedSessionId)return {kind:"unavailable" as const};
    if(conflictingDiditAccountClaim(account,"shadow"))return {kind:"busy" as const};
    const snapshot=verificationProposalSnapshot(booking);
    const proposalStart=booking.verificationRenewalProposal!.start;
    const candidateBinding=await diditProposedDateBinding(ctx,booking,proposalStart);
    if(!snapshot||!candidateBinding)return {kind:"unavailable" as const};
    if(account.activeDiditShadow){
      const shadow=await ctx.db.get(account.activeDiditShadow);
      if(shadow?.bookingId===bookingId&&shadow.attemptId===attemptId&&shadow.state==="reserved"&&(shadow.leaseUntil??0)>now&&
        shadow.snapshot===snapshot&&shadow.candidateBinding===candidateBinding)return {kind:"owner" as const,shadowId:shadow._id};
      if(shadow?.accountId===accountId&&shadow.state==="reserved"&&shadow.leaseUntil!==undefined&&shadow.leaseUntil<=now){
        await ctx.db.patch(accountId,{activeDiditShadow:undefined});
        await ctx.db.delete(shadow._id);
      }else return {kind:"busy" as const};
    }
    if(await guestDiditConflict(ctx,account,bookingId,true,true))return {kind:"busy" as const};
    const shadowId=await ctx.db.insert("didit_shadow_verifications",{bookingId,accountId,snapshot,candidateBinding,createdAt:now,state:"reserved",attemptId,leaseUntil:now+5*60000,contactEmail:booking.guestEmail,proposalStart});
    await ctx.db.patch(accountId,{activeDiditShadow:shadowId});
    await ctx.scheduler.runAfter(5*60000,(internal as any).diditShadow.expireReservedCreation,{shadowId,attemptId});
    return {kind:"owner" as const,shadowId};
  },
});

export const expireReservedCreation = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string()},
  handler:async(ctx,{shadowId,attemptId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="reserved"||shadow.attemptId!==attemptId||(shadow.leaseUntil??Infinity)>Date.now())return false;
    const account=await ctx.db.get(shadow.accountId);
    if(account?.activeDiditShadow!==shadowId)return false;
    await ctx.db.patch(shadow.accountId,{activeDiditShadow:undefined});
    await ctx.db.delete(shadowId);
    return true;
  },
});

export const markCreationDispatched = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string()},
  handler:async(ctx,{shadowId,attemptId})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY)return false;
    const shadow=await ctx.db.get(shadowId),now=Date.now();
    if(!shadow||shadow.state!=="reserved"||shadow.attemptId!==attemptId||(shadow.leaseUntil??0)<=now)return false;
    const booking=await ctx.db.get(shadow.bookingId),account=await ctx.db.get(shadow.accountId);
    if(!account||account.activeDiditShadow!==shadowId||account.blockedAt!=null||!booking||booking.guestEmail!==shadow.contactEmail||!await rentalOwnedByAccount(ctx,booking,account)||
        booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision||!renterRentalActionReady(booking)||!verificationProposalStillValid(booking,now)||
        booking.verificationRenewalProposal?.start!==shadow.proposalStart||booking.verificationRenewalProposal?.snapshot!==shadow.snapshot||
        !await verificationSourceReady(ctx,booking)||!shadow.candidateBinding||
        shadow.candidateBinding!==await diditProposedDateBinding(ctx,booking,shadow.proposalStart))return false;
    await ctx.db.patch(shadowId,{state:"unknown",dispatchedAt:now});
    await ctx.scheduler.runAfter(60000,(internal as any).didit.recoverShadowCreation,{shadowId,attemptId,attempt:0});
    return true;
  },
});

export const flagUnknownCreation = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string()},
  handler:async(ctx,{shadowId,attemptId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="unknown"||shadow.attemptId!==attemptId)return;
    await queueOwnerNotification(ctx,{eventKey:`didit-shadow-creation-unknown:${shadowId}:${attemptId}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification link needs attention",body:"A proposed-date verification may have been created. Check the provider before retrying."});
  },
});

export const flagDecisionRecovery = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),sessionId:v.string(),eventRevision:v.number()},
  handler:async(ctx,{shadowId,sessionId,eventRevision})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="open"||shadow.sessionId!==sessionId||!shadow.needsReconciliation||
        (shadow.providerEventRevision??0)!==eventRevision)return;
    await queueOwnerNotification(ctx,{eventKey:`didit-shadow-decision-recovery:${shadowId}:${sessionId}:${eventRevision}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Proposed pickup verification check failed",body:"Open the Didit case to check the latest decision before changing the pickup date."});
  },
});

export const flagQualificationFailure = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications")},
  handler:async(ctx,{shadowId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||!(["open","promoted"] as const).includes(shadow.state as "open"|"promoted")||shadow.state==="open"&&shadow.qualification)return;
    await queueOwnerNotification(ctx,{eventKey:`didit-shadow-qualification:${shadowId}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification needs attention",body:"The proposed-date verification could not be confirmed with Didit. Check the provider case before changing the rental."});
  },
});

export const bindCreatedSession = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string(),sessionId:v.string()},
  handler:async(ctx,{shadowId,attemptId,sessionId})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY||!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId))return false;
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="unknown"||shadow.attemptId!==attemptId||shadow.sessionId)return false;
    const account=await ctx.db.get(shadow.accountId),booking=await ctx.db.get(shadow.bookingId);
    const matches=await ctx.db.query("didit_shadow_verifications").withIndex("by_session",q=>q.eq("sessionId",sessionId)).take(2);
    if(matches.some(row=>row._id!==shadowId)||booking?.diditSessionId===sessionId)return false;
    const valid=!!account&&account.activeDiditShadow===shadowId&&account.blockedAt==null&&!!booking&&
      booking.guestEmail===shadow.contactEmail&&await rentalOwnedByAccount(ctx,booking,account)&&booking.status==="confirmed"&&
      !booking.cancellationDecision&&!booking.returnDecision&&renterRentalActionReady(booking)&&verificationProposalStillValid(booking)&&booking.verificationRenewalProposal?.start===shadow.proposalStart&&
      booking.verificationRenewalProposal?.snapshot===shadow.snapshot&&await verificationSourceReady(ctx,booking)&&
      !!shadow.candidateBinding&&shadow.candidateBinding===await diditProposedDateBinding(ctx,booking,shadow.proposalStart);
    await ctx.db.patch(shadowId,{sessionId,state:valid?"open":"stale",needsReconciliation:true});
    if(valid)await ctx.scheduler.runAfter(0,(internal as any).didit.reconcileShadowDecision,{shadowId,attempt:0});
    if(!valid)await queueOwnerNotification(ctx,{eventKey:`didit-shadow-stale:${shadowId}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification needs attention",body:"A proposed-date verification was created after its booking changed. Check the provider case before continuing."});
    return valid;
  },
});

export const releaseUndispatchedCreation = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string()},
  handler:async(ctx,{shadowId,attemptId})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="reserved"||shadow.attemptId!==attemptId)return false;
    const account=await ctx.db.get(shadow.accountId);
    if(account?.activeDiditShadow!==shadowId)return false;
    await ctx.db.patch(shadow.accountId,{activeDiditShadow:undefined});
    await ctx.db.delete(shadowId);
    return true;
  },
});

export const recordProviderEvent = fencedInternalMutation({
  args: { shadowId:v.id("didit_shadow_verifications"), sessionId:v.string(), eventId:v.string(), eventAt:v.number(), providerStatus:v.string() },
  handler: async (ctx, { shadowId, sessionId, eventId, eventAt, providerStatus }) => {
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId) || !eventId || eventId.length > 200 ||
        !validDiditEventTimestamp(eventAt) || !["Not Started","In Progress","In Review","Awaiting User","Resubmitted","Approved","Declined","Expired","Abandoned","Kyc Expired"].includes(providerStatus)) return false;
    const shadow=await ctx.db.get(shadowId);
    if (!shadow || (shadow.sessionId ? shadow.sessionId !== sessionId : shadow.state !== "unknown")) return false;
    const existing=await ctx.db.query("didit_shadow_events").withIndex("by_shadow_event",q=>q.eq("shadowId",shadowId).eq("eventId",eventId)).unique();
    if (existing) return existing.sessionId===sessionId && existing.eventAt===eventAt && existing.providerStatus===providerStatus;
    await ctx.db.insert("didit_shadow_events",{shadowId,sessionId,eventId,eventAt,providerStatus,receivedAt:Date.now()});
    const revision=(shadow.providerEventRevision??0)+1;
    if(!shadow.sessionId){await ctx.db.patch(shadowId,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined});return true;}
    const booking=await ctx.db.get(shadow.bookingId),account=await ctx.db.get(shadow.accountId);
    if(shadow.state==="promoted"){
      if(!booking||booking.diditShadowSourceId!==shadowId||booking.diditSessionId!==sessionId){
        await ctx.db.patch(shadowId,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined});
        return true;
      }
      await ctx.db.patch(shadowId,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined});
      await ctx.db.patch(booking._id,{diditProviderPendingRevision:revision});
      await queueRmv2Sync(ctx,booking._id);
      if(SOURCE_LEVEL_FENCE_READY)await queueShadowProjection(ctx,shadowId,revision);
      else{
        const reused=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",booking._id)).collect();
        for(const rental of reused){await ctx.db.patch(rental._id,{diditProviderPendingRevision:revision});await queueRmv2Sync(ctx,rental._id);}
      }
      if(account&&booking.guestEmail===shadow.contactEmail&&await rentalOwnedByAccount(ctx,booking,account))await ctx.scheduler.runAfter(0,(internal as any).didit.reconcilePromotedShadow,{shadowId,attempt:0});
      else await queueOwnerNotification(ctx,{eventKey:`didit-shadow-owner:${shadowId}:${revision}`,kind:"verification_failure",accountId:shadow.accountId,bookingId:shadow.bookingId,title:"Verification needs attention",body:"A verification result arrived after rental ownership changed. Handover is paused until the team checks it."});
      return true;
    }
    if (!booking || !account || account.blockedAt!=null || account.activeDiditShadow!==shadowId || !await rentalOwnedByAccount(ctx,booking,account) || booking.guestEmail!==shadow.contactEmail || verificationProposalSnapshot(booking) !== shadow.snapshot ||
        booking.cancellationDecision || booking.returnDecision || booking.status !== "confirmed") {
      await ctx.db.patch(shadowId,{state:"stale",providerEventRevision:revision,needsReconciliation:true,qualification:undefined});
      return true;
    }
    if (shadow.state !== "open") {await ctx.db.patch(shadowId,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined});return true;}
    const latest=eventAt>(shadow.providerEventAt??0) || !shadow.providerEventId;
    await ctx.db.patch(shadowId,{providerEventRevision:revision,needsReconciliation:true,qualification:undefined,...(latest?{providerEventId:eventId,providerEventAt:eventAt,providerStatus}:{})});
    if(ctx.scheduler)await ctx.scheduler.runAfter(0,(internal as any).didit.reconcileShadowDecision,{shadowId,attempt:0});
    return true;
  },
});

export const recordProviderSnapshot = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),sessionId:v.string(),expectedEventId:v.union(v.string(),v.null()),expectedEventAt:v.union(v.number(),v.null()),expectedEventRevision:v.number(),providerStatus:v.string(),mappedStatus:v.union(v.literal("processing"),v.literal("manual_review"),v.literal("requires_input"),v.literal("rejected"),v.literal("verified")),decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()}))},
  handler:async(ctx,args)=>{
    const shadow=await ctx.db.get(args.shadowId),now=Date.now();
    if(!shadow||shadow.state!=="open"||shadow.sessionId!==args.sessionId||(shadow.providerEventId??null)!==args.expectedEventId||
        (shadow.providerEventAt??null)!==args.expectedEventAt||(shadow.providerEventRevision??0)!==args.expectedEventRevision||!shadow.needsReconciliation)return false;
    const booking=await ctx.db.get(shadow.bookingId),account=await ctx.db.get(shadow.accountId);
    if(!booking||!account||account.activeDiditShadow!==shadow._id||account.blockedAt!=null||!await rentalOwnedByAccount(ctx,booking,account)||
        booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision||booking.guestEmail!==shadow.contactEmail||
        booking.verificationRenewalProposal?.start!==shadow.proposalStart||verificationProposalSnapshot(booking)!==shadow.snapshot){
      await ctx.db.patch(shadow._id,{state:"stale",needsReconciliation:true});return false;
    }
    if(args.decisionAt!==undefined&&(!Number.isSafeInteger(args.decisionAt)||args.decisionAt<=0||args.decisionAt>now))return false;
    if(args.mappedStatus==="verified"&&(args.providerStatus!=="Approved"||!args.decisionAt||!["identity","selfie","address"].every(key=>args.checks?.[key as "identity"|"selfie"|"address"]==="approved")))return false;
    const needsReview = args.mappedStatus === "manual_review" || args.mappedStatus === "rejected";
    const reviewKey = `didit-shadow-review:${args.shadowId}:${args.mappedStatus}`;
    let reviewAlertRevision: number | undefined;
    if (needsReview) {
      const previousRevision = shadow.mappedStatus === args.mappedStatus ? shadow.reviewAlertRevision : undefined;
      const existingLegacyAlert = shadow.mappedStatus === args.mappedStatus && previousRevision === undefined &&
        await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", reviewKey)).first();
      if (!existingLegacyAlert) reviewAlertRevision = previousRevision ?? args.expectedEventRevision;
    }
    await ctx.db.patch(args.shadowId,{providerStatus:args.providerStatus,mappedStatus:args.mappedStatus,decisionAt:args.decisionAt,checks:args.checks,reconciledAt:now,needsReconciliation:false,qualification:undefined,reviewAlertRevision});
    if(args.mappedStatus==="verified"&&shadow.contactEmail&&shadow.attemptId){
      const archives=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",shadow.bookingId)).take(101);
      if(archives.length>100)throw Error("Verification archive history needs review.");
      const existing=archives.find(archive=>archive.sessionId===shadow.sessionId);
      if(existing&&(existing.shadowId!==shadow._id||existing.accountId!==shadow.accountId||existing.shadowAttemptId!==shadow.attemptId))throw Error("Verification archive binding changed.");
      if(!existing){const archiveId=await ctx.db.insert("verification_archives",{bookingId:shadow.bookingId,accountId:shadow.accountId,sessionId:args.sessionId,email:shadow.contactEmail,shadowId:shadow._id,shadowAttemptId:shadow.attemptId,source:"didit",status:"pending",attempts:0,dueAt:now,createdAt:now});await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.capture,{archiveId});}
      else if(existing.status==="complete")await ctx.scheduler.runAfter(0,(internal as any).didit.qualifyShadowApproval,{shadowId:shadow._id});
    }
    if (needsReview && reviewAlertRevision !== undefined) await queueOwnerNotification(ctx, {
      eventKey: `${reviewKey}:${reviewAlertRevision}`, kind: "verification_failure", accountId: shadow.accountId,
      bookingId: shadow.bookingId, title: args.mappedStatus === "rejected" ? "Proposed pickup verification declined" : "Proposed pickup verification needs review",
      body: "Check the Didit decision before changing the pickup date.",
    });
    return true;
  },
});

export const recordQualification = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),evidence:v.object({archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),readVerifiedAt:v.number(),eventRevision:v.number(),sessionId:v.string(),attemptId:v.string(),snapshot:v.string(),candidateBinding:v.string()}),checkedAt:v.number(),decisionAt:v.number(),personKey:v.optional(v.string()),documentExpiresAt:v.optional(v.number())},
  handler:async(ctx,args)=>{
    const now=Date.now(),shadow=await ctx.db.get(args.shadowId);
    if(!PROPOSED_DATE_REVERIFICATION_READY||!shadow||!Number.isSafeInteger(args.checkedAt)||args.checkedAt<args.evidence.readVerifiedAt||args.checkedAt>now||now-args.checkedAt>60000||
      args.decisionAt!==shadow.decisionAt||args.personKey!==undefined&&!/^[a-f0-9]{64}$/.test(args.personKey)||
      args.documentExpiresAt!==undefined&&(!Number.isSafeInteger(args.documentExpiresAt)||args.documentExpiresAt<=now))return false;
    const current=await shadowArchiveEvidence(ctx,shadow);
    if(!current||current.archiveId!==args.evidence.archiveId||current.generation!==args.evidence.generation||current.proofGeneration!==args.evidence.proofGeneration||
      current.readVerifiedAt!==args.evidence.readVerifiedAt||current.eventRevision!==args.evidence.eventRevision||current.sessionId!==args.evidence.sessionId||
      current.attemptId!==args.evidence.attemptId||current.snapshot!==args.evidence.snapshot||
      current.candidateBinding!==args.evidence.candidateBinding)return false;
    await ctx.db.patch(shadow._id,{qualification:{archiveId:current.archiveId,generation:current.generation,proofGeneration:current.proofGeneration,readVerifiedAt:current.readVerifiedAt,eventRevision:current.eventRevision,checkedAt:args.checkedAt,decisionAt:args.decisionAt,candidateBinding:current.candidateBinding,...(args.personKey?{personKey:args.personKey}:{}),...(args.documentExpiresAt?{documentExpiresAt:args.documentExpiresAt}:{})}});
    return true;
  },
});

export const invalidateQualification = internalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),sessionId:v.string(),eventRevision:v.number()},
  handler:async(ctx,{shadowId,sessionId,eventRevision})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="open"||shadow.sessionId!==sessionId||(shadow.providerEventRevision??0)!==eventRevision)return false;
    await ctx.db.patch(shadowId,{qualification:undefined,needsReconciliation:true});
    await ctx.scheduler.runAfter(0,(internal as any).didit.reconcileShadowDecision,{shadowId,attempt:0});
    return true;
  },
});

export const markPromotedReconciled = fencedInternalMutation({
  args:{shadowId:v.id("didit_shadow_verifications"),sessionId:v.string(),eventRevision:v.number()},
  handler:async(ctx,{shadowId,sessionId,eventRevision})=>{
    const shadow=await ctx.db.get(shadowId);
    if(!shadow||shadow.state!=="promoted"||shadow.sessionId!==sessionId||(shadow.providerEventRevision??0)!==eventRevision)return false;
    const booking=await ctx.db.get(shadow.bookingId);
    if(!booking||booking.diditShadowSourceId!==shadowId||booking.diditSessionId!==sessionId||booking.diditProviderPendingRevision!==eventRevision)return false;
    await ctx.db.patch(booking._id,{diditProviderPendingRevision:undefined});
    if(!SOURCE_LEVEL_FENCE_READY){
      const reused=await ctx.db.query("bookings").withIndex("by_verification_reused",q=>q.eq("verificationReusedFrom",booking._id)).collect();
      for(const rental of reused)if(rental.diditProviderPendingRevision===eventRevision){
        await ctx.db.patch(rental._id,{diditProviderPendingRevision:undefined});
        await queueRmv2Sync(ctx,rental._id);
        await resumeReusedVerificationConfirmation(ctx,{...rental,diditProviderPendingRevision:undefined});
      }
    }
    await queueRmv2Sync(ctx,booking._id);
    await ctx.db.patch(shadowId,{needsReconciliation:false,reconciledAt:Date.now()});
    const reconciled=await ctx.db.get(booking._id);
    if(reconciled?.accountId && reconciled.idVerificationSource==="didit" && reconciled.idVerifyStatus==="verified" &&
      typeof reconciled.idVerifiedAt==="number" && Number.isSafeInteger(reconciled.idVerifiedAt) && reconciled.idVerifiedAt>0){
      let archived=false;
      try{await assertVerificationArchive(ctx,reconciled);archived=true;}catch{}
      if(archived && await saveAccountDiditVerificationWithArchive(ctx,reconciled,reconciled.idVerifiedAt,reconciled.documentExpiresAt,reconciled.verificationChecks,reconciled.renterPersonKey,{suppressResume:true})){
        const account=await ctx.db.get(reconciled.accountId);
        if(account?.rentalVerification?.sourceBookingId)
          await ctx.scheduler.runAfter(0,(internal as any).verificationArchive.resumeReuses,{accountId:account._id,sourceBookingId:account.rentalVerification.sourceBookingId,cursor:null});
      }
    }
    if(SOURCE_LEVEL_FENCE_READY)await queueShadowProjection(ctx,shadowId,eventRevision);
    return true;
  },
});

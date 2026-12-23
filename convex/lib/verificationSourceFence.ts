import { reuseSourceSessionMatches } from "./verificationSourceIdentity";
import { LATER_HANDOVER_REVERIFICATION_READY, ROTATED_SOURCE_AUTH_READY } from "../../shared/laterHandoverRollout";
import { verificationCoversPickups, verificationValidUntil } from "../../shared/verificationPickupValidity";
import { diditProviderStatusAllowsApproval } from "../../shared/renterRentalActionGate";
import { verificationDocumentMetadataMatches } from "./verificationDocumentCopy";
import { rentalOwnedByAccount } from "./rentalAccount";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";

export async function promotedChainContains(ctx:any,source:any,record:any):Promise<boolean>{
  let claimId=source.diditLaterHandoverSourceId,expectedSession=source.diditSessionId;
  const visited=new Set<string>();
  for(let depth=0;claimId && depth<20;depth++){
    if(visited.has(String(claimId)))return false;
    visited.add(String(claimId));
    const claim=await ctx.db.get(claimId),previous=claim?.originalSource;
    if(!claim || claim.state!=="promoted" || claim.bookingId!==source._id || claim.accountId!==source.accountId || claim.sessionId!==expectedSession || !previous || previous.bookingId!==source._id)return false;
    if(previous.sessionId===record.sessionId)return previous.archiveId===record.archiveId && previous.verifiedAt===record.verifiedAt;
    const predecessors=await ctx.db.query("didit_later_handover_claims").withIndex("by_session",(q:any)=>q.eq("sessionId",previous.sessionId)).take(2);
    const previousArchive=await ctx.db.get(previous.archiveId);
    if(predecessors.length!==1 || predecessors[0].decisionAt!==previous.verifiedAt || predecessors[0].archiveId!==previous.archiveId || !previousArchive || previousArchive.status==="deleted" || previousArchive.bookingId!==source._id || previousArchive.accountId!==source.accountId || previousArchive.sessionId!==previous.sessionId || previousArchive.retentionApprovedAt!==previous.verifiedAt)return false;
    claimId=predecessors[0]._id;expectedSession=previous.sessionId;
  }
  return false;
}

export async function resolveRotatedVerificationSource(ctx:any,booking:any,source:any,options?:{identityHistory?:boolean}):Promise<any|null>{
  if(SOURCE_LEVEL_FENCE_READY && source?.verificationReuseRevocation)return null;
  const history=options?.identityHistory===true;
  if(!history && (!diditProviderStatusAllowsApproval(booking?.diditProviderStatus) || !diditProviderStatusAllowsApproval(source?.diditProviderStatus)))return null;
  const bookingApproved=booking?.idVerifyStatus==="verified" || history && booking?.idVerifyStatus==="requires_input" && booking.verificationNote==="Your verification expired. Complete a new check before handover.";
  const sourceApproved=source?.idVerifyStatus==="verified" || history && source?.idVerifyStatus==="requires_input" && source.verificationNote==="Your verification expired. Complete a new check before handover.";
  if(!LATER_HANDOVER_REVERIFICATION_READY || !ROTATED_SOURCE_AUTH_READY || !booking || !source || booking.diditProviderPendingRevision!=null || booking.verificationFreshRequired || !bookingApproved || booking.idVerificationSource!=="reused_didit" || booking.verificationProvider!=="didit" || !["identity","selfie","address"].every(key=>booking.verificationChecks?.[key]==="approved") || booking.verificationReusedFrom!==source._id || booking.accountId!==source.accountId || !booking.accountId || typeof booking.verificationReusedSourceSessionId!=="string" || booking.verificationReusedSourceSessionId===source.diditSessionId || !source.diditLaterHandoverSourceId || source.diditProviderPendingRevision!=null || source.verificationProvider!=="didit" || source.idVerificationSource!=="didit" || source.verificationReuseBlockedSessionId===booking.verificationReusedSourceSessionId || !sourceApproved || !history && (!verificationCoversPickups(booking) || (verificationValidUntil(booking)??0)<=Date.now()))return null;
  const records=await ctx.db.query("verification_source_sessions").withIndex("by_session",(q:any)=>q.eq("sessionId",booking.verificationReusedSourceSessionId)).take(2);
  if(records.length!==1)return null;
  const record=records[0],archive=await ctx.db.get(record.archiveId),account=await ctx.db.get(booking.accountId),observation=record.providerObservation;
  if(!account || !await rentalOwnedByAccount(ctx,booking,account) || !await rentalOwnedByAccount(ctx,source,account))return null;
  if(!account || !history && account.blockedAt!=null || record.bookingId!==source._id || record.accountId!==booking.accountId || record.verifiedAt!==booking.idVerifiedAt || record.needsReconciliation!==false || !Number.isSafeInteger(record.eventRevision) || record.eventRevision<0 || observation?.eventRevision!==record.eventRevision || observation.status!=="Approved" || observation.decisionAt!==record.verifiedAt || !["identity","selfie","address"].every(key=>observation.checks?.[key]==="approved") || !await promotedChainContains(ctx,source,record) || !archive || archive.status!=="complete" || archive.bookingId!==source._id || archive.accountId!==record.accountId || archive.sessionId!==record.sessionId || archive.retentionApprovedAt!==record.verifiedAt || archive.readProofVersion!==2 || !Number.isFinite(archive.readVerifiedAt) || archive.readVerifiedAt>Date.now() || archive.readVerifiedAt<=Date.now()-86400000 || (archive.readProofFailures??0)!==0 || archive.supplementalAssetsPending===true || !(archive.supplementalStatus==="complete" || archive.supplementalCheckVersion===2))return null;
  if(!(history?["pending_verification","confirmed","active","returned","cancelled"]:["pending_verification","confirmed","active"]).includes(booking.status))return null;
  const links=await ctx.db.query("verification_archive_links").withIndex("by_source_booking",(q:any)=>q.eq("sourceBookingId",source._id).eq("bookingId",booking._id)).take(101);
  if(links.length>100 || !links.some((link:any)=>link.sourceSessionId===record.sessionId))return null;
  const documents=await ctx.db.query("verification_documents").withIndex("by_archive",(q:any)=>q.eq("archiveId",archive._id)).take(31);
  if(documents.length>30 || !documents.some((document:any)=>document.kind.startsWith("identity-")) || !documents.some((document:any)=>document.kind.startsWith("address-")))return null;
  for(const document of documents)if(!await verificationDocumentMetadataMatches(ctx,archive,document))return null;
  return {record,archive,source:{...source,diditSessionId:record.sessionId,idVerifiedAt:record.verifiedAt,diditShadowSourceId:undefined,diditLaterHandoverSourceId:undefined}};
}

async function ledgerSourceReady(ctx:any,source:any):Promise<boolean>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !source?.diditSessionId)return true;
  const records=await ctx.db.query("verification_source_sessions").withIndex("by_session",(q:any)=>q.eq("sessionId",source.diditSessionId)).take(2);
  if(records.length===0)return true;
  if(records.length!==1)return false;
  const record=records[0],revision=record.eventRevision??0,observation=record.providerObservation;
  return record.bookingId===source._id && record.accountId===source.accountId && record.verifiedAt===source.idVerifiedAt && record.needsReconciliation!==true &&
    (revision===0 || Number.isSafeInteger(revision) && revision>0 && record.needsReconciliation===false && observation?.eventRevision===revision && observation.status==="Approved" && observation.decisionAt===record.verifiedAt && ["identity","selfie","address"].every(key=>observation.checks?.[key]==="approved"));
}

export async function verificationSourceReady(ctx:any,booking:any):Promise<boolean>{
  if(!booking||booking.diditProviderPendingRevision!=null||!diditProviderStatusAllowsApproval(booking.diditProviderStatus))return false;
  if(!booking.verificationReusedFrom){
    if(SOURCE_LEVEL_FENCE_READY && booking.accountAccessRequired===true){const account=booking.accountId&&await ctx.db.get(booking.accountId);if(!account || !await rentalOwnedByAccount(ctx,booking,account))return false;}
    return booking.idVerificationSource!=="reused_didit" && await ledgerSourceReady(ctx,booking);
  }
  if(booking.idVerificationSource!=="reused_didit"||booking.verificationProvider!=="didit"||booking.verificationFreshRequired)return false;
  if(booking.verificationReusedFrom===booking._id)return false;
  const source=await ctx.db.get(booking.verificationReusedFrom);
  if(source && !diditProviderStatusAllowsApproval(source.diditProviderStatus))return false;
  // An admitted source revocation stays authoritative until its dependent
  // rentals have been reconciled, even if the provider approves again.
  if(source?.verificationReuseRevocation)return false;
  if(source && !reuseSourceSessionMatches(booking,source))return !!await resolveRotatedVerificationSource(ctx,booking,source);
  if(SOURCE_LEVEL_FENCE_READY){const account=booking.accountId&&await ctx.db.get(booking.accountId);if(!account || !await rentalOwnedByAccount(ctx,booking,account) || !await rentalOwnedByAccount(ctx,source,account))return false;}
  return !!source&&source.diditProviderPendingRevision==null&&source.accountId!=null&&source.accountId===booking.accountId&&
    source.verificationProvider==="didit"&&source.idVerificationSource==="didit"&&source.idVerifyStatus==="verified"&&
    typeof source.diditSessionId==="string"&&source.diditSessionId.length>0&&source.verificationReuseBlockedSessionId!==source.diditSessionId&&
    reuseSourceSessionMatches(booking,source)&&
    Number.isSafeInteger(source.idVerifiedAt)&&source.idVerifiedAt>0&&source.idVerifiedAt<=Date.now()&&source.idVerifiedAt===booking.idVerifiedAt&&
    ["identity","selfie","address"].every(key=>source.verificationChecks?.[key]==="approved") && await ledgerSourceReady(ctx,source);
}

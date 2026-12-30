import { query, mutation, internalQuery, internalMutation, type QueryCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { accountForRental, rentalOwnedByAccount } from "./lib/rentalAccount";
import { PROPOSED_DATE_REVERIFICATION_READY, verificationCoversPickups, verificationProposalStillValid } from "../shared/verificationPickupValidity";
import { bookingVerificationProvenance, isPaidPendingVerificationBooking, renterRentalActionReady } from "../shared/renterRentalActionGate";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { reuseSourceSessionMatches } from "./lib/verificationSourceIdentity";
import { LATER_HANDOVER_REVERIFICATION_READY } from "../shared/laterHandoverRollout";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { linkVerificationCopies } from "./lib/verificationOwnership";
import { queueOwnerNotification } from "./lib/adminPush";
import { deletePrivateFile } from "./lib/privateStorage";
import { verificationReadSnapshot, VERIFICATION_PROOF_BACKLOG_AGE_MS } from "./lib/verificationReadProof";
import { saveAccountDiditVerification, VERIFICATION_REUSE_DAYS } from "./lib/verificationReuse";
import { guestVerificationReuseEnabled } from "./lib/diditRollout";
import { retainVerificationArchiveLink, verificationRetentionSessionMatches } from "./lib/verificationArchiveLink";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { retentionCaseClosedAt, retentionRentalClosedAt, retentionReviewSnapshot, retentionReviewStatus } from "./verificationRetentionReview";
import { resolveRotatedVerificationSource, verificationSourceReady } from "./lib/verificationSourceFence";
import { verificationDocumentMetadataMatches } from "./lib/verificationDocumentCopy";
import { diditProposedDateBinding } from "./lib/diditProposedDateBinding";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { noHandoverClosureBlocksRentalTransition } from "./lib/noHandoverClosureFence";
import { DIDIT_INBOX_MAX_CHUNKS, DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION, validDiditInboxChunks } from "./lib/diditInboxLimits";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

async function verificationAdminRead(ctx: QueryCtx, token: string): Promise<boolean> {
  if (process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "verification:read");
    return true;
  }
  return checkAdminToken(token);
}
async function verificationAdminMutation(ctx: MutationCtx, token: string, scope: "verification:read" | "verification:write", fn: string): Promise<void> {
  if (process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, scope);
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn });
    return;
  }
  await assertAdmin(ctx, token, fn);
}

const DOCUMENT_RETENTION_MS = 90 * 86400000;
const CAPTURE_LEASE_MS = 5 * 60000;
const READ_PROOF_MAX_AGE_MS=24*3600000;
const READ_PROOF_INTERVAL_MS=12*3600000;
function hasReadProof(archive:any){return archive.supplementalAssetsPending!==true&&(archive.supplementalStatus==="complete"||archive.supplementalCheckVersion===2)&&archive.readProofVersion===2&&Number.isFinite(archive.readVerifiedAt)&&archive.readVerifiedAt<=Date.now()&&(archive.readProofFailures??0)===0;}
function hasFreshReadProof(archive:any){return hasReadProof(archive)&&archive.readVerifiedAt>Date.now()-READ_PROOF_MAX_AGE_MS;}
async function retryHistoricalApproval(ctx:MutationCtx,archive:any){
  if(!LATER_HANDOVER_REVERIFICATION_READY || typeof archive?.sessionId!=="string")return;
  const records=await ctx.db.query("verification_source_sessions").withIndex("by_session",q=>q.eq("sessionId",archive.sessionId)).take(2);
  if(records.length!==1)return;
  const record=records[0];
  if(record.archiveId!==archive._id || record.bookingId!==archive.bookingId || record.accountId!==archive.accountId || record.needsReconciliation!==true || !record.eventRevision || record.providerObservation?.eventRevision!==record.eventRevision || record.providerObservation.status!=="Approved")return;
  await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.restoreHistoricalSource,{ledgerId:record._id,eventRevision:record.eventRevision});
}
async function flagArchiveFailure(ctx:any,archive:any){
 const booking=await ctx.db.get(archive.bookingId),account=await accountForRental(ctx,booking);
 await queueOwnerNotification(ctx,{eventKey:`verification-archive-failed:${archive._id}:${archive.generation??0}`,kind:"verification_archive",...(account?{accountId:account._id}:{}),bookingId:archive.bookingId,
  title:"Verification documents need attention",body:"Document copying could not finish after repeated attempts. Open this rental and retry its account document archive. Handover remains blocked."});
}
async function flagSupplementalFailure(ctx:any,archive:any){
 const booking=await ctx.db.get(archive.bookingId),account=await accountForRental(ctx,booking);
 await queueOwnerNotification(ctx,{eventKey:`verification-images-failed:${archive._id}:${archive.supplementalGeneration??0}`,kind:"verification_archive",...(account?{accountId:account._id}:{}),bookingId:archive.bookingId,title:"Verification images need attention",body:"Some additional provider images could not be saved. Review this rental's documents."});
}
function validReviewStartedAt(archive: any): number | null {
  const at = archive.retentionReviewStartedAt;
  return Number.isFinite(at) && at > 0 && at <= Date.now() ? at : null;
}

/** One retention decision shared by the admin screen and byte deletion. */
export async function archiveRetention(ctx: any, archive: any, includeReviewDetails = false) {
  if (archive.status === "deleted") return { status: "deleted" as const, expiresAt: null, activeRentals: 0, openCases: 0, viewable: false, permanent: false };
  if (archive.laterHandoverClaimId) {
    const claim=await ctx.db.get(archive.laterHandoverClaimId);
    if (!claim || archive.source!=="didit" || archive.shadowId || claim.bookingId!==archive.bookingId || claim.accountId!==archive.accountId || claim.sessionId!==archive.sessionId || claim.contactEmail!==archive.email ||
        claim.attemptId!==archive.laterHandoverAttemptId || !Number.isSafeInteger(archive.laterHandoverApprovedAt) || archive.laterHandoverApprovedAt<=0 || archive.laterHandoverApprovedAt>Date.now())
      return {status:"unknown-closure" as const,expiresAt:null,activeRentals:0,openCases:0,viewable:false,permanent:false,needsReview:true,reviewWindowEligible:false,reviewStartedAt:validReviewStartedAt(archive),reviewReason:"Verification archive binding needs review"};
  }
  const bookingForRetention = await ctx.db.get(archive.bookingId);
  const approvedAt = archive.laterHandoverClaimId ? archive.laterHandoverApprovedAt : bookingForRetention?.diditSessionId === archive.sessionId ? bookingForRetention?.idVerifiedAt : null;
  const approvalExpiry = Math.max(...[approvedAt,archive.retentionApprovedAt].map(at=>Number.isSafeInteger(at) && at > 0 && at <= Date.now() ? at + VERIFICATION_REUSE_DAYS * 86400000 : 0));
  const retentionAccountId = archive.accountId ?? bookingForRetention?.accountId;
  const retentionAccount = retentionAccountId ? await ctx.db.get(retentionAccountId) : null;
  const identitySafetyHistory = retentionAccount?.identitySafetyRetentionAt != null ||
    (retentionAccount?.restrictionClass === "identity_safety_blacklist" &&
      (retentionAccount?.blockedAt != null || retentionAccount?.lastRestrictedAt != null));
  if (identitySafetyHistory) return {
    status: "identity-safety" as const,
    expiresAt: null,
    activeRentals: 0,
    openCases: 0,
    viewable: true,
    permanent: true,
    retentionReason: "Identity-safety review",
  };
  const reconciled = await retentionReviewSnapshot(ctx, archive);
  if (reconciled) {
    const base = { expiresAt: null as number | null, activeRentals: reconciled.activeRentals, openCases: reconciled.openCases, viewable: true, permanent: false };
    if (reconciled.activeRentals) return { ...base, status: "active-rental" as const };
    if (reconciled.openCases) return { ...base, status: "insurance-case" as const };
    if (reconciled.unknownRentalStatuses || reconciled.unknownCaseStatuses || !reconciled.linkedRentals) return { ...base, status: "unknown-closure" as const, viewable: false, needsReview: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "History needs review" };
    if (reconciled.missingRentalClosure) return { ...base, status: "unknown-closure" as const, needsReview: true, missingRentalClosure: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "Rental closure date is missing · reconcile before deletion" };
    const knownExpiries = [reconciled.latestRentalClosureAt, reconciled.latestCaseClosureAt].filter((at): at is number => Number.isFinite(at)).map(at => at + DOCUMENT_RETENTION_MS);
    const knownExpiry = knownExpiries.length ? Math.max(...knownExpiries) : null;
    if (reconciled.closureNeedsReview) {
      return { ...base, status: "unknown-closure" as const, needsReview: true, invalidCaseClosure: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "Case closure date needs review", ...(includeReviewDetails && reconciled.reviewDetails ? { reviewDetails: reconciled.reviewDetails } : {}) };
    }
    if (knownExpiry === null) return { ...base, status: "unknown-closure" as const, viewable: false, needsReview: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "Closure date missing" };
    const expiresAt = Math.max(knownExpiry, approvalExpiry);
    return { ...base, status: "expires" as const, expiresAt, viewable: expiresAt > Date.now() };
  }
  const booking = await ctx.db.get(archive.bookingId);
  const review = { status: "unknown-closure" as const, expiresAt: null, activeRentals: 0, openCases: 0, viewable: false, permanent: false, needsReview: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "Rental history needs review" };
  const current = archive.source === "drone" ? [] : await ctx.db.query("bookings").withIndex("by_verification_reused", (q: any) => q.eq("verificationReusedFrom", archive.bookingId)).take(31);
  const links = archive.source === "drone" ? [] : await ctx.db.query("verification_archive_links").withIndex("by_source_booking", (q: any) => q.eq("sourceBookingId", archive.bookingId)).take(31);
  if (current.length > 30 || links.length > 30) return { ...review, reviewReason: "More than 30 linked rentals · run a full history scan" };
  const relevantLinks = links.filter((link:any)=>verificationRetentionSessionMatches(archive,link.sourceSessionId));
  const linked = await Promise.all(relevantLinks.map((link:any)=>ctx.db.get(link.bookingId)));
  const reused = [...new Map([...current.filter((item:any)=>verificationRetentionSessionMatches(archive,item.verificationReusedSourceSessionId)),...linked].filter(Boolean).map((item:any)=>[String(item._id),item])).values()];
  const rentals = [booking, ...reused].filter(Boolean);
  const activeRentals = rentals.filter((b: any) => !["returned", "cancelled"].includes(b.status)).length;
  const base = { expiresAt: null as number | null, activeRentals, openCases: 0, viewable: true, permanent: false };
  if (activeRentals) return { ...base, status: "active-rental" as const };
  const rentalClosureDates = await Promise.all(rentals.map((rental: any) => retentionRentalClosedAt(ctx, rental)));
  const rentalClosureMissing = rentalClosureDates.some(closedAt => !Number.isFinite(closedAt) || closedAt! <= 0 || closedAt! > Date.now());
  let closureNeedsReview = rentalClosureMissing;
  let openCases = 0;
  let caseChronologyNeedsReview = false;
  let reviewDetails: { kind: "case-chronology"; bookingId: any; caseId: any; openedAt: number | null; closedAt: number | null } | undefined;
  const caseRetentionExpiries: number[] = [];
  for (const id of [archive.bookingId, ...reused.map((b: any) => b._id)]) {
    const cases = await ctx.db.query("rental_damage_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", id)).take(101);
    if (cases.length > 100) return { ...review, reviewReason: "More than 100 cases · run a full history scan" };
    for (const rentalCase of cases) {
      if (rentalCase.status === "open") openCases++;
      else if (rentalCase.status !== "closed") return { ...review, reviewReason: "A case status cannot be read safely" };
      else {
        const accountId = archive.accountId ?? booking?.accountId;
        const caseClosedAt = await retentionCaseClosedAt(ctx, rentalCase, accountId);
        if (caseClosedAt === undefined) {
        closureNeedsReview = true;
        caseChronologyNeedsReview = true;
        reviewDetails ??= { kind: "case-chronology", bookingId: id, caseId: rentalCase._id, openedAt: Number.isFinite(rentalCase.openedAt) ? rentalCase.openedAt : null, closedAt: Number.isFinite(rentalCase.closedAt) ? rentalCase.closedAt : null };
        } else caseRetentionExpiries.push(caseClosedAt + DOCUMENT_RETENTION_MS);
      }
    }
  }
  if (openCases) return { ...base, openCases, status: "insurance-case" as const };
  if (!booking) return { ...review, reviewReason: "Source rental is missing · link the exact same-account rental" };
  if (linked.some((b:any)=>!b)) return { ...review, reviewReason: "A linked rental is missing · repair its exact same-account link" };
  if (rentalClosureMissing)
    return { ...review, viewable: true, missingRentalClosure: true, reviewReason: "Rental closure date is missing · reconcile before deletion" };
  // Legacy per-archive manual holds are deliberately ignored. Raw verification
  // copies follow the rental/case schedule; only an active rental or linked open
  // case can pause deletion. Restriction and stale hold metadata never do.
  if (closureNeedsReview) {
    return { ...base, status: "unknown-closure" as const, needsReview: true, invalidCaseClosure: true, reviewWindowEligible: false, reviewStartedAt: validReviewStartedAt(archive), reviewReason: "Case closure date needs review",
      ...(includeReviewDetails && caseChronologyNeedsReview && reviewDetails ? { reviewDetails } : {}) };
  }
  const expiresAt = Math.max(approvalExpiry, ...rentalClosureDates.map(closedAt => closedAt! + DOCUMENT_RETENTION_MS), ...caseRetentionExpiries);
  return { ...base, status: "expires" as const, expiresAt, viewable: expiresAt > Date.now() };
}

export async function queueVerificationArchive(ctx: any, booking: any,refresh=false) {
  if (!booking.diditSessionId) return;
  const account = await accountForRental(ctx, booking);
  if (account) await linkVerificationCopies(ctx, booking._id, account._id);
  const existing = await ctx.db.query("verification_archives").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).collect();
  const previous = existing.find((a: any) => a.sessionId === booking.diditSessionId);
  if (previous) {
    if (previous.status === "deleted" || !(await archiveRetention(ctx,previous)).viewable) return;
    if(!refresh)return;
    // A new provider event invalidates an older in-flight report. Its worker
    // must not save stale bytes or declare the newer revision complete.
    const wasComplete=previous.status==="complete";
    await ctx.db.patch(previous._id, { status: "pending", attempts: 0, dueAt: Date.now(),
      generation:(previous.generation??0)+1,leaseUntil:undefined,error:undefined });
    if(wasComplete)await syncArchiveRentals(ctx,previous);
    await ctx.scheduler.runAfter(0, internal.verificationArchiveWorker.capture, { archiveId: previous._id });
    return;
  }
  const archiveId = await ctx.db.insert("verification_archives", { bookingId: booking._id, accountId: account?._id, sessionId: booking.diditSessionId, source:"didit", email: booking.guestEmail ?? account?.email ?? "", status: "pending", attempts: 0, dueAt: Date.now(), createdAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.verificationArchiveWorker.capture, { archiveId });
}
/** Private metadata checks subscribe to the real storage objects; no file URLs
 * or document bytes are exposed by these reactive readiness queries. */
async function archiveOwnerMatches(ctx: any, archive: any) {
  const booking = await ctx.db.get(archive.bookingId);
  // Preserve private insurance access for archives with an unknown closure.
  if (!booking) return true;
  const accountId = booking.accountId ?? (await accountForRental(ctx, booking))?._id;
  return archive.accountId === accountId;
}
export async function documentCopyAvailable(ctx: any, archive: any, document: any, ownerMatches?: boolean) {
  if (!(ownerMatches ?? await archiveOwnerMatches(ctx, archive))) return false;
  return verificationDocumentMetadataMatches(ctx,archive,document);
}
async function archiveCopies(ctx: any, archive: any, adminView=false) {
  const query = ctx.db.query("verification_documents").withIndex("by_archive", (q: any) => q.eq("archiveId", archive._id));
  const documents = adminView ? await query.collect() : await query.take(31);
  if(!adminView && documents.length>30)return {copies:[],ready:false};
  const ownerMatches = await archiveOwnerMatches(ctx, archive);
  const copies = await Promise.all(documents.map(async (document: any) => ({ document, available: await documentCopyAvailable(ctx, archive, document, ownerMatches) })));
  const required = archive.source === "drone"
    ? documents.some((d: any) => d.kind === "drone-operator-licence")
    : documents.some((d: any) => d.kind.startsWith("identity-")) && documents.some((d: any) => d.kind.startsWith("address-"));
  return { copies, ready: documents.length<=30 && required && copies.every(copy => copy.available) };
}
function requiredReadDocuments(copies:any){
  const documents=copies.copies.map((copy:any)=>copy.document)
    .sort((left:any,right:any)=>left.kind.localeCompare(right.kind)||String(left._id).localeCompare(String(right._id)));
  if(documents.length>30||!documents.some((document:any)=>document.kind.startsWith("identity-"))||!documents.some((document:any)=>document.kind.startsWith("address-")))return null;
  return documents.map((document:any)=>({storageId:document.storageId,sha256:document.sha256,size:document.size,contentType:document.contentType}));
}
export async function assertVerificationArchive(ctx: any, booking: any) {
  if (booking?.diditProviderPendingRevision != null) throw Error("Verification status is being checked. Handover is paused until the provider result is confirmed.");
  if (booking.verificationReusedFrom && (booking.idVerificationSource !== "reused_didit" || booking.verificationReusedFrom === booking._id))
    throw Error("Verification source is inconsistent. Complete a new verification before handover.");
  let source = booking.verificationReusedFrom ? await ctx.db.get(booking.verificationReusedFrom) : booking;
  let rotatedArchiveId:any;
  if(booking.verificationReusedFrom&&!reuseSourceSessionMatches(booking,source)){
    const rotated=await resolveRotatedVerificationSource(ctx,booking,source);
    if(!rotated)throw Error("Verification source changed. Handover is paused until the provider result is confirmed.");
    source=rotated.source;rotatedArchiveId=rotated.archive._id;
  }
  if((SOURCE_LEVEL_FENCE_READY && booking.verificationReusedFrom || source?.diditShadowSourceId)&&!await verificationSourceReady(ctx,booking))throw Error("Verification source changed. Handover is paused until the provider result is confirmed.");
  if (source?.diditProviderPendingRevision!=null) throw Error("Verification status is being checked. Handover is paused until the provider result is confirmed.");
  if (!source?.diditSessionId) {
    if (source && !booking.verificationReusedFrom && source.verificationProvider !== "didit" && !["didit", "reused_didit"].includes(source.idVerificationSource)) return;
    throw Error("Verification document copies must be fully archived and within their retention period before handover. Check account documents or complete a new verification.");
  }
  const archives = await ctx.db.query("verification_archives").withIndex("by_booking", (q: any) => q.eq("bookingId", source._id)).collect();
  // A completed copy can already be outside retention while the deletion job
  // is still pending. Do not reuse it and thereby revive expired documents.
  for (const archive of archives) {
    const retention=await archiveRetention(ctx,archive);
    if ((!rotatedArchiveId || archive._id===rotatedArchiveId) && archive.sessionId === source.diditSessionId && archive.status === "complete" && hasFreshReadProof(archive) &&
        retention.viewable && (await archiveCopies(ctx, archive)).ready) return Math.min(archive.readVerifiedAt!+READ_PROOF_MAX_AGE_MS,retention.expiresAt??Number.MAX_SAFE_INTEGER);
  }
  throw Error("Verification document copies must be fully archived and within their retention period before handover. Check account documents or complete a new verification.");
}
export async function verificationArchiveHasIntegrity(ctx:any,booking:any){
  if(!booking?.diditSessionId||booking.diditProviderPendingRevision!=null)return false;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).collect();
  for(const archive of archives){
    if(archive.sessionId!==booking.diditSessionId||archive.status!=="complete"||!hasReadProof(archive))continue;
    if(!(await archiveRetention(ctx,archive)).viewable)continue;
    if((await archiveCopies(ctx,archive)).ready)return true;
  }
  return false;
}
export async function laterHandoverArchiveEvidence(ctx:any,claim:any,promoted=false){
  if(!claim?.archiveId || !claim.sessionId || !claim.attemptId || claim.needsReconciliation!==(promoted?true:false) ||
      claim.mappedStatus!=="verified" || claim.providerStatus!=="Approved" ||
      claim.archiveEventRevision!==(claim.providerEventRevision??0)) return null;
  const archive=await ctx.db.get(claim.archiveId);
  if(!archive || archive.bookingId!==claim.bookingId || archive.accountId!==claim.accountId || archive.sessionId!==claim.sessionId ||
      archive.email!==claim.contactEmail || archive.laterHandoverClaimId!==claim._id || archive.laterHandoverAttemptId!==claim.attemptId ||
      archive.laterHandoverApprovedAt!==claim.decisionAt || archive.shadowId || archive.source!=="didit" || archive.status!=="complete" ||
      !hasFreshReadProof(archive) || !(await archiveRetention(ctx,archive)).viewable || !(await archiveCopies(ctx,archive)).ready) return null;
  return {archiveId:archive._id,generation:archive.generation??0,proofGeneration:archive.readProofGeneration??0,
    readVerifiedAt:archive.readVerifiedAt,eventRevision:claim.providerEventRevision??0};
}
export async function shadowArchiveEvidence(ctx:any,shadow:any){
  if(!PROPOSED_DATE_REVERIFICATION_READY||!shadow||shadow.state!=="open"||!shadow.sessionId||!shadow.attemptId||
      shadow.needsReconciliation!==false||shadow.mappedStatus!=="verified"||shadow.providerStatus!=="Approved"||
      !Number.isSafeInteger(shadow.decisionAt)||shadow.decisionAt<=0||shadow.decisionAt>Date.now()||shadow.decisionAt+90*86400000<=Date.now()||
      !["identity","selfie","address"].every(key=>shadow.checks?.[key]==="approved"))return null;
  const booking=await ctx.db.get(shadow.bookingId),account=await ctx.db.get(shadow.accountId);
  if(!booking||!account||account.blockedAt!=null||account.activeDiditShadow!==shadow._id||!await rentalOwnedByAccount(ctx,booking,account)||
      booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision||!renterRentalActionReady(booking)||booking.guestEmail!==shadow.contactEmail||
      booking.verificationRenewalProposal?.start!==shadow.proposalStart||!verificationProposalStillValid(booking)||
      booking.verificationRenewalProposal.snapshot!==shadow.snapshot||!await verificationSourceReady(ctx,booking)||
      !shadow.candidateBinding||shadow.candidateBinding!==await diditProposedDateBinding(ctx,booking,shadow.proposalStart))return null;
  const firstStart=Math.min(...booking.lineItems.map((line:any)=>line.start));
  const proposedLines=booking.lineItems.map((line:any)=>({...line,start:line.start+shadow.proposalStart-firstStart}));
  if(!verificationCoversPickups({...booking,lineItems:proposedLines,idVerifiedAt:shadow.decisionAt}))return null;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",(q:any)=>q.eq("bookingId",shadow.bookingId)).take(101);
  if(archives.length>100)return null;
  const matching=archives.filter((archive:any)=>archive.sessionId===shadow.sessionId);
  if(matching.length!==1)return null;
  const archive=matching[0];
  if(archive.shadowId!==shadow._id||archive.shadowAttemptId!==shadow.attemptId||archive.accountId!==shadow.accountId||
      archive.source!=="didit"||archive.status!=="complete"||!hasFreshReadProof(archive)||
      !(await archiveRetention(ctx,archive)).viewable||!(await archiveCopies(ctx,archive)).ready)return null;
  return {archiveId:archive._id,generation:archive.generation??0,proofGeneration:archive.readProofGeneration??0,
    readVerifiedAt:archive.readVerifiedAt,eventRevision:shadow.providerEventRevision??0,sessionId:shadow.sessionId,attemptId:shadow.attemptId,
    snapshot:shadow.snapshot,candidateBinding:shadow.candidateBinding};
}
export const shadowEvidenceCandidate=internalQuery({args:{shadowId:v.id("didit_shadow_verifications")},handler:async(ctx,{shadowId})=>shadowArchiveEvidence(ctx,await ctx.db.get(shadowId))});
export async function saveAccountDiditVerificationWithArchive(ctx:any,booking:any,verifiedAt:number,documentExpiresAt:number|undefined,checks:any,personKey:string|undefined,options?:{suppressResume?:boolean}){
  const saved=await saveAccountDiditVerification(ctx,booking,verifiedAt,documentExpiresAt,checks,personKey,{assertArchive:assertVerificationArchive,hasIntegrity:verificationArchiveHasIntegrity});
  const account=booking.accountId?await ctx.db.get(booking.accountId):null;
  const completedSessionId=typeof booking.diditSessionId==="string"&&booking.diditSessionId.length>0?booking.diditSessionId:null;
  // Only release the exact provider session after its archive has passed the read check.
  // In particular, a pending claim with no session ID must survive a stale approval replay.
  if(saved && completedSessionId && !booking.diditReviewClaim?.outcomeUnknown && account?.activeDiditVerification?.bookingId===booking._id && account.activeDiditVerification.sessionId===completedSessionId) {
    try { await assertVerificationArchive(ctx,booking); } catch { return saved; }
    await ctx.db.patch(account._id,{activeDiditVerification:undefined});
    if(!options?.suppressResume && account.rentalVerification?.sourceBookingId)
      await ctx.scheduler.runAfter(0,internal.verificationArchive.resumeReuses,{accountId:account._id,sourceBookingId:account.rentalVerification.sourceBookingId,cursor:null});
  }
  return saved;
}
export const reuseReadCandidate=internalQuery({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);if(!booking?.diditSessionId)return null;
  const archives=await ctx.db.query("verification_archives").withIndex("by_booking",query=>query.eq("bookingId",bookingId)).collect();
  for(const archive of archives){
    if(archive.sessionId!==booking.diditSessionId||archive.status!=="complete"||!(await archiveRetention(ctx,archive)).viewable)continue;
    const copies=await archiveCopies(ctx,archive);if(!copies.ready)continue;
    const documents=requiredReadDocuments(copies);
    if(documents)return {archiveId:archive._id,generation:archive.generation??0,readVerifiedAt:archive.readVerifiedAt??null,proofGeneration:archive.readProofGeneration??null,activeProofGeneration:archive.readProofActiveGeneration??null,documents};
  }
  return null;
}});
export const readProofCandidate=internalQuery({args:{archiveId:v.id("verification_archives"),proofGeneration:v.number()},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.status!=="complete"||archive.readProofGeneration!==args.proofGeneration||archive.readProofActiveGeneration!==args.proofGeneration||(archive.readProofDueAt??0)<=Date.now()||!(await archiveRetention(ctx,archive)).viewable)return null;
  const copies=await archiveCopies(ctx,archive);if(!copies.ready)return null;
  const documents=requiredReadDocuments(copies);if(!documents)return null;
  return {archiveId:archive._id,generation:archive.generation??0,documents};
}});
function canWakePaidConfirmation(booking: any) {
  return isPaidPendingVerificationBooking(booking) &&
    bookingVerificationProvenance(booking) === "didit" &&
    !noHandoverClosureBlocksRentalTransition(booking) && !hasBlockingRentalOperation(booking);
}

async function syncArchiveRentals(ctx:any,archive:any){
  if (archive.laterHandoverClaimId) {
    if(!LATER_HANDOVER_REVERIFICATION_READY)return;
    const claim=await ctx.db.get(archive.laterHandoverClaimId),source=await ctx.db.get(archive.bookingId);
    if(!claim || claim.state!=="promoted" || claim.bookingId!==archive.bookingId || claim.accountId!==archive.accountId || claim.sessionId!==archive.sessionId || claim.attemptId!==archive.laterHandoverAttemptId || source?.accountId!==claim.accountId || source.diditLaterHandoverSourceId!==claim._id || source.diditSessionId!==claim.sessionId)return;
  }
  const current=await ctx.db.get(archive._id);
  if(!current)return;
  const revision=(current.rmv2ReadinessRevision??0)+1;
  await ctx.db.patch(archive._id,{rmv2ReadinessRevision:revision});
  const booking=await ctx.db.get(archive.bookingId);
  if(current.source!=="drone"&&current.status==="complete"&&hasFreshReadProof(current)&&booking&&
      (booking.accountId??null)===(current.accountId??null)&&booking.diditSessionId===current.sessionId&&
      canWakePaidConfirmation(booking)){
    // A provider approval can arrive before private document copying finishes.
    // The first confirmation attempt then correctly stays pending; wake it again
    // when the archive has passed its full-set byte/readability proof.
    await ctx.scheduler.runAfter(0,internal.checkout.confirmAfterVerification,{bookingId:booking._id});
  }
  if(booking&&["confirmed","active"].includes(booking.status))await queueRmv2Sync(ctx,booking._id);
  await ctx.scheduler.runAfter(0,internal.verificationArchive.syncReusedRentals,{archiveId:archive._id,revision,cursor:null});
}
async function scheduleProofExpirySync(ctx:any,archive:any,verifiedAt:number){
  if(archive.rmv2ProofExpiryScheduledAt===verifiedAt)return;
  await ctx.db.patch(archive._id,{rmv2ProofExpiryScheduledAt:verifiedAt});
  await ctx.scheduler.runAfter(Math.max(0,verifiedAt+READ_PROOF_MAX_AGE_MS-Date.now()),internal.verificationArchive.syncProofExpiry,{archiveId:archive._id,verifiedAt});
}
export const syncProofExpiry=internalMutation({args:{archiveId:v.id("verification_archives"),verifiedAt:v.number()},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.status!=="complete"||archive.readVerifiedAt!==args.verifiedAt||archive.rmv2ProofExpiryScheduledAt!==args.verifiedAt||archive.rmv2ProofExpiryHandledAt===args.verifiedAt||!hasReadProof(archive))return;
  const remaining=args.verifiedAt+READ_PROOF_MAX_AGE_MS-Date.now();
  if(remaining>0){await ctx.scheduler.runAfter(remaining,internal.verificationArchive.syncProofExpiry,args);return;}
  await ctx.db.patch(archive._id,{rmv2ProofExpiryHandledAt:args.verifiedAt});
  await syncArchiveRentals(ctx,archive);
}});
export const syncReusedRentals=internalMutation({args:{archiveId:v.id("verification_archives"),revision:v.number(),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.rmv2ReadinessRevision!==args.revision)return;
  const page=await ctx.db.query("bookings").withIndex("by_verification_reused",query=>query.eq("verificationReusedFrom",archive.bookingId)).paginate({numItems:20,cursor:args.cursor});
  const marker=`${archive._id}:${args.revision}`;
  const archiveReady=archive.source!=="drone"&&archive.status==="complete"&&hasFreshReadProof(archive);
  const source=archiveReady ? await ctx.db.get(archive.bookingId) : null;
  for(const booking of page.page){
    if(!(["confirmed","active"].includes(booking.status)||isPaidPendingVerificationBooking(booking))||booking.rmv2ArchiveSyncMarker===marker)continue;
    await ctx.db.patch(booking._id,{rmv2ArchiveSyncMarker:marker});
    await queueRmv2Sync(ctx,booking._id);
    if(archiveReady&&source&&booking.accountId===archive.accountId&&canWakePaidConfirmation(booking)&&
      (booking.verificationReusedSourceSessionId??source.diditSessionId)===archive.sessionId&&
      await verificationSourceReady(ctx,booking))
      await ctx.scheduler.runAfter(0,internal.checkout.confirmAfterVerification,{bookingId:booking._id});
  }
  if(!page.isDone)await ctx.scheduler.runAfter(0,internal.verificationArchive.syncReusedRentals,{...args,cursor:page.continueCursor});
}});
async function failReadProof(ctx:any,archive:any){
  const failures=(archive.readProofFailures??0)+1,attention=failures>=8;
  await ctx.db.patch(archive._id,{status:attention?"attention":"complete",readVerifiedAt:undefined,readProofActiveGeneration:undefined,readProofFailures:failures,readProofDueAt:Date.now()+Math.min(3600000,60000*2**Math.min(failures-1,6)),error:"Required verification copies could not be read or checked."});
  await syncArchiveRentals(ctx,archive);
  if(!attention)return;
  const booking=await ctx.db.get(archive.bookingId),account=await accountForRental(ctx,booking);
  await queueOwnerNotification(ctx,{eventKey:`verification-proof-failed:${archive._id}:${archive.generation??0}`,kind:"verification_archive",...(account?{accountId:account._id}:{}),bookingId:archive.bookingId,title:"Verification document check failed",body:"Required saved verification copies repeatedly failed a private read or integrity check. Review them before relying on verification."});
}
export const reuseReadFailure=internalMutation({args:{archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.optional(v.number()),expectedVerifiedAt:v.optional(v.union(v.number(),v.null())),expectedProofGeneration:v.optional(v.union(v.number(),v.null())),expectedActiveProofGeneration:v.optional(v.union(v.number(),v.null()))},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.status!=="complete"||(archive.generation??0)!==args.generation||args.proofGeneration===undefined&&(args.expectedVerifiedAt===undefined||args.expectedProofGeneration===undefined||args.expectedActiveProofGeneration===undefined)||args.proofGeneration!==undefined&&(archive.readProofGeneration!==args.proofGeneration||archive.readProofActiveGeneration!==args.proofGeneration||(archive.readProofDueAt??0)<=Date.now())||args.expectedVerifiedAt!==undefined&&(archive.readVerifiedAt??null)!==args.expectedVerifiedAt||args.expectedProofGeneration!==undefined&&(archive.readProofGeneration??null)!==args.expectedProofGeneration||args.expectedActiveProofGeneration!==undefined&&(archive.readProofActiveGeneration??null)!==args.expectedActiveProofGeneration)return;
  await failReadProof(ctx,archive);
}});
export const readProofUnavailable=internalMutation({args:{archiveId:v.id("verification_archives"),proofGeneration:v.number()},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.status!=="complete"||archive.readProofGeneration!==args.proofGeneration||archive.readProofActiveGeneration!==args.proofGeneration||(archive.readProofDueAt??0)<=Date.now())return;
  await failReadProof(ctx,archive);
}});
export const context = internalQuery({ args: { archiveId: v.id("verification_archives") }, handler: async (ctx, { archiveId }) => {
  const archive = await ctx.db.get(archiveId);
  if (!archive) return null;
  return { ...archive, documents: await ctx.db.query("verification_documents").withIndex("by_archive", q => q.eq("archiveId", archiveId)).collect() };
} });
export const scheduleReadProofs=internalMutation({args:{},handler:async ctx=>{
    if (!backgroundJobsEnabled()) return;
  const now=Date.now();
  const legacyQuery=()=>ctx.db.query("verification_archives").withIndex("by_status_read_version",query=>query.eq("status","complete").eq("readProofVersion",undefined));
  const dueQuery=()=>ctx.db.query("verification_archives").withIndex("by_status_read_proof",query=>query.eq("status","complete").gte("readProofDueAt",0).lte("readProofDueAt",now));
  const missingQuery=(version:number)=>ctx.db.query("verification_archives").withIndex("by_status_read_version_due",query=>query.eq("status","complete").eq("readProofVersion",version).eq("readProofDueAt",undefined));
  const [legacy,due,missingV1,missingV2]=await Promise.all([legacyQuery().take(20),dueQuery().take(20),missingQuery(1).take(10),missingQuery(2).take(10)]);
  if(due[0]&&now-(due[0].readProofDueAt??now)>VERIFICATION_PROOF_BACKLOG_AGE_MS)await queueOwnerNotification(ctx,{eventKey:`verification-proof-backlog:${Math.floor(now/86400000)}`,kind:"verification_archive",title:"Verification document checks are delayed",body:"Private document integrity checks are behind schedule. Some verification badges may be temporarily unavailable; review the archive worker capacity."});
  const rows:any[]=[],selected=new Set<string>();
  const add=(archive:any)=>{if(rows.length<20&&!selected.has(String(archive._id))){selected.add(String(archive._id));rows.push(archive);}};
  const missing=[...missingV1.slice(0,3),...missingV2.slice(0,2),...missingV1.slice(3),...missingV2.slice(2)];
  missing.slice(0,5).forEach(add);legacy.slice(0,10).forEach(add);due.forEach(add);legacy.forEach(add);missing.forEach(add);
  for(const archive of rows){
    if(archive.readProofVersion!==undefined&&(archive.readProofDueAt??0)>now)continue;
    if(hasReadProof(archive))await scheduleProofExpirySync(ctx,archive,archive.readVerifiedAt);
    if(archive.source==="drone"||!(await archiveRetention(ctx,archive)).viewable){await ctx.db.patch(archive._id,{readProofVersion:1,readProofDueAt:now+READ_PROOF_MAX_AGE_MS});continue;}
    const proofGeneration=(archive.readProofGeneration??0)+1;
    const legacySupplemental=archive.supplementalCheckVersion===undefined&&archive.supplementalStatus!=="complete";
    await ctx.db.patch(archive._id,{readProofVersion:archive.readProofVersion??1,readProofGeneration:proofGeneration,readProofActiveGeneration:proofGeneration,readProofDueAt:now+CAPTURE_LEASE_MS,...(legacySupplemental?{supplementalCheckVersion:1,supplementalStatus:"pending",supplementalAttempts:0,supplementalDueAt:now,supplementalGeneration:(archive.supplementalGeneration??0)+1,supplementalLeaseUntil:undefined}: {})});
    await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.checkReadability,{archiveId:archive._id,proofGeneration});
  }
  const displayFailurePage=await ctx.db.query("verification_archives").withIndex("by_status_error_due",query=>query.eq("status","attention").eq("error","An administrator could not open a saved document. Review document access and retry the archive.").lte("dueAt",now)).take(11);
  const displayFailureBacklog=displayFailurePage.length>10;
  for(const archive of displayFailurePage.slice(0,10)){
    if(archive.source==="drone"||!(await archiveRetention(ctx,archive)).viewable){await ctx.db.patch(archive._id,{dueAt:now+3600000});continue;}
    if(!(await archiveCopies(ctx,archive)).ready){
      if(displayFailureBacklog){await ctx.db.patch(archive._id,{dueAt:now+CAPTURE_LEASE_MS});continue;}
      await ctx.db.patch(archive._id,{status:"pending",attempts:0,dueAt:now,error:undefined,generation:(archive.generation??0)+1,leaseUntil:undefined});
      await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.capture,{archiveId:archive._id});
      continue;
    }
    const proofGeneration=(archive.readProofGeneration??0)+1;
    await ctx.db.patch(archive._id,{status:"complete",readVerifiedAt:undefined,readProofGeneration:proofGeneration,readProofActiveGeneration:proofGeneration,readProofDueAt:now+CAPTURE_LEASE_MS,error:undefined});
    await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.checkReadability,{archiveId:archive._id,proofGeneration});
  }
}});
export const recordReadProof=internalMutation({args:{archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),snapshot:v.string()},handler:async(ctx,args)=>{
  const archive=await ctx.db.get(args.archiveId);
  if(!archive||archive.status!=="complete"||(archive.generation??0)!==args.generation||archive.readProofGeneration!==args.proofGeneration||archive.readProofActiveGeneration!==args.proofGeneration||(archive.readProofDueAt??0)<=Date.now()||!(await archiveRetention(ctx,archive)).viewable)return false;
  const copies=await archiveCopies(ctx,archive);if(!copies.ready)return false;
  const documents=requiredReadDocuments(copies);if(!documents)return false;
  const snapshot=verificationReadSnapshot(documents);
  if(snapshot!==args.snapshot)return false;
  const wasFresh=hasFreshReadProof(archive);
  const verifiedAt=Date.now();
  await ctx.db.patch(archive._id,{readProofVersion:2,readVerifiedAt:verifiedAt,readProofActiveGeneration:undefined,readProofDueAt:verifiedAt+READ_PROOF_INTERVAL_MS,readProofFailures:0,error:undefined});
  await retryHistoricalApproval(ctx,archive);
  if(archive.laterHandoverClaimId&&LATER_HANDOVER_REVERIFICATION_READY){await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.tryRestorePromotedApproval,{claimId:archive.laterHandoverClaimId});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.tryPrepareOriginalSource,{claimId:archive.laterHandoverClaimId});}
  if(archive.shadowId&&PROPOSED_DATE_REVERIFICATION_READY)await ctx.scheduler.runAfter(0,(internal as any).didit.qualifyShadowApproval,{shadowId:archive.shadowId});
  await scheduleProofExpirySync(ctx,archive,verifiedAt);
  if(!wasFresh)await syncArchiveRentals(ctx,archive);
  const booking=await ctx.db.get(archive.bookingId);
  let releasedSlot=false;
  let reuseSourceBookingId=archive.bookingId;
  if(booking && booking.accountId===archive.accountId && booking.diditSessionId===archive.sessionId && booking.idVerifyStatus==="verified" && booking.idVerificationSource==="didit" && booking.idVerifiedAt) {
    const before=booking.accountId?await ctx.db.get(booking.accountId):null;
    const matchedSlot=before?.activeDiditVerification?.bookingId===booking._id && before.activeDiditVerification.sessionId===booking.diditSessionId;
    const saved=await saveAccountDiditVerificationWithArchive(ctx,booking,booking.idVerifiedAt,booking.documentExpiresAt,booking.verificationChecks,booking.renterPersonKey,{suppressResume:true});
    const account=booking.accountId?await ctx.db.get(booking.accountId):null;
    if(saved && account?.rentalVerification?.sourceBookingId)reuseSourceBookingId=account.rentalVerification.sourceBookingId;
    releasedSlot=!!matchedSlot && !account?.activeDiditVerification;
  }
  if((!wasFresh||releasedSlot)&&archive.accountId)await ctx.scheduler.runAfter(0,internal.verificationArchive.resumeReuses,{accountId:archive.accountId,sourceBookingId:reuseSourceBookingId,cursor:null});
  // The 24-hour activation may have run before the archive became readable.
  // Recheck with the usual consent and ownership checks once proof is available.
  if(archive.accountId){
    const account=await ctx.db.get(archive.accountId);
    if(account?.privateVerificationPortraitConsentVersion)await ctx.scheduler.runAfter(0,internal.privateVerificationPortrait.activate,{accountId:account._id});
  }
  return true;
}});
export const resumeReuses=internalMutation({args:{accountId:v.id("accounts"),sourceBookingId:v.id("bookings"),cursor:v.union(v.string(),v.null())},handler:async(ctx,args)=>{
  const account=await ctx.db.get(args.accountId);
  if(!account||account.rentalVerification?.sourceBookingId!==args.sourceBookingId)return;
  const statuses=["confirmed","pending_verification","active"] as const;
  const separator=args.cursor?.indexOf("|")??-1;
  const statusIndex=separator<0?0:Number(args.cursor!.slice(0,separator));
  const pageCursor=separator<0?args.cursor:args.cursor!.slice(separator+1)||null;
  if(!Number.isInteger(statusIndex)||statusIndex<0||statusIndex>=statuses.length)return;
  const status=statuses[statusIndex];
  const page=await ctx.db.query("bookings").withIndex("by_account_status",query=>query.eq("accountId",args.accountId).eq("status",status)).paginate({numItems:20,cursor:pageCursor});
  let scheduled=0;
  for(const booking of page.page)if((booking.accountAccessRequired===false||guestVerificationReuseEnabled())&&booking.verificationProvider==="didit"&&!booking.diditSessionId&&
    ((["required","processing"].includes(booking.idVerifyStatus??"required")&&!booking.diditSessionId)||
      ["requires_input","manual_review","rejected"].includes(booking.idVerifyStatus??"required"))&&
    booking.idVerificationSource!=="manual"&&!booking.diditManualDecisionAt){
    await ctx.scheduler.runAfter(scheduled++*250,internal.didit.reuseVerification,{bookingId:booking._id});
  }
  if(!page.isDone)await ctx.scheduler.runAfter(5000,internal.verificationArchive.resumeReuses,{...args,cursor:`${statusIndex}|${page.continueCursor}`});
  else if(statusIndex+1<statuses.length)await ctx.scheduler.runAfter(0,internal.verificationArchive.resumeReuses,{...args,cursor:`${statusIndex+1}|`});
}});
export const claim=internalMutation({args:{archiveId:v.id("verification_archives")},handler:async(ctx,{archiveId})=>{
 const archive=await ctx.db.get(archiveId),now=Date.now();
 if(!archive || archive.status!=="pending" || archive.dueAt>now || (archive.leaseUntil??0)>now)return null;
 if(archive.source==="drone" || !(await archiveRetention(ctx,archive)).viewable){
   await ctx.db.patch(archiveId,{dueAt:now+3600000,leaseUntil:undefined});
   return null;
 }
 if(archive.attempts>=12){await ctx.db.patch(archiveId,{status:"attention",leaseUntil:undefined,error:"Document copying could not finish. Retry the archive from account documents."});await flagArchiveFailure(ctx,archive);return null;}
 const patch={generation:(archive.generation??0)+1,leaseUntil:now+CAPTURE_LEASE_MS,dueAt:now+CAPTURE_LEASE_MS,attempts:archive.attempts+1};
 await ctx.db.patch(archiveId,patch);
 return {...archive,...patch,documents:await ctx.db.query("verification_documents").withIndex("by_archive",q=>q.eq("archiveId",archiveId)).collect()};
}});
export const claimSupplemental=internalMutation({args:{archiveId:v.id("verification_archives")},handler:async(ctx,{archiveId})=>{
 const archive=await ctx.db.get(archiveId),now=Date.now();
 if(!archive||archive.supplementalStatus!=="pending"||(archive.supplementalDueAt??0)>now||(archive.supplementalLeaseUntil??0)>now)return null;
 if(archive.source==="drone"||archive.status!=="complete"||!(await archiveRetention(ctx,archive)).viewable){await ctx.db.patch(archiveId,{supplementalStatus:"attention",supplementalError:"Image recovery paused; review the main archive and retention."});return null;}
 if((archive.supplementalAttempts??0)>=12){await ctx.db.patch(archiveId,{supplementalStatus:"attention",supplementalLeaseUntil:undefined,supplementalError:"Additional verification images could not be copied."});await flagSupplementalFailure(ctx,archive);return null;}
 const patch={supplementalGeneration:(archive.supplementalGeneration??0)+1,supplementalLeaseUntil:now+CAPTURE_LEASE_MS,supplementalDueAt:now+CAPTURE_LEASE_MS,supplementalAttempts:(archive.supplementalAttempts??0)+1};
 await ctx.db.patch(archiveId,patch);
 return {...archive,...patch,generation:patch.supplementalGeneration,documents:await ctx.db.query("verification_documents").withIndex("by_archive",q=>q.eq("archiveId",archiveId)).collect()};
}});
export const save = internalMutation({ args: { archiveId: v.id("verification_archives"), generation:v.number(),kind: v.string(), storageId: v.id("_storage"), sha256: v.string(), size: v.number(), contentType: v.string(), replaceStorageId: v.optional(v.id("_storage")),supplemental:v.optional(v.boolean()) }, handler: async (ctx, args) => {
  const archive = await ctx.db.get(args.archiveId);
  const validLease=archive && (args.supplemental ? archive.status==="complete" && archive.supplementalStatus==="pending" && archive.supplementalGeneration===args.generation && (archive.supplementalLeaseUntil??0)>Date.now() && /^(selfie-|face-match-|id-extra-)/.test(args.kind) : archive.status==="pending" && archive.generation===args.generation && (archive.leaseUntil??0)>Date.now());
  if (!archive || !validLease || !(await archiveRetention(ctx,archive)).viewable) { await deletePrivateFile(ctx,args.storageId); return false; }
  const documents = await ctx.db.query("verification_documents").withIndex("by_archive", q => q.eq("archiveId", args.archiveId)).take(31);
  const existing = documents.find(d => d.kind === args.kind && d.sha256 === args.sha256);
  if (existing) {
    if (args.replaceStorageId === existing.storageId) {
      const replacedStorageId = existing.storageId;
      await ctx.db.patch(existing._id, { storageId: args.storageId, size: args.size, contentType: args.contentType });
      if(args.supplemental){await ctx.db.patch(archive._id,{readVerifiedAt:undefined,readProofGeneration:(archive.readProofGeneration??0)+1,readProofDueAt:Date.now()});await syncArchiveRentals(ctx,archive);}
      await deletePrivateFile(ctx,replacedStorageId);
    } else await deletePrivateFile(ctx,args.storageId);
    return true;
  }
  if(documents.length>=30){await deletePrivateFile(ctx,args.storageId);return false;}
  const { replaceStorageId: _replaceStorageId,generation:_generation,supplemental:_supplemental, ...document } = args;
  await ctx.db.insert("verification_documents", { ...document, bookingId: archive.bookingId, accountId: archive.accountId, sessionId: archive.sessionId, savedAt: Date.now() });
  if(args.supplemental){await ctx.db.patch(archive._id,{readVerifiedAt:undefined,readProofGeneration:(archive.readProofGeneration??0)+1,readProofDueAt:Date.now()});await syncArchiveRentals(ctx,archive);}
  return true;
} });
export const markSupplementalExpected=internalMutation({args:{archiveId:v.id("verification_archives"),generation:v.number(),kinds:v.array(v.string())},handler:async(ctx,args)=>{
 const archive=await ctx.db.get(args.archiveId);
 if(!archive||archive.status!=="complete"||archive.supplementalStatus!=="pending"||archive.supplementalGeneration!==args.generation||(archive.supplementalLeaseUntil??0)<=Date.now()||args.kinds.length>30||!(await archiveRetention(ctx,archive)).viewable)return false;
 if(args.kinds.length){await ctx.db.patch(archive._id,{supplementalAssetsPending:true,readVerifiedAt:undefined,readProofGeneration:(archive.readProofGeneration??0)+1,readProofDueAt:Date.now()});await syncArchiveRentals(ctx,archive);}
 return true;
}});
export const finishSupplemental=internalMutation({args:{archiveId:v.id("verification_archives"),generation:v.number(),complete:v.boolean(),observedKinds:v.optional(v.array(v.string())),observedSaved:v.optional(v.boolean()),observedResponse:v.optional(v.boolean())},handler:async(ctx,args)=>{
 const archive=await ctx.db.get(args.archiveId);
 if(!archive||archive.status!=="complete"||archive.supplementalStatus!=="pending"||archive.supplementalGeneration!==args.generation||(archive.supplementalLeaseUntil??0)<=Date.now()||!(await archiveRetention(ctx,archive)).viewable)return;
 const attempts=archive.supplementalAttempts??0,attention=!args.complete&&attempts>=12;
 const copies=await archiveCopies(ctx,archive);
 const supplied=args.observedKinds??[];
 const saved=args.observedSaved===true&&supplied.length>0&&supplied.length<=30&&supplied.every(kind=>copies.copies.some(copy=>copy.document.kind===kind&&copy.available));
 const confirmedOmission=args.observedResponse===true&&supplied.length===0&&archive.supplementalAssetsPending!==true;
 await ctx.db.patch(archive._id,{...(saved?{supplementalAssetsPending:false,supplementalCheckVersion:2}:confirmedOmission?{supplementalCheckVersion:2}:{}),supplementalLeaseUntil:undefined,supplementalStatus:args.complete?"complete":attention?"attention":"pending",supplementalDueAt:Date.now()+Math.min(3600000,30000*2**Math.min(attempts,7)),supplementalError:args.complete?undefined:"Additional verification images are unavailable or could not be copied."});
 if(saved&&archive.accountId){
   const account=await ctx.db.get(archive.accountId);
   if(account?.privateVerificationPortraitConsentVersion)await ctx.scheduler.runAfter(0,internal.privateVerificationPortrait.activate,{accountId:account._id});
 }
 if(args.complete&&archive.laterHandoverClaimId&&LATER_HANDOVER_REVERIFICATION_READY){await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.tryRestorePromotedApproval,{claimId:archive.laterHandoverClaimId});await ctx.scheduler.runAfter(0,(internal as any).laterHandoverAuthority.tryPrepareOriginalSource,{claimId:archive.laterHandoverClaimId});}
 if(attention)await flagSupplementalFailure(ctx,archive);
}});
async function queueSupplemental(ctx:any,archive:any){
 if(archive.status!=="complete"||archive.source==="drone"||["pending","complete"].includes(archive.supplementalStatus??"")||!(await archiveRetention(ctx,archive)).viewable)return;
 await ctx.db.patch(archive._id,{supplementalStatus:"pending",supplementalAttempts:0,supplementalDueAt:Date.now(),supplementalError:undefined,supplementalGeneration:(archive.supplementalGeneration??0)+1,supplementalLeaseUntil:undefined});
 await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.capture,{archiveId:archive._id,supplemental:true});
}
export const retrySupplemental=mutation({args:{token:v.string(),archiveId:v.id("verification_archives")},handler:async(ctx,args)=>{
 await verificationAdminMutation(ctx,args.token,"verification:write","verificationArchive.retrySupplemental");const archive=await ctx.db.get(args.archiveId);
 if(!archive||archive.status!=="complete"||archive.source==="drone"||!(await archiveRetention(ctx,archive)).viewable)throw Error("This archive is not available for image recovery.");
 await queueSupplemental(ctx,archive);
}});
export const finish = internalMutation({ args: { archiveId: v.id("verification_archives"),generation:v.number(), complete: v.boolean(),imagesPresent:v.optional(v.boolean()) }, handler: async (ctx, args) => {
  const archive = await ctx.db.get(args.archiveId);
  if (!archive || archive.status!=="pending" || archive.generation!==args.generation || (archive.leaseUntil??0)<=Date.now() || !(await archiveRetention(ctx,archive)).viewable) return;
  if(args.complete && !(await archiveCopies(ctx,archive)).ready)args.complete=false;
  const attempts = archive.attempts;
  const proofGeneration=(archive.readProofGeneration??0)+1;
  await ctx.db.patch(archive._id, {leaseUntil:undefined,...(args.complete ? { status: "complete", completedAt: Date.now(), readVerifiedAt:undefined,readProofGeneration:proofGeneration,readProofActiveGeneration:proofGeneration,readProofDueAt:Date.now()+CAPTURE_LEASE_MS,readProofFailures:0,error: undefined } : { status: attempts >= 12 ? "attention" : "pending", attempts, dueAt: Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(attempts, 7)), error: "Document archive incomplete. Available copies are saved; remaining provider documents must be checked and retried." })});
  if(!args.complete && attempts>=12)await flagArchiveFailure(ctx,archive);
  if (args.complete) {
    await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.checkReadability,{archiveId:archive._id,proofGeneration});
    if(args.imagesPresent===true)await ctx.db.patch(archive._id,{supplementalStatus:"complete",supplementalError:undefined,supplementalLeaseUntil:undefined});
    else if(args.imagesPresent===false)await queueSupplemental(ctx,{...archive,status:"complete",supplementalStatus:undefined});
    await syncArchiveRentals(ctx,archive);
  }
} });
export const due = internalQuery({ args: {}, handler: async ctx => ctx.db.query("verification_archives").withIndex("by_status_due", q => q.eq("status", "pending").lte("dueAt", Date.now())).take(10) });
export const supplementalDue=internalQuery({args:{},handler:async ctx=>ctx.db.query("verification_archives").withIndex("by_supplemental_due",q=>q.eq("supplementalStatus","pending").lte("supplementalDueAt",Date.now())).take(10)});
export const accountDocuments = query({ args: { token: v.string(), accountId: v.id("accounts") }, handler: async (ctx, args) => {
  if (!await verificationAdminRead(ctx, args.token)) throw Error("unauthorized");
  const jobs = await ctx.db.query("verification_archives").withIndex("by_account", q => q.eq("accountId", args.accountId)).collect();
  return Promise.all(jobs.map(async archive => {
    const retention = await archiveRetention(ctx, archive, true);
    const { copies, ready } = await archiveCopies(ctx, archive, true);
    const latePayloadReviewReason = await lateDeletedInboxReviewReason(ctx, archive, Date.now());
    return { ...archive, email: undefined, retention, retentionReview: await retentionReviewStatus(ctx, archive), latePayloadReview: !!latePayloadReviewReason, latePayloadMissingCompletion: latePayloadReviewReason === "missing_completion", readProofExpiresAt: archive.source === "drone" || !Number.isFinite(archive.readVerifiedAt) ? null : archive.readVerifiedAt! + READ_PROOF_MAX_AGE_MS, copiesReady: archive.status==="complete" && retention.viewable && ready && (archive.source==="drone"||hasFreshReadProof(archive)),
      documents: copies.map(({ document: d, available }) => ({ id: d._id, kind: d.kind, size: d.size, sha256: d.sha256, savedAt: d.savedAt, contentType: d.contentType, available: retention.viewable && available })) };
  }));
} });
export const retry = mutation({ args: { token: v.string(), archiveId: v.id("verification_archives") }, handler: async (ctx, args) => {
  await verificationAdminMutation(ctx, args.token, "verification:write", "verificationArchive.retry");
  const archive = await ctx.db.get(args.archiveId);
  if (!archive || archive.status === "deleted") throw Error("Document retention period ended. Expired archives cannot be reopened.");
  if(!(await archiveRetention(ctx,archive)).viewable)throw Error("Document retention period ended.");
  if (archive.source === "drone") throw Error("Ask the renter to upload a new drone licence copy through this rental.");
  const failedReadProof=archive.status==="attention" && archive.error==="Required verification copies could not be read or checked.";
  if (!failedReadProof && ["complete","attention"].includes(archive.status) && (await archiveCopies(ctx, archive)).ready) {
    if(archive.status==="attention"||!hasFreshReadProof(archive)){
      const proofGeneration=(archive.readProofGeneration??0)+1;
      await ctx.db.patch(archive._id,{status:"complete",readVerifiedAt:undefined,readProofGeneration:proofGeneration,readProofActiveGeneration:proofGeneration,readProofDueAt:Date.now()+CAPTURE_LEASE_MS,error:undefined});
      await ctx.scheduler.runAfter(0,internal.verificationArchiveWorker.checkReadability,{archiveId:archive._id,proofGeneration});
    }
    return;
  }
  const wasComplete=archive.status==="complete";
  await ctx.db.patch(archive._id, { status: "pending", attempts: 0, dueAt: Date.now(), error: undefined,generation:(archive.generation??0)+1,leaseUntil:undefined });
  if(wasComplete)await syncArchiveRentals(ctx,archive);
  await ctx.scheduler.runAfter(0, internal.verificationArchiveWorker.capture, { archiveId: archive._id });
} });
export const reportDisplayFailure=mutation({args:{token:v.string(),documentId:v.id("verification_documents"),generation:v.number()},handler:async(ctx,args)=>{
  await verificationAdminMutation(ctx,args.token,"verification:write","verificationArchive.reportDisplayFailure");
  const document=await ctx.db.get(args.documentId);
  const archive=document?await ctx.db.get(document.archiveId):null;
  if(!archive||archive.status!=="complete"||(archive.generation??0)!==args.generation||!(await archiveRetention(ctx,archive)).viewable)return false;
  await ctx.db.patch(archive._id,{status:"attention",generation:(archive.generation??0)+1,leaseUntil:undefined,readVerifiedAt:undefined,dueAt:Date.now(),error:"An administrator could not open a saved document. Review document access and retry the archive."});
  await syncArchiveRentals(ctx,archive);
  const booking=await ctx.db.get(archive.bookingId),account=await accountForRental(ctx,booking);
  await queueOwnerNotification(ctx,{eventKey:`verification-display-failed:${archive._id}:${archive.generation??0}`,kind:"verification_archive",...(account?{accountId:account._id}:{}),bookingId:archive.bookingId,title:"Verification document could not open",body:"A saved document failed to open in the admin site. Review document access and retry the archive before relying on the verification."});
  return true;
}});
export const downloadAccess = internalMutation({ args: { token: v.string(), documentId: v.id("verification_documents") }, handler: async (ctx, args) => {
  await verificationAdminMutation(ctx, args.token, "verification:read", "verificationArchive.viewDocument");
  const document = await ctx.db.get(args.documentId);
  if (!document) throw Error("Document not found");
  const archive = await ctx.db.get(document.archiveId);
  if (!archive || !(await archiveRetention(ctx, archive)).viewable) throw Error("Document retention period ended");
  if (!(await documentCopyAvailable(ctx, archive, document))) throw Error("Saved document is missing or invalid. Retry the archive from account documents.");
  return { storageId: document.storageId, kind: document.kind, contentType: document.contentType, size: document.size, sha256: document.sha256 };
} });

/** Walk both ownership indexes without truncating an account's rental history. */
async function backfillPage(ctx: any, accountId: any, legacy: boolean, cursor: string | null) {
  const account = await ctx.db.get(accountId);
  if (!account) return;
  const rentals = legacy
    ? ctx.db.query("bookings").withIndex("by_account_guestEmail", (q: any) => q.eq("accountId", undefined).eq("guestEmail", account.email))
    : ctx.db.query("bookings").withIndex("by_account", (q: any) => q.eq("accountId", accountId));
  const page = await rentals.order("desc").paginate({ numItems: 25, cursor });
  for (const booking of page.page) {
    if(booking.droneLicenceStorageId && !booking.droneLicenceDocumentId)await ctx.scheduler.runAfter(0,internal.droneArchive.captureLegacy,{bookingId:booking._id});
    if (!booking.diditSessionId) continue;
    const archives = await ctx.db.query("verification_archives").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).collect();
    const existing = archives.find((a: any) => a.sessionId === booking.diditSessionId);
    // The same decision preserves active reuse and claims, without recopying
    // expired documents or resurrecting an archive whose bytes were deleted.
    const retention = await archiveRetention(ctx, existing ?? { bookingId: booking._id, status: "pending" });
    if (retention.viewable) {
      if(existing?.status==="complete")await queueSupplemental(ctx,existing);
      else await queueVerificationArchive(ctx, booking);
    }
  }
  if (!page.isDone || !legacy) {
    await ctx.scheduler.runAfter(0, internal.verificationArchive.backfillNext, {
      accountId, legacy: page.isDone ? true : legacy,
      cursor: page.isDone ? null : page.continueCursor,
    });
  }
}
async function linkVerifiedAccountPage(ctx: any, accountId: any, cursor: string | null) {
  const account = await ctx.db.get(accountId);
  if (!account || account.blockedAt != null || !account.emailVerifiedAt || account.emailVerificationRequired) return;
  const page = await ctx.db.query("bookings").withIndex("by_account", (q: any) => q.eq("accountId", accountId)).order("desc").paginate({ numItems: 25, cursor });
  for (const booking of page.page) {
    if (booking.idVerifyStatus !== "verified" || booking.idVerificationSource !== "didit" || !booking.idVerifiedAt) continue;
    try {
      await assertVerificationArchive(ctx, booking);
      await saveAccountDiditVerificationWithArchive(ctx, booking, booking.idVerifiedAt, booking.documentExpiresAt, booking.verificationChecks, booking.renterPersonKey);
    } catch {}
  }
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.verificationArchive.linkVerifiedAccount, { accountId, cursor: page.continueCursor });
}
export const linkVerifiedAccount = internalMutation({ args: { accountId: v.id("accounts"), cursor: v.union(v.string(), v.null()) }, handler: async (ctx, args) => linkVerifiedAccountPage(ctx, args.accountId, args.cursor) });
export const backfillAccount = mutation({ args: { token: v.string(), accountId: v.id("accounts") }, handler: async (ctx, args) => {
  await verificationAdminMutation(ctx, args.token, "verification:write", "verificationArchive.backfillAccount");
  const account = await ctx.db.get(args.accountId);
  if (!account) throw Error("Account not found");
  await backfillPage(ctx, args.accountId, false, null);
  if (account.emailVerifiedAt && !account.emailVerificationRequired)
    await ctx.scheduler.runAfter(0, internal.verificationArchive.linkVerifiedAccount, { accountId: args.accountId, cursor: null });
} });
export const backfillNext = internalMutation({
  args: { accountId: v.id("accounts"), legacy: v.boolean(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => backfillPage(ctx, args.accountId, args.legacy, args.cursor),
});
export const backfillRetentionLinks = internalMutation({args:{cursor:v.union(v.string(),v.null())},handler:async(ctx,{cursor})=>{
  const page=await ctx.db.query("bookings").order("asc").paginate({cursor,numItems:50,maximumRowsRead:50});
  let linked=0,skipped=0;
  for(const booking of page.page){
    if(!booking.verificationReusedFrom)continue;
    const source=await ctx.db.get(booking.verificationReusedFrom);
    if(!source||!booking.accountId||source.accountId!==booking.accountId||source._id===booking._id){skipped++;continue;}
    const candidates=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",source._id)).take(31);
    if(candidates.length>30||!candidates.some(row=>row.source!=="drone"&&row.status!=="deleted")){skipped++;continue;}
    await retainVerificationArchiveLink(ctx,booking,source._id);linked++;
  }
  if(!page.isDone)await ctx.scheduler.runAfter(0,internal.verificationArchive.backfillRetentionLinks,{cursor:page.continueCursor});
  return {linked,skipped,hasMore:!page.isDone};
}});
export const retentionHold = mutation({ args: { token: v.string(), archiveId: v.id("verification_archives"), reason: v.string(), expectedReason: v.string(), expectedRevision: v.number(), confirmed: v.boolean() }, handler: async (ctx, args) => {
  await verificationAdminMutation(ctx, args.token, "verification:write", "verificationArchive.retentionHold");
  const archive = await ctx.db.get(args.archiveId);
  if (!archive || archive.status === "deleted") throw Error("Archive unavailable");
  const reason = args.reason.trim();
  if (!args.confirmed) throw Error("Confirm removal of the legacy document hold.");
  if (reason) throw Error("Manual document holds are disabled. Active rentals and linked open cases pause deletion automatically.");
  if ((archive.retentionHoldReason ?? "") !== args.expectedReason || (archive.retentionHoldRevision ?? 0) !== args.expectedRevision) throw Error("The document retention hold changed in another session. Review the current hold before continuing.");
  if ((archive.retentionHoldReason ?? "") === reason) return;
  await ctx.db.patch(archive._id, { retentionHoldReason: reason || undefined, retentionHoldRevision: (archive.retentionHoldRevision ?? 0) + 1 });
} });
/** Retain through rentals and open claims; keep bytes 90 days after closure or case resolution. */
// Old archives may have lost their reuse links before a late provider event
// arrived. Surface the retained payload for review; a deleted archive can
// never prove that the linked rental/case history is complete enough to purge.
async function lateDeletedInboxPayload(ctx:any, archive:any, now:number) {
  if(archive.status!=="deleted" || archive.source!=="didit" || !archive.sessionId || !archive.accountId || now<=DOCUMENT_RETENTION_MS) return null;
  const booking=await ctx.db.get(archive.bookingId);
  if(!booking || booking.accountId!==archive.accountId || !await ctx.db.get(archive.accountId)) return null;
  const vendor=archive.shadowId ? `dbc-proposal-${archive.shadowId}` : `dbc-booking-${archive.bookingId}`;
  for(const sourceBookingId of [archive.bookingId,undefined]) {
    // Missing completion times cannot establish a deletion clock. Surface old
    // receipts for manual reconciliation without considering them eligible.
    const missing=await ctx.db.query("didit_webhook_inbox").withIndex("by_source_session_vendor_status_purged_completed_received",(q:any)=>q.eq("sourceBookingId",sourceBookingId).eq("sessionId",archive.sessionId).eq("vendorData",vendor).eq("status","done").eq("payloadPurgedAt",undefined).eq("completedAt",undefined).lte("receivedAt",now-DOCUMENT_RETENTION_MS)).first();
    if(missing) return { event:missing, reason:"missing_completion" as const };
  }
  for(const sourceBookingId of [archive.bookingId,undefined]) {
    const event=await ctx.db.query("didit_webhook_inbox").withIndex("by_source_session_vendor_status_purged_completed",(q:any)=>q.eq("sourceBookingId",sourceBookingId).eq("sessionId",archive.sessionId).eq("vendorData",vendor).eq("status","done").eq("payloadPurgedAt",undefined).gte("completedAt",1).lte("completedAt",now-DOCUMENT_RETENTION_MS)).first();
    if(event) return { event, reason:"late" as const };
  }
  return null;
}

async function lateDeletedInboxReviewReason(ctx:any,archive:any,now:number) {
  const candidate=await lateDeletedInboxPayload(ctx,archive,now);
  if(!candidate) return null;
  for(const status of ["pending","processing","failed"] as const) {
    if(await ctx.db.query("didit_webhook_inbox").withIndex("by_session_status",(q:any)=>q.eq("sessionId",archive.sessionId).eq("status",status)).first()) return null;
  }
  // This reconstructed status is only used to suppress alerts for known
  // holds; it must never authorize deletion after historical links were lost.
  const hold=await archiveRetention(ctx,{...archive,status:"complete"});
  if(hold.status==="active-rental" || hold.status==="insurance-case" || hold.permanent ||
    (hold.status==="expires" && (hold.expiresAt===null || hold.expiresAt>now))) return null;
  return candidate.reason;
}

export const notifyLateInboxRetention = internalMutation({args:{archiveId:v.id("verification_archives")},handler:async(ctx,{archiveId})=>{
  const archive=await ctx.db.get(archiveId);
  const reason=archive && await lateDeletedInboxReviewReason(ctx,archive,Date.now());
  if(!archive || !reason) return false;
  await queueOwnerNotification(ctx,{eventKey:`late-verification-retention:${archive._id}`,kind:"verification_archive",accountId:archive.accountId,bookingId:archive.bookingId,title:"Verification history needs review",body:reason==="missing_completion" ? "A retained provider event has no completion time. Open this renter’s documents to review its history." : "A retained provider event needs review. Open this renter’s documents to review the rental and its cases."});
  return true;
}});

// Completed webhook payloads can contain the same personal information as
// the private archive. Keep the event row as a replay/deduplication tombstone,
// but remove its ciphertext only while its exact archive still has a current,
// expired retention decision. Never infer eligibility from a deleted archive:
// historical archives and events arriving after deletion remain protected
// until a separate evidence-based reconciliation can establish their history.
async function completedInboxPayloads(ctx:any, archive:any) {
  if (archive.source !== "didit" || archive.status !== "complete" || !archive.sessionId) return null;
  // An unresolved event could still alter the provider decision or require
  // archive reconciliation. Keep both the archive and all payloads until
  // the complete session sequence is settled.
  for (const status of ["pending","processing","failed"] as const) {
    const unresolved=await ctx.db.query("didit_webhook_inbox")
      .withIndex("by_session_status",(q:any)=>q.eq("sessionId",archive.sessionId).eq("status",status)).first();
    if(unresolved) return null;
  }
  const rows = await ctx.db.query("didit_webhook_inbox")
    .withIndex("by_session_status",(q:any)=>q.eq("sessionId",archive.sessionId).eq("status","done"))
    .take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
  if (rows.length > DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION) return null;
  return rows.filter((row:any)=>row.payloadPurgedAt === undefined);
}

export const purgeExpiredInboxPayload = internalMutation({
  args:{archiveId:v.id("verification_archives")},
  handler:async(ctx,{archiveId})=>{
    const now=Date.now();
    const archive=await ctx.db.get(archiveId);
    if(!archive || archive.source!=="didit" || archive.status!=="complete" || !archive.sessionId || !archive.accountId) return false;
    // A session shared by multiple archives is ambiguous even if one of them
    // has expired. Require one exact archive, and re-read that indexed range in
    // this transaction so a concurrent archive insert causes a retry.
    const sameSession=await ctx.db.query("verification_archives").withIndex("by_session",q=>q.eq("sessionId",archive.sessionId)).take(2);
    if(sameSession.length!==1 || sameSession[0]._id!==archive._id) return false;
    const booking=await ctx.db.get(archive.bookingId);
    if(!booking || booking.accountId!==archive.accountId || !await ctx.db.get(archive.accountId)) return false;
    if(archive.shadowId) {
      if(!archive.shadowAttemptId) return false;
      const shadow=await ctx.db.get(archive.shadowId);
      if(shadow && (shadow.bookingId!==archive.bookingId || shadow.accountId!==archive.accountId || shadow.sessionId!==archive.sessionId || shadow.attemptId!==archive.shadowAttemptId)) return false;
    }
    const retention=await archiveRetention(ctx,archive);
    if(retention.status!=="expires" || retention.permanent || retention.expiresAt===null || !Number.isSafeInteger(retention.expiresAt) || retention.expiresAt>now) return false;
    const rows=await completedInboxPayloads(ctx,archive);
    if(!rows || !rows.length) return false;
    const expectedVendor=archive.shadowId ? `dbc-proposal-${archive.shadowId}` : `dbc-booking-${archive.bookingId}`;
    const row=rows.find((event:any)=>event.vendorData===expectedVendor &&
      (event.sourceBookingId===undefined || event.sourceBookingId===archive.bookingId) &&
      Number.isSafeInteger(event.receivedAt) && event.receivedAt>0 &&
      Number.isSafeInteger(event.completedAt) && event.completedAt>=event.receivedAt && event.completedAt<=now-DOCUMENT_RETENTION_MS &&
      (!event.archiveRequired || event.archiveState==="captured"));
    if(!row || !Number.isSafeInteger(row.chunkCount) || row.chunkCount<1 || row.chunkCount>DIDIT_INBOX_MAX_CHUNKS) return false;
    const chunks=await ctx.db.query("didit_webhook_inbox_chunks").withIndex("by_inbox_ordinal",q=>q.eq("inboxId",row._id)).take(row.chunkCount+1);
    if(chunks.length!==row.chunkCount || chunks.some((chunk,ordinal)=>chunk.ordinal!==ordinal) || !validDiditInboxChunks(chunks.map(chunk=>chunk.ciphertext))) return false;
    for(const chunk of chunks) await ctx.db.delete(chunk._id);
    await ctx.db.patch(row._id,{payloadPurgedAt:now});
    // Each continuation rechecks rentals, cases and all bindings atomically.
    if(rows.length>1) await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeExpiredInboxPayload,{archiveId});
    return true;
  },
});

export const purgeExpired = internalMutation({ args: { generation:v.optional(v.number()) }, handler: async (ctx,args) => {
    if (!backgroundJobsEnabled()) return;
  let state = await ctx.db.query("verification_archive_sweeps").withIndex("by_key",q=>q.eq("key","retention")).unique();
  if (args.generation !== undefined && (!state || !state.active || state.generation !== args.generation)) return 0;
  if (args.generation === undefined && state?.active && state.updatedAt > Date.now() - 3600000) return 0;
  if (!state) {
    const id = await ctx.db.insert("verification_archive_sweeps",{key:"retention",active:true,generation:1,updatedAt:Date.now()});
    state = (await ctx.db.get(id))!;
  } else if (args.generation === undefined) {
    const generation=state.generation+1;
    await ctx.db.patch(state._id,{active:true,generation,updatedAt:Date.now(),...(!state.active?{cursor:undefined}:{})});
    state={...state,active:true,generation,...(!state.active?{cursor:undefined}:{})};
  }
  const page = await ctx.db.query("verification_archives").order("asc").paginate({cursor:state.cursor??null,numItems:25,maximumRowsRead:25});
  let removed = 0;
  for (const archive of page.page) {
    if (archive.status === "deleted") {
      const now=Date.now();
      if ((archive.latePayloadReviewAfter ?? 0)<=now && await lateDeletedInboxPayload(ctx,archive,now) &&
          !await ctx.db.query("admin_notifications").withIndex("by_event",q=>q.eq("eventKey",`late-verification-retention:${archive._id}`)).first()) {
        // Bound periodic work and avoid duplicate jobs while a known case is open.
        await ctx.db.patch(archive._id,{latePayloadReviewAfter:now+86400000});
        await ctx.scheduler.runAfter(0,internal.verificationArchive.notifyLateInboxRetention,{archiveId:archive._id});
      }
      continue;
    }
    const retention = await archiveRetention(ctx, archive);
    if (retention.permanent) continue;
    if ("missingRentalClosure" in retention && retention.missingRentalClosure) {
      await queueOwnerNotification(ctx, { eventKey: `verification-retention-closure:${archive._id}`, kind: "verification_archive", ...(archive.accountId ? { accountId: archive.accountId } : {}), bookingId: archive.bookingId, title: "Rental closure date needs review", body: "Verification documents are retained. Review the rental closure date before their retention can end." });
    }
    if ("invalidCaseClosure" in retention && retention.invalidCaseClosure) {
      await queueOwnerNotification(ctx, { eventKey: `verification-retention-case-closure:${archive._id}`, kind: "verification_archive", ...(archive.accountId ? { accountId: archive.accountId } : {}), bookingId: archive.bookingId, title: "Case closure date needs review", body: "Verification documents are retained. Review the case dates before their retention can end." });
    }
    if (retention.status === "active-rental" || retention.status === "insurance-case") {
      if (archive.retentionReviewStartedAt !== undefined) await ctx.db.patch(archive._id, { retentionReviewStartedAt: undefined });
      continue;
    }
    if (retention.status === "unknown-closure" && "reviewWindowEligible" in retention && !retention.reviewWindowEligible && archive.retentionReviewStartedAt !== undefined) {
      await ctx.db.patch(archive._id, { retentionReviewStartedAt: undefined });
    }
    if ("reviewWindowEligible" in retention && retention.reviewWindowEligible && retention.reviewStartedAt === null) {
      await ctx.db.patch(archive._id, { retentionReviewStartedAt: Date.now() });
      continue;
    }
    const dueForDeletion = retention.status === "expires" || (retention.status === "unknown-closure" && retention.reviewWindowEligible);
    if (!dueForDeletion || retention.expiresAt === null || !Number.isFinite(retention.expiresAt) || retention.expiresAt > Date.now()) continue;
    if (archive.source === "didit" && archive.status === "complete") {
      const inboxPayloads = await completedInboxPayloads(ctx,archive);
      // Keep the archive (and its live retention calculation) until every
      // completed payload is purged; unknown or oversized histories fail closed.
      if (!inboxPayloads || inboxPayloads.length) {
        if (inboxPayloads?.length) await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeExpiredInboxPayload,{archiveId:archive._id});
        continue;
      }
    }
    const documents = await ctx.db.query("verification_documents").withIndex("by_archive", q => q.eq("archiveId", archive._id)).collect();
    for (const document of documents) await deletePrivateFile(ctx,document.storageId);
    await ctx.db.patch(archive._id, { status: "deleted", deletedAt: Date.now(), error: undefined, retentionHoldReason: undefined, retentionReviewStartedAt: undefined, supplementalStatus:undefined,supplementalDueAt:undefined,supplementalLeaseUntil:undefined });
    if (archive.source !== "drone") {
      const sources = await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",archive.bookingId)).take(101);
      if (sources.length <= 100 && sources.every(source=>source._id===archive._id || source.status==="deleted")) {
        const link=await ctx.db.query("verification_archive_links").withIndex("by_source_booking",q=>q.eq("sourceBookingId",archive.bookingId)).first();
        if(link)await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeArchiveLinks,{sourceBookingId:archive.bookingId});
      }
    }
    removed++;
  }
  const nextGeneration=state.generation+1;
  await ctx.db.patch(state._id,{active:!page.isDone,generation:nextGeneration,cursor:page.isDone?undefined:page.continueCursor,updatedAt:Date.now()});
  if(!page.isDone)await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeExpired,{generation:nextGeneration});
  return removed;
} });
export const purgeArchiveLinks = internalMutation({args:{sourceBookingId:v.id("bookings")},handler:async(ctx,{sourceBookingId})=>{
  const sources=await ctx.db.query("verification_archives").withIndex("by_booking",q=>q.eq("bookingId",sourceBookingId)).take(101);
  if(!sources.length||sources.length>100||sources.some(source=>source.status!=="deleted"))return;
  // An earlier rejected or failed session may never have produced an archive.
  // Its payload still belongs to this booking and needs the same reuse history.
  if (await ctx.db.query("didit_webhook_inbox").withIndex("by_source_booking",q=>q.eq("sourceBookingId",sourceBookingId)).first()) return;
  if (await ctx.db.query("didit_webhook_inbox").withIndex("by_vendor",q=>q.eq("vendorData",`dbc-booking-${sourceBookingId}`)).first()) return;
  const shadows = await ctx.db.query("didit_shadow_verifications").withIndex("by_booking",q=>q.eq("bookingId",sourceBookingId)).take(31);
  if (shadows.length > 30) return;
  for (const shadow of shadows) {
    if (await ctx.db.query("didit_webhook_inbox").withIndex("by_vendor",q=>q.eq("vendorData",`dbc-proposal-${shadow._id}`)).first()) return;
  }
  // Old proposal events predate sourceBookingId. A deleted shadow makes its
  // owner unknowable, so no booking's reuse links can safely be discarded.
  // Bind verifiable events in bounded batches to avoid a permanent global hold
  // merely because the legacy backlog is large. Never guess a missing binding.
  const legacy = await ctx.db.query("didit_webhook_inbox").withIndex("by_source_vendor",q=>q.eq("sourceBookingId",undefined).gte("vendorData","dbc-proposal-").lt("vendorData","dbc-proposal.")).take(31);
  let sourceHasLegacyEvent = false;
  for (const event of legacy.slice(0,30)) {
    const shadowId = ctx.db.normalizeId("didit_shadow_verifications",event.vendorData.slice("dbc-proposal-".length));
    const shadow = shadowId ? await ctx.db.get(shadowId) : null;
    const booking = shadow ? await ctx.db.get(shadow.bookingId) : null;
    if (!shadow || !booking || !shadow.sessionId || shadow.sessionId !== event.sessionId) return;
    await ctx.db.patch(event._id,{sourceBookingId:shadow.bookingId});
    if (shadow.bookingId === sourceBookingId) sourceHasLegacyEvent = true;
  }
  if (legacy.length > 30) {
    await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeArchiveLinks,{sourceBookingId});
    return;
  }
  if (sourceHasLegacyEvent) return;
  // Replay payloads can outlive the private document archive, including when
  // delivery or reconciliation is still unresolved. Keep the reuse history
  // needed to associate them with later rentals and their open cases. A
  // missing session binding must also fail closed. Event tombstones remain
  // after payload cleanup, so this is deliberately conservative until replay
  // retention has its own durable binding and cleanup lifecycle.
  for (const source of sources) {
    if (source.source === "drone") continue;
    if (!source.sessionId) return;
    const inbox = await ctx.db.query("didit_webhook_inbox")
      .withIndex("by_session_time", q => q.eq("sessionId", source.sessionId)).first();
    if (inbox) return;
  }
  const links=await ctx.db.query("verification_archive_links").withIndex("by_source_booking",q=>q.eq("sourceBookingId",sourceBookingId)).take(100);
  for(const link of links)await ctx.db.delete(link._id);
  if(links.length===100)await ctx.scheduler.runAfter(0,internal.verificationArchive.purgeArchiveLinks,{sourceBookingId});
}});

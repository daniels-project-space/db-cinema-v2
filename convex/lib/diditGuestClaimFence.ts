import type { Doc } from "../_generated/dataModel";

export async function recordGuestDiditFence(ctx:any,accountId:any,bookingId:any) {
  const existing=await ctx.db.query("didit_guest_claim_fences").withIndex("by_account_booking",(q:any)=>q.eq("accountId",accountId).eq("bookingId",bookingId)).unique();
  if(!existing)await ctx.db.insert("didit_guest_claim_fences",{accountId,bookingId,createdAt:Date.now()});
}

export async function guestDiditConflict(ctx:any,account:any,exceptBookingId:any,prune=false,ignoreCompletedApproval=false) {
  const unresolved=async (booking:any)=>{
    if (diditNoHandoverSourceRetired(booking)) return false;
    let archivedApproval=false;
    if (booking.idVerifyStatus==="verified" && booking.accountId===account._id &&
        Number.isSafeInteger(booking.idVerifiedAt) && booking.idVerifiedAt>0 && booking.idVerifiedAt<=Date.now() &&
        booking.verificationProvider==="didit" && booking.idVerificationSource==="didit" &&
        booking.diditSessionId && booking.verificationReuseBlockedSessionId!==booking.diditSessionId &&
        ["identity","selfie","address"].every(key=>booking.verificationChecks?.[key]==="approved") &&
        await verificationReuseOwnerMatches(ctx,booking)) {
      try { await assertVerificationArchive(ctx,booking); archivedApproval=true; } catch {}
    }
    return booking.diditCreationUnknown===true||!!booking.diditRecoveredUnusedSessionId||
      booking.diditReviewClaim?.decision==="renter-resubmit"&&booking.diditReviewClaim.outcomeUnknown===true||
      !!booking.diditSessionClaim&&(booking.diditSessionClaim.protocolVersion!==1||booking.diditSessionClaim.leaseUntil>Date.now())||
      !!booking.diditSessionId&&(!["verified","rejected","canceled"].includes(booking.idVerifyStatus??"required")||
        booking.idVerifyStatus==="verified"&&!archivedApproval&&!ignoreCompletedApproval);
  };
  const fences=await ctx.db.query("didit_guest_claim_fences").withIndex("by_account",(q:any)=>q.eq("accountId",account._id)).take(51);
  for(const fence of fences.slice(0,50)){
    const booking=await ctx.db.get(fence.bookingId);
    if(!booking||booking.accountId!==account._id){if(prune)await ctx.db.delete(fence._id);continue;}
    if(!await unresolved(booking)){if(prune)await ctx.db.delete(fence._id);continue;}
    if(booking._id!==exceptBookingId)return booking._id;
  }
  if(fences.length>50)return "overflow";
  for(const status of ["pending_verification","confirmed","active"]){
    const bookings=await ctx.db.query("bookings").withIndex("by_account_guest_didit_status",(q:any)=>q.eq("accountId",account._id).eq("accountAccessRequired",true).eq("verificationProvider","didit").eq("status",status)).take(51);
    for(const booking of bookings.slice(0,50)){
      if(booking.accountAccessRequired!==true||booking.verificationProvider!=="didit"||!await unresolved(booking))continue;
      if(prune)await recordGuestDiditFence(ctx,account._id,booking._id);
      if(booking._id!==exceptBookingId)return booking._id;
    }
    if(bookings.length>50)return "overflow";
  }
  return null;
}
import { assertVerificationArchive } from "../verificationArchive";
import { verificationReuseOwnerMatches, verificationReuseTargetAttested } from "./verificationReuse";
import { verificationBookingOpen, verificationWindowClosed } from "../../shared/verificationProgress";
import { hasValidPaidCheckoutTimestamp } from "../../shared/renterRentalActionGate";
import { guestVerificationReuseEnabled } from "./diditRollout";
import { noHandoverClosureBlocksRentalTransition } from "./noHandoverClosureFence";

export function diditNoHandoverSourceRetired(source: Doc<"bookings"> | null, sessionId?: string) {
  const proof = source?.noHandoverClosureFence?.evidence;
  return !!source && !!proof && !!source.diditSessionId && source.diditSessionId === proof.providerSessionId &&
    (sessionId === undefined || sessionId === source.diditSessionId) &&
    !source.diditCreationUnknown && !source.diditRecoveredUnusedSessionId && !source.diditSessionClaim && !source.diditReviewClaim;
}

export async function activeDiditClaimCompetes(ctx: any, account: Doc<"accounts">, bookingId: Doc<"bookings">["_id"]) {
  const active = account.activeDiditVerification;
  if (!active || active.bookingId === bookingId) return false;
  if (!active.sessionId) return true;
  const source = await ctx.db.get(active.bookingId);
  return source?.accountId !== account._id || !diditNoHandoverSourceRetired(source, active.sessionId);
}

export const DIDIT_SOURCE_SCAN_INCOMPLETE = Symbol("didit-source-scan-incomplete");
export const ACTIVE_DIDIT_VERIFICATION_STATES = ["required","processing","requires_input","manual_review"] as const;
// Rejected is queried separately because only an uncertain renter-resubmit
// remains an active source; ordinary completed rejections must not block.
const DIDIT_SOURCE_SCAN_STATES = [...ACTIVE_DIDIT_VERIFICATION_STATES,"rejected"] as const;

export function paidVerificationSourceOpen(source:any,accountId:any,now:number,attestedGuest=false) {
  return !!source && source.accountId===accountId && (source.accountAccessRequired===false || attestedGuest && source.accountAccessRequired===true) &&
    source.verificationProvider==="didit" && verificationBookingOpen(source.status) && !noHandoverClosureBlocksRentalTransition(source) &&
    ((["pending_verification","confirmed"].includes(source.status) && ACTIVE_DIDIT_VERIFICATION_STATES.some(status=>status===(source.idVerifyStatus??"required"))) ||
      source.idVerifyStatus==="verified" && source.idVerificationSource==="didit" ||
      source.idVerifyStatus==="rejected" && source.diditReviewClaim?.decision==="renter-resubmit" && source.diditReviewClaim.outcomeUnknown===true) &&
    hasValidPaidCheckoutTimestamp(source, now) &&
    !source.cancellationDecision && !source.returnDecision && !verificationWindowClosed(source,now) &&
    source.idVerificationSource!=="manual" && source.diditManualDecisionAt==null &&
    (!source.diditSessionId || source.verificationReuseBlockedSessionId!==source.diditSessionId);
}

/** A stored dependency may survive a source lease or session replacement. */
export async function linkedPaidDiditSourceOpen(ctx: any, source: Doc<"bookings">, account: Doc<"accounts">, now: number) {
  const guest = source.accountAccessRequired === true && guestVerificationReuseEnabled();
  if (!paidVerificationSourceOpen(source, account._id, now, guest) ||
      guest && !await verificationReuseTargetAttested(ctx, source)) return false;
  if (guest && source.idVerifyStatus === "verified") {
    try { await assertVerificationArchive(ctx, source); return false; } catch {}
  }
  const active = account.activeDiditVerification;
  if (source.diditSessionId) return !active?.sessionId || active.sessionId === source.diditSessionId;
  if (guest) {
    const claim = source.diditSessionClaim;
    return source.diditCreationUnknown === true || !!source.diditRecoveredUnusedSessionId ||
      (!!claim && (claim.protocolVersion !== 1 || claim.leaseUntil > now));
  }
  const claim = active?.bookingId === source._id ? active : null;
  return source.diditCreationUnknown === true || !!source.diditRecoveredUnusedSessionId ||
    (!!claim && !claim.sessionId && typeof claim.claimId === "string" &&
      Number.isSafeInteger(claim.leaseUntil) && claim.leaseUntil! > now);
}

/** Recover an account's in-flight paid Didit source when the account-level
 * pointer is absent or stale. Every probe is indexed and capped; overflow is
 * deliberately distinguishable so callers fail closed. */
export async function findActiveDiditSource(ctx:any,accountId:any,now=Date.now(),exceptBookingId?:any) {
  for(const bookingStatus of ["pending_verification","confirmed"] as const) for(const status of DIDIT_SOURCE_SCAN_STATES) {
    const rows=await ctx.db.query("bookings").withIndex("by_account_verification_review",(q:any)=>
      q.eq("accountId",accountId).eq("idVerifyStatus",status).eq("verificationProvider","didit").eq("status",bookingStatus))
      .order("desc").take(51);
    const source=rows.find((row:any)=>row._id!==exceptBookingId && !!row.diditSessionId && paidVerificationSourceOpen(row,accountId,now));
    if(source)return source;
    if(rows.length===51)return DIDIT_SOURCE_SCAN_INCOMPLETE;
  }
  return null;
}

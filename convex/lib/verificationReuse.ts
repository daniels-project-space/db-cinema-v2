import { postRentalMessage } from "./rentalChat";
import { accountForRental, belongsToRentalAccount, hasVerifiedRentalEmail } from "./rentalAccount";
import { internal } from "../_generated/api";
import { LEO_SUPPORT_PHONE } from "./pickupLocation";
import { renterVerificationNote, verificationPickupIssue, verificationExpired, verificationValidUntil, VERIFICATION_APPROVAL_EXPIRED_NOTE } from "../../shared/verificationProgress";
import { rentalVerificationSourceAllowed, renterRentalActionReadyWithSource } from "./renterRentalActionGate";
import { WATERSTONES_MAP_URL } from "./pickupMap";
import { diditProviderStatusAllowsApproval, hasValidPaidCheckoutTimestamp } from "../../shared/renterRentalActionGate";
import { verificationPickupInstants } from "../../shared/rentalWindow";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";
import { verificationSourceReady } from "./verificationSourceFence";
import { diditDeclineChatGuidance } from "../../shared/diditAutoAudit";
import { customerDiditFailureNote, DIDIT_GENERIC_RESUBMISSION_NOTE, diditAddressMismatchNotes, needsDiditSessionRestart } from "../../shared/diditFailureReason";

/** Rental risk policy, separate from a Collective membership badge. */
export const VERIFICATION_REUSE_DAYS = 90;
export function diditSourceRotationPending(source:any,account:any){
  const claim=account?.activeDiditVerification;
  return !!source?.diditCreationUnknown || !!source?.diditSessionClaim ||
    !!(claim?.bookingId===source?._id && claim.claimId && !claim.sessionId);
}
export function verificationDetail(value: unknown) {
  return typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ") : "";
}
export async function verificationReuseIdentityDigest(booking:any,recipientEmail:string) {
  const bytes=new TextEncoder().encode(JSON.stringify([verificationDetail(booking.agreementName),verificationDetail(booking.billingAddress),verificationDetail(booking.guestEmail),verificationDetail(recipientEmail)]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(byte=>byte.toString(16).padStart(2,"0")).join("");
}
export async function verificationReuseOwnerMatches(ctx:any,booking:any) {
  if(!booking?.accountId)return false;
  const account=await ctx.db.get(booking.accountId);
  if(!account || account.blockedAt!=null || !hasVerifiedRentalEmail(account) || !belongsToRentalAccount(booking,account))return false;
  if(SOURCE_LEVEL_FENCE_READY)return true;
  if(booking.accountAccessRequired===false)return true;
  return verificationDetail(account.email)===verificationDetail(booking.guestEmail) &&
    !!verificationDetail(account.name) && verificationDetail(account.name)===verificationDetail(booking.agreementName);
}
export async function verificationReuseTargetAttested(ctx:any,booking:any) {
  if (!booking?.accountId) return false;
  const account=await ctx.db.get(booking.accountId);
  if (!account || account.blockedAt!=null || !hasVerifiedRentalEmail(account) || !belongsToRentalAccount(booking,account)) return false;
  if (booking.accountAccessRequired===false) return true;
  return booking.accountAccessRequired===true && Number.isSafeInteger(booking.accountAccessEmailVerifiedAt) && booking.accountAccessEmailVerifiedAt>0 &&
    hasValidPaidCheckoutTimestamp(booking) &&
    !!verificationDetail(account.email) && verificationDetail(account.email)===verificationDetail(booking.guestEmail) &&
    (SOURCE_LEVEL_FENCE_READY || !!verificationDetail(account.name) && verificationDetail(account.name)===verificationDetail(booking.agreementName));
}
async function activeAccountVerificationSourceMatches(ctx:any,account:any,record:any,name:string) {
  if (!record?.sourceBookingId || !Number.isSafeInteger(record.verifiedAt) || !SOURCE_LEVEL_FENCE_READY && record.name !== name) return false;
  const source=await ctx.db.get(record.sourceBookingId);
  return !!source && verificationRecordMatchesSource(record,source) && source.accountId===account._id &&
    source.idVerificationSource==="didit" && source.idVerifyStatus==="verified" &&
    !!source.diditSessionId && source.verificationReuseBlockedSessionId!==source.diditSessionId &&
    ["identity","selfie","address"].every(key=>source.verificationChecks?.[key]==="approved") &&
    await verificationReuseOwnerMatches(ctx,source) && (!SOURCE_LEVEL_FENCE_READY || await verificationSourceReady(ctx,source));
}
export function validReuse(record: any, booking: any, now = Date.now(), pickupInstants = verificationPickupInstants(booking)) {
  const expiresAt = verificationValidUntil(record);
  return !!record && Number.isSafeInteger(record.verifiedAt) && record.verifiedAt > 0 && record.verifiedAt <= now && Array.isArray(pickupInstants) && pickupInstants.length > 0 &&
    expiresAt != null && pickupInstants.every((instant: number) => Number.isSafeInteger(instant) && expiresAt > instant) && expiresAt > now &&
    (SOURCE_LEVEL_FENCE_READY || !!verificationDetail(booking.agreementName) && !!verificationDetail(booking.billingAddress) && !!verificationDetail(record.address) && record.name === verificationDetail(booking.agreementName));
}
export function verificationRecordMatchesSource(record: any, source: any) {
  return !!record && !!source && source.diditProviderPendingRevision == null && diditProviderStatusAllowsApproval(source.diditProviderStatus) && (!SOURCE_LEVEL_FENCE_READY || !source.verificationReuseRevocation) && record.sourceBookingId === source._id &&
    (typeof record.sourceSessionId === "string" && record.sourceSessionId === source.diditSessionId || !record.sourceSessionId && !source.diditLaterHandoverSourceId) &&
    Number.isSafeInteger(record.verifiedAt) && record.verifiedAt === source.idVerifiedAt &&
    (SOURCE_LEVEL_FENCE_READY || record.name === verificationDetail(source.agreementName) && record.address === verificationDetail(source.billingAddress)) &&
    source.verificationProvider === "didit";
}
export async function saveAccountDiditVerification(ctx: any, booking: any, verifiedAt: number, documentExpiresAt: number | undefined, checks: any, personKey: string | undefined, archiveAccess: {assertArchive: (ctx:any,booking:any)=>Promise<unknown>; hasIntegrity:(ctx:any,booking:any)=>Promise<boolean>}) {
  if (typeof archiveAccess?.assertArchive !== "function" || typeof archiveAccess?.hasIntegrity !== "function") throw Error("Verification archive checks are required.");
  if(SOURCE_LEVEL_FENCE_READY && !await verificationSourceReady(ctx,booking))return false;
  if (booking.diditProviderPendingRevision != null || !diditProviderStatusAllowsApproval(booking.diditProviderStatus) || !await verificationReuseOwnerMatches(ctx,booking) || booking.verificationProvider !== "didit" ||
      booking.idVerificationSource !== "didit" || booking.idVerifyStatus !== "verified" || !booking.diditSessionId ||
      booking.verificationReuseBlockedSessionId === booking.diditSessionId || !Number.isSafeInteger(verifiedAt) ||
      !Number.isSafeInteger(booking.idVerifiedAt) ||
      !["identity", "selfie", "address"].every(key => checks?.[key] === "approved" && booking.verificationChecks?.[key] === "approved") ||
      (documentExpiresAt != null && !Number.isFinite(documentExpiresAt))) return false;
  const name = verificationDetail(booking.agreementName), address = verificationDetail(booking.billingAddress);
  const approvedAt = booking.idVerifiedAt;
  const expiresAt = approvedAt + VERIFICATION_REUSE_DAYS * 86400000;
  if ((!SOURCE_LEVEL_FENCE_READY && (!name || !address)) || approvedAt <= 0 || approvedAt > Date.now() || expiresAt <= Date.now()) return false;
  const account = await ctx.db.get(booking.accountId);
  if (!account || account.blockedAt != null || !account.emailVerifiedAt || !SOURCE_LEVEL_FENCE_READY && (!account.name || verificationDetail(account.name) !== name)) return false;
  const current=account.rentalVerification;
  if ((current?.verifiedAt ?? 0) > approvedAt) return false;
  if ((SOURCE_LEVEL_FENCE_READY || current?.name === name) && (verificationValidUntil(current) ?? 0) > Date.now() &&
      await activeAccountVerificationSourceMatches(ctx,account,current,name)) {
    const existingSource = await ctx.db.get(current.sourceBookingId);
    if (await archiveAccess.hasIntegrity(ctx,existingSource)) return true;
    if (current.sourceBookingId === booking._id) return true;
    if (existingSource?.diditSessionId === booking.diditSessionId || approvedAt <= current.verifiedAt) return false;
  }
  if(current && current.verifiedAt===approvedAt && current.sourceBookingId!==booking._id)return false;
  if(current?.sourceBookingId===booking._id && current.name===name && current.address===address && current.verifiedAt===approvedAt && current.expiresAt===expiresAt)return true;
  if(current && current.sourceBookingId!==booking._id){
    const existingSource=await ctx.db.get(current.sourceBookingId);
    if(!existingSource?.diditSessionId || existingSource.diditSessionId===booking.diditSessionId)return false;
    try { await archiveAccess.assertArchive(ctx,booking); } catch { return false; }
  }
  await ctx.db.patch(account._id, { rentalVerification: { sourceBookingId: booking._id, sourceSessionId:booking.diditSessionId, name, address, verifiedAt: approvedAt, expiresAt } });
  if (account.privateVerificationPortraitConsentVersion) await ctx.scheduler.runAt(
    Math.max(Date.now(), approvedAt + 86400000), internal.privateVerificationPortrait.activate, { accountId: account._id });
  return true;
}
export function resubmissionChecksChanged(current: any, previous: any) {
  const keys = ['identity', 'selfie', 'address'] as const;
  return keys.some(key => (current?.[key] === 'requires_input') !== (previous?.[key] === 'requires_input'));
}
const RENTER_SUBSTITUTE_POLICY = "If someone else will rent, they must place their own booking using their own account and identity. They must be the renter; they cannot verify or book on your behalf, and normal checks still apply.";

export async function verificationUpdateMessage(ctx: any, bookingId: any, previous: string | undefined, status: string, previousResubmissionChecks?: any, previousRevision?: number, verificationGuidanceChanged = false) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || !["pending_verification", "confirmed", "active"].includes(booking.status)) return;
  if (status === "verified" && (booking.diditProviderPendingRevision != null || !await rentalVerificationSourceAllowed(ctx, booking))) return;
  const requestedChecks = ([['identity', 'photo ID'], ['selfie', 'selfie'], ['address', 'proof of address']] as const)
    .filter(([key]) => booking.verificationChecks?.[key] === 'requires_input');
  const concerningChecks = ([['identity', 'photo ID'], ['selfie', 'selfie'], ['address', 'proof of address']] as const)
    .filter(([key]) => ['requires_input', 'review', 'rejected'].includes(booking.verificationChecks?.[key]));
  const concernClass = (value: unknown) => value === 'requires_input' ? 'input' : value === 'review' ? 'review' : value === 'rejected' ? 'rejected' : 'none';
  const reviewConcernChanged = ['processing', 'requires_input', 'manual_review', 'rejected'].includes(status) && (['identity', 'selfie', 'address'] as const)
    .some(key => concernClass(booking.verificationChecks?.[key]) !== concernClass(previousResubmissionChecks?.[key]));
  if (previous === status && !verificationGuidanceChanged && !reviewConcernChanged && (status !== 'requires_input' || !resubmissionChecksChanged(booking.verificationChecks, previousResubmissionChecks))) {
    if (Number.isSafeInteger(previousRevision) && previousRevision! > 0 && Number.isSafeInteger(booking.verificationEvidenceRevision) && booking.verificationEvidenceRevision > previousRevision!) {
      const messages = await ctx.db.query("messages").withIndex("by_booking_verification_revision", (query: any) => query.eq("bookingId", bookingId).eq("meta.verificationRevision", previousRevision)).take(2);
      if (messages.length === 1 && messages[0].sender === "system" && messages[0].meta?.kind === "verification_update" && messages[0].meta?.status === status)
        await ctx.db.patch(messages[0]._id, { meta: { ...messages[0].meta, verificationRevision: booking.verificationEvidenceRevision } });
    }
    return;
  }
  if (status === "verified" && verificationExpired(booking)) return;
  const account = await accountForRental(ctx, booking);
  if (!account) return;
  const text: Record<string, string> = {
    processing: booking.status === "confirmed" && Number.isSafeInteger(booking.paidConfirmedAt) && booking.paidConfirmedAt > 0
      ? "Your booking and payment are unchanged. Continue verification; handover requires Didit approval."
      : hasValidPaidCheckoutTimestamp(booking)
        ? "Your booking is paid. Continue verification below; the rental is not confirmed until Didit approves it."
        : "Continue verification below. Your rental is not confirmed until payment and verification are complete.",
    verified: "Your identity and address verification is approved for this rental.",
    manual_review: "Your verification is awaiting a team review. We will post the decision here; handover requires approval.",
    requires_input: "More verification information is needed. Open verification in your account and follow Didit's instructions before handover.",
    rejected: "Your verification was not approved, so this rental is not ready for collection. Please contact the team here to discuss the outcome. " + RENTER_SUBSTITUTE_POLICY,
  };
  if (!text[status]) return;
  let message=text[status];
  if (status === 'processing' && concerningChecks.length) {
    const rejected = concerningChecks.filter(([key]) => booking.verificationChecks?.[key] === 'rejected');
    const needsReview = concerningChecks.filter(([key]) => booking.verificationChecks?.[key] === 'review');
    const needsInput = concerningChecks.filter(([key]) => booking.verificationChecks?.[key] === 'requires_input');
    const updates = [
      rejected.length ? `Didit did not approve your ${rejected.map(([, label]) => label).join(', ')}.` : '',
      needsReview.length ? `Didit is reviewing your ${needsReview.map(([, label]) => label).join(', ')}.` : '',
      needsInput.length ? `Open verification to update your ${needsInput.map(([, label]) => label).join(', ')}.` : '',
      rejected.length || needsReview.length ? "We'll update you here when there is a decision." : "We'll update you when Didit finishes.",
    ];
    message = updates.filter(Boolean).join(' ');
  }
  if (status === 'requires_input' && requestedChecks.length) {
    message = `Didit needs an update to your ${requestedChecks.map(([, label]) => label).join(', ')}. Open verification to continue before handover.`;
  }
  if (status === 'requires_input') {
    const teamChecks = concerningChecks.filter(([key]) => ['review', 'rejected'].includes(booking.verificationChecks?.[key]));
    if (teamChecks.length) message += ` The team also needs to review your ${teamChecks.map(([, label]) => label).join(', ')}.`;
  }
  if (status === 'manual_review' && concerningChecks.length) {
    message = `Didit has flagged your ${concerningChecks.map(([, label]) => label).join(', ')}. Your verification is awaiting a team review. We will post the decision here; handover requires approval.`;
  }
  if (status === "manual_review" && booking.verificationNote === diditAddressMismatchNotes.manual_review)
    message = diditAddressMismatchNotes.manual_review;
  const rejectedChecks = concerningChecks.filter(([key]) => booking.verificationChecks?.[key] === 'rejected');
  if (status === 'rejected' && rejectedChecks.length) {
    message = `Didit did not approve your ${rejectedChecks.map(([, label]) => label).join(', ')}, so this rental is not ready for collection. Please contact the team here to discuss the outcome. If someone else will rent, they must place their own booking using their own account and identity. They must be the renter; they cannot verify or book on your behalf, and normal checks still apply.`;
  }
  const retryUrl = (process.env.APP_URL ?? "https://dbcinemarentals.com") + "/account/verification/" + encodeURIComponent(String(bookingId));
  const declineGuidance = status === 'rejected' ? diditDeclineChatGuidance(booking.verificationNote, retryUrl) : null;
  if (declineGuidance) message = declineGuidance + " " + RENTER_SUBSTITUTE_POLICY;
  let pickupMapUrl: string | undefined;
  let supportPhone: string | undefined;
  let handoverMode: "pickup" | "delivery" | undefined;
  let pickupIssue: "unknown" | "expires" | null = null;
  if(status==="verified"){
    pickupIssue = ["pending_verification", "confirmed"].includes(booking.status) ? verificationPickupIssue(booking) : null;
    if (pickupIssue) {
      const bookingState = booking.status === "pending_verification" ? "Your rental is not confirmed" : "Your booking and payment are unchanged";
      message = pickupIssue === "unknown" ? `Didit approved your documents, but we cannot confirm that verification covers pickup. ${bookingState}; please contact the team.` : `Didit approved your documents, but this approval expires before pickup. ${bookingState}; you will need to verify again closer to pickup.`;
    } else {
    const handoverReady = await renterRentalActionReadyWithSource(ctx,booking);
    if (handoverReady) {
      handoverMode = booking.fulfilment === "pickup" ? "pickup" : "delivery";
      if(booking.fulfilment==="pickup"){
        pickupMapUrl = WATERSTONES_MAP_URL;
        message = "Verification approved. Your pickup map and support contact are below.";
      } else {
        message = "Verification approved. Your support contact is below.";
      }
      supportPhone = LEO_SUPPORT_PHONE;
    } else {
      message += booking.status === "pending_verification"
        ? " We’re checking the rental now and will post collection details here once it is confirmed."
        : " Collection details will appear here once any remaining handover steps are complete.";
    }
    }
  }
  const restartNote = status === "requires_input" && needsDiditSessionRestart(booking.verificationNote) ? booking.verificationNote : null;
  const renewalNote = status === "requires_input" && booking.verificationNote === VERIFICATION_APPROVAL_EXPIRED_NOTE
    ? VERIFICATION_APPROVAL_EXPIRED_NOTE : null;
  const resubmissionNote = status === "requires_input" ? renterVerificationNote(booking.verificationNote, status) : null;
  const failureNote = status === "rejected" ? customerDiditFailureNote(booking.verificationNote) : resubmissionNote;
  if (restartNote || renewalNote) message = restartNote ?? renewalNote ?? message;
  else if (resubmissionNote && resubmissionNote !== DIDIT_GENERIC_RESUBMISSION_NOTE) message = `${resubmissionNote} ${message}`;
  await postRentalMessage(ctx, { accountId: account._id, bookingId, sender: "system", text: message, meta: { kind: "verification_update", status, ...(failureNote ? { failureNote } : {}), ...(Number.isSafeInteger(booking.verificationEvidenceRevision) && booking.verificationEvidenceRevision > 0 ? { verificationRevision: booking.verificationEvidenceRevision } : {}), ...(pickupIssue ? { pickupIssue } : {}), ...(pickupMapUrl ? { pickupMapUrl } : {}), ...(supportPhone ? { supportPhone } : {}), ...(handoverMode ? { handoverMode } : {}) } });
}

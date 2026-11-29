import { diditSourceRotationPending, validReuse, verificationDetail, verificationRecordMatchesSource, verificationReuseOwnerMatches } from "./verificationReuse";
import { assertVerificationArchive, verificationArchiveHasIntegrity } from "../verificationArchive";
import { verificationValidUntil } from "../../shared/verificationProgress";
import { hasVerifiedRentalEmail } from "./rentalAccount";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";
import { verificationSourceReady } from "./verificationSourceFence";

export async function accountVerificationReady(ctx:any,account:any,name=account?.name,address=account?.address,starts=[Date.now()]){
  const record=account?.rentalVerification;
  const expiresAt=record?verificationValidUntil(record):null;
  if(!account||account.blockedAt!=null||!hasVerifiedRentalEmail(account)||!record||expiresAt==null||!Array.isArray(starts)||!starts.length||starts.length>100||
    !validReuse(record,{agreementName:name,billingAddress:address},Date.now(),starts))return null;
  const sourceId=ctx.db.normalizeId("bookings",record.sourceBookingId);if(!sourceId)return null;
  const source=await ctx.db.get(sourceId);
  if(!source||diditSourceRotationPending(source,account)||!verificationRecordMatchesSource(record,source)||source.accountId!==account._id||!await verificationReuseOwnerMatches(ctx,source)||source.idVerifyStatus!=="verified"||source.idVerificationSource!=="didit"||!source.diditSessionId||source.verificationReuseBlockedSessionId===source.diditSessionId||!["identity","selfie","address"].every(key=>source.verificationChecks?.[key]==="approved"))return null;
  if(SOURCE_LEVEL_FENCE_READY && !await verificationSourceReady(ctx,source))return null;
  try{const proofExpiresAt=await assertVerificationArchive(ctx,source);if(!proofExpiresAt)return null;return {expiresAt,proofExpiresAt:Math.min(expiresAt,proofExpiresAt)};}catch{return null}
}

export async function accountVerificationBadge(ctx:any,account:any){
  const record=account?.rentalVerification;
  const expiresAt=record?verificationValidUntil(record):null;
  if(!account||account.blockedAt!=null||!hasVerifiedRentalEmail(account)||!record||!Number.isSafeInteger(record.verifiedAt)||record.verifiedAt<=0||record.verifiedAt>Date.now()||expiresAt==null||expiresAt<=Date.now())return null;
  const sourceId=ctx.db.normalizeId("bookings",record.sourceBookingId);if(!sourceId)return null;
  const source=await ctx.db.get(sourceId);
  if(!source||diditSourceRotationPending(source,account)||!verificationRecordMatchesSource(record,source)||source.accountId!==account._id||source.idVerificationSource!=="didit"||source.idVerifyStatus!=="verified"||!["identity","selfie","address"].every(key=>source.verificationChecks?.[key]==="approved")||!source.diditSessionId||source.verificationReuseBlockedSessionId===source.diditSessionId||verificationValidUntil(source)!==expiresAt||!SOURCE_LEVEL_FENCE_READY&&verificationDetail(account.name)!==record.name||!await verificationReuseOwnerMatches(ctx,source))return null;
  if(SOURCE_LEVEL_FENCE_READY && !await verificationSourceReady(ctx,source))return null;
  if(!await verificationArchiveHasIntegrity(ctx,source))return null;
  return {expiresAt};
}

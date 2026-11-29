import { verificationValidUntil } from "./verificationPickupValidity";

type Archive = { status: string; copiesReady: boolean; source?: string; readProofExpiresAt: number | null; retention: { expiresAt: number | null; viewable: boolean; status: string; permanent?: boolean }; documents: { kind: string; available: boolean }[] };
/** Approval, provider document expiry and archive retention are separate facts. */
export function documentReadiness(archives: Archive[], verified: boolean, verificationExpiresAt: number | null, now: number) {
  const usable = archives.filter(a => a.status !== "deleted" && a.retention.viewable && (a.retention.expiresAt === null || a.retention.expiresAt > now));
  const saved = (kind: "identity" | "address") => usable.some(a => a.status === "complete" && a.copiesReady && (a.source === "drone" || (a.readProofExpiresAt !== null && a.readProofExpiresAt > now)) && a.documents.some(d => d.available && (kind === "address" ? d.kind.startsWith("address-") : d.kind.startsWith("identity-"))));
  const expiryKnown = Number.isSafeInteger(verificationExpiresAt) && verificationExpiresAt! > 0;
  const approved = verified && expiryKnown && verificationExpiresAt! > now;
  const approval = !verified ? "Awaiting approval" : !expiryKnown ? "Approval validity unknown" : !approved ? "Expired approval" : verificationExpiresAt! - now <= 7 * 86400000 ? "Approval expiring soon" : "Approved";
  const expiry = usable.map(a => a.retention.expiresAt).filter((at): at is number => at !== null).sort((a,b)=>a-b)[0] ?? null;
  return { approved, approval, identitySaved: saved("identity"), addressSaved: saved("address"),
    archiveExpiry: expiry, daysLeft: expiry === null ? null : Math.ceil((expiry - now) / 86400000),
    protectedArchive: usable.some(a => ["active-rental", "insurance-case"].includes(a.retention.status)),
    ready: approved && saved("identity") && saved("address") };
}
export function verificationExpiryForDocumentReadiness(booking: { idVerifyStatus?: string | null; idVerificationSource?: string | null; verificationProvider?: string | null; idVerifiedAt?: number | null; diditProviderPendingRevision?: number | null; verificationChecks?: Record<string, string> | null }, now = Date.now(), reuseSourceVerified = false) {
  if (booking.idVerifyStatus !== "verified" || !(booking.idVerificationSource === "didit" || booking.idVerificationSource === "reused_didit" && reuseSourceVerified) || booking.verificationProvider !== "didit" || booking.diditProviderPendingRevision != null || !Number.isSafeInteger(booking.idVerifiedAt) || booking.idVerifiedAt! <= 0 || booking.idVerifiedAt! > now || !["identity", "selfie", "address"].every(key => booking.verificationChecks?.[key] === "approved")) return null;
  return verificationValidUntil(booking);
}

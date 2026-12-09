import { isPickupHoldPolicyVersion } from "./pickupSecurity";
import { isSavedCardRental } from "./savedCardSecurity";
import { dateLabel, londonRentalInstant, verificationPickupInstants } from "./rentalWindow";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp, hasValidPaidConfirmationTimestamp } from "./renterRentalActionGate";
import { verificationCoversPickups, verificationValidUntil } from "./verificationPickupValidity";
import { projectDiditAddressMismatchNote } from "./diditFailureReason";
export { verificationCoversPickups, verificationValidUntil } from "./verificationPickupValidity";
export const VERIFICATION_FEATURES = ["identity", "selfie", "address"] as const;
export function validDiditEventTimestamp(value: unknown, now = Date.now()): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= now + 300_000;
}
export function validDiditDecisionTimestamp(value: unknown, now = Date.now()): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= now;
}
export type VerificationCheck = "waiting" | "processing" | "approved" | "requires_input" | "review" | "rejected";
export type VerificationChecks = Record<(typeof VERIFICATION_FEATURES)[number], VerificationCheck>;
export function verificationChecksApproved(checks?: Record<string, string> | null) {
  return VERIFICATION_FEATURES.every(key => checks?.[key] === "approved");
}
export function verificationReuseEligibleStatus(booking: {idVerifyStatus?:string|null;verificationChecks?:Record<string,string>|null;verificationProvider?:string|null;idVerificationSource?:string|null;idVerifiedAt?:number|null}) {
  if (["required", "processing", "requires_input", "manual_review", "rejected"].includes(booking.idVerifyStatus ?? "required")) return true;
  if (booking.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" &&
      verificationChecksApproved(booking.verificationChecks) && booking.idVerifiedAt == null) return false;
  return booking.idVerifyStatus === "verified" && !hasBookingDiditApproval(booking) &&
    !VERIFICATION_FEATURES.some(key => ["requires_input", "review", "rejected"].includes(booking.verificationChecks?.[key] ?? ""));
}
const VERIFICATION_START_GRACE_MS = 2 * 60 * 60 * 1000;
const validRentalClock = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function hasValidVerificationLateOverride(booking: {verificationLateOverrideAt?:number|null}, now = Date.now()) {
  return Number.isSafeInteger(booking.verificationLateOverrideAt) && booking.verificationLateOverrideAt! > 0 && booking.verificationLateOverrideAt! <= now;
}

export function verificationDeadlineAt(booking: {
  lineItems?: { start: number; pickupTime?: string | null }[];
  pickupTime?: string | null;
}) {
  if (!Array.isArray(booking.lineItems) || !booking.lineItems.length) return null;
  try {
    const lineDays = booking.lineItems.map(line => dateLabel(line.start));
    const earliestStart = Math.min(...lineDays);
    const earliestLines = booking.lineItems.filter((_, index) => lineDays[index] === earliestStart);
    const lineTimes = earliestLines.map(line => line.pickupTime === undefined ? booking.pickupTime : line.pickupTime);
    if (lineTimes.some(time => time != null && time !== "" && !validRentalClock(time))) return null;
    const pickupTime = lineTimes.length && lineTimes.every(validRentalClock)
      ? [...lineTimes].sort((left, right) => left.localeCompare(right))[0]
      : null;
    if (!pickupTime) return null;
    return londonRentalInstant(earliestStart, pickupTime) + VERIFICATION_START_GRACE_MS;
  } catch {
    return null;
  }
}

/** Only a provider approval time or archived reuse time can satisfy the cutoff.
 * Webhook delivery time is deliberately not accepted as evidence of when Didit decided. */
export function diditApprovalWithinVerificationWindow(booking: {
  lineItems?: { start: number; pickupTime?: string | null }[];
  pickupTime?: string | null;
  verificationLateOverrideAt?: number | null;
}, approvalAt: number | null | undefined, now = Date.now()) {
  const deadline = verificationDeadlineAt(booking);
  if (deadline === null) return false;
  if (!Number.isSafeInteger(approvalAt) || (approvalAt ?? 0) <= 0 || (approvalAt ?? 0) > now) return false;
  if (hasValidVerificationLateOverride(booking, now)) return true;
  return (approvalAt ?? 0) < deadline;
}

export function verificationDeadlinePassed(booking: {
  lineItems?: { start: number; pickupTime?: string | null }[];
  pickupTime?: string | null;
}, now = Date.now()) {
  const deadline = verificationDeadlineAt(booking);
  return deadline !== null && deadline <= now;
}

export function verificationWindowClosed(booking: {
  lineItems?: { start: number; pickupTime?: string | null }[];
  pickupTime?: string | null;
  verificationLateOverrideAt?: number | null;
  status?: string | null;
  idVerifyStatus?: string | null;
  idVerificationSource?: string | null;
  verificationProvider?: string | null;
  verificationChecks?: Record<string, string> | null;
  verificationExpiresAt?: number | null;
  idVerifiedAt?: number | null;
}, now = Date.now()) {
  if (hasValidVerificationLateOverride(booking, now)) return false;
  if (hasBookingDiditApproval(booking, now) && !bookingVerificationExpired(booking, now) &&
      (booking.status === "active" || verificationCoversPickups(booking)) &&
      (booking.status !== "pending_verification" || !verificationDeadlinePassed(booking, now) || diditApprovalWithinVerificationWindow(booking, booking.idVerifiedAt, now))) return false;
  return verificationDeadlinePassed(booking, now);
}

export function verificationChecks(decision: any): VerificationChecks {
  function check(fields: string[]): VerificationCheck {
    const rows = fields.flatMap(field => Array.isArray(decision?.[field]) ? decision[field] : []);
    if (!rows.length) return "waiting";
    const statuses = rows.map(row => row?.status);
    if (statuses.some(s => s === "Declined")) return "rejected";
    if (statuses.some(s => s === "Kyc Expired")) return "requires_input";
    if (statuses.some(s => ["Awaiting User", "Resubmitted", "Expired", "Abandoned", "Not Finished"].includes(s))) return "requires_input";
    if (statuses.some(s => s === "In Review")) return "review";
    // A combined stage such as selfie requires evidence for each component.
    if (fields.some(field => !Array.isArray(decision?.[field]) || !decision[field].length)) return "waiting";
    if (statuses.every(s => s === "Approved")) return "approved";
    if (statuses.every(s => s === "Not Started")) return "waiting";
    return "processing";
  }
  return { identity: check(["id_verifications"]), selfie: check(["liveness_checks", "face_matches"]), address: check(["poa_verifications"]) };
}
export function verificationBookingOpen(status:string) {
  return ["pending_verification", "confirmed", "active"].includes(status);
}
export function diditAdminRecoveryGuidance(booking: {diditCreationUnknown?:boolean;diditProviderStatus?:string|null;idVerifyStatus?:string|null;verificationWindowClosed?:boolean|null}): string | null {
  if (booking.diditCreationUnknown) return "A Didit link may have been created. The case is on hold for reconciliation; do not start another session.";
  if (booking.verificationWindowClosed) return null;
  if (booking.idVerifyStatus !== "requires_input") return null;
  if (["Expired", "Abandoned"].includes(booking.diditProviderStatus ?? "")) return "The link is no longer usable. Ask the renter to open verification again to request a new session.";
  if (booking.diditProviderStatus === "Resubmitted") return "Ask the renter to reopen verification and complete the requested steps.";
  return "Ask the renter to reopen verification and follow Didit’s instructions.";
}
export const DIDIT_CLOSED_RECONCILIATION_WINDOW_MS = 90 * 86400000;
export function diditSessionRefreshAllowed(booking: { status: string; returnedAt?: number | null }, now = Date.now()) {
  return verificationBookingOpen(booking.status) ||
    (booking.status === "returned" && Number.isSafeInteger(booking.returnedAt) &&
      (booking.returnedAt ?? 0) > 0 && (booking.returnedAt ?? 0) <= now && (booking.returnedAt ?? 0) > now - DIDIT_CLOSED_RECONCILIATION_WINDOW_MS);
}
export function securityReady(booking: { status: string; depositHoldAmount?: number; depositHoldStatus?: string | null; securityPolicyVersion?:string|null; savedCardStatus?:string|null }) {
  if (isSavedCardRental(booking)) return verificationBookingOpen(booking.status) && booking.savedCardStatus === "saved";
  return verificationBookingOpen(booking.status) && (!(booking.depositHoldAmount ?? 0) || booking.depositHoldStatus === "held");
}

/** Paid pickup-policy rentals can complete documents before the scheduled hold.
 * This never substitutes for actual security readiness at handover. */
export function verificationCanStart(booking: {status:string;checkoutPaidAt?:number|null;depositHoldAmount?:number;depositHoldStatus?:string|null;securityHoldPolicyVersion?:string|null;securityPolicyVersion?:string|null;savedCardStatus?:string|null;cancellationDecision?:unknown;returnDecision?:unknown;lineItems?:{start:number;pickupTime?:string|null}[];pickupTime?:string|null;verificationLateOverrideAt?:number|null;idVerifyStatus?:string|null;idVerificationSource?:string|null;verificationProvider?:string|null;verificationChecks?:Record<string,string>|null;verificationExpiresAt?:number|null;idVerifiedAt?:number|null}, now = Date.now()) {
  return (booking.status !== "pending_verification" || hasValidPaidCheckoutTimestamp(booking, now)) && !booking.cancellationDecision && !booking.returnDecision &&
    verificationDeadlineAt(booking) !== null &&
    !verificationWindowClosed(booking, now) && (securityReady(booking) ||
    ((isPickupHoldPolicyVersion(booking.securityHoldPolicyVersion)||isSavedCardRental(booking)) && verificationBookingOpen(booking.status)));
}

export function verificationPickupIssue(booking: Parameters<typeof verificationPickupInstants>[0] & Parameters<typeof verificationValidUntil>[0] & {status?:string|null}, now = Date.now()): "unknown" | "expires" | null {
  const pickups = verificationPickupInstants(booking), expiresAt = verificationValidUntil(booking);
  if (pickups == null || expiresAt == null) return "unknown";
  if (["pending_verification", "confirmed"].includes(booking.status ?? "") && expiresAt <= now) return "expires";
  return pickups.every(pickup => pickup < expiresAt) ? null : "expires";
}

export function accountIdentityVerified(account?: { idVerified?: boolean | null; rentalVerification?: Parameters<typeof verificationValidUntil>[0] } | null, now = Date.now()) {
  if (!account?.rentalVerification) return false;
  const verifiedAt = account.rentalVerification.idVerifiedAt ?? account.rentalVerification.verifiedAt;
  if (!Number.isSafeInteger(verifiedAt) || verifiedAt! <= 0 || verifiedAt! > now) return false;
  const expiresAt = verificationValidUntil(account.rentalVerification);
  return expiresAt != null && expiresAt > now;
}

/** Didit's completed approval remains valid for its 90-day verification window. */
export function verificationExpired(booking: { verificationExpiresAt?: number | null; idVerifiedAt?: number | null }, now = Date.now()) {
  const expiresAt = verificationValidUntil(booking);
  return expiresAt != null && expiresAt <= now;
}
/**
 * The account's reusable verification expires after 90 days, but that expiry
 * cannot revoke a rental that already passed verification and was confirmed.
 * Pending bookings still use the strict account/pass expiry so they must
 * complete a fresh Didit check before confirmation.
 */
export function bookingVerificationExpired(booking: {
  status?: string | null;
  idVerifyStatus?: string | null;
  idVerificationSource?: string | null;
  verificationChecks?: Record<string, string> | null;
  verificationExpiresAt?: number | null;
  idVerifiedAt?: number | null;
}, now = Date.now()) {
  const checksComplete = !booking.verificationChecks ||
    ["identity", "selfie", "address"].every((key) => booking.verificationChecks?.[key] === "approved");
  const approvedRental = ["confirmed", "active"].includes(booking.status ?? "") &&
    booking.idVerifyStatus === "verified" &&
    (booking.idVerificationSource === "manual" || checksComplete);
  return !approvedRental && verificationExpired(booking, now);
}
export function hasCurrentDiditRestartIntent(booking: {status:string;diditSessionId?:string|null;diditEventId?:string|null;diditEventAt?:number|null;idVerifyStatus?:string|null;diditRestartIntent?:{sessionId:string;eventId:string|null;eventAt:number|null;reason:string;requestedAt:number}|null}) {
  const intent=booking.diditRestartIntent;
  return booking.status === "pending_verification" && ["manual_review","rejected"].includes(booking.idVerifyStatus ?? "") && !!intent && intent.sessionId === booking.diditSessionId && intent.eventId === (booking.diditEventId ?? null) && intent.eventAt === (booking.diditEventAt ?? null) && intent.reason.trim().length >= 5 && Number.isSafeInteger(intent.requestedAt) && intent.requestedAt > 0;
}
/** Bind a Didit creation request to the contact and session snapshot that was authorized. */
export async function diditCreationSnapshot(booking: {
  accountId?: string | null;
  guestEmail?: string | null;
  renterName?: string | null;
  billingAddress?: string | null;
  diditSessionId?: string | null;
}) {
  const values = [booking.accountId, booking.guestEmail, booking.renterName, booking.billingAddress, booking.diditSessionId];
  const bytes = new TextEncoder().encode(JSON.stringify(values.map(value => value ?? null)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function verificationSessionCanOpen(booking: Parameters<typeof verificationCanStart>[0] & { paidConfirmedAt?: number | null; verificationRenewalProposal?: {start:number;snapshot:string;createdAt:number} | null; idVerifyStatus?: string | null; idVerificationSource?: string | null; verificationChecks?: Record<string, string> | null; verificationExpiresAt?: number | null; idVerifiedAt?: number | null; documentExpiresAt?: number | null; diditSessionId?:string|null;diditEventId?:string|null;diditEventAt?:number|null;diditRestartIntent?:{sessionId:string;eventId:string|null;eventAt:number|null;reason:string;requestedAt:number}|null }, now = Date.now()) {
  if (booking.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" &&
      verificationChecksApproved(booking.verificationChecks) && booking.idVerifiedAt == null) return false;
  const pickups = verificationPickupInstants(booking);
  const canRefreshForPickup = (booking.status === "pending_verification" || booking.status === "confirmed" && hasValidPaidConfirmationTimestamp(booking, now)) &&
    !verificationCoversPickups(booking) && pickups != null &&
    pickups.every(pickup => pickup > now && pickup < now + 90 * 86400000);
  const deadline=verificationDeadlineAt(booking);
  const canRefreshForDelayedPickup=booking.status==="confirmed" && hasValidPaidConfirmationTimestamp(booking,now) &&
    verificationExpired(booking,now) && deadline!==null && now<deadline;
  return verificationCanStart(booking, now) && (hasCurrentDiditRestartIntent(booking) || ["required", "processing", "requires_input"].includes(booking.idVerifyStatus ?? "required") ||
    (booking.idVerifyStatus === "verified" && (!hasBookingDiditApproval(booking, now) || bookingVerificationExpired(booking, now) || canRefreshForPickup || canRefreshForDelayedPickup)));
}

/** Internal allocation policies stay private, including notes saved before this release. */
export function renterVerificationNote(note?: string | null, status?: string | null) {
  if (!note) return null;
  if (/^Didit requested a team review(?:\s*[:(])/i.test(note)) return "Didit has referred your verification to the team for review.";
  return /£(?:12|15),?000|per-person (?:equipment )?limit|equipment allocation|renterPersonKey/i.test(note)
    ? "Your rental needs a team review before handover. Message us for an update." : projectDiditAddressMismatchNote(note, status);
}

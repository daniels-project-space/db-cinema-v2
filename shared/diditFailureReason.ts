/** Customer-safe explanations derived from Didit warning codes. Do not expose
 * raw provider text, identity data, or fraud signals to the renter. */
export const DIDIT_GENERIC_RESUBMISSION_NOTE = "Please complete the requested verification step.";
export const DIDIT_UNREADABLE_ID = "We could not read your photo ID clearly enough to verify it. Please use a valid photo ID and make sure the whole document, your photo and details are clear and well lit.";
export const DIDIT_FAILURE_SUPPORT = "We could not complete the verification. You can retry the unsuccessful steps or contact the team from your rental conversation.";
export const DIDIT_RETRY_UNAVAILABLE = "Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.";
export const DIDIT_DOCUMENT_EXPIRED = "Your photo ID has expired. Upload a current ID to continue verification.";
export const DIDIT_ADDRESS_DOCUMENT_EXPIRED = "Your proof of address has expired. Upload a recent document to continue verification.";
export const DIDIT_BOTH_DOCUMENTS_EXPIRED = "Your photo ID and proof of address have expired. Upload current documents to continue verification.";

export function isDiditDocumentExpiredNote(note: unknown) {
  return note === DIDIT_DOCUMENT_EXPIRED || note === DIDIT_ADDRESS_DOCUMENT_EXPIRED || note === DIDIT_BOTH_DOCUMENTS_EXPIRED;
}

export function diditExpiredDocumentNote(decision: any) {
  const expired = (rows: unknown) => Array.isArray(rows) &&
    rows.some(row => row?.status === "Expired" || row?.status === "Kyc Expired");
  if (expired(decision?.poa_verifications))
    return expired(decision?.id_verifications) ? DIDIT_BOTH_DOCUMENTS_EXPIRED : DIDIT_ADDRESS_DOCUMENT_EXPIRED;
  return DIDIT_DOCUMENT_EXPIRED;
}

const diditSessionRestartNotes = {
  Expired: "The verification link expired. Start a new check before handover.",
  Abandoned: "The verification was not completed. Start a new check before handover.",
} as const;

export function diditSessionRestartNote(status: unknown) {
  return status === "Expired" || status === "Abandoned" ? diditSessionRestartNotes[status] : null;
}

export function needsDiditSessionRestart(note: unknown) {
  return note === diditSessionRestartNotes.Expired || note === diditSessionRestartNotes.Abandoned;
}

export const DIDIT_EXPIRED_ID = "Your photo ID has expired. Please use a valid photo ID.";
export const DIDIT_ADDRESS_DETAILS = "We could not read the address on your proof of address. Please use a document that clearly shows your address.";
export const DIDIT_ADDRESS_EXPIRED = "Your proof of address is too old or has expired. Please use a recent, valid document.";
export const DIDIT_ADDRESS_UNSUPPORTED = "We could not recognise your proof of address. Please upload a clear, undamaged document such as a recent bank statement or utility bill.";
export const DIDIT_ADDRESS_DATE_UNREADABLE = "We could not check the date on your proof of address. Please upload a recent document with a clearly readable issue date.";
export const DIDIT_ID_NOT_VERIFIED = "We could not verify your photo ID. Please check that it is valid and the entire document is clear and well lit.";
export const DIDIT_ID_PHOTO_MISSING = "We could not find a photo on your ID. Please use a valid photo ID and make sure the whole document and photo are visible and well lit.";

export const DIDIT_FULL_NAME_UNCLEAR = "We could not clearly read or match the full name on your documents. Upload a sharp, uncropped scan or photo of the whole document that shows your full name clearly, matching your photo ID.";
export const DIDIT_IMAGE_QUALITY = "Your document photo was blurry, too dark or had glare. Retake it on a flat surface in even light without flash, with all four corners in frame and every word, including your full name, sharp and readable.";
export const DIDIT_SELFIE_QUALITY = "Your selfie check did not pass, usually because of low light or a blurry camera. Face a window or bright light, remove hats or sunglasses, keep only your face in frame and hold your phone steady at eye level.";
export const DIDIT_DOCUMENT_TYPE_MISMATCH = "The document you uploaded did not match the requested document type, or a side was missing. Choose the correct document type and upload both the front and back when asked.";
export const DIDIT_VERIFICATION_FALLBACK = "We could not verify you online this time, and no more online retries are available for this check. You have two options: wait for our team to review your verification manually (we will message you here and by email), or ask a friend who can complete verification to book the same rental in their own name. Once their verified booking is completed, we will refund your original booking.";

/** Signals that must always stay with a human: fraud, tampering, watchlists,
 * duplicate or mismatched identity, impersonation and age limits. */
const DIDIT_HIGH_RISK = /BLOCKLIST|MANIPULAT|FRAUD|INJECTION|TAMPER|EMULATOR|VIRTUAL_CAMERA|SCREEN_CAPTURE|PRINTED_COPY|SPECIMEN|PUBLIC_DOCUMENT|DUPLICAT|FACE_ATTACK|LIVENESS_ATTACK|VIDEO_ANOMALY|ROOTED|TEXT_REPLACEMENT|METADATA_MISMATCH|WATCHLIST|SANCTION|(?:^|_)PEP(?:_|$)|(?:^|_)AML(?:_|$)|IMPERSONAT|FACE_MATCH_SIMILARITY|EXTERNAL_CAPTURE|DATA_INCONSISTENT|MRZ_AND_DATA|DATA_MISMATCH_BETWEEN|VALIDATION_FAILED|SIGNATURE_INVALID|FULL_NAME_MISMATCH_WITH_PROVIDED|DOB_MISMATCH_WITH_PROVIDED|IDENTIFICATION_NUMBER_MISMATCH_WITH_PROVIDED|AGE_BELOW|MINIMUM_AGE|MAXIMUM_AGE|DEEPFAKE|SPOOF|FUTURE_ISSUE_DATE/i;
export function isDiditHighRiskCode(code: unknown) {
  return typeof code === "string" && DIDIT_HIGH_RISK.test(code);
}

/** Fixable Didit warning codes, grouped by the renter instruction they need. */
export const DIDIT_AUDIT_RISK_GROUPS = {
  retries_exhausted: ["POA_MAX_ATTEMPTS_EXCEEDED", "MAX_ATTEMPTS_REACHED", "FACE_MATCH_MAX_ATTEMPTS_EXCEEDED"],
  full_name_unclear: ["POA_NAME_NOT_DETECTED", "NAME_MISMATCH_ID_VERIFICATION", "POA_NAME_MISMATCH_BETWEEN_DOCUMENTS", "NAME_MISMATCH_WITH_PROVIDED", "NAME_MISMATCH", "CRITICAL_FIELD_OCCLUSION_DETECTED", "DOCUMENT_NOT_FULLY_VISIBLE", "DOCUMENT_OCCLUSION_DETECTED"],
  image_quality: ["IMAGE_TOO_BLURRY", "IMAGE_TOO_DARK", "IMAGE_TOO_BRIGHT", "IMAGE_RESOLUTION_TOO_LOW", "IMAGE_QUALITY_TOO_LOW", "POOR_DOCUMENT_QUALITY", "MRZ_NOT_DETECTED", "EXPIRATION_DATE_NOT_DETECTED"],
  document_type: ["DOCUMENT_SIDES_MISMATCH", "FRONT_SIDE_UPLOADED_WHEN_BACK_EXPECTED", "DOCUMENT_BACK_SIDE_NOT_AVAILABLE", "DOCUMENT_HAS_NO_PORTRAIT", "COULD_NOT_RECOGNIZE_DOCUMENT", "COULD_NOT_DETECT_DOCUMENT_TYPE", "DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION", "INVALID_DOCUMENT_TYPE", "POA_DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION"],
  selfie_quality: ["LOW_LIVENESS_SCORE", "LOW_FACE_QUALITY", "NO_FACE_DETECTED", "LOW_FACE_LUMINANCE", "HIGH_FACE_LUMINANCE", "MULTIPLE_FACES_DETECTED", "NO_FACE_IN_SELFIE"],
  id_unreadable: ["NAME_NOT_DETECTED", "DATE_OF_BIRTH_NOT_DETECTED", "DOCUMENT_NUMBER_NOT_DETECTED", "PORTRAIT_IMAGE_NOT_DETECTED"],
  document_expired: ["DOCUMENT_EXPIRED", "POA_DOCUMENT_EXPIRED"],
  address_details: ["MISSING_ADDRESS_INFORMATION", "UNPARSABLE_OR_INVALID_ADDRESS", "UNABLE_TO_VALIDATE_DOCUMENT_AGE", "UNABLE_TO_EXTRACT_ISSUE_DATE"],
} as const;

export const diditAddressMismatchNotes = {
  manual_review: "Didit flagged a mismatch on your proof of address. The team is reviewing it and will let you know if you need to do anything.",
  rejected: "The address on your document did not match the address used for this check. Use a recent document that clearly shows your current address in the verification retry.",
  requires_input: "The address on your document did not match the address used for this check. Upload a recent document that clearly shows your current address in the requested step.",
} as const;

export function projectDiditAddressMismatchNote(note: string, status: unknown): string | null {
  const expectedStatus = Object.entries(diditAddressMismatchNotes).find(([, message]) => note === message)?.[0];
  return expectedStatus === undefined || status === expectedStatus ? note : null;
}

type ProviderWarning = { risk?: unknown; log_type?: unknown; feature?: unknown };
type DiditAddressDecision = {
  warnings?: ProviderWarning[];
  decision_trace?: { status_warnings?: ProviderWarning[] };
  poa_verifications?: { status?: unknown; node_id?: unknown; warnings?: ProviderWarning[] }[];
};

function isProofOfAddress(feature: unknown) {
  return feature === "POA" || feature === "PROOF_OF_ADDRESS";
}

function isAddressMismatch(warning?: ProviderWarning | null) {
  return warning?.risk === "ADDRESS_MISMATCH" &&
    (warning.log_type == null || typeof warning.log_type === "string" && warning.log_type.trim().toLowerCase() !== "information");
}

export function hasDiditAddressMismatch(decision: DiditAddressDecision | null | undefined, nodeId?: string): boolean {
  const rows = Array.isArray(decision?.poa_verifications) ? decision.poa_verifications : [];
  const relevant = rows.filter(row => (row?.status === "In Review" || row?.status === "Declined") &&
    (nodeId === undefined || nodeId === row.node_id));
  if (relevant.some(row => Array.isArray(row.warnings) && row.warnings.some(warning =>
    isAddressMismatch(warning) && (warning?.feature == null || isProofOfAddress(warning.feature))))) return true;
  if (nodeId !== undefined || relevant.length === 0) return false;
  return [decision?.warnings, decision?.decision_trace?.status_warnings].some(warnings =>
    Array.isArray(warnings) && warnings.some(warning => isAddressMismatch(warning) && isProofOfAddress(warning?.feature)));
}

export function customerDiditRetryAvailable(status: unknown, note: unknown) {
  if (status !== "rejected") return true;
  return customerDiditFailureNote(note) !== null && note !== DIDIT_RETRY_UNAVAILABLE && note !== DIDIT_VERIFICATION_FALLBACK;
}
export function customerDiditFailureNote(note: unknown): string | null {
  return [DIDIT_UNREADABLE_ID,DIDIT_FAILURE_SUPPORT,DIDIT_RETRY_UNAVAILABLE,DIDIT_DOCUMENT_EXPIRED,DIDIT_ADDRESS_DOCUMENT_EXPIRED,DIDIT_BOTH_DOCUMENTS_EXPIRED,DIDIT_EXPIRED_ID,DIDIT_ADDRESS_DETAILS,DIDIT_ADDRESS_EXPIRED,DIDIT_ADDRESS_UNSUPPORTED,DIDIT_ADDRESS_DATE_UNREADABLE,DIDIT_ID_NOT_VERIFIED,DIDIT_ID_PHOTO_MISSING,diditAddressMismatchNotes.rejected,DIDIT_FULL_NAME_UNCLEAR,DIDIT_IMAGE_QUALITY,DIDIT_SELFIE_QUALITY,DIDIT_DOCUMENT_TYPE_MISMATCH,DIDIT_VERIFICATION_FALLBACK].includes(note as string) ? note as string : null;
}
export function diditFailureReason(decision: any): string {
  if (decision?.decision_trace?.decided_by !== "automatic") return DIDIT_RETRY_UNAVAILABLE;
  const rows = Array.isArray(decision?.id_verifications) ? decision.id_verifications : [];
  const poaRows = Array.isArray(decision?.poa_verifications) ? decision.poa_verifications : [];
  const warnings = (items:any[]) => items.flatMap((row:any) => Array.isArray(row?.warnings) ? row.warnings : []);
  // Session-wide warning codes may be recorded only in the decision trace.
  const otherRows = [
    decision,
    { warnings: decision.decision_trace?.status_warnings },
    ...["liveness_checks", "face_matches"].flatMap(field => Array.isArray(decision?.[field]) ? decision[field] : []),
  ];
  if (warnings([...rows,...poaRows,...otherRows]).some(warning => isDiditHighRiskCode(warning?.risk))) return DIDIT_RETRY_UNAVAILABLE;
  const relevant = (items:any[]) => new Set<string>(warnings(items.filter(row => row?.status !== "Approved"))
    .filter(warning => String(warning?.log_type ?? "").toLowerCase() !== "information")
    .map(warning => typeof warning?.risk === "string" ? warning.risk : ""));
  const risks = relevant(rows), poa = relevant(poaRows);
  const selfie = relevant(otherRows.slice(2));
  const any = (group: readonly string[], ...sets: Set<string>[]) => group.some(code => sets.some(set => set.has(code)));
  if (any(DIDIT_AUDIT_RISK_GROUPS.retries_exhausted, risks, poa, selfie)) return DIDIT_VERIFICATION_FALLBACK;
  if (risks.has("DOCUMENT_EXPIRED")) return DIDIT_EXPIRED_ID;
  if (risks.has("PORTRAIT_IMAGE_NOT_DETECTED")) return DIDIT_ID_PHOTO_MISSING;
  if (["NAME_NOT_DETECTED", "DATE_OF_BIRTH_NOT_DETECTED", "DOCUMENT_NUMBER_NOT_DETECTED"].some(risk => risks.has(risk)))
    return DIDIT_UNREADABLE_ID;
  if (["COULD_NOT_RECOGNIZE_DOCUMENT", "COULD_NOT_DETECT_DOCUMENT_TYPE", "DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION"].some(risk => risks.has(risk))) return DIDIT_ID_NOT_VERIFIED;
  if (poa.has("POA_DOCUMENT_EXPIRED")) return DIDIT_ADDRESS_EXPIRED;
  if (poa.has("MISSING_ADDRESS_INFORMATION")) return DIDIT_ADDRESS_DETAILS;
  if (poa.has("INVALID_DOCUMENT_TYPE")) return DIDIT_ADDRESS_UNSUPPORTED;
  if (poa.has("UNABLE_TO_VALIDATE_DOCUMENT_AGE")) return DIDIT_ADDRESS_DATE_UNREADABLE;
  if (any(DIDIT_AUDIT_RISK_GROUPS.full_name_unclear, risks, poa)) return DIDIT_FULL_NAME_UNCLEAR;
  if (any(DIDIT_AUDIT_RISK_GROUPS.image_quality, risks, poa)) return DIDIT_IMAGE_QUALITY;
  if (any(DIDIT_AUDIT_RISK_GROUPS.document_type, risks, poa)) return DIDIT_DOCUMENT_TYPE_MISMATCH;
  if (hasDiditAddressMismatch(decision)) return diditAddressMismatchNotes.rejected;
  if (any(DIDIT_AUDIT_RISK_GROUPS.selfie_quality, selfie)) return DIDIT_SELFIE_QUALITY;
  return DIDIT_FAILURE_SUPPORT;
}

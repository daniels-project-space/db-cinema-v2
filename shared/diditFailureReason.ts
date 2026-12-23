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
  return customerDiditFailureNote(note) !== null && note !== DIDIT_RETRY_UNAVAILABLE;
}
export function customerDiditFailureNote(note: unknown): string | null {
  return [DIDIT_UNREADABLE_ID,DIDIT_FAILURE_SUPPORT,DIDIT_RETRY_UNAVAILABLE,DIDIT_DOCUMENT_EXPIRED,DIDIT_ADDRESS_DOCUMENT_EXPIRED,DIDIT_BOTH_DOCUMENTS_EXPIRED,DIDIT_EXPIRED_ID,DIDIT_ADDRESS_DETAILS,DIDIT_ADDRESS_EXPIRED,DIDIT_ADDRESS_UNSUPPORTED,DIDIT_ADDRESS_DATE_UNREADABLE,DIDIT_ID_NOT_VERIFIED,DIDIT_ID_PHOTO_MISSING,diditAddressMismatchNotes.rejected].includes(note as string) ? note as string : null;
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
  if (warnings([...rows,...poaRows,...otherRows]).some(warning => typeof warning?.risk === "string" && /BLOCKLIST|MANIPULAT|FRAUD/i.test(warning.risk))) return DIDIT_RETRY_UNAVAILABLE;
  const relevant = (items:any[]) => new Set<string>(warnings(items.filter(row => row?.status !== "Approved"))
    .filter(warning => String(warning?.log_type ?? "").toLowerCase() !== "information")
    .map(warning => typeof warning?.risk === "string" ? warning.risk : ""));
  const risks = relevant(rows), poa = relevant(poaRows);
  if (risks.has("DOCUMENT_EXPIRED")) return DIDIT_EXPIRED_ID;
  if (risks.has("PORTRAIT_IMAGE_NOT_DETECTED")) return DIDIT_ID_PHOTO_MISSING;
  if (["NAME_NOT_DETECTED", "DATE_OF_BIRTH_NOT_DETECTED", "DOCUMENT_NUMBER_NOT_DETECTED"].some(risk => risks.has(risk)))
    return DIDIT_UNREADABLE_ID;
  if (["COULD_NOT_RECOGNIZE_DOCUMENT", "COULD_NOT_DETECT_DOCUMENT_TYPE", "DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION"].some(risk => risks.has(risk))) return DIDIT_ID_NOT_VERIFIED;
  if (poa.has("POA_DOCUMENT_EXPIRED")) return DIDIT_ADDRESS_EXPIRED;
  if (poa.has("MISSING_ADDRESS_INFORMATION")) return DIDIT_ADDRESS_DETAILS;
  if (poa.has("INVALID_DOCUMENT_TYPE")) return DIDIT_ADDRESS_UNSUPPORTED;
  if (poa.has("UNABLE_TO_VALIDATE_DOCUMENT_AGE")) return DIDIT_ADDRESS_DATE_UNREADABLE;
  if (hasDiditAddressMismatch(decision)) return diditAddressMismatchNotes.rejected;
  return DIDIT_FAILURE_SUPPORT;
}

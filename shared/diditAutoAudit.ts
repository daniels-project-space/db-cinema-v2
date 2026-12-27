/** Pure audit of a Didit decision for Gaffer and the renter guidance flow.
 * Raw provider codes stay admin-only; renters only ever see the notes from
 * diditFailureReason.ts. */
import {
  DIDIT_AUDIT_RISK_GROUPS, DIDIT_VERIFICATION_FALLBACK, customerDiditFailureNote, customerDiditRetryAvailable,
  hasDiditAddressMismatch, isDiditHighRiskCode,
} from "./diditFailureReason";

export type DiditAutoAuditOutcome = "fixable" | "fallback" | "manual_review" | "none";
export type DiditAuditSignals = { issues: string[]; riskCodes: string[]; gated: boolean };

const ROW_FIELDS = ["id_verifications", "poa_verifications", "liveness_checks", "face_matches"] as const;
const MAX_CODES = 10;

const warningsOf = (row: any): any[] => Array.isArray(row?.warnings) ? row.warnings : [];
const riskOf = (warning: any) => typeof warning?.risk === "string" ? warning.risk.trim().toUpperCase() : "";

/** Reads only warning codes and row statuses, never identity data or images. */
export function diditAuditSignals(rawStatus: unknown, decision: any): DiditAuditSignals {
  const rows = ROW_FIELDS.flatMap(field => Array.isArray(decision?.[field]) ? decision[field] : []);
  const every = [decision, { warnings: decision?.decision_trace?.status_warnings }, ...rows].flatMap(warningsOf).map(riskOf);
  const riskCodes = [...new Set(every.filter(isDiditHighRiskCode))];
  const amlRows = Array.isArray(decision?.aml_screenings) ? decision.aml_screenings : [];
  if (amlRows.some((row: any) => typeof row?.status === "string" && !["Approved", "Not Started"].includes(row.status)))
    riskCodes.push("AML_SCREENING");
  const manualDecision = rawStatus === "Declined" && decision?.decision_trace?.decided_by !== "automatic";
  const active = new Set(rows.filter((row: any) => row?.status !== "Approved").flatMap(warningsOf)
    .filter(warning => String(warning?.log_type ?? "").toLowerCase() !== "information").map(riskOf));
  const issues: string[] = Object.entries(DIDIT_AUDIT_RISK_GROUPS)
    .filter(([, codes]) => codes.some(code => active.has(code))).map(([issue]) => issue);
  if (hasDiditAddressMismatch(decision)) issues.push("address_mismatch");
  if (rawStatus === "Kyc Expired") issues.push("document_expired");
  if (rawStatus === "Expired" || rawStatus === "Abandoned") issues.push("session_expired");
  if (manualDecision) issues.push("manual_decision");
  return { issues: [...new Set(issues)], riskCodes: riskCodes.slice(0, MAX_CODES), gated: riskCodes.length > 0 || manualDecision };
}

/** A retryable decline after the renter used every online retry becomes the fallback. */
export function diditRetryCapNote(status: string, note: string | undefined, retryLimitReached: boolean) {
  return status === "rejected" && retryLimitReached && customerDiditFailureNote(note) && customerDiditRetryAvailable(status, note)
    ? DIDIT_VERIFICATION_FALLBACK : note;
}

export function diditAutoAuditOutcome(status: string, note: string | null | undefined, signals?: DiditAuditSignals | null): DiditAutoAuditOutcome {
  if (status === "verified" || status === "processing") return "none";
  if (signals?.gated || status === "manual_review") return "manual_review";
  if (note === DIDIT_VERIFICATION_FALLBACK) return "fallback";
  if (status === "requires_input") return "fixable";
  return customerDiditFailureNote(note) && customerDiditRetryAvailable(status, note) ? "fixable" : "manual_review";
}

/** Renter chat text for a decline, or null to keep the default message. */
const DECLINE_LEAD = "Your verification was not approved yet, so this rental is not ready for collection.";
export function diditDeclineChatGuidance(note: string | null | undefined, retryUrl: string): string | null {
  if (note === DIDIT_VERIFICATION_FALLBACK) return DECLINE_LEAD + " " + note;
  const tailored = customerDiditFailureNote(note);
  return tailored && customerDiditRetryAvailable("rejected", note) ? DECLINE_LEAD + " " + tailored + " Retry the requested steps here: " + retryUrl : null;
}

const OWNER_SUMMARY: Record<DiditAutoAuditOutcome, string> = {
  fixable: "Gaffer audit: fixable. Retry link and tailored instructions sent in chat and email.",
  fallback: "Gaffer audit: online retries exhausted. Fallback options (team review or a friend's verified booking with refund) sent in chat and email.",
  manual_review: "Gaffer audit: manual review required. No retry link was sent.",
  none: "",
};

export function diditAuditOwnerSummary(outcome: DiditAutoAuditOutcome, signals?: DiditAuditSignals | null) {
  const detail = [...(signals?.issues ?? []), ...(signals?.riskCodes ?? [])].slice(0, MAX_CODES).join(", ");
  return OWNER_SUMMARY[outcome] + (detail && outcome !== "none" ? " Signals: " + detail + "." : "");
}

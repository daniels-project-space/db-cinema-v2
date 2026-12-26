"use node";

import { verificationChecks, verificationCanStart, verificationSessionCanOpen, diditCreationSnapshot, hasCurrentDiditRestartIntent, verificationReuseEligibleStatus, verificationBookingOpen, diditSessionRefreshAllowed, verificationExpired, verificationWindowClosed, verificationDeadlineAt, diditApprovalWithinVerificationWindow, validDiditEventTimestamp, validDiditDecisionTimestamp, hasValidVerificationLateOverride, verificationNoticeBlocked } from "../shared/verificationProgress";
import { diditAuditSignals, diditAutoAuditOutcome, type DiditAuditSignals } from "../shared/diditAutoAudit";
import { DIDIT_VERIFICATION_FALLBACK, DIDIT_GENERIC_RESUBMISSION_NOTE, diditExpiredDocumentNote, isDiditDocumentExpiredNote, DIDIT_RETRY_UNAVAILABLE, diditAddressMismatchNotes, diditFailureReason, diditSessionRestartNote, hasDiditAddressMismatch } from "../shared/diditFailureReason";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { diditRenterRetryPending, DIDIT_RETRY_STATUS_PENDING } from "../shared/diditRenterRetryPending";
import { PROPOSED_DATE_REVERIFICATION_READY } from "../shared/verificationPickupValidity";
import { HISTORICAL_WEBHOOK_ROUTING_READY, LATER_HANDOVER_REVERIFICATION_READY, ROTATED_SOURCE_AUTH_READY } from "../shared/laterHandoverRollout";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { diditBookingFailureSnapshot, diditFailureState } from "./lib/diditReconciliationFence";
import { matchesDiditProviderBinding, type DiditProviderBinding } from "./lib/diditProviderBinding";
import { noHandoverCandidateKey, type NoHandoverCandidate } from "./noHandoverClosure";
import { DIDIT_WEBHOOK_MAX_BYTES } from "./lib/diditWebhookBody";
import { readDiditConfiguration } from "./lib/diditRollout";
import { chunkDiditInboxPayload, diditPayloadDigest, openDiditInboxChunks, sealDiditInboxPayload } from "./lib/diditInboxCrypto";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Stripe from "stripe";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";

const sessionApi = "https://verification.didit.me/v3/session/";
export const reconcileHistoricalSource=internalAction({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.optional(v.number())},handler:async(ctx,{ledgerId,eventRevision}):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const source:any=await ctx.runQuery((internal as any).laterHandoverAuthority.historicalProviderSource,{ledgerId});
  if(!source || eventRevision!==undefined && source.eventRevision!==eventRevision)return false;
  const checkedAt=Date.now(),cfg=config();
  const providerBinding:DiditProviderBinding=source.providerClaimId?{kind:"later_handover",claimId:source.providerClaimId,sessionId:source.sessionId,email:source.email,attemptId:source.providerAttemptId,workflowId:cfg.workflowId}:{kind:"booking",bookingId:source.bookingId,sessionId:source.sessionId,email:source.email};
  const report=await retrieveSession(cfg.apiKey,source.sessionId,source.bookingId,source.email,true,undefined,providerBinding);
  if(report.workflow_id!==cfg.workflowId)return false;
  const mapped=mapDecision(report.status,report);
  if(!mapped)return false;
  return ctx.runMutation((internal as any).laterHandoverAuthority.recordHistoricalObservation,{...source,status:report.status,checkedAt,...(mapped.status==="verified" && mapped.decisionAt?{decisionAt:mapped.decisionAt}:{}),...(mapped.checks?{checks:mapped.checks}:{})});
}});
export const runHistoricalReconciliation=internalAction({args:{ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const leaseGeneration:number|false=await ctx.runMutation((internal as any).laterHandoverAuthority.claimHistoricalReconciliation,args);
  if(typeof leaseGeneration!=="number")return false;
  let success=false;
  try{success=await ctx.runAction((internal as any).didit.reconcileHistoricalSource,{ledgerId:args.ledgerId,eventRevision:args.eventRevision});}catch{console.error("Historical verification reconciliation failed");}
  return ctx.runMutation((internal as any).laterHandoverAuthority.finishHistoricalReconciliation,{...args,leaseGeneration,success});
}});
export const runOriginalSourceRecheck=internalAction({args:{claimId:v.id("didit_later_handover_claims"),ledgerId:v.id("verification_source_sessions"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const leaseGeneration:number|false=await ctx.runMutation((internal as any).laterHandoverAuthority.claimOriginalSourceRecheck,args);
  if(typeof leaseGeneration!=="number")return false;
  let success=false;
  try{success=await ctx.runAction((internal as any).didit.reconcileHistoricalSource,{ledgerId:args.ledgerId,eventRevision:args.eventRevision});}catch{console.error("Original verification recheck failed");}
  return ctx.runMutation((internal as any).laterHandoverAuthority.finishOriginalSourceRecheck,{...args,leaseGeneration,success});
}});
export const reconcileLaterHandover = internalAction({args:{claimId:v.id("didit_later_handover_claims")},handler:async(ctx,{claimId}):Promise<boolean>=>{
  if (!LATER_HANDOVER_REVERIFICATION_READY) return false;
  const source:any=await ctx.runQuery((internal as any).laterHandoverAuthority.providerSource,{claimId});
  if (!source) return false;
  const cfg=config();
  const report=await retrieveSession(cfg.apiKey,source.sessionId,"",source.email,true,undefined,{kind:"later_handover",...source,workflowId:cfg.workflowId});
  const mapped=mapDecision(report.status,report);
  if (!mapped) return false;
  const target=source.state==="promoted"?(internal as any).laterHandoverAuthority.recordPromotedProviderSnapshot:(internal as any).laterHandoverAuthority.recordProviderSnapshot;
  return ctx.runMutation(target,{claimId,sessionId:source.sessionId,expectedEventId:source.eventId,expectedEventAt:source.eventAt,expectedEventRevision:source.eventRevision,providerStatus:report.status,mappedStatus:mapped.status,...(mapped.decisionAt?{decisionAt:mapped.decisionAt}:{}),...(mapped.checks?{checks:mapped.checks}:{}),...(source.state!=="promoted"&&mapped.personKey?{personKey:mapped.personKey}:{})});
}});
export const runLaterHandoverReconciliation=internalAction({args:{claimId:v.id("didit_later_handover_claims"),eventRevision:v.number(),generation:v.number(),dueAt:v.number()},handler:async(ctx,args):Promise<boolean>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY)return false;
  const leaseGeneration:number|false=await ctx.runMutation((internal as any).laterHandoverAuthority.claimReconciliation,args);
  if(typeof leaseGeneration!=="number")return false;
  let success=false;
  try{success=await ctx.runAction((internal as any).didit.reconcileLaterHandover,{claimId:args.claimId});}catch{console.error("Later handover verification reconciliation failed");}
  return ctx.runMutation((internal as any).laterHandoverAuthority.finishReconciliation,{...args,leaseGeneration,success});
}});
const hostedSessionUrl = /^https:\/\/verify\.didit\.me\/(?:[a-z-]+\/)?session\/[A-Za-z0-9_-]+$/;
const resumableSessionStatuses = ["Not Started", "In Progress", "Awaiting User", "Resubmitted"] as const;
class DiditDecisionUnavailable extends Error {
  constructor(message: string, readonly providerStatus?: number) {
    super(message);
    this.name = "DiditDecisionUnavailable";
  }
}
class DiditDecisionNotFound extends DiditDecisionUnavailable {
  constructor() {
    super("Could not check the current verification decision. Please try again.", 404);
    this.name = "DiditDecisionNotFound";
  }
}
class DiditDecisionInvalid extends Error {
  constructor() {
    super("Didit returned an unreadable verification result. Refresh the case or contact the team.");
    this.name = "DiditDecisionInvalid";
  }
}
class VerificationReusePending extends Error {}
class VerificationNoHandover extends Error {
  constructor() { super("This rental is closing without handover. Verification is unavailable for this rental."); }
}

function diditProviderReadFence(booking: any) {
  return {email:booking.guestEmail,stateSnapshot:diditFailureState(booking),ownerAccountId:booking.readOwnerAccountId ?? null};
}

function assertRenterVerificationCanOpen(booking: any) {
  if (diditRenterRetryPending(booking))
    throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: DIDIT_RETRY_STATUS_PENDING });
  if (booking.diditProviderPendingRevision != null)
    throw new ConvexError({ code: "DIDIT_RENTER_STATUS_PENDING", message: "We’re checking an updated Didit result. Check verification status before continuing." });
}

function verificationReuseArchiveFallbackAllowed(error: unknown): boolean {
  if (!(error instanceof DiditDecisionUnavailable)) return false;
  const status = error.providerStatus;
  return status === undefined || status === 404 || status === 429 || status >= 500;
}

async function retrieveSession(apiKey: string, sessionId: string, bookingId: string, email: string | null, includeResubmissions = false, signal?: AbortSignal, binding?: DiditProviderBinding): Promise<any> {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) throw new Error("Invalid verification case ID.");
  let res: Response;
  try { res = await fetch(`${sessionApi}${sessionId}/decision/${includeResubmissions ? "?include=resubmissions" : ""}`, { headers: { "x-api-key": apiKey }, signal: signal ?? AbortSignal.timeout(20_000) }); }
  catch { throw new DiditDecisionUnavailable("Could not check the current verification decision. Please try again."); }
  if (!res.ok) {
    if (res.status === 404) throw new DiditDecisionNotFound();
    if (res.status >= 400)
      throw new DiditDecisionUnavailable("Could not check the current verification decision. Please try again.", res.status);
    throw new Error("Could not check the current verification decision. Please try again.");
  }
  let session: any;
  try { session = await res.json(); }
  catch { throw new DiditDecisionInvalid(); }
  if (!matchesDiditProviderBinding(session,binding??{kind:"booking",bookingId,sessionId,email}))
    throw new Error("Verification case does not match this rental.");
  if (session.status === "Resubmitted" && !includeResubmissions && !hasResubmissionDetails(session)) {
    try { session = await retrieveSession(apiKey, sessionId, bookingId, email, true, signal, binding); }
    catch (error) {
      if (error instanceof DiditDecisionUnavailable) return session;
      throw error;
    }
  }
  return session;
}

async function retrieveRentalSession(ctx:any,apiKey:string,workflowId:string,sessionId:string,bookingId:any,email:string):Promise<any>{
  let binding:DiditProviderBinding|undefined;
  if(PROPOSED_DATE_REVERIFICATION_READY){
    const source:any=await ctx.runQuery((internal as any).diditShadow.bookingProviderSource,{bookingId,sessionId,email});
    if(!source)throw Error("Verification source binding is unavailable.");
    binding=source.kind==="proposal"?{...source,workflowId}:source;
  }
  return retrieveSession(apiKey,sessionId,String(bookingId),email,false,undefined,binding);
}

async function recoverCreatedSession(apiKey: string, workflowId: string, bookingId: string, email: string, attemptId: string): Promise<any | null> {
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) return null;
  const endpoint = new URL("https://verification.didit.me/v3/sessions/");
  endpoint.searchParams.set("vendor_data", `dbc-booking-${bookingId}`);
  endpoint.searchParams.set("session_kind", "user");
  endpoint.searchParams.set("limit", "50");
  const signal = AbortSignal.timeout(20_000);
  const response = await fetch(endpoint, { headers: { "x-api-key": apiKey }, signal });
  if (!response.ok) return null;
  const page: any = await response.json();
  if (!Array.isArray(page.results) || page.next !== null || page.results.length > 50) return null;
  const matches = [];
  for (const row of page.results) {
    if (row?.vendor_data !== `dbc-booking-${bookingId}` || row.session_kind !== "user" ||
        typeof row.session_id !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(row.session_id)) return null;
    if (signal.aborted) return null;
    const decision = await retrieveSession(apiKey, row.session_id, bookingId, null, false, signal);
    if (signal.aborted) return null;
    if (decision.metadata?.dbc_creation_attempt === attemptId) {
      if (decision.workflow_id !== workflowId || decision.contact_details?.email?.trim().toLowerCase() !== email.trim().toLowerCase()) return null;
      matches.push(decision);
    }
    if (matches.length > 1) return null;
  }
  return matches.length === 1 ? matches[0] : null;
}

function diditAdminRecoveryMessage(error: unknown): string | null {
  if (error instanceof DiditDecisionInvalid)
    return "Didit returned an unreadable session result. Refresh the case or check it in Didit Business Console; no decision was changed.";
  if (error instanceof DiditDecisionUnavailable) {
    if (error.providerStatus === 404)
      return "Didit returned 404 for the saved session. Check the session ID in Didit Business Console; the case was not approved or reset.";
    if (error.providerStatus === 401 || error.providerStatus === 403)
      return "Didit denied the session read. Check the server API key and session-read permission; no decision was changed.";
    if (error.providerStatus === 429 || (error.providerStatus != null && error.providerStatus >= 500))
      return "Didit is temporarily unavailable. The latest result is unconfirmed; retry after the provider recovers. No decision was changed.";
    if (error.providerStatus != null)
      return `Didit rejected the session read (HTTP ${error.providerStatus}). Check the session and workflow in Didit Business Console; no decision was changed.`;
    return "Didit could not be reached. The latest result is unconfirmed; retry after connectivity returns. No decision was changed.";
  }
  if (error instanceof Error && error.message.startsWith("Automatic verification is temporarily unavailable."))
    return "Didit is not configured for this deployment. Check its API key, workflow, application ID, webhook secret and environment.";
  return null;
}

async function retrieveAdminSession(ctx:any,apiKey: string, workflowId:string,sessionId: string, bookingId: any, email: string): Promise<any> {
  try {
    return await retrieveRentalSession(ctx,apiKey,workflowId,sessionId,bookingId,email);
  } catch (error) {
    const message = diditAdminRecoveryMessage(error);
    if (message) throw new Error(message);
    throw error;
  }
}

const resubmissionFeatureFields: Record<string, string> = {
  OCR: "id_verifications",
  LIVENESS: "liveness_checks",
  FACE_MATCH: "face_matches",
  POA: "poa_verifications",
  PROOF_OF_ADDRESS: "poa_verifications",
  PHONE: "phone_verifications",
  EMAIL: "email_verifications",
  QUESTIONNAIRE: "questionnaire_responses",
};
const resubmittableFeatureStatuses = new Set(["Declined", "In Review", "Not Finished", "Expired", "Kyc Expired"]);
const resubmissionVerificationFeatures: Record<string, "identity" | "selfie" | "address"> = {
  OCR: "identity",
  LIVENESS: "selfie",
  FACE_MATCH: "selfie",
  POA: "address",
  PROOF_OF_ADDRESS: "address",
};
const resubmissionFeatureLabels: Record<string, string> = {
  OCR: "photo ID",
  LIVENESS: "selfie",
  FACE_MATCH: "selfie",
  POA: "proof of address",
  PROOF_OF_ADDRESS: "proof of address",
  PHONE: "phone check",
  EMAIL: "email check",
  QUESTIONNAIRE: "questionnaire",
};
const resubmissionGuidance: Record<string, Record<string, string>> = {
  OCR: { "poor document quality": "Make sure the entire photo ID is clear and well lit." },
  POA: {
    "poor document quality": "Make sure the entire proof of address is clear and well lit.",
    "upload a recent bill": "Upload a recent utility bill or other accepted proof of address.",
    "please provide a recent utility bill": "Upload a recent utility bill or other accepted proof of address.",
  },
};

function hasUsableResubmissionNodes(info: any): boolean {
  const nodes = info?.nodes_to_resubmit;
  return Array.isArray(nodes) && nodes.length > 0 && nodes.length <= 20 && nodes.every((node: any) =>
    typeof node?.node_id === "string" && /^[A-Za-z0-9_.:-]{1,200}$/.test(node.node_id) &&
    typeof node.feature === "string" && Object.hasOwn(resubmissionFeatureLabels, node.feature));
}

/** A status alone cannot confirm which steps the provider actually reopened. */
function resubmissionMatchesRequest(report: any, requested: Array<{ node_id: string; feature: string }>): boolean {
  const history = Array.isArray(report?.resubmissions) ? report.resubmissions.at(-1) : null;
  const info = report?.resubmit_info?.nodes_to_resubmit !== undefined ? report.resubmit_info :
    history?.nodes !== undefined ? { nodes_to_resubmit: history.nodes } : null;
  // Some decision responses omit resubmission details. The acknowledged write
  // still establishes the request in that case, but explicit conflicts cannot
  // be replaced with our requested list.
  if (!info) return true;
  if (!hasUsableResubmissionNodes(info)) return false;
  const keys = (nodes: Array<{ node_id: string; feature: string }>) => nodes.map(node =>
    `${resubmissionFeatureFields[node.feature]}:${node.node_id}`).sort();
  const actual = keys(info.nodes_to_resubmit), expected = keys(requested);
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function hasResubmissionDetails(decision: any, eventInfo?: any): boolean {
  const latest = Array.isArray(decision?.resubmissions) ? decision.resubmissions.at(-1) : null;
  return [eventInfo, decision?.resubmit_info, latest ? { nodes_to_resubmit: latest.nodes } : null]
    .some(hasUsableResubmissionNodes);
}

function safeProviderGuidance(value: string, maxLength: number): string {
  return value.replace(/<[^>]*>/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "[link removed]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email removed]")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function resubmissionDetails(decision: any, eventInfo?: any) {
  const latest = Array.isArray(decision?.resubmissions) ? decision.resubmissions.at(-1) : null;
  const info = [eventInfo, decision?.resubmit_info, latest ? { nodes_to_resubmit: latest.nodes, reasons: latest.reasons } : null]
    .find(hasUsableResubmissionNodes) ?? null;
  const nodes = Array.isArray(info?.nodes_to_resubmit) ? info.nodes_to_resubmit : [];
  const currentInfo = decision?.resubmit_info;
  const nodeKeys = (items: any[]) => items.map(node => `${resubmissionFeatureFields[node.feature]}:${node.node_id}`).sort().join("|");
  const matchingCurrentInfo = info !== currentInfo && hasUsableResubmissionNodes(currentInfo) &&
    nodeKeys(nodes) === nodeKeys(currentInfo.nodes_to_resubmit) ? currentInfo : null;
  const features = new Set<"identity" | "selfie" | "address">();
  const labels = new Set<string>();
  const reasons = new Set<string>();
  for (const node of nodes.slice(0, 20)) {
    if (typeof node?.node_id !== "string" || !/^[A-Za-z0-9_.:-]{1,200}$/.test(node.node_id)) continue;
    const feature = typeof node.feature === "string" ? node.feature : "";
    if (resubmissionVerificationFeatures[feature]) features.add(resubmissionVerificationFeatures[feature]);
    if (resubmissionFeatureLabels[feature]) labels.add(resubmissionFeatureLabels[feature]);
    const reason = info?.reasons?.[node.node_id] ?? matchingCurrentInfo?.reasons?.[node.node_id];
    if (typeof reason === "string") {
      const featureKey = feature === "PROOF_OF_ADDRESS" ? "POA" : feature;
      const guidance = resubmissionGuidance[featureKey]?.[reason.trim().toLowerCase()];
      if (guidance) reasons.add(guidance);
    }
  }
  const note = labels.size
    ? `Please resubmit your ${[...labels].join(", ")}.${reasons.size ? ` ${[...reasons].slice(0, 2).join(" ")}` : ""}`
    : DIDIT_GENERIC_RESUBMISSION_NOTE;
  if (labels.size === 1 && features.has("address") && nodes.some((node: { feature: string; node_id: string }) =>
    resubmissionVerificationFeatures[node.feature] === "address" && hasDiditAddressMismatch(decision, node.node_id))) {
    return { features: [...features], note: diditAddressMismatchNotes.requires_input, detailsUnavailable: false };
  }
  return { features: [...features], note, detailsUnavailable: !info };
}

function renterActionableResubmissionNodes(report: any, expiredDocumentsOnly = false) {
  const nodes: Array<{ node_id: string; feature: string }> = [];
  const seen = new Set<string>();
  const visitedFields = new Set<string>();
  for (const [feature, field] of Object.entries(resubmissionFeatureFields)) {
    // Didit v3 uses PROOF_OF_ADDRESS in results; update-status accepts POA.
    if (!Array.isArray(report?.[field]) || visitedFields.has(field)) continue;
    visitedFields.add(field);
    for (const row of report[field]) {
      // Feature rows can use "Expired" even when the session is "Kyc Expired".
      // Only treat an explicitly expired document as replaceable here.
      if (expiredDocumentsOnly && row?.status !== "Kyc Expired" &&
          !(row?.status === "Expired" && (field === "id_verifications" || field === "poa_verifications"))) continue;
      if (!resubmittableFeatureStatuses.has(row?.status)) continue;
      if (typeof row?.node_id !== "string" || !/^[A-Za-z0-9_.:-]{1,200}$/.test(row.node_id)) return null;
      const key = `${field}:${row.node_id}`;
      if (seen.has(key)) return null;
      seen.add(key);
      if (nodes.length >= 20) return null;
      nodes.push({ node_id: row.node_id, feature });
    }
  }
  return nodes;
}

function renterDeclineRetry(report: any) {
  const reason = diditFailureReason(report);
  const nodes = reason === DIDIT_RETRY_UNAVAILABLE ? null : renterActionableResubmissionNodes(report);
  // A clean automatic decline Didit cannot reopen gets the fallback options;
  // risk-gated and manual declines stay with the team.
  const note = nodes?.length ? reason : reason === DIDIT_RETRY_UNAVAILABLE ? DIDIT_RETRY_UNAVAILABLE : DIDIT_VERIFICATION_FALLBACK;
  return { note, nodes, reviewRequired: reason === DIDIT_RETRY_UNAVAILABLE };
}

function validatedResubmissionNodes(preview: any, report: any, expectedEmail: string, requestedNodes: Array<{ node_id: string; feature: string }>) {
  const nodes = preview?.nodes_to_resubmit;
  if (typeof preview?.recipient !== "string" || preview.recipient.trim().toLowerCase() !== expectedEmail.trim().toLowerCase() ||
      preview?.requires_user_action !== true || !Array.isArray(nodes) || !nodes.length || !requestedNodes.length) return null;
  const seen = new Set<string>();
  const normalized: Array<{ node_id: string; feature: string }> = [];
  for (const node of nodes) {
    const field = resubmissionFeatureFields[node?.feature];
    if (!field || typeof node.node_id !== "string" || !/^[A-Za-z0-9_.:-]{1,200}$/.test(node.node_id) || !Array.isArray(report[field])) return null;
    const key = `${field}:${node.node_id}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const matching = report[field].filter((row: any) => row?.node_id === node.node_id);
    if (!matching.length || !matching.every((row: any) => resubmittableFeatureStatuses.has(row.status))) return null;
    normalized.push({ node_id: node.node_id, feature: node.feature === "PROOF_OF_ADDRESS" ? "POA" : node.feature });
  }
  const requestedKeys = requestedNodes.map(node => `${resubmissionFeatureFields[node.feature]}:${node.node_id}`).sort();
  const previewKeys = normalized.map(node => `${resubmissionFeatureFields[node.feature]}:${node.node_id}`).sort();
  if (requestedKeys.length !== previewKeys.length || requestedKeys.some((key, index) => key !== previewKeys[index])) return null;
  return normalized;
}

const diditReviewFeatureLabels: Record<string, string> = {
  id_verifications: "photo ID",
  liveness_checks: "selfie check",
  face_matches: "face match",
  poa_verifications: "proof of address",
  aml_screenings: "screening",
};

function diditReviewReason(decision: any): string {
  if (hasDiditAddressMismatch(decision)) return diditAddressMismatchNotes.manual_review;
  const warnings: any[] = Array.isArray(decision?.warnings) ? [...decision.warnings] : [];
  if (Array.isArray(decision?.decision_trace?.status_warnings)) warnings.push(...decision.decision_trace.status_warnings);
  const reviewFeatures = new Set<string>();
  for (const [field, label] of Object.entries(diditReviewFeatureLabels)) {
    const rows = Array.isArray(decision?.[field]) ? decision[field] : [];
    for (const row of rows) {
      if (row?.status === "In Review") reviewFeatures.add(label);
      if (Array.isArray(row?.warnings)) warnings.push(...row.warnings);
    }
  }
  const summaries = [...new Set(warnings
    .map(warning => typeof warning?.short_description === "string"
      ? safeProviderGuidance(warning.short_description, 180)
      : "")
    .filter(Boolean))].slice(0, 2);
  if (summaries.length)
    return `Didit requested a team review: ${summaries.join("; ")}`.slice(0, 400);
  if (reviewFeatures.size)
    return `Didit requested a team review of the ${[...reviewFeatures].join(" and ")}.`;
  const risks = [...new Set(warnings
    .map(warning => typeof warning?.risk === "string" ? warning.risk.replace(/[^A-Za-z0-9 _-]/g, " ").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() : "")
    .filter(Boolean))].slice(0, 2);
  if (risks.length)
    return `Didit requested a team review (${risks.join("; ")}).`;
  return "Didit requested a team review. The rental remains pending until the case is resolved.";
}

async function retrieveExpectedStatus(ctx:any,apiKey: string, sessionId: string, bookingId: any, email: string, workflowId: string, targetStatus: string) {
  try {
    const session = await retrieveRentalSession(ctx,apiKey,workflowId,sessionId,bookingId,email);
    return session.workflow_id === workflowId && session.status === targetStatus ? session : null;
  } catch {
    return null;
  }
}

async function reconcileReviewAudit(ctx: any, bookingId: any, booking: any, report: any, apiKey: string): Promise<boolean> {
  const claim = booking.diditReviewClaim;
  const expected = claim?.decision === "approve" ? "Approved" : claim?.decision === "decline" ? "Declined" : ["resubmit", "renter-resubmit"].includes(claim?.decision) ? "Resubmitted" : null;
  const approvedAfterResubmission = ["resubmit", "renter-resubmit"].includes(claim?.decision) && report.status === "Approved";
  if (!claim?.outcomeUnknown || !/^[a-f0-9]{32}$/.test(claim.auditMarker ?? "") || claim.sessionId !== booking.diditSessionId || !expected || (report.status !== expected && !approvedAfterResubmission) || !Number.isSafeInteger(claim.startedAt)) return false;
  try {
    const response = await fetch(`https://verification.didit.me/v3/sessions/${booking.diditSessionId}/reviews/?limit=50`, { headers: { "x-api-key": apiKey }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return false;
    const page: any = await response.json();
    if (!Array.isArray(page?.results) || page.results.length > 50) return false;
    const suffix = `\n[DBC review ${claim.auditMarker}]`;
    const found = page.results.some((entry: any) => {
      const createdAt = typeof entry?.created_at === "string" ? Date.parse(entry.created_at) : NaN;
      return entry?.activity_type === "STATUS_UPDATED" && entry.actor_type === "API_KEY" && entry.new_status === expected &&
        typeof entry.comment === "string" && entry.comment.endsWith(suffix) && Number.isFinite(createdAt) &&
        createdAt >= claim.startedAt - 60_000 && createdAt <= Date.now() + 60_000;
    });
    if (!found) return false;
    return await ctx.runMutation(internal.diditReviewClaims.reconcileConfirmed, { bookingId, sessionId: booking.diditSessionId, providerStatus: report.status, expectedMarker: claim.auditMarker });
  } catch { return false; }
}

async function releaseRejectedReviewWrite(ctx: any, bookingId: any, booking: any, requestId: string,
  marker: string, apiKey: string, workflowId: string, originalStatus: string): Promise<boolean> {
  // A definitive client rejection alone is insufficient. Verify the same
  // provider session is still in its original state before releasing the fence.
  try {
    const report = await retrieveRentalSession(ctx, apiKey, workflowId, booking.diditSessionId, bookingId, booking.guestEmail);
    if (report.workflow_id !== workflowId || report.status !== originalStatus) return false;
    return await ctx.runMutation(internal.diditReviewClaims.release, {
      bookingId, requestId, sessionId: booking.diditSessionId,
      rejectedWrite: { marker, accountId: booking.accountId ?? null, email: booking.guestEmail,
        eventId: booking.diditEventId ?? null, eventAt: booking.diditEventAt ?? null,
        manualDecisionAt: booking.diditManualDecisionAt ?? null,
        providerStatus: report.status, localStatus: booking.idVerifyStatus },
    });
  } catch { return false; }
}

function config() {
  const cfg = readDiditConfiguration();
  if (!cfg)
    throw new Error("Automatic verification is temporarily unavailable. Please contact us before paying.");
  return cfg;
}

/** Prepare evidence only. A later atomic step must recheck the candidate before fencing. */
export const inspectNoHandoverClosure = internalAction({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args): Promise<unknown> => {
    const candidate: NoHandoverCandidate | null = await ctx.runQuery((internal as any).noHandoverClosure.candidate, args);
    if (!candidate) return null;
    const cfg = config();
    const providerReadStartedAt = Date.now();
    const decision = await retrieveSession(cfg.apiKey, candidate.provider.sessionId, String(args.bookingId), candidate.provider.email);
    if (decision.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
    if (!["Declined", "Expired", "Abandoned"].includes(decision.status)) return null;
    const allocation = await ctx.runAction(internal.sharedStockBridge.send, { request: { operation: "inspectNoHandoverAllocation",
      args: { bookingId: String(candidate.bookingId), bookingRevision: candidate.bookingRevision, items: candidate.items } } });
    if (allocation.status !== "confirmed") return null;
    const current: NoHandoverCandidate | null = await ctx.runQuery((internal as any).noHandoverClosure.candidate, args);
    const key = noHandoverCandidateKey(candidate);
    if (!current || noHandoverCandidateKey(current) !== key) return null;
    const { provider, ...evidence } = current;
    const candidateDigest = createHash("sha256").update(key).digest("hex");
    return { ...evidence, candidateDigest, managerMirrorId: allocation.result.mirrorId,
      providerSessionId: provider.sessionId, providerStatus: decision.status, providerReadStartedAt };
  },
});

export const beginNoHandoverClosure = internalAction({
  args: { token: v.string(), bookingId: v.id("bookings"), decisionId: v.string(), reason: v.string() },
  handler: async (ctx, { token, bookingId, decisionId, reason }): Promise<{ closed: boolean; replayed?: boolean }> => {
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled") throw Error("No-handover closure is unavailable.");
    const ops = (internal as any).noHandoverClosure;
    // Authorization is checked during the stage and again before a resumed release.
    const status = await ctx.runQuery(ops.authorizedDecision, { token, bookingId, decisionId, reason });
    if (status !== "resume") {
      const evidence = await ctx.runAction((internal as any).didit.inspectNoHandoverClosure, { token, bookingId });
      if (!evidence) return { closed: false };
      const { candidateDigest, bookingRevision, managerMirrorId, allocationFingerprint,
        providerSessionId, providerStatus, providerReadStartedAt, observationRequestId } = evidence;
      await ctx.runMutation(ops.begin, { token, bookingId, decisionId, reason, candidateDigest, bookingRevision, managerMirrorId,
        allocationFingerprint, providerSessionId, providerStatus, providerReadStartedAt, observationRequestId });
    }
    return await ctx.runAction(ops.release, { bookingId, decisionId });
  },
});

function adminConfig() {
  try {
    return config();
  } catch (error) {
    const message = diditAdminRecoveryMessage(error);
    if (message) throw new Error(message);
    throw error;
  }
}

// Read the provider's current decision without changing the booking or returning
// document data, session URLs, identity fields or provider warning payloads.
export const inspectForAdminGaffer = internalAction({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args): Promise<{
    state: "recorded" | "unavailable";
    decision?: string;
    checks?: { feature: string; status: string }[];
    addressMismatch?: boolean;
    audit?: DiditAuditSignals & { outcome: string };
    checkedAt?: number;
  }> => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled")
      await ctx.runMutation(internal.adminAccountSessionV2.authorizeDiditReview, { token: args.token });
    else await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token: args.token, fn: "didit.inspectForAdminGaffer" });
    const scope = { token: args.token, accountId: args.accountId, bookingId: args.bookingId, includeArchive: true };
    await ctx.runQuery(internal.adminGafferScope.recheck, scope);
    const read = () => ctx.runQuery(internal.bookings.verificationAccess, { bookingId: args.bookingId });
    const booking: any = await read();
    if (!booking || booking.readOwnerAccountId !== args.accountId ||
        booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        typeof booking.guestEmail !== "string") return { state: "unavailable" };
    const cfg = adminConfig();
    const report = await retrieveAdminSession(ctx, cfg.apiKey, cfg.workflowId, booking.diditSessionId, args.bookingId, booking.guestEmail);
    if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
    const latest: any = await read();
    await ctx.runQuery(internal.adminGafferScope.recheck, scope);
    if (!latest || latest.readOwnerAccountId !== args.accountId ||
        latest.diditSessionId !== booking.diditSessionId || latest.guestEmail !== booking.guestEmail ||
        latest.verificationProvider !== "didit" ||
        latest.diditSessionId !== booking.diditSessionId ||
        JSON.stringify([diditProviderReadFence(latest), latest.diditEventId, latest.diditEventAt, latest.diditManualDecisionAt]) !==
        JSON.stringify([diditProviderReadFence(booking), booking.diditEventId, booking.diditEventAt, booking.diditManualDecisionAt]))
      return { state: "unavailable" };
    const statuses = new Set(["Approved", "In Review", "Declined", "Resubmitted", "Abandoned", "Expired", "Kyc Expired", "Awaiting User", "Not Started", "In Progress"]);
    const decision = statuses.has(report.status) ? report.status : "Unknown";
    const checks: { feature: string; status: string }[] = [];
    for (const [field, feature] of Object.entries(diditReviewFeatureLabels)) {
      const rows = Array.isArray(report[field]) ? report[field] : [];
      const observed = [...new Set<string>(rows.slice(0, 20).map((row: any) =>
        statuses.has(row?.status) ? row.status : "Unknown"))];
      if (observed.length) checks.push({ feature, status: observed.join(", ") });
    }
    const mapped = mapDecision(report.status, report);
    const signals = diditAuditSignals(report.status, report);
    const audit = { ...signals, outcome: mapped ? diditAutoAuditOutcome(mapped.status, mapped.note, signals) : "none" };
    return { state: "recorded", decision, checks, addressMismatch: hasDiditAddressMismatch(report), audit, checkedAt: Date.now() };
  },
});

export const laterHandoverSession=action({args:{bookingId:v.id("bookings"),accountToken:v.string()},handler:async(ctx,{bookingId,accountToken}):Promise<{url:string|null;updated?:boolean}>=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !HISTORICAL_WEBHOOK_ROUTING_READY || !ROTATED_SOURCE_AUTH_READY || !SOURCE_LEVEL_FENCE_READY)throw Error("Contact the team to arrange verification for this pickup.");
  if(!await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId}))throw Error("Please sign in to verify this booking.");
  const booking:any=await ctx.runQuery(internal.bookings.verificationAccess,{bookingId});
  if(!booking?.accountId || booking.verificationOwnerAllowed===false)throw Error("This rental cannot start a new check.");
  const cfg=config(),state:any=await ctx.runQuery((internal as any).laterHandoverAuthority.renterState,{bookingId,accountId:booking.accountId});
  if(!state || state.kind==="busy")throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
  if(state.kind==="open"){
    const report=await retrieveSession(cfg.apiKey,state.sessionId,"",state.email,false,undefined,{kind:"later_handover",claimId:state.claimId,sessionId:state.sessionId,email:state.email,attemptId:state.attemptId,workflowId:cfg.workflowId});
    const latest:any=await ctx.runQuery((internal as any).laterHandoverAuthority.renterState,{bookingId,accountId:booking.accountId});
    if(!latest || latest.kind!=="open" || latest.claimId!==state.claimId || latest.sessionId!==state.sessionId || !await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId}))throw new VerificationReusePending("Your verification changed. Refresh and try again.");
    if(resumableSessionStatuses.includes(report.status) && typeof report.session_url==="string" && hostedSessionUrl.test(report.session_url))return {url:report.session_url};
    return {url:null,updated:true};
  }
  const attemptId=randomUUID(),claim:any=await ctx.runMutation((internal as any).laterHandoverAuthority.reserve,{bookingId,accountId:booking.accountId,attemptId,snapshot:state.snapshot});
  if(claim.kind!=="owner")throw new VerificationReusePending("Another verification may be in progress. Please try again shortly.");
  if(!await ctx.runMutation((internal as any).laterHandoverAuthority.markDispatched,{claimId:claim.claimId,attemptId})){
    await ctx.runMutation((internal as any).laterHandoverAuthority.releaseUndispatched,{claimId:claim.claimId,attemptId});
    throw Error("The rental changed. Refresh before continuing.");
  }
  const vendor=`dbc-later-${claim.claimId}`,response=await fetch(sessionApi,{method:"POST",headers:{"content-type":"application/json","x-api-key":cfg.apiKey},signal:AbortSignal.timeout(20000),body:JSON.stringify({workflow_id:cfg.workflowId,vendor_data:vendor,metadata:{dbc_creation_attempt:attemptId},language:"en",contact_details:{email:state.email,send_notification_emails:false},...(process.env.APP_URL?{callback:new URL(`/account/verification/${bookingId}`,process.env.APP_URL).toString(),callback_method:"both"}:{})})});
  if(!response.ok)throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
  const created:any=await response.json();
  if(!/^[A-Za-z0-9_-]{8,100}$/.test(created.session_id??"") || created.workflow_id!==cfg.workflowId || typeof created.url!=="string" || !hostedSessionUrl.test(created.url))throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
  const report=await retrieveSession(cfg.apiKey,created.session_id,"",state.email,false,undefined,{kind:"later_handover",claimId:String(claim.claimId),sessionId:created.session_id,email:state.email,attemptId,workflowId:cfg.workflowId});
  if(report.session_url!==created.url)throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
  if(!await ctx.runMutation((internal as any).laterHandoverAuthority.bindProviderSession,{claimId:claim.claimId,attemptId,sessionId:created.session_id,workflowId:cfg.workflowId,vendorData:vendor,contactEmail:state.email}))throw new VerificationReusePending("Your verification link is being checked. Contact the team.");
  if(!await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId}))throw Error("Please sign in to verify this booking.");
  return {url:created.url};
}});

export const shadowBookingSession = action({
  args:{bookingId:v.id("bookings"),accountToken:v.string()},
  handler:async(ctx,{bookingId,accountToken}):Promise<{url:string|null;updated?:boolean}>=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY)throw Error("Contact the team to arrange verification for these dates.");
    if(!await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId}))throw Error("Please sign in to verify this booking.");
    const booking:any=await ctx.runQuery(internal.bookings.verificationAccess,{bookingId});
    if(!booking?.accountId||!booking.guestEmail||booking.verificationOwnerAllowed===false)throw Error("This rental cannot start a new check.");
    const cfg=config(),existing:any=await ctx.runQuery((internal as any).diditShadow.renterState,{bookingId,accountId:booking.accountId});
    if(existing){
      const response=await fetch(`${sessionApi}${existing.sessionId}/decision/`,{headers:{"x-api-key":cfg.apiKey},signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw new VerificationReusePending("Your verification link is being checked. Please try again shortly.");
      const report:any=await response.json();
      const current:any=await ctx.runQuery((internal as any).diditShadow.renterState,{bookingId,accountId:booking.accountId});
      if(!current||current.shadowId!==existing.shadowId||current.sessionId!==existing.sessionId||current.attemptId!==existing.attemptId||
          !await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId})||
          !matchesDiditProviderBinding(report,{kind:"proposal",...current,workflowId:cfg.workflowId}))throw Error("Verification changed. Refresh this rental before continuing.");
      if(resumableSessionStatuses.includes(report.status)&&typeof report.session_url==="string"&&hostedSessionUrl.test(report.session_url))return {url:report.session_url};
      return {url:null,updated:true};
    }
    const attemptId=randomUUID();
    const claim:any=await ctx.runMutation((internal as any).diditShadow.claimCreation,{bookingId,accountId:booking.accountId,attemptId});
    if(claim.kind!=="owner")throw new VerificationReusePending("Another verification may be in progress. Contact the team before trying again.");
    const shadowId=claim.shadowId;
    const claimed:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
    if(!claimed?.email||claimed.accountId!==booking.accountId){await ctx.runMutation((internal as any).diditShadow.releaseUndispatchedCreation,{shadowId,attemptId});throw Error("The rental changed. Refresh before continuing.");}
    if(!await ctx.runMutation((internal as any).diditShadow.markCreationDispatched,{shadowId,attemptId})){
      await ctx.runMutation((internal as any).diditShadow.releaseUndispatchedCreation,{shadowId,attemptId});
      throw Error("The rental changed. Refresh before continuing.");
    }
    const response=await fetch(sessionApi,{method:"POST",headers:{"content-type":"application/json","x-api-key":cfg.apiKey},signal:AbortSignal.timeout(20000),body:JSON.stringify({workflow_id:cfg.workflowId,vendor_data:`dbc-proposal-${shadowId}`,metadata:{dbc_creation_attempt:attemptId},language:"en",contact_details:{email:claimed.email,send_notification_emails:false},...(process.env.APP_URL?{callback:new URL(`/account/verification/${bookingId}`,process.env.APP_URL).toString(),callback_method:"both"}:{})})});
    if(!response.ok)throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
    const created:any=await response.json();
    if(!created.session_id||created.workflow_id!==cfg.workflowId||typeof created.url!=="string"||!hostedSessionUrl.test(created.url))throw new VerificationReusePending("Your verification link is being checked. Please do not start another.");
    if(!await ctx.runMutation((internal as any).diditShadow.bindCreatedSession,{shadowId,attemptId,sessionId:created.session_id}))throw new VerificationReusePending("Your verification link is being checked. Contact the team.");
    if(!await ctx.runQuery(internal.accounts._ownsRental,{token:accountToken,bookingId}))throw Error("Please sign in to verify this booking.");
    const current:any=await ctx.runQuery((internal as any).diditShadow.renterState,{bookingId,accountId:booking.accountId});
    if(!current||current.shadowId!==shadowId||current.sessionId!==created.session_id||current.attemptId!==attemptId)
      throw new VerificationReusePending("Verification changed. Refresh this rental before continuing.");
    return {url:created.url};
  },
});

export const recoverShadowCreation = internalAction({
  args:{shadowId:v.id("didit_shadow_verifications"),attemptId:v.string(),attempt:v.number()},
  handler:async(ctx,{shadowId,attemptId,attempt})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY||!Number.isSafeInteger(attempt)||attempt<0||attempt>5)return;
    const shadow:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
    if(!shadow||shadow.state!=="unknown"||shadow.attemptId!==attemptId)return;
    try{
      const cfg=config(),vendor=`dbc-proposal-${shadowId}`,endpoint=new URL("https://verification.didit.me/v3/sessions/");
      endpoint.searchParams.set("vendor_data",vendor);endpoint.searchParams.set("session_kind","user");endpoint.searchParams.set("limit","50");
      const signal=AbortSignal.timeout(20000),response=await fetch(endpoint,{headers:{"x-api-key":cfg.apiKey},signal});
      if(!response.ok)throw Error("Provider recovery unavailable");
      const page:any=await response.json();if(!Array.isArray(page.results)||page.next!==null||page.results.length>50)throw Error("Provider recovery incomplete");
      const matches:any[]=[];
      for(const row of page.results){
        if(row?.vendor_data!==vendor||row.session_kind!=="user"||!/^[A-Za-z0-9_-]{8,100}$/.test(row.session_id??""))throw Error("Provider recovery inconsistent");
        const read=await fetch(`${sessionApi}${row.session_id}/decision/`,{headers:{"x-api-key":cfg.apiKey},signal});if(!read.ok)throw Error("Provider recovery unavailable");
        const result:any=await read.json();
        if(result.session_id!==row.session_id||result.vendor_data!==vendor||result.session_kind!=="user")throw Error("Provider recovery inconsistent");
        if(result.metadata?.dbc_creation_attempt===attemptId){
          if(result.workflow_id!==cfg.workflowId||result.contact_details?.email?.trim().toLowerCase()!==shadow.email?.trim().toLowerCase())throw Error("Provider recovery inconsistent");
          matches.push(result);
        }
        if(matches.length>1)throw Error("Provider recovery ambiguous");
      }
      if(matches.length===1&&await ctx.runMutation((internal as any).diditShadow.bindCreatedSession,{shadowId,attemptId,sessionId:matches[0].session_id}))return;
    }catch{}
    if(attempt<5)await ctx.scheduler.runAfter(60000,(internal as any).didit.recoverShadowCreation,{shadowId,attemptId,attempt:attempt+1});
    else await ctx.runMutation((internal as any).diditShadow.flagUnknownCreation,{shadowId,attemptId});
  },
});

export const recoverLaterHandoverCreation=internalAction({args:{claimId:v.id("didit_later_handover_claims"),attemptId:v.string(),attempt:v.number()},handler:async(ctx,{claimId,attemptId,attempt})=>{
  if(!LATER_HANDOVER_REVERIFICATION_READY || !/^[0-9a-f-]{36}$/i.test(attemptId) || !Number.isSafeInteger(attempt) || attempt<0 || attempt>5)return;
  const claim:any=await ctx.runQuery((internal as any).laterHandoverAuthority.creationState,{claimId});
  if(!claim || claim.state!=="unknown" || claim.attemptId!==attemptId)return;
  try{
    const cfg=config(),vendor=`dbc-later-${claimId}`,endpoint=new URL("https://verification.didit.me/v3/sessions/");
    endpoint.searchParams.set("vendor_data",vendor);endpoint.searchParams.set("session_kind","user");endpoint.searchParams.set("limit","50");
    const signal=AbortSignal.timeout(20000),response=await fetch(endpoint,{headers:{"x-api-key":cfg.apiKey},signal});
    if(!response.ok)throw Error("Provider recovery unavailable");
    const page:any=await response.json();if(!Array.isArray(page.results)||page.next!==null||page.results.length>50)throw Error("Provider recovery incomplete");
    const matches:any[]=[];
    for(const row of page.results){
      if(row?.vendor_data!==vendor || row.session_kind!=="user" || !/^[A-Za-z0-9_-]{8,100}$/.test(row.session_id??""))throw Error("Provider recovery inconsistent");
      const read=await fetch(`${sessionApi}${row.session_id}/decision/`,{headers:{"x-api-key":cfg.apiKey},signal});if(!read.ok)throw Error("Provider recovery unavailable");
      const report:any=await read.json();
      if(report.session_id!==row.session_id || report.vendor_data!==vendor || report.session_kind!=="user")throw Error("Provider recovery inconsistent");
      if(report.metadata?.dbc_creation_attempt===attemptId){
        if(report.workflow_id!==cfg.workflowId || report.contact_details?.email?.trim().toLowerCase()!==claim.email)throw Error("Provider recovery inconsistent");
        matches.push(report);
      }
      if(matches.length>1)throw Error("Provider recovery ambiguous");
    }
    if(matches.length===1 && await ctx.runMutation((internal as any).laterHandoverAuthority.bindProviderSession,{claimId,attemptId,sessionId:matches[0].session_id,workflowId:cfg.workflowId,vendorData:vendor,contactEmail:claim.email}))return;
  }catch{}
  if(attempt<5)await ctx.scheduler.runAfter(60000,(internal as any).didit.recoverLaterHandoverCreation,{claimId,attemptId,attempt:attempt+1});
  else await ctx.runMutation((internal as any).laterHandoverAuthority.flagUnknownCreation,{claimId,attemptId});
}});

export const reconcileShadowDecision = internalAction({
  args:{shadowId:v.id("didit_shadow_verifications"),attempt:v.number()},
  handler:async(ctx,{shadowId,attempt})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY||!Number.isSafeInteger(attempt)||attempt<0||attempt>5)return;
    const shadow:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
    if(!shadow||shadow.state!=="open"||!shadow.sessionId||!shadow.needsReconciliation)return;
    try{
      const source:any=await ctx.runQuery((internal as any).diditShadow.providerSource,{shadowId});
      if(!source||source.sessionId!==shadow.sessionId)return;
      const cfg=config(),response=await fetch(`${sessionApi}${shadow.sessionId}/decision/?include=resubmissions`,{headers:{"x-api-key":cfg.apiKey},signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error("Provider decision unavailable");
      const report:any=await response.json();
      if(!matchesDiditProviderBinding(report,{kind:"proposal",...source,workflowId:cfg.workflowId}))throw Error("Provider decision binding failed");
      const mapped=mapDecision(report.status,report);if(!mapped)throw Error("Provider decision unsupported");
      if(await ctx.runMutation((internal as any).diditShadow.recordProviderSnapshot,{shadowId,sessionId:shadow.sessionId,expectedEventId:shadow.providerEventId??null,expectedEventAt:shadow.providerEventAt??null,expectedEventRevision:shadow.providerEventRevision??0,providerStatus:report.status,mappedStatus:mapped.status,...(mapped.decisionAt?{decisionAt:mapped.decisionAt}:{}),...(mapped.checks?{checks:mapped.checks}:{})}))return;
      const latest:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
      if(!latest||latest.state!=="open"||latest.sessionId!==shadow.sessionId||(latest.providerEventRevision??0)!==(shadow.providerEventRevision??0))return;
    }catch{}
    if(attempt<5)await ctx.scheduler.runAfter(60000,(internal as any).didit.reconcileShadowDecision,{shadowId,attempt:attempt+1});
    else await ctx.runMutation((internal as any).diditShadow.flagDecisionRecovery,{shadowId,sessionId:shadow.sessionId,eventRevision:shadow.providerEventRevision??0});
  },
});

export const qualifyShadowApproval = internalAction({
  args:{shadowId:v.id("didit_shadow_verifications"),attempt:v.optional(v.number())},
  handler:async(ctx,{shadowId,attempt=0})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY||!Number.isSafeInteger(attempt)||attempt<0||attempt>5)return;
    try{
      const evidence:any=await ctx.runQuery((internal as any).verificationArchive.shadowEvidenceCandidate,{shadowId});
      const shadow:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
      const source:any=await ctx.runQuery((internal as any).diditShadow.providerSource,{shadowId});
      if(!evidence||!shadow||!source||shadow.sessionId!==evidence.sessionId||source.sessionId!==shadow.sessionId)return;
      const checkedAt=Date.now(),cfg=config();
      const response=await fetch(`${sessionApi}${shadow.sessionId}/decision/?include=resubmissions`,{headers:{"x-api-key":cfg.apiKey},signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error("Provider decision unavailable");
      const report:any=await response.json();
      if(!matchesDiditProviderBinding(report,{kind:"proposal",...source,workflowId:cfg.workflowId}))throw Error("Provider decision binding failed");
      const mapped=mapDecision(report.status,report);
      if(report.status!=="Approved"||mapped?.status!=="verified"||!mapped.decisionAt||mapped.decisionAt!==shadow.decisionAt){
        await ctx.runMutation((internal as any).diditShadow.invalidateQualification,{shadowId,sessionId:shadow.sessionId,eventRevision:evidence.eventRevision});
        return;
      }
      await ctx.runMutation((internal as any).diditShadow.recordQualification,{shadowId,evidence,checkedAt,decisionAt:mapped.decisionAt,...(mapped.personKey?{personKey:mapped.personKey}:{}),...(mapped.documentExpiresAt?{documentExpiresAt:mapped.documentExpiresAt}:{})});
      return;
    }catch{
      if(attempt<5)await ctx.scheduler.runAfter(60000,(internal as any).didit.qualifyShadowApproval,{shadowId,attempt:attempt+1});
      else await ctx.runMutation((internal as any).diditShadow.flagQualificationFailure,{shadowId});
    }
  },
});

export const reconcilePromotedShadow = internalAction({
  args:{shadowId:v.id("didit_shadow_verifications"),attempt:v.number()},
  handler:async(ctx,{shadowId,attempt})=>{
    if(!PROPOSED_DATE_REVERIFICATION_READY||!Number.isSafeInteger(attempt)||attempt<0||attempt>5)return;
    const shadow:any=await ctx.runQuery((internal as any).diditShadow.creationState,{shadowId});
    if(!shadow||shadow.state!=="promoted"||!shadow.sessionId||!shadow.needsReconciliation)return;
    try{
      const source:any=await ctx.runQuery((internal as any).diditShadow.promotedProviderSource,{bookingId:shadow.bookingId,sessionId:shadow.sessionId});
      const booking:any=await ctx.runQuery(internal.bookings.verificationAccess,{bookingId:shadow.bookingId});
      if(!source||!booking){await ctx.runMutation((internal as any).diditShadow.flagQualificationFailure,{shadowId});return;}
      if(source.eventRevision!==(shadow.providerEventRevision??0))return;
      const cfg=config(),readStartedAt=Date.now();
      const report=await retrieveSession(cfg.apiKey,shadow.sessionId,String(shadow.bookingId),source.email,false,undefined,{kind:"proposal",...source,workflowId:cfg.workflowId});
      const mapped=mapDecision(report.status,report);
      if(!mapped)throw Error("Provider decision unsupported");
      const saved=await ctx.runMutation(internal.bookings.setDiditResult,{
        bookingId:shadow.bookingId,sessionId:shadow.sessionId,eventId:`shadow-reconcile-${shadowId}-${source.eventRevision}`,eventAt:readStartedAt,
        providerStatus:report.status,reconciliation:true,requireApplied:true,expectedEventId:booking.diditEventId??null,expectedEventAt:booking.diditEventAt??null,
        expectedManualDecisionAt:booking.diditManualDecisionAt??null,expectedLateBlockedEventId:booking.verificationLateBlockedEventId??null,
        expectedLateBlockedEventAt:booking.verificationLateBlockedEventAt??null,shadowFence:{shadowId,eventRevision:source.eventRevision},...mapped,
      });
      if(!saved)throw Error("Provider decision changed during reconciliation");
      await ctx.runMutation((internal as any).diditShadow.markPromotedReconciled,{shadowId,sessionId:shadow.sessionId,eventRevision:source.eventRevision});
      return;
    }catch{
      if(attempt<5)await ctx.scheduler.runAfter(60000,(internal as any).didit.reconcilePromotedShadow,{shadowId,attempt:attempt+1});
      else await ctx.runMutation((internal as any).diditShadow.flagQualificationFailure,{shadowId});
    }
  },
});

/** Create or reopen the one booking-bound Didit workflow. Only the paid renter can
 * receive its hosted URL; the API key never reaches the browser. */
export const bookingSession = action({
  args: {
    bookingId: v.id("bookings"),
    accountToken: v.optional(v.string()),
    checkoutSessionId: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<{ url: string | null; reused?: boolean; updated?: boolean; waitingForBookingId?: string }> => {
    let booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
    let authorized = false;
    let authorizedByAccount = false;
    if (booking && a.accountToken) {
      authorized = await ctx.runQuery(internal.accounts._ownsRental, { token: a.accountToken, bookingId: a.bookingId });
      authorizedByAccount = authorized;
    }
    if (booking && !authorized && a.checkoutSessionId && (!booking.stripeCheckoutSessionId || booking.stripeCheckoutSessionId === a.checkoutSessionId)) {
      const key = process.env.STRIPE_SECRET_KEY;
      if (key) {
        try {
          const session = await new Stripe(key).checkout.sessions.retrieve(a.checkoutSessionId);
          authorized = session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status) && session.metadata?.bookingId === a.bookingId && (!booking.stripeCheckoutSessionId || session.id === booking.stripeCheckoutSessionId);
        } catch { authorized = false; }
      }
    }
    if (!authorized) throw new Error("Please sign in to verify this booking.");
    const restartRequested = !!booking && hasCurrentDiditRestartIntent(booking);
    const savedReuseEligible = booking && !restartRequested && (booking.accountAccessRequired === false || booking.verificationReuseTargetAttested === true) && !booking.diditCreationUnknown &&
      verificationReuseEligibleStatus(booking) &&
      booking.idVerificationSource !== "manual" && !booking.diditManualDecisionAt && !booking.verificationFreshRequired;
    if (booking?.noHandoverClosurePending)
      throw new VerificationNoHandover();
    if (!booking || booking.verificationProvider !== "didit" || !verificationBookingOpen(booking.status) ||
        (!["required", "processing", "requires_input"].includes(booking.idVerifyStatus ?? "required") &&
          !(booking.idVerifyStatus === "verified" && verificationSessionCanOpen(booking)) &&
          !(savedReuseEligible && ["manual_review", "rejected"].includes(booking.idVerifyStatus)) && !restartRequested))
      throw new Error("This booking is not ready for verification.");
    if (verificationWindowClosed(booking))
      throw new Error("Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.");
    if (booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking))
      throw new Error("Complete the rental payment before opening verification.");
    if (!verificationCanStart(booking)) throw Error("This booking is not ready for verification. Refresh your rental or contact the team.");
    if (booking.verificationOwnerAllowed === false) throw new Error("Verification is unavailable for this account. Contact the team.");
    assertRenterVerificationCanOpen(booking);
    const openingAccountId = booking.accountId, openingEmail = booking.guestEmail, openingStatus = booking.idVerifyStatus;
    const currentAccess = (current: any, sessionId?: string, allowApprovedReuse = false) => {
      if (current?.noHandoverClosurePending)
        throw new VerificationNoHandover();
      if (current && current.accountId === openingAccountId && current.guestEmail === openingEmail)
        assertRenterVerificationCanOpen(current);
      return !!current && current.verificationOwnerAllowed !== false &&
        current.accountId === openingAccountId && current.guestEmail === openingEmail &&
        (!sessionId || current.diditSessionId === sessionId) && (allowApprovedReuse ? verificationCanStart(current) :
          (current.idVerifyStatus !== "verified" || openingStatus === "verified") && verificationSessionCanOpen(current));
    };
    const renterResult = async <T extends {url:string|null;waitingForBookingId?:string}>(result:T):Promise<T> => {
      if (authorizedByAccount && !await ctx.runQuery(internal.accounts._ownsRental, { token: a.accountToken!, bookingId: a.bookingId }))
        throw new Error("Verification changed. Sign in and refresh this rental before continuing.");
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
      if (current?.noHandoverClosurePending)
        throw new VerificationNoHandover();
      if (!current || current.verificationOwnerAllowed === false || current.accountId !== openingAccountId || current.guestEmail !== openingEmail || !verificationBookingOpen(current.status) || current.cancellationPending || current.returnPending || !authorizedByAccount && current.stripeCheckoutSessionId && current.stripeCheckoutSessionId !== a.checkoutSessionId)
        throw new Error("Verification changed. Refresh this rental before continuing.");
      assertRenterVerificationCanOpen(current);
      if (result.waitingForBookingId) {
        if (!authorizedByAccount || !await ctx.runQuery(internal.accounts._ownsRental, { token: a.accountToken!, bookingId: result.waitingForBookingId as any }))
          throw new VerificationReusePending("Your verification is being checked by the team. Please contact us in your rental conversation if you need help.");
        const source: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: result.waitingForBookingId as any });
        if (!source || source.noHandoverClosurePending || source.verificationOwnerAllowed === false || source.verificationProvider !== "didit" || !verificationBookingOpen(source.status) || source.cancellationPending || source.returnPending || source.idVerifyStatus === "rejected" && !source.diditCreationUnknown && !source.diditRecoveredUnusedSessionId)
          throw new VerificationReusePending("Your verification changed. Please try again shortly.");
      }
      return result;
    };
    const renterLink = async (sessionId: string, url: string) => {
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
      if (!currentAccess(current, sessionId)) throw new Error("Verification changed. Refresh this rental before continuing.");
      return await renterResult({url});
    };

    const originalSessionId = booking.diditSessionId;
    let diditClaimId: string | undefined;
    let openingFailureSessionId = originalSessionId;
    try {
    if (savedReuseEligible) {
      if(await ctx.runQuery(internal.bookings.reuseVerificationPotential,{bookingId:a.bookingId}) === true &&
         !(await ctx.runQuery(internal.bookings.reuseVerificationCandidate,{bookingId:a.bookingId})))
        if (booking.verificationInProgressFrom) {
          await ctx.runMutation(internal.bookings.requestDiditCreationRecovery, { bookingId: booking.verificationInProgressFrom });
          return await renterResult({ url: null, waitingForBookingId: String(booking.verificationInProgressFrom) });
        }
        else throw new VerificationReusePending("Your saved verification is being checked. Please try again shortly or contact the team in your rental conversation.");
      if(await ctx.runQuery(internal.bookings.reuseVerificationPotential,{bookingId:a.bookingId}) === true) {
        await ctx.runAction(internal.didit.reuseVerification, { bookingId: a.bookingId });
        booking = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
        if (currentAccess(booking, undefined, true) && booking.idVerifyStatus === "verified") return await renterResult({ url: null, reused: true });
      }
      if (!booking || !verificationCanStart(booking) || !["required", "processing", "requires_input"].includes(booking.idVerifyStatus ?? "required")) throw Error("The rental changed. Refresh its verification progress.");
      if(await ctx.runQuery(internal.bookings.reuseVerificationPotential,{bookingId:a.bookingId}) === true)
        throw new VerificationReusePending("Your saved verification is being checked. Please try again shortly or contact the team in your rental conversation.");
    }
    const cfg = config();
    if (booking.diditRecoveredUnusedSessionId && !booking.diditSessionId) {
      const deferred = await retrieveSession(cfg.apiKey, booking.diditRecoveredUnusedSessionId, String(a.bookingId), booking.guestEmail);
      if (deferred.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
      let current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
      if (!currentAccess(current) || current.diditRecoveredUnusedSessionId !== booking.diditRecoveredUnusedSessionId)
        throw new VerificationReusePending("Your verification changed. Please try again shortly.");
      if (!current.diditDeferredClaimId) {
        const slot = await ctx.runMutation(internal.bookings.claimDiditSessionSlot, { bookingId:a.bookingId, claimId:randomUUID(), protocolVersion:1 });
        if (slot?.kind === "waiting" && slot.sourceBookingId)
          return await renterResult({ url:null, waitingForBookingId:String(slot.sourceBookingId) });
        if (slot?.kind !== "owner") throw new VerificationReusePending("Your verification is being checked. Please try again shortly.");
        current = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId:a.bookingId });
        if (!currentAccess(current) || current.diditRecoveredUnusedSessionId !== booking.diditRecoveredUnusedSessionId || !current.diditDeferredClaimId)
          throw new VerificationReusePending("Your verification changed. Please try again shortly.");
      }
      const attached = await ctx.runMutation(internal.bookings.setDiditSession, { bookingId:a.bookingId, sessionId:booking.diditRecoveredUnusedSessionId, claimId:current.diditDeferredClaimId, deferred:true });
      if (!attached) throw new VerificationReusePending("Your verification is being checked. Please try again shortly.");
      const access: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId:a.bookingId });
      if (!currentAccess(access, booking.diditRecoveredUnusedSessionId)) throw Error("Verification changed. Refresh this rental before continuing.");
      if (resumableSessionStatuses.includes(deferred.status) && typeof deferred.session_url === "string" && hostedSessionUrl.test(deferred.session_url))
        return await renterLink(booking.diditRecoveredUnusedSessionId, deferred.session_url);
      const progress = await refreshBoundProgress(ctx, a.bookingId, access, false, true);
      if (["updated", "unchanged", "confirmation_retry_queued"].includes(progress.status)) return await renterResult({ url:null, updated:true });
      throw new VerificationReusePending("Your verification is still being checked. Please try again shortly.");
    }
    if (booking.diditSessionId) {
      const decisionReadAt = Date.now();
      const existing = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,booking.diditSessionId,a.bookingId,booking.guestEmail);
      if (existing.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
      if (!currentAccess(current, booking.diditSessionId))
        throw new Error("Verification changed. Refresh this rental before continuing.");
      if (restartRequested && !hasCurrentDiditRestartIntent(current)) throw Error("The restart request changed. Refresh this rental.");
      if (restartRequested && resumableSessionStatuses.includes(existing.status)) throw Error("Didit is still processing this session. Refresh the case before restarting.");
      if (resumableSessionStatuses.includes(existing.status)) {
        if (typeof existing.session_url === "string" && hostedSessionUrl.test(existing.session_url)) {
          if (verificationWindowClosed(booking))
            throw new Error("Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.");
          return await renterLink(booking.diditSessionId, existing.session_url);
        }
        throw new Error("The existing verification link is unavailable. Contact the team from your rental conversation.");
      } else if (existing.status !== "Expired" && existing.status !== "Abandoned" && !(booking.idVerifyStatus === "verified" && verificationSessionCanOpen(booking) && existing.status === "Approved")) {
        if (booking.idVerificationSource === "manual" && booking.idVerifyStatus === "requires_input")
          throw new Error("The replacement request is being prepared. Contact the team from your rental conversation.");
        const mapped = mapDecision(existing.status, existing);
        if (!mapped) throw new Error("The verification decision could not be read. Contact the team from your rental conversation.");
        const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
          bookingId: a.bookingId, sessionId: booking.diditSessionId,
          eventId: `open-progress-${booking.diditSessionId}-${decisionReadAt}`, eventAt: decisionReadAt,
          providerStatus: existing.status, reconciliation: true, requireApplied: true, expectedEventId: booking.diditEventId ?? null,
          expectedEventAt: booking.diditEventAt ?? null, expectedManualDecisionAt: booking.diditManualDecisionAt ?? null,
          expectedLateBlockedEventId: booking.verificationLateBlockedEventId ?? null,
          expectedLateBlockedEventAt: booking.verificationLateBlockedEventAt ?? null,
          readFence:diditProviderReadFence(booking),
          renterOwnerCheck: { accountId: openingAccountId ?? null, email: openingEmail }, ...mapped,
        });
        if (!saved) throw new Error("The verification session changed. Refresh this rental.");
        return await renterResult({ url: null, updated: true });
      }
    }
    {
      diditClaimId = randomUUID();
      const slot = await ctx.runMutation(internal.bookings.claimDiditSessionSlot, {
        bookingId: a.bookingId, claimId: diditClaimId, protocolVersion:1, ...(booking.diditSessionId ? { previousSessionId: booking.diditSessionId } : {}),
      });
      if (slot?.kind === "waiting" && slot.sourceBookingId) {
        await ctx.runMutation(internal.bookings.requestDiditCreationRecovery, { bookingId: slot.sourceBookingId });
        return await renterResult({ url: null, waitingForBookingId: String(slot.sourceBookingId) });
      }
      if (slot?.kind === "uncertain") {
        diditClaimId = undefined;
        await ctx.runMutation(internal.bookings.requestDiditCreationRecovery, { bookingId: a.bookingId });
        const recovered = slot.attemptId && await recoverCreatedSession(cfg.apiKey, cfg.workflowId, String(a.bookingId), booking.guestEmail, slot.attemptId);
        if (recovered && await ctx.runMutation(internal.bookings.setDiditSession, {
          bookingId: a.bookingId, sessionId: recovered.session_id, previousSessionId: booking.diditSessionId, claimId: slot.attemptId, recovered: true,
        })) {
          openingFailureSessionId = recovered.session_id;
          if (resumableSessionStatuses.includes(recovered.status)) {
            const access: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
            if (!currentAccess(access, recovered.session_id)) throw new Error("Verification changed. Refresh this rental before continuing.");
            if (typeof recovered.session_url === "string" && hostedSessionUrl.test(recovered.session_url))
              return await renterLink(recovered.session_id, recovered.session_url);
            throw new Error("The existing verification link is unavailable. Contact the team from your rental conversation.");
          }
          const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
          if (current?.diditSessionId !== recovered.session_id)
            throw new VerificationReusePending("Your verification changed while it was being checked. Please try again shortly.");
          const progress = await refreshBoundProgress(ctx, a.bookingId, current, false, true);
          if (["updated", "unchanged", "confirmation_retry_queued"].includes(progress.status))
            return await renterResult({ url: null, updated: true });
          throw new VerificationReusePending("Your verification is still being checked. Please try again shortly.");
        }
        if (recovered) {
          const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
          if (currentAccess(current, undefined, true) && current.idVerifyStatus === "verified" && current.idVerificationSource === "reused_didit")
            return await renterResult({ url: null, reused: true });
          if (currentAccess(current, recovered.session_id)) {
            if (resumableSessionStatuses.includes(recovered.status) && typeof recovered.session_url === "string" && hostedSessionUrl.test(recovered.session_url))
              return await renterLink(recovered.session_id, recovered.session_url);
            const progress = await refreshBoundProgress(ctx, a.bookingId, current, false, true);
            if (["updated", "unchanged", "confirmation_retry_queued"].includes(progress.status)) return await renterResult({ url: null, updated: true });
          }
        }
        throw new VerificationReusePending("Your verification is being checked by the team. Please contact us in your rental conversation if you need help.");
      }
      if (slot?.kind === "busy")
        throw new VerificationReusePending("Verification is opening for this rental. Please try again in a moment.");
      if (slot?.kind === "dependent_source")
        throw new VerificationReusePending("This verification protects linked rentals. Contact the team before replacing its session.");
      if (slot?.kind !== "owner") throw new Error("The rental changed. Refresh verification progress before continuing.");
    }
    const nameParts = String(booking.renterName ?? "").trim().split(/\s+/).filter(Boolean);
    const expectedDetails: Record<string, string> = {};
    if (nameParts.length) {
      expectedDetails.first_name = nameParts[0];
      if (nameParts.length > 1) expectedDetails.last_name = nameParts.slice(1).join(" ");
    }
    // The UK billing address is the address this rental must verify. Set only
    // PoA's country: renters can present an ID issued in a different country.
    if (/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i.test(booking.billingAddress ?? "")) {
      expectedDetails.address = booking.billingAddress;
      expectedDetails.poa_country = "GBR";
    }
    const requestBody = JSON.stringify({
        workflow_id: cfg.workflowId,
        vendor_data: `dbc-booking-${a.bookingId}`,
        metadata: { dbc_creation_attempt: diditClaimId },
        language: "en",
        expected_details: expectedDetails,
        ...(process.env.APP_URL ? { callback: new URL(`/account/verification/${a.bookingId}${a.checkoutSessionId ? `?session_id=${encodeURIComponent(a.checkoutSessionId)}` : ""}`, process.env.APP_URL).toString(), callback_method: "both" } : {}),
        contact_details: { email: booking.guestEmail, send_notification_emails: false },
    });
    if (!diditClaimId || !await ctx.runMutation(internal.bookings.markDiditSessionCreationUnknown, {
      bookingId: a.bookingId,
      claimId: diditClaimId,
      expectedSnapshot: await diditCreationSnapshot(booking),
    }))
      throw new Error("Verification changed while opening. Refresh its progress before continuing.");
    const res = await fetch(sessionApi, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cfg.apiKey },
      body: requestBody,
    });
    if (!res.ok) throw new Error("Verification could not start. Please try again.");
    const result: { session_id?: string; url?: string; workflow_id?: string; status?: string } = await res.json();
    if (!result.session_id || result.session_id === booking.diditSessionId ||
        result.workflow_id !== cfg.workflowId || !result.url ||
        !hostedSessionUrl.test(result.url))
      throw new Error("Verification provider returned an invalid session.");
    const saved: boolean = await ctx.runMutation(internal.bookings.setDiditSession, {
      bookingId: a.bookingId, sessionId: result.session_id, previousSessionId: booking.diditSessionId, claimId: diditClaimId,
    });
    if (!saved) {
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
      if (currentAccess(current, undefined, true) && current.idVerifyStatus === "verified" && current.idVerificationSource === "reused_didit" &&
          current.verificationReusedFrom) return await renterResult({ url: null, reused: true });
      if (!currentAccess(current)) throw new Error("Verification changed. Refresh this rental before continuing.");
      if (current && !current.diditSessionId && await ctx.runQuery(internal.bookings.reuseVerificationPotential, { bookingId: a.bookingId }))
        throw new VerificationReusePending("Your saved verification is being checked. Please try again shortly or contact the team in your rental conversation.");
      if (current?.verificationInProgressFrom)
        return await renterResult({ url: null, waitingForBookingId: String(current.verificationInProgressFrom) });
      if (current?.diditSessionId && currentAccess(current, current.diditSessionId)) {
        const attached = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,current.diditSessionId,a.bookingId,current.guestEmail);
        const latest: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
        if (currentAccess(latest, current.diditSessionId) && attached.workflow_id === cfg.workflowId && ["Not Started", "In Progress", "Awaiting User", "Resubmitted"].includes(attached.status) && typeof attached.session_url === "string" && hostedSessionUrl.test(attached.session_url)) return await renterLink(current.diditSessionId, attached.session_url);
      }
      throw new Error("The rental changed while verification opened. Refresh its progress before continuing.");
    }
    diditClaimId = undefined;
    const access: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
    if (!currentAccess(access, result.session_id)) throw new Error("Verification changed. Refresh this rental before continuing.");
    return await renterLink(result.session_id, result.url);
    } catch (error) {
      if (diditClaimId) {
        try { await ctx.runMutation(internal.bookings.releaseDiditSessionClaim, { bookingId: a.bookingId, claimId: diditClaimId }); }
        catch { console.error("Verification session claim could not be released"); }
      }
      if(error instanceof VerificationReusePending || error instanceof VerificationNoHandover)throw error;
      if (error instanceof ConvexError && typeof error.data === "object" && error.data !== null &&
          "code" in error.data && (error.data.code === "DIDIT_RETRY_RESULT_PENDING" || error.data.code === "DIDIT_RENTER_STATUS_PENDING"))
        throw error;
      try {
        await ctx.runMutation(internal.bookings.flagDiditOpeningFailure, {
          bookingId: a.bookingId, sessionId: openingFailureSessionId,
        });
      } catch {
        console.error("Verification opening failure alert could not be queued");
      }
      if (error instanceof DiditDecisionNotFound)
        throw new ConvexError({ code: "DIDIT_RENTER_CASE_UNAVAILABLE", message: "We couldn’t find the existing verification with Didit. Message the team in this rental’s chat so we can help you continue." });
      throw error;
    }
  },
});

/** The renter explicitly requests another attempt for an automatic decline or
 * an expired ID document. Didit's preview supplies the exact steps; the
 * website owns the one renter email for this status change. */
export const retryRejected = action({
  args: { bookingId: v.id("bookings"), accountToken: v.optional(v.string()), checkoutSessionId: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ url: string }> => {
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId:a.bookingId });
    let authorized = false;
    let authorizedByAccount = false;
    if (booking && a.accountToken) {
      authorized = await ctx.runQuery(internal.accounts._ownsRental, { token:a.accountToken, bookingId:a.bookingId });
      authorizedByAccount = authorized;
    }
    if (booking && !authorized && a.checkoutSessionId && booking.stripeCheckoutSessionId === a.checkoutSessionId) {
      const key = process.env.STRIPE_SECRET_KEY;
      if (key) {
        try {
          const paid = await new Stripe(key).checkout.sessions.retrieve(a.checkoutSessionId);
          authorized = paid.status === "complete" && ["paid", "no_payment_required"].includes(paid.payment_status) && paid.metadata?.bookingId === a.bookingId;
        } catch { authorized = false; }
      }
    }
    if (!authorized) throw new ConvexError({ code: "DIDIT_RETRY_SIGN_IN", message: "Sign in to retry this rental's verification." });
    if (booking.noHandoverClosurePending)
      throw new VerificationNoHandover();
    if (verificationWindowClosed(booking))
      throw new Error("Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.");
    if (booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        !["rejected", "requires_input"].includes(booking.idVerifyStatus ?? "") || !verificationCanStart(booking))
      throw new Error("This verification cannot be retried yet. Refresh the page or contact the team.");
    if (booking.verificationOwnerAllowed === false) throw new Error("Verification is unavailable for this account. Contact the team.");
    assertRenterVerificationCanOpen(booking);
    const sessionId = booking.diditSessionId, openingAccountId = booking.accountId, openingEmail = booking.guestEmail, requestId = randomUUID();
    await ctx.runMutation(internal.diditReviewClaims.claimRenterRetry, {bookingId:a.bookingId, sessionId, requestId,
      expectedEventId:booking.diditEventId ?? null, expectedEventAt:booking.diditEventAt ?? null,
      expectedAccountId:booking.accountId ?? null, expectedEmail:booking.guestEmail, expectedIdVerifyStatus:booking.idVerifyStatus});
    try {
      const cfg = config();
      let report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,sessionId,a.bookingId,booking.guestEmail);
      if (report.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
      const automaticDecline = report.status === "Declined" && report.decision_trace?.decided_by === "automatic";
      const expiredDocument = report.status === "Kyc Expired" && booking.idVerifyStatus === "requires_input" && isDiditDocumentExpiredNote(booking.verificationNote);
      if (!automaticDecline && !expiredDocument)
        throw new ConvexError({ code: "DIDIT_RETRY_TEAM_REVIEW", message: "This verification needs the team's review before another attempt." });
      const declineRetry = automaticDecline ? renterDeclineRetry(report) : null;
      if (declineRetry?.reviewRequired)
        throw new ConvexError({ code: "DIDIT_RETRY_TEAM_REVIEW", message: "This verification needs the team's review before another attempt." });
      const requestedNodes = declineRetry ? declineRetry.nodes : renterActionableResubmissionNodes(report, expiredDocument);
      if (!requestedNodes?.length) throw new ConvexError({ code: "DIDIT_RETRY_TEAM_REVIEW", message: "Didit has no renter-actionable steps to resubmit, or returned too many. Contact the team for help." });
      const previewResponse = await fetch(`${sessionApi}${sessionId}/resubmission-preview/`, {
        method:"POST", headers:{"x-api-key":cfg.apiKey,"content-type":"application/json"},
        body:JSON.stringify({nodes_to_resubmit:requestedNodes,email_language:"en"}), signal:AbortSignal.timeout(20_000),
      });
      if (!previewResponse.ok) throw new Error("The retry could not be prepared. Please try again or contact the team.");
      const preview: any = await previewResponse.json();
      const requestNodes = validatedResubmissionNodes(preview, report, booking.guestEmail, requestedNodes);
      if (!requestNodes)
        throw new ConvexError({ code: "DIDIT_RETRY_TEAM_REVIEW", message: "Didit did not confirm renter-actionable steps for another attempt. Contact the team for help." });
      if (verificationWindowClosed(booking))
        throw new Error("Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.");
      const auditMarker = randomUUID().replace(/-/g, "");
      const originalProviderStatus = report.status;
      await ctx.runMutation(internal.diditReviewClaims.markRenterRetryUnknown, {bookingId:a.bookingId,sessionId,requestId,
        expectedAccountId:booking.accountId ?? null,expectedEmail:booking.guestEmail,expectedEventId:booking.diditEventId ?? null,
        expectedEventAt:booking.diditEventAt ?? null,expectedIdVerifyStatus:booking.idVerifyStatus,auditMarker});
      const response = await fetch(`${sessionApi}${sessionId}/update-status/`, {
        method:"PATCH", headers:{"x-api-key":cfg.apiKey,"content-type":"application/json","Idempotency-Key":`renter-retry-${requestId}`},
        body:JSON.stringify({new_status:"Resubmitted",comment:`The renter requested another attempt.\n[DBC review ${auditMarker}]`,nodes_to_resubmit:requestNodes,
          send_email:false}),
        signal:AbortSignal.timeout(20_000),
      }).catch(() => null);
      let acknowledged = false;
      if (response?.ok) acknowledged = (await response.json().catch(() => null))?.session_id === sessionId;
      if (!acknowledged) {
        const uncertain = !response || response.ok || response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
        if (uncertain) {
          const observed = await retrieveExpectedStatus(ctx,cfg.apiKey,sessionId,a.bookingId,booking.guestEmail,cfg.workflowId,"Resubmitted");
          if (observed) report = observed;
          else throw new ConvexError({
            code: "DIDIT_RETRY_RESULT_PENDING",
            message: response?.status === 409
              ? "The verification changed or could not be reopened. Refresh the page or contact the team."
              : "The verification update may still be processing. Refresh its status before trying again.",
          });
        } else {
          if (response && [400, 401, 403, 404, 422].includes(response.status))
            await releaseRejectedReviewWrite(ctx, a.bookingId, booking, requestId, auditMarker, cfg.apiKey, cfg.workflowId, originalProviderStatus);
          throw new Error("The verification changed or could not be reopened. Refresh the page or contact the team.");
        }
      }
      if (acknowledged) report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,sessionId,a.bookingId,booking.guestEmail);
      if (report.workflow_id !== cfg.workflowId || report.status !== "Resubmitted" || typeof report.session_url !== "string" || !hostedSessionUrl.test(report.session_url))
        throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: "The retry is being prepared. Refresh this page in a moment." });
      if (!resubmissionMatchesRequest(report, requestNodes))
        throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: "Didit has not confirmed the requested steps. Refresh verification status before continuing." });
      const mapped = mapDecision(report.status, report, report.status === "Resubmitted" ? { nodes_to_resubmit: requestNodes } : undefined);
      if (!mapped) throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: "The retry is being prepared. Refresh this page in a moment." });
      const saved: boolean = await ctx.runMutation(internal.bookings.setDiditResult, {bookingId:a.bookingId,sessionId,
        eventId:`renter-retry-${requestId}`,eventAt:Date.now(),providerStatus:report.status,...mapped,reconciliation:true,
        requireApplied:true,
        expectedEventId:booking.diditEventId ?? null,expectedEventAt:booking.diditEventAt ?? null,
        expectedManualDecisionAt:booking.diditManualDecisionAt ?? null,
        expectedLateBlockedEventId:booking.verificationLateBlockedEventId ?? null,
        expectedLateBlockedEventAt:booking.verificationLateBlockedEventAt ?? null,
        readFence:diditProviderReadFence(booking),
        renterOwnerCheck:{accountId:openingAccountId ?? null,email:openingEmail}});
      if (!saved) throw new Error("This rental changed. Refresh its verification progress.");
      if (acknowledged) {
        const reconciled = await ctx.runMutation(internal.diditReviewClaims.reconcileConfirmed, {bookingId:a.bookingId,sessionId,providerStatus:report.status,expectedMarker:auditMarker});
        if (!reconciled) throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: "Didit confirmed the retry, but the rental could not be reconciled. Refresh its status." });
      } else {
        const auditBooking: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId:a.bookingId});
        if (!auditBooking || auditBooking.diditSessionId !== sessionId || auditBooking.accountId !== openingAccountId ||
            auditBooking.guestEmail !== openingEmail || auditBooking.diditReviewClaim?.auditMarker !== auditMarker ||
            !await reconcileReviewAudit(ctx, a.bookingId, auditBooking, report, cfg.apiKey))
          throw new ConvexError({ code: "DIDIT_RETRY_RESULT_PENDING", message: "Didit shows this status, but the retry request itself is unconfirmed. Refresh its status before trying again." });
      }
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId:a.bookingId});
      if (current?.noHandoverClosurePending)
        throw new VerificationNoHandover();
      if (!current || current.diditSessionId !== sessionId || current.diditEventId !== `renter-retry-${requestId}` || current.accountId !== openingAccountId || current.guestEmail !== openingEmail ||
          current.verificationOwnerAllowed === false || !verificationCanStart(current) || current.idVerifyStatus !== "requires_input" ||
          (authorizedByAccount && !await ctx.runQuery(internal.accounts._ownsRental, { token:a.accountToken!, bookingId:a.bookingId })) ||
          (!authorizedByAccount && current.stripeCheckoutSessionId !== a.checkoutSessionId))
        throw new Error("This rental changed. Refresh its verification progress.");
      const latest: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId:a.bookingId});
      if (latest?.noHandoverClosurePending)
        throw new VerificationNoHandover();
      if (!latest || latest.diditSessionId !== sessionId || latest.diditEventId !== `renter-retry-${requestId}` || latest.accountId !== openingAccountId || latest.guestEmail !== openingEmail ||
          latest.verificationOwnerAllowed === false || !verificationCanStart(latest) || latest.idVerifyStatus !== "requires_input" ||
          (!authorizedByAccount && latest.stripeCheckoutSessionId !== a.checkoutSessionId))
        throw new Error("This rental changed. Refresh its verification progress.");
      assertRenterVerificationCanOpen(latest);
      return {url:report.session_url};
    } finally { await ctx.runMutation(internal.diditReviewClaims.release,{bookingId:a.bookingId,sessionId,requestId}); }
  },
});

export const reuseVerification = internalAction({
 args: { bookingId: v.id("bookings") },
 handler: async (ctx, { bookingId }) => {
  const candidate: any = await ctx.runQuery(internal.bookings.reuseVerificationCandidate, { bookingId });
  if (!candidate) return;
  const sourceSnapshot = { sourceSessionId: candidate.source.diditSessionId, sourceEventId: candidate.source.diditEventId ?? null,
    sourceEventAt: candidate.source.diditEventAt ?? null, sourceManualDecisionAt: candidate.source.diditManualDecisionAt ?? null,
    sourceVerifiedAt: candidate.source.idVerifiedAt };
  try {
    let cfg: ReturnType<typeof config>;
    try { cfg = config(); } catch { throw new DiditDecisionUnavailable("Verification provider configuration is unavailable."); }
    let sourceBinding:DiditProviderBinding|undefined;
    if(candidate.source.diditShadowSourceId){
      const source:any=await ctx.runQuery((internal as any).diditShadow.promotedProviderSource,{bookingId:candidate.source._id,sessionId:candidate.source.diditSessionId});
      if(!source)throw Error("Verification source binding is unavailable.");
      sourceBinding={kind:"proposal",...source,workflowId:cfg.workflowId};
    }
    const report = await retrieveSession(cfg.apiKey, candidate.source.diditSessionId, String(candidate.source._id), candidate.source.guestEmail,false,undefined,sourceBinding);
    if (report.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
    const mapped = mapDecision(report.status, report);
    if (!mapped) throw new Error("Unknown verification status.");
    if (mapped.status !== "verified") {
      if (mapped.status === "processing" && !Object.values(mapped.checks ?? {}).some(check =>
        ["requires_input", "review", "rejected"].includes(check))) {
        // A nonterminal snapshot with no specific concern cannot replace a
        // stored approval. Wait for a definitive read before reusing it.
        throw new Error("The current provider response does not confirm the stored approval.");
      }
      if (report.status === "Approved" && !Object.values(mapped.checks ?? {}).some(check =>
        ["requires_input", "review", "rejected"].includes(check)))
        throw new Error("The approved provider response does not confirm every required check.");
      await ctx.runMutation(internal.bookings.revokeVerificationReuse, { sourceBookingId: candidate.source._id,
        sessionId:candidate.source.diditSessionId,expectedEventId:candidate.source.diditEventId??null,
        expectedEventAt:candidate.source.diditEventAt??null,expectedManualDecisionAt:candidate.source.diditManualDecisionAt??null,
        expectedVerifiedAt:candidate.source.idVerifiedAt }); return;
    }
    await ctx.runMutation(internal.bookings.applyVerificationReuse, { bookingId, sourceBookingId: candidate.source._id, ...sourceSnapshot, ...(mapped.documentExpiresAt != null ? { documentExpiresAt: mapped.documentExpiresAt } : {}), personKey: mapped.personKey ?? candidate.source.renterPersonKey });
  } catch (error) {
    try { await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, { bookingId:candidate.source._id,sessionId:candidate.source.diditSessionId,
      expectedReuseSource:{eventId:sourceSnapshot.sourceEventId,eventAt:sourceSnapshot.sourceEventAt,manualDecisionAt:sourceSnapshot.sourceManualDecisionAt,verifiedAt:sourceSnapshot.sourceVerifiedAt} }); }
    catch { console.error("Verification provider availability alert failed"); }
    if (!verificationReuseArchiveFallbackAllowed(error)) return;
    const copies=await ctx.runQuery(internal.verificationArchive.reuseReadCandidate,{bookingId:candidate.source._id});
    if(!copies)return;
    try {
      for(const document of copies.documents){
        const blob=await ctx.storage.get(document.storageId);
        if(!blob||blob.size!==document.size||blob.type!==document.contentType||createHash("sha256").update(Buffer.from(await blob.arrayBuffer())).digest("hex")!==document.sha256)throw Error("Required verification copy unavailable");
      }
    } catch {
      await ctx.runMutation(internal.verificationArchive.reuseReadFailure,{archiveId:copies.archiveId,generation:copies.generation,expectedVerifiedAt:copies.readVerifiedAt,expectedProofGeneration:copies.proofGeneration,expectedActiveProofGeneration:copies.activeProofGeneration});
      return;
    }
    await ctx.runMutation(internal.bookings.applyVerificationReuse, { bookingId, sourceBookingId:candidate.source._id, ...sourceSnapshot,
      ...(candidate.source.documentExpiresAt != null ? { documentExpiresAt:candidate.source.documentExpiresAt } : {}),personKey:candidate.source.renterPersonKey });
  }
 }
});

export const recoverUnknownCreation = internalAction({
  args: { bookingId: v.id("bookings"), claimId: v.string(), attempt: v.number() },
  handler: async (ctx, { bookingId, claimId, attempt }) => {
    if (!Number.isInteger(attempt) || attempt < 0 || attempt > 3) return;
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (!booking || booking.verificationProvider !== "didit" || booking.diditCreationUnknown !== true ||
        booking.diditCreationAttemptId !== claimId) return;
    try {
      const cfg = config();
      const recovered = await recoverCreatedSession(cfg.apiKey, cfg.workflowId, String(bookingId), booking.guestEmail, claimId);
      if (recovered) {
        await ctx.runMutation(internal.bookings.setDiditSession, { bookingId, sessionId: recovered.session_id,
          ...(booking.diditSessionId ? { previousSessionId: booking.diditSessionId } : {}), claimId, recovered: true });
        const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
        if (!current || current.diditCreationUnknown !== true || current.diditCreationAttemptId !== claimId) {
          if (current?.diditSessionId === recovered.session_id && !resumableSessionStatuses.includes(recovered.status))
            await refreshBoundProgress(ctx, bookingId, current);
          return;
        }
      }
    } catch {}
    if (attempt < 3) {
      const delays = [4 * 60_000, 10 * 60_000, 45 * 60_000];
      await ctx.scheduler.runAfter(delays[attempt], internal.didit.recoverUnknownCreation, { bookingId, claimId, attempt: attempt + 1 });
    } else {
      await ctx.runMutation(internal.bookings.flagDiditCreationUnknown, { bookingId, claimId });
    }
  },
});

const displayedReviewEventValidator = v.object({ id: v.union(v.string(), v.null()), at: v.union(v.number(), v.null()) });

function assertDisplayedReviewSession(expectedSessionId: string | undefined, currentSessionId: string,
  expectedEvent?: { id: string | null; at: number | null }, currentEvent?: { id: string | null; at: number | null }) {
  if ((expectedSessionId !== undefined && expectedSessionId !== currentSessionId) ||
      (expectedEvent && (expectedEvent.id !== currentEvent?.id || expectedEvent.at !== currentEvent?.at))) {
    throw new ConvexError({
      code: "DIDIT_REVIEW_CASE_CHANGED",
      message: "This Didit case changed. Refresh the rental and reopen the review.",
    });
  }
}

export const adminReview = action({
  args: {
    token: v.string(), bookingId: v.id("bookings"),
    decision: v.union(v.literal("approve"), v.literal("resubmit"), v.literal("decline")),
    note: v.string(), requestId: v.string(),
    expectedSessionId: v.optional(v.string()),
    expectedOwnerAccountId: v.optional(v.id("accounts")),
    expectedReviewEvent: v.optional(displayedReviewEventValidator),
    resubmissionNodes: v.optional(v.array(v.object({ node_id: v.string(), feature: v.string() }))),
    resubmissionSessionId: v.optional(v.string()),
  },
  handler: async (ctx, { token, bookingId, decision, note, requestId, expectedSessionId, expectedOwnerAccountId, expectedReviewEvent, resubmissionNodes, resubmissionSessionId }): Promise<{ status: string; providerStatus: string }> => {
    const scopedReview = process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled";
    if (scopedReview)
      await ctx.runMutation(internal.adminAccountSessionV2.authorizeDiditReview, { token });
    else await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "didit.adminReview" });
    const reason = note.trim();
    if (reason.length < 5 || reason.length > 400) throw new Error("Add a 5–400 character review reason.");
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw new Error("Refresh the case and try again.");
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (expectedOwnerAccountId && booking?.readOwnerAccountId !== expectedOwnerAccountId)
      throw new Error("The rental owner changed. Refresh Verification before deciding.");
    if (booking && verificationWindowClosed(booking))
      throw new Error("This rental's verification window has passed. Use the one-rental admin override before deciding in Didit.");
    if (!booking || booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        !verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) || booking.idVerifyStatus !== "manual_review" ||
        booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking))
      throw new Error("Only a rental waiting for Didit review can be decided here.");
    const sessionId = booking.diditSessionId;
    assertDisplayedReviewSession(expectedSessionId, sessionId, expectedReviewEvent, { id: booking.diditEventId ?? null, at: booking.diditEventAt ?? null });
    if (decision === "resubmit" && resubmissionNodes && resubmissionSessionId !== sessionId)
      throw new Error("The verification session changed. Refresh the case and select the steps again.");
    await ctx.runMutation(internal.diditReviewClaims.claim, { bookingId, sessionId, requestId, decision });
    try {
      const cfg = adminConfig();
      let session = await retrieveAdminSession(ctx,cfg.apiKey,cfg.workflowId,sessionId,bookingId,booking.guestEmail);
      if (session.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
      if (session.status !== "In Review") throw new Error("Didit has already changed this case. Refresh the rental before deciding.");

      const targetStatus = decision === "approve" ? "Approved" : decision === "decline" ? "Declined" : "Resubmitted";
      let nodesToResubmit: Array<{ node_id: string; feature: string }> | undefined;
      if (decision === "resubmit") {
        const availableNodes = renterActionableResubmissionNodes(session);
        if (!availableNodes?.length)
          throw new Error("Didit has no renter-actionable steps to resubmit, or returned too many. Review the case in Didit before deciding.");
        const requestedNodes = resubmissionNodes ?? availableNodes;
        const availableKeys = new Set(availableNodes.map(node => `${resubmissionFeatureFields[node.feature]}:${node.node_id}`));
        const selectedKeys = requestedNodes.map(node => `${resubmissionFeatureFields[node.feature]}:${node.node_id}`);
        if (!requestedNodes.length || requestedNodes.length > 20 || new Set(selectedKeys).size !== selectedKeys.length || selectedKeys.some(key => !availableKeys.has(key)))
          throw new Error("The selected verification steps changed. Refresh the case and select them again.");
        const previewResponse = await fetch(`${sessionApi}${sessionId}/resubmission-preview/`, {
          method: "POST",
          headers: { "x-api-key": cfg.apiKey, "content-type": "application/json" },
          body: JSON.stringify({ nodes_to_resubmit: requestedNodes, email_language: "en" }),
          signal: AbortSignal.timeout(20_000),
        }).catch(() => null);
        if (!previewResponse) throw new Error("Didit could not be reached. Refresh the case before deciding.");
        if (!previewResponse.ok) {
          if (previewResponse.status === 409) throw new Error("The Didit case changed. Refresh before deciding.");
          if (previewResponse.status === 429 || previewResponse.status >= 500) throw new Error("Didit is temporarily unavailable. Refresh and retry shortly.");
          if (previewResponse.status === 401 || previewResponse.status === 403) throw new Error("The Didit key cannot review this case. Check its session-write access.");
          throw new Error("Didit could not prepare the requested resubmission. Refresh the case and check its current status.");
        }
        const preview: any = await previewResponse.json().catch(() => null);
        nodesToResubmit = validatedResubmissionNodes(preview, session, booking.guestEmail, requestedNodes) ?? undefined;
        if (!nodesToResubmit) throw new Error("Didit did not identify valid, renter-matched steps that need resubmission. Refresh the case before deciding.");
      }

      const beforeDecision: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
      if (expectedOwnerAccountId && beforeDecision?.readOwnerAccountId !== expectedOwnerAccountId)
        throw new Error("The rental owner changed. Refresh Verification before deciding.");
      if (!beforeDecision || beforeDecision.diditSessionId !== sessionId || beforeDecision.idVerifyStatus !== "manual_review" ||
          !verificationBookingOpen(beforeDecision.status) || beforeDecision.verificationProvider !== "didit" ||
          beforeDecision.accountId !== booking.accountId || beforeDecision.guestEmail !== booking.guestEmail ||
          verificationWindowClosed(beforeDecision) ||
          beforeDecision.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(beforeDecision))
        throw new Error("This rental or its verification window changed before Didit could be updated. Refresh the rental before deciding.");

      // Didit is the source of truth for the decision, but renter email stays
      // on the website's booking email path so approval includes the invoice and
      // handover details and decisions never produce duplicate provider emails.
      const auditMarker = randomUUID().replace(/-/g, "");
      await ctx.runMutation(internal.diditReviewClaims.markUnknown, { bookingId, requestId, sessionId, expectedAccountId: booking.accountId ?? null, expectedEmail: booking.guestEmail, expectedEventId: booking.diditEventId ?? null, expectedEventAt: booking.diditEventAt ?? null, expectedManualDecisionAt: booking.diditManualDecisionAt ?? null, auditMarker, adminToken: token });
      const response = await fetch(`${sessionApi}${sessionId}/update-status/`, {
        method: "PATCH",
        headers: { "x-api-key": cfg.apiKey, "content-type": "application/json", "Idempotency-Key": requestId },
        body: JSON.stringify({
          new_status: targetStatus,
          comment: `${reason}\n[DBC review ${auditMarker}]`,
          send_email: false,
          ...(nodesToResubmit ? { nodes_to_resubmit: nodesToResubmit } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      let acknowledged = false;
      if (response?.ok) acknowledged = (await response.json().catch(() => null))?.session_id === sessionId;
      if (!acknowledged) {
        const uncertain = !response || response.ok || response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
        if (uncertain) {
          const observed = await retrieveExpectedStatus(ctx,cfg.apiKey,sessionId,bookingId,booking.guestEmail,cfg.workflowId,targetStatus);
          if (observed) session = observed;
          else if (response?.status === 409) throw new Error("The Didit case changed. Refresh before deciding.");
          else if (response?.status === 429 || (response && response.status >= 500)) throw new Error("Didit is temporarily unavailable. Refresh and retry shortly.");
          else throw new Error("Didit may have received this decision, but its current status could not be confirmed. Refresh the case before trying again.");
        } else if (response?.status === 401 || response?.status === 403) {
          await releaseRejectedReviewWrite(ctx, bookingId, booking, requestId, auditMarker, cfg.apiKey, cfg.workflowId, "In Review");
          throw new Error("Didit rejected the key. Check session-write access and reconcile the case before another decision.");
        } else {
          if (response && [400, 404, 422].includes(response.status))
            await releaseRejectedReviewWrite(ctx, bookingId, booking, requestId, auditMarker, cfg.apiKey, cfg.workflowId, "In Review");
          throw new Error("Didit did not confirm this decision. Reconcile the case before another decision.");
        }
      }

      // Didit remains the source of truth. Re-read before updating the website;
      // this shares the webhook transition, notifications, archive and RM sync.
      session = await retrieveAdminSession(ctx,cfg.apiKey,cfg.workflowId,sessionId,bookingId,booking.guestEmail);
      if (session.workflow_id !== cfg.workflowId || session.status !== targetStatus)
        throw new Error("Didit has not confirmed this decision yet. Refresh the rental before retrying.");
      if (decision === "resubmit" && !resubmissionMatchesRequest(session, nodesToResubmit!))
        throw new Error("Didit has not confirmed the requested verification steps. Refresh the rental before retrying.");
      let mapped = mapDecision(session.status, session, decision === "resubmit" ? { nodes_to_resubmit: nodesToResubmit } : undefined);
      const expectedStatus = decision === "approve" ? "verified" : decision === "decline" ? "rejected" : "requires_input";
      if (!mapped || mapped.status !== expectedStatus) throw new Error("The Didit decision could not be reconciled.");
      const latest: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
      if (!latest || latest.diditSessionId !== sessionId || !verificationBookingOpen(latest.status) ||
          latest.verificationProvider !== "didit" || latest.accountId !== booking.accountId || latest.guestEmail !== booking.guestEmail ||
          verificationWindowClosed(latest) && !(mapped.status === "verified" && diditApprovalWithinVerificationWindow(latest, mapped.decisionAt)) ||
          latest.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(latest))
        throw new Error("The rental changed during review. Check its current rental and Didit status.");
      const needsResubmissionDetails = decision === "resubmit" && latest.idVerifyStatus === expectedStatus &&
        mapped.resubmissionFeatures?.some(feature => latest.verificationChecks?.[feature] !== "requires_input");
      if (latest.idVerifyStatus !== expectedStatus || needsResubmissionDetails) {
        let readSource = booking;
        if (needsResubmissionDetails) {
          session = await retrieveAdminSession(ctx,cfg.apiKey,cfg.workflowId,sessionId,bookingId,latest.guestEmail);
          mapped = mapDecision(session.status, session, { nodes_to_resubmit: nodesToResubmit });
          if (session.workflow_id !== cfg.workflowId || session.status !== targetStatus || !resubmissionMatchesRequest(session, nodesToResubmit!) || !mapped || mapped.status !== expectedStatus)
            throw new Error("Didit changed while the resubmission details were being checked. Refresh the rental before retrying.");
          readSource = latest;
        }
        const appliedAt = Math.max(Date.now(), (latest.diditEventAt ?? 0) + 1);
        const saved: boolean = await ctx.runMutation(internal.bookings.setDiditResult, {
          bookingId, sessionId, eventId: `manual-review-${requestId}`, eventAt: appliedAt,
          providerStatus: session.status, ...mapped, reconciliation: true, requireApplied: true,
          expectedEventId: latest.diditEventId ?? null,
          expectedEventAt: latest.diditEventAt ?? null,
          expectedManualDecisionAt: latest.diditManualDecisionAt ?? null,
          expectedLateBlockedEventId: latest.verificationLateBlockedEventId ?? null,
          expectedLateBlockedEventAt: latest.verificationLateBlockedEventAt ?? null,
          readFence:diditProviderReadFence(readSource),
          ...(scopedReview ? { adminReviewSessionToken: token } : {}),
        });
        if (!saved) {
          const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
          if (current?.diditSessionId !== sessionId || current.idVerifyStatus !== expectedStatus ||
              mapped.resubmissionFeatures?.some(feature => current.verificationChecks?.[feature] !== "requires_input"))
            throw new Error("Didit changed, but the rental could not be synced. Refresh the case before retrying.");
        }
      }
      if (acknowledged) {
        const reconciled = await ctx.runMutation(internal.diditReviewClaims.reconcileConfirmed, { bookingId, sessionId, providerStatus: targetStatus, expectedMarker: auditMarker });
        if (!reconciled) throw new Error("Didit confirmed the decision, but the rental could not be reconciled. Refresh the case.");
      } else {
        const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
        if (!current || (current.accountId ?? null) !== (booking.accountId ?? null) || current.guestEmail !== booking.guestEmail ||
            current?.diditReviewClaim?.auditMarker !== auditMarker ||
            !await reconcileReviewAudit(ctx, bookingId, current, session, cfg.apiKey)) {
          throw new Error("Didit shows this status, but the decision request itself is unconfirmed. The case remains locked for investigation.");
        }
      }
      return { status: expectedStatus, providerStatus: targetStatus };
    } finally {
      await ctx.runMutation(internal.diditReviewClaims.release, { bookingId, requestId, sessionId });
    }
  },
});

export const adminResubmissionOptions = action({
  args: { token: v.string(), bookingId: v.id("bookings"), expectedSessionId: v.optional(v.string()), expectedReviewEvent: v.optional(displayedReviewEventValidator) },
  handler: async (ctx, { token, bookingId, expectedSessionId, expectedReviewEvent }): Promise<Array<{ node_id: string; feature: string; label: string }>> => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled")
      await ctx.runMutation(internal.adminAccountSessionV2.authorizeDiditReview, { token });
    else await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "didit.adminResubmissionOptions" });
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (!booking || booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        !verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) || booking.idVerifyStatus !== "manual_review" || verificationWindowClosed(booking))
      throw new Error("This rental is no longer waiting for a Didit review. Refresh the case.");
    const reviewEvent = { id: booking.diditEventId ?? null, at: booking.diditEventAt ?? null };
    assertDisplayedReviewSession(expectedSessionId, booking.diditSessionId, expectedReviewEvent, reviewEvent);
    const cfg = adminConfig();
    const session = await retrieveAdminSession(ctx, cfg.apiKey, cfg.workflowId, booking.diditSessionId, bookingId, booking.guestEmail);
    if (session.workflow_id !== cfg.workflowId || session.status !== "In Review")
      throw new Error("Didit changed this case. Refresh before selecting steps.");
    const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    const canStillSelectSteps = current?.verificationProvider === "didit" && current.idVerifyStatus === "manual_review" &&
      verificationBookingOpen(current.status) && !verificationNoticeBlocked(current) && !verificationWindowClosed(current) &&
      current.accountId === booking.accountId && current.guestEmail === booking.guestEmail;
    assertDisplayedReviewSession(booking.diditSessionId, canStillSelectSteps ? current.diditSessionId : "",
      reviewEvent, { id: current?.diditEventId ?? null, at: current?.diditEventAt ?? null });
    const nodes = renterActionableResubmissionNodes(session);
    if (!nodes || nodes.length > 20) throw new Error("Didit returned an invalid list of steps. Open the provider case.");
    return nodes.map(node => ({ ...node, label: resubmissionFeatureLabels[node.feature] }));
  },
});

export const adminVerificationLink = action({
  args: { token: v.string(), bookingId: v.id("bookings"), expectedSessionId: v.optional(v.string()), expectedReviewEvent: v.optional(displayedReviewEventValidator) },
  handler: async (ctx, { token, bookingId, expectedSessionId, expectedReviewEvent }): Promise<{
    url: string;
    issues: Array<{ feature: string; risk: string; summary: string; detail: string }>;
  }> => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled")
      await ctx.runMutation(internal.adminAccountSessionV2.authorizeDiditReview, { token });
    else await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "didit.adminVerificationLink" });

    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (!booking || booking.verificationProvider !== "didit" || !booking.diditSessionId ||
        !verificationBookingOpen(booking.status) || verificationNoticeBlocked(booking) || booking.idVerifyStatus !== "manual_review")
      throw new Error("Only an open Didit review can be opened here. Refresh the rental first.");
    const reviewEvent = { id: booking.diditEventId ?? null, at: booking.diditEventAt ?? null };
    assertDisplayedReviewSession(expectedSessionId, booking.diditSessionId, expectedReviewEvent, reviewEvent);

    const cfg = adminConfig();
    const readStartedAt = Date.now();
    const session = await retrieveAdminSession(ctx,cfg.apiKey,cfg.workflowId,booking.diditSessionId,bookingId,booking.guestEmail);
    if (session.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
    const latest: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    const stillInReview = latest?.verificationProvider === "didit" && latest.idVerifyStatus === "manual_review" &&
      verificationBookingOpen(latest.status) && !verificationNoticeBlocked(latest) && latest.accountId === booking.accountId && latest.guestEmail === booking.guestEmail;
    assertDisplayedReviewSession(booking.diditSessionId, stillInReview ? latest.diditSessionId : "",
      reviewEvent, { id: latest?.diditEventId ?? null, at: latest?.diditEventAt ?? null });
    if (session.status !== "In Review") {
      const decision = mapDecision(session.status, session);
      if (!decision) throw new Error("Didit changed this case. Check its current status in Didit.");
      const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
        bookingId, sessionId: booking.diditSessionId, eventId: `review-link-${booking.diditSessionId}-${readStartedAt}`,
        eventAt: readStartedAt, providerStatus: session.status, reconciliation: true, requireApplied: true,
        expectedEventId: reviewEvent.id, expectedEventAt: reviewEvent.at,
        expectedManualDecisionAt: booking.diditManualDecisionAt ?? null,
        expectedLateBlockedEventId: booking.verificationLateBlockedEventId ?? null,
        expectedLateBlockedEventAt: booking.verificationLateBlockedEventAt ?? null,
        readFence: diditProviderReadFence(booking),
        ...decision,
      });
      throw new ConvexError({
        code: "DIDIT_REVIEW_STATUS_CHANGED",
        message: saved
          ? "Didit has changed this case. The website status was updated. Check the rental for the latest result."
          : "Didit has changed this case. Check the rental’s latest verification status before continuing.",
      });
    }
    if (typeof session.session_url !== "string" || !hostedSessionUrl.test(session.session_url))
      throw new Error("Didit did not return a valid verification link. Open the business console and search the case ID.");

    // Keep the response limited to warnings and the provider's allowlisted URL;
    // never return document, portrait, identity, or match payloads to the browser.
    const cleanText = (value: unknown, max: number) => typeof value === "string"
      ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
      : "";
    const candidates: Array<{ warning: any; feature: string }> = [];
    const addWarnings = (warnings: unknown, feature = "") => {
      if (Array.isArray(warnings)) for (const warning of warnings.slice(0, 20)) candidates.push({ warning, feature });
    };
    addWarnings(session.decision_trace?.status_warnings);
    addWarnings(session.warnings);
    for (const [field, feature] of [["id_verifications", "Photo ID"], ["liveness_checks", "Liveness"], ["face_matches", "Face match"], ["poa_verifications", "Proof of address"]]) {
      const reports = session[field];
      if (Array.isArray(reports)) for (const report of reports.slice(0, 20)) addWarnings(report?.warnings, feature);
    }
    const issues: Array<{ feature: string; risk: string; summary: string; detail: string }> = [];
    const seen = new Set<string>();
    for (const { warning, feature } of candidates) {
      const issue = {
        feature: cleanText(warning?.feature, 48) || feature,
        risk: cleanText(warning?.risk, 64),
        summary: cleanText(warning?.short_description, 180),
        detail: cleanText(warning?.long_description, 480),
      };
      if (!issue.summary && !issue.detail && issue.risk) issue.summary = issue.risk.replace(/_/g, " ");
      const key = JSON.stringify(issue);
      if ((!issue.summary && !issue.detail) || seen.has(key)) continue;
      seen.add(key);
      issues.push(issue);
      if (issues.length === 8) break;
    }

    return { url: session.session_url, issues };
  },
});;

/** Read the current provider decision for an authenticated, visible rental.
 * Browser-supplied results are never accepted. Webhooks remain authoritative,
 * and this closes the progress gap when a callback is delayed or missed. */
export const refreshProgress = action({
  args: { bookingId: v.id("bookings"), accountToken: v.optional(v.string()), checkoutSessionId: v.optional(v.string()), admin: v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<{status: string}> => {
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: a.bookingId });
    let authorized = false;
    let adminAuthorized = false;
    if (a.admin && a.accountToken) {
      if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled")
        await ctx.runMutation(internal.adminAccountSessionV2.authorizeDiditReview, { token: a.accountToken });
      else await ctx.runMutation(internal.adminAuth.assertAdminInternal, {token: a.accountToken, fn: "didit.refreshProgress"});
      authorized = true;
      adminAuthorized = true;
    } else if (a.accountToken) {
      authorized = !!booking && await ctx.runQuery(internal.accounts._ownsRental, {token: a.accountToken, bookingId:a.bookingId});
    }
    // The completed session is an existing bearer capability on the success
    // page; it must be the exact session already bound by Stripe fulfilment.
    if (!authorized && a.checkoutSessionId && booking?.stripeCheckoutSessionId === a.checkoutSessionId && verificationBookingOpen(booking.status)) authorized = true;
    if (!authorized || !booking) throw Error("Sign in to view this rental's verification.");
    if (!adminAuthorized && booking.verificationOwnerAllowed === false) throw Error("Verification is unavailable for this account. Contact the team.");
    try {
      return await refreshBoundProgress(ctx, a.bookingId, booking, adminAuthorized, !adminAuthorized);
    } catch (error) {
      const message = adminAuthorized ? diditAdminRecoveryMessage(error) : null;
      if (message) throw new Error(message);
      throw error;
    }
  },
});

export const reconcileReturnedBooking = internalAction({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }): Promise<{ status: string }> => {
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (!booking || booking.status !== "returned" || booking.verificationProvider !== "didit" || !booking.diditSessionId)
      return { status: "closed" };
    return refreshBoundProgress(ctx, bookingId, booking);
  },
});

export const reconcileLateVerificationOverride = internalAction({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }): Promise<{ status: string }> => {
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
    if (!booking || booking.status !== "pending_verification" || !hasValidVerificationLateOverride(booking) ||
        booking.verificationProvider !== "didit" || !booking.diditSessionId)
      return { status: "closed" };
    return refreshBoundProgress(ctx, bookingId, booking);
  },
});

async function refreshBoundProgress(ctx: any, bookingId: any, booking: any, adminRecovery = false, enforceOwner = false): Promise<{status:string}> {
    if (booking.noHandoverClosurePending || !diditSessionRefreshAllowed(booking)) return {status: "closed"};
    if (booking.verificationProvider !== "didit" || !booking.diditSessionId) return {status: "not_started"};
    const claimed = await ctx.runMutation(internal.bookings.claimDiditProgressRefresh, {bookingId, sessionId:booking.diditSessionId});
    if (!claimed) return {status: "throttled"};
    if (typeof claimed === "object" && (claimed.sessionId !== booking.diditSessionId || claimed.email !== booking.guestEmail ||
        claimed.eventId !== (booking.diditEventId ?? null) || claimed.eventAt !== (booking.diditEventAt ?? null) ||
        claimed.manualDecisionAt !== (booking.diditManualDecisionAt ?? null) || claimed.lateEventId !== (booking.verificationLateBlockedEventId ?? null) ||
        claimed.lateEventAt !== (booking.verificationLateBlockedEventAt ?? null) || claimed.stateSnapshot !== diditFailureState(booking))) return {status:"stale"};
    try {
    const cfg = config();
    const readStartedAt = Date.now();
    const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,booking.diditSessionId,bookingId,booking.guestEmail);
    if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
    if (enforceOwner) {
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId });
      if (!current || current.verificationOwnerAllowed === false || current.accountId !== booking.accountId ||
          current.guestEmail !== booking.guestEmail || current.diditSessionId !== booking.diditSessionId)
        throw Error("Verification changed. Refresh this rental before continuing.");
    }
    const mapped = mapDecision(report.status, report);
    if (!mapped) throw Error("Unknown verification status.");
    // Polling is for progress, not a synthetic new document event on every
    // tick. Signed data.updated webhooks and full reconciliation still capture
    // document changes; identical progress must not reset a completed archive.
    const advisoryCannotChange = booking.identityRiskNotice === "Didit approved the identity, but cross-account identity matching is unavailable." && !mapped.personKey;
    // A previous implementation could persist that advisory even when this
    // booking already held the matching provider-attested HMAC key. Let the
    // next bound Approved refresh clear that stale advisory through the normal
    // booking mutation; keep short-circuiting only when no trusted key exists.
    const canClearStaleIdentityAdvisory = advisoryCannotChange && booking.diditPersonKeySessionId === booking.diditSessionId && /^[a-f0-9]{64}$/.test(booking.renterPersonKey ?? "");
    const needsConfirmationRepair = booking.status === "confirmed" && mapped.status !== "verified";
    const manualApprovalAuditMissing = mapped.manualApprovalOverride &&
      (booking.diditManualApprovalSessionId !== booking.diditSessionId || typeof booking.diditManualApprovalAt !== "number");
    const needsHistoricalApprovalRepair = ["confirmed", "active"].includes(booking.status) && booking.paidConfirmedAt > 0 &&
      booking.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" && booking.idVerifiedAt == null && !booking.diditConfirmedUndatedApproval && mapped.status === "verified";
    const needsLegacyUndatedApprovalRepair = mapped.status === "verified" && booking.idVerifyStatus === "verified" &&
      booking.idVerificationSource === "didit" && booking.idVerifiedAt == null && !booking.diditSessionApprovalSeen;
    const storedDiscrepancies = booking.diditProviderCheckDiscrepancies ?? [];
    const nextDiscrepancies = report.status === "Approved" ? mapped.providerCheckDiscrepancies ?? [] : [];
    const sameDiscrepancies = storedDiscrepancies.length === nextDiscrepancies.length &&
      nextDiscrepancies.every((item: { feature: string; state: string }) =>
        storedDiscrepancies.some((stored: { feature: string; state: string }) => stored.feature === item.feature && stored.state === item.state));
    if (!canClearStaleIdentityAdvisory && !needsConfirmationRepair && !manualApprovalAuditMissing && !needsHistoricalApprovalRepair &&
        !needsLegacyUndatedApprovalRepair && sameDiscrepancies && booking.diditProviderStatus === report.status &&
        (!booking.identityRiskNotice || advisoryCannotChange) && booking.idVerifyStatus === mapped.status &&
        (["identity", "selfie", "address"] as const).every(key => booking.verificationChecks?.[key] === mapped.checks?.[key]) &&
        (booking.verificationNote ?? null) === (mapped.note ?? null) && (booking.documentExpiresAt ?? null) === (mapped.documentExpiresAt ?? null) &&
        (report.status !== "Approved" || ((booking.idVerifiedAt ?? null) === (booking.diditDecisionAt ?? null) &&
          (mapped.decisionAt == null || booking.diditDecisionAt === mapped.decisionAt ||
            booking.idVerificationSource === "didit" && Number.isSafeInteger(booking.diditDecisionAt) && booking.diditDecisionAt > 0 && booking.diditDecisionAt <= Date.now() && booking.diditDecisionAt <= mapped.decisionAt))) &&
        (!mapped.personKey || booking.renterPersonKey === mapped.personKey)) {
      if (booking.diditReviewClaim?.outcomeUnknown && !await reconcileReviewAudit(ctx, bookingId, booking, report, cfg.apiKey)) return { status: "decision_uncertain" };
      if (report.status === "Approved" && booking.status === "pending_verification" && booking.idVerifyStatus === "verified") {
        const outcome = await ctx.runMutation(internal.bookings.retryPaidDiditConfirmation, {
          bookingId,
          ...diditBookingFailureSnapshot(booking, booking.readOwnerAccountId ?? null),
        });
        if (outcome === "stale") return {status: "stale"};
        if (typeof claimed === "object" && !await ctx.runMutation(internal.bookings.markDiditSuccessfulRead, {bookingId,...claimed}))
          return {status: "stale"};
        return {status: outcome === "queued" ? "confirmation_retry_queued" : "unchanged"};
      }
      if (typeof claimed === "object" && !await ctx.runMutation(internal.bookings.markDiditSuccessfulRead, {bookingId,...claimed}))
        return {status: "stale"};
      return {status: "unchanged"};
    }
    const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
      bookingId, sessionId: booking.diditSessionId,
      eventId: `progress-${booking.diditSessionId}-${readStartedAt}`, eventAt: readStartedAt, providerStatus: report.status,
      reconciliation: true, requireApplied: true,
      expectedEventId: booking.diditEventId ?? null, expectedEventAt: booking.diditEventAt ?? null,
      expectedManualDecisionAt: booking.diditManualDecisionAt ?? null,
      expectedLateBlockedEventId: booking.verificationLateBlockedEventId ?? null,
      expectedLateBlockedEventAt: booking.verificationLateBlockedEventAt ?? null,
      ...(typeof claimed === "object" ? {readFence:{email:claimed.email,stateSnapshot:claimed.stateSnapshot,ownerAccountId:claimed.ownerAccountId}} : {}),
      ...(enforceOwner ? { renterOwnerCheck: { accountId: booking.accountId ?? null, email: booking.guestEmail } } : {}), ...mapped,
    });
    if (!saved) {
      const current: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId});
      if (current?.diditSessionId === booking.diditSessionId && current.verificationLateBlockedProviderStatus === "Approved" &&
          (current.verificationLateBlockedEventAt ?? 0) >= readStartedAt && !hasValidVerificationLateOverride(current))
        return {status: "late_approved"};
      return {status: "stale"};
    }
    if (booking.diditReviewClaim?.outcomeUnknown && !await reconcileReviewAudit(ctx, bookingId, booking, report, cfg.apiKey)) return { status: "decision_uncertain" };
    const deadline = verificationDeadlineAt(booking);
    const onTimeApproval = mapped.status === "verified" && deadline !== null &&
      mapped.decisionAt !== undefined && mapped.decisionAt < deadline;
    const lateResult = verificationWindowClosed(booking) && !hasValidVerificationLateOverride(booking) && !onTimeApproval;
    return {status: lateResult ? mapped.status === "verified" ? "late_approved" : "late" : "updated"};
    } catch (error) {
      try {
        if (typeof claimed === "object")
          await ctx.runMutation(internal.bookings.recordDiditReconcileFailure, {bookingId, ...claimed});
      }
      catch { console.error("Didit progress failure alert could not be queued"); }
      const message = adminRecovery ? diditAdminRecoveryMessage(error) : null;
      if (message) throw new Error(message);
      throw error;
    }
}

/** Equal-second webhook events have no provider sequence number. Do not infer
 * order from delivery: re-read the bound session and reconcile its current
 * provider state against the event fence that queued this action. */
export const reconcileAmbiguousWebhook = internalAction({
  args: {
    bookingId: v.id("bookings"),
    sessionId: v.string(),
    webhookEventId: v.string(),
    eventAt: v.number(),
    expectedEventId: v.union(v.string(), v.null()),
    expectedEventAt: v.union(v.number(), v.null()),
    expectedManualDecisionAt: v.union(v.number(), v.null()),
    expectedLateBlockedEventId: v.union(v.string(), v.null()),
    expectedLateBlockedEventAt: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args): Promise<{status: string}> => {
    const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId: args.bookingId});
    if (!booking || booking.verificationProvider !== "didit" || booking.diditSessionId !== args.sessionId ||
        (booking.diditEventId ?? null) !== args.expectedEventId || (booking.diditEventAt ?? null) !== args.expectedEventAt ||
        (booking.diditManualDecisionAt ?? null) !== args.expectedManualDecisionAt ||
        (booking.verificationLateBlockedEventId ?? null) !== args.expectedLateBlockedEventId ||
        (booking.verificationLateBlockedEventAt ?? null) !== args.expectedLateBlockedEventAt || booking.diditEventAt !== args.eventAt)
      return {status: "stale"};
    const {webhookEventId: _webhookEventId, ...claimArgs}=args;
    const claimed=await ctx.runMutation(internal.bookings.claimDiditAmbiguousRead,claimArgs);
    if (!claimed || claimed.email !== booking.guestEmail || claimed.stateSnapshot !== diditFailureState(booking)) return {status:"stale"};
    try {
      const cfg = config();
      const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,args.sessionId,args.bookingId,booking.guestEmail);
      if (report.workflow_id !== cfg.workflowId) throw new Error("Verification workflow does not match this rental.");
      const mapped = mapDecision(report.status, report);
      if (!mapped) throw new Error("Unknown verification status.");
      const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
        bookingId: args.bookingId,
        sessionId: args.sessionId,
        eventId: `snapshot-${args.sessionId}-${args.webhookEventId}`,
        eventAt: args.eventAt,
        providerStatus: report.status,
        reconciliation: true,
        requireApplied: true,
        expectedEventId: args.expectedEventId,
        expectedEventAt: args.expectedEventAt,
        expectedManualDecisionAt: args.expectedManualDecisionAt,
        expectedLateBlockedEventId: args.expectedLateBlockedEventId,
        expectedLateBlockedEventAt: args.expectedLateBlockedEventAt,
        readFence:{email:claimed.email,stateSnapshot:claimed.stateSnapshot,ownerAccountId:claimed.ownerAccountId},
        ...mapped,
      });
      if (!saved) return {status: "stale"};
      return {status: "reconciled"};
    } catch (error) {
      try { await ctx.runMutation(internal.bookings.recordDiditReconcileFailure, {bookingId:args.bookingId,...claimed}); }
      catch { console.error("Didit ambiguous-webhook reconciliation alert could not be queued"); }
      throw error;
    }
  },
});

export const refreshForGaffer = internalAction({
  args: { accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, {accountId, bookingId}): Promise<{status:string}> => {
    const booking = await ctx.runQuery(internal.chat._gafferVerificationAccess, {accountId, bookingId});
    if (!booking) throw Error("Rental unavailable.");
    return await refreshBoundProgress(ctx, bookingId, booking);
  },
});

/** Webhook delivery is normally immediate. Re-read a bounded set of open
 * rentals hourly so a missed callback cannot leave verification stuck. */
export const reconcileOpenSessions = internalAction({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    try {
    const candidates = await ctx.runQuery(internal.diditSweep.batch, { generation });
    let cfg: ReturnType<typeof config>;
    try { cfg = config(); }
    catch (error) {
      await ctx.runMutation(internal.diditSweep.configurationFailure, { generation });
      throw error;
    }
    if (!candidates.length) return;
    let failures = 0;
    for (let i = 0; i < candidates.length; i += 5) {
      const outcomes = await Promise.allSettled(candidates.slice(i, i + 5).map(async (candidate) => {
        const snapshot = {bookingId:candidate.bookingId,sessionId:candidate.sessionId,email:candidate.email,sweepGeneration:generation,
          eventId:candidate.expectedEventId ?? null,eventAt:candidate.expectedEventAt ?? null,
          manualDecisionAt:candidate.expectedManualDecisionAt ?? null,lateEventId:candidate.expectedLateBlockedEventId ?? null,
          lateEventAt:candidate.expectedLateBlockedEventAt ?? null,stateSnapshot:candidate.expectedFailureState,
          ownerAccountId:candidate.expectedOwnerAccountId};
        const readGeneration = await ctx.runMutation(internal.bookings.beginDiditReconcileRead,snapshot);
        if (typeof readGeneration !== "number") return;
        const readStartedAt = Date.now();
        const reconcileEventId = `reconcile-${candidate.sessionId}-${readStartedAt}-${readGeneration}`;
        try {
          const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,candidate.sessionId,candidate.bookingId,candidate.email);
          if (report.workflow_id !== cfg.workflowId)
            throw new Error("Verification workflow does not match this rental.");
          const mapped = mapDecision(report.status, report);
          if (!mapped) throw new Error("Unknown verification status.");
          const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
            bookingId: candidate.bookingId,
            sessionId: candidate.sessionId,
            eventId: reconcileEventId,
            eventAt: readStartedAt,
            providerStatus: report.status,
            reconciliation: true,
            requireApplied: true,
            sweepGeneration: generation,
            expectedEventId: candidate.expectedEventId,
            expectedEventAt: candidate.expectedEventAt,
            expectedManualDecisionAt: candidate.expectedManualDecisionAt,
            expectedLateBlockedEventId: candidate.expectedLateBlockedEventId,
            expectedLateBlockedEventAt: candidate.expectedLateBlockedEventAt,
            readFence:{email:snapshot.email,stateSnapshot:snapshot.stateSnapshot,ownerAccountId:snapshot.ownerAccountId},
            ...mapped,
          });
          if (!saved) {
            await ctx.runMutation(internal.bookings.markDiditReconciled, {
              bookingId:candidate.bookingId,sessionId:candidate.sessionId,attemptedAt:Date.now(),sweepGeneration:generation,
              eventId:reconcileEventId,eventAt:readStartedAt,readGeneration,email:snapshot.email,
              ownerAccountId:snapshot.ownerAccountId,manualDecisionAt:snapshot.manualDecisionAt,stateSnapshot:snapshot.stateSnapshot,lateBlocked:true,
            });
            return;
          }
        } catch {
          failures++;
          await ctx.runMutation(internal.bookings.recordDiditReconcileFailure, {
            ...snapshot,readGeneration,
          });
          return;
        }
        await ctx.runMutation(internal.bookings.markDiditReconciled, {
          bookingId: candidate.bookingId, sessionId: candidate.sessionId, attemptedAt: Date.now(), sweepGeneration:generation,
          eventId:reconcileEventId, eventAt:readStartedAt, readGeneration,
          email:snapshot.email, ownerAccountId:snapshot.ownerAccountId, manualDecisionAt:snapshot.manualDecisionAt, stateSnapshot:snapshot.stateSnapshot,
        });
      }));
      failures += outcomes.filter(outcome => outcome.status === "rejected").length;
    }
    if (failures) throw new Error(`${failures} rental verification case(s) could not be reconciled.`);
    } finally {
      await ctx.runMutation(internal.diditSweep.finish, { generation });
    }
  },
});

function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function validSignature(secret: string, signature: string | undefined, content: string): boolean {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(content, "utf8").digest();
  const actual = Buffer.from(signature, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function calendarDateTimestamp(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : undefined;
}

/** Parse Didit decision timestamps without mistaking epoch seconds for ms. */
function diditDecisionTimestamp(value: unknown): number | undefined {
  let timestamp: number;
  if (typeof value === "number" && Number.isFinite(value)) {
    timestamp = value < 100_000_000_000 ? value * 1000 : value;
  } else if (typeof value === "string" && value.trim()) {
    const text = value.trim();
    if (/^\d{10}(?:\.\d{1,3})?$/.test(text)) timestamp = Number(text) * 1000;
    else if (/^\d{13}$/.test(text)) timestamp = Number(text);
    else timestamp = Date.parse(text);
  } else return undefined;
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= Date.now() ? timestamp : undefined;
}

function mapDecision(rawStatus: unknown, decision: any, eventResubmitInfo?: any): {
  status: "processing" | "manual_review" | "verified" | "requires_input" | "rejected";
  manualApprovalOverride?: boolean;
  note?: string;
  poaPostcodes: string[];
  decisionAt?: number;
  documentExpiresAt?: number;
  personKey?: string;
  checks?: ReturnType<typeof verificationChecks>;
  providerCheckDiscrepancies?: { feature: "identity" | "selfie" | "address"; state: string }[];
  resubmissionDetailsUnavailable?: boolean;
  resubmissionFeatures?: (keyof ReturnType<typeof verificationChecks>)[];
  resubmissionApprovedFeatures?: (keyof ReturnType<typeof verificationChecks>)[];
  autoAudit?: DiditAuditSignals;
} | null {
  let status: "processing" | "manual_review" | "verified" | "requires_input" | "rejected";
  let poaPostcodes: string[] = [];
  if (rawStatus === "Approved") {
    // Didit's final session decision is authoritative. Feature rows may be
    // omitted or stale after a manual provider decision; discrepancies are
    // retained below for audit without making the website repeat Didit's checks.
    status = "verified";
    if (Array.isArray(decision?.poa_verifications)) poaPostcodes = decision.poa_verifications.map((poa: any) =>
      String(poa?.poa_parsed_address?.postal_code ?? poa?.poa_formatted_address ?? poa?.poa_address ?? ""));
  } else if (rawStatus === "In Review") status = "manual_review";
  else if (["Resubmitted", "Abandoned", "Expired", "Awaiting User"].includes(String(rawStatus))) status = "requires_input";
  else if (rawStatus === "Kyc Expired") status = "requires_input";
  else if (rawStatus === "Declined") status = "rejected";
  else if (rawStatus === "Not Started" || rawStatus === "In Progress") status = "processing";
  else return null;
  const resubmission = rawStatus === "Resubmitted" ? resubmissionDetails(decision, eventResubmitInfo) : null;
  let note = rawStatus === "Kyc Expired" ? diditExpiredDocumentNote(decision)
    : rawStatus === "Expired" || rawStatus === "Abandoned" ? diditSessionRestartNote(rawStatus) ?? undefined
    : rawStatus === "In Review" ? diditReviewReason(decision)
    : status === "requires_input" ? resubmission?.note ?? DIDIT_GENERIC_RESUBMISSION_NOTE
    : status === "rejected" ? renterDeclineRetry(decision).note : undefined;
  const expiries = (Array.isArray(decision?.id_verifications) ? decision.id_verifications : [])
    .map((item: any) => calendarDateTimestamp(item?.expiration_date));
  const documentExpiresAt = expiries.length && expiries.every((expiry: number | undefined): expiry is number => expiry !== undefined) ? Math.min(...expiries) : undefined;
  // Use provider-attested biographical identity across emails; never store raw DOB or ID numbers.
  const identities = (Array.isArray(decision?.id_verifications) ? decision.id_verifications : [])
    .filter((item: any) => {
      const birthDate = calendarDateTimestamp(item?.date_of_birth);
      return (rawStatus === "Approved" || item?.status === "Approved") && birthDate !== undefined && birthDate <= Date.now() && typeof item.full_name === "string" && item.full_name.trim();
    });
  const keys = identities.map((item: any) => JSON.stringify([item.full_name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "), item.date_of_birth]));
  // This key must remain stable for the lifetime of restricted-account
  // identity records. Keep the invoice secret as a backwards-compatible
  // fallback; provision the dedicated secret with the existing invoice-secret
  // value before enabling it so current person keys continue to match.
  const secret = process.env.RESTRICTED_IDENTITY_HMAC_SECRET || process.env.INVOICE_SECRET;
  const personKey = secret && keys.length && new Set(keys).size === 1 ? createHmac("sha256", secret).update(`dbc-person-v1:${keys[0]}`).digest("hex") : undefined;
  const reportedChecks = verificationChecks(decision);
  const approvedChecks = { ...reportedChecks };
  const providerCheckDiscrepancies: { feature: "identity" | "selfie" | "address"; state: string }[] = [];
  if (rawStatus === "Approved" && !resubmission) {
    for (const feature of ["identity", "selfie", "address"] as const) {
      const observedState = approvedChecks[feature];
      if (observedState !== "approved") providerCheckDiscrepancies.push({ feature, state: observedState });
    }
    // The final Didit session decision is authoritative. Feature rows can be
    // omitted or stale after a manual provider decision; keep their original
    // states in providerCheckDiscrepancies for audit, but do not downgrade a
    // provider-approved rental or ask the website to repeat Didit's checks.
    approvedChecks.identity = "approved";
    approvedChecks.selfie = "approved";
    approvedChecks.address = "approved";
  }
  const checks = resubmission ? undefined : approvedChecks;
  const resubmissionApprovedFeatures = resubmission?.features.length
    ? (["identity", "selfie", "address"] as const).filter(feature =>
        !resubmission.features.includes(feature) && reportedChecks[feature] === "approved")
    : [];
  const requiredChecks = ["identity", "selfie", "address"] as const;
  const checksApproved = !!checks && requiredChecks.every(key => checks[key] === "approved");
  const manualApprovalOverride = rawStatus === "Approved" && checksApproved &&
    (decision?.decision_trace?.decided_by === "manual" || diditDecisionTimestamp(decision?.status_override?.overridden_at) !== undefined);
  // Didit manual status overrides expose the authoritative reviewer timestamp
  // as status_override.overridden_at. Some session reads omit
  // decision_trace.decided_at after a console decision, which previously left
  // paid rentals pending even though Didit had approved every required check.
  // An override can follow an earlier automatic decision that remains in
  // decision_trace. The override is the effective transition in that case.
  // An invalid override timestamp must not revive the older automatic clock.
  const overrideAt = decision?.status_override?.overridden_at;
  const decisionAt = overrideAt !== undefined && overrideAt !== null && overrideAt !== ""
    ? diditDecisionTimestamp(overrideAt)
    : diditDecisionTimestamp(decision?.decision_trace?.decided_at);
  return {
    status,
    ...(manualApprovalOverride ? { manualApprovalOverride: true } : {}),
    note,
    poaPostcodes,
    checks,
    ...(providerCheckDiscrepancies.length ? { providerCheckDiscrepancies } : {}),
    ...(resubmission?.detailsUnavailable ? { resubmissionDetailsUnavailable: true } : {}),
    ...(resubmission?.features.length ? { resubmissionFeatures: resubmission.features } : {}),
    ...(resubmissionApprovedFeatures.length ? { resubmissionApprovedFeatures } : {}),
    ...(decisionAt !== undefined ? { decisionAt } : {}),
    ...(personKey ? { personKey } : {}),
    ...(documentExpiresAt ? { documentExpiresAt } : {}),
    ...(["requires_input", "rejected", "manual_review"].includes(status) ? { autoAudit: diditAuditSignals(rawStatus, decision) } : {}),
  };
}

/** Didit v3 webhooks sign the complete canonical JSON with X-Signature-V2. */
// Only call after authenticating the provider envelope and validating its binding.
async function processAuthenticatedDiditEvent(
  ctx: any, event: any, cfg: ReturnType<typeof config>,
  processingFailed: () => Promise<"processing_error">,
  reject: (reason: "configuration" | "signature" | "timestamp" | "provider_context" | "payload" | "booking_binding", alertOwner?: boolean, diagnostic?: {bookingId?: string; sessionId?: string; eventId?: string; providerStatus?: string}) => Promise<false>,
  replayFence?: { inboxId: any; generation: number; sourceEventId: string; sourceEventAt: number },
): Promise<boolean | "processing_error"> {
    // Other routes require their own transaction-bound replay guards.
    if (replayFence && (!event.vendor_data.startsWith("dbc-booking-") ||
      (HISTORICAL_WEBHOOK_ROUTING_READY && event.webhook_type === "status.updated"))) return processingFailed();
    if (event.vendor_data.startsWith("dbc-later-")) {
      if (!LATER_HANDOVER_REVERIFICATION_READY || typeof event.status !== "string") return reject("booking_binding",true,{sessionId:event.session_id,eventId:event.event_id});
      try {
        const applied=await ctx.runMutation((internal as any).laterHandoverAuthority.recordProviderEvent,{
          claimId:event.vendor_data.slice("dbc-later-".length) as any,sessionId:event.session_id,
          eventId:event.event_id,eventAt:event.created_at*1000,providerStatus:event.status,
        });
        return applied ? true : reject("booking_binding",true,{sessionId:event.session_id,eventId:event.event_id});
      } catch { return processingFailed(); }
    }
    if (event.vendor_data.startsWith("dbc-proposal-")) {
      if (typeof event.status !== "string") return reject("payload",true);
      try {
        const applied=await ctx.runMutation((internal as any).diditShadow.recordProviderEvent, {
          shadowId:event.vendor_data.slice("dbc-proposal-".length) as any,sessionId:event.session_id,
          eventId:event.event_id,eventAt:event.created_at*1000,providerStatus:event.status,
        });
        return applied ? true : reject("booking_binding",true,{sessionId:event.session_id,eventId:event.event_id});
      } catch { return processingFailed(); }
    }
    if (!event.vendor_data.startsWith("dbc-booking-")) return reject("payload",true);
    const bookingId = event.vendor_data.slice("dbc-booking-".length);
    if(HISTORICAL_WEBHOOK_ROUTING_READY && event.webhook_type === "status.updated"){
      try{
        const routed=await ctx.runMutation((internal as any).laterHandoverAuthority.routeHistoricalBookingEvent,{bookingId:bookingId as any,sessionId:event.session_id,eventId:event.event_id,eventAt:event.created_at*1000,providerStatus:event.status});
        if(routed==="accepted")return true;
        if(routed==="rejected")return reject("booking_binding",true,{sessionId:event.session_id,eventId:event.event_id});
      }catch{return processingFailed();}
    }
    try {
      let decision = event.decision;
      let retryReviewEnrichment = false;
      let providerReadFence: ReturnType<typeof diditProviderReadFence> | undefined;
      // Didit's signed status.updated envelope timestamps the status transition.
      // It can safely fill a missing decision_trace timestamp for an approval;
      // data.updated is not a status transition and is deliberately excluded.
      const webhookApprovedAt = event.webhook_type === "status.updated" && event.status === "Approved"
        && validDiditDecisionTimestamp(event.created_at * 1000) ? event.created_at * 1000
        : undefined;
      const hasProviderDecisionTimestamp = (snapshot: any) =>
        [snapshot?.decision_trace?.decided_at, snapshot?.status_override?.overridden_at]
          .some(value => value !== undefined && value !== null && value !== "");
      const reconcileProviderSnapshot = async (booking: any, report: any, readStartedAt: number) => {
        const current = mapDecision(report.status, report);
        if (!current) throw Error("Unknown verification status.");
        const saved = await ctx.runMutation(internal.bookings.setDiditResult, {
          bookingId: bookingId as any, sessionId: event.session_id,
          ...(replayFence ? { replayFence } : {}),
          eventId: `webhook-snapshot-${randomUUID()}`, eventAt: readStartedAt, providerStatus: report.status,
          reconciliation: true, requireApplied: true,
          ...(event.webhook_type === "data.updated" && booking.diditEventId !== event.event_id ? {archiveRefresh:true,archiveRefreshEventId:event.event_id} : {}),
          expectedEventId: booking.diditEventId ?? null, expectedEventAt: booking.diditEventAt ?? null,
          expectedManualDecisionAt: booking.diditManualDecisionAt ?? null,
          expectedLateBlockedEventId: booking.verificationLateBlockedEventId ?? null,
          expectedLateBlockedEventAt: booking.verificationLateBlockedEventAt ?? null,
          readFence: diditProviderReadFence(booking),
          ...current,
          ...(webhookApprovedAt !== undefined && report.status === event.status && current.decisionAt === undefined && !hasProviderDecisionTimestamp(report)
            ? { decisionAt: webhookApprovedAt }
            : {}),
        });
        if (!saved) throw Error("Verification changed while the provider status was being checked.");
      };
      if (event.webhook_type === "data.updated") {
        const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: bookingId as any });
        if (!booking || booking.verificationProvider !== "didit" || booking.diditSessionId !== event.session_id || !booking.guestEmail)
          throw Error("Verification case does not match this rental.");
        const readStartedAt = Date.now();
        const report = await retrieveRentalSession(ctx, cfg.apiKey, cfg.workflowId, event.session_id, bookingId, booking.guestEmail);
        if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
        if (report.status === "Approved" && !mapDecision(report.status, report)?.decisionAt && (webhookApprovedAt === undefined || hasProviderDecisionTimestamp(report)))
          await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, { bookingId: bookingId as any, sessionId: event.session_id, ...(replayFence ? { replayFence } : {}), reason: "missing_decision_time" });
        // data.updated can omit a decision and does not mean the session status
        // changed. Always reconcile the current, session-bound Didit decision.
        await reconcileProviderSnapshot(booking, report, readStartedAt);
        return true;
      }
      const resubmissionHasDetails = hasResubmissionDetails(decision, event.resubmit_info);
      const reviewNeedsEnrichment = event.status === "In Review" &&
        diditReviewReason(decision) === "Didit requested a team review. The rental remains pending until the case is resolved.";
      if (reviewNeedsEnrichment) {
        const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId: bookingId as any});
        if (!booking || booking.diditSessionId !== event.session_id || !booking.guestEmail) throw Error("Verification case does not match this rental.");
        try {
          const readStartedAt = Date.now();
          const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,event.session_id,bookingId,booking.guestEmail);
          if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
          providerReadFence=diditProviderReadFence(booking);
          if (report.status !== event.status || booking.diditEventId === event.event_id) {
            await reconcileProviderSnapshot(booking, report, readStartedAt);
            return true;
          }
          decision = report;
        } catch (error) {
          if (!(error instanceof DiditDecisionUnavailable)) throw error;
          await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, {bookingId:bookingId as any,sessionId:event.session_id,...(replayFence ? { replayFence } : {})});
          retryReviewEnrichment = error.providerStatus === undefined || error.providerStatus === 429 || error.providerStatus >= 500;
        }
      }
      const approvedHasUntracedReview = event.status === "Approved" && !decision?.decision_trace?.decided_by &&
        ["id_verifications", "liveness_checks", "face_matches", "poa_verifications"].some(field =>
          Array.isArray(decision?.[field]) && decision[field].some((item: any) => item?.status === "In Review"));
      if (event.status === "Declined" && (!decision?.decision_trace || !["id_verifications", "liveness_checks", "face_matches", "poa_verifications"].some(field => Array.isArray(decision?.[field]) && decision[field].length)) ||
          event.status === "Approved" && (!["id_verifications", "liveness_checks", "face_matches", "poa_verifications"].every(field => Array.isArray(decision?.[field]) && decision[field].length) || approvedHasUntracedReview) ||
          event.status === "Resubmitted" && !resubmissionHasDetails) {
        const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId: bookingId as any});
        if (!booking || booking.diditSessionId !== event.session_id || !booking.guestEmail) throw Error("Verification case does not match this rental.");
        const readStartedAt = Date.now();
        const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,event.session_id,bookingId,booking.guestEmail);
        if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
        providerReadFence=diditProviderReadFence(booking);
        if (report.status === "Approved" && !mapDecision(report.status, report)?.decisionAt && (webhookApprovedAt === undefined || hasProviderDecisionTimestamp(report)))
          await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, {bookingId:bookingId as any,sessionId:event.session_id,...(replayFence ? { replayFence } : {}),reason:"missing_decision_time"});
        if (report.status !== event.status || booking.diditEventId === event.event_id) {
          await reconcileProviderSnapshot(booking, report, readStartedAt);
          return true;
        }
        decision = report;
      }
      if (event.status === "Approved" && !providerReadFence && !mapDecision(event.status, decision)?.decisionAt) {
        const booking: any = await ctx.runQuery(internal.bookings.verificationAccess, {bookingId: bookingId as any});
        if (!booking || booking.diditSessionId !== event.session_id || !booking.guestEmail) throw Error("Verification case does not match this rental.");
        try {
          const readStartedAt = Date.now();
          const report = await retrieveRentalSession(ctx,cfg.apiKey,cfg.workflowId,event.session_id,bookingId,booking.guestEmail);
          if (report.workflow_id !== cfg.workflowId) throw Error("Verification workflow does not match this rental.");
          providerReadFence = diditProviderReadFence(booking);
          if (report.status === "Approved" && !mapDecision(report.status, report)?.decisionAt && (webhookApprovedAt === undefined || hasProviderDecisionTimestamp(report)))
            await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, {bookingId:bookingId as any,sessionId:event.session_id,...(replayFence ? { replayFence } : {}),reason:"missing_decision_time"});
          if (report.status !== event.status || booking.diditEventId === event.event_id) {
            await reconcileProviderSnapshot(booking, report, readStartedAt);
            return true;
          }
          decision = report;
        } catch (error) {
          if (!(error instanceof DiditDecisionUnavailable)) throw error;
          await ctx.runMutation(internal.bookings.flagDiditProcessingFailure, {bookingId:bookingId as any,sessionId:event.session_id,...(replayFence ? { replayFence } : {})});
          retryReviewEnrichment = error.providerStatus === undefined || error.providerStatus === 429 || error.providerStatus >= 500;
        }
      }
      const mappedDecision = mapDecision(event.status, decision, event.resubmit_info);
      if (!mappedDecision) throw Error("Unsupported verification status");
      const mapped = webhookApprovedAt !== undefined && mappedDecision.decisionAt === undefined && !hasProviderDecisionTimestamp(decision)
        ? { ...mappedDecision, decisionAt: webhookApprovedAt }
        : mappedDecision;
      const applied = await ctx.runMutation(internal.bookings.setDiditResult, {
        bookingId: bookingId as any,
        sessionId: event.session_id,
        ...(replayFence ? { replayFence } : {}),
        eventId: event.event_id,
        eventAt: event.created_at * 1000,
        providerStatus: event.status,
        ...(event.webhook_type === "data.updated" ? { archiveRefresh:true,archiveRefreshEventId:event.event_id } : {}),
        ...(providerReadFence ? {readFence:providerReadFence} : {}),
        ...mapped,
      });
      if (!applied) {
        const current: any = await ctx.runQuery(internal.bookings.verificationAccess, { bookingId: bookingId as any });
        const eventAt = event.created_at * 1000;
        const alreadySuperseded = current?.verificationProvider === "didit" && current.diditSessionId === event.session_id &&
          (current.diditEventId === event.event_id || (current.diditEventAt ?? 0) > eventAt ||
            current.verificationLateBlockedEventId === event.event_id || (current.verificationLateBlockedEventAt ?? 0) > eventAt ||
            (current.diditManualDecisionAt ?? 0) >= eventAt);
        if (alreadySuperseded) return true;
        if (providerReadFence && current?.verificationProvider === "didit" && current.diditSessionId === event.session_id)
          return processingFailed();
        return reject("booking_binding", true, {
          bookingId, sessionId:event.session_id, eventId:event.event_id,
          providerStatus:typeof event.status==="string"?event.status:undefined,
        });
      }
      return retryReviewEnrichment ? processingFailed() : true;
    } catch {
      try { await ctx.runMutation(internal.bookings.flagDiditProcessingFailure,{bookingId:bookingId as any,sessionId:event.session_id,...(replayFence ? { replayFence } : {})}); }
      catch { console.error("Verified Didit event processing and alert failed"); }
      return processingFailed();
    }
}

// Invoked only by an internal recovery coordinator. Public webhooks continue
// to use their normal authentication and timestamp checks.
export const replayArchivedEvent = internalAction({
  args: { inboxId: v.id("didit_webhook_inbox") },
  handler: async (ctx, { inboxId }): Promise<boolean> => {
    const inbox = (internal as any).diditWebhookInbox;
    const generation: number | null = await ctx.runMutation(inbox.claimForReplay, { inboxId });
    if (generation === null) return false;
    let succeeded = false;
    try {
      const row = await ctx.runQuery(inbox.readReplayClaim, { inboxId, generation });
      if (!row) throw Error("Replay claim unavailable");
      const binding = { eventId: row.eventId, sessionId: row.sessionId, vendorData: row.vendorData,
        eventAt: row.eventAt, payloadDigest: row.payloadDigest };
      const body = openDiditInboxChunks(row.chunks, binding, process.env.DIDIT_WEBHOOK_INBOX_KEY ?? "");
      if (Buffer.byteLength(body, "utf8") > DIDIT_WEBHOOK_MAX_BYTES || diditPayloadDigest(body) !== row.payloadDigest) throw Error("Archived payload mismatch");
      const event = JSON.parse(body);
      const cfg = config();
      if (!event || typeof event !== "object" || Array.isArray(event) ||
          event.event_id !== row.eventId || event.session_id !== row.sessionId || event.vendor_data !== row.vendorData ||
          !Number.isSafeInteger(event.created_at) || event.created_at * 1000 !== row.eventAt ||
          !validDiditEventTimestamp(row.eventAt) || event.application_id !== cfg.applicationId ||
          event.workflow_id !== cfg.workflowId || event.environment !== cfg.environment || event.session_kind === "business" ||
          (event.webhook_type !== "status.updated" && event.webhook_type !== "data.updated")) throw Error("Archived event binding mismatch");
      const result = await processAuthenticatedDiditEvent(ctx, event, cfg,
        async () => "processing_error", async () => false,
        { inboxId, generation, sourceEventId: row.eventId, sourceEventAt: row.eventAt });
      succeeded = result === true;
    } catch {
      console.error("Didit archived event replay failed");
    }
    const settled = await ctx.runMutation(inbox.settleReplayClaim, { inboxId, generation, succeeded });
    return succeeded && settled === true;
  },
});

export const webhook = internalAction({
  args: {
    body: v.string(),
    signature: v.string(),
    previousSignature: v.optional(v.string()),
    rawSignature: v.optional(v.string()),
    previousRawSignature: v.optional(v.string()),
    timestamp: v.string(),
  },
  handler: async (ctx, { body, signature, previousSignature, rawSignature, previousRawSignature, timestamp }): Promise<boolean | "processing_error"> => {
    const reject=async(reason:"configuration"|"signature"|"timestamp"|"provider_context"|"payload"|"booking_binding",alertOwner=false,diagnostic?:{
      bookingId?:string;sessionId?:string;eventId?:string;providerStatus?:string;
    }):Promise<false>=>{
      const safeRef=(value:string|undefined)=>value?createHash("sha256").update(value).digest("hex").slice(0,12):undefined;
      console.warn(`[didit/webhook] rejected: ${reason}${diagnostic?.eventId?` event=${safeRef(diagnostic.eventId)}`:""}${diagnostic?.sessionId?` session=${safeRef(diagnostic.sessionId)}`:""}`);
      if(alertOwner)try{await ctx.runMutation(internal.bookings.flagDiditWebhookRejection,{
        reason,
        ...(diagnostic?.bookingId?{bookingId:diagnostic.bookingId}:{}),
        ...(diagnostic?.sessionId?{sessionRef:safeRef(diagnostic.sessionId)}:{}),
        ...(diagnostic?.eventId?{eventRef:safeRef(diagnostic.eventId)}:{}),
        ...(diagnostic?.providerStatus?{providerStatus:diagnostic.providerStatus.slice(0,40)}:{}),
      });}
      catch{console.error("Didit webhook rejection alert could not be queued");}
      return false;
    };
    let cfg: ReturnType<typeof config>;
    try { cfg = config(); } catch { return reject("configuration",true); }
    if (Buffer.byteLength(body, "utf8") > DIDIT_WEBHOOK_MAX_BYTES) return reject("payload");
    let event: any;
    try { event = JSON.parse(body); } catch { return reject("payload"); }
    if (!event || typeof event !== "object" || Array.isArray(event)) return reject("payload");
    const expectedProviderContext=event.application_id===cfg.applicationId&&event.workflow_id===cfg.workflowId&&event.environment===cfg.environment;
    if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300)
      return reject("timestamp",expectedProviderContext);
    const signed = JSON.stringify(canonical(event));
    const webhookSecrets = [cfg.webhookSecret, cfg.previousWebhookSecret].filter((secret): secret is string => !!secret);
    const authenticated = webhookSecrets.some(secret =>
      [signature, previousSignature].some(candidate => validSignature(secret, candidate, signed)) ||
      [rawSignature, previousRawSignature].some(candidate => validSignature(secret, candidate, body)));
    if (!authenticated) return reject("signature",expectedProviderContext);
    if (event.timestamp !== Number(timestamp)) return reject("timestamp",true);
    if (event.webhook_type !== "status.updated" && event.webhook_type !== "data.updated") return true;
    if (event.environment !== cfg.environment || event.application_id !== cfg.applicationId ||
        event.workflow_id !== cfg.workflowId || event.session_kind === "business") return reject("provider_context",true);
    if (typeof event.vendor_data !== "string" ||
        typeof event.session_id !== "string" || typeof event.event_id !== "string" ||
        !Number.isSafeInteger(event.created_at)) return reject("payload",true);
    if (!validDiditEventTimestamp(event.created_at * 1000)) return reject("timestamp",true);
    const processingFailed = async (): Promise<"processing_error"> => {
      if (process.env.DIDIT_WEBHOOK_FAILURE_ARCHIVE !== "enabled") return "processing_error";
      try {
        const binding = {
          eventId: event.event_id, sessionId: event.session_id, vendorData: event.vendor_data,
          eventAt: event.created_at * 1000, payloadDigest: diditPayloadDigest(body),
        };
        const chunks = chunkDiditInboxPayload(sealDiditInboxPayload(body, binding, process.env.DIDIT_WEBHOOK_INBOX_KEY ?? ""));
        const result = await ctx.runMutation((internal as any).diditWebhookInbox.capture, { ...binding, chunks });
        if (result !== "stored" && result !== "duplicate") console.error("Didit webhook failure archive rejected the event");
      } catch {
        console.error("Didit webhook failure archive unavailable");
      }
      return "processing_error";
    };
    return processAuthenticatedDiditEvent(ctx, event, cfg, processingFailed, reject);
  },
});

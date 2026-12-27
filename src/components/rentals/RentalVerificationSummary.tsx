"use client";

import Link from "next/link";
import { useAction, useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@cvx/_generated/api";
import { renterFacingError } from "@/lib/renterFacingError";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";
import { VerificationBar } from "./VerificationProgress";
import { useVerificationRefresh } from "./useVerificationRefresh";
import { rentalStageLabel } from "../../../shared/rentalReadiness";
import { canRequestFreshDiditSession, diditAdminRecoveryGuidance, verificationBookingOpen, verificationCanStart, verificationNoticeBlocked } from "../../../shared/verificationProgress";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "../../../shared/renterRentalActionGate";
import { isSavedCardRental } from "../../../shared/savedCardSecurity";
import { isActionableDiditReview } from "../../../shared/diditReviewTab";
import { DIDIT_RETRY_STATUS_PENDING, diditRenterRetryPending } from "../../../shared/diditRenterRetryPending";
import { ChatAperture } from "./ChatAperture";

const checkItems = [
  { key: "identity", label: "Photo ID" },
  { key: "selfie", label: "Selfie & face match" },
  { key: "address", label: "Proof of address" },
] as const;

const checkLabels: Record<string, string> = {
  waiting: "Waiting",
  processing: "Checking",
  approved: "Passed",
  review: "Needs review",
  requires_input: "Upload needed",
  rejected: "Failed",
  unknown: "Not recorded",
};

function VerificationChecks({
  checks,
  verificationStatus,
}: {
  checks?: Partial<Record<(typeof checkItems)[number]["key"], string>> | null;
  verificationStatus?: string;
}) {
  return (
    <div role="list" aria-label="Document checks" className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/10 px-3 shadow-[inset_0_1px_rgba(255,255,255,.05)] sm:px-4">
      {checkItems.map(({ key, label }) => {
        const state = checks?.[key] ?? (verificationStatus === "required" ? "waiting" : "unknown");
        const stateStyle = state === "approved"
          ? "border-amber-200/15 bg-amber-200/[.08] text-amber-100"
          : state === "rejected"
            ? "border-rose-200/15 bg-rose-200/[.06] text-rose-100"
            : state === "review" || state === "requires_input"
              ? "border-amber-200/15 bg-amber-200/[.06] text-amber-100"
              : "border-white/[.08] bg-white/[.025] text-white/70";

        return (
          <div key={key} role="listitem" className="flex min-w-0 items-center gap-2 border-b border-white/[.08] py-3 last:border-b-0 sm:gap-3">
            <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border sm:h-8 sm:w-8 ${state === "approved" ? "border-amber-200/40 bg-amber-200/[.07] text-amber-200" : "border-white/15 bg-white/[.03] text-white/50"}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">{state === "approved" ? <path d="m5 12 4.5 4.5L19 7" /> : state === "rejected" ? <path d="m8 8 8 8M16 8l-8 8" /> : <><circle cx="12" cy="12" r="7" /><path d="M12 8v4l2.5 1.5" /></>}</svg>
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span data-testid="verification-check-label" className="min-w-0 break-words text-xs font-medium leading-4 text-white/90 sm:text-sm sm:leading-5">{label}</span>
              <span className={`max-w-full break-words rounded-full border px-2 py-0.5 text-center text-[10px] font-semibold leading-tight sm:px-2.5 sm:py-1 sm:text-[11px] ${stateStyle}`}>{checkLabels[state] ?? "Checking"}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DiditReviewCard({
  bookingId,
  token,
  reason,
  sessionId,
  reviewEvent,
  providerStatus,
  creationUnknown,
  decisionBlocked,
  decisionBlockedMessage,
}: {
  bookingId: string;
  token: string;
  reason?: string;
  sessionId?: string;
  reviewEvent: { id: string | null; at: number | null };
  providerStatus?: string;
  creationUnknown?: boolean;
  decisionBlocked: boolean;
  decisionBlockedMessage: string;
}) {
  const refresh = useAction(api.didit.refreshProgress);
  const openLink = useAction(api.didit.adminVerificationLink);
  const review = useAction(api.didit.adminReview);
  const getResubmissionOptions = useAction(api.didit.adminResubmissionOptions);
  const [checking, setChecking] = useState(false);
  const [decision, setDecision] = useState<"approve" | "resubmit" | "decline" | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [refreshMessage, setRefreshMessage] = useState("");
  const [decisionUncertain, setDecisionUncertain] = useState(false);
  const [decisionConfirmed, setDecisionConfirmed] = useState(false);
  const [caseIdCopied, setCaseIdCopied] = useState(false);
  const [openingLink, setOpeningLink] = useState(false);
  const pendingCasePopup = useRef<Window | null>(null);
  const [blockedCaseLink, setBlockedCaseLink] = useState<string | null>(null);
  const [diditIssues, setDiditIssues] = useState<Array<{feature:string;risk:string;summary:string;detail:string}>>([]);
  const [resubmissionOptions, setResubmissionOptions] = useState<Array<{node_id:string;feature:string;label:string}> | null>(null);
  const [resubmissionSessionId, setResubmissionSessionId] = useState<string | undefined>();
  const [selectedSteps, setSelectedSteps] = useState<string[]>([]);
  const [loadingSteps, setLoadingSteps] = useState(false);
  useEffect(() => () => pendingCasePopup.current?.close(), []);
  const providerReviewActive = providerStatus === "In Review" && !creationUnknown;
  const evidenceIncomplete = providerStatus === "Approved";
  const decisionUnavailable = decisionBlocked || !sessionId || decisionUncertain || decisionConfirmed || !providerReviewActive || !!creationUnknown;
    const decisionGuidance = creationUnknown
    ? diditAdminRecoveryGuidance({ diditCreationUnknown: true }) ?? "A Didit session may be opening. Reconcile its status before taking action."
    : !sessionId ? "Didit case ID missing · decisions are locked. Check the rental’s provider session before proceeding."
    : decisionBlocked ? decisionBlockedMessage : evidenceIncomplete ? "Didit reports approval, but the rental still shows review needed. Refresh Didit status; do not make a manual decision." : decisionConfirmed ? "Decision recorded. Waiting for the rental to update." : decisionUncertain ? "Decision uncertain · refresh the Didit status first." : providerReviewActive ? "Decision updates Didit first, then syncs this rental." : diditAdminRecoveryGuidance({ idVerifyStatus: "manual_review", diditProviderStatus: providerStatus }) ?? "Didit’s current status is not confirmed. Refresh the case before taking action.";

  async function copyCaseId() {
    if (!sessionId) return;
    try {
      await navigator.clipboard.writeText(sessionId);
      setCaseIdCopied(true);
    } catch {
      setCaseIdCopied(false);
      setRefreshMessage("Copy unavailable · select the case ID.");
    }
  }

  async function openDiditVerification() {
    if (!sessionId || openingLink || checking || decision !== null) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    pendingCasePopup.current = popup;
    setOpeningLink(true);
    setBlockedCaseLink(null);
    setRefreshMessage("");
    try {
      const result = await withVerificationDeadline(openLink({ bookingId: bookingId as any, token, expectedSessionId: sessionId, expectedReviewEvent: reviewEvent }));
      if (popup && !popup.closed) popup.location.replace(result.url);
      else setBlockedCaseLink(result.url);
      setDiditIssues(result.issues ?? []);
      setRefreshMessage(result.issues?.length ? `Didit returned ${result.issues.length} finding${result.issues.length === 1 ? "" : "s"}.` : popup && !popup.closed ? "Didit opened · no warning detail returned." : "");
    } catch (error) {
      popup?.close();
      setRefreshMessage(renterFacingError(error, "Couldn’t open the Didit case. Try again."));
    } finally {
      pendingCasePopup.current = null;
      setOpeningLink(false);
    }
  }

  async function refreshDecision() {
    setBlockedCaseLink(null);
    setResubmissionOptions(null);
    setSelectedSteps([]);
    setChecking(true);
    setRefreshMessage("");
    try {
      const result = await withVerificationDeadline(refresh({ bookingId: bookingId as any, accountToken: token, admin: true }));
      setDecisionUncertain(current => result.status === "decision_uncertain" ? true : ["updated", "unchanged", "confirmation_retry_queued"].includes(result.status) ? false : current);
      setRefreshMessage(result.status === "updated"
        ? "Didit status checked · website sync updated."
        : result.status === "decision_uncertain"
          ? "Decision still uncertain · check the Didit case before taking further action."
        : result.status === "confirmation_retry_queued"
          ? "Didit passed · booking confirmation is retrying."
          : result.status === "late_approved"
            ? "Didit approved after cutoff · rental remains pending."
            : result.status === "late"
              ? "Verification deadline passed · rental remains pending."
              : result.status === "throttled"
                ? "Checked recently · try again shortly."
                : result.status === "closed"
                  ? "Rental closed · status refresh is unavailable."
                  : result.status === "not_started"
                    ? "No Didit session is linked to this rental."
                    : result.status === "unchanged"
                      ? "No change yet · try again shortly."
                      : "Status not confirmed · open Didit or refresh again.");
    } catch (error) {
      setRefreshMessage(renterFacingError(error, "Couldn’t refresh the verification. Try again or open the case in Didit."));
    } finally {
      setChecking(false);
    }
  }

  async function loadResubmissionOptions() {
    if (!sessionId || decisionUnavailable) return;
    setResubmissionOptions(null);
    setResubmissionSessionId(undefined);
    setSelectedSteps([]);
    setLoadingSteps(true);
    setRefreshMessage("");
    try {
      const options = await withVerificationDeadline(getResubmissionOptions({ bookingId: bookingId as any, token, expectedSessionId: sessionId, expectedReviewEvent: reviewEvent }));
      setResubmissionOptions(options);
      setResubmissionSessionId(sessionId);
      if (!options.length) setRefreshMessage("Didit has no steps available for resubmission.");
    } catch (error) {
      setResubmissionOptions(null);
      setRefreshMessage(renterFacingError(error, "Could not load Didit steps."));
    } finally {
      setLoadingSteps(false);
    }
  }

  async function submitDecision(next: "approve" | "resubmit" | "decline") {
    if (decisionConfirmed) return;
    if (!sessionId) {
      setRefreshMessage("Didit case ID missing · no decision was sent.");
      return;
    }
    if (decisionBlocked) {
      setRefreshMessage("Allow this rental above before deciding.");
      return;
    }
    if (evidenceIncomplete) {
      setRefreshMessage("Required evidence is missing. Check the Didit case and refresh its status.");
      return;
    }
    if (decisionUncertain) {
      setRefreshMessage("Decision uncertain · refresh the Didit status first.");
      return;
    }
    if (reviewReason.trim().length < 5) {
      setRefreshMessage("Add a short reason first.");
      return;
    }
    if (next === "resubmit" && (!resubmissionOptions || !selectedSteps.length || !resubmissionSessionId || resubmissionSessionId !== sessionId)) {
      setRefreshMessage("Refresh the case and choose the verification steps again.");
      return;
    }
    setDecision(next);
    setBlockedCaseLink(null);
    setRefreshMessage("");
    try {
      const result = await withVerificationDeadline(review({
        bookingId: bookingId as any,
        token,
        decision: next,
        expectedSessionId: sessionId,
        expectedReviewEvent: reviewEvent,
        note: reviewReason.trim(),
        requestId: globalThis.crypto?.randomUUID?.() ?? `review-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        ...(next === "resubmit" ? { resubmissionSessionId, resubmissionNodes: resubmissionOptions!.filter(option => selectedSteps.includes(`${option.feature}:${option.node_id}`)).map(({node_id, feature}) => ({node_id, feature})) } : {}),
      }));
      const expected = next === "approve"
        ? { status: "verified", providerStatus: "Approved" }
        : next === "resubmit"
          ? { status: "requires_input", providerStatus: "Resubmitted" }
          : { status: "rejected", providerStatus: "Declined" };
      if (result.status !== expected.status || result.providerStatus !== expected.providerStatus)
        throw new Error("Didit did not confirm this decision. Refresh the case before continuing.");
      setDecisionConfirmed(true);
      setReviewReason("");
      setResubmissionOptions(null);
      setSelectedSteps([]);
      setRefreshMessage(next === "approve" ? "Didit approved · website verification synced; booking confirmation may still be pending." : next === "resubmit" ? "Didit requested updated information · the renter can continue verification." : "Didit declined · rental remains unconfirmed; no bonus credit applies.");
    } catch (error) {
      setDecisionUncertain(true);
      setRefreshMessage(renterFacingError(error, "Decision not confirmed · refresh the case."));
    } finally {
      setDecision(null);
    }
  }

  return (
      <section aria-label={providerReviewActive ? "Didit review" : "Didit verification status"} data-testid="didit-review-card" className="mt-3 overflow-hidden rounded-2xl border border-[#d4a86b]/25 bg-gradient-to-br from-[#3a2b1c]/40 via-[#211d18]/75 to-[#171819]/90 text-xs leading-5 shadow-[0_14px_36px_rgba(0,0,0,.24)] backdrop-blur-xl">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[.07] px-3 py-2.5">
        <div className="flex min-w-0 flex-auto items-center gap-2">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#e4b77d]/20 bg-[#e4b77d]/[.08] text-[#e8bb84]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
              <path d="M12 3 4.5 6v5.5c0 4.4 2.8 7.7 7.5 9.5 4.7-1.8 7.5-5.1 7.5-9.5V6L12 3Z" />
              <path d="M12 8v4m0 3h.01" />
            </svg>
          </span>
          <p className="min-w-0 text-[10px] font-semibold uppercase tracking-[.14em] text-[#ddb178] [overflow-wrap:anywhere]">{providerReviewActive ? "Didit review" : evidenceIncomplete ? "Approval sync" : "Didit status"}</p>
        </div>
        <span className="max-w-full rounded-full border border-amber-100/15 bg-amber-100/[.07] px-2.5 py-1 text-[10px] font-semibold text-[#f2d1a8] [overflow-wrap:anywhere]">{decisionConfirmed ? "Decision recorded" : providerReviewActive ? decisionUnavailable ? "Decision unavailable" : "Action needed" : evidenceIncomplete ? "Check needed" : "Check status"}</span>
      </div>

      <div className="@container space-y-2.5 p-3 text-[#decdb9] [overflow-wrap:anywhere]">
        {reason && <p className="rounded-xl border border-white/[.08] bg-black/15 px-3 py-2 text-[11px] leading-4" aria-label="Didit review reason">{reason}</p>}
        {diditIssues.length > 0 && <section aria-label="Didit findings" className="rounded-xl border border-amber-100/10 bg-amber-100/[.035] p-3">
          <p className="text-[9px] font-semibold uppercase tracking-[.12em] text-[#e4c49b]">Didit findings · {diditIssues.length}</p>
          <ul className="mt-2 space-y-2">
            {diditIssues.map((issue, index) => <li key={`${issue.feature}-${issue.risk}-${index}`} className="rounded-lg border border-white/[.06] bg-black/10 px-2.5 py-2">
              <p className="text-[10px] font-medium text-[#f0d3ad]">{issue.feature || "Verification"}{issue.risk ? ` · ${issue.risk}` : ""}</p>
              {issue.summary && <p className="mt-0.5 text-[11px] leading-4 text-[#eadfce]">{issue.summary}</p>}
              {issue.detail && <details className="mt-1">
                <summary className="cursor-pointer text-[10px] text-[#c6b5a1]">View finding details</summary>
                <p className="mt-1 text-[10px] leading-4 text-[#c6b5a1]">{issue.detail}</p>
              </details>}
            </li>)}
          </ul>
        </section>}
        <div className="rounded-xl border border-white/[.08] bg-black/15 px-3 py-2">
          <div className="flex items-center justify-between gap-2"><p className="min-w-0 text-[9px] font-semibold uppercase tracking-[.12em] text-[#bda991]">Didit session ID</p><button type="button" aria-label="Copy Didit session ID" disabled={!sessionId} onClick={() => void copyCaseId()} className="min-h-[44px] shrink-0 rounded-lg border border-white/10 px-2.5 text-[11px] font-medium text-[#edc89f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-40">{caseIdCopied ? "Copied" : "Copy ID"}</button></div>
          <code className="mt-1 block break-all font-mono text-[10px] text-[#f0e2d1]">{sessionId || "Unavailable"}</code>
        </div>
        <p data-testid="didit-review-decision-guidance" role="status" className="text-[10px] text-[#c6b5a1]">{decisionGuidance}</p>
        <div className="grid gap-2 @min-[16rem]:grid-cols-2">
          <button type="button" aria-label="Open Didit verification" disabled={!sessionId || openingLink || checking || decision !== null} onClick={() => void openDiditVerification()} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#d5a474]/30 bg-white/[.025] px-2.5 py-2 text-center font-semibold text-[#edc89f] transition hover:bg-white/[.06] disabled:opacity-50">
            <span>{openingLink ? "Opening…" : "Open case in Didit"}</span>
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3 w-3 shrink-0">
              <path d="M4 12 12 4m-5 0h5v5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" aria-label="Check Didit status" disabled={checking || decision !== null || loadingSteps} className="min-h-11 rounded-xl py-2 bg-gradient-to-br from-[#e4bb8e] to-[#c89b6d] px-3 font-semibold text-[#21170e] shadow-[0_8px_18px_rgba(200,155,109,.14)] transition hover:brightness-105 disabled:opacity-50" onClick={() => void refreshDecision()}>{checking ? "Checking…" : "Check Didit status"}</button>
        </div>
        {blockedCaseLink && <a href={blockedCaseLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.06] px-3 text-xs font-semibold text-amber-100">Open verified Didit link <span aria-hidden="true">&nbsp;↗</span></a>}
        {providerReviewActive && <><label className="block text-[10px] font-medium text-[#e4c49b]" htmlFor={`didit-review-reason-${bookingId}`}>Reason for decision · at least 5 characters</label>
        <textarea
          id={`didit-review-reason-${bookingId}`}
          value={reviewReason}
          maxLength={400}
          rows={2}
          disabled={decisionUnavailable || decision !== null || checking}
          onChange={event => setReviewReason(event.target.value)}
          placeholder="Briefly explain the decision"
          className="min-h-[56px] w-full resize-y rounded-xl border border-white/[.1] bg-black/20 px-3 py-2 text-[11px] leading-4 text-white outline-none placeholder:text-white/35 focus:border-[#e4b77d]/45 disabled:opacity-50"
        />
        <button type="button" disabled={decisionUnavailable || decision !== null || checking || loadingSteps} onClick={() => void loadResubmissionOptions()} className="min-h-11 w-full rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-left font-semibold text-[#edc89f] disabled:opacity-50">{loadingSteps ? "Loading steps…" : "Choose steps to redo"}</button>
        {resubmissionOptions && resubmissionOptions.length > 0 && <fieldset className="min-w-0 space-y-1.5 rounded-xl border border-white/10 bg-black/20 p-2"><legend className="px-1 text-[#e4c49b]">Select steps to redo</legend>{resubmissionOptions.map((option, index) => {
          const key = `${option.feature}:${option.node_id}`;
          return <label key={key} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/[.025] px-2 py-1.5 text-[#f0e2d1] hover:bg-white/[.06] has-[:checked]:border-amber-100/30 has-[:checked]:bg-amber-100/[.07] has-[:disabled]:cursor-default has-[:disabled]:opacity-50 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-amber-100">
            <input type="checkbox" className="size-4 shrink-0 accent-amber-200" checked={selectedSteps.includes(key)} disabled={decisionUnavailable || decision !== null || checking} onChange={event => setSelectedSteps(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}{resubmissionOptions.filter(item => item.label === option.label).length > 1 ? ` · ${index + 1}` : ""}</span>
          </label>;
        })}</fieldset>}
        <div className="grid gap-2 @min-[16rem]:grid-cols-2">
          <button type="button" aria-label="Approve Didit review" disabled={decisionUnavailable || decision !== null || checking || loadingSteps} onClick={() => void submitDecision("approve")} className="min-h-11 rounded-xl border border-emerald-200/20 bg-emerald-200/[.08] px-2 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-200/[.14] disabled:opacity-50">{decision === "approve" ? "Saving…" : "Approve in Didit"}</button>
          <button type="button" aria-label="Request Didit resubmission" disabled={decisionUnavailable || decision !== null || checking || loadingSteps || !resubmissionOptions || !selectedSteps.length} onClick={() => void submitDecision("resubmit")} className="min-h-11 rounded-xl border border-[#e4b77d]/20 bg-[#e4b77d]/[.08] px-2 py-2 text-xs font-semibold leading-4 text-[#f0d3ad] transition hover:bg-[#e4b77d]/[.14] disabled:opacity-50">{decision === "resubmit" ? "Requesting…" : "Ask renter to redo selected steps"}</button>
          <button type="button" aria-label="Decline Didit review" disabled={decisionUnavailable || decision !== null || checking || loadingSteps} onClick={() => void submitDecision("decline")} className="min-h-11 rounded-xl border border-rose-200/20 bg-rose-200/[.06] px-2 py-2 text-xs @min-[16rem]:col-span-2 font-semibold text-rose-100 transition hover:bg-rose-200/[.12] disabled:opacity-50">{decision === "decline" ? "Saving…" : "Decline in Didit"}</button>
        </div></>}
        {refreshMessage && <p role="status" className="rounded-xl border border-white/[.08] bg-black/15 px-3 py-2 text-[10px]">{refreshMessage}</p>}
      </div>
    </section>
  );
}

export function RentalVerificationSummary({ bookingId, token, admin = false }: { bookingId: string; token: string; admin?: boolean }) {
  return <RentalVerificationSummaryForRental key={JSON.stringify([bookingId, token, admin])} bookingId={bookingId} token={token} admin={admin} />;
}

function RentalVerificationSummaryForRental({ bookingId, token, admin }: { bookingId: string; token: string; admin: boolean }) {
  const owner = useQuery(api.rentalOperations.details, admin ? { token, bookingId: bookingId as any } : "skip");
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: renter, failed: renterReadFailed } = useOptionalConvexQuery(api.bookings.verificationProgress, admin ? "skip" : {
    token,
    bookingId: bookingId as any,
    ...(readAttempt ? { readAttempt } : {}),
  });
  const renterReadTimedOut = useChatReadTimeout(!admin && renter === undefined && !renterReadFailed
    ? JSON.stringify([bookingId, token, readAttempt])
    : null);
  const renterReadUnavailable = renterReadFailed || renterReadTimedOut;
  const booking = admin ? owner : renter;
  const canRefreshRenterStatus = !!renter?.verificationSyncAvailable &&
    !renter.noHandoverClosurePending && !renter.cancellationPending && !renter.returnPending &&
    !renter.lateVerificationApprovalBlocked && !renter.verificationWaitingForBookingId;
  const verifiedResultNeedsRead = !!booking && booking.diditProviderPendingRevision == null && booking.idVerifyStatus === "verified" &&
    booking.idVerificationSource !== "reused_didit" && !hasBookingDiditApproval(booking) &&
    (admin ? !!owner?.diditSessionId : !!renter?.verificationSyncAvailable);
  const dateCorrectionRequired = booking?.status === "pending_verification" && booking.verificationConfirmationIssue === "rental_window_expired";
  const confirmationRecoveryPending = !!booking && !dateCorrectionRequired && booking.status === "pending_verification" && hasBookingDiditApproval(booking);
  const verificationRefresh = useVerificationRefresh(
    bookingId, token, undefined, admin,
    (admin || canRefreshRenterStatus) && !!booking && verificationBookingOpen(booking.status) &&
      (booking.idVerifyStatus !== "verified" || verifiedResultNeedsRead || confirmationRecoveryPending),
    confirmationRecoveryPending ? "booking_confirmation" : booking?.verificationWindowClosed ? "closed_window" : null,
  );
  const renterSummary = useRef<HTMLElement>(null);
  const setRenterRefreshButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) renterSummary.current?.focus({ preventScroll: true });
    };
  }, []);
  const refresh = useAction(api.didit.refreshProgress);
  const allowLateVerification = useMutation(api.bookings.adminAllowLateVerification);
  const requestRestart = useMutation(api.bookings.adminRequestDiditRestart);
  const resetStaleState = useMutation(api.bookings.adminResetStaleDiditState);
  const [resettingStale, setResettingStale] = useState(false);
  const [resetStaleMessage, setResetStaleMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const [allowingLate, setAllowingLate] = useState(false);
  const lateOverrideInFlight = useRef(false);
  const [checkMessage, setCheckMessage] = useState("");
  const [lateMessage, setLateMessage] = useState("");
  const [lateOverrideReason, setLateOverrideReason] = useState("");
  const [restartReason, setRestartReason] = useState("");
  const [restartPending, setRestartPending] = useState(false);
  const [restartMessage, setRestartMessage] = useState("");
  const restartSessionId = admin && owner?.verificationProvider === "didit" && canRequestFreshDiditSession(owner) &&
    !owner.verificationWindowClosed && verificationCanStart(owner) && !owner.diditCreationUnknown && !owner.diditSessionClaim &&
    !owner.diditReviewClaim && !owner.diditRecoveredUnusedSessionId ? owner.diditSessionId : undefined;
  async function restartVerification() {
    if (restartPending || !restartSessionId || restartReason.trim().length < 5) return;
    setRestartPending(true);
    setRestartMessage("");
    try {
      const result = await withVerificationDeadline(requestRestart({
        token, bookingId: bookingId as any, reason: restartReason.trim(), expectedSessionId: restartSessionId,
        expectedEventId: owner?.diditEventId ?? null, expectedEventAt: owner?.diditEventAt ?? null,
      }));
      setRestartMessage(result.alreadyRequested ? "Already requested · the renter can open verification." : "Requested · posted in chat and queued for email.");
    } catch {
      setRestartMessage("Couldn’t confirm the restart request. Check the current Didit status before retrying.");
    } finally {
      setRestartPending(false);
    }
  }
  async function checkNow() {
    if (checking) return;
    setChecking(true); setCheckMessage("");
    try {
      const result = await withVerificationDeadline(refresh({bookingId:bookingId as any,accountToken:token,admin:true}));
      if (result.status === "decision_uncertain" && owner && diditRenterRetryPending(owner)) {
        setCheckMessage("The renter’s retry is still unconfirmed. Keep using this Didit case.");
        return;
      }
      setCheckMessage(result.status === "confirmation_retry_queued" ? "Didit is approved · paid booking confirmation and live stock are being retried." : result.status === "throttled" ? "A check was recently requested. Try again shortly." : result.status === "late_approved" ? "Didit approved after the cutoff. This rental remains pending unless an admin allows this rental specifically." : result.status === "late" ? "Didit has no approval recorded before the verification deadline. This rental remains pending." : result.status === "updated" || result.status === "unchanged" ? "Didit checked · the latest available stages are shown." : "Didit could not be checked for this rental.");
    } catch { setCheckMessage("Could not check Didit. The last confirmed stages are shown; try again."); }
    finally { setChecking(false); }
  }
  async function allowLate() {
    if (lateOverrideInFlight.current) return;
    if (lateOverrideReason.trim().length < 5) {
      setLateMessage("Add a short reason first.");
      return;
    }
    lateOverrideInFlight.current = true;
    setAllowingLate(true);
    setLateMessage("");
    try {
      const result = await withVerificationDeadline(allowLateVerification({
        token, bookingId: bookingId as any, reason: lateOverrideReason.trim(),
      }));
      if (!result.allowed) throw Error("Unconfirmed override");
      setLateMessage(result.alreadyAllowed ? "Already allowed for this rental · Didit sync queued." : "Allowed for this rental only · Didit sync queued.");
    } catch {
      setLateMessage("Couldn’t confirm whether verification was allowed. Check this rental’s current status before trying again.");
    } finally {
      lateOverrideInFlight.current = false;
      setAllowingLate(false);
    }
  }

  if (!admin && (renterReadUnavailable || (readAttempt > 0 && renter === undefined))) {
    return <aside data-testid="verification-summary-read-error" className="renter-chat-glass mx-3 my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
      <p role="status">{renterReadUnavailable ? "Couldn’t load your verification status." : "Checking your verification status…"}</p>
      <button type="button" aria-disabled={!renterReadUnavailable} onClick={() => {
        if (renterReadUnavailable) setReadAttempt(attempt => attempt + 1);
      }} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">
        {renterReadUnavailable ? "Retry verification status" : "Checking…"}
      </button>
    </aside>;
  }
  if (!booking || !verificationBookingOpen(booking.status)) return null;

  const lateApprovalBlocked = admin
    ? owner?.verificationLateBlockedProviderStatus === "Approved" && !!owner?.verificationLateBlockedAt
    : !!renter?.lateVerificationApprovalBlocked;
  const retryPending = admin ? !!owner && diditRenterRetryPending(owner) : renter?.verificationRetryPending === true;
  const paymentUnconfirmed = !admin && booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking);
  const confirmationNeedsReview = !admin && booking.status === "pending_verification" && !paymentUnconfirmed &&
    !!(renter?.verificationConfirmationIssue || renter?.stockReviewPending);
  const savedCardNeedsCheck = !admin && hasBookingDiditApproval(booking) && !paymentUnconfirmed &&
    isSavedCardRental(booking) && booking.savedCardStatus !== "saved" &&
    !renter?.noHandoverClosurePending && !renter?.cancellationPending && !renter?.returnPending;
  const closedReviewCanCheck = !!renter?.verificationSyncAvailable && booking.verificationWindowClosed &&
    (booking.idVerifyStatus === "manual_review" || retryPending) && !paymentUnconfirmed && !lateApprovalBlocked &&
    !renter.noHandoverClosurePending && !renter.cancellationPending && !renter.returnPending;
  const showRenterStatusLink = !booking.verificationWindowClosed || confirmationNeedsReview || closedReviewCanCheck || savedCardNeedsCheck;
  const statusOnly = paymentUnconfirmed || confirmationNeedsReview || closedReviewCanCheck || savedCardNeedsCheck;
  const linkedVerificationBookingId = !admin && !paymentUnconfirmed && booking.status === "pending_verification" &&
    !booking.verificationWindowClosed && booking.idVerifyStatus !== "verified"
    ? renter?.verificationWaitingForBookingId : null;
  const renterLinkLabel = paymentUnconfirmed ? "View rental payment status"
    : confirmationNeedsReview ? "View booking confirmation status"
    : savedCardNeedsCheck ? "Check the saved card for this rental"
    : closedReviewCanCheck ? "View verification status"
    : linkedVerificationBookingId ? "Open verification on the other rental" : "Open rental verification";
  const openSavedCard = savedCardNeedsCheck && !confirmationNeedsReview;
  const renterDestination = `/account/verification/${encodeURIComponent(statusOnly ? bookingId : linkedVerificationBookingId ?? bookingId)}${openSavedCard ? "#saved-card-setup" : ""}`;
  const showDiditStatusCard = admin && owner?.verificationProvider === "didit" && owner.idVerifyStatus === "manual_review" && !lateApprovalBlocked && !verificationNoticeBlocked(owner);
  const needsDiditReview = showDiditStatusCard && isActionableDiditReview(owner);
  const diditStatus = owner?.diditProviderStatus ?? "";
  const reuseNeedsReview = admin && owner?.verificationReuseNeedsReview === true;
  const verificationStage = reuseNeedsReview ? "Verification source needs checking" : retryPending ? "Verification retry being checked"
    : !admin ? paymentUnconfirmed ? "Payment needs checking" : rentalStageLabel(booking)
    : owner?.diditCreationUnknown ? "Reconcile Didit session"
    : owner?.idVerifyStatus === "manual_review" && diditStatus === "Approved" ? "Sync Didit approval"
    : owner?.idVerifyStatus === "manual_review" && diditStatus === "Declined" ? "Check Didit decline"
    : owner && canRequestFreshDiditSession(owner) ? "Verification link ended"
    : owner?.idVerifyStatus === "manual_review" && diditStatus !== "In Review" ? "Check Didit status"
    : rentalStageLabel(booking);
  const checksForDisplay = admin && owner?.verificationProvider === "didit" && diditStatus === "Approved"
    ? { identity: "approved", selfie: "approved", address: "approved" }
    : booking.verificationChecks;
  const diditManualApprovalAt = admin && owner && owner.idVerifyStatus === "verified" &&
    owner.diditManualApprovalSessionId === owner.diditSessionId ? owner.diditManualApprovalAt : undefined;
  const paidCheckoutRecorded = typeof owner?.checkoutPaidAt === "number" && Number.isSafeInteger(owner.checkoutPaidAt) && owner.checkoutPaidAt > 0;
  const lateOverrideAvailable = admin && !!owner?.verificationWindowClosed && paidCheckoutRecorded && owner?.status === "pending_verification" && owner.verificationProvider === "didit" && (!!owner.diditSessionId || !!owner.diditCreationUnknown && !!owner.diditCreationAttemptId) && !owner.verificationLateOverrideAt && !owner.cancellationDecision && !owner.returnDecision;
  const lateOverrideActive = admin && owner?.status === "pending_verification" && owner.verificationProvider === "didit" && typeof owner.verificationLateOverrideAt === "number" && Number.isSafeInteger(owner.verificationLateOverrideAt) && owner.verificationLateOverrideAt > 0;
  const decisionBlockedMessage = lateOverrideAvailable
    ? "Window closed · use the one-rental override above to decide."
    : "Window closed · decisions are unavailable for this rental.";

  const progress = (
    <section aria-label="Rental verification progress" className="mt-4 rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,#292a2c,#17181b_48%,#1c1b1b)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_18px_48px_rgba(0,0,0,.22)] sm:p-6">
      {!admin && <div className="mb-3 text-center"><ChatAperture /><h3 className="mt-1 text-xl font-semibold tracking-tight text-white">Your verification</h3></div>}
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[.14em] text-accent-200">{verificationStage}</p>
      {typeof diditManualApprovalAt === "number" && <p role="status" className="mb-3 rounded-xl border border-emerald-200/20 bg-emerald-200/[.06] px-3 py-2 text-xs text-emerald-100">Didit manual approval override recorded · {new Date(diditManualApprovalAt).toLocaleString("en-GB", { timeZone: "Europe/London" })} London</p>}
      {lateOverrideActive && <div data-testid="late-verification-override-active" role="status" className="mb-3 rounded-2xl border border-emerald-200/20 bg-emerald-200/[.06] px-3 py-2.5 text-xs text-emerald-50/90">
        <p className="font-semibold">Verification reopened for this rental</p>
        <p className="mt-1 text-white/65">Didit must still pass. This does not approve the booking or change payment, stock, or other rentals.</p>
        {admin && owner?.verificationLateOverrideReason && <p className="mt-1 text-white/65">Reason: {owner.verificationLateOverrideReason}</p>}
        {lateMessage && <p className="mt-2 text-white/70">{lateMessage}</p>}
      </div>}
      {booking.verificationWindowClosed && <div role="status" className="mt-3 rounded-2xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs text-amber-50/90">
        <p className="font-semibold">{lateApprovalBlocked ? "Didit approved after the cutoff" : "Verification window passed"}</p>
        <p className="mt-1 text-white/65">{lateApprovalBlocked ? "This rental remains unconfirmed. An admin can allow this rental only, then the site will sync Didit automatically." : "New checks are closed. We’ll still sync an on-time result from this rental’s existing Didit session."}</p>
        {lateOverrideAvailable && <div className="mt-2 grid gap-2">
          <label className="text-[10px] font-medium text-amber-50/75" htmlFor={`late-verification-reason-${bookingId}`}>Why allow this late check?</label>
          <textarea id={`late-verification-reason-${bookingId}`} data-testid="late-verification-reason" value={lateOverrideReason} maxLength={400} rows={2} disabled={allowingLate} onChange={event => setLateOverrideReason(event.target.value)} placeholder="Short internal reason · required" className="min-h-14 w-full resize-y rounded-xl border border-amber-100/15 bg-black/20 px-3 py-2 text-[11px] leading-4 text-white outline-none placeholder:text-white/35 focus:border-amber-100/35 disabled:opacity-50" />
          <button type="button" data-testid="allow-late-verification" disabled={allowingLate || lateOverrideReason.trim().length < 5} onClick={() => void allowLate()} className="justify-self-start rounded-full border border-amber-100/30 px-3 py-1.5 font-medium text-amber-50 hover:bg-amber-100/10 disabled:opacity-50">{allowingLate ? "Reopening…" : "Allow verification for this rental"}</button>
        </div>}
      </div>}
      {lateMessage && !lateOverrideActive && <p role="status" className="mt-2 text-xs text-white/70">{lateMessage}</p>}
      {reuseNeedsReview ? <p data-testid="verification-reuse-needs-review" role="status" className="rounded-xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs leading-relaxed text-amber-50/90">The earlier verification could not be confirmed right now. Check the original Didit case, approval date and retained documents before relying on it. This may need a fresh verification; no status has been changed.</p> : <>
        <VerificationBar booking={booking} compact={admin} />
        <VerificationChecks checks={checksForDisplay} verificationStatus={booking.idVerifyStatus} />
      </>}
      {dateCorrectionRequired && <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs leading-relaxed text-amber-50/90">{admin ? "Didit passed. Update the rental dates in rental actions to resume confirmation." : "Didit passed, but your pickup time has passed. Message the team to arrange new dates. We’ll confirm any price change before you pay more."}</p>}
      {retryPending && <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs leading-relaxed text-amber-50/90">{admin ? "Didit hasn’t confirmed the renter’s retry. Check the existing case before requesting another upload." : DIDIT_RETRY_STATUS_PENDING}</p>}
      {admin && !showDiditStatusCard && !restartSessionId && owner?.verificationProvider === "didit" && diditAdminRecoveryGuidance(owner) && <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs leading-relaxed text-amber-50/90">{diditAdminRecoveryGuidance(owner)}</p>}
      {!admin && lateApprovalBlocked && <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[.06] px-3 py-2.5 text-xs leading-relaxed text-amber-50/90">Didit approved your documents after this rental’s verification cutoff. This rental was not confirmed; the team can check whether it can still proceed. This does not affect future rentals.</p>}
      {showDiditStatusCard && <DiditReviewCard key={JSON.stringify([bookingId, owner.diditSessionId, owner.diditEventId, owner.diditEventAt])} bookingId={bookingId} token={token} reason={owner.verificationNote} sessionId={owner.diditSessionId}
        reviewEvent={{ id: owner.diditEventId ?? null, at: owner.diditEventAt ?? null }} providerStatus={owner.diditProviderStatus} creationUnknown={owner.diditCreationUnknown} decisionBlocked={!!booking.verificationWindowClosed} decisionBlockedMessage={decisionBlockedMessage} />}
      {admin && owner?.verificationProvider === "didit" && <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" data-testid="didit-reset-stale-state" disabled={resettingStale} onClick={async () => {
          if (resettingStale) return;
          setResettingStale(true);
          setResetStaleMessage("");
          try {
            const res = await withVerificationDeadline(resetStaleState({ token, bookingId: bookingId as any, reason: "Admin cleared stale Didit recovery state." }));
            setResetStaleMessage(res.reset ? "Cleared stale Didit state." : "No stale Didit state found.");
          } catch {
            setResetStaleMessage("Could not clear stale Didit state.");
          } finally {
            setResettingStale(false);
          }
        }} className="min-h-11 rounded-xl border border-white/20 px-3 text-xs text-white/80 hover:border-white/40 hover:text-white disabled:opacity-50">
          {resettingStale ? "Resetting stale state…" : "Reset stale state"}
        </button>
        {resetStaleMessage && <span role="status" className="text-xs text-white/65">{resetStaleMessage}</span>}
      </div>}
      {restartSessionId && <details className="mt-3 rounded-xl border border-white/10 bg-white/[.03] p-3"><summary className="cursor-pointer text-xs font-semibold text-amber-100">Request a fresh verification</summary><p className="mt-2 text-xs text-white/65">Send a restart link to the renter’s chat.</p><label className="mt-2 block text-xs text-white/80">Reason<textarea value={restartReason} onChange={event=>setRestartReason(event.target.value)} maxLength={400} className="mt-1 block w-full rounded-lg border border-white/15 bg-black/25 p-2 text-sm text-white" /></label><button type="button" disabled={restartPending || restartReason.trim().length<5} onClick={()=>void restartVerification()} className="mt-2 min-h-11 rounded-lg border border-amber-200/25 px-3 text-xs font-semibold text-amber-100 disabled:opacity-50">{restartPending?"Requesting…":"Ask renter to restart"}</button>{restartMessage && <p role="status" className="mt-2 text-xs text-white/70">{restartMessage}</p>}</details>}
      {booking.verificationUpdatedAt && <p className="mt-2 text-[10px] text-white/40">Result last changed {new Date(booking.verificationUpdatedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })} · London</p>}
      {admin && !showDiditStatusCard && owner?.verificationProvider === "didit" && owner.diditSessionId && (owner.idVerifyStatus !== "verified" || confirmationRecoveryPending) && <div className="mt-2 flex flex-wrap items-center gap-2"><button type="button" disabled={checking} onClick={() => void checkNow()} className="rounded-full border border-white/20 px-3 py-2 text-xs text-white hover:bg-white/10 disabled:opacity-50">{checking ? "Checking…" : confirmationRecoveryPending ? "Retry booking confirmation" : "Check Didit verification"}</button><span className="text-[10px] text-white/50">{confirmationRecoveryPending ? "Didit passed · retries payment confirmation and live stock." : owner.verificationWindowClosed ? "Checks this session only; it cannot reopen verification." : "Checks automatically while the case is open."}</span></div>}
      {checkMessage && <p role="status" className="mt-2 text-xs text-white/70">{checkMessage}</p>}
      {admin && verificationRefresh?.error && <p role="status" className="mt-2 text-xs text-amber-200">Refresh retrying · last confirmed result shown.</p>}
      {!admin && canRefreshRenterStatus && (verificationRefresh?.error || verificationRefresh?.offline || verificationRefresh?.checking) &&
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="status" className="text-xs text-amber-100/85">{verificationRefresh.offline ? "You’re offline. We’ll check when you reconnect." : verificationRefresh.checking ? "Checking verification status…" : "Couldn’t refresh verification. Your saved progress is shown."}</p>
          {!verificationRefresh.offline && <button type="button" ref={setRenterRefreshButton} aria-disabled={verificationRefresh.checking} onClick={() => {
            if (!verificationRefresh.checking) verificationRefresh.retry();
          }} className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">Check status again</button>}
        </div>}
    </section>
  );
  if (admin) return progress;
  return (
    <div className="relative mx-3 mt-3">
    <details data-testid="renter-verification-summary" className="group rounded-2xl border border-[#e5c69f]/20 bg-gradient-to-br from-white/[.07] to-white/[.025] shadow-[inset_0_1px_rgba(255,255,255,.06)]">
      <summary ref={renterSummary} className={`flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-2xl py-2 pl-3 ${showRenterStatusLink ? "pr-[88px]" : "pr-3"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 [&::-webkit-details-marker]:hidden`}>
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#e5c69f]/20 bg-[#e5c69f]/[.07] text-[#e7c59c]"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 2.5 20 6v5.5c0 4.4-2.8 7.8-8 10-5.2-2.2-8-5.6-8-10V6l8-3.5Z"/><path d="m8.5 12 2.3 2.3 4.7-4.8" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
        <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-white/90">Verification</span><span className="block break-words text-[11px] text-white/60">{paymentUnconfirmed || confirmationNeedsReview ? verificationStage : openSavedCard ? "Saved card needs checking" : booking.verificationWindowClosed ? "Verification window passed" : linkedVerificationBookingId ? "In progress on another rental" : booking.laterPickupStatus === "needs_verification" ? "Verify before later pickup" : booking.laterPickupStatus === "unknown" ? "Handover verification needs checking" : verificationStage}</span></span>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4 shrink-0 text-[#e7c59c] transition-transform group-open:rotate-180"><path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </summary>
      <div className="px-3 pb-3">{progress}</div>
    </details>
    {showRenterStatusLink && <Link data-testid="renter-verification-direct-link" href={renterDestination} aria-label={renterLinkLabel} className="absolute right-2 top-1.5 inline-flex min-h-11 items-center justify-center rounded-xl border border-[#f1d0a5]/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-3 text-xs font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{statusOnly ? "Status" : "Open"} ↗</Link>}
    </div>
  );
}

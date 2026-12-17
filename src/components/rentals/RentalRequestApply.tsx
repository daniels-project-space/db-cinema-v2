"use client";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RentalRequestHistory.module.css";
import { cancellationTimingBasis, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { renterFacingError } from "@/lib/renterFacingError";
import { requestDate } from "@/lib/rentalPresentation";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";

type RentalRequestApplyProps = {
  token: string; bookingId: string; id: string; requestId?: string; kind: "dates" | "cancel" | "handover"; decisionNote?: string; disabled?: boolean;
  requestedStart?: number; requestedEnd?: number; requestedSnapshot?: string;
  requestedHandover?: { lineIndexes: number[]; kind: "pickup" | "return"; time: string };
  handoverItems?: { title: string; qty: number }[];
  cancellationKindAtRequest?: "full_refund" | "store_credit" | "no_refund";
  cancellationTermsVersion?: string;
  cancellationChoice?: "refund" | "credit";
  onOutcome?: (notice: string, pending?: boolean) => void;
};

export function RentalRequestApply(props: RentalRequestApplyProps) {
  return <ApplyForRequest key={JSON.stringify([props.token, props.bookingId, props.id, props.kind])} {...props} />;
}

function ApplyForRequest({ token, bookingId, id, requestId, kind, decisionNote, requestedStart, requestedEnd, requestedSnapshot, requestedHandover, handoverItems, cancellationKindAtRequest, cancellationTermsVersion, cancellationChoice, disabled = false, onOutcome }: RentalRequestApplyProps) {
  const [open, setOpen] = useState(false);
  const requestedStartText = requestDate(requestedStart)?.toISOString().slice(0, 10) ?? "";
  const requestedEndText = requestDate(requestedEnd)?.toISOString().slice(0, 10) ?? "";
  const [start, setStart] = useState(requestedStartText);
  const [end, setEnd] = useState("");
  const [keepPrice, setKeepPrice] = useState(false);
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState((decisionNote ?? "Apply the agreed customer request.").slice(0, 400));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const latestAttempt = useRef(0);
  const active = useRef(true);
  const retryOperation = useRef<(() => Promise<{ pending?: string }>) | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [reviewedSnapshot, setReviewedSnapshot] = useState<string | null>(null);
  useEffect(() => { if (!open || kind !== "cancel") return; const timer = setInterval(() => setRefreshKey(k => k + 1), 60000); return () => clearInterval(timer); }, [open, kind]);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const { data: details, failed: detailsFailed } = useOptionalConvexQuery(api.rentalOperations.details, open ? { token, bookingId: bookingId as any, refreshKey } : "skip");
  const detailsTimedOut = useChatReadTimeout(open && details === undefined && !detailsFailed ? String(refreshKey) : null);
  useEffect(() => { if (open && kind === "dates" && requestedStart === undefined && details?.controlsSnapshot && reviewedSnapshot === null) setReviewedSnapshot(details.controlsSnapshot); }, [open, kind, requestedStart, details?.controlsSnapshot, reviewedSnapshot]);
  const decisionKind = cancellationKindAtRequest ?? details?.cancellationKind;
  const decisionVersion = cancellationTermsVersion ?? details?.cancellationTermsVersion;
  const timingBasis = cancellationTimingBasis(decisionKind ?? undefined, decisionVersion);
  const cancellationExplanation = !details?.cancellationKind
    ? "Cancellation options are unavailable. Check the saved terms and pickup details before proceeding."
    : timingBasis
    ? `At the renter’s request time: ${timingBasis}. ${decisionKind === "no_refund" ? "No rental refund or account credit." : decisionKind === "store_credit" ? "Account credit only." : "The renter could choose a full refund or 100% account credit."} Refundable security is settled separately.`
    : decisionKind === "no_refund"
      ? "No rental refund or account credit applies. Refundable security is settled separately."
      : decisionKind === "full_refund"
      ? "Cancel under the accepted terms: remaining refundable card payment returns to its original payment method and used credit is restored."
      : "Cancel under the accepted terms: remaining rental value becomes account credit. Refundable security is settled separately.";
  useEffect(() => { if (!retryOperation.current) setConsent(false); }, [details?.cancellationKind]);
  const reschedule = useMutation(api.rentalOperations.reschedule);
  const changeHandoverTimes = useMutation(api.rentalOperations.changeHandoverTimes);
  const cancel = useAction(api.checkout.cancelByAdmin);
  async function submit() {
    if (inFlight.current || (!details && !retryOperation.current) || disabled) return;
    inFlight.current = true; setBusy(true); setError("");
    const attempt = ++latestAttempt.current;
    function showOutcome({ pending }: { pending?: string }) {
      if (!active.current || latestAttempt.current !== attempt) return;
      retryOperation.current = null;
      setUnconfirmed(false);
      setError("");
      const message = pending ?? (kind === "cancel" ? "Cancellation processed. Check the settlement details for any refund or credit." : kind === "dates" ? "Rental dates updated." : "Handover time updated on the website. Check Rental Manager sync.");
      if (onOutcome) onOutcome(message, (kind === "dates" || kind === "handover") && !!pending); else setNotice(message);
      setConsent(false);
      setOpen(false);
    }
    try {
      if (!retryOperation.current && kind === "dates") {
        if (!start) throw Error("Choose the agreed collection date.");
        const startMs = Date.parse(start + "T00:00:00Z");
        if (requestedStart !== undefined && (startMs !== requestedStart || requestedEnd === undefined || !requestedSnapshot)) throw Error("This renter date request is incomplete or no longer matches its saved proposal.");
        const expectedSnapshot = requestedStart !== undefined ? requestedSnapshot : reviewedSnapshot;
        if (!expectedSnapshot) throw Error("Review the current rental before changing its dates.");
        retryOperation.current = async () => {
          const result = await reschedule({ token, bookingId: bookingId as any, changeRequestId: id as any, start: startMs, end: requestedStart === undefined && end ? Date.parse(end + "T00:00:00Z") : undefined, keepAgreedPrice: requestedStart === undefined ? keepPrice : undefined, reason, expectedSnapshot });
          if (result?.status === "pending") return { pending: "Waiting for Rental Manager to confirm stock for the proposed dates." };
          if (result?.status === "needs_review") return { pending: "Check the saved date change before continuing." };
          if (result?.status !== "applied") throw Error("The date change could not be confirmed.");
          return {};
        };
      } else if (!retryOperation.current && kind === "cancel") {
        if (!consent) throw Error("Confirm cancellation under the rental's agreed terms.");
        if (!details?.cancellationKind) throw Error("Check the saved terms and pickup details before processing cancellation.");
        const acceptedKind = cancellationKindAtRequest ?? details.cancellationKind;
        const acceptedVersion = cancellationTermsVersion ?? details.cancellationTermsVersion;
        const choicePolicy = isNoRefundWithin48HoursCancellationVersion(acceptedVersion);
        if (choicePolicy && acceptedKind === "full_refund" && !cancellationChoice) throw Error("Ask the renter to submit a new request with their refund or credit choice.");
        retryOperation.current = async () => {
          const pending = { pending: "Cancellation is processing. Check its settlement status before taking another action." };
          try {
            const receipt = await cancel({ token, bookingId: bookingId as any, changeRequestId: id as any, reason, expectedCancellationKind: acceptedKind, ...(choicePolicy && acceptedKind === "full_refund" && cancellationChoice ? { customerChoice: cancellationChoice } : {}) });
            if (!receipt || !Number.isFinite(receipt.refundAmount) || !Number.isFinite(receipt.creditAmount) || !receipt.mode) throw Error("Cancellation could not be confirmed.");
            return receipt.mode === "waiting" ? pending : {};
          } catch (failure) {
            const code = (failure as { data?: { code?: string } } | null)?.data?.code;
            if (code === "CANCELLATION_PENDING") return pending;
            if (code === "CANCELLATION_REVIEW") return { pending: "Cancellation settlement needs review. Open its payment status before taking another action." };
            throw failure;
          }
        };
      } else if (!retryOperation.current) {
        if (!requestedHandover || !requestedSnapshot) throw Error("This approved time request is incomplete. Ask the renter to send it again.");
        if (!requestId) throw Error("This approved time request is missing its execution reference. Refresh the rental and retry.");
        retryOperation.current = async () => {
          const receipt = await changeHandoverTimes({ token, bookingId: bookingId as any, requestId, changeRequestId: id as any, lineIndexes: requestedHandover.lineIndexes, kind: requestedHandover.kind, time: requestedHandover.time, expectedSnapshot: requestedSnapshot, reason });
          if (receipt?.ok !== true) throw Error("The handover time change could not be confirmed.");
          if ("pending" in receipt && receipt.pending) return { pending: receipt.detail };
          return {};
        };
      }
      const request = retryOperation.current();
      try {
        showOutcome(await withActionDeadline(request, "Approved rental request timed out"));
      } catch (failure) {
        void request.then(result => { if (!result.pending) showOutcome(result); }, () => {});
        throw failure;
      }
    } catch (failure) {
      if (!active.current) return;
      const uncertain = failure instanceof Error && /timed out|failed to fetch|network|could not be confirmed/i.test(failure.message);
      if (!uncertain) retryOperation.current = null;
      setUnconfirmed(!!retryOperation.current);
      setError(retryOperation.current ? "Couldn’t confirm the update. Check the rental, or retry the same update." : `${renterFacingError(failure, "The update could not be confirmed.")} Check the rental’s current status before trying again.`);
      setRefreshKey(k => k + 1);
      if (kind === "cancel" && !retryOperation.current) setConsent(false);
    }
    finally { inFlight.current = false; if (active.current) setBusy(false); }
  }
  const hasSavedProposal = kind === "dates"
    ? requestedStart === undefined ? !!reviewedSnapshot : !!(requestedStartText && requestedEndText && requestedSnapshot)
    : kind === "handover"
      ? !!(requestId && requestedHandover && requestedSnapshot)
      : !!details?.cancellationKind && (!isNoRefundWithin48HoursCancellationVersion(decisionVersion) || decisionKind !== "full_refund" || !!cancellationChoice);
  const canSubmit = !busy && !disabled && (unconfirmed || !!details && hasSavedProposal);
  if (!open) return <><div className={styles.actions}><button type="button" data-testid={`approved-${kind === "dates" ? "date" : kind}-apply`} disabled={disabled || busy} onClick={() => { setReviewedSnapshot(null); setOpen(true); setError(""); setNotice(""); }}>{kind === "dates" ? "Review requested rental dates" : kind === "handover" ? requestedHandover?.kind === "pickup" ? "Review requested pickup time" : requestedHandover?.kind === "return" ? "Review requested return time" : "Review requested pickup or return time" : "Review and process cancellation"}</button></div>{notice && <p role="status" className={styles.notice}>{notice}</p>}</>;
  return <form aria-label={kind === "dates" ? "Apply approved date request" : kind === "handover" ? "Apply approved pickup or return time" : "Apply approved cancellation request"} onSubmit={e => { e.preventDefault(); void submit(); }}>
    {!details ? <div>
      <p role="status">{detailsFailed || detailsTimedOut ? "Couldn’t load the current rental details." : details === null ? "Rental details are unavailable." : "Loading rental details…"}</p>
      {(detailsFailed || detailsTimedOut || details === null) && <div className={styles.actions}><button type="button" onClick={() => setRefreshKey(value => value + 1)}>Retry rental details</button></div>}
    </div> : <>
      {kind === "dates" ? <>
        {requestedStart !== undefined ? <p className={styles.explanation}>Renter’s requested dates · {requestedStartText || "collection date unavailable"} → {requestedEndText || "return date unavailable"}. All items move together; original duration, times, and agreed price stay the same.</p> : <>
          <label>Agreed collection date<input required type="date" value={start} disabled={busy || unconfirmed} onChange={e => setStart(e.target.value)} /></label>
          <label>Agreed return date · optional<input type="date" min={start || undefined} value={end} disabled={busy || unconfirmed} onChange={e => setEnd(e.target.value)} /></label>
          <p className={styles.explanation}>Leave the return date blank to keep the duration. Existing collection and return times are retained. Stock is checked before the dates change.</p>
          {end && <label className={styles.check}><input required type="checkbox" disabled={busy || unconfirmed} checked={keepPrice} onChange={e => setKeepPrice(e.target.checked)} />Keep the agreed charge. Any additional days are complimentary; any refund is handled separately.</label>}
        </>}
      </> : kind === "handover" ? <>
        {!requestedHandover || !requestedSnapshot ? <p role="alert" className={styles.error}>This time request is incomplete. Ask the renter to send it again.</p> : <>
          <p className={styles.explanation}>Apply the approved {requestedHandover.kind} time · {requestedHandover.time} London time · {handoverItems?.map(item => `${item.qty}× ${item.title}`).join(", ") ?? `${requestedHandover.lineIndexes.length} listings`}. Availability and the live calendar will be checked again.</p>
        </>}
      </> : <>
        <p className={styles.explanation}>{cancellationExplanation} The decision follows the terms and timing saved with the renter’s request.</p>
        {decisionVersion && <a className="inline-flex min-h-11 items-center text-xs text-amber-100 underline underline-offset-2" href={`/legal/cancellation?version=${encodeURIComponent(decisionVersion)}`} target="_blank" rel="noopener noreferrer">Read the saved cancellation terms</a>}
        {isNoRefundWithin48HoursCancellationVersion(cancellationTermsVersion ?? details.cancellationTermsVersion) && (cancellationKindAtRequest ?? details.cancellationKind) === "full_refund" && <p className={styles.reply}>{cancellationChoice === "credit" ? "Renter selected 100% account credit · 365 days." : cancellationChoice === "refund" ? "Renter selected refund to the original payment method; used account credit is restored." : "No renter settlement choice was recorded. Ask them to submit a new request before processing."}</p>}
        <label className={styles.check}><input required type="checkbox" disabled={busy || unconfirmed} checked={consent} onChange={e => setConsent(e.target.checked)} />Process this agreed cancellation under the rental terms.</label>
      </>}
      <label>{kind === "cancel" ? "Reason for cancellation · recorded with the decision" : "Reason for the update · sent to the renter in chat"}<textarea required minLength={5} maxLength={400} disabled={busy} readOnly={unconfirmed} value={reason} onChange={e => setReason(e.target.value)} /></label>
    </>}
    <div className={styles.actions}><button disabled={!canSubmit}>{busy ? "Processing…" : unconfirmed ? "Check update again" : kind === "dates" ? "Update rental dates" : kind === "handover" ? requestedHandover?.kind === "pickup" ? "Update pickup time" : "Update return time" : "Cancel rental under agreed terms"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>Back to request</button></div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>;
}

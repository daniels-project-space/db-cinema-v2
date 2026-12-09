"use client";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RentalRequestHistory.module.css";
import { RentalRequestApply } from "./RentalRequestApply";
import { cancellationTimingBasis, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { renterFacingError } from "@/lib/renterFacingError";
import { rentalTitle, requestDate } from "@/lib/rentalPresentation";

const labels = { dates: "Date change", items: "Kit change", extension: "Extension", cancel: "Cancellation", handover: "Pickup / return time", refund: "Refund request", delivery: "Delivery request" };

type ItemChangeQuoteRequest = { requestId: string; lineIndexes: number[]; requestedAlternative?: { id: string; title: string } };
export function RentalRequestHistory(props: { token: string; bookingId: string; admin?: boolean; dateChangePending?: boolean; onPrepareItemChange?: (request: ItemChangeQuoteRequest) => void }) {
  // Remount drafts and pending response state whenever the private rental scope changes.
  return <RequestHistory key={JSON.stringify([props.token, props.bookingId, !!props.admin])} {...props} />;
}

function RequestHistory({ token, bookingId, admin = false, dateChangePending = false, onPrepareItemChange }: { token: string; bookingId: string; admin?: boolean; dateChangePending?: boolean; onPrepareItemChange?: (request: ItemChangeQuoteRequest) => void }) {
  const { results: requests, status, loadMore } = usePaginatedQuery(api.rentalRequests.list, { token, bookingId: bookingId as any, admin }, { initialNumItems: 30 });
  const review = useMutation(api.rentalRequests.review);
  const approveAndApply = useAction(api.rentalRequests.approveAndApply);
  const [selected, setSelected] = useState<string | null>(null);
  const [decision, setDecision] = useState<"approved" | "declined">("approved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<{ message: string; datePending?: boolean } | null>(null);
  const setNotice = (message: string, datePending = false) => setOutcome(message ? { message, datePending } : null);
  const notice = outcome?.datePending && dateChangePending ? null : outcome?.message;
  useEffect(() => {
    if (dateChangePending && outcome?.datePending) setOutcome(null);
  }, [dateChangePending, outcome]);
  const inFlight = useRef(false);
  const rootRef = useRef<HTMLElement>(null);
  const focusReturn = useRef<string | null>(null);
  useEffect(() => {
    if (selected !== null || !focusReturn.current) return;
    rootRef.current?.querySelector<HTMLButtonElement>(`[data-testid="${focusReturn.current}"]`)?.focus();
    focusReturn.current = null;
  }, [selected]);
  // The dedicated extension panel owns every live extension decision. Filter
  // its active statuses here so the same request cannot flash in both panels
  // while the sibling query is still loading.
  const liveExtensionStatuses = new Set(["pending", "approved", "awaiting_payment", "refund_pending"]);
  const visibleRequests = admin
    ? requests.filter(request => request.kind !== "extension" || !liveExtensionStatuses.has(request.status))
    : requests;
  if (!visibleRequests.length && status !== "CanLoadMore" && status !== "LoadingMore") return null;
  function open(id: string, next: typeof decision) {
    setSelected(id); setDecision(next); setNote(""); setError(""); setNotice("");
  }
  function isStructuredRequest(request: typeof requests[number]) {
    return request.kind === "dates"
      ? !!requestDate(request.requestedStart) && !!requestDate(request.requestedEnd) && !!request.requestedSnapshot
      : request.kind === "handover"
        ? !!request.requestId && !!request.requestedSnapshot && !!request.requestedHandover
        : request.kind === "cancel"
          ? !!request.cancellationKindAtRequest && !!request.cancellationTermsVersion && (!isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) || request.cancellationKindAtRequest !== "full_refund" || !!request.cancellationChoice)
          : false;
  }
  async function submit() {
    if (!selected || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    let submitted = false;
    try {
      const request = requests.find(row => row._id === selected);
      if (!request) throw Error("Refresh the rental request and try again.");
      if (request.requestUnavailable) throw Error("This request is no longer available for this rental.");
      if (decision === "approved" && request.kind === "refund" && request.refundReviewUnavailable) throw Error("The rental payment or return is not ready for refund review. Check the booking and payment first.");
      if (decision === "approved" && request.kind === "handover" && (!request.requestId || !request.requestedSnapshot || !request.requestedHandover)) throw Error("This time request is incomplete. Ask the renter to send it again.");
      if (decision === "approved" && request.kind === "delivery" && !request.requestedDeliveryLegs) throw Error("This delivery request is incomplete. Ask the renter to submit it again.");
      const structuredRequest = isStructuredRequest(request);
      if (decision === "approved" && structuredRequest) {
        submitted = true;
        const result = await approveAndApply({ token, bookingId: bookingId as any, id: selected as any, note });
        setNotice(result.status === "applied"
          ? request.kind === "dates" ? "Approved. The rental dates have been updated." : "Approved and applied here. Rental Manager sync is shown below."
          : result.status === "needs_review"
            ? request.kind === "dates" ? "Approved. Check the saved date change before continuing." : "Approved. This cancellation needs the payment review shown below."
            : result.status === "processing"
              ? request.kind === "cancel" ? "Approved. Cancellation settlement is processing; check Stripe for any required approval." : request.kind === "dates" ? "Approved. Waiting for Rental Manager to confirm stock for the proposed dates." : "Approved. The change is processing; check its status before taking another action."
              : "The outcome could not be confirmed. Check this request and the rental status before taking further action.", request.kind === "dates" && (result.status === "processing" || result.status === "needs_review"));
      } else {
        submitted = true;
        await review({ token, bookingId: bookingId as any, id: selected as any, decision, note });
        setNotice(decision === "declined" && request.status === "approved"
          ? "Unapplied request closed. No change was applied from this request."
          : decision === "approved" && request.kind === "extension"
          ? "Approved for a live quote. The rental stays unchanged until the renter accepts and pays."
          : decision === "approved" && request.kind === "delivery"
            ? "Approved for a live quote. Delivery remains inactive until the renter accepts its terms and payment succeeds."
          : decision === "approved" && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover")
            ? "Approval saved. This older request needs a fresh availability and terms review before it can be applied."
            : "Decision saved and shared in this rental conversation.");
      }
      setSelected(null); setNote("");
    } catch (e: any) {
      if (decision === "approved") { setSelected(null); setNote(""); }
      setError(submitted ? "The decision or change may already have been recorded. Check this request and the rental status before taking further action." : admin ? e.data?.message ?? e.message ?? "Check the request before continuing." : renterFacingError(e, "Check the request before continuing."));
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <section ref={rootRef} className={styles.root} aria-label={admin ? "Review customer requests" : "Your rental requests"}>
    <header><h3>{admin ? "Customer requests" : "Your requests"}</h3><span>{visibleRequests.length ? <>{visibleRequests.filter(r => r.status === "pending").length} awaiting review{status !== "Exhausted" ? " shown" : ""}</> : "Earlier requests may be available"}</span></header>
    <div className={styles.history} tabIndex={visibleRequests.length > 1 ? 0 : undefined} role={visibleRequests.length > 1 ? "region" : undefined} aria-label={visibleRequests.length > 1 ? "Request history, scroll for more" : undefined}>
      {visibleRequests.map(request => {
        const requestedItems = request.requestedItems;
        const requestId = request.requestId;
        const createdAt = requestDate(request.createdAt);
        const approvalIssue = request.kind === "dates" && !isStructuredRequest(request)
          ? "This date request is incomplete. Ask the renter to send it again."
          : request.kind === "handover" && !isStructuredRequest(request)
            ? "This time request is incomplete. Ask the renter to send it again."
            : request.kind === "delivery" && !request.requestedDeliveryLegs
              ? "This delivery request is incomplete. Ask the renter to choose a delivery option again."
              : request.kind === "cancel" && request.creditOfferId && !Number.isSafeInteger(request.creditOfferAmountPence)
                ? "The requested credit offer is unavailable. Ask the renter to request a new option."
                : request.kind === "cancel" && isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) && request.cancellationKindAtRequest === "full_refund" && !request.cancellationChoice
                  ? "The renter’s refund or credit choice is missing. Ask them to send a new cancellation request."
                  : null;
        return <article key={request._id} className={styles.card}>
        <div className={styles.heading}><h4>{labels[request.kind]}</h4><span className={styles.status} data-status={request.execution?.status === "applied" ? "completed" : request.status === "approved" ? "pending" : request.status}>{request.execution?.status === "applied" ? "Completed" : request.execution?.status === "processing" ? request.execution.operation === "cancellation" ? "Cancellation and settlement processing" : request.execution.operation === "handover" ? "Time change processing" : "Date change processing" : (request.kind === "extension" || request.kind === "items" || request.kind === "delivery") && request.status === "approved" ? "Request approved" : request.kind === "refund" && request.status === "approved" ? "Review approved · refund not confirmed" : request.status === "approved" ? "Approved · not applied" : request.status === "declined" ? "Declined" : "Awaiting team review"}</span></div>
        {createdAt ? <time dateTime={createdAt.toISOString()}>{createdAt.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · London</time> : <span>Date unavailable</span>}
        <p>{request.detail}</p>
        {admin && request.kind === "dates" && request.requestedStart !== undefined && <p className={styles.explanation}>Renter’s proposal: {requestDate(request.requestedStart)?.toISOString().slice(0, 10) ?? "collection date unavailable"} → {requestDate(request.requestedEnd)?.toISOString().slice(0, 10) ?? "return date unavailable"} · all items move together; original duration and handover times stay the same.</p>}
        {request.kind === "delivery" && request.requestedDeliveryLegs && <p className={styles.explanation}>{request.requestedDeliveryLegs === "collection_only" ? "Return collection for the existing one-way delivery." : request.requestedDeliveryLegs === "one_way" ? "One-way delivery · renter returns to Trafalgar Square." : "Delivery + courier collection."} {admin ? request.status === "pending" ? "Approve the request, then prepare a quote separately." : request.status === "approved" && !request.execution ? "Approval does not create a quote. Check the conversation for the latest outcome." : null : request.status === "pending" || request.status === "approved" && !request.execution ? "Delivery changes only after you accept a quote and any required payment succeeds." : null}</p>}
        {request.kind === "items" && requestedItems && <div className={styles.explanation} data-testid={`requested-item-lines-${request._id}`}>
          <p>Selected: {request.itemChangeItems?.map((item: { qty: number; title: string }) => `${item.qty}× ${rentalTitle(item.title)}`).join(", ") ?? `${requestedItems.lineIndexes.length} booked items`}.</p>
          {admin && request.itemSelectionStale && <p className={styles.error} data-testid={`stale-item-selection-${request._id}`}>The kit changed after this request. Ask the renter to select the items again.</p>}
          {admin && request.status === "approved" && !request.execution && requestId && onPrepareItemChange && !request.itemQuoteUnavailable && !request.itemSelectionStale && request.currentLineIndexes?.length === requestedItems.lineIndexes.length && <button type="button" data-testid={`prepare-item-quote-${request._id}`} className="mt-2 min-h-10 rounded-xl border border-[#d5a474]/30 bg-[#d5a474]/[.08] px-3 text-xs font-semibold text-[#edc89f]" onClick={() => onPrepareItemChange({ requestId, lineIndexes: request.currentLineIndexes!, requestedAlternative: request.requestedAlternative })}>Prepare kit change quote</button>}
        </div>}
        {admin && request.kind === "items" && !request.requestedItems && <p className={styles.explanation}>Older request · ask the renter to select the kit items again.</p>}
        {request.kind === "handover" && request.requestedHandover && <p className={styles.explanation}>
          Proposed {request.requestedHandover.kind} time · {request.requestedHandover.time} London time · {request.handoverItems?.map((item: { qty: number; title: string }) => `${item.qty}× ${rentalTitle(item.title)}`).join(", ") ?? `${request.requestedHandover.lineIndexes.length} listings`}.
        </p>}
        {request.kind === "cancel" && request.cancellationKindAtRequest && <p className={styles.explanation}>
          {cancellationTimingBasis(request.cancellationKindAtRequest, request.cancellationTermsVersion) && <>{cancellationTimingBasis(request.cancellationKindAtRequest, request.cancellationTermsVersion)}. </>}
          {request.creditOfferAmountPence != null
            ? `Renter requested £${(request.creditOfferAmountPence / 100).toFixed(2)} account credit instead of a card refund.`
            : request.cancellationKindAtRequest === "full_refund"
            ? `At request time: ${request.cancellationChoice === "credit" ? "renter chose 100% account credit" : request.cancellationChoice === "refund" ? "renter chose a full refund" : isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) ? "settlement choice not recorded" : "full refund under the accepted terms"}.`
            : request.cancellationKindAtRequest === "store_credit"
              ? "At request time: account credit only under the accepted terms."
              : "At request time: no rental refund or account credit under the accepted terms."}
        </p>}
        {admin && request.kind === "cancel" && isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) && request.cancellationKindAtRequest === "full_refund" && !request.cancellationChoice && <p className={styles.error}>This older request has no recorded renter choice. Ask them to submit a fresh cancellation request before processing.</p>}
        {request.decisionNote && <div className={styles.reply}><strong>Team reply</strong><p>{request.decisionNote}</p></div>}
        {request.execution?.status === "applied" ? <div className={styles.reply}><strong>Completed update</strong><p>{request.execution.detail}</p></div>
          : request.execution?.status === "processing" ? <p className={styles.explanation}>{request.execution.operation === "cancellation" ? "Cancellation and settlement are processing. The rental remains reserved until payment and any security settlement under the accepted terms are complete." : request.execution.operation === "handover" ? "The pickup or return time change is processing. Updated times will be confirmed when complete." : "The date change is processing. Updated dates will be confirmed when complete."}</p>
          : request.status === "approved" && <p className={styles.explanation}>{request.kind === "refund" ? "This is not a refund confirmation. Any amount and payment will be confirmed separately under your accepted terms." : request.kind === "extension" || request.kind === "items" || request.kind === "delivery" ? "Approval alone does not change your rental. Check the conversation for the latest quote and outcome." : "This approved request still needs its saved availability and terms checks before the rental can change."}</p>}
        {admin && request.kind === "items" && request.status === "approved" && !request.execution && request.itemQuoteUnavailable && <p role="status" data-testid={`item-quote-unavailable-${request._id}`} className={styles.explanation}>Stock coordination is offline. Check the conversation for any existing quote or completed change.</p>}
        {admin && request.status === "approved" && !request.execution && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover") && <RentalRequestApply token={token} bookingId={bookingId} id={request._id} requestId={request.requestId} kind={request.kind} decisionNote={request.decisionNote} requestedStart={request.requestedStart} requestedEnd={request.requestedEnd} requestedSnapshot={request.requestedSnapshot} requestedHandover={request.requestedHandover} handoverItems={request.handoverItems} cancellationKindAtRequest={request.cancellationKindAtRequest} cancellationTermsVersion={request.cancellationTermsVersion} cancellationChoice={request.cancellationChoice} onOutcome={setNotice} disabled={busy || dateChangePending || request.kind === "cancel" && isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) && request.cancellationKindAtRequest === "full_refund" && !request.cancellationChoice} />}
        {admin && selected !== request._id && request.status === "approved" && !request.execution && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover") && <div className={styles.actions}>
          <button type="button" data-testid={`close-approved-request-${request._id}`} disabled={busy || dateChangePending || request.requestUnavailable} onClick={() => open(request._id, "declined")}>Close this uncompleted request</button>
        </div>}
        {admin && selected !== request._id && request.status === "pending" && <div className={styles.actions}>
          {request.kind !== "extension" && <button type="button" data-testid={`approve-request-${request.kind}-${request._id}`} disabled={busy || dateChangePending || request.requestUnavailable || request.approvalBlocked || request.refundReviewUnavailable || !!approvalIssue} onClick={() => open(request._id, "approved")}>Review {request.kind === "refund" ? "refund" : request.kind === "delivery" ? "delivery" : labels[request.kind].toLowerCase()} request</button>}
          <button type="button" data-testid={`decline-request-${request._id}`} disabled={busy || request.requestUnavailable} onClick={() => open(request._id, "declined")}>Decline request</button>
        </div>}
        {admin && request.status === "pending" && request.approvalBlocked && <p className={styles.explanation}>Finish the active rental operation before approving this request.</p>}
        {admin && request.requestUnavailable && <p role="status" className={styles.explanation}>This request is no longer available for this rental.</p>}
        {admin && request.status === "pending" && request.refundReviewUnavailable && <p role="status" className={styles.explanation}>The rental payment or return is not ready for refund review. Check the booking and payment first.</p>}
        {admin && request.status === "pending" && approvalIssue && <p role="status" className={styles.explanation}>{approvalIssue}</p>}
        {admin && request.status === "pending" && request.kind === "items" && request.itemQuoteUnavailable && <p className={styles.explanation} data-testid={`item-quote-unavailable-${request._id}`}>Stock coordination is offline. You can approve the request for a later quote or decline it; nothing changes until a live quote is accepted.</p>}
        {admin && selected === request._id && <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label>{decision === "approved" ? "Explain the agreed next step" : request.status === "approved" ? "Why could this approved change not be completed?" : "Explain why this cannot be arranged"}<span className={styles.explanation}> · Sent to the renter in chat; at least 5 characters.</span><textarea aria-label="Reply to request" required minLength={5} maxLength={1000} disabled={busy} value={note} onChange={e => setNote(e.target.value)} /></label>
          {decision === "approved" && <p className={styles.explanation}>{request.kind === "refund" ? "Approval records the review decision only. It does not issue money; any refund must be handled separately." : request.kind === "extension" || request.kind === "items" ? "Approval records the request only. Prepare a separate quote for the renter to accept; any payment or refund is handled separately." : request.kind === "delivery" ? "Approval records the request only. Prepare a separate checkout-calculated quote; delivery starts only after renter acceptance and successful payment." : !isStructuredRequest(request) ? "This older request needs a fresh review before it can be applied. Approval alone will not change the rental." : request.kind === "cancel" ? "Approval starts cancellation and settlement under the saved terms. A refund or credit may need further processing." : request.kind === "dates" ? "Approval checks availability for the proposed dates. The rental updates after stock is confirmed." : "Approval rechecks availability and applies the saved change to the rental calendar."}</p>}
          {decision === "declined" && request.status === "approved" && <p className={styles.explanation}>This closes the saved approval only. It does not change rental dates, times, or payments, and does not start a cancellation or refund.</p>}
          <div className={styles.actions}><button data-testid={`approve-request-submit-${request.kind}`} disabled={busy}>{busy ? "Saving…" : decision === "approved" && request.kind === "dates" && isStructuredRequest(request) ? "Approve & apply dates" : decision === "approved" && request.kind === "cancel" && isStructuredRequest(request) ? "Approve & process cancellation" : decision === "approved" && request.kind === "handover" && isStructuredRequest(request) ? "Approve & apply time" : decision === "approved" && (request.kind === "extension" || request.kind === "items" || request.kind === "delivery") ? "Approve request · quote separately" : decision === "approved" && request.kind === "refund" ? "Record approval only · no refund sent" : decision === "approved" ? "Save approval only" : request.status === "approved" ? "Decline & close request" : "Decline request"}</button><button type="button" disabled={busy} onClick={() => { focusReturn.current = request.status === "approved" ? `close-approved-request-${request._id}` : decision === "approved" ? `approve-request-${request.kind}-${request._id}` : `decline-request-${request._id}`; setSelected(null); setError(""); }}>Back to request</button></div>
        </form>}
      </article>;
      })}
    </div>
    {(status === "CanLoadMore" || status === "LoadingMore") && <div className={styles.actions}><button type="button" className={styles.loadMore} disabled={status === "LoadingMore" || busy} onClick={() => loadMore(30)}>{status === "LoadingMore" ? "Loading earlier requests…" : "Show earlier requests"}</button></div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status" className={outcome?.datePending ? styles.explanation : styles.notice}>{notice}</p>}
  </section>;
}

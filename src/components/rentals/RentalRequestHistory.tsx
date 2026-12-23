"use client";
import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RentalRequestHistory.module.css";
import { RentalRequestApply } from "./RentalRequestApply";
import { cancellationTimingBasis, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { renterFacingError } from "@/lib/renterFacingError";
import { rentalTitle, requestDate } from "@/lib/rentalPresentation";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { SmartImage } from "@/components/SmartImage";

const labels = { dates: "Date change", items: "Kit change", extension: "Extension", cancel: "Cancellation", handover: "Pickup / return time", refund: "Refund request", delivery: "Delivery request" };

type ItemChangeQuoteRequest = { requestId: string; lineIndexes: number[]; requestedAlternative?: { id: string; title: string } };
type RequestHistoryProps = { token: string; bookingId: string; admin?: boolean; dateChangePending?: boolean; onPrepareItemChange?: (request: ItemChangeQuoteRequest) => void; onReselectItems?: () => void };

class RequestHistoryBoundary extends Component<{ children: (attempt: number, restoreFocus: (element: HTMLElement | null) => void, retryHistory: (button: HTMLButtonElement) => void) => ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  private restoreRetryFocus = false;

  static getDerivedStateFromError() { return { failed: true }; }

  private focusRecoveredHistory = (element: HTMLElement | null) => {
    if (!element || !this.restoreRetryFocus) return;
    this.restoreRetryFocus = false;
    if (document.activeElement === document.body) element.focus();
  };

  private retryHistory = (button: HTMLButtonElement) => {
    this.restoreRetryFocus = document.activeElement === button;
    this.setState(({ attempt }) => ({ failed: false, attempt: attempt + 1 }));
  };

  render() {
    if (!this.state.failed) return this.props.children(this.state.attempt, this.focusRecoveredHistory, this.retryHistory);
    return <aside data-testid="rental-request-history-read-error" className="renter-chat-glass my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
      <p role="status">Couldn’t load the request history.</p>
      <button ref={this.focusRecoveredHistory} type="button" onClick={event => {
        this.retryHistory(event.currentTarget);
      }} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry request history</button>
    </aside>;
  }
}

export function RentalRequestHistory(props: RequestHistoryProps) {
  // Remount drafts and pending response state whenever the private rental scope changes.
  return <RequestHistoryBoundary key={JSON.stringify([props.token, props.bookingId, !!props.admin])}>
    {(readAttempt, restoreFocus, retryHistory) => <RequestHistory {...props} readAttempt={readAttempt} restoreFocus={restoreFocus} retryHistory={retryHistory} />}
  </RequestHistoryBoundary>;
}

function RequestHistory({ token, bookingId, admin = false, dateChangePending = false, onPrepareItemChange, onReselectItems, readAttempt, restoreFocus, retryHistory }: RequestHistoryProps & { readAttempt: number; restoreFocus: (element: HTMLElement | null) => void; retryHistory: (button: HTMLButtonElement) => void }) {
  const { results: requests, status, loadMore } = usePaginatedQuery(api.rentalRequests.list, {
    token,
    bookingId: bookingId as any,
    admin,
    ...(readAttempt ? { readAttempt } : {}),
  }, { initialNumItems: 30 });
  const firstPageTimedOut = useChatReadTimeout(status === "LoadingFirstPage" ? String(readAttempt) : null);
  const review = useMutation(api.rentalRequests.review);
  const approveAndApply = useAction(api.rentalRequests.approveAndApply);
  const [draft, setDraft] = useState<{ id: string; closeApproved: boolean } | null>(null);
  const selected = draft?.id ?? null;
  const [decision, setDecision] = useState<"approved" | "declined">("approved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [outcome, setOutcome] = useState<{ message: string; datePending?: boolean } | null>(null);
  const setNotice = (message: string, datePending = false) => setOutcome(message ? { message, datePending } : null);
  const notice = outcome?.datePending && dateChangePending ? null : outcome?.message;
  useEffect(() => {
    if (dateChangePending && outcome?.datePending) setOutcome(null);
  }, [dateChangePending, outcome]);
  const inFlight = useRef(false);
  const decisionAttempt = useRef(0);
  useEffect(() => () => { decisionAttempt.current++; }, []);
  const rootRef = useRef<HTMLElement>(null);
  const focusReturn = useRef<string | null>(null);
  useEffect(() => {
    if (selected !== null || !focusReturn.current) return;
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>(`[data-testid="${focusReturn.current}"]`);
    if (trigger && !trigger.disabled) trigger.focus();
    else rootRef.current?.querySelector<HTMLElement>("h3")?.focus();
    focusReturn.current = null;
  }, [selected]);
  // The dedicated extension panel owns every live extension decision. Filter
  // its active statuses here so the same request cannot flash in both panels
  // while the sibling query is still loading.
  const liveExtensionStatuses = new Set(["pending", "approved", "awaiting_payment", "refund_pending"]);
  const visibleRequests = admin
    ? requests.filter(request => request.kind !== "extension" || !liveExtensionStatuses.has(request.status))
    : requests;
  const paginationFocus = useRef<{ trigger: HTMLButtonElement; previousIds: Set<string> } | null>(null);
  useLayoutEffect(() => {
    const pagination = paginationFocus.current;
    if (!pagination || status === "LoadingMore") return;
    paginationFocus.current = null;
    if (document.activeElement !== pagination.trigger && !(document.activeElement === document.body && !pagination.trigger.isConnected)) return;
    const firstNewRequest = visibleRequests.find(request => !pagination.previousIds.has(request._id));
    const firstNewCard = firstNewRequest && rootRef.current?.querySelector<HTMLElement>(`[data-request-history-id="${firstNewRequest._id}"]`);
    if (firstNewCard) firstNewCard.focus();
    else if (!pagination.trigger.isConnected) rootRef.current?.querySelector<HTMLElement>("h3")?.focus();
  }, [status, visibleRequests]);
  if (firstPageTimedOut) return <aside data-testid="rental-request-history-read-error" className="renter-chat-glass my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
    <p role="status">Request history took too long to load.</p>
    <button ref={restoreFocus} type="button" onClick={event => retryHistory(event.currentTarget)} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry request history</button>
  </aside>;
  if (!visibleRequests.length && status !== "CanLoadMore" && status !== "LoadingMore") {
    if (admin && status === "Exhausted") return <section ref={rootRef} className={styles.root} aria-label="Review customer requests">
      <header><h3 ref={restoreFocus} data-testid="rental-customer-requests" tabIndex={-1}>Customer requests</h3></header>
      <p className={styles.explanation}>No rental requests to show.</p>
    </section>;
    return readAttempt && status === "Exhausted" ? <p ref={restoreFocus} tabIndex={-1} role="status" className={styles.explanation}>No rental requests to show.</p> : null;
  }
  function open(id: string, next: typeof decision, closeApproved = false) {
    decisionAttempt.current++;
    setDraft({ id, closeApproved }); setDecision(next); setNote(""); setError(""); setNotice(""); setUnconfirmed(false);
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
  function approvalIssue(request: typeof requests[number]) {
    if (dateChangePending || request.approvalBlocked) return "Finish the active rental operation before approving this request.";
    if (request.refundReviewUnavailable) return "The rental payment or return is not ready for refund review. Check the booking and payment first.";
    if (request.kind === "dates" && !isStructuredRequest(request)) return "This date request is incomplete. Ask the renter to send it again.";
    if (request.kind === "handover" && !isStructuredRequest(request)) return "This time request is incomplete. Ask the renter to send it again.";
    if (request.kind === "delivery" && !request.requestedDeliveryLegs) return "This delivery request is incomplete. Ask the renter to choose a delivery option again.";
    if (request.kind === "cancel" && request.creditOfferId && !Number.isSafeInteger(request.creditOfferAmountPence)) return "The requested credit offer is unavailable. Ask the renter to request a new option.";
    if (request.kind === "cancel" && isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) && request.cancellationKindAtRequest === "full_refund" && !request.cancellationChoice) return "The renter’s refund or credit choice is missing. Ask them to send a new cancellation request.";
    return null;
  }
  function decisionIssue(request: typeof requests[number], closeApproved: boolean) {
    if (request.requestUnavailable) return "This request is no longer available for this rental.";
    if (unconfirmed && request.status === decision) return null;
    if (closeApproved) {
      if (request.status !== "approved" || request.execution) return "This approval can no longer be closed. Go back to see the latest status.";
      return dateChangePending ? "Finish the active date change first." : null;
    }
    if (request.status !== "pending") return "This request has already been reviewed. Go back to see the latest decision.";
    return decision === "approved" ? approvalIssue(request) : null;
  }
  async function submit() {
    if (!draft || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    const attempt = ++decisionAttempt.current;
    let submitted = false;
    try {
      const request = requests.find(row => row._id === draft.id);
      if (!request) throw Error("Refresh the rental request and try again.");
      const issue = decisionIssue(request, draft.closeApproved);
      if (issue) throw Error(issue);
      const structuredRequest = isStructuredRequest(request);
      if (decision === "approved" && structuredRequest) {
        const kind = request.kind;
        function confirmApproval(status: "applied" | "needs_review" | "processing") {
          if (decisionAttempt.current !== attempt) return;
          setNotice(status === "applied"
            ? kind === "dates" ? "Approved. The rental dates have been updated." : "Approved and applied here. Rental Manager sync is shown below."
            : status === "needs_review"
              ? kind === "cancel" ? "Approved. This cancellation needs the payment review shown below." : "Approved. Check the saved change before continuing."
              : kind === "cancel" ? "Approved. Cancellation settlement is processing; check Stripe for any required approval." : kind === "dates" ? "Approved. Waiting for Rental Manager to confirm stock for the proposed dates." : "Approved. The change is processing; check its status before taking another action.",
            kind === "dates" && status !== "applied");
          setDraft(null); setNote(""); setUnconfirmed(false); setError("");
        }
        submitted = true;
        const approval = approveAndApply({ token, bookingId: bookingId as any, id: draft.id as any, note });
        try {
          const result = await withActionDeadline(approval, "Request decision timed out");
          if (result?.status !== "applied" && result?.status !== "needs_review" && result?.status !== "processing") throw Error("Request decision receipt incomplete");
          confirmApproval(result.status);
        } catch (failure) {
          void approval.then(receipt => {
            if (receipt?.status === "applied") confirmApproval(receipt.status);
          }, () => {});
          throw failure;
        }
        return;
      } else {
        submitted = true;
        const receipt = await withActionDeadline(review({ token, bookingId: bookingId as any, id: draft.id as any, decision, note, ...(draft.closeApproved ? { closeApproved: true } : {}) }), "Request decision timed out");
        if (receipt?.ok !== true || receipt.status !== decision) throw Error("Request decision receipt incomplete");
        setNotice(draft.closeApproved
          ? "Unapplied request closed. No change was applied from this request."
          : decision === "approved" && request.kind === "extension"
          ? "Approved for a live quote. The rental stays unchanged until the renter accepts and pays."
          : decision === "approved" && request.kind === "delivery"
            ? "Approved for a live quote. Delivery remains inactive until the renter accepts its terms and payment succeeds."
          : decision === "approved" && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover")
            ? "Approval saved. This older request needs a fresh availability and terms review before it can be applied."
            : "Decision saved and shared in this rental conversation.");
      }
      setDraft(null); setNote(""); setUnconfirmed(false);
    } catch (e: any) {
      if (submitted) setUnconfirmed(true);
      setError(submitted ? "Couldn’t confirm the decision. It may already be recorded. Check the rental status or retry the same decision." : admin ? e.data?.message ?? e.message ?? "Check the request before continuing." : renterFacingError(e, "Check the request before continuing."));
    } finally { inFlight.current = false; setBusy(false); }
  }
  const pendingCount = visibleRequests.filter(request => request.status === "pending" && !request.execution).length;
  const processingCount = visibleRequests.filter(request => request.execution?.status === "processing").length;
  const activity = [
    pendingCount ? `${pendingCount} awaiting review` : null,
    processingCount ? `${processingCount} processing` : null,
  ].filter(Boolean).join(" · ");
  return <section ref={rootRef} className={styles.root} aria-label={admin ? "Review customer requests" : "Your rental requests"}>
    <header><h3 ref={restoreFocus} data-testid={admin ? "rental-customer-requests" : undefined} tabIndex={-1}>{admin ? "Customer requests" : "Your requests"}</h3><span>{activity ? `${activity}${status !== "Exhausted" ? " shown" : ""}` : status !== "Exhausted" ? "Earlier requests may be available" : ""}</span></header>
    <div className={styles.history} tabIndex={visibleRequests.length > 1 ? 0 : undefined} role={visibleRequests.length > 1 ? "region" : undefined} aria-label={visibleRequests.length > 1 ? "Request history, scroll for more" : undefined}>
      {visibleRequests.map(request => {
        const requestedItems = request.requestedItems;
        const completed = request.execution?.status === "applied" || request.equipmentChangeCompleted;
        const staleItemRequest = !admin && request.kind === "items" && request.itemSelectionStale && !request.execution &&
          (request.status === "pending" || request.status === "approved");
        const requestId = request.requestId;
        const createdAt = requestDate(request.createdAt);
        const approvalUnavailable = approvalIssue(request);
        const openDraft = draft?.id === request._id ? draft : null;
        const draftIssue = openDraft ? decisionIssue(request, openDraft.closeApproved) : null;
        return <article key={request._id} className={styles.card} data-request-history-id={request._id} tabIndex={admin ? undefined : -1}>
        <div className={styles.heading}><h4>{labels[request.kind]}</h4><span className={styles.status} data-status={completed ? "completed" : staleItemRequest || request.status === "approved" ? "pending" : request.status}>{completed ? "Completed" : request.execution?.status === "processing" ? request.execution.operation === "cancellation" ? "Cancellation and settlement processing" : request.execution.operation === "handover" ? "Time change processing" : "Date change processing" : staleItemRequest ? "Items changed" : (request.kind === "extension" || request.kind === "items" || request.kind === "delivery") && request.status === "approved" ? "Request approved" : request.kind === "refund" && request.status === "approved" ? "Review approved · refund not confirmed" : request.status === "approved" ? "Approved · not applied" : request.status === "declined" ? "Declined" : "Awaiting team review"}</span></div>
        {createdAt ? <time dateTime={createdAt.toISOString()}>{createdAt.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · London</time> : <span>Date unavailable</span>}
        <p>{request.detail}</p>
        {admin && request.kind === "dates" && request.requestedStart !== undefined && <p className={styles.explanation}>Renter’s proposal: {requestDate(request.requestedStart)?.toISOString().slice(0, 10) ?? "collection date unavailable"} → {requestDate(request.requestedEnd)?.toISOString().slice(0, 10) ?? "return date unavailable"} · all items move together; original duration and handover times stay the same.</p>}
        {request.kind === "delivery" && request.requestedDeliveryLegs && <p className={styles.explanation}>{request.requestedDeliveryLegs === "collection_only" ? "Return collection for the existing one-way delivery." : request.requestedDeliveryLegs === "one_way" ? "One-way delivery · renter returns to Trafalgar Square." : "Delivery + courier collection."} {admin ? request.status === "pending" ? "Approve the request, then prepare a quote separately." : request.status === "approved" && !request.execution ? "Approval does not create a quote. Check the conversation for the latest outcome." : null : request.status === "pending" || request.status === "approved" && !request.execution ? "Delivery changes only after you accept a quote and any required payment succeeds." : null}</p>}
        {request.kind === "items" && requestedItems && <div className={styles.explanation} data-testid={`requested-item-lines-${request._id}`}>
          {request.itemChangeItems?.length ? <ul className={styles.requestedItems} aria-label="Selected equipment">
            {request.itemChangeItems.map(({ lineIndex, title, qty, imageSources }) => <li key={lineIndex} className={styles.requestedItem}>
              {!!imageSources?.length && <SmartImage src={imageSources[0]} fallbackSources={imageSources.slice(1)} alt="" className={styles.requestedPhoto} />}
              <span>{rentalTitle(title)}</span><strong aria-label={`Quantity ${qty}`}>×{qty}</strong>
            </li>)}
          </ul> : <p>{requestedItems.lineIndexes.length} booked items selected.</p>}
          {admin && request.itemSelectionStale && <p className={styles.error} data-testid={`stale-item-selection-${request._id}`}>The kit changed after this request. Ask the renter to select the items again.</p>}
          {staleItemRequest && <div>
            <p className={styles.error}>Your booked items changed after this request.</p>
            {onReselectItems && <button type="button" className="mt-2 min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={onReselectItems}>Select the current items</button>}
          </div>}
          {admin && request.status === "approved" && !completed && !request.execution && requestId && onPrepareItemChange && !request.itemQuoteUnavailable && !request.itemSelectionStale && request.currentLineIndexes?.length === requestedItems.lineIndexes.length && <button type="button" data-testid={`prepare-item-quote-${request._id}`} className="mt-2 min-h-10 rounded-xl border border-[#d5a474]/30 bg-[#d5a474]/[.08] px-3 text-xs font-semibold text-[#edc89f]" onClick={() => onPrepareItemChange({ requestId, lineIndexes: request.currentLineIndexes!, requestedAlternative: request.requestedAlternative })}>Prepare kit change quote</button>}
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
          : request.status === "approved" && !staleItemRequest && <p className={styles.explanation}>{request.kind === "refund" ? "This is not a refund confirmation. Any amount and payment will be confirmed separately under your accepted terms." : request.kind === "extension" || request.kind === "items" || request.kind === "delivery" ? "Approval alone does not change your rental. Check the conversation for the latest quote and outcome." : "This approved request still needs its saved availability and terms checks before the rental can change."}</p>}
        {admin && request.kind === "items" && request.status === "approved" && !request.execution && request.itemQuoteUnavailable && <p role="status" data-testid={`item-quote-unavailable-${request._id}`} className={styles.explanation}>Stock coordination is offline. Check the conversation for any existing quote or completed change.</p>}
        {admin && request.status === "approved" && !request.execution && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover") && <RentalRequestApply token={token} bookingId={bookingId} id={request._id} requestId={request.requestId} kind={request.kind} decisionNote={request.decisionNote} requestedStart={request.requestedStart} requestedEnd={request.requestedEnd} requestedSnapshot={request.requestedSnapshot} requestedHandover={request.requestedHandover} handoverItems={request.handoverItems} cancellationKindAtRequest={request.cancellationKindAtRequest} cancellationTermsVersion={request.cancellationTermsVersion} cancellationChoice={request.cancellationChoice} onOutcome={setNotice} disabled={busy || dateChangePending || request.kind === "cancel" && isNoRefundWithin48HoursCancellationVersion(request.cancellationTermsVersion) && request.cancellationKindAtRequest === "full_refund" && !request.cancellationChoice} />}
        {admin && selected !== request._id && request.status === "approved" && !request.execution && (request.kind === "dates" || request.kind === "cancel" || request.kind === "handover") && <div className={styles.actions}>
          <button type="button" data-testid={`close-approved-request-${request._id}`} disabled={busy || dateChangePending || request.requestUnavailable} onClick={() => open(request._id, "declined", true)}>Close this uncompleted request</button>
        </div>}
        {admin && selected !== request._id && request.status === "pending" && <div className={styles.actions}>
          {request.kind !== "extension" && <button type="button" data-testid={`approve-request-${request.kind}-${request._id}`} disabled={busy || request.requestUnavailable || !!approvalUnavailable} onClick={() => open(request._id, "approved")}>Review {request.kind === "refund" ? "refund" : request.kind === "delivery" ? "delivery" : labels[request.kind].toLowerCase()} request</button>}
          <button type="button" data-testid={`decline-request-${request._id}`} disabled={busy || request.requestUnavailable} onClick={() => open(request._id, "declined")}>Decline request</button>
        </div>}
        {admin && !openDraft && request.requestUnavailable && <p role="status" className={styles.explanation}>This request is no longer available for this rental.</p>}
        {admin && !openDraft && request.status === "pending" && approvalUnavailable && <p role="status" className={styles.explanation}>{approvalUnavailable}</p>}
        {admin && request.status === "pending" && request.kind === "items" && request.itemQuoteUnavailable && <p className={styles.explanation} data-testid={`item-quote-unavailable-${request._id}`}>Stock coordination is offline. You can approve the request for a later quote or decline it; nothing changes until a live quote is accepted.</p>}
        {admin && openDraft && <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label>{decision === "approved" ? "Explain the agreed next step" : openDraft.closeApproved ? "Why could this approved change not be completed?" : "Explain why this cannot be arranged"}<span className={styles.explanation}> · Sent to the renter in chat; at least 5 characters.</span><textarea aria-label="Reply to request" required minLength={5} maxLength={1000} disabled={busy} readOnly={unconfirmed} value={note} onChange={e => setNote(e.target.value)} /></label>
          {decision === "approved" && <p className={styles.explanation}>{request.kind === "refund" ? "Approval records the review decision only. It does not issue money; any refund must be handled separately." : request.kind === "extension" || request.kind === "items" ? "Approval records the request only. Prepare a separate quote for the renter to accept; any payment or refund is handled separately." : request.kind === "delivery" ? "Approval records the request only. Prepare a separate checkout-calculated quote; delivery starts only after renter acceptance and successful payment." : !isStructuredRequest(request) ? "This older request needs a fresh review before it can be applied. Approval alone will not change the rental." : request.kind === "cancel" ? "Approval starts cancellation and settlement under the saved terms. A refund or credit may need further processing." : request.kind === "dates" ? "Approval checks availability for the proposed dates. The rental updates after stock is confirmed." : "Approval rechecks availability and applies the saved change to the rental calendar."}</p>}
          {openDraft.closeApproved && <p className={styles.explanation}>This closes the saved approval only. It does not change rental dates, times, or payments, and does not start a cancellation or refund.</p>}
          {draftIssue && <p role="status" className={styles.explanation}>{draftIssue}</p>}
          <div className={styles.actions}><button data-testid={`approve-request-submit-${request.kind}`} disabled={busy || !!draftIssue}>{busy ? "Saving…" : unconfirmed ? "Check decision again" : decision === "approved" && request.kind === "dates" && isStructuredRequest(request) ? "Approve & apply dates" : decision === "approved" && request.kind === "cancel" && isStructuredRequest(request) ? "Approve & process cancellation" : decision === "approved" && request.kind === "handover" && isStructuredRequest(request) ? "Approve & apply time" : decision === "approved" && (request.kind === "extension" || request.kind === "items" || request.kind === "delivery") ? "Approve request · quote separately" : decision === "approved" && request.kind === "refund" ? "Record approval only · no refund sent" : decision === "approved" ? "Save approval only" : openDraft.closeApproved ? "Decline & close request" : "Decline request"}</button><button type="button" disabled={busy} onClick={() => { decisionAttempt.current++; focusReturn.current = openDraft.closeApproved ? `close-approved-request-${request._id}` : decision === "approved" ? `approve-request-${request.kind}-${request._id}` : `decline-request-${request._id}`; setDraft(null); setError(""); }}>Back to request</button></div>
        </form>}
      </article>;
      })}
    </div>
    {(status === "CanLoadMore" || status === "LoadingMore") && <div className={styles.actions}><button type="button" className={styles.loadMore} aria-disabled={status === "LoadingMore" || busy} onClick={event => {
      if (status !== "CanLoadMore" || busy || paginationFocus.current) return;
      if (!admin && document.activeElement === event.currentTarget) {
        paginationFocus.current = { trigger: event.currentTarget, previousIds: new Set(visibleRequests.map(request => request._id)) };
      }
      loadMore(30);
    }}>{status === "LoadingMore" ? "Loading earlier requests…" : "Show earlier requests"}</button></div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status" className={outcome?.datePending ? styles.explanation : styles.notice}>{notice}</p>}
  </section>;
}

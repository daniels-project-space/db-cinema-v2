"use client";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { PICKUP_SLOTS, HOURS_LABEL, isAllowedReturnTime } from "@/lib/site";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { approvedStripeCheckoutUrl, stripeCheckoutDeadline } from "@/lib/chatLinks";
import { renterFacingError } from "@/lib/renterFacingError";
import { matchesExtensionItems } from "@/lib/rentalExtensionSelection";
import { AdminLateExtensionPreview } from "./AdminLateExtensionPreview";
import { extensionCardDuePence } from "../../../shared/extensionFunding";
import { checkoutActionOutcomeUnknown } from "../../../shared/checkoutQuoteError";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";

const returnTimeOptions = (time: string) => isAllowedReturnTime(time) && !PICKUP_SLOTS.includes(time)
  ? [...PICKUP_SLOTS, time].sort()
  : PICKUP_SLOTS;

const date = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const originalReturn = (item: { end: number; returnTime?: string | null } | undefined) =>
  item ? `${date(item.end)}${item.returnTime ? ` at ${item.returnTime} London` : ""}` : "the original deadline";
const labels: Record<string, string> = { pending: "Awaiting team approval", approved: "Approved · preparing payment", awaiting_payment: "Approved · payment required", applied: "Extension confirmed", declined: "Request declined", expired: "Approval expired", withdrawn: "Approval withdrawn", refund_pending: "Payment refund processing", refunded: "Payment refunded" };

type ExtensionOpenRequest = { bookingId?: unknown; extraDays?: unknown; lineItemIndexes?: unknown; expectedItems?: unknown; proposedReturnTime?: unknown };
type ExtensionRequest = FunctionArgs<typeof api.rentalExtensions.request>;

type RentalExtensionPanelProps = { token: string; bookingId: string; admin?: boolean; compact?: boolean; showTrigger?: boolean; paymentRequestsInChat?: string[]; stateRefreshKey?: number; onStateRetry?: () => void };

export function RentalExtensionPanel(props: RentalExtensionPanelProps) {
  return <RentalExtensionPanelForBooking key={JSON.stringify([props.bookingId, props.token, !!props.admin])} {...props} />;
}

function RentalExtensionPanelForBooking({ token, bookingId, admin = false, compact = false, showTrigger = true, paymentRequestsInChat = [], stateRefreshKey = 0, onStateRetry }: RentalExtensionPanelProps) {
  const [standaloneStateRefreshKey, setStandaloneStateRefreshKey] = useState(0);
  const stateReadKey = stateRefreshKey || standaloneStateRefreshKey;
  const { data: state, failed: stateQueryFailed } = useOptionalConvexQuery(api.rentalExtensions.state, {
    token, bookingId: bookingId as any, admin, ...(stateReadKey ? { refreshKey: stateReadKey } : {}),
  });
  const stateTimedOut = useChatReadTimeout(state === undefined && !stateQueryFailed ? String(stateReadKey) : null);
  const stateReadFailed = stateQueryFailed || stateTimedOut;
  const livePaymentTime = useRef<(() => number | null) | null>(null);
  const serverClock = useConservativeServerClock(state?.requests.some(request => ["pending", "approved", "awaiting_payment"].includes(request.status) && request.expiresAt) ? state.serverNow : undefined, JSON.stringify([token, bookingId, admin]), livePaymentTime);
  const [open, setOpen] = useState(false), [days, setDays] = useState(1), [selected, setSelected] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [pendingOpen, setPendingOpen] = useState<ExtensionOpenRequest | null>(null);
  const [draftItems, setDraftItems] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0), [reviewId, setReviewId] = useState<string | null>(null), [reason, setReason] = useState("");
  const [alternativesRefreshKey, setAlternativesRefreshKey] = useState(0);
  const [reviewSnapshot, setReviewSnapshot] = useState<string | null>(null);
  const [quotedReturnTime, setQuotedReturnTime] = useState("");
  const [returnTime, setReturnTime] = useState(""), [approvedTime, setApprovedTime] = useState("");
  const [useAccountCredit,setUseAccountCredit]=useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const requestDetailsRef = useRef<HTMLDetailsElement>(null);
  const requestFormRef = useRef<HTMLFormElement>(null);
  const requestReceiptRef = useRef<HTMLParagraphElement>(null);
  const focusRequestReceipt = useRef(false);
  const [unconfirmedRequest, setUnconfirmedRequest] = useState<ExtensionRequest | null>(null);
  const sending = useRef(false);
  const deciding = useRef(false);
  const current = state?.requests.find(r => ["pending", "approved", "awaiting_payment", "refund_pending"].includes(r.status));
  const recoveredRequestId = unconfirmedRequest
    ? state?.requests.find(row => row.requestKey === unconfirmedRequest.requestKey)?.id : undefined;
  useEffect(() => {
    if (!recoveredRequestId) return;
    setError("");
    focusRequestReceipt.current = requestFormRef.current?.contains(document.activeElement) ?? false;
    setOpen(false);
    setUnconfirmedRequest(null);
    setNotice("Extension request recorded. Check its current status in this chat.");
  }, [recoveredRequestId]);
  const currentItems = state && JSON.stringify(state.items.map(item => [item.index, item.listingId, item.qty, item.start, item.end, item.returnTime]));
  const draftMatchesBooking = typeof currentItems === "string" && currentItems === draftItems;
  const quoteArgs = open && !admin && !state?.locked && draftMatchesBooking && returnTime && !unconfirmedRequest
    ? { token, bookingId: bookingId as any, extraDays: days, lineItemIndexes: selected ?? undefined, requestedReturnTime: returnTime, refreshKey }
    : "skip";
  const { data: quote, failed: quoteQueryFailed } = useOptionalConvexQuery(api.rentalExtensions.quote, quoteArgs);
  const quoteTimedOut = useChatReadTimeout(quoteArgs !== "skip" && quote === undefined && !quoteQueryFailed ? JSON.stringify(quoteArgs) : null);
  const quoteReadFailed = quoteQueryFailed || quoteTimedOut;
  const liveQuote = quote?.requestedReturnTime === returnTime && returnTime ? quote : undefined;
  const creditAvailable = !!liveQuote?.available && (liveQuote.priceDelta ?? 0) > 0 && (liveQuote.availableAccountCreditPence ?? 0) > 0;
  useEffect(() => { if (liveQuote && !creditAvailable) setUseAccountCredit(false); }, [liveQuote, creditAvailable]);
  const request = useMutation(api.rentalExtensions.request), decline = useMutation(api.rentalExtensions.decline);
  const approve = useAction(api.rentalExtensionPayments.approve);
  const withdraw = useAction(api.rentalExtensionPayments.withdraw);
  const retryDiscovery = useAction(api.rentalExtensionPayments.retryInvalidatedDiscovery);
  const reconcileHistoricalRefund = useAction(api.rentalExtensionPayments.reconcileHistoricalRefund);
  useEffect(() => { const timer = setInterval(() => setRefreshKey(Date.now()), 60000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (admin) return;
    const openRequest = (event: Event) => {
      const detail = (event as CustomEvent<ExtensionOpenRequest>).detail;
      if (detail?.bookingId === bookingId && !sending.current) setPendingOpen(detail);
    };
    window.addEventListener("dbc:open-rental-extension", openRequest);
    return () => window.removeEventListener("dbc:open-rental-extension", openRequest);
  }, [admin, bookingId]);
  useEffect(() => {
    if (!pendingOpen || state === undefined) return;
    const detail = pendingOpen;
    setPendingOpen(null);
    if (sending.current) return;
    if (current) {
      if (requestDetailsRef.current) requestDetailsRef.current.open = true;
      requestAnimationFrame(() => requestDetailsRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }));
      return;
    }
    if (!state || state.locked || state.actionReady !== true || !["confirmed", "active"].includes(state.status)) {
      if (open && state?.locked) return;
      setOpen(false); setNotice(""); setError(state?.locked ? "Another rental change is in progress. Try again when it finishes." : "An extension is not available for this rental right now. Message the team here for help.");
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "auto", block: "nearest" }));
      return;
    }
    if (open) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "auto", block: "nearest" }));
      return;
    }
    const extraDays = typeof detail?.extraDays === "number" && Number.isSafeInteger(detail.extraDays) && detail.extraDays >= 1 && detail.extraDays <= 30
      ? detail.extraDays
      : null;
    const lineItemIndexes = Array.isArray(detail?.lineItemIndexes)
      ? [...new Set(detail.lineItemIndexes.filter((index): index is number => Number.isSafeInteger(index) && index >= 0))].slice(0, 100)
      : [];
    if (detail?.lineItemIndexes !== undefined || detail?.expectedItems !== undefined) {
      const expected = Array.isArray(detail.expectedItems) ? detail.expectedItems : [];
      if (!Array.isArray(detail.lineItemIndexes) || detail.lineItemIndexes.length !== lineItemIndexes.length ||
          !matchesExtensionItems(state.items, lineItemIndexes, expected)) {
        setOpen(false); setNotice(""); setError("Your rental items or return dates changed. Open a new extension check for the current kit.");
        requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
        return;
      }
    }
    setOpen(true);
    setDraftItems(currentItems ?? null);
    if (extraDays !== null) setDays(extraDays);
    setSelected(lineItemIndexes.length ? lineItemIndexes : null);
    const exactReturnTime = typeof detail.proposedReturnTime === "string" && isAllowedReturnTime(detail.proposedReturnTime) ? detail.proposedReturnTime : "";
    setQuotedReturnTime(exactReturnTime);
    setReturnTime(exactReturnTime);
    setUseAccountCredit(false);
    setError("");
    setNotice("");
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }, [pendingOpen, current, state, open, currentItems]);
  useEffect(() => {
    if (!open || !state || draftMatchesBooking || busy || unconfirmedRequest) return;
    setOpen(false);
    setError("Your rental items or return dates changed. Open the request again to review the current kit.");
  }, [open, state, draftMatchesBooking, busy, unconfirmedRequest]);
  useEffect(() => {
    if (!admin && state && open && !current && !busy && !unconfirmedRequest && (state.actionReady !== true || !["confirmed", "active"].includes(state.status))) {
      setOpen(false);
      setError("An extension is not available for this rental right now. Message the team here for help.");
    }
  }, [admin, state, open, current, busy, unconfirmedRequest]);
  const latestRequestStatus = state?.requests[0]?.status;
  const previousRequestStatus = useRef(latestRequestStatus);
  useEffect(() => {
    if (previousRequestStatus.current === latestRequestStatus) return;
    previousRequestStatus.current = latestRequestStatus;
    if (!recoveredRequestId) setNotice("");
  }, [latestRequestStatus, recoveredRequestId]);
  useEffect(() => {
    if (!focusRequestReceipt.current || open) return;
    focusRequestReceipt.current = false;
    if (document.activeElement !== document.body) return;
    const receipt = requestReceiptRef.current ?? requestDetailsRef.current?.querySelector("summary");
    receipt?.focus();
  }, [open, notice, current]);
  const selectedIndexes = selected ?? state?.items.map(item => item.index) ?? [];
  const recent = current ?? state?.requests[0];
  const reviewCurrent = !!reviewId && recent?.id === reviewId && !!recent.decisionSnapshot && reviewSnapshot === JSON.stringify(recent);
  const canFocusRequestedReview = recent?.expiresAt === undefined || (serverClock !== null && recent.expiresAt > serverClock);
  const paymentDeadline = stripeCheckoutDeadline(recent?.expiresAt);
  const lateOfferDeadline = recent?.adminLateOffer && recent.status === "pending" && typeof recent.expiresAt === "number" && Number.isFinite(recent.expiresAt) ? recent.expiresAt : null;
  useEffect(() => {
    const deadline = recent?.status === "awaiting_payment" ? paymentDeadline : lateOfferDeadline;
    if (deadline === null || serverClock === null) return;
    const remaining = deadline - serverClock;
    if (remaining <= 0 || remaining > 2147483647) return;
    const timer = window.setTimeout(() => setRefreshKey(Date.now()), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [recent?.status, paymentDeadline, lateOfferDeadline, serverClock]);
  const lateOfferExpired = recent?.adminLateOffer && recent.status === "pending" && (lateOfferDeadline === null || serverClock === null || lateOfferDeadline <= serverClock);
  const paymentReviewRequired = recent?.status === "awaiting_payment" && recent.paymentReviewRequired === true;
  const quoteChanged = recent?.quoteChanged === true;
  const paymentExpired = !quoteChanged && !paymentReviewRequired && recent?.status === "awaiting_payment" && paymentDeadline !== null && serverClock !== null && paymentDeadline <= serverClock;
  const paymentDeadlineValid = !quoteChanged && !paymentReviewRequired && recent?.status === "awaiting_payment" && paymentDeadline !== null && serverClock !== null && !paymentExpired;
  const amountPence = !recent || recent.cardDuePence === null ? null : extensionCardDuePence({ priceDelta: recent.amount, cardDuePence: recent.cardDuePence, creditAppliedPence: recent.creditAppliedPence });
  const recentPaymentUrl = paymentDeadlineValid && amountPence !== null && amountPence > 0 ? approvedStripeCheckoutUrl(recent?.url) : null;
  const alternativeArgs = (liveQuote?.unavailableItems?.some(item => item.stockBlocked === true) || liveQuote?.selectionConflictItems?.length) && state && returnTime && selectedIndexes.length > 0
    ? {
        token, bookingId: bookingId as any, extraDays: days, lineItemIndexes: selectedIndexes, requestedReturnTime: returnTime,
        ...(alternativesRefreshKey ? { refreshKey: alternativesRefreshKey } : {}),
      }
    : "skip";
  const { data: alternativePreview, failed: alternativesQueryFailed } = useOptionalConvexQuery(api.rentalExtensions.renterAlternatives, alternativeArgs);
  const alternativesTimedOut = useChatReadTimeout(alternativeArgs !== "skip" && alternativePreview === undefined && !alternativesQueryFailed
    ? JSON.stringify(alternativeArgs)
    : null);
  const alternativesReadFailed = alternativesQueryFailed || alternativesTimedOut;
  const alternatives = alternativePreview ? {
    status: alternativePreview.reason ? "refresh_required" as const : "ready" as const,
    results: Object.fromEntries(alternativePreview.unavailableItems.map((item: any) => [String(item.index), item.alternatives ?? []])) as Record<string, { listingId?: string; slug?: string; title: string; total: number; heroImage?: string | null; imageSources?: string[] }[]>,
  } : undefined;
  function replacementOptions(lineIndex: number, title: string) {
    if (alternativesReadFailed) return null;
    if (!alternatives || alternatives.status === "refresh_required") {
      return <p role="status" className="mt-2 text-xs text-white/60">{alternatives ? "Refreshing shared stock before suggesting alternatives…" : "Checking for alternatives…"}</p>;
    }
    const options = alternatives.results[String(lineIndex)] ?? [];
    if (!options.length) return <p className="mt-2 text-[10px] text-white/45">No suitable alternative for these dates.</p>;
    return <div className="mt-2">
      <div className="grid gap-2 sm:grid-cols-2">{options.slice(0, 3).map(option => <div key={option.listingId ?? option.slug ?? option.title} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.025] p-2">
        <SmartImage src={option.imageSources?.[0] ?? option.heroImage} fallbackSources={option.imageSources?.slice(1)} alt={rentalTitle(option.title)} className="h-10 w-10 shrink-0 rounded-lg" />
        <div className="min-w-[4rem] flex-1"><p className="break-words text-[11px] leading-snug text-white/75 [overflow-wrap:anywhere]">{rentalTitle(option.title)}</p><p className="text-[10px] text-white/40">Listing estimate · {formatGbp(option.total)}</p></div>
        <button type="button" aria-label={`Write a message asking to swap ${rentalTitle(title)} for ${rentalTitle(option.title)}`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-sky-100/15 px-2.5 text-[10px] font-medium text-sky-100 transition hover:bg-sky-100/[0.08]" onClick={() => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text: `Could you check whether ${rentalTitle(option.title)} can replace ${rentalTitle(title)} during my extension? I understand this will not change my booking until the change is agreed and completed.` } }))}>Write swap message</button>
      </div>)}</div>
      <p className="mt-1.5 text-[10px] text-white/45">Availability can change</p>
    </div>;
  }
  if (stateReadFailed) return (showTrigger || open || pendingOpen) ? <div className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs text-amber-100">
    <p role="status">Couldn’t load the extension status.</p>
    <button type="button" className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={onStateRetry ?? (() => setStandaloneStateRefreshKey(Date.now()))}>Retry extension check</button>
  </div> : null;
  if (!state) return pendingOpen
    ? <p role="status" data-testid="extension-action-loading" className="px-3 py-2 text-xs text-white/65">Checking your rental…</p>
    : error ? <p role="alert" className="px-3 py-2 text-xs text-rose-300">{error}</p> : null;
  const paymentLinkInChat = !!recent && paymentRequestsInChat.includes(recent.id);
  const eligible = state.actionReady === true && ["confirmed", "active"].includes(state.status);
  const recentStatusLabel = !recent ? "" : paymentReviewRequired ? "Payment under review" : quoteChanged ? "Quote needs updating" : recent.status === "refunded" && recent.refundConfirmed !== true ? "Refund needs checking" : paymentExpired ? "Payment link expired" : recent.status === "awaiting_payment" && !paymentDeadlineValid ? "Payment status unavailable" : lateOfferExpired ? "Offer expired or unavailable" : recent.adminLateOffer && recent.status === "pending" ? admin ? "Awaiting renter acceptance" : "Awaiting your acceptance" : labels[recent.status] ?? recent.status;
  const zeroBalanceApproval = amountPence === 0;
  const requiresPayment = amountPence !== null && amountPence > 0;
  const paymentUnavailable = !zeroBalanceApproval && (!requiresPayment || !state.paymentsEnabled);
  const creditSummary = !admin && recent && recent.creditAppliedPence > 0
    ? ["pending", "approved", "awaiting_payment"].includes(recent.status)
      ? `${formatGbp(recent.creditAppliedPence / 100)} credit reserved${quoteChanged ? "" : amountPence === null ? " · payment amount unavailable" : ` · ${formatGbp(amountPence / 100)} ${recent.status === "pending" ? "if approved" : "to pay"}`}`
      : recent.status === "applied"
        ? `${formatGbp(recent.creditAppliedPence / 100)} credit used · ${amountPence === null ? "card amount unavailable" : amountPence > 0 ? `${formatGbp(amountPence / 100)} paid by card` : "no card payment"}`
        : ""
    : "";
  if (!eligible && !recent && !error && !unconfirmedRequest && !notice) return null;
  if (!admin && !showTrigger && !open && !recent && !notice && !error) return null;
  async function send() {
    if (busy || sending.current || !state || (!unconfirmedRequest && (state.locked || current || !eligible || !draftMatchesBooking))) return;
    let payload = unconfirmedRequest;
    if (!payload) {
      if (!liveQuote?.available || liveQuote.selectionConflictItems?.length || !liveQuote.items || liveQuote.priceDelta === undefined || !returnTime) return;
      payload = {
        token, bookingId: bookingId as ExtensionRequest["bookingId"], requestKey: crypto.randomUUID(),
        extraDays: days, lineItemIndexes: liveQuote.partialAvailability ? liveQuote.availableIndexes : selected ?? selectedIndexes,
        expectedAmount: liveQuote.priceDelta, expectedBase: liveQuote.baseLines, requestedReturnTime: returnTime,
        useAccountCredit: useAccountCredit && creditAvailable,
      };
    }
    sending.current = true; setBusy(true); setError("");
    try {
      const result = await withActionDeadline(request(payload), "Extension request timed out");
      if (result?.ok !== true || !result.requestId) {
        setUnconfirmedRequest(payload);
        setError("We couldn’t confirm whether your request was sent. Check this chat or retry the same request.");
        return;
      }
      setUnconfirmedRequest(null);
      focusRequestReceipt.current = requestFormRef.current?.contains(document.activeElement) ?? false;
      setOpen(false);
      setNotice(result.alreadyRecorded ? "Extension request recorded. Check its current status in this chat."
        : payload.expectedAmount > 0 ? "Request sent. Your original return dates remain in place until the team approves and any required payment succeeds."
        : "Request sent. Your original return dates remain in place until the team approves.");
    } catch (failure) {
      const uncertain = checkoutActionOutcomeUnknown(failure) ||
        (failure instanceof Error && /failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(failure.message));
      setUnconfirmedRequest(uncertain ? payload : null);
      setError(uncertain ? "We couldn’t confirm whether your request was sent. Check this chat or retry the same request." : renterFacingError(failure, "We couldn’t confirm your extension request. Check this chat or ask the team before changing it."));
    }
    finally { sending.current = false; setBusy(false); }
  }
  async function decide(accept: boolean) {
    if (!reviewId || !reviewCurrent || busy || deciding.current) return;
    if (!accept && recent?.status !== "pending") return;
    deciding.current = true; setBusy(true); setError("");
    try {
      const request = { token, requestId: reviewId as any, expectedDecisionSnapshot: recent!.decisionSnapshot! };
      if (accept) {
        const result = await withActionDeadline(approve({ ...request, reason: reason.trim() || "Approved by team", approvedReturnTime: approvedTime }), "Extension approval timed out");
        if (result?.ok !== true) throw Error("Unconfirmed approval");
      } else {
        await withActionDeadline(decline({ ...request, reason }), "Extension decline timed out");
      }
      setReviewId(null); setReason(""); setNotice(accept ? "Approval submitted. Check the extension status for confirmation or payment details." : "Request declined. The renter has been notified in this conversation.");
    } catch { setError("Couldn’t confirm the decision. Check the current extension status and chat before trying again."); }
    finally { deciding.current = false; setBusy(false); }
  }
  async function withdrawUnpaidOffer() {
    if (!recent || !["approved", "awaiting_payment"].includes(recent.status) || recent.discoveryInvalidated || busy || deciding.current) return;
    deciding.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await withActionDeadline(withdraw({ token, requestId: recent.id as any }), "Extension cancellation timed out");
      if (result?.ok !== true) throw Error("Unconfirmed extension cancellation");
      setNotice("Unpaid extension offer cancelled. The original return dates remain in place.");
    } catch (failure) {
      setError(renterFacingError(failure, "Couldn’t confirm the cancellation.") + " Check the current extension status before retrying.");
    } finally {
      deciding.current = false;
      setBusy(false);
    }
  }
  return <section ref={panelRef} aria-label={admin ? "Extension requests" : "Rental extension request"} data-testid="rental-extension-panel" tabIndex={admin ? -1 : undefined} data-renter-compact={!admin && showTrigger && eligible && !recent ? "true" : undefined} data-open={open ? "true" : "false"} className={`scroll-mt-24 border-b px-3 ${!admin && current ? "py-2" : "py-4"} sm:px-5 ${admin ? "border-sky-300/15 bg-sky-300/[0.035]" : "mx-auto w-full max-w-[720px] border-amber-100/10 bg-[linear-gradient(145deg,rgba(43,43,46,.45),rgba(20,21,24,.35))]"}`}>
    {(admin || !current) && <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2"><svg aria-hidden="true" viewBox="0 0 24 24" className={`h-5 w-5 ${admin ? "text-sky-200" : "text-amber-100/80"}`} fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/></svg><span className="text-sm font-medium text-white/85">{admin ? "Extension requests" : "Extend rental"}</span></div>
      {!admin && showTrigger && eligible && !current && <button type="button" data-testid="request-extension-open" disabled={state.locked || busy || !!unconfirmedRequest} onClick={() => { setOpen(!open); setDraftItems(open ? null : currentItems ?? null); setError(""); setNotice(""); setSelected(null);setUseAccountCredit(false); }} className="min-h-11 rounded-xl border border-amber-100/20 bg-amber-100/[.06] px-3 py-2 text-xs font-medium text-amber-50 shadow-[inset_0_1px_0_#ffffff0a] transition hover:border-amber-100/40 hover:bg-amber-100/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">{open ? "Close extension form" : "Choose extension dates"}</button>}
    </div>}
    {admin && eligible && <AdminLateExtensionPreview token={token} bookingId={bookingId} items={state.items} bookingSnapshot={state.adminLateDraftSnapshot} />}
    {recent && <details ref={requestDetailsRef} data-testid="extension-request-expander" open={admin && !compact ? true : undefined} className={`${!admin && current ? "" : "mt-3 "}rounded-2xl border border-white/[0.08] bg-black/15`}>
      <summary className="min-h-11 cursor-pointer px-3 py-2 text-xs text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><span className="font-semibold">{current ? "Current extension request" : "Recent extension update"}</span><span className="ml-2 text-sky-200">{recentStatusLabel}</span><span className="mt-0.5 block truncate text-[11px] text-white/55">{recent.items.length ? `${recent.items.map(item => rentalTitle(item.title)).join(", ")} · ${date(recent.items[0].end)}` : "Open for request details"}</span></summary>
      <div className="border-t border-white/[0.08] p-3" data-testid="extension-request-status">
      <div className="flex flex-wrap justify-between gap-2"><span className={`text-xs font-medium ${recent.status === "applied" ? "text-emerald-200" : "text-sky-200"}`}>{admin && recent.discoveryInvalidated ? "Payment check needed" : recentStatusLabel}</span>{recent.amount !== null && <span className="text-sm font-semibold text-white">{formatGbp(recent.amount)}</span>}</div>
      {admin && recent.discoveryInvalidated && <div data-testid="extension-discovery-recovery" role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[0.05] p-3 text-xs text-amber-50/85">
        <p>Payment status unknown. The rental remains locked.</p>
        {recent.discoverySessionId && <p className="mt-1 break-all text-amber-50/60">Check Stripe: {recent.discoverySessionId}</p>}
        {recent.discoveryRecovery ? <button type="button" data-testid="extension-discovery-retry" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await retryDiscovery({ token, requestId:recent.id as any }); setNotice("Stripe check restarted. The rental stays locked until the result is verified."); } catch (e:any) { setError(e.message ?? "Could not restart the check."); } finally { setBusy(false); } }} className="mt-2 min-h-11 rounded-xl border border-amber-100/30 bg-amber-100/10 px-4 font-medium text-amber-50 disabled:opacity-40">Retry Stripe check</button> : <p className="mt-1 text-amber-50/60">Checking Stripe…</p>}
      </div>}
      {admin && recent.refundRecovery && <ExtensionRefundRecovery token={token} requestId={recent.id} originalRefundId={recent.refundId ?? null} />}
      {creditSummary&&<p data-testid="extension-credit-summary" className="mt-1 text-[11px] text-emerald-200/80">{creditSummary}</p>}
      <div className={admin ? "mt-3 grid grid-cols-1 gap-2" : "mt-3 grid gap-2 sm:grid-cols-2"}>{recent.items.map(item => {
        const detail = state.items.find(row => row.index === item.lineIndex);
        return <div key={item.lineIndex} className="flex min-w-0 items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5">
          {detail && <SmartImage src={detail.imageSources?.[0]} fallbackSources={detail.imageSources?.slice(1)} alt={item.title} className="h-12 w-12 shrink-0 rounded-lg" />}
          <p className="min-w-0 text-xs leading-relaxed text-white/70">{item.qty}× {rentalTitle(item.title)}<span className="mt-0.5 block text-white/40">{recent.status === "applied" ? "Return" : "Requested return"} {date(item.end)} · {recent.approvedReturnTime ?? recent.requestedReturnTime ?? "time to confirm"}</span>{recent.status !== "applied" && detail && <span className="mt-0.5 block text-amber-100/70">Current return {date(detail.end)}{detail.returnTime ? ` · ${detail.returnTime}` : ""}</span>}</p>
        </div>;
      })}</div>
      {state.items.filter(item => !recent.items.some(requested => requested.lineIndex === item.index)).length > 0 && <div className="mt-3 rounded-xl border border-amber-200/10 bg-amber-200/[0.035] p-3">
        <p className="text-[11px] font-medium text-amber-100/80">Still due on the original schedule</p>
        <div className="mt-2 space-y-2">{state.items.filter(item => !recent.items.some(requested => requested.lineIndex === item.index)).map(item => <div key={item.index} className="flex items-center gap-2 text-xs text-white/55">
          <SmartImage src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={item.title} className="h-9 w-9 shrink-0 rounded-lg" />
          <span>{item.qty}× {rentalTitle(item.title)} · return {date(item.end)}{item.returnTime ? ` at ${item.returnTime}` : ""}</span>
        </div>)}</div>
      </div>}
      {recent.benefitSaving > 0 && <p className="mt-2 text-xs text-emerald-200">{recent.benefitLabel} · saved {formatGbp(recent.benefitSaving)}</p>}
      {recent.reason && ["declined", "expired"].includes(recent.status) && <p className="mt-2 text-xs text-white/55">{recent.reason}</p>}
      {["pending", "approved", "awaiting_payment"].includes(recent.status) && <p className="mt-2 text-[11px] leading-relaxed text-white/40">{recent.adminLateOffer ? "The original return time remains in place until the extension is confirmed." : <>Original return deadlines apply until the extension is confirmed. The team may adjust the proposed time; the approved time is shown above, in London time. Security amounts stay unchanged.</>}</p>}
      {!admin && recentPaymentUrl && paymentLinkInChat && <p data-testid="extension-payment-in-chat" role="status" className="mt-3 rounded-xl border border-emerald-200/10 bg-emerald-200/[0.04] px-3 py-2 text-xs text-emerald-100/70">Payment link is in the chat above.</p>}
      {!admin && recentPaymentUrl && !paymentLinkInChat && <div data-testid="extension-payment-card" className="mt-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-amber-100/[.1] via-white/[.035] to-transparent p-3 shadow-[inset_0_1px_0_#ffffff0b]">
        <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-amber-100/65">Approved extension</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">{recent.items.slice(0, 4).map(item => {
          const detail = state.items.find(row => row.index === item.lineIndex);
          return detail && <SmartImage key={item.lineIndex} src={detail.imageSources?.[0]} fallbackSources={detail.imageSources?.slice(1)} alt={item.title} className="h-10 w-10 rounded-lg border border-white/10" />;
        })}<span data-testid="extension-card-amount" className="ml-auto text-right text-sm font-semibold text-white">{amountPence === null ? "Card amount unavailable" : <>Card payment<br/><span className="text-lg">{formatGbp(amountPence / 100)}</span></>}</span></div>
        <a data-testid="extension-pay-link" href={recentPaymentUrl} target="_blank" rel="noopener noreferrer" onClick={event => {
          const currentTime = livePaymentTime.current?.();
          if (currentTime == null || paymentDeadline === null || currentTime >= paymentDeadline) {
            event.preventDefault();
            setRefreshKey(key => Math.max(Date.now(), key + 1));
          }
        }} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Pay for extension securely</a>
      </div>}
      {!admin && !paymentReviewRequired && quoteChanged && <p role="status" className="mt-3 text-xs text-amber-100/75">Your rental changed. Ask the team for a fresh extension quote before paying.</p>}
      {!admin && recent.status === "awaiting_payment" && !recentPaymentUrl && (paymentReviewRequired || !quoteChanged) && <p role="status" className="mt-3 text-xs text-amber-100/75">{paymentReviewRequired ? "The team is checking your payment. Your original return time still applies." : paymentExpired ? "Ask us here for a new link." : "Secure payment link unavailable · ask us here for a new link."}</p>}
      {!quoteChanged && !paymentReviewRequired && paymentDeadline !== null && recent.status === "awaiting_payment" && <p className="mt-2 text-[10px] text-white/35">Payment deadline: {new Date(paymentDeadline).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })} London time.</p>}
      {admin && recent.status === "pending" && !recent.adminLateOffer && <button type="button" data-testid="extension-review"
        data-extension-review-target={canFocusRequestedReview && !busy ? recent.reviewTarget : undefined}
        onClick={() => {
          const now = livePaymentTime.current?.() ?? serverClock;
          if (recent.reviewTarget && recent.expiresAt !== undefined && (now === null || recent.expiresAt <= now)) {
            setError("This extension request expired. Check its current status before making a decision.");
            return;
          }
          setReviewId(recent.id);
          setReviewSnapshot(JSON.stringify(recent));
          setApprovedTime(recent.requestedReturnTime ?? "");
          setReason("");
          setError("");
        }}
        className="mt-3 rounded-full border border-sky-200/30 px-3 py-2 text-xs text-sky-100">Review extension request</button>}
      {admin && !recent.discoveryInvalidated && recent.status === "approved" && <button type="button" disabled={busy} onClick={() => { setReviewId(recent.id); setReviewSnapshot(JSON.stringify(recent)); setApprovedTime(recent.approvedReturnTime ?? recent.requestedReturnTime ?? ""); setReason(recent.reason ?? "Recovering approved extension"); }} className="mt-3 rounded-full border border-sky-200/30 px-3 py-2 text-xs text-sky-100">Review approved extension</button>}
      {admin && !recent.discoveryInvalidated && ["approved", "awaiting_payment"].includes(recent.status) && <div className="mt-3"><button type="button" data-testid="extension-withdraw" disabled={busy} onClick={() => void withdrawUnpaidOffer()} className="min-h-11 rounded-full border border-white/15 px-3 py-2 text-xs text-white/60 disabled:opacity-40">Cancel unpaid extension offer</button><p className="mt-1 text-[11px] text-white/45">Checks payment first and closes the unpaid link. Paid extensions cannot be cancelled here.</p></div>}
      {admin && recent.status === "refund_pending" && <p className="mt-2 text-xs text-amber-200">The rental remains locked until Stripe confirms the refund.</p>}
      {admin && recent.historicalRefundNeedsCheck && <button type="button" data-testid="extension-refund-history-check" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await reconcileHistoricalRefund({ token, requestId:recent.id as any }); setNotice("Existing refund checked. No money was sent by this check."); } catch (failure) { setError(renterFacingError(failure,"Could not verify this refund. Check it in Stripe.")); } finally { setBusy(false); } }} className="mt-3 min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.06] px-3 text-xs font-medium text-amber-50 disabled:opacity-40">Check existing refund</button>}
    </div></details>}
    {admin && reviewId && !reviewCurrent && <p role="status" className="mt-3 text-xs text-amber-100">The extension changed. Review the current request before making a decision.</p>}
    {admin && reviewCurrent && <div className="mt-3 rounded-2xl border border-sky-200/20 p-4" data-testid="extension-owner-review">
      <p data-testid="extension-approval-consequence" className="text-xs leading-relaxed text-white/60">{zeroBalanceApproval ? `Approval rechecks availability and confirms the extension immediately. ${recent?.creditAppliedPence ? `${formatGbp(recent.creditAppliedPence / 100)} of reserved account credit will be used; ` : ""}no card payment is needed.` : "Approval rechecks availability and the saved quote, then reserves the extra dates for up to 24 hours. The renter must complete any card payment before the extension is confirmed."}</p>
      <label className="mt-3 block text-xs text-white/60">Approved return time · London<select data-testid="extension-approved-time" disabled={recent?.status !== "pending" || busy || zeroBalanceApproval} value={approvedTime} onChange={e => setApprovedTime(e.target.value)} className="mt-1.5 block rounded-xl bg-[#222] px-3 py-2 text-sm text-white"><option value="">Choose time</option>{returnTimeOptions(recent?.approvedReturnTime ?? recent?.requestedReturnTime ?? "").map(time => <option key={time} value={time}>{time}</option>)}</select><span className="mt-1 block text-[11px] text-white/40">{recent?.status !== "pending" ? "The approved time cannot be changed during payment recovery." : zeroBalanceApproval ? "To change this time, ask the renter for a new request." : `Proposed: ${recent?.requestedReturnTime ?? "not supplied"} · allowed ${HOURS_LABEL}. Change the time here before approval.`}</span></label>
      <label className="mt-3 block text-xs text-white/60">Decision note <span className="text-amber-100/75">· required only when declining</span><input data-testid="extension-decision-reason" value={reason} maxLength={500} onChange={e => setReason(e.target.value)} className="mt-1.5 w-full rounded-xl bg-black/30 px-3 py-2 text-sm text-white" placeholder="Add a note (at least 5 characters)" /><span className="mt-1 block text-[11px] text-white/40">Decline notes are sent to the renter; approval notes are internal. Notes need at least 5 characters.</span></label>
      <div className="mt-3 flex flex-wrap gap-2"><button type="button" data-testid="extension-approve" disabled={busy || (reason.trim().length > 0 && reason.trim().length < 5) || !approvedTime || paymentUnavailable} onClick={() => void decide(true)} className="rounded-full bg-sky-100 px-4 py-2 text-xs font-semibold text-sky-950 disabled:opacity-40">{busy ? "Processing…" : zeroBalanceApproval ? "Approve & confirm extension" : requiresPayment ? "Approve & send payment link" : "Quote unavailable"}</button>{recent?.status === "pending" && <button type="button" data-testid="extension-decline" disabled={busy || reason.trim().length < 5} onClick={() => void decide(false)} className="rounded-full border border-rose-300/25 px-4 py-2 text-xs text-rose-200 disabled:opacity-40">Decline extension</button>}<button type="button" disabled={busy} onClick={() => setReviewId(null)} className="px-2 py-2 text-xs text-white/40">Back to extension</button></div>
      {paymentUnavailable && <p className="mt-2 text-xs text-amber-200">{requiresPayment ? "Payments are unavailable for this extension." : "A valid extension quote is missing; refresh before approving."}</p>}
    </div>}
    {!admin && open && (unconfirmedRequest || (eligible && !current)) && <form ref={requestFormRef} onSubmit={e => { e.preventDefault(); void send(); }} data-testid="extension-request-form" className="mt-2.5 min-w-0 space-y-2.5 rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.12),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.09),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-xl sm:p-4">
      {unconfirmedRequest && <div className="rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs leading-relaxed text-amber-50">
        <p>Original request · {unconfirmedRequest.extraDays} {unconfirmedRequest.extraDays === 1 ? "day" : "days"} · {unconfirmedRequest.requestedReturnTime} London · {formatGbp(unconfirmedRequest.expectedAmount)}</p>
        {unconfirmedRequest.useAccountCredit && <p className="mt-1 text-amber-100/75">Account credit selected</p>}
      </div>}
      <fieldset disabled={busy || !!unconfirmedRequest} hidden={!!unconfirmedRequest} className="min-w-0 space-y-2.5">
      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
      {!admin && <div className="flex flex-wrap gap-2" role="group" aria-label="Extend rental by">{[1, 2, 3].map(n => <button key={n} type="button" data-testid={"extend-rental-plus-" + n} aria-pressed={days === n} disabled={busy} onClick={() => setDays(n)} className={"min-h-11 rounded-xl border px-3 py-2 text-xs font-medium " + (days === n ? "border-amber-100/50 bg-amber-100/15 text-white" : "border-white/10 bg-white/[.045] text-white/75")}>+{n} {n === 1 ? "day" : "days"}</button>)}</div>}<label className="grid gap-1 text-xs text-white/65">Extra days<select data-testid="extension-extra-days" value={days} disabled={busy} onChange={e => { setDays(Number(e.target.value)); }} className="min-h-11 w-full rounded-xl border border-white/10 bg-white/[.045] px-3 py-2 text-base text-white [color-scheme:dark] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">{Array.from({ length: 30 }, (_, i) => <option key={i} value={i + 1}>{i + 1} {i ? "days" : "day"}</option>)}</select></label>
      <label className="grid gap-1 text-xs text-white/65">New return time<select required data-testid="extension-return-time" value={returnTime} disabled={busy} onChange={e => { setReturnTime(e.target.value); }} className="min-h-11 w-full rounded-xl border border-white/10 bg-white/[.045] px-3 py-2 text-base text-white [color-scheme:dark] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100"><option value="">Choose time</option>{returnTimeOptions(quotedReturnTime).map(time => <option key={time} value={time}>{time}</option>)}</select></label>
      </div>
      <p className="-mt-1 text-[10px] leading-snug text-white/40">{HOURS_LABEL} London · team confirms the final time.</p>
      {state.items.length > 1 && <fieldset><legend className="mb-1.5 text-xs font-medium text-white/65">Select items to extend</legend><div className="grid gap-1.5 sm:grid-cols-2">{state.items.map(item => {
        const unavailable = liveQuote?.unavailableItems?.some(row => row.lineIndex === item.index);
        const selectionConflict = liveQuote?.selectionConflictItems?.some(row => row.lineIndex === item.index);
        const canExtend = !unavailable;
        const checked = selected === null || selected.includes(item.index);
        return <label key={item.index} className={`flex min-w-0 items-center gap-2 rounded-xl border p-2 text-xs ${unavailable ? "border-amber-200/15 bg-amber-100/[0.035]" : selectionConflict ? "border-sky-200/20 bg-sky-200/[0.045]" : "border-white/[0.07] bg-white/[0.025]"}`}>
          <input type="checkbox" disabled={busy || !canExtend} checked={canExtend && checked} onChange={e => { setSelected(s => { const current = s ?? state.items.map(row => row.index); return e.target.checked ? [...new Set([...current, item.index])].sort((a, b) => a - b) : current.filter(i => i !== item.index); }); }} className="h-4 w-4 shrink-0 accent-sky-300" />
          <SmartImage src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={item.title} className="h-10 w-10 shrink-0 rounded-lg" />
          <span className="min-w-0 flex-1"><span className="block break-words leading-snug text-white/75 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</span><span className={`mt-0.5 block break-words text-[10px] leading-snug ${unavailable ? "text-amber-100/70" : selectionConflict ? "text-sky-100/75" : "text-white/35"}`}>{selectionConflict ? "Can extend alone · selection conflict" : `Due ${originalReturn(item)}`}</span></span>
        </label>;
      })}</div></fieldset>}
      {!returnTime || liveQuote === undefined ? !quoteReadFailed && <p role="status" className="text-xs text-white/40">{returnTime ? "Checking dates and price…" : "Choose a return time to check live availability and price."}</p> : liveQuote.available ? <div data-testid="extension-live-quote" className="rounded-2xl border border-amber-100/15 bg-amber-100/[.045] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] text-amber-100">{liveQuote.selectionConflictItems?.length ? "Choose items" : liveQuote.unavailableItems?.length ? "Available items · approval first" : "Available · approval first"}</span>{!liveQuote.selectionConflictItems?.length && <strong className="text-lg font-semibold text-white">{formatGbp(liveQuote.priceDelta!)}</strong>}</div>
        {!liveQuote.selectionConflictItems?.length && liveQuote.benefitSaving! > 0 && <p className="mt-1 text-xs text-emerald-200">{liveQuote.benefitLabel} · saves {formatGbp(liveQuote.benefitSaving!)}</p>}
        {!liveQuote.selectionConflictItems?.length && <div className="mt-2 grid gap-1.5 sm:grid-cols-2">{liveQuote.items?.map(item => {
          const detail = state.items.find(row => row.index === item.lineIndex);
          const chargeDays = liveQuote.chargeDaysByLine?.[String(item.lineIndex)];
          return <div key={item.lineIndex} className="flex min-w-0 items-center gap-2 rounded-lg border border-white/[0.08] bg-black/15 px-2 py-1.5">
            {detail && <SmartImage fit="contain" src={detail.imageSources?.[0]} fallbackSources={detail.imageSources?.slice(1)} alt={`${item.title} listing photo`} className="h-10 w-10 shrink-0 rounded-lg bg-white/[0.025]" />}
            <span className="min-w-0 flex-1 text-xs text-white/70"><span className="line-clamp-2 break-words leading-snug [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</span><span className="mt-0.5 block line-clamp-2 break-words text-[10px] leading-snug text-white/40">Return {date(item.end)}{returnTime ? ` · ${returnTime} London` : " · choose a time"} · {formatGbp(item.lineTotal)}</span>{chargeDays && chargeDays !== days ? <span className="mt-0.5 block text-[10px] leading-snug text-amber-100/80">{chargeDays} chargeable days</span> : null}</span>
          </div>;
        })}</div>}
        {liveQuote.selectionConflictItems?.length > 0 && <div data-testid="extension-selection-conflicts" className="mt-2 border-t border-white/10 pt-3">
          <p className="text-xs font-medium leading-relaxed text-sky-100">These items can be extended separately, but not together.</p>
          <div className="mt-2 divide-y divide-white/10">{liveQuote.selectionConflictItems.map(item => {
            const detail = state.items.find(row => row.index === item.lineIndex);
            return <div key={item.lineIndex} className="min-w-0 py-2"><div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <span className="min-w-0 flex-1 basis-28 break-words text-xs leading-relaxed text-white/80 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}<span className="block text-[11px] text-sky-100/70">Original return due {originalReturn(detail)}</span></span>
              <button type="button" disabled={busy} aria-label={`Select only ${rentalTitle(item.title)} and check its extension price`} data-testid={`extension-quote-line-${item.lineIndex}`} onClick={() => { setSelected([item.lineIndex]); }} className="min-h-11 max-w-full rounded-xl border border-sky-100/25 bg-sky-100/[0.06] px-3 py-2 text-xs font-medium text-sky-100 transition hover:bg-sky-100/[0.1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-100 disabled:opacity-40">Select this</button>
            </div><details key={JSON.stringify([days, returnTime, selectedIndexes])} className="mt-1 text-xs text-sky-100/85">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-100">Replacement options <span aria-hidden="true">⌄</span></summary>
              {replacementOptions(item.lineIndex, item.title)}
            </details></div>;
          })}</div>
        </div>}
        {liveQuote.unavailableItems?.length > 0 && <div data-testid="extension-unavailable-items" className="mt-2 rounded-xl border border-amber-200/15 bg-amber-100/[0.04] p-2.5">
          <p className="text-xs font-medium text-amber-100">Items not included in this quote</p>
          <div className="mt-2 space-y-2">{liveQuote.unavailableItems?.map(item => {
            const detail = state.items.find(row => row.index === item.lineIndex);
            return <div key={item.lineIndex} className="rounded-xl border border-white/[0.07] bg-black/15 p-2.5">
              <div><p className="text-xs text-white/75">{item.qty}× {rentalTitle(item.title)}</p><p className="text-[10px] text-amber-100/60">Return by {originalReturn(detail)}</p></div>
              {item.stockBlocked === true && <p role="status" className="mt-2 text-xs font-medium text-amber-100">Unavailable for these dates</p>}
              {item.stockBlocked === true ? replacementOptions(item.lineIndex, item.title) : <p role="status" className="mt-2 text-xs text-white/60">We couldn’t check this item. Please ask the team for help.</p>}
            </div>;
          })}</div>
        </div>}
      </div> : <div role="status" className="rounded-xl border border-amber-200/10 bg-amber-100/[0.035] p-3 text-xs text-amber-100/75">
        <p>{liveQuote.reason} Items not included in an extension stay due at their original return time. You can message the team below.</p>
        {liveQuote.unavailableItems?.length > 0 && <div className="mt-3 space-y-2">{liveQuote.unavailableItems.map(item => {
          const detail = state.items.find(row => row.index === item.lineIndex);
          return <div key={item.lineIndex} className="rounded-xl border border-white/[0.07] bg-black/15 p-2.5">
            <div><span>{item.qty}× {rentalTitle(item.title)} · due {originalReturn(detail)}</span></div>
            {item.stockBlocked === true && <p role="status" className="mt-2 text-xs font-medium text-amber-100">Unavailable for these dates</p>}
            {item.stockBlocked === true ? replacementOptions(item.lineIndex, item.title) : <p role="status" className="mt-2 text-xs text-white/60">We couldn’t check this item. Please ask the team for help.</p>}
          </div>;
        })}</div>}
      </div>}
      {creditAvailable && liveQuote && <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-emerald-200/15 bg-emerald-200/[.04] p-2.5 text-[11px] text-white/70"><input type="checkbox" data-testid="extension-use-credit" checked={useAccountCredit} disabled={busy} onChange={event=>{setUseAccountCredit(event.target.checked);}} className="mt-0.5 accent-emerald-300"/><span>Use account credit · up to {formatGbp(Math.min(liveQuote.availableAccountCreditPence,Math.round(liveQuote.priceDelta*100))/100)}. {useAccountCredit?`Card payment after approval: ${formatGbp(Math.max(0,Math.round(liveQuote.priceDelta*100)-Math.min(liveQuote.availableAccountCreditPence,Math.round(liveQuote.priceDelta*100)))/100)}.`:"You choose whether to use it; credit is reserved only if this request is sent."}</span></label>}
      </fieldset>
      {alternativesReadFailed && <div className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs text-amber-100">
        <p role="status">Couldn’t load replacement options. Return times stay the same.</p>
        <button type="button" data-testid="extension-retry-alternatives" disabled={busy} onClick={() => setAlternativesRefreshKey(Date.now())} className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">Retry replacement options</button>
      </div>}
      {quoteReadFailed && !unconfirmedRequest && <div className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs text-amber-100">
        <p role="status">Couldn’t check extension availability. Your choices are still here.</p>
        <button type="button" data-testid="extension-retry-quote" onClick={() => setRefreshKey(Date.now())} className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Retry availability</button>
      </div>}
      <p className="text-[10px] leading-snug text-white/45">No charge yet · team approval, then payment if needed · member savings included.</p>
      {state.locked && !unconfirmedRequest && <p role="status" className="text-xs text-amber-100/75">Another rental change is in progress. Try again when it finishes.</p>}
      <button data-testid="extension-send-request" aria-disabled={busy || undefined} disabled={!busy && !unconfirmedRequest && (state.locked || !eligible || !liveQuote?.available || !!liveQuote.selectionConflictItems?.length || !returnTime)} className="min-h-11 max-w-full rounded-xl border border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-wait aria-disabled:opacity-65">{busy ? "Sending…" : unconfirmedRequest ? "Retry same request" : liveQuote?.selectionConflictItems?.length ? "Change item selection" : liveQuote?.unavailableItems?.length ? "Request extension for available items" : "Send extension request"}</button>
    </form>}
    {error && <p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}
    {notice && <p ref={requestReceiptRef} data-testid="extension-request-receipt" tabIndex={-1} role="status" className="mt-3 rounded text-xs leading-relaxed text-sky-100/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{notice}</p>}
  </section>;
}

function ExtensionRefundRecovery({ token, requestId, originalRefundId }: { token:string; requestId:string; originalRefundId:string|null }) {
  const confirm = useAction(api.rentalExtensionPayments.confirmReplacementRefund);
  const [replacement, setReplacement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function check() {
    if (busy || !/^re_[A-Za-z0-9_]{1,200}$/.test(replacement.trim())) return;
    setBusy(true); setError("");
    try { await confirm({ token, requestId:requestId as any, refundId:replacement.trim() }); setDone(true); }
    catch (failure) { setError(renterFacingError(failure, "Unable to confirm this refund. Review it in Stripe and try again.")); }
    finally { setBusy(false); }
  }
  return <details data-testid="extension-refund-recovery" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[0.05] p-3 text-xs text-white/75">
    <summary className="cursor-pointer font-medium text-amber-100">Refund needs attention</summary>
    <p className="mt-2 leading-relaxed">Enter an already-completed Stripe refund. This only checks it; no money is sent.</p>
    {originalRefundId && <p className="mt-2 break-all text-white/50">Original refund: {originalRefundId}</p>}
    <label className="mt-3 block text-white/70">Completed replacement refund ID<input data-testid="extension-refund-id" value={replacement} onChange={event => { setReplacement(event.target.value); setError(""); }} maxLength={203} autoComplete="off" placeholder="re_…" className="mt-1 block min-h-11 w-full rounded-lg border border-white/15 bg-black/25 px-3 text-white" /></label>
    <button type="button" data-testid="extension-refund-confirm" disabled={busy || done || !/^re_[A-Za-z0-9_]{1,200}$/.test(replacement.trim())} onClick={() => void check()} className="mt-2 min-h-11 w-full rounded-lg border border-amber-100/25 bg-amber-100/10 px-3 font-medium text-amber-50 disabled:opacity-40">{busy ? "Checking Stripe…" : done ? "Refund confirmed" : "Check refund in Stripe"}</button>
    {error && <p role="alert" className="mt-2 text-amber-100">{error}</p>}
  </details>;
}

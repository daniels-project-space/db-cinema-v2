"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";
import { renterFacingError } from "@/lib/renterFacingError";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { SmartImage } from "@/components/SmartImage";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { DELIVERY_SCOPE_NOTE } from "../../../shared/deliveryScope";
import { postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import { dateLabel } from "../../../shared/rentalWindow";
import { checkoutActionOutcomeUnknown } from "../../../shared/checkoutQuoteError";
import { rentalTitle } from "@/lib/rentalPresentation";
import { ChatAperture } from "./ChatAperture";
import styles from "./RentalDeliveryQuoteApproval.module.css";

const deliverySurface = "renter-chat-glass relative isolate min-w-0 overflow-visible rounded-[22px] p-3 sm:p-4";
const quoteSurface = `${styles.surface} @container relative isolate min-w-0 overflow-visible rounded-[22px] p-3.5 sm:rounded-[28px] sm:p-6`;
const quoteClosed = (status: string) => ["paid", "declined", "expired", "failed"].includes(status);
const deliveryActionOutcomeUnknown = (error: unknown) => checkoutActionOutcomeUnknown(error) ||
  (error instanceof Error && /failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(error.message));
const deliveryQuoteDeadline = (quote: { status: string; hasPaymentSession?: boolean; checkoutExpiresAt?: number; expiresAt: number }) =>
  quote.status === "checkout_open" && quote.hasPaymentSession ? quote.checkoutExpiresAt ?? quote.expiresAt : quote.expiresAt;
const deliveryGlyphs = {
  courier: "M3 6h11v10H3zM14 9h4l3 3v4h-7zM7 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4ZM18 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4Z",
  timing: "M12 7v5l3.5 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  care: "M12 3 4.5 6v5.5c0 4.3 2.8 7.3 7.5 9.5 4.7-2.2 7.5-5.2 7.5-9.5V6L12 3Z",
  terms: "M6 3.5h8l4 4v13H6zM14 3.5v5h4M9 12h6m-6 4h6",
};

function DeliveryGlyph({ name }: { name: keyof typeof deliveryGlyphs }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0 text-[#f1cb91]"><path d={deliveryGlyphs[name]} /></svg>;
}

function rentalDateRange(start: unknown, end: unknown) {
  if (typeof start !== "number" || typeof end !== "number") return null;
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  try {
    const first = dateLabel(start);
    const last = dateLabel(end);
    if (last < first) return null;
    return first === last ? formatter.format(first) : formatter.formatRange(first, last);
  } catch {
    return null;
  }
}

function courierDayGroups(items: readonly { start: number; end: number; title: string; qty: number | null }[], date: "start" | "end") {
  const days = new Map<number, (typeof items)[number][]>();
  for (const item of items) {
    try {
      const day = dateLabel(item[date]);
      const group = days.get(day);
      if (group) group.push(item);
      else days.set(day, [item]);
    }
    catch { return []; }
  }
  return [...days].sort(([a], [b]) => a - b).flatMap(([day, items]) => {
    const label = rentalDateRange(day, day);
    return label ? [{ label, items }] : [];
  });
}

type DeliveryQuoteProps = { token: string; quoteId: string; bookingId?: string; onReply?: () => void; onViewHandover?: () => void };

export function RentalDeliveryQuoteApproval(props: DeliveryQuoteProps) {
  return <RentalDeliveryQuoteForQuote key={JSON.stringify([props.token, props.quoteId, props.bookingId])} {...props} />;
}

function RentalDeliveryQuoteForQuote({ token, quoteId, bookingId, onReply, onViewHandover }: DeliveryQuoteProps) {
  const termsHeadingId = useId();
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: quote, failed: quoteQueryFailed } = useOptionalConvexQuery(api.rentalDeliveryState.customerQuote, {
    token, id: quoteId as any, ...(bookingId ? { bookingId: bookingId as any } : {}), ...(readAttempt ? { readAttempt } : {}),
  });
  const quoteReadTimedOut = useChatReadTimeout(quote === undefined && !quoteQueryFailed ? JSON.stringify([token, quoteId, readAttempt]) : null);
  const quoteReadFailed = quoteQueryFailed || quoteReadTimedOut;
  const restoreQuoteFocus = useRef(false);
  const quoteHeading = useRef<HTMLHeadingElement>(null);
  const quoteStage = useRef<HTMLParagraphElement>(null);
  const focusedDecision = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (quote === undefined || !restoreQuoteFocus.current) return;
    restoreQuoteFocus.current = false;
    if (document.activeElement === document.body) quoteHeading.current?.focus();
  }, [quote]);
  const accept = useAction(api.rentalDelivery.accept);
  const decline = useAction(api.rentalDelivery.decline);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [useAccountCredit, setUseAccountCredit] = useState(false);
  const [submittedCreditChoice, setSubmittedCreditChoice] = useState<boolean | null>(null);
  const [pendingAction, setPendingAction] = useState<"accept" | "decline" | null>(null);
  const busy = pendingAction !== null;
  useLayoutEffect(() => {
    const control = focusedDecision.current;
    if (!control || busy) return;
    focusedDecision.current = null;
    if (document.activeElement !== document.body) return;
    // Buttons may lose focus when temporarily disabled or disappear when the
    // quote moves to its next stage. Leave any new focus chosen by the renter.
    if (control.isConnected && !control.disabled) control.focus();
    else (quoteStage.current ?? quoteHeading.current)?.focus();
  });
  function rememberDecisionFocus(event: MouseEvent<HTMLButtonElement>) {
    if (document.activeElement === event.currentTarget) focusedDecision.current = event.currentTarget;
  }
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [unconfirmedDecline, setUnconfirmedDecline] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentReview, setPaymentReview] = useState(false);
  const [paymentWindowEnded, setPaymentWindowEnded] = useState(false);
  const [clock, setClock] = useState<{ id: string; token: string; serverNow: number; observedAt: number; observedWallAt: number } | null>(null);
  const latestClock = useRef(clock);
  latestClock.current = clock;
  const [, setTick] = useState(0);
  const actionPending = useRef(false);
  const acceptanceAttempt = useRef(0);
  const declineAttempt = useRef(0);
  const active = useRef(true);
  const latestQuote = useRef(quote);
  latestQuote.current = quote;
  const messageTeam = onReply && <button type="button" data-testid="delivery-quote-message-team" onClick={onReply} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5a7.5 7.5 0 1 1 13.5-4Z"/><path d="M9 10.5h7m-7 3h4"/></svg>
    Message the team
  </button>;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!quote || !Number.isFinite(quote.serverNow)) { setClock(null); return; }
    setClock({ id: quoteId, token, serverNow: quote.serverNow, observedAt: performance.now(), observedWallAt: Date.now() });
  }, [quote?.serverNow, quoteId, token]);
  const quoteDeadline = quote && !quote.historical ? deliveryQuoteDeadline(quote) : null;
  useEffect(() => {
    if (quoteDeadline === null || !clock || clock.id !== quoteId || clock.token !== token) return;
    const refresh = () => setTick(value => value + 1);
    refresh();
    const remaining = quoteDeadline - conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now());
    const timer = remaining > 0 ? window.setTimeout(refresh, Math.min(remaining + 25, 2147483647)) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [quoteDeadline, clock, quoteId, token]);
  if (quoteReadFailed || (readAttempt > 0 && quote === undefined)) return <section aria-label="Delivery quote status" className={`mt-3 ${deliverySurface}`}>
    <h3 className="font-semibold text-white">Delivery quote</h3>
    <p role="status" className="mt-1 text-sm leading-relaxed text-white/75">{quoteReadFailed ? "Couldn’t load this delivery quote." : "Checking the current delivery quote…"}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-testid="delivery-quote-read-retry" aria-disabled={!quoteReadFailed} onClick={event => {
        if (!quoteReadFailed) return;
        restoreQuoteFocus.current = document.activeElement === event.currentTarget;
        setReadAttempt(value => value + 1);
      }} className="mt-3 min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{quoteReadFailed ? "Retry quote check" : "Checking quote…"}</button>
      {messageTeam}
    </div>
  </section>;
  if (quote === undefined) return <p role="status" className="mt-3 text-xs text-white/50">Loading delivery quote…</p>;
  if (quote === null) return <section aria-label="Delivery quote unavailable" className={`mt-3 ${deliverySurface}`}>
    <h3 ref={quoteHeading} tabIndex={-1} className="rounded font-semibold text-white focus:outline focus:outline-2 focus:outline-amber-100">Delivery quote</h3>
    <p role="status" className="mt-1 text-sm leading-relaxed text-white/75">This delivery quote is unavailable.{!onReply && " Please ask the team for help in this chat."}</p>
    {messageTeam}
  </section>;
  if (quote.historical) return <section data-testid="delivery-quote-historical" className="mt-3 rounded-2xl border border-white/15 bg-white/[.035] p-4 text-sm text-white/75"><h3 ref={quoteHeading} tabIndex={-1} className="rounded font-semibold text-white focus:outline focus:outline-2 focus:outline-amber-100">Past delivery update</h3><p className="mt-1">{quote.paymentReviewRequired ? "This past payment needs checking. Contact the team before paying again." : "This delivery quote was accepted and settled. Check your rental details for current arrangements."}</p>{quote.paymentReviewRequired && messageTeam}</section>;
  const readClock = () => {
    const observed = latestClock.current;
    return observed && observed.id === quoteId && observed.token === token
      ? conservativeServerTime(observed.serverNow, observed.observedAt, observed.observedWallAt, performance.now(), Date.now())
      : null;
  };
  const now = readClock();
  function deadlineOpen(deadline: number | null) {
    const time = readClock();
    return time !== null && deadline !== null && Number.isSafeInteger(deadline) && deadline > time;
  }
  const queryClosed = quoteClosed(quote.status);
  const resultCurrent = !queryClosed && !quote.stale;
  const actionError = resultCurrent ? error : "";
  const confirmedLocally = complete && resultCurrent && !quote.paymentReviewRequired;
  const declinedLocally = declined && resultCurrent;
  const reviewingPayment = (quote.status === "paid" || !queryClosed) && (!!quote.paymentReviewRequired || paymentReview && resultCurrent);
  const processing = paymentProcessing && resultCurrent && !reviewingPayment;
  const confirmedPayment = quote.status === "paid" && !reviewingPayment;
  const checkingDeadline = now === null && !processing && !["paid", "declined", "expired", "failed"].includes(quote.status);
  const deadlineElapsed = now !== null && !deadlineOpen(quoteDeadline);
  const paymentStarted = quote.status === "checkout_open" || quote.status === "creating_checkout" || submittedCreditChoice !== null || pendingAction === "accept" || paymentWindowEnded;
  const awaitingPaymentResult = !queryClosed && deadlineElapsed && paymentStarted && !confirmedLocally && !declinedLocally;
  const expired = quote.status === "expired" || quote.status === "failed" || (quote.status === "awaiting_acceptance" && deadlineElapsed && !awaitingPaymentResult);
  const legs = quote.deliveryLegs === "one_way" ? "One-way delivery" : quote.deliveryLegs === "collection_only" ? "Return collection" : "Delivery and collection";
  const quotedCardDuePence = (quote as { cardDuePence?: number }).cardDuePence ?? quote.amountPence;
  const acceptedCreditChoice = quote.useAccountCredit;
  const deliveryTermsVersion = typeof quote.termsVersion === "string" ? quote.termsVersion.split("+")[0] : DELIVERY_TERMS_VERSION;
  const maximumCreditPence = Math.min(quote.availableAccountCreditPence ?? 0, quote.amountPence);
  const creditEstimatePence = useAccountCredit ? maximumCreditPence : 0;
  const cardDuePence = Math.max(0, quote.amountPence - creditEstimatePence);
  const statusLabel = reviewingPayment ? "Payment under review" : confirmedLocally || confirmedPayment ? "Confirmed" : quote.status === "failed" ? "Payment failed" : declinedLocally || quote.status === "declined" ? "Declined" : processing ? "Payment processing" : awaitingPaymentResult ? "Checking payment status" : quote.stale ? "Rental changed" : checkingDeadline ? "Checking deadline" : expired ? "Quote expired" : quote.status === "awaiting_acceptance" ? "Review your quote" : quote.status === "checkout_open" ? "Payment due" : quote.status === "creating_checkout" ? "Preparing payment" : "Delivery update";
  const deliveryItems = Array.isArray(quote.items) ? quote.items : [];
  const itemDateRanges = deliveryItems.map(item => rentalDateRange(item.start, item.end));
  const itemTimes = deliveryItems.map((item, index) => {
    if (!itemDateRanges[index] || !item.pickupTime && !item.returnTime) return [];
    const pickup = rentalHandoverLabel({ lineItems: [item] }, "pickup");
    const returned = rentalHandoverLabel({ lineItems: [item] }, "return");
    return [
      item.pickupTime ? `Start ${pickup === "Time to confirm" ? "to confirm" : pickup}` : null,
      item.returnTime ? `Return ${returned === "Time to confirm" ? "to confirm" : returned}` : null,
    ].filter(Boolean);
  });
  const sharedRentalDates = itemDateRanges.length && itemDateRanges[0] && itemDateRanges.every((range: string | null) => range === itemDateRanges[0]) ? itemDateRanges[0] : null;
  const hasValidItemDates = itemDateRanges.every(Boolean);
  // Group each courier leg by the booked day. The team confirms courier times separately.
  const courierDates = quote.stale || !hasValidItemDates || declinedLocally || expired ||
    (queryClosed && quote.status !== "paid") ? [] : [
    { label: "Delivery", dates: quote.deliveryLegs !== "collection_only" ? courierDayGroups(deliveryItems, "start") : [] },
    { label: "Collection", dates: quote.deliveryLegs !== "one_way" ? courierDayGroups(deliveryItems, "end") : [] },
  ].filter(row => row.dates.length > 0);
  const postcode = typeof quote.deliveryAddress === "string" ? postcodeFromAddress(quote.deliveryAddress) : "";
  const deliveryPostcode = postcode ? `${postcode.slice(0, -3)} ${postcode.slice(-3)}` : null;
  const showingAcceptance = quote.status === "awaiting_acceptance" && !quote.stale && !checkingDeadline && !deadlineElapsed && !complete && !declined && !processing && !reviewingPayment;
  const declineNeedsChecking = unconfirmedDecline && showingAcceptance;
  const paymentChoiceLocked = busy || submittedCreditChoice !== null || declineNeedsChecking;
  const canResumePayment = !quote.stale && !checkingDeadline && !deadlineElapsed && !expired && !complete && !processing && !reviewingPayment
    && (quote.status === "creating_checkout" || (quote.status === "checkout_open" && quote.hasPaymentSession));
  const collectionOnly = quote.deliveryLegs === "collection_only";
  const serviceName = collectionOnly ? "Collection" : "Delivery";
  const serviceDescription = quote.deliveryLegs === "one_way"
    ? "Courier delivery. Return details are shown in your rental conversation."
    : quote.deliveryLegs === "collection_only" ? "Courier collection on return." : "Courier delivery and collection.";
  async function proceed(resume = false) {
    if (busy || actionPending.current || (resume ? !canResumePayment : !showingAcceptance || !termsAccepted || declineNeedsChecking)) return;
    if (!deadlineOpen(quoteDeadline)) { setTick(value => value + 1); return; }
    actionPending.current = true; setPendingAction("accept");
    const attempt = ++acceptanceAttempt.current;
    setError("");
    const creditChoice = resume ? acceptedCreditChoice : submittedCreditChoice ?? useAccountCredit;
    const request = Promise.resolve().then(() => accept({ token, id: quoteId as any, accepted: true, useAccountCredit: creditChoice }));
    try {
      const result = await withActionDeadline(
        request,
        "Delivery acceptance timed out",
      );
      if (!active.current) return;
      const currentQuote = latestQuote.current;
      if (!currentQuote) {
        setSubmittedCreditChoice(creditChoice);
        setError("We couldn’t check the updated delivery quote. Retry with the same payment choice.");
        return;
      }
      if (currentQuote.stale || currentQuote.historical || currentQuote.paymentReviewRequired || quoteClosed(currentQuote.status)) return;
      if (result?.url) {
        if (!deadlineOpen(deliveryQuoteDeadline(currentQuote))) {
          setPaymentWindowEnded(true);
          setTick(value => value + 1);
          return;
        }
        const paymentUrl = approvedStripeCheckoutUrl(result.url);
        if (!paymentUrl) throw Error("The secure payment link could not be verified. Please ask us for a fresh quote.");
        window.location.assign(paymentUrl);
      }
      else if (result?.paid) setComplete(true);
      else if (result?.review) setPaymentReview(true);
      else if (result?.processing) setPaymentProcessing(true);
      else setPaymentReview(true);
    } catch (e: any) {
      const currentQuote = latestQuote.current;
      if (active.current && (!currentQuote || !currentQuote.historical && !currentQuote.stale && !quoteClosed(currentQuote.status))) {
        const uncertain = deliveryActionOutcomeUnknown(e);
        if (uncertain) {
          setSubmittedCreditChoice(creditChoice);
          setError("We couldn't check whether your choice was saved. Retry with the same payment choice.");
          void request.then(result => {
            if (!active.current || acceptanceAttempt.current !== attempt || result?.paid !== true || result.review) return;
            const latest = latestQuote.current;
            if (!latest || latest.stale || latest.historical || latest.paymentReviewRequired || quoteClosed(latest.status)) return;
            setSubmittedCreditChoice(null);
            setError("");
            setComplete(true);
          }, () => {});
        } else {
          setSubmittedCreditChoice(null);
          setError(renterFacingError(e, "We couldn't confirm delivery. If you've paid, contact the team before trying again."));
        }
      }
    } finally {
      actionPending.current = false; if (active.current) setPendingAction(null);
    }
  }
  async function passOnQuote() {
    if (!showingAcceptance || busy || actionPending.current || submittedCreditChoice !== null) return;
    if (!deadlineOpen(quoteDeadline)) { setTick(value => value + 1); return; }
    actionPending.current = true; setPendingAction("decline");
    const attempt = ++declineAttempt.current;
    setError("");
    try {
      const request = decline({ token, id: quoteId as any });
      void request.then(result => {
        if (!active.current || declineAttempt.current !== attempt || result?.ok !== true) return;
        const currentQuote = latestQuote.current;
        if (!currentQuote || currentQuote.stale || currentQuote.historical || currentQuote.status !== "awaiting_acceptance") return;
        setUnconfirmedDecline(false);
        setError("");
        setDeclined(true);
      }, () => {});
      const result = await withActionDeadline(request, "Delivery decline timed out");
      if (active.current && (result?.ok !== true || !latestQuote.current)) {
        setUnconfirmedDecline(true);
        setError("We couldn't confirm whether the quote was declined. Retry the decline or message the team.");
      }
    } catch (e: any) {
      const currentQuote = latestQuote.current;
      if (active.current && (!currentQuote || !currentQuote.historical && !currentQuote.stale && !quoteClosed(currentQuote.status))) {
        const uncertain = deliveryActionOutcomeUnknown(e);
        if (uncertain) setUnconfirmedDecline(true);
        setError(uncertain ? "We couldn't confirm whether the quote was declined. Retry the decline or message the team."
          : renterFacingError(e, "We couldn't confirm whether the quote was declined. Check its status before trying again."));
      }
    } finally {
      actionPending.current = false; if (active.current) setPendingAction(null);
    }
  }
  return (
    <div data-testid="rental-delivery-quote-card" className="relative mt-3 w-full min-w-0 max-w-[min(100%,60rem)] space-y-3 overflow-x-clip text-sm text-white sm:space-y-4">
      <section aria-label={`${serviceName} quote`} data-testid="delivery-quote-summary-panel" className={quoteSurface}>
      <header className={styles.quoteHeading}>
        <div data-testid="delivery-card-aperture" className={styles.aperture}><ChatAperture compact /></div>
        <h3 ref={quoteHeading} tabIndex={-1} className={`${styles.ribbon} focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100`}>{serviceName} quote</h3>
        <p className={styles.quoteTitle}>{legs}</p>
      </header>
      <div className="rounded-[18px] border border-[#e5c18a]/35 bg-[radial-gradient(ellipse_at_90%_105%,#e4ad6452,transparent_54%),linear-gradient(125deg,#ffffff13,#ffffff06_55%,#c88f4920)] p-3 shadow-[inset_0_1px_0_#fff3d42b,0_8px_24px_#09080555] sm:p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 @min-[520px]:flex-nowrap @min-[520px]:gap-4">
          {deliveryPostcode && <div data-testid="delivery-quote-postcode" className="flex w-full min-w-0 items-center gap-2 border-b border-white/15 pb-3 text-sm font-semibold text-white @min-[520px]:w-auto @min-[520px]:border-b-0 @min-[520px]:border-r @min-[520px]:border-white/20 @min-[520px]:pb-0 @min-[520px]:pr-5 @min-[520px]:text-base"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0 text-[#f1cb91]"><path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/></svg><span>{deliveryPostcode}</span></div>}
          <div className="min-w-0 flex-1"><p ref={quoteStage} tabIndex={-1} data-testid="delivery-quote-stage" role="status" aria-atomic="true" className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-100/35 bg-black/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100/90 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100"><span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-200 shadow-[0_0_8px_rgba(249,201,127,.7)]" /><span className="min-w-0 [overflow-wrap:anywhere]">{statusLabel}</span></p></div>
          <div className="max-w-full shrink-0 border-l border-white/15 pl-2 @min-[520px]:pl-4"><span className="block text-[10px] font-semibold tracking-[.06em] text-[#f6d79e]/85">{serviceName} price</span><strong data-testid="delivery-quote-price" className="block break-all text-[clamp(22px,6cqw,36px)] font-semibold leading-tight tracking-tight text-[#fff0c8] tabular-nums">{formatGbp(quote.amountPence / 100)}</strong></div>
        </div>
        {awaitingPaymentResult && !processing && !reviewingPayment && <p data-testid="delivery-payment-awaiting-result" className="mt-3 border-t border-white/15 pt-2.5 text-xs leading-relaxed text-amber-100">The payment window ended. Wait for the result of this payment before trying again.</p>}
        <div data-testid="delivery-quote-courier-address" className="mt-3 border-t border-white/15 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-200/70">{quote.deliveryLegs === "collection_only" ? "Collection address" : "Delivery address"}</p>
          <p className="mt-1 break-words text-sm leading-relaxed text-white/90 [overflow-wrap:anywhere]">{quote.deliveryAddress}</p>
        </div>
      </div>
      {courierDates.length > 0 && <dl data-testid="delivery-quote-courier-dates" className="mt-3 divide-y divide-white/10 border-y border-white/10 py-1.5 @min-[520px]:mt-4" aria-label="Courier dates">
        {courierDates.map(({ label, dates }) => <div key={label} className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 gap-y-0.5 py-2 @min-[440px]:grid-cols-[20px_8rem_minmax(0,1fr)] @min-[440px]:gap-x-3">
          <DeliveryGlyph name="timing" />
          <dt className="font-semibold text-white/90">{label} {dates.length === 1 ? "date" : "dates"}</dt>
          <dd className="col-start-2 min-w-0 text-white/75 @min-[440px]:col-start-auto">
            {dates.map(date => date.label).join(" · ")}
            {dates.length > 1 && <details className="mt-1 text-xs">
              <summary className="min-h-11 cursor-pointer content-center rounded-sm font-medium text-amber-100/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{label === "Delivery" ? "Items by delivery date" : "Items by collection date"}</summary>
              <ul className="space-y-2 pb-2">
                {dates.map(date => <li key={date.label} className="rounded-lg border border-white/10 bg-black/15 px-2.5 py-2">
                  <p className="font-semibold text-white/85">{date.label}</p>
                  <ul className="mt-1 space-y-1">
                    {date.items.map((item, index) => <li key={index} className="break-words [overflow-wrap:anywhere]">{rentalTitle(item.title)}{item.qty != null && item.qty > 1 ? ` ×${item.qty}` : ""}</li>)}
                  </ul>
                </li>)}
              </ul>
            </details>}
          </dd>
        </div>)}
      </dl>}
      {sharedRentalDates && (quote.deliveryLegs !== "round_trip" || quote.stale) && <div data-testid="delivery-quote-shared-dates" className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-white/65"><span className="font-semibold text-white/80">Rental dates</span><span>{sharedRentalDates}</span></div>}
      {deliveryItems.length > 0 && <><h4 className="mt-5 text-base font-semibold tracking-tight text-white/90 @min-[520px]:text-lg">Items in this rental</h4><div data-testid="delivery-quote-listings" className={styles.listingGallery} aria-label="Items included in this delivery">
        {deliveryItems.map((item, index) => <article key={`${item.title}-${index}`} className={styles.listingTile} data-has-photo={item.imageSources?.length ? "true" : undefined}>
          {item.imageSources?.length > 0 && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className={styles.listingPhoto} />}
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold leading-snug text-white/90 sm:text-lg">{rentalTitle(item.title)}</p>
            {item.qty != null ? <p className="mt-1.5 inline-flex rounded-full border border-[#e5c18a]/25 bg-[#e5c18a]/[.08] px-2.5 py-0.5 text-xs font-medium text-[#f1cb91]">×{item.qty} {item.qty === 1 ? "item" : "items"}</p> : <p className="mt-1 text-xs leading-snug text-amber-100/75">Quantity unavailable</p>}
            {!sharedRentalDates && itemDateRanges[index] && <p className="mt-1.5 text-xs leading-snug text-white/65">Rental dates · {itemDateRanges[index]}</p>}
            {itemTimes[index].length > 0 && <p className="mt-1 text-xs leading-snug text-white/65">Rental schedule · {itemTimes[index].join(" · ")} London time</p>}
          </div>
        </article>)}
      </div></>}
      {!showingAcceptance && !queryClosed && itemTimes.some(times => times.length > 0) && <p className="mt-2 text-xs leading-relaxed text-white/55">Courier timing will be confirmed by the team.</p>}
      {quote.discountPence > 0 && <p className="mt-1 text-emerald-200/85">Member saving: {formatGbp(quote.discountPence / 100)}{quote.isStudioBenefit ? " · monthly Studio delivery benefit" : ""}</p>}
      {quote.creditAppliedPence > 0 && <p data-testid="delivery-credit-status" className="mt-1 text-emerald-200/85">{confirmedLocally || confirmedPayment ? `Account credit used: ${formatGbp(quote.creditAppliedPence / 100)}` : quote.status === "failed" ? `Account credit released: ${formatGbp(quote.creditAppliedPence / 100)}` : queryClosed ? "Check your account credit balance for the current amount." : `Account credit reserved: ${formatGbp(quote.creditAppliedPence / 100)} · card due: ${formatGbp(quotedCardDuePence / 100)}`}</p>}
      {confirmedPayment && <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-emerald-200">{serviceName} is confirmed.</p>
        {onViewHandover && <button type="button" data-testid="delivery-quote-view-handover" onClick={onViewHandover} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-200/20 bg-emerald-200/[.07] px-3 py-2 text-left text-xs font-semibold text-emerald-100 hover:bg-emerald-200/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100">View delivery and return details <span aria-hidden="true">↑</span></button>}
      </div>}
      {(quote.status === "declined" || declinedLocally) && <p className="mt-3 text-white/65">Quote declined · this quote made no changes to your rental.</p>}
      {confirmedLocally && <p className="mt-3 text-emerald-200">{serviceName} is confirmed. Your delivery terms are accepted.</p>}
      {processing && <p role="status" data-testid="delivery-payment-processing" className="mt-3 rounded-lg border border-sky-100/10 bg-black/15 px-2.5 py-2 text-[11px] leading-relaxed text-white/70">Stripe is processing this payment. {serviceName} remains unconfirmed until payment succeeds.</p>}
      {reviewingPayment && <p role="status" data-testid="delivery-payment-review" className="mt-3 rounded-lg border border-amber-100/20 bg-black/15 px-2.5 py-2 text-[11px] leading-relaxed text-amber-100">Your payment needs checking. {serviceName} is not confirmed yet.{!onReply && " Please contact the team in this chat."}</p>}
      {canResumePayment && <button type="button" data-testid="delivery-quote-payment-link" onClick={event => { rememberDecisionFocus(event); void proceed(true); }} disabled={busy} className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-sky-100/20 bg-sky-100/[.09] px-4 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-100 disabled:opacity-40">{busy ? "Checking payment…" : `Continue to secure payment · ${formatGbp(quotedCardDuePence / 100)}`}</button>}
      {quote.status === "failed" ? <p className="mt-3 text-amber-100/80">This quote made no changes to your rental. Ask the team for a fresh quote.</p> : expired && !checkingDeadline && !quote.stale && <p className="mt-3 text-amber-100/80">This quote is no longer current. Ask the rental team for a fresh quote.</p>}
      {quote.stale && !awaitingPaymentResult && <p role="status" className="mt-3 text-amber-100/80">Your rental changed. Please ask the team to check this delivery quote before paying.</p>}
      {(reviewingPayment || awaitingPaymentResult || quote.stale || quote.status === "failed" || expired && !checkingDeadline) && messageTeam}
      </section>
      <section aria-labelledby={termsHeadingId} data-testid="delivery-terms-review" className={quoteSurface}>
        <header className={styles.decisionHeading}>
          <span className={styles.ribbon}>Delivery policy</span>
          <h4 id={termsHeadingId} className={styles.termsHeading}>{showingAcceptance ? "Before you accept" : "Delivery terms"}</h4>
        </header>
        <p className="mt-2 text-sm leading-relaxed text-white/80 @min-[520px]:text-base">{quote.deliveryLegs === "collection_only" ? "The courier collects packed gear." : DELIVERY_SCOPE_NOTE}</p>
        <a data-testid="delivery-terms-link" href={`/legal/delivery-disclaimer?version=${encodeURIComponent(deliveryTermsVersion)}`} target="_blank" rel="noopener noreferrer" className={styles.termsLink}>Read full delivery terms <span aria-hidden="true">↗</span></a>
        <details className="w-full min-w-0 max-w-full border-t border-white/10">
          <summary className="min-h-11 cursor-pointer content-center rounded-lg text-xs font-medium text-white/75 marker:text-amber-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Your quote terms</summary>
          <p data-testid="delivery-quote-terms-copy" className="min-w-0 max-w-full pb-3 text-xs leading-relaxed text-white/70 break-words [overflow-wrap:anywhere]">{quote.termsText}</p>
        </details>
      </section>
      {showingAcceptance && <section aria-label="Review and accept delivery terms" data-testid="delivery-quote-consent-panel" className={quoteSurface}>
        <header className={styles.decisionHeading}>
          <span className={styles.ribbon}>Confirm delivery</span>
          <h4 className={styles.termsHeading}>
            <span data-testid="delivery-terms-aperture" aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center @min-[520px]:h-10 @min-[520px]:w-10"><DeliveryGlyph name="terms" /></span>
            <span className="min-w-0 break-words">Accept this quote</span>
          </h4>
        </header>
        <dl className="mt-3 divide-y divide-white/10 rounded-[14px] border border-white/15 bg-gradient-to-br from-white/[.07] to-white/[.02] px-3 text-xs shadow-[inset_0_1px_rgba(255,255,255,.06)] @min-[520px]:mt-4 @min-[520px]:px-4 @min-[520px]:text-sm">
          {([
            ["courier", "Service", serviceDescription],
            ["timing", "Timing", "Courier timing will be confirmed by the team."],
            ["care", "Care", "Return each item in its supplied case."],
          ] as const).map(([glyph, label, detail]) => <div key={glyph} className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 gap-y-0.5 py-2 leading-relaxed @min-[260px]:grid-cols-[20px_3.4rem_minmax(0,1fr)] @min-[520px]:grid-cols-[20px_6rem_minmax(0,1fr)] @min-[520px]:gap-x-3 @min-[520px]:py-2.5">
            <DeliveryGlyph name={glyph} /><dt className="font-semibold text-white/90">{label}</dt><dd className="col-start-2 min-w-0 text-white/75 [overflow-wrap:anywhere] @min-[260px]:col-start-auto">{detail}</dd>
          </div>)}
        </dl>
        {(maximumCreditPence > 0 || useAccountCredit) && quote.amountPence > 0 && <label data-testid="delivery-quote-account-credit" className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[14px] border border-emerald-200/20 bg-emerald-200/[.06] px-3 py-2.5 text-white/80 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-emerald-100">
          <input type="checkbox" checked={useAccountCredit} disabled={paymentChoiceLocked} onChange={e => setUseAccountCredit(e.target.checked)} className="h-4 w-4 shrink-0 accent-emerald-300" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-emerald-100">Use account credit</span>
              <span className="block text-xs tabular-nums">{maximumCreditPence > 0 ? `Apply ${useAccountCredit ? "" : "up to "}${formatGbp(maximumCreditPence / 100)}` : "No credit available"}</span>
            </span>
            {useAccountCredit && <span className="text-xs font-semibold tabular-nums text-white/85">Card due {formatGbp(cardDuePence / 100)}</span>}
          </span>
        </label>}
        {useAccountCredit && <p className="mt-1 text-[11px] leading-relaxed text-white/55">{maximumCreditPence > 0 ? "Your credit is checked again when you continue. If it has changed, you may need to pay the rest." : "Untick this option to pay by card."}</p>}
        <div data-testid="delivery-quote-confirm-panel" className="mt-3 border-t border-white/[.12] pt-3">
        <label data-testid="delivery-quote-terms" className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[14px] border border-white/15 bg-white/[.035] px-3 py-2 text-xs leading-relaxed text-white/85 @min-[520px]:text-sm">
          <span className="relative mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center">
            <input type="checkbox" checked={termsAccepted} disabled={paymentChoiceLocked} onChange={e => setTermsAccepted(e.target.checked)} className="peer absolute inset-0 h-6 w-6 appearance-none rounded-md border border-[#e9c999]/60 bg-black/25 shadow-[inset_0_1px_rgba(255,255,255,.08)] checked:border-[#edc47d] checked:bg-[#edc47d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50" />
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="pointer-events-none relative h-4 w-4 text-[#20170d] opacity-0 transition-opacity peer-checked:opacity-100"><path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <span>I accept these delivery terms and the {quote.deliveryLegs === "collection_only" ? "collection" : "delivery"} address shown in the quote.</span>
        </label>
        <button type="button" data-testid="delivery-quote-accept" onClick={event => { rememberDecisionFocus(event); void proceed(); }} disabled={!termsAccepted || busy || declineNeedsChecking} className={`${styles.primaryAction} mt-3 inline-flex w-full items-center justify-center rounded-xl px-4 py-2 text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100`}>
          {pendingAction === "accept" ? cardDuePence === 0 ? `Confirming ${serviceName.toLowerCase()}…` : "Preparing payment…" : submittedCreditChoice !== null ? `Retry ${serviceName.toLowerCase()} confirmation` : quote.amountPence === 0 ? `Accept included ${serviceName.toLowerCase()}` : cardDuePence === 0 ? "Accept & use account credit" : "Accept & continue to payment"}
        </button>
        <p className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-white/65"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#e8c080]"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/></svg><span>{cardDuePence > 0 ? `${serviceName} is confirmed after payment.` : `${serviceName} is confirmed when acceptance succeeds.`}</span></p>
        <button type="button" data-testid="delivery-quote-decline" onClick={event => { rememberDecisionFocus(event); void passOnQuote(); }} disabled={busy || submittedCreditChoice !== null} className="mt-1 inline-flex min-h-11 items-center rounded-lg px-1 py-2 text-xs font-medium text-white/70 underline decoration-white/35 underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">
          {pendingAction === "decline" ? "Declining quote…" : declineNeedsChecking ? "Retry decline" : `Decline this ${serviceName.toLowerCase()} quote`}
        </button>
        </div>
      </section>}
      {actionError && <p role="alert" className="mt-3 text-rose-200">{actionError}</p>}
      {actionError && (submittedCreditChoice !== null || declineNeedsChecking) && showingAcceptance && messageTeam}
    </div>
  );
}

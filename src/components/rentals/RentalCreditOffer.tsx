"use client";
import { useEffect, useRef, useState, type MouseEvent, type Ref } from "react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { isSetupIntentSecurityPolicy } from "../../../shared/rentalSecurity";
import { ChatAperture } from "./ChatAperture";
import { conservativeServerTime } from "@/lib/offerClock";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import styles from "./RentalCreditOffer.module.css";

function CreditOfferStatus({ testId, tone, children, onReply, onRetry, checking, statusRef }: { testId: string; tone: "approved" | "processing" | "unavailable"; children: string; onReply?: () => void; onRetry?: (event: MouseEvent<HTMLButtonElement>) => void; checking?: boolean; statusRef?: Ref<HTMLDivElement> }) {
  return <div data-testid={testId} className="mt-3 flex min-w-0 items-start gap-3 rounded-[20px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.14),transparent_48%),linear-gradient(145deg,rgba(41,42,44,.94),rgba(23,24,27,.96))] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.09),0_12px_32px_rgba(0,0,0,.2)] backdrop-blur-xl">
    <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${tone === "approved" ? "border-emerald-200/20 bg-emerald-200/[.07] text-emerald-100" : "border-amber-100/20 bg-amber-100/[.06] text-amber-100"}`}><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/>{tone === "approved" ? <path d="m8 12 2.5 2.5L16 9"/> : tone === "processing" ? <path d="M12 7v5l3 2"/> : <path d="M12 7v5m0 4h.01"/>}</svg></span>
    <div className="min-w-0">
      <div role="status" ref={statusRef} tabIndex={statusRef ? -1 : undefined} className="rounded-sm focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100">
        <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-white/55">Cancellation option</p>
        <p className="mt-1 break-words text-xs leading-relaxed text-white/85">{children}</p>
      </div>
      {onRetry && <button type="button" onClick={onRetry} aria-disabled={checking || undefined} className="mt-2 inline-flex min-h-11 max-w-full items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{checking ? "Checking credit offer…" : "Retry credit check"}</button>}
      {onReply && <button type="button" onClick={onReply} className="mt-2 inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5a7.5 7.5 0 1 1 13.5-4Z"/><path d="M9 10.5h7m-7 3h4"/></svg>
        Message the team
      </button>}
    </div>
  </div>;
}

type RentalCreditOfferProps = { token: string; offerId: string; bookingId?: string; reviewHref?: string; onReply?: () => void };

export function RentalCreditOffer(props: RentalCreditOfferProps) {
  return <RentalCreditOfferForScope key={JSON.stringify([props.token, props.offerId])} {...props} />;
}

function RentalCreditOfferForScope({ token, offerId, bookingId: expectedBookingId, reviewHref, onReply }: RentalCreditOfferProps) {
  const [readAttempt, setReadAttempt] = useState(0);
  const [unopenedReview, setUnopenedReview] = useState<{ token: string; offerId: string } | null>(null);
  const { data: offer, failed: offerQueryFailed } = useOptionalConvexQuery(api.rentalCreditOffers.get, {
    token,
    offerId: offerId as any,
    ...(readAttempt ? { readAttempt } : {}),
  });
  const readTimedOut = useChatReadTimeout(offer === undefined && !offerQueryFailed ? JSON.stringify([token, offerId, readAttempt]) : null);
  const offerReadFailed = offerQueryFailed || readTimedOut;
  const restoreFocus = useRef(false);
  const readFocus = useRef<HTMLDivElement>(null);
  const offerHeading = useRef<HTMLHeadingElement>(null);
  const [clock, setClock] = useState<{ id: string; token: string; serverNow: number; observedAt: number; observedWallAt: number } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!offer || typeof offer.serverNow !== "number" || !Number.isFinite(offer.serverNow)) { setClock(null); return; }
    setClock({ id: offerId, token, serverNow: offer.serverNow, observedAt: performance.now(), observedWallAt: Date.now() });
  }, [offerId, token, offer?.serverNow]);
  useEffect(() => {
    if (!clock || clock.id !== offerId || clock.token !== token || !offer || typeof offer.expiresAt !== "number" || !Number.isFinite(offer.expiresAt)) return;
    const refresh = () => setTick(value => value + 1);
    const remaining = offer.expiresAt - conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now());
    const timer = remaining > 0 ? window.setTimeout(refresh, Math.min(remaining + 25, 2147483647)) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => { if (timer !== undefined) window.clearTimeout(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [clock, offerId, token, offer?.expiresAt, tick]);
  useEffect(() => {
    if (offer === undefined || !restoreFocus.current) return;
    const target = offerHeading.current ?? readFocus.current;
    if (!target) return;
    if (document.activeElement === document.body) target.focus();
    restoreFocus.current = false;
  }, [offer, clock]);
  if (offerReadFailed || (readAttempt > 0 && offer === undefined)) return <CreditOfferStatus testId="rental-credit-offer-read-error" tone={offerReadFailed ? "unavailable" : "processing"} checking={!offerReadFailed} onRetry={event => {
    if (!offerReadFailed) return;
    restoreFocus.current = document.activeElement === event.currentTarget;
    setReadAttempt(attempt => attempt + 1);
  }}>{offerReadFailed ? "Couldn’t load your credit offer just now." : "Checking this option…"}</CreditOfferStatus>;
  if (offer === undefined) return <CreditOfferStatus testId="rental-credit-offer-loading" tone="processing">Checking this option…</CreditOfferStatus>;
  if (offer === null || (expectedBookingId && offer.bookingId !== expectedBookingId)) return <CreditOfferStatus testId="rental-credit-offer-unavailable" tone="unavailable" onReply={onReply} statusRef={readFocus}>This option is no longer available.</CreditOfferStatus>;
  if (offer.status === "accepted") return <CreditOfferStatus testId="rental-credit-offer-complete" tone="approved" statusRef={readFocus}>Your rental was cancelled and credit was issued to your account.</CreditOfferStatus>;
  if (offer.processing) return <CreditOfferStatus testId="rental-credit-offer-processing" tone="processing" statusRef={readFocus}>Your cancellation and credit are being processed. We’ll confirm when complete.</CreditOfferStatus>;
  const serverTime = clock?.id === offerId && clock.token === token ? conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) : null;
  const canReview = offer.eligible && offer.enabled && Number.isSafeInteger(offer.amountPence) && offer.amountPence > 0 &&
    Number.isFinite(offer.serverNow) && Number.isFinite(new Date(offer.expiresAt).getTime());
  if (!canReview || serverTime === null || serverTime >= offer.expiresAt) {
    const checking = canReview && serverTime === null;
    return <CreditOfferStatus testId="rental-credit-offer-unavailable" tone={checking ? "processing" : "unavailable"} onReply={checking ? undefined : onReply} statusRef={checking ? undefined : readFocus}>
      {checking ? "Checking this option…" : "This option is no longer available."}
    </CreditOfferStatus>;
  }
  const setupIntentPolicy = isSetupIntentSecurityPolicy(offer.securityPolicyVersion);
  const securitySummary = setupIntentPolicy
    ? "Saved-card security does not itself collect a deposit or place a card hold. Any existing security payment or hold is checked separately. Saved-card terms still apply."
    : "Any security payment or card hold is checked separately during cancellation.";
  const bookingId = offer.bookingId, proposedCreditPence = offer.amountPence;
  const creditAmount = formatGbp(proposedCreditPence / 100);
  const expiryLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(offer.expiresAt));
  function requestReview() {
    if (!clock || clock.id !== offerId || clock.token !== token || conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) >= offer!.expiresAt) { setTick(value => value + 1); return; }
    const formUnopened = window.dispatchEvent(new CustomEvent("dbc:open-rental-cancellation", {
      cancelable: true,
      detail: { bookingId, offerId, proposedCreditPence },
    }));
    setUnopenedReview(formUnopened ? { token, offerId } : null);
  }
  const reviewClass = "mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-center text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100";
  return <section aria-label="Account credit offer" data-testid="rental-credit-offer" className="mt-4 max-w-3xl overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,rgba(41,42,44,.92),rgba(23,24,27,.94)_48%,rgba(28,27,27,.94))] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-2xl [container-type:inline-size] sm:p-6">
    <div className="text-center"><ChatAperture /><p className="mt-1 text-[10px] font-semibold uppercase tracking-[.15em] text-amber-100/70">Cancellation option</p><h3 ref={offerHeading} tabIndex={-1} className="mt-2 rounded-sm text-xl font-semibold tracking-tight focus:outline focus:outline-2 focus:outline-amber-100">Proposed cancellation credit</h3><span className="mt-2 inline-flex rounded-full border border-amber-100/20 bg-amber-100/[.06] px-3 py-1 text-[11px] text-amber-50/85">Team review</span></div>
    <div className={`${styles.amountPanel} mt-4 min-w-0 rounded-2xl border border-amber-100/20 bg-gradient-to-r from-white/[.09] to-amber-100/[.06] shadow-[inset_0_1px_rgba(255,255,255,.07)]`}>
      <span aria-hidden="true" className={`${styles.amountIcon} grid h-10 w-10 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.06] text-amber-100 sm:h-12 sm:w-12`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M15 15h3"/></svg>
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[.12em] text-amber-100/70">Proposed credit</p>
        <p data-testid="rental-credit-offer-amount" data-wide={creditAmount.length > 10 || undefined} className={styles.amountValue}>{creditAmount}</p>
      </div>
    </div>
    <div data-testid="rental-credit-offer-security-note" className="mt-4 flex items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-xs leading-relaxed text-white/80"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-5 w-5 shrink-0 text-[#e8c080]"><path d="M12 3 5 6v5c0 4.5 2.6 7.6 7 10 4.4-2.4 7-5.5 7-10V6l-7-3Z"/><path d="M12 8v4m0 3h.01"/></svg><p>{securitySummary}</p></div>
    <p className="mt-3 text-xs leading-relaxed text-white/70">{reviewHref ? "Your rental stays booked until the team processes your request." : "Open the cancellation form to review the terms and send a request. Your rental stays booked and no credit is issued until the team processes it."}</p>
    <p className="mt-3 text-xs text-amber-100/75">Offer expires {expiryLabel} London time.</p>
    {reviewHref ? <a href={reviewHref} data-testid="widget-credit-offer-link" className={reviewClass}>Review in rental chat</a>
      : <button type="button" data-testid="rental-credit-offer-request-review" onClick={requestReview} className={reviewClass}>Review cancellation and credit</button>}
    {unopenedReview?.token === token && unopenedReview.offerId === offerId && <div className="mt-3 text-xs leading-relaxed text-amber-100/85">
      <p role="status">Couldn’t open the cancellation form. Try again or message the team.</p>
      {onReply && <button type="button" onClick={onReply} className="mt-1 min-h-11 rounded-lg px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Message the team</button>}
    </div>}
  </section>;
}

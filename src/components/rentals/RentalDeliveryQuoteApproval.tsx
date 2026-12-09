"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";
import { renterFacingError } from "@/lib/renterFacingError";
import { SmartImage } from "@/components/SmartImage";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { ChatAperture } from "./ChatAperture";
import { rentalTitle } from "@/lib/rentalPresentation";

const deliverySurface = "min-w-0 overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.24),transparent_44%),radial-gradient(ellipse_at_15%_0%,rgba(255,255,255,.09),transparent_44%),linear-gradient(145deg,rgba(41,42,46,.97),rgba(20,21,24,.98)_52%,rgba(30,27,25,.98))] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.14),0_20px_48px_rgba(0,0,0,.32)] backdrop-blur-xl sm:p-6";
const deliveryGlyphs = {
  courier: "M3 6h11v10H3zM14 9h4l3 3v4h-7zM7 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4ZM18 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4Z",
  timing: "M12 7v5l3.5 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  care: "M12 3 4.5 6v5.5c0 4.3 2.8 7.3 7.5 9.5 4.7-2.2 7.5-5.2 7.5-9.5V6L12 3Z",
};

function DeliveryGlyph({ name }: { name: keyof typeof deliveryGlyphs }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0 text-[#f1cb91]"><path d={deliveryGlyphs[name]} /></svg>;
}

function rentalDateRange(start: unknown, end: unknown) {
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" });
  try {
    const first = formatter.format(start);
    const last = formatter.format(end);
    return first === last ? first : formatter.formatRange(start, end);
  } catch {
    return null;
  }
}

export function RentalDeliveryQuoteApproval({ token, quoteId }: { token: string; quoteId: string }) {
  return <RentalDeliveryQuoteForQuote key={JSON.stringify([token, quoteId])} token={token} quoteId={quoteId} />;
}

function RentalDeliveryQuoteForQuote({ token, quoteId }: { token: string; quoteId: string }) {
  const quote = useQuery(api.rentalDeliveryState.customerQuote, { token, id: quoteId as any });
  const accept = useAction(api.rentalDelivery.accept);
  const decline = useAction(api.rentalDelivery.decline);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [useAccountCredit, setUseAccountCredit] = useState(false);
  const [pendingAction, setPendingAction] = useState<"accept" | "decline" | null>(null);
  const busy = pendingAction !== null;
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentReview, setPaymentReview] = useState(false);
  const [clock, setClock] = useState<{ id: string; token: string; serverNow: number; observedAt: number; observedWallAt: number } | null>(null);
  const [, setTick] = useState(0);
  const actionPending = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!quote || !Number.isFinite(quote.serverNow)) { setClock(null); return; }
    setClock({ id: quoteId, token, serverNow: quote.serverNow, observedAt: performance.now(), observedWallAt: Date.now() });
  }, [quote?.serverNow, quoteId, token]);
  const quoteDeadline = quote && !quote.historical ? quote.status === "checkout_open" && quote.hasPaymentSession ? (quote.checkoutExpiresAt ?? quote.expiresAt) : quote.expiresAt : null;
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
  if (quote === undefined) return <p role="status" className="mt-3 text-xs text-white/50">Loading delivery quote…</p>;
  if (quote === null) return <p role="status" className="mt-3 rounded-xl border border-white/15 bg-white/[.035] p-3 text-xs leading-relaxed text-white/70">This delivery quote is unavailable. Please ask the team for help in this chat.</p>;
  if (quote.historical) return <section data-testid="delivery-quote-historical" className="mt-3 rounded-2xl border border-white/15 bg-white/[.035] p-4 text-sm text-white/75"><strong className="text-white">Past delivery update</strong><p className="mt-1">This delivery quote was accepted and settled. Check your rental details for current arrangements.</p></section>;
  const currentClock = clock && clock.id === quoteId && clock.token === token ? clock : null;
  const now = currentClock ? conservativeServerTime(currentClock.serverNow, currentClock.observedAt, currentClock.observedWallAt, performance.now(), Date.now()) : null;
  const processing = paymentProcessing && !["paid", "declined", "expired", "failed"].includes(quote.status);
  const reviewingPayment = (paymentReview || quote.paymentReviewRequired) && !["paid", "declined", "expired", "failed"].includes(quote.status);
  const checkingDeadline = now === null && !processing && !["paid", "declined", "expired", "failed"].includes(quote.status);
  const expired = quote.status === "expired" || quote.status === "failed" || !processing && !reviewingPayment && !["paid", "declined"].includes(quote.status) && (now === null || now >= (quoteDeadline ?? quote.expiresAt));
  const legs = quote.deliveryLegs === "one_way" ? "One-way delivery" : quote.deliveryLegs === "collection_only" ? "Return collection" : "Delivery and collection";
  const quotedCardDuePence = (quote as { cardDuePence?: number }).cardDuePence ?? quote.amountPence;
  const acceptedCreditChoice = quote.useAccountCredit;
  const deliveryTermsVersion = typeof quote.termsVersion === "string" ? quote.termsVersion.split("+")[0] : DELIVERY_TERMS_VERSION;
  const creditEstimatePence = useAccountCredit ? Math.min(quote.availableAccountCreditPence ?? 0, quote.amountPence) : 0;
  const cardDuePence = Math.max(0, quote.amountPence - creditEstimatePence);
  const statusLabel = complete || quote.status === "paid" ? "Confirmed" : quote.status === "failed" ? "Payment failed" : reviewingPayment ? "Payment under review" : declined || quote.status === "declined" ? "Declined" : quote.stale ? "Rental changed" : checkingDeadline ? "Checking deadline" : expired ? "Quote expired" : processing ? "Payment processing" : quote.status === "awaiting_acceptance" ? "Review your quote" : quote.status === "checkout_open" ? "Payment due" : quote.status === "creating_checkout" ? "Preparing payment" : "Delivery update";
  const deliveryItems = Array.isArray(quote.items) ? quote.items : [];
  const itemDateRanges = deliveryItems.map((item: any) => rentalDateRange(item.start, item.end));
  const sharedRentalDates = itemDateRanges.length && itemDateRanges[0] && itemDateRanges.every((range: string | null) => range === itemDateRanges[0]) ? itemDateRanges[0] : null;
  const deliveryPostcode = typeof quote.deliveryAddress === "string" ? quote.deliveryAddress.match(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i)?.[0].toUpperCase() : undefined;
  const showingAcceptance = quote.status === "awaiting_acceptance" && !quote.stale && !expired && !complete && !declined && !processing && !reviewingPayment;
  const serviceDescription = quote.deliveryLegs === "one_way"
    ? "Courier delivery. Return the kit in Trafalgar Square."
    : quote.deliveryLegs === "collection_only" ? "Courier collection on return." : "Courier delivery and collection.";
  async function proceed(resume = false) {
    if ((!resume && !termsAccepted) || busy || actionPending.current) return;
    actionPending.current = true; setPendingAction("accept");
    setError("");
    try {
      const result = await accept({ token, id: quoteId as any, accepted: true, useAccountCredit: resume ? acceptedCreditChoice : useAccountCredit });
      if (!active.current) return;
      if (result?.url) {
        const paymentUrl = approvedStripeCheckoutUrl(result.url);
        if (!paymentUrl) throw Error("The secure payment link could not be verified. Please ask us for a fresh quote.");
        window.location.assign(paymentUrl);
      }
      else if (result?.paid) setComplete(true);
      else if (result?.review) setPaymentReview(true);
      else if (result?.processing) setPaymentProcessing(true);
      else setPaymentReview(true);
    } catch (e: any) {
      if (active.current) setError(renterFacingError(e, "We couldn't confirm delivery. If you've paid, contact the team before trying again."));
    } finally {
      actionPending.current = false; if (active.current) setPendingAction(null);
    }
  }
  async function passOnQuote() {
    if (busy || actionPending.current) return;
    actionPending.current = true; setPendingAction("decline");
    setError("");
    try {
      await decline({ token, id: quoteId as any });
      if (active.current) setDeclined(true);
    } catch (e: any) {
      if (active.current) setError(/failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(String(e?.message ?? "")) ? "We couldn't confirm whether the quote was declined. Check its status before trying again." : renterFacingError(e, "We couldn't confirm whether the quote was declined. Check its status before trying again."));
    } finally {
      actionPending.current = false; if (active.current) setPendingAction(null);
    }
  }
  return (
    <div data-testid="rental-delivery-quote-card" className="relative mt-3 max-w-3xl space-y-4 text-sm text-white sm:space-y-6">
      <section aria-label="Delivery quote" data-testid="delivery-quote-summary-panel" className={deliverySurface}>
      <div className="text-center"><div className="mx-auto flex h-20 items-center justify-center sm:h-28 sm:scale-110"><div className="scale-[.82] sm:scale-100"><ChatAperture /></div></div><h3 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Delivery quote</h3><p className="mt-1 text-sm text-white/65">{deliveryItems.length > 0 ? "Courier service for the items below." : "Courier service for your rental."}</p></div>
      <div className="mt-4 rounded-2xl border border-[#e5c18a]/30 bg-gradient-to-br from-white/[.09] via-white/[.035] to-[#b9854e]/[.12] p-3 shadow-[inset_0_1px_rgba(255,255,255,.09)] sm:mt-5 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-4">
          {deliveryPostcode && <div data-testid="delivery-quote-postcode" className="flex w-full min-w-0 items-center gap-2 border-b border-white/15 pb-3 text-sm font-semibold text-white sm:w-auto sm:border-b-0 sm:border-r sm:border-white/20 sm:pb-0 sm:pr-5 sm:text-base"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0 text-[#f1cb91]"><path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/></svg><span>{deliveryPostcode}</span></div>}
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#e6bf84]/25 bg-[#deb37b]/[.08] sm:h-11 sm:w-11"><DeliveryGlyph name="courier" /></span>
          <div className="min-w-[8rem] flex-1 sm:min-w-0"><p data-testid="delivery-quote-stage" role="status" aria-atomic="true" className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-100/15 bg-amber-100/[.055] px-1.5 py-1 text-[10px] font-semibold uppercase tracking-[.06em] text-amber-100/85"><span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-200 shadow-[0_0_8px_rgba(249,201,127,.7)]" /><span className="break-words">{statusLabel}</span></p><p className="mt-1.5 break-words text-sm font-semibold leading-snug text-white sm:text-base">{legs}</p></div>
          <div className="max-w-full shrink-0 border-l border-white/15 pl-2 sm:pl-5"><span className="block text-[10px] font-semibold uppercase tracking-[.12em] text-[#e5c18a]/70">Delivery price</span><strong data-testid="delivery-quote-price" className="block break-all text-lg tracking-tight text-[#f6d79e] sm:text-3xl">{formatGbp(quote.amountPence / 100)}</strong></div>
        </div>
      </div>
      {sharedRentalDates && <div data-testid="delivery-quote-shared-dates" className="mt-4 flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[.035] px-3 py-3 sm:px-4"><span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#e5c18a]/20 text-[#f1cb91]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/></svg></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-200/70">Rental dates</p><p className="mt-1 break-words text-sm font-medium text-white/90">{sharedRentalDates}</p></div></div>}
      {!showingAcceptance && <div className="mt-4 flex gap-3 border-b border-white/15 pb-4"><span aria-hidden="true" className="mt-0.5 text-[#e8bf83]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/></svg></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-200/70">Courier address</p><p className="mt-1 break-words text-sm leading-relaxed text-white/85 [overflow-wrap:anywhere]">{quote.deliveryAddress}</p></div></div>}
      {deliveryItems.length > 0 && <><h4 className="mt-5 text-base font-semibold tracking-tight text-white/90 sm:text-lg">Items in this rental</h4><div data-testid="delivery-quote-listings" className="mt-2.5 grid gap-2.5" aria-label="Items included in this delivery">
        {deliveryItems.map((item: any, index: number) => <article key={`${item.title}-${index}`} className="flex min-w-0 items-center gap-3 rounded-[18px] border border-[#e5c18a]/20 bg-gradient-to-br from-white/[.09] via-white/[.035] to-[#b9854e]/[.08] p-2 shadow-[inset_0_1px_rgba(255,255,255,.06)] sm:gap-5 sm:p-3">
          {item.imageSources?.length > 0 && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-20 w-20 shrink-0 rounded-xl bg-black/30 ring-1 ring-white/10 sm:h-28 sm:w-44" />}
          <div className="min-w-0"><p className="break-words text-sm font-semibold leading-snug text-white/90 sm:text-lg">{rentalTitle(item.title)}</p>{item.qty != null ? <p className="mt-1.5 inline-flex rounded-full border border-[#e5c18a]/25 bg-[#e5c18a]/[.08] px-2.5 py-0.5 text-xs font-medium text-[#f1cb91]">×{item.qty} {item.qty === 1 ? "item" : "items"}</p> : <p className="mt-1 text-xs leading-snug text-amber-100/75">Quantity unavailable</p>}{!sharedRentalDates && itemDateRanges[index] && <p className="mt-1.5 text-xs leading-snug text-white/65">Rental dates · {itemDateRanges[index]}</p>}{(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.pickupTime ?? "") || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime ?? "")) && <p className="mt-1 text-xs leading-snug text-white/60">Booked times · {[/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.pickupTime ?? "") ? `Start ${item.pickupTime}` : null, /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime ?? "") ? `Return ${item.returnTime}` : null].filter(Boolean).join(" · ")} London time</p>}</div>
        </article>)}
      </div></>}
      {!showingAcceptance && deliveryItems.some((item: any) => item.pickupTime || item.returnTime) && <p className="mt-2 text-xs leading-relaxed text-white/55">Courier timing will be confirmed by the team.</p>}
      {!showingAcceptance && quote.deliveryLegs === "one_way" && <p data-testid="delivery-quote-return-point" className="mt-3 flex gap-2 text-xs leading-relaxed text-white/65"><span aria-hidden="true" className="text-amber-200">↗</span><span>Return details are shown in your rental conversation.</span></p>}
      {quote.discountPence > 0 && <p className="mt-1 text-emerald-200/85">Member saving: {formatGbp(quote.discountPence / 100)}{quote.isStudioBenefit ? " · monthly Studio delivery benefit" : ""}</p>}
      {quote.creditAppliedPence > 0 && <p data-testid="delivery-credit-status" className="mt-1 text-emerald-200/85">{complete || quote.status === "paid" ? `Account credit used: ${formatGbp(quote.creditAppliedPence / 100)}` : ["declined", "expired", "failed"].includes(quote.status) ? "Check your account credit balance for the current amount." : `Account credit reserved: ${formatGbp(quote.creditAppliedPence / 100)} · card due: ${formatGbp(quotedCardDuePence / 100)}`}</p>}
      <details className="mt-4 rounded-2xl border border-white/15 bg-white/[.035] px-3">
        <summary className="min-h-11 cursor-pointer content-center rounded-lg font-medium text-white/85 marker:text-amber-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Your quote terms</summary>
        <p className="border-t border-white/10 py-3 text-xs leading-relaxed text-white/70 [overflow-wrap:anywhere]">{quote.termsText}</p>
      </details>
      {!showingAcceptance && <a data-testid="delivery-terms-link" href={`/legal/delivery-disclaimer?version=${encodeURIComponent(deliveryTermsVersion)}`} target="_blank" rel="noopener noreferrer" className="mt-1 flex min-h-11 w-fit items-center text-amber-200 underline decoration-amber-200/60 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Open delivery terms ↗</a>}
      {quote.status === "paid" && !complete && <p className="mt-3 text-emerald-200">Delivery is confirmed.</p>}
      {(quote.status === "declined" || declined) && <p className="mt-3 text-white/65">Quote declined · this quote made no changes to your rental.</p>}
      {complete && <p className="mt-3 text-emerald-200">Your delivery terms are accepted and delivery is confirmed.</p>}
      {processing && <p role="status" data-testid="delivery-payment-processing" className="mt-3 rounded-lg border border-sky-100/10 bg-black/15 px-2.5 py-2 text-[11px] leading-relaxed text-white/70">Stripe is processing this payment. Delivery remains unconfirmed until payment succeeds.</p>}
      {reviewingPayment && <p role="status" data-testid="delivery-payment-review" className="mt-3 rounded-lg border border-amber-100/20 bg-black/15 px-2.5 py-2 text-[11px] leading-relaxed text-amber-100">Your payment needs checking. Delivery is not confirmed yet; please contact the team in this chat.</p>}
      {quote.status === "checkout_open" && quote.hasPaymentSession && !quote.stale && !expired && !processing && !reviewingPayment && <button type="button" data-testid="delivery-quote-payment-link" onClick={() => void proceed(true)} disabled={busy} className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-sky-100/20 bg-sky-100/[.09] px-4 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-100 disabled:opacity-40">{busy ? "Checking payment…" : `Continue to secure payment · ${formatGbp(quotedCardDuePence / 100)}`}</button>}
      {quote.status === "creating_checkout" && !quote.stale && !processing && !reviewingPayment && <p className="mt-3 text-white/65">Your secure payment link is being prepared. It will appear in this conversation shortly.</p>}
      {quote.status === "failed" ? <p role="status" className="mt-3 text-amber-100/80">Payment failed, so this delivery was not confirmed. Ask the rental team for a fresh quote.</p> : expired && !checkingDeadline && !quote.stale && <p className="mt-3 text-amber-100/80">This quote is no longer current. Ask the rental team for a fresh quote.</p>}
      {quote.stale && <p role="status" className="mt-3 text-amber-100/80">Your rental changed. Please ask the team to check this delivery quote before paying.</p>}
      </section>
      {showingAcceptance && <section aria-label="Confirm delivery terms" data-testid="delivery-quote-consent-panel" className={deliverySurface}>
        <h4 className="text-lg font-semibold tracking-tight text-white sm:text-xl">Confirm delivery terms</h4>
        <dl className="mt-3 divide-y divide-white/10 rounded-2xl border border-white/15 bg-gradient-to-br from-white/[.07] to-white/[.02] px-3 shadow-[inset_0_1px_rgba(255,255,255,.06)] sm:mt-4 sm:px-4">
          <div className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-3 sm:grid-cols-[24px_8rem_minmax(0,1fr)] sm:gap-x-3">
            <DeliveryGlyph name="courier" /><dt className="font-semibold text-white/90">Service</dt><dd className="col-start-2 text-white/75 [overflow-wrap:anywhere] sm:col-start-3"><span>{serviceDescription}</span><span className="mt-1 block text-white/90" data-testid="delivery-quote-courier-address">{quote.deliveryAddress}</span></dd>
          </div>
          <div className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-3 sm:grid-cols-[24px_8rem_minmax(0,1fr)] sm:gap-x-3">
            <DeliveryGlyph name="timing" /><dt className="font-semibold text-white/90">Timing</dt><dd className="col-start-2 text-white/75 sm:col-start-3">Courier timing will be confirmed by the team.</dd>
          </div>
          <div className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-3 sm:grid-cols-[24px_8rem_minmax(0,1fr)] sm:gap-x-3">
            <DeliveryGlyph name="care" /><dt className="font-semibold text-white/90">Packing</dt><dd className="col-start-2 text-white/75 sm:col-start-3">Pack the kit securely for return.</dd>
          </div>
        </dl>
        {((quote.availableAccountCreditPence ?? 0) > 0 || useAccountCredit) && quote.amountPence > 0 && <label data-testid="delivery-quote-account-credit" className="mt-3 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-emerald-200/15 bg-emerald-200/[.04] px-2.5 text-white/75">
          <input type="checkbox" checked={useAccountCredit} disabled={busy} onChange={e => setUseAccountCredit(e.target.checked)} className="accent-emerald-300" />
          <span>Use account credit · up to {formatGbp((quote.availableAccountCreditPence ?? 0) / 100)}{useAccountCredit ? ` · card due ${formatGbp(cardDuePence / 100)}` : ""}</span>
        </label>}
        {useAccountCredit && <p className="mt-1 text-[11px] leading-relaxed text-white/55">{(quote.availableAccountCreditPence ?? 0) > 0 ? "Your credit is checked again when you continue. If it has changed, you may need to pay the rest." : "No credit is available now. Untick this option to pay by card."}</p>}
        <label data-testid="delivery-quote-terms" className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 border-t border-white/10 pt-3 leading-relaxed text-white/85">
          <span className="relative mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center">
            <input type="checkbox" checked={termsAccepted} disabled={busy} onChange={e => setTermsAccepted(e.target.checked)} className="peer absolute inset-0 h-6 w-6 appearance-none rounded-md border border-[#e9c999]/60 bg-black/25 shadow-[inset_0_1px_rgba(255,255,255,.08)] checked:border-[#edc47d] checked:bg-[#edc47d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50" />
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="pointer-events-none relative h-4 w-4 text-[#20170d] opacity-0 transition-opacity peer-checked:opacity-100"><path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <span>I accept the <a data-testid="delivery-terms-link" href={`/legal/delivery-disclaimer?version=${encodeURIComponent(deliveryTermsVersion)}`} target="_blank" rel="noopener noreferrer" className="text-amber-200 underline decoration-amber-200/60 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">delivery terms</a> and this delivery address.</span>
        </label>
        <button type="button" data-testid="delivery-quote-accept" onClick={() => void proceed()} disabled={!termsAccepted || busy} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">
          {pendingAction === "accept" ? cardDuePence === 0 ? "Confirming delivery…" : "Preparing payment…" : quote.amountPence === 0 ? "Accept included delivery" : cardDuePence === 0 ? "Accept & use account credit" : "Accept & continue to payment"}
        </button>
        <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-white/65"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#e8c080]"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/></svg><span>Your rental changes only after you accept this quote and any required payment succeeds.</span></p>
        <button type="button" data-testid="delivery-quote-decline" onClick={() => void passOnQuote()} disabled={busy} className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/15 px-4 py-2 font-medium text-white/75 disabled:opacity-40">
          {pendingAction === "decline" ? "Declining quote…" : "Decline this delivery quote"}
        </button>
      </section>}
      {error && <p role="alert" className="mt-3 text-rose-200">{error}</p>}
    </div>
  );
}

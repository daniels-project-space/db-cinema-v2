"use client";

import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import type { FunctionReference } from "convex/server";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import type { replacementReview } from "../../../shared/componentReplacementReview";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { checkoutActionOutcomeUnknown, componentQuoteAvailabilityError } from "../../../shared/checkoutQuoteError";
import { COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS } from "@/lib/legal";
import { REPLACEMENT_SECURITY_UNAVAILABLE, replacementSecurityDisplay } from "../../../shared/replacementSecurityDisplay";
import { CheckoutDeadlineError, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";

type Review = ReturnType<typeof replacementReview>;
type Quote = { quoteId: string; expiresAt: number; offer: unknown; review: Review };
export type AcceptedReplacementQuote = { quoteId: string; expiresAt: number; review: Review; guestCapability?: string };
const actions = (api as any).componentReplacementQuote as {
  issueForCustomer: FunctionReference<"action", "public", any, Quote>;
  acceptForCustomer: FunctionReference<"action", "public", any, { acceptedAt: number }>;
};

export function ComponentReplacementReview({ input, onClose, onAccepted }: { input: Record<string, unknown>; onClose: () => void; onAccepted?: (quote: AcceptedReplacementQuote | null) => void }) {
  const issue = useAction(actions.issueForCustomer);
  const accept = useAction(actions.acceptForCustomer);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [guestCapability] = useState(() => {
    const bytes = new Uint8Array(32);
    if (typeof window !== "undefined") window.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  });
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const activeAction = useRef<symbol | null>(null);
  const pendingRequestId = useRef<string | null>(null);
  const expiredQuote = useRef<Quote | null>(null);
  useEffect(() => () => { activeAction.current = null; }, []);
  useEffect(() => {
    if (!quote) return;
    const expireIfNeeded = () => {
      if (Date.now() < quote.expiresAt || expiredQuote.current === quote) return;
      expiredQuote.current = quote;
      activeAction.current = null;
      setBusy(false);
      setExpired(true);
      setAccepted(false);
      setError("");
      onAccepted?.(null);
    };
    const delay = Math.max(0, quote.expiresAt - Date.now());
    const timer = window.setTimeout(expireIfNeeded, delay);
    document.addEventListener("visibilitychange", expireIfNeeded);
    window.addEventListener("focus", expireIfNeeded);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", expireIfNeeded); window.removeEventListener("focus", expireIfNeeded); };
  }, [quote, onAccepted]);
  const owner = input.token ? { token: input.token } : { guestCapability };
  const money = (amount: number) => formatGbp(amount / 100);
  const date = (value: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(value);
  async function getQuote() {
    if (activeAction.current) return;
    const action = Symbol();
    activeAction.current = action;
    setBusy(true); setError(""); setQuote(null); setAccepted(false); setExpired(false); onAccepted?.(null);
    try {
      const requestId = pendingRequestId.current ?? (pendingRequestId.current = crypto.randomUUID());
      const result = await withCheckoutReadDeadline(
        issue({ input, requestId, ...(!input.token ? { guestCapability } : {}) }),
        "The kit quote is taking too long. Please try again.",
        45_000,
      );
      if (activeAction.current !== action) return;
      pendingRequestId.current = null;
      setQuote(result);
    } catch (error) {
      if (activeAction.current !== action) return;
      const availabilityError = componentQuoteAvailabilityError(error);
      if (availabilityError) {
        setError(availabilityError);
      } else if (error instanceof CheckoutDeadlineError) {
        setError(error.message);
      } else if (checkoutActionOutcomeUnknown(error)) {
        setError("We couldn’t verify the kit quote. Try again to recover it.");
      } else {
        pendingRequestId.current = null;
        setError("We couldn’t confirm this change. Please try again or contact the team.");
      }
    }
    finally {
      if (activeAction.current === action) {
        activeAction.current = null;
        setBusy(false);
      }
    }
  }
  async function acceptQuote() {
    if (activeAction.current) return;
    if (!quote || Date.now() >= quote.expiresAt) { setExpired(true); setAccepted(false); return; }
    if (replacementSecurityDisplay(quote.review.security, quote.review.amounts.securityPaymentPence) === REPLACEMENT_SECURITY_UNAVAILABLE) return;
    const action = Symbol();
    activeAction.current = action;
    setBusy(true); setError("");
    try {
      const receipt = await withCheckoutReadDeadline(
        accept({ quoteId: quote.quoteId, ...owner, presentedOffer: quote.offer, accepted: true }),
        "We couldn’t confirm acceptance. Try accepting this quote again.",
        45_000,
      );
      if (activeAction.current !== action) return;
      if (!Number.isSafeInteger(receipt?.acceptedAt) || receipt.acceptedAt <= 0 || receipt.acceptedAt >= quote.expiresAt) {
        setError("We couldn’t confirm acceptance. Try accepting this quote again.");
        return;
      }
      if (Date.now() >= quote.expiresAt) {
        setExpired(true);
        setAccepted(false);
        onAccepted?.(null);
      } else {
        setAccepted(true);
        onAccepted?.({ quoteId: quote.quoteId, expiresAt: quote.expiresAt, review: quote.review, ...(!input.token ? { guestCapability } : {}) });
      }
    }
    catch (error) {
      if (activeAction.current !== action) return;
      const availabilityError = componentQuoteAvailabilityError(error);
      if (availabilityError) setError(availabilityError);
      else if (error instanceof CheckoutDeadlineError) setError(error.message);
      else if (checkoutActionOutcomeUnknown(error)) setError("We couldn’t verify acceptance. Try accepting this same quote again.");
      else { setError("This quote may have changed or expired. Please request a new one."); setQuote(null); onAccepted?.(null); }
    }
    finally {
      if (activeAction.current === action) {
        activeAction.current = null;
        setBusy(false);
      }
    }
  }
  const review = quote?.review;
  const cancellationVersion = review?.documents.find(document => document.kind === "cancellation")?.version;
  const freeCancellation = cancellationVersion && (review?.cancellationProtectionEnabled ||
    (COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS as readonly string[]).includes(cancellationVersion));
  const amounts: [string, number][] = review ? [
    ["Rental subtotal", review.amounts.subtotalPence],
    ["Discount", -review.amounts.discountPence],
    ["Delivery", review.amounts.deliveryPence],
    ["Same-day charge", review.amounts.sameDayFeePence],
    ["Membership", review.amounts.membershipFeePence],
    ["Credit", -review.amounts.creditPence],
    ["Security payment", review.amounts.securityPaymentPence],
  ] : [];
  return <section className="mt-4 min-w-0 rounded-[24px] border border-[#d6aa73]/30 bg-[radial-gradient(ellipse_at_100%_0%,#9a673025,transparent_56%),linear-gradient(145deg,#272423,#171719_68%)] p-4 text-white shadow-[inset_0_1px_0_#fff1,0_18px_38px_#0004] sm:p-5" aria-label="Review kit change" data-testid="replacement-review" aria-busy={busy}>
    <header className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#d6aa73]/30 bg-[#d6aa73]/10 text-[#edc591]">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg>
        </span>
        <h3 className="min-w-0 text-base font-semibold leading-tight">Review your kit change</h3>
      </div>
      <button type="button" onClick={() => {
        activeAction.current = null;
        onClose();
      }} className="min-h-11 shrink-0 rounded-lg px-2 text-xs text-white/75 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#edc591]">{accepted ? "Remove change" : "Decline"}</button>
    </header>
    {!review ? <><p className="mt-3 text-sm text-white/70">Check stock and see the updated total.</p><button type="button" disabled={busy} onClick={() => void getQuote()} className="btn-secondary mt-3 min-h-11 px-4 py-2 text-sm disabled:opacity-40">{busy ? "Checking…" : "Get a quote"}</button></> : <>
      <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 px-3 py-3.5">
        <p data-testid="replacement-comparison" className="flex flex-wrap items-baseline gap-x-2 gap-y-1 break-words text-sm [overflow-wrap:anywhere]"><span className="text-white/75">{review.replacement.original}</span><span className="text-[#edc591]"> → </span><strong>{review.replacement.replacement}</strong></p>
        <p className="mt-1 break-words text-xs text-white/65">{review.replacement.item} · {review.replacement.adjustmentPence === 0 ? "No equipment price change" : `${review.replacement.adjustmentPence > 0 ? "+" : "−"}${money(Math.abs(review.replacement.adjustmentPence))} equipment price`}</p>
      </div>
      <ul className="mt-3 divide-y divide-white/10 text-xs text-white/75">
        {review.items.map((item, index) => <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 py-2">
          <span className="font-medium [overflow-wrap:anywhere]">{item.quantity} × {item.title}</span>
          <strong className="whitespace-nowrap tabular-nums">{money(item.totalPence)}</strong>
          <span className="col-span-2 text-white/60">{date(item.start)}{item.pickupTime ? ` ${item.pickupTime}` : ""} – {date(item.end)}{item.returnTime ? ` ${item.returnTime}` : ""}</span>
        </li>)}
      </ul>
      <dl className="mt-2 border-t border-white/10 pt-2 text-xs text-white/75">
        {amounts.filter(([label, amount]) => amount !== 0 || label === "Rental subtotal").map(([label, amount]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-1"><dt>{label}</dt><dd className="tabular-nums">{amount < 0 ? "−" : ""}{money(Math.abs(amount))}</dd></div>)}
        {freeCancellation && <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-1 text-sky-200">
          <dt><a href={`/legal/cancellation?version=${encodeURIComponent(cancellationVersion)}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-2">Cancellation protection</a></dt>
          <dd className="self-center font-semibold">Free</dd>
        </div>}
        <div data-testid="replacement-review-total" className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-[#d6aa73]/25 bg-[#d6aa73]/10 px-3 py-2.5 text-[#f9e3be]"><dt className="font-medium">Total due</dt><dd className="text-lg font-semibold tabular-nums">{money(review.amounts.totalDuePence)}</dd></div>
      </dl>
      <div className="mt-3 border-b border-white/10 pb-3">
        <p className="text-xs leading-5 text-white/65">Equipment value {money(review.security.equipmentValuePence)}</p>
        <p data-testid="replacement-security-terms" className="text-xs leading-5 text-white/75">{replacementSecurityDisplay(review.security, review.amounts.securityPaymentPence)}</p>
      </div>
      <p data-testid="replacement-fulfilment" className="mt-2 text-xs leading-5 text-white/60">{review.fulfilment.method === "pickup" ? "Pickup and return in Trafalgar Square." : <>{review.fulfilment.legs === "one_way" ? "Delivery only · return in Trafalgar Square." : review.fulfilment.legs === "round_trip" ? "Delivery and collection." : "Delivery arrangements need confirmation."} {review.fulfilment.address ?? review.fulfilment.postcode ?? "Address to be confirmed."} <a href={`/legal/delivery-disclaimer?version=${encodeURIComponent(DELIVERY_TERMS_VERSION)}`} target="_blank" rel="noopener noreferrer" className="text-accent-300 underline underline-offset-2">Delivery terms</a></>}</p>
      <p className="mt-2 text-xs text-white/65 [overflow-wrap:anywhere]">Quote for {review.customer.name ? `${review.customer.name} · ` : ""}{review.customer.email}{review.customer.phone ? ` · ${review.customer.phone}` : ""}{review.customer.billingAddress ? ` · ${review.customer.billingAddress}` : ""}.</p>
      {review.membership && <p className="mt-2 text-xs text-white/55">Membership: {review.membership.tier} · {review.membership.intro === "trial" ? "free trial" : review.membership.intro === "credit" ? "joining credit" : "standard payment"}.</p>}
      <p className="mt-2 text-xs text-white/55">Quote expires {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(quote!.expiresAt)} London time.</p>
      <nav aria-label="Agreements for this quote" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs" data-testid="replacement-agreements">{review.documents.map(document => <a key={`${document.kind}:${document.version}`} href={`/legal/${encodeURIComponent(document.kind)}?version=${encodeURIComponent(document.version)}`} target="_blank" rel="noopener noreferrer" className="text-accent-300 underline underline-offset-2">{document.title} <span className="text-white/55">({document.version})</span></a>)}</nav>
      {expired ? <div role="status" className="mt-3 text-sm text-amber-200">This quote has expired. <button type="button" disabled={busy} onClick={() => void getQuote()} className="underline underline-offset-4 disabled:opacity-40">Get a fresh quote</button></div> : accepted ? <p role="status" className="mt-3 text-sm text-emerald-300">{process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true" ? "Quote accepted. Review and sign the updated rental agreement to continue." : "Quote accepted. Online payment for this change is not available yet; contact the team to complete your booking."}</p> : <button type="button" disabled={busy || replacementSecurityDisplay(review.security, review.amounts.securityPaymentPence) === REPLACEMENT_SECURITY_UNAVAILABLE} onClick={() => void acceptQuote()} className="mt-4 min-h-11 w-full rounded-xl border border-[#f4d0a0]/75 bg-gradient-to-br from-[#f3d09e] via-[#d6aa73] to-[#bc8e59] px-4 py-2 text-sm font-semibold text-[#20150d] hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#edc591] disabled:opacity-40 sm:w-auto">{busy ? "Confirming…" : "Accept this quote"}</button>}
      <p className="mt-2 text-xs text-white/50">Accepting is free. Stock is checked again before payment.</p>
    </>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </section>;
}

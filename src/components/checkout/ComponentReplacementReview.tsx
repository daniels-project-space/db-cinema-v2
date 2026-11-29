"use client";

import { useEffect, useState } from "react";
import { useAction } from "convex/react";
import type { FunctionReference } from "convex/server";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import type { replacementReview } from "../../../shared/componentReplacementReview";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { REPLACEMENT_SECURITY_UNAVAILABLE, replacementSecurityDisplay } from "../../../shared/replacementSecurityDisplay";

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
  useEffect(() => {
    if (!quote) return;
    const expireIfNeeded = () => { if (Date.now() >= quote.expiresAt) { setExpired(true); setAccepted(false); onAccepted?.(null); } };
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
    setBusy(true); setError(""); setQuote(null); setAccepted(false); setExpired(false); onAccepted?.(null);
    try {
      const result = await issue({ input, requestId: crypto.randomUUID(), ...(!input.token ? { guestCapability } : {}) });
      setQuote(result);
    } catch { setError("We couldn’t confirm this change. Please try again or contact the team."); }
    finally { setBusy(false); }
  }
  async function acceptQuote() {
    if (!quote || Date.now() >= quote.expiresAt) { setExpired(true); setAccepted(false); return; }
    if (replacementSecurityDisplay(quote.review.security, quote.review.amounts.securityPaymentPence) === REPLACEMENT_SECURITY_UNAVAILABLE) return;
    setBusy(true); setError("");
    try { await accept({ quoteId: quote.quoteId, ...owner, presentedOffer: quote.offer, accepted: true }); if (Date.now() >= quote.expiresAt) { setExpired(true); setAccepted(false); onAccepted?.(null); } else { setAccepted(true); onAccepted?.({ quoteId: quote.quoteId, expiresAt: quote.expiresAt, review: quote.review, ...(!input.token ? { guestCapability } : {}) }); } }
    catch { setError("This quote may have changed or expired. Please request a new one."); setQuote(null); onAccepted?.(null); }
    finally { setBusy(false); }
  }
  const review = quote?.review;
  return <section className="mt-4 rounded-2xl border border-accent-300/30 bg-white/[.04] p-4" aria-label="Review kit change" data-testid="replacement-review">
    <div className="flex items-center justify-between gap-3"><h3 className="font-semibold text-white">Review your kit change</h3><button type="button" onClick={onClose} className="text-xs text-white/60">Close</button></div>
    {!review ? <><p className="mt-2 text-sm text-white/65">Check current stock and the full price before agreeing to this change.</p><button type="button" disabled={busy} onClick={() => void getQuote()} className="btn-secondary mt-3 px-4 py-2 text-sm disabled:opacity-40">{busy ? "Checking…" : "Get a quote"}</button></> : <>
      <p className="mt-3 text-sm text-white">{review.replacement.original} → {review.replacement.replacement}</p><p className="text-xs text-white/60">One {review.replacement.item} kit · {review.replacement.adjustmentPence === 0 ? "No equipment price change" : `${review.replacement.adjustmentPence > 0 ? "+" : "−"}${money(Math.abs(review.replacement.adjustmentPence))} equipment price`}</p>
      <ul className="mt-3 space-y-2 text-xs text-white/70">{review.items.map((item, index) => <li key={index}><span className="block">{item.quantity} × {item.title} · {money(item.totalPence)}</span><span className="text-white/50">{date(item.start)}{item.pickupTime ? ` ${item.pickupTime}` : ""} – {date(item.end)}{item.returnTime ? ` ${item.returnTime}` : ""}</span></li>)}</ul>
      <dl className="mt-3 space-y-1 border-t border-white/10 pt-3 text-xs text-white/70">{([["Rental subtotal", review.amounts.subtotalPence], ["Discount", -review.amounts.discountPence], ["Delivery", review.amounts.deliveryPence], ["Same-day fee", review.amounts.sameDayFeePence], ["Membership", review.amounts.membershipFeePence], ["Credit", -review.amounts.creditPence], ["Security payment", review.amounts.securityPaymentPence], ["Total due", review.amounts.totalDuePence]] as [string, number][]).map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd>{value < 0 ? "−" : ""}{money(Math.abs(value))}</dd></div>)}</dl>
      <p className="mt-3 text-xs leading-5 text-white/60">Equipment value: {money(review.security.equipmentValuePence)}.</p>
      <p data-testid="replacement-security-terms" className="mt-2 text-xs leading-5 text-white/70">{replacementSecurityDisplay(review.security, review.amounts.securityPaymentPence)}</p>
      <p data-testid="replacement-fulfilment" className="mt-2 text-xs leading-5 text-white/60">{review.fulfilment.method === "pickup" ? "Pickup and return in Trafalgar Square." : <>{review.fulfilment.legs === "one_way" ? "Delivery only · return in Trafalgar Square." : review.fulfilment.legs === "round_trip" ? "Delivery and collection." : "Delivery arrangements need confirmation."} {review.fulfilment.address ?? review.fulfilment.postcode ?? "Address to be confirmed."} <a href={`/legal/delivery-disclaimer?version=${encodeURIComponent(DELIVERY_TERMS_VERSION)}`} target="_blank" rel="noopener noreferrer" className="text-accent-300 underline underline-offset-2">Delivery terms</a></>}</p>
      <p className="mt-2 text-xs text-white/55">Quote for {review.customer.name ? `${review.customer.name} · ` : ""}{review.customer.email}{review.customer.phone ? ` · ${review.customer.phone}` : ""}{review.customer.billingAddress ? ` · ${review.customer.billingAddress}` : ""}.</p>
      {review.membership && <p className="mt-2 text-xs text-white/55">Membership: {review.membership.tier} · {review.membership.intro === "trial" ? "free trial" : review.membership.intro === "credit" ? "joining credit" : "standard payment"}.</p>}
      <p className="mt-2 text-xs text-white/55">Quote expires {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(quote!.expiresAt)} London time.</p>
      <nav aria-label="Agreements for this quote" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs" data-testid="replacement-agreements">{review.documents.map(document => <a key={`${document.kind}:${document.version}`} href={`/legal/${encodeURIComponent(document.kind)}?version=${encodeURIComponent(document.version)}`} target="_blank" rel="noopener noreferrer" className="text-accent-300 underline underline-offset-2">{document.title} <span className="text-white/55">({document.version})</span></a>)}</nav>
      {expired ? <div role="status" className="mt-3 text-sm text-amber-200">This quote has expired. <button type="button" disabled={busy} onClick={() => void getQuote()} className="underline underline-offset-4 disabled:opacity-40">Get a fresh quote</button></div> : accepted ? <p role="status" className="mt-3 text-sm text-emerald-300">{process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true" ? "Quote accepted. Review and sign the updated rental agreement to continue." : "Quote accepted. Online payment for this change is not available yet; contact the team to complete your booking."}</p> : <button type="button" disabled={busy || replacementSecurityDisplay(review.security, review.amounts.securityPaymentPence) === REPLACEMENT_SECURITY_UNAVAILABLE} onClick={() => void acceptQuote()} className="btn-secondary mt-3 px-4 py-2 text-sm disabled:opacity-40">{busy ? "Confirming…" : "Accept this quote"}</button>}
      <p className="mt-2 text-xs text-white/50">Accepting this quote does not reserve equipment or make a payment. Availability can change.</p>
    </>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </section>;
}

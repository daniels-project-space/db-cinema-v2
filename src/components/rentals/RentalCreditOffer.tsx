"use client";
import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { isSetupIntentSecurityPolicy } from "../../../shared/rentalSecurity";
import { ChatAperture } from "./ChatAperture";
import { conservativeServerTime } from "@/lib/offerClock";

function CreditOfferStatus({ testId, tone, children }: { testId: string; tone: "approved" | "processing" | "unavailable"; children: string }) {
  return <div data-testid={testId} role="status" className="mt-3 flex min-w-0 items-start gap-3 rounded-[20px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.14),transparent_48%),linear-gradient(145deg,rgba(41,42,44,.94),rgba(23,24,27,.96))] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.09),0_12px_32px_rgba(0,0,0,.2)] backdrop-blur-xl">
    <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${tone === "approved" ? "border-emerald-200/20 bg-emerald-200/[.07] text-emerald-100" : "border-amber-100/20 bg-amber-100/[.06] text-amber-100"}`}><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/>{tone === "approved" ? <path d="m8 12 2.5 2.5L16 9"/> : tone === "processing" ? <path d="M12 7v5l3 2"/> : <path d="M12 7v5m0 4h.01"/>}</svg></span>
    <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-white/55">Cancellation option</p><p className="mt-1 break-words text-xs leading-relaxed text-white/85">{children}</p></div>
  </div>;
}

export function RentalCreditOffer({ token, offerId }: { token: string; offerId: string }) {
  const offer = useQuery(api.rentalCreditOffers.get, { token, offerId: offerId as any });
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
  if (!offer) return null;
  if (offer.status === "accepted") return <CreditOfferStatus testId="rental-credit-offer-complete" tone="approved">Your rental was cancelled and credit was issued to your account.</CreditOfferStatus>;
  if (offer.processing) return <CreditOfferStatus testId="rental-credit-offer-processing" tone="processing">Your cancellation and credit are being processed. We’ll confirm when complete.</CreditOfferStatus>;
  const serverTime = clock?.id === offerId && clock.token === token ? conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) : null;
  if (!offer.eligible || !offer.enabled || typeof offer.expiresAt !== "number" || !Number.isFinite(offer.expiresAt) || !Number.isFinite(new Date(offer.expiresAt).getTime()) || serverTime === null || serverTime >= offer.expiresAt) return <CreditOfferStatus testId="rental-credit-offer-unavailable" tone="unavailable">{serverTime === null && offer.eligible && offer.enabled ? "Checking this option…" : "This option is no longer available. The team can help with cancellation."}</CreditOfferStatus>;
  const setupIntentPolicy = isSetupIntentSecurityPolicy(offer.securityPolicyVersion);
  const securitySummary = setupIntentPolicy
    ? "Saved-card security does not itself collect a deposit or place a card hold. Any existing security payment or hold is checked separately. Saved-card terms still apply."
    : "Any security payment or card hold is checked separately during cancellation.";
  const bookingId = offer.bookingId, proposedCreditPence = offer.amountPence;
  const expiryLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(offer.expiresAt));
  function requestReview() {
    if (!clock || clock.id !== offerId || clock.token !== token || conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) >= offer!.expiresAt) { setTick(value => value + 1); return; }
    window.dispatchEvent(new CustomEvent("dbc:open-rental-cancellation", {
      detail: { bookingId, offerId, proposedCreditPence },
    }));
  }
  return <section aria-label="Account credit offer" data-testid="rental-credit-offer" className="mt-4 max-w-3xl overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,rgba(41,42,44,.92),rgba(23,24,27,.94)_48%,rgba(28,27,27,.94))] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-2xl sm:p-6">
    <div className="text-center"><ChatAperture /><p className="mt-1 text-[10px] font-semibold uppercase tracking-[.15em] text-amber-100/70">Cancellation option</p><h3 className="mt-2 text-xl font-semibold tracking-tight">Proposed cancellation credit</h3><span className="mt-2 inline-flex rounded-full border border-amber-100/20 bg-amber-100/[.06] px-3 py-1 text-[11px] text-amber-50/85">Team review</span></div>
    <div className="mt-4 flex min-w-0 items-center gap-4 rounded-2xl border border-amber-100/20 bg-gradient-to-r from-white/[.09] to-amber-100/[.06] p-4 shadow-[inset_0_1px_rgba(255,255,255,.07)]"><span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.06] text-amber-100"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M15 15h3"/></svg></span><div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-[.12em] text-amber-100/70">Proposed credit</p><p className="mt-1 break-words text-2xl font-semibold tracking-tight text-[#f6d79e] sm:text-3xl">{formatGbp(offer.amountPence / 100)}</p></div></div>
    <div data-testid="rental-credit-offer-security-note" className="mt-4 flex items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-xs leading-relaxed text-white/80"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-5 w-5 shrink-0 text-[#e8c080]"><path d="M12 3 5 6v5c0 4.5 2.6 7.6 7 10 4.4-2.4 7-5.5 7-10V6l-7-3Z"/><path d="M12 8v4m0 3h.01"/></svg><p>{securitySummary}</p></div>
    <p className="mt-3 text-xs leading-relaxed text-white/70">Open the cancellation form to review the terms and send a request. Your rental stays booked and no credit is issued until the team processes it.</p>
    <p className="mt-3 text-xs text-amber-100/75">Offer expires {expiryLabel} London time.</p>
    <button type="button" data-testid="rental-credit-offer-request-review" onClick={requestReview} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Review cancellation and credit</button>
  </section>;
}

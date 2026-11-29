"use client";
import {ASSESSMENT_SECURITY_POLICY_VERSION,isSetupIntentSecurityPolicy} from "../../../shared/rentalSecurity";

import {securityAmendmentConsentText} from "../../../shared/savedCardSecurity";
import { useEffect,useRef,useState } from "react";
import { useQuery, useAction, useMutation } from "convex/react";
import { loadStripe } from "@stripe/stripe-js";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";
export function RentalAdditionApproval({
  token,
  bookingId,
}: {
  token: string;
  bookingId: string;
}) {
  const r = useQuery(api.rentalAdditionState.customerState, {
    token,
    bookingId: bookingId as any,
  });
  if (!r) return null;
  return <RentalAdditionForProposal key={JSON.stringify([token,bookingId,r.id])} token={token} bookingId={bookingId} r={r} />;
}

function RentalAdditionForProposal({token,bookingId,r}:{token:string;bookingId:string;r:any}) {
  const acceptSecurity=useAction(api.rentalAdditions.acceptEquipmentSecurity);
  const useAccountCredit=useAction(api.rentalAdditions.useAccountCredit);
  const acceptQuote=useMutation(api.rentalAdditionState.acceptAdditionQuote);
  const continueQuote=useAction(api.rentalAdditions.continueAcceptedQuote);
  const [accepted,setAccepted]=useState(false);
  const resume = useAction(api.rentalAdditions.resumeByCustomer);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  const [clock, setClock] = useState<{ id: string; token: string; serverNow: number; observedAt: number; observedWallAt: number } | null>(null);
  const [tick, setTick] = useState(0);
  const active=useRef(true),actionPending=useRef(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
  const needsTerms = !!r?.requiresAcceptance && ["awaiting_acceptance", "awaiting_payment", "prepared"].includes(r.status);
  const mainDeadline = needsTerms ? r?.securityAcceptanceDeadline : r?.status === "awaiting_payment" ? r.expiresAt : r?.quoteAcceptanceEnabled && r?.status === "prepared" ? r.quoteAcceptanceDeadline : null;
  const creditDeadline = !needsTerms && !r?.creditOptIn && r?.status === "awaiting_payment" ? r.creditChoiceDeadline : null;
  useEffect(() => {
    if (!r?.id || typeof r.serverNow !== "number" || !Number.isFinite(r.serverNow)) { setClock(null); return; }
    setClock({ id: r.id, token, serverNow: r.serverNow, observedAt: performance.now(), observedWallAt: Date.now() });
  }, [r?.id, r?.serverNow, token]);
  useEffect(() => {
    if (!clock || clock.id !== r?.id || clock.token !== token) return;
    const refresh = () => setTick(value => value + 1);
    const now = conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now());
    const upcoming = [mainDeadline, creditDeadline].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > now);
    const remaining = upcoming.length ? Math.min(...upcoming) - now : null;
    const timer = remaining !== null ? window.setTimeout(refresh, Math.min(remaining + 25, 2147483647)) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => { if (timer !== undefined) window.clearTimeout(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [clock, mainDeadline, creditDeadline, r?.id, tick, token]);
  useEffect(()=>setAccepted(false),[r?.id,r?.depositAmount,r?.savedCardLimit]);
  if (!r) return null;
  const creditSettlementPending = r.creditOptIn && r.cardDuePence === 0 && !["applied", "applied_draft"].includes(r.status);
  const deadlineRequired = needsTerms || r.status === "awaiting_payment" || r.quoteAcceptanceEnabled && r.status === "prepared";
  const serverTime = clock && clock.id === r.id && clock.token === token ? conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) : null;
  const paymentDeadlineUnavailable = deadlineRequired && (typeof mainDeadline !== "number" || !Number.isFinite(mainDeadline) || serverTime === null || mainDeadline <= serverTime);
  const creditChoiceUnavailable = typeof creditDeadline !== "number" || !Number.isFinite(creditDeadline) || serverTime === null || creditDeadline <= serverTime;
  const actionsUnavailable = paymentDeadlineUnavailable || creditSettlementPending || r.quoteAcceptanceRequired;
  const paymentStillDue = ["prepared", "awaiting_acceptance", "awaiting_payment"].includes(r.status) && !paymentDeadlineUnavailable && !creditSettlementPending;
  const applied = ["applied", "applied_draft"].includes(r.status);
  function isCurrent(deadline: number | null | undefined) {
    return !!clock && clock.id === r?.id && clock.token === token && typeof deadline === "number" && Number.isFinite(deadline) && conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) < deadline;
  }
  async function approve() {
    if(actionPending.current)return;
    actionPending.current=true;setBusy(true);
    setMessage(null);
    try {
      const result = await resume({ token, bookingId: bookingId as any, additionId: r.id, expectedSessionId: r.sessionId });
      if(!active.current)return;
      if (result.clientSecret) {
        const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
        if (!key)
          throw Error("Bank approval is unavailable. Contact the team.");
        const stripe = await loadStripe(key);
        if(!active.current)return;
        if (!stripe) throw Error("Bank approval could not open.");
        const confirmation = await stripe.confirmCardPayment(
          result.clientSecret,
        );
        if(!active.current)return;
        if (confirmation.error)
          throw Error(
            confirmation.error.message ?? "Your bank did not approve the hold.",
          );
        const final = await resume({ token, bookingId: bookingId as any, additionId: r.id, expectedSessionId: r.sessionId });
        if(!active.current)return;
        setMessage(
          ["held", "scheduled", "draft_applied"].includes(final.status)
            ? "Items added to your order."
            : "The team is checking the payment status.",
        );
      } else
        setMessage(
          ["held", "scheduled", "draft_applied"].includes(result.status)
            ? "Items added to your order."
            : result.status === "awaiting_payment"
              ? "Payment is still needed. Ask the team here for a secure payment link."
              : "Please contact the team to resolve the payment or security update.",
        );
    } catch {
      if(active.current)setMessage("We couldn't confirm the equipment update. Check this conversation or ask the team before trying again.");
    } finally {
      actionPending.current=false;if(active.current)setBusy(false);
    }
  }
  async function applyCredit() {
    if(actionPending.current)return;
    if(!isCurrent(mainDeadline)||!isCurrent(creditDeadline)){setTick(value=>value+1);return;}
    actionPending.current=true;setBusy(true);setMessage(null);
    try {
      const result=await useAccountCredit({token,bookingId:bookingId as any,additionId:r.id,expectedAmount:r.amount,expectedRentalCharge:r.rentalCharge,expectedSecurityCharge:r.securityCharge,expectedSessionId:r.sessionId??undefined});
      if(!active.current)return;
      if(result.url){const url=approvedStripeCheckoutUrl(result.url);if(!url)throw Error("The secure payment link could not be verified.");window.location.assign(url);}
      else if(result.applied)setMessage("Payment recorded and the item was added to your rental. Check your balance for any credit used.");
      else setMessage("Your payment status needs checking. Please ask the team before trying again.");
    } catch {if(active.current)setMessage("We couldn't confirm the payment update. Check this conversation or ask the team before trying again.");}
    finally {actionPending.current=false;if(active.current)setBusy(false);}
  }
  async function acceptUpdatedSecurity() {
    if(actionPending.current||!accepted)return;
    if(!isCurrent(mainDeadline)){setTick(value=>value+1);return;}
    actionPending.current=true;setBusy(true);setMessage(null);
    try {
      const result=await acceptSecurity({token,bookingId:bookingId as any,additionId:r.id,expectedDeposit:r.depositAmount,expectedLimit:r.savedCardLimit??0,confirmed:true});
      if(!active.current)return;
      if(result.url){const paymentUrl=approvedStripeCheckoutUrl(result.url);if(!paymentUrl)throw Error("The secure payment link could not be verified.");window.location.assign(paymentUrl);}
      else setMessage("Your security response was recorded. Check this conversation for the equipment update status.");
    } catch {if(active.current)setMessage("We couldn't confirm the equipment update. Check this conversation or ask the team before trying again.");}
    finally {actionPending.current=false;if(active.current)setBusy(false);}
  }
  if (["withdrawing", "refund_pending", "refund_failed", "refund_review"].includes(r.status)) return (
    <aside role="status" data-testid="addition-withdrawal-status" className="relative mt-3 overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.17),transparent_45%),linear-gradient(145deg,#292a2c,#17181b_55%,#1c1b1b)] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] sm:p-5">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M4 8h12a4 4 0 0 1 0 8H8"/><path d="m7 5-3 3 3 3"/><path d="m11 13-3 3 3 3"/></svg></span>
        <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-100/65">Equipment update</p><h3 className="mt-1 text-base font-semibold">Addition withdrawn</h3></div>
      </div>
      <div className="mt-4 flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-2.5">
        <SmartImage fit="contain" src={r.imageSources?.[0]} fallbackSources={r.imageSources?.slice(1)} alt={`${r.title} listing photo`} className="h-14 w-16 shrink-0 rounded-xl border border-white/10 bg-black/25" />
        <p className="min-w-0 break-words text-sm font-medium text-white/90">{r.qty}× {rentalTitle(r.title)}</p>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-white/70">{["refund_failed", "refund_review"].includes(r.status) ? "The team is checking the payment and any refund. Ask us here if you need help." : "We’re checking the payment and any refund to your original payment method."}</p>
      <p className="mt-2 text-xs leading-relaxed text-amber-100/75">This item will not be added while withdrawal is being resolved.</p>
    </aside>
  );
  if (r.creditReviewRequired && !applied) return (
    <aside role="status" data-testid="addition-credit-review" className="my-3 rounded-[24px] border border-amber-100/20 bg-[linear-gradient(145deg,rgba(42,43,45,.96),rgba(22,23,26,.97))] p-5 text-white shadow-[0_16px_40px_rgba(0,0,0,.22)] backdrop-blur-2xl">
      <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/70">Equipment update</p>
      <h3 className="mt-2 text-lg font-semibold">We’re checking your credit</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/75">Please wait for the team before paying for this update. Ask us here if you need help.</p>
    </aside>
  );
  const paymentUrl = approvedStripeCheckoutUrl(r.url);
  return (
    <aside data-testid="rental-addition-card" className="my-3 min-w-0 max-w-3xl overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.18),transparent_48%),linear-gradient(145deg,rgba(42,43,45,.96),rgba(22,23,26,.97)_55%,rgba(31,28,25,.96))] px-4 py-4 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.22)] backdrop-blur-2xl sm:px-5 sm:py-5">
      <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/70">Equipment update</p>
      <h3 className="mt-1 text-lg font-semibold tracking-tight text-white">Add to your rental</h3>
      <div className="mt-3 flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[.035] p-2 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
        <SmartImage fit="contain" src={r.imageSources?.[0]} fallbackSources={r.imageSources?.slice(1)} alt={`${r.title} listing photo`} className="h-[84px] w-[96px] shrink-0 rounded-2xl border border-white/10 bg-black/25 sm:h-28 sm:w-40" />
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold leading-snug text-white/95">{r.qty}× {rentalTitle(r.title)}</p>
          <p className="mt-1 text-xs leading-relaxed text-white/65">{applied ? "This update has been applied." : ["paid", "held", "requires_action"].includes(r.status) ? "Your update is being processed." : "Items join your order after payment and any required bank approval."}</p>
        </div>
      </div>
      <div data-testid="addition-charge-breakdown" className="mt-4 space-y-2 rounded-2xl border border-[#e5c18a]/20 bg-gradient-to-br from-white/[.07] to-[#b9854e]/[.06] px-4 py-3 text-xs shadow-[inset_0_1px_rgba(255,255,255,.05)]">
        {r.existingCheckoutBalance > 0 && <div className="flex justify-between gap-3 text-white/55"><span>Existing checkout balance</span><span className="tabular-nums">{formatGbp(r.existingCheckoutBalance)}</span></div>}
        <div className="flex justify-between gap-3 text-white/70"><span>Added rental charge</span><span className="tabular-nums">{formatGbp(r.rentalCharge)}</span></div>
        {r.benefitSaving > 0 && <p className="text-[10px] text-emerald-200/80">{r.benefitLabel ?? "Member saving"} · {formatGbp(r.benefitSaving)} already applied</p>}
        {r.securityCharge > 0 && <div className="flex justify-between gap-3 text-white/55"><span>Additional refundable security</span><span className="tabular-nums">{formatGbp(r.securityCharge)}</span></div>}
        {r.creditOptIn && r.creditAppliedPence > 0 && <div className="flex justify-between gap-3 text-emerald-200"><span>Account credit</span><span className="tabular-nums">−{formatGbp(r.creditAppliedPence / 100)}</span></div>}
        <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-white/[0.08] pt-2 font-semibold text-white"><span className="min-w-0">{creditSettlementPending ? "Card payment" : paymentDeadlineUnavailable ? r.creditOptIn ? "Previous quoted card amount" : "Previous quoted total" : paymentStillDue ? r.creditOptIn ? "Card payment due" : "Total due" : r.creditOptIn ? "Quoted card amount" : "Quoted total"}</span><span data-testid="addition-total-due" className="shrink-0 text-base tabular-nums text-[#f3d0a2]">{formatGbp(r.creditOptIn ? r.cardDuePence / 100 : r.amount)}</span></div>
      </div>
      {r.quoteAcceptanceRequired && <div className="mt-3 rounded-2xl border border-amber-100/20 bg-white/[.04] p-4 text-sm text-white/85" data-testid="addition-quote-acceptance">
        {r.quoteAcceptanceSnapshot ? <p>Rental dates: {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" }).format(r.start)} – {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" }).format(r.end)}</p> : <p>This quote needs checking by the team.</p>}
        <p className="mt-2 text-xs text-white/75">Booking pickup: {r.pickupTime ?? "time not recorded"} · return: {r.returnTime ?? "time not recorded"}</p>
        {r.savedCardLimit != null && <p className="mt-2 text-xs text-white/75">Saved-card limit: {formatGbp(r.priorSavedCardLimit ?? 0)} → {formatGbp(r.savedCardLimit)} · refundable security: {formatGbp(r.priorDeposit ?? 0)} → {formatGbp(r.depositAmount)}</p>}
        <p className="mt-2 text-xs text-white/65">Review the item, price and security above. This confirms the quote; payment and any security approval are separate.</p>
        <button type="button" disabled={busy || !r.quoteAcceptanceSnapshot || paymentDeadlineUnavailable} onClick={async()=>{if(actionPending.current)return;actionPending.current=true;setBusy(true);setMessage(null);try{await acceptQuote({token,bookingId:bookingId as any,additionId:r.id,expectedSnapshot:r.quoteAcceptanceSnapshot,confirmed:true});}catch{if(active.current)setMessage("The quote changed or could not be confirmed. Please review it again.");}finally{actionPending.current=false;if(active.current)setBusy(false);}}} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 font-semibold text-[#17120d] disabled:opacity-40">Confirm equipment quote</button>
      </div>}
      {!actionsUnavailable && !creditChoiceUnavailable && !r.draftReplacement && !r.requiresAcceptance && !r.creditOptIn && r.availableAccountCreditPence > 0 && r.status === "awaiting_payment" && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[.045] px-3 py-2.5">
        <p className="text-xs leading-relaxed text-white/70">Available account credit · <span className="font-semibold text-emerald-100">{formatGbp(r.availableAccountCreditPence / 100)}</span><br/><span className="text-[10px] text-white/60">Credit covers rental charges, not security. We check the current payment first. Items may be confirmed immediately or you may continue to secure card payment.</span></p>
        <button type="button" data-testid="addition-use-account-credit" disabled={busy} onClick={()=>void applyCredit()} className="inline-flex min-h-[45px] w-full items-center justify-center rounded-xl border border-emerald-200/20 bg-gradient-to-r from-emerald-200/[.12] to-emerald-200/[.04] px-3 py-2 text-xs font-semibold text-emerald-50 shadow-[inset_0_1px_rgba(255,255,255,.06)] hover:border-emerald-200/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100 disabled:opacity-40">Use credit &amp; continue</button>
      </div>}
      {r.creditOptIn && <p data-testid="addition-credit-status" className="mt-2 text-[11px] text-emerald-100/70">{applied ? "Account credit was used for this confirmed item update." : paymentDeadlineUnavailable && !creditSettlementPending ? "Any reserved account credit will be reconciled as this quote closes." : "Your account credit is reserved for this item update and is only spent once it is confirmed."}</p>}
      {isSetupIntentSecurityPolicy(r.securityPolicyVersion) && <p className="mt-2 text-[11px] leading-relaxed text-white/45">No deposit or card hold is added; your existing saved-card terms remain in place.</p>}
      {needsTerms&&!actionsUnavailable&&<div className="mt-4 space-y-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-white/[.06] to-[#b9854e]/[.04] p-4 shadow-[inset_0_1px_rgba(255,255,255,.05)]">
        <p className="text-sm">Refundable deposit {formatGbp(r.priorDeposit??0)} → {formatGbp(r.depositAmount)}{r.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&<><br/>Combined damage / late-fee limit {formatGbp(r.priorSavedCardLimit??0)} → {formatGbp(r.savedCardLimit??0)}</>}</p>
        <p className="text-xs text-white/60">Retained deposit reduces the same assessed loss. Notice and dispute rights remain unchanged.</p>
        <details className="rounded-xl border border-white/10 bg-black/15 px-3 text-xs text-white/70"><summary className="min-h-11 cursor-pointer content-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Read updated security terms</summary><p className="border-t border-white/10 py-3 leading-relaxed">{securityAmendmentConsentText(r.savedCardLimit??0,r.depositAmount,r.priorSavedCardLimit??0,r.priorDeposit??0,r.securityPolicyVersion)}</p></details>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2.5 text-xs leading-relaxed text-white/85 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100"><input className="mt-0.5 h-4 w-4 shrink-0 accent-[#d9ae6c]" type="checkbox" checked={accepted} disabled={busy} onChange={e=>setAccepted(e.target.checked)}/>I accept this equipment change and the deposit / saved-card amounts shown.</label>
        <p className="text-xs leading-relaxed text-white/60">Accepting continues the equipment update and may open secure payment.</p>
        <button className="min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" disabled={busy||!accepted} onClick={()=>void acceptUpdatedSecurity()}>Accept updated security terms &amp; continue</button>
      </div>}
      <div className="mt-3 flex flex-wrap gap-3">
        {r.quoteAcceptanceEnabled && !r.quoteAcceptanceRequired && !r.requiresAcceptance && r.status === "prepared" && !actionsUnavailable && <button type="button" disabled={busy} onClick={async()=>{if(actionPending.current)return;actionPending.current=true;setBusy(true);setMessage(null);try{const result=await continueQuote({token,bookingId:bookingId as any,additionId:r.id,expectedSnapshot:r.quoteAcceptanceSnapshot});if(result.url){const url=approvedStripeCheckoutUrl(result.url);if(!url)throw Error("Invalid payment link");window.location.assign(url);}else if(active.current)setMessage(result.status === "team_completion_required" ? "The team will complete this equipment update." : "The update is being checked.");}catch{if(active.current)setMessage("The payment status needs checking. Please ask the team here.");}finally{actionPending.current=false;if(active.current)setBusy(false);}}} className="min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 font-semibold text-[#17120d] disabled:opacity-40">Continue equipment update</button>}
        {needsTerms && r.status === "awaiting_payment" && !actionsUnavailable && <p role="note" data-testid="addition-payment-locked" className="text-xs text-amber-100/75">Accept the updated security terms above to unlock payment.</p>}
        {paymentUrl && !r.requiresAcceptance && r.status === "awaiting_payment" && !actionsUnavailable && (
          <a
            data-testid="addition-payment-link"
            href={paymentUrl}
            onClick={event => { if (!isCurrent(mainDeadline)) { event.preventDefault(); setTick(value => value + 1); } }}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
          >
            Review & pay {formatGbp(r.creditOptIn ? r.cardDuePence / 100 : r.amount)}
          </a>
        )}
        {r.url && !paymentUrl && r.status === "awaiting_payment" && !actionsUnavailable && <p role="alert" className="text-xs text-amber-100/80">Secure payment link unavailable · ask us here for a fresh link.</p>}
        {r.sessionId &&
          ["paid", "requires_action", "held", "failed"].includes(r.status) && (
            <button
              disabled={busy}
              onClick={() => void approve()}
              className="rounded-full border border-white/15 px-4 py-2 text-xs text-white/75 disabled:opacity-40"
            >
              {busy
                ? "Processing update…"
                : r.status === "requires_action"
                  ? "Continue bank approval"
                  : "Continue equipment update"}
            </button>
          )}
      </div>
      {creditSettlementPending ? <p role="status" data-testid="addition-credit-processing" className="mt-3 text-xs leading-relaxed text-amber-100/80">Your credit-funded item update is being checked. Your existing rental stays unchanged until confirmed.</p> : paymentDeadlineUnavailable && <p role="status" data-testid="addition-quote-expired" className="mt-3 text-xs leading-relaxed text-amber-100/80">{serverTime === null ? "Checking the quote deadline…" : "This quote is no longer available. If you already paid, we’re checking the payment; otherwise ask the team here for a new quote."}</p>}
      {message && (
        <p role="status" className="mt-2 text-xs text-amber-100">
          {message}
        </p>
      )}
    </aside>
  );
}

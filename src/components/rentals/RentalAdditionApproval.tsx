"use client";
import {ASSESSMENT_SECURITY_POLICY_VERSION,isSetupIntentSecurityPolicy} from "../../../shared/rentalSecurity";

import {securityAmendmentConsentText,securityAmendmentTermsSnapshot} from "../../../shared/savedCardSecurity";
import { useEffect,useRef,useState } from "react";
import { useAction, useMutation } from "convex/react";
import { loadStripe } from "@stripe/stripe-js";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";

const quoteDateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });

const withdrawalMessages = {
  withdrawing: {
    title: "Withdrawing equipment addition",
    detail: "We’re checking whether the original payment went through before closing this addition.",
  },
  refund_pending: {
    title: "Addition refund processing",
    detail: "We’ll update you when the payment provider confirms the refund to your original payment method.",
  },
  refund_failed: {
    title: "Addition refund needs review",
    detail: "The refund did not complete. The team is checking what happened.",
  },
  refund_review: {
    title: "Addition refund needs review",
    detail: "The team is checking the original payment. The refund is unconfirmed.",
  },
} as const;
const resumableAdditionStates = ["paid", "requires_action", "held", "failed"];

type AdditionApprovalProps = {
  token: string;
  bookingId: string;
  expectedAdditionId?: string;
  excludedAdditionIds?: ReadonlyMap<string, string>;
  onReply?: (draft: string) => void;
};

export function RentalAdditionApproval(props: AdditionApprovalProps) {
  const read = useRentalAdditionRead(props.token, props.bookingId, !!props.expectedAdditionId);
  return <RentalAdditionApprovalCard key={JSON.stringify([props.token, props.bookingId, props.expectedAdditionId])} {...props} read={read} />;
}

export function useRentalAdditionRead(token: string, bookingId: string | undefined, hasOfferMessage: boolean) {
  const scope = JSON.stringify([token, bookingId]);
  const [retry, setRetry] = useState({ scope, attempt: 0 });
  const readAttempt = retry.scope === scope ? retry.attempt : 0;
  const { data, failed: queryFailed } = useOptionalConvexQuery(api.rentalAdditionState.customerState, bookingId ? {
    token,
    bookingId: bookingId as any,
    ...(readAttempt ? { readAttempt } : {}),
  } : "skip");
  const timedOut = useChatReadTimeout(bookingId && (hasOfferMessage || readAttempt > 0) && data === undefined && !queryFailed
    ? JSON.stringify([scope, readAttempt])
    : null);
  return {
    data,
    timedOut,
    failed: queryFailed || timedOut,
    retrying: readAttempt > 0 && data === undefined,
    retry: () => setRetry(previous => ({ scope, attempt: previous.scope === scope ? previous.attempt + 1 : 1 })),
  };
}

export function RentalAdditionApprovalCard({ token, bookingId, expectedAdditionId, excludedAdditionIds, onReply, read, showRecovery = true }: AdditionApprovalProps & {
  read: ReturnType<typeof useRentalAdditionRead>;
  showRecovery?: boolean;
}) {
  const { data: r, timedOut, failed, retrying, retry } = read;
  const retryFocus = useRef(false);
  const readResult = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (r === undefined || !retryFocus.current) return;
    retryFocus.current = false;
    if (document.activeElement === document.body) readResult.current?.focus();
  }, [r]);
  if (failed || retrying) {
    if (!showRecovery) return null;
    return <aside data-testid="rental-addition-read-error" className="renter-chat-glass mx-3 my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
      <p role="status">{timedOut ? "Your equipment update took too long to load." : failed ? "Couldn’t load your equipment update." : "Checking your equipment update…"}</p>
      <button type="button" aria-disabled={!failed} onClick={event => {
        if (!failed) return;
        retryFocus.current = document.activeElement === event.currentTarget;
        retry();
      }} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">
        {failed ? "Retry equipment update" : "Checking…"}
      </button>
    </aside>;
  }
  const current = r && (!expectedAdditionId || expectedAdditionId === String(r.id)) ? r : null;
  if (current && excludedAdditionIds?.has(String(current.id))) return null;
  if (!current && (!expectedAdditionId || r === undefined)) return null;
  return <div ref={readResult} tabIndex={-1} className="min-w-0 rounded-xl focus:outline focus:outline-2 focus:outline-amber-100">
    {current ? <RentalAdditionForProposal key={String(current.id)} token={token} bookingId={bookingId} r={current} onReply={onReply} />
      : <p role="status" className="renter-chat-glass mt-2 rounded-xl p-3 text-xs text-white/75">This equipment offer is no longer current. Check your rental for the latest update.</p>}
  </div>;
}

function RentalAdditionForProposal({token,bookingId,r,onReply}:{token:string;bookingId:string;r:any;onReply?: (draft: string) => void}) {
  const acceptSecurity=useAction(api.rentalAdditions.acceptEquipmentSecurity);
  const useAccountCredit=useAction(api.rentalAdditions.useAccountCredit);
  const acceptQuote=useMutation(api.rentalAdditionState.acceptAdditionQuote);
  const continueQuote=useAction(api.rentalAdditions.continueAcceptedQuote);
  const [acceptedSecuritySnapshot, setAcceptedSecuritySnapshot] = useState<string | null>(null);
  const resume = useAction(api.rentalAdditions.resumeByCustomer);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  const [clock, setClock] = useState<{ id: string; token: string; serverNow: number; observedAt: number; observedWallAt: number } | null>(null);
  const [tick, setTick] = useState(0);
  const active=useRef(true),actionPending=useRef(false);
  const latestAddition = useRef(r);
  latestAddition.current = r;
  const messageTeam = (label: string, draft: string) => onReply && <button type="button" onClick={() => onReply(draft)}
    className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">{label}</button>;
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
  const needsTerms = !!r?.requiresAcceptance && ["awaiting_acceptance", "awaiting_payment", "prepared"].includes(r.status);
  const mainDeadline = needsTerms ? r?.securityAcceptanceDeadline : r?.status === "awaiting_payment" ? r.expiresAt : r?.quoteAcceptanceEnabled && r?.status === "prepared" ? r.quoteAcceptanceDeadline : null;
  const creditDeadline = !needsTerms && !r?.creditOptIn && (r?.status === "awaiting_payment" || r?.creditChoiceBeforePayment) ? r.creditChoiceDeadline : null;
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
  const securitySnapshot = securityAmendmentTermsSnapshot(r.priorDeposit, r.depositAmount, r.priorSavedCardLimit, r.savedCardLimit, r.securityPolicyVersion);
  const accepted = acceptedSecuritySnapshot === securitySnapshot;
  const latestSecuritySnapshot = useRef(securitySnapshot);
  latestSecuritySnapshot.current = securitySnapshot;
  useEffect(() => setAcceptedSecuritySnapshot(null), [securitySnapshot]);
  if (!r) return null;
  const creditSettlementPending = r.creditOptIn && r.cardDuePence === 0 && !["applied", "applied_draft"].includes(r.status);
  const deadlineRequired = needsTerms || r.status === "awaiting_payment" || r.quoteAcceptanceEnabled && r.status === "prepared";
  const serverTime = clock && clock.id === r.id && clock.token === token ? conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) : null;
  const paymentDeadlineUnavailable = deadlineRequired && (typeof mainDeadline !== "number" || !Number.isFinite(mainDeadline) || serverTime === null || mainDeadline <= serverTime);
  const creditChoiceUnavailable = typeof creditDeadline !== "number" || !Number.isFinite(creditDeadline) || serverTime === null || creditDeadline <= serverTime;
  const actionsUnavailable = paymentDeadlineUnavailable || creditSettlementPending || r.quoteAcceptanceRequired;
  const paymentUrl = r.fundingSwitchPending ? null : approvedStripeCheckoutUrl(r.url);
  const paymentLinkNeeded = r.status === "awaiting_payment" && !r.requiresAcceptance && !actionsUnavailable;
  const paymentLinkMissing = paymentLinkNeeded && !r.fundingSwitchPending && !paymentUrl;
  const paymentStillDue = ["prepared", "awaiting_acceptance", "awaiting_payment"].includes(r.status) &&
    !paymentDeadlineUnavailable && !creditSettlementPending && !r.fundingSwitchPending && !paymentLinkMissing;
  const applied = ["applied", "applied_draft"].includes(r.status);
  function isCurrent(deadline: number | null | undefined) {
    return !!clock && clock.id === r?.id && clock.token === token && typeof deadline === "number" && Number.isFinite(deadline) && conservativeServerTime(clock.serverNow, clock.observedAt, clock.observedWallAt, performance.now(), Date.now()) < deadline;
  }
  async function confirmEquipmentQuote() {
    const snapshot = r.quoteAcceptanceSnapshot;
    if (actionPending.current || !snapshot || !isCurrent(mainDeadline)) return;
    actionPending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await withActionDeadline(
        acceptQuote({ token, bookingId: bookingId as any, additionId: r.id, expectedSnapshot: snapshot, confirmed: true }),
        "Equipment quote acknowledgement timed out",
      );
      if (result?.accepted !== true) throw Error("Incomplete equipment quote acknowledgement");
    } catch {
      if (active.current && latestAddition.current.quoteAcceptanceRequired && latestAddition.current.quoteAcceptanceSnapshot === snapshot) {
        setMessage("The quote changed or could not be confirmed. Please review it again.");
      }
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function approve() {
    const sessionId = r.sessionId;
    if(actionPending.current || !sessionId || !resumableAdditionStates.includes(r.status))return;
    actionPending.current=true;setBusy(true);
    setMessage(null);
    const sessionStillCurrent = () => {
      const current = latestAddition.current;
      return active.current && current.id === r.id && current.sessionId === sessionId
        && resumableAdditionStates.includes(current.status) && !current.paymentReviewRequired
        && !current.creditReviewRequired && !current.pickupVerificationRequired;
    };
    const bankApprovalStillRequired = () => {
      const currentStatus = latestAddition.current.status;
      // A paid or failed read can lag the fresh provider response. A move
      // away from an already observed bank-approval state should stop it.
      return sessionStillCurrent() && (currentStatus === "requires_action"
        || (currentStatus === r.status && (r.status === "paid" || r.status === "failed")));
    };
    const resumeExactSession = () => withActionDeadline(
      resume({ token, bookingId: bookingId as any, additionId: r.id, expectedSessionId: sessionId }),
      "Equipment update acknowledgement timed out",
    );
    try {
      const result = await resumeExactSession();
      if(!sessionStillCurrent())return;
      if (result.clientSecret) {
        if (!bankApprovalStillRequired() || result.status !== "requires_action") return;
        const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
        if (!key)
          throw Error("Bank approval is unavailable. Contact the team.");
        const stripe = await withActionDeadline(loadStripe(key), "Bank approval loading timed out");
        if(!bankApprovalStillRequired())return;
        if (!stripe) throw Error("Bank approval could not open.");
        const confirmation = await stripe.confirmCardPayment(
          result.clientSecret,
        );
        if(!sessionStillCurrent())return;
        if (confirmation.error)
          throw Error(
            confirmation.error.message ?? "Your bank did not approve the hold.",
          );
        const final = await resumeExactSession();
        if(!sessionStillCurrent())return;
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
              : result.status === "expired"
                ? "This payment link expired. Ask the team for an updated quote."
              : "Please contact the team to resolve the payment or security update.",
        );
    } catch {
      if(sessionStillCurrent())setMessage("We couldn't confirm the equipment update. Check this conversation or ask the team before trying again.");
    } finally {
      actionPending.current=false;if(active.current)setBusy(false);
    }
  }
  async function applyCredit() {
    if(actionPending.current)return;
    if(!isCurrent(mainDeadline)||(!r.creditOptIn&&!isCurrent(creditDeadline))){setTick(value=>value+1);return;}
    actionPending.current=true;setBusy(true);setMessage(null);
    try {
      const sourceSessionId = r.creditOptIn ? r.creditChoiceSourceSessionId : r.sessionId;
      const result=await withActionDeadline(
        useAccountCredit({token,bookingId:bookingId as any,additionId:r.id,expectedAmount:r.amount,expectedRentalCharge:r.rentalCharge,expectedSecurityCharge:r.securityCharge,expectedSessionId:sourceSessionId??undefined}),
        "Equipment credit confirmation timed out",
      );
      if(!active.current)return;
      if(result.url){
        const current = latestAddition.current;
        if (current.status !== "awaiting_payment" || current.pickupVerificationRequired || current.requiresAcceptance || current.quoteAcceptanceRequired || current.creditReviewRequired || current.paymentReviewRequired ||
            (current.creditOptIn && current.cardDuePence === 0) || !isCurrent(current.expiresAt)) return;
        const url=approvedStripeCheckoutUrl(result.url);
        if(!url)throw Error("The secure payment link could not be verified.");
        window.location.assign(url);
      }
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
      const result=await withActionDeadline(
        acceptSecurity({token,bookingId:bookingId as any,additionId:r.id,expectedDeposit:r.depositAmount,expectedLimit:r.savedCardLimit??0,expectedTerms:securitySnapshot,confirmed:true}),
        "Updated equipment terms confirmation timed out",
      );
      if(!active.current || latestAddition.current.pickupVerificationRequired || latestAddition.current.paymentReviewRequired || latestSecuritySnapshot.current !== securitySnapshot)return;
      if(result.url){const paymentUrl=approvedStripeCheckoutUrl(result.url);if(!paymentUrl)throw Error("The secure payment link could not be verified.");window.location.assign(paymentUrl);}
      else setMessage(result.status === "payment_review" ? "The team is checking your payment." : "Your security response was recorded. Check this conversation for the equipment update status.");
    } catch {if(active.current && latestSecuritySnapshot.current === securitySnapshot)setMessage("We couldn't confirm the equipment update. Check this conversation or ask the team before trying again.");}
    finally {actionPending.current=false;if(active.current)setBusy(false);}
  }
  async function continueEquipmentUpdate() {
    if (actionPending.current || !r.quoteAcceptanceSnapshot) return;
    if (!isCurrent(mainDeadline)) { setTick(value => value + 1); return; }
    actionPending.current = true;
    setBusy(true);
    setMessage(null);
    const snapshot = r.quoteAcceptanceSnapshot;
    try {
      const result = await withActionDeadline(
        continueQuote({ token, bookingId: bookingId as any, additionId: r.id, expectedSnapshot: snapshot }),
        "Equipment payment acknowledgement timed out",
      );
      if (!active.current) return;
      const current = latestAddition.current;
      const paymentDeadline = current.status === "prepared" ? current.quoteAcceptanceDeadline : current.expiresAt;
      if (current.pickupVerificationRequired || current.quoteAcceptanceSnapshot !== snapshot || !["prepared", "awaiting_payment"].includes(current.status) ||
          current.requiresAcceptance || current.quoteAcceptanceRequired || current.creditReviewRequired || current.paymentReviewRequired ||
          current.creditOptIn && current.cardDuePence === 0) return;
      if (result.url) {
        if (!isCurrent(paymentDeadline)) return;
        const url = approvedStripeCheckoutUrl(result.url);
        if (!url) throw Error("Invalid payment link");
        window.location.assign(url);
      } else {
        setMessage(result.status === "team_completion_required" ? "The team will complete this equipment update." : "The update is being checked.");
      }
    } catch {
      if (active.current) setMessage("The payment status needs checking. Please ask the team here.");
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }
  const withdrawal = Object.hasOwn(withdrawalMessages, r.status)
    ? withdrawalMessages[r.status as keyof typeof withdrawalMessages] : null;
  if (withdrawal) return (
    <aside role="status" data-testid="addition-withdrawal-status" className="relative mt-3 overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.17),transparent_45%),linear-gradient(145deg,#292a2c,#17181b_55%,#1c1b1b)] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] sm:p-5">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M4 8h12a4 4 0 0 1 0 8H8"/><path d="m7 5-3 3 3 3"/><path d="m11 13-3 3 3 3"/></svg></span>
        <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-100/65">Equipment update</p><h3 className="mt-1 text-base font-semibold">{withdrawal.title}</h3></div>
      </div>
      <div className="mt-4 flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-2.5">
        <SmartImage fit="contain" src={r.imageSources?.[0]} fallbackSources={r.imageSources?.slice(1)} alt={`${r.title} listing photo`} className="h-14 w-16 shrink-0 rounded-xl border border-white/10 bg-black/25" />
        <p className="min-w-0 break-words text-sm font-medium text-white/90">{r.qty}× {rentalTitle(r.title)}</p>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-white/70">{withdrawal.detail}</p>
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
  if (r.paymentReviewRequired && !applied) return (
    <aside role="status" data-testid="addition-payment-review" className="renter-chat-glass my-3 rounded-2xl border border-amber-100/20 p-5 text-white">
      <h3 className="text-base font-semibold">Equipment payment under review</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/75">The team is checking your payment for {rentalTitle(r.title)}. Your rental stays as booked while we check.</p>
    </aside>
  );
  if (r.pickupVerificationRequired && !applied) return (
    <aside role="status" data-testid="addition-pickup-verification" className="renter-chat-glass my-3 rounded-2xl border border-amber-100/20 p-5 text-white">
      <h3 className="text-base font-semibold">Verification needed for the added item</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/75">Didit verification must be valid at the new pickup.</p>
      {messageTeam("Ask about pickup verification", "Can you check my verification for the equipment I’m adding and confirm the pickup time?")}
    </aside>
  );
  return (
    <aside data-testid="rental-addition-card" className="@container/addition-card my-3 min-w-0 max-w-3xl overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.18),transparent_48%),linear-gradient(145deg,rgba(42,43,45,.96),rgba(22,23,26,.97)_55%,rgba(31,28,25,.96))] px-4 py-4 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.22)] backdrop-blur-2xl sm:px-5 sm:py-5">
      <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/70">Equipment update</p>
      <h3 className="mt-1 text-lg font-semibold tracking-tight text-white">Add to your rental</h3>
      <div className="mt-3 flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[.035] p-2 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
        <SmartImage fit="contain" src={r.imageSources?.[0]} fallbackSources={r.imageSources?.slice(1)} alt={`${r.title} listing photo`} className="h-[84px] w-[96px] shrink-0 rounded-2xl border border-white/10 bg-black/25 @min-[25rem]/addition-card:h-28 @min-[25rem]/addition-card:w-40" />
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold leading-snug text-white/95">{r.qty}× {rentalTitle(r.title)}</p>
          <p className="mt-1 text-xs leading-relaxed text-white/65">{applied ? "This update has been applied." : creditSettlementPending ? "Stock confirmation pending" : ["paid", "held", "requires_action"].includes(r.status) ? "Your update is being processed." : "Items join your order after payment and any required bank approval."}</p>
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
        {r.quoteAcceptanceSnapshot ? <p>Rental dates: {quoteDateFormat.formatRange(r.start, r.end)}</p> : <p>This quote needs checking by the team.</p>}
        {(r.pickupTime || r.returnTime) && <p className="mt-2 text-xs text-white/75">Booking pickup: {r.pickupTime ?? "time not recorded"} · return: {r.returnTime ?? "time not recorded"}</p>}
        {r.savedCardLimit != null && <p className="mt-2 text-xs text-white/75">Saved-card limit: {formatGbp(r.priorSavedCardLimit ?? 0)} → {formatGbp(r.savedCardLimit)} · refundable security: {formatGbp(r.priorDeposit ?? 0)} → {formatGbp(r.depositAmount)}</p>}
        <p className="mt-2 text-xs text-white/65">Review the item, price and security above. This confirms the quote; payment and any security approval are separate.</p>
        <button type="button" disabled={busy || !r.quoteAcceptanceSnapshot || paymentDeadlineUnavailable} onClick={() => void confirmEquipmentQuote()} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 font-semibold text-[#17120d] disabled:opacity-40">{busy ? "Checking confirmation…" : "Confirm equipment quote"}</button>
      </div>}
      {!actionsUnavailable && !creditChoiceUnavailable && !r.draftReplacement && !r.requiresAcceptance && !r.creditOptIn && r.availableAccountCreditPence > 0 && (r.status === "awaiting_payment" || r.creditChoiceBeforePayment) && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[.045] px-3 py-2.5">
        <p className="text-xs leading-relaxed text-white/70">Available account credit · <span className="font-semibold text-emerald-100">{formatGbp(r.availableAccountCreditPence / 100)}</span><br/><span className="text-[10px] text-white/60">Credit covers rental charges, not security. We check the current payment first. Items may be confirmed immediately or you may continue to secure card payment.</span></p>
        <button type="button" data-testid="addition-use-account-credit" disabled={busy} onClick={()=>void applyCredit()} className="inline-flex min-h-[45px] w-full items-center justify-center rounded-xl border border-emerald-200/20 bg-gradient-to-r from-emerald-200/[.12] to-emerald-200/[.04] px-3 py-2 text-xs font-semibold text-emerald-50 shadow-[inset_0_1px_rgba(255,255,255,.06)] hover:border-emerald-200/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100 disabled:opacity-40">{r.fundingSwitchPending ? "Check card payment and retry" : "Use credit & continue"}</button>
      </div>}
      {r.fundingSwitchPending && <p role="status" className="mt-2 text-xs text-amber-100/80">We’re checking the original card payment before switching to credit.</p>}
      {r.creditOptIn && <p data-testid="addition-credit-status" className="mt-2 text-[11px] text-emerald-100/70">{applied ? "Account credit was used for this confirmed item update." : paymentDeadlineUnavailable && !creditSettlementPending ? "Any reserved account credit will be reconciled as this quote closes." : "Your account credit is reserved for this item update and is only spent once it is confirmed."}</p>}
      {isSetupIntentSecurityPolicy(r.securityPolicyVersion) && <p className="mt-2 text-[11px] leading-relaxed text-white/45">No deposit or card hold is added; your existing saved-card terms remain in place.</p>}
      {needsTerms&&!actionsUnavailable&&<div className="mt-4 space-y-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-white/[.06] to-[#b9854e]/[.04] p-4 shadow-[inset_0_1px_rgba(255,255,255,.05)]">
        <p className="text-sm">Refundable deposit {formatGbp(r.priorDeposit??0)} → {formatGbp(r.depositAmount)}{r.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&<><br/>Combined damage / late-fee limit {formatGbp(r.priorSavedCardLimit??0)} → {formatGbp(r.savedCardLimit??0)}</>}</p>
        <p className="text-xs text-white/60">Retained deposit reduces the same assessed loss. Notice and dispute rights remain unchanged.</p>
        <details className="rounded-xl border border-white/10 bg-black/15 px-3 text-xs text-white/70"><summary className="min-h-11 cursor-pointer content-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Read updated security terms</summary><p className="border-t border-white/10 py-3 leading-relaxed">{securityAmendmentConsentText(r.savedCardLimit??0,r.depositAmount,r.priorSavedCardLimit??0,r.priorDeposit??0,r.securityPolicyVersion)}</p></details>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2.5 text-xs leading-relaxed text-white/85 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100"><input className="mt-0.5 h-4 w-4 shrink-0 accent-[#d9ae6c]" type="checkbox" checked={accepted} disabled={busy} onChange={e=>setAcceptedSecuritySnapshot(e.target.checked ? securitySnapshot : null)}/>I accept this equipment change and the deposit / saved-card amounts shown.</label>
        <p className="text-xs leading-relaxed text-white/60">Accepting continues the equipment update and may open secure payment.</p>
        <button className="min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" disabled={busy||!accepted} onClick={()=>void acceptUpdatedSecurity()}>Accept updated security terms &amp; continue</button>
      </div>}
      <div className="mt-3 flex flex-wrap gap-3">
        {r.quoteAcceptanceEnabled && !r.quoteAcceptanceRequired && !r.requiresAcceptance && r.status === "prepared" && !actionsUnavailable && <button type="button" disabled={busy || !r.quoteAcceptanceSnapshot} onClick={() => void continueEquipmentUpdate()} className="min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 font-semibold text-[#17120d] disabled:opacity-40">Continue equipment update</button>}
        {needsTerms && r.status === "awaiting_payment" && !actionsUnavailable && <p role="note" data-testid="addition-payment-locked" className="text-xs text-amber-100/75">Accept the updated security terms above to unlock payment.</p>}
        {paymentUrl && paymentLinkNeeded && (
          <a
            data-testid="addition-payment-link"
            href={paymentUrl}
            onClick={event => {
              const current = latestAddition.current;
              if (!isCurrent(current.expiresAt) || current.fundingSwitchPending || current.status !== "awaiting_payment" ||
                  current.requiresAcceptance || current.quoteAcceptanceRequired || current.pickupVerificationRequired ||
                  current.creditReviewRequired || current.paymentReviewRequired || approvedStripeCheckoutUrl(current.url) !== paymentUrl) {
                event.preventDefault();
                setTick(value => value + 1);
              }
            }}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
          >
            Review & pay {formatGbp(r.creditOptIn ? r.cardDuePence / 100 : r.amount)}
          </a>
        )}
        {paymentLinkMissing && <div className="w-full rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3">
          <p role="status" className="text-xs text-amber-100/80">The secure card payment link isn’t available.</p>
          {messageTeam("Ask about this payment", "Can you check the payment link for the equipment I’m adding?")}
        </div>}
        {r.sessionId &&
          resumableAdditionStates.includes(r.status) && (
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
      {creditSettlementPending ? <div className="mt-3">
        <p role="status" data-testid="addition-credit-processing" className="text-xs leading-relaxed text-amber-100/80">We’re checking stock. Your rental stays as booked while we confirm.</p>
        {r.creditChoiceBeforePayment && !paymentDeadlineUnavailable && <button type="button" disabled={busy} onClick={() => void applyCredit()} className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-emerald-200/20 bg-emerald-200/[.07] px-3 text-xs font-semibold text-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100 disabled:opacity-40">{busy ? "Checking stock…" : "Retry credit payment"}</button>}
      </div> : paymentDeadlineUnavailable && <div className="mt-3">
        <p role="status" data-testid="addition-quote-expired" className="text-xs leading-relaxed text-amber-100/80">{serverTime === null ? "Checking the quote deadline…" : r.status === "awaiting_payment" ? "This quote has expired. If you already paid, ask us to check your payment before paying again." : "This quote has expired. Ask the team for a fresh quote."}</p>
        {serverTime !== null && (r.status === "awaiting_payment"
          ? messageTeam("Ask about this payment", "Can you check the payment status of the equipment I’m adding? The quote has expired.")
          : messageTeam("Ask for a fresh quote", "Can I get a fresh quote for the equipment I’m adding? The original quote has expired."))}
      </div>}
      {message && (
        <div className="mt-2 text-xs text-amber-100">
          <p role="status">{message}</p>
          {/\b(?:ask|contact) (?:the team|us)\b/i.test(message) && messageTeam("Message the team", "Could you help me check the status of the equipment I’m adding?")}
        </div>
      )}
    </aside>
  );
}

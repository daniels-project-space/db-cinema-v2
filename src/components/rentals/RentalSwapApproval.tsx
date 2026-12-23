"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { SmartImage } from "@/components/SmartImage";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { ChatAperture } from "./ChatAperture";

const actionStates = ["awaiting_acceptance", "accepted", "awaiting_payment", "refund_pending"];
const canOpenSwapPayment = (status: string) => status === "awaiting_acceptance" || status === "accepted" || status === "awaiting_payment";
const swapDeadlineOpen = (expiresAt: number, now: number | null) => now !== null && Number.isSafeInteger(expiresAt) && expiresAt > now;
const returnDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function RentalSwapApproval({token,bookingId,swapId,onReply}:{token:string;bookingId:string;swapId:string;onReply?:()=>void}) {
  return <RentalSwapApprovalForProposal key={JSON.stringify([token,bookingId,swapId])} token={token} bookingId={bookingId} swapId={swapId} onReply={onReply} />;
}

function RentalSwapApprovalForProposal({token,bookingId,swapId,onReply}:{token:string;bookingId:string;swapId:string;onReply?:()=>void}) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: proposal, failed: queryFailed } = useOptionalConvexQuery(api.rentalSwapState.customerProposal, {
    token,
    bookingId: bookingId as any,
    id: swapId as any,
    ...(readAttempt ? { readAttempt } : {}),
  });
  const timedOut = useChatReadTimeout(proposal === undefined && !queryFailed ? String(readAttempt) : null);
  const failed = queryFailed || timedOut;
  const retryFocus = useRef(false);
  const readResult = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (proposal === undefined || !retryFocus.current) return;
    retryFocus.current = false;
    if (document.activeElement === document.body) readResult.current?.focus();
  }, [proposal]);
  const accept=useAction(api.rentalSwapPayments.accept);
  const decline=useMutation(api.rentalSwapState.customerDecline);
  const [confirmedDelta,setConfirmedDelta]=useState<number | null>(null),[useAccountCredit,setUseAccountCredit]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [decisionRecorded,setDecisionRecorded]=useState(false);
  const [unconfirmedDecline,setUnconfirmedDecline]=useState(false);
  const [unconfirmedAcceptance,setUnconfirmedAcceptance]=useState<{ deltaPence: number; useAccountCredit: boolean } | null>(null);
  const active=useRef(true),actionPending=useRef(false);
  const declineAttempt=useRef(0);
  const latestProposal = useRef(proposal);
  latestProposal.current = proposal;
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
  const [clock,setClock]=useState<{id:string;token:string;serverNow:number;observedAt:number;observedWallAt:number}|null>(null);
  const latestClock = useRef(clock);
  latestClock.current = clock;
  const [,setTick]=useState(0);
  useEffect(()=>{if(!proposal||!Number.isFinite(proposal.serverNow)){setClock(null);return;}setClock({id:swapId,token,serverNow:proposal.serverNow,observedAt:performance.now(),observedWallAt:Date.now()});},[proposal?.serverNow,swapId,token]);
  const initialDecision = proposal?.status === "awaiting_acceptance" && !proposal.actionBlocked;
  const liveDelta = proposal?.deltaPence;
  useEffect(() => {
    if (liveDelta === undefined) return;
    setConfirmedDelta(previous => previous === liveDelta ? previous : null);
  }, [liveDelta]);
  useEffect(() => {
    if (!proposal?.actionBlocked) return;
    setConfirmedDelta(null);
    setUseAccountCredit(false);
  }, [proposal?.actionBlocked]);
  const awaitingCardPayment = !!proposal && (proposal.status === "accepted" || proposal.status === "awaiting_payment")
    && proposal.deltaPence > 0 && proposal.cardDuePence > 0;
  const deadline = initialDecision || awaitingCardPayment ? proposal?.expiresAt ?? null : null;
  useEffect(()=>{
    if(deadline==null||!clock||clock.id!==swapId||clock.token!==token)return;
    const refresh=()=>setTick(value=>value+1);
    refresh();
    const remaining=deadline-conservativeServerTime(clock.serverNow,clock.observedAt,clock.observedWallAt,performance.now(),Date.now());
    const timer=remaining>0?window.setTimeout(refresh,Math.min(remaining+25,2147483647)):undefined;
    document.addEventListener("visibilitychange",refresh);
    return ()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};
  },[deadline,clock,swapId,token]);
  if (failed || (readAttempt > 0 && proposal === undefined)) {
    return <section data-testid="rental-swap-read-error" className="renter-chat-glass mt-3 min-w-0 rounded-2xl p-3 text-xs text-white/80">
      <p role="status">{timedOut ? "The equipment change took too long to load." : failed ? "Couldn’t load the equipment change." : "Checking the equipment change…"}</p>
      <button type="button" aria-disabled={!failed} onClick={event => {
        if (!failed) return;
        retryFocus.current = document.activeElement === event.currentTarget;
        if (!unconfirmedAcceptance) {
          setConfirmedDelta(null);
          setUseAccountCredit(false);
        }
        setReadAttempt(attempt => attempt + 1);
      }} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">
        {failed ? "Retry equipment change check" : "Checking…"}
      </button>
    </section>;
  }
  if(proposal===undefined)return <p role="status" className="mt-3 text-xs text-white/60">Loading equipment proposal…</p>;
  if(proposal===null)return <h3 ref={readResult} tabIndex={-1} role="status" className="mt-3 text-xs text-white/60">This equipment proposal is unavailable for this account.</h3>;

  const readClock = () => {
    const observed = latestClock.current;
    return observed && observed.id === swapId && observed.token === token
      ? conservativeServerTime(observed.serverNow,observed.observedAt,observed.observedWallAt,performance.now(),Date.now())
      : null;
  };
  const now=readClock();
  const proposalAwaitingDecision = initialDecision;
  const confirmed = confirmedDelta === proposal.deltaPence;
  const decisionAcknowledged = proposalAwaitingDecision && decisionRecorded;
  const pending=proposalAwaitingDecision&&!decisionAcknowledged, expired=pending&&!swapDeadlineOpen(proposal.expiresAt,now);
  const acceptanceNeedsChecking = pending && unconfirmedAcceptance !== null;
  const originalPriceChanged = acceptanceNeedsChecking && unconfirmedAcceptance.deltaPence !== proposal.deltaPence;
  const cardDeadlinePassed = awaitingCardPayment && now !== null && !swapDeadlineOpen(proposal.expiresAt,now);
  const refundAwaitingApproval = proposal.refundAwaitingApproval;
  const canContinue=!proposal.actionBlocked && (pending&&!expired&&!originalPriceChanged||["accepted","awaiting_payment","refund_pending"].includes(proposal.status)
    && !refundAwaitingApproval && (!awaitingCardPayment || now !== null && !cardDeadlinePassed));
  const returningPayment=proposal.status==="refund_compensating";
  const paymentReturned=proposal.status==="refunded";
  const reversingPayment=returningPayment||paymentReturned;
  const updatedKit=proposal.status==="applied"&&!proposal.stockPending;
  const changes=proposal.changes?.length?proposal.changes:[{oldTitle:proposal.oldTitle,newTitle:proposal.newTitle,quantity:proposal.quantity,oldImageSources:proposal.oldImageSources,newImageSources:proposal.newImageSources}];
  const returnLabels = proposal.returnWindows?.map(({ date, time }) =>
    date !== null && Number.isFinite(new Date(date).getTime())
      ? `${returnDateFormat.format(date)}${time ? ` · ${time} London time` : ""}`
      : null) ?? [];
  const sharedReturn = returnLabels[0] && returnLabels.every(label => label === returnLabels[0]) ? returnLabels[0] : null;
  const statusLabel=proposal.actionBlocked?"On hold":decisionAcknowledged?"Decision recorded":pending?(now===null?"Checking deadline":expired?"Expired":"Your decision"):
    refundAwaitingApproval?"Refund awaiting approval":
    proposal.stockPending?"Checking availability":
    proposal.status==="applied"?"Updated":
    proposal.status==="declined"?"Declined":
    returningPayment?"Returning the extra payment":
    proposal.status==="refund_pending"?"Processing refund":
    proposal.status==="review"?"Team review":
    proposal.status==="withdrawn"?"Withdrawn":
    proposal.status==="expired"?"Expired":
    cardDeadlinePassed?"Payment window ended":
    awaitingCardPayment&&now===null?"Checking payment deadline":
    proposal.status==="refunded"?"Refunded":"In progress";
  const statusCopy=proposal.actionBlocked?"This proposal can’t be acted on right now. Check your rental status or ask the team.":decisionAcknowledged?"Your decision has been recorded. Check your rental for the latest equipment.":
    refundAwaitingApproval?(returningPayment?"Your original kit stays booked. The team needs to approve the refund to your original card.":"The team needs to approve your refund. You don’t need to submit it again."):
    proposal.stockPending?"Availability is being checked.":
    proposal.status==="applied"?"Your equipment change is complete.":
    proposal.status==="declined"?"You declined this offer. It did not change your rental.":
    returningPayment?"The equipment change could not be completed. We’re returning the extra payment to your original card. Your original equipment stays booked.":
    proposal.status==="refund_pending"?(proposal.stockApplied?"The change is recorded; your refund is processing.":"The change is processing; your equipment has not changed yet."):
    proposal.status==="review"?"The team is reviewing this change.":
    pending&&now===null?"Checking the offer deadline…":proposal.status==="withdrawn"?"This offer was withdrawn. Ask the team for a new quote.":expired||proposal.status==="expired"?"This offer has expired. Ask the team for a new quote.":
    paymentReturned?"The card refund was sent. This change did not replace your equipment.":
    cardDeadlinePassed?"The payment window has ended. If you already paid, wait for the team to check the payment before trying again.":
    awaitingCardPayment&&now===null?"Checking the payment deadline…":
    canContinue&&!pending?"Continue below to finish this change.":"";
  const amountLabel=returningPayment?"Returning to original card":paymentReturned?"Refund sent to original card":proposal.deltaPence>0?"Additional payment":proposal.deltaPence<0?"Refund to original card":"No card difference";
  const amount=proposal.deltaPence===0?formatGbp(0):`${proposal.deltaPence>0?"+":"−"}${formatGbp(Math.abs(proposal.deltaPence)/100)}`;
  const availableCreditPence=Math.max(0,proposal.availableAccountCreditPence??0);
  const creditSelected=pending&&proposal.deltaPence>0&&useAccountCredit;
  const creditToApplyPence=creditSelected?Math.min(proposal.deltaPence,availableCreditPence):proposal.creditAppliedPence??0;
  const cardDuePence=proposal.deltaPence>0?Math.max(0,proposal.deltaPence-creditToApplyPence):0;
  const cardRefundAmount=proposal.cardDuePence??cardDuePence;
  const cardPortionLabel=pending&&!expired?"by card if accepted":awaitingCardPayment&&now!==null&&!cardDeadlinePassed?"due by card":proposal.status==="applied"?"paid by card":"quoted card portion";
  const continueLabel=proposal.deltaPence<0?"Continue equipment change and refund":cardDuePence>0?"Continue to secure payment":"Continue equipment change";
  const acceptLabel=proposal.deltaPence<0?"Accept equipment change & request refund":cardDuePence>0?"Accept equipment change & pay":creditToApplyPence>0?"Accept equipment change & use credit":"Accept equipment change";

  async function acceptChange() {
    if (actionPending.current || !canContinue || pending && (!confirmed || unconfirmedDecline)) return;
    const clickedAt = readClock();
    if ((pending || awaitingCardPayment) && !swapDeadlineOpen(proposal!.expiresAt,clickedAt)) {
      setTick(value => value + 1);
      return;
    }
    actionPending.current = true;
    setBusy(true);
    setNotice("");
    const choice = pending ? unconfirmedAcceptance ?? { deltaPence: proposal!.deltaPence, useAccountCredit: creditSelected }
      : { deltaPence: proposal!.deltaPence, useAccountCredit: !!proposal!.creditOptIn };
    try {
      const result = await withActionDeadline(
        accept({ token, id: proposal!.id, expectedDeltaPence: choice.deltaPence, confirmed: true, useAccountCredit: choice.useAccountCredit }),
        "Equipment confirmation timed out",
      );
      const current = latestProposal.current;
      if (active.current && !current) setUnconfirmedAcceptance(choice);
      if (!active.current || !current || current.actionBlocked || !actionStates.includes(current.status)) return;
      if (current.id !== proposal!.id || current.deltaPence !== choice.deltaPence) {
        setUnconfirmedAcceptance(choice);
        setNotice("The amount changed while we were checking your decision. Ask the team to check the original offer.");
        return;
      }
      if (!result || !result.url && !result.status && !result.applied && !result.refunded) throw Error("Incomplete equipment confirmation");
      if (result.url) {
        const checkedAt = readClock();
        if (!canOpenSwapPayment(current.status) || current.id !== proposal!.id || current.deltaPence !== choice.deltaPence
          || !swapDeadlineOpen(current.expiresAt,checkedAt)
          || (current.status !== "awaiting_acceptance" && (current.cardDuePence <= 0 || current.creditOptIn !== choice.useAccountCredit))) {
          setTick(value => value + 1);
          return;
        }
        const paymentUrl = approvedStripeCheckoutUrl(result.url);
        if (!paymentUrl) throw Error("The payment link could not be verified. Please contact the team.");
        setUnconfirmedAcceptance(null);
        window.location.assign(paymentUrl);
      } else {
        setUnconfirmedAcceptance(null);
        if (current.status === "awaiting_acceptance") setDecisionRecorded(true);
        setNotice(result.refunded ? "The additional payment was refunded."
          : result.status === "awaiting_review" ? "The refund needs team approval; we will update you here."
          : result.status === "needs_review" ? "The refund needs team review; we will update you here."
          : "The change is being processed. Please check back here.");
      }
    } catch {
      const currentStatus = latestProposal.current?.status;
      if (active.current && (!currentStatus || actionStates.includes(currentStatus))) {
        setUnconfirmedAcceptance(choice);
        setNotice("We couldn't confirm the change. Check this conversation, then retry with the same payment choice or ask the team before trying again.");
      }
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function declineChange() {
    if (actionPending.current || !pending || expired || acceptanceNeedsChecking || decisionRecorded) return;
    actionPending.current = true;
    const attempt = ++declineAttempt.current;
    setBusy(true);
    setNotice("");
    try {
      const request = decline({ token, id: proposal!.id }).then(result => {
        if (result?.declined !== true && result?.expired !== true) throw Error("Incomplete decline receipt");
        return result;
      });
      void request.then(result => {
        if (!active.current || declineAttempt.current !== attempt) return;
        const current = latestProposal.current;
        if (current?.id !== proposal!.id ||
          !["awaiting_acceptance", result.expired ? "expired" : "declined"].includes(current.status)) return;
        setUnconfirmedDecline(false);
        setDecisionRecorded(true);
        setNotice(result.expired ? "This proposal expired. Your existing kit and rental dates stay the same." : "Change declined. Your existing kit and rental dates stay the same.");
      }, () => {});
      await withActionDeadline(request, "Equipment decline acknowledgement timed out");
    } catch {
      if (active.current && latestProposal.current?.status === "awaiting_acceptance") {
        setUnconfirmedDecline(true);
        setNotice("We couldn’t confirm the decline. Retry it or ask the team before accepting this change.");
      }
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }

  return <section aria-label="Equipment change proposal" data-testid="rental-swap-approval" className="@container/swap-card relative isolate mt-3 w-full max-w-[680px] overflow-hidden rounded-[24px] border border-[#d6c6b8]/35 bg-[radial-gradient(ellipse_at_1%_0%,#d1cbc534,transparent_45%),radial-gradient(ellipse_at_100%_100%,#b58c5a26,transparent_48%),linear-gradient(145deg,#2c2e30,#181a1d_57%,#222120)] p-4 text-xs text-[#f5eee4] shadow-[0_14px_38px_#0005,inset_0_1px_4px_#fff6ea24] backdrop-blur-2xl sm:p-5">
    <div className="relative mb-2 flex justify-center"><span className="rounded-2xl border border-[#e4ba7e]/45 bg-[radial-gradient(circle_at_34%_29%,#b4884c38,#1d1b1880_73%)] shadow-[inset_0_1px_4px_#ffe2ac43,0_0_22px_#e2ab6a22]"><ChatAperture compact /></span></div>
    <header className="relative flex min-w-0 flex-col items-center justify-center gap-2 text-center">
      <div className="min-w-0">
        <h3 ref={readResult} tabIndex={-1} className="mt-1 rounded text-[clamp(20px,5.75cqw,33px)] font-bold leading-tight tracking-[-0.025em] text-[#fff8ec] focus:outline focus:outline-2 focus:outline-amber-100">{pending && !expired ? "Equipment-change offer" : "Equipment change"}</h3>
      </div>
      <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium ${pending&&!expired?"border-[#d8ae7a]/35 bg-[#d8ae7a]/10 text-[#f0cca1]":"border-white/10 bg-white/[0.04] text-white/65"}`}>{statusLabel}</span>
    </header>

    <div className="relative mt-3 grid gap-2">
      {changes.map((change:any,index:number)=>{
        const lineTotals=proposal.lineRentalTotals?.[index];
        const featureReplacement=pending&&!expired&&change.action!=="remove";
        const photoClass = "h-[90px] w-full rounded-lg border border-white/[0.08] bg-black/25 @min-[28rem]/swap-card:h-[132px]";
        const itemPanel = "min-w-0 self-stretch rounded-[14px] border p-1.5 @min-[28rem]/swap-card:p-2.5";
        const itemLabel = "mb-1 text-[10px] font-semibold uppercase leading-[14px] tracking-[0.12em]";
        return <article key={`${change.oldTitle}:${index}`} data-testid="swap-equipment-comparison" className={`grid min-w-0 grid-cols-1 items-start gap-1.5 rounded-[20px] border border-white/15 bg-[linear-gradient(145deg,rgba(255,255,255,.075),rgba(255,255,255,.025)_55%,rgba(216,174,122,.045))] p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.07)] backdrop-blur-xl @min-[28rem]/swap-card:gap-3 @min-[28rem]/swap-card:p-3 ${featureReplacement?"@min-[14rem]/swap-card:grid-cols-[minmax(0,1fr)_28px_minmax(0,1.3fr)]":"@min-[14rem]/swap-card:grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)]"}`}>
        <div className={`${itemPanel} border-white/[0.09] bg-black/15`}>
          <p className={`${itemLabel} text-white/65`}>{updatedKit||paymentReturned?"Original kit":returningPayment?"Stays booked":"Current"}</p>
          <SmartImage fit="contain" src={change.oldImageSources?.[0]} fallbackSources={change.oldImageSources?.slice(1)} alt={`${change.oldTitle} listing photo`} className={photoClass}/>
          <p className="mt-1.5 break-words text-xs font-medium leading-4 text-white/85">{change.quantity} × {change.oldTitle}</p>
        </div>
        {change.action === "remove" ? <span aria-hidden="true" className="grid h-7 w-7 place-items-center justify-self-center rounded-full border border-rose-200/15 bg-rose-200/[0.04] @min-[14rem]/swap-card:mt-12 text-sm text-rose-100/70">−</span> : <span aria-hidden="true" className="grid h-7 w-7 place-items-center justify-self-center rounded-full border border-[#d8ae7a]/30 bg-[#d8ae7a]/[0.12] text-[#f2ca91] shadow-[0_0_14px_rgba(216,174,122,.12)] @min-[14rem]/swap-card:mt-12 @min-[28rem]/swap-card:mt-[68px]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 rotate-90 @min-[14rem]/swap-card:rotate-0"><path d="M4 12h15m-5-5 5 5-5 5"/></svg></span>}
        {change.action === "remove" ? <div data-testid="renter-equipment-removal" className="flex min-h-[103px] min-w-0 flex-col justify-center rounded-xl border border-rose-200/10 bg-rose-200/[0.025] px-2.5 sm:min-h-[119px]">
          <p className="text-[9px] font-medium uppercase tracking-[0.14em] text-rose-100/55">Remove</p>
          <p className="mt-1 break-words text-[11px] font-medium leading-4 text-white/80">{change.quantity} × {change.oldTitle}</p>
          {lineTotals&&<p className="mt-1 text-[9px] tabular-nums text-white/50">New subtotal · {formatGbp(lineTotals.newTotalPence/100)}</p>}
          <p className="mt-1.5 text-[9px] leading-3 text-white/45">{proposal.status === "applied" && !proposal.stockPending ? "Removed from this rental." : "Stays on your rental until the change completes."}</p>
        </div> : <div data-testid="swap-proposed-equipment" className={`${itemPanel} ${featureReplacement?"border-[#e4ba7e]/30 bg-[#e6bd8b]/[.07]":"border-white/[0.09] bg-black/15"}`}>
          <p className={`${itemLabel} text-[#f6ce9d]`}>{updatedKit?"Updated kit":reversingPayment?"Not booked":"Proposed"}</p>
          <SmartImage fit="contain" src={change.newImageSources?.[0]} fallbackSources={change.newImageSources?.slice(1)} alt={`${change.newTitle} listing photo`} className={photoClass}/>
          <p className="mt-1.5 break-words text-xs font-semibold leading-4 text-white/90">{change.quantity} × {change.newTitle}</p>
        </div>}
        {!sharedReturn && returnLabels[index] && <p className="col-span-full border-t border-white/10 pt-2 text-[11px] leading-4 text-white/65"><strong className="font-medium text-white/80">Original return</strong> · {returnLabels[index]}</p>}
      </article>})}
    </div>

    <div className="relative mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-2xl border border-[#d8ae7a]/25 bg-[linear-gradient(110deg,rgba(222,180,123,.12),rgba(255,255,255,.025))] px-3 py-3 sm:px-4">
      <div className="min-w-0"><p className="text-xs font-semibold text-white/85">{reversingPayment?"Equipment change not applied":"Change to your rental total"}</p><p data-testid="swap-card-portion" className="mt-1 text-[11px] leading-4 text-white/80">{amountLabel}{!reversingPayment&&proposal.deltaPence>0&&creditToApplyPence>0?` · ${formatGbp(cardDuePence/100)} ${cardPortionLabel}`:""}</p></div>
      <strong className="shrink-0 text-xl font-semibold tabular-nums text-[#f3d0a2]">{reversingPayment?formatGbp(cardRefundAmount/100):amount}</strong>
      {reversingPayment&&creditToApplyPence>0&&<p data-testid="swap-compensation-credit" className="col-span-full border-t border-white/10 pt-2 text-[11px] leading-4 text-white/75">{formatGbp(creditToApplyPence/100)} in account credit {paymentReturned?"released":"will be released when the refund completes"}.</p>}
      {sharedReturn && <div data-testid="swap-original-return" className="col-span-full flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-white/10 pt-2 text-[11px] leading-4"><span className="text-white/70">Original return</span><strong className="font-medium text-white/90">{sharedReturn}</strong></div>}
    </div>
    {pending&&!expired&&proposal.deltaPence>0&&(availableCreditPence>0||creditSelected)&&<label className="relative mt-2 flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-200/20 bg-emerald-200/[.055] p-2.5 text-xs leading-4 text-white/80 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-emerald-100">
      <input type="checkbox" checked={creditSelected} disabled={busy || unconfirmedDecline || acceptanceNeedsChecking} onChange={event=>setUseAccountCredit(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-300"/>
      <span className="min-w-0 flex-1">
        <strong className="font-semibold text-emerald-100">Use account credit</strong>
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
          <span>{creditSelected ? availableCreditPence>0 ? `Apply ${formatGbp(creditToApplyPence/100)}` : "No credit available now" : `Apply up to ${formatGbp(Math.min(proposal.deltaPence,availableCreditPence)/100)}`}</span>
          {creditSelected&&<strong className="font-semibold text-white/85">{formatGbp(cardDuePence/100)} by card</strong>}
        </span>
      </span>
    </label>}
    {creditSelected&&!expired&&!acceptanceNeedsChecking&&<p role="status" className="relative mt-1.5 text-[11px] leading-relaxed text-white/60">{availableCreditPence>0 ? "We’ll check your credit balance again when you continue." : "Untick to pay by card only."}</p>}
    {proposal.restoreCreditPence>0&&!decisionAcknowledged&&!expired&&!["declined","expired","withdrawn","refunded","refund_compensating"].includes(proposal.status)&&<p className="relative mt-2 text-[10px] text-white/65">{proposal.creditsRestored?"Credit adjustment applied":"Potential credit adjustment"} <strong className="ml-1 font-semibold tabular-nums text-white/85">{formatGbp(proposal.restoreCreditPence/100)}</strong>{proposal.creditsRestored&&<span className="block mt-1 text-white/50">This may reduce credit debt before adding available credit.</span>}</p>}
    {statusCopy&&<p role={cardDeadlinePassed || refundAwaitingApproval ? "status" : undefined} className={`relative mt-2 text-[11px] leading-relaxed ${returningPayment||cardDeadlinePassed||refundAwaitingApproval?"rounded-xl border border-amber-200/20 bg-amber-200/[.05] px-3 py-2 text-amber-100":"text-white/65"}`}>{statusCopy}</p>}
    {pending&&!expired&&<p className="relative mt-2 text-[11px] leading-4 text-white/70">Your current kit stays booked until the change completes.</p>}

    <details className="relative mt-2.5 rounded-xl border border-white/[0.08] bg-black/15 px-3 text-[11px] text-white/65">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-sm font-medium text-white/80 marker:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Price & timing details <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-amber-100/70"><path d="m4 6 4 4 4-4"/></svg></summary>
      <div data-testid="swap-price-details" className="space-y-1.5 border-t border-white/10 py-2 leading-4">
        {proposal.lineRentalTotals?.length>0&&<>
          <p className="font-medium text-white/80">Rental subtotals</p>
          {proposal.lineRentalTotals.map((line:any,index:number)=><div key={`${line.lineIndex??index}:${index}`} className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
            <p>{line.oldTitle??changes[index]?.oldTitle??"Current item"} · Rental subtotal · <span className="whitespace-nowrap tabular-nums">{formatGbp(line.oldTotalPence/100)}</span></p>
            <p>{line.newTitle??changes[index]?.newTitle??"Updated total"} · Rental subtotal · <span className="whitespace-nowrap tabular-nums">{formatGbp(line.newTotalPence/100)}</span></p>
          </div>)}
          <p>Item prices are before shared discounts and credit. The amount above is the change for the whole rental, not a separate payment for each item.</p>
        </>}
        {!reversingPayment&&proposal.deltaPence>0&&<p data-testid="swap-funding-terms">{pending&&!expired ? creditToApplyPence>0 ? cardDuePence===0 ? "At your current balance, your selected account credit covers the change. No card payment is needed if your balance stays the same." : "If accepted, your selected account credit is reserved and the remaining balance continues to secure Stripe checkout." : "If accepted, continue to secure Stripe checkout for the card payment." : "Any remaining card balance continues to secure Stripe checkout if payment is needed."}</p>}
        {!reversingPayment&&proposal.deltaPence<0&&<p>If accepted, the refund goes to your original card and may take time to appear.</p>}
        {!reversingPayment&&proposal.deltaPence===0&&<p>No extra card payment or refund is due for this change.</p>}
      </div>
    </details>

    {pending&&!expired&&<label className="relative mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.09] bg-white/[0.035] p-2.5 text-xs leading-4 text-white/85">
      <span className="relative grid h-5 w-5 shrink-0 place-items-center">
        <input type="checkbox" checked={confirmed} disabled={busy || unconfirmedDecline || acceptanceNeedsChecking} onChange={event=>setConfirmedDelta(event.target.checked ? proposal.deltaPence : null)} className="peer absolute inset-0 h-5 w-5 appearance-none rounded-md border border-[#e6bd8b]/70 bg-black/25 checked:border-[#f5ce92] checked:bg-[#f5ce92] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50"/>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none relative h-4 w-4 text-[#25190e] opacity-0 peer-checked:opacity-100"><path d="m4 8 2.6 2.6L12 5.2"/></svg>
      </span>
      <span>I accept this equipment change and the amount shown.</span>
    </label>}
    {(pending&&!expired||canContinue)&&<div data-testid="swap-decision-actions" className="relative mt-3 grid min-w-0 gap-2">
    {canContinue&&<button type="button" disabled={busy || pending && (!confirmed || unconfirmedDecline)} onClick={() => void acceptChange()} className="inline-flex min-h-11 w-full items-center justify-center rounded-[14px] border border-[#ffddb2]/65 bg-[linear-gradient(175deg,#ffd998,#d3a15e)] px-4 py-2.5 text-center text-[clamp(13px,3.8cqw,17px)] font-bold leading-snug text-[#21180f] shadow-[inset_0_1px_5px_#fff1c88a,0_8px_20px_#a9774e2e] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:border-[#dfbc8b]/30 disabled:bg-none disabled:bg-[#d3a15e]/40 disabled:text-white/65 disabled:shadow-none @min-[28rem]/swap-card:min-h-13">{busy?"Processing…":pending ? acceptanceNeedsChecking ? "Retry equipment confirmation" : acceptLabel : continueLabel}</button>}
      {pending&&!expired&&<button type="button" disabled={busy || acceptanceNeedsChecking} onClick={() => void declineChange()} className="inline-flex min-h-11 w-full items-center justify-center rounded-[14px] border border-white/25 bg-gradient-to-r from-white/[.07] to-white/[.025] px-4 py-2.5 text-center text-[clamp(12px,3.2cqw,15px)] font-semibold text-white/90 shadow-[inset_0_1px_rgba(255,255,255,.09)] transition hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40">{unconfirmedDecline ? "Retry decline" : "Keep current kit"}</button>}
    </div>}
    {originalPriceChanged && <p role="status" className="mt-3 text-xs text-amber-100">The price changed while confirmation was pending. Ask the team to check the original decision.</p>}
    {notice && !originalPriceChanged && !cardDeadlinePassed && !refundAwaitingApproval && (actionStates.includes(proposal.status)||decisionRecorded&&proposal.status==="declined")&&<p role="status" className="relative mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-[11px] leading-4 text-white/75">{notice}</p>}
    {onReply && (notice || originalPriceChanged || cardDeadlinePassed || proposal.actionBlocked || proposal.status === "withdrawn" || proposal.status === "expired" || expired) && <button type="button" onClick={onReply} className="relative mt-3 inline-flex min-h-11 items-center rounded-xl border border-amber-200/30 bg-amber-200/10 px-4 py-2 text-sm font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>}
  </section>;
}

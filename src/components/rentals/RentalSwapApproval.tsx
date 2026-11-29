"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { SmartImage } from "@/components/SmartImage";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { conservativeServerTime } from "@/lib/offerClock";

export function RentalSwapApproval({token,bookingId,swapId}:{token:string;bookingId:string;swapId:string}) {
  return <RentalSwapApprovalForProposal key={JSON.stringify([token,bookingId,swapId])} token={token} bookingId={bookingId} swapId={swapId} />;
}

function RentalSwapApprovalForProposal({token,bookingId,swapId}:{token:string;bookingId:string;swapId:string}) {
  const proposal=useQuery(api.rentalSwapState.customerProposal,{token,bookingId:bookingId as any,id:swapId as any});
  const accept=useAction(api.rentalSwapPayments.accept);
  const decline=useMutation(api.rentalSwapState.customerDecline);
  const [confirmed,setConfirmed]=useState(false),[useAccountCredit,setUseAccountCredit]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [decisionRecorded,setDecisionRecorded]=useState(false);
  const active=useRef(true),actionPending=useRef(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
  const [clock,setClock]=useState<{id:string;token:string;serverNow:number;observedAt:number;observedWallAt:number}|null>(null);
  const [,setTick]=useState(0);
  useEffect(()=>{if(!proposal||!Number.isFinite(proposal.serverNow)){setClock(null);return;}setClock({id:swapId,token,serverNow:proposal.serverNow,observedAt:performance.now(),observedWallAt:Date.now()});},[proposal?.serverNow,swapId,token]);
  const deadline=proposal?.status==="awaiting_acceptance"?proposal.expiresAt:null;
  useEffect(()=>{
    if(deadline==null||!clock||clock.id!==swapId||clock.token!==token)return;
    const refresh=()=>setTick(value=>value+1);
    refresh();
    const remaining=deadline-conservativeServerTime(clock.serverNow,clock.observedAt,clock.observedWallAt,performance.now(),Date.now());
    const timer=remaining>0?window.setTimeout(refresh,Math.min(remaining+25,2147483647)):undefined;
    document.addEventListener("visibilitychange",refresh);
    return ()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};
  },[deadline,clock,swapId,token]);
  if(proposal===undefined)return <p className="mt-3 text-xs text-white/60">Loading equipment proposal…</p>;
  if(proposal===null)return <p className="mt-3 text-xs text-white/60">This equipment proposal is unavailable for this account.</p>;

  const currentClock=clock&&clock.id===swapId&&clock.token===token?clock:null;
  const now=currentClock?conservativeServerTime(currentClock.serverNow,currentClock.observedAt,currentClock.observedWallAt,performance.now(),Date.now()):null;
  const pending=proposal.status==="awaiting_acceptance"&&!decisionRecorded, expired=pending&&(now===null||proposal.expiresAt<=now);
  const canContinue=pending&&!expired||["accepted","awaiting_payment","refund_pending"].includes(proposal.status);
  const changes=proposal.changes?.length?proposal.changes:[{oldTitle:proposal.oldTitle,newTitle:proposal.newTitle,quantity:proposal.quantity,oldImageSources:proposal.oldImageSources,newImageSources:proposal.newImageSources}];
  const statusLabel=decisionRecorded?"Decision recorded":pending?(now===null?"Checking deadline":expired?"Expired":"Your decision"):
    proposal.stockPending?"Checking availability":
    proposal.status==="applied"?"Updated":
    proposal.status==="declined"?"Declined":
    proposal.status==="refund_pending"?"Processing refund":
    proposal.status==="review"?"Team review":
    proposal.status==="withdrawn"?"Withdrawn":
    proposal.status==="expired"?"Expired":
    proposal.status==="refunded"?"Refunded":"In progress";
  const statusCopy=decisionRecorded?"Your decision has been recorded. Check your rental for the latest equipment.":proposal.stockPending?"Availability is being checked.":
    proposal.status==="applied"?"Your equipment change is complete.":
    proposal.status==="declined"?"You declined this offer. It did not change your rental.":
    proposal.status==="refund_pending"?(proposal.stockApplied?"The change is recorded; your refund is processing.":"The change is processing; your equipment has not changed yet."):
    proposal.status==="review"?"The team is reviewing this change.":
    pending&&now===null?"Checking the offer deadline…":proposal.status==="withdrawn"?"This offer was withdrawn. Ask the team for a new quote.":expired||proposal.status==="expired"?"This offer has expired. Ask the team for a new quote.":
    proposal.status==="refunded"?"The extra payment was returned; your original equipment stays booked.":
    pending?"Your rental dates stay the same.":"Continue below to finish this change.";
  const amountLabel=proposal.deltaPence>0?"Additional payment":proposal.deltaPence<0?"Refund to original card":"No card difference";
  const amount=proposal.deltaPence===0?formatGbp(0):`${proposal.deltaPence>0?"+":"−"}${formatGbp(Math.abs(proposal.deltaPence)/100)}`;
  const availableCreditPence=Math.max(0,proposal.availableAccountCreditPence??0);
  const creditToApplyPence=pending&&useAccountCredit&&proposal.deltaPence>0?Math.min(proposal.deltaPence,availableCreditPence):proposal.creditAppliedPence??0;
  const cardDuePence=proposal.deltaPence>0?Math.max(0,proposal.deltaPence-creditToApplyPence):0;
  const cardPortionLabel=pending&&!expired?"by card if accepted":proposal.status==="accepted"||proposal.status==="awaiting_payment"?"due by card":proposal.status==="applied"?"paid by card":"quoted card portion";
  const continueLabel=proposal.deltaPence<0?"Continue equipment change and refund":cardDuePence>0?"Continue to secure payment":"Continue equipment change";
  const acceptLabel=proposal.deltaPence<0?"Accept equipment change & request refund":cardDuePence>0?"Accept equipment change & pay":creditToApplyPence>0?"Accept equipment change & use credit":"Accept equipment change";

  return <section aria-label="Equipment change proposal" data-testid="rental-swap-approval" className="relative isolate mt-3 w-full max-w-[680px] overflow-hidden rounded-[24px] border border-white/[0.15] bg-[linear-gradient(145deg,rgba(49,48,48,.94),rgba(23,24,27,.97)_52%,rgba(45,36,27,.96))] p-4 text-xs text-[#f5eee4] shadow-[0_20px_55px_rgba(0,0,0,.34),inset_0_1px_rgba(255,255,255,.08)] backdrop-blur-2xl sm:p-5">
    <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-[#d8ae7a]/[0.07] blur-3xl"/>
    <header className="relative flex min-w-0 items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#e1b980]/85">Your rental</p>
        <h3 className="mt-1 text-lg font-semibold tracking-[-0.025em] text-[#fff8ec]">Equipment change</h3>
      </div>
      <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium ${pending&&!expired?"border-[#d8ae7a]/35 bg-[#d8ae7a]/10 text-[#f0cca1]":"border-white/10 bg-white/[0.04] text-white/65"}`}>{statusLabel}</span>
    </header>

    <div className="relative mt-3 grid gap-2">
      {changes.map((change:any,index:number)=>{const lineTotals=proposal.lineRentalTotals?.[index];return <article key={`${change.oldTitle}:${index}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)] items-center gap-1.5 rounded-[20px] border border-white/[0.1] bg-white/[0.035] p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.04)] sm:gap-3 sm:p-3">
        <div className="min-w-0">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/60">Current</p>
          <SmartImage fit="contain" src={change.oldImageSources?.[0]} fallbackSources={change.oldImageSources?.slice(1)} alt={`${change.oldTitle} listing photo`} className="h-[88px] w-full rounded-xl border border-white/[0.08] bg-black/25 object-contain sm:h-[112px]"/>
          <p className="mt-2 min-h-8 break-words text-xs font-medium leading-4 text-white/85">{change.quantity} × {change.oldTitle}</p>
          {lineTotals&&<p className="mt-1 text-xs leading-relaxed tabular-nums text-white/65">Rental subtotal · {formatGbp(lineTotals.oldTotalPence/100)}</p>}
        </div>
        {change.action === "remove" ? <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full border border-rose-200/15 bg-rose-200/[0.04] text-sm text-rose-100/70">−</span> : <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full border border-[#d8ae7a]/30 bg-[#d8ae7a]/[0.12] text-[#f2ca91] shadow-[0_0_14px_rgba(216,174,122,.12)]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M4 12h15m-5-5 5 5-5 5"/></svg></span>}
        {change.action === "remove" ? <div data-testid="renter-equipment-removal" className="flex min-h-[103px] min-w-0 flex-col justify-center rounded-xl border border-rose-200/10 bg-rose-200/[0.025] px-2.5 sm:min-h-[119px]">
          <p className="text-[9px] font-medium uppercase tracking-[0.14em] text-rose-100/55">Remove</p>
          <p className="mt-1 break-words text-[11px] font-medium leading-4 text-white/80">{change.quantity} × {change.oldTitle}</p>
          {lineTotals&&<p className="mt-1 text-[9px] tabular-nums text-white/50">New subtotal · {formatGbp(lineTotals.newTotalPence/100)}</p>}
          <p className="mt-1.5 text-[9px] leading-3 text-white/45">{proposal.status === "applied" && !proposal.stockPending ? "Removed from this rental." : "Stays on your rental until the change completes."}</p>
        </div> : <div className="min-w-0">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#e4bd91]/85">New</p>
          <SmartImage fit="contain" src={change.newImageSources?.[0]} fallbackSources={change.newImageSources?.slice(1)} alt={`${change.newTitle} listing photo`} className="h-[88px] w-full rounded-xl border border-white/[0.08] bg-black/25 object-contain sm:h-[112px]"/>
          <p className="mt-2 min-h-8 break-words text-xs font-medium leading-4 text-white/90">{change.quantity} × {change.newTitle}</p>
          {lineTotals&&<p className="mt-1 text-xs leading-relaxed tabular-nums text-white/65">Rental subtotal · {formatGbp(lineTotals.newTotalPence/100)}</p>}
        </div>}
      </article>})}
    </div>

    <div className="relative mt-3 flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-[#d8ae7a]/25 bg-[linear-gradient(110deg,rgba(222,180,123,.12),rgba(255,255,255,.025))] px-4 py-3">
      <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-white/60">Change to your rental total</p><p data-testid="swap-card-portion" className="mt-1 text-[11px] leading-4 text-white/80">{amountLabel}{proposal.deltaPence>0&&creditToApplyPence>0?` · ${formatGbp(cardDuePence/100)} ${cardPortionLabel}`:""}</p></div>
      <strong className="shrink-0 text-xl font-semibold tabular-nums text-[#f3d0a2]">{amount}</strong>
    </div>
    {pending&&proposal.deltaPence>0&&availableCreditPence>0&&<label className="relative mt-2 flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-200/15 bg-emerald-200/[0.035] p-2.5 text-[11px] leading-4 text-white/80">
      <input type="checkbox" checked={useAccountCredit} disabled={busy} onChange={event=>setUseAccountCredit(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-300"/>
      <span className="min-w-0 flex-1">Use account credit <strong className="font-semibold tabular-nums">up to {formatGbp(Math.min(proposal.deltaPence,availableCreditPence)/100)}</strong>{useAccountCredit&&<span className="block mt-1 text-[10px] text-white/55">{formatGbp(creditToApplyPence/100)} credit · {formatGbp(cardDuePence/100)} by card</span>}</span>
    </label>}
    {proposal.lineRentalTotals?.length>0&&<p className="relative mt-2 text-[11px] leading-4 text-white/65">Item prices above are before shared discounts and credit. The amount shown is the change for the whole rental, not a separate payment for each item.</p>}
    {proposal.restoreCreditPence>0&&!decisionRecorded&&!expired&&!["declined","expired","withdrawn","refunded","refund_compensating"].includes(proposal.status)&&<p className="relative mt-2 text-[10px] text-white/65">{proposal.creditsRestored?"Credit adjustment applied":"Potential credit adjustment"} <strong className="ml-1 font-semibold tabular-nums text-white/85">{formatGbp(proposal.restoreCreditPence/100)}</strong>{proposal.creditsRestored&&<span className="block mt-1 text-white/50">This may reduce credit debt before adding available credit.</span>}</p>}
    <p className="relative mt-2 text-[11px] leading-4 text-white/65">{statusCopy}</p>
    {pending&&!expired&&<p className="relative mt-2 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2 text-[10px] leading-4 text-white/60">Nothing is charged or refunded until you accept. If you decline, your current equipment and dates stay the same.</p>}

    <details className="relative mt-2.5 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2 text-[10px] text-white/65">
      <summary className="cursor-pointer list-none font-medium text-white/80 marker:hidden">Terms & timing <span aria-hidden="true" className="float-right text-white/45">⌄</span></summary>
      <div className="mt-2 space-y-1.5 leading-4">
        <p>Your existing rental dates stay the same.</p>
        {proposal.deltaPence>0&&<p data-testid="swap-funding-terms">{pending&&!expired ? creditToApplyPence>0 ? cardDuePence===0 ? "If accepted, your selected account credit covers the change. No card payment is needed." : "If accepted, your selected account credit is reserved and the remaining balance continues to secure Stripe checkout." : "If accepted, continue to secure Stripe checkout for the card payment." : "Any remaining card balance continues to secure Stripe checkout if payment is needed."}</p>}
        {proposal.deltaPence<0&&<p>If accepted, the refund goes to your original card and may take time to appear.</p>}
        {proposal.deltaPence===0&&<p>No extra card payment or refund is due for this change.</p>}
        <p>The equipment update is applied through the rental change process.</p>
      </div>
    </details>

    {pending&&!expired&&<label className="relative mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.09] bg-white/[0.025] p-2.5 text-[11px] leading-4 text-white/80">
      <input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#d5aa7c]"/>
      <span>I accept this equipment change and the amount shown.</span>
    </label>}
    {pending&&!expired&&<button type="button" disabled={busy} onClick={async()=>{if(actionPending.current)return;actionPending.current=true;setBusy(true);setNotice("");try{const result=await decline({token,id:proposal.id});if(active.current){setDecisionRecorded(true);setNotice(result.expired?"This proposal expired. Your existing kit and rental dates stay the same.":"Change declined. Your existing kit and rental dates stay the same.");}}catch{if(active.current)setNotice("We couldn't confirm your decision. Check this chat or ask the team before trying again.");}finally{actionPending.current=false;if(active.current)setBusy(false);}}} className="relative mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/15 bg-gradient-to-r from-white/[.06] to-white/[.025] px-4 py-2.5 text-[12px] font-medium text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.05)] transition hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40 sm:ml-2 sm:w-auto">Decline change</button>}
    {canContinue&&<button type="button" disabled={busy||pending&&!confirmed} onClick={async()=>{if(actionPending.current)return;actionPending.current=true;setBusy(true);setNotice("");try{const result=await accept({token,id:proposal.id,expectedDeltaPence:proposal.deltaPence,confirmed:true,useAccountCredit:pending?useAccountCredit:!!proposal.creditOptIn});if(!active.current)return;if(result.url){const paymentUrl=approvedStripeCheckoutUrl(result.url);if(!paymentUrl)throw Error("The payment link could not be verified. Please contact the team.");window.location.assign(paymentUrl);}else setNotice(result.applied?"The change is being processed. Check this conversation for confirmation.":result.refunded?"The additional payment was refunded.":result.status==="awaiting_review"?"The refund needs team approval; we will update you here.":result.status==="needs_review"?"The refund needs team review; we will update you here.":"The change is being processed. Please check back here.");}catch{if(active.current)setNotice("We couldn't confirm the change. Check this conversation or ask the team before trying again.");}finally{actionPending.current=false;if(active.current)setBusy(false);}}} className="relative mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#e3c39e]/50 bg-[linear-gradient(130deg,#d9b084,#bd8a65)] px-4 py-2.5 text-[12px] font-semibold text-[#21180f] shadow-[0_8px_20px_rgba(169,119,78,.18)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:min-w-44">{busy?"Processing…":pending?acceptLabel:continueLabel}</button>}
    {notice&&<p role="status" className="relative mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-[11px] leading-4 text-white/75">{notice}</p>}
  </section>;
}

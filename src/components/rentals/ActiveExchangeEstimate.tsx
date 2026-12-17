"use client";

import { useEffect, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { conservativeServerTime } from "@/lib/offerClock";
import { approvedStripeCheckoutUrl, stripeCheckoutDeadline } from "@/lib/chatLinks";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

const DISPLAY_EXPIRY_MARGIN_MS=5000;

export function ActiveExchangeEstimate({token,bookingId,exchangeId,onReply}:{token:string;bookingId:string;exchangeId:string;onReply?:()=>void}) {
  const [estimateReadAttempt,setEstimateReadAttempt]=useState(0);
  const [paymentReadAttempt,setPaymentReadAttempt]=useState(0);
  const scope={token,bookingId:bookingId as never,id:exchangeId as never};
  const {data:estimate,failed:estimateFailed}=useOptionalConvexQuery(api.rentalSwapState.activeExchangeForRenter,{
    ...scope,
    ...(estimateReadAttempt?{readAttempt:estimateReadAttempt}:{}),
  });
  const accept=useMutation(api.rentalSwapState.acceptActiveExchangeEstimate);
  const {data:settlementOffer,failed:paymentReadFailed}=useOptionalConvexQuery(api.activeExchangeConsent.offer,estimate?.status==="accepted"?{
    ...scope,
    ...(paymentReadAttempt?{readAttempt:paymentReadAttempt}:{}),
  }:"skip");
  const acceptSettlement=useMutation(api.activeExchangeConsent.accept);
  const createPaymentLink=useAction(api.activeExchangeCheckout.create);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [paymentBusy,setPaymentBusy]=useState(false),[paymentNotice,setPaymentNotice]=useState("");
  const [clock,setClock]=useState<{serverNow:number;monotonic:number;wall:number}|null>(null);
  const [paymentClock,setPaymentClock]=useState<{serverNow:number;monotonic:number;wall:number}|null>(null);
  const [,setTick]=useState(0);
  useEffect(()=>{if(!estimate)return;setClock({serverNow:estimate.serverNow,monotonic:performance.now(),wall:Date.now()});},[estimate?.serverNow]);
  useEffect(()=>{if(!clock||!estimate?.expiresAt||!estimate.stockFreshUntil)return;const refresh=()=>setTick(value=>value+1);const remaining=Math.min(estimate.expiresAt,estimate.stockFreshUntil)-DISPLAY_EXPIRY_MARGIN_MS-conservativeServerTime(clock.serverNow,clock.monotonic,clock.wall,performance.now(),Date.now());const timer=remaining>0?window.setTimeout(refresh,Math.min(remaining+25,2147483647)):undefined;document.addEventListener("visibilitychange",refresh);return()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};},[clock,estimate?.expiresAt,estimate?.stockFreshUntil]);
  const paymentDeadline=stripeCheckoutDeadline(settlementOffer?.paymentExpiresAt);
  const paymentServerNow=settlementOffer?.serverNow;
  useEffect(()=>{
    setPaymentClock(typeof paymentServerNow==="number"&&Number.isFinite(paymentServerNow)
      ?{serverNow:paymentServerNow,monotonic:performance.now(),wall:Date.now()}:null);
  },[paymentServerNow]);
  useEffect(()=>{
    if(!paymentClock||paymentDeadline===null)return;
    const refresh=()=>setTick(value=>value+1);
    const remaining=paymentDeadline-conservativeServerTime(paymentClock.serverNow,paymentClock.monotonic,paymentClock.wall,performance.now(),Date.now());
    const timer=remaining>0?window.setTimeout(refresh,Math.min(remaining+25,2147483647)):undefined;
    document.addEventListener("visibilitychange",refresh);
    return()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};
  },[paymentClock,paymentDeadline]);
  if(estimateFailed||(estimateReadAttempt>0&&estimate===undefined))return <ExchangeReadRetry failed={estimateFailed} onRetry={()=>setEstimateReadAttempt(attempt=>attempt+1)} />;
  if(estimate===undefined)return <p role="status" className="text-xs text-white/60">Loading estimate…</p>;
  const estimateNow = clock && clock.serverNow === estimate?.serverNow
    ? conservativeServerTime(clock.serverNow, clock.monotonic, clock.wall, performance.now(), Date.now())
    : null;
  const estimateDeadline = Math.min(estimate?.expiresAt ?? 0, estimate?.stockFreshUntil ?? 0) - DISPLAY_EXPIRY_MARGIN_MS;
  const estimateUnavailable = !estimate || (estimate.status === "sent" &&
    (!estimate.available || (estimateNow !== null && estimateNow >= estimateDeadline)));
  if (estimateUnavailable) {
    return <section data-testid="active-exchange-unavailable" className="renter-chat-glass mt-3 w-full min-w-0 max-w-[680px] rounded-2xl p-4 text-sm text-white sm:p-5" aria-label="Equipment change estimate">
      <div role="status">
        <h3 className="font-semibold">Equipment change</h3>
        <p className="mt-1 leading-relaxed text-white/75">This estimate is unavailable or expired.</p>
      </div>
      {onReply && <button type="button" onClick={onReply} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5a7.5 7.5 0 1 1 13.5-4Z"/><path d="M9 10.5h7m-7 3h4"/></svg>
        Message the team
      </button>}
    </section>;
  }
  const checkingDeadline = estimate.status === "sent" && estimateNow === null;
  const paymentNow=paymentClock&&paymentClock.serverNow===paymentServerNow
    ?conservativeServerTime(paymentClock.serverNow,paymentClock.monotonic,paymentClock.wall,performance.now(),Date.now()):null;
  const paymentExpired=paymentDeadline!==null&&paymentNow!==null&&paymentNow>=paymentDeadline;
  const paymentUrl=settlementOffer?.accepted&&settlementOffer.paymentState==="open"&&!paymentExpired&&paymentNow!==null&&paymentDeadline!==null
    ?approvedStripeCheckoutUrl(settlementOffer.paymentUrl):null;
  return <section aria-label="Equipment change estimate" className="@container/exchange-estimate relative mt-3 w-full min-w-0 max-w-[680px] overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_92%_105%,rgba(191,137,76,.22),transparent_46%),linear-gradient(145deg,rgba(48,49,52,.96),rgba(20,21,25,.98))] p-4 text-sm text-white shadow-[0_18px_48px_rgba(0,0,0,.35),inset_0_1px_0_rgba(255,255,255,.12)] backdrop-blur-xl sm:p-6">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[#e6bf82]/30 bg-[#e6bf82]/10 text-[#f4c982]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-6 w-6"><path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
      <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#e1b980]">Your rental · estimate</p><h3 className="mt-1 text-lg font-semibold leading-tight">Equipment change</h3></div>
    </div>
    <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[.045] shadow-[inset_0_1px_0_rgba(255,255,255,.06)]">
      <dl aria-label="Equipment comparison" className="grid min-w-0 gap-px bg-white/[.08] @min-[25rem]/exchange-estimate:grid-cols-2">
        <div className="min-w-0 bg-[#242527] px-3 py-2.5 @min-[25rem]/exchange-estimate:p-4">
          <dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-white/65">Current item</dt>
          <dd className="mt-1 font-medium leading-snug text-white/90 [overflow-wrap:anywhere]">{estimate.oldTitle}</dd>
        </div>
        <div className="min-w-0 bg-[linear-gradient(120deg,#392f24,#272522)] px-3 py-2.5 @min-[25rem]/exchange-estimate:p-4">
          <dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#f3ca91]">Proposed replacement</dt>
          <dd className="mt-1 font-semibold leading-snug text-[#fff5e2] [overflow-wrap:anywhere]">{estimate.newTitle}</dd>
        </div>
      </dl>
      {estimate.exchangeTime && <p className="flex items-start gap-2 border-t border-white/10 px-3 py-2.5 text-xs leading-5 text-white/75 @min-[25rem]/exchange-estimate:px-4"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="mt-0.5 h-4 w-4 shrink-0 text-[#f3ca91]"><rect x="3" y="4.5" width="14" height="13" rx="2"/><path d="M6.5 2.5v4m7-4v4M3 8.5h14" strokeLinecap="round"/></svg><span>Proposed exchange: {new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(estimate.exchangeTime.day))} at {estimate.exchangeTime.time} London time</span></p>}
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e5bb7d]/20 bg-[#e5bb7d]/[.07] px-4 py-3">
      <div><p className="text-xs text-white/65">{estimate.deltaPence>0?"Additional amount":estimate.deltaPence<0?"Potential refund":"No card difference"}</p><p className="mt-1 text-[11px] text-white/50">Based on the original rental period.</p></div>
      <p className="text-xl font-semibold tabular-nums text-[#f8d8a4]">{formatGbp(Math.abs(estimate.deltaPence)/100)}</p>
      {estimate.restoredPence>0&&<p className="w-full border-t border-white/10 pt-2 text-xs text-white/70">Potential credit restored: {formatGbp(estimate.restoredPence/100)}</p>}
    </div>
    <p className="mt-4 text-xs leading-5 text-white/70">This is an estimate. Your rental has not changed. No payment or refund happens here; the team must confirm availability and handover separately.</p>
    {estimate.status==="accepted"?<p role="status" className="mt-4 rounded-xl border border-[#e6bf82]/20 bg-[#e6bf82]/[.07] px-4 py-3 text-xs leading-5 text-[#f3d0a2]">Your response was recorded. The change is not confirmed.</p>:checkingDeadline?<p role="status" className="mt-4 text-xs text-white/65">Checking this estimate…</p>:<button type="button" disabled={busy} onClick={async()=>{if(busy)return;setBusy(true);setNotice("");try{await accept({token,bookingId:bookingId as never,id:exchangeId as never,confirmed:true});}catch{setNotice("This estimate may have changed or expired. Please ask the team for a fresh one.");}finally{setBusy(false);}}} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 text-sm font-semibold text-[#20180e] shadow-[0_5px_18px_rgba(218,170,103,.15)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f8d79a] disabled:opacity-50">{busy?"Sending response…":"I'm interested"}<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4"><path d="M5 15 15 5M7 5h8v8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>}
    {(paymentReadFailed||(paymentReadAttempt>0&&estimate.status==="accepted"&&settlementOffer===undefined))&&<ExchangeReadRetry failed={paymentReadFailed} payment onRetry={()=>setPaymentReadAttempt(attempt=>attempt+1)} />}
    {settlementOffer&&<div className="mt-4 rounded-2xl border border-[#e6bf82]/25 bg-[#e6bf82]/[.07] p-4">
      <h4 className="font-semibold text-[#f8d8a4]">Equipment change payment</h4>
      {!settlementOffer.supported?<p role="status" className="mt-2 text-xs leading-5 text-white/75">{settlementOffer.deltaPence<0?`This change would refund ${formatGbp(-settlementOffer.deltaPence/100)}, but the active-rental refund step is not available yet.`:settlementOffer.restoredPence>0?"This change also restores account credit, which needs a separate settlement step.":"There is no card difference to settle."} The rental and payment have not changed. The team will follow up.</p>:<>
        <p className="mt-2 text-xs leading-5 text-white/80">Additional payment: {formatGbp(settlementOffer.deltaPence/100)} for the full original rental period.</p>
        {settlementOffer.paymentState==="consent_required"&&<><p className="mt-2 text-xs leading-5 text-white/60">Your agreement records consent. It does not charge your card or change the rental.</p><button type="button" disabled={busy} onClick={async()=>{if(busy)return;setBusy(true);setNotice("");try{await acceptSettlement({token,bookingId:bookingId as never,id:exchangeId as never,quoteSnapshot:settlementOffer.quoteSnapshot,deltaPence:settlementOffer.deltaPence,restoredPence:settlementOffer.restoredPence,confirmed:true});}catch{setNotice("This change needs a fresh review. Please contact the team.");}finally{setBusy(false);}}} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 font-semibold text-[#20180e] disabled:opacity-50">{busy?"Recording…":"Agree and continue"}</button></>}
        {settlementOffer.paymentState==="ready"&&<button type="button" disabled={paymentBusy} onClick={async()=>{if(paymentBusy)return;setPaymentBusy(true);setPaymentNotice("");try{await createPaymentLink({token,bookingId:bookingId as never,id:exchangeId as never});}catch{setPaymentNotice("The secure payment link could not be prepared. Your rental is unchanged; ask the team for a fresh check.");}finally{setPaymentBusy(false);}}} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 font-semibold text-[#20180e] disabled:opacity-50">{paymentBusy?"Preparing secure payment…":"Continue to secure payment"}</button>}
        {paymentUrl&&<><p role="status" className="mt-3 text-xs text-[#f3d0a2]">Secure payment is ready. The rental changes after the team confirms handover.</p><a href={paymentUrl} className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 text-sm font-semibold text-[#20180e]">Pay {formatGbp(settlementOffer.deltaPence/100)} securely</a></>}
        {settlementOffer.paymentState==="preparing"&&<p role="status" className="mt-3 text-xs leading-5 text-white/75">Your secure payment link is being prepared. Please wait a moment.</p>}
        {settlementOffer.paymentState==="paid"&&<p role="status" className="mt-3 text-xs leading-5 text-[#f3d0a2]">Payment received. The rental change is waiting for verified handover and stock confirmation.</p>}
        {settlementOffer.paymentState==="applied"&&<p role="status" className="mt-3 text-xs leading-5 text-[#f3d0a2]">Payment received and the rental change has been applied. Inventory confirmation is finishing.</p>}
        {(settlementOffer.paymentState==="expired"||settlementOffer.paymentState==="open"&&paymentExpired)&&<p role="status" className="mt-3 text-xs leading-5 text-amber-100">This payment link expired or failed. The rental is unchanged; ask the team for a fresh estimate.</p>}
        {settlementOffer.paymentState==="open"&&!paymentExpired&&!paymentUrl&&<p role="status" className="mt-3 text-xs leading-5 text-amber-100">{paymentNow===null&&paymentDeadline!==null?"Checking the payment link…":"The secure payment link is unavailable. Please contact the team."}</p>}
        {settlementOffer.paymentState==="disabled"&&<p role="status" className="mt-3 text-xs leading-5 text-amber-100">Secure payment is unavailable right now. The rental is unchanged; the team will follow up.</p>}
        {settlementOffer.paymentState==="handover_started"&&<p role="status" className="mt-3 text-xs leading-5 text-amber-100">Handover started before payment was arranged. No rental change is confirmed; please contact the team.</p>}
      </>}
      {paymentNotice&&<p role="status" className="mt-2 text-xs text-amber-100">{paymentNotice}</p>}
    </div>}
    {notice&&<p role="status" className="mt-2 text-xs text-amber-100">{notice}</p>}
  </section>;
}

function ExchangeReadRetry({failed,payment=false,onRetry}:{failed:boolean;payment?:boolean;onRetry:()=>void}) {
  const topic=payment?"payment status":"equipment estimate";
  return <aside data-testid="active-exchange-read-error" className="renter-chat-glass mt-3 min-w-0 rounded-2xl p-3 text-xs text-white/80">
    <p role="status">{failed?`Couldn’t load the ${topic}.`:`Checking the ${topic}…`}</p>
    <button type="button" aria-disabled={!failed} onClick={()=>{if(failed)onRetry();}} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">
      {failed?`Retry ${topic}`:"Checking…"}
    </button>
  </aside>;
}

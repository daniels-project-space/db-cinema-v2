"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { conservativeServerTime } from "@/lib/offerClock";

const DISPLAY_EXPIRY_MARGIN_MS=5000;

export function ActiveExchangeEstimate({token,bookingId,exchangeId}:{token:string;bookingId:string;exchangeId:string}) {
  const estimate=useQuery(api.rentalSwapState.activeExchangeForRenter,{token,bookingId:bookingId as never,id:exchangeId as never});
  const accept=useMutation(api.rentalSwapState.acceptActiveExchangeEstimate);
  const settlementOffer=useQuery((api as any).activeExchangeConsent.offer,{token,bookingId:bookingId as never,id:exchangeId as never});
  const acceptSettlement=useMutation((api as any).activeExchangeConsent.accept);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [clock,setClock]=useState<{serverNow:number;monotonic:number;wall:number}|null>(null);
  const [,setTick]=useState(0);
  useEffect(()=>{if(!estimate)return;setClock({serverNow:estimate.serverNow,monotonic:performance.now(),wall:Date.now()});},[estimate?.serverNow]);
  useEffect(()=>{if(!clock||!estimate?.expiresAt||!estimate.stockFreshUntil)return;const refresh=()=>setTick(value=>value+1);const remaining=Math.min(estimate.expiresAt,estimate.stockFreshUntil)-DISPLAY_EXPIRY_MARGIN_MS-conservativeServerTime(clock.serverNow,clock.monotonic,clock.wall,performance.now(),Date.now());const timer=remaining>0?window.setTimeout(refresh,Math.min(remaining+25,2147483647)):undefined;document.addEventListener("visibilitychange",refresh);return()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};},[clock,estimate?.expiresAt,estimate?.stockFreshUntil]);
  if(estimate===undefined)return <p role="status" className="text-xs text-white/60">Loading estimate…</p>;
  if(!estimate)return null;
  const available=estimate.available&&!!clock&&!!estimate.expiresAt&&!!estimate.stockFreshUntil&&conservativeServerTime(clock.serverNow,clock.monotonic,clock.wall,performance.now(),Date.now())<Math.min(estimate.expiresAt,estimate.stockFreshUntil)-DISPLAY_EXPIRY_MARGIN_MS;
  return <section aria-label="Equipment change estimate" className="relative mt-3 w-full max-w-[680px] overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_92%_105%,rgba(191,137,76,.22),transparent_46%),linear-gradient(145deg,rgba(48,49,52,.96),rgba(20,21,25,.98))] p-4 text-sm text-white shadow-[0_18px_48px_rgba(0,0,0,.35),inset_0_1px_0_rgba(255,255,255,.12)] backdrop-blur-xl sm:p-6">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[#e6bf82]/30 bg-[#e6bf82]/10 text-[#f4c982]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-6 w-6"><path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
      <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#e1b980]">Your rental · estimate</p><h3 className="mt-1 text-lg font-semibold leading-tight">Equipment change</h3></div>
    </div>
    <div className="mt-5 rounded-2xl border border-white/10 bg-white/[.045] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.06)]">
      <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-white/50">Your proposed swap</p>
      <p className="mt-2 break-words text-base font-medium leading-relaxed text-white/90">{estimate.oldTitle} <span aria-label="to" className="px-1 text-[#efc27d]">→</span> {estimate.newTitle}</p>
      {estimate.exchangeTime && <p className="mt-3 border-t border-white/10 pt-3 text-xs leading-5 text-white/70">Proposed exchange: {new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(estimate.exchangeTime.day))} at {estimate.exchangeTime.time} London time</p>}
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e5bb7d]/20 bg-[#e5bb7d]/[.07] px-4 py-3">
      <div><p className="text-xs text-white/65">{estimate.deltaPence>0?"Additional amount":estimate.deltaPence<0?"Potential refund":"No card difference"}</p><p className="mt-1 text-[11px] text-white/50">Based on the original rental period.</p></div>
      <p className="text-xl font-semibold tabular-nums text-[#f8d8a4]">{formatGbp(Math.abs(estimate.deltaPence)/100)}</p>
      {estimate.restoredPence>0&&<p className="w-full border-t border-white/10 pt-2 text-xs text-white/70">Potential credit restored: {formatGbp(estimate.restoredPence/100)}</p>}
    </div>
    <p className="mt-4 text-xs leading-5 text-white/70">This is an estimate. Your rental has not changed. No payment or refund happens here; the team must confirm availability and handover separately.</p>
    {estimate.status==="accepted"?<p role="status" className="mt-4 rounded-xl border border-[#e6bf82]/20 bg-[#e6bf82]/[.07] px-4 py-3 text-xs leading-5 text-[#f3d0a2]">Your response was recorded. The change is not confirmed.</p>:!available?<p role="status" className="mt-4 rounded-xl border border-amber-200/20 bg-amber-100/[.06] px-4 py-3 text-xs leading-5 text-amber-100">This estimate is unavailable or expired. Ask the team for a fresh one.</p>:<button type="button" disabled={busy} onClick={async()=>{if(busy)return;setBusy(true);setNotice("");try{await accept({token,bookingId:bookingId as never,id:exchangeId as never,confirmed:true});}catch{setNotice("This estimate may have changed or expired. Please ask the team for a fresh one.");}finally{setBusy(false);}}} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 text-sm font-semibold text-[#20180e] shadow-[0_5px_18px_rgba(218,170,103,.15)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f8d79a] disabled:opacity-50">{busy?"Sending response…":"I'm interested"}<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4"><path d="M5 15 15 5M7 5h8v8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>}
    {settlementOffer&&<div className="mt-4 rounded-2xl border border-[#e6bf82]/25 bg-[#e6bf82]/[.07] p-4"><h4 className="font-semibold text-[#f8d8a4]">Review your equipment change</h4><p className="mt-2 text-xs leading-5 text-white/80">{settlementOffer.deltaPence>0?`Additional payment: ${formatGbp(settlementOffer.deltaPence/100)}.`:settlementOffer.deltaPence<0?`Card refund: ${formatGbp(-settlementOffer.deltaPence/100)}.`:"No additional card payment or refund."}{settlementOffer.restoredPence>0?` Account credit to restore: ${formatGbp(settlementOffer.restoredPence/100)}.`:""} Based on the full original rental period.</p><p className="mt-2 text-xs leading-5 text-white/60">Agreeing records your consent only. It does not charge your card, send a refund or confirm the change.</p>{settlementOffer.accepted?<p role="status" className="mt-3 text-xs text-[#f3d0a2]">Your consent has been recorded.</p>:<button type="button" disabled={busy} onClick={async()=>{if(busy)return;setBusy(true);setNotice("");try{await acceptSettlement({token,bookingId,id:exchangeId,quoteSnapshot:settlementOffer.quoteSnapshot,deltaPence:settlementOffer.deltaPence,restoredPence:settlementOffer.restoredPence,confirmed:true});}catch{setNotice("This change needs a fresh review. Please contact the team.");}finally{setBusy(false);}}} className="mt-3 w-full rounded-xl bg-gradient-to-r from-[#f8d79a] to-[#d5a66a] px-4 py-3 font-semibold text-[#20180e] disabled:opacity-50">{busy?"Recording…":"Agree to this change"}</button>}</div>}
    {notice&&<p role="status" className="mt-2 text-xs text-amber-100">{notice}</p>}
  </section>;
}

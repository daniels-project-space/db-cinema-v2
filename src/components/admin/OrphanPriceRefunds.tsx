"use client";

import {useEffect,useRef,useState} from "react";
import {useAction,usePaginatedQuery,useQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {withActionDeadline} from "@/lib/withActionDeadline";

function refundDate(value:number){
 if(!Number.isFinite(value)||value<Date.UTC(2000,0,1)||!Number.isFinite(new Date(value).getTime()))return "Date unavailable";
 return new Date(value).toLocaleDateString("en-GB",{timeZone:"Europe/London"});
}

function RefundPage({token,status}:{token:string;status:"refund_pending"|"refund_review"}){
 const history=usePaginatedQuery(api.rentalPriceState.adminOrphanRefunds,{token,status},{initialNumItems:30});
 const resume=useAction(api.rentalPricePayments.resumeReview);
 const [busy,setBusy]=useState<string|null>(null),[message,setMessage]=useState("");
 const refundCheck=useRef(false);
 async function recover(id:string){
  if(refundCheck.current||!window.confirm("Check this original payment in Stripe? If a refund is still needed, the system may retry it. No new charge will be made."))return;
  refundCheck.current=true;
  setBusy(id);setMessage("");
  try{
   const result=await withActionDeadline(resume({token,id:id as any,confirmed:true}),"Refund check timed out");
   setMessage(result?.resumed===true||result?.paid===true&&result?.closed===true
    ?"Check requested. Review the refund status before taking further action."
    :"The check’s outcome is unknown. Refresh and check the refund status before trying again.");
  }
  catch{setMessage("The check’s outcome is unknown. Refresh and check the refund status before trying again.");}
  finally{refundCheck.current=false;setBusy(null);}
 }
 return <section className="mt-3 space-y-2" aria-label={status==="refund_pending"?"Pending refunds without a rental":"Refunds without a rental needing review"}>
  <p className="text-xs font-medium text-amber-100/80">{status==="refund_pending"?"Refund pending":"Refund needs attention"}</p>
  {history.status==="LoadingFirstPage"&&<p role="status" className="text-xs text-white/60">Loading refunds…</p>}
  {history.status==="Exhausted"&&!history.results.length&&<p className="text-xs text-white/55">None found.</p>}
  {history.results.map(row=><div key={row.id} className="rounded-xl border border-amber-200/15 bg-amber-100/[.04] p-3">
   <p className="text-xs text-white/75">Rental missing · {refundDate(row.createdAt)}</p>
   <p className="mt-1 break-all text-[11px] text-white/55">Reference {row.id}</p>
   <button type="button" disabled={busy!==null} onClick={()=>void recover(row.id)} className="mt-2 min-h-11 rounded-xl border border-amber-100/25 px-3 text-xs text-amber-100 disabled:opacity-50">{busy===row.id?"Checking…":"Check payment and refund"}</button>
  </div>)}
  {history.status==="CanLoadMore"&&<button type="button" onClick={()=>history.loadMore(30)} className="min-h-11 text-xs text-amber-200 underline underline-offset-4">Show more refunds</button>}
  {history.status==="LoadingMore"&&<p role="status" className="text-xs text-white/60">Loading more refunds…</p>}
  {message&&<p role="status" className="text-xs text-white/70">{message}</p>}
 </section>;
}

export function OrphanPriceRefunds({token,focus}:{token:string;focus?:{refundId:string;paymentIntentId?:string}|null}){
 return <OrphanPriceRefundsForSession key={token} token={token} focus={focus}/>;
}

function OrphanPriceRefundsForSession({token,focus}:{token:string;focus?:{refundId:string;paymentIntentId?:string}|null}){
 const [open,setOpen]=useState(!!focus);
 const selectedRefund=useRef<HTMLElement>(null);
 const focusedRefund=useQuery(api.cancellationRefundAlerts.adminUnmatchedByRefund,focus?{token,refundId:focus.refundId}:"skip");
 useEffect(()=>{
  if(!focus)return;
  setOpen(true);
 },[focus]);
 useEffect(()=>{
  if(!focus||!open)return;
  const target=selectedRefund.current;
  target?.focus({preventScroll:true});
  target?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"nearest"});
 },[focus,open]);
 return <details id="admin-refund-checks" open={open} onToggle={event=>setOpen(event.currentTarget.open)} className="mt-3 rounded-2xl border border-amber-200/15 bg-amber-100/[.035] p-3"><summary className="min-h-11 cursor-pointer content-center text-xs font-medium text-amber-100">Refunds to check</summary>{open&&<><p className="mt-1 text-xs leading-relaxed text-white/55">Payments that could not be linked to a rental need checking.</p>{focus&&<section ref={selectedRefund} tabIndex={-1} aria-label="Selected refund alert" data-testid="selected-unmatched-refund" className="mt-3 rounded-xl border border-amber-200/30 bg-amber-200/[.07] p-3"><p className="text-xs font-semibold text-amber-50">Refund reference · {focus.refundId}</p><p className="mt-1 break-all text-[11px] text-white/65">Payment · {focusedRefund?.paymentIntentId??focus.paymentIntentId??"Loading payment reference…"}</p>{focusedRefund===undefined?<p role="status" className="mt-2 text-[11px] text-white/55">Loading refund status…</p>:focusedRefund?<p className="mt-2 text-[11px] text-white/55">{focusedRefund.status.replaceAll("_"," ")} · first seen {refundDate(focusedRefund.firstObservedAt)} · next check {refundDate(focusedRefund.nextAttemptAt)}</p>:<p className="mt-2 text-[11px] leading-5 text-white/55">This refund is no longer in automatic matching. Use the refund and payment references to check Stripe and the rental records.</p>}</section>}<UnmatchedRefunds token={token} excludeRefundId={focus?.refundId}/><RefundPage token={token} status="refund_pending"/><RefundPage token={token} status="refund_review"/></>}</details>;
}

function UnmatchedRefunds({token,excludeRefundId}:{token:string;excludeRefundId?:string}){
 const history=usePaginatedQuery(api.cancellationRefundAlerts.adminUnmatched,{token},{initialNumItems:30});
 const rows=history.results.filter(row=>row.refundId!==excludeRefundId);
 return <section className="mt-3 space-y-2" aria-label="Unmatched Stripe refunds">
  <p className="text-xs font-medium text-amber-100/80">Unmatched Stripe refunds</p>
  <p className="text-xs leading-relaxed text-white/55">Check Stripe and rental records before issuing credit. Some payments may not be rentals. Matching retries automatically; this list does not prevent duplicate refunds.</p>
  {history.status==="LoadingFirstPage"&&<p role="status" className="text-xs text-white/60">Loading refunds…</p>}
  {history.status==="Exhausted"&&!rows.length&&<p className="text-xs text-white/55">{excludeRefundId&&history.results.some(row=>row.refundId===excludeRefundId)?"No other unmatched refunds.":"None found."}</p>}
  {rows.map(row=><div key={row.id} className="rounded-xl border border-amber-200/15 bg-amber-100/[.04] p-3">
   <p className="text-xs text-white/75">{row.status.replaceAll("_"," ")} · first seen {refundDate(row.firstObservedAt)}</p>
   <p className="mt-1 break-all text-[11px] text-white/55">Refund: {row.refundId}</p>
   <p className="mt-1 break-all text-[11px] text-white/55">Payment: {row.paymentIntentId}</p>
   <p className="mt-2 text-[11px] text-white/55">Next automatic check: {refundDate(row.nextAttemptAt)}</p>
  </div>)}
  {history.status==="CanLoadMore"&&<button type="button" onClick={()=>history.loadMore(30)} className="min-h-11 text-xs text-amber-200 underline underline-offset-4">Show more unmatched refunds</button>}
  {history.status==="LoadingMore"&&<p role="status" className="text-xs text-white/60">Loading more refunds…</p>}
 </section>;
}

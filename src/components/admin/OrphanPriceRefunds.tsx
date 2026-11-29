"use client";

import {useState} from "react";
import {useAction,usePaginatedQuery} from "convex/react";
import {api} from "@cvx/_generated/api";

function refundDate(value:number){
 if(!Number.isFinite(value)||value<Date.UTC(2000,0,1)||!Number.isFinite(new Date(value).getTime()))return "Date unavailable";
 return new Date(value).toLocaleDateString("en-GB",{timeZone:"Europe/London"});
}

function RefundPage({token,status}:{token:string;status:"refund_pending"|"refund_review"}){
 const history=usePaginatedQuery(api.rentalPriceState.adminOrphanRefunds,{token,status},{initialNumItems:30});
 const resume=useAction(api.rentalPricePayments.resumeReview);
 const [busy,setBusy]=useState<string|null>(null),[message,setMessage]=useState("");
 async function recover(id:string){
  if(!window.confirm("Check this original payment in Stripe? If a refund is still needed, the system may retry it. No new charge will be made."))return;
  setBusy(id);setMessage("");
  try{await resume({token,id:id as any,confirmed:true});setMessage("Check requested. Review the refund status before taking further action.");}
  catch{setMessage("The check’s outcome is unknown. Refresh and check the refund status before trying again.");}
  finally{setBusy(null);}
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

export function OrphanPriceRefunds({token}:{token:string}){
 return <OrphanPriceRefundsForSession key={token} token={token}/>;
}

function OrphanPriceRefundsForSession({token}:{token:string}){
 const [open,setOpen]=useState(false);
 return <details onToggle={event=>setOpen(event.currentTarget.open)} className="mt-3 rounded-2xl border border-amber-200/15 bg-amber-100/[.035] p-3"><summary className="min-h-11 cursor-pointer content-center text-xs font-medium text-amber-100">Refunds to check</summary>{open&&<><p className="mt-1 text-xs leading-relaxed text-white/55">Payments that could not be linked to a rental need checking.</p><UnmatchedRefunds token={token}/><RefundPage token={token} status="refund_pending"/><RefundPage token={token} status="refund_review"/></>}</details>;
}

function UnmatchedRefunds({token}:{token:string}){
 const history=usePaginatedQuery(api.cancellationRefundAlerts.adminUnmatched,{token},{initialNumItems:30});
 return <section className="mt-3 space-y-2" aria-label="Unmatched Stripe refunds">
  <p className="text-xs font-medium text-amber-100/80">Unmatched Stripe refunds</p>
  <p className="text-xs leading-relaxed text-white/55">Check Stripe and rental records before issuing credit. Some payments may not be rentals. Matching retries automatically; this list does not prevent duplicate refunds.</p>
  {history.status==="LoadingFirstPage"&&<p role="status" className="text-xs text-white/60">Loading refunds…</p>}
  {history.status==="Exhausted"&&!history.results.length&&<p className="text-xs text-white/55">None found.</p>}
  {history.results.map(row=><div key={row.id} className="rounded-xl border border-amber-200/15 bg-amber-100/[.04] p-3">
   <p className="text-xs text-white/75">{row.status.replaceAll("_"," ")} · first seen {refundDate(row.firstObservedAt)}</p>
   <p className="mt-1 break-all text-[11px] text-white/55">Refund: {row.refundId}</p>
   <p className="mt-1 break-all text-[11px] text-white/55">Payment: {row.paymentIntentId}</p>
   <p className="mt-2 text-[11px] text-white/55">Next automatic check: {refundDate(row.nextAttemptAt)}</p>
  </div>)}
  {history.status==="CanLoadMore"&&<button type="button" onClick={()=>history.loadMore(30)} className="min-h-11 text-xs text-amber-200 underline underline-offset-4">Show more unmatched refunds</button>}
  {history.status==="LoadingMore"&&<p role="status" className="text-xs text-white/60">Loading more refunds…</p>}
 </section>;
}

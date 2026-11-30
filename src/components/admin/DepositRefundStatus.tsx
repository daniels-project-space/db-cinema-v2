"use client";
import {useRef,useState} from "react";
import {useAction,useQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {formatGbp} from "@/lib/pricing";

const receiptLabels:Record<string,string>={unknown:"Stripe outcome not confirmed",awaiting_approval:"Waiting for Stripe approval",pending:"Refund processing",succeeded:"Refund confirmed by Stripe",failed:"Refund failed"};

export function DepositRefundStatus({token,bookingId}:{token:string;bookingId:any}){
 return <DepositRefundStatusForBooking key={JSON.stringify([token,bookingId])} token={token} bookingId={bookingId}/>;
}

function DepositRefundStatusForBooking({token,bookingId}:{token:string;bookingId:any}){
 const data=useQuery(api.bookings.depositSettlementStatus,{token,bookingId});
 const resume=useAction(api.checkout.resumeDepositRefund),retry=useAction(api.checkout.retryDepositRefund);
 const [review,setReview]=useState<{refundId:string;amount:number;requestId:string;snapshot:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function run(fn:()=>Promise<unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await fn();setReview(null)}catch{setError("Couldn’t confirm the refund action. Check the current refund status and Stripe before trying again.")}finally{lock.current=false;setBusy(false)}}
 if(!data?.decided)return null;
 const labels={not_started:"Deposit refund not finished",processing:"Deposit refund needs review",awaiting_approval:"Refund awaiting Stripe approval",pending:"Refund processing",succeeded:data.amount?"Refund processed by Stripe":"Deposit decision complete",failed:"Deposit refund failed"};
 return <section aria-label="Deposit refund status" className="my-4 rounded-xl border border-white/15 p-3 text-sm"><div className="flex justify-between gap-3"><strong>{labels[data.state]}</strong><span>{formatGbp(data.amount)}</span></div>
 {data.receipts.map((r:any,index:number)=><div key={r.refundId??index} className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs"><span>{formatGbp(r.amount)} · {receiptLabels[r.status]??"Refund status needs checking"}</span>{r.status==="awaiting_approval"&&r.approvalUrl&&<a href={r.approvalUrl} target="_blank" rel="noopener noreferrer" className="rounded-full border border-sky-300/30 px-3 py-2 text-sky-200">Open Stripe approval ↗</a>}{r.status==="failed"&&r.refundId&&<button type="button" disabled={busy} className="rounded-full border border-white/20 px-3 py-2" onClick={()=>setReview({refundId:r.refundId,amount:r.amount,requestId:crypto.randomUUID(),snapshot:data.snapshot})}>Review failed refund</button>}</div>)}
 {["not_started","processing","awaiting_approval"].includes(data.state)&&<><button type="button" disabled={busy} className="mt-3 rounded-full border border-white/20 px-3 py-2 text-xs" onClick={()=>void run(()=>resume({token,bookingId,confirmed:true}))}>{data.amount>0?"Check or submit deposit refund":"Complete return using saved decision"}</button><p className="mt-2 text-xs text-white/60">{data.amount>0?"Checks Stripe and may submit the saved refund. Stripe approval may still be required.":"Continues the return with the existing deposit decision. No new deposit decision is made."}</p></>}
 {review&&<div role="region" aria-label="Review deposit refund retry" className="mt-3 rounded-lg border border-amber-200/20 p-3"><p>Checks that the {formatGbp(review.amount)} refund failed before retrying it to the original card. The saved return settlement also resumes.</p><div className="mt-3 flex gap-3"><button type="button" disabled={busy} className="rounded-full bg-sky-500 px-4 py-2 text-xs" onClick={()=>void run(()=>retry({token,bookingId,refundId:review.refundId,requestId:review.requestId,expectedSnapshot:review.snapshot,confirmed:true}))}>Retry refund to card</button><button type="button" disabled={busy} onClick={()=>setReview(null)} className="px-3 text-xs">Back to refund status</button></div></div>}
 {data.amount>0&&["pending","succeeded"].includes(data.state)&&<p className="mt-2 text-xs text-white/60">The refund goes to the original payment method. The customer's bank may take 5–10 business days to show it.</p>}{error&&<p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}
 </section>;
}

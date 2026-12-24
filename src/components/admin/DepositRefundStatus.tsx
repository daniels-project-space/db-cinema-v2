"use client";
import {useEffect,useRef,useState} from "react";
import {useAction} from "convex/react";
import {api} from "@cvx/_generated/api";
import {useOptionalConvexQuery} from "@/lib/useOptionalConvexQuery";
import {formatGbp} from "@/lib/pricing";
import {useChatReadTimeout} from "@/lib/useChatReadTimeout";
import {withActionDeadline} from "@/lib/withActionDeadline";

const receiptLabels:Record<string,string>={unknown:"Stripe outcome not confirmed",awaiting_approval:"Waiting for Stripe approval",pending:"Refund processing",succeeded:"Refund confirmed by Stripe",failed:"Refund failed"};
const primaryAction = "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-[#f1cca1]/35 bg-gradient-to-br from-[#efd0aa] to-[#bc8853] px-3 py-2 text-center text-xs font-semibold text-[#24180d] transition hover:brightness-110 disabled:opacity-50";
const secondaryAction = "inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-white/15 bg-white/[.04] px-3 py-2 text-center text-xs font-medium text-white/85 transition hover:bg-white/[.08] disabled:opacity-50";
type DepositReceipt = { refundId: string | null; amount: number; status: string; approvalUrl?: string | null };

export function DepositRefundStatus({token,bookingId,capturedHold=false}:{token:string;bookingId:any;capturedHold?:boolean}){
 return <DepositRefundStatusForBooking key={JSON.stringify([token,bookingId,capturedHold])} token={token} bookingId={bookingId} capturedHold={capturedHold}/>;
}

function DepositRefundStatusForBooking({token,bookingId,capturedHold}:{token:string;bookingId:any;capturedHold:boolean}){
 const [retryingStatus,setRetryingStatus]=useState(false);
 const [statusReadAttempt,setStatusReadAttempt]=useState(0);
 useEffect(()=>{
  if(retryingStatus)setRetryingStatus(false);
 },[retryingStatus]);
 const {data,failed:statusReadFailed}=useOptionalConvexQuery(api.bookings.depositSettlementStatus,retryingStatus?"skip":{token,bookingId});
 const statusTimedOut=useChatReadTimeout(!retryingStatus&&data===undefined&&!statusReadFailed?String(statusReadAttempt):null);
 const resume=useAction(api.checkout.resumeDepositRefund),retry=useAction(api.checkout.retryDepositRefund);
 const refresh=useAction(api.checkout.refreshDepositRefund);
 const [review,setReview]=useState<{refundId:string;amount:number;requestId:string;snapshot:string;reason:string;submitted?:boolean}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [outcome,setOutcome]=useState<{message:string;snapshot:string}|null>(null);
 const lock=useRef(false);
 const [refreshMessage,setRefreshMessage]=useState("");
 function rereadRefundStatus() {
  setStatusReadAttempt(attempt=>attempt+1);
  setRetryingStatus(true);
 }
 async function checkStripeStatus() {
  if(lock.current)return;
  lock.current=true;setBusy(true);setRefreshMessage("");
  try{
   const result=await withActionDeadline(refresh({token,bookingId,capturedHold}),"Stripe status check timed out");
   setRefreshMessage(result.checked>0?"Stripe status checked.":"No pending receipt to check.");
  }catch{setRefreshMessage("Couldn’t check Stripe. Try again shortly.");}
  finally{lock.current=false;setBusy(false);}
 }
 async function run(fn:()=>Promise<{ok?:boolean;refundState?:string;alreadyReleased?:boolean}>){
  if(lock.current||!data?.decided)return;
  lock.current=true;
  setBusy(true);
  setError("");
  setOutcome(null);
  try{
   const result=await withActionDeadline(fn(),"Refund action timed out");
   if(result?.ok!==true)throw Error("Refund result unavailable");
   setReview(null);
   const message=result.refundState==="pending"?"Stripe is processing the refund to the original payment method."
    :result.refundState==="succeeded"&&(capturedHold?data.capturedHold.amount:data.amount)>0?"Stripe confirms the refund result. The renter’s bank may take time to show it."
    :result.alreadyReleased?"The deposit return is already recorded. Check the refund status for Stripe’s latest result."
    :"The saved return decision was processed. Check the refund status for the payment result.";
   setOutcome({message,snapshot:data.snapshot});
  }catch(cause){
   const code=(cause as {data?:{code?:unknown}})?.data?.code;
   setError(code==="DEPOSIT_REFUND_REVIEW"&&data.state==="awaiting_approval"
    ?"The refund is waiting for approval in Stripe. Approve the existing refund, then check its status here."
    :code==="DEPOSIT_REFUND_REVIEW"?"The existing refund needs review in Stripe. Check it before retrying."
    :"Couldn’t confirm the refund action. Check the current refund status and Stripe before trying again.");
  }finally{lock.current=false;setBusy(false)}
 }
 if(statusReadFailed||statusTimedOut||data===null)return <section aria-label={capturedHold?"Captured card refund status":"Deposit refund status"} data-testid={capturedHold?"captured-refund-status":"deposit-refund-status"} tabIndex={-1} className="my-4 rounded-2xl border border-amber-200/20 bg-amber-200/[.05] p-3">
   <p role="status" className="mb-2 text-xs text-amber-100">Couldn’t load the current refund status.</p>
   <button type="button" className={secondaryAction} onClick={rereadRefundStatus}>Retry status check</button>
 </section>;
 const activeRefund = capturedHold ? data?.capturedHold : data;
 const canRefresh = !!data?.decided && activeRefund?.receipts.some(row=>row.status==="pending"&&!!row.refundId);
 const awaitingApproval = !!data?.decided && activeRefund?.receipts.some(row=>row.status==="awaiting_approval");
 const stripeStatusControl = (canRefresh || awaitingApproval || refreshMessage) ? <div className="grid justify-items-start gap-1">
   {canRefresh && <button type="button" disabled={busy} className={secondaryAction} onClick={() => void checkStripeStatus()}>{busy?"Checking Stripe…":"Check Stripe status"}</button>}
   {awaitingApproval && <button type="button" disabled={busy} className={secondaryAction} onClick={rereadRefundStatus}>Refresh recorded refund status</button>}
   <p role="status" className={refreshMessage ? "text-xs text-white/65" : "sr-only"}>{refreshMessage}</p>
 </div> : null;
 const reviewStale = !!review && !review.submitted && (review.snapshot !== data?.snapshot ||
  !activeRefund?.receipts.some((receipt: { refundId?: string | null; status: string; amount: number }) =>
   receipt.refundId === review.refundId && receipt.status === "failed" && receipt.amount === review.amount));
 function confirmRetry() {
  if (!review || reviewStale || lock.current || review.reason.trim().length < 10 || review.reason.trim().length > 1000) return;
  setReview({ ...review, submitted: true });
  void run(() => retry({ token, bookingId, refundId: review.refundId, requestId: review.requestId, expectedSnapshot: review.snapshot, reason: review.reason.trim(), confirmed: true, ...(capturedHold ? { capturedHold: true as const } : {}) }));
 }
 const auditEntries = (data?.retryAudit ?? []).filter(entry => entry.capturedHold === capturedHold);
 const auditHistory = auditEntries.length > 0 ? <details className="mt-3 text-xs text-white/75"><summary>Refund retry history</summary><ul className="mt-2 grid gap-2">{auditEntries.map(entry => <li key={entry.requestId}><span>{entry.refundId}</span><p>{entry.reason ?? "No reason recorded by the earlier client."}</p></li>)}</ul></details> : null;
 const refundRetryReview = <>{reviewStale && <p role="status" className="text-xs text-amber-200">The refund status changed. Review the current refund before retrying.</p>}
     {review && !reviewStale && <div role="region" aria-label="Review deposit refund retry" className="rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-3">
       <p className="text-xs leading-5 text-white/75">Checks that the {formatGbp(review.amount)} refund failed before retrying it to the original card. The saved return settlement also resumes.</p>
       <label className="mt-2 block text-xs text-white/75">Reason for retry<textarea aria-label="Reason for retry" maxLength={1000} disabled={busy || review.submitted} value={review.reason} onChange={event => setReview(current => current && !current.submitted ? {...current, reason:event.target.value} : current)} className="mt-1 block w-full rounded border border-white/25 bg-black/30 p-2 text-white" /></label>
       <div className="mt-2.5 flex flex-wrap gap-2"><button type="button" disabled={busy || review.reason.trim().length < 10} className={primaryAction} onClick={confirmRetry}>{review.submitted ? "Check the same refund retry" : "Retry refund to card"}</button><button type="button" disabled={busy} onClick={() => setReview(null)} className={secondaryAction}>Back to refund status</button></div>
     </div>}
 </>;
 if (capturedHold) {
   const refund = data?.capturedHold;
   const singleMatchingReceipt = refund?.receipts.length === 1 &&
     refund.receipts[0].amount === refund.amount && refund.receipts[0].status === refund.state
     ? refund.receipts[0] : null;
   return <section aria-label="Captured card refund status" data-testid="captured-refund-status" className="my-4 min-w-0 rounded-2xl border border-amber-200/20 bg-amber-200/[.04] p-4">
     <h4 className="text-sm font-semibold">Captured card refund</h4>
     {!refund ? <p role="status" className="mt-2 text-xs text-white/65">Loading refund status…</p> : refund.amount > 0 ? <>
       <p className="mt-2 flex flex-wrap gap-2 text-xs text-white/75"><strong>{formatGbp(refund.amount)}</strong><span>{receiptLabels[refund.state] ?? "Refund status needs checking"}</span></p>
       {singleMatchingReceipt?.approvalUrl ? <a className={`${primaryAction} mt-3`} href={singleMatchingReceipt.approvalUrl} target="_blank" rel="noopener noreferrer">Review in Stripe ↗</a> : (!singleMatchingReceipt || singleMatchingReceipt.status === "failed") && <ul className="mt-3 space-y-3">
         {refund.receipts.map((receipt: DepositReceipt,index: number) => <li key={receipt.refundId ?? index} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs text-white/75">
           {!singleMatchingReceipt && <span>{formatGbp(receipt.amount)} · {receiptLabels[receipt.status] ?? "Refund status needs checking"}</span>}
           {receipt.approvalUrl && <a className={primaryAction} href={receipt.approvalUrl} target="_blank" rel="noopener noreferrer">Review in Stripe ↗</a>}
           {receipt.status === "failed" && receipt.refundId && /^re_[A-Za-z0-9_]+$/.test(receipt.refundId) &&
             <div className="flex flex-wrap gap-2">
               <button type="button" disabled={busy || !data?.decided} className={primaryAction} onClick={() => data && setReview({refundId:receipt.refundId!,amount:receipt.amount,requestId:crypto.randomUUID(),snapshot:data.snapshot,reason:""})}>Review failed refund</button>
               <a className={secondaryAction} href={`https://dashboard.stripe.com/refunds/${receipt.refundId}`} target="_blank" rel="noopener noreferrer">Open in Stripe ↗</a>
             </div>}
         </li>)}
       </ul>}
     </> : <p className="mt-2 text-xs text-white/65">No captured card refund is recorded for this rental.</p>}
     {stripeStatusControl && <div className="mt-3">{stripeStatusControl}</div>}
     {refundRetryReview}
     {auditHistory}
     {outcome && outcome.snapshot===data?.snapshot && <p role="status" className="mt-2 text-xs text-sky-200">{outcome.message}</p>}
     {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
   </section>;
 }
 if(!data?.decided)return null;
 const labels={not_started:"Deposit refund not finished",processing:"Deposit refund needs review",awaiting_approval:"Refund awaiting Stripe approval",pending:"Refund processing",succeeded:data.amount?"Refund processed by Stripe":"Deposit decision complete",failed:"Deposit refund failed"};
 const showResume = ["not_started","processing","awaiting_approval"].includes(data.state);
 const oneReceiptMatches = data.receipts.length === 1 && data.receipts[0].amount === data.amount
   && data.receipts[0].status === data.state;
 return <section aria-label="Deposit refund status" data-testid="deposit-refund-status" tabIndex={-1} className="my-4 min-w-0 overflow-hidden rounded-2xl border border-[#d6aa73]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(160,115,67,.16),transparent_65%),linear-gradient(145deg,#222326,#17181a)] text-sm shadow-[0_12px_28px_#0004]">
   <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-3 py-3.5">
     <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100">
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-5"><rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 10h17M7 14.5h3m5-1.5 2 2 3-3"/></svg>
     </span>
     <div className="min-w-0"><h4 className="text-sm font-semibold text-white/95">Deposit refund</h4><p className="mt-0.5 text-xs leading-4 text-amber-100/80">{labels[data.state]}</p></div>
     <strong className="whitespace-nowrap text-sm tabular-nums text-amber-50">{formatGbp(data.amount)}</strong>
   </header>
   {data.receipts.length > 0 && (!oneReceiptMatches || data.receipts.some((receipt: DepositReceipt) =>
     receipt.status === "awaiting_approval" && receipt.approvalUrl || receipt.status === "failed" && receipt.refundId)) && <div className="grid gap-1 border-t border-white/[.08] px-3 py-2.5">
     {data.receipts.map((receipt: DepositReceipt,index: number) => {
       const approvalUrl = receipt.status === "awaiting_approval" ? receipt.approvalUrl : undefined;
       const canRetry = receipt.status === "failed" && receipt.refundId;
       if (oneReceiptMatches && !approvalUrl && !canRetry) return null;
       return <div key={receipt.refundId ?? index} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-1 text-xs">
         {!oneReceiptMatches && <span className="min-w-0 text-white/65">{formatGbp(receipt.amount)} · {receiptLabels[receipt.status] ?? "Refund status needs checking"}</span>}
         {approvalUrl && <a href={approvalUrl} target="_blank" rel="noopener noreferrer" className={primaryAction}>Review in Stripe <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-3"><path d="M5 11 12 4M6 4h6v6"/></svg></a>}
         {canRetry && <button type="button" disabled={busy} className={secondaryAction} onClick={() => setReview({refundId:canRetry,amount:receipt.amount,requestId:crypto.randomUUID(),snapshot:data.snapshot,reason:""})}>Review failed refund</button>}
       </div>;
     })}
   </div>}
   {(showResume || review || outcome || error || stripeStatusControl || auditHistory || data.amount > 0 && ["pending","succeeded"].includes(data.state)) && <div className="grid gap-2 border-t border-white/[.08] p-3">
     {stripeStatusControl}
     {showResume && <div className="grid justify-items-start gap-1.5">
       <button type="button" disabled={busy} className={secondaryAction} onClick={() => void run(() => resume({token,bookingId,confirmed:true}))}>{data.amount>0?"Check or submit deposit refund":"Complete return using saved decision"}</button>
       <p className="text-xs leading-4 text-white/55">{data.amount>0?"Checks Stripe and may submit the saved refund.":"No new deposit decision is made."}</p>
     </div>}
     {refundRetryReview}
     {auditHistory}
     {data.amount>0&&["pending","succeeded"].includes(data.state)&&<p className="text-xs leading-4 text-white/55">Returns to the original payment method. The renter’s bank may take 5–10 business days.</p>}
     {outcome&&outcome.snapshot===data.snapshot&&<p role="status" className="text-xs text-sky-200">{outcome.message}</p>}
     {error&&<p role="alert" className="text-xs text-rose-300">{error}</p>}
   </div>}
 </section>;
}

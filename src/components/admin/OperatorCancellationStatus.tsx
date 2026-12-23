"use client";
import {useMutation} from "convex/react";
import {useRef,useState} from "react";
import {api} from "@cvx/_generated/api";
import type {Id} from "@cvx/_generated/dataModel";
import {useOptionalConvexQuery} from "@/lib/useOptionalConvexQuery";
import {useChatReadTimeout} from "@/lib/useChatReadTimeout";
import {withActionDeadline} from "@/lib/withActionDeadline";
export function OperatorCancellationStatus({token,bookingId}:{token:string;bookingId:string}){
 return <OperatorCancellationStatusForRental key={JSON.stringify([token,bookingId])} token={token} bookingId={bookingId}/>;
}
function OperatorCancellationStatusForRental({token,bookingId}:{token:string;bookingId:string}){
 const [readAttempt,setReadAttempt]=useState(0);
 const {data:status,failed:statusReadFailed}=useOptionalConvexQuery(api.operatorCancellationState.ownerStatus,{
  token,bookingId:bookingId as Id<"bookings">,...(readAttempt?{readAttempt}:{}),
 });
 const statusReadTimedOut=useChatReadTimeout(status===undefined&&!statusReadFailed?String(readAttempt):null);
 const resume=useMutation(api.operatorCancellationState.resumeAdmin);
 const [confirmedFor,setConfirmedFor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 const [needsStatusCheck,setNeedsStatusCheck]=useState(false);
 function checkStatus(){
  setConfirmedFor(null);setError("");setNeedsStatusCheck(false);setReadAttempt(attempt=>attempt+1);
 }
 if(statusReadFailed||statusReadTimedOut||(status===undefined&&readAttempt>0)){
  const canRetry=statusReadFailed||statusReadTimedOut;
  return <section data-testid="operator-cancellation-settlement" tabIndex={-1} aria-label="Operator cancellation settlement" className="my-3 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-100">
   <p role="status">{canRetry?"Couldn’t load the cancellation status.":"Checking cancellation status…"}</p>
   <button type="button" disabled={!canRetry} onClick={checkStatus} className="mt-2 min-h-11 rounded-xl border border-amber-200/30 px-3 disabled:opacity-40">{canRetry?"Retry status check":"Checking…"}</button>
  </section>;
 }
 if(!status||status.state==="settled")return null;
 const confirmationKey=JSON.stringify([status.id,status.state,status.choice??null]);
 const confirmed=confirmedFor===confirmationKey;
 async function retry(){
  if(!status||status.state!=="review"||!confirmed||lock.current||needsStatusCheck)return;
  lock.current=true;setBusy(true);setError("");
  try{
   const result=await withActionDeadline(resume({token,offerId:status.id,confirmed:true,expectedChoice:status.choice??null}),"Cancellation settlement request timed out");
   if(result?.state!=="chosen"&&result?.state!=="waiting")throw Error("Missing settlement receipt");
  }catch{
   setNeedsStatusCheck(true);
   setError("Couldn’t confirm whether recovery was queued. Check the current settlement status before trying again.");
  }finally{
   setConfirmedFor(null);lock.current=false;setBusy(false);
  }
 }
 const decisionDate=new Date(status.decisionAfter);
 const text=status.state==="waiting"?Number.isFinite(decisionDate.getTime())?`Cancellation settlement scheduled from ${decisionDate.toLocaleString("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"})} London time`:"Cancellation settlement waiting · time unavailable":status.state==="email_pending"?"Checking refund or credit email status":status.state==="offered"?"Waiting for the renter’s refund or credit choice":status.state==="chosen"?`Recorded ${status.choice==="credit"?"credit +30%":"original-payment refund"} · settlement processing`:"Cancellation needs review";
 return <section className="my-3 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-100" aria-label="Operator cancellation settlement"><p role="status">{text}</p>{status.state==="review"&&<><p className="mt-2 text-white/55">{status.choice==="credit"?"Queues the chosen account credit for processing. If the account is no longer eligible, the original-payment refund is used instead.":status.choice==="refund"?"Queues a check and possible retry of the saved Stripe refund. The recorded amount cannot change here.":"Queues another attempt to process the refund-or-credit choice email after the waiting period. This step does not issue a refund or credit."}</p><label className="mt-3 flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={busy||needsStatusCheck} onChange={e=>setConfirmedFor(e.target.checked?confirmationKey:null)}/>I understand what this retry may do</label><button type="button" disabled={!confirmed||busy||needsStatusCheck} onClick={()=>void retry()} className="mt-3 min-h-11 rounded-full border border-amber-200/30 px-3 py-2 disabled:opacity-40">{busy?"Queueing…":status.choice==="credit"?"Queue credit or refund recovery":"refund"===status.choice?"Queue refund check and retry":"Queue choice email retry"}</button></>}{error&&<p role="alert" className="mt-2 text-red-200">{error}</p>}{needsStatusCheck&&<button type="button" data-testid="operator-settlement-check" onClick={checkStatus} className="mt-2 min-h-11 rounded-xl border border-amber-200/30 px-3">Check settlement status</button>}</section>;
}

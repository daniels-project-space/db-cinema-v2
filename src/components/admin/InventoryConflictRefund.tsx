"use client";
import {useRef,useState} from "react";
import {useAction} from "convex/react";
import {api} from "@cvx/_generated/api";
import {formatGbp} from "@/lib/pricing";
import {useOptionalConvexQuery} from "@/lib/useOptionalConvexQuery";

export function InventoryConflictRefund({token,bookingId,settlementId}:{token:string;bookingId:string;settlementId?:string}){
 const [readAttempt,setReadAttempt]=useState(0);
 const {data:state,failed:statusReadFailed}=useOptionalConvexQuery(api.cancellationRecovery.inventoryConflictStatus,{
  token,bookingId:bookingId as any,...(readAttempt?{readAttempt}:{}),
 });
 const refund=useAction(api.checkout.refundInventoryConflict);
 const [reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const submitting=useRef(false);
 if(statusReadFailed||(readAttempt>0&&state===undefined))return <section aria-label="Unconfirmed booking refund" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
  <p role="status">{statusReadFailed?"Couldn’t load the refund status.":"Checking refund status…"}</p>
  <button type="button" aria-disabled={!statusReadFailed} onClick={()=>{
    if(!statusReadFailed)return;
    setConfirmed(false);
    setReadAttempt(attempt=>attempt+1);
  }} className="mt-2 min-h-11 rounded-lg border border-amber-300/40 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">{statusReadFailed?"Retry refund status":"Checking…"}</button>
 </section>;
 if(!state)return null;
 const currentReason=state.started?state.reason:reason;
 async function submit(){
  if(submitting.current||state?.waitingForStripe||!confirmed||currentReason.trim().length<5)return;
  submitting.current=true;setBusy(true);setNotice("");
  try{
   const result=await refund({token,bookingId:bookingId as any,confirmed,reason:currentReason});
   if(result?.ok!==true){
    setNotice("Could not confirm the cancellation or refund outcome. Check this booking and Stripe before retrying.");
    setConfirmed(false);
    return;
   }
   setNotice("Cancellation processed. Check the refund receipt; bank processing may take time.");
   setConfirmed(false);
  }
  catch(error:any){const detail=typeof error?.message==="string"?error.message:"";setConfirmed(false);setNotice(error?.data?.code==="CANCELLATION_PENDING"?"Cancellation is still processing. The refund is not yet confirmed; see Cancellation settlement for Stripe status.":!detail||/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(detail)?"Could not confirm the cancellation or refund outcome. Check this booking and Stripe before retrying.":detail);}
  finally{submitting.current=false;setBusy(false);}
 }
 return <section aria-label="Unconfirmed booking refund" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
  <p className="font-semibold">Original-payment refund · {formatGbp(state.amount)}</p>
  {state.waitingForStripe ? <div className="mt-2 space-y-2">
    <p>Stripe settlement is pending.</p>
    {settlementId
      ? <button type="button" className="min-h-11 rounded-lg border border-amber-300/40 px-3" onClick={()=>document.getElementById(settlementId)?.focus()}>Open cancellation settlement</button>
      : <p>See Cancellation settlement for the status and any approval link.</p>}
  </div> : <>
  <p className="mt-1">This booking is not confirmed. Review the renter’s choice and accepted terms. Stripe may require approval.</p>
  {state.started&&<p className="mt-1">Continuing checks the existing cancellation and may request its outstanding refund. It does not create a separate cancellation.</p>}
  {state.unspentCredit>0&&<p className="mt-1">{formatGbp(state.unspentCredit)} of account credit was not spent and remains reserved until cancellation completes. No duplicate credit will be issued.</p>}
  <label className="mt-3 block">Reason<textarea className="mt-1 block w-full rounded border border-white/20 bg-black/30 p-2 text-white" maxLength={400} value={currentReason} disabled={state.started||busy} onChange={event=>setReason(event.target.value)} /></label>
  <label className="mt-2 flex gap-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} disabled={busy}/><span>I reviewed this booking and authorise its cancellation and original-payment refund.</span></label>
  <button type="button" disabled={busy||!confirmed||currentReason.trim().length<5} onClick={submit} className="mt-3 min-h-11 rounded-lg border border-amber-300/40 px-3 py-2 disabled:opacity-40">{state.started?"Continue cancellation and refund":"Cancel booking and request refund"}</button>
  </>}
  {notice&&<p role="status" className="mt-2">{notice}</p>}
 </section>;
}

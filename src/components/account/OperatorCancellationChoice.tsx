"use client";
import {useAction} from "convex/react";
import {api} from "@cvx/_generated/api";
import {useEffect,useRef,useState} from "react";
import {formatGbp} from "@/lib/pricing";
import {withCheckoutReadDeadline} from "@/lib/withCheckoutReadDeadline";
import type {Id} from "@cvx/_generated/dataModel";
import type {OperatorCancellationPreview} from "../../../shared/operatorCancellationCredit";
type Choice="refund"|"credit";
export function OperatorCancellationChoice(){
 const preview=useAction(api.operatorCancellation.preview),choose=useAction(api.operatorCancellation.choose);
 const [link,setLink]=useState<{offerId:Id<"operator_cancellation_offers">;proof:string}|null>(null),[data,setData]=useState<OperatorCancellationPreview|null>(null),[choice,setChoice]=useState<Choice>("refund"),[confirmedKey,setConfirmedKey]=useState<string|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const inFlight=useRef<symbol|null>(null);
 const submitted=useRef<symbol|null>(null);
 const recordedChoice=useRef<Choice|null>(null);
 const generation=useRef(0);
 const currentLink=useRef<typeof link>(null);
 const reload = useRef<(() => void) | null>(null);
 useEffect(()=>{
  const readLink=()=>{
   const params=new URLSearchParams(window.location.hash.slice(1)),offerId=params.get("offer"),proof=params.get("proof");
   window.history.replaceState(null,"",window.location.pathname);
   if(offerId&&proof){
    const next={offerId:offerId as Id<"operator_cancellation_offers">,proof};
    currentLink.current=next;
    submitted.current=null;
    recordedChoice.current=null;
    inFlight.current=null;
    generation.current++;
    setBusy(false);setData(null);setConfirmedKey(null);setError("");setLink(next);
    setChoice(params.get("choice")==="credit"?"credit":"refund");
   }else if(!currentLink.current)setError("Open the private link in your cancellation email to review the options.");
  };
  readLink();
  window.addEventListener("hashchange",readLink);
  return()=>{currentLink.current=null;window.removeEventListener("hashchange",readLink);};
 },[]);
 useEffect(() => {
  if (!link) return;
  let active = true;
  let finished = false;
  let loading = false;
  const load = async () => {
   if (loading || inFlight.current) return;
   loading = true;
   const request = ++generation.current;
   try {
    const value = await withCheckoutReadDeadline(preview(link));
    if (!active || request !== generation.current) return;
    setData(current => current?.state==="settled" || current?.choice && !value.choice ? current : value);
    setError("");
    if (value.choice) {
     recordedChoice.current=value.choice;
     setChoice(value.choice);
    } else if (!recordedChoice.current && !value.creditAllowed) setChoice("refund");
    finished = value.state === "settled";
   } catch {
    if (active && request === generation.current) {
     setConfirmedKey(null);
     setError("We couldn’t check your cancellation. Try again or contact the team.");
    }
   } finally {
    loading = false;
   }
  };
  reload.current = () => void load();
  void load();
  const timer = window.setInterval(() => {
   if (!finished && document.visibilityState === "visible") void load();
  }, 15_000);
  return () => {
   active = false;
   reload.current = null;
   clearInterval(timer);
  };
 }, [link, preview]);
 const consentKey=data&&link?JSON.stringify([link.offerId,choice,data.creditAllowed,data.refund,data.credit,data.cancellationTermsVersion]):null;
 const confirmed=!!consentKey&&confirmedKey===consentKey;
 useEffect(()=>{setConfirmedKey(null)},[consentKey]);
 async function submit() {
  if (!link || !confirmed || inFlight.current || currentLink.current !== link) return;
  const attempt=Symbol();
  inFlight.current=attempt;
  submitted.current=attempt;
  const current=()=>currentLink.current===link&&submitted.current===attempt;
  generation.current++;
  setBusy(true);
  setError("");
  setConfirmedKey(null);
  try {
   const request=choose({...link, choice, confirmed:true}).then(value=>{
    if(value.choice!==choice)throw new Error("Check the recorded settlement choice.");
    return value;
   });
   void request.then(value=>{
    if(!current()||recordedChoice.current)return;
    generation.current++;
    recordedChoice.current=choice;
    setChoice(choice);
    setData(previous=>previous&&!previous.choice?{...previous,...value}:previous);
    setError("");
   },()=>{});
   await withCheckoutReadDeadline(request, "Cancellation choice is still being checked", 45_000);
  } catch {
   if (current()) {
    setError("We couldn't confirm your choice. We'll check its status; please wait or contact the team before trying again.");
   }
  } finally {
   if (inFlight.current===attempt) {
    setBusy(false);
    inFlight.current=null;
   }
  }
 }
 const finished=data?.state==="settled",selected=!!data?.choice,canChoose=!!data&&["email_pending","offered"].includes(data.state)&&!selected&&!error;
 return <section className="mt-10" data-testid="operator-cancellation-choice" data-offer-id={link?.offerId}><p className="text-xs text-emerald-300">Cancellation protection · included free</p><h1 className="mt-3 font-display text-4xl text-white">Let’s put this right.</h1><p className="mt-4 text-sm leading-6 text-white/60">DB Cinema has cancelled this confirmed rental before pickup.</p>{data&&<p className="mt-3 text-sm text-white/45">{data.bookingTitle}</p>}
 {error&&<div className="mt-5 rounded-xl border border-red-300/20 bg-red-300/5 px-4 py-3 text-sm text-red-200"><p role="alert">{error}</p>{link&&<button type="button" className="min-h-11 underline underline-offset-4" onClick={()=>reload.current?.()}>Check cancellation status</button>}</div>}
 {!data&&!error&&<p role="status" className="mt-8 text-white/50">Loading your private settlement…</p>}
 {data&&<><div className="mt-8 grid gap-3 sm:grid-cols-2">{(["refund","credit"] as Choice[]).map(option=>{const unavailable=option==="credit"&&!data.creditAllowed,active=choice===option;return <button type="button" key={option} aria-pressed={active} disabled={busy||selected||unavailable||!canChoose} onClick={()=>{setChoice(option);setConfirmedKey(null)}} className={`rounded-2xl border p-5 text-left transition-colors disabled:cursor-default ${active?"border-emerald-300/60 bg-emerald-300/[.06]":"border-white/15 bg-white/[.02]"} ${unavailable?"opacity-40":""}`}><span className="block text-sm text-white/65">{option==="refund"?"Refund to your original card":"Account credit +30%"}</span><strong className="mt-3 block text-3xl text-white">{formatGbp((option==="refund"?data.refund.cardRefundPence:data.credit.creditPence)/100)}</strong><span className="mt-3 block text-xs leading-5 text-white/45">{option==="refund"?"Any account credit used is restored separately.":"Valid for 365 days from issue. Deposit returned separately."}</span></button>})}</div>
 <div className="mt-5 space-y-3 rounded-2xl border border-white/10 p-5 text-sm"><div className="flex justify-between gap-4"><span className="text-white/55">{choice==="credit"?"Eligible rental purchase":"Previously used credit restored"}</span><span>{formatGbp((choice==="credit"?data.credit.principalPence:data.refund.restoredCreditPence)/100)}</span></div>{choice==="credit"&&<><div className="flex justify-between gap-4"><span className="text-white/55">30% extra</span><span className="text-emerald-300">+{formatGbp(data.credit.bonusPence/100)}</span></div><div className="flex justify-between gap-4 border-t border-white/10 pt-3"><span className="text-white/55">Deposit to original card</span><span>{formatGbp(data.credit.cardRefundPence/100)}</span></div></>}</div>
 {canChoose&&<><p className="mt-5 text-xs leading-6 text-white/45">Respond by {new Date(data.choiceDeadline).toLocaleString("en-GB",{timeZone:"Europe/London",dateStyle:"medium",timeStyle:"short"})} London time. Without a choice, we return the remaining cash to the original card and restore previously used credit. Bank posting times vary.</p><label className="mt-5 flex gap-3 rounded-xl border border-white/10 p-4 text-sm leading-6"><input type="checkbox" className="mt-1 shrink-0 accent-emerald-400" checked={confirmed} disabled={busy} onChange={e=>setConfirmedKey(e.target.checked?consentKey:null)}/><span>{choice==="credit"?"I choose account credit instead of the rental cash refund. Credit is non-refundable and cannot be withdrawn as cash, subject to statutory rights.":"I choose a refund to my original card and restoration of any account credit used."}</span></label><button type="button" disabled={!confirmed||busy} onClick={()=>void submit()} className="mt-4 w-full rounded-full bg-accent-500 px-6 py-4 text-sm font-medium text-black disabled:opacity-35">{busy?"Saving your choice…":choice==="credit"?"Confirm account credit +30%":"Confirm refund to original card"}</button></>}
 {selected&&data.state!=="review"&&<p role="status" className="mt-6 rounded-2xl border border-emerald-300/20 bg-emerald-300/5 p-5 text-sm leading-6 text-emerald-100">{finished?"Settlement confirmed. Your account records the refund and any issued credit.":"Your choice is saved. Settlement is processing; we will confirm after the payment provider completes any refund."}</p>}
 {data.state==="review"&&<p role="status" className="mt-6 text-sm text-amber-200">The team is reviewing this settlement. No further choice is needed.</p>}
 <p className="mt-6 text-xs text-white/40">Membership fees are separate. Statutory and bank dispute rights remain unchanged. <a href={`/legal/cancellation?version=${encodeURIComponent(data.cancellationTermsVersion)}`} className="underline">Read the cancellation terms</a>.</p></>}
 <a href="/account" className="mt-8 inline-block text-sm text-accent-400">Open your account →</a></section>;
}

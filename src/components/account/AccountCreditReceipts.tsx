"use client";
import {Component,useLayoutEffect,useRef,useState} from "react";
import {usePaginatedQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {formatGbp} from "@/lib/pricing";
import {fetchRentalDocument} from "@/lib/fetchRentalDocument";
import {useChatReadTimeout} from "@/lib/useChatReadTimeout";

type Props = {token:string;accountId?:string;embedded?:boolean};

export function AccountCreditReceipts(props:Props){
 return <section tabIndex={-1} data-credit-receipts className={props.embedded ? "space-y-2" : "mt-5 space-y-3 rounded-2xl border border-white/10 bg-white/[.025] p-4 sm:p-5"} aria-label="Credit history">
   {!props.embedded && <h3 className="font-display text-lg font-semibold text-white">Credit history</h3>}
   <CreditReceiptBoundary key={JSON.stringify([props.token,props.accountId])} {...props}/>
 </section>;
}

class CreditReceiptBoundary extends Component<Props,{failed:boolean;attempt:number}> {
 state = {failed:false,attempt:0};
 static getDerivedStateFromError(){return {failed:true};}
 retry = () => this.setState(state => ({failed:false,attempt:state.attempt+1}));

 render(){
   if(this.state.failed)return <CreditReceiptRetry onRetry={this.retry}/>;
   return <CreditReceiptList key={this.state.attempt} {...this.props} attempt={this.state.attempt} onRetry={this.retry}/>;
 }
}

function CreditReceiptRetry({onRetry}:{onRetry:()=>void}){
 return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-100/20 bg-amber-100/[.04] px-3 py-2 text-sm text-amber-100">
   <p role="status">Couldn’t load credit receipts.</p>
   <button type="button" className="min-h-11 rounded-lg border border-amber-100/25 px-3 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={event=>{
     event.currentTarget.closest<HTMLElement>('[data-credit-receipts]')?.focus({preventScroll:true});
     onRetry();
   }}>Retry credit receipts</button>
 </div>;
}

function CreditReceiptList({token,accountId,attempt,onRetry}:Props & {attempt:number;onRetry:()=>void}){
 const {results,status,loadMore}=usePaginatedQuery(api.accountCredits.history,{token,...(accountId?{accountId:accountId as any}:{}),...(attempt?{readAttempt:attempt}:{})},{initialNumItems:20});
 const timedOut=useChatReadTimeout(status==="LoadingFirstPage"||status==="LoadingMore"?JSON.stringify([attempt,status,results.length]):null);
 const [busy,setBusy]=useState<string|null>(null),[error,setError]=useState("");
 const request=useRef<AbortController|null>(null);
 useLayoutEffect(()=>()=>{request.current?.abort();request.current=null;},[]);

 async function download(id:string){
   if(request.current)return;
   const controller=new AbortController();
   request.current=controller;
   setBusy(id);
   setError("");
   try {
     const blob=await fetchRentalDocument("/api/credits/statement",token,controller,"pdf",undefined,
       {"Content-Type":"application/json",Authorization:"Bearer "+token},
       {method:"POST",body:JSON.stringify({creditId:id})});
     if(controller.signal.aborted)return;
     const url=URL.createObjectURL(blob);
     const link=document.createElement("a");
     link.href=url;
     link.download="DB-Cinema-credit-"+id.slice(-10)+".pdf";
     link.click();
     setTimeout(()=>URL.revokeObjectURL(url),60_000);
   } catch {
     if(request.current===controller){
       setError(controller.signal.reason?.name==="TimeoutError"
         ? "The download timed out. Try again."
         : "Could not download the credit receipt. Try again.");
     }
   } finally {
     if(request.current===controller){
       request.current=null;
       setBusy(null);
     }
   }
 }
 const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
 return (
   <>
     {results.length ? (
       <ul className="grid gap-2">
         {results.map(row => {
           const expired = row.status === "expired" || row.status === "active" && row.expiresAt <= Date.now();
           const active = row.status === "active" && !expired;
           const issuedAt = date.format(row.createdAt);
           const expiry = date.format(row.expiresAt);
           return (
             <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.03] p-3">
               <div className="min-w-0 flex-1 basis-44">
                 <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                   <p className="min-w-0 text-sm font-medium text-white [overflow-wrap:anywhere]">{row.reason}</p>
                   {!active && <span className="rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/65">{expired ? "Expired" : "Used"}</span>}
                 </div>
                 <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums text-white/65">
                   <span><strong className="font-semibold text-white">{formatGbp(row.amount)}</strong> issued</span>
                   {active && row.remaining !== row.amount && <span><strong className="font-semibold text-emerald-200">{formatGbp(row.remaining)}</strong> unspent</span>}
                 </div>
                 <p className="mt-1 text-xs leading-5 text-white/60">{issuedAt}{active ? ` · Expires ${expiry}` : expired ? ` · Expired ${expiry}` : ""}</p>
               </div>
               <button type="button" disabled={!!busy} aria-busy={busy===row.id} aria-label={`Download PDF receipt for ${row.reason}, issued ${issuedAt}`} onClick={()=>void download(row.id)} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-white/15 bg-white/[.04] px-3 text-xs font-medium text-white/85 hover:border-amber-100/35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-40">
                 <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4"><path d="M10 3v9m-3-3 3 3 3-3M4 13v3h12v-3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                 {busy===row.id ? "Downloading…" : "Download PDF"}
               </button>
             </li>
           );
         })}
       </ul>
     ) : status==="Exhausted" ? <p className="py-2 text-sm text-white/55">No credits issued yet</p> : null}
     {timedOut ? <CreditReceiptRetry onRetry={onRetry}/> :
       (status==="LoadingFirstPage"||status==="LoadingMore") && <p role="status" className="text-xs text-white/55">Loading credit receipts…</p>}
     {busy && <span role="status" className="sr-only">Preparing credit receipt.</span>}
     {status==="CanLoadMore" && <button type="button" onClick={()=>loadMore(20)} className="min-h-11 text-xs text-emerald-200">Older credit receipts</button>}
     {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
   </>
 );
}

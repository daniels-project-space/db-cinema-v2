"use client";
import {Component,useEffect,useRef,useState,type ReactNode} from "react";
import {useAction,useMutation,usePaginatedQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {formatGbp} from "@/lib/pricing";
import {approvedStripeCheckoutUrl} from "@/lib/chatLinks";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import type { Id } from "@cvx/_generated/dataModel";

function priceChangeDate(value:unknown){
 if(typeof value!=="number"||!Number.isFinite(value)||value<Date.UTC(2000,0,1)||!Number.isFinite(new Date(value).getTime()))return "Date unavailable";
 return new Date(value).toLocaleDateString("en-GB",{timeZone:"Europe/London"});
}

function recoveryMessage(status:string,admin:boolean){
 if(admin)return status==="refund_pending"?"Refund processing · Stripe has not confirmed completion.":status==="refund_review"?"Refund needs review · check Stripe before assuming the money was returned.":"Payment needs review · check the original payment.";
 return status==="refund_pending"?"Your refund is processing. Completion has not been confirmed yet.":status==="refund_review"?"Your refund needs a team check. It has not been confirmed yet.":"Your payment needs a team check. Your rental price has not been confirmed yet.";
}

function proposalMessage(status:string,admin:boolean){
 if(admin)return status==="awaiting_acceptance"?"Waiting for the renter to accept the price change and pay.":"Renter accepted the price change · waiting for payment.";
 return status==="awaiting_acceptance"?"Accept this change and pay the difference to update your rental.":"You accepted this change. We’ll check your existing payment before opening checkout if it is still available.";
}

class PricePanelBoundary extends Component<{children:ReactNode},{failed:boolean;attempt:number}>{
 state={failed:false,attempt:0};
 static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?<aside aria-label="Rental price" role="alert" className="mt-3 rounded-2xl border border-amber-200/20 bg-white/[.04] p-4 text-sm text-white/80"><p>Rental price controls couldn’t load. Your chat is still available.</p><button type="button" onClick={()=>this.setState(({attempt})=>({failed:false,attempt:attempt+1}))} className="mt-3 min-h-11 rounded-xl border border-amber-100/25 px-4 text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry price controls</button></aside>:<div key={this.state.attempt}>{this.props.children}</div>;}
}

export function RentalPricePanel({token,bookingId,admin=false,expectedPriceAdjustmentId,excludePriceAdjustmentIds}:{token:string;bookingId:string;admin?:boolean;expectedPriceAdjustmentId?:string;excludePriceAdjustmentIds?:ReadonlyMap<string, string>}){
 return <PricePanelBoundary key={JSON.stringify([token,bookingId,admin,expectedPriceAdjustmentId])}><RentalPricePanelForBooking token={token} bookingId={bookingId} admin={admin} expectedPriceAdjustmentId={expectedPriceAdjustmentId} excludePriceAdjustmentIds={excludePriceAdjustmentIds}/></PricePanelBoundary>;
}
function RentalPricePanelForBooking({token,bookingId,admin,expectedPriceAdjustmentId,excludePriceAdjustmentIds}:{token:string;bookingId:string;admin:boolean;expectedPriceAdjustmentId?:string;excludePriceAdjustmentIds?:ReadonlyMap<string, string>}){
 const [renterReadAttempt,setRenterReadAttempt]=useState(0);
 const {data:currentRows,failed:renterQueryFailed}=useOptionalConvexQuery(api.rentalPriceState.list,admin?"skip":{
  token,
  bookingId:bookingId as any,
  ...(expectedPriceAdjustmentId?{adjustmentId:expectedPriceAdjustmentId as Id<"rental_price_adjustments">}:{}),
  ...(renterReadAttempt?{readAttempt:renterReadAttempt}:{}),
 });
 const renterReadTimedOut=useChatReadTimeout(!admin&&currentRows===undefined&&!renterQueryFailed?String(renterReadAttempt):null);
 const renterReadFailed=renterQueryFailed||renterReadTimedOut;
 const history=usePaginatedQuery(api.rentalPriceState.adminHistory,admin?{token,bookingId:bookingId as any}:"skip",{initialNumItems:30});
 const renterRows=expectedPriceAdjustmentId?currentRows?.filter(row=>row.id===expectedPriceAdjustmentId):excludePriceAdjustmentIds?currentRows?.filter(row=>!excludePriceAdjustmentIds.has(row.id)):currentRows;
 const rows=admin?history.results:renterRows;
 const settlementNeedsReview=!!rows?.[0]?.settlementNeedsReview;
 const settlementReviews = admin ? history.results.filter(row => row.settlementNeedsReview) : [];
 const invoiceReviews = admin ? history.results.filter(row => row.status === "applied" && row.invoiceReview) : [];
 const [value,setValue]=useState(""),[review,setReview]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [previewAttempt,setPreviewAttempt]=useState(0);
 const [paymentReviewIdentity,setPaymentReviewIdentity]=useState<string|null>(null);
 const [appliedPriceIdentity,setAppliedPriceIdentity]=useState<string|null>(null);
 const actionPending=useRef(false);
 const renterPriceAttempt=useRef(0);
 const active=useRef(true),pendingIdentity=useRef<string|null>(null);
 const currentRenterPrice=useRef<{identity:string;deadline:number|null}|null>(null);
 const livePriceTime=useRef<(() => number | null) | null>(null);
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 const recoveries=rows?.filter(r=>["payment_review","refund_review","refund_pending"].includes(r.status))??[];
 const recovery=recoveries[0];
 const renterPending = renterRows?.find(r=>["awaiting_acceptance","accepted","awaiting_payment"].includes(r.status));
 const pending = admin ? history.results.find(r=>["awaiting_acceptance","accepted","awaiting_payment"].includes(r.status)) : renterPending;
 const hasProposedTotal=value!=="";
 const validPrice= /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) && Number.isSafeInteger(Math.round(Number(value)*100));
 const canPreviewPrice=admin&&history.status!=="LoadingFirstPage"&&!pending&&!recovery;
 const {data:pricePreview,failed:previewFailed}=useOptionalConvexQuery(api.rentalPriceState.preview,canPreviewPrice?{
  token,bookingId:bookingId as any,
  ...(validPrice?{newTotal:Number(value)}:{}),
  ...(previewAttempt?{readAttempt:previewAttempt}:{}),
 }:"skip");
 const previewTimedOut=useChatReadTimeout(canPreviewPrice&&!pricePreview&&!previewFailed?JSON.stringify([validPrice?value:"",previewAttempt]):null);
 const preview=validPrice&&pricePreview?.newTotal===Number(value)?pricePreview:undefined;
 const reviewCurrent=!!review&&!!preview&&review.snapshot===preview.snapshot&&review.current===preview.current&&review.newTotal===preview.newTotal&&review.delta===preview.delta&&review.direction===preview.direction;
 const resumeReview=useAction(api.rentalPricePayments.resumeReview);
 const propose=useMutation(api.rentalPriceState.propose),decrease=useAction(api.rentalPricePayments.decrease),accept=useAction(api.rentalPricePayments.accept),withdraw=useAction(api.rentalPricePayments.withdraw);
 const deadline = !admin && pending && Number.isFinite(pending.expiresAt) ? pending.expiresAt : null;
 const proposalNeedsReview = renterPending?.proposalNeedsReview === true;
 const priceIdentity = renterPending && !proposalNeedsReview ? JSON.stringify([renterPending.id, renterPending.newTotal, renterPending.delta, deadline]) : null;
 const paymentUnderReview = priceIdentity !== null && paymentReviewIdentity === priceIdentity;
 const paymentApplied = priceIdentity !== null && appliedPriceIdentity === priceIdentity;
 const now = useConservativeServerClock(deadline === null ? undefined : renterPending?.serverNow, JSON.stringify([token, bookingId, priceIdentity]), livePriceTime);
 const deadlineChecking = deadline !== null && now === null;
 const deadlinePassed = deadline !== null && now !== null && now >= deadline;
 pendingIdentity.current = deadlinePassed || deadlineChecking ? null : pending?.id ?? null;
 currentRenterPrice.current = priceIdentity === null ? null : {identity:priceIdentity, deadline};
 function canContinuePrice(identity: string) {
  const proposal = currentRenterPrice.current;
  if (!proposal || proposal.identity !== identity) return false;
  const currentTime = livePriceTime.current?.();
  return proposal.deadline === null || (currentTime != null && currentTime < proposal.deadline);
 }
 async function continuePrice() {
  if (actionPending.current || !renterPending || !priceIdentity || paymentUnderReview || paymentApplied || !canContinuePrice(priceIdentity)) return;
  const attempt = ++renterPriceAttempt.current;
  const isCurrent = () => canContinuePrice(priceIdentity);
  await act(async () => {
   const request = accept({token,id:renterPending.id,expectedNewTotal:renterPending.newTotal,expectedDelta:renterPending.delta});
   let result: Awaited<typeof request>;
   try {
    result = await withActionDeadline(request,"Price payment check timed out");
   } catch (failure) {
    void request.then(late => {
     if (!active.current || renterPriceAttempt.current !== attempt || !isCurrent() || late?.applied !== true) return;
     setError("");
     setAppliedPriceIdentity(priceIdentity);
     setNotice("Payment confirmed and rental price updated.");
    }, () => {});
    throw failure;
   }
   if (!active.current || !isCurrent()) return;
   if (result?.url) {
    const paymentUrl = approvedStripeCheckoutUrl(result.url);
    if (!paymentUrl) throw Error("The secure payment link could not be verified. Please contact the team.");
    window.location.assign(paymentUrl);
   } else if (result?.applied === true) {
    setAppliedPriceIdentity(priceIdentity);
    setNotice("Payment confirmed and rental price updated.");
   }
   else if (result?.paymentReviewRequired === true) setPaymentReviewIdentity(priceIdentity);
   else setError("We couldn’t confirm this price change. Check this conversation or ask the team before trying again.");
  }, isCurrent);
 }
 async function act(fn: () => Promise<unknown>, isCurrent = () => true) {
  if (actionPending.current) return;
  actionPending.current = true;
  setBusy(true);
  setError("");
  setNotice("");
  try {
   await fn();
  } catch (e) {
   if (!active.current || !isCurrent()) return;
   if (!admin) {
    setError("We couldn’t confirm this price change. Check this conversation or ask the team before trying again.");
    return;
   }
   const detail = e instanceof Error ? e.message : "";
   const networkError = /failed to fetch|network\s*(?:error|request failed)|timed?\s*out|connection (?:was )?lost/i.test(detail);
   setError(networkError
    ? "The result could not be confirmed. Check the price proposal and payment before trying again."
    : detail || "Unable to update the price.");
  } finally {
   actionPending.current = false;
   if (active.current) setBusy(false);
  }
 }
 async function resume(item:{id:any;status:string}){
  if(actionPending.current)return;
  const refund=item.status.startsWith("refund");
  const warning=refund?"This checks and may retry the original refund in Stripe. It will not create a new rental charge. Continue?":"This checks the original payment and may recover a payment link, apply an existing payment, or refund it if the rental can no longer be updated. Continue?";
  if(!window.confirm(warning))return;
  await act(async()=>{
   const result=await withActionDeadline(resumeReview({token,id:item.id,confirmed:true}),"Price recovery check timed out");
   if(!active.current)return;
   if(result?.paid===true&&result.closed===false)setNotice("Payment confirmed and rental price updated.");
   else if(result?.paid===true&&result.closed===true)setNotice("Payment confirmed. See the latest refund status below.");
   else if(result?.resumed===true)setNotice("The original payment can continue.");
   else setError("We couldn’t confirm the outcome. Check the original payment or refund before trying again.");
  });
 }
 const inputClass="mt-2 w-full rounded-xl border border-white/15 bg-black/20 p-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100";
 const buttonClass="inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-br from-[#f0cd96] to-[#be8d5c] px-4 py-2 text-sm font-semibold text-[#21170e] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40";
 if(!admin&&(renterReadFailed||(renterReadAttempt>0&&currentRows===undefined)))return <aside aria-label="Rental price" data-testid="renter-price-read-error" className="renter-chat-glass mx-3 my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
  <p role="status">{renterReadTimedOut?"Your price update took too long to load.":renterReadFailed?"Couldn’t load your price update.":"Checking your price update…"}</p>
  <button type="button" aria-disabled={!renterReadFailed} onClick={()=>{if(renterReadFailed)setRenterReadAttempt(attempt=>attempt+1);}} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">{renterReadFailed?"Retry price controls":"Checking…"}</button>
 </aside>;
 const refunded = !admin && !recovery && !pending && rows?.[0]?.status === "refunded" ? rows[0] : null;
 if(refunded) return <p role="status" aria-label="Rental price refund" data-testid={expectedPriceAdjustmentId ? "renter-price-proposal" : "renter-price-refund"} className="renter-chat-glass rounded-xl px-3 py-2.5 text-xs leading-relaxed text-white/80">The additional payment of <strong>{formatGbp(Math.abs(refunded.delta))}</strong> was refunded to your original payment method. Your bank may take time to show it.</p>;
 const renterClosed=!admin&&expectedPriceAdjustmentId&&!recovery&&!pending&&rows?.[0]?.status!=="applied";
 if(renterClosed)return <p role="status" aria-label="Rental price proposal" data-testid="renter-price-proposal" className="renter-chat-glass rounded-xl px-3 py-2.5 text-xs leading-relaxed text-white/70">{rows===undefined?"Checking your price proposal…":"This price proposal is no longer available."}</p>;
 if(!admin&&!expectedPriceAdjustmentId&&!recovery&&!pending&&rows?.[0]?.status!=="applied"&&!notice&&!error)return null;
 return <aside id={admin?"rental-price-adjustment":undefined} aria-label="Rental price" data-testid={expectedPriceAdjustmentId?"renter-price-proposal":undefined} className="mt-3 min-w-0 overflow-hidden rounded-[22px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.15),transparent_48%),linear-gradient(145deg,rgba(43,43,46,.96),rgba(21,22,25,.98))] p-4 shadow-[inset_0_1px_rgba(255,255,255,.09),0_14px_32px_rgba(0,0,0,.2)] backdrop-blur-xl"><div className="flex items-center gap-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-lg text-amber-200">£</span><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/55">Booking update</p><h4 className="mt-0.5 text-base font-semibold text-white/95">Rental price</h4></div></div>
 {admin&&history.status==="LoadingFirstPage"&&<p role="status" className="mt-3 text-xs text-white/60">Loading price history…</p>}
 {recovery&&<div className="mt-3 space-y-3">{recoveries.map((item,index)=><div key={item.id} className="rounded-xl border border-amber-200/15 bg-amber-100/[.05] p-3"><p className="text-xs leading-relaxed text-amber-100">{!admin && item.refundAwaitingApproval ? "The team needs to approve this refund. You don’t need to make another payment." : recoveryMessage(item.status,admin)}</p><p className="mt-1 text-xs text-white/60">{item.status.startsWith("refund")?"Refund":"Extra payment"}: {formatGbp(Math.abs(item.delta))} · {priceChangeDate(item.createdAt)}</p>{admin&&<div className="mt-3 flex flex-wrap items-center gap-2"><button disabled={busy} aria-label={`${item.status.startsWith("refund")?"Check or retry refund":"Check payment and possible refund"}: ${formatGbp(Math.abs(item.delta))}, ${priceChangeDate(item.createdAt)}. Price change ${index+1} of ${recoveries.length}`} className={buttonClass} onClick={()=>void resume(item)}>{item.status.startsWith("refund")?"Check or retry refund":"Check payment and possible refund"}</button>{item.approvalUrl&&<a href={item.approvalUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open Stripe approval for ${formatGbp(Math.abs(item.delta))}, ${priceChangeDate(item.createdAt)}. Price change ${index+1} of ${recoveries.length}`} className="inline-flex min-h-11 items-center text-xs text-amber-200 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Open Stripe approval ↗</a>}</div>}</div>)}</div>}
 {pending?<div className="mt-3 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[.04] p-3"><span className="text-sm text-white/75">{formatGbp(pending.currentTotal)} → {formatGbp(pending.newTotal)}</span><strong className="text-base text-amber-100">+{formatGbp(pending.delta)}</strong></div><p className="text-xs leading-relaxed text-white/65">{paymentApplied ? "The updated total is shown here." : paymentUnderReview ? "The team is checking your payment. Your rental price stays unchanged while we check." : proposalNeedsReview ? pending.status === "awaiting_acceptance" ? "Ask the team for an updated price before accepting." : "Ask the team to check the existing payment before paying again." : deadlinePassed ? pending.status === "awaiting_acceptance" ? "This price proposal has expired. Ask the team for a fresh quote." : "The payment window has passed. Ask the team to check the original payment." : deadlineChecking ? "Checking the payment deadline…" : proposalMessage(pending.status,admin) + " Rental security terms remain unchanged."}</p>
 {pending.renterNote && <p className="whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-sm text-white/80"><strong className="block text-xs text-amber-100">Message from the team</strong>{pending.renterNote}</p>}
 {admin?<button disabled={busy} onClick={()=>{if(window.confirm("This checks Stripe and may close the payment link. A completed payment may instead be applied or refunded. Continue?"))void act(async()=>{const result=await withdraw({token,id:pending.id});if(!active.current||pendingIdentity.current&&pendingIdentity.current!==pending.id)return;if(result?.withdrawn===true)setNotice("Unpaid price proposal cancelled. The rental price is unchanged.");else if(result?.paid===true)setNotice(result.closed?"Payment was already completed. A refund is being checked; confirm its status before taking further action.":"Payment was already completed and the rental price was updated.");else setError("The outcome could not be confirmed. Check this proposal and its payment before trying again.")})}} className={buttonClass}>{busy?"Checking payment…":"Cancel price proposal"}</button>:!paymentApplied&&!paymentUnderReview&&!proposalNeedsReview&&!deadlinePassed&&!deadlineChecking&&<button disabled={busy} className={buttonClass} onClick={()=>void continuePrice()}>{busy?"Checking payment…":pending.status==="awaiting_acceptance"?"Accept & continue to payment":"Check payment & continue"}</button>}</div>:admin&&!recovery&&history.status!=="LoadingFirstPage"?<div className="mt-3">
 <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-white/10 bg-white/[.04] px-3 py-2.5 text-sm text-white/70">
  <span>Current rental total</span>
  <strong className="tabular-nums text-white/95">{pricePreview ? formatGbp(pricePreview.current) : "—"}</strong>
 </div>
 <label className="text-xs text-white/75">New rental total <span className="text-white/50">· excludes deposit</span>
  <input aria-label="New rental total" type="number" inputMode="decimal" min="0" step="0.01" value={value} disabled={busy}
   aria-invalid={hasProposedTotal&&!validPrice||undefined}
   onChange={e=>{setValue(e.target.value);setReview(null);setNotice("");}} className={inputClass}/>
 </label>
 {hasProposedTotal&&!validPrice&&<p role="status" className="mt-2 text-xs text-amber-100">Enter a price of £0 or more with up to two decimal places.</p>}
 {!pricePreview&&!previewFailed&&!previewTimedOut&&<p role="status" className="my-2 text-xs text-white/60">Checking rental price…</p>}
 {(previewFailed||previewTimedOut)&&<div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-amber-100">
  <span role="status">{previewTimedOut?"The price check took too long.":"Couldn’t check the rental price."}</span>
  <button type="button" className="min-h-11 underline underline-offset-4" onClick={()=>setPreviewAttempt(attempt=>attempt+1)}>Retry price check</button>
 </div>}
 {preview&&preview.direction!=="unchanged"&&<p className="my-2 text-sm text-amber-100">{preview.direction==="decrease"?"Refund":"Extra payment"} <strong className="tabular-nums">{formatGbp(Math.abs(preview.delta))}</strong></p>}
 <button disabled={busy||!preview||preview.direction==="unchanged"} className={buttonClass} onClick={()=>setReview({...preview,id:crypto.randomUUID()})}>Review price change</button>
 {review&&!reviewCurrent&&<p role="status" className="mt-3 text-xs text-amber-100">The rental price changed or is being refreshed. Review the latest amount before continuing.</p>}
 {reviewCurrent&&<div role="region" aria-label="Review price change" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.035] p-3"><p className="text-sm">{formatGbp(review.current)} → {formatGbp(review.newTotal)}</p><p className="my-2 text-xs leading-relaxed text-white/65">{review.direction==="increase"?"The renter must accept and pay the difference before the price changes.":"This submits a refund to the original payment method. Stripe approval may be required; it is not complete until confirmed. Rental security terms remain unchanged."}</p><div className="flex flex-wrap items-center gap-2"><button disabled={busy} className={buttonClass} onClick={()=>void act(async()=>{if(review.direction==="increase"){await propose({token,bookingId:bookingId as any,requestId:review.id,newTotal:review.newTotal,expectedSnapshot:review.snapshot,confirmed:true});setNotice("Price proposal sent for renter acceptance.")}else{const r=await decrease({token,bookingId:bookingId as any,requestId:review.id,newTotal:review.newTotal,expectedSnapshot:review.snapshot,confirmed:true});setNotice(r.status==="succeeded"?"Stripe confirms the refund. Bank processing may take longer.":r.status==="awaiting_approval"?"Stripe approval is required; the refund is not complete.":r.status==="pending"?"Refund submitted; Stripe is still processing it.":"Refund needs checking in Stripe; completion is not confirmed.")}setReview(null);setValue("")})}>{review.direction==="increase"?"Send price proposal to renter":"Submit refund to Stripe"}</button><button disabled={busy} onClick={()=>setReview(null)} className="min-h-11 rounded-xl px-3 text-xs text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Back to price</button></div></div>}</div>:null}
 {settlementReviews.length > 0 && <details className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] px-3 text-xs">
   <summary className="min-h-11 cursor-pointer py-3.5 font-medium text-amber-100">Payment records to check <span className="ml-1 text-white/60">{settlementReviews.length}</span></summary>
   <p className="border-t border-white/10 pt-3 leading-relaxed text-white/70">Compare the original Stripe payment with the charge on this rental before changing the total.</p>
   <ul className="space-y-2 py-3 text-white/70">
     {settlementReviews.map(row => <li key={row.id}><strong className="text-white/90">{formatGbp(row.delta)}</strong> · {priceChangeDate(row.createdAt)}{row.settlementPaymentReference && <p className="mt-1 break-all font-mono">{row.settlementPaymentReference}</p>}</li>)}
   </ul>
 </details>}
 {invoiceReviews.length > 0 && <details className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] px-3 text-xs">
   <summary className="min-h-11 cursor-pointer py-3.5 font-medium text-amber-100">Supplementary invoice review <span className="ml-1 text-white/60">{invoiceReviews.length}</span></summary>
   <ul className="space-y-2 border-t border-white/10 py-3 text-white/70">
     {invoiceReviews.map(row => <li key={row.id}><strong className="text-white/90">{formatGbp(row.delta)}</strong> · {priceChangeDate(row.createdAt)}<p className="mt-1 leading-relaxed">{row.invoiceReview}</p></li>)}
   </ul>
 </details>}
 {admin&&history.status==="CanLoadMore"&&<button type="button" onClick={()=>history.loadMore(30)} className="mt-3 min-h-11 text-xs text-amber-200 underline underline-offset-4">Load older price changes</button>}
 {admin&&history.status==="LoadingMore"&&<p role="status" className="mt-3 text-xs text-white/60">Loading older price changes…</p>}
 {rows?.[0]?.status==="applied"&&!pending&&(settlementNeedsReview?
 !admin&&<p role="status" className="mt-3 rounded-xl border border-amber-200/15 bg-amber-200/[.06] px-3 py-2 text-xs leading-relaxed text-amber-100">The team needs to check this payment and confirm the rental total. Please don’t pay again.</p>:
 <div className="mt-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[.06] px-3 py-2 text-xs leading-relaxed text-emerald-200">
  <p>Price adjustment applied · rental total at that time {formatGbp(rows[0].newTotal)}</p>
  {!admin&&token!=="preview"&&rows[0].invoiceReady&&<AuthenticatedBookingDownload bookingId={bookingId} token={token}
   kind="price-adjustment" adjustmentId={rows[0].id} label="Download supplementary invoice" ariaLabel="Download supplementary invoice PDF"
   className="mt-2 min-h-11 rounded-lg border border-emerald-200/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100" />}
 </div>)}{notice&&!settlementNeedsReview&&<p role="status" className="mt-3 text-xs text-emerald-200">{notice}</p>}{error&&<p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}
 </aside>;
}

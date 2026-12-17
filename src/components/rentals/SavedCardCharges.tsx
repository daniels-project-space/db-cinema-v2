"use client";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery, useConvex } from "convex/react";
import { loadStripe } from "@stripe/stripe-js";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import styles from "./SavedCardCharges.module.css";
import {allowsExcessInvoice,isSavedCardRental} from '../../../shared/savedCardSecurity';
import {isImmediateClaimSecurityPolicy,isSetupIntentSecurityPolicy} from '../../../shared/rentalSecurity';
const when=(at:number)=>new Date(at).toLocaleString("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
const chargeStatus=(status:string)=>({notice_pending:"Notice not yet sent",notice_sent:"Notice submitted · payment not yet confirmed",collecting:"Payment attempt in progress",processing:"Payment processing",requires_action:"Bank approval needed",uncertain:"Payment status unconfirmed",paid:"Payment confirmed",failed:"Payment failed",voided:"Assessment withdrawn"} as Record<string,string>)[status]??"Status unavailable";
const excessInvoiceStatus=(status:string,admin:boolean)=>({pending:"Preparing",creating:"Creating in Stripe",open:"Open · payment due",uncertain:admin?"Status unconfirmed":"We’re confirming the invoice",paid:"Paid",blocked:admin?"Card failed · invoice not sent":"No payment · contact the team",attention:admin?"Needs Stripe reconciliation":"We’re checking the invoice"} as Record<string,string>)[status]??"Status unavailable";
export function SavedCardCharges({token,bookingId,admin=false}:{token:string;bookingId:string;admin?:boolean}) {
 return <ScopedCharges key={JSON.stringify([token,bookingId,admin])} token={token} bookingId={bookingId} admin={admin}/>;
}
function ScopedCharges({token,bookingId,admin}:{token:string;bookingId:string;admin:boolean}) {
 // This existing authenticated endpoint also lets older deployments render
 // historic rentals without calling a new saved-card-only API.
 const [renterReadAttempt,setRenterReadAttempt]=useState(0);
 const readRetry=renterReadAttempt?{readAttempt:renterReadAttempt}:{};
 const {data:renterBooking,failed:renterBookingReadFailed}=useOptionalConvexQuery(api.bookings.verificationProgress,!admin?{token,bookingId:bookingId as any,...readRetry}:'skip');
 const ownerBooking=useQuery(api.rentalOperations.details,admin?{token,bookingId:bookingId as any}:'skip');
 const booking=admin?ownerBooking:renterBooking;
 const ownerData=useQuery(api.securityChargeState.list,admin&&isSavedCardRental(booking)?{token,bookingId:bookingId as any,admin:true}:'skip');
 const {data:renterData,failed:renterChargesReadFailed}=useOptionalConvexQuery(api.securityChargeState.list,!admin&&isSavedCardRental(booking)?{token,bookingId:bookingId as any,...readRetry}:'skip');
 const data=admin?ownerData:renterData;
 const evidenceOptions=useQuery(api.securityChargeState.evidenceOptions,admin&&booking?{token,bookingId:bookingId as any}:'skip');
 const prepareClaim=useAction(api.securityCharges.prepareClaim),submitClaim=useAction(api.securityCharges.submitClaim),retryCard=useAction(api.checkout.retrySavedCard);
 const request=useRef<string|null>(null);
 const [kind,setKind]=useState<"damage"|"late">("damage"),[claimBasis,setClaimBasis]=useState<"loss"|"severe_cosmetic_damage">("severe_cosmetic_damage"),[itemKey,setItemKey]=useState(""),[evidenceIds,setEvidenceIds]=useState<string[]>([]),[amount,setAmount]=useState(""),[reason,setReason]=useState(""),[ownerClaimToken,setOwnerClaimToken]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[uncertainClaimId,setUncertainClaimId]=useState<string|null>(null);
 useEffect(()=>{
  if(!uncertainClaimId||!error.startsWith("Stripe is still confirming the payment."))return;
  const resolved=data?.rows?.find((row:any)=>String(row.id)===uncertainClaimId&&["paid","failed","requires_action"].includes(row.state));
  if(resolved){setError("");setUncertainClaimId(null);}
 },[data?.rows,error,uncertainClaimId]);
 const adminStatus=(copy:string)=><p className={styles.adminStatus} role="status" aria-live="polite" data-testid="admin-card-claims-status">{copy}</p>;
 if(admin&&booking===undefined)return adminStatus("Loading card claim details…");
 if(admin&&booking===null)return adminStatus("Rental details unavailable.");
 if(admin&&booking&&!isSavedCardRental(booking))return adminStatus("Saved-card claims aren’t available for this rental.");
 if(admin&&data===undefined)return adminStatus("Loading card claim status…");
 if(admin&&data===null)return adminStatus("Card claim status unavailable.");
 const renterReadFailed=renterBookingReadFailed||renterChargesReadFailed;
 const renterRetryLoading=renterReadAttempt>0&&(booking===undefined||isSavedCardRental(booking)&&data===undefined);
 if(!admin&&(renterReadFailed||renterRetryLoading))return <aside data-testid="renter-card-claims-read-error" className="renter-chat-glass mx-3 my-2 min-w-0 rounded-2xl p-3 text-xs text-white/80">
  <p role="status">{renterReadFailed?"Couldn’t load your card and claim summary.":"Checking your card and claim summary…"}</p>
  <button type="button" aria-disabled={!renterReadFailed} onClick={()=>{if(renterReadFailed)setRenterReadAttempt(attempt=>attempt+1);}} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">{renterReadFailed?"Retry card summary":"Checking…"}</button>
 </aside>;
 function clearResolvedClaimMessage(id:string,status:string){
  if(id===uncertainClaimId&&error.startsWith("Stripe is still confirming the payment.")&&["paid","failed","requires_action"].includes(status)){
   setError("");
   setUncertainClaimId(null);
  }
 }
 if(!data)return null;
 const currentData=data;
 const setupIntentPolicy=isSetupIntentSecurityPolicy(data.securityPolicyVersion);
 const immediateClaim=isImmediateClaimSecurityPolicy(data.securityPolicyVersion);
 const excessInvoiceEnabled=admin&&allowsExcessInvoice(booking);
 const assessmentOnly=data.limit===null;
 const remaining=assessmentOnly?undefined:Math.max(0,data.cardStatus==="closed"?0:(data.remaining??(data.limit??0)-data.used-data.reserved-(data.depositRetained??0)));
 const claimAmount=Number(amount)||0;
 const cardAttemptAmount=excessInvoiceEnabled?Math.min(claimAmount,remaining??0):claimAmount;
 const invoiceAmount=excessInvoiceEnabled?Math.max(0,claimAmount-cardAttemptAmount):0;
 const selectedEvidenceBytes=(evidenceOptions??[]).filter((file:any)=>evidenceIds.includes(file.id)).reduce((total:number,file:any)=>total+file.size,0);
 async function submit(e:React.FormEvent){e.preventDefault();if(busy||!confirmed||!ownerClaimToken.trim())return;setBusy(true);setError("");request.current??=crypto.randomUUID();try{
  const claim={token,ownerClaimToken:ownerClaimToken.trim(),confirmed:true,bookingId:bookingId as any,requestId:request.current,kind,...(setupIntentPolicy&&kind==="damage"?{claimBasis}:{}),...(kind==="damage"&&currentData.damageItems?.length?{itemKey:itemKey||currentData.damageItems[0].key}:{}),...(evidenceIds.length?{evidenceIds:evidenceIds as any}:{}),amount:Number(amount),reason};
  if(immediateClaim){const result=await submitClaim(claim);if(result.status==="notice_failed"){setUncertainClaimId(null);setError("The notice could not be sent, so no card attempt was made. Retry this same request after checking the renter email.");return;}const awaitingBank=["processing","uncertain","collecting"].includes(result.status);setUncertainClaimId(awaitingBank?String(result.id):null);setError(result.status==="paid"&&invoiceAmount>0?"Card payment of "+formatGbp(cardAttemptAmount)+" confirmed. The separate "+formatGbp(invoiceAmount)+" invoice is shown below.":result.status==="paid"?"Payment confirmed by Stripe.":result.status==="open"?"No card payment was attempted. The "+formatGbp(invoiceAmount||claimAmount)+" invoice is ready below.":result.status==="requires_action"?"The bank needs the renter to approve this payment. No payment is confirmed yet; the renter has been notified.":result.status==="failed"?"The bank did not complete the payment. No automatic retry was made; any excess invoice was blocked.":awaitingBank?"Stripe is still confirming the payment. Check this payment's status below; do not start a new claim.":"Claim status: "+result.status.replaceAll("_"," ")+".");
  }else{await prepareClaim(claim);setError("Itemised notice queued. No payment has been attempted; the accepted seven-day notice period remains in force.");}
  request.current=null;setAmount("");setReason("");setOwnerClaimToken("");setConfirmed(false);
 }catch(e:any){setError(e?.data?.message??e?.message??"The assessment could not be submitted. Check its history before retrying.");}finally{setBusy(false);}}
 return <section className={styles.panel} data-renter={!admin||undefined} aria-label={admin?"Saved-card damage and late-fee controls":"Your damage and late-fee assessments"}>
  <header><div>{admin&&<p className={styles.eyebrow}>Saved-card security</p>}<h3>{admin?"Damage & late-fee collections":"Card & claim summary"}</h3></div><span>{data.cardStatus==="saved"?"Card saved":data.cardStatus==="closed"?"Permission closed · no amount due":data.cardStatus==="awaiting_payment"?"Awaiting checkout payment":"Card setup needs attention"}</span></header>
  <div className={styles.metrics}>{!assessmentOnly&&<div><small>Agreed limit</small><strong>{formatGbp(data.limit??0)}</strong></div>}<div><small>Net collected</small><strong>{formatGbp(data.paid)}</strong></div>{!assessmentOnly&&<div><small>Remaining limit</small><strong>{formatGbp(remaining!)}</strong></div>}</div>
  <div className={styles.policyNote}>{data.depositPaid>0?<span>Deposit {formatGbp(data.depositPaid)} · kept {formatGbp(data.depositRetained)}{data.depositRefunded>0&&<> · {data.depositRefundConfirmed ? "refund confirmed" : "refund not yet confirmed"} {formatGbp(data.depositRefunded)}</>}</span>:<span>No upfront card hold</span>}{data.reserved>0&&<span>{formatGbp(data.reserved)} in assessment</span>}<details><summary>How saved-card claims work</summary><p>No money is held at checkout. A return claim needs documented evidence, your recorded agreement and an explicit owner decision. Any kept deposit reduces the combined assessed loss; a clean return makes no card attempt.</p></details></div>
  {data.cardStatus==="needs_setup"&&<button className={!admin?styles.primary:undefined} disabled={busy} type="button" onClick={async()=>{setBusy(true);setError("");try{await retryCard({token,bookingId:bookingId as any,admin});}catch(e:any){const detail=typeof e?.message==="string"?e.message:"";setError(!detail||/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(detail)?"Could not confirm the card setup outcome. Check the current card status before retrying.":detail);}finally{setBusy(false);}}}>Retry confirming the checkout card</button>}
  {admin&&data.returnedAt&&data.cardStatus==="saved"&&!data.rows.some((row:any)=>row.returnAssessment)&&<details><summary>Start a damage or late-fee claim</summary><form onSubmit={submit}>
   <p>Recorded damage/loss: {formatGbp(data.damageAssessed)} · assessed late time: {formatGbp(data.lateAssessed)}. Retained deposit reduces the same loss.</p>
   {excessInvoiceEnabled?<p>The card attempt is capped at the remaining {formatGbp(remaining??0)} allowance. Any supported excess is a separate invoice due within seven days.</p>:<p>Only the remaining saved-card allowance can be collected. A larger supported amount needs separate renter consent.</p>}
   {data.damageAssessed===0&&<p>For an inspected issue with a repair quote pending, enter the evidenced amount. The amount must fit the recorded inspection.</p>}
   <label>Assessment type<select disabled={busy} value={kind} onChange={e=>{setKind(e.target.value as "damage"|"late");request.current=null;setConfirmed(false);}}><option value="damage">Damage or loss</option><option value="late">Late-return fees</option></select></label>
   {setupIntentPolicy&&kind==="damage"&&<label>Recorded claim basis<select disabled={busy} value={claimBasis} onChange={e=>{setClaimBasis(e.target.value as "loss"|"severe_cosmetic_damage");request.current=null;setConfirmed(false);}}><option value="loss">Item lost or not returned</option><option value="severe_cosmetic_damage">Severe, permanent cosmetic damage</option></select></label>}
   {kind==="damage"&&<label>Affected item<select disabled={busy||!data.damageItems?.length} value={itemKey||data.damageItems?.[0]?.key||""} onChange={e=>{setItemKey(e.target.value);request.current=null;setConfirmed(false);}} required><option value="" disabled>Select inspected item</option>{(data.damageItems??[]).map((item:any)=><option key={item.key} value={item.key}>{item.title}</option>)}</select></label>}
   <label>Total itemised claim (£)<input disabled={busy} type="number" min="0.01" {...(excessInvoiceEnabled?{}:{max:remaining})} step="0.01" required value={amount} onChange={e=>{setAmount(e.target.value);request.current=null;setConfirmed(false);}}/></label>
   <label>Itemised evidence and calculation<textarea disabled={busy} required minLength={10} maxLength={4000} value={reason} onChange={e=>{setReason(e.target.value);request.current=null;setConfirmed(false);}} placeholder="Identify the item, condition evidence, repair/valuation or late-rate calculation, and deductions for avoided costs or other recoveries."/></label>
   {data.requireClaimEvidence&&<fieldset className={styles.check}><legend>Evidence to attach to the invoice</legend><p>Upload the supporting files in this rental chat, then select them for the itemised notice.</p>{(evidenceOptions??[]).length?(evidenceOptions??[]).map((file:any)=><label key={file.id}><input type="checkbox" checked={evidenceIds.includes(file.id)} disabled={busy} onChange={e=>{setEvidenceIds(current=>e.target.checked?[...current,file.id]:current.filter(id=>id!==file.id));request.current=null;setConfirmed(false);}}/><span>{file.name} · {file.uploadedBy} · {(file.size/1024/1024).toFixed(1)} MB</span></label>):<p>No supporting files are attached to this rental conversation yet.</p>}</fieldset>}
   <label>Owner claim code<input type="password" autoComplete="off" required value={ownerClaimToken} onChange={e=>{setOwnerClaimToken(e.target.value);setConfirmed(false);}} disabled={busy} placeholder="Required to keep or charge money" /></label>
   <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/><span>{excessInvoiceEnabled?"I confirm this itemised claim and its evidence. One card attempt is capped at the remaining allowance; any supported excess is invoiced separately for payment within seven days.":immediateClaim?"I confirm this itemised claim and its supporting evidence. DB sends the invoice and selected files before one saved-card attempt.":setupIntentPolicy&&kind==="damage"?"I confirm this is a recorded loss or severe, permanent cosmetic damage beyond fair wear, supported by inspection evidence and a fair calculation. This sends a notice; it does not take payment.":"I checked the evidence and fair calculation. This sends a notice; it does not take payment."}</span></label>
   {selectedEvidenceBytes>12*1024*1024&&<p role="alert">Selected evidence must total 12 MB or less.</p>}
   <button type="submit" disabled={busy||!ownerClaimToken.trim()||!confirmed||!excessInvoiceEnabled&&remaining!==undefined&&remaining<=0||data.requireClaimEvidence&&!evidenceIds.length||kind==="damage"&&!data.damageItems?.length||selectedEvidenceBytes>12*1024*1024}>{busy?immediateClaim?"Sending claim…":"Preparing notice…":excessInvoiceEnabled?`Send claim · card up to ${formatGbp(cardAttemptAmount)}${invoiceAmount>0?` · invoice ${formatGbp(invoiceAmount)}`:""}`:immediateClaim?`Send invoice & attempt ${formatGbp(claimAmount)} now`:"Send itemised notice · no payment"}</button>
  </form></details>}
  <div className={styles.history}>{data.rows.map(row=><ChargeRow key={row.id} row={row} token={token} bookingId={bookingId} admin={admin} immediateClaim={immediateClaim} onBankOutcome={clearResolvedClaimMessage}/>)}</div>
  {!data.rows.length&&<p className={styles.empty}>No damage or late-fee payment has been requested.</p>}
  {error&&<p role="alert" className={styles.error}>{error}</p>}
 </section>;
}
function ChargeRow({row,token,bookingId,admin,immediateClaim,onBankOutcome}:{row:any;token:string;bookingId:string;admin:boolean;immediateClaim:boolean;onBankOutcome:(id:string,status:string)=>void}) {
 const convex=useConvex(),collect=useAction(api.securityCharges.collect),refresh=useAction(api.securityCharges.refresh),reference=useAction(api.securityCharges.reconcileReference),refund=useAction(api.securityCharges.refundPayment),resend=useAction(api.securityCharges.resendNotice),resendReceipt=useAction(api.securityCharges.resendReceipt),dispute=useMutation(api.securityChargeState.dispute),withdraw=useMutation(api.securityChargeState.closePrepared),propose=useMutation(api.securityChargeState.proposeResolution),accept=useMutation(api.securityChargeState.acceptResolution);
 const [now,setNow]=useState(Date.now),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[note,setNote]=useState(""),[reviewed,setReviewed]=useState(false),[bankRef,setBankRef]=useState('');
 useEffect(()=>{if(!['notice_sent','uncertain'].includes(row.state)||!row.collectAfter)return;const t=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(t);},[row.state,row.collectAfter]);
 async function run(fn:()=>Promise<unknown>){if(busy)return;setBusy(true);setMessage("");try{await fn();}catch(e:any){setMessage(e?.data?.message??e?.message??"The payment status needs review.");}finally{setBusy(false);}}
 async function bank(){const result=await refresh({token,id:row.id});if(result.status!=="requires_action"||!result.clientSecret){setMessage(result.status==="paid"?"Payment confirmed.":"Payment status: "+result.status);return;}const key=process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;if(!key)throw Error("Bank approval is temporarily unavailable.");const stripe=await loadStripe(key);if(!stripe)throw Error("Bank approval could not open.");const result2=await stripe.confirmCardPayment(result.clientSecret);if(result2.error)throw Error(result2.error.message);const current=await refresh({token,id:row.id});setMessage(current.status==="paid"?"Payment confirmed.":"Payment status: "+current.status);}
 async function evidence(){const proof=await convex.query(api.securityChargeState.evidence,{token,id:row.id});const url=URL.createObjectURL(new Blob([JSON.stringify(proof,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="DB-Cinema-assessment-"+String(row.id).slice(-8)+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 async function statement(){const params=new URLSearchParams({phase:'assessment',assessment:String(row.id)});const response=await fetch(`/api/invoice/${encodeURIComponent(bookingId)}?${params}`,{headers:{authorization:`Bearer ${token}`},cache:'no-store'});if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/pdf')throw Error('The assessment statement could not be opened.');const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=`DB-Cinema-assessment-${String(row.id).slice(-8)}.pdf`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const refundReason=row.refundStatus!=='failed'&&row.refundReason?row.refundReason:note;
 const unresolved=!!row.disputeReason&&!row.disputeResolvedAt,combined=!!row.returnAssessment;
 return <article className={styles.charge} data-payment-state={row.state}>
  <div className={styles.row}><strong>{combined?"Return assessment":row.kind==="late"?"Late-return fees":"Damage / loss"}{row.claimBasis==="loss"?" · lost item":row.claimBasis==="severe_cosmetic_damage"?" · severe cosmetic damage":""} · {formatGbp(row.amount)}</strong><span>{unresolved?"Disputed · collection paused":chargeStatus(row.state)}</span></div>
  {combined&&<div className={styles.breakdown}><span>Damage {formatGbp(row.returnAssessment.damageAmountPence/100)}</span>{row.returnAssessment.damageOffsetPence>0&&<span>Deposit −{formatGbp(row.returnAssessment.damageOffsetPence/100)}</span>}<span>Late fee {formatGbp(row.returnAssessment.lateAmountPence/100)}</span></div>}
  {admin&&row.cardAmount!==undefined&&row.cardAmount!==row.amount&&<div className={styles.breakdown}><span>Saved-card attempt · up to {formatGbp(row.cardAmount)}</span><span>Separate invoice · {formatGbp(row.excessInvoiceAmount??0)}</span></div>}
  {row.excessInvoiceAmount>0&&<div className={styles.invoiceSummary} data-invoice-state={row.excessInvoiceStatus??""} role="status" aria-label="Separate claim invoice status">
   <div><strong>Separate claim invoice</strong><span>{excessInvoiceStatus(row.excessInvoiceStatus??"",admin)}</span></div>
   <p>{formatGbp(row.excessInvoiceAmount)}{row.excessInvoiceDueAt?` · due ${when(row.excessInvoiceDueAt)}`:""}{row.excessInvoicePaidAt?` · paid ${when(row.excessInvoicePaidAt)}`:""}</p>
   {row.excessInvoiceUrl&&<a href={row.excessInvoiceUrl} target="_blank" rel="noopener noreferrer">Open secure Stripe invoice</a>}
   {row.excessInvoiceStatus==="blocked"&&<p role="alert">{admin?"The saved-card attempt failed. No excess invoice was sent; follow up with the renter.":"The card payment did not go through and no separate invoice was created. Contact us in your rental chat."}</p>}
   {row.excessInvoiceStatus==="attention"&&admin&&<p role="alert">Invoice reconciliation is required before any retry. Check Stripe to avoid a duplicate.</p>}
   {row.excessInvoiceStatus==="uncertain"&&admin&&<p role="alert">Stripe’s invoice result is not confirmed. Reconcile the existing invoice before retrying.</p>}
   {admin&&row.excessInvoiceError&&<small>{row.excessInvoiceError}</small>}
  </div>}
  <details className={styles.assessmentDetails}><summary>Assessment details</summary><p>{row.reason}</p>{row.noticeAt&&<small>Notice accepted {when(row.noticeAt)} · delivery not confirmed{immediateClaim?" · one attempt under the accepted terms":` · collection no earlier than ${when(row.collectAfter)}`}</small>}</details>
  {row.state==="paid"&&row.paid!==row.amount&&<p>Collected from your card: {formatGbp(row.paid)}.</p>}
  {row.state==="paid"&&<button disabled={busy} onClick={()=>run(statement)}>Download assessment statement</button>}
  {row.refunded>0?<p>Refund {row.refundStatus==="succeeded"?"confirmed":"status"} · {formatGbp(row.refunded)} to your original card · claim limit unchanged.</p>:row.refundStatus&&<p>Refund status: {row.refundStatus.replaceAll('_',' ')}.</p>}
  {admin&&row.refunded>0&&row.refundEmailStatus&&<small>Refund email · {row.refundEmailStatus}{row.refundEmailAt?` · accepted ${when(row.refundEmailAt)}`:""}{row.refundEmailError?` · ${row.refundEmailError}`:""}</small>}
  {row.error&&<p className={styles.error}>{row.error}</p>}
  {admin&&<div className={styles.actions}>
   {row.state==='paid'&&(row.receiptNoticeAt?<small>Receipt accepted by mail service; delivery is not confirmed.</small>:<button disabled={busy} onClick={()=>run(async()=>{await resendReceipt({token,id:row.id});setMessage('Receipt send requested. Check its status before retrying; delivery is not guaranteed.');})}>Retry receipt email</button>)}
   {row.state==="notice_pending"&&<button disabled={busy} onClick={()=>run(async()=>{await resend({token,id:row.id});setMessage('Assessment email retry requested. Check its status; this button does not attempt a card payment.');})}>Retry assessment email</button>}
{["notice_sent","uncertain"].includes(row.state)&&<><button className={styles.primary} disabled={busy||(!immediateClaim&&!reviewed)||unresolved||!row.collectAfter||row.collectAfter>now} onClick={()=>run(async()=>{const r=await collect({token,id:row.id});setMessage("Bank status: "+r.status);onBankOutcome(String(row.id),r.status);})}>{row.state==="uncertain"?`Check or retry the same ${formatGbp(row.amount)} payment`:`Attempt to charge ${formatGbp(row.amount)} to the saved card`}</button>{row.state==="uncertain"&&<p>This may retry the original card payment if Stripe cannot find it. To check without attempting payment, use “Check payment status”.</p>}</>}
{!immediateClaim&&["notice_sent","uncertain"].includes(row.state)&&<label className={styles.check}><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)} disabled={busy}/><span>I reviewed this exact amount and evidence.</span></label>}
   {["processing","requires_action","uncertain","collecting"].includes(row.state)&&<button disabled={busy} onClick={()=>run(async()=>{const r=await refresh({token,id:row.id,admin:true});setMessage("Bank status: "+r.status);onBankOutcome(String(row.id),r.status);})}>Check payment status</button>}
   <button disabled={busy} onClick={()=>run(evidence)}>Download claim evidence and consent</button>
  </div>}
  {admin&&row.state==='paid'&&row.refunded<row.paid&&<details><summary>Refund this card payment</summary><p>Return {formatGbp(row.paid-row.refunded)} of this damage or late-fee payment to the original card. This does not add account credit.</p><label>Refund reason<textarea disabled={busy||!!row.refundReason&&row.refundStatus!=='failed'} minLength={5} maxLength={4000} value={refundReason} onChange={e=>setNote(e.target.value)}/></label><button disabled={busy||refundReason.trim().length<5} onClick={()=>run(async()=>{const result=await refund({token,id:row.id,reason:refundReason});setMessage('Refund status: '+result.status);})}>{busy?'Checking…':row.refundStatus?'Check or retry this refund':'Refund remaining card payment'}</button>{row.refundApprovalUrl&&<a href={row.refundApprovalUrl} target="_blank" rel="noopener noreferrer">Review Stripe approval request</a>}</details>}
  {!admin&&row.state==="requires_action"&&!unresolved&&<button className={styles.primary} disabled={busy} onClick={()=>run(bank)}>Review and approve {formatGbp(row.amount)} with your bank</button>}
  {admin&&row.state==='uncertain'&&<details><summary>Find the existing Stripe payment</summary><p>Use this when automatic history lookup cannot find the original attempt. This reads an existing payment and never creates a new charge.</p><label>Stripe payment reference<input value={bankRef} onChange={e=>setBankRef(e.target.value)} disabled={busy} placeholder="pi_…"/></label><button disabled={busy||!bankRef.startsWith('pi_')} onClick={()=>run(async()=>{const result=await reference({token,id:row.id,paymentIntentId:bankRef.trim()});setMessage('Bank status: '+result.status);onBankOutcome(String(row.id),result.status);})}>Check this Stripe payment</button></details>}
  {(admin&&(["notice_pending","notice_sent"].includes(row.state)||unresolved)||!admin&&row.state!=="voided")&&<details><summary>{admin?"Review or withdraw this claim":"Question this charge"}</summary><p>{admin?"Withdrawal is only available before a card payment has been attempted. If the account is available, your reason appears in the rental chat.":"Tell us what you disagree with. Further collection is paused while we review it, but a payment already in progress may still complete."}</p><label>{admin?"Reason for withdrawal or proposed resolution":"What would you like us to review?"}<textarea maxLength={4000} minLength={5} value={note} onChange={e=>setNote(e.target.value)} disabled={busy}/></label>
   {admin?<div className={styles.actions}>{["notice_pending","notice_sent"].includes(row.state)&&<button disabled={busy||note.trim().length<5} onClick={()=>run(()=>withdraw({token,id:row.id,reason:note}))}>Withdraw claim without charging</button>}{unresolved&&<button disabled={busy||note.trim().length<10} onClick={()=>run(()=>propose({token,id:row.id,explanation:note}))}>Send proposed resolution to renter</button>}</div>:<button disabled={busy||note.trim().length<5||unresolved} onClick={()=>run(()=>dispute({token,id:row.id,reason:note}))}>Send concern for review</button>}
  </details>}
  {unresolved&&<p className={styles.error}>Concern: {row.disputeReason}</p>}
  {row.disputeResolution&&<div className={styles.resolution}><strong>Proposed resolution</strong><p>{row.disputeResolution}</p>{!admin&&!row.disputeResolvedAt&&<button disabled={busy} onClick={()=>run(()=>accept({token,id:row.id,expectedResolution:row.disputeResolution}))}>I have reviewed and accept this resolution</button>}</div>}
  {message&&<p role="status" className={styles.error}>{message}</p>}
 </article>;
}

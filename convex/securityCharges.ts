"use node";
import { savedCardAttemptIdempotencyKey, bookingLegalVersion, V39_SAVED_CARD_LEGAL_VERSION } from '../shared/savedCardAttempts';
import Stripe from 'stripe';
import { createHash } from 'node:crypto';
import { action, internalAction } from './_generated/server';
import { api, internal } from './_generated/api';
import { v } from 'convex/values';
import { sendRentalContextEmail } from './lib/rentalContextEmail';
import { SECURITY_COLLECTION_DAYS, SECURITY_COLLECTION_NOTICE_HOURS, isSavedCardRental } from '../shared/savedCardSecurity';
import { recoverApprovedRefund, RefundReviewRequired, type RefundReceipt } from './lib/approvedRefund';
import { returnedRefundBalance } from './lib/failedRefundBalance';
import { isImmediateClaimSecurityPolicy } from '../shared/rentalSecurity';
import { assertOwnerReturnClaimToken } from './lib/ownerReturnClaim';
const client=()=>{if(!process.env.STRIPE_SECRET_KEY)throw Error('Card payments are not configured.');return new Stripe(process.env.STRIPE_SECRET_KEY);};
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const money=(p:number)=>`£${(p/100).toFixed(2)}`;
const date=(at:number)=>new Date(at).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
const idArgs={id:v.id('rental_security_charges')};
async function matchingContext(ctx:any,id:any){const data:any=await ctx.runQuery(internal.securityChargeState.context,{id});if(!data?.charge||!data.booking||data.booking.accountId!==data.charge.accountId)throw Error('The rental charge/account binding is unavailable.');return data;}
function assertPayment(intent:Stripe.PaymentIntent,r:any){
 const customer=typeof intent.customer==='string'?intent.customer:intent.customer?.id;
 const method=(typeof intent.payment_method==='string'?intent.payment_method:intent.payment_method?.id)??intent.last_payment_error?.payment_method?.id;
 if(!r.attemptedAt||intent.metadata.securityChargeId!==String(r._id)||intent.metadata.bookingId!==String(r.bookingId)||intent.metadata.purpose!=='rental_saved_card_charge'||intent.amount!==(r.cardAmountPence??r.amountPence)||intent.currency!=='gbp'||customer!==r.customerId||method!==r.paymentMethodId)throw Error('The bank payment does not match this exact rental assessment.');
}
async function observe(ctx:any,id:any,intent:Stripe.PaymentIntent):Promise<{status:string;clientSecret?:string}> {
 const {charge:r,booking:b,collectionPaused}=await matchingContext(ctx,id);assertPayment(intent,r);
 let state:'paid'|'processing'|'requires_action'|'failed'|'uncertain'='uncertain';
 if(intent.status==='succeeded')state='paid';
 else if(intent.status==='processing')state='processing';
 else if(intent.status==='requires_action'){
  if(collectionPaused||Date.now()>b.actualReturnedAt+SECURITY_COLLECTION_DAYS*86400000){intent=await client().paymentIntents.cancel(intent.id,{}, {idempotencyKey:`dbc-security-expire-${r._id}`});state=intent.status==='canceled'?'failed':'uncertain';}
  else state='requires_action';
 }else if(intent.status==='canceled')state='failed';
 else if(['requires_payment_method','requires_confirmation'].includes(intent.status)){
  // Only a bank-confirmed cancelled intent frees a reservation for a new attempt.
  const canceled=await client().paymentIntents.cancel(intent.id,{}, {idempotencyKey:`dbc-security-close-${r._id}`});state=canceled.status==='canceled'?'failed':'uncertain';
 }
 await ctx.runMutation(internal.securityChargeState.record,{id,intentId:intent.id,state,paidPence:state==='paid'?intent.amount_received:0,...(state==='failed'?{error:'The bank did not complete this charge; no automatic replacement charge is made.'}:{})});
 if(state==='paid'&&(r.excessInvoicePence??0)>0)await ctx.runAction(internal.securityCharges.createExcessInvoice,{id});
 return {status:state,...(state==='requires_action'&&!collectionPaused?{clientSecret:intent.client_secret??undefined}:{})};
}
async function findAttempt(sb:Stripe,r:any){
 // Recovery reads actual customer payments; never creates a new financial request.
 let after:string|undefined;
 for(let page=0;page<5;page++){
  const result=await sb.paymentIntents.list({customer:r.customerId,limit:100,...(after?{starting_after:after}:{})});
  const previous=new Set(r.previousAttemptIntentIds??[]);const matches=result.data.filter(pi=>pi.metadata.securityChargeId===String(r._id)&&!previous.has(pi.id));if(matches.length>1)throw Error('Multiple bank references require manual reconciliation.');if(matches[0])return matches[0];
  if(!result.has_more)return null;after=result.data[result.data.length-1]?.id;
 }
 throw Error('Bank history exceeds the safe reconciliation bound.');
}
export const sendNotice=internalAction({args:idArgs,handler:async(ctx,{id}):Promise<boolean>=>{
 if(!await ctx.runMutation(internal.securityChargeState.claimNotice,{id}))return false;
 const {charge:r,account,booking}=await matchingContext(ctx,id);
 if(!account?.email){await ctx.runMutation(internal.securityChargeState.noticeResult,{id,sent:false});return false;}
 const basis=r.claimBasis==='loss'?' · lost or unreturned item':r.claimBasis==='severe_cosmetic_damage'?' · severe, permanent cosmetic damage':'';
 const immediate=isImmediateClaimSecurityPolicy(booking.securityPolicyVersion);
 const evidenceInvoice=isSavedCardRental(booking);
 const nextStep=immediate
  ?(r.cardAmountPence??r.amountPence)===0&&(r.excessInvoicePence??0)>0
   ?`No payment has been taken and no saved-card attempt will be made because no allowance remains. The documented balance will be sent as a separate itemised invoice due within seven days. You may query or dispute this assessment at any time; statutory and bank dispute rights remain unchanged.`
   :`No payment has been taken yet. DB may make ${bookingLegalVersion(booking)===V39_SAVED_CARD_LEGAL_VERSION?'up to three off-session attempts, with no required spacing between attempts,':'one off-session attempt'} for up to ${money(r.cardAmountPence??r.amountPence)} under the terms accepted for this rental${(r.excessInvoicePence??0)>0?`; any supported excess of ${money(r.excessInvoicePence)} will be invoiced separately and due within seven days`:''}${evidenceInvoice?' after sending the attached itemised claim invoice and supporting evidence':''}. Your bank may decline it or require authentication. You may query or dispute this assessment at any time; statutory and bank dispute rights remain unchanged.`
  :`No payment has been taken for this assessment. The attached itemised invoice and supporting evidence are provided now. You have at least seven days to query or dispute this assessment. No collection attempt may be made before ${date(Date.now()+SECURITY_COLLECTION_NOTICE_HOURS*3600000)} London time. Reply or raise a concern in your rental account if the evidence or amount is wrong; an unresolved dispute pauses collection. Your bank dispute and statutory rights remain unchanged.`;
 let attachments:{filename:string;content:string}[]=[];
 try{
  if(evidenceInvoice){
   const app=process.env.APP_URL??'https://dbcinemarentals.com',secret=process.env.INVOICE_SECRET;
   if(!secret)throw Error('The itemised claim invoice service is not configured.');
   const invoiceUrl=new URL(`/api/invoice/${encodeURIComponent(String(r.bookingId))}`,app);invoiceUrl.searchParams.set('phase','assessment');invoiceUrl.searchParams.set('assessment',String(r._id));
   const response=await fetch(invoiceUrl,{headers:{'x-invoice-key':secret},signal:AbortSignal.timeout(20000)});
   if(!response.ok||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/pdf')throw Error('The itemised claim invoice could not be generated.');
   const pdf=Buffer.from(await response.arrayBuffer());if(pdf.length<5||pdf.length>10_000_000||pdf.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('The itemised claim invoice is invalid.');
   attachments.push({filename:`DbCinema-claim-invoice-${String(r._id).slice(-8)}.pdf`,content:pdf.toString('base64')});
   const evidence:any[]=await ctx.runQuery(internal.securityChargeState.noticeEvidence,{id});
   if(!evidence.length)throw Error('Supporting evidence is required before a claim can be sent.');
   let totalBytes=pdf.length;
   for(const file of evidence){
    if(!['image/jpeg','image/png','image/webp','text/plain'].includes(file.contentType)||!Number.isSafeInteger(file.size)||file.size<=0||file.size>10*1024*1024||totalBytes+file.size>20*1024*1024)throw Error('The supporting evidence exceeds the safe email size limit.');
    const fileResponse=await fetch(file.url,{signal:AbortSignal.timeout(20000)});
    if(!fileResponse.ok)throw Error('A selected supporting evidence file could not be retrieved.');
    const bytes=Buffer.from(await fileResponse.arrayBuffer());
    if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('A selected evidence file failed its saved integrity check.');
    totalBytes+=bytes.length;
    const safeName=String(file.name).replace(/[^a-z0-9._-]/gi,'_').slice(0,120)||'evidence';
    attachments.push({filename:`Evidence-${safeName}`,content:bytes.toString('base64')});
   }
  }
  const subjectType=r.returnAssessment?'return':r.kind==='late'?'late-return':'damage/loss';
  const itemisation=r.returnAssessment?`<p>Damage/loss: ${money(r.returnAssessment.damageAmountPence)}${r.returnAssessment.damageReason?` — ${esc(r.returnAssessment.damageReason)}`:''}</p>${r.returnAssessment.damageOffsetPence?`<p>Security already retained: −${money(r.returnAssessment.damageOffsetPence)}</p>`:''}<p>Late fee: ${money(r.returnAssessment.lateAmountPence)}${r.returnAssessment.lateReason?` — ${esc(r.returnAssessment.lateReason)}`:''}</p>`:`<p>${r.kind==='late'?'Late-return fees':'Damage/loss'}${esc(basis)}: <strong>${money(r.amountPence)}</strong>.</p><p>${esc(r.reason).replace(/\n/g,'<br>')}</p>`;
  const email={deliveryKey:`security-claim-notice-${String(r._id)}`,to:account.email,subject:`DB Cinema Rentals: ${money(r.amountPence)} ${subjectType} assessment`,html:`<h2>Itemised rental assessment</h2><p>Reference ${esc(String(r._id).slice(-8))}.</p>${itemisation}<p><strong>Total: ${money(r.amountPence)}</strong></p><p>${nextStep}</p>${evidenceInvoice?`<p>The attached PDF is the itemised claim invoice. Selected supporting evidence is attached separately.</p>`:''}<p><a href="${esc((process.env.APP_URL??'https://dbcinemarentals.com')+'/account?rental='+encodeURIComponent(String(r.bookingId))+'#chat')}">View your rental and assessment</a></p>`,...(attachments.length?{attachments}:{})};
  const sent=(await sendRentalContextEmail(ctx,r.bookingId,`rental-security:charge-${String(r._id)}`,email)).sent;
  await ctx.runMutation(internal.securityChargeState.noticeResult,{id,sent,recipient:email.to,subject:email.subject,html:email.html});
  return sent;
 }catch(error){
  console.error('Saved-card assessment notice failed before collection',String(error));
  await ctx.runMutation(internal.securityChargeState.noticeResult,{id,sent:false});
  return false;
 }
}});
const EXCESS_INVOICE_DAYS_UNTIL_DUE=7;
function excessInvoiceComponents(r:any){
 if(r.returnAssessment){return [
  ...(r.excessInvoiceDamagePence? [{key:'damage',amountPence:r.excessInvoiceDamagePence,label:'Documented damage or loss',reason:r.returnAssessment.damageReason}]:[]),
  ...(r.excessInvoiceLatePence? [{key:'late',amountPence:r.excessInvoiceLatePence,label:'Documented late-return fee',reason:r.returnAssessment.lateReason}]:[]),
 ];}
 return [{key:r.kind==='late'?'late':'damage',amountPence:r.excessInvoicePence,label:r.kind==='late'?'Documented late-return fee':'Documented damage or loss',reason:r.reason}];
}
function assertExcessInvoice(invoice:Stripe.Invoice,r:any){
 const customer=typeof invoice.customer==='string'?invoice.customer:invoice.customer?.id;
 const metadata=invoice.metadata??{};
 if(metadata.securityChargeId!==String(r._id)||metadata.bookingId!==String(r.bookingId)||metadata.purpose!=='rental_saved_card_excess_invoice'||customer!==r.customerId||invoice.currency!=='gbp'||invoice.collection_method!=='send_invoice'||invoice.auto_advance!==false)throw Error('Stripe returned an invoice that does not match this rental claim.');
}
async function settlePaidExcessInvoice(ctx:any, invoiceClient:Stripe, invoice:Stripe.Invoice, r:any) {
  if ((invoice as Stripe.Invoice & { paid_out_of_band?: boolean }).paid_out_of_band === true ||
      invoice.amount_paid !== r.excessInvoicePence || invoice.amount_remaining !== 0) {
   return false;
  }
  const payments = await invoiceClient.invoicePayments.list({ invoice: invoice.id, status: 'paid', limit: 100 });
  const uniquePayments = [...new Map(payments.data.map(payment => [payment.id, payment])).values()];
  const paidPence = uniquePayments.reduce((total, payment) => {
   const invoiceId = typeof payment.invoice === 'string' ? payment.invoice : payment.invoice?.id;
   const providerPayment = payment.payment.type === 'payment_intent' ? payment.payment.payment_intent : payment.payment.type === 'charge' ? payment.payment.charge : null;
   return invoiceId === invoice.id && payment.status === 'paid' && payment.currency === 'gbp' && providerPayment &&
     payment.amount_paid !== null && Number.isSafeInteger(payment.amount_paid) && payment.amount_paid > 0
     ? total + payment.amount_paid : total;
  }, 0);
  if (payments.has_more || uniquePayments.length !== payments.data.length || paidPence !== r.excessInvoicePence) {
   return false;
  }
  const paymentEvidence=uniquePayments.map(payment=>{
   const intent=payment.payment.type==='payment_intent'?payment.payment.payment_intent:undefined;
   const paymentIntentId=typeof intent==='string'?intent:intent?.id;
   const paidAt=payment.status_transitions?.paid_at;
   return paymentIntentId&&/^pi_[A-Za-z0-9_]+$/.test(paymentIntentId)&&typeof paidAt==='number'&&Number.isSafeInteger(paidAt)&&paidAt>0
    ?{paymentId:payment.id,paymentIntentId,amountPence:payment.amount_paid!,paidAt:paidAt*1000,livemode:payment.livemode}:null;
  });
  const evidence=paymentEvidence.every(p=>p!==null)&&new Set(paymentEvidence.map(p=>p!.paymentIntentId)).size===paymentEvidence.length
    ?paymentEvidence as NonNullable<(typeof paymentEvidence)[number]>[]:undefined;
  await ctx.runMutation(internal.securityChargeState.markExcessInvoicePaid,{id:r._id,invoiceId:invoice.id,paidAt:invoice.status_transitions?.paid_at?invoice.status_transitions.paid_at*1000:Date.now(),...(evidence?{payments:evidence}:{})});
  await sendExcessInvoiceReceipt(ctx,r._id);
  return true;
}
async function sendExcessInvoiceReceipt(ctx:any,id:any) {
 const {charge:r,account,booking}=await matchingContext(ctx,id);
 if(r.excessInvoiceStatus!=='paid'||typeof r.excessInvoiceNextAt!=='number'||r.excessInvoiceNextAt>Date.now())return;
 let status:"sent"|"retry"|"review"="retry";
 try{
  if(account?.email){
   const app=process.env.APP_URL??'https://dbcinemarentals.com';
   const url=`${app}/account?rental=${encodeURIComponent(String(booking._id))}#chat`;
   const result=await sendRentalContextEmail(ctx,booking._id,`rental-security:excess-invoice-receipt-${String(r._id)}`,{
    to:account.email,subject:'DB Cinema Rentals: invoice payment received',
    html:`<p>Stripe confirmed payment of ${money(r.excessInvoicePence)} for your documented rental claim ${esc(String(r._id).slice(-8))}.</p><p><a href="${esc(url)}">Open your rental conversation</a></p>`,
   },r.accountId);
   status=result.sent?"sent":result.state==="uncertain"?"review":"retry";
  }
 }finally{
  await ctx.runMutation(internal.securityChargeState.finishExcessInvoiceReceipt,{id,status});
 }
}
async function sendExcessInvoiceEmail(ctx:any,id:any){
 const row=await ctx.runMutation(internal.securityChargeState.claimExcessInvoiceEmail,{id});if(!row)return false;
 try{
  const {charge:r,account}=await matchingContext(ctx,id);
  if(r.excessInvoiceStatus==='paid')return false;
  if(!account?.email)throw Error('The renter email is unavailable.');
  const app=process.env.APP_URL??'https://dbcinemarentals.com',claimUrl=`${app}/account?rental=${encodeURIComponent(String(r.bookingId))}#chat`;
  const invoiceRows=excessInvoiceComponents(r).map((part:any)=>`<li><strong>${esc(part.label)} — ${money(part.amountPence)}</strong>${part.reason?`<br>${esc(String(part.reason).slice(0,1200))}`:''}</li>`).join('');
  const due=r.excessInvoiceDueAt?date(r.excessInvoiceDueAt):'within seven days of issue';
  const email={deliveryKey:`security-claim-excess-invoice-${String(r._id)}`,to:account.email,subject:`DB Cinema Rentals: itemised claim invoice ${money(r.excessInvoicePence??0)}`,html:`<h2>Separate rental claim invoice</h2><p>Rental reference ${esc(String(r.bookingId).slice(-8))}; claim ${esc(String(r._id).slice(-8))}.</p><ul>${invoiceRows}</ul>${(r.cardAmountPence??r.amountPence)>0?`<p>Saved-card payment confirmed: ${money(r.paidPence??0)}. This invoice covers only the documented amount above the remaining card allowance.</p>`:`<p>No saved-card payment was attempted because no allowance remained. This invoice covers the documented amount.</p>`}<p><strong>Invoice total: ${money(r.excessInvoicePence??0)}</strong><br>Due: ${esc(due)}</p><p><a href="${esc(r.excessInvoiceHostedUrl)}">Review and pay the secure Stripe invoice</a></p><p>This is separate from the original rental charge. Review the evidence and contact us through your rental chat if you believe any detail is wrong.</p><p><a href="${esc(claimUrl)}">Open your rental conversation</a></p>`};
  const sent=(await sendRentalContextEmail(ctx,r.bookingId,`rental-security:excess-invoice-${String(r._id)}`,email)).sent;
  await ctx.runMutation(internal.securityChargeState.finishExcessInvoiceEmail,{id,sent,...(!sent?{error:'The invoice email was not accepted by the mail service.'}:{})});return sent;
 }catch(error:any){await ctx.runMutation(internal.securityChargeState.finishExcessInvoiceEmail,{id,sent:false,error:String(error?.message??error)});return false;}
}
export const createExcessInvoice=internalAction({args:idArgs,handler:async(ctx,{id}):Promise<{status:string}>=>{
 let latest=await matchingContext(ctx,id),r=latest.charge;
 if(!(r.excessInvoicePence??0))return {status:'not_required'};
 if(r.excessInvoiceStatus==='paid'){
  await sendExcessInvoiceReceipt(ctx,id);
  return {status:'paid'};
 }
 if(r.excessInvoiceStatus==='blocked'||r.excessInvoiceStatus==='attention')return {status:r.excessInvoiceStatus};
 const invoiceClient=client();
 try{
  let ownsDraftLease=false;
  if(!r.excessInvoiceId){
   const claimed:any=await ctx.runMutation(internal.securityChargeState.claimExcessInvoice,{id});
   if(!claimed){latest=await matchingContext(ctx,id);r=latest.charge;if(r.excessInvoiceStatus!=='open'||!r.excessInvoiceId)return {status:r.excessInvoiceStatus??r.state};}
   else{
    r=claimed.charge;
    ownsDraftLease=true;
   }
  }
  let invoice:Stripe.Invoice;
  if(r.excessInvoiceId){invoice=await invoiceClient.invoices.retrieve(r.excessInvoiceId);assertExcessInvoice(invoice,r);}
  else{
   invoice=await invoiceClient.invoices.create({customer:r.customerId,collection_method:'send_invoice',days_until_due:EXCESS_INVOICE_DAYS_UNTIL_DUE,auto_advance:false,pending_invoice_items_behavior:'exclude',description:`DB Cinema rental claim ${String(r._id).slice(-8)} — documented return assessment`,metadata:{purpose:'rental_saved_card_excess_invoice',bookingId:String(r.bookingId),securityChargeId:String(r._id)}} as any,{idempotencyKey:`dbc-security-excess-invoice-${r._id}`});
   assertExcessInvoice(invoice,r);
   const recorded=await ctx.runMutation(internal.securityChargeState.recordExcessInvoice,{id,status:'creating',invoiceId:invoice.id,createdAt:invoice.created*1000,retryAt:Date.now()});
   if(recorded==='attention')return {status:'attention'};
   r={...r,excessInvoiceId:invoice.id};
  }
  if(invoice.status==='draft'){
   // A previous attempt can bind a draft before collection is paused.
   if(!ownsDraftLease){
    const claimed:any=await ctx.runMutation(internal.securityChargeState.claimExcessInvoice,{id});
    if(!claimed){
     const {charge}=await matchingContext(ctx,id);
     return {status:charge.excessInvoiceStatus??charge.state};
    }
    r=claimed.charge;
   }
   const parts=excessInvoiceComponents(r);if(!parts.length||parts.reduce((sum:number,part:any)=>sum+part.amountPence,0)!==r.excessInvoicePence)throw Error('The excess claim components do not add to the invoice total.');
   const existing=await invoiceClient.invoiceItems.list({customer:r.customerId,invoice:invoice.id,limit:100});
   for(const part of parts){
    const matches=existing.data.filter(item=>item.metadata?.securityChargeId===String(r._id)&&item.metadata?.component===part.key);
    if(matches.length>1)throw Error('Duplicate Stripe invoice lines need manual reconciliation.');
    if(matches.length===1){if(matches[0].amount!==part.amountPence||matches[0].currency!=='gbp')throw Error('A Stripe invoice line does not match the saved claim amount.');continue;}
    const detail=String(part.reason??'').replace(/\s+/g,' ').slice(0,320);
    await invoiceClient.invoiceItems.create({customer:r.customerId,invoice:invoice.id,amount:part.amountPence,currency:'gbp',description:`${part.label}${detail?`: ${detail}`:''} · claim ${String(r._id).slice(-8)}`,metadata:{purpose:'rental_saved_card_excess_invoice_line',bookingId:String(r.bookingId),securityChargeId:String(r._id),component:part.key}},{idempotencyKey:`dbc-security-excess-line-${r._id}-${part.key}`});
   }
   // Stripe measures days_until_due from invoice creation. A draft can survive
   // a lost response and be finalized much later, so reset its due date just
   // before issue to preserve the agreed seven-day payment window.
   const issueAt=Date.now(),dueDate=Math.floor((issueAt+EXCESS_INVOICE_DAYS_UNTIL_DUE*86400000)/1000);
   invoice=await invoiceClient.invoices.update(invoice.id,{due_date:dueDate});
   assertExcessInvoice(invoice,r);
   if(invoice.status!=='draft'||invoice.due_date!==dueDate)throw Error('Stripe did not preserve the seven-day due date on the draft invoice.');
   if((await matchingContext(ctx,id)).collectionPaused)return {status:'creating'};
   invoice=await invoiceClient.invoices.finalizeInvoice(invoice.id,{auto_advance:false},{idempotencyKey:`dbc-security-excess-finalize-${r._id}`});
   assertExcessInvoice(invoice,r);
  }
  if(invoice.status==='paid'){
   if (!await settlePaidExcessInvoice(ctx, invoiceClient, invoice, r)) throw Error('Stripe payment records do not substantiate the full rental claim invoice.');
   return {status:'paid'};
  }
  if(invoice.status!=='open'||invoice.amount_due!==r.excessInvoicePence||invoice.amount_remaining!==r.excessInvoicePence||!invoice.hosted_invoice_url||!/^https:\/\/invoice\.stripe\.com\//.test(invoice.hosted_invoice_url)||!invoice.due_date)throw Error('The finalized Stripe invoice did not match the documented excess or provide a hosted payment page.');
  const finalizedAt=invoice.status_transitions?.finalized_at,dueAt=invoice.due_date*1000;
  if(finalizedAt==null||!Number.isSafeInteger(finalizedAt)||finalizedAt<=0||Math.abs(dueAt-(finalizedAt*1000+EXCESS_INVOICE_DAYS_UNTIL_DUE*86400000))>5*60000)throw Error('The Stripe invoice due date does not match the agreed seven-day period after issue.');
  const now=Date.now();
  const recorded=await ctx.runMutation(internal.securityChargeState.recordExcessInvoice,{id,status:'open',invoiceId:invoice.id,hostedUrl:invoice.hosted_invoice_url,dueAt,createdAt:invoice.created*1000,retryAt:now});
  if(recorded==='paid'||recorded==='attention')return {status:recorded};
  await sendExcessInvoiceEmail(ctx,id);
  return {status:'open'};
 }catch(error:any){
  latest=await matchingContext(ctx,id).catch(()=>latest);r=latest.charge;
  const permanent=[400,401,403,404].includes(error?.statusCode);
  const recorded=await ctx.runMutation(internal.securityChargeState.recordExcessInvoice,{id,status:permanent?'attention':'uncertain',...(r.excessInvoiceId?{invoiceId:r.excessInvoiceId}:{}),retryAt:permanent?undefined:Date.now()+5*60000,error:'The excess invoice needs reconciliation before another attempt.'});
  if(recorded==='paid'||recorded==='attention')return {status:recorded};
  console.error('Saved-card excess invoice needs reconciliation',String(error));return {status:permanent?'attention':'uncertain'};
 }
}});
export const reconcileExcessInvoicePayment = internalAction({
 args: { invoiceId: v.string() },
 handler: async (ctx, { invoiceId }): Promise<void> => {
  const charge = await ctx.runQuery(internal.securityChargeState.byExcessInvoice, { invoiceId });
  if (!charge || !charge.excessInvoicePence) return;
  try {
  if (charge.excessInvoiceStatus === 'paid' && charge.excessInvoicePayments) {
   await sendExcessInvoiceReceipt(ctx,charge._id);
   return;
  }
  const { charge: current } = await matchingContext(ctx, charge._id);
  const invoiceClient = client();
  const invoice = await invoiceClient.invoices.retrieve(invoiceId);
  assertExcessInvoice(invoice, current);
  if (invoice.status === 'paid') await settlePaidExcessInvoice(ctx, invoiceClient, invoice, current);
  } finally {
   await ctx.runMutation(internal.securityChargeState.deferExcessInvoiceEvidence,{id:charge._id});
  }
 },
});
const returnAssessmentArg=v.optional(v.object({damageAmountPence:v.number(),damageOffsetPence:v.number(),damageReason:v.string(),lateAmountPence:v.number(),lateReason:v.string()}));
const claimArgs={token:v.string(),ownerClaimToken:v.string(),confirmed:v.boolean(),bookingId:v.id('bookings'),requestId:v.string(),kind:v.union(v.literal('damage'),v.literal('late')),claimBasis:v.optional(v.union(v.literal('loss'),v.literal('severe_cosmetic_damage'))),itemKey:v.optional(v.string()),evidenceIds:v.optional(v.array(v.id('chat_attachment_attempts'))),returnAssessment:returnAssessmentArg,amount:v.number(),reason:v.string()};
const frozenReturnClaimArgs={token:v.string(),bookingId:v.id('bookings'),requestId:v.string(),kind:v.union(v.literal('damage'),v.literal('late')),claimBasis:v.optional(v.union(v.literal('loss'),v.literal('severe_cosmetic_damage'))),itemKey:v.optional(v.string()),evidenceIds:v.optional(v.array(v.id('chat_attachment_attempts'))),returnAssessment:returnAssessmentArg,amount:v.number(),reason:v.string()};
async function finishImmediateClaim(ctx:any,token:string,id:any):Promise<{id:any;status:string}>{
 let latest=await matchingContext(ctx,id),charge=latest.charge;
 if(['paid','failed','requires_action','processing'].includes(charge.state))return {id,status:charge.state};
 if(charge.state==='notice_pending'){
  const noticeSent=await ctx.runAction(internal.securityCharges.sendNotice,{id});
  latest=await matchingContext(ctx,id);charge=latest.charge;
  if(!noticeSent&&charge.state!=='notice_sent')return {id,status:'notice_failed'};
 }
  if((charge.cardAmountPence??charge.amountPence)===0&&(charge.excessInvoicePence??0)>0){const invoice=await ctx.runAction(internal.securityCharges.createExcessInvoice,{id});return {id,status:invoice.status};}
 if(['notice_sent','uncertain'].includes(charge.state)){
  const result=await ctx.runAction(api.securityCharges.collect,{token,id});
  return {id,status:result.status};
 }
 return {id,status:charge.state};
}
export const prepareClaim=action({args:claimArgs,handler:async(ctx,a):Promise<{id:any;status:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.prepareClaim'});
 assertOwnerReturnClaimToken(a.ownerClaimToken);
 if(!a.confirmed)throw Error('Confirm the itemised claim before sending its notice.');
 const {token:_token,ownerClaimToken:_ownerClaimToken,confirmed:_confirmed,...claim}=a;
 const id:any=await ctx.runMutation(internal.securityChargeState.prepareFromAdminAction,{...claim,immediate:false});
 return {id,status:'notice_pending'};
}});
/** v22 only: record the itemised claim, email notice, then make one explicit Stripe attempt. */
export const submitClaim=action({args:claimArgs,handler:async(ctx,a):Promise<{id:any;status:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.submitClaim'});
 assertOwnerReturnClaimToken(a.ownerClaimToken);
 if(!a.confirmed)throw Error('Confirm the itemised claim before attempting payment.');
 const {token:_token,ownerClaimToken:_ownerClaimToken,confirmed:_confirmed,...claim}=a;
 const id=await ctx.runMutation(internal.securityChargeState.prepareFromAdminAction,{...claim,immediate:true});
 return finishImmediateClaim(ctx,a.token,id);
}});
/** Server-only retry: the state mutation verifies the immutable return receipt and claim tuple. */
export const submitReturnDecisionClaim=internalAction({args:frozenReturnClaimArgs,handler:async(ctx,a):Promise<{id:any;status:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.submitReturnDecisionClaim'});
 const {token,...claim}=a;
 const id=await ctx.runMutation(internal.securityChargeState.prepareFromFrozenReturnDecision,{...claim,immediate:true});
 return finishImmediateClaim(ctx,a.token,id);
}});
export const sendReceipt=internalAction({args:{...idArgs,manualReceipt:v.optional(v.boolean())},handler:async(ctx,{id,manualReceipt}):Promise<void>=>{
 const receiptLease=await ctx.runMutation(internal.securityChargeState.claimNotice,{id,receipt:true,...(manualReceipt?{manualReceipt:true}:{})});
 if(typeof receiptLease!=='number')return;
 const result={id,receipt:true,receiptLease} as const;
 let email:Parameters<typeof sendRentalContextEmail>[3];
 let bookingId;
 let accountId;
 try{
  const {charge:r,account}=await matchingContext(ctx,id);
  if(!account?.email){
   await ctx.runMutation(internal.securityChargeState.noticeResult,{...result,sent:false,receiptNeedsReview:true});
   return;
  }
  bookingId=r.bookingId;
  accountId=r.accountId;
  const app=process.env.APP_URL??'https://dbcinemarentals.com',secret=process.env.INVOICE_SECRET;
  if(!secret)throw Error('Assessment statement service unavailable');
  const url=new URL(`/api/invoice/${encodeURIComponent(String(bookingId))}`,app);
  url.searchParams.set('phase','assessment');
  url.searchParams.set('assessment',String(r._id));
  const response=await fetch(url,{headers:{'x-invoice-key':secret},signal:AbortSignal.timeout(20000)});
  if(!response.ok||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/pdf')throw Error('Assessment statement unavailable');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length<5||bytes.length>10_000_000||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('Assessment statement invalid');
  const assessmentType=r.returnAssessment?'return':r.kind==='late'?'late-return':'damage/loss';
  email={
   to:account.email,subject:`DB Cinema Rentals: ${money(r.paidPence??0)} assessment payment receipt`,
   html:`<h2>Payment confirmed</h2><p>Stripe confirmed ${money(r.paidPence??0)} for your ${assessmentType} assessment, reference ${esc(String(r._id).slice(-8))}.</p><p>${esc(r.reason).replace(/\n/g,'<br>')}</p><p>This is a separate saved-card payment. Your assessment statement is attached.</p><p>Reply if any receipt detail is wrong.</p>`,
   attachments:[{filename:`DbCinema-assessment-${String(r._id).slice(-8)}.pdf`,content:bytes.toString('base64')}],
  };
 }catch{
  await ctx.runMutation(internal.securityChargeState.noticeResult,{...result,sent:false});
  return;
 }
 // The booking email ledger owns uncertain outcomes and prevents a duplicate send.
 // Leave the lease scheduled if recording the provider result itself is interrupted.
 try {
  const delivery=await sendRentalContextEmail(ctx,bookingId,`rental-security:receipt-${String(id)}`,email,accountId);
  await ctx.runMutation(internal.securityChargeState.noticeResult,{
   ...result,sent:delivery.sent,receiptNeedsReview:delivery.state==='uncertain'||delivery.state==='untracked',
   recipient:email.to,subject:email.subject,html:email.html,
  });
 } catch {
  // Keep the booking ledger as the source of truth for the next attempt.
  await ctx.runMutation(internal.securityChargeState.noticeResult,{...result,sent:false});
 }
}});
export const sendRefundNotice=internalAction({args:{noticeId:v.id('rental_security_refund_notices')},handler:async(ctx,{noticeId}):Promise<void>=>{
 const notice=await ctx.runMutation(internal.securityChargeState.claimRefundNotice,{noticeId});if(!notice)return;
 try{
  const data:any=await ctx.runQuery(internal.securityChargeState.refundNoticeContext,{noticeId});
  if(!data||data.invalid||data.charge._id!==notice.chargeId||data.booking._id!==notice.bookingId||data.account._id!==notice.accountId||!data.account.email)throw Error('The refund notice no longer matches the renter’s saved rental account.');
  const {charge:r,account}=data;
  const app=process.env.APP_URL??'https://dbcinemarentals.com',secret=process.env.INVOICE_SECRET;
  let attachment:{filename:string;content:string}|undefined;
  if(secret)try{
   const url=new URL(`/api/invoice/${encodeURIComponent(String(r.bookingId))}`,app);url.searchParams.set('phase','assessment');url.searchParams.set('assessment',String(r._id));
   const response=await fetch(url,{headers:{'x-invoice-key':secret},signal:AbortSignal.timeout(20000)});
   if(!response.ok||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/pdf')throw Error('Updated assessment statement unavailable');
   const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length<5||bytes.length>10_000_000||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('Updated assessment statement invalid');
   attachment={filename:`DbCinema-assessment-update-${String(r._id).slice(-8)}-${notice.sequence}.pdf`,content:bytes.toString('base64')};
  }catch(error){console.error('Updated assessment statement could not be attached',String(error));}
  const subject=`DB Cinema Rentals: ${money(notice.amountPence)} assessment refund confirmed`;
  const html=`<h2>Assessment refund confirmed</h2><p>Stripe confirmed a refund of <strong>${money(notice.amountPence)}</strong> to the original payment method for assessment ${esc(String(r._id).slice(-8))}.</p><p>Reason: ${esc(notice.reason).replace(/\n/g,'<br>')}</p><p>Refunded to date for this assessment: ${money(notice.cumulativePence)}. The assessment statement shows the original payment, confirmed refunds and remaining net payment. ${attachment?'The updated assessment statement is attached.':'Download the latest assessment statement from your rental account.'}</p><p>The refund is not account credit. Your bank or card issuer controls when it appears.</p><p><a href="${esc(app+'/account?rental='+encodeURIComponent(String(r.bookingId))+'#chat')}">View this rental and assessment</a></p>`;
  const sent=(await sendRentalContextEmail(ctx,r.bookingId,`rental-security:refund-${String(noticeId)}`,{deliveryKey:notice.eventKey,to:account.email,subject,html,...(attachment?{attachments:[attachment]}:{})})).sent;
  await ctx.runMutation(internal.securityChargeState.finishRefundNotice,{noticeId,sent,recipient:account.email,subject,html,...(!sent?{error:'The mail service did not accept the refund email.'}:{})});
 }catch(error:any){
  await ctx.runMutation(internal.securityChargeState.finishRefundNotice,{noticeId,sent:false,error:String(error?.message??error)});
 }
}});
export const resendNotice=action({args:{token:v.string(),...idArgs},handler:async(ctx,{token,id}):Promise<void>=>{await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token,operation:'securityCharges.resendNotice'});await ctx.runAction(internal.securityCharges.sendNotice,{id});}});
export const resendReceipt=action({args:{token:v.string(),...idArgs},handler:async(ctx,{token,id}):Promise<void>=>{await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token,operation:'securityCharges.resendReceipt'});await ctx.runAction(internal.securityCharges.sendReceipt,{id,manualReceipt:true});}});
export const collect=action({args:{token:v.string(),...idArgs},handler:async(ctx,{token,id}):Promise<{status:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token,operation:'securityCharges.collect'});
  const initial=await matchingContext(ctx,id);if((initial.charge.cardAmountPence??initial.charge.amountPence)===0&&(initial.charge.excessInvoicePence??0)>0)return ctx.runAction(internal.securityCharges.createExcessInvoice,{id});
 const r:any=await ctx.runMutation(internal.securityChargeState.claim,{id});const sb=client();let requestStarted=false;
 try{
  const current=await matchingContext(ctx,id);
  if(current.collectionPaused){if(r.state==='notice_sent'&&!r.intentId){await ctx.runMutation(internal.securityChargeState.record,{id,state:'failed',paidPence:0,error:'A dispute or claim-history review paused collection before the bank request.'});return {status:'failed'};}return {status:(await ctx.runAction(internal.securityCharges.reconcile,{id})).status};}
  if(r.intentId)return {status:(await observe(ctx,id,await sb.paymentIntents.retrieve(r.intentId))).status};
  if(r.state==='uncertain'){const found=await findAttempt(sb,r);if(found)return {status:(await observe(ctx,id,found)).status};}
  const method=await sb.paymentMethods.retrieve(r.paymentMethodId);
  if(method.type!=='card'||(typeof method.customer==='string'?method.customer:method.customer?.id)!==r.customerId)throw Error('Saved card is no longer attached to the rental customer.');
   requestStarted=true;const pi=await sb.paymentIntents.create({capture_method:'automatic',amount:r.cardAmountPence??r.amountPence,currency:'gbp',customer:r.customerId,payment_method:r.paymentMethodId,allowed_payment_method_types:['card'],confirm:true,off_session:true,description:`DB Cinema ${r.returnAssessment?'return':r.kind==='late'?'late-return':'damage/loss'} assessment ${String(r._id).slice(-8)}`,metadata:{purpose:'rental_saved_card_charge',bookingId:String(r.bookingId),securityChargeId:String(r._id)}},{idempotencyKey:savedCardAttemptIdempotencyKey(String(r._id),r.collectionAttempts??1)});
  return {status:(await observe(ctx,id,pi)).status};
 }catch(error:any){
  const intentId=error?.raw?.payment_intent?.id??error?.payment_intent?.id;
  if(intentId){try{return {status:(await observe(ctx,id,await sb.paymentIntents.retrieve(intentId))).status};}catch{await ctx.runMutation(internal.securityChargeState.record,{id,intentId,state:'uncertain',paidPence:0,error:'Bank outcome requires reconciliation; no second charge is allowed.'});return {status:'uncertain'};}}
  if(!requestStarted&&r.state==='notice_sent'&&!r.intentId){await ctx.runMutation(internal.securityChargeState.record,{id,state:'failed',paidPence:0,error:'No bank collection request was sent; the saved card needs review.'});return {status:'failed'};}
  // Network errors or a lost response retain the full reservation. A replay uses
  // the same immutable payload/key only within the bank idempotency window.
  await ctx.runMutation(internal.securityChargeState.record,{id,state:'uncertain',paidPence:0,error:'The bank outcome is unconfirmed. Reconcile this assessment before retrying.'});return {status:'uncertain'};
 }
}});
export const reconcile=internalAction({args:idArgs,handler:async(ctx,{id}):Promise<{status:string}>=>{
 const {charge:r}=await matchingContext(ctx,id);if(!r.attemptedAt)return {status:r.state};const sb=client();const pi=r.intentId?await sb.paymentIntents.retrieve(r.intentId):await findAttempt(sb,r);if(!pi){await ctx.runMutation(internal.securityChargeState.record,{id,state:'uncertain',paidPence:0,error:'No bank outcome has been located. No second charge is created automatically.'});return {status:'uncertain'};}
 const result=await observe(ctx,id,pi);
 if(result.status==='paid'&&!r.paymentEvidence&&!r.paymentBalanceEvidence)
  try{await recoverAssessmentBalance(ctx,id,pi.id);}catch{console.error('Assessment balance evidence will be checked separately.');}
 return {status:result.status};
}});

// Read the existing Stripe capture and its balance transaction. Never create
// or retry a payment to recover reporting evidence.
async function recoverAssessmentBalance(ctx:any,id:any,intentId:string):Promise<void>{
 const {charge:r}=await matchingContext(ctx,id);
 if(r.state!=='paid'||r.intentId!==intentId||r.paymentEvidence||r.paymentBalanceEvidence)return;
 const intent=await client().paymentIntents.retrieve(intentId,{expand:['latest_charge.balance_transaction']});
 assertPayment(intent,r);
 const charge=typeof intent.latest_charge==='object'?intent.latest_charge:null;
 const tx=charge&&typeof charge.balance_transaction==='object'?charge.balance_transaction:null;
 const source=charge&&(typeof charge.payment_intent==='string'?charge.payment_intent:charge.payment_intent?.id);
 const txSource=tx&&(typeof tx.source==='string'?tx.source:tx.source?.id);
 if(intent.id!==intentId||intent.status!=='succeeded'||intent.amount_received!==r.paidPence||
   !charge||charge.object!=='charge'||!charge.paid||!charge.captured||charge.disputed||charge.livemode!==intent.livemode||
   source!==intentId||charge.currency!=='gbp'||charge.amount_captured!==r.paidPence||
   !tx||tx.object!=='balance_transaction'||tx.type!=='charge'||tx.currency!=='gbp'||tx.amount!==r.paidPence||
   txSource!==charge.id||!Number.isSafeInteger(tx.created)||tx.created<=0)return;
 await ctx.runMutation(internal.securityChargeState.capturePaymentBalanceEvidence,{id,bookingId:r.bookingId,intentId,
   chargeId:charge.id,transactionId:tx.id,occurredAt:tx.created*1000,amountPence:tx.amount,livemode:intent.livemode});
}
export const refresh=action({args:{token:v.string(),...idArgs,admin:v.optional(v.boolean())},handler:async(ctx,a):Promise<{status:string;clientSecret?:string}>=>{
 if(a.admin)await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.refresh'});
 else{const account:any=await ctx.runQuery(internal.accounts._byToken,{token:a.token}),data=await matchingContext(ctx,a.id);if(!account||data.charge.accountId!==account._id||!await ctx.runQuery(internal.accounts._ownsRental,{token:a.token,bookingId:data.charge.bookingId}))throw Error('Rental charge access denied.');}
 const {charge:r}=await matchingContext(ctx,a.id);if(!r.intentId){if(r.attemptedAt)return ctx.runAction(internal.securityCharges.reconcile,{id:a.id});return {status:r.state};}const result=await observe(ctx,a.id,await client().paymentIntents.retrieve(r.intentId));return a.admin?{status:result.status}:result;
}});
export const reconcileReference=action({args:{token:v.string(),...idArgs,paymentIntentId:v.string()},handler:async(ctx,a):Promise<{status:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.reconcileReference'});
 if(!/^pi_[A-Za-z0-9_]+$/.test(a.paymentIntentId))throw Error('Enter the existing Stripe payment reference.');
 // Read-only recovery: all immutable rental, amount, customer and card checks
 // in observe must pass before this existing bank reference can be attached.
 const result=await observe(ctx,a.id,await client().paymentIntents.retrieve(a.paymentIntentId));
 if(result.status==='paid')await recoverAssessmentBalance(ctx,a.id,a.paymentIntentId);
 return {status:result.status};
}});
export const reconcileWebhook=internalAction({args:{id:v.string(),intentId:v.string()},handler:async(ctx,{id,intentId}):Promise<void>=>{
 const data:any=await ctx.runQuery(internal.securityChargeState.context,{id:id as any});if(!data?.charge?.attemptedAt)return;
 await observe(ctx,id,await client().paymentIntents.retrieve(intentId));
}});

// Only called from the signature-verified payment_intent.succeeded webhook.
export const capturePaymentSuccessEvidence=internalAction({args:{
 id:v.string(),bookingId:v.string(),intentId:v.string(),eventId:v.string(),succeededAt:v.number(),amountPence:v.number(),livemode:v.boolean(),
},handler:async(ctx,a):Promise<void>=>{
 const data:any=await ctx.runQuery(internal.securityChargeState.context,{id:a.id as any});
 if(!data?.charge||String(data.charge.bookingId)!==a.bookingId)return;
 const r=data.charge, intent=await client().paymentIntents.retrieve(a.intentId);
 assertPayment(intent,r);
 if(intent.id!==a.intentId||intent.status!=='succeeded'||intent.livemode!==a.livemode||intent.amount_received!==a.amountPence)return;
 await ctx.runMutation(internal.securityChargeState.capturePaymentEvidence,{...a,id:r._id,bookingId:r.bookingId});
}});
export const processPending=internalAction({args:{},handler:async(ctx):Promise<void>=>{
 const balanceIds:any[]=await ctx.runQuery(internal.securityChargeState.missingAssessmentBalanceEvidence,{});
 for(const id of balanceIds){
  try{
   if(await ctx.runMutation(internal.securityChargeState.claimAssessmentBalanceCheck,{id})){
    const data:any=await ctx.runQuery(internal.securityChargeState.context,{id});
    if(data?.charge?.intentId)await recoverAssessmentBalance(ctx,id,data.charge.intentId);
   }
  }catch{console.error('Assessment balance evidence needs another read.');}
 }
 const receiptIds=await ctx.runQuery(internal.securityChargeState.pendingPaymentReceipts,{});
 for(const id of receiptIds){
  try{await ctx.runAction(internal.securityCharges.sendReceipt,{id});}
  catch{console.error('Assessment payment receipt will be checked on the next sweep');}
 }
 const ids:any[]=await ctx.runQuery(internal.securityChargeState.pending,{});
 for(const id of ids){try{await ctx.runAction(internal.securityCharges.reconcile,{id});}catch(error:any){await ctx.runMutation(internal.securityChargeState.reconciliationFailed,{id,permanent:[400,401,403,404].includes(error?.statusCode)});}}
 const refunds:any[]=await ctx.runQuery(internal.securityChargeState.pendingRefunds,{});
 for(const id of refunds){try{await ctx.runAction(internal.securityCharges.reconcileRefund,{id});}catch(error:any){await ctx.runMutation(internal.securityChargeState.reconciliationFailed,{id,refund:true,permanent:[400,401,403,404].includes(error?.statusCode)});}}
 const notices:any[]=await ctx.runQuery(internal.securityChargeState.pendingRefundNotices,{});
 for(const noticeId of notices){try{await ctx.runAction(internal.securityCharges.sendRefundNotice,{noticeId});}catch(error){console.error('Assessment refund notice retry failed',String(error));}}
  const excessInvoices:any[]=await ctx.runQuery(internal.securityChargeState.pendingExcessInvoices,{});
  for(const id of excessInvoices){try{await ctx.runAction(internal.securityCharges.createExcessInvoice,{id});}catch(error){console.error('Excess rental claim invoice reconciliation requires attention',String(error));}}
 const missing:any[]=await ctx.runQuery(internal.securityChargeState.missingExcessInvoiceEvidence,{});
 for(const row of missing){try{await ctx.runAction(internal.securityCharges.reconcileExcessInvoicePayment,{invoiceId:row.invoiceId});}catch(error){console.error('Excess rental invoice evidence requires review',String(error));}}
}});
async function refundTotals(sb:Stripe,r:any){
 const refunds=await sb.refunds.list({payment_intent:r.intentId,limit:100});if(refunds.has_more)throw new RefundReviewRequired('Refund history needs manual review. No new refund was requested.');
 const successful=refunds.data.filter(x=>x.status==='succeeded').reduce((n,x)=>n+x.amount,0),pending=refunds.data.filter(x=>x.status!=='succeeded'&&x.status!=='failed'&&x.status!=='canceled').reduce((n,x)=>n+x.amount,0);
 if(successful+pending>r.paidPence)throw new RefundReviewRequired('Bank refunds exceed this exact assessment receipt.');return {successful,pending};
}
async function settleRefund(ctx:any,id:any,receipt:RefundReceipt){
 const {charge:r}=await matchingContext(ctx,id),totals=await refundTotals(client(),r);
 await ctx.runMutation(internal.securityChargeState.recordRefund,{id,receipt,refundedPence:totals.successful});
 return {status:receipt.status,...(receipt.approvalUrl?{approvalUrl:receipt.approvalUrl}: {})};
}
export const refundPayment=action({args:{token:v.string(),...idArgs,reason:v.string()},handler:async(ctx,a):Promise<{status:string;approvalUrl?:string}>=>{
 await ctx.runMutation(internal.securityChargeState.authorizeAdminPayment,{token:a.token,operation:'securityCharges.refundPayment'});
 const {charge:r}=await matchingContext(ctx,a.id);if(r.state!=='paid'||!r.intentId||!r.paidPence)throw Error('A bank-confirmed payment is required.');
 const sb=client(),totals=await refundTotals(sb,r);await ctx.runMutation(internal.securityChargeState.externalRefund,{id:a.id,refundedPence:totals.successful});
 if(totals.successful===r.paidPence)return {status:'succeeded'};
 if(!r.refundReceipt&&totals.pending>0)throw new RefundReviewRequired('A bank refund is already pending. Reconcile it before requesting another.');
 let failedProof: {refundId?:string;approvalId?:string;transactionId?:string;verifiedAt:number}|undefined;
 if(r.refundReceipt?.status==='failed'){
  const saved=r.refundReceipt;
  if(saved.paymentIntentId!==r.intentId)throw new RefundReviewRequired('The failed assessment refund payment changed. Reconcile it before retrying.');
  if(saved.stripeRefundId){
   const refund=await sb.refunds.retrieve(saved.stripeRefundId);
   const payment=typeof refund.payment_intent==='string'?refund.payment_intent:refund.payment_intent?.id;
   if(refund.id!==saved.stripeRefundId||payment!==r.intentId||refund.amount!==saved.amountPence||refund.currency!=='gbp'||!['failed','canceled'].includes(refund.status??''))throw new RefundReviewRequired('The failed assessment refund changed. Reconcile it before retrying.');
   const balance=await returnedRefundBalance(sb,refund);
   failedProof={refundId:refund.id,transactionId:balance.id,verifiedAt:balance.verifiedAt};
  }else if(saved.approvalRequestId){
   const observed=await recoverApprovedRefund(sb,saved,{currency:'gbp',now:Date.now(),idempotencyKey:'unused-read-only',readOnly:true,persist:async()=>{throw Error('Unexpected approval write');}});
   if(observed.status!=='failed'||observed.stripeRefundId)throw new RefundReviewRequired('The assessment refund approval changed. Reconcile it before retrying.');
   failedProof={approvalId:saved.approvalRequestId,verifiedAt:Date.now()};
  }else throw new RefundReviewRequired('The failed assessment refund has no provider reference. Reconcile it before retrying.');
 }
 const frozen:any=await ctx.runMutation(internal.securityChargeState.beginRefund,{token:a.token,id:a.id,reason:a.reason,amountPence:r.paidPence-totals.successful-totals.pending,expectedBookingId:r.bookingId,expectedAccountId:r.accountId,expectedIntentId:r.intentId,expectedAttemptedAt:r.refundReceipt?.attemptedAt,expectedReceiptAmount:r.refundReceipt?.amountPence,expectedReceiptPayment:r.refundReceipt?.paymentIntentId,expectedRefundId:r.refundReceipt?.stripeRefundId,expectedApprovalId:r.refundReceipt?.approvalRequestId,expectedReceiptStatus:r.refundReceipt?.status,expectedNonce:r.refundNonce??0,failedProof});
 try{
  const receipt=await recoverApprovedRefund(sb,frozen.receipt,{currency:'gbp',now:Date.now(),maxRefunds:100,idempotencyKey:'dbc-security-refund-'+r._id+'-'+frozen.nonce,metadata:{securityChargeId:String(r._id),refundNonce:String(frozen.nonce)},persist:async(receipt)=>{await ctx.runMutation(internal.securityChargeState.recordRefund,{id:a.id,receipt,refundedPence:totals.successful});}});
  return settleRefund(ctx,a.id,receipt);
 }catch(error){const latest=await matchingContext(ctx,a.id);await ctx.runMutation(internal.securityChargeState.recordRefund,{id:a.id,receipt:latest.charge.refundReceipt??frozen.receipt,refundedPence:totals.successful});throw error;}
}});
export const reconcileRefund=internalAction({args:idArgs,handler:async(ctx,{id}):Promise<void>=>{
 const {charge:r}=await matchingContext(ctx,id);if(r.state!=='paid'||!r.intentId)return;
 // Background/webhook recovery may read existing receipts, never create a refund.
 // An owner explicitly resumes an unknown attempt with refundPayment.
 if(r.refundReceipt&&!r.refundReceipt.stripeRefundId&&!r.refundReceipt.approvalRequestId){const totals=await refundTotals(client(),r);await ctx.runMutation(internal.securityChargeState.externalRefund,{id,refundedPence:totals.successful});await ctx.runMutation(internal.securityChargeState.reconciliationFailed,{id,refund:true,permanent:true});return;}
 if(r.refundReceipt){const receipt=await recoverApprovedRefund(client(),r.refundReceipt,{currency:'gbp',now:Date.now(),maxRefunds:100,idempotencyKey:'dbc-security-refund-'+r._id+'-'+(r.refundNonce??1),metadata:{securityChargeId:String(r._id),refundNonce:String(r.refundNonce??1)},persist:async(receipt)=>{const totals=await refundTotals(client(),r);await ctx.runMutation(internal.securityChargeState.recordRefund,{id,receipt,refundedPence:totals.successful});}});await settleRefund(ctx,id,receipt);}
 else{const totals=await refundTotals(client(),r);await ctx.runMutation(internal.securityChargeState.externalRefund,{id,refundedPence:totals.successful});}
}});
export const refundWebhook=internalAction({args:{paymentIntentId:v.string()},handler:async(ctx,a):Promise<void>=>{
 const r:any=await ctx.runQuery(internal.securityChargeState.byIntent,a);if(r)await ctx.runAction(internal.securityCharges.reconcileRefund,{id:r._id});
}});

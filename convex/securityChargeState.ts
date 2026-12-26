import { ASSESSMENT_SECURITY_POLICY_VERSION, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy } from "../shared/rentalSecurity";
import { query, mutation, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { assertAdmin, checkAdminToken } from './adminAuth';
import { adminSessionMigrationReady, assertAdminScopeSession } from './adminAccountSessionV2';
import { accountForToken, ownedBooking, postRentalMessage } from './lib/rentalChat';
import { canRetryFailedSavedCardAttempt, savedCardAttemptsUsed, savedCardAttemptLimit } from '../shared/savedCardAttempts';
import { assertSavedCardCollection, retainedDepositPence, retainedReturnSecurityPence, isSavedCardRental, allowsExcessInvoice, SECURITY_COLLECTION_NOTICE_HOURS, SECURITY_COLLECTION_DAYS } from '../shared/savedCardSecurity';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { queueOwnerNotification } from './lib/adminPush';
import { archiveCaseConversation } from './lib/chatCaseArchive';
import { startMediationForCase } from './mediationCases';
import { generateCaseEvidencePack } from './caseEvidencePacks';
import { queueRmv2Sync } from './lib/rmv2SyncQueue';
import { bumpVerificationRetentionRevision } from './lib/verificationRetentionRevision';
import { rentalRevenueSnapshot, queueChangedRentalRevenue, queueRevenueEvidenceSync } from './lib/rentalRevenueSync';
import { CHAT_ATTACHMENT_LIMIT } from '../shared/chatAttachmentPolicy';
import { hasAmbiguousBookingLateRate } from './lib/lateFee';
import {stripeApprovalLink} from '../shared/stripeApprovalLink';
import {cashDepositSettlementConfirmed} from '../shared/depositRefundStatus';
import {validReturnedRefundBalance} from './lib/failedRefundBalance';

export const capturePaymentEvidence=internalMutation({args:{id:v.id('rental_security_charges'),bookingId:v.id('bookings'),intentId:v.string(),eventId:v.string(),succeededAt:v.number(),amountPence:v.number(),livemode:v.boolean()},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);
 if(!r||r.bookingId!==a.bookingId||r.state!=='paid'||r.intentId!==a.intentId||r.paidPence!==a.amountPence||
   a.amountPence!==(r.cardAmountPence??r.amountPence)||!/^pi_[A-Za-z0-9_]+$/.test(a.intentId)||!/^evt_[A-Za-z0-9_]+$/.test(a.eventId)||
   !Number.isSafeInteger(r.createdAt)||r.createdAt<=0||!Number.isSafeInteger(a.succeededAt)||a.succeededAt<=0||a.succeededAt%1000!==0||a.succeededAt<Math.floor(r.createdAt/1000)*1000||a.succeededAt>Date.now()+60000)
   throw Error('The bank success evidence does not match this assessment.');
 if(r.paymentEvidence){
  if(r.paymentEvidence.eventId!==a.eventId||r.paymentEvidence.succeededAt!==a.succeededAt||r.paymentEvidence.amountPence!==a.amountPence||r.paymentEvidence.livemode!==a.livemode)
   throw Error('Conflicting bank success evidence requires reconciliation.');
  return;
 }
 await ctx.db.patch(a.id,{paymentEvidence:{eventId:a.eventId,succeededAt:a.succeededAt,amountPence:a.amountPence,livemode:a.livemode}});
 await queueRevenueEvidenceSync(ctx,a.bookingId);
}});

export const capturePaymentBalanceEvidence=internalMutation({args:{id:v.id('rental_security_charges'),bookingId:v.id('bookings'),intentId:v.string(),chargeId:v.string(),transactionId:v.string(),occurredAt:v.number(),amountPence:v.number(),livemode:v.boolean()},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);
 if(!r||r.bookingId!==a.bookingId||r.state!=='paid'||r.intentId!==a.intentId||r.paidPence!==a.amountPence||
   a.amountPence!==(r.cardAmountPence??r.amountPence)||!Number.isSafeInteger(a.amountPence)||a.amountPence<=0||
   !/^pi_[A-Za-z0-9_]+$/.test(a.intentId)||!/^ch_[A-Za-z0-9_]+$/.test(a.chargeId)||!/^txn_[A-Za-z0-9_]+$/.test(a.transactionId)||
   !Number.isSafeInteger(r.createdAt)||!Number.isSafeInteger(a.occurredAt)||a.occurredAt%1000!==0||
   a.occurredAt<Math.floor(r.createdAt/1000)*1000||a.occurredAt>Date.now()+60000||
   r.paymentEvidence&&r.paymentEvidence.livemode!==a.livemode)
   throw Error('The bank balance evidence does not match this assessment.');
 const owners=await ctx.db.query('rental_security_charges').withIndex('by_payment_balance_transaction',q=>q.eq('paymentBalanceEvidence.transactionId',a.transactionId)).take(2);
 if(owners.some(owner=>owner._id!==a.id))throw Error('The bank balance transaction is already linked to another assessment.');
 const proof={chargeId:a.chargeId,transactionId:a.transactionId,occurredAt:a.occurredAt,amountPence:a.amountPence,livemode:a.livemode};
 if(r.paymentBalanceEvidence){
  if(JSON.stringify(r.paymentBalanceEvidence)!==JSON.stringify(proof))throw Error('Conflicting bank balance evidence requires reconciliation.');
  return;
 }
 await ctx.db.patch(a.id,{paymentBalanceEvidence:proof});
 await queueRevenueEvidenceSync(ctx,a.bookingId);
}});

export const missingAssessmentBalanceEvidence=internalQuery({args:{},handler:async(ctx)=>{
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_payment_balance_check',q=>q.eq('state','paid').lte('paymentBalanceCheckedAt',Date.now()-6*3600000))
  .filter(q=>q.and(q.eq(q.field('paymentEvidence'),undefined),q.eq(q.field('paymentBalanceEvidence'),undefined))).take(25);
 return rows.filter(r=>!r.paymentEvidence&&!r.paymentBalanceEvidence&&!!r.intentId).map(r=>r._id);
}});
export const claimAssessmentBalanceCheck=internalMutation({args:{id:v.id('rental_security_charges')},handler:async(ctx,{id})=>{
 const r=await ctx.db.get(id),now=Date.now();
 if(!r||r.state!=='paid'||!r.intentId||r.paymentEvidence||r.paymentBalanceEvidence||(r.paymentBalanceCheckedAt??0)>now-6*3600000)return false;
 await ctx.db.patch(id,{paymentBalanceCheckedAt:now});return true;
}});
const released = (state:string) => ['failed','voided'].includes(state);
const idArgs={id:v.id('rental_security_charges')};
const RECEIPT_LEASE_MS=120_000;
const MAX_RECEIPT_ATTEMPTS=5;
async function reportReceiptForReview(ctx:MutationCtx,r:{_id:Id<'rental_security_charges'>;bookingId:Id<'bookings'>;accountId:Id<'accounts'>}){
 await queueOwnerNotification(ctx,{
  eventKey:`security-payment-receipt-review:${r._id}`,kind:'email_failure',bookingId:r.bookingId,accountId:r.accountId,
  title:'Assessment payment receipt needs attention',body:'The card payment is recorded. Check the rental email and assessment statement before sending the receipt again.',
 });
}
function ambiguousLateAssessment(booking:any,charge:any){
 if(charge.kind!=='late'&&!(charge.returnAssessment?.lateAmountPence>0))return false;
 if(!Array.isArray(booking?.lineItems))return true;
 const returned=booking.actualReturnedAt??booking.returnDecision?.actualReturnedAt;
 if(!Number.isFinite(returned))return booking.lineItems.some((line:any)=>line.qty!==1);
 try{return hasAmbiguousBookingLateRate(booking,returned);}catch{return true;}
}
function latePaidContributionPence(charge:any,netPaidPence:number){
 if(charge.returnAssessment){const damageCardPence=Math.max(0,charge.returnAssessment.damageAmountPence-charge.returnAssessment.damageOffsetPence);return Math.min(charge.returnAssessment.lateAmountPence,Math.max(0,netPaidPence-damageCardPence));}
 return charge.kind==='late'?netPaidPence:0;
}
async function authorizePaymentRead(ctx:QueryCtx|MutationCtx,token:string){
 if(process.env.ADMIN_SESSION_BILLING_PORTAL_V2==='enabled'){
  if(!adminSessionMigrationReady())throw Error('Admin session migration is not ready.');
  await assertAdminScopeSession(ctx,token,'payments:read');
 }else if(!checkAdminToken(token))throw Error('unauthorized');
}
async function authorizePaymentWrite(ctx:MutationCtx,token:string,operation:string){
 if(process.env.ADMIN_SESSION_BILLING_PORTAL_V2==='enabled'){
  if(!adminSessionMigrationReady())throw Error('Admin session migration is not ready.');
  await assertAdminScopeSession(ctx,token,'payments:write');
  await ctx.db.insert('admin_audit_log',{at:Date.now(),success:true,limited:false,fn:operation});
 }else await assertAdmin(ctx,token,operation);
}
export const authorizeAdminPayment=internalMutation({args:{token:v.string(),operation:v.string()},handler:async(ctx,a)=>{
 await authorizePaymentWrite(ctx,a.token,a.operation);
}});
export const list = query({args:{token:v.string(),bookingId:v.id('bookings'),admin:v.optional(v.boolean()),readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 if(a.admin){
  if(process.env.ADMIN_SESSION_BILLING_PORTAL_V2==='enabled')await authorizePaymentRead(ctx,a.token);
  else if(!checkAdminToken(a.token))return null;
 }else{const account=await accountForToken(ctx,a.token);if(!account)return null;await ownedBooking(ctx,account,a.bookingId);}
 const b=await ctx.db.get(a.bookingId);if(!isSavedCardRental(b))return null;
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',a.bookingId)).order('desc').take(100);
 const gross=b!.savedCardChargePaidPence??0,refunded=rows.reduce((n,r)=>n+(r.refundedPence??0),0);
 let retainedSecurityPence: number | null;
 try { retainedSecurityPence = retainedReturnSecurityPence(b); } catch { retainedSecurityPence = null; }
 return {depositPaid:b!.depositAmount??0,depositRetained:retainedDepositPence(b)/100,depositRefunded:b!.depositRefundAmount??0,depositRefundConfirmed:cashDepositSettlementConfirmed(b),remaining:b!.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION||retainedSecurityPence===null?null:Math.max(0,Math.round((b!.savedCardLimit??0)*100)-gross-(b!.savedCardChargeReservedPence??0)-retainedSecurityPence)/100,limit:b!.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?null:b!.savedCardLimit??0,used:gross/100,paid:Math.max(0,gross-refunded)/100,reserved:(b!.savedCardChargeReservedPence??0)/100,cardStatus:b!.savedCardStatus??'awaiting_payment',
  damageAssessed:b!.savedCardDamageAssessed??b!.returnDecision?.damageKept??0,lateAssessed:b!.lateFeeAmount??0,returnedAt:b!.actualReturnedAt??null,
  securityPolicyVersion:b!.securityPolicyVersion??null,requireClaimEvidence:isSavedCardRental(b),damageItems:(b!.returnDecision?.inspection??[]).filter((item:any)=>item.condition!=='good').map((item:any)=>({key:item.key,title:item.title,details:item.details})),rows:rows.map(r=>({id:r._id,kind:r.kind,claimBasis:r.claimBasis??null,amount:r.amountPence/100,cardAmount:(r.cardAmountPence??r.amountPence)/100,excessInvoiceAmount:(r.excessInvoicePence??0)/100,excessInvoiceDamage:(r.excessInvoiceDamagePence??0)/100,excessInvoiceLate:(r.excessInvoiceLatePence??0)/100,excessInvoiceStatus:r.excessInvoiceStatus??null,excessInvoiceUrl:r.excessInvoiceHostedUrl??null,excessInvoiceDueAt:r.excessInvoiceDueAt??null,excessInvoicePaidAt:r.excessInvoicePaidAt??null,reason:r.reason,...(r.returnAssessment?{returnAssessment:r.returnAssessment}:{}),...(a.admin?{evidenceIds:r.evidenceIds??[],excessInvoiceError:r.excessInvoiceError??null}:{evidenceCount:r.evidenceIds?.length??0}),state:r.state,...(a.admin?{collectionAttempts:savedCardAttemptsUsed(r),savedCardAttemptLimit:savedCardAttemptLimit(b),canRetrySavedCardAttempt:canRetryFailedSavedCardAttempt(b,r)}:{}),paid:(r.paidPence??0)/100,createdAt:r.createdAt,noticeAt:r.noticeAt??null,collectAfter:r.collectAfter??null,disputeReason:r.disputeReason??null,disputeResolution:r.disputeResolution??null,disputeResolvedAt:r.disputeResolvedAt??null,refunded:(r.refundedPence??0)/100,refundStatus:r.refundReceipt?.status??null,refundReason:r.refundReason??null,refundEmailStatus:r.refundEmailStatus??null,...(a.admin?{refundApprovalUrl:r.refundReceipt?.status==='awaiting_approval'?stripeApprovalLink(r.refundReceipt.approvalUrl,r.refundReceipt.approvalRequestId)??null:null,receiptNoticeAt:r.receiptNoticeAt??null,refundEmailAt:r.refundEmailAt??null,refundEmailError:r.refundEmailError??null}:{}),error:r.error??null}))};
}});
export const evidenceOptions = query({args:{token:v.string(),bookingId:v.id('bookings'),refreshKey:v.optional(v.number())},handler:async(ctx,{token,bookingId})=>{
 await authorizePaymentRead(ctx,token);
 const booking=await ctx.db.get(bookingId);if(!booking||!['confirmed','active','returned'].includes(booking.status)||!booking.accountId)return [];
 const rows=await ctx.db.query('chat_attachment_attempts').withIndex('by_booking_created',q=>q.eq('bookingId',bookingId)).order('desc').take(50);
 const options:any[]=[];
 for(const row of rows){
  if(row.status!=='published'||!row.storageId||!row.messageId||!row.name||!row.contentType||!row.sha256||!row.size||row.accountId!==booking.accountId||!['image/jpeg','image/png','image/webp','text/plain'].includes(row.contentType))continue;
  const message=await ctx.db.get(row.messageId);
  if(!message||message.accountId!==booking.accountId||message.bookingId!==bookingId||message.meta?.attachmentId!==row._id)continue;
  options.push({id:row._id,name:row.name,contentType:row.contentType,size:row.size,createdAt:row.createdAt,uploadedBy:row.admin?'team':'renter'});
 }
 return options;
}});
const returnAssessmentArg=v.optional(v.object({damageAmountPence:v.number(),damageOffsetPence:v.number(),damageReason:v.string(),lateAmountPence:v.number(),lateReason:v.string()}));
const prepareArgs={bookingId:v.id('bookings'),requestId:v.string(),kind:v.union(v.literal('damage'),v.literal('late')),claimBasis:v.optional(v.union(v.literal('loss'),v.literal('severe_cosmetic_damage'))),itemKey:v.optional(v.string()),evidenceIds:v.optional(v.array(v.id('chat_attachment_attempts'))),returnAssessment:returnAssessmentArg,amount:v.number(),reason:v.string(),immediate:v.optional(v.boolean())};
type ReturnAssessment={damageAmountPence:number;damageOffsetPence:number;damageReason:string;lateAmountPence:number;lateReason:string};
type PrepareArgs={bookingId:Id<'bookings'>;requestId:string;kind:'damage'|'late';claimBasis?:'loss'|'severe_cosmetic_damage';itemKey?:string;evidenceIds?:Id<'chat_attachment_attempts'>[];returnAssessment?:ReturnAssessment;amount:number;reason:string;immediate?:boolean};
async function prepareClaim(ctx:MutationCtx,a:PrepareArgs, frozenReturnValidated=false){
 if(a.returnAssessment&&!frozenReturnValidated)throw Error('Combined return claims must match the frozen owner-authorized return decision.');
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId)||!Number.isFinite(a.amount)||a.amount<=0||Math.round(a.amount*100)/100!==a.amount||a.reason.trim().length<10||a.reason.length>4000)throw Error('Enter a positive penny-accurate amount and itemised evidence/reason.');
 const amountPence=Math.round(a.amount*100),reason=a.reason.trim();
 const previous=await ctx.db.query('rental_security_charges').withIndex('by_request',q=>q.eq('bookingId',a.bookingId).eq('requestId',a.requestId)).unique();
 if(previous){const priorEvidence=[...(previous.evidenceIds??[])].map(String).sort(),newEvidence=[...(a.evidenceIds??[])].map(String).sort();if(previous.kind!==a.kind||previous.claimBasis!==a.claimBasis||previous.itemKey!==(a.itemKey??previous.itemKey)||JSON.stringify(priorEvidence)!==JSON.stringify(newEvidence)||JSON.stringify(previous.returnAssessment??null)!==JSON.stringify(a.returnAssessment??null)||previous.amountPence!==amountPence||previous.reason!==reason)throw Error('This request belongs to a different assessment.');return previous._id;}
 const b=await ctx.db.get(a.bookingId);assertSavedCardCollection(b);
 if(b!.status==='returned'&&b!.returnDecision?.ownerClaimAuthorizedAt&&!a.returnAssessment)throw Error('Returned rentals require one combined, frozen itemised damage-and-late assessment.');
 if(ambiguousLateAssessment(b,a))throw Error('The late rate needs reconciliation before a claim.');
 const immediatePolicy=isImmediateClaimSecurityPolicy(b!.securityPolicyVersion);
 if(immediatePolicy!==!!a.immediate)throw Error(immediatePolicy?"Use the immediate claim action for this rental; a notice-only preparation is not available under its accepted terms.":"Immediate collection is not permitted by this rental's accepted agreement.");
 if(isSetupIntentSecurityPolicy(b!.securityPolicyVersion)&&(a.kind==='damage'&&!a.claimBasis||a.kind==='late'&&a.claimBasis))throw Error('Choose the recorded loss or severe cosmetic-damage basis for this saved-card claim.');
 if(!isSetupIntentSecurityPolicy(b!.securityPolicyVersion)&&a.claimBasis)throw Error('A new-policy claim basis cannot be applied to this rental.');
 if(!immediatePolicy&&Date.now()+SECURITY_COLLECTION_NOTICE_HOURS*3600000>b!.actualReturnedAt!+SECURITY_COLLECTION_DAYS*86400000)throw Error('There is insufficient time for the notice period within the agreed collection window.');
 if(!b!.accountId)throw Error('A permanent rental account is required.');
 const account=await ctx.db.get(b!.accountId);if(!account||account.blockedAt!=null||!account.email)throw Error('The rental account is unavailable.');
 const issueItems=(b!.returnDecision?.inspection??[]).filter((item:any)=>item.condition!=='good');
 if(a.kind==='damage'&&!issueItems.length)throw Error('An item-specific inspected issue is required for a damage charge.');
 const itemKey=a.itemKey??(a.kind==='damage'?issueItems[0]?.key:undefined);
 const inspectedItem=a.kind==='damage'?issueItems.find((item:any)=>item.key===itemKey):undefined;
 if(a.kind==='damage'&&!inspectedItem)throw Error('Select the inspected item that supports this damage or loss assessment.');
 const evidenceIds=[...new Set(a.evidenceIds??[])];
 if(evidenceIds.length>5)throw Error('Attach no more than five relevant evidence files.');
 if(a.kind==='damage'&&!b!.returnDecision?.inspection?.some(i=>i.condition!=='good'))throw Error('An item-specific inspected issue is required for a damage charge.');
 if(isSavedCardRental(b)&&!evidenceIds.length)throw Error('Attach at least one relevant supporting evidence file from this rental chat before sending the itemised invoice.');
 let totalEvidenceBytes=0;
 for(const evidenceId of evidenceIds){
  const file=await ctx.db.get(evidenceId);
  if(!file||file.status!=='published'||file.accountId!==b!.accountId||file.bookingId!==b!._id||!file.storageId||!file.messageId||!file.name||!file.sha256||!file.size||!['image/jpeg','image/png','image/webp','text/plain'].includes(file.contentType??''))throw Error('A selected evidence file is unavailable or not attached to this rental conversation.');
  const message=await ctx.db.get(file.messageId);if(!message||message.accountId!==b!.accountId||message.bookingId!==b!._id||message.meta?.attachmentId!==file._id)throw Error('A selected evidence file no longer matches this rental conversation.');
  totalEvidenceBytes+=file.size;if(file.size>CHAT_ATTACHMENT_LIMIT||totalEvidenceBytes>12*1024*1024)throw Error('Keep the supporting files under 12 MB in total.');
 }
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',a.bookingId)).take(100);
 if(rows.length>=100)throw Error('Charge history requires manual review.');
 if(b!.status==='returned'&&allowsExcessInvoice(b)&&rows.some(r=>!released(r.state)||r.attemptedAt||r.intentId||r.state==='paid'))throw Error('This returned rental already has its single combined claim or saved-card attempt. Resume its existing excess invoice or review that claim; do not start a second card claim.');
 const retainedSecurityPence=retainedReturnSecurityPence(b);
 const isReturnAssessment=!!a.returnAssessment;
 if(isReturnAssessment&&(!Number.isSafeInteger(a.returnAssessment!.damageAmountPence)||!Number.isSafeInteger(a.returnAssessment!.damageOffsetPence)||!Number.isSafeInteger(a.returnAssessment!.lateAmountPence)||a.returnAssessment!.damageAmountPence<0||a.returnAssessment!.damageOffsetPence<0||a.returnAssessment!.damageOffsetPence>a.returnAssessment!.damageAmountPence||a.returnAssessment!.lateAmountPence<0||a.returnAssessment!.damageAmountPence-a.returnAssessment!.damageOffsetPence+a.returnAssessment!.lateAmountPence!==amountPence||a.kind!==(a.returnAssessment!.damageAmountPence>0?'damage':'late')))throw Error('The combined return assessment does not match its itemised amounts.');
 if(isReturnAssessment&&rows.some(r=>r.returnAssessment))throw Error('A combined return assessment already exists for this rental; resume or reconcile that exact record.');
 if(isReturnAssessment&&rows.some(r=>!released(r.state)||r.attemptedAt||r.intentId||r.state==='paid'))throw Error('An existing security assessment must be reconciled before a combined return assessment can be prepared.');
 if(!isReturnAssessment&&rows.some(r=>r.returnAssessment))throw Error('This rental already has its single combined return assessment.');
 const firstPendingQuote=a.kind==='damage'&&!b!.returnDecision?.damageKept&&!b!.savedCardDamageAssessed&&!rows.some(r=>r.kind==='damage'&&r.state!=='voided');
 const assessed=isReturnAssessment
  ?Math.round(((b!.savedCardDamageAssessed??b!.returnDecision?.damageKept??0)+(b!.lateFeeAmount??0))*100)
  :firstPendingQuote?amountPence:Math.round((a.kind==='damage'?(b!.savedCardDamageAssessed??b!.returnDecision?.damageKept??0):(b!.lateFeeAmount??0))*100);
 if(isReturnAssessment&&amountPence>assessed-retainedSecurityPence)throw Error('The combined return claim exceeds assessed damage and late fees after retained security is applied.');
 const allocated=(a.kind==='damage'?retainedSecurityPence:0)+rows.filter(r=>r.kind===a.kind&&!released(r.state)).reduce((n,r)=>n+(r.state==='paid'?(r.paidPence??0):r.amountPence),0);
 if(!isReturnAssessment&&amountPence>assessed-allocated)throw Error('The amount exceeds the remaining recorded assessment; do not charge the same loss twice.');
 const reserved=b!.savedCardChargeReservedPence??0,paid=b!.savedCardChargePaidPence??0,limit=Math.round(b!.savedCardLimit!*100),remainingCardAllowance=Math.max(0,limit-reserved-paid-retainedSecurityPence);
 const excessInvoiceAllowed=allowsExcessInvoice(b);
 if(b!.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&!excessInvoiceAllowed&&amountPence>remainingCardAllowance)throw Error('The combined damage and late-fee card limit would be exceeded. Request separate payment consent for any further amount.');
 const cardAmountPence=excessInvoiceAllowed?Math.min(amountPence,remainingCardAllowance):amountPence;
 const excessInvoicePence=excessInvoiceAllowed?amountPence-cardAmountPence:0;
 const assessedDamagePence=isReturnAssessment?Math.max(0,a.returnAssessment!.damageAmountPence-a.returnAssessment!.damageOffsetPence):a.kind==='damage'?amountPence:0;
 const assessedLatePence=isReturnAssessment?a.returnAssessment!.lateAmountPence:a.kind==='late'?amountPence:0;
 const excessInvoiceDamagePence=Math.max(0,assessedDamagePence-Math.min(assessedDamagePence,cardAmountPence));
 const excessInvoiceLatePence=Math.max(0,assessedLatePence-Math.max(0,cardAmountPence-assessedDamagePence));
 if(firstPendingQuote)await ctx.db.patch(b!._id,{savedCardDamageAssessed:a.amount});
 const now=Date.now();
 let caseId:Id<'rental_damage_cases'>|undefined;
 if(a.kind==='damage'&&inspectedItem){
  const caseRows=await ctx.db.query('rental_damage_cases').withIndex('by_booking_item',q=>q.eq('bookingId',b!._id).eq('itemKey',inspectedItem.key)).take(101);
  if(caseRows.length>100)throw Error('The item case history needs review before preparing another damage assessment.');
  caseId=caseRows.find(row=>row.status==='open')?._id;
  if(!caseId){
   const openedAt=now;caseId=await ctx.db.insert('rental_damage_cases',{bookingId:b!._id,accountId:b!.accountId,itemKey:inspectedItem.key,title:inspectedItem.title,...(inspectedItem.inventoryUnitId?{inventoryUnitId:inspectedItem.inventoryUnitId}:{}),caseType:a.claimBasis==='loss'?'loss':'damage',details:reason,status:'open',openedAt,requestId:`security-${a.requestId}`});
   await bumpVerificationRetentionRevision(ctx,b);
   await queueRmv2Sync(ctx,b!._id);
   await startMediationForCase(ctx,caseId);
   await generateCaseEvidencePack(ctx,b!._id,caseId);
  }
  const caseRecord=await ctx.db.get(caseId);if(!caseRecord)throw Error('The damage case could not be archived with the assessment.');
  await archiveCaseConversation(ctx,caseRecord);
 }
 const id=await ctx.db.insert('rental_security_charges',{bookingId:a.bookingId,accountId:b!.accountId,requestId:a.requestId,kind:a.kind,...(a.claimBasis?{claimBasis:a.claimBasis}:{}),...(itemKey?{itemKey}:{}),...(evidenceIds.length?{evidenceIds}:{}),...(caseId?{caseId}:{}),...(a.returnAssessment?{returnAssessment:a.returnAssessment}:{}),amountPence,reason,cardAmountPence,...(excessInvoicePence>0?{excessInvoicePence,excessInvoiceDamagePence,excessInvoiceLatePence,excessInvoiceStatus:'pending' as const,excessInvoiceNextAt:now}:{}),customerId:b!.savedCardCustomerId!,paymentMethodId:b!.savedCardPaymentMethodId!,consentSnapshot:b!.agreementSnapshot!,state:'notice_pending',createdAt:now,updatedAt:now});
 await ctx.db.patch(b!._id,{savedCardChargeReservedPence:reserved+cardAmountPence});
 const basisText=a.claimBasis==='loss'?' · lost or unreturned item':a.claimBasis==='severe_cosmetic_damage'?' · severe, permanent cosmetic damage':'';
 const renterNotice=immediatePolicy?cardAmountPence===0&&excessInvoicePence>0?`No saved-card allowance remains, so there will be no card attempt. The documented amount will be sent as a separate itemised invoice due within seven days.`:`The itemised claim and selected supporting evidence will be emailed before one saved-card attempt of up to £${(cardAmountPence/100).toFixed(2)}.${excessInvoicePence>0?` Any supported excess of £${(excessInvoicePence/100).toFixed(2)} will be invoiced separately and due within seven days; it will not be charged to the saved card.`:''}`:`The itemised claim invoice and selected supporting evidence will be emailed with at least seven days to query or dispute before any collection attempt.`;
 await postRentalMessage(ctx,{accountId:b!.accountId,bookingId:b!._id,sender:'system',text:`An itemised ${a.returnAssessment?'return':a.kind==='late'?'late-return':'damage/loss'} assessment${basisText} of £${a.amount.toFixed(2)} has been prepared. No payment has been taken. ${renterNotice} ${reason}`});
 if(!immediatePolicy)await ctx.scheduler.runAfter(0,internal.securityCharges.sendNotice,{id});return id;
}
// Claim creation is an internal state operation. Public callers must pass
// through securityCharges actions, which enforce the owner-only credential.
export const prepare = internalMutation({args:prepareArgs,handler:prepareClaim});
// Private callers already establish their own write authority at the workflow
// boundary; keep those deterministic paths independent of the browser token.
export const prepareFromReturnDecision=internalMutation({args:prepareArgs,handler:prepareClaim});
export const prepareFromAdminAction=internalMutation({args:prepareArgs,handler:prepareClaim});
/** Return retries may use the prior owner receipt only for this exact frozen claim. */
export const prepareFromFrozenReturnDecision=internalMutation({args:prepareArgs,handler:async(ctx,a)=>{
 const b=await ctx.db.get(a.bookingId),d=b?.returnDecision;
 if(!b||b.status!=='returned'||b.actualReturnedAt!==d?.actualReturnedAt||!d||typeof d.ownerClaimAuthorizedAt!=='number'||!Number.isSafeInteger(d.ownerClaimAuthorizedAt)||d.ownerClaimAuthorizedAt<=0)throw Error('A frozen owner-authorized returned decision is required.');
 const safeBookingId=String(a.bookingId).replace(/[^A-Za-z0-9-]/g,'-').slice(-36);
 if(a.returnAssessment){
  const assessment=a.returnAssessment,damageAmountPence=Math.round(d.damageKept*100),damageOffsetPence=retainedReturnSecurityPence(b),lateAmountPence=d.chargeLate?Math.round((b.lateFeeAmount??0)*100):0;
  const depositOffsetPence = retainedDepositPence(b), holdOffsetPence = damageOffsetPence - depositOffsetPence;
  const savedEvidence=[...(d.claimEvidenceIds??[])].map(String).sort(),providedEvidence=[...(a.evidenceIds??[])].map(String).sort();
  const expectedReason=[...(assessment.damageAmountPence?[`Damage/loss ${(assessment.damageAmountPence/100).toFixed(2)}: ${assessment.damageReason.trim()}`,...(depositOffsetPence?[`Deposit retained: -${(depositOffsetPence/100).toFixed(2)}`]:[]),...(holdOffsetPence?[`Captured hold retained: -${(holdOffsetPence/100).toFixed(2)}`]:[])]:[]),...(assessment.lateAmountPence?[`Late fee ${(assessment.lateAmountPence/100).toFixed(2)}: ${assessment.lateReason.trim()}`]:[])].join('\n');
  if(a.requestId!==`return-${safeBookingId}-${Math.trunc(d.actualReturnedAt)}-combined`||assessment.damageAmountPence!==damageAmountPence||assessment.damageOffsetPence!==damageOffsetPence||assessment.lateAmountPence!==lateAmountPence||assessment.damageReason.trim()!==(d.damageNote??'').trim()||assessment.lateReason.trim()!==(d.lateClaimReason??'').trim()||a.amount!==(damageAmountPence-damageOffsetPence+lateAmountPence)/100||a.reason.trim()!==expectedReason||JSON.stringify(savedEvidence)!==JSON.stringify(providedEvidence)||damageAmountPence>0&&(!d.claimBasis||a.claimBasis!==d.claimBasis||a.itemKey!==(d.claimItemKey??undefined))||damageAmountPence===0&&a.claimBasis!==undefined)
   throw Error('The combined claim does not match the frozen owner-authorized return decision.');
  return prepareClaim(ctx,a,true);
 }
 const expectedRequestId=`return-${safeBookingId}-${Math.trunc(d.actualReturnedAt)}-${a.kind}`;
 if(a.requestId!==expectedRequestId)throw Error('This request does not match the frozen return claim.');
 const amountPence=Math.round(a.amount*100),reason=a.reason.trim();
 if(a.kind==='late'){
  const savedEvidence=[...(d.claimEvidenceIds??[])].map(String).sort(),providedEvidence=[...(a.evidenceIds??[])].map(String).sort();
  if(!d.chargeLate||a.claimBasis!==undefined||reason!==(d.lateClaimReason??'').trim()||amountPence!==Math.round((b.lateFeeAmount??0)*100)||amountPence<=0||JSON.stringify(savedEvidence)!==JSON.stringify(providedEvidence))
   throw Error('The late charge does not match the frozen owner-authorized return decision.');
 }else{
  const expectedAmount=Math.max(0,Math.round(d.damageKept*100)-retainedReturnSecurityPence(b));
  const savedEvidence=[...(d.claimEvidenceIds??[])].map(String).sort(),providedEvidence=[...(a.evidenceIds??[])].map(String).sort();
  if(d.damageKept<=0||amountPence!==expectedAmount||reason!==(d.damageNote??'').trim()||a.claimBasis!==d.claimBasis||a.itemKey!==(d.claimItemKey??undefined)||JSON.stringify(savedEvidence)!==JSON.stringify(providedEvidence)||
   !d.inspection?.some((item:any)=>item.condition!=='good'))throw Error('The damage charge does not match the frozen owner-authorized return decision.');
 }
 return prepareClaim(ctx,{...a,immediate:true});
}});
export const context=internalQuery({args:idArgs,handler:async(ctx,{id})=>{const charge=await ctx.db.get(id);if(!charge)return null;const booking=await ctx.db.get(charge.bookingId),account=await ctx.db.get(charge.accountId);const rows=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',charge.bookingId)).take(101);return {charge,booking,account,collectionPaused:rows.length>100||rows.some(r=>r.disputedAt&&!r.disputeResolvedAt)||!!booking?.cancellationDecision||!account||account.blockedAt!=null};}});
export const byExcessInvoice=internalQuery({args:{invoiceId:v.string()},handler:async(ctx,{invoiceId})=>ctx.db.query('rental_security_charges').withIndex('by_excess_invoice',q=>q.eq('excessInvoiceId',invoiceId)).unique()});
export const claimExcessInvoice=internalMutation({args:idArgs,handler:async(ctx,{id})=>{
 const r=await ctx.db.get(id);if(!r||!(r.excessInvoicePence??0))return null;
 const b=await ctx.db.get(r.bookingId),account=await ctx.db.get(r.accountId),now=Date.now();
 if(!b||!account||account.blockedAt!=null||b.accountId!==r.accountId||!allowsExcessInvoice(b)||r.consentSnapshot!==b.agreementSnapshot||!r.noticeAt||!r.excessInvoiceStatus)return null;
 if((r.cardAmountPence??r.amountPence)>0&&(r.state!=='paid'||r.paidPence!==r.cardAmountPence)){if(r.state==='failed')await ctx.db.patch(id,{excessInvoiceStatus:'blocked',excessInvoiceNextAt:undefined,excessInvoiceError:'The saved-card attempt did not succeed. No excess-only invoice was sent.'});return null;}
 if((r.cardAmountPence??r.amountPence)===0&&r.state!=='notice_sent')return null;
 if(['open','paid','blocked','attention'].includes(r.excessInvoiceStatus))return null;
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',r.bookingId)).take(101);
 if(rows.length>100){await ctx.db.patch(id,{excessInvoiceStatus:'attention',excessInvoiceNextAt:undefined,excessInvoiceLeaseUntil:undefined,excessInvoiceError:'Claim history needs review before an excess invoice can be sent.',updatedAt:now});return null;}
 if(rows.some(row=>row.disputedAt&&!row.disputeResolvedAt)||b.cancellationDecision||typeof b.actualReturnedAt!=='number'||!Number.isSafeInteger(b.actualReturnedAt)||now>b.actualReturnedAt+SECURITY_COLLECTION_DAYS*86400000)return null;
 if((r.excessInvoiceLeaseUntil??0)>now)return null;
 if(r.excessInvoiceAttemptedAt&&now>r.excessInvoiceAttemptedAt+23*3600000&&!r.excessInvoiceId){await ctx.db.patch(id,{excessInvoiceStatus:'attention',excessInvoiceNextAt:undefined,excessInvoiceLeaseUntil:undefined,excessInvoiceError:'The Stripe invoice result is uncertain beyond the idempotency window. Reconcile the existing invoice before retrying.'});return null;}
 await ctx.db.patch(id,{excessInvoiceStatus:'creating',excessInvoiceAttemptedAt:r.excessInvoiceAttemptedAt??now,excessInvoiceLeaseUntil:now+120000,excessInvoiceNextAt:now+120000,updatedAt:now,excessInvoiceError:undefined});
 return {charge:r,booking:b,account};
}});
export const recordExcessInvoice=internalMutation({args:{...idArgs,status:v.union(v.literal('creating'),v.literal('open'),v.literal('uncertain'),v.literal('attention')),invoiceId:v.optional(v.string()),hostedUrl:v.optional(v.string()),dueAt:v.optional(v.number()),createdAt:v.optional(v.number()),retryAt:v.optional(v.number()),error:v.optional(v.string())},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r)return;
 if(a.invoiceId){const bound=await ctx.db.query('rental_security_charges').withIndex('by_excess_invoice',q=>q.eq('excessInvoiceId',a.invoiceId)).unique();if(bound&&bound._id!==r._id)throw Error('This Stripe invoice is already bound to another rental claim.');if(r.excessInvoiceId&&r.excessInvoiceId!==a.invoiceId)throw Error('A different Stripe invoice is already bound to this claim.');}
 // Provider reads can finish out of order. An already observed payment is terminal.
 if(r.excessInvoiceStatus==='paid')return 'paid' as const;
 // A worker that was already talking to Stripe may finish after the oversized
 // history guard stopped retries. Keep any provider identity for reconciliation,
 // but never let that stale response clear the review state.
 if(r.excessInvoiceStatus==='attention'&&r.excessInvoiceError==='Claim history needs review before an excess invoice can be sent.'){
  await ctx.db.patch(a.id,{...(a.invoiceId?{excessInvoiceId:a.invoiceId}:{}),...(a.hostedUrl?{excessInvoiceHostedUrl:a.hostedUrl}:{}),...(a.dueAt?{excessInvoiceDueAt:a.dueAt}:{}),...(a.createdAt?{excessInvoiceCreatedAt:a.createdAt}:{}),updatedAt:Date.now()});
  return 'attention' as const;
 }
 const leaseUntil=a.status==='creating'?r.excessInvoiceLeaseUntil:undefined;
 const retryAt=leaseUntil==null?a.retryAt:Math.max(a.retryAt??0,leaseUntil);
 await ctx.db.patch(a.id,{excessInvoiceStatus:a.status,...(a.invoiceId?{excessInvoiceId:a.invoiceId}:{}),...(a.hostedUrl?{excessInvoiceHostedUrl:a.hostedUrl}:{}),...(a.dueAt?{excessInvoiceDueAt:a.dueAt}:{}),...(a.createdAt?{excessInvoiceCreatedAt:a.createdAt}:{}),excessInvoiceLeaseUntil:leaseUntil,excessInvoiceNextAt:retryAt,excessInvoiceError:a.error,updatedAt:Date.now()});
 return a.status;
}});
export const claimExcessInvoiceEmail=internalMutation({args:idArgs,handler:async(ctx,{id})=>{
 const r=await ctx.db.get(id);if(!r||r.excessInvoiceStatus!=='open'||!r.excessInvoiceId||!r.excessInvoiceHostedUrl||r.excessInvoiceEmailSentAt||(r.excessInvoiceEmailLeaseUntil??0)>Date.now())return null;
 await ctx.db.patch(id,{excessInvoiceEmailStatus:'sending',excessInvoiceEmailLeaseUntil:Date.now()+120000});return r;
}});
export const finishExcessInvoiceEmail=internalMutation({args:{...idArgs,sent:v.boolean(),error:v.optional(v.string())},handler:async(ctx,{id,sent,error})=>{
 const r=await ctx.db.get(id);if(!r)return;
 if(r.excessInvoiceEmailSentAt)return;
 const now=Date.now();
 const delivery={excessInvoiceEmailLeaseUntil:undefined,excessInvoiceEmailStatus:sent?'sent' as const:'failed' as const,...(sent?{excessInvoiceEmailSentAt:now}:{}),updatedAt:now};
 if(r.excessInvoiceStatus==='paid'){
  await ctx.db.patch(id,delivery);
  return;
 }
 await ctx.db.patch(id,{...delivery,...(sent?{excessInvoiceNextAt:now+6*3600000,excessInvoiceError:undefined}:{excessInvoiceNextAt:now+5*60000,excessInvoiceError:error??'Invoice email delivery failed; it will retry.'})});
 if(sent&&r.excessInvoiceHostedUrl)await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`An additional itemised claim of £${((r.excessInvoicePence??0)/100).toFixed(2)} is due within seven days. It is a separate invoice, not a second rental charge. Review the damage and late-fee breakdown and pay securely: ${r.excessInvoiceHostedUrl}`});
}});
export const pendingExcessInvoices=internalQuery({args:{},handler:async(ctx)=>{
 const now=Date.now();
 const receipts=await ctx.db.query('rental_security_charges').withIndex('by_excess_invoice_due',q=>q.eq('excessInvoiceStatus','paid').gt('excessInvoiceNextAt',0).lte('excessInvoiceNextAt',now)).take(15);
 const ids=receipts.map(r=>r._id);
 for(const status of ['pending','creating','open','uncertain'] as const){
  const batch=await ctx.db.query('rental_security_charges').withIndex('by_excess_invoice_due',q=>q.eq('excessInvoiceStatus',status).lte('excessInvoiceNextAt',now)).take(25);
  ids.push(...batch.filter(r=>(r.excessInvoiceLeaseUntil??0)<=now).map(r=>r._id));
 }
 return ids.slice(0,50);
}});
export const markExcessInvoicePaid=internalMutation({args:{...idArgs,invoiceId:v.string(),paidAt:v.number(),payments:v.optional(v.array(v.object({paymentId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),paidAt:v.number(),livemode:v.boolean()})))},handler:async(ctx,{id,invoiceId,paidAt,payments})=>{
 const r=await ctx.db.get(id);if(!r||r.excessInvoiceId!==invoiceId||!r.excessInvoicePence)return;
 if(payments&&(payments.length===0||payments.length>100||new Set(payments.map(p=>p.paymentId)).size!==payments.length||new Set(payments.map(p=>p.paymentIntentId)).size!==payments.length||payments.some(p=>!/^inpay_[A-Za-z0-9_]+$/.test(p.paymentId)||!/^pi_[A-Za-z0-9_]+$/.test(p.paymentIntentId)||!Number.isSafeInteger(p.amountPence)||p.amountPence<=0||!Number.isSafeInteger(p.paidAt)||p.paidAt<=0||p.paidAt%1000!==0||p.paidAt>Date.now()+60000)||payments.reduce((sum,p)=>sum+p.amountPence,0)!==r.excessInvoicePence))throw Error('The excess invoice payment evidence needs review.');
 if(r.excessInvoiceStatus==='paid'&&r.excessInvoicePayments)return;
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 const alreadyPaid=r.excessInvoiceStatus==='paid';
 await ctx.db.patch(id,{excessInvoiceStatus:'paid',excessInvoicePaidAt:paidAt,...(payments?{excessInvoicePayments:payments}:{}),...(!alreadyPaid?{excessInvoiceNextAt:Date.now(),excessInvoiceEmailLeaseUntil:undefined,excessInvoiceError:undefined}:{}),updatedAt:Date.now()});
 await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
 if(alreadyPaid)return;
 await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Stripe confirmed payment of the £${(r.excessInvoicePence/100).toFixed(2)} excess claim invoice ${String(r._id).slice(-8)}. This settled only the documented amount above the saved-card allowance.`});
}});
export const deferExcessInvoiceEvidence=internalMutation({args:idArgs,handler:async(ctx,{id})=>{
 const r=await ctx.db.get(id);if(r?.excessInvoiceStatus==='paid'&&!r.excessInvoicePayments)
  await ctx.db.patch(id,{excessInvoiceEvidenceCheckedAt:Date.now()});
}});
export const missingExcessInvoiceEvidence=internalQuery({args:{},handler:async(ctx)=>{
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_excess_invoice_evidence',q=>q.eq('excessInvoiceStatus','paid').lte('excessInvoiceEvidenceCheckedAt',Date.now()-6*3600000)).take(25);
 return rows.filter(r=>!r.excessInvoicePayments&&r.excessInvoiceId).map(r=>({id:r._id,invoiceId:r.excessInvoiceId!}));
}});
export const finishExcessInvoiceReceipt = internalMutation({
 args:{...idArgs,status:v.union(v.literal("sent"),v.literal("retry"),v.literal("review"))},
 handler:async(ctx,{id,status})=>{
  const r=await ctx.db.get(id);
  if(!r||r.excessInvoiceStatus!=='paid'||r.excessInvoiceReceiptSentAt||typeof r.excessInvoiceNextAt!=='number')return;
  const now=Date.now();
  await ctx.db.patch(id,status==="sent"
   ? {excessInvoiceReceiptSentAt:now,excessInvoiceNextAt:undefined,updatedAt:now}
   : status==="review"
     ? {excessInvoiceNextAt:undefined,excessInvoiceError:"Payment received. Check receipt email delivery before sending again.",updatedAt:now}
     : {excessInvoiceNextAt:now+5*60_000,updatedAt:now});
 },
});
export const noticeEvidence=internalQuery({args:idArgs,handler:async(ctx,{id})=>{
 const charge=await ctx.db.get(id);if(!charge)return [];
 const files=[];
 for(const evidenceId of charge.evidenceIds??[]){
  const file=await ctx.db.get(evidenceId);
  if(!file||file.status!=='published'||file.accountId!==charge.accountId||file.bookingId!==charge.bookingId||!file.storageId||!file.messageId||!file.name||!file.sha256||!file.size||!file.contentType)throw Error('A saved assessment evidence file is no longer available.');
  const message=await ctx.db.get(file.messageId);if(!message||message.accountId!==charge.accountId||message.bookingId!==charge.bookingId||message.meta?.attachmentId!==file._id)throw Error('A saved assessment evidence file no longer matches its rental conversation.');
  const url=await ctx.storage.getUrl(file.storageId);if(!url)throw Error('A saved assessment evidence file cannot be opened.');
  files.push({name:file.name,contentType:file.contentType,size:file.size,sha256:file.sha256,url});
 }
 return files;
}});
export const claimNotice=internalMutation({args:{...idArgs,receipt:v.optional(v.boolean()),manualReceipt:v.optional(v.boolean())},handler:async(ctx,{id,receipt,manualReceipt})=>{
 const r=await ctx.db.get(id);if(!r)return false;const now=Date.now();
 if(receipt){
  if(r.state!=='paid'||r.receiptNoticeAt||(r.receiptLeaseUntil??0)>now)return false;
  if(!manualReceipt&&(r.receiptAttempts??0)>=MAX_RECEIPT_ATTEMPTS){
   await ctx.db.patch(id,{receiptRetryAt:undefined,receiptLeaseUntil:undefined});
   await reportReceiptForReview(ctx,r);
   return false;
  }
  const lease=now+RECEIPT_LEASE_MS;
  await ctx.db.patch(id,{receiptLeaseUntil:lease,receiptRetryAt:lease,receiptAttempts:(r.receiptAttempts??0)+1});
  return lease;
 }
 else{if(r.state!=='notice_pending'||(r.noticeLeaseUntil??0)>now)return false;const b=await ctx.db.get(r.bookingId);if(ambiguousLateAssessment(b,r)){await ctx.db.patch(id,{error:'Late rate needs reconciliation before notice or collection.',updatedAt:now});return false;}await ctx.db.patch(id,{noticeLeaseUntil:now+120000});}return true;
}});
export const pendingPaymentReceipts=internalQuery({args:{},handler:async(ctx)=>{
 const now=Date.now();
 return (await ctx.db.query('rental_security_charges').withIndex('by_receipt_retry',q=>q.gt('receiptRetryAt',0).lte('receiptRetryAt',now)).take(20)).map(row=>row._id);
}});
export const noticeResult=internalMutation({args:{...idArgs,sent:v.boolean(),receipt:v.optional(v.boolean()),receiptLease:v.optional(v.number()),receiptNeedsReview:v.optional(v.boolean()),recipient:v.optional(v.string()),subject:v.optional(v.string()),html:v.optional(v.string())},handler:async(ctx,{id,sent,receipt,receiptLease,receiptNeedsReview,recipient,subject,html})=>{
 const r=await ctx.db.get(id);if(!r)return;
 if(receipt){
  if(!receiptLease||r.receiptLeaseUntil!==receiptLease||r.receiptNoticeAt)return;
  const now=Date.now(),attempts=r.receiptAttempts??1;
  const needsReview=!sent&&(receiptNeedsReview||attempts>=MAX_RECEIPT_ATTEMPTS);
  await ctx.db.patch(id,{
   receiptLeaseUntil:undefined,
   receiptRetryAt:sent||needsReview?undefined:now+Math.min(3_600_000,60_000*2**attempts),
   ...(sent?{receiptNoticeAt:now,receiptEmail:recipient,receiptSubject:subject,receiptHtml:html}:{}),
  });
  if(needsReview)await reportReceiptForReview(ctx,r);
  return;
 }
 if(r.state!=='notice_pending')return;
 const now=Date.now();
 const b=await ctx.db.get(r.bookingId),immediate=!!b&&isImmediateClaimSecurityPolicy(b.securityPolicyVersion);
 await ctx.db.patch(id,{noticeLeaseUntil:undefined,updatedAt:now,...(sent?{state:'notice_sent',noticeAt:now,noticeEmail:recipient,noticeSubject:subject,noticeHtml:html,collectAfter:now+(immediate?0:SECURITY_COLLECTION_NOTICE_HOURS*3600000),error:undefined}:{error:'Notice could not be sent; collection is blocked.'})});
}});
export const claim=internalMutation({args:idArgs,handler:async(ctx,{id})=>{
 let r=await ctx.db.get(id);if(!r)throw Error('Charge not found.');
 const b=await ctx.db.get(r.bookingId);assertSavedCardCollection(b);
 if(ambiguousLateAssessment(b,r))throw Error('The late rate needs reconciliation before collection. Reconcile any existing bank attempt without retrying it.');
 if(canRetryFailedSavedCardAttempt(b,r)){
  // v39: a bank-declined attempt may be retried, up to three attempts, with no spacing rule.
  const retryAmount=r.cardAmountPence??r.amountPence;
  const reservedNow=b!.savedCardChargeReservedPence??0;
  if(b!.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&reservedNow+(b!.savedCardChargePaidPence??0)+retryAmount+retainedReturnSecurityPence(b)>Math.round(b!.savedCardLimit!*100))throw Error('The retained security and later card collections exceed the combined accepted limit.');
  await ctx.db.patch(b!._id,{savedCardChargeReservedPence:reservedNow+retryAmount});
  await ctx.db.patch(id,{state:'notice_sent',intentId:undefined,attemptedAt:undefined,previousAttemptIntentIds:[...(r.previousAttemptIntentIds??[]),...(r.intentId?[r.intentId]:[])],collectionAttempts:savedCardAttemptsUsed(r),updatedAt:Date.now(),error:undefined});
  r=(await ctx.db.get(id))!;
 }
 if(!(r.evidenceIds??[]).length)throw Error('Supporting evidence is required before collection. Withdraw this assessment and prepare a new one with evidence from the rental chat.');
 if(b!.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION && (b!.savedCardChargeReservedPence??0)+(b!.savedCardChargePaidPence??0)+retainedReturnSecurityPence(b)>Math.round(b!.savedCardLimit!*100))throw Error('The retained security and later card collections exceed the combined accepted limit.');
 const account=await ctx.db.get(r.accountId);if(!account||account.blockedAt!=null)throw Error('The account requires review before collection.');
 if(r.consentSnapshot!==b!.agreementSnapshot||r.accountId!==b!.accountId)throw Error('The retained rental/account consent changed.');
 const reviews=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',r.bookingId)).take(101);
 if(reviews.length>100)throw Error('Claim history needs review before collection.');
 if(reviews.some(row=>row.disputedAt&&!row.disputeResolvedAt))throw Error('An unresolved renter dispute pauses all saved-card collections for this rental.');
 const immediate=isImmediateClaimSecurityPolicy(b!.securityPolicyVersion);
 if(!['notice_sent','uncertain'].includes(r.state)||!r.noticeAt||!r.collectAfter||r.collectAfter>Date.now())throw Error(immediate?'The itemised notice must be sent before collection.':'Collection is blocked until the notice period finishes and any dispute is resolved.');
 if((r.leaseUntil??0)>Date.now())throw Error('This collection is already in progress.');
 if(r.attemptedAt&&Date.now()>r.attemptedAt+23*3600000&&!r.intentId)throw Error('The original outcome needs manual reconciliation; a second payment must not be created.');
 const claimed={...r,attemptedAt:r.attemptedAt??Date.now(),collectionAttempts:r.attemptedAt?savedCardAttemptsUsed(r):savedCardAttemptsUsed(r)+1};
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 await ctx.db.patch(id,{state:'collecting',attemptedAt:claimed.attemptedAt,collectionAttempts:claimed.collectionAttempts,leaseUntil:Date.now()+120000,reconcileNextAt:Date.now()+120000,updatedAt:Date.now(),error:undefined});await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);return claimed;
}});
export const record=internalMutation({args:{...idArgs,intentId:v.optional(v.string()),state:v.union(v.literal('paid'),v.literal('processing'),v.literal('requires_action'),v.literal('failed'),v.literal('uncertain')),paidPence:v.number(),error:v.optional(v.string())},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r)return;
 if(r.intentId&&a.intentId&&r.intentId!==a.intentId)throw Error('A different payment is already bound to this charge.');
 if(a.intentId){const bound=await ctx.db.query('rental_security_charges').withIndex('by_intent',q=>q.eq('intentId',a.intentId)).unique();if(bound&&bound._id!==r._id)throw Error('This bank payment is already recorded against another assessment.');}
 if(r.state==='paid')return;
 if(released(r.state)&&a.state!=='failed')throw Error('A closed charge cannot acquire a new payment.');
 const cardAmountPence=r.cardAmountPence??r.amountPence;
 if(!Number.isSafeInteger(a.paidPence)||a.paidPence<0||a.paidPence>cardAmountPence||a.state!=='paid'&&a.paidPence!==0)throw Error('Invalid provider payment receipt.');
 const b=await ctx.db.get(r.bookingId);if(!b)throw Error('Rental missing.');
 const close=a.state==='paid'||a.state==='failed';
 if(close&&!released(r.state))await ctx.db.patch(b._id,{savedCardChargeReservedPence:Math.max(0,(b.savedCardChargeReservedPence??0)-cardAmountPence),savedCardChargePaidPence:(b.savedCardChargePaidPence??0)+a.paidPence});
 const count=(r.reconcileCount??0)+1;
 const next=close?undefined:a.state==='requires_action'?Math.max(Date.now()+300000,(b.actualReturnedAt??Date.now())+SECURITY_COLLECTION_DAYS*86400000+1000):count>=20?undefined:Date.now()+Math.min(6*3600000,300000*2**Math.min(count,7));
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 await ctx.db.patch(a.id,{state:a.state,intentId:a.intentId??r.intentId,paidPence:a.paidPence,leaseUntil:undefined,updatedAt:Date.now(),error:a.error,reconcileCount:count,reconcileFailures:0,reconcileNextAt:next,...(a.state==='paid'?{receiptRetryAt:Date.now()}:{}),...(a.state==='failed'&&(r.excessInvoicePence??0)>0?{excessInvoiceStatus:'blocked' as const,excessInvoiceNextAt:undefined,excessInvoiceError:'The saved-card attempt did not succeed. No excess-only invoice was sent.'}:{})});
 await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
 if(a.state==='paid'){
  const latePaidPence=latePaidContributionPence(r,a.paidPence);
  if(latePaidPence>0)await ctx.db.patch(b._id,{lateFeePaidFromCard:(b.lateFeePaidFromCard??0)+latePaidPence/100,lateFeeStatus:(b.lateFeePaidFromCard??0)+latePaidPence/100>= (b.lateFeeAmount??0)?'paid':'partial'});
  if(await ctx.db.get(r.accountId)){
   await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Stripe confirmed a £${(a.paidPence/100).toFixed(2)} ${r.kind==='late'?'late-return':'damage/loss'} payment. Assessment reference ${String(r._id).slice(-8)}. This is a separate payment, not a captured deposit or hold.`});
   await ctx.scheduler.runAfter(0,internal.securityCharges.sendReceipt,{id:r._id});
  }
 }else if(a.state==='requires_action'){
  await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Your bank requires an extra approval for the £${(r.amountPence/100).toFixed(2)} ${r.kind==='late'?'late-return':'damage/loss'} assessment. No payment is confirmed yet. Open the assessment in your account to complete bank authentication; no replacement charge will be made automatically.`});
 }else if(a.state==='failed'){
  await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`The bank did not complete the £${(r.amountPence/100).toFixed(2)} ${r.kind==='late'?'late-return':'damage/loss'} assessment. No payment was taken. We will not retry automatically; contact the team if you need to discuss another payment method.`});
 }
}});
export const dispute=mutation({args:{token:v.string(),...idArgs,reason:v.string()},handler:async(ctx,a)=>{
 const account=await accountForToken(ctx,a.token),r=await ctx.db.get(a.id);if(!account||!r||r.accountId!==account._id)throw Error('Charge access denied.');await ownedBooking(ctx,account,r.bookingId);
 if(a.reason.trim().length<5||a.reason.length>4000)throw Error('Describe what needs review.');
 if(r.disputedAt)return;
 await ctx.db.patch(r._id,{disputedAt:Date.now(),disputeReason:a.reason.trim(),updatedAt:Date.now()});
 const pending=await ctx.db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',r.bookingId)).take(100);
 for(const row of pending)if(row.attemptedAt&&['requires_action','uncertain','collecting'].includes(row.state))await ctx.scheduler.runAfter(0,internal.securityCharges.reconcile,{id:row._id});
 await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'renter',text:`I dispute security assessment ${String(r._id).slice(-8)}: ${a.reason.trim()}`});
}});
export const closePrepared=mutation({args:{token:v.string(),...idArgs,reason:v.string()},handler:async(ctx,a)=>{
 await authorizePaymentWrite(ctx,a.token,'securityChargeState.closePrepared');const r=await ctx.db.get(a.id);if(!r)throw Error('Charge missing.');
 if(r.attemptedAt||!['notice_pending','notice_sent'].includes(r.state))throw Error('A bank attempt exists; reconcile or refund it rather than deleting its history.');
 if(a.reason.trim().length<5)throw Error('Record why this assessment is withdrawn.');const b=await ctx.db.get(r.bookingId);if(!b)throw Error('Rental missing.');
  await ctx.db.patch(b._id,{savedCardChargeReservedPence:Math.max(0,(b.savedCardChargeReservedPence??0)-(r.cardAmountPence??r.amountPence))});await ctx.db.patch(r._id,{state:'voided',updatedAt:Date.now(),error:a.reason.trim(),excessInvoiceStatus:r.excessInvoiceStatus==='pending'?'blocked':r.excessInvoiceStatus});
 if(await ctx.db.get(r.accountId))await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Security assessment ${String(r._id).slice(-8)} withdrawn without collection: ${a.reason.trim()}`});
}});
export const pending=internalQuery({args:{},handler:async(ctx)=>{
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_reconcile',q=>q.gte('reconcileNextAt',1).lte('reconcileNextAt',Date.now())).take(25);
 return rows.filter(r=>(r.leaseUntil??0)<=Date.now()).map(r=>r._id);
}});
export const reconciliationFailed=internalMutation({args:{...idArgs,permanent:v.boolean(),refund:v.optional(v.boolean())},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r)return;const count=(a.refund?r.refundReconcileCount:r.reconcileFailures)??0;
 // Ignore a failed poll arriving after another worker settled the refund.
 if(a.refund&&(!r.refundReceipt||['succeeded','failed'].includes(r.refundReceipt.status)))return;
 const next=a.permanent||count>=4?undefined:Date.now()+Math.min(3600000,300000*2**count);
 await ctx.db.patch(a.id,a.refund?{refundReconcileCount:count+1,refundReconcileAt:next}:{reconcileFailures:count+1,reconcileNextAt:next,error:'Bank reconciliation needs review. No replacement charge is created automatically.'});
 if(a.refund&&next===undefined)await queueOwnerNotification(ctx,{eventKey:`security-refund-reconcile-review:${r._id}:${r.refundNonce??1}`,kind:'deposit_refund_failure',bookingId:r.bookingId,accountId:r.accountId,title:'Assessment refund needs review',body:'The bank refund could not be reconciled automatically. Check the original Stripe refund before retrying. No new refund was issued by this check.'});
}});
export const pendingRefunds=internalQuery({args:{},handler:async(ctx)=>{
 const rows=await ctx.db.query('rental_security_charges').withIndex('by_refund_reconcile',q=>q.gte('refundReconcileAt',1).lte('refundReconcileAt',Date.now())).take(25);
 return rows.filter(r=>(r.refundLeaseUntil??0)<=Date.now()).map(r=>r._id);
}});
export const proposeResolution=mutation({args:{token:v.string(),...idArgs,explanation:v.string()},handler:async(ctx,a)=>{
 await authorizePaymentWrite(ctx,a.token,'securityChargeState.proposeResolution');const r=await ctx.db.get(a.id);if(!r?.disputedAt||r.disputeResolvedAt)throw Error('There is no unresolved dispute.');
 if(a.explanation.trim().length<10||a.explanation.length>4000)throw Error('Record the reviewed evidence and proposed resolution.');
 await ctx.db.patch(r._id,{disputeResolution:a.explanation.trim(),updatedAt:Date.now()});
 await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Review of assessment ${String(r._id).slice(-8)} (${r.state==='voided'?'withdrawn without payment':`£${(r.amountPence/100).toFixed(2)}`}): ${a.explanation.trim()} Collection remains paused. Please review the proposed resolution in your account.`});
}});
export const acceptResolution=mutation({args:{token:v.string(),...idArgs,expectedResolution:v.string()},handler:async(ctx,a)=>{
 const account=await accountForToken(ctx,a.token),r=await ctx.db.get(a.id);if(!account||!r||r.accountId!==account._id)throw Error('Charge access denied.');await ownedBooking(ctx,account,r.bookingId);
 if(!r.disputeResolution||r.disputeResolution!==a.expectedResolution)throw Error('The reviewed resolution changed; read it again before accepting.');
 if(r.disputeResolvedAt)return;
 await ctx.db.patch(r._id,{disputeResolvedAt:Date.now(),collectAfter:Date.now()+SECURITY_COLLECTION_NOTICE_HOURS*3600000,updatedAt:Date.now()});
 await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'renter',text:`I have reviewed and accept the resolution of assessment ${String(r._id).slice(-8)} (${r.state==='voided'?'withdrawn without payment':`£${(r.amountPence/100).toFixed(2)}`}): ${r.disputeResolution}. My statutory and bank dispute rights remain unchanged.`});
}});
export const evidence=query({args:{token:v.string(),...idArgs},handler:async(ctx,a)=>{
 await authorizePaymentRead(ctx,a.token);const r=await ctx.db.get(a.id);if(!r)throw Error('Assessment missing.');const b=await ctx.db.get(r.bookingId);if(!b||b.accountId!==r.accountId)throw Error('Rental account binding changed.');
 return {format:1,rentalId:b._id,assessmentId:r._id,kind:r.kind,amount:r.amountPence/100,reason:r.reason,createdAt:r.createdAt,
  acceptedAgreement:JSON.parse(r.consentSnapshot),explicitConsentRecordedAt:b.laterChargeConsentAt,cardSavedFromCheckout:b.savedCardSessionId,
  equipmentInspection:b.returnDecision?.inspection??[],pickedUpAt:b.pickedUpAt,returnedAt:b.actualReturnedAt,
  noticeAt:r.noticeAt,noticeRecipient:r.noticeEmail,noticeSubject:r.noticeSubject,noticeHtml:r.noticeHtml,
  earliestCollectionAt:r.collectAfter,attemptedAt:r.attemptedAt,paymentIntentId:r.intentId,confirmedPaid:(r.paidPence??0)/100,state:r.state,
  refund:{reason:r.refundReason??null,confirmedRefunded:(r.refundedPence??0)/100,receipt:r.refundReceipt??null,history:r.refundHistory??[]},
  netPaid:Math.max(0,(r.paidPence??0)-(r.refundedPence??0))/100,
  dispute:r.disputedAt?{at:r.disputedAt,reason:r.disputeReason,resolution:r.disputeResolution,customerAcceptedAt:r.disputeResolvedAt}:null,
  note:'Evidence supports review; it does not waive statutory rights or guarantee a bank dispute outcome.'};
}});
export const beginRefund=internalMutation({args:{...idArgs,token:v.string(),reason:v.string(),amountPence:v.number(),expectedBookingId:v.id('bookings'),expectedAccountId:v.id('accounts'),expectedIntentId:v.string(),expectedAttemptedAt:v.optional(v.number()),expectedReceiptAmount:v.optional(v.number()),expectedReceiptPayment:v.optional(v.string()),expectedRefundId:v.optional(v.string()),expectedApprovalId:v.optional(v.string()),expectedReceiptStatus:v.optional(v.string()),expectedNonce:v.number(),failedProof:v.optional(v.object({refundId:v.optional(v.string()),approvalId:v.optional(v.string()),transactionId:v.optional(v.string()),verifiedAt:v.number()}))},handler:async(ctx,a)=>{
 await authorizePaymentWrite(ctx,a.token,'securityChargeState.beginRefund');
 const r=await ctx.db.get(a.id);if(!r||r.state!=='paid'||!r.intentId||!r.paidPence)throw Error('Only a bank-confirmed paid assessment can be refunded.');
 const booking=await ctx.db.get(r.bookingId);
 if(!booking||booking.accountId!==r.accountId||r.bookingId!==a.expectedBookingId||r.accountId!==a.expectedAccountId||r.intentId!==a.expectedIntentId||r.refundReceipt?.attemptedAt!==a.expectedAttemptedAt||r.refundReceipt?.amountPence!==a.expectedReceiptAmount||r.refundReceipt?.paymentIntentId!==a.expectedReceiptPayment||r.refundReceipt?.stripeRefundId!==a.expectedRefundId||r.refundReceipt?.approvalRequestId!==a.expectedApprovalId||r.refundReceipt?.status!==a.expectedReceiptStatus||(r.refundNonce??0)!==a.expectedNonce)throw Error('The assessment refund changed. Reconcile it before retrying.');
 if(a.reason.trim().length<5||a.reason.length>4000)throw Error('Record the refund reason.');
 if((r.refundLeaseUntil??0)>Date.now())throw Error('This refund is already being reconciled.');
 if(r.refundReceipt&&r.refundReceipt.status!=='failed'){
  if(r.refundReason!==a.reason.trim())throw Error('Resume the saved refund reason and payment reference.');
  await ctx.db.patch(r._id,{refundLeaseUntil:Date.now()+120000});return {receipt:r.refundReceipt,nonce:r.refundNonce??1};
 }
 if(r.refundReceipt?.status==='failed'){
  const prior=r.refundReceipt,p=a.failedProof,now=Date.now();
  if(prior.paymentIntentId!==r.intentId)throw Error('The failed assessment refund payment changed. Reconcile it before retrying.');
  if(prior.stripeRefundId){
   if(p?.refundId!==prior.stripeRefundId||!validReturnedRefundBalance(p?.transactionId,p?.verifiedAt,now))throw Error('Returned funds are not confirmed in the Stripe balance. Reconcile this refund before retrying.');
  }else if(!prior.approvalRequestId||p?.approvalId!==prior.approvalRequestId||!Number.isSafeInteger(p?.verifiedAt)||p!.verifiedAt<now-120000||p!.verifiedAt>now+5000)throw Error('The failed assessment refund needs provider review before retrying.');
 }
 if(!Number.isSafeInteger(a.amountPence)||a.amountPence<=0||a.amountPence>r.paidPence-(r.refundedPence??0))throw Error('Refund exceeds the remaining confirmed fee payment.');
 if((r.refundHistory?.length??0)>=10)throw Error('Refund attempts require manual review.');
 const nonce=(r.refundNonce??0)+1,receipt={paymentIntentId:r.intentId,amountPence:a.amountPence,attemptedAt:Date.now(),status:'unknown' as const};
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 await ctx.db.patch(r._id,{refundNonce:nonce,refundReceipt:receipt,refundReason:a.reason.trim(),refundLeaseUntil:Date.now()+120000,refundHistory:r.refundReceipt?[...(r.refundHistory??[]),{...r.refundReceipt,...(a.failedProof?.transactionId?{failureBalanceTransactionId:a.failedProof.transactionId,failureBalanceVerifiedAt:a.failedProof.verifiedAt}:{})}]:r.refundHistory});await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);return {receipt,nonce};
}});
const refundReceipt=v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),status:v.union(v.literal('unknown'),v.literal('awaiting_approval'),v.literal('pending'),v.literal('succeeded'),v.literal('failed'))});
async function enqueueRefundNotice(ctx:any,charge:any,sequence:number,amountPence:number,cumulativePence:number,reason:string){
 const eventKey=`security-refund:${charge._id}:${sequence}`;
 const prior=await ctx.db.query('rental_security_refund_notices').withIndex('by_event',(q:any)=>q.eq('eventKey',eventKey)).first();
 if(prior)return prior._id;
 const now=Date.now(),noticeId=await ctx.db.insert('rental_security_refund_notices',{chargeId:charge._id,bookingId:charge.bookingId,accountId:charge.accountId,sequence,eventKey,amountPence,cumulativePence,reason,createdAt:now,status:'pending',attempts:0,nextAttemptAt:now});
 await ctx.scheduler.runAfter(0,internal.securityCharges.sendRefundNotice,{noticeId});
 return noticeId;
}
export const recordRefund=internalMutation({args:{...idArgs,receipt:refundReceipt,refundedPence:v.number()},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r||!r.refundReceipt||r.intentId!==a.receipt.paymentIntentId||r.refundReceipt.attemptedAt!==a.receipt.attemptedAt||r.refundReceipt.amountPence!==a.receipt.amountPence)throw Error('Refund receipt differs from the exact saved fee settlement.');
 if(r.refundReceipt.stripeRefundId&&r.refundReceipt.stripeRefundId!==a.receipt.stripeRefundId||r.refundReceipt.approvalRequestId&&r.refundReceipt.approvalRequestId!==a.receipt.approvalRequestId)throw Error('Refund provider identity differs from the saved reference.');
 if(!Number.isSafeInteger(a.refundedPence)||a.refundedPence<0||a.refundedPence>(r.paidPence??0))throw Error('Invalid fee refund receipt.');
 // A slower poll must not replace a terminal provider result with stale
 // pending evidence. A genuine failure after success remains reconcilable.
 if(r.refundReceipt.status==='failed'||r.refundReceipt.status==='succeeded'&&a.receipt.status!=='succeeded'&&a.receipt.status!=='failed')return r.refundReceipt;
 const previous=r.refundedPence??0,delta=a.refundedPence-previous;
 const count=(r.refundReconcileCount??0)+1,finished=['succeeded','failed'].includes(a.receipt.status);
 const refundNoticeSequence=delta>0?(r.refundNoticeSequence??0)+1:r.refundNoticeSequence;
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 await ctx.db.patch(r._id,{refundReceipt:a.receipt,refundedPence:a.refundedPence,refundLeaseUntil:undefined,updatedAt:Date.now(),refundReconcileCount:count,refundReconcileAt:finished||count>=12?undefined:Date.now()+Math.min(6*3600000,300000*2**Math.min(count,7)),...(delta>0?{refundNoticeSequence,refundEmailStatus:'queued' as const,refundEmailError:undefined}:{})});
 await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
 if(delta>0)await enqueueRefundNotice(ctx,r,refundNoticeSequence!,delta,a.refundedPence,r.refundReason??'Refund confirmed by Stripe.');
 if(delta!==0&&(r.kind==='late'||r.returnAssessment)){
  const b=await ctx.db.get(r.bookingId);
  if(b){const priorLate=latePaidContributionPence(r,(r.paidPence??0)-previous),nextLate=latePaidContributionPence(r,(r.paidPence??0)-a.refundedPence),net=Math.max(0,(b.lateFeePaidFromCard??0)-(priorLate-nextLate)/100);await ctx.db.patch(b._id,{lateFeePaidFromCard:net,lateFeeStatus:net>=(b.lateFeeAmount??0)?'paid':net>0?'partial':'refunded'});}
 }
 if(await ctx.db.get(r.accountId)){
  if(a.refundedPence>previous)await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Stripe confirmed £${((a.refundedPence-previous)/100).toFixed(2)} refunded to the original payment method for assessment ${String(r._id).slice(-8)}. Reason: ${r.refundReason}. This is a cash refund, not account credit.`});
  if(a.refundedPence<previous)await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Stripe revised the confirmed refund for assessment ${String(r._id).slice(-8)} to £${(a.refundedPence/100).toFixed(2)}. The bank receipt needs review; no new charge was requested.`});
 }
 // Refunds never restore the used automatic-collection allowance.
}});
export const byIntent=internalQuery({args:{paymentIntentId:v.string()},handler:(ctx,a)=>ctx.db.query('rental_security_charges').withIndex('by_intent',q=>q.eq('intentId',a.paymentIntentId)).unique()});
export const externalRefund=internalMutation({args:{...idArgs,refundedPence:v.number()},handler:async(ctx,a)=>{
 const r=await ctx.db.get(a.id);if(!r||r.state!=='paid'||!Number.isSafeInteger(a.refundedPence)||a.refundedPence<0||a.refundedPence>(r.paidPence??0))throw Error('Invalid bank-confirmed fee refund total.');
 const previous=r.refundedPence??0,delta=a.refundedPence-previous,refundNoticeSequence=delta>0?(r.refundNoticeSequence??0)+1:r.refundNoticeSequence;
 const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
 await ctx.db.patch(r._id,{refundedPence:a.refundedPence,updatedAt:Date.now(),...(delta>0?{refundNoticeSequence,refundEmailStatus:'queued' as const,refundEmailError:undefined}:{})});
 await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
 if(delta>0)await enqueueRefundNotice(ctx,r,refundNoticeSequence!,delta,a.refundedPence,r.refundReason??'Refund confirmed directly in Stripe.');
 if(delta!==0){const b=await ctx.db.get(r.bookingId);if(b&&(r.kind==='late'||r.returnAssessment)){const priorLate=latePaidContributionPence(r,(r.paidPence??0)-previous),nextLate=latePaidContributionPence(r,(r.paidPence??0)-a.refundedPence),net=Math.max(0,(b.lateFeePaidFromCard??0)-(priorLate-nextLate)/100);await ctx.db.patch(b._id,{lateFeePaidFromCard:net,lateFeeStatus:net>=(b.lateFeeAmount??0)?'paid':net>0?'partial':'refunded'});}
  if(delta>0&&await ctx.db.get(r.accountId))await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:'system',text:`Stripe confirmed £${(delta/100).toFixed(2)} refunded to the original payment method for assessment ${String(r._id).slice(-8)}. Reason: ${r.refundReason??'Refund confirmed directly in Stripe.'} This is a cash refund, not account credit.`});
 }
}});
export const refundNoticeContext=internalQuery({args:{noticeId:v.id('rental_security_refund_notices')},handler:async(ctx,{noticeId})=>{
 const notice=await ctx.db.get(noticeId);if(!notice)return null;const charge=await ctx.db.get(notice.chargeId),booking=await ctx.db.get(notice.bookingId),account=await ctx.db.get(notice.accountId);
 if(!charge||!booking||booking._id!==charge.bookingId||booking.accountId!==charge.accountId||account?._id!==charge.accountId)return {notice,invalid:true};
 return {notice,charge,booking,account};
}});
export const claimRefundNotice=internalMutation({args:{noticeId:v.id('rental_security_refund_notices')},handler:async(ctx,{noticeId})=>{
 const notice=await ctx.db.get(noticeId);if(!notice||notice.status==='sent'||notice.status==='failed'||notice.nextAttemptAt>Date.now()||(notice.status==='sending'&&(notice.leaseUntil??0)>Date.now())||notice.attempts>=8)return null;
 const now=Date.now();await ctx.db.patch(noticeId,{status:'sending',attempts:notice.attempts+1,leaseUntil:now+120000,nextAttemptAt:now+120000});
 const charge=await ctx.db.get(notice.chargeId);if(charge?.refundNoticeSequence===notice.sequence)await ctx.db.patch(charge._id,{refundEmailStatus:'sending',refundEmailError:undefined});
 return {...notice,status:'sending',attempts:notice.attempts+1};
}});
export const finishRefundNotice=internalMutation({args:{noticeId:v.id('rental_security_refund_notices'),sent:v.boolean(),recipient:v.optional(v.string()),subject:v.optional(v.string()),html:v.optional(v.string()),error:v.optional(v.string())},handler:async(ctx,a)=>{
 const notice=await ctx.db.get(a.noticeId);if(!notice||notice.status!=='sending')return;
 const now=Date.now(),finished=a.sent||notice.attempts>=8,status=a.sent?'sent':finished?'failed':'pending';
 const nextAttemptAt=status==='pending'?now+Math.min(6*3600000,60000*2**Math.min(notice.attempts-1,8)):now;
 await ctx.db.patch(notice._id,{status,nextAttemptAt,leaseUntil:undefined,...(a.sent?{sentAt:now,recipient:a.recipient,subject:a.subject,html:a.html,lastError:undefined}:{lastError:(a.error??'Refund email was not accepted by the mail service.').slice(0,500)})});
 const charge=await ctx.db.get(notice.chargeId);
 if(charge?.refundNoticeSequence===notice.sequence)await ctx.db.patch(charge._id,{refundEmailStatus:status==='pending'?'queued':status==='sent'?'sent':'failed',...(a.sent?{refundEmailAt:now,refundEmailError:undefined}:{refundEmailError:(a.error??'Refund email was not accepted by the mail service.').slice(0,500)})});
 if(finished&&!a.sent)await queueOwnerNotification(ctx,{eventKey:`security-refund-email-failure:${notice.eventKey}`,kind:'email_failure',accountId:notice.accountId,bookingId:notice.bookingId,title:'Assessment refund email needs attention',body:'Stripe confirmed a refund, but its email and updated statement could not be sent. The payment and chat record are unchanged.'});
}});
export const pendingRefundNotices=internalQuery({args:{},handler:async(ctx)=>{
 const now=Date.now(),pending=await ctx.db.query('rental_security_refund_notices').withIndex('by_status_due',(q:any)=>q.eq('status','pending').lte('nextAttemptAt',now)).take(25),expired=await ctx.db.query('rental_security_refund_notices').withIndex('by_status_due',(q:any)=>q.eq('status','sending').lte('nextAttemptAt',now)).take(25);
 return [...pending,...expired].map(row=>row._id);
}});

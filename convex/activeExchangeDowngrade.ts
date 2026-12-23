import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { boundedResponseText } from "./lib/boundedResponseText";
import { validExchangeHandoverTime } from "./lib/activeExchangeHandoverTime";
import { assertSettlementPlan } from "./rentalSwapState";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const equal=(left:any,right:any)=>JSON.stringify(canonical(left))===JSON.stringify(canonical(right));

export const prepare=internalMutation({args:{proposalId:v.id("active_exchange_proposals")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_PREPARE_ENABLED!=="enabled")throw Error("Active exchange downgrade is unavailable.");
  const proposal=await ctx.db.get(args.proposalId),booking=proposal&&await ctx.db.get(proposal.bookingId),account=proposal&&await ctx.db.get(proposal.accountId);
  const consent=await ctx.db.query("active_exchange_settlement_consents").withIndex("by_proposal",q=>q.eq("proposalId",args.proposalId)).unique(),manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",args.proposalId)).unique();
  const mapping=manager&&await ctx.db.get(manager.mappingId);
  if(!proposal||!booking||!account||account.blockedAt!=null||!await rentalOwnedByAccount(ctx,booking,account)||!consent||!manager||!mapping||proposal.status!=="accepted"||booking.status!=="active"||booking.activeExchangeProposalId!==proposal._id||booking.accountId!==account._id||booking.lineItems.length!==1||proposal.lineIndex!==0||booking.cancellationDecision||booking.returnDecision||consent.accountId!==account._id||consent.bookingId!==booking._id||consent.quoteSnapshot!==proposal.quoteSnapshot||consent.deltaPence!==proposal.quote?.deltaPence||!Number.isSafeInteger(consent.deltaPence)||consent.deltaPence>=0||manager.bookingId!==booking._id||manager.state!=="confirmed"||!manager.fingerprint||mapping.bookingId!==booking._id||mapping.proposalId!==proposal._id||mapping.bookingRevision!==booking.rmv2Revision||mapping.quoteSnapshot!==proposal.quoteSnapshot)throw Error("Active exchange downgrade needs review.");
  if(consent.proposalId!==proposal._id||manager.proposalId!==proposal._id||manager.handoverState==="review"||proposal.interestAcknowledgement?.quoteSnapshot!==proposal.quoteSnapshot||proposal.interestAcknowledgement?.acknowledgedAt!==proposal.acceptedAt||proposal.interestAcknowledgement?.deltaPence!==consent.deltaPence)throw Error("Active exchange downgrade needs review.");
  const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(1);if(refunds.length)throw Error("Active exchange downgrade funding needs review.");
  const plan=proposal.settlementPlan,change=plan?.changes?.[0],identity={version:1,lines:[{lineIndex:0,lineInstanceId:proposal.replacementLineInstanceId}]};
  if(!plan||plan.changes?.length!==1||!change?.newLine||!equal({...change.newLine,lineInstanceId:proposal.replacementLineInstanceId},proposal.newLine)||!equal(plan.replacementIdentity,identity))throw Error("Active exchange downgrade needs review.");
  assertSettlementPlan({...proposal,newLine:change.newLine,replacementIdentity:identity},booking,plan);
  const refundPence=plan.adjustmentTotals?.cardRefundPence,creditRestoredPence=plan.adjustmentTotals?.accountCreditRestoredPence;
  if(!Number.isSafeInteger(refundPence)||refundPence!==-consent.deltaPence||!Number.isSafeInteger(creditRestoredPence)||creditRestoredPence!==consent.restoredPence||plan.adjustmentTotals?.cardChargePence!==0||plan.adjustmentTotals?.accountCreditAppliedPence)throw Error("Active exchange downgrade funding needs review.");
  const ledger=booking.itemPaymentLedger,oldFunding=booking.checkoutLineFunding?.[0],nextFunding=plan.nextAllFunding?.[0],line=booking.lineItems[0];
  if(booking.itemPaymentLedgerVersion!==1||!Array.isArray(ledger)||ledger.length!==1||!Array.isArray(ledger[0].sources)||String(ledger[0].listingId)!==String(line.listingId)||ledger[0].qty!==line.qty||!oldFunding||!nextFunding||String(oldFunding.listingId)!==String(line.listingId)||!Number.isFinite(oldFunding.card)||!Number.isFinite(nextFunding.card)||!Number.isSafeInteger(Math.round(oldFunding.card*100))||!Number.isSafeInteger(Math.round(nextFunding.card*100)))throw Error("Active exchange downgrade funding needs review.");
  const sources=ledger[0].sources;if(oldFunding.card<0||nextFunding.card<0||Math.abs(oldFunding.card*100-Math.round(oldFunding.card*100))>1e-7||Math.abs(nextFunding.card*100-Math.round(nextFunding.card*100))>1e-7||sources.some(row=>!/^pi_[A-Za-z0-9]+$/.test(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0)||new Set(sources.map(row=>row.paymentIntentId)).size!==sources.length||sources.reduce((sum,row)=>sum+row.amountPence,0)!==Math.round(oldFunding.card*100)||Math.round(oldFunding.card*100)-Math.round(nextFunding.card*100)!==refundPence)throw Error("Active exchange downgrade funding needs review.");
  let remaining=refundPence;const refundSources:Array<{paymentIntentId:string;amountPence:number}>=[];
  for(const source of [...sources].reverse()){const amountPence=Math.min(remaining,source.amountPence);if(amountPence)refundSources.push({paymentIntentId:source.paymentIntentId,amountPence});remaining-=amountPence;}
  if(remaining!==0)throw Error("Active exchange downgrade funding needs review.");
  const expected={proposalId:proposal._id,bookingId:booking._id,accountId:account._id,bookingRevision:mapping.bookingRevision,consentId:consent._id,quoteSnapshot:proposal.quoteSnapshot,planSnapshot:JSON.stringify(canonical(plan)),refundPence,refundSources,creditRestoredPence,state:"prepared" as const};
  const previous=await ctx.db.query("active_exchange_downgrade_operations").withIndex("by_proposal",q=>q.eq("proposalId",proposal._id)).unique();
  if(previous){const {_id,_creationTime,createdAt,handoverReceipt,refundIntent,managerDecision,refundAttempts,...saved}=previous;if(!equal(saved,expected))throw Error("Active exchange downgrade request changed.");return {id:_id,replayed:true};}
  const id=await ctx.db.insert("active_exchange_downgrade_operations",{...expected,createdAt:Date.now()});return {id,replayed:false};
}});

// Only a digest crosses into Manager; the ordered payment identifiers stay on the website.
export async function fundingCommitment(operation:any,booking:any,mapping:any){
  const line=booking.lineItems?.[0],ledger=booking.itemPaymentLedger?.[0],funding=booking.checkoutLineFunding?.[0],sources=operation.refundSources;
  if(booking.lineItems?.length!==1||booking.itemPaymentLedgerVersion!==1||!line||typeof line.lineInstanceId!=="string"||!line.lineInstanceId||!ledger||!funding||String(ledger.listingId)!==String(line.listingId)||ledger.qty!==line.qty||!Array.isArray(ledger.sources)||!Array.isArray(sources)||!sources.length||!Number.isFinite(funding.card)||Math.abs(funding.card*100-Math.round(funding.card*100))>1e-7||!Number.isSafeInteger(operation.refundPence)||operation.refundPence<=0||ledger.sources.some((row:any)=>!/^pi_[A-Za-z0-9]+$/.test(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0)||new Set(ledger.sources.map((row:any)=>row.paymentIntentId)).size!==ledger.sources.length||ledger.sources.reduce((sum:number,row:any)=>sum+row.amountPence,0)!==Math.round(funding.card*100))throw Error("Downgrade funding needs review.");
  let remaining=operation.refundPence;const allocations:any[]=[];for(const source of [...ledger.sources].reverse()){const amountPence=Math.min(remaining,source.amountPence);if(amountPence)allocations.push({paymentIntentId:source.paymentIntentId,amountPence});remaining-=amountPence;}
  if(remaining!==0||!equal(allocations,sources)||!operation.handoverReceipt||!operation.refundIntent||!equal(operation.refundIntent.sources,sources)||operation.refundIntent.amountPence!==operation.refundPence)throw Error("Downgrade funding needs review.");
  const payload=JSON.stringify(canonical({version:1,domain:"dbcinema-active-exchange-downgrade-funding",bookingId:String(operation.bookingId),accountId:String(operation.accountId),bookingRevision:operation.bookingRevision,lineInstanceId:line.lineInstanceId,listingId:String(line.listingId),quantity:line.qty,requestId:mapping.managerRequestId,quoteSnapshot:operation.quoteSnapshot,handoverReceipt:operation.handoverReceipt,refundKey:operation.refundIntent.key,refundPence:operation.refundPence,creditRestoredPence:operation.creditRestoredPence,originalCardPence:Math.round(funding.card*100),originalSources:ledger.sources,sources}));
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload));return `sha256:${Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")}`;
}

async function current(ctx:any,id:any){
  const operation=await ctx.db.get(id),proposal=operation&&await ctx.db.get(operation.proposalId),booking=operation&&await ctx.db.get(operation.bookingId),account=operation&&await ctx.db.get(operation.accountId),consent=operation&&await ctx.db.get(operation.consentId),manager=operation&&await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",(q:any)=>q.eq("proposalId",operation.proposalId)).unique(),mapping=manager&&await ctx.db.get(manager.mappingId);
  if(!operation||operation.state!=="prepared"||!proposal||!booking||!account||account.blockedAt!=null||!await rentalOwnedByAccount(ctx,booking,account)||!consent||!manager||!mapping||proposal.status!=="accepted"||booking.status!=="active"||booking.accountId!==account._id||booking.activeExchangeProposalId!==proposal._id||booking.rmv2Revision!==operation.bookingRevision||proposal.quoteSnapshot!==operation.quoteSnapshot||JSON.stringify(canonical(proposal.settlementPlan))!==operation.planSnapshot||consent.proposalId!==proposal._id||consent.accountId!==account._id||consent.bookingId!==booking._id||consent.quoteSnapshot!==operation.quoteSnapshot||consent.deltaPence!==-operation.refundPence||consent.restoredPence!==operation.creditRestoredPence||manager.proposalId!==proposal._id||manager.bookingId!==booking._id||manager.state!=="confirmed"||manager.handoverState==="review"||mapping.proposalId!==proposal._id||mapping.bookingId!==booking._id||mapping.bookingRevision!==operation.bookingRevision||mapping.quoteSnapshot!==operation.quoteSnapshot||!mapping.lineWindows)throw Error("Active exchange downgrade handover needs review.");
  if(operation.handoverReceipt){
    let receipt:any;try{receipt=JSON.parse(operation.handoverReceipt);}catch{}
    if(!receipt||receipt.requestId!==mapping.managerRequestId||receipt.bookingId!==String(booking._id)||receipt.bookingRevision!==operation.bookingRevision||
       receipt.quoteFingerprint!==operation.quoteSnapshot||receipt.replacementLineInstanceId!==proposal.replacementLineInstanceId||
       !validExchangeHandoverTime(proposal,mapping,receipt.occurredAt))throw Error("Active exchange downgrade handover needs review.");
  }
  if(operation.managerDecision){let decision:any;try{decision=JSON.parse(operation.managerDecision);}catch{throw Error("Downgrade funding needs review.");}if(decision.fundingCommitment!==await fundingCommitment(operation,booking,mapping))throw Error("Downgrade funding needs review.");}
  return {operation,proposal,booking,mapping,manager};
}

async function fundingEvidenceSnapshot(ctx:any,id:any,allowStarted=false){
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_FUNDING_ATTEST_ENABLED!=="enabled")throw Error("Downgrade funding attestation is unavailable.");
  const {operation,booking,mapping}=await current(ctx,id),account=await ctx.db.get(operation.accountId);
  const source=operation.refundSources?.[0],ledger=booking.itemPaymentLedger?.[0];
  const original=ledger?.sources?.find((row:any)=>row.paymentIntentId===source?.paymentIntentId);
  const attempt=operation.refundAttempts?.[0];
  const safeStarted=allowStarted&&operation.refundAttempts?.length===1&&attempt?.status==="unknown"&&!attempt.stripeRefundId&&!attempt.approvalRequestId&&attempt.paymentIntentId===source?.paymentIntentId&&attempt.amountPence===source?.amountPence;
  if(!operation.managerDecision||operation.refundSources.length!==1||(operation.refundAttempts&&!safeStarted)||!account||
     !/^cus_[A-Za-z0-9]+$/.test(account.stripeCustomerId??"")||
     !/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(booking.stripeCheckoutSessionId??"")||
     booking.stripePaymentIntentId!==source?.paymentIntentId||booking.checkoutPaymentStatus!=="paid"||
     booking.checkoutPaymentCurrency?.toLowerCase()!=="gbp"||!Number.isSafeInteger(booking.checkoutPaymentAmountPence)||
     !Number.isSafeInteger(booking.rentalPaidPence)||booking.rentalPaidPence<=0||
     !original||!Number.isSafeInteger(original.amountPence)||original.amountPence>booking.rentalPaidPence||
     booking.rentalPaidPence>booking.checkoutPaymentAmountPence)throw Error("The original downgrade funding needs review.");
  return JSON.stringify(canonical({version:1,operationId:String(operation._id),bookingId:String(booking._id),accountId:String(account._id),
    fundingCommitment:await fundingCommitment(operation,booking,mapping),sessionId:booking.stripeCheckoutSessionId,
    paymentIntentId:source.paymentIntentId,customerId:account.stripeCustomerId,checkoutAmountPence:booking.checkoutPaymentAmountPence,
    rentalPaidPence:booking.rentalPaidPence,sourceAmountPence:original.amountPence,requestedPence:source.amountPence}));
}
export const fundingAttestationSnapshot=internalQuery({args:{id:v.id("active_exchange_downgrade_operations"),allowStarted:v.optional(v.boolean())},handler:async(ctx,{id,allowStarted}):Promise<string>=>fundingEvidenceSnapshot(ctx,id,allowStarted===true)});

// Read-only input for the provider-verified conversion proof. No client-supplied
// receipt, amount or stock revision is accepted at this boundary.
export async function conversionContext(ctx:any,id:Id<"active_exchange_downgrade_operations">){
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED!=="enabled")throw Error("Downgrade proof preparation is unavailable.");
  const {operation,proposal,booking,mapping,manager}=await current(ctx,id);
  const attempt=operation.refundAttempts?.[0],source=operation.refundSources[0];
  const execution=await ctx.db.query("active_exchange_downgrade_manager_execution").withIndex("by_operation_source",(q:any)=>q.eq("operationId",id).eq("sourceIndex",0)).unique();
  const conflict=await ctx.db.query("active_exchange_downgrade_conflicts").withIndex("by_operation",(q:any)=>q.eq("operationId",id)).unique();
  const account:any=await ctx.db.get(operation.accountId);
  const original=booking.itemPaymentLedger?.[0]?.sources?.[0];
  const funding=booking.checkoutLineFunding?.[0];
  if(conflict||!execution||execution.needsReview||!account||!manager.fingerprint||!operation.managerDecision||!operation.handoverReceipt||
    operation.refundSources.length!==1||operation.refundAttempts?.length!==1||operation.creditRestoredPence!==0||
    booking.lineItems.length!==1||booking.itemPaymentLedger?.length!==1||booking.itemPaymentLedger[0].sources.length!==1||
    proposal.lineIndex!==0||!mapping.lineWindows||mapping.lineWindows.length!==1||
    mapping.oldItems.some((old:any)=>mapping.newItems.some((next:any)=>next.start===mapping.exchangeAt&&next.itemId===old.itemId))||
    !validExchangeHandoverTime(proposal,mapping,JSON.parse(operation.handoverReceipt).occurredAt)||
    !source||!attempt||attempt.status!=="succeeded"||!/^re_[A-Za-z0-9]+$/.test(attempt.stripeRefundId??"")||
    attempt.paymentIntentId!==source.paymentIntentId||attempt.amountPence!==source.amountPence||source.amountPence!==operation.refundPence||
    !original||original.paymentIntentId!==source.paymentIntentId||!funding||Math.round(funding.card*100)!==original.amountPence||
    booking.stripePaymentIntentId!==source.paymentIntentId||booking.checkoutPaymentStatus!=="paid"||booking.checkoutPaymentCurrency?.toLowerCase()!=="gbp"||
    !Number.isSafeInteger(booking.checkoutPaymentAmountPence)||!Number.isSafeInteger(booking.rentalPaidPence)||
    !/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(booking.stripeCheckoutSessionId??"")||!/^cus_[A-Za-z0-9]+$/.test(account.stripeCustomerId??""))throw Error("Downgrade proof needs review.");
  const decision=JSON.parse(operation.managerDecision),executed=JSON.parse(execution.executionReceipt);
  if(decision.requestId!==mapping.managerRequestId||decision.fingerprint!==manager.fingerprint||!/^sha256:[a-f0-9]{64}$/.test(decision.fundingCommitment??"")||
    executed.version!==2||executed.fundingVersion!==1||executed.fundingCommitment!==decision.fundingCommitment||
    executed.requestId!==mapping.managerRequestId||executed.fingerprint!==manager.fingerprint||executed.decisionReceipt!==operation.managerDecision||executed.executionKey!==`${operation.refundIntent?.key}-0`)throw Error("Downgrade proof needs review.");
  return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint,bookingId:String(booking._id),bookingRevision:operation.bookingRevision,
    decisionReceipt:operation.managerDecision,executionReceipt:execution.executionReceipt,quoteFingerprint:operation.quoteSnapshot,
    handoverReceipt:operation.handoverReceipt,operationId:String(operation._id),refundId:attempt.stripeRefundId!,paymentIntentId:source.paymentIntentId,
    amountPence:source.amountPence,sessionId:booking.stripeCheckoutSessionId!,customerId:account.stripeCustomerId!,
    checkoutAmountPence:booking.checkoutPaymentAmountPence!,rentalPaidPence:booking.rentalPaidPence!,sourceAmountPence:original.amountPence,
    windows:mapping.newItems.map((row:any)=>({managerItemId:row.itemId,start:row.start,end:row.returnAt+3600000,quantity:row.quantity})),
    idempotencyKey:`${operation.refundIntent?.key}-0`};
}

export const conversionProofContext=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,{id})=>conversionContext(ctx,id)});;
export const recordFundingAttestation=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),snapshot:v.string(),fingerprint:v.string(),evidence:v.string(),observedAt:v.number(),allowStarted:v.optional(v.boolean())},handler:async(ctx,args)=>{
  if(await fundingEvidenceSnapshot(ctx,args.id,args.allowStarted===true)!==args.snapshot||!/^sha256:[0-9a-f]{64}$/.test(args.fingerprint)||!Number.isSafeInteger(args.observedAt)||args.observedAt<=0||args.observedAt>Date.now()||Date.now()-args.observedAt>60000||args.evidence.length>8192)throw Error("Downgrade funding evidence changed.");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(args.evidence));if(args.fingerprint!==`sha256:${Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")}`)throw Error("Downgrade funding evidence changed.");
  let evidence:any;try{evidence=JSON.parse(args.evidence);}catch{throw Error("Downgrade funding evidence changed.");}
  if(evidence.version!==1||evidence.snapshot!==args.snapshot||evidence.observedAt!==args.observedAt)throw Error("Downgrade funding evidence changed.");
  const rows=await ctx.db.query("active_exchange_funding_evidence").withIndex("by_operation",q=>q.eq("operationId",args.id)).take(2);
  if(rows.length>1)throw Error("Downgrade funding evidence needs review.");
  if(rows[0]){if(rows[0].snapshot!==args.snapshot||rows[0].observedAt>args.observedAt||rows[0].observedAt===args.observedAt&&rows[0].fingerprint!==args.fingerprint)throw Error("Downgrade funding evidence changed.");await ctx.db.patch(rows[0]._id,{fingerprint:args.fingerprint,evidence:args.evidence,observedAt:args.observedAt});return rows[0]._id;}
  return await ctx.db.insert("active_exchange_funding_evidence",{operationId:args.id,snapshot:args.snapshot,fingerprint:args.fingerprint,evidence:args.evidence,observedAt:args.observedAt});
}});
export const handoverRequest=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,args)=>{if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_HANDOVER_ENABLED!=="enabled")throw Error("Active exchange downgrade handover is unavailable.");const {mapping,manager}=await current(ctx,args.id);if(!manager.fingerprint)throw Error("Active exchange downgrade handover needs review.");return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint};}});
export const recordHandover=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),response:v.any()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_HANDOVER_ENABLED!=="enabled")throw Error("Active exchange downgrade handover is unavailable.");
  const {operation,proposal,booking,mapping}=await current(ctx,args.id),response=args.response;let receipt:any;try{receipt=JSON.parse(response?.receipt);}catch{throw Error("Active exchange downgrade handover needs review.");}
  const line=mapping.lineWindows[proposal.lineIndex],expected=line?.newItems.filter((item:any)=>item.start===mapping.exchangeAt).map((item:any)=>({itemId:item.itemId,start:item.start,end:item.returnAt+3600000,quantity:item.quantity}));
  if(response.requestId!==mapping.managerRequestId||response.bookingId!==String(booking._id)||response.bookingRevision!==operation.bookingRevision||response.quoteFingerprint!==operation.quoteSnapshot||response.paymentVerified!==false||response.stockReleased!==false||receipt.version!==1||receipt.requestId!==mapping.managerRequestId||receipt.bookingId!==String(booking._id)||receipt.bookingRevision!==operation.bookingRevision||receipt.quoteFingerprint!==operation.quoteSnapshot||receipt.replacementLineInstanceId!==proposal.replacementLineInstanceId||line?.replacementLineInstanceId!==proposal.replacementLineInstanceId||!expected?.length||!equal(receipt.items,expected)||!receipt.eventId||!receipt.actorIssuer||!receipt.actorSubject||!validExchangeHandoverTime(proposal,mapping,receipt.occurredAt))throw Error("Active exchange downgrade handover needs review.");
  if(operation.handoverReceipt){if(operation.handoverReceipt!==response.receipt)throw Error("Active exchange downgrade handover changed.");return {recorded:true,replayed:true};}
  await ctx.db.patch(operation._id,{handoverReceipt:response.receipt});return {recorded:true,replayed:false};
}});
export const fetchHandover=internalAction({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,args):Promise<{recorded:boolean;replayed:boolean}>=>{
  const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_HANDOVER_READ_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_HANDOVER_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base))throw Error("Active exchange downgrade handover is unavailable.");
  const input=await ctx.runQuery((internal as any).activeExchangeDowngrade.handoverRequest,args),response=await fetch(`${new URL(base).origin}/dbcinema/active-exchange-handover`,{method:"POST",headers:{"content-type":"application/json","x-exchange-read-capability":secret},body:JSON.stringify(input),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Active exchange downgrade handover could not be verified.");let text:string;try{text=await boundedResponseText(response,65536);}catch{throw Error("Active exchange downgrade handover could not be verified.");}let payload:any;try{payload=JSON.parse(text);}catch{throw Error("Active exchange downgrade handover could not be verified.");}
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.recordHandover,{id:args.id,response:payload});
}});

export const planRefund=internalMutation({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_REFUND_INTENT_ENABLED!=="enabled")throw Error("Active exchange downgrade refund is unavailable.");
  const {operation,proposal,booking}=await current(ctx,args.id);
  const refundSources: Array<{paymentIntentId:string;amountPence:number}> = operation.refundSources;
  if(!operation.handoverReceipt||!Number.isSafeInteger(operation.refundPence)||operation.refundPence<=0||!refundSources.length||refundSources.some(row=>!/^pi_[A-Za-z0-9]+$/.test(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0)||new Set(refundSources.map(row=>row.paymentIntentId)).size!==refundSources.length||refundSources.reduce((sum,row)=>sum+row.amountPence,0)!==operation.refundPence)throw Error("Active exchange downgrade refund needs review.");
  const ledger=booking.itemPaymentLedger?.[0],funding=booking.checkoutLineFunding?.[0],line=booking.lineItems?.[0];
  if(booking.lineItems?.length!==1||booking.itemPaymentLedgerVersion!==1||!ledger||!funding||String(ledger.listingId)!==String(line?.listingId)||ledger.qty!==line.qty||!Array.isArray(ledger.sources)||ledger.sources.some((row:{paymentIntentId:string;amountPence:number})=>!/^pi_[A-Za-z0-9]+$/.test(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0)||new Set(ledger.sources.map((row:{paymentIntentId:string;amountPence:number})=>row.paymentIntentId)).size!==ledger.sources.length||!Number.isFinite(funding.card)||ledger.sources.reduce((sum:number,row:{paymentIntentId:string;amountPence:number})=>sum+row.amountPence,0)!==Math.round(funding.card*100)||refundSources.some(row=>!ledger.sources.some((source:{paymentIntentId:string;amountPence:number})=>source.paymentIntentId===row.paymentIntentId&&source.amountPence>=row.amountPence)))throw Error("Active exchange downgrade refund needs review.");
  let remaining=operation.refundPence;const allocations:Array<{paymentIntentId:string;amountPence:number}>=[];for(const source of [...ledger.sources].reverse()){const amountPence=Math.min(remaining,source.amountPence);if(amountPence)allocations.push({paymentIntentId:source.paymentIntentId,amountPence});remaining-=amountPence;}if(remaining!==0||!equal(allocations,operation.refundSources))throw Error("Active exchange downgrade refund needs review.");
  const existingRefunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(1);if(existingRefunds.length)throw Error("Active exchange downgrade refund needs review.");
  const expected={key:`active-exchange-downgrade-${proposal._id}`,amountPence:operation.refundPence,sources:operation.refundSources};
  if(operation.refundIntent){const {createdAt,...saved}=operation.refundIntent;if(!equal(saved,expected))throw Error("Active exchange downgrade refund intent changed.");return {prepared:true,replayed:true,refundInitiated:false as const};}
  await ctx.db.patch(operation._id,{refundIntent:{...expected,createdAt:Date.now()}});return {prepared:true,replayed:false,refundInitiated:false as const};
}});

export const decisionRequest=internalQuery({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_DECISION_SITE_ENABLED!=="enabled")throw Error("Active exchange downgrade decision is unavailable.");
  const {operation,mapping}=await current(ctx,args.id),manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique();
  if(!operation.handoverReceipt||!operation.refundIntent||!manager?.fingerprint||operation.refundIntent.amountPence!==operation.refundPence||!equal(operation.refundIntent.sources,operation.refundSources))throw Error("Active exchange downgrade decision needs review.");
  const booking=await ctx.db.get(operation.bookingId);if(!booking)throw Error("Downgrade funding needs review.");
  return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint,intentKey:operation.refundIntent.key,refundPence:operation.refundPence,fundingCommitment:await fundingCommitment(operation,booking,mapping)};
}});
export const recordDecision=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),response:v.any()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_DECISION_SITE_ENABLED!=="enabled")throw Error("Active exchange downgrade decision is unavailable.");
  const {operation,booking,mapping}=await current(ctx,args.id),manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique();let receipt:any;try{receipt=JSON.parse(args.response?.receipt);}catch{throw Error("Active exchange downgrade decision needs review.");}
  if(!manager?.fingerprint||!operation.refundIntent||!operation.handoverReceipt||args.response.refundInitiated!==false||receipt.version!==1||receipt.kind!=="active_exchange_downgrade_fence"||receipt.requestId!==mapping.managerRequestId||receipt.fingerprint!==manager.fingerprint||receipt.intentKey!==operation.refundIntent.key||receipt.refundPence!==operation.refundPence||receipt.fundingCommitment!==await fundingCommitment(operation,booking,mapping)||receipt.bookingId!==String(booking._id)||receipt.bookingRevision!==operation.bookingRevision||receipt.quoteFingerprint!==operation.quoteSnapshot||receipt.handoverReceipt!==operation.handoverReceipt)throw Error("Active exchange downgrade decision needs review.");
  if(operation.managerDecision){if(operation.managerDecision!==args.response.receipt)throw Error("Active exchange downgrade decision changed.");return {recorded:true,replayed:true};}
  await ctx.db.patch(operation._id,{managerDecision:args.response.receipt});return {recorded:true,replayed:false};
}});
export const fetchDecision=internalAction({args:{id:v.id("active_exchange_downgrade_operations")},handler:async(ctx,args):Promise<{recorded:boolean;replayed:boolean}>=>{
  const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_DECISION_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_DECISION_SITE_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base))throw Error("Active exchange downgrade decision is unavailable.");
  const input=await ctx.runQuery((internal as any).activeExchangeDowngrade.decisionRequest,args),response=await fetch(`${new URL(base).origin}/dbcinema/active-exchange-downgrade-decision`,{method:"POST",headers:{"content-type":"application/json","x-exchange-decision-capability":secret},body:JSON.stringify(input),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Active exchange downgrade decision could not be verified.");let text:string;try{text=await boundedResponseText(response,65536);}catch{throw Error("Active exchange downgrade decision could not be verified.");}let payload:any;try{payload=JSON.parse(text);}catch{throw Error("Active exchange downgrade decision could not be verified.");}
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.recordDecision,{id:args.id,response:payload});
}});

async function prepareAttemptInTransaction(ctx:MutationCtx,args:{id:Id<"active_exchange_downgrade_operations">;sourceIndex:number}){
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATTEMPT_PLAN_ENABLED!=="enabled")throw Error("Downgrade attempt preparation is unavailable.");
  const {operation,booking}=await current(ctx,args.id),index=args.sourceIndex,intent=operation.refundIntent;
  const sources:Array<{paymentIntentId:string;amountPence:number}>=operation.refundSources;
  if(!Number.isSafeInteger(index)||index<0||index>=sources.length||!operation.handoverReceipt||!operation.managerDecision||!intent||intent.key!==`active-exchange-downgrade-${operation.proposalId}`||intent.amountPence!==operation.refundPence||!equal(intent.sources,sources)||sources.reduce((sum,row)=>sum+row.amountPence,0)!==operation.refundPence||new Set(sources.map(row=>row.paymentIntentId)).size!==sources.length)throw Error("Downgrade attempt needs review.");
  let decision:any;try{decision=JSON.parse(operation.managerDecision);}catch{throw Error("Downgrade attempt needs review.");}
  if(decision.version!==1||decision.kind!=="active_exchange_downgrade_fence"||decision.bookingId!==String(booking._id)||decision.bookingRevision!==operation.bookingRevision||decision.intentKey!==intent.key||decision.quoteFingerprint!==operation.quoteSnapshot||decision.refundPence!==operation.refundPence||decision.handoverReceipt!==operation.handoverReceipt)throw Error("Downgrade attempt needs review.");
  const ledger=booking.itemPaymentLedger?.[0],funding=booking.checkoutLineFunding?.[0],line=booking.lineItems?.[0],source=sources[index];
  if(booking.lineItems?.length!==1||booking.itemPaymentLedgerVersion!==1||!ledger||!funding||String(ledger.listingId)!==String(line?.listingId)||ledger.qty!==line.qty||!Array.isArray(ledger.sources)||!Number.isFinite(funding.card)||ledger.sources.reduce((sum:number,row:{amountPence:number})=>sum+row.amountPence,0)!==Math.round(funding.card*100)||!/^pi_[A-Za-z0-9]+$/.test(source.paymentIntentId)||!Number.isSafeInteger(source.amountPence)||source.amountPence<=0||!ledger.sources.some((row:{paymentIntentId:string;amountPence:number})=>row.paymentIntentId===source.paymentIntentId&&row.amountPence>=source.amountPence))throw Error("Downgrade attempt needs review.");
  if(ledger.sources.some((row:{paymentIntentId:string;amountPence:number})=>!/^pi_[A-Za-z0-9]+$/.test(row.paymentIntentId)||!Number.isSafeInteger(row.amountPence)||row.amountPence<=0)||new Set(ledger.sources.map((row:{paymentIntentId:string})=>row.paymentIntentId)).size!==ledger.sources.length)throw Error("Downgrade attempt needs review.");
  let remaining=operation.refundPence;const allocation:Array<{paymentIntentId:string;amountPence:number}>=[];for(const row of [...ledger.sources].reverse()){const amountPence=Math.min(remaining,row.amountPence);if(amountPence)allocation.push({paymentIntentId:row.paymentIntentId,amountPence});remaining-=amountPence;}if(remaining!==0||!equal(allocation,sources))throw Error("Downgrade attempt needs review.");
  const expected={operationId:operation._id,sourceIndex:index,paymentIntentId:source.paymentIntentId,amountPence:source.amountPence,idempotencyKey:`${intent.key}-${index}`,quoteSnapshot:operation.quoteSnapshot,managerDecision:operation.managerDecision};
  const existingRefunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(1);if(existingRefunds.length)throw Error("Downgrade attempt needs review.");
  const previous=await ctx.db.query("active_exchange_downgrade_attempt_plans").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",index)).unique();
  if(previous){const {_id,_creationTime,createdAt,...saved}=previous;if(!equal(saved,expected))throw Error("Downgrade attempt changed.");return {id:_id,replayed:true,refundInitiated:false as const};}
  const id=await ctx.db.insert("active_exchange_downgrade_attempt_plans",{...expected,createdAt:Date.now()});return {id,replayed:false,refundInitiated:false as const};
}
export const prepareAttempt=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:prepareAttemptInTransaction});

export const prepareAttemptWithManager=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<{id:any;replayed:boolean;refundInitiated:false}>=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATTEMPT_PLAN_ENABLED!=="enabled")throw Error("Downgrade attempt preparation is unavailable.");
  await ctx.runAction((internal as any).activeExchangeDowngrade.fetchDecision,{id:args.id});
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.prepareAttempt,args);
}});

export const armAttempt=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATTEMPT_ARM_ENABLED!=="enabled"||process.env.ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED!=="enabled")throw Error("Downgrade execution is unavailable.");
  const plan=await prepareAttemptInTransaction(ctx,args),operation=await ctx.db.get(args.id);
  if(!operation||operation.refundSources.length!==1||args.sourceIndex!==0)throw Error("Downgrade execution needs review.");
  const managerExecution=await ctx.db.query("active_exchange_downgrade_manager_execution").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",args.sourceIndex)).unique();
  const conflict=await ctx.db.query("active_exchange_downgrade_conflicts").withIndex("by_operation",q=>q.eq("operationId",operation._id)).unique();
  if(!managerExecution||managerExecution.needsReview||conflict)throw Error("Downgrade execution needs review.");
  const storedPlan=await ctx.db.get(plan.id);let execution:any,decision:any;try{execution=JSON.parse(managerExecution.executionReceipt);decision=JSON.parse(operation.managerDecision??"");}catch{throw Error("Downgrade execution needs review.");}
  if(!storedPlan||execution.version!==2||execution.kind!=="active_exchange_downgrade_execution"||execution.requestId!==decision.requestId||execution.fingerprint!==decision.fingerprint||execution.executionKey!==storedPlan.idempotencyKey||execution.fundingVersion!==1||execution.fundingCommitment!==decision.fundingCommitment||execution.decisionReceipt!==operation.managerDecision||!Number.isSafeInteger(execution.recordedAt)||execution.recordedAt<=0)throw Error("Downgrade execution needs review.");
  const source=operation.refundSources[0];
  if(operation.refundAttempts){const attempt=operation.refundAttempts[0];if(operation.refundAttempts.length!==1||!attempt||attempt.paymentIntentId!==source.paymentIntentId||attempt.amountPence!==source.amountPence)throw Error("Downgrade execution needs review.");return {planId:plan.id,attempt,replayed:true,refundInitiated:false as const};}
  const attempt={...source,attemptedAt:Date.now(),status:"unknown" as const};
  await ctx.db.patch(args.id,{refundAttempts:[attempt]});
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_ENABLED==="enabled"&&process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECONCILE_RETRY_ENABLED==="enabled")await ctx.scheduler.runAfter(0,(internal as any).activeExchangeDowngradeRetry.enqueue,args);
  return {planId:plan.id,attempt,replayed:false,refundInitiated:false as const};
}});
export const armAttemptWithManager=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<any>=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_ATTEMPT_ARM_ENABLED!=="enabled"||process.env.ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED!=="enabled")throw Error("Downgrade execution is unavailable.");
  const decision:any=await ctx.runAction((internal as any).activeExchangeDowngrade.fetchManagerExecution,args);
  if(!decision?.recorded||decision.needsReview||decision.providerCallAllowed!==false)throw Error("Downgrade execution needs review.");
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.armAttempt,args);
}});

export const managerExecutionRequest=internalQuery({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_MANAGER_EXECUTION_ENABLED!=="enabled")throw Error("Downgrade manager decision is unavailable.");
  const {operation,mapping,booking}=await current(ctx,args.id),manager=await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique();
  const plan=await ctx.db.query("active_exchange_downgrade_attempt_plans").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",args.sourceIndex)).unique();
  if(args.sourceIndex!==0||operation.refundSources.length!==1||!manager?.fingerprint||!operation.managerDecision||!plan||plan.managerDecision!==operation.managerDecision||plan.quoteSnapshot!==operation.quoteSnapshot||plan.paymentIntentId!==operation.refundSources[0].paymentIntentId||plan.amountPence!==operation.refundPence||plan.idempotencyKey!==`${operation.refundIntent?.key}-0`)throw Error("Downgrade manager decision needs review.");
  return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint,executionKey:plan.idempotencyKey,fundingVersion:1 as const,fundingCommitment:await fundingCommitment(operation,booking,mapping)};
}});
export const recordManagerExecution=internalMutation({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),response:v.any()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_MANAGER_EXECUTION_ENABLED!=="enabled")throw Error("Downgrade manager decision is unavailable.");
  const operation=await ctx.db.get(args.id),manager=operation&&await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique(),mapping=manager&&await ctx.db.get(manager.mappingId);
  const plan=operation&&await ctx.db.query("active_exchange_downgrade_attempt_plans").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",args.sourceIndex)).unique();let receipt:any;try{receipt=JSON.parse(args.response?.executionReceipt);}catch{throw Error("Downgrade manager decision needs review.");}
  let decision:any;try{decision=JSON.parse(operation?.managerDecision??"");}catch{throw Error("Downgrade manager decision needs review.");}
  if(!operation||args.sourceIndex!==0||operation.refundSources.length!==1||!operation.managerDecision||!manager?.fingerprint||!mapping||!plan||plan.managerDecision!==operation.managerDecision||plan.quoteSnapshot!==operation.quoteSnapshot||plan.paymentIntentId!==operation.refundSources[0].paymentIntentId||plan.amountPence!==operation.refundPence||plan.idempotencyKey!==`${operation.refundIntent?.key}-0`||args.response?.recorded!==true||args.response.providerCallAllowed!==false||typeof args.response.needsReview!=="boolean"||receipt.version!==2||receipt.kind!=="active_exchange_downgrade_execution"||receipt.requestId!==mapping.managerRequestId||receipt.fingerprint!==manager.fingerprint||receipt.executionKey!==plan.idempotencyKey||receipt.fundingVersion!==1||receipt.fundingCommitment!==decision.fundingCommitment||receipt.decisionReceipt!==operation.managerDecision||!Number.isSafeInteger(receipt.recordedAt)||receipt.recordedAt<=0)throw Error("Downgrade manager decision needs review.");
  let needsReview=args.response.needsReview;try{await current(ctx,args.id);}catch{needsReview=true;}
  const existing=await ctx.db.query("active_exchange_downgrade_manager_execution").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",args.sourceIndex)).unique();
  if(existing){if(existing.executionReceipt!==args.response.executionReceipt)throw Error("Downgrade manager decision changed.");if(needsReview&&!existing.needsReview)await ctx.db.patch(existing._id,{needsReview:true});return {recorded:true,replayed:true,needsReview:existing.needsReview||needsReview,providerCallAllowed:false as const};}
  await ctx.db.insert("active_exchange_downgrade_manager_execution",{operationId:operation._id,sourceIndex:args.sourceIndex,executionReceipt:args.response.executionReceipt,needsReview,recordedAt:Date.now()});return {recorded:true,replayed:false,needsReview,providerCallAllowed:false as const};
}});
export const fetchManagerExecution=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<any>=>{
  const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_EXECUTION_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_MANAGER_EXECUTION_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base))throw Error("Downgrade manager decision is unavailable.");
  await ctx.runAction((internal as any).activeExchangeDowngrade.prepareAttemptWithManager,args);
  const input=await ctx.runQuery((internal as any).activeExchangeDowngrade.managerExecutionRequest,args),response=await fetch(`${new URL(base).origin}/dbcinema/active-exchange-downgrade-execution`,{method:"POST",headers:{"content-type":"application/json","x-exchange-execution-capability":secret},body:JSON.stringify(input),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Downgrade manager decision needs review.");let text:string;try{text=await boundedResponseText(response,65536);}catch{throw Error("Downgrade manager decision needs review.");}let result:any;try{result=JSON.parse(text);}catch{throw Error("Downgrade manager decision needs review.");}
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.recordManagerExecution,{...args,response:result});
}});

export const managerExecutionRecoveryRequest=internalQuery({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args)=>{
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_MANAGER_EXECUTION_ENABLED!=="enabled")throw Error("Downgrade manager recovery is unavailable.");
  const operation=await ctx.db.get(args.id),manager=operation&&await ctx.db.query("active_exchange_manager_operations").withIndex("by_proposal",q=>q.eq("proposalId",operation.proposalId)).unique(),mapping=manager&&await ctx.db.get(manager.mappingId),plan=operation&&await ctx.db.query("active_exchange_downgrade_attempt_plans").withIndex("by_operation_source",q=>q.eq("operationId",operation._id).eq("sourceIndex",args.sourceIndex)).unique();
  let decision:any;try{decision=JSON.parse(operation?.managerDecision??"");}catch{throw Error("Downgrade manager recovery needs review.");}
  if(!operation||args.sourceIndex!==0||operation.refundSources.length!==1||!manager?.fingerprint||!mapping||!plan||plan.managerDecision!==operation.managerDecision||plan.quoteSnapshot!==operation.quoteSnapshot||plan.paymentIntentId!==operation.refundSources[0].paymentIntentId||plan.amountPence!==operation.refundPence||plan.idempotencyKey!==`${operation.refundIntent?.key}-0`||decision.requestId!==mapping.managerRequestId||decision.fingerprint!==manager.fingerprint)throw Error("Downgrade manager recovery needs review.");
  return {requestId:mapping.managerRequestId,fingerprint:manager.fingerprint,decisionReceipt:operation.managerDecision};
}});
export const recoverManagerExecution=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number()},handler:async(ctx,args):Promise<any>=>{
  const base=process.env.RMV2_WEBHOOK_URL,secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_STATUS_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_MANAGER_EXECUTION_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base))throw Error("Downgrade manager recovery is unavailable.");
  const input:any=await ctx.runQuery((internal as any).activeExchangeDowngrade.managerExecutionRecoveryRequest,args),response=await fetch(`${new URL(base).origin}/dbcinema/active-exchange-downgrade-status`,{method:"POST",headers:{"content-type":"application/json","x-exchange-status-capability":secret},body:JSON.stringify({requestId:input.requestId,fingerprint:input.fingerprint}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Downgrade manager recovery needs review.");let text:string;try{text=await boundedResponseText(response,65536);}catch{throw Error("Downgrade manager recovery needs review.");}let status:any;try{status=JSON.parse(text);}catch{throw Error("Downgrade manager recovery needs review.");}
  if(status?.receipt!==input.decisionReceipt||typeof status.needsReview!=="boolean"||status.paymentStatus!=="unknown"||typeof status.executionReceipt!=="string")throw Error("Downgrade manager recovery needs review.");
  return await ctx.runMutation((internal as any).activeExchangeDowngrade.recordManagerExecution,{...args,response:{recorded:true,providerCallAllowed:false,needsReview:status.needsReview,executionReceipt:status.executionReceipt}});
}});

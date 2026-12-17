import { internalMutation, internalQuery, query } from "./_generated/server";
import { v } from "convex/values";
import { cancellationReceipt, cancellationReceiptAllocations } from "./lib/cancellationFields";
import { assertRentalFinanceWriteAccess, hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { accountForToken, ownedBooking } from "./lib/rentalChat";
import { isRejectedPendingDiditBooking } from "./lib/paidCheckoutReceipt";
import { approvedRequest, cancellationRequestKey } from "./lib/rentalRequestExecution";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import {stripeApprovalLink} from "../shared/stripeApprovalLink";
import { accountForRental } from "./lib/rentalAccount";
import { queueOwnerNotification } from "./lib/adminPush";
import { alertObservedRefundsForCredit } from "./cancellationRefundAlerts";
import type { Doc } from "./_generated/dataModel";

export const inventoryConflictStatus=query({args:{token:v.string(),bookingId:v.id("bookings"),readAttempt:v.optional(v.number())},handler:async(ctx,args)=>{
 if(!await hasRentalFinanceReadAccess(ctx,args.token))throw Error("unauthorized");
 const b=await ctx.db.get(args.bookingId);
 if(process.env.INVENTORY_CONFLICT_REFUND_ENABLED!=="true"||!b||b.status!=="pending_verification"||!(b.verificationConfirmationIssue==="inventory_unavailable"||b.verificationConfirmationIssue==="manager_capacity_conflict")||!b.stripePaymentIntentId||!b.stripeCheckoutSessionId)return null;
 const job=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",args.bookingId)).unique();
 const waitingForStripe = job?.receipts.some(receipt => receipt.status === "awaiting_approval" || receipt.status === "pending") ?? false;
 return {amount:b.total,unspentCredit:b.checkoutCreditState==="unspent"&&!b.paidConfirmedAt&&!b.membershipCheckoutId?(b.creditApplied??0):0,reason:b.cancellationDecision?.inventoryConflictReason??"",started:!!b.cancellationDecision?.inventoryConflictRefund,status:job?.status??null,waitingForStripe};
}});

export const ownerStatus = query({ args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) }, handler: async (ctx, args) => {
  if (!await hasRentalFinanceReadAccess(ctx, args.token)) throw Error("unauthorized");
  const booking = await ctx.db.get(args.bookingId);
  if (!booking) return null;
  const job = await ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).unique();
  const settlement=await ctx.db.query("admin_cancellation_settlements").withIndex("by_booking",q=>q.eq("bookingId",args.bookingId)).unique();
  if(!job&&!settlement)return null;
  const status = settlement?.state === "attention" ? "attention"
    : job?.status === "succeeded" ? finishedCancellationStatus(booking, settlement?.state)
    : job?.status ?? (settlement?.state === "settled" ? finishedCancellationStatus(booking) : "processing");
  return { status, refunds: job?.receipts.map(r => ({ amount: r.amountPence / 100, status: r.status,
    approvalUrl: r.status==="awaiting_approval"?stripeApprovalLink(r.approvalUrl,r.approvalRequestId)??null:null }))??[],
    adminSettlement:settlement?{id:settlement._id,choice:settlement.choice,reason:settlement.reason,state:settlement.state,creditStatus:settlement.creditStatus,providerStatus:settlement.providerStatus,holdStatus:settlement.holdStatus,rentalRefundPence:settlement.rentalRefundPence??null,securityRefundPence:settlement.securityRefundPence??null,creditPence:settlement.creditPence??null}:null };
}});

function finishedCancellationStatus(booking: Doc<"bookings">, settlementState?: string) {
  if (booking.status !== "cancelled" || (settlementState && settlementState !== "settled")) return "processing" as const;
  return booking.cancellationDecision?.quote ? "succeeded" as const : "attention" as const;
}

export const renterStatus = query({ args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) }, handler: async (ctx, args) => {
  const account = await accountForToken(ctx, args.token); if (!account) return null;
  const booking: Doc<"bookings"> = await ownedBooking(ctx, account, args.bookingId);
  const decision = booking.cancellationDecision;
  const job = await ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).unique();
  const adminSettlement = decision?.adminSettlementId ? await ctx.db.get(decision.adminSettlementId) : null;
  if (job && job.accountId !== account._id) return null;
  if (decision?.adminSettlementId) {
    if (adminSettlement?.bookingId !== booking._id ||
        (adminSettlement.accountId !== undefined && adminSettlement.accountId !== account._id)) return null;
    if (adminSettlement.state === "attention" && booking.status !== "cancelled") return {status:"attention" as const};
  }
  if (!job) {
    if (!decision) return null;
    if (decision.unpaidCheckoutRecoveryNeedsReview) return {status:"attention" as const};
    if (decision.operatorOfferId) {
      const offer = await ctx.db.get(decision.operatorOfferId);
      if (offer?.bookingId !== booking._id || offer.accountId !== account._id) return null;
      if (offer.state === "review") return {status:"attention" as const};
      return offer.state === "chosen" ? {status:"processing" as const} : null;
    }
    if (adminSettlement && adminSettlement.state !== "settled") return {status:adminSettlement.state === "attention" ? "attention" as const : "processing" as const};
    return ["pending_payment","pending_verification","confirmed"].includes(booking.status)
      ? {status:"processing" as const} : null;
  }
  const status = adminSettlement?.state === "attention" ? "attention" as const
    : job.status !== "succeeded" ? job.status : finishedCancellationStatus(booking, adminSettlement?.state);
  const quote = decision?.quote;
  const showClosedSettlement = !!adminSettlement && booking.status === "cancelled" &&
    (adminSettlement.state === "refund_pending" || adminSettlement.state === "attention");
  if ((!showClosedSettlement && status !== "succeeded") || !quote) return { status };
  const refundPence = Math.round(quote.refundAmount * 100), quotedCreditPence = Math.round(quote.creditAmount * 100);
  const creditSettlement = booking.cancellationCreditSettlement;
  const creditIssue = quotedCreditPence > 0 ? await ctx.db.query("credit_issues")
    .withIndex("by_request", q => q.eq("requestId", `rental-cancellation-${booking._id}`)).unique() : null;
  const creditIssueMatches = creditIssue?.bookingId === booking._id && creditIssue.accountId === account._id && creditIssue.creditId === booking.creditIssuedId;
  const creditPence = creditSettlement?.issuedPence ?? (creditIssueMatches ? creditIssue.amountPence : null);
  const creditOffsetPence = creditSettlement?.offsetPence ?? 0;
  const creditConfirmed = quotedCreditPence === 0 || creditPence !== null &&
    Number.isSafeInteger(creditPence) && creditPence >= 0 &&
    Number.isSafeInteger(creditOffsetPence) && creditOffsetPence >= 0 &&
    (creditSettlement ? creditPence + creditOffsetPence === quotedCreditPence : creditPence <= quotedCreditPence) &&
    (creditPence === 0 ? creditSettlement !== undefined && !booking.creditIssuedId : creditIssueMatches && creditIssue.amountPence === creditPence);
  const receipts = job.receipts;
  if (![refundPence,quotedCreditPence].every(value=>Number.isSafeInteger(value)&&value>=0) ||
      booking.refundAmount !== quote.refundAmount) return {status:"attention" as const};
  const rentalRefundPence = adminSettlement?.rentalRefundPence;
  const securityRefundPence = adminSettlement?.securityRefundPence;
  const refundBreakdown = typeof rentalRefundPence === "number" && typeof securityRefundPence === "number" &&
    Number.isSafeInteger(rentalRefundPence) && rentalRefundPence >= 0 && Number.isSafeInteger(securityRefundPence) &&
    securityRefundPence > 0 && rentalRefundPence + securityRefundPence === refundPence
    ? { rentalRefundPence, securityRefundPence } : undefined;
  const publicCredit = {
    creditPence: quotedCreditPence === 0 ? 0 : creditConfirmed ? creditPence : null,
    ...(creditConfirmed && creditOffsetPence > 0 ? {creditOffsetPence} : {}),
  };
  const receiptsComplete = receipts.every(receipt=>receipt.status==="succeeded" && Number.isSafeInteger(receipt.amountPence) && receipt.amountPence>0) &&
    receipts.reduce((sum,receipt)=>sum+receipt.amountPence,0)===refundPence;
  if (showClosedSettlement && adminSettlement) {
    const allocations = new Map(quote.allocations?.map(allocation=>[allocation.paymentIntentId,allocation.amountPence]));
    const exactAllocations = [...allocations.values()];
    if (quote.sourceVersion !== 2 || adminSettlement.creditPence !== quotedCreditPence ||
        typeof rentalRefundPence !== "number" || !Number.isSafeInteger(rentalRefundPence) || rentalRefundPence < 0 ||
        typeof securityRefundPence !== "number" || !Number.isSafeInteger(securityRefundPence) || securityRefundPence < 0 ||
        rentalRefundPence + securityRefundPence !== refundPence ||
        allocations.size !== (quote.allocations?.length ?? 0) || exactAllocations.some(amount=>!Number.isSafeInteger(amount)||amount<=0) ||
        exactAllocations.reduce((sum,amount)=>sum+amount,0)!==refundPence ||
        new Set(receipts.map(receipt=>receipt.paymentIntentId)).size!==receipts.length ||
        receipts.some(receipt=>allocations.get(receipt.paymentIntentId)!==receipt.amountPence)) {
      return { status: "attention" as const };
    }
    const refundState = refundPence === 0 ? "none" as const
      : adminSettlement.providerStatus === "attention" || receipts.some(receipt=>receipt.status==="failed") ? "review" as const
      : adminSettlement.providerStatus === "succeeded" && receiptsComplete ? "sent" as const
      : adminSettlement.providerStatus === "awaiting_approval" || receipts.some(receipt=>receipt.status==="awaiting_approval") ? "approval" as const
      : adminSettlement.providerStatus === "succeeded" ? "review" as const : "processing" as const;
    const holdState = adminSettlement.holdStatus === "attention" ? "review" as const
      : adminSettlement.holdStatus === "released" ? "released" as const : "processing" as const;
    return { status: refundState === "review" || holdState === "review" ? "attention" as const : status,
      settledBooking: { refundPence, ...publicCredit, refundState, holdState, ...(refundBreakdown ? { refundBreakdown } : {}) } };
  }
  if (!receiptsComplete) return {status:"attention" as const};
  return {status:job.status,settlement:{refundPence,...publicCredit,
    ...(refundBreakdown ? { refundBreakdown } : {}),
    ...(!creditSettlement && creditConfirmed && (creditPence ?? 0) > 0 && creditPence !== quotedCreditPence ? {creditNeedsChecking:true} : {}),
    unpaid:decision?.unpaidCustomerCheckout===true}};
}});

export const reportUnpaidRecoveryFailure = internalMutation({
  args:{bookingId:v.id("bookings"),accountId:v.id("accounts"),preparedAt:v.number()},
  handler:async(ctx,{bookingId,accountId,preparedAt})=>{
    const b=await ctx.db.get(bookingId),decision=b?.cancellationDecision;
    if(b?.status!=="pending_payment"||decision?.unpaidCustomerCheckout!==true||decision.createdAt!==preparedAt||
      (await accountForRental(ctx,b))?._id!==accountId)return;
    const job=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).unique();
    if(job)return;
    await ctx.db.patch(bookingId,{cancellationDecision:{...decision,unpaidCheckoutRecoveryNeedsReview:true}});
    await queueOwnerNotification(ctx,{
      eventKey:`unpaid-cancellation-recovery:${bookingId}:${preparedAt}`,kind:"checkout_failure",bookingId,accountId,
      title:"Unpaid cancellation needs review",body:"Check the checkout payment and inventory before closing this rental.",
    });
  },
});

export const beginAdminSettlement = internalMutation({args:{bookingId:v.id("bookings"),requestId:v.string(),choice:v.union(v.literal("refund"),v.literal("credit"),v.literal("split"),v.literal("no_refund")),requestedRefundPence:v.optional(v.number()),requestedCreditPence:v.optional(v.number()),reason:v.string()},handler:async(ctx,a)=>{
  const b=await ctx.db.get(a.bookingId),reason=a.reason.trim().slice(0,400);
  if(!b||!b.cancellationDecision||b.cancellationDecision.changeRequestId||b.cancellationDecision.customerChoice||b.cancellationDecision.operatorOfferId||b.cancellationDecision.fullCreditOfferId)throw Error("An admin cancellation must be prepared before its settlement can be saved.");
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId)||reason.length<5)throw Error("Enter a clear cancellation reason and retry with a valid request reference.");
  const whole=(n:number|undefined)=>n===undefined||Number.isSafeInteger(n)&&n>=0;
  if(!whole(a.requestedRefundPence)||!whole(a.requestedCreditPence))throw Error("Settlement amounts must be whole pence.");
  if(a.choice==="refund"&&a.requestedCreditPence!==undefined||a.choice==="credit"&&a.requestedRefundPence!==undefined||a.choice==="split"&&(a.requestedRefundPence===undefined||a.requestedCreditPence===undefined)||a.choice==="no_refund"&&(a.requestedRefundPence!==undefined||a.requestedCreditPence!==undefined))throw Error("The selected refund and credit amounts do not match this settlement choice.");
  const priorByRequest=await ctx.db.query("admin_cancellation_settlements").withIndex("by_request",q=>q.eq("requestId",a.requestId)).unique();
  if(priorByRequest){if(priorByRequest.bookingId!==a.bookingId||priorByRequest.choice!==a.choice||priorByRequest.requestedRefundPence!==a.requestedRefundPence||priorByRequest.requestedCreditPence!==a.requestedCreditPence||priorByRequest.reason!==reason)throw Error("This cancellation request reference is already tied to a different settlement.");return priorByRequest;}
  const priorForBooking=await ctx.db.query("admin_cancellation_settlements").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).unique();
  if(priorForBooking){if(priorForBooking.requestId!==a.requestId)throw Error("A cancellation settlement is already saved for this rental. Resume that settlement instead.");return priorForBooking;}
  if(b.cancellationDecision.adminSettlementId)throw Error("The saved cancellation settlement is unavailable. Review the current rental before retrying.");
  const now=Date.now(),id=await ctx.db.insert("admin_cancellation_settlements",{bookingId:a.bookingId,...(b.accountId?{accountId:b.accountId}:{}),requestId:a.requestId,reason,choice:a.choice,...(a.requestedRefundPence!==undefined?{requestedRefundPence:a.requestedRefundPence}:{}),...(a.requestedCreditPence!==undefined?{requestedCreditPence:a.requestedCreditPence}:{}),state:"quoting",creditStatus:"pending",providerStatus:"not_started",holdStatus:"not_started",createdAt:now,updatedAt:now});
  await ctx.db.patch(a.bookingId,{cancellationDecision:{...b.cancellationDecision,adminSettlementId:id}});
  return await ctx.db.get(id);
}});

export const freezeAdminSettlement = internalMutation({args:{id:v.id("admin_cancellation_settlements"),rentalRefundPence:v.number(),securityRefundPence:v.number(),creditPence:v.number(),refundAmount:v.number(),creditAmount:v.number(),currency:v.string(),paymentIntentId:v.optional(v.string()),allocations:v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()}))},handler:async(ctx,a)=>{
  const row=await ctx.db.get(a.id),b=row?await ctx.db.get(row.bookingId):null;
  if(!row||!b||b.cancellationDecision?.adminSettlementId!==row._id||row.accountId!==(b.accountId??undefined))throw Error("The saved admin cancellation no longer matches this rental.");
  if(row.state!=="quoting"){
    if(row.rentalRefundPence===a.rentalRefundPence&&row.securityRefundPence===a.securityRefundPence&&row.creditPence===a.creditPence&&Math.round((b.cancellationDecision.quote?.refundAmount??-1)*100)===Math.round(a.refundAmount*100)&&Math.round((b.cancellationDecision.quote?.creditAmount??-1)*100)===Math.round(a.creditAmount*100))return row;
    throw Error("A different cancellation settlement has already been frozen.");
  }
  const integers=[a.rentalRefundPence,a.securityRefundPence,a.creditPence,Math.round(a.refundAmount*100),Math.round(a.creditAmount*100)];
  if(integers.some(n=>!Number.isSafeInteger(n)||n<0)||a.allocations.some(x=>!x.paymentIntentId||!Number.isSafeInteger(x.amountPence)||x.amountPence<=0)||new Set(a.allocations.map(x=>x.paymentIntentId)).size!==a.allocations.length||a.allocations.reduce((n,x)=>n+x.amountPence,0)!==Math.round(a.refundAmount*100)||a.securityRefundPence+a.rentalRefundPence!==Math.round(a.refundAmount*100)||a.creditPence!==Math.round(a.creditAmount*100))throw Error("The cancellation settlement amounts are inconsistent.");
  const mode:"credit"|"refund"|"no_refund"|"none"=a.creditAmount>0&&a.refundAmount===0?"credit":a.refundAmount>0?"refund":a.rentalRefundPence===0&&a.creditAmount===0?"no_refund":"none";
  if(b.cancellationDecision.quote){const q=b.cancellationDecision.quote;if(q.mode!==mode||q.sourceVersion!==2||q.paymentIntentId!==a.paymentIntentId||Math.round(q.refundAmount*100)!==Math.round(a.refundAmount*100)||Math.round(q.creditAmount*100)!==Math.round(a.creditAmount*100)||JSON.stringify(q.allocations??[])!==JSON.stringify(a.allocations))throw Error("A different cancellation quote is already saved.");}
  const quote={mode,refundAmount:a.refundAmount,creditAmount:a.creditAmount,sourceVersion:2 as const,allocations:a.allocations,...(a.paymentIntentId?{paymentIntentId:a.paymentIntentId}:{})};
  if(mode==="credit"&&!b.cancellationDecision.quote)await alertObservedRefundsForCredit(ctx,b);
  await ctx.db.patch(b._id,{cancellationDecision:{...b.cancellationDecision,quote}});
  await ctx.db.patch(row._id,{rentalRefundPence:a.rentalRefundPence,securityRefundPence:a.securityRefundPence,creditPence:a.creditPence,currency:a.currency.toUpperCase(),state:"accepted",providerStatus:a.allocations.length?"pending":"succeeded",holdStatus:"pending",updatedAt:Date.now()});
  return await ctx.db.get(row._id);
}});

export const adminSettlementStatus = query({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,a)=>{
  if(!await hasRentalFinanceReadAccess(ctx,a.token))throw Error("unauthorized");
  const row=await ctx.db.query("admin_cancellation_settlements").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).unique();
  if(!row)return null;
  const job=await ctx.db.query("rental_cancellations").withIndex("by_booking",q=>q.eq("bookingId",a.bookingId)).unique();
  return {id:row._id,choice:row.choice,reason:row.reason,state:row.state,creditStatus:row.creditStatus,providerStatus:row.providerStatus,holdStatus:row.holdStatus,rentalRefundPence:row.rentalRefundPence??null,securityRefundPence:row.securityRefundPence??null,creditPence:row.creditPence??null,refunds:job?.receipts.map(r=>({amountPence:r.amountPence,status:r.status,approvalUrl:r.status==="awaiting_approval"?stripeApprovalLink(r.approvalUrl,r.approvalRequestId)??null:null}))??[]};
}});
export const adminSettlementById = internalQuery({args:{id:v.id("admin_cancellation_settlements")},handler:async(ctx,a)=>ctx.db.get(a.id)});
export const authorizeAdminCancellation = internalMutation({
  args:{token:v.string(),operation:v.union(v.literal("checkout.cancelByAdmin"),v.literal("checkout.retryAdminCancellation"),v.literal("checkout.refundInventoryConflict"))},
  handler:async(ctx,{token,operation})=>assertRentalFinanceWriteAccess(ctx,token,operation),
});

export const markAdminHold = internalMutation({args:{bookingId:v.id("bookings"),status:v.union(v.literal("released"),v.literal("attention"))},handler:async(ctx,a)=>{
  const b=await ctx.db.get(a.bookingId),id=b?.cancellationDecision?.adminSettlementId;if(!id)return null;
  const row=await ctx.db.get(id);if(!row)return null;
  const providerDone=row.providerStatus==="succeeded"||row.providerStatus==="not_started";
  const state=a.status==="attention"?"attention":providerDone&&row.creditStatus!=="pending"?"settled":"refund_pending";
  await ctx.db.patch(id,{holdStatus:a.status,state,updatedAt:Date.now()});return state;
}});

// This ledger is private: approval IDs and provider receipts never enter renter projections.
export const claim = internalMutation({ args: { bookingId: v.id("bookings"),
  accountId: v.optional(v.id("accounts")), adminReason: v.optional(v.string()), legacy: v.boolean() },
handler: async (ctx, args) => {
  const b = await ctx.db.get(args.bookingId), now = Date.now();
  let approvedPendingVerificationCancellation = false;
  if (b?.status === "pending_verification" && b.verificationProvider === "didit" && b.cancellationDecision?.changeRequestId) {
    try {
      approvedPendingVerificationCancellation = !!await approvedRequest(
        ctx, b, b.cancellationDecision.changeRequestId, "cancellation",
        cancellationRequestKey(args.bookingId, b.cancellationDecision.changeRequestId),
      );
    } catch { approvedPendingVerificationCancellation = false; }
  }
  if (!b?.cancellationDecision?.quote || !(["pending_payment", "confirmed"].includes(b.status)||(b.status==="pending_verification"&&(b.cancellationDecision.inventoryConflictRefund||isRejectedPendingDiditBooking(b)||approvedPendingVerificationCancellation))||b.status==="cancelled"&&(b.cancellationDecision.operatorOfferId||b.cancellationDecision.adminSettlementId))) return null;
  if(b.cancellationDecision.operatorOfferId){const offer=await ctx.db.get(b.cancellationDecision.operatorOfferId);if(offer?.state!=="chosen"||!offer.choice)throw Error("Operator settlement choice is not ready.");}
  let job = await ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).unique();
  if (job && (job.status === "succeeded" || job.leaseUntil > now)) return null;
  const quote = b.cancellationDecision.quote;
  const allocations = cancellationReceiptAllocations(quote, job?.receipts);
  if (!job) {
    if (!allocations) throw Error("Invalid frozen cancellation payment allocations.");
    const id = await ctx.db.insert("rental_cancellations", { ...args, status: "processing", generation: 1, leaseUntil: now + 120_000,
      retryAt: now + 120_000, updatedAt: now, receipts: allocations.map(a => ({ ...a,
        attemptedAt: args.legacy ? b.cancellationDecision!.createdAt : now, status: "unknown" as const })) });
    return ctx.db.get(id);
  }
  if (!allocations || job.accountId !== args.accountId || job.accountId !== (await accountForRental(ctx, b))?._id) {
    await ctx.db.patch(job._id, { status: "attention", leaseUntil: 0, retryAt: undefined, updatedAt: now });
    const settlementId = b.cancellationDecision.adminSettlementId;
    const settlement = settlementId ? await ctx.db.get(settlementId) : null;
    if (settlement?.bookingId === b._id) await ctx.db.patch(settlement._id, { state: "attention", providerStatus: "attention", updatedAt: now });
    await queueOwnerNotification(ctx, { eventKey: `cancellation-receipt-mismatch:${job._id}`, kind: "checkout_failure",
      bookingId: b._id, title: "Cancellation refund needs review",
      body: "The saved refund no longer matches the original booking or payment amounts. Check the existing cancellation before retrying." });
    return { requiresReview: true as const };
  }
  const generation = job.generation + 1;
  await ctx.db.patch(job._id, { generation, leaseUntil: now + 120_000, retryAt: now + 120_000, status: "processing", updatedAt: now });
  return { ...job, generation, leaseUntil: now + 120_000 };
}});

export const receipt = internalMutation({ args: { id: v.id("rental_cancellations"), generation: v.number(), receipt: cancellationReceipt },
handler: async (ctx, { id, generation, receipt }) => {
  const job = await ctx.db.get(id), prior = job?.receipts.find(r => r.paymentIntentId === receipt.paymentIntentId);
  if (!job || job.generation !== generation || !prior || prior.amountPence !== receipt.amountPence || prior.attemptedAt !== receipt.attemptedAt ||
      (prior.stripeRefundId && prior.stripeRefundId !== receipt.stripeRefundId) ||
      (prior.approvalRequestId && prior.approvalRequestId !== receipt.approvalRequestId)) throw Error("Refund receipt binding changed.");
  const receipts=job.receipts.map(r => r.paymentIntentId === receipt.paymentIntentId ? receipt : r);
  await ctx.db.patch(id, { receipts, updatedAt: Date.now() });
  const settlement=await ctx.db.query("admin_cancellation_settlements").withIndex("by_booking",q=>q.eq("bookingId",job.bookingId)).unique();
  if(settlement){const providerStatus=receipts.some(r=>r.status==="failed")?"attention":receipts.some(r=>r.status==="awaiting_approval")?"awaiting_approval":receipts.every(r=>r.status==="succeeded")?"succeeded":"pending";const state=providerStatus==="attention"?"attention":providerStatus==="succeeded"&&settlement.creditStatus!=="pending"&&settlement.holdStatus==="released"?"settled":"refund_pending";await ctx.db.patch(settlement._id,{providerStatus,state,updatedAt:Date.now()});}
  if (job.status === "succeeded" && JSON.stringify(prior) !== JSON.stringify(receipt)) {
    const booking = await ctx.db.get(job.bookingId);
    if (booking?.status === "cancelled") await queueRmv2Sync(ctx, job.bookingId, false);
  }
}});

export const finishAttempt = internalMutation({ args: { id: v.id("rental_cancellations"), complete: v.boolean(), generation: v.optional(v.number()), review: v.optional(v.boolean()) },
handler: async (ctx, { id, complete, generation, review }) => {
  const job = await ctx.db.get(id); if (!job) return;
  if (generation !== undefined && job.generation !== generation) return;
  if (complete && job.receipts.some(r => r.status !== "succeeded")) throw Error("Stripe settlement is incomplete.");
  const failed = review || job.receipts.some(r => r.status === "failed");
  const nextStatus = complete ? "succeeded" : failed ? "attention" : "processing";
  await ctx.db.patch(id, { status: nextStatus,
    leaseUntil: 0, retryAt: complete || failed ? undefined : Date.now() + 5 * 60_000, updatedAt: Date.now() });
  const settlement=await ctx.db.query("admin_cancellation_settlements").withIndex("by_booking",q=>q.eq("bookingId",job.bookingId)).unique();
  if(settlement){const providerStatus=complete?"succeeded":failed?"attention":job.receipts.some(r=>r.status==="awaiting_approval")?"awaiting_approval":"pending";const state=failed||settlement.holdStatus==="attention"?"attention":complete&&settlement.creditStatus!=="pending"&&settlement.holdStatus==="released"?"settled":"refund_pending";await ctx.db.patch(settlement._id,{providerStatus,state,updatedAt:Date.now()});}
  if (job.status !== nextStatus && (job.status === "succeeded" || nextStatus === "succeeded")) {
    const booking = await ctx.db.get(job.bookingId);
    if (booking?.status === "cancelled") await queueRmv2Sync(ctx, job.bookingId, false);
  }
}});

export const due = internalQuery({ args: {}, handler: async ctx => ctx.db.query("rental_cancellations")
  .withIndex("by_retry", q => q.gt("retryAt", 0).lte("retryAt", Date.now())).take(40) });

export const deferUnclaimedRetry = internalMutation({
  args:{id:v.id("rental_cancellations"),generation:v.number()},
  handler:async(ctx,{id,generation})=>{
    const job=await ctx.db.get(id),now=Date.now();
    if(!job||job.status!=="processing"||job.generation!==generation||
      !job.retryAt||job.retryAt>now||job.leaseUntil>now)return;
    // Let another five-minute sweep reach newer entries before retrying.
    await ctx.db.patch(id,{retryAt:now+10*60_000,updatedAt:now});
  },
});

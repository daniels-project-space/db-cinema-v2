import { v } from "convex/values";
import { internalMutation } from "./fencedMutations";
import { queueOwnerNotification } from "./lib/adminPush";
import { internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";

export const find = internalQuery({args:{sessionId:v.string()},handler:async(ctx,{sessionId})=>{
  const rows=await ctx.db.query("duplicate_checkout_refunds").withIndex("by_session",q=>q.eq("sessionId",sessionId)).take(2);
  return rows.length===1?rows[0]:null;
}});

export const flagLegacyReview = internalMutation({
  args:{bookingId:v.id("bookings"),sessionId:v.string(),paymentIntentId:v.string()},
  handler:async(ctx,args)=>{
    const booking=await ctx.db.get(args.bookingId);
    if(!booking?.stripePaymentIntentId || booking.stripePaymentIntentId===args.paymentIntentId) return;
    await queueOwnerNotification(ctx,{eventKey:`duplicate-checkout-refund-review:${args.sessionId}`,kind:"checkout_failure",bookingId:args.bookingId,
      title:"Duplicate rental payment needs refund review",body:"Check the duplicate Stripe payment and any existing refunds before issuing another refund."});
  },
});

const identity = {
  bookingId:v.id("bookings"), sessionId:v.string(), paymentIntentId:v.string(), amountPence:v.number(),
  customerId:v.string(), livemode:v.boolean(), sessionMode:v.union(v.literal("payment"),v.literal("subscription")),
};

// The marker is only supplied by sessions created by the new checkout code.
// Historic unmarked sessions cannot prove that an older refund was not attempted.
export const prepare = internalMutation({
  args: identity,
  handler: async (ctx, args) => {
    const booking=await ctx.db.get(args.bookingId);
    if (!booking?.stripePaymentIntentId || booking.stripePaymentIntentId===args.paymentIntentId ||
        !/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(args.sessionId) || !/^pi_[A-Za-z0-9_]+$/.test(args.paymentIntentId) ||
        !/^cus_[A-Za-z0-9_]+$/.test(args.customerId) || !Number.isSafeInteger(args.amountPence) || args.amountPence<=0 ||
        args.sessionId.startsWith("cs_live_")!==args.livemode) throw Error("The duplicate rental payment needs review.");
    const [existing, paymentRows, bookings, additions, delivery, extensions, prices, swaps, security, drafts, credits, claims, extensionRefunds, projects, entries] = await Promise.all([
      ctx.db.query("duplicate_checkout_refunds").withIndex("by_session",q=>q.eq("sessionId",args.sessionId)).take(2),
      ctx.db.query("duplicate_checkout_refunds").withIndex("by_payment",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(2),
      ctx.db.query("bookings").withIndex("by_stripePaymentIntentId",q=>q.eq("stripePaymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_additions").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_delivery_quotes").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("booking_change_requests").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_price_adjustments").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_item_swaps").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_security_charges").withIndex("by_intent",q=>q.eq("intentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_additions").withIndex("by_draft_receipt_intent",q=>q.eq("draftPaymentReceipt.paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("rental_additions").withIndex("by_credit_receipt_intent",q=>q.eq("creditReviewReceipt.paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("booking_stock_claims").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("booking_change_requests").withIndex("by_refund_create_intent",q=>q.eq("refundCreatePaymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("film_fund_projects").withIndex("by_entry_intent",q=>q.eq("entryPaymentIntentId",args.paymentIntentId)).take(1),
      ctx.db.query("film_fund_entries").withIndex("by_payment_intent",q=>q.eq("paymentIntentId",args.paymentIntentId)).take(1),
    ]);
    if ([bookings,additions,delivery,extensions,prices,swaps,security,drafts,credits,claims,extensionRefunds,projects,entries].some(rows=>rows.length) ||
        existing.length>1 || paymentRows.length>1 || paymentRows.some(row=>row.sessionId!==args.sessionId))
      throw Error("The duplicate payment is linked to another operation and needs review.");
    const row=existing[0];
    if (row) {
      if (row.bookingId!==args.bookingId || row.paymentIntentId!==args.paymentIntentId || row.amountPence!==args.amountPence ||
          row.customerId!==args.customerId || row.livemode!==args.livemode || row.sessionMode!==args.sessionMode ||
          paymentRows.length!==1 || paymentRows[0]._id!==row._id) throw Error("The duplicate refund evidence changed.");
      return row;
    }
    if (paymentRows.length) throw Error("The duplicate payment is already linked to a refund.");
    const id=await ctx.db.insert("duplicate_checkout_refunds",{...args,attemptedAt:Date.now(),status:"unknown"});
    await ctx.scheduler.runAfter(300000,internal.checkout.reconcileDuplicateCheckoutRefund,{id});
    return await ctx.db.get(id);
  },
});

export const saveReceipt = internalMutation({
  args:{ id:v.id("duplicate_checkout_refunds"), paymentIntentId:v.string(), amountPence:v.number(), attemptedAt:v.number(),
    status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed")),
    stripeRefundId:v.optional(v.string()), approvalRequestId:v.optional(v.string()), approvalUrl:v.optional(v.string()) },
  handler:async(ctx,args)=>{
    const row=await ctx.db.get(args.id);
    if(!row || row.paymentIntentId!==args.paymentIntentId || row.amountPence!==args.amountPence || row.attemptedAt!==args.attemptedAt ||
       row.stripeRefundId && args.stripeRefundId!==row.stripeRefundId || row.approvalRequestId && args.approvalRequestId!==row.approvalRequestId ||
       args.status==="succeeded" && !/^re_[A-Za-z0-9]+$/.test(args.stripeRefundId??"")) throw Error("The duplicate refund receipt changed.");
    if(row.status==="succeeded" && args.status!=="succeeded") return;
    await ctx.db.patch(args.id,{status:args.status,...(args.stripeRefundId?{stripeRefundId:args.stripeRefundId}:{}),...(args.approvalRequestId?{approvalRequestId:args.approvalRequestId}:{}),...(args.approvalUrl?{approvalUrl:args.approvalUrl}:{})});
    if(args.status==="awaiting_approval") await queueOwnerNotification(ctx,{eventKey:`duplicate-checkout-approval:${row.sessionId}`,kind:"checkout_failure",bookingId:row.bookingId,
      title:"Duplicate payment refund awaits Stripe approval",body:args.approvalUrl ? `Review in Stripe: ${args.approvalUrl}` : `Review Stripe approval ${args.approvalRequestId ?? "request"} for the duplicate payment.`});
    if(args.status==="failed") await queueOwnerNotification(ctx,{eventKey:`duplicate-checkout-failed:${row.sessionId}`,kind:"checkout_failure",bookingId:row.bookingId,
      title:"Duplicate payment refund failed",body:"Review the original payment and refund in Stripe before taking further action."});
  },
});

export const claimRecovery = internalMutation({
  args:{id:v.id("duplicate_checkout_refunds")},
  handler:async(ctx,{id})=>{
    const row=await ctx.db.get(id),now=Date.now();
    if(!row || row.status==="succeeded" || row.status==="failed" || (row.recoveryLeaseUntil??0)>now) return null;
    const attempts=(row.recoveryAttempts??0)+1;
    if(attempts>48)return null;
    await ctx.db.patch(id,{recoveryAttempts:attempts,recoveryLeaseUntil:now+300000});
    if(attempts<48) await ctx.scheduler.runAfter(3600000,internal.checkout.reconcileDuplicateCheckoutRefund,{id});
    else await queueOwnerNotification(ctx,{eventKey:`duplicate-checkout-recovery:${row.sessionId}`,kind:"checkout_failure",bookingId:row.bookingId,
      title:"Duplicate payment refund needs checking",body:"Automatic checks have stopped. Review the existing payment and refund in Stripe before taking further action."});
    return row;
  },
});

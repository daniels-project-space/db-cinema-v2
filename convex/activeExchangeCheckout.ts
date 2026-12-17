"use node";
import Stripe from "stripe";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { recoverApprovedRefund, type RefundReceipt } from "./lib/approvedRefund";

export const fenceCompensation=internalAction({args:{id:v.id("active_exchange_checkout_attempts")},handler:async(ctx,{id}):Promise<{fenced:boolean}>=>{
  const attempt:any=await ctx.runMutation((internal as any).activeExchangeCheckoutState.fenceCompensation,{id});
  const result:any=await ctx.runAction((internal as any).sharedStockBridge.send,{request:{operation:"fenceActiveSplitCompensation",args:{requestId:attempt.managerRequestId,fingerprint:attempt.managerFingerprint,paymentAttemptId:String(id)}}});
  if(result?.status!=="confirmed")throw Error("Equipment change compensation needs review.");
  await ctx.runMutation((internal as any).activeExchangeCheckoutState.fenceCompensation,{id,receipt:result.result});
  return {fenced:true};
}});

export const reconcileCompensationRefund=internalAction({args:{id:v.id("active_exchange_checkout_attempts")},handler:async(ctx,{id}):Promise<{status:string;handoverReview?:boolean}>=>{
  if(process.env.ACTIVE_EXCHANGE_COMPENSATION_EXECUTION_QUALIFIED!=="enabled"||process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED!=="enabled"||!process.env.STRIPE_SECRET_KEY)throw Error("Equipment change compensation is unavailable.");
  if(process.env.RENTAL_CHECKOUT_ENABLED!=="true"&&!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY))throw Error("Equipment change compensation is unavailable.");
  const attempt:any=await ctx.runQuery((internal as any).activeExchangeCheckoutState.paymentContext,{id});
  if(!attempt?.sessionId||attempt.settlementDecision!=="compensate")throw Error("Equipment change compensation needs review.");
  const verified:any=await ctx.runAction((internal as any).activeExchangeCheckout.verifyPaid,{sessionId:attempt.sessionId});
  if(verified?.paid!==true||verified.bookingId!==String(attempt.bookingId))throw Error("Equipment change compensation needs review.");
  await ctx.runAction((internal as any).activeExchangeCheckout.fenceCompensation,{id});
  const initial:RefundReceipt=await ctx.runMutation((internal as any).activeExchangeCheckoutState.prepareCompensationRefund,{id});
  const persist=async(refund:RefundReceipt)=>{await ctx.runMutation((internal as any).activeExchangeCheckoutState.recordCompensationRefund,{id,refund});};
  let refund:RefundReceipt;
  try{refund=await recoverApprovedRefund(new Stripe(process.env.STRIPE_SECRET_KEY),initial,{currency:"GBP",now:Date.now(),maxRefunds:100,idempotencyKey:`dbc-active-exchange-compensation-${id}`,metadata:{activeExchangeCompensation:String(id)},persist,beforeCreate:async()=>{const latest:any=await ctx.runQuery((internal as any).activeExchangeCheckoutState.paymentContext,{id});if(latest?.compensationHandoverReview)throw Error("Equipment change compensation needs review.");await ctx.runAction((internal as any).activeExchangeCheckout.fenceCompensation,{id});}});}
  catch(error){try{await ctx.runAction((internal as any).activeExchangeCheckout.fenceCompensation,{id});}catch{await ctx.runMutation((internal as any).activeExchangeCheckoutState.flagCompensationHandoverReview,{id});}throw error;}
  await persist(refund);
  try{await ctx.runAction((internal as any).activeExchangeCheckout.fenceCompensation,{id});}catch{await ctx.runMutation((internal as any).activeExchangeCheckoutState.flagCompensationHandoverReview,{id});return {status:refund.status,handoverReview:true};}
  return {status:refund.status};
}});

export const create=action({args:{token:v.string(),bookingId:v.id("bookings"),id:v.id("active_exchange_proposals")},handler:async(ctx,args):Promise<{url:string}>=>{
  if(process.env.ACTIVE_EXCHANGE_CHECKOUT_CREATOR_ENABLED!=="enabled"||process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED!=="enabled"||!process.env.STRIPE_SECRET_KEY)throw Error("Equipment change payment is unavailable.");
  if(process.env.RENTAL_CHECKOUT_ENABLED!=="true"&&!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY))throw Error("Equipment change payment is unavailable.");
  const attempt:any=await ctx.runMutation((internal as any).activeExchangeCheckoutState.begin,args);
  if(!attempt)throw Error("Equipment change payment needs review.");
  const check:any=await ctx.runAction((internal as any).sharedStockBridge.send,{request:{operation:"checkActiveSplit",args:{requestId:attempt.managerRequestId,fingerprint:attempt.managerFingerprint}}});
  if(check?.status!=="confirmed")throw Error("Equipment availability needs a fresh check.");
  const marked:any=await ctx.runMutation((internal as any).activeExchangeCheckoutState.mark,{...args,attemptId:attempt._id,receipt:check.result});
  const stripe=new Stripe(process.env.STRIPE_SECRET_KEY);
  const metadata={activeExchangeAttemptId:String(attempt._id),activeExchangeProposalId:String(args.id),bookingId:String(args.bookingId),amountPence:String(attempt.amountPence)};
  const session=marked.state==="created"&&marked.sessionId?await stripe.checkout.sessions.retrieve(marked.sessionId):await stripe.checkout.sessions.create({mode:"payment",adaptive_pricing:{enabled:false},customer_email:attempt.email,expires_at:Math.floor(attempt.expiresAt/1000),line_items:[{quantity:1,price_data:{currency:"gbp",unit_amount:attempt.amountPence,product_data:{name:"DB Cinema · equipment change"}}}],success_url:"https://dbcinemarentals.com/account?exchange_payment=received",cancel_url:`https://dbcinemarentals.com/account?rental=${encodeURIComponent(String(args.bookingId))}#chat`,metadata,payment_intent_data:{metadata}},{idempotencyKey:`dbc-active-exchange-${attempt._id}`});
  const url=approvedStripeCheckoutUrl(session.url, session.id);
  if(!url||session.mode!=="payment"||session.status!=="open"||session.payment_status!=="unpaid"||session.currency!=="gbp"||session.amount_total!==attempt.amountPence||session.metadata?.activeExchangeAttemptId!==metadata.activeExchangeAttemptId||session.metadata?.activeExchangeProposalId!==metadata.activeExchangeProposalId||session.metadata?.bookingId!==metadata.bookingId||session.metadata?.amountPence!==metadata.amountPence)throw Error("The original payment link needs review.");
  await ctx.runMutation((internal as any).activeExchangeCheckoutState.bind,{...args,attemptId:attempt._id,sessionId:session.id,url});
  return {url};
}});

export const verifyPaid=internalAction({args:{sessionId:v.string()},handler:async(ctx,{sessionId}):Promise<{bookingId:string;paid:boolean;swapStatus?:"applied"|"exchange_pending"|"refund_pending"|"refunded"}>=>{
  if(!process.env.STRIPE_SECRET_KEY||!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(sessionId))throw Error("The equipment payment receipt needs review.");
  const stripe=new Stripe(process.env.STRIPE_SECRET_KEY),session=await stripe.checkout.sessions.retrieve(sessionId),metadata=session.metadata;
  if(session.id!==sessionId||session.mode!=="payment"||!metadata?.activeExchangeAttemptId||!metadata.activeExchangeProposalId||!metadata.bookingId||!metadata.amountPence)throw Error("The equipment payment receipt needs review.");
  const attempt:any=await ctx.runQuery((internal as any).activeExchangeCheckoutState.paymentContext,{id:metadata.activeExchangeAttemptId});
  if(!attempt||String(attempt._id)!==metadata.activeExchangeAttemptId||String(attempt.proposalId)!==metadata.activeExchangeProposalId||String(attempt.bookingId)!==metadata.bookingId||String(attempt.amountPence)!==metadata.amountPence||session.amount_total!==attempt.amountPence||session.currency!=="gbp"||attempt.sessionId&&attempt.sessionId!==sessionId)throw Error("The equipment payment receipt needs review.");
  if(session.status!=="complete"||session.payment_status!=="paid"){
    if (session.status === "expired" && session.payment_status === "unpaid") {
      const terminal = await ctx.runAction(internal.activeExchangeCheckout.verifyTerminal, { sessionId, reason: "expired" });
      if (terminal.paid) {
        const swapStatus = await ctx.runQuery(internal.activeExchangeCheckoutState.receiptStatus, { id: attempt._id });
        return { bookingId: String(attempt.bookingId), paid: true, swapStatus };
      }
    }
    return {bookingId:String(attempt.bookingId),paid:false};
  }
  const paymentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
  if(!paymentId)throw Error("The equipment payment receipt needs review.");
  const payment=await stripe.paymentIntents.retrieve(paymentId);
  if(payment.id!==paymentId||payment.status!=="succeeded"||payment.currency!=="gbp"||payment.amount!==attempt.amountPence||payment.amount_received!==attempt.amountPence||payment.metadata?.activeExchangeAttemptId!==metadata.activeExchangeAttemptId||payment.metadata?.activeExchangeProposalId!==metadata.activeExchangeProposalId||payment.metadata?.bookingId!==metadata.bookingId||payment.metadata?.amountPence!==metadata.amountPence)throw Error("The equipment payment receipt needs review.");
  await ctx.runMutation((internal as any).activeExchangeCheckoutState.recordPaid,{id:attempt._id,sessionId,paymentIntentId:paymentId,amountPence:attempt.amountPence,proposalId:attempt.proposalId,bookingId:attempt.bookingId});
  const swapStatus=await ctx.runQuery(internal.activeExchangeCheckoutState.receiptStatus,{id:attempt._id});
  return {bookingId:String(attempt.bookingId),paid:true,swapStatus};
}});

export const verifyTerminal=internalAction({args:{sessionId:v.string(),reason:v.union(v.literal("expired"),v.literal("failed"))},handler:async(ctx,{sessionId,reason}):Promise<{recorded:boolean;paid:boolean}>=>{
  if(!process.env.STRIPE_SECRET_KEY||!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(sessionId))throw Error("The equipment payment receipt needs review.");
  const stripe=new Stripe(process.env.STRIPE_SECRET_KEY),session=await stripe.checkout.sessions.retrieve(sessionId),metadata=session.metadata;
  if(session.id!==sessionId||session.mode!=="payment"||!metadata?.activeExchangeAttemptId||!metadata.activeExchangeProposalId||!metadata.bookingId||!metadata.amountPence)throw Error("The equipment payment receipt needs review.");
  const attempt:any=await ctx.runQuery((internal as any).activeExchangeCheckoutState.paymentContext,{id:metadata.activeExchangeAttemptId});
  if(!attempt||String(attempt._id)!==metadata.activeExchangeAttemptId||String(attempt.proposalId)!==metadata.activeExchangeProposalId||String(attempt.bookingId)!==metadata.bookingId||String(attempt.amountPence)!==metadata.amountPence||session.amount_total!==attempt.amountPence||session.currency!=="gbp"||attempt.sessionId&&attempt.sessionId!==sessionId)throw Error("The equipment payment receipt needs review.");
  if(session.status==="complete"&&session.payment_status==="paid"){await ctx.runAction((internal as any).activeExchangeCheckout.verifyPaid,{sessionId});return {recorded:false,paid:true};}
  if(session.payment_status!=="unpaid"||session.status!==(reason==="expired"?"expired":"complete"))throw Error("The equipment payment outcome is not final.");
  const paymentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
  if(paymentId){const payment=await stripe.paymentIntents.retrieve(paymentId);if(payment.id!==paymentId||payment.currency!=="gbp"||payment.amount!==attempt.amountPence||payment.amount_received!==0||!(reason==="expired"?payment.status==="canceled":["canceled","requires_payment_method"].includes(payment.status))||payment.metadata?.activeExchangeAttemptId!==metadata.activeExchangeAttemptId||payment.metadata?.activeExchangeProposalId!==metadata.activeExchangeProposalId||payment.metadata?.bookingId!==metadata.bookingId||payment.metadata?.amountPence!==metadata.amountPence)throw Error("The equipment payment outcome is not final.");}
  else if(reason==="failed")throw Error("The equipment payment outcome is not final.");
  const recorded=await ctx.runMutation(internal.activeExchangeCheckoutState.recordTerminal,{id:attempt._id,sessionId,proposalId:attempt.proposalId,bookingId:attempt.bookingId,amountPence:attempt.amountPence,reason});
  if ("paid" in recorded && recorded.paid) throw Error("The equipment payment outcome needs review.");
  return {recorded:true,paid:false};
}});

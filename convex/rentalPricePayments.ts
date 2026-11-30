"use node";
import Stripe from "stripe";
import {action,internalAction} from "./_generated/server";
import {internal,api} from "./_generated/api";
import {v} from "convex/values";
import {recoverApprovedRefund} from "./lib/approvedRefund";
import {recoverPaidCheckoutReadOnly} from "./lib/pendingSourceCheckoutRecovery";
import {approvedStripeCheckoutUrl} from "../src/lib/chatLinks";
import {requirePriceRefundRecovery} from "./lib/priceRefundRecovery";

function stripe(){if(!process.env.STRIPE_SECRET_KEY)throw Error("Stripe is not configured.");return new Stripe(process.env.STRIPE_SECRET_KEY)}
function checkedExistingSession(session:any,r:any){
 if(!session||session.id!==r.sessionId||session.metadata?.priceAdjustmentId!==String(r._id)||session.currency!=="gbp"||session.amount_total!==Math.round(r.delta*100))throw Error("The original price payment receipt needs review.");
 if(session.status!=="open")return {...session,url:null};if(session.payment_status!=="unpaid")throw Error("The original price payment receipt needs review.");
 const url=approvedStripeCheckoutUrl(session.url);if(!url||new URL(url).pathname!==`/c/pay/${session.id}`)throw Error("The original price payment link needs review.");return {...session,url};
}
function expiredUnpaidEvidence(session:any,r:any){
 if(!session||session.id!==r.sessionId||session.status!=="expired"||session.payment_status!=="unpaid"||session.currency!=="gbp"||session.amount_total!==Math.round(r.delta*100)||session.metadata?.priceAdjustmentId!==String(r._id))throw Error("The original price payment has not been confirmed expired and unpaid.");
 return {sessionId:session.id,status:"expired" as const,paymentStatus:"unpaid" as const,amountPence:session.amount_total,currency:"gbp" as const,checkedAt:Date.now()};
}
async function ensureSession(ctx:any,r:any){
 if(r.status==="applied")return {applied:true};
 if(!await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId:r.bookingId})){
  const paid=await recoverPaidCheckoutReadOnly(stripe(),{sessionId:r.sessionId,createdAt:r.acceptedAt,metadataKey:"priceAdjustmentId",operationId:String(r._id),amountPence:Math.round(r.delta*100)});
  if(!r.sessionId)await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id:r._id,sessionId:paid.id,amountPence:paid.amount_total,status:"paid"});
  return {...paid,url:null};
 }
 if(r.sessionId)return checkedExistingSession(await stripe().checkout.sessions.retrieve(r.sessionId),r);
 // Never recreate a session after the accepted quote expires or its key may be pruned.
 if(r.expiresAt<=Date.now()){
  let scanned=0,match:any=null;for await(const found of stripe().checkout.sessions.list({created:{gte:Math.floor(r.acceptedAt/1000)-5},limit:100})){if(++scanned>100)throw Error("Payment history needs receipt review; no new payment was created.");if(found.metadata?.priceAdjustmentId===r._id){if(match||found.currency!=="gbp"||found.amount_total!==Math.round(r.delta*100))throw Error("The original price payment receipt needs review.");match=found;}}
  if(match){if(match.status==="complete"&&match.payment_status==="paid"||match.status==="expired"&&match.payment_status==="unpaid")await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id:r._id,sessionId:match.id,amountPence:match.amount_total,status:match.status==="complete"?"paid":"expired_unpaid"});else if(match.status==="open"&&match.payment_status==="unpaid")await ctx.runMutation(internal.rentalPriceState.bindSession,{id:r._id,sessionId:match.id,url:match.url??""});else throw Error("The original price payment receipt needs review.");return checkedExistingSession(match,{...r,sessionId:match.id});}
  throw Error("The original price payment needs review before the proposal can close.")}
 if(process.env.RENTAL_CHECKOUT_ENABLED!=="true"&&!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY??""))throw Error("Rental payments are not enabled.");
 await ctx.runQuery(internal.rentalPriceState.authorizeNewSession,{id:r._id});
 const origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
 const s=await stripe().checkout.sessions.create({mode:"payment",adaptive_pricing:{enabled:false},customer_email:r.acceptedEmail,expires_at:Math.floor(r.expiresAt/1000),line_items:[{quantity:1,price_data:{currency:"gbp",unit_amount:Math.round(r.delta*100),product_data:{name:"DB Cinema · accepted rental price adjustment",description:`Revised rental payment £${r.newTotal.toFixed(2)}. Deposit and damage/late-fee permission unchanged.`}}}],success_url:`${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${origin}/account?rental=${r.bookingId}#chat`,metadata:{priceAdjustmentId:r._id},payment_intent_data:{metadata:{priceAdjustmentId:r._id}}},{idempotencyKey:`dbc-rental-price-${r._id}`});
 if(!s.url)throw Error("Payment link is unavailable. Retry to recover the original link.");
 await ctx.runMutation(internal.rentalPriceState.bindSession,{id:r._id,sessionId:s.id,url:s.url});return s;
}
export const accept=action({args:{token:v.string(),id:v.id("rental_price_adjustments"),expectedNewTotal:v.number(),expectedDelta:v.number()},handler:async(ctx,a):Promise<any>=>ensureSession(ctx,await ctx.runMutation(internal.rentalPriceState.accept,a))});
export const decrease=action({args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),newTotal:v.number(),expectedSnapshot:v.string(),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.rentalPriceState.authorizeAdminWrite,{token:a.token,operation:"rentalPricePayments.decrease"});if(!a.confirmed)throw Error("Review and confirm the refund first.");
 const prior=await ctx.runQuery(internal.rentalPriceState.refundRetry,{bookingId:a.bookingId,requestId:a.requestId,newTotal:a.newTotal});if(prior)return ctx.runAction(api.checkout.refundRental,{token:a.token,bookingId:a.bookingId,requestId:a.requestId,...prior});
 const q:any=await ctx.runQuery(api.rentalPriceState.preview,{token:a.token,bookingId:a.bookingId,newTotal:a.newTotal});if(q.direction!=="decrease"||q.snapshot!==a.expectedSnapshot)throw Error("The rental changed. Review the new price again.");
 return ctx.runAction(api.checkout.refundRental,{token:a.token,bookingId:a.bookingId,requestId:a.requestId,amountPence:Math.round(-q.delta*100),reason:`Rental price adjusted to £${q.newTotal.toFixed(2)}`,expectedSnapshot:a.expectedSnapshot});
}});
async function fulfill(ctx:any,s:Stripe.Checkout.Session){
 const id=s.metadata?.priceAdjustmentId;if(!id)throw Error("Price payment metadata missing.");const c:any=await ctx.runQuery(internal.rentalPriceState.context,{id});if(!c)throw Error("Price proposal missing.");let r=c.request;
 if(s.status!=="complete"||s.payment_status!=="paid")return {bookingId:r.bookingId,paid:false,closed:false};
 if((r.sessionId&&s.id!==r.sessionId)||s.currency!=="gbp"||s.amount_total!==Math.round(r.delta*100))throw Error("Price checkout receipt mismatch.");
 const pi=typeof s.payment_intent==="string"?s.payment_intent:s.payment_intent?.id;if(!pi)throw Error("Price payment missing.");const intent=await stripe().paymentIntents.retrieve(pi);
 if(intent.status!=="succeeded"||intent.currency!=="gbp"||intent.amount_received!==s.amount_total||intent.metadata.priceAdjustmentId!==id)throw Error("Stripe has not confirmed the accepted price payment.");
 if(!r.sessionId){await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id,sessionId:s.id,amountPence:s.amount_total,status:"paid"});r={...r,sessionId:s.id};}
 const result:any=await ctx.runMutation(internal.rentalPriceState.applyPaid,{id,sessionId:s.id,paymentIntentId:pi,amountPence:intent.amount_received});
 if(result.closed){const initial=r.refundReceipt??{paymentIntentId:pi,amountPence:intent.amount_received,attemptedAt:Date.now(),status:"unknown"};const persist=async(receipt:any)=>{await ctx.runMutation(internal.rentalPriceState.recordRefund,{id,receipt})};await persist(initial);const receipt=await recoverApprovedRefund(stripe(),initial,{currency:"GBP",now:Date.now(),idempotencyKey:`dbc-closed-price-${id}`,metadata:{dbc_price_adjustment:id},maxRefunds:100,persist});await persist(receipt);}
 return {bookingId:r.bookingId,paid:true,closed:!!result.closed};
}
export const finalize=internalAction({args:{sessionId:v.string()},handler:async(ctx,a):Promise<any>=>fulfill(ctx,await stripe().checkout.sessions.retrieve(a.sessionId))});
export const withdraw=action({args:{token:v.string(),id:v.id("rental_price_adjustments")},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.rentalPriceState.authorizeAdminWrite,{token:a.token,operation:"rentalPricePayments.withdraw"});const c:any=await ctx.runQuery(internal.rentalPriceState.context,{id:a.id});if(!c)throw Error("Price proposal missing.");const r=c.request;
 if(r.sessionId){let s=await stripe().checkout.sessions.retrieve(r.sessionId);if(s.status==="complete")return fulfill(ctx,s);if(s.status==="open")s=await stripe().checkout.sessions.expire(s.id);const evidence=expiredUnpaidEvidence(s,r);await ctx.runMutation(internal.rentalPriceState.close,{id:a.id,status:"withdrawn",expiredSessionEvidence:evidence});return {withdrawn:true};}
 // A creation response may have been lost; recover the original session before withdrawing.
 else if(r.status==="accepted")throw Error("The original price payment needs review before withdrawal.");
 await ctx.runMutation(internal.rentalPriceState.close,{id:a.id,status:"withdrawn"});return {withdrawn:true};
}});
export const reconcile=internalAction({args:{},handler:async(ctx):Promise<void>=>{const rows:any[]=await ctx.runQuery(internal.rentalPriceState.pending,{});for(const r of rows){try{if(r.status==="refund_pending")requirePriceRefundRecovery(r);if(r.sessionId){const s=await stripe().checkout.sessions.retrieve(r.sessionId);if(r.status==="refund_pending"&&(s.status!=="complete"||s.payment_status!=="paid"))throw Error("The original paid price receipt needs review before checking its refund.");if(s.status==="complete"){const outcome=await fulfill(ctx,s);if(r.status==="refund_pending"&&(!outcome.paid||!outcome.closed))throw Error("The original price refund needs review.");}else if(s.status==="expired")await ctx.runMutation(internal.rentalPriceState.close,{id:r._id,status:"expired",expiredSessionEvidence:expiredUnpaidEvidence(s,r)});}else if(r.status==="awaiting_acceptance"&&r.expiresAt<=Date.now())await ctx.runMutation(internal.rentalPriceState.close,{id:r._id,status:"expired"});else if(r.status==="accepted")await ensureSession(ctx,r);await ctx.runMutation(internal.rentalPriceState.reconciliationResult,{id:r._id});}catch(e){await ctx.runMutation(internal.rentalPriceState.reconciliationResult,{id:r._id,error:e instanceof Error?e.message:"Payment receipt needs review"});}}}});

export const resumeReview=action({args:{token:v.string(),id:v.id("rental_price_adjustments"),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{await ctx.runMutation(internal.rentalPriceState.authorizeAdminWrite,{token:a.token,operation:"rentalPricePayments.resumeReview"});if(!a.confirmed)throw Error("Confirm resuming the original price request first.");const r:any=await ctx.runMutation(internal.rentalPriceState.resumeReview,{id:a.id});const s:any=await ensureSession(ctx,r);if(s.status==="complete"){const outcome=await fulfill(ctx,s);if(r.status==="refund_pending"&&(!outcome.paid||!outcome.closed))throw Error("The original paid price receipt needs review before checking its refund.");return outcome;}if(r.status==="refund_pending")throw Error("The original paid price receipt needs review before checking its refund.");return {resumed:true};}});

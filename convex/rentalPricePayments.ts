"use node";
import Stripe from "stripe";
import {action,internalAction} from "./_generated/server";
import {internal,api} from "./_generated/api";
import {v} from "convex/values";
import {recoverApprovedRefund} from "./lib/approvedRefund";
import {recoverPaidCheckoutReadOnly} from "./lib/pendingSourceCheckoutRecovery";
import {approvedStripeCheckoutUrl} from "../src/lib/chatLinks";
import {requirePriceRefundRecovery} from "./lib/priceRefundRecovery";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

function stripe(){if(!process.env.STRIPE_SECRET_KEY)throw Error("Stripe is not configured.");return new Stripe(process.env.STRIPE_SECRET_KEY)}
function assertPriceSession(session: Stripe.Checkout.Session, request: {_id: string; sessionId?: string; delta: number}) {
  if (!session || session.id !== request.sessionId || session.metadata?.priceAdjustmentId !== String(request._id) ||
      session.currency !== "gbp" || session.amount_total !== Math.round(request.delta * 100))
    throw Error("The original price payment receipt needs review.");
}

function checkedExistingSession(session: Stripe.Checkout.Session, request: {_id: string; sessionId?: string; delta: number}) {
  assertPriceSession(session, request);
  if (session.status !== "open") return {...session, url: null};
  if (session.payment_status !== "unpaid") throw Error("The original price payment receipt needs review.");
  const url = approvedStripeCheckoutUrl(session.url, session.id);
  if (!url) throw Error("The original price payment link needs review.");
  return {...session, url};
}

async function expiredUnpaidEvidence(client: Stripe, session: Stripe.Checkout.Session, request: {_id: string; sessionId?: string; delta: number}) {
  assertPriceSession(session, request);
  const amountPence = Math.round(request.delta * 100);
  if (session.status !== "expired" || session.payment_status !== "unpaid" || !Number.isSafeInteger(amountPence) || amountPence <= 0)
    throw Error("The original price payment has not been confirmed expired and unpaid.");
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (session.payment_intent && !intentId) throw Error("The original price payment is still unresolved.");
  if (intentId) {
    const intent = await client.paymentIntents.retrieve(intentId);
    if (intent.id !== intentId || intent.status !== "canceled" || intent.amount_received !== 0 ||
        intent.currency !== "gbp" || intent.amount !== amountPence || intent.metadata?.priceAdjustmentId !== String(request._id))
      throw Error("The original price payment is still unresolved.");
  }
  return {sessionId: session.id, status: "expired" as const, paymentStatus: "unpaid" as const, amountPence, currency: "gbp" as const, checkedAt: Date.now()};
}

async function ensureSession(ctx:any,r:any){
 if(r.status==="applied")return {applied:true};
 if(!await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId:r.bookingId})){
  const paid=await recoverPaidCheckoutReadOnly(stripe(),{sessionId:r.sessionId,createdAt:r.acceptedAt,metadataKey:"priceAdjustmentId",operationId:String(r._id),amountPence:Math.round(r.delta*100)});
  if(!r.sessionId)await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id:r._id,sessionId:paid.id,amountPence:paid.amount_total,status:"paid"});
  return {...paid,url:null};
 }
 if(r.sessionId){
  const session=checkedExistingSession(await stripe().checkout.sessions.retrieve(r.sessionId),r);
  if(session.status==="open"&&session.url)await ctx.runQuery(internal.rentalPriceState.authorizeNewSession,{id:r._id,sessionId:r.sessionId});
  return session;
 }
 // Never recreate a session after the accepted quote expires or its key may be pruned.
 if(r.expiresAt<=Date.now()){
  let scanned=0,match:any=null;for await(const found of stripe().checkout.sessions.list({created:{gte:Math.floor(r.acceptedAt/1000)-5},limit:100})){if(++scanned>100)throw Error("Payment history needs receipt review; no new payment was created.");if(found.metadata?.priceAdjustmentId===r._id){if(match||found.currency!=="gbp"||found.amount_total!==Math.round(r.delta*100))throw Error("The original price payment receipt needs review.");match=found;}}
  if(match){if(match.status==="complete"&&match.payment_status==="paid"||match.status==="expired"&&match.payment_status==="unpaid")await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id:r._id,sessionId:match.id,amountPence:match.amount_total,status:match.status==="complete"?"paid":"expired_unpaid"});else if(match.status==="open"&&match.payment_status==="unpaid"){await ctx.runMutation(internal.rentalPriceState.bindSession,{id:r._id,sessionId:match.id,url:match.url??""});return {...match,url:null};}else throw Error("The original price payment receipt needs review.");return checkedExistingSession(match,{...r,sessionId:match.id});}
  throw Error("The original price payment needs review before the proposal can close.")}
 if(process.env.RENTAL_CHECKOUT_ENABLED!=="true"&&!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY??""))throw Error("Rental payments are not enabled.");
 await ctx.runQuery(internal.rentalPriceState.authorizeNewSession,{id:r._id});
 const origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
 const s=await stripe().checkout.sessions.create({mode:"payment",adaptive_pricing:{enabled:false},customer_email:r.acceptedEmail,expires_at:Math.floor(r.expiresAt/1000),line_items:[{quantity:1,price_data:{currency:"gbp",unit_amount:Math.round(r.delta*100),product_data:{name:"DB Cinema · accepted rental price adjustment",description:`Revised rental payment £${r.newTotal.toFixed(2)}. Deposit and damage/late-fee permission unchanged.`}}}],success_url:`${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${origin}/account?rental=${r.bookingId}#chat`,metadata:{priceAdjustmentId:r._id},payment_intent_data:{metadata:{priceAdjustmentId:r._id}}},{idempotencyKey:`dbc-rental-price-${r._id}`});
 const checked=checkedExistingSession(s,{...r,sessionId:s.id});
 if(!checked.url)throw Error("Payment link is unavailable. Retry to recover the original link.");
 await ctx.runMutation(internal.rentalPriceState.bindSession,{id:r._id,sessionId:s.id,url:checked.url});
 await ctx.runQuery(internal.rentalPriceState.authorizeNewSession,{id:r._id,sessionId:s.id});
 return checked;
}
export const accept=action({args:{token:v.string(),id:v.id("rental_price_adjustments"),expectedNewTotal:v.number(),expectedDelta:v.number()},handler:async(ctx,a):Promise<any>=>{
 const request=await ctx.runMutation(internal.rentalPriceState.accept,a);
 if(request.status==="payment_review")return {paymentReviewRequired:true};
 return ensureSession(ctx,request);
}});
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
 if(intent.id!==pi||intent.status!=="succeeded"||intent.currency!=="gbp"||intent.amount_received!==s.amount_total||intent.metadata.priceAdjustmentId!==id)throw Error("Stripe has not confirmed the accepted price payment.");
 if(!r.sessionId){await ctx.runMutation(internal.rentalPriceState.bindRecoveredSession,{id,sessionId:s.id,amountPence:s.amount_total,status:"paid"});r={...r,sessionId:s.id};}
 const result:any=await ctx.runMutation(internal.rentalPriceState.applyPaid,{id,sessionId:s.id,paymentIntentId:pi,amountPence:intent.amount_received});
 if(result.closed){const initial=r.refundReceipt??{paymentIntentId:pi,amountPence:intent.amount_received,attemptedAt:Date.now(),status:"unknown"};const persist=async(receipt:any)=>{await ctx.runMutation(internal.rentalPriceState.recordRefund,{id,receipt})};await persist(initial);const receipt=await recoverApprovedRefund(stripe(),initial,{currency:"GBP",now:Date.now(),idempotencyKey:`dbc-closed-price-${id}`,metadata:{dbc_price_adjustment:id},maxRefunds:100,persist});await persist(receipt);}
 return {bookingId:r.bookingId,paid:true,closed:!!result.closed};
}
export const finalize=internalAction({
 args:{sessionId:v.string()},
 handler:async(ctx,{sessionId}):Promise<{bookingId:string;paid:boolean;closed?:boolean;expired?:boolean}>=>{
  const client=stripe();
  const session=await client.checkout.sessions.retrieve(sessionId);
  if(session.id!==sessionId)throw Error("Price checkout receipt mismatch.");
  if(session.status!=="expired"||session.payment_status!=="unpaid")return fulfill(ctx,session);
  const id=session.metadata?.priceAdjustmentId;
  if(!id)throw Error("Price payment metadata missing.");
  const context=await ctx.runQuery(internal.rentalPriceState.context,{id:id as any});
  if(!context)throw Error("Price proposal missing.");
  const request=context.request;
  const evidence = await expiredUnpaidEvidence(client, session, request);
  await ctx.runMutation(internal.rentalPriceState.close,{id:request._id,status:request.status==="withdrawn"?"withdrawn":"expired",expiredSessionEvidence:evidence});
  return {bookingId:String(request.bookingId),paid:false,expired:true};
 }
});
export const withdraw=action({args:{token:v.string(),id:v.id("rental_price_adjustments"),expectedAccountId:v.optional(v.id("accounts")),bookingId:v.optional(v.id("bookings"))},handler:async(ctx,a):Promise<any>=>{
 await ctx.runMutation(internal.rentalPriceState.authorizeAdminWrite,{token:a.token,operation:"rentalPricePayments.withdraw"});const c:any=await ctx.runQuery(internal.rentalPriceState.context,{id:a.id});if(!c)throw Error("Price proposal missing.");const r=c.request;
 if (a.expectedAccountId || a.bookingId) {
  if (!a.expectedAccountId || !a.bookingId || r.accountId !== a.expectedAccountId || r.bookingId !== a.bookingId ||
      c.booking?.activePriceAdjustmentId !== r._id) throw Error("The selected price proposal changed.");
  await ctx.runQuery(internal.adminGafferScope.recheck, {token:a.token, accountId:a.expectedAccountId, bookingId:a.bookingId, includeArchive:false});
 }
 if (r.sessionId) {
  const client = stripe();
  let session = await client.checkout.sessions.retrieve(r.sessionId);
  assertPriceSession(session, r);
  if (session.status === "open" && session.payment_status === "unpaid") {
   try {
    session = await client.checkout.sessions.expire(r.sessionId);
   } catch (failure) {
    const current = await client.checkout.sessions.retrieve(r.sessionId);
    assertPriceSession(current, r);
    if (current.status === "open") throw failure;
    session = current;
   }
   assertPriceSession(session, r);
  }
  if (session.status === "complete") return fulfill(ctx, session);
  const evidence = await expiredUnpaidEvidence(client, session, r);
  await ctx.runMutation(internal.rentalPriceState.close, {id: a.id, status: "withdrawn", expiredSessionEvidence: evidence});
  return {withdrawn: true};
 }
 // A creation response may have been lost; recover the original session before withdrawing.
 else if(r.status==="accepted")throw Error("The original price payment needs review before withdrawal.");
 await ctx.runMutation(internal.rentalPriceState.close,{id:a.id,status:"withdrawn"});return {withdrawn:true};
}});
export const reconcile = internalAction({
 args: {},
 handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
  const requests = await ctx.runQuery(internal.rentalPriceState.pending, {});
  for (const request of requests) {
   try {
    if (request.status === "refund_pending") requirePriceRefundRecovery(request);
    if (request.sessionId) {
     const client = stripe();
     const session = await client.checkout.sessions.retrieve(request.sessionId);
     if (request.status === "refund_pending" && (session.status !== "complete" || session.payment_status !== "paid"))
      throw Error("The original paid price receipt needs review before checking its refund.");
     assertPriceSession(session, request);
     if (session.status === "complete") {
      const outcome = await fulfill(ctx, session);
      if (request.status === "refund_pending" && (!outcome.paid || !outcome.closed))
       throw Error("The original price refund needs review.");
     } else if (session.status === "expired") {
      const evidence = await expiredUnpaidEvidence(client, session, request);
      await ctx.runMutation(internal.rentalPriceState.close, {id: request._id, status: "expired", expiredSessionEvidence: evidence});
     }
    } else if (request.status === "awaiting_acceptance" && request.expiresAt <= Date.now()) {
     await ctx.runMutation(internal.rentalPriceState.close, {id: request._id, status: "expired"});
    } else if (request.status === "accepted") {
     await ensureSession(ctx, request);
    }
    await ctx.runMutation(internal.rentalPriceState.reconciliationResult, {id: request._id});
   } catch (failure) {
    await ctx.runMutation(internal.rentalPriceState.reconciliationResult, {
     id: request._id, error: failure instanceof Error ? failure.message : "Payment receipt needs review",
    });
   }
  }
 },
});

export const resumeReview=action({args:{token:v.string(),id:v.id("rental_price_adjustments"),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{await ctx.runMutation(internal.rentalPriceState.authorizeAdminWrite,{token:a.token,operation:"rentalPricePayments.resumeReview"});if(!a.confirmed)throw Error("Confirm resuming the original price request first.");const r:any=await ctx.runMutation(internal.rentalPriceState.resumeReview,{id:a.id});const s:any=await ensureSession(ctx,r);if(s.status==="complete"){const outcome=await fulfill(ctx,s);if(r.status==="refund_pending"&&(!outcome.paid||!outcome.closed))throw Error("The original paid price receipt needs review before checking its refund.");return outcome;}if(r.status==="refund_pending")throw Error("The original paid price receipt needs review before checking its refund.");return {resumed:true};}});

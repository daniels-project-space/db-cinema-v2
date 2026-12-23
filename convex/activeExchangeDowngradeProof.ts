"use node";
import Stripe from "stripe";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { signDowngradeProof, type DowngradeProofPayload } from "./lib/activeExchangeDowngradeProof";

/** Read-only Stripe evidence, bound to the exact original charge and refund. */
export async function verifyDowngradeStripeEvidence(stripe: any, frozen: any, merchant: string, live: boolean) {
  const fail=()=>{throw Error("Downgrade provider evidence needs review.");};
  if(!/^acct_[A-Za-z0-9]+$/.test(merchant)||!/^re_[A-Za-z0-9]+$/.test(frozen.refundId)||
    !/^pi_[A-Za-z0-9]+$/.test(frozen.paymentIntentId)||!Number.isSafeInteger(frozen.amountPence)||frozen.amountPence<=0) return fail();
  const account=await stripe.accounts.retrieve();
  if(account.id!==merchant) return fail();
  const session=await stripe.checkout.sessions.retrieve(frozen.sessionId);
  const id=(value:any)=>typeof value==="string"?value:value?.id;
  if(session.id!==frozen.sessionId||session.mode!=="payment"||session.status!=="complete"||session.payment_status!=="paid"||
    session.currency!=="gbp"||session.livemode!==live||session.amount_total!==frozen.checkoutAmountPence||
    id(session.payment_intent)!==frozen.paymentIntentId||id(session.customer)!==frozen.customerId||
    session.metadata?.bookingId!==frozen.bookingId||session.metadata?.rentalPaidPence!==String(frozen.rentalPaidPence)) return fail();
  const intent=await stripe.paymentIntents.retrieve(frozen.paymentIntentId);
  const chargeId=id(intent.latest_charge);
  if(intent.id!==frozen.paymentIntentId||intent.status!=="succeeded"||intent.currency!=="gbp"||intent.livemode!==live||
    intent.amount_received!==frozen.checkoutAmountPence||id(intent.customer)!==frozen.customerId||intent.metadata?.bookingId!==frozen.bookingId||!chargeId) return fail();
  const charge=await stripe.charges.retrieve(chargeId);
  if(charge.id!==chargeId||id(charge.payment_intent)!==intent.id||charge.livemode!==live||charge.currency!=="gbp"||
    charge.payment_method_details?.type!=="card"||!charge.paid||charge.status!=="succeeded"||charge.disputed||
    charge.amount_captured!==intent.amount_received||charge.amount_refunded!==frozen.amountPence) return fail();
  let count=0, matched=false;
  for await(const refund of stripe.refunds.list({payment_intent:intent.id,limit:100})){
    if(++count>100||refund.id!==frozen.refundId||refund.status!=="succeeded"||refund.currency!=="gbp"||
      refund.amount!==frozen.amountPence||id(refund.payment_intent)!==intent.id||id(refund.charge)!==charge.id||
      refund.metadata?.activeExchangeDowngrade!==frozen.operationId||refund.metadata?.sourceIndex!=="0"||matched) return fail();
    matched=true;
  }
  if(!matched) return fail();
  const refreshed=await stripe.charges.retrieve(charge.id);
  if(refreshed.id!==charge.id||id(refreshed.payment_intent)!==intent.id||refreshed.livemode!==live||
    refreshed.currency!=="gbp"||refreshed.payment_method_details?.type!=="card"||!refreshed.paid||refreshed.status!=="succeeded"||
    refreshed.disputed||refreshed.amount_captured!==charge.amount_captured||refreshed.amount_refunded!==frozen.amountPence) return fail();
  return {merchantAccountId:merchant,livemode:live};
}

// Read-only preparation. No conversion endpoint is called here. A durable
// stock-revision reservation and atomic custody/accounting apply are required
// before any dispatch can be enabled.
export const prepareProof=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),stockRevision:v.number()},handler:async(ctx,{id,stockRevision})=>{
  const key=process.env.STRIPE_SECRET_KEY, merchant=process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID;
  const secret=process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED!=="enabled"||!key||!/^(?:sk|rk)_(?:test|live)_/.test(key)||
    !merchant||!secret||!Number.isSafeInteger(stockRevision)||stockRevision<=0) throw Error("Downgrade proof preparation is unavailable.");
  const frozen=await ctx.runQuery((internal as any).activeExchangeDowngrade.conversionProofContext,{id});
  const live=/^(?:sk|rk)_live_/.test(key);
  const verified=await verifyDowngradeStripeEvidence(new Stripe(key),frozen,merchant,live);
  const issuedAt=Date.now();
  const payload:DowngradeProofPayload={version:1,kind:"active_exchange_downgrade_refund_proof",requestId:frozen.requestId,
    fingerprint:frozen.fingerprint,bookingId:frozen.bookingId,bookingRevision:frozen.bookingRevision,stockRevision,
    decisionReceipt:frozen.decisionReceipt,executionReceipt:frozen.executionReceipt,quoteFingerprint:frozen.quoteFingerprint,
    handoverReceipt:frozen.handoverReceipt,operationId:frozen.operationId,refundId:frozen.refundId,
    paymentIntentId:frozen.paymentIntentId,amountPence:frozen.amountPence,currency:"gbp",...verified,issuedAt,expiresAt:issuedAt+60000};
  return await signDowngradeProof(payload,secret);
}});

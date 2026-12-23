"use node";
import Stripe from "stripe";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { createHash } from "node:crypto";

/** Read-only evidence. It does not authorise or initiate a refund. */
export const inspect=internalAction({args:{id:v.id("active_exchange_downgrade_operations"),allowStarted:v.optional(v.boolean())},handler:async(ctx,{id,allowStarted}):Promise<{fingerprint:string;observedAt:number;refundedPence:number}>=>{
  const key=process.env.STRIPE_SECRET_KEY;
  if(process.env.ACTIVE_EXCHANGE_DOWNGRADE_FUNDING_ATTEST_ENABLED!=="enabled"||!key||!/^(?:sk|rk)_(?:test|live)_/.test(key))throw Error("Downgrade funding attestation is unavailable.");
  const snapshot:string=await ctx.runQuery((internal as any).activeExchangeDowngrade.fundingAttestationSnapshot,{id,...(allowStarted?{allowStarted:true}:{})});
  const frozen=JSON.parse(snapshot),stripe=new Stripe(key),live=/^(?:sk|rk)_live_/.test(key);
  const session=await stripe.checkout.sessions.retrieve(frozen.sessionId);
  const sessionPayment=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
  const sessionCustomer=typeof session.customer==="string"?session.customer:session.customer?.id;
  if(session.id!==frozen.sessionId||session.mode!=="payment"||session.status!=="complete"||session.payment_status!=="paid"||session.currency!=="gbp"||session.livemode!==live||session.amount_total!==frozen.checkoutAmountPence||sessionPayment!==frozen.paymentIntentId||sessionCustomer!==frozen.customerId||session.metadata?.bookingId!==frozen.bookingId||session.metadata?.rentalPaidPence!==String(frozen.rentalPaidPence))throw Error("The original checkout funding needs review.");
  const intent=await stripe.paymentIntents.retrieve(frozen.paymentIntentId);
  const customer=typeof intent.customer==="string"?intent.customer:intent.customer?.id;
  const chargeId=typeof intent.latest_charge==="string"?intent.latest_charge:intent.latest_charge?.id;
  if(intent.id!==frozen.paymentIntentId||intent.status!=="succeeded"||intent.currency!=="gbp"||intent.livemode!==live||intent.amount_received!==frozen.checkoutAmountPence||customer!==frozen.customerId||intent.metadata?.bookingId!==frozen.bookingId||!chargeId)throw Error("The original payment funding needs review.");
  const charge=await stripe.charges.retrieve(chargeId);
  const chargeIntent=typeof charge.payment_intent==="string"?charge.payment_intent:charge.payment_intent?.id;
  if(charge.id!==chargeId||chargeIntent!==intent.id||charge.livemode!==live||charge.currency!=="gbp"||charge.payment_method_details?.type!=="card"||!charge.paid||charge.status!=="succeeded"||charge.disputed||charge.amount_captured!==intent.amount_received||!Number.isSafeInteger(charge.amount_refunded)||charge.amount_refunded<0)throw Error("The original charge funding needs review.");
  let refundedPence=0,count=0;
  for await(const refund of stripe.refunds.list({payment_intent:intent.id,limit:100})){
    if(++count>100)throw Error("The refund history needs review.");
    const refundIntent=typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent?.id;
    const refundCharge=typeof refund.charge==="string"?refund.charge:refund.charge?.id;
    if(refundIntent!==intent.id||refundCharge!==charge.id||refund.currency!=="gbp"||!Number.isSafeInteger(refund.amount)||refund.amount<=0||!["succeeded","failed","canceled"].includes(refund.status??""))throw Error("The refund history needs review.");
    if(refund.status==="succeeded")refundedPence+=refund.amount;
    if(!Number.isSafeInteger(refundedPence))throw Error("The refund history needs review.");
  }
  const remainingPence=Math.min(intent.amount_received-refundedPence,frozen.sourceAmountPence-refundedPence);
  if(refundedPence!==charge.amount_refunded||remainingPence<0||!Number.isSafeInteger(remainingPence)||remainingPence<frozen.requestedPence)throw Error("The original payment has insufficient or uncertain refundable funding.");
  // The provider is not transactional with Convex. Re-read after pagination to
  // reject a changed charge before publishing this point-in-time observation.
  const refreshed=await stripe.charges.retrieve(charge.id);
  const refreshedIntent=typeof refreshed.payment_intent==="string"?refreshed.payment_intent:refreshed.payment_intent?.id;
  if(refreshed.id!==charge.id||refreshedIntent!==intent.id||refreshed.livemode!==live||refreshed.currency!=="gbp"||refreshed.payment_method_details?.type!=="card"||refreshed.status!==charge.status||refreshed.paid!==charge.paid||refreshed.disputed!==charge.disputed||refreshed.amount_captured!==charge.amount_captured||refreshed.amount_refunded!==charge.amount_refunded)throw Error("The original charge changed during the funding check.");
  const observedAt=Date.now(),evidence=JSON.stringify({version:1,snapshot,chargeId:charge.id,refundedPence,remainingPence,observedAt});
  const fingerprint=`sha256:${createHash('sha256').update(evidence).digest('hex')}`;
  await ctx.runMutation((internal as any).activeExchangeDowngrade.recordFundingAttestation,{id,snapshot,fingerprint,evidence,observedAt,...(allowStarted?{allowStarted:true}:{})});
  return {fingerprint,observedAt,refundedPence};
}});

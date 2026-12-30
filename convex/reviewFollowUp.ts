"use node";
import { rentalEmail } from "../shared/rentalEmail";
import { REVIEW_PRIZE_GBP } from "../shared/reviewPrize";
import Stripe from "stripe";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { unsubscribeToken } from "./referralMail";
import { reviewPrizeRound,prizeDate,REVIEW_SOCIAL } from "../shared/reviewPrize";
import { reviewFingerprint, reviewGate, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

async function verifiedRefundTotal(stripe:Stripe,paymentIntentId:string,excluded:ReadonlySet<string>=new Set()):Promise<number|null>{
  const seen=new Set<string>();
  let total=0;
  for await(const refund of stripe.refunds.list({payment_intent:paymentIntentId,limit:100})){
    const intent=typeof refund.payment_intent==="string"?refund.payment_intent:refund.payment_intent?.id;
    if(!refund.id||seen.has(refund.id)||intent!==paymentIntentId||refund.status!=="succeeded"||
       refund.currency!=="gbp"||!Number.isSafeInteger(refund.amount)||refund.amount<=0)return null;
    seen.add(refund.id);
    if(!excluded.has(refund.id))total+=refund.amount;
    if(!Number.isSafeInteger(total))return null;
  }
  return total;
}

/** Provider reads only: creating a refund does not mean it succeeded. */
export async function providerReviewGate(b: any, stripe: Stripe): Promise<string | null> {
  if (b.depositAmount > 0) {
    const sources=b.paymentSources??(b.stripePaymentIntentId?[{paymentIntentId:b.stripePaymentIntentId,securityPence:Math.round(b.depositAmount*100)}]:[]);
    const securityByIntent=new Map<string,number>();
    for(const source of sources){if(typeof source.paymentIntentId!=="string"||!source.paymentIntentId||!Number.isSafeInteger(source.securityPence)||source.securityPence<0)return "refund_unverified";const total=(securityByIntent.get(source.paymentIntentId)??0)+source.securityPence;if(!Number.isSafeInteger(total))return "refund_unverified";securityByIntent.set(source.paymentIntentId,total);}
    if(!securityByIntent.size||[...securityByIntent.values()].reduce((sum,amount)=>sum+amount,0)!==Math.round(b.depositAmount*100))return "refund_unverified";
    const excludedRentalRefunds=new Set<string>(b.rentalRefundIds??[]);
    for(const [paymentIntentId,securityPence] of securityByIntent){
      if(!securityPence)continue;
      const refunded=await verifiedRefundTotal(stripe,paymentIntentId,excludedRentalRefunds);
      if(refunded===null||refunded<securityPence)return "refund_pending_or_failed";
    }
  }
  for(const id of b.unappliedSecurityPayments??[]){
    const payment=await stripe.paymentIntents.retrieve(id);
    if(!payment||payment.id!==id||payment.currency!=="gbp"||!Number.isSafeInteger(payment.amount_received)||payment.amount_received<0||!['succeeded','canceled'].includes(payment.status))return "addition_refund_pending_or_failed";
    const refunded=await verifiedRefundTotal(stripe,id);
    if(refunded===null||payment.amount_received!==refunded)return "addition_refund_pending_or_failed";
  }
  const holds = [...new Set([b.stripeDepositIntentId, b.depositHoldRenewalIntentId,
    ...(b.depositHoldPreviousIntentIds ?? [])].filter(Boolean))] as string[];
  if ((b.depositHoldAmount ?? 0) > 0 && !holds.length) return "hold_release_unverified";
  for (const id of holds) {
    const hold = await stripe.paymentIntents.retrieve(id);
    if (!hold || hold.id !== id || !Number.isSafeInteger(hold.amount_received) || hold.amount_received < 0) return "hold_release_unverified";
    if (hold.amount_received > 0) return "deposit_retained";
    if (hold.status !== "canceled") return "hold_release_pending";
  }
  return null;
}
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
export const processDue = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }): Promise<{checked: number; sent: number; queued:number; reasons: Record<string, number>}> => {
    if (!backgroundJobsEnabled()) return { checked: 0, sent: 0, queued: 0, reasons: {} };
    const rows: any[] = await ctx.runQuery(internal.reviewFollowUpState.candidates, {});
    const result = {checked: rows.length, sent: 0,queued:0, reasons: {} as Record<string, number>};
    for (const b of rows) {
      if (b.reviewInvitationMessageId) continue;
      try {
        if (b.contextUnavailable) throw new Error("Review context unavailable");
        let reason = reviewGate(b);
        if (!reason) {
          try {
            reason = process.env.STRIPE_SECRET_KEY
              ? await providerReviewGate(b, new Stripe(process.env.STRIPE_SECRET_KEY))
              : "provider_unconfigured";
          } catch { reason = "provider_unavailable"; }
        }
        result.reasons[reason ?? "fully_settled"] = (result.reasons[reason ?? "fully_settled"] ?? 0) + 1;
        if (dryRun) continue;
        await ctx.runMutation(internal.reviewInvitations.recordEligibility, {
          bookingId: b._id, fingerprint: reviewSettlementFingerprint(b), eligible: !reason,
          expectedRecipient: b.reviewRecipient,
        });
        // The interactive account-chat invitation is canonical for registered renters.
        // Guest rentals without an account continue through the email follow-up.
        if (b.reviewRecipient.accountId) continue;
        const claimed = await ctx.runMutation(internal.reviewFollowUpState.recordCheck, {
          bookingId: b._id, fingerprint: reviewFingerprint(b), reason: reason ?? undefined,
          settlementFingerprint: reviewSettlementFingerprint(b),
          expectedGuestRecipient: b.reviewRecipient.email,
          claim: true,
        });
        if (!claimed) continue;
        result.queued++;
      } catch {
        result.reasons.check_interrupted = (result.reasons.check_interrupted ?? 0) + 1;
        if (dryRun) continue;
        console.error("Rental review follow-up check interrupted", b._id);
        try {
          await ctx.runMutation(internal.reviewFollowUpState.deferInterruptedCheck,{
            bookingId:b._id,
            ...(b.reviewFollowUpCheckedAt===undefined?{}:{checkedAt:b.reviewFollowUpCheckedAt}),
          });
        } catch {
          console.error("Interrupted review check could not be deferred", b._id);
        }
      }
    }
    return result;
  },
});

/** Render once for the private outbox; this does not send email or touch payment providers. */
export const prepareEmail=internalAction({args:{bookingId:v.id("bookings"),deliveryKey:v.string()},handler:async(ctx,{bookingId,deliveryKey})=>{
 const b:any=await ctx.runQuery(internal.reviewFollowUpState.emailContext,{bookingId});
 if(!b?.customerEmail)return null;
      const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
      const round=reviewPrizeRound();
      let promotion="",offersUnsubscribe="";
      if(b.prizeOffersAllowed){try{const optout=unsubscribeToken(b.customerEmail);offersUnsubscribe=`${app}/referrals/unsubscribe#${optout}`;promotion=`<h2>Your set story could win £${REVIEW_PRIZE_GBP}.</h2><p>Leave an honest website review and tell us about your shoot. Follow @${REVIEW_SOCIAL.handle}, share a public set-experience post, tag us and clearly disclose #ad / prize entry. Submit your evidence by ${prizeDate(round.deadline)}, 23:59 UK time.</p><p>One £${REVIEW_PRIZE_GBP} cash prize twice a year, judged for originality (50%), craft insight (30%) and clarity (20%) by an independent judge. Star rating and praise do not affect the result. UK residents aged 18+. One entry per rental; security must be fully refunded and every hold released with no deductions. Winner announced within 14 days, payment by ${prizeDate(round.payBy)}.</p><p><a href="${app}/rental-stories">Enter and track your steps</a> · <a href="${app}/legal/review-prize">Competition terms</a></p><p>You opted into offers. <a href="${app}/referrals/unsubscribe#${optout}">Unsubscribe from offers</a>.</p>`;}catch{/* Without a working unsubscribe link send the ordinary review request only. */}}
      const encore=b.encoreOffersAllowed&&offersUnsubscribe?`<h2>Your next story gets more room.</h2><p>Leave an honest review after a qualifying clean rental to progress in Encore. Every rating counts equally, and reviewing is optional.</p><p>Your largest single rental saving applies at checkout. Gear only; delivery and security are excluded.</p>${!promotion?`<p>You opted into offers. <a href="${offersUnsubscribe}">Unsubscribe from offers</a>.</p>`:""}`:"";
      return {to:b.customerEmail,deliveryKey,promotional:!!promotion||!!encore,cleanReturnRequired:!!promotion||!!encore,subject:encore?"Your clean return counts toward Encore":promotion?`Your rental story could win £${REVIEW_PRIZE_GBP} · DB Cinema`:"How was your DB Cinema rental?",
        html:rentalEmail({title:"Thanks for your next great story",preview:"Your return and security settlement are complete.",url:`${app}/account?rental=${encodeURIComponent(bookingId)}&review=1#rental-review-${bookingId}`,button:"Review your rental",body:`<p>Thanks for renting with us. Your refundable security is fully settled. We welcome your honest review, whatever your experience.</p><p>The form opens in your rental account. If prompted, sign in or create an account with the email used for this booking.</p>${encore}${promotion}<p>${esc(b.lineItems.map((li:any)=>li.title).join(", "))}</p>`})};

}});

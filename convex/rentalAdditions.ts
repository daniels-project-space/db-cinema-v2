"use node";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { hasCashDepositPolicy, ASSESSMENT_SECURITY_POLICY_VERSION, isSetupIntentSecurityPolicy, cardLimitForPolicy, depositForBookingPolicy } from "../shared/rentalSecurity";
import {isSavedCardRental} from "../shared/savedCardSecurity";
import { assertDraftReplacementCreditReady } from "./lib/rentalDraftCredit";
import { assertSameAdditionRequest } from "./lib/additionRequestIdentity";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import {REFUNDABLE_DEPOSIT_POLICY_VERSION} from "../shared/rentalSecurity";
import {canDeferAdditionSecurity,isPickupHoldPolicyVersion,pickupHoldAt} from "../shared/pickupSecurity";
import Stripe from "stripe";
import { additionCreditChoiceAvailable } from "../shared/additionCreditDeadline";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { verifiedCheckoutReceipt, syncStripeMembership } from "./checkout";
import { createHash } from "node:crypto";
import { action, internalAction } from "./_generated/server";
import { internal, api } from "./_generated/api";
import { v, ConvexError } from "convex/values";
const sb = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw Error("Stripe is not configured");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};
const money = (n: number) => Math.round(n * 100);
function sameMoneySnapshot(expected: number, saved: number) {
  return Number.isFinite(expected) && expected >= 0 && Number.isSafeInteger(money(expected)) &&
    Number.isFinite(saved) && saved >= 0 && Number.isSafeInteger(money(saved)) && money(expected) === money(saved);
}
function validateAdditionSession(session: Stripe.Checkout.Session, r: any, existing: boolean) {
  const due = r.cardDuePence ?? money((r.draftReplacement ? (r.baseTotal ?? 0) : 0) + r.lineTotal + r.securityCharge + (r.membershipFee ?? 0));
  const metadata = session.metadata;
  const identityMatches = r.draftReplacement ? metadata?.pendingAdditionId === String(r._id) && metadata?.bookingId === String(r.bookingId) : metadata?.rentalAdditionId === String(r._id) && metadata?.additionBookingId === String(r.bookingId);
  const legacyFunding = existing && r.cardDuePence === undefined && r.creditAppliedPence === undefined && !r.creditOptIn && metadata?.cardDuePence === undefined && metadata?.creditAppliedPence === undefined;
  const fundingMatches = r.draftReplacement || legacyFunding || metadata?.cardDuePence === String(due) && metadata?.creditAppliedPence === String(r.creditAppliedPence ?? 0);
  const legacyPaidMembership = existing && r.membershipCheckoutId && r.membershipLineProtocol !== 1 && session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status ?? "");
  const amountMatches = session.amount_total === due || legacyPaidMembership && session.amount_total === due + money(r.membershipFee ?? 0);
  const statusMatches = session.status === "open" && session.payment_status === "unpaid" || session.status === "expired" && session.payment_status === "unpaid" || session.status === "complete" && ["paid", "unpaid", "no_payment_required"].includes(session.payment_status ?? "");
  if (!Number.isSafeInteger(due) || due < 0 || !identityMatches || !fundingMatches || !amountMatches || session.mode !== (r.membershipCheckoutId ? "subscription" : "payment") || session.currency !== "gbp" || !statusMatches || existing && session.id !== r.sessionId) throw Error("The rental payment needs a provider review: payment amount or currency, identity, or status does not match.");
  if (session.status === "open") {
    const url = approvedStripeCheckoutUrl(session.url);
    if (!url || new URL(url).pathname !== `/c/pay/${session.id}`) throw Error("The rental payment link needs a provider review.");
  }
}
function assertSettledAdditionIdentity(session: Stripe.Checkout.Session, r: any) {
  const identityMatches = r.draftReplacement
    ? session.metadata?.pendingAdditionId === String(r._id) && session.metadata?.bookingId === String(r.bookingId)
    : session.metadata?.rentalAdditionId === String(r._id) && session.metadata?.additionBookingId === String(r.bookingId);
  if (session.id !== r.sessionId || session.mode !== (r.membershipCheckoutId ? "subscription" : "payment") || !identityMatches)
    throw Error("The rental payment identity or mode does not match the saved order.");
}
async function assertSourceForPaymentLink(ctx:any,bookingId:any){
  if(SOURCE_LEVEL_FENCE_READY&&!await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId}))throw Error("Verification is being checked; the original payment remains locked.");
}
function expires(intent: Stripe.PaymentIntent) {
  const c: any = intent.latest_charge;
  return typeof c === "object"
    ? c?.payment_method_details?.card?.capture_before * 1000 || undefined
    : undefined;
}
import { assertAdditionQuoteAccepted } from "./rentalAdditionState";
import { equipmentEnquiryRequestId } from "./lib/equipmentEnquiry";

async function ensureSession(ctx: any, id: any) {
  const state: any = await ctx.runQuery(internal.rentalAdditionState.context, {
    id,
  });
  if (!state?.booking) throw Error("Rental addition missing");
  const { addition: r, booking: b } = state;
  if (r.enquiryMessageId && !state.enquiryReady) throw Error("Verification needs checking before creating an equipment payment link.");
  if(hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt)throw Error("The renter must accept the revised security before payment.");
  if (r.sessionId) {
    const existing = await sb().checkout.sessions.retrieve(r.sessionId);
    if (existing.status === "open") validateAdditionSession(existing, r, true);
    return existing;
  }
  assertAdditionQuoteAccepted(r, b);
  assertDraftReplacementCreditReady(b,r);
  // The recovery worker follows the same original-payment preflight as the owner action.
  if (r.draftReplacement && r.baseSessionId) {
    const original = await sb().checkout.sessions.retrieve(r.baseSessionId);
    if (original.status === "complete" && ["paid","no_payment_required"].includes(original.payment_status)) {
      await ctx.runMutation(internal.rentalAdditionState.close, {
        id,
        refunded: false,
        preserveBooking: true,
      });
      await ctx.runAction(api.checkout.finalize, { sessionId: original.id });
      throw Error(
        "The original checkout completed; this replacement proposal was withdrawn.",
      );
    }
    if (original.status === "open")
      await sb().checkout.sessions.expire(original.id);
    else if (original.status !== "expired")
      throw Error("The original checkout payment is still processing.");
  }
  // Recover an uncertain create response before the fixed session expiry becomes invalid.
  if (Date.now() > r.createdAt + 23.5 * 3600000) {
    throw Error(
      "The previous payment needs a Stripe recovery check before this addition can continue.",
    );
  }
  const amountPence = r.cardDuePence ?? money(
    (r.draftReplacement ? (r.baseTotal ?? 0) : 0) +
    r.lineTotal +
    r.securityCharge + (r.membershipFee ?? 0),
  );
  const amount = amountPence / 100;
  if (!Number.isSafeInteger(money(amount)) || amount < 0 || amount === 0 && !r.membershipCheckoutId)
    throw Error("The rental update has no payable amount");
  const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com")
    .origin;
  let params: Stripe.Checkout.SessionCreateParams = {
      integration_identifier: `db-rental-update-${Array.from(createHash("sha256").update(r.requestId).digest().subarray(0, 8), (n) => String.fromCharCode(97 + (n % 26))).join("")}`,
      custom_text: {
        submit: {
          message: r.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?`You accepted an equipment update with a refundable deposit of £${((r.baseSecurity??0)+r.securityCharge).toFixed(2)} and saved-card permission for evidenced future damage, loss and late-fee payments. Retained deposit reduces the same assessment. Notice and dispute rights remain under your rental agreement.`:hasCashDepositPolicy(r.securityPolicyVersion)?`You accepted an equipment update with refundable deposit £${((r.baseSecurity??0)+r.securityCharge).toFixed(2)} and a combined damage/late-fee card-payment limit of £${r.proposedSavedCardLimit.toFixed(2)}. Retained cash reduces that limit and the same loss. Existing notice and dispute rights remain under your rental agreement.`:isSetupIntentSecurityPolicy(r.securityPolicyVersion)?"No deposit or card hold is added for this equipment update. By paying, you accept the updated rental payment only; any future security claim remains governed by the separately accepted saved-card agreement.":`By paying you accept the updated rental under our [terms](${origin}/legal/terms), including the stated refundable security charge and updated card authorisation. For pickup-scheduled security, the updated hold is requested at pickup on your saved card. Documented late fees and damage are handled under your rental agreement.`,
        },
      },
      mode: "payment",
      adaptive_pricing: {enabled:false},
      expires_at: Math.floor(r.createdAt / 1000) + 24 * 60 * 60,
      customer_email: b.guestEmail,
      customer_creation: "always",
      payment_intent_data: { setup_future_usage: "off_session", metadata: { rentalAdditionId: String(r._id), bookingId: String(r.bookingId), cardDuePence: String(amountPence), creditAppliedPence: String(r.creditAppliedPence ?? 0) } },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "gbp",
            unit_amount: money(amount),
            product_data: {
              name: r.draftReplacement
                ? "Updated DB Cinema rental"
                : "DB Cinema rental item addition",
              description:
                `${r.qty}× ${displayListingTitle(r.title)}. Rental £${r.lineTotal.toFixed(2)}${r.benefitSaving > 0 ? ` after ${r.benefitLabel} saving £${r.benefitSaving.toFixed(2)} (was £${(r.undiscountedLineTotal ?? r.lineTotal + r.benefitSaving).toFixed(2)})` : ""}; ${isSetupIntentSecurityPolicy(r.securityPolicyVersion)?"no deposit or card hold is added under the accepted saved-card terms.":`additional refundable security £${r.securityCharge.toFixed(2)}. Updated card hold £${r.holdTotal.toFixed(2)}.`}${r.draftReplacement ? ` Includes existing rental checkout £${(r.baseTotal ?? 0).toFixed(2)}.` : ""}`.slice(
                  0,
                  500,
                ),
            },
          },
        },
      ],
      success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/account?rental=${r.bookingId}#chat`,
      metadata: r.draftReplacement
        ? { bookingId: r.bookingId, pendingAdditionId: r._id }
        : { rentalAdditionId: r._id, additionBookingId: r.bookingId, cardDuePence: String(amountPence), creditAppliedPence: String(r.creditAppliedPence ?? 0), fundingAttempt: r.creditOptIn ? `credit-${r.creditAppliedPence ?? 0}` : "card" },
    };
  const membershipLineProtocol = await ctx.runMutation(internal.rentalAdditionState.markSessionCreation,{id,creditOptIn:!!r.creditOptIn,creditAppliedPence:r.creditAppliedPence??0});
  if(r.membershipCheckoutId){
    const original:Stripe.Checkout.SessionCreateParams=JSON.parse(r.membershipSessionParams);
    const recurring=(original.line_items??[]).filter(line=>typeof line.price==="string");
    if(original.mode!=="subscription"||recurring.length!==1||!original.customer)throw Error("Original membership checkout is not recoverable.");
    const membershipFeePence = money(r.membershipFee ?? 0);
    if (!Number.isSafeInteger(membershipFeePence) || membershipFeePence < 0 || membershipFeePence > amountPence) throw Error("The membership payment allocation is invalid.");
    if (membershipLineProtocol === 1) (params.line_items![0] as any).price_data.unit_amount = amountPence - membershipFeePence;
    params={...original,...params,mode:"subscription",customer:original.customer,customer_email:undefined,customer_creation:undefined,payment_intent_data:undefined,
      subscription_data:original.subscription_data,
      line_items:[...(params.line_items??[]),...recurring],
      metadata:{...original.metadata,...params.metadata,rentalPaidPence:String(membershipLineProtocol === 1 ? amountPence-membershipFeePence : amountPence),membershipFeePence:String(membershipFeePence)}};
  }
  const idempotencyKey = r.checkoutProtocolVersion === 2 ? `dbc-addition-checkout-${id}-${r.creditOptIn ? `credit-${r.creditAppliedPence ?? 0}` : "card"}` : `dbc-addition-checkout-${id}`;
  const session=await sb().checkout.sessions.create(params,{idempotencyKey});
  validateAdditionSession(session, r, false);
  if (session.status !== "open" || session.payment_status !== "unpaid") throw Error("The rental payment needs a provider review before a link can be sent.");
  if (!session.url) throw Error("Stripe did not provide a payment link");
  await ctx.runMutation(internal.rentalAdditionState.bindSession, {
    id,
    sessionId: session.id,
    url: session.url,
  });
  return session;
}
async function recoverPreparedSecurity(ctx: any, r: any): Promise<Stripe.PaymentIntent> {
  if (!r.securityCreationParams || !r.securityCreationPreparedAt) throw Error("The pending security authorisation needs reconciliation");
  const params: Stripe.PaymentIntentCreateParams = JSON.parse(r.securityCreationParams);
  let intent: Stripe.PaymentIntent | undefined;
  if (Date.now() >= r.securityCreationPreparedAt + 23 * 3600000) {
    for await (const found of sb().paymentIntents.list({ customer: params.customer as string, created: { gte: Math.floor(r.securityCreationPreparedAt / 1000) - 5 }, limit: 100 })) {
      if (found.metadata.rentalAdditionId === r._id && found.metadata.purpose === "replacement_rental_security_hold") { intent = await sb().paymentIntents.retrieve(found.id, { expand: ["latest_charge"] }); break; }
    }
    if (!intent) throw Error("The unresolved security authorisation needs provider reconciliation; no new hold was created");
  } else {
    try { intent = await sb().paymentIntents.create(params, { idempotencyKey: `dbc-addition-security-${r._id}` }); }
    catch (e: any) {
      const known = e?.raw?.payment_intent?.id ?? e?.payment_intent?.id;
      if (!known) throw e;
      intent = await sb().paymentIntents.retrieve(known, { expand: ["latest_charge"] });
    }
  }
  const customer = typeof intent.customer === "string" ? intent.customer : intent.customer?.id;
  const method = typeof intent.payment_method === "string" ? intent.payment_method : intent.payment_method?.id;
  if (intent.amount !== params.amount || intent.currency !== "gbp" || intent.capture_method !== "manual" || customer !== params.customer || method !== params.payment_method || intent.metadata.rentalAdditionId !== r._id || intent.metadata.bookingId !== r.bookingId || intent.metadata.purpose !== "replacement_rental_security_hold") throw Error("Recovered security authorisation does not match its prepared request");
  await ctx.runMutation(internal.rentalAdditionState.bindHold, { id: r._id, intentId: intent.id, status: intent.status === "requires_capture" ? "held" : intent.status === "requires_action" ? "requires_action" : "failed", expiresAt: expires(intent) });
  return intent;
}

async function withdraw(ctx: any, id: any): Promise<{ pending: boolean; needsAttention?: boolean; outcome: "closed" | "refunded" | "pending" | "needs_review" }> {
  const state: any = await ctx.runQuery(internal.rentalAdditionState.context, {
    id,
  });
  if (!state?.addition || !state.booking) throw Error("The item proposal or rental could not be found. Check the rental and payment history.");
  const closeUnpaid = async (preserveBooking = false) => {
    await ctx.runMutation(internal.rentalAdditionState.close, {id,refunded:false,...(preserveBooking ? {preserveBooking:true} : {})});
    const closed: any = await ctx.runQuery(internal.rentalAdditionState.context, {id});
    if (!closed?.booking || closed.addition?.status !== "expired") throw Error("The proposal closure could not be confirmed. Check the rental and payment history.");
    return {pending:false,outcome:"closed" as const};
  };
  const r: any = await ctx.runMutation(internal.rentalAdditionState.beginWithdrawal, { id });
  if (["applied", "applied_draft"].includes(r.status))
    throw Error(
      "This item is already part of the rental. Use rental refund or cancellation controls.",
    );
  if (["refunded", "expired"].includes(r.status)) return {pending:false,outcome:r.status === "refunded" && r.withdrawalRefundStatus === "succeeded" && !!r.withdrawalRefundId && !!r.paymentIntentId ? "refunded" : "closed"};
  if(hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt&&!r.sessionId&&!r.paymentIntentId)return await closeUnpaid(true);
  if (r.creditOptIn && r.checkoutProtocolVersion === 2 && !r.sessionId && !r.sessionCreationPending && !r.paymentIntentId && !r.securityCreationPending && !r.holdIntentId) {
    return await closeUnpaid(true);
  }
  if (!r.sessionId && r.sessionCreationPending && Date.now() > r.createdAt + 23.5 * 3600000) {
    const client = sb();
    const results = await client.checkout.sessions.list({ created: { gte: Math.floor(r.createdAt / 1000) - 5, lte: Math.floor((r.createdAt + 24 * 3600000) / 1000) }, limit: 100 });
    if (results.has_more) throw Error("The withdrawal payment needs provider reconciliation.");
    const matches = results.data.filter(session => session.metadata?.rentalAdditionId === String(id));
    let candidates = matches;
    if (r.previousPaymentSessionId) {
      if (matches.filter(session => session.id === r.previousPaymentSessionId).length !== 1) throw Error("The original payment needs provider reconciliation.");
      const prior = await client.checkout.sessions.retrieve(r.previousPaymentSessionId);
      if (prior.id !== r.previousPaymentSessionId || prior.status !== "expired" || prior.payment_status !== "unpaid" || prior.mode !== "payment" || prior.currency !== "gbp" || prior.amount_total !== money(r.lineTotal + r.securityCharge) || prior.metadata?.rentalAdditionId !== String(id) || prior.metadata?.additionBookingId !== String(r.bookingId) || prior.metadata?.creditAppliedPence !== "0") throw Error("The original payment needs provider reconciliation.");
      candidates = matches.filter(session => session.id !== r.previousPaymentSessionId);
    }
    if (candidates.length !== 1) throw Error("The withdrawal payment needs provider reconciliation.");
    const recovered = await client.checkout.sessions.retrieve(candidates[0].id);
    const due = r.cardDuePence ?? money(r.lineTotal + r.securityCharge);
    if (recovered.id !== candidates[0].id || recovered.mode !== "payment" || recovered.currency !== "gbp" || recovered.amount_total !== due || recovered.metadata?.rentalAdditionId !== String(id) || recovered.metadata?.additionBookingId !== String(r.bookingId) || recovered.metadata?.cardDuePence !== String(due) || recovered.metadata?.creditAppliedPence !== String(r.creditAppliedPence ?? 0) || r.previousPaymentSessionId && recovered.metadata?.fundingAttempt !== `credit-${r.creditAppliedPence ?? 0}`) throw Error("The withdrawal payment needs provider reconciliation.");
    await ctx.runMutation(internal.rentalAdditionState.bindWithdrawalRecoveredSession, { id, sessionId: recovered.id });
    r.sessionId = recovered.id;
  }
  if (
    (!r.draftReplacement||hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt) &&
    !r.sessionId &&
    !r.paymentIntentId &&
    r.lineTotal + r.securityCharge === 0
  ) {
    return await closeUnpaid();
  }
  const session = await ensureSession(ctx, id);
  const bound: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
  if (bound?.addition) Object.assign(r, bound.addition);
  if (session.status === "open")
    Object.assign(session, await sb().checkout.sessions.expire(session.id));
  else if (session.status !== "expired" && !(session.status === "complete" && r.membershipCheckoutId && session.payment_status === "no_payment_required") && session.payment_status !== "paid")
    throw Error(
      "The addition payment is still processing. Wait for its provider result.",
    );
  const paid = session.payment_status === "paid";
  const noPayment = !!r.membershipCheckoutId && session.status === "complete" && session.payment_status === "no_payment_required";
  const complete = paid || noPayment;
  const expected = r.cardDuePence ?? money((r.draftReplacement ? r.baseTotal ?? 0 : 0) + r.lineTotal + r.securityCharge + (r.membershipFee ?? 0));
  if (session.id !== r.sessionId || complete && (session.status !== "complete" || session.currency !== "gbp" || session.amount_total !== expected || noPayment && expected !== 0)) throw Error("Withdrawal session does not match the saved order");
  if (complete) assertSettledAdditionIdentity(session, r);
  const receipt = complete ? await verifiedCheckoutReceipt(sb(), session) : undefined;
  if(noPayment&&r.draftReplacement&&!['applied','applied_draft','refunded','expired'].includes(r.status)&&!await ctx.runMutation(internal.rentalAdditionState.markZeroDraftReceipt,{id,sessionId:session.id}))throw Error("The zero-payment rental receipt needs reconciliation.");
  if (complete && r.membershipCheckoutId) {
    const member = bound?.membershipCheckout, account = bound?.membershipAccount;
    const customer = typeof session.customer === "string" ? session.customer : session.customer?.id;
    const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    if (!member || !account || member.bookingId !== r.bookingId || member.sessionId !== session.id || customer !== account.stripeCustomerId || !subId || member.subscriptionId && member.subscriptionId !== subId || r.withdrawalMembershipSubscriptionId && r.withdrawalMembershipSubscriptionId !== subId) throw Error("Membership withdrawal ownership mismatch");
    let sub = await sb().subscriptions.retrieve(subId);
    const assertSubscription = (candidate: Stripe.Subscription) => {
      const subCustomer = typeof candidate.customer === "string" ? candidate.customer : candidate.customer.id;
      if (candidate.id !== subId || subCustomer !== customer || candidate.metadata.membershipCheckoutId !== r.membershipCheckoutId || candidate.metadata.bookingId !== r.bookingId || candidate.metadata.membershipTier !== member.tier || candidate.metadata.accountEmail !== account.email || account.membershipActive && account.stripeSubscriptionId !== subId) throw Error("Membership withdrawal subscription mismatch");
    };
    assertSubscription(sub);
    if (sub.status !== "canceled") {
      try { sub = await sb().subscriptions.cancel(subId, { invoice_now: false, prorate: false }); }
      catch (error) { const current = await sb().subscriptions.retrieve(subId); if (current.status !== "canceled") throw error; sub = current; }
    }
    assertSubscription(sub);
    if (sub.status !== "canceled") throw Error("The membership cancellation is not confirmed");
    await syncStripeMembership(ctx, sub);
    await ctx.runMutation(internal.rentalAdditionState.recordMembershipWithdrawal, { id, subscriptionId: subId });
  }
  const payment = receipt?.paymentIntentId;
  if (paid && payment) {
    await ctx.runMutation(internal.rentalAdditionState.markPaid, {
      id,
      paymentIntentId: payment,
      amountPence:session.amount_total??0,
      receiptSessionId:session.id,
    });
    let refund: Stripe.Refund | undefined;
    if (r.withdrawalRefundId) refund = await sb().refunds.retrieve(r.withdrawalRefundId);
    else {
      // Recover an accepted refund whose response/binding was lost, including
      // after Stripe's idempotency window, without issuing another refund.
      for await (const found of sb().refunds.list({ payment_intent: payment, limit: 100 })) {
        if (found.metadata?.rentalAdditionWithdrawalId === id) {
          if (refund) {
            await ctx.runMutation(internal.rentalAdditionState.markWithdrawalRefundReview, { id, paymentIntentId: payment });
            throw Error("Multiple withdrawal refunds need provider reconciliation. The rental remains locked.");
          }
          refund = found;
        }
      }
      if (!refund) {
        if (!Number.isSafeInteger(r.withdrawalRefundAttemptWindowStartedAt) || Date.now() >= r.withdrawalRefundAttemptWindowStartedAt + 23 * 3600000) {
          await ctx.runMutation(internal.rentalAdditionState.markWithdrawalRefundReview, { id, paymentIntentId: payment });
          throw Error("The withdrawal refund needs provider reconciliation before another attempt. The rental remains locked.");
        }
        refund = await sb().refunds.create({ payment_intent: payment, ...(r.withdrawalRefundExactAmount ? { amount: session.amount_total! } : {}), metadata: { rentalAdditionWithdrawalId: id } }, { idempotencyKey: `dbc-addition-withdraw-${id}` });
      }
    }
    const refundPayment = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
    if (refundPayment !== payment || refund.currency !== "gbp" || refund.amount !== session.amount_total) throw Error("Withdrawal refund does not match the saved payment");
    await ctx.runMutation(internal.rentalAdditionState.recordWithdrawalRefund, { id, paymentIntentId: payment, refundId: refund.id, status: refund.status ?? "pending", amountPence: refund.amount });
    if (refund.status !== "succeeded") { const needsAttention = ["failed", "canceled", "requires_action"].includes(refund.status ?? ""); return { pending: true, needsAttention, outcome: needsAttention ? "needs_review" : "pending" }; }
  } else if (paid) throw Error("Paid withdrawal has no confirmed payment");
  const latest: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
  if (latest?.addition) Object.assign(r, latest.addition);
  if (r.securityCreationPending) {
    await recoverPreparedSecurity(ctx, r);
    const recovered: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
    if (recovered?.addition) Object.assign(r, recovered.addition);
  }
  if (r.holdIntentId && r.holdIntentId !== r.oldHoldId) {
    const hold = await sb().paymentIntents.retrieve(r.holdIntentId);
    if (hold.amount_received > 0) throw Error("The captured replacement security payment needs financial reconciliation before closing");
    if (
      [
        "requires_capture",
        "requires_action",
        "requires_confirmation",
        "requires_payment_method",
      ].includes(hold.status)
    )
      {
        const cancelled = await sb().paymentIntents.cancel(hold.id, {}, { idempotencyKey: `dbc-addition-hold-close-${id}` });
        if (cancelled.status !== "canceled") throw Error("The replacement security authorisation has not been released");
      }
    else if (hold.status !== "canceled") throw Error("The replacement security payment needs financial reconciliation before closing");
  }
  await ctx.runMutation(internal.rentalAdditionState.close, {
    id,
    refunded: paid,
  });
  const closed: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
  if (!closed?.booking || closed.addition?.status !== (paid ? "refunded" : "expired")) throw Error("The proposal closure could not be confirmed. Check the rental and payment history.");
  return { pending: false, outcome:paid ? "refunded" : "closed" };
}
async function releaseReplacedHold(ctx: any, r: any) {
  if (!r.holdIntentId || !r.oldHoldId || r.holdIntentId === r.oldHoldId) return;
  const old = await sb().paymentIntents.retrieve(r.oldHoldId);
  if (
    [
      "requires_capture",
      "requires_action",
      "requires_confirmation",
      "requires_payment_method",
    ].includes(old.status)
  )
    await sb().paymentIntents.cancel(
      old.id,
      {},
      { idempotencyKey: `dbc-addition-old-hold-${r._id}` },
    );
  await ctx.runMutation(internal.bookings.clearPreviousHold, {
    bookingId: r.bookingId,
    intentId: r.oldHoldId,
  });
}
async function finish(
  ctx: any,
  id: any,
  session: Stripe.Checkout.Session,
): Promise<{
  bookingId: string;
  status: string;
  clientSecret?: string;
  closed?: boolean;
}> {
  const state: any = await ctx.runQuery(internal.rentalAdditionState.context, {
    id,
  });
  if (!state) throw Error("Addition missing");
  const { addition: r, booking: b } = state;
  const noPayment=r.membershipCheckoutId&&session.status==="complete"&&session.payment_status==="no_payment_required";
  if (session.id !== r.sessionId || session.status !== "complete" || session.currency !== "gbp" || session.payment_status !== "paid"&&!noPayment)
    throw Error("Addition payment has not completed");
  const expectedCardPence = r.cardDuePence ?? money(
      (r.draftReplacement ? (r.baseTotal ?? 0) : 0) +
        r.lineTotal +
        r.securityCharge + (r.membershipFee??0),
    );
  if (session.amount_total !== expectedCardPence || r.creditOptIn && (session.metadata?.cardDuePence !== String(expectedCardPence) || session.metadata?.creditAppliedPence !== String(r.creditAppliedPence ?? 0)))
    throw Error("Addition paid amount does not match the saved order");
  assertSettledAdditionIdentity(session, r);
  const receipt = await verifiedCheckoutReceipt(sb(), session);
  if (["refunded", "expired"].includes(r.status))
    return { bookingId: r.bookingId, status: r.status, closed: true };
  if(noPayment&&r.draftReplacement&&!['applied','applied_draft'].includes(r.status)&&!await ctx.runMutation(internal.rentalAdditionState.markZeroDraftReceipt,{id,sessionId:session.id}))throw Error("The zero-payment rental receipt needs reconciliation.");
  if (r.withdrawalRequestedAt) {
    const result = await withdraw(ctx, id);
    return { bookingId: r.bookingId, status: result?.pending ? "refund_pending" : "refunded", closed: !result?.pending };
  }
  if (["applied", "applied_draft"].includes(r.status)) {
    if (r.status === "applied") await releaseReplacedHold(ctx, r);
    return { bookingId: r.bookingId, status: b?.depositHoldStatus??"held" };
  }
  const payment = receipt.paymentIntentId;
  if (!payment&&!noPayment) throw Error("Paid addition has no card payment");
  if (r.creditOptIn && payment) {
    const intent = await sb().paymentIntents.retrieve(payment);
    if (intent.id !== payment || intent.status !== "succeeded" || intent.amount_received !== expectedCardPence || intent.currency !== "gbp" || intent.metadata.rentalAdditionId !== String(r._id) || intent.metadata.bookingId !== String(r.bookingId) || intent.metadata.cardDuePence !== String(expectedCardPence) || intent.metadata.creditAppliedPence !== String(r.creditAppliedPence ?? 0))
      throw Error("The Stripe payment does not match the selected account-credit amount.");
  }
  if(payment)await ctx.runMutation(internal.rentalAdditionState.markPaid, {
    id,
    paymentIntentId: payment,
    amountPence:session.amount_total??0,
    receiptSessionId:session.id,
  });
  if (!r.draftReplacement && Date.now() > r.createdAt + 24 * 3600000) {
    if (!await ctx.runMutation(internal.rentalAdditionState.markPaidRecoveryReview, { id }))
      throw Error("The paid addition changed while it was being recovered. Check its current state.");
    return { bookingId: r.bookingId, status: "needs_review", closed: false };
  }
  if (
    !b ||
    b.cancellationDecision ||
    b.returnDecision ||
    !["pending_payment", "confirmed", "active"].includes(b.status)
  ) {
    const result = await withdraw(ctx, id);
    return { bookingId: r.bookingId, status: result?.pending ? "refund_pending" : "refunded", closed: !result?.pending };
  }
  if (r.draftReplacement) {
    let applied:any;
    try{
      applied = await ctx.runMutation(internal.rentalAdditionState.apply, {
        id,draftReceipt:{sessionId:session.id,...receipt,...(session.customer_details?.email??session.customer_email?{checkoutRecipientEmail:session.customer_details?.email??session.customer_email??undefined}:{})},
      });
    }catch(error){
      if(error instanceof ConvexError&&typeof error.data==="object"&&error.data!==null&&(error.data as {code?:unknown}).code==="PAID_DRAFT_CREDIT_REVIEW")
        await ctx.runMutation(internal.rentalAdditionState.markPaidDraftCreditReview,{id,sessionId:session.id,...(receipt.paymentIntentId?{paymentIntentId:receipt.paymentIntentId}:{}),amountTotalPence:receipt.amountTotalPence,paymentStatus:receipt.paymentStatus});
      throw error;
    }
    if (applied.closed) {
      const result = await withdraw(ctx, id);
      return { bookingId: r.bookingId, status: result?.pending ? "refund_pending" : "refunded", closed: !result?.pending };
    }
    return { bookingId: r.bookingId, status: "draft_applied" };
  }
  if(!payment && !(r.creditOptIn && (r.cardDuePence ?? 1) === 0))throw Error("An item addition requires a saved rental payment.");
  if(!isSavedCardRental(b)&&isPickupHoldPolicyVersion(b.securityHoldPolicyVersion)&&pickupHoldAt(b)>Date.now()){
    if(!canDeferAdditionSecurity(b)||r.holdIntentId||r.securityCreationPending)throw Error("Resolve the existing security authorisation before updating the pickup hold.");
    const result=await ctx.runMutation(internal.rentalAdditionState.apply,{id});
    if(result.reason === "inventory_or_exposure_unavailable") {
      if (!await ctx.runMutation(internal.rentalAdditionState.markPaidRecoveryReview, { id })) throw Error("The paid addition changed while it was being recovered. Check its current state.");
      return { bookingId: r.bookingId, status: "needs_review", closed: false };
    }
    if(result.closed){const result=await withdraw(ctx,id);return {bookingId:r.bookingId,status:result?.pending?"refund_pending":"refunded",closed:!result?.pending};}
    return {bookingId:r.bookingId,status:"scheduled"};
  }
  let intent: Stripe.PaymentIntent | null = null;
  if (r.holdTotal > 0) {
    if (r.holdIntentId)
      intent = await sb().paymentIntents.retrieve(r.holdIntentId, {
        expand: ["latest_charge"],
      });
    else if (
      r.holdTotal === (b.depositHoldAmount ?? 0) &&
      b.stripeDepositIntentId
    ) {
      const old = await sb().paymentIntents.retrieve(b.stripeDepositIntentId, {
        expand: ["latest_charge"],
      });
      if (old.status === "requires_capture" && (expires(old) ?? 0) > Date.now())
        intent = old;
    }
    if (!intent && r.securityCreationPending) intent = await recoverPreparedSecurity(ctx, r);
    if (!intent) {
      const paid = payment ? await sb().paymentIntents.retrieve(payment) : null;
      if (paid && paid.id !== payment) throw Error("Addition card payment does not match the checkout.");
      const customer =
        typeof session.customer === "string"
          ? session.customer
          : session.customer?.id;
      const method = paid ?
        typeof paid.payment_method === "string"
          ? paid.payment_method
          : paid.payment_method?.id : null;
      if (!customer || !method)
        throw Error("Addition card details are unavailable");
      const params: Stripe.PaymentIntentCreateParams = {
        amount: money(r.holdTotal), currency: "gbp", customer, payment_method: method,
        allowed_payment_method_types: ["card"], capture_method: "manual", confirm: true, off_session: true, expand: ["latest_charge"],
        metadata: { bookingId: r.bookingId, rentalAdditionId: id, purpose: "replacement_rental_security_hold" },
      };
      const prepared: any = await ctx.runMutation(internal.rentalAdditionState.beginSecurityAuthorization, { id, params: JSON.stringify(params) });
      if (prepared.closed) {
        const result = await withdraw(ctx, id);
        return { bookingId: r.bookingId, status: result?.pending ? "refund_pending" : "refunded", closed: !result?.pending };
      }
      const pending: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
      intent = await recoverPreparedSecurity(ctx, pending.addition);
    }
    const status =
      intent.status === "requires_capture"
        ? "held"
        : intent.status === "requires_action"
          ? "requires_action"
          : "failed";
    const expiry = expires(intent);
    await ctx.runMutation(internal.rentalAdditionState.bindHold, {
      id,
      intentId: intent.id,
      status,
      expiresAt: expiry,
    });
    if (status !== "held")
      return {
        bookingId: r.bookingId,
        status,
        clientSecret:
          status === "requires_action"
            ? (intent.client_secret ?? undefined)
            : undefined,
      };
    if (!expiry || expiry <= Date.now())
      throw Error("The replacement card hold has expired");
  }
  const result = await ctx.runMutation(internal.rentalAdditionState.apply, {
    id,
  });
  if (result.reason === "inventory_or_exposure_unavailable") {
    if (!await ctx.runMutation(internal.rentalAdditionState.markPaidRecoveryReview, { id })) throw Error("The paid addition changed while it was being recovered. Check its current state.");
    return { bookingId: r.bookingId, status: "needs_review", closed: false };
  }
  if (result.closed) {
    const result = await withdraw(ctx, id);
    return { bookingId: r.bookingId, status: result?.pending ? "refund_pending" : "refunded", closed: !result?.pending };
  }
  await releaseReplacedHold(ctx, {
    ...r,
    holdIntentId: intent?.id ?? r.holdIntentId,
  });
  return { bookingId: r.bookingId, status: "held" };
}

async function applyFullyCreditFundedAddition(ctx: any, r: any) {
  const id = r._id ?? r.id;
  const state: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
  r = state?.addition;
  const booking = state?.booking;
  if (!r || !booking || !r.creditOptIn || r.cardDuePence !== 0 || r.securityCharge > 0)
    throw Error("This addition still needs a card payment.");
  if (!isSavedCardRental(booking) && !canDeferAdditionSecurity(booking)) {
    const hold = booking.stripeDepositIntentId
      ? await sb().paymentIntents.retrieve(booking.stripeDepositIntentId, { expand: ["latest_charge"] })
      : null;
    if (!hold || hold.status !== "requires_capture" || (expires(hold) ?? 0) <= Date.now() || r.holdTotal !== (booking.depositHoldAmount ?? 0))
      throw Error("Resolve the existing security authorisation before adding this item. Your credit remains reserved, not spent.");
    await ctx.runMutation(internal.rentalAdditionState.bindHold, { id: r._id, intentId: hold.id, status: "held", expiresAt: expires(hold) });
  }
  const result = await ctx.runMutation(internal.rentalAdditionState.apply, { id });
  if (result.closed) {
    await ctx.runMutation(internal.rentalAdditionState.close, { id, refunded: false });
    throw Error("This rental can no longer accept the item. Your account credit was released.");
  }
  return { bookingId: r.bookingId, status: "held", applied: true };
}
export const start = action({
  args: {
    expectedSnapshot:v.optional(v.string()),
    expectedQuote:v.optional(v.string()),
    token: v.string(),
    bookingId: v.id("bookings"),
    requestId: v.string(),
    listingId: v.id("listings"),
    qty: v.number(),
    reason: v.string(),
    start: v.optional(v.number()),
    end: v.optional(v.number()),
    complimentary: v.optional(v.boolean()),
    enquiryMessageId: v.optional(v.id("messages")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ url: string; id: string; applied?: boolean;awaitingAcceptance?:boolean }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, {
      token: args.token,
      fn: "rentalAdditions.start",
    });
    if (args.enquiryMessageId) {
      if (!args.expectedQuote || !args.expectedSnapshot) throw Error("Review the exact equipment quote first.");
      args = { ...args, requestId: await equipmentEnquiryRequestId(args.enquiryMessageId, args) };
    }
    let r: any = await ctx.runQuery(internal.rentalAdditionState.existing, {
      requestId: args.requestId,
    });
    if (r) assertSameAdditionRequest(r, args);
    if (!r) {
      const b: any = await ctx.runQuery(
        internal.rentalOperations.refundContext,
        { bookingId: args.bookingId },
      );
      if (!b) throw Error("Rental missing");
      assertDraftReplacementCreditReady(b,{draftReplacement:b.status==="pending_payment"});
      if (b.status === "pending_payment" && !b.stripeCheckoutSessionId)
        throw Error("The initial checkout is still being prepared");
      r = await ctx.runMutation(internal.rentalAdditionState.prepare, args);
    }
    if (r.enquiryMessageId) return { url: "", id: r._id, awaitingAcceptance: true };
    if(process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED === "true" && !r.quoteAcceptance)return {url:"",id:r._id,awaitingAcceptance:true};
    if(process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED === "true"){const state:any=await ctx.runQuery(internal.rentalAdditionState.context,{id:r._id});if(!state?.booking)throw Error("Rental missing");assertAdditionQuoteAccepted(state.addition,state.booking);}
    if(r.draftReplacement){const state:any=await ctx.runQuery(internal.rentalAdditionState.context,{id:r._id});if(!state?.booking)throw Error("Rental missing");assertDraftReplacementCreditReady(state.booking,r);}
    if(args.expectedQuote && r.reviewQuote!==args.expectedQuote) throw Error("Addition request has changed.");
    if(hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt)return {url:"",id:r._id,awaitingAcceptance:true};
    // Reserve and validate the proposed order before expiring its original checkout.
    // Every retry attests the original provider state until the replacement is bound.
    if (r.draftReplacement && !r.sessionId && r.baseSessionId) {
      const original = await sb().checkout.sessions.retrieve(r.baseSessionId);
      if (original.status === "complete" && ["paid","no_payment_required"].includes(original.payment_status)) {
        await ctx.runMutation(internal.rentalAdditionState.close, {
          id: r._id,
          refunded: false,
          preserveBooking: true,
        });
        await ctx.runAction(api.checkout.finalize, { sessionId: original.id });
        throw Error(
          "The original checkout completed. Refresh the rental before adding items.",
        );
      }
      if (original.status === "open")
        await sb().checkout.sessions.expire(original.id);
      else if (original.status !== "expired")
        throw Error(
          "The original payment is processing. Retry this saved proposal after its provider result.",
        );
    }
    if (!r.draftReplacement && r.creditOptIn && r.cardDuePence === 0) {
      await applyFullyCreditFundedAddition(ctx, r);
      return { url: "", id: r._id, applied: true };
    }
    if (!r.draftReplacement && r.lineTotal + r.securityCharge === 0) {
      const state: any = await ctx.runQuery(
        internal.rentalAdditionState.context,
        { id: r._id },
      );
      if(isSavedCardRental(state.booking)||canDeferAdditionSecurity(state.booking)){
        const result=await ctx.runMutation(internal.rentalAdditionState.apply,{id:r._id});
        if(result.closed)throw Error("This rental can no longer accept the item");
        return {url:"",id:r._id,applied:true};
      }
      const hold = state.booking?.stripeDepositIntentId
        ? await sb().paymentIntents.retrieve(
            state.booking.stripeDepositIntentId,
            { expand: ["latest_charge"] },
          )
        : null;
      if (
        !hold ||
        hold.status !== "requires_capture" ||
        (expires(hold) ?? 0) <= Date.now() ||
        r.holdTotal !== (state.booking.depositHoldAmount ?? 0)
      )
        throw Error(
          "Resolve the existing security hold before adding this complimentary item",
        );
      await ctx.runMutation(internal.rentalAdditionState.bindHold, {
        id: r._id,
        intentId: hold.id,
        status: "held",
        expiresAt: expires(hold),
      });
      const result = await ctx.runMutation(internal.rentalAdditionState.apply, {
        id: r._id,
      });
      if (result.closed)
        throw Error("This rental can no longer accept the item");
      return { url: "", id: r._id, applied: true };
    }
    const session = await ensureSession(ctx, r._id);
    if (!session.url) throw Error("The addition checkout is no longer open");
    await assertSourceForPaymentLink(ctx,r.bookingId);
    return { url: session.url, id: r._id };
  },
});
export const withdrawByOwner = action({
  args: { token: v.string(), id: v.id("rental_additions") },
  handler: async (ctx, { token, id }) => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, {
      token,
      fn: "rentalAdditions.withdraw",
    });
    const result = await withdraw(ctx, id);
    return { ok: true, pending: result.pending, needsAttention: !!result.needsAttention, outcome: result.outcome };
  },
});
export const finalizePaid = internalAction({
  args: { id: v.id("rental_additions"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) =>
    finish(ctx, id, await sb().checkout.sessions.retrieve(sessionId)),
});

export const captureStripeSuccessReceipt = internalAction({
  args: {
    additionId: v.string(), bookingId: v.string(), paymentIntentId: v.string(),
    amountPence: v.number(), creditPence: v.number(), succeededAt: v.number(),
    eventId: v.string(), livemode: v.boolean(),
  },
  handler: async (ctx, { eventId, livemode, ...evidence }): Promise<void> => {
    const target = await ctx.runQuery(internal.rentalAdditionState.stripeSuccessReceiptTarget, evidence);
    if (!target || target.recorded) return;
    const { addition } = target;
    if (!addition.sessionId) throw Error("The equipment addition checkout is not bound yet.");
    const session = await sb().checkout.sessions.retrieve(addition.sessionId);
    const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (session.id !== addition.sessionId || session.mode !== "payment" || session.livemode !== livemode ||
        session.currency !== "gbp" || session.amount_total !== evidence.amountPence ||
        session.metadata?.rentalAdditionId !== evidence.additionId ||
        session.metadata?.additionBookingId !== evidence.bookingId ||
        session.metadata?.cardDuePence !== String(evidence.amountPence) ||
        session.metadata?.creditAppliedPence !== String(evidence.creditPence)) return;
    // Stripe may deliver the succeeded event before the Checkout Session exposes its intent.
    if (!intent && session.status === "open") throw Error("The equipment addition payment is not visible on its checkout yet.");
    if (intent !== evidence.paymentIntentId) return;
    await ctx.runMutation(internal.rentalAdditionState.recordStripeSuccessReceipt, {
      ...evidence, additionId: addition._id, eventId, livemode, sessionId: session.id,
    });
  },
});
async function recoverAdditionWithEvidence(ctx: any, id: any): Promise<{ status: string }> {
  const state: any = await ctx.runQuery(internal.rentalAdditionState.context, { id });
  const addition = state?.addition;
  if (!addition || !state.booking) throw Error("Item addition unavailable.");
  if (["applied", "applied_draft"].includes(addition.status)) return { status: "paid" };
  if (["expired", "refunded"].includes(addition.status)) return { status: "closed" };
  if (addition.draftReplacement || addition.membershipCheckoutId || addition.withdrawalRequestedAt || !["confirmed", "active"].includes(state.booking.status) || state.booking.cancellationDecision || state.booking.returnDecision) return { status: "needs_review" };
  const client = sb();
  let sessionId = addition.sessionId;
  if (!sessionId) {
    const results = await client.checkout.sessions.list({ created: { gte: Math.floor(addition.createdAt / 1000) - 5, lte: Math.floor((addition.createdAt + 24 * 3600000) / 1000) }, limit: 100 });
    const matches = results.data.filter(session => session.metadata?.rentalAdditionId === String(id) || session.metadata?.pendingAdditionId === String(id));
    if (results.has_more) return { status: "needs_review" };
    if (matches.length === 1 && !addition.previousPaymentSessionId) sessionId = matches[0].id;
    else if (matches.length === 2 && addition.creditOptIn && addition.previousPaymentSessionId && matches.some(session => session.id === addition.previousPaymentSessionId)) {
      const previous = await client.checkout.sessions.retrieve(addition.previousPaymentSessionId);
      const replacement = matches.find(session => session.id !== addition.previousPaymentSessionId);
      if (!replacement || previous.id !== addition.previousPaymentSessionId || previous.status !== "expired" || previous.payment_status !== "unpaid" || previous.mode !== "payment" || previous.currency !== "gbp" || previous.amount_total !== money(addition.lineTotal + addition.securityCharge) || previous.metadata?.rentalAdditionId !== String(id) || previous.metadata?.additionBookingId !== String(addition.bookingId) || previous.metadata?.creditAppliedPence !== "0") return { status: "needs_review" };
      const candidate = await client.checkout.sessions.retrieve(replacement.id);
      if (candidate.id !== replacement.id || candidate.metadata?.fundingAttempt !== `credit-${addition.creditAppliedPence ?? 0}`) return { status: "needs_review" };
      sessionId = candidate.id;
    } else return { status: "needs_review" };
  }
  let session = await client.checkout.sessions.retrieve(sessionId);
  const due = addition.cardDuePence ?? money(addition.lineTotal + addition.securityCharge);
  if (session.id !== sessionId || session.mode !== "payment" || session.currency !== "gbp" || session.amount_total !== due || session.metadata?.rentalAdditionId !== String(id) || session.metadata?.additionBookingId !== String(addition.bookingId) || addition.creditOptIn && (session.metadata?.cardDuePence !== String(due) || session.metadata?.creditAppliedPence !== String(addition.creditAppliedPence ?? 0))) return { status: "needs_review" };
  await ctx.runMutation(internal.rentalAdditionState.bindRecoveredSession, { id, sessionId });
  if (session.status === "complete" && session.payment_status === "paid") {
    const result = await finish(ctx, id, session);
    return { status: result.status === "needs_review" ? "needs_review" : ["held", "scheduled"].includes(result.status) ? "paid" : "processing" };
  }
  if (session.status === "open" && Date.now() > addition.createdAt + 24 * 3600000) session = await client.checkout.sessions.expire(sessionId);
  if (session.status === "expired" && session.payment_status === "unpaid") {
    await ctx.runMutation(internal.rentalAdditionState.close, { id, refunded: false });
    return { status: "closed" };
  }
  return { status: "processing" };
}
export const recoverPayment = action({
  args: { token: v.string(), id: v.id("rental_additions") },
  handler: async (ctx, { token, id }): Promise<{ status: string }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "rentalAdditions.recoverPayment" });
    return await recoverAdditionWithEvidence(ctx, id);
  },
});
export const sync = action({
  args: { sessionId: v.string() },
  handler: async (
    ctx,
    { sessionId },
  ): Promise<{
    bookingId: string;
    status: string;
    clientSecret?: string;
    closed?: boolean;
  }> => {
    const session = await sb().checkout.sessions.retrieve(sessionId);
    const id = session.metadata?.rentalAdditionId;
    if (!id) throw Error("Not an item addition checkout");
    return finish(ctx, id, session);
  },
});
export const reconcile = internalAction({
  args: {},
  handler: async (ctx): Promise<{ checked: number }> => {
    const rows: any[] = await ctx.runQuery(
      internal.rentalAdditionState.open,
      {},
    );
    let recoveryChecks = 0;
    for (const r of rows) {
      try {
        if (!r.withdrawalRequestedAt && !r.draftReplacement && r.creditOptIn && r.cardDuePence === 0) {
          await applyFullyCreditFundedAddition(ctx, r);
          continue;
        }
        if (r.withdrawalRequestedAt) { await withdraw(ctx, r._id); continue; }
        if (!r.draftReplacement && r.status === "paid" && r.paymentIntentId && Date.now() > r.createdAt + 24 * 3600000) {
          await ctx.runMutation(internal.rentalAdditionState.markPaidRecoveryReview, { id: r._id });
          continue;
        }
        if (!r.sessionId && Date.now() > r.createdAt + 23.5 * 3600000) {
          if (recoveryChecks >= 2) continue;
          recoveryChecks++;
          const recovery = await recoverAdditionWithEvidence(ctx, r._id);
          if (recovery.status === "needs_review") await ctx.runMutation(internal.rentalAdditionState.markSessionRecoveryReview, { id: r._id });
          continue;
        }
        if (!r.draftReplacement && Date.now() > r.createdAt + 24 * 3600000 && r.sessionId) {
          const session = await sb().checkout.sessions.retrieve(r.sessionId);
          if (session.id !== r.sessionId) throw Error("Addition payment needs reconciliation.");
          if (session.status === "complete" && session.payment_status === "paid") await finish(ctx, r._id, session);
          else if (session.payment_status === "unpaid" && ["open", "expired"].includes(session.status ?? "")) await withdraw(ctx, r._id);
          else throw Error("Addition payment needs reconciliation.");
          continue;
        }
        if(hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt){if(!r.sessionId&&Date.now()>r.createdAt+23*3600000)await withdraw(ctx,r._id);continue;}
        if (!r.draftReplacement && r.lineTotal + r.securityCharge === 0)
          continue;
        const session = await ensureSession(ctx, r._id);
        if (session.status === "complete" && (session.payment_status === "paid" || r.draftReplacement && session.payment_status === "no_payment_required")) {
          if (r.draftReplacement)
            await ctx.runAction(api.checkout.finalize, {
              sessionId: session.id,
            });
          else await finish(ctx, r._id, session);
        } else if (session.status === "expired" && session.payment_status === "unpaid" && !r.paymentIntentId)
          await ctx.runMutation(internal.rentalAdditionState.close, {
            id: r._id,
            refunded: false,
          });
      } catch (e) {
        console.error(
          "Rental addition reconciliation pending",
          r._id,
          String(e),
        );
        if (!r.sessionId && Date.now() > r.createdAt + 23.5 * 3600000) await ctx.runMutation(internal.rentalAdditionState.markSessionRecoveryReview, { id: r._id });
      } finally {
        await ctx.runMutation(internal.rentalAdditionState.touch, {
          id: r._id,
        });
      }
    }
    return { checked: rows.length };
  },
});

/** Customer can approve the bank challenge for the owner's saved proposal, never edit it. */
export const continueAcceptedQuote = action({
  args: { token: v.string(), bookingId: v.id("bookings"), additionId: v.id("rental_additions"), expectedSnapshot: v.string() },
  handler: async (ctx, args): Promise<{ status: string; url?: string }> => {
    const customer: any = await ctx.runQuery(api.rentalAdditionState.customerState, { token: args.token, bookingId: args.bookingId });
    if (!customer || (!customer.quoteAcceptanceEnabled && process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED !== "true") || customer.id !== args.additionId || customer.quoteAcceptanceRequired || customer.quoteAcceptanceSnapshot !== args.expectedSnapshot) throw Error("Review the current equipment quote first.");
    const state: any = await ctx.runQuery(internal.rentalAdditionState.context, { id: args.additionId });
    if (!state?.booking || state.booking._id !== args.bookingId || state.booking.activeAdditionId !== args.additionId) throw Error("The equipment quote is no longer available.");
    assertAdditionQuoteAccepted(state.addition, state.booking);
    if (customer.requiresAcceptance) return { status: "security_acceptance_required" };
    if (!state.addition.draftReplacement && state.addition.lineTotal + state.addition.securityCharge === 0) {
      return { status: "team_completion_required" };
    }
    const session = await ensureSession(ctx, args.additionId);
    if (session.status === "complete" && session.payment_status === "paid") {
      if (state.addition.draftReplacement) {
        await ctx.runAction(api.checkout.finalize, { sessionId: session.id });
        return { status: "pending" };
      }
      const result = await finish(ctx, args.additionId, session);
      return { status: result.status };
    }
    if (session.status !== "open" || !session.url) throw Error("The payment status needs checking before continuing.");
    await assertSourceForPaymentLink(ctx, args.bookingId);
    return { status: "awaiting_payment", url: session.url };
  },
});

export const resumeByCustomer = action({
  args: { token: v.string(), bookingId: v.id("bookings"), additionId: v.id("rental_additions"), expectedSessionId: v.string() },
  handler: async (
    ctx,
    { token, bookingId, additionId, expectedSessionId },
  ): Promise<{ status: string; clientSecret?: string }> => {
    const r: any = await ctx.runQuery(api.rentalAdditionState.customerState, {
      token,
      bookingId,
    });
    if (r?.id !== additionId || r.sessionId !== expectedSessionId) {
      const outcome: any = await ctx.runQuery(internal.rentalAdditionState.customerAppliedOutcome, { token, bookingId, additionId });
      if (outcome?.id === additionId) return { status: outcome.holdStatus ?? "held" };
      throw Error("The item addition or payment session changed. Refresh before continuing.");
    }
    if (!r.sessionId)
      throw Error("No item addition is waiting for bank approval");
    const session = await sb().checkout.sessions.retrieve(r.sessionId);
    if (session.payment_status !== "paid")
      return { status: "awaiting_payment" };
    if (session.metadata?.pendingAdditionId) {
      const result = await ctx.runAction(api.checkout.finalize, {
        sessionId: session.id,
      });
      return {
        status: result.holdStatus ?? "pending",
        clientSecret: result.holdClientSecret,
      };
    }
    return finish(ctx, r.id, session);
  },
});

export const useAccountCredit = action({
  args: { token: v.string(), bookingId: v.id("bookings"), additionId: v.id("rental_additions"), expectedAmount: v.number(), expectedRentalCharge: v.number(), expectedSecurityCharge: v.number(), expectedSessionId: v.optional(v.string()) },
  handler: async (ctx, { token, bookingId, additionId, expectedAmount, expectedRentalCharge, expectedSecurityCharge, expectedSessionId }): Promise<{ status: string; url?: string; applied?: boolean }> => {
    const current: any = await ctx.runQuery(api.rentalAdditionState.customerState, { token, bookingId });
    if (current?.id !== additionId || current.status === "applied" || current.status === "applied_draft") {
      const outcome: any = await ctx.runQuery(internal.rentalAdditionState.customerAppliedOutcome, { token, bookingId, additionId });
      if (outcome?.id === additionId && outcome.creditApplied) return { status: outcome.status, applied: true };
      throw Error("This item addition is not eligible for account credit.");
    }
    const expectedSourceSessionId = current.creditOptIn ? current.creditChoiceSourceSessionId ?? undefined : current.sessionId ?? undefined;
    if (!sameMoneySnapshot(expectedAmount, current.amount) || !sameMoneySnapshot(expectedRentalCharge, current.rentalCharge) ||
      !sameMoneySnapshot(expectedSecurityCharge, current.securityCharge) || expectedSessionId !== expectedSourceSessionId)
      throw Error("The item addition quote or payment changed. Refresh it before choosing account credit.");
    if (current.status !== "awaiting_payment" || current.draftReplacement || current.requiresAcceptance)
      throw Error("This item addition is not eligible for account credit.");
    if (current.creditOptIn) {
      if (current.cardDuePence === 0) return applyFullyCreditFundedAddition(ctx, current);
      const session = await ensureSession(ctx, current.id);
      if (session.status === "complete" && session.payment_status === "paid") {
        const result = await finish(ctx, current.id, session);
        return { status: result.status, applied: result.status === "held" };
      }
      if (!session.url) throw Error("The secure payment link is unavailable.");
      await assertSourceForPaymentLink(ctx,bookingId);
      return { status: "awaiting_payment", url: session.url };
    }
    if (!current.availableAccountCreditPence) throw Error("No account credit is available for this item addition.");
    let expiredOriginalSession = false;
    if (current.sessionId) {
      let session = await sb().checkout.sessions.retrieve(current.sessionId);
      if (session.status === "complete" && session.payment_status === "paid") {
        const result = await finish(ctx, current.id, session);
        return { status: result.status, applied: result.status === "held" };
      }
      if(session.id!==current.sessionId || !["open","expired"].includes(session.status ?? "") || session.payment_status!=="unpaid")throw Error("The current payment is still processing. Wait for its result before switching to account credit.");
      if(!additionCreditChoiceAvailable(current.expiresAt-24*3600000,Date.now(),money(current.rentalCharge),money(current.securityCharge),current.availableAccountCreditPence))throw Error("This item quote is too close to expiry to switch payment methods. Ask the team for a fresh quote.");
      if (session.status === "open") session = await sb().checkout.sessions.expire(session.id);
      if (session.status === "complete" && session.payment_status === "paid") {
        const result = await finish(ctx, current.id, session);
        return { status: result.status, applied: result.status === "held" };
      }
      if (session.id !== current.sessionId || session.status !== "expired" || session.payment_status !== "unpaid") throw Error("The current payment is still processing. Wait for its result before switching to account credit.");
      expiredOriginalSession = true;
    }
    let selected: any;
    try {
      if(!additionCreditChoiceAvailable(current.expiresAt-24*3600000,Date.now(),money(current.rentalCharge),money(current.securityCharge),current.availableAccountCreditPence))throw Error("This item quote is too close to expiry to switch payment methods. Ask the team for a fresh quote.");
      selected = await ctx.runMutation(internal.rentalAdditionState.selectAccountCredit, {
        token,
        bookingId,
        additionId: current.id,
        expectedSessionId: current.sessionId ?? undefined,
        expectedRentalCharge,
        expectedSecurityCharge,
      });
    } catch (error) {
      if (expiredOriginalSession) await ctx.runMutation(internal.rentalAdditionState.withdrawExpiredCreditSwitch, { id: current.id, sessionId: current.sessionId });
      throw error;
    }
    if (selected.cardDuePence === 0) {
      const result = await applyFullyCreditFundedAddition(ctx, selected);
      return { status: result.status, applied: true };
    }
    let session: Stripe.Checkout.Session;
    try {
      session = await ensureSession(ctx, selected._id);
    } catch (error) {
      if (Date.now() > current.expiresAt - 30 * 60000 && selected.creditReservationId)
        await ctx.runMutation(internal.rentalAdditionState.withdrawUnstartedCreditSwitch, { id: selected._id, creditReservationId: selected.creditReservationId });
      throw error;
    }
    if (session.status === "complete" && session.payment_status === "paid") {
      const result = await finish(ctx, selected._id, session);
      return { status: result.status, applied: result.status === "held" };
    }
    if (!session.url) throw Error("The secure payment link is unavailable.");
    await assertSourceForPaymentLink(ctx,bookingId);
    return { status: "awaiting_payment", url: session.url };
  },
});

export const acceptEquipmentSecurity=action({args:{token:v.string(),bookingId:v.id("bookings"),additionId:v.id("rental_additions"),expectedDeposit:v.number(),expectedLimit:v.number(),confirmed:v.boolean()},handler:async(ctx,a):Promise<any>=>{const customer:any=await ctx.runQuery(api.rentalAdditionState.customerState,{token:a.token,bookingId:a.bookingId});if(!customer||customer.id!==a.additionId)throw Error("Rental addition missing");const state:any=await ctx.runQuery(internal.rentalAdditionState.context,{id:a.additionId});if(!state?.booking)throw Error("Rental addition missing");assertDraftReplacementCreditReady(state.booking,state.addition);const r:any=await ctx.runMutation(internal.rentalAdditionState.acceptSecurity,a);if(!r.draftReplacement&&r.lineTotal+r.securityCharge===0)return ctx.runMutation(internal.rentalAdditionState.apply,{id:r._id});const session=await ensureSession(ctx,r._id);if(session.payment_status==="paid"){if(r.draftReplacement)return ctx.runAction(api.checkout.finalize,{sessionId:session.id});return finish(ctx,r._id,session);}await assertSourceForPaymentLink(ctx,a.bookingId);return {url:session.url};}});

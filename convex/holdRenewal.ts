"use node";

import Stripe from "stripe";
import {
  PICKUP_HOLD_RENEWAL_LEAD_MS,
  isCheckoutHoldPolicy,
  pickupHoldEligible,
} from "../shared/pickupSecurity";
import { action, internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import { sendRentalContextEmail } from "./lib/rentalContextEmail";
import { checkoutSessionState } from "./lib/checkoutSessionRecovery";
import { isCardOnlyRentalSession, rentalCardMethodExclusions } from "./lib/rentalStripePaymentMethods";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

function stripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not configured");
  return new Stripe(key);
}

function captureBefore(intent: Stripe.PaymentIntent): number | undefined {
  const charge = intent.latest_charge;
  if (!charge || typeof charge === "string") return undefined;
  const seconds = (charge as any).payment_method_details?.card?.capture_before;
  return typeof seconds === "number" ? seconds * 1000 : undefined;
}

/** A requested amount is not proof that the full value remains authorised. */
function renewedHoldExpiry(intent: Stripe.PaymentIntent): number | undefined {
  const expiresAt = captureBefore(intent);
  return intent.status === "requires_capture" && intent.amount_received === 0 &&
    Number.isSafeInteger(intent.amount) && intent.amount > 0 &&
    intent.amount_capturable === intent.amount && Number.isFinite(expiresAt) && expiresAt! > Date.now()
    ? expiresAt : undefined;
}

async function notify(ctx: any, bookingId: any, deliveryKey: string, email: string | null, subject: string, html: string) {
  if (email) await sendRentalContextEmail(ctx, bookingId, deliveryKey, { to: email, subject, html });
}

async function releasePrevious(ctx: any, bookingId: any, ids: string[], sb: Stripe) {
  for (const id of ids) {
    try {
      const old = await sb.paymentIntents.retrieve(id);
      const released = ["requires_capture", "requires_action", "requires_payment_method", "requires_confirmation"].includes(old.status) && !old.amount_received
        ? await sb.paymentIntents.cancel(id) : old;
      // A request is not proof of release. Preserve pending/captured receipts
      // for recovery rather than claiming their funds have been released.
      if (released.status !== "canceled" || released.amount_received > 0) continue;
      await ctx.runMutation(internal.bookings.clearPreviousHold, { bookingId, intentId: id });
    } catch (error) {
      console.error("Unable to release superseded security hold", id, error);
    }
  }
}

function stripeId(value: any): string | undefined { return typeof value === "string" ? value : value?.id; }
async function renewalIntentMatches(ctx: any, bookingId: any, oldId: string, intent: Stripe.PaymentIntent, sb: Stripe) {
  const b: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
  const pickupAt = intent.metadata?.pickupAt === undefined ? undefined : Number(intent.metadata.pickupAt);
  if (!b || intent.metadata?.bookingId !== String(bookingId) || intent.metadata?.purpose !== "security_hold_renewal" ||
    intent.metadata.replaces !== oldId || intent.id === oldId || intent.capture_method !== "manual" ||
    intent.currency !== "gbp" || intent.amount !== Math.round(b.amount * 100) ||
    (pickupAt !== undefined && (!Number.isSafeInteger(pickupAt) || !isCheckoutHoldPolicy({securityHoldPolicyVersion:b.securityHoldPolicyVersion}) || b.pickupAt !== pickupAt))) return false;
  const old = await sb.paymentIntents.retrieve(oldId);
  const customer = stripeId(old.customer), method = stripeId(old.payment_method);
  return old.metadata?.bookingId === String(bookingId) && !!customer && customer === stripeId(intent.customer) && !!method &&
    (method === stripeId(intent.payment_method) || (!intent.payment_method && ["canceled", "requires_payment_method"].includes(intent.status) && intent.amount_received === 0));
}

async function reconcile(ctx: any, bookingId: any, oldId: string, newId: string, sb: Stripe): Promise<string> {
  const intent = await sb.paymentIntents.retrieve(newId, { expand: ["latest_charge"] });
  if (!await renewalIntentMatches(ctx, bookingId, oldId, intent, sb)) throw Error("Rental card authorisation does not match. Please contact us.");
  if (intent.status === "requires_capture") {
    const expiresAt = renewedHoldExpiry(intent);
    if (expiresAt === undefined) {
      // Never cancel captured funds or retire the earlier hold for an
      // incomplete replacement. Captured receipts need team settlement.
      if (intent.amount_received === 0) await sb.paymentIntents.cancel(newId).catch(console.error);
      await ctx.runMutation(internal.bookings.setRenewalResult, {
        bookingId, oldIntentId: oldId, intentId: newId, status: "failed",
      });
      return "failed";
    }
    const pickupAt = intent.metadata?.pickupAt === undefined ? undefined : Number(intent.metadata.pickupAt);
    const replaced: boolean = await ctx.runMutation(internal.bookings.replaceHold, {
      bookingId, oldIntentId: oldId, newIntentId: newId, expiresAt,
      ...(pickupAt === undefined ? {} : { pickupAt }),
    });
    if (replaced) await releasePrevious(ctx, bookingId, [oldId], sb);
    else if ((await ctx.runQuery(internal.bookings.renewalContext, { bookingId }))?.oldIntentId === newId) return "renewed";
    else {
      // Booking ended or another worker won the race: never leave a new hold orphaned.
      await sb.paymentIntents.cancel(newId).catch(console.error);
    }
    return replaced ? "renewed" : "stale";
  }
  const status = intent.status === "requires_action" ? "requires_action" : "failed";
  await ctx.runMutation(internal.bookings.setRenewalResult, {
    bookingId, oldIntentId: oldId, intentId: newId, status,
  });
  return status;
}

export const renewOne = internalAction({
  args: { bookingId: v.id("bookings"), force: v.optional(v.boolean()), pickupAt: v.optional(v.number()) },
  handler: async (ctx, { bookingId, force, pickupAt }) => {
    const sb = stripe();
    const before: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
    if (!before) return;
    await releasePrevious(ctx, bookingId, before.previousIntentIds, sb);
    if (!(await ctx.runMutation(internal.bookings.claimRenewal, { bookingId, force, pickupAt }))) return;
    const b: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
    if (!b?.oldIntentId) return;
    let nextId: string | undefined;
    try {
      const old = await sb.paymentIntents.retrieve(b.oldIntentId);
      const customer = typeof old.customer === "string" ? old.customer : old.customer?.id;
      const method = typeof old.payment_method === "string" ? old.payment_method : old.payment_method?.id;
      if (!customer || !method) throw new Error("Saved card is unavailable");
      let next: Stripe.PaymentIntent;
      try {
        next = await sb.paymentIntents.create({
          amount: Math.round(b.amount * 100), currency: "gbp", customer,
          payment_method: method, allowed_payment_method_types: ["card"],
          capture_method: "manual", confirm: true, off_session: true,
          ...(process.env.STRIPE_EXTENDED_AUTH_ENABLED === "true"
            ? { payment_method_options: { card: { request_extended_authorization: "if_available" as const } } }
            : {}),
          metadata: {
            bookingId,
            purpose: "security_hold_renewal",
            replaces: b.oldIntentId,
            ...(pickupAt === undefined ? {} : { pickupAt: String(pickupAt) }),
          },
          expand: ["latest_charge"],
        }, { idempotencyKey: pickupAt === undefined
          ? `dbc-hold-renew-${bookingId}-${b.oldIntentId}`
          : `dbc-hold-renew-${bookingId}-pickup-${pickupAt}` });
      } catch (e: any) {
        const id = e?.raw?.payment_intent?.id ?? e?.payment_intent?.id;
        if (!id) throw e;
        next = await sb.paymentIntents.retrieve(id, { expand: ["latest_charge"] });
      }
      nextId = next.id;
      await ctx.runMutation(internal.bookings.setRenewalResult, {
        bookingId, oldIntentId: b.oldIntentId, intentId: nextId, status: "processing",
      });
      const status = await reconcile(ctx, bookingId, b.oldIntentId, next.id, sb);
      if (pickupAt !== undefined && status === "renewed") await notify(ctx, bookingId, `rental-hold:renewed:${bookingId}:${next.id}`, b.guestEmail,
        "Your rental card hold was renewed before pickup",
        `<p>Your £${b.amount} security hold has been refreshed before collection. This is a temporary card authorisation, not a payment, and no extra rental charge has been taken. The earlier authorisation is released only after its replacement is confirmed. If your bank asks you to approve the hold, please complete that in your rental account before pickup.</p><p><a href="${process.env.APP_URL ?? "https://dbcinemarentals.com"}/account">Open your rental account</a></p>`).catch(console.error);
      if (status === "requires_action") await notify(ctx, bookingId, `rental-hold:action:${bookingId}:${next.id}`, b.guestEmail,
        "Action needed to keep your rental security hold active",
        `<p>Your bank needs you to approve a replacement security hold of £${b.amount}. The earlier hold will be released after the new one is authorised. Please sign in at <a href="${process.env.APP_URL ?? "https://dbcinemarentals.com"}/account">your rental account</a> to approve it before pickup. This is a hold, not a new payment.</p>`).catch(console.error);
      if (status === "failed") await notify(ctx, bookingId, `rental-hold:failed:${bookingId}:${next.id}`, b.guestEmail,
        "Your rental security hold needs attention",
        `<p>We could not renew your £${b.amount} security hold. Please contact us before the existing hold expires. Your bank may require a new card or direct authentication.</p>`).catch(console.error);
    } catch (e: any) {
      await ctx.runMutation(internal.bookings.setRenewalResult, {
        bookingId, oldIntentId: b.oldIntentId, intentId: nextId,
        status: nextId ? "processing" : "failed",
      });
      if (!nextId) await notify(ctx, bookingId, `rental-hold:failure:${bookingId}:${b.oldIntentId}`, b.guestEmail, "Your rental security hold needs attention",
        `<p>We could not renew your £${b.amount} security hold. Please contact us before the existing hold expires.</p>`).catch(console.error);
      console.error("Security hold renewal failed", bookingId, e);
    }
  },
});

export const renewPickup = internalAction({
  args: { bookingId: v.id("bookings"), pickupAt: v.number() },
  handler: async (ctx, { bookingId, pickupAt }) => {
    const b: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
    const now = Date.now();
    if (!b || !isCheckoutHoldPolicy({ securityHoldPolicyVersion: b.securityHoldPolicyVersion }) ||
      b.pickupAt !== pickupAt || b.pickupRenewedForAt === pickupAt || b.cancellationPending || b.returnPending ||
      !["confirmed", "active"].includes(b.status) || now < pickupAt - PICKUP_HOLD_RENEWAL_LEAD_MS || now >= pickupAt ||
      !b.oldIntentId || b.depositHoldStatus !== "held") return;
    await ctx.runAction(internal.holdRenewal.renewOne, { bookingId, force: true, pickupAt });
  },
});

export const renewDue = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
    const ids: any[] = await ctx.runQuery(internal.bookings.renewalCandidates, {});
    for (const bookingId of ids) await ctx.runAction(internal.holdRenewal.renewOne, { bookingId });
  },
});

async function owned(ctx: any, token: string, bookingId: any) {
  const ownsRental: boolean = await ctx.runQuery(internal.accounts._ownsRental, { token, bookingId });
  const b: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
  if (!ownsRental || !b || !["confirmed", "active"].includes(b.status) || b.cancellationPending || b.returnPending)
    throw new Error("Booking access denied");
  return b;
}

export const resume = action({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    const b = await owned(ctx, token, bookingId);
    if (b.renewalStatus !== "requires_action" || !b.renewalIntentId) return { status: b.renewalStatus ?? "none" };
    const intent = await stripe().paymentIntents.retrieve(b.renewalIntentId);
    if (!b.oldIntentId || !await renewalIntentMatches(ctx, bookingId, b.oldIntentId, intent, stripe())) throw Error("Rental card authorisation does not match. Please contact us.");
    return { status: intent.status, clientSecret: intent.status === "requires_action" ? intent.client_secret : null };
  },
});

/** The webhook identifies a candidate only; current Stripe state and linked
 * authorisation ownership determine the update. No funds are captured here. */
export const reconcileRenewalWebhook = internalAction({
  args: { bookingId: v.id("bookings"), intentId: v.string() },
  handler: async (ctx, a) => {
    const b: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId: a.bookingId });
    if (!b || !["confirmed", "active"].includes(b.status) || b.cancellationPending || b.returnPending ||
      (b.oldIntentId !== a.intentId && b.renewalIntentId !== a.intentId)) return;
    const sb = stripe(), intent = await sb.paymentIntents.retrieve(a.intentId, { expand: ["latest_charge"] });
    const oldId = intent.metadata?.replaces;
    if (!oldId || !await renewalIntentMatches(ctx, a.bookingId, oldId, intent, sb)) return;
    if (b.oldIntentId !== intent.id) {
      if (oldId === b.oldIntentId) await reconcile(ctx, a.bookingId, oldId, intent.id, sb);
      return;
    }
    const expiresAt = renewedHoldExpiry(intent);
    const status = intent.status === "succeeded" || intent.amount_received > 0 ? "captured" :
      expiresAt !== undefined ? "held" :
      intent.status === "requires_action" ? "requires_action" : intent.status === "processing" ? "processing" : "failed";
    await ctx.runMutation(internal.bookings.reconcileRenewedHold, { bookingId: a.bookingId, intentId: intent.id, status,
      ...(status === "held" ? { expiresAt } : {}) });
  },
});

export const sync = action({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }): Promise<{ status: string; releasePending: boolean }> => {
    const b = await owned(ctx, token, bookingId);
    if (!b.renewalIntentId || !b.oldIntentId) return { status: b.renewalStatus ?? "none", releasePending: b.previousIntentIds.length > 0 };
    const sb = stripe();
    const status: string = await reconcile(ctx, bookingId, b.oldIntentId, b.renewalIntentId, sb);
    const current: any = await ctx.runQuery(internal.bookings.renewalContext, { bookingId });
    return { status, releasePending: (current?.previousIntentIds?.length ?? 0) > 0 };
  },
});

/** Initial security authorisation for NEW pickup-policy rentals. Legacy holds use the existing renewal flow. */
function pickupIntentOwned(b:any,intent:Stripe.PaymentIntent) {
  const customer=typeof intent.customer==="string"?intent.customer:intent.customer?.id;
  return intent.metadata?.bookingId===b._id && intent.metadata?.purpose==="pickup_security_hold" && customer===b.securityHoldCustomerId;
}
function pickupIntentMatches(b:any,intent:Stripe.PaymentIntent) {
  const method=typeof intent.payment_method==="string"?intent.payment_method:intent.payment_method?.id;
  // A declined card may be cleared by Stripe. Its same-generation failed or
  // cancelled intent still belongs to this request and can be safely retired.
  const methodMatches=method===b.securityHoldPaymentMethodId || (!method && ["requires_payment_method","canceled"].includes(intent.status) && intent.amount_received===0);
  return pickupIntentOwned(b,intent) && intent.metadata.generation===String(b.securityHoldGeneration) && intent.capture_method==="manual" && intent.currency==="gbp" && intent.amount===Math.round(b.depositHoldAmount*100) && methodMatches && (!b.stripeDepositIntentId || b.stripeDepositIntentId===intent.id);
}
/** Recovery may follow a linked renewal of the pickup hold. Its original
 * authorisation and current saved customer/card must still match. */
async function pickupRecoveryIntentMatches(ctx: any, b: any, intent: Stripe.PaymentIntent, sb: Stripe) {
  if (pickupIntentMatches(b, intent)) return true;
  if (intent.id !== b.stripeDepositIntentId || intent.metadata?.purpose !== "security_hold_renewal" ||
    stripeId(intent.customer) !== b.securityHoldCustomerId ||
    (stripeId(intent.payment_method) !== b.securityHoldPaymentMethodId &&
      !(!intent.payment_method && ["canceled", "requires_payment_method"].includes(intent.status) && intent.amount_received === 0))) return false;
  return !!intent.metadata.replaces && await renewalIntentMatches(ctx, b._id, intent.metadata.replaces, intent, sb);
}
async function reconcilePickup(ctx:any,b:any,intent:Stripe.PaymentIntent,sb:Stripe) {
  // Neither expose another intent's bank challenge nor mutate/cancel another customer's funds.
  if (!await pickupRecoveryIntentMatches(ctx,b,intent,sb)) {
    await ctx.runMutation(internal.pickupSecurity.result,{bookingId:b._id,generation:b.securityHoldGeneration,intentId:b.stripeDepositIntentId,status:"failed",failureCode:"intent_mismatch"});
    return "mismatch";
  }
  const expiresAt=captureBefore(intent);
  const captured=(intent.amount_received??0)>0 || intent.status==="succeeded";
  const valid=!captured && intent.amount_capturable===Math.round(b.depositHoldAmount*100) && intent.status==="requires_capture"&&intent.capture_method==="manual"&&intent.currency==="gbp"&&intent.amount===Math.round(b.depositHoldAmount*100)&&Number.isFinite(expiresAt)&&expiresAt!>Date.now();
  const status=captured?"captured":valid?"held":intent.status==="requires_action"?"requires_action":intent.status==="processing"?"processing":"failed";
  if(intent.status==="requires_capture"&&!valid&&!captured)await sb.paymentIntents.cancel(intent.id,{}, {idempotencyKey:`dbc-pickup-invalid-${intent.id}`});
  const applied=await ctx.runMutation(internal.pickupSecurity.result,{bookingId:b._id,generation:b.securityHoldGeneration,intentId:intent.id,status,providerStatus:intent.status,expiresAt:valid?expiresAt:undefined,failureCode:status==="failed"?(intent.status==="requires_capture"?"authorisation_unverifiable":"authorisation_failed"):undefined});
  if(!applied&&!captured&&["requires_capture","requires_action","requires_payment_method","requires_confirmation"].includes(intent.status)) {
    const current:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId:b._id});
    // A rejected older response for the CURRENT intent must never cancel the
    // hold just confirmed by a webhook. Only genuine orphans are retired.
    if(!pickupHoldEligible(current)||current.securityHoldGeneration!==b.securityHoldGeneration||(current.stripeDepositIntentId&&current.stripeDepositIntentId!==intent.id))await sb.paymentIntents.cancel(intent.id,{}, {idempotencyKey:`dbc-pickup-stale-${intent.id}`});
  }
  return applied?status:"stale";
}
export const authorizePickup = internalAction({args:{bookingId:v.id("bookings"),generation:v.number()},handler:async(ctx,a)=>{
 const b:any=await ctx.runMutation(internal.pickupSecurity.claim,a);if(!b)return;
 const sb=stripe();let intent:Stripe.PaymentIntent;
 try {
  if(b.stripeDepositIntentId)intent=await sb.paymentIntents.retrieve(b.stripeDepositIntentId,{expand:["latest_charge"]});
  else try {intent=await sb.paymentIntents.create({amount:Math.round(b.depositHoldAmount*100),currency:"gbp",customer:b.securityHoldCustomerId,payment_method:b.securityHoldPaymentMethodId,allowed_payment_method_types:["card"],capture_method:"manual",confirm:true,off_session:true,...(process.env.STRIPE_EXTENDED_AUTH_ENABLED==="true"?{payment_method_options:{card:{request_extended_authorization:"if_available" as const}}}:{}),metadata:{bookingId:a.bookingId,purpose:"pickup_security_hold",generation:String(a.generation)},expand:["latest_charge"]},{idempotencyKey:`dbc-pickup-hold-${a.bookingId}-${a.generation}`});}
  catch(e:any){const id=e?.raw?.payment_intent?.id??e?.payment_intent?.id;if(!id)throw e;intent=await sb.paymentIntents.retrieve(id,{expand:["latest_charge"]});}
  const status=await reconcilePickup(ctx,b,intent,sb);
  if(["requires_action","failed"].includes(status))await notify(ctx,a.bookingId,`rental-hold:pickup:${a.bookingId}:${a.generation}`,b.guestEmail??null,"Your rental card hold needs attention",`<p>Your agreed £${b.depositHoldAmount} card authorisation at pickup ${status==="requires_action"?"needs bank authentication":"could not be authorised"}. No security hold has been charged. <a href="${process.env.APP_URL??"https://dbcinemarentals.com"}/account">Open your rental account</a> to authenticate or update your saved card. Equipment cannot be collected until the hold and required checks are complete.</p>`).catch(console.error);
 }catch(e:any){const transient=["StripeConnectionError","StripeAPIError","StripeRateLimitError"].includes(e?.type);const applied=await ctx.runMutation(internal.pickupSecurity.result,{...a,status:"failed",failureCode:transient?"provider_unavailable":"authorisation_failed",retry:transient});if(!applied)return;if(!transient||(b.securityHoldAttempts??0)>=3)await notify(ctx,a.bookingId,`rental-hold:pickup:${a.bookingId}:${a.generation}`,b.guestEmail??null,"Your rental card hold needs attention",`<p>The card authorisation for pickup could not be completed. <a href="${process.env.APP_URL??"https://dbcinemarentals.com"}/account">Open your rental account</a> to update your saved card. Equipment cannot be collected until security is complete.</p>`).catch(console.error);}
}});
export const pickupsDue = internalAction({args:{},handler:async(ctx)=>{
    if (!backgroundJobsEnabled()) return;const rows:any[]=await ctx.runQuery(internal.pickupSecurity.due,{});for(const row of rows){const b:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId:row.bookingId});if(b?.securityHoldPaymentMethodId)await ctx.runAction(internal.holdRenewal.authorizePickup,row);else await ctx.runAction(internal.checkout.preparePickupSecurity,{bookingId:row.bookingId});}}});

async function ownPickup(ctx:any,token:string,bookingId:any){const ownsRental:boolean=await ctx.runQuery(internal.accounts._ownsRental,{token,bookingId}),b:any=await ctx.runQuery(internal.pickupSecurity.context,{bookingId});if(!ownsRental||!b||!pickupHoldEligible(b))throw Error("Booking access denied");return b;}
export const resumePickup = action({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,a)=>{const b=await ownPickup(ctx,a.token,a.bookingId);if(b.depositHoldStatus!=="requires_action"||!b.stripeDepositIntentId)return {status:b.depositHoldStatus,clientSecret:null};const sb=stripe(),intent=await sb.paymentIntents.retrieve(b.stripeDepositIntentId);if(!await pickupRecoveryIntentMatches(ctx,b,intent,sb))throw Error("Rental card authorisation does not match. Please contact us.");return {status:intent.status,clientSecret:intent.status==="requires_action"?intent.client_secret:null};}});
export const syncPickup = action({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,a):Promise<{status:string}>=>{const b=await ownPickup(ctx,a.token,a.bookingId);if(!b.stripeDepositIntentId)return {status:b.depositHoldStatus??"none"};const sb=stripe(),intent=await sb.paymentIntents.retrieve(b.stripeDepositIntentId,{expand:["latest_charge"]});return {status:await reconcilePickup(ctx,b,intent,sb)};}});
function assertRecoveryRetirable(intent: Stripe.PaymentIntent) {
  if (intent.amount_received !== 0 || !["canceled", "requires_action", "requires_payment_method", "requires_confirmation"].includes(intent.status))
    throw Error("Rental card authorisation is held, charged or still processing. Refresh your rental before updating the card.");
}
export const updatePickupCard = action({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, a): Promise<{ url: string }> => {
    const b = await ownPickup(ctx, a.token, a.bookingId);
    if (!["failed", "requires_action"].includes(b.depositHoldStatus ?? "")) throw Error("This rental does not need a replacement card.");
    if (!b.stripeDepositIntentId && (b.securityHoldAttempts ?? 0) > 0 && ["provider_unavailable", "provider_outcome_unknown"].includes(b.securityHoldFailureCode ?? ""))
      throw Error("The previous authorisation outcome is still unknown. Please contact us before replacing the card.");
    if (!b.securityHoldCustomerId) throw Error("Your saved rental card account is temporarily unavailable. Please contact us.");
    const sb = stripe(), generation = b.securityHoldGeneration, releasedIntentId = b.stripeDepositIntentId,
      renewalIntentId = b.depositHoldRenewalIntentId;
    const retiring: Stripe.PaymentIntent[] = [];
    if (releasedIntentId) {
      const old = await sb.paymentIntents.retrieve(releasedIntentId);
      if (!await pickupRecoveryIntentMatches(ctx, b, old, sb)) throw Error("Rental card authorisation does not match. Please contact us.");
      assertRecoveryRetirable(old);
      retiring.push(old);
    }
    if (renewalIntentId && renewalIntentId !== releasedIntentId) {
      const pending = await sb.paymentIntents.retrieve(renewalIntentId);
      if (!releasedIntentId || stripeId(pending.customer) !== b.securityHoldCustomerId ||
        (stripeId(pending.payment_method) !== b.securityHoldPaymentMethodId &&
          !(!pending.payment_method && ["canceled", "requires_payment_method"].includes(pending.status) && pending.amount_received === 0)) ||
        !await renewalIntentMatches(ctx, b._id, releasedIntentId, pending, sb))
        throw Error("Rental card authorisation does not match. Please contact us.");
      assertRecoveryRetirable(pending);
      retiring.unshift(pending);
    }
    const configurationId = process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID;
    if (!configurationId) throw Error("Rental card setup is temporarily unavailable. Please contact us.");
    const configuration = await sb.paymentMethodConfigurations.retrieve(configurationId);
    const excludedMethods = rentalCardMethodExclusions(configuration);
    const origin = new URL(process.env.APP_URL!).origin;
    for (const intent of retiring) {
      const released = intent.status === "canceled" ? intent : await sb.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `dbc-pickup-recovery-cancel-${intent.id}` });
      if (released.status !== "canceled" || released.amount_received !== 0) throw Error("Previous card authorisation has not been released. Try again later.");
    }
    const session = await sb.checkout.sessions.create({ mode: "setup", currency: "gbp", customer: b.securityHoldCustomerId,
      payment_method_configuration: configurationId, ...(excludedMethods.length ? { excluded_payment_method_types: excludedMethods } : {}),
      setup_intent_data: { metadata: { bookingId: a.bookingId, purpose: "pickup_card_recovery" } },
      metadata: { pickupCardBookingId: a.bookingId }, success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/account` });
    if (!isCardOnlyRentalSession(session)) {
      if (checkoutSessionState(session) === "open_unpaid") await sb.checkout.sessions.expire(session.id);
      throw Error("Stripe did not confirm a card-only setup. Please try again.");
    }
    if (!session.url) throw Error("Card setup could not start.");
    await ctx.runMutation(internal.pickupSecurity.bindRecovery, { bookingId: a.bookingId, sessionId: session.id, generation, releasedIntentId, renewalIntentId });
    return { url: session.url };
  },
});
export const reconcilePickupWebhook = internalAction({
  args: { bookingId: v.id("bookings"), intentId: v.string() },
  handler: async (ctx, a) => {
    const b: any = await ctx.runQuery(internal.pickupSecurity.context, { bookingId: a.bookingId });
    const sb = stripe(), intent = await sb.paymentIntents.retrieve(a.intentId, { expand: ["latest_charge"] });
    if (!b || !pickupIntentOwned(b, intent)) return;
    if (Number(intent.metadata.generation) !== b.securityHoldGeneration) {
      if (["requires_capture", "requires_action", "requires_payment_method", "requires_confirmation"].includes(intent.status))
        await sb.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `dbc-pickup-stale-${intent.id}` });
      return;
    }
    // Renewal retires the original pickup intent without changing the pickup
    // generation. Its later cancellation must never fail the current hold.
    if (b.stripeDepositIntentId && b.stripeDepositIntentId !== intent.id) {
      if (intent.capture_method === "manual" && intent.amount_received === 0 &&
        ["requires_capture", "requires_action", "requires_payment_method", "requires_confirmation"].includes(intent.status))
        await sb.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `dbc-pickup-stale-${intent.id}` });
      return;
    }
    await reconcilePickup(ctx, b, intent, sb);
  },
});

"use node";
import Stripe from "stripe";
import { createHash } from "node:crypto";
import { extensionCardDuePence, extensionFundingSnapshot } from "../shared/extensionFunding";
import { extensionDecisionSnapshot } from "../shared/extensionDecisionSnapshot";
import { extensionPaymentNeedsReview } from "../shared/extensionPaymentReview";
import { action, internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { sendSharedStockRequest, type StockRequest } from "./lib/sharedStockTransport";

function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw Error("Stripe is not configured.");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}
function paymentGate() {
  if (process.env.RENTAL_CHECKOUT_ENABLED !== "true" && !/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "")) throw Error("Rental payments are not live yet. The request can remain pending for the team.");
}

function stripeCheckoutUrl(value: unknown, sessionId: string) {
  const url = approvedStripeCheckoutUrl(value, sessionId);
  if (!url) throw Error("This payment link is unavailable. Ask the team for help.");
  return url;
}

async function sendExtensionStock(request: StockRequest) {
  const result = await sendSharedStockRequest(request, {
    enabled: process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL === "true",
    managerUrl: process.env.RMV2_WEBHOOK_URL, secret: process.env.SHARED_STOCK_WEBSITE_SECRET,
  });
  if (result.status !== "confirmed") {
    if (result.status === "capacity_conflict") throw Error("The extension stock is no longer available. The original return stays in place.");
    throw Error("Rental Manager is still checking the extension stock. The original return stays in place.");
  }
  return result.result;
}

async function bindExtensionStock(ctx: any, request: any, sessionId: string) {
  if (!request.managerExtensionStock) return;
  const { fingerprint, requestJson } = request.managerExtensionStock;
  if (!fingerprint) throw Error("Rental Manager has not confirmed the extension stock.");
  const result = await sendExtensionStock({
    operation: "bindExtensionPayment", args: { requestId: JSON.parse(requestJson).args.requestId, fingerprint, sessionId },
  });
  await ctx.runMutation(internal.rentalExtensions.recordManagerExtensionReservation, { requestId: request._id, result, sessionId });
}

async function applyExtension(ctx: any, args: { requestId: any; amountPence: number; sessionId?: string; paymentIntentId?: string; approvedZero?: boolean }) {
  const result = await ctx.runMutation(internal.rentalExtensions.applyPaid, args);
  if (!result?.needsManager) return result;
  const url = new URL(process.env.RMV2_WEBHOOK_URL ?? "");
  const secret = process.env.RMV2_WEBHOOK_SECRET;
  if (url.protocol !== "https:" || !/^[a-z0-9-]+\.convex\.site$/.test(url.hostname) || url.port || url.username || url.password ||
      url.pathname !== "/dbcinema/booking-sync" || url.search || url.hash || !secret)
    throw Error("Rental Manager extension settlement is unavailable.");
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/json", "x-dbcinema-sync-token": secret }, body: result.managerBody,
  });
  if (!response.ok) throw Error("Rental Manager extension settlement is pending.");
  const raw = await response.text();
  if (raw.length > 16384) throw Error("Invalid Rental Manager extension acknowledgement.");
  return ctx.runMutation(internal.rentalExtensions.applyPaid, { ...args, managerReceipt: JSON.parse(raw) });
}

async function releaseExtensionStock(request: any, evidence: Extract<StockRequest, { operation: "releaseExtension" }>["args"]["evidence"]) {
  if (!request?.managerExtensionStock) return {};
  const { fingerprint, requestJson } = request.managerExtensionStock;
  if (!fingerprint) throw Error("The Rental Manager stock reservation needs reconciliation before closing.");
  const managerRelease = await sendExtensionStock({ operation: "releaseExtension",
    args: { requestId: JSON.parse(requestJson).args.requestId, fingerprint, evidence } });
  return { managerRelease };
}

async function assertExpiredUnpaidIntent(session: Stripe.Checkout.Session, requestId: string, due: number) {
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!intentId) return;
  const intent = await stripe().paymentIntents.retrieve(intentId);
  if (intent.id !== intentId || intent.status !== "canceled" || intent.amount_received !== 0 ||
      intent.currency !== "gbp" || intent.amount !== due || intent.metadata?.changeRequestId !== requestId)
    throw Error("The extension payment outcome is still unresolved.");
}

async function expiredExtensionStock(request: any, session: Stripe.Checkout.Session) {
  const due = request ? extensionCardDuePence(request) : null;
  if (!request || due === null || session.id !== request.stripePaymentLinkId || session.status !== "expired" || session.payment_status !== "unpaid" ||
      !matchesExtensionCheckout(session, request, String(request._id), due))
    throw Error("Stripe has not confirmed the extension link is expired and unpaid.");
  await assertExpiredUnpaidIntent(session, String(request._id), due);
  return {
    expiredSession: { id: session.id, amountPence: due },
    ...await releaseExtensionStock(request, { kind: "expired_unpaid", sessionId: session.id, sessionStatus: "expired", paymentStatus: "unpaid" }),
  };
}

function refundedExtensionStock(request: any, refund: Stripe.Refund, paymentIntentId: string) {
  if (request.managerExtensionStock && (refund.status !== "succeeded" || !request.stripePaymentLinkId ||
      !matchesRefund(refund, { ...request, paymentIntentId }))) throw Error("Stripe has not confirmed the exact extension refund.");
  return releaseExtensionStock(request, { kind: "refunded", sessionId: request.stripePaymentLinkId,
    paymentIntentId, refundId: refund.id, refundStatus: "succeeded", amountPence: refund.amount, currency: "GBP" });
}

function matchesExtensionCheckout(session: Stripe.Checkout.Session, request: any, requestId: string, cardDuePence: number) {
  const legacyCardOnly = request.cardDuePence === undefined && request.creditAppliedPence === undefined && request.creditReservationId === undefined && request.useAccountCredit !== true;
  const metadata = session.metadata;
  const fundingMatches = metadata?.cardDuePence === String(cardDuePence) && metadata?.creditAppliedPence === String(request.creditAppliedPence ?? 0) ||
    legacyCardOnly && metadata?.cardDuePence === undefined && metadata?.creditAppliedPence === undefined;
  return session.mode === "payment" && session.currency === "gbp" && session.amount_total === cardDuePence && metadata?.changeRequestId === String(requestId) && fundingMatches;
}

function extensionIntentMatchesCheckoutFunding(intent: Stripe.PaymentIntent, session: Stripe.Checkout.Session) {
  const metadata = session.metadata;
  return intent.metadata.cardDuePence === metadata?.cardDuePence &&
    intent.metadata.creditAppliedPence === metadata?.creditAppliedPence;
}

function matchesRefund(refund: Stripe.Refund, request: any) {
  const intentId = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  const expectedPence = request.refundExpectedPence ?? request.cardDuePence ?? Math.round((request.priceDelta ?? -1) * 100);
  return intentId === request.paymentIntentId && refund.currency === "gbp" && Number.isSafeInteger(expectedPence) && expectedPence > 0 && refund.amount === expectedPence;
}

function refundEvidence(refund: Stripe.Refund, paymentIntentId: string) {
  return {refundId:refund.id,paymentIntentId,amountPence:refund.amount,currency:"gbp" as const,status:"succeeded" as const};
}

async function refundUnapplied(ctx: any, request: any, session: Stripe.Checkout.Session, intent: Stripe.PaymentIntent) {
  const id = request._id;
  const attempt = await ctx.runMutation(internal.rentalExtensions.beginRefundCreation, { requestId:id, sessionId:session.id, paymentIntentId:intent.id, amountPence:intent.amount_received });
  if (!attempt.allowed || Date.now() >= attempt.startedAt + 23 * 3600000) {
    await ctx.runMutation(internal.rentalExtensions.refundCreationAttention, { requestId:id, sessionId:session.id });
    throw Error("Automatic extension refund attempts have stopped. Review the original payment in Stripe.");
  }
  let refund: Stripe.Refund | undefined;
  try {
    refund = await stripe().refunds.create({ payment_intent: intent.id, ...(attempt.exactAmount ? { amount:intent.amount_received } : {}), metadata: { extensionRequestId: id } }, { idempotencyKey: `dbc-closed-extension-${id}` });
    if (!matchesRefund(refund, { paymentIntentId:intent.id, refundExpectedPence:intent.amount_received })) throw Error("Stripe returned an unexpected extension refund.");
    await ctx.runMutation(internal.rentalExtensions.close, { requestId:id, refundId:refund.id, paymentIntentId:intent.id, refundPending:true });
    if (refund.status === "succeeded") await ctx.runMutation(internal.rentalExtensions.close, { requestId:id, refundId:refund.id, paymentIntentId:intent.id, expectedRefundId:refund.id, refundEvidence:refundEvidence(refund,intent.id), ...await refundedExtensionStock(request, refund, intent.id) });
    else if (["failed", "canceled", "requires_action"].includes(refund.status ?? "")) await ctx.runMutation(internal.rentalExtensions.refundAttention, { requestId:id, refundId:refund.id, paymentIntentId:intent.id });
  } catch (error) {
    try { await ctx.runMutation(internal.rentalExtensions.refundCreationAttention, { requestId:id, sessionId:session.id }); }
    catch { console.error("Could not record an extension refund creation alert."); }
    if (refund) {
      try { await ctx.runMutation(internal.rentalExtensions.refundAttention, { requestId:id, refundId:refund.id, paymentIntentId:intent.id }); }
      catch { console.error("Could not record an extension refund reconciliation alert."); }
    }
    throw error;
  }
}

async function retireInvalidatedSession(ctx: any, requestId: any, session: Stripe.Checkout.Session) {
  const originalSessionId = session.id;
  if (session.payment_status === "paid") { await fulfill(ctx, session); return; }
  if (session.status === "open") session = await stripe().checkout.sessions.expire(session.id);
  if (session.id !== originalSessionId) throw Error("The extension payment needs review.");
  if (session.payment_status === "paid") { await fulfill(ctx, session); return; }
  if (session.status !== "expired" || session.payment_status !== "unpaid") throw Error("The extension payment is still processing or needs review.");
  const latest = (await ctx.runQuery(internal.rentalExtensions.context, { requestId }))?.request;
  await ctx.runMutation(internal.rentalExtensions.close, { requestId, ...await expiredExtensionStock(latest, session) });
}

async function ensureSession(ctx: any, requestId: any, reason: string, approvedReturnTime?: string, expectedDecisionSnapshot?: string) {
  const initial: any = await ctx.runQuery(internal.rentalExtensions.context, { requestId });
  if (!initial?.request || initial.request.type !== "extend") throw Error("Extension request unavailable.");
  const decisionSnapshot = extensionDecisionSnapshot(initial.request);
  if (expectedDecisionSnapshot !== undefined && expectedDecisionSnapshot !== decisionSnapshot) throw Error("The extension request changed. Review it again.");
  if (initial.request.status === "applied") return { applied: true };
  const requestedAmount = initial.request.priceDelta;
  if (!Number.isFinite(requestedAmount) || requestedAmount < 0) throw Error("The extension quote is invalid.");
  const initialCardDuePence = extensionCardDuePence(initial.request);
  if (initialCardDuePence === null) throw Error("The extension payment allocation is invalid.");
  if (initialCardDuePence > 0) paymentGate();

  let r: any = await ctx.runMutation(internal.rentalExtensions.prepare, { requestId, reason, expectedDecisionSnapshot: decisionSnapshot, ...(approvedReturnTime ? { approvedReturnTime } : {}) });
  if (r.status === "expired") throw Error("This account-credit extension request expired. Ask the team for a fresh quote.");
  if (r.status === "applied") return { applied: true };
  if (!["approved", "awaiting_payment"].includes(r.status)) throw Error("This extension request is no longer awaiting approval.");
  const cardDuePence=extensionCardDuePence(r);
  if(cardDuePence===null)throw Error("The extension payment allocation is invalid.");
  if (r.managerExtensionStock && !r.managerExtensionStock.fingerprint) {
    const result = await sendExtensionStock(JSON.parse(r.managerExtensionStock.requestJson));
    await ctx.runMutation(internal.rentalExtensions.recordManagerExtensionReservation, { requestId, result });
    r = (await ctx.runQuery(internal.rentalExtensions.context, { requestId }))?.request;
    if (!r?.managerExtensionStock?.fingerprint) throw Error("The extension reservation could not be recorded.");
  }
  if (cardDuePence === 0) {
    if (r.stripePaymentLinkId || r.paymentLinkUrl) throw Error("This zero-balance extension has an older payment session and needs reconciliation.");
    const settled = await applyExtension(ctx, { requestId, amountPence: 0, approvedZero: true });
    if (!settled?.ok) {
      if (settled?.closed) await ctx.runMutation(internal.rentalExtensions.close, { requestId, ...await releaseExtensionStock(r, { kind: "zero_card_aborted" }) });
      throw Error("The approved zero-balance extension could not be applied. Refresh availability and review the request again.");
    }
    return { applied: true, zeroAmount: true,accountCredit:r.creditAppliedPence??0 };
  }
  if (!Number.isFinite(r.priceDelta) || r.priceDelta < 0) throw Error("The extension quote is invalid.");
  paymentGate();
  if (r.stripePaymentLinkId) {
    const existing = await stripe().checkout.sessions.retrieve(r.stripePaymentLinkId);
    if (existing.id !== r.stripePaymentLinkId || !matchesExtensionCheckout(existing, r, String(requestId), cardDuePence)) throw Error("The extension payment session does not match its approval.");
    if (r.ownershipInvalidatedAt) { await retireInvalidatedSession(ctx, requestId, existing); throw Error("The rental ownership changed. Ask the current renter for a new request."); }
    const current = await ctx.runQuery(internal.rentalExtensions.context, { requestId });
    if (!current || current.request.stripePaymentLinkId !== existing.id ||
        extensionDecisionSnapshot(current.request) !== extensionDecisionSnapshot(r))
      throw Error("The extension request changed. Refresh the rental before continuing.");
    if (current.paymentQuoteStale) {
      await retireInvalidatedSession(ctx, requestId, existing);
      throw Error("The rental changed. Ask the team for a new quote.");
    }
    if (typeof current.request.expiresAt === "number" && current.request.expiresAt <= Date.now()) {
      await retireInvalidatedSession(ctx, requestId, existing);
      return { expired: true };
    }
    if (existing.status === "open") stripeCheckoutUrl(existing.url, existing.id);
    return existing;
  }
  if (r.ownershipInvalidatedAt) {
    const claim = await ctx.runMutation(internal.rentalExtensions.beginInvalidatedDiscovery, { requestId });
    if (!claim) throw Error("The extension session check is already running or needs review.");
    let finished = false;
    try {
      let cursor:string | undefined = claim.cursor ?? undefined;
      let candidate:string | undefined = claim.candidate ?? undefined;
      let complete = false;
      for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
        const page = await stripe().checkout.sessions.list({ limit:100, ...(cursor ? { starting_after:cursor } : {}) });
        if (page.has_more && !page.data.length) throw Error("Stripe returned an invalid session page.");
        for (const found of page.data) {
          if (found.metadata?.changeRequestId !== String(requestId)) continue;
          if (!matchesExtensionCheckout(found, r, String(requestId), cardDuePence) || candidate && candidate !== found.id) {
            await ctx.runMutation(internal.rentalExtensions.finishInvalidatedDiscovery, { requestId, claim:claim.claim, outcome:"unsafe" });
            finished = true;
            throw Error("The invalidated extension sessions need review.");
          }
          candidate = found.id;
        }
        if (!page.has_more) { complete = true; break; }
        const next = page.data.at(-1)?.id;
        if (!next || next === cursor) throw Error("Stripe returned an invalid session cursor.");
        cursor = next;
      }
      if (!complete) {
        await ctx.runMutation(internal.rentalExtensions.finishInvalidatedDiscovery, { requestId, claim:claim.claim, outcome:"partial", cursor, ...(candidate ? { candidate } : {}) });
        finished = true;
        throw Error("The extension session check will continue on the next page.");
      }
      if (!candidate) {
        await ctx.runMutation(internal.rentalExtensions.finishInvalidatedDiscovery, { requestId, claim:claim.claim, outcome:"missing" });
        finished = true;
        throw Error("The invalidated extension session is not yet visible. Recovery will retry.");
      }
      const found = await stripe().checkout.sessions.retrieve(candidate);
      if (found.id !== candidate || !matchesExtensionCheckout(found, r, String(requestId), cardDuePence)) throw Error("The invalidated extension session needs review.");
      const accepted = await ctx.runMutation(internal.rentalExtensions.finishInvalidatedDiscovery, { requestId, claim:claim.claim, outcome:"unsafe", candidate });
      finished = true;
      if (!accepted) throw Error("The extension session check changed. Refresh the rental.");
      throw Error("The extension session needs a Stripe review before cleanup.");
    } catch (error) {
      if (!finished) await ctx.runMutation(internal.rentalExtensions.finishInvalidatedDiscovery, { requestId, claim:claim.claim, outcome:"error" });
      throw error;
    }
    throw Error("The rental ownership changed. Ask the current renter for a new request.");
  }
  // Recover a lost create response before an old idempotency key or expiry can be reused.
  if (Date.now() >= r.approvedAt + 23 * 3600000) {
    const matches: Stripe.Checkout.Session[] = [];
    for await (const found of stripe().checkout.sessions.list({ created: { gte: Math.floor(r.approvedAt / 1000) - 5 }, limit: 100 })) {
      if (found.metadata?.changeRequestId === requestId) {
        if (!matchesExtensionCheckout(found, r, String(requestId), cardDuePence)) throw Error("The extension payment session does not match its approval. Review it before continuing.");
        matches.push(found);
        if (matches.length > 1) throw Error("Multiple extension payment sessions need review before continuing.");
      }
    }
    if (matches.length === 1) {
      const found = matches[0];
      if (found.status === "complete" && found.payment_status === "paid") {
        const result = await fulfill(ctx, found);
        return result.closed ? { expired: true } : { applied: true };
      }
      if (found.status !== "open") throw Error("The extension payment needs reconciliation before continuing.");
      await bindExtensionStock(ctx, r, found.id);
      const binding = await ctx.runMutation(internal.rentalExtensions.bindPayment, { requestId, sessionId: found.id, url: stripeCheckoutUrl(found.url, found.id) });
      if (binding?.ownershipInvalidated) { await retireInvalidatedSession(ctx, requestId, found); throw Error("The rental ownership changed. Ask the current renter for a new request."); }
      return found;
    }
    if (r.sessionCreateTrackingVersion !== 1 || r.sessionCreateAttemptAt !== undefined) {
      await ctx.runMutation(internal.rentalExtensions.markSessionDiscoveryUncertain, { requestId, decisionSnapshot:extensionDecisionSnapshot(r) });
      throw Error("The extension payment session is not yet visible. The team will check it before closing this request.");
    }
    await ctx.runMutation(internal.rentalExtensions.close, { requestId, noSessionSearch: { approvedAt:r.approvedAt, decisionSnapshot:extensionDecisionSnapshot(r) } });
    return { expired: true };
  }
  const state: any = await ctx.runQuery(internal.rentalExtensions.context, { requestId });
  const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
  const suffix = Array.from(createHash("sha256").update(requestId).digest().subarray(0, 8), n => String.fromCharCode(97 + n % 26)).join("");
  await ctx.runMutation(internal.rentalExtensions.beginSessionCreate, { requestId, decisionSnapshot:extensionDecisionSnapshot(r) });
  const session = await stripe().checkout.sessions.create({
    integration_identifier: `db-rental-extension-${suffix}`,
    mode: "payment", adaptive_pricing: { enabled: false },
    customer_email: state.booking.guestEmail,
    expires_at: Math.floor(r.expiresAt / 1000),
    custom_text: { submit: { message: `Pay for the owner-approved extra rental days under our [rental terms](${origin}/legal/rental-terms). New return time: ${r.approvedReturnTime} London time. Existing security remains unchanged.` } },
    line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: cardDuePence, product_data: { name: r.adminLateTerms ? "DB Cinema · late rental and extension" : `DB Cinema · ${r.extraDays} extra rental day${r.extraDays === 1 ? "" : "s"}`, description: `${r.quoteItems.map((i: any) => `${i.qty}× ${i.title}: return ${new Date(i.end).toISOString().slice(0, 10)} at ${r.approvedReturnTime} London time · £${i.lineTotal.toFixed(2)}`).join("; ")}.${r.adminLateTerms ? ` Late rental £${(r.adminLateTerms.latePence / 100).toFixed(2)}${r.adminLateTerms.customFee ? `; ${r.adminLateTerms.customFee.description} £${(r.adminLateTerms.customFee.amountPence / 100).toFixed(2)}` : ""}.` : ""} Account credit £${((r.creditAppliedPence??0)/100).toFixed(2)}; card balance £${(cardDuePence/100).toFixed(2)}.`.slice(0, 500) } } }],
    success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/account?rental=${r.bookingId}#chat`,
    metadata: { changeRequestId: requestId,cardDuePence:String(cardDuePence),creditAppliedPence:String(r.creditAppliedPence??0) },
    payment_intent_data: { metadata: { changeRequestId: requestId,cardDuePence:String(cardDuePence),creditAppliedPence:String(r.creditAppliedPence??0) } },
  }, { idempotencyKey: `dbc-approved-extension-${requestId}` });
  if (session.status !== "open" || session.payment_status !== "unpaid" || !matchesExtensionCheckout(session, r, String(requestId), cardDuePence))
    throw Error("The extension payment session does not match its approval. The payment link was not sent; the team must check it.");
  const checkoutUrl = stripeCheckoutUrl(session.url, session.id);
  await bindExtensionStock(ctx, r, session.id);
  const binding = await ctx.runMutation(internal.rentalExtensions.bindPayment, { requestId, sessionId: session.id, url: checkoutUrl });
  if (binding?.ownershipInvalidated) { await retireInvalidatedSession(ctx, requestId, session); throw Error("The rental or extension changed before the payment link was ready. Ask for a new quote."); }
  return session;
}

export const approve = action({
  args: { token: v.string(), requestId: v.id("booking_change_requests"), reason: v.string(), approvedReturnTime: v.optional(v.string()), expectedDecisionSnapshot: v.string() },
  handler: async (ctx, { token, requestId, reason, approvedReturnTime, expectedDecisionSnapshot }): Promise<{ ok: boolean }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "rentalExtensionPayments.approve" });
    if (!expectedDecisionSnapshot) throw Error("Review the current extension request in the admin panel first.");
    assertApprovalSession(await ensureSession(ctx, requestId, reason, approvedReturnTime, expectedDecisionSnapshot));
    return { ok: true };
  },
});

export const retryInvalidatedDiscovery = action({
  args: { token:v.string(), requestId:v.id("booking_change_requests") },
  handler: async (ctx, { token, requestId }) => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn:"rentalExtensionPayments.retryInvalidatedDiscovery" });
    await ctx.runMutation(internal.rentalExtensions.resetInvalidatedDiscovery, { requestId });
    await ctx.scheduler.runAfter(0, internal.rentalExtensionPayments.reconcile, { status:"approved" });
    return { ok:true };
  },
});

function assertApprovalSession(session: any) {
  if (session?.applied || session?.status === "open") return;
  if (session?.expired || session?.status === "expired") throw Error("The extension payment link expired. Refresh the rental and reconcile the expired approval before requesting another extension.");
  throw Error("The extension payment is processing or needs reconciliation. Refresh the rental before taking further action.");
}

export const sendLateOffer = action({
  args: { token:v.string(), bookingId:v.id("bookings"), requestKey:v.string(), lineItemIndexes:v.optional(v.array(v.number())), lateDays:v.number(), targetEnd:v.number(), requestedReturnTime:v.string(), manualRates:v.optional(v.array(v.object({lineIndex:v.number(),dailyPence:v.number(),confirmed:v.literal(true)}))), customFee:v.optional(v.object({description:v.string(),amountPence:v.number()})), expectedFingerprint:v.string() },
  handler: async (ctx, { token, ...args }): Promise<{ requestId:string }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn:"rentalExtensionPayments.sendLateOffer" });
    if (process.env.RENTAL_LATE_EXTENSION_ENABLED !== "true") throw Error("Late-extension payments are not enabled yet.");
    if (!process.env.STRIPE_SECRET_KEY) throw Error("Stripe is not configured.");
    paymentGate();
    return await ctx.runMutation(internal.rentalExtensions.createAdminLateOffer, { ...args, approvalReason:"Late rental and extension offered by the team" });
  },
});

export const acceptLateAndPay = action({
  args: { token:v.string(), requestId:v.id("booking_change_requests"), expectedFingerprint:v.string() },
  handler: async (ctx, args): Promise<{ url:string } | { paymentReviewRequired:true }> => {
    if (process.env.RENTAL_LATE_EXTENSION_ENABLED !== "true") throw Error("Late-extension payments are not enabled yet.");
    paymentGate();
    const acceptance = await ctx.runMutation(api.rentalExtensions.acceptAdminLateOffer, { ...args, accepted:true });
    if (acceptance.paymentReviewRequired) return { paymentReviewRequired:true };
    const state:any = await ctx.runQuery(internal.rentalExtensions.context, { requestId:args.requestId });
    if (!state?.request?.adminLateTerms) throw Error("This offer is unavailable.");
    if (extensionPaymentNeedsReview(state.request)) return { paymentReviewRequired:true };
    const session:any = await ensureSession(ctx, args.requestId, state.request.approvalReason);
    if (session.status !== "open" || !session.url) throw Error("This payment link is no longer available. Ask the team for help.");
    return { url:stripeCheckoutUrl(session.url, session.id) };
  },
});

export const withdraw = action({
  args: { token: v.string(), requestId: v.id("booking_change_requests") },
  handler: async (ctx, { token, requestId }): Promise<{ ok: boolean }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "rentalExtensionPayments.withdraw" });
    const state: any = await ctx.runQuery(internal.rentalExtensions.context, { requestId });
    if (state?.request?.status === "withdrawn") return { ok: true };
    if (!state || !["approved", "awaiting_payment"].includes(state.request.status)) throw Error("Only an unpaid approval can be withdrawn. Use the rental refund control for a completed extension.");
    const r = state.request;
    const due=extensionCardDuePence(r);
    if(due===null)throw Error("The extension payment allocation needs review before withdrawal.");
    if (due === 0) {
      await ctx.runMutation(internal.rentalExtensions.close, { requestId, withdrawn: true, zeroBalanceWithdrawal: true, ...await releaseExtensionStock(r, { kind: "zero_card_aborted" }) });
      return { ok: true };
    }
    // Recover a lost create response before closing, so a payable link cannot survive withdrawal.
    let session: any = await ensureSession(ctx, requestId, r.approvalReason);
    if (session.expired) return { ok: true };
    if (session.status === "open") session = await stripe().checkout.sessions.expire(session.id);
    if (session.payment_status === "paid") { await fulfill(ctx, session); throw Error("This extension was paid. Refresh the rental and use its refund control."); }
    if (session.status !== "expired" || session.payment_status !== "unpaid" || session.id !== r.stripePaymentLinkId || !matchesExtensionCheckout(session, r, String(requestId), due)) throw Error("The extension payment is processing or needs review. Wait for Stripe's result before withdrawing.");
    await ctx.runMutation(internal.rentalExtensions.close, { requestId, withdrawn: true, ...await expiredExtensionStock(r, session) });
    return { ok: true };
  },
});

/** Telegram is authenticated by the existing webhook; both owner surfaces share one flow. */
export const approveFromOwnerWebhook = internalAction({
  args: { requestId: v.id("booking_change_requests"), expectedDecisionSnapshot: v.string() },
  handler: async (ctx, { requestId, expectedDecisionSnapshot }) => {
    if (!expectedDecisionSnapshot) throw Error("Review the current extension request in the admin panel first.");
    assertApprovalSession(await ensureSession(ctx, requestId, "Approved from the reviewed Telegram request", undefined, expectedDecisionSnapshot));
    return { ok: true };
  },
});

async function fulfill(ctx: any, session: Stripe.Checkout.Session) {
  const id = session.metadata?.changeRequestId;
  if (!id) throw Error("Extension payment metadata missing.");
  const state: any = await ctx.runQuery(internal.rentalExtensions.context, { requestId: id });
  if (!state) throw Error("Extension request missing.");
  const r = state.request;
  // Unpaid sessions never mutate rental dates or claim a payment.
  if (session.status !== "complete" || session.payment_status !== "paid") return { bookingId: r.bookingId, paid: false, closed: false };
  const cardDuePence=r.cardDuePence??Math.round((r.priceDelta??-1)*100);
  const legacyCardOnly = r.cardDuePence === undefined && r.creditAppliedPence === undefined && r.creditReservationId === undefined && r.useAccountCredit !== true;
  const metadataMatches = (metadata: Stripe.Metadata | null | undefined) =>
    (metadata?.cardDuePence === String(cardDuePence) && metadata?.creditAppliedPence === String(r.creditAppliedPence ?? 0)) ||
    (legacyCardOnly && metadata?.cardDuePence === undefined && metadata?.creditAppliedPence === undefined);
  const recoverUnbound = !r.stripePaymentLinkId && r.status === "approved" && matchesExtensionCheckout(session, r, String(id), cardDuePence);
  if (session.currency !== "gbp") throw Error("Extension session does not match its approved quote.");
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!intentId) throw Error("Extension payment is missing.");
  const intent = await stripe().paymentIntents.retrieve(intentId);
  if (intent.id !== intentId || intent.status !== "succeeded" || intent.currency !== "gbp" || !Number.isSafeInteger(session.amount_total) || (session.amount_total ?? 0) <= 0 || intent.amount_received !== session.amount_total || intent.metadata.changeRequestId !== id) throw Error("Extension payment has not been confirmed by Stripe.");
  if (!recoverUnbound && session.id !== r.stripePaymentLinkId) {
    if (matchesExtensionCheckout(session, r, String(id), cardDuePence) && metadataMatches(intent.metadata) && extensionIntentMatchesCheckoutFunding(intent, session)) {
      await ctx.runMutation(internal.rentalExtensions.duplicatePaymentAttention, { requestId:id, sessionId:session.id });
    }
    throw Error("Extension session does not match its approved quote.");
  }
  if (r.status === "refund_pending") return { bookingId:r.bookingId, paid:true, closed:true };
  if (r.status === "awaiting_payment" && extensionCardDuePence(r) === null) {
    await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id });
    await refundUnapplied(ctx, r, session, intent);
    return { bookingId:r.bookingId, paid:true, closed:true };
  }
  if (session.amount_total !== cardDuePence || !metadataMatches(session.metadata)) {
    await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id });
    throw Error("Extension session does not match its approved quote.");
  }
  if (!metadataMatches(intent.metadata) || !extensionIntentMatchesCheckoutFunding(intent, session)) {
    await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id });
    throw Error("Extension payment has not been confirmed by Stripe.");
  }
  if (recoverUnbound) {
    await bindExtensionStock(ctx, r, session.id);
    await ctx.runMutation(internal.rentalExtensions.bindRecoveredPaidSession, { requestId:id, sessionId:session.id });
  }
  let result: any;
  try {
    result = await applyExtension(ctx, { requestId: id, sessionId: session.id, paymentIntentId: intent.id, amountPence: intent.amount_received });
  } catch (error) {
    await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id });
    throw error;
  }
  if (result.inventoryConflict) {
    await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id, inventoryConflict:true });
    if (r.refundCreateTrackingVersion === 1 && !r.refundCreateAttemptAt) {
      await refundUnapplied(ctx, r, session, intent);
      return { bookingId:r.bookingId, paid:true, closed:true };
    }
    throw Error("The paid extension conflicts with another reservation; the requested dates are unavailable. The original return remains in place while the team resolves the payment.");
  }
  if (result.fundingInvalid) await ctx.runMutation(internal.rentalExtensions.settlementAttention, { requestId:id, sessionId:session.id });
  if (result.closed || result.fundingInvalid) {
    if (r.status !== "refunded") {
      await refundUnapplied(ctx, r, session, intent);
    }
    return { bookingId: r.bookingId, paid: true, closed: true };
  }
  return { bookingId: r.bookingId, paid: true, closed: false };
}

export const finalize = internalAction({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<{ bookingId: string; paid: boolean; closed: boolean; expired?: boolean }> => {
    const client = stripe();
    const session = await client.checkout.sessions.retrieve(sessionId);
    if (session.id !== sessionId) throw Error("Extension session does not match the requested payment.");
    if (session.status === "expired" && session.payment_status === "unpaid") {
      const requestId = session.metadata?.changeRequestId;
      if (!requestId) throw Error("Extension payment metadata missing.");
      const state = await ctx.runQuery(internal.rentalExtensions.context, { requestId: requestId as any });
      const request = state?.request;
      const due = request ? extensionCardDuePence(request) : null;
      if (!request || due === null || request.stripePaymentLinkId !== sessionId ||
          !matchesExtensionCheckout(session, request, requestId, due))
        throw Error("Extension session does not match its approved quote.");
      await ctx.runMutation(internal.rentalExtensions.close, { requestId: request._id, ...await expiredExtensionStock(request, session) });
      return { bookingId: String(request.bookingId), paid: false, closed: true, expired: true };
    }
    return fulfill(ctx, session);
  },
});

export const confirmReplacementRefund = action({
  args: { token:v.string(), requestId:v.id("booking_change_requests"), refundId:v.string() },
  handler: async (ctx, args): Promise<{ ok:boolean }> => {
    await ctx.runMutation(internal.rentalExtensions.authorizeReplacementRefundReview, { token:args.token });
    const state:any = await ctx.runQuery(internal.rentalExtensions.context, { requestId:args.requestId });
    const request = state?.request;
    if (!request) throw Error("This refund is not ready for replacement review.");
    const unknown = request.status === "awaiting_payment" && !request.refundId && request.refundCreateAttemptAt && request.refundCreatePaymentIntentId && Date.now() >= request.refundCreateAttemptAt + 23 * 3600000;
    if (unknown) {
      const session = await stripe().checkout.sessions.retrieve(request.stripePaymentLinkId);
      const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
      const intent = intentId ? await stripe().paymentIntents.retrieve(intentId) : null;
      if (session.id !== request.stripePaymentLinkId || session.mode !== "payment" || session.status !== "complete" || session.payment_status !== "paid" ||
          session.currency !== "gbp" || session.amount_total !== (request.refundExpectedPence ?? request.cardDuePence ?? Math.round((request.priceDelta ?? -1) * 100)) ||
          session.metadata?.changeRequestId !== args.requestId || !intent || intentId !== request.refundCreatePaymentIntentId ||
          intent.id !== intentId || intent.status !== "succeeded" || intent.currency !== "gbp" ||
          intent.amount_received !== session.amount_total || intent.metadata.changeRequestId !== args.requestId ||
          !extensionIntentMatchesCheckoutFunding(intent, session)) throw Error("Stripe has not confirmed the original extension payment.");
    } else {
      if (request.status !== "refund_pending" || !request.refundId || !request.paymentIntentId || request.refundId === args.refundId) throw Error("This refund is not ready for replacement review.");
      const original = await stripe().refunds.retrieve(request.refundId);
      if (original.id !== request.refundId || !["failed", "canceled"].includes(original.status ?? "") || !matchesRefund(original, request)) throw Error("Stripe has not confirmed a failed original refund.");
    }
    const replacement = await stripe().refunds.retrieve(args.refundId);
    const paymentIntentId = unknown ? request.refundCreatePaymentIntentId : request.paymentIntentId;
    if (replacement.id !== args.refundId || replacement.status !== "succeeded" || !matchesRefund(replacement, { ...request, paymentIntentId })) throw Error("Stripe has not confirmed a matching full replacement refund.");
    await ctx.runMutation(internal.rentalExtensions.close, { requestId:args.requestId, refundId:replacement.id, paymentIntentId, refundEvidence:refundEvidence(replacement,paymentIntentId), ...await refundedExtensionStock(request, replacement, paymentIntentId), adminToken:args.token, ...(unknown ? { expectedUnknownAttemptAt:request.refundCreateAttemptAt } : { expectedRefundId:request.refundId }) });
    return { ok:true };
  },
});

export const reconcileHistoricalRefund = action({
  args:{token:v.string(),requestId:v.id("booking_change_requests")},
  handler:async(ctx,args):Promise<{ok:boolean}>=>{
    await ctx.runMutation(internal.rentalExtensions.authorizeHistoricalRefundReview,{token:args.token});
    const state:any=await ctx.runQuery(internal.rentalExtensions.context,{requestId:args.requestId});
    const request=state?.request;
    if(!request||request.type!=="extend"||request.status!=="refunded"||!request.stripePaymentLinkId||!request.paymentIntentId||!request.refundId)throw Error("This extension refund needs manual review.");
    const session=await stripe().checkout.sessions.retrieve(request.stripePaymentLinkId);
    const due=extensionCardDuePence(request);
    const intentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
    if(due===null||due<=0||!intentId||session.id!==request.stripePaymentLinkId||session.status!=="complete"||session.payment_status!=="paid"||!matchesExtensionCheckout(session,request,String(args.requestId),due)||intentId!==request.paymentIntentId)throw Error("The original extension payment needs manual review.");
    const intent=await stripe().paymentIntents.retrieve(intentId);
    if(intent.id!==intentId||intent.status!=="succeeded"||intent.currency!=="gbp"||intent.amount_received!==due||
       intent.metadata?.changeRequestId!==String(args.requestId)||!extensionIntentMatchesCheckoutFunding(intent,session))
      throw Error("The original extension payment needs manual review.");
    const refund=await stripe().refunds.retrieve(request.refundId);
    if(!refund||refund.id!==request.refundId||refund.status!=="succeeded"||!matchesRefund(refund,request))throw Error("Stripe has not confirmed the matching full refund.");
    await ctx.runMutation(internal.rentalExtensions.recordHistoricalRefundEvidence,{token:args.token,requestId:args.requestId,sessionId:session.id,fundingSnapshot:extensionFundingSnapshot(request),refundEvidence:refundEvidence(refund,intentId)});
    return {ok:true};
  },
});

export const reconcile = internalAction({
  args: { status: v.optional(v.union(v.literal("approved"), v.literal("awaiting_payment"), v.literal("refund_pending"))), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.status) {
      await ctx.runMutation(internal.rentalExtensions.expirePendingCreditRequests, {});
      for (const status of ["approved", "awaiting_payment", "refund_pending"] as const)
        await ctx.scheduler.runAfter(0, internal.rentalExtensionPayments.reconcile, { status });
      return;
    }
    const result: any = await ctx.runQuery(internal.rentalExtensions.pendingPayments, { status: args.status, cursor: args.cursor ?? null });
    if (!result.isDone) await ctx.scheduler.runAfter(0, internal.rentalExtensionPayments.reconcile, { status: args.status, cursor: result.continueCursor });
    for (const r of result.page) {
      try {
        if (r.status === "approved" && r.ownershipInvalidatedAt && r.invalidatedDiscoveryAttention && !r.stripePaymentLinkId) continue;
        if (r.status === "refund_pending" && r.refundId) {
          const refund = await stripe().refunds.retrieve(r.refundId);
          if (refund.id !== r.refundId || !matchesRefund(refund, r)) { await ctx.runMutation(internal.rentalExtensions.refundAttention, { requestId:r._id, refundId:r.refundId, paymentIntentId:r.paymentIntentId }); continue; }
          if (refund.status === "succeeded") {
            try { await ctx.runMutation(internal.rentalExtensions.close, { requestId: r._id, refundId: refund.id, paymentIntentId: r.paymentIntentId, expectedRefundId:r.refundId, refundEvidence:refundEvidence(refund,r.paymentIntentId), ...await refundedExtensionStock(r, refund, r.paymentIntentId) }); }
            catch (error) { await ctx.runMutation(internal.rentalExtensions.refundAttention, { requestId:r._id, refundId:refund.id, paymentIntentId:r.paymentIntentId }); throw error; }
          }
          else if (["failed", "canceled", "requires_action"].includes(refund.status ?? "")) await ctx.runMutation(internal.rentalExtensions.refundAttention, { requestId:r._id, refundId:refund.id, paymentIntentId:r.paymentIntentId });
          continue;
        }
        if (!r.stripePaymentLinkId) { await ensureSession(ctx, r._id, r.approvalReason ?? "Recovering owner-approved extension"); continue; }
        let session = await stripe().checkout.sessions.retrieve(r.stripePaymentLinkId);
        if (session.id !== r.stripePaymentLinkId) throw Error("The extension payment session needs review.");
        if (r.ownershipInvalidatedAt) {
          const due = extensionCardDuePence(r);
          if (due === null || !matchesExtensionCheckout(session, r, String(r._id), due)) throw Error("The invalidated extension session needs review.");
          await retireInvalidatedSession(ctx, r._id, session);
          continue;
        }
        if (session.payment_status === "paid") { await fulfill(ctx, session); continue; }
        if (r.status === "awaiting_payment" && (r.expiresAt ?? 0) > Date.now()) {
          const current = await ctx.runQuery(internal.rentalExtensions.context, { requestId: r._id });
          if (current?.paymentQuoteStale && current.request.stripePaymentLinkId === session.id) {
            const due = extensionCardDuePence(current.request);
            if (due === null || !matchesExtensionCheckout(session, current.request, String(r._id), due))
              throw Error("The stale extension payment session needs review.");
            await retireInvalidatedSession(ctx, r._id, session);
            continue;
          }
        }
        if ((r.expiresAt ?? 0) <= Date.now()) {
          if (session.status === "open") session = await stripe().checkout.sessions.expire(session.id);
          if (session.id === r.stripePaymentLinkId && session.payment_status === "paid") { await fulfill(ctx, session); continue; }
          // Async processing must be attested before its operation lock is released.
          const due = extensionCardDuePence(r);
          if (session.status === "expired" && session.payment_status === "unpaid" && session.id === r.stripePaymentLinkId && due !== null && matchesExtensionCheckout(session, r, String(r._id), due)) await ctx.runMutation(internal.rentalExtensions.close, { requestId: r._id, ...await expiredExtensionStock(r, session) });
        }
      } catch (e: any) { console.error("Extension reconciliation failed", r._id, e.message); }
    }
  },
});

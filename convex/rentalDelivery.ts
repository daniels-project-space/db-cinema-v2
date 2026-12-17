import Stripe from "stripe";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import { deliveryAmountPence, deliveryQuoteTerms, deliveryQuoteTermsVersion, hasUnconfirmedDeliveryHandover, rentalDeliveryBookingFingerprint } from "../shared/rentalDeliveryQuote";
import { bookingStockLines } from "../shared/rentalWindow";
import { DELIVERY_ACCEPTANCE_TEXT, DELIVERY_TERMS_VERSION } from "../shared/rentalAgreement";
import { groupDeliveryItems, groupReturnCollectionItems } from "../shared/deliveryGroups";
import { membershipDeliveryBenefit } from "../shared/rentalBenefits";
import { membershipActiveNow, membershipTierFor } from "../shared/membership";
import { tierByKey } from "./lib/membership";
import { londonMonth } from "./lib/memberDelivery";
import { renterHandoverDetailsReady } from "./lib/renterRentalActionGate";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { deliveryAddressMatchesPostcode, formatDeliveryPostcode, postcodeFromAddress } from "../shared/deliveryPostcode";
import { collectionQuoteStatusEligible } from "../shared/collectionQuoteEligibility";

function stripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw Error("STRIPE_SECRET_KEY is not configured.");
  return new Stripe(key);
}

export const createQuote = action({
  args: {
    token: v.string(), expectedAccountId: v.optional(v.id("accounts")), bookingId: v.id("bookings"), expectedSourceAddress: v.optional(v.string()), expectedBookingFingerprint: v.optional(v.string()), requestId: v.string(), deliveryLegs: v.union(v.literal("one_way"), v.literal("round_trip"), v.literal("collection_only")), deliveryAddress: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token: args.token, fn: "rentalDelivery.createQuote" });
    const deliveryAddress = args.deliveryAddress.trim();
    if (!args.requestId.trim() || args.requestId.length > 100 || args.expectedSourceAddress !== undefined && args.expectedSourceAddress.length > 300 || args.expectedBookingFingerprint !== undefined && (!args.expectedBookingFingerprint || args.expectedBookingFingerprint.length > 16000) || deliveryAddress.length < 10 || deliveryAddress.length > 300) throw Error("Enter the delivery address the renter gave you.");
    const context: any = await ctx.runQuery(internal.rentalDeliveryState.bookingContext, { bookingId: args.bookingId });
    const booking = context?.booking;
    const account = context?.account;
    const expectedAccountId = args.expectedAccountId ?? account?._id;
    const expectedSourceAddress = args.expectedSourceAddress ?? (booking?.address ?? "");
    const expectedBookingFingerprint = args.expectedBookingFingerprint ?? (booking ? rentalDeliveryBookingFingerprint(booking) : "");
    if (!booking || !account || account._id !== expectedAccountId || (booking.address ?? "") !== expectedSourceAddress || rentalDeliveryBookingFingerprint(booking) !== expectedBookingFingerprint)
      throw Error("The selected rental changed. Refresh its delivery details and prepare a new quote.");
    const compactPostcode = postcodeFromAddress(deliveryAddress);
    const legacyMatch = compactPostcode || deliveryAddress.match(/[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}/i)?.[0].replace(/\s+/g, "").toUpperCase();
    if (legacyMatch) {
      const previousPostcode = `${legacyMatch.slice(0, -3)} ${legacyMatch.slice(-3)}`;
      const existing: any = await ctx.runQuery(internal.rentalDeliveryState.retryQuote, { token: args.token, expectedAccountId, bookingId: args.bookingId, expectedSourceAddress, expectedBookingFingerprint, requestId: args.requestId, deliveryLegs: args.deliveryLegs, deliveryAddress, postcode: previousPostcode });
      if (existing) return { id: existing._id, status: existing.status, amountPence: existing.amountPence, baseAmountPence: existing.baseAmountPence, discountPence: existing.discountPence, deliveryLegs: existing.deliveryLegs, replayed: true };
    }
    if (!compactPostcode) throw Error("One unambiguous UK postcode is required to calculate delivery.");
    if (!deliveryAddressMatchesPostcode(deliveryAddress, compactPostcode)) throw Error("Enter the full delivery address, including the street and postcode.");
    const postcode = formatDeliveryPostcode(compactPostcode);
    if (!booking || !account || account.blockedAt != null) throw Error("A valid renter account and rental conversation are required.");
    if (context.deliveryRequest && (context.deliveryRequest.status !== "approved" || context.deliveryRequest.requestedDeliveryLegs !== args.deliveryLegs))
      throw Error("Review the renter’s latest delivery request and quote its approved delivery type before sending a price.");
    const collectionOnly = args.deliveryLegs === "collection_only";
    if (collectionOnly && (process.env.RENTAL_COLLECTION_QUOTE_ENABLED !== "true" || !context.paidOneWayEvidence || !context.deliveryRequest || deliveryAddress !== booking.address))
      throw Error("The existing delivery needs checking before collection can be quoted.");
    if (hasUnconfirmedDeliveryHandover(booking, args.deliveryLegs))
      throw Error("Confirm the item handover times before preparing a delivery quote.");
    if (!renterHandoverDetailsReady(booking) || (collectionOnly ? !collectionQuoteStatusEligible(booking) : booking.status !== "confirmed") || (collectionOnly ? booking.fulfilment !== "delivery" || booking.deliveryLegs !== "one_way" : booking.fulfilment !== "pickup" || booking.deliveryLegs) || hasBlockingRentalOperation(booking))
      throw Error("Only a paid, verified, confirmed rental with pickup selected can receive a delivery quote.");
    const items = bookingStockLines<{ listingId: Id<"listings">; qty: number; start: number; end: number; pickupTime?: string | null; returnTime?: string | null }>(booking)
      .flatMap(line => {
        if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > 20) throw Error("The rental item list needs review before delivery can be quoted.");
        return Array.from({ length: line.qty }, () => ({
          listingId: line.listingId,
          start: line.start,
          end: line.end,
          pickupTime: line.pickupTime ?? undefined,
          returnTime: line.returnTime ?? undefined,
        }));
      });
    const groups = collectionOnly ? groupReturnCollectionItems(items) : groupDeliveryItems(items, true);
    const quote: any = await ctx.runAction(api.delivery.quote, { postcode, groups });
    if (!quote.ok) throw Error(quote.reason);
    const baseAmountPence = deliveryAmountPence(quote.groups, args.deliveryLegs);
    const activeTier = membershipActiveNow(account) ? tierByKey(membershipTierFor(account)) : null;
    const benefitMonth = londonMonth();
    const isStudioBenefit = activeTier?.key === "studio" && quote.isLondon && baseAmountPence > 0
      ? await ctx.runQuery(internal.membershipBenefits.deliveryAvailable, { accountId: account._id, month: benefitMonth, prospective: false })
      : false;
    const deliveryBenefit = membershipDeliveryBenefit(account, baseAmountPence, isStudioBenefit);
    const discountPence = deliveryBenefit.discountPence;
    const termsText = deliveryQuoteTerms(DELIVERY_ACCEPTANCE_TEXT, args.deliveryLegs);
    const row: any = await ctx.runMutation(internal.rentalDeliveryState.prepareQuote, {
      token: args.token,
      expectedAccountId,
      bookingId: args.bookingId,
      expectedSourceAddress,
      requestId: args.requestId,
      deliveryLegs: args.deliveryLegs,
      deliveryAddress,
      postcode,
      baseAmountPence,
      discountPence,
      amountPence: baseAmountPence - discountPence,
      membershipTier: deliveryBenefit.membershipTier,
      benefitMonth: isStudioBenefit ? benefitMonth : undefined,
      isStudioBenefit: !!isStudioBenefit,
      termsVersion: deliveryQuoteTermsVersion(DELIVERY_TERMS_VERSION),
      termsText,
      expectedFingerprint: expectedBookingFingerprint,
      expectedDeliveryRequestSnapshot: context.deliveryRequest?.snapshot ?? null,
      expectedPriorDeliveryEvidence: collectionOnly ? context.paidOneWayEvidence : undefined,
    });
    return { id: row._id, status: row.status, amountPence: row.amountPence, baseAmountPence: row.baseAmountPence, discountPence: row.discountPence, deliveryLegs: row.deliveryLegs };
  },
});

export const accept = action({
  args: { token: v.string(), id: v.id("rental_delivery_quotes"), accepted: v.boolean(), useAccountCredit: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<any> => {
    const quote: any = await ctx.runMutation(internal.rentalDeliveryState.accept, args);
    if (quote.paymentReviewRequired) return { url: null, paid: false, review: true };
    if (quote.status === "paid") return { url: null, free: quote.amountPence === 0, paid: true, amountPence: quote.amountPence, cardDuePence: quote.cardDuePence ?? quote.amountPence, creditAppliedPence: quote.creditAppliedPence ?? 0 };
    const acceptedFunding = { amountPence: quote.amountPence, cardDuePence: quote.cardDuePence ?? quote.amountPence, creditAppliedPence: quote.creditAppliedPence ?? 0, creditOptIn: !!quote.creditOptIn };
    if (quote.checkoutSessionId) {
      const existing = await stripe().checkout.sessions.retrieve(quote.checkoutSessionId);
      if (!deliverySessionMatches(existing, quote, quote.checkoutSessionId)) throw Error("The payment status needs checking. Please contact the team.");
      const existingUrl = approvedStripeCheckoutUrl(existing.url, existing.id);
      if (existing.status === "open" && existing.payment_status === "unpaid" && existingUrl) {
        if (!quote.paymentUrl) {
          if (!quote.checkoutParams) throw Error("The payment status needs checking. Please contact the team.");
          await ctx.runMutation(internal.rentalDeliveryState.bindSession, { id: quote._id, sessionId: existing.id, url: existingUrl, sessionParams: quote.checkoutParams });
        }
        const authorized: { url: string } = await ctx.runMutation(internal.rentalDeliveryState.authorizePaymentUrl, { token: args.token, id: quote._id, sessionId: existing.id, url: existingUrl, ...acceptedFunding });
        return { url: authorized.url, free: false, paid: false, amountPence: acceptedFunding.amountPence, cardDuePence: acceptedFunding.cardDuePence, creditAppliedPence: acceptedFunding.creditAppliedPence };
      }
      if (existing.status === "complete" && existing.payment_status === "paid") {
        await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id: quote._id, sessionId: existing.id });
        const updated: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id: quote._id });
        const applied = updated?.quote?.status === "paid" && updated.quote.checkoutSessionId === existing.id;
        return { url: null, free: false, paid: applied, review: !applied, amountPence: quote.amountPence, cardDuePence: quote.cardDuePence ?? quote.amountPence, creditAppliedPence: quote.creditAppliedPence ?? 0 };
      }
      if (existing.status === "complete") {
        await ctx.runMutation(internal.rentalDeliveryState.markPaymentReview, { id: quote._id, sessionId: existing.id });
        return { url: null, free: false, paid: false, processing: true, amountPence: quote.amountPence, cardDuePence: quote.cardDuePence ?? quote.amountPence, creditAppliedPence: quote.creditAppliedPence ?? 0 };
      }
      if (existing.status === "expired") {
        if (!await closeDeliveryFromProvider(ctx, quote._id, quote.checkoutSessionId, "expired")) throw Error("The payment status needs checking. Please contact the team.");
        throw Error("This payment link has expired. Ask the rental team for a fresh delivery quote.");
      }
    }
    const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id: quote._id });
    if (!context?.quote || !context.account || context.quote.status !== "creating_checkout" || context.quote.acceptedAt == null) throw Error("This delivery payment could not be prepared. Please try again.");
    const configurationId = process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID;
    if (!configurationId) throw Error("The rental payment setup is unavailable. Please contact the team.");
    const client = stripe();
    await client.paymentMethodConfigurations.retrieve(configurationId);
    const appUrl = process.env.APP_URL;
    if (!appUrl) throw Error("The rental payment return address is unavailable.");
    const amount = context.quote.cardDuePence ?? context.quote.amountPence;
    const legLabel = context.quote.deliveryLegs === "one_way" ? "One-way equipment delivery" : context.quote.deliveryLegs === "collection_only" ? "Equipment return collection" : "Equipment delivery and collection";
    const meta = { rentalDeliveryQuoteId: String(context.quote._id), bookingId: String(context.booking._id), purpose: "rental_delivery", cardDuePence: String(amount), creditAppliedPence: String(context.quote.creditAppliedPence ?? 0) };
    const expiresAt = Math.floor(Date.now() / 1000) + 31 * 60;
    const proposedParams: Stripe.Checkout.SessionCreateParams = {
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: amount, product_data: { name: legLabel } } }],
      payment_method_configuration: configurationId,
      adaptive_pricing: { enabled: false },
      expires_at: expiresAt,
      ...(context.account.stripeCustomerId ? { customer: context.account.stripeCustomerId } : { customer_email: context.account.email, customer_creation: "always" as const }),
      client_reference_id: String(context.booking._id),
      success_url: `${new URL(appUrl).origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${new URL(appUrl).origin}/account?tab=rentals`,
      metadata: meta,
      payment_intent_data: { metadata: meta },
    };
    const prepared: any = await ctx.runMutation(internal.rentalDeliveryState.prepareCheckout, { id: context.quote._id, params: JSON.stringify(proposedParams), expiresAt: expiresAt * 1000 });
    const params = JSON.parse(prepared.checkoutParams) as Stripe.Checkout.SessionCreateParams;
    const session = await client.checkout.sessions.create(params, { idempotencyKey: `dbc-delivery-quote-${context.quote._id}` });
    if (!deliverySessionMatches(session, context.quote, session.id)) throw Error("The payment status needs checking. Please contact the team.");
    if (!session.url) throw Error("Stripe did not return a secure payment link.");
    let bound: any;
    try {
      bound = await ctx.runMutation(internal.rentalDeliveryState.bindSession, { id: context.quote._id, sessionId: session.id, url: session.url, sessionParams: prepared.checkoutParams });
    } catch (error) {
      await ctx.runMutation(internal.rentalDeliveryState.bindRecoveredSession, { id: context.quote._id, sessionId: session.id });
      await closeStaleDeliverySession(ctx, context.quote._id, session.id);
      throw error;
    }
    if (session.status === "complete" && session.payment_status === "paid") {
      await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id: context.quote._id, sessionId: session.id });
      const updated: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id: context.quote._id });
      const applied = updated?.quote?.status === "paid" && updated.quote.checkoutSessionId === session.id;
      return { url: null, free: false, paid: applied, review: !applied, amountPence: context.quote.amountPence, cardDuePence: amount, creditAppliedPence: context.quote.creditAppliedPence ?? 0 };
    }
    if (session.status === "complete") {
      await ctx.runMutation(internal.rentalDeliveryState.markPaymentReview, { id: context.quote._id, sessionId: session.id });
      return { url: null, paid: false, processing: true };
    }
    if (session.status !== "open" || session.payment_status !== "unpaid") throw Error("The payment status needs checking. Please contact the team.");
    const authorized: { url: string } = await ctx.runMutation(internal.rentalDeliveryState.authorizePaymentUrl, { token: args.token, id: quote._id, sessionId: session.id, url: bound.paymentUrl, ...acceptedFunding });
    return { url: authorized.url, free: false, paid: false, amountPence: acceptedFunding.amountPence, cardDuePence: acceptedFunding.cardDuePence, creditAppliedPence: acceptedFunding.creditAppliedPence };
  },
});

export const decline = action({
  args: { token: v.string(), id: v.id("rental_delivery_quotes") },
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.rentalDeliveryState.decline, args);
    return { ok: true };
  },
});

export const finalizePaid = internalAction({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }): Promise<any> => {
    const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
    if (!context?.quote || !context.quote.acceptedAt) throw Error("The delivery payment does not match its accepted quote.");
    const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
    const cardDuePence=context.quote.cardDuePence??context.quote.amountPence;
    if (session.status !== "complete" || session.payment_status !== "paid" || !deliverySessionMatches(session, context.quote, sessionId)) throw Error("Stripe has not confirmed the accepted delivery card balance.");
    const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if(!paymentIntentId)throw Error("The delivery payment has no confirmed card transaction.");
    const intent=await stripe().paymentIntents.retrieve(paymentIntentId);
    if(intent.id!==paymentIntentId||intent.status!=="succeeded"||intent.amount_received!==cardDuePence||intent.currency!=="gbp"||
       !deliveryIntentMatchesQuote(intent, context.quote))throw Error("Stripe's card payment does not match the accepted delivery balance.");
    if (!context.quote.checkoutSessionId) {
      try {
        await ctx.runMutation(internal.rentalDeliveryState.bindRecoveredSession, { id, sessionId });
      } catch (error) {
        const current: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
        if (!current?.quote?.checkoutSessionId || current.quote.checkoutSessionId === sessionId) throw error;
        await ctx.runMutation((internal as any).rentalDeliveryRecovery.flagDuplicatePaid, { id, sessionId, paymentIntentId, amountPence: cardDuePence });
        return { paid: true, review: true };
      }
    } else if (context.quote.checkoutSessionId !== sessionId) {
      await ctx.runMutation((internal as any).rentalDeliveryRecovery.flagDuplicatePaid, { id, sessionId, paymentIntentId, amountPence: cardDuePence });
      return { paid: true, review: true };
    }
    try {
      return await ctx.runMutation(internal.rentalDeliveryState.markPaid, { id, sessionId, paymentIntentId, amountPence: cardDuePence });
    } catch (error) {
      try { await ctx.runMutation((internal as any).rentalDeliveryRecovery.flagPaidUnapplied, { id, sessionId, paymentIntentId, amountPence: cardDuePence }); }
      catch { console.error("Delivery payment recovery alert failed", id); }
      throw error;
    }
  },
});

export const markFailed = internalAction({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, args): Promise<boolean> => await closeDeliveryFromProvider(ctx, args.id, args.sessionId, "failed"),
});

export const expire = internalAction({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<boolean> => {
    if (!args.sessionId) return false;
    return await closeDeliveryFromProvider(ctx, args.id, args.sessionId, "expired");
  },
});

export const reconcileExpiredCheckout = internalAction({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }): Promise<{bookingId: string; paid: boolean; expired?: boolean; confirmed?: boolean}> => {
    const context = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
    const quote = context?.quote;
    if (!quote || quote.checkoutSessionId !== sessionId || !quote.acceptedAt)
      throw Error("The delivery payment does not match its accepted quote.");
    const client = stripe();
    const session = await client.checkout.sessions.retrieve(sessionId);
    if (!deliverySessionMatches(session, quote, sessionId)) throw Error("The delivery payment does not match its accepted quote.");
    const bookingId = String(quote.bookingId);
    if (session.status === "complete" && session.payment_status === "paid") {
      const delivery = await ctx.runAction(internal.rentalDelivery.finalizePaid, { id, sessionId });
      return { bookingId, paid: true, confirmed: delivery?.paid === true && !delivery.review && !!delivery.bookingId };
    }
    if (session.status !== "expired" || session.payment_status !== "unpaid" ||
        !await deliveryIntentIsUnpaid(client, session, quote))
      throw Error("The delivery payment outcome is still unresolved.");
    if (quote.status === "expired") return { bookingId, paid: false, expired: true };
    if (!await ctx.runMutation(internal.rentalDeliveryState.expire, { id, sessionId }))
      throw Error("The delivery quote changed while its payment was being checked.");
    return { bookingId, paid: false, expired: true };
  },
});

function deliverySessionMatches(session: any, quote: any, sessionId: string) {
  return session.id === sessionId && session.mode === "payment" && session.metadata?.purpose === "rental_delivery" &&
    session.metadata?.rentalDeliveryQuoteId === String(quote._id) && session.metadata?.bookingId === String(quote.bookingId) &&
    session.currency === "gbp" && session.amount_total === (quote.cardDuePence ?? quote.amountPence) &&
    (!quote.creditOptIn || session.metadata?.cardDuePence === String(quote.cardDuePence) && session.metadata?.creditAppliedPence === String(quote.creditAppliedPence ?? 0));
}

type DeliveryIntentQuote = Pick<Doc<"rental_delivery_quotes">, "_id" | "bookingId" | "cardDuePence" | "amountPence" | "creditOptIn" | "creditAppliedPence">;

function deliveryIntentMatchesQuote(intent: Stripe.PaymentIntent, quote: DeliveryIntentQuote) {
  const metadata = intent.metadata;
  return metadata?.rentalDeliveryQuoteId === String(quote._id) && metadata.bookingId === String(quote.bookingId) &&
    (!quote.creditOptIn || (metadata.cardDuePence === String(quote.cardDuePence) &&
      metadata.creditAppliedPence === String(quote.creditAppliedPence ?? 0)));
}

async function deliveryIntentIsUnpaid(client: Stripe, session: Stripe.Checkout.Session, quote: DeliveryIntentQuote) {
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!intentId) return session.payment_intent == null;
  const intent = await client.paymentIntents.retrieve(intentId);
  return intent.id === intentId && intent.status === "canceled" && intent.amount_received === 0 &&
    intent.currency === "gbp" && intent.amount === (quote.cardDuePence ?? quote.amountPence) &&
    deliveryIntentMatchesQuote(intent, quote);
}

async function closeDeliveryFromProvider(ctx: any, id: any, sessionId: string, reason: "failed" | "expired"): Promise<boolean> {
  const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
  const quote = context?.quote;
  if (!quote || quote.checkoutSessionId !== sessionId || !quote.acceptedAt || quote.status !== "checkout_open") return false;
  const client = stripe();
  const session = await client.checkout.sessions.retrieve(sessionId);
  if (!deliverySessionMatches(session, quote, sessionId)) return false;
  if (session.status === "complete" && session.payment_status === "paid") {
    await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id, sessionId });
    return false;
  }
  const expectedStatus = reason === "expired" ? "expired" : "complete";
  if (session.status !== expectedStatus || session.payment_status !== "unpaid") return false;
  if (reason === "expired")
    return await deliveryIntentIsUnpaid(client, session, quote) && await ctx.runMutation(internal.rentalDeliveryState.expire, { id, sessionId });
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!paymentIntentId) return false;
  if (!await deliveryIntentIsUnpaid(client, session, quote)) return false;
  const amount = quote.cardDuePence ?? quote.amountPence;
  const refreshed = await client.checkout.sessions.retrieve(sessionId);
  const refreshedIntent = typeof refreshed.payment_intent === "string" ? refreshed.payment_intent : refreshed.payment_intent?.id;
  if (!deliverySessionMatches(refreshed, quote, sessionId) || refreshed.status !== "complete" || refreshed.payment_status !== "unpaid" || refreshedIntent !== paymentIntentId) return false;
  return await ctx.runMutation(internal.rentalDeliveryState.markFailed, { id, sessionId, evidence: { paymentIntentId, amountPence: amount, checkedAt: Date.now() } });
}

async function closeStaleDeliverySession(ctx: any, id: any, sessionId: string): Promise<boolean> {
  const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
  const quote = context?.quote;
  if (!quote || quote.checkoutSessionId !== sessionId || quote.status !== "checkout_open" || context?.current !== false) return false;
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  if (!deliverySessionMatches(session, quote, sessionId)) return false;
  if (session.status === "open" && session.payment_status === "unpaid") {
    try { await stripe().checkout.sessions.expire(sessionId); } catch {}
  }
  return await closeDeliveryFromProvider(ctx, id, sessionId, "expired");
}

async function recoverQuotePaymentWithEvidence(ctx: any, id: any): Promise<{ status: string }> {
    const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
    const quote = context?.quote;
    if (!quote || !quote.acceptedAt || !quote.checkoutParams || !quote.checkoutExpiresAt) throw Error("This delivery payment has no recoverable checkout.");
    if (quote.status === "paid") return { status: "paid" };
    if (quote.status === "expired") return { status: "expired" };
    if (quote.status === "failed") return { status: "failed" };
    if (!["creating_checkout", "checkout_open"].includes(quote.status)) throw Error("This delivery payment is closed.");
    const client = stripe();
    let sessionId = quote.checkoutSessionId;
    if (!sessionId) {
      const matches: string[] = [];
      const result = await client.checkout.sessions.list({ created: { gte: Math.floor((quote.acceptedAt - 5000) / 1000), lte: Math.floor(quote.checkoutExpiresAt / 1000) }, limit: 100 });
      for (const entry of result.data) if (entry.metadata?.rentalDeliveryQuoteId === String(id)) matches.push(entry.id);
      if (result.has_more || matches.length !== 1) return { status: "needs_review" };
      sessionId = matches[0];
    }
    let session = await client.checkout.sessions.retrieve(sessionId);
    const cardDuePence = quote.cardDuePence ?? quote.amountPence;
    if (session.id !== sessionId || session.mode !== "payment" || session.currency !== "gbp" || session.amount_total !== cardDuePence || session.metadata?.rentalDeliveryQuoteId !== String(id) || session.metadata?.bookingId !== String(quote.bookingId) || session.metadata?.purpose !== "rental_delivery" || session.metadata?.cardDuePence !== String(cardDuePence) || session.metadata?.creditAppliedPence !== String(quote.creditAppliedPence ?? 0)) return { status: "needs_review" };
    if (session.status === "open" && (quote.checkoutExpiresAt ?? 0) > Date.now()) {
      const url = approvedStripeCheckoutUrl(session.url, session.id);
      if (!url) return { status: "needs_review" };
      await ctx.runMutation(internal.rentalDeliveryState.bindRecoveredSession, { id, sessionId });
      try {
        await ctx.runMutation(internal.rentalDeliveryState.bindSession, { id, sessionId, url, sessionParams: quote.checkoutParams });
      } catch (error) {
        await closeStaleDeliverySession(ctx, id, sessionId);
        throw error;
      }
      if (quote.paymentReviewRequired) return { status: "needs_review" };
      return { status: "open" };
    }
    await ctx.runMutation(internal.rentalDeliveryState.bindRecoveredSession, { id, sessionId });
    if (session.status === "complete" && session.payment_status === "paid") {
      await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id, sessionId });
      const updated: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
      return { status: updated?.quote?.status === "paid" && updated.quote.checkoutSessionId === sessionId ? "paid" : "needs_review" };
    }
    if (session.status === "open" && (quote.checkoutExpiresAt ?? 0) <= Date.now()) {
      try { await client.checkout.sessions.expire(sessionId); } catch {}
    }
    const closure = session.status === "complete" && session.payment_status === "unpaid" ? "failed" : "expired";
    if (await closeDeliveryFromProvider(ctx, id, sessionId, closure)) return { status: closure };
    const updated: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
    if (updated?.quote?.status === "paid" && updated.quote.checkoutSessionId === sessionId) return { status: "paid" };
    if (updated?.quote?.status === closure && updated.quote.checkoutSessionId === sessionId) return { status: closure };
    return { status: "processing" };
}

export const recoverQuotePayment = action({
  args: { token: v.string(), id: v.id("rental_delivery_quotes") },
  handler: async (ctx, { token, id }): Promise<{ status: string }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "rentalDelivery.recoverQuotePayment" });
    return await recoverQuotePaymentWithEvidence(ctx, id);
  },
});

export const cancelQuote = action({
  args: { token: v.string(), id: v.id("rental_delivery_quotes") },
  handler: async (ctx, { token, id }) => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "rentalDelivery.cancelQuote" });
    const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
    if (!context?.quote || context.quote.status === "paid") throw Error("A paid delivery cannot be cancelled from this control.");
    const sessionId = context.quote.checkoutSessionId;
    if (sessionId) {
      const session = await stripe().checkout.sessions.retrieve(sessionId);
      if (!deliverySessionMatches(session, context.quote, sessionId)) throw Error("The delivery payment needs provider review before closing.");
      if (session.status === "complete" && session.payment_status === "paid") {
        await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id, sessionId });
        const updated: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id });
        if (updated?.quote?.status === "paid" && updated.quote.checkoutSessionId === sessionId)
          throw Error("Stripe has already confirmed payment; delivery is now recorded.");
        throw Error("Stripe confirmed a payment, but delivery needs review before it can be recorded.");
      }
      if (session.status === "complete") throw Error("Stripe is still processing this payment. Wait for its final result before cancelling the quote.");
      if (session.status === "open") { try { await stripe().checkout.sessions.expire(sessionId); } catch {} }
      if (!await closeDeliveryFromProvider(ctx, id, sessionId, "expired")) throw Error("The payment is still processing or needs review. Check Stripe before closing.");
      return { ok: true };
    }
    if (!await ctx.runMutation(internal.rentalDeliveryState.expire, { id, ...(sessionId ? { sessionId } : {}) }))
      throw Error("The delivery quote changed before it could be closed. Check its payment status and review again.");
    return { ok: true };
  },
});

export const reconcile = internalAction({
  args: {},
  handler: async ctx => {
    const quotes: any[] = await ctx.runQuery(internal.rentalDeliveryState.pendingReconcile, {});
    let completed = 0, expiredRecoveryChecks = 0;
    for (const quote of quotes) {
      try {
        if (quote.status === "creating_checkout" && !quote.checkoutSessionId && quote.checkoutParams) {
          if ((quote.checkoutExpiresAt ?? 0) <= Date.now()) {
            if (quote.recoveryAutoCheckedAt || expiredRecoveryChecks >= 2) continue;
            expiredRecoveryChecks++;
            const recovery = await recoverQuotePaymentWithEvidence(ctx, quote._id);
            if (recovery.status === "needs_review") await ctx.runMutation(internal.rentalDeliveryState.markRecoveryNeedsReview, { id: quote._id });
            completed++;
            continue;
          }
          const session = await stripe().checkout.sessions.create(JSON.parse(quote.checkoutParams), { idempotencyKey: `dbc-delivery-quote-${quote._id}` });
          if (!deliverySessionMatches(session, quote, session.id)) throw Error("The recovered delivery payment needs provider review.");
          await ctx.runMutation(internal.rentalDeliveryState.bindRecoveredSession, { id: quote._id, sessionId: session.id });
          if (session.status === "open" && session.url) {
            try {
              await ctx.runMutation(internal.rentalDeliveryState.bindSession, { id: quote._id, sessionId: session.id, url: session.url, sessionParams: quote.checkoutParams });
            } catch (error) {
              await closeStaleDeliverySession(ctx, quote._id, session.id);
              throw error;
            }
          }
          if (session.status === "complete" && session.payment_status === "paid") await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id: quote._id, sessionId: session.id });
          else if (session.status === "complete" && session.payment_status === "unpaid") await closeDeliveryFromProvider(ctx, quote._id, session.id, "failed");
          else if (session.status === "expired") await closeDeliveryFromProvider(ctx, quote._id, session.id, "expired");
          completed++;
          continue;
        }
        if (quote.status === "awaiting_acceptance" || quote.status === "creating_checkout" && !quote.checkoutSessionId) {
          await ctx.runMutation(internal.rentalDeliveryState.expire, { id: quote._id, ...(quote.checkoutSessionId ? { sessionId: quote.checkoutSessionId } : {}) });
          completed++;
          continue;
        }
        if (!quote.checkoutSessionId) continue;
        let session = await stripe().checkout.sessions.retrieve(quote.checkoutSessionId);
        if (session.id !== quote.checkoutSessionId) throw Error("Stripe returned a different delivery session.");
        const context: any = await ctx.runQuery(internal.rentalDeliveryState.quoteContext, { id: quote._id });
        const current = context?.quote;
        const stale = current && context?.current === false;
        if (stale && current?.status === "checkout_open" && current.checkoutSessionId === session.id &&
            session.status === "open" && session.payment_status === "unpaid" && deliverySessionMatches(session, current, session.id)) {
          try { await stripe().checkout.sessions.expire(session.id); } catch {}
          session = await stripe().checkout.sessions.retrieve(session.id);
          if (session.id !== current.checkoutSessionId) throw Error("Stripe returned a different delivery session.");
          if (session.status === "expired" && session.payment_status === "unpaid") {
            await closeDeliveryFromProvider(ctx, current._id, session.id, "expired");
            completed++;
            continue;
          }
        }
        if (session.status === "open" && !quote.paymentUrl && quote.checkoutParams && quote.checkoutExpiresAt) {
          await recoverQuotePaymentWithEvidence(ctx, quote._id);
          completed++;
          continue;
        }
        if (session.status === "complete" && session.payment_status === "paid") await ctx.runAction((internal as any).rentalDelivery.finalizePaid, { id: quote._id, sessionId: session.id });
        else if (session.status === "expired") await closeDeliveryFromProvider(ctx, quote._id, session.id, "expired");
        else if (session.status === "complete" && session.payment_status === "unpaid") {
          const closed = await closeDeliveryFromProvider(ctx, quote._id, session.id, "failed");
          if (!closed && quotes.length === 100) await ctx.runMutation(internal.rentalDeliveryState.rotateOpenReconcile, { id: quote._id, sessionId: session.id });
        }
        else if (quotes.length === 100) await ctx.runMutation(internal.rentalDeliveryState.rotateOpenReconcile, { id: quote._id, sessionId: session.id });
        completed++;
      } catch (error) {
        console.error("Delivery quote reconciliation deferred", quote._id, error);
        if (quotes.length === 100 && quote.status === "checkout_open" && quote.checkoutSessionId) {
          try { await ctx.runMutation(internal.rentalDeliveryState.rotateOpenReconcile, { id: quote._id, sessionId: quote.checkoutSessionId }); }
          catch (rotationError) { console.error("Delivery reconciliation rotation deferred", quote._id, rotationError); }
        }
        if (quotes.length === 100 && quote.status === "creating_checkout" && !quote.checkoutSessionId && quote.checkoutParams && (quote.checkoutExpiresAt ?? 0) > Date.now()) {
          try { await ctx.runMutation(internal.rentalDeliveryState.rotateCreatingReconcile, { id: quote._id, updatedAt: quote.updatedAt, checkoutParams: quote.checkoutParams }); }
          catch (rotationError) { console.error("Delivery creation reconciliation rotation deferred", quote._id, rotationError); }
        }
        if (quote.status === "creating_checkout" && !quote.checkoutSessionId && quote.checkoutParams && (quote.checkoutExpiresAt ?? 0) <= Date.now()) {
          await ctx.runMutation(internal.rentalDeliveryState.markRecoveryNeedsReview, { id: quote._id });
        }
      }
    }
    return { completed };
  },
});

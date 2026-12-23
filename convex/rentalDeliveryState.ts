import { checkAdminToken } from "./adminAuth";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { deliveryAddressMatchesPostcode } from "../shared/deliveryPostcode";
import { requestedRentalDeliveryAddress } from "../shared/rentalDeliveryRequestAddress";
import { accountForRental } from "./lib/rentalAccount";
import { membershipRentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { accountForToken, ownedBooking, postRentalMessage } from "./lib/rentalChat";
import { listingRentalImages } from "./lib/catalogImages";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { refreshConfirmationAfterFulfilmentChange, verificationConfirmationSchedule } from "./lib/rentalEmailQueue";
import { DELIVERY_TERMS_VERSION, readAgreementSnapshot } from "../shared/rentalAgreement";
import { deliveryQuoteTerms, deliveryQuoteTermsVersion, hasUnconfirmedDeliveryHandover, rentalDeliveryBookingFingerprint, rentalDeliveryFingerprintMatches } from "../shared/rentalDeliveryQuote";
import { supportsDeliveryQuoteTerms } from "./lib/legacyDeliveryTerms";
import { DELIVERY_ACCEPTANCE_TEXT } from "../shared/rentalAgreement";
import { londonMonth, studioDeliveryAvailable } from "./lib/memberDelivery";
import { availableRentalCreditPence, reserveRentalCredit, releaseRentalCredit, consumeRentalCredit, reservationForOperation } from "./lib/rentalCreditFunding";
import { membershipDeliveryBenefit } from "../shared/rentalBenefits";
import { renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { activeDeliveryPaymentUrl } from "./lib/deliveryPaymentMessage";
import { confirmedDeliverySettlementReceipt } from "./lib/deliverySettlementReceipt";
import { collectionQuoteStatusEligible } from "../shared/collectionQuoteEligibility";
import { laterPickupProjection } from "./lib/laterPickupProjection";
import { laterPickupBlocked } from "../shared/rentalHandover";

const deliveryLegs = v.union(v.literal("one_way"), v.literal("round_trip"), v.literal("collection_only"));

async function assertDeliveryRefundsResolved(ctx: any, bookingId: any) {
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).take(101);
  if (refunds.length > 100 || refunds.some(rentalRefundBlocksNewOperation)) throw Error("Resolve the rental refund before changing delivery.");
}

export async function assertQuoteStillCurrent(ctx: any, b: any, quote: any) {
  const owner = await accountForRental(ctx, b);
  const currentLegMatches = quote.deliveryLegs === "collection_only"
    ? b.fulfilment === "delivery" && b.deliveryLegs === "one_way" && !!quote.priorDeliveryEvidence && await paidOneWayEvidence(ctx, b, owner) === quote.priorDeliveryEvidence
    : b.fulfilment === "pickup" && !b.deliveryLegs;
  if (!owner || owner.blockedAt != null || owner._id !== quote.accountId || !await renterRentalActionReadyWithSource(ctx,b) || (quote.deliveryLegs === "collection_only" ? !collectionQuoteStatusEligible(b) : b.status !== "confirmed") || !currentLegMatches || hasBlockingRentalOperation(b,{ownDeliveryId:quote._id}) || !rentalDeliveryFingerprintMatches(b, quote.bookingFingerprint, quote.deliveryLegs))
    throw Error("This rental changed or is no longer eligible for a delivery quote. Ask the team to prepare a fresh quote.");
  if (quote.deliveryRequestSnapshot === undefined)
    throw Error("This earlier delivery quote needs review before it can continue. Ask the team to prepare a fresh quote.");
  if ((await latestDeliveryRequest(ctx, b._id))?.snapshot !== (quote.deliveryRequestSnapshot ?? undefined))
    throw Error("The renter's delivery request changed. Ask the team to prepare a fresh quote.");
}

async function latestDeliveryRequest(ctx: any, bookingId: any) {
  const rows = await ctx.db.query("rental_change_requests").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).order("desc").take(201);
  if (rows.length > 200) throw Error("This rental has a long request history. Review it before preparing delivery.");
  const request = rows.find((row: any) => row.kind === "delivery");
  return request ? { _id: request._id, accountId: request.accountId, detail: request.detail, status: request.status ?? "pending", requestedDeliveryLegs: request.requestedDeliveryLegs,
    snapshot: JSON.stringify([request._id, request.accountId, request.bookingId, request.status ?? "pending", request.requestedDeliveryLegs ?? null, request.detail, request.decisionNote ?? null, request.createdAt, request.messageId]) } : null;
}

async function existingQuoteForRetry(ctx: any, booking: any, account: any, requestId: string, legs: string, address: string, postcode: string) {
  const existing = await ctx.db.query("rental_delivery_quotes").withIndex("by_request", (q: any) => q.eq("bookingId", booking._id).eq("requestId", requestId)).first();
  if (!existing) return null;
  if (!account || account.blockedAt != null || existing.accountId !== account._id || existing.deliveryLegs !== legs ||
      existing.deliveryAddress !== address.trim() || existing.postcode !== postcode.trim().toUpperCase())
    throw Error("This quote request ID was already used with different details. Create a fresh quote.");
  if (!existing.acceptedAt && !deliveryAddressMatchesPostcode(existing.deliveryAddress, existing.postcode))
    throw Error("The delivery address needs review. Create a fresh quote.");
  if (existing.status === "declined" && !existing.acceptedAt && !existing.checkoutParams && !existing.checkoutSessionId && !existing.paymentIntentId && !existing.creditReservationId)
    return existing;
  if (existing.status === "paid") {
    if (booking.fulfilment !== "delivery" || booking.deliveryQuoteId !== existing._id) throw Error("The saved delivery quote no longer matches this rental.");
    return existing;
  }
  const effectiveExpiry = existing.status === "checkout_open" ? existing.checkoutExpiresAt ?? existing.expiresAt : existing.expiresAt;
  if (!["awaiting_acceptance", "creating_checkout", "checkout_open"].includes(existing.status) || effectiveExpiry <= Date.now())
    throw Error("This quote request is already closed. Create a fresh quote.");
  await assertQuoteStillCurrent(ctx, booking, existing);
  return existing;
}

export const retryQuote = internalQuery({
  args: { token: v.string(), expectedAccountId: v.optional(v.id("accounts")), bookingId: v.id("bookings"), expectedSourceAddress: v.optional(v.string()), expectedBookingFingerprint: v.optional(v.string()), requestId: v.string(), deliveryLegs, deliveryAddress: v.string(), postcode: v.string() },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("Unauthorized");
    const booking = await ctx.db.get(args.bookingId);
    if (!booking) throw Error("This rental is unavailable.");
    const account = await membershipRentalBenefitAccount(ctx, await accountForRental(ctx, booking));
    if (!account || args.expectedAccountId && account._id !== args.expectedAccountId || args.expectedSourceAddress !== undefined && (booking.address ?? "") !== args.expectedSourceAddress || args.expectedBookingFingerprint && rentalDeliveryBookingFingerprint(booking) !== args.expectedBookingFingerprint)
      throw Error("The selected rental changed. Refresh its delivery details and prepare a new quote.");
    return await existingQuoteForRetry(ctx, booking, account, args.requestId, args.deliveryLegs, args.deliveryAddress, args.postcode);
  },
});

async function paidOneWayEvidence(ctx: any, booking: any, account: any) {
    let paidOneWayEvidence = null;
    if (account && booking.fulfilment === "delivery" && booking.deliveryLegs === "one_way" && booking.deliveryQuoteId) {
      const priorQuote = await ctx.db.get(booking.deliveryQuoteId);
      const receipt = await ctx.db.query("rental_delivery_receipts").withIndex("by_quote", (q: any) => q.eq("quoteId", booking.deliveryQuoteId!)).unique();
      if (priorQuote && priorQuote.bookingId === booking._id && priorQuote.accountId === account._id && priorQuote.deliveryLegs === "one_way" && priorQuote.status === "paid" &&
          receipt && receipt.bookingId === booking._id && receipt.accountId === account._id && receipt.deliveryLegs === "one_way" && receipt.amountPence === priorQuote.amountPence &&
          Number.isSafeInteger(receipt.cardPaidPence) && receipt.cardPaidPence >= 0 && Number.isSafeInteger(receipt.creditAppliedPence) && receipt.creditAppliedPence >= 0 &&
          receipt.cardPaidPence + receipt.creditAppliedPence === priorQuote.amountPence && receipt.cardPaidPence === priorQuote.cardPaidPence &&
          receipt.creditAppliedPence === (priorQuote.creditAppliedPence ?? 0) &&
          (receipt.cardPaidPence === 0 || !!priorQuote.checkoutSessionId && !!priorQuote.paymentIntentId) &&
          priorQuote.deliveryAddress === booking.address && Number.isSafeInteger(priorQuote.amountPence) && priorQuote.amountPence >= 0 &&
          Number.isFinite(booking.deliveryFee) && Math.round(booking.deliveryFee * 100) >= priorQuote.amountPence) {
        paidOneWayEvidence = { source: "chat_quote" as const, quoteId: priorQuote._id, receiptId: receipt._id, amountPence: priorQuote.amountPence,
          deliveryAddress: priorQuote.deliveryAddress, bookingFingerprint: rentalDeliveryBookingFingerprint(booking) };
      }
    }
    if (account && booking.fulfilment === "delivery" && booking.deliveryLegs === "one_way" && !booking.deliveryQuoteId) {
      const agreement = readAgreementSnapshot(booking.agreementSnapshot);
      const invoice = booking.invoiceSnapshot;
      const signedFee = agreement?.particulars?.deliveryFee;
      const paymentAmount = booking.checkoutPaymentAmountPence;
      if (agreement?.particulars?.fulfilment === "delivery" && agreement.particulars.deliveryLegs === "one_way" && agreement.particulars.deliveryTermsAccepted === true &&
          agreement.particulars.address === booking.address && invoice?.fulfilment === "delivery" && invoice.address === booking.address &&
          Number.isFinite(signedFee) && signedFee! >= 0 && Number.isFinite(invoice.deliveryFee) && Number.isFinite(booking.deliveryFee) &&
          Math.round(signedFee! * 100) === Math.round(invoice.deliveryFee * 100) && Math.round(signedFee! * 100) === Math.round(booking.deliveryFee * 100) &&
          Number.isSafeInteger(booking.checkoutPaidAt) && !!booking.stripeCheckoutSessionId && booking.checkoutPaymentCurrency === "gbp" &&
          Number.isSafeInteger(paymentAmount) && paymentAmount! >= 0 && paymentAmount === booking.checkoutExpectedAmountPence &&
          (booking.checkoutPaymentStatus === "paid" && paymentAmount! > 0 && !!booking.stripePaymentIntentId || booking.checkoutPaymentStatus === "no_payment_required" && paymentAmount === 0)) {
        paidOneWayEvidence = { source: "checkout" as const, checkoutSessionId: booking.stripeCheckoutSessionId, amountPence: Math.round(signedFee! * 100),
          deliveryAddress: booking.address, bookingFingerprint: rentalDeliveryBookingFingerprint(booking) };
      }
    }
    // Convex orders object keys across function calls. Take the snapshot here
    // so the action and each later check use the same representation.
    return paidOneWayEvidence ? JSON.stringify(paidOneWayEvidence) : null;
}

export const bookingContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking) return null;
    const account = await accountForRental(ctx, booking);
    return { booking, account: await membershipRentalBenefitAccount(ctx, account), deliveryRequest: await latestDeliveryRequest(ctx, bookingId), paidOneWayEvidence: await paidOneWayEvidence(ctx, booking, account) };
  },
});

export const quoteContext = internalQuery({
  args: { id: v.id("rental_delivery_quotes") },
  handler: async (ctx, { id }) => {
    const quote = await ctx.db.get(id);
    if (!quote) return null;
    const booking = await ctx.db.get(quote.bookingId);
    const account = booking ? await accountForRental(ctx, booking) : null;
    let current: boolean | null = booking ? null : false;
    if (booking) {
      try { await assertQuoteStillCurrent(ctx, booking, quote); current = booking.activeDeliveryQuoteId === quote._id; }
      catch (error) {
        if (error instanceof Error && /^(This rental changed or is no longer eligible for a delivery quote\.|This earlier delivery quote needs review before it can continue\.|The renter's delivery request changed\.)/.test(error.message)) current = false;
      }
    }
    return { quote, booking, current, sourceAllowed: !!booking && await rentalVerificationSourceAllowed(ctx, booking), account: await membershipRentalBenefitAccount(ctx, account) };
  },
});

export const adminQuote = query({
  args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    if (!checkAdminToken(token)) return { authorized: false, quotes: [] };
    const booking = await ctx.db.get(bookingId);
    if (!booking) return { authorized: true, quotes: [] };
    const now = Date.now();
    const rows = await ctx.db.query("rental_delivery_quotes").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(10);
    const active = booking.activeDeliveryQuoteId ? await ctx.db.get(booking.activeDeliveryQuoteId) : null;
    const owner = await accountForRental(ctx, booking);
    const [openOffers, lastClosed] = await Promise.all([
      owner && !active ? currentDeliveryOffers(ctx, bookingId, owner._id, now) : [],
      owner ? lastClosedDeliveryQuote(ctx, bookingId, owner._id, now) : null,
    ]);
    for (const quote of [active, ...openOffers].reverse()) {
      if (quote?.bookingId === bookingId && !rows.some(row => row._id === quote._id)) rows.unshift(quote);
    }
    const latestRequest = await latestDeliveryRequest(ctx, bookingId);
    const deliveryRequest = latestRequest && owner && latestRequest.accountId === owner._id ? {
      _id: latestRequest._id, status: latestRequest.status, requestedDeliveryLegs: latestRequest.requestedDeliveryLegs,
      requestedAddress: latestRequest.status === "approved" && latestRequest.requestedDeliveryLegs !== "collection_only"
        ? requestedRentalDeliveryAddress(latestRequest.detail) : undefined,
    } : null;
    return { authorized: true, serverNow: now, lastClosedStatus: lastClosed?.status === "awaiting_acceptance" ? "expired" as const : lastClosed?.status, collectionQuotesEnabled: process.env.RENTAL_COLLECTION_QUOTE_ENABLED === "true", deliveryRequest, quotes: rows.map(q => ({
      _id:q._id, deliveryLegs:q.deliveryLegs, amountPence:q.amountPence, baseAmountPence:q.baseAmountPence, discountPence:q.discountPence, membershipTier:q.membershipTier, status:q.status, expiresAt:q.expiresAt, checkoutExpiresAt:q.checkoutExpiresAt, acceptedAt:q.acceptedAt, paidAt:q.paidAt,
      recoveryNeeded: deliveryPaymentNeedsReview(q) || !!q.checkoutParams && (q.status === "creating_checkout" && !q.checkoutSessionId || q.status === "checkout_open" && !q.paymentUrl),
      paymentCheckAvailable: !!q.acceptedAt && !!q.checkoutParams && !!q.checkoutExpiresAt,
    })) };
  },
});

export function deliveryPaymentNeedsReview(quote: Pick<Doc<"rental_delivery_quotes">, "status" | "paymentReviewRequired" | "checkoutSessionId" | "checkoutParams" | "recoveryAutoCheckedAt">) {
  if (!["creating_checkout", "checkout_open"].includes(quote.status)) return false;
  return !!quote.paymentReviewRequired ||
    (quote.status === "creating_checkout" && !quote.checkoutSessionId && !!quote.checkoutParams && !!quote.recoveryAutoCheckedAt);
}

export async function gafferDeliveryQuoteStatus(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings"> | null | undefined, accountId: Id<"accounts">) {
  if (!booking) return { status: "none" as const };
  const now = Date.now();
  const active = booking.activeDeliveryQuoteId;
  const recorded = booking.deliveryQuoteId ? await ctx.db.get(booking.deliveryQuoteId) : null;
  if (booking.deliveryQuoteId && (!recorded || recorded.bookingId !== booking._id ||
      recorded.accountId !== accountId || !await confirmedDeliverySettlementReceipt(ctx, recorded))) {
    return { status: "review" as const };
  }
  const offers = active ? [] : await currentDeliveryOffers(ctx, booking._id, accountId, now);
  if (offers.length > 1) return { status: "quote_conflict" as const };
  const quote = active ? await ctx.db.get(active) : offers[0];
  if (!quote) {
    if (active) return { status: "unknown" as const };
    const last = await lastClosedDeliveryQuote(ctx, booking._id, accountId, now);
    if (last && (!recorded || last.createdAt > recorded.createdAt)) {
      if (last.status === "failed") return { status: "failed" as const };
      if (last.status === "expired" || last.status === "awaiting_acceptance") return { status: "expired" as const };
      if (last.status === "declined") return { status: "declined" as const };
    }
    return { status: recorded ? "settled" as const : "none" as const };
  }
  if (quote.bookingId !== booking._id || quote.accountId !== accountId) return { status: "unknown" as const };
  if (deliveryPaymentNeedsReview(quote)) return { status: "review" as const };
  const deadline = quote.status === "checkout_open" ? quote.checkoutExpiresAt ?? quote.expiresAt : quote.expiresAt;
  if (quote.status === "expired") return { status: "expired" as const };
  if (!Number.isSafeInteger(deadline)) return { status: "unknown" as const };
  if (deadline <= now) return { status: quote.status === "awaiting_acceptance" ? "expired" as const : "review" as const };
  try { await assertQuoteStillCurrent(ctx, booking, quote); } catch { return { status: "unknown" as const }; }
  if (quote.status === "awaiting_acceptance") return { status: "awaiting_acceptance" as const, quoteId: quote._id };
  if (quote.status === "creating_checkout") return { status: "preparing_payment" as const };
  if (quote.status === "checkout_open" && quote.checkoutSessionId && (quote.paymentUrl || quote.checkoutParams)) return { status: "open_payment" as const, quoteId: quote._id };
  return { status: "unknown" as const };
}

function currentDeliveryOffers(ctx: QueryCtx | MutationCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">, now: number) {
  return ctx.db.query("rental_delivery_quotes")
    .withIndex("by_booking_account_status_expiry", q => q.eq("bookingId", bookingId).eq("accountId", accountId)
      .eq("status", "awaiting_acceptance").gt("expiresAt", now)).take(2);
}

async function lastClosedDeliveryQuote(ctx: QueryCtx | MutationCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">, now: number) {
  const rows = await Promise.all((["failed", "expired", "declined", "awaiting_acceptance"] as const).map(status =>
    ctx.db.query("rental_delivery_quotes").withIndex("by_booking_account_status_expiry", q => {
      const byStatus = q.eq("bookingId", bookingId).eq("accountId", accountId).eq("status", status);
      return status === "awaiting_acceptance" ? byStatus.lte("expiresAt", now) : byStatus;
    }).order("desc").first(),
  ));
  return rows.filter(row => row != null).sort((a, b) => b.createdAt - a.createdAt)[0];
}

export async function savedDeliveryPaymentStatus(ctx: QueryCtx, booking: Doc<"bookings">, accountId: Id<"accounts">) {
  const active = booking.activeDeliveryQuoteId;
  const recorded = booking.deliveryQuoteId;
  const now = Date.now();
  const openOffers = active ? [] : await currentDeliveryOffers(ctx, booking._id, accountId, now);
  if (openOffers.length > 1) return { state: "review" as const };
  let quote = active ? await ctx.db.get(active) : openOffers[0];
  if (!active && !quote) {
    const [last, appliedQuote] = await Promise.all([
      lastClosedDeliveryQuote(ctx, booking._id, accountId, now),
      recorded ? ctx.db.get(recorded) : null,
    ]);
    if (recorded && (!appliedQuote || appliedQuote.bookingId !== booking._id || appliedQuote.accountId !== accountId))
      return { state: "review" as const };
    quote = last && (!appliedQuote || last.createdAt > appliedQuote.createdAt) ? last : appliedQuote;
  }
  if (!quote) return active || recorded ? { state: "review" as const } : { state: "none" as const };
  if (quote.bookingId !== booking._id || quote.accountId !== accountId ||
      !Number.isSafeInteger(quote.amountPence) || quote.amountPence < 0) return { state: "review" as const };
  const details = { legs: quote.deliveryLegs, amountPence: quote.amountPence };
  if (quote.status === "failed" || quote.status === "expired" || quote.status === "declined")
    return { ...details, state: quote.status };
  if (deliveryPaymentNeedsReview(quote)) return { ...details, state: "payment_review" as const };
  if (quote.status === "paid" && recorded === quote._id) {
    const expectedLegs = quote.deliveryLegs === "collection_only" ? "round_trip" : quote.deliveryLegs;
    if (!await confirmedDeliverySettlementReceipt(ctx, quote) ||
        booking.fulfilment !== "delivery" || booking.deliveryLegs !== expectedLegs) return { state: "review" as const };
    return { ...details, state: "applied" as const };
  }
  if (quote.status !== "awaiting_acceptance" && quote.status !== "creating_checkout" && quote.status !== "checkout_open") {
    return { state: "review" as const };
  }
  const deadline = quote.status === "checkout_open" ? quote.checkoutExpiresAt ?? quote.expiresAt : quote.expiresAt;
  if (!Number.isSafeInteger(deadline)) return { state: "review" as const };
  if (deadline <= now) return { ...details, state: quote.status === "awaiting_acceptance" ? "expired" as const : "deadline_passed" as const };
  if (quote.status === "checkout_open" && (!quote.checkoutSessionId || !(quote.paymentUrl || quote.checkoutParams))) {
    return { state: "review" as const };
  }
  try { await assertQuoteStillCurrent(ctx, booking, quote); } catch { return { state: "review" as const }; }
  return { ...details, state: quote.status };
}

export const customerQuote = query({
  args: { token: v.string(), id: v.id("rental_delivery_quotes"), bookingId: v.optional(v.id("bookings")), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, id, bookingId }) => {
    const account = await accountForToken(ctx, token);
    if (!account) return null;
    const quote = await ctx.db.get(id);
    if (!quote || quote.accountId !== account._id || (bookingId && quote.bookingId !== bookingId)) return null;
    const booking = await ownedBooking(ctx, account, quote.bookingId);
    // Historical quote text can contain a signed, exact meeting point. A
    // partially collected rental needs the same remaining-pickup fence as
    // the chat and handover views before returning that text to the renter.
    const actionReady = await renterRentalActionReadyWithSource(ctx, booking) &&
      !laterPickupBlocked(await laterPickupProjection(ctx, booking));
    const paidReceiptMissing = quote.status === "paid" && !await confirmedDeliverySettlementReceipt(ctx, quote);
    if (quote.status === "paid" && (!actionReady || booking.fulfilment !== "delivery" || booking.deliveryQuoteId !== quote._id)) {
      return { id: quote._id, status: "paid" as const, historical: true as const, ...(paidReceiptMissing ? { paymentReviewRequired: true } : {}), serverNow: Date.now() };
    }
    if (!actionReady) return null;
    let stale = false;
    if (["awaiting_acceptance", "creating_checkout", "checkout_open"].includes(quote.status)) {
      try { await assertQuoteStillCurrent(ctx, booking, quote); } catch { stale = true; }
    }
    const items = await Promise.all((booking.lineItems ?? []).map(async (line: any) => {
      const listing: any = line.listingId ? await ctx.db.get(line.listingId) : null;
      return {
        title: listing?.title ?? line.title ?? "Rental item",
        qty: Number.isSafeInteger(line.qty) && line.qty > 0 && line.qty <= 100 ? line.qty : null,
        start: line.start,
        end: line.end,
        pickupTime: line.pickupTime === undefined ? booking.pickupTime ?? null : line.pickupTime,
        returnTime: line.returnTime === undefined ? booking.returnTime ?? null : line.returnTime,
        imageSources: listingRentalImages(listing).slice(0, 4),
      };
    }));
    const paymentReviewRequired = paidReceiptMissing || deliveryPaymentNeedsReview(quote);
    return {
      id: quote._id,
      historical: false as const,
      bookingId: quote.bookingId,
      items,
      status: quote.status,
      stale,
      deliveryLegs: quote.deliveryLegs,
      deliveryAddress: quote.deliveryAddress,
      baseAmountPence: quote.baseAmountPence,
      discountPence: quote.discountPence,
      amountPence: quote.amountPence,
      membershipTier: quote.membershipTier,
      isStudioBenefit: quote.isStudioBenefit,
      termsVersion: quote.termsVersion,
      termsText: quote.termsText,
      expiresAt: quote.expiresAt,
      serverNow: Date.now(),
      hasPaymentSession: quote.status === "checkout_open" && !stale && !paymentReviewRequired && !!quote.checkoutSessionId && !!(quote.paymentUrl || quote.checkoutParams),
      paymentReviewRequired,
      checkoutExpiresAt: quote.checkoutExpiresAt,
      availableAccountCreditPence: await availableRentalCreditPence(ctx, account._id),
      useAccountCredit: !!quote.creditOptIn,
      creditAppliedPence: quote.creditAppliedPence ?? 0,
      cardDuePence: quote.cardDuePence ?? quote.amountPence,
      bookingStatus: booking.status,
    };
  },
});

export const markPaymentReview = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.checkoutSessionId !== sessionId || !quote.acceptedAt || !["creating_checkout", "checkout_open"].includes(quote.status)) return false;
    await ctx.db.patch(id, { paymentReviewRequired: true, updatedAt: Date.now() });
    return true;
  },
});

export const prepareQuote = internalMutation({
  args: {
    token: v.string(), expectedAccountId: v.optional(v.id("accounts")), bookingId: v.id("bookings"), expectedSourceAddress: v.optional(v.string()), requestId: v.string(), deliveryLegs,
    deliveryAddress: v.string(), postcode: v.string(), baseAmountPence: v.number(), discountPence: v.number(), amountPence: v.number(),
    membershipTier: v.optional(v.string()), benefitMonth: v.optional(v.string()), isStudioBenefit: v.boolean(), termsVersion: v.string(), termsText: v.string(), expectedFingerprint: v.string(),
    expectedDeliveryRequestSnapshot: v.union(v.string(), v.null()), expectedPriorDeliveryEvidence: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    if (!checkAdminToken(a.token)) throw Error("Unauthorized");
    if (!a.requestId.trim() || a.requestId.length > 100 || a.deliveryAddress.length > 300 ||
      !Number.isSafeInteger(a.baseAmountPence) || !Number.isSafeInteger(a.discountPence) || !Number.isSafeInteger(a.amountPence) || a.amountPence < 0 ||
      a.discountPence < 0 || a.baseAmountPence - a.discountPence !== a.amountPence || a.termsVersion !== deliveryQuoteTermsVersion(DELIVERY_TERMS_VERSION) || a.termsText !== deliveryQuoteTerms(DELIVERY_ACCEPTANCE_TEXT, a.deliveryLegs))
      throw Error("The delivery quote is incomplete or invalid.");
    const booking = await ctx.db.get(a.bookingId);
    if (!booking) throw Error("This rental changed while the delivery price was being calculated. Refresh and try again.");
    if (a.expectedSourceAddress !== undefined && (booking.address ?? "") !== a.expectedSourceAddress) throw Error("The selected rental changed. Refresh its delivery details and prepare a new quote.");
    const bookingFulfilment = booking.fulfilment;
    const account = await membershipRentalBenefitAccount(ctx, await accountForRental(ctx, booking));
    if (!account || a.expectedAccountId && account._id !== a.expectedAccountId || account.blockedAt != null) throw Error("The selected renter no longer owns this rental. Refresh the rental and prepare a new quote.");
    const existing = await existingQuoteForRetry(ctx, booking, account, a.requestId, a.deliveryLegs, a.deliveryAddress, a.postcode);
    if (existing) {
      const sameRequest = existing.accountId === account._id && existing.deliveryLegs === a.deliveryLegs &&
        existing.deliveryAddress === a.deliveryAddress.trim() && existing.postcode === a.postcode.trim().toUpperCase() &&
        existing.baseAmountPence === a.baseAmountPence && existing.discountPence === a.discountPence && existing.amountPence === a.amountPence &&
        existing.membershipTier === a.membershipTier && existing.benefitMonth === a.benefitMonth && existing.isStudioBenefit === a.isStudioBenefit &&
        existing.termsVersion === a.termsVersion && existing.termsText === a.termsText;
      if (!sameRequest) throw Error("This quote request ID was already used with different details. Create a fresh quote.");
      return existing;
    }
    await assertDeliveryRefundsResolved(ctx, booking._id);
    if (!deliveryAddressMatchesPostcode(a.deliveryAddress, a.postcode)) throw Error("The delivery quote is incomplete or invalid.");
    const collectionOnly = a.deliveryLegs === "collection_only";
    if (collectionOnly && (process.env.RENTAL_COLLECTION_QUOTE_ENABLED !== "true" || !a.expectedPriorDeliveryEvidence || await paidOneWayEvidence(ctx, booking, account) !== a.expectedPriorDeliveryEvidence || a.deliveryAddress.trim() !== booking.address))
      throw Error("The existing delivery needs checking before collection can be quoted.");
    if (hasUnconfirmedDeliveryHandover(booking, a.deliveryLegs))
      throw Error("Confirm the item handover times before preparing a delivery quote.");
    if (!await renterRentalActionReadyWithSource(ctx,booking) || (collectionOnly ? !collectionQuoteStatusEligible(booking) : booking.status !== "confirmed") || (collectionOnly ? bookingFulfilment !== "delivery" || booking.deliveryLegs !== "one_way" : bookingFulfilment !== "pickup" || booking.deliveryLegs) || hasBlockingRentalOperation(booking))
      throw Error("Only a paid, verified, confirmed rental with pickup selected can receive a delivery quote.");
    const latestRequest = await latestDeliveryRequest(ctx, booking._id);
    if (latestRequest && latestRequest.accountId !== account._id)
      throw Error("The renter’s delivery request does not match this rental. Review it before quoting.");
    if ((latestRequest?.snapshot ?? null) !== a.expectedDeliveryRequestSnapshot)
      throw Error("The renter's delivery request changed while the price was being calculated. Review it and create a fresh quote.");
    if ((collectionOnly && !latestRequest) || latestRequest && (latestRequest.status !== "approved" || latestRequest.requestedDeliveryLegs !== a.deliveryLegs))
      throw Error("Review the renter’s latest delivery request and quote its approved delivery type before sending a price.");
    if (rentalDeliveryBookingFingerprint(booking) !== a.expectedFingerprint) throw Error("This rental changed while the delivery price was being calculated. Refresh and try again.");
    const studioBenefitMonth = londonMonth();
    const studioBenefitAvailable = a.isStudioBenefit && a.benefitMonth === studioBenefitMonth
      ? await studioDeliveryAvailable(ctx, account, studioBenefitMonth)
      : false;
    const canonicalBenefit = membershipDeliveryBenefit(account, a.baseAmountPence, studioBenefitAvailable);
    if (a.membershipTier !== canonicalBenefit.membershipTier || a.discountPence !== canonicalBenefit.discountPence ||
      a.isStudioBenefit !== canonicalBenefit.isStudioBenefit || a.benefitMonth !== (canonicalBenefit.isStudioBenefit ? studioBenefitMonth : undefined))
      throw Error("The renter's delivery benefit changed. Refresh the quote before sending it.");
    const now = Date.now();
    const [offers, recentQuotes] = await Promise.all([
      currentDeliveryOffers(ctx, a.bookingId, account._id, now),
      ctx.db.query("rental_delivery_quotes").withIndex("by_booking", q => q.eq("bookingId", a.bookingId)).order("desc").take(50),
    ]);
    if (offers.length || recentQuotes.some(q => q.status === "awaiting_acceptance" && q.expiresAt > now ||
      q.status === "creating_checkout" && q.updatedAt > now - 5 * 60 * 1000 ||
      q.status === "checkout_open" && (q.checkoutExpiresAt ?? q.expiresAt) > now))
      throw Error("There is already an active delivery quote in this rental conversation.");
    const quoteId = await ctx.db.insert("rental_delivery_quotes", {
      bookingId: booking._id, accountId: account._id, requestId: a.requestId, deliveryLegs: a.deliveryLegs,
      deliveryAddress: a.deliveryAddress.trim(), postcode: a.postcode.trim().toUpperCase(), baseAmountPence: a.baseAmountPence,
      discountPence: a.discountPence, amountPence: a.amountPence, membershipTier: a.membershipTier, benefitMonth: a.benefitMonth,
      isStudioBenefit: a.isStudioBenefit, status: "awaiting_acceptance", termsVersion: a.termsVersion, termsText: a.termsText,
      bookingFingerprint: a.expectedFingerprint, priorDeliveryEvidence: a.expectedPriorDeliveryEvidence, deliveryRequestSnapshot: a.expectedDeliveryRequestSnapshot, createdAt: now, updatedAt: now, expiresAt: now + 24 * 60 * 60 * 1000,
    });
    const legs = a.deliveryLegs === "one_way" ? "One-way delivery" : collectionOnly ? "Return collection" : "Delivery and collection";
    const amount = (a.amountPence / 100).toFixed(2);
    const discount = a.discountPence ? ` A member saving of £${(a.discountPence / 100).toFixed(2)} is included.` : "";
    await postRentalMessage(ctx, {
      accountId: account._id,
      bookingId: booking._id,
      sender: "system",
      text: `${legs} quote: £${amount}.${discount} Review the delivery terms and accept this quote here before payment. ${collectionOnly ? "Your existing delivery and return arrangements stay unchanged until payment succeeds." : "Your rental remains collection-only until payment succeeds."}`,
      meta: { kind: "delivery_quote", quoteId },
    });
    return await ctx.db.get(quoteId);
  },
});

export const authorizePaymentUrl = internalMutation({
  args: { token: v.string(), id: v.id("rental_delivery_quotes"), sessionId: v.string(), url: v.string(), amountPence: v.number(), cardDuePence: v.number(), creditAppliedPence: v.number(), creditOptIn: v.boolean() },
  handler: async (ctx, args) => {
    const account = await accountForToken(ctx, args.token);
    const quote = await ctx.db.get(args.id);
    if (!account || !quote || quote.accountId !== account._id) throw Error("The payment status needs checking. Please contact the team.");
    const booking = await ownedBooking(ctx, account, quote.bookingId);
    await assertQuoteStillCurrent(ctx, booking, quote);
    await assertDeliveryRefundsResolved(ctx, booking._id);
    if (!supportsDeliveryQuoteTerms(DELIVERY_TERMS_VERSION, DELIVERY_ACCEPTANCE_TEXT, quote.termsVersion, quote.termsText, quote.deliveryLegs)) throw Error("The payment status needs checking. Please contact the team.");
    const url = activeDeliveryPaymentUrl(booking, quote, args.sessionId, args.url, Date.now());
    if (!url || quote.amountPence !== args.amountPence ||
        (quote.cardDuePence ?? quote.amountPence) !== args.cardDuePence || (quote.creditAppliedPence ?? 0) !== args.creditAppliedPence || !!quote.creditOptIn !== args.creditOptIn)
      throw Error("The payment status needs checking. Please contact the team.");
    if (quote.creditOptIn) {
      const reservation = await reservationForOperation(ctx, "delivery", String(quote._id));
      if (!reservation || reservation._id !== quote.creditReservationId || reservation.accountId !== account._id || reservation.bookingId !== booking._id || reservation.state !== "reserved" || reservation.amountPence !== args.creditAppliedPence || args.cardDuePence !== Math.max(0, args.amountPence - args.creditAppliedPence)) throw Error("The payment status needs checking. Please contact the team.");
    } else if (args.creditAppliedPence !== 0 || quote.creditReservationId || args.cardDuePence !== args.amountPence) throw Error("The payment status needs checking. Please contact the team.");
    return { url };
  },
});

export const accept = internalMutation({
  args: { token: v.string(), id: v.id("rental_delivery_quotes"), accepted: v.boolean(), useAccountCredit: v.optional(v.boolean()) },
  handler: async (ctx, { token, id, accepted, useAccountCredit }) => {
    const account = await accountForToken(ctx, token);
    if (!account || !accepted) throw Error("Please tick the delivery-terms box to continue.");
    const quote = await ctx.db.get(id);
    if (!quote || quote.accountId !== account._id) throw Error("This delivery quote is unavailable.");
    const booking = await ownedBooking(ctx, account, quote.bookingId);
    // Acceptance can be retried after the free delivery has already been
    // applied, when the booking no longer satisfies the pickup-only guard.
    // Return the original result without attempting to consume the benefit a
    // second time.
    if (quote.acceptedAt && quote.status === "paid") {
      if (!!quote.creditOptIn !== !!(useAccountCredit && quote.amountPence > 0)) throw Error("This delivery quote was accepted with a different account-credit choice.");
      if (booking.fulfilment !== "delivery" || booking.deliveryQuoteId !== quote._id) throw Error("The saved delivery quote no longer matches this rental. Contact the team before making changes.");
      return { ...quote, paymentReviewRequired: !await confirmedDeliverySettlementReceipt(ctx, quote) };
    }
    await assertQuoteStillCurrent(ctx, booking, quote);
    if (!supportsDeliveryQuoteTerms(DELIVERY_TERMS_VERSION, DELIVERY_ACCEPTANCE_TEXT, quote.termsVersion, quote.termsText, quote.deliveryLegs)) throw Error("The delivery terms have changed. Ask the team to prepare a fresh quote.");
    if (quote.acceptedAt) {
      if (!!quote.creditOptIn !== !!(useAccountCredit && quote.amountPence > 0)) throw Error("This delivery quote was accepted with a different account-credit choice.");
      if (deliveryPaymentNeedsReview(quote)) return { ...quote, paymentReviewRequired: true };
      if (quote.status === "checkout_open" && quote.checkoutSessionId && (quote.paymentUrl || quote.checkoutParams)) return quote;
      if (quote.expiresAt <= Date.now() || quote.status !== "creating_checkout") throw Error("This delivery quote has expired. Ask the team for a current quote.");
      return quote;
    }
    await assertDeliveryRefundsResolved(ctx, booking._id);
    if (quote.expiresAt <= Date.now() || quote.status !== "awaiting_acceptance") throw Error("This delivery quote has expired. Ask the team for a current quote.");
    if (quote.status !== "awaiting_acceptance") throw Error("This delivery quote is already being prepared. Please continue with its payment link.");
    if (!deliveryAddressMatchesPostcode(quote.deliveryAddress, quote.postcode)) throw Error("The delivery address needs review. Ask the team for a fresh quote.");
    if (booking.activeDeliveryQuoteId) throw Error("Another delivery payment is already being prepared for this rental.");
    const now = Date.now();
    const credit = useAccountCredit && quote.amountPence > 0
      ? await reserveRentalCredit(ctx, { accountId: account._id, bookingId: booking._id, operationType: "delivery", operationId: String(quote._id), requestedPence: quote.amountPence, expiresAt: quote.expiresAt })
      : null;
    if (useAccountCredit && quote.amountPence > 0 && !credit) throw Error("No account credit is currently available. Review the delivery total again.");
    const cardDuePence = Math.max(0, quote.amountPence - (credit?.amountPence ?? 0));
    await ctx.db.patch(booking._id, { activeDeliveryQuoteId: id });
    const acceptedPatch: any = { acceptedAt: now, status: cardDuePence === 0 ? "paid" : "creating_checkout", paidAt: cardDuePence === 0 ? now : undefined, updatedAt: now, creditOptIn: !!(useAccountCredit && quote.amountPence > 0), creditAppliedPence: credit?.amountPence ?? 0, cardDuePence, cardPaidPence: cardDuePence === 0 ? 0 : undefined, ...(credit ? { creditReservationId: credit._id } : {}) };
    await ctx.db.patch(id, acceptedPatch);
    if (cardDuePence === 0) {
      await applyDelivery(ctx, { ...quote, ...acceptedPatch }, booking, undefined);
      await postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system", text: quote.amountPence === 0 ? `Your delivery terms are accepted. ${quote.deliveryLegs === "collection_only" ? "Return collection" : "Delivery"} has been added at no extra charge.` : `Your ${quote.deliveryLegs === "collection_only" ? "return collection" : "delivery"} is confirmed. £${((credit?.amountPence ?? 0) / 100).toFixed(2)} account credit covered the quote; no card payment was due.`, meta: { kind: "delivery_paid", deliveryQuoteId: id } });
    }
    return { ...quote, ...acceptedPatch };
  },
});

export const decline = internalMutation({
  args: { token: v.string(), id: v.id("rental_delivery_quotes") },
  handler: async (ctx, { token, id }) => {
    const account = await accountForToken(ctx, token);
    const quote = await ctx.db.get(id);
    if (!account || !quote || quote.accountId !== account._id) throw Error("This delivery quote is unavailable.");
    const booking = await ownedBooking(ctx, account, quote.bookingId);
    if (quote.status === "declined") return quote;
    if (quote.status !== "awaiting_acceptance" || quote.acceptedAt != null) throw Error("This quote can no longer be declined here. Message the rental team for help.");
    await assertQuoteStillCurrent(ctx, booking, quote);
    const now = Date.now();
    await ctx.db.patch(id, { status: "declined", updatedAt: now });
    await postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system", text: "The delivery quote was declined. This quote made no changes to your rental. Check your latest rental details or message the team for another option.", meta: { kind: "delivery_quote_declined", deliveryQuoteId: id } });
    return { ...quote, status: "declined", updatedAt: now };
  },
});

async function applyDelivery(ctx: any, quote: any, booking: any, paymentIntentId?: string) {
  const current = await ctx.db.get(booking._id);
  if (!current || current.activeDeliveryQuoteId !== quote._id)
    throw Error("The rental changed before delivery could be confirmed. Contact the team; no delivery status was changed.");
  await assertQuoteStillCurrent(ctx, current, quote);
  if (quote.isStudioBenefit) {
    const account = await ctx.db.get(quote.accountId);
    if (quote.membershipTier !== "studio" || quote.amountPence !== 0 || quote.discountPence !== quote.baseAmountPence ||
      !quote.benefitMonth || quote.benefitMonth !== londonMonth(Date.now()) ||
      !await studioDeliveryAvailable(ctx, account, quote.benefitMonth)) {
      throw Error("The monthly Studio delivery benefit is no longer available. Ask the team to prepare a fresh quote.");
    }
  }
  const creditAppliedPence=quote.creditAppliedPence??0,cardDuePence=quote.cardDuePence??quote.amountPence;
  if(quote.creditOptIn){
    const reservation=await reservationForOperation(ctx,"delivery",String(quote._id));
    if(!reservation||reservation._id!==quote.creditReservationId||reservation.accountId!==quote.accountId||reservation.bookingId!==quote.bookingId||reservation.amountPence!==creditAppliedPence||!["reserved","consumed"].includes(reservation.state)||cardDuePence!==Math.max(0,quote.amountPence-creditAppliedPence))throw Error("The delivery account-credit reservation no longer matches its accepted quote.");
  }else if(creditAppliedPence!==0||quote.creditReservationId||cardDuePence!==quote.amountPence)throw Error("The delivery payment allocation changed after acceptance.");
  if((cardDuePence===0&&paymentIntentId)||(cardDuePence>0&&!paymentIntentId))throw Error("The delivery card payment does not match the accepted balance.");
  if(quote.creditOptIn)await consumeRentalCredit(ctx,"delivery",String(quote._id));
  const amount = quote.amountPence / 100;
  const patch: any = {
    fulfilment: "delivery", deliveryLegs: quote.deliveryLegs === "collection_only" ? "round_trip" : quote.deliveryLegs, deliveryQuoteId: quote._id,
    activeDeliveryQuoteId: undefined,
    deliveryFee: Math.round((current.deliveryFee + amount) * 100) / 100,
    total: Math.round((current.total + amount) * 100) / 100,
  };
  if (quote.isStudioBenefit) {
    patch.deliveryBenefitAccountId = quote.accountId;
    patch.deliveryBenefitMonth = quote.benefitMonth;
    patch.deliveryBenefitConsumed = true;
  }
  if (quote.deliveryAddress !== current.address) {
    if (current.billingAddress == null && current.address != null) patch.billingAddress = current.address;
    patch.address = quote.deliveryAddress;
  }
  const previousConfirmationSchedule = verificationConfirmationSchedule(current);
  await ctx.db.patch(current._id, patch);
  await refreshConfirmationAfterFulfilmentChange(ctx, current._id, previousConfirmationSchedule);
  if (paymentIntentId) await ctx.db.patch(quote._id, { paymentIntentId });
  await ctx.db.patch(quote._id, { status: "paid", cardPaidPence: cardDuePence, paidAt: quote.paidAt ?? Date.now(), updatedAt: Date.now() });
  await queueRmv2Sync(ctx, current._id);
  const existingReceipt = await ctx.db.query("rental_delivery_receipts").withIndex("by_quote", (q: any) => q.eq("quoteId", quote._id)).unique();
  if (existingReceipt) throw Error("A delivery receipt already exists for this quote.");
  const account = await ctx.db.get(quote.accountId);
  const receiptId = await ctx.db.insert("rental_delivery_receipts", {
    quoteId: quote._id, bookingId: current._id, accountId: quote.accountId,
    recipientEmail: account?.email ?? current.guestEmail, issuedAt: Date.now(),
    ...(typeof current.invoiceSnapshot?.number === "string" && current.invoiceSnapshot.number.trim() ? { originalInvoiceNumber: current.invoiceSnapshot.number } : {}),
    deliveryLegs: quote.deliveryLegs, amountPence: quote.amountPence, cardPaidPence: cardDuePence,
    creditAppliedPence, emailState: "pending", lastAttemptAt: 0,
  });
  await ctx.scheduler.runAfter(0, (internal as any).invoice.deliveryAdjustmentEmail, { receiptId });
  return { bookingId: current._id, amountPence: quote.amountPence };
}

export const bindSession = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string(), url: v.string(), sessionParams: v.string() },
  handler: async (ctx, a) => {
    const paymentUrl = approvedStripeCheckoutUrl(a.url, a.sessionId);
    if (!paymentUrl) throw Error("The delivery payment link does not match its Stripe Checkout session.");
    const quote = await ctx.db.get(a.id);
    if (!quote || !quote.acceptedAt || (quote.cardDuePence ?? quote.amountPence) <= 0 || !["creating_checkout", "checkout_open"].includes(quote.status)) throw Error("This delivery payment request is no longer available.");
    if (quote.checkoutSessionId && quote.checkoutSessionId !== a.sessionId) throw Error("A different delivery payment is already attached to this quote.");
    const booking = await ctx.db.get(quote.bookingId);
    await assertQuoteStillCurrent(ctx, booking, quote);
    const sessionParams=JSON.parse(a.sessionParams);
    const cardDuePence=quote.cardDuePence??quote.amountPence;
    if(sessionParams.line_items?.length!==1||sessionParams.line_items[0]?.price_data?.unit_amount!==cardDuePence||sessionParams.metadata?.rentalDeliveryQuoteId!==String(quote._id)||quote.creditOptIn&&(sessionParams.metadata?.cardDuePence!==String(cardDuePence)||sessionParams.metadata?.creditAppliedPence!==String(quote.creditAppliedPence??0)))throw Error("The delivery payment session does not match the accepted account-credit balance.");
    if (quote.paymentUrl && quote.checkoutSessionId) return quote;
    await ctx.db.patch(a.id, { checkoutSessionId: a.sessionId, paymentUrl: a.url, checkoutParams: a.sessionParams, status: "checkout_open", updatedAt: Date.now() });
    const msgId = await postRentalMessage(ctx, {
      accountId: quote.accountId,
      bookingId: quote.bookingId,
      sender: "system",
      text: `Your accepted delivery quote is ready to pay. Delivery remains unconfirmed until Stripe confirms payment.`,
      meta: { kind: "paylink", deliveryQuoteId: quote._id, url: a.url, amount: (cardDuePence / 100).toFixed(2), grossAmount:(quote.amountPence/100).toFixed(2),creditAppliedPence:quote.creditAppliedPence??0, title: "Delivery" },
    });
    await ctx.db.patch(a.id, { paymentMessageId: msgId });
    return await ctx.db.get(a.id);
  },
});

export const bindRecoveredSession = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const quote = await ctx.db.get(id);
    if (!quote || !quote.acceptedAt || !quote.checkoutParams || !sessionId.startsWith("cs_")) throw Error("Delivery recovery is unavailable.");
    if (quote.checkoutSessionId) {
      if (quote.checkoutSessionId !== sessionId) throw Error("A different delivery payment is already attached.");
      return;
    }
    if (quote.status !== "creating_checkout") throw Error("This delivery payment is no longer awaiting recovery.");
    await ctx.db.patch(id, { checkoutSessionId: sessionId, status: "checkout_open", updatedAt: Date.now() });
  },
});

export const markRecoveryNeedsReview = internalMutation({
  args: { id: v.id("rental_delivery_quotes") },
  handler: async (ctx, { id }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.status !== "creating_checkout" || quote.checkoutSessionId || !quote.checkoutParams) return;
    const now = Date.now();
    await ctx.db.patch(id, { recoveryAutoCheckedAt: now, updatedAt: now });
  },
});

export const rotateOpenReconcile = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.status !== "checkout_open" || quote.checkoutSessionId !== sessionId) return false;
    await ctx.db.patch(id, { updatedAt: Date.now() });
    return true;
  },
});

export const rotateCreatingReconcile = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), updatedAt: v.number(), checkoutParams: v.string() },
  handler: async (ctx, { id, updatedAt, checkoutParams }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.status !== "creating_checkout" || quote.checkoutSessionId || quote.recoveryAutoCheckedAt || quote.updatedAt !== updatedAt || quote.checkoutParams !== checkoutParams) return false;
    await ctx.db.patch(id, { updatedAt: Date.now() });
    return true;
  },
});

export const prepareCheckout = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), params: v.string(), expiresAt: v.number() },
  handler: async (ctx, { id, params, expiresAt }) => {
    const quote = await ctx.db.get(id);
    if (!quote || !quote.acceptedAt || (quote.cardDuePence ?? quote.amountPence) <= 0 || quote.status !== "creating_checkout") throw Error("This delivery payment is no longer available.");
    const booking = await ctx.db.get(quote.bookingId);
    await assertQuoteStillCurrent(ctx, booking, quote);
    if (quote.checkoutParams) {
      const prepared=JSON.parse(quote.checkoutParams),cardDuePence=quote.cardDuePence??quote.amountPence;
      if(prepared.line_items?.length!==1||prepared.line_items[0]?.price_data?.unit_amount!==cardDuePence||prepared.metadata?.rentalDeliveryQuoteId!==String(quote._id)||quote.creditOptIn&&(prepared.metadata?.cardDuePence!==String(cardDuePence)||prepared.metadata?.creditAppliedPence!==String(quote.creditAppliedPence??0)))throw Error("The prepared delivery payment no longer matches its accepted account-credit balance.");
      return quote;
    }
    const proposed=JSON.parse(params),cardDuePence=quote.cardDuePence??quote.amountPence;
    if(proposed.line_items?.length!==1||proposed.line_items[0]?.price_data?.unit_amount!==cardDuePence||proposed.metadata?.rentalDeliveryQuoteId!==String(quote._id)||quote.creditOptIn&&(proposed.metadata?.cardDuePence!==String(cardDuePence)||proposed.metadata?.creditAppliedPence!==String(quote.creditAppliedPence??0)))throw Error("The delivery payment does not match its accepted account-credit balance.");
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 60 * 60 * 1000 || params.length > 12000) throw Error("The delivery checkout request expired. Please retry.");
    await ctx.db.patch(id, { checkoutParams: params, checkoutExpiresAt: expiresAt, updatedAt: Date.now() });
    return await ctx.db.get(id);
  },
});

export const markPaid = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string(), paymentIntentId: v.optional(v.string()), amountPence: v.number() },
  handler: async (ctx, a) => {
    const quote = await ctx.db.get(a.id);
    if (!quote) throw Error("Delivery quote not found.");
    if (!/^pi_[A-Za-z0-9_]+$/.test(a.paymentIntentId ?? "")) throw Error("The delivery payment does not match the accepted quote.");
    if (quote.status === "paid") {
      if (quote.checkoutSessionId !== a.sessionId || !quote.acceptedAt || a.amountPence !== (quote.cardPaidPence ?? quote.cardDuePence ?? quote.amountPence) || a.amountPence <= 0 || !a.paymentIntentId || quote.paymentIntentId !== a.paymentIntentId)
        throw Error("The delivery payment does not match the accepted quote.");
      if (!await confirmedDeliverySettlementReceipt(ctx, quote)) throw Error("The delivery payment has no matching settlement receipt.");
      return { bookingId: quote.bookingId, paid: true, already: true };
    }
    if (quote.checkoutSessionId !== a.sessionId || !quote.acceptedAt || a.amountPence !== (quote.cardDuePence??quote.amountPence) || (quote.cardDuePence??quote.amountPence) <= 0) throw Error("The delivery payment does not match the accepted quote.");
    const booking = await ctx.db.get(quote.bookingId);
    if (!booking) throw Error("The rental no longer exists.");
    const result = await applyDelivery(ctx, quote, booking, a.paymentIntentId);
    const account = await ctx.db.get(quote.accountId);
    if (account) await postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system", text: quote.deliveryLegs === "one_way" ? "Delivery payment received. One-way delivery is confirmed. Return the equipment at the agreed time in Trafalgar Square; your rental details show the meeting point when ready." : quote.deliveryLegs === "collection_only" ? "Payment received. Courier return collection is now confirmed; your existing delivery is unchanged." : "Delivery payment received. Delivery and courier collection are now confirmed for this rental.", meta: { kind: "delivery_paid", deliveryQuoteId: quote._id } });
    return { ...result, paid: true, already: false };
  },
});

async function releaseDeliveryCredit(ctx: any, quote: any) {
  const reservation=await reservationForOperation(ctx,"delivery",String(quote._id));
  if(quote.creditOptIn&&(!reservation||reservation._id!==quote.creditReservationId||reservation.bookingId!==quote.bookingId||reservation.accountId!==quote.accountId||reservation.amountPence!==quote.creditAppliedPence))throw Error("The delivery account-credit reservation no longer matches its accepted quote.");
  if(!quote.creditOptIn&&(reservation||quote.creditReservationId||(quote.creditAppliedPence??0)!==0))throw Error("The delivery payment allocation changed after acceptance.");
  await releaseRentalCredit(ctx,"delivery",String(quote._id));
}

export const markFailed = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.string(), evidence: v.object({paymentIntentId:v.string(),amountPence:v.number(),checkedAt:v.number()}) },
  handler: async (ctx, { id, sessionId, evidence }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.checkoutSessionId !== sessionId || quote.status !== "checkout_open") return false;
    if (!evidence.paymentIntentId.startsWith("pi_") || evidence.amountPence !== (quote.cardDuePence ?? quote.amountPence) || !Number.isSafeInteger(evidence.checkedAt) || evidence.checkedAt <= 0 || evidence.checkedAt > Date.now() + 60000) throw Error("The failed delivery payment evidence does not match the quote.");
    await releaseDeliveryCredit(ctx,quote);
    await ctx.db.patch(id, { status: "failed", updatedAt: Date.now() });
    const booking = await ctx.db.get(quote.bookingId);
    if (booking?.activeDeliveryQuoteId === id) await ctx.db.patch(booking._id, { activeDeliveryQuoteId: undefined });
    return true;
  },
});

export const expire = internalMutation({
  args: { id: v.id("rental_delivery_quotes"), sessionId: v.optional(v.string()) },
  handler: async (ctx, { id, sessionId }) => {
    const quote = await ctx.db.get(id);
    if (!quote || quote.paymentIntentId || !["awaiting_acceptance", "creating_checkout", "checkout_open"].includes(quote.status) || (quote.checkoutSessionId ?? undefined) !== sessionId) return false;
    if (quote.status === "creating_checkout" && quote.checkoutParams && !quote.checkoutSessionId) throw Error("The delivery payment needs provider reconciliation before this quote can be closed.");
    await releaseDeliveryCredit(ctx,quote);
    await ctx.db.patch(id, { status: "expired", updatedAt: Date.now() });
    const booking = await ctx.db.get(quote.bookingId);
    if (booking?.activeDeliveryQuoteId === id) await ctx.db.patch(booking._id, { activeDeliveryQuoteId: undefined });
    return true;
  },
});

export const pendingReconcile = internalQuery({
  args: {},
  handler: async ctx => {
    const open = await ctx.db.query("rental_delivery_quotes").withIndex("by_status_updated", q => q.eq("status", "checkout_open")).order("asc").take(100);
    const creating = await ctx.db.query("rental_delivery_quotes").withIndex("by_status_recovery_updated", q => q.eq("status", "creating_checkout").eq("recoveryAutoCheckedAt", undefined)).order("asc").take(100);
    const accepting = await ctx.db.query("rental_delivery_quotes").withIndex("by_status_updated", q => q.eq("status", "awaiting_acceptance")).order("asc").take(100);
    return [...open, ...creating.filter(q => q.updatedAt < Date.now() - 5 * 60 * 1000), ...accepting.filter(q => q.expiresAt <= Date.now())]
      .sort((a,b) => a.updatedAt - b.updatedAt).slice(0, 100);
  },
});

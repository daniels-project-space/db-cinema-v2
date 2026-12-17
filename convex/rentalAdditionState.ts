import { hasCashDepositPolicy, ASSESSMENT_SECURITY_POLICY_VERSION, isSetupIntentSecurityPolicy, cardLimitForPolicy, depositForBookingPolicy } from "../shared/rentalSecurity";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { assertSameAdditionRequest } from "./lib/additionRequestIdentity";
import { equipmentEnquiryCanQuote, equipmentEnquiryDatesCurrent, equipmentEnquiryForBooking, equipmentEnquiryPickupCovered, equipmentEnquiryRequestId } from "./lib/equipmentEnquiry";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import {canDeferAdditionSecurity} from "../shared/pickupSecurity";
import {schedulePickupHold} from "./pickupSecurity";
import { allocateSaving, tierByKey, weekendDays } from "../shared/membership";
import { assertMinimumRentalDays } from "../shared/rentalDuration";
import { bestBenefit, memberRentalBenefitCandidates } from "../shared/rentalBenefits";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { internalMutation as fencedInternalMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { additionCheckoutExpiresAt, additionCreditChoiceAvailable } from "../shared/additionCreditDeadline";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { queueRevenueEvidenceSync } from "./lib/rentalRevenueSync";
import type { Doc, Id } from "./_generated/dataModel";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { assertRenterExposure, replacementValues } from "./lib/rentalExposure";
import { replacementValueForLine } from "../shared/replacementValueSnapshot";
import { assertRentalInventory } from "./lib/rentalInventory";
import { assertFreshSharedStock } from "./lib/shared_stock_sync";

import { assertRentalAllocation, stockAllocationFingerprint } from "./lib/rentalAllocation";
import { recordPaidCheckoutReceiptInTransaction } from "./bookings";
import { draftReplacementNeedsCreditReview } from "./lib/rentalDraftCredit";
import { buildDraftFundingPlan } from "./lib/draftFundingValidation";
import { creditReservationsFit } from "./lib/checkoutCredit";
import { bookingStockLines } from "../shared/rentalWindow";
import { buildRentalAdditionInvoice, type RentalAdditionInvoiceSummary } from "../shared/rentalAdditionInvoice";
import { stockWindow } from "./lib/stockWindows";
import { loadBookingProjection } from "./rmv2_sync";
import { paidPendingStockItems } from "./lib/paidPendingStockItems";
import type { StockRequest } from "./lib/sharedStockTransport";
import { accountForRental, rentalOwnedByAccount } from "./lib/rentalAccount";
import {
  accountForToken,
  ownedBooking,
  postRentalMessage,
} from "./lib/rentalChat";
import { quote } from "./lib/pricing";
import {assertScaledEquipmentChangeConsent,isSavedCardRental,savedCardConsentText,securityAmendmentConsentText, securityAmendmentTermsSnapshot} from "../shared/savedCardSecurity";
import { securityForPolicy,REFUNDABLE_DEPOSIT_POLICY_VERSION,savedCardChargeLimit } from "../shared/rentalSecurity";
import { rentalControlsSnapshot } from "./lib/rentalControlsSnapshot";
import { reservedBookingLineIdentities, withNewBookingLineIdentity } from "./lib/bookingLineIdentity";
import { listingRentalImages } from "./lib/catalogImages";
import { rentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { availableRentalCreditPence,reserveRentalCredit,consumeRentalCredit,releaseRentalCredit,reservationForOperation } from "./lib/rentalCreditFunding";
import { queueOwnerNotification } from "./lib/adminPush";
import { weekendCapAfterSaving, weekendCapRemainingPence } from "./lib/weekendBenefitLedger";
import { renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { verificationValidUntil } from "../shared/verificationPickupValidity";
import { londonStartOfDay } from "../src/lib/cancellationPolicy";

async function assertFreshAdditionInventory(ctx: any, lines: any[], bookingId: any) {
  await assertFreshSharedStock(ctx);
  await assertRentalInventory(ctx, lines, bookingId);
}

async function draftFundingPreflight(ctx:any,booking:any,addition:any,receipt?:any){
  const toPence=(value:any)=>{
    if(typeof value!=="number"||!Number.isFinite(value)||value<0||!Number.isSafeInteger(Math.round(value*100))||Math.abs(value*100-Math.round(value*100))>1e-7)throw Error("The replacement rental amount needs reconciliation.");
    return Math.round(value*100);
  };
  if(!addition?.draftReplacement||!booking||booking.status!=="pending_payment"||addition.bookingId!==booking._id||booking.activeAdditionId!==addition._id||booking.paidConfirmedAt||booking.checkoutCreditState&&booking.checkoutCreditState!=="unspent")throw Error("The replacement checkout is no longer available.");
  if(toPence(booking.total)!==toPence(addition.baseTotal)||toPence(booking.depositAmount)!==toPence(addition.baseSecurity))throw Error("The original checkout amount changed. Refresh the replacement quote.");
  const reservation=addition.creditOptIn?await reservationForOperation(ctx,"addition",String(addition._id)):null;
  if(draftReplacementNeedsCreditReview(booking,addition)){
    if(!booking.accountId)throw Error("An account is required to reconcile saved rental credit.");
    const account=await ctx.db.get(booking.accountId);
    if(!account)throw Error("The account holding this rental credit is unavailable.");
    const ids=[...new Set([...(booking.creditAllocations??[]).map((row:any)=>String(row.creditId)),...(reservation?.allocations??[]).map((row:any)=>String(row.creditId))])];
    if(ids.length>100)throw Error("Too many credit sources need reconciliation before checkout.");
    const credits=await Promise.all(ids.map(id=>ctx.db.get(ctx.db.normalizeId("credits",id))));
    const membershipGrant=booking.membershipCreditGrantId?await ctx.db.get(booking.membershipCreditGrantId):null;
    const plan=buildDraftFundingPlan({booking,addition,reservation,credits:credits.filter(Boolean),membershipGrant,receipt},{requireReceipt:!!receipt});
    if(!plan.canonicalSourceCompatible||!plan.canonicalLineCompatible)throw Error("The saved item-by-item credit allocation cannot be preserved safely for this replacement checkout.");
    if(!await creditReservationsFit(ctx,account,ids,booking))throw Error("Another checkout or rental update is using part of this credit. Refresh the amount before continuing.");
    if(addition.cardDuePence!==undefined&&addition.cardDuePence!==plan.duePence)throw Error("The replacement payment total changed. Refresh the amount before continuing.");
    return {duePence:plan.duePence,creditAppliedPence:plan.additionCreditPence,plan};
  }
  if(reservation||addition.creditReservationId||(addition.creditAppliedPence??0)!==0||booking.creditAllocations?.length||booking.checkoutLineCreditSources?.length||booking.creditApplied||booking.membershipCreditApplied)
    throw Error("The replacement checkout funding needs reconciliation.");
  const duePence=toPence(booking.total)+toPence(addition.lineTotal)+toPence(addition.securityCharge)+toPence(addition.membershipFee??0);
  if(addition.cardDuePence!==undefined&&addition.cardDuePence!==duePence)throw Error("The replacement payment total changed. Refresh the amount before continuing.");
  return {duePence,creditAppliedPence:0,plan:null};
}

export function additionAcceptanceSnapshot(addition: any, booking: any): string | null {
  const values = [addition.start, addition.end, addition.qty, addition.lineTotal, addition.securityCharge, addition.baseTotal ?? 0, addition.membershipFee ?? 0];
  if (!addition.listingId || !addition.title || values.some(value => typeof value !== "number" || !Number.isFinite(value)) || addition.start > addition.end || !Number.isSafeInteger(addition.qty) || addition.qty < 1 || values.slice(3).some(value => value < 0)) return null;
  return JSON.stringify([1, String(addition._id), String(addition.bookingId), String(addition.listingId), addition.title, ...values, booking.pickupTime ?? null, booking.returnTime ?? null, !!addition.draftReplacement, !!addition.complimentary, addition.securityPolicyVersion ?? null, addition.proposedSavedCardLimit ?? null, addition.baseSecurity ?? null, addition.priorSavedCardLimit ?? null]);
}

export function additionQuoteAcceptanceEnabled(addition: Pick<Doc<"rental_additions">, "enquiryMessageId">) {
  return !!addition.enquiryMessageId || process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED === "true";
}

export function additionSecurityConsentCurrent(addition: Doc<"rental_additions">, booking: Doc<"bookings">) {
  if (!hasCashDepositPolicy(addition.securityPolicyVersion) && !hasCashDepositPolicy(booking.securityPolicyVersion)) return true;
  if (addition.securityPolicyVersion !== booking.securityPolicyVersion ||
      !addition.customerAcceptedAt || !addition.customerAccountId || addition.customerAccountId !== booking.accountId ||
      addition.baseSecurity !== booking.depositAmount || addition.priorSavedCardLimit !== booking.savedCardLimit ||
      typeof addition.proposedSavedCardLimit !== "number" || typeof booking.savedCardLimit !== "number") return false;
  try {
    return addition.customerConsentText === securityAmendmentConsentText(
      addition.proposedSavedCardLimit, booking.depositAmount + addition.securityCharge,
      booking.savedCardLimit, booking.depositAmount, booking.securityPolicyVersion,
    );
  } catch {
    return false;
  }
}
function assertAdditionSecurityConsent(addition: Doc<"rental_additions">, booking: Doc<"bookings">) {
  if (!additionSecurityConsentCurrent(addition,booking)) throw new ConvexError({
    code:"ADDITION_SECURITY_CHANGED",message:"The renter must accept this equipment security update first.",
  });
}

export function assertAdditionQuoteAccepted(addition: any, booking: any) {
  if (!additionQuoteAcceptanceEnabled(addition)) return;
  const snapshot = additionAcceptanceSnapshot(addition, booking);
  if (!snapshot || !addition.quoteAcceptance || addition.quoteAcceptance.snapshot !== snapshot) throw Error("The renter must confirm the current equipment quote first.");
}

export const acceptAdditionQuote = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), additionId: v.id("rental_additions"), expectedSnapshot: v.string(), confirmed: v.boolean() },
  handler: async (ctx, args) => {
    const account = await accountForToken(ctx, args.token, true);
    if (!account || !args.confirmed) throw Error("Sign in and confirm the equipment quote.");
    const booking = await ownedBooking(ctx, account, args.bookingId);
    const addition = await ctx.db.get(args.additionId);
    if (addition && !additionQuoteAcceptanceEnabled(addition)) throw Error("Equipment quote acceptance is unavailable.");
    if (!addition || (addition.enquiryMessageId && !await equipmentEnquiryCanQuote(ctx, booking, addition.start)) || addition.bookingId !== booking._id || booking.activeAdditionId !== addition._id || addition.withdrawalRequestedAt || !["prepared", "awaiting_acceptance", "awaiting_payment"].includes(addition.status) || addition.createdAt + 23 * 3600000 <= Date.now() || !await rentalVerificationSourceAllowed(ctx, booking)) throw Error("This equipment quote is no longer available.");
    if (addition.recoveryNeedsReview) throw Error("The team is checking the payment for this equipment update.");
    if (!await additionPickupReady(ctx, booking, addition)) throw Error(additionPickupVerificationMessage);
    const snapshot = additionAcceptanceSnapshot(addition, booking);
    if (!snapshot || snapshot !== args.expectedSnapshot) throw Error("The equipment quote changed. Review it again.");
    if (addition.quoteAcceptance) {
      if (addition.quoteAcceptance.snapshot !== snapshot || addition.quoteAcceptance.accountId !== account._id) throw Error("The recorded quote acceptance does not match this proposal.");
      return { accepted: true };
    }
    await ctx.db.patch(addition._id, { quoteAcceptance: { version: 1, snapshot, accountId: account._id, acceptedAt: Date.now() } });
    return { accepted: true };
  },
});

async function note(ctx: any, b: any, text: string, meta?: any) {
  const a = await accountForRental(ctx, b);
  if (a)
    await postRentalMessage(ctx, {
      accountId: a._id,
      bookingId: b._id,
      sender: "system",
      text,
      meta,
    });
}
const additionPickupVerificationMessage = "Didit verification must cover the requested pickup. Check the pickup time and verification before continuing.";

async function additionPickupReady(
  ctx: QueryCtx,
  booking: Doc<"bookings">,
  addition: { start: number; draftReplacement?: boolean },
) {
  if (addition.draftReplacement && booking.status === "pending_payment") return true;
  return await renterRentalActionReadyWithSource(ctx, booking) &&
    (verificationValidUntil(booking) ?? 0) > Date.now() &&
    equipmentEnquiryPickupCovered(booking, addition.start);
}

export const context = internalQuery({
  args: { id: v.id("rental_additions") },
  handler: async (ctx, { id }) => {
    const addition = await ctx.db.get(id);
    if (!addition) return null;
    const membershipCheckout = addition.membershipCheckoutId ? await ctx.db.get(addition.membershipCheckoutId) : null;
    const booking = await ctx.db.get(addition.bookingId);
    return { addition, booking, membershipCheckout,
      pickupReady: !!booking && await additionPickupReady(ctx, booking, addition),
      enquiryReady: !addition.enquiryMessageId || !!booking && await equipmentEnquiryCanQuote(ctx, booking, addition.start),
      membershipAccount: membershipCheckout ? await ctx.db.get(membershipCheckout.accountId) : null };
  },
});

function matchesStripeSuccess(
  addition: Doc<"rental_additions"> | null,
  evidence: { bookingId: string; paymentIntentId: string; amountPence: number; creditPence: number; succeededAt: number },
): addition is Doc<"rental_additions"> {
  return !!addition && String(addition.bookingId) === evidence.bookingId &&
    !addition.draftReplacement && !addition.membershipCheckoutId &&
    Number.isSafeInteger(evidence.amountPence) && evidence.amountPence > 0 &&
    addition.cardDuePence === evidence.amountPence &&
    (addition.creditAppliedPence ?? 0) === evidence.creditPence &&
    (!addition.paymentIntentId || addition.paymentIntentId === evidence.paymentIntentId) &&
    (addition.cardPaidPence === undefined || addition.cardPaidPence === evidence.amountPence) &&
    Number.isSafeInteger(evidence.succeededAt) && evidence.succeededAt % 1000 === 0 &&
    evidence.succeededAt >= Math.floor(addition.createdAt / 1000) * 1000 &&
    evidence.succeededAt <= Date.now() + 60_000;
}

const stripeSuccessFields = {
  bookingId: v.string(), paymentIntentId: v.string(), amountPence: v.number(),
  creditPence: v.number(), succeededAt: v.number(),
};

export const stripeSuccessReceiptTarget = internalQuery({
  args: { additionId: v.string(), ...stripeSuccessFields },
  handler: async (ctx, evidence) => {
    const id = ctx.db.normalizeId("rental_additions", evidence.additionId);
    const addition = id ? await ctx.db.get(id) : null;
    if (!matchesStripeSuccess(addition, evidence)) return null;
    const receipt = await ctx.db.query("rental_addition_payment_receipts")
      .withIndex("by_addition", q => q.eq("additionId", addition._id)).unique();
    return { addition, recorded: receipt !== null };
  },
});

export const recordStripeSuccessReceipt = internalMutation({
  args: {
    additionId: v.id("rental_additions"), ...stripeSuccessFields,
    sessionId: v.string(), eventId: v.string(), livemode: v.boolean(),
  },
  handler: async (ctx, evidence) => {
    const addition = await ctx.db.get(evidence.additionId);
    if (!matchesStripeSuccess(addition, evidence) || addition.sessionId !== evidence.sessionId) return false;
    const existing = await ctx.db.query("rental_addition_payment_receipts")
      .withIndex("by_addition", q => q.eq("additionId", addition._id)).unique();
    if (existing) return existing.eventId === evidence.eventId &&
      existing.paymentIntentId === evidence.paymentIntentId && existing.succeededAt === evidence.succeededAt &&
      existing.sessionId === evidence.sessionId && existing.amountPence === evidence.amountPence &&
      existing.livemode === evidence.livemode;
    const alreadyLinked = await ctx.db.query("rental_addition_payment_receipts")
      .withIndex("by_payment_intent", q => q.eq("paymentIntentId", evidence.paymentIntentId)).first();
    if (alreadyLinked) return false;
    await ctx.db.insert("rental_addition_payment_receipts", {
      additionId: addition._id, bookingId: addition.bookingId, sessionId: evidence.sessionId,
      paymentIntentId: evidence.paymentIntentId, eventId: evidence.eventId, amountPence: evidence.amountPence,
      succeededAt: evidence.succeededAt, currency: "GBP", livemode: evidence.livemode,
    });
    if (addition.status === "applied") await queueRevenueEvidenceSync(ctx, addition.bookingId);
    return true;
  },
});
export const existing = internalQuery({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) =>
    ctx.db
      .query("rental_additions")
      .withIndex("by_request", (q) => q.eq("requestId", requestId))
      .first(),
});
export const list = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) return [];
    const booking = await ctx.db.get(bookingId);
    const rows = await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", bookingId)).collect();
    return Promise.all(rows.map(async ({ securityCreationParams: _privateParams, ...row }) => ({
      ...row,
      paymentUrl: booking && row.paymentUrl && await additionPickupReady(ctx, booking, row) ? row.paymentUrl : undefined,
    })));
  },
});
async function confirmedAdditionInvoice(ctx: QueryCtx, booking: Doc<"bookings">, addition: Doc<"rental_additions">, accountId: Id<"accounts">) {
  const invoice = addition.supplementalInvoice;
  if (!invoice || invoice.version !== 1 || addition.status !== "applied" || addition.complimentary || addition.draftReplacement || addition.bookingId !== booking._id ||
      (addition.customerAccountId && addition.customerAccountId !== accountId) ||
      (addition.quoteAcceptance && addition.quoteAcceptance.accountId !== accountId)) return null;
  if (invoice.accountCreditAppliedPence > 0) {
    const reservation = addition.creditReservationId ? await ctx.db.get(addition.creditReservationId) : null;
    if (!reservation || reservation.state !== "consumed" || reservation.bookingId !== booking._id || reservation.accountId !== accountId ||
        reservation.operationType !== "addition" || reservation.operationId !== String(addition._id) ||
        reservation.amountPence !== invoice.accountCreditAppliedPence) return null;
  }
  // The invoice describes the committed addition and its historical funding.
  // A later booking edit can legitimately move or replace the rental line.
  try {
    const expected = buildRentalAdditionInvoice(addition, booking, invoice.issuedAt, true, invoice.securityAuthorizationStatus);
    if (!expected || invoice.bookingId !== expected.bookingId || invoice.additionId !== expected.additionId ||
        invoice.number !== expected.number || invoice.currency !== expected.currency || invoice.title !== expected.title ||
        invoice.qty !== expected.qty || invoice.start !== expected.start || invoice.end !== expected.end ||
        invoice.rentalAmountPence !== expected.rentalAmountPence || invoice.undiscountedRentalAmountPence !== expected.undiscountedRentalAmountPence ||
        invoice.discountPence !== expected.discountPence || invoice.accountCreditAppliedPence !== expected.accountCreditAppliedPence ||
        invoice.cardPaidPence !== expected.cardPaidPence || invoice.rentalPaidByCardPence !== expected.rentalPaidByCardPence ||
        invoice.securityChargePence !== expected.securityChargePence || invoice.securityAuthorizationPence !== expected.securityAuthorizationPence ||
        invoice.membershipFeePence !== expected.membershipFeePence || invoice.totalDuePence !== expected.totalDuePence ||
        invoice.paymentIntentId !== expected.paymentIntentId || invoice.sessionId !== expected.sessionId) return null;
    return invoice;
  } catch {
    return null;
  }
}

export const supplementalInvoiceSummaries = query({
  args: { token: v.string(), bookingIds: v.array(v.id("bookings")), refreshKey: v.optional(v.number()) },
  handler: async (ctx, { token, bookingIds }) => {
    if (bookingIds.length > 100) throw Error("Load fewer rental documents at once.");
    const account = await accountForToken(ctx, token, true);
    const admin = !account && await hasRentalFinanceReadAccess(ctx, token).catch(() => false);
    if (!admin && !account) return [];
    const summaries: RentalAdditionInvoiceSummary[] = [];
    for (const bookingId of [...new Set(bookingIds.map(String))] as Id<"bookings">[]) {
      const booking = await ctx.db.get(bookingId);
      if (!booking) continue;
      const owner = admin ? await accountForRental(ctx, booking) : account;
      if (!owner || !admin && !await rentalOwnedByAccount(ctx, booking, owner)) continue;
      const additions = await ctx.db.query("rental_additions")
        .withIndex("by_booking", q => q.eq("bookingId", bookingId)).collect();
      for (const addition of additions) {
        const invoice = await confirmedAdditionInvoice(ctx, booking, addition, owner._id);
        if (!invoice) continue;
        summaries.push({ bookingId: String(bookingId), additionId: String(addition._id), number: invoice.number,
          issuedAt: invoice.issuedAt, title: invoice.title, qty: invoice.qty, start: invoice.start,
          end: invoice.end, rentalAmountPence: invoice.rentalAmountPence, cardPaidPence: invoice.cardPaidPence,
          totalDuePence: invoice.totalDuePence });
      }
    }
    return summaries;
  },
});
export const supplementalInvoiceData = query({
  args: { bookingId: v.id("bookings"), additionId: v.id("rental_additions"), token: v.optional(v.string()), key: v.optional(v.string()) },
  handler: async (ctx, { bookingId, additionId, token, key }) => {
    const invoiceSecret = process.env.INVOICE_SECRET;
    let authorized = !!key && !!invoiceSecret && key === invoiceSecret;
    const [booking, addition] = await Promise.all([ctx.db.get(bookingId), ctx.db.get(additionId)]);
    if (!booking || !addition || addition.bookingId !== bookingId || addition.status !== "applied") return null;
    if (!authorized && token) {
      const account = await accountForToken(ctx, token, true);
      authorized = account
        ? await rentalOwnedByAccount(ctx, booking, account)
        : await hasRentalFinanceReadAccess(ctx, token).catch(() => false);
    }
    if (!authorized) return null;
    const owner = await accountForRental(ctx, booking);
    if (!owner) return null;
    const invoice = await confirmedAdditionInvoice(ctx, booking, addition, owner._id);
    if (!invoice) return null;
    return { ...invoice, rentalReference: `DBC-${String(bookingId).slice(-8).toUpperCase()}`,
      supplierName: "DB CINEMA RENTALS LTD" };
  },
});
type AdditionSelection = {
  bookingId: Id<"bookings">; listingId: Id<"listings">; qty: number; reason: string;
  start?: number; end?: number; complimentary?: boolean; expectedSnapshot?: string;
  enquiryMessageId?: Id<"messages">;
};
export const enquiryDraft = query({
  args: { token: v.string(), bookingId: v.id("bookings"), messageId: v.id("messages") },
  handler: async (ctx, { token, bookingId, messageId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const booking = await ctx.db.get(bookingId);
    if (!booking) throw Error("Rental unavailable.");
    const entries = await equipmentEnquiryForBooking(ctx, booking, messageId);
    if (!await equipmentEnquiryCanQuote(ctx, booking)) return {
      ready: false as const, items: [],
      reason: booking.status === "pending_verification" ? "Wait for Didit verification before sending a quote." : "This rental cannot receive an equipment quote right now.",
    };
    const items = await Promise.all(entries.map(async entry => {
      const listing = await ctx.db.get(entry.listingId);
      const requestId = await equipmentEnquiryRequestId(messageId, entry);
      const quoted = await ctx.db.query("rental_additions").withIndex("by_request", q => q.eq("requestId", requestId)).first();
      const pickupCovered = equipmentEnquiryPickupCovered(booking, entry.start);
      return { ...entry, pickupCovered, title: listing ? displayListingTitle(listing.title) : "Unavailable listing",
        imageSources: listingRentalImages(listing),
        quoteStatus: quoted?.status ?? null,
        availableToReview: !quoted && pickupCovered && !!listing?.active && !listing.suppressed && !listing.marketingOnly && entry.qty <= 20
          && equipmentEnquiryDatesCurrent(booking, entry),
      };
    }));
    return { ready: true as const, items };
  },
});

/** Shared read-only qualification. Confirm rechecks the same stock and money rules. */
async function qualifyAddition(ctx: QueryCtx, a: AdditionSelection) {
    const b = await ctx.db.get(a.bookingId);
    if (
      !b ||
      !["pending_payment", "confirmed", "active"].includes(b.status) ||
      b.cancellationDecision ||
      b.returnDecision
    )
      throw Error("This rental cannot accept items");
    if (!await rentalVerificationSourceAllowed(ctx, b))
      throw Error("Verification source needs checking before adding equipment.");
    if (a.enquiryMessageId) {
      if (!await equipmentEnquiryCanQuote(ctx, b)) throw Error("Payment and Didit verification must be complete before quoting.");
      const exactItem = (await equipmentEnquiryForBooking(ctx, b, a.enquiryMessageId)).find(item =>
        item.listingId === a.listingId && item.qty === a.qty && item.start === a.start && item.end === a.end);
      if (!exactItem || a.complimentary || !equipmentEnquiryDatesCurrent(b, exactItem))
        throw Error("Review the original equipment and dates in this rental’s enquiry.");
      if (!equipmentEnquiryPickupCovered(b, exactItem.start))
        throw Error("Didit verification must cover the requested pickup.");
    }
    if (hasBlockingRentalOperation(b))
      throw Error("Finish or withdraw the current item addition or approved extension first");
    await assertSwapStockReconciled(ctx, b._id);
    if (
      ["starting", "requires_action", "failed"].includes(
        b.depositHoldRenewalStatus ?? "",
      )
    )
      throw Error("Resolve the existing card hold renewal before adding items");
    if (
      b.status !== "pending_payment" &&
      !isSavedCardRental(b) && !canDeferAdditionSecurity(b) &&
      (b.depositHoldExpiresAt ?? 0) <= Date.now() + 36 * 3600000
    )
      throw Error(
        "Renew the current security hold before adding items; the proposal must not interrupt rental coverage",
      );
    const jobs = await ctx.db
      .query("rental_refunds")
      .withIndex("by_booking", (q) => q.eq("bookingId", b._id))
      .collect();
    if (jobs.some(rentalRefundBlocksNewOperation))
      throw Error("Wait for the refund to settle before adding items");
    if (a.expectedSnapshot && a.expectedSnapshot !== rentalControlsSnapshot(b, jobs))
      throw new ConvexError({code:"EQUIPMENT_REVIEW_STALE",message:"The rental changed. Review the equipment addition again."});
    const reservations = await ctx.db
      .query("reservations")
      .withIndex("by_booking", (q) => q.eq("bookingId", b._id))
      .collect();
    if (reservations.some((r) => r.source !== "site"))
      throw Error("Use the original booking platform for this rental");
    if (
      a.reason.trim().length < 5 ||
      !Number.isSafeInteger(a.qty) ||
      a.qty < 1 ||
      a.qty > 20
    )
      throw Error("Choose a quantity from 1–20 and record the reason");
    const l = await ctx.db.get(a.listingId);
    if (!l?.active || l.suppressed || (a.enquiryMessageId && l.marketingOnly)) throw Error("Item is unavailable");
    const today = londonStartOfDay(Date.now());
    const start =
      a.start ??
      Math.max(
        Math.min(...b.lineItems.map((li) => li.start)),
        today,
      );
    const end = a.end ?? Math.max(...b.lineItems.map((li) => li.end));
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start % 86400000 !== 0 ||
      end % 86400000 !== 0 ||
      end < start ||
      start < today
    )
      throw Error("Choose valid current or future rental dates");
    if (!await additionPickupReady(ctx, b, { start, draftReplacement: b.status === "pending_payment" }))
      throw Error(additionPickupVerificationMessage);
    const days = Math.round((end - start) / 86400000) + 1;
    assertMinimumRentalDays(days, l.minimumRentalDays, l.title);
    const account = b.accountId ? await ctx.db.get(b.accountId) : null;
    const benefitAccount = await rentalBenefitAccount(ctx, account);
    const grossLineTotal = a.complimentary ? 0 : quote(l.pricing, days).total * a.qty;
    const weekendSavingPence = !a.complimentary && weekendDays(start, end)
      ? Math.round(Math.max(0, quote(l.pricing, days).total - quote(l.pricing, days - 1).total) * a.qty * 100)
      : 0;
    const benefitCandidates = memberRentalBenefitCandidates({
      account: benefitAccount,
      subtotalPence: Math.round(grossLineTotal * 100),
      weekendSavingPence,
    });
    const weekendRemaining = weekendCapRemainingPence(b);
    if (weekendRemaining === null && benefitCandidates.some(candidate => candidate.kind === "weekend" && candidate.savingPence > 0))
      throw Error("The existing weekend savings need review before this addition can be priced.");
    const benefit = bestBenefit(benefitCandidates.map(candidate => candidate.kind === "weekend"
      ? { ...candidate, savingPence: Math.min(candidate.savingPence, weekendRemaining ?? 0) }
      : candidate));
    const benefitSaving = benefit.savingPence / 100;
    const lineTotal = allocateSaving([grossLineTotal], benefitSaving)[0];
    const line = {
      listingId: l._id,
      title: l.title,
      start,
      end,
      qty: a.qty,
      lineTotal,
      undiscountedLineTotal: grossLineTotal,
      benefitKind: benefitSaving > 0 ? benefit.kind : "none",
      benefitLabel: benefitSaving > 0 ? benefit.label : undefined,
      benefitSaving,
    };
    await assertRenterExposure(ctx, b, [...b.lineItems, line]);
    await assertFreshAdditionInventory(ctx, [...b.lineItems, line], b._id);
    const values=await replacementValues(ctx,b,[...b.lineItems,line]);
    const value=[...b.lineItems,line].reduce((sum,li)=>sum+(replacementValueForLine(values,li) ?? 0)*li.qty/100,0);
    assertScaledEquipmentChangeConsent(b,value);
    const security = securityForPolicy(b.securityPolicyVersion, b.protection === "deposit" ? "deposit" : "verify", value);
    const holdTotal = Math.max(
      b.depositHoldAmount ?? 0,
      security.hold,
    );
    const securityCharge = Math.max(
      0,
      (b.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION ? depositForBookingPolicy(b,value) : security.deposit) - b.depositAmount,
    );
    const membership=b.status==="pending_payment"&&b.membershipCheckoutId?await ctx.db.get(b.membershipCheckoutId):null;
    if(membership&&(!membership.sessionParams||!["creating","open"].includes(membership.state)||membership.bookingId!==b._id))throw Error("Refresh the initial membership checkout before changing its order.");
    const membershipParams=membership?.sessionParams?JSON.parse(membership.sessionParams):null;
    const membershipFee=membership?membershipParams?.metadata?.membershipFeePence?Number(membershipParams.metadata.membershipFeePence)/100:membership.intro==="trial"?0:tierByKey(membership.tier)?.monthlyGbp:undefined;
    if(membership&&membershipFee===undefined)throw Error("Membership price snapshot is unavailable.");
    return {b,l,line,start,end,holdTotal,securityCharge,membership,membershipFee,value,
      snapshot:rentalControlsSnapshot(b,jobs), imageSources:listingRentalImages(l)};
}
export const preview = query({
  args: {token:v.string(),bookingId:v.id("bookings"),listingId:v.id("listings"),qty:v.number(),
    reason:v.string(),start:v.optional(v.number()),end:v.optional(v.number()),complimentary:v.optional(v.boolean()),
    enquiryMessageId: v.optional(v.id("messages"))},
  handler:async(ctx,a)=>{
    if (a.enquiryMessageId ? !await hasRentalFinanceReadAccess(ctx, a.token) : !checkAdminToken(a.token)) throw Error("unauthorized");
    try {
    const p=await qualifyAddition(ctx,a);
    if (a.enquiryMessageId && p.line.lineTotal + p.securityCharge <= 0) throw Error("This enquiry needs a manually priced proposal.");
    return {ok:true,snapshot:p.snapshot,listingId:p.l._id,title:p.l.title,qty:p.line.qty,start:p.start,end:p.end,
      lineTotal:p.line.lineTotal,undiscountedLineTotal:p.line.undiscountedLineTotal,benefitKind:p.line.benefitKind,
      benefitLabel:p.line.benefitLabel,benefitSaving:p.line.benefitSaving,securityCharge:p.securityCharge,holdTotal:p.holdTotal,
      imageSources:p.imageSources,complimentary:!!a.complimentary,
      quoteSnapshot:JSON.stringify([p.snapshot,p.l.pricing,p.l.depositAmount,p.l.components,p.line,p.holdTotal,p.securityCharge])};
    }catch(e){return {ok:false,reason:e instanceof Error?e.message:"Equipment review failed."};}
  },
});
export const prepare = fencedInternalMutation({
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
  handler: async (ctx, a) => {
    await assertAdmin(ctx, a.token, "rentalAdditions.prepare");
    if (a.enquiryMessageId && (!a.expectedQuote || !a.expectedSnapshot ||
        a.requestId !== await equipmentEnquiryRequestId(a.enquiryMessageId, a)))
      throw Error("Review the exact equipment quote first.");
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))
      throw Error("Invalid addition request");
    const prior = await ctx.db
      .query("rental_additions")
      .withIndex("by_request", (q) => q.eq("requestId", a.requestId))
      .first();
    if (prior) {
      assertSameAdditionRequest(prior, a);
      return prior;
    }
    const {b,l,line,start,end,holdTotal,securityCharge,membership,membershipFee,snapshot,value}=await qualifyAddition(ctx,a);
    if (a.enquiryMessageId && line.lineTotal + securityCharge <= 0) throw Error("This enquiry needs a manually priced proposal.");
    const quoteSnapshot=JSON.stringify([snapshot,l.pricing,l.depositAmount,l.components,line,holdTotal,securityCharge]);
    if(a.expectedQuote && a.expectedQuote!==quoteSnapshot)
      throw new ConvexError({code:"EQUIPMENT_REVIEW_STALE",message:"The equipment quote changed. Review the addition again."});
    const id = await ctx.db.insert("rental_additions", {
      ...line,
      reviewQuote:a.expectedQuote,
      ...(a.enquiryMessageId ? { enquiryMessageId: a.enquiryMessageId } : {}),
      bookingId: b._id,
      requestId: a.requestId,
      requestedComplimentary: !!a.complimentary,
      requestIdentityVersion: 1,
      ...(a.start !== undefined ? {requestStart:a.start} : {}),
      ...(a.end !== undefined ? {requestEnd:a.end} : {}),
      dailyRate: a.complimentary ? 0 : l.pricing.daily * a.qty,
      lateRateBasis: "line-v1" as const,
      complimentary: !!a.complimentary || line.lineTotal === 0,
      securityCharge,
      ...(hasCashDepositPolicy(b.securityPolicyVersion)?{securityPolicyVersion:b.securityPolicyVersion,proposedSavedCardLimit:Math.max(b.savedCardLimit??0,cardLimitForPolicy(b.securityPolicyVersion,value)),replacementValuePence:Math.round(value*100),priorSavedCardLimit:b.savedCardLimit}:{}),
      holdTotal,
      oldHoldId: b.stripeDepositIntentId,
      draftReplacement: b.status === "pending_payment",
      baseTotal: b.total,
      baseSecurity: b.depositAmount,
      baseSessionId: b.stripeCheckoutSessionId,
      ...(membership?{membershipCheckoutId:membership._id,membershipFee,membershipSessionParams:membership.sessionParams}:{}),
      status: hasCashDepositPolicy(b.securityPolicyVersion)?"awaiting_acceptance":"prepared",
      checkoutProtocolVersion:2,
      reason: a.reason.trim().slice(0, 400),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await ctx.db.patch(b._id, { activeAdditionId: id });
    for (const comp of l.components)
      await ctx.db.insert("reservations", {
        inventoryUnitId: comp.inventoryUnitId,
        listingId: l._id,
        bookingId: b._id,
        start,
        end,
        qty: comp.qty * a.qty,
        source: "site",
        status: "hold",
        externalRef: `addition:${id}`,
        holdExpiresAt: Date.now() + 35 * 60000,
      });
    if (a.enquiryMessageId && b.accountId) await postRentalMessage(ctx, {
      accountId: b.accountId, bookingId: b._id, sender: "system",
      text: `Equipment quote ready: ${line.qty}× ${displayListingTitle(line.title)}. Open the equipment offer in this chat to review it.`,
      meta: { kind: "equipment_enquiry_quote", additionId: id },
    });
    if(hasCashDepositPolicy(b.securityPolicyVersion)){if (!a.enquiryMessageId) await note(ctx,b,`Proposed equipment addition: ${line.qty}× ${displayListingTitle(line.title)}. Review and accept the revised deposit and future card-payment permission in your rental conversation before payment.`);await queueRmv2Sync(ctx,b._id);}
    return (await ctx.db.get(id))!;
  },
});
export const markSessionCreation = internalMutation({
  args: { id: v.id("rental_additions"), creditOptIn: v.boolean(), creditAppliedPence: v.number(), noCard: v.optional(v.boolean()) },
  handler: async (ctx, { id, creditOptIn, creditAppliedPence, noCard }) => {
    const addition = await ctx.db.get(id);
    if (!addition || addition.withdrawalRequestedAt && !addition.sessionCreationPending || !!addition.creditOptIn !== creditOptIn || (addition.creditAppliedPence ?? 0) !== creditAppliedPence || addition.sessionId || ["applied", "applied_draft", "refunded", "expired"].includes(addition.status)) throw Error("The addition payment changed. Refresh it before continuing.");
    const booking = await ctx.db.get(addition.bookingId);
    if (!booking || booking.activeAdditionId !== id) throw Error("The item addition is no longer open.");
    assertAdditionSecurityConsent(addition, booking);
    assertAdditionQuoteAccepted(addition, booking);
    if (!await rentalVerificationSourceAllowed(ctx, booking) || (addition.enquiryMessageId && !await equipmentEnquiryCanQuote(ctx, booking, addition.start)))
      throw Error("Verification source needs checking before creating a payment link.");
    if (!addition.sessionCreationPending && !await additionPickupReady(ctx, booking, addition))
      throw Error(additionPickupVerificationMessage);
    if (noCard) {
      if (process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL !== "true" && !addition.managerAdditionStock) return 0;
      const creditOnly = addition.creditOptIn && addition.cardDuePence === 0;
      const complimentary = addition.complimentary && addition.lineTotal === 0 && !addition.creditOptIn &&
        !addition.creditReservationId && (addition.creditAppliedPence ?? 0) === 0;
      if (addition.draftReplacement || addition.paymentIntentId || addition.sessionCreationPending ||
          (addition.previousPaymentSessionId && !addition.managerAdditionStock) ||
          (!creditOnly && !complimentary) || addition.securityCharge !== 0)
        throw Error("The equipment payment needs reconciliation before applying the addition.");
      if (!addition.managerAdditionStock && Date.now() >= addition.createdAt + 24 * 3600000)
        throw Error("This equipment quote has expired.");
      if (!addition.managerAdditionStock)
        await ctx.db.patch(id, { managerAdditionStock: await planManagerAdditionStock(ctx, booking, addition), updatedAt: Date.now() });
      return 0;
    }
    if (!addition.draftReplacement && addition.creditOptIn && addition.cardDuePence === 0)
      throw Error("This equipment update is fully covered by account credit.");
    const preflight=addition.draftReplacement?await draftFundingPreflight(ctx,booking,addition):null;
    if(preflight&&addition.sessionCreationPending&&(!addition.draftFundingPreflight||addition.draftFundingPreflight.version!==1||addition.draftFundingPreflight.amountTotalPence!==preflight.duePence||addition.draftFundingPreflight.creditAppliedPence!==preflight.creditAppliedPence))throw Error("The replacement funding changed during checkout setup. Refresh the quote.");
    if (!addition.sessionCreationPending) {
      // Recheck before the first provider call. An uncertain prior call must
      // still be recoverable with its existing Stripe idempotency key.
      await assertFreshAdditionInventory(ctx, [...booking.lineItems, {
        listingId: addition.listingId, start: addition.start, end: addition.end, qty: addition.qty,
      }], booking._id);
      const managerAdditionStock = !addition.draftReplacement && process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL === "true"
        ? await planManagerAdditionStock(ctx, booking, addition) : undefined;
      await ctx.db.patch(id, { sessionCreationPending: true, ...(managerAdditionStock ? { managerAdditionStock } : {}), ...(preflight?{cardDuePence:preflight.duePence,draftFundingPreflight:{version:1 as const,amountTotalPence:preflight.duePence,creditAppliedPence:preflight.creditAppliedPence,createdAt:Date.now()}}:{}), ...(addition.membershipCheckoutId ? {membershipLineProtocol:1} : {}), updatedAt: Date.now() });
      return addition.membershipCheckoutId ? 1 : 0;
    }
    return addition.membershipLineProtocol ?? 0;
  },
});

type ManagerAdditionStock = NonNullable<Doc<"rental_additions">["managerAdditionStock"]>;

function managerAdditionItems(projection: Awaited<ReturnType<typeof loadBookingProjection>>) {
  const rows = projection.physicalReservations;
  if (!rows?.length || rows.some((row: { rmv2ItemId: string | null; endExclusive?: boolean; turnaroundBufferMinutes?: number }) =>
      !row.rmv2ItemId || row.endExclusive !== true || row.turnaroundBufferMinutes !== 60))
    throw Error("Check the equipment mappings in Rental Manager before adding equipment.");
  return paidPendingStockItems(rows);
}

async function planManagerAdditionStock(ctx: QueryCtx, booking: Doc<"bookings">, addition: Doc<"rental_additions">): Promise<ManagerAdditionStock> {
  const sourceRevision = booking.rmv2Revision ?? 0;
  if (!["confirmed", "active"].includes(booking.status) || !Number.isSafeInteger(sourceRevision) || sourceRevision < 1 ||
      booking.rmv2DeliveredRevision !== sourceRevision || booking.rmv2SyncStatus !== "delivered" ||
      (booking.rmv2SyncLeaseUntil ?? 0) > Date.now()) throw Error("Wait for Rental Manager to sync this rental before adding equipment.");
  const reservations = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(501);
  if (reservations.length > 500) throw Error("The stock records need reconciliation before adding equipment.");
  const originals = reservations.filter(row => row.status === "confirmed" || row.status === "active");
  if (!originals.length || originals.some(row => row.source !== "site" || row.externalRef || row.extensionRequestId ||
      !row.endExclusive || row.turnaroundBufferMinutes !== 60)) throw Error("The original rental needs an exact Rental Manager allocation.");
  const mode = await assertRentalAllocation(ctx, booking, originals);
  const addedLine = { listingId: addition.listingId, start: addition.start, end: addition.end, qty: addition.qty,
    title: addition.title, lineTotal: addition.lineTotal };
  const proposed = { ...booking, lineItems: [...booking.lineItems, addedLine] };
  const window = stockWindow(bookingStockLines(proposed).at(-1)!, mode === "precise");
  const holds = reservations.filter(row => row.externalRef === `addition:${addition._id}`);
  if (!holds.length || holds.some(row => row.status !== "hold" || row.source !== "site" || row.extensionRequestId ||
      row.endExclusive || row.start !== addition.start || row.end !== addition.end))
    throw Error("The equipment addition stock needs reconciliation.");
  const added = holds.map(row => ({ ...row, ...window, status: "confirmed" as const, externalRef: undefined }));
  await assertRentalAllocation(ctx, proposed, [...originals, ...added]);
  const originalProjection = await loadBookingProjection(ctx, booking, originals);
  const nextProjection = await loadBookingProjection(ctx, proposed, [...originals, ...added]);
  const creditAppliedPence = addition.creditAppliedPence ?? 0;
  const cardDuePence = addition.cardDuePence ?? Math.round((addition.lineTotal + addition.securityCharge) * 100);
  const grossPence = Math.round((addition.lineTotal + addition.securityCharge) * 100);
  if (!Number.isSafeInteger(cardDuePence) || cardDuePence < 0 || !Number.isSafeInteger(creditAppliedPence) ||
      creditAppliedPence < 0 || cardDuePence + creditAppliedPence !== grossPence)
    throw Error("The equipment payment allocation changed. Check the original quote.");
  if (creditAppliedPence > 0) {
    const credit = addition.creditReservationId ? await ctx.db.get(addition.creditReservationId) : null;
    if (!addition.creditOptIn || credit?.state !== "reserved" || credit.amountPence !== creditAppliedPence ||
        credit.bookingId !== booking._id || credit.operationId !== String(addition._id))
      throw Error("The equipment addition account credit needs reconciliation.");
  }
  const fundingDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    addition._id, booking._id, addition.requestId, addedLine, addition.quoteAcceptance ?? null,
    addition.customerAcceptedAt ?? null, addition.creditReservationId ?? null, cardDuePence, creditAppliedPence,
  ])));
  const fundingSnapshot = Array.from(new Uint8Array(fundingDigest), byte => byte.toString(16).padStart(2, "0")).join("");
  const request: Extract<StockRequest, { operation: "reserveAddition" }> = { operation: "reserveAddition", args: {
    requestId: `addition_${addition._id}`, bookingId: String(booking._id), sourceRevision, fundingSnapshot,
    cardDuePence, creditAppliedPence, oldItems: managerAdditionItems(originalProjection), newItems: managerAdditionItems(nextProjection),
  } };
  return { sourceRevision, fundingSnapshot, requestJson: JSON.stringify(request) };
}

export const recordManagerAdditionReservation = internalMutation({
  args: { id: v.id("rental_additions"), result: v.any(), expectedSessionId: v.optional(v.string()) },
  handler: async (ctx, { id, result, expectedSessionId }) => {
    const addition = await ctx.db.get(id);
    const stock = addition?.managerAdditionStock;
    const booking = addition ? await ctx.db.get(addition.bookingId) : null;
    if (!addition || !stock || !booking || booking.activeAdditionId !== id || booking.rmv2Revision !== stock.sourceRevision)
      throw Error("The pending equipment addition changed before Rental Manager could confirm stock.");
    const request = JSON.parse(stock.requestJson).args;
    if (result?.requestId !== request.requestId || typeof result.fingerprint !== "string" ||
        !/^[a-f0-9]{64}$/.test(result.fingerprint) || (stock.fingerprint && result.fingerprint !== stock.fingerprint))
      throw Error("Rental Manager returned a different equipment reservation.");
    if (expectedSessionId === undefined && result.holdsStock === true && result.bookingId === String(booking._id) &&
        result.sourceRevision === stock.sourceRevision && result.fundingSnapshot === stock.fundingSnapshot && !result.sessionId) {
      if (!stock.fingerprint) await ctx.db.patch(id, { managerAdditionStock: { ...stock, fingerprint: result.fingerprint } });
      return;
    }
    if (!stock.fingerprint || result.sessionId !== expectedSessionId || typeof result.sessionId !== "string" || !/^cs_[A-Za-z0-9_]+$/.test(result.sessionId) ||
        (stock.sessionId && stock.sessionId !== result.sessionId)) throw Error("Rental Manager returned a different equipment payment.");
    if (!stock.sessionId) await ctx.db.patch(id, { managerAdditionStock: { ...stock, sessionId: result.sessionId } });
  },
});

export const bindSession = fencedInternalMutation({
  args: {
    id: v.id("rental_additions"),
    sessionId: v.string(),
    url: v.string(),
  },
  handler: async (ctx, { id, sessionId, url }) => {
    const r = await ctx.db.get(id);
    if (!r) return;
    if (r.sessionId && r.sessionId !== sessionId)
      throw Error("Addition already has a checkout session");
    const b = await ctx.db.get(r.bookingId);
    if (!b || b.activeAdditionId !== id)
      throw Error("Item addition is no longer open");
    if (r.managerAdditionStock && (!r.managerAdditionStock.fingerprint || r.managerAdditionStock.sessionId !== sessionId))
      throw Error("Wait for Rental Manager to confirm the equipment payment link.");
    assertAdditionSecurityConsent(r, b);
    const draftFundingPreflight = r.draftReplacement ? r.draftFundingPreflight : undefined;
    if(r.draftReplacement&&(!draftFundingPreflight||draftFundingPreflight.version!==1||draftFundingPreflight.amountTotalPence!==(r.cardDuePence??Math.round(((r.baseTotal??0)+r.lineTotal+r.securityCharge+(r.membershipFee??0))*100))||draftFundingPreflight.creditAppliedPence!==(r.creditAppliedPence??0)))throw Error("The replacement funding was not checked before creating its payment link.");
    if (r.sessionId === sessionId) return;
    if (r.draftReplacement) await assertFreshAdditionInventory(ctx,[...b.lineItems,{listingId:r.listingId,qty:r.qty,start:r.start,end:r.end}],b._id);
    await ctx.db.patch(id, {
      sessionId,
      paymentUrl: url,
      ...(draftFundingPreflight ? { draftFundingPreflight: { ...draftFundingPreflight, sessionId } } : {}),
      sessionCreationPending: false,
      recoveryNeedsReview: undefined,
      status: r.withdrawalRequestedAt ? r.status : "awaiting_payment",
      updatedAt: Date.now(),
    });
    if (r.draftReplacement){
      const deadline=r.createdAt+24*3600000;
      await ctx.db.patch(b._id, { stripeCheckoutSessionId: sessionId });
      const held=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",b._id)).collect();
      for(const row of held)if(row.status==="hold")await ctx.db.patch(row._id,{holdExpiresAt:deadline});
    }
    if(r.membershipCheckoutId){
      const member=await ctx.db.get(r.membershipCheckoutId);if(!member||member.state==="complete"||member.bookingId!==b._id||member.sessionId!==r.baseSessionId)throw Error("The membership checkout changed before this edit was bound.");
      await ctx.db.patch(member._id,{sessionId,state:"open",expiresAt:r.createdAt+24*3600000});
    }
    if (r.withdrawalRequestedAt || !await additionPickupReady(ctx, b, r)) return;
    const benefitSaving = r.benefitSaving ?? 0;
    const benefitCopy = benefitSaving > 0
      ? ` ${r.benefitLabel ?? "Rental discount"} saved £${benefitSaving.toFixed(2)} (was £${(r.undiscountedLineTotal ?? r.lineTotal + benefitSaving).toFixed(2)}).`
      : "";
    await note(
      ctx,
      b,
      r.creditOptIn && !r.draftReplacement
        ? `The team proposed adding ${r.qty}× ${displayListingTitle(r.title)}: £${r.lineTotal.toFixed(2)} rental.${benefitCopy}${r.securityCharge ? ` Additional refundable security: £${r.securityCharge.toFixed(2)}.` : ""} £${((r.creditAppliedPence ?? 0) / 100).toFixed(2)} account credit applied; £${((r.cardDuePence ?? 0) / 100).toFixed(2)} remains to pay. ${isSetupIntentSecurityPolicy(r.securityPolicyVersion) ? "No deposit or card hold is added; any future security claim remains governed by your accepted saved-card agreement." : hasCashDepositPolicy(r.securityPolicyVersion) ? "Your accepted deposit and saved-card terms apply." : `Your updated card hold is £${r.holdTotal.toFixed(2)}.`} Items are confirmed after payment.`
        : r.draftReplacement
        ? `The team proposed adding ${r.qty}× ${displayListingTitle(r.title)}. Review the updated rental and complete its checkout.${r.membershipCheckoutId ? ` Your membership is preserved: £${(r.membershipFee??0).toFixed(2)} membership fee in this checkout${r.membershipFee===0?" (free-week trial)":""}; renewal remains as agreed.`:""}`
        : isSetupIntentSecurityPolicy(r.securityPolicyVersion)
          ? `The team proposed adding ${r.qty}× ${displayListingTitle(r.title)}: £${r.lineTotal.toFixed(2)} rental.${benefitCopy} No deposit or card hold is added; any future security claim remains governed by your accepted saved-card agreement. Items are confirmed after payment.`
          : `The team proposed adding ${r.qty}× ${displayListingTitle(r.title)}: £${r.lineTotal.toFixed(2)} rental.${benefitCopy}${r.securityCharge ? ` + £${r.securityCharge.toFixed(2)} refundable security` : ""}. The updated card hold is £${r.holdTotal.toFixed(2)}. Items are confirmed after payment and any bank approval.`,
      {
        kind: "paylink",
        additionId: r._id,
        url,
        amount: (r.cardDuePence ?? Math.round(((r.draftReplacement ? r.baseTotal ?? 0 : 0) + r.lineTotal + r.securityCharge + (r.membershipFee ?? 0)) * 100)) / 100,
        grossAmount: (r.draftReplacement ? r.baseTotal ?? 0 : 0) + r.lineTotal + r.securityCharge + (r.membershipFee ?? 0),
        creditAppliedPence: r.creditAppliedPence ?? 0,
        benefitKind: r.benefitKind ?? "none",
        benefitLabel: r.benefitLabel,
        benefitSaving: r.benefitSaving ?? 0,
        undiscountedLineTotal: r.undiscountedLineTotal ?? r.lineTotal,
      },
    );
    await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
      bookingId: b._id,
      kind: "item addition proposed",
      detail: `${r.qty}× ${displayListingTitle(r.title)}. Open your rental conversation to check the proposal and its current payment status.`,
    });
  },
});
export const markSessionRecoveryReview = internalMutation({
  args: { id: v.id("rental_additions") },
  handler: async (ctx, { id }) => {
    const addition = await ctx.db.get(id);
    if (!addition || addition.sessionId || ["applied", "applied_draft", "refunded", "expired"].includes(addition.status)) return;
    if (addition.recoveryNeedsReview) return;
    await ctx.db.patch(id, { recoveryNeedsReview: true, updatedAt: Date.now() });
    if (addition.withdrawalRequestedAt) await queueOwnerNotification(ctx, { eventKey: `addition-withdrawal-recovery:${id}`, kind: "checkout_failure", bookingId: addition.bookingId, title: "Item withdrawal needs checking", body: "The payment could not be verified. Any reserved credit remains held; check Stripe and availability before retrying." });
    else await queueOwnerNotification(ctx, { eventKey: `addition-session-recovery:${id}`, kind: "checkout_failure", bookingId: addition.bookingId, title: "Item payment needs checking", body: "The payment session could not be confirmed. Check Stripe before changing the rental or refunding." });
  },
});
export const markPaidRecoveryReview = internalMutation({
  args: { id: v.id("rental_additions"), pickupVerification: v.optional(v.boolean()) },
  handler: async (ctx, { id, pickupVerification }) => {
    const addition = await ctx.db.get(id);
    if (!addition || !["paid", "held"].includes(addition.status) || !addition.paymentIntentId || !Number.isSafeInteger(addition.cardPaidPence) || addition.cardPaidPence! <= 0 || addition.withdrawalRequestedAt) return false;
    if (!addition.paidRecoveryAlertedAt) {
      await ctx.db.patch(id, { recoveryNeedsReview: true, paidRecoveryAlertedAt: Date.now(), updatedAt: Date.now() });
      await queueOwnerNotification(ctx, { eventKey: `addition-paid-recovery:${id}`, kind: "checkout_failure", bookingId: addition.bookingId, title: "Paid item needs attention", body: pickupVerification ? "Payment is recorded. Didit verification must cover the added item's pickup before the equipment change can finish." : "Payment is recorded, but the equipment change has not finished. Check stock and rental limits before resolving it." });
    }
    return true;
  },
});
export const markPaidDraftCreditReview = fencedInternalMutation({
  args:{id:v.id("rental_additions"),sessionId:v.string(),paymentIntentId:v.optional(v.string()),amountTotalPence:v.number(),paymentStatus:v.union(v.literal("paid"),v.literal("no_payment_required"))},
  handler:async(ctx,args)=>{
    const addition=await ctx.db.get(args.id);
    if(!addition?.draftReplacement||addition.sessionId!==args.sessionId||addition.withdrawalRequestedAt||["applied","applied_draft","refunded","expired"].includes(addition.status))return false;
    const booking=await ctx.db.get(addition.bookingId),expected=addition.cardDuePence??Math.round(((addition.baseTotal??0)+addition.lineTotal+addition.securityCharge+(addition.membershipFee??0))*100);
    if(!booking||booking.activeAdditionId!==addition._id||booking.stripeCheckoutSessionId!==args.sessionId||!Number.isSafeInteger(expected)||expected!==args.amountTotalPence||
      (args.paymentStatus==="paid"?(!args.paymentIntentId||addition.paymentIntentId!==args.paymentIntentId||addition.cardPaidPence!==expected||expected<=0):(!!args.paymentIntentId||expected!==0||!addition.membershipCheckoutId)))return false;
    if(!draftReplacementNeedsCreditReview(booking,addition))return false;
    const prior=addition.creditReviewReceipt;
    if(prior&&(prior.sessionId!==args.sessionId||prior.paymentIntentId!==args.paymentIntentId||prior.amountTotalPence!==args.amountTotalPence||prior.paymentStatus!==args.paymentStatus))return false;
    if(!prior)await ctx.db.patch(addition._id,{creditReviewReceipt:{sessionId:args.sessionId,...(args.paymentIntentId?{paymentIntentId:args.paymentIntentId}:{}),amountTotalPence:args.amountTotalPence,paymentStatus:args.paymentStatus},updatedAt:Date.now()});
    if(!addition.recoveryNeedsReview){
      await ctx.db.patch(addition._id,{recoveryNeedsReview:true,updatedAt:Date.now()});
    }
    let fundingBalances=false;
    try{
      const reservation=addition.creditOptIn?await reservationForOperation(ctx,"addition",String(addition._id)):null;
      const ids=[...new Set([...(booking.creditAllocations??[]).map(row=>String(row.creditId)),...(reservation?.allocations??[]).map((row:any)=>String(row.creditId))])];
      if(ids.length>100)throw Error("Too many credit sources for automatic review");
      const credits=await Promise.all(ids.map(id=>ctx.db.get(id as Id<"credits">)));
      const membershipGrant=booking.membershipCreditGrantId?await ctx.db.get(booking.membershipCreditGrantId):null;
      const plan=buildDraftFundingPlan({booking,addition,reservation,credits:credits.filter(Boolean),membershipGrant,receipt:{...args,currency:"gbp"}});
      if(!plan.canonicalSourceCompatible||!plan.canonicalLineCompatible)throw Error("The original funding allocation cannot be preserved for this addition");
      const account=await ctx.db.get(booking.accountId!);
      if(!await creditReservationsFit(ctx,account,ids,booking))throw Error("Competing credit reservations need reconciliation");
      fundingBalances=true;
    }catch{}
    await queueOwnerNotification(ctx,{eventKey:`paid-draft-credit-review:${addition._id}`,kind:"checkout_failure",bookingId:addition.bookingId,title:"Rental credit needs review",body:fundingBalances?"Some saved amounts balance, but credit settlement and stock still need review. Check Stripe before charging or refunding.":"The saved funding or payment needs reconciliation. Check Stripe before charging or refunding."});
    return true;
  },
});
export const bindRecoveredSession = internalMutation({
  args: { id: v.id("rental_additions"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const addition = await ctx.db.get(id);
    if (!addition || !sessionId.startsWith("cs_")) throw Error("Addition recovery is unavailable.");
    if (addition.managerAdditionStock && addition.managerAdditionStock.sessionId !== sessionId)
      throw Error("Rental Manager has not acknowledged the recovered equipment payment.");
    if (addition.sessionId) { if (addition.sessionId !== sessionId) throw Error("A different addition payment is already attached."); return; }
    const booking = await ctx.db.get(addition.bookingId);
    if (!booking || booking.activeAdditionId !== id || addition.withdrawalRequestedAt || ["applied", "applied_draft", "refunded", "expired"].includes(addition.status)) throw Error("The item addition is no longer open.");
    await ctx.db.patch(id, { sessionId, status: "awaiting_payment", sessionCreationPending: false, recoveryNeedsReview: true, updatedAt: Date.now() });
  },
});
export const bindWithdrawalRecoveredSession = internalMutation({
  args: { id: v.id("rental_additions"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const addition = await ctx.db.get(id);
    if (!addition || !addition.withdrawalRequestedAt || !addition.sessionCreationPending || !sessionId.startsWith("cs_") || addition.sessionId && addition.sessionId !== sessionId) throw Error("The withdrawal payment recovery changed.");
    if (addition.managerAdditionStock && addition.managerAdditionStock.sessionId !== sessionId)
      throw Error("Rental Manager has not acknowledged the recovered equipment payment.");
    if (addition.sessionId) return;
    if (addition.draftReplacement) {
      const booking=await ctx.db.get(addition.bookingId);
      const funding=addition.draftFundingPreflight;
      if (!booking||booking.activeAdditionId!==id||booking.stripeCheckoutSessionId!==addition.baseSessionId||
          !funding||funding.version!==1||funding.sessionId||funding.amountTotalPence!==addition.cardDuePence||
          funding.creditAppliedPence!==(addition.creditAppliedPence??0))throw Error("The withdrawal payment needs provider reconciliation.");
      await ctx.db.patch(id,{sessionId,draftFundingPreflight:{...funding,sessionId},sessionCreationPending:false,recoveryNeedsReview:true,updatedAt:Date.now()});
      return;
    }
    await ctx.db.patch(id, { sessionId, sessionCreationPending: false, recoveryNeedsReview: true, updatedAt: Date.now() });
  },
});
export const markPaid = fencedInternalMutation({
  args: { id: v.id("rental_additions"), paymentIntentId: v.string(),amountPence:v.number(),receiptSessionId:v.optional(v.string()) },
  handler: async (ctx, { id, paymentIntentId,amountPence,receiptSessionId }) => {
    const r = await ctx.db.get(id);
    if (!r) throw Error("Addition missing");
    if(!Number.isSafeInteger(amountPence)||amountPence<0)throw Error("Addition payment amount is invalid.");
    const expectedPence=r.cardDuePence??Math.round(((r.draftReplacement?r.baseTotal??0:0)+r.lineTotal+r.securityCharge+(r.membershipFee??0))*100);
    if(amountPence!==expectedPence)throw Error("Addition payment amount does not match the approved account-credit balance.");
    if (r.paymentIntentId && r.paymentIntentId !== paymentIntentId)
      throw Error("Addition payment mismatch");
    if(r.cardPaidPence!=null&&r.cardPaidPence!==amountPence)throw Error("Addition payment amount mismatch.");
    if(receiptSessionId&&receiptSessionId!==r.sessionId)throw Error("Addition payment session mismatch.");
    if (r.managerAdditionStock && (!receiptSessionId || r.managerAdditionStock.sessionId !== receiptSessionId))
      throw Error("Rental Manager has not acknowledged this equipment payment.");
    if(r.draftPaymentReceipt&&(r.draftPaymentReceipt.sessionId!==receiptSessionId||r.draftPaymentReceipt.paymentIntentId!==paymentIntentId||r.draftPaymentReceipt.amountTotalPence!==amountPence))throw Error("Addition payment receipt mismatch.");
    if (["applied", "applied_draft", "refunded"].includes(r.status)) return;
    const booking=r.draftReplacement&&receiptSessionId?await ctx.db.get(r.bookingId):null;
    const boundDraft=!!(booking&&booking.activeAdditionId===r._id&&booking.stripeCheckoutSessionId===receiptSessionId);
    const paymentChanged = r.paymentIntentId !== paymentIntentId || r.cardPaidPence !== amountPence;
    await ctx.db.patch(id, {
      paymentIntentId,
      cardPaidPence:amountPence,
      ...(r.managerCreditSwitchSessionId === receiptSessionId ? { managerCreditSwitchSessionId: undefined } : {}),
      ...(boundDraft?{draftPaymentReceipt:{sessionId:receiptSessionId!,paymentIntentId,amountTotalPence:amountPence,paymentStatus:"paid" as const}}:{}),
      status: r.withdrawalRequestedAt ? r.status : "paid",
      updatedAt: Date.now(),
    });
    if (paymentChanged && !r.managerAdditionStock) await queueRmv2Sync(ctx, r.bookingId, false);
  },
});
export const markZeroDraftReceipt = fencedInternalMutation({
  args:{id:v.id("rental_additions"),sessionId:v.string()},
  handler:async(ctx,{id,sessionId})=>{
    const addition=await ctx.db.get(id);
    if(!addition?.draftReplacement||!addition.membershipCheckoutId||addition.sessionId!==sessionId||addition.paymentIntentId||["applied","applied_draft","refunded","expired"].includes(addition.status))return false;
    const expected=addition.cardDuePence??Math.round(((addition.baseTotal??0)+addition.lineTotal+addition.securityCharge+(addition.membershipFee??0))*100);
    if(expected!==0)return false;
    if(addition.draftPaymentReceipt&&(addition.draftPaymentReceipt.sessionId!==sessionId||addition.draftPaymentReceipt.paymentStatus!=="no_payment_required"||addition.draftPaymentReceipt.amountTotalPence!==0||addition.draftPaymentReceipt.paymentIntentId))return false;
    if(!addition.draftPaymentReceipt)await ctx.db.patch(id,{draftPaymentReceipt:{sessionId,amountTotalPence:0,paymentStatus:"no_payment_required"},updatedAt:Date.now()});
    return true;
  },
});
export const bindHold = internalMutation({
  args: {
    id: v.id("rental_additions"),
    intentId: v.string(),
    status: v.string(),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, { id, intentId, status, expiresAt }) => {
    const r = await ctx.db.get(id);
    if (!r) return;
    if (r.holdIntentId && r.holdIntentId !== intentId)
      throw Error("Addition hold mismatch");
    await ctx.db.patch(id, {
      holdIntentId: intentId,
      securityCreationPending: false,
      holdExpiresAt: expiresAt,
      status: r.withdrawalRequestedAt ? r.status : status,
      updatedAt: Date.now(),
    });
  },
});
export const apply = fencedInternalMutation({
  args: { id: v.id("rental_additions"), managerReceipt: v.optional(v.any()), draftReceipt:v.optional(v.object({sessionId:v.string(),paymentIntentId:v.optional(v.string()),amountTotalPence:v.number(),currency:v.string(),paymentStatus:v.union(v.literal("paid"),v.literal("no_payment_required")),checkoutRecipientEmail:v.optional(v.string())})) },
  handler: async (ctx, { id, draftReceipt, managerReceipt }) => {
    const r = await ctx.db.get(id);
    if (!r) return { closed: true };
    if (r.status === "applied" || r.status === "applied_draft")
      return { applied: true, already: true };
    if (r.withdrawalRequestedAt) return { closed: true };
    if (r.securityCreationPending) throw Error("Wait for the pending security authorisation");
    const b = await ctx.db.get(r.bookingId);
    if (b) assertAdditionQuoteAccepted(r, b);
    if (b) await assertSwapStockReconciled(ctx, b._id);
    if (
      !b ||
      b.cancellationDecision ||
      b.returnDecision ||
      b.activeAdditionId !== id ||
      !["pending_payment", "confirmed", "active"].includes(b.status) ||
      (r.draftReplacement && b.status !== "pending_payment")
    )
      return { closed: true };
    if (!r.draftReplacement && !r.paymentIntentId && !await rentalVerificationSourceAllowed(ctx, b))
      throw Error("Verification source needs checking before applying the equipment addition.");
    if (!await additionPickupReady(ctx, b, r)) return { reason: "pickup_verification_required" as const };
    let weekendCapUsedPence: number | null;
    try {
      weekendCapUsedPence = weekendCapAfterSaving(b, r.benefitKind, Math.round((r.benefitSaving ?? 0) * 100));
    } catch {
      if(r.draftReplacement)throw Error("The paid draft needs reconciliation before equipment can be attached.");
      return { closed: true };
    }
    const creditReservation=r.creditOptIn?await reservationForOperation(ctx,"addition",String(r._id)):null;
    const grossPence=Math.round(((r.draftReplacement?r.baseTotal??0:0)+r.lineTotal+r.securityCharge+(r.membershipFee??0))*100);
    let draftFundingPlan:any=null;
    if(r.draftReplacement){
      const duePence=r.cardDuePence??grossPence;
      if(!r.sessionId||b.stripeCheckoutSessionId!==r.sessionId||!Number.isSafeInteger(grossPence)||grossPence<0||!Number.isSafeInteger(duePence)||duePence<0||!r.creditOptIn&&duePence!==grossPence||Math.round(b.total*100)!==Math.round((r.baseTotal??0)*100)||Math.round(b.depositAmount*100)!==Math.round((r.baseSecurity??0)*100)||
        (duePence>0?(!r.paymentIntentId||r.cardPaidPence!==duePence):!!r.paymentIntentId||!r.membershipCheckoutId))throw Error("The paid draft payment binding needs reconciliation before equipment can be attached.");
      if(!draftReceipt||draftReceipt.sessionId!==r.sessionId||draftReceipt.amountTotalPence!==duePence||draftReceipt.currency.toLowerCase()!==(b.currency??"GBP").toLowerCase()||draftReceipt.paymentIntentId!==r.paymentIntentId||(duePence>0?draftReceipt.paymentStatus!=="paid":draftReceipt.paymentStatus!=="no_payment_required"))throw Error("The verified draft payment receipt needs reconciliation.");
      if(draftReplacementNeedsCreditReview(b,r)){
        if(!r.draftFundingPreflight||r.draftFundingPreflight.version!==1||r.draftFundingPreflight.sessionId!==r.sessionId||r.draftFundingPreflight.amountTotalPence!==duePence||r.draftFundingPreflight.creditAppliedPence!==(r.creditAppliedPence??0))throw new ConvexError({code:"PAID_DRAFT_CREDIT_REVIEW",message:"The replacement checkout did not pass its saved-credit preflight."});
        try{
          const checked=await draftFundingPreflight(ctx,b,r,draftReceipt);
          draftFundingPlan=checked.plan;
          if(!draftFundingPlan||!draftFundingPlan.canonicalSourceCompatible||!draftFundingPlan.canonicalLineCompatible)throw Error("The frozen item funding could not be preserved.");
        }catch(error){throw new ConvexError({code:"PAID_DRAFT_CREDIT_REVIEW",message:error instanceof Error?error.message:"The paid replacement credit allocation needs reconciliation."});}
      }
    }
    if(r.creditOptIn&&(r.creditAppliedPence??0)>0&&(!creditReservation||creditReservation._id!==r.creditReservationId||creditReservation.bookingId!==r.bookingId||creditReservation.state!=="reserved"&&creditReservation.state!=="consumed"||creditReservation.accountId!==r.customerAccountId||creditReservation.amountPence!==r.creditAppliedPence||r.cardDuePence!==Math.max(0,grossPence-creditReservation.amountPence)))throw Error("The saved account-credit allocation no longer matches this addition.");
    if(!r.creditOptIn&&((r.creditAppliedPence??0)!==0||r.creditReservationId))throw Error("The addition has an unselected account-credit allocation.");
    const creditOnly=!r.paymentIntentId&&r.creditOptIn&&(r.cardDuePence??1)===0&&creditReservation?.state==="reserved";
    const verifiedZeroDraft=!!r.draftReplacement&&draftReceipt?.paymentStatus==="no_payment_required"&&(r.cardDuePence??-1)===0;
    if (
      (!r.paymentIntentId && (!r.complimentary || r.securityCharge>0) && !creditOnly && !verifiedZeroDraft) ||
      (!r.draftReplacement && r.holdTotal > 0 && r.status !== "held" && !canDeferAdditionSecurity(b))
    )
      throw Error(
        "Payment and replacement card hold must be ready before items are attached",
      );
    const line = {
      listingId: r.listingId,
      title: r.title,
      start: r.start,
      end: r.end,
      qty: r.qty,
      lineTotal: r.lineTotal,
      dailyRate: r.dailyRate,
      ...(r.lateRateBasis ? { lateRateBasis: r.lateRateBasis } : {}),
    };
    let draftBase:any[]|undefined,draftAdded:any[]|undefined,draftPrecision:"precise"|"day"|"legacy"|undefined;
    if(r.draftReplacement){
      const holds=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",b._id)).collect();
      const base=holds.filter(row=>row.status==="hold"&&!row.extensionRequestId&&!row.externalRef);
      const added=holds.filter(row=>row.status==="hold"&&row.externalRef===`addition:${id}`);
      const listing=await ctx.db.get(r.listingId);
      const expected=listing?.components?.map(component=>JSON.stringify([String(component.inventoryUnitId),component.qty*r.qty])).sort();
      const actual=added.map(row=>JSON.stringify([String(row.inventoryUnitId),row.qty])).sort();
      if(!base.length||!b.stockHoldFingerprint||stockAllocationFingerprint(b,base)!==b.stockHoldFingerprint||!expected?.length||!Number.isSafeInteger(r.qty)||r.qty<1||listing?.components?.some(component=>!Number.isSafeInteger(component.qty)||component.qty<1||!Number.isSafeInteger(component.qty*r.qty))||JSON.stringify(expected)!==JSON.stringify(actual)||added.some(row=>!Number.isSafeInteger(row.qty)||row.qty<1||row.source!=="site"||row.listingId!==r.listingId||row.start!==r.start||row.end!==r.end))throw Error("The paid draft allocation needs reconciliation before equipment can be attached.");
      try{draftPrecision=await assertRentalAllocation(ctx,b,base.map(row=>({...row,status:"confirmed"})));}catch{throw Error("The paid draft allocation needs reconciliation before equipment can be attached.");}
      draftBase=base;draftAdded=added;
    }
    try {
      await assertRenterExposure(ctx, b, [...b.lineItems, line]);
    } catch (e) {
      if(r.draftReplacement)throw Error("The paid draft stock or exposure needs reconciliation before equipment can be attached.");
      if (/unavailable|already reserved|Inventory capacity|£12,000|£15,000|replacement value|overlapping rentals/.test(String(e)))
        return { closed: true };
      throw e;
    }
    await assertFreshSharedStock(ctx);
    try {
      await assertRentalInventory(ctx, [...b.lineItems, line], b._id);
    } catch (e) {
      if(r.draftReplacement)throw Error("The paid draft stock or exposure needs reconciliation before equipment can be attached.");
      if (/unavailable|already reserved|Inventory capacity|£12,000|£15,000|replacement value|overlapping rentals/.test(String(e)))
        return { closed: true, reason: "inventory_or_exposure_unavailable" as const };
      throw e;
    }
    const updatedValues=await replacementValues(ctx,b,[...b.lineItems,line]);
    const updatedValue=[...b.lineItems,line].reduce((sum,li)=>sum+(replacementValueForLine(updatedValues,li)??0)*li.qty,0);
    try{assertScaledEquipmentChangeConsent(b,updatedValue/100);}catch{if(r.draftReplacement)throw Error("The paid draft consent needs reconciliation before equipment can be attached.");return {closed:true};}
    if(hasCashDepositPolicy(b.securityPolicyVersion)&&r.replacementValuePence!==updatedValue){if(r.draftReplacement)throw Error("The paid draft value needs reconciliation before equipment can be attached.");return {closed:true};}
    const stock = r.managerAdditionStock;
    if (managerReceipt !== undefined && !stock) throw Error("This addition has no Rental Manager reservation.");
    const savedProjection = stock?.settlementJson ? JSON.parse(stock.settlementJson).booking : null;
    const savedLine = savedProjection?.lineItems?.at(-1)?.lineInstanceId;
    const identifiedLine = savedLine ? { ...line, lineInstanceId: savedLine as string } :
      withNewBookingLineIdentity(line, reservedBookingLineIdentities(b.lineItems, b.retiredLineInstanceIds));
    let additionWindow: ReturnType<typeof stockWindow> | undefined;
    const reservations = r.draftReplacement ? [] : await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", b._id)).collect();
    const originalReservations = reservations.filter(row => !row.externalRef && !row.extensionRequestId);
    // Keep an amended rental's confirmed allocation in the same time format as its original rows.
    if (originalReservations.some(row => row.endExclusive && (row.status === "confirmed" || row.status === "active"))) {
      const mode = await assertRentalAllocation(ctx, b, originalReservations);
      const updatedBooking = { ...b, lineItems: [...b.lineItems, identifiedLine] };
      const window = stockWindow(bookingStockLines(updatedBooking).at(-1)!, mode === "precise");
      const additionReservations = reservations.filter(row => row.externalRef === `addition:${id}`);
      if (additionReservations.some(row => row.status !== "hold" || row.start !== line.start || row.end !== line.end || row.endExclusive))
        throw Error("The addition stock hold needs reconciliation.");
      await assertRentalAllocation(ctx, updatedBooking, [
        ...originalReservations,
        ...additionReservations.map(row => ({ ...row, ...window, status: "confirmed", lineInstanceId: identifiedLine.lineInstanceId })),
      ]);
      additionWindow = window;
    }
    if (stock) {
      const request = (JSON.parse(stock.requestJson) as Extract<StockRequest, { operation: "reserveAddition" }>).args;
      const revision = stock.sourceRevision + 1;
      const noCard = request.cardDuePence === 0;
      const complimentary = r.complimentary && grossPence === 0 && !r.creditOptIn &&
        !r.creditReservationId && request.creditAppliedPence === 0;
      const paymentMatches = noCard
        ? !stock.sessionId && !r.sessionId && !r.paymentIntentId && (creditOnly || complimentary)
        : stock.sessionId && stock.sessionId === r.sessionId && r.paymentIntentId && r.cardPaidPence === request.cardDuePence;
      if (!stock.fingerprint || !paymentMatches || !additionWindow || b.rmv2Revision !== stock.sourceRevision ||
          (r.creditAppliedPence ?? 0) !== request.creditAppliedPence)
        throw Error("The equipment payment or Rental Manager reservation changed.");
      const physical = [...originalReservations.filter(row => row.status === "confirmed" || row.status === "active"),
        ...reservations.filter(row => row.externalRef === `addition:${id}`).map(row => ({
          ...row, ...additionWindow, externalRef: undefined, lineInstanceId: identifiedLine.lineInstanceId,
          status: b.status === "active" ? "active" as const : "confirmed" as const,
        }))];
      const projection = await loadBookingProjection(ctx, {
        ...b, rmv2Revision: revision, lineItems: [...b.lineItems, identifiedLine], total: b.total + r.lineTotal + r.securityCharge,
      }, physical);
      const canon = (items: typeof request.newItems) => items.map(item => JSON.stringify([item.itemId, item.start, item.returnAt, item.quantity])).sort().join("|");
      if (canon(managerAdditionItems(projection)) !== canon(request.newItems))
        throw Error("The equipment stock windows changed after payment.");
      const evidence = noCard
        ? { kind: "no_card", creditUsedPence: request.creditAppliedPence, currency: "GBP" }
        : { kind: "stripe", sessionId: stock.sessionId, paymentIntentId: r.paymentIntentId,
            cardPaidPence: r.cardPaidPence, creditUsedPence: request.creditAppliedPence, currency: "GBP" };
      if (managerReceipt === undefined) {
        if (stock.settlementJson) return { managerBody: stock.settlementJson };
        projection.rentalRevenue = { version: 1, complete: false as const, currency: "GBP" as const };
        const additionStockSettlement = { requestId: request.requestId, fingerprint: stock.fingerprint, fundingSnapshot: stock.fundingSnapshot, evidence };
        const managerBody = JSON.stringify({ booking: { ...projection, additionStockSettlement } });
        await ctx.db.patch(id, { managerAdditionStock: { ...stock, settlementJson: managerBody } });
        return { managerBody };
      }
      const acknowledgement = managerReceipt?.additionStockAcknowledgement;
      if (!savedProjection || JSON.stringify(savedProjection.additionStockSettlement.evidence) !== JSON.stringify(evidence) ||
          managerReceipt?.ok !== true || managerReceipt.version !== 1 || managerReceipt.bookingId !== String(b._id) ||
          managerReceipt.receivedRevision !== revision || managerReceipt.appliedRevision !== revision ||
          !["applied", "unchanged"].includes(managerReceipt.outcome) || acknowledgement?.requestId !== request.requestId ||
          acknowledgement.fingerprint !== stock.fingerprint || acknowledgement.bookingId !== String(b._id) ||
          acknowledgement.bookingRevision !== revision || acknowledgement.paymentVerified !== false)
        throw Error("Rental Manager has not acknowledged the equipment addition.");
    }
    if(r.creditOptIn&&!r.draftReplacement)await consumeRentalCredit(ctx,"addition",String(r._id), stock ? {deferBookingSync:true} : undefined);
    let amendment:any;
    if(hasCashDepositPolicy(b.securityPolicyVersion)){
      assertAdditionSecurityConsent(r, b);
      amendment={additionId:r._id,accountId:r.customerAccountId,acceptedAt:r.customerAcceptedAt,priorDeposit:b.depositAmount,depositAmount:b.depositAmount+r.securityCharge,priorLimit:b.savedCardLimit,savedCardLimit:r.proposedSavedCardLimit,consentText:r.customerConsentText,replacementValuePence:r.replacementValuePence,sessionId:r.sessionId,paymentIntentId:r.paymentIntentId,draftReplacement:!!r.draftReplacement};
    }
    const nextPaymentLedger = draftFundingPlan ? draftFundingPlan.itemPaymentLedger : !r.draftReplacement && b.itemPaymentLedger?.length === b.lineItems.length && (r.securityCharge ?? 0) === 0 && (r.membershipFee ?? 0) === 0 && (r.creditAppliedPence ?? 0) === 0 && ((r.complimentary && r.lineTotal === 0 && !r.paymentIntentId) || (!!r.paymentIntentId && r.cardPaidPence === Math.round(r.lineTotal * 100))) ? [...b.itemPaymentLedger,{listingId:line.listingId,qty:line.qty,sources:r.paymentIntentId?[{paymentIntentId:r.paymentIntentId,amountPence:r.cardPaidPence!}]:[]}] : undefined;
    const draftLineFunding=draftFundingPlan?.lineFunding?.map((row:any,index:number)=>index===draftFundingPlan.lineFunding.length-1&&b.fundingIdentityVersion==="line-id-v1"?{...row,lineInstanceId:identifiedLine.lineInstanceId}:row);
    const draftCreditSettlement=draftFundingPlan?.additionCreditPence>0&&creditReservation?{
      version:1 as const,additionId:r._id,reservationId:creditReservation._id,sessionId:r.sessionId!,...(draftReceipt?.paymentIntentId?{paymentIntentId:draftReceipt.paymentIntentId}:{}),
      amountTotalPence:draftReceipt!.amountTotalPence,creditAppliedPence:draftFundingPlan.additionCreditPence,state:"reserved" as const,createdAt:Date.now(),
    }:undefined;
    const patch: any = {
      ...(weekendCapUsedPence !== null ? { weekendCapUsedPence } : {}),
      ...(amendment?{securityAmendments:[...(b.securityAmendments??[]),amendment],savedCardLimit:amendment.savedCardLimit,savedCardConsentText:amendment.consentText,laterChargeConsentAt:amendment.acceptedAt}:{}),
      replacementValues: await replacementValues(ctx, b, [...b.lineItems, line]),
      lineItems: [...b.lineItems, identifiedLine],
      ...(draftFundingPlan?{itemPaymentLedgerVersion:1 as const,itemPaymentLedger:nextPaymentLedger,checkoutLineFunding:draftLineFunding,checkoutLineCreditSources:draftFundingPlan.creditSources,creditApplied:draftFundingPlan.creditApplied,refundCreditApplied:draftFundingPlan.refundCreditApplied,earnedCreditApplied:draftFundingPlan.earnedCreditApplied,creditAllocations:draftFundingPlan.allocations}:{}),
      ...(!draftFundingPlan&&b.itemPaymentLedgerVersion === 1 ? {itemPaymentLedger:nextPaymentLedger,...(!nextPaymentLedger?{itemPaymentLedgerRefundIds:undefined}:{})} : {}),
      ...(!draftFundingPlan&&r.draftReplacement && b.checkoutLineFunding ? {checkoutLineFunding:[...b.checkoutLineFunding,{...(b.fundingIdentityVersion === "line-id-v1" ? {lineInstanceId:identifiedLine.lineInstanceId} : {}),listingId:line.listingId,start:line.start,end:line.end,qty:line.qty,gross:line.lineTotal,discount:0,membershipCredit:0,accountCredit:0,card:line.lineTotal}]} : {}),
      subtotal: b.subtotal + r.lineTotal,
      total: b.total + r.lineTotal + r.securityCharge - (draftFundingPlan?.additionCreditPence??0)/100,
      depositAmount: b.depositAmount + r.securityCharge,
      depositHoldAmount: r.holdTotal,
      activeAdditionId: undefined,
      ...(stock ? { rmv2Revision: stock.sourceRevision + 1, rmv2DeliveredRevision: stock.sourceRevision + 1,
        rmv2SyncStatus: "delivered", rmv2SyncDeliveredAt: Date.now(), rmv2SyncError: undefined,
        rmv2SyncDueAt: undefined, rmv2SyncLeaseUntil: undefined } : {}),
    };
    if (
      !r.draftReplacement &&
      r.holdIntentId &&
      r.holdIntentId !== b.stripeDepositIntentId
    ) {
      patch.stripeDepositIntentId = r.holdIntentId;
      patch.depositHoldStatus = "held";
      patch.depositHoldExpiresAt = r.holdExpiresAt;
      patch.depositHoldPreviousIntentIds = [
        ...(b.depositHoldPreviousIntentIds ?? []),
        ...(b.stripeDepositIntentId ? [b.stripeDepositIntentId] : []),
      ];
    }
    if (r.draftReplacement) {
      patch.stripeCheckoutSessionId = r.sessionId;
      patch.checkoutExpectedAmountPence=draftReceipt!.amountTotalPence;
      const membershipFeePence=r.membershipLineProtocol===1?Math.round((r.membershipFee??0)*100):0;
      patch.rentalPaidPence=draftReceipt!.amountTotalPence-membershipFeePence;
      if(draftCreditSettlement){
        patch.draftCreditSettlement=draftCreditSettlement;
        if(creditReservation.checkoutFundingBookingId&&String(creditReservation.checkoutFundingBookingId)!==String(b._id))throw new ConvexError({code:"PAID_DRAFT_CREDIT_REVIEW",message:"The reserved credit is already attached to another checkout."});
        await ctx.db.patch(creditReservation._id,{checkoutFundingBookingId:b._id});
      }
      const combined={...b,...patch},addedLine=bookingStockLines<any>(combined).at(-1)!;
      const promoted=draftAdded!.map(row=>draftPrecision==="legacy"?{...row,externalRef:undefined}:{...row,...stockWindow(addedLine,draftPrecision==="precise"),externalRef:undefined});
      await assertRentalAllocation(ctx,combined,[...draftBase!,...promoted].map(row=>({...row,status:"confirmed"})));
      patch.stockHoldFingerprint=stockAllocationFingerprint(combined,[...draftBase!,...promoted]);
      for(const row of promoted)await ctx.db.patch(row._id,{start:row.start,end:row.end,endExclusive:row.endExclusive,turnaroundBufferMinutes:row.turnaroundBufferMinutes,lineInstanceId:identifiedLine.lineInstanceId,externalRef:undefined});
    }
    if(b.securityWaiverReason==="safe_repeat_kit"&&r.securityCharge>0)patch.securityWaiverReason=undefined;
    if(r.membershipCheckoutId)patch.rentalPaidPence=Math.round((b.total+r.lineTotal+r.securityCharge)*100);
    const deferred=!r.draftReplacement&&canDeferAdditionSecurity(b);
    if(deferred&&(r.holdIntentId||r.securityCreationParams))throw Error("Reconcile the existing addition authorisation before changing the pickup schedule");
    const supplementalInvoice=!r.draftReplacement&&!r.complimentary?buildRentalAdditionInvoice(
      r,
      b,
      Date.now(),
      !r.creditOptIn || !!creditReservation && ["reserved", "consumed"].includes(creditReservation.state),
      !r.holdTotal ? "not_required" : deferred ? "scheduled" : r.holdIntentId ? "held" : "not_required",
    ):undefined;
    if(!r.draftReplacement&&!r.complimentary&&r.lineTotal>0&&!supplementalInvoice)
      throw Error("The paid equipment addition needs an itemised invoice receipt before it can be applied.");
    await ctx.db.patch(b._id, patch);
    if(deferred)await schedulePickupHold(ctx,{...b,...patch},true);
    await ctx.db.patch(id, {
      status: r.draftReplacement ? "applied_draft" : "applied",
      updatedAt: Date.now(),
      ...(supplementalInvoice?{supplementalInvoice:{version:1 as const,...supplementalInvoice,bookingId:b._id,additionId:id}}:{}),
      ...(stock ? { managerAdditionStock: { ...stock, acknowledgedAt: Date.now() } } : {}),
    });
    if(r.draftReplacement)await recordPaidCheckoutReceiptInTransaction(ctx,{bookingId:b._id,...draftReceipt!});
    for (const reservation of reservations)
      if (!r.draftReplacement && reservation.externalRef === `addition:${id}`)
        await ctx.db.patch(reservation._id, {
          ...additionWindow,
          status: b.status === "active" ? "active" : "confirmed",
          lineInstanceId: identifiedLine.lineInstanceId,
          holdExpiresAt: undefined,
          externalRef: undefined,
        });
    if(!r.draftReplacement){
      await note(ctx,b,`Added to your rental: ${r.qty}× ${displayListingTitle(r.title)}. Rental charge £${r.lineTotal.toFixed(2)}${r.securityCharge ? `; refundable security £${r.securityCharge.toFixed(2)}` : ""}.`,
        { kind: "equipment_addition_applied", additionId: id, lineInstanceId: identifiedLine.lineInstanceId });
      await queueRmv2Sync(ctx, b._id);
      await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {bookingId:b._id,kind:"item added",detail:`${r.qty}× ${displayListingTitle(r.title)}. £${r.lineTotal.toFixed(2)} rental charge${r.securityCharge ? ` and £${r.securityCharge.toFixed(2)} refundable security` : ""}.`});
    }
    return { applied: true };
  },
});
/** Persist the exact approved attempt before sending any new card hold. */
export const beginSecurityAuthorization = internalMutation({
  args: { id: v.id("rental_additions"), params: v.string() },
  handler: async (ctx, { id, params }) => {
    const r = await ctx.db.get(id);
    if (!r || r.withdrawalRequestedAt || ["applied", "applied_draft", "refunded", "expired"].includes(r.status)) return { closed: true as const };
    const b = await ctx.db.get(r.bookingId);
    if (!b || b.activeAdditionId !== id || !r.paymentIntentId || b.cancellationDecision || b.returnDecision) return { closed: true as const };
    if (!r.securityCreationPending && !await additionPickupReady(ctx, b, r))
      return { pickupVerificationRequired: true as const };
    const p = JSON.parse(params);
    if (p.amount !== Math.round(r.holdTotal * 100) || p.amount <= 0 || p.currency !== "gbp" || p.capture_method !== "manual" || p.confirm !== true || p.off_session !== true || typeof p.customer !== "string" || !p.customer || typeof p.payment_method !== "string" || !p.payment_method || p.metadata?.rentalAdditionId !== id || p.metadata?.bookingId !== r.bookingId || p.metadata?.purpose !== "replacement_rental_security_hold") throw Error("Security authorisation does not match the saved proposal");
    if (r.securityCreationParams && r.securityCreationParams !== params) throw Error("The prepared security authorisation changed");
    if (!r.securityCreationPending) await ctx.db.patch(id, { securityCreationPending: true, securityCreationPreparedAt: Date.now(), securityCreationParams: params });
    return { closed: false as const, params: r.securityCreationParams ?? params };
  },
});

/** Serialize the withdrawal decision against attachment before provider effects. */
export const beginWithdrawal = internalMutation({
  args: { id: v.id("rental_additions") },
  handler: async (ctx, { id }) => {
    const r = await ctx.db.get(id);
    if (!r) throw Error("Addition missing");
    if (["applied", "applied_draft"].includes(r.status)) throw Error("Applied items are settled through the rental");
    if (["refunded", "expired"].includes(r.status) || r.withdrawalRequestedAt) return r;
    if (r.managerAdditionStock?.settlementJson)
      throw Error("Reconcile the Rental Manager equipment settlement before starting a refund.");
    if (r.managerCreditSwitchSessionId && !r.paymentIntentId)
      throw Error("Finish checking the original equipment payment before withdrawing the quote.");
    const now = Date.now();
    const patch = { withdrawalRequestedAt: now, withdrawalRefundAttemptWindowStartedAt: now, withdrawalRefundExactAmount: true, status: "withdrawing", updatedAt: now };
    await ctx.db.patch(id, patch);
    return { ...r, ...patch };
  },
});

export const recordWithdrawalRefund = internalMutation({
  args: { id: v.id("rental_additions"), paymentIntentId: v.string(), refundId: v.string(), status: v.string(), amountPence: v.number() },
  handler: async (ctx, args) => {
    const r = await ctx.db.get(args.id);
    if (!r?.withdrawalRequestedAt || r.paymentIntentId !== args.paymentIntentId) throw Error("Withdrawal payment mismatch");
    if (r.withdrawalRefundId && r.withdrawalRefundId !== args.refundId) throw Error("Withdrawal refund mismatch");
    const expected = r.cardDuePence ?? Math.round(((r.draftReplacement ? r.baseTotal ?? 0 : 0) + r.lineTotal + r.securityCharge + (r.membershipFee ?? 0)) * 100);
    if (args.amountPence !== expected || !["pending", "requires_action", "succeeded", "failed", "canceled"].includes(args.status)) throw Error("Withdrawal refund result mismatch");
    if (r.withdrawalRefundStatus === "succeeded") return;
    await ctx.db.patch(args.id, { withdrawalRefundId: args.refundId, withdrawalRefundStatus: args.status,
      status: ["failed", "canceled"].includes(args.status) ? "refund_failed" : "refund_pending", updatedAt: Date.now() });
  },
});

export const markWithdrawalRefundReview = internalMutation({
  args: { id: v.id("rental_additions"), paymentIntentId: v.string() },
  handler: async (ctx, { id, paymentIntentId }) => {
    const addition = await ctx.db.get(id);
    if (!addition?.withdrawalRequestedAt || addition.paymentIntentId !== paymentIntentId || addition.withdrawalRefundId || ["applied", "applied_draft", "refunded", "expired"].includes(addition.status)) return false;
    await ctx.db.patch(id, { status: "refund_review", updatedAt: Date.now() });
    await queueOwnerNotification(ctx, { eventKey: `addition-refund-review:${id}`, kind: "deposit_refund_failure", bookingId: addition.bookingId, title: "Addition refund needs attention", body: "Stripe could not confirm the earlier refund. Check the original payment; the rental remains locked." });
    return true;
  },
});

/** Called after the exact checkout subscription has been attested cancelled. */
export const recordMembershipWithdrawal = internalMutation({
  args: { id: v.id("rental_additions"), subscriptionId: v.string() },
  handler: async (ctx, { id, subscriptionId }) => {
    const r = await ctx.db.get(id), member = r?.membershipCheckoutId ? await ctx.db.get(r.membershipCheckoutId) : null;
    if (!r?.withdrawalRequestedAt || !member || member.bookingId !== r.bookingId || member.sessionId !== r.sessionId) throw Error("Membership withdrawal checkout mismatch");
    if (r.withdrawalMembershipSubscriptionId && r.withdrawalMembershipSubscriptionId !== subscriptionId || member.subscriptionId && member.subscriptionId !== subscriptionId) throw Error("Membership withdrawal subscription mismatch");
    const account = await ctx.db.get(member.accountId);
    if (!account || account.stripeSubscriptionId !== subscriptionId || account.membershipStatus !== "canceled") throw Error("Membership cancellation has not been reconciled");
    await ctx.db.patch(id, { withdrawalMembershipSubscriptionId: subscriptionId });
    await ctx.db.patch(member._id, { state: "expired", subscriptionId });
    await ctx.db.patch(account._id, { ...(member.intro !== "none" ? { membershipIntroUsed: true, membershipIntroChoice: member.intro } : {}),
      ...(account.membershipPerksPendingBookingId === r.bookingId ? { membershipPerksPendingBookingId: undefined } : {}) });
  },
});

export const close = fencedInternalMutation({
  args: {
    id: v.id("rental_additions"),
    refunded: v.boolean(),
    preserveBooking: v.optional(v.boolean()),
    expiredSessionId: v.optional(v.string()),
    managerRelease: v.optional(v.any()),
  },
  handler: async (ctx, { id, refunded, preserveBooking, expiredSessionId, managerRelease }) => {
    const r = await ctx.db.get(id);
    if (!r) return;
    if (expiredSessionId !== undefined && (
      r.sessionId !== expiredSessionId || r.draftReplacement || r.paymentIntentId || r.creditReviewReceipt ||
      r.managerCreditSwitchSessionId ||
      r.securityCreationPending || r.holdIntentId || r.withdrawalRequestedAt ||
      !["prepared", "awaiting_acceptance", "awaiting_payment", "expired"].includes(r.status)
    )) throw Error("The equipment payment outcome needs review.");
    if (expiredSessionId !== undefined && await ctx.db.query("rental_addition_payment_receipts")
      .withIndex("by_addition", q => q.eq("additionId", id)).first())
      throw Error("The equipment payment outcome needs review.");
    if (["applied", "applied_draft"].includes(r.status))
      throw Error("Applied items are settled through the rental");
    if (r.status === "refunded" || r.status === "expired") return;
    const stock = r.managerAdditionStock;
    if (stock && (!stock.fingerprint || stock.settlementJson || managerRelease?.fingerprint !== stock.fingerprint ||
        managerRelease.requestId !== JSON.parse(stock.requestJson).args.requestId || managerRelease.bookingId !== String(r.bookingId) ||
        managerRelease.released !== true || managerRelease.paymentVerified !== false))
      throw Error("Rental Manager must release the equipment reservation before the addition can close.");
    if (r.securityCreationPending) throw Error("Wait for the pending security authorisation to be reconciled");
    if (r.withdrawalRequestedAt && r.paymentIntentId && (!refunded || r.withdrawalRefundStatus !== "succeeded")) throw Error("Wait for the withdrawal refund to be confirmed");
    const reservation=await reservationForOperation(ctx,"addition",String(r._id));
    if(r.creditOptIn&&(!reservation||reservation._id!==r.creditReservationId||reservation.bookingId!==r.bookingId||reservation.accountId!==r.customerAccountId||reservation.amountPence!==r.creditAppliedPence))throw Error("The saved account-credit allocation no longer matches this addition.");
    if(!r.creditOptIn&&(reservation||r.creditReservationId||(r.creditAppliedPence??0)!==0))throw Error("The addition has an unselected account-credit allocation.");
    const releasedCredit = await releaseRentalCredit(ctx,"addition",String(r._id),stock ? {deferBookingSync:true} : undefined);
    const b = await ctx.db.get(r.bookingId);
    await ctx.db.patch(id, {
      status: refunded ? "refunded" : "expired",
      updatedAt: Date.now(),
    });
    if(r.draftReplacement&&!preserveBooking&&b?.status==="pending_payment"&&r.membershipCheckoutId){const member=await ctx.db.get(r.membershipCheckoutId);if(member&&["creating","open"].includes(member.state))await ctx.db.patch(member._id,{state:"expired"});}
    if (b?.activeAdditionId === id)
      await ctx.db.patch(
        b._id,
        r.draftReplacement && !preserveBooking && b.status === "pending_payment"
          ? {
              activeAdditionId: undefined,
              status: "cancelled",
              cancelledAt: Date.now(),
            }
          : { activeAdditionId: undefined },
      );
    if (stock && b && (releasedCredit || refunded)) await queueRmv2Sync(ctx, b._id, false);
    const reservations = await ctx.db
      .query("reservations")
      .withIndex("by_booking", (q) => q.eq("bookingId", r.bookingId))
      .collect();
    for (const reservation of reservations)
      if (
        reservation.externalRef === `addition:${id}` ||
        (r.draftReplacement &&
          !preserveBooking &&
          reservation.status === "hold")
      )
        await ctx.db.delete(reservation._id);
    if (b)
      await note(
        ctx,
        b,
        refunded
          ? `The proposed addition of ${displayListingTitle(r.title)} was withdrawn. Its payment is being returned to the card.`
          : r.draftReplacement && !preserveBooking
            ? `The updated checkout for ${displayListingTitle(r.title)} closed without payment. This unpaid rental was cancelled; its conversation remains available.`
            : `The proposed addition of ${displayListingTitle(r.title)} closed without payment. Your rental is unchanged.`,
      );
  },
});

export const open = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await Promise.all(
      [
        "prepared",
        "awaiting_acceptance",
        "awaiting_payment",
        "paid",
        "requires_action",
        "held",
        "failed",
        "withdrawing",
        "refund_pending",
        "refund_failed",
      ].map((status) =>
        ctx.db
          .query("rental_additions")
          .withIndex("by_status_recovery_updated", (q) => q.eq("status", status).eq("recoveryNeedsReview", undefined))
          .order("asc")
          .take(30),
      ),
    );
    return rows
      .flat()
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, 50);
  },
});
export const touch = internalMutation({
  args: { id: v.id("rental_additions") },
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.patch(id, { updatedAt: Date.now() });
  },
});

function additionCreditNeedsReview(booking: Doc<"bookings">, addition: Doc<"rental_additions">) {
  const preflight = addition.draftFundingPreflight;
  const draftFundingReady = !!addition.draftReplacement && !!preflight && preflight.version === 1 &&
    preflight.sessionId === addition.sessionId && preflight.amountTotalPence === addition.cardDuePence &&
    preflight.creditAppliedPence === (addition.creditAppliedPence ?? 0);
  return !!addition.creditReviewReceipt || draftReplacementNeedsCreditReview(booking, addition) && !draftFundingReady;
}

export async function savedAdditionPaymentStatus(ctx: QueryCtx, booking: Doc<"bookings">, accountId: Id<"accounts">) {
  if (!booking.activeAdditionId) return { state: "none" as const };
  const addition = await ctx.db.get(booking.activeAdditionId);
  if (!addition || addition.bookingId !== booking._id ||
    (addition.customerAccountId && addition.customerAccountId !== accountId) ||
    (addition.quoteAcceptance && addition.quoteAcceptance.accountId !== accountId)) return { state: "review" as const };
  const values = [addition.lineTotal, addition.securityCharge, addition.draftReplacement ? addition.baseTotal : 0, addition.membershipFee ?? 0];
  if (!values.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0) ||
    !addition.title?.trim() || !Number.isSafeInteger(addition.qty) || addition.qty < 1) return { state: "review" as const };
  const amountPence = Math.round(((addition.draftReplacement ? addition.baseTotal ?? 0 : 0) + addition.lineTotal + addition.securityCharge + (addition.membershipFee ?? 0)) * 100);
  const creditPence = addition.creditAppliedPence ?? 0;
  const cardPence = addition.cardDuePence ?? amountPence - creditPence;
  if (![amountPence, cardPence, creditPence].every(value => Number.isSafeInteger(value) && value >= 0) ||
    cardPence + creditPence !== amountPence) return { state: "review" as const };
  const details = { title: addition.title.trim().replace(/\s+/g, " ").slice(0, 100), quantity: addition.qty, amountPence, cardPence, creditPence, draftReplacement: !!addition.draftReplacement };
  if (addition.status === "refund_pending" || addition.status === "refund_failed" || addition.status === "legacy_closed") {
    return { ...details, state: "refund_review" as const };
  }
  if (addition.recoveryNeedsReview || additionCreditNeedsReview(booking, addition) || addition.managerCreditSwitchSessionId) return { ...details, state: "payment_review" as const };
  if (addition.withdrawalRequestedAt || addition.status === "withdrawing") return { ...details, state: "withdrawing" as const };
  if (addition.status !== "prepared" && addition.status !== "awaiting_acceptance" && addition.status !== "awaiting_payment") return { state: "review" as const };
  if (!Number.isSafeInteger(addition.createdAt) || additionCheckoutExpiresAt(addition.createdAt) <= Date.now()) {
    return { ...details, state: "deadline_passed" as const };
  }
  if (!await additionPickupReady(ctx, booking, addition) || !await rentalVerificationSourceAllowed(ctx, booking) ||
    (addition.enquiryMessageId && !await equipmentEnquiryCanQuote(ctx, booking, addition.start))) return { ...details, state: "conditions_changed" as const };
  if (addition.status === "awaiting_acceptance" || !additionSecurityConsentCurrent(addition, booking) ||
    (additionQuoteAcceptanceEnabled(addition) && addition.quoteAcceptance?.snapshot !== additionAcceptanceSnapshot(addition, booking))) {
    return { ...details, state: "awaiting_acceptance" as const };
  }
  if (addition.status === "awaiting_payment" && (!addition.sessionId || !addition.paymentUrl || cardPence <= 0)) return { state: "review" as const };
  return { ...details, state: addition.status === "prepared" ? "prepared" as const : "awaiting_payment" as const };
}

export const customerState = query({
  args: { token: v.string(), bookingId: v.id("bookings"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) return null;
    const b = await ownedBooking(ctx, account, bookingId);
    if (!b.activeAdditionId) return null;
    const r = await ctx.db.get(b.activeAdditionId as Id<"rental_additions">);
    if (!r) return null;
    const listing = await ctx.db.get(r.listingId);
    const pickupReady = await additionPickupReady(ctx, b, r);
    if (r.enquiryMessageId && !await equipmentEnquiryCanQuote(ctx, b, r.start) && pickupReady) return null;
    const quoteAcceptanceEnabled = additionQuoteAcceptanceEnabled(r);
    const pairedFundingSwitchAvailable = !r.creditOptIn && !!r.managerAdditionStock?.fingerprint &&
      !!r.sessionId && r.managerAdditionStock.sessionId === r.sessionId && !r.paymentIntentId &&
      !r.managerAdditionStock.settlementJson && !r.withdrawalRequestedAt &&
      (process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL === "true" || r.managerCreditSwitchSessionId === r.sessionId);
    const availableAccountCreditPence=!r.draftReplacement&&(!r.managerAdditionStock||pairedFundingSwitchAvailable)?await availableRentalCreditPence(ctx,account._id):0;
    const creditReviewRequired = additionCreditNeedsReview(b, r);
    const paymentReviewRequired = !!r.recoveryNeedsReview && !["applied", "applied_draft", "refunded", "expired"].includes(r.status);
    const expiresAt = additionCheckoutExpiresAt(r.createdAt);
    const serverNow = Date.now();
    const canShowPaymentLink = serverNow < expiresAt && r.status === "awaiting_payment" && pickupReady &&
      !r.withdrawalRequestedAt && !r.managerCreditSwitchSessionId && !creditReviewRequired && !paymentReviewRequired &&
      additionSecurityConsentCurrent(r, b) && await rentalVerificationSourceAllowed(ctx, b);
    return {
      id: r._id,
      status: r.status,
      title: r.title,
      qty: r.qty,
      start: r.start,
      end: r.end,
      pickupTime: b.pickupTime ?? null,
      returnTime: b.returnTime ?? null,
      quoteAcceptanceRequired: quoteAcceptanceEnabled && ["prepared", "awaiting_acceptance", "awaiting_payment"].includes(r.status) && (!r.quoteAcceptance || r.quoteAcceptance.accountId !== account._id || r.quoteAcceptance.snapshot !== additionAcceptanceSnapshot(r, b)),
      quoteAcceptanceSnapshot: quoteAcceptanceEnabled ? additionAcceptanceSnapshot(r, b) : null,
      quoteAcceptanceEnabled,
      quoteAcceptanceDeadline: r.createdAt + 23 * 3600000,
      imageSources: listingRentalImages(listing),
      rentalCharge: r.lineTotal,
      benefitSaving: r.benefitSaving ?? 0,
      benefitLabel: r.benefitLabel ?? null,
      existingCheckoutBalance: r.draftReplacement ? r.baseTotal ?? 0 : 0,
      amount:
        (r.draftReplacement ? (r.baseTotal ?? 0) : 0) +
        r.lineTotal +
        r.securityCharge +(r.membershipFee??0),
      availableAccountCreditPence,
      pairedFundingSwitchAvailable,
      fundingSwitchPending: !!r.managerCreditSwitchSessionId,
      creditChoiceBeforePayment: r.status === "prepared" && !r.sessionId && !r.sessionCreationPending &&
        !r.draftReplacement && quoteAcceptanceEnabled && !!r.quoteAcceptance &&
        process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL === "true",
      creditChoiceDeadline: r.createdAt + (r.securityCharge === 0 && availableAccountCreditPence >= Math.round(r.lineTotal * 100) ? 24 : 23.5) * 3600000,
      creditOptIn:!!r.creditOptIn,
      creditChoiceSourceSessionId:r.previousPaymentSessionId??null,
      creditReviewRequired,
      paymentReviewRequired,
      draftReplacement:!!r.draftReplacement,
      creditAppliedPence:r.creditAppliedPence??0,
      cardDuePence:r.cardDuePence??Math.max(0,Math.round(((r.draftReplacement?(r.baseTotal??0):0)+r.lineTotal+r.securityCharge+(r.membershipFee??0))*100)-(r.creditAppliedPence??0)),
      securityCharge: r.securityCharge,
      requiresAcceptance:hasCashDepositPolicy(r.securityPolicyVersion)&&!r.customerAcceptedAt,
      securityPolicyVersion:r.securityPolicyVersion,savedCardLimit:r.proposedSavedCardLimit,depositAmount:(r.baseSecurity??0)+r.securityCharge,
      priorSavedCardLimit:r.priorSavedCardLimit,priorDeposit:r.baseSecurity,
      holdTotal: r.holdTotal,
      pickupVerificationRequired: !pickupReady,
      url: canShowPaymentLink ? r.paymentUrl ?? null : null,
      sessionId: r.withdrawalRequestedAt || paymentReviewRequired ? null : r.sessionId ?? null,
      expiresAt,
      securityAcceptanceDeadline: r.createdAt + 23 * 3600000,
      serverNow,
    };
  },
});

export const customerAppliedOutcome = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings"), additionId: v.id("rental_additions") },
  handler: async (ctx, { token, bookingId, additionId }) => {
    const account = await accountForToken(ctx, token);
    if (!account) return null;
    const booking = await ownedBooking(ctx, account, bookingId);
    const addition = await ctx.db.get(additionId);
    if (!addition || addition.bookingId !== booking._id || !["applied", "applied_draft"].includes(addition.status)) return null;
    const creditReservation = addition.creditOptIn ? await reservationForOperation(ctx, "addition", String(addition._id)) : null;
    const creditApplied = !!addition.creditOptIn && !!creditReservation && creditReservation._id === addition.creditReservationId &&
      creditReservation.accountId === account._id && creditReservation.bookingId === booking._id &&
      creditReservation.amountPence === addition.creditAppliedPence && creditReservation.state === "consumed";
    return { id: addition._id, status: addition.status, holdStatus: booking.depositHoldStatus ?? null, creditApplied };
  },
});

export const selectAccountCredit = internalMutation({
  args:{token:v.string(),bookingId:v.id("bookings"),additionId:v.id("rental_additions"),expectedSessionId:v.optional(v.string()),expectedRentalCharge:v.number(),expectedSecurityCharge:v.number(),
    pairedSwitch:v.optional(v.union(v.literal("prepare"),v.literal("expired_unpaid")))},
  handler:async(ctx,a)=>{
    const account=await accountForToken(ctx,a.token);if(!account)throw Error("Sign in to use account credit.");
    const booking=await ownedBooking(ctx,account,a.bookingId),addition=await ctx.db.get(a.additionId);
    if(!await rentalVerificationSourceAllowed(ctx,booking) || (addition?.enquiryMessageId && !await equipmentEnquiryCanQuote(ctx,booking,addition.start)))
      throw Error("Verification source needs checking before choosing account credit.");
    if(!addition||booking.activeAdditionId!==addition._id||addition.bookingId!==booking._id||addition.withdrawalRequestedAt||addition.status==="applied"||addition.status==="applied_draft"||addition.draftReplacement||addition.membershipCheckoutId)throw Error("This item addition is no longer eligible for account credit.");
    if(addition.recoveryNeedsReview)throw Error("The team is checking the payment for this equipment update.");
    if(!await additionPickupReady(ctx,booking,addition))throw Error(additionPickupVerificationMessage);
    assertAdditionQuoteAccepted(addition, booking);
    if(addition.lineTotal!==a.expectedRentalCharge||addition.securityCharge!==a.expectedSecurityCharge)throw Error("The item addition quote changed. Review it again before choosing account credit.");
    if(hasCashDepositPolicy(addition.securityPolicyVersion)&&!addition.customerAcceptedAt)throw Error("Accept the equipment security terms before choosing account credit.");
    if(addition.paymentIntentId)throw Error("Payment has already started. The existing card payment must be resolved first.");
    if(addition.sessionId!==a.expectedSessionId)throw Error("The payment link changed. Refresh the addition and try again.");
    if(addition.creditOptIn){
      if(addition.customerAccountId!==account._id)throw Error("Account-credit choice belongs to another renter.");
      return addition;
    }
    const stock = addition.managerAdditionStock;
    if (stock && (!a.pairedSwitch || !stock.fingerprint || !stock.sessionId || stock.sessionId !== addition.sessionId ||
        stock.settlementJson || booking.rmv2Revision !== stock.sourceRevision || addition.sessionCreationPending ||
        (a.pairedSwitch === "prepare" && process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL !== "true" &&
          addition.managerCreditSwitchSessionId !== stock.sessionId) ||
        (a.pairedSwitch === "expired_unpaid" && addition.managerCreditSwitchSessionId !== stock.sessionId)))
      throw Error("The equipment payment could not be reconciled for a funding change.");
    const availableCreditPence=await availableRentalCreditPence(ctx,account._id);
    if(!additionCreditChoiceAvailable(addition.createdAt,Date.now(),Math.round(addition.lineTotal*100),Math.round(addition.securityCharge*100),availableCreditPence))throw Error("This item quote is too close to expiry to switch payment methods. Ask the team for a fresh quote.");
    if(addition.sessionCreationPending || !addition.sessionId && addition.checkoutProtocolVersion!==2)throw Error("The existing card payment is being checked. Wait for it to be resolved before choosing account credit.");
    const requestedPence=Math.round(addition.lineTotal*100),now=Date.now();
    if(!Number.isSafeInteger(requestedPence)||requestedPence<=0)throw Error("This addition has no rental charge for account credit to cover.");
    if (stock && await ctx.db.query("rental_addition_payment_receipts").withIndex("by_addition", q => q.eq("additionId", addition._id)).first())
      throw Error("The original equipment payment has a receipt and needs to settle first.");
    if (a.pairedSwitch === "prepare" && stock) {
      await ctx.db.patch(addition._id, { managerCreditSwitchSessionId: stock.sessionId, updatedAt: now });
      return addition;
    }
    const reservation=await reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType:"addition",operationId:String(addition._id),requestedPence,expiresAt:addition.createdAt+24*3600000,
      deferBookingSync: !!stock || !addition.sessionId && process.env.DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL === "true",
    });
    if(!reservation)throw Error("No account credit is currently available.");
    const cardDuePence=Math.max(0,Math.round((addition.lineTotal+addition.securityCharge)*100)-reservation.amountPence);
    let updatedStock: ManagerAdditionStock | undefined;
    if (stock) {
      const request = JSON.parse(stock.requestJson) as Extract<StockRequest, { operation: "reserveAddition" }>;
      const fingerprint = stock.fingerprint!, sessionId = stock.sessionId!;
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
        stock.fundingSnapshot, fingerprint, sessionId, reservation._id, reservation.amountPence, cardDuePence,
      ])));
      const fundingSnapshot = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
      const args = { ...request.args, requestId: `${request.args.requestId}_credit`, fundingSnapshot, cardDuePence,
        creditAppliedPence: reservation.amountPence, replaces: { requestId: request.args.requestId, fingerprint, sessionId,
          sessionStatus: "expired" as const, paymentStatus: "unpaid" as const } };
      updatedStock = { sourceRevision: stock.sourceRevision, fundingSnapshot, requestJson: JSON.stringify({ ...request, args }) };
    }
    const patch={creditOptIn:true,creditReservationId:reservation._id,creditAppliedPence:reservation.amountPence,cardDuePence,customerAccountId:account._id,checkoutProtocolVersion:2,sessionCreationPending:false,...(addition.sessionId?{previousPaymentSessionId:addition.sessionId}:{}),sessionId:undefined,paymentUrl:undefined,
      ...(updatedStock ? { managerAdditionStock: updatedStock, managerCreditSwitchSessionId: undefined } : {}),updatedAt:now};
    await ctx.db.patch(addition._id,patch);
    return {...addition,...patch};
  },
});

export const withdrawExpiredCreditSwitch = internalMutation({
  args: { id: v.id("rental_additions"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const addition = await ctx.db.get(id);
    if (!addition || addition.sessionId !== sessionId || addition.creditOptIn || addition.paymentIntentId || addition.status !== "awaiting_payment") return { scheduled: false };
    if (addition.withdrawalRequestedAt) return { scheduled: true };
    const now = Date.now();
    await ctx.db.patch(id, { withdrawalRequestedAt: now, withdrawalRefundAttemptWindowStartedAt: now, withdrawalRefundExactAmount: true, status: "withdrawing", updatedAt: now });
    return { scheduled: true };
  },
});

export const clearVerifiedExpiredFundingSwitch = internalMutation({
  args: { id: v.id("rental_additions"), sessionId: v.string() },
  handler: async (ctx, { id, sessionId }) => {
    const addition = await ctx.db.get(id);
    if (!addition || addition.managerCreditSwitchSessionId !== sessionId || addition.sessionId !== sessionId ||
        addition.creditOptIn || addition.paymentIntentId || addition.withdrawalRequestedAt ||
        Date.now() < addition.createdAt + 24 * 3600000 || addition.managerAdditionStock?.sessionId !== sessionId ||
        addition.managerAdditionStock.settlementJson) return false;
    await ctx.db.patch(id, { managerCreditSwitchSessionId: undefined, updatedAt: Date.now() });
    return true;
  },
});

export const withdrawUnstartedCreditSwitch = internalMutation({
  args: { id: v.id("rental_additions"), creditReservationId: v.id("rental_credit_reservations") },
  handler: async (ctx, { id, creditReservationId }) => {
    const addition = await ctx.db.get(id);
    if (!addition || addition.creditReservationId !== creditReservationId || !addition.creditOptIn || addition.sessionId || addition.sessionCreationPending || addition.paymentIntentId || addition.securityCreationPending || addition.holdIntentId || addition.withdrawalRequestedAt || !["awaiting_payment", "prepared"].includes(addition.status)) return { scheduled: false };
    const now = Date.now();
    await ctx.db.patch(id, { withdrawalRequestedAt: now, withdrawalRefundAttemptWindowStartedAt: now, withdrawalRefundExactAmount: true, status: "withdrawing", updatedAt: now });
    return { scheduled: true };
  },
});

export const acceptSecurity=internalMutation({
 args:{token:v.string(),bookingId:v.id("bookings"),additionId:v.id("rental_additions"),expectedDeposit:v.number(),expectedLimit:v.number(),expectedTerms:v.string(),confirmed:v.boolean()},
 handler:async(ctx,a)=>{
  const account=await accountForToken(ctx,a.token);
  if(!account||!a.confirmed)throw Error("Review and accept the equipment and security update first.");
  const booking=await ownedBooking(ctx,account,a.bookingId);
  const proposal=await ctx.db.get(a.additionId);
  const deposit=(proposal?.baseSecurity??0)+(proposal?.securityCharge??0);
  if(!proposal||proposal.bookingId!==booking._id||!hasCashDepositPolicy(proposal.securityPolicyVersion)||
   a.expectedDeposit!==deposit||a.expectedLimit!==proposal.proposedSavedCardLimit||
   a.expectedTerms!==securityAmendmentTermsSnapshot(proposal.baseSecurity,deposit,proposal.priorSavedCardLimit,proposal.proposedSavedCardLimit,proposal.securityPolicyVersion)){
   throw Error("The equipment proposal changed or expired. Review it again.");
  }
  const consentText=securityAmendmentConsentText(a.expectedLimit,deposit,proposal.priorSavedCardLimit!,proposal.baseSecurity!,proposal.securityPolicyVersion);
  if(proposal.customerAccountId===account._id&&["applied","applied_draft"].includes(proposal.status)&&proposal.customerConsentText===consentText)return proposal;
  if(booking.activeAdditionId!==proposal._id||proposal.withdrawalRequestedAt||proposal.createdAt+23*3600000<=Date.now()||
   booking.depositAmount!==proposal.baseSecurity||booking.savedCardLimit!==proposal.priorSavedCardLimit||booking.securityPolicyVersion!==proposal.securityPolicyVersion){
   throw Error("The equipment proposal changed or expired. Review it again.");
  }
  if(proposal.recoveryNeedsReview)throw Error("The team is checking the payment for this equipment update.");
  if(!await additionPickupReady(ctx,booking,proposal))throw Error(additionPickupVerificationMessage);
  if(proposal.customerAcceptedAt){
   if(proposal.customerAccountId!==account._id||proposal.customerConsentText!==consentText)throw Error("The equipment proposal changed or expired. Review it again.");
   return proposal;
  }
  const acceptedAt=Date.now();
  const patch={customerAcceptedAt:acceptedAt,customerAccountId:account._id,customerConsentText:consentText,status:"prepared" as const,updatedAt:acceptedAt};
  await ctx.db.patch(proposal._id,patch);
  return {...proposal,...patch};
 },
});

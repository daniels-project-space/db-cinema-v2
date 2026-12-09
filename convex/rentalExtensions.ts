import {stockWindow} from "./lib/stockWindows";
import {rentalRefundBlocksNewOperation} from "./lib/rentalRefundFence";
import { extensionCardDuePence, extensionFundingSnapshot } from "../shared/extensionFunding";
import { extensionDecisionSnapshot } from "../shared/extensionDecisionSnapshot";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import {bookingStockLines,rentalWindow,dateLabel,londonRentalInstant} from "../shared/rentalWindow";
import { rentalPricingDays } from "../shared/rentalDuration";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { adminLateBillingLines } from "./lib/adminLateLedger";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { reservationPaymentUnresolved } from "./lib/reservationPayment";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";
import { assertComponentReplacementExtensionPricing } from "./lib/componentReplacementPolicy";
import { query, mutation, internalQuery, internalMutation, internalAction } from "./_generated/server";
import { internalMutation as fencedInternalMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import type { Doc, Id } from "./_generated/dataModel";
import { assertAdmin } from "./adminAuth";
import { hasRentalFinanceReadAccess, assertRentalFinanceWriteAccess } from "./lib/adminRentalFinanceAccess";
import { accountForToken, ownedBooking, postRentalMessage, startRentalRequestHandoff } from "./lib/rentalChat";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { assertRenterExposure, extensionExposureWindows } from "./lib/rentalExposure";
import { assertRentalInventory, RentalCapacityConflictError, RentalInventoryUnavailableError } from "./lib/rentalInventory";
import { assertFreshSharedStock } from "./lib/shared_stock_sync";
import { bookingLineLateDailyRate, lateFeeQuote } from "./lib/lateFee";
import { londonStartOfDay } from "../src/lib/cancellationPolicy";
import { bestBenefit, memberRentalBenefitCandidates } from "../shared/rentalBenefits";
import { allocateSaving, weekendDays } from "../shared/membership";
import { listingRentalImages } from "./lib/catalogImages";
import { assertRenterRentalActionReadyWithSource, renterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { hasExplicitExtensionDate, rentalExtensionItemSelection, requestedExtensionDateDays } from "../shared/rentalExtensionConversation";
import { lensFit, recommendationCompatible } from "../shared/recommendationPolicy";
import { alternativeLensMountFit } from "../shared/gafferAlternativeFit";
import { parseMounts } from "./lib/mount";
import { verifiedKitEvidence } from "./lib/compatibilityEvidence";
import { rentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { availableRentalCreditPence, reserveRentalCredit, releaseRentalCredit, consumeRentalCredit, reservationForOperation, RentalCreditUnavailable } from "./lib/rentalCreditFunding";
import { quote as pricingQuote } from "./lib/pricing";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeBookingChangeRequests } from "./lib/rentalRequestStatus";
import { bookingRequestHistory, bookingRequestSummary } from "./lib/rentalRequestCapabilities";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { queueOwnerNotification } from "./lib/adminPush";
import { weekendCapRemainingPence, weekendCapAfterSaving } from "./lib/weekendBenefitLedger";
import { gafferBookingLineItemsComplete, gafferBookingLineItemsHaveOrderedDates, gafferBookingLineItemsHaveValidQuantities } from "../shared/gafferBookingContext";

import { isAllowedReturnTime, HOURS_LABEL } from "../src/lib/site";

import { rentalUnavailable } from "./lib/marketingInventory";
import { rentableCandidate } from "../shared/recommendationPolicy";
const DAY = 86400000;
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
const baseLines = (b: any) => JSON.stringify([b.lineItems, b.returnTime ?? null]);
const quoteIdentity = (items: any[]) => JSON.stringify(items.map(i => [i.lineIndex, i.listingId, i.title, i.start, i.end, i.qty, i.dailyRate, i.lineTotal]));

async function assertExtensionStockResolved(ctx: any, request: any) {
  const stock = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", request.bookingId)).take(501);
  if (stock.length > 500 || stock.some((row: any) => row.extensionRequestId === request._id && row.status === "hold"))
    throw Error("This extension has inventory to reconcile before closing.");
}

async function expirePendingCreditRequest(ctx: any, requestId: any, now: number) {
  const request = await ctx.db.get(requestId);
  if (!request || request.type !== "extend" || request.status !== "pending" || !request.creditReservationId || !Number.isFinite(request.expiresAt) || request.expiresAt > now) return false;
  const reservation = await reservationForOperation(ctx, "extension", String(request._id));
  if (!reservation || reservation._id !== request.creditReservationId || reservation.accountId !== request.accountId || reservation.bookingId !== request.bookingId || reservation.amountPence !== request.creditAppliedPence || reservation.expiresAt !== request.expiresAt || !["reserved", "released"].includes(reservation.state))
    throw Error("The extension's account-credit reservation needs review.");
  await assertExtensionStockResolved(ctx, request);
  await releaseRentalCredit(ctx, "extension", String(request._id));
  await ctx.db.patch(request._id, { status: "expired", resolvedAt: now });
  await postRentalMessage(ctx, {
    accountId: request.accountId,
    bookingId: request.bookingId,
    sender: "system",
    text: "Your extension request expired before approval. Your rental dates and charges are unchanged. The account credit reservation has been released; check your balance for available credit.",
  });
  return true;
}

async function mutableRental(ctx: any, b: any, ownRequest?: any) {
  await assertRenterRentalActionReadyWithSource(ctx,b);
  if (!b || !["confirmed", "active"].includes(b.status)) throw Error("Only confirmed or collected rentals can be extended.");
  if (!gafferBookingLineItemsHaveOrderedDates(b.lineItems)) throw Error("This rental's item list is incomplete or has an invalid date range. Ask the team to verify it before extending the rental.");
  if (!gafferBookingLineItemsHaveValidQuantities(b.lineItems)) throw Error("A booked item quantity needs a team check before this rental can be extended.");
  await assertSwapStockReconciled(ctx, b._id);
  if (hasBlockingRentalOperation(b,{ownExtensionId:ownRequest}))
    throw Error("Finish the open rental operation first.");
  const reservations = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).collect();
  if (!reservations.length || reservations.some((r: any) => r.source !== "site")) throw Error("Manage this rental through its original booking platform.");
  for (const reservation of reservations) {
    if (["confirmed", "active"].includes(reservation.status) && reservation.externalRef !== undefined)
      throw Error("The rental inventory reference needs reconciliation before an extension.");
    if (reservation.status === "hold" && (ownRequest == null || reservation.extensionRequestId !== ownRequest || reservation.externalRef !== undefined) &&
        await reservationPaymentUnresolved(ctx, reservation)) throw Error("An unresolved rental operation holds inventory. Reconcile it before extending this rental.");
  }
  await assertRentalAllocation(ctx, b, reservations);
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).collect();
  if (refunds.some(rentalRefundBlocksNewOperation)) throw Error("Wait for the open refund to settle first.");
}

async function assertNoOpenRentalChange(ctx: any, bookingId: Id<"bookings">) {
  const summary = await bookingRequestSummary(ctx, bookingId);
  if (!summary.ready) throw Error("This rental has a long request history. Ask the team to review the earlier requests before requesting another change.");
  if (summary.any) throw Error("You already have an open change request for this rental.");
}

function indexes(b: any, selected?: number[]) {
  if (!gafferBookingLineItemsComplete(b?.lineItems)) throw Error("This rental's item list is incomplete. Ask the team to verify it before extending the rental.");
  if (!gafferBookingLineItemsHaveValidQuantities(b.lineItems)) throw Error("A booked item quantity needs a team check before this rental can be extended.");
  const result = selected === undefined ? b.lineItems.map((_: any, i: number) => i) : selected;
  if (!result.length || new Set(result).size !== result.length || result.some((i: number) => !Number.isSafeInteger(i) || !b.lineItems[i])) throw Error("Choose valid rental items.");
  return result as number[];
}

/** A server-owned duration-tier quote; no deposits, delivery charges or stacked promotions. */
async function quoteFor(ctx: any, b: any, extraDays: number, selected?: number[], accountOverride?: any, requestedReturnTime?: string, newLineIndex?: number) {
  if (requestedReturnTime !== undefined && !isAllowedReturnTime(requestedReturnTime)) throw Error(`Choose a return time within ${HOURS_LABEL} (London time).`);
  await assertFreshSharedStock(ctx);
  if (!Number.isSafeInteger(extraDays) || extraDays < 1 || extraDays > 30) throw Error("Choose between 1 and 30 extra days.");
  const chosen = indexes(b, selected);
  await assertComponentReplacementExtensionPricing(ctx, b, chosen);
  const chosenLines = chosen.map(i => b.lineItems[i]);
  const today = londonStartOfDay(Date.now());
  if (chosenLines.some(li => li.end === today && !(li.returnTime === undefined ? b.returnTime : li.returnTime)))
    throw Error("The return time needs a team check before this rental can be extended today.");
  if (chosenLines.some(li => li.end < today) || lateFeeQuote(chosenLines, b.returnTime ?? null, Date.now()).breakdown.length)
    throw Error("This return is already due. Please ask the team in chat about additional rental time.");
  const items = await Promise.all(chosen.map(async lineIndex => {
    const li = b.lineItems[lineIndex], listing = await ctx.db.get(li.listingId);
    const unitRate = listing?.pricing?.daily;
    if (!Number.isFinite(unitRate) || unitRate <= 0) throw Error("An item needs a team price before it can be extended.");
    const originalReturnTime = li.returnTime === undefined ? b.returnTime : li.returnTime;
    if (requestedReturnTime && !originalReturnTime) throw Error("The original return time needs a team check before this extension can be priced.");
    const chargeDays = requestedReturnTime && originalReturnTime
      ? rentalPricingDays(li.end, li.end + extraDays * DAY, originalReturnTime, requestedReturnTime)
      : extraDays;
    if (chargeDays > 30) throw Error("Extensions are limited to 30 chargeable days.");
    const pricing = pricingQuote(listing.pricing, chargeDays);
    const adjustment = li.physicalAllocation?.extensionAdjustmentPence?.[chargeDays - 1] ?? 0;
    const totalPence = Math.round(pricing.total * 100) + adjustment;
    if (!Number.isSafeInteger(totalPence) || totalPence < 0) throw Error("The substituted kit extension price needs review.");
    const dailyRate = li.physicalAllocation ? Math.round(totalPence * li.qty / chargeDays) / 100 : Math.round(pricing.perDay * li.qty * 100) / 100;
    const start = li.end + DAY, end = li.end + extraDays * DAY;
    const previousAdjustment = li.physicalAllocation?.extensionAdjustmentPence?.[chargeDays - 2] ?? 0;
    const previousTotalPence = Math.round(pricingQuote(listing.pricing, chargeDays - 1).total * 100) + previousAdjustment;
    if (li.physicalAllocation && chargeDays > 1 && previousTotalPence < 0) throw Error("The substituted kit extension price needs review.");
    const weekendSavingPence = weekendDays(start, end)
      ? Math.max(0, totalPence - previousTotalPence) * li.qty
      : 0;
    return { lineIndex, listingId: li.listingId, title: li.title, start, end, qty: li.qty, dailyRate, lineTotal: totalPence * li.qty / 100, weekendSavingPence };
  }));
  const grossPence = items.reduce((sum, item) => sum + Math.round(item.lineTotal * 100), 0);
  const account = await rentalBenefitAccount(ctx, accountOverride ?? (b.accountId ? await ctx.db.get(b.accountId) : null));
  const benefitCandidates = memberRentalBenefitCandidates({
    account,
    subtotalPence: grossPence,
    weekendSavingPence: items.reduce((sum,item)=>sum+item.weekendSavingPence,0),
  });
  const weekendRemaining = weekendCapRemainingPence(b);
  const weekendCandidate = benefitCandidates.find(candidate => candidate.kind === "weekend")!;
  if (weekendCandidate.savingPence > 0 && weekendRemaining === null) throw Error("This rental's weekend allowance needs team review before the extension can be priced.");
  weekendCandidate.savingPence = Math.min(weekendCandidate.savingPence, weekendRemaining ?? 0);
  const benefit = bestBenefit(benefitCandidates);
  const discountedLineTotals = allocateSaving(items.map(item => item.lineTotal), benefit.savingPence / 100);
  const pricedItems = items.map(({weekendSavingPence: _weekendSavingPence,...item}, index) => ({ ...item, lineTotal: discountedLineTotals[index] }));
  const benefitSaving = benefit.savingPence / 100;
  const proposed = bookingStockLines<any>(b).map((li: any, i: number) => chosen.includes(i) ? { ...li, end: li.end + extraDays * DAY, ...(requestedReturnTime ? { returnTime: requestedReturnTime } : {}) } : li);
  await assertRenterExposure(ctx, b, proposed, extensionExposureWindows(b, proposed, chosen, newLineIndex));
  const cache = { records: new Map(), reservations: new Map() };
  await assertRentalInventory(ctx, proposed, b._id, cache);
  return { items: pricedItems, proposed, priceDelta: Math.round(pricedItems.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100, benefitKind: benefit.kind, benefitLabel: benefitSaving > 0 ? benefit.label : undefined, benefitSaving };
}


async function quoteSelection(ctx: any, b: any, account: any, extraDays: number, chosen: number[], requestedReturnTime?: string) {
  const benefitAccount = await rentalBenefitAccount(ctx, account);
  try {
    const q = await quoteFor(ctx, b, extraDays, chosen, benefitAccount, requestedReturnTime);
    return {
      available: true,
      partialAvailability: false,
      availableIndexes: chosen,
      individuallyAvailableIndexes: chosen,
      selectionConflictItems: [],
      unavailableItems: [],
      items: q.items,
      priceDelta: q.priceDelta,
      benefitKind: q.benefitKind,
      benefitLabel: q.benefitLabel ?? "",
      benefitSaving: q.benefitSaving,
      baseLines: baseLines(b),
    };
  } catch (fullError: any) {
    const individuallyAvailableIndexes: number[] = [];
    const unavailableItems: { lineIndex: number; title: string; qty: number; reason: string; stockBlocked: boolean }[] = [];
    for (const lineIndex of chosen) {
      try {
        await quoteFor(ctx, b, extraDays, [lineIndex], benefitAccount, requestedReturnTime);
        individuallyAvailableIndexes.push(lineIndex);
      } catch (itemError: any) {
        const line = b.lineItems[lineIndex];
        unavailableItems.push({
          lineIndex,
          title: line.title,
          qty: line.qty,
          reason: itemError?.message ?? "This item could not be extended for those dates.",
          stockBlocked: itemError instanceof RentalInventoryUnavailableError,
        });
      }
    }
    const availableIndexes: number[] = [];
    const selectionConflictItems: { lineIndex: number; title: string; qty: number; reason: string }[] = [];
    for (const lineIndex of individuallyAvailableIndexes) {
      try {
        await quoteFor(ctx, b, extraDays, [...availableIndexes, lineIndex], benefitAccount, requestedReturnTime);
        availableIndexes.push(lineIndex);
      } catch (selectionError: any) {
        const line = b.lineItems[lineIndex];
        if (selectionError instanceof RentalCapacityConflictError) selectionConflictItems.push({
          lineIndex,
          title: line.title,
          qty: line.qty,
          reason: "This item can be extended on its own, but conflicts with another selected item.",
        });
        else unavailableItems.push({ lineIndex, title: line.title, qty: line.qty, reason: selectionError?.message ?? "This item could not be checked.", stockBlocked: selectionError instanceof RentalInventoryUnavailableError });
      }
    }
    if (!availableIndexes.length) {
      return {
        available: false,
        partialAvailability: false,
        availableIndexes,
        individuallyAvailableIndexes,
        selectionConflictItems,
        unavailableItems,
        items: [],
        priceDelta: 0,
        benefitKind: "none",
        benefitLabel: "",
        benefitSaving: 0,
        reason: fullError?.message ?? "We could not check the selected items. Please ask the team for help.",
        baseLines: baseLines(b),
      };
    }
    const q = await quoteFor(ctx, b, extraDays, availableIndexes, benefitAccount, requestedReturnTime);
    return {
      available: true,
      partialAvailability: unavailableItems.length > 0 || selectionConflictItems.length > 0,
      availableIndexes,
      individuallyAvailableIndexes,
      selectionConflictItems,
      unavailableItems,
      items: q.items,
      priceDelta: q.priceDelta,
      benefitKind: q.benefitKind,
      benefitLabel: q.benefitLabel ?? "",
      benefitSaving: q.benefitSaving,
      baseLines: baseLines(b),
    };
  }
}

async function customer(ctx: any, token: string, bookingId: any) {
  const a = await accountForToken(ctx, token, true);
  if (!a || a.blockedAt) throw Error("Please sign in again.");
  return { a, b: await ownedBooking(ctx, a, bookingId) };
}

async function requestStillOwned(ctx: any, request: any, booking: any) {
  const account = await ctx.db.get(request.accountId);
  return rentalOwnedByAccount(ctx, booking, account);
}


async function buildGafferPreview(ctx: any, { accountId, bookingId, extraDays, requestText, dateRequestText, selectedIndexes, requestedReturnTime }: { accountId: any; bookingId: any; extraDays?: number; requestText?: string; dateRequestText?: string; selectedIndexes?: number[]; requestedReturnTime?: string }) {
    const account = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null || account.emailVerificationRequired === true) {
      return { bookingId, quoteStatus: "unavailable" as const, availableIndexes: [], items: [], unavailableItems: [], reason: "This rental needs help from the team.", approvalRequired: true, paymentLinkAfterApprovalOnly: true, datesChanged: false };
    }
    let b: any;
    try { b = await ownedBooking(ctx, account, bookingId); }
    catch {
      return { bookingId, quoteStatus: "unavailable" as const, availableIndexes: [], items: [], unavailableItems: [], reason: "This rental could not be checked.", approvalRequired: true, paymentLinkAfterApprovalOnly: true, datesChanged: false };
    }
    if (!gafferBookingLineItemsHaveOrderedDates(b.lineItems)) {
      return { bookingId, quoteStatus: "unavailable" as const, availableIndexes: [], items: [], unavailableItems: [], reason: "This rental's item list is incomplete. Ask the team to verify it before checking an extension.", approvalRequired: true, paymentLinkAfterApprovalOnly: true, datesChanged: false };
    }
    if (!gafferBookingLineItemsHaveValidQuantities(b.lineItems)) {
      return { bookingId, quoteStatus: "unavailable" as const, availableIndexes: [], items: [], unavailableItems: [], reason: "A booked item quantity needs a team check before checking an extension.", approvalRequired: true, paymentLinkAfterApprovalOnly: true, datesChanged: false };
    }
    const rentalListings: any[] = await Promise.all((b.lineItems ?? []).map((line: any) => ctx.db.get(line.listingId)));
    const originalItems = (b.lineItems ?? []).map((line: any, index: number) => {
      const listing: any = rentalListings[index];
      return {
        index,
        listingId: line.listingId,
        ...(listing?.slug ? { slug: listing.slug } : {}),
        title: line.title ?? listing?.title ?? "Rental item",
        qty: line.qty,
        originalEnd: line.end,
        originalReturnTime: line.returnTime === undefined ? b.returnTime ?? null : line.returnTime,
        imageSources: listingRentalImages(listing).slice(0, 4),
      };
    });
    const cardBase = {
      version: 1 as const,
      bookingId,
      availableIndexes: [] as number[],
      approvalRequired: true as const,
      paymentLinkAfterApprovalOnly: true as const,
      datesChanged: false as const,
    };
    const selection = requestText
      ? rentalExtensionItemSelection(requestText, originalItems)
      : { kind: "all" as const };
    if (selection.kind === "clarify") {
      return {
        ...cardBase,
        quoteStatus: "clarify" as const,
        items: [],
        unavailableItems: [],
        matchingTitles: selection.titles,
        ...(selection.reason ? { clarificationReason: selection.reason } : {}),
      };
    }
    const chosen = selectedIndexes !== undefined ? indexes(b, selectedIndexes) : selection.kind === "selected" ? indexes(b, selection.lineIndexes) : indexes(b);
    const selectedOriginalItems = originalItems.filter((item: any) => chosen.includes(item.index));
    const notSelectedItems = originalItems.filter((item: any) => !chosen.includes(item.index));
    const dateText = dateRequestText ?? requestText;
    if (dateText && (extraDays === undefined || hasExplicitExtensionDate(dateText))) {
      const dateDays = requestedExtensionDateDays(dateText, selectedOriginalItems.map((item: any) => item.originalEnd));
      extraDays = dateDays !== null && (extraDays === undefined || extraDays === dateDays) ? dateDays : undefined;
    }
    try {
      await assertNoOpenRentalChange(ctx, b._id);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Ask the team to check the rental before requesting a change.";
      return { ...cardBase, quoteStatus: "unavailable" as const, items: [], unavailableItems: [], reason };
    }
    if (!Number.isFinite(extraDays)) {
      return {
        ...cardBase,
        quoteStatus: "duration_required" as const,
        items: selectedOriginalItems.map((item: any) => ({ ...item, availability: "unchecked" as const })),
        unavailableItems: [],
        notSelectedItems,
      };
    }
    if (!Number.isSafeInteger(extraDays) || extraDays! < 1 || extraDays! > 30) {
      const reason = "Choose between 1 and 30 extra days.";
      return {
        ...cardBase,
        quoteStatus: "unavailable" as const,
        extraDays,
        items: [],
        unavailableItems: selectedOriginalItems.map((item: any) => ({ ...item, reason, alternatives: [] })),
        reason,
      };
    }
    if (!["confirmed", "active"].includes(b.status) || !Array.isArray(b.lineItems) || !b.lineItems.length) {
      const reason = "Only a confirmed or collected rental can be extended.";
      return {
        ...cardBase,
        quoteStatus: "unavailable" as const,
        extraDays,
        items: [],
        unavailableItems: selectedOriginalItems.map((item: any) => ({ ...item, reason, alternatives: [] })),
        reason,
      };
    }
    try {
      await mutableRental(ctx, b);
    } catch (error: any) {
      const reason = error?.message ?? "This rental needs a team check before it can be extended.";
      return {
        ...cardBase,
        quoteStatus: "unavailable" as const,
        extraDays,
        items: [],
        unavailableItems: selectedOriginalItems.map((item: any) => ({ ...item, reason, alternatives: [] })),
        reason,
      };
    }
    const quoted = await quoteSelection(ctx, b, account, extraDays!, chosen, requestedReturnTime);
    const availableItems = (quoted.items ?? []).map((item: any) => {
      const original = originalItems[item.lineIndex];
      return {
        ...original,
        proposedEnd: item.end,
        days: extraDays,
        dailyRate: item.dailyRate,
        lineTotal: item.lineTotal,
        availability: "available" as const,
      };
    });
    const unavailableRows = [...(quoted.unavailableItems ?? []), ...(quoted.selectionConflictItems ?? [])];
    const unavailableItems = await Promise.all(unavailableRows.map(async (unavailable: any) => {
      const original = originalItems[unavailable.lineIndex];
      const line = b.lineItems[unavailable.lineIndex];
      const listing: any = await ctx.db.get(line?.listingId);
      const stockBlocked = unavailable.stockBlocked === true;
      const selectionConflict = (quoted.selectionConflictItems ?? []).some((row: any) => row.lineIndex === unavailable.lineIndex);
      let alternatives: any[] = [];
      if ((stockBlocked || selectionConflict) && listing?.category) {
        const replacementIndexes = [...new Set([...(quoted.availableIndexes ?? []), unavailable.lineIndex])];
        const compatibilityContext = rentalListings.filter((_: any, index: number) => index !== unavailable.lineIndex);
        const compatibilityContextComplete = compatibilityContext.every((item: any) => !!item);
        let compatibilityEvidence: any[] = [];
        if (compatibilityContextComplete && compatibilityContext.length) {
          try { compatibilityEvidence = await verifiedKitEvidence(ctx); } catch { compatibilityEvidence = []; }
        }
        const candidates = await ctx.db.query("listings")
          .withIndex("by_category_active_demand", (q: any) => q.eq("category", listing.category).eq("active", true))
          .order("desc")
          .take(24);
        for (const candidate of candidates) {
          if (alternatives.length >= 2) break;
          if (String(candidate._id) === String(line.listingId) || rentalUnavailable(candidate) || !rentableCandidate(candidate) ||
              !listing.itemType || candidate.itemType !== listing.itemType) continue;
          if (!Array.isArray(candidate.components) || !candidate.components.length
            || !candidate.components.every((component: any) => !!component.inventoryUnitId && Number.isSafeInteger(component.qty) && component.qty > 0)
            || !Number.isFinite(candidate.pricing?.daily) || candidate.pricing.daily <= 0) continue;
          if (!compatibilityContextComplete) continue;
          if (compatibilityContext.length && !recommendationCompatible(candidate, compatibilityContext, compatibilityEvidence)) continue;
          if (listing.itemType === "lens" && (alternativeLensMountFit(candidate.specs?.mount, parseMounts(listing.specs?.mount)) !== "native" ||
              compatibilityContext.filter((item: any) => item.itemType === "camera-body").some((camera: any) => lensFit(candidate, [camera]) !== "native"))) continue;
          const alternativeLine = {
            listingId: candidate._id,
            title: candidate.title,
            qty: line.qty,
            start: line.end + DAY,
            end: line.end,
            pickupTime: line.pickupTime === undefined ? b.pickupTime ?? null : line.pickupTime,
            returnTime: line.returnTime === undefined ? b.returnTime ?? null : line.returnTime,
          };
          const alternativeRental = {
            _id: b._id,
            accountId: account._id,
            guestEmail: b.guestEmail ?? account.email,
            weekendCapUsedPence: b.weekendCapUsedPence,
            pickupTime: b.pickupTime ?? null,
            returnTime: b.returnTime ?? null,
            lineItems: replacementIndexes.map((index: number) => index === unavailable.lineIndex ? alternativeLine : b.lineItems[index]),
          };
          try {
            const alternativeIndex = replacementIndexes.indexOf(unavailable.lineIndex);
            const combinedQuote = await quoteFor(ctx, alternativeRental, extraDays!, alternativeRental.lineItems.map((_: any, index: number) => index), account, requestedReturnTime, alternativeIndex);
            if (!combinedQuote.items.some((item: any) => item.lineIndex === alternativeIndex)) continue;
            const quote = await quoteFor(ctx, { ...alternativeRental, lineItems: [alternativeLine] }, extraDays!, [0], account, requestedReturnTime, 0);
            const imageSources = listingRentalImages(candidate).slice(0, 4);
            if (!imageSources.length) continue;
            alternatives.push({
              listingId: candidate._id,
              ...(candidate.slug ? { slug: candidate.slug } : {}),
              title: candidate.title,
              qty: line.qty,
              imageSources,
              days: extraDays,
              dailyRate: quote.items[0].dailyRate,
              total: quote.priceDelta,
              ...(quote.benefitSaving > 0 ? { benefit: { label: quote.benefitLabel, saving: quote.benefitSaving } } : {}),
              availability: "available" as const,
              informationalOnly: true as const,
            });
          } catch {
            // An alternative is shown only after the same live inventory and member-price checks pass.
          }
        }
      }
      return {
        ...(original ?? {
          index: unavailable.lineIndex,
          listingId: line?.listingId,
          title: unavailable.title ?? "Rental item",
          qty: unavailable.qty ?? line?.qty ?? 1,
          originalEnd: line?.end ?? 0,
          originalReturnTime: line?.returnTime === undefined ? b.returnTime ?? null : line?.returnTime,
          imageSources: listingRentalImages(listing).slice(0, 4),
        }),
        reason: unavailable.reason,
        stockBlocked,
        selectionConflict,
        alternatives,
      };
    }));
    const quoteStatus = !quoted.availableIndexes.length
      ? "unavailable" as const
      : quoted.partialAvailability
        ? "partial" as const
        : "available" as const;
    return {
      ...cardBase,
      quoteStatus,
      extraDays,
      ...(quoted.available ? { total: quoted.priceDelta } : {}),
      ...((quoted.benefitSaving ?? 0) > 0 ? { benefit: { label: quoted.benefitLabel, saving: quoted.benefitSaving } } : {}),
      availableIndexes: quoted.availableIndexes,
      items: availableItems,
      unavailableItems,
      notSelectedItems,
      ...(quoted.reason ? { reason: quoted.reason } : {}),
    };
}
export const gafferPreview = internalQuery({
  args: { accountId: v.id("accounts"), bookingId: v.id("bookings"), extraDays: v.optional(v.number()), requestText: v.optional(v.string()), dateRequestText: v.optional(v.string()) },
  handler: buildGafferPreview,
});
export const renterAlternatives = query({
  args: { token: v.string(), bookingId: v.id("bookings"), extraDays: v.number(), lineItemIndexes: v.array(v.number()), requestedReturnTime: v.string() },
  handler: async (ctx, args) => {
    const { a } = await customer(ctx, args.token, args.bookingId);
    return await buildGafferPreview(ctx, { accountId: a._id, bookingId: args.bookingId, extraDays: args.extraDays, selectedIndexes: args.lineItemIndexes, requestedReturnTime: args.requestedReturnTime });
  },
});
export const quote = query({
  args: { token: v.string(), bookingId: v.id("bookings"), extraDays: v.number(), lineItemIndexes: v.optional(v.array(v.number())), requestedReturnTime: v.optional(v.string()), refreshKey: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { a, b } = await customer(ctx, args.token, args.bookingId);
    try {
      await mutableRental(ctx, b);
      await assertNoOpenRentalChange(ctx, b._id);
      const chosen = indexes(b, args.lineItemIndexes);
      return {...await quoteSelection(ctx, b, a, args.extraDays, chosen, args.requestedReturnTime),requestedReturnTime:args.requestedReturnTime,availableAccountCreditPence:await availableRentalCreditPence(ctx,a._id)};
    } catch (e: any) {
      return {
        available: false,
        partialAvailability: false,
        availableIndexes: [],
        individuallyAvailableIndexes: [],
        selectionConflictItems: [],
        unavailableItems: [],
        items: [],
        priceDelta: 0,
        benefitKind: "none",
        benefitLabel: "",
        benefitSaving: 0,
        baseLines: "",
        reason: e.message,
        requestedReturnTime: args.requestedReturnTime,
        availableAccountCreditPence: 0,
      };
    }
  },
});

export const adminLatePreview = query({
  args: { token: v.string(), bookingId: v.id("bookings"), lineItemIndexes: v.optional(v.array(v.number())), draftSnapshot: v.optional(v.string()) },
  handler: async (ctx, { token, bookingId, lineItemIndexes, draftSnapshot }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const booking = await ctx.db.get(bookingId);
    if (draftSnapshot && (!booking || await lateOfferDraftSnapshot(booking) !== draftSnapshot)) return null;
    await mutableRental(ctx, booking);
    const selected = indexes(booking, lineItemIndexes);
    const lines = selected.map(index => booking!.lineItems[index]);
    const late = lateFeeQuote(lines, booking!.returnTime ?? null, Date.now());
    const needsReconciliation = !!booking!.lateFeeStatus || !!booking!.lateFeeIntentId || !!booking!.lateFeeChargingAt || (booking!.lateFeeAmount ?? 0) > 0 || (booking!.lateFeePaidFromHold ?? 0) > 0 || (booking!.lateFeePaidFromCard ?? 0) > 0;
    const oneDayRates = lines.map((line,index) => {
      const returnTime = line.returnTime === undefined ? booking!.returnTime : line.returnTime;
      const overdue = returnTime ? lateFeeQuote([line], booking!.returnTime ?? null, Date.now()).breakdown.length > 0 : false;
      const rate = bookingLineLateDailyRate(booking!,line);
      const requiresManualRate = rate === null;
      return {lineIndex:selected[index],overdue,requiresManualRate,missingReturnTime:!returnTime,...(rate !== null && overdue ? {amountPence:Math.round(rate * 100)} : {})};
    });
    const missingRates = oneDayRates.some(rate => rate.requiresManualRate || rate.missingReturnTime);
    const linkedAccount = booking!.accountId ? await ctx.db.get(booking!.accountId) : null;
    const offerUnavailableReason = !linkedAccount ? "Link a renter account before sending this offer." : !lateOfferSendAvailable() ? "Sending late-extension offers is not enabled yet." : undefined;
    return { selected, overdue: late.breakdown.length > 0, suggestedOneDayPence: oneDayRates.reduce((sum, item) => sum + (item.amountPence ?? 0), 0), oneDayRates, missingRates, needsReconciliation, offerSendAvailable: !offerUnavailableReason, ...(offerUnavailableReason ? {offerUnavailableReason} : {}), paymentLinkAvailable: false as const };
  },
});

type AdminLateQuoteInput = { bookingId:Id<"bookings">; draftSnapshot?:string; lineItemIndexes?:number[]; lateDays:number; targetEnd:number; requestedReturnTime:string; manualRates?:{lineIndex:number;dailyPence:number;confirmed:true}[]; customFee?:{description:string;amountPence:number} };

function lateOfferSendAvailable() {
  const stripeKey = process.env.STRIPE_SECRET_KEY ?? "";
  return process.env.RENTAL_LATE_EXTENSION_ENABLED === "true" && !!stripeKey && (process.env.RENTAL_CHECKOUT_ENABLED === "true" || /^(sk|rk)_test_/.test(stripeKey));
}

async function lateOfferFingerprint(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function lateOfferDraftSnapshot(booking: Doc<"bookings">) {
  return lateOfferFingerprint(JSON.stringify([
    booking._id, booking.accountId ?? null, booking.status, booking.lineItems,
    booking.pickupTime ?? null, booking.returnTime ?? null, booking.discount ?? 0,
  ]));
}

async function adminLateQuoteFor(ctx: any, args: AdminLateQuoteInput) {
      const booking = await ctx.db.get(args.bookingId);
      if (args.draftSnapshot && (!booking || await lateOfferDraftSnapshot(booking) !== args.draftSnapshot))
        throw Error("The rental items or return details changed. Reopen the late offer to review them.");
      await mutableRental(ctx, booking);
      await assertFreshSharedStock(ctx);
      if (booking!.lateFeeStatus || booking!.lateFeeIntentId || booking!.lateFeeChargingAt || (booking!.lateFeeAmount ?? 0) > 0 || (booking!.lateFeePaidFromHold ?? 0) > 0 || (booking!.lateFeePaidFromCard ?? 0) > 0) throw Error("An existing late charge needs reconciliation first.");
      if (!Number.isSafeInteger(args.lateDays) || args.lateDays < 1 || args.lateDays > 30 || !Number.isSafeInteger(args.targetEnd) || dateLabel(args.targetEnd) !== args.targetEnd || !isAllowedReturnTime(args.requestedReturnTime) || londonRentalInstant(args.targetEnd, args.requestedReturnTime) <= Date.now()) throw Error("Choose the late days and a future return date and time.");
      if (args.customFee && (args.customFee.description.trim().length < 3 || args.customFee.description.length > 120 || !Number.isSafeInteger(args.customFee.amountPence) || args.customFee.amountPence < 1 || args.customFee.amountPence > 100000000)) throw Error("Enter a description and a valid additional fee.");
      const chosen = indexes(booking, args.lineItemIndexes);
      await assertComponentReplacementExtensionPricing(ctx, booking, chosen);
      const manualRates = args.manualRates ?? [];
      if (manualRates.length > chosen.length || new Set(manualRates.map(rate => rate.lineIndex)).size !== manualRates.length || manualRates.some(rate => !chosen.includes(rate.lineIndex) || rate.confirmed !== true || !Number.isSafeInteger(rate.dailyPence) || rate.dailyPence < 1 || rate.dailyPence > 100000000)) throw Error("Review the manual late rates.");
      const entries = await Promise.all(chosen.map(async index => {
        const line = booking!.lineItems[index], returnTime = line.returnTime === undefined ? booking!.returnTime : line.returnTime;
        if (!returnTime) throw Error("A selected item needs an agreed return time.");
        const requiresManualRate = bookingLineLateDailyRate(booking!,line) === null;
        const manualRate = manualRates.find(rate => rate.lineIndex === index);
        if (requiresManualRate !== !!manualRate) throw Error(requiresManualRate ? "Confirm a manual one-day amount for the selected item." : "Manual rates are only needed when the saved rate is ambiguous.");
        const late = lateFeeQuote([line], booking!.returnTime ?? null, Date.now()).breakdown[0];
        if (!late || args.lateDays > late.days) throw Error("Late days cannot exceed the overdue period for any selected item.");
        const coveredEnd = dateLabel(line.end) + args.lateDays * DAY;
        if (londonRentalInstant(args.targetEnd, args.requestedReturnTime) <= londonRentalInstant(coveredEnd, returnTime)) throw Error("The new return must be after the covered late period.");
        const listing = await ctx.db.get(line.listingId);
        if (!listing?.active || !Number.isFinite(listing.pricing?.daily) || listing.pricing.daily <= 0) throw Error("A selected item needs a current extension price.");
        const days = rentalPricingDays(coveredEnd, args.targetEnd, returnTime, args.requestedReturnTime);
        if (days > 30) throw Error("Extensions are limited to 30 days.");
        const adjustment = line.physicalAllocation?.extensionAdjustmentPence?.[days - 1] ?? 0;
        const extensionPence = Math.round(pricingQuote(listing.pricing, days).total * 100) + adjustment;
        const previousAdjustment = line.physicalAllocation?.extensionAdjustmentPence?.[days - 2] ?? 0;
        const previousPence = Math.round(pricingQuote(listing.pricing, days - 1).total * 100) + previousAdjustment;
        const lateDailyPence = manualRate?.dailyPence ?? Math.round(late.dailyRate * 100);
        const latePence = lateDailyPence * args.lateDays;
        if (!Number.isSafeInteger(extensionPence) || extensionPence < 0 || days > 1 && previousPence < 0 || !Number.isSafeInteger(latePence) || latePence < 0) throw Error("The late or extension price needs review.");
        return { lineIndex: index, listingId: line.listingId, title: line.title, qty: line.qty, coveredEnd, coveredTime: returnTime, targetEnd: args.targetEnd, extensionDays: days, lateDailyPence, lateRateSource: manualRate ? "manual" as const : "booking" as const, latePence, extensionPence: extensionPence * line.qty, weekendSavingPence: weekendDays(coveredEnd, args.targetEnd) ? Math.max(0, extensionPence - previousPence) * line.qty : 0 };
      }));
      const account = booking!.accountId ? await ctx.db.get(booking!.accountId) : null;
      const benefitCandidates = memberRentalBenefitCandidates({ account: await rentalBenefitAccount(ctx, account), subtotalPence: entries.reduce((sum, item) => sum + item.extensionPence, 0), weekendSavingPence: entries.reduce((sum, item) => sum + item.weekendSavingPence, 0) });
      const weekendRemaining = weekendCapRemainingPence(booking);
      const weekendCandidate = benefitCandidates.find(candidate => candidate.kind === "weekend")!;
      if (weekendCandidate.savingPence > 0 && weekendRemaining === null) throw Error("This rental's weekend allowance needs team review before the extension can be priced.");
      weekendCandidate.savingPence = Math.min(weekendCandidate.savingPence, weekendRemaining ?? 0);
      const benefit = bestBenefit(benefitCandidates);
      const discountPence = benefit.savingPence;
      const proposed = bookingStockLines<any>(booking!).map((line: any, index: number) => chosen.includes(index) ? { ...line, end: args.targetEnd, returnTime: args.requestedReturnTime } : line);
      await assertRenterExposure(ctx, booking, proposed, extensionExposureWindows(booking, proposed, chosen));
      await assertRentalInventory(ctx, proposed, booking!._id);
      const latePence = entries.reduce((sum, item) => sum + item.latePence, 0), extensionPence = entries.reduce((sum, item) => sum + item.extensionPence, 0), customPence = args.customFee?.amountPence ?? 0;
      const totalPence = latePence + extensionPence - discountPence + customPence;
      if (![latePence,extensionPence,discountPence,totalPence].every(value => Number.isSafeInteger(value) && value >= 0)) throw Error("The quote amount needs review.");
      const quoteFingerprint = JSON.stringify({ base: baseLines(booking), chosen, lateDays: args.lateDays, targetEnd: args.targetEnd, requestedReturnTime: args.requestedReturnTime, manualRates, customFee: args.customFee ?? null, entries, latePence, extensionPence, benefitKind: benefit.kind, discountPence, totalPence });
      const offerUnavailableReason = !account ? "Link a renter account before sending this offer." : !lateOfferSendAvailable() ? "Sending late-extension offers is not enabled yet." : undefined;
      return { available: true as const, entries, latePence, extensionPence, benefitKind: benefit.kind, benefitLabel: benefit.savingPence > 0 ? benefit.label : undefined, discountPence, customFee: args.customFee, totalPence, quoteFingerprint, offerSendAvailable:!offerUnavailableReason, ...(offerUnavailableReason ? {offerUnavailableReason} : {}), paymentLinkAvailable: false as const };
}

export const adminLateQuote = query({
  args: { token: v.string(), bookingId: v.id("bookings"), draftSnapshot: v.optional(v.string()), lineItemIndexes: v.optional(v.array(v.number())), lateDays: v.number(), targetEnd: v.number(), requestedReturnTime: v.string(), manualRates: v.optional(v.array(v.object({ lineIndex:v.number(), dailyPence:v.number(), confirmed:v.literal(true) }))), customFee: v.optional(v.object({ description: v.string(), amountPence: v.number() })) },
  handler: async (ctx, args) => {
    if (!await hasRentalFinanceReadAccess(ctx, args.token)) throw Error("unauthorized");
    try {
      return await adminLateQuoteFor(ctx, args);
    } catch (error) {
      return { available: false as const, reason: error instanceof Error ? error.message : "The quote needs review.", paymentLinkAvailable: false as const };
    }
  },
});

export const createAdminLateOffer = internalMutation({
  args: { bookingId: v.id("bookings"), requestKey: v.string(), lineItemIndexes: v.optional(v.array(v.number())), lateDays: v.number(), targetEnd: v.number(), requestedReturnTime: v.string(), manualRates: v.optional(v.array(v.object({ lineIndex:v.number(), dailyPence:v.number(), confirmed:v.literal(true) }))), customFee: v.optional(v.object({ description:v.string(), amountPence:v.number() })), expectedFingerprint: v.string(), approvalReason: v.string() },
  handler: async (ctx, args) => {
    if (!lateOfferSendAvailable()) throw Error("Late-extension payments are not enabled yet.");
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(args.requestKey) || args.approvalReason.trim().length < 5 || args.approvalReason.length > 500) throw Error("A valid request and approval reason are required.");
    const prior = await ctx.db.query("booking_change_requests").withIndex("by_booking_requestKey", q => q.eq("bookingId", args.bookingId).eq("requestKey", args.requestKey)).first();
    if (prior) {
      if (prior.adminLateTerms?.quoteFingerprint !== args.expectedFingerprint || prior.approvalReason !== args.approvalReason.trim()) throw Error("Request contents changed.");
      if (!["pending", "approved", "awaiting_payment", "applied"].includes(prior.status) || (prior.status === "pending" && (prior.expiresAt ?? 0) <= Date.now())) throw Error("This offer has expired or closed. Create a new quote.");
      return { requestId: prior._id };
    }
    const quote = await adminLateQuoteFor(ctx, args);
    if (quote.quoteFingerprint !== args.expectedFingerprint) throw Error("The quote changed. Review it before sending.");
    if (quote.totalPence < 1) throw Error("The late extension needs a positive total.");
    const booking = await ctx.db.get(args.bookingId);
    if (!booking?.accountId || !await ctx.db.get(booking.accountId)) throw Error("An associated renter account is required for this offer.");
    const [extensions, other] = await Promise.all([
      ctx.db.query("booking_change_requests").withIndex("by_booking", q => q.eq("bookingId", booking._id)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1),
      ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", booking._id)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1),
    ]);
    const currentExtensions = await Promise.all(extensions.map(async existing => {
      if (existing.adminLateTerms && existing.status === "pending" && (existing.expiresAt ?? 0) <= Date.now()) {
        await assertExtensionStockResolved(ctx, existing);
        await ctx.db.patch(existing._id, { status:"expired", resolvedAt:Date.now() });
        return { ...existing, status:"expired" as const };
      }
      return existing;
    }));
    const summary = summarizeBookingChangeRequests(other, currentExtensions);
    if (!summary.ready || summary.any) throw Error("Resolve the existing rental change before creating another offer.");
    const discounted = allocateSaving(quote.entries.map(entry => entry.extensionPence / 100), quote.discountPence / 100);
    const quoteItems = quote.entries.map((entry, index) => ({ lineIndex:entry.lineIndex, listingId:entry.listingId, title:entry.title, start:booking.lineItems[entry.lineIndex].end + DAY, end:entry.targetEnd, qty:entry.qty, dailyRate:entry.extensionPence / entry.extensionDays / 100, lineTotal:discounted[index] }));
    const adminLateTerms = { lateDays:args.lateDays, targetEnd:args.targetEnd, requestedReturnTime:args.requestedReturnTime, manualRates:args.manualRates ?? [], ...(args.customFee ? {customFee:args.customFee} : {}), entries:quote.entries, latePence:quote.latePence, extensionPence:quote.extensionPence, discountPence:quote.discountPence, totalPence:quote.totalPence, quoteFingerprint:quote.quoteFingerprint };
    const createdAt = Date.now();
    const request = { bookingId:booking._id, accountId:booking.accountId, type:"extend" as const, requestKey:args.requestKey, lineItemIndexes:quote.entries.map(entry => entry.lineIndex), extraDays:args.lateDays, requestedReturnTime:args.requestedReturnTime, approvedReturnTime:args.requestedReturnTime, baseLines:baseLines(booking), quoteItems, adminLateTerms, benefitKind:quote.benefitKind, benefitLabel:quote.benefitLabel, benefitSaving:quote.discountPence / 100, priceDelta:quote.totalPence / 100, cardDuePence:quote.totalPence, approvalReason:args.approvalReason.trim(), status:"pending" as const, createdAt, expiresAt:createdAt + DAY };
    adminLateBillingLines(booking, request);
    const requestId = await ctx.db.insert("booking_change_requests", request);
    const items = await Promise.all(quote.entries.map(async entry => {
      const listing = await ctx.db.get(entry.listingId);
      return { title:entry.title, qty:entry.qty, end:entry.targetEnd, coveredEnd:entry.coveredEnd, coveredTime:entry.coveredTime, imageSources:listingRentalImages(listing).slice(0, 4) };
    }));
    await postRentalMessage(ctx, {
      accountId:booking.accountId, bookingId:booking._id, sender:"system",
      text:"Your rental is overdue. Review the late charge and proposed extension below. The original return time remains in place until the extension is confirmed.",
      meta:{ kind:"late_extension_offer", requestId, fingerprint:await lateOfferFingerprint(quote.quoteFingerprint), amount:quote.totalPence / 100, lateDays:args.lateDays, latePence:quote.latePence, extensionPence:quote.extensionPence, discountPence:quote.discountPence, ...(args.customFee ? { customFee:args.customFee } : {}), targetEnd:args.targetEnd, returnTime:args.requestedReturnTime, items },
    });
    return { requestId };
  },
});

export const acceptAdminLateOffer = mutation({
  args: { token:v.string(), requestId:v.id("booking_change_requests"), expectedFingerprint:v.string(), accepted:v.literal(true) },
  handler: async (ctx, args) => {
    if (!lateOfferSendAvailable()) throw Error("Late-extension payments are not enabled yet.");
    const request = await ctx.db.get(args.requestId);
    if (!request?.adminLateTerms || request.type !== "extend") throw Error("This offer is unavailable.");
    const { a, b } = await customer(ctx, args.token, request.bookingId);
    if (a._id !== request.accountId || !["pending", "approved", "awaiting_payment"].includes(request.status) || (request.expiresAt ?? 0) <= Date.now() || args.expectedFingerprint !== await lateOfferFingerprint(request.adminLateTerms.quoteFingerprint)) throw Error("This offer has expired or changed.");
    if (request.adminLateAcceptedAt) {
      if (request.adminLateAcceptedFingerprint !== request.adminLateTerms.quoteFingerprint) throw Error("This offer has changed.");
      if (!b || !["confirmed", "active"].includes(b.status)) throw Error("Only confirmed or collected rentals can be extended.");
      await mutableRental(ctx, b, request._id);
      if (!request.baseLines || request.baseLines !== baseLines(b)) throw Error("The rental changed. Ask the team for a new offer.");
      return { ok:true };
    }
    const terms = request.adminLateTerms;
    const current = await adminLateQuoteFor(ctx, { bookingId:request.bookingId, lineItemIndexes:request.lineItemIndexes, lateDays:terms.lateDays, targetEnd:terms.targetEnd, requestedReturnTime:terms.requestedReturnTime, manualRates:terms.manualRates, customFee:terms.customFee });
    if (current.quoteFingerprint !== terms.quoteFingerprint) throw Error("The offer changed. Ask the team for a new one.");
    adminLateBillingLines(b, request);
    await ctx.db.patch(request._id, { adminLateAcceptedAt:Date.now(), adminLateAcceptedFingerprint:terms.quoteFingerprint });
    return { ok:true };
  },
});

export const request = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), requestKey: v.string(), extraDays: v.number(), lineItemIndexes: v.optional(v.array(v.number())), expectedAmount: v.number(), expectedBase: v.string(), requestedReturnTime: v.string(),useAccountCredit:v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { a, b } = await customer(ctx, args.token, args.bookingId);
    if (!isAllowedReturnTime(args.requestedReturnTime)) throw Error(`Choose a return time within ${HOURS_LABEL} (London time).`);
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(args.requestKey)) throw Error("Invalid request.");
    const prior = await ctx.db.query("booking_change_requests")
      .withIndex("by_booking_requestKey", q => q.eq("bookingId", b._id).eq("requestKey", args.requestKey))
      .first();
    const chosen = indexes(b, args.lineItemIndexes);
    if (prior) {
      if (prior.requestedReturnTime !== args.requestedReturnTime || prior.accountId !== a._id || prior.extraDays !== args.extraDays || JSON.stringify(prior.lineItemIndexes) !== JSON.stringify(chosen) || prior.baseLines !== args.expectedBase || prior.priceDelta !== args.expectedAmount || !!prior.useAccountCredit !== (!!args.useAccountCredit && args.expectedAmount > 0)) throw Error("Request contents changed.");
      return { ok: true, requestId: prior._id };
    }
    await mutableRental(ctx, b);
    await assertNoOpenRentalChange(ctx, b._id);
    const q = await quoteFor(ctx, b, args.extraDays, chosen, a, args.requestedReturnTime);
    if (args.expectedBase !== baseLines(b) || args.expectedAmount !== q.priceDelta) throw Error("The rental or quote changed. Review the fresh quote before requesting.");
    const chatItems = await Promise.all(q.items.map(async (item) => {
      const line = b.lineItems[item.lineIndex];
      const listing = line ? await ctx.db.get(line.listingId) : null;
      return {
        lineIndex: item.lineIndex,
        title: item.title,
        qty: item.qty,
        end: item.end,
        lineTotal: item.lineTotal,
        imageSources: listingRentalImages(listing).slice(0, 4),
      };
    }));
    const requestedAt = Date.now();
    const creditExpiresAt = requestedAt + 25 * 3600000;
    const requestId = await ctx.db.insert("booking_change_requests", { bookingId: b._id, accountId: a._id, type: "extend", requestedReturnTime: args.requestedReturnTime, requestKey: args.requestKey, lineItemIndexes: chosen, extraDays: args.extraDays, baseLines: baseLines(b), quoteItems: q.items, priceDelta: q.priceDelta, benefitKind: q.benefitKind, benefitLabel: q.benefitLabel, benefitSaving: q.benefitSaving, status: "pending", ...(args.useAccountCredit&&q.priceDelta>0?{useAccountCredit:true,expiresAt:creditExpiresAt}:{}),createdAt: requestedAt });
    if(args.useAccountCredit&&q.priceDelta>0){
      const credit=await reserveRentalCredit(ctx,{accountId:a._id,bookingId:b._id,operationType:"extension",operationId:String(requestId),requestedPence:Math.round(q.priceDelta*100),expiresAt:creditExpiresAt});
      if(!credit)throw Error("No account credit is currently available.");
      await ctx.db.patch(requestId,{creditReservationId:credit._id,creditAppliedPence:credit.amountPence,cardDuePence:Math.max(0,Math.round(q.priceDelta*100)-credit.amountPence)});
    }else await ctx.db.patch(requestId,{cardDuePence:Math.round(q.priceDelta*100)});
    await startRentalRequestHandoff(ctx,a._id,b._id);
    await postRentalMessage(ctx, { accountId: a._id, bookingId: b._id, sender: "renter", text: "Extension request · awaiting team approval. Original return times stay in place until the extension is confirmed.", meta: { kind: "extension_request", requestId, amount: q.priceDelta, extraDays: args.extraDays, returnTime: args.requestedReturnTime, benefitSaving: q.benefitSaving, benefitLabel: q.benefitLabel, items: chatItems } });
    await ctx.scheduler.runAfter(0, internal.changes._changeAlert, { requestId });
    await ctx.scheduler.runAfter(90000, internal.changes.checkExtensionRequestAlert, { requestId });
    return { ok: true, requestId };
  },
});

export const state = query({
  args: { token: v.string(), bookingId: v.id("bookings"), admin: v.optional(v.boolean()) },
  handler: async (ctx, { token, bookingId, admin }) => {
    let renterAccountId: any;
    if (admin) { if (!await hasRentalFinanceReadAccess(ctx, token)) return null; }
    else renterAccountId = (await customer(ctx, token, bookingId)).a._id;
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const sourceReady = await renterRentalActionReadyWithSource(ctx,b);
    const history = admin ? null : await bookingRequestHistory(ctx, bookingId);
    const recentRows = history ? history.extensionRows.slice(0, 20)
      : await ctx.db.query("booking_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").take(20);
    const rows = recentRows.map(row => sourceReady ? row : { ...row, paymentLinkUrl: undefined });
    const locked = hasBlockingRentalOperation(b) || !!(history && summarizeBookingChangeRequests(history.renterRows, history.extensionRows).any);
    const lineItemsComplete = gafferBookingLineItemsHaveOrderedDates(b.lineItems);
    const items = lineItemsComplete ? await Promise.all(b.lineItems.map(async (li, i) => {
      const listing = await ctx.db.get(li.listingId);
      return { index: i, listingId: li.listingId, slug: listing?.slug ?? null, title: li.title, qty: li.qty, start: li.start, end: li.end, returnTime: li.returnTime === undefined ? b.returnTime ?? null : li.returnTime, imageSources: listingRentalImages(listing) };
    })) : [];
    return { serverNow: Date.now(), status: b.status, ...(admin && lineItemsComplete ? { adminLateDraftSnapshot: await lateOfferDraftSnapshot(b) } : {}), lineItemsComplete, actionReady: lineItemsComplete && gafferBookingLineItemsHaveValidQuantities(b.lineItems) && sourceReady, locked, pickupTime: b.pickupTime ?? null, returnTime: b.returnTime ?? null, items, requests: rows.filter(r => r.type === "extend" && (admin || r.accountId === renterAccountId)).map(r => ({ id: r._id, ...(admin ? { decisionSnapshot: extensionDecisionSnapshot(r) } : {}), status: r.status, adminLateOffer: !!r.adminLateTerms, items: r.quoteItems ?? [], amount: r.priceDelta ?? null,creditAppliedPence:r.creditAppliedPence??0,cardDuePence:extensionCardDuePence(r), useAccountCredit:!!r.useAccountCredit, benefitKind: r.benefitKind, benefitLabel: r.benefitLabel, benefitSaving: r.benefitSaving ?? 0, days: r.extraDays, requestedReturnTime: r.requestedReturnTime, approvedReturnTime: r.approvedReturnTime, url: r.status === "awaiting_payment" && !r.ownershipInvalidatedAt ? r.paymentLinkUrl : undefined, expiresAt: r.expiresAt, reason: admin ? r.approvalReason : undefined, createdAt: r.createdAt, ...(admin && r.ownershipInvalidatedAt && !r.stripePaymentLinkId ? { discoveryInvalidated:true, discoveryRecovery:!!r.invalidatedDiscoveryAttention, discoverySessionId:r.invalidatedDiscoveryCandidate ?? null } : {}), ...(admin && r.status === "refunded" && !r.refundEvidence ? { historicalRefundNeedsCheck:true } : {}), ...(admin && (r.status === "refund_pending" || r.status === "awaiting_payment" && r.refundCreateAttemptAt) ? { refundRecovery:true, refundId:r.refundId ?? null } : {}) })), paymentsEnabled: process.env.RENTAL_CHECKOUT_ENABLED === "true" || /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "") };
  },
});

export const context = internalQuery({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const r = await ctx.db.get(requestId);
    return r ? { request: r, booking: await ctx.db.get(r.bookingId) } : null;
  },
});

export const recordHistoricalRefundEvidence = internalMutation({
  args:{token:v.string(),requestId:v.id("booking_change_requests"),sessionId:v.string(),fundingSnapshot:v.string(),refundEvidence:v.object({refundId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),currency:v.literal("gbp"),status:v.literal("succeeded")})},
  handler:async(ctx,args)=>{
    await assertRentalFinanceWriteAccess(ctx,args.token,"rentalExtensions.recordHistoricalRefundEvidence");
    const request=await ctx.db.get(args.requestId),evidence=args.refundEvidence;
    if(!request||request.type!=="extend"||request.status!=="refunded"||request.stripePaymentLinkId!==args.sessionId||extensionFundingSnapshot(request)!==args.fundingSnapshot||extensionCardDuePence(request)!==evidence.amountPence||request.refundId!==evidence.refundId||request.paymentIntentId!==evidence.paymentIntentId||evidence.currency!=="gbp"||evidence.status!=="succeeded"||!/^re_[A-Za-z0-9_]+$/.test(evidence.refundId)||
      request.refundCreatePaymentIntentId&&request.refundCreatePaymentIntentId!==evidence.paymentIntentId||!Number.isSafeInteger(evidence.amountPence)||evidence.amountPence<=0||evidence.amountPence!==(request.refundExpectedPence??request.cardDuePence??Math.round((request.priceDelta??-1)*100)))throw Error("The extension refund changed. Refresh and review again.");
    if(request.refundEvidence){
      const saved=request.refundEvidence;
      if(saved.refundId!==evidence.refundId||saved.paymentIntentId!==evidence.paymentIntentId||saved.amountPence!==evidence.amountPence||saved.currency!==evidence.currency||saved.status!==evidence.status)throw Error("The extension refund evidence changed. Review it again.");
      return;
    }
    await ctx.db.patch(args.requestId,{refundEvidence:evidence});
    await queueRmv2Sync(ctx,request.bookingId,false);
  },
});

export const authorizeHistoricalRefundReview = internalMutation({ args:{token:v.string()}, handler:async(ctx,{token})=>{
  await assertRentalFinanceWriteAccess(ctx,token,"rentalExtensionPayments.reconcileHistoricalRefund");
} });

export const authorizeReplacementRefundReview = internalMutation({ args:{token:v.string()}, handler:async(ctx,{token})=>{
  await assertRentalFinanceWriteAccess(ctx,token,"rentalExtensionPayments.confirmReplacementRefund");
} });

/** Only the owner action or authenticated owner Telegram approval calls this mutation. */
export const prepare = fencedInternalMutation({
  args: { requestId: v.id("booking_change_requests"), reason: v.string(), approvedReturnTime: v.optional(v.string()), expectedDecisionSnapshot: v.string() },
  handler: async (ctx, { requestId, reason, approvedReturnTime, expectedDecisionSnapshot }) => {
    const r = await ctx.db.get(requestId);
    if (!r || r.type !== "extend") throw Error("Extension request unavailable.");
    if (expectedDecisionSnapshot !== extensionDecisionSnapshot(r)) throw Error("The extension request changed. Review it again.");
    if (r.adminLateTerms && !lateOfferSendAvailable()) throw Error("Late-extension payments are not enabled yet.");
    if (r.status === "applied") return r;
    if (!["pending", "approved", "awaiting_payment"].includes(r.status)) throw Error("This request is closed.");
    if (!await requestStillOwned(ctx, r, await ctx.db.get(r.bookingId))) {
      if (r.status !== "approved" || r.stripePaymentLinkId) throw Error("The rental ownership changed. Ask the current renter for a new request.");
      const ownershipInvalidatedAt = r.ownershipInvalidatedAt ?? Date.now();
      await ctx.db.patch(requestId, { ownershipInvalidatedAt });
      return { ...r, ownershipInvalidatedAt };
    }
    if (["approved", "awaiting_payment"].includes(r.status)) return r;
    if (r.status !== "pending") throw Error("This request is closed.");
    if (r.creditReservationId && !Number.isFinite(r.expiresAt)) throw Error("This extension's account-credit expiry needs review.");
    if (r.creditReservationId && r.expiresAt! <= Date.now()) {
      const now = Date.now();
      await expirePendingCreditRequest(ctx, r._id, now);
      return { ...r, status: "expired", resolvedAt: now };
    }
    const returnTime = approvedReturnTime ?? r.requestedReturnTime;
    if (!returnTime || !isAllowedReturnTime(returnTime)) throw Error(`Choose a return time within ${HOURS_LABEL} (London time).`);
    if (!r.adminLateTerms && extensionCardDuePence(r) === 0 && returnTime !== r.requestedReturnTime) throw Error("This return time needs the renter's agreement. Decline and ask for a new request.");
    if (reason.trim().length < 5 || reason.length > 500) throw Error("Record an approval reason.");
    const b = await ctx.db.get(r.bookingId);
    await mutableRental(ctx, b);
    if (b?.depositHoldAmount && ((b.depositHoldExpiresAt ?? 0) <= Date.now() + 25 * 3600000 || ["starting", "requires_action", "failed"].includes(b.depositHoldRenewalStatus ?? ""))) throw Error("Renew or resolve the existing security hold before approving an extension.");
    if (!r.baseLines || r.baseLines !== baseLines(b)) throw Error("The rental changed. Decline this request and ask for a new quote.");
    let q: { items: any[] };
    if (r.adminLateTerms) {
      const late = r.adminLateTerms;
      if (late.discountPence > 0 && (!r.benefitKind || Math.round((r.benefitSaving ?? -1) * 100) !== late.discountPence)) throw Error("This existing late offer's discount needs review. Create a fresh quote.");
      if (!r.adminLateAcceptedAt || r.adminLateAcceptedFingerprint !== late.quoteFingerprint || returnTime !== late.requestedReturnTime || (r.expiresAt ?? 0) <= Date.now()) throw Error("The renter must accept the current late-extension offer before payment.");
      const current = await adminLateQuoteFor(ctx, { bookingId:r.bookingId, lineItemIndexes:r.lineItemIndexes, lateDays:late.lateDays, targetEnd:late.targetEnd, requestedReturnTime:late.requestedReturnTime, manualRates:late.manualRates, customFee:late.customFee });
      if (current.quoteFingerprint !== late.quoteFingerprint) throw Error("The late-extension offer changed. Send a fresh quote.");
      adminLateBillingLines(b, r);
      q = { items:r.quoteItems ?? [] };
    } else {
      const account = await ctx.db.get(r.accountId);
      const current = await quoteFor(ctx, b, r.extraDays!, r.lineItemIndexes, account, returnTime);
      if (current.benefitKind !== (r.benefitKind ?? "none") || current.benefitSaving !== (r.benefitSaving ?? 0)) throw Error("The member benefit changed. Decline this request and ask the renter to review a fresh quote.");
      if (current.priceDelta !== r.priceDelta || quoteIdentity(current.items) !== quoteIdentity(r.quoteItems ?? [])) throw Error("The price changed because the listing price or extension quote changed. Decline this request and ask the renter to review a fresh quote.");
      q = current;
    }
    const proposed=bookingStockLines(b!).map((li,index)=>q.items.some(item=>item.lineIndex===index)?{...li,end:q.items.find(item=>item.lineIndex===index)!.end,returnTime}:li);
    await assertRentalInventory(ctx,proposed,b!._id);
    const expiresAt = Date.now() + DAY;
    if (r.creditReservationId) {
      const reservation = await reservationForOperation(ctx, "extension", String(r._id));
      if (!reservation || reservation._id !== r.creditReservationId || reservation.accountId !== r.accountId || reservation.bookingId !== r.bookingId || reservation.amountPence !== r.creditAppliedPence || reservation.state !== "reserved")
        throw Error("The extension account-credit reservation no longer matches its pending request.");
      await ctx.db.patch(reservation._id, { expiresAt, updatedAt: Date.now() });
    }
    for (const item of q.items) {
      const original=bookingStockLines(b!)[item.lineIndex],extended=proposed[item.lineIndex];
      // Reserve continuously from the previous agreed return, including the
      // remainder of that day, through the newly approved return clock.
      const start=stockWindow(original,true).end,end=stockWindow(extended,true).end;
      const listing = await ctx.db.get(item.listingId as Id<"listings">);
      const components = await storedBookingComponents(ctx, original, b!._id) ?? listing!.components;
      for (const comp of components) await ctx.db.insert("reservations", { bookingId: b!._id, extensionRequestId: requestId, listingId: item.listingId, ...(original.lineInstanceId ? {lineInstanceId:original.lineInstanceId} : {}), inventoryUnitId: comp.inventoryUnitId, qty: comp.qty * item.qty, start,end,endExclusive:true,turnaroundBufferMinutes:60, source: "site", status: "hold", holdExpiresAt: expiresAt });
    }
    const patch = { approvedReturnTime: returnTime, status: "approved" as const, approvedAt: Date.now(), approvalReason: reason.trim(), expiresAt, refundCreateTrackingVersion:1 };
    await ctx.db.patch(requestId, patch);
    await ctx.db.patch(b!._id, { activeExtensionId: requestId });
    return { ...r, ...patch };
  },
});

export const bindPayment = internalMutation({
  args: { requestId: v.id("booking_change_requests"), sessionId: v.string(), url: v.string() },
  handler: async (ctx, { requestId, sessionId, url }) => {
    const r = await ctx.db.get(requestId);
    if (!r || !["approved", "awaiting_payment"].includes(r.status)) throw Error("The extension approval is closed.");
    const cardDuePence = extensionCardDuePence(r);
    if (cardDuePence === null || cardDuePence === 0) throw Error("The extension payment allocation needs review.");
    const checkoutUrl = approvedStripeCheckoutUrl(url);
    if (!checkoutUrl || new URL(checkoutUrl).pathname !== `/c/pay/${sessionId}`) throw Error("The extension payment link does not match its session.");
    if (r.stripePaymentLinkId && r.stripePaymentLinkId !== sessionId) throw Error("Payment session mismatch.");
    if (r.stripePaymentLinkId) return { ownershipInvalidated:!!r.ownershipInvalidatedAt };
    const booking = await ctx.db.get(r.bookingId);
    if (r.ownershipInvalidatedAt || !await requestStillOwned(ctx, r, booking) || !booking || !["confirmed", "active"].includes(booking.status) || booking.activeExtensionId !== requestId || r.baseLines !== baseLines(booking) || (r.expiresAt ?? 0) <= Date.now()) {
      await ctx.db.patch(requestId, { status:"awaiting_payment", stripePaymentLinkId:sessionId, paymentLinkUrl:checkoutUrl, ownershipInvalidatedAt:r.ownershipInvalidatedAt ?? Date.now() });
      return { ownershipInvalidated:true };
    }
    const late = r.adminLateTerms;
    if (late) adminLateBillingLines(await ctx.db.get(r.bookingId), r);
    const chatItems = await Promise.all((r.quoteItems ?? []).map(async (item: any) => {
      const listing = item.listingId ? await ctx.db.get(item.listingId as Id<"listings">) : null;
      return {
        lineIndex: item.lineIndex,
        title: item.title,
        qty: item.qty,
        end: item.end,
        lineTotal: item.lineTotal,
        imageSources: listingRentalImages(listing).slice(0, 4),
      };
    }));
    await ctx.db.patch(requestId, { status: "awaiting_payment", stripePaymentLinkId: sessionId, paymentLinkUrl: checkoutUrl });
    await postRentalMessage(ctx, { accountId: r.accountId, bookingId: r.bookingId, sender: "system", text: `Extension approved · ${r.creditAppliedPence?`£${(r.creditAppliedPence/100).toFixed(2)} account credit reserved; `:""}£${(cardDuePence/100).toFixed(2)} to pay. Your original return times stay in place until the extension is confirmed. Link expires in 24 hours.`, meta: { kind: "extension_payment", requestId, url:checkoutUrl, amount: cardDuePence/100, grossAmount:r.priceDelta,creditAppliedPence:r.creditAppliedPence??0, extraDays: r.extraDays, returnTime: r.approvedReturnTime, benefitSaving: r.benefitSaving ?? 0, benefitLabel: r.benefitLabel, items: chatItems, ...(late ? {lateBreakdown:{latePence:late.latePence,extensionPence:late.extensionPence,discountPence:late.discountPence,...(late.customFee ? {customFee:late.customFee} : {})}} : {}) } });
    return { ownershipInvalidated:false };
  },
});

export const bindRecoveredPaidSession = internalMutation({
  args: { requestId: v.id("booking_change_requests"), sessionId: v.string() },
  handler: async (ctx, { requestId, sessionId }) => {
    const r = await ctx.db.get(requestId);
    if (!r || r.type !== "extend" || !["approved", "awaiting_payment"].includes(r.status) || !/^cs_(?:test|live)_[a-zA-Z0-9_]+$/.test(sessionId) || (r.stripePaymentLinkId && r.stripePaymentLinkId !== sessionId) || !extensionCardDuePence(r)) throw Error("The recovered extension session needs review.");
    const invalidated = r.ownershipInvalidatedAt || !await requestStillOwned(ctx, r, await ctx.db.get(r.bookingId));
    await ctx.db.patch(requestId, { status:"awaiting_payment", stripePaymentLinkId:sessionId, ...(invalidated ? { ownershipInvalidatedAt:r.ownershipInvalidatedAt ?? Date.now() } : {}) });
    const notice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-discovery-attention:${requestId}:${r.invalidatedDiscoveryGeneration ?? 0}`)).first();
    if (notice && !notice.read) await ctx.db.patch(notice._id, { read:true });
  },
});

export const beginInvalidatedDiscovery = internalMutation({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.status !== "approved" || !request.ownershipInvalidatedAt || request.stripePaymentLinkId || (request.invalidatedDiscoveryLeaseUntil ?? 0) > Date.now()) return null;
    const attempts = request.invalidatedDiscoveryAttempts ?? 0;
    if (attempts >= 5) return null;
    const claim = (request.invalidatedDiscoveryClaim ?? 0) + 1;
    await ctx.db.patch(requestId, { invalidatedDiscoveryClaim:claim, invalidatedDiscoveryLeaseUntil:Date.now() + 120000 });
    return { claim, cursor:request.invalidatedDiscoveryCursor ?? null, candidate:request.invalidatedDiscoveryCandidate ?? null };
  },
});

export const finishInvalidatedDiscovery = internalMutation({
  args: { requestId:v.id("booking_change_requests"), claim:v.number(), outcome:v.union(v.literal("partial"),v.literal("missing"),v.literal("found"),v.literal("error"),v.literal("unsafe")), cursor:v.optional(v.string()), candidate:v.optional(v.string()) },
  handler: async (ctx, { requestId, claim, outcome, cursor, candidate }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.status !== "approved" || !request.ownershipInvalidatedAt || request.stripePaymentLinkId || request.invalidatedDiscoveryClaim !== claim) return false;
    if (outcome === "partial" && !cursor || outcome === "found" && !candidate) throw Error("Invalid extension discovery checkpoint.");
    const failed = outcome === "missing" || outcome === "error" || outcome === "unsafe";
    const attempts = outcome === "unsafe" ? 5 : (request.invalidatedDiscoveryAttempts ?? 0) + (failed ? 1 : 0);
    await ctx.db.patch(requestId, { invalidatedDiscoveryLeaseUntil:undefined, invalidatedDiscoveryAttempts:attempts, ...(outcome === "partial" ? { invalidatedDiscoveryCursor:cursor, invalidatedDiscoveryCandidate:candidate } : outcome === "missing" ? { invalidatedDiscoveryCursor:undefined, invalidatedDiscoveryCandidate:undefined } : (outcome === "found" || outcome === "unsafe") && candidate ? { invalidatedDiscoveryCandidate:candidate } : {}) });
    if (attempts >= 5 && !request.invalidatedDiscoveryAttention) {
      await ctx.db.patch(requestId, { invalidatedDiscoveryAttention:true });
      await queueOwnerNotification(ctx, { eventKey:`extension-discovery-attention:${requestId}:${request.invalidatedDiscoveryGeneration ?? 0}`, kind:"checkout_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Extension payment needs checking", body:"Stripe could not confirm the original session. Automatic checks stopped and the rental remains locked. Check Stripe before retrying." });
    }
    return true;
  },
});

export const resetInvalidatedDiscovery = internalMutation({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.status !== "approved" || !request.ownershipInvalidatedAt || request.stripePaymentLinkId || !request.invalidatedDiscoveryAttention) throw Error("This extension does not need a discovery retry.");
    await ctx.db.patch(requestId, { invalidatedDiscoveryAttempts:0, invalidatedDiscoveryAttention:false, invalidatedDiscoveryGeneration:(request.invalidatedDiscoveryGeneration ?? 0) + 1, invalidatedDiscoveryCursor:undefined, invalidatedDiscoveryCandidate:undefined, invalidatedDiscoveryLeaseUntil:undefined });
    const notice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-discovery-attention:${requestId}:${request.invalidatedDiscoveryGeneration ?? 0}`)).first();
    if (notice && !notice.read) await ctx.db.patch(notice._id, { read:true });
  },
});

async function declineReviewedExtension(ctx: any, requestId: any, reason: string, expectedDecisionSnapshot: string) {
    const r = await ctx.db.get(requestId);
    if (!r || r.type !== "extend" || r.status !== "pending") throw Error("Only an unapproved extension request can be declined.");
    if (expectedDecisionSnapshot !== extensionDecisionSnapshot(r)) throw Error("The extension request changed. Review it again.");
    if (reason.trim().length < 5 || reason.length > 500) throw Error("Record a reason for declining.");
    await assertExtensionStockResolved(ctx, r);
    const creditReservation = await reservationForOperation(ctx, "extension", String(r._id));
    if (creditReservation && (r.creditReservationId && creditReservation._id !== r.creditReservationId || creditReservation.accountId !== r.accountId || creditReservation.bookingId !== r.bookingId)) throw Error("The extension account-credit reservation belongs to another rental.");
    await releaseRentalCredit(ctx,"extension",String(r._id));
    await ctx.db.patch(requestId, { status: "declined", approvalReason: reason.trim(), resolvedAt: Date.now() });
    await postRentalMessage(ctx, { accountId: r.accountId, bookingId: r.bookingId, sender: "system", text: `The team couldn't approve your extension. ${reason.trim()} Your original rental dates and charges are unchanged.` });
}

export const decline = mutation({
  args: { token: v.string(), requestId: v.id("booking_change_requests"), reason: v.string(), expectedDecisionSnapshot: v.string() },
  handler: async (ctx, { token, requestId, reason, expectedDecisionSnapshot }) => {
    await assertAdmin(ctx, token, "rentalExtensions.decline");
    await declineReviewedExtension(ctx, requestId, reason, expectedDecisionSnapshot);
  },
});

export const declineFromOwnerWebhook = internalMutation({
  args: { requestId: v.id("booking_change_requests"), expectedDecisionSnapshot: v.string() },
  handler: async (ctx, { requestId, expectedDecisionSnapshot }) => {
    await declineReviewedExtension(ctx, requestId, "Please contact us to discuss another option.", expectedDecisionSnapshot);
  },
});

async function release(ctx: any, r: any) {
  const reservations = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", r.bookingId)).collect();
  for (const res of reservations) if (res.extensionRequestId === r._id && res.status === "hold") await ctx.db.patch(res._id, { status: "cancelled" });
  const b = await ctx.db.get(r.bookingId);
  if (b?.activeExtensionId === r._id) await ctx.db.patch(b._id, { activeExtensionId: undefined });
}

export const close = fencedInternalMutation({
  args: { requestId: v.id("booking_change_requests"), refundId: v.optional(v.string()), paymentIntentId: v.optional(v.string()), refundPending: v.optional(v.boolean()), withdrawn: v.optional(v.boolean()), expectedRefundId: v.optional(v.string()), expectedUnknownAttemptAt:v.optional(v.number()), zeroBalanceWithdrawal: v.optional(v.boolean()), refundEvidence:v.optional(v.object({refundId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),currency:v.literal("gbp"),status:v.literal("succeeded")})), adminToken:v.optional(v.string()) },
  handler: async (ctx, { requestId, refundId, paymentIntentId, refundPending, withdrawn, expectedRefundId, expectedUnknownAttemptAt, zeroBalanceWithdrawal, refundEvidence, adminToken }) => {
    if (adminToken !== undefined) await assertRentalFinanceWriteAccess(ctx, adminToken, "rentalExtensions.confirmReplacementRefund");
    const r = await ctx.db.get(requestId);
    if (r && r.type !== "extend") throw Error("This is not an extension request.");
    if (zeroBalanceWithdrawal && (!withdrawn || !r || r.type !== "extend" || r.status !== "approved" || r.stripePaymentLinkId || r.paymentLinkUrl || extensionCardDuePence(r) !== 0)) throw Error("This extension changed or was already applied. Refresh the rental before withdrawing.");
    if (withdrawn && (!r || r.status === "applied" || r.status === "refunded")) throw Error("This extension changed or was already applied. Refresh the rental before withdrawing.");
    if (!r || r.status === "applied" || r.status === "refunded") return;
    if (!refundId && (r.status === "refund_pending" || r.refundCreateAttemptAt)) throw Error("The extension refund is processing or needs review. Refresh its status before closing the request.");
    if (expectedRefundId && (r.status !== "refund_pending" || r.refundId !== expectedRefundId || r.paymentIntentId !== paymentIntentId)) throw Error("The extension refund changed. Refresh its status.");
    if (expectedUnknownAttemptAt !== undefined && (r.status !== "awaiting_payment" || r.refundId || r.refundCreateAttemptAt !== expectedUnknownAttemptAt || r.refundCreatePaymentIntentId !== paymentIntentId || Date.now() < expectedUnknownAttemptAt + 23 * 3600000)) throw Error("The uncertain refund is not ready for recovery.");
    if (refundEvidence && (!refundId || refundPending)) throw Error("The confirmed extension refund evidence does not match the payment.");
    if (refundId && !refundPending) {
      const expectedPence = r.refundExpectedPence ?? r.cardDuePence ?? Math.round((r.priceDelta ?? -1) * 100);
      if ((!expectedRefundId && expectedUnknownAttemptAt === undefined) || !refundEvidence || !/^re_[A-Za-z0-9_]+$/.test(refundId) ||
          refundEvidence.refundId !== refundId || refundEvidence.paymentIntentId !== paymentIntentId ||
          r.refundCreatePaymentIntentId && r.refundCreatePaymentIntentId !== paymentIntentId ||
          !Number.isSafeInteger(expectedPence) || expectedPence <= 0 || refundEvidence.amountPence !== expectedPence ||
          refundEvidence.currency !== "gbp" || refundEvidence.status !== "succeeded") throw Error("The confirmed extension refund evidence does not match the payment.");
    }
    if (refundPending) {
      if (!refundId || !paymentIntentId || r.status === "refund_pending" && (r.refundId !== refundId || r.paymentIntentId !== paymentIntentId)) throw Error("The extension refund does not match the saved payment.");
      await ctx.db.patch(requestId, { status: "refund_pending", refundId, paymentIntentId });
      const notice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-refund-create-attention:${requestId}`)).first();
      if (notice && !notice.read) await ctx.db.patch(notice._id, { read:true });
      return; // Keep the operation lock until the provider attests its refund.
    }
    const creditReservation = await reservationForOperation(ctx, "extension", String(r._id));
    if (creditReservation && (r.creditReservationId && creditReservation._id !== r.creditReservationId || creditReservation.accountId !== r.accountId || creditReservation.bookingId !== r.bookingId)) throw Error("The extension account-credit reservation belongs to another rental.");
    await releaseRentalCredit(ctx,"extension",String(r._id));
    await release(ctx, r);
    const previousRefundId = r.refundId;
    const status = refundId ? "refunded" : withdrawn ? "withdrawn" : "expired";
    await ctx.db.patch(requestId, { status, refundId, paymentIntentId, ...(refundEvidence ? {refundEvidence} : {}), resolvedAt: Date.now() });
    if (refundId) await queueRmv2Sync(ctx, r.bookingId, false);
    if (refundId) {
      const notice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-refund-create-attention:${requestId}`)).first();
      if (notice && !notice.read) await ctx.db.patch(notice._id, { read:true });
      const settlementNotice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-settlement-attention:${requestId}`)).first();
      if (settlementNotice && !settlementNotice.read) await ctx.db.patch(settlementNotice._id, { read:true });
      const conflictNotice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-stock-conflict:${requestId}`)).first();
      if (conflictNotice && !conflictNotice.read) await ctx.db.patch(conflictNotice._id, { read:true });
    }
    if (refundId && previousRefundId) {
      const notice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-refund-attention:${requestId}:${previousRefundId}`)).first();
      if (notice && !notice.read) await ctx.db.patch(notice._id, { read:true });
    }
    if (r.status !== status) await postRentalMessage(ctx, { accountId: r.accountId, bookingId: r.bookingId, sender: "system", text: refundId ? "The extension couldn't be applied. Its payment has been refunded; the original rental dates remain unchanged." : withdrawn ? "The team withdrew the unpaid extension approval. Your original return dates and charges remain unchanged." : "The extension approval expired without a completed payment. Your original return dates and charges remain unchanged." });
  },
});

export const beginRefundCreation = internalMutation({
  args: { requestId:v.id("booking_change_requests"), sessionId:v.string(), paymentIntentId:v.string(), amountPence:v.number() },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!Number.isSafeInteger(args.amountPence) || args.amountPence <= 0 || !request || request.status !== "awaiting_payment" || request.stripePaymentLinkId !== args.sessionId || request.refundId || request.refundCreatePaymentIntentId && request.refundCreatePaymentIntentId !== args.paymentIntentId || request.refundExpectedPence !== undefined && request.refundExpectedPence !== args.amountPence) throw Error("The extension refund changed. Refresh its status.");
    const now = Date.now();
    const startedAt = request.refundCreateAttemptAt ?? (request.refundCreateTrackingVersion === 1 ? now : request.approvedAt ?? 1);
    const exactAmount = request.refundCreateExactAmount === true || (!request.refundCreateAttemptAt && request.refundCreateTrackingVersion === 1);
    if (!request.refundCreateAttemptAt || request.refundExpectedPence === undefined) {
      await ctx.db.patch(request._id, { refundCreateAttemptAt:startedAt, refundCreatePaymentIntentId:args.paymentIntentId, refundExpectedPence:args.amountPence, ...(exactAmount ? { refundCreateExactAmount:true } : {}) });
      await queueRmv2Sync(ctx, request.bookingId, false);
    }
    if (now >= startedAt + 23 * 3600000) {
      await queueOwnerNotification(ctx, { eventKey:`extension-refund-create-attention:${args.requestId}`, kind:"deposit_refund_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Extension refund needs attention", body:"Stripe could not confirm the extension refund. Automatic attempts have stopped; review the original payment. The rental remains locked." });
      return { allowed:false, startedAt };
    }
    return { allowed:true, startedAt, exactAmount };
  },
});

export const refundCreationAttention = internalMutation({
  args: { requestId:v.id("booking_change_requests"), sessionId:v.string() },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.status !== "awaiting_payment" || request.stripePaymentLinkId !== args.sessionId) return;
    await queueOwnerNotification(ctx, { eventKey:`extension-refund-create-attention:${args.requestId}`, kind:"deposit_refund_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Extension refund needs attention", body:"Stripe could not confirm the extension refund. The rental remains locked. Check the original payment before taking any action in Stripe." });
  },
});

export const refundAttention = internalMutation({
  args: { requestId:v.id("booking_change_requests"), refundId:v.string(), paymentIntentId:v.string() },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.status !== "refund_pending" || request.refundId !== args.refundId || request.paymentIntentId !== args.paymentIntentId) return;
    await queueOwnerNotification(ctx, { eventKey:`extension-refund-attention:${args.requestId}:${args.refundId}`, kind:"deposit_refund_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Extension refund needs attention", body:"The extension could not be applied. Check its Stripe refund and account-credit release; the rental remains locked until reconciliation finishes." });
  },
});

export const settlementAttention = internalMutation({
  args: { requestId:v.id("booking_change_requests"), sessionId:v.string(), inventoryConflict:v.optional(v.boolean()) },
  handler: async (ctx, { requestId, sessionId, inventoryConflict }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.type !== "extend" || request.status !== "awaiting_payment" || request.stripePaymentLinkId !== sessionId) return;
    if (!request.paidSettlementReviewAt) {
      await ctx.db.patch(requestId, { paidSettlementReviewAt: Date.now() });
      await queueRmv2Sync(ctx, request.bookingId, false);
    }
    if (!inventoryConflict) await queueOwnerNotification(ctx, { eventKey:`extension-settlement-attention:${requestId}`, kind:"checkout_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Paid extension needs attention", body:"The payment was received, but the extension could not be settled safely. Review the rental and Stripe payment; the original return date remains unchanged." });
    if (inventoryConflict) {
      const booking = await ctx.db.get(request.bookingId);
      if (!await requestStillOwned(ctx, request, booking)) {
        await queueOwnerNotification(ctx, { eventKey:`extension-settlement-attention:${requestId}`, kind:"checkout_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Paid extension needs attention", body:"The payment was received, but the rental ownership changed during settlement. Review the rental and Stripe payment before contacting the renter." });
        return;
      }
      const eventKey = `extension-stock-conflict:${requestId}`;
      if (!request.stockConflictNotifiedAt) {
        await queueOwnerNotification(ctx, { eventKey, kind:"checkout_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Paid extension: stock unavailable", body:"The requested extension is no longer available. The original return remains in place; arrange a resolution and review the payment." });
        await postRentalMessage(ctx, { accountId:request.accountId, bookingId:request.bookingId, sender:"system", text:"We received your extension payment, but the requested dates are no longer available. Your original return time still applies unless we confirm an extension. Our team is checking the booking and payment." });
        await ctx.db.patch(requestId, { stockConflictNotifiedAt:Date.now() });
      }
    }
  },
});

export const duplicatePaymentAttention = internalMutation({
  args: { requestId:v.id("booking_change_requests"), sessionId:v.string() },
  handler: async (ctx, { requestId, sessionId }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.type !== "extend" || request.stripePaymentLinkId === sessionId) return;
    await queueOwnerNotification(ctx, { eventKey:`extension-duplicate-payment:${requestId}:${sessionId}`, kind:"checkout_failure", accountId:request.accountId, bookingId:request.bookingId, title:"Extra extension payment needs review", body:`Stripe reports another paid extension session (${sessionId}). Check both payments before refunding; the rental was not changed by this payment.` });
  },
});

/** Called only after a server-retrieved Stripe session and intent are attested. */
export const applyPaid = fencedInternalMutation({
  args: {
    requestId: v.id("booking_change_requests"),
    sessionId: v.optional(v.string()),
    paymentIntentId: v.optional(v.string()),
    amountPence: v.number(),
    approvedZero: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { requestId, sessionId, paymentIntentId, amountPence } = args;
    const approvedZero = args.approvedZero === true;
    const r = await ctx.db.get(requestId);
    if (!r || r.type !== "extend") throw Error("Extension request missing.");
    const creditAppliedPence=r.creditAppliedPence??0;
    const cardDuePence=extensionCardDuePence(r);
    if(cardDuePence===null)throw Error("The saved extension credit allocation is invalid.");
    if (approvedZero) {
      if (amountPence !== 0 || cardDuePence !== 0 || r.stripePaymentLinkId) {
        throw Error("Only an approved zero-balance extension can settle without Stripe.");
      }
    } else if (!sessionId || !paymentIntentId || r.stripePaymentLinkId !== sessionId || cardDuePence !== amountPence) {
      throw Error("Extension payment does not match its approved quote.");
    }
    if (r.status === "applied") {
      if (approvedZero ? !["approved_zero","account_credit"].includes(r.settlementKind ?? "") : r.paymentIntentId !== paymentIntentId) {
        throw Error("Payment identity mismatch.");
      }
      return { ok: true, bookingId: r.bookingId };
    }
    if (r.refundCreateAttemptAt) return { ok:false, closed:true, bookingId:r.bookingId };
    const b = await ctx.db.get(r.bookingId);
    if (r.ownershipInvalidatedAt || !await requestStillOwned(ctx, r, b)) return { ok: false, closed: true, bookingId: r.bookingId };
    if (b && ["returned", "cancelled"].includes(b.status)) return { ok: false, closed: true, bookingId: r.bookingId };
    if (b) await assertSwapStockReconciled(ctx, b._id);
    const settlementReady = approvedZero ? r.status === "approved" : r.status === "awaiting_payment";
    if (!settlementReady || !r.approvedAt || !r.quoteItems || !r.approvedReturnTime || !isAllowedReturnTime(r.approvedReturnTime)
      || (r.expiresAt ?? 0) <= Date.now() || !b || b.activeExtensionId !== requestId || r.baseLines !== baseLines(b)) {
      return { ok: false, closed: true, bookingId: r.bookingId };
    }
    if (r.adminLateTerms && r.adminLateTerms.discountPence > 0 && (!r.benefitKind || Math.round((r.benefitSaving ?? -1) * 100) !== r.adminLateTerms.discountPence)) return { ok: false, closed: true, bookingId: r.bookingId };
    let weekendCapUsedPence: number | null;
    try { weekendCapUsedPence = weekendCapAfterSaving(b, r.benefitKind ?? "none", Math.round((r.benefitSaving ?? 0) * 100)); }
    catch { throw Error("Extension benefit accounting needs reconciliation."); }
    const lateCharges = r.adminLateTerms ? adminLateBillingLines(b, r) : null;
    await assertFreshSharedStock(ctx);
    await mutableRental(ctx, b, requestId);
    if (approvedZero) {
      const account = await ctx.db.get(r.accountId);
      const currentQuote = await quoteFor(ctx, b, r.extraDays!, r.lineItemIndexes, account, r.approvedReturnTime);
      if (currentQuote.priceDelta !== r.priceDelta || cardDuePence !== 0
        || currentQuote.benefitKind !== (r.benefitKind ?? "none")
        || currentQuote.benefitSaving !== (r.benefitSaving ?? 0)
        || quoteIdentity(currentQuote.items) !== quoteIdentity(r.quoteItems)) {
        throw Error("The zero-balance extension quote changed. Review the request again before applying it.");
      }
    }
    const byIndex = new Map(r.quoteItems.map(i => [i.lineIndex, i]));
    const lines = bookingStockLines(b).map((li, i) => byIndex.has(i) ? { ...li, end: byIndex.get(i)!.end, returnTime: r.approvedReturnTime } : { ...li, returnTime: li.returnTime === undefined ? b.returnTime ?? null : li.returnTime });
    // External reservations or calendar blocks may have changed while approval was being recorded.
    const extensionWindows = extensionExposureWindows(b, lines, [...byIndex.keys()]);
    await assertRenterExposure(ctx, b, lines, extensionWindows);
    try { await assertRentalInventory(ctx, lines, b._id); }
    catch (error) {
      if (error instanceof RentalInventoryUnavailableError) return { ok:false, inventoryConflict:true, bookingId:b._id };
      throw error;
    }
    const reservation = await reservationForOperation(ctx, "extension", String(r._id));
    if (r.creditAppliedPence) {
      if (!reservation || reservation._id !== r.creditReservationId || !r.useAccountCredit || reservation.accountId !== r.accountId || reservation.bookingId !== r.bookingId || reservation.amountPence !== r.creditAppliedPence || reservation.state !== "reserved")
        return { ok:false, fundingInvalid:true, bookingId:r.bookingId };
    } else if (reservation && !["released", "restored"].includes(reservation.state)) {
      return { ok:false, fundingInvalid:true, bookingId:r.bookingId };
    }
    try { if (r.creditAppliedPence) await consumeRentalCredit(ctx,"extension",String(r._id)); }
    catch (error) { if (error instanceof RentalCreditUnavailable) return { ok:false, fundingInvalid:true, bookingId:r.bookingId }; throw error; }
    const reservations = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", b._id)).collect();
    for (const res of reservations) if ((["confirmed", "active"].includes(res.status) && !res.extensionRequestId && res.externalRef === undefined) ||
      (res.status === "hold" && res.extensionRequestId === requestId && res.externalRef === undefined)) await ctx.db.patch(res._id, { status: "cancelled" });
    for (const li of lines) {
      const listing = await ctx.db.get(li.listingId);
      const components = await storedBookingComponents(ctx, li, b._id) ?? listing!.components;
      for (const comp of components) await ctx.db.insert("reservations", { bookingId: b._id, listingId: li.listingId, ...(li.lineInstanceId ? {lineInstanceId:li.lineInstanceId} : {}), inventoryUnitId: comp.inventoryUnitId, ...stockWindow(li, true), qty: comp.qty * li.qty, source: "site", status: b.status === "active" ? "active" : "confirmed" });
    }
    const charges = lateCharges ?? r.quoteItems.map(i => ({ requestId, returnTime: r.approvedReturnTime, title: `${i.title} · approved extension`, start: i.start, end: i.end, qty: i.qty, lineTotal: i.lineTotal }));
    const now = Date.now();
    await ctx.db.patch(b._id, {
      lineItems: lines,
      returnTime: lines.reduce((latest, line) => line.end > latest.end || (line.end === latest.end && (line.returnTime ?? "23:59") > (latest.returnTime ?? "23:59")) ? line : latest).returnTime ?? undefined,
      remindedReturn: false,
      total: Math.round((b.total + r.priceDelta!) * 100) / 100,
      subtotal: Math.round((b.subtotal + r.priceDelta!) * 100) / 100,
      extensionCharges: [...(b.extensionCharges ?? []), ...charges],
      ...(weekendCapUsedPence === null ? {} : { weekendCapUsedPence }),
      activeExtensionId: undefined,
    });
    await ctx.db.patch(requestId, {
      status: "applied",
      ...(approvedZero
        ? { settlementKind: creditAppliedPence>0?"account_credit":"approved_zero", settledAt: now }
        : { settlementKind: "stripe", paymentIntentId, cardPaidPence:amountPence, paidAt: now, settledAt: now }),
      resolvedAt: now,
    });
    const settlementNotice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-settlement-attention:${requestId}`)).first();
    if (settlementNotice && !settlementNotice.read) await ctx.db.patch(settlementNotice._id, { read:true });
    const conflictNotice = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `extension-stock-conflict:${requestId}`)).first();
    if (conflictNotice && !conflictNotice.read) await ctx.db.patch(conflictNotice._id, { read:true });
    const settlementText = approvedZero
      ? creditAppliedPence ? `Extension confirmed · £${(creditAppliedPence / 100).toFixed(2)} account credit used; no card payment due.` : "Extension confirmed · no additional payment due."
      : `Extension confirmed · £${r.priceDelta!.toFixed(2)} total; £${(creditAppliedPence / 100).toFixed(2)} account credit${creditAppliedPence ? " used" : ""}; £${(amountPence / 100).toFixed(2)} paid by card.`;
    await postRentalMessage(ctx, {
      accountId: r.accountId,
      bookingId: b._id,
      sender: "system",
      text: `${settlementText}\n${r.quoteItems.map(i => `${i.qty}× ${displayListingTitle(i.title)} → return ${iso(i.end)} at ${r.approvedReturnTime} London time`).join("\n")}${r.benefitSaving ? `\n${r.benefitLabel} · saving £${r.benefitSaving.toFixed(2)}` : ""}\nSecurity amounts are unchanged.`,
    });
    await ctx.scheduler.runAfter(0, internal.notify.changeEmail, { bookingId: b._id, kind: "extended", detail: r.quoteItems.map(i => `${displayListingTitle(i.title)}: return ${iso(i.end)} at ${r.approvedReturnTime} London time`).join("; ") });
    await queueRmv2Sync(ctx, b._id);
    return { ok: true, bookingId: b._id };
  },
});

export const pendingPayments = internalQuery({
  args: { status: v.union(v.literal("approved"), v.literal("awaiting_payment"), v.literal("refund_pending")), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { status, cursor }) => ctx.db.query("booking_change_requests")
    .withIndex("by_type_status", q => q.eq("type", "extend").eq("status", status))
    .paginate({ cursor, numItems: 100 }),
});

export const expirePendingCreditRequests = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const now = Date.now();
    if (!cursor) await ctx.scheduler.runAfter(0, internal.rentalExtensions.auditMissingCreditExpiry, {});
    const expired = await ctx.db.query("booking_change_requests")
      .withIndex("by_type_status_expiry", q => q.eq("type", "extend").eq("status", "pending").lte("expiresAt", now))
      .order("asc")
      .paginate({ cursor: cursor ?? null, numItems: 100 });
    if (!expired.isDone) await ctx.scheduler.runAfter(0, internal.rentalExtensions.expirePendingCreditRequests, { cursor: expired.continueCursor });
    let queued = 0;
    for (const request of expired.page) {
      if (!request.creditReservationId || !Number.isFinite(request.expiresAt)) continue;
      const job = await ctx.db.query("extension_credit_expiry_jobs").withIndex("by_request", q => q.eq("requestId", request._id)).unique();
      if (job && (job.status !== "queued" || job.leaseUntil > now)) continue;
      const attempt = (job?.attempt ?? 0) + 1;
      if (attempt > 3) {
        if (job) await ctx.db.patch(job._id, { status: "attention", updatedAt: now });
        await queueOwnerNotification(ctx, { eventKey: `extension-credit-expiry:${request._id}`, kind: "checkout_failure", accountId: request.accountId, bookingId: request.bookingId, title: "Extension credit needs attention", body: "An expired extension could not release its reserved account credit. Review the rental before changing its credit." });
        continue;
      }
      const leaseUntil = now + 10 * 60_000;
      const jobId = job?._id ?? await ctx.db.insert("extension_credit_expiry_jobs", { requestId: request._id, attempt, status: "queued", leaseUntil, updatedAt: now });
      if (job) await ctx.db.patch(jobId, { attempt, status: "queued", leaseUntil, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.rentalExtensions.processCreditExpiry, { requestId: request._id, jobId, attempt });
      queued++;
    }
    return { expired: 0, queued, checked: expired.page.length };
  },
});

export const auditMissingCreditExpiry = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("booking_change_requests")
      .withIndex("by_type_status_expiry", q => q.eq("type", "extend").eq("status", "pending").eq("expiresAt", undefined))
      .paginate({ cursor: cursor ?? null, numItems: 100 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.rentalExtensions.auditMissingCreditExpiry, { cursor: page.continueCursor });
    let alerted = 0;
    for (const request of page.page) {
      if (!request.creditReservationId) continue;
      await queueOwnerNotification(ctx, { eventKey: `extension-credit-missing-expiry:${request._id}`, kind: "checkout_failure", accountId: request.accountId, bookingId: request.bookingId, title: "Extension credit needs attention", body: "An extension has reserved credit but no expiry time. Review the rental before changing its credit." });
      alerted++;
    }
    return { checked: page.page.length, alerted };
  },
});

export const applyCreditExpiry = internalMutation({
  args: { requestId: v.id("booking_change_requests"), jobId: v.id("extension_credit_expiry_jobs"), attempt: v.number() },
  handler: async (ctx, { requestId, jobId, attempt }) => {
    const job = await ctx.db.query("extension_credit_expiry_jobs").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (!job || job._id !== jobId || job.status !== "queued" || job.attempt !== attempt) return false;
    const expired = await expirePendingCreditRequest(ctx, requestId, Date.now());
    if (expired) await ctx.db.patch(job._id, { status: "done", updatedAt: Date.now() });
    else await ctx.db.delete(job._id);
    return expired;
  },
});

export const creditExpiryFailed = internalMutation({
  args: { requestId: v.id("booking_change_requests"), jobId: v.id("extension_credit_expiry_jobs"), attempt: v.number() },
  handler: async (ctx, { requestId, jobId, attempt }) => {
    const job = await ctx.db.query("extension_credit_expiry_jobs").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (!job || job._id !== jobId || job.status !== "queued" || job.attempt !== attempt) return;
    const request = await ctx.db.get(requestId), now = Date.now();
    if (!request || request.type !== "extend" || request.status !== "pending" || !request.creditReservationId || !Number.isFinite(request.expiresAt) || request.expiresAt! > now) {
      await ctx.db.delete(job._id);
      return;
    }
    if (attempt >= 3) {
      await ctx.db.patch(job._id, { status: "attention", updatedAt: now });
      await queueOwnerNotification(ctx, { eventKey: `extension-credit-expiry:${requestId}`, kind: "checkout_failure", accountId: request.accountId, bookingId: request.bookingId, title: "Extension credit needs attention", body: "An expired extension could not release its reserved account credit. Review the rental before changing its credit." });
      return;
    }
    const delay = attempt * 60_000, nextAttempt = attempt + 1;
    await ctx.db.patch(job._id, { attempt: nextAttempt, leaseUntil: now + delay + 10 * 60_000, updatedAt: now });
    await ctx.scheduler.runAfter(delay, internal.rentalExtensions.processCreditExpiry, { requestId, jobId, attempt: nextAttempt });
  },
});

export const processCreditExpiry = internalAction({
  args: { requestId: v.id("booking_change_requests"), jobId: v.id("extension_credit_expiry_jobs"), attempt: v.number() },
  handler: async (ctx, args) => {
    try { await ctx.runMutation(internal.rentalExtensions.applyCreditExpiry, args); }
    catch { await ctx.runMutation(internal.rentalExtensions.creditExpiryFailed, args); }
  },
});

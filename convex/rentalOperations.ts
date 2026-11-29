import {depositReturnReceipt} from "./lib/depositReturnReceipt";
import { verificationDocumentProjection } from "./lib/verificationDocumentProjection";
import { laterPickupProjection } from "./lib/laterPickupProjection";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import { assertFutureReschedulePickups } from "./lib/rescheduleValidation";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { rentalControlsSnapshot, assertUnambiguousLineSelection } from "./lib/rentalControlsSnapshot";
import { stockWindow } from "./lib/stockWindows";
import { schedulePickupHold } from "./pickupSecurity";
import { bookingStockLines, londonRentalInstant, RENTAL_TIME_SLOTS, rentalWindow } from "../shared/rentalWindow";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { handoverScheduleFingerprint, pickupScheduleFingerprint, queueRentalEmail, refreshQueuedVerificationEmail } from "./lib/rentalEmailQueue";
import { assertRentalAllocation, assertScheduleInventoryResolved } from "./lib/rentalAllocation";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";
import { stockAllocationFingerprint } from "../shared/stockAllocationFingerprint";
import { accountForRental } from "./lib/rentalAccount";
import { queueOwnerNotification } from "./lib/adminPush";
import { listingImages, listingRentalImages } from "./lib/catalogImages";
import { activeReturnTimeRequestReady, renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import {
  requiresDroneLicence,
  droneLicenceStatusForRental,
} from "./lib/droneVerification";
import { assertVerificationArchive } from "./verificationArchive";
import { verificationCoversPickups, verificationWindowClosed } from "../shared/verificationProgress";
import { PROPOSED_DATE_REVERIFICATION_READY, proposedVerificationRenewalAllowed, verificationProposalSnapshot } from "../shared/verificationPickupValidity";
import { bookingVerificationProvenance } from "../shared/renterRentalActionGate";
import { rentalPaymentSources } from "./lib/rentalPaymentSources";
import { confirmedRentalRefundPence } from "./lib/rentalPaymentPlan";
import {
  mutation,
  query,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { mutation as fencedMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { assertFreshSharedStock } from "./lib/shared_stock_sync";
import { rentalRevenueSnapshot, queueChangedRentalRevenue } from "./lib/rentalRevenueSync";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { assertRenterExposure } from "./lib/rentalExposure";
import { assertRentalInventory } from "./lib/rentalInventory";
import { accountForToken, ownedBooking, postRentalMessage } from "./lib/rentalChat";
import {
  rentalCancellationStart,
  bookingCancelKind,
  bookingCancelKindOrNull,
  londonStartOfDay,
} from "../src/lib/cancellationPolicy";
import {
  approvedRequest,
  finishRequest,
  handoverRequestKey,
  rescheduleRequestKey,
} from "./lib/rentalRequestExecution";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeRentalRequests } from "./lib/rentalRequestStatus";


async function assertNoOpenRentalRequests(ctx: any, bookingId: any, ignoreId?: any) {
  const rows = await ctx.db.query("rental_change_requests").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).order("desc").take(RENTAL_REQUEST_HISTORY_LIMIT + 1);
  const summary = summarizeRentalRequests(rows, ignoreId);
  if (!summary.ready) throw Error("This rental has a long request history. Review earlier requests before changing it.");
  if (summary.any) throw Error("A renter request is still awaiting a decision or completion. Review it before changing this rental.");
}

async function authorizeRefundRead(ctx: QueryCtx, token: string): Promise<boolean> {
  if (!rentalFinanceSessionMigrationEnabled()) return checkAdminToken(token);
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "payments:read");
  return true;
}

async function authorizeRefundWrite(ctx: MutationCtx, token: string, operation: string): Promise<void> {
  if (!rentalFinanceSessionMigrationEnabled()) return assertAdmin(ctx, token, operation);
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "payments:write");
  await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: operation });
}

function rentalScheduleSessionMigrationEnabled(): boolean {
  return rentalFinanceSessionMigrationEnabled() || ["ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"].some(flag => process.env[flag] === "enabled");
}

async function authorizeScheduleRead(ctx: QueryCtx, token: string): Promise<void> {
  if (!rentalScheduleSessionMigrationEnabled()) {
    if (!checkAdminToken(token)) throw Error("Unauthorized");
    return;
  }
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "rentals:read");
}

async function authorizeScheduleWrite(ctx: MutationCtx, token: string, operation: string): Promise<void> {
  if (!rentalScheduleSessionMigrationEnabled()) return assertAdmin(ctx, token, operation);
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "rentals:write");
  await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: operation });
}

export const authorizeRefundRecovery = internalMutation({ args: { token: v.string() }, handler: async (ctx, { token }) => {
  await authorizeRefundWrite(ctx, token, "checkout.resumeRentalRefund");
} });

function confirmedRefundPence(refund: any) {
  return confirmedRentalRefundPence([refund]);
}

/** Minimal server-only address lookup: a linked rental never falls back to a reused mailbox. */
export const changeRecipient = internalQuery({
  args: { bookingId: v.id("bookings"), expectedAccountId: v.optional(v.id("accounts")), expectedRecipientEmail: v.optional(v.string()) },
  handler: async (ctx, { bookingId, expectedAccountId, expectedRecipientEmail }) => {
    const booking = await ctx.db.get(bookingId);
    if (!booking) return null;
    const account = await accountForRental(ctx, booking);
    if (expectedAccountId && account?._id !== expectedAccountId) return null;
    const email = booking.accountId
      ? account?.email
      : (account?.email ?? booking.guestEmail);
    if (expectedRecipientEmail !== undefined && (!email || email.trim().toLowerCase() !== expectedRecipientEmail)) return null;
    return email ? { email, bookingId } : null;
  },
});

export const alertRefundContactChange = internalMutation({
  args: { bookingId: v.id("bookings"), refundId: v.id("rental_refunds") },
  handler: async (ctx, { bookingId, refundId }) => {
    const refund = await ctx.db.get(refundId);
    if (!refund || refund.bookingId !== bookingId || (!refund.expectedAccountId && refund.expectedRecipientEmail === undefined)) throw Error("Refund notification binding unavailable.");
    await queueOwnerNotification(ctx,{eventKey:`refund-email-contact-changed:${refundId}`,kind:"checkout_failure",bookingId,title:"Refund email needs review",body:"A refund email was not sent because the rental contact changed or is unavailable. Check the payment and contact before notifying the renter."});
  },
});

function itemPaymentSources(booking: any, lineIndex: number) {
  if (booking.itemPaymentLedgerVersion !== 1 || booking.itemPaymentLedger?.length !== booking.lineItems?.length) return null;
  const row = booking.itemPaymentLedger[lineIndex], line = booking.lineItems[lineIndex], funding = booking.checkoutLineFunding?.[lineIndex];
  if (!row || !line || !funding || String(row.listingId) !== String(line.listingId) || row.qty !== line.qty || String(funding.listingId) !== String(line.listingId) || funding.qty !== line.qty || !Array.isArray(row.sources) || !Number.isFinite(funding.card)) return null;
  if (row.sources.some((source: any) => !source.paymentIntentId || !Number.isSafeInteger(source.amountPence) || source.amountPence <= 0) || new Set(row.sources.map((source: any) => source.paymentIntentId)).size !== row.sources.length || row.sources.reduce((sum: number, source: any) => sum + source.amountPence, 0) !== Math.round(funding.card * 100)) return null;
  return row.sources as { paymentIntentId: string; amountPence: number }[];
}

async function addedItemRefundSource(ctx: any, booking: any, lineIndex: number, loadedAdditions?: any[]) {
  const line = booking.lineItems?.[lineIndex];
  if (!line) return null;
  const matches = (candidate: any) => String(candidate.listingId) === String(line.listingId) && candidate.start === line.start && candidate.end === line.end && candidate.qty === line.qty && candidate.lineTotal === line.lineTotal;
  if (booking.lineItems.filter(matches).length !== 1) return null;
  const additions = loadedAdditions ?? await ctx.db.query("rental_additions").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(101);
  if (additions.length > 100) return null;
  const matching = additions.filter((addition: any) => addition.status === "applied" && !addition.draftReplacement && matches(addition));
  if (matching.length !== 1) return null;
  const addition = matching[0];
  const cardPence = Math.round(line.lineTotal * 100);
  if (!Number.isSafeInteger(cardPence) || cardPence <= 0 || !addition.paymentIntentId || addition.cardPaidPence !== cardPence || (addition.securityCharge ?? 0) !== 0 || (addition.membershipFee ?? 0) !== 0 || (addition.creditAppliedPence ?? 0) !== 0) return null;
  return { paymentIntentId: addition.paymentIntentId, cardPence };
}

export const details = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    refreshKey: v.optional(v.number()),
  },
  handler: async (ctx, { token, bookingId }) => {
    if (rentalFinanceSessionMigrationEnabled()) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, token, "customers:read");
      await assertAdminScopeSession(ctx, token, "rentals:read");
      await assertAdminScopeSession(ctx, token, "verification:read");
      await assertAdminScopeSession(ctx, token, "payments:read");
    } else if (!checkAdminToken(token)) return null;
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    const handoverReceipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(501);
    let handoverHistoryComplete = handoverReceipts.length <= 500;
    let handedOverByLine: Record<string, number> = {};
    if (handoverHistoryComplete) {
      try { if (handoverReceipts.length) handedOverByLine = handoverReceiptTotals(b.lineItems, handoverReceipts, b); }
      catch { handoverHistoryComplete = false; }
    }
    let verificationArchiveReady = false;
    if (b.idVerifyStatus === "verified") {
      try {
        await assertVerificationArchive(ctx, b);
        verificationArchiveReady = true;
      } catch {}
    }
    const refunds = await ctx.db
      .query("rental_refunds")
      .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
      .collect();
    const appliedSwap = await ctx.db.query("rental_item_swaps").withIndex("by_booking_status", q => q.eq("bookingId", bookingId).eq("status", "applied")).first();
    let hasRefundablePayment = !!b.stripePaymentIntentId;
    if(!hasRefundablePayment){try{hasRefundablePayment=(await rentalPaymentSources(ctx,b)).length>0;}catch{}}
    const needsAdditionSources = b.lineItems.some((_line, index) => !b.checkoutLineFunding?.[index]);
    const additions = needsAdditionSources ? await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101) : [];
    const addedItemCardPence = await Promise.all(b.lineItems.map(async (_line, index) => b.checkoutLineFunding?.[index] ? null : (await addedItemRefundSource(ctx, b, index, additions))?.cardPence ?? null));
    return {
      ...b,
      diditProviderPendingRevision: (await verificationDocumentProjection(ctx, b)).pendingRevision,
      laterPickupStatus: await laterPickupProjection(ctx, b),
      verificationWindowClosed: verificationWindowClosed(b),
      documentAccountId: (await accountForRental(ctx,b))?._id ?? null,
      requiresDroneLicence: await requiresDroneLicence(ctx, b),
      droneLicenceStatus: await droneLicenceStatusForRental(ctx, b),
      verificationArchiveReady,
      handoverHistoryComplete,
      handedOverByLine,
      lineItems: await Promise.all(
        bookingStockLines(b).map(async (line) => {
          const listing = await ctx.db.get(line.listingId);
          const imageSources = listingRentalImages(listing);
          return { ...line, heroImage: imageSources[0] ?? null, imageSources };
        }),
      ),
      rentalRefunds: refunds,
      hasRefundablePayment,
      itemRefundSourceUncertain: !!appliedSwap,
      addedItemCardPence,
      controlsSnapshot: rentalControlsSnapshot(b, refunds),
      cancellationKind: bookingCancelKindOrNull(b, Date.now()),
      cancellationTermsVersion: b.agreementDocs?.find((doc: { kind: string; version: string }) => doc.kind === "cancellation")?.version ?? "2026-10-v10",
    };
  },
});
async function qualifyReschedule(
  ctx: QueryCtx,
  b: Doc<"bookings"> | null,
  args: {
    start: number;
    end?: number;
    keepAgreedPrice?: boolean;
    reason: string;
    expectedSnapshot?: string;
    pickupChange?: {lineIndex:number;time:string};
    handoverChange?: {lineIndexes:number[];time:string;kind:"pickup"|"return"};
  },
) {
  const { start, end, keepAgreedPrice, reason, expectedSnapshot, pickupChange, handoverChange } = args;
  const activeReturn=b?.status==="active"&&handoverChange?.kind==="return";
  const paidDiditDateCorrection = !!b && b.status === "pending_verification" &&
    b.verificationProvider === "didit" && b.idVerifyStatus === "verified" &&
    b.verificationConfirmationIssue === "rental_window_expired" &&
    Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt! > 0;
  if (!b || b.status !== "confirmed" && !activeReturn && !paidDiditDateCorrection)
    throw Error("Only an upcoming rental or an active rental return can change this time");
  const changesPickup = !!pickupChange || handoverChange?.kind === "pickup" ||
    (!handoverChange && start !== Math.min(...b.lineItems.map(line => line.start)));
  if (changesPickup && !await rentalVerificationSourceAllowed(ctx, b))
    throw Error("Verification needs checking before changing pickup dates or times.");
  const bookingId = b._id;
  await assertSwapStockReconciled(ctx, bookingId);
  if (hasBlockingRentalOperation(b))
    throw Error(
      "Finish the open cancellation, item addition or approved extension first",
    );
  const refunds = await ctx.db
    .query("rental_refunds")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect();
  if (
    expectedSnapshot &&
    expectedSnapshot !== rentalControlsSnapshot(b, refunds)
  )
    throw Error("The rental changed. Refresh and review the dates again.");
  if (refunds.some(rentalRefundBlocksNewOperation))
    throw Error("Wait for the open refund to settle first.");
  if (reason.trim().length < 5) throw Error("Record the reason for the change");
  if (
    !Number.isSafeInteger(start) ||
    start % 86400000 !== 0 ||
    !activeReturn && start < londonStartOfDay(Date.now())
  )
    throw Error("Choose a future start date");
  const reservations = await ctx.db
    .query("reservations")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect();
  if (reservations.some((r) => r.source !== "site"))
    throw Error("Manage this rental through its original booking platform");
  assertScheduleInventoryResolved(paidDiditDateCorrection ? reservations.filter((reservation) => reservation.status !== "hold") : reservations);
  if(activeReturn&&reservations.some(r=>r.status==="returned"||r.extensionRequestId&&["confirmed","active"].includes(r.status)))
    throw Error("This rental has returned or extended items. Reconcile the physical allocation before changing its return time.");
  let allocationMode: "legacy" | "precise" | "day";
  if (paidDiditDateCorrection) {
    const holds = reservations.filter((reservation) => reservation.status === "hold");
    const now = Date.now();
    if (!b.stockHoldFingerprint || !holds.length || reservations.some((reservation) => !["hold", "cancelled"].includes(reservation.status)) ||
        holds.some((hold) => hold.source !== "site" || hold.holdExpiresAt !== undefined && hold.holdExpiresAt <= now) ||
        stockAllocationFingerprint(b, holds) !== b.stockHoldFingerprint)
      throw Error("The paid rental's original stock hold cannot be safely verified. Review this booking before changing dates.");
    allocationMode = await assertRentalAllocation(ctx, b, holds.map((hold) => ({ ...hold, status: "confirmed" })));
  } else {
    allocationMode = await assertRentalAllocation(ctx, b, reservations);
  }
  const previous = Math.min(...b.lineItems.map((li) => li.start));
  const shift = start - previous;
  const previousEnd = Math.max(...b.lineItems.map((li) => li.end));
  if (
    end !== undefined &&
    (!Number.isSafeInteger(end) || end % 86400000 !== 0 || end < start)
  )
    throw Error("Choose a valid return date on or after the start.");
  const endShift = end === undefined ? 0 : end - (previousEnd + shift);
  if (endShift !== 0 && keepAgreedPrice !== true)
    throw Error(
      "Confirm that the changed duration keeps the agreed charges; extra days are complimentary.",
    );
  const lines = bookingStockLines(b).map((li,index) => ({
    ...li,
    start: li.start + shift,
    end: li.end + shift + endShift,
    ...(pickupChange?.lineIndex===index ? {pickupTime:pickupChange.time} : {}),
    ...(handoverChange?.lineIndexes.includes(index) ? handoverChange.kind === "pickup" ? {pickupTime:handoverChange.time} : {returnTime:handoverChange.time} : {}),
  }));
  const pickupChanged = shift !== 0 || !!pickupChange || handoverChange?.kind === "pickup";
  if (pickupChanged && bookingVerificationProvenance(b) === "didit" &&
      !verificationCoversPickups({ ...b, lineItems: lines }))
    throw Error("The new pickup is after verification expires, or its time is missing. Complete a new verification before rescheduling.");
  if (!pickupChange && !handoverChange) {
    assertFutureReschedulePickups(lines);
    if (shift === 0 && endShift === 0) throw Error("Choose a different date for the rental.");
  }
  if(pickupChange){
    if(!Number.isSafeInteger(pickupChange.lineIndex)||!lines[pickupChange.lineIndex]||!RENTAL_TIME_SLOTS.includes(pickupChange.time))throw Error("Choose a valid item and available pickup time.");
    assertUnambiguousLineSelection(b.lineItems, [pickupChange.lineIndex]);
    const selected=lines[pickupChange.lineIndex];
    rentalWindow(selected);
    if(londonRentalInstant(selected.start,pickupChange.time)<=Date.now())throw Error("Choose a future pickup time.");
  }
  if(handoverChange){
    const {lineIndexes,time,kind}=handoverChange;
    if(!lineIndexes.length||lineIndexes.length>lines.length||new Set(lineIndexes).size!==lineIndexes.length||lineIndexes.some(index=>!Number.isSafeInteger(index)||!lines[index])||!RENTAL_TIME_SLOTS.includes(time))throw Error("Choose valid items and an available time.");
    assertUnambiguousLineSelection(b.lineItems, lineIndexes);
    for(const index of lineIndexes){const line=lines[index];rentalWindow(line);if(londonRentalInstant(kind==="pickup"?line.start:line.end,time)<=Date.now())throw Error("Choose a future handover time.");}
  }
  await assertRenterExposure(ctx, b, lines);
  await assertFreshSharedStock(ctx);
  await assertRentalInventory(ctx, lines, bookingId);
  return {
    lines,
    reservations,
    allocationMode,
    paidDiditDateCorrection,
    endShift,
    controlsSnapshot: rentalControlsSnapshot(b, refunds),
  };
}

export const previewReschedule = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    start: v.number(),
    end: v.optional(v.number()),
    keepAgreedPrice: v.optional(v.boolean()),
    reason: v.string(),
  },
  handler: async (ctx, { token, bookingId, ...args }) => {
    await authorizeScheduleRead(ctx, token);
    if (rentalScheduleSessionMigrationEnabled()) await assertAdminScopeSession(ctx, token, "payments:read");
    const booking = await ctx.db.get(bookingId);
    try {
      const proposal = await qualifyReschedule(ctx, booking, args);
      return {
        ok: true,
        controlsSnapshot: proposal.controlsSnapshot,
        start: args.start,
        end:
          args.end ?? Math.max(...proposal.lines.map((line: any) => line.end)),
        total: booking!.total,
        depositHoldAmount: booking!.depositHoldAmount ?? 0,
      };
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof Error
            ? error.message
            : "The date change could not be checked.",
      };
    }
  },
});

export const renterReschedulePreview = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    start: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, { token, bookingId, start, reason }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in to check this rental.");
    const booking = await ownedBooking(ctx, account, bookingId);
    if (!await renterRentalActionReadyWithSource(ctx,booking)) return { ok: false, needsReverification: false, reason: "Rental changes are available after payment and Didit verification are complete." };
    try {
      const proposal = await qualifyReschedule(ctx, booking, { start, reason });
      return {
        ok: true,
        needsReverification: false,
        start,
        end: Math.max(...proposal.lines.map((line: any) => line.end)),
        controlsSnapshot: proposal.controlsSnapshot,
      };
    } catch (error) {
      const needsReverification = error instanceof Error && error.message.startsWith("The new pickup is after verification expires") &&
        proposedVerificationRenewalAllowed(booking, start);
      return {
        ok: false,
        needsReverification: needsReverification && PROPOSED_DATE_REVERIFICATION_READY,
        reason: needsReverification ? "These dates need a fresh verification. Contact the team before changing your booking; the new dates have not been checked or reserved." : error instanceof Error ? error.message : "Availability could not be checked.",
      };
    }
  },
});

export const renterPrepareProposedVerification = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), start: v.number() },
  handler: async (ctx, { token, bookingId, start }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in to continue.");
    const booking = await ownedBooking(ctx, account, bookingId);
    if (!PROPOSED_DATE_REVERIFICATION_READY) throw Error("Contact the team to arrange verification for these dates. Your existing booking is unchanged.");
    if (booking.status !== "confirmed" || !await renterRentalActionReadyWithSource(ctx,booking) || hasBlockingRentalOperation(booking) ||
        booking.diditCreationUnknown || booking.diditRecoveredUnusedSessionId || booking.diditSessionClaim || account.activeDiditShadow || account.activeDiditVerification?.bookingId === bookingId ||
        !proposedVerificationRenewalAllowed(booking, start))
      throw Error("This date cannot start a new verification. Refresh the rental and try again.");
    const snapshot = verificationProposalSnapshot(booking);
    if (!snapshot) throw Error("The rental schedule needs checking.");
    const existing = booking.verificationRenewalProposal;
    if (existing && existing.start === start && existing.snapshot === snapshot) return { prepared: true };
    await ctx.db.patch(bookingId, { verificationRenewalProposal: { start, snapshot, createdAt: Date.now() } });
    return { prepared: true };
  },
});

/** Live, renter-owned availability check for a pickup or return-time request. */
export const renterHandoverPreview = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    lineIndexes: v.array(v.number()),
    kind: v.union(v.literal("pickup"), v.literal("return")),
    time: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, { token, bookingId, lineIndexes, kind, time, reason }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in to check this rental.");
    const booking = await ownedBooking(ctx, account, bookingId);
    if (!(kind === "return" && activeReturnTimeRequestReady(booking)) && !await renterRentalActionReadyWithSource(ctx,booking)) return { ok: false, reason: "Rental changes are available after payment and Didit verification are complete." };
    const indexes = [...lineIndexes].sort((left, right) => left - right);
    try {
      const proposal = await qualifyReschedule(ctx, booking, {
        start: Math.min(...booking.lineItems.map((line: any) => line.start)),
        reason,
        handoverChange: { lineIndexes: indexes, kind, time },
      });
      return { ok: true, controlsSnapshot: proposal.controlsSnapshot, lineIndexes: indexes, kind, time };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : "That handover time could not be checked." };
    }
  },
});

/** Admin-side approval recheck; it intentionally does not accept renter sessions. */
export const previewHandoverTimes = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    lineIndexes: v.array(v.number()),
    kind: v.union(v.literal("pickup"), v.literal("return")),
    time: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, { token, bookingId, lineIndexes, kind, time, reason }) => {
    await authorizeScheduleRead(ctx, token);
    const booking = await ctx.db.get(bookingId);
    if (!booking) return { ok: false, reason: "Rental not found." };
    const indexes = [...lineIndexes].sort((left, right) => left - right);
    try {
      const proposal = await qualifyReschedule(ctx, booking, {
        start: Math.min(...booking.lineItems.map((line: any) => line.start)),
        reason,
        handoverChange: { lineIndexes: indexes, kind, time },
      });
      return { ok: true, controlsSnapshot: proposal.controlsSnapshot, lineIndexes: indexes, kind, time };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : "That handover time could not be checked." };
    }
  },
});

export const changePickupTime = fencedMutation({
  args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),lineIndex:v.number(),pickupTime:v.string(),expectedSnapshot:v.string(),reason:v.string()},
  handler:async(ctx,args)=>{
    await authorizeScheduleWrite(ctx,args.token,"rentalOperations.changePickupTime");
    if(!/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId))throw Error("Invalid change request.");
    if(!args.expectedSnapshot.trim())throw Error("The rental changed. Refresh and review the pickup time.");
    const fingerprint=JSON.stringify([args.lineIndex,args.pickupTime,args.expectedSnapshot,args.reason.trim()]);
    const prior=await ctx.db.query("rental_time_changes").withIndex("by_request",q=>q.eq("bookingId",args.bookingId).eq("requestId",args.requestId)).unique();
    if(prior){if(prior.fingerprint!==fingerprint)throw Error("This request was already used for a different change.");return {ok:true,detail:prior.detail};}
    await assertNoOpenRentalRequests(ctx,args.bookingId);
    const booking=await ctx.db.get(args.bookingId);
    if(!booking||!booking.lineItems.length)throw Error("Rental not found.");
    const oldLines=bookingStockLines(booking),oldLine=oldLines[args.lineIndex];
    if(!oldLine)throw Error("Choose an item from this rental.");
    if(oldLine.pickupTime===args.pickupTime)throw Error("Choose a different pickup time.");
    const start=Math.min(...oldLines.map(line=>line.start));
    const {lines,reservations,allocationMode}=await qualifyReschedule(ctx,booking,{start,reason:args.reason,expectedSnapshot:args.expectedSnapshot,pickupChange:{lineIndex:args.lineIndex,time:args.pickupTime}});
    const earliest=lines.reduce((best,line)=>line.start<best.start||line.start===best.start&&(line.pickupTime??"00:00")<(best.pickupTime??"00:00")?line:best);
    const updated={...booking,lineItems:lines,pickupTime:earliest.pickupTime ?? undefined};
    await schedulePickupHold(ctx,updated);
    await ctx.db.patch(args.bookingId,{lineItems:lines,pickupTime:updated.pickupTime});
    await refreshQueuedVerificationEmail(ctx,args.bookingId);
    for(const reservation of reservations)if(["confirmed","hold"].includes(reservation.status))await ctx.db.patch(reservation._id,{status:"cancelled"});
    for(const line of lines){
      const listing=await ctx.db.get(line.listingId);
      const window=allocationMode==="legacy"?{start:line.start,end:line.end}:stockWindow(line,allocationMode==="precise");
      const components = await storedBookingComponents(ctx,line,args.bookingId) ?? listing!.components;
      for(const component of components)await ctx.db.insert("reservations",{inventoryUnitId:component.inventoryUnitId,listingId:line.listingId,...(line.lineInstanceId?{lineInstanceId:line.lineInstanceId}:{}),bookingId:args.bookingId,...window,qty:component.qty*line.qty,source:"site",status:"confirmed"});
    }
    const day=(value:number)=>new Date(value).toISOString().slice(0,10);
    const schedule=lines.map(line=>`${line.qty}× ${displayListingTitle(line.title)}: ${day(line.start)} at ${line.pickupTime ?? "time to be confirmed"}`).join("; ");
    const detail=`${displayListingTitle(oldLine.title)} pickup on ${day(oldLine.start)} changed from ${oldLine.pickupTime ?? "time to be confirmed"} to ${args.pickupTime}. Current pickup schedule: ${schedule}.`;
    const account=await accountForRental(ctx,booking);
    if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId:args.bookingId,sender:"system",text:`${detail} All times are London local time. Agreed charges and security are unchanged. ${args.reason.trim()}`});
    await queueRentalEmail(ctx,args.bookingId,"time_change",{changeDetail:detail,changeSchedule:pickupScheduleFingerprint(updated)});
    await queueRmv2Sync(ctx,args.bookingId);
    await ctx.db.insert("rental_time_changes",{bookingId:args.bookingId,requestId:args.requestId,fingerprint,detail,createdAt:Date.now()});
    return {ok:true,detail};
  },
});

export const changeHandoverTimes = fencedMutation({
  args:{token:v.string(),bookingId:v.id("bookings"),requestId:v.string(),changeRequestId:v.optional(v.id("rental_change_requests")),lineIndexes:v.array(v.number()),kind:v.union(v.literal("pickup"),v.literal("return")),time:v.string(),expectedSnapshot:v.string(),reason:v.string()},
  handler:async(ctx,args)=>{
    await authorizeScheduleWrite(ctx,args.token,"rentalOperations.changeHandoverTimes");
    if(!/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId))throw Error("Invalid change request.");
    if(!args.expectedSnapshot.trim())throw Error("The rental changed. Refresh and review the time.");
    const lineIndexes=[...args.lineIndexes].sort((left,right)=>left-right);
    const fingerprint=JSON.stringify([lineIndexes,args.kind,args.time,args.expectedSnapshot,args.reason.trim()]);
    const booking=await ctx.db.get(args.bookingId);
    if(!booking?.lineItems.length)throw Error("Rental not found.");
    const operationKey=handoverRequestKey(lineIndexes,args.kind,args.time,args.expectedSnapshot);
    const approved=await approvedRequest(ctx,booking,args.changeRequestId,"handover",operationKey);
    if(approved){
      if(approved.requestId!==args.requestId)throw Error("Use the approved time-change request for this rental.");
      const proposal=approved.requestedHandover;
      if(!proposal||approved.requestedSnapshot!==args.expectedSnapshot||proposal.kind!==args.kind||proposal.time!==args.time||JSON.stringify([...proposal.lineIndexes].sort((left,right)=>left-right))!==JSON.stringify(lineIndexes))throw Error("Use the exact pickup or return time the renter requested.");
      if(approved.execution?.status==="applied")return {ok:true,detail:approved.execution.detail};
    }
    const prior=await ctx.db.query("rental_time_changes").withIndex("by_request",q=>q.eq("bookingId",args.bookingId).eq("requestId",args.requestId)).unique();
    if(prior){if(prior.fingerprint!==fingerprint)throw Error("This request was already used for a different change.");return {ok:true,detail:prior.detail};}
    await assertNoOpenRentalRequests(ctx,args.bookingId,approved?approved._id:undefined);
    const oldLines=bookingStockLines(booking);
    if(lineIndexes.every(index=>oldLines[index]&&(args.kind==="pickup"?oldLines[index].pickupTime:oldLines[index].returnTime)===args.time))throw Error("Choose a different time for at least one selected item.");
    const start=Math.min(...oldLines.map(line=>line.start));
    const {lines,reservations,allocationMode}=await qualifyReschedule(ctx,booking,{start,reason:args.reason,expectedSnapshot:args.expectedSnapshot,handoverChange:{lineIndexes,kind:args.kind,time:args.time}});
    const activeUpdates:Array<{id:typeof reservations[number]["_id"];start:number;end:number;turnaroundBufferMinutes?:number}>=[];
    if(booking.status==="active")for(const reservation of reservations.filter(row=>["confirmed","active"].includes(row.status))){
      const matches=oldLines.map((line,index)=>({line,index})).filter(({line})=>{
        if(String(line.listingId)!==String(reservation.listingId))return false;
        const window=allocationMode==="legacy"?{start:line.start,end:line.end}:stockWindow(line,allocationMode==="precise");
        const normalizedEnd=reservation.end+(reservation.endExclusive&&reservation.turnaroundBufferMinutes!==60?3600000:0);
        return window.start===reservation.start&&window.end===normalizedEnd;
      });
      const windows=matches.map(({index})=>allocationMode==="legacy"?{start:lines[index].start,end:lines[index].end}:stockWindow(lines[index],allocationMode==="precise"));
      if(!windows.length||new Set(windows.map(window=>JSON.stringify([window.start,window.end]))).size!==1)throw Error("The affected items share an ambiguous physical allocation. Reconcile it before changing the return time.");
      activeUpdates.push({id:reservation._id,start:windows[0].start,end:windows[0].end,...(reservation.endExclusive?{turnaroundBufferMinutes:60}:{})});
    }
    const earliest=lines.reduce((best,line)=>line.start<best.start||line.start===best.start&&(line.pickupTime??"00:00")<(best.pickupTime??"00:00")?line:best);
    const latest=lines.reduce((best,line)=>line.end>best.end||line.end===best.end&&(line.returnTime??"23:59")>(best.returnTime??"23:59")?line:best);
    const updated={...booking,lineItems:lines,pickupTime:earliest.pickupTime??undefined,returnTime:latest.returnTime??undefined};
    if(args.kind==="pickup")await schedulePickupHold(ctx,updated);
    await ctx.db.patch(args.bookingId,{lineItems:lines,pickupTime:updated.pickupTime,returnTime:updated.returnTime});
    if(args.kind==="pickup")await refreshQueuedVerificationEmail(ctx,args.bookingId);
    if(booking.status==="active")for(const {id,...window} of activeUpdates)await ctx.db.patch(id,window);
    else {
      for(const reservation of reservations)if(["confirmed","hold"].includes(reservation.status))await ctx.db.patch(reservation._id,{status:"cancelled"});
      for(const line of lines){const listing=await ctx.db.get(line.listingId);const window=allocationMode==="legacy"?{start:line.start,end:line.end}:stockWindow(line,allocationMode==="precise");const components=await storedBookingComponents(ctx,line,args.bookingId)??listing!.components;for(const component of components)await ctx.db.insert("reservations",{inventoryUnitId:component.inventoryUnitId,listingId:line.listingId,...(line.lineInstanceId?{lineInstanceId:line.lineInstanceId}:{}),bookingId:args.bookingId,...window,qty:component.qty*line.qty,source:"site",status:"confirmed"});}
    }
    const day=(value:number)=>new Date(value).toISOString().slice(0,10);
    const detail=lineIndexes.map(index=>{const before=oldLines[index],after=lines[index],previous=args.kind==="pickup"?before.pickupTime:before.returnTime;return `${before.qty}× ${displayListingTitle(before.title)} ${args.kind} on ${day(args.kind==="pickup"?after.start:after.end)} changed from ${previous??"time to be confirmed"} to ${args.time}`;}).join("; ")+".";
    const account=await accountForRental(ctx,booking);
    if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId:args.bookingId,sender:"system",text:`${detail} All times are London local time. Agreed charges and security are unchanged. ${args.reason.trim()}`});
    await queueRentalEmail(ctx,args.bookingId,"time_change",{changeDetail:detail,changeSchedule:handoverScheduleFingerprint(updated),changeKind:args.kind});
    await queueRmv2Sync(ctx,args.bookingId);
    await ctx.db.insert("rental_time_changes",{bookingId:args.bookingId,requestId:args.requestId,fingerprint,detail,createdAt:Date.now()});
    if(approved)await finishRequest(ctx,booking,args.changeRequestId,"handover",operationKey,detail);
    return {ok:true,detail};
  },
});

export const reschedule = fencedMutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    start: v.number(),
    end: v.optional(v.number()),
    keepAgreedPrice: v.optional(v.boolean()),
    reason: v.string(),
    expectedSnapshot: v.optional(v.string()),
    changeRequestId: v.optional(v.id("rental_change_requests")),
  },
  handler: async (
    ctx,
    {
      token,
      bookingId,
      start,
      end,
      keepAgreedPrice,
      reason,
      expectedSnapshot,
      changeRequestId,
    },
  ) => {
    await authorizeScheduleWrite(ctx, token, "rentalOperations.reschedule");
    if (!expectedSnapshot?.trim()) throw Error("Review the current rental before changing its dates.");
    const b = await ctx.db.get(bookingId);
    const operationKey = rescheduleRequestKey(
      start,
      end,
      keepAgreedPrice,
      reason,
    );
    const request = await approvedRequest(
      ctx,
      b,
      changeRequestId,
      "reschedule",
      operationKey,
    );
    if (request?.execution?.status === "applied") return { ok: true };
    await assertNoOpenRentalRequests(ctx, bookingId, request?._id);
    if (request?.requestedStart !== undefined) {
      if (start !== request.requestedStart || end !== undefined || !request.requestedSnapshot || expectedSnapshot !== request.requestedSnapshot || request.requestedEnd === undefined)
        throw Error("Use the exact dates the renter requested. Ask them to send a new request to change them.");
    }
    const { lines, reservations, allocationMode, paidDiditDateCorrection, endShift } =
      await qualifyReschedule(ctx, b, {
        start,
        end,
        keepAgreedPrice,
        reason,
        expectedSnapshot,
      });
    if (request?.requestedStart !== undefined && Math.max(...lines.map((line) => line.end)) !== request.requestedEnd)
      throw Error("The rental dates changed after the request. Ask the renter to send a fresh date request.");
    await ctx.db.patch(bookingId, {
      lineItems: lines,
      cancellationPolicyStart: start,
      ...(paidDiditDateCorrection ? { verificationConfirmationIssue: undefined } : {}),
    });
    await refreshQueuedVerificationEmail(ctx,bookingId);
    await schedulePickupHold(ctx, { ...b, lineItems: lines });
    for (const r of reservations)
      if (["confirmed", "hold"].includes(r.status))
        await ctx.db.patch(r._id, { status: "cancelled" });
    const newAllocation: any[] = [];
    for (const li of lines) {
      const listing = await ctx.db.get(li.listingId);
      if (!listing) throw Error("A rental item is no longer in the catalogue. Review this booking before changing dates.");
      const window =
        allocationMode === "legacy"
          ? { start: li.start, end: li.end }
          : stockWindow(li, allocationMode === "precise");
      const components = await storedBookingComponents(ctx, li, bookingId) ?? listing!.components;
      for (const comp of components) {
        const row = {
          inventoryUnitId: comp.inventoryUnitId,
          listingId: li.listingId,
          ...(li.lineInstanceId ? {lineInstanceId:li.lineInstanceId} : {}),
          bookingId,
          ...window,
          qty: comp.qty * li.qty,
          source: "site" as const,
          status: paidDiditDateCorrection ? "hold" as const : "confirmed" as const,
        };
        newAllocation.push(row);
        await ctx.db.insert("reservations", row);
      }
    }
    if (paidDiditDateCorrection) {
      await ctx.db.patch(bookingId, {
        stockHoldFingerprint: stockAllocationFingerprint({ ...b, lineItems: lines }, newAllocation),
      });
    }
    const a = await accountForRental(ctx, b);
    const detail = `${new Date(start).toISOString().slice(0, 10)} → ${new Date(Math.max(...lines.map((li) => li.end))).toISOString().slice(0, 10)}`;
    if (a)
      await postRentalMessage(ctx, {
        accountId: a._id,
        bookingId,
        sender: "system",
        text: paidDiditDateCorrection
          ? `Your paid rental dates have been updated to ${detail}. We are checking the new dates against current availability before confirming the rental. Your agreed charges and security are unchanged. ${reason.trim()}`
          : `The team rescheduled your rental to ${detail}. Agreed charges and security are unchanged${endShift > 0 ? "; the additional days have no extra rental charge" : ""}. Any eligible refund is recorded separately. ${reason.trim()}`,
        ...(changeRequestId
          ? { meta: { type: "rental_change_applied", changeRequestId } }
          : {}),
      });
    if (paidDiditDateCorrection) {
      await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId, attempt: 0 });
    } else {
      await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
        bookingId,
        kind: "rescheduled",
        detail,
      });
    }
    await queueRmv2Sync(ctx, bookingId);
    await finishRequest(
      ctx,
      b,
      changeRequestId,
      "reschedule",
      operationKey,
      paidDiditDateCorrection
        ? `Paid rental dates updated to ${detail}; the new dates are being checked before booking confirmation.`
        : `Rental dates updated to ${detail}. Agreed charges are unchanged; any eligible refund is recorded separately.`,
    );
    return { ok: true };
  },
});

/** @deprecated Use the renter-approved equipment-change flow for any item removal. */
export const removeItem = mutation({
  args: {
    expectedSnapshot:v.optional(v.string()),
    token: v.string(),
    bookingId: v.id("bookings"),
    requestId: v.string(),
    lineIndex: v.number(),
    listingId: v.id("listings"),
    expectedQty: v.number(),
    expectedStart: v.number(),
    expectedEnd: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await authorizeScheduleWrite(ctx, args.token, "rentalOperations.removeItem");
    throw Error("Standalone item removal is disabled because it does not settle the rental price. Use the renter-approved equipment change flow.");
  },
});

export const prepareRefund = internalMutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    requestId: v.string(),
    amountPence: v.optional(v.number()),
    lineIndex: v.optional(v.number()),
    reason: v.string(),
    expectedSnapshot: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { token, bookingId, requestId, amountPence, lineIndex, reason, expectedSnapshot },
  ) => {
    await authorizeRefundWrite(ctx, token, "rentalOperations.refund");
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId))
      throw Error("Invalid refund request");
    const abandoned = await ctx.db.query("rental_refund_abandoned_attempts")
      .withIndex("by_request", q => q.eq("requestId", requestId)).take(1);
    if (abandoned.length) throw Error("This refund attempt was closed before registration. Start a new review.");
    const priorMatches = await ctx.db
      .query("rental_refunds")
      .withIndex("by_request", (q) => q.eq("requestId", requestId))
      .take(2);
    if (priorMatches.length > 1) throw Error("Refund request records conflict. Review the payment history before continuing.");
    const prior = priorMatches[0];
    if (prior) {
      if (prior.bookingId !== bookingId)
        throw Error("Refund request belongs to another rental");
      if (amountPence !== undefined && prior.amountPence !== amountPence) throw Error("Refund request amount changed");
      if ((prior.lineAllocation?.lineIndex ?? undefined) !== lineIndex) throw Error("Refund item selection changed");
      if (prior.reason !== reason.trim().slice(0,400)) throw Error("Refund request reason changed");
      if (prior.lineAllocation && !["succeeded", "failed"].includes(prior.status) && !prior.stripeRefundId && !prior.refundReceipts?.some(receipt => receipt.stripeRefundId || receipt.approvalRequestId)) {
        const appliedSwap = await ctx.db.query("rental_item_swaps").withIndex("by_booking_status", q => q.eq("bookingId", bookingId).eq("status", "applied")).first();
        const booking = appliedSwap ? await ctx.db.get(bookingId) : null;
        const ledger = booking && itemPaymentSources(booking, prior.lineAllocation.lineIndex);
        const line = booking?.lineItems[prior.lineAllocation.lineIndex];
        if (appliedSwap && (!ledger || !line || String(line.listingId)!==String(prior.lineAllocation.listingId) || line.qty!==prior.lineAllocation.qty || !prior.lineAllocation.sourceCaps?.length || prior.lineAllocation.sourceCaps.reduce((sum,cap)=>sum+cap.amountPence,0)<prior.amountPence || !prior.lineAllocation.sourceCaps.every(cap => ledger.some(source => source.paymentIntentId === cap.paymentIntentId && source.amountPence >= cap.amountPence)))) throw Error("The item payment source changed after an equipment change. Review the payment history and use a rental-total refund instead.");
      }
      return prior;
    }
    const b = await ctx.db.get(bookingId);
    if (!b || !["confirmed","active"].includes(b.status) || (!b.stripePaymentIntentId && !(await rentalPaymentSources(ctx,b)).length))
      throw Error("Only a paid rental can receive a rental refund");
    await assertSwapStockReconciled(ctx, bookingId);
    if (hasBlockingRentalOperation(b))
      throw Error(
        "Finish the open cancellation, item addition or approved extension first",
      );
    if (reason.trim().length < 5) throw Error("Record the refund reason");
    const previous = await ctx.db
      .query("rental_refunds")
      .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
      .take(101);
    if(previous.length>100) throw Error("Refund history needs review");
    if(expectedSnapshot && rentalControlsSnapshot(b,previous)!==expectedSnapshot) throw Error("The rental changed after price review. Review again.");
    if (previous.some(rentalRefundBlocksNewOperation))
      throw Error(
        "A refund is still processing. Wait for its bank result before another refund or cancellation.",
      );
    const remaining = Math.max(
      0,
      Math.round((b.total - b.depositAmount) * 100) -
        confirmedRentalRefundPence(previous),
    );
    let lineAllocation: {lineIndex:number;listingId:any;start:number;end:number;qty:number;paymentIntentId:string;amountPence:number;sourceCaps?:{paymentIntentId:string;amountPence:number}[]}|undefined;
    let lineCardPence: number | undefined;
    if(lineIndex!==undefined){
      const appliedSwap = await ctx.db.query("rental_item_swaps").withIndex("by_booking_status", q => q.eq("bookingId", bookingId).eq("status", "applied")).first();
      const ledger = itemPaymentSources(b,lineIndex);
      if(appliedSwap&&!ledger)throw Error("The item payment source changed after an equipment change. Review the payment history and use a rental-total refund instead.");
      if(!Number.isSafeInteger(lineIndex)||lineIndex<0||lineIndex>=b.lineItems.length)throw Error("Choose a booked item for this refund.");
      const line=b.lineItems[lineIndex],funding=b.checkoutLineFunding?.[lineIndex];
      const additionSource = funding ? null : await addedItemRefundSource(ctx, b, lineIndex);
      if(!additionSource&&(!funding||String(funding.listingId)!==String(line.listingId)||funding.qty!==line.qty||!Number.isFinite(funding.card)||funding.card<0))throw Error("This item has no reliable original card allocation. Use a reviewed rental-total adjustment instead.");
      const representedRefunds=new Set((ledger ? b.itemPaymentLedgerRefundIds??[] : []).map(String));
      const legacyRefund=previous.some((r:any)=>!r.lineAllocation&&confirmedRefundPence(r)>0&&!representedRefunds.has(String(r._id)));
      if(legacyRefund)throw Error("Earlier refunds are not itemized. Review the rental refund history before refunding a specific item.");
      const alreadyForLine=previous.reduce((sum:number,r:any)=>{
        const allocation=r.lineAllocation;
        return allocation&&allocation.lineIndex===lineIndex&&String(allocation.listingId)===String(line.listingId)&&allocation.qty===line.qty
          ? sum+confirmedRefundPence(r)
          : sum;
      },0);
      lineCardPence=Math.max(0,(additionSource?.cardPence ?? Math.round(funding!.card*100))-alreadyForLine);
      let sourceCaps: {paymentIntentId:string;amountPence:number}[] | undefined;
      if(appliedSwap && ledger){
        const remaining=new Map(ledger.map(source=>[source.paymentIntentId,source.amountPence]));
        for(const refund of previous){
          const allocation=refund.lineAllocation;
          if(!allocation||allocation.lineIndex!==lineIndex||String(allocation.listingId)!==String(line.listingId)||allocation.qty!==line.qty)continue;
          const parts=refund.parts?.filter(part=>part.status==="succeeded") ?? [];
          if(parts.length){for(const part of parts){const available=remaining.get(part.paymentIntentId);if(available===undefined||part.amountPence>available)throw Error("The item payment history needs review before another refund.");remaining.set(part.paymentIntentId,available-part.amountPence);}}
          else if(refund.status==="succeeded"){const available=remaining.get(allocation.paymentIntentId);if((allocation.sourceCaps?.length??0)>1||available===undefined||refund.amountPence>available)throw Error("The item payment history needs review before another refund.");remaining.set(allocation.paymentIntentId,available-refund.amountPence);}
        }
        sourceCaps=[...remaining].filter(([,amount])=>amount>0).map(([paymentIntentId,amountPence])=>({paymentIntentId,amountPence}));
        if(sourceCaps.reduce((sum,source)=>sum+source.amountPence,0)!==lineCardPence||!sourceCaps.length)throw Error("The item payment history needs review before another refund.");
      }
      const paymentIntentId=sourceCaps?.[0]?.paymentIntentId ?? additionSource?.paymentIntentId ?? b.stripePaymentIntentId;
      if(!paymentIntentId)throw Error("This item has no verified card payment to refund.");
      lineAllocation={lineIndex,listingId:line.listingId,start:line.start,end:line.end,qty:line.qty,paymentIntentId,amountPence:0,...(sourceCaps?{sourceCaps}:{})};
    }
    const amount = amountPence ?? (lineCardPence === undefined ? remaining : Math.min(remaining, lineCardPence));
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining)
      throw Error("Refund must be within the remaining rental payment");
    if(lineCardPence!==undefined&&amount>lineCardPence)throw Error("Refund exceeds the amount charged to this item. Review the item’s recorded card amount.");
    if(lineAllocation)lineAllocation.amountPence=amount;
    const recipient = await accountForRental(ctx, b);
    const recipientEmail = (b.accountId ? recipient?.email : recipient?.email ?? b.guestEmail)?.trim().toLowerCase() ?? "";
    const id = await ctx.db.insert("rental_refunds", {
      bookingId,
      ...(recipient ? { expectedAccountId: recipient._id } : {}),
      expectedRecipientEmail: recipientEmail,
      requestId,
      amountPence: amount,
      reason: reason.trim().slice(0, 400),
      ...(lineAllocation?{lineAllocation}:{}),
      status: "prepared",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await queueRmv2Sync(ctx, bookingId);
    return (await ctx.db.get(id))!;
  },
});
export const refundContext = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => ctx.db.get(bookingId),
});
async function flagRefundStatusConflict(ctx: any, refund: any) {
  if (refund.refundStatusConflict) return;
  const revenueBefore = await rentalRevenueSnapshot(ctx, refund._id);
  await ctx.db.patch(refund._id, { refundStatusConflict: true, updatedAt: Date.now() });
  await queueChangedRentalRevenue(ctx, refund.bookingId, refund._id, revenueBefore);
  await queueOwnerNotification(ctx, {eventKey:`refund-status-conflict:${refund._id}`,kind:"checkout_failure",bookingId:refund.bookingId,title:"Refund status needs review",body:"Stripe reports a failure for a refund previously recorded as successful. Check the original Stripe refund and any dispute before further rental changes."});
}

export const recordRefund = internalMutation({
  args: {
    id: v.id("rental_refunds"),
    stripeRefundId: v.string(),
    expectedPaymentIntentId: v.optional(v.string()),
    expectedAmountPence: v.optional(v.number()),
    verifiedProviderFailure: v.optional(v.boolean()),
    status: v.union(
      v.literal("pending"),
      v.literal("succeeded"),
      v.literal("failed"),
    ),
  },
  handler: async (ctx, { id, stripeRefundId, status, expectedPaymentIntentId, expectedAmountPence, verifiedProviderFailure }) => {
    const r = await ctx.db.get(id);
    if (!r) return;
    if (expectedPaymentIntentId) {
      const booking = await ctx.db.get(r.bookingId);
      if (!booking || booking.stripePaymentIntentId !== expectedPaymentIntentId || r.allocations || r.amountPence !== expectedAmountPence)
        throw Error("Legacy rental refund payment source changed.");
    }
    if (r.stripeRefundId && r.stripeRefundId !== stripeRefundId)
      throw Error("Refund identity mismatch");
    if (verifiedProviderFailure && status === "failed" && r.status === "succeeded") {
      if (!expectedPaymentIntentId || expectedAmountPence !== r.amountPence || r.stripeRefundId !== stripeRefundId) throw Error("Refund failure evidence does not match the saved receipt.");
      await flagRefundStatusConflict(ctx, r);
      return { status: r.status, needsReview: true };
    }
    if (
      r.status === "succeeded" ||
      (r.status === "failed" && status === "pending") ||
      (r.status === status && r.stripeRefundId === stripeRefundId)
    )
      return { status: r.status };
    const revenueBefore = await rentalRevenueSnapshot(ctx, r._id);
    await ctx.db.patch(id, { stripeRefundId, status, updatedAt: Date.now() });
    await queueChangedRentalRevenue(ctx, r.bookingId, r._id, revenueBefore);
    const b = await ctx.db.get(r.bookingId);
    if (!b) return { status };
    const a = await accountForRental(ctx, b);
    const email = (b.accountId ? a?.email : a?.email ?? b.guestEmail)?.trim().toLowerCase() ?? "";
    if ((r.expectedAccountId && a?._id !== r.expectedAccountId) || (r.expectedRecipientEmail !== undefined && (!email || email !== r.expectedRecipientEmail))) {
      await queueOwnerNotification(ctx,{eventKey:`refund-owner-changed:${r._id}`,kind:"checkout_failure",bookingId:r.bookingId,title:"Refund contact needs review",body:"The rental contact changed while a refund was settling. Check the payment and contact before notifying the renter."});
      return { status };
    }
    if (a)
      await postRentalMessage(ctx, {
        accountId: a._id,
        bookingId: b._id,
        sender: "system",
        text: `Rental refund £${(r.amountPence / 100).toFixed(2)}: ${status === "succeeded" ? "confirmed by the payment provider" : status === "failed" ? "failed; the team is checking it" : "processing with the payment provider"}. ${r.reason}`,
      });
    const bound=!!r.expectedAccountId||r.expectedRecipientEmail!==undefined;
    const equipmentChange=typeof r.requestId==="string"&&r.requestId.startsWith("swap-");
    if(status==="succeeded"&&bound&&!equipmentChange&&!r.refundAmbiguity){
      await queueRentalEmail(ctx,b._id,"refund_invoice",{refundId:r._id});
    }else if(status!=="succeeded"||!bound){
      await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
        bookingId: b._id,
        ...(r.expectedAccountId ? { expectedAccountId:r.expectedAccountId } : {}),
        ...(r.expectedRecipientEmail !== undefined ? { expectedRecipientEmail:r.expectedRecipientEmail } : {}),
        ...(bound ? { refundId:r._id } : {}),
        kind: "rental refund",
        detail: `£${(r.amountPence / 100).toFixed(2)} · ${status}. ${r.reason}`,
      });
    }
    return { status };
  },
});

export const paymentSources = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b = await ctx.db.get(bookingId);
    return b ? await rentalPaymentSources(ctx, b) : [];
  },
});
export const bindRefundAllocations = internalMutation({
  args: {
    id: v.id("rental_refunds"),
    allocations: v.array(
      v.object({ paymentIntentId: v.string(), amountPence: v.number() }),
    ),
  },
  handler: async (ctx, { id, allocations }) => {
    const r = await ctx.db.get(id);
    if (!r) throw Error("Refund missing");
    if(r.lineAllocation){const caps=r.lineAllocation.sourceCaps??[{paymentIntentId:r.lineAllocation.paymentIntentId,amountPence:r.amountPence}];if(allocations.some(allocation=>!caps.some(cap=>cap.paymentIntentId===allocation.paymentIntentId&&allocation.amountPence<=cap.amountPence)))throw Error("An item refund must come only from that item’s recorded payment.");}
    if (r.allocations) return r.allocations;
    if (
      new Set(allocations.map((p) => p.paymentIntentId)).size !==
        allocations.length ||
      allocations.some(
        (p) => !Number.isSafeInteger(p.amountPence) || p.amountPence <= 0,
      ) ||
      allocations.reduce((sum, p) => sum + p.amountPence, 0) !== r.amountPence
    )
      throw Error("Invalid refund allocation");
    const revenueBefore = await rentalRevenueSnapshot(ctx, r._id);
    const booking = await ctx.db.get(r.bookingId);
    const sources = booking ? await rentalPaymentSources(ctx, booking) : [];
    const rentalOnly = allocations.every(allocation => {
      const source = sources.find((entry: any) => entry.paymentIntentId === allocation.paymentIntentId);
      return source && Number.isSafeInteger(source.maxPaidPence) && Number.isSafeInteger(source.securityPence) &&
        source.securityPence >= 0 && allocation.amountPence <= source.maxPaidPence - source.securityPence;
    });
    await ctx.db.patch(id, { allocations, ...(rentalOnly ? { allocationPolicy: "rental_only_v1" as const } : {}) });
    await queueChangedRentalRevenue(ctx, r.bookingId, r._id, revenueBefore);
    return allocations;
  },
});
function supersedingSwapRefundRetry(refund: any, paymentIntentId: string, stripeRefundId: string, attemptKey: string | undefined, attemptedAt: number) {
  if (!refund.requestId?.startsWith("swap-")) return null;
  for (const retry of refund.retryHistory ?? []) {
    if (retry.startedAt <= attemptedAt) continue;
    const later = retry.failedParts?.find((part: any) =>
      part.paymentIntentId === paymentIntentId && part.failedRefundId === stripeRefundId && part.attemptKey !== attemptKey,
    );
    if (later) return later;
  }
  return null;
}

async function flagAmbiguousSwapRefund(ctx: any, refund: any, evidence: {
  paymentIntentId: string; successfulRefundId: string; successfulAttemptKey?: string; retryAttemptKey: string;
}) {
  if (!refund.requestId?.startsWith("swap-")) return;
  const now = Date.now();
  const ambiguity = refund.refundAmbiguity ?? { ...evidence, detectedAt: now };
  if (!refund.refundAmbiguity) {
    const revenueBefore = await rentalRevenueSnapshot(ctx, refund._id);
    await ctx.db.patch(refund._id, { refundAmbiguity: ambiguity, updatedAt: now });
    await queueChangedRentalRevenue(ctx, refund.bookingId, refund._id, revenueBefore);
  }

  const swap = await ctx.db.get(refund.requestId.slice("swap-".length) as any);
  if (swap?.bookingId !== refund.bookingId) return;
  if (swap) {
    const booking = await ctx.db.get(swap.bookingId);
    if (booking && (booking.activeItemSwapId == null || booking.activeItemSwapId === swap._id)) {
      await ctx.db.patch(booking._id, { activeItemSwapId: swap._id });
    }
    if (swap.status !== "review") {
      await ctx.db.patch(swap._id, {
        status: "review",
        reconcileError: "Stripe reported success for an earlier refund after a retry began.",
        reconcileAfter: undefined,
        reconcileAttempts: 0,
        updatedAt: now,
      });
    }
  }
  await queueOwnerNotification(ctx, {
    eventKey: `swap-refund-ambiguity:${refund._id}:${evidence.paymentIntentId}:${evidence.successfulRefundId}`,
    kind: "checkout_failure",
    bookingId: refund.bookingId,
    title: "Equipment refund attempts need review",
    body: "Stripe confirmed an earlier refund after a retry began. The equipment change is locked. Compare both Stripe receipts before resolving it; no further refund or equipment update will be started automatically.",
  });
}

export const recordRefundPart = internalMutation({
  args: {
    id: v.id("rental_refunds"),
    paymentIntentId: v.string(),
    stripeRefundId: v.string(),
    status: v.string(),
    attemptKey: v.optional(v.string()),
  },
  handler: async (ctx, { id, paymentIntentId, stripeRefundId, status, attemptKey }) => {
    const r = await ctx.db.get(id);
    if (!r) return;
    const previousRefundStatus = r.status;
    const allocation = r.allocations?.find(
      (p) => p.paymentIntentId === paymentIntentId,
    );
    if (!allocation) throw Error("Unknown refund payment source");
    const existing = r.parts?.find(
      (p) => p.paymentIntentId === paymentIntentId,
    );

    const receipts = (r.refundReceipts ?? []).filter((row) => row.paymentIntentId === paymentIntentId);
    const latestReceipt = receipts.sort((a, b) => b.attemptedAt - a.attemptedAt)[0];
    if (latestReceipt && latestReceipt.attemptKey !== attemptKey) {
      if (status === "succeeded") {
        const historical = receipts.find(row => row.attemptKey === attemptKey && row.stripeRefundId === stripeRefundId);
        const retry = supersedingSwapRefundRetry(r, paymentIntentId, stripeRefundId, attemptKey, historical?.attemptedAt ?? Math.max(0, latestReceipt.attemptedAt - 1));
        if (retry) await flagAmbiguousSwapRefund(ctx, r, {
          paymentIntentId,
          successfulRefundId: stripeRefundId,
          ...(attemptKey ? { successfulAttemptKey: attemptKey } : {}),
          retryAttemptKey: retry.attemptKey,
        });
        if (!retry) await queueOwnerNotification(ctx, {
          eventKey: `refund-stale-attempt-success:${r._id}:${paymentIntentId}:${attemptKey ?? "original"}`,
          kind: "checkout_failure",
          bookingId: r.bookingId,
          title: "Refund attempts need review",
          body: "An earlier refund attempt succeeded after a later retry began. Check both Stripe receipts before closing this equipment change.",
        });
      }
      return { ignored: true, staleAttempt: true };
    }
    if (existing && existing.attemptKey === attemptKey && existing.stripeRefundId !== stripeRefundId)
      throw Error("Refund identity mismatch");
    const receiptForAttempt = receipts.find((row) => row.attemptKey === attemptKey && row.stripeRefundId === stripeRefundId);
    // A successful receipt is authoritative even if an older webhook handler
    // later reports the same attempt as failed. Conversely, never regress a
    // terminal failure back to a pending snapshot.
    const reconciledStatus = receiptForAttempt?.status === "succeeded"
      ? "succeeded"
      : receiptForAttempt?.status === "failed" && status === "pending"
        ? "failed"
        : status;
    if (existing && existing.attemptKey === attemptKey && existing.stripeRefundId === stripeRefundId && existing.status === "succeeded" && reconciledStatus !== "succeeded") return { ignored: true, terminalStatus: true };
    if (existing && existing.attemptKey === attemptKey && existing.stripeRefundId === stripeRefundId && existing.status === "failed" && reconciledStatus === "pending") return { ignored: true, terminalStatus: true };
    const parts = [
      ...(r.parts ?? []).filter((p) => p.paymentIntentId !== paymentIntentId),
      {
        paymentIntentId,
        stripeRefundId,
        status: reconciledStatus,
        amountPence: allocation.amountPence,
        ...(attemptKey ? { attemptKey } : {}),
      },
    ];
    const aggregate =
      parts.length !== r.allocations!.length
        ? "prepared"
        : parts.every((p) => p.status === "succeeded")
          ? "succeeded"
          : parts.some((p) => p.status === "pending")
            ? "pending"
            : "failed";
    const revenueBefore = await rentalRevenueSnapshot(ctx, r._id);
    await ctx.db.patch(id, { parts, status: aggregate, updatedAt: Date.now() });
    await queueChangedRentalRevenue(ctx, r.bookingId, r._id, revenueBefore);
    if (aggregate !== "prepared" && aggregate !== previousRefundStatus && !r.refundAmbiguity) {
      const b = await ctx.db.get(r.bookingId);
      if (!b) return;
      const a = await accountForRental(ctx, b);
      const email = (b.accountId ? a?.email : a?.email ?? b.guestEmail)?.trim().toLowerCase() ?? "";
      if ((r.expectedAccountId && a?._id !== r.expectedAccountId) || (r.expectedRecipientEmail !== undefined && (!email || email !== r.expectedRecipientEmail))) {
        await queueOwnerNotification(ctx,{eventKey:`refund-owner-changed:${r._id}`,kind:"checkout_failure",bookingId:r.bookingId,title:"Refund contact needs review",body:"The rental account changed while a refund was settling. Check the payment and contact before notifying the renter."});
        return;
      }
      const equipmentChange = typeof r.requestId === "string" && r.requestId.startsWith("swap-");
      if (equipmentChange) {
        // The swap workflow owns renter-facing settlement updates: it must
        // commit the new basket and shared-stock receipt before saying the
        // change is complete. The generic refund notice could announce success
        // while the old equipment was still on the rental, then duplicate the
        // swap completion/reconciliation message. Only surface a pending state
        // here; success and failure are reported by rentalSwapState.
        if (aggregate === "pending" && a)
          await postRentalMessage(ctx, {
            accountId: a._id,
            bookingId: b._id,
            sender: "system",
            text: `Your £${(r.amountPence / 100).toFixed(2)} equipment-change refund is processing. Your rental still shows the original equipment until the refund settles and the change is applied.`,
          });
      } else {
        if (a)
          await postRentalMessage(ctx, {
            accountId: a._id,
            bookingId: b._id,
            sender: "system",
            text: `Rental refund £${(r.amountPence / 100).toFixed(2)}: ${aggregate}. ${r.reason}`,
          });
        const bound=!!r.expectedAccountId||r.expectedRecipientEmail!==undefined;
        if(aggregate==="succeeded"&&bound){
          await queueRentalEmail(ctx,b._id,"refund_invoice",{refundId:r._id});
        }else{
          await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
            bookingId: b._id,
            ...(r.expectedAccountId ? { expectedAccountId: r.expectedAccountId } : {}),
            ...(r.expectedRecipientEmail !== undefined ? { expectedRecipientEmail: r.expectedRecipientEmail } : {}),
            ...(bound ? { refundId: r._id } : {}),
            kind: "rental refund",
            detail: `£${(r.amountPence / 100).toFixed(2)} · ${aggregate}. ${r.reason}`,
          });
        }
      }
    }
    return { status: aggregate };
  },
});

/** On-demand bounded catalog for the operator equipment picker, never a subscription scan. */
export const equipmentCatalog = query({
  args:{token:v.string(),search:v.optional(v.string())},
  handler:async(ctx,{token,search})=>{
    await authorizeScheduleRead(ctx, token);
    const term=(search??"").trim().toLowerCase();
    if(term.length>120) throw Error("Search is too long.");
    const rows=await ctx.db.query("listings").withIndex("by_active",q=>q.eq("active",true)).take(501);
    if(rows.length>500) throw Error("The equipment catalog needs a paginated review.");
    return rows.filter(l=>!l.suppressed && !l.marketingOnly && l.components.length && l.title.toLowerCase().includes(term))
      .sort((a,b)=>a.title.localeCompare(b.title)).slice(0,24)
      .map(l=>({listingId:l._id,title:l.title,imageSources:listingImages(l),daily:l.pricing.daily}));
  },
});

export const abandonUnregisteredRefundAttempt = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string() },
  handler: async (ctx, { token, bookingId, requestId }) => {
    await authorizeRefundWrite(ctx, token, "rentalOperations.abandonUnregisteredRefundAttempt");
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error("Invalid refund request");
    if (!await ctx.db.get(bookingId)) throw Error("Rental not found");
    const attempts = await ctx.db.query("rental_refunds").withIndex("by_request", q => q.eq("requestId", requestId)).take(2);
    const fences = await ctx.db.query("rental_refund_abandoned_attempts").withIndex("by_request", q => q.eq("requestId", requestId)).take(2);
    if (attempts.length > 1 || attempts[0] && attempts[0].bookingId !== bookingId || attempts.length && fences.length) throw Error("Refund attempt records conflict. Review the payment history.");
    if (fences.length > 1 || fences[0] && fences[0].bookingId !== bookingId) throw Error("Refund attempt records conflict. Review the payment history.");
    if (attempts.length) return { state: "registered" as const };
    if (!fences.length) await ctx.db.insert("rental_refund_abandoned_attempts", { bookingId, requestId, createdAt: Date.now() });
    return { state: "abandoned" as const };
  },
});

export const refundAttemptStatus = query({
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string() },
  handler: async (ctx, { token, bookingId, requestId }) => {
    if (!await authorizeRefundRead(ctx, token)) return null;
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error("Invalid refund request");
    const matches = await ctx.db.query("rental_refunds").withIndex("by_request", q => q.eq("requestId", requestId)).take(2);
    const fences = await ctx.db.query("rental_refund_abandoned_attempts").withIndex("by_request", q => q.eq("requestId", requestId)).take(2);
    if (matches.length === 0 && fences.length === 1 && fences[0].bookingId === bookingId) return { state: "abandoned" as const };
    if (matches.length !== 1 || fences.length !== 0 || matches[0].bookingId !== bookingId) return { state: "unknown" as const };
    const refund = matches[0];
    if (!["prepared", "pending", "succeeded", "failed"].includes(refund.status)) return { state: "unknown" as const };
    return { state: "found" as const, status: refund.refundStatusConflict ? "review" as const : refund.status, amountPence: refund.amountPence };
  },
});

export const refundJob=internalQuery({args:{id:v.id("rental_refunds")},handler:async(ctx,{id})=>ctx.db.get(id)});
export const recordRefundReceipt=internalMutation({args:{id:v.id("rental_refunds"),receipt:depositReturnReceipt,verifiedProviderFailure:v.optional(v.boolean())},handler:async(ctx,{id,receipt,verifiedProviderFailure})=>{
  const r=await ctx.db.get(id);if(!r)throw Error("Refund missing");
  const allocation=r.allocations?.find(p=>p.paymentIntentId===receipt.paymentIntentId);
  if(!allocation||allocation.amountPence!==receipt.amountPence)throw Error("Refund receipt allocation mismatch");
  if(receipt.attemptKey){
    const retry=r.retryHistory?.find(row=>row.startedAt===receipt.attemptedAt&&row.failedParts.some(part=>part.paymentIntentId===receipt.paymentIntentId&&part.attemptKey===receipt.attemptKey));
    if(!retry)throw Error("Refund retry receipt is not linked to an authorized attempt");
  }else if(receipt.attemptedAt!==r.createdAt)throw Error("Original refund receipt identity cannot be replaced");
  const rows=r.refundReceipts??[],index=rows.findIndex(p=>p.paymentIntentId===receipt.paymentIntentId&&p.attemptKey===receipt.attemptKey),old=index>=0?rows[index]:undefined;
  if(old&&(old.attemptedAt!==receipt.attemptedAt||old.amountPence!==receipt.amountPence||(old.stripeRefundId&&old.stripeRefundId!==receipt.stripeRefundId)||(old.approvalRequestId&&old.approvalRequestId!==receipt.approvalRequestId)))throw Error("Refund attempt identity cannot be replaced");
  if(verifiedProviderFailure&&receipt.status==="failed"&&old?.status==="succeeded"){
    if(!old.stripeRefundId||old.stripeRefundId!==receipt.stripeRefundId)throw Error("Refund failure evidence does not match the saved receipt.");
    await flagRefundStatusConflict(ctx,r);return {needsReview:true};
  }
  if(old&&(old.status==="succeeded"&&receipt.status!=="succeeded"||old.status==="failed"&&receipt.status==="pending"))return {ignored:true,terminalStatus:true};
  const updated=old?{...old,...receipt,...(old.stripeRefundId&&!receipt.stripeRefundId?{stripeRefundId:old.stripeRefundId}:{}),...(old.approvalRequestId&&!receipt.approvalRequestId?{approvalRequestId:old.approvalRequestId}:{}),...(old.approvalUrl&&!receipt.approvalUrl?{approvalUrl:old.approvalUrl}:{})}:receipt;
  const revenueBefore=await rentalRevenueSnapshot(ctx,r._id);
  await ctx.db.patch(id,{refundReceipts:old?rows.map((row,i)=>i===index?updated:row):[...rows,updated]});
  await queueChangedRentalRevenue(ctx,r.bookingId,r._id,revenueBefore);
  if (updated.status === "succeeded" && updated.stripeRefundId) {
    const retry = supersedingSwapRefundRetry(r, updated.paymentIntentId, updated.stripeRefundId, updated.attemptKey, updated.attemptedAt);
    if (retry) await flagAmbiguousSwapRefund(ctx, r, {
      paymentIntentId: updated.paymentIntentId,
      successfulRefundId: updated.stripeRefundId,
      ...(updated.attemptKey ? { successfulAttemptKey: updated.attemptKey } : {}),
      retryAttemptKey: retry.attemptKey,
    });
  }
}});

export const resolveSwapRefundAmbiguity=internalMutation({args:{id:v.id("rental_refunds"),paymentIntentId:v.string(),attempts:v.array(v.object({stripeRefundId:v.string(),status:v.string(),attemptKey:v.optional(v.string())})),reason:v.string()},handler:async(ctx,args)=>{
  const refund=await ctx.db.get(args.id),reason=args.reason.trim();
  if(!refund||!refund.requestId?.startsWith("swap-")||refund.refundAmbiguity?.paymentIntentId!==args.paymentIntentId||reason.length<5||reason.length>400)throw Error("The equipment refund ambiguity is not ready to resolve.");
  const receipts=refund.refundReceipts??[],known=receipts.filter((row:any)=>row.paymentIntentId===args.paymentIntentId);
  if(!known.length||known.length!==args.attempts.length||new Set(args.attempts.map(row=>row.stripeRefundId)).size!==args.attempts.length)throw Error("The Stripe receipt list changed. Sync the attempts again.");
  const checked=known.map((receipt:any)=>{
    const result=args.attempts.find(row=>row.stripeRefundId===receipt.stripeRefundId&&row.attemptKey===receipt.attemptKey);
    if(!result||!( ["succeeded","failed"].includes(result.status))||!receipt.stripeRefundId)throw Error("Every Stripe refund attempt must have a terminal, matching receipt before resolution.");
    return {...receipt,status:result.status};
  });
  const successes=checked.filter((row:any)=>row.status==="succeeded");
  if(successes.length!==1||successes[0].stripeRefundId!==refund.refundAmbiguity.successfulRefundId||successes[0].attemptKey!==refund.refundAmbiguity.successfulAttemptKey)throw Error("The receipts do not confirm exactly one successful refund. Keep the equipment change locked and review Stripe.");
  const winner=successes[0],allocation=refund.allocations?.find((row:any)=>row.paymentIntentId===args.paymentIntentId);
  if(!allocation||allocation.amountPence!==winner.amountPence)throw Error("The successful Stripe refund does not match its original payment allocation.");
  const updatedReceipts=receipts.map((row:any)=>row.paymentIntentId===args.paymentIntentId?checked.find((attempt:any)=>attempt.stripeRefundId===row.stripeRefundId&&attempt.attemptKey===row.attemptKey)??row:row);
  const parts=[...(refund.parts??[]).filter((row:any)=>row.paymentIntentId!==args.paymentIntentId),{paymentIntentId:args.paymentIntentId,stripeRefundId:winner.stripeRefundId,status:"succeeded",amountPence:allocation.amountPence,...(winner.attemptKey?{attemptKey:winner.attemptKey}:{})}];
  const aggregate=parts.length!==(refund.allocations??[]).length?"prepared":parts.every((part:any)=>part.status==="succeeded")?"succeeded":parts.some((part:any)=>part.status==="pending")?"pending":"failed";
  const resolvedAt=Date.now();
  const revenueBefore=await rentalRevenueSnapshot(ctx,refund._id);
  await ctx.db.patch(refund._id,{refundReceipts:updatedReceipts,parts,status:aggregate,refundAmbiguity:undefined,refundAmbiguityResolution:{resolvedAt,reason,successfulRefundId:winner.stripeRefundId,...(winner.attemptKey?{successfulAttemptKey:winner.attemptKey}:{})},updatedAt:resolvedAt});
  await queueChangedRentalRevenue(ctx,refund.bookingId,refund._id,revenueBefore);
  return {status:aggregate,successfulRefundId:winner.stripeRefundId};
}});

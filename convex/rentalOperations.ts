import {depositReturnReceipt} from "./lib/depositReturnReceipt";
import { boundedResponseText } from "./lib/boundedResponseText";
import { verificationDocumentProjection } from "./lib/verificationDocumentProjection";
import { laterPickupProjection } from "./lib/laterPickupProjection";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { rentalItemCreditForLinePence, verifiedRentalItemCardAllocation } from "./lib/rentalItemCredits";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { pickupStockNeedsReview } from "./lib/sharedStockQuarantine";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import { assertFutureReschedulePickups } from "./lib/rescheduleValidation";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { rentalControlsSnapshot, assertUnambiguousLineSelection } from "./lib/rentalControlsSnapshot";
import { stockWindow } from "./lib/stockWindows";
import { schedulePickupHold } from "./pickupSecurity";
import { bookingStockLines, londonRentalInstant, RENTAL_TIME_SLOTS, rentalWindow } from "../shared/rentalWindow";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { handoverScheduleFingerprint, pickupScheduleFingerprint, queueRentalEmail, refreshQueuedVerificationEmail, rentalItemDateFingerprint } from "./lib/rentalEmailQueue";
import { assertRentalAllocation, assertScheduleInventoryResolved } from "./lib/rentalAllocation";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";
import { stockAllocationFingerprint } from "../shared/stockAllocationFingerprint";
import { hasStockCheckoutPaymentEvidence } from "./lib/bookingStockClaim";
import { expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./lib/cleanCompletedRental";
import { paidPendingStockFingerprint, paidPendingStockItems } from "./lib/paidPendingStockItems";
import { accountForRental, currentUncertainRentalAccessClaim, rentalOwnedByAccount } from "./lib/rentalAccount";
import { assertAdminGafferRentalScope } from "./adminGafferScope";
import { recordRentalScheduleAudit, scheduleAdminActor, type ScheduleAuditActor } from "./lib/rentalScheduleAudit";
import { queueOwnerNotification } from "./lib/adminPush";
import { listingImages, listingRentalImages } from "./lib/catalogImages";
import { activeReturnTimeRequestReady, renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import {
  requiresDroneLicence,
  droneLicenceStatusForRental,
} from "./lib/droneVerification";
import { assertVerificationArchive } from "./verificationArchive";
import { verificationCoversPickups, verificationPickupIssue, verificationWindowClosed } from "../shared/verificationProgress";
import { PROPOSED_DATE_REVERIFICATION_READY, proposedVerificationRenewalAllowed, verificationProposalSnapshot } from "../shared/verificationPickupValidity";
import { bookingVerificationProvenance, paidPendingVerificationDateRequestAllowed } from "../shared/renterRentalActionGate";
import { rentalPaymentSources } from "./lib/rentalPaymentSources";
import { confirmedRentalRefundPence } from "./lib/rentalPaymentPlan";
import { positiveStockOccupancyDelta, type StockOccupancyWindow } from "../shared/stockOccupancyDelta";
import { swapAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { buildDateStockTransferBookingProjection, loadBookingProjection } from "./rmv2_sync";
import {
  action,
  mutation,
  query,
  internalMutation,
  internalQuery,
  internalAction,
} from "./_generated/server";
import { mutation as fencedMutation, internalMutation as fencedInternalMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { enqueueRentalReminderPlan } from "./lib/rentalReminderPlanQueue";
import { assertFreshSharedStock, hasFreshSharedStock } from "./lib/shared_stock_sync";
import { rentalRevenueSnapshot, queueChangedRentalRevenue, flushRevenueEvidenceSync } from "./lib/rentalRevenueSync";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { validReturnedRefundBalance } from "./lib/failedRefundBalance";
import { assertRenterExposure } from "./lib/rentalExposure";
import { assertRentalInventory, RentalCapacityConflictError } from "./lib/rentalInventory";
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
  startRequest,
} from "./lib/rentalRequestExecution";
import { RENTAL_REQUEST_HISTORY_LIMIT, summarizeRentalRequests } from "./lib/rentalRequestStatus";
import { issuedRentalReturnStatement } from "./lib/returnStatementDelivery";

type HandoverLine = Pick<Doc<"bookings">["lineItems"][number], "listingId" | "title" | "qty" | "start" | "end" | "pickupTime" | "returnTime">;

async function appliedHandoverMeta(
  ctx: MutationCtx,
  before: HandoverLine[],
  after: HandoverLine[],
  indexes: number[],
  leg: "pickup" | "return",
) {
  const key = leg === "pickup" ? "pickupTime" : "returnTime";
  const changes = indexes.flatMap(index => {
    const fromTime = before[index][key];
    const line = after[index];
    const toTime = line[key];
    if (!toTime || fromTime === toTime) return [];
    return [{
      listingId: line.listingId,
      title: displayListingTitle(line.title).slice(0, 160),
      qty: line.qty,
      date: new Date(leg === "pickup" ? line.start : line.end).toISOString().slice(0, 10),
      ...(fromTime && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(fromTime) ? { fromTime } : {}),
      toTime,
    }];
  });
  const visibleChanges = changes.slice(0, 12);
  const photosByListing = new Map(await Promise.all(
    [...new Set(visibleChanges.map(change => change.listingId))].map(async id =>
      [id, listingRentalImages(await ctx.db.get(id)).slice(0, 3)] as const),
  ));
  return {
    kind: "rental_handover_applied", leg, changes: visibleChanges.map(({ listingId, ...change }) => {
      const imageSources = photosByListing.get(listingId);
      return imageSources?.length ? { ...change, imageSources } : change;
    }),
    schedule: handoverScheduleFingerprint({ lineItems: after }, leg),
    changeCount: changes.length, unchangedListingCount: before.length - changes.length,
  };
}

function refundStatusMeta(refundId: string, amountPence: number, status: "pending" | "succeeded" | "failed", settledAmountPence = 0) {
  return {
    kind: "rental_refund_status",
    refundId,
    amountPence,
    status: status === "succeeded" ? "provider_confirmed" : status === "pending" ? "processing" : settledAmountPence > 0 ? "needs_review" : "failed",
    ...(settledAmountPence > 0 && settledAmountPence < amountPence ? { settledAmountPence } : {}),
  };
}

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

export const authorizeRefundRecovery = internalMutation({
  args: { token: v.string(), operation: v.optional(v.union(v.literal("checkout.resumeDepositRefund"), v.literal("checkout.retryDepositRefund"))) },
  handler: async (ctx, { token, operation }) => {
    await authorizeRefundWrite(ctx, token, operation ?? "checkout.resumeRentalRefund");
  },
});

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

export const refundEmailStatusCurrent = internalQuery({
  args: {
    bookingId: v.id("bookings"), refundId: v.id("rental_refunds"),
    expectedStatus: v.union(v.literal("pending"), v.literal("succeeded"), v.literal("failed")),
  },
  handler: async (ctx, { bookingId, refundId, expectedStatus }) => {
    const refund = await ctx.db.get(refundId);
    return !!refund && refund.bookingId === bookingId && refund.status === expectedStatus &&
      !refund.refundAmbiguity && !refund.refundStatusConflict;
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
    const creditIssues = await ctx.db.query("credit_issues").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
    const dateTransfer = await ctx.db.query("rental_date_stock_transfers")
      .withIndex("by_booking_created", q => q.eq("bookingId", bookingId)).order("desc").take(1);
    const appliedSwap = await ctx.db.query("rental_item_swaps").withIndex("by_booking_status", q => q.eq("bookingId", bookingId).eq("status", "applied")).first();
    const creditAdditions = await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
    const hasAppliedAddition = creditAdditions.length > 100 || creditAdditions.some(addition => addition.status === "applied" && !addition.draftReplacement);
    const itemCreditEligible = b.lineItems.map((_line, index) => !!verifiedRentalItemCardAllocation(b, index, hasAppliedAddition || !!appliedSwap));
    let hasRefundablePayment = !!b.stripePaymentIntentId;
    if(!hasRefundablePayment){try{hasRefundablePayment=(await rentalPaymentSources(ctx,b)).length>0;}catch{}}
    const needsAdditionSources = b.lineItems.some((_line, index) => !b.checkoutLineFunding?.[index]);
    const additions = needsAdditionSources ? await ctx.db.query("rental_additions").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101) : [];
    const addedItemCardPence = await Promise.all(b.lineItems.map(async (_line, index) => b.checkoutLineFunding?.[index] ? null : (await addedItemRefundSource(ctx, b, index, additions))?.cardPence ?? null));
    const expectedCheckoutPence = expectedCheckoutPaymentPence(b);
    const checkoutPaymentRecorded = Number.isSafeInteger(expectedCheckoutPence) &&
      expectedCheckoutPence >= 0 && hasCheckoutPaymentProof(b, expectedCheckoutPence);
    const documentAccount = await accountForRental(ctx, b);
    const verificationProjection = await verificationDocumentProjection(ctx, b);
    return {
      ...b,
      returnStatement: issuedRentalReturnStatement(b),
      returnStatementStored: !!b.returnStatement,
      checkoutPaymentRecorded,
      paidDateRecoveryAvailable: process.env.DBCINEMA_PAID_DATE_RECOVERY_ENABLED === "true" &&
        b.status === "pending_verification" && ["pending", "attention"].includes(b.rmv2SyncStatus ?? "") &&
        Number.isSafeInteger(b.rmv2DeliveredRevision) && Number.isSafeInteger(b.rmv2Revision) &&
        b.rmv2DeliveredRevision! < b.rmv2Revision! && !b.activeDateStockTransferId,
      diditProviderPendingRevision: verificationProjection.pendingRevision,
      verificationReuseNeedsReview: !!(b.idVerificationSource === "reused_didit" || b.verificationReusedFrom) && !verificationProjection.reuseSourceVerified,
      laterPickupStatus: await laterPickupProjection(ctx, b),
      verificationWindowClosed: verificationWindowClosed(b),
      documentAccountId: documentAccount?._id ?? null,
      documentAccountEmail: documentAccount?.email ?? null,
      rentalAccessEmailUncertain: !!await currentUncertainRentalAccessClaim(ctx, b),
      requiresDroneLicence: await requiresDroneLicence(ctx, b),
      droneLicenceStatus: await droneLicenceStatusForRental(ctx, b),
      verificationArchiveReady,
      handoverHistoryComplete,
      handedOverByLine,
      pickupStockNeedsReview: ["confirmed", "active"].includes(b.status) && await pickupStockNeedsReview(ctx, b),
      lineItems: await Promise.all(
        bookingStockLines(b).map(async (line) => {
          const listing = await ctx.db.get(line.listingId);
          const imageSources = listingRentalImages(listing);
          return { ...line, heroImage: imageSources[0] ?? null, imageSources };
        }),
      ),
      rentalRefunds: refunds,
      rentalItemCredits: creditIssues.filter(issue => !!issue.lineAllocation),
      rentalAccountCreditPence: creditIssues.reduce((sum,issue)=>sum+issue.amountPence,0),
      rentalItemCreditHistoryComplete: creditIssues.length <= 100,
      rentalItemCreditHistoryReady: creditIssues.length <= 100 && creditIssues.every(issue => !!issue.lineAllocation),
      itemCreditEligible,
      hasRefundablePayment,
      itemRefundSourceUncertain: !!appliedSwap || !!b.exchangeRetiredLineSnapshots?.length,
      addedItemCardPence,
      controlsSnapshot: rentalControlsSnapshot(b, refunds),
      cancellationKind: bookingCancelKindOrNull(b, Date.now()),
      cancellationTermsVersion: b.agreementDocs?.find((doc: { kind: string; version: string }) => doc.kind === "cancellation")?.version ?? "2026-10-v10",
      dateStockTransfer: dateTransfer[0] ? publicDateStockTransfer(dateTransfer[0]) : null,
    };
  },
});
class RescheduleCheckError extends Error {
  constructor(readonly outcome: "verification_expired" | "verification_unknown" | "stock_stale", message: string) {
    super(message);
  }
}

function activeReturnReservationChanges(
  reservations: Doc<"reservations">[],
  oldLines: Doc<"bookings">["lineItems"],
  lines: Doc<"bookings">["lineItems"],
  allocationMode: "legacy" | "precise" | "day",
) {
  const windowFor = (line: Doc<"bookings">["lineItems"][number]) =>
    allocationMode === "legacy" ? { start: line.start, end: line.end } : stockWindow(line, allocationMode === "precise");
  const windows = oldLines.map((line, index) => ({ line, before: windowFor(line), after: windowFor(lines[index]) }));
  return reservations.filter(row => row.status === "confirmed" || row.status === "active").map(reservation => {
    const normalizedEnd = reservation.end + (reservation.endExclusive && reservation.turnaroundBufferMinutes !== 60 ? 3600000 : 0);
    const matches = windows.filter(({ line, before }) => String(line.listingId) === String(reservation.listingId)
      && (reservation.lineInstanceId === undefined || line.lineInstanceId === reservation.lineInstanceId)
      && before.start === reservation.start && before.end === normalizedEnd);
    const after = matches[0]?.after;
    if (!after || matches.some(match => match.after.start !== after.start || match.after.end !== after.end)) {
      throw Error("The affected items share an ambiguous physical allocation. Reconcile it before changing the return time.");
    }
    return {
      id: reservation._id, start: after.start, end: after.end,
      ...(reservation.endExclusive ? { turnaroundBufferMinutes: 60 } : {}),
    };
  });
}

async function activeReturnCustodySnapshot(ctx: QueryCtx, booking: Doc<"bookings">, lineIndexes: number[]) {
  const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(501);
  if (!booking.pickedUpAt || !receipts.length || receipts.length > 500) throw Error("Record the item handover before changing its return time.");
  const totals = handoverReceiptTotals(booking.lineItems, receipts, booking);
  for (const index of lineIndexes) {
    const line = booking.lineItems[index];
    if (!line?.lineInstanceId || totals[line.lineInstanceId] !== line.qty)
      throw Error("All units of each selected item must be in the renter’s custody before changing its return time.");
  }
  return JSON.stringify([booking.pickedUpAt, receipts.map(receipt => receipt._id)]);
}

async function activeReturnTransferAllocation(ctx: MutationCtx, booking: Doc<"bookings">, rows: Doc<"reservations">[], lines: Doc<"bookings">["lineItems"]) {
  const activeRows = rows.filter(row => row.status === "confirmed" || row.status === "active");
  const updates = activeReturnReservationChanges(activeRows, bookingStockLines(booking), lines, "precise");
  const updatesById = new Map(updates.map(({ id, ...window }) => [id, window]));
  const physical = await Promise.all(activeRows.map(async row => {
    const unit = await ctx.db.get(row.inventoryUnitId);
    if (!unit?.rmv2ItemId?.trim() || !row.lineInstanceId || !row.endExclusive ||
        row.turnaroundBufferMinutes !== 60)
      throw Error("The current return stock windows need reconciliation before changing the time.");
    return { row, managerItemId: unit.rmv2ItemId.trim() };
  }));
  const targetRows = activeRows.map(row => ({ ...row, ...updatesById.get(row._id) }));
  const windows = (destination: boolean, local: boolean) => normalizeTransferWindows(physical.map(({ row, managerItemId }) => ({
    itemId: local ? String(row.inventoryUnitId) : managerItemId,
    start: row.start, end: (destination ? updatesById.get(row._id)?.end : undefined) ?? row.end, quantity: row.qty,
  })));
  const existingEnd = new Map(activeRows.map(row => [row._id, row.end]));
  return { targetRows, updates: updates.filter(({ id, end }) => existingEnd.get(id) !== end),
    oldAllocation: { local: windows(false, true), manager: windows(false, false) },
    targetAllocation: { local: windows(true, true), manager: windows(true, false) } };
}

// An admin may move a paid, unverified booking while retaining its stock hold.
 // Never replace an active provider operation or treat the renter as verified.
function adminUnverifiedPaidDateSource(b: any) {
  return !!b && b.status === "pending_verification" && b.verificationProvider === "didit" &&
    ["required", "requires_input"].includes(b.idVerifyStatus) &&
    !b.diditSessionId && !b.diditCreationUnknown && !b.diditCreationAttemptId &&
    !b.diditSessionClaim && !b.diditRecoveredUnusedSessionId && !b.diditReviewClaim &&
    b.diditProviderPendingRevision == null && !b.verificationRetryPending &&
    !b.cancellationDecision && !b.returnDecision && !b.noHandoverClosureFence &&
    !!b.stripeCheckoutSessionId && !!b.stripePaymentIntentId &&
    hasStockCheckoutPaymentEvidence(b, b.stripePaymentIntentId);
}

async function qualifyReschedule(
  ctx: QueryCtx,
  b: Doc<"bookings"> | null,
  args: {
    start: number;
    end?: number;
    keepAgreedPrice?: boolean;
    reason: string;
    expectedSnapshot?: string;
    allowAdminUnverified?: boolean;
    allowPaidPendingDateRequest?: boolean;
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
  const adminUnverified = args.allowAdminUnverified === true && adminUnverifiedPaidDateSource(b);
  const paidPendingDateRequest = args.allowPaidPendingDateRequest === true && paidPendingVerificationDateRequestAllowed(b);
  const paidPendingCorrection = paidDiditDateCorrection || adminUnverified || paidPendingDateRequest;
  if (!b || b.status !== "confirmed" && !activeReturn && !paidPendingCorrection)
    throw Error("Only an upcoming rental or an active rental return can change this time");
  if (b.checkoutSubstitutionStockPending)
    throw Error("Wait for Rental Manager to confirm the replacement stock before changing rental dates or times.");
  const changesPickup = !!pickupChange || handoverChange?.kind === "pickup" ||
    (!handoverChange && start !== Math.min(...b.lineItems.map(line => line.start)));
  if (changesPickup && !adminUnverified && !await rentalVerificationSourceAllowed(ctx, b))
    throw new RescheduleCheckError("verification_unknown", "Verification needs checking before changing pickup dates or times.");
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
  assertScheduleInventoryResolved(paidPendingCorrection ? reservations.filter((reservation) => reservation.status !== "hold") : reservations);
  if(activeReturn&&reservations.some(r=>r.status==="returned"||r.extensionRequestId&&["confirmed","active"].includes(r.status)))
    throw Error("This rental has returned or extended items. Reconcile the physical allocation before changing its return time.");
  let allocationMode: "legacy" | "precise" | "day";
  if (paidPendingCorrection) {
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
  const oldLines = bookingStockLines(b);
  const lines = oldLines.map((li,index) => ({
    ...li,
    start: li.start + shift,
    end: li.end + shift + endShift,
    ...(pickupChange?.lineIndex===index ? {pickupTime:pickupChange.time} : {}),
    ...(handoverChange?.lineIndexes.includes(index) ? handoverChange.kind === "pickup" ? {pickupTime:handoverChange.time} : {returnTime:handoverChange.time} : {}),
  }));
  const pickupChanged = shift !== 0 || !!pickupChange || handoverChange?.kind === "pickup";
  if (!adminUnverified && pickupChanged && bookingVerificationProvenance(b) === "didit" && !verificationCoversPickups({ ...b, lineItems: lines })) {
    const outcome = verificationPickupIssue({ ...b, lineItems: lines }) === "expires" ? "verification_expired" : "verification_unknown";
    throw new RescheduleCheckError(outcome, "The new pickup is after verification expires, or its time is missing. Complete a new verification before rescheduling.");
  }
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
    if (lineIndexes.every(index => (kind === "pickup" ? oldLines[index].pickupTime : oldLines[index].returnTime) === time)) {
      throw Error("Choose a different time for at least one selected item.");
    }
    assertUnambiguousLineSelection(b.lineItems, lineIndexes);
    for(const index of lineIndexes){const line=lines[index];rentalWindow(line);if(londonRentalInstant(kind==="pickup"?line.start:line.end,time)<=Date.now())throw Error("Choose a future handover time.");}
  }
  if (activeReturn && process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED === "true")
    await activeReturnCustodySnapshot(ctx, b, handoverChange.lineIndexes);
  await assertRenterExposure(ctx, b, lines);
  if (!await hasFreshSharedStock(ctx))
    throw new RescheduleCheckError("stock_stale", "Rental Manager stock needs a fresh check before changing equipment.");
  await assertRentalInventory(ctx, lines, bookingId);
  const activeUpdates = activeReturn ? activeReturnReservationChanges(reservations, oldLines, lines, allocationMode) : [];
  if (activeReturn) {
    const updatesById = new Map(activeUpdates.map(({ id, ...window }) => [id, window]));
    const projectedReservations = reservations.map(reservation => ({ ...reservation, ...updatesById.get(reservation._id) }));
    await assertRentalAllocation(ctx, {
      ...b,
      lineItems: lines.map(line => ({ ...line, pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null })),
    }, projectedReservations);
  }
  return {
    lines,
    reservations,
    allocationMode,
    activeUpdates,
    paidDiditDateCorrection: paidPendingCorrection,
    endShift,
    controlsSnapshot: rentalControlsSnapshot(b, refunds),
  };
}

type DateTransferPhase = "prepare" | "commit" | "abort";
type DateTransferWorkPhase = DateTransferPhase | "apply";
const DATE_TRANSFER_RETRY_LIMIT = 12;

function waitingDateTransferStatus(phase: DateTransferWorkPhase) {
  if (phase === "prepare") return "pending_prepare";
  if (phase === "apply") return "prepared";
  if (phase === "commit") return "commit_pending";
  return "aborting";
}

async function notifyDateTransferRetryLimit(ctx: MutationCtx, operation: Doc<"rental_date_stock_transfers">) {
  await queueOwnerNotification(ctx, {
    eventKey: `rental-date-stock-transfer:${operation.operationId}:retry-limit`,
    kind: "checkout_failure",
    bookingId: operation.bookingId,
    title: "Rental date change is waiting for stock",
    body: "Rental Manager did not respond. Open the saved date change to retry. The website has kept the original dates and stock.",
  });
}
type DateTransferState = "pending_prepare" | "preparing" | "prepared" | "applying" | "commit_pending" | "committing" | "aborting" | "review" | "committed" | "aborted";
type DateTransferWindow = { itemId: string; start: number; end: number; quantity: number };
type DateTransferError = "manager_conflict" | "manager_unavailable" | "manager_not_prepared" | "manager_terminal" | "receipt_mismatch" | "source_changed" | "stock_hold_missing" | "verification_expired" | "stale_snapshot" | "transport_error";

async function requireDateTransferReview(
  ctx: MutationCtx,
  operation: Doc<"rental_date_stock_transfers">,
  safeError: DateTransferError,
  receipt?: Doc<"rental_date_stock_transfers">["receipt"],
) {
  await ctx.db.patch(operation._id, {
    status: "review", safeError, ...(receipt ? { receipt } : {}),
    leaseToken: undefined, leaseUntil: undefined, updatedAt: Date.now(),
  });
  const body = receipt?.state === "committed"
    ? "Rental Manager confirmed the new dates, but the website could not save them. Open the saved date change to reconcile both schedules."
    : receipt?.state === "aborted"
      ? "Rental Manager kept the original dates, but the website could not release the provisional stock. Open the saved date change to reconcile the allocation."
      : "Rental Manager did not confirm the exact date change. Open the saved date change to review the receipt.";
  await queueOwnerNotification(ctx, {
    eventKey: `rental-date-stock-transfer:${operation.operationId}:review`,
    kind: "checkout_failure",
    bookingId: operation.bookingId,
    title: "Rental date change needs review",
    body,
  });
}

export function dateStockTransferRolloutConfigured(): boolean {
  return process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED === "true";
}

function dateTransferManagerConfig() {
  const configured = process.env.RMV2_WEBHOOK_URL;
  const secret = process.env.RMV2_WEBHOOK_SECRET;
  if (!configured || !secret) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || !/^[a-z0-9-]+\.convex\.site$/.test(url.hostname) ||
        url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/dbcinema/booking-sync") return null;
    return { url: url.href, secret };
  } catch { return null; }
}

export function dateStockTransferAuthorityReady(): boolean {
  return process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED === "true" &&
    process.env.RMV2_OUTBOUND_ENABLED !== "false" && swapAuthorityAvailable() && !!dateTransferManagerConfig();
}

function normalizeTransferWindows(rows: readonly StockOccupancyWindow[]): DateTransferWindow[] {
  const grouped = new Map<string, number>();
  for (const row of rows) {
    if (!row.itemId.trim() || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end <= row.start ||
        !Number.isSafeInteger(row.quantity) || row.quantity <= 0) throw Error("A physical stock window needs review.");
    const key = JSON.stringify([row.itemId, row.start, row.end]);
    const quantity = (grouped.get(key) ?? 0) + row.quantity;
    if (!Number.isSafeInteger(quantity)) throw Error("A physical stock quantity needs review.");
    grouped.set(key, quantity);
  }
  return [...grouped.entries()].map(([key, quantity]) => {
    const [itemId, start, end] = JSON.parse(key);
    return { itemId, start, end, quantity };
  }).sort((a, b) => a.itemId.localeCompare(b.itemId) || a.start - b.start || a.end - b.end || a.quantity - b.quantity);
}

function dateTransferFingerprint(rows: readonly DateTransferWindow[]) {
  return JSON.stringify(rows.map(row => [row.itemId, row.start, row.end, row.quantity]));
}

function dateTransferReservationSnapshot(rows: readonly any[]) {
  return JSON.stringify(rows.map(row => ({
    id: String(row._id), inventoryUnitId: String(row.inventoryUnitId), listingId: row.listingId ? String(row.listingId) : null,
    lineInstanceId: row.lineInstanceId ?? null, start: row.start, end: row.end, endExclusive: row.endExclusive ?? false,
    stockWindowVersion: row.stockWindowVersion ?? null, turnaroundBufferMinutes: row.turnaroundBufferMinutes ?? null,
    qty: row.qty, source: row.source, status: row.status, externalRef: row.externalRef ?? null,
    extensionRequestId: row.extensionRequestId ? String(row.extensionRequestId) : null, holdExpiresAt: row.holdExpiresAt ?? null,
  })).sort((a, b) => a.id.localeCompare(b.id)));
}

async function dateTransferDeltaFailure(ctx: any, operation: any) {
  const rows = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", operation.bookingId)).collect();
  const held = rows.filter((row: any) => row.externalRef === `date-transfer:${operation.operationId}`);
  if (held.length !== operation.deltaWindows.length) return "stock_hold_missing";
  const actual = held.map((row: any) => {
    if (row.source !== "site" || row.status !== "hold" || row.holdExpiresAt !== undefined || row.endExclusive !== true || row.stockWindowVersion !== 2 || row.turnaroundBufferMinutes !== 60)
      return null;
    return { itemId: String(row.inventoryUnitId), start: row.start, end: row.end, quantity: row.qty };
  });
  if (actual.some((row: any) => row === null)) return "stock_hold_missing";
  const serialize = (values: DateTransferWindow[]) => dateTransferFingerprint(values.sort((a, b) => a.itemId.localeCompare(b.itemId) || a.start - b.start || a.end - b.end || a.quantity - b.quantity));
  return serialize(actual) === serialize([...operation.deltaWindows]) ? null : "stock_hold_missing";
}

function dateTransferVerificationValid(booking: any, targetLines: any[]) {
  return bookingVerificationProvenance(booking) !== "didit" || verificationCoversPickups({ ...booking, lineItems: targetLines });
}

function paidDiditDateTransferSource(booking: Doc<"bookings">, changeRequestId?: unknown) {
  return adminUnverifiedPaidDateSource(booking) ||
    booking.status === "pending_verification" && booking.verificationConfirmationIssue === "rental_window_expired" &&
    bookingVerificationProvenance(booking) === "didit" && !!booking.stripeCheckoutSessionId &&
    hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId) ||
    // Admin apply of an approved renter date-change request on a paid booking
    // that is still pending verification. Direct admin moves stay on the
    // narrower sources above. Stock, payment and rollout checks still run.
    !!changeRequestId && paidPendingVerificationDateRequestAllowed(booking) &&
    !!booking.stripeCheckoutSessionId && !!booking.stripePaymentIntentId &&
    hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId);
}

function dateTransferPaidEvidence(booking: Doc<"bookings">) {
  return JSON.stringify([booking.stripeCheckoutSessionId, booking.stripePaymentIntentId, booking.checkoutPaidAt,
    booking.checkoutPaymentAmountPence, booking.checkoutPaymentCurrency, booking.checkoutPaymentStatus,
    booking.idVerificationSource, booking.idVerifiedAt, booking.diditSessionId, booking.diditDecisionAt,
    booking.verificationEvidenceRevision]);
}

function dateTransferSourceAllocation(booking: Doc<"bookings">, rows: Doc<"reservations">[], paidPending: boolean) {
  if (!paidPending) {
    assertScheduleInventoryResolved(rows);
    return rows;
  }
  const holds = rows.filter(row => row.status === "hold");
  if (!holds.length || rows.some(row => row.source !== "site" || !["hold", "cancelled"].includes(row.status)) ||
      holds.some(row => row.holdExpiresAt !== undefined || row.externalRef !== undefined || row.extensionRequestId !== undefined) ||
      stockAllocationFingerprint(booking, holds) !== booking.stockHoldFingerprint)
    throw Error("The paid rental's original stock hold needs review before changing dates.");
  return holds.map(row => ({ ...row, status: "confirmed" as const }));
}

async function dateTransferCheckoutClaim(ctx: MutationCtx, booking: Doc<"bookings">) {
  const claim = await ctx.db.query("booking_stock_claims").withIndex("by_booking", q => q.eq("bookingId", booking._id)).unique();
  if (claim && (claim.state !== "executed" || claim.managerRequestId !== `booking_${booking._id}` ||
      claim.sessionId !== booking.stripeCheckoutSessionId || claim.paymentIntentId !== booking.stripePaymentIntentId ||
      claim.fingerprint !== paidPendingStockFingerprint(claim.items) || (claim.leaseUntil ?? 0) > Date.now()))
    throw Error("The existing booking stock receipt needs review before moving the paid rental.");
  return claim;
}

async function buildDateTransferAllocation(ctx: any, booking: any, lines: any[], allocationMode: "legacy" | "precise" | "day") {
  const managerRows: DateTransferWindow[] = [], localRows: StockOccupancyWindow[] = [], targetReservationRows: any[] = [];
  const status = booking.status === "pending_verification" ? "hold" as const : "confirmed" as const;
  for (const line of lines) {
    const listing = await ctx.db.get(line.listingId);
    if (!listing) throw Error("A rental item is no longer in the catalogue. Review it before changing dates.");
    const components = await storedBookingComponents(ctx, line, booking._id) ?? listing.components;
    if (!Array.isArray(components) || !components.length) throw Error("The physical item allocation needs review before changing dates.");
    const occupancy = stockWindow(line, allocationMode === "precise");
    const managerOccupancy = stockWindow(line, allocationMode === "precise" || allocationMode === "legacy");
    for (const component of components) {
      const unit = await ctx.db.get(component.inventoryUnitId);
      const quantity = component.qty * line.qty;
      if (!unit || !Number.isSafeInteger(quantity) || quantity <= 0 || !unit.rmv2ItemId?.trim())
        throw Error("A physical item is not linked to Rental Manager. Review the stock mapping before changing dates.");
      localRows.push({ itemId: String(unit._id), start: occupancy.start, end: occupancy.end, quantity });
      managerRows.push({ itemId: unit.rmv2ItemId.trim(), start: managerOccupancy.start, end: managerOccupancy.end, quantity });
      const storedWindow = allocationMode === "legacy"
        ? { start: line.start, end: line.end }
        : { ...occupancy, ...(allocationMode === "precise" ? { endExclusive: true, stockWindowVersion: 2 } : {}) };
      targetReservationRows.push({
        inventoryUnitId: component.inventoryUnitId, listingId: line.listingId,
        ...(line.lineInstanceId ? { lineInstanceId: line.lineInstanceId } : {}), ...storedWindow,
        qty: quantity, status,
      });
    }
  }
  return {
    manager: normalizeTransferWindows(managerRows),
    local: normalizeTransferWindows(localRows),
    targetReservationRows,
  };
}

function publicDateStockTransfer(row: any) {
  return {
    operationId: row.operationId,
    status: row.status === "committed" ? "applied" : row.status === "aborted" ? "aborted" : row.status === "review" ? "needs_review" : "pending",
    phase: row.phase,
    targetStart: row.targetStart,
    targetEnd: row.targetEnd,
    ...(row.handover ? { handover: { kind: row.handover.kind, time: row.handover.time } } : {}),
    ...(row.changeRequestId ? { changeRequestId: row.changeRequestId } : {}),
    ...(row.safeError ? { lastError: row.safeError } : {}),
    ...(row.receipt ? { receiptState: row.receipt.state as "prepared" | "committed" | "aborted" } : {}),
    resumable: ["pending_prepare", "prepared", "commit_pending", "aborting"].includes(row.status),
  };
}

type StagedHandover = NonNullable<Doc<"rental_date_stock_transfers">["handover"]>;

async function handoverTransferInProgress(ctx: MutationCtx, booking: Doc<"bookings">, requestId: string, fingerprint: string) {
  if (!booking.activeDateStockTransferId) return null;
  const transfer = await ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", booking.activeDateStockTransferId!)).unique();
  if (transfer?.bookingId !== booking._id || transfer.handover?.requestId !== requestId || transfer.handover.fingerprint !== fingerprint)
    throw Error("Another rental schedule change is still syncing.");
  return { ok: true, pending: true, status: transfer.status === "review" ? "needs_review" as const : "pending" as const,
    operationId: transfer.operationId, targetStart: transfer.targetStart, targetEnd: transfer.targetEnd, emailQueued: false,
    detail: transfer.status === "review" ? "The time change needs review. The current schedule is unchanged." : "We’re checking stock for the proposed time." };
}

export async function stageDateStockTransfer(ctx: MutationCtx, args: {
  booking: Doc<"bookings">; lines: any[]; reservations: any[]; allocationMode: "legacy" | "precise" | "day";
  start: number; end?: number; keepAgreedPrice?: boolean; reason: string; expectedSnapshot: string;
  changeRequestId?: any; legacyRequestId?: any; paidDiditDateCorrection?: boolean;
  handover?: StagedHandover;
  scheduleAuditActor?: ScheduleAuditActor;
}) {
  if (!dateStockTransferRolloutConfigured()) throw Error("Rental Manager date transfer is not configured.");
  if (!dateStockTransferAuthorityReady()) throw Error("Rental Manager date transfer is enabled but its shared stock authority is not ready. The rental has not changed.");
  const paidPending = args.paidDiditDateCorrection === true;
  if (paidPending && process.env.DBCINEMA_PAID_PENDING_DATE_TRANSFER_ENABLED !== "true")
    throw Error("Rental Manager is not enabled for paid date corrections yet. The existing dates and stock are reserved.");
  const activeReturn = args.booking.status === "active" && args.handover?.kind === "return";
  if (activeReturn && (process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED !== "true" || args.allocationMode !== "precise"))
    throw Error("Rental Manager is not ready to change this active return window.");
  const current = await ctx.db.get(args.booking._id);
  if (!current || (paidPending ? !paidDiditDateTransferSource(current, args.changeRequestId) : current.status !== (activeReturn ? "active" : "confirmed")))
    throw Error("The rental changed. Refresh and review it again.");
  if (paidPending && current.replacementManagerStockFingerprint)
    throw Error("The existing booking stock receipt needs review before moving the paid rental.");
  const checkoutClaim = paidPending ? await dateTransferCheckoutClaim(ctx, current) : null;
  if (JSON.stringify(current.lineItems) !== JSON.stringify(args.booking.lineItems)) throw Error("The signed rental items changed. Refresh and review the booking before moving it.");
  const sourceRevision = current.rmv2Revision ?? 0;
  if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1 || current.rmv2SyncStatus !== "delivered" || current.rmv2DeliveredRevision !== sourceRevision || (current.rmv2SyncLeaseUntil ?? 0) > Date.now())
    throw Error("The current Rental Manager booking is still syncing. Wait for its confirmed stock receipt before changing dates.");
  if (current.activeDateStockTransferId) {
    const active = await ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", current.activeDateStockTransferId!)).unique();
    if (active && active.targetStart === args.start && active.targetEnd === Math.max(...args.lines.map(line => line.end)) && active.reason === args.reason.trim() && active.changeRequestId === args.changeRequestId && active.legacyRequestId === args.legacyRequestId)
      return { status: "pending" as const, operationId: active.operationId, targetStart: active.targetStart, targetEnd: active.targetEnd };
    throw Error("Another rental date change is still syncing with Rental Manager. The existing dates are unchanged.");
  }
  if (hasBlockingRentalOperation(current)) throw Error("Finish the current rental operation before changing dates.");
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", current._id)).collect();
  if (rentalControlsSnapshot(current, refunds) !== args.expectedSnapshot) throw Error("The rental changed. Refresh and review the dates again.");
  const liveReservations = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", current._id)).take(1001);
  if (liveReservations.length > 1000 || dateTransferReservationSnapshot(liveReservations) !== dateTransferReservationSnapshot(args.reservations))
    throw Error("The rental's physical allocation changed. Refresh and reconcile the stock before moving it.");
  const resolvedMode = await assertRentalAllocation(ctx, current, dateTransferSourceAllocation(current, liveReservations, paidPending));
  if (resolvedMode !== args.allocationMode) throw Error("The physical allocation mode changed. Refresh the rental before moving it.");
  const custodySnapshot = activeReturn ? await activeReturnCustodySnapshot(ctx, current, args.handover!.lineIndexes) : undefined;
  if (!activeReturn) assertFutureReschedulePickups(args.lines);
  if (!activeReturn && !(paidPending && adminUnverifiedPaidDateSource(current)) &&
      (!await rentalVerificationSourceAllowed(ctx, current) || !dateTransferVerificationValid(current, args.lines)))
    throw Error("Verification must be valid for the new pickup date. The existing dates and stock are unchanged.");
  await assertRenterExposure(ctx, current, args.lines);
  await assertRentalInventory(ctx, args.lines, current._id);
  await assertFreshSharedStock(ctx);
  const operationKind = args.handover ? "handover" : "reschedule";
  const operationKey = args.handover
    ? handoverRequestKey(args.handover.lineIndexes, args.handover.kind, args.handover.time, args.expectedSnapshot)
    : rescheduleRequestKey(args.start, args.end, args.keepAgreedPrice, args.reason);
  const requestKey = JSON.stringify(["date-stock-transfer-v1", operationKey, args.expectedSnapshot, sourceRevision,
    args.changeRequestId ?? null, args.legacyRequestId ?? null,
    ...(args.handover ? [args.handover.requestId, args.handover.fingerprint] : [])]);
  const prior = await ctx.db.query("rental_date_stock_transfers").withIndex("by_booking_request_key", q => q.eq("bookingId", current._id).eq("requestKey", requestKey)).unique();
  if (prior) {
    if (prior.status === "committed") return { status: "applied" as const, operationId: prior.operationId, targetStart: prior.targetStart, targetEnd: prior.targetEnd };
    if (prior.status === "aborted" || prior.status === "review") return { status: "needs_review" as const, operationId: prior.operationId, targetStart: prior.targetStart, targetEnd: prior.targetEnd };
    if (!current.activeDateStockTransferId || current.activeDateStockTransferId === prior.operationId) {
      if (!current.activeDateStockTransferId) await ctx.db.patch(current._id, { activeDateStockTransferId: prior.operationId });
      await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId: prior._id });
      return { status: "pending" as const, operationId: prior.operationId, targetStart: prior.targetStart, targetEnd: prior.targetEnd };
    }
    throw Error("Another rental date change is still syncing with Rental Manager.");
  }
  const operationId = crypto.randomUUID();
  const targetEnd = Math.max(...args.lines.map(line => line.end));
  if (!Number.isSafeInteger(args.start) || !Number.isSafeInteger(targetEnd) || args.lines.length < 1 || args.lines.length > 100)
    throw Error("The proposed rental dates need review.");
  const returnAllocation = activeReturn ? await activeReturnTransferAllocation(ctx, current, liveReservations, args.lines) : null;
  const oldAllocation = returnAllocation?.oldAllocation ?? await buildDateTransferAllocation(ctx, current, bookingStockLines(current), args.allocationMode);
  const targetAllocation = returnAllocation
    ? { ...returnAllocation.targetAllocation, targetReservationRows: [] }
    : await buildDateTransferAllocation(ctx, current, args.lines, args.allocationMode);
  if (checkoutClaim) {
    const sourceProjection = await buildDateStockTransferBookingProjection(ctx, current, current.lineItems,
      liveReservations.filter(row => row.status === "hold"), sourceRevision, operationId);
    if (!sourceProjection.physicalReservations?.length ||
        paidPendingStockFingerprint(paidPendingStockItems(sourceProjection.physicalReservations)) !== checkoutClaim.fingerprint)
      throw Error("The exact checkout stock receipt does not match the original dates.");
  }
  const deltaWindows = positiveStockOccupancyDelta(oldAllocation.local, targetAllocation.local);
  const oldWindows = oldAllocation.manager, newWindows = targetAllocation.manager;
  const targetRevision = sourceRevision + 1;
  if (!Number.isSafeInteger(targetRevision)) throw Error("The Rental Manager booking revision needs review.");
  const targetBooking = args.handover ? { ...current, pickupTime: args.handover.pickupTime, returnTime: args.handover.returnTime } : current;
  const targetProjection = returnAllocation
    ? await loadBookingProjection(ctx, { ...targetBooking, lineItems: args.lines, rmv2Revision: targetRevision }, returnAllocation.targetRows)
    : await buildDateStockTransferBookingProjection(ctx, targetBooking, args.lines, targetAllocation.targetReservationRows, targetRevision, operationId);
  if (targetProjection?.stockReconciliation === "needs_review" || targetProjection?.stockApplicationReceipt)
    throw Error("The existing Rental Manager stock receipt needs review before this rental can move.");
  if (paidPending && (!targetProjection.paymentEvidence || !targetProjection.physicalReservations?.length ||
      targetProjection.physicalReservations.some((row: { rmv2ItemId?: string | null }) => !row.rmv2ItemId)))
    throw Error("The paid stock evidence needs review before changing dates.");
  const targetBookingJson = JSON.stringify(targetProjection);
  if (targetBookingJson.length > 1_000_000) throw Error("The Rental Manager booking update is too large to stage safely.");
  const transferId = await ctx.db.insert("rental_date_stock_transfers", {
    bookingId: current._id, operationId, requestKey, sourceRevision, targetRevision,
    ...(args.scheduleAuditActor ? {
      scheduleAuditActor: args.scheduleAuditActor.actor,
      ...(args.scheduleAuditActor.actorDigest ? { scheduleAuditActorDigest: args.scheduleAuditActor.actorDigest } : {}),
    } : {}),
    sourceSnapshot: args.expectedSnapshot, sourceLineItemsJson: JSON.stringify(current.lineItems), sourceReservationsJson: dateTransferReservationSnapshot(liveReservations), targetLineItemsJson: JSON.stringify(args.lines), targetBookingJson,
    reason: args.reason.trim().slice(0, 1000), targetStart: args.start, targetEnd, allocationMode: args.allocationMode,
    oldWindows, newWindows, localOldWindows: oldAllocation.local, localNewWindows: targetAllocation.local, deltaWindows,
    targetReservationRows: targetAllocation.targetReservationRows,
    status: "pending_prepare", phase: "prepare", changeOperationKey: operationKey,
    ...(args.changeRequestId ? { changeRequestId: args.changeRequestId } : {}),
    ...(args.legacyRequestId ? { legacyRequestId: args.legacyRequestId } : {}),
    ...(args.handover ? { handover: args.handover } : {}),
    ...(paidPending ? { paidDiditDateCorrection: true, sourcePaidEvidence: dateTransferPaidEvidence(current) } : {}),
    ...(checkoutClaim ? { checkoutClaimSnapshot: JSON.stringify(checkoutClaim) } : {}),
    ...(returnAllocation ? { activeReturn: { custodySnapshot, updates: returnAllocation.updates } } : {}),
    attempts: 0, dueAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
  } as any);
  const externalRef = `date-transfer:${operationId}`;
  for (const window of deltaWindows) await ctx.db.insert("reservations", {
    inventoryUnitId: window.itemId as any, bookingId: current._id,
    start: window.start, end: window.end, endExclusive: true, stockWindowVersion: 2, turnaroundBufferMinutes: 60,
    qty: window.quantity, source: "site", status: "hold", externalRef,
  });
  if (args.changeRequestId) await startRequest(ctx, current, args.changeRequestId, operationKind, operationKey);
  await ctx.db.patch(current._id, { activeDateStockTransferId: operationId });
  await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId });
  return { status: "pending" as const, operationId, targetStart: args.start, targetEnd };
}

function exactDateTransferReceipt(receipt: any, operation: any, phase: DateTransferPhase): boolean {
  const ack = receipt?.dateStockTransferAcknowledgement;
  const state = phase === "prepare" ? "prepared" : phase === "abort" ? "aborted" : "committed";
  const outcome = phase === "prepare" ? receipt?.outcome === "date_transfer_prepared" : phase === "abort" ? receipt?.outcome === "date_transfer_aborted" : ["applied", "unchanged"].includes(receipt?.outcome);
  const appliedRevision = phase === "commit" ? operation.targetRevision : (operation.paidDateRecovery?.managerSourceRevision ?? operation.sourceRevision);
  return receipt?.ok === true && receipt.version === 1 && receipt.bookingId === String(operation.bookingId) &&
    receipt.receivedRevision === operation.targetRevision && receipt.appliedRevision === appliedRevision && outcome &&
    ack?.version === dateTransferVersion(operation) && ack.state === state && ack.operationId === operation.operationId &&
    (!operation.paidDiditDateCorrection || ack.paidClaimFingerprint === paidPendingStockFingerprint(paidPendingStockItems(JSON.parse(operation.targetBookingJson).physicalReservations))) &&
    ack.sourceRevision === operation.sourceRevision && ack.bookingRevision === operation.targetRevision &&
    (!operation.paidDateRecovery || ack.managerSourceRevision === operation.paidDateRecovery.managerSourceRevision) &&
    ack.oldFingerprint === dateTransferFingerprint(operation.oldWindows) && ack.newFingerprint === dateTransferFingerprint(operation.newWindows);
}

function dateTransferVersion(operation: Pick<Doc<"rental_date_stock_transfers">, "paidDiditDateCorrection" | "activeReturn" | "paidDateRecovery">) {
  return operation.paidDateRecovery ? 4 : operation.activeReturn ? 3 : operation.paidDiditDateCorrection ? 2 : 1;
}

function dateTransferIgnoredReason(receipt: any) {
  if (receipt?.ok !== true || receipt.version !== 1 || typeof receipt.bookingId !== "string") return null;
  return receipt.outcome === "ignored" && typeof receipt.reason === "string" ? receipt.reason : null;
}

async function dateTransferSourceSnapshotFailure(ctx: any, operation: any): Promise<{ failure: DateTransferError | null; booking: any }> {
  const booking = await ctx.db.get(operation.bookingId);
  const reservationRows = await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", operation.bookingId)).take(1001);
  const originalRows = reservationRows.filter((row:any) => row.externalRef !== `date-transfer:${operation.operationId}`);
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", (q: any) => q.eq("bookingId", operation.bookingId)).collect();
  if (!booking || booking.activeDateStockTransferId !== operation.operationId ||
      (operation.paidDiditDateCorrection ? booking.status !== "pending_verification" : booking.status !== (operation.activeReturn ? "active" : "confirmed")) ||
      (booking.rmv2Revision ?? 0) !== operation.sourceRevision || JSON.stringify(booking.lineItems) !== operation.sourceLineItemsJson ||
      (operation.paidDateRecovery ? booking.rmv2DeliveredRevision !== operation.paidDateRecovery.managerSourceRevision || !["pending", "attention"].includes(booking.rmv2SyncStatus ?? "") : booking.rmv2SyncStatus !== "delivered" || booking.rmv2DeliveredRevision !== operation.sourceRevision) ||
      rentalControlsSnapshot(booking, refunds) !== operation.sourceSnapshot || reservationRows.length > 1000 ||
      dateTransferReservationSnapshot(originalRows) !== operation.sourceReservationsJson || originalRows.some((row:any) => row.source !== "site")) return { failure: "source_changed", booking };
  if (operation.activeReturn) {
    try {
      if (await activeReturnCustodySnapshot(ctx, booking, operation.handover.lineIndexes) !== operation.activeReturn.custodySnapshot)
        return { failure: "source_changed", booking };
    } catch { return { failure: "source_changed", booking }; }
  }
  if (operation.paidDiditDateCorrection) {
    try {
      dateTransferSourceAllocation(booking, originalRows, true);
      const claim = await dateTransferCheckoutClaim(ctx, booking);
      if ((claim ? JSON.stringify(claim) : undefined) !== operation.checkoutClaimSnapshot)
        return { failure: "source_changed", booking };
    }
    catch { return { failure: "source_changed", booking }; }
  }
  return { failure: null, booking };
}

async function dateTransferSourceFailure(ctx: any, operation: any): Promise<{ failure: DateTransferError | null; booking: any }> {
  const source = await dateTransferSourceSnapshotFailure(ctx, operation);
  if (source.failure) return source;
  const booking = source.booking;
  const targetLines = JSON.parse(operation.targetLineItemsJson);
  const missingDelta = await dateTransferDeltaFailure(ctx, operation);
  if (missingDelta) return { failure: missingDelta, booking };
  if (operation.paidDateRecovery) {
    if (dateTransferPaidEvidence(booking) !== operation.sourcePaidEvidence || !hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId)) return { failure: "source_changed", booking };
    return { failure: null, booking };
  }
  // Staging validates the future return slot. Replay must stay possible after
  // its clock passes, including when a committed Manager response was lost.
  if (operation.activeReturn) return { failure: null, booking };
  try { assertFutureReschedulePickups(targetLines); } catch { return { failure: "stale_snapshot", booking }; }
  const unverifiedAdminCorrection = operation.paidDiditDateCorrection && adminUnverifiedPaidDateSource(booking);
  if ((operation.paidDiditDateCorrection && (!paidDiditDateTransferSource(booking, operation.changeRequestId) ||
      dateTransferPaidEvidence(booking) !== operation.sourcePaidEvidence)) ||
      !unverifiedAdminCorrection && (!await rentalVerificationSourceAllowed(ctx, booking) || !dateTransferVerificationValid(booking, targetLines)))
    return { failure: "verification_expired", booking };
  return { failure: null, booking };
}

export const claimDateStockTransfer = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers") }, handler: async (ctx, { transferId }) => {
  const operation = await ctx.db.get(transferId), now = Date.now();
  if (!operation || ["review", "committed", "aborted"].includes(operation.status) || operation.dueAt > now || (operation.leaseUntil ?? 0) > now) return null;
  const phase: DateTransferWorkPhase = operation.status === "pending_prepare" || operation.status === "preparing" ? "prepare" :
    operation.status === "prepared" || operation.status === "applying" ? "apply" : operation.status === "aborting" ? "abort" : "commit";
  if (operation.attempts >= DATE_TRANSFER_RETRY_LIMIT) {
    if (operation.leaseToken) {
      await ctx.db.patch(transferId, {
        status: waitingDateTransferStatus(phase), leaseToken: undefined, leaseUntil: undefined, updatedAt: now,
      });
      await notifyDateTransferRetryLimit(ctx, operation);
    }
    return null;
  }
  const status: DateTransferState = phase === "prepare" ? "preparing" : phase === "apply" ? "applying" : phase === "abort" ? "aborting" : "committing";
  const leaseToken = crypto.randomUUID(), leaseUntil = now + 60_000;
  await ctx.db.patch(transferId, { status, phase: phase === "apply" ? "prepare" : phase, attempts: operation.attempts + 1, lastAttemptAt: now, leaseToken, leaseUntil, updatedAt: now });
  await ctx.scheduler.runAfter(60_001, (internal as any).rentalOperations.processDateStockTransfer, { transferId });
  return { ...operation, status, phase, attempts: operation.attempts + 1, leaseToken, leaseUntil };
} });

export const recordDateStockTransferPrepared = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), receipt: v.any() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId);
  if (!operation || operation.status !== "preparing" || operation.leaseToken !== args.leaseToken) return false;
  if (!exactDateTransferReceipt(args.receipt, operation, "prepare")) {
    await requireDateTransferReview(ctx, operation, "receipt_mismatch");
    return false;
  }
  await ctx.db.patch(args.transferId, { status: "prepared", phase: "prepare", receipt: args.receipt.dateStockTransferAcknowledgement, safeError: undefined, attempts: 0, leaseToken: undefined, leaseUntil: undefined, dueAt: Date.now(), updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId: args.transferId });
  return true;
} });

export const beginDateStockTransferAbortAfterConflict = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), response: v.any() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId), response = args.response;
  if (!operation || operation.status !== "preparing" || operation.leaseToken !== args.leaseToken) return null;
  const reason = dateTransferIgnoredReason(response);
  const validCapacityRejection = reason === "date_transfer_capacity_conflict" && response.bookingId === String(operation.bookingId) &&
    response.receivedRevision === operation.targetRevision && response.appliedRevision === (operation.paidDateRecovery?.managerSourceRevision ?? operation.sourceRevision) &&
    !response.dateStockTransferAcknowledgement;
  if (!validCapacityRejection) return null;
  await ctx.db.patch(args.transferId, { status: "aborting", phase: "abort", safeError: "manager_conflict", attempts: 0, updatedAt: Date.now() });
  return { ...operation, status: "aborting", phase: "abort", safeError: "manager_conflict" };
} });

export const applyPreparedDateStockTransfer = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId), now = Date.now();
  if (!operation || operation.status !== "applying" || operation.leaseToken !== args.leaseToken || operation.receipt?.state !== "prepared") return { action: "review" as const };
  const validation = await dateTransferSourceFailure(ctx, operation);
  if (validation.failure) {
    await ctx.db.patch(args.transferId, { status: "aborting", phase: "abort", safeError: validation.failure, attempts: 0, updatedAt: now });
    return { action: "abort" as const, operation: { ...operation, status: "aborting", phase: "abort", safeError: validation.failure } };
  }
  await ctx.db.patch(args.transferId, { status: "commit_pending", phase: "commit", attempts: 0, leaseToken: undefined, leaseUntil: undefined, dueAt: now, updatedAt: now });
  await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId: args.transferId });
  return { action: "commit" as const };
} });

export const validateDateStockTransferBeforeCommit = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId);
  if (!operation || operation.status !== "committing" || operation.leaseToken !== args.leaseToken || operation.receipt?.state !== "prepared") return { action: "review" as const };
  const validation = await dateTransferSourceFailure(ctx, operation);
  if (validation.failure) {
    await ctx.db.patch(args.transferId, { status: "aborting", phase: "abort", safeError: validation.failure, attempts: 0, updatedAt: Date.now() });
    return { action: "abort" as const, operation: { ...operation, status: "aborting", phase: "abort", safeError: validation.failure } };
  }
  return { action: "commit" as const, operation };
} });

async function dateTransferRetry(ctx: any, operation: any, phase: DateTransferPhase) {
  await ctx.runMutation((internal as any).rentalOperations.retryDateStockTransfer, { transferId: operation._id, leaseToken: operation.leaseToken, phase });
}

async function sendDateTransferAbort(ctx: any, operation: any, transferId: any, leaseToken: string) {
  try {
    const receipt = await postDateTransfer(ctx, operation, "abort");
    if (exactDateTransferReceipt(receipt, operation, "abort"))
      await ctx.runMutation((internal as any).rentalOperations.finishDateStockTransferAbort, { transferId, leaseToken, receipt });
    else await ctx.runMutation((internal as any).rentalOperations.markDateStockTransferReview, { transferId, leaseToken, safeError: "receipt_mismatch" });
  } catch {
    await dateTransferRetry(ctx, { ...operation, _id: transferId, leaseToken }, "abort");
  }
}

async function postDateTransfer(ctx: any, operation: any, phase: DateTransferPhase) {
  const config = dateTransferManagerConfig();
  if (!config) throw Error("Manager connection is not configured.");
  const booking = JSON.parse(operation.targetBookingJson);
  const body = JSON.stringify({ booking: { ...booking, dateStockTransfer: {
    version: dateTransferVersion(operation), phase, operationId: operation.operationId, sourceRevision: operation.sourceRevision,
    oldWindows: operation.oldWindows, newWindows: operation.newWindows,
    ...(operation.paidDateRecovery ? { managerSourceRevision: operation.paidDateRecovery.managerSourceRevision,
      sourceClaimFingerprint: operation.paidDateRecovery.sourceClaimFingerprint } : {}),
  } } });
  const response = await fetch(config.url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/json", "x-dbcinema-sync-token": config.secret }, body });
  if (!response.ok) throw Error(`Manager HTTP ${response.status}`);
  try { return JSON.parse(await boundedResponseText(response, 65536)); }
  catch { throw Error("Manager stock receipt could not be verified."); }
}

export const retryDateStockTransfer = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), phase: v.union(v.literal("prepare"),v.literal("commit"),v.literal("abort")) }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId);
  if (!operation || operation.leaseToken !== args.leaseToken) return false;
  const attempts = operation.attempts;
  const dueAt = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** Math.min(5, Math.max(0, attempts - 1)));
  const status = waitingDateTransferStatus(args.phase);
  const safeError = args.phase === "abort" ? operation.safeError ?? "transport_error" : "transport_error";
  await ctx.db.patch(args.transferId, { status, phase: args.phase, safeError, dueAt, leaseToken: undefined, leaseUntil: undefined, updatedAt: Date.now() });
  if (attempts >= DATE_TRANSFER_RETRY_LIMIT) await notifyDateTransferRetryLimit(ctx, operation);
  else await ctx.scheduler.runAfter(Math.max(0, dueAt - Date.now()), (internal as any).rentalOperations.processDateStockTransfer, { transferId: args.transferId });
  return true;
} });

export const finishDateStockTransferCommit = fencedInternalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), receipt: v.any() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId), now = Date.now();
  if (!operation || operation.status !== "committing" || operation.leaseToken !== args.leaseToken) return false;
  if (!exactDateTransferReceipt(args.receipt, operation, "commit")) {
    await requireDateTransferReview(ctx, operation, "receipt_mismatch");
    return false;
  }
  const validation = await dateTransferSourceFailure(ctx, operation);
  const booking = validation.booking;
  const previousSchedule = booking ? bookingStockLines<Doc<"bookings">["lineItems"][number]>(booking) : [];
  const targetLines = JSON.parse(operation.targetLineItemsJson);
  if (validation.failure) {
    await requireDateTransferReview(ctx, operation, validation.failure, args.receipt.dateStockTransferAcknowledgement);
    return false;
  }
  const reservationRows = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", operation.bookingId)).take(1001);
  if (reservationRows.length > 1000) {
    await requireDateTransferReview(ctx, operation, "source_changed", args.receipt.dateStockTransferAcknowledgement);
    return false;
  }
  if (operation.paidDateRecovery) {
    // Existing website reservations already represent the destination.
  } else if (operation.activeReturn) {
    for (const row of reservationRows) if (row.externalRef === `date-transfer:${operation.operationId}` && row.status === "hold")
      await ctx.db.patch(row._id, { status: "cancelled" });
    for (const { id, ...window } of operation.activeReturn.updates) await ctx.db.patch(id, window);
  } else {
    for (const row of reservationRows) if (["confirmed", "active", "hold"].includes(row.status)) await ctx.db.patch(row._id, { status: "cancelled" });
    for (const row of operation.targetReservationRows) await ctx.db.insert("reservations", { ...row, bookingId: operation.bookingId, source: "site" });
  }
  if (operation.checkoutClaimSnapshot) {
    const claim = JSON.parse(operation.checkoutClaimSnapshot) as Doc<"booking_stock_claims">;
    const physical = JSON.parse(operation.targetBookingJson).physicalReservations;
    const items = paidPendingStockItems(physical);
    const windows = operation.paidDateRecovery ? physical.map((row: any) => ({
      reservationId: row.reservationId, inventoryUnitId: row.inventoryUnitId, managerItemId: row.rmv2ItemId,
      start: row.start, end: row.end, quantity: row.qty, endExclusive: row.endExclusive === true,
      turnaroundBufferMinutes: row.turnaroundBufferMinutes ?? 0,
    })) : undefined;
    await ctx.db.patch(claim._id, { ...(windows ? { windows } : {}), items, fingerprint: args.receipt.dateStockTransferAcknowledgement.paidClaimFingerprint,
      bookingRevision: operation.targetRevision, updatedAt: now });
  }
  const paidCorrection = operation.paidDiditDateCorrection ? {
    verificationConfirmationIssue: operation.paidDateRecovery ? booking.verificationConfirmationIssue : undefined,
    stockHoldFingerprint: operation.paidDateRecovery ? booking.stockHoldFingerprint : stockAllocationFingerprint({ ...booking, lineItems: targetLines }, operation.targetReservationRows),
  } : {};
  const schedule = operation.paidDateRecovery ? {} : operation.handover
    ? { pickupTime: operation.handover.pickupTime, returnTime: operation.handover.returnTime }
    : { cancellationPolicyStart: operation.targetStart };
  const updatedBooking: any = { ...booking, lineItems: targetLines, ...schedule, rmv2Revision: operation.targetRevision,
    rmv2DeliveredRevision: operation.targetRevision, rmv2SyncStatus: "delivered", activeDateStockTransferId: undefined, ...paidCorrection };
  await ctx.db.patch(operation.bookingId, {
    lineItems: targetLines, ...schedule, rmv2Revision: operation.targetRevision,
    rmv2DeliveredRevision: operation.targetRevision, rmv2SyncStatus: "delivered", rmv2SyncDeliveredAt: now,
    rmv2SyncError: undefined, rmv2SyncDueAt: undefined, rmv2SyncLeaseUntil: undefined, activeDateStockTransferId: undefined, ...paidCorrection,
  });
  if (!operation.paidDateRecovery) await recordRentalScheduleAudit(ctx, {
    bookingId: operation.bookingId, operationId: operation.operationId,
    requestId: operation.changeRequestId ?? operation.legacyRequestId ?? operation.handover?.requestId,
    kind: operation.handover?.kind ?? "dates",
    actor: { actor: operation.scheduleAuditActor ?? "unknown_legacy",
      ...(operation.scheduleAuditActorDigest ? { actorDigest: operation.scheduleAuditActorDigest } : {}) },
    previous: previousSchedule, next: targetLines,
  });
  await ctx.db.patch(args.transferId, { status: "committed", phase: "commit", receipt: args.receipt.dateStockTransferAcknowledgement, safeError: undefined, leaseToken: undefined, leaseUntil: undefined, completedAt: now, updatedAt: now });
  await flushRevenueEvidenceSync(ctx, operation.bookingId);
  if (operation.handover) {
    const change = operation.handover;
    const account = await accountForRental(ctx, updatedBooking);
    if (account) await postRentalMessage(ctx, { accountId: account._id, bookingId: operation.bookingId, sender: "system",
      text: `${change.detail} All times are London local time. Agreed charges and security are unchanged. ${operation.reason}`,
      meta: {
        ...await appliedHandoverMeta(ctx, bookingStockLines(booking), targetLines, change.lineIndexes, change.kind),
        ...(operation.changeRequestId ? {type:"rental_change_applied",changeRequestId:operation.changeRequestId} : {}),
      } });
    await queueRentalEmail(ctx, operation.bookingId, "time_change", { changeDetail: change.detail,
      changeSchedule: change.legacyPickup ? pickupScheduleFingerprint(updatedBooking) : handoverScheduleFingerprint(updatedBooking),
      ...(change.legacyPickup ? {} : { changeKind: change.kind }) });
    await ctx.db.insert("rental_time_changes", { bookingId: operation.bookingId, requestId: change.requestId,
      fingerprint: change.fingerprint, detail: change.detail, createdAt: now });
    if (operation.changeRequestId && operation.changeOperationKey)
      await finishRequest(ctx, updatedBooking, operation.changeRequestId, "handover", operation.changeOperationKey, change.detail);
    if (change.kind === "pickup") {
      await schedulePickupHold(ctx, updatedBooking);
      await refreshQueuedVerificationEmail(ctx, updatedBooking._id);
    }
    await enqueueRentalReminderPlan(ctx, updatedBooking._id);
    return true;
  }
  if (operation.paidDateRecovery) {
    await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: operation.bookingId, attempt: 0 });
    return true;
  }
  const detail = `${new Date(operation.targetStart).toISOString().slice(0, 10)} → ${new Date(operation.targetEnd).toISOString().slice(0, 10)}`;
  const account = await accountForRental(ctx, updatedBooking);
  const rescheduleMessageId = account ? await postRentalMessage(ctx, { accountId: account._id, bookingId: updatedBooking._id, sender: "system", text: operation.paidDiditDateCorrection
    ? `Your new rental dates are reserved for ${detail}. We’re completing the booking checks. Your agreed charges and security are unchanged.`
    : `Your rental dates are confirmed for ${detail}. The booking and stock are synced. Your agreed charges and security are unchanged.`, meta: {
      kind: "rental_dates_updated", dateFingerprint: rentalItemDateFingerprint(updatedBooking),
      ...(operation.changeRequestId ? { type: "rental_change_applied", changeRequestId: operation.changeRequestId } : {}),
    } }) : undefined;
  if (operation.changeRequestId && operation.changeOperationKey) await finishRequest(ctx, updatedBooking, operation.changeRequestId, "reschedule", operation.changeOperationKey, `Rental dates updated to ${detail}.`);
  if (operation.legacyRequestId) {
    const request: any = await ctx.db.get(operation.legacyRequestId);
    if (request && request.bookingId === updatedBooking._id && request.status === "pending") await ctx.db.patch(request._id, { status: "applied", resolvedAt: now });
  }
  await schedulePickupHold(ctx, updatedBooking);
  await refreshQueuedVerificationEmail(ctx, updatedBooking._id);
  await enqueueRentalReminderPlan(ctx, updatedBooking._id);
  if (operation.paidDiditDateCorrection && adminUnverifiedPaidDateSource(updatedBooking))
    await queueRentalEmail(ctx, updatedBooking._id, "verification_reminder", { freshVerification: true });
  else if (operation.paidDiditDateCorrection) await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId: updatedBooking._id, attempt: 0 });
  else if (account && rescheduleMessageId) await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
    bookingId: updatedBooking._id, kind: "rescheduled", detail, expectedAccountId: account._id,
    rescheduleDates: rentalItemDateFingerprint(updatedBooking), rescheduleMessageId,
  });
  return true;
} });

export const finishDateStockTransferAbort = fencedInternalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), receipt: v.any() }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId), now = Date.now();
  if (!operation || operation.status !== "aborting" || operation.leaseToken !== args.leaseToken) return false;
  if (!exactDateTransferReceipt(args.receipt, operation, "abort")) {
    await requireDateTransferReview(ctx, operation, "receipt_mismatch");
    return false;
  }
  const booking = await ctx.db.get(operation.bookingId);
  const source = await dateTransferSourceSnapshotFailure(ctx, operation);
  const missingDelta = await dateTransferDeltaFailure(ctx, operation);
  if (source.failure || !booking || missingDelta) {
    await requireDateTransferReview(ctx, operation, "source_changed", args.receipt.dateStockTransferAcknowledgement);
    return false;
  }
  const rows = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", operation.bookingId)).take(1001);
  if (rows.length > 1000) {
    await requireDateTransferReview(ctx, operation, "source_changed", args.receipt.dateStockTransferAcknowledgement);
    return false;
  }
  const externalRef = `date-transfer:${operation.operationId}`;
  for (const row of rows) if (row.externalRef === externalRef) await ctx.db.patch(row._id, { status: "cancelled" });
  await ctx.db.patch(booking._id, { activeDateStockTransferId: undefined });
  await flushRevenueEvidenceSync(ctx, booking._id);
  await ctx.db.patch(args.transferId, { status: "aborted", phase: "abort", safeError: operation.safeError, receipt: args.receipt.dateStockTransferAcknowledgement, leaseToken: undefined, leaseUntil: undefined, completedAt: now, updatedAt: now });
  const abortReasons: Partial<Record<DateTransferError, string>> = {
    verification_expired: "Complete verification before requesting new dates.",
    stale_snapshot: "The proposed pickup time passed before we could confirm it. Please request new dates.",
    manager_conflict: "The equipment is unavailable on the proposed dates. Please choose another time.",
  };
  const reason = operation.safeError && abortReasons[operation.safeError];
  const detail = operation.handover
    ? `Your original ${operation.handover.kind} time is still in place. ${reason || "The team can help you choose a new time."}`
    : `Your original booking dates are still in place. ${reason || "The team can help you choose new dates."}`;
  if (operation.changeRequestId) {
    const request = await ctx.db.get(operation.changeRequestId);
    if (request && request.status === "approved" && request.execution?.status === "processing") await ctx.db.patch(request._id, { status: "declined", decisionNote: detail, decidedAt: now, execution: undefined });
  }
  if (operation.legacyRequestId) {
    const request = await ctx.db.get(operation.legacyRequestId);
    if (request && request.status === "pending") await ctx.db.patch(request._id, { status: "declined", resolvedAt: now, note: detail });
  }
  const account = await accountForRental(ctx, booking);
  if (account) await postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system", text: detail });
  return true;
} });

export const markDateStockTransferReview = internalMutation({ args: { transferId: v.id("rental_date_stock_transfers"), leaseToken: v.string(), safeError: v.union(v.literal("manager_unavailable"), v.literal("manager_terminal"), v.literal("manager_conflict"), v.literal("receipt_mismatch")) }, handler: async (ctx, args) => {
  const operation = await ctx.db.get(args.transferId);
  if (!operation || operation.leaseToken !== args.leaseToken) return false;
  await requireDateTransferReview(ctx, operation, args.safeError);
  return true;
} });

export const processDateStockTransfer = internalAction({ args: { transferId: v.id("rental_date_stock_transfers") }, handler: async (ctx, { transferId }): Promise<void> => {
  const operation = await ctx.runMutation((internal as any).rentalOperations.claimDateStockTransfer, { transferId });
  if (!operation) return;
  const phase = operation.phase as DateTransferWorkPhase;
  if (phase === "apply") {
    const applied = await ctx.runMutation((internal as any).rentalOperations.applyPreparedDateStockTransfer, { transferId, leaseToken: operation.leaseToken });
    if (applied?.action === "abort") await sendDateTransferAbort(ctx, applied.operation, transferId, operation.leaseToken);
    return;
  }
  if (phase === "commit") {
    const validated = await ctx.runMutation((internal as any).rentalOperations.validateDateStockTransferBeforeCommit, { transferId, leaseToken: operation.leaseToken });
    if (validated?.action === "abort") { await sendDateTransferAbort(ctx, validated.operation, transferId, operation.leaseToken); return; }
    if (validated?.action !== "commit") return;
  }
  if (phase === "abort") { await sendDateTransferAbort(ctx, operation, transferId, operation.leaseToken); return; }
  try {
    const receipt = await postDateTransfer(ctx, operation, phase);
    if (phase === "prepare") {
      if (exactDateTransferReceipt(receipt, operation, "prepare")) {
        await ctx.runMutation((internal as any).rentalOperations.recordDateStockTransferPrepared, { transferId, leaseToken: operation.leaseToken, receipt });
        return;
      }
      const ignored = dateTransferIgnoredReason(receipt);
      if (ignored === "date_transfer_capacity_conflict" && receipt.bookingId === String(operation.bookingId) && receipt.receivedRevision === operation.targetRevision && receipt.appliedRevision === (operation.paidDateRecovery?.managerSourceRevision ?? operation.sourceRevision)) {
        const aborting = await ctx.runMutation((internal as any).rentalOperations.beginDateStockTransferAbortAfterConflict, { transferId, leaseToken: operation.leaseToken, response: receipt });
        if (aborting) await sendDateTransferAbort(ctx, aborting, transferId, operation.leaseToken);
        return;
      }
      await ctx.runMutation((internal as any).rentalOperations.markDateStockTransferReview, { transferId, leaseToken: operation.leaseToken, safeError: ignored === "date_transfer_unavailable" ? "manager_unavailable" : ignored === "date_transfer_terminal" ? "manager_terminal" : "receipt_mismatch" });
      return;
    }
    if (!exactDateTransferReceipt(receipt, operation, phase)) {
      await ctx.runMutation((internal as any).rentalOperations.markDateStockTransferReview, { transferId, leaseToken: operation.leaseToken, safeError: phase === "commit" && receipt?.outcome === "ignored" ? "manager_conflict" : "receipt_mismatch" });
      return;
    }
    if (phase === "commit") await ctx.runMutation((internal as any).rentalOperations.finishDateStockTransferCommit, { transferId, leaseToken: operation.leaseToken, receipt });
    else await ctx.runMutation((internal as any).rentalOperations.finishDateStockTransferAbort, { transferId, leaseToken: operation.leaseToken, receipt });
  } catch {
    await dateTransferRetry(ctx, operation, phase);
  }
} });

// Recovery of an already-diverged paid booking is distinct from a new reschedule.
// The server obtains the original Manager claim over the authenticated bridge.
async function paidDateRecoverySnapshot(ctx: QueryCtx, bookingId: Id<"bookings">) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
      !hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId) ||
      !["pending", "attention"].includes(booking.rmv2SyncStatus ?? "") || !Number.isSafeInteger(booking.rmv2DeliveredRevision) ||
      !Number.isSafeInteger(booking.rmv2Revision) || booking.rmv2DeliveredRevision! >= booking.rmv2Revision! ||
      booking.activeDateStockTransferId || hasBlockingRentalOperation(booking)) throw Error("This booking needs manual stock review.");
  const rows = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(1001);
  if (rows.length > 1000) throw Error("The stock history needs review.");
  const holds = rows.filter(row => row.status === "hold");
  const allocation = dateTransferSourceAllocation(booking, rows, true);
  await assertRentalAllocation(ctx, booking, allocation);
  const claim = await dateTransferCheckoutClaim(ctx as MutationCtx, booking);
  if (!claim || claim.bookingRevision !== undefined && claim.bookingRevision !== booking.rmv2DeliveredRevision)
    throw Error("The original checkout claim needs review.");
  const projection = await loadBookingProjection(ctx, booking, rows);
  if (!projection.paymentEvidence || !projection.physicalReservations?.length || projection.stockApplicationReceipt ||
      projection.stockReconciliation === "needs_review") throw Error("The paid booking evidence needs review.");
  const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", bookingId)).collect();
  if (refunds.some(rentalRefundBlocksNewOperation)) throw Error("An open refund needs review.");
  const snapshot = JSON.stringify([rentalControlsSnapshot(booking, refunds), dateTransferPaidEvidence(booking),
    booking.rmv2Revision, booking.rmv2DeliveredRevision, booking.rmv2SyncStatus,
    dateTransferReservationSnapshot(rows), claim, projection.physicalReservations, projection.paymentEvidence]);
  const newWindows = normalizeTransferWindows(paidPendingStockItems(projection.physicalReservations).map(row => ({
    itemId: row.itemId, start: row.start, end: row.returnAt + 3600000, quantity: row.quantity,
  })));
  return { booking, rows, holds, claim, projection, snapshot, newWindows };
}

export const inspectPaidDateRecovery = internalQuery({ args: { token: v.string(), bookingId: v.id("bookings"), operationId: v.string() }, handler: async (ctx, args) => {
  await authorizeScheduleRead(ctx, args.token);
  if (process.env.DBCINEMA_PAID_DATE_RECOVERY_ENABLED !== "true" || !dateStockTransferAuthorityReady()) throw Error("Paid date recovery is not enabled.");
  const state = await paidDateRecoverySnapshot(ctx, args.bookingId);
  return { snapshot: state.snapshot, websiteRevision: state.booking.rmv2Revision!, sourceClaimFingerprint: state.claim.fingerprint!, targetPayload: state.projection,
    proposed: { site_item_windows: state.newWindows.map(row => ({ item_id: row.itemId, start: row.start, end: row.end,
      qty: row.quantity, endExclusive: true, stockWindowVersion: 2, turnaroundBufferMinutes: 60 })) } };
} });

export const stagePaidDateRecovery = fencedInternalMutation({ args: {
  token: v.string(), bookingId: v.id("bookings"), operationId: v.string(), snapshot: v.string(),
  evidence: v.any(),
}, handler: async (ctx, args) => {
  await authorizeScheduleWrite(ctx, args.token, "rentalOperations.stagePaidDateRecovery");
  if (process.env.DBCINEMA_PAID_DATE_RECOVERY_ENABLED !== "true" || !dateStockTransferAuthorityReady()) throw Error("Paid date recovery is not enabled.");
  const state = await paidDateRecoverySnapshot(ctx, args.bookingId);
  const evidence = args.evidence;
  if (state.snapshot !== args.snapshot || !evidence || evidence.sourceRevision !== state.booking.rmv2DeliveredRevision ||
      evidence.sourceClaimFingerprint !== state.claim.fingerprint ||
      !Array.isArray(evidence.oldWindows) || !Array.isArray(evidence.newWindows) ||
      dateTransferFingerprint(state.newWindows) !== evidence.newFingerprint ||
      paidPendingStockFingerprint(state.claim.items) !== evidence.sourceClaimFingerprint)
    throw Error("The stock evidence changed. Refresh and review the booking.");
  const oldWindows = normalizeTransferWindows(evidence.oldWindows);
  if (dateTransferFingerprint(oldWindows) !== evidence.oldFingerprint || evidence.oldFingerprint === evidence.newFingerprint)
    throw Error("The original stock evidence needs review.");
  await assertRentalInventory(ctx, state.booking.lineItems, state.booking._id);
  await assertFreshSharedStock(ctx);
  const booking = state.booking, now = Date.now(), sourceRevision = booking.rmv2Revision!, targetRevision = sourceRevision + 1;
  if (!Number.isSafeInteger(targetRevision) || targetRevision <= sourceRevision) throw Error("Invalid revision.");
  const projection = { ...state.projection, revision: targetRevision };
  const id = await ctx.db.insert("rental_date_stock_transfers", {
    bookingId: booking._id, operationId: args.operationId, requestKey: JSON.stringify(["paid-date-recovery-v1", sourceRevision]),
    sourceRevision, targetRevision, sourceSnapshot: rentalControlsSnapshot(booking, await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", booking._id)).collect()),
    sourceLineItemsJson: JSON.stringify(booking.lineItems), sourceReservationsJson: dateTransferReservationSnapshot(state.rows),
    targetLineItemsJson: JSON.stringify(booking.lineItems), targetBookingJson: JSON.stringify(projection),
    reason: "Reconcile paid booking stock dates", targetStart: Math.min(...booking.lineItems.map(line => line.start)),
    targetEnd: Math.max(...booking.lineItems.map(line => line.end)), allocationMode: "precise",
    oldWindows, newWindows: state.newWindows, localOldWindows: [], localNewWindows: [], deltaWindows: [],
    targetReservationRows: [], status: "pending_prepare", phase: "prepare", changeOperationKey: "paid-date-recovery-v1",
    paidDiditDateCorrection: true, sourcePaidEvidence: dateTransferPaidEvidence(booking),
    checkoutClaimSnapshot: JSON.stringify(state.claim),
    paidDateRecovery: { managerSourceRevision: evidence.sourceRevision, sourceClaimFingerprint: evidence.sourceClaimFingerprint },
    attempts: 0, dueAt: now, createdAt: now, updatedAt: now,
  });
  await ctx.db.patch(booking._id, { activeDateStockTransferId: args.operationId });
  await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId: id });
  return { status: "pending" as const, operationId: args.operationId };
} });

export const recoverPaidDateStock = action({ args: { token: v.string(), bookingId: v.id("bookings") }, handler: async (ctx, args): Promise<{ status: "pending"; operationId: string }> => {
  const operationId = crypto.randomUUID();
  const state = await ctx.runQuery((internal as any).rentalOperations.inspectPaidDateRecovery, { ...args, operationId });
  const config = dateTransferManagerConfig();
  if (!config) throw Error("Manager connection is not configured.");
  const url = new URL(config.url); url.pathname = "/dbcinema/paid-date-recovery-inspect";
  const response = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", "x-dbcinema-sync-token": config.secret },
    body: JSON.stringify({ bookingId: String(args.bookingId), websiteRevision: state.websiteRevision, operationId,
      proposed: state.proposed, targetPayload: state.targetPayload, sourceClaimFingerprint: state.sourceClaimFingerprint }) });
  if (!response.ok) throw Error("Manager evidence is unavailable.");
  let result: any;
  try { result = JSON.parse(await boundedResponseText(response, 200000)); }
  catch { throw Error("Manager stock evidence could not be verified."); }
  if (result?.version !== 1 || !result.evidence) throw Error("Manager stock needs manual review.");
  return await ctx.runMutation((internal as any).rentalOperations.stagePaidDateRecovery, {
    ...args, operationId, snapshot: state.snapshot, evidence: result.evidence,
  });
} });

export const resumeDateStockTransfer = fencedMutation({ args: { token: v.string(), bookingId: v.id("bookings"), operationId: v.string() }, handler: async (ctx, args) => {
  await authorizeScheduleWrite(ctx, args.token, "rentalOperations.resumeDateStockTransfer");
  const booking = await ctx.db.get(args.bookingId);
  const operation = await ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", args.operationId)).unique();
  if (!booking || !operation || operation.bookingId !== args.bookingId || booking.activeDateStockTransferId !== operation.operationId || !["pending_prepare", "prepared", "commit_pending", "aborting"].includes(operation.status))
    throw Error("This date change cannot be resumed automatically. Review the Rental Manager receipt first.");
  const now = Date.now();
  if ((operation.leaseUntil ?? 0) > now) return { status: "pending" as const, operationId: operation.operationId };
  await ctx.db.patch(operation._id, {
    dueAt: now, leaseToken: undefined, leaseUntil: undefined, updatedAt: now,
    ...(operation.attempts >= DATE_TRANSFER_RETRY_LIMIT ? { attempts: 0 } : {}),
  });
  await ctx.scheduler.runAfter(0, (internal as any).rentalOperations.processDateStockTransfer, { transferId: operation._id });
  return { status: "pending" as const, operationId: operation.operationId };
} });

export async function currentRenterDateRequest(
  ctx: QueryCtx, booking: Doc<"bookings">, request: Doc<"rental_change_requests">,
): Promise<boolean> {
  const { requestedStart, requestedEnd, requestedSnapshot } = request;
  if (booking.status !== "confirmed" || booking.pickedUpAt != null || requestedStart === undefined ||
      requestedEnd === undefined || !requestedSnapshot || !await renterRentalActionReadyWithSource(ctx, booking)) return false;
  try {
    const proposal = await qualifyReschedule(ctx, booking, {
      start: requestedStart, reason: request.detail, expectedSnapshot: requestedSnapshot,
    });
    return Math.max(...proposal.lines.map(line => line.end)) === requestedEnd;
  } catch {
    return false;
  }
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
      const proposal = await qualifyReschedule(ctx, booking, { ...args, allowAdminUnverified: true });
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

export const previewAdminGafferDate = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), start: v.number() },
  handler: async (ctx, { token, accountId, bookingId, start }) => {
    const booking = await assertAdminGafferRentalScope(ctx, { token, accountId, bookingId, includeArchive: true });
    const checkedAt = Date.now();
    try {
      const { lines, controlsSnapshot } = await qualifyReschedule(ctx, booking, { start, reason: "Check proposed rental dates" });
      const verificationCoversPickup = bookingVerificationProvenance(booking) === "didit" && verificationCoversPickups({ ...booking, lineItems: lines });
      return { outcome: "available" as const, verificationCoversPickup, start, end: Math.max(...lines.map(line => line.end)), controlsSnapshot, checkedAt };
    } catch (error) {
      if (error instanceof RescheduleCheckError) return { outcome: error.outcome, checkedAt };
      if (error instanceof RentalCapacityConflictError) return { outcome: "stock_conflict" as const, checkedAt };
      return { outcome: "review" as const, checkedAt };
    }
  },
});

export const renterReschedulePreview = query({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    start: v.number(),
    reason: v.string(),
    readAttempt: v.optional(v.number()),
  },
  handler: async (ctx, { token, bookingId, start, reason }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in to check this rental.");
    const booking = await ownedBooking(ctx, account, bookingId);
    const pendingDateRequest = paidPendingVerificationDateRequestAllowed(booking);
    if (!pendingDateRequest && !await renterRentalActionReadyWithSource(ctx,booking)) return { ok: false, needsReverification: false, reason: "Rental changes are available after payment and Didit verification are complete." };
    try {
      const proposal = await qualifyReschedule(ctx, booking, { start, reason, allowPaidPendingDateRequest: pendingDateRequest });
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
      const canPrepareVerification = needsReverification && PROPOSED_DATE_REVERIFICATION_READY;
      return {
        ok: false,
        needsReverification: canPrepareVerification,
        reason: canPrepareVerification
          ? "Verify for these dates before requesting the change. The new dates haven’t been checked or reserved."
          : needsReverification
            ? "These dates need a fresh verification. Contact the team to arrange it. The new dates haven’t been checked or reserved."
            : error instanceof Error ? error.message : "Availability could not be checked.",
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
    readAttempt: v.optional(v.number()),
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
    expectedAccountId: v.optional(v.id("accounts")),
    bookingId: v.id("bookings"),
    lineIndexes: v.array(v.number()),
    kind: v.union(v.literal("pickup"), v.literal("return")),
    time: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, { token, expectedAccountId, bookingId, lineIndexes, kind, time, reason }) => {
    await authorizeScheduleRead(ctx, token);
    const booking = expectedAccountId
      ? await assertAdminGafferRentalScope(ctx, { token, accountId: expectedAccountId, bookingId, includeArchive: false })
      : await ctx.db.get(bookingId);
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
    const scheduleAuditActor = await scheduleAdminActor(ctx, rentalScheduleSessionMigrationEnabled());
    if(!/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId))throw Error("Invalid change request.");
    if(!args.expectedSnapshot.trim())throw Error("The rental changed. Refresh and review the pickup time.");
    const fingerprint=JSON.stringify([args.lineIndex,args.pickupTime,args.expectedSnapshot,args.reason.trim()]);
    const prior=await ctx.db.query("rental_time_changes").withIndex("by_request",q=>q.eq("bookingId",args.bookingId).eq("requestId",args.requestId)).unique();
    if(prior){if(prior.fingerprint!==fingerprint)throw Error("This request was already used for a different change.");return {ok:true,detail:prior.detail};}
    const booking=await ctx.db.get(args.bookingId);
    if(!booking||!booking.lineItems.length)throw Error("Rental not found.");
    const inProgress = await handoverTransferInProgress(ctx, booking, args.requestId, fingerprint);
    if (inProgress) return inProgress;
    await assertNoOpenRentalRequests(ctx,args.bookingId);
    const oldLines=bookingStockLines(booking),oldLine=oldLines[args.lineIndex];
    if(!oldLine)throw Error("Choose an item from this rental.");
    if(oldLine.pickupTime===args.pickupTime)throw Error("Choose a different pickup time.");
    const start=Math.min(...oldLines.map(line=>line.start));
    const {lines,reservations,allocationMode}=await qualifyReschedule(ctx,booking,{start,reason:args.reason,expectedSnapshot:args.expectedSnapshot,pickupChange:{lineIndex:args.lineIndex,time:args.pickupTime}});
    const earliest=lines.reduce((best,line)=>line.start<best.start||line.start===best.start&&(line.pickupTime??"00:00")<(best.pickupTime??"00:00")?line:best);
    // Keep an unknown item pickup from inheriting the new booking-wide summary.
    const storedLines=lines.map(line=>({...line,pickupTime:line.pickupTime??null}));
    const updated={...booking,lineItems:storedLines,pickupTime:earliest.pickupTime ?? undefined};
    const day=(value:number)=>new Date(value).toISOString().slice(0,10);
    const schedule=lines.map(line=>`${line.qty}× ${displayListingTitle(line.title)}: ${day(line.start)} at ${line.pickupTime ?? "time to be confirmed"}`).join("; ");
    const detail=`${displayListingTitle(oldLine.title)} pickup on ${day(oldLine.start)} changed from ${oldLine.pickupTime ?? "time to be confirmed"} to ${args.pickupTime}. Current pickup schedule: ${schedule}.`;
    if (dateStockTransferRolloutConfigured() && booking.status === "confirmed") {
      const transfer = await stageDateStockTransfer(ctx, { booking, lines: storedLines, reservations, allocationMode, start,
        reason: args.reason, expectedSnapshot: args.expectedSnapshot, scheduleAuditActor,
        handover: { kind: "pickup", time: args.pickupTime, lineIndexes: [args.lineIndex], requestId: args.requestId, fingerprint, detail,
          ...(updated.pickupTime ? { pickupTime: updated.pickupTime } : {}), ...(booking.returnTime ? { returnTime: booking.returnTime } : {}), legacyPickup: true } });
      return { ok: true, pending: true, operationId: transfer.operationId, emailQueued: false, detail: "We’re checking stock for the proposed pickup time." };
    }
    await recordRentalScheduleAudit(ctx, { bookingId: args.bookingId, requestId: args.requestId,
      actor: scheduleAuditActor, kind: "pickup", previous: oldLines, next: storedLines });
    await schedulePickupHold(ctx,updated);
    await ctx.db.patch(args.bookingId,{lineItems:storedLines,pickupTime:updated.pickupTime});
    await refreshQueuedVerificationEmail(ctx,args.bookingId);
    for(const reservation of reservations)if(["confirmed","hold"].includes(reservation.status))await ctx.db.patch(reservation._id,{status:"cancelled"});
    for(const line of lines){
      const listing=await ctx.db.get(line.listingId);
      const window=allocationMode==="legacy"?{start:line.start,end:line.end}:stockWindow(line,allocationMode==="precise");
      const components = await storedBookingComponents(ctx,line,args.bookingId) ?? listing!.components;
      for(const component of components)await ctx.db.insert("reservations",{inventoryUnitId:component.inventoryUnitId,listingId:line.listingId,...(line.lineInstanceId?{lineInstanceId:line.lineInstanceId}:{}),bookingId:args.bookingId,...window,qty:component.qty*line.qty,source:"site",status:"confirmed"});
    }
    const account=await accountForRental(ctx,booking);
    if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId:args.bookingId,sender:"system",text:`${detail} All times are London local time. Agreed charges and security are unchanged. ${args.reason.trim()}`,meta:await appliedHandoverMeta(ctx,oldLines,lines,[args.lineIndex],"pickup")});
    await queueRentalEmail(ctx,args.bookingId,"time_change",{changeDetail:detail,changeSchedule:pickupScheduleFingerprint(updated)});
    await queueRmv2Sync(ctx,args.bookingId);
    await ctx.db.insert("rental_time_changes",{bookingId:args.bookingId,requestId:args.requestId,fingerprint,detail,createdAt:Date.now()});
    return {ok:true,detail};
  },
});

export const changeHandoverTimes = fencedMutation({
  args:{token:v.string(),expectedAccountId:v.optional(v.id("accounts")),bookingId:v.id("bookings"),requestId:v.string(),changeRequestId:v.optional(v.id("rental_change_requests")),lineIndexes:v.array(v.number()),kind:v.union(v.literal("pickup"),v.literal("return")),time:v.string(),expectedSnapshot:v.string(),reason:v.string()},
  handler:async(ctx,args)=>{
    await authorizeScheduleWrite(ctx,args.token,"rentalOperations.changeHandoverTimes");
    const scheduleAuditActor = await scheduleAdminActor(ctx, rentalScheduleSessionMigrationEnabled());
    if(args.expectedAccountId)await assertAdminGafferRentalScope(ctx,{token:args.token,accountId:args.expectedAccountId,bookingId:args.bookingId,includeArchive:false});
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
      if(approved.execution?.status==="applied")return {ok:true,detail:approved.execution.detail,replayed:true,emailQueued:false};
    }
    const prior=await ctx.db.query("rental_time_changes").withIndex("by_request",q=>q.eq("bookingId",args.bookingId).eq("requestId",args.requestId)).unique();
    if(prior){if(prior.fingerprint!==fingerprint)throw Error("This request was already used for a different change.");return {ok:true,detail:prior.detail,replayed:true,emailQueued:false};}
    const inProgress = await handoverTransferInProgress(ctx, booking, args.requestId, fingerprint);
    if (inProgress) return inProgress;
    await assertNoOpenRentalRequests(ctx,args.bookingId,approved?approved._id:undefined);
    const oldLines=bookingStockLines(booking);
    const start=Math.min(...oldLines.map(line=>line.start));
    const {lines,reservations,allocationMode,activeUpdates}=await qualifyReschedule(ctx,booking,{start,reason:args.reason,expectedSnapshot:args.expectedSnapshot,handoverChange:{lineIndexes,kind:args.kind,time:args.time}});
    const earliest=lines.reduce((best,line)=>line.start<best.start||line.start===best.start&&(line.pickupTime??"00:00")<(best.pickupTime??"00:00")?line:best);
    const latest=lines.reduce((best,line)=>line.end>best.end||line.end===best.end&&(line.returnTime??"23:59")>(best.returnTime??"23:59")?line:best);
    // The booking summary is derived from the item times. Unknown times must
    // stay unknown when later reads fall back from an absent item time.
    const storedLines=lines.map(line=>({...line,pickupTime:line.pickupTime??null,returnTime:line.returnTime??null}));
    const updated={...booking,lineItems:storedLines,pickupTime:booking.status==="active"?booking.pickupTime:earliest.pickupTime??undefined,returnTime:latest.returnTime??undefined};
    const day=(value:number)=>new Date(value).toISOString().slice(0,10);
    const detail=lineIndexes.map(index=>{const before=oldLines[index],after=lines[index],previous=args.kind==="pickup"?before.pickupTime:before.returnTime;return `${before.qty}× ${displayListingTitle(before.title)} ${args.kind} on ${day(args.kind==="pickup"?after.start:after.end)} changed from ${previous??"time to be confirmed"} to ${args.time}`;}).join("; ")+".";
    if ((booking.status === "confirmed" && dateStockTransferRolloutConfigured()) ||
        (booking.status === "active" && process.env.DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED === "true")) {
      const transfer = await stageDateStockTransfer(ctx, { booking, lines: storedLines, reservations, allocationMode, start,
        reason: args.reason, expectedSnapshot: args.expectedSnapshot, changeRequestId: args.changeRequestId, scheduleAuditActor,
        handover: { kind: args.kind, time: args.time, lineIndexes, requestId: args.requestId, fingerprint, detail,
          ...(updated.pickupTime ? { pickupTime: updated.pickupTime } : {}), ...(updated.returnTime ? { returnTime: updated.returnTime } : {}) } });
      return { ...transfer, ok: true, pending: true, emailQueued: false, detail: "We’re checking stock for the proposed handover time." };
    }
    await recordRentalScheduleAudit(ctx, { bookingId: args.bookingId, requestId: args.requestId,
      actor: scheduleAuditActor, kind: args.kind, previous: bookingStockLines(booking), next: storedLines });
    if(args.kind==="pickup")await schedulePickupHold(ctx,updated);
    await ctx.db.patch(args.bookingId,{lineItems:storedLines,pickupTime:updated.pickupTime,returnTime:updated.returnTime});
    if(args.kind==="pickup")await refreshQueuedVerificationEmail(ctx,args.bookingId);
    if(booking.status==="active")for(const {id,...window} of activeUpdates)await ctx.db.patch(id,window);
    else {
      for(const reservation of reservations)if(["confirmed","hold"].includes(reservation.status))await ctx.db.patch(reservation._id,{status:"cancelled"});
      for(const line of lines){const listing=await ctx.db.get(line.listingId);const window=allocationMode==="legacy"?{start:line.start,end:line.end}:stockWindow(line,allocationMode==="precise");const components=await storedBookingComponents(ctx,line,args.bookingId)??listing!.components;for(const component of components)await ctx.db.insert("reservations",{inventoryUnitId:component.inventoryUnitId,listingId:line.listingId,...(line.lineInstanceId?{lineInstanceId:line.lineInstanceId}:{}),bookingId:args.bookingId,...window,qty:component.qty*line.qty,source:"site",status:"confirmed"});}
    }
    const account=await accountForRental(ctx,booking);
    if(account)await postRentalMessage(ctx,{accountId:account._id,bookingId:args.bookingId,sender:"system",text:`${detail} All times are London local time. Agreed charges and security are unchanged. ${args.reason.trim()}`,meta:{
      ...await appliedHandoverMeta(ctx,oldLines,lines,lineIndexes,args.kind),
      ...(approved ? {type:"rental_change_applied",changeRequestId:approved._id} : {}),
    }});
    await queueRentalEmail(ctx,args.bookingId,"time_change",{changeDetail:detail,changeSchedule:handoverScheduleFingerprint(updated),changeKind:args.kind});
    await queueRmv2Sync(ctx,args.bookingId);
    await ctx.db.insert("rental_time_changes",{bookingId:args.bookingId,requestId:args.requestId,fingerprint,detail,createdAt:Date.now()});
    if(approved)await finishRequest(ctx,booking,args.changeRequestId,"handover",operationKey,detail);
    return {ok:true,detail,replayed:false,emailQueued:true};
  },
});

export const reschedule = fencedMutation({
  args: {
    token: v.string(),
    expectedAccountId: v.optional(v.id("accounts")),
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
      expectedAccountId,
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
    const scheduleAuditActor = await scheduleAdminActor(ctx, rentalScheduleSessionMigrationEnabled());
    if(expectedAccountId)await assertAdminGafferRentalScope(ctx,{token,accountId:expectedAccountId,bookingId,includeArchive:false});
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
    if (request?.execution?.status === "applied") return { ok: true, status: "applied" as const };
    if (b?.activeDateStockTransferId) {
      const activeOperationId = b.activeDateStockTransferId;
      const active = await ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", activeOperationId)).unique();
      if (active?.bookingId !== bookingId || active.changeRequestId !== changeRequestId || active.legacyRequestId ||
          active.changeOperationKey !== operationKey || active.sourceSnapshot !== expectedSnapshot) {
        throw Error("Another date change is still syncing. Open the saved date change to see its status.");
      }
      return {
        status: active.status === "review" ? "needs_review" as const : "pending" as const,
        operationId: active.operationId,
        targetStart: active.targetStart,
        targetEnd: active.targetEnd,
      };
    }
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
        allowAdminUnverified: expectedAccountId === undefined && changeRequestId === undefined,
        allowPaidPendingDateRequest: changeRequestId !== undefined && paidPendingVerificationDateRequestAllowed(b),
      });
    if (request?.requestedStart !== undefined && Math.max(...lines.map((line) => line.end)) !== request.requestedEnd)
      throw Error("The rental dates changed after the request. Ask the renter to send a fresh date request.");
    if (dateStockTransferRolloutConfigured()) {
      if (!b) throw Error("Rental not found.");
      return stageDateStockTransfer(ctx, {
        booking: b, lines, reservations, allocationMode, start, end, keepAgreedPrice, reason,
        expectedSnapshot, changeRequestId, paidDiditDateCorrection, scheduleAuditActor,
      });
    }
    if (!b) throw Error("Rental not found.");
    await recordRentalScheduleAudit(ctx, {
      bookingId, requestId: changeRequestId, actor: scheduleAuditActor, kind: "dates",
      previous: bookingStockLines(b), next: lines,
    });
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
    const rescheduleMessageId = a ? await postRentalMessage(ctx, {
        accountId: a._id,
        bookingId,
        sender: "system",
        text: paidDiditDateCorrection
          ? `Your paid rental dates have been updated to ${detail}. We are checking the new dates against current availability before confirming the rental. Your agreed charges and security are unchanged. ${reason.trim()}`
          : `The team rescheduled your rental to ${detail}. Agreed charges and security are unchanged${endShift > 0 ? "; the additional days have no extra rental charge" : ""}. Any eligible refund is recorded separately. ${reason.trim()}`,
        meta: {
          kind: "rental_dates_updated", dateFingerprint: rentalItemDateFingerprint({ lineItems: lines }),
          ...(changeRequestId ? { type: "rental_change_applied", changeRequestId } : {}),
        },
      }) : undefined;
    if (paidDiditDateCorrection && adminUnverifiedPaidDateSource({ ...b, lineItems: lines })) {
      await queueRentalEmail(ctx, bookingId, "verification_reminder", { freshVerification: true });
    } else if (paidDiditDateCorrection) {
      await ctx.scheduler.runAfter(0, internal.checkout.confirmAfterVerification, { bookingId, attempt: 0 });
    } else if (a && rescheduleMessageId) {
      await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
        bookingId,
        kind: "rescheduled",
        detail,
        expectedAccountId: a._id,
        rescheduleDates: rentalItemDateFingerprint({ lineItems: lines }), rescheduleMessageId,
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
    return { ok: true, status: "applied" as const };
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
        const booking = await ctx.db.get(bookingId);
        const changedEquipment = !!appliedSwap || !!booking?.exchangeRetiredLineSnapshots?.length;
        const ledger = booking && changedEquipment && itemPaymentSources(booking, prior.lineAllocation.lineIndex);
        const line = booking?.lineItems[prior.lineAllocation.lineIndex];
        if (changedEquipment && (!ledger || !line || String(line.listingId)!==String(prior.lineAllocation.listingId) || line.qty!==prior.lineAllocation.qty || !prior.lineAllocation.sourceCaps?.length || prior.lineAllocation.sourceCaps.reduce((sum,cap)=>sum+cap.amountPence,0)<prior.amountPence || !prior.lineAllocation.sourceCaps.every(cap => ledger.some(source => source.paymentIntentId === cap.paymentIntentId && source.amountPence >= cap.amountPence)))) throw Error("The item payment source changed after an equipment change. Review the payment history and use a rental-total refund instead.");
      }
      return prior;
    }
    const b = await ctx.db.get(bookingId);
    if (!b || !["confirmed","active"].includes(b.status) || !(await rentalPaymentSources(ctx,b)).length)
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
    const creditIssues=await ctx.db.query("credit_issues").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(101);
    if(creditIssues.length>100)throw Error("Rental credit history needs review before refunding.");
    const rentalCreditsPence=creditIssues.reduce((sum,issue)=>sum+issue.amountPence,0);
    if(lineIndex!==undefined&&creditIssues.some(issue=>!issue.lineAllocation))throw Error("A rental credit has no item allocation. Review the credit history before targeting an item.");
    if(expectedSnapshot && rentalControlsSnapshot(b,previous)!==expectedSnapshot) throw Error("The rental changed after price review. Review again.");
    if (previous.some(rentalRefundBlocksNewOperation))
      throw Error(
        "A refund is still processing. Wait for its bank result before another refund or cancellation.",
      );
    const remaining = Math.max(
      0,
      Math.round((b.total - b.depositAmount) * 100) -
        confirmedRentalRefundPence(previous) - rentalCreditsPence,
    );
    let lineAllocation: {lineIndex:number;listingId:any;start:number;end:number;qty:number;paymentIntentId:string;amountPence:number;sourceCaps?:{paymentIntentId:string;amountPence:number}[]}|undefined;
    let lineCardPence: number | undefined;
    let itemTitle: string | undefined;
    if(lineIndex!==undefined){
      const appliedSwap = await ctx.db.query("rental_item_swaps").withIndex("by_booking_status", q => q.eq("bookingId", bookingId).eq("status", "applied")).first();
      const activeExchange = !!b.exchangeRetiredLineSnapshots?.length;
      const ledger = itemPaymentSources(b,lineIndex);
      if((appliedSwap||activeExchange)&&!ledger)throw Error("The item payment source changed after an equipment change. Review the payment history and use a rental-total refund instead.");
      if(activeExchange && ledger){
        const sources = await rentalPaymentSources(ctx, b);
        if(!ledger.every(row => sources.some(source => source.paymentIntentId===row.paymentIntentId &&
          (source.maxPaidPence === undefined || row.amountPence <= source.maxPaidPence - source.securityPence))))
          throw Error("The item payment history needs review before another refund.");
      }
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
      if(creditIssues.length){
        const lineCredits=rentalItemCreditForLinePence(creditIssues,lineIndex,line);
        lineCardPence=Math.max(0,lineCardPence-lineCredits);
      }
      let sourceCaps: {paymentIntentId:string;amountPence:number}[] | undefined;
      if((appliedSwap || activeExchange) && ledger){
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
      itemTitle = line.title?.trim();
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
      ...(itemTitle ? { itemTitle } : {}),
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
  if (typeof refund.requestId === "string" && refund.requestId.startsWith("swap-")) return;
  const booking = await ctx.db.get(refund.bookingId) as Doc<"bookings"> | null;
  if (!booking) return;
  const account = await accountForRental(ctx, booking);
  if (!account || !refundRecipientMatches(booking, refund, account)) return;
  await postRentalMessage(ctx, {
    accountId: account._id,
    bookingId: booking._id,
    sender: "system",
    text: `The payment provider reported a change to your £${(refund.amountPence / 100).toFixed(2)} rental refund. The team is checking the latest result.`,
    meta: { kind: "rental_refund_status", refundId: String(refund._id), status: "needs_review", amountPence: refund.amountPence },
  });
}

function refundRecipientMatches(
  booking: Doc<"bookings">,
  refund: Pick<Doc<"rental_refunds">, "expectedAccountId" | "expectedRecipientEmail">,
  account: Doc<"accounts"> | null,
) {
  const email = (booking.accountId ? account?.email : account?.email ?? booking.guestEmail)?.trim().toLowerCase() ?? "";
  return (!refund.expectedAccountId || account?._id === refund.expectedAccountId) &&
    (refund.expectedRecipientEmail === undefined || (!!email && email === refund.expectedRecipientEmail));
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
    if (!refundRecipientMatches(b, r, a)) {
      await queueOwnerNotification(ctx,{eventKey:`refund-owner-changed:${r._id}`,kind:"checkout_failure",bookingId:r.bookingId,title:"Refund contact needs review",body:"The rental contact changed while a refund was settling. Check the payment and contact before notifying the renter."});
      return { status };
    }
    const equipmentChange=typeof r.requestId==="string"&&r.requestId.startsWith("swap-");
    if (a)
      await postRentalMessage(ctx, {
        accountId: a._id,
        bookingId: b._id,
        sender: "system",
        text: `Rental refund £${(r.amountPence / 100).toFixed(2)}: ${status === "succeeded" ? "confirmed by the payment provider" : status === "failed" ? "failed; the team is checking it" : "processing with the payment provider"}. ${r.reason}`,
        ...(!equipmentChange ? { meta: refundStatusMeta(String(r._id), r.amountPence, status) } : {}),
      });
    const bound=!!r.expectedAccountId||r.expectedRecipientEmail!==undefined;
    if(status==="succeeded"&&bound&&!equipmentChange&&!r.refundAmbiguity){
      await queueRentalEmail(ctx,b._id,"refund_invoice",{refundId:r._id});
    }else if(status!=="succeeded"||!bound){
      await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
        bookingId: b._id,
        ...(r.expectedAccountId ? { expectedAccountId:r.expectedAccountId } : {}),
        ...(r.expectedRecipientEmail !== undefined ? { expectedRecipientEmail:r.expectedRecipientEmail } : {}),
        refundId:r._id,
        expectedRefundStatus:status,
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
  const now = Date.now();
  const ambiguity = refund.refundAmbiguity ?? { ...evidence, detectedAt: now };
  if (!refund.refundAmbiguity) {
    const revenueBefore = await rentalRevenueSnapshot(ctx, refund._id);
    await ctx.db.patch(refund._id, { refundAmbiguity: ambiguity, updatedAt: now });
    await queueChangedRentalRevenue(ctx, refund.bookingId, refund._id, revenueBefore);
  }

  if (!refund.requestId?.startsWith("swap-")) {
    await queueOwnerNotification(ctx, { eventKey: `refund-ambiguity:${refund._id}:${evidence.paymentIntentId}:${evidence.successfulRefundId}`,
      kind: "checkout_failure", bookingId: refund.bookingId, title: "Refund attempts need review",
      body: "Stripe confirmed an earlier refund after a retry began. Check both receipts before issuing any further refund." });
    return;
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
    const previousParts = r.parts ?? [];
    const allocation = r.allocations?.find(
      (p) => p.paymentIntentId === paymentIntentId,
    );
    if (!allocation) throw Error("Unknown refund payment source");
    const existing = previousParts.find(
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
      ...previousParts.filter((p) => p.paymentIntentId !== paymentIntentId),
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
    const equipmentChange = typeof r.requestId === "string" && r.requestId.startsWith("swap-");
    const settledPence = parts.reduce((total, part) => total + (part.status === "succeeded" ? part.amountPence : 0), 0);
    const previousSettledPence = previousParts.reduce((total, part) => total + (part.status === "succeeded" ? part.amountPence : 0), 0);
    const progressOnly = !equipmentChange && aggregate === "pending" && previousRefundStatus === "pending" && settledPence > previousSettledPence;
    const revenueBefore = await rentalRevenueSnapshot(ctx, r._id);
    await ctx.db.patch(id, { parts, status: aggregate, updatedAt: Date.now() });
    await queueChangedRentalRevenue(ctx, r.bookingId, r._id, revenueBefore);
    if (aggregate !== "prepared" && (aggregate !== previousRefundStatus || progressOnly) && !r.refundAmbiguity) {
      const b = await ctx.db.get(r.bookingId);
      if (!b) return;
      const a = await accountForRental(ctx, b);
      if (!refundRecipientMatches(b, r, a)) {
        await queueOwnerNotification(ctx,{eventKey:`refund-owner-changed:${r._id}`,kind:"checkout_failure",bookingId:r.bookingId,title:"Refund contact needs review",body:"The rental account changed while a refund was settling. Check the payment and contact before notifying the renter."});
        return;
      }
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
        const meta = refundStatusMeta(String(r._id), r.amountPence, aggregate, settledPence);
        const refundTotal = `£${(r.amountPence / 100).toFixed(2)}`;
        const settledTotal = `£${(settledPence / 100).toFixed(2)}`;
        const partialStatus = meta.status === "needs_review" ? "The team is checking the remaining amount." : "The remaining amount is still processing.";
        if (a)
          await postRentalMessage(ctx, {
            accountId: a._id,
            bookingId: b._id,
            sender: "system",
            text: meta.settledAmountPence !== undefined
              ? `The payment provider confirmed ${settledTotal} of your ${refundTotal} rental refund. ${partialStatus} ${r.reason}`
              : `Rental refund ${refundTotal}: ${aggregate}. ${r.reason}`,
            meta,
          });
        if (progressOnly) return { status: aggregate };
        const bound=!!r.expectedAccountId||r.expectedRecipientEmail!==undefined;
        if(aggregate==="succeeded"&&bound){
          await queueRentalEmail(ctx,b._id,"refund_invoice",{refundId:r._id});
        }else{
          await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
            bookingId: b._id,
            ...(r.expectedAccountId ? { expectedAccountId: r.expectedAccountId } : {}),
            ...(r.expectedRecipientEmail !== undefined ? { expectedRecipientEmail: r.expectedRecipientEmail } : {}),
            refundId: r._id,
            expectedRefundStatus: aggregate,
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
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string(), readAttempt: v.optional(v.number()) },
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

export const beginRentalRefundRetry = internalMutation({
  args: { token: v.string(), id: v.id("rental_refunds"), requestId: v.string(), confirmed: v.boolean(),
    failedParts: v.array(v.object({ paymentIntentId: v.string(), stripeRefundId: v.string(), failureBalanceTransactionId: v.optional(v.string()), failureBalanceVerifiedAt: v.optional(v.number()) })), providerBookingId:v.optional(v.id("bookings")),providerAccountId:v.optional(v.id("accounts")), expectedBookingId: v.optional(v.id("bookings")), expectedAccountId: v.optional(v.id("accounts")), expectedUpdatedAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await authorizeRefundWrite(ctx, args.token, "rentalOperations.beginRentalRefundRetry");
    const r = await ctx.db.get(args.id);
    if (!args.confirmed || !/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId) || !r ||
        r.requestId.startsWith("swap-") || r.refundAmbiguity || r.refundStatusConflict)
      throw Error("This refund needs review before retrying.");
    if ([args.expectedBookingId, args.expectedAccountId, args.expectedUpdatedAt].some(value => value !== undefined)) {
      if (!args.expectedBookingId || !args.expectedAccountId || args.expectedUpdatedAt === undefined ||
          r.bookingId !== args.expectedBookingId || r.expectedAccountId !== args.expectedAccountId)
        throw Error("The selected refund changed. Review it again.");
      const [booking, account] = await Promise.all([ctx.db.get(args.expectedBookingId), ctx.db.get(args.expectedAccountId)]);
      if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("The selected refund changed. Review it again.");
      const prior = r.retryHistory?.some(row => row.requestId === args.requestId);
      if (!prior && r.updatedAt !== args.expectedUpdatedAt) throw Error("The selected refund changed. Review it again.");
    }
    const expected = [...args.failedParts].sort((a,b) => a.paymentIntentId.localeCompare(b.paymentIntentId));
    const prior = r.retryHistory?.find(row => row.requestId === args.requestId);
    if (prior) {
      if (JSON.stringify(prior.failedParts.map(row => ({paymentIntentId:row.paymentIntentId,stripeRefundId:row.failedRefundId}))) !== JSON.stringify(expected.map(row=>({paymentIntentId:row.paymentIntentId,stripeRefundId:row.stripeRefundId}))))
        throw Error("The original refund retry cannot be changed.");
      return { replayed: true };
    }
    if(args.providerBookingId!==r.bookingId||args.providerAccountId!==r.expectedAccountId)throw Error("The refund booking or account changed. Refresh and review it again.");
    if (r.status !== "failed" || !expected.length || (r.retryHistory?.length ?? 0) >= 100)
      throw Error("Only a confirmed failed refund can be retried.");
    const allocations = r.allocations ?? [], parts = r.parts ?? [], receipts = [...(r.refundReceipts ?? [])];
    if (!allocations.length || parts.length !== allocations.length ||
        new Set(allocations.map(p=>p.paymentIntentId)).size !== allocations.length ||
        new Set(parts.map(p=>p.paymentIntentId)).size !== parts.length ||
        allocations.some(p=>!Number.isSafeInteger(p.amountPence)||p.amountPence<=0) ||
        allocations.reduce((sum,p)=>sum+p.amountPence,0)!==r.amountPence ||
        parts.some(p=>!["succeeded","failed"].includes(p.status) ||
          !allocations.some(a=>a.paymentIntentId===p.paymentIntentId&&a.amountPence===p.amountPence)))
      throw Error("The refund allocations need complete reconciliation before retrying.");
    const failed = parts.filter(p=>p.status==="failed").sort((a,b)=>a.paymentIntentId.localeCompare(b.paymentIntentId));
    if (failed.length !== expected.length) throw Error("All failed refund parts must be reviewed together.");
    if(new Set(expected.map(row=>row.failureBalanceTransactionId)).size!==expected.length)throw Error("Each failed refund needs its own returned-funds proof.");
    const now = Math.max(Date.now(), ...receipts.map(row=>row.attemptedAt+1));
    const failedParts = failed.map((part,index)=>{
      const request=expected[index], latest=receipts.filter(row=>row.paymentIntentId===part.paymentIntentId)
        .sort((a,b)=>b.attemptedAt-a.attemptedAt)[0];
      if (!request || !validReturnedRefundBalance(request.failureBalanceTransactionId,request.failureBalanceVerifiedAt,now) || request.paymentIntentId!==part.paymentIntentId || request.stripeRefundId!==part.stripeRefundId ||
          !latest || latest.status!=="failed" || latest.stripeRefundId!==part.stripeRefundId ||
          latest.attemptKey!==part.attemptKey || latest.amountPence!==part.amountPence)
        throw Error("The failed Stripe refund changed. Refresh and review it again.");
      const attemptKey = `${args.requestId}-${index+1}`;
      receipts.push({paymentIntentId:part.paymentIntentId,amountPence:part.amountPence,attemptedAt:now,attemptKey,status:"unknown"});
      return {paymentIntentId:part.paymentIntentId,failedRefundId:part.stripeRefundId,attemptKey,failureBalanceTransactionId:request.failureBalanceTransactionId,failureBalanceVerifiedAt:request.failureBalanceVerifiedAt};
    });
    const before=await rentalRevenueSnapshot(ctx,r._id);
    await ctx.db.patch(r._id,{status:"prepared",refundReceipts:receipts,parts:parts.filter(part=>part.status==="succeeded"),
      retryHistory:[...(r.retryHistory??[]),{requestId:args.requestId,reason:r.reason,startedAt:now,failedParts}],updatedAt:now});
    await queueChangedRentalRevenue(ctx,r.bookingId,r._id,before);
    return { replayed:false };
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

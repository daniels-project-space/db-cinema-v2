import { action, query, mutation, internalQuery } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { accountForToken, enforceRenterMessageRate, ownedBooking, postRentalMessage, startRentalRequestHandoff } from "./lib/rentalChat";
import { assertCancellationRequestCurrent, bookingCancelKind, bookingCancelKindOrNull, cancellationDaysForBooking, cancellationTimingBasis, isNoRefundWithin48HoursCancellationVersion, londonStartOfDay } from "../src/lib/cancellationPolicy";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import type { QueryCtx } from "./_generated/server";
import { belongsToRentalAccount, rentalOwnedByAccount } from "./lib/rentalAccount";
import type { Doc, Id } from "./_generated/dataModel";
import { paginationOptsValidator } from "convex/server";
import { listingRentalImages } from "./lib/catalogImages";
import { activeReturnTimeRequestReady, assertRenterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { rentalItemSwapFeatureReady } from "./lib/rentalSwapAuthority";
import { assertCreditOffer } from "./lib/rentalCreditPolicy";
import { bookingStockLines, dateLabel, STOCK_DAY } from "../shared/rentalWindow";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { assertUnambiguousLineSelection } from "./lib/rentalControlsSnapshot";
import { renterRequestReviewSnapshot } from "./lib/rentalRequestReviewSnapshot";
import { deliveryAddressHasConflictingPostcode, normalizeDeliveryPostcode } from "../shared/deliveryPostcode";
import { itemSelectionKey, itemSelectionMatches, publicItemSelectionKey, resolveRequestedItemIndexes } from "./lib/rentalRequestItems";
import { activeReplacementLineIndexes, currentActiveReplacementEnquiry, bookingRequestSummary, completedCleanReturnForRefund, hasBlockingRentalOperation, paidPendingDiditCancellationReady, paidRefundReviewReady, rentalDeliveryRequestRouteAvailable, rentalRequestCapabilities } from "./lib/rentalRequestCapabilities";
import { MAX_CHECKOUT_LINES } from "../shared/checkoutLineLimit";
import { hasValidPaidConfirmationTimestamp, isPaidPendingVerificationBooking, paidPendingVerificationDateRequestAllowed } from "../shared/renterRentalActionGate";
import { hasStockCheckoutPaymentEvidence } from "./lib/bookingStockClaim";
import { verificationWindowClosed } from "../shared/verificationProgress";

const labels = { dates: "Change dates", items: "Change kit", extension: "Extend rental", cancel: "Cancel rental", handover: "Change handover time", refund: "Refund review", delivery: "Delivery quote" };

function isCheckoutDateRange(line: { start: number; end: number }) {
  return Number.isSafeInteger(line.start) && Number.isSafeInteger(line.end)
    && line.start >= -8.64e15 && line.end <= 8.64e15 && line.end >= line.start;
}

const overlapStatuses = ["pending_verification", "confirmed", "active"] as const;
const isCheckoutCalendarRange = (line: { start: number; end: number }) =>
  isCheckoutDateRange(line) && line.start % STOCK_DAY === 0 && line.end % STOCK_DAY === 0;

function checkoutRentalWindows(booking: Doc<"bookings"> | null, account: Doc<"accounts">, now: number) {
  if (!booking || booking.accountId !== account._id || !belongsToRentalAccount(booking, account)
    || booking.cancellationDecision || booking.returnDecision || booking.noHandoverClosureFence != null) return null;
  const status = overlapStatuses.find(candidate => candidate === booking.status);
  if (!status) return null;
  const recordedPayment = hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId);
  if (status === "pending_verification"
    ? !isPaidPendingVerificationBooking(booking, now) || !recordedPayment
    : !hasValidPaidConfirmationTimestamp(booking, now) && !recordedPayment) return null;
  const today = londonStartOfDay(now);
  return {
    status,
    windows: booking.lineItems.filter(isCheckoutDateRange).map(line => ({
      start: dateLabel(line.start),
      end: status === "active" ? Math.max(dateLabel(line.end), today) : dateLabel(line.end),
    })),
  };
}

const datesOverlap = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  a.start <= b.end && a.end >= b.start;

function equipmentEnquiryWindows(booking: Doc<"bookings">, windows: { start: number; end: number }[], now: number) {
  if (booking.status === "pending_verification" && verificationWindowClosed(booking, now)) return [];
  const today = londonStartOfDay(now);
  return windows.flatMap(window => window.end >= today ? [{ ...window, start: Math.max(window.start, today) }] : []);
}

const enquiryDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Advisory only. Checkout's payment, consent and stock checks are independent of this prompt. */
export const checkoutOverlap = query({
  args: { token: v.string(), lines: v.array(v.object({ start: v.number(), end: v.number() })), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, lines }) => {
    if (!lines.length || lines.length > MAX_CHECKOUT_LINES ||
      !lines.every(isCheckoutCalendarRange)) return { rentals: [] };
    const account = await accountForToken(ctx, token, true);
    if (!account) return { rentals: [] };

    const candidates = await Promise.all(overlapStatuses.map(status =>
      ctx.db.query("bookings").withIndex("by_account_status", q => q.eq("accountId", account._id).eq("status", status))
        .order("desc").take(200)));
    const now = Date.now();
    const rentals = candidates.flat().flatMap(booking => {
      const current = checkoutRentalWindows(booking, account, now);
      if (!current) return [];
      const matching = current.windows.filter(window => lines.some(line => datesOverlap(line, window)));
      if (!matching.length) return [];
      const enquiryWindows = equipmentEnquiryWindows(booking, matching, now);
      const enquiryLineIndexes = lines.flatMap((line, index) =>
        enquiryWindows.some(window => datesOverlap(line, window)) ? [index] : []);
      return [{
        bookingId: booking._id, status: current.status,
        start: Math.min(...matching.map(line => line.start)),
        end: Math.max(...matching.map(line => line.end)),
        enquiryLineIndexes,
      }];
    });
    return { rentals: rentals.sort((left, right) => left.start - right.start || String(left.bookingId).localeCompare(String(right.bookingId))).slice(0, 5) };
  },
});

/** Sends a request for the team to review through the existing rental conversation. */
export const requestAdditionReview = mutation({
  args: {
    token: v.string(), bookingId: v.id("bookings"), requestId: v.string(),
    lines: v.array(v.object({ listingId: v.id("listings"), start: v.number(), end: v.number() })),
  },
  handler: async (ctx, { token, bookingId, requestId, lines }) => {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId) || !lines.length || lines.length > MAX_CHECKOUT_LINES
      || !lines.every(isCheckoutCalendarRange)) throw Error("Review your basket and try again.");
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in again.");
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.accountId !== account._id || !belongsToRentalAccount(booking, account))
      throw Error("This rental is not available to your account.");

    const savedLines = lines.map(({ listingId, start, end }) => [listingId, start, end] as const);
    // Keep retries tied to the exact rental and rows originally sent. A later
    // closure or catalogue edit does not prevent recovering that receipt.
    const clientRequestId = `equipment-enquiry:${requestId}`;
    const prior = await ctx.db.query("messages").withIndex("by_account_client_request", q =>
      q.eq("accountId", account._id).eq("clientRequestId", clientRequestId)).first();
    if (prior) {
      if (prior.sender !== "renter" || prior.bookingId !== bookingId || prior.meta?.kind !== "equipment_addition_enquiry"
        || JSON.stringify(prior.meta.items) !== JSON.stringify(savedLines))
        throw Error("This retry no longer matches the original enquiry.");
      return { messageId: prior._id };
    }

    const now = Date.now();
    const rental = checkoutRentalWindows(booking, account, now);
    const enquiryWindows = rental ? equipmentEnquiryWindows(booking, rental.windows, now) : [];
    if (!lines.every(line => enquiryWindows.some(window => datesOverlap(line, window))))
      throw Error("These dates no longer match this rental.");
    const listings = new Map(await Promise.all([...new Set(lines.map(line => line.listingId))]
      .map(async listingId => [listingId, await ctx.db.get(listingId)] as const)));
    const gear = new Map<string, { title: string; qty: number; start: number; end: number; imageSources: string[] }>();
    const itemText = lines.map(({ listingId, start, end }) => {
      const listing = listings.get(listingId);
      if (!listing?.active || listing.suppressed || listing.marketingOnly)
        throw Error("An item is no longer available for an enquiry. Review your basket and try again.");
      const title = displayListingTitle(listing.title);
      const key = JSON.stringify([listingId, start, end]);
      const prior = gear.get(key);
      if (prior) prior.qty += 1;
      else gear.set(key, { title, qty: 1, start, end, imageSources: listingRentalImages(listing).slice(0, 3) });
      return `• ${title} · ${start === end ? enquiryDate.format(start) : `${enquiryDate.format(start)} to ${enquiryDate.format(end)}`}`;
    });
    await enforceRenterMessageRate(ctx, account._id);
    await startRentalRequestHandoff(ctx, account._id, bookingId);
    const messageId = await postRentalMessage(ctx, {
      accountId: account._id, bookingId, clientRequestId, sender: "renter",
      text: ["Can I add this equipment to my rental?", ...itemText,
        "Enquiry only. The team will check availability and send a quote if the items can be added."].join("\n"),
      meta: { kind: "equipment_addition_enquiry", items: savedLines, gear: [...gear.values()].slice(0, 8), gearCount: gear.size },
    });
    return { messageId };
  },
});

export const requestActiveReplacement = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string(), lineIndex: v.number(), selectionKey: v.string(), detail: v.string() },
  handler: async (ctx, { token, bookingId, requestId, lineIndex, selectionKey, detail: rawDetail }) => {
    const detail = rawDetail.trim();
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId) || !Number.isSafeInteger(lineIndex) || lineIndex < 0 ||
      !/^sha256:[a-f0-9]{64}$/.test(selectionKey) || detail.length < 5 || detail.length > 500)
      throw Error("Choose equipment and describe the replacement you need.");
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Please sign in again.");
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.accountId !== account._id || !belongsToRentalAccount(booking, account))
      throw Error("This rental is not available to your account.");

    const clientRequestId = `active-replacement:${requestId}`;
    const prior = await ctx.db.query("messages").withIndex("by_account_client_request", q =>
      q.eq("accountId", account._id).eq("clientRequestId", clientRequestId)).first();
    if (prior) {
      if (prior.sender !== "renter" || prior.bookingId !== bookingId || prior.meta?.kind !== "active_replacement_enquiry" ||
        prior.meta.lineIndex !== lineIndex || prior.meta.selectionKey !== selectionKey || prior.meta.detail !== detail)
        throw Error("This retry no longer matches the original request.");
      return { messageId: prior._id };
    }

    const line = booking.lineItems[lineIndex];
    if (!line || selectionKey !== await publicItemSelectionKey(line) ||
      !(await activeReplacementLineIndexes(ctx, booking)).includes(lineIndex))
      throw Error("This equipment is no longer available for a replacement request.");
    await assertRenterRentalActionReadyWithSource(ctx, booking);
    const requestSummary = await bookingRequestSummary(ctx, booking._id);
    if (!requestSummary.ready || requestSummary.any) throw Error("Another rental request is still in progress.");
    const title = displayListingTitle(line.title);
    const gear = { title, qty: line.qty, start: line.start, end: line.end, imageSources: listingRentalImages(await ctx.db.get(line.listingId)).slice(0, 3) };
    const open = await ctx.db.query("messages").withIndex("by_booking_account_replacement_open", q =>
      q.eq("bookingId", bookingId).eq("accountId", account._id).eq("meta.replacementOpenLineKey", selectionKey)).first();
    if (open) throw new ConvexError({ message: "A replacement request for this equipment is already open. Continue in this rental chat." });
    await enforceRenterMessageRate(ctx, account._id);
    await startRentalRequestHandoff(ctx, account._id, bookingId);
    const messageId = await postRentalMessage(ctx, {
      accountId: account._id, bookingId, clientRequestId, sender: "renter",
      text: `Replacement requested for ${title}.\n${detail}`,
      meta: { kind: "active_replacement_enquiry", lineIndex, selectionKey, replacementOpenLineKey: selectionKey, detail, gear: [gear], gearCount: 1 },
    });
    return { messageId };
  },
});

async function assertRentalRequestRead(ctx: QueryCtx, token: string): Promise<void> {
  if (!rentalFinanceSessionMigrationEnabled()) {
    if (!checkAdminToken(token)) throw Error("unauthorized");
    return;
  }
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertCustomerReadSession(ctx, token);
  await assertAdminScopeSession(ctx, token, "rentals:read");
}

export const activeReplacementReview = query({
  args: { token: v.string(), bookingId: v.id("bookings"), messageId: v.id("messages"), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, messageId }) => {
    await assertRentalRequestRead(ctx, token);
    const [booking, message] = await Promise.all([ctx.db.get(bookingId), ctx.db.get(messageId)]);
    if (!booking || !message || message.bookingId !== bookingId || booking.accountId !== message.accountId ||
        message.sender !== "renter" || !message.clientRequestId?.startsWith("active-replacement:") ||
        message.meta?.kind !== "active_replacement_enquiry") return null;
    const decision: unknown = message.meta.resolution?.decision;
    if (decision === "declined" || decision === "closed") return { state: decision } as const;
    const open = await currentActiveReplacementEnquiry(ctx, booking, message);
    return open ? { state: "open" as const, ...open } : null;
  },
});

export const resolveActiveReplacement = mutation({
  args: {
    token: v.string(), bookingId: v.id("bookings"), messageId: v.id("messages"),
    decision: v.union(v.literal("closed"), v.literal("declined")), note: v.string(),
  },
  handler: async (ctx, { token, bookingId, messageId, decision, note }) => {
    if (rentalFinanceSessionMigrationEnabled()) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, token);
      await assertAdminScopeSession(ctx, token, "rentals:write");
    } else await assertAdmin(ctx, token, "rentalRequests.resolveActiveReplacement", { entityId: String(messageId) });
    const detail = note.trim();
    if (detail.length < 5 || detail.length > 500) throw new ConvexError("Add a short reply for the renter.");
    const [booking, message] = await Promise.all([ctx.db.get(bookingId), ctx.db.get(messageId)]);
    const meta = message?.meta;
    if (!booking || !message || message.bookingId !== bookingId || message.accountId !== booking.accountId ||
        message.sender !== "renter" || !message.clientRequestId?.startsWith("active-replacement:") ||
        meta?.kind !== "active_replacement_enquiry") throw Error("This request is not available for this rental.");
    const account = await ctx.db.get(message.accountId);
    if (!account || !belongsToRentalAccount(booking, account)) throw Error("This request is not available for this rental.");
    if (meta.resolution) {
      if (meta.resolution.decision !== decision || meta.resolution.detail !== detail)
        throw new ConvexError("This request already has a response.");
      return { messageId: meta.resolution.messageId as Id<"messages"> };
    }
    if (!await currentActiveReplacementEnquiry(ctx, booking, message))
      throw new ConvexError("This request no longer matches collected equipment on the rental.");
    const replyId = await postRentalMessage(ctx, {
      bookingId, accountId: message.accountId, sender: "owner",
      text: `${decision === "declined" ? "Replacement request declined." : "Replacement request closed."}\n${detail}`,
      meta: { kind: "active_replacement_outcome", requestMessageId: messageId, decision },
    });
    const { replacementOpenLineKey: _openKey, ...original } = meta;
    await ctx.db.patch(messageId, { meta: { ...original, resolution: { decision, detail, messageId: replyId } } });
    return { messageId: replyId as Id<"messages"> };
  },
});

async function equipmentRequestCompleted(ctx: QueryCtx, booking: Doc<"bookings">, request: Doc<"rental_change_requests">) {
  const { requestId, requestedItems } = request;
  const count = requestedItems?.selections?.length;
  if (request.kind !== "items" || request.status !== "approved" || !requestId || !requestedItems || !count ||
      count !== requestedItems.lineIndexes.length || request.accountId !== booking.accountId) return false;
  const candidates = await ctx.db.query("rental_item_swaps").withIndex("by_linked_request_status", q =>
    q.eq("bookingId", booking._id).eq("linkedChangeRequestId", requestId).eq("status", "applied")).take(2);
  if (candidates.length !== 1) return false;
  const [swap] = candidates;
  if (swap.accountId !== request.accountId || swap._id === booking.activeItemSwapId || !Number.isSafeInteger(swap.acceptedAt) || !swap.acceptedAt || !swap.acceptanceText) return false;
  // Proposal creation and acceptance already bind each edit to a resolved requested line.
  // The saved indexes can differ from the original selection if unrelated lines moved.
  const changedIndexes = swap.changes?.length ? swap.changes.map(change => change.lineIndex) : [swap.lineIndex];
  if (changedIndexes.length !== count || new Set(changedIndexes).size !== count) return false;
  const receipt = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap", q => q.eq("swapId", swap._id)).unique();
  return receipt?.bookingId === booking._id && receipt.deliveryState === "acknowledged" && receipt.stockRisk !== true &&
    typeof receipt.confirmationSentAt === "number" && Number.isSafeInteger(receipt.confirmationSentAt) &&
    receipt.confirmationSentAt >= swap.acceptedAt && receipt.confirmationSentAt <= Date.now();
}

/** Bounded, reactive request history for the selected rental only. */
export const list = query({
  args: { token: v.string(), bookingId: v.id("bookings"), admin: v.optional(v.boolean()), paginationOpts: paginationOptsValidator, readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, admin, paginationOpts }) => {
    if (!Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 50) throw Error("Choose 1–50 requests per page.");
    let accountId: Id<"accounts"> | undefined;
    let booking: any;
    if (admin) {
      await assertRentalRequestRead(ctx, token);
      booking = await ctx.db.get(bookingId);
      if (!booking) return { page: [], isDone: true, continueCursor: "" };
    } else {
      const account = await accountForToken(ctx, token, true);
      if (!account) throw Error("Please sign in.");
      booking = await ownedBooking(ctx, account, bookingId);
      accountId = account._id;
    }
    const scoped = ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc");
    const rows = await (admin ? scoped : scoped.filter(q => q.eq(q.field("accountId"), accountId))).paginate(paginationOpts);
    const cleanReturn = admin && await completedCleanReturnForRefund(ctx, booking);
    const refundReviewUnavailable = admin && rows.page.some(row => row.kind === "refund" && (row.status ?? "pending") === "pending") && !await paidRefundReviewReady(ctx, booking);
    const requestPhotos = new Map<Id<"listings">, Promise<string[]>>();
    function photosForListing(listingId: Id<"listings">) {
      const cached = requestPhotos.get(listingId);
      if (cached) return cached;
      const photos = ctx.db.get(listingId).then(listing => listingRentalImages(listing).slice(0, 3));
      requestPhotos.set(listingId, photos);
      return photos;
    }
    return { ...rows, page: await Promise.all(rows.page.map(async row => ({
      _id: row._id, kind: row.kind, detail: row.detail, createdAt: row.createdAt,
      ...(admin ? { requestId: row.requestId } : {}),
      cancellationKindAtRequest: row.cancellationKindAtRequest,
      cancellationTermsVersion: row.cancellationTermsVersion,
      cancellationChoice: row.cancellationChoice,
      ...(admin && row.creditOfferId ? { creditOfferId: row.creditOfferId } : {}),
      ...(row.creditOfferId ? await (async () => {
        const offer = await ctx.db.get(row.creditOfferId!);
        return offer?.bookingId === bookingId && offer.accountId === row.accountId ? { creditOfferAmountPence: offer.amountPence } : {};
      })() : {}),
      requestedStart: row.requestedStart,
      requestedEnd: row.requestedEnd,
      ...(admin && row.requestedAlternativeListingId ? await (async () => {
        const listing = await ctx.db.get(row.requestedAlternativeListingId!);
        return listing?.active && !listing.suppressed && !listing.marketingOnly ? { requestedAlternative: { id: listing._id, title: displayListingTitle(listing.title) } } : {};
      })() : {}),
      ...(row.requestedDeliveryLegs ? { requestedDeliveryLegs: row.requestedDeliveryLegs } : {}),
      ...(row.requestedItems ? await (async (requestedItems) => {
        const equipmentChangeCompleted = await equipmentRequestCompleted(ctx, booking, row);
        const currentLineIndexes = equipmentChangeCompleted ? null : resolveRequestedItemIndexes(requestedItems, booking.lineItems ?? []);
        return {
          requestedItems: { lineIndexes: requestedItems.lineIndexes },
          itemChangeItems: await Promise.all((requestedItems.selections ?? []).map(async (selection, index) => ({
            lineIndex: selection.originalIndex, title: displayListingTitle(selection.title), qty: selection.qty,
            imageSources: index < 8 ? await photosForListing(selection.listingId) : [],
          }))),
          equipmentChangeCompleted,
          itemSelectionStale: !equipmentChangeCompleted && currentLineIndexes === null,
          ...(admin ? { currentLineIndexes: currentLineIndexes ?? undefined } : {}),
        };
      })(row.requestedItems) : {}),
      ...(row.requestedHandover ? {
        requestedHandover: row.requestedHandover,
        handoverItems: row.requestedHandoverItems?.map(item => ({ ...item, title: displayListingTitle(item.title) })),
      } : {}),
      requestedSnapshot: admin ? row.requestedSnapshot : undefined,
      ...(admin ? {
        requestUnavailable: !await rentalOwnedByAccount(ctx, booking, await ctx.db.get(row.accountId)),
        approvalBlocked: hasBlockingRentalOperation(booking, row.kind === "refund" && cleanReturn),
        refundReviewUnavailable: row.kind === "refund" && refundReviewUnavailable,
        itemQuoteUnavailable: row.kind === "items" && !rentalItemSwapFeatureReady(),
      } : {}),
      status: row.status ?? "pending", decisionNote: row.decisionNote, decidedAt: row.decidedAt,
      execution: row.execution ? { operation: row.execution.operation, status: row.execution.status, appliedAt: row.execution.appliedAt, detail: row.execution.detail } : undefined,
    }))) };
  },
});

/** Admin-only request blockers, independent of the paginated display history. */
export const blockingActions = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    await assertRentalRequestRead(ctx, token);
    if (!await ctx.db.get(bookingId)) return { ready: true, any: false, dates: false, cancel: false, handover: false, other: false };
    return bookingRequestSummary(ctx, bookingId);
  },
});

/** Internal form for actions that recheck request blockers server-side. */
export const blockingActionsInternal = internalQuery({
  args: {
    bookingId: v.id("bookings"),
    ignoreRequestId: v.optional(v.id("rental_change_requests")),
    expectedKind: v.optional(v.union(v.literal("dates"), v.literal("cancel"), v.literal("handover"))),
  },
  handler: async (ctx, { bookingId, ignoreRequestId, expectedKind }) => {
    if (ignoreRequestId) {
      const request = await ctx.db.get(ignoreRequestId);
      if (!request || request.bookingId !== bookingId || request.status !== "approved" || !expectedKind || request.kind !== expectedKind)
        throw Error("Only this rental’s approved matching request can be excluded from the blocker check.");
    }
    return bookingRequestSummary(ctx, bookingId, ignoreRequestId);
  },
});

/** This records the human decision, not a dates/stock/payment mutation.
 * Those changes retain their existing inventory, bank and verification gates. */
export const review = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), id: v.id("rental_change_requests"),
    decision: v.union(v.literal("approved"), v.literal("declined")), note: v.string(), closeApproved: v.optional(v.literal(true)), expectedReviewSnapshot: v.optional(v.string()) },
  handler: async (ctx, { token, bookingId, id, decision, note, closeApproved, expectedReviewSnapshot }) => {
    await assertAdmin(ctx, token, "rentalRequests.review");
    const request = await ctx.db.get(id);
    const booking = await ctx.db.get(bookingId);
    const account = request ? await ctx.db.get(request.accountId) : null;
    if (!request || !booking || request.bookingId !== bookingId || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("This request is not available for this rental.");
    if (expectedReviewSnapshot !== undefined && (expectedReviewSnapshot.length > 20000 || renterRequestReviewSnapshot(request) !== expectedReviewSnapshot))
      throw Error("The renter request changed. Review it again before deciding.");
    const text = note.trim();
    if (text.length < 5 || text.length > 1000) throw Error("Record a reply in 5–1000 characters.");
    if (closeApproved && decision !== "declined") throw Error("Closing an approval requires a decline decision.");
    const closeApprovedUnappliedRequest = closeApproved && request.status === "approved" && decision === "declined" &&
      ["dates", "cancel", "handover"].includes(request.kind) && !request.execution;
    if (request.status && request.status !== "pending" && !closeApprovedUnappliedRequest) {
      if (request.status !== decision || request.decisionNote !== text) throw Error("This request has already been reviewed. Discuss any further change in the conversation.");
      return { ok: true, status: decision, messageId: request.decisionMessageId };
    }
    if (closeApproved && !closeApprovedUnappliedRequest) throw Error("This request is no longer an open approval.");
    if (decision === "approved" && request.kind === "cancel" && request.creditOfferId) {
      const offer = await ctx.db.get(request.creditOfferId);
      if (!offer || offer.accountId !== request.accountId || offer.status !== "offered") throw Error("This credit offer is no longer available for this renter.");
      assertCreditOffer(offer, booking);
    }
    if (decision === "approved" && !["cancel", "refund"].includes(request.kind) && !(request.kind === "dates" && paidPendingVerificationDateRequestAllowed(booking)) && !(request.kind === "handover" && request.requestedHandover?.kind === "return" && account?.blockedAt == null && account?.emailVerificationRequired !== true && activeReturnTimeRequestReady(booking)) && request.execution?.status !== "applied")
      await assertRenterRentalActionReadyWithSource(ctx,booking);
    if (closeApprovedUnappliedRequest && request.kind === "cancel" && booking.cancellationDecision?.changeRequestId === id)
      throw Error("Cancellation processing has already started. Let settlement finish before changing this request.");
    if (decision === "approved") {
      if (request.kind === "cancel") assertCancellationRequestCurrent(booking, request, request.cancellationChoice);
      if (request.kind === "refund" && !await paidRefundReviewReady(ctx, booking))
        throw Error("A refund review request is only available for a paid, confirmed rental.");
      if (request.kind === "items" && !resolveRequestedItemIndexes(request.requestedItems, booking.lineItems ?? []))
        throw Error("The renter’s selected items have changed. Ask them to select the current kit items again before approving.");
      if (request.kind === "items" && booking.status !== "confirmed")
        throw Error("Equipment changes can only be approved before pickup. This rental is already active; handle an in-rental damage or replacement case through the rental case workflow instead.");
      if (request.kind === "delivery" && !rentalDeliveryRequestRouteAvailable(booking, request.requestedDeliveryLegs))
        throw Error("Delivery can only be quoted for a verified, confirmed pickup rental. No delivery or payment was changed.");
      if (request.kind === "extension") throw Error("This older free-text request has no availability or price quote. Use the live extension panel instead.");
      const competing = await bookingRequestSummary(ctx, bookingId, String(id));
      if (!competing.ready) throw Error("This rental has a long request history. Review the earlier requests before approving a change.");
      if (competing.any)
        throw Error("Resolve the other open request for this rental before approving another change.");
      if (hasBlockingRentalOperation(booking, request.kind === "refund" && await completedCleanReturnForRefund(ctx, booking)))
        throw Error("Finish the active rental operation before approving this request. The renter’s rental has not changed.");
      if (request.kind === "dates") {
        if (request.requestedStart === undefined || request.requestedEnd === undefined || !request.requestedSnapshot) throw Error("This date request is incomplete. Ask the renter to send it again.");
        const preview = await ctx.runQuery(api.rentalOperations.previewReschedule, {
          token,
          bookingId,
          start: request.requestedStart,
          reason: request.detail,
        });
        if (!preview.ok || preview.controlsSnapshot !== request.requestedSnapshot || preview.end !== request.requestedEnd) {
          throw Error(preview.reason ?? "The rental or availability has changed. Ask the renter to send a fresh date request.");
        }
      }
      if (request.kind === "handover") {
        const proposal = request.requestedHandover;
        if (!proposal || !request.requestedSnapshot) throw Error("This time request is incomplete. Ask the renter to send it again.");
        const preview = await ctx.runQuery(api.rentalOperations.previewHandoverTimes, {
          token,
          bookingId,
          lineIndexes: proposal.lineIndexes,
          kind: proposal.kind,
          time: proposal.time,
          reason: request.detail,
        });
        if (!preview.ok || preview.controlsSnapshot !== request.requestedSnapshot || JSON.stringify(preview.lineIndexes) !== JSON.stringify([...proposal.lineIndexes].sort((left, right) => left - right)))
          throw Error(preview.reason ?? "The rental or availability has changed. Ask the renter to send a fresh time request.");
      }
    }
    const cleanReturnRefund = request.kind === "refund" && await completedCleanReturnForRefund(ctx, booking);
    if (decision === "approved" && (!(["pending_payment", "confirmed", "active"].includes(booking!.status) ||
        request.kind === "cancel" && await paidPendingDiditCancellationReady(ctx, booking) || cleanReturnRefund) || booking!.cancellationDecision || booking!.returnDecision && !cleanReturnRefund))
      throw Error("This rental can no longer accept a new change. Reply in the conversation instead.");
    if (decision === "approved" && request.kind === "cancel" && booking!.status === "active") throw Error("This rental has started. Arrange an early return in the conversation instead.");
    const requestType = request.kind === "dates" ? "date-change" : request.kind === "cancel" ? "cancellation" : request.kind === "delivery" ? "delivery quote" : "pickup/return time-change";
    const responseText = closeApprovedUnappliedRequest
      ? `The team closed the previously approved ${requestType} request because it could not be completed: ${text} No change will be applied from this request. Reply here if you would like to send a fresh request.`
      : request.kind === "refund"
      ? decision === "approved"
        ? `The team approved your refund request for follow-up. This is not a refund confirmation; any amount and payment will be confirmed separately under your rental terms. ${text}`
        : `The team declined your refund request: ${text} No refund was issued.`
      : decision === "approved"
        ? request.kind === "items"
          ? `The team approved your kit-change request for a live quote: ${text} Your booked kit and return times stay unchanged until you accept the quoted equipment, dates, and any payment or refund.`
          : request.kind === "delivery"
            ? request.requestedDeliveryLegs === "collection_only" ? process.env.RENTAL_COLLECTION_QUOTE_ENABLED === "true" ? `The team approved your return collection request for a price quote: ${text} Your return arrangements stay unchanged until you accept the quoted terms and any payment is confirmed.` : `The team will follow up about your collection request: ${text} Collection is not booked and your existing return arrangements are unchanged.` : `The team approved your ${request.requestedDeliveryLegs === "one_way" ? "one-way delivery (return in person at Trafalgar Square)" : request.requestedDeliveryLegs === "round_trip" ? "delivery and courier collection" : "delivery"} request for a price quote: ${text} Delivery is not booked and your rental is unchanged until you accept the quoted terms and payment is confirmed.`
          : `The team approved your ${labels[request.kind].toLowerCase()} request for arrangement: ${text} Your rental is unchanged until the team confirms the actual update and any settlement separately.`
        : `The team declined your ${labels[request.kind].toLowerCase()} request: ${text} Your rental is unchanged. Reply here if you would like to discuss another option.`;
    const messageId = await postRentalMessage(ctx, { accountId: request.accountId, bookingId, sender: "system",
      text: responseText,
      meta: { type: "rental_change_decision", changeRequestId: id, requestMessageId: request.messageId, decision, requestKind: request.kind, outcome: closeApprovedUnappliedRequest ? "closed" : decision } });
    await ctx.db.patch(id, { status: decision, decisionNote: text, decidedAt: Date.now(), decisionMessageId: messageId });
    return { ok: true, status: decision, messageId };
  },
});

/** Read the exact approved request for the server-side approve-and-apply action. */
export const approvedExecutionContext = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings"), id: v.id("rental_change_requests") },
  handler: async (ctx, { token, bookingId, id }) => {
    if (!checkAdminToken(token)) throw Error("unauthorized");
    const request = await ctx.db.get(id);
    const booking = await ctx.db.get(bookingId);
    const account = request ? await ctx.db.get(request.accountId) : null;
    if (!request || !booking || request.bookingId !== bookingId || !await rentalOwnedByAccount(ctx, booking, account)) return null;
    if (request.status !== "approved") throw Error("Approve this renter request before applying it.");
    return {
      kind: request.kind,
      status: request.status,
      execution: request.execution,
      requestId: request.requestId,
      requestedStart: request.requestedStart,
      requestedEnd: request.requestedEnd,
      requestedSnapshot: request.requestedSnapshot,
      requestedHandover: request.requestedHandover,
      cancellationKindAtRequest: request.cancellationKindAtRequest,
      cancellationTermsVersion: request.cancellationTermsVersion,
      cancellationChoice: request.cancellationChoice,
      decisionNote: request.decisionNote,
    };
  },
});

/** One explicit admin approval applies a structured request through the existing guarded operation. */
export const approveAndApply = action({
  args: { token: v.string(), bookingId: v.id("bookings"), id: v.id("rental_change_requests"), note: v.string() },
  handler: async (ctx, args): Promise<{ status: "applied" | "processing" | "needs_review"; detail?: string }> => {
    const note = args.note.trim();
    if (note.length < 5 || note.length > 1000) throw Error("Record a reply in 5–1000 characters.");
    await ctx.runMutation(api.rentalRequests.review, { ...args, decision: "approved", note });
    const contextArgs = { token: args.token, bookingId: args.bookingId, id: args.id };
    const request: any = await ctx.runQuery(internal.rentalRequests.approvedExecutionContext, contextArgs);
    if (!request) throw Error("This approved request is not available for the selected rental.");
    if (request.execution?.status === "applied") return { status: "applied", detail: request.execution.detail };

    if (request.kind === "refund") return { status: "needs_review", detail: "Refund request approved for follow-up. No money was moved; use the separate refund control only after reviewing the payment and accepted terms." };
    if (request.kind === "dates") {
      if (request.requestedStart === undefined || request.requestedEnd === undefined || !request.requestedSnapshot)
        throw Error("This older date request needs a fresh availability review before it can be applied.");
      const result = await ctx.runMutation(api.rentalOperations.reschedule, {
        token: args.token,
        bookingId: args.bookingId,
        changeRequestId: args.id,
        start: request.requestedStart,
        reason: note,
        expectedSnapshot: request.requestedSnapshot,
      });
      if (result && "status" in result) {
        if (result.status === "pending") return { status: "processing", detail: "Waiting for Rental Manager to confirm stock for the requested dates." };
        if (result.status === "needs_review") return { status: "needs_review", detail: "Open the saved date change to review the Rental Manager receipt." };
      }
    } else if (request.kind === "handover") {
      const proposal = request.requestedHandover;
      if (!request.requestId || !request.requestedSnapshot || !proposal)
        throw Error("This older time request needs a fresh availability review before it can be applied.");
      await ctx.runMutation(api.rentalOperations.changeHandoverTimes, {
        token: args.token,
        bookingId: args.bookingId,
        requestId: request.requestId,
        changeRequestId: args.id,
        lineIndexes: proposal.lineIndexes,
        kind: proposal.kind,
        time: proposal.time,
        expectedSnapshot: request.requestedSnapshot,
        reason: note,
      });
    } else if (request.kind === "cancel") {
      // Older free-text requests do not carry the accepted terms snapshot or the renter's
      // required settlement choice, so they keep the explicit recovery/clarification path.
      if (!request.cancellationKindAtRequest || !request.cancellationTermsVersion)
        throw Error("This older cancellation request needs a fresh terms review before it can be applied.");
      try {
        await ctx.runAction(api.checkout.cancelByAdmin, {
          token: args.token,
          bookingId: args.bookingId,
          changeRequestId: args.id,
          expectedCancellationKind: request.cancellationKindAtRequest,
          ...(request.cancellationChoice ? { customerChoice: request.cancellationChoice } : {}),
          reason: note,
        });
      } catch (error: any) {
        if (error?.data?.code === "CANCELLATION_PENDING") return { status: "processing", detail: "Cancellation settlement is processing. Check Stripe for any required approval; the refund is not yet confirmed." };
        if (error?.data?.code === "CANCELLATION_REVIEW") return { status: "needs_review", detail: error.data.message };
        throw error;
      }
    } else {
      return { status: "needs_review", detail: request.kind === "delivery"
        ? "Delivery request approved. Send a delivery quote; the rental changes only after the renter accepts the terms and payment is confirmed."
        : "Equipment request approved. Send a kit-change quote; the rental changes only after the renter accepts the quoted change and any settlement is completed." };
    }

    const after: any = await ctx.runQuery(internal.rentalRequests.approvedExecutionContext, contextArgs);
    if (after?.execution?.status === "applied") return { status: "applied", detail: after.execution.detail };
    if (after?.execution?.status === "processing") return { status: "processing", detail: "The approved change is processing and will update here when complete." };
    if (request.kind === "cancel") return { status: "processing", detail: "Cancellation settlement is processing. Check Stripe for any required approval; the refund is not yet confirmed." };
    throw Error("Approval was saved, but the booking change was not applied. Retry from the saved request after checking availability.");
  },
});

export const context = query({
  args: { token: v.string(), bookingId: v.id("bookings"), refreshKey: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId }) => {
    const a = await accountForToken(ctx, token, true);
    if (!a) return null;
    const b = await ownedBooking(ctx, a, bookingId);
    const capabilities = await rentalRequestCapabilities(ctx, b);
    const items = await Promise.all(b.lineItems.map(async (line: { listingId: Id<"listings">; title: string; start: number; end: number; qty: number; pickupTime?: string | null; returnTime?: string | null }, index: number) => {
      const imageSources = listingRentalImages(await ctx.db.get(line.listingId));
      return { index, listingId: line.listingId, title: displayListingTitle(line.title), start: line.start, end: line.end, qty: line.qty, pickupTime: line.pickupTime ?? undefined, returnTime: line.returnTime ?? undefined, selectionKey: await publicItemSelectionKey(line), imageSources, heroImage: imageSources[0] ?? null };
    }));
    return { start: Math.min(...b.lineItems.map((l: { start: number }) => l.start)), end: Math.max(...b.lineItems.map((l: { end: number }) => l.end)),
      items,
      ...capabilities,
      canPrepareKitQuote: capabilities.canRequestKitChange && rentalItemSwapFeatureReady(),
      cancellationKind: bookingCancelKindOrNull(b, Date.now()), cancellationFullRefundDays: cancellationDaysForBooking(b),
      cancellationTermsVersion: b.agreementDocs?.find((d: { kind: string; version: string }) => d.kind === "cancellation")?.version ?? "2026-10-v10",
      selfService: process.env.CUSTOMER_BOOKING_ACTIONS === "true" };

  },
});

/** Requests reach a human; they never mutate dates, prices or payments. */
export const customerReceipt = query({
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string() },
  handler: async (ctx, { token, bookingId, requestId }) => {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) return null;
    const account = await accountForToken(ctx, token, true);
    if (!account) return null;
    await ownedBooking(ctx, account, bookingId);
    const receipt = await ctx.db.query("rental_change_requests").withIndex("by_request", q => q.eq("requestId", requestId)).first();
    return receipt && receipt.accountId === account._id && receipt.bookingId === bookingId ? { messageId: receipt.messageId } : null;
  },
});

export const submit = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), requestId: v.string(),
    kind: v.union(v.literal("dates"), v.literal("items"), v.literal("extension"), v.literal("cancel"), v.literal("handover"), v.literal("refund"), v.literal("delivery")), detail: v.string(),
    proposedStart: v.optional(v.number()),
    displayedDatePreview: v.optional(v.object({ end: v.number(), snapshot: v.string() })),
    itemLineIndexes: v.optional(v.array(v.number())),
    expectedItemKeys: v.optional(v.array(v.string())),
    requestedAlternativeListingId: v.optional(v.id("listings")),
    requestedAlternativeMessageId: v.optional(v.id("messages")),
    handoverKind: v.optional(v.union(v.literal("pickup"), v.literal("return"))),
    handoverTime: v.optional(v.string()),
    handoverLineIndexes: v.optional(v.array(v.number())),
    displayedHandoverSnapshot: v.optional(v.string()),
    cancellationChoice: v.optional(v.union(v.literal("refund"), v.literal("credit"))),
    displayedCancellationKind: v.optional(v.union(v.literal("full_refund"), v.literal("store_credit"), v.literal("no_refund"))),
    displayedCancellationVersion: v.optional(v.string()),
    creditOfferId: v.optional(v.id("rental_credit_offers")),
    deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"), v.literal("collection_only"))) },
  handler: async (ctx, { token, bookingId, requestId, kind, detail, proposedStart, displayedDatePreview, itemLineIndexes, expectedItemKeys, requestedAlternativeListingId, requestedAlternativeMessageId, handoverKind, handoverTime, handoverLineIndexes, displayedHandoverSnapshot, cancellationChoice, displayedCancellationKind, displayedCancellationVersion, creditOfferId, deliveryLegs }) => {
    const a = await accountForToken(ctx, token, true);
    if (!a) throw Error("Please sign in.");
    const b = await ownedBooking(ctx, a, bookingId);
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error("Invalid request.");
    const previous = await ctx.db.query("rental_change_requests").withIndex("by_request", q => q.eq("requestId", requestId)).first();
    if (previous) {
      if (previous.accountId !== a._id || previous.bookingId !== bookingId || previous.kind !== kind || previous.detail !== detail.trim() || previous.cancellationChoice !== cancellationChoice || (displayedCancellationKind !== undefined && previous.cancellationKindAtRequest !== displayedCancellationKind) || (displayedCancellationVersion !== undefined && previous.cancellationTermsVersion !== displayedCancellationVersion) || previous.creditOfferId !== creditOfferId || previous.requestedStart !== proposedStart || previous.requestedDeliveryLegs !== deliveryLegs || JSON.stringify(previous.requestedItems?.lineIndexes ?? null) !== JSON.stringify(itemLineIndexes ? [...itemLineIndexes].sort((left, right) => left - right) : null) || previous.requestedHandover?.kind !== handoverKind || previous.requestedHandover?.time !== handoverTime || JSON.stringify(previous.requestedHandover?.lineIndexes ?? null) !== JSON.stringify(handoverLineIndexes ? [...handoverLineIndexes].sort((left, right) => left - right) : null)) throw Error("Request belongs to a different change.");
      if (displayedDatePreview && (kind !== "dates" || previous.requestedSnapshot !== displayedDatePreview.snapshot || previous.requestedEnd !== displayedDatePreview.end))
        throw Error("Request belongs to a different change.");
      if (displayedHandoverSnapshot !== undefined && (kind !== "handover" || previous.requestedSnapshot !== displayedHandoverSnapshot))
        throw Error("Request belongs to a different change.");
      if (JSON.stringify(previous.expectedItemKeys ?? null) !== JSON.stringify(expectedItemKeys ?? null)) throw Error("Request belongs to a different change.");
      if (previous.requestedAlternativeListingId !== requestedAlternativeListingId || previous.requestedAlternativeMessageId !== requestedAlternativeMessageId) throw Error("Request belongs to a different change.");
      return { ok: true, messageId: previous.messageId };
    }
    if (creditOfferId !== undefined && kind !== "cancel") throw Error("A credit offer can only be linked to a cancellation request.");
    if (["cancelled", "declined", "expired"].includes(b.status) || b.status === "returned" && kind !== "refund") throw Error("This rental has finished. Please message the team instead.");
    const paidPendingDiditCancellation = kind === "cancel" && await paidPendingDiditCancellationReady(ctx, b);
    const paidRefundReview = kind === "refund" && await paidRefundReviewReady(ctx, b);
    const paidPendingDateRequest = kind === "dates" && paidPendingVerificationDateRequestAllowed(b);
    if (!paidPendingDateRequest && !paidPendingDiditCancellation && !paidRefundReview && !(kind === "handover" && handoverKind === "return" && activeReturnTimeRequestReady(b))) await assertRenterRentalActionReadyWithSource(ctx,b);
    if (kind === "extension") throw Error("Use the extension panel to check availability and request a priced extension.");
    if (kind === "delivery" && !rentalDeliveryRequestRouteAvailable(b, deliveryLegs)) throw Error("Delivery quotes are available for verified, confirmed pickup rentals. Choose one-way or return delivery and request again.");
    if (kind !== "delivery" && deliveryLegs !== undefined) throw Error("Delivery legs are only valid for a delivery request.");
    if (kind === "items" && b.status !== "confirmed") throw Error("Kit changes can only be requested before pickup. Message the team here about an in-rental replacement.");
    if (kind === "items" && (!itemLineIndexes || !itemLineIndexes.length || new Set(itemLineIndexes).size !== itemLineIndexes.length || itemLineIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= b.lineItems.length))) throw Error("Choose one or more items from this rental.");
    if (kind === "items" && JSON.stringify(await Promise.all([...itemLineIndexes!].sort((left, right) => left - right).map(index => publicItemSelectionKey(b.lineItems[index])))) !== JSON.stringify(expectedItemKeys ?? null)) throw Error("Your booked items changed. Review your selection and try again.");
    if (kind === "items") assertUnambiguousLineSelection(b.lineItems, itemLineIndexes!);
    if (requestedAlternativeListingId || requestedAlternativeMessageId) {
      if (kind !== "items" || !requestedAlternativeListingId || !requestedAlternativeMessageId) throw Error("Choose an alternative from this rental conversation.");
      const source = await ctx.db.get(requestedAlternativeMessageId);
      const listing = await ctx.db.get(requestedAlternativeListingId);
      if (!source || source.accountId !== a._id || source.bookingId !== bookingId || source.sender !== "bot" || !Array.isArray(source.meta?.catalogueItems) || !source.meta.catalogueItems.some((item: any) => item.listingId === requestedAlternativeListingId) || !listing?.active || listing.suppressed || listing.marketingOnly) {
        throw new ConvexError({ code: "KIT_ALTERNATIVE_UNAVAILABLE", message: "The suggested replacement is no longer available." });
      }
    }
    if (kind !== "items" && kind !== "handover" && expectedItemKeys !== undefined) throw Error("Item snapshots are only valid for item or time-change requests.");
    if (kind !== "items" && itemLineIndexes !== undefined) throw Error("Item selections are only valid for a kit-change request.");
    const requestedItems = kind === "items" && itemLineIndexes ? {
      lineIndexes: [...new Set(itemLineIndexes)].sort((left, right) => left - right),
      selections: [...new Set(itemLineIndexes)].sort((left, right) => left - right).map(originalIndex => {
        const line = b.lineItems[originalIndex];
        return {
          originalIndex, listingId: line.listingId, title: line.title, qty: line.qty, snapshotKey: itemSelectionKey(line),
          start: line.start, end: line.end, lineTotal: line.lineTotal,
          ...(line.dailyRate !== undefined ? { dailyRate: line.dailyRate } : {}),
          ...(line.pickupTime !== undefined ? { pickupTime: line.pickupTime } : {}),
          ...(line.returnTime !== undefined ? { returnTime: line.returnTime } : {}),
        };
      }),
    } : undefined;
    if (creditOfferId !== undefined) {
      const offer = await ctx.db.get(creditOfferId);
      if (!offer || offer.accountId !== a._id || offer.bookingId !== bookingId || offer.status !== "offered") throw Error("This credit option is unavailable for this rental.");
      assertCreditOffer(offer, b);
    }
    if (!( ["confirmed", "active"].includes(b.status) || paidPendingDiditCancellation || paidRefundReview || paidPendingDateRequest)) throw Error("This rental has finished. Please message the team instead.");
    if (kind === "refund" && !paidRefundReview) throw Error("A refund review request is only available for a paid, confirmed rental.");
    if (kind === "cancel" && b.status === "active") throw Error("This rental has started. Ask the team about an early return instead.");
    if (kind !== "cancel" && cancellationChoice !== undefined) throw Error("A cancellation settlement choice is only valid for a cancellation request.");
    if (hasBlockingRentalOperation(b, kind === "refund" && await completedCleanReturnForRefund(ctx, b))) throw Error("Finish the active rental operation before sending another request.");
    const text = detail.trim();
    if (text.length < 5 || text.length > 1000) throw Error("Describe your request in 5–1000 characters.");
    const structuredDelivery = kind === "delivery" && /^Delivery address:/i.test(text);
    const deliveryDetails = structuredDelivery ? /^Delivery address:\s*([\s\S]+)\nPostcode:\s*([^\n]+)$/i.exec(text) : null;
    const deliveryPostcode = deliveryDetails ? normalizeDeliveryPostcode(deliveryDetails[2]) : "";
    if (structuredDelivery && (!deliveryDetails || deliveryDetails[1].trim().length < 5 || !deliveryPostcode || deliveryAddressHasConflictingPostcode(deliveryDetails[1], deliveryPostcode)))
      throw Error("Enter a valid delivery address and matching UK postcode.");
    if (kind === "dates" && (!(b.status === "confirmed" || paidPendingDateRequest) || !Number.isSafeInteger(proposedStart))) throw Error("Choose a new collection date and wait for the live availability check.");
    if (kind !== "dates" && (proposedStart !== undefined || displayedDatePreview !== undefined)) throw Error("A collection date and its preview are only valid for a date-change request.");
    if (kind !== "handover" && (handoverKind !== undefined || handoverTime !== undefined || handoverLineIndexes !== undefined || displayedHandoverSnapshot !== undefined)) throw Error("Handover details are only valid for a pickup or return-time request.");
    if (kind === "handover" && (!handoverKind || !handoverTime || !handoverLineIndexes)) throw Error("Choose pickup or return, the items affected, and a new time.");
    if (kind === "handover" && handoverKind === "pickup" && b.status !== "confirmed") throw Error("Pickup time can only change before collection. Ask the team about return time instead.");
    const proposedHandover = kind === "handover" ? {
      lineIndexes: [...new Set(handoverLineIndexes!)].sort((left, right) => left - right),
      kind: handoverKind!,
      time: handoverTime!,
    } : undefined;
    if (proposedHandover && (proposedHandover.lineIndexes.length !== handoverLineIndexes!.length || !proposedHandover.lineIndexes.length || proposedHandover.lineIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= b.lineItems.length))) throw Error("Choose one or more items from this rental.");
    if (proposedHandover) assertUnambiguousLineSelection(b.lineItems, proposedHandover.lineIndexes);
    if (proposedHandover && !await itemSelectionMatches(b.lineItems, proposedHandover.lineIndexes, expectedItemKeys)) throw Error("Your booked items changed. Review your selection and try again.");
    if (kind === "handover" && proposedHandover) {
      const effectiveLines = bookingStockLines(b);
      if (proposedHandover.lineIndexes.every(index => (handoverKind === "pickup" ? effectiveLines[index].pickupTime : effectiveLines[index].returnTime) === handoverTime)) throw Error("Choose a new time for at least one selected item.");
    }
    let dateProposal: { start: number; end: number; snapshot: string } | undefined;
    if (kind === "dates") {
      const preview = await ctx.runQuery(api.rentalOperations.renterReschedulePreview, { token, bookingId, start: proposedStart!, reason: text });
      if (preview.ok !== true || typeof preview.start !== "number" || typeof preview.end !== "number" || typeof preview.controlsSnapshot !== "string") throw Error(preview.reason ?? "Those dates are not currently available.");
      if (!displayedDatePreview || preview.start !== proposedStart || preview.end !== displayedDatePreview.end || preview.controlsSnapshot !== displayedDatePreview.snapshot) {
        throw new ConvexError({ code: "DATE_PREVIEW_CHANGED", message: "The rental dates changed. Choose a start date and review the new return date." });
      }
      dateProposal = { start: preview.start, end: preview.end, snapshot: preview.controlsSnapshot };
    }
    let handoverSnapshot: string | undefined;
    if (proposedHandover) {
      const preview = await ctx.runQuery(api.rentalOperations.renterHandoverPreview, { token, bookingId, ...proposedHandover, reason: text });
      if (preview.ok !== true || typeof preview.controlsSnapshot !== "string" || !preview.controlsSnapshot ||
        preview.kind !== proposedHandover.kind || preview.time !== proposedHandover.time ||
        JSON.stringify(preview.lineIndexes) !== JSON.stringify(proposedHandover.lineIndexes) || preview.controlsSnapshot !== displayedHandoverSnapshot) {
        throw new ConvexError({
          code: "HANDOVER_PREVIEW_CHANGED",
          message: "The time or availability changed. Review the current handover check before sending your request.",
        });
      }
      handoverSnapshot = preview.controlsSnapshot;
    }
    const createdAt = Date.now();
    const cancellationTermsVersion = kind === "cancel" ? b.agreementDocs?.find((d: { kind: string; version: string }) => d.kind === "cancellation")?.version ?? "2026-10-v10" : undefined;
    const cancellationKindAtRequest = kind === "cancel" && ["confirmed", "pending_verification"].includes(b.status) ? bookingCancelKind(b, createdAt) : undefined;
    if (kind === "cancel" && ["confirmed", "pending_verification"].includes(b.status) &&
        (displayedCancellationKind !== cancellationKindAtRequest || displayedCancellationVersion !== cancellationTermsVersion)) {
      throw new ConvexError({
        code: "CANCELLATION_OPTIONS_CHANGED",
        message: "Cancellation options changed or need a refresh. Review the current terms and outcome before requesting cancellation.",
      });
    }
    if (kind !== "cancel" && (displayedCancellationKind !== undefined || displayedCancellationVersion !== undefined)) throw Error("Cancellation details are only valid for a cancellation request.");
    if (isNoRefundWithin48HoursCancellationVersion(cancellationTermsVersion) && ["confirmed", "pending_verification"].includes(b.status)) {
      if (cancellationKindAtRequest === "full_refund" && !cancellationChoice) throw Error("Choose a full refund or 100% account credit before sending this cancellation request.");
      if (cancellationKindAtRequest !== "full_refund" && cancellationChoice) throw Error("The accepted terms allow only the stated cancellation outcome at this time.");
    } else if (cancellationChoice !== undefined) {
      throw Error("A settlement choice is not available under the terms accepted for this rental.");
    }
    const recent = await ctx.db.query("rental_change_requests").withIndex("by_account", q => q.eq("accountId", a._id)).order("desc").take(10);
    if (recent.filter(r => r.createdAt > Date.now() - 60000).length >= 3) throw Error("Please wait a minute before sending another request.");
    const requestSummary = await bookingRequestSummary(ctx, bookingId);
    if (!requestSummary.ready) throw Error("This rental has a long request history. Ask the team to review the earlier requests before sending another change.");
    if (requestSummary.any)
      throw Error("A change request is already awaiting the team. Wait for the decision before sending another.");
    await startRentalRequestHandoff(ctx,a._id,bookingId);
    const label = labels[kind];
    const timingBasis = cancellationTimingBasis(cancellationKindAtRequest, cancellationTermsVersion);
    const cancellationSummary = timingBasis
      ? `\nCancellation terms at request: ${timingBasis}. ${cancellationKindAtRequest === "full_refund"
        ? `Renter chose ${cancellationChoice === "credit" ? "100% account credit" : "a refund to the original payment method with any used account credit restored"}.`
        : cancellationKindAtRequest === "store_credit"
          ? "Account credit only."
          : "No rental refund and no account credit."}`
      : cancellationKindAtRequest === "full_refund"
      ? "\nCancellation terms at request: Full refund under the accepted terms."
      : cancellationKindAtRequest === "store_credit"
        ? "\nCancellation terms at request: Account credit only under the accepted terms."
        : cancellationKindAtRequest === "no_refund"
          ? "\nCancellation terms at request: No rental refund or account credit under the accepted terms."
          : "";
    const itemChangeLines = requestedItems ? bookingStockLines<Doc<"bookings">["lineItems"][number]>(b).filter((_, index) => requestedItems.lineIndexes.includes(index)) : [];
    const itemChangeSummary = itemChangeLines.length ? ` Selected items: ${itemChangeLines.map(line => { const returnDate = new Date(line.end); const returnDetails = Number.isFinite(returnDate.getTime()) ? `booked return ${new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(returnDate)}${line.returnTime ? ` at ${line.returnTime}` : " at the scheduled time"}` : "return date unavailable; ask the team to confirm"; return `${line.qty}× ${displayListingTitle(line.title)} (${returnDetails})`; }).join(", ")}. Keep the current kit and original return times until the change completes.` : "";
    const kitRequest = itemChangeLines.length ? {
      detail: text,
      count: itemChangeLines.length,
      items: await Promise.all(itemChangeLines.slice(0, 8).map(async line => ({
        title: displayListingTitle(line.title) || "Rental item",
        qty: line.qty,
        end: line.end,
        returnTime: line.returnTime ?? null,
        imageSources: listingRentalImages(await ctx.db.get(line.listingId)).slice(0, 3),
      }))),
    } : undefined;
    const dateSummary = dateProposal ? ` All items requested to move together to ${new Date(dateProposal.start).toISOString().slice(0, 10)}; estimated return date ${new Date(dateProposal.end).toISOString().slice(0, 10)}.` : "";
    const handoverSummary = proposedHandover ? ` ${proposedHandover.kind === "pickup" ? "Pickup" : "Return"} time requested: ${proposedHandover.time} for ${proposedHandover.lineIndexes.map(index => `${b.lineItems[index].qty}× ${displayListingTitle(b.lineItems[index].title)}`).join(", ")}.` : "";
    const deliveryDetailsIncluded = !!deliveryDetails;
    const deliverySummary = deliveryLegs ? ` Requested service: ${deliveryLegs === "one_way" ? "one-way delivery with return in person at Trafalgar Square" : deliveryLegs === "collection_only" ? "courier collection of the existing one-way delivery" : "delivery and courier collection"}.${deliveryDetailsIncluded ? "" : " Please share your delivery address and postcode in this chat so the team can prepare a quote."}` : "";
    const requestText = `${label} request: ${text}${itemChangeSummary}${dateSummary}${handoverSummary}${deliverySummary}${cancellationSummary}`;
    const messageId = await postRentalMessage(ctx, { accountId: a._id, bookingId, sender: "renter", text: requestText, meta: { type: "rental_change_request", kind, requestedStage: b.status, ...(requestedItems ? { requestedItems: { lineIndexes: requestedItems.lineIndexes }, kitRequest } : {}), ...(dateProposal ? { requestedStart: dateProposal.start, requestedEnd: dateProposal.end } : {}), ...(proposedHandover ? { requestedHandover: proposedHandover } : {}), ...(deliveryLegs ? { requestedDeliveryLegs: deliveryLegs } : {}), ...(cancellationKindAtRequest ? { cancellationKindAtRequest } : {}), ...(cancellationTermsVersion ? { cancellationTermsVersion } : {}), ...(cancellationChoice ? { cancellationChoice } : {}), ...(creditOfferId ? { creditOfferId } : {}) } });
    await ctx.db.insert("rental_change_requests", { requestId, accountId: a._id, bookingId, kind, detail: text, messageId, createdAt, ...(expectedItemKeys ? { expectedItemKeys } : {}), ...(requestedAlternativeListingId && requestedAlternativeMessageId ? { requestedAlternativeListingId, requestedAlternativeMessageId } : {}), ...(requestedItems ? { requestedItems } : {}), ...(dateProposal ? { requestedStart: dateProposal.start, requestedEnd: dateProposal.end, requestedSnapshot: dateProposal.snapshot } : {}), ...(proposedHandover ? { requestedHandover: proposedHandover, requestedHandoverItems: proposedHandover.lineIndexes.map(index => ({ title: b.lineItems[index].title, qty: b.lineItems[index].qty })), requestedSnapshot: handoverSnapshot } : {}), ...(deliveryLegs ? { requestedDeliveryLegs: deliveryLegs } : {}), ...(cancellationKindAtRequest ? { cancellationKindAtRequest } : {}), ...(cancellationTermsVersion ? { cancellationTermsVersion } : {}), ...(cancellationChoice ? { cancellationChoice } : {}), ...(creditOfferId ? { creditOfferId } : {}), status: "pending" });
    return { ok: true, messageId };
  },
});

import { projectItemHandover } from "./lib/projectItemHandover";
/**
 * Read-only feed of the storefront's OWN bookings for the upstream Rental
 * Manager (RMv2) to ingest as a "DB Cinema Web" profile (2026-06-25).
 *
 * RMv2 already syncs Hygglo availability DOWN into our `reservations`
 * (source="hygglo"); this is the reverse — it lets RMv2 pull our paid website
 * bookings UP so they show as ongoing rentals + availability + revenue there.
 *
 * Token-guarded (same ADMIN_TOKEN as bookings:adminList). Each booking's line
 * items are decomposed to the physical Hygglo product IDs (via
 * listings.components → inventory_units.hyggloProductId) so RMv2 can map them to
 * its own canonical items and unify availability against the shared stock.
 */
import { query, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { inspectRecoveryEvidence } from "./stockRecoveryEvidence";
import { Doc } from "./_generated/dataModel";
import { checkAdminToken } from "./adminAuth";
import { paginationOptsValidator } from "convex/server";
import { accountForRental } from "./lib/rentalAccount";
import { assertVerificationArchive } from "./verificationArchive";
import { requiresDroneLicence, droneLicenceStatusForRental } from "./lib/droneVerification";
import { securityReady, verificationValidUntil } from "../shared/verificationProgress";
import { stockWindow } from "./lib/stockWindows";
import { bookingStockLines } from "../shared/rentalWindow";
import { swapAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { bookingRentalCashLedger, bookingRentalRevenueBreakdown } from "./lib/rentalRevenue";
import { rentalCashTiming } from "./lib/rentalCashTiming";
import { TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "./lib/pickupLocation";
import { listingRentalImages } from "./lib/catalogImages";
import { bookingVerificationProvenance, checkoutLocalStockNeedsReview, managerFinancialStockReview, isPaidPendingVerificationBooking, paidPendingVerificationTimestampInvalid, renterRentalActionReady } from "../shared/renterRentalActionGate";
import { bookingClaimItems } from "./lib/bookingStockClaim";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { readAgreementSnapshot } from "../shared/rentalAgreement";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { postcodeFromAddress } from "../shared/deliveryPostcode";

const PAID_STATUSES = new Set(["confirmed", "active", "returned"]);
function formatDeliveryPostcode(address: string) {
  const postcode = postcodeFromAddress(address);
  return postcode ? `${postcode.slice(0, -3)} ${postcode.slice(-3)}` : null;
}

/**
 * Map ONE booking doc into the `SiteBooking` shape RMv2 ingests.
 *
 * Extracted from `forRmv2Sync`'s `.map()` body (2026-08-18) so the same
 * projection backs both the bulk feed (cron fallback) and the single-booking
 * webhook push (`forRmv2SyncOne` → rmv2_webhook:push). Keeping ONE mapper is
 * what guarantees the webhook and the poll can never disagree about a booking.
 *
 * Pure: all related docs are passed in via lookup maps, so the caller decides
 * whether to bulk-collect the tables or fetch just this booking's relations.
 */
export function mapBookingForSync(
  b: Doc<"bookings">,
  listingById: Map<string, Doc<"listings">>,
  unitById: Map<string, Doc<"inventory_units">>,
  custById: Map<string, Doc<"customers">>,
  reservations?: Doc<"reservations">[],
  damageCases?: Doc<"rental_damage_cases">[],
  verificationReadiness?: {archiveReady: boolean; sourceReady?: boolean; requiresDroneLicence: boolean; droneLicenceStatus?: string; accountId: string | null; sessionId: string | null},
) {
  // The Rental Manager calendar shows each line as a separate rental row.
  // A listing can have multiple rows when its dates were split or extended;
  // keep each row's artwork with it so every rental row retains its listing
  // context.
  const lineItems = (b.lineItems ?? []).map((li) => {
    const listing = listingById.get(String(li.listingId));
    const listingId = String(li.listingId);
    const listingImage = listingRentalImages(listing)[0];
    const unitsOut: Array<{ hyggloProductId: number; qty: number }> = [];
    {
      for (const comp of li.physicalAllocation?.components ?? listing?.components ?? []) {
        const u = unitById.get(String(comp.inventoryUnitId));
        if (u && typeof u.hyggloProductId === "number") {
          unitsOut.push({
            hyggloProductId: u.hyggloProductId,
            qty: (comp.qty ?? 1) * (li.qty ?? 1),
          });
        }
      }
      // Fallback: a listing that carries its own hyggloProductId but no
      // component breakdown.
      if (
        unitsOut.length === 0 && !li.physicalAllocation && listing &&
        typeof (listing as { hyggloProductId?: number }).hyggloProductId === "number"
      ) {
        unitsOut.push({
          hyggloProductId: (listing as { hyggloProductId?: number }).hyggloProductId!,
          qty: li.qty ?? 1,
        });
      }
    }
    const substitution = li.physicalAllocation?.substitution;
    const substitutionLabel = substitution && typeof substitution.originalName === "string" && substitution.originalName.trim() && substitution.originalName.length <= 200 &&
      typeof substitution.replacementName === "string" && substitution.replacementName.trim() && substitution.replacementName.length <= 200
      ? `${substitution.replacementName.trim()} instead of ${substitution.originalName.trim()}` : null;
    return {
      ...(li.lineInstanceId ? {lineInstanceId: li.lineInstanceId} : {}),
      listingId: String(li.listingId),
      title: substitutionLabel ? `${li.title} · ${substitutionLabel}` : li.title,
      qty: li.qty ?? 1,
      imageUrl: listingImage ? new URL(listingImage, "https://dbcinemarentals.com").href : null,
      start: li.start,
      end: li.end,
      pickupTime:li.pickupTime===undefined?b.pickupTime??null:li.pickupTime,
      returnTime: li.returnTime === undefined ? b.returnTime ?? null : li.returnTime,
      units: unitsOut,
    };
  });

  const cust = b.customerId ? custById.get(String(b.customerId)) : undefined;
  const starts = (b.lineItems ?? []).map((li) => li.start);
  const ends = (b.lineItems ?? []).map((li) => li.end);

  // The 90-day clock governs reuse for future rentals, not the approval
  // already recorded on this paid rental. Keep the RM projection aligned with
  // the website's confirmed-rental gate; pending verification still requires
  // a current reusable pass before it can be confirmed.
  const bookingApprovalStillValid = PAID_STATUSES.has(b.status) || (verificationValidUntil(b) ?? 0) > Date.now();
  // The provider approved documents for this rental independently of whether
  // its linked account has completed the separate booking-ownership proof.
  // Never use document approval alone to authorize collection or account access.
  const documentsApproved = !!verificationReadiness && bookingVerificationProvenance(b) !== null &&
    bookingApprovalStillValid &&
    verificationReadiness.sourceReady !== false &&
    verificationReadiness.archiveReady === true &&
    (!verificationReadiness.requiresDroneLicence || verificationReadiness.droneLicenceStatus === "approved");

  const returnAt = b.actualReturnedAt;
  const returnEstimate = b.returnDecision?.returnTimeEstimate;
  const returnReceipt = b.status === "returned" && typeof returnAt === "number" &&
    Number.isSafeInteger(returnAt) && returnAt > 0 && returnAt <= Date.now() + 60_000 &&
    b.returnDecision?.actualReturnedAt === returnAt &&
    (b.pickedUpAt === undefined || b.pickedUpAt <= returnAt) &&
    (!returnEstimate || returnEstimate.source === "scheduled_return" && returnEstimate.scheduledAt === returnAt)
    ? { version: 1 as const, at: returnAt, source: returnEstimate ? "scheduled_estimate" as const : "actual" as const }
    : undefined;

  return {
    id: String(b._id),
    ...(b.stripeCheckoutSessionId ? { checkoutSessionId: b.stripeCheckoutSessionId } : {}),
    revision: b.rmv2Revision ?? 0,
    status: b.status,
    ...(returnReceipt ? { returnReceipt } : {}),
    ...(b.status === "no_handover_closed" && b.noHandoverClosureFence?.releasedAt && b.noHandoverClosureFence.evidence
      ? { noHandoverReceipt: { closureId: b.noHandoverClosureFence.decisionId, mirrorId: b.noHandoverClosureFence.evidence.managerMirrorId,
        allocationFingerprint: b.noHandoverClosureFence.evidence.allocationFingerprint } }
      : {}),
    // This timestamp is written only after the server verifies Stripe's
    // completed Checkout Session; Manager uses it with the Didit status to
    // distinguish a paid verification hold from an unpaid basket marker.
    checkoutPaidAt: typeof b.checkoutPaidAt === "number" && Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt > 0 ? b.checkoutPaidAt : null,
    // This is written only when the paid booking is actually confirmed. It
    // remains the attestation for older/confirmed reservations and is never a
    // substitute for checkoutPaidAt while Didit is still pending.
    paidConfirmedAt: typeof b.paidConfirmedAt === "number" && Number.isSafeInteger(b.paidConfirmedAt) && b.paidConfirmedAt > 0 ? b.paidConfirmedAt : null,
    // Persisted only after the Stripe Checkout Session was retrieved and verified as paid or no-payment-required.
    ...(typeof b.checkoutPaidAt === "number" && Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt > 0 && b.stripePaymentIntentId && b.stripeCheckoutSessionId &&
      (b.checkoutPaymentStatus === undefined || b.checkoutPaymentStatus === "paid") && (b.checkoutPaymentAmountPence === undefined || Number.isSafeInteger(b.checkoutPaymentAmountPence) && b.checkoutPaymentAmountPence > 0)
      ? { paymentEvidence: { status: "succeeded" as const, paymentIntentId: b.stripePaymentIntentId, paidAt: b.checkoutPaidAt } }
      : typeof b.checkoutPaidAt === "number" && Number.isSafeInteger(b.checkoutPaidAt) && b.checkoutPaidAt > 0 && b.stripeCheckoutSessionId &&
        !b.stripePaymentIntentId && b.checkoutPaymentStatus === "no_payment_required" && b.checkoutPaymentAmountPence === 0
        ? { paymentEvidence: { status: "no_payment_required" as const, checkoutSessionId: b.stripeCheckoutSessionId, paidAt: b.checkoutPaidAt } }
        : {}),
    verification: {
      version: 1,
      provider: b.verificationProvider ?? "stripe",
      status: b.idVerifyStatus ?? "required",
      checks: b.verificationChecks ?? {identity:"waiting",selfie:"waiting",address:"waiting"},
      accountId: verificationReadiness?.accountId ?? null,
      sessionId: verificationReadiness?.sessionId ?? null,
      updatedAt: b.verificationUpdatedAt ?? null,
      securityReady: securityReady(b) && (!(b.depositHoldAmount ?? 0) || (b.depositHoldExpiresAt ?? 0) > Date.now()),
      archiveReady: verificationReadiness?.archiveReady ?? false,
      requiresDroneLicence: verificationReadiness?.requiresDroneLicence ?? true,
      droneLicenceStatus: verificationReadiness?.droneLicenceStatus ?? b.droneLicenceStatus ?? "required",
      documentsApproved,
      // This projection supplies the evidence Manager needs to convert the
      // claim. Customer handover stays gated until the returned receipt.
      approved: !!verificationReadiness?.accountId && documentsApproved && renterRentalActionReady({ ...b, checkoutSubstitutionStockPending: undefined }) && securityReady(b) &&
        (!(b.depositHoldAmount ?? 0) || (b.depositHoldExpiresAt ?? 0) > Date.now()),
    },
    ...(b.checkoutSubstitutionStockPending ? { checkoutSubstitutionStockPending: true } : {}),
    customerName: cust?.name ?? b.guestName ?? null,
    customerEmail: cust?.email ?? b.guestEmail ?? null,
    fulfilment: b.fulfilment,
    deliveryLegs: b.fulfilment === "delivery" ? b.deliveryLegs ?? null : null,
    deliveryAddress: b.fulfilment === "delivery" ? b.address?.trim() || null : null,
    deliveryPostcode: b.fulfilment === "delivery" && b.address ? formatDeliveryPostcode(b.address) : null,
    pickupAddress: TRAFALGAR_PICKUP_ADDRESS,
    pickupInstructions: TRAFALGAR_PICKUP_INSTRUCTIONS,
    pickupTime: b.pickupTime ?? null,
    returnTime: b.returnTime ?? null,
    start: starts.length ? Math.min(...starts) : b._creationTime,
    end: ends.length ? Math.max(...ends) : b._creationTime,
    subtotal: b.subtotal ?? 0,
    discount: b.discount ?? 0,
    deliveryFee: b.deliveryFee ?? 0,
    depositAmount: b.depositAmount ?? 0,
    total: b.total ?? 0,
    currency: b.currency ?? "GBP",
    createdAt: b._creationTime,
    lineItems,
    ...(damageCases ? { damageCases: damageCases.map(c => ({
      id: String(c._id), itemKey: c.itemKey, title: c.title, details: c.details,
      status: c.status, openedAt: c.openedAt, closedAt: c.closedAt ?? null,
      resolution: c.resolution ?? null, customerAccountId: c.accountId ? String(c.accountId) : null,
      rmv2ItemId: c.inventoryUnitId ? unitById.get(String(c.inventoryUnitId))?.rmv2ItemId ?? null : null,
    })) } : {}),
    // This ledger was allocated at confirmation/change time. Catalogue edits
    // must not re-decompose a booked kit or extend all components to one period.
    ...(b.status === "pending_verification" || reservations?.length ? { physicalReservations: (reservations ?? [])
      .filter(r => r.source === "site" && (["confirmed", "active", "returned"].includes(r.status) ||
        isPaidPendingVerificationBooking(b) &&
        r.status === "hold" && !r.extensionRequestId && !r.externalRef))
      .map(r => {
        const unit = unitById.get(String(r.inventoryUnitId));
        const exportedEnd = r.end + (r.endExclusive && r.turnaroundBufferMinutes !== 60 ? 3600000 : 0);
        const matchingLines = bookingStockLines(b).filter(li => {
          if (!r.listingId || String(li.listingId) !== String(r.listingId)) return false;
          if (r.lineInstanceId && li.lineInstanceId !== r.lineInstanceId) return false;
          if (!r.endExclusive) return li.start === r.start && li.end === r.end;
          // Legacy unmarked exact rows lacked the turnaround buffer. Normalize
          // once, then compare the allocation against signed civil clocks. An
          // extension tail may begin after collection but must end exactly at
          // this line's allocation end; there is no approximate date matching.
          return [true, false].some(precise => {
            try { const w = stockWindow(li, precise); return w.end === exportedEnd && w.start <= r.start && r.start < w.end; }
            catch { return false; }
          });
        });
        const evidence = new Map(matchingLines.map(li => [JSON.stringify([li.start, li.end, li.pickupTime ?? null, li.returnTime ?? null]), li]));
        const signedLine = evidence.size === 1 ? [...evidence.values()][0] : undefined;
        // Preserve explicit unknown clocks and never select one ambiguous line.
        const pickupTime = signedLine?.pickupTime ?? null;
        const returnTime = signedLine?.returnTime ?? null;
        return { reservationId: String(r._id), inventoryUnitId: String(r.inventoryUnitId),
          ...(process.env.MANAGER_HANDOVER_PROVENANCE_FEED_ENABLED === "enabled" ? {
            reservationSource:r.source, reservationStatus:r.status,
            reservationEndExclusive:r.endExclusive===true,
            reservationTurnaroundBufferMinutes:r.turnaroundBufferMinutes ?? null,
            reservationOriginalEnd:r.end,
          } : {}),
          ...(process.env.ACTIVE_EXCHANGE_PROVISIONAL_FEED_ENABLED === "enabled" && r.status === "active" && r.externalRef?.startsWith("active-exchange:") && r.externalRef.slice(16) ? {provisionalExchangeRequestId:`exchange_${r.externalRef.slice(16)}`} : {}),
          ...(r.lineInstanceId ? {lineInstanceId: r.lineInstanceId} : {}),
          rmv2ItemId: unit?.rmv2ItemId ?? null, name: unit?.name ?? "Unmapped equipment",
          sku: unit?.sku ?? null, qty: r.qty, start: r.start, end: r.end,
          ...(r.endExclusive?{end:exportedEnd,endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60}:{}),
          pickupTime, returnTime,
          ...(signedLine ? { pickupDate: new Date(signedLine.start).toISOString().slice(0, 10), returnDate: new Date(signedLine.end).toISOString().slice(0, 10) } : {}),
          listingId: r.listingId ? String(r.listingId) : null,
          status: r.status === "hold" ? "pending_verification" : r.status, hyggloProductId: unit?.hyggloProductId ?? null };
      }) } : {}),
  };
}

export const forRmv2Sync = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) {
      return { authorized: false as const, bookings: [] };
    }

    const rows = await ctx.db.query("bookings").order("desc").take(1000);
    const paid = rows.filter((b) => !b.activeDateStockTransferId && (PAID_STATUSES.has(b.status) || isPaidPendingVerificationBooking(b) || b.status === "no_handover_closed"));

    const bookings = await Promise.all(paid.map(b => loadBookingProjection(ctx, b)));

    return { authorized: true as const, bookings };
  },
});

/**
 * Single-booking projection for the event-driven push to RMv2 (2026-08-18).
 *
 * Deliberately NOT filtered by PAID_STATUSES: this is event-driven, so RMv2
 * must also hear about `cancelled` (to retire the reservation) and any other
 * transition. RMv2's own status map decides what is actionable — a booking
 * that never became payable (`pending_payment`) is skipped on that side.
 *
 * Fetches only THIS booking's relations rather than collecting whole tables,
 * so a push costs a handful of reads instead of a full-catalogue scan.
 */
export const forRmv2SyncOne = internalQuery({
  args: { bookingId: v.id("bookings"), deliveryLease: v.optional(v.object({ revision: v.number(), generation: v.number() })) },
  handler: async (ctx, { bookingId, deliveryLease }) => {
    const b = await ctx.db.get(bookingId);
    if (!b || b.activeDateStockTransferId || checkoutLocalStockNeedsReview(b)) return null;
    if (deliveryLease && (
      b.rmv2Revision !== deliveryLease.revision || b.rmv2SyncLeaseGeneration !== deliveryLease.generation ||
      b.rmv2SyncStatus !== "pending" || b.rmv2DeliveredRevision === deliveryLease.revision ||
      (b.rmv2SyncLeaseUntil ?? 0) <= Date.now()
    )) return null;
    const projection = await loadBookingProjection(ctx, b);
    return paidPendingVerificationTimestampInvalid(b) ? {...projection, paidPendingTimestampInvalid:true} : projection;
  },
});

export async function buildDateStockTransferBookingProjection(ctx: any, booking: Doc<"bookings">, lineItems: Doc<"bookings">["lineItems"], targetReservations: any[], revision: number, operationId: string) {
  if (!Number.isSafeInteger(revision) || revision < 1 || !operationId || targetReservations.length > 500)
    throw Error("Invalid date transfer projection.");
  const rows = targetReservations.map((reservation, index) => ({
    ...reservation,
    _id: `date-transfer:${operationId}:target:${index}`,
    bookingId: booking._id,
    source: "site" as const,
    status: reservation.status,
  }));
  return loadBookingProjection(ctx, { ...booking, lineItems, rmv2Revision: revision }, rows as any);
}

export async function loadBookingProjection(ctx: any, b: Doc<"bookings">, reservationOverride?: Doc<"reservations">[]) {
    const listingById = new Map<string, Doc<"listings">>();
    const unitById = new Map<string, Doc<"inventory_units">>();
    for (const li of b.lineItems ?? []) {
      const lKey = String(li.listingId);
      const listing = listingById.get(lKey) ?? await ctx.db.get(li.listingId);
      if (listing) listingById.set(lKey, listing);
      for (const comp of li.physicalAllocation?.components ?? listing?.components ?? []) {
        const uKey = String(comp.inventoryUnitId);
        if (unitById.has(uKey)) continue;
        const unit = await ctx.db.get(comp.inventoryUnitId);
        if (unit) unitById.set(uKey, unit);
      }
    }

    const reservations: Doc<"reservations">[] = reservationOverride ?? await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).collect();
    for (const reservation of reservations) {
      const key = String(reservation.inventoryUnitId);
      if (!unitById.has(key)) {
        const unit = await ctx.db.get(reservation.inventoryUnitId);
        if (unit) unitById.set(key, unit);
      }
    }
    const custById = new Map<string, Doc<"customers">>();
    if (b.customerId) {
      const cust = await ctx.db.get(b.customerId);
      if (cust) custById.set(String(b.customerId), cust);
    }

    const damageCases = await ctx.db.query("rental_damage_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).collect();
    for (const record of damageCases) if (record.inventoryUnitId && !unitById.has(String(record.inventoryUnitId))) {
      const unit = await ctx.db.get(record.inventoryUnitId);
      if (unit) unitById.set(String(unit._id), unit);
    }
    const itemHandover = await projectItemHandover(ctx, b);
    const booking=await withRentalRevenueProjection(ctx,b,{
      ...mapBookingForSync(b, listingById, unitById, custById, reservations, damageCases, await verificationReadiness(ctx,b)),
      ...(itemHandover ? { itemHandover } : {}),
    }, reservationOverride === undefined);
    const signed = readAgreementSnapshot(b.agreementSnapshot);
    const substituted = [...(b.lineItems ?? []), ...(signed?.particulars?.lineItems ?? [])].some((line: any) => !!line.physicalAllocation?.substitution);
    const pending = isPaidPendingVerificationBooking(b);
    if (substituted && (b.status === "confirmed" || b.status === "active" || pending)) {
      const rows = reservations.filter((row: any) => row.source === "site" && !row.extensionRequestId && !row.externalRef &&
        (["confirmed", "active"].includes(row.status) || isPaidPendingVerificationBooking(b) && row.status === "hold"));
      const currentUnits = new Set(rows.map(row => String(row.inventoryUnitId)));
      const managerStockUnits = await Promise.all((b.replacementManagerStockUnits ?? [])
        .filter(original => currentUnits.has(String(original.inventoryUnitId)))
        .map(async original => {
          const current = unitById.get(String(original.inventoryUnitId));
          const evidenceLimit = 64;
          const matches = await ctx.db.query("inventory_units").withIndex("by_rmv2ItemId", (q: any) => q.eq("rmv2ItemId", original.rmv2ItemId)).take(evidenceLimit + 1);
          const matchingInventoryUnitIds = matches.slice(0, evidenceLimit).map((match: Doc<"inventory_units">) => String(match._id)).sort();
          return {
            ...original,
            observedManagerItemId: current?.rmv2ItemId ?? null,
            matchingInventoryUnitIds,
            matchLimitExceeded: matches.length > evidenceLimit,
          };
        }));
      try {
        await assertRentalAllocation(ctx, b, rows.map((row: any) => row.status === "hold" ? { ...row, status: "confirmed" } : row));
        if (pending && b.replacementManagerStockFingerprint) await bookingClaimItems(ctx, b);
        if (managerStockUnits.some(unit => unit.observedManagerItemId !== unit.rmv2ItemId ||
            unit.matchLimitExceeded || unit.matchingInventoryUnitIds.length !== 1 || unit.matchingInventoryUnitIds[0] !== String(unit.inventoryUnitId)))
          throw Error("A reserved replacement kit's Manager stock mapping changed.");
      } catch {
        const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) :
          value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
        const evidence = JSON.stringify(canonical({
          version: "stock-review-evidence-v1", bookingId: String(b._id), revision: b.rmv2Revision ?? 0,
          status: b.status, agreementSnapshot: b.agreementSnapshot ?? null, lineItems: b.lineItems ?? [],
          checkoutPaidAt: b.checkoutPaidAt ?? null, paymentIntentId: b.stripePaymentIntentId ?? null,
          checkoutSessionId: b.stripeCheckoutSessionId ?? null,
          managerStockUnits,
          reservations: reservations.map((row: any) => JSON.stringify(canonical(row))).sort(),
        }));
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(evidence));
        const stockReviewFingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        return { ...booking, stockReconciliation: "needs_review" as const, stockReviewFingerprint };
      }
    }
    if (process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL === "true") {
      const receipts = await ctx.db.query("shared_stock_recovery_receipts").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).take(2);
      if (receipts.length > 1) throw Error("Duplicate stock recovery receipts need reconciliation.");
      const receipt = receipts[0];
      if (receipt && ["confirmed", "active"].includes(b.status)) {
        if (receipt.bookingStatus === "pending_verification" && receipt.basisFingerprint && (b.rmv2Revision ?? 0) > receipt.revision) {
          const evidence = await inspectRecoveryEvidence(ctx, { bookingId: b._id, revision: b.rmv2Revision ?? 0, quarantineGeneration: receipt.quarantineGeneration });
          if (evidence.basisFingerprint !== receipt.basisFingerprint || evidence.warningRevision !== receipt.warningRevision || evidence.warningFingerprint !== receipt.warningFingerprint)
            throw Error("Stock recovery allocation changed before Manager import.");
          return { ...booking, stockRecoveryReceipt: { version: 2, bookingId: String(b._id), bookingRevision: b.rmv2Revision ?? 0,
            priorBookingRevision: receipt.revision, priorEvidenceFingerprint: receipt.evidenceFingerprint, warningRevision: receipt.warningRevision,
            warningFingerprint: receipt.warningFingerprint, evidenceFingerprint: evidence.evidenceFingerprint, basisFingerprint: receipt.basisFingerprint,
            managerEpoch: receipt.managerEpoch, siteGeneration: receipt.quarantineGeneration, stockFingerprint: receipt.stockFingerprint } };
        }
        const evidence = await inspectRecoveryEvidence(ctx, { bookingId: b._id, revision: receipt.revision, quarantineGeneration: receipt.quarantineGeneration });
        if (evidence.evidenceFingerprint !== receipt.evidenceFingerprint || evidence.warningRevision !== receipt.warningRevision || evidence.warningFingerprint !== receipt.warningFingerprint)
          throw Error("Stock recovery evidence changed before Manager import.");
        return { ...booking, stockRecoveryReceipt: { bookingId: String(b._id), bookingRevision: receipt.revision, warningRevision: receipt.warningRevision,
          warningFingerprint: receipt.warningFingerprint, evidenceFingerprint: receipt.evidenceFingerprint, managerEpoch: receipt.managerEpoch,
          siteGeneration: receipt.quarantineGeneration, stockFingerprint: receipt.stockFingerprint } };
      }
    }
    if(!swapAuthorityAvailable() || process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL!=="true")return booking;
    // Terminal revisions retire inventory through releaseBooking. An older
    // conversion receipt must not make the Manager reject that release.
    if(b.status==="pending_verification" || b.status === "cancelled" || b.status === "returned")return booking;
    const initial=await ctx.db.query("booking_stock_claims").withIndex("by_booking",(q:any)=>q.eq("bookingId",b._id)).unique();
    if(initial?.state==="applied"&&!initial.acknowledgedAt){
      // Manager displays the booking as pending review until its archived
      // documents are approved. Keep the claim held until that revision can
      // actually convert it. Archive approval queues a new sync revision.
      if (booking.status === "confirmed" && !booking.verification.documentsApproved) return booking;
      if(!initial.windows?.length||!initial.bookingRevision||!initial.appliedAt||!initial.managerRequestId||!initial.fingerprint)throw Error("The booking stock application receipt needs reconciliation.");
      const physical=booking.physicalReservations??[];
      const saved=initial.windows.map((window:any)=>JSON.stringify([String(window.reservationId),String(window.inventoryUnitId),window.managerItemId,window.start,window.end,window.quantity,window.endExclusive,window.turnaroundBufferMinutes])).sort();
      const current=physical.map((window:any)=>JSON.stringify([window.reservationId,window.inventoryUnitId,window.rmv2ItemId,window.start,window.end,window.qty,window.endExclusive,window.turnaroundBufferMinutes])).sort();
      if(JSON.stringify(saved)!==JSON.stringify(current))throw Error("The booking stock application changed before acknowledgement.");
      return {...booking,stockApplicationReceipt:{kind:"booking_confirmation",bookingId:String(b._id),bookingRevision:initial.bookingRevision,managerRequestId:initial.managerRequestId,fingerprint:initial.fingerprint,executionKey:`booking_execution_${b._id}`,appliedAt:initial.appliedAt,windows:initial.windows.map((window:any)=>({...window,reservationId:String(window.reservationId),inventoryUnitId:String(window.inventoryUnitId)}))}};
    }
    const receipts=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_booking_delivery",(q:any)=>q.eq("bookingId",b._id).eq("deliveryState","pending").lte("bookingRevision",b.rmv2Revision??0)).take(2);
    if(receipts.length>1&&receipts[0].bookingRevision===receipts[1].bookingRevision)throw Error("The rental stock application receipt needs reconciliation.");
    const receipt=receipts[0];
    if(!receipt)return booking;
    if(receipt.bookingRevision!==(b.rmv2Revision??0)) {
      const physical=booking.physicalReservations;
      if(!physical?.length||!receipt.windows.length)return booking;
      const saved=receipt.windows.map((window:any)=>JSON.stringify([String(window.reservationId),String(window.inventoryUnitId),window.managerItemId,window.start,window.end,window.quantity,window.endExclusive,window.turnaroundBufferMinutes])).sort();
      const current=physical.map((window:any)=>JSON.stringify([window.reservationId,window.inventoryUnitId,window.rmv2ItemId,window.start,window.end,window.qty,window.endExclusive,window.turnaroundBufferMinutes])).sort();
      if(JSON.stringify(saved)!==JSON.stringify(current))return booking;
    }
    return {...booking,stockApplicationReceipt:{swapId:String(receipt.swapId),bookingId:String(receipt.bookingId),bookingRevision:receipt.bookingRevision,managerRequestId:receipt.managerRequestId,fingerprint:receipt.fingerprint,executionKey:receipt.executionKey,appliedAt:receipt.appliedAt,windows:receipt.windows.map((window:any)=>({...window,reservationId:String(window.reservationId),inventoryUnitId:String(window.inventoryUnitId)}))}};
}

async function withRentalRevenueProjection(ctx: any, booking: Doc<"bookings">, projection: any, includeCashTiming: boolean) {
  const hasSettledCheckout = booking.checkoutPaymentStatus === "paid" || booking.checkoutPaymentStatus === "no_payment_required";
  if (!PAID_STATUSES.has(booking.status) && !isPaidPendingVerificationBooking(booking) &&
      booking.status !== "no_handover_closed" && !hasSettledCheckout) return projection;
  const ledger = includeCashTiming ? await bookingRentalCashLedger(ctx, booking).catch(() => null) : null;
  const breakdown = ledger?.complete ? ledger :
    await bookingRentalRevenueBreakdown(ctx, booking).catch(() => ({ complete: false as const }));
  const timing = ledger?.complete ? rentalCashTiming(ledger) : null;
  return {
    ...projection,
    rentalRevenue: breakdown.complete
      ? { version: 1 as const, complete: true as const, currency: "GBP" as const, cashPence: breakdown.cashPence, creditPence: breakdown.creditPence }
      : { version: 1 as const, complete: false as const, currency: "GBP" as const },
    ...(timing ? { rentalCashTiming: timing } : {}),
  };
}

async function stockReviewFinancialProjection(ctx: any, booking: Doc<"bookings">) {
  if (booking.activeDateStockTransferId || !managerFinancialStockReview(booking)) return null;
  const ledger = await bookingRentalCashLedger(ctx, booking).catch(() => null);
  const breakdown = ledger?.complete ? ledger : await bookingRentalRevenueBreakdown(ctx, booking).catch(() => ({ complete: false as const }));
  const timing = ledger?.complete ? rentalCashTiming(ledger) : null;
  return { id: String(booking._id), revision: booking.rmv2Revision ?? 0, status: booking.status,
    rentalRevenue: breakdown.complete ? { version: 1 as const, complete: true as const, currency: "GBP" as const,
      cashPence: breakdown.cashPence, creditPence: breakdown.creditPence } : { version: 1 as const, complete: false as const, currency: "GBP" as const },
    ...(timing ? { rentalCashTiming: timing } : {}) };
}

export const forRmv2StockReviewFinance = internalQuery({ args: { bookingId: v.id("bookings") }, handler: async (ctx, { bookingId }) => {
  const booking = await ctx.db.get(bookingId);
  return booking ? stockReviewFinancialProjection(ctx, booking) : null;
} });

async function verificationReadiness(ctx: any, b: Doc<"bookings">) {
  let archiveReady = false;
  if (b.idVerifyStatus === "verified") { try { await assertVerificationArchive(ctx,b); archiveReady = true; } catch {} }
  const account = await accountForRental(ctx,b);
  const source = b.verificationReusedFrom ? await ctx.db.get(b.verificationReusedFrom) : b;
  const sourceReady=await rentalVerificationSourceAllowed(ctx,b);
  const sessionId=sourceReady && archiveReady ? b.verificationReusedSourceSessionId ?? source?.diditSessionId ?? null : null;
  return {archiveReady, sourceReady, droneLicenceStatus: await droneLicenceStatusForRental(ctx,b), requiresDroneLicence: await requiresDroneLicence(ctx,b), accountId: account ? String(account._id) : null, sessionId};
}

/** Explicit lifecycle records in bounded pages; absence never means cancellation. */
export const forRmv2SyncPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("unauthorized");
    if (args.paginationOpts.numItems > 100) throw Error("Sync pages are limited to 100 rentals");
    const page = await ctx.db.query("bookings").order("desc").paginate(args.paginationOpts);
    const bookings = [];
    const stockReviewFinancial = [];
    for (const booking of page.page) {
      if (booking.activeDateStockTransferId || booking.status === "pending_payment") continue;
      if (managerFinancialStockReview(booking)) {
        // This is a money-only observation. It must never be treated as an
        // allocation, stock claim, or acknowledgement of the blocked mirror.
        const fact = await stockReviewFinancialProjection(ctx, booking);
        if (fact) stockReviewFinancial.push(fact);
        // A paid Didit-pending rental with a valid local allocation is still
        // sold stock: send it in full so Manager shows and counts it while the
        // shared-stock claim retries. Only an unresolved local allocation stays
        // money-only.
        if (!isPaidPendingVerificationBooking(booking)) continue;
      }
      if (!paidPendingVerificationTimestampInvalid(booking)) bookings.push(await loadBookingProjection(ctx, booking));
    }
    return { authorized: true, bookings, stockReviewFinancial, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

export const forRmv2SyncBooking = query({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,args)=>{
  if(!checkAdminToken(args.token))throw Error("unauthorized");
  const booking=await ctx.db.get(args.bookingId);if(!booking)throw Error("Rental not found");
  if(booking.activeDateStockTransferId||checkoutLocalStockNeedsReview(booking)||paidPendingVerificationTimestampInvalid(booking))return null;
  return loadBookingProjection(ctx,booking);
} });

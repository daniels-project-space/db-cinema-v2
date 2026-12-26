/**
 * Event-driven push of a single booking UP to Rental Manager v2 (2026-08-18).
 *
 * Previously RMv2 learned about storefront bookings ONLY by polling
 * `rmv2_sync:forRmv2Sync` every 30 minutes — so a confirmation could sit
 * invisible in RMv2 for up to half an hour, and the poll re-read the whole
 * bookings + listings + inventory_units + customers tables every cycle whether
 * anything had changed or not.
 *
 * This flips the primary path to push: each state-changing booking mutation
 * schedules `push`, which sends just that one booking to RMv2's HTTP endpoint.
 * The poll stays as a reliability fallback (widened to 8h in RMv2's crons.ts) so
 * a dropped push self-heals on the next cycle.
 *
 * Delivery failures are recorded for the durable retry cron. A booking
 * confirmation remains independent of downstream service availability.
 *
 * Env (Convex deployment vars, NOT committed):
 *   RMV2_WEBHOOK_URL     https://<rmv2-deployment>.convex.site/dbcinema/booking-sync
 *   RMV2_WEBHOOK_SECRET  shared secret, sent as `x-dbcinema-sync-token`
 * Both absent → no-op with a logged error (lets the storefront run standalone).
 */
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { paidPendingStockItems } from "./lib/paidPendingStockItems";
import { isPaidPendingVerificationBooking, paidPendingVerificationTimestampInvalid } from "../shared/renterRentalActionGate";

type PaidCheckoutEvidence =
  | { status: "succeeded"; paymentIntentId: string; paidAt: number }
  | { status: "no_payment_required"; checkoutSessionId: string; paidAt: number };
import { v } from "convex/values";

/** Deliver only money and the review marker; never acknowledge stock or confirm a rental. */
export const pushStockReviewFinancial = internalAction({
  args: { bookingId: v.id("bookings"), attempt: v.number() },
  handler: async (ctx, { bookingId, attempt }): Promise<{ ok: boolean; reason?: string }> => {
    if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 3) throw Error("Invalid financial sync attempt");
    if (process.env.RMV2_OUTBOUND_ENABLED === "false") return { ok: false, reason: "delivery_disabled" };
    const url = process.env.RMV2_WEBHOOK_URL, secret = process.env.RMV2_WEBHOOK_SECRET;
    if (!url || !secret) return { ok: false, reason: "missing_config" };
    const fact: any = await ctx.runQuery((internal as any).rmv2_sync.forRmv2StockReviewFinance, { bookingId });
    if (!fact) return { ok: false, reason: "review_closed" };
    if (fact.id !== String(bookingId) || !Number.isSafeInteger(fact.revision) || fact.revision <= 0)
      return { ok: false, reason: "invalid_review" };
    const retry = async () => {
      if (attempt < 3) await ctx.scheduler.runAfter(attempt === 1 ? 5000 : 30000,
        (internal as any).rmv2_webhook.pushStockReviewFinancial, { bookingId, attempt: attempt + 1 });
      return { ok: false, reason: "delivery_failed" };
    };
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-dbcinema-sync-token": secret },
        body: JSON.stringify({ financialReview: fact }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) return response.status >= 500 || response.status === 408 || response.status === 429 ? retry() : { ok: false, reason: "delivery_rejected" };
      const receipt = await response.json();
      if (receipt?.ok !== true || receipt.version !== 1 || receipt.bookingId !== fact.id || receipt.revision !== fact.revision || receipt.kind !== "stock_review_financial")
        return { ok: false, reason: "invalid_receipt" };
      return { ok: true };
    } catch { return retry(); }
  },
});

/** Manager's own answer to a paid claim, kept short and plain for rmv2SyncError. */
export function managerClaimStatus(status: string, claim: { operation?: string; bookingId?: string; outcome?: string; holdsStock?: boolean } | null): string {
  const raw = status === "confirmed"
    ? claim?.operation !== "acquirePaidBooking" ? `unexpected_operation_${claim?.operation ?? "none"}`
      : claim.outcome ? `${claim.outcome}${claim.holdsStock === undefined ? "" : claim.holdsStock ? "_holds_stock" : "_no_stock"}` : "no_outcome"
    : status;
  return raw.replace(/[^a-z0-9_]+/gi, "_").slice(0, 60) || "unknown";
}

export const push = internalAction({
  args: { bookingId: v.id("bookings") },
  handler: async (
    ctx,
    { bookingId },
  ): Promise<{ ok: boolean; reason?: string }> => {
    if(process.env.RMV2_OUTBOUND_ENABLED==="false")return {ok:false,reason:"delivery_disabled"};
    const booking = await ctx.runQuery(internal.rmv2_sync.forRmv2SyncOne, { bookingId });
    if (!booking) return { ok: false, reason: "not_found" };
    const revision = booking.revision ?? 0;
    const claim = await ctx.runMutation(internal.rmv2Delivery.claim, { bookingId, revision });
    if (!claim) return { ok: false, reason: "not_due_or_claimed" };
    const generation = claim.generation;
    let paidPendingStockAcknowledgement:any;
    async function result(ok: boolean, reason?: string, stockAcknowledgement?:any, deferred = false) {
      const reviewFingerprint = (booking as typeof booking & {stockReviewFingerprint?:string}).stockReviewFingerprint;
      await ctx.runMutation(internal.rmv2Delivery.record, { bookingId, revision, generation, ok, ...(reason ? { reason } : {}), ...(reason === "stock_reconciliation_needs_review" && reviewFingerprint ? {stockReviewFingerprint:reviewFingerprint} : {}), ...(stockAcknowledgement?{stockAcknowledgement}:{}), ...(deferred ? {deferred:true} : {}), ...(paidPendingStockAcknowledgement ? {paidPendingStockAcknowledgement} : {}) });
      return { ok, ...(reason ? { reason } : {}) };
    }
    const url = process.env.RMV2_WEBHOOK_URL;
    const secret = process.env.RMV2_WEBHOOK_SECRET;
    if (!url || !secret) {
      console.error(
        "[rmv2_webhook] missing RMV2_WEBHOOK_URL / RMV2_WEBHOOK_SECRET — skipping push",
      );
      return result(false, "missing_config");
    }

    // Every paid, unconfirmed Didit result remains a stock claim until an
    // explicit cancellation or return closes the booking. Acquire it before
    // mirroring the pending_review row: RM availability intentionally ignores
    // pending-review reservations, so reversing this order creates a gap if
    // the mirror succeeds but the following claim request is delayed or lost.
    const postBooking = () => fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dbcinema-sync-token": secret,
      },
      body: JSON.stringify({ booking }),
      signal: AbortSignal.timeout(20000),
    });
    // The shared-stock claim and the calendar mirror are separate facts. A
    // claim Manager did not confirm must not hide a paid rental from Manager's
    // calendar and availability, so mirror it anyway; the failed claim is
    // still recorded below and retried.
    async function mirrorUnclaimedPaidBooking() {
      try {
        const current = await ctx.runQuery(internal.rmv2_sync.forRmv2SyncOne, { bookingId, deliveryLease: { revision, generation } });
        if (!current || (current.revision ?? 0) !== revision || current.status !== booking!.status) return;
        const resp = await postBooking();
        if (!resp.ok) console.error(`[rmv2_webhook] paid rental mirror rejected (${resp.status}) for booking ${bookingId}`);
      } catch (error) {
        console.error(`[rmv2_webhook] paid rental mirror failed for booking ${bookingId}:`, error instanceof Error ? error.message : error);
      }
    }

    const paidPendingVerification = isPaidPendingVerificationBooking(booking);
    const stockNeedsReview = (booking as typeof booking & {stockReconciliation?:string}).stockReconciliation === "needs_review";
    if (!stockNeedsReview && ((booking as typeof booking & {paidPendingTimestampInvalid?:boolean}).paidPendingTimestampInvalid || paidPendingVerificationTimestampInvalid(booking))) return result(false, "paid_pending_timestamp_invalid");

    try {
      const stock=(booking as typeof booking & {stockApplicationReceipt?:{kind?:string;swapId?:string;managerRequestId:string;fingerprint:string;executionKey:string;bookingRevision:number}}).stockApplicationReceipt;
      if (booking.status === "confirmed" && booking.checkoutSubstitutionStockPending && !stock && !stockNeedsReview)
        return result(false, "invalid_stock_acknowledgement");
      if (paidPendingVerification && !stockNeedsReview) {
        // The generated API declaration predates this projection field; keep
        // the runtime payload tied to the explicit sync contract until Convex
        // codegen is available in the deployment workspace.
        const evidence = (booking as typeof booking & { paymentEvidence?: PaidCheckoutEvidence }).paymentEvidence;
        const physical = Array.isArray(booking.physicalReservations) ? booking.physicalReservations : [];
        if (!evidence || !physical.length) return result(false, "paid_pending_stock_evidence_missing");
        const sessionId = (booking as typeof booking & {checkoutSessionId?:string}).checkoutSessionId;
        if (sessionId) await ctx.runAction((internal as any).replacementStockReservationActions.bindSession, {bookingId,sessionId});
        const items = paidPendingStockItems(physical);
        if (items.some((line: any) => typeof line.itemId !== "string" || !line.itemId ||
          !Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.returnAt) || line.returnAt <= line.start ||
          !Number.isSafeInteger(line.quantity) || line.quantity < 1))
          return result(false, "paid_pending_stock_window_invalid");
        const acquired = await ctx.runAction(internal.sharedStockBridge.send, { request: { operation: "acquirePaidBooking", args: {
          requestId: `booking_${booking.id}`, bookingId: String(booking.id), bookingRevision: revision,
          ...(sessionId ? { checkoutSessionId: sessionId } : {}),
          verificationState: "pending", paymentEvidence: evidence, items,
        } } });
        if (acquired.status === "capacity_conflict") {
          await mirrorUnclaimedPaidBooking();
          return result(false, "paid_pending_stock_capacity_conflict");
        }
        const paidClaim = acquired.status === "confirmed" ? acquired.result as {
          operation?: string; bookingId?: string; outcome?: string; holdsStock?: boolean;
        } : null;
        const claimHoldsStock = paidClaim?.outcome === "execution_started" && paidClaim.holdsStock === true;
        const reservationTookOver = paidClaim?.outcome === "converted" && paidClaim.holdsStock === false;
        if (acquired.status !== "confirmed" || paidClaim?.operation !== "acquirePaidBooking" ||
            paidClaim.bookingId !== String(booking.id) || !(claimHoldsStock || reservationTookOver)) {
          await mirrorUnclaimedPaidBooking();
          return result(false, `paid_pending_stock_claim_unconfirmed:${managerClaimStatus(acquired.status, paidClaim)}`);
        }
        paidPendingStockAcknowledgement = {
          bookingId: booking.id,
          bookingRevision: revision,
          outcome: paidClaim.outcome,
          holdsStock: paidClaim.holdsStock === true,
        };
        // Stock coordination is a separate network round trip. Verification
        // or cancellation may have advanced the booking while it was pending.
        const current = await ctx.runQuery(internal.rmv2_sync.forRmv2SyncOne, {
          bookingId, deliveryLease: { revision, generation },
        });
        if (!current || (current.revision ?? 0) !== revision || current.status !== booking.status) {
          return result(false, "superseded_booking_revision");
        }
      }

      const resp = await postBooking();
      if (!resp.ok) {
        console.error(
          `[rmv2_webhook] push rejected (${resp.status}) for booking ${bookingId}; fallback poll will reconcile`,
        );
        return result(false, stockNeedsReview ? "stock_reconciliation_needs_review" : `http_${resp.status}`);
      }
      const receipt = await resp.json();
      const applied = receipt?.appliedRevision === revision && ["applied", "unchanged"].includes(receipt?.outcome);
      const unpaid = booking.status === "pending_payment" && receipt?.outcome === "ignored" && receipt?.reason === "unpaid" && receipt?.appliedRevision === null;
      const ack=receipt.stockAcknowledgement;
      const validRevision = Number.isSafeInteger(revision) && revision >= 0;
      const receiptMatchesPush = validRevision && receipt?.ok === true && receipt.version === 1 && receipt.bookingId === bookingId && receipt.receivedRevision === revision;
      if (receiptMatchesPush && receipt.outcome === "ignored" && receipt.reason === "stock_reconciliation_needs_review" &&
          (receipt.appliedRevision === null || Number.isSafeInteger(receipt.appliedRevision) && receipt.appliedRevision >= 0 && receipt.appliedRevision <= revision))
        return result(false, "stock_reconciliation_needs_review");
      if (stockNeedsReview) return result(false, "stock_reconciliation_needs_review");
      const deferredStock = receiptMatchesPush && !stock && receipt.outcome === "deferred_stock_claim" &&
        Number.isSafeInteger(receipt.appliedRevision) && receipt.appliedRevision >= 0 && receipt.appliedRevision === revision;
      const releaseReason = booking.status === "returned" ? "booking_returned" as const
        : booking.status === "cancelled" ? "booking_cancelled" as const : null;
      // A deferred manager mirror is acceptable only when this same delivery
      // already proved that the paid booking claim is held. Never acknowledge
      // it and wait for a later retry without that proof.
      if (!receiptMatchesPush || !applied && !unpaid && !(deferredStock && (paidPendingVerification || releaseReason))) return result(false, "invalid_receipt");
      if(stock&&(!applied||!ack||ack.managerRequestId!==stock.managerRequestId||ack.fingerprint!==stock.fingerprint||ack.executionKey!==stock.executionKey||ack.bookingRevision!==stock.bookingRevision))return result(false,"invalid_stock_acknowledgement");

      if (releaseReason) {
        const exact = process.env.RMV2_EXACT_TERMINAL_STOCK_RECEIPT === "true";
        const eventId = `booking_${booking.id}_${revision}_${releaseReason}`;
        if (exact) {
          const current = await ctx.runQuery(internal.rmv2_sync.forRmv2SyncOne, { bookingId, deliveryLease: { revision, generation } });
          if (!current || (current.revision ?? 0) !== revision || current.status !== booking.status)
            return result(false, "superseded_booking_revision");
        }
        const released = await ctx.runAction(internal.sharedStockBridge.send, { request: { operation: "releaseBooking", args: {
          bookingId: String(booking.id), bookingRevision: revision, eventId, reason: releaseReason,
          ...(exact ? { receiptVersion: 2 } : {}),
        } } });
        const acknowledgement = released.status === "confirmed" ? released.result : null;
        if (!acknowledgement || acknowledgement.operation !== "releaseBooking" || acknowledgement.bookingId !== String(booking.id) ||
            exact && (acknowledgement.version !== 2 || acknowledgement.bookingRevision !== revision ||
              acknowledgement.eventId !== eventId || acknowledgement.reason !== releaseReason))
          return result(false, "shared_stock_release_unconfirmed");
      }
      return result(true,undefined,stock?{...ack,...(stock.kind==="booking_confirmation"?{kind:"booking_confirmation"}:{swapId:stock.swapId})}:undefined);
    } catch (err) {
      console.error(
        "[rmv2_webhook] push failed:",
        err instanceof Error ? err.message : err,
      );
      return result(false, stockNeedsReview ? "stock_reconciliation_needs_review" : "fetch_error");
    }
  },
});

export const retryDue = internalAction({ args: {}, handler: async ctx => {
  if(process.env.RMV2_OUTBOUND_ENABLED==="false")return;
  try { await ctx.runAction((internal as any).bookingStockClaims.reconcile, {}); }
  catch { console.error("[rmv2_webhook] booking stock reconciliation requires attention"); }
  try { await ctx.runAction(internal.managerNotifications.retryDue, {}); }
  catch { console.error("[rmv2_webhook] notification delivery requires attention"); }
  try{await ctx.runAction(internal.managerCheckoutStockPush.push, {});}catch{console.error("[rmv2_webhook] website checkout stock sync requires attention");}
  const bookings = await ctx.runQuery(internal.rmv2Delivery.due, {});
  for (const booking of bookings) {
    try { await ctx.runAction(internal.rmv2_webhook.push, { bookingId: booking._id }); }
    catch { console.error("[rmv2_webhook] retry failed; durable delivery remains pending", booking._id); }
  }
} });

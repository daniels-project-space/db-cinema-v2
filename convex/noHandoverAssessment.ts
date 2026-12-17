import { v } from "convex/values";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { query } from "./_generated/server";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { hasRentalFinanceReadAccess, rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { bookingStockLines, rentalWindow } from "../shared/rentalWindow";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { hasValidVerificationLateOverride, verificationDeadlineAt } from "../shared/verificationProgress";
import { readNoHandoverCandidate } from "./noHandoverClosure";

function recordedDiditStatus(booking: Parameters<typeof hasBookingDiditApproval>[0], now: number) {
  if (booking.verificationProvider !== "didit") return "unknown";
  if (booking.diditProviderPendingRevision != null) return "needs_review";
  if (booking.idVerifyStatus === "verified") {
    return hasBookingDiditApproval(booking, now) ? "verified_recorded" : "needs_review";
  }
  return booking.idVerifyStatus === "rejected" ? "rejection_recorded" : "pending_or_unknown";
}

export const inspect = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) return null;
    if (rentalFinanceSessionMigrationEnabled()) await assertAdminScopeSession(ctx, token, "verification:read");
    const booking = await ctx.db.get(bookingId);
    if (!booking || booking.status !== "pending_verification") return null;
    const now = Date.now();
    const deadline = verificationDeadlineAt(booking);
    let lastReturn: number | null = null;
    try {
      const lines = bookingStockLines(booking);
      if (!lines.length || lines.some(line => !line.pickupTime || !line.returnTime)) throw Error("Missing rental times");
      lastReturn = Math.max(...lines.map(line => rentalWindow(line).end));
      if (!Number.isSafeInteger(lastReturn)) lastReturn = null;
    } catch {}
    const handovers = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(1);
    const cases = await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
    const observation = process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED === "enabled" && Number.isSafeInteger(booking.rmv2Revision)
      ? await ctx.db.query("rental_no_handover_evidence").withIndex("by_booking_revision", q => q.eq("bookingId", bookingId).eq("bookingRevision", booking.rmv2Revision!)).unique()
      : null;
    let closure: { ready: boolean; staged: { decisionId: string; reason: string } | null } | undefined;
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED === "enabled") {
      try {
        if (rentalFinanceSessionMigrationEnabled()) await assertAdminScopeSession(ctx, token, "rentals:write");
        const fence = booking.noHandoverClosureFence;
        closure = { ready: !fence && !!await readNoHandoverCandidate(ctx, { token, bookingId }),
          staged: fence?.evidence ? { decisionId: fence.decisionId, reason: fence.evidence.reason } : null };
      } catch { /* Read access alone does not grant closure controls. */ }
    }
    return {
      paymentRecorded: hasValidPaidCheckoutTimestamp(booking, now),
      deadline: deadline === null ? "unknown" : deadline <= now ? "passed" : "upcoming",
      rentalEnd: lastReturn === null ? "unknown" : lastReturn <= now ? "passed" : "upcoming",
      lateOverride: hasValidVerificationLateOverride(booking, now),
      handoverHistory: handovers.length || booking.pickedUpAt != null ? "recorded" : "none_recorded",
      changeOrSettlementOpen: hasBlockingRentalOperation(booking),
      caseHistory: cases.length > 100 ? "needs_review" : cases.some(item => item.status === "open") ? "open" : cases.length ? "closed" : "none_recorded",
      diditStatus: recordedDiditStatus(booking, now),
      ...(closure ? { closure } : {}),
      ...(process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED === "enabled" ? { managerObservation: observation ? { observedAt: observation.observedAt, reason: observation.reason } : null, observationImportEnabled: true } : {}),
    };
  },
});

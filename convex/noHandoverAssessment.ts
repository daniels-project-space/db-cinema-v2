import { v } from "convex/values";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { query } from "./_generated/server";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { hasRentalFinanceReadAccess, rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { bookingStockLines, rentalWindow } from "../shared/rentalWindow";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { hasValidVerificationLateOverride, verificationDeadlineAt } from "../shared/verificationProgress";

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
    return {
      paymentRecorded: hasValidPaidCheckoutTimestamp(booking, now),
      deadline: deadline === null ? "unknown" : deadline <= now ? "passed" : "upcoming",
      rentalEnd: lastReturn === null ? "unknown" : lastReturn <= now ? "passed" : "upcoming",
      lateOverride: hasValidVerificationLateOverride(booking, now),
      handoverHistory: handovers.length || booking.pickedUpAt != null ? "recorded" : "none_recorded",
      changeOrSettlementOpen: hasBlockingRentalOperation(booking),
      caseHistory: cases.length > 100 ? "needs_review" : cases.some(item => item.status === "open") ? "open" : cases.length ? "closed" : "none_recorded",
      diditStatus: booking.verificationProvider !== "didit" ? "unknown" : booking.diditProviderPendingRevision != null ? "needs_review" : booking.idVerifyStatus === "verified" ? "verified_recorded" : booking.idVerifyStatus === "rejected" ? "rejection_recorded" : "pending_or_unknown",
      ...(process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED === "enabled" ? { managerObservation: observation ? { observedAt: observation.observedAt, reason: observation.reason } : null, observationImportEnabled: true } : {}),
    };
  },
});

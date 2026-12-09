import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./lib/cleanCompletedRental";
import { assertRentalCreditReservationIntegrity } from "./lib/rentalCreditReservationIntegrity";
import { hasRentalFinanceReadAccess } from "./lib/adminRentalFinanceAccess";
import { bookingRentalRevenueBreakdown } from "./lib/rentalRevenue";

export const selectedRentalCash = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(accountId), ctx.db.get(bookingId)]);
    if (!booking || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    return bookingRentalRevenueBreakdown(ctx, booking);
  },
});

export const checkoutEvidence = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
      await assertAdminScopeSession(ctx, args.token, "payments:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx,booking, account)) throw Error("Conversation unavailable.");
    const expected = expectedCheckoutPaymentPence(booking);
    const proof = hasCheckoutPaymentProof(booking, expected);
    const [refunds, claims, creditReservations] = await Promise.all([
      ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
      ctx.db.query("rental_security_charges").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
      ctx.db.query("rental_credit_reservations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26),
    ]);
    const selectedCredits = creditReservations.slice(0, 25).filter(reservation => reservation.accountId === args.accountId).map(reservation => {
      let valid = true;
      try { assertRentalCreditReservationIntegrity(reservation); } catch { valid = false; }
      return { reservation, valid };
    });
    return {
      state: proof ? "recorded_checkout_evidence" : "not_established",
      recordedAt: proof ? booking!.checkoutPaidAt ?? null : null,
      recordedCardAmountPence: proof && Number.isSafeInteger(booking!.checkoutPaymentAmountPence) ? booking!.checkoutPaymentAmountPence : null,
      currency: proof ? "GBP" : null,
      source: "saved_booking_record",
      currentProviderStatusChecked: false,
      refundHistory: {
        incomplete: refunds.length > 25,
        records: refunds.slice(0, 25).map(refund => ({
          recordedStatus: refund.status, amountPence: refund.amountPence,
          updatedAt: refund.updatedAt, needsReconciliation: !!refund.refundAmbiguity && !refund.refundAmbiguityResolution,
          providerSettlementVerified: false,
        })),
      },
      securityClaims: {
        source: "saved_claim_records",
        incomplete: claims.length > 25 || claims.slice(0, 25).some(claim => claim.accountId !== args.accountId),
        records: claims.slice(0, 25).filter(claim => claim.accountId === args.accountId).map(claim => ({
          kind: claim.kind, recordedState: claim.state, amountPence: claim.amountPence,
          paidPence: claim.paidPence ?? null, refundedPence: claim.refundedPence ?? null,
          noticeAt: claim.noticeAt ?? null, attemptedAt: claim.attemptedAt ?? null,
          disputedAt: claim.disputedAt ?? null, disputeResolvedAt: claim.disputeResolvedAt ?? null,
          updatedAt: claim.updatedAt, currentProviderStatusChecked: false,
        })),
      },
      creditReservations: {
        source: "saved_credit_reservations",
        incomplete: creditReservations.length > 25 || creditReservations.slice(0, 25).some(reservation => reservation.accountId !== args.accountId) || selectedCredits.some(({ valid }) => !valid),
        records: selectedCredits.map(({ reservation, valid }) => ({
          operationType: reservation.operationType, state: reservation.state, amountPence: valid ? reservation.amountPence : null,
          restoredPence: valid ? reservation.restoredPence ?? null : null, expiresAt: reservation.expiresAt ?? null, updatedAt: reservation.updatedAt,
          needsReconciliation: !valid,
        })),
      },
    };
  },
});

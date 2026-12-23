import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { assertAdminGafferRentalScope } from "./adminGafferScope";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";

// Only saved, scoped facts are returned. The inspection query performs the
// same local evidence checks as recovery and never contacts the Manager.
export const scopedState = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_VERIFICATION_V2"].some(key => process.env[key] === "enabled")) {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, args.token, "payments:read");
    }
    const transferId = booking.activeDateStockTransferId ? ctx.db.normalizeId("rental_date_stock_transfers", booking.activeDateStockTransferId) : null;
    const transfer = transferId ? await ctx.db.get(transferId) : null;
    if (booking.activeDateStockTransferId) return { state: transfer && transfer.bookingId === booking._id ? "transfer_in_progress" as const : "needs_review" as const };
    if (booking.status !== "pending_verification" || !["pending", "attention"].includes(booking.rmv2SyncStatus ?? "") ||
        !Number.isSafeInteger(booking.rmv2Revision) || !Number.isSafeInteger(booking.rmv2DeliveredRevision) ||
        booking.rmv2DeliveredRevision! >= booking.rmv2Revision!) return { state: "not_applicable" as const };
    if (process.env.DBCINEMA_PAID_DATE_RECOVERY_ENABLED !== "true") return { state: "recovery_disabled" as const };
    return { state: "inspect_local" as const };
  },
});

export const status = internalAction({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args): Promise<{ state: "transfer_in_progress" | "needs_review" | "not_applicable" | "recovery_disabled" | "local_evidence_ready"; managerChecked: false }> => {
    const local = await ctx.runQuery(internal.adminGafferPaidStock.scopedState, args);
    if (local.state !== "inspect_local") return { state: local.state, managerChecked: false };
    try {
      await ctx.runQuery(internal.rentalOperations.inspectPaidDateRecovery, {
        token: args.token, bookingId: args.bookingId, operationId: "read-only-status",
      });
      return { state: "local_evidence_ready", managerChecked: false };
    } catch {
      return { state: "needs_review", managerChecked: false };
    }
  },
});

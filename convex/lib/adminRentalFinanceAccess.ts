import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAdmin, checkAdminToken } from "../adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "../adminAccountSessionV2";

export function rentalFinanceSessionMigrationEnabled(): boolean {
  const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_NOTIFICATIONS_V2", "ADMIN_SESSION_STARRED_V2"];
  return flags.some(flag => process.env[flag] === "enabled");
}

export async function hasRentalFinanceReadAccess(ctx: QueryCtx, token: string): Promise<boolean> {
  if (!rentalFinanceSessionMigrationEnabled()) return checkAdminToken(token);
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "customers:read");
  await assertAdminScopeSession(ctx, token, "rentals:read");
  await assertAdminScopeSession(ctx, token, "payments:read");
  return true;
}

export async function assertRentalFinanceWriteAccess(ctx: MutationCtx, token: string, operation: string): Promise<void> {
  if (!rentalFinanceSessionMigrationEnabled()) return assertAdmin(ctx, token, operation);
  if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx, token, "payments:write");
  await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: operation });
}

import { internal } from "../_generated/api";
import { kickRecovery } from "./kickRecovery";

export async function kickBookingStockClaimRecovery(ctx: any, retryAt?: number) {
  const delay = typeof retryAt === "number" ? Math.max(0, retryAt - Date.now()) : 0;
  await kickRecovery(ctx, delay, (internal as any).bookingStockClaims.reconcile, {});
}

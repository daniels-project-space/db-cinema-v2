import { readStockQuarantine, stockQuarantineEnabled } from "./sharedStockQuarantine";
import { CART_STOCK_SYNC_MAX_AGE_MS } from "../../shared/cartStockFreshness";

export { CART_STOCK_SYNC_MAX_AGE_MS } from "../../shared/cartStockFreshness";

export async function readSharedStockState(ctx: any): Promise<any | null> {
  const rows = await ctx.db.query("rmv2_sync_state").withIndex("by_key", (index: any) => index.eq("key", "shared-stock-v1")).take(2);
  if (rows.length > 1) throw Error("Duplicate shared stock sync state needs reconciliation.");
  return rows[0] ?? null;
}

export function isSharedStockSnapshotFresh(
  checkedAt: number | undefined,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  if (
    checkedAt === undefined ||
    !Number.isSafeInteger(checkedAt) ||
    checkedAt < 1 ||
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(maxAgeMs) ||
    maxAgeMs < 1
  ) {
    return false;
  }
  const ageMs = nowMs - checkedAt;
  return ageMs >= -60_000 && ageMs <= maxAgeMs;
}

export function isSharedStockSyncFresh(
  lastSyncedAt: number | undefined,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  if (
    lastSyncedAt === undefined ||
    !Number.isSafeInteger(lastSyncedAt) ||
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(maxAgeMs) ||
    maxAgeMs < 1
  ) {
    return false;
  }
  const ageMs = nowMs - lastSyncedAt;
  return ageMs >= 0 && ageMs < maxAgeMs;
}

export function sharedStockGenerationEnabled() {
  return process.env.SHARED_STOCK_SNAPSHOT_GENERATION_EXPERIMENTAL === "true";
}

export function hasCurrentStockGeneration(cursor: { stockGeneration?: number } | null | undefined) {
  const generation = cursor?.stockGeneration;
  return !sharedStockGenerationEnabled() || typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 1;
}

export async function hasFreshSharedStock(ctx: any, nowMs = Date.now()): Promise<boolean> {
  const quarantine = stockQuarantineEnabled() ? await readStockQuarantine(ctx) : null;
  if (quarantine?.blocked) return false;
  const state = await readSharedStockState(ctx);
  let cursor;
  try { cursor = JSON.parse(state?.cursor ?? "null"); } catch { return false; }
  const stockReviewEpoch = cursor?.stockReviewEpoch;
  return !!state && state.status === "ok" && hasCurrentStockGeneration(cursor) &&
    (!quarantine || Number.isSafeInteger(stockReviewEpoch) && stockReviewEpoch >= (quarantine.minimumManagerEpoch ?? 0) && cursor.quarantineGeneration === quarantine.generation) &&
    isSharedStockSnapshotFresh(cursor?.checkedAt, nowMs, CART_STOCK_SYNC_MAX_AGE_MS) &&
    isSharedStockSyncFresh(state.lastSyncedAt, nowMs, CART_STOCK_SYNC_MAX_AGE_MS);
}

export async function assertFreshSharedStock(ctx: any, nowMs = Date.now()): Promise<void> {
  if (!await hasFreshSharedStock(ctx, nowMs))
    throw Error("Rental Manager stock needs a fresh check before changing equipment.");
}

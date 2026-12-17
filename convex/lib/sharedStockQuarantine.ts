import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

const KEY = "shared-stock";

/** Only this booking's known conflicts affect recording its pickup. */
export async function pickupStockNeedsReview(ctx: QueryCtx, booking: Doc<"bookings">): Promise<boolean> {
  if (booking.checkoutLocalStockStatus === "capacity_conflict" || booking.checkoutLocalStockStatus === "unknown" ||
      booking.rmv2SyncError === "stock_reconciliation_needs_review") return true;
  const rows = await ctx.db.query("shared_stock_quarantine")
    .withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(2);
  return rows.length > 1 || rows.some(row => row.state === "open");
}

export function stockQuarantineEnabled(): boolean {
  return process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL === "true";
}

export function assertStockRecoveryEnabled(): void {
  if (!stockQuarantineEnabled() || process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL !== "true") throw Error("Stock recovery is not enabled.");
}

export async function invalidateStockChecksForQuarantineChange(ctx: any): Promise<void> {
  const states = await ctx.db.query("rmv2_sync_state").withIndex("by_key", (q: any) => q.eq("key", "shared-stock-v1")).take(2);
  if (states.length > 1) throw Error("Duplicate shared stock sync state needs reconciliation.");
  const state = states[0];
  if (!state) return;
  const sequence = state.stockCheckSequence ?? 0, failed = state.stockCheckFailureSequence ?? 0;
  if (!Number.isSafeInteger(sequence) || sequence < 0 || !Number.isSafeInteger(failed) || failed < 0 || failed > sequence)
    throw Error("Invalid shared stock check sequence.");
  await ctx.db.patch(state._id, { status: "error", stockCheckFailureSequence: Math.max(sequence, failed) });
}

export async function openStockQuarantine(ctx: any, bookingId: any, revision: number, evidenceFingerprint?: string): Promise<void> {
  if (!Number.isSafeInteger(revision) || revision < 0) throw Error("Invalid stock quarantine revision.");
  if (evidenceFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(evidenceFingerprint)) throw Error("Invalid stock quarantine evidence.");
  const existing = await ctx.db.query("shared_stock_quarantine").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).take(2);
  if (existing.length > 1) throw Error("Duplicate stock quarantine needs reconciliation.");
  if (existing[0] && revision < existing[0].revision) return;
  const sameRevision = existing[0] && revision === existing[0].revision;
  if (sameRevision && (existing[0].evidenceConflict || existing[0].evidenceFingerprint === evidenceFingerprint)) return;
  const generations = await ctx.db.query("shared_stock_quarantine_generation").withIndex("by_key", (q: any) => q.eq("key", KEY)).take(2);
  if (generations.length > 1) throw Error("Duplicate stock quarantine generation.");
  if (generations[0] && (!Number.isSafeInteger(generations[0].generation) || generations[0].generation < 1 ||
      (generations[0].minimumManagerEpoch !== undefined && (!Number.isSafeInteger(generations[0].minimumManagerEpoch) || generations[0].minimumManagerEpoch < 1))))
    throw Error("Invalid stock quarantine generation.");
  const generation = (generations[0]?.generation ?? 0) + 1;
  if (!Number.isSafeInteger(generation)) throw Error("Invalid stock quarantine generation.");
  if (stockQuarantineEnabled()) await invalidateStockChecksForQuarantineChange(ctx);
  if (generations[0]) await ctx.db.patch(generations[0]._id, { generation });
  else await ctx.db.insert("shared_stock_quarantine_generation", { key: KEY, generation });
  const next = { revision, generation, state: "open", evidenceFingerprint: sameRevision ? undefined : evidenceFingerprint, evidenceConflict: sameRevision ? true : undefined, updatedAt: Date.now() };
  if (existing[0]) await ctx.db.patch(existing[0]._id, next);
  else await ctx.db.insert("shared_stock_quarantine", { bookingId, ...next });
}

export async function readStockQuarantine(ctx: any): Promise<{ generation: number; blocked: boolean; minimumManagerEpoch?: number }> {
  const [generations, open] = await Promise.all([
    ctx.db.query("shared_stock_quarantine_generation").withIndex("by_key", (q: any) => q.eq("key", KEY)).take(2),
    ctx.db.query("shared_stock_quarantine").withIndex("by_state", (q: any) => q.eq("state", "open")).take(1),
  ]);
  if (generations.length > 1 || (generations[0] && (!Number.isSafeInteger(generations[0].generation) || generations[0].generation < 1 ||
      (generations[0].minimumManagerEpoch !== undefined && (!Number.isSafeInteger(generations[0].minimumManagerEpoch) || generations[0].minimumManagerEpoch < 1)))))
    throw Error("Invalid stock quarantine generation.");
  if (open.length && !generations.length) throw Error("Stock quarantine generation is missing.");
  return { generation: generations[0]?.generation ?? 0, blocked: open.length > 0,
    ...(generations[0]?.minimumManagerEpoch !== undefined ? { minimumManagerEpoch: generations[0].minimumManagerEpoch } : {}) };
}

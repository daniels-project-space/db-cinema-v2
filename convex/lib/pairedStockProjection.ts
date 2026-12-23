import { readSharedStockState, isSharedStockSnapshotFresh, CART_STOCK_SYNC_MAX_AGE_MS } from "./shared_stock_sync";

type Window = { start: number; end: number; qty: number };
type Pool = { masterItemId: string; active: boolean; quantityOwned: number; windows: Window[] };
type Item = { itemId: string; start: number; returnAt: number; quantity: number };
type Claim = { requestId: string; bookingId: string; bookingRevision: number; fingerprint: string; sessionBinding: string | null;
  items: Item[]; windows: { masterItemId: string; windows: Window[] }[] };
export type PairedStockProjection = { version: number; checkedAt: number; units: Pool[]; claims: Claim[] };

function validWindows(windows: Window[]) {
  let end = -Infinity;
  return Array.isArray(windows) && windows.every(w => {
    const ok = Number.isSafeInteger(w.start) && Number.isSafeInteger(w.end) && w.end > w.start &&
      w.start >= end && Number.isSafeInteger(w.qty) && w.qty > 0;
    end = w.end; return ok;
  });
}

// Compare occupancy by time, independently of how adjacent intervals are split.
function sweep(windows: Window[]): Window[] {
  const events = new Map<number, number>();
  for (const w of windows) {
    events.set(w.start, (events.get(w.start) ?? 0) + w.qty);
    events.set(w.end, (events.get(w.end) ?? 0) - w.qty);
  }
  const times = [...events.keys()].sort((a,b) => a-b), result: Window[] = [];
  let qty = 0;
  for (let i=0; i<times.length; i++) {
    qty += events.get(times[i]) ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0) throw Error("Invalid paired stock quantity.");
    if (!qty || i+1 === times.length) continue;
    const prev = result[result.length-1];
    if (prev && prev.end === times[i] && prev.qty === qty) prev.end = times[i+1];
    else result.push({start:times[i],end:times[i+1],qty});
  }
  if (qty !== 0) throw Error("Invalid paired stock window.");
  return result;
}

export function pairedItemsFingerprint(items: Item[]) {
  return JSON.stringify(items.map(i => [i.itemId,i.start,i.returnAt+3600000,i.quantity] as const)
    .sort((a,b) => a[0].localeCompare(b[0]) || a[1]-b[1] || a[2]-b[2] || a[3]-b[3]));
}

// Validate that the residual plus every identified claim exactly reconstructs
// the authoritative aggregate. Unknown or inconsistent projections grant no exclusion.
export function validPairedProjection(projection: PairedStockProjection, aggregate: Pool[], checkedAt: number) {
  try {
    if (projection.version !== 1 || projection.checkedAt !== checkedAt ||
        !Array.isArray(projection.units) || !Array.isArray(projection.claims) ||
        projection.units.length !== aggregate.length || projection.claims.length > 2000) return false;
    const pools = new Map<string, Pool>(), totals = new Map<string, Window[]>();
    for (const p of projection.units) {
      if (pools.has(p.masterItemId) || !validWindows(p.windows)) return false;
      pools.set(p.masterItemId,p); totals.set(p.masterItemId,[...p.windows]);
    }
    const seen = new Set<string>();
    for (const c of projection.claims) {
      if (!c.bookingId || c.requestId !== `booking_${c.bookingId}` || seen.has(c.requestId) ||
          !Number.isSafeInteger(c.bookingRevision) || c.bookingRevision < 0 ||
          !Array.isArray(c.items) || !c.items.length || c.items.length > 64 ||
          c.items.some(i => !i.itemId || !Number.isSafeInteger(i.start) || !Number.isSafeInteger(i.returnAt) ||
            i.returnAt < i.start || !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.quantity > 100) ||
          pairedItemsFingerprint(c.items) !== c.fingerprint ||
          !(c.sessionBinding === null || typeof c.sessionBinding === "string" && c.sessionBinding.length <= 512) ||
          !Array.isArray(c.windows) || c.windows.length > 64) return false;
      seen.add(c.requestId);
      const claimPools = new Set<string>();
      for (const p of c.windows) {
        const dest = totals.get(p.masterItemId);
        if (!dest || claimPools.has(p.masterItemId) || !validWindows(p.windows) ||
            !c.items.some(i => i.itemId === p.masterItemId)) return false;
        claimPools.add(p.masterItemId); dest.push(...p.windows);
      }
      if (c.items.some(i => !claimPools.has(i.itemId))) return false;
    }
    for (const a of aggregate) {
      const p = pools.get(a.masterItemId);
      if (!p || p.active !== a.active || p.quantityOwned !== a.quantityOwned ||
          !validWindows(a.windows) || JSON.stringify(sweep(totals.get(a.masterItemId)!)) !== JSON.stringify(sweep(a.windows))) return false;
    }
    return true;
  } catch { return false; }
}

export function subtractPairedWindows(aggregate: Window[], own: Window[]): Window[] {
  // Subtraction is permitted only after the projection has been validated.
  const events = new Map<number, number>();
  const add = (time:number, qty:number) => events.set(time,(events.get(time) ?? 0)+qty);
  for (const w of aggregate) { add(w.start,w.qty); add(w.end,-w.qty); }
  for (const w of own) { add(w.start,-w.qty); add(w.end,w.qty); }
  const times=[...events.keys()].sort((a,b)=>a-b), result:Window[]=[];
  let qty=0;
  for(let i=0;i<times.length;i++) {
    qty += events.get(times[i]) ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0) throw Error("Invalid paired stock subtraction.");
    if (qty && i+1<times.length) result.push({start:times[i],end:times[i+1],qty});
  }
  if(qty !== 0) throw Error("Invalid paired stock subtraction.");
  return result;
}

export async function boundPairedClaim(ctx: any, bookingId: any): Promise<{projection: PairedStockProjection; claim: Claim} | null> {
  if (!bookingId) return null;
  const [booking, rows, sync] = await Promise.all([
    ctx.db.get(bookingId),
    ctx.db.query("replacement_stock_reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).take(2),
    readSharedStockState(ctx),
  ]);
  if (!booking || booking.status !== "pending_payment" || !booking.stripeCheckoutSessionId ||
      booking.checkoutPaidAt || rows.length !== 1 || rows[0].state !== "bound" ||
      rows[0].sessionId !== booking.stripeCheckoutSessionId || !rows[0].fingerprint || !sync || sync.status !== "ok") return null;
  let cursor: any;
  try { cursor=JSON.parse(sync.cursor ?? "null"); } catch { return null; }
  if (!isSharedStockSnapshotFresh(cursor?.checkedAt,Date.now(),CART_STOCK_SYNC_MAX_AGE_MS)) return null;
  const matches = (cursor?.pairedProjection?.claims ?? []).filter((c:Claim) => c.requestId === `booking_${bookingId}` &&
    c.bookingId === String(bookingId) && c.bookingRevision === rows[0].bookingRevision &&
    c.fingerprint === rows[0].fingerprint && c.fingerprint === pairedItemsFingerprint(rows[0].items) &&
    c.sessionBinding === JSON.stringify(["booking_checkout_session_v1",booking.stripeCheckoutSessionId]));
  return matches.length === 1 ? {projection: cursor.pairedProjection, claim: matches[0]} : null;
}

export function pairedResidualForUnit(projection: PairedStockProjection, claim: Claim, masterItemId: string, rows: any[]): Window[] | null {
  const pool = projection.units.find(p => p.masterItemId === masterItemId);
  if (!pool) return null;
  const mirror = rows.filter(r => r.source === "hygglo" && !r.bookingId &&
    typeof r.externalRef === "string" && r.externalRef.startsWith(`shared:${masterItemId}:`));
  if (mirror.some(r => r.status !== "confirmed" || !r.endExclusive || r.stockWindowVersion !== 2 || r.turnaroundBufferMinutes !== 60))
    return null;
  const all = [...pool.windows, ...projection.claims.flatMap(c => c.windows.filter(p => p.masterItemId === masterItemId).flatMap(p => p.windows))];
  const actual = mirror.map(r => ({start:r.start,end:r.end,qty:r.qty}));
  if (JSON.stringify(sweep(actual)) !== JSON.stringify(sweep(all))) return null;
  const own = claim.windows.filter(p => p.masterItemId === masterItemId).flatMap(p => p.windows);
  return subtractPairedWindows(actual, own);
}

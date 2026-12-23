// Stream a bounded snapshot rather than collecting an item's entire history.
// Exhaustion is uncertainty, never evidence that a unit is free.
export const RESERVATION_SCAN_LIMIT = 4_000;
export const RELEVANT_RESERVATION_LIMIT = 1_000;
export type ReservationScanBudget = { remaining: number; warned?: boolean };

export function reservationScanBudget(): ReservationScanBudget {
  return { remaining: RESERVATION_SCAN_LIMIT };
}

export function noteReservationScanLimit(budget: ReservationScanBudget, unitId: any, scope: "history" | "window") {
  if (!budget.warned) {
    // One operational signal per request; no booking or renter data is logged.
    console.warn("stock_reservation_scan_limit", { scope, inventoryUnitId: String(unitId), limit: scope === "history" ? RESERVATION_SCAN_LIMIT : RELEVANT_RESERVATION_LIMIT });
    budget.warned = true;
  }
}

export function reservationScanExceeded(budget: ReservationScanBudget, unitId: any, scope: "history" | "window"): never {
  noteReservationScanLimit(budget, unitId, scope);
  throw new Error(scope === "history" ? "Reservation history exceeds the safe read budget" : "Reservation window exceeds the safe read budget");
}

async function appendBounded(query: AsyncIterable<any>, rows: any[], unitId: any, budget: ReservationScanBudget) {
  for await (const row of query) {
    if (budget.remaining <= 0) reservationScanExceeded(budget, unitId, "history");
    budget.remaining--;
    rows.push(row);
  }
}

// Paired-stock mirror validation must also see terminal mirror rows: their
// presence invalidates the projection even though they do not occupy stock.
export async function boundedAllReservationRows(ctx: any, unitId: any, budget: ReservationScanBudget): Promise<any[]> {
  const rows: any[] = [];
  const query = ctx.db.query("reservations").withIndex("by_unit", (q: any) => q.eq("inventoryUnitId", unitId));
  await appendBounded(query, rows, unitId, budget);
  return rows;
}

export async function boundedReservationRows(ctx: any, unitId: any, budget: ReservationScanBudget): Promise<any[]> {
  const rows: any[] = [];
  // Schema validation makes the only other statuses returned/cancelled, both
  // excluded by reservationNeedsInspection before any date or quantity check.
  // Do not filter by dates: malformed active rows must still fail closed.
  for (const status of ["confirmed", "active", "hold"] as const) {
    const query = ctx.db.query("reservations").withIndex("by_unit_status", (q: any) => q.eq("inventoryUnitId", unitId).eq("status", status));
    await appendBounded(query, rows, unitId, budget);
  }
  return rows;
}

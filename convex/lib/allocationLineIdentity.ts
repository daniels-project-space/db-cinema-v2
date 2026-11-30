type Allocation = {lineInstanceId?: string; inventoryUnitId: unknown; listingId?: unknown; start: number; end: number; qty: number};

export function sameAllocationLineIdentities(existing: Allocation[], expected: Allocation[]): boolean {
  if (existing.every(row => row.lineInstanceId === undefined)) return true;
  const keys = (rows: Allocation[]) => rows.map(row => JSON.stringify([row.lineInstanceId ?? null, String(row.inventoryUnitId), String(row.listingId), row.start, row.end, row.qty])).sort();
  return JSON.stringify(keys(existing)) === JSON.stringify(keys(expected));
}

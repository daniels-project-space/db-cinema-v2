import { rentalWindow, STOCK_DAY } from "../../shared/rentalWindow";

type PhysicalReservation = {
  rmv2ItemId: string;
  start: number;
  end: number;
  qty: number;
  endExclusive?: boolean;
  pickupTime?: string;
  returnTime?: string;
};

export function paidPendingStockItems(rows: PhysicalReservation[]) {
  return rows.map(row => {
    if (row.endExclusive) return { itemId: row.rmv2ItemId, start: row.start, returnAt: row.end - 3600000, quantity: row.qty };
    if (!Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.start % STOCK_DAY || row.end % STOCK_DAY)
      throw Error("Invalid legacy stock dates");
    const window = rentalWindow({ start: row.start, end: row.end, pickupTime: row.pickupTime, returnTime: row.returnTime });
    return { itemId: row.rmv2ItemId, start: window.start, returnAt: window.end, quantity: row.qty };
  });
}

/** Matches Rental Manager's acquireFingerprint for the original paid claim. */
export function paidPendingStockFingerprint(items: ReturnType<typeof paidPendingStockItems>) {
  const rows = [...items].sort((a, b) => a.itemId.localeCompare(b.itemId) || a.start - b.start || a.returnAt - b.returnAt || a.quantity - b.quantity);
  return JSON.stringify(rows.map(item => [item.itemId, item.start, item.returnAt + 3600000, item.quantity]));
}

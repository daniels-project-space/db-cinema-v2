import { peak } from "../availability";
import { bookingStockLines, rentalWindow, STOCK_DAY } from "../../shared/rentalWindow";
import type { InspectionItem } from "../../shared/returnInspection";
import { projectItemHandover } from "./projectItemHandover";

export function assertKnownReturnListingsCovered(booking: any, rows: any[]) {
  if (booking.returnDecision?.inspection || booking.status === "returned") return;
  const reservations = rows.filter((row: any) => ["confirmed", "active", "returned"].includes(row.status));
  const allocatedLines = booking.lineItems.filter((line: any) => line.physicalAllocation);
  if (allocatedLines.length && (!reservations.length || reservations.some((row: any) => !row.listingId)))
    throw Error("The booked equipment and inventory records do not match. Reconcile the missing items before completing inspection.");
  if (!reservations.length || !reservations.every((row: any) => row.listingId) || !booking.lineItems.every((line: any) => line.listingId)) return;
  const reservedListings = new Set(reservations.map((row: any) => String(row.listingId)));
  if (booking.lineItems.some((line: any) => !reservedListings.has(String(line.listingId))))
    throw Error("The booked equipment and inventory records do not match. Reconcile the missing items before completing inspection.");
  const validLines = bookingStockLines(booking).map((line: any) => {
    if (!Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.end) || line.start % STOCK_DAY || line.end % STOCK_DAY)
      throw Error("The booked equipment dates need reconciliation before completing inspection.");
    try { return { ...line, ...rentalWindow(line, true) }; }
    catch { throw Error("The booked equipment dates need reconciliation before completing inspection."); }
  });
  const covered = (demands: any[], supply: any[]) => {
    const events = new Map<number, number>();
    const add = (time: number, delta: number) => events.set(time, (events.get(time) ?? 0) + delta);
    for (const row of demands) { add(row.start, -row.qty); add(row.end, row.qty); }
    for (const row of supply) {
      if (!row.endExclusive && row.start % STOCK_DAY === 0 && row.end % STOCK_DAY === 0) {
        const window = rentalWindow(row, false);
        add(window.start, row.qty); add(window.end, -row.qty);
      } else {
        add(row.start, row.qty); add(row.endExclusive ? row.end : row.end + STOCK_DAY, -row.qty);
      }
    }
    let balance = 0;
    for (const [, delta] of [...events.entries()].sort((left, right) => left[0] - right[0])) { balance += delta; if (balance < 0) return false; }
    return true;
  };
  for (const line of booking.lineItems) {
    const listingRows = reservations.filter((row: any) => String(row.listingId) === String(line.listingId));
    if (!Number.isSafeInteger(line.qty) || line.qty < 1 || listingRows.some((row: any) => !Number.isSafeInteger(row.qty) || row.qty < 1 || !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end < row.start) || peak(listingRows) < line.qty)
      throw Error("The booked equipment quantities and inventory records do not match. Reconcile the missing items before completing inspection.");
    for (const component of line.physicalAllocation?.components ?? []) {
      const componentRows = listingRows.filter((row: any) => String(row.inventoryUnitId) === String(component.inventoryUnitId));
      if (!Number.isSafeInteger(component.qty) || component.qty < 1 || !Number.isSafeInteger(component.qty * line.qty) || peak(componentRows) < component.qty * line.qty)
        throw Error("The booked equipment quantities and inventory records do not match. Reconcile the missing items before completing inspection.");
    }
  }
  for (const listingId of reservedListings) {
    const listingLines = validLines.filter((line: any) => String(line.listingId) === listingId);
    if (!listingLines.length) continue;
    const listingRows = reservations.filter((row: any) => String(row.listingId) === listingId);
    if (!covered(listingLines, listingRows))
      throw Error("The booked equipment quantities and inventory records do not match. Reconcile the missing items before completing inspection.");
    const components = new Set<string>(listingLines.flatMap((line: any) => (line.physicalAllocation?.components ?? []).map((component: any) => String(component.inventoryUnitId))));
    for (const componentId of components) {
      const demands = listingLines.flatMap((line: any) => (line.physicalAllocation?.components ?? []).filter((component: any) => String(component.inventoryUnitId) === componentId).map((component: any) => ({ start: line.start, end: line.end, qty: component.qty * line.qty })));
      if (!covered(demands, listingRows.filter((row: any) => String(row.inventoryUnitId) === componentId)))
        throw Error("The booked equipment quantities and inventory records do not match. Reconcile the missing items before completing inspection.");
    }
  }
}

/** Use the rental's own reserved inventory, not today's editable kit contents. */
export async function returnInspectionSchedule(ctx: any, booking: any, reservationRows?: any[]): Promise<InspectionItem[]> {
  if (booking.returnDecision?.inspection) return booking.returnDecision.inspection.map(({ key, title, sku, inventoryUnitId }: any) => ({ key, title, ...(sku ? { sku } : {}), ...(inventoryUnitId ? { inventoryUnitId } : {}) }));
  const reservations = (reservationRows ?? await ctx.db.query("reservations").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).collect()).filter((r: any) => ["confirmed", "active", "returned"].includes(r.status));
  assertKnownReturnListingsCovered(booking, reservations);
  const handover = await projectItemHandover(ctx, booking, true);
  let inspectionRows = reservations;
  if (handover?.some((item, index) => item.handedOver !== booking.lineItems[index].qty)) {
    const custody = new Map(handover.map((item, index) => [item.lineInstanceId, {
      handedOver: item.handedOver, booked: booking.lineItems[index].qty, listingId: booking.lineItems[index].listingId,
    }]));
    const seen = new Set<string>();
    const allocationError = "Recorded pickup custody does not match the reserved inventory. Review the handover and reservations before completing inspection.";
    inspectionRows = reservations.flatMap((row: any) => {
      const line = custody.get(row.lineInstanceId);
      if (!line || row.listingId !== line.listingId || !Number.isSafeInteger(row.qty) || row.qty < line.booked || row.qty % line.booked !== 0)
        throw Error(allocationError);
      seen.add(row.lineInstanceId);
      const qty = row.qty / line.booked * line.handedOver;
      return qty > 0 ? [{ ...row, qty }] : [];
    });
    if (!inspectionRows.length || seen.size !== custody.size) throw Error(allocationError);
  }
  const groups = new Map<string, any[]>();
  for (const row of inspectionRows) groups.set(String(row.inventoryUnitId), [...(groups.get(String(row.inventoryUnitId)) ?? []), row]);
  const items: { key: string; title: string; sku?: string; inventoryUnitId?: any }[] = [];
  for (const [id, rows] of groups) {
    const unit = await ctx.db.get(rows[0].inventoryUnitId);
    if (!unit) throw Error("A reserved equipment record is missing. Restore it before completing inspection.");
    const quantity = peak(rows);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || items.length + quantity > 500) throw Error("The rental equipment schedule needs manual reconciliation before inspection.");
    for (let index = 0; index < quantity; index++) items.push({ key: `${id}:${index}`, inventoryUnitId: unit._id, title: `${unit.name}${quantity > 1 ? ` · item ${index + 1} of ${quantity}` : ""}`, ...(unit.sku ? { sku: unit.sku } : {}) });
  }
  // Legacy rentals without a physical inventory ledger retain their booked
  // listing identity; they are explicitly labelled as booked-item inspections.
  if (!items.length) for (let line = 0; line < booking.lineItems.length; line++) {
    const item = booking.lineItems[line];
    if (!Number.isSafeInteger(item.qty) || item.qty < 1 || items.length + item.qty > 500) throw Error("The booked item quantities need reconciliation before inspection.");
    for (let index = 0; index < item.qty; index++) items.push({ key: `legacy:${line}:${index}`, title: `${item.title}${item.qty > 1 ? ` · item ${index + 1} of ${item.qty}` : ""}` });
  }
  return items.sort((a, b) => a.key.localeCompare(b.key));
}

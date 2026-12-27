import { explicitUnavailableDates } from "../../shared/listingDateBlocks";
import { boundPairedClaim, pairedResidualForUnit } from "./pairedStockProjection";
import { stockTimePrecision, stockWindow } from "./stockWindows";
import { peak, blockedSet, overlappingIntervals, reservationNeedsInspection } from "../availability";
import { rentalUnavailable } from "./marketingInventory";
import { reservationOccupancy, ReservationEvidenceError } from "./reservationOccupancy";
import { inventoryCapacity, retiredWithKnownCapacity } from "./inventoryCapacity";
import { assertDistinctComponentAllocations, authorizeCompleteAllocationLines, createBookingAllocationReader, storedBookingComponents } from "./bookingComponentAllocation";
import { boundedAllReservationRows, boundedReservationRows, reservationScanBudget, reservationScanExceeded, RELEVANT_RESERVATION_LIMIT, type ReservationScanBudget } from "./boundedReservationRead";
/** Query-local cache only: all checks still use the same live database snapshot. */
export type RentalInventoryCache = { records: Map<string, any>; reservations: Map<string, any[]>; allReservations?: Map<string, any[]>; precision?:Promise<boolean>; occupancy?:Map<string,Promise<any>>; reservationBudget?:ReservationScanBudget };
export class RentalInventoryUnavailableError extends Error {
  readonly code = "RENTAL_INVENTORY_UNAVAILABLE";
  constructor(message: string) { super(message); this.name = "RentalInventoryUnavailableError"; }
}
export class RentalCapacityConflictError extends RentalInventoryUnavailableError {
  constructor(message: string) { super(message); this.name = "RentalCapacityConflictError"; }
}
export async function assertPhysicalRentalInventory(ctx: any, demands: { inventoryUnitId: any; start: number; end: number; pickupTime?: string | null; returnTime?: string | null; qty: number }[], excludeBookingId?: any, cache?: RentalInventoryCache, includeOwnAmendments = false) {
  async function get(id: any) {
    const key = String(id);
    if (cache?.records.has(key)) return cache.records.get(key);
    const record = await ctx.db.get(id);
    cache?.records.set(key, record);
    return record;
  }
  const precision=cache?await(cache.precision??=stockTimePrecision(ctx)):await stockTimePrecision(ctx);
  const scanBudget=cache?(cache.reservationBudget??=reservationScanBudget()):reservationScanBudget();
  const byUnit = new Map<string, { id: any; intervals: any[] }>();
  for (const demand of demands) {
    if (!demand.inventoryUnitId || !Number.isSafeInteger(demand.qty) || demand.qty < 1 || !Number.isSafeInteger(demand.start) || !Number.isSafeInteger(demand.end) || demand.end < demand.start)
      throw Error("Invalid physical inventory demand");
    const key = String(demand.inventoryUnitId);
    const row = byUnit.get(key) ?? { id: demand.inventoryUnitId, intervals: [] };
    row.intervals.push({ ...stockWindow(demand, precision), qty: demand.qty });
    byUnit.set(key, row);
  }
  const paired = excludeBookingId ? await boundPairedClaim(ctx, excludeBookingId) : null;
  for (const row of byUnit.values()) {
    const unit = await get(row.id);
    const owned = inventoryCapacity(unit);
    if (owned === null) {
      // An explicitly retired unit with a valid stock record cannot supply the kit.
      // Distinguish it from missing or malformed mapping so a reviewed substitute can be checked.
      if (retiredWithKnownCapacity(unit))
        throw new RentalInventoryUnavailableError(`${unit.name ?? "An item"} is no longer available`);
      throw Error("Inventory capacity is missing, inactive or invalid");
    }
    // Paired residual verification compares the complete mirror, including
    // anomalous returned/cancelled mirror rows; never use the active-only cache.
    const requireAllRows = !!paired && !!unit.rmv2ItemId;
    if (cache && requireAllRows && !cache.allReservations) cache.allReservations = new Map();
    const reservationCache = requireAllRows ? cache?.allReservations : cache?.reservations;
    let reservations = reservationCache?.get(String(row.id));
    if (!reservations) {
      reservations = requireAllRows ? await boundedAllReservationRows(ctx,row.id,scanBudget) : await boundedReservationRows(ctx,row.id,scanBudget);
      reservationCache?.set(String(row.id), reservations!);
    }
    if(cache&&!cache.occupancy)cache.occupancy=new Map();
    const residual = paired && unit.rmv2ItemId
      ? pairedResidualForUnit(paired.projection, paired.claim, unit.rmv2ItemId, reservations!) : null;
    const relevant = reservations!.filter((r: any) =>
      !(residual && r.source === "hygglo" && !r.bookingId && typeof r.externalRef === "string" &&
        r.externalRef.startsWith(`shared:${unit.rmv2ItemId}:`)) &&
      (!excludeBookingId || r.bookingId !== excludeBookingId ||
        includeOwnAmendments && (r.extensionRequestId !== undefined || r.externalRef !== undefined)) &&
      row.intervals.some(window => reservationNeedsInspection(r, window.start - 2 * 86400000, window.end + 2 * 86400000)));
    if(relevant.length>RELEVANT_RESERVATION_LIMIT)reservationScanExceeded(scanBudget,row.id,"window");
    const occupied = await Promise.all(relevant.map((r: any) => {
        if(!cache||!r._id)return reservationOccupancy(ctx,r);
        const key=String(r._id);if(!cache.occupancy!.has(key))cache.occupancy!.set(key,reservationOccupancy(ctx,r));
        return cache.occupancy!.get(key)!;
      }));
    const existing = occupied.filter((row): row is NonNullable<typeof row> => row !== null);
    if (residual) existing.push(...residual.map(w => ({...w,endExclusive:true})));
    if (row.intervals.some((window) => peak(overlappingIntervals([...existing, ...row.intervals],window.start,window.end,true)) > owned))
      throw new RentalCapacityConflictError(`${unit.name ?? "An item"} is already reserved for those dates`);
  }
}
/** Check the whole proposed order together, including overlapping bundles and quantities. */
export async function rentalInventoryDemands(
  ctx: any,
  lines: any[],
  cache?: RentalInventoryCache,
  bookingId?: any,
) {
  async function get(id: any) {
    const key = String(id);
    if (cache?.records.has(key)) return cache.records.get(key);
    const record = await ctx.db.get(id);
    cache?.records.set(key, record);
    return record;
  }
  const precision=cache?await(cache.precision??=stockTimePrecision(ctx)):await stockTimePrecision(ctx);
  assertDistinctComponentAllocations(lines);
  const demands: {listingId:any;lineInstanceId?:string;inventoryUnitId:any;start:number;end:number;pickupTime?:string|null;returnTime?:string|null;qty:number}[] = [];
  const allocationReader = createBookingAllocationReader(ctx, bookingId);
  await authorizeCompleteAllocationLines(ctx, bookingId, allocationReader, lines);
  for (const line of lines) {
    if (
      !Number.isSafeInteger(line.qty) ||
      line.qty < 1 ||
      !Number.isSafeInteger(line.start) ||
      !Number.isSafeInteger(line.end) ||
      line.end < line.start
    )
      throw Error("Invalid rental dates or quantity");
    stockWindow(line, precision);
    const listing = await get(line.listingId);
    const storedComponents = await storedBookingComponents(ctx, line, bookingId, allocationReader);
    if (!listing || (storedComponents ? !listing.active || listing.suppressed : rentalUnavailable(listing)))
      throw new RentalInventoryUnavailableError("An item is no longer available");
    // Explicit day blocks from the live catalogue are independent of reservations.
    const blocked = blockedSet(explicitUnavailableDates(listing.unavailableDates ?? []));
    if (blocked.unknown) throw new ReservationEvidenceError(`${listing.title} availability is unconfirmed and needs reconciliation before booking`);
    for (let day = line.start; day <= line.end; day += 86400000)
      if (blocked.has(new Date(day).toISOString().slice(0, 10)))
        throw new RentalInventoryUnavailableError(`${listing.title} is unavailable on those dates`);
    const components = storedComponents ?? listing.components;
    if (!Array.isArray(components) || !components.length)
      throw Error("Inventory capacity mapping is missing");
    for (const comp of components) {
      if (!comp || typeof comp.inventoryUnitId !== "string" || !comp.inventoryUnitId || !Number.isSafeInteger(comp.qty) || comp.qty < 1)
        throw Error("Inventory capacity mapping is invalid");
      demands.push({ listingId:line.listingId, ...(line.lineInstanceId ? {lineInstanceId:line.lineInstanceId} : {}), inventoryUnitId: comp.inventoryUnitId, start:line.start, end:line.end, pickupTime:line.pickupTime, returnTime:line.returnTime, qty:comp.qty * line.qty });
    }
  }
  return demands;
}

export async function assertRentalInventory(ctx: any, lines: any[], excludeBookingId?: any, cache?: RentalInventoryCache, includeOwnAmendments = false) {
  const sharedCache = cache ?? { records: new Map(), reservations: new Map() };
  const demands = await rentalInventoryDemands(ctx, lines, sharedCache, excludeBookingId);
  await assertPhysicalRentalInventory(ctx, demands, excludeBookingId, sharedCache, includeOwnAmendments);
}

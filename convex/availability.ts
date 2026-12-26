import { renterError } from "../shared/renterErrors";
import { calendarStockRequest, stockRequest, stockRequestFields, validateCalendarStockRequest, validateCartStockItems } from "./lib/stockRequest";
import { stockTimePrecision, stockWindow, capacityBands, intersectCapacity, windowCapacity, rentalSlots, type CapacityBand } from "./lib/stockWindows";
import { hasFreshSharedStock } from "./lib/shared_stock_sync";
import { boundedReservationRows, noteReservationScanLimit, reservationScanBudget, reservationScanExceeded, RELEVANT_RESERVATION_LIMIT, type ReservationScanBudget } from "./lib/boundedReservationRead";
import { isAllowedReturnTime, rentalWindow, RENTAL_TIME_SLOTS, rentalTimeOptions, londonRentalInstant, type RentalWindowInput } from "../shared/rentalWindow";
import { billableRentalDays, isRentalDayCount, rentalPricingDays } from "../shared/rentalDuration";
import { MAX_RENTAL_DATE_SPAN_DAYS } from "../shared/newRentalDates";
import { query } from "./_generated/server";
import { v } from "convex/values";
import { reservationOccupancy, ReservationEvidenceError } from "./lib/reservationOccupancy";
import { inventoryCapacity, retiredWithKnownCapacity } from "./lib/inventoryCapacity";
import { hasUnknownBasketInventory, isPubliclyBookable } from "./lib/bookability";
import { explicitUnavailableDates } from "../shared/listingDateBlocks";

const DAY = 86400000;

function readableStockCapacity(unit: { active?: boolean; quantityOwned?: number } | null) {
  return retiredWithKnownCapacity(unit) ? 0 : inventoryCapacity(unit);
}

const validStockClock = (time?: string | null) => !time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

function basketStockWindow(item: RentalWindowInput, precision: boolean) {
  if (!validStockClock(item.pickupTime) || !validStockClock(item.returnTime)) return null;
  try {
    return stockWindow(item, precision);
  } catch (error) {
    if (error instanceof Error && (error.message === "Return must be after pickup" ||
      error.message === "This London time is ambiguous or does not exist. Choose another time.")) return null;
    throw error;
  }
}

async function readComponentCapacities(ctx: any, requirements: Map<string, number>, cache?: AvailabilityReadCache) {
  return Promise.all([...requirements].map(async ([id, quantity]) => {
    const loadUnit = () => ctx.db.get(id as any);
    const unit = cache ? await memoRead(cache.inventoryUnits, id, loadUnit) : await loadUnit();
    return { id, quantity, capacity: readableStockCapacity(unit) };
  }));
}

type RetainedStockItem = { listing: { components: { inventoryUnitId: string; qty: number }[] }; quantity: number };

export async function retainedStockWithoutImpossibleQuantities<T extends RetainedStockItem>(ctx: any, items: T[], cache: AvailabilityReadCache) {
  const requirements = items.map(({ listing, quantity }) => {
    const needed = new Map<string, number>();
    for (const component of listing.components) {
      const id = String(component.inventoryUnitId);
      needed.set(id, (needed.get(id) ?? 0) + component.qty * quantity);
    }
    return needed;
  });
  const unitIds = new Set(requirements.flatMap(line => [...line.keys()]));
  // This pruning pass may discard only a proven capacity shortfall. Retain
  // unreadable pools for the normal scoped availability check to reconcile.
  const capacityReads = [...unitIds].map(async id => {
    try { return (await readComponentCapacities(ctx, new Map([[id, 1]]), cache))[0]; }
    catch { return { id, capacity: null }; }
  });
  const capacities = await Promise.all(capacityReads);
  const owned = new Map(capacities.map(({ id, capacity }) => [id, capacity]));
  return items.filter((_, index) => ![...requirements[index]].some(([id, quantity]) => {
    const capacity = owned.get(id);
    return capacity != null && capacity < quantity;
  }));
}

function meetsBasketMinimum(item: RentalWindowInput, minimumDays = 1) {
  return isRentalDayCount(minimumDays) && rentalPricingDays(item.start, item.end, item.pickupTime, item.returnTime) >= minimumDays;
}

/** Unrentable proposals in the basket consume no stock. Actual reservations
 * and overlapping unknown mappings are checked separately by the caller. */
export function bookableBasketStockWindow(listing: unknown, item: RentalWindowInput, precision: boolean) {
  if (!isPubliclyBookable(listing)) return null;
  const blocked = blockedSet(explicitUnavailableDates(listing.unavailableDates ?? []));
  if (dayRange(item.start, item.end).some(day => blocked.has(day))) return null;
  const window = basketStockWindow(item, precision);
  return window && meetsBasketMinimum(item, listing.minimumRentalDays) ? window : null;
}

export function dayRange(startMs: number, endMs: number): string[] {
  const out: string[] = [];
  const d = new Date(startMs);
  d.setUTCHours(0, 0, 0, 0);
  const end = new Date(endMs);
  end.setUTCHours(0, 0, 0, 0);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

type BlockedDates = { unknown: boolean; has(day: string): boolean };

export function blockedSet(raw: string[]): BlockedDates {
  const ranges: Array<{from: string; to: string}> = [];
  let unknown = !Array.isArray(raw);
  const date = (value: unknown): string | null => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null;
    if (value.length > 10 && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value)))) return null;
    const label = value.slice(0, 10), parsed = Date.parse(`${label}T00:00:00Z`);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === label ? label : null;
  };
  for (const entry of Array.isArray(raw) ? raw : []) {
    let from: string | null = null, to: string | null = null;
    if (typeof entry === "string" && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(entry)) {
      from = to = date(entry);
    } else {
      try {
        const value = JSON.parse(entry);
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const keys = ["from", "start", "date", "to", "end"].filter(key => Object.prototype.hasOwnProperty.call(value, key));
          const valid = keys.length > 0 && keys.every(key => date(value[key]) !== null);
          const start = date(value.from ?? value.start ?? value.date);
          const end = date(value.to ?? value.end ?? value.from ?? value.start ?? value.date);
          const conflicting = (value.from !== undefined && value.start !== undefined && date(value.from) !== date(value.start)) ||
            (value.to !== undefined && value.end !== undefined && date(value.to) !== date(value.end)) ||
            (value.date !== undefined && start !== null && end !== null && (date(value.date)! < start || date(value.date)! > end));
          if (valid && !conflicting) { from = start; to = end; }
        }
      } catch {}
    }
    if (!from || !to || from > to) unknown = true;
    else ranges.push({from, to});
  }
  return {unknown, has: day => unknown || ranges.some(range => range.from <= day && day <= range.to)};
}

type UnconfirmedDemand = { start: number; end: number; units?: Set<string> };

function unconfirmedBasketDemand(listing: unknown, window: { start: number; end: number }): UnconfirmedDemand | null {
  if (hasUnknownBasketInventory(listing)) return window;
  if (!isPubliclyBookable(listing) || !blockedSet(explicitUnavailableDates(listing.unavailableDates ?? [])).unknown) return null;
  return { ...window, units: new Set(listing.components.map(component => String(component.inventoryUnitId))) };
}

function sharesDemandPool(demand: UnconfirmedDemand, units: Iterable<string>) {
  if (!demand.units) return true;
  for (const unit of units) if (demand.units.has(unit)) return true;
  return false;
}

function overlapsDemand(demand: UnconfirmedDemand, window: { start: number; end: number }, units: Iterable<string>) {
  return demand.start < window.end && demand.end > window.start && sharesDemandPool(demand, units);
}

export type Iv = { start: number; end: number; qty: number; endExclusive?: boolean };

export type AvailabilityReadCache = {
  listings: Map<string, Promise<any>>;
  inventoryUnits: Map<string, Promise<any>>;
  reservationsByUnit: Map<string, Promise<any[]>>;
  occupancyByReservationId: Map<string, Promise<Iv | null>>;
  stockTimePrecision?: Promise<boolean>;
  sharedStockFresh?: Promise<boolean>;
  reservationBudget: ReservationScanBudget;
};

export function createAvailabilityReadCache(): AvailabilityReadCache {
  return {
    listings: new Map(),
    inventoryUnits: new Map(),
    reservationsByUnit: new Map(),
    occupancyByReservationId: new Map(),
    reservationBudget: reservationScanBudget(),
  };
}

function memoRead<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let value = cache.get(key);
  if (!value) {
    value = load();
    cache.set(key, value);
  }
  return value;
}

export function getAvailabilityListing(ctx: any, listingId: any, cache?: AvailabilityReadCache): Promise<any> {
  return cache
    ? memoRead(cache.listings, String(listingId), () => ctx.db.get(listingId))
    : ctx.db.get(listingId);
}
/** Clip exact upstream windows and inclusive local rental days to the same
 * half-open requested period. A midnight release does not consume the next day. */
export function overlappingIntervals(intervals:Iv[],start:number,end:number,endExclusive=false):Iv[] {
  const until=endExclusive?end:end+DAY;
  return intervals.map(i=>({...i,end:i.endExclusive?i.end:i.end+DAY,endExclusive:true}))
    .filter(i=>i.start<until&&i.end>start)
    .map(i=>({...i,start:Math.max(i.start,start),end:Math.min(i.end,until)}));
}
/** Max concurrent quantity; local ends are inclusive days unless explicitly half-open. */
export function peak(intervals: Iv[]): number {
  const ev: [number, number][] = [];
  for (const i of intervals) {
    ev.push([i.start, i.qty]);
    ev.push([i.endExclusive ? i.end : i.end + DAY, -i.qty]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0,
    mx = 0;
  for (const [, delta] of ev) {
    cur += delta;
    if (cur > mx) mx = cur;
  }
  return mx;
}

async function unitReservations(ctx: any, unitId: any, lo: number, hi: number, excludeBookingId?: string, cache?: AvailabilityReadCache): Promise<Iv[]> {
  const key = String(unitId);
  const budget = cache?.reservationBudget ?? reservationScanBudget();
  const res = cache
    ? await memoRead(cache.reservationsByUnit, key, () => boundedReservationRows(ctx, unitId, budget))
    : await boundedReservationRows(ctx, unitId, budget);
  const relevant = res
    .filter((row: any) => !excludeBookingId || String(row.bookingId) !== excludeBookingId)
    .filter((row: any) => reservationNeedsInspection(row, lo - 2 * DAY, hi + 2 * DAY));
  if (relevant.length > RELEVANT_RESERVATION_LIMIT) reservationScanExceeded(budget, unitId, "window");
  const intervals = await Promise.all(relevant
    .map((row: any) => cache && row._id
      ? memoRead(cache.occupancyByReservationId, String(row._id), () => reservationOccupancy(ctx, row))
      : reservationOccupancy(ctx, row)));
  return overlappingIntervals(intervals.filter((row): row is Iv => !!row), lo, hi, true);
}

/** A request with neither pickup nor return chosen is a date-only request: the
 * renter has not chosen handover clocks yet. A request with one chosen clock keeps
 * the existing window semantics, which already honour that clock. With precise stock windows its
 * availability is "some 09:00-22:00 pickup/return pair fits", the same rule
 * the calendar and time-slot queries use. Judging it on the midnight-to-
 * midnight window lets the 60-minute turnaround around a neighbouring booking
 * spill past midnight and falsely block a day that still has valid slots. */
function isDateOnlyRequest(item: { pickupTime?: string | null; returnTime?: string | null }) {
  return !item.pickupTime && !item.returnTime;
}

type SlotStock = { available: number; partial: boolean; pickupSlots: string[]; returnSlots: string[] };

function slotStock(bands: CapacityBand[], request: RentalWindowInput, pickupAfter: number, minimumRentalDays: number | undefined): SlotStock {
  const slots = rentalSlots(bands, { start: request.start, end: request.end, pickupTime: request.pickupTime || undefined, returnTime: request.returnTime || undefined }, { pickupAfter, minimumRentalDays });
  return { available: slots.available, partial: slots.available > 0 && slots.hasStockConflict, pickupSlots: slots.pickup, returnSlots: slots.return };
}

/** Quantity-aware availability for one listing over [start,end]. The optional
 * exclusion is only for rendering the availability of an existing rental
 * against other reservations; normal storefront checks include every booking. */
export async function listingAvailability(
  ctx: any,
  { listingId, start, end, pickupTime, returnTime, excludeBookingId }: {
    listingId: any;
    start: number;
    end: number;
    pickupTime?: string | null;
    returnTime?: string | null;
    excludeBookingId?: string;
  },
  cache?: AvailabilityReadCache,
) {
  const requested = { start, end, pickupTime, returnTime };
  if (!validStockClock(pickupTime) || !validStockClock(returnTime)) throw renterError("RENTAL_TIME_INVALID", undefined, "Invalid rental time");
  if (!basketStockWindow(requested, false)) return { available: 0, owned: 0 };
  const stockFresh = cache
    ? await (cache.sharedStockFresh ??= hasFreshSharedStock(ctx))
    : await hasFreshSharedStock(ctx);
  if (!stockFresh) return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
  const precision = cache
    ? await (cache.stockTimePrecision ??= stockTimePrecision(ctx))
    : await stockTimePrecision(ctx);
  const window = basketStockWindow(requested, precision);
  if (!window) return { available: 0, owned: 0 };
  const l = await getAvailabilityListing(ctx, listingId, cache);
  if (!isPubliclyBookable(l)) return { available: 0, owned: 0 };
  if (!excludeBookingId && (!hasFuturePickup(start, end, Date.now(), pickupTime, returnTime) ||
      !meetsBasketMinimum({ start, end, pickupTime, returnTime }, l.minimumRentalDays)))
    return { available: 0, owned: 0 };
  const blocks = blockedSet(explicitUnavailableDates(l.unavailableDates ?? []));
  if (blocks.unknown) return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
  if (dayRange(start, end).some(day => blocks.has(day)))
    return { available: 0, owned: 0, blocked: true };

  let minAvail = Infinity;
  let owned = Infinity;
  const requirements = new Map<string, number>();
  for (const comp of l.components) {
    const unitId = String(comp.inventoryUnitId);
    requirements.set(unitId, (requirements.get(unitId) ?? 0) + comp.qty);
  }
  const capacities = await readComponentCapacities(ctx, requirements, cache);
  if (capacities.some(({ capacity, quantity }) => capacity !== null && capacity < quantity))
    return { available: 0, owned: 0 };
  const flexible = precision && isDateOnlyRequest(requested);
  const span = flexible ? stockWindow({ start, end }, false) : window;
  let bands: CapacityBand[] | null = null;
  for (const { id: unitId, quantity: qty, capacity: ownedQ } of capacities) {
    if (ownedQ === null) return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
    owned = Math.min(owned, Math.floor(ownedQ / qty));
    let ivs: Iv[];
    try {
      ivs = await unitReservations(ctx, unitId, span.start, span.end, excludeBookingId, cache);
    } catch {
      return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
    }
    if (flexible) {
      const next = capacityBands(ivs, ownedQ, qty, span.start, span.end);
      bands = bands === null ? next : intersectCapacity(bands, next);
      continue;
    }
    const free = Math.max(0, ownedQ - peak(ivs));
    minAvail = Math.min(minAvail, Math.floor(free / qty));
  }
  const ownedCount = owned === Infinity ? 0 : owned;
  if (flexible) {
    // An existing rental rendered against other reservations may already be in the past.
    const slots = slotStock(bands ?? [], requested, excludeBookingId ? -Infinity : Date.now(), l.minimumRentalDays);
    return { available: slots.available, owned: ownedCount, ...(slots.partial ? { partial: true } : {}) };
  }
  return { available: minAvail === Infinity ? 0 : minAvail, owned: ownedCount };
}

export const forListing = query({
  args: stockRequestFields,
  handler: (ctx, request) => listingAvailability(ctx, request),
});

/**
 * Cart-level, UNIT-aware check: aggregates demand per physical unit across ALL
 * cart lines (respecting each bundle's BOM qty) plus site + Hygglo + subscription
 * reservations, then flags every listing that pushes any shared unit over stock.
 */
async function cartAvailability(ctx: any, items: any[]) {
    validateCartStockItems(items);
    if (items.length === 0) return { grouped: {}, lines: [] };
    const demandedFor = (listingId: string) => items.reduce((sum, item) => sum + (String(item.listingId) === listingId ? (item.qty ?? 1) : 0), 0);
    if (!await hasFreshSharedStock(ctx)) {
      const lines = items.map(item => ({
      available: 0,
      demanded: item.qty ?? 1,
      ok: null,
      stockStatus: "refresh_required" as const,
      }));
      return { grouped: Object.fromEntries(items.map(item => [String(item.listingId), { ...lines[0], demanded: demandedFor(String(item.listingId)) }])), lines };
    }
    const precision=await stockTimePrecision(ctx);
    const now = Date.now();
    const invalid = new Set<string>();
    const unconfirmedBlocks = new Set<number>();
    const requestedWindows = items.map(item => basketStockWindow(item, precision));
    const windows = items.map((item, index) => requestedWindows[index] ?? stockWindow({ start: item.start, end: item.end }, false));

    // resolve each cart line's components
    const lines: { index:number; listingId: string; start: number; end: number; qty:number; comps: any[] }[] = [];
    const unknownDemand: UnconfirmedDemand[] = [];
    for (const [index,it] of items.entries()) {
      if (requestedWindows[index] && !hasFuturePickup(it.start, it.end, now, it.pickupTime, it.returnTime)) {
        invalid.add(it.listingId);
        continue;
      }
      const l = await ctx.db.get(it.listingId);
      const unconfirmed = unconfirmedBasketDemand(l, windows[index]);
      if (unconfirmed) unknownDemand.push(unconfirmed);
      const blocks = blockedSet(explicitUnavailableDates(l?.unavailableDates ?? []));
      if (isPubliclyBookable(l) && blocks.unknown && requestedWindows[index]) {
        unconfirmedBlocks.add(index);
        continue;
      }
      if (!isPubliclyBookable(l) ||
          dayRange(it.start, it.end).some(day => blocks.has(day)) ||
          !requestedWindows[index] || !meetsBasketMinimum(it, l.minimumRentalDays)) {
        invalid.add(it.listingId);
      } else {
        const components=new Map<string,number>();
        for(const c of l.components)components.set(String(c.inventoryUnitId),(components.get(String(c.inventoryUnitId))??0)+c.qty);
        lines.push({ index, listingId: it.listingId, ...windows[index], qty:it.qty??1, comps:[...components].map(([inventoryUnitId,qty])=>({inventoryUnitId,qty})) });
      }
    }

    // Shares inventory and reservation reads while evaluating each line's
    // own window. An uncertain later reservation does not spoil earlier hires.
    const unitIds = new Set<string>();
    for (const ln of lines) for (const c of ln.comps) unitIds.add(c.inventoryUnitId);
    const owned: Record<string, number> = {};
    const cache = createAvailabilityReadCache();
    for (const uid of unitIds) {
      const unit: any = await ctx.db.get(uid as any);
      const capacity = readableStockCapacity(unit);
      if (capacity !== null) owned[uid] = capacity;
    }

    const exceedsCapacity = (line: typeof lines[number]) => line.comps.some(component => {
      const capacity = owned[component.inventoryUnitId];
      return capacity !== undefined && capacity < component.qty * line.qty;
    });
    const viableLines = lines.filter(line => !exceedsCapacity(line));
    // Build shared basket demand once, but evaluate it within each requested
    // period. A shortage for another hire must not mark an unrelated date as
    // unavailable, even when both listings use the same physical pool.
    const cartIvs: Record<string, Array<Iv & { lineIndex: number }>> = {};
    for (const uid of unitIds) {
      cartIvs[uid] = [];
      for (const ln of viableLines)
        for (const c of ln.comps)
          if (c.inventoryUnitId === uid) cartIvs[uid].push({ start: ln.start, end: ln.end, qty: c.qty*ln.qty,endExclusive:true, lineIndex: ln.index });
    }

    // per-listing result
    const groups = new Map<string, typeof lines>();
    for (const ln of lines) {
      const g = groups.get(ln.listingId);
      if (g) g.push(ln);
      else groups.set(ln.listingId, [ln]);
    }
    const result: Record<string, { available: number; demanded: number; ok: boolean | null; stockStatus?: "refresh_required" }> = {};
    const perLine: { available: number; demanded: number; ok: boolean | null; stockStatus?: "refresh_required"; partial?: boolean }[] = items.map((item, index) => ({ available: 0, demanded: item.qty ?? 1, ok: false }));
    for (const ln of viableLines) {
      if (ln.comps.some(component => owned[component.inventoryUnitId] === undefined) ||
          unknownDemand.some(demand => overlapsDemand(demand, ln, ln.comps.map(component => component.inventoryUnitId)))) {
        perLine[ln.index] = {available:0,demanded:ln.qty,ok:null,stockStatus:"refresh_required"};
        continue;
      }
      try {
        const request = items[ln.index];
        if (precision && isDateOnlyRequest(request)) {
          // Date-only line: bookable when some 09:00-22:00 pickup/return pair
          // fits alongside reservations and the other basket lines.
          const span = stockWindow({ start: request.start, end: request.end }, false);
          const listing = await ctx.db.get(request.listingId);
          let bands: CapacityBand[] | null = null;
          let fits = true;
          for (const { inventoryUnitId, qty } of ln.comps) {
            const reservations = await unitReservations(ctx, inventoryUnitId, span.start, span.end, undefined, cache);
            const others = cartIvs[inventoryUnitId].filter(iv => iv.lineIndex !== ln.index);
            const next = capacityBands([...reservations, ...others], owned[inventoryUnitId], qty * ln.qty, span.start, span.end);
            bands = bands === null ? next : intersectCapacity(bands, next);
          }
          const slots = slotStock(bands ?? [], request, now, listing?.minimumRentalDays);
          fits = slots.available >= 1;
          perLine[ln.index] = { available: slots.available, demanded: ln.qty, ok: fits, ...(slots.partial ? { partial: true } : {}) };
          continue;
        }
        const byComponent = await Promise.all(ln.comps.map(async ({inventoryUnitId, qty}) => {
          const reservations = await unitReservations(ctx, inventoryUnitId, ln.start, ln.end, undefined, cache);
          const capacity = owned[inventoryUnitId];
          return {
            available: Math.floor(Math.max(0, capacity - peak(reservations)) / qty),
            ok: peak(overlappingIntervals([...reservations, ...cartIvs[inventoryUnitId]], ln.start, ln.end, true)) <= capacity,
          };
        }));
        perLine[ln.index] = { available: Math.min(...byComponent.map(item => item.available)), demanded: ln.qty, ok: byComponent.every(item => item.ok) };
      } catch {
        perLine[ln.index] = {available:0,demanded:ln.qty,ok:null,stockStatus:"refresh_required"};
      }
    }
    for (const id of invalid) result[id] = { available: 0, demanded: demandedFor(String(id)), ok: false };
    for (const [listingId, g] of groups) {
      if (invalid.has(listingId)) continue;
      if (g.some(ln => perLine[ln.index].ok === null)) { result[listingId] = {available:0,demanded:demandedFor(listingId),ok:null,stockStatus:"refresh_required"}; continue; }
      const ok = g.every(ln => perLine[ln.index].ok === true);
      const available = Math.min(...g.map(ln => perLine[ln.index].available));
      result[listingId] = { available, demanded: demandedFor(listingId), ok };
    }
    for (const index of unconfirmedBlocks) {
      const item = items[index];
      perLine[index] = { available: 0, demanded: item.qty ?? 1, ok: null, stockStatus: "refresh_required" };
      if (!invalid.has(item.listingId))
        result[item.listingId] = { ...perLine[index], demanded: demandedFor(item.listingId) };
    }
    return { grouped: result, lines: perLine };
}

export const forCart = query({
  args: { items: v.array(stockRequest) },
  handler: async (ctx, { items }) => (await cartAvailability(ctx, items)).grouped,
});

export const forCartLines = query({
  args: { items: v.array(stockRequest), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { items }) => cartAvailability(ctx, items),
});

const NEXT_AVAILABLE_DAYS = 90;
const NEXT_AVAILABILITY_RESERVATION_LIMIT = RELEVANT_RESERVATION_LIMIT;

export function reservationNeedsInspection(row: any, endFloor: number, startCeiling: number): boolean {
  if (!["confirmed", "active", "hold"].includes(row.status)) return false;
  // A valid future start cannot overlap the requested window even if its
  // return is missing. Other malformed windows still require review.
  if (Number.isSafeInteger(row.start) && row.start > startCeiling && !Number.isSafeInteger(row.end)
      && Number.isSafeInteger(row.qty) && row.qty > 0) return false;
  if (!Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end < row.start ||
      row.endExclusive && row.end === row.start) return true;
  // An invalid shared or unattributed row still makes the source uncertain.
  // For a website allocation, its valid dates bound where its quantity matters.
  if ((!Number.isSafeInteger(row.qty) || row.qty < 1) && row.source !== "site") return true;
  return row.end >= endFloor && row.start <= startCeiling;
}

type NextAvailabilityLine = {
  request: any;
  index: number;
  listing: any;
  requirements: Map<string, number>;
  window: Iv;
  invalidTimeOrder: boolean;
  futurePickup: boolean;
  blockedNow: boolean;
  blockedDates: BlockedDates;
  inventoryValid: boolean;
};

function firstAvailableRentalPair(
  bands: CapacityBand[], start: number, end: number, now: number, precision: boolean, minimumDays: number,
  preferred: Pick<RentalWindowInput, "pickupTime" | "returnTime">, unconfirmedWindows: { start: number; end: number }[],
) {
  let hasUnconfirmedPair = false;
  const starts = rentalTimeOptions(preferred.pickupTime)
    .map(time => ({ time, at: londonRentalInstant(start, time) }))
    .filter(slot => slot.at > now)
    .sort((a, b) => Number(a.time !== preferred.pickupTime) - Number(b.time !== preferred.pickupTime));
  const ends = rentalTimeOptions(preferred.returnTime)
    .map(time => ({ time, at: londonRentalInstant(end, time) }))
    .sort((a, b) => Number(a.time !== preferred.returnTime) - Number(b.time !== preferred.returnTime));
  for (const first of starts) {
    const returns = ends.filter(last => last.at > first.at && billableRentalDays(last.at - first.at) >= minimumDays);
    for (const last of returns) {
      const window = stockWindow({ start, end, pickupTime: first.time, returnTime: last.time }, precision);
      if (!windowCapacity(bands, window.start, window.end)) continue;
      if (unconfirmedWindows.some(other => other.start < window.end && other.end > window.start)) {
        hasUnconfirmedPair = true;
        continue;
      }
      return { pair: { pickupTime: first.time, returnTime: last.time }, hasUnconfirmedPair };
    }
  }
  return { pair: null, hasUnconfirmedPair };
}

/** Without a chosen pickup, use the last slot that leaves room for a return. */
export function hasFuturePickup(start: number, end: number, now: number, selectedPickup?: string | null, selectedReturn?: string | null) {
  if ((selectedPickup && !isAllowedReturnTime(selectedPickup)) ||
      (selectedReturn && !isAllowedReturnTime(selectedReturn))) return false;
  const returnTime = selectedReturn || RENTAL_TIME_SLOTS[RENTAL_TIME_SLOTS.length - 1];
  const pickupTime = selectedPickup || RENTAL_TIME_SLOTS.findLast(time => start < end || time < returnTime);
  if (!pickupTime) return false;
  const pickupAt = londonRentalInstant(start, pickupTime);
  return pickupAt > now && pickupAt < londonRentalInstant(end, returnTime);
}

function canFitCalendarMinimum(start: number, end: number, now: number, minimumDays: number, pickupTime?: string, returnTime?: string, resolveInstant = londonRentalInstant) {
  if (!isRentalDayCount(minimumDays) || (pickupTime && !isAllowedReturnTime(pickupTime)) ||
      (returnTime && !isAllowedReturnTime(returnTime))) return false;
  const returnAt = resolveInstant(end, returnTime || RENTAL_TIME_SLOTS[RENTAL_TIME_SLOTS.length - 1]);
  const pickups = pickupTime ? [pickupTime] : RENTAL_TIME_SLOTS;
  for (const time of pickups) {
    const pickupAt = resolveInstant(start, time);
    if (pickupAt <= now) continue;
    return pickupAt < returnAt && billableRentalDays(returnAt - pickupAt) >= minimumDays;
  }
  return false;
}

/**
 * Find one later rental window for selected basket lines. Each suggestion is
 * checked against the rest of the unchanged basket and the same physical-unit
 * reservation pools used by forCart. Reads are bounded to the 90-day search
 * horizon plus the longest supported 365-day rental lookback.
 */
export const nextAvailableForCart = query({
  args: {
    items: v.array(stockRequest),
    lineIndices: v.array(v.number()),
    readAttempt: v.optional(v.number()),
  },
  handler: async (ctx, { items, lineIndices }) => {
    if (items.length > 100 || lineIndices.length > items.length || lineIndices.some((index) =>
      !Number.isSafeInteger(index) || index < 0 || index >= items.length
    ) || new Set(lineIndices).size !== lineIndices.length) throw renterError("BASKET_INVALID", undefined, "Invalid next availability request");
    if (!lineIndices.length) return [];
    for (const item of items) {
      stockWindow({start:item.start,end:item.end},false);
      if (!Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1 || (item.qty ?? 1) > 100) throw renterError("BASKET_INVALID", undefined, "Invalid next availability rental dates or quantity");
    }
    if (!await hasFreshSharedStock(ctx)) return lineIndices.map(lineIndex => ({
      lineIndex,
      currentlyAvailable: false,
      suggestion: null,
      searchedDays: NEXT_AVAILABLE_DAYS,
      stockStatus: "refresh_required" as const,
    }));

    const now = Date.now();
    const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(now)) + "T00:00:00.000Z").getTime();
    const precision = await stockTimePrecision(ctx);
    const listingRecords = new Map<string, any>();
    for (const item of items) {
      const id = String(item.listingId);
      if (!listingRecords.has(id)) listingRecords.set(id, await ctx.db.get(item.listingId));
    }

    const lines: NextAvailabilityLine[] = items.map((request, index) => {
      const listing = listingRecords.get(String(request.listingId));
      const requirements = new Map<string, number>();
      const components = listing?.components;
      const inventoryValid = isPubliclyBookable(listing);
      if (inventoryValid) for (const component of components) {
        const unitId = String(component.inventoryUnitId);
        requirements.set(unitId, (requirements.get(unitId) ?? 0) + component.qty);
      }
      const requestedWindow = basketStockWindow(request, precision);
      const invalidTimeOrder = !requestedWindow;
      const window = { ...(requestedWindow ?? stockWindow({ start: request.start, end: request.end }, false)), qty: 1 };
      const futurePickup = hasFuturePickup(request.start, request.end, now, request.pickupTime, request.returnTime);
      const blockedDates = blockedSet(explicitUnavailableDates(listing?.unavailableDates ?? []));
      const blockedNow = inventoryValid && dayRange(request.start, request.end).some((day) => blockedDates.has(day));
      return { request, index, listing, requirements, window, invalidTimeOrder, futurePickup, blockedNow, blockedDates, inventoryValid };
    });

    const plans = new Map<number, { firstStart: number; lastStart: number; duration: number; from: number; until: number }>();
    for (const index of lineIndices) {
      const line = lines[index];
      const minimumDays = line.listing?.minimumRentalDays ?? 1;
      if (!line.inventoryValid || line.blockedDates.unknown || !isRentalDayCount(minimumDays) || minimumDays > MAX_RENTAL_DATE_SPAN_DAYS + 1) continue;
      const firstStart = Math.max(line.request.start, today);
      const lastStart = firstStart + (NEXT_AVAILABLE_DAYS - 1) * DAY;
      const duration = Math.max(line.request.end - line.request.start, (minimumDays - 1) * DAY);
      const firstWindow = stockWindow({ start: firstStart, end: firstStart + duration, pickupTime: "09:00", returnTime: "22:00" }, precision);
      const lastWindow = stockWindow({ start: lastStart, end: lastStart + duration, pickupTime: "09:00", returnTime: "22:00" }, precision);
      const includeCurrent = line.request.start >= today;
      plans.set(index, {
        firstStart,
        lastStart,
        duration,
        from: includeCurrent ? Math.min(firstWindow.start, line.window.start) : firstWindow.start,
        until: includeCurrent ? Math.max(lastWindow.end, line.window.end) : lastWindow.end,
      });
    }

    const unitSearchWindows = new Map<string, Array<{ lineIndex: number; from: number; until: number }>>();
    for (const [index, plan] of plans) for (const unitId of lines[index].requirements.keys()) {
      const windows = unitSearchWindows.get(unitId) ?? [];
      windows.push({ lineIndex: index, from: plan.from, until: plan.until });
      unitSearchWindows.set(unitId, windows);
    }
    const relevantUnits = new Set(unitSearchWindows.keys());
    for (const line of lines) if (line.inventoryValid)
      for (const id of line.requirements.keys()) relevantUnits.add(id);
    const owned = Object.fromEntries(await Promise.all([...relevantUnits].map(async id => [
      id, readableStockCapacity(await ctx.db.get(id as any) as any),
    ] as const)));
    const exceedingCapacity = new Set(lines.filter(line => [...line.requirements].some(([id, quantity]) =>
      owned[id] !== null && owned[id] < quantity * (line.request.qty ?? 1))).map(line => line.index));
    const reservations = new Map<number, Map<string, Iv[]>>();
    const unconfirmedLines = new Set<number>();
    const scanBudget = reservationScanBudget();
    for (const [unitId, windows] of unitSearchWindows) {
      const checkedWindows = windows.filter(window => !exceedingCapacity.has(window.lineIndex));
      if (!checkedWindows.length) continue;
      if (owned[unitId] === null) {
        for (const window of checkedWindows) unconfirmedLines.add(window.lineIndex);
        continue;
      }
      let rows: any[];
      try { rows = await boundedReservationRows(ctx, unitId, scanBudget); }
      catch { for (const window of checkedWindows) unconfirmedLines.add(window.lineIndex); continue; }
      const readOccupancy = new Map<string, ReturnType<typeof reservationOccupancy>>();
      for (const window of checkedWindows) {
        if (unconfirmedLines.has(window.lineIndex)) continue;
        // Legacy rows may store a UTC label rather than a physical instant.
        // Leave room for London normalization at both ends of each search.
        const relevant = rows.filter((row: any) => reservationNeedsInspection(row, window.from - 2 * DAY, window.until + 2 * DAY));
        if (relevant.length > NEXT_AVAILABILITY_RESERVATION_LIMIT) {
          noteReservationScanLimit(scanBudget, unitId, "window");
          unconfirmedLines.add(window.lineIndex);
          continue;
        }
        try {
          const intervals: (Iv|null)[] = await Promise.all(relevant.map((row: any) =>
            memoRead(readOccupancy, String(row._id), () => reservationOccupancy(ctx, row, now))));
          const lineReservations = reservations.get(window.lineIndex) ?? new Map<string, Iv[]>();
          lineReservations.set(unitId, intervals.filter((interval): interval is Iv => !!interval &&
            interval.start < window.until && interval.end > window.from));
          reservations.set(window.lineIndex, lineReservations);
        } catch {
          unconfirmedLines.add(window.lineIndex);
        }
      }
    }

    const cartByUnit: Record<string, Array<Iv & { lineIndex: number }>> = {};
    for (const line of lines) {
      if (exceedingCapacity.has(line.index) || !line.inventoryValid || line.blockedNow || line.invalidTimeOrder || !line.futurePickup || !meetsBasketMinimum(line.request, line.listing.minimumRentalDays)) continue;
      for (const [unitId, componentQty] of line.requirements) {
        if (!unitSearchWindows.has(unitId)) continue;
        (cartByUnit[unitId] ??= []).push({ ...line.window, qty: componentQty * (line.request.qty ?? 1), lineIndex: line.index });
      }
    }

    const unknownWindows = lines.flatMap(line => {
      if (!line.futurePickup && !line.invalidTimeOrder) return [];
      const demand = unconfirmedBasketDemand(line.listing, line.window);
      return demand ? [demand] : [];
    });
    const result = new Map<number, { lineIndex: number; currentlyAvailable: boolean; suggestion: { start: number; end: number; pickupTime: string; returnTime: string } | null; searchedDays: number; stockStatus?: "listing_unconfirmed" | "refresh_required" | "capacity_shortfall" }>();
    for (const lineIndex of lineIndices) {
      const line = lines[lineIndex];
      const plan = plans.get(lineIndex);
      const minimumDays = line.listing?.minimumRentalDays ?? 1;
      if (line.inventoryValid && line.blockedDates.unknown) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: 0, stockStatus: "refresh_required" });
        continue;
      }
      if (!line.inventoryValid || !plan || !isRentalDayCount(minimumDays)) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "listing_unconfirmed" });
        continue;
      }
      if (exceedingCapacity.has(lineIndex)) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: 0, stockStatus: "capacity_shortfall" });
        continue;
      }
      if (unconfirmedLines.has(lineIndex)) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "refresh_required" });
        continue;
      }

      let bands: CapacityBand[] | null = null;
      for (const [unitId, componentQty] of line.requirements) {
        const otherBasket = (cartByUnit[unitId] ?? []).filter((entry) => entry.lineIndex !== lineIndex);
        const capacity = capacityBands(
          [...(reservations.get(lineIndex)?.get(unitId) ?? []), ...otherBasket],
          owned[unitId] ?? 0,
          componentQty * (line.request.qty ?? 1),
          plan.from,
          plan.until,
        );
        bands = bands === null ? capacity : intersectCapacity(bands, capacity);
      }

      const relevantUnknown = unknownWindows.filter(demand => sharesDemandPool(demand, line.requirements.keys()));
      const overlapsUnknown = (window: { start: number; end: number }) =>
        relevantUnknown.some(other => other.start < window.end && other.end > window.start);
      const currentWindowAvailable = line.request.start >= today && !line.blockedNow && !line.invalidTimeOrder && !overlapsUnknown(line.window) &&
        line.futurePickup &&
        rentalPricingDays(line.request.start, line.request.end, line.request.pickupTime, line.request.returnTime) >= minimumDays &&
        (precision && isDateOnlyRequest(line.request)
          ? firstAvailableRentalPair(bands ?? [], line.request.start, line.request.end, now, precision, minimumDays, line.request, relevantUnknown).pair !== null
          : windowCapacity(bands ?? [], line.window.start, line.window.end) > 0);
      if (currentWindowAvailable) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: true, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS });
        continue;
      }

      const blocks = line.blockedDates;
      const { duration } = plan;
      const durationDays = duration / DAY;
      const blockedDays = dayRange(plan.firstStart, plan.lastStart + duration);
      const blockedPrefix = [0];
      for (const day of blockedDays) blockedPrefix.push(blockedPrefix[blockedPrefix.length - 1] + Number(blocks.has(day)));
      let suggestion: { start: number; end: number; pickupTime: string; returnTime: string } | null = null;
      let unknownPreventedSearch = overlapsUnknown(line.window);
      for (let offset = 0; offset < NEXT_AVAILABLE_DAYS && !suggestion; offset++) {
        const start = plan.firstStart + offset * DAY;
        const end = start + duration;
        if (blockedPrefix[offset + durationDays + 1] - blockedPrefix[offset]) continue;
        const dayWindow = stockWindow({ start, end }, false);
        const nearbyUnknown = relevantUnknown.filter(other => other.start < dayWindow.end && other.end > dayWindow.start);
        const { pair, hasUnconfirmedPair } = firstAvailableRentalPair(bands ?? [], start, end, now, precision, minimumDays, line.request, nearbyUnknown);
        unknownPreventedSearch ||= hasUnconfirmedPair;
        if (pair) suggestion = { start, end, pickupTime: pair.pickupTime, returnTime: pair.returnTime };
      }
      result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion, searchedDays: NEXT_AVAILABLE_DAYS, ...(!suggestion && unknownPreventedSearch ? {stockStatus:"refresh_required" as const} : {}) });
    }
    return lineIndices.map((lineIndex) => result.get(lineIndex)!);
  },
});

/** One visible month, loading each shared physical pool once. Capacity is
 * evaluated with the existing basket plus ONE prospective listing per day. */
export const forCalendar = query({
  args: { ...calendarStockRequest, readAttempt:v.optional(v.number()) },
  handler: async (ctx, {listingId, monthStart, rangeStart, items,pickupTime,returnTime}) => {
    const days = validateCalendarStockRequest({monthStart, rangeStart, items});
    const refreshRequired = () => Object.fromEntries(Array.from({length: days}, (_, index) => {
      const key = new Date(monthStart + index * DAY).toISOString().slice(0, 10);
      return [key, { ok: false, available: 0, stockStatus: "refresh_required" as const }];
    }));
    if (!await hasFreshSharedStock(ctx)) return refreshRequired();
    const precision=await stockTimePrecision(ctx);
    const records=new Map<string,any>();
    for(const id of new Set([String(listingId),...items.map(i=>String(i.listingId))]))records.set(id,await ctx.db.get(id as any));
    const listing=records.get(String(listingId));
    const valid=isPubliclyBookable;
    const now = Date.now();
    const activeItems = items.filter(item => hasFuturePickup(item.start, item.end, now, item.pickupTime, item.returnTime));
    const requirements = new Map<string, number>();
    if (valid(listing)) for (const component of listing.components) {
      const id = String(component.inventoryUnitId);
      requirements.set(id, (requirements.get(id) ?? 0) + component.qty);
    }
    const unknownWindows = activeItems.flatMap(item => {
      const window = basketStockWindow(item, precision) ?? stockWindow({ start: item.start, end: item.end }, false);
      const demand = unconfirmedBasketDemand(records.get(String(item.listingId)), window);
      return demand ? [demand] : [];
    });
    const hasUnknown = (start: number, end: number) => {
      const window = basketStockWindow({ start, end, pickupTime, returnTime }, precision)
        ?? stockWindow({ start, end }, false);
      return unknownWindows.some(demand => overlapsDemand(demand, window, requirements.keys()));
    };
    const retainedStock = activeItems.flatMap(item => {
      const retained = records.get(String(item.listingId));
      if (!valid(retained)) return [];
      const window = bookableBasketStockWindow(retained, item, precision);
      return window ? [{ listing: retained, window, quantity: item.qty ?? 1 }] : [];
    });
    const cache = createAvailabilityReadCache();
    const capacities = await readComponentCapacities(ctx, requirements, cache);
    if (capacities.some(({ capacity, quantity }) => capacity !== null && capacity < quantity))
      return Object.fromEntries(Array.from({ length: days }, (_, index) => [
        new Date(monthStart + index * DAY).toISOString().slice(0, 10), { ok: false, available: 0 },
      ]));

    const stockItems = await retainedStockWithoutImpossibleQuantities(ctx, retainedStock, cache);
    const owned:Record<string,number>={},occupied:Record<string,Iv[]>={},cart:Record<string,Iv[]>={};
    const datedStockIssues: { start: number; end: number }[] = [];
    const lastCalendarDay = monthStart + (days - 1) * DAY;
    const earliestStart = Math.min(monthStart, rangeStart ?? monthStart);
    const latestEnd = Math.max(lastCalendarDay, rangeStart ?? lastCalendarDay);
    const reservationEndFloor=stockWindow({start:earliestStart,end:earliestStart},false).start-2*DAY;
    const reservationStartCeiling=stockWindow({start:latestEnd,end:latestEnd},false).end+2*DAY;
    for(const { id: uid, capacity } of capacities){
      if (capacity === null) return refreshRequired();
      owned[uid] = capacity;
      let rows: any[];
      try { rows=(await boundedReservationRows(ctx, uid, cache.reservationBudget)).filter(row=>reservationNeedsInspection(row,reservationEndFloor,reservationStartCeiling)); }
      catch { return refreshRequired(); }
      if(rows.length>NEXT_AVAILABILITY_RESERVATION_LIMIT){noteReservationScanLimit(cache.reservationBudget,uid,"window");return refreshRequired();}
      try {
        occupied[uid] = (await Promise.all(rows.map(async row => {
          try {
            return await reservationOccupancy(ctx, row);
          } catch (error) {
            if (!(error instanceof ReservationEvidenceError) || row.source !== "site" ||
                Number.isSafeInteger(row.qty) && row.qty > 0 ||
                !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) ||
                row.end < row.start || row.endExclusive && row.end === row.start) throw error;
            datedStockIssues.push({ start: row.start - 2 * DAY, end: row.end + 2 * DAY });
            return null;
          }
        }))).filter((row): row is NonNullable<typeof row> => row !== null);
      }
      catch { return refreshRequired(); }
      cart[uid] = stockItems.flatMap(({ listing, window, quantity }) => listing.components
        .filter(component => String(component.inventoryUnitId) === uid)
        .map(component => ({ ...window, qty: component.qty * quantity })));
    }
    const blocks=blockedSet(explicitUnavailableDates(listing?.unavailableDates??[])),result:Record<string,{ok:boolean;available:number;partial?:boolean;pickupSlots?:string[];returnSlots?:string[];precision?:boolean;stockStatus?:"refresh_required"}>={};
    if (valid(listing) && blocks.unknown) return refreshRequired();
    const pickupAfter = Date.now();
    const hasDatedStockIssue = (start: number, end: number) => {
      if (!datedStockIssues.length) return false;
      const window = stockWindow({ start, end }, false);
      return datedStockIssues.some(issue => issue.start <= window.end && issue.end >= window.start);
    };
    if(precision){
      const from=londonRentalInstant(Math.min(monthStart,rangeStart??monthStart),"00:00");
      const until=londonRentalInstant(latestEnd+DAY,"00:00");
      let bands:CapacityBand[]|null=null;
      for(const [uid,qty] of requirements){const next=capacityBands([...occupied[uid],...cart[uid]],owned[uid],qty,from,until);bands=bands===null?next:intersectCapacity(bands,next);}
      for(let n=0;n<days;n++){
        const day = monthStart + n * DAY, key = new Date(day).toISOString().slice(0,10);
        const start = Math.min(day, rangeStart ?? day), end = Math.max(day, rangeStart ?? day);
        const minimumRentalDays = rangeStart !== undefined ? listing?.minimumRentalDays : undefined;
        const selectable = valid(listing) && end-start<=365*DAY && !dayRange(start,end).some(day=>blocks.has(day));
        const slots=selectable?rentalSlots(bands??[],{start,end,pickupTime,returnTime},{pickupAfter,minimumRentalDays}):{hasStockConflict:false,pickup:[],return:[],available:0,pickupBoundarySlots:[],returnBoundarySlots:[],validPairs:[]};
        if (slots.available > 0 && (hasUnknown(start,end) || hasDatedStockIssue(start,end))) {
          result[key] = {ok:false,available:0,stockStatus:"refresh_required"};
          continue;
        }
        result[key]={ok:slots.available>=1,available:slots.available,partial:slots.available>0&&slots.hasStockConflict,pickupSlots:slots.pickup,returnSlots:slots.return,precision:true};
      }
      return result;
    }
    for(let n=0;n<days;n++){
      const day = monthStart + n * DAY, key = new Date(day).toISOString().slice(0,10);
      let available=0,ok=false;
      const start = Math.min(day, rangeStart ?? day), end = Math.max(day, rangeStart ?? day);
      // An all-day stock source still cannot make an elapsed pickup bookable.
      // For a same-day rental at least one later return slot must remain.
      const minimumDays = rangeStart !== undefined ? listing?.minimumRentalDays ?? 1 : 1;
      const fitsTime = minimumDays === 1
        ? hasFuturePickup(start,end,pickupAfter,pickupTime,returnTime)
        : canFitCalendarMinimum(start,end,pickupAfter,minimumDays,pickupTime,returnTime);
      if(valid(listing)&&end-start<=365*DAY&&fitsTime&&!dayRange(start,end).some(day=>blocks.has(day))){
        const window=stockWindow({start,end},false);
        available=Math.min(...[...requirements].map(([uid,qty])=>Math.floor(Math.max(0,owned[uid]-peak(overlappingIntervals([...occupied[uid],...cart[uid]],window.start,window.end,true)))/qty)));
        ok=available>=1;
      }
      if (ok && (hasUnknown(start,end) || hasDatedStockIssue(start,end))) {
        result[key] = {ok:false,available:0,stockStatus:"refresh_required"};
        continue;
      }
      result[key]={available,ok};
    }
    return result;
  },
});

/** Exact paired times for one prospective line, after allocating the remaining
 * basket across the same physical pools. No provider calls or per-slot reads. */
export const forTimeSlots=query({
  // The client hour invalidates subscribed results. The actual cutoff uses the server clock.
  args:{...stockRequestFields,items:v.array(stockRequest),pickupClockHour:v.optional(v.number()),readAttempt:v.optional(v.number())},
  handler:async(ctx,{listingId,start,end,pickupTime,returnTime,qty=1,items})=>{
    if(items.length>100||!Number.isSafeInteger(qty)||qty<1||qty>100)throw renterError("BASKET_INVALID", undefined, "Invalid time availability request");
    for(const item of items){
      stockWindow({start:item.start,end:item.end},false);
      if(!Number.isSafeInteger(item.qty??1)||(item.qty??1)<1||(item.qty??1)>100)throw renterError("BASKET_INVALID", undefined, "Invalid cart quantity");
    }
    const precision=await stockTimePrecision(ctx),window=stockWindow({start,end},false);
    const listing=await ctx.db.get(listingId);
    const empty={precision,pickupSlots:[] as string[],returnSlots:[] as string[],available:0,pickupBoundarySlots:[] as string[],returnBoundarySlots:[] as string[],validPairs:[] as Array<{pickupTime:string;returnTime:string}>,stockStatus:"fresh" as const};
    if (!await hasFreshSharedStock(ctx)) return { ...empty, stockStatus: "refresh_required" as const };
    if (!isPubliclyBookable(listing)) return empty;
    const blocks = blockedSet(explicitUnavailableDates(listing.unavailableDates ?? []));
    if (blocks.unknown) return { ...empty, stockStatus: "refresh_required" as const };
    if (dayRange(start, end).some(day => blocks.has(day))) return empty;
    const requirements=new Map<string,number>();
    for(const c of listing.components){if(!Number.isSafeInteger(c.qty)||c.qty<1)return empty;requirements.set(String(c.inventoryUnitId),(requirements.get(String(c.inventoryUnitId))??0)+c.qty*qty);}
    const records=new Map<string,any>();
    for(const i of items)if(!records.has(String(i.listingId)))records.set(String(i.listingId),await ctx.db.get(i.listingId));
    const now = Date.now();
    const activeItems = items.filter(item => hasFuturePickup(item.start, item.end, now, item.pickupTime, item.returnTime));
    const selectedWindow = basketStockWindow({ start, end, pickupTime, returnTime }, precision) ?? window;
    const unknownCartDemand = activeItems.some(item => {
      const other = basketStockWindow(item, precision) ?? stockWindow({ start: item.start, end: item.end }, false);
      const demand = unconfirmedBasketDemand(records.get(String(item.listingId)), other);
      return demand !== null && overlapsDemand(demand, selectedWindow, requirements.keys());
    });
    const retainedStock = activeItems.flatMap(item => {
      const retained = records.get(String(item.listingId));
      if (!isPubliclyBookable(retained)) return [];
      const window = bookableBasketStockWindow(retained, item, precision);
      return window ? [{ listing: retained, window, quantity: item.qty ?? 1 }] : [];
    });
    const cache = createAvailabilityReadCache();
    const capacities = await readComponentCapacities(ctx, requirements, cache);
    if (capacities.some(({ capacity, quantity }) => capacity !== null && capacity < quantity)) return empty;
    const stockItems = await retainedStockWithoutImpossibleQuantities(ctx, retainedStock, cache);
    let bands:CapacityBand[]|null=null;
    for (const { id: uid, quantity: required, capacity: owned } of capacities) {
      if (owned === null) return { ...empty, stockStatus: "refresh_required" as const };
      let reservations: Iv[];
      try {
        reservations = await unitReservations(ctx,uid,window.start,window.end,undefined,cache);
      } catch {
        return { ...empty, stockStatus: "refresh_required" as const };
      }
      const cart = stockItems.flatMap(({ listing, window, quantity }) => listing.components
        .filter(component => String(component.inventoryUnitId) === uid)
        .map(component => ({ ...window, qty: component.qty * quantity })));
      const capacity=capacityBands([...reservations,...cart],owned,required,window.start,window.end);
      bands=bands?intersectCapacity(bands,capacity):capacity;
    }
    const slotPolicy={pickupAfter:now,minimumRentalDays:listing.minimumRentalDays};
    if(!precision){
      const available=windowCapacity(bands??[],window.start,window.end);
      const slots=available?rentalSlots(bands??[],{start,end,pickupTime,returnTime},slotPolicy):{pickup:[],return:[],available:0,pickupBoundarySlots:[],returnBoundarySlots:[],validPairs:[]};
      return {precision,pickupSlots:slots.pickup,returnSlots:slots.return,available:slots.available,pickupBoundarySlots:slots.pickupBoundarySlots,returnBoundarySlots:slots.returnBoundarySlots,validPairs:slots.validPairs,unknownCartDemand,stockStatus:"fresh" as const};
    }
    const slots=rentalSlots(bands??[],{start,end,pickupTime,returnTime},slotPolicy);
    return {precision,pickupSlots:slots.pickup,returnSlots:slots.return,available:slots.available,pickupBoundarySlots:slots.pickupBoundarySlots,returnBoundarySlots:slots.returnBoundarySlots,validPairs:slots.validPairs,unknownCartDemand,stockStatus:"fresh" as const};
  },
});

/** Default collection clocks must fit the complete basket simultaneously. */
export const forCheckoutTimeSlots=query({
 args:{items:v.array(stockRequest),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),pickupClockHour:v.optional(v.number()),readAttempt:v.optional(v.number())},
 handler:async(ctx,{items,pickupTime,returnTime})=>{
  const empty={pickupSlots:[] as string[],returnSlots:[] as string[],pickupBoundarySlots:[] as string[],returnBoundarySlots:[] as string[],validPairs:[] as Array<{pickupTime:string;returnTime:string}>,unavailableLineIndices:[] as number[],stockStatus:"fresh" as const};
  if(!items.length)return empty;
  if(items.length>100)throw renterError("BASKET_INVALID", undefined, "Invalid basket time request");
  // Every pickup/return pair reuses the same London clocks for each date.
  const clockInstants=new Map<string,number>();
  const instant=(date:number,time:string)=>{
   const key=`${date}|${time}`;
   let at=clockInstants.get(key);
   if(at===undefined){at=londonRentalInstant(date,time);clockInstants.set(key,at);}
   return at;
  };
  const full=[];
  for(const item of items){
   full.push(stockWindow({start:item.start,end:item.end},false,instant));
   if(!Number.isSafeInteger(item.qty??1)||(item.qty??1)<1||(item.qty??1)>100)throw renterError("BASKET_INVALID", undefined, "Invalid cart quantity");
  }
  if(!await hasFreshSharedStock(ctx))return {...empty,stockStatus:"refresh_required" as const};
  const precision=await stockTimePrecision(ctx),records=new Map<string,any>();
  const lineRequirements: Map<string, number>[] = [];
  const unitWindows = new Map<string, { start: number; end: number }[]>();
  const unavailableLineIndices: number[] = [];
  const pickupAfter = Date.now();
  for (const [index, item] of items.entries()) {
    const listing = records.get(String(item.listingId)) ?? await ctx.db.get(item.listingId);
    records.set(String(item.listingId), listing);
    const blocks = blockedSet(explicitUnavailableDates(listing?.unavailableDates ?? []));
    if (isPubliclyBookable(listing) && blocks.unknown) return { ...empty, stockStatus: "refresh_required" as const };
    if (!isPubliclyBookable(listing) ||
        dayRange(item.start, item.end).some(day => blocks.has(day)) ||
        !canFitCalendarMinimum(item.start, item.end, pickupAfter, listing.minimumRentalDays ?? 1, item.pickupTime ?? undefined, item.returnTime ?? undefined, instant)) {
      unavailableLineIndices.push(index);
      continue;
    }
    const required = new Map<string, number>();
    for (const component of listing.components) {
      const unitId = String(component.inventoryUnitId);
      required.set(unitId, (required.get(unitId) ?? 0) + component.qty * (item.qty ?? 1));
    }
    lineRequirements[index] = required;
    for (const unitId of required.keys()) {
      const windows = unitWindows.get(unitId) ?? [];
      windows.push(full[index]);
      unitWindows.set(unitId, windows);
    }
  }
  if (unavailableLineIndices.length) return { ...empty, unavailableLineIndices };
  const unitCapacities = new Map(await Promise.all([...unitWindows.keys()].map(async id => [
    id, readableStockCapacity(await ctx.db.get(id as any) as any),
  ] as const)));
  for (const [index, requirements] of lineRequirements.entries()) {
    if ([...requirements].some(([id, quantity]) => {
      const capacity = unitCapacities.get(id);
      return capacity != null && capacity < quantity;
    })) unavailableLineIndices.push(index);
  }
  if (unavailableLineIndices.length) return { ...empty, unavailableLineIndices };
  const pools=new Map<string,{owned:number;occupied:Iv[]}>();
  const cache = createAvailabilityReadCache();
  for (const [uid, windows] of unitWindows) {
   const owned = unitCapacities.get(uid);
   if (owned == null) return { ...empty, stockStatus: "refresh_required" as const };
   try {
    const ranges: { start: number; end: number }[] = [];
    for (const window of windows.sort((a, b) => a.start - b.start)) {
      const previous = ranges.at(-1);
      if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end);
      else ranges.push({ ...window });
    }
    const occupied = await Promise.all(ranges.map(window => unitReservations(ctx, uid, window.start, window.end, undefined, cache)));
    pools.set(uid, { owned, occupied: occupied.flat() });
   } catch {
    return { ...empty, stockStatus: "refresh_required" as const };
   }
  }
  const pickups=new Set<string>(),returns=new Set<string>(),allPickup=new Set<string>(),allReturn=new Set<string>();
  const windows=new Map<string,ReturnType<typeof stockWindow>>();
  const validPairs:Array<{pickupTime:string;returnTime:string}>=[];
  const fits=(first:string,last:string,boundary?:"pickup"|"return")=>{
   const demand=new Map<string,Iv[]>();let valid=true;
   try{for(const i of items){const request={...i,pickupTime:i.pickupTime||first,returnTime:i.returnTime||last};
    // Probe only positive minimal durations on the same civil day. This
    // separates actual scheduled stock from opposite-clock/menu ordering.
    if(boundary&&i.start===i.end&&request.returnTime<=request.pickupTime){
     const clock=(time:string,delta:number)=>{const[h,m]=time.split(":").map(Number),minute=h*60+m+delta;return `${String(Math.floor(minute/60)).padStart(2,"0")}:${String(minute%60).padStart(2,"0")}`;};
     if(boundary==="pickup"&&!i.returnTime)request.returnTime=clock(request.pickupTime,1);
     if(boundary==="return"&&!i.pickupTime)request.pickupTime=clock(request.returnTime,-1);
    }
    const pickupAt=instant(i.start,request.pickupTime);
    if(pickupAt<=pickupAfter)return false;
    const listing=records.get(String(i.listingId));
    const minimumDays=listing.minimumRentalDays??1;
    if(!isRentalDayCount(minimumDays)||minimumDays>1&&billableRentalDays(instant(i.end,request.returnTime)-pickupAt)<minimumDays)return false;
    const key=JSON.stringify([i.start,i.end,request.pickupTime,request.returnTime]);const window=windows.get(key)??stockWindow(request,precision,instant);windows.set(key,window);for(const c of listing.components){const uid=String(c.inventoryUnitId);demand.set(uid,[...(demand.get(uid)??[]),{...window,qty:c.qty*(i.qty??1)}]);}}}catch{valid=false;}
   if(!valid)return false;
   for(const [uid,lines]of demand){const pool=pools.get(uid)!;if(lines.some(line=>peak(overlappingIntervals([...pool.occupied,...lines],line.start,line.end,true))>pool.owned)){valid=false;break;}}
   return valid;
  };
  const pickupTimes=rentalTimeOptions(pickupTime),returnTimes=rentalTimeOptions(returnTime);
  for(const first of pickupTimes)for(const last of returnTimes){
   if(!fits(first,last))continue;
   validPairs.push({pickupTime:first,returnTime:last});allPickup.add(first);allReturn.add(last);
   if(!returnTime||returnTime===last)pickups.add(first);
   if(!pickupTime||pickupTime===first)returns.add(last);
  }
  const pickupBoundary=new Set<string>(),returnBoundary=new Set<string>();
  for(const first of pickupTimes)if(returnTime?fits(first,returnTime,"pickup"):returnTimes.some(last=>fits(first,last,"pickup")))pickupBoundary.add(first);
  for(const last of returnTimes)if(pickupTime?fits(pickupTime,last,"return"):pickupTimes.some(first=>fits(first,last,"return")))returnBoundary.add(last);
  return {pickupSlots:[...(pickups.size?pickups:allPickup)],returnSlots:[...(returns.size?returns:allReturn)],pickupBoundarySlots:pickupTimes.filter(t=>pickupBoundary.has(t)),returnBoundarySlots:returnTimes.filter(t=>returnBoundary.has(t)),validPairs,unavailableLineIndices,stockStatus:"fresh" as const};
 },
});

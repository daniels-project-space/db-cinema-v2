import { stockRequest, stockRequestFields, validateCartStockItems } from "./lib/stockRequest";
import { stockTimePrecision, stockWindow, capacityBands, intersectCapacity, windowCapacity, rentalSlots, type CapacityBand } from "./lib/stockWindows";
import { hasFreshSharedStock } from "./lib/shared_stock_sync";
import { rentalWindow, RENTAL_TIME_SLOTS, londonRentalInstant } from "../shared/rentalWindow";
import { billableRentalDays, isRentalDayCount } from "../shared/rentalDuration";
import { query } from "./_generated/server";
import { v } from "convex/values";
import { reservationOccupancy } from "./lib/reservationOccupancy";
import { inventoryCapacity } from "./lib/inventoryCapacity";
import { hasUnknownBasketInventory, isPubliclyBookable } from "./lib/bookability";

const DAY = 86400000;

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

type BlockedDates = { has(day: string): boolean };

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
  return {has: day => unknown || ranges.some(range => range.from <= day && day <= range.to)};
}

export type Iv = { start: number; end: number; qty: number; endExclusive?: boolean };

export type AvailabilityReadCache = {
  listings: Map<string, Promise<any>>;
  inventoryUnits: Map<string, Promise<any>>;
  reservationsByUnit: Map<string, Promise<any[]>>;
  occupancyByReservationId: Map<string, Promise<Iv | null>>;
  stockTimePrecision?: Promise<boolean>;
  sharedStockFresh?: Promise<boolean>;
};

export function createAvailabilityReadCache(): AvailabilityReadCache {
  return {
    listings: new Map(),
    inventoryUnits: new Map(),
    reservationsByUnit: new Map(),
    occupancyByReservationId: new Map(),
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
  const res = cache
    ? await memoRead(cache.reservationsByUnit, key, () => ctx.db
        .query("reservations")
        .withIndex("by_unit", (q: any) => q.eq("inventoryUnitId", unitId))
        .collect())
    : await ctx.db
        .query("reservations")
        .withIndex("by_unit", (q: any) => q.eq("inventoryUnitId", unitId))
        .collect();
  const intervals = await Promise.all(res
    .filter((row: any) => !excludeBookingId || String(row.bookingId) !== excludeBookingId)
    .map((row: any) => cache && row._id
      ? memoRead(cache.occupancyByReservationId, String(row._id), () => reservationOccupancy(ctx, row))
      : reservationOccupancy(ctx, row)));
  return overlappingIntervals(intervals.filter((row): row is Iv => !!row), lo, hi, true);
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
  stockWindow({ start, end, pickupTime, returnTime }, false);
  const stockFresh = cache
    ? await (cache.sharedStockFresh ??= hasFreshSharedStock(ctx))
    : await hasFreshSharedStock(ctx);
  if (!stockFresh) return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
  const precision = cache
    ? await (cache.stockTimePrecision ??= stockTimePrecision(ctx))
    : await stockTimePrecision(ctx);
  const window = stockWindow({ start, end, pickupTime, returnTime }, precision);
  const l = await getAvailabilityListing(ctx, listingId, cache);
  if (!isPubliclyBookable(l)) return { available: 0, owned: 0 };
  const requested = dayRange(start, end);
  if (requested.some((d) => blockedSet(l.unavailableDates ?? []).has(d)))
    return { available: 0, owned: 0, blocked: true };

  let minAvail = Infinity;
  let owned = Infinity;
  const requirements = new Map<string, number>();
  for (const comp of l.components) {
    const unitId = String(comp.inventoryUnitId);
    requirements.set(unitId, (requirements.get(unitId) ?? 0) + comp.qty);
  }
  for (const [unitId, qty] of requirements) {
    const loadUnit = () => ctx.db.get(unitId);
    const unit: any = cache
      ? await memoRead(cache.inventoryUnits, unitId, loadUnit)
      : await loadUnit();
    const ownedQ = inventoryCapacity(unit) ?? 0;
    owned = Math.min(owned, Math.floor(ownedQ / qty));
    const ivs = await unitReservations(ctx, unitId, window.start, window.end, excludeBookingId, cache);
    const free = Math.max(0, ownedQ - peak(ivs));
    minAvail = Math.min(minAvail, Math.floor(free / qty));
  }
  return { available: minAvail === Infinity ? 0 : minAvail, owned: owned === Infinity ? 0 : owned };
}

export const forListing = query({
  args: stockRequestFields,
  handler: async (ctx, request) => {
    const {listingId,start,end}=request;
    stockWindow(request,false);
    if (!await hasFreshSharedStock(ctx)) return { available: 0, owned: 0, stockStatus: "refresh_required" as const };
    const window=stockWindow(request,await stockTimePrecision(ctx));
    const l = await ctx.db.get(listingId);
    if (!isPubliclyBookable(l)) return { available: 0, owned: 0 };
    const requested = dayRange(start, end);
    if (requested.some((d) => blockedSet(l.unavailableDates ?? []).has(d)))
      return { available: 0, owned: 0, blocked: true };

    let minAvail = Infinity;
    let owned = Infinity;
    const requirements=new Map<string,number>();
    for(const c of l.components)requirements.set(String(c.inventoryUnitId),(requirements.get(String(c.inventoryUnitId))??0)+c.qty);
    for (const [unitId,qty] of requirements) {
      const unit: any = await ctx.db.get(unitId as any);
      const ownedQ = inventoryCapacity(unit) ?? 0;
      owned = Math.min(owned, Math.floor(ownedQ / qty));
      const ivs = await unitReservations(ctx, unitId, window.start, window.end);
      const free = Math.max(0, ownedQ - peak(ivs));
      minAvail = Math.min(minAvail, Math.floor(free / qty));
    }
    return { available: minAvail === Infinity ? 0 : minAvail, owned: owned === Infinity ? 0 : owned };
  },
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
    const invalid = new Set<string>();
    const windows=items.map(i=>{try{return stockWindow(i,precision);}catch(error){if(!(error instanceof Error)||error.message!=="Return must be after pickup")throw error;invalid.add(String(i.listingId));return stockWindow({start:i.start,end:i.end},false);}});
    const lo = Math.min(...windows.map(i=>i.start));
    const hi = Math.max(...windows.map(i=>i.end));

    // resolve each cart line's components
    const lines: { index:number; listingId: string; start: number; end: number; qty:number; comps: any[] }[] = [];
    const unknownDemand: {start:number;end:number}[] = [];
    for (const [index,it] of items.entries()) {
      const l = await ctx.db.get(it.listingId);
      if (hasUnknownBasketInventory(l)) unknownDemand.push(windows[index]);
      if (!isPubliclyBookable(l) ||
          dayRange(it.start, it.end).some(d => blockedSet(l.unavailableDates ?? []).has(d)) ||
          (it.pickupTime && it.returnTime && it.start === it.end && it.returnTime <= it.pickupTime)) {
        invalid.add(it.listingId);
      } else {
        const components=new Map<string,number>();
        for(const c of l.components)components.set(String(c.inventoryUnitId),(components.get(String(c.inventoryUnitId))??0)+c.qty);
        lines.push({ index, listingId: it.listingId, ...windows[index], qty:it.qty??1, comps:[...components].map(([inventoryUnitId,qty])=>({inventoryUnitId,qty})) });
      }
    }

    // per-unit: owned, reservation intervals, standalone free
    const unitIds = new Set<string>();
    for (const ln of lines) for (const c of ln.comps) unitIds.add(c.inventoryUnitId);
    const owned: Record<string, number> = {};
    const resIvs: Record<string, Iv[]> = {};
    for (const uid of unitIds) {
      const unit: any = await ctx.db.get(uid as any);
      owned[uid] = inventoryCapacity(unit) ?? 0;
      resIvs[uid] = await unitReservations(ctx, uid, lo, hi);
    }

    // Build shared basket demand once, but evaluate it within each requested
    // period. A shortage for another hire must not mark an unrelated date as
    // unavailable, even when both listings use the same physical pool.
    const cartIvs: Record<string, Iv[]> = {};
    for (const uid of unitIds) {
      cartIvs[uid] = [];
      for (const ln of lines)
        for (const c of ln.comps)
          if (c.inventoryUnitId === uid) cartIvs[uid].push({ start: ln.start, end: ln.end, qty: c.qty*ln.qty,endExclusive:true });
    }

    // per-listing result
    const groups = new Map<string, typeof lines>();
    for (const ln of lines) {
      const g = groups.get(ln.listingId);
      if (g) g.push(ln);
      else groups.set(ln.listingId, [ln]);
    }
    const result: Record<string, { available: number; demanded: number; ok: boolean | null; stockStatus?: "refresh_required" }> = {};
    const perLine: { available: number; demanded: number; ok: boolean | null; stockStatus?: "refresh_required" }[] = items.map((item, index) => ({ available: 0, demanded: item.qty ?? 1, ok: false }));
    for (const ln of lines) {
      if (unknownDemand.some(window => window.start < ln.end && window.end > ln.start)) { perLine[ln.index] = {available:0,demanded:ln.qty,ok:null,stockStatus:"refresh_required"}; continue; }
      const ok = ln.comps.every(c => peak(overlappingIntervals([...resIvs[c.inventoryUnitId], ...cartIvs[c.inventoryUnitId]], ln.start, ln.end, true)) <= owned[c.inventoryUnitId]);
      const available = Math.min(...ln.comps.map(c => Math.floor(Math.max(0, owned[c.inventoryUnitId] - peak(overlappingIntervals(resIvs[c.inventoryUnitId], ln.start, ln.end, true))) / c.qty)));
      perLine[ln.index] = { available, demanded: ln.qty, ok };
    }
    for (const id of invalid) result[id] = { available: 0, demanded: demandedFor(String(id)), ok: false };
    for (const [listingId, g] of groups) {
      if (invalid.has(listingId)) continue;
      if (g.some(ln => perLine[ln.index].ok === null)) { result[listingId] = {available:0,demanded:demandedFor(listingId),ok:null,stockStatus:"refresh_required"}; continue; }
      const ok = g.every(ln => ln.comps.every(c =>
        peak(overlappingIntervals([...resIvs[c.inventoryUnitId], ...cartIvs[c.inventoryUnitId]], ln.start, ln.end,true)) <= owned[c.inventoryUnitId]));
      const available = Math.min(...g.flatMap(ln => ln.comps.map(c =>
        Math.floor(Math.max(0, owned[c.inventoryUnitId] - peak(overlappingIntervals(resIvs[c.inventoryUnitId], ln.start, ln.end,true))) / c.qty))));
      result[listingId] = { available, demanded: demandedFor(listingId), ok };
    }
    return { grouped: result, lines: perLine };
}

export const forCart = query({
  args: { items: v.array(stockRequest) },
  handler: async (ctx, { items }) => (await cartAvailability(ctx, items)).grouped,
});

export const forCartLines = query({
  args: { items: v.array(stockRequest) },
  handler: async (ctx, { items }) => cartAvailability(ctx, items),
});

const NEXT_AVAILABLE_DAYS = 90;
const NEXT_AVAILABILITY_RESERVATION_LIMIT = 1000;

function reservationNeedsInspection(row: any, endFloor: number): boolean {
  if (!["confirmed", "active", "hold"].includes(row.status)) return false;
  if (!Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end < row.start ||
      row.endExclusive && row.end === row.start || !Number.isSafeInteger(row.qty) || row.qty < 1) return true;
  return row.end >= endFloor;
}

type NextAvailabilityLine = {
  request: any;
  index: number;
  listing: any;
  requirements: Map<string, number>;
  window: Iv;
  invalidTimeOrder: boolean;
  blockedNow: boolean;
  blockedDates: BlockedDates;
  inventoryValid: boolean;
};

function firstAvailableRentalPair(bands: CapacityBand[], start: number, end: number, now: number, precision: boolean, preferredReturn?: string | null) {
  const starts = RENTAL_TIME_SLOTS.map((time) => ({ time, at: londonRentalInstant(start, time) })).filter((slot) => slot.at > now);
  const ends = RENTAL_TIME_SLOTS.map((time) => ({ time, at: londonRentalInstant(end, time) }));
  for (const first of starts) {
    const returns = ends.filter((last) => last.at > first.at).sort((a, b) => {
      const aPenalty = preferredReturn && a.time !== preferredReturn ? 1 : 0;
      const bPenalty = preferredReturn && b.time !== preferredReturn ? 1 : 0;
      return aPenalty - bPenalty || a.time.localeCompare(b.time);
    });
    for (const last of returns) {
      const window = stockWindow({ start, end, pickupTime: first.time, returnTime: last.time }, precision);
      if (windowCapacity(bands, window.start, window.end) > 0) return { pickupTime: first.time, returnTime: last.time };
    }
  }
  return null;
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
  },
  handler: async (ctx, { items, lineIndices }) => {
    if (items.length > 100 || lineIndices.length > items.length || lineIndices.some((index) =>
      !Number.isSafeInteger(index) || index < 0 || index >= items.length
    ) || new Set(lineIndices).size !== lineIndices.length) throw Error("Invalid next availability request");
    if (!lineIndices.length) return [];
    for (const item of items) {
      stockWindow({start:item.start,end:item.end},false);
      if (!Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1 || (item.qty ?? 1) > 100) throw Error("Invalid next availability rental dates or quantity");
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
      let window: Iv;
      let invalidTimeOrder = false;
      try {
        window = { ...stockWindow(request, precision), qty: 1 };
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "Return must be after pickup") throw error;
        invalidTimeOrder = true;
        window = { ...stockWindow({ start: request.start, end: request.end }, false), qty: 1 };
      }
      const blockedDates = blockedSet(listing?.unavailableDates ?? []);
      const blockedNow = inventoryValid && dayRange(request.start, request.end).some((day) => blockedDates.has(day));
      return { request, index, listing, requirements, window, invalidTimeOrder, blockedNow, blockedDates, inventoryValid };
    });

    const plans = new Map<number, { firstStart: number; lastStart: number; from: number; until: number }>();
    for (const index of lineIndices) {
      const line = lines[index];
      if (!line.inventoryValid) continue;
      const firstStart = Math.max(line.request.start, today);
      const lastStart = firstStart + (NEXT_AVAILABLE_DAYS - 1) * DAY;
      const duration = line.request.end - line.request.start;
      const firstWindow = stockWindow({ start: firstStart, end: firstStart + duration, pickupTime: "09:00", returnTime: "22:00" }, precision);
      const lastWindow = stockWindow({ start: lastStart, end: lastStart + duration, pickupTime: "09:00", returnTime: "22:00" }, precision);
      const includeCurrent = line.request.start >= today;
      plans.set(index, {
        firstStart,
        lastStart,
        from: includeCurrent ? Math.min(firstWindow.start, line.window.start) : firstWindow.start,
        until: includeCurrent ? Math.max(lastWindow.end, line.window.end) : lastWindow.end,
      });
    }

    if (!plans.size) return lineIndices.map((lineIndex) => ({ lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "listing_unconfirmed" as const }));
    const from = Math.min(...[...plans.values()].map((plan) => plan.from));
    const until = Math.max(...[...plans.values()].map((plan) => plan.until));
    const reservationEndFloor = from - 2 * DAY;

    const targetUnits = new Set<string>();
    for (const index of lineIndices) for (const unitId of lines[index].requirements.keys()) targetUnits.add(unitId);
    const owned: Record<string, number> = {};
    const reservations: Record<string, Iv[]> = {};
    for (const unitId of targetUnits) {
      owned[unitId] = inventoryCapacity(await ctx.db.get(unitId as any) as any) ?? 0;
      const rows = (await ctx.db.query("reservations").withIndex("by_unit", (q: any) =>
        q.eq("inventoryUnitId", unitId),
      ).collect()).filter((row: any) => reservationNeedsInspection(row, reservationEndFloor));
      if (rows.length > NEXT_AVAILABILITY_RESERVATION_LIMIT) return lineIndices.map((lineIndex) => ({
        lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "refresh_required" as const,
      }));
      let intervals: Awaited<ReturnType<typeof reservationOccupancy>>[];
      try { intervals = await Promise.all(rows.map((row: any) => reservationOccupancy(ctx, row))); }
      catch { return lineIndices.map((lineIndex) => ({ lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "refresh_required" as const })); }
      const occupied: Iv[] = [];
      for (const interval of intervals) if (interval) occupied.push(interval as Iv);
      reservations[unitId] = overlappingIntervals(occupied, from, until, true);
    }

    const cartByUnit: Record<string, Array<Iv & { lineIndex: number }>> = {};
    for (const line of lines) {
      if (!line.inventoryValid || line.blockedNow) continue;
      for (const [unitId, componentQty] of line.requirements) {
        if (!targetUnits.has(unitId)) continue;
        (cartByUnit[unitId] ??= []).push({ ...line.window, qty: componentQty * (line.request.qty ?? 1), lineIndex: line.index });
      }
    }

    const unknownWindows=lines.filter(line => hasUnknownBasketInventory(line.listing)).map(line=>line.window);
    const overlapsUnknown=(window:{start:number;end:number})=>unknownWindows.some(unknown=>unknown.start<window.end&&unknown.end>window.start);
    const result = new Map<number, { lineIndex: number; currentlyAvailable: boolean; suggestion: { start: number; end: number; pickupTime: string; returnTime: string } | null; searchedDays: number; stockStatus?: "listing_unconfirmed" | "refresh_required" }>();
    for (const lineIndex of lineIndices) {
      const line = lines[lineIndex];
      const plan = plans.get(lineIndex);
      if (!line.inventoryValid || !plan) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: false, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS, stockStatus: "listing_unconfirmed" });
        continue;
      }

      let bands: CapacityBand[] | null = null;
      for (const [unitId, componentQty] of line.requirements) {
        const otherBasket = (cartByUnit[unitId] ?? []).filter((entry) => entry.lineIndex !== lineIndex);
        const capacity = capacityBands(
          [...(reservations[unitId] ?? []), ...otherBasket],
          owned[unitId] ?? 0,
          componentQty * (line.request.qty ?? 1),
          plan.from,
          plan.until,
        );
        bands = bands === null ? capacity : intersectCapacity(bands, capacity);
      }

      const currentWindowAvailable = line.request.start >= today && !line.blockedNow && !line.invalidTimeOrder && !overlapsUnknown(line.window) &&
        windowCapacity(bands ?? [], line.window.start, line.window.end) > 0;
      if (currentWindowAvailable) {
        result.set(lineIndex, { lineIndex, currentlyAvailable: true, suggestion: null, searchedDays: NEXT_AVAILABLE_DAYS });
        continue;
      }

      const blocks = line.blockedDates;
      const duration = line.request.end - line.request.start;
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
        if (overlapsUnknown(stockWindow({start,end},false))) { unknownPreventedSearch = true; continue; }
        const pair = firstAvailableRentalPair(bands ?? [], start, end, now, precision, line.request.returnTime);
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
  args: { listingId: v.id("listings"), monthStart: v.number(), rangeStart:v.optional(v.number()), items: v.array(stockRequest), pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()) },
  handler: async (ctx, {listingId, monthStart, rangeStart, items,pickupTime,returnTime}) => {
    const date=new Date(monthStart);
    if(!Number.isSafeInteger(monthStart)||date.getUTCDate()!==1||date.getUTCHours()!==0||date.getUTCMinutes()!==0||date.getUTCSeconds()!==0||date.getUTCMilliseconds()!==0||(rangeStart!==undefined&&(!Number.isSafeInteger(rangeStart)||rangeStart%DAY!==0||Math.abs(monthStart-rangeStart)>365*DAY))||items.length>100||items.some(i=>!Number.isSafeInteger(i.start)||!Number.isSafeInteger(i.end)||i.end<i.start||i.end-i.start>365*DAY||i.start%DAY!==0||i.end%DAY!==0||!Number.isSafeInteger(i.qty??1)||(i.qty??1)<1||(i.qty??1)>100))throw Error("Invalid calendar stock request");
    const days=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    if (!await hasFreshSharedStock(ctx)) return Object.fromEntries(Array.from({length: days}, (_, index) => {
      const key = new Date(monthStart + index * DAY).toISOString().slice(0, 10);
      return [key, { ok: false, available: 0, stockStatus: "refresh_required" as const }];
    }));
    const precision=await stockTimePrecision(ctx);
    const records=new Map<string,any>();
    for(const id of new Set([String(listingId),...items.map(i=>String(i.listingId))]))records.set(id,await ctx.db.get(id as any));
    const listing=records.get(String(listingId));
    const valid=isPubliclyBookable;
    const unknownWindows=items.filter(item=>hasUnknownBasketInventory(records.get(String(item.listingId)))).map(item=>stockWindow(item,precision));
    const hasUnknown=(start:number,end:number)=>{const window=stockWindow({start,end},false);return unknownWindows.some(unknown=>unknown.start<window.end&&unknown.end>window.start);};
    const unitIds=new Set<string>(valid(listing)?listing.components.map((c:any)=>String(c.inventoryUnitId)):[]);
    const owned:Record<string,number>={},occupied:Record<string,Iv[]>={},cart:Record<string,Iv[]>={};
    const earliestStart=Math.min(monthStart,rangeStart??monthStart);
    const reservationEndFloor=stockWindow({start:earliestStart,end:earliestStart},false).start-2*DAY;
    for(const uid of unitIds){
      owned[uid]=inventoryCapacity(await ctx.db.get(uid as any) as any)??0;
      const rows=(await ctx.db.query("reservations").withIndex("by_unit",q=>q.eq("inventoryUnitId",uid as any)).collect()).filter(row=>reservationNeedsInspection(row,reservationEndFloor));
      if(rows.length>NEXT_AVAILABILITY_RESERVATION_LIMIT)return Object.fromEntries(Array.from({length:days},(_,index)=>[new Date(monthStart+index*DAY).toISOString().slice(0,10),{ok:false,available:0,stockStatus:"refresh_required" as const}]));
      try { occupied[uid]=(await Promise.all(rows.map(row=>reservationOccupancy(ctx,row)))).filter((row):row is NonNullable<typeof row>=>!!row); }
      catch { return Object.fromEntries(Array.from({length:days},(_,index)=>[new Date(monthStart+index*DAY).toISOString().slice(0,10),{ok:false,available:0,stockStatus:"refresh_required" as const}])); }
      cart[uid]=items.flatMap(i=>{
        const l=records.get(String(i.listingId));
        if(!valid(l))return [];
        return l.components.filter((c:any)=>String(c.inventoryUnitId)===uid).map((c:any)=>({...stockWindow(i,precision),qty:c.qty*(i.qty??1)}));
      });
    }
    const requirements=new Map<string,number>();
    if(valid(listing))for(const c of listing.components)requirements.set(String(c.inventoryUnitId),(requirements.get(String(c.inventoryUnitId))??0)+c.qty);
    const blocks=blockedSet(listing?.unavailableDates??[]),result:Record<string,{ok:boolean;available:number;partial?:boolean;pickupSlots?:string[];returnSlots?:string[];precision?:boolean}>={};
    if(precision){
      const from=rentalWindow({start:Math.min(monthStart,rangeStart??monthStart),end:monthStart+(days-1)*DAY}).start;
      const until=rentalWindow({start:monthStart,end:monthStart+(days-1)*DAY}).end;
      let bands:CapacityBand[]|null=null;
      for(const [uid,qty] of requirements){const next=capacityBands([...occupied[uid],...cart[uid]],owned[uid],qty,from,until);bands=bands===null?next:intersectCapacity(bands,next);}
      for(let n=0;n<days;n++){
        const end=monthStart+n*DAY,key=new Date(end).toISOString().slice(0,10),start=rangeStart!==undefined&&rangeStart<=end?rangeStart:end;
        const slots=valid(listing)&&!hasUnknown(start,end)&&!dayRange(start,end).some(day=>blocks.has(day))?rentalSlots(bands??[],{start,end,pickupTime,returnTime}):{pickup:[],return:[],available:0,pickupBoundarySlots:[],returnBoundarySlots:[],validPairs:[]};
        result[key]={ok:slots.available>=1,available:slots.available,partial:slots.pickup.length>0&&(slots.pickup.length<(start===end?13:14)||slots.return.length<(start===end?13:14)),pickupSlots:slots.pickup,returnSlots:slots.return,precision:true};
      }
      return result;
    }
    for(let n=0;n<days;n++){
      const start=monthStart+n*DAY,key=new Date(start).toISOString().slice(0,10);
      let available=0,ok=false;
      const from=rangeStart!==undefined&&rangeStart<=start?rangeStart:start;
      if(valid(listing)&&!hasUnknown(from,start)&&!dayRange(from,start).some(day=>blocks.has(day))){
        const window=stockWindow({start:from,end:start},false);
        available=Math.min(...[...requirements].map(([uid,qty])=>Math.floor(Math.max(0,owned[uid]-peak(overlappingIntervals([...occupied[uid],...cart[uid]],window.start,window.end,true)))/qty)));
        ok=available>=1;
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
  args:{...stockRequestFields,items:v.array(stockRequest),pickupClockHour:v.optional(v.number())},
  handler:async(ctx,{listingId,start,end,pickupTime,returnTime,qty=1,items})=>{
    if(items.length>100||!Number.isSafeInteger(qty)||qty<1||qty>100)throw Error("Invalid time availability request");
    for(const item of items){
      stockWindow({start:item.start,end:item.end},false);
      if(!Number.isSafeInteger(item.qty??1)||(item.qty??1)<1||(item.qty??1)>100)throw Error("Invalid cart quantity");
    }
    const precision=await stockTimePrecision(ctx),window=stockWindow({start,end},false);
    const listing=await ctx.db.get(listingId);
    const empty={precision,pickupSlots:[] as string[],returnSlots:[] as string[],available:0,pickupBoundarySlots:[] as string[],returnBoundarySlots:[] as string[],validPairs:[] as Array<{pickupTime:string;returnTime:string}>,stockStatus:"fresh" as const};
    if (!await hasFreshSharedStock(ctx)) return { ...empty, stockStatus: "refresh_required" as const };
    if(!isPubliclyBookable(listing)||dayRange(start,end).some(d=>blockedSet(listing.unavailableDates??[]).has(d)))return empty;
    const requirements=new Map<string,number>();
    for(const c of listing.components){if(!Number.isSafeInteger(c.qty)||c.qty<1)return empty;requirements.set(String(c.inventoryUnitId),(requirements.get(String(c.inventoryUnitId))??0)+c.qty*qty);}
    const records=new Map<string,any>();
    for(const i of items)if(!records.has(String(i.listingId)))records.set(String(i.listingId),await ctx.db.get(i.listingId));
    const unknownCartDemand=items.some(i=>{
      const row=records.get(String(i.listingId));
      if(!hasUnknownBasketInventory(row))return false;
      const other=stockWindow({start:i.start,end:i.end},false);
      return other.start<window.end&&other.end>window.start;
    });
    let bands:CapacityBand[]|null=null;
    for(const [uid,required]of requirements){
      const owned=inventoryCapacity(await ctx.db.get(uid as any) as any)??0;
      const reservations=await unitReservations(ctx,uid,window.start,window.end);
      const cart=items.flatMap(i=>{
        const l=records.get(String(i.listingId));
        if(!isPubliclyBookable(l))return [];
        return l.components.filter((c:any)=>String(c.inventoryUnitId)===uid).map((c:any)=>({...stockWindow(i,precision),qty:c.qty*(i.qty??1)}));
      });
      const capacity=capacityBands([...reservations,...cart],owned,required,window.start,window.end);
      bands=bands?intersectCapacity(bands,capacity):capacity;
    }
    const slotPolicy={pickupAfter:Date.now(),minimumRentalDays:listing.minimumRentalDays};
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
 args:{items:v.array(stockRequest),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),pickupClockHour:v.optional(v.number())},
 handler:async(ctx,{items,pickupTime,returnTime})=>{
  const empty={pickupSlots:[] as string[],returnSlots:[] as string[],pickupBoundarySlots:[] as string[],returnBoundarySlots:[] as string[],validPairs:[] as Array<{pickupTime:string;returnTime:string}>,unavailableLineIndices:[] as number[],stockStatus:"fresh" as const};
  if(!items.length)return empty;
  if(items.length>100)throw Error("Invalid basket time request");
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
   if(!Number.isSafeInteger(item.qty??1)||(item.qty??1)<1||(item.qty??1)>100)throw Error("Invalid cart quantity");
  }
  if(!await hasFreshSharedStock(ctx))return {...empty,stockStatus:"refresh_required" as const};
  const precision=await stockTimePrecision(ctx),records=new Map<string,any>(),requirements=new Map<string,number>();
  const lo=Math.min(...full.map(w=>w.start)),hi=Math.max(...full.map(w=>w.end));
  const unavailableLineIndices:number[]=[];
  for(const [index,i] of items.entries()){
   const l=records.get(String(i.listingId))??await ctx.db.get(i.listingId);records.set(String(i.listingId),l);
   if(!isPubliclyBookable(l)||dayRange(i.start,i.end).some(d=>blockedSet(l.unavailableDates??[]).has(d))){unavailableLineIndices.push(index);continue;}
   for(const c of l.components)requirements.set(String(c.inventoryUnitId),0);
  }
  if(unavailableLineIndices.length)return {...empty,unavailableLineIndices};
  const pools=new Map<string,{owned:number;occupied:Iv[]}>();
  for(const uid of requirements.keys())pools.set(uid,{owned:inventoryCapacity(await ctx.db.get(uid as any) as any)??0,occupied:await unitReservations(ctx,uid,lo,hi)});
  const pickups=new Set<string>(),returns=new Set<string>(),allPickup=new Set<string>(),allReturn=new Set<string>();
  const windows=new Map<string,ReturnType<typeof stockWindow>>();
  const pickupAfter=Date.now();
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
  for(const first of RENTAL_TIME_SLOTS)for(const last of RENTAL_TIME_SLOTS){
   if(!fits(first,last))continue;
   validPairs.push({pickupTime:first,returnTime:last});allPickup.add(first);allReturn.add(last);
   if(!returnTime||returnTime===last)pickups.add(first);
   if(!pickupTime||pickupTime===first)returns.add(last);
  }
  const pickupBoundary=new Set<string>(),returnBoundary=new Set<string>();
  for(const first of RENTAL_TIME_SLOTS)if(returnTime?fits(first,returnTime,"pickup"):RENTAL_TIME_SLOTS.some(last=>fits(first,last,"pickup")))pickupBoundary.add(first);
  for(const last of RENTAL_TIME_SLOTS)if(pickupTime?fits(pickupTime,last,"return"):RENTAL_TIME_SLOTS.some(first=>fits(first,last,"return")))returnBoundary.add(last);
  return {pickupSlots:[...(pickups.size?pickups:allPickup)],returnSlots:[...(returns.size?returns:allReturn)],pickupBoundarySlots:RENTAL_TIME_SLOTS.filter(t=>pickupBoundary.has(t)),returnBoundarySlots:RENTAL_TIME_SLOTS.filter(t=>returnBoundary.has(t)),validPairs,unavailableLineIndices,stockStatus:"fresh" as const};
 },
});

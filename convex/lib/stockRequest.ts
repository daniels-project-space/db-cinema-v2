import { v } from "convex/values";
import { stockWindow } from "./stockWindows";
import { STOCK_DAY } from "../../shared/rentalWindow";
export const stockRequestFields={listingId:v.id("listings"),start:v.number(),end:v.number(),pickupTime:v.optional(v.union(v.string(),v.null())),returnTime:v.optional(v.union(v.string(),v.null())),qty:v.optional(v.number())};
export const stockRequest=v.object(stockRequestFields);
export const calendarStockRequest = {
  listingId: v.id("listings"),
  monthStart: v.number(),
  rangeStart: v.optional(v.number()),
  items: v.array(stockRequest),
  pickupTime: v.optional(v.string()),
  returnTime: v.optional(v.string()),
};

export function validateCalendarStockRequest({ monthStart, rangeStart, items }: {
  monthStart: number;
  rangeStart?: number;
  items: Array<{ start: number; end: number; qty?: number }>;
}) {
  const month = new Date(monthStart);
  if (!Number.isSafeInteger(monthStart) || monthStart % STOCK_DAY !== 0 || month.getUTCDate() !== 1)
    throw Error("Invalid calendar stock request");
  const days = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  const lastDay = monthStart + (days - 1) * STOCK_DAY;
  if (rangeStart !== undefined && (!Number.isSafeInteger(rangeStart) || rangeStart % STOCK_DAY !== 0 ||
      rangeStart < monthStart - 365 * STOCK_DAY || rangeStart > lastDay + 365 * STOCK_DAY))
    throw Error("Invalid calendar stock request");
  try { validateCartStockItems(items); }
  catch { throw Error("Invalid calendar stock request"); }
  return days;
}

export function validateCartStockItems(items: Array<{start:number;end:number;qty?:number}>, allowEmpty = true) {
  if ((!allowEmpty && !items.length) || items.length > 100) throw Error("Invalid basket stock request");
  for (const item of items) {
    if (!Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1 || (item.qty ?? 1) > 100) throw Error("Invalid rental quantity");
    if (!Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.end - item.start > 365 * 86400000) throw Error("Invalid basket stock request");
    stockWindow({start:item.start,end:item.end},false);
  }
}
